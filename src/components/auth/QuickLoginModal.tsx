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

const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD || 'demo-casa-coach-2026'
const IS_DEV = process.env.NODE_ENV !== 'production'

/**
 * Small password-confirmation modal fired by the avatar picker. Keeps the
 * one-click-ish demo feel but forces real credentials — every login goes
 * through Supabase Auth with a password the user actually typed.
 *
 * In development a discreet "Usar senha demo" link prefills the shared demo
 * password so stakeholder walkthroughs stay fast.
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qlm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-700/40 backdrop-blur-sm animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="w-full max-w-sm mx-4 card-luxury p-6 relative">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="absolute top-3 right-3 p-1.5 text-ink-400 hover:text-ink-500 disabled:opacity-40 transition-colors"
          aria-label="Fechar"
        >
          <X size={16} strokeWidth={1.5} />
        </button>

        <div className="text-center mb-5">
          <p className="text-[10px] text-ink-400 uppercase tracking-widest mb-1">Entrar como</p>
          <p id="qlm-title" className="font-display text-2xl text-ink-600">{userName}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1">
            <label htmlFor="qlm-email" className="block text-[10px] font-medium text-ink-500 uppercase tracking-wider">
              Email
            </label>
            <div className="relative">
              <Mail size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none" />
              <input
                id="qlm-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
                className={cn(
                  'w-full rounded-lg border border-bone-300 bg-white pl-9 pr-3 py-2 text-sm',
                  'text-ink-600 placeholder:text-ink-300',
                  'focus:outline-none focus:ring-2 focus:ring-sage-400 focus:border-sage-400',
                  'disabled:opacity-60 disabled:cursor-not-allowed',
                )}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="qlm-password" className="block text-[10px] font-medium text-ink-500 uppercase tracking-wider">
              Senha
            </label>
            <div className="relative">
              <Lock size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none" />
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
                className={cn(
                  'w-full rounded-lg border border-bone-300 bg-white pl-9 pr-9 py-2 text-sm',
                  'text-ink-600 placeholder:text-ink-300',
                  'focus:outline-none focus:ring-2 focus:ring-sage-400 focus:border-sage-400',
                  'disabled:opacity-60 disabled:cursor-not-allowed',
                )}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                tabIndex={-1}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-ink-400 hover:text-ink-500"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? <EyeOff size={14} strokeWidth={1.5} /> : <Eye size={14} strokeWidth={1.5} />}
              </button>
            </div>

            {IS_DEV && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setPassword(DEMO_PASSWORD)}
                  disabled={submitting}
                  className="text-[10px] text-ink-400 hover:text-sage-600 disabled:opacity-40 transition-colors"
                >
                  Usar senha demo
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-md border border-status-alert-border bg-status-alert-soft px-3 py-2 text-xs text-status-alert-text">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !password}
            className={cn(
              'w-full rounded-lg bg-sage-600 text-white py-2 text-sm font-medium',
              'hover:bg-sage-700 active:bg-sage-800 transition-colors',
              'disabled:opacity-60 disabled:cursor-not-allowed',
              'flex items-center justify-center gap-2',
            )}
          >
            {submitting ? (
              <>
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                Entrando…
              </>
            ) : (
              <>
                Entrar
                <ArrowRight size={14} strokeWidth={1.5} />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
