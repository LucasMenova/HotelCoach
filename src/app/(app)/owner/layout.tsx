'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'

export default function OwnerLayout({ children }: { children: React.ReactNode }) {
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
