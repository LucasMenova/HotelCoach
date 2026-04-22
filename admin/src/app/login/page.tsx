'use client'

// Password login, Casa Coach v2 brand.
//
// Security note: password over TLS, Supabase bcrypt at rest. We guard
// `admin_access` at the login step itself so non-admins get immediate
// feedback instead of bouncing through middleware on the next request.

import { Suspense, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import toast from 'react-hot-toast'
import { createClient } from '@/lib/supabase-browser'
import { Loader2, ArrowRight } from 'lucide-react'
import { Logo } from '@/components/Logo'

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
        toast.error('Esta conta não tem acesso.')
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
          className="cc-input"
          placeholder="voce@casa-coach.com"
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
          className="cc-input"
          placeholder="••••••••"
          autoComplete="current-password"
        />
      </div>

      <button type="submit" className="cc-btn-primary w-full" disabled={pending || !email || !password}>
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
    <main className="min-h-screen flex items-center justify-center px-4 py-12 bg-cc-surface">
      <div className="w-full max-w-md">
        {/* Header — brand lockup + kicker, centered */}
        <div className="text-center mb-10">
          <Logo layout="stacked" size="md" subtitle="Admin · v2" className="items-center" />
        </div>

        {/* Card */}
        <div className="cc-card p-8">
          <p className="cc-kicker mb-2">Acesso restrito</p>
          <h1 className="font-display text-cc-display-sm text-ink-700 mb-6 leading-tight">
            Bem-vindo<em className="text-clay-300 not-italic">.</em>
          </h1>

          <Suspense fallback={<div className="h-52" />}>
            <LoginForm />
          </Suspense>
        </div>

        {/* Footer note */}
        <p className="font-mono text-[11px] text-bone-500 text-center mt-6 leading-relaxed">
          Apenas emails em <span className="text-ink-400">app_config.admin_emails</span> entram.
          <br />
          Esqueceu a senha? Reset via Supabase Dashboard.
        </p>
      </div>
    </main>
  )
}
