/**
 * Adapters HTTP dos provedores de mensageria. SOMENTE servidor.
 *
 *   WhatsApp Cloud API  POST graph.facebook.com/v21.0/{phone_number_id}/messages
 *                       texto dentro da janela de 24h, template fora dela
 *   Resend              POST api.resend.com/emails
 *   Zenvia (SMS)        POST api.zenvia.com/v2/channels/sms/messages
 *
 * Cada adapter recebe a integração do hotel (credentials.server) e devolve
 * o ID da mensagem no provedor ou um erro legível. Nada aqui grava no banco.
 */
import 'server-only'
import type { PropertyIntegration } from '../credentials.server'

export const GRAPH_VERSION = 'v21.0'
const TIMEOUT_MS = 12000

export type AdapterResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; error: string; authError?: boolean; providerCode?: string }

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      cache: 'no-store',
    })
    const text = await res.text()
    let json: Record<string, unknown> | null = null
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null
    } catch {
      json = null
    }
    return { status: res.status, json }
  } finally {
    clearTimeout(t)
  }
}

function networkError(err: unknown): AdapterResult {
  const aborted = err instanceof Error && err.name === 'AbortError'
  return { ok: false, error: aborted ? 'Tempo esgotado ao contatar o provedor.' : 'Falha de rede ao contatar o provedor.' }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

// ─── WhatsApp Cloud API ───────────────────────────────────────────────

export type WhatsAppTemplate = { name: string; language?: string; variables?: string[] }

export async function sendWhatsApp(
  i: PropertyIntegration,
  msg: { to: string; body: string; template?: WhatsAppTemplate },
): Promise<AdapterResult> {
  const phoneNumberId = str(i.config.phone_number_id).trim()
  const token = i.secrets.access_token ?? ''
  if (!phoneNumberId || !token) return { ok: false, error: 'WhatsApp sem Phone number ID ou access token.' }

  const payload = msg.template
    ? {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: msg.to,
        type: 'template',
        template: {
          name: msg.template.name,
          language: { code: msg.template.language || 'pt_BR' },
          ...(msg.template.variables?.length
            ? {
                components: [
                  { type: 'body', parameters: msg.template.variables.map((text) => ({ type: 'text', text })) },
                ],
              }
            : {}),
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: msg.to,
        type: 'text',
        text: { preview_url: /https?:\/\//.test(msg.body), body: msg.body.slice(0, 4096) },
      }

  try {
    const { status, json } = await postJson(
      `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`,
      { Authorization: `Bearer ${token}` },
      payload,
    )
    const messages = (json?.messages ?? []) as Array<{ id?: string }>
    if (status >= 200 && status < 300 && messages[0]?.id) return { ok: true, providerMessageId: messages[0].id }

    const err = (json?.error ?? {}) as { message?: string; code?: number; error_data?: { details?: string } }
    const code = err.code != null ? String(err.code) : undefined
    if (code === '131047') {
      return { ok: false, providerCode: code, error: 'Fora da janela de 24h do WhatsApp (131047). Use um template aprovado.' }
    }
    if (code === '132001') {
      return { ok: false, providerCode: code, error: 'Template não encontrado ou não aprovado na Meta (132001).' }
    }
    if (status === 401 || code === '190') {
      return { ok: false, providerCode: code, authError: true, error: 'Token do WhatsApp recusado pela Meta.' }
    }
    const detail = err.error_data?.details || err.message || `HTTP ${status}`
    return { ok: false, providerCode: code, error: `WhatsApp recusou o envio: ${detail}`.slice(0, 300) }
  } catch (e) {
    return networkError(e)
  }
}

// ─── Resend ───────────────────────────────────────────────────────────

export async function sendResendEmail(
  i: PropertyIntegration,
  msg: { to: string; toName?: string; subject: string; html: string; text: string; fromNameFallback: string; idempotencyKey: string },
): Promise<AdapterResult> {
  const apiKey = i.secrets.api_key ?? ''
  const fromEmail = str(i.config.from_email).trim()
  if (!apiKey || !fromEmail) return { ok: false, error: 'Resend sem API key ou e-mail do remetente.' }
  const fromName = (str(i.config.from_name).trim() || msg.fromNameFallback).replace(/[<>"]/g, '')
  const to = msg.toName ? `${msg.toName.replace(/[<>"]/g, '')} <${msg.to}>` : msg.to

  try {
    const { status, json } = await postJson(
      'https://api.resend.com/emails',
      { Authorization: `Bearer ${apiKey}`, 'Idempotency-Key': msg.idempotencyKey },
      {
        from: `${fromName} <${fromEmail}>`,
        to: [to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        reply_to: fromEmail,
        tags: [{ name: 'source', value: 'mobius_inbox' }],
      },
    )
    const id = str(json?.id)
    if (status >= 200 && status < 300 && id) return { ok: true, providerMessageId: id }
    if (status === 401 || status === 403) {
      return { ok: false, authError: true, error: 'API key do Resend recusada.' }
    }
    const detail = str(json?.message) || `HTTP ${status}`
    return { ok: false, error: `Resend recusou o envio: ${detail}`.slice(0, 300) }
  } catch (e) {
    return networkError(e)
  }
}

// ─── Zenvia SMS ───────────────────────────────────────────────────────

export async function sendZenviaSms(
  i: PropertyIntegration,
  msg: { to: string; body: string },
): Promise<AdapterResult> {
  const token = i.secrets.api_token ?? ''
  if (!token) return { ok: false, error: 'Zenvia sem X-API-TOKEN.' }
  const from = str(i.config.from).trim() || 'MOBIUS'

  try {
    const { status, json } = await postJson(
      'https://api.zenvia.com/v2/channels/sms/messages',
      { 'X-API-TOKEN': token },
      { from, to: msg.to, contents: [{ type: 'text', text: msg.body.slice(0, 1000) }] },
    )
    const id = str(json?.id)
    if (status >= 200 && status < 300 && id) return { ok: true, providerMessageId: id }
    if (status === 401 || status === 403) return { ok: false, authError: true, error: 'Token da Zenvia recusado.' }
    const detail = str(json?.message) || `HTTP ${status}`
    return { ok: false, error: `Zenvia recusou o envio: ${detail}`.slice(0, 300) }
  } catch (e) {
    return networkError(e)
  }
}
