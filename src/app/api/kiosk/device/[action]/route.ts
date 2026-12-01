/**
 * POST /api/kiosk/device/:action — API do quiosque (token do dispositivo).
 *
 *   bootstrap         hotel, configuração, termos e modo demonstração
 *   heartbeat         status online + purga oportunista de documentos vencidos
 *   lookup            localiza reserva (sobrenome + código, ou QR) e abre atendimento
 *   review            confirma dados FNRH
 *   document          foto do documento (multipart) → bucket privado
 *   signature         assinatura PNG (data URL) → bucket privado
 *   quote             valores a pagar (saldo/caução)
 *   payment           cria cobrança via createCharge (Pix QR / link de cartão)
 *   payment-status    consulta/confirma pagamento (demo: confirmação manual)
 *   room              atribui quarto pronto
 *   checkin-complete  efetiva check-in + emite chave digital
 *   folio             folio para check-out expresso
 *   checkout-complete encerra estadia + revoga chave
 *   finish            desistência / encaminhar à recepção
 *   notify            envia chave ou recibo por WhatsApp/e-mail (sendGuestMessage)
 *
 * Toda chamada valida o token e restringe à propriedade do dispositivo.
 */
import { randomUUID } from 'crypto'
import type { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCharge, refreshPayment, type ChargeMethod } from '@/lib/integrations/payments/server'
import { sendGuestMessage, type MessageChannel } from '@/lib/integrations/messaging/server'
import { issueRoomKey, revokeReservationKeys } from '@/lib/integrations/locks/server'
import {
  authDevice,
  demoPixPayload,
  json,
  MAX_IMAGE_BYTES,
  purgeExpiredDocuments,
  rpcFailure,
  sha256Hex,
  sniffImage,
  str,
  uploadPrivate,
  type KioskDevice,
} from '../../_lib/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Body = Record<string, unknown>
type Ctx = { device: KioskDevice; db: SupabaseClient; body: Body; req: NextRequest }
type RpcResult = { ok?: boolean; error?: string; [k: string]: unknown }

async function rpc(db: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args)
  return { data: (data ?? null) as RpcResult | null, error }
}

const brl = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n)
const fmtDateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo',
  }).format(new Date(iso))

// ─── Ações ──────────────────────────────────────────────────────────────

async function bootstrap({ device, db }: Ctx) {
  const { data, error } = await rpc(db, 'kiosk_bootstrap', { p_device_id: device.id })
  if (error) return rpcFailure(error)
  return json(data)
}

const lastPurge = new Map<string, number>()

async function heartbeat({ device, db, body }: Ctx) {
  const { data, error } = await rpc(db, 'kiosk_heartbeat', {
    p_device_id: device.id,
    p_step: str(body.step, 30) || null,
    p_app_version: str(body.app_version, 30) || null,
  })
  if (error) return rpcFailure(error)
  // Purga oportunista (no máximo a cada 10 min por hotel e por instância).
  const expired = Number(data?.documents_expired ?? 0)
  const last = lastPurge.get(device.property_id) ?? 0
  if (expired > 0 && Date.now() - last > 10 * 60 * 1000) {
    lastPurge.set(device.property_id, Date.now())
    await purgeExpiredDocuments(db, device.property_id, 50).catch(() => 0)
  }
  return json({ ok: true, enabled: data?.enabled ?? true, settings_updated_at: data?.settings_updated_at ?? null })
}

/** QR aceito: link/token de pré-check-in, ou só o código da reserva. */
function parseQr(raw: string): { token?: string; code?: string } {
  const s = raw.trim()
  const link = s.match(/\/checkin\/([A-Za-z0-9_-]{16,})/)
  if (link) return { token: link[1] }
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return { token: s }
  const code = s.match(/[A-Za-z]{2,5}-?[A-Za-z0-9]{4,12}/)
  if (code) return { code: code[0].toUpperCase() }
  return {}
}

async function lookup({ device, db, body }: Ctx) {
  const flow = body.flow === 'checkout' ? 'checkout' : 'checkin'
  let surname = str(body.surname, 80)
  let code = str(body.code, 40)
  let token: string | null = null
  const qr = str(body.qr, 500)
  if (qr) {
    const parsed = parseQr(qr)
    if (parsed.token) token = parsed.token
    else if (parsed.code) {
      code = parsed.code
      if (!surname) return json({ ok: false, error: 'need_surname', code })
    } else return json({ ok: false, error: 'invalid_qr' })
  }
  if (!token && (!surname || !code)) return json({ ok: false, error: 'invalid_input' })
  if (token) surname = ''
  const { data, error } = await rpc(db, 'kiosk_lookup', {
    p_device_id: device.id,
    p_flow: flow,
    p_surname: surname || null,
    p_code: code || null,
    p_precheckin_token: token,
  })
  if (error) return rpcFailure(error)
  return json(data)
}

async function review({ device, db, body }: Ctx) {
  const raw = (body.data ?? {}) as Record<string, unknown>
  const allowed = [
    'full_name', 'document_type', 'document_number', 'document_country', 'date_of_birth', 'nationality', 'gender',
    'email', 'phone', 'address', 'city', 'state', 'country', 'zip_code', 'profession', 'travel_purpose',
    'transport_means', 'origin_city', 'marketing_opt_in',
  ]
  const data: Record<string, unknown> = {}
  for (const k of allowed) {
    const v = raw[k]
    if (typeof v === 'boolean') data[k] = v
    else if (typeof v === 'string' && v.trim()) data[k] = v.trim().slice(0, 160)
  }
  const { data: res, error } = await rpc(db, 'kiosk_session_review', {
    p_device_id: device.id,
    p_session_id: str(body.session_id, 80),
    p_data: data,
  })
  if (error) return rpcFailure(error)
  return json(res)
}

async function documentUpload(req: NextRequest, device: KioskDevice, db: SupabaseClient) {
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return json({ ok: false, error: 'invalid_upload' }, 400)
  }
  const sessionId = str(form.get('session_id'), 80)
  const kind = form.get('kind') === 'document_back' ? 'document_back' : 'document_front'
  const file = form.get('file')
  if (!sessionId || !(file instanceof Blob)) return json({ ok: false, error: 'invalid_upload' }, 400)
  if (file.size > MAX_IMAGE_BYTES) return json({ ok: false, error: 'file_too_large' }, 413)
  const bytes = Buffer.from(await file.arrayBuffer())
  const mime = sniffImage(bytes)
  if (!mime) return json({ ok: false, error: 'invalid_image' }, 415)

  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
  const path = `${device.property_id}/${sessionId}/${kind}-${randomUUID()}.${ext}`
  const upErr = await uploadPrivate(db, path, bytes, mime)
  if (upErr) return json({ ok: false, error: 'storage_error' }, 502)

  const { data, error } = await rpc(db, 'kiosk_document_add', {
    p_device_id: device.id,
    p_session_id: sessionId,
    p_kind: kind,
    p_path: path,
    p_mime: mime,
    p_size: bytes.length,
    p_sha256: sha256Hex(bytes),
  })
  if (error || !data?.ok) {
    await db.storage.from('kiosk-documents').remove([path]).catch(() => undefined)
    return error ? rpcFailure(error) : json(data)
  }
  return json(data)
}

async function signature({ device, db, body }: Ctx) {
  const sessionId = str(body.session_id, 80)
  const dataUrl = typeof body.data_url === 'string' ? body.data_url : ''
  const m = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/)
  if (!sessionId || !m) return json({ ok: false, error: 'invalid_signature' }, 400)
  const bytes = Buffer.from(m[1], 'base64')
  if (bytes.length < 400 || bytes.length > 2 * 1024 * 1024 || sniffImage(bytes) !== 'image/png') {
    return json({ ok: false, error: 'invalid_signature' }, 400)
  }
  if (body.accept_terms !== true) return json({ ok: false, error: 'terms_required' }, 400)

  const path = `${device.property_id}/${sessionId}/signature-${randomUUID()}.png`
  const upErr = await uploadPrivate(db, path, bytes, 'image/png')
  if (upErr) return json({ ok: false, error: 'storage_error' }, 502)

  const { data, error } = await rpc(db, 'kiosk_session_sign', {
    p_device_id: device.id,
    p_session_id: sessionId,
    p_path: path,
    p_size: bytes.length,
    p_sha256: sha256Hex(bytes),
    p_terms_version: str(body.terms_version, 40),
    p_marketing_opt_in: typeof body.marketing_opt_in === 'boolean' ? body.marketing_opt_in : null,
  })
  if (error || !data?.ok) {
    await db.storage.from('kiosk-documents').remove([path]).catch(() => undefined)
    return error ? rpcFailure(error) : json(data)
  }
  return json(data)
}

type Quote = {
  ok: boolean
  error?: string
  flow: 'checkin' | 'checkout'
  balance_due: number
  deposit_due: number
  deposit_required: boolean
  payment_required: boolean
  breakdown: Record<string, unknown>
  reservation: { id: string; confirmation_code: string; nights: number }
  payer: { name?: string | null; email?: string | null; phone?: string | null; cpf?: string | null }
  amount_paid: number
  deposit_status: string
}

async function getQuote(db: SupabaseClient, deviceId: string, sessionId: string) {
  const { data, error } = await db.rpc('kiosk_payment_quote', { p_device_id: deviceId, p_session_id: sessionId })
  return { quote: data as Quote | null, error }
}

async function quote({ device, db, body }: Ctx) {
  const { quote: q, error } = await getQuote(db, device.id, str(body.session_id, 80))
  if (error) return rpcFailure(error)
  if (!q?.ok) return json(q)
  // Dados do pagador ficam no servidor.
  return json({
    ok: true,
    flow: q.flow,
    balance_due: Number(q.balance_due),
    deposit_due: Number(q.deposit_due),
    deposit_required: q.deposit_required,
    payment_required: q.payment_required,
    breakdown: q.breakdown,
    amount_paid: Number(q.amount_paid),
    deposit_status: q.deposit_status,
  })
}

async function payment({ device, db, body }: Ctx) {
  const sessionId = str(body.session_id, 80)
  const kind = body.kind === 'deposit' ? 'deposit' : 'balance'
  const method: ChargeMethod = body.method === 'card' ? 'card' : 'pix'
  const { quote: q, error } = await getQuote(db, device.id, sessionId)
  if (error) return rpcFailure(error)
  if (!q?.ok) return json(q)

  const amount = Number(kind === 'deposit' ? q.deposit_due : q.balance_due)
  if (!(amount > 0)) return json({ ok: true, settled: true, kind, amount: 0 })

  const code = q.reservation.confirmation_code
  const description =
    kind === 'deposit' ? `Caução · ${code}` : q.flow === 'checkout' ? `Check-out · ${code}` : `Hospedagem · ${code}`
  // O quiosque lança o próprio pagamento no folio quando confirmado; por isso
  // não passa folioId (evita lançamento duplo pelo webhook de pagamentos).
  const charge = await createCharge(device.property_id, {
    amount,
    method,
    description,
    customer: {
      name: q.payer.name ?? undefined,
      email: q.payer.email ?? undefined,
      phone: q.payer.phone ?? undefined,
      cpf: q.payer.cpf ?? undefined,
    },
    reference: { type: q.flow === 'checkout' ? 'checkout' : kind === 'deposit' ? 'deposit' : 'booking', id: q.reservation.id },
    expiresInMinutes: 15,
    authorizeOnly: kind === 'deposit' && method === 'card',
  })

  let reference: string
  let simulated: boolean
  let pix: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string } | undefined
  let checkoutUrl: string | undefined
  let immediate = false

  if (charge.ok) {
    reference = charge.paymentId
    simulated = charge.simulated
    pix = charge.pix
    checkoutUrl = charge.checkoutUrl
    immediate = charge.status === 'paid' || charge.status === 'authorized'
  } else if (charge.code === 'not_configured') {
    // Sem gateway: cobrança de demonstração (BR Code não pagável).
    simulated = true
    reference = `demo-${randomUUID()}`
    const { data: p } = await db.from('properties').select('name, location').eq('id', device.property_id).maybeSingle()
    if (method === 'pix') {
      pix = {
        copyPaste: demoPixPayload(amount, reference, (p?.name as string) ?? 'Mobius Hotel', String(p?.location ?? 'Sao Paulo').split(',')[0]),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      }
    } else {
      // Sem link real: o QR carrega só um identificador de demonstração.
      checkoutUrl = `MOBIUS-DEMO-CARTAO:${reference}`
    }
  } else {
    return json({ ok: false, error: 'provider_error', message: charge.error })
  }

  const reg = await rpc(db, 'kiosk_payment_register', {
    p_device_id: device.id,
    p_session_id: sessionId,
    p_kind: kind,
    p_amount: amount,
    p_method: method,
    p_reference: reference,
    p_simulated: simulated,
  })
  if (reg.error) return rpcFailure(reg.error)
  if (!reg.data?.ok) return json(reg.data)

  if (immediate) {
    await rpc(db, 'kiosk_payment_confirm', {
      p_device_id: device.id, p_session_id: sessionId, p_kind: kind, p_amount: amount,
      p_method: method, p_reference: reference, p_simulated: simulated,
    })
  }

  return json({
    ok: true,
    kind,
    method,
    amount,
    reference,
    simulated,
    status: immediate ? 'confirmed' : 'pending',
    pix: pix ? { copyPaste: pix.copyPaste, qrCodeBase64: pix.qrCodeBase64 ?? null, expiresAt: pix.expiresAt ?? null } : null,
    checkoutUrl: checkoutUrl ?? null,
  })
}

type PaymentEntry = { kind: string; amount: number; method: string; reference: string; simulated: boolean; status: string }

const lastRefresh = new Map<string, number>()

async function paymentStatus({ device, db, body }: Ctx) {
  const sessionId = str(body.session_id, 80)
  const reference = str(body.reference, 120)
  const { data: s } = await db
    .from('kiosk_sessions')
    .select('payments, device_id, property_id')
    .eq('id', sessionId)
    .maybeSingle()
  if (!s || s.device_id !== device.id || s.property_id !== device.property_id) {
    return json({ ok: false, error: 'session_not_found' }, 404)
  }
  const entry = ((s.payments ?? []) as PaymentEntry[]).find((p) => p.reference === reference)
  if (!entry) return json({ ok: false, error: 'payment_not_found' }, 404)
  if (entry.status === 'confirmed') return json({ ok: true, status: 'confirmed' })

  let confirm = false
  if (entry.simulated) {
    if (body.simulate !== true) return json({ ok: true, status: 'pending', simulated: true })
    // Cobrança simulada criada pelo módulo de pagamentos (linha em `payments`):
    // confirma lá também, para o pagamento não ficar pendente em /manager/payments
    // e o lançamento no folio seguir a convenção da migration 109. Só para
    // linhas marcadas como simulated — o quiosque nunca marca cobrança real.
    const { data: pay } = await db
      .from('payments')
      .select('id, status, simulated, authorize_only, method')
      .eq('id', reference)
      .eq('property_id', device.property_id)
      .maybeSingle()
    if (pay?.simulated === true && (pay.status === 'pending' || pay.status === 'authorized')) {
      const to = pay.authorize_only && pay.status === 'pending' ? 'authorized' : 'paid'
      const isCard = pay.method === 'card' || pay.method === 'auto'
      await db
        .rpc('payment_apply', {
          p_payment_id: reference,
          p_patch: {
            status: to,
            card_brand: isCard ? 'visa' : undefined,
            card_last4: isCard ? '0000' : undefined,
            provider_data: { paid_method: pay.method === 'auto' ? 'pix' : pay.method, source: 'kiosk' },
          },
          p_event: { type: to === 'authorized' ? 'simulated_authorized' : 'simulated_paid', source: 'simulation' },
        })
        .then(
          () => undefined,
          () => undefined,
        )
    }
    confirm = true
  } else {
    // Webhook pode atrasar: relê no provedor a cada ~8 s enquanto o hóspede espera.
    const last = lastRefresh.get(reference) ?? 0
    if (Date.now() - last > 8000) {
      lastRefresh.set(reference, Date.now())
      await refreshPayment(reference).catch(() => null)
    }
    const { data: pay } = await db
      .from('payments')
      .select('status')
      .eq('id', reference)
      .eq('property_id', device.property_id)
      .maybeSingle()
    const st = String(pay?.status ?? 'pending')
    if (st === 'paid' || st === 'authorized') confirm = true
    else if (['failed', 'expired', 'refunded', 'cancelled'].includes(st)) return json({ ok: true, status: 'failed', detail: st })
    else return json({ ok: true, status: 'pending' })
  }

  if (confirm) {
    const { data, error } = await rpc(db, 'kiosk_payment_confirm', {
      p_device_id: device.id,
      p_session_id: sessionId,
      p_kind: entry.kind,
      p_amount: entry.amount,
      p_method: entry.method,
      p_reference: reference,
      p_simulated: entry.simulated,
    })
    if (error) return rpcFailure(error)
    if (!data?.ok) return json(data)
    return json({ ok: true, status: 'confirmed', balance_due: data.balance_due, deposit_status: data.deposit_status })
  }
  return json({ ok: true, status: 'pending' })
}

async function room({ device, db, body }: Ctx) {
  const { data, error } = await rpc(db, 'kiosk_room_assign', { p_device_id: device.id, p_session_id: str(body.session_id, 80) })
  if (error) return rpcFailure(error)
  return json(data)
}

type CheckinDone = {
  ok: boolean
  error?: string
  reservation_id: string
  confirmation_code: string
  room: { id: string; number: string; floor: string | null; room_type: string | null }
  key_delivery: 'digital' | 'desk' | 'keybox'
  pickup_instructions: string | null
  valid_from: string
  valid_until: string
  check_out_date: string
  checkout_until: string
  guest: { first_name: string; email: string | null; phone: string | null }
}

async function checkinComplete({ device, db, body }: Ctx) {
  const sessionId = str(body.session_id, 80)
  const { data, error } = await db.rpc('kiosk_checkin_complete', { p_device_id: device.id, p_session_id: sessionId })
  if (error) return rpcFailure(error)
  const done = data as CheckinDone
  if (!done?.ok) return json(done)

  let key: Record<string, unknown> | null = null
  if (done.key_delivery === 'digital') {
    const issued = await issueRoomKey(device.property_id, {
      reservationId: done.reservation_id,
      roomId: done.room.id,
      sessionId,
      validFrom: new Date(done.valid_from),
      validUntil: new Date(done.valid_until),
      label: `Hóspede · ${done.confirmation_code}`,
      issuedVia: 'kiosk',
    })
    key = issued.ok
      ? {
          ok: true, code: issued.code, valid_until: issued.validUntil, simulated: issued.simulated,
          method: issued.method, note: issued.note ?? null, lock_alias: issued.lockAlias,
        }
      : { ok: false, error: issued.code }
  }

  return json({
    ok: true,
    room: done.room,
    key,
    key_delivery: done.key_delivery,
    pickup_instructions: done.pickup_instructions,
    valid_until: done.valid_until,
    check_out_date: done.check_out_date,
    checkout_until: done.checkout_until,
    guest: { first_name: done.guest.first_name, has_email: !!done.guest.email, has_phone: !!done.guest.phone },
  })
}

async function folio({ device, db, body }: Ctx) {
  const { data, error } = await rpc(db, 'kiosk_checkout_folio', { p_device_id: device.id, p_session_id: str(body.session_id, 80) })
  if (error) return rpcFailure(error)
  return json(data)
}

async function checkoutComplete({ device, db, body }: Ctx) {
  const { data, error } = await rpc(db, 'kiosk_checkout_complete', {
    p_device_id: device.id,
    p_session_id: str(body.session_id, 80),
  })
  if (error) return rpcFailure(error)
  if (!data?.ok) return json(data)
  const keys = await revokeReservationKeys(device.property_id, String(data.reservation_id)).catch(() => null)
  return json({ ok: true, guest: data.guest, deposit_pending: data.deposit_pending, keys })
}

async function finish({ device, db, body }: Ctx) {
  const result = body.result === 'handed_off' ? 'handed_off' : body.result === 'failed' ? 'failed' : 'abandoned'
  const { data, error } = await rpc(db, 'kiosk_session_finish', {
    p_device_id: device.id,
    p_session_id: str(body.session_id, 80),
    p_result: result,
    p_reason: str(body.reason, 60) || null,
  })
  if (error) return rpcFailure(error)
  return json(data)
}

type Contact = {
  ok: boolean
  flow: 'checkin' | 'checkout'
  property_name: string
  reservation_id: string
  confirmation_code: string
  guest_id: string | null
  first_name: string
  full_name: string | null
  email: string | null
  phone: string | null
  room_number: string | null
  code: string | null
  code_valid_until: string | null
  code_simulated: boolean | null
  folio: { charges: number; payments: number; balance: number } | null
}

async function notify({ device, db, body }: Ctx) {
  const sessionId = str(body.session_id, 80)
  const type = body.type === 'receipt' ? 'receipt' : 'key'
  const channel: Exclude<MessageChannel, 'auto' | 'sms'> = body.channel === 'email' ? 'email' : 'whatsapp'
  const { data, error } = await db.rpc('kiosk_session_contact', { p_device_id: device.id, p_session_id: sessionId })
  if (error) return rpcFailure(error)
  const c = data as Contact
  if (!c?.ok) return json(c)
  if (channel === 'email' && !c.email) return json({ ok: false, error: 'no_contact' })
  if (channel === 'whatsapp' && !c.phone) return json({ ok: false, error: 'no_contact' })

  let subject: string
  let text: string
  if (type === 'key') {
    if (!c.code || !c.code_valid_until) return json({ ok: false, error: 'no_key' })
    subject = `Sua chave · quarto ${c.room_number ?? ''} · ${c.property_name}`
    text =
      `Olá, ${c.first_name}. Seu quarto ${c.room_number ?? ''} no ${c.property_name} está pronto.\n` +
      `Senha da porta: ${c.code} e depois a tecla de destravar.\n` +
      `Válida até ${fmtDateTime(c.code_valid_until)}.` +
      (c.code_simulated ? '\n(Código de demonstração.)' : '')
  } else {
    const f = c.folio
    subject = `Check-out concluído · ${c.property_name}`
    text =
      `Olá, ${c.first_name}. Check-out concluído no ${c.property_name} · reserva ${c.confirmation_code}.\n` +
      (f ? `Total da estadia ${brl(Number(f.charges))} · pago ${brl(Number(f.payments))}.\n` : '') +
      'Obrigado pela estadia.'
  }

  const res = await sendGuestMessage(device.property_id, {
    channel,
    to: { phone: c.phone ?? undefined, email: c.email ?? undefined, name: c.full_name ?? undefined },
    subject,
    body: text,
    reservationId: c.reservation_id,
    guestId: c.guest_id ?? undefined,
  })
  const simulated = res.ok ? res.simulated : res.code === 'not_configured'
  const delivered = res.ok || simulated
  await db.rpc('kiosk_session_note', {
    p_device_id: device.id,
    p_session_id: sessionId,
    p_step: type,
    p_note: `${delivered ? 'sent' : 'failed'}:${channel}${simulated ? ':demo' : ''}`,
  })
  if (!delivered) return json({ ok: false, error: 'send_failed', message: res.ok ? undefined : res.error })
  return json({ ok: true, channel, simulated })
}

const HANDLERS: Record<string, (ctx: Ctx) => Promise<Response>> = {
  bootstrap,
  heartbeat,
  lookup,
  review,
  signature,
  quote,
  payment,
  'payment-status': paymentStatus,
  room,
  'checkin-complete': checkinComplete,
  folio,
  'checkout-complete': checkoutComplete,
  finish,
  notify,
}

export async function POST(req: NextRequest, { params }: { params: { action: string } }) {
  const action = params.action

  if (action === 'document') {
    const slug = req.nextUrl.searchParams.get('slug')
    const auth = await authDevice(req, slug)
    if ('response' in auth) return auth.response
    return documentUpload(req, auth.device, auth.db)
  }

  const handler = HANDLERS[action]
  if (!handler) return json({ ok: false, error: 'not_found' }, 404)

  let body: Body = {}
  try {
    body = (await req.json()) as Body
  } catch {
    /* corpo vazio */
  }
  const auth = await authDevice(req, str(body.slug, 80) || null)
  if ('response' in auth) return auth.response
  try {
    return await handler({ device: auth.device, db: auth.db, body, req })
  } catch {
    return json({ ok: false, error: 'server_error' }, 500)
  }
}
