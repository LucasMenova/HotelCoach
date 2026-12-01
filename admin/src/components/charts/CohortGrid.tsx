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
      <div className="text-center py-8">
        <p className="font-display text-[18px] text-ink-700">Sem retenção ainda.</p>
        <p className="mono-label mt-1">requer perfis com 1 semana de histórico</p>
      </div>
    )
  }

  const headers = Array.from({ length: weeks }, (_, i) => i)

  return (
    <div className="overflow-x-auto">
      <table className="text-[11.5px] font-mono min-w-full border-separate border-spacing-[2px]">
        <thead>
          <tr>
            <th className="text-left pr-4 py-2 cc-kicker">cohort</th>
            <th className="text-right px-3 py-2 cc-kicker">tamanho</th>
            {headers.map((w) => (
              <th key={w} className="text-center px-2 py-2 cc-kicker">
                W{w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.cohort_week}>
              <td className="pr-4 py-2 text-ink-400 whitespace-nowrap">{row.cohort_week}</td>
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
  // Sequencial de um tom só (verdigris), claro → escuro por faixa de
  // retenção. Classes mh-heat-* (globals.css) trazem par claro/escuro.
  const band =
    count === 0 ? 0 : pct < 0.25 ? 1 : pct < 0.5 ? 2 : pct < 0.75 ? 3 : 4
  return (
    <td
      className={clsx(
        'text-center px-2 py-1.5 tabular-nums rounded-[6px]',
        `mh-heat-${band}`,
      )}
      title={`${count} (${Math.round(pct * 100)}%)`}
    >
      {count === 0 ? '·' : `${Math.round(pct * 100)}%`}
    </td>
  )
}
