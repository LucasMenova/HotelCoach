'use client'

import { Suspense, useEffect, useState, FormEvent } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import { Mail, Lock, Eye, EyeOff, ArrowRight, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SmartLoader } from '@/components/loading/SmartLoader'
import { Logo } from '@/components/brand/Logo'
import { MobiusHero } from '@/components/fx/MobiusHero'
import { Reveal } from '@/components/fx/Motion'

function dashboardPathFor(role: 'owner' | 'manager' | 'staff' | 'guest' | undefined): string {
  if (role === 'owner') return '/owner'
  if (role === 'manager') return '/manager'
  if (role === 'staff') return '/staff'
  return '/'
}

function LoginForm() {
  const { login, currentUser, loading } = useAuth()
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

  const inputClass = cn(
    'w-full rounded-[14px] pl-11 pr-3 py-3 text-sm input',
    'disabled:opacity-60 disabled:cursor-not-allowed',
  )

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.15fr_1fr]">
      {/* Painel imersivo — fita de Möbius 3D em vidro sobre petróleo */}
      <section className="relative overflow-hidden mob-canvas !min-h-[42vh] lg:!min-h-screen flex flex-col justify-between p-8 lg:p-14">
        <div className="relative z-10 flex items-center justify-between">
          <Logo variant="primary" theme="ink" size={34} animated />
          <span className="mob-kicker hidden sm:inline">Sistema operacional · hotel boutique</span>
        </div>

        <MobiusHero dark className="absolute right-[-16%] top-0 h-[42%] w-[64%] opacity-90 lg:opacity-100 lg:right-[2%] lg:top-[9%] lg:h-[58%] lg:w-[72%]" />

        <div className="relative z-10 max-w-xl">
          <Reveal delay={0.15}>
            <p className="mob-kicker mb-4">Uma fita · uma superfície</p>
            <h1 className="font-display text-[40px] leading-[1.02] lg:text-[64px] tracking-[-0.03em] text-bone-100">
              Seu hotel inteiro, <em className="not-italic text-clay-300">sem emendas.</em>
            </h1>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-mob-marfim-muted">
              Reservas, canais, receita, governança e hóspede numa única superfície contínua.
            </p>
          </Reveal>
          <Reveal delay={0.3} className="mt-8 hidden sm:flex flex-wrap gap-2">
            {['Reservas', 'Channel manager', 'Revenue', 'Check-in digital', 'Governança', 'Financeiro'].map((f) => (
              <span
                key={f}
                className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[12px] text-bone-200 backdrop-blur-md"
              >
                {f}
              </span>
            ))}
          </Reveal>
        </div>
      </section>

      {/* Formulário de vidro */}
      <section className="relative flex flex-col items-center justify-center px-5 py-12 lg:px-12">
        <Reveal className="w-full max-w-md">
          <div className="mb-8">
            <p className="kicker mb-3">Acesso</p>
            <h2 className="font-display text-[34px] leading-tight tracking-[-0.02em] text-ink-700">Bem-vindo de volta.</h2>
            <p className="mt-2 text-sm text-ink-400">Entre com seu email e senha.</p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in"
            >
              {error}
            </div>
          )}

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

            <div className="space-y-1.5">
              <label htmlFor="password" className="cc-label">
                Senha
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
                  autoComplete="current-password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={submitting}
                  className={cn(inputClass, '!pr-11')}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  tabIndex={-1}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-ink-400 hover:text-ink-700 transition-colors z-10"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showPassword ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                </button>
              </div>
              <div className="flex justify-end pt-1">
                <Link href="/forgot-password" className="text-xs text-ink-400 hover:text-clay-500 transition-colors">
                  Esqueci minha senha
                </Link>
              </div>
            </div>

            <button type="submit" disabled={submitting || !email || !password} className="cc-btn-primary w-full !py-3.5 !text-[15px]">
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

          <div className="mt-7 flex flex-col items-center gap-3">
            <div className="flex items-center gap-3 w-full">
              <div className="flex-1 cc-rule" />
              <span className="mono-label">ou</span>
              <div className="flex-1 cc-rule" />
            </div>
            <Link href="/demo" className="cc-btn-secondary">
              Explorar a demonstração
              <ArrowRight size={14} strokeWidth={1.5} />
            </Link>
            <p className="mono-label mt-3">Mobius Hotel · {new Date().getFullYear()}</p>
          </div>
        </Reveal>
      </section>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<SmartLoader />}>
      <LoginForm />
    </Suspense>
  )
}
