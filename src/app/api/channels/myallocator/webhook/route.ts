/**
 * POST /api/channels/myallocator/webhook
 *
 * Booking notifications do MyAllocator (nova, modificada, cancelada).
 * Assinatura HMAC-SHA256 do corpo cru com MYALLOCATOR_VENDOR_PASSWORD no
 * header X-Signature — obrigatória fora do desenvolvimento local.
 *
 * A gravação usa channel_ingest_booking (só service role): idempotente por
 * booking do channel manager e por (canal, external_ref); modificação e
 * cancelamento atualizam a reserva; overbooking é gravado e sinalizado.
 * (Antes chamava import_external_reservation, que exige auth.uid() e
 * falhava em 100% das entregas.)
 */
import { handleChannelWebhook } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return handleChannelWebhook('myallocator', request)
}
