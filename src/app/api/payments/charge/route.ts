/**
 * POST /api/payments/charge — cria cobrança do hotel (usuário autenticado).
 *
 * Contrato legado preservado: { folio_id, amount?, method?, customer_name?,
 * customer_email?, description? } → { ok, payment_id, amount, status,
 * pix_qr_code, pix_copy_paste, checkout_url, expires_at }.
 *
 * Campos novos (opcionais): property_id, reservation_id (cobrança sem folio),
 * customer_cpf | customer_document, customer_phone, authorize_only (caução),
 * reference_type/reference_id, expires_in_minutes, success_url.
 * Resposta nova: simulated, pix_qr_base64, boleto_url, boleto_line, payment.
 *
 * Fluxo: payment_charge_context (acesso + hóspede + saldo) → createCharge
 * por propriedade (provedor do hotel ou modo demonstração).
 */
import { NextResponse } from 'next/server'
import { createChargeFor, getPaymentSnapshot, type ChargeInput } from '@/lib/integrations/payments/server'
import { readJson, requireUser } from '../_lib/session'

export const dynamic = 'force-dynamic'

type Body = {
  folio_id: string
  property_id: string
  reservation_id: string
  amount: number
  method: 'pix' | 'card' | 'boleto' | 'auto'
  customer_name: string
  customer_email: string
  customer_cpf: string
  customer_document: string
  customer_phone: string
  description: string
  authorize_only: boolean
  reference_type: ChargeInput['reference']['type']
  reference_id: string
  expires_in_minutes: number
  success_url: string
}

type Context = {
  ok: boolean
  error?: string
  actor_id: string | null
  folio_id: string | null
  balance: number
  reservation_id: string | null
  confirmation_code: string | null
  guest: { name?: string | null; email?: string | null; document?: string | null; phone?: string | null }
}

const REF_TYPES: ChargeInput['reference']['type'][] = ['folio', 'booking', 'upsell', 'checkout', 'deposit']
const METHODS = ['pix', 'card', 'boleto', 'auto'] as const

export async function POST(request: Request) {
  const body = await readJson<Body>(request)
  if (!body.folio_id && !body.property_id) {
    return NextResponse.json({ ok: false, error: 'missing_folio_id' }, { status: 400 })
  }

  const session = await requireUser()
  if ('response' in session) return session.response
  const { auth } = session

  // Hotel: do folio (RLS limita aos hotéis do usuário) ou explícito.
  let propertyId = body.property_id ?? null
  if (body.folio_id) {
    const { data: folio } = await auth.from('folios').select('id, property_id').eq('id', body.folio_id).maybeSingle()
    if (!folio) return NextResponse.json({ ok: false, error: 'folio_not_found' }, { status: 404 })
    if (propertyId && propertyId !== folio.property_id) {
      return NextResponse.json({ ok: false, error: 'folio_not_found' }, { status: 404 })
    }
    propertyId = folio.property_id as string
  }
  if (!propertyId) return NextResponse.json({ ok: false, error: 'missing_property_id' }, { status: 400 })

  const { data: ctxData, error: ctxErr } = await auth.rpc('payment_charge_context', {
    p_property_id: propertyId,
    p_folio_id: body.folio_id ?? null,
    p_reservation_id: body.reservation_id ?? null,
  })
  const ctx = ctxData as Context | null
  if (ctxErr || !ctx?.ok) {
    const code = ctx?.error ?? 'forbidden'
    return NextResponse.json({ ok: false, error: code }, { status: code === 'forbidden' ? 403 : 404 })
  }

  const method = body.method && METHODS.includes(body.method) ? body.method : 'auto'
  const amount = body.amount != null ? Number(body.amount) : Number(ctx.balance) > 0 ? Number(ctx.balance) : NaN
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ ok: false, error: 'invalid_amount', message: 'Informe o valor da cobrança.' }, { status: 400 })
  }

  const authorizeOnly = body.authorize_only === true
  const refType: ChargeInput['reference']['type'] =
    body.reference_type && REF_TYPES.includes(body.reference_type)
      ? body.reference_type
      : authorizeOnly
        ? 'deposit'
        : ctx.folio_id
          ? 'folio'
          : 'booking'
  const refId = body.reference_id || (refType === 'folio' ? ctx.folio_id : ctx.reservation_id) || ctx.folio_id || ctx.reservation_id
  if (!refId) return NextResponse.json({ ok: false, error: 'missing_reference' }, { status: 400 })

  const result = await createChargeFor(
    propertyId,
    {
      amount,
      method,
      description:
        body.description?.trim() ||
        `${authorizeOnly ? 'Caução' : 'Cobrança'} ${ctx.confirmation_code ?? ctx.folio_id ?? ''}`.trim(),
      customer: {
        name: body.customer_name ?? ctx.guest?.name ?? undefined,
        email: body.customer_email ?? ctx.guest?.email ?? undefined,
        cpf: body.customer_cpf ?? body.customer_document ?? ctx.guest?.document ?? undefined,
        phone: body.customer_phone ?? ctx.guest?.phone ?? undefined,
      },
      reference: { type: refType, id: refId },
      folioId: ctx.folio_id ?? undefined,
      expiresInMinutes: body.expires_in_minutes ? Number(body.expires_in_minutes) : undefined,
      successUrl: body.success_url,
      authorizeOnly,
    },
    { actorProfileId: ctx.actor_id, reservationId: ctx.reservation_id },
  )

  if (!result.ok) {
    const status = result.code === 'invalid' ? 400 : result.code === 'not_configured' ? 501 : 502
    return NextResponse.json({ ok: false, error: result.error, code: result.code }, { status })
  }

  const payment = await getPaymentSnapshot(result.paymentId)
  return NextResponse.json({
    ok: true,
    payment_id: result.paymentId,
    amount: payment?.amount ?? amount,
    status: result.status,
    simulated: result.simulated,
    pix_qr_code: result.pix?.qrCodeBase64 ?? null,
    pix_qr_base64: result.pix?.qrCodeBase64 ?? null,
    pix_copy_paste: result.pix?.copyPaste ?? null,
    checkout_url: result.checkoutUrl ?? null,
    boleto_url: result.boletoUrl ?? null,
    boleto_line: payment?.boletoLine ?? null,
    expires_at: payment?.expiresAt ?? result.pix?.expiresAt ?? null,
    payment,
  })
}
