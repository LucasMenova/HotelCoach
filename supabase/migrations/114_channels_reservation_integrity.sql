-- Migration 114: P0 de canais e integridade de reservas.
--
-- Corrige o que impede ligar OTAs e vender sem overbooking:
--
--   1. Webhook de OTA falhava em 100%: import_external_reservation chamava
--      pms_assert_property_member, que exige auth.uid() (o webhook usa
--      service role). Agora o caminho de serviço é channel_ingest_booking,
--      executável SÓ por service_role, idempotente por (conexão, booking do
--      channel manager) e por (canal, external_ref), tratando new / modified
--      / cancelled. import_external_reservation (CSV pelo gerente) passa a
--      usar o mesmo núcleo, com checagem de papel. O canal vindo da OTA
--      ("Booking.com") é normalizado para o enum de reservations.channel.
--   2. Overbooking: pms_inventory_grid conta por TIPO de quarto, incluindo
--      reservas sem quarto, quartos fora de serviço (room_blocks por data e
--      out_of_order sem bloqueio), holds de grupo/evento (allotments) e o
--      kill switch. public_availability passa a usar a grade. Criação
--      trava concorrência com pg_advisory_xact_lock por propriedade+tipo
--      (mesma chave 'mh_avail:' da API v1, migration 111).
--   3. Criação atômica: create_reservation (multi-quarto, walk-in, cotação,
--      contrato corporativo, impostos e folio no servidor, numa transação).
--      reservation_quote devolve a cotação sem gravar. post_folio_item
--      lança no folio e recalcula os totais a partir dos itens.
--      walk_in_reservation vira um wrapper de create_reservation. Códigos
--      de confirmação: MH + sequencial por propriedade (4 dígitos mín.),
--      continuando do maior HC/DM/MH existente.
--   4. Channel manager honesto: channel_sync_now não grava mais sync falso
--      com random(); enfileira um push real (channel_sync_requests) para o
--      adapter (MyAllocator / Channex) ou responde "não configurado".
--      channel_ari_snapshot entrega ARI por mapeamento (service role).
--   5. Kill switch (sales_stops): fecha/abre a venda em todos os canais com
--      motivo e janela; reflete no motor direto (public_availability) e no
--      ARI; enfileira push imediato.
--   6. Funções órfãs religadas: waitlist_promote (verifica propriedade e
--      papel; create_reservation promove na mesma transação) e tarifa de
--      contrato de empresa/agência aplicada automaticamente na cotação.
--   7. cancel_reservation / mark_no_show cancelam TODOS os itens da reserva
--      (antes só o primeiro: quartos extras de grupo continuavam ocupando
--      inventário).

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- 0. Ajustes de schema
-- ═════════════════════════════════════════════════════════════════════

ALTER TABLE channel_connections DROP CONSTRAINT IF EXISTS channel_connections_vendor_check;
ALTER TABLE channel_connections ADD CONSTRAINT channel_connections_vendor_check
  CHECK (vendor = ANY (ARRAY[
    'myallocator', 'channex', 'siteminder', 'wubook', 'direct',
    'booking_com', 'airbnb', 'expedia', 'decolar', 'hotelbeds'
  ]));

-- Plano tarifário do Mobius usado no ARI de cada mapeamento (NULL = plano
-- padrão da propriedade).
ALTER TABLE channel_mappings
  ADD COLUMN IF NOT EXISTS domus_rate_plan_id text REFERENCES rate_plans(id) ON DELETE SET NULL;

-- Um ota_property_id por vendor de channel manager (o webhook resolve a
-- conexão por ele; duplicata faria maybeSingle() falhar).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM channel_connections
     WHERE vendor IN ('myallocator', 'channex') AND credentials ? 'ota_property_id'
     GROUP BY vendor, credentials->>'ota_property_id' HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_connections_vendor_ota_property
      ON channel_connections (vendor, (credentials->>'ota_property_id'))
      WHERE vendor IN ('myallocator', 'channex') AND credentials ? 'ota_property_id';
  ELSE
    RAISE NOTICE '114: ota_property_id duplicado em channel_connections — índice único não criado';
  END IF;
END $$;

-- Idempotência por (canal, external_ref) garantida pelo banco.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM reservations WHERE external_ref IS NOT NULL
     GROUP BY property_id, channel, external_ref HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_reservations_channel_external_ref
      ON reservations (property_id, channel, external_ref) WHERE external_ref IS NOT NULL;
  ELSE
    RAISE NOTICE '114: external_ref duplicado em reservations — índice único não criado';
  END IF;
END $$;

-- ═════════════════════════════════════════════════════════════════════
-- 1. Tabelas novas
-- ═════════════════════════════════════════════════════════════════════

-- Kill switch: fechamento de venda em todos os canais (motor direto + ARI).
CREATE TABLE IF NOT EXISTS sales_stops (
  id              text PRIMARY KEY DEFAULT 'stop_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  date_from       date NOT NULL,
  date_to         date NOT NULL,                 -- inclusivo (última noite fechada)
  room_type_ids   text[],                        -- NULL = todos os tipos
  reason          text NOT NULL CHECK (length(trim(reason)) >= 3),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  push_status     text NOT NULL DEFAULT 'pending'
                  CHECK (push_status IN ('pending', 'pushed', 'error', 'not_configured')),
  pushed_at       timestamptz,
  push_error      text,
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  released_at     timestamptz,
  released_by     text,
  release_reason  text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (date_to >= date_from)
);
CREATE INDEX IF NOT EXISTS idx_sales_stops_property_active
  ON sales_stops (property_id, date_from, date_to) WHERE status = 'active';

-- Fila de push de ARI / reconciliação, processada pelo cron e pelo botão
-- "Sincronizar" (rota /api/channels/sync).
CREATE TABLE IF NOT EXISTS channel_sync_requests (
  id              bigserial PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  connection_id   text NOT NULL REFERENCES channel_connections(id) ON DELETE CASCADE,
  kind            text NOT NULL DEFAULT 'ari' CHECK (kind IN ('ari', 'reconcile')),
  date_from       date,
  date_to         date,
  source          text NOT NULL DEFAULT 'manual'
                  CHECK (source IN ('manual', 'kill_switch', 'reservation', 'inventory', 'rates', 'cron', 'connect')),
  sales_stop_id   text REFERENCES sales_stops(id) ON DELETE SET NULL,
  status          text NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'processing', 'done', 'error', 'skipped')),
  attempts        integer NOT NULL DEFAULT 0,
  last_error      text,
  result          jsonb,
  requested_by    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  processed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS idx_channel_sync_requests_queue
  ON channel_sync_requests (status, created_at) WHERE status IN ('queued', 'processing');
CREATE INDEX IF NOT EXISTS idx_channel_sync_requests_property
  ON channel_sync_requests (property_id, created_at DESC);

-- Vínculo booking do channel manager ↔ reserva do Mobius (idempotência).
CREATE TABLE IF NOT EXISTS channel_booking_links (
  id                 text PRIMARY KEY DEFAULT 'cbl_' || replace(gen_random_uuid()::text, '-', ''),
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  connection_id      text NOT NULL REFERENCES channel_connections(id) ON DELETE CASCADE,
  provider           text NOT NULL,
  cm_booking_id      text NOT NULL,
  ota_name           text,
  ota_code           text,
  reservation_id     text REFERENCES reservations(id) ON DELETE SET NULL,
  last_status        text NOT NULL,
  last_revision_id   text,
  last_payload_hash  text,
  revision_count     integer NOT NULL DEFAULT 1,
  last_received_at   timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, cm_booking_id)
);
CREATE INDEX IF NOT EXISTS idx_channel_booking_links_reservation ON channel_booking_links (reservation_id);

-- Registro de cada entrega recebida (webhook, reconciliação ou CSV). Sem
-- PII: só datas, quartos, total e resultado.
CREATE TABLE IF NOT EXISTS channel_inbound_log (
  id              bigserial PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  connection_id   text REFERENCES channel_connections(id) ON DELETE SET NULL,
  provider        text,
  cm_booking_id   text,
  revision_id     text,
  external_ref    text,
  channel         text,
  status_in       text NOT NULL,
  outcome         text NOT NULL
                  CHECK (outcome IN ('created', 'modified', 'cancelled', 'duplicate', 'needs_review', 'ignored', 'error')),
  reservation_id  text REFERENCES reservations(id) ON DELETE SET NULL,
  overbooked      boolean NOT NULL DEFAULT false,
  payload_hash    text,
  summary         jsonb NOT NULL DEFAULT '{}'::jsonb,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_channel_inbound_log_property ON channel_inbound_log (property_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_inbound_log_revision
  ON channel_inbound_log (connection_id, revision_id)
  WHERE revision_id IS NOT NULL AND outcome NOT IN ('error', 'duplicate');

-- RLS: leitura por membros da propriedade; escrita só por RPC/service role.
ALTER TABLE sales_stops           ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_sync_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_booking_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_inbound_log   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON sales_stops, channel_sync_requests, channel_booking_links, channel_inbound_log FROM anon, authenticated;
GRANT SELECT ON sales_stops, channel_sync_requests, channel_booking_links, channel_inbound_log TO authenticated;
GRANT ALL ON sales_stops, channel_sync_requests, channel_booking_links, channel_inbound_log TO service_role;
REVOKE ALL ON SEQUENCE channel_sync_requests_id_seq, channel_inbound_log_id_seq FROM anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE channel_sync_requests_id_seq, channel_inbound_log_id_seq TO service_role;

DROP POLICY IF EXISTS sales_stops_select ON sales_stops;
CREATE POLICY sales_stops_select ON sales_stops FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS channel_sync_requests_select ON channel_sync_requests;
CREATE POLICY channel_sync_requests_select ON channel_sync_requests FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS channel_booking_links_select ON channel_booking_links;
CREATE POLICY channel_booking_links_select ON channel_booking_links FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS channel_inbound_log_select ON channel_inbound_log;
CREATE POLICY channel_inbound_log_select ON channel_inbound_log FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE sales_stops IS
  '{"domain":"operations","label":"Fechamento de vendas","icon":"OctagonPause","description":"Kill switch: fecha a venda em todos os canais (motor direto e OTAs) por janela de datas, com motivo e histórico."}';
COMMENT ON TABLE channel_sync_requests IS
  '{"domain":"platform","label":"Fila de sincronização de canais","icon":"RefreshCw","description":"Pedidos de push de ARI e reconciliação para o channel manager, processados pelo cron e pelo botão Sincronizar."}';
COMMENT ON TABLE channel_booking_links IS
  '{"domain":"operations","label":"Reservas de canal","icon":"Link2","description":"Vínculo entre o booking do channel manager (Channex, MyAllocator) e a reserva do hotel. Garante idempotência."}';
COMMENT ON TABLE channel_inbound_log IS
  '{"domain":"operations","label":"Entregas de reservas de canal","icon":"ArrowDownToLine","description":"Cada reserva, modificação ou cancelamento recebido das OTAs, com o resultado (criada, alterada, duplicada, overbooking)."}';

-- ═════════════════════════════════════════════════════════════════════
-- 2. Helpers
-- ═════════════════════════════════════════════════════════════════════

-- "Hoje" no fuso do hotel.
CREATE OR REPLACE FUNCTION pms_hotel_today(p_property_id text)
RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT (now() AT TIME ZONE coalesce(
           (SELECT h.timezone FROM hotels h WHERE h.property_id = p_property_id),
           'America/Sao_Paulo'))::date
$$;

-- Próximo código de confirmação: MH + sequencial por propriedade (mín. 4
-- dígitos), continuando do maior HC/DM/MH existente. Serializado pela mesma
-- chave da API v1 (111) para não colidir entre os dois caminhos.
CREATE OR REPLACE FUNCTION pms_next_confirmation_code(p_property_id text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('mh_confcode:' || p_property_id, 0));
  SELECT coalesce(max(substring(confirmation_code FROM 3)::integer), 0) + 1 INTO v_seq
    FROM reservations
   WHERE property_id = p_property_id
     AND confirmation_code ~ '^(HC|DM|MH)[0-9]{1,9}$';
  RETURN 'MH' || lpad(v_seq::text, 4, '0');
END;
$$;

-- Trava o inventário de cada tipo (ordem estável evita deadlock entre
-- reservas multi-quarto). Mesma chave da API v1 (111).
CREATE OR REPLACE FUNCTION pms_lock_inventory(p_property_id text, p_room_type_ids text[])
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_type text;
BEGIN
  FOR v_type IN SELECT DISTINCT t FROM unnest(coalesce(p_room_type_ids, ARRAY[]::text[])) t
                 WHERE t IS NOT NULL ORDER BY t LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('mh_avail:' || p_property_id || ':' || v_type, 0));
  END LOOP;
END;
$$;

-- Grade de inventário por tipo de quarto e noite (p_to inclusivo).
--   total        quartos ativos do tipo
--   out_of_order bloqueados na noite (room_blocks ativo cobrindo a data, ou
--                status out_of_order sem nenhum bloqueio datado)
--   booked       itens ativos de reservas ativas, COM ou SEM quarto
--   held         holds de grupo (group_block_rooms não pegos, até o cutoff)
--                e de evento (event_room_blocks bloqueados, até o release)
--   available    total - out_of_order - booked - held (negativo = overbooking)
--   kill_switch  venda fechada por sales_stops
CREATE OR REPLACE FUNCTION pms_inventory_grid(p_property_id text, p_from date, p_to date)
RETURNS TABLE (
  room_type_id text, d date, total integer, out_of_order integer,
  booked integer, held integer, available integer, kill_switch boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH today AS (SELECT pms_hotel_today(p_property_id) AS t),
  days AS (
    SELECT generate_series(p_from, greatest(p_from, least(p_to, p_from + 731)), interval '1 day')::date AS d
  ),
  types AS (
    SELECT rt.id FROM room_types rt WHERE rt.property_id = p_property_id AND rt.active
  ),
  rm AS (
    SELECT r.id, r.room_type_id, r.status,
           EXISTS (SELECT 1 FROM room_blocks b WHERE b.room_id = r.id AND b.status = 'active') AS has_block
      FROM rooms r
     WHERE r.property_id = p_property_id AND r.active
  ),
  inv AS (
    SELECT rm.room_type_id, count(*)::int AS n FROM rm GROUP BY rm.room_type_id
  ),
  ooo AS (
    SELECT rm.room_type_id, dd.d, count(*)::int AS n
      FROM rm CROSS JOIN days dd
     WHERE EXISTS (SELECT 1 FROM room_blocks b
                    WHERE b.room_id = rm.id AND b.status = 'active'
                      AND b.start_date <= dd.d AND b.end_date >= dd.d)
        OR (rm.status = 'out_of_order' AND NOT rm.has_block)
     GROUP BY rm.room_type_id, dd.d
  ),
  bk AS (
    SELECT ri.room_type_id, dd.d, count(*)::int AS n
      FROM reservation_items ri
      JOIN reservations r ON r.id = ri.reservation_id
      JOIN days dd ON dd.d >= ri.check_in_date AND dd.d < ri.check_out_date
     WHERE ri.property_id = p_property_id
       AND ri.status IN ('pending', 'assigned', 'in_house')
       AND r.status IN ('tentative', 'confirmed', 'checked_in')
     GROUP BY ri.room_type_id, dd.d
  ),
  hg AS (
    SELECT gbr.room_type_id, dd.d,
           sum(greatest(0, gbr.rooms_count - greatest(gbr.rooms_picked_up, (
             SELECT count(*)::int FROM reservation_items ri2
               JOIN reservations r2 ON r2.id = ri2.reservation_id
              WHERE r2.group_block_id = gb.id AND ri2.room_type_id = gbr.room_type_id
                AND ri2.status IN ('pending', 'assigned', 'in_house')
                AND r2.status IN ('tentative', 'confirmed', 'checked_in')
                AND ri2.check_in_date <= dd.d AND ri2.check_out_date > dd.d))))::int AS n
      FROM group_blocks gb
      JOIN group_block_rooms gbr ON gbr.group_block_id = gb.id
      JOIN days dd ON dd.d >= gb.block_start_date AND dd.d < gb.block_end_date
     WHERE gb.property_id = p_property_id
       AND gb.status IN ('tentative', 'confirmed')
       AND (gb.cutoff_date IS NULL OR gb.cutoff_date >= (SELECT t FROM today))
     GROUP BY gbr.room_type_id, dd.d
  ),
  he AS (
    SELECT eb.room_type_id, dd.d, sum(greatest(0, eb.qty - eb.qty_picked_up))::int AS n
      FROM event_room_blocks eb
      JOIN days dd ON dd.d >= eb.check_in AND dd.d < eb.check_out
     WHERE eb.property_id = p_property_id
       AND eb.status = 'blocked'
       AND (eb.release_date IS NULL OR eb.release_date >= (SELECT t FROM today))
     GROUP BY eb.room_type_id, dd.d
  )
  SELECT t.id, dd.d,
         coalesce(i.n, 0),
         coalesce(o.n, 0),
         coalesce(b.n, 0),
         coalesce(g.n, 0) + coalesce(e.n, 0),
         coalesce(i.n, 0) - coalesce(o.n, 0) - coalesce(b.n, 0) - coalesce(g.n, 0) - coalesce(e.n, 0),
         EXISTS (SELECT 1 FROM sales_stops s
                  WHERE s.property_id = p_property_id AND s.status = 'active'
                    AND s.date_from <= dd.d AND s.date_to >= dd.d
                    AND (s.room_type_ids IS NULL OR t.id = ANY (s.room_type_ids)))
    FROM types t
    CROSS JOIN days dd
    LEFT JOIN inv i ON i.room_type_id = t.id
    LEFT JOIN ooo o ON o.room_type_id = t.id AND o.d = dd.d
    LEFT JOIN bk  b ON b.room_type_id = t.id AND b.d = dd.d
    LEFT JOIN hg  g ON g.room_type_id = t.id AND g.d = dd.d
    LEFT JOIN he  e ON e.room_type_id = t.id AND e.d = dd.d
$$;

-- Totais do folio sempre a partir do razão (folio_items, append-only com
-- contra-lançamentos). Pagamentos confirmados já viram folio_item
-- (payment_apply, 109) — a tabela payments NÃO é somada de novo.
CREATE OR REPLACE FUNCTION pms_recompute_folio_totals(p_folio_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_charges  numeric(14,2);
  v_payments numeric(14,2);
BEGIN
  SELECT coalesce(sum(amount) FILTER (WHERE kind NOT IN ('payment', 'refund')), 0),
         coalesce(-sum(amount) FILTER (WHERE kind IN ('payment', 'refund')), 0)
    INTO v_charges, v_payments
    FROM folio_items WHERE folio_id = p_folio_id;

  UPDATE folios
     SET total_charges = v_charges, total_payments = v_payments,
         balance = v_charges - v_payments, updated_at = now()
   WHERE id = p_folio_id;

  RETURN jsonb_build_object('folio_id', p_folio_id, 'total_charges', v_charges,
                            'total_payments', v_payments, 'balance', v_charges - v_payments);
END;
$$;

-- Configuração tributária do hotel (property_fiscal_settings, migration
-- 110), lida dinamicamente: a 114 funciona com ou sem a 110 aplicada.
CREATE OR REPLACE FUNCTION _pms_tax_settings(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  IF to_regclass('public.property_fiscal_settings') IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE 'SELECT to_jsonb(s) FROM property_fiscal_settings s WHERE s.property_id = $1'
     INTO v USING p_property_id;
  RETURN v;
END;
$$;

-- Normaliza o nome do canal vindo da OTA/CM para o enum de reservations.
CREATE OR REPLACE FUNCTION _channel_normalize_ota(p_name text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_name IS NULL OR trim(p_name) = '' THEN 'other'
    WHEN lower(p_name) IN ('direct', 'booking_com', 'expedia', 'airbnb', 'decolar', 'agoda',
                           'walk_in', 'phone', 'whatsapp', 'email', 'other') THEN lower(p_name)
    WHEN lower(p_name) ~ 'booking' THEN 'booking_com'
    WHEN lower(p_name) ~ '(expedia|hotels\.com|vrbo|orbitz|travelocity)' THEN 'expedia'
    WHEN lower(p_name) ~ 'airbnb' THEN 'airbnb'
    WHEN lower(p_name) ~ '(decolar|despegar)' THEN 'decolar'
    WHEN lower(p_name) ~ 'agoda' THEN 'agoda'
    ELSE 'other'
  END
$$;
