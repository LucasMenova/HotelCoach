/**
 * Catálogo da API pública v1 — compartilhado entre servidor (rotas
 * /api/v1, despacho de webhooks) e painel /manager/developers.
 *
 * Espelha as listas do banco (migration 111): api_public_scopes() e
 * webhook_public_events(). Ao adicionar um item aqui, adicione lá também.
 */

export const API_VERSION = '2026-11-01'

export const API_SCOPES = [
  { id: 'availability:read', label: 'Disponibilidade', description: 'Ler quartos livres e menor preço por dia.' },
  { id: 'rates:read', label: 'Tarifas', description: 'Ler planos tarifários e preços diários.' },
  { id: 'rooms:read', label: 'Quartos', description: 'Ler quartos, tipos e status de governança.' },
  { id: 'reservations:read', label: 'Reservas · leitura', description: 'Listar e consultar reservas.' },
  { id: 'reservations:write', label: 'Reservas · escrita', description: 'Criar reservas (Idempotency-Key obrigatório).' },
  { id: 'guests:read', label: 'Hóspedes', description: 'Ler cadastro de hóspedes, inclusive contato (dado pessoal, LGPD).' },
] as const

export type ApiScope = (typeof API_SCOPES)[number]['id']

export const WEBHOOK_EVENTS = [
  { type: 'reservation.created', group: 'Reservas', description: 'Reserva criada no PMS, na API ou importada de canal.' },
  { type: 'reservation.updated', group: 'Reservas', description: 'Datas, valores, confirmação, promoção ou pacote alterados.' },
  { type: 'reservation.cancelled', group: 'Reservas', description: 'Reserva cancelada.' },
  { type: 'reservation.no_show', group: 'Reservas', description: 'Hóspede não compareceu.' },
  { type: 'guest.checked_in', group: 'Estadia', description: 'Check-in realizado.' },
  { type: 'guest.checked_out', group: 'Estadia', description: 'Check-out realizado.' },
  { type: 'guest.created', group: 'Hóspedes', description: 'Novo hóspede cadastrado.' },
  { type: 'guest.updated', group: 'Hóspedes', description: 'Cadastro do hóspede alterado.' },
  { type: 'payment.paid', group: 'Financeiro', description: 'Pagamento confirmado (gateway online ou recepção).' },
  { type: 'payment.refunded', group: 'Financeiro', description: 'Pagamento estornado, total ou parcialmente.' },
  { type: 'payment.failed', group: 'Financeiro', description: 'Cobrança online recusada ou com erro no gateway.' },
  { type: 'folio.closed', group: 'Financeiro', description: 'Conta do hóspede fechada.' },
  { type: 'room.status_changed', group: 'Governança', description: 'Status do quarto ou da governança alterado.' },
] as const

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number]['type']

export const SIGNATURE_HEADER = 'X-Mobius-Signature'

/** Janela de tolerância sugerida aos integradores para o timestamp da assinatura. */
export const SIGNATURE_TOLERANCE_SECONDS = 300

export const WEBHOOK_TIMEOUT_MS = 10_000
