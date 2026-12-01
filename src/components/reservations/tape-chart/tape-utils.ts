/**
 * Mapa de reservas (tape chart) — tipos, datas, feriados e cores.
 * Backend: tape_chart_grid / tape_chart_quote_change / tape_chart_apply_change
 * (migration 124).
 */

export type GridRoomType = {
  id: string; code: string; name: string
  max_adults: number; max_children: number; max_occupancy: number
  default_price: number | null
}
export type GridRoom = {
  id: string; number: string; floor: string | null; room_type_id: string
  status: 'available' | 'occupied' | 'reserved' | 'cleaning' | 'maintenance' | 'out_of_order'
  housekeeping_status: 'clean' | 'dirty' | 'inspected' | 'out_of_service'
}
export type GridBlock = {
  id: string; room_id: string; start_date: string; end_date: string; kind: string; reason: string
}
export type GridItem = {
  id: string; reservation_id: string; code: string
  status: 'tentative' | 'confirmed' | 'checked_in' | 'checked_out'
  item_status: 'pending' | 'assigned' | 'in_house' | 'checked_out'
  channel: string
  room_id: string | null; room_type_id: string
  check_in: string; check_out: string; nights: number
  adults: number; children: number
  guest_name: string; vip: boolean; confidential: boolean
  total: number | null; balance: number | null; payment_status: string
  group: boolean; arrival_time: string | null; has_requests: boolean
}
export type GridAvail = {
  room_type_id: string; date: string; total: number; out_of_order: number
  booked: number; held: number; available: number; kill_switch: boolean
}
export type Grid = {
  ok: boolean
  from: string; to: string; days: number; today: string
  closed_through: string | null
  role: string; can_edit: boolean; can_override: boolean
  room_types: GridRoomType[]; rooms: GridRoom[]; blocks: GridBlock[]
  items: GridItem[]; availability: GridAvail[]
}

/** Alteração pedida para um item (payload das RPCs da 124). */
export type ChangeRequest = {
  itemId: string
  roomId?: string | null
  unassign?: boolean
  roomTypeId?: string
  checkIn: string
  checkOut: string
}

export type QuoteIssue = { code: string; message: string; overridable?: boolean; date?: string }
export type ChangePlan = {
  ok: boolean
  error?: string
  message?: string
  errors: QuoteIssue[]
  warnings: QuoteIssue[]
  unchanged?: boolean
  applied?: boolean
  reservation: {
    id: string; code: string; status: string; guest_name: string | null; channel: string
    confidential: boolean; total_before: number | null; total_after: number | null
  }
  changes: { room: boolean; type: boolean; dates: boolean; unassign: boolean; none: boolean }
  before: PlanSide
  after: PlanSide & { nightly: { date: string; price: number; base_price: number; kept: boolean }[] }
  diff: number | null
  reprice: boolean
  can_reprice: boolean
  reprice_total: number | null
  override: boolean
  folio: { post_nights: number; void_nights: number }
}
type PlanSide = {
  room_id: string | null; room_number: string | null
  room_type_id: string; room_type_name: string
  check_in: string; check_out: string; nights: number
  subtotal: number | null; tax_amount: number | null; total: number | null
}

// ─── Datas (sempre YYYY-MM-DD local, sem drift de UTC) ─────────────────

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function parseYmd(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
export function addDaysYmd(s: string, n: number): string {
  const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d)
}
/** Diferença em dias (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86_400_000)
}

// ─── Feriados nacionais (Brasil) ──────────────────────────────────────

function easter(year: number): Date {
  // Algoritmo de Meeus/Jones/Butcher
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

const holidayCache = new Map<number, Map<string, string>>()

/** Feriados nacionais e pontos facultativos mais relevantes para hotelaria. */
export function holidaysOf(year: number): Map<string, string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  const m = new Map<string, string>()
  const fixed: [number, number, string][] = [
    [1, 1, 'Confraternização Universal'], [4, 21, 'Tiradentes'], [5, 1, 'Dia do Trabalho'],
    [9, 7, 'Independência'], [10, 12, 'Nossa Senhora Aparecida'], [11, 2, 'Finados'],
    [11, 15, 'Proclamação da República'], [11, 20, 'Consciência Negra'], [12, 25, 'Natal'],
    [12, 24, 'Véspera de Natal'], [12, 31, 'Véspera de Ano-Novo'],
  ]
  fixed.forEach(([mo, d, name]) => m.set(ymd(new Date(year, mo - 1, d)), name))
  const e = easter(year)
  const rel = (n: number) => { const x = new Date(e); x.setDate(x.getDate() + n); return ymd(x) }
  m.set(rel(-48), 'Carnaval')
  m.set(rel(-47), 'Carnaval')
  m.set(rel(-2), 'Sexta-feira Santa')
  m.set(rel(0), 'Páscoa')
  m.set(rel(60), 'Corpus Christi')
  holidayCache.set(year, m)
  return m
}
export function holidayName(day: string): string | undefined {
  return holidaysOf(Number(day.slice(0, 4))).get(day)
}

// ─── Cores (paleta Möbius, tokens Tailwind) ───────────────────────────

export const STATUS_STYLE: Record<GridItem['status'], { bar: string; label: string; dot: string }> = {
  tentative:   { bar: 'bg-status-attention-soft text-status-attention-text border border-status-attention-border', label: 'Pendente', dot: 'bg-status-attention-dot' },
  confirmed:   { bar: 'bg-sage-200 text-sage-700 border border-sage-300/70 dark:bg-sage-600/70 dark:text-bone-50 dark:border-sage-500', label: 'Confirmada', dot: 'bg-sage-300' },
  checked_in:  { bar: 'bg-sage-500 text-bone-50 border border-sage-600', label: 'Hospedada', dot: 'bg-sage-500' },
  checked_out: { bar: 'bg-bone-200 text-ink-400 border border-bone-300 dark:bg-ink-600 dark:text-bone-300 dark:border-ink-500', label: 'Encerrada', dot: 'bg-bone-300' },
}

export const CHANNEL_STYLE: Record<string, { bar: string; label: string; dot: string }> = {
  direct:      { bar: 'bg-sage-500 text-bone-50 border border-sage-600',   label: 'Direto',      dot: 'bg-sage-500' },
  booking_com: { bar: 'bg-ink-600 text-bone-50 border border-ink-700',     label: 'Booking.com', dot: 'bg-ink-600' },
  airbnb:      { bar: 'bg-clay-400 text-ink-900 border border-clay-500',   label: 'Airbnb',      dot: 'bg-clay-400' },
  expedia:     { bar: 'bg-ink-400 text-bone-50 border border-ink-500',     label: 'Expedia',     dot: 'bg-ink-400' },
  decolar:     { bar: 'bg-clay-600 text-bone-50 border border-clay-700',   label: 'Decolar',     dot: 'bg-clay-600' },
  agoda:       { bar: 'bg-sage-300 text-ink-800 border border-sage-400',   label: 'Agoda',       dot: 'bg-sage-300' },
  walk_in:     { bar: 'bg-sage-700 text-bone-50 border border-sage-800',   label: 'Walk-in',     dot: 'bg-sage-700' },
  phone:       { bar: 'bg-sage-200 text-sage-700 border border-sage-300',  label: 'Telefone',    dot: 'bg-sage-200' },
  whatsapp:    { bar: 'bg-sage-400 text-bone-50 border border-sage-500',   label: 'WhatsApp',    dot: 'bg-sage-400' },
  email:       { bar: 'bg-bone-300 text-ink-700 border border-bone-400',   label: 'E-mail',      dot: 'bg-bone-300' },
  other:       { bar: 'bg-bone-200 text-ink-600 border border-bone-300',   label: 'Outro',       dot: 'bg-bone-200' },
}

export const HK_STYLE: Record<GridRoom['housekeeping_status'], { label: string; dot: string }> = {
  clean:          { label: 'Limpo',         dot: 'bg-sage-400' },
  inspected:      { label: 'Inspecionado',  dot: 'bg-sage-600' },
  dirty:          { label: 'Sujo',          dot: 'bg-clay-400' },
  out_of_service: { label: 'Fora de uso',   dot: 'bg-status-alert' },
}

export const BLOCK_LABEL: Record<string, string> = {
  maintenance: 'Manutenção', event: 'Evento', technical: 'Reserva técnica',
  owner_use: 'Uso do proprietário', long_renovation: 'Reforma', other: 'Bloqueio',
}

export function brl(n: number | null | undefined): string {
  if (n == null) return 'R$ •••'
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/**
 * Distribui itens sem quarto em faixas sem sobreposição (interval
 * partitioning guloso). Devolve faixa por item e total de faixas.
 */
export function packLanes(items: GridItem[]): { lanes: GridItem[][] } {
  const sorted = [...items].sort((a, b) => a.check_in.localeCompare(b.check_in) || a.code.localeCompare(b.code))
  const lanes: GridItem[][] = []
  const ends: string[] = []
  for (const it of sorted) {
    let idx = ends.findIndex(e => e <= it.check_in)
    if (idx === -1) { idx = lanes.length; lanes.push([]); ends.push('') }
    lanes[idx].push(it)
    ends[idx] = it.check_out
  }
  return { lanes }
}
