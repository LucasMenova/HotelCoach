import Link from 'next/link'
import { Logo } from '@/components/Logo'

export default function ForbiddenPage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12 bg-cc-surface">
      <div className="w-full max-w-md text-center">
        <div className="mb-10 flex justify-center">
          <Logo layout="stacked" size="md" subtitle="Admin" />
        </div>

        <div className="cc-card p-8">
          <p className="cc-kicker mb-3" style={{ color: '#8E5130' }}>
            Sem acesso
          </p>
          <h1 className="font-display text-cc-display-sm text-ink-700 mb-3 leading-tight">
            Apenas administradores
            <em className="text-clay-300 not-italic">.</em>
          </h1>
          <p className="text-[13px] text-cc-text-muted leading-relaxed mb-6">
            Esta conta não está na lista de administradores. Peça a quem tem
            acesso pra adicionar seu email em{' '}
            <span className="font-mono text-[11.5px] text-ink-500">
              app_config.admin_emails
            </span>.
          </p>

          <div className="flex flex-col gap-3">
            <form action="/auth/sign-out" method="post">
              <button className="cc-btn-primary w-full" type="submit">
                Sair da conta
              </button>
            </form>
            <Link className="cc-btn-ghost w-full" href="/login">
              Usar outro email
            </Link>
          </div>
        </div>

        <p className="font-mono text-[11px] text-bone-500 text-center mt-6">
          Casa Coach · operador privado de residência
        </p>
      </div>
    </main>
  )
}
