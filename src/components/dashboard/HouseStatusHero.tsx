// HouseStatusHero — a leitura "calma" da prontidão do hotel.
//
// Uma frase destilada do semáforo + uma linha de pontos (um por área), no
// lugar da antiga grade de 6 cards coloridos. A grade segue em
// /owner/readiness para o detalhe; aqui fica o resumo, em vidro.
//
// Seguro com dataset vazio: se o semáforo ainda não hidratou (login
// recente, banco carregando), mostra pontos neutros e "A casa está sendo
// monitorada" — o dono nunca vê um quadrado em branco.

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { StatusDot, type StatusTone } from './StatusDot'
import { useTheme } from '@/contexts/ThemeContext'
import type { SemaphoreArea } from '@/lib/types'

interface Props {
  areas: SemaphoreArea[]
}

function statusToTone(status: SemaphoreArea['status']): StatusTone {
  if (status === 'green') return 'ready'
  if (status === 'yellow') return 'attention'
  if (status === 'red') return 'alert'
  return 'neutral'
}

export function HouseStatusHero({ areas }: Props) {
  const { t } = useTheme()

  const attention = areas.filter((a) => a.status !== 'green').length
  const total = areas.length

  // A frase: "pronta" quando tudo verde; senão, a contagem de atenção.
  const sentence =
    total === 0
      ? t('owner.houseMonitored')
      : attention === 0
      ? t('owner.houseReady')
      : t('owner.houseAttention').replace('{count}', attention.toString())

  const summary =
    total === 0
      ? null
      : `${total - attention}/${total} ${t('owner.areasOk').toLowerCase()}${
          attention > 0 ? ` · ${attention} ${t('owner.attention').toLowerCase()}` : ''
        }`

  return (
    <section aria-labelledby="house-status-title" className="card-luxury p-6 md:p-7">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div className="flex-1 min-w-0">
          <p className="kicker mb-2">{t('readiness.title')}</p>
          <h2
            id="house-status-title"
            className="font-display text-ink-700 text-[28px] md:text-[32px] leading-tight tracking-[-0.02em]"
          >
            {sentence}
            <em className="text-clay-400 not-italic">.</em>
          </h2>
          {summary ? <p className="mono-label mt-2">{summary}</p> : null}
        </div>

        <Link
          href="/owner/readiness"
          className="group text-[12.5px] text-sage-600 hover:text-sage-500 transition-colors duration-mh-fast ease-mh inline-flex items-center gap-1 shrink-0 self-start md:self-end"
        >
          {t('owner.viewByArea')}
          <ChevronRight size={13} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
        </Link>
      </div>

      {/* Uma pílula por área, na ordem do DataContext — o modelo mental
          ("primeiro cozinha, depois piscina…") vem da grade antiga. */}
      {total > 0 ? (
        <div className="flex items-center gap-2 mt-5 flex-wrap">
          {areas.map((a) => (
            <span
              key={a.id}
              className="inline-flex items-center gap-2 rounded-full border border-bone-200 bg-bone-100 px-3 py-1 text-[11.5px] text-ink-500"
              title={`${a.name}: ${a.summary ?? a.status}`}
            >
              <StatusDot tone={statusToTone(a.status)} aria-label={`${a.name}: ${a.status}`} />
              <span>{a.name}</span>
            </span>
          ))}
        </div>
      ) : null}
    </section>
  )
}
