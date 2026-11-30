'use client'

import { useEffect, useState, FormEvent } from 'react'
import { X, Mail, Lock, Eye, EyeOff, ArrowRight, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

interface QuickLoginModalProps {
  open: boolean
  onClose: () => void
  /** Email pre-filled on open. Editable in case the user wants to override. */
  prefilledEmail: string
  /** Display name shown in the modal title. */
  userName: string
  /** Called with trimmed/lowercased email and raw password. */
  onSubmit: (email: string, password: string) => Promise<{ error: string | null }>
}

const IS_DEV = process.env.NODE_ENV !== 'production'
// Sem fallback no código: tudo que é NEXT_PUBLIC_* vai para o bundle do
// navegador. O atalho só existe em desenvolvimento e só se a variável local
// estiver definida (nunca defina NEXT_PUBLIC_DEMO_PASSWORD na Vercel).
const DEMO_PASSWORD = IS_DEV ? (process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? '') : ''

/**
 * Small password-confirmation modal fired by the avatar picker. Keeps the
 * one-click-ish demo feel but forces real credentials — every login goes
 * through Supabase Auth with a password the user actually typed.
 *
 * In development, when NEXT_PUBLIC_DEMO_PASSWORD is set locally, a discreet
 * "Usar senha demo" link prefills it so walkthroughs stay fast.
 */
export default function QuickLoginModal({
  open,
  onClose,
  prefilledEmail,
  userName,
  onSubmit,
}: QuickLoginModalProps) {
  const [email, setEmail] = useState(prefilledEmail)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Reset state whenever the modal opens for a new user
  useEffect(() => {
    if (!open) return
    setEmail(prefilledEmail)
    setPassword('')
    setShowPassword(false)
    setError(null)
    setSubmitting(false)
  }, [open, prefilledEmail])

  // Close on Escape
  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [open, onClose, submitting])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting) return
    if (!password) {
      setError('Digite sua senha.')
      return
    }
    setSubmitting(true)
    setError(null)

    const { error: err } = await onSubmit(email.trim().toLowerCase(), password)
    if (err) {
      setError(
        /invalid login credentials/i.test(err)
          ? 'Senha incorreta.'
          : /rate limit/i.test(err)
            ? 'Muitas tentativas. Aguarde um minuto.'
            : err,
      )
      setSubmitting(false)
      return
    }
    // Success — keep submitting=true so the button stays disabled while the
    // parent page redirects. If the user bails, onClose() resets state.
  }

  if (!open) return null

  const inputClass = cn(
    'w-full rounded-[14px] pl-11 pr-3 py-3 input text-base sm:text-sm',
    'disabled:opacity-60 disabled:cursor-not-allowed',
  )
  const initial = userName.trim().charAt(0).toUpperCase() || 'M'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qlm-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-900/55 p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="relative w-full max-w-sm glass-strong liquid-edge rounded-[28px] p-7 animate-scale-in">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="absolute top-4 right-4 z-10 flex h-8 w-8 items-center justify-center rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/5 dark:hover:bg-bone-100/10 disabled:opacity-40 transition-colors duration-mh-fast"
          aria-label="Fechar"
        >
          <X size={16} strokeWidth={1.5} />
        </button>

        <div className="mb-6 flex flex-col items-center text-center">
          <span
            aria-hidden
            className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-ink-700 font-display text-[24px] text-bone-100 shadow-glass ring-1 ring-inset ring-bone-100/10"
          >
            {initial}
          </span>
          <p className="kicker mb-1.5">Entrar como</p>
          <p id="qlm-title" className="font-display text-[26px] leading-tight tracking-[-0.02em] text-ink-700">
            {userName}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="qlm-email" className="cc-label">
              Email
            </label>
            <div className="relative">
              <Mail
                size={16}
                strokeWidth={1.5}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
              />
              <input
                id="qlm-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
                className={inputClass}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="qlm-password" className="cc-label">
              Senha
            </label>
            <div className="relative">
              <Lock
                size={16}
                strokeWidth={1.5}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
              />
              <input
                id="qlm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                autoFocus
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                placeholder="••••••••"
                className={cn(inputClass, '!pr-11')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                tabIndex={-1}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 p-1.5 rounded-full text-ink-400 hover:text-ink-700 transition-colors"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
              </button>
            </div>

            {DEMO_PASSWORD && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setPassword(DEMO_PASSWORD)}
                  disabled={submitting}
                  className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-400 hover:text-clay-500 disabled:opacity-40 transition-colors"
                >
                  Usar senha demo
                </button>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-3.5 py-2.5 text-xs text-status-alert-text animate-scale-in"
            >
              {error}
            </div>
          )}

          <button type="submit" disabled={submitting || !password} className="cc-btn-primary w-full !py-3.5 !text-[15px]">
            {submitting ? (
              <>
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                Entrando…
              </>
            ) : (
              <>
                Entrar
                <ArrowRight size={16} strokeWidth={1.5} />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
