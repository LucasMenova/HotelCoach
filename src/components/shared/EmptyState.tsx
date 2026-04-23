import { cn } from '@/lib/utils'
import { ReactNode } from 'react'

/**
 * DOMUS EmptyState — §8.2 do brand book.
 *
 * Vazio é conteúdo. O copy principal é editorial (Fraunces 32px, sem
 * itálico obrigatório — o ícone some quando a frase já basta). A mono
 * abaixo traz a metadata fria (próxima janela, número, carimbo).
 *
 * Uso canônico:
 *   <EmptyState
 *     title="Nada requer você."
 *     meta="próxima janela · 14:30"
 *   />
 *
 * Uso com ação:
 *   <EmptyState
 *     title="A casa está em silêncio."
 *     description="Crie o primeiro tipo de quarto para começar."
 *     action={<Button>Novo tipo</Button>}
 *   />
 */

interface EmptyStateProps {
  /** Opcional — DOMUS prefere vazio sem ícone (§5.2). */
  icon?: ReactNode
  /** Título editorial em Fraunces. Curto, uma frase. */
  title: string
  /** Descrição menor (sans). Use só se o título precisa de contexto. */
  description?: string
  /** Meta em mono — "próxima janela · 14:30", "código · E-402 · 08:12" */
  meta?: string
  /** Botão ou link secundário. Evite em estados 100% "nada requer você". */
  action?: ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, meta, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center py-16 px-4 text-center',
        className,
      )}
    >
      {icon ? (
        <div className="w-14 h-14 mb-5 flex items-center justify-center text-ink-300 opacity-70">
          {icon}
        </div>
      ) : null}

      <h3 className="display text-[28px] md:text-[32px] text-ink-700 max-w-md">
        {title}
      </h3>

      {description ? (
        <p className="text-[14px] text-ink-400 max-w-sm leading-relaxed mt-3">
          {description}
        </p>
      ) : null}

      {meta ? (
        <p className="mono-label mt-4">{meta}</p>
      ) : null}

      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  )
}
