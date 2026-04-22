'use client'

import { Suspense, useEffect, useState, FormEvent } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { Mail, Lock, Eye, EyeOff, ArrowRight, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

function dashboardPathFor(role: 'owner' | 'manager' | 'staff' | 'guest' | undefined): string {
  if (role === 'owner') return '/owner'
  if (role === 'manager') return '/manager'
  if (role === 'staff') return '/staff'
  return '/'
}

function LoginForm() {
  const { login, currentUser, loading } = useAuth()
  const { t } = useTheme()
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextPath = searchParams.get('next')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // If already logged in (or login succeeds and AuthContext hydrates), redirect.
  useEffect(() => {
    if (loading) return
    if (!currentUser) return
    const target = nextPath && nextPath.startsWith('/') ? nextPath : dashboardPathFor(currentUser.role)
    router.replace(target)
  }, [currentUser, loading, nextPath, router])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting) return

    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail || !password) {
      setError('Preencha email e senha.')
      return
    }

    setSubmitting(true)
    setError(null)
    const { error: loginErr } = await login(trimmedEmail, password)
    if (loginErr) {
      const friendly = /invalid login credentials/i.test(loginErr)
        ? 'Email ou senha incorretos.'
        : /email not confirmed/i.test(loginErr)
          ? 'Confirme seu email antes de entrar.'
          : /rate limit/i.test(loginErr)
            ? 'Muitas tentativas. Aguarde um minuto e tente novamente.'
            : loginErr
      setError(friendly)
      setSubmitting(false)
      return
    }
    // success — useEffect above handles redirect once AuthContext hydrates.
    // Keep submitting=true so button stays disabled during hydration.
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <div className="h-1.5 bg-gradient-to-r from-sage-400 via-sage-500 to-sage-600" />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          {/* Header */}
          <div className="text-center mb-8">
            <h1 className="font-display text-4xl text-ink-600 mb-2">{t('app.name')}</h1>
            <p className="text-ink-400 text-sm">Entre com seu email e senha</p>
            <div className="w-16 h-px bg-bone-300 mx-auto mt-4" />
          </div>

          {error && (
            <div className="mb-5 rounded-lg border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="card-luxury p-6 space-y-5" noValidate>
            {/* Email */}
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

            {/* Password */}
            <div className="space-y-1.5">
              <label htmlFor="password" className="block text-xs font-medium text-ink-500 uppercase tracking-wider">
                Senha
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
                  autoComplete="current-password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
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
              <div className="flex justify-end pt-1">
                <Link
                  href="/forgot-password"
                  className="text-xs text-ink-400 hover:text-sage-600 transition-colors"
                >
                  Esqueci minha senha
                </Link>
              </div>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={submitting || !email || !password}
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

          {/* Divider + demo link */}
          <div className="mt-6 flex flex-col items-center gap-3">
            <div className="flex items-center gap-3 w-full">
              <div className="flex-1 h-px bg-bone-200" />
              <span className="text-[10px] text-ink-300 uppercase tracking-widest">ou</span>
              <div className="flex-1 h-px bg-bone-200" />
            </div>
            <Link
              href="/demo"
              className="text-xs text-ink-400 hover:text-ink-500 transition-colors"
            >
              Entrar como demonstração →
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

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface flex items-center justify-center">
          <Loader2 size={24} strokeWidth={1.5} className="animate-spin text-sage-500" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  )
}
