/**
 * Fiscal — ponto de entrada do SERVIDOR (rotas de API, cron).
 *
 * Modelo por propriedade: cada hotel conecta o próprio emissor em
 * /manager/integrations (property_integrations, kind='fiscal'):
 *   • focus_nfe  — Focus NFe API v2 (NFS-e assíncrona, NFC-e síncrona)
 *   • plugnotas  — PlugNotas/TecnoSpeed (NFS-e e NFC-e assíncronas)
 * Sem credenciais, as notas passam pelo emissor simulado (modo demonstração),
 * gravadas com simulated=true e rotuladas na UI.
 *
 * Configuração tributária (regime, ISS, item LC 116, CNAE, taxa de serviço,
 * taxa de turismo, NFC-e) vive em property_fiscal_settings (migration 110).
 *
 * Fluxo:
 *   1. RPC (sessão do usuário) fiscal_invoice_prepare_from_folio / _from_fb_order
 *      ou fiscal_invoice_authorize_send (reenvio) — checa papel e cria a nota.
 *   2. issueInvoice(id) — chama o emissor e grava via fiscal_invoice_apply_result.
 *   3. syncInvoice(id) / webhook — consulta o emissor até autorizar/rejeitar.
 *   4. fiscal_invoice_request_cancel (usuário) + cancelInvoice(id, motivo).
 *
 * Tipos e rótulos para a UI: import de './types' (sem 'server-only').
 */
import 'server-only'

export {
  issueInvoice,
  syncInvoice,
  cancelInvoice,
  getInvoiceDocument,
  handleFiscalWebhook,
  loadFiscalContext,
  type FiscalOutcome,
  type FiscalContext,
} from './service.server'

export {
  syncFnrhReservation,
  testFnrhConnection,
  type FnrhAction,
  type FnrhSyncOutcome,
} from './fnrh.server'

export * from './types'
