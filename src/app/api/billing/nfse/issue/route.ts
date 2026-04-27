/**
 * POST /api/billing/nfse/issue
 *
 * STUB — Sprint 4C (Faturamento fiscal). Provedor ainda não definido.
 *
 * Quando ligado:
 *   - Receberá { folio_id, customer_cpf_cnpj, items[], total } e enfileirará
 *     a emissão via NFE.io / Plug Notas / Focus NFe (qualquer um substitui).
 *   - O webhook do provedor cairá em /api/billing/nfse/webhook e atualizará
 *     a tabela fiscal_invoices com nf_number, pdf_url, xml_url, status.
 *
 * Retorno atual: 501 Not Implemented com shape esperado pela UI, pra que
 * o front possa ser construído sem aguardar a integração fiscal.
 */
import { NextRequest, NextResponse } from 'next/server'

type IssueBody = {
  folio_id?: string
  customer_cpf_cnpj?: string
  customer_name?: string
  items?: Array<{ description: string; quantity: number; unit_price: number; total: number }>
  total?: number
  property_id?: string
}

export async function POST(request: NextRequest) {
  let body: IssueBody = {}
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 })
  }

  if (!body.folio_id || !body.property_id || !body.total) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['folio_id', 'property_id', 'total'] },
      { status: 400 },
    )
  }

  // Sem provedor configurado — devolvemos 501 com shape compatível.
  return NextResponse.json(
    {
      ok: false,
      error: 'provider_not_configured',
      message: 'Configure NFSE_PROVIDER em .env (nfeio | plugnotas | focusnfe) pra emitir.',
      // Shape de sucesso (pra contrato com UI):
      _expected_success_shape: {
        ok: true,
        invoice: {
          id: 'inv_xxx',
          nf_number: null,
          status: 'queued',
          pdf_url: null,
          xml_url: null,
          issued_at: null,
        },
      },
    },
    { status: 501 },
  )
}
