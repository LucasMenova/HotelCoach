'use client'

import { useEffect, useState, FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { Lock, Eye, EyeOff, ArrowRight, Loader2, CheckCircle2 } from 'lucide-react'
import { cn } from '@/lib/utils'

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

  // Loading the session check
  if (hasRecoverySession === null || loading) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <Loader2 size={24} strokeWidth={1.5} className="animate-spin text-sage-500" />
      </div>
    )
  }

  // No session means the recovery link was invalid or expired.
  if (!hasRecoverySession) {
    return (
      <div className="min-h-screen bg-surface flex flex-col">
        <div className="h-1.5 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600" />
        <div className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-md text-center">
            <h1 className="font-display text-3xl text-ink-600 mb-3">Link inválido</h1>
            <p className="text-sm text-ink-500 mb-6">
              Este link de recuperação expirou ou já foi utilizado. Peça um novo.
            </p>
            <Link
              href="/forgot-password"
              className={cn(
                'inline-flex rounded-lg bg-sage-600 text-white py-2.5 px-5 text-sm font-medium',
                'hover:bg-sage-700 active:bg-sage-800 transition-colors',
                'items-center justify-center gap-2',
              )}
            >
              Pedir novo link
              <ArrowRight size={16} strokeWidth={1.5} />
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <div className="h-1.5 bg-gradient-to-r from-sage-400 via-sage-500 to-sage-600" />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <h1 className="font-display text-3xl text-ink-600 mb-2">
              {success ? 'Senha redefinida' : 'Nova senha'}
            </h1>
            <p className="text-ink-400 text-sm">
              {success
                ? 'Tudo certo — estamos entrando na sua conta.'
                : 'Escolha uma nova senha. Mínimo 8 caracteres.'}
            </p>
            <div className="w-16 h-px bg-bone-300 mx-auto mt-4" />
          </div>

          {error && (
            <div className="mb-5 rounded-lg border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
              {error}
            </div>
          )}

          {success ? (
            <div className="card-luxury p-6 text-center space-y-4">
              <div className="mx-auto w-14 h-14 rounded-full bg-sage-50 border border-sage-200 flex items-center justify-center">
                <CheckCircle2 size={26} strokeWidth={1.5} className="text-sage-600" />
              </div>
              <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-sage-500 mx-auto" />
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="card-luxury p-6 space-y-5" noValidate>
              <div className="space-y-1.5">
                <label htmlFor="password" className="block text-xs font-medium text-ink-500 uppercase tracking-wider">
                  Nova senha
                </label>
                <div className="relative">
                  <Lock
                    size={16}
                    strokeWidth={1.5}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none"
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
                    className={cn(
                      'w-full rounded-lg border border-bone-300 bg-white pl-10 pr-10 py-2.5 text-sm',
                      'text-ink-600 placeholder:text-ink-300',
                      'focus:outline-none focus:ring-2 focus:ring-sage-400 focus:border-sage-400',
                      'disabled:opacity-60 disabled:cursor-not-allowed transition-all',
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    tabIndex={-1}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-ink-400 hover:text-ink-500 transition-colors"
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? (
                      <EyeOff size={16} strokeWidth={1.5} />
                    ) : (
                      <Eye size={16} strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="confirm" className="block text-xs font-medium text-ink-500 uppercase tracking-wider">
                  Confirmar senha
                </label>
                <div className="relative">
                  <Lock
                    size={16}
                    strokeWidth={1.5}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none"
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
                disabled={submitting || !password || !confirm}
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

          <p className="text-[10px] text-ink-300 mt-6 text-center">
            {t('app.name')} · {t('app.luxury')}
          </p>
        </div>
      </div>
    </div>
  )
}
