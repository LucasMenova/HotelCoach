/**
 * Especificação OpenAPI 3.1 da API pública v1 do Mobius Hotel.
 *
 * Fonte única: servida em /api/v1/openapi.json e renderizada na aba
 * Documentação de /manager/developers. Sem dependências de servidor —
 * pode ser importada em componentes client.
 */
import { API_SCOPES, API_VERSION, SIGNATURE_HEADER, WEBHOOK_EVENTS } from './catalog'

type Json = Record<string, unknown>

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

const errorResponses = (...codes: number[]): Json => {
  const desc: Record<number, string> = {
    400: 'Parâmetro ausente ou inválido.',
    401: 'Chave ausente, inválida, revogada ou expirada.',
    403: 'A chave não tem o escopo exigido.',
    404: 'Recurso não encontrado neste hotel.',
    409: 'Conflito de inventário ou de referência externa.',
    422: 'Regra de negócio violada (estadia mínima, ocupação, antecedência…).',
    429: 'Limite por minuto atingido. Respeite Retry-After.',
  }
  return Object.fromEntries(
    codes.map((c) => [String(c), { description: desc[c] ?? 'Erro.', content: { 'application/json': { schema: ref('Error') } } }]),
  )
}

const listOf = (item: string, example: unknown): Json => ({
  type: 'object',
  required: ['object', 'data', 'has_more', 'next_cursor'],
  properties: {
    object: { const: 'list' },
    url: { type: 'string' },
    data: { type: 'array', items: ref(item) },
    has_more: { type: 'boolean' },
    next_cursor: { type: ['string', 'null'], description: 'Envie em `cursor` para a próxima página.' },
  },
  example,
})

const paginationParams = [
  { $ref: '#/components/parameters/limit' },
  { $ref: '#/components/parameters/cursor' },
]

const exampleReservation = {
  id: 's95-r-fut-01',
  object: 'reservation',
  confirmation_code: 'MH0042',
  status: 'confirmed',
  channel: 'direct',
  external_ref: 'SITE-2026-0042',
  check_in: '2026-12-10',
  check_out: '2026-12-12',
  nights: 2,
  adults: 2,
  children: 0,
  currency: 'BRL',
  amounts: { subtotal: 1100.0, tax: 0, extras: 0, discount: 0, total: 1100.0 },
  payment_status: 'unpaid',
  arrival_time_estimate: '16:30:00',
  special_requests: 'Andar alto, se possível.',
  source: 'api',
  guest: { id: 'hg-ana', name: 'Ana Beatriz Moura', email: 'ana.moura@exemplo.com.br', phone: '+55 11 98888-1234', nationality: 'BR' },
  rooms: [
    {
      id: 'ri-7f3a91',
      status: 'pending',
      room_type: { id: 'rt-dlx', code: 'DLX', name: 'Deluxe' },
      room: null,
      rate_plan: { id: 'rp-bar', code: 'BAR', name: 'Tarifa flexível' },
      check_in: '2026-12-10',
      check_out: '2026-12-12',
      adults: 2,
      children: 0,
      total: 1100.0,
      nightly: [
        { date: '2026-12-10', price: 550.0 },
        { date: '2026-12-11', price: 550.0 },
      ],
    },
  ],
  created_at: '2026-11-30T14:02:11.482Z',
  updated_at: '2026-11-30T14:02:11.482Z',
  confirmed_at: '2026-11-30T14:02:11.482Z',
  checked_in_at: null,
  checked_out_at: null,
  cancelled_at: null,
  cancellation_reason: null,
  livemode: true,
}

const exampleGuest = {
  id: 'hg-s95-04',
  object: 'guest',
  name: 'Jonathan Pierce',
  email: 'jpierce@exemplo.com',
  phone: '+1 212 555 0101',
  nationality: 'US',
  city: 'Nova York',
  state: null,
  country: 'US',
  document: { type: 'passport', country: 'US', masked: '***4821' },
  marketing_opt_in: false,
  loyalty_tier: 'gold',
  tags: ['vip'],
  incognito: false,
  created_at: '2026-11-15T18:00:59.519Z',
  updated_at: '2026-11-30T18:00:59.519Z',
}

const exampleRoom = {
  id: 'rm-201',
  object: 'room',
  number: '201',
  floor: '2',
  status: 'available',
  housekeeping_status: 'clean',
  active: true,
  room_type: { id: 'rt-dlx', code: 'DLX', name: 'Deluxe', max_occupancy: 3, default_price: 550.0 },
  last_cleaned_at: '2026-11-30T11:40:00Z',
  updated_at: '2026-11-30T11:40:00Z',
}

export function buildOpenApiSpec(serverUrl: string): Json {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Mobius Hotel API',
      version: API_VERSION,
      summary: 'API pública do PMS Mobius Hotel para motores de reserva, CRMs, BI e parceiros.',
      description: [
        'Autentique com `Authorization: Bearer <chave>`. Chaves `mh_live_…` operam dados reais;',
        'chaves `mh_test_…` leem os dados do hotel e **simulam** escrita (POST valida, precifica e',
        'devolve a reserva com `livemode: false`, sem gravar nem disparar webhooks).',
        '',
        'Erros usam um envelope único `{ "error": { "type", "code", "message", "param", "request_id" } }`.',
        'Listas usam paginação por cursor (`limit` + `cursor` → `next_cursor`).',
        'POST exige `Idempotency-Key`: repetir a mesma chave com o mesmo corpo devolve a resposta',
        'original (header `Idempotent-Replayed: true`) por 24 horas.',
        '',
        'Contato e documento do hóspede são dados pessoais (LGPD): só aparecem para chaves com',
        '`guests:read`. Documentos voltam sempre mascarados.',
      ].join('\n'),
    },
    servers: [{ url: serverUrl, description: 'Produção' }],
    security: [{ bearerAuth: [] }],
    tags: [
      { name: 'Disponibilidade' },
      { name: 'Tarifas' },
      { name: 'Quartos' },
      { name: 'Reservas' },
      { name: 'Hóspedes' },
    ],
    paths: {
      '/availability': {
        get: {
          operationId: 'getAvailability',
          tags: ['Disponibilidade'],
          summary: 'Disponibilidade por tipo de quarto e dia',
          description:
            'Quartos livres, ocupados e menor preço vendável por dia. Considera reservas ainda sem quarto atribuído. Intervalo inclusivo de até 92 dias (padrão: hoje + 30).',
          'x-mobius-scope': 'availability:read',
          parameters: [
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-12-10', description: 'Primeiro dia (padrão: hoje).' },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-12-12', description: 'Último dia, inclusivo.' },
            { name: 'room_type_id', in: 'query', schema: { type: 'string' }, example: 'rt-dlx' },
          ],
          responses: {
            '200': {
              description: 'Grade de disponibilidade.',
              content: {
                'application/json': {
                  schema: ref('Availability'),
                  example: {
                    object: 'availability',
                    property_id: 'hc-demo-01',
                    from: '2026-12-10',
                    to: '2026-12-11',
                    currency: 'BRL',
                    room_types: [
                      {
                        id: 'rt-dlx', code: 'DLX', name: 'Deluxe', max_occupancy: 3, max_adults: 2, max_children: 1, default_price: 550.0,
                        days: [
                          { date: '2026-12-10', total_rooms: 4, booked: 1, available: 3, min_price: 550.0, stop_sell: false, closed_to_arrival: false, bookable: true },
                          { date: '2026-12-11', total_rooms: 4, booked: 4, available: 0, min_price: 590.0, stop_sell: false, closed_to_arrival: false, bookable: false },
                        ],
                      },
                    ],
                  },
                },
              },
            },
            ...errorResponses(400, 401, 403, 429),
          },
        },
      },
      '/rates': {
        get: {
          operationId: 'listRates',
          tags: ['Tarifas'],
          summary: 'Planos tarifários com preços diários',
          description:
            'Para cada plano ativo, preço por tipo de quarto e dia. `source: default` indica que não há tarifa cadastrada e vale o preço base do tipo de quarto.',
          'x-mobius-scope': 'rates:read',
          parameters: [
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-12-10' },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-12-11' },
            { name: 'rate_plan_id', in: 'query', schema: { type: 'string' }, example: 'rp-bar' },
            { name: 'room_type_id', in: 'query', schema: { type: 'string' }, example: 'rt-dlx' },
          ],
          responses: {
            '200': {
              description: 'Planos com tarifas.',
              content: {
                'application/json': {
                  schema: listOf('RatePlan', undefined),
                  example: {
                    object: 'list', url: '/api/v1/rates', has_more: false, next_cursor: null,
                    data: [{
                      id: 'rp-bar', object: 'rate_plan', code: 'BAR', name: 'Tarifa flexível', description: null, meal_plan: 'cp',
                      refundable: true, min_los: 1, max_los: null, advance_purchase_days: 0, currency: 'BRL', valid_from: null, valid_to: null,
                      rates: [{ room_type_id: 'rt-dlx', room_type_code: 'DLX', date: '2026-12-10', price: 590.0, source: 'rate', stop_sell: false, closed_to_arrival: false, closed_to_departure: false, min_los: 1, max_los: null, allotment: null }],
                    }],
                  },
                },
              },
            },
            ...errorResponses(400, 401, 403, 429),
          },
        },
      },
      '/rooms': {
        get: {
          operationId: 'listRooms',
          tags: ['Quartos'],
          summary: 'Quartos e status de governança',
          'x-mobius-scope': 'rooms:read',
          parameters: [
            ...paginationParams,
            { name: 'room_type_id', in: 'query', schema: { type: 'string' }, example: 'rt-dlx' },
            {
              name: 'status', in: 'query', example: 'available',
              schema: { type: 'string', enum: ['available', 'occupied', 'reserved', 'cleaning', 'maintenance', 'out_of_order'] },
            },
          ],
          responses: {
            '200': {
              description: 'Lista de quartos.',
              content: { 'application/json': { schema: listOf('Room', { object: 'list', url: '/api/v1/rooms', data: [exampleRoom], has_more: false, next_cursor: null }) } },
            },
            ...errorResponses(400, 401, 403, 429),
          },
        },
      },
      '/reservations': {
        get: {
          operationId: 'listReservations',
          tags: ['Reservas'],
          summary: 'Listar reservas',
          description: 'Mais recentes primeiro. Use `updated_since` para sincronização incremental.',
          'x-mobius-scope': 'reservations:read',
          parameters: [
            ...paginationParams,
            {
              name: 'status', in: 'query', example: 'confirmed,checked_in',
              description: 'Um ou mais, separados por vírgula.',
              schema: { type: 'string' },
            },
            { name: 'channel', in: 'query', schema: { type: 'string' }, example: 'booking_com' },
            { name: 'check_in_from', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-12-01' },
            { name: 'check_in_to', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-12-31' },
            { name: 'updated_since', in: 'query', schema: { type: 'string', format: 'date-time' }, example: '2026-11-30T00:00:00Z' },
          ],
          responses: {
            '200': {
              description: 'Lista de reservas.',
              content: {
                'application/json': {
                  schema: listOf('Reservation', { object: 'list', url: '/api/v1/reservations', data: [exampleReservation], has_more: true, next_cursor: 'WyIyMDI2LTExLTI1VDE4OjAwOjU5LjUxOTU3MSswMDowMCIsInM5NS1yLWFyci0wMSJd' }),
                },
              },
            },
            ...errorResponses(400, 401, 403, 429),
          },
        },
        post: {
          operationId: 'createReservation',
          tags: ['Reservas'],
          summary: 'Criar reserva',
          description:
            'Valida ocupação, estadia mínima/máxima, antecedência, stop-sell, CTA/CTD e disponibilidade noite a noite; precifica pelas tarifas do plano (ou preço base do tipo de quarto). Cria hóspede (reaproveitado por email), reserva, folio e dispara `reservation.created`. O quarto é atribuído pelo hotel no check-in.',
          'x-mobius-scope': 'reservations:write',
          parameters: [
            {
              name: 'Idempotency-Key', in: 'header', required: true,
              schema: { type: 'string', maxLength: 255 }, example: 'checkout-7f3a91',
              description: 'Obrigatório. Mesma chave + mesmo corpo = mesma resposta por 24 h.',
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: ref('ReservationCreate'),
                example: {
                  room_type_id: 'rt-dlx',
                  rate_plan_code: 'BAR',
                  check_in: '2026-12-10',
                  check_out: '2026-12-12',
                  adults: 2,
                  children: 0,
                  guest: { name: 'Ana Beatriz Moura', email: 'ana.moura@exemplo.com.br', phone: '+55 11 98888-1234', document_type: 'cpf', document_number: '123.456.789-09' },
                  special_requests: 'Andar alto, se possível.',
                  arrival_time: '16:30',
                  external_ref: 'SITE-2026-0042',
                },
              },
            },
          },
          responses: {
            '201': { description: 'Reserva criada (ou simulada, com chave de teste).', content: { 'application/json': { schema: ref('Reservation'), example: exampleReservation } } },
            ...errorResponses(400, 401, 403, 404, 409, 422, 429),
          },
        },
      },
      '/reservations/{id}': {
        get: {
          operationId: 'getReservation',
          tags: ['Reservas'],
          summary: 'Consultar reserva',
          description: 'Aceita o id ou o código de confirmação.',
          'x-mobius-scope': 'reservations:read',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 's95-r-fut-01' }],
          responses: {
            '200': { description: 'Reserva.', content: { 'application/json': { schema: ref('Reservation'), example: exampleReservation } } },
            ...errorResponses(401, 403, 404, 429),
          },
        },
      },
      '/guests': {
        get: {
          operationId: 'listGuests',
          tags: ['Hóspedes'],
          summary: 'Listar hóspedes',
          description: 'Contém dados pessoais (LGPD). Hóspedes marcados como incógnito voltam sem email e telefone.',
          'x-mobius-scope': 'guests:read',
          parameters: [
            ...paginationParams,
            { name: 'email', in: 'query', schema: { type: 'string', format: 'email' }, example: 'jpierce@exemplo.com' },
            { name: 'q', in: 'query', schema: { type: 'string' }, example: 'Pierce', description: 'Busca por nome.' },
            { name: 'updated_since', in: 'query', schema: { type: 'string', format: 'date-time' }, example: '2026-11-01T00:00:00Z' },
          ],
          responses: {
            '200': {
              description: 'Lista de hóspedes.',
              content: { 'application/json': { schema: listOf('Guest', { object: 'list', url: '/api/v1/guests', data: [exampleGuest], has_more: false, next_cursor: null }) } },
            },
            ...errorResponses(400, 401, 403, 429),
          },
        },
      },
    },
    webhooks: Object.fromEntries(
      WEBHOOK_EVENTS.map((e) => [
        e.type,
        {
          post: {
            summary: e.type,
            description: `${e.description} Assinado em ${SIGNATURE_HEADER}: t=<unix>,v1=<HMAC-SHA256 hex de "<t>.<corpo>">.`,
            requestBody: { content: { 'application/json': { schema: ref('WebhookEvent') } } },
            responses: { '2XX': { description: 'Recebido. Qualquer outro status gera nova tentativa.' } },
          },
        },
      ]),
    ),
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'mh_test_… | mh_live_…',
          description: `Escopos: ${API_SCOPES.map((s) => s.id).join(', ')}.`,
        },
      },
      parameters: {
        limit: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 }, example: 25 },
        cursor: { name: 'cursor', in: 'query', schema: { type: 'string' }, description: 'next_cursor da página anterior.' },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['type', 'code', 'message', 'request_id'],
              properties: {
                type: {
                  type: 'string',
                  enum: ['invalid_request_error', 'authentication_error', 'permission_error', 'not_found_error', 'conflict_error', 'idempotency_error', 'rate_limit_error', 'api_error'],
                },
                code: { type: 'string', examples: ['no_availability', 'min_los', 'insufficient_scope', 'rate_limited'] },
                message: { type: 'string' },
                param: { type: 'string' },
                request_id: { type: 'string' },
              },
            },
          },
          example: { error: { type: 'conflict_error', code: 'no_availability', message: 'Sem disponibilidade de DLX em 2026-12-11.', param: 'check_in', request_id: 'req_5f0c2a9b7d1e4c3a8b6f9e21' } },
        },
        Money: { type: 'number', description: 'Valor em BRL, duas casas decimais.' },
        Availability: {
          type: 'object',
          properties: {
            object: { const: 'availability' },
            property_id: { type: 'string' },
            from: { type: 'string', format: 'date' },
            to: { type: 'string', format: 'date' },
            currency: { type: 'string' },
            room_types: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' }, code: { type: 'string' }, name: { type: 'string' },
                  max_occupancy: { type: 'integer' }, max_adults: { type: 'integer' }, max_children: { type: 'integer' },
                  default_price: { $ref: '#/components/schemas/Money' },
                  days: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        date: { type: 'string', format: 'date' },
                        total_rooms: { type: 'integer' },
                        booked: { type: 'integer' },
                        available: { type: 'integer' },
                        min_price: { type: ['number', 'null'] },
                        stop_sell: { type: 'boolean' },
                        closed_to_arrival: { type: 'boolean' },
                        bookable: { type: 'boolean' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        RatePlan: {
          type: 'object',
          properties: {
            id: { type: 'string' }, object: { const: 'rate_plan' }, code: { type: 'string' }, name: { type: 'string' },
            description: { type: ['string', 'null'] },
            meal_plan: { type: 'string', enum: ['ep', 'cp', 'ap', 'map', 'ai'] },
            refundable: { type: 'boolean' }, min_los: { type: 'integer' }, max_los: { type: ['integer', 'null'] },
            advance_purchase_days: { type: 'integer' }, currency: { type: 'string' },
            valid_from: { type: ['string', 'null'], format: 'date' }, valid_to: { type: ['string', 'null'], format: 'date' },
            rates: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  room_type_id: { type: 'string' }, room_type_code: { type: 'string' }, date: { type: 'string', format: 'date' },
                  price: { type: ['number', 'null'] }, source: { type: 'string', enum: ['rate', 'default'] },
                  stop_sell: { type: 'boolean' }, closed_to_arrival: { type: 'boolean' }, closed_to_departure: { type: 'boolean' },
                  min_los: { type: 'integer' }, max_los: { type: ['integer', 'null'] }, allotment: { type: ['integer', 'null'] },
                },
              },
            },
          },
        },
        Room: {
          type: 'object',
          properties: {
            id: { type: 'string' }, object: { const: 'room' }, number: { type: 'string' }, floor: { type: ['string', 'null'] },
            status: { type: 'string', enum: ['available', 'occupied', 'reserved', 'cleaning', 'maintenance', 'out_of_order'] },
            housekeeping_status: { type: 'string', enum: ['clean', 'dirty', 'inspected', 'out_of_service'] },
            active: { type: 'boolean' },
            room_type: { type: 'object' },
            last_cleaned_at: { type: ['string', 'null'], format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
        },
        Guest: {
          type: 'object',
          properties: {
            id: { type: 'string' }, object: { const: 'guest' }, name: { type: 'string' },
            email: { type: ['string', 'null'] }, phone: { type: ['string', 'null'] },
            nationality: { type: ['string', 'null'] }, city: { type: ['string', 'null'] }, state: { type: ['string', 'null'] }, country: { type: 'string' },
            document: { type: ['object', 'null'], properties: { type: { type: 'string' }, country: { type: 'string' }, masked: { type: 'string' } } },
            marketing_opt_in: { type: 'boolean' }, loyalty_tier: { type: ['string', 'null'] },
            tags: { type: 'array', items: { type: 'string' } }, incognito: { type: 'boolean' },
            created_at: { type: 'string', format: 'date-time' }, updated_at: { type: 'string', format: 'date-time' },
          },
        },
        Reservation: {
          type: 'object',
          properties: {
            id: { type: 'string' }, object: { const: 'reservation' }, confirmation_code: { type: 'string' },
            status: { type: 'string', enum: ['tentative', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'] },
            channel: { type: 'string' }, external_ref: { type: ['string', 'null'] },
            check_in: { type: 'string', format: 'date' }, check_out: { type: 'string', format: 'date' }, nights: { type: 'integer' },
            adults: { type: 'integer' }, children: { type: 'integer' }, currency: { type: 'string' },
            amounts: { type: 'object', properties: { subtotal: { type: 'number' }, tax: { type: 'number' }, extras: { type: 'number' }, discount: { type: 'number' }, total: { type: 'number' } } },
            payment_status: { type: 'string', enum: ['unpaid', 'partial', 'paid', 'refunded'] },
            source: { type: 'string', enum: ['api', 'pms'] },
            guest: { type: ['object', 'null'], description: 'email/phone só com escopo guests:read.' },
            rooms: { type: 'array', items: { type: 'object' } },
            livemode: { type: 'boolean', description: 'Presente na resposta de criação.' },
          },
        },
        ReservationCreate: {
          type: 'object',
          required: ['check_in', 'check_out', 'guest'],
          properties: {
            room_type_id: { type: 'string', description: 'Ou room_type_code.' },
            room_type_code: { type: 'string' },
            rate_plan_id: { type: 'string', description: 'Opcional; padrão: primeiro plano ativo.' },
            rate_plan_code: { type: 'string' },
            check_in: { type: 'string', format: 'date' },
            check_out: { type: 'string', format: 'date' },
            adults: { type: 'integer', minimum: 1, default: 1 },
            children: { type: 'integer', minimum: 0, default: 0 },
            status: { type: 'string', enum: ['confirmed', 'tentative'], default: 'confirmed' },
            channel: { type: 'string', enum: ['direct', 'booking_com', 'expedia', 'airbnb', 'decolar', 'agoda', 'phone', 'whatsapp', 'email', 'other'], default: 'direct' },
            external_ref: { type: 'string', description: 'Id no seu sistema; único por canal.' },
            arrival_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
            special_requests: { type: 'string', maxLength: 2000 },
            guest: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string', minLength: 2, maxLength: 120 },
                email: { type: 'string', format: 'email' },
                phone: { type: 'string' },
                document_type: { type: 'string', enum: ['cpf', 'cnpj', 'passport', 'rg', 'foreign_id'] },
                document_number: { type: 'string' },
                nationality: { type: 'string', description: 'ISO 3166-1 alfa-2.' },
                marketing_opt_in: { type: 'boolean' },
              },
            },
          },
        },
        WebhookEvent: {
          type: 'object',
          required: ['id', 'object', 'type', 'created_at', 'data'],
          properties: {
            id: { type: 'string', description: 'Id do evento; use para deduplicar.' },
            object: { const: 'event' },
            type: { type: 'string', enum: WEBHOOK_EVENTS.map((e) => e.type) },
            api_version: { type: 'string' },
            created_at: { type: 'string', format: 'date-time' },
            property_id: { type: 'string' },
            livemode: { type: 'boolean', description: 'false em eventos de teste.' },
            data: {
              type: 'object',
              properties: {
                object: { type: 'object', description: 'Snapshot da entidade (Reservation, Guest, payment, folio ou Room).' },
                source_event: { type: 'string', description: 'Evento interno que originou a entrega.' },
                details: { type: 'object' },
              },
            },
          },
        },
      },
    },
  }
}

// ─── Tipos auxiliares para o renderizador da documentação ─────────────

export type DocParameter = {
  name: string
  in: 'query' | 'path' | 'header'
  required?: boolean
  description?: string
  example?: unknown
  schema?: { type?: string | string[]; enum?: string[]; format?: string; default?: unknown; minimum?: number; maximum?: number }
}

export type DocOperation = {
  method: 'get' | 'post'
  path: string
  operationId: string
  summary: string
  description?: string
  scope?: string
  tag?: string
  parameters: DocParameter[]
  requestExample?: unknown
  responseStatus: string
  responseExample?: unknown
  errorStatuses: string[]
}

/** Achata o spec em operações prontas para renderizar (resolve $ref de parâmetros e exemplos). */
export function listOperations(spec: Json): DocOperation[] {
  const components = (spec.components ?? {}) as { parameters?: Record<string, DocParameter>; schemas?: Record<string, Json> }
  const resolveParam = (p: unknown): DocParameter => {
    const r = p as { $ref?: string }
    if (r.$ref) return components.parameters?.[r.$ref.split('/').pop() ?? ''] as DocParameter
    return p as DocParameter
  }
  const resolveExample = (content: Json | undefined): unknown => {
    const media = (content?.['application/json'] ?? {}) as { example?: unknown; schema?: { example?: unknown; $ref?: string } }
    if (media.example !== undefined) return media.example
    if (media.schema?.example !== undefined) return media.schema.example
    if (media.schema?.$ref) return (components.schemas?.[media.schema.$ref.split('/').pop() ?? ''] as { example?: unknown })?.example
    return undefined
  }

  const ops: DocOperation[] = []
  for (const [path, item] of Object.entries((spec.paths ?? {}) as Record<string, Record<string, Json>>)) {
    for (const method of ['get', 'post'] as const) {
      const op = item[method]
      if (!op) continue
      const responses = (op.responses ?? {}) as Record<string, { content?: Json }>
      const okStatus = Object.keys(responses).find((s) => s.startsWith('2')) ?? '200'
      ops.push({
        method,
        path,
        operationId: String(op.operationId),
        summary: String(op.summary ?? ''),
        description: op.description as string | undefined,
        scope: op['x-mobius-scope'] as string | undefined,
        tag: ((op.tags as string[] | undefined) ?? [])[0],
        parameters: ((op.parameters as unknown[] | undefined) ?? []).map(resolveParam).filter(Boolean),
        requestExample: resolveExample((op.requestBody as { content?: Json } | undefined)?.content),
        responseStatus: okStatus,
        responseExample: resolveExample(responses[okStatus]?.content),
        errorStatuses: Object.keys(responses).filter((s) => !s.startsWith('2')),
      })
    }
  }
  return ops
}

/** Exemplo curl para uma operação (chave como placeholder, nunca real). */
export function curlExample(op: DocOperation, serverUrl: string): string {
  let path = op.path
  const query: string[] = []
  const headers: string[] = ['-H "Authorization: Bearer $MOBIUS_API_KEY"']
  for (const p of op.parameters) {
    if (p.in === 'path') path = path.replace(`{${p.name}}`, encodeURIComponent(String(p.example ?? p.name)))
    else if (p.in === 'query' && p.example !== undefined && ['from', 'to', 'status', 'limit', 'q', 'email'].includes(p.name)) {
      query.push(`${p.name}=${encodeURIComponent(String(p.example))}`)
    } else if (p.in === 'header') headers.push(`-H "${p.name}: ${String(p.example ?? '…')}"`)
  }
  const url = `${serverUrl}${path}${query.length ? `?${query.join('&')}` : ''}`
  const lines = [`curl ${op.method === 'post' ? '-X POST ' : ''}"${url}"`, ...headers]
  if (op.method === 'post' && op.requestExample !== undefined) {
    lines.push('-H "Content-Type: application/json"')
    lines.push(`-d '${JSON.stringify(op.requestExample, null, 2)}'`)
  }
  return lines.join(' \\\n  ')
}
