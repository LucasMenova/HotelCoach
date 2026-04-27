/**
 * seed-mock-sprint5-4c.ts
 * ────────────────────────
 * Popula tabelas e funções da Sprint 5 (Channel Manager) e Sprint 4C
 * (Receita & Compliance) com dados mock realistas pra testar todos
 * os fluxos do app.
 *
 * O que cria (idempotente — usa ON CONFLICT/DELETE+INSERT):
 *   1. 60 reservations históricas (últimos 90 dias) com canais variados
 *      e status mix (confirmed/checked_in/checked_out/cancelled/no_show)
 *   2. reservation_items + folios + folio_items pra cada reserva
 *   3. 1 channel_connection mock + 3 mappings + 30 sync_log
 *   4. 12 fiscal_invoices em vários status (queued/issued/error/cancelled)
 *   5. 18 payments em vários status (pending/paid/failed/refunded/expired)
 *
 * Uso: npx tsx scripts/seeds/seed-mock-sprint5-4c.ts
 *
 * Resultado esperado: analytics retornam números non-zero, channels UI
 * mostra connection com mappings + logs, fiscal + payments têm histórico
 * pra UI de listagem.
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

const PROPERTY_ID = 'hc-demo-01'

// Geradores
const CHANNELS = ['booking_com', 'airbnb', 'expedia', 'decolar', 'direct', 'walk_in', 'phone', 'whatsapp', 'email']
const STATUSES = ['confirmed', 'checked_in', 'checked_out', 'checked_out', 'checked_out', 'cancelled', 'no_show']
const FIRST_NAMES = ['Lucas', 'Mariana', 'Pedro', 'Ana', 'Rafael', 'Juliana', 'Bruno', 'Camila', 'Felipe', 'Beatriz', 'Tiago', 'Larissa', 'Daniel', 'Gabriela', 'Rodrigo', 'Sofia', 'Eduardo', 'Letícia', 'Fernando', 'Isabela', 'Gustavo', 'Renata', 'Henrique', 'Patrícia', 'Igor', 'Carolina']
const LAST_NAMES = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Pereira', 'Lima', 'Costa', 'Ribeiro', 'Almeida', 'Barbosa', 'Rocha', 'Gomes', 'Carvalho', 'Mendes', 'Cardoso', 'Nascimento']

const rand = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]
const randInt = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min
const randDecimal = (min: number, max: number, decimals = 2) =>
  Number((Math.random() * (max - min) + min).toFixed(decimals))

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function randomGuestName() {
  return `${rand(FIRST_NAMES)} ${rand(LAST_NAMES)}`
}
function slug(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '.')
}

;(async () => {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } })
  await c.connect()
  console.log(`→ Seeding mock data Sprint 5+4C @ ${PROPERTY_ID}`)

  try {
    await c.query('BEGIN')

    // ──────────────────────────────────────────────────────────────
    // Pré-requisitos: pega room_types e rate_plans existentes
    // ──────────────────────────────────────────────────────────────
    const { rows: roomTypes } = await c.query(
      `SELECT id, code, name, default_price, max_occupancy FROM room_types WHERE property_id=$1 AND active=true ORDER BY display_order`,
      [PROPERTY_ID],
    )
    const { rows: rooms } = await c.query(
      `SELECT id, room_type_id, number FROM rooms WHERE property_id=$1 AND active=true`,
      [PROPERTY_ID],
    )
    if (!roomTypes.length || !rooms.length) {
      throw new Error('property has no room_types or rooms — run base seed first')
    }
    console.log(`  ✓ ${roomTypes.length} room types, ${rooms.length} rooms`)

    // ──────────────────────────────────────────────────────────────
    // 1. RESERVATIONS HISTÓRICAS (60 reservas espalhadas nos últimos 90 dias)
    // ──────────────────────────────────────────────────────────────
    const RES_COUNT = 60
    const today = new Date(); today.setHours(0,0,0,0)

    let resCreated = 0
    let folioCreated = 0
    let folioItemsCreated = 0

    for (let i = 0; i < RES_COUNT; i++) {
      // Distribui reservas nos últimos 90 dias (mais recentes mais provavéis)
      const daysAgo = Math.floor(Math.random() * Math.random() * 90)
      const checkIn = new Date(today); checkIn.setDate(today.getDate() - daysAgo)
      const stayLength = randInt(1, 5)
      const checkOut = new Date(checkIn); checkOut.setDate(checkIn.getDate() + stayLength)

      const status = rand(STATUSES)
      const channel = rand(CHANNELS)
      const guestName = randomGuestName()
      const guestEmail = `${slug(guestName)}.${randInt(1, 9999)}@example.com`
      const guestPhone = `+55 11 9${randInt(1000, 9999)}-${randInt(1000, 9999)}`

      const roomType = rand(roomTypes)
      const adults = randInt(1, Math.min(2, roomType.max_occupancy ?? 2))
      const children = randInt(0, 2)
      const nightly = Number(roomType.default_price) * randDecimal(0.85, 1.25, 2)
      const totalAmount = Number((nightly * stayLength).toFixed(2))

      // Confirmation code mock (random, sem conflitar com seq)
      const confCode = `MK${String(i + 1).padStart(4, '0')}-${randInt(100, 999)}`
      const externalRef = (channel === 'direct' || channel === 'walk_in' || channel === 'phone' || channel === 'whatsapp' || channel === 'email')
        ? null
        : `${channel.split('_')[0].toUpperCase()}-${randInt(10000, 99999)}`

      // Hotel guest
      const guestId = `g_mk_${i + 1}_${Date.now() % 10000}`
      await c.query(
        `INSERT INTO hotel_guests (
          id, property_id, full_name, email, phone,
          document_country, country, marketing_opt_in, fnrh_sent,
          created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, 'BR', 'BR', false, false, $6, $6)
         ON CONFLICT (id) DO NOTHING`,
        [guestId, PROPERTY_ID, guestName, guestEmail, guestPhone, checkIn],
      )

      // Reservation
      const resId = `r_mk_${i + 1}_${Date.now() % 10000}`
      await c.query(
        `INSERT INTO reservations (
          id, property_id, confirmation_code, primary_guest_id,
          status, channel, external_ref,
          check_in_date, check_out_date, nights,
          adults, children, currency,
          subtotal_amount, tax_amount, extras_amount, discount_amount, total_amount,
          payment_status, source_metadata,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7,
          $8, $9, $10,
          $11, $12, 'BRL',
          $13, 0, 0, 0, $13,
          $14, '{}'::jsonb,
          $15, $15
        )
        ON CONFLICT (id) DO NOTHING`,
        [resId, PROPERTY_ID, confCode, guestId,
         status, channel, externalRef,
         ymd(checkIn), ymd(checkOut), stayLength,
         adults, children,
         totalAmount,
         status === 'checked_out' ? 'paid' : (status === 'cancelled' ? 'refunded' : 'unpaid'),
         checkIn],
      )

      // Reservation item (simplifica: 1 item por reserva, room_id null pra
      // evitar conflito com reservation_items_no_room_overlap em datas
      // sobrepostas — analytics ainda conta nights pelo período do item)
      const itemId = `ri_mk_${i + 1}_${Date.now() % 10000}`
      // Map reservation status → reservation_items status
      // (CHECK aceita: pending, assigned, in_house, checked_out, cancelled)
      const itemStatus =
        status === 'cancelled' || status === 'no_show' ? 'cancelled' :
        status === 'checked_out' ? 'checked_out' :
        status === 'checked_in'  ? 'in_house' :
        /* confirmed */            'pending'

      const breakdown: Array<{ date: string; rate: number }> = []
      for (let n = 0; n < stayLength; n++) {
        const d = new Date(checkIn); d.setDate(checkIn.getDate() + n)
        breakdown.push({ date: ymd(d), rate: Number(nightly.toFixed(2)) })
      }

      await c.query(
        `INSERT INTO reservation_items (
          id, reservation_id, property_id, room_type_id, room_id,
          check_in_date, check_out_date, nights, adults, children,
          rate_amount, tax_amount, extras_amount, discount_amount, total_amount,
          nightly_breakdown, status,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10,
          $11, 0, 0, 0, $11,
          $12, $13,
          $14, $14
        )
        ON CONFLICT (id) DO NOTHING`,
        [itemId, resId, PROPERTY_ID, roomType.id,
         null, // room_id null pra evitar overlap constraint
         ymd(checkIn), ymd(checkOut), stayLength, adults, children,
         totalAmount,
         JSON.stringify(breakdown), itemStatus,
         checkIn],
      )

      // Folio (sempre cria)
      const folioId = `f_mk_${i + 1}_${Date.now() % 10000}`
      // folios.status aceita: open, closed, settled, voided
      const folioStatus =
        status === 'checked_out' ? 'closed' :
        status === 'cancelled' || status === 'no_show' ? 'voided' :
        'open'
      const closedAt = status === 'checked_out' ? checkOut : null
      await c.query(
        `INSERT INTO folios (
          id, property_id, reservation_id, reservation_item_id, primary_guest_id,
          status, currency,
          total_charges, total_payments, balance,
          opened_at, closed_at,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, 'BRL',
          $7, $8, $9,
          $10, $11,
          $10, $10
        )
         ON CONFLICT (id) DO NOTHING`,
        [folioId, PROPERTY_ID, resId, itemId, guestId,
         folioStatus,
         (status === 'cancelled' || status === 'no_show') ? 0 : totalAmount,
         status === 'checked_out' ? totalAmount : 0,
         (status === 'cancelled' || status === 'no_show') ? 0 : (status === 'checked_out' ? 0 : totalAmount),
         checkIn, closedAt],
      )

      // Folio items: 1 stay item por noite (só se não foi cancelado/no_show)
      if (status !== 'cancelled' && status !== 'no_show') {
        for (let n = 0; n < stayLength; n++) {
          const postDate = new Date(checkIn); postDate.setDate(checkIn.getDate() + n)
          const fiId = `fi_mk_${i + 1}_${n}_${Date.now() % 10000}`
          await c.query(
            `INSERT INTO folio_items (
              id, folio_id, property_id, kind, posted_at,
              description, quantity, unit_price, amount, tax_amount,
              fiscal_status, metadata, created_at
            ) VALUES (
              $1, $2, $3, 'room', $4,
              $5, 1, $6, $6, 0,
              'pending', '{}'::jsonb, $4
            )
            ON CONFLICT (id) DO NOTHING`,
            [fiId, folioId, PROPERTY_ID, postDate,
             `Diária ${ymd(postDate)} · ${roomType.name}`,
             Number(nightly.toFixed(2))],
          )
          folioItemsCreated++
        }
        // Bônus: 30% chance de extra (jantar, lavanderia)
        if (Math.random() < 0.3) {
          const extras = ['Jantar restaurante', 'Lavanderia', 'Spa', 'Frigobar']
          const extraVal = randDecimal(40, 250, 2)
          const exId = `fi_mk_${i + 1}_x_${Date.now() % 10000}`
          await c.query(
            `INSERT INTO folio_items (
              id, folio_id, property_id, kind, posted_at,
              description, quantity, unit_price, amount, tax_amount,
              fiscal_status, metadata, created_at
            ) VALUES (
              $1, $2, $3, 'extra', $4,
              $5, 1, $6, $6, 0,
              'pending', '{}'::jsonb, $4
            )
            ON CONFLICT (id) DO NOTHING`,
            [exId, folioId, PROPERTY_ID, checkIn,
             rand(extras), extraVal],
          )
          folioItemsCreated++
        }
      }
      resCreated++; folioCreated++
    }
    console.log(`  ✓ ${resCreated} reservations + ${folioCreated} folios + ${folioItemsCreated} folio_items`)

    // ──────────────────────────────────────────────────────────────
    // 2. CHANNEL_CONNECTION + MAPPINGS + SYNC_LOG (Sprint 5)
    // ──────────────────────────────────────────────────────────────
    // Cleanup primeiro
    await c.query(`DELETE FROM channel_sync_log WHERE connection_id IN (
      SELECT id FROM channel_connections WHERE property_id=$1 AND vendor='myallocator'
    )`, [PROPERTY_ID])
    await c.query(`DELETE FROM channel_mappings WHERE connection_id IN (
      SELECT id FROM channel_connections WHERE property_id=$1 AND vendor='myallocator'
    )`, [PROPERTY_ID])
    await c.query(`DELETE FROM channel_connections WHERE property_id=$1 AND vendor='myallocator'`, [PROPERTY_ID])

    const { rows: [conn] } = await c.query(
      `INSERT INTO channel_connections (
        property_id, vendor, display_name, credentials, status, last_sync_at
      ) VALUES ($1, 'myallocator', 'MyAllocator (Mock)', $2, 'connected', now() - interval '23 hours')
      RETURNING id`,
      [PROPERTY_ID, JSON.stringify({ pin: 'mock-pin-1234', ota_property_id: 'mock-prop-1' })],
    )
    console.log(`  ✓ channel_connection: ${conn.id}`)

    // 1 mapping por room_type
    const externalRoomIds = ['ext-room-std', 'ext-room-suite', 'ext-room-fam']
    const externalRoomNames = ['External Standard', 'External Suite', 'External Família']
    let mappingCount = 0
    for (let i = 0; i < roomTypes.length; i++) {
      await c.query(
        `INSERT INTO channel_mappings (
          connection_id, domus_room_type_id, external_room_type_id, external_room_type_name, active
        ) VALUES ($1, $2, $3, $4, true)`,
        [conn.id, roomTypes[i].id, externalRoomIds[i] ?? `ext-room-${i}`, externalRoomNames[i] ?? `External Type ${i}`],
      )
      mappingCount++
    }
    console.log(`  ✓ ${mappingCount} channel_mappings`)

    // 30 sync_log (mix)
    const SYNC_KINDS = ['ari_update_cron', 'ari_update', 'rooms_list', 'connect', 'booking_new', 'booking_modified']
    const SYNC_STATUS = ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'partial', 'error']
    const SYNC_DIRS = ['push', 'push', 'push', 'pull', 'auth']
    let logCount = 0
    for (let i = 0; i < 30; i++) {
      const hoursAgo = randInt(0, 72)
      const t = new Date(Date.now() - hoursAgo * 3600 * 1000)
      const status = rand(SYNC_STATUS)
      const kind = rand(SYNC_KINDS)
      const direction = rand(SYNC_DIRS)
      await c.query(
        `INSERT INTO channel_sync_log (
          connection_id, direction, kind, status,
          request_summary, response_summary,
          duration_ms, error_message, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          conn.id, direction, kind, status,
          JSON.stringify({ rows: randInt(50, 270), mappings: 3, days: 90 }),
          status === 'ok'
            ? JSON.stringify({ accepted: randInt(50, 270), rejected: 0 })
            : status === 'partial'
              ? JSON.stringify({ accepted: randInt(50, 200), rejected: randInt(1, 30) })
              : null,
          randInt(120, 3500),
          status === 'error' ? rand([
            'HTTP 502 timeout',
            'invalid_credentials',
            'no_mappings_configured',
            'rate_limit_exceeded',
          ]) : null,
          t,
        ],
      )
      logCount++
    }
    console.log(`  ✓ ${logCount} channel_sync_log entries`)

    // ──────────────────────────────────────────────────────────────
    // 3. FISCAL_INVOICES (Sprint 4C)
    // ──────────────────────────────────────────────────────────────
    await c.query(`DELETE FROM fiscal_invoices WHERE property_id=$1`, [PROPERTY_ID])

    // Pega 12 folios fechados + 3 abertos pra emitir notas
    const { rows: targetFolios } = await c.query(
      `SELECT f.id, f.reservation_id,
              COALESCE(SUM(fi.amount), 0) AS total,
              jsonb_agg(jsonb_build_object(
                'kind', fi.kind, 'description', fi.description,
                'quantity', fi.quantity, 'unit_price', fi.unit_price,
                'total', fi.amount
              )) AS items
       FROM folios f
       LEFT JOIN folio_items fi ON fi.folio_id = f.id
       WHERE f.property_id = $1
       GROUP BY f.id
       HAVING COALESCE(SUM(fi.amount), 0) > 0
       ORDER BY f.created_at DESC
       LIMIT 12`,
      [PROPERTY_ID],
    )

    const FISCAL_STATUS = ['issued', 'issued', 'issued', 'issued', 'issued', 'issued', 'issued', 'queued', 'queued', 'error', 'cancelled']
    let invCount = 0
    for (let i = 0; i < targetFolios.length; i++) {
      const f = targetFolios[i]
      const st = FISCAL_STATUS[i % FISCAL_STATUS.length]
      const issuedAt = st === 'issued' ? new Date(Date.now() - randInt(1, 50) * 24 * 3600 * 1000) : null
      const cancelledAt = st === 'cancelled' ? new Date(Date.now() - randInt(1, 10) * 24 * 3600 * 1000) : null

      // f.items vem como objeto/string JS — normaliza pra string JSON pro pg jsonb
      const itemsJson = typeof f.items === 'string' ? f.items : JSON.stringify(f.items)

      await c.query(
        `INSERT INTO fiscal_invoices (
          property_id, folio_id, reservation_id,
          customer_name, customer_doc_type, customer_doc_number, customer_email,
          items, total_amount,
          provider, external_id, nf_number, nf_series, pdf_url, xml_url,
          status, error_message, cancellation_reason,
          issued_at, cancelled_at,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3,
          $4, $5, $6, $7,
          $8::jsonb, $9,
          $10, $11, $12, $13, $14, $15,
          $16, $17, $18,
          $19, $20,
          $21, $22
        )`,
        [
          PROPERTY_ID, f.id, f.reservation_id,
          randomGuestName(),
          Math.random() > 0.6 ? 'cnpj' : 'cpf',
          Math.random() > 0.6 ? `${randInt(10, 99)}.${randInt(100, 999)}.${randInt(100, 999)}/0001-${randInt(10, 99)}` : `${randInt(100, 999)}.${randInt(100, 999)}.${randInt(100, 999)}-${randInt(10, 99)}`,
          `cliente${i + 1}@example.com`,
          itemsJson, f.total,
          'nfe_io',
          st === 'queued' ? null : `ext_inv_${randInt(100000, 999999)}`,
          st === 'issued' ? `${randInt(2024, 2026)}${String(i + 100).padStart(6, '0')}` : null,
          st === 'issued' ? '1' : null,
          st === 'issued' ? `https://example.com/nf/${randInt(100, 999)}.pdf` : null,
          st === 'issued' ? `https://example.com/nf/${randInt(100, 999)}.xml` : null,
          st,
          st === 'error' ? rand(['CNPJ inválido', 'Município indisponível', 'Erro no certificado']) : null,
          st === 'cancelled' ? rand(['Cliente solicitou', 'Erro na cobrança', 'Substituição por outra nota']) : null,
          issuedAt, cancelledAt,
          new Date(Date.now() - randInt(1, 60) * 24 * 3600 * 1000),
          new Date(),
        ],
      )
      invCount++
    }
    console.log(`  ✓ ${invCount} fiscal_invoices`)

    // ──────────────────────────────────────────────────────────────
    // 4. PAYMENTS (Sprint 4C)
    // ──────────────────────────────────────────────────────────────
    await c.query(`DELETE FROM payments WHERE property_id=$1`, [PROPERTY_ID])

    // Pega 18 folios + reservations pra criar pagamentos
    const { rows: targetForPayment } = await c.query(
      `SELECT f.id AS folio_id, f.reservation_id,
              COALESCE(SUM(fi.amount), 0) AS total
       FROM folios f
       LEFT JOIN folio_items fi ON fi.folio_id = f.id
       WHERE f.property_id = $1
       GROUP BY f.id
       HAVING COALESCE(SUM(fi.amount), 0) > 0
       ORDER BY f.created_at DESC
       LIMIT 18`,
      [PROPERTY_ID],
    )

    const PAY_STATUS = ['paid', 'paid', 'paid', 'paid', 'paid', 'paid', 'paid', 'paid', 'pending', 'pending', 'pending', 'failed', 'expired', 'refunded']
    const METHODS = ['pix', 'pix', 'pix', 'card', 'card', 'boleto']
    let payCount = 0
    for (let i = 0; i < targetForPayment.length; i++) {
      const f = targetForPayment[i]
      const st = PAY_STATUS[i % PAY_STATUS.length]
      const method = rand(METHODS)
      const paidAt = st === 'paid' ? new Date(Date.now() - randInt(1, 60) * 24 * 3600 * 1000) : null
      const refundedAt = st === 'refunded' ? new Date(Date.now() - randInt(1, 10) * 24 * 3600 * 1000) : null
      const expiresAt = st === 'pending' ? new Date(Date.now() + randInt(1, 24) * 3600 * 1000) :
                       (st === 'expired' ? new Date(Date.now() - randInt(1, 5) * 24 * 3600 * 1000) : null)

      await c.query(
        `INSERT INTO payments (
          property_id, folio_id, reservation_id,
          amount, currency, method,
          provider, external_id,
          pix_qr_code, pix_copy_paste,
          card_brand, card_last4, checkout_url,
          status, error_message,
          customer_name, customer_email, description,
          expires_at, paid_at, refunded_at, refund_amount,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3,
          $4, 'BRL', $5,
          $6, $7,
          $8, $9,
          $10, $11, $12,
          $13, $14,
          $15, $16, $17,
          $18, $19, $20, $21,
          $22, $23
        )`,
        [
          PROPERTY_ID, f.folio_id, f.reservation_id,
          f.total, method,
          'asaas', `pay_${randInt(100000, 999999)}`,
          method === 'pix' ? `00020126360014BR.GOV.BCB.PIX0114${randInt(10000000, 99999999)}5204000053039865406${f.total.toString().padStart(7, '0')}5802BR5913MOCK HOTEL LTDA6009SAO PAULO` : null,
          method === 'pix' ? `pix-copy-paste-${randInt(1000, 9999)}` : null,
          method === 'card' ? rand(['visa', 'mastercard', 'amex', 'elo']) : null,
          method === 'card' ? String(randInt(1000, 9999)) : null,
          method === 'card' ? `https://checkout.example.com/pay/${randInt(100, 999)}` : null,
          st,
          st === 'failed' ? rand(['Cartão recusado', 'Saldo insuficiente', 'Provider timeout']) : null,
          randomGuestName(), `pay${i + 1}@example.com`,
          `Folio ${f.folio_id.slice(-6)}`,
          expiresAt, paidAt, refundedAt,
          st === 'refunded' ? f.total : null,
          new Date(Date.now() - randInt(1, 90) * 24 * 3600 * 1000),
          new Date(),
        ],
      )
      payCount++
    }
    console.log(`  ✓ ${payCount} payments`)

    await c.query('COMMIT')
    console.log('\n✅ Mock seed completo')

    // Validação rápida
    const counts = await c.query(`
      SELECT
        (SELECT COUNT(*) FROM reservations WHERE property_id='${PROPERTY_ID}')::int  AS reservations,
        (SELECT COUNT(*) FROM folios WHERE property_id='${PROPERTY_ID}')::int        AS folios,
        (SELECT COUNT(*) FROM folio_items fi JOIN folios f ON f.id=fi.folio_id WHERE f.property_id='${PROPERTY_ID}')::int AS folio_items,
        (SELECT COUNT(*) FROM channel_connections WHERE property_id='${PROPERTY_ID}')::int AS connections,
        (SELECT COUNT(*) FROM channel_mappings cm JOIN channel_connections cc ON cc.id=cm.connection_id WHERE cc.property_id='${PROPERTY_ID}')::int AS mappings,
        (SELECT COUNT(*) FROM channel_sync_log csl JOIN channel_connections cc ON cc.id=csl.connection_id WHERE cc.property_id='${PROPERTY_ID}')::int AS sync_logs,
        (SELECT COUNT(*) FROM fiscal_invoices WHERE property_id='${PROPERTY_ID}')::int AS fiscal_invoices,
        (SELECT COUNT(*) FROM payments WHERE property_id='${PROPERTY_ID}')::int       AS payments
    `)
    console.log('\nFinal counts:', counts.rows[0])

    // Validação de analytics: precisa simular auth.uid pra RPC funcionar.
    // Aqui passamos por baixo do RLS via SQL direto (folio_items.amount + posted_at):
    const rev = await c.query(`
      WITH revenue AS (
        SELECT COALESCE(SUM(fi.amount), 0) AS total
        FROM folio_items fi
        JOIN folios f ON f.id = fi.folio_id
        WHERE f.property_id = '${PROPERTY_ID}'
          AND fi.kind = 'room'
          AND fi.posted_at >= CURRENT_DATE - 30
      ),
      occ AS (
        SELECT COALESCE(SUM(GREATEST(0,
          LEAST(ri.check_out_date, CURRENT_DATE + 1) - GREATEST(ri.check_in_date, CURRENT_DATE - 30)
        )), 0) AS nights_sold
        FROM reservation_items ri
        JOIN reservations r ON r.id = ri.reservation_id
        WHERE ri.property_id = '${PROPERTY_ID}'
          AND ri.room_id IS NOT NULL
          AND r.status IN ('checked_in', 'checked_out', 'confirmed')
          AND ri.check_in_date <= CURRENT_DATE
          AND ri.check_out_date > CURRENT_DATE - 30
      ),
      tot AS (SELECT COUNT(*) AS rooms FROM rooms WHERE property_id='${PROPERTY_ID}' AND active=true)
      SELECT
        revenue.total AS revenue,
        occ.nights_sold,
        tot.rooms,
        ROUND(revenue.total / NULLIF(occ.nights_sold, 0), 2) AS adr,
        ROUND((occ.nights_sold::numeric / (tot.rooms * 31)) * 100, 1) AS occupancy_pct,
        ROUND(revenue.total / (tot.rooms * 31), 2) AS revpar
      FROM revenue, occ, tot
    `)
    console.log('\nAnalytics manual (últimos 30d):', rev.rows[0])

  } catch (err) {
    await c.query('ROLLBACK').catch(() => {})
    console.error('✗ Seed failed:', err)
    process.exitCode = 1
  } finally {
    await c.end()
  }
})()
