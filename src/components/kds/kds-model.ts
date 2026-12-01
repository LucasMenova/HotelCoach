/**
 * KDS — tipos e regras puras (SLA, próxima ação, som).
 * Espelha a RPC `fb_kds_board` (migration 126).
 */

export type KdsItemState = 'queued' | 'cooking' | 'ready' | 'served' | 'cancelled' | 'pending'
export type KdsTicketState = 'new' | 'cooking' | 'ready' | 'served'
export type KdsAction = 'start' | 'ready' | 'serve' | 'undo'

export type KdsStation = {
  code: string
  name: string
  sla_warn_minutes: number
  sla_late_minutes: number
  printer_name: string | null
  print_copies: number
  auto_print: boolean
  active: boolean
  sort_order: number
  configured: boolean
}

export type KdsItem = {
  id: string
  item_name: string
  quantity: number
  station: string
  status: string
  state: KdsItemState
  special_request: string | null
  allergens: string[]
  sent_at: string
  started_at: string | null
  ready_at: string | null
  served_at: string | null
}

export type KdsTicket = {
  key: string
  order_id: string
  fire_seq: number
  number: string
  kind: 'table' | 'room_service' | 'counter'
  table_number: string | null
  room_numbers: string[] | null
  guest_name: string | null
  guests_count: number
  server_name: string | null
  order_notes: string | null
  order_status: string
  sent_at: string
  last_served_at: string | null
  state: KdsTicketState
  items: KdsItem[]
}

export type KdsBoard = {
  ok: true
  server_time: string
  outlet: { id: string; name: string; kind: string }
  stations: KdsStation[]
  station_counts: Record<string, number>
  tickets: KdsTicket[]
}

export type SlaTone = 'ok' | 'warn' | 'late' | 'ready' | 'done'

const FALLBACK_SLA = { warn: 12, late: 20 }

/** SLA do ticket = o mais exigente entre as estações dos itens ainda ativos. */
export function ticketSla(t: KdsTicket, stations: KdsStation[]): { warn: number; late: number } {
  const active = t.items.filter(i => i.state === 'queued' || i.state === 'cooking' || i.state === 'ready')
  const codes = Array.from(new Set((active.length ? active : t.items).map(i => i.station)))
  let warn = Infinity
  let late = Infinity
  for (const c of codes) {
    const s = stations.find(x => x.code === c)
    warn = Math.min(warn, s?.sla_warn_minutes ?? FALLBACK_SLA.warn)
    late = Math.min(late, s?.sla_late_minutes ?? FALLBACK_SLA.late)
  }
  return Number.isFinite(warn) ? { warn, late } : FALLBACK_SLA
}

export function elapsedSeconds(fromIso: string, nowMs: number): number {
  const t = new Date(fromIso).getTime()
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((nowMs - t) / 1000))
}

export function fmtElapsed(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m >= 100) return `${m}m`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function slaTone(t: KdsTicket, stations: KdsStation[], nowMs: number): SlaTone {
  if (t.state === 'served') return 'done'
  if (t.state === 'ready') return 'ready'
  const min = elapsedSeconds(t.sent_at, nowMs) / 60
  const { warn, late } = ticketSla(t, stations)
  if (min >= late) return 'late'
  if (min >= warn) return 'warn'
  return 'ok'
}

/** Ação principal do ticket por toque. */
export function primaryAction(state: KdsTicketState): KdsAction | null {
  if (state === 'new') return 'start'
  if (state === 'cooking') return 'ready'
  if (state === 'ready') return 'serve'
  return null
}

/** Toque no item: fila → preparo → pronto → entregue. */
export function itemNextAction(state: KdsItemState): KdsAction | null {
  if (state === 'queued') return 'start'
  if (state === 'cooking') return 'ready'
  if (state === 'ready') return 'serve'
  return null
}

export function whereLabel(t: KdsTicket): string {
  if (t.kind === 'table' && t.table_number) return `Mesa ${t.table_number}`
  if (t.room_numbers?.length) return `Qto ${t.room_numbers.join(', ')}`
  if (t.kind === 'room_service') return 'Room service'
  return 'Balcão'
}

/** Bipe curto em dois tons (Web Audio, sem arquivo). Requer AudioContext liberado por gesto. */
export function chime(ctx: AudioContext | null, volume = 0.08): void {
  if (!ctx || ctx.state !== 'running') return
  const now = ctx.currentTime
  const tones: Array<[number, number]> = [[880, 0], [1320, 0.16]]
  for (const [freq, at] of tones) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0, now + at)
    gain.gain.linearRampToValueAtTime(volume, now + at + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.22)
    osc.connect(gain).connect(ctx.destination)
    osc.start(now + at)
    osc.stop(now + at + 0.25)
  }
}
