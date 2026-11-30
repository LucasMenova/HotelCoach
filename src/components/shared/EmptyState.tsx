import { cn } from '@/lib/utils'
import { ReactNode } from 'react'
import { MobiusMark } from '@/components/brand/MobiusMark'

/**
 * Mobius Hotel — EmptyState.
 *
 * Vazio é conteúdo. Uma frase editorial em Fraunces, metadata fria em
 * mono embaixo. Sem ícone, o selo é o monograma Möbius desenhado na
 * entrada (halo de vidro verdigris); com `icon`, o ícone ocupa o halo.
 * Nada de rosto triste, nada de "!".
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
  /** Opcional — sem ícone, aparece o monograma Möbius. */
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
        'flex flex-col items-center justify-center py-16 px-4 text-center animate-slide-up',
        className,
      )}
    >
      <div className="relative mb-6 flex h-16 w-16 items-center justify-center" aria-hidden>
        <span
          className="absolute inset-[-14px] rounded-full opacity-70 blur-2xl"
          style={{ background: 'radial-gradient(circle, rgba(31,92,94,0.22), rgba(134,175,168,0.10) 55%, transparent 72%)' }}
        />
        <span className="glass-subtle relative flex h-16 w-16 items-center justify-center !rounded-full text-ink-400">
          {icon ? (
            <span className="flex items-center justify-center opacity-80">{icon}</span>
          ) : (
            <MobiusMark size={30} animated title="" className="text-ink-500" />
          )}
        </span>
      </div>

      <h3 className="display text-[26px] md:text-[32px] text-ink-700 max-w-md">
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
