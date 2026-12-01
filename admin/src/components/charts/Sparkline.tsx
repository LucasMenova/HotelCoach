// Minimalist inline SVG sparkline. Zero dependencies, renders as a
// single <svg> element — fits perfectly in a card next to a big number.
//
// Usage:
//   <Sparkline data={[4, 7, 3, 9, 12, 11, 15]} width={120} height={32} />
//
// Cores Möbius via CSS vars (globals.css) — passadas em `style` pra var()
// resolver sempre e trocar no dark mode. Linha de 2px; área em tinta 12%;
// ponto final marca o valor mais recente.

type Props = {
  data: number[]
  width?: number
  height?: number
  color?: string
  fill?: string
  /** Show a filled area under the line */
  filled?: boolean
  className?: string
  title?: string
}

export function Sparkline({
  data,
  width = 120,
  height = 32,
  color = 'var(--chart-brand)',
  fill = 'var(--chart-brand-soft)',
  filled = true,
  className,
  title,
}: Props) {
  if (data.length === 0) {
    return (
      <svg width={width} height={height} className={className}>
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          style={{ stroke: 'var(--chart-empty)' }}
          strokeDasharray="2 3"
          strokeWidth={1}
          opacity={0.6}
        />
      </svg>
    )
  }

  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const padding = 3

  const step = data.length === 1 ? 0 : (width - padding * 2) / (data.length - 1)
  const points = data.map((v, i) => {
    const x = padding + i * step
    const y = height - padding - ((v - min) / range) * (height - padding * 2)
    return [x, y] as const
  })

  const line = points.map(([x, y], i) => (i === 0 ? `M${x},${y}` : `L${x},${y}`)).join(' ')
  const area =
    filled && points.length > 1
      ? `${line} L${points[points.length - 1][0]},${height} L${points[0][0]},${height} Z`
      : null

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={className}
      role="img"
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      {area ? <path d={area} style={{ fill }} /> : null}
      <path
        d={line}
        fill="none"
        style={{ stroke: color }}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      {points.length > 0 ? (
        <circle
          cx={points[points.length - 1][0]}
          cy={points[points.length - 1][1]}
          r={2.5}
          style={{ fill: color, stroke: 'var(--glass-bg-strong)' }}
          strokeWidth={1.5}
        />
      ) : null}
    </svg>
  )
}
