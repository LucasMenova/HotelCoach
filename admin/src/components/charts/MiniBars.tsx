// Inline bar chart rendered as SVG. Labels optional (shown below bars).
// Works for daily series (30 buckets), category ranking (top 10), etc.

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
  color = '#1F5C5E',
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
            fill="#A9A9B0"
            fontSize={11}
            fontFamily="ui-monospace, SFMono-Regular, monospace"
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
    <svg width={width} height={height} className={className} role="img">
      {data.map((d, i) => {
        const h = (d.value / max) * (height - (minimal ? 0 : 14))
        const x = i * (barWidth + barGap)
        const y = height - (minimal ? 0 : 14) - h
        return (
          <g key={i}>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={Math.max(h, 0.5)}
              fill={d.color ?? color}
              rx={barWidth > 4 ? 1 : 0}
            >
              <title>{`${d.label ? `${d.label}: ` : ''}${fmt(d.value)}`}</title>
            </rect>
          </g>
        )
      })}
    </svg>
  )
}
