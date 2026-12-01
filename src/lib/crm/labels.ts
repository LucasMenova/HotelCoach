/**
 * Fidelidade, CRM e LGPD do hóspede — tipos e rótulos compartilhados.
 *
 * Backend: migration 112 (loyalty_*, guest_segments, crm_*, privacy_*).
 * Rótulos são fallback PT; as telas passam cada um por `tt(chave, texto)`.
 */

export type TierCode = 'silver' | 'gold' | 'platinum'

export type LedgerKind = 'earn' | 'bonus' | 'adjust' | 'redeem' | 'reversal' | 'expire'

export type RewardCategory = 'stay' | 'upgrade' | 'fb' | 'spa' | 'experience' | 'transfer' | 'amenity'

export type SegmentKey =
  | 'champions'
  | 'loyal'
  | 'high_value'
  | 'new'
  | 'potential'
  | 'at_risk'
  | 'hibernating'
  | 'prospects'

export type PrivacyRequestType = 'access' | 'export' | 'correction' | 'deletion' | 'consent_withdrawal' | 'sharing_info'

export type PrivacyRequestStatus =
  | 'pending_verification'
  | 'open'
  | 'in_progress'
  | 'completed'
  | 'rejected'
  | 'cancelled'

export type ConsentPurpose =
  | 'terms'
  | 'privacy_notice'
  | 'marketing_email'
  | 'marketing_whatsapp'
  | 'marketing_sms'
  | 'loyalty_program'
  | 'profiling'
  | 'data_sharing'

export const TIER_LABEL: Record<TierCode, string> = {
  silver: 'Prata',
  gold: 'Ouro',
  platinum: 'Platina',
}

/** Cor do selo de nível — paleta Möbius (sem dourado genérico). */
export const TIER_TONE: Record<TierCode, string> = {
  silver: 'bg-ink-100 text-ink-600 dark:bg-ink-600/40 dark:text-ink-100',
  gold: 'bg-clay-100 text-clay-600 dark:bg-clay-600/25 dark:text-clay-200',
  platinum: 'bg-sage-100 text-sage-700 dark:bg-sage-600/30 dark:text-sage-200',
}

export const LEDGER_LABEL: Record<LedgerKind, string> = {
  earn: 'Estadia',
  bonus: 'Bônus',
  adjust: 'Ajuste',
  redeem: 'Resgate',
  reversal: 'Estorno',
  expire: 'Expiração',
}

export const REWARD_CATEGORY_LABEL: Record<RewardCategory, string> = {
  stay: 'Diária',
  upgrade: 'Upgrade',
  fb: 'Restaurante',
  spa: 'Spa',
  experience: 'Experiência',
  transfer: 'Transfer',
  amenity: 'Cortesia',
}

export const ENROLLED_VIA_LABEL: Record<string, string> = {
  checkout: 'Check-out',
  front_desk: 'Recepção',
  booking_engine: 'Motor de reservas',
  import: 'Importação',
  public: 'Site',
}

export const TAG_LABEL: Record<string, string> = {
  vip: 'VIP',
  fidelidade: 'Membro fidelidade',
  aniversario_mes: 'Aniversário no mês',
  internacional: 'Internacional',
  corporativo: 'Corporativo',
  reserva_direta: 'Reserva direta',
  ota: 'Via OTA',
  longa_estadia: 'Longa estadia',
  habitue: 'Habitué',
  estadia_futura: 'Estadia futura',
  hospedado: 'Hospedado agora',
  opt_in: 'Aceita marketing',
  sem_contato: 'Sem contato',
}

export const REQUEST_TYPE_LABEL: Record<PrivacyRequestType, string> = {
  access: 'Acesso aos dados',
  export: 'Cópia dos dados (JSON)',
  correction: 'Correção',
  deletion: 'Exclusão',
  consent_withdrawal: 'Revogar consentimento',
  sharing_info: 'Com quem compartilham',
}

export const REQUEST_TYPE_ARTICLE: Record<PrivacyRequestType, string> = {
  access: 'Art. 18, II',
  export: 'Art. 18, V',
  correction: 'Art. 18, III',
  deletion: 'Art. 18, VI',
  consent_withdrawal: 'Art. 18, IX',
  sharing_info: 'Art. 18, VII',
}

export const REQUEST_STATUS_LABEL: Record<PrivacyRequestStatus, string> = {
  pending_verification: 'Aguardando verificação',
  open: 'Aberta',
  in_progress: 'Em andamento',
  completed: 'Concluída',
  rejected: 'Recusada',
  cancelled: 'Cancelada',
}

export const CHANNEL_LABEL: Record<string, string> = {
  public_form: 'Formulário público',
  email: 'E-mail',
  front_desk: 'Recepção',
  phone: 'Telefone',
  whatsapp: 'WhatsApp',
  manager: 'Equipe',
}

export const CONSENT_PURPOSE_LABEL: Record<ConsentPurpose, string> = {
  terms: 'Termos de hospedagem',
  privacy_notice: 'Aviso de privacidade',
  marketing_email: 'Marketing por e-mail',
  marketing_whatsapp: 'Marketing por WhatsApp',
  marketing_sms: 'Marketing por SMS',
  loyalty_program: 'Programa de fidelidade',
  profiling: 'Personalização de ofertas',
  data_sharing: 'Compartilhamento com parceiros',
}

export const LEGAL_BASIS_LABEL: Record<string, string> = {
  consent: 'Consentimento',
  contract: 'Execução de contrato',
  legal_obligation: 'Obrigação legal',
  legitimate_interest: 'Legítimo interesse',
}

export const CONSENT_SOURCE_LABEL: Record<string, string> = {
  booking_engine: 'Motor de reservas',
  pre_checkin: 'Pré-check-in',
  front_desk: 'Recepção',
  kiosk: 'Quiosque',
  guest_portal: 'Portal do hóspede',
  public_form: 'Formulário público',
  email_link: 'Link no e-mail',
  import: 'Importação',
  manager: 'Equipe',
  loyalty_enrollment: 'Adesão ao programa',
  anonymization: 'Anonimização',
}

export const RETENTION_CATEGORY_LABEL: Record<string, string> = {
  guest_profile: 'Cadastro do hóspede',
  fiscal_documents: 'Documentos fiscais',
  fnrh: 'FNRH',
  marketing: 'Marketing',
  communications: 'Comunicações',
  loyalty: 'Fidelidade',
  pre_checkin_documents: 'Documentos do pré-check-in',
  access_logs: 'Registros de acesso',
}

export const RETENTION_ACTION_LABEL: Record<string, string> = {
  anonymize: 'Anonimizar',
  delete: 'Excluir',
  review: 'Revisar',
}

const RPC_ERRORS: Record<string, string> = {
  forbidden: 'Sem permissão para esta ação.',
  insufficient_points: 'Saldo de pontos insuficiente.',
  out_of_stock: 'Recompensa sem estoque.',
  tier_required: 'Nível do membro abaixo do exigido.',
  reward_not_found: 'Recompensa indisponível.',
  member_not_found: 'Membro não encontrado.',
  program_not_found: 'Crie o programa antes de inscrever membros.',
  guest_not_found: 'Hóspede não encontrado.',
  guest_anonymized: 'Hóspede anonimizado. Não pode ser inscrito.',
  reason_required: 'Informe o motivo, com pelo menos 5 caracteres.',
  invalid_points: 'Quantidade de pontos inválida.',
  name_required: 'Informe o nome.',
  base_tier_must_start_at_zero: 'O primeiro nível começa em 0 ponto.',
  tier_thresholds_out_of_order: 'Os limiares precisam crescer de nível para nível.',
  redemption_closed: 'Este resgate já foi encerrado.',
  active_reservations: 'Há estadia em curso ou futura. Conclua ou cancele antes de anonimizar.',
  confirmation_required: 'Digite ANONIMIZAR para confirmar.',
  already_anonymized: 'Este hóspede já foi anonimizado.',
  request_not_verified: 'Verifique a identidade do titular antes de seguir.',
  request_closed: 'Solicitação já encerrada.',
  request_not_pending: 'Esta solicitação não aguarda verificação.',
  notes_required: 'Registre uma nota de resolução.',
  no_changes: 'Nenhum campo alterado.',
  below_legal_minimum: 'Documentos fiscais e FNRH exigem ao menos 60 meses.',
  invalid_channel: 'Canal inválido.',
}

/** Mensagem amigável para erros de RPC (RAISE com código curto). */
export function rpcMessage(err: { message?: string } | null | undefined, fallback = 'Não foi possível salvar. Tente de novo em um momento.'): string {
  const msg = err?.message ?? ''
  const key = Object.keys(RPC_ERRORS).find((k) => msg === k || msg.includes(k))
  return key ? RPC_ERRORS[key] : fallback
}

export const fmtInt = (n: number | null | undefined) => Math.round(Number(n ?? 0)).toLocaleString('pt-BR')

export const fmtBRL = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('pt-BR') : '—'

export const fmtDateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'

/** Baixa um JSON como arquivo no navegador. */
export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Baixa linhas como CSV (UTF-8 com BOM, separador ;). */
export function downloadCsv(filename: string, rows: Array<Record<string, string | number | boolean | null | undefined>>) {
  if (!rows.length) return
  const headers = Object.keys(rows[0])
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [headers.join(';'), ...rows.map((r) => headers.map((h) => esc(r[h])).join(';'))].join('\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
