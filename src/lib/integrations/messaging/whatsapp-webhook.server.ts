/**
 * Webhook da WhatsApp Cloud API — verificação e processamento. SOMENTE servidor.
 *
 *   GET  hub.mode=subscribe & hub.verify_token & hub.challenge
 *        → token comparado com o verify_token salvo por hotel
 *          (ou WHATSAPP_VERIFY_TOKEN da plataforma).
 *   POST X-Hub-Signature-256: sha256=<HMAC-SHA256(app_secret, corpo bruto)>
 *        → propriedade resolvida pelo metadata.phone_number_id de cada
 *          mudança; assinatura validada com o app_secret DAQUELE hotel
 *          (fallback WHATSAPP_APP_SECRET). Sem segredo → rejeita.
 *        → value.messages[] viram mensagens recebidas na inbox;
 *          value.statuses[] atualizam o status de entrega.
 */
import 'server-only'
import { createHmac, timingSafeEqual } from 'crypto'
import { getServiceClient } from '@/lib/supabase'
import { getPropertyIntegration } from '../credentials.server'

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret) return false
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex')}`
  return safeEqual(header.trim().toLowerCase(), expected)
}

/** Confere o verify_token da assinatura do webhook (GET). */
export async function verifyToken(token: string): Promise<boolean> {
  if (!token) return false
  const platform = process.env.WHATSAPP_VERIFY_TOKEN
  if (platform && safeEqual(token, platform)) return true
  try {
    const { data } = await getServiceClient()
      .from('property_integrations')
      .select('secrets')
      .eq('kind', 'messaging_whatsapp')
    return (data ?? []).some((row) => {
      const v = (row.secrets as Record<string, string> | null)?.verify_token
      return typeof v === 'string' && v.length > 0 && safeEqual(token, v)
    })
  } catch {
    return false
  }
}

type WaContact = { wa_id?: string; profile?: { name?: string } }
type WaMessage = {
  from?: string
  id?: string
  timestamp?: string
  type?: string
  text?: { body?: string }
  button?: { text?: string }
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }
  image?: { caption?: string; id?: string }
  video?: { caption?: string; id?: string }
  document?: { caption?: string; filename?: string; id?: string }
  audio?: { id?: string }
  sticker?: { id?: string }
  location?: { name?: string; address?: string; latitude?: number; longitude?: number }
  contacts?: Array<{ name?: { formatted_name?: string } }>
  reaction?: { emoji?: string; message_id?: string }
}
type WaStatus = {
  id?: string
  status?: string
  timestamp?: string
  recipient_id?: string
  errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>
}
type WaValue = {
  messaging_product?: string
  metadata?: { phone_number_id?: string; display_phone_number?: string }
  contacts?: WaContact[]
  messages?: WaMessage[]
  statuses?: WaStatus[]
}
export type WaPayload = {
  object?: string
  entry?: Array<{ id?: string; changes?: Array<{ field?: string; value?: WaValue }> }>
}

function messageText(m: WaMessage): { body: string; media?: string } {
  switch (m.type) {
    case 'text':
      return { body: m.text?.body ?? '' }
    case 'button':
      return { body: m.button?.text ?? '' }
    case 'interactive':
      return { body: m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '' }
    case 'image':
      return { body: ['[imagem]', m.image?.caption].filter(Boolean).join(' '), media: m.image?.id }
    case 'video':
      return { body: ['[vídeo]', m.video?.caption].filter(Boolean).join(' '), media: m.video?.id }
    case 'document':
      return {
        body: ['[documento]', m.document?.filename, m.document?.caption].filter(Boolean).join(' '),
        media: m.document?.id,
      }
    case 'audio':
      return { body: '[áudio]', media: m.audio?.id }
    case 'sticker':
      return { body: '[figurinha]', media: m.sticker?.id }
    case 'location': {
      const l = m.location
      const label = [l?.name, l?.address].filter(Boolean).join(' · ')
      return { body: `[localização] ${label || `${l?.latitude ?? ''}, ${l?.longitude ?? ''}`}`.trim() }
    }
    case 'contacts':
      return { body: `[contato] ${m.contacts?.[0]?.name?.formatted_name ?? ''}`.trim() }
    default:
      return { body: '[mensagem não suportada]' }
  }
}

function tsToIso(ts?: string): string {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString()
}

export type WebhookResult = {
  verified: boolean
  received: number
  statuses: number
  /** Mudanças de número sem hotel cadastrado (ignoradas). */
  unknown: number
  /** Mudanças de hotel conhecido com assinatura inválida. */
  invalidSignature: number
}

/**
 * Processa um POST do webhook. Só mudanças cujo phone_number_id pertence a
 * um hotel cujo app_secret valida a assinatura são aplicadas.
 */
export async function processWhatsAppWebhook(rawBody: string, signature: string | null): Promise<WebhookResult> {
  const out: WebhookResult = { verified: false, received: 0, statuses: 0, unknown: 0, invalidSignature: 0 }
  let payload: WaPayload
  try {
    payload = JSON.parse(rawBody) as WaPayload
  } catch {
    return out
  }
  if (payload.object !== 'whatsapp_business_account') return out

  const svc = getServiceClient()
  // phone_number_id → propriedade verificada | 'unknown' | 'invalid'
  const verdicts = new Map<string, string>()

  const resolve = async (pnid: string): Promise<string> => {
    const cached = verdicts.get(pnid)
    if (cached) return cached
    let verdict = 'unknown'
    const { data } = await svc.rpc('inbox_whatsapp_property', { p_phone_number_id: pnid })
    const candidate = typeof data === 'string' && data ? data : null
    if (candidate) {
      const integration = await getPropertyIntegration(candidate, 'messaging_whatsapp')
      const secret = integration?.secrets.app_secret || process.env.WHATSAPP_APP_SECRET || ''
      verdict = verifySignature(rawBody, signature, secret) ? candidate : 'invalid'
    }
    verdicts.set(pnid, verdict)
    return verdict
  }

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field && change.field !== 'messages') continue
      const value = change.value
      const pnid = value?.metadata?.phone_number_id
      if (!value || !pnid) continue
      const verdict = await resolve(pnid)
      if (verdict === 'unknown' || verdict === 'invalid') {
        if (verdict === 'unknown') out.unknown += 1
        else out.invalidSignature += 1
        continue
      }
      const propertyId = verdict
      out.verified = true

      const names = new Map<string, string>()
      for (const c of value.contacts ?? []) if (c.wa_id && c.profile?.name) names.set(c.wa_id, c.profile.name)

      for (const m of value.messages ?? []) {
        if (!m.from || !m.id || m.type === 'reaction') continue
        const { body, media } = messageText(m)
        const { error } = await svc.rpc('inbox_log_inbound', {
          p_property_id: propertyId,
          p_channel: 'whatsapp',
          p_phone: `+${m.from}`,
          p_email: null,
          p_name: names.get(m.from) ?? null,
          p_body: body,
          p_subject: null,
          p_provider: 'meta_cloud',
          p_provider_message_id: m.id,
          p_received_at: tsToIso(m.timestamp),
          p_metadata: { type: m.type ?? 'unknown', ...(media ? { media_id: media } : {}), phone_number_id: pnid },
        })
        if (error) console.error('[whatsapp-webhook] inbound:', error.message)
        else out.received += 1
      }

      for (const s of value.statuses ?? []) {
        if (!s.id || !s.status || !['sent', 'delivered', 'read', 'failed'].includes(s.status)) continue
        const err = s.errors?.[0]
        const errorText = err
          ? `${err.title ?? err.message ?? 'Falha na entrega'}${err.code ? ` (${err.code})` : ''}${err.error_data?.details ? ` · ${err.error_data.details}` : ''}`
          : null
        const { error } = await svc.rpc('inbox_apply_status', {
          p_provider: 'meta_cloud',
          p_provider_message_id: s.id,
          p_status: s.status,
          p_error: errorText,
          p_at: tsToIso(s.timestamp),
        })
        if (error) console.error('[whatsapp-webhook] status:', error.message)
        else out.statuses += 1
      }
    }
  }
  return out
}
