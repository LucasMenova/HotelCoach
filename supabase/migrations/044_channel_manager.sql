-- Migration 044: Channel Manager (MyAllocator + futuros providers)
--
-- Sprint 5: integração com Channel Managers de terceiros (MyAllocator
-- inicialmente, SiteMinder/WuBook futuro). Permite que cada hotel conecte
-- credenciais próprias do CM, mapeie tipos de quarto Domus ↔ external,
-- e o sistema fique sincronizando ARI (Availability/Rates/Inventory)
-- + recebe reservas via webhook.
--
-- Modelo:
--   channel_connections    — 1 por (property × vendor). Credenciais cifradas.
--   channel_mappings       — 1 por (connection × room_type). Liga catálogos.
--   channel_sync_log       — registro de cada push/pull. Pra debug e UI.
--
-- Vendors suportados (CHECK enum):
--   myallocator | siteminder | wubook | direct (futuro: APIs próprias)
--
-- Direção do sync:
--   push  — Domus → CM (ARI: disponibilidade, preço, restrições)
--   pull  — CM → Domus (reservas novas/canceladas via webhook)
--   auth  — Domus → CM (validate creds, list properties/rooms)
--
-- RLS: cada hotel só vê suas próprias connections/mappings/logs.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- channel_connections — credenciais do CM por property
-- ═════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS channel_connections (
  id              text PRIMARY KEY DEFAULT 'conn_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  vendor          text NOT NULL CHECK (vendor IN ('myallocator', 'siteminder', 'wubook', 'direct')),
  display_name    text,
  -- Credenciais cifradas como JSONB. Estrutura varia por vendor:
  --   myallocator: { api_key, pin, ota_property_id }
  --   siteminder:  { hotel_code, secret_key }
  -- Em produção, estes valores deveriam passar por pgcrypto.encrypt
  -- usando uma chave master. Pra MVP, armazenamos texto plano com RLS
  -- estrita garantindo que só o owner/manager da property vê.
  credentials     jsonb NOT NULL,
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'connected', 'error', 'disconnected')),
  last_sync_at    timestamptz,
  last_error      text,
  last_error_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, vendor)
);

CREATE INDEX IF NOT EXISTS idx_channel_connections_property
  ON channel_connections(property_id);
CREATE INDEX IF NOT EXISTS idx_channel_connections_status_sync
  ON channel_connections(status, last_sync_at)
  WHERE status = 'connected';

-- ═════════════════════════════════════════════════════════════════════
-- channel_mappings — relação room_type Domus ↔ external
-- ═════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS channel_mappings (
  id                       text PRIMARY KEY DEFAULT 'map_' || replace(gen_random_uuid()::text, '-', ''),
  connection_id            text NOT NULL REFERENCES channel_connections(id) ON DELETE CASCADE,
  domus_room_type_id       text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  external_room_type_id    text NOT NULL,
  external_room_type_name  text,
  -- Plano tarifário externo (ex: "BAR" / "Standard") — alguns CMs requerem
  external_rate_plan_id    text,
  external_rate_plan_name  text,
  active                   boolean NOT NULL DEFAULT true,
  created_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, domus_room_type_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_mappings_connection
  ON channel_mappings(connection_id);

-- ═════════════════════════════════════════════════════════════════════
-- channel_sync_log — registro de cada sync (push/pull)
-- ═════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS channel_sync_log (
  id              bigserial PRIMARY KEY,
  connection_id   text NOT NULL REFERENCES channel_connections(id) ON DELETE CASCADE,
  direction       text NOT NULL CHECK (direction IN ('push', 'pull', 'auth')),
  kind            text NOT NULL,
  -- ex: 'ari_update', 'booking_received', 'auth_check', 'rooms_list'
  status          text NOT NULL CHECK (status IN ('ok', 'error', 'partial')),
  request_summary jsonb,
  -- Resumo do payload (sem dados sensíveis): { dates_count: 90, rooms: 3 }
  response_summary jsonb,
  -- Resumo da resposta: { ok: true, accepted: 270 } ou { error: '...' }
  duration_ms     integer,
  error_message   text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_channel_sync_log_connection_created
  ON channel_sync_log(connection_id, created_at DESC);
-- Cleanup de logs > 90 dias é responsabilidade do cron mensal (DELETE simples).

-- ═════════════════════════════════════════════════════════════════════
-- RLS
-- ═════════════════════════════════════════════════════════════════════
ALTER TABLE channel_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_mappings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_sync_log    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS channel_connections_select ON channel_connections;
CREATE POLICY channel_connections_select ON channel_connections FOR SELECT TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS channel_connections_insert ON channel_connections;
CREATE POLICY channel_connections_insert ON channel_connections FOR INSERT TO authenticated
WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS channel_connections_update ON channel_connections;
CREATE POLICY channel_connections_update ON channel_connections FOR UPDATE TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()))
WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS channel_connections_delete ON channel_connections;
CREATE POLICY channel_connections_delete ON channel_connections FOR DELETE TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS channel_mappings_select ON channel_mappings;
CREATE POLICY channel_mappings_select ON channel_mappings FOR SELECT TO authenticated
USING (connection_id IN (
  SELECT id FROM channel_connections
  WHERE property_id IN (SELECT property_id FROM user_property_ids())
));

DROP POLICY IF EXISTS channel_mappings_insert ON channel_mappings;
CREATE POLICY channel_mappings_insert ON channel_mappings FOR INSERT TO authenticated
WITH CHECK (connection_id IN (
  SELECT id FROM channel_connections
  WHERE property_id IN (SELECT property_id FROM user_property_ids())
));

DROP POLICY IF EXISTS channel_mappings_update ON channel_mappings;
CREATE POLICY channel_mappings_update ON channel_mappings FOR UPDATE TO authenticated
USING (connection_id IN (
  SELECT id FROM channel_connections
  WHERE property_id IN (SELECT property_id FROM user_property_ids())
))
WITH CHECK (connection_id IN (
  SELECT id FROM channel_connections
  WHERE property_id IN (SELECT property_id FROM user_property_ids())
));

DROP POLICY IF EXISTS channel_mappings_delete ON channel_mappings;
CREATE POLICY channel_mappings_delete ON channel_mappings FOR DELETE TO authenticated
USING (connection_id IN (
  SELECT id FROM channel_connections
  WHERE property_id IN (SELECT property_id FROM user_property_ids())
));

DROP POLICY IF EXISTS channel_sync_log_select ON channel_sync_log;
CREATE POLICY channel_sync_log_select ON channel_sync_log FOR SELECT TO authenticated
USING (connection_id IN (
  SELECT id FROM channel_connections
  WHERE property_id IN (SELECT property_id FROM user_property_ids())
));

-- INSERT de logs: só service role (endpoints + cron). authenticated não deve
-- escrever direto — passa pelo RPC `channel_log_sync` (SECURITY DEFINER).

-- ═════════════════════════════════════════════════════════════════════
-- RPC: channel_log_sync — utilizado por endpoints/cron pra logar
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION channel_log_sync(
  p_connection_id   text,
  p_direction       text,
  p_kind            text,
  p_status          text,
  p_request_summary jsonb DEFAULT NULL,
  p_response_summary jsonb DEFAULT NULL,
  p_duration_ms     integer DEFAULT NULL,
  p_error_message   text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id bigint;
BEGIN
  INSERT INTO channel_sync_log (
    connection_id, direction, kind, status,
    request_summary, response_summary, duration_ms, error_message
  )
  VALUES (
    p_connection_id, p_direction, p_kind, p_status,
    p_request_summary, p_response_summary, p_duration_ms, p_error_message
  )
  RETURNING id INTO v_id;

  -- Atualiza last_sync_at + last_error na connection
  IF p_status = 'ok' THEN
    UPDATE channel_connections SET
      last_sync_at = now(),
      last_error = NULL,
      last_error_at = NULL,
      updated_at = now()
    WHERE id = p_connection_id;
  ELSIF p_status = 'error' THEN
    UPDATE channel_connections SET
      last_error = p_error_message,
      last_error_at = now(),
      updated_at = now()
    WHERE id = p_connection_id;
  END IF;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION channel_log_sync(text, text, text, text, jsonb, jsonb, integer, text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: channel_get_status — leitura agregada pra UI
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION channel_get_status(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'vendor', c.vendor,
    'display_name', c.display_name,
    'status', c.status,
    'last_sync_at', c.last_sync_at,
    'last_error', c.last_error,
    'last_error_at', c.last_error_at,
    'created_at', c.created_at,
    'mappings_count', (SELECT COUNT(*)::int FROM channel_mappings m WHERE m.connection_id = c.id),
    'logs_today_count', (
      SELECT COUNT(*)::int FROM channel_sync_log l
      WHERE l.connection_id = c.id AND l.created_at > now() - interval '24 hours'
    ),
    'errors_today_count', (
      SELECT COUNT(*)::int FROM channel_sync_log l
      WHERE l.connection_id = c.id
        AND l.created_at > now() - interval '24 hours'
        AND l.status = 'error'
    )
  )), '[]'::jsonb)
  INTO v_result
  FROM channel_connections c
  WHERE c.property_id = p_property_id
  ORDER BY c.created_at DESC;

  RETURN jsonb_build_object('ok', true, 'connections', v_result);
END;
$$;

GRANT EXECUTE ON FUNCTION channel_get_status(text) TO authenticated;

COMMIT;
