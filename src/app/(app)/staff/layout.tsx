'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'

const ALLOWED = new Set(['owner', 'manager', 'staff'])

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  const { currentUser, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (loading) return
    if (!currentUser) return
    if (!ALLOWED.has(currentUser.role)) router.replace('/forbidden')
  }, [currentUser, loading, router])

  if (!loading && currentUser && !ALLOWED.has(currentUser.role)) return null

  return <>{children}</>
}
