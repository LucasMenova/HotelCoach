// PendingApprovalsCard — o único bloco da home do dono que exige ação.
//
// Mostra até 3 aprovações pendentes em linhas compactas (ícone + item +
// valor), o total em R$ e um único CTA "Revisar todas" para
// /owner/approvals, onde o dono decide com justificativa, fotos e
// contexto de orçamento.
//
// Decisão de desenho: SEM aprovar/rejeitar por linha aqui. Autoridade sem
// contexto (só item + R$) leva a carimbar no automático. Toda decisão real
// acontece em /owner/approvals.
//
// Visual: `cc-card-agora` (vidro verdigris com régua de marca) — trabalho
// vivo. CTA em ember líquido: a ação primária da tela.

import Link from 'next/link'
import { DollarSign, ChevronRight } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { formatCurrency } from '@/lib/utils'
import type { PurchaseApproval } from '@/lib/types'

interface Props {
  approvals: PurchaseApproval[]
  total: number
  lastUpdatedLabel?: string
}

export function PendingApprovalsCard({ approvals, total, lastUpdatedLabel }: Props) {
  const { t } = useTheme()
  const shown = approvals.slice(0, 3)
  const extra = approvals.length - shown.length

  return (
    <section aria-labelledby="pending-approvals-title" className="cc-card-agora p-6">
      <div className="flex items-baseline justify-between gap-3 mb-4 flex-wrap">
        <div>
          <p className="kicker mb-1.5"><span className="text-sage-600">{t('owner.pendingApprovals')}</span></p>
          <h2
            id="pending-approvals-title"
            className="font-display text-ink-700 text-[24px] leading-tight tracking-[-0.02em]"
          >
            {t('owner.pendingApprovals.title')
              .replace('{count}', approvals.length.toString())
              .replace('{total}', formatCurrency(total))}
            <em className="text-clay-400 not-italic">.</em>
          </h2>
        </div>
      </div>

      <ul className="divide-y divide-sage-200/50">
        {shown.map((a) => (
          <li key={a.id} className="py-3 flex items-center gap-3">
            <span className="w-9 h-9 rounded-full bg-sage-100 border border-sage-200 flex items-center justify-center shrink-0">
              <DollarSign size={14} strokeWidth={1.5} className="text-sage-600" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13.5px] text-ink-700 font-medium truncate">
                {a.item}
              </span>
              {a.supplierName ? (
                <span className="block text-[11.5px] text-ink-400 truncate">
                  {a.supplierName}
                </span>
              ) : null}
            </span>
            <span className="font-mono text-[12.5px] text-ink-600 tabular-nums shrink-0">
              {formatCurrency(a.amount)}
            </span>
          </li>
        ))}
        {extra > 0 ? (
          <li className="py-2.5 mono-label">
            + {extra} {extra === 1 ? t('owner.moreApproval') : t('owner.moreApprovals')}
          </li>
        ) : null}
      </ul>

      <div className="mt-5 flex items-center justify-between gap-3 flex-wrap">
        <Link href="/owner/approvals" className="group cc-btn-primary">
          {t('owner.pendingApprovals.cta')}
          <ChevronRight size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
        </Link>
        {lastUpdatedLabel ? <span className="mono-label">{lastUpdatedLabel}</span> : null}
      </div>
    </section>
  )
}
