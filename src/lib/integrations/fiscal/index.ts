/**
 * Fiscal Provider Adapter
 * ========================
 *
 * Abstração sobre provedores de NFS-e brasileiros. Implementação atual:
 * stubs que retornam status="not_configured". Ligar quando Lucas decidir
 * provedor (NFE.io / Plug Notas / Focus NFe).
 *
 * Cada provedor implementa a interface `FiscalProvider`. O `getProvider()`
 * lê env `FISCAL_PROVIDER` e devolve instância correta.
 *
 * Como adicionar provedor real:
 *   1. Copiar o template `nfeIoStub` em arquivo próprio
 *   2. Substituir as 3 funções (issue, getStatus, cancel) por chamadas reais
 *   3. Documentar credenciais necessárias em docs/integrations/fiscal.md
 *
 * O adapter NÃO escreve no banco — quem chama (endpoint /api/billing/nfse/*)
 * faz as transições de status em fiscal_invoices.
 */

export type FiscalIssueRequest = {
  invoice_id: string  // Mobius Hotel fiscal_invoices.id
  property_id: string
  customer_name?: string
  customer_doc_type?: 'cpf' | 'cnpj'
  customer_doc_number?: string
  customer_email?: string
  total_amount: number
  items: Array<{
    description: string
    quantity: number
    unit_price: number
  }>
}

export type FiscalIssueResponse =
  | { ok: true; external_id: string; status: 'queued' | 'issued'; nf_number?: string; pdf_url?: string; xml_url?: string }
  | { ok: false; error: string; code?: string }

export type FiscalStatusResponse =
  | { ok: true; status: 'queued' | 'issued' | 'cancelled' | 'error'; nf_number?: string; pdf_url?: string; xml_url?: string; error_message?: string }
  | { ok: false; error: string }

export type FiscalCancelResponse =
  | { ok: true; cancelled_at: string }
  | { ok: false; error: string }

export interface FiscalProvider {
  name: string
  issue(req: FiscalIssueRequest): Promise<FiscalIssueResponse>
  getStatus(externalId: string): Promise<FiscalStatusResponse>
  cancel(externalId: string, reason: string): Promise<FiscalCancelResponse>
}

// ─── Stubs ────────────────────────────────────────────────────────────

const stubProvider = (name: string): FiscalProvider => ({
  name,
  async issue() {
    return { ok: false, error: `${name} not configured`, code: 'not_configured' }
  },
  async getStatus() {
    return { ok: false, error: `${name} not configured` }
  },
  async cancel() {
    return { ok: false, error: `${name} not configured` }
  },
})

// ─── Provider implementations (todos stubs por enquanto) ──────────────

const nfeIoProvider = stubProvider('nfe_io')
const plugNotasProvider = stubProvider('plug_notas')
const focusNfeProvider = stubProvider('focus_nfe')

// ─── Factory ──────────────────────────────────────────────────────────

export function getFiscalProvider(): FiscalProvider {
  const p = (process.env.FISCAL_PROVIDER || 'nfe_io').toLowerCase()
  switch (p) {
    case 'plug_notas': return plugNotasProvider
    case 'focus_nfe':  return focusNfeProvider
    case 'nfe_io':
    default:           return nfeIoProvider
  }
}

export const isFiscalConfigured = (): boolean => {
  return !!process.env.FISCAL_PROVIDER && !!process.env.FISCAL_API_KEY
}
