// PDF do fechamento diário (night audit).
//
// Isomórfico: roda no browser (botão "Baixar PDF" / fechamento manual) e
// no Node (rota /api/cron/night-audit, que arquiva o PDF no storage).
// Conteúdo: KPIs (ocupação, ADR, RevPAR), receita por tipo, pagamentos
// por método, divergências e ações executadas pelo fechamento.
//
// Lib: jsPDF + autotable (mesmas do folio-pdf).

import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

export type NightAuditDivergence = {
  code: string
  severity: 'alert' | 'attention'
  label: string
  count: number
  amount: number
  items?: Array<{ ref: string; detail: string }>
}

export type NightAuditReport = {
  revenue_by_kind?: Array<{ kind: string; amount: number; count: number }>
  payments_by_method?: Array<{ method: string; amount: number; count: number }>
  divergences?: NightAuditDivergence[]
  divergences_count?: number
  actions?: {
    diaries_posted?: number
    charges_posted?: number
    rooms_bumped_dirty?: number
    pending_no_show?: number
    group_master_transfers?: number
    group_master_amount?: number
  }
  generated_at?: string
  timezone?: string
}

export type NightAuditSnapshot = {
  id: string
  audit_date: string
  closed_at?: string | null
  closed_by_name?: string | null
  trigger_kind?: 'manual' | 'scheduled' | string | null
  notes?: string | null
  total_rooms: number
  rooms_occupied: number
  rooms_arrival: number
  rooms_departure: number
  rooms_in_house: number
  rooms_no_show: number
  occupancy_pct: number
  adr: number
  revpar: number
  total_revenue: number
  total_payments: number
  ar_balance: number
  pending_folios: number
  rooms_dirty: number
  rooms_out_of_service: number
  report?: NightAuditReport | null
}

export type NightAuditHotel = {
  name: string
  legal_name?: string | null
  cnpj?: string | null
  timezone?: string | null
}

export const REVENUE_KIND_LABEL: Record<string, string> = {
  room: 'Diárias',
  tax: 'Impostos e taxas',
  extra: 'Extras',
  service: 'Serviços',
  minibar: 'Frigobar',
  food_beverage: 'Alimentos e bebidas',
  laundry: 'Lavanderia',
  adjustment: 'Ajustes',
  discount: 'Descontos',
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Dinheiro',
  pix: 'Pix',
  card_credit: 'Cartão de crédito',
  card_debit: 'Cartão de débito',
  bank_transfer: 'Transferência',
  voucher: 'Voucher',
  ota_prepaid: 'Pré-pago OTA',
  city_ledger: 'Conta a faturar',
  other: 'Outro',
}

const INK: [number, number, number] = [28, 28, 23]
const MUTED: [number, number, number] = [120, 113, 100]
const RULE: [number, number, number] = [220, 215, 207]
const SAGE: [number, number, number] = [62, 84, 53]
const ALERT: [number, number, number] = [193, 124, 116]

function brl(n: number): string {
  return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}

function dateBR(ymd: string): string {
  const [y, m, d] = ymd.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

function dateTimeBR(iso: string, timeZone?: string | null): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
      timeZone: timeZone || 'America/Sao_Paulo',
    })
  } catch {
    return new Date(iso).toLocaleString('pt-BR')
  }
}

export function nightAuditPdfFilename(hotelName: string, auditDate: string): string {
  const slug = hotelName.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()
  return `auditoria-${slug}-${auditDate.slice(0, 10)}.pdf`
}

export function buildNightAuditPdf(hotel: NightAuditHotel, audit: NightAuditSnapshot): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const margin = 15
  const report = audit.report ?? {}
  let y = 20

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(17)
  doc.setTextColor(...INK)
  doc.text(hotel.name, margin, y)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.setTextColor(...MUTED)
  doc.text('AUDITORIA NOTURNA', pageW - margin, y, { align: 'right' })

  y += 6
  doc.setFontSize(8)
  const legal = [hotel.legal_name, hotel.cnpj ? `CNPJ ${hotel.cnpj}` : null].filter(Boolean).join(' · ')
  if (legal) doc.text(legal, margin, y)
  doc.text(`Dia auditado ${dateBR(audit.audit_date)}`, pageW - margin, y, { align: 'right' })
  y += 4
  const closedLine = [
    audit.closed_at ? `Fechado em ${dateTimeBR(audit.closed_at, hotel.timezone)}` : null,
    audit.trigger_kind === 'scheduled' ? 'agendado' : audit.closed_by_name ? `por ${audit.closed_by_name}` : 'manual',
  ].filter(Boolean).join(' · ')
  doc.text(closedLine, pageW - margin, y, { align: 'right' })

  y += 4
  doc.setDrawColor(...RULE)
  doc.line(margin, y, pageW - margin, y)
  y += 8

  // KPIs em 4 colunas
  const kpis: Array<[string, string, string]> = [
    ['OCUPAÇÃO', `${Number(audit.occupancy_pct || 0).toFixed(1)}%`, `${audit.rooms_occupied} de ${audit.total_rooms} quartos`],
    ['ADR', brl(audit.adr), 'diária média'],
    ['REVPAR', brl(audit.revpar), 'receita de diárias por quarto'],
    ['RECEITA', brl(audit.total_revenue), `recebido ${brl(audit.total_payments)}`],
  ]
  const colW = (pageW - margin * 2) / 4
  kpis.forEach(([label, value, hint], i) => {
    const x = margin + i * colW
    doc.setFontSize(7)
    doc.setTextColor(...MUTED)
    doc.text(label, x, y)
    doc.setFontSize(14)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...INK)
    doc.text(value, x, y + 7)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    doc.setTextColor(...MUTED)
    doc.text(hint, x, y + 12)
  })
  y += 20

  const movement: Array<[string, number]> = [
    ['Chegadas', audit.rooms_arrival], ['Saídas', audit.rooms_departure], ['Em casa', audit.rooms_in_house],
    ['No-show', audit.rooms_no_show], ['Quartos sujos', audit.rooms_dirty], ['Fora de serviço', audit.rooms_out_of_service],
  ]
  autoTable(doc, {
    startY: y,
    head: [movement.map(([l]) => l)],
    body: [movement.map(([, v]) => String(v ?? 0))],
    theme: 'plain',
    styles: { fontSize: 9, halign: 'center', textColor: INK, cellPadding: 2 },
    headStyles: { fontSize: 7, textColor: MUTED, fontStyle: 'normal' },
    margin: { left: margin, right: margin },
  })
  y = ((doc as any).lastAutoTable?.finalY ?? y + 14) + 8

  const revenue = report.revenue_by_kind ?? []
  const payments = report.payments_by_method ?? []
  const half = (pageW - margin * 2 - 6) / 2

  autoTable(doc, {
    startY: y,
    head: [['Receita por tipo', 'Valor']],
    body: revenue.length
      ? [...revenue.map(r => [REVENUE_KIND_LABEL[r.kind] ?? r.kind, brl(r.amount)]), ['Total', brl(audit.total_revenue)]]
      : [['Sem lançamentos no dia', '—']],
    theme: 'striped',
    styles: { fontSize: 8, textColor: INK, cellPadding: 1.8 },
    headStyles: { fillColor: SAGE, textColor: [251, 249, 245], fontSize: 8 },
    columnStyles: { 1: { halign: 'right' } },
    margin: { left: margin, right: pageW - margin - half },
    tableWidth: half,
  })
  const leftEnd = (doc as any).lastAutoTable?.finalY ?? y
  autoTable(doc, {
    startY: y,
    head: [['Pagamentos por método', 'Valor']],
    body: payments.length
      ? [...payments.map(p => [`${PAYMENT_METHOD_LABEL[p.method] ?? p.method} · ${p.count}`, brl(p.amount)]),
         ['Total', brl(audit.total_payments)]]
      : [['Sem pagamentos no dia', '—']],
    theme: 'striped',
    styles: { fontSize: 8, textColor: INK, cellPadding: 1.8 },
    headStyles: { fillColor: SAGE, textColor: [251, 249, 245], fontSize: 8 },
    columnStyles: { 1: { halign: 'right' } },
    margin: { left: margin + half + 6, right: margin },
    tableWidth: half,
  })
  y = Math.max(leftEnd, (doc as any).lastAutoTable?.finalY ?? y) + 8

  doc.setFontSize(8)
  doc.setTextColor(...MUTED)
  doc.text(`Saldo a receber ${brl(audit.ar_balance)} · ${audit.pending_folios} folios em aberto`, margin, y)
  y += 7

  const divergences = report.divergences ?? []
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(...(divergences.length ? ALERT : SAGE))
  doc.text(divergences.length ? `Divergências · ${divergences.length}` : 'Sem divergências', margin, y)
  doc.setFont('helvetica', 'normal')
  y += 3
  if (divergences.length) {
    const body: string[][] = []
    divergences.forEach(d => {
      body.push([d.label, String(d.count), d.amount ? brl(d.amount) : '—'])
      ;(d.items ?? []).slice(0, 5).forEach(it => body.push([`   ${it.ref} · ${it.detail}`, '', '']))
    })
    autoTable(doc, {
      startY: y,
      head: [['Divergência', 'Qtde', 'Valor']],
      body,
      theme: 'plain',
      styles: { fontSize: 8, textColor: INK, cellPadding: 1.5 },
      headStyles: { fontSize: 7, textColor: MUTED, fontStyle: 'normal' },
      columnStyles: { 1: { halign: 'center', cellWidth: 16 }, 2: { halign: 'right', cellWidth: 32 } },
      margin: { left: margin, right: margin },
    })
    y = ((doc as any).lastAutoTable?.finalY ?? y) + 6
  } else {
    y += 4
  }

  const a = report.actions
  if (a) {
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    const parts = [
      `${a.diaries_posted ?? 0} diárias lançadas`,
      `${a.rooms_bumped_dirty ?? 0} quartos marcados sujos`,
      `${a.pending_no_show ?? 0} chegadas sem check-in`,
      a.group_master_transfers ? `${a.group_master_transfers} diárias para conta master` : null,
    ].filter(Boolean)
    doc.text(`Ações do fechamento: ${parts.join(' · ')}`, margin, y)
    y += 5
  }
  if (audit.notes) {
    doc.setTextColor(...INK)
    doc.text(doc.splitTextToSize(`Observações: ${audit.notes}`, pageW - margin * 2), margin, y)
  }

  const pageH = doc.internal.pageSize.getHeight()
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    doc.setFontSize(7)
    doc.setTextColor(...MUTED)
    doc.text(`Mobius Hotel · auditoria ${audit.id}`, margin, pageH - 8)
    doc.text(`${i}/${pages}`, pageW - margin, pageH - 8, { align: 'right' })
  }
  return doc
}

export function nightAuditPdfBytes(hotel: NightAuditHotel, audit: NightAuditSnapshot): ArrayBuffer {
  return buildNightAuditPdf(hotel, audit).output('arraybuffer')
}

export function downloadNightAuditPdf(hotel: NightAuditHotel, audit: NightAuditSnapshot): void {
  buildNightAuditPdf(hotel, audit).save(nightAuditPdfFilename(hotel.name, audit.audit_date))
}

export const NIGHT_AUDIT_BUCKET = 'night-audit-reports'

export function nightAuditStoragePath(propertyId: string, auditDate: string, auditId: string): string {
  return `${propertyId}/${auditDate.slice(0, 10)}-${auditId.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`
}
