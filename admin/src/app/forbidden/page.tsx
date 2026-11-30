import Link from 'next/link'
import { ShieldOff } from 'lucide-react'
import { Logo } from '@/components/Logo'

export default function ForbiddenPage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md text-center">
        <div className="mb-9 flex justify-center">
          <Logo layout="stacked" size="md" descriptor="Admin" animated />
        </div>

        <div className="glass-strong liquid-edge !rounded-[28px] p-8">
          <span className="mx-auto mb-4 w-11 h-11 rounded-full flex items-center justify-center mh-chip-alert border">
            <ShieldOff size={18} strokeWidth={1.5} />
          </span>
          <p className="kicker mb-3">Sem acesso</p>
          <h1 className="font-display text-cc-display-sm text-ink-700 mb-3 leading-tight tracking-[-0.02em]">
            Só administradores
            <em className="text-clay-400 not-italic">.</em>
          </h1>
          <p className="text-[13px] text-ink-400 leading-relaxed mb-6">
            Esta conta não está na lista de administradores. Peça a quem tem acesso pra
            incluir seu email em{' '}
            <code className="text-[11.5px] text-ink-700">app_config.admin_emails</code>.
          </p>

          <div className="flex flex-col gap-2">
            <form action="/auth/sign-out" method="post">
              <button className="cc-btn-primary w-full !py-3" type="submit">
                Sair da conta
              </button>
            </form>
            <Link className="cc-btn-ghost w-full" href="/login">
              Usar outro email
            </Link>
          </div>
        </div>

        <p className="mono-label text-center mt-6">Mobius Hotel · admin · 403</p>
      </div>
    </main>
  )
}
