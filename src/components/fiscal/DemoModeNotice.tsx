'use client'

import Link from 'next/link'
import { FlaskConical } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'

/**
 * Rótulo do modo demonstração — aparece sempre que uma operação fiscal ou
 * FNRH roda sem credenciais do hotel. Nada é enviado à prefeitura/SEFAZ/MTur.
 */
export function DemoModeNotice({
  scope = 'fiscal',
  className,
  compact,
}: {
  scope?: 'fiscal' | 'fnrh'
  className?: string
  compact?: boolean
}) {
  const { tt } = useTheme()
  const detail =
    scope === 'fnrh'
      ? tt('fiscal.demo.fnrhDetail', 'Fichas ficam registradas aqui e podem ser exportadas para o portal FNRH Digital.')
      : tt('fiscal.demo.fiscalDetail', 'Notas recebem numeração de teste, sem valor fiscal.')
  return (
    <div
      className={cn(
        'glass-subtle flex items-start gap-3 rounded-[14px] px-4 py-3 text-xs text-ink-500',
        compact && 'px-3 py-2',
        className,
      )}
      role="note"
    >
      <FlaskConical size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-status-attention" />
      <p className="leading-relaxed">
        <span className="kicker !text-[10px] text-status-attention-text">
          {tt('fiscal.demo.label', 'Modo demonstração')}
        </span>
        <span className="mx-1.5 text-ink-300">·</span>
        {scope === 'fnrh' ? (
          <span>{tt('fiscal.demo.fnrhConnect', 'Conecte a API FNRH em Fiscal → Configuração.')} </span>
        ) : (
          <span>
            {tt('fiscal.demo.connect', 'Conecte em')}{' '}
            <Link href="/manager/integrations" className="underline underline-offset-2 hover:text-clay-500">
              {tt('fiscal.demo.integrations', 'Integrações')}
            </Link>
            .{' '}
          </span>
        )}
        {!compact ? <span className="text-ink-400">{detail}</span> : null}
      </p>
    </div>
  )
}
