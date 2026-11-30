'use client'

// Password login, Mobius Hotel brand.
//
// Security note: password over TLS, Supabase bcrypt at rest. We guard
// `admin_access` at the login step itself so non-admins get immediate
// feedback instead of bouncing through middleware on the next request.

import { Suspense, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import toast from 'react-hot-toast'
import { createClient } from '@/lib/supabase-browser'
import { Loader2, ArrowRight } from 'lucide-react'
import { Logo, MobiusMark } from '@/components/Logo'

function LoginForm() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const sp = useSearchParams()
  const next = sp.get('next') ?? '/'

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!email || !password || pending) return

    startTransition(async () => {
      const supabase = createClient()
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      })
      if (error) {
        toast.error(error.message)
        return
      }

      const hasAdminAccess = Boolean(data.user?.app_metadata?.admin_access === true)
      if (!hasAdminAccess) {
        await supabase.auth.signOut()
        toast.error('Esta conta não tem acesso ao admin.')
        return
      }

      router.push(next)
      router.refresh()
    })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div>
        <label className="cc-label" htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          required
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="cc-input !py-3"
          placeholder="voce@mobiushotel.com.br"
          autoComplete="email"
        />
      </div>

      <div>
        <label className="cc-label" htmlFor="password">Senha</label>
        <input
          id="password"
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="cc-input !py-3"
          placeholder="••••••••"
          autoComplete="current-password"
        />
      </div>

      <button type="submit" className="cc-btn-primary w-full !py-3 !text-[14px]" disabled={pending || !email || !password}>
        {pending ? (
          <>
            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
            Entrando
          </>
        ) : (
          <>
            Entrar
            <ArrowRight size={14} strokeWidth={1.5} />
          </>
        )}
      </button>
    </form>
  )
}

export default function LoginPage() {
  return (
    <main className="min-h-screen grid lg:grid-cols-[1.05fr_1fr]">
      {/* Painel imersivo — petróleo + monograma Möbius */}
      <section className="relative overflow-hidden mob-canvas min-h-[36vh] lg:min-h-screen flex flex-col justify-between p-8 lg:p-14">
        <div className="relative z-10 flex items-center justify-between gap-4">
          <Logo layout="horizontal" size="md" descriptor="Admin" inverse animated />
          <span className="mob-kicker hidden sm:inline">Interno · operação</span>
        </div>

        {/* Monograma em grande escala, fita como textura de fundo */}
        <span aria-hidden className="pointer-events-none absolute -right-24 top-1/2 -translate-y-1/2 hidden lg:block">
          <MobiusMark size={520} color="rgba(237, 228, 211, 0.07)" accent="rgba(217, 98, 28, 0.35)" />
        </span>

        <div className="relative z-10 max-w-md">
          <p className="mob-kicker mb-4">Uma fita · uma superfície</p>
          <h2 className="font-display text-[34px] lg:text-[48px] leading-[1.02] tracking-[-0.03em] text-bone-100">
            O hotel inteiro, <em className="not-italic text-clay-300">por dentro.</em>
          </h2>
          <p className="mt-4 text-[14px] leading-relaxed text-mob-marfim-muted">
            Usuários, entidades, eventos, jobs e auditoria do Mobius Hotel.
          </p>
        </div>
      </section>

      {/* Formulário de vidro */}
      <section className="flex flex-col items-center justify-center px-5 py-12 lg:px-12">
        <div className="w-full max-w-md">
          <div className="mb-7">
            <p className="kicker mb-3">Acesso restrito</p>
            <h1 className="font-display text-[34px] leading-tight tracking-[-0.02em] text-ink-700">
              Bem-vindo<em className="text-clay-400 not-italic">.</em>
            </h1>
            <p className="mt-2 text-[13.5px] text-ink-400">Entre com seu email de administrador.</p>
          </div>

          <div className="glass-strong liquid-edge !rounded-[28px] p-7">
            <Suspense fallback={<div className="h-52" />}>
              <LoginForm />
            </Suspense>
          </div>

          <p className="font-mono text-[11px] text-ink-400 text-center mt-6 leading-relaxed">
            Só emails em <span className="text-ink-700">app_config.admin_emails</span> entram.
            <br />
            Esqueceu a senha? Reset pelo Supabase Dashboard.
          </p>
          <p className="mono-label text-center mt-4">Mobius Hotel · admin</p>
        </div>
      </section>
    </main>
  )
}
