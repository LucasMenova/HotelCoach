'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Sidebar from '@/components/layout/Sidebar'
import MobileNav from '@/components/layout/MobileNav'
import { useAuth } from '@/contexts/AuthContext'
import { useProperty } from '@/contexts/PropertyContext'
import { ShieldAlert, LogOut } from 'lucide-react'
import { SmartLoader } from '@/components/loading/SmartLoader'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { currentUser, loading, logout } = useAuth()
  const { noAccess, loading: propertyLoading } = useProperty()
  const router = useRouter()

  useEffect(() => {
    if (!loading && !currentUser) {
      router.push('/')
    }
  }, [currentUser, loading, router])

  if (loading || propertyLoading) {
    // SmartLoader: tela limpa por 1s, depois jogo. Imediato se offline.
    return <SmartLoader caption="Carregando seu hotel · espaço, seta ou toque pra pular as malas" />
  }

  // Sem currentUser: useEffect dispara router.push('/'). SmartLoader cobre
  // o gap sem flash branco e sem mostrar jogo se redirect for rápido.
  if (!currentUser) {
    return <SmartLoader caption="Redirecionando ao login…" delayMs={500} />
  }

  // User is authenticated but has no property memberships — show a dedicated
  // empty state instead of an empty/broken dashboard.
  if (noAccess) {
    return (
      <div className="min-h-screen flex flex-col bg-surface">
        <div className="h-1.5 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600" />
        <div className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-md text-center">
            <div className="mx-auto w-16 h-16 rounded-full bg-status-attention-soft border border-status-attention-border flex items-center justify-center mb-6">
              <ShieldAlert size={28} strokeWidth={1.5} className="text-status-attention" />
            </div>
            <h1 className="font-display text-3xl text-ink-600 mb-3">Sem acesso a propriedades</h1>
            <p className="text-sm text-ink-500 mb-6">
              Sua conta ainda não foi vinculada a nenhum hotel. Peça para um proprietário lhe dar acesso.
            </p>
            <button
              onClick={async () => {
                await logout()
                router.replace('/')
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-bone-300 bg-white px-5 py-2.5 text-sm font-medium text-ink-500 hover:bg-bone-50 transition-colors"
            >
              <LogOut size={16} strokeWidth={1.5} />
              Sair da conta
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen bg-surface overflow-x-hidden">
      <Sidebar />
      <div className="flex-1 md:ml-64 min-h-screen pb-20 md:pb-0 w-0 min-w-0">
        {children}
      </div>
      <MobileNav />
    </div>
  )
}
