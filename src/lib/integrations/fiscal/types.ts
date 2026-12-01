/**
 * Tipos e rótulos fiscais compartilhados entre UI e servidor.
 * NÃO importa nada de servidor — seguro em componentes 'use client'.
 */

export type FiscalDocType = 'nfse' | 'nfce'

/** Status grosso (coluna legada fiscal_invoices.status). */
export type FiscalStatus = 'queued' | 'issued' | 'error' | 'cancelled'

/** Status fino do provedor (fiscal_invoices.provider_status). */
export type FiscalProviderStatus =
  | 'draft'
  | 'sending'
  | 'processing'
  | 'authorized'
  | 'rejected'
  | 'cancel_requested'
  | 'cancel_processing'
  | 'cancelled'

/** Status exibido (fiscal_display_status no banco). */
export type FiscalDisplayStatus = 'draft' | 'processing' | 'issued' | 'cancel_processing' | 'cancelled' | 'error'

export type FiscalProviderId = 'focus_nfe' | 'plugnotas' | 'simulated'

export const DISPLAY_STATUS_LABEL: Record<FiscalDisplayStatus, string> = {
  draft: 'Em fila',
  processing: 'Processando',
  issued: 'Emitida',
  cancel_processing: 'Cancelando',
  cancelled: 'Cancelada',
  error: 'Com erro',
}

export const DOC_TYPE_LABEL: Record<FiscalDocType, string> = {
  nfse: 'NFS-e',
  nfce: 'NFC-e',
}

export const PROVIDER_LABEL: Record<string, string> = {
  focus_nfe: 'Focus NFe',
  plugnotas: 'PlugNotas',
  plug_notas: 'PlugNotas',
  nfe_io: 'NFE.io',
  simulated: 'Demonstração',
  manual: 'Manual',
}

export const TAX_REGIME_LABEL: Record<string, string> = {
  mei: 'MEI',
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
}

export type FiscalInvoiceRow = {
  id: string
  doc_type: FiscalDocType
  status: FiscalStatus
  provider_status: FiscalProviderStatus
  display_status: FiscalDisplayStatus
  provider: string | null
  environment: 'sandbox' | 'live'
  simulated: boolean
  nf_number: string | null
  nf_series: string | null
  nfse_standard?: 'municipal' | 'nacional' | null
  cbs_amount?: number | null
  ibs_amount?: number | null
  rps_number: string | null
  verification_code: string | null
  access_key: string | null
  total_amount: number
  service_amount: number | null
  iss_rate: number | null
  iss_amount: number | null
  iss_retained: boolean
  customer_name: string | null
  customer_doc_type: 'cpf' | 'cnpj' | 'foreign' | null
  customer_doc_number: string | null
  customer_email: string | null
  folio_id: string | null
  fb_order_id: string | null
  reservation_id: string | null
  confirmation_code: string | null
  order_number: string | null
  pdf_url: string | null
  xml_url: string | null
  public_url: string | null
  error_message: string | null
  cancellation_reason: string | null
  issued_at: string | null
  cancelled_at: string | null
  created_at: string
  description: string | null
  attempts: number
}

export type FiscalInvoiceEvent = {
  id: string
  kind: string
  message: string | null
  payload: Record<string, unknown>
  created_at: string
}

export type FiscalInvoiceItem = {
  folio_item_id?: string
  kind?: string
  code?: string
  description: string
  quantity: number
  unit_price: number
  total: number
  ncm?: string
  cfop?: string
  category?: string
}

export type FiscalSettings = {
  property_id: string
  legal_name: string | null
  trade_name: string | null
  cnpj: string | null
  inscricao_municipal: string | null
  inscricao_estadual: string | null
  municipio_ibge: string | null
  uf: string | null
  address: { logradouro?: string; numero?: string; complemento?: string; bairro?: string; cep?: string }
  tax_regime: 'mei' | 'simples_nacional' | 'lucro_presumido' | 'lucro_real'
  regime_especial_tributacao: string | null
  simples_effective_rate: number
  pis_rate: number
  cofins_rate: number
  iss_rate: number
  iss_mode: 'included' | 'added'
  iss_retained_pj: boolean
  service_list_item: string
  municipal_tax_code: string | null
  cnae: string | null
  nbs_code: string | null
  nfse_series: string
  fb_document: 'nfce' | 'nfse'
  service_fee_enabled: boolean
  service_fee_rate: number
  service_fee_kinds: string[]
  service_fee_in_nfse: boolean
  tourism_tax_mode: 'none' | 'per_guest_night' | 'per_room_night' | 'percent'
  tourism_tax_amount: number
  tourism_tax_label: string
  tourism_tax_children: boolean
  apply_mode: 'on_post' | 'on_close' | 'manual'
  nfce_enabled: boolean
  nfce_series: string
  nfce_cfop: string
  nfce_icms_cst: string
  nfce_icms_rate: number
  nfce_ncm_map: Record<string, string>
  nfce_include_service_charge: boolean
  // Reforma tributária / NFS-e Nacional (migration 125)
  nfse_standard?: 'municipal' | 'nacional'
  nfse_nacional_since?: string | null
  codigo_tributacao_nacional?: string | null
  ibscbs_enabled?: boolean
  ibscbs_send?: boolean
  ibscbs_simples_destacar?: boolean
  ibscbs_cst?: string
  ibscbs_cclasstrib?: string
  ibscbs_reduction_pct?: number
  ibscbs_ind_op?: string | null
  ibscbs_cbs_rate?: number
  ibscbs_ibs_uf_rate?: number
  ibscbs_ibs_mun_rate?: number
  ibscbs_deduct_iss?: boolean
  ibscbs_deduct_pis_cofins?: boolean
  nfce_ibscbs_cst?: string
  nfce_ibscbs_cclasstrib?: string
  nfce_ibscbs_reduction_pct?: number
}

export type ReformaChecklistItem = { key: string; ok: boolean; label: string; optional?: boolean }

/** Retorno de fiscal_reforma_preview / fiscal_reforma_save. */
export type ReformaPreview = {
  ok: boolean
  error?: string
  message?: string
  configured: boolean
  amount?: number
  nfse_standard?: 'municipal' | 'nacional'
  tax_regime?: string
  nfse?: { iss: { rate: number; amount: number }; ibs_cbs: import('./reforma').IbsCbsResult | null }
  nfce?: { ibs_cbs: import('./reforma').IbsCbsResult | null }
  checklist?: ReformaChecklistItem[]
  ready_nacional?: boolean
}

export type ReformaSummary = {
  ok: boolean
  month: string
  rows: { doc_type: FiscalDocType; count: number; base: number; cbs: number; ibs: number; highlighted: number; nacional: number }[]
}

export type FiscalIntegrationSummary = {
  provider: string
  mode: 'sandbox' | 'live'
  status: 'disconnected' | 'pending' | 'connected' | 'error'
  config?: Record<string, unknown>
  has_credentials: boolean
  last_error?: string | null
  last_check_at?: string | null
}

export type FnrhIntegrationSummary = {
  mode: 'sandbox' | 'live'
  status: 'disconnected' | 'pending' | 'connected' | 'error'
  cpf_solicitante?: string | null
  auto_send_on_checkin: boolean
  has_credentials: boolean
  last_check_at?: string | null
  last_error?: string | null
}

export type FiscalSettingsResponse = {
  ok: boolean
  configured: boolean
  settings: FiscalSettings | null
  integration: FiscalIntegrationSummary | null
  fnrh: FnrhIntegrationSummary | null
  hotel: Record<string, string | null> | null
  property_name: string | null
}

export type FiscalDashboard = {
  ok: boolean
  month: string
  configured: boolean
  tax_regime: string | null
  nfse: { count: number; amount: number; iss: number; iss_retained: number }
  nfce: { count: number; amount: number }
  counts: { cancelled_month: number; errors: number; processing: number; drafts: number; simulated_month: number }
  pending: { folios: number; fb_orders: number }
  folio_taxes: { service_fee: number; tourism_tax: number; iss_added: number }
  revenue_invoiced: number
  estimated_taxes: number
  fnrh: { total: number; sent: number; ready: number; incomplete: number; error: number; missing_reservations: number }
  daily: { day: string; nfse: number; nfce: number }[]
  integration: { provider: string; mode: string; status: string; has_credentials: boolean } | null
  fnrh_integration: { mode: string; status: string; has_credentials: boolean } | null
  demo_mode: boolean
}

export type PendingFolio = {
  folio_id: string
  status: string
  closed_at: string | null
  total_charges: number
  balance: number
  reservation_id: string
  confirmation_code: string
  check_in_date: string
  check_out_date: string
  guest_name: string | null
  guest_document_type: string | null
  guest_document: string | null
  guest_email: string | null
  last_invoice_status: FiscalStatus | null
}

export type PendingFbOrder = {
  order_id: string
  number: string
  outlet: string | null
  closed_at: string | null
  subtotal: number
  service_charge: number
  discount: number
  total: number
  payment_method: string | null
  guest_name: string | null
  reservation_id: string | null
  items_count: number
  items_total: number
}

export type TaxPreview = {
  ok: boolean
  error?: string
  folio: { id: string; status: string; total_charges: number; total_payments: number; balance: number }
  computed: {
    configured: boolean
    apply_mode?: 'on_post' | 'on_close' | 'manual'
    tax_regime?: string
    service_fee?: { enabled: boolean; waived: boolean; rate: number; base: number; amount: number; description: string }
    tourism_tax?: {
      mode: string
      waived: boolean
      unit_amount: number
      units: number
      nights: number
      guests: number
      amount: number
      description: string
    }
    iss?: { mode: 'included' | 'added'; rate: number; base: number; amount: number; posted: boolean; description: string }
  } | null
  posted: { id: string; tax_kind: string | null; description: string; amount: number; base: number | null; voided: boolean; auto: boolean }[]
}

/** Rótulos de erro devolvidos pelas RPCs fiscais. */
export const FISCAL_ERROR_LABEL: Record<string, string> = {
  forbidden: 'Sem permissão para esta ação.',
  folio_not_found: 'Folio não encontrado.',
  folio_not_closed: 'Feche o folio antes de emitir a NFS-e.',
  folio_not_open: 'Este folio já está fechado.',
  invoice_already_exists: 'Já existe nota ativa para este documento.',
  nothing_to_invoice: 'Nada a faturar.',
  invalid_document: 'Documento do tomador inválido.',
  order_not_closed: 'Feche a comanda antes de emitir a NFC-e.',
  invalid_status: 'A nota não está em um status que permita esta ação.',
  already_processing: 'Já existe uma operação em andamento para esta nota.',
  invalid_reason: 'Motivo entre 15 e 255 caracteres.',
  fiscal_not_configured: 'Configure os impostos na aba Configuração.',
  provider_error: 'O emissor recusou a operação.',
}

export function fiscalErrorMessage(err: { message?: string; error?: string } | null | undefined, fallback = 'Não foi possível concluir. Tente de novo em um momento.'): string {
  if (!err) return fallback
  if (err.message) return err.message
  if (err.error && FISCAL_ERROR_LABEL[err.error]) return FISCAL_ERROR_LABEL[err.error]
  return err.error ?? fallback
}
