// Retention cohort grid — rows are cohort weeks, columns are weeks
// since signup. Cell intensity = retention %.

import clsx from 'clsx'

export type CohortRow = {
  cohort_week: string
  cohort_size: number
  retention: Record<string, number>
}

export function CohortGrid({
  data,
  weeks = 8,
}: {
  data: CohortRow[]
  weeks?: number
}) {
  if (data.length === 0) {
    return (
      <p className="text-[12px] text-cc-text-muted italic text-center py-8">
        sem dados de retenção ainda — requer perfis com ≥ 1 semana de histórico
      </p>
    )
  }

  const headers = Array.from({ length: weeks }, (_, i) => i)

  return (
    <div className="overflow-x-auto">
      <table className="text-[11.5px] font-mono min-w-full">
        <thead>
          <tr className="border-b border-cc-border">
            <th className="text-left pr-4 py-2 cc-kicker">cohort</th>
            <th className="text-right px-3 py-2 cc-kicker">size</th>
            {headers.map((w) => (
              <th key={w} className="text-center px-2 py-2 cc-kicker">
                W{w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-cc-border">
          {data.map((row) => (
            <tr key={row.cohort_week}>
              <td className="pr-4 py-2 text-bone-500">{row.cohort_week}</td>
              <td className="text-right px-3 py-2 text-ink-500 tabular-nums">
                {row.cohort_size}
              </td>
              {headers.map((w) => {
                const val = row.retention?.[String(w)] ?? 0
                const pct = row.cohort_size > 0 ? val / row.cohort_size : 0
                return <CohortCell key={w} count={val} pct={pct} />
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CohortCell({ count, pct }: { count: number; pct: number }) {
  // 0 = empty; otherwise intensity bands from sage-50 to sage-600
  let bg: string
  let text: string
  if (count === 0) {
    bg = 'bg-transparent'
    text = 'text-bone-300'
  } else if (pct < 0.25) {
    bg = 'bg-sage-50'
    text = 'text-sage-600'
  } else if (pct < 0.5) {
    bg = 'bg-sage-100'
    text = 'text-sage-600'
  } else if (pct < 0.75) {
    bg = 'bg-sage-200'
    text = 'text-ink-700'
  } else {
    bg = 'bg-sage-300'
    text = 'text-ink-700'
  }
  return (
    <td
      className={clsx('text-center px-2 py-2 tabular-nums', bg, text)}
      title={`${count} (${Math.round(pct * 100)}%)`}
    >
      {count === 0 ? '·' : `${Math.round(pct * 100)}%`}
    </td>
  )
}
