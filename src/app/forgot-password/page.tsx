'use client'

import { useState, FormEvent } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { Mail, ArrowLeft, Loader2, CheckCircle2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export default function ForgotPasswordPage() {
  const { t } = useTheme()

  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting || sent) return

    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail) {
      setError('Informe seu email.')
      return
    }

    setSubmitting(true)
    setError(null)

    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const redirectTo = `${origin}/auth/callback?next=/reset-password`

    const { error: err } = await supabase.auth.resetPasswordForEmail(trimmedEmail, { redirectTo })

    if (err && !/rate limit/i.test(err.message)) {
      // We intentionally swallow "user not found" errors to avoid enumeration,
      // but surface rate-limit and generic errors so users know to wait/retry.
      console.warn('[forgot-password] resetPasswordForEmail:', err.message)
    }

    if (err && /rate limit/i.test(err.message)) {
      setError('Muitas tentativas. Aguarde um minuto e tente novamente.')
      setSubmitting(false)
      return
    }

    // Always show success — don't reveal whether email exists.
    setSent(true)
    setSubmitting(false)
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <div className="h-1.5 bg-gradient-to-r from-sage-400 via-sage-500 to-sage-600" />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <h1 className="font-display text-3xl text-ink-600 mb-2">
              {sent ? 'Verifique seu email' : 'Recuperar senha'}
            </h1>
            <p className="text-ink-400 text-sm">
              {sent
                ? 'Se houver uma conta com esse email, enviamos um link para criar uma nova senha.'
                : 'Informe seu email e enviaremos um link para redefinir sua senha.'}
            </p>
            <div className="w-16 h-px bg-bone-300 mx-auto mt-4" />
          </div>

          {error && (
            <div className="mb-5 rounded-lg border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
              {error}
            </div>
          )}

          {sent ? (
            <div className="card-luxury p-6 text-center space-y-4">
              <div className="mx-auto w-14 h-14 rounded-full bg-sage-50 border border-sage-200 flex items-center justify-center">
                <CheckCircle2 size={26} strokeWidth={1.5} className="text-sage-600" />
              </div>
              <p className="text-sm text-ink-500">
                Pode levar alguns minutos. Confira também a pasta de spam.
              </p>
              <Link
                href="/login"
                className={cn(
                  'w-full rounded-lg bg-sage-600 text-white py-2.5 text-sm font-medium',
                  'hover:bg-sage-700 active:bg-sage-800 transition-colors',
                  'flex items-center justify-center gap-2',
                )}
              >
                Voltar para login
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="card-luxury p-6 space-y-5" noValidate>
              <div className="space-y-1.5">
                <label htmlFor="email" className="block text-xs font-medium text-ink-500 uppercase tracking-wider">
                  Email
                </label>
                <div className="relative">
                  <Mail
                    size={16}
                    strokeWidth={1.5}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none"
                  />
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    autoFocus
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seu@email.com"
                    disabled={submitting}
                    className={cn(
                      'w-full rounded-lg border border-bone-300 bg-white pl-10 pr-3 py-2.5 text-sm',
                      'text-ink-600 placeholder:text-ink-300',
                      'focus:outline-none focus:ring-2 focus:ring-sage-400 focus:border-sage-400',
                      'disabled:opacity-60 disabled:cursor-not-allowed transition-all',
                    )}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || !email}
                className={cn(
                  'w-full rounded-lg bg-sage-600 text-white py-2.5 text-sm font-medium',
                  'hover:bg-sage-700 active:bg-sage-800 transition-colors',
                  'disabled:opacity-60 disabled:cursor-not-allowed',
                  'flex items-center justify-center gap-2',
                )}
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                    Enviando…
                  </>
                ) : (
                  'Enviar link de recuperação'
                )}
              </button>
            </form>
          )}

          <div className="mt-6 flex flex-col items-center gap-3">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-500 transition-colors"
            >
              <ArrowLeft size={12} strokeWidth={1.5} />
              Voltar para login
            </Link>
            <p className="text-[10px] text-ink-300 mt-2">
              {t('app.name')} · {t('app.luxury')}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
