'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import type { User, Role, StaffRole } from '@/lib/types'

interface Membership {
  propertyId: string
  role: Role
}

interface AuthContextType {
  currentUser: User | null
  memberships: Membership[]
  loading: boolean
  /** True após primeira tentativa de hydrate completar (sucesso ou falha) */
  hydrated: boolean
  login: (email: string, password: string) => Promise<{ error: string | null }>
  logout: () => Promise<void>
  refreshProfile: () => Promise<void>
  isOwner: boolean
  isManager: boolean
  isStaff: boolean
}

const AuthContext = createContext<AuthContextType>({
  currentUser: null,
  memberships: [],
  loading: true,
  hydrated: false,
  login: async () => ({ error: 'not ready' }),
  logout: async () => {},
  refreshProfile: async () => {},
  isOwner: false,
  isManager: false,
  isStaff: false,
})

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!

type MeResponse = {
  profile: {
    id: string
    name: string
    email: string | null
    phone: string | null
    avatar: string | null
    role: Role
    staff_role: StaffRole | null
    active: boolean
  } | null
  memberships: Membership[]
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * Fetch /identity/me with bounded retries + exponential backoff.
 * Retries on network errors and 5xx. Stops on 401/403 (token is bad).
 */
async function fetchMe(token: string, maxAttempts = 3): Promise<MeResponse | null> {
  let lastErr: unknown = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/identity/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: PUBLISHABLE_KEY,
        },
      })
      if (res.ok) return (await res.json()) as MeResponse
      if (res.status === 401 || res.status === 403) {
        console.warn('[auth] /me unauthorized, no retry')
        return null
      }
      lastErr = new Error(`HTTP ${res.status}`)
    } catch (e) {
      lastErr = e
    }
    if (attempt < maxAttempts) {
      const backoff = 500 * 2 ** (attempt - 1) // 500ms, 1s, 2s
      console.warn(`[auth] /me failed (${lastErr instanceof Error ? lastErr.message : lastErr}), retry ${attempt}/${maxAttempts - 1} in ${backoff}ms`)
      await sleep(backoff)
    }
  }
  console.error('[auth] /me exhausted retries:', lastErr)
  return null
}

/** Fire-and-forget audit event. Never throws, never blocks. */
function emitAuthEvent(path: string, token: string | null, body?: unknown) {
  void (async () => {
    try {
      const headers: Record<string, string> = {
        apikey: PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      }
      if (token) headers.Authorization = `Bearer ${token}`
      await fetch(`${SUPABASE_URL}/functions/v1/identity/events/${path}`, {
        method: 'POST',
        headers,
        body: body ? JSON.stringify(body) : '{}',
      })
    } catch (e) {
      console.warn(`[auth] event '${path}' failed:`, e)
    }
  })()
}

function toUser(profile: NonNullable<MeResponse['profile']>): User {
  return {
    id: profile.id,
    name: profile.name,
    email: profile.email ?? '',
    phone: profile.phone ?? '',
    avatar: profile.avatar ?? undefined,
    role: profile.role,
    staffRole: profile.staff_role ?? undefined,
    active: profile.active,
  }
}

// ─── Provider ────────────────────────────────────────────────────────────────

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<User | null>(null)
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [loading, setLoading] = useState(true)
  const [hydrated, setHydrated] = useState(false)

  const hydrate = useCallback(async (token: string | null) => {
    if (!token) {
      setCurrentUser(null)
      setMemberships([])
      return
    }
    // Direct DB queries (edge function identity/me not deployed yet).
    // RLS allows users to read their own profile + memberships.
    const { data: { user: authUser } } = await supabase.auth.getUser()
    if (!authUser) { setCurrentUser(null); setMemberships([]); return }

    const [profileRes, memberRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, name, email, phone, avatar, role, staff_role, active')
        .eq('auth_user_id', authUser.id)
        .maybeSingle(),
      supabase
        .from('property_memberships')
        .select('property_id, role')
        .eq('auth_user_id', authUser.id),
    ])

    if (profileRes.error) {
      console.error('[auth] profile fetch failed:', profileRes.error)
    }
    if (memberRes.error) {
      console.error('[auth] membership fetch failed:', memberRes.error)
    }

    if (profileRes.data) {
      setCurrentUser(toUser(profileRes.data))
      setMemberships((memberRes.data ?? []).map(m => ({
        propertyId: m.property_id as string,
        role: m.role as Role,
      })))
    } else {
      setCurrentUser(null)
      setMemberships([])
    }
  }, [])

  useEffect(() => {
    let active = true

    // finish: marca loading=false E hydrated=true. (app)/layout só redireciona
    // quando hydrated=true E !currentUser — antes fica em SmartLoader.
    // Isso evita o redirect prematuro que enviava user pra /login antes de
    // hydrate(cookie válido) completar.
    const finish = () => {
      if (active) {
        setLoading(false)
        setHydrated(true)
      }
    }

    // Promise.race timeout: getSession() pode pendurar em alguns cenários
    // (Realtime channel concorrente, network glitch), travando o app em
    // SmartLoader. Race com 5s — após isso assume sessão null e segue o
    // fluxo (vai pra /login se cookie inválido, ou recupera depois).
    const sessionPromise = Promise.race([
      supabase.auth.getSession(),
      new Promise<{ data: { session: null } }>((resolve) =>
        setTimeout(() => {
          console.warn('[auth] getSession timeout 5s — assumindo session=null')
          resolve({ data: { session: null } })
        }, 5000)
      ),
    ])

    sessionPromise.then(async ({ data }) => {
      if (!active) return
      try {
        await hydrate(data.session?.access_token ?? null)
      } catch (e) {
        console.warn('[auth] hydrate error:', e)
      }
      finish()
    }).catch((e) => {
      console.warn('[auth] getSession error:', e)
      finish()
    })

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (!active) return
      try {
        await hydrate(session?.access_token ?? null)
      } catch (e) {
        console.warn('[auth] hydrate(stateChange) error:', e)
      }
      finish()
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [hydrate])

  const login = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      emitAuthEvent('login-failed', null, { email, reason: error.message })
      return { error: error.message }
    }
    const token = data.session?.access_token
    if (token) emitAuthEvent('login', token, { method: 'password' })
    return { error: null }
  }, [])

  const logout = useCallback(async () => {
    // Fire event BEFORE signOut so the token is still valid.
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (token) emitAuthEvent('logout', token)
    await supabase.auth.signOut()
  }, [])

  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    await hydrate(data.session?.access_token ?? null)
  }, [hydrate])

  const value = useMemo<AuthContextType>(
    () => ({
      currentUser,
      memberships,
      loading,
      hydrated,
      login,
      logout,
      refreshProfile,
      isOwner: currentUser?.role === 'owner',
      isManager: currentUser?.role === 'manager',
      isStaff: currentUser?.role === 'staff',
    }),
    [currentUser, memberships, loading, hydrated, login, logout, refreshProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
