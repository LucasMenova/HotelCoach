/**
 * Seed pra popular dados pra testar /manager/reports.
 *
 * O que faz:
 *   1. Backfill source_category nas reservas existentes (baseado no channel)
 *   2. Cria ~30 reservas em maio 2026 (hoje + últimos 7d + 30d)
 *   3. Cria folio + folio_items pra gerar receita diária
 *   4. Cria payments online (PIX/CARD/BOLETO) variados
 *   5. Cria despesas distribuídas
 *   6. Idempotente: usa códigos com prefixo SEED-RPT pra detectar e skipar
 *
 * Uso:
 *   npx tsx scripts/seeds/seed-reports-data.ts
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}

const CONN = process.env.DATABASE_URL
if (!CONN) { console.error('DATABASE_URL missing'); process.exit(1) }

const PROPERTY_ID = 'hc-demo-01'

// Source category mapping baseado em channel
function channelToSource(channel: string): string {
  const map: Record<string, string> = {
    direct: 'direct',
    walk_in: 'walk_in',
    phone: 'direct',
    whatsapp: 'direct',
    email: 'direct',
    booking_com: 'ota',
    expedia: 'ota',
    airbnb: 'ota',
    decolar: 'ota',
    agoda: 'ota',
  }
  return map[channel] ?? 'direct'
}

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()

  console.log('🌱 Seed pra /manager/reports')
  console.log('═'.repeat(60))

  // ─── 1. Backfill source_category ─────────────────────────────────
  console.log('\n[1/5] Backfill source_category nas reservas existentes...')
  const channels = ['direct', 'walk_in', 'phone', 'whatsapp', 'email', 'booking_com', 'expedia', 'airbnb', 'decolar', 'agoda']
  let updated = 0
  for (const ch of channels) {
    const src = channelToSource(ch)
    const r = await client.query(
      `UPDATE reservations
         SET source_category = $1,
             commission_pct = $3,
             commission_amount = ROUND(total_amount * $3 / 100, 2)
       WHERE property_id = $4 AND channel = $2 AND source_category IS NULL`,
      [src, ch, src === 'ota' ? 15 : 0, PROPERTY_ID],
    )
    updated += r.rowCount ?? 0
  }
  console.log(`   ✓ ${updated} reservas atualizadas com source_category`)

  // ─── 2. Pega room_types, rate_plans, hospedes ─────────────────────
  const { rows: rtRows } = await client.query<{ id: string; default_price: number }>(
    `SELECT id, default_price FROM room_types WHERE property_id = $1 AND active = true`,
    [PROPERTY_ID],
  )
  const { rows: rpRows } = await client.query<{ id: string }>(
    `SELECT id FROM rate_plans WHERE property_id = $1 AND active = true LIMIT 1`,
    [PROPERTY_ID],
  )
  const { rows: roomRows } = await client.query<{ id: string; room_type_id: string }>(
    `SELECT id, room_type_id FROM rooms WHERE property_id = $1 AND active = true`,
    [PROPERTY_ID],
  )
  const { rows: guestRows } = await client.query<{ id: string }>(
    `SELECT id FROM hotel_guests WHERE property_id = $1 ORDER BY random() LIMIT 30`,
    [PROPERTY_ID],
  )

  console.log(`\n[2/5] Recursos: ${rtRows.length} room_types · ${rpRows.length} rate_plans · ${roomRows.length} rooms · ${guestRows.length} guests`)
  if (rtRows.length === 0 || rpRows.length === 0 || roomRows.length === 0 || guestRows.length === 0) {
    console.error('   ✗ recursos insuficientes')
    process.exit(1)
  }
  const rtById = new Map(rtRows.map(r => [r.id, r]))

  // ─── 3. Cria reservas em maio 2026 ────────────────────────────────
  console.log('\n[3/5] Criando reservas em maio 2026...')

  // Limpa seeds anteriores pra ser idempotente
  await client.query(
    `DELETE FROM reservations WHERE property_id = $1 AND confirmation_code LIKE 'SEED-RPT-%'`,
    [PROPERTY_ID],
  )

  const today = new Date('2026-05-02')
  const channelsList = ['direct', 'booking_com', 'expedia', 'airbnb', 'walk_in', 'phone', 'whatsapp']
  const statusesPast = ['checked_out', 'checked_out', 'checked_out', 'checked_out', 'no_show', 'cancelled'] // weighted
  const statusesFuture = ['confirmed', 'confirmed', 'tentative']
  const corporateNames = ['IBM Brasil', 'Petrobras', 'Vale S.A.', 'Banco Itaú']

  let resCreated = 0
  let folioItemsCreated = 0
  let paymentsCreated = 0

  for (let i = 0; i < 35; i++) {
    // Distribuição: 20 nos últimos 30 dias (pra cair em "Mês atual"/"30d"),
    // 8 nos últimos 7 dias, 5 hoje, 2 futuras
    let daysOffset: number
    if (i < 5) daysOffset = 0  // hoje
    else if (i < 13) daysOffset = -Math.floor(Math.random() * 7) // últimos 7d
    else if (i < 33) daysOffset = -Math.floor(Math.random() * 30) // últimos 30d
    else daysOffset = Math.floor(Math.random() * 14) + 1 // futuras

    const checkIn = new Date(today)
    checkIn.setDate(checkIn.getDate() + daysOffset)
    const nights = 1 + Math.floor(Math.random() * 4)
    const checkOut = new Date(checkIn)
    checkOut.setDate(checkOut.getDate() + nights)

    const channel = channelsList[Math.floor(Math.random() * channelsList.length)]
    const sourceCategory = channelToSource(channel)
    const isCorporate = i % 7 === 0  // ~14% corporate
    const finalSource = isCorporate ? 'corporate' : sourceCategory

    const status = daysOffset >= 0
      ? statusesFuture[Math.floor(Math.random() * statusesFuture.length)]
      : statusesPast[Math.floor(Math.random() * statusesPast.length)]

    const rt = rtRows[Math.floor(Math.random() * rtRows.length)]
    const baseRate = Number(rt.default_price ?? 350) + Math.floor(Math.random() * 200)
    const subtotal = baseRate * nights
    const tax = Math.round(subtotal * 0.05 * 100) / 100
    const total = subtotal + tax

    const guest = guestRows[Math.floor(Math.random() * guestRows.length)]
    const code = `SEED-RPT-${String(i + 1).padStart(3, '0')}`
    const resId = `res_seed_${i}_${Date.now()}`
    const commissionPct = sourceCategory === 'ota' ? 15 : 0
    const commissionAmount = Math.round(total * commissionPct / 100 * 100) / 100

    await client.query(`
      INSERT INTO reservations (
        id, property_id, confirmation_code, channel, status,
        primary_guest_id, check_in_date, check_out_date, nights,
        adults, children, currency, subtotal_amount, tax_amount, extras_amount,
        discount_amount, total_amount, payment_status,
        source_category, source_subcategory, commission_pct, commission_amount,
        created_at, ${status === 'cancelled' ? 'cancelled_at, cancelled_reason,' : ''}
        ${status === 'no_show' ? 'cancelled_at, cancelled_reason,' : ''}
        ${status === 'checked_in' || status === 'checked_out' ? 'checked_in_at,' : ''}
        ${status === 'checked_out' ? 'checked_out_at,' : ''}
        confirmed_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'BRL', $12, $13, 0,
        0, $14, $15, $16, $17, $18, $19,
        $7::date - interval '5 days',
        ${status === 'cancelled' ? `$7::date - interval '2 days', 'Cliente desistiu',` : ''}
        ${status === 'no_show' ? `$7::date + interval '12 hours', 'Não apareceu',` : ''}
        ${status === 'checked_in' || status === 'checked_out' ? `$7::date + interval '14 hours',` : ''}
        ${status === 'checked_out' ? `$8::date + interval '11 hours',` : ''}
        $7::date - interval '4 days'
      )
    `, [
      resId, PROPERTY_ID, code, channel, status,
      guest.id,
      checkIn.toISOString().slice(0, 10),
      checkOut.toISOString().slice(0, 10),
      nights, 1 + Math.floor(Math.random() * 2), Math.floor(Math.random() * 2),
      subtotal, tax, total,
      status === 'checked_out' ? 'paid' : status === 'no_show' ? 'unpaid' : status === 'cancelled' ? 'unpaid' : 'partial',
      finalSource,
      isCorporate ? corporateNames[Math.floor(Math.random() * corporateNames.length)] : null,
      commissionPct, commissionAmount,
    ])

    // reservation_item
    const itemId = `ri_seed_${i}_${Date.now()}`
    const room = roomRows.find(r => r.room_type_id === rt.id) ?? roomRows[0]
    await client.query(`
      INSERT INTO reservation_items (
        id, reservation_id, property_id, room_type_id, room_id,
        rate_plan_id, check_in_date, check_out_date, nights,
        adults, children, rate_amount, tax_amount, extras_amount, discount_amount, total_amount,
        nightly_breakdown, status
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, 0, $14,
        '[]'::jsonb, $15
      )
    `, [
      itemId, resId, PROPERTY_ID, rt.id,
      ['checked_in', 'checked_out'].includes(status) ? room.id : null,
      rpRows[0].id,
      checkIn.toISOString().slice(0, 10),
      checkOut.toISOString().slice(0, 10),
      nights, 1, 0, subtotal, tax, total,
      status === 'checked_in' ? 'in_house' :
      status === 'checked_out' ? 'checked_out' :
      status === 'cancelled' ? 'cancelled' :
      status === 'no_show' ? 'cancelled' :
      'pending',
    ])

    // folio + items pra reservas concluídas (gera receita)
    if (status === 'checked_out') {
      const folioId = `f_seed_${i}_${Date.now()}`
      await client.query(`
        INSERT INTO folios (
          id, property_id, reservation_id, primary_guest_id, currency,
          status, total_charges, total_payments, balance, opened_at, closed_at
        ) VALUES (
          $1, $2, $3, $4, 'BRL', 'closed', $5, $5, 0,
          $6::date + interval '14 hours',
          $7::date + interval '11 hours'
        )
      `, [
        folioId, PROPERTY_ID, resId, guest.id, total,
        checkIn.toISOString().slice(0, 10),
        checkOut.toISOString().slice(0, 10),
      ])

      // Daily room charges (pra ter receita diária no analytics_revpar)
      for (let n = 0; n < nights; n++) {
        const itemDate = new Date(checkIn)
        itemDate.setDate(itemDate.getDate() + n)
        await client.query(`
          INSERT INTO folio_items (
            id, folio_id, property_id, kind, description, amount,
            quantity, unit_price, tax_amount, posted_at, fiscal_status, metadata
          ) VALUES (
            $1, $2, $3, 'room', $4, $5, 1, $5, 0, $6, 'pending', '{}'::jsonb
          )
        `, [
          `fi_seed_${i}_${n}_room_${Date.now()}`, folioId, PROPERTY_ID,
          `Diária ${itemDate.toISOString().slice(0, 10)}`,
          baseRate, itemDate.toISOString(),
        ])
        folioItemsCreated++
      }

      // Tax
      await client.query(`
        INSERT INTO folio_items (
          id, folio_id, property_id, kind, description, amount,
          quantity, unit_price, tax_amount, posted_at, fiscal_status, metadata
        ) VALUES (
          $1, $2, $3, 'tax', 'ISS 5%', $4, 1, $4, 0, $5, 'pending', '{}'::jsonb
        )
      `, [
        `fi_seed_${i}_tax_${Date.now()}`, folioId, PROPERTY_ID,
        tax, checkOut.toISOString(),
      ])
      folioItemsCreated++

      // Payment (folio_items.payment_method usa enum diferente do payments.method)
      const payMethod = ['pix', 'card_credit', 'cash'][Math.floor(Math.random() * 3)]
      await client.query(`
        INSERT INTO folio_items (
          id, folio_id, property_id, kind, description, amount,
          quantity, unit_price, tax_amount, posted_at, fiscal_status, payment_method, metadata
        ) VALUES (
          $1, $2, $3, 'payment', $4, $5, 1, $5, 0, $6, 'pending', $7, '{}'::jsonb
        )
      `, [
        `fi_seed_${i}_pay_${Date.now()}`, folioId, PROPERTY_ID,
        `Pagamento ${payMethod.toUpperCase()}`,
        total, checkOut.toISOString(), payMethod,
      ])
      folioItemsCreated++

      // Online payment record (30% das vezes pra simular cobrança PIX/CARD)
      if (Math.random() < 0.3) {
        await client.query(`
          INSERT INTO payments (
            id, property_id, folio_id, reservation_id, provider, method, status,
            amount, currency, paid_at, created_at
          ) VALUES (
            $1, $2, $3, $4, 'asaas', $5, 'paid', $6, 'BRL', $7, $8
          )
        `, [
          `pay_seed_${i}_${Date.now()}`, PROPERTY_ID, folioId, resId,
          ['pix', 'card'][Math.floor(Math.random() * 2)], total,
          checkOut.toISOString(),
          checkIn.toISOString(),
        ])
        paymentsCreated++
      }
    }

    resCreated++
  }

  console.log(`   ✓ ${resCreated} reservas seed criadas`)
  console.log(`   ✓ ${folioItemsCreated} folio_items (room + tax + payment)`)
  console.log(`   ✓ ${paymentsCreated} payments online`)

  // ─── 4. Cria pagamentos online pendentes (variar status) ──────────
  console.log('\n[4/5] Pagamentos online pendentes/falhos pra dashboard...')
  // Pega 5 reservas confirmed/tentative pra criar payments pending
  const { rows: pendingRes } = await client.query<{ id: string; total_amount: number }>(`
    SELECT r.id, r.total_amount FROM reservations r
    LEFT JOIN folios f ON f.reservation_id = r.id
    WHERE r.property_id = $1
      AND r.status IN ('confirmed', 'tentative')
      AND r.confirmation_code LIKE 'SEED-RPT-%'
      AND f.id IS NULL
    LIMIT 5
  `, [PROPERTY_ID])

  let pendingPayments = 0
  for (const r of pendingRes) {
    // Cria folio aberto
    const folioId = `f_pending_${r.id}_${Date.now()}`
    await client.query(`
      INSERT INTO folios (id, property_id, reservation_id, currency, status,
        total_charges, total_payments, balance, opened_at)
      VALUES ($1, $2, $3, 'BRL', 'open', $4, 0, $4, now())
    `, [folioId, PROPERTY_ID, r.id, r.total_amount])

    const status = ['pending', 'pending', 'failed'][Math.floor(Math.random() * 3)] as 'pending' | 'failed'
    await client.query(`
      INSERT INTO payments (
        id, property_id, folio_id, reservation_id, provider, method, status,
        amount, currency, checkout_url, created_at
      ) VALUES ($1, $2, $3, $4, 'asaas', $5, $6, $7, 'BRL', $8, now())
    `, [
      `pay_pending_${pendingPayments}_${Date.now()}`, PROPERTY_ID, folioId, r.id,
      ['pix', 'card', 'boleto'][Math.floor(Math.random() * 3)],
      status, r.total_amount,
      `https://sandbox.asaas.com/checkout/seed-${pendingPayments}`,
    ])
    pendingPayments++
  }
  console.log(`   ✓ ${pendingPayments} payments pending/failed criados`)

  // ─── 5. Despesas em maio ──────────────────────────────────────────
  console.log('\n[5/5] Despesas distribuídas em maio 2026...')

  // Limpa seeds antigos
  await client.query(
    `DELETE FROM expenses WHERE property_id = $1 AND description LIKE 'SEED-RPT %'`,
    [PROPERTY_ID],
  )

  const expenseSeeds = [
    { cat: 'food', desc: 'Reposição cozinha', amounts: [1200, 850, 1100, 950] },
    { cat: 'cleaning', desc: 'Produtos limpeza', amounts: [450, 380, 520] },
    { cat: 'maintenance', desc: 'Manutenção geral', amounts: [1800, 950, 2200] },
    { cat: 'utilities', desc: 'Conta de luz', amounts: [3200] },
    { cat: 'utilities', desc: 'Internet + telefonia', amounts: [890] },
    { cat: 'laundry', desc: 'Lavanderia terceirizada', amounts: [1450, 1380] },
    { cat: 'beverages', desc: 'Estoque de bebidas', amounts: [780, 920] },
    { cat: 'marketing', desc: 'Anúncios Google Ads', amounts: [1200] },
    { cat: 'marketing', desc: 'Comissão Booking', amounts: [3450] },
    { cat: 'other', desc: 'Despesas administrativas', amounts: [560, 720] },
  ]

  let expCreated = 0
  for (const seed of expenseSeeds) {
    for (const amount of seed.amounts) {
      const dayOffset = -Math.floor(Math.random() * 30)
      const date = new Date(today)
      date.setDate(date.getDate() + dayOffset)
      await client.query(`
        INSERT INTO expenses (
          id, property_id, category, description, amount,
          status, date, registered_by, expense_type, is_guest_related, created_at
        ) VALUES (
          $1, $2, $3, $4, $5, 'approved', $6, 'system-seed', 'opex', false, $6
        )
      `, [
        `exp_seed_${expCreated}_${Date.now()}`, PROPERTY_ID,
        seed.cat, `SEED-RPT ${seed.desc}`, amount,
        date.toISOString().slice(0, 10),
      ])
      expCreated++
    }
  }
  console.log(`   ✓ ${expCreated} despesas seed criadas`)

  // ─── Resumo final ─────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(60))
  const { rows: summary } = await client.query<{
    total_res: string; total_revenue: string; mtd_res: string; mtd_revenue: string
  }>(`
    SELECT
      COUNT(*) FILTER (WHERE status NOT IN ('cancelled')) as total_res,
      COALESCE(SUM(total_amount) FILTER (WHERE status NOT IN ('cancelled')), 0) as total_revenue,
      COUNT(*) FILTER (WHERE status NOT IN ('cancelled') AND check_in_date >= '2026-05-01') as mtd_res,
      COALESCE(SUM(total_amount) FILTER (WHERE status NOT IN ('cancelled') AND check_in_date >= '2026-05-01'), 0) as mtd_revenue
    FROM reservations WHERE property_id = $1
  `, [PROPERTY_ID])
  const s = summary[0]
  console.log(`📊 Total geral: ${s.total_res} reservas · R$ ${Number(s.total_revenue).toFixed(0)}`)
  console.log(`📅 Maio 2026:  ${s.mtd_res} reservas · R$ ${Number(s.mtd_revenue).toFixed(0)}`)

  await client.end()
  console.log('\n🎉 Seed concluído. Recarregue /manager/reports.\n')
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1) })
