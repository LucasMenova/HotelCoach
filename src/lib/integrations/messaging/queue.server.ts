/**
 * Despacho da fila automática (reservation_communications status='queued',
 * criada pelo cron diário: pré-chegada D-3/D-1, pesquisa pós-estadia…).
 * SOMENTE servidor.
 *
 * Regras:
 *   • Canal sem credenciais → a linha continua 'queued' (comportamento
 *     anterior: aparece no detalhe da reserva e a recepção dispara pelo
 *     botão do WhatsApp). Nada é simulado na fila automática.
 *   • WhatsApp: usa o template aprovado associado ao tipo da mensagem
 *     (communication_templates.provider_template_name para o mesmo kind);
 *     sem template, só envia texto se a janela de 24h estiver aberta.
 *   • Se o WhatsApp não puder ser usado e houver e-mail conectado, envia
 *     por e-mail (modelo de e-mail do mesmo kind, ou o texto da fila).
 *   • Cada envio passa por sendGuestMessageAs com communicationId, que
 *     atualiza a linha da fila e registra a mensagem na inbox.
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import { fillTemplate, normalizePhone, templateVariables, type TemplateContext } from './contact'
import { getMessagingStatus, sendGuestMessageAs, type GuestMessageInput } from './server'
import type { InboxChannel } from './types'

const AUTO_KINDS = [
  'pre_arrival_d3',
  'pre_arrival_d1',
  'pre_checkin_link',
  'in_house_welcome',
  'post_stay_survey',
  'post_stay_thanks',
]

const DEFAULT_SUBJECT: Record<string, string> = {
  pre_arrival_d3: 'Sua chegada em 3 dias · {{hotel_name}}',
  pre_arrival_d1: 'Te esperamos amanhã · {{hotel_name}}',
  pre_checkin_link: 'Pré-check-in · {{hotel_name}}',
  in_house_welcome: 'Bem-vindo ao {{hotel_name}}',
  post_stay_survey: 'Como foi sua estadia · {{hotel_name}}',
  post_stay_thanks: 'Obrigado pela estadia · {{hotel_name}}',
}

const CLAIM_TTL_MS = 30 * 60 * 1000

export type DispatchSummary = {
  considered: number
  sent: number
  failed: number
  kept_queued_not_configured: number
  kept_queued_window_closed: number
  errors: string[]
}

type QueueRow = {
  id: string
  property_id: string
  reservation_id: string | null
  guest_id: string | null
  kind: string
  channel: string
  recipient: string
  subject: string | null
  content: string
  metadata: Record<string, unknown> | null
}

type TemplateRow = {
  kind: string
  channel: string
  subject: string | null
  body: string
  provider_template_name: string | null
  provider_template_language: string | null
}

type PropertyCtx = {
  hotelName: string
  live: Record<InboxChannel, boolean>
  templates: Map<string, TemplateRow>
}

type Attempt = {
  channel: InboxChannel
  body: string
  subject?: string
  template?: GuestMessageInput['template']
  /** Texto livre no WhatsApp: só com janela de 24h aberta. */
  needsWindow?: boolean
}

function firstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/\S+/)
  return m ? m[0].replace(/[.,;)]+$/, '') : null
}

export async function dispatchQueuedCommunications(
  opts: { propertyId?: string; limit?: number; sinceHours?: number } = {},
): Promise<DispatchSummary> {
  const summary: DispatchSummary = {
    considered: 0,
    sent: 0,
    failed: 0,
    kept_queued_not_configured: 0,
    kept_queued_window_closed: 0,
    errors: [],
  }
  const svc = getServiceClient()
  const since = new Date(Date.now() - (opts.sinceHours ?? 72) * 60 * 60 * 1000).toISOString()

  let query = svc
    .from('reservation_communications')
    .select('id, property_id, reservation_id, guest_id, kind, channel, recipient, subject, content, metadata')
    .eq('status', 'queued')
    .in('kind', AUTO_KINDS)
    .gte('created_at', since)
    .order('created_at', { ascending: true })
    .limit(opts.limit ?? 100)
  if (opts.propertyId) query = query.eq('property_id', opts.propertyId)

  const { data: rows, error } = await query
  if (error) {
    summary.errors.push(`fila: ${error.message}`)
    return summary
  }

  const ctxCache = new Map<string, PropertyCtx>()
  const propertyCtx = async (propertyId: string): Promise<PropertyCtx> => {
    const cached = ctxCache.get(propertyId)
    if (cached) return cached
    const [status, prop, tpl] = await Promise.all([
      getMessagingStatus(propertyId),
      svc.from('properties').select('name').eq('id', propertyId).maybeSingle(),
      svc
        .from('communication_templates')
        .select('kind, channel, subject, body, provider_template_name, provider_template_language')
        .eq('property_id', propertyId)
        .eq('active', true),
    ])
    const templates = new Map<string, TemplateRow>()
    for (const t of (tpl.data ?? []) as TemplateRow[]) {
      const key = `${t.kind}:${t.channel}`
      // prioriza o modelo com template aprovado
      if (!templates.has(key) || t.provider_template_name) templates.set(key, t)
    }
    const live = (c: InboxChannel) => status.channels[c].live && !status.channels[c].unsupported
    const ctx: PropertyCtx = {
      hotelName: (prop.data?.name as string | undefined) ?? 'Hotel',
      live: { whatsapp: live('whatsapp'), email: live('email'), sms: live('sms') },
      templates,
    }
    ctxCache.set(propertyId, ctx)
    return ctx
  }

  for (const row of (rows ?? []) as QueueRow[]) {
    summary.considered += 1
    try {
      const claimedAt = row.metadata?.dispatch_claimed_at
      if (typeof claimedAt === 'string' && Date.now() - new Date(claimedAt).getTime() < CLAIM_TTL_MS) continue

      const p = await propertyCtx(row.property_id)
      if (!p.live.whatsapp && !p.live.email && !p.live.sms) {
        summary.kept_queued_not_configured += 1
        continue
      }

      const { data: res } = row.reservation_id
        ? await svc
            .from('reservations')
            .select('confirmation_code, check_in_date, check_out_date, hotel_guests:primary_guest_id (full_name, phone, email)')
            .eq('id', row.reservation_id)
            .maybeSingle()
        : { data: null }
      const guestRaw = (res as { hotel_guests?: unknown } | null)?.hotel_guests
      const guest = (Array.isArray(guestRaw) ? guestRaw[0] : guestRaw) as
        | { full_name: string | null; phone: string | null; email: string | null }
        | null
        | undefined
      const phone = guest?.phone ?? (row.channel !== 'email' ? row.recipient : null)
      const email = guest?.email ?? (row.channel === 'email' ? row.recipient : null)
      const link = firstUrl(row.content)
      const tctx: TemplateContext = {
        guestName: guest?.full_name ?? null,
        hotelName: p.hotelName,
        checkIn: (res as { check_in_date?: string } | null)?.check_in_date ?? null,
        checkOut: (res as { check_out_date?: string } | null)?.check_out_date ?? null,
        reservationCode: (res as { confirmation_code?: string } | null)?.confirmation_code ?? null,
        checkinLink: row.kind.startsWith('pre_') ? link : null,
        surveyLink: row.kind.startsWith('post_stay') ? link : null,
      }

      const attempts: Attempt[] = []
      const addWhatsApp = () => {
        if (!p.live.whatsapp || !normalizePhone(phone)) return
        const t = p.templates.get(`${row.kind}:whatsapp`)
        if (t?.provider_template_name) {
          attempts.push({
            channel: 'whatsapp',
            body: fillTemplate(t.body, tctx),
            template: {
              name: t.provider_template_name,
              language: t.provider_template_language ?? 'pt_BR',
              variables: templateVariables(t.body, tctx),
            },
          })
        } else {
          attempts.push({ channel: 'whatsapp', body: row.content, needsWindow: true })
        }
      }
      const addEmail = () => {
        if (!p.live.email || !email) return
        const t = p.templates.get(`${row.kind}:email`)
        attempts.push({
          channel: 'email',
          subject: fillTemplate(t?.subject || row.subject || DEFAULT_SUBJECT[row.kind] || '{{hotel_name}}', tctx),
          body: t ? fillTemplate(t.body, tctx) : row.content,
        })
      }
      const addSms = () => {
        if (p.live.sms && normalizePhone(phone)) attempts.push({ channel: 'sms', body: row.content })
      }
      if (row.channel === 'email') { addEmail(); addWhatsApp() }
      else if (row.channel === 'sms') { addSms(); addWhatsApp(); addEmail() }
      else { addWhatsApp(); addEmail(); addSms() }

      if (!attempts.length) {
        summary.kept_queued_not_configured += 1
        continue
      }

      // Reserva a linha (evita envio duplo se o cron rodar em paralelo).
      const claim = new Date().toISOString()
      const { data: claimed } = await svc
        .from('reservation_communications')
        .update({ metadata: { ...(row.metadata ?? {}), dispatch_claimed_at: claim } })
        .eq('id', row.id)
        .eq('status', 'queued')
        .select('id')
      if (!claimed?.length) continue

      let done = false
      let windowBlocked = false
      for (const a of attempts) {
        if (a.needsWindow) {
          const key = normalizePhone(phone)
          const { data: conv } = await svc
            .from('inbox_conversations')
            .select('last_inbound_at')
            .eq('property_id', row.property_id)
            .eq('channel', 'whatsapp')
            .eq('contact_key', key ?? '')
            .maybeSingle()
          const at = conv?.last_inbound_at ? new Date(conv.last_inbound_at as string).getTime() : 0
          if (at <= Date.now() - 24 * 60 * 60 * 1000) {
            windowBlocked = true
            continue
          }
        }
        const r = await sendGuestMessageAs(
          row.property_id,
          {
            channel: a.channel,
            to: { phone: phone ?? undefined, email: email ?? undefined, name: guest?.full_name ?? undefined },
            subject: a.subject,
            body: a.body,
            template: a.template,
            reservationId: row.reservation_id ?? undefined,
            guestId: row.guest_id ?? undefined,
          },
          { communicationId: row.id, kind: row.kind, requireLive: true },
        )
        if (r.ok) {
          summary.sent += 1
          done = true
          break
        }
        if (r.code === 'provider_error') {
          summary.failed += 1
          done = true
          break
        }
        // invalid / not_configured: tenta o próximo canal
      }

      if (!done) {
        if (windowBlocked) summary.kept_queued_window_closed += 1
        else summary.kept_queued_not_configured += 1
        await svc
          .from('reservation_communications')
          .update({
            metadata: {
              ...(row.metadata ?? {}),
              dispatch_note: windowBlocked
                ? 'WhatsApp fora da janela de 24h e sem template aprovado para este tipo.'
                : 'Nenhum canal conectado com contato do hóspede.',
            },
          })
          .eq('id', row.id)
          .eq('status', 'queued')
      }
    } catch (e) {
      summary.errors.push(`${row.id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return summary
}
