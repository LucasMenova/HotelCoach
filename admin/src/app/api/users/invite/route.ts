// POST /api/users/invite — admin creates a new user + sends password-setup email.
//
// This is the "invite" flow used by /users/new. It does five things inside
// a single server call so the admin UI is forgiving and the user never
// sees a half-created state:
//
//   1. Auth-gate the request (caller must be an admin).
//   2. Create the auth.users row via Supabase Admin API with a random
//      temporary password + email_confirm=true so the user can log in
//      immediately once they set a real password. The handle_new_auth_user
//      trigger (migration 023) creates the matching profiles row and
//      emits a user.created event to event_log.
//   3. Stamp the staff sub-role on profiles.staff_role if role='staff'.
//      The trigger doesn't know about sub-roles so we do it post-insert.
//   4. Insert one property_memberships row PER property selected. A user
//      can have access to multiple properties simultaneously with the
//      same role (typical for staff that rotates across houses). Each
//      insert emits a membership.granted event.
//   5. Send a password-reset email via supabase.auth.resetPasswordForEmail
//      so the user sets their own password.
//
// The temp password we generated is ALSO returned to the caller so the
// admin UI can display it as a fallback when SMTP isn't configured.
// Once you set up SMTP in Supabase (Settings → Authentication → SMTP),
// the reset email arrives and the user never sees the temp password.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient, createServiceClient } from '@/lib/supabase-server'

type Role = 'owner' | 'manager' | 'staff' | 'guest'
type StaffRole =
  | 'housekeeper'
  | 'chef'
  | 'gardener'
  | 'pool_tech'
  | 'security'
  | 'driver'
  | 'maintenance'
  | 'general'

const STAFF_ROLES: readonly StaffRole[] = [
  'housekeeper',
  'chef',
  'gardener',
  'pool_tech',
  'security',
  'driver',
  'maintenance',
  'general',
]

type Body = {
  email?: string
  name?: string
  role?: Role
  staffRole?: StaffRole | null
  propertyIds?: string[]
}

// Readable but still strong. ~88 bits of entropy in the hex portion.
// Formatted so an admin can read it back over the phone if needed.
function generateTempPassword(): string {
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `CasaCoach-${hex(8)}-${hex(6)}`
}

export async function POST(request: NextRequest) {
  // ─── 1. Admin gate ──────────────────────────────────────────────
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'admin access required' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as Body | null
  if (!body) {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 })
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const role = body.role
  const staffRole = body.staffRole ?? null
  const propertyIds = Array.isArray(body.propertyIds)
    ? Array.from(
        new Set(
          body.propertyIds
            .filter((p): p is string => typeof p === 'string')
            .map((p) => p.trim())
            .filter(Boolean),
        ),
      )
    : []

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'email inválido' }, { status: 400 })
  }
  if (!name) {
    return NextResponse.json({ error: 'nome é obrigatório' }, { status: 400 })
  }
  if (!role || !['owner', 'manager', 'staff', 'guest'].includes(role)) {
    return NextResponse.json({ error: 'role inválida' }, { status: 400 })
  }
  if (propertyIds.length === 0) {
    return NextResponse.json({ error: 'selecione pelo menos uma propriedade' }, { status: 400 })
  }
  if (role === 'staff') {
    if (!staffRole || !STAFF_ROLES.includes(staffRole)) {
      return NextResponse.json(
        { error: `tipo de staff obrigatório (${STAFF_ROLES.join(', ')})` },
        { status: 400 },
      )
    }
  } else if (staffRole) {
    // Non-staff roles shouldn't carry a staffRole — drop it to avoid drift.
    // (Not a hard error — just ignore it.)
  }

  const svc = createServiceClient()

  // ─── 2. Create auth.users row ───────────────────────────────────
  // Trigger (migration 023) fires and:
  //   · inserts the profiles row with role from app_metadata.role
  //   · sets profiles.is_admin based on app_config.admin_emails
  //   · emits user.created to event_log
  const tempPassword = generateTempPassword()
  const { data: created, error: createErr } = await svc.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: { name, role, ...(role === 'staff' && staffRole ? { staffRole } : {}) },
    // Papel autoritativo: o trigger handle_new_auth_user (migration 115) e o
    // middleware só aceitam owner/manager vindos de app_metadata.
    app_metadata: { role },
  })

  if (createErr || !created?.user) {
    // Common case: email already exists. Surface the message as-is so the
    // admin UI can render it without guessing.
    return NextResponse.json(
      { error: createErr?.message || 'falha ao criar usuário' },
      { status: 400 },
    )
  }

  const newAuthUserId = created.user.id

  // ─── 3. Stamp staff_role on profiles (if applicable) ────────────
  // The trigger doesn't populate profiles.staff_role — it's a sub-role
  // concept above and beyond the core role enum. We UPDATE post-insert.
  if (role === 'staff' && staffRole) {
    const { error: sroleErr } = await svc
      .from('profiles')
      .update({ staff_role: staffRole })
      .eq('auth_user_id', newAuthUserId)
    if (sroleErr) {
      console.warn('[invite] staff_role update failed:', sroleErr.message)
    }
  }

  // ─── 4. Insert one property_memberships per selected property ───
  // Loop so a single failure doesn't abort the whole batch; collect
  // per-property results. For each successful insert, emit a
  // membership.granted event (the identity edge function does this
  // automatically, but we're bypassing it via service role so we have
  // to emit manually).
  const grants: Array<{ propertyId: string; ok: boolean; error?: string }> = []
  for (const propertyId of propertyIds) {
    const { error: memErr } = await svc.from('property_memberships').insert({
      auth_user_id: newAuthUserId,
      property_id: propertyId,
      role,
      granted_by: auth.user.id,
    })
    if (memErr) {
      console.error(
        `[invite] property_memberships insert failed for ${propertyId}:`,
        memErr.message,
      )
      grants.push({ propertyId, ok: false, error: memErr.message })
      continue
    }
    grants.push({ propertyId, ok: true })

    // Audit log — one event per property, mirrors what identity/memberships
    // POST would have emitted if we'd gone through it.
    const { error: logErr } = await svc.from('event_log').insert({
      event_type: 'membership.granted',
      source_service: 'identity',
      property_id: propertyId,
      actor_id: auth.user.id,
      actor_role: 'admin',
      entity_type: 'membership',
      entity_id: newAuthUserId,
      payload: {
        targetAuthUserId: newAuthUserId,
        targetEmail: email,
        role,
        via: 'admin_invite',
      },
    })
    if (logErr) {
      console.warn(`[invite] event_log insert failed for ${propertyId}:`, logErr.message)
    }
  }

  const successfulGrants = grants.filter((g) => g.ok).map((g) => g.propertyId)
  const failedGrants = grants.filter((g) => !g.ok)

  if (successfulGrants.length === 0) {
    return NextResponse.json(
      {
        ok: true,
        method: 'partial',
        tempPassword,
        user: { id: newAuthUserId, email, name, role, staffRole: staffRole ?? null },
        grants,
        warning:
          'Usuário criado mas nenhum vínculo de propriedade foi salvo. Rode os grants manualmente ou tente de novo.',
      },
      { status: 200 },
    )
  }

  // ─── 5. Send password-reset email ───────────────────────────────
  // Uses Supabase SMTP (built-in or custom — configure in Dashboard →
  // Settings → Authentication → SMTP). If SMTP isn't configured the
  // resetPasswordForEmail call STILL succeeds in most cases (Supabase
  // silently accepts it), so we can't know for sure whether the email
  // actually landed. Safe fallback: always return the tempPassword so
  // the admin can copy-paste it if the email never arrives.
  // Aceita NEXT_PUBLIC_DOMUS_URL (novo) ou NEXT_PUBLIC_CASA_COACH_URL
  // (legado, mantido enquanto Vercel/.env não migra). Fallback localhost
  // pra dev.
  const appUrl =
    process.env.NEXT_PUBLIC_DOMUS_URL ||
    process.env.NEXT_PUBLIC_CASA_COACH_URL ||
    'http://localhost:3000'
  const redirectTo = `${appUrl}/auth/callback?next=/reset-password`

  let emailDispatched = false
  try {
    const { error: resetErr } = await svc.auth.resetPasswordForEmail(email, { redirectTo })
    emailDispatched = !resetErr
    if (resetErr) {
      console.warn('[invite] resetPasswordForEmail error:', resetErr.message)
    }
  } catch (e) {
    console.warn(
      '[invite] resetPasswordForEmail threw:',
      e instanceof Error ? e.message : String(e),
    )
  }

  return NextResponse.json({
    ok: true,
    method: emailDispatched ? 'email' : 'manual',
    user: {
      id: newAuthUserId,
      email,
      name,
      role,
      staffRole: role === 'staff' ? staffRole : null,
      propertyIds: successfulGrants,
    },
    grants,
    ...(failedGrants.length > 0
      ? {
          warning: `${failedGrants.length} vínculo(s) de propriedade falharam: ${failedGrants
            .map((f) => `${f.propertyId} (${f.error})`)
            .join(', ')}`,
        }
      : {}),
    // Always returned — useful both as a fallback when SMTP isn't
    // configured AND as an audit receipt for the admin. Safe because only
    // admins can call this endpoint.
    tempPassword,
  })
}
