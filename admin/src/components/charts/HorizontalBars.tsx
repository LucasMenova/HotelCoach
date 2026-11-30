// Ranked horizontal bar list — each row is label + bar + value.
// Used for "top categories", "top suppliers", "by role" lists.
// Plain CSS (no SVG) — easier to make the label wrap nicely.

import clsx from 'clsx'

export type HorizontalBarDatum = {
  label: string
  value: number
  secondary?: string | number
  /** Optional link target */
  href?: string
}

export function HorizontalBars({
  data,
  valueFormat,
  color = 'bg-sage-500',
  maxRows = 10,
  className,
}: {
  data: HorizontalBarDatum[]
  valueFormat?: (v: number) => string
  color?: string
  maxRows?: number
  className?: string
}) {
  if (data.length === 0) {
    return (
      <p className={clsx('mono-label py-6 text-center', className)}>sem dados</p>
    )
  }

  const rows = data.slice(0, maxRows)
  const max = Math.max(...rows.map((d) => d.value), 1)
  const fmt = valueFormat ?? ((v: number) => v.toLocaleString('pt-BR'))

  return (
    <ol className={clsx('space-y-2', className)}>
      {rows.map((d, i) => {
        const pct = (d.value / max) * 100
        return (
          <li key={`${d.label}-${i}`} className="group">
            <div className="flex items-baseline gap-3 text-[12px] mb-1">
              <span className="font-mono text-[11.5px] text-ink-600 truncate flex-1">{d.label}</span>
              {d.secondary !== undefined ? (
                <span className="text-[10.5px] font-mono text-ink-300">{d.secondary}</span>
              ) : null}
              <span className="font-mono tabular-nums text-ink-700">{fmt(d.value)}</span>
            </div>
            <div className="h-1.5 rounded-full mh-track overflow-hidden">
              <div
                className={clsx('h-full rounded-full transition-[width] duration-mh-slow ease-mh opacity-90 group-hover:opacity-100', color)}
                style={{ width: `${pct}%` }}
              />
            </div>
          </li>
        )
      })}
    </ol>
  )
}
