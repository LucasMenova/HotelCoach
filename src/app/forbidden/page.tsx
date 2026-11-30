'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { ShieldAlert, ArrowRight, LogOut } from 'lucide-react'
import { AuthShell } from '@/components/auth/AuthShell'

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
  const firstName = currentUser?.name?.split(' ')[0]

  return (
    <AuthShell
      panelKicker="Acesso por função"
      panelTitle={
        <>
          Cada função, <em className="not-italic text-clay-300">sua superfície.</em>
        </>
      }
      panelLede="O que você vê no Mobius Hotel segue o seu papel no hotel."
    >
      <div className="glass-strong liquid-edge rounded-[28px] p-7 text-center">
        <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-status-attention-soft ring-1 ring-inset ring-status-attention-border">
          <ShieldAlert size={24} strokeWidth={1.5} className="text-status-attention-text" />
        </span>
        <p className="kicker mb-2">Acesso</p>
        <h1 className="font-display text-[32px] leading-tight tracking-[-0.02em] text-ink-700">Acesso restrito.</h1>
        <p className="mt-2 text-sm text-ink-400">Esta área não faz parte do seu perfil.</p>

        {currentUser && (
          <p className="mono-label mt-5">
            {firstName}
            {currentUser.role && <> · {t(`role.${currentUser.role}`)}</>}
          </p>
        )}

        <div className="mt-7 space-y-3">
          {currentUser ? (
            <>
              <Link href={dashboardPath} className="cc-btn-primary w-full !py-3.5 !text-[15px]">
                Voltar para meu painel
                <ArrowRight size={16} strokeWidth={1.5} />
              </Link>
              <button type="button" onClick={handleLogout} className="cc-btn-secondary w-full !py-3">
                <LogOut size={16} strokeWidth={1.5} />
                Sair da conta
              </button>
            </>
          ) : (
            <Link href="/login" className="cc-btn-primary w-full !py-3.5 !text-[15px]">
              Entrar
              <ArrowRight size={16} strokeWidth={1.5} />
            </Link>
          )}
        </div>
      </div>

      <p className="mono-label mt-7 text-center">
        {t('app.name')} · {new Date().getFullYear()}
      </p>
    </AuthShell>
  )
}
