'use client'

/**
 * Espelho de ponto mensal (Portaria MTP 671/2021). Usado pelo app da
 * equipe (próprio espelho) e pelo gestor (qualquer colaborador).
 * Dados: RPC time_clock_mirror. Exporta PDF para assinatura.
 */
import { useCallback, useEffect, useState } from 'react'
import { FileDown, Loader2, AlertTriangle } from 'lucide-react'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn, getBcpLocaleNow } from '@/lib/utils'

export type MirrorMark = { kind: 'clock_in' | 'clock_out'; at: string; time: string; nsr: number | null; source: string; justification: string | null }
export type MirrorDay = { day: string; marks: MirrorMark[]; worked_minutes: number; expected_minutes: number; balance_minutes: number; incomplete: boolean }
export type Mirror = {
  ok: boolean
  from: string
  to: string
  staff: { id: string; name: string; cpf: string | null; pis: string | null; admission_date: string | null; daily_minutes: number }
  employer: { legal_name: string; cnpj: string | null }
  days: MirrorDay[]
  totals: { worked_minutes: number; expected_minutes: number; balance_minutes: number }
}

export function fmtMinutes(min: number, signed = false): string {
  const sign = min < 0 ? '−' : signed && min > 0 ? '+' : ''
  const abs = Math.abs(Math.round(min))
  return `${sign}${Math.floor(abs / 60)}h${String(abs % 60).padStart(2, '0')}`
}

function weekday(ymd: string): string {
  return new Date(ymd + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), { weekday: 'short', day: '2-digit' })
}

function maskCpf(cpf: string | null): string {
  if (!cpf || cpf.length !== 11) return cpf ?? '—'
  return `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`
}

export function downloadMirrorPdf(m: Mirror): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const margin = 12
  const pageW = doc.internal.pageSize.getWidth()
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(28, 28, 23)
  doc.text('Espelho de ponto', margin, 16)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 113, 100)
  doc.text(`${m.employer.legal_name}${m.employer.cnpj ? ` · CNPJ ${m.employer.cnpj}` : ''}`, margin, 21)
  doc.text(`Período ${m.from.split('-').reverse().join('/')} a ${m.to.split('-').reverse().join('/')}`, pageW - margin, 16, { align: 'right' })
  doc.text(`${m.staff.name} · CPF ${maskCpf(m.staff.cpf)}${m.staff.pis ? ` · PIS ${m.staff.pis}` : ''}`, margin, 25)
  autoTable(doc, {
    startY: 29,
    head: [['Dia', 'Marcações', 'Trabalhado', 'Previsto', 'Saldo']],
    body: m.days.map(d => [
      weekday(d.day),
      d.marks.map(x => `${x.time}${x.source === 'manual' ? '*' : ''}`).join('  ') || '—',
      d.worked_minutes ? fmtMinutes(d.worked_minutes) : '—',
      d.expected_minutes ? fmtMinutes(d.expected_minutes) : '—',
      d.expected_minutes || d.worked_minutes ? fmtMinutes(d.balance_minutes, true) : '—',
    ]),
    foot: [['Total', '', fmtMinutes(m.totals.worked_minutes), fmtMinutes(m.totals.expected_minutes), fmtMinutes(m.totals.balance_minutes, true)]],
    theme: 'striped',
    styles: { fontSize: 7.5, cellPadding: 1.4, textColor: [28, 28, 23] },
    headStyles: { fillColor: [62, 84, 53], textColor: [251, 249, 245] },
    footStyles: { fillColor: [240, 236, 228], textColor: [28, 28, 23], fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
    margin: { left: margin, right: margin },
  })
  const y = ((doc as any).lastAutoTable?.finalY ?? 250) + 6
  doc.setFontSize(7); doc.setTextColor(120, 113, 100)
  doc.text('* marcação incluída pelo gestor com justificativa registrada.', margin, y)
  doc.line(margin, y + 18, margin + 70, y + 18)
  doc.line(pageW - margin - 70, y + 18, pageW - margin, y + 18)
  doc.text('Empregado', margin, y + 22)
  doc.text('Empregador', pageW - margin - 70, y + 22)
  const slug = m.staff.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()
  doc.save(`espelho-ponto-${slug}-${m.from.slice(0, 7)}.pdf`)
}

export function TimeMirror({
  propertyId, staffId, month, refreshKey = 0,
}: { propertyId: string; staffId: string; month: string; refreshKey?: number }) {
  const { tt } = useTheme()
  const [data, setData] = useState<Mirror | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('time_clock_mirror', {
        p_property_id: propertyId, p_staff_id: staffId, p_month: `${month}-01`,
      })
      if (!error && r) setData(r as Mirror)
    } finally {
      setLoading(false)
    }
  }, [propertyId, staffId, month])

  useEffect(() => { void load() }, [load, refreshKey])

  if (loading && !data) {
    return <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3].map(i => <div key={i} className="h-9 rounded-[14px] skeleton-shimmer" />)}</div>
  }
  if (!data) return <EmptyState title={tt('tc.mirrorError', 'Não foi possível carregar o espelho.')} />

  const worked = data.days.filter(d => d.marks.length > 0)
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-4 font-mono text-[12px] tabular-nums">
          <span>{tt('tc.worked', 'Trabalhado')} <b className="text-ink-700">{fmtMinutes(data.totals.worked_minutes)}</b></span>
          <span>{tt('tc.expected', 'Previsto')} <b className="text-ink-700">{fmtMinutes(data.totals.expected_minutes)}</b></span>
          <span className={data.totals.balance_minutes < 0 ? 'text-status-alert-text' : 'text-sage-700'}>
            {tt('tc.balance', 'Saldo')} <b>{fmtMinutes(data.totals.balance_minutes, true)}</b>
          </span>
        </div>
        <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => downloadMirrorPdf(data)}>
          {loading ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <FileDown size={13} strokeWidth={1.5} />}
          {tt('tc.mirrorPdf', 'Espelho em PDF')}
        </button>
      </div>
      {worked.length === 0 ? (
        <EmptyState title={tt('tc.noMarks', 'Nenhuma marcação no mês.')} className="py-6" />
      ) : (
        <ul className="divide-y divide-cc-border rounded-[14px] border border-cc-border">
          {data.days.filter(d => d.marks.length > 0 || d.expected_minutes > 0).map(d => (
            <li key={d.day} className="px-4 py-2 grid grid-cols-[72px_1fr_auto] items-center gap-3 text-[13px]">
              <span className="mono-label">{weekday(d.day)}</span>
              <span className="font-mono tabular-nums text-ink-700 flex flex-wrap gap-x-3">
                {d.marks.length === 0 ? <span className="text-ink-300">—</span> : d.marks.map(x => (
                  <span key={`${x.at}-${x.nsr}`} title={x.justification ?? `NSR ${x.nsr ?? '—'}`}
                    className={cn(x.source === 'manual' && 'underline decoration-dotted')}>
                    {x.time}
                  </span>
                ))}
                {d.incomplete && (
                  <span className="inline-flex items-center gap-1 text-status-attention-text"><AlertTriangle size={12} strokeWidth={1.5} />{tt('tc.incomplete', 'ímpar')}</span>
                )}
              </span>
              <span className={cn('font-mono tabular-nums text-right', d.balance_minutes < 0 ? 'text-status-alert-text' : 'text-ink-500')}>
                {d.worked_minutes ? fmtMinutes(d.worked_minutes) : '—'} · {fmtMinutes(d.balance_minutes, true)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
