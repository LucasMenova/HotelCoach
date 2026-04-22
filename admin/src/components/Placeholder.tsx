// Shared "em breve" card for routes that are on the roadmap but not
// implemented yet. Keeps the IA complete so the sidebar links never 404.

import Link from 'next/link'
import { PageHeader } from './PageHeader'
import { ArrowLeft } from 'lucide-react'

export function Placeholder({
  kicker,
  title,
  accent,
  lede,
  phase,
  features,
}: {
  kicker: string
  title: string
  accent?: string
  lede?: string
  phase: string
  features: string[]
}) {
  return (
    <>
      <PageHeader kicker={kicker} title={title} accent={accent} lede={lede} />

      <div className="cc-card p-8">
        <div className="flex items-baseline gap-3 mb-4">
          <span className="cc-num text-[20px]">{phase.replace(/\D/g, '')}</span>
          <p className="cc-kicker">{phase}</p>
        </div>
        <h2 className="font-display text-cc-display-sm text-ink-700 mb-4 leading-tight">
          Em breve<em className="text-clay-300 not-italic">.</em>
        </h2>
        <p className="text-[13.5px] text-cc-text-muted mb-6 max-w-2xl leading-relaxed">
          Esta tela entra no{' '}
          <span className="text-ink-500 font-medium">{phase}</span>. Enquanto
          isso, o que vai aparecer aqui:
        </p>
        <ul className="space-y-2 mb-8 max-w-2xl">
          {features.map((f, i) => (
            <li key={i} className="flex items-baseline gap-3 text-[13px] text-ink-500">
              <span className="cc-num text-[14px]">{String(i + 1).padStart(2, '0')}</span>
              <span className="leading-relaxed">{f}</span>
            </li>
          ))}
        </ul>

        <Link className="cc-btn-secondary" href="/">
          <ArrowLeft size={13} strokeWidth={1.5} />
          Voltar para a home
        </Link>
      </div>
    </>
  )
}
