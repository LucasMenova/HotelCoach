/**
 * POST /api/channels/channex/webhook
 *
 * Webhook do Channex (evento `booking` e `non_acked_booking`). O corpo traz
 * só { booking_id, revision_id, property_id }: buscamos as revisões no feed
 * (/booking_revisions/feed), gravamos via channel_ingest_booking e damos ack.
 *
 * Autenticação: header `x-mobius-webhook-token` configurado no webhook do
 * Channex, comparado com o token do hotel (Integrações › Channel manager ›
 * webhook_token) ou CHANNEX_WEBHOOK_TOKEN da plataforma.
 */
import { handleChannelWebhook } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return handleChannelWebhook('channex', request)
}
