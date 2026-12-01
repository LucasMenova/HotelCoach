/**
 * DeadlineChip — prazo legal de uma solicitação LGPD (15 dias, Art. 19, II).
 * Atrasada em alerta, até 3 dias em atenção, o resto em texto neutro.
 */
export function DeadlineChip({ daysLeft, overdue, tt }: { daysLeft: number; overdue: boolean; tt: (k: string, f: string) => string }) {
  if (overdue) {
    return <span className="cc-badge-alert">{tt('privacy.late', 'atrasada')} · {Math.abs(daysLeft)} d</span>
  }
  if (daysLeft <= 3) {
    return (
      <span className="cc-badge-attention">
        {daysLeft <= 0 ? tt('privacy.dueToday', 'vence hoje') : `${daysLeft} ${daysLeft === 1 ? tt('privacy.dayLeft', 'dia') : tt('privacy.daysLeft', 'dias')}`}
      </span>
    )
  }
  return <span className="text-sm text-ink-600 font-mono tabular-nums">{daysLeft} {tt('privacy.daysLeft', 'dias')}</span>
}

export default DeadlineChip
