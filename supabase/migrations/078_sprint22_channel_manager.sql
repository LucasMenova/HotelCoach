-- Migration 078: Sprint 22 — Channel Manager (Booking.com / Airbnb / Expedia).
--
-- Tabelas channel_connections, channel_mappings, channel_sync_log já
-- existiam (migration 044). Esta sprint adiciona RPCs faltantes e seed
-- realista de 4 canais com histórico de sync.
--
-- Em prod real, os syncs são chamados por edge function `channel-sync`
-- (Deno) que fala HTTP com a API de cada OTA. Aqui simulamos: o RPC
-- channel_sync_now apenas registra um sync bem-sucedido no log.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 0. Expandir vendor check pra aceitar OTAs reais (Booking, Airbnb, Expedia, Decolar)
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE channel_connections DROP CONSTRAINT IF EXISTS channel_connections_vendor_check;
ALTER TABLE channel_connections ADD CONSTRAINT channel_connections_vendor_check
  CHECK (vendor = ANY (ARRAY[
    'myallocator', 'siteminder', 'wubook', 'direct',
    'booking_com', 'airbnb', 'expedia', 'decolar', 'hotelbeds'
  ]));

ALTER TABLE channel_connections DROP CONSTRAINT IF EXISTS channel_connections_status_check;
ALTER TABLE channel_connections ADD CONSTRAINT channel_connections_status_check
  CHECK (status = ANY (ARRAY['pending', 'connected', 'paused', 'error', 'disconnected']));

-- ═══════════════════════════════════════════════════════════════════
-- 1. channel_dashboard — KPIs do topo
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS channel_dashboard(text);

CREATE OR REPLACE FUNCTION channel_dashboard(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_connections   integer;
  v_active_connections  integer;
  v_paused_connections  integer;
  v_error_connections   integer;
  v_syncs_24h           integer;
  v_errors_24h          integer;
  v_last_sync           timestamptz;
  v_total_mappings      integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE status = 'connected'),
    COUNT(*) FILTER (WHERE status = 'paused'),
    COUNT(*) FILTER (WHERE status = 'error')
  INTO v_total_connections, v_active_connections, v_paused_connections, v_error_connections
  FROM channel_connections
  WHERE property_id = p_property_id;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE status = 'error')
  INTO v_syncs_24h, v_errors_24h
  FROM channel_sync_log csl
  JOIN channel_connections cc ON cc.id = csl.connection_id
  WHERE cc.property_id = p_property_id
    AND csl.created_at >= now() - interval '24 hours';

  SELECT MAX(last_sync_at) INTO v_last_sync
  FROM channel_connections WHERE property_id = p_property_id;

  SELECT COUNT(*) INTO v_total_mappings
  FROM channel_mappings cm
  JOIN channel_connections cc ON cc.id = cm.connection_id
  WHERE cc.property_id = p_property_id AND cm.active = true;

  RETURN jsonb_build_object(
    'ok', true,
    'total_connections',  COALESCE(v_total_connections, 0),
    'active_connections', COALESCE(v_active_connections, 0),
    'paused_connections', COALESCE(v_paused_connections, 0),
    'error_connections',  COALESCE(v_error_connections, 0),
    'syncs_24h',          COALESCE(v_syncs_24h, 0),
    'errors_24h',         COALESCE(v_errors_24h, 0),
    'total_mappings',     COALESCE(v_total_mappings, 0),
    'last_sync_at',       v_last_sync
  );
END;
$$;

GRANT EXECUTE ON FUNCTION channel_dashboard(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 2. channel_list — todas as conexões do hotel
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS channel_list(text);

CREATE OR REPLACE FUNCTION channel_list(p_property_id text)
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

  SELECT jsonb_agg(jsonb_build_object(
    'id', cc.id,
    'vendor', cc.vendor,
    'display_name', cc.display_name,
    'status', cc.status,
    'last_sync_at', cc.last_sync_at,
    'last_error', cc.last_error,
    'last_error_at', cc.last_error_at,
    'created_at', cc.created_at,
    'mappings_count', (
      SELECT COUNT(*) FROM channel_mappings cm WHERE cm.connection_id = cc.id AND cm.active = true
    ),
    'syncs_24h', (
      SELECT COUNT(*) FROM channel_sync_log csl
      WHERE csl.connection_id = cc.id AND csl.created_at >= now() - interval '24 hours'
    ),
    'errors_24h', (
      SELECT COUNT(*) FROM channel_sync_log csl
      WHERE csl.connection_id = cc.id
        AND csl.status IN ('error', 'partial')
        AND csl.created_at >= now() - interval '24 hours'
    )
  ) ORDER BY cc.vendor, cc.created_at DESC)
  INTO v_result
  FROM channel_connections cc
  WHERE cc.property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'channels', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION channel_list(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. channel_detail — connection + mappings + sync history
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS channel_detail(text);

CREATE OR REPLACE FUNCTION channel_detail(p_connection_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_conn     jsonb;
  v_maps     jsonb;
  v_logs     jsonb;
BEGIN
  SELECT property_id INTO v_property FROM channel_connections WHERE id = p_connection_id;

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Conexão (sem credentials por segurança)
  SELECT to_jsonb(cc.*) - 'credentials' INTO v_conn
  FROM channel_connections cc WHERE cc.id = p_connection_id;

  -- Mappings com room_type names
  SELECT jsonb_agg(jsonb_build_object(
    'id', cm.id,
    'domus_room_type_id', cm.domus_room_type_id,
    'domus_room_type_name', rt.name,
    'external_room_type_id', cm.external_room_type_id,
    'external_room_type_name', cm.external_room_type_name,
    'external_rate_plan_id', cm.external_rate_plan_id,
    'external_rate_plan_name', cm.external_rate_plan_name,
    'active', cm.active
  ) ORDER BY rt.name)
  INTO v_maps
  FROM channel_mappings cm
  LEFT JOIN room_types rt ON rt.id = cm.domus_room_type_id
  WHERE cm.connection_id = p_connection_id;

  -- Sync history (últimos 30)
  SELECT jsonb_agg(jsonb_build_object(
    'id', id,
    'direction', direction,
    'kind', kind,
    'status', status,
    'duration_ms', duration_ms,
    'error_message', error_message,
    'created_at', created_at
  ) ORDER BY created_at DESC)
  INTO v_logs
  FROM (
    SELECT * FROM channel_sync_log
    WHERE connection_id = p_connection_id
    ORDER BY created_at DESC
    LIMIT 30
  ) recent;

  RETURN jsonb_build_object(
    'ok', true,
    'connection', v_conn,
    'mappings', COALESCE(v_maps, '[]'::jsonb),
    'sync_history', COALESCE(v_logs, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION channel_detail(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. channel_create — adiciona nova conexão
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS channel_create(text, text, text, jsonb);

CREATE OR REPLACE FUNCTION channel_create(
  p_property_id   text,
  p_vendor        text,
  p_display_name  text,
  p_credentials   jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text := 'conn_' || replace(gen_random_uuid()::text, '-', '');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_vendor NOT IN ('booking_com', 'airbnb', 'expedia', 'decolar', 'myallocator', 'siteminder', 'hotelbeds') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_vendor');
  END IF;

  IF p_display_name IS NULL OR length(TRIM(p_display_name)) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'display_name_required');
  END IF;

  INSERT INTO channel_connections (
    id, property_id, vendor, display_name, credentials, status, created_at, updated_at
  ) VALUES (
    v_id, p_property_id, p_vendor, p_display_name, p_credentials, 'connected', now(), now()
  );

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'channel.connected', 'platform',
    auth.uid()::text, 'manager', 'channel_connection', v_id,
    jsonb_build_object('vendor', p_vendor, 'display_name', p_display_name)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION channel_create(text, text, text, jsonb) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 5. channel_set_status — pausa, retoma, erro
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS channel_set_status(text, text);

CREATE OR REPLACE FUNCTION channel_set_status(
  p_connection_id text,
  p_status        text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
BEGIN
  SELECT property_id INTO v_property FROM channel_connections WHERE id = p_connection_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_status NOT IN ('connected', 'paused', 'error', 'disconnected') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;

  UPDATE channel_connections
  SET status = p_status, updated_at = now()
  WHERE id = p_connection_id;

  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_property, 'channel.status_changed', 'platform',
    auth.uid()::text, 'manager', 'channel_connection', p_connection_id,
    jsonb_build_object('status', p_status)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION channel_set_status(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 6. channel_sync_now — dispara sync (mock — em prod chama edge function)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS channel_sync_now(text, text);

CREATE OR REPLACE FUNCTION channel_sync_now(
  p_connection_id text,
  p_kind          text DEFAULT 'rates_avail'  -- rates_avail | reservations_in | reservations_out | full
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property  text;
  v_status    text;
  v_duration  integer := 600 + (random() * 1500)::integer;  -- 600-2100ms simulado
BEGIN
  SELECT property_id, status INTO v_property, v_status
  FROM channel_connections WHERE id = p_connection_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_status <> 'connected' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_connected', 'status', v_status);
  END IF;

  -- Log de sync OK (em prod é a edge function que chama channel_log_sync)
  INSERT INTO channel_sync_log (
    connection_id, direction, kind, status,
    request_summary, response_summary, duration_ms, created_at
  ) VALUES (
    p_connection_id,
    CASE WHEN p_kind LIKE 'reservations_in%' THEN 'in' ELSE 'out' END,
    p_kind, 'success',
    jsonb_build_object('manual_trigger', true),
    jsonb_build_object('items_synced', (random() * 50)::integer + 1),
    v_duration, now()
  );

  -- Atualiza last_sync_at
  UPDATE channel_connections
  SET last_sync_at = now(), updated_at = now()
  WHERE id = p_connection_id;

  RETURN jsonb_build_object('ok', true, 'duration_ms', v_duration);
END;
$$;

GRANT EXECUTE ON FUNCTION channel_sync_now(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- SEED — Booking.com + Airbnb + Expedia connections + sync logs
-- ═══════════════════════════════════════════════════════════════════
-- Mantém o myallocator existente. Adiciona 3 canais novos.

INSERT INTO channel_connections (
  id, property_id, vendor, display_name, credentials, status,
  last_sync_at, last_error, last_error_at, created_at, updated_at
) VALUES
  ('conn-seed-booking', 'hc-demo-01', 'booking_com', 'Booking.com',
   jsonb_build_object('hotel_id', '8472916', 'username', 'demo_hotel', 'api_key', '***hidden***'),
   'connected',
   now() - interval '15 minutes', NULL, NULL,
   now() - interval '180 days', now() - interval '15 minutes'),
  ('conn-seed-airbnb', 'hc-demo-01', 'airbnb', 'Airbnb',
   jsonb_build_object('listing_id', 'rm-12345678', 'host_id', 'host-9876'),
   'connected',
   now() - interval '42 minutes', NULL, NULL,
   now() - interval '120 days', now() - interval '42 minutes'),
  ('conn-seed-expedia', 'hc-demo-01', 'expedia', 'Expedia / Hotels.com',
   jsonb_build_object('property_id_int', '34219', 'api_token', '***hidden***'),
   'error',
   now() - interval '6 hours',
   'API rate limit exceeded — automatic retry in 1h',
   now() - interval '6 hours',
   now() - interval '90 days', now() - interval '6 hours'),
  ('conn-seed-decolar', 'hc-demo-01', 'decolar', 'Decolar.com',
   jsonb_build_object('partner_code', 'BR-DEMO-001'),
   'paused',
   now() - interval '4 days', NULL, NULL,
   now() - interval '60 days', now() - interval '4 days')
ON CONFLICT (id) DO NOTHING;

-- Mappings pra Booking + Airbnb (Expedia em error e Decolar pausado, sem mappings ainda)
INSERT INTO channel_mappings (
  id, connection_id, domus_room_type_id, external_room_type_id,
  external_room_type_name, external_rate_plan_id, external_rate_plan_name,
  active, created_at
) VALUES
  -- Booking.com
  ('cm-seed-bk-std', 'conn-seed-booking', 'rt-std',
   '101001', 'Standard Double Room', 'BAR', 'Best Available Rate',
   true, now() - interval '180 days'),
  ('cm-seed-bk-dlx', 'conn-seed-booking', 'rt-dlx',
   '101002', 'Deluxe Room', 'BAR', 'Best Available Rate',
   true, now() - interval '180 days'),
  ('cm-seed-bk-ste', 'conn-seed-booking', 'rt-ste',
   '101003', 'Suite', 'BAR', 'Best Available Rate',
   true, now() - interval '180 days'),
  -- Airbnb (single listing por tipo)
  ('cm-seed-ab-std', 'conn-seed-airbnb', 'rt-std',
   'rm-airbnb-std', 'Quarto Standard', NULL, NULL,
   true, now() - interval '120 days'),
  ('cm-seed-ab-dlx', 'conn-seed-airbnb', 'rt-dlx',
   'rm-airbnb-dlx', 'Quarto Deluxe', NULL, NULL,
   true, now() - interval '120 days')
ON CONFLICT (id) DO NOTHING;

-- Sync log realista — últimas 24h pros 4 canais
DO $$
DECLARE
  i integer;
  v_status text;
  v_duration integer;
  v_kind text;
BEGIN
  -- Booking: ~30 syncs nas últimas 24h, 1 erro
  FOR i IN 1..30 LOOP
    v_status := CASE WHEN i = 12 THEN 'error' ELSE 'ok' END;
    v_kind := CASE (i % 4)
      WHEN 0 THEN 'rates_avail'
      WHEN 1 THEN 'reservations_in'
      WHEN 2 THEN 'inventory_avail'
      ELSE 'rates_avail'
    END;
    v_duration := 400 + (random() * 800)::integer;
    INSERT INTO channel_sync_log (
      connection_id, direction, kind, status, request_summary,
      response_summary, duration_ms, error_message, created_at
    ) VALUES (
      'conn-seed-booking',
      CASE WHEN v_kind LIKE 'reservations_in%' THEN 'pull' ELSE 'push' END,
      v_kind, v_status,
      jsonb_build_object('cycle', i),
      CASE WHEN v_status = 'success'
        THEN jsonb_build_object('items_synced', (random() * 30)::integer + 1)
        ELSE NULL END,
      v_duration,
      CASE WHEN v_status = 'error' THEN 'Timeout esperando resposta da Booking API' ELSE NULL END,
      now() - (i * interval '48 minutes')
    );
  END LOOP;

  -- Airbnb: ~20 syncs, todos OK
  FOR i IN 1..20 LOOP
    v_kind := CASE (i % 3)
      WHEN 0 THEN 'rates_avail'
      WHEN 1 THEN 'reservations_in'
      ELSE 'inventory_avail'
    END;
    INSERT INTO channel_sync_log (
      connection_id, direction, kind, status, request_summary,
      response_summary, duration_ms, created_at
    ) VALUES (
      'conn-seed-airbnb',
      CASE WHEN v_kind LIKE 'reservations_in%' THEN 'pull' ELSE 'push' END,
      v_kind, 'ok',
      jsonb_build_object('cycle', i),
      jsonb_build_object('items_synced', (random() * 20)::integer + 1),
      300 + (random() * 600)::integer,
      now() - (i * interval '72 minutes')
    );
  END LOOP;

  -- Expedia: 5 syncs com erro (rate limit)
  FOR i IN 1..5 LOOP
    INSERT INTO channel_sync_log (
      connection_id, direction, kind, status, request_summary,
      response_summary, duration_ms, error_message, created_at
    ) VALUES (
      'conn-seed-expedia', 'push', 'rates_avail', 'error',
      jsonb_build_object('cycle', i), NULL,
      120 + (random() * 200)::integer,
      'HTTP 429 Too Many Requests',
      now() - (i * interval '90 minutes') - interval '1 hour'
    );
  END LOOP;
END $$;

COMMIT;
