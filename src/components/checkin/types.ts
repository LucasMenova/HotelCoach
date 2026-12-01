/** Formas das RPCs do check-in online (migration 117). */

export type CheckinSteps = {
  data: boolean
  document: boolean
  signature: boolean
  payment: boolean
  completed: boolean
}

export type CheckinContext = {
  ok: true
  state: 'open' | 'completed' | 'approved' | 'closed'
  reservation: {
    code: string
    status: string
    check_in_date: string
    check_out_date: string
    nights: number
    adults: number
    children: number
    room_type: string | null
    arrival_time_estimate: string | null
  }
  property: { name: string; location: string | null; photo_url: string | null }
  guest: { name_hint: string | null; first_name: string }
  settings: {
    require_document: boolean
    require_signature: boolean
    payment_mode: 'off' | 'optional' | 'required'
    show_amounts: boolean
    deposit_amount: number
    document_retention_hours: number
    checkin_time: string
    checkout_time: string
    terms_version: string
    terms_text: string
    terms_sha256: string
  }
  payment: {
    enabled: boolean
    required: boolean
    balance_enabled: boolean
    channel_collects: boolean
    show_amounts: boolean
    total: number | null
    paid: number | null
    due: number
    has_due: boolean
    deposit_amount: number
    status: 'none' | 'pending' | 'paid' | 'failed' | 'at_hotel'
    deposit_status: 'none' | 'pending' | 'authorized' | 'paid' | 'failed'
    currency: string
  }
  pre_checkin: null | {
    status: 'submitted' | 'approved' | 'rejected' | 'amended'
    rejection_reason: string | null
    completed_at: string | null
    submitted_at: string
    steps: CheckinSteps
    prefill: {
      full_name: string | null
      document_type: string | null
      document_country: string | null
      document_masked: string | null
      email_masked: string | null
      phone_masked: string | null
      has_birth_date: boolean
      nationality: string | null
      gender: string | null
      profession: string | null
      city: string | null
      state: string | null
      country: string | null
      arrival_time_estimate: string | null
      travel_purpose: string | null
      travel_origin_city: string | null
      transport_means: string | null
      companions_count: number
      marketing_opt_in: boolean
    }
    signed_at: string | null
    signer_name: string | null
    document_captured_at: string | null
  }
}

export type CheckinContextResult = CheckinContext | { ok: false; error: string }

/** Campos FNRH v2 com domínios oficiais (gravados em reservation_pre_checkin_data.fnrh). */
export type FnrhExtra = {
  social_name?: string
  race?: 'AMARELA' | 'BRANCA' | 'INDIGENA' | 'PARDA' | 'PRETA' | 'NAOINFORMAR' | ''
  disability?: 'SIM' | 'NAO' | 'NAOINFORMAR' | ''
  disability_type?: string
  street_number?: string
  complement?: string
  neighborhood?: string
  city_ibge?: string
  gender?: 'HOMEM' | 'MULHER' | 'OUTRO' | 'NAOINFORMADO' | string
  travel_purpose?: string
  transport?: string
  guardian_name?: string
  guardian_document_type?: 'CPF' | 'PASSAPORTE' | ''
  guardian_document_number?: string
}

export type Companion = {
  full_name: string
  document_number: string
  birth_date: string
  relationship: string
  is_minor: boolean
}

export type GuestPayment = {
  id: string
  status: string
  method: string
  amount: number
  simulated: boolean
  authorize_only: boolean
  pix: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string } | null
  checkout_url: string | null
  expires_at?: string | null
  paid_at?: string | null
  authorized_at?: string | null
}

export const CHECKIN_ERRORS: Record<string, string> = {
  invalid_token: 'Esse link não é válido. Confira se abriu o link mais recente.',
  expired: 'Esse link expirou. Peça um novo à recepção.',
  reservation_closed: 'Esta reserva já foi encerrada ou o check-in já foi feito no hotel.',
  already_approved: 'A recepção já confirmou seu pré-check-in. Para mudar algo, fale com o hotel.',
  data_first: 'Preencha seus dados antes desta etapa.',
  missing_required: 'Informe nome completo e documento.',
  invalid_birth_date: 'Confira a data de nascimento.',
  invalid_eta: 'Confira o horário previsto de chegada.',
  too_many_companions: 'Máximo de 12 acompanhantes por ficha.',
  terms_required: 'Aceite os termos e a política de privacidade.',
  signer_required: 'Digite seu nome para assinar.',
  invalid_signature: 'Assine no quadro antes de continuar.',
  terms_changed: 'Os termos foram atualizados. Releia e assine de novo.',
  invalid_type: 'Envie uma foto em JPG, PNG ou WebP.',
  file_too_large: 'A foto passou de 8 MB. Tente outra.',
  upload_failed: 'Não foi possível enviar a foto. Tente de novo em um momento.',
  incomplete: 'Faltam etapas obrigatórias.',
  nothing_due: 'Não há valor a pagar agora.',
  payments_disabled: 'O hotel não recebe pagamentos por este link.',
  balance_not_collected: 'O pagamento desta reserva é feito pelo canal onde você reservou.',
}

export function checkinError(code: string | undefined | null, fallback = 'Não foi possível salvar. Tente de novo em um momento.'): string {
  return (code && CHECKIN_ERRORS[code]) || fallback
}
