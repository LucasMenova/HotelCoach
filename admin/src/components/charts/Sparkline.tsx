// Minimalist inline SVG sparkline. Zero dependencies, renders as a
// single <svg> element — fits perfectly in a card next to a big number.
//
// Usage:
//   <Sparkline data={[4, 7, 3, 9, 12, 11, 15]} width={120} height={32} />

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
  color = '#3E5435', // sage-600
  fill = 'rgba(62, 84, 53, 0.08)',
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
          stroke="currentColor"
          strokeDasharray="2 2"
          strokeWidth={1}
          opacity={0.3}
        />
      </svg>
    )
  }

  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const padding = 2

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
    <svg width={width} height={height} className={className} role="img" aria-label={title}>
      {title ? <title>{title}</title> : null}
      {area ? <path d={area} fill={fill} /> : null}
      <path d={line} fill="none" stroke={color} strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
