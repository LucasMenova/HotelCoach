/**
 * POST /api/billing/nfse/issue
 *
 * Fluxo:
 *   1. Aceita { folio_id, customer_* }
 *   2. Chama RPC fiscal_queue_from_folio → cria fiscal_invoices.status='queued'
 *   3. Chama provider.issue() → atualiza com external_id + status
 *   4. Retorna invoice info
 *
 * Quando provider não configurado: cria queue mas retorna 501 com nota.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import { getFiscalProvider, isFiscalConfigured } from '@/lib/integrations/fiscal'

type Body = {
  folio_id?: string
  customer_name?: string
  customer_doc_type?: 'cpf' | 'cnpj'
  customer_doc_number?: string
  customer_email?: string
}

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch {}
  if (!body.folio_id) {
    return NextResponse.json({ ok: false, error: 'missing_folio_id' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  // 1. Queue na tabela fiscal_invoices via RPC
  const { data: queueRes, error: queueErr } = await auth.rpc('fiscal_queue_from_folio', {
    p_folio_id: body.folio_id,
    p_customer_name: body.customer_name ?? null,
    p_customer_doc_type: body.customer_doc_type ?? null,
    p_customer_doc_number: body.customer_doc_number ?? null,
    p_customer_email: body.customer_email ?? null,
  })
  if (queueErr || !queueRes?.ok) {
    return NextResponse.json({ ok: false, error: queueErr?.message || queueRes?.error }, { status: 400 })
  }

  const invoiceId: string = queueRes.invoice_id

  // 2. Se provider não configurado, retorna 501 mas mantém na queue
  if (!isFiscalConfigured()) {
    return NextResponse.json({
      ok: false,
      error: 'provider_not_configured',
      message: 'NFS-e foi enfileirada. Configure FISCAL_PROVIDER + FISCAL_API_KEY pra emitir.',
      invoice_id: invoiceId,
      status: 'queued',
    }, { status: 501 })
  }

  // 3. Chama provider real
  const provider = getFiscalProvider()
  const svc = getServiceClient()

  // Lê invoice + items pra mandar pro provider
  const { data: inv } = await svc
    .from('fiscal_invoices')
    .select('*')
    .eq('id', invoiceId)
    .single()
  if (!inv) {
    return NextResponse.json({ ok: false, error: 'invoice_not_found' }, { status: 500 })
  }

  const result = await provider.issue({
    invoice_id: invoiceId,
    property_id: inv.property_id,
    customer_name: inv.customer_name,
    customer_doc_type: inv.customer_doc_type,
    customer_doc_number: inv.customer_doc_number,
    customer_email: inv.customer_email,
    total_amount: Number(inv.total_amount),
    items: (inv.items as Array<{ description: string; quantity: number; unit_price: number }> | null) ?? [],
  })

  if (!result.ok) {
    await svc.from('fiscal_invoices').update({
      status: 'error',
      error_message: result.error,
      provider: provider.name,
      updated_at: new Date().toISOString(),
    }).eq('id', invoiceId)
    return NextResponse.json({ ok: false, error: result.error, invoice_id: invoiceId }, { status: 502 })
  }

  // 4. Atualiza com external_id
  await svc.from('fiscal_invoices').update({
    provider: provider.name,
    external_id: result.external_id,
    status: result.status,
    nf_number: result.nf_number ?? null,
    pdf_url: result.pdf_url ?? null,
    xml_url: result.xml_url ?? null,
    issued_at: result.status === 'issued' ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }).eq('id', invoiceId)

  return NextResponse.json({
    ok: true,
    invoice_id: invoiceId,
    status: result.status,
    external_id: result.external_id,
    nf_number: result.nf_number,
    pdf_url: result.pdf_url,
    xml_url: result.xml_url,
  })
}
