// Geração de PDF do folio (extrato de hospedagem).
//
// Usado tanto pra "imprimir extrato" no checkout quanto pra "pré-fatura"
// (proforma) que é enviada ao hóspede pra conferência antes do checkout.
//
// Layout: cabeçalho hotel + dados hóspede + tabela de lançamentos +
// totalizadores. Sem logo (DOMUS Brand pode adicionar via background
// image se hotel quiser personalizar).
//
// Lib: jsPDF + autotable (já instalados).

import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

type FolioItemRow = {
  postedAt: Date
  description: string
  kind: string
  paymentMethod?: string | null
  amount: number
  voided?: boolean
}

export type FolioPdfInput = {
  variant: 'extrato' | 'proforma' | 'voucher'
  hotelName: string
  hotelDocument?: string
  hotelAddress?: string
  hotelPhone?: string
  guestName: string
  guestDocument?: string
  guestEmail?: string
  reservationCode: string
  checkInDate: Date
  checkOutDate: Date
  nights: number
  roomNumber?: string
  items: FolioItemRow[]
  totalCharges: number
  totalPayments: number
  balance: number
  notes?: string
}

function formatBRL(n: number): string {
  return n.toLocaleString('pt-BR', {
    style: 'currency', currency: 'BRL', minimumFractionDigits: 2,
  })
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function formatDateTime(d: Date): string {
  return d.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

const KIND_LABELS: Record<string, string> = {
  room: 'Diária',
  tax: 'Imposto',
  extra: 'Extra',
  service: 'Serviço',
  minibar: 'Frigobar',
  food_beverage: 'A&B',
  laundry: 'Lavanderia',
  payment: 'Pagamento',
  refund: 'Reembolso',
  adjustment: 'Ajuste',
  discount: 'Desconto',
}

const PM_LABELS: Record<string, string> = {
  cash: 'Dinheiro',
  pix: 'PIX',
  card_credit: 'Cartão Crédito',
  card_debit: 'Cartão Débito',
  bank_transfer: 'Transferência',
  voucher: 'Voucher',
  ota_prepaid: 'OTA Pré-pago',
  other: 'Outro',
}

export function buildFolioPdf(input: FolioPdfInput): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const margin = 15
  let y = 20

  // Header — nome do hotel grande + tipo de documento
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  doc.setTextColor(28, 28, 23) // ink-700
  doc.text(input.hotelName, margin, y)

  doc.setFontSize(10)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(120, 113, 100)
  const labelDoc = input.variant === 'proforma' ? 'PRÉ-FATURA'
    : input.variant === 'voucher' ? 'VOUCHER DE RESERVA'
    : 'EXTRATO DE HOSPEDAGEM'
  doc.text(labelDoc, pageW - margin, y, { align: 'right' })

  y += 6
  doc.setFontSize(8)
  doc.setTextColor(120, 113, 100)
  if (input.hotelDocument) {
    doc.text(`CNPJ: ${input.hotelDocument}`, margin, y)
  }
  doc.text(formatDateTime(new Date()), pageW - margin, y, { align: 'right' })
  y += 4
  if (input.hotelAddress) {
    doc.text(input.hotelAddress, margin, y)
    y += 4
  }
  if (input.hotelPhone) {
    doc.text(input.hotelPhone, margin, y)
    y += 4
  }

  // Linha separadora
  y += 2
  doc.setDrawColor(220, 215, 207)
  doc.line(margin, y, pageW - margin, y)
  y += 6

  // Bloco hóspede (esquerda) + reserva (direita)
  doc.setFontSize(8)
  doc.setTextColor(120, 113, 100)
  doc.text('HÓSPEDE', margin, y)
  doc.text('RESERVA', pageW / 2 + 5, y)
  y += 4
  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(28, 28, 23)
  doc.text(input.guestName, margin, y)
  doc.text(input.reservationCode, pageW / 2 + 5, y)
  y += 5
  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(80, 75, 65)
  if (input.guestDocument) {
    doc.text(input.guestDocument, margin, y)
  }
  doc.text(`${formatDate(input.checkInDate)} → ${formatDate(input.checkOutDate)}`, pageW / 2 + 5, y)
  y += 4
  if (input.guestEmail) {
    doc.text(input.guestEmail, margin, y)
  }
  doc.text(
    `${input.nights} ${input.nights === 1 ? 'noite' : 'noites'}${input.roomNumber ? ` · Quarto ${input.roomNumber}` : ''}`,
    pageW / 2 + 5, y,
  )
  y += 8

  // Tabela de lançamentos
  const rows = input.items.map(item => [
    formatDate(item.postedAt),
    KIND_LABELS[item.kind] ?? item.kind,
    item.description + (item.voided ? ' (estornado)' : ''),
    item.paymentMethod ? (PM_LABELS[item.paymentMethod] ?? item.paymentMethod) : '',
    formatBRL(item.amount),
  ])

  autoTable(doc, {
    startY: y,
    head: [['Data', 'Tipo', 'Descrição', 'Método', 'Valor']],
    body: rows,
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: { top: 2, right: 3, bottom: 2, left: 3 },
      textColor: [28, 28, 23],
      lineColor: [232, 224, 212],
      lineWidth: 0.1,
    },
    headStyles: {
      fillColor: [251, 249, 245],
      textColor: [120, 113, 100],
      fontStyle: 'bold',
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 24 },
      3: { cellWidth: 28 },
      4: { halign: 'right', cellWidth: 28 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 4) {
        // Sinaliza valor negativo (pagamento/refund/desconto)
        const raw = input.items[data.row.index]?.amount ?? 0
        if (raw < 0) data.cell.styles.textColor = [62, 84, 53] // sage-700
        if (input.items[data.row.index]?.voided) {
          data.cell.styles.textColor = [180, 175, 165]
          data.row.cells[2].styles.textColor = [180, 175, 165]
        }
      }
    },
  })

  // Totalizadores
  // @ts-expect-error — lastAutoTable é injetado por autotable
  const tableEnd = doc.lastAutoTable.finalY ?? y
  let ty = tableEnd + 8

  doc.setDrawColor(220, 215, 207)
  doc.line(pageW - margin - 70, ty - 3, pageW - margin, ty - 3)

  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(120, 113, 100)
  doc.text('Total despesas', pageW - margin - 70, ty)
  doc.setTextColor(28, 28, 23)
  doc.text(formatBRL(input.totalCharges), pageW - margin, ty, { align: 'right' })
  ty += 5

  doc.setTextColor(120, 113, 100)
  doc.text('Total pagamentos', pageW - margin - 70, ty)
  doc.setTextColor(62, 84, 53) // sage-700
  doc.text(`-${formatBRL(input.totalPayments)}`, pageW - margin, ty, { align: 'right' })
  ty += 6

  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(28, 28, 23)
  doc.text('Saldo a pagar', pageW - margin - 70, ty)
  if (input.balance > 0) {
    doc.setTextColor(204, 139, 98) // clay-400
  } else if (input.balance < 0) {
    doc.setTextColor(62, 84, 53)
  }
  doc.text(formatBRL(input.balance), pageW - margin, ty, { align: 'right' })
  ty += 12

  // Nota de proforma
  if (input.variant === 'proforma') {
    doc.setFontSize(8)
    doc.setFont('helvetica', 'italic')
    doc.setTextColor(120, 113, 100)
    doc.text(
      'Documento informativo — não tem valor fiscal. Confira os lançamentos antes do checkout.',
      margin, ty,
    )
    ty += 5
  }

  if (input.notes) {
    doc.setFontSize(8)
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(120, 113, 100)
    doc.text('Observações:', margin, ty)
    ty += 4
    const splitNotes = doc.splitTextToSize(input.notes, pageW - margin * 2)
    doc.text(splitNotes, margin, ty)
  }

  return doc
}

export function downloadFolioPdf(input: FolioPdfInput, filename?: string): void {
  const doc = buildFolioPdf(input)
  const fname = filename ?? `${input.variant}-${input.reservationCode}-${input.guestName.split(' ')[0].toLowerCase()}.pdf`
  doc.save(fname)
}

// Retorna como blob URL — útil pra preview ou pra anexar em WhatsApp
export function folioPdfBlobUrl(input: FolioPdfInput): string {
  const doc = buildFolioPdf(input)
  const blob = doc.output('blob')
  return URL.createObjectURL(blob)
}

// ─── Voucher PDF (Round A2 / Sprint 9) ──────────────────────────────
// Layout focado: dados essenciais grandes pra apresentar na chegada.
// Sem lançamentos do folio — voucher é confirmação, não conta.

export type VoucherPdfInput = {
  hotelName: string
  hotelDocument?: string
  hotelAddress?: string
  hotelPhone?: string
  guestName: string
  guestDocument?: string
  guestEmail?: string
  guestPhone?: string
  reservationCode: string
  checkInDate: Date
  checkOutDate: Date
  nights: number
  adults: number
  children: number
  roomTypeName?: string
  roomNumber?: string
  ratePlanName?: string
  totalAmount: number
  paymentStatus: string  // 'unpaid' | 'partial' | 'paid' | 'refunded'
  channel?: string
  cancellationPolicy?: string
  specialRequests?: string
}

export function buildVoucherPdf(input: VoucherPdfInput): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const margin = 18
  let y = 22

  // Header — branding + tipo
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(20)
  doc.setTextColor(28, 28, 23)
  doc.text(input.hotelName, margin, y)

  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(120, 113, 100)
  doc.text('VOUCHER DE RESERVA', pageW - margin, y, { align: 'right' })

  y += 5
  doc.setFontSize(8)
  if (input.hotelDocument) doc.text(`CNPJ: ${input.hotelDocument}`, margin, y)
  doc.text(formatDate(new Date()), pageW - margin, y, { align: 'right' })
  y += 4
  if (input.hotelAddress) { doc.text(input.hotelAddress, margin, y); y += 4 }
  if (input.hotelPhone) { doc.text(input.hotelPhone, margin, y); y += 4 }

  y += 4
  doc.setDrawColor(220, 215, 207)
  doc.line(margin, y, pageW - margin, y)
  y += 8

  // Código grande
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(120, 113, 100)
  doc.text('CÓDIGO DE RESERVA', margin, y)
  y += 6
  doc.setFontSize(28)
  doc.setTextColor(28, 28, 23)
  doc.text(input.reservationCode, margin, y)
  y += 12

  // Bloco hóspede (esquerda) + reserva (direita)
  doc.setFontSize(8)
  doc.setTextColor(120, 113, 100)
  doc.text('HÓSPEDE', margin, y)
  doc.text('PERÍODO', pageW / 2 + 5, y)
  y += 5
  doc.setFontSize(13)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(28, 28, 23)
  doc.text(input.guestName, margin, y)
  doc.text(`${formatDate(input.checkInDate)} → ${formatDate(input.checkOutDate)}`, pageW / 2 + 5, y)
  y += 5
  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(80, 75, 65)
  if (input.guestDocument) doc.text(input.guestDocument, margin, y)
  doc.text(`${input.nights} ${input.nights === 1 ? 'noite' : 'noites'}`, pageW / 2 + 5, y)
  y += 4
  if (input.guestEmail) doc.text(input.guestEmail, margin, y)
  doc.text(
    `${input.adults} adulto${input.adults !== 1 ? 's' : ''}` +
    (input.children > 0 ? ` · ${input.children} criança${input.children !== 1 ? 's' : ''}` : ''),
    pageW / 2 + 5, y,
  )
  y += 4
  if (input.guestPhone) doc.text(input.guestPhone, margin, y)
  y += 8

  // Quarto + tarifa
  doc.setFontSize(8)
  doc.setTextColor(120, 113, 100)
  doc.text('QUARTO / TARIFA', margin, y)
  y += 5
  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(28, 28, 23)
  const roomLine = [
    input.roomTypeName,
    input.roomNumber ? `quarto ${input.roomNumber}` : null,
    input.ratePlanName,
  ].filter(Boolean).join(' · ')
  doc.text(roomLine || '—', margin, y)
  y += 8

  // Total
  doc.setDrawColor(220, 215, 207)
  doc.line(margin, y, pageW - margin, y)
  y += 5

  doc.setFontSize(8)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(120, 113, 100)
  doc.text('TOTAL', margin, y)
  y += 6
  doc.setFontSize(20)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(28, 28, 23)
  doc.text(formatBRL(input.totalAmount), margin, y)

  // Status pagamento (direita)
  const statusLabel = input.paymentStatus === 'paid' ? 'PAGO'
    : input.paymentStatus === 'partial' ? 'PARCIAL'
    : input.paymentStatus === 'refunded' ? 'ESTORNADO'
    : 'NÃO PAGO'
  const statusColor: [number, number, number] = input.paymentStatus === 'paid' ? [62, 84, 53]
    : input.paymentStatus === 'partial' ? [204, 139, 98]
    : [180, 60, 60]
  doc.setFontSize(11)
  doc.setTextColor(...statusColor)
  doc.text(statusLabel, pageW - margin, y, { align: 'right' })
  y += 12

  // Canal
  if (input.channel) {
    doc.setFontSize(8)
    doc.setTextColor(120, 113, 100)
    doc.text(`Canal: ${input.channel}`, margin, y)
    y += 4
  }

  // Special requests
  if (input.specialRequests) {
    y += 4
    doc.setFontSize(8)
    doc.setTextColor(120, 113, 100)
    doc.text('OBSERVAÇÕES', margin, y)
    y += 4
    doc.setFontSize(9)
    doc.setTextColor(28, 28, 23)
    const wrapped = doc.splitTextToSize(input.specialRequests, pageW - margin * 2)
    doc.text(wrapped, margin, y)
    y += wrapped.length * 4
  }

  // Política de cancelamento
  if (input.cancellationPolicy) {
    y += 6
    doc.setFontSize(8)
    doc.setTextColor(120, 113, 100)
    doc.text('POLÍTICA DE CANCELAMENTO', margin, y)
    y += 4
    doc.setFontSize(8)
    doc.setTextColor(80, 75, 65)
    const wrapped = doc.splitTextToSize(input.cancellationPolicy, pageW - margin * 2)
    doc.text(wrapped, margin, y)
    y += wrapped.length * 4
  }

  // Footer
  doc.setFontSize(8)
  doc.setFont('helvetica', 'italic')
  doc.setTextColor(120, 113, 100)
  doc.text(
    'Apresente este voucher na chegada · Documento sem valor fiscal',
    pageW / 2, 280, { align: 'center' },
  )

  return doc
}

export function downloadVoucherPdf(input: VoucherPdfInput): void {
  const doc = buildVoucherPdf(input)
  doc.save(`voucher-${input.reservationCode}.pdf`)
}
