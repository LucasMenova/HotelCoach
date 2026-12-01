/**
 * FNRH Digital — API oficial v2 do Ministério do Turismo (operada pelo Serpro).
 * Documentação: gov.br/turismo → Ficha Nacional de Registro de Hóspedes →
 * "Meios de hospedagem com PMS" → documentacao-api-v2-4-2.pdf.
 *
 *   Base:  produção   https://fnrh.turismo.serpro.gov.br/FNRH_API/rest/v2
 *          homologação https://hom-lowcode.serpro.gov.br/FNRH_API/rest/v2
 *   Auth:  HTTP Basic (usuário/senha gerados pelo administrador do meio de
 *          hospedagem no menu "API" do portal FNRH, com login gov.br)
 *          + header cpf_solicitante (auditoria de acesso a dados pessoais).
 *   POST /hospedagem/registrar      reserva + hóspedes em uma chamada
 *   POST /pessoas                   cadastra pessoa (hóspede extra)
 *   POST /reservas/{id}/hospedes    vincula pessoa à reserva
 *   POST /reservas/{id}/checkin     corpo text/plain: data/hora ISO UTC
 *   POST /reservas/{id}/checkout    idem
 *
 * Sem credenciais: envio simulado (registrado como sync_mode='simulated')
 * e exportação JSON/CSV para envio manual pelo portal.
 * SOMENTE servidor.
 */
import 'server-only'
import { randomUUID } from 'crypto'
import { getServiceClient } from '@/lib/supabase'
import { errorText, http } from './providers/base'

const BASE = {
  live: 'https://fnrh.turismo.serpro.gov.br/FNRH_API/rest/v2',
  sandbox: 'https://hom-lowcode.serpro.gov.br/FNRH_API/rest/v2',
} as const

export type FnrhAction = 'register' | 'checkin' | 'checkout'

export type FnrhSyncOutcome = {
  ok: boolean
  simulated: boolean
  message: string
  sent: number
  govReservationId?: string | null
  precheckinLink?: string | null
}

type FnrhCreds = {
  mode: 'sandbox' | 'live'
  cpf: string | null
  usuario: string | null
  senha: string | null
  usable: boolean
}

type BuiltPayload = {
  ok: boolean
  error?: string
  property_id: string
  gov_reservation_id: string | null
  situacao: 'CHECKIN_REALIZADO' | 'CHECKOUT_REALIZADO' | 'PRECHECKIN_PENDENTE'
  record_ids: string[]
  missing: { record_id: string; name: string; fields: string[] }[]
  payload: {
    reserva: Record<string, unknown>
    dados_hospede: {
      is_principal: boolean
      situacao_hospede: string
      check_in_em: string
      check_out_em: string
      dados_pessoais: Record<string, unknown>
      responsavel: Record<string, unknown>
      dados_ficha: { motivo_viagem_id: string; meio_transporte_id: string }
    }[]
  }
}

async function loadCreds(propertyId: string): Promise<FnrhCreds> {
  const svc = getServiceClient()
  const { data } = await svc
    .from('property_fnrh_settings')
    .select('mode, status, cpf_solicitante, secrets')
    .eq('property_id', propertyId)
    .maybeSingle()
  const secrets = (data?.secrets ?? {}) as Record<string, string>
  const usuario = secrets.usuario?.trim() || null
  const senha = secrets.senha?.trim() || null
  const cpf = (data?.cpf_solicitante as string | null) ?? null
  return {
    mode: (data?.mode as 'sandbox' | 'live') ?? 'sandbox',
    cpf,
    usuario,
    senha,
    usable: !!usuario && !!senha && !!cpf && data?.status !== 'disconnected',
  }
}

function headers(c: FnrhCreds, contentType = 'application/json'): Record<string, string> {
  const auth = Buffer.from(`${c.usuario ?? ''}:${c.senha ?? ''}`).toString('base64')
  return {
    Authorization: `Basic ${auth}`,
    cpf_solicitante: c.cpf ?? '',
    'Content-Type': contentType,
    Accept: 'application/json',
  }
}

function dados(json: unknown): Record<string, unknown> {
  if (json && typeof json === 'object') {
    const j = json as Record<string, unknown>
    if (j.dados && typeof j.dados === 'object') return j.dados as Record<string, unknown>
    return j
  }
  return {}
}

function statusAfter(situacao: string): 'checked_in' | 'checked_out' | 'sent' {
  if (situacao === 'CHECKIN_REALIZADO') return 'checked_in'
  if (situacao === 'CHECKOUT_REALIZADO') return 'checked_out'
  return 'sent'
}

async function applyResult(reservationId: string, result: Record<string, unknown>) {
  const svc = getServiceClient()
  const { error } = await svc.rpc('fnrh_apply_sync_result', { p_reservation_id: reservationId, p_result: result })
  if (error) throw new Error(`fnrh_apply_sync_result: ${error.message}`)
}

async function register(reservationId: string, built: BuiltPayload, creds: FnrhCreds): Promise<FnrhSyncOutcome> {
  const after = statusAfter(built.situacao)
  const request = {
    numero_reserva: built.payload.reserva.numero_reserva,
    hospedes: built.record_ids.length,
    situacao: built.situacao,
  }

  if (!creds.usable) {
    const govRes = built.gov_reservation_id ?? `demo-${randomUUID()}`
    await applyResult(reservationId, {
      ok: true,
      mode: 'simulated',
      action: 'register',
      gov_reservation_id: govRes,
      record_ids: built.record_ids,
      guests: built.record_ids.map((id) => ({ record_id: id, status: after, gov_guest_id: randomUUID(), gov_person_id: randomUUID() })),
      request,
    })
    return {
      ok: true,
      simulated: true,
      sent: built.record_ids.length,
      govReservationId: govRes,
      message: `${built.record_ids.length} ficha(s) registradas em modo demonstração. Conecte a FNRH para envio oficial.`,
    }
  }

  const base = BASE[creds.mode]
  const existing = built.gov_reservation_id && !built.gov_reservation_id.startsWith('demo-') ? built.gov_reservation_id : null

  if (!existing) {
    const res = await http(`${base}/hospedagem/registrar`, {
      method: 'POST',
      headers: headers(creds),
      body: JSON.stringify(built.payload),
    })
    if (res.networkError || res.status < 200 || res.status >= 300) {
      const msg = res.networkError ?? `HTTP ${res.status} · ${errorText(res.json, 'FNRH recusou o registro.')}`
      await applyResult(reservationId, { ok: false, mode: 'api', action: 'register', record_ids: built.record_ids, error: msg, request, response: res.json })
      return { ok: false, simulated: false, sent: 0, message: msg }
    }
    const d = dados(res.json)
    const reserva = (d.reserva ?? {}) as Record<string, unknown>
    const hospedes = Array.isArray(d.dados_hospedes) ? (d.dados_hospedes as Record<string, unknown>[]) : []
    const govRes = reserva.reserva_id ? String(reserva.reserva_id) : null
    const link = typeof reserva.link_precheckin === 'string' ? reserva.link_precheckin : null
    await applyResult(reservationId, {
      ok: true,
      mode: 'api',
      action: 'register',
      gov_reservation_id: govRes,
      precheckin_link: link,
      record_ids: built.record_ids,
      guests: built.record_ids.map((id, i) => {
        const h = hospedes[i] ?? {}
        const inner = (h.hospede ?? {}) as Record<string, unknown>
        return {
          record_id: id,
          status: after,
          gov_guest_id: h.hospede_id ? String(h.hospede_id) : null,
          gov_person_id: inner.pessoa_id ? String(inner.pessoa_id) : null,
        }
      }),
      request,
      response: { reserva_id: govRes, situacao: reserva.situacao_reserva_id ?? null },
    })
    return { ok: true, simulated: false, sent: built.record_ids.length, govReservationId: govRes, precheckinLink: link, message: `${built.record_ids.length} ficha(s) registradas na FNRH.` }
  }

  // Reserva já registrada: cadastra cada pessoa e vincula como hóspede.
  const guests: Record<string, unknown>[] = []
  for (let i = 0; i < built.record_ids.length; i++) {
    const g = built.payload.dados_hospede[i]
    const pessoa = await http(`${base}/pessoas`, {
      method: 'POST',
      headers: headers(creds),
      body: JSON.stringify({ pessoa: g.dados_pessoais }),
    })
    const pessoaId = dados(pessoa.json).pessoa_id
    if (pessoa.networkError || pessoa.status >= 300 || !pessoaId) {
      const msg = pessoa.networkError ?? `HTTP ${pessoa.status} · ${errorText(pessoa.json, 'FNRH recusou o cadastro da pessoa.')}`
      await applyResult(reservationId, { ok: false, mode: 'api', action: 'register', record_ids: [built.record_ids[i]], error: msg, request })
      continue
    }
    const vinc = await http(`${base}/reservas/${encodeURIComponent(existing)}/hospedes`, {
      method: 'POST',
      headers: headers(creds),
      body: JSON.stringify({
        pessoa_id: pessoaId,
        is_principal: g.is_principal,
        situacao_hospede_id: g.situacao_hospede,
        checkin_em: g.check_in_em || null,
        checkout_em: g.check_out_em || null,
        fnrh: g.dados_ficha,
      }),
    })
    const hospedeId = dados(vinc.json).hospede_id
    if (vinc.networkError || vinc.status >= 300) {
      const msg = vinc.networkError ?? `HTTP ${vinc.status} · ${errorText(vinc.json, 'FNRH recusou a vinculação.')}`
      await applyResult(reservationId, { ok: false, mode: 'api', action: 'register', record_ids: [built.record_ids[i]], error: msg, request })
      continue
    }
    guests.push({ record_id: built.record_ids[i], status: after, gov_guest_id: hospedeId ? String(hospedeId) : null, gov_person_id: String(pessoaId) })
  }
  if (guests.length) {
    await applyResult(reservationId, {
      ok: true,
      mode: 'api',
      action: 'register',
      gov_reservation_id: existing,
      record_ids: guests.map((g) => g.record_id),
      guests,
      request,
    })
  }
  const failed = built.record_ids.length - guests.length
  return {
    ok: failed === 0,
    simulated: false,
    sent: guests.length,
    govReservationId: existing,
    message: failed ? `${guests.length} enviada(s), ${failed} com erro.` : `${guests.length} ficha(s) adicionadas à reserva na FNRH.`,
  }
}

async function moveStay(reservationId: string, action: 'checkin' | 'checkout', creds: FnrhCreds): Promise<FnrhSyncOutcome> {
  const svc = getServiceClient()
  const { data: recs } = await svc
    .from('fnrh_records')
    .select('id, status, sync_mode, gov_reservation_id, gov_guest_id')
    .eq('reservation_id', reservationId)
    .not('gov_reservation_id', 'is', null)
  const eligible = (recs ?? []).filter((r) =>
    action === 'checkin' ? r.status === 'sent' : r.status === 'sent' || r.status === 'checked_in',
  )
  if (!eligible.length) {
    return { ok: false, simulated: false, sent: 0, message: action === 'checkin' ? 'Nenhuma ficha aguardando check-in.' : 'Nenhuma ficha aguardando check-out.' }
  }
  const govRes = String(eligible[0].gov_reservation_id)
  const ids = eligible.map((r) => r.id as string)
  const after = action === 'checkin' ? 'checked_in' : 'checked_out'
  const simulated = !creds.usable || govRes.startsWith('demo-') || eligible.every((r) => r.sync_mode !== 'api')

  if (simulated) {
    await applyResult(reservationId, {
      ok: true,
      mode: 'simulated',
      action,
      gov_reservation_id: govRes,
      record_ids: ids,
      guests: ids.map((id) => ({ record_id: id, status: after })),
      request: { action },
    })
    return { ok: true, simulated: true, sent: ids.length, govReservationId: govRes, message: `${action === 'checkin' ? 'Check-in' : 'Check-out'} informado em modo demonstração.` }
  }

  const res = await http(`${BASE[creds.mode]}/reservas/${encodeURIComponent(govRes)}/${action}`, {
    method: 'POST',
    headers: headers(creds, 'text/plain'),
    body: new Date().toISOString(),
  })
  if (res.networkError || res.status < 200 || res.status >= 300) {
    const msg = res.networkError ?? `HTTP ${res.status} · ${errorText(res.json, 'FNRH recusou a operação.')}`
    await applyResult(reservationId, { ok: false, mode: 'api', action, record_ids: ids, error: msg, request: { action } })
    return { ok: false, simulated: false, sent: 0, message: msg }
  }
  await applyResult(reservationId, {
    ok: true,
    mode: 'api',
    action,
    gov_reservation_id: govRes,
    record_ids: ids,
    guests: ids.map((id) => ({ record_id: id, status: after })),
    request: { action },
    response: res.json,
  })
  return { ok: true, simulated: false, sent: ids.length, govReservationId: govRes, message: `${action === 'checkin' ? 'Check-in' : 'Check-out'} informado à FNRH.` }
}

export async function syncFnrhReservation(reservationId: string, action: FnrhAction): Promise<FnrhSyncOutcome> {
  const svc = getServiceClient()
  const { data, error } = await svc.rpc('fnrh_build_payload', { p_reservation_id: reservationId, p_only_unsent: true })
  if (error || !data) return { ok: false, simulated: false, sent: 0, message: 'Reserva não encontrada.' }
  const built = data as BuiltPayload
  if (!built.ok) return { ok: false, simulated: false, sent: 0, message: 'Reserva não encontrada.' }
  const creds = await loadCreds(built.property_id)

  if (action === 'register') {
    if (!built.record_ids.length) {
      const pending = built.missing.length
      return {
        ok: false,
        simulated: !creds.usable,
        sent: 0,
        message: pending ? `${pending} ficha(s) incompleta(s). Complete os campos obrigatórios.` : 'Nenhuma ficha pronta para envio.',
      }
    }
    return register(reservationId, built, creds)
  }
  return moveStay(reservationId, action, creds)
}

export async function testFnrhConnection(propertyId: string): Promise<{ ok: boolean; message: string }> {
  const creds = await loadCreds(propertyId)
  const svc = getServiceClient()
  if (!creds.usuario || !creds.senha) return { ok: false, message: 'Informe usuário e senha da API FNRH.' }
  if (!creds.cpf) return { ok: false, message: 'Informe o CPF do solicitante.' }
  const res = await http(`${BASE[creds.mode]}/reservas?page_number=1`, { method: 'GET', headers: headers(creds) }, 10000)
  let result: { ok: boolean; message: string }
  if (res.networkError) result = { ok: false, message: res.networkError.replace('emissor', 'FNRH') }
  else if (res.status >= 200 && res.status < 300) result = { ok: true, message: 'Conexão com a FNRH Digital confirmada.' }
  else if (res.status === 401 || res.status === 403) result = { ok: false, message: 'Credenciais recusadas pela FNRH.' }
  else result = { ok: false, message: `FNRH respondeu HTTP ${res.status}.` }
  await svc.rpc('fnrh_settings_set_status', {
    p_property_id: propertyId,
    p_status: result.ok ? 'connected' : 'error',
    p_error: result.ok ? null : result.message,
  })
  return result
}
