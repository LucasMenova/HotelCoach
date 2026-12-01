/**
 * Modelo de impressão térmica (A&B) — independente do meio.
 *
 * O payload vem da RPC `fb_print_payload` (migration 126). Daqui saem
 * `PrintDoc`s: listas de blocos simples (texto, par esquerda/direita, régua,
 * QR) que dois renderizadores consomem do mesmo jeito:
 *   - HTML + `window.print()` (`browser-print.ts`), qualquer impressora do SO;
 *   - ESC/POS em bytes (`escpos.ts`), para Web Serial/WebUSB/Electron.
 *
 * Nada aqui toca DOM ou rede: é testável em node.
 */

export type PaperWidth = 58 | 80

export type PrintBlock =
  | { t: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; size?: 1 | 2 }
  | { t: 'pair'; left: string; right: string; bold?: boolean; size?: 1 | 2 }
  | { t: 'rule'; char?: '-' | '=' }
  | { t: 'feed'; lines?: number }
  | { t: 'qr'; data: string }

export type PrintDoc = {
  /** chave estável (ex.: "kitchen:kitchen", "prebill") */
  id: string
  /** rótulo humano do documento (aparece no diálogo / log) */
  title: string
  widthMm: PaperWidth
  copies: number
  printerName: string | null
  blocks: PrintBlock[]
  cut: boolean
  openDrawer: boolean
}

export type PrintKind = 'kitchen' | 'prebill' | 'receipt'

export type PrintStation = {
  code: string
  name: string
  printer_name: string | null
  print_copies: number
  auto_print: boolean
  active: boolean
}

export type PrintSettings = {
  paper_width_mm: number
  header_text: string | null
  footer_text: string | null
  show_legal_info: boolean
  show_service_note: boolean
  kitchen_auto_print: boolean
  bill_copies: number
  receipt_copies: number
  transport: 'browser' | 'escpos_serial' | 'escpos_usb'
  open_cash_drawer: boolean
}

export type PrintHotel = {
  name: string | null
  location?: string | null
  legal_name: string | null
  trade_name: string | null
  cnpj: string | null
  inscricao_estadual?: string | null
  address: string | null
}

export type PrintOrderHeader = {
  id: string
  number: string
  status: string
  guests_count: number
  guest_name: string | null
  notes: string | null
  opened_at: string
  sent_at: string | null
  closed_at: string | null
  table_number: string | null
  room_numbers: string[] | null
  reservation_code: string | null
  server_name: string | null
  subtotal: number
  service_charge: number
  discount: number
  total: number
  paid_amount: number
  remaining: number
}

export type KitchenItem = {
  id: string
  item_name: string
  quantity: number
  station: string
  special_request: string | null
  cancelled: boolean
  allergens: string[]
}

export type BillItem = { item_name: string; unit_price: number; quantity: number; line_total: number }

export type PrintPayment = {
  id: string
  amount: number
  method: string
  payer_name: string | null
  reference: string | null
  paid_at: string
  reservation_code: string | null
  paid_by?: string | null
}

export type PrintNfce = {
  doc_type: string
  status: string
  provider_status: string | null
  number: string | null
  series: string | null
  access_key: string | null
  qrcode_url: string | null
  public_url: string | null
  environment: string | null
  simulated: boolean | null
  issued_at: string | null
} | null

type PayloadBase = {
  ok: true
  kind: PrintKind
  copy_number: number
  printed_at: string
  printed_by: string | null
  hotel: PrintHotel
  outlet: { id: string; name: string; kind: string }
  print: PrintSettings
  stations: PrintStation[]
  order: PrintOrderHeader
}

export type KitchenPayload = PayloadBase & { kind: 'kitchen'; items: KitchenItem[]; fire_seq: number; sent_at: string | null }
export type BillPayload = PayloadBase & {
  kind: 'prebill' | 'receipt'
  items: BillItem[]
  payments: PrintPayment[]
  service_charge_pct: number | null
  per_person: number | null
  payment?: PrintPayment
  nfce?: PrintNfce
}
export type PrintPayload = KitchenPayload | BillPayload

// ─── Formatação (impressão é sempre pt-BR: papel vai para o cliente BR) ───

const TZ = 'America/Sao_Paulo'

export function fmtMoney(v: number | string | null | undefined): string {
  const n = Number(v ?? 0)
  const s = Math.abs(n).toFixed(2).split('.')
  const int = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${n < 0 ? '-' : ''}R$ ${int},${s[1]}`
}

export function fmtDateTime(iso: string | null | undefined, opts: { timeOnly?: boolean } = {}): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ, hour12: false,
    ...(opts.timeOnly ? {} : { day: '2-digit', month: '2-digit', year: 'numeric' }),
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(d)
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  const time = `${get('hour')}:${get('minute')}`
  return opts.timeOnly ? time : `${get('day')}/${get('month')}/${get('year')} ${time}`
}

export function fmtCnpj(raw: string | null | undefined): string {
  const d = (raw || '').replace(/\D/g, '')
  if (d.length !== 14) return raw || ''
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

const METHOD_LABEL: Record<string, string> = {
  charge_to_room: 'Lançado no quarto',
  cash: 'Dinheiro',
  card_credit: 'Cartão de crédito',
  card_debit: 'Cartão de débito',
  pix: 'Pix',
  voucher: 'Voucher',
}
export function methodLabel(m: string): string { return METHOD_LABEL[m] || m }

const STATION_LABEL: Record<string, string> = {
  kitchen: 'Cozinha', cold_kitchen: 'Garde manger', bar: 'Bar', wine_cellar: 'Adega', pastry: 'Sobremesas',
}
export function stationLabel(code: string, stations?: PrintStation[]): string {
  return stations?.find(s => s.code === code)?.name || STATION_LABEL[code] || code
}

const ALLERGEN_LABEL: Record<string, string> = {
  gluten: 'glúten', lactose: 'lactose', nuts: 'castanhas', shellfish: 'frutos do mar',
  fish: 'peixe', egg: 'ovo', soy: 'soja',
}
export function allergenLabel(a: string): string { return ALLERGEN_LABEL[a] || a }

export function paperWidth(v: number | null | undefined): PaperWidth {
  return v === 58 ? 58 : 80
}

/** Colunas da fonte A (12×24): 48 em 80 mm, 32 em 58 mm. */
export function columnsFor(width: PaperWidth): number {
  return width === 58 ? 32 : 48
}

function where(o: PrintOrderHeader): string {
  const parts: string[] = []
  if (o.table_number) parts.push(`MESA ${o.table_number}`)
  if (o.room_numbers?.length) parts.push(`QTO ${o.room_numbers.join(', ')}`)
  if (!parts.length) parts.push('BALCÃO')
  return parts.join(' · ')
}

function hotelHeader(p: PayloadBase): PrintBlock[] {
  const b: PrintBlock[] = []
  const h = p.hotel
  b.push({ t: 'text', text: h.trade_name || h.name || p.outlet.name, align: 'center', bold: true, size: 2 })
  if (p.print.header_text) {
    for (const line of p.print.header_text.split(/\r?\n/)) b.push({ t: 'text', text: line, align: 'center' })
  }
  if (p.print.show_legal_info) {
    if (h.legal_name) b.push({ t: 'text', text: h.legal_name, align: 'center' })
    if (h.cnpj) b.push({ t: 'text', text: `CNPJ ${fmtCnpj(h.cnpj)}`, align: 'center' })
    if (h.inscricao_estadual) b.push({ t: 'text', text: `IE ${h.inscricao_estadual}`, align: 'center' })
    if (h.address) b.push({ t: 'text', text: h.address, align: 'center' })
  }
  b.push({ t: 'rule' })
  return b
}

function footer(p: PayloadBase): PrintBlock[] {
  const b: PrintBlock[] = []
  if (p.print.footer_text) {
    b.push({ t: 'feed' })
    for (const line of p.print.footer_text.split(/\r?\n/)) b.push({ t: 'text', text: line, align: 'center' })
  }
  b.push({ t: 'text', text: `Mobius Hotel · ${fmtDateTime(p.printed_at)}${p.copy_number > 1 ? ` · ${p.copy_number}ª via` : ''}`, align: 'center' })
  return b
}

// ─── (a) Via de cozinha — uma por estação ───────────────────────────────

export function buildKitchenDocs(p: KitchenPayload, opts: { onlyAutoPrint?: boolean } = {}): PrintDoc[] {
  const width = paperWidth(p.print.paper_width_mm)
  const byStation = new Map<string, KitchenItem[]>()
  for (const it of p.items) {
    const list = byStation.get(it.station) ?? []
    list.push(it)
    byStation.set(it.station, list)
  }
  const docs: PrintDoc[] = []
  for (const [code, items] of Array.from(byStation.entries())) {
    const st = p.stations.find(s => s.code === code)
    const copies = st ? st.print_copies : 1
    if (copies <= 0) continue
    if (opts.onlyAutoPrint && st && (!st.auto_print || !st.active)) continue
    const b: PrintBlock[] = []
    b.push({ t: 'text', text: stationLabel(code, p.stations).toUpperCase(), align: 'center', bold: true, size: 2 })
    b.push({ t: 'text', text: `${p.outlet.name} · ${fmtDateTime(p.sent_at || p.printed_at, { timeOnly: true })}`, align: 'center' })
    b.push({ t: 'rule', char: '=' })
    b.push({ t: 'pair', left: where(p.order), right: `#${p.order.number}`, bold: true, size: 2 })
    b.push({ t: 'pair', left: p.order.server_name ? `Garçom ${p.order.server_name}` : (p.order.guest_name || ''), right: `${p.order.guests_count} pax` })
    if (p.fire_seq > 1) b.push({ t: 'text', text: `RODADA ${p.fire_seq}`, bold: true })
    if (p.copy_number > 1) b.push({ t: 'text', text: `REIMPRESSÃO · ${p.copy_number}ª via`, bold: true })
    b.push({ t: 'rule' })
    for (const it of items) {
      b.push({ t: 'text', text: `${it.cancelled ? 'CANCELADO ' : ''}${it.quantity}x ${it.item_name}`, bold: true, size: 2 })
      if (it.special_request) b.push({ t: 'text', text: `  > ${it.special_request}` })
      if (it.allergens?.length) b.push({ t: 'text', text: `  ! ${it.allergens.map(allergenLabel).join(', ')}` })
    }
    if (p.order.notes) {
      b.push({ t: 'rule' })
      b.push({ t: 'text', text: `Obs: ${p.order.notes}` })
    }
    b.push({ t: 'feed', lines: 2 })
    docs.push({
      id: `kitchen:${code}`,
      title: `Via ${stationLabel(code, p.stations)} · ${p.order.number}`,
      widthMm: width,
      copies,
      printerName: st?.printer_name ?? null,
      blocks: b,
      cut: true,
      openDrawer: false,
    })
  }
  return docs
}

// ─── (b) Pré-conta / (c) recibo ─────────────────────────────────────────

function billBody(p: BillPayload): PrintBlock[] {
  const b: PrintBlock[] = []
  b.push({ t: 'pair', left: `${p.outlet.name} · ${where(p.order)}`, right: `#${p.order.number}`, bold: true })
  b.push({ t: 'pair', left: fmtDateTime(p.order.opened_at), right: `${p.order.guests_count} pax` })
  if (p.order.server_name) b.push({ t: 'text', text: `Atendimento: ${p.order.server_name}` })
  if (p.order.guest_name) b.push({ t: 'text', text: `Cliente: ${p.order.guest_name}` })
  if (p.order.reservation_code) b.push({ t: 'text', text: `Reserva: ${p.order.reservation_code}` })
  b.push({ t: 'rule' })
  for (const it of p.items) {
    b.push({ t: 'text', text: it.item_name })
    b.push({ t: 'pair', left: `  ${it.quantity} x ${fmtMoney(it.unit_price)}`, right: fmtMoney(it.line_total) })
  }
  b.push({ t: 'rule' })
  b.push({ t: 'pair', left: 'Subtotal', right: fmtMoney(p.order.subtotal) })
  if (Number(p.order.service_charge) > 0) {
    const pct = p.service_charge_pct != null ? ` ${Number(p.service_charge_pct).toLocaleString('pt-BR')}%` : ''
    b.push({ t: 'pair', left: `Serviço${pct}${p.print.show_service_note ? ' (opcional)' : ''}`, right: fmtMoney(p.order.service_charge) })
  }
  if (Number(p.order.discount) > 0) b.push({ t: 'pair', left: 'Desconto', right: `-${fmtMoney(p.order.discount)}` })
  b.push({ t: 'pair', left: 'TOTAL', right: fmtMoney(p.order.total), bold: true, size: 2 })
  return b
}

export function buildPrebillDoc(p: BillPayload): PrintDoc {
  const b: PrintBlock[] = [...hotelHeader(p)]
  b.push({ t: 'text', text: 'CONFERÊNCIA DE CONTA', align: 'center', bold: true })
  b.push({ t: 'text', text: 'Não é documento fiscal', align: 'center' })
  b.push({ t: 'rule' })
  b.push(...billBody(p))
  if (p.payments.length) {
    b.push({ t: 'rule' })
    for (const pay of p.payments) {
      b.push({ t: 'pair', left: `${methodLabel(pay.method)}${pay.payer_name ? ` · ${pay.payer_name}` : ''}`, right: fmtMoney(pay.amount) })
    }
    b.push({ t: 'pair', left: 'Falta pagar', right: fmtMoney(p.order.remaining), bold: true })
  }
  if (p.per_person && p.order.guests_count > 1 && Number(p.order.remaining) > 0) {
    b.push({ t: 'pair', left: `Por pessoa (${p.order.guests_count})`, right: fmtMoney(p.per_person) })
  }
  if (p.print.show_service_note && Number(p.order.service_charge) > 0) {
    b.push({ t: 'feed' })
    b.push({ t: 'text', text: 'A taxa de serviço é opcional (Lei 13.419/2017).', align: 'center' })
  }
  b.push({ t: 'feed' })
  b.push({ t: 'text', text: 'Quarto: ______  Assinatura:', align: 'left' })
  b.push({ t: 'feed', lines: 2 })
  b.push({ t: 'text', text: '________________________________', align: 'center' })
  b.push(...footer(p))
  b.push({ t: 'feed', lines: 2 })
  return {
    id: 'prebill', title: `Pré-conta ${p.order.number}`, widthMm: paperWidth(p.print.paper_width_mm),
    copies: Math.max(1, p.print.bill_copies || 1), printerName: null, blocks: b, cut: true, openDrawer: false,
  }
}

export function buildReceiptDoc(p: BillPayload): PrintDoc {
  const b: PrintBlock[] = [...hotelHeader(p)]
  b.push({ t: 'text', text: 'RECIBO DE PAGAMENTO', align: 'center', bold: true })
  b.push({ t: 'rule' })
  b.push(...billBody(p))
  b.push({ t: 'rule' })
  for (const pay of p.payments) {
    const mark = p.payment && pay.id === p.payment.id ? '* ' : ''
    b.push({ t: 'pair', left: `${mark}${methodLabel(pay.method)}`, right: fmtMoney(pay.amount) })
    const sub = [pay.payer_name, pay.reference, pay.reservation_code ? `reserva ${pay.reservation_code}` : null].filter(Boolean).join(' · ')
    if (sub) b.push({ t: 'text', text: `  ${sub}` })
  }
  b.push({ t: 'pair', left: 'Pago', right: fmtMoney(p.order.paid_amount), bold: true })
  if (Number(p.order.remaining) > 0.009) b.push({ t: 'pair', left: 'Falta pagar', right: fmtMoney(p.order.remaining), bold: true })
  if (p.payment) b.push({ t: 'text', text: `Recebido em ${fmtDateTime(p.payment.paid_at)}${p.payment.paid_by ? ` por ${p.payment.paid_by}` : ''}` })

  const nf = p.nfce
  if (nf) {
    b.push({ t: 'rule' })
    if (nf.provider_status === 'authorized' || nf.status === 'issued') {
      b.push({ t: 'text', text: `NFC-e nº ${nf.number || '—'} · série ${nf.series || '—'}`, align: 'center', bold: true })
      if (nf.environment === 'sandbox' || nf.simulated) b.push({ t: 'text', text: 'EMITIDA EM HOMOLOGAÇÃO · SEM VALOR FISCAL', align: 'center' })
      if (nf.access_key) b.push({ t: 'text', text: nf.access_key.replace(/(\d{4})(?=\d)/g, '$1 '), align: 'center' })
      const qr = nf.qrcode_url || nf.public_url
      if (qr) {
        b.push({ t: 'qr', data: qr })
        b.push({ t: 'text', text: 'Consulte pela chave de acesso', align: 'center' })
      }
    } else {
      b.push({ t: 'text', text: `NFC-e em processamento (${nf.provider_status || nf.status})`, align: 'center' })
    }
  } else {
    b.push({ t: 'feed' })
    b.push({ t: 'text', text: 'Não é documento fiscal', align: 'center' })
  }
  b.push(...footer(p))
  b.push({ t: 'feed', lines: 2 })
  return {
    id: 'receipt', title: `Recibo ${p.order.number}`, widthMm: paperWidth(p.print.paper_width_mm),
    copies: Math.max(1, p.print.receipt_copies || 1), printerName: null, blocks: b, cut: true,
    openDrawer: !!p.print.open_cash_drawer && (p.payment?.method === 'cash'),
  }
}

export function buildDocs(p: PrintPayload, opts: { onlyAutoPrint?: boolean } = {}): PrintDoc[] {
  if (p.kind === 'kitchen') return buildKitchenDocs(p, opts)
  if (p.kind === 'prebill') return [buildPrebillDoc(p)]
  return [buildReceiptDoc(p)]
}

/** Documento de teste da configuração (sem RPC). */
export function buildTestDoc(width: PaperWidth, label: string): PrintDoc {
  const cols = columnsFor(width)
  return {
    id: 'test', title: 'Teste de impressão', widthMm: width, copies: 1, printerName: null, cut: true, openDrawer: false,
    blocks: [
      { t: 'text', text: 'Mobius Hotel', align: 'center', bold: true, size: 2 },
      { t: 'text', text: label, align: 'center' },
      { t: 'rule', char: '=' },
      { t: 'text', text: `Papel ${width} mm · ${cols} colunas` },
      { t: 'text', text: '1234567890'.repeat(Math.ceil(cols / 10)).slice(0, cols) },
      { t: 'text', text: 'Acentos: ação, coração, pão, avó, café, Ícaro, Ângela' },
      { t: 'pair', left: 'Par esquerda', right: fmtMoney(1234.5) },
      { t: 'pair', left: 'Negrito', right: 'OK', bold: true },
      { t: 'rule' },
      { t: 'feed', lines: 2 },
    ],
  }
}
