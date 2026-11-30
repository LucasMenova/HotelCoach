'use client'

/**
 * Cliente do quiosque: token do dispositivo (localStorage — é a credencial
 * do tablet, não dado de hóspede), chamadas às rotas /api/kiosk e
 * formatação. Nenhum dado pessoal é persistido no navegador.
 */

export type Flow = 'checkin' | 'checkout'

export type ApiResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string; [k: string]: unknown }

const tokenKey = (slug: string) => `mh-kiosk-token:${slug}`

export function loadToken(slug: string): string | null {
  try {
    return localStorage.getItem(tokenKey(slug))
  } catch {
    return null
  }
}

export function saveToken(slug: string, token: string) {
  try {
    localStorage.setItem(tokenKey(slug), token)
  } catch {
    /* modo privado: o tablet terá de parear de novo ao recarregar */
  }
}

export function clearToken(slug: string) {
  try {
    localStorage.removeItem(tokenKey(slug))
  } catch {
    /* ignore */
  }
}

export class KioskApi {
  constructor(
    private slug: string,
    private token: string,
    private onUnauthorized: () => void,
  ) {}

  private async request<T>(url: string, init: RequestInit): Promise<ApiResult<T>> {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${this.token}` },
        cache: 'no-store',
      })
      if (res.status === 401) {
        this.onUnauthorized()
        return { ok: false, error: 'unauthorized' }
      }
      const body = (await res.json().catch(() => null)) as ApiResult<T> | null
      return body ?? { ok: false, error: 'server_error' }
    } catch {
      return { ok: false, error: 'network' }
    }
  }

  call<T = Record<string, unknown>>(action: string, body: Record<string, unknown> = {}): Promise<ApiResult<T>> {
    return this.request<T>(`/api/kiosk/device/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, slug: this.slug }),
    })
  }

  upload<T = Record<string, unknown>>(sessionId: string, kind: string, file: Blob): Promise<ApiResult<T>> {
    const form = new FormData()
    form.set('session_id', sessionId)
    form.set('kind', kind)
    form.set('file', file, `${kind}.jpg`)
    return this.request<T>(`/api/kiosk/device/document?slug=${encodeURIComponent(this.slug)}`, { method: 'POST', body: form })
  }
}

export async function pairDevice(slug: string, code: string): Promise<ApiResult<{ token: string }>> {
  try {
    const res = await fetch('/api/kiosk/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, code }),
    })
    return ((await res.json().catch(() => null)) as ApiResult<{ token: string }> | null) ?? { ok: false, error: 'server_error' }
  } catch {
    return { ok: false, error: 'network' }
  }
}

// ─── Formatação ─────────────────────────────────────────────────────────

const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const brl = (n: number | string | null | undefined) => brlFmt.format(Number(n ?? 0))

/** "2026-12-03" → "03/12" (sem fuso: é data civil). */
export function dayMonth(date: string | null | undefined): string {
  if (!date) return ''
  const [, m, d] = date.slice(0, 10).split('-')
  return `${d}/${m}`
}

export function weekdayDate(date: string | null | undefined): string {
  if (!date) return ''
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })
    .format(new Date(y, m - 1, d))
    .replace('.', '')
}

export function dateTimeShort(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

// ─── Mensagens de erro (código estável → texto calmo) ────────────────────

export const ERROR_TEXT: Record<string, [string, string]> = {
  not_found: ['kiosk.err.notFound', 'Não encontramos a reserva. Confira o sobrenome e o código.'],
  invalid_input: ['kiosk.err.invalidInput', 'Informe o sobrenome e o código da reserva.'],
  invalid_qr: ['kiosk.err.invalidQr', 'Não reconhecemos este QR. Digite o código da reserva.'],
  need_surname: ['kiosk.err.needSurname', 'Código lido. Agora digite seu sobrenome.'],
  rate_limited: ['kiosk.err.rateLimited', 'Muitas tentativas. Aguarde alguns minutos ou fale com a recepção.'],
  too_early: ['kiosk.err.tooEarly', 'Sua reserva começa em outra data. Volte no dia da chegada.'],
  already_checked_in: ['kiosk.err.alreadyIn', 'O check-in desta reserva já foi feito. A recepção ajuda com a chave.'],
  already_checked_out: ['kiosk.err.alreadyOut', 'Esta estadia já foi encerrada.'],
  not_eligible: ['kiosk.err.notEligible', 'Esta reserva precisa de atendimento na recepção.'],
  not_departure_day: ['kiosk.err.notDeparture', 'O check-out expresso abre no dia da saída.'],
  kiosk_disabled: ['kiosk.err.disabled', 'O autoatendimento está pausado. A recepção atende você.'],
  checkout_disabled: ['kiosk.err.checkoutDisabled', 'O check-out é feito na recepção.'],
  invalid_cpf: ['kiosk.err.cpf', 'CPF inválido. Confira os números.'],
  invalid_document: ['kiosk.err.document', 'Documento inválido. Confira o número.'],
  invalid_document_type: ['kiosk.err.documentType', 'Escolha o tipo de documento.'],
  invalid_email: ['kiosk.err.email', 'E-mail inválido.'],
  invalid_phone: ['kiosk.err.phone', 'Telefone inválido. Use DDD e número.'],
  invalid_date_of_birth: ['kiosk.err.dob', 'Data de nascimento inválida.'],
  missing_fields: ['kiosk.err.missing', 'Complete os campos destacados.'],
  session_closed: ['kiosk.err.sessionClosed', 'O atendimento foi encerrado. Vamos recomeçar.'],
  session_expired: ['kiosk.err.sessionExpired', 'O atendimento expirou. Vamos recomeçar.'],
  session_not_found: ['kiosk.err.sessionNotFound', 'O atendimento expirou. Vamos recomeçar.'],
  review_required: ['kiosk.err.reviewRequired', 'Confirme seus dados antes de continuar.'],
  document_required: ['kiosk.err.documentRequired', 'Falta a foto do documento.'],
  signature_required: ['kiosk.err.signatureRequired', 'Falta a assinatura dos termos.'],
  payment_required: ['kiosk.err.paymentRequired', 'Falta o pagamento do saldo.'],
  deposit_required: ['kiosk.err.depositRequired', 'Falta a caução.'],
  terms_outdated: ['kiosk.err.termsOutdated', 'Os termos foram atualizados. Leia e assine de novo.'],
  terms_required: ['kiosk.err.termsRequired', 'Aceite os termos para continuar.'],
  invalid_signature: ['kiosk.err.signature', 'Assine no quadro antes de continuar.'],
  invalid_image: ['kiosk.err.image', 'Não foi possível ler a foto. Tente de novo.'],
  file_too_large: ['kiosk.err.fileTooLarge', 'Foto grande demais. Tente de novo.'],
  storage_error: ['kiosk.err.storage', 'Não foi possível guardar a imagem. Tente de novo em um momento.'],
  provider_error: ['kiosk.err.provider', 'O pagamento está indisponível agora. A recepção finaliza com você.'],
  balance_due: ['kiosk.err.balanceDue', 'Ainda há saldo em aberto.'],
  no_contact: ['kiosk.err.noContact', 'Não temos esse contato cadastrado.'],
  send_failed: ['kiosk.err.sendFailed', 'Não foi possível enviar agora.'],
  network: ['kiosk.err.network', 'Sem conexão com o servidor. Tente de novo em um momento.'],
  server_not_configured: ['kiosk.err.serverConfig', 'Servidor sem configuração do quiosque. Fale com a gerência.'],
  wrong_property: ['kiosk.err.wrongProperty', 'Este tablet está pareado com outro hotel.'],
  invalid_code: ['kiosk.err.pairCode', 'Código inválido ou expirado. Gere um novo na gerência.'],
  server_error: ['kiosk.err.server', 'Não foi possível concluir. Tente de novo em um momento.'],
}

export type Tt = (key: string, fallback: string) => string

export function errorText(tt: Tt, code: string | undefined): string {
  const e = ERROR_TEXT[code ?? ''] ?? ERROR_TEXT.server_error
  return tt(e[0], e[1])
}
