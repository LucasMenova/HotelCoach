'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import type { Property } from '@/lib/types'

// Fictional demo properties — used as fallback when the DB is empty or
// RLS returns no rows. IDs (sp-alphaville, rj-buzios, sp-fazenda) are
// kept as stable slugs across mock data files so everything lines up
// with the seeds; only the display names/locations are generic.
const defaultProperties: Property[] = [
  {
    id: 'sp-alphaville',
    name: 'Residência Principal',
    location: 'São Paulo, SP',
    type: 'primary',
    photoUrl: 'https://images.unsplash.com/photo-1613490493576-7fde63acd811?w=400',
    bedrooms: 6, bathrooms: 8, sqMeters: 850,
    acquired: '2019',
    status: 'active',
  },
  {
    id: 'rj-buzios',
    name: 'Casa de Praia',
    location: 'Rio de Janeiro, RJ',
    type: 'vacation',
    photoUrl: 'https://images.unsplash.com/photo-1499793983690-e29da59ef1c2?w=400',
    bedrooms: 4, bathrooms: 5, sqMeters: 420,
    acquired: '2021',
    status: 'active',
  },
  {
    id: 'sp-fazenda',
    name: 'Fazenda do Campo',
    location: 'Serra, SP',
    type: 'ranch',
    photoUrl: 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?w=400',
    bedrooms: 5, bathrooms: 6, sqMeters: 1200,
    acquired: '2023',
    status: 'active',
  },
]

function mapPropertyFromDb(r: Record<string, unknown>): Property {
  return {
    id: String(r.id),
    name: String(r.name),
    location: String(r.location),
    type: String(r.type || 'primary') as Property['type'],
    photoUrl: String(r.photo_url || ''),
    bedrooms: Number(r.bedrooms) || 0,
    bathrooms: Number(r.bathrooms) || 0,
    sqMeters: Number(r.sq_meters) || 0,
    acquired: r.acquired ? String(r.acquired) : undefined,
    status: String(r.status || 'active') as Property['status'],
  }
}

interface PropertyContextType {
  currentProperty: Property
  allProperties: Property[]
  switchProperty: (id: string) => void
  addProperty: (p: Property) => void
  /** True while memberships haven't been resolved yet. */
  loading: boolean
  /** True once loading finishes AND the user has zero accessible properties. */
  noAccess: boolean
}

const PropertyContext = createContext<PropertyContextType>({
  currentProperty: defaultProperties[0],
  allProperties: defaultProperties,
  switchProperty: () => {},
  addProperty: () => {},
  loading: true,
  noAccess: false,
})

const STORAGE_KEY = 'casa-coach-property'

export function PropertyProvider({ children }: { children: ReactNode }) {
  const { memberships, loading: authLoading, currentUser } = useAuth()
  const [rawProperties, setRawProperties] = useState<Property[]>(defaultProperties)
  const [currentId, setCurrentId] = useState<string | null>(null)

  // Fetch all properties from DB once. RLS already restricts to visible rows
  // (migration 007), so this naturally matches the membership list.
  useEffect(() => {
    supabase.from('properties').select('*').eq('status', 'active').then(({ data }) => {
      if (data && data.length > 0) setRawProperties(data.map(mapPropertyFromDb))
    })
  }, [])

  // Properties the current user actually has access to, derived from memberships.
  const allProperties = useMemo(() => {
    if (authLoading) return []
    if (!currentUser) return []
    const allowedIds = new Set(memberships.map((m) => m.propertyId))
    return rawProperties.filter((p) => allowedIds.has(p.id))
  }, [rawProperties, memberships, authLoading, currentUser])

  // Resolve current property once memberships land. Prefer persisted id if
  // still valid for this user; otherwise fall back to the first allowed one.
  useEffect(() => {
    if (authLoading) return
    if (allProperties.length === 0) {
      setCurrentId(null)
      return
    }
    const saved = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    const stillValid = saved && allProperties.some((p) => p.id === saved)
    const nextId = stillValid ? saved! : allProperties[0].id
    setCurrentId(nextId)
    if (nextId !== saved && typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, nextId)
    }
  }, [allProperties, authLoading])

  const switchProperty = useCallback(
    (id: string) => {
      if (!allProperties.some((p) => p.id === id)) {
        console.warn(`[PropertyContext] Blocked switch to ${id} — user has no membership.`)
        return
      }
      setCurrentId(id)
      if (typeof window !== 'undefined') localStorage.setItem(STORAGE_KEY, id)
    },
    [allProperties],
  )

  const addProperty = useCallback(
    (p: Property) => {
      setRawProperties((prev) => [...prev, p])
      supabase
        .from('properties')
        .upsert({
          id: p.id, name: p.name, location: p.location, type: p.type,
          photo_url: p.photoUrl || '', bedrooms: p.bedrooms, bathrooms: p.bathrooms,
          sq_meters: p.sqMeters, status: p.status || 'active',
        })
        .then(({ error }) => {
          if (error) console.error('DB addProperty:', error.message)
        })
      // Owner who just added a property should be able to switch to it
      // immediately; defer the actual switch until their membership lands.
      setCurrentId(p.id)
      if (typeof window !== 'undefined') localStorage.setItem(STORAGE_KEY, p.id)
    },
    [],
  )

  // currentProperty is typed as non-null. When the user has no memberships
  // the (app) layout intercepts with a "no access" screen before any
  // consumer renders, so falling back to a sentinel is safe.
  const currentProperty = useMemo(
    () =>
      allProperties.find((p) => p.id === currentId) ??
      allProperties[0] ??
      rawProperties[0] ??
      defaultProperties[0],
    [allProperties, currentId, rawProperties],
  )

  const value = useMemo<PropertyContextType>(
    () => ({
      currentProperty,
      allProperties,
      switchProperty,
      addProperty,
      loading: authLoading,
      noAccess: !authLoading && currentUser != null && allProperties.length === 0,
    }),
    [currentProperty, allProperties, switchProperty, addProperty, authLoading, currentUser],
  )

  return <PropertyContext.Provider value={value}>{children}</PropertyContext.Provider>
}

export const useProperty = () => useContext(PropertyContext)
