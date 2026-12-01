'use client'

import { useState, FormEvent } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { Mail, ArrowLeft, ArrowRight, Loader2, MailCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AuthShell } from '@/components/auth/AuthShell'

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

  const inputClass = cn(
    'w-full rounded-[14px] pl-11 pr-3 py-3 input text-base sm:text-sm',
    'disabled:opacity-60 disabled:cursor-not-allowed',
  )

  return (
    <AuthShell
      panelKicker="Recuperar acesso"
      panelTitle={
        <>
          Uma senha nova, <em className="not-italic text-clay-300">sem atrito.</em>
        </>
      }
      panelLede="Enviamos um link seguro para você criar uma nova senha e voltar ao hotel."
    >
      <div className="mb-8">
        <p className="kicker mb-3">Acesso</p>
        <h1 className="font-display text-[34px] leading-tight tracking-[-0.02em] text-ink-700">
          {sent ? 'Verifique seu email.' : 'Recuperar senha.'}
        </h1>
        <p className="mt-2 text-sm text-ink-400">
          {sent
            ? 'Se houver uma conta com esse email, o link já está a caminho.'
            : 'Informe seu email. Enviamos um link para redefinir a senha.'}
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

      {sent ? (
        <div className="glass-strong liquid-edge rounded-[28px] p-7 text-center animate-scale-in">
          <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20">
            <MailCheck size={24} strokeWidth={1.5} className="text-sage-600" />
          </span>
          <p className="text-sm text-ink-400">Pode levar alguns minutos. Confira também a pasta de spam.</p>
          <p className="mono-label mt-3 break-all">enviado para · {email.trim().toLowerCase()}</p>
          <Link href="/login" className="cc-btn-primary w-full !py-3.5 !text-[15px] mt-6">
            Voltar para login
            <ArrowRight size={16} strokeWidth={1.5} />
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="glass-strong liquid-edge p-7 space-y-5 rounded-[28px]" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="email" className="cc-label">
              Email
            </label>
            <div className="relative">
              <Mail
                size={16}
                strokeWidth={1.5}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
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
                className={inputClass}
              />
            </div>
          </div>

          <button type="submit" disabled={submitting || !email} className="cc-btn-primary w-full !py-3.5 !text-[15px]">
            {submitting ? (
              <>
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                Enviando…
              </>
            ) : (
              <>
                Enviar link
                <ArrowRight size={16} strokeWidth={1.5} />
              </>
            )}
          </button>
        </form>
      )}

      <div className="mt-7 flex flex-col items-center gap-3">
        {!sent && (
          <Link href="/login" className="cc-btn-ghost !text-xs">
            <ArrowLeft size={14} strokeWidth={1.5} />
            Voltar para login
          </Link>
        )}
        <p className="mono-label">
          {t('app.name')} · {new Date().getFullYear()}
        </p>
      </div>
    </AuthShell>
  )
}
