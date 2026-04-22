'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'

/**
 * /admin is owner-only. Middleware already enforces this at the edge
 * (Rule 4 → /forbidden when role mismatch), but we guard client-side
 * too in case a previously-cached page hydrates before middleware runs.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { currentUser, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (loading) return
    if (!currentUser) return // (app) layout handles missing session
    if (currentUser.role !== 'owner') router.replace('/forbidden')
  }, [currentUser, loading, router])

  if (!loading && currentUser && currentUser.role !== 'owner') return null

  return <>{children}</>
}
