/**
 * Catálogo de integrações do Mobius Hotel (compartilhado entre UI e servidor).
 * NÃO contém segredos — só a descrição dos campos que cada provedor pede.
 *
 * Para adicionar um provedor:
 *   1. Registre-o aqui (campos de config e de segredo).
 *   2. Implemente o adapter em src/lib/integrations/<kind>/… lendo as
 *      credenciais com getPropertyIntegration() (credentials.server.ts).
 *   3. Adicione o teste de conexão em health.server.ts.
 */

export type IntegrationKind =
  | 'payments'
  | 'fiscal'
  | 'messaging_whatsapp'
  | 'messaging_email'
  | 'messaging_sms'
  | 'channel_manager'
  | 'metasearch'
  | 'locks'
  | 'accounting'
  | 'rate_shopping'
  | 'ai'
  | 'pos_terminal'
  | 'marketing'

export type IntegrationField = {
  key: string
  label: string
  placeholder?: string
  type?: 'text' | 'number' | 'url' | 'email' | 'select'
  options?: { value: string; label: string }[]
  required?: boolean
  hint?: string
}

export type ProviderSpec = {
  id: string
  name: string
  description: string
  docsUrl?: string
  config: IntegrationField[]
  secrets: IntegrationField[]
  /** Provedor sem teste automático: status fica "pending" até o primeiro uso real. */
  manualVerification?: boolean
}

export type KindSpec = {
  kind: IntegrationKind
  label: string
  description: string
  icon: string // nome do ícone Lucide
  providers: ProviderSpec[]
  /** Rota onde a integração é gerenciada, quando não é nesta tela. */
  managedAt?: string
}

export const INTEGRATIONS: KindSpec[] = [
  {
    kind: 'payments',
    label: 'Pagamentos',
    description: 'Pix, cartão e boleto no folio, no motor de reservas e no check-out.',
    icon: 'CreditCard',
    providers: [
      {
        id: 'asaas',
        name: 'Asaas',
        description: 'Pix, boleto e cartão. Sandbox gratuito.',
        docsUrl: 'https://docs.asaas.com',
        config: [{ key: 'methods', label: 'Métodos', placeholder: 'pix,card,boleto' }],
        secrets: [
          { key: 'api_key', label: 'API key', placeholder: '$aact_…', required: true },
          { key: 'webhook_token', label: 'Token do webhook', hint: 'Configure no painel Asaas o webhook {URL do app}/api/payments/webhook/asaas com este token.' },
        ],
      },
      {
        id: 'mercado_pago',
        name: 'Mercado Pago',
        description: 'Checkout Pro, Pix e cartão com parcelamento.',
        docsUrl: 'https://www.mercadopago.com.br/developers',
        config: [{ key: 'methods', label: 'Métodos', placeholder: 'pix,card' }],
        secrets: [
          { key: 'access_token', label: 'Access token', placeholder: 'APP_USR-… ou TEST-…', required: true },
          { key: 'webhook_secret', label: 'Assinatura secreta do webhook' },
        ],
      },
      {
        id: 'pagarme',
        name: 'Pagar.me',
        description: 'Cartão, Pix e boleto (API v5).',
        docsUrl: 'https://docs.pagar.me',
        config: [
          { key: 'methods', label: 'Métodos', placeholder: 'pix,card,boleto' },
          { key: 'statement_descriptor', label: 'Descrição na fatura', placeholder: 'HOTELDEMO' },
        ],
        secrets: [
          { key: 'secret_key', label: 'Secret key', placeholder: 'sk_test_…', required: true },
          { key: 'webhook_user', label: 'Usuário do webhook (Basic auth)' },
          { key: 'webhook_password', label: 'Senha do webhook (Basic auth)' },
        ],
      },
    ],
  },
  {
    kind: 'fiscal',
    label: 'Fiscal',
    description: 'NFS-e de hospedagem e NFC-e do restaurante/bar.',
    icon: 'Receipt',
    providers: [
      {
        id: 'focus_nfe',
        name: 'Focus NFe',
        description: 'NFS-e em 1.500+ municípios e NFC-e.',
        docsUrl: 'https://focusnfe.com.br/doc',
        config: [
          { key: 'cnpj', label: 'CNPJ do emissor', required: true },
          { key: 'inscricao_municipal', label: 'Inscrição municipal' },
          { key: 'municipio_ibge', label: 'Código IBGE do município', placeholder: '3550308' },
          { key: 'serie_rps', label: 'Série RPS', placeholder: '1' },
          { key: 'aliquota_iss', label: 'Alíquota ISS (%)', type: 'number', placeholder: '5' },
          { key: 'item_lista_servico', label: 'Item da lista de serviço', placeholder: '09.01' },
        ],
        secrets: [{ key: 'token', label: 'Token da API', required: true }],
      },
      {
        id: 'plugnotas',
        name: 'PlugNotas (TecnoSpeed)',
        description: 'NFS-e, NF-e e NFC-e.',
        docsUrl: 'https://docs.plugnotas.com.br',
        config: [
          { key: 'cnpj', label: 'CNPJ do emissor', required: true },
          { key: 'inscricao_municipal', label: 'Inscrição municipal' },
          { key: 'municipio_ibge', label: 'Código IBGE do município' },
          { key: 'aliquota_iss', label: 'Alíquota ISS (%)', type: 'number', hint: 'Fallback: a configuração tributária em Fiscal prevalece.' },
        ],
        secrets: [{ key: 'api_key', label: 'x-api-key', required: true }],
      },
    ],
  },
  {
    kind: 'messaging_whatsapp',
    label: 'WhatsApp',
    description: 'Mensagens ao hóspede, confirmação, check-in online e inbox.',
    icon: 'MessageCircle',
    providers: [
      {
        id: 'meta_cloud',
        name: 'WhatsApp Business (Cloud API)',
        description: 'API oficial da Meta. Templates aprovados para mensagens ativas.',
        docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
        config: [
          { key: 'display_phone', label: 'Número exibido', placeholder: '+55 11 4000-1234' },
          { key: 'phone_number_id', label: 'Phone number ID', required: true },
          { key: 'waba_id', label: 'WhatsApp Business Account ID' },
        ],
        secrets: [
          { key: 'access_token', label: 'Access token permanente', required: true },
          { key: 'app_secret', label: 'App secret (assinatura do webhook)' },
          { key: 'verify_token', label: 'Verify token do webhook', hint: 'Webhook: {URL do app}/api/webhooks/whatsapp, campo "messages".' },
        ],
      },
    ],
  },
  {
    kind: 'messaging_email',
    label: 'E-mail',
    description: 'Confirmações, pré-chegada, pesquisa e campanhas.',
    icon: 'Mail',
    providers: [
      {
        id: 'resend',
        name: 'Resend',
        description: 'E-mail transacional com domínio próprio.',
        docsUrl: 'https://resend.com/docs',
        config: [
          { key: 'from_name', label: 'Nome do remetente' },
          { key: 'from_email', label: 'E-mail do remetente', type: 'email', required: true },
          { key: 'reply_to', label: 'Responder para', type: 'email' },
        ],
        secrets: [{ key: 'api_key', label: 'API key', placeholder: 're_…', required: true }],
      },
      {
        id: 'smtp',
        name: 'SMTP',
        description: 'Qualquer servidor SMTP (Google Workspace, SES, Zoho…).',
        manualVerification: true,
        config: [
          { key: 'host', label: 'Host', required: true },
          { key: 'port', label: 'Porta', type: 'number', placeholder: '587' },
          { key: 'username', label: 'Usuário' },
          { key: 'from_name', label: 'Nome do remetente' },
          { key: 'from_email', label: 'E-mail do remetente', type: 'email', required: true },
        ],
        secrets: [{ key: 'password', label: 'Senha', required: true }],
      },
    ],
  },
  {
    kind: 'messaging_sms',
    label: 'SMS',
    description: 'Lembretes curtos e códigos de acesso.',
    icon: 'Smartphone',
    providers: [
      {
        id: 'zenvia',
        name: 'Zenvia',
        description: 'SMS e WhatsApp no Brasil.',
        docsUrl: 'https://zenvia.github.io/zenvia-openapi-spec',
        config: [{ key: 'from', label: 'Remetente', placeholder: 'MOBIUS' }],
        secrets: [{ key: 'api_token', label: 'X-API-TOKEN', required: true }],
      },
    ],
  },
  {
    kind: 'channel_manager',
    label: 'Channel manager',
    description: 'Booking, Expedia, Airbnb, Decolar e 200+ OTAs.',
    icon: 'Globe',
    managedAt: '/manager/channels',
    providers: [
      {
        id: 'myallocator',
        name: 'MyAllocator (Cloudbeds)',
        description: 'Gerenciado em Canais (PIN + Property ID).',
        manualVerification: true,
        config: [],
        secrets: [],
      },
      {
        id: 'channex',
        name: 'Channex',
        description: 'Channel manager white-label com API aberta: ARI, reservas e webhooks.',
        docsUrl: 'https://docs.channex.io',
        config: [
          { key: 'property_id', label: 'Property ID (Channex)', placeholder: 'UUID da propriedade no Channex', required: true },
          {
            key: 'api_base_url',
            label: 'URL da API',
            type: 'url',
            placeholder: 'https://app.channex.io/api/v1',
            hint: 'Em branco: staging no modo sandbox, app.channex.io no modo produção.',
          },
        ],
        secrets: [
          { key: 'api_key', label: 'user-api-key', required: true },
          {
            key: 'webhook_token',
            label: 'Token do webhook',
            hint: 'Mesmo valor do header x-mobius-webhook-token configurado no webhook do Channex (URL: /api/channels/channex/webhook).',
          },
        ],
      },
    ],
  },
  {
    kind: 'metasearch',
    label: 'Metabuscadores',
    description: 'Google Hotel Ads / Free Booking Links, Trivago, Kayak.',
    icon: 'Search',
    providers: [
      {
        id: 'google_hotel',
        name: 'Google Hotel Center',
        description: 'Feed de preços e disponibilidade para o Google.',
        docsUrl: 'https://developers.google.com/hotels/hotel-prices',
        manualVerification: true,
        config: [
          { key: 'partner_key', label: 'Partner key', required: true },
          { key: 'hotel_id', label: 'ID do hotel no feed', required: true },
        ],
        secrets: [],
      },
    ],
  },
  {
    kind: 'locks',
    label: 'Fechaduras',
    description: 'Chave digital gerada no check-in.',
    icon: 'KeyRound',
    providers: [
      {
        id: 'ttlock',
        name: 'TTLock',
        description: 'Fechaduras Wi-Fi/Bluetooth com códigos temporários.',
        docsUrl: 'https://euopen.ttlock.com/document',
        config: [
          { key: 'username', label: 'Usuário da conta TTLock', required: true },
          { key: 'api_base', label: 'Servidor da API', placeholder: 'euapi.ttlock.com', hint: 'Somente hosts oficiais da TTLock são aceitos.' },
        ],
        secrets: [
          { key: 'client_id', label: 'Client ID', required: true },
          { key: 'client_secret', label: 'Client secret', required: true },
          { key: 'password_md5', label: 'Senha (MD5)', required: true },
        ],
      },
    ],
  },
  {
    kind: 'pos_terminal',
    label: 'Maquininha (TEF)',
    description: 'Cobrança presencial e pré-autorização de caução.',
    icon: 'Nfc',
    providers: [
      {
        id: 'stone',
        name: 'Stone Connect',
        description: 'Pagamento na maquininha disparado pelo PMS.',
        manualVerification: true,
        config: [{ key: 'stone_code', label: 'Stone code', required: true }],
        secrets: [{ key: 'api_key', label: 'API key', required: true }],
      },
    ],
  },
  {
    kind: 'rate_shopping',
    label: 'Rate shopping',
    description: 'Tarifas do comp set e paridade entre canais.',
    icon: 'LineChart',
    providers: [
      {
        id: 'manual',
        name: 'Coleta manual',
        description: 'A equipe registra as tarifas do comp set.',
        manualVerification: true,
        config: [],
        secrets: [],
      },
      {
        id: 'http_json',
        name: 'Provedor HTTP (JSON)',
        description: 'Qualquer serviço de rate shopping que exponha tarifas do comp set por HTTPS.',
        manualVerification: true,
        config: [
          {
            key: 'endpoint',
            label: 'Endpoint',
            type: 'url',
            placeholder: 'https://api.provedor.com/rates',
            required: true,
            hint: 'Recebe GET ?from=AAAA-MM-DD&to=AAAA-MM-DD e responde JSON com as tarifas por concorrente.',
          },
        ],
        secrets: [{ key: 'api_key', label: 'API key', required: true, hint: 'Enviada como Authorization: Bearer.' }],
      },
    ],
  },
  {
    kind: 'marketing',
    label: 'Marketing',
    description: 'Envia hóspedes com consentimento e segmentos do CRM.',
    icon: 'Megaphone',
    providers: [
      {
        id: 'rd_station',
        name: 'RD Station Marketing',
        description: 'Contatos com consentimento LGPD viram conversões; segmentos viram tags.',
        docsUrl: 'https://developers.rdstation.com',
        config: [
          { key: 'conversion_identifier', label: 'Identificador da conversão', placeholder: 'mobius-hotel-hospede' },
          { key: 'tag_prefix', label: 'Prefixo das tags', placeholder: 'mobius-' },
        ],
        secrets: [
          { key: 'api_key', label: 'Chave de API', hint: 'Chave de API; ou preencha os três campos OAuth.' },
          { key: 'client_id', label: 'Client ID (OAuth)' },
          { key: 'client_secret', label: 'Client secret (OAuth)' },
          { key: 'refresh_token', label: 'Refresh token (OAuth)' },
        ],
      },
    ],
  },
  {
    kind: 'accounting',
    label: 'Contabilidade / ERP',
    description: 'Exportação de lançamentos e notas.',
    icon: 'BookOpen',
    providers: [
      {
        id: 'omie',
        name: 'Omie',
        description: 'Lançamentos financeiros e notas no ERP.',
        docsUrl: 'https://developer.omie.com.br/service-list/',
        config: [],
        secrets: [
          { key: 'app_key', label: 'App key', required: true },
          { key: 'app_secret', label: 'App secret', required: true },
        ],
      },
    ],
  },
  {
    kind: 'ai',
    label: 'IA',
    description: 'Concierge, respostas sugeridas e resumos. Usa a chave da plataforma se vazio.',
    icon: 'Sparkles',
    providers: [
      {
        id: 'anthropic',
        name: 'Claude (Anthropic)',
        description: 'Chave própria do hotel (opcional).',
        docsUrl: 'https://docs.anthropic.com',
        config: [],
        secrets: [{ key: 'api_key', label: 'API key', placeholder: 'sk-ant-…', required: true }],
      },
    ],
  },
]

export function getKindSpec(kind: IntegrationKind): KindSpec | undefined {
  return INTEGRATIONS.find((k) => k.kind === kind)
}

export function getProviderSpec(kind: IntegrationKind, provider: string): ProviderSpec | undefined {
  return getKindSpec(kind)?.providers.find((p) => p.id === provider)
}

export type IntegrationSummary = {
  id: string
  kind: IntegrationKind
  provider: string
  mode: 'sandbox' | 'live'
  status: 'disconnected' | 'pending' | 'connected' | 'error'
  config: Record<string, unknown>
  secret_keys: string[]
  last_check_at: string | null
  last_error: string | null
  updated_at: string
}
