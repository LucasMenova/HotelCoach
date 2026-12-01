'use client'

import { useEffect, useState, FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { Lock, Eye, EyeOff, ArrowRight, Loader2, CheckCircle2, Check, KeyRound } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AuthShell, AuthPending } from '@/components/auth/AuthShell'

function dashboardPathFor(role: 'owner' | 'manager' | 'staff' | 'guest' | undefined): string {
  if (role === 'owner') return '/owner'
  if (role === 'manager') return '/manager'
  if (role === 'staff') return '/staff'
  return '/'
}

export default function ResetPasswordPage() {
  const { currentUser, loading } = useAuth()
  const { t } = useTheme()
  const router = useRouter()

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasRecoverySession, setHasRecoverySession] = useState<boolean | null>(null)

  // On mount, confirm there is a valid session (the callback should have set
  // one). If not, the user arrived here without a reset link — bounce them.
  useEffect(() => {
    let alive = true
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return
      setHasRecoverySession(Boolean(data.session))
    })
    return () => {
      alive = false
    }
  }, [])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting) return

    if (password.length < 8) {
      setError('A senha deve ter pelo menos 8 caracteres.')
      return
    }
    if (password !== confirm) {
      setError('As senhas não coincidem.')
      return
    }

    setSubmitting(true)
    setError(null)

    const { error: err } = await supabase.auth.updateUser({ password })

    if (err) {
      setError(
        /same password/i.test(err.message)
          ? 'A nova senha não pode ser igual à anterior.'
          : err.message,
      )
      setSubmitting(false)
      return
    }

    setSuccess(true)
    setSubmitting(false)

    // Redirect shortly after — AuthContext will rehydrate with the new token.
    setTimeout(() => {
      const target = currentUser ? dashboardPathFor(currentUser.role) : '/login'
      router.replace(target)
    }, 1400)
  }

  const footer = (
    <p className="mono-label mt-7 text-center">
      {t('app.name')} · {new Date().getFullYear()}
    </p>
  )

  // Loading the session check
  if (hasRecoverySession === null || loading) {
    return <AuthPending caption="Verificando link…" />
  }

  // No session means the recovery link was invalid or expired.
  if (!hasRecoverySession) {
    return (
      <AuthShell
        panelKicker="Redefinir senha"
        panelTitle={
          <>
            Um link novo, <em className="not-italic text-clay-300">em segundos.</em>
          </>
        }
        panelLede="Links de recuperação valem uma única vez. Peça outro quando precisar."
      >
        <div className="glass-strong liquid-edge rounded-[28px] p-7 text-center">
          <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-status-attention-soft ring-1 ring-inset ring-status-attention-border">
            <KeyRound size={24} strokeWidth={1.5} className="text-status-attention-text" />
          </span>
          <p className="kicker mb-2">Acesso</p>
          <h1 className="font-display text-[30px] leading-tight tracking-[-0.02em] text-ink-700">Link inválido.</h1>
          <p className="mt-2 text-sm text-ink-400">Este link expirou ou já foi usado. Peça um novo.</p>
          <Link href="/forgot-password" className="cc-btn-primary w-full !py-3.5 !text-[15px] mt-6">
            Pedir novo link
            <ArrowRight size={16} strokeWidth={1.5} />
          </Link>
        </div>
        {footer}
      </AuthShell>
    )
  }

  const inputClass = cn(
    'w-full rounded-[14px] pl-11 pr-3 py-3 input text-base sm:text-sm',
    'disabled:opacity-60 disabled:cursor-not-allowed',
  )
  const longEnough = password.length >= 8
  const matches = confirm.length > 0 && password === confirm

  return (
    <AuthShell
      panelKicker="Redefinir senha"
      panelTitle={
        <>
          Uma chave nova, <em className="not-italic text-clay-300">a mesma casa.</em>
        </>
      }
      panelLede="Escolha uma senha que só você saiba."
    >
      <div className="mb-8">
        <p className="kicker mb-3">Acesso</p>
        <h1 className="font-display text-[34px] leading-tight tracking-[-0.02em] text-ink-700">
          {success ? 'Senha redefinida.' : 'Nova senha.'}
        </h1>
        <p className="mt-2 text-sm text-ink-400">
          {success ? 'Entrando na sua conta.' : 'Mínimo de 8 caracteres.'}
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in"
        >
          {error}
        </div>
      )}

      {success ? (
        <div className="glass-strong liquid-edge rounded-[28px] p-7 text-center animate-scale-in">
          <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20">
            <CheckCircle2 size={26} strokeWidth={1.5} className="text-sage-600" />
          </span>
          <p className="inline-flex items-center gap-2 text-sm text-ink-400">
            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
            Redirecionando…
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="glass-strong liquid-edge p-7 space-y-5 rounded-[28px]" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="password" className="cc-label">
              Nova senha
            </label>
            <div className="relative">
              <Lock
                size={16}
                strokeWidth={1.5}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
              />
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                autoFocus
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                disabled={submitting}
                className={cn(inputClass, '!pr-11')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                tabIndex={-1}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-ink-400 hover:text-ink-700 transition-colors z-10"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirm" className="cc-label">
              Confirmar senha
            </label>
            <div className="relative">
              <Lock
                size={16}
                strokeWidth={1.5}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
              />
              <input
                id="confirm"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Digite novamente"
                disabled={submitting}
                className={inputClass}
              />
            </div>
          </div>

          <ul className="flex flex-wrap gap-x-5 gap-y-1.5" aria-live="polite">
            <Requirement met={longEnough} label="8 caracteres" />
            <Requirement met={matches} label="Senhas iguais" />
          </ul>

          <button
            type="submit"
            disabled={submitting || !password || !confirm}
            className="cc-btn-primary w-full !py-3.5 !text-[15px]"
          >
            {submitting ? (
              <>
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                Salvando…
              </>
            ) : (
              <>
                Salvar nova senha
                <ArrowRight size={16} strokeWidth={1.5} />
              </>
            )}
          </button>
        </form>
      )}

      {footer}
    </AuthShell>
  )
}

function Requirement({ met, label }: { met: boolean; label: string }) {
  return (
    <li
      className={cn(
        'inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] transition-colors duration-mh-base',
        met ? 'text-sage-600' : 'text-ink-300',
      )}
    >
      <span
        className={cn(
          'flex h-4 w-4 items-center justify-center rounded-full border transition-colors duration-mh-base',
          met ? 'border-sage-500/40 bg-sage-500/15' : 'border-bone-300',
        )}
      >
        {met && <Check size={10} strokeWidth={1.5} />}
      </span>
      {label}
    </li>
  )
}
