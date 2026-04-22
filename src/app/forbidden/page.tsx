'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { ShieldAlert, ArrowRight, LogOut } from 'lucide-react'
import { cn } from '@/lib/utils'

function dashboardPathFor(role: 'owner' | 'manager' | 'staff' | 'guest' | undefined): string {
  if (role === 'owner') return '/owner'
  if (role === 'manager') return '/manager'
  if (role === 'staff') return '/staff'
  return '/'
}

export default function ForbiddenPage() {
  const { currentUser, logout } = useAuth()
  const { t } = useTheme()
  const router = useRouter()

  const handleLogout = async () => {
    await logout()
    router.replace('/')
  }

  const dashboardPath = dashboardPathFor(currentUser?.role)

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <div className="h-1.5 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600" />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="mx-auto w-16 h-16 rounded-full bg-status-attention-soft border border-status-attention-border flex items-center justify-center mb-6">
            <ShieldAlert size={28} strokeWidth={1.5} className="text-status-attention" />
          </div>

          <h1 className="font-display text-3xl text-ink-600 mb-3">Acesso restrito</h1>
          <p className="text-sm text-ink-500 mb-1">
            Você não tem permissão para acessar essa área.
          </p>
          {currentUser && (
            <p className="text-xs text-ink-400 mb-8">
              Você está autenticado como <span className="font-medium text-ink-500">{currentUser.name}</span>
              {currentUser.role && (
                <> · {t(`role.${currentUser.role}`)}</>
              )}
            </p>
          )}

          <div className="space-y-3">
            {currentUser ? (
              <>
                <Link
                  href={dashboardPath}
                  className={cn(
                    'w-full rounded-lg bg-sage-600 text-white py-2.5 text-sm font-medium',
                    'hover:bg-sage-700 active:bg-sage-800 transition-colors',
                    'flex items-center justify-center gap-2',
                  )}
                >
                  Voltar para meu painel
                  <ArrowRight size={16} strokeWidth={1.5} />
                </Link>
                <button
                  onClick={handleLogout}
                  className="w-full rounded-lg border border-bone-300 bg-white text-ink-500 py-2.5 text-sm font-medium hover:bg-bone-50 transition-colors flex items-center justify-center gap-2"
                >
                  <LogOut size={16} strokeWidth={1.5} />
                  Sair da conta
                </button>
              </>
            ) : (
              <Link
                href="/login"
                className={cn(
                  'w-full rounded-lg bg-sage-600 text-white py-2.5 text-sm font-medium',
                  'hover:bg-sage-700 active:bg-sage-800 transition-colors',
                  'flex items-center justify-center gap-2',
                )}
              >
                Entrar
                <ArrowRight size={16} strokeWidth={1.5} />
              </Link>
            )}
          </div>

          <p className="text-[10px] text-ink-300 mt-10">
            {t('app.name')} · {t('app.luxury')}
          </p>
        </div>
      </div>
    </div>
  )
}
