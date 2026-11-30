/**
 * Handlers compartilhados pelas rotas /api/fiscal/* e /api/billing/nfse/*.
 * Toda checagem de permissão acontece nas RPCs chamadas com a sessão do
 * usuário; o envio ao emissor usa o service role (service.server.ts).
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { getUserSupabase, rpcErrorResponse, unauthenticated } from './auth.server'
import { cancelInvoice, getInvoiceDocument, issueInvoice, syncInvoice } from './service.server'

type Json = Record<string, unknown>

function customerFrom(body: Json): Json {
  const c = (body.customer && typeof body.customer === 'object' ? body.customer : {}) as Json
  const pick = (k: string, legacy: string) => (typeof c[k] === 'string' ? c[k] : typeof body[legacy] === 'string' ? body[legacy] : undefined)
  const out: Json = {
    name: pick('name', 'customer_name'),
    doc_type: pick('doc_type', 'customer_doc_type'),
    doc_number: pick('doc_number', 'customer_doc_number'),
    email: pick('email', 'customer_email'),
    phone: typeof c.phone === 'string' ? c.phone : undefined,
    notes: typeof c.notes === 'string' ? c.notes : undefined,
  }
  if (typeof c.iss_retained === 'boolean') out.iss_retained = c.iss_retained
  if (c.address && typeof c.address === 'object') out.address = c.address
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== ''))
}

export async function handleIssue(docType: 'nfse' | 'nfce', body: Json) {
  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()

  let invoiceId: string | null = null
  if (typeof body.invoice_id === 'string' && body.invoice_id) {
    const { data, error } = await client.rpc('fiscal_invoice_authorize_send', { p_invoice_id: body.invoice_id })
    if (error) return rpcErrorResponse(error)
    if (!data?.ok) return NextResponse.json({ ok: false, ...data }, { status: 409 })
    invoiceId = body.invoice_id
  } else if (docType === 'nfse') {
    if (typeof body.folio_id !== 'string' || !body.folio_id) {
      return NextResponse.json({ ok: false, error: 'missing_folio_id', message: 'Informe o folio.' }, { status: 400 })
    }
    const { data, error } = await client.rpc('fiscal_invoice_prepare_from_folio', {
      p_folio_id: body.folio_id,
      p_customer: customerFrom(body),
      p_require_closed: true,
    })
    if (error) return rpcErrorResponse(error)
    if (!data?.ok) return NextResponse.json({ ok: false, ...data }, { status: data?.error === 'invoice_already_exists' ? 409 : 400 })
    invoiceId = data.invoice_id as string
  } else {
    if (typeof body.order_id !== 'string' || !body.order_id) {
      return NextResponse.json({ ok: false, error: 'missing_order_id', message: 'Informe a comanda.' }, { status: 400 })
    }
    const { data, error } = await client.rpc('fiscal_invoice_prepare_from_fb_order', {
      p_order_id: body.order_id,
      p_customer: customerFrom(body),
    })
    if (error) return rpcErrorResponse(error)
    if (!data?.ok) return NextResponse.json({ ok: false, ...data }, { status: data?.error === 'invoice_already_exists' ? 409 : 400 })
    invoiceId = data.invoice_id as string
  }

  try {
    const out = await issueInvoice(invoiceId!)
    return NextResponse.json({
      ok: out.ok,
      invoice_id: invoiceId,
      status: out.status,
      provider_status: out.providerStatus,
      simulated: out.simulated,
      nf_number: out.nfNumber ?? null,
      message: out.message ?? null,
    })
  } catch (err) {
    console.error('[fiscal] issue failed', err)
    return NextResponse.json(
      { ok: false, invoice_id: invoiceId, error: 'send_failed', message: 'Nota preparada, mas o envio falhou. Reenvie em um momento.' },
      { status: 502 },
    )
  }
}

export async function handleGet(invoiceId: string, sync: boolean) {
  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()
  const first = await client.rpc('fiscal_invoice_detail', { p_invoice_id: invoiceId })
  if (first.error) return rpcErrorResponse(first.error)
  if (!first.data?.ok) return NextResponse.json(first.data ?? { ok: false }, { status: 404 })

  const display = first.data.invoice?.display_status as string | undefined
  let message: string | undefined
  if (sync && (display === 'processing' || display === 'cancel_processing')) {
    try {
      const out = await syncInvoice(invoiceId)
      message = out.message
      const again = await client.rpc('fiscal_invoice_detail', { p_invoice_id: invoiceId })
      if (!again.error && again.data?.ok) return NextResponse.json({ ...again.data, message: message ?? null })
    } catch (err) {
      console.error('[fiscal] sync failed', err)
      message = 'Não foi possível consultar o emissor agora.'
    }
  }
  return NextResponse.json({ ...first.data, message: message ?? null })
}

export async function handleCancel(invoiceId: string, body: Json) {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (reason.length < 15 || reason.length > 255) {
    return NextResponse.json({ ok: false, error: 'invalid_reason', message: 'Motivo entre 15 e 255 caracteres.' }, { status: 400 })
  }
  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()
  const { data, error } = await client.rpc('fiscal_invoice_request_cancel', { p_invoice_id: invoiceId, p_reason: reason })
  if (error) return rpcErrorResponse(error)
  if (!data?.ok) return NextResponse.json({ ok: false, ...data }, { status: 409 })
  try {
    const out = await cancelInvoice(invoiceId, reason)
    return NextResponse.json({
      ok: out.ok,
      invoice_id: invoiceId,
      status: out.status,
      provider_status: out.providerStatus,
      simulated: out.simulated,
      message: out.message ?? null,
    })
  } catch (err) {
    console.error('[fiscal] cancel failed', err)
    return NextResponse.json({ ok: false, error: 'cancel_failed', message: 'Não foi possível cancelar agora. Tente de novo em um momento.' }, { status: 502 })
  }
}

export async function handleDocument(invoiceId: string, kind: 'pdf' | 'xml', download: boolean) {
  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()
  const detail = await client.rpc('fiscal_invoice_detail', { p_invoice_id: invoiceId })
  if (detail.error) return rpcErrorResponse(detail.error)
  if (!detail.data?.ok) return NextResponse.json({ ok: false, error: 'invoice_not_found' }, { status: 404 })

  const doc = await getInvoiceDocument(invoiceId, kind)
  if (!doc.ok) return NextResponse.json({ ok: false, error: 'document_unavailable', message: doc.error }, { status: 409 })
  if (doc.kind === 'redirect') return NextResponse.redirect(doc.url, { status: 302 })

  const headers: Record<string, string> = {
    'Content-Type': doc.contentType,
    'Cache-Control': 'private, no-store',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${doc.filename}"`,
    'X-Content-Type-Options': 'nosniff',
  }
  if (doc.contentType.startsWith('text/html')) {
    headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
  }
  return new NextResponse(doc.body, { status: 200, headers })
}
