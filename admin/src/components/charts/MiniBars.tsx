// Inline bar chart rendered as SVG. Labels optional (shown below bars).
// Works for daily series (30 buckets), category ranking (top 10), etc.
//
// Paleta Möbius via CSS vars (globals.css) → troca sozinha no dark mode:
//   var(--chart-brand)  verdigris · série padrão
//   var(--chart-alert)  brick     · erros / falhas
//   var(--chart-muted)  verdigris claro · destaque secundário
// Cores vão em `style` (não em atributo) pra var() resolver sempre.
// Barras com topo arredondado ancorado na base, 2px de respiro entre elas.

type Datum = {
  label?: string
  value: number
  /** Optional override color (e.g. highlighting weekends or anomalies) */
  color?: string
}

type Props = {
  data: Datum[]
  width?: number
  height?: number
  color?: string
  /** If true, render axis-less chart with rounded caps */
  minimal?: boolean
  /** Format the value for the tooltip (title) attribute */
  valueFormat?: (v: number) => string
  className?: string
}

export function MiniBars({
  data,
  width = 600,
  height = 80,
  color = 'var(--chart-brand)',
  minimal = true,
  valueFormat,
  className,
}: Props) {
  if (data.length === 0) {
    return (
      <div className={className} style={{ width, height }}>
        <svg width={width} height={height}>
          <text
            x={width / 2}
            y={height / 2}
            textAnchor="middle"
            dominantBaseline="middle"
            style={{ fill: 'var(--chart-empty)' }}
            fontSize={11}
            fontFamily="'JetBrains Mono', ui-monospace, monospace"
          >
            sem dados
          </text>
        </svg>
      </div>
    )
  }

  const max = Math.max(...data.map((d) => d.value), 1)
  const barGap = 2
  const barWidth = Math.max(1, (width - barGap * (data.length - 1)) / data.length)
  const fmt = valueFormat ?? ((v: number) => String(v))

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={className}
      role="img"
    >
      {/* Linha de base recessiva */}
      <line
        x1={0}
        x2={width}
        y1={height - (minimal ? 0 : 14) - 0.5}
        y2={height - (minimal ? 0 : 14) - 0.5}
        style={{ stroke: 'var(--chart-track)' }}
        strokeWidth={1}
      />
      {data.map((d, i) => {
        const base = height - (minimal ? 0 : 14)
        const h = Math.max((d.value / max) * base, d.value > 0 ? 1.5 : 0.5)
        const x = i * (barWidth + barGap)
        const y = base - h
        // Topo arredondado, base reta (ancorada no eixo)
        const r = Math.min(barWidth > 6 ? 3 : barWidth > 3 ? 1.5 : 0, h)
        const path =
          r > 0
            ? `M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + barWidth - r} Q${x + barWidth},${y} ${x + barWidth},${y + r} V${base} Z`
            : `M${x},${base} V${y} H${x + barWidth} V${base} Z`
        return (
          <g key={i} className="group">
            {/* Alvo de hover maior que a barra */}
            <rect x={x - barGap / 2} y={0} width={barWidth + barGap} height={base} fill="transparent">
              <title>{`${d.label ? `${d.label}: ` : ''}${fmt(d.value)}`}</title>
            </rect>
            <path
              d={path}
              style={{ fill: d.color ?? color }}
              className="opacity-90 group-hover:opacity-100 transition-opacity duration-mh-fast pointer-events-none"
            />
          </g>
        )
      })}
    </svg>
  )
}
