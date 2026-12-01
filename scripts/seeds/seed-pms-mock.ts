/**
 * Mobius Hotel — seed PMS mock data so the front desk has something to play with.
 * Run AFTER scripts/seed-hotel-coach.ts. Idempotent.
 * Usage: npx tsx scripts/seed-pms-mock.ts
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import dns from 'dns'
import { createClient } from '@supabase/supabase-js'

dns.setDefaultResultOrder('ipv4first')

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {
  console.warn('.env.local not found — relying on exported env vars.')
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY')
  process.exit(1)
}

const sb = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const PID = 'hc-demo-01'
const TODAY = new Date()
TODAY.setUTCHours(0, 0, 0, 0)

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (d: Date, n: number) => {
  const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x
}

const ROOM_TYPES = [
  { id: 'rt-std', code: 'STD', name: 'Standard', max_occupancy: 2, max_adults: 2, max_children: 0, default_price: 350, display_order: 1 },
  { id: 'rt-dlx', code: 'DLX', name: 'Deluxe',   max_occupancy: 3, max_adults: 2, max_children: 1, default_price: 550, display_order: 2 },
  { id: 'rt-ste', code: 'STE', name: 'Suíte',    max_occupancy: 4, max_adults: 4, max_children: 0, default_price: 890, display_order: 3 },
]

const ROOMS = [
  // Andar 1 — Standard
  { id: 'rm-101', room_type_id: 'rt-std', number: '101', floor: '1', status: 'available',   housekeeping_status: 'clean' },
  { id: 'rm-102', room_type_id: 'rt-std', number: '102', floor: '1', status: 'occupied',    housekeeping_status: 'dirty' },
  { id: 'rm-103', room_type_id: 'rt-std', number: '103', floor: '1', status: 'cleaning',    housekeeping_status: 'dirty' },
  { id: 'rm-104', room_type_id: 'rt-std', number: '104', floor: '1', status: 'available',   housekeeping_status: 'inspected' },
  { id: 'rm-105', room_type_id: 'rt-std', number: '105', floor: '1', status: 'available',   housekeeping_status: 'clean' },
  // Andar 2 — Deluxe
  { id: 'rm-201', room_type_id: 'rt-dlx', number: '201', floor: '2', status: 'occupied',    housekeeping_status: 'clean' },
  { id: 'rm-202', room_type_id: 'rt-dlx', number: '202', floor: '2', status: 'available',   housekeeping_status: 'clean' },
  { id: 'rm-203', room_type_id: 'rt-dlx', number: '203', floor: '2', status: 'maintenance', housekeeping_status: 'out_of_service' },
  { id: 'rm-204', room_type_id: 'rt-dlx', number: '204', floor: '2', status: 'available',   housekeeping_status: 'clean' },
  // Andar 3 — Suíte
  { id: 'rm-301', room_type_id: 'rt-ste', number: '301', floor: '3', status: 'occupied',    housekeeping_status: 'clean' },
  { id: 'rm-302', room_type_id: 'rt-ste', number: '302', floor: '3', status: 'available',   housekeeping_status: 'inspected' },
]

const PLANS = [
  { id: 'rp-bar', code: 'BAR', name: 'Best Available Rate', meal_plan: 'cp', refundable: true,  min_los: 1, advance_purchase_days: 0,  display_order: 1 },
  { id: 'rp-nrf', code: 'NRF', name: 'Não-reembolsável',    meal_plan: 'cp', refundable: false, min_los: 2, advance_purchase_days: 0,  display_order: 2 },
]

const GUESTS = [
  { id: 'hg-maria',  full_name: 'Maria Silva',              document_type: 'cpf',        document_number: '123.456.789-00', email: 'maria@example.com',  phone: '+55 11 91234-5678',  nationality: 'BR', city: 'São Paulo',      state: 'SP' },
  { id: 'hg-joao',   full_name: 'João Santos',              document_type: 'cpf',        document_number: '987.654.321-00', email: 'joao@example.com',   phone: '+55 21 98765-4321',  nationality: 'BR', city: 'Rio de Janeiro', state: 'RJ' },
  { id: 'hg-ana',    full_name: 'Ana Paula Oliveira',       document_type: 'cpf',        document_number: '456.789.123-00', email: 'ana@example.com',    phone: '+55 31 99876-5432',  nationality: 'BR', city: 'Belo Horizonte', state: 'MG' },
  { id: 'hg-carlos', full_name: 'Carlos Eduardo Rodrigues', document_type: 'rg',         document_number: '12.345.678-9',   email: 'carlos@example.com', phone: '+55 41 98123-4567',  nationality: 'BR', city: 'Curitiba',       state: 'PR' },
  { id: 'hg-sophie', full_name: 'Sophie Martin',            document_type: 'passport',   document_number: '20FR12345',      email: 'sophie@example.fr',  phone: '+33 6 12 34 56 78',  nationality: 'FR', city: 'Paris',          state: null },
  { id: 'hg-luis',   full_name: 'Luis García',              document_type: 'foreign_id', document_number: 'AR-9876543',     email: 'luis@example.ar',    phone: '+54 9 11 5678 1234', nationality: 'AR', city: 'Buenos Aires',   state: null },
  // Acompanhantes (secundários) — pra testar split folio e guest_stays múltiplos
  { id: 'hg-beatriz', full_name: 'Beatriz Oliveira',        document_type: 'cpf',        document_number: '111.222.333-44', email: 'beatriz@example.com', phone: '+55 31 99000-1111', nationality: 'BR', city: 'Belo Horizonte', state: 'MG' },
  { id: 'hg-pedro',   full_name: 'Pedro Henrique Costa',    document_type: 'cpf',        document_number: '222.333.444-55', email: 'pedro@example.com',   phone: '+55 11 98000-2222', nationality: 'BR', city: 'São Paulo',      state: 'SP' },
  { id: 'hg-rafaela', full_name: 'Rafaela Mendes',          document_type: 'cpf',        document_number: '333.444.555-66', email: 'rafaela@example.com', phone: '+55 11 97000-3333', nationality: 'BR', city: 'São Paulo',      state: 'SP' },
]

type ResSpec = {
  id: string
  code: string
  guestId: string
  secondaryGuestIds?: string[]   // acompanhantes (vão virar guest_stays is_primary=false)
  roomTypeId: string
  roomId: string | null
  planId: string
  startOffset: number
  nights: number
  adults: number
  children: number
  price: number
  status: 'tentative' | 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled'
  prepayPct: number
  channel: string
  notes?: string
}

// Matriz de testes cobrindo todos os fluxos do Sprint 1.
// Ver bloco inferior do main() para explicação de cada caso.
const RESERVATIONS: ResSpec[] = [
  // ───── Existentes — fluxo base ─────
  { id: 'res-001', code: 'HC0001', guestId: 'hg-maria',  roomTypeId: 'rt-std', roomId: null,     planId: 'rp-bar', startOffset: 0,  nights: 2, adults: 2, children: 0, price: 350, status: 'confirmed',   prepayPct: 0,   channel: 'direct',      notes: 'Chega hoje — atribuir quarto e check-in' },
  { id: 'res-002', code: 'HC0002', guestId: 'hg-joao',   roomTypeId: 'rt-dlx', roomId: 'rm-201', planId: 'rp-bar', startOffset: -1, nights: 3, adults: 2, children: 0, price: 550, status: 'checked_in',  prepayPct: 0,   channel: 'booking_com', notes: 'Check-in ontem — folio em aberto' },
  { id: 'res-003', code: 'HC0003', guestId: 'hg-ana',    roomTypeId: 'rt-ste', roomId: 'rm-301', planId: 'rp-bar', startOffset: -3, nights: 4, adults: 2, children: 2, price: 890, status: 'checked_in',  prepayPct: 0.5, channel: 'direct',      notes: 'Família com pré-pagamento 50%' },
  { id: 'res-004', code: 'HC0004', guestId: 'hg-sophie', roomTypeId: 'rt-std', roomId: 'rm-102', planId: 'rp-nrf', startOffset: -4, nights: 4, adults: 1, children: 0, price: 315, status: 'checked_in',  prepayPct: 1.0, channel: 'airbnb',      notes: 'NRF 100% pago via OTA' },
  { id: 'res-005', code: 'HC0005', guestId: 'hg-carlos', roomTypeId: 'rt-std', roomId: 'rm-103', planId: 'rp-nrf', startOffset: -7, nights: 4, adults: 1, children: 0, price: 315, status: 'checked_out', prepayPct: 1.0, channel: 'expedia',     notes: 'Histórico — folio settled' },
  { id: 'res-006', code: 'HC0006', guestId: 'hg-luis',   roomTypeId: 'rt-dlx', roomId: null,     planId: 'rp-bar', startOffset: 3,  nights: 3, adults: 2, children: 0, price: 550, status: 'cancelled',   prepayPct: 0,   channel: 'direct',      notes: 'Cancelada pelo hóspede' },

  // ───── Novos — cobrem Sprint 1 ─────
  // Tentative pra testar confirmação/cancelamento antes de check-in
  { id: 'res-007', code: 'HC0007', guestId: 'hg-luis',   roomTypeId: 'rt-std', roomId: null,     planId: 'rp-bar', startOffset: 6,  nights: 2, adults: 1, children: 0, price: 350, status: 'tentative',   prepayPct: 0,   channel: 'email',       notes: 'Orçamento — confirmar até amanhã' },

  // No-show candidate: confirmed, check-in foi ontem, hóspede não apareceu
  // → botão "Marcar no-show" deve aparecer ativo
  { id: 'res-008', code: 'HC0008', guestId: 'hg-luis',   roomTypeId: 'rt-dlx', roomId: 'rm-204', planId: 'rp-bar', startOffset: -1, nights: 2, adults: 1, children: 0, price: 550, status: 'confirmed',   prepayPct: 0.3, channel: 'phone',       notes: 'Sem comparecimento — candidato a no-show' },

  // Reserva longa no futuro (7 noites) — ideal pra visualizar timeline do calendar
  { id: 'res-009', code: 'HC0009', guestId: 'hg-sophie', roomTypeId: 'rt-dlx', roomId: 'rm-202', planId: 'rp-bar', startOffset: 5,  nights: 7, adults: 2, children: 0, price: 550, status: 'confirmed',   prepayPct: 0.3, channel: 'direct',      notes: 'Estadia longa — bloco no calendar' },

  // Grupo com 2 hóspedes — testar split folio
  { id: 'res-010', code: 'HC0010', guestId: 'hg-pedro',  secondaryGuestIds: ['hg-rafaela'], roomTypeId: 'rt-ste', roomId: 'rm-302', planId: 'rp-bar', startOffset: -2, nights: 5, adults: 2, children: 0, price: 890, status: 'checked_in', prepayPct: 0, channel: 'direct', notes: 'Casal — split folio candidato' },

  // Walk-in ready: amanhã, sem quarto — pode usar walk-in flow pra acelerar
  { id: 'res-011', code: 'HC0011', guestId: 'hg-maria',  roomTypeId: 'rt-std', roomId: null,     planId: 'rp-bar', startOffset: 1,  nights: 1, adults: 1, children: 0, price: 350, status: 'confirmed',   prepayPct: 0,   channel: 'whatsapp',    notes: 'Chegada rápida — walk-in ou assign+check-in' },

  // Cancelada com MESMO quarto e datas sobrepondo res-009 ativa
  // → deve permanecer no DB sem bater no EXCLUDE (o constraint exclui cancelled)
  { id: 'res-012', code: 'HC0012', guestId: 'hg-carlos', roomTypeId: 'rt-dlx', roomId: 'rm-202', planId: 'rp-bar', startOffset: 6,  nights: 3, adults: 1, children: 0, price: 550, status: 'cancelled',   prepayPct: 0,   channel: 'booking_com', notes: 'Cancelada — sobrepõe res-009 mas não bloqueia (teste EXCLUDE)' },
]

async function main() {
  console.log(`→ Target: ${SUPABASE_URL}`)
  console.log(`→ Property: ${PID}`)
  console.log(`→ Today (UTC): ${ymd(TODAY)}\n`)

  // 1. Room types
  const rtRows = ROOM_TYPES.map(rt => ({ ...rt, property_id: PID, active: true }))
  const { error: rtErr } = await sb.from('room_types').upsert(rtRows, { onConflict: 'id' })
  if (rtErr) { console.error('room_types:', rtErr); process.exit(1) }
  console.log(`✓ ${rtRows.length} room types`)

  // 2. Rooms
  const rmRows = ROOMS.map(r => ({ ...r, property_id: PID, active: true }))
  const { error: rmErr } = await sb.from('rooms').upsert(rmRows, { onConflict: 'id' })
  if (rmErr) { console.error('rooms:', rmErr); process.exit(1) }
  console.log(`✓ ${rmRows.length} rooms`)

  // Update hotel.total_rooms for display
  await sb.from('hotels').update({ total_rooms: ROOMS.length }).eq('property_id', PID)

  // 3. Rate plans
  const rpRows = PLANS.map(p => ({ ...p, property_id: PID, currency: 'BRL', active: true }))
  const { error: rpErr } = await sb.from('rate_plans').upsert(rpRows, { onConflict: 'id' })
  if (rpErr) { console.error('rate_plans:', rpErr); process.exit(1) }
  console.log(`✓ ${rpRows.length} rate plans`)

  // 4. Rates — 30 days × plans × types (weekend bump + NRF discount)
  // Ampliado de 14 → 30 dias pra dar profundidade pro calendar view do Sprint 1
  const rateRows: Record<string, unknown>[] = []
  for (let i = 0; i < 30; i++) {
    const d = addDays(TODAY, i)
    const dow = d.getUTCDay()
    const isWeekend = dow === 5 || dow === 6
    for (const plan of PLANS) {
      const discount = plan.code === 'NRF' ? 0.9 : 1
      for (const type of ROOM_TYPES) {
        const price = Math.round(type.default_price * discount * (isWeekend ? 1.2 : 1) * 100) / 100
        rateRows.push({
          id: `rt-${plan.id}-${type.id}-${ymd(d)}`,
          property_id: PID,
          rate_plan_id: plan.id,
          room_type_id: type.id,
          date: ymd(d),
          price,
          stop_sell: false,
          closed_to_arrival: false,
          closed_to_departure: false,
        })
      }
    }
  }
  const { error: rtsErr } = await sb.from('rates').upsert(rateRows, { onConflict: 'id' })
  if (rtsErr) { console.error('rates:', rtsErr); process.exit(1) }
  console.log(`✓ ${rateRows.length} rates (30d × ${PLANS.length} plans × ${ROOM_TYPES.length} types)`)

  // 5. Hotel guests
  const gRows = GUESTS.map(g => ({
    ...g,
    property_id: PID,
    country: 'BR',
    document_country: g.nationality === 'FR' ? 'FR' : g.nationality === 'AR' ? 'AR' : 'BR',
    marketing_opt_in: false,
    fnrh_sent: g.id === 'hg-ana' || g.id === 'hg-carlos',
    fnrh_sent_at: g.id === 'hg-ana' || g.id === 'hg-carlos' ? new Date().toISOString() : null,
  }))
  const { error: gErr } = await sb.from('hotel_guests').upsert(gRows, { onConflict: 'id' })
  if (gErr) { console.error('hotel_guests:', gErr); process.exit(1) }
  console.log(`✓ ${gRows.length} hotel guests`)

  // 6. Reservations + items + stays + folios + folio_items
  const resRows: Record<string, unknown>[] = []
  const itemRows: Record<string, unknown>[] = []
  const stayRows: Record<string, unknown>[] = []
  const folioRows: Record<string, unknown>[] = []
  const folioItemRows: Record<string, unknown>[] = []

  for (const r of RESERVATIONS) {
    const checkIn = addDays(TODAY, r.startOffset)
    const checkOut = addDays(checkIn, r.nights)
    const subtotal = r.price * r.nights
    const total = subtotal
    const itemId = `${r.id}-it`
    const folioId = `${r.id}-fo`
    const stayId = `${r.id}-st`

    const breakdown: { date: string; price: number; taxes: number }[] = []
    for (let i = 0; i < r.nights; i++) {
      breakdown.push({ date: ymd(addDays(checkIn, i)), price: r.price, taxes: 0 })
    }

    const paymentStatus =
      r.prepayPct >= 1 ? 'paid' :
      r.prepayPct > 0 ? 'partial' :
      'unpaid'

    // Tentative = ainda não confirmada, mantém confirmed_at null
    const confirmedAt = r.status === 'tentative'
      ? null
      : addDays(checkIn, -3).toISOString()
    const checkedInAt = (r.status === 'checked_in' || r.status === 'checked_out')
      ? new Date(checkIn.getTime() + 15 * 3600 * 1000).toISOString()
      : null
    const checkedOutAt = r.status === 'checked_out'
      ? new Date(checkOut.getTime() + 11 * 3600 * 1000).toISOString()
      : null
    const cancelledAt = r.status === 'cancelled' ? addDays(TODAY, -1).toISOString() : null

    resRows.push({
      id: r.id,
      property_id: PID,
      confirmation_code: r.code,
      channel: r.channel,
      status: r.status,
      primary_guest_id: r.guestId,
      check_in_date: ymd(checkIn),
      check_out_date: ymd(checkOut),
      nights: r.nights,
      adults: r.adults,
      children: r.children,
      currency: 'BRL',
      subtotal_amount: subtotal,
      tax_amount: 0,
      extras_amount: 0,
      discount_amount: 0,
      total_amount: total,
      payment_status: paymentStatus,
      confirmed_at: confirmedAt,
      checked_in_at: checkedInAt,
      checked_out_at: checkedOutAt,
      cancelled_at: cancelledAt,
      cancelled_reason: r.status === 'cancelled' ? 'Mudança de planos do hóspede' : null,
    })

    // tentative cai em 'pending' mesmo se tiver quarto reservado —
    // só vira 'assigned' depois que a reserva for confirmed.
    const itemStatus =
      r.status === 'cancelled' ? 'cancelled' :
      r.status === 'checked_out' ? 'checked_out' :
      r.status === 'checked_in' ? 'in_house' :
      r.status === 'tentative' ? 'pending' :
      r.roomId ? 'assigned' : 'pending'

    itemRows.push({
      id: itemId,
      reservation_id: r.id,
      property_id: PID,
      room_type_id: r.roomTypeId,
      room_id: r.roomId,
      rate_plan_id: r.planId,
      check_in_date: ymd(checkIn),
      check_out_date: ymd(checkOut),
      nights: r.nights,
      adults: r.adults,
      children: r.children,
      rate_amount: subtotal,
      tax_amount: 0,
      extras_amount: 0,
      discount_amount: 0,
      total_amount: total,
      nightly_breakdown: breakdown,
      status: itemStatus,
    })

    // Stay primário — o hóspede titular da reserva
    stayRows.push({
      id: stayId,
      hotel_guest_id: r.guestId,
      reservation_item_id: itemId,
      property_id: PID,
      is_primary: true,
      actual_check_in_at: checkedInAt,
      actual_check_out_at: checkedOutAt,
    })

    // Stays secundários — acompanhantes que dividem o mesmo quarto
    // (usado pra testar split folio em res-010)
    if (r.secondaryGuestIds) {
      r.secondaryGuestIds.forEach((sgId, idx) => {
        stayRows.push({
          id: `${r.id}-st-${idx + 2}`,
          hotel_guest_id: sgId,
          reservation_item_id: itemId,
          property_id: PID,
          is_primary: false,
          actual_check_in_at: checkedInAt,
          actual_check_out_at: checkedOutAt,
        })
      })
    }

    const folioStatus =
      r.status === 'cancelled' ? 'voided' :
      r.status === 'checked_out' ? 'settled' :
      'open'

    let charges = 0
    let payments = 0

    if (r.status !== 'cancelled') {
      const nightsToPost =
        r.status === 'checked_out' ? r.nights :
        r.status === 'checked_in'
          ? Math.min(r.nights, Math.max(0, Math.floor((TODAY.getTime() - checkIn.getTime()) / 86400000)))
          : 0

      for (let i = 0; i < nightsToPost; i++) {
        const d = addDays(checkIn, i)
        const postedAt = new Date(d.getTime() + 23 * 3600 * 1000).toISOString()
        folioItemRows.push({
          id: `${r.id}-ch-${i + 1}`,
          folio_id: folioId,
          property_id: PID,
          kind: 'room',
          posted_at: postedAt,
          description: `Diária ${ymd(d)}${r.roomId ? ' — quarto ' + r.roomId.replace('rm-', '') : ''}`,
          quantity: 1,
          unit_price: r.price,
          amount: r.price,
          tax_amount: 0,
          fiscal_status: 'not_applicable',
        })
        charges += r.price
      }

      if (r.prepayPct > 0) {
        const pay = Math.round(total * r.prepayPct * 100) / 100
        const otaChannels = new Set(['booking_com', 'expedia', 'airbnb', 'decolar', 'agoda'])
        folioItemRows.push({
          id: `${r.id}-pay-1`,
          folio_id: folioId,
          property_id: PID,
          kind: 'payment',
          posted_at: checkedInAt ?? confirmedAt,
          description: r.prepayPct >= 1 ? 'Pagamento integral' : 'Pré-pagamento',
          quantity: 1,
          unit_price: pay,
          amount: -pay,
          tax_amount: 0,
          payment_method: otaChannels.has(r.channel) ? 'ota_prepaid' : 'pix',
          fiscal_status: 'not_applicable',
        })
        payments += pay
      }

      // Cobranças extras cenário-específicas pra testes ricos de folio.
      // Só populamos em reservas checked_in ou checked_out (já em casa).
      if (r.status === 'checked_in' || r.status === 'checked_out') {
        const extraCharges: { kind: string; desc: string; amount: number; dayOffset: number; payment_method?: null }[] = []

        if (r.id === 'res-003') {
          // Família com 4 pessoas — minibar uma vez
          extraCharges.push({ kind: 'minibar', desc: 'Minibar — suco natural e chocolates', amount: 85, dayOffset: 1 })
        }
        if (r.id === 'res-004') {
          // Sophie — 1 café da manhã cobrado (NRF sem café incluso)
          extraCharges.push({ kind: 'food_beverage', desc: 'Café da manhã — continental', amount: 65, dayOffset: 1 })
        }
        if (r.id === 'res-010') {
          // Casal Pedro + Rafaela — MIX de cobranças pra testar split folio
          extraCharges.push({ kind: 'minibar',       desc: 'Minibar — vinho e amendoins (Pedro)',    amount: 120, dayOffset: 1 })
          extraCharges.push({ kind: 'food_beverage', desc: 'Jantar no restaurante (Rafaela)',        amount: 280, dayOffset: 1 })
          extraCharges.push({ kind: 'laundry',       desc: 'Lavanderia — 4 peças',                   amount: 95,  dayOffset: 2 })
          extraCharges.push({ kind: 'service',       desc: 'Massagem (Rafaela)',                     amount: 220, dayOffset: 2 })
        }

        extraCharges.forEach((ex, idx) => {
          const d = addDays(checkIn, Math.min(ex.dayOffset, r.nights - 1))
          folioItemRows.push({
            id: `${r.id}-ex-${idx + 1}`,
            folio_id: folioId,
            property_id: PID,
            kind: ex.kind,
            posted_at: new Date(d.getTime() + 20 * 3600 * 1000).toISOString(),
            description: ex.desc,
            quantity: 1,
            unit_price: ex.amount,
            amount: ex.amount,
            tax_amount: 0,
            fiscal_status: 'not_applicable',
          })
          charges += ex.amount
        })
      }
    }

    // opened_at é NOT NULL. Pra tentative (confirmedAt=null) usamos TODAY
    // como placeholder — quando a reserva for confirmada, o app pode atualizar.
    const folioOpenedAt = confirmedAt ?? TODAY.toISOString()

    folioRows.push({
      id: folioId,
      property_id: PID,
      reservation_id: r.id,
      reservation_item_id: itemId,
      primary_guest_id: r.guestId,
      status: folioStatus,
      currency: 'BRL',
      total_charges: charges,
      total_payments: payments,
      balance: charges - payments,
      opened_at: folioOpenedAt,
      closed_at: r.status === 'checked_out' ? checkedOutAt : null,
      settled_at: r.status === 'checked_out' ? checkedOutAt : null,
    })
  }

  const { error: resErr } = await sb.from('reservations').upsert(resRows, { onConflict: 'id' })
  if (resErr) { console.error('reservations:', resErr); process.exit(1) }
  console.log(`✓ ${resRows.length} reservations`)

  const { error: itErr } = await sb.from('reservation_items').upsert(itemRows, { onConflict: 'id' })
  if (itErr) { console.error('reservation_items:', itErr); process.exit(1) }
  console.log(`✓ ${itemRows.length} reservation items`)

  const { error: stErr } = await sb.from('guest_stays').upsert(stayRows, { onConflict: 'id' })
  if (stErr) { console.error('guest_stays:', stErr); process.exit(1) }
  console.log(`✓ ${stayRows.length} guest stays`)

  const { error: foErr } = await sb.from('folios').upsert(folioRows, { onConflict: 'id' })
  if (foErr) { console.error('folios:', foErr); process.exit(1) }
  console.log(`✓ ${folioRows.length} folios`)

  if (folioItemRows.length) {
    const { error: fiErr } = await sb.from('folio_items').upsert(folioItemRows, { onConflict: 'id' })
    if (fiErr) { console.error('folio_items:', fiErr); process.exit(1) }
    console.log(`✓ ${folioItemRows.length} folio items`)
  }

  console.log('\n═══════════════════════════════════════════')
  console.log('  Dados mock carregados')
  console.log('═══════════════════════════════════════════')
  console.log('  Reservas:')
  for (const r of RESERVATIONS) {
    const ci = ymd(addDays(TODAY, r.startOffset))
    const co = ymd(addDays(addDays(TODAY, r.startOffset), r.nights))
    const extra = r.secondaryGuestIds ? `  +${r.secondaryGuestIds.length} acomp.` : ''
    console.log(`    ${r.code}  ${r.status.padEnd(12)}  ${ci} → ${co}  ${r.roomId ?? '(sem quarto)'}${extra}`)
  }
  console.log(`\n  Quartos:   ${rmRows.length}  |  Tipos: ${rtRows.length}  |  Planos: ${rpRows.length}`)
  console.log(`  Tarifas:   ${rateRows.length}   |  Hóspedes: ${gRows.length}`)
  console.log(`  Stays:     ${stayRows.length}  |  Folios: ${folioRows.length}  |  Folio items: ${folioItemRows.length}`)
  console.log('')
  console.log('  ─── Cenários para testar ───')
  console.log('  HC0001 confirmed s/quarto chegando hoje    → atribuir quarto + check-in')
  console.log('  HC0002 checked_in check-out hoje            → check-out (deve postar diárias faltantes)')
  console.log('  HC0003 família com 4 pessoas, 50% pago      → folio com mix de charges')
  console.log('  HC0007 tentative, 6 dias                    → confirmar ou cancelar')
  console.log('  HC0008 confirmed com check-in ontem         → candidato a no-show')
  console.log('  HC0009 confirmed 7 noites, rm-202           → visualizar no calendar/timeline')
  console.log('  HC0010 grupo Pedro+Rafaela, 4 extras        → testar split folio')
  console.log('  HC0011 confirmed chegando amanhã, s/quarto  → walk-in flow')
  console.log('  HC0012 cancelled rm-202 sobrepondo HC0009   → valida EXCLUDE ignora canceladas')
  console.log('')
  console.log('  Teste:     http://localhost:3001/manager/reservations')
  console.log('═══════════════════════════════════════════\n')
}

main().catch(e => { console.error(e); process.exit(1) })
