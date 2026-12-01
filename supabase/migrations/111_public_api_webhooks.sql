-- Migration 111: API pública REST v1 + webhooks de saída.
--
-- Paridade com Apaleo / Mews / Cloudbeds: cada hotel emite chaves de API
-- (mh_test_… / mh_live_…) para motores de reserva, CRMs, BI e parceiros,
-- e assina webhooks que recebem os eventos de domínio do PMS.
--
-- Tabelas
--   api_keys              chaves por hotel. Só o hash SHA-256 é guardado; o
--                         segredo aparece uma única vez, no retorno de
--                         api_key_create. Coluna key_hash não é legível
--                         por anon/authenticated.
--   api_rate_counters     janela fixa de 1 minuto por chave (rate limit).
--   api_idempotency_keys  respostas de POST guardadas por Idempotency-Key (24 h).
--   api_request_log       log de requisições (último uso, auditoria, 30 dias).
--   webhook_endpoints     URLs assinadas pelo hotel. `secret` (whsec_…) só
--                         é lido pelo service role, que assina as entregas.
--   webhook_deliveries    fila + histórico de entregas (tentativas, resposta,
--                         backoff exponencial).
--
-- Fluxo dos webhooks
--   event_log (append-only, todo domínio emite) ──AFTER INSERT──▶
--   webhook_enqueue_from_event() mapeia o tipo interno para o catálogo
--   público (webhook_map_event), monta o snapshot da entidade e enfileira
--   uma entrega por endpoint ativo inscrito. O gatilho nunca derruba a
--   operação de origem (bloco EXCEPTION). /api/cron/webhooks-dispatch
--   reivindica lotes (webhook_claim_batch, SKIP LOCKED), assina com
--   HMAC-SHA256 e reporta (webhook_delivery_report).
--
--   payments não emitia evento quando o gateway confirmava o pagamento;
--   payments_emit_status_event() passa a registrar payment.paid /
--   payment.refunded no event_log (com proteção contra duplicidade).
--
-- Segurança
--   • Leitura de tabelas restrita a owner/manager da propriedade (RLS).
--   • Escrita só via RPC SECURITY DEFINER com user_role_for().
--   • RPCs api_v1_* / webhook_claim_batch / webhook_delivery_report /
--     api_key_authenticate: EXECUTE só para service_role (rotas de API no
--     servidor). O escopo da propriedade vem sempre da chave autenticada.
--   • Chaves de teste simulam escrita: POST valida e precifica, devolve a
--     reserva com livemode=false e desfaz tudo (sem gravar, sem webhooks).

BEGIN;

SET LOCAL search_path = public, extensions;

-- ═════════════════════════════════════════════════════════════════════
-- 1. Catálogo público (escopos e eventos)
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION api_public_scopes()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'availability:read', 'reservations:read', 'reservations:write',
    'guests:read', 'rates:read', 'rooms:read'
  ]::text[]
$$;

CREATE OR REPLACE FUNCTION webhook_public_events()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'reservation.created', 'reservation.updated', 'reservation.cancelled', 'reservation.no_show',
    'guest.checked_in', 'guest.checked_out', 'guest.created', 'guest.updated',
    'payment.paid', 'payment.refunded', 'payment.failed', 'folio.closed', 'room.status_changed'
  ]::text[]
$$;

-- Tipo interno do event_log → evento público (NULL = não publicado).
CREATE OR REPLACE FUNCTION webhook_map_event(p_type text, p_payload jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_type = 'reservation.created' THEN 'reservation.created'
    WHEN p_type IN ('reservation.updated', 'reservation.confirmed', 'reservation.reverted',
                    'reservation.promo_applied', 'reservation.promo_removed',
                    'reservation.package_applied') THEN 'reservation.updated'
    WHEN p_type = 'reservation.cancelled' THEN 'reservation.cancelled'
    WHEN p_type = 'reservation.no_show' THEN 'reservation.no_show'
    WHEN p_type = 'reservation.checked_in' THEN 'guest.checked_in'
    WHEN p_type = 'reservation.checked_out' THEN 'guest.checked_out'
    WHEN p_type = 'guest.registered' THEN 'guest.created'
    WHEN p_type IN ('guest.updated', 'guest.loyalty_tier_changed') THEN 'guest.updated'
    -- Pagamento online lançado no folio (migration 109): o evento payment.*
    -- da própria entidade já publica; o lançamento não gera segunda entrega.
    WHEN p_type = 'folio.payment_posted'
         AND (p_payload ? 'paymentId' OR p_payload ? 'payment_id') THEN NULL
    WHEN p_type = 'folio.payment_posted'
         AND (coalesce(p_payload ->> 'kind', '') = 'refund' OR coalesce(p_payload ->> 'refund', '') = 'true') THEN 'payment.refunded'
    WHEN p_type IN ('payment.paid', 'folio.payment_posted', 'folio.payment_received') THEN 'payment.paid'
    WHEN p_type IN ('payment.refunded', 'payment.partially_refunded') THEN 'payment.refunded'
    WHEN p_type = 'payment.failed' THEN 'payment.failed'
    WHEN p_type IN ('folio.closed', 'folio.settled') THEN 'folio.closed'
    WHEN p_type IN ('room.status_changed', 'room.housekeeping_updated') THEN 'room.status_changed'
    ELSE NULL
  END
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 2. Tabelas
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS api_keys (
  id                     text PRIMARY KEY DEFAULT 'key_' || replace(gen_random_uuid()::text, '-', ''),
  property_id            text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name                   text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  environment            text NOT NULL CHECK (environment IN ('test', 'live')),
  prefix                 text NOT NULL UNIQUE,
  last4                  text NOT NULL,
  key_hash               text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  scopes                 text[] NOT NULL DEFAULT ARRAY['availability:read']::text[]
                         CHECK (cardinality(scopes) > 0 AND scopes <@ api_public_scopes()),
  rate_limit_per_minute  integer NOT NULL DEFAULT 120 CHECK (rate_limit_per_minute BETWEEN 1 AND 6000),
  request_count          bigint NOT NULL DEFAULT 0,
  last_used_at           timestamptz,
  last_used_ip           text,
  expires_at             timestamptz,
  revoked_at             timestamptz,
  revoked_reason         text,
  created_by             text REFERENCES profiles(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_api_keys_property ON api_keys(property_id, created_at DESC);

CREATE TABLE IF NOT EXISTS api_rate_counters (
  api_key_id    text NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  window_start  timestamptz NOT NULL,
  hits          integer NOT NULL DEFAULT 0,
  PRIMARY KEY (api_key_id, window_start)
);

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
  api_key_id       text NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  idem_key         text NOT NULL CHECK (length(idem_key) BETWEEN 1 AND 255),
  endpoint         text NOT NULL,
  request_hash     text NOT NULL,
  response_status  integer NOT NULL,
  response_body    jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (api_key_id, idem_key)
);

CREATE INDEX IF NOT EXISTS idx_api_idempotency_created ON api_idempotency_keys(created_at);

CREATE TABLE IF NOT EXISTS api_request_log (
  id               text PRIMARY KEY,
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  api_key_id       text REFERENCES api_keys(id) ON DELETE CASCADE,
  method           text NOT NULL,
  path             text NOT NULL,
  status           integer NOT NULL,
  duration_ms      integer,
  error_code       text,
  ip               text,
  user_agent       text,
  idempotency_key  text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_api_request_log_key ON api_request_log(api_key_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_request_log_property ON api_request_log(property_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id                    text PRIMARY KEY DEFAULT 'whe_' || replace(gen_random_uuid()::text, '-', ''),
  property_id           text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  url                   text NOT NULL CHECK (url ~* '^https://[^/\s?#]+' AND length(url) <= 2048),
  description           text,
  secret                text NOT NULL CHECK (secret ~ '^whsec_[A-Za-z0-9]{32,}$'),
  events                text[] NOT NULL DEFAULT ARRAY['*']::text[]
                        CHECK (cardinality(events) > 0 AND events <@ (webhook_public_events() || ARRAY['*']::text[])),
  active                boolean NOT NULL DEFAULT true,
  disabled_reason       text,
  consecutive_failures  integer NOT NULL DEFAULT 0,
  api_version           text NOT NULL DEFAULT '2026-11-01',
  created_by            text REFERENCES profiles(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webhook_endpoints_property ON webhook_endpoints(property_id) WHERE active;

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id               text PRIMARY KEY DEFAULT 'whd_' || replace(gen_random_uuid()::text, '-', ''),
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  endpoint_id      text NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_id         text,
  event_type       text NOT NULL,
  entity_type      text,
  entity_id        text,
  payload          jsonb NOT NULL,
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'sending', 'retrying', 'succeeded', 'failed')),
  attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts     integer NOT NULL DEFAULT 12 CHECK (max_attempts BETWEEN 1 AND 30),
  next_retry_at    timestamptz DEFAULT now(),
  locked_until     timestamptz,
  last_attempt_at  timestamptz,
  delivered_at     timestamptz,
  response_status  integer,
  response_body    text,
  response_ms      integer,
  error            text,
  attempt_log      jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_test          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_webhook_deliveries_event
  ON webhook_deliveries(endpoint_id, event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due
  ON webhook_deliveries(next_retry_at) WHERE status IN ('pending', 'retrying', 'sending');
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_endpoint ON webhook_deliveries(endpoint_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_property ON webhook_deliveries(property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_entity
  ON webhook_deliveries(endpoint_id, event_type, entity_id) WHERE entity_id IS NOT NULL;

-- ─── RLS + privilégios ────────────────────────────────────────────────
ALTER TABLE api_keys             ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_rate_counters    ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_request_log      ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoints    ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON api_keys, api_rate_counters, api_idempotency_keys, api_request_log,
              webhook_endpoints, webhook_deliveries FROM anon, authenticated;
GRANT ALL ON api_keys, api_rate_counters, api_idempotency_keys, api_request_log,
             webhook_endpoints, webhook_deliveries TO service_role;

GRANT SELECT (id, property_id, name, environment, prefix, last4, scopes, rate_limit_per_minute,
              request_count, last_used_at, last_used_ip, expires_at, revoked_at, revoked_reason,
              created_by, created_at)
  ON api_keys TO authenticated;
GRANT SELECT (id, property_id, url, description, events, active, disabled_reason,
              consecutive_failures, api_version, created_by, created_at, updated_at)
  ON webhook_endpoints TO authenticated;
GRANT SELECT ON webhook_deliveries TO authenticated;
GRANT SELECT ON api_request_log TO authenticated;

DROP POLICY IF EXISTS api_keys_select ON api_keys;
CREATE POLICY api_keys_select ON api_keys FOR SELECT TO authenticated
  USING (property_id IN (SELECT user_property_ids()) AND user_role_for(property_id) IN ('owner', 'manager'));

DROP POLICY IF EXISTS api_request_log_select ON api_request_log;
CREATE POLICY api_request_log_select ON api_request_log FOR SELECT TO authenticated
  USING (property_id IN (SELECT user_property_ids()) AND user_role_for(property_id) IN ('owner', 'manager'));

DROP POLICY IF EXISTS webhook_endpoints_select ON webhook_endpoints;
CREATE POLICY webhook_endpoints_select ON webhook_endpoints FOR SELECT TO authenticated
  USING (property_id IN (SELECT user_property_ids()) AND user_role_for(property_id) IN ('owner', 'manager'));

DROP POLICY IF EXISTS webhook_deliveries_select ON webhook_deliveries;
CREATE POLICY webhook_deliveries_select ON webhook_deliveries FOR SELECT TO authenticated
  USING (property_id IN (SELECT user_property_ids()) AND user_role_for(property_id) IN ('owner', 'manager'));

COMMENT ON TABLE api_keys IS
  '{"domain":"platform","label":"Chaves de API","icon":"KeyRound","description":"Chaves da API pública por hotel (mh_test_/mh_live_). Só o hash SHA-256 é guardado; o segredo aparece uma vez."}';
COMMENT ON TABLE api_rate_counters IS
  '{"domain":"platform","label":"Rate limit da API","icon":"Gauge","description":"Contadores por chave em janelas de 1 minuto. Limpos após 1 hora."}';
COMMENT ON TABLE api_idempotency_keys IS
  '{"domain":"platform","label":"Idempotência da API","icon":"Repeat","description":"Respostas de POST guardadas por Idempotency-Key por 24 horas."}';
COMMENT ON TABLE api_request_log IS
  '{"domain":"platform","label":"Requisições da API","icon":"Activity","description":"Log de requisições autenticadas da API pública: rota, status, latência. Retenção de 30 dias."}';
COMMENT ON TABLE webhook_endpoints IS
  '{"domain":"platform","label":"Webhooks","icon":"Webhook","description":"URLs do hotel que recebem eventos do PMS assinados com HMAC-SHA256. Segredo só no servidor."}';
COMMENT ON TABLE webhook_deliveries IS
  '{"domain":"platform","label":"Entregas de webhook","icon":"Send","description":"Fila e histórico de entregas: payload, tentativas, resposta HTTP, backoff exponencial."}';

-- ═════════════════════════════════════════════════════════════════════
-- 3. Helpers internos
-- ═════════════════════════════════════════════════════════════════════

-- Token base62 sem viés de módulo (rejeita bytes >= 248).
CREATE OR REPLACE FUNCTION api_random_token(p_len integer)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = public, extensions
AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_out   text := '';
  v_bytes bytea;
  v_b     integer;
  i       integer;
BEGIN
  WHILE length(v_out) < p_len LOOP
    v_bytes := gen_random_bytes(64);
    FOR i IN 0..63 LOOP
      v_b := get_byte(v_bytes, i);
      IF v_b < 248 THEN
        v_out := v_out || substr(v_alphabet, (v_b % 62) + 1, 1);
        EXIT WHEN length(v_out) >= p_len;
      END IF;
    END LOOP;
  END LOOP;
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION api_v1_err(p_status integer, p_code text, p_message text, p_param text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'ok', false,
    'status', p_status,
    'error', jsonb_strip_nulls(jsonb_build_object('code', p_code, 'message', p_message, 'param', p_param))
  )
$$;

CREATE OR REPLACE FUNCTION api_assert_manager(p_property_id text)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(user_role_for(p_property_id), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION api_current_profile_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1
$$;

-- Validação leve de URL de webhook (a rota de despacho refaz a checagem
-- completa com DNS antes de cada entrega).
CREATE OR REPLACE FUNCTION webhook_url_error(p_url text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_host text;
BEGIN
  IF p_url IS NULL OR length(p_url) > 2048 THEN RETURN 'invalid_url'; END IF;
  IF p_url !~* '^https://[^/\s?#]+' THEN RETURN 'https_required'; END IF;
  v_host := lower(substring(p_url FROM '^https://(?:[^@/]*@)?([^/:?#]+)'));
  IF v_host IS NULL THEN RETURN 'invalid_url'; END IF;
  IF p_url ~ '^https://[^/]*@' THEN RETURN 'credentials_in_url'; END IF;
  IF v_host = 'localhost' OR v_host ~ '\.(localhost|local|internal|lan|home)$'
     OR v_host ~ '^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)'
     OR v_host ~ '^\[' THEN
    RETURN 'private_host';
  END IF;
  RETURN NULL;
END;
$$;

-- ─── Snapshots públicos (o mesmo formato serve API e webhooks) ───────

CREATE OR REPLACE FUNCTION api_v1_reservation_json(p_property_id text, p_id text, p_include_pii boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', r.id,
    'object', 'reservation',
    'confirmation_code', r.confirmation_code,
    'status', r.status,
    'channel', r.channel,
    'external_ref', r.external_ref,
    'check_in', r.check_in_date,
    'check_out', r.check_out_date,
    'nights', r.nights,
    'adults', r.adults,
    'children', r.children,
    'currency', r.currency,
    'amounts', jsonb_build_object(
      'subtotal', r.subtotal_amount, 'tax', r.tax_amount, 'extras', r.extras_amount,
      'discount', r.discount_amount, 'total', r.total_amount
    ),
    'payment_status', r.payment_status,
    'arrival_time_estimate', r.arrival_time_estimate,
    'special_requests', r.special_requests,
    'source', CASE WHEN r.source_metadata ->> 'via' = 'api' THEN 'api' ELSE 'pms' END,
    'guest', CASE WHEN g.id IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object(
      'id', g.id,
      'name', g.full_name,
      'email', CASE WHEN p_include_pii AND NOT coalesce(g.is_incognito, false) THEN g.email END,
      'phone', CASE WHEN p_include_pii AND NOT coalesce(g.is_incognito, false) THEN g.phone END,
      'nationality', g.nationality
    )) END,
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ri.id,
        'status', ri.status,
        'room_type', CASE WHEN rt.id IS NULL THEN NULL
                          ELSE jsonb_build_object('id', rt.id, 'code', rt.code, 'name', rt.name) END,
        'room', CASE WHEN rm.id IS NULL THEN NULL
                     ELSE jsonb_build_object('id', rm.id, 'number', rm.number) END,
        'rate_plan', CASE WHEN rp.id IS NULL THEN NULL
                          ELSE jsonb_build_object('id', rp.id, 'code', rp.code, 'name', rp.name) END,
        'check_in', ri.check_in_date,
        'check_out', ri.check_out_date,
        'adults', ri.adults,
        'children', ri.children,
        'total', ri.total_amount,
        'nightly', ri.nightly_breakdown
      ) ORDER BY ri.created_at, ri.id)
      FROM reservation_items ri
      LEFT JOIN room_types rt ON rt.id = ri.room_type_id
      LEFT JOIN rooms rm      ON rm.id = ri.room_id
      LEFT JOIN rate_plans rp ON rp.id = ri.rate_plan_id
      WHERE ri.reservation_id = r.id
    ), '[]'::jsonb),
    'created_at', r.created_at,
    'updated_at', r.updated_at,
    'confirmed_at', r.confirmed_at,
    'checked_in_at', r.checked_in_at,
    'checked_out_at', r.checked_out_at,
    'cancelled_at', r.cancelled_at,
    'cancellation_reason', r.cancelled_reason
  )
  FROM reservations r
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE r.property_id = p_property_id
    AND (r.id = p_id OR r.confirmation_code = p_id)
  ORDER BY (r.id = p_id) DESC
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION api_v1_guest_json(p_property_id text, p_id text, p_include_contact boolean DEFAULT true)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', g.id,
    'object', 'guest',
    'name', g.full_name,
    'email', CASE WHEN p_include_contact AND NOT coalesce(g.is_incognito, false) THEN g.email END,
    'phone', CASE WHEN p_include_contact AND NOT coalesce(g.is_incognito, false) THEN g.phone END,
    'nationality', g.nationality,
    'city', g.city,
    'state', g.state,
    'country', g.country,
    'document', CASE WHEN g.document_number IS NULL THEN NULL ELSE jsonb_build_object(
      'type', g.document_type,
      'country', g.document_country,
      'masked', '***' || right(regexp_replace(g.document_number, '[^0-9A-Za-z]', '', 'g'), 4)
    ) END,
    'marketing_opt_in', g.marketing_opt_in,
    'loyalty_tier', g.loyalty_tier,
    'tags', coalesce(to_jsonb(g.tags), '[]'::jsonb),
    'incognito', coalesce(g.is_incognito, false),
    'created_at', g.created_at,
    'updated_at', g.updated_at
  )
  FROM hotel_guests g
  WHERE g.property_id = p_property_id AND g.id = p_id
$$;

CREATE OR REPLACE FUNCTION api_v1_room_json(p_property_id text, p_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', rm.id,
    'object', 'room',
    'number', rm.number,
    'floor', rm.floor,
    'status', rm.status,
    'housekeeping_status', rm.housekeeping_status,
    'active', rm.active,
    'room_type', CASE WHEN rt.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', rt.id, 'code', rt.code, 'name', rt.name,
      'max_occupancy', rt.max_occupancy, 'default_price', rt.default_price
    ) END,
    'last_cleaned_at', rm.last_cleaned_at,
    'updated_at', rm.updated_at
  )
  FROM rooms rm
  LEFT JOIN room_types rt ON rt.id = rm.room_type_id
  WHERE rm.property_id = p_property_id AND rm.id = p_id
$$;

CREATE OR REPLACE FUNCTION api_v1_folio_json(p_property_id text, p_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', f.id,
    'object', 'folio',
    'reservation_id', f.reservation_id,
    'status', f.status,
    'currency', f.currency,
    'total_charges', f.total_charges,
    'total_payments', f.total_payments,
    'balance', f.balance,
    'opened_at', f.opened_at,
    'closed_at', f.closed_at,
    'settled_at', f.settled_at
  )
  FROM folios f
  WHERE f.property_id = p_property_id AND f.id = p_id
$$;

CREATE OR REPLACE FUNCTION api_v1_payment_json(
  p_property_id text, p_entity_type text, p_entity_id text, p_payload jsonb, p_public_type text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out jsonb;
BEGIN
  IF p_entity_type = 'payment' THEN
    SELECT jsonb_build_object(
      'id', p.id, 'object', 'payment', 'source', 'online',
      'status', p.status, 'amount', p.amount, 'currency', p.currency,
      'method', p.method, 'provider', p.provider,
      'folio_id', p.folio_id, 'reservation_id', p.reservation_id,
      'paid_at', p.paid_at, 'refunded_at', p.refunded_at, 'refund_amount', p.refund_amount
    ) INTO v_out
    FROM payments p WHERE p.property_id = p_property_id AND p.id = p_entity_id;
  ELSIF p_entity_type = 'folio_item' THEN
    SELECT jsonb_build_object(
      'id', fi.id, 'object', 'payment', 'source', 'front_desk',
      'status', CASE WHEN fi.kind = 'refund' THEN 'refunded' ELSE 'paid' END,
      'amount', abs(fi.amount), 'currency', f.currency,
      'method', fi.payment_method, 'provider', 'manual',
      'folio_id', fi.folio_id, 'reservation_id', f.reservation_id,
      'paid_at', fi.posted_at, 'reference', fi.reference
    ) INTO v_out
    FROM folio_items fi JOIN folios f ON f.id = fi.folio_id
    WHERE fi.property_id = p_property_id AND fi.id = p_entity_id;
  ELSIF p_entity_type = 'folio' THEN
    SELECT jsonb_build_object(
      'id', NULL, 'object', 'payment', 'source', 'front_desk',
      'status', CASE WHEN p_public_type = 'payment.refunded' THEN 'refunded' ELSE 'paid' END,
      'amount', abs(coalesce((p_payload ->> 'amount')::numeric, 0)), 'currency', f.currency,
      'method', p_payload ->> 'method', 'provider', 'manual',
      'folio_id', f.id, 'reservation_id', f.reservation_id
    ) INTO v_out
    FROM folios f WHERE f.property_id = p_property_id AND f.id = p_entity_id;
  END IF;

  RETURN coalesce(v_out, jsonb_build_object(
    'id', p_entity_id, 'object', 'payment',
    'status', CASE p_public_type WHEN 'payment.refunded' THEN 'refunded' WHEN 'payment.failed' THEN 'failed' ELSE 'paid' END,
    'amount', p_payload -> 'amount', 'method', p_payload -> 'method',
    'folio_id', coalesce(p_payload ->> 'folioId', p_payload ->> 'folio_id')
  ));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('id', p_entity_id, 'object', 'payment');
END;
$$;

-- Snapshot da entidade de um evento público.
CREATE OR REPLACE FUNCTION webhook_build_object(
  p_public_type text, p_entity_type text, p_entity_id text, p_payload jsonb, p_property_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id  text;
  v_obj jsonb;
BEGIN
  IF p_public_type LIKE 'reservation.%' OR p_public_type IN ('guest.checked_in', 'guest.checked_out') THEN
    v_id := CASE WHEN p_entity_type = 'reservation' THEN p_entity_id
                 ELSE coalesce(p_payload ->> 'reservationId', p_payload ->> 'reservation_id', p_entity_id) END;
    v_obj := api_v1_reservation_json(p_property_id, v_id, true);
    RETURN coalesce(v_obj, jsonb_build_object('id', v_id, 'object', 'reservation'));
  ELSIF p_public_type IN ('guest.created', 'guest.updated') THEN
    v_id := CASE WHEN p_entity_type IN ('hotel_guest', 'guest') THEN p_entity_id
                 ELSE coalesce(p_payload ->> 'guestId', p_payload ->> 'guest_id', p_entity_id) END;
    v_obj := api_v1_guest_json(p_property_id, v_id, true);
    RETURN coalesce(v_obj, jsonb_build_object('id', v_id, 'object', 'guest'));
  ELSIF p_public_type LIKE 'payment.%' THEN
    RETURN api_v1_payment_json(p_property_id, p_entity_type, p_entity_id, p_payload, p_public_type);
  ELSIF p_public_type = 'folio.closed' THEN
    v_obj := api_v1_folio_json(p_property_id, p_entity_id);
    RETURN coalesce(v_obj, jsonb_build_object('id', p_entity_id, 'object', 'folio'));
  ELSIF p_public_type = 'room.status_changed' THEN
    v_id := CASE WHEN p_entity_type = 'room' THEN p_entity_id
                 ELSE coalesce(p_payload ->> 'roomId', p_payload ->> 'room_id', p_entity_id) END;
    v_obj := api_v1_room_json(p_property_id, v_id);
    RETURN coalesce(v_obj, jsonb_build_object('id', v_id, 'object', 'room'));
  END IF;
  RETURN jsonb_build_object('id', p_entity_id, 'object', coalesce(p_entity_type, 'unknown'));
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 4. Gatilhos: event_log → fila de webhooks; payments → event_log
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION webhook_enqueue_from_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_public  text;
  v_object  jsonb;
  v_details jsonb;
  v_dedupe  boolean;
  v_ep      record;
BEGIN
  IF NEW.property_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_public := webhook_map_event(NEW.event_type, NEW.payload);
  IF v_public IS NULL THEN
    RETURN NULL;
  END IF;

  -- Caminho rápido: hotel sem endpoint inscrito não paga nada além disto.
  IF NOT EXISTS (
    SELECT 1 FROM webhook_endpoints e
     WHERE e.property_id = NEW.property_id AND e.active
       AND (e.events @> ARRAY['*']::text[] OR e.events @> ARRAY[v_public])
  ) THEN
    RETURN NULL;
  END IF;

  BEGIN
    v_object  := webhook_build_object(v_public, NEW.entity_type, NEW.entity_id, NEW.payload, NEW.property_id);
    v_details := coalesce(NEW.payload, '{}'::jsonb) - 'actorId' - 'actor_id' - 'api_key_id';
    -- Mesmo evento de origem para a mesma entidade = duplicata vinda de
    -- fluxos diferentes (ex.: RPC de pagamentos + gatilho de payments).
    v_dedupe  := (v_public LIKE 'payment.%' AND NEW.entity_type = 'payment')
                 OR v_public = 'folio.closed';

    FOR v_ep IN
      SELECT e.id, e.api_version FROM webhook_endpoints e
       WHERE e.property_id = NEW.property_id AND e.active
         AND (e.events @> ARRAY['*']::text[] OR e.events @> ARRAY[v_public])
    LOOP
      IF v_dedupe AND NEW.entity_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM webhook_deliveries d
         WHERE d.endpoint_id = v_ep.id AND d.event_type = v_public
           AND d.entity_id = NEW.entity_id AND NOT d.is_test
           AND (v_public = 'folio.closed' OR d.payload #>> '{data,source_event}' = NEW.event_type)
      ) THEN
        CONTINUE;
      END IF;

      INSERT INTO webhook_deliveries (property_id, endpoint_id, event_id, event_type, entity_type, entity_id, payload)
      VALUES (
        NEW.property_id, v_ep.id, NEW.id, v_public, NEW.entity_type, NEW.entity_id,
        jsonb_build_object(
          'id', NEW.id,
          'object', 'event',
          'type', v_public,
          'api_version', v_ep.api_version,
          'created_at', NEW.created_at,
          'property_id', NEW.property_id,
          'livemode', true,
          'data', jsonb_build_object(
            'object', v_object,
            'source_event', NEW.event_type,
            'details', v_details
          )
        )
      )
      ON CONFLICT DO NOTHING;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    -- Nunca derruba check-in, cancelamento etc. por causa de webhook.
    RAISE WARNING 'webhook_enqueue_from_event(%): %', NEW.event_type, SQLERRM;
  END;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS event_log_webhook_enqueue ON event_log;
CREATE TRIGGER event_log_webhook_enqueue
  AFTER INSERT ON event_log
  FOR EACH ROW EXECUTE FUNCTION webhook_enqueue_from_event();

CREATE OR REPLACE FUNCTION payments_emit_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text;
BEGIN
  IF NEW.status NOT IN ('paid', 'refunded', 'partially_refunded', 'failed') THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NULL;
  END IF;

  v_type := 'payment.' || NEW.status;
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM event_log
       WHERE entity_type = 'payment' AND entity_id = NEW.id AND event_type = v_type
    ) THEN
      INSERT INTO event_log (event_type, source_service, property_id, actor_role, entity_type, entity_id, payload)
      VALUES (v_type, 'finance-intel', NEW.property_id, 'system', 'payment', NEW.id,
              jsonb_strip_nulls(jsonb_build_object(
                'amount', CASE WHEN NEW.status IN ('refunded', 'partially_refunded') THEN coalesce(NEW.refund_amount, NEW.amount) ELSE NEW.amount END,
                'method', NEW.method,
                'provider', NEW.provider,
                'folioId', NEW.folio_id,
                'reservationId', NEW.reservation_id
              )));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'payments_emit_status_event(%): %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

-- Diferido para o COMMIT: quando o fluxo de pagamentos (migration 109) já
-- registrou payment.<status> na mesma transação, o NOT EXISTS enxerga e não
-- duplica. Atualizações diretas (rotas legadas) ganham o evento aqui.
DROP TRIGGER IF EXISTS payments_status_event ON payments;
CREATE CONSTRAINT TRIGGER payments_status_event
  AFTER INSERT OR UPDATE OF status ON payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION payments_emit_status_event();

-- ═════════════════════════════════════════════════════════════════════
-- 5. RPCs de gestão (owner/manager, via painel /manager/developers)
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION developer_overview(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out jsonb;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  SELECT jsonb_build_object(
    'keys_active',  (SELECT count(*) FROM api_keys k WHERE k.property_id = p_property_id AND k.revoked_at IS NULL),
    'keys_live',    (SELECT count(*) FROM api_keys k WHERE k.property_id = p_property_id AND k.revoked_at IS NULL AND k.environment = 'live'),
    'keys_test',    (SELECT count(*) FROM api_keys k WHERE k.property_id = p_property_id AND k.revoked_at IS NULL AND k.environment = 'test'),
    'requests_24h', (SELECT count(*) FROM api_request_log l WHERE l.property_id = p_property_id AND l.created_at > now() - interval '24 hours'),
    'errors_24h',   (SELECT count(*) FROM api_request_log l WHERE l.property_id = p_property_id AND l.created_at > now() - interval '24 hours' AND l.status >= 400),
    'last_request_at', (SELECT max(l.created_at) FROM api_request_log l WHERE l.property_id = p_property_id),
    'endpoints_active', (SELECT count(*) FROM webhook_endpoints e WHERE e.property_id = p_property_id AND e.active),
    'endpoints_total',  (SELECT count(*) FROM webhook_endpoints e WHERE e.property_id = p_property_id),
    'deliveries_24h',   (SELECT count(*) FROM webhook_deliveries d WHERE d.property_id = p_property_id AND d.created_at > now() - interval '24 hours' AND NOT d.is_test),
    'succeeded_24h',    (SELECT count(*) FROM webhook_deliveries d WHERE d.property_id = p_property_id AND d.created_at > now() - interval '24 hours' AND NOT d.is_test AND d.status = 'succeeded'),
    'failed_24h',       (SELECT count(*) FROM webhook_deliveries d WHERE d.property_id = p_property_id AND d.created_at > now() - interval '24 hours' AND NOT d.is_test AND d.status = 'failed'),
    'queue',            (SELECT count(*) FROM webhook_deliveries d WHERE d.property_id = p_property_id AND d.status IN ('pending', 'retrying', 'sending'))
  ) INTO v_out;

  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION api_key_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM api_assert_manager(p_property_id);

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', k.id,
      'name', k.name,
      'environment', k.environment,
      'prefix', k.prefix,
      'last4', k.last4,
      'scopes', to_jsonb(k.scopes),
      'rate_limit_per_minute', k.rate_limit_per_minute,
      'request_count', k.request_count,
      'last_used_at', k.last_used_at,
      'last_used_ip', k.last_used_ip,
      'expires_at', k.expires_at,
      'revoked_at', k.revoked_at,
      'revoked_reason', k.revoked_reason,
      'created_at', k.created_at,
      'created_by_name', p.name,
      'requests_24h', (SELECT count(*) FROM api_request_log l WHERE l.api_key_id = k.id AND l.created_at > now() - interval '24 hours'),
      'errors_24h', (SELECT count(*) FROM api_request_log l WHERE l.api_key_id = k.id AND l.created_at > now() - interval '24 hours' AND l.status >= 400)
    ) ORDER BY (k.revoked_at IS NULL) DESC, k.created_at DESC)
    FROM api_keys k
    LEFT JOIN profiles p ON p.id = k.created_by
    WHERE k.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION api_key_create(
  p_property_id  text,
  p_name         text,
  p_environment  text DEFAULT 'test',
  p_scopes       text[] DEFAULT NULL,
  p_rate_limit   integer DEFAULT 120
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_scopes text[];
  v_rand   text;
  v_secret text;
  v_prefix text;
  v_id     text;
  v_try    integer := 0;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  IF p_name IS NULL OR length(trim(p_name)) = 0 OR length(trim(p_name)) > 80 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  IF p_environment NOT IN ('test', 'live') THEN
    RAISE EXCEPTION 'invalid_environment' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT s ORDER BY s), ARRAY[]::text[]) INTO v_scopes
    FROM unnest(coalesce(p_scopes, ARRAY['availability:read', 'rates:read', 'rooms:read']::text[])) AS s;
  IF cardinality(v_scopes) = 0 OR NOT (v_scopes <@ api_public_scopes()) THEN
    RAISE EXCEPTION 'invalid_scopes' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_rate_limit, 120) NOT BETWEEN 1 AND 6000 THEN
    RAISE EXCEPTION 'invalid_rate_limit' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM api_keys WHERE property_id = p_property_id AND revoked_at IS NULL) >= 25 THEN
    RAISE EXCEPTION 'too_many_keys' USING ERRCODE = '22023';
  END IF;

  LOOP
    v_try    := v_try + 1;
    v_rand   := api_random_token(40);
    v_secret := 'mh_' || p_environment || '_' || v_rand;
    v_prefix := 'mh_' || p_environment || '_' || left(v_rand, 8);
    BEGIN
      INSERT INTO api_keys (property_id, name, environment, prefix, last4, key_hash, scopes,
                            rate_limit_per_minute, created_by)
      VALUES (p_property_id, trim(p_name), p_environment, v_prefix, right(v_secret, 4),
              encode(sha256(convert_to(v_secret, 'UTF8')), 'hex'), v_scopes,
              coalesce(p_rate_limit, 120), api_current_profile_id())
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try >= 3 THEN RAISE; END IF;
    END;
  END LOOP;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('api_key.created', 'platform', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'api_key', v_id,
          jsonb_build_object('name', trim(p_name), 'environment', p_environment, 'prefix', v_prefix, 'scopes', to_jsonb(v_scopes)));

  -- Único momento em que o segredo existe fora do servidor de quem chama.
  RETURN jsonb_build_object(
    'id', v_id,
    'secret', v_secret,
    'prefix', v_prefix,
    'last4', right(v_secret, 4),
    'environment', p_environment,
    'scopes', to_jsonb(v_scopes)
  );
END;
$$;

CREATE OR REPLACE FUNCTION api_key_revoke(p_property_id text, p_key_id text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix text;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  UPDATE api_keys
     SET revoked_at = now(), revoked_reason = NULLIF(trim(coalesce(p_reason, '')), '')
   WHERE id = p_key_id AND property_id = p_property_id AND revoked_at IS NULL
  RETURNING prefix INTO v_prefix;

  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'key_not_found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('api_key.revoked', 'platform', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'api_key', p_key_id, jsonb_strip_nulls(jsonb_build_object('prefix', v_prefix, 'reason', NULLIF(trim(coalesce(p_reason, '')), ''))));

  RETURN jsonb_build_object('ok', true, 'id', p_key_id, 'revoked_at', now());
END;
$$;

CREATE OR REPLACE FUNCTION api_request_list(p_property_id text, p_key_id text DEFAULT NULL, p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM api_assert_manager(p_property_id);

  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC)
    FROM (
      SELECT l.id, l.api_key_id, k.name AS key_name, k.prefix AS key_prefix, l.method, l.path,
             l.status, l.duration_ms, l.error_code, l.ip, l.idempotency_key, l.created_at
        FROM api_request_log l
        LEFT JOIN api_keys k ON k.id = l.api_key_id
       WHERE l.property_id = p_property_id
         AND (p_key_id IS NULL OR l.api_key_id = p_key_id)
       ORDER BY l.created_at DESC
       LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION webhook_endpoint_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM api_assert_manager(p_property_id);

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', e.id,
      'url', e.url,
      'description', e.description,
      'events', to_jsonb(e.events),
      'active', e.active,
      'disabled_reason', e.disabled_reason,
      'consecutive_failures', e.consecutive_failures,
      'api_version', e.api_version,
      'created_at', e.created_at,
      'updated_at', e.updated_at,
      'stats', (
        SELECT jsonb_build_object(
          'deliveries_24h', count(*) FILTER (WHERE d.created_at > now() - interval '24 hours' AND NOT d.is_test),
          'succeeded_24h', count(*) FILTER (WHERE d.created_at > now() - interval '24 hours' AND NOT d.is_test AND d.status = 'succeeded'),
          'failed_24h', count(*) FILTER (WHERE d.created_at > now() - interval '24 hours' AND NOT d.is_test AND d.status = 'failed'),
          'queue', count(*) FILTER (WHERE d.status IN ('pending', 'retrying', 'sending')),
          'last_delivery_at', max(d.last_attempt_at),
          'last_status', (SELECT d2.status FROM webhook_deliveries d2 WHERE d2.endpoint_id = e.id
                           AND d2.last_attempt_at IS NOT NULL ORDER BY d2.last_attempt_at DESC LIMIT 1)
        )
        FROM webhook_deliveries d WHERE d.endpoint_id = e.id
      )
    ) ORDER BY e.active DESC, e.created_at DESC)
    FROM webhook_endpoints e
    WHERE e.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION webhook_endpoint_create(
  p_property_id  text,
  p_url          text,
  p_description  text DEFAULT NULL,
  p_events       text[] DEFAULT ARRAY['*']::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_err    text;
  v_events text[];
  v_secret text;
  v_id     text;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  v_err := webhook_url_error(trim(p_url));
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION '%', v_err USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT ev ORDER BY ev), ARRAY[]::text[]) INTO v_events
    FROM unnest(coalesce(p_events, ARRAY['*']::text[])) AS ev;
  IF cardinality(v_events) = 0 OR NOT (v_events <@ (webhook_public_events() || ARRAY['*']::text[])) THEN
    RAISE EXCEPTION 'invalid_events' USING ERRCODE = '22023';
  END IF;
  IF '*' = ANY (v_events) THEN
    v_events := ARRAY['*']::text[];
  END IF;

  IF (SELECT count(*) FROM webhook_endpoints WHERE property_id = p_property_id) >= 10 THEN
    RAISE EXCEPTION 'too_many_endpoints' USING ERRCODE = '22023';
  END IF;

  v_secret := 'whsec_' || api_random_token(40);

  INSERT INTO webhook_endpoints (property_id, url, description, secret, events, created_by)
  VALUES (p_property_id, trim(p_url), NULLIF(trim(coalesce(p_description, '')), ''), v_secret, v_events,
          api_current_profile_id())
  RETURNING id INTO v_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('webhook_endpoint.created', 'platform', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'webhook_endpoint', v_id, jsonb_build_object('url', trim(p_url), 'events', to_jsonb(v_events)));

  RETURN jsonb_build_object('id', v_id, 'secret', v_secret, 'url', trim(p_url), 'events', to_jsonb(v_events));
END;
$$;

CREATE OR REPLACE FUNCTION webhook_endpoint_update(
  p_property_id  text,
  p_endpoint_id  text,
  p_url          text DEFAULT NULL,
  p_description  text DEFAULT NULL,
  p_events       text[] DEFAULT NULL,
  p_active       boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_err    text;
  v_events text[];
  v_row    webhook_endpoints%ROWTYPE;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  IF p_url IS NOT NULL THEN
    v_err := webhook_url_error(trim(p_url));
    IF v_err IS NOT NULL THEN
      RAISE EXCEPTION '%', v_err USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_events IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT ev ORDER BY ev), ARRAY[]::text[]) INTO v_events FROM unnest(p_events) AS ev;
    IF cardinality(v_events) = 0 OR NOT (v_events <@ (webhook_public_events() || ARRAY['*']::text[])) THEN
      RAISE EXCEPTION 'invalid_events' USING ERRCODE = '22023';
    END IF;
    IF '*' = ANY (v_events) THEN
      v_events := ARRAY['*']::text[];
    END IF;
  END IF;

  UPDATE webhook_endpoints SET
    url         = coalesce(trim(p_url), url),
    description = CASE WHEN p_description IS NULL THEN description ELSE NULLIF(trim(p_description), '') END,
    events      = coalesce(v_events, events),
    active      = coalesce(p_active, active),
    -- Reativar zera o contador de falhas e o motivo da desativação.
    consecutive_failures = CASE WHEN p_active IS TRUE AND NOT active THEN 0 ELSE consecutive_failures END,
    disabled_reason = CASE
      WHEN p_active IS TRUE THEN NULL
      WHEN p_active IS FALSE AND active THEN 'paused_by_user'
      ELSE disabled_reason END,
    updated_at  = now()
  WHERE id = p_endpoint_id AND property_id = p_property_id
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'endpoint_not_found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('webhook_endpoint.updated', 'platform', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'webhook_endpoint', v_row.id,
          jsonb_build_object('url', v_row.url, 'events', to_jsonb(v_row.events), 'active', v_row.active));

  RETURN jsonb_build_object('id', v_row.id, 'url', v_row.url, 'events', to_jsonb(v_row.events),
                            'active', v_row.active, 'disabled_reason', v_row.disabled_reason);
END;
$$;

CREATE OR REPLACE FUNCTION webhook_endpoint_rotate_secret(p_property_id text, p_endpoint_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_secret text := 'whsec_' || api_random_token(40);
  v_id     text;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  UPDATE webhook_endpoints SET secret = v_secret, updated_at = now()
   WHERE id = p_endpoint_id AND property_id = p_property_id
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'endpoint_not_found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('webhook_endpoint.secret_rotated', 'platform', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'webhook_endpoint', v_id, '{}'::jsonb);

  RETURN jsonb_build_object('id', v_id, 'secret', v_secret);
END;
$$;

CREATE OR REPLACE FUNCTION webhook_endpoint_delete(p_property_id text, p_endpoint_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url text;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  DELETE FROM webhook_endpoints WHERE id = p_endpoint_id AND property_id = p_property_id
  RETURNING url INTO v_url;

  IF v_url IS NULL THEN
    RAISE EXCEPTION 'endpoint_not_found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('webhook_endpoint.deleted', 'platform', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'webhook_endpoint', p_endpoint_id, jsonb_build_object('url', v_url));

  RETURN jsonb_build_object('ok', true, 'id', p_endpoint_id);
END;
$$;

-- Evento de teste com dados fictícios (nunca PII real). Uma tentativa só.
CREATE OR REPLACE FUNCTION webhook_send_test(
  p_property_id  text,
  p_endpoint_id  text,
  p_event_type   text DEFAULT 'reservation.created'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ep      webhook_endpoints%ROWTYPE;
  v_evt_id  text := 'evt_test_' || lower(api_random_token(20));
  v_object  jsonb;
  v_id      text;
  v_ci      date := CURRENT_DATE + 14;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  SELECT * INTO v_ep FROM webhook_endpoints WHERE id = p_endpoint_id AND property_id = p_property_id;
  IF v_ep.id IS NULL THEN
    RAISE EXCEPTION 'endpoint_not_found' USING ERRCODE = '22023';
  END IF;
  IF NOT (p_event_type = ANY (webhook_public_events())) THEN
    RAISE EXCEPTION 'invalid_event_type' USING ERRCODE = '22023';
  END IF;

  v_object := CASE
    WHEN p_event_type LIKE 'reservation.%' OR p_event_type IN ('guest.checked_in', 'guest.checked_out') THEN
      jsonb_build_object(
        'id', 'res_test_0001', 'object', 'reservation', 'confirmation_code', 'MH-TESTE',
        'status', CASE p_event_type
                    WHEN 'reservation.cancelled' THEN 'cancelled'
                    WHEN 'reservation.no_show' THEN 'no_show'
                    WHEN 'guest.checked_in' THEN 'checked_in'
                    WHEN 'guest.checked_out' THEN 'checked_out'
                    ELSE 'confirmed' END,
        'channel', 'direct', 'external_ref', NULL,
        'check_in', v_ci, 'check_out', v_ci + 3, 'nights', 3, 'adults', 2, 'children', 0,
        'currency', 'BRL',
        'amounts', jsonb_build_object('subtotal', 2670.00, 'tax', 0, 'extras', 0, 'discount', 0, 'total', 2670.00),
        'payment_status', 'unpaid', 'source', 'api',
        'guest', jsonb_build_object('id', 'hg_test_0001', 'name', 'Hóspede Teste', 'email', 'hospede.teste@exemplo.com.br'),
        'rooms', jsonb_build_array(jsonb_build_object(
          'id', 'ri_test_0001', 'status', 'pending',
          'room_type', jsonb_build_object('id', 'rt_test', 'code', 'DLX', 'name', 'Deluxe'),
          'room', NULL, 'rate_plan', jsonb_build_object('id', 'rp_test', 'code', 'BAR', 'name', 'Tarifa flexível'),
          'check_in', v_ci, 'check_out', v_ci + 3, 'adults', 2, 'children', 0, 'total', 2670.00,
          'nightly', jsonb_build_array(
            jsonb_build_object('date', v_ci, 'price', 890.00),
            jsonb_build_object('date', v_ci + 1, 'price', 890.00),
            jsonb_build_object('date', v_ci + 2, 'price', 890.00)))),
        'created_at', now(), 'updated_at', now())
    WHEN p_event_type LIKE 'guest.%' THEN
      jsonb_build_object('id', 'hg_test_0001', 'object', 'guest', 'name', 'Hóspede Teste',
                         'email', 'hospede.teste@exemplo.com.br', 'phone', '+55 11 90000-0000',
                         'nationality', 'BR', 'city', 'São Paulo', 'state', 'SP', 'country', 'BR',
                         'marketing_opt_in', false, 'tags', '[]'::jsonb, 'incognito', false,
                         'created_at', now(), 'updated_at', now())
    WHEN p_event_type LIKE 'payment.%' THEN
      jsonb_build_object('id', 'pay_test_0001', 'object', 'payment', 'source', 'online',
                         'status', CASE p_event_type WHEN 'payment.refunded' THEN 'refunded' WHEN 'payment.failed' THEN 'failed' ELSE 'paid' END,
                         'amount', 890.00, 'currency', 'BRL', 'method', 'pix', 'provider', 'asaas',
                         'folio_id', 'fo_test_0001', 'reservation_id', 'res_test_0001', 'paid_at', now())
    WHEN p_event_type = 'folio.closed' THEN
      jsonb_build_object('id', 'fo_test_0001', 'object', 'folio', 'reservation_id', 'res_test_0001',
                         'status', 'closed', 'currency', 'BRL', 'total_charges', 2670.00,
                         'total_payments', 2670.00, 'balance', 0, 'opened_at', now() - interval '3 days',
                         'closed_at', now())
    ELSE
      jsonb_build_object('id', 'rm_test_101', 'object', 'room', 'number', '101', 'floor', '1',
                         'status', 'available', 'housekeeping_status', 'clean', 'active', true,
                         'room_type', jsonb_build_object('id', 'rt_test', 'code', 'STD', 'name', 'Standard'),
                         'updated_at', now())
  END;

  INSERT INTO webhook_deliveries (property_id, endpoint_id, event_id, event_type, payload, max_attempts, is_test, next_retry_at)
  VALUES (
    p_property_id, v_ep.id, v_evt_id, p_event_type,
    jsonb_build_object(
      'id', v_evt_id, 'object', 'event', 'type', p_event_type, 'api_version', v_ep.api_version,
      'created_at', now(), 'property_id', p_property_id, 'livemode', false,
      'data', jsonb_build_object('object', v_object, 'source_event', 'test', 'details', '{}'::jsonb)
    ),
    1, true, now()
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'delivery_id', v_id, 'event_id', v_evt_id);
END;
$$;

CREATE OR REPLACE FUNCTION webhook_delivery_list(
  p_property_id  text,
  p_endpoint_id  text DEFAULT NULL,
  p_status       text DEFAULT NULL,
  p_limit        integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM api_assert_manager(p_property_id);

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id,
      'endpoint_id', d.endpoint_id,
      'endpoint_url', e.url,
      'event_id', d.event_id,
      'event_type', d.event_type,
      'entity_type', d.entity_type,
      'entity_id', d.entity_id,
      'payload', d.payload,
      'status', d.status,
      'attempts', d.attempts,
      'max_attempts', d.max_attempts,
      'next_retry_at', d.next_retry_at,
      'last_attempt_at', d.last_attempt_at,
      'delivered_at', d.delivered_at,
      'response_status', d.response_status,
      'response_body', d.response_body,
      'response_ms', d.response_ms,
      'error', d.error,
      'attempt_log', d.attempt_log,
      'is_test', d.is_test,
      'created_at', d.created_at
    ) ORDER BY d.created_at DESC)
    FROM (
      SELECT * FROM webhook_deliveries d0
       WHERE d0.property_id = p_property_id
         AND (p_endpoint_id IS NULL OR d0.endpoint_id = p_endpoint_id)
         AND (p_status IS NULL OR d0.status = p_status
              OR (p_status = 'retrying' AND d0.status IN ('pending', 'retrying', 'sending')))
       ORDER BY d0.created_at DESC
       LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) d
    JOIN webhook_endpoints e ON e.id = d.endpoint_id
  ), '[]'::jsonb);
END;
$$;

-- Reenvio manual: mais uma tentativa, agora.
CREATE OR REPLACE FUNCTION webhook_delivery_retry(p_property_id text, p_delivery_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text;
BEGIN
  PERFORM api_assert_manager(p_property_id);

  UPDATE webhook_deliveries SET
    status        = 'pending',
    next_retry_at = now(),
    locked_until  = NULL,
    max_attempts  = least(greatest(max_attempts, attempts + 1), 30),
    updated_at    = now()
  WHERE id = p_delivery_id AND property_id = p_property_id
    AND (status <> 'sending' OR locked_until < now())
    AND attempts < 30
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'delivery_not_retryable' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object('ok', true, 'delivery_id', v_id);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 6. RPCs de servidor (service_role): autenticação, log, despacho
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION api_key_authenticate(p_key_hash text, p_ip text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key    api_keys%ROWTYPE;
  v_window timestamptz := date_trunc('minute', now());
  v_hits   integer;
BEGIN
  SELECT * INTO v_key FROM api_keys WHERE key_hash = p_key_hash;
  IF v_key.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_api_key');
  END IF;
  IF v_key.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'api_key_revoked');
  END IF;
  IF v_key.expires_at IS NOT NULL AND v_key.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'api_key_expired');
  END IF;

  INSERT INTO api_rate_counters (api_key_id, window_start, hits)
  VALUES (v_key.id, v_window, 1)
  ON CONFLICT (api_key_id, window_start) DO UPDATE SET hits = api_rate_counters.hits + 1
  RETURNING hits INTO v_hits;

  UPDATE api_keys
     SET last_used_at = now(), last_used_ip = left(p_ip, 64), request_count = request_count + 1
   WHERE id = v_key.id;

  RETURN jsonb_build_object(
    'ok', true,
    'key_id', v_key.id,
    'property_id', v_key.property_id,
    'environment', v_key.environment,
    'prefix', v_key.prefix,
    'scopes', to_jsonb(v_key.scopes),
    'rate_limit', v_key.rate_limit_per_minute,
    'hits', v_hits,
    'window_reset', extract(epoch FROM v_window + interval '1 minute')::bigint
  );
END;
$$;

CREATE OR REPLACE FUNCTION api_request_log_write(
  p_request_id       text,
  p_api_key_id       text,
  p_property_id      text,
  p_method           text,
  p_path             text,
  p_status           integer,
  p_duration_ms      integer DEFAULT NULL,
  p_error_code       text DEFAULT NULL,
  p_ip               text DEFAULT NULL,
  p_user_agent       text DEFAULT NULL,
  p_idempotency_key  text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO api_request_log (id, property_id, api_key_id, method, path, status, duration_ms,
                               error_code, ip, user_agent, idempotency_key)
  VALUES (p_request_id, p_property_id, p_api_key_id, left(p_method, 10), left(p_path, 300), p_status,
          p_duration_ms, left(p_error_code, 80), left(p_ip, 64), left(p_user_agent, 300),
          left(p_idempotency_key, 255))
  ON CONFLICT (id) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION webhook_claim_batch(p_limit integer DEFAULT 25, p_delivery_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out jsonb;
BEGIN
  IF p_delivery_id IS NULL THEN
    -- Fila antiga demais vira falha definitiva (endpoint pausado por dias etc.).
    UPDATE webhook_deliveries
       SET status = 'failed', next_retry_at = NULL, error = coalesce(error, 'expired'), updated_at = now()
     WHERE status IN ('pending', 'retrying') AND created_at < now() - interval '3 days';
    -- Worker morreu no meio sem tentativas restantes.
    UPDATE webhook_deliveries
       SET status = 'failed', next_retry_at = NULL, locked_until = NULL,
           error = coalesce(error, 'worker_timeout'), updated_at = now()
     WHERE status = 'sending' AND locked_until < now() AND attempts >= max_attempts;
  END IF;

  WITH picked AS (
    SELECT d.id
      FROM webhook_deliveries d
      JOIN webhook_endpoints e ON e.id = d.endpoint_id
     WHERE (p_delivery_id IS NULL OR d.id = p_delivery_id)
       AND (p_delivery_id IS NOT NULL OR e.active)
       AND d.attempts < d.max_attempts
       AND (
         (d.status IN ('pending', 'retrying') AND (p_delivery_id IS NOT NULL OR d.next_retry_at <= now()))
         OR (d.status = 'sending' AND d.locked_until < now())
       )
     ORDER BY d.next_retry_at NULLS FIRST, d.created_at
     LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
     FOR UPDATE OF d SKIP LOCKED
  ), upd AS (
    UPDATE webhook_deliveries d
       SET status = 'sending',
           attempts = d.attempts + 1,
           locked_until = now() + interval '2 minutes',
           last_attempt_at = now(),
           updated_at = now()
      FROM picked
     WHERE d.id = picked.id
    RETURNING d.id, d.endpoint_id, d.event_type, d.payload, d.attempts, d.max_attempts, d.is_test
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id,
    'endpoint_id', u.endpoint_id,
    'url', e.url,
    'secret', e.secret,
    'event_type', u.event_type,
    'payload', u.payload,
    'attempt', u.attempts,
    'max_attempts', u.max_attempts,
    'is_test', u.is_test
  )), '[]'::jsonb) INTO v_out
  FROM upd u JOIN webhook_endpoints e ON e.id = u.endpoint_id;

  RETURN v_out;
END;
$$;

-- Resultado de uma tentativa. Backoff exponencial: 1, 2, 4, 8… min
-- (teto 12 h) + até 20% de jitter. Padrão 12 tentativas ≈ 29 h.
CREATE OR REPLACE FUNCTION webhook_delivery_report(
  p_delivery_id    text,
  p_success        boolean,
  p_status_code    integer DEFAULT NULL,
  p_response_body  text DEFAULT NULL,
  p_error          text DEFAULT NULL,
  p_duration_ms    integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_d      webhook_deliveries%ROWTYPE;
  v_status text;
  v_next   timestamptz;
BEGIN
  SELECT * INTO v_d FROM webhook_deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF v_d.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'delivery_not_found');
  END IF;

  IF p_success THEN
    v_status := 'succeeded';
  ELSIF v_d.attempts >= v_d.max_attempts THEN
    v_status := 'failed';
  ELSE
    v_status := 'retrying';
    v_next := now() + least(interval '1 minute' * power(2, greatest(v_d.attempts - 1, 0)), interval '12 hours')
                      * (1 + random() * 0.2);
  END IF;

  UPDATE webhook_deliveries SET
    status          = v_status,
    next_retry_at   = v_next,
    locked_until    = NULL,
    response_status = p_status_code,
    response_body   = left(p_response_body, 4096),
    response_ms     = p_duration_ms,
    error           = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error, 'HTTP ' || p_status_code), 500) END,
    delivered_at    = CASE WHEN p_success THEN now() ELSE delivered_at END,
    attempt_log     = (
      SELECT coalesce(jsonb_agg(x ORDER BY ord), '[]'::jsonb)
        FROM (
          SELECT x, ord FROM jsonb_array_elements(
            v_d.attempt_log || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
              'attempt', v_d.attempts, 'at', now(), 'status', p_status_code,
              'ms', p_duration_ms, 'error', left(p_error, 200), 'ok', p_success
            )))
          ) WITH ORDINALITY AS t(x, ord)
          ORDER BY ord DESC LIMIT 30
        ) s
    ),
    updated_at      = now()
  WHERE id = p_delivery_id;

  IF NOT v_d.is_test THEN
    IF p_success THEN
      UPDATE webhook_endpoints SET consecutive_failures = 0
       WHERE id = v_d.endpoint_id AND consecutive_failures <> 0;
    ELSIF v_status = 'failed' THEN
      UPDATE webhook_endpoints SET
        consecutive_failures = consecutive_failures + 1,
        active          = CASE WHEN consecutive_failures + 1 >= 15 THEN false ELSE active END,
        disabled_reason = CASE WHEN consecutive_failures + 1 >= 15 THEN 'auto_disabled_failures' ELSE disabled_reason END,
        updated_at      = now()
      WHERE id = v_d.endpoint_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', v_status, 'attempt', v_d.attempts, 'next_retry_at', v_next);
END;
$$;

CREATE OR REPLACE FUNCTION public_api_housekeeping()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_counters integer; v_idem integer; v_logs integer; v_deliv integer;
BEGIN
  DELETE FROM api_rate_counters WHERE window_start < now() - interval '1 hour';
  GET DIAGNOSTICS v_counters = ROW_COUNT;
  DELETE FROM api_idempotency_keys WHERE created_at < now() - interval '24 hours';
  GET DIAGNOSTICS v_idem = ROW_COUNT;
  DELETE FROM api_request_log WHERE created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_logs = ROW_COUNT;
  DELETE FROM webhook_deliveries WHERE status IN ('succeeded', 'failed') AND created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_deliv = ROW_COUNT;
  RETURN jsonb_build_object('rate_counters', v_counters, 'idempotency', v_idem, 'request_log', v_logs, 'deliveries', v_deliv);
END;
$$;

-- LGPD: anonimização de hóspede. Payloads de webhook e respostas guardadas
-- por idempotência são cópias do cadastro; esta função apaga o dado pessoal
-- delas. Feita para ser chamada pela rotina de anonimização (privacy__*).
CREATE OR REPLACE FUNCTION public_api_scrub_guest(p_property_id text, p_guest_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_redacted jsonb := jsonb_build_object('id', p_guest_id, 'name', 'Hóspede anonimizado', 'redacted', true);
  v_guest_obj integer;
  v_res_obj   integer;
  v_idem      integer;
BEGIN
  UPDATE webhook_deliveries
     SET payload = jsonb_set(
           jsonb_set(payload, '{data,object}', v_redacted || jsonb_build_object('object', 'guest')),
           '{data,details}', '{}'::jsonb),
         updated_at = now()
   WHERE property_id = p_property_id
     AND payload #>> '{data,object,object}' = 'guest'
     AND payload #>> '{data,object,id}' = p_guest_id;
  GET DIAGNOSTICS v_guest_obj = ROW_COUNT;

  UPDATE webhook_deliveries
     SET payload = jsonb_set(
           jsonb_set(payload, '{data,object,guest}', v_redacted),
           '{data,details}', '{}'::jsonb),
         updated_at = now()
   WHERE property_id = p_property_id
     AND payload #>> '{data,object,guest,id}' = p_guest_id;
  GET DIAGNOSTICS v_res_obj = ROW_COUNT;

  UPDATE api_idempotency_keys ik
     SET response_body = jsonb_set(ik.response_body, '{guest}', v_redacted)
    FROM api_keys k
   WHERE k.id = ik.api_key_id AND k.property_id = p_property_id
     AND ik.response_body #>> '{guest,id}' = p_guest_id;
  GET DIAGNOSTICS v_idem = ROW_COUNT;

  RETURN jsonb_build_object('webhook_deliveries', v_guest_obj + v_res_obj, 'idempotency_responses', v_idem);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 7. RPCs de dados da API v1 (service_role; property vem da chave)
-- ═════════════════════════════════════════════════════════════════════

-- Disponibilidade por tipo de quarto e dia (inclui reservas ainda sem
-- quarto atribuído, ao contrário de public_availability).
CREATE OR REPLACE FUNCTION api_v1_availability(
  p_property_id   text,
  p_from          date,
  p_to            date,
  p_room_type_id  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_to        date := least(p_to, p_from + 92);
  v_has_plans boolean;
  v_types     jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'Intervalo de datas inválido.', 'to');
  END IF;

  SELECT EXISTS (SELECT 1 FROM rate_plans WHERE property_id = p_property_id AND active) INTO v_has_plans;

  WITH days AS (
    SELECT generate_series(p_from, v_to, interval '1 day')::date AS d
  ),
  types AS (
    SELECT * FROM room_types
     WHERE property_id = p_property_id AND active
       AND (p_room_type_id IS NULL OR id = p_room_type_id)
  ),
  inv AS (
    SELECT room_type_id, count(*)::int AS total
      FROM rooms
     WHERE property_id = p_property_id AND active AND status <> 'out_of_order'
     GROUP BY room_type_id
  ),
  booked AS (
    SELECT ri.room_type_id, dd.d, count(*)::int AS n
      FROM reservation_items ri
      JOIN reservations r ON r.id = ri.reservation_id
      JOIN days dd ON dd.d >= ri.check_in_date AND dd.d < ri.check_out_date
     WHERE ri.property_id = p_property_id
       AND ri.status IN ('pending', 'assigned', 'in_house')
       AND r.status IN ('tentative', 'confirmed', 'checked_in')
     GROUP BY ri.room_type_id, dd.d
  ),
  prices AS (
    SELECT t.id AS room_type_id, dd.d,
           min(coalesce(ra.price, t.default_price))
             FILTER (WHERE NOT coalesce(ra.stop_sell, false)) AS min_price,
           count(*) FILTER (WHERE NOT coalesce(ra.stop_sell, false)) AS sellable,
           coalesce(bool_and(coalesce(ra.closed_to_arrival, false))
             FILTER (WHERE NOT coalesce(ra.stop_sell, false)), false) AS cta
      FROM types t
      CROSS JOIN days dd
      JOIN rate_plans p ON p.property_id = p_property_id AND p.active
                       AND (p.valid_from IS NULL OR dd.d >= p.valid_from)
                       AND (p.valid_to IS NULL OR dd.d <= p.valid_to)
      LEFT JOIN rates ra ON ra.rate_plan_id = p.id AND ra.room_type_id = t.id AND ra.date = dd.d
     GROUP BY t.id, dd.d
  ),
  grid AS (
    SELECT t.id AS room_type_id, dd.d,
           coalesce(i.total, 0) AS total,
           coalesce(b.n, 0) AS booked,
           greatest(coalesce(i.total, 0) - coalesce(b.n, 0), 0) AS available,
           CASE WHEN v_has_plans THEN pr.min_price ELSE t.default_price END AS min_price,
           CASE WHEN v_has_plans THEN coalesce(pr.sellable, 0) = 0 ELSE false END AS stop_sell,
           coalesce(pr.cta, false) AS cta
      FROM types t
      CROSS JOIN days dd
      LEFT JOIN inv i     ON i.room_type_id = t.id
      LEFT JOIN booked b  ON b.room_type_id = t.id AND b.d = dd.d
      LEFT JOIN prices pr ON pr.room_type_id = t.id AND pr.d = dd.d
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'code', t.code,
    'name', t.name,
    'max_occupancy', t.max_occupancy,
    'max_adults', t.max_adults,
    'max_children', t.max_children,
    'default_price', t.default_price,
    'days', (
      SELECT jsonb_agg(jsonb_build_object(
        'date', g.d,
        'total_rooms', g.total,
        'booked', g.booked,
        'available', g.available,
        'min_price', g.min_price,
        'stop_sell', g.stop_sell,
        'closed_to_arrival', g.cta,
        'bookable', g.available > 0 AND NOT g.stop_sell AND g.min_price IS NOT NULL
      ) ORDER BY g.d)
      FROM grid g WHERE g.room_type_id = t.id
    )
  ) ORDER BY t.display_order, t.code), '[]'::jsonb)
  INTO v_types
  FROM types t;

  RETURN jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'object', 'availability',
      'property_id', p_property_id,
      'from', p_from,
      'to', v_to,
      'currency', 'BRL',
      'room_types', v_types
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION api_v1_rates(
  p_property_id   text,
  p_from          date,
  p_to            date,
  p_rate_plan_id  text DEFAULT NULL,
  p_room_type_id  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_to   date := least(p_to, p_from + 92);
  v_data jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'Intervalo de datas inválido.', 'to');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'object', 'rate_plan',
    'code', p.code,
    'name', p.name,
    'description', p.description,
    'meal_plan', p.meal_plan,
    'refundable', p.refundable,
    'min_los', p.min_los,
    'max_los', p.max_los,
    'advance_purchase_days', p.advance_purchase_days,
    'currency', p.currency,
    'valid_from', p.valid_from,
    'valid_to', p.valid_to,
    'rates', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'room_type_id', t.id,
        'room_type_code', t.code,
        'date', dd.d,
        'price', coalesce(ra.price, t.default_price),
        'source', CASE WHEN ra.id IS NULL THEN 'default' ELSE 'rate' END,
        'stop_sell', coalesce(ra.stop_sell, false),
        'closed_to_arrival', coalesce(ra.closed_to_arrival, false),
        'closed_to_departure', coalesce(ra.closed_to_departure, false),
        'min_los', coalesce(ra.min_los_override, p.min_los),
        'max_los', coalesce(ra.max_los_override, p.max_los),
        'allotment', ra.allotment
      ) ORDER BY t.display_order, t.code, dd.d)
      FROM room_types t
      CROSS JOIN generate_series(p_from, v_to, interval '1 day') AS g(day)
      CROSS JOIN LATERAL (SELECT g.day::date AS d) dd
      LEFT JOIN rates ra ON ra.rate_plan_id = p.id AND ra.room_type_id = t.id AND ra.date = dd.d
      WHERE t.property_id = p_property_id AND t.active
        AND (p_room_type_id IS NULL OR t.id = p_room_type_id)
        AND (p.valid_from IS NULL OR dd.d >= p.valid_from)
        AND (p.valid_to IS NULL OR dd.d <= p.valid_to)
    ), '[]'::jsonb)
  ) ORDER BY p.display_order, p.code), '[]'::jsonb)
  INTO v_data
  FROM rate_plans p
  WHERE p.property_id = p_property_id AND p.active
    AND (p_rate_plan_id IS NULL OR p.id = p_rate_plan_id);

  RETURN jsonb_build_object('ok', true, 'data', v_data, 'from', p_from, 'to', v_to);
END;
$$;

CREATE OR REPLACE FUNCTION api_v1_rooms_list(
  p_property_id   text,
  p_limit         integer DEFAULT 50,
  p_after_number  text DEFAULT NULL,
  p_after_id      text DEFAULT NULL,
  p_room_type_id  text DEFAULT NULL,
  p_status        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_rows  jsonb;
  v_count integer;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'k', s.number) ORDER BY s.number, s.id), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT rm.id, rm.number FROM rooms rm
       WHERE rm.property_id = p_property_id AND rm.active
         AND (p_room_type_id IS NULL OR rm.room_type_id = p_room_type_id)
         AND (p_status IS NULL OR rm.status = p_status)
         AND (p_after_id IS NULL OR (rm.number, rm.id) > (p_after_number, p_after_id))
       ORDER BY rm.number, rm.id
       LIMIT v_limit + 1
    ) s;

  v_count := jsonb_array_length(v_rows);

  RETURN jsonb_build_object(
    'ok', true,
    'data', coalesce((
      SELECT jsonb_agg(api_v1_room_json(p_property_id, e ->> 'id') ORDER BY ord)
        FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(e, ord) WHERE ord <= v_limit
    ), '[]'::jsonb),
    'has_more', v_count > v_limit,
    'next', CASE WHEN v_count > v_limit THEN v_rows -> (v_limit - 1) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION api_v1_guests_list(
  p_property_id    text,
  p_limit          integer DEFAULT 25,
  p_after_ts       timestamptz DEFAULT NULL,
  p_after_id       text DEFAULT NULL,
  p_email          text DEFAULT NULL,
  p_q              text DEFAULT NULL,
  p_updated_since  timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows  jsonb;
  v_count integer;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'k', s.created_at) ORDER BY s.created_at DESC, s.id DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT g.id, g.created_at FROM hotel_guests g
       WHERE g.property_id = p_property_id
         AND (p_email IS NULL OR lower(g.email) = lower(trim(p_email)))
         AND (p_q IS NULL OR g.full_name ILIKE '%' || replace(replace(trim(p_q), '%', ''), '_', '') || '%')
         AND (p_updated_since IS NULL OR g.updated_at >= p_updated_since)
         AND (p_after_ts IS NULL OR (g.created_at, g.id) < (p_after_ts, p_after_id))
       ORDER BY g.created_at DESC, g.id DESC
       LIMIT v_limit + 1
    ) s;

  v_count := jsonb_array_length(v_rows);

  RETURN jsonb_build_object(
    'ok', true,
    'data', coalesce((
      SELECT jsonb_agg(api_v1_guest_json(p_property_id, e ->> 'id', true) ORDER BY ord)
        FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(e, ord) WHERE ord <= v_limit
    ), '[]'::jsonb),
    'has_more', v_count > v_limit,
    'next', CASE WHEN v_count > v_limit THEN v_rows -> (v_limit - 1) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION api_v1_reservations_list(
  p_property_id    text,
  p_limit          integer DEFAULT 25,
  p_after_ts       timestamptz DEFAULT NULL,
  p_after_id       text DEFAULT NULL,
  p_status         text[] DEFAULT NULL,
  p_channel        text DEFAULT NULL,
  p_check_in_from  date DEFAULT NULL,
  p_check_in_to    date DEFAULT NULL,
  p_updated_since  timestamptz DEFAULT NULL,
  p_include_pii    boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows  jsonb;
  v_count integer;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'k', s.created_at) ORDER BY s.created_at DESC, s.id DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT r.id, r.created_at FROM reservations r
       WHERE r.property_id = p_property_id
         AND (p_status IS NULL OR r.status = ANY (p_status))
         AND (p_channel IS NULL OR r.channel = p_channel)
         AND (p_check_in_from IS NULL OR r.check_in_date >= p_check_in_from)
         AND (p_check_in_to IS NULL OR r.check_in_date <= p_check_in_to)
         AND (p_updated_since IS NULL OR r.updated_at >= p_updated_since)
         AND (p_after_ts IS NULL OR (r.created_at, r.id) < (p_after_ts, p_after_id))
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT v_limit + 1
    ) s;

  v_count := jsonb_array_length(v_rows);

  RETURN jsonb_build_object(
    'ok', true,
    'data', coalesce((
      SELECT jsonb_agg(api_v1_reservation_json(p_property_id, e ->> 'id', p_include_pii) ORDER BY ord)
        FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(e, ord) WHERE ord <= v_limit
    ), '[]'::jsonb),
    'has_more', v_count > v_limit,
    'next', CASE WHEN v_count > v_limit THEN v_rows -> (v_limit - 1) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION api_v1_reservation_get(p_property_id text, p_id text, p_include_pii boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_obj jsonb;
BEGIN
  v_obj := api_v1_reservation_json(p_property_id, p_id, p_include_pii);
  IF v_obj IS NULL THEN
    RETURN api_v1_err(404, 'resource_missing', 'Reserva não encontrada.', 'id');
  END IF;
  RETURN jsonb_build_object('ok', true, 'data', v_obj);
END;
$$;

-- Cria reserva (guest + reservation + item + guest_stay + folio + eventos).
-- Idempotente por (chave, Idempotency-Key). Chave de teste: simula e desfaz.
CREATE OR REPLACE FUNCTION api_v1_reservation_create(
  p_property_id      text,
  p_api_key_id       text,
  p_environment      text,
  p_idempotency_key  text,
  p_request_hash     text,
  p_body             jsonb,
  p_include_pii      boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_test        boolean := (p_environment = 'test');
  v_idem        api_idempotency_keys%ROWTYPE;
  v_body        jsonb := coalesce(p_body, '{}'::jsonb);
  v_guest       jsonb;
  v_rt          room_types%ROWTYPE;
  v_rp          rate_plans%ROWTYPE;
  v_has_rp      boolean := false;
  v_tz          text;
  v_today       date;
  v_check_in    date;
  v_check_out   date;
  v_nights      integer;
  v_adults      integer;
  v_children    integer;
  v_d           date;
  v_rate        rates%ROWTYPE;
  v_price       numeric;
  v_subtotal    numeric := 0;
  v_breakdown   jsonb := '[]'::jsonb;
  v_total_rooms integer;
  v_booked      integer;
  v_used        integer;
  v_ctd         boolean;
  v_min_los     integer;
  v_max_los     integer;
  v_channel     text;
  v_status      text;
  v_external    text;
  v_dup_id      text;
  v_guest_name  text;
  v_guest_email text;
  v_guest_phone text;
  v_doc_type    text;
  v_doc_number  text;
  v_guest_id    text;
  v_guest_new   boolean := false;
  v_res_id      text;
  v_item_id     text;
  v_folio_id    text;
  v_code        text;
  v_seq         integer;
  v_result      jsonb;
  v_id_prefix   text;
BEGIN
  -- 1. Idempotência ────────────────────────────────────────────────
  IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 255 THEN
    RETURN api_v1_err(400, 'idempotency_key_required', 'Envie o header Idempotency-Key (1 a 255 caracteres).', 'Idempotency-Key');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mh_idem:' || p_api_key_id || ':' || p_idempotency_key, 0));

  SELECT * INTO v_idem FROM api_idempotency_keys
   WHERE api_key_id = p_api_key_id AND idem_key = p_idempotency_key;
  IF v_idem.api_key_id IS NOT NULL THEN
    IF v_idem.request_hash <> p_request_hash THEN
      RETURN api_v1_err(422, 'idempotency_key_reused',
        'Esta Idempotency-Key já foi usada com outro corpo de requisição.', 'Idempotency-Key');
    END IF;
    RETURN jsonb_build_object('ok', true, 'status', v_idem.response_status, 'replayed', true, 'data', v_idem.response_body);
  END IF;

  -- 2. Validação ───────────────────────────────────────────────────
  IF jsonb_typeof(v_body) <> 'object' THEN
    RETURN api_v1_err(400, 'invalid_body', 'O corpo deve ser um objeto JSON.');
  END IF;

  IF v_body ->> 'check_in' IS NULL THEN
    RETURN api_v1_err(400, 'parameter_missing', 'Informe check_in (AAAA-MM-DD).', 'check_in');
  END IF;
  IF v_body ->> 'check_out' IS NULL THEN
    RETURN api_v1_err(400, 'parameter_missing', 'Informe check_out (AAAA-MM-DD).', 'check_out');
  END IF;
  BEGIN
    v_check_in := (v_body ->> 'check_in')::date;
  EXCEPTION WHEN OTHERS THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'check_in deve estar no formato AAAA-MM-DD.', 'check_in');
  END;
  BEGIN
    v_check_out := (v_body ->> 'check_out')::date;
  EXCEPTION WHEN OTHERS THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'check_out deve estar no formato AAAA-MM-DD.', 'check_out');
  END;
  BEGIN
    v_adults   := coalesce((v_body ->> 'adults')::integer, 1);
    v_children := coalesce((v_body ->> 'children')::integer, 0);
  EXCEPTION WHEN OTHERS THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'adults e children devem ser inteiros.', 'adults');
  END;

  SELECT timezone INTO v_tz FROM hotels WHERE property_id = p_property_id;
  v_today := (now() AT TIME ZONE coalesce(v_tz, 'America/Sao_Paulo'))::date;

  IF v_check_out <= v_check_in THEN
    RETURN api_v1_err(422, 'invalid_dates', 'check_out deve ser posterior a check_in.', 'check_out');
  END IF;
  IF v_check_in < v_today THEN
    RETURN api_v1_err(422, 'check_in_in_past', 'check_in não pode estar no passado.', 'check_in');
  END IF;
  IF v_check_in > v_today + 540 THEN
    RETURN api_v1_err(422, 'too_far_in_advance', 'check_in deve estar a no máximo 540 dias.', 'check_in');
  END IF;
  v_nights := v_check_out - v_check_in;
  IF v_nights > 60 THEN
    RETURN api_v1_err(422, 'stay_too_long', 'A estadia máxima pela API é de 60 noites.', 'check_out');
  END IF;
  IF v_adults < 1 OR v_children < 0 THEN
    RETURN api_v1_err(422, 'occupancy_invalid', 'Informe ao menos 1 adulto.', 'adults');
  END IF;

  -- Hóspede
  v_guest := v_body -> 'guest';
  IF v_guest IS NULL OR jsonb_typeof(v_guest) <> 'object' THEN
    RETURN api_v1_err(400, 'parameter_missing', 'Informe guest { name, email, phone }.', 'guest');
  END IF;
  v_guest_name  := NULLIF(trim(coalesce(v_guest ->> 'name', '')), '');
  v_guest_email := NULLIF(lower(trim(coalesce(v_guest ->> 'email', ''))), '');
  v_guest_phone := NULLIF(trim(coalesce(v_guest ->> 'phone', '')), '');
  v_doc_type    := NULLIF(trim(coalesce(v_guest ->> 'document_type', '')), '');
  v_doc_number  := NULLIF(trim(coalesce(v_guest ->> 'document_number', '')), '');
  IF v_guest_name IS NULL OR length(v_guest_name) < 2 OR length(v_guest_name) > 120 THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'guest.name deve ter de 2 a 120 caracteres.', 'guest.name');
  END IF;
  IF v_guest_email IS NOT NULL AND v_guest_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'guest.email inválido.', 'guest.email');
  END IF;
  IF v_doc_type IS NOT NULL AND v_doc_type NOT IN ('cpf', 'cnpj', 'passport', 'rg', 'foreign_id') THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'guest.document_type deve ser cpf, cnpj, passport, rg ou foreign_id.', 'guest.document_type');
  END IF;

  -- Canal / status / referência externa
  v_channel := coalesce(NULLIF(trim(coalesce(v_body ->> 'channel', '')), ''), 'direct');
  IF v_channel NOT IN ('direct', 'booking_com', 'expedia', 'airbnb', 'decolar', 'agoda', 'phone', 'whatsapp', 'email', 'other') THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'channel inválido.', 'channel');
  END IF;
  v_status := coalesce(NULLIF(trim(coalesce(v_body ->> 'status', '')), ''), 'confirmed');
  IF v_status NOT IN ('confirmed', 'tentative') THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'status deve ser confirmed ou tentative.', 'status');
  END IF;
  v_external := NULLIF(trim(coalesce(v_body ->> 'external_ref', '')), '');
  IF v_external IS NOT NULL THEN
    SELECT id INTO v_dup_id FROM reservations
     WHERE property_id = p_property_id AND channel = v_channel AND external_ref = v_external LIMIT 1;
    IF v_dup_id IS NOT NULL THEN
      RETURN api_v1_err(409, 'duplicate_external_ref',
        format('Já existe a reserva %s com este external_ref neste canal.', v_dup_id), 'external_ref');
    END IF;
  END IF;

  -- Tipo de quarto
  SELECT * INTO v_rt FROM room_types
   WHERE property_id = p_property_id AND active
     AND (id = v_body ->> 'room_type_id' OR upper(code) = upper(v_body ->> 'room_type_code'))
   LIMIT 1;
  IF v_rt.id IS NULL THEN
    RETURN api_v1_err(CASE WHEN coalesce(v_body ->> 'room_type_id', v_body ->> 'room_type_code') IS NULL THEN 400 ELSE 404 END,
      CASE WHEN coalesce(v_body ->> 'room_type_id', v_body ->> 'room_type_code') IS NULL THEN 'parameter_missing' ELSE 'resource_missing' END,
      'Informe room_type_id (ou room_type_code) de um tipo de quarto ativo.', 'room_type_id');
  END IF;
  IF v_adults > v_rt.max_adults OR v_children > v_rt.max_children OR v_adults + v_children > v_rt.max_occupancy THEN
    RETURN api_v1_err(422, 'occupancy_exceeded',
      format('%s comporta até %s adultos, %s crianças e %s pessoas.', v_rt.name, v_rt.max_adults, v_rt.max_children, v_rt.max_occupancy),
      'adults');
  END IF;

  -- Plano tarifário (explícito ou o primeiro ativo)
  IF coalesce(v_body ->> 'rate_plan_id', v_body ->> 'rate_plan_code') IS NOT NULL THEN
    SELECT * INTO v_rp FROM rate_plans
     WHERE property_id = p_property_id AND active
       AND (id = v_body ->> 'rate_plan_id' OR upper(code) = upper(v_body ->> 'rate_plan_code'))
     LIMIT 1;
    IF v_rp.id IS NULL THEN
      RETURN api_v1_err(404, 'resource_missing', 'Plano tarifário não encontrado ou inativo.', 'rate_plan_id');
    END IF;
  ELSE
    SELECT * INTO v_rp FROM rate_plans
     WHERE property_id = p_property_id AND active
     ORDER BY display_order, created_at LIMIT 1;
  END IF;
  v_has_rp := v_rp.id IS NOT NULL;

  IF v_has_rp THEN
    IF (v_rp.valid_from IS NOT NULL AND v_check_in < v_rp.valid_from)
       OR (v_rp.valid_to IS NOT NULL AND v_check_out - 1 > v_rp.valid_to) THEN
      RETURN api_v1_err(422, 'rate_plan_not_valid', 'O plano tarifário não vale para todas as noites.', 'rate_plan_id');
    END IF;
    IF v_check_in - v_today < v_rp.advance_purchase_days THEN
      RETURN api_v1_err(422, 'advance_purchase_required',
        format('Este plano exige compra com %s dias de antecedência.', v_rp.advance_purchase_days), 'check_in');
    END IF;
    IF v_rp.max_advance_purchase_days IS NOT NULL AND v_check_in - v_today > v_rp.max_advance_purchase_days THEN
      RETURN api_v1_err(422, 'too_far_in_advance',
        format('Este plano vende até %s dias antes da chegada.', v_rp.max_advance_purchase_days), 'check_in');
    END IF;
  END IF;

  -- 3. Disponibilidade e preço noite a noite (serializado por tipo) ─
  PERFORM pg_advisory_xact_lock(hashtextextended('mh_avail:' || p_property_id || ':' || v_rt.id, 0));

  SELECT count(*)::int INTO v_total_rooms FROM rooms
   WHERE property_id = p_property_id AND room_type_id = v_rt.id AND active AND status <> 'out_of_order';

  v_min_los := CASE WHEN v_has_rp THEN v_rp.min_los ELSE 1 END;
  v_max_los := CASE WHEN v_has_rp THEN v_rp.max_los END;

  v_d := v_check_in;
  WHILE v_d < v_check_out LOOP
    v_rate := NULL;
    IF v_has_rp THEN
      SELECT * INTO v_rate FROM rates
       WHERE rate_plan_id = v_rp.id AND room_type_id = v_rt.id AND date = v_d;
    END IF;

    IF coalesce(v_rate.stop_sell, false) THEN
      RETURN api_v1_err(409, 'stop_sell', format('Venda fechada em %s.', v_d), 'check_in');
    END IF;
    IF v_d = v_check_in THEN
      IF coalesce(v_rate.closed_to_arrival, false) THEN
        RETURN api_v1_err(409, 'closed_to_arrival', format('Chegada fechada em %s.', v_d), 'check_in');
      END IF;
      v_min_los := greatest(v_min_los, coalesce(v_rate.min_los_override, v_min_los));
      v_max_los := coalesce(v_rate.max_los_override, v_max_los);
    END IF;

    v_price := coalesce(v_rate.price, v_rt.default_price);
    IF v_price IS NULL THEN
      RETURN api_v1_err(422, 'rate_not_found', format('Sem tarifa para %s em %s.', v_rt.code, v_d), 'rate_plan_id');
    END IF;

    SELECT count(*)::int INTO v_booked
      FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
     WHERE ri.property_id = p_property_id AND ri.room_type_id = v_rt.id
       AND ri.check_in_date <= v_d AND ri.check_out_date > v_d
       AND ri.status IN ('pending', 'assigned', 'in_house')
       AND r.status IN ('tentative', 'confirmed', 'checked_in');
    IF v_booked >= v_total_rooms THEN
      RETURN api_v1_err(409, 'no_availability', format('Sem disponibilidade de %s em %s.', v_rt.code, v_d), 'check_in');
    END IF;

    IF v_rate.allotment IS NOT NULL THEN
      SELECT count(*)::int INTO v_used
        FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
       WHERE ri.property_id = p_property_id AND ri.room_type_id = v_rt.id AND ri.rate_plan_id = v_rp.id
         AND ri.check_in_date <= v_d AND ri.check_out_date > v_d
         AND ri.status IN ('pending', 'assigned', 'in_house')
         AND r.status IN ('tentative', 'confirmed', 'checked_in');
      IF v_used >= v_rate.allotment THEN
        RETURN api_v1_err(409, 'no_availability', format('Cota do plano esgotada em %s.', v_d), 'rate_plan_id');
      END IF;
    END IF;

    v_breakdown := v_breakdown || jsonb_build_array(jsonb_build_object('date', v_d, 'price', v_price));
    v_subtotal  := v_subtotal + v_price;
    v_d := v_d + 1;
  END LOOP;

  IF v_has_rp THEN
    SELECT closed_to_departure INTO v_ctd FROM rates
     WHERE rate_plan_id = v_rp.id AND room_type_id = v_rt.id AND date = v_check_out;
    IF coalesce(v_ctd, false) THEN
      RETURN api_v1_err(409, 'closed_to_departure', format('Saída fechada em %s.', v_check_out), 'check_out');
    END IF;
  END IF;
  IF v_nights < v_min_los THEN
    RETURN api_v1_err(422, 'min_los', format('Estadia mínima de %s noites.', v_min_los), 'check_out');
  END IF;
  IF v_max_los IS NOT NULL AND v_nights > v_max_los THEN
    RETURN api_v1_err(422, 'max_los', format('Estadia máxima de %s noites.', v_max_los), 'check_out');
  END IF;

  -- 4. Gravação (subtransação: modo teste desfaz tudo) ──────────────
  v_id_prefix := CASE WHEN v_test THEN 'test_' ELSE '' END;
  v_res_id    := 'res-' || v_id_prefix || replace(gen_random_uuid()::text, '-', '');
  v_item_id   := 'ri-'  || v_id_prefix || replace(gen_random_uuid()::text, '-', '');
  v_folio_id  := 'fo-'  || v_id_prefix || replace(gen_random_uuid()::text, '-', '');

  BEGIN
    -- Hóspede: reaproveita por email; não altera cadastro existente.
    IF v_guest_email IS NOT NULL THEN
      SELECT id INTO v_guest_id FROM hotel_guests
       WHERE property_id = p_property_id AND lower(email) = v_guest_email
       ORDER BY created_at LIMIT 1;
    END IF;
    IF v_guest_id IS NULL THEN
      v_guest_id  := 'hg-' || v_id_prefix || replace(gen_random_uuid()::text, '-', '');
      v_guest_new := true;
      INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number,
                                document_country, nationality, country, marketing_opt_in)
      VALUES (v_guest_id, p_property_id, v_guest_name, v_guest_email, v_guest_phone,
              CASE WHEN v_doc_number IS NOT NULL THEN v_doc_type END, v_doc_number,
              upper(coalesce(NULLIF(v_guest ->> 'document_country', ''), 'BR')),
              upper(NULLIF(v_guest ->> 'nationality', '')),
              upper(coalesce(NULLIF(v_guest ->> 'country', ''), 'BR')),
              coalesce((v_guest ->> 'marketing_opt_in')::boolean, false));
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('mh_confcode:' || p_property_id, 0));
    SELECT coalesce(max(substring(confirmation_code FROM 3)::integer), 0) + 1 INTO v_seq
      FROM reservations
     WHERE property_id = p_property_id AND confirmation_code ~ '^(HC|DM|MH)[0-9]{1,9}$';
    v_code := 'MH' || lpad(v_seq::text, 4, '0');

    INSERT INTO reservations (id, property_id, confirmation_code, channel, external_ref, status,
                              primary_guest_id, check_in_date, check_out_date, nights, adults, children,
                              currency, subtotal_amount, total_amount, payment_status,
                              arrival_time_estimate, special_requests, confirmed_at, source_metadata)
    VALUES (v_res_id, p_property_id, v_code, v_channel, v_external, v_status,
            v_guest_id, v_check_in, v_check_out, v_nights, v_adults, v_children,
            'BRL', v_subtotal, v_subtotal, 'unpaid',
            CASE WHEN (v_body ->> 'arrival_time') ~ '^\d{2}:\d{2}$' THEN (v_body ->> 'arrival_time')::time END,
            left(NULLIF(trim(coalesce(v_body ->> 'special_requests', '')), ''), 2000),
            CASE WHEN v_status = 'confirmed' THEN now() END,
            jsonb_build_object('via', 'api', 'api_key_id', p_api_key_id, 'idempotency_key', p_idempotency_key));

    INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                   check_in_date, check_out_date, nights, adults, children,
                                   rate_amount, total_amount, nightly_breakdown, status)
    VALUES (v_item_id, v_res_id, p_property_id, v_rt.id, NULL, v_rp.id,
            v_check_in, v_check_out, v_nights, v_adults, v_children,
            v_subtotal, v_subtotal, v_breakdown, 'pending');

    INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
    VALUES ('gs-' || v_id_prefix || replace(gen_random_uuid()::text, '-', ''), v_guest_id, v_item_id, p_property_id, true);

    INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id,
                        status, currency, total_charges, total_payments, balance, opened_at)
    VALUES (v_folio_id, p_property_id, v_res_id, v_item_id, v_guest_id, 'open', 'BRL', 0, 0, 0, now());

    IF v_guest_new THEN
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('guest.registered', 'platform', p_property_id, p_api_key_id, 'api', 'hotel_guest', v_guest_id,
              jsonb_build_object('via', 'api', 'fullName', v_guest_name));
    END IF;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('folio.opened', 'platform', p_property_id, p_api_key_id, 'api', 'folio', v_folio_id,
            jsonb_build_object('via', 'api', 'reservationId', v_res_id));
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('reservation.created', 'platform', p_property_id, p_api_key_id, 'api', 'reservation', v_res_id,
            jsonb_build_object('via', 'api', 'confirmationCode', v_code, 'channel', v_channel,
                               'checkIn', v_check_in, 'checkOut', v_check_out, 'total', v_subtotal));

    v_result := api_v1_reservation_json(p_property_id, v_res_id, p_include_pii) || jsonb_build_object('livemode', NOT v_test);

    IF v_test THEN
      RAISE EXCEPTION 'test_mode_rollback' USING ERRCODE = 'MHT01';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'MHT01' THEN
      NULL;  -- modo teste: tudo acima foi desfeito; v_result fica.
    WHEN unique_violation OR exclusion_violation THEN
      RETURN api_v1_err(409, 'conflict', 'Conflito ao gravar a reserva. Tente de novo.');
  END;

  INSERT INTO api_idempotency_keys (api_key_id, idem_key, endpoint, request_hash, response_status, response_body)
  VALUES (p_api_key_id, p_idempotency_key, 'POST /v1/reservations', p_request_hash, 201, v_result);

  RETURN jsonb_build_object('ok', true, 'status', 201, 'replayed', false, 'data', v_result);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 8. GRANTs explícitos
-- ═════════════════════════════════════════════════════════════════════

-- Helpers internos: ninguém chama direto.
REVOKE ALL ON FUNCTION api_random_token(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_err(integer, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_assert_manager(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_current_profile_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION webhook_url_error(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_reservation_json(text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_guest_json(text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_room_json(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_folio_json(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_payment_json(text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION webhook_build_object(text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION webhook_enqueue_from_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION payments_emit_status_event() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION api_public_scopes() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION webhook_public_events() TO authenticated, service_role;
REVOKE ALL ON FUNCTION webhook_map_event(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION webhook_map_event(text, jsonb) TO service_role;

-- Painel (owner/manager checado dentro de cada RPC).
REVOKE ALL ON FUNCTION developer_overview(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION api_key_list(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION api_key_create(text, text, text, text[], integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION api_key_revoke(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION api_request_list(text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_endpoint_list(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_endpoint_create(text, text, text, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_endpoint_update(text, text, text, text, text[], boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_endpoint_rotate_secret(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_endpoint_delete(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_send_test(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_delivery_list(text, text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION webhook_delivery_retry(text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION developer_overview(text) TO authenticated;
GRANT EXECUTE ON FUNCTION api_key_list(text) TO authenticated;
GRANT EXECUTE ON FUNCTION api_key_create(text, text, text, text[], integer) TO authenticated;
GRANT EXECUTE ON FUNCTION api_key_revoke(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION api_request_list(text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_endpoint_list(text) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_endpoint_create(text, text, text, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_endpoint_update(text, text, text, text, text[], boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_endpoint_rotate_secret(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_endpoint_delete(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_send_test(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_delivery_list(text, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION webhook_delivery_retry(text, text) TO authenticated;

-- Servidor (service role) apenas.
REVOKE ALL ON FUNCTION api_key_authenticate(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_request_log_write(text, text, text, text, text, integer, integer, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION webhook_claim_batch(integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION webhook_delivery_report(text, boolean, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public_api_housekeeping() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public_api_scrub_guest(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public_api_scrub_guest(text, text) TO service_role;
REVOKE ALL ON FUNCTION api_v1_availability(text, date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_rates(text, date, date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_rooms_list(text, integer, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_guests_list(text, integer, timestamptz, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_reservations_list(text, integer, timestamptz, text, text[], text, date, date, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_reservation_get(text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api_v1_reservation_create(text, text, text, text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION api_key_authenticate(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION api_request_log_write(text, text, text, text, text, integer, integer, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION webhook_claim_batch(integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION webhook_delivery_report(text, boolean, integer, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public_api_housekeeping() TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_availability(text, date, date, text) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_rates(text, date, date, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_rooms_list(text, integer, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_guests_list(text, integer, timestamptz, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_reservations_list(text, integer, timestamptz, text, text[], text, date, date, timestamptz, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_reservation_get(text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_reservation_create(text, text, text, text, text, jsonb, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_reservation_json(text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_guest_json(text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION api_v1_room_json(text, text) TO service_role;

-- ═════════════════════════════════════════════════════════════════════
-- 9. Seed demo (hc-demo-01)
-- ═════════════════════════════════════════════════════════════════════
-- Chaves: só hash de um valor aleatório descartado — nenhum segredo
-- utilizável existe. Endpoints em domínio reservado (.example, RFC 2606):
-- nenhum dado sai para terceiros reais.

INSERT INTO api_keys (id, property_id, name, environment, prefix, last4, key_hash, scopes,
                      rate_limit_per_minute, request_count, last_used_at, last_used_ip, created_by, created_at)
VALUES
  ('key_seed_hcdemo01_live', 'hc-demo-01', 'Motor de reservas · site oficial', 'live',
   'mh_live_Q7rTz2Kp', 'k3Wd', encode(sha256(convert_to('mh-seed-unusable:' || gen_random_uuid()::text, 'UTF8')), 'hex'),
   ARRAY['availability:read', 'rates:read', 'rooms:read', 'reservations:read', 'reservations:write']::text[],
   240, 18342, now() - interval '4 minutes', '177.71.128.34', NULL, now() - interval '84 days'),
  ('key_seed_hcdemo01_test', 'hc-demo-01', 'Homologação · Agência Viagens Sol', 'test',
   'mh_test_Vb4nH8sL', 'P2xe', encode(sha256(convert_to('mh-seed-unusable:' || gen_random_uuid()::text, 'UTF8')), 'hex'),
   ARRAY['availability:read', 'reservations:read', 'guests:read', 'rates:read', 'rooms:read']::text[],
   60, 1287, now() - interval '2 days 3 hours', '200.155.80.12', NULL, now() - interval '21 days')
ON CONFLICT DO NOTHING;

INSERT INTO webhook_endpoints (id, property_id, url, description, secret, events, active, disabled_reason,
                               consecutive_failures, created_at, updated_at)
VALUES
  ('whe_seed_hcdemo01_crm', 'hc-demo-01', 'https://crm.hotelaria.example/webhooks/mobius',
   'CRM de relacionamento · programa de fidelidade', 'whsec_' || api_random_token(40),
   ARRAY['guest.checked_in', 'guest.checked_out', 'reservation.cancelled', 'reservation.created', 'reservation.updated']::text[],
   true, NULL, 1, now() - interval '60 days', now() - interval '6 days'),
  ('whe_seed_hcdemo01_n8n', 'hc-demo-01', 'https://automacoes.hotelboutiquedemo.example/webhook/mobius',
   'Automações n8n · governança e financeiro', 'whsec_' || api_random_token(40),
   ARRAY['*']::text[], false, 'paused_by_user', 0, now() - interval '25 days', now() - interval '3 days')
ON CONFLICT DO NOTHING;

-- 10 entregas variadas (snapshot real das reservas s95-* quando existem).
INSERT INTO webhook_deliveries (id, property_id, endpoint_id, event_id, event_type, entity_type, entity_id, payload,
                                status, attempts, max_attempts, next_retry_at, last_attempt_at, delivered_at,
                                response_status, response_body, response_ms, error, attempt_log, is_test, created_at, updated_at)
SELECT s.id, 'hc-demo-01', s.endpoint_id, s.event_id, s.event_type, s.entity_type, s.entity_id,
       jsonb_build_object(
         'id', s.event_id, 'object', 'event', 'type', s.event_type, 'api_version', '2026-11-01',
         'created_at', now() - s.age, 'property_id', 'hc-demo-01', 'livemode', NOT s.is_test,
         'data', jsonb_build_object(
           'object', CASE
             WHEN s.entity_type = 'reservation' THEN coalesce(
               api_v1_reservation_json('hc-demo-01', s.entity_id, true),
               jsonb_build_object('id', s.entity_id, 'object', 'reservation'))
             WHEN s.entity_type = 'folio_item' THEN coalesce(
               api_v1_payment_json('hc-demo-01', 'folio_item', s.entity_id, '{}'::jsonb, 'payment.paid'),
               jsonb_build_object('id', s.entity_id, 'object', 'payment'))
             ELSE coalesce(
               api_v1_room_json('hc-demo-01', s.entity_id),
               jsonb_build_object('id', s.entity_id, 'object', 'room', 'number', '203', 'status', 'maintenance'))
           END,
           'source_event', s.source_event, 'details', '{}'::jsonb)),
       s.status, s.attempts, s.max_attempts,
       CASE WHEN s.status IN ('pending', 'retrying') THEN now() + s.next_in END,
       CASE WHEN s.attempts > 0 THEN now() - s.age + s.last_at END,
       CASE WHEN s.status = 'succeeded' THEN now() - s.age + s.last_at END,
       s.http, s.body, s.ms, s.err, s.attempt_log, s.is_test, now() - s.age, now() - s.age + s.last_at
FROM (VALUES
  ('whd_seed111_01', 'whe_seed_hcdemo01_crm', 'evt_seed111_01', 'reservation.created', 'reservation', 's95-r-fut-05', 'reservation.created',
   'succeeded', 1, 12, interval '0', interval '2 hours', interval '1 second', 200, '{"received":true}', 182, NULL,
   '[{"attempt":1,"status":200,"ms":182,"ok":true}]'::jsonb, false),
  ('whd_seed111_02', 'whe_seed_hcdemo01_crm', 'evt_seed111_02', 'guest.checked_in', 'reservation', 's95-r-03', 'reservation.checked_in',
   'succeeded', 1, 12, interval '0', interval '1 day 2 hours', interval '1 second', 200, '{"ok":true,"contact_id":"c_88213"}', 241, NULL,
   '[{"attempt":1,"status":200,"ms":241,"ok":true}]'::jsonb, false),
  ('whd_seed111_03', 'whe_seed_hcdemo01_crm', 'evt_seed111_03', 'guest.checked_in', 'reservation', 's95-r-05', 'reservation.checked_in',
   'succeeded', 3, 12, interval '0', interval '1 day 5 hours', interval '3 minutes 10 seconds', 200, '{"ok":true}', 318, NULL,
   '[{"attempt":1,"status":503,"ms":96,"error":"HTTP 503","ok":false},{"attempt":2,"status":503,"ms":88,"error":"HTTP 503","ok":false},{"attempt":3,"status":200,"ms":318,"ok":true}]'::jsonb, false),
  ('whd_seed111_04', 'whe_seed_hcdemo01_crm', 'evt_seed111_04', 'reservation.updated', 'reservation', 's95-r-fut-02', 'reservation.updated',
   'succeeded', 1, 12, interval '0', interval '7 hours', interval '1 second', 204, '', 143, NULL,
   '[{"attempt":1,"status":204,"ms":143,"ok":true}]'::jsonb, false),
  ('whd_seed111_05', 'whe_seed_hcdemo01_crm', 'evt_seed111_05', 'guest.checked_out', 'reservation', 's95-r-01', 'reservation.checked_out',
   'retrying', 2, 12, interval '3 minutes', interval '6 minutes', interval '2 minutes', 503, '<html><body>Service Unavailable</body></html>', 61, 'HTTP 503',
   '[{"attempt":1,"status":503,"ms":74,"error":"HTTP 503","ok":false},{"attempt":2,"status":503,"ms":61,"error":"HTTP 503","ok":false}]'::jsonb, false),
  ('whd_seed111_06', 'whe_seed_hcdemo01_crm', 'evt_seed111_06', 'reservation.created', 'reservation', 's95-r-arr-02', 'reservation.created',
   'failed', 12, 12, interval '0', interval '2 days 6 hours', interval '1 day 5 hours', 500, '{"error":"internal_error","message":"database timeout"}', 10004, 'HTTP 500',
   '[{"attempt":11,"status":500,"ms":9981,"error":"HTTP 500","ok":false},{"attempt":12,"status":500,"ms":10004,"error":"HTTP 500","ok":false}]'::jsonb, false),
  ('whd_seed111_07', 'whe_seed_hcdemo01_crm', 'evt_seed111_07', 'reservation.created', 'reservation', 's95-r-fut-01', 'reservation.created',
   'pending', 0, 12, interval '0', interval '40 seconds', interval '0', NULL, NULL, NULL, NULL,
   '[]'::jsonb, false),
  ('whd_seed111_08', 'whe_seed_hcdemo01_n8n', 'evt_seed111_08', 'payment.paid', 'folio_item', 's95-fi-08-pay1', 'folio.payment_posted',
   'succeeded', 1, 12, interval '0', interval '4 days', interval '1 second', 200, '{"executionId":"48213","status":"success"}', 412, NULL,
   '[{"attempt":1,"status":200,"ms":412,"ok":true}]'::jsonb, false),
  ('whd_seed111_09', 'whe_seed_hcdemo01_n8n', 'evt_seed111_09', 'room.status_changed', 'room', 'rm-203', 'room.status_changed',
   'failed', 12, 12, interval '0', interval '5 days', interval '1 day 4 hours', NULL, NULL, 10000, 'timeout após 10s',
   '[{"attempt":11,"ms":10000,"error":"timeout após 10s","ok":false},{"attempt":12,"ms":10000,"error":"timeout após 10s","ok":false}]'::jsonb, false),
  ('whd_seed111_10', 'whe_seed_hcdemo01_n8n', 'evt_test_seed111_10', 'reservation.created', 'reservation', 's95-r-fut-03', 'test',
   'succeeded', 1, 1, interval '0', interval '25 days', interval '1 second', 200, '{"message":"Workflow was started"}', 389, NULL,
   '[{"attempt":1,"status":200,"ms":389,"ok":true}]'::jsonb, true)
) AS s(id, endpoint_id, event_id, event_type, entity_type, entity_id, source_event,
       status, attempts, max_attempts, next_in, age, last_at, http, body, ms, err, attempt_log, is_test)
ON CONFLICT DO NOTHING;

-- Requisições das últimas 24 h (último uso, taxa de erro).
INSERT INTO api_request_log (id, property_id, api_key_id, method, path, status, duration_ms, error_code, ip, user_agent, idempotency_key, created_at)
SELECT 'req_seed111_' || lpad(n::text, 2, '0'), 'hc-demo-01', 'key_seed_hcdemo01_live', 'GET',
       CASE WHEN n % 3 = 0 THEN '/api/v1/rates' ELSE '/api/v1/availability' END,
       200, 60 + (n * 17) % 140, NULL, '177.71.128.34', 'motor-reservas/3.2 (+node-fetch)', NULL,
       now() - (n * interval '61 minutes') - interval '4 minutes'
FROM generate_series(1, 18) AS n
ON CONFLICT DO NOTHING;

INSERT INTO api_request_log (id, property_id, api_key_id, method, path, status, duration_ms, error_code, ip, user_agent, idempotency_key, created_at)
VALUES
  ('req_seed111_19', 'hc-demo-01', 'key_seed_hcdemo01_live', 'POST', '/api/v1/reservations', 201, 284, NULL,
   '177.71.128.34', 'motor-reservas/3.2 (+node-fetch)', 'site-checkout-7f3a91', now() - interval '2 hours 1 minute'),
  ('req_seed111_20', 'hc-demo-01', 'key_seed_hcdemo01_live', 'POST', '/api/v1/reservations', 409, 97, 'no_availability',
   '177.71.128.34', 'motor-reservas/3.2 (+node-fetch)', 'site-checkout-7f3a77', now() - interval '5 hours 12 minutes'),
  ('req_seed111_21', 'hc-demo-01', 'key_seed_hcdemo01_live', 'GET', '/api/v1/reservations/s95-r-fut-05', 200, 54, NULL,
   '177.71.128.34', 'motor-reservas/3.2 (+node-fetch)', NULL, now() - interval '2 hours'),
  ('req_seed111_22', 'hc-demo-01', 'key_seed_hcdemo01_live', 'GET', '/api/v1/availability', 429, 3, 'rate_limited',
   '177.71.128.34', 'motor-reservas/3.2 (+node-fetch)', NULL, now() - interval '9 hours 30 minutes'),
  ('req_seed111_23', 'hc-demo-01', 'key_seed_hcdemo01_test', 'GET', '/api/v1/guests', 200, 88, NULL,
   '200.155.80.12', 'PostmanRuntime/7.39.0', NULL, now() - interval '2 days 3 hours'),
  ('req_seed111_24', 'hc-demo-01', 'key_seed_hcdemo01_test', 'POST', '/api/v1/reservations', 403, 6, 'insufficient_scope',
   '200.155.80.12', 'PostmanRuntime/7.39.0', 'homolog-001', now() - interval '2 days 3 hours 4 minutes')
ON CONFLICT DO NOTHING;

COMMIT;
