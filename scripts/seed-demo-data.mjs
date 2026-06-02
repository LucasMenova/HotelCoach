#!/usr/bin/env node
/**
 * seed-demo-data.mjs — popula tabelas vazias antes da apresentação.
 *
 * Idempotente: usa ON CONFLICT DO NOTHING via prefixo `seed-demo-*` em IDs.
 *
 * Seeds:
 *  - channel_connections: 4 OTAs (myallocator, siteminder, wubook, direct)
 *  - reservation_post_stay_surveys: 6 NPS (5 bons + 1 médio com resposta)
 *  - lost_and_found: 3 items realistas
 *  - marketing_campaigns: 2 campanhas (1 sent, 1 scheduled)
 *  - rate_plans: 1 extra (advance purchase)
 */
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

function loadEnv() {
  try {
    const raw = readFileSync('.env.local', 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
      if (m) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  } catch {}
}
loadEnv()

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
)
const PROP = 'hc-demo-01'

function log(name, result) {
  if (result.error) {
    console.log(`  ✗ ${name}: ${result.error.message}`)
    return false
  }
  console.log(`  ✓ ${name}`)
  return true
}

console.log('\n═══════════════════════════════════════════════════════')
console.log(`  SEED DEMO · ${PROP}`)
console.log('═══════════════════════════════════════════════════════\n')

// ─── 1. CHANNEL CONNECTIONS ───
console.log('1. Channel connections (OTAs):')
const channels = [
  { id: 'seed-channel-myallocator', vendor: 'myallocator',
    display_name: 'MyAllocator',
    credentials: { api_key: 'demo_xxx', pin: '1234', ota_property_id: 'PROP123' },
    status: 'connected', last_sync_at: new Date(Date.now() - 15 * 60_000).toISOString() },
  { id: 'seed-channel-siteminder', vendor: 'siteminder',
    display_name: 'SiteMinder · Booking + Expedia',
    credentials: { hotel_code: 'HC456', secret_key: 'demo_yyy' },
    status: 'connected', last_sync_at: new Date(Date.now() - 30 * 60_000).toISOString() },
  { id: 'seed-channel-wubook', vendor: 'wubook',
    display_name: 'Wubook · Airbnb',
    credentials: { lcode: '789', token: 'demo_zzz' },
    status: 'connected', last_sync_at: new Date(Date.now() - 45 * 60_000).toISOString() },
  { id: 'seed-channel-direct', vendor: 'direct',
    display_name: 'Site próprio (direto)',
    credentials: {},
    status: 'connected', last_sync_at: new Date().toISOString() },
]
for (const c of channels) {
  const result = await sb.from('channel_connections')
    .upsert({ ...c, property_id: PROP }, { onConflict: 'id' })
  log(c.display_name, result)
}

// ─── 2. SURVEYS (Reviews/NPS) ───
console.log('\n2. Surveys (NPS responses):')
const { data: reservations } = await sb.from('reservations')
  .select('id, primary_guest_id')
  .eq('property_id', PROP)
  .eq('status', 'checked_out')
  .limit(6)

if (!reservations || reservations.length === 0) {
  // Fallback: pegar QUALQUER reserva
  const { data: any } = await sb.from('reservations')
    .select('id, primary_guest_id')
    .eq('property_id', PROP)
    .limit(6)
  reservations.push(...(any || []))
}

const surveysData = [
  { nps: 10, feedback: 'Estadia impecável. Equipe excepcional, quarto silencioso, café da manhã digno de capa de revista. Voltamos com certeza.', rs: 5, rst: 5, rb: 5, rc: 5 },
  { nps: 9,  feedback: 'Hotel boutique de verdade — cada detalhe pensado. O concierge organizou tudo do nosso passeio. Recomendo.', rs: 5, rst: 5, rb: 4, rc: 5 },
  { nps: 10, feedback: 'Acomodação superior à fotografia (raro). Spa surpreendente. Trataram nosso aniversário com discreta elegância.', rs: 5, rst: 5, rb: 5, rc: 5 },
  { nps: 9,  feedback: 'Tudo o que prometiam, sem o teatro de hotel grande. Voltaremos.', rs: 4, rst: 5, rb: 4, rc: 5 },
  { nps: 8,  feedback: 'Muito bom no geral. Único ponto: ar-condicionado fazia ruído na primeira noite (resolvido na segunda).', rs: 4, rst: 5, rb: 5, rc: 4 },
  { nps: 6,  feedback: 'Quartos lindos mas check-in foi lento (40 min). Café da manhã muito bom. Geral OK, mas pra esse preço, esperava menos espera.', rs: 4, rst: 3, rb: 5, rc: 4 },
]

for (let i = 0; i < Math.min(6, reservations.length); i++) {
  const r = reservations[i]
  const s = surveysData[i]
  const daysAgo = (i + 1) * 4 // espalha nos últimos ~25 dias
  const result = await sb.from('reservation_post_stay_surveys').upsert({
    id: `seed-survey-${i + 1}`,
    reservation_id: r.id,
    property_id: PROP,
    guest_id: r.primary_guest_id,
    token: `seed-tok-${i + 1}-${Date.now()}`,
    nps_score: s.nps,
    feedback: s.feedback,
    rating_room: s.rs,
    rating_staff: s.rst,
    rating_breakfast: s.rb,
    rating_cleanliness: s.rc,
    sent_at: new Date(Date.now() - (daysAgo + 1) * 86400_000).toISOString(),
    sent_via: i % 2 === 0 ? 'email' : 'whatsapp',
    responded_at: new Date(Date.now() - daysAgo * 86400_000).toISOString(),
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
    status: 'responded',
  }, { onConflict: 'id' })
  log(`NPS ${s.nps} · ${s.feedback.slice(0, 50)}…`, result)
}

// ─── 3. LOST & FOUND ───
console.log('\n3. Lost & Found:')
const { data: rooms } = await sb.from('rooms').select('id').eq('property_id', PROP).limit(3)
const roomIds = rooms?.map(r => r.id) || []

const lostItems = [
  { id: 'seed-lost-1', category: 'electronics', description: 'iPhone 15 Pro Max (cor titânio natural), capa de couro caramelo · sem PIN', found_location: 'Quarto 302', status: 'found',
    found_at_room_id: roomIds[0], days_ago: 2 },
  { id: 'seed-lost-2', category: 'jewelry', description: 'Brinco de pérola natural (par incompleto · 1 unidade) · achado na mesa de cabeceira', found_location: 'Quarto 201', status: 'found',
    found_at_room_id: roomIds[1], days_ago: 5 },
  { id: 'seed-lost-3', category: 'clothing', description: 'Echarpe Hermès estampa azul-marinho · embalada em saco de algodão', found_location: 'Lobby (poltrona azul perto da lareira)', status: 'claimed',
    found_at_room_id: null, days_ago: 9 },
]

for (const it of lostItems) {
  const result = await sb.from('lost_and_found').upsert({
    id: it.id,
    property_id: PROP,
    found_at_room_id: it.found_at_room_id,
    found_location: it.found_location,
    found_at: new Date(Date.now() - it.days_ago * 86400_000).toISOString(),
    category: it.category,
    description: it.description,
    status: it.status,
  }, { onConflict: 'id' })
  log(`${it.category} · ${it.description.slice(0, 50)}…`, result)
}

// ─── 4. CAMPAIGNS ───
console.log('\n4. Marketing campaigns:')
const campaigns = [
  { id: 'seed-camp-1', name: 'Inverno · escapada de 3 noites', segment: 'vip',
    channel: 'email', status: 'sent', recipients_count: 48, sent_count: 48,
    opened_count: 34, clicked_count: 11, bounced_count: 1,
    sent_at: new Date(Date.now() - 8 * 86400_000).toISOString(),
    subject_preview: 'Uma escapada silenciosa pra você, antes do verão' },
  { id: 'seed-camp-2', name: 'Aniversariantes do mês · 15% diária + champanhe', segment: 'birthday',
    channel: 'email', status: 'scheduled', recipients_count: 12,
    scheduled_for: new Date(Date.now() + 2 * 86400_000).toISOString(),
    subject_preview: 'Lucas, junho merece um brinde' },
]

for (const c of campaigns) {
  const result = await sb.from('marketing_campaigns').upsert({
    ...c, property_id: PROP,
  }, { onConflict: 'id' })
  log(c.name, result)
}

// ─── 5. RATE PLAN EXTRA ───
console.log('\n5. Rate plan extra (advance purchase):')
const result = await sb.from('rate_plans').upsert({
  id: 'seed-rate-ap14',
  property_id: PROP,
  code: 'AP14',
  name: 'Advance Purchase 14 dias',
  description: 'Não-reembolsável · 15% desconto pra reservas com 14+ dias de antecedência',
  meal_plan: 'cp',
  refundable: false,
  min_los: 2,
  advance_purchase_days: 14,
  currency: 'BRL',
  active: true,
  display_order: 3,
}, { onConflict: 'id' })
log('Advance Purchase 14 dias (AP14)', result)

console.log('\n═══════════════════════════════════════════════════════')
console.log('  ✓ SEED COMPLETO')
console.log('═══════════════════════════════════════════════════════\n')
