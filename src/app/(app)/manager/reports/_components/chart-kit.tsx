'use client'

/**
 * Kit de gráfico Möbius (Recharts) — usado pelas telas de receita
 * (relatórios, DRE, analíticos, forecast, rede).
 *
 * - Cores vêm de `useChartColors()` (claro/escuro escolhidos, não invertidos).
 * - Estrutura recessiva: grade só horizontal, eixos sem linha, ticks em mono.
 * - Tooltip em vidro (`glass-strong`): texto nas tintas do sistema, a
 *   identidade da série fica no ponto colorido ao lado (nunca texto colorido).
 * - Legenda com rótulo em tinta de texto; o marcador carrega a cor.
 *
 * Pasta `_components` é privada no App Router (não vira rota).
 */
import type { ReactNode } from 'react'
import type { TooltipProps } from 'recharts'
import type { NameType, Payload, ValueType } from 'recharts/types/component/DefaultTooltipContent'
import { useChartColors } from '@/lib/useChartColors'

const MONO = '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace'

export function useGlassChart() {
  const c = useChartColors()

  return {
    c,
    /** Props de <XAxis>/<YAxis>: sem linha, ticks mono recessivos. */
    axis: {
      tick: { fontSize: 10.5, fill: c.axisTick, fontFamily: MONO },
      axisLine: false,
      tickLine: false,
    },
    /** Props de <CartesianGrid>: só horizontais, quase invisíveis. */
    grid: { stroke: c.grid, vertical: false },
    /** Grade para barras horizontais (layout="vertical"). */
    gridVertical: { stroke: c.grid, horizontal: false },
    /** Cursor de hover — barras (faixa) e linhas/áreas (crosshair). */
    barCursor: { fill: c.cursor },
    lineCursor: { stroke: c.axisTick, strokeOpacity: 0.45, strokeDasharray: '3 4' },
    /** Rótulo de legenda em tinta de texto. */
    legendLabel: (label: ReactNode) => (
      <span style={{ color: 'var(--color-ink-secondary)', fontSize: 11 }}>{label}</span>
    ),
    legend: { iconType: 'circle' as const, iconSize: 8, wrapperStyle: { fontSize: 11, paddingTop: 8 } },
  }
}

/** Conteúdo de tooltip em vidro. Respeita `formatter` e `labelFormatter` do <Tooltip>. */
export function GlassTooltip(props: TooltipProps<ValueType, NameType>) {
  const { active, payload, label, formatter, labelFormatter } = props
  if (!active || !payload || payload.length === 0) return null

  const title = labelFormatter ? labelFormatter(label, payload) : label

  return (
    <div className="glass-strong rounded-[14px] px-3 py-2.5 text-xs min-w-[150px] pointer-events-none">
      {title !== undefined && title !== null && title !== '' && (
        <div className="mono-label mb-1.5">{title as ReactNode}</div>
      )}
      <ul className="space-y-1">
        {payload.map((entry: Payload<ValueType, NameType>, i: number) => {
          let value: ReactNode = entry.value as ReactNode
          let name: ReactNode = entry.name
          const fmt = entry.formatter ?? formatter
          if (fmt && entry.value !== undefined && entry.name !== undefined) {
            const r = fmt(entry.value, entry.name, entry, i, payload)
            if (Array.isArray(r)) {
              value = r[0]
              name = r[1]
            } else {
              value = r
            }
          }
          const swatch =
            entry.color ??
            (entry.payload as { fill?: string } | undefined)?.fill ??
            'currentColor'
          return (
            <li key={`${String(entry.dataKey ?? entry.name)}-${i}`} className="flex items-center gap-2 whitespace-nowrap">
              <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: swatch }} aria-hidden />
              <span className="text-ink-400">{name}</span>
              <span className="ml-auto pl-4 font-mono tabular-nums text-ink-700">{value}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
