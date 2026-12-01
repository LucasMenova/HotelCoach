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

-- Diárias pendentes de UM item. Antes o "já lançado" era por folio
-- (metadata.nightIndex), então numa reserva multi-quarto com folio único
-- só o primeiro quarto recebia diárias. Agora cada lançamento leva
-- metadata.itemId; lançamentos antigos (sem itemId) contam para o item
-- principal do folio, preservando o comportamento das reservas existentes.
CREATE OR REPLACE FUNCTION pms_post_missing_nightlies(
  p_folio_id text,
  p_item_id  text
) RETURNS TABLE (posted_nights integer, added_charges numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id    text;
  v_check_in       date;
  v_nights         integer;
  v_rate_amount    numeric(14,2);
  v_breakdown      jsonb;
  v_room_id        text;
  v_room_number    text;
  v_folio_status   text;
  v_folio_item     text;
  v_already        int[];
  v_i              integer;
  v_price          numeric(14,2);
  v_taxes          numeric(14,2);
  v_posted_at      timestamptz;
  v_posted         integer := 0;
  v_charges_sum    numeric(14,2) := 0;
  v_profile_id     text;
  v_tz             text;
BEGIN
  v_profile_id := pms_current_profile_id();

  SELECT status, reservation_item_id INTO v_folio_status, v_folio_item
    FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF v_folio_status IS NULL OR v_folio_status <> 'open' THEN
    RETURN QUERY SELECT 0, 0::numeric;
    RETURN;
  END IF;

  SELECT ri.property_id, ri.check_in_date, ri.nights, ri.rate_amount,
         ri.nightly_breakdown, ri.room_id
    INTO v_property_id, v_check_in, v_nights, v_rate_amount, v_breakdown, v_room_id
    FROM reservation_items ri WHERE ri.id = p_item_id;

  IF v_nights IS NULL OR v_nights < 1 THEN
    RETURN QUERY SELECT 0, 0::numeric;
    RETURN;
  END IF;

  IF v_room_id IS NOT NULL THEN
    SELECT number INTO v_room_number FROM rooms WHERE id = v_room_id;
  END IF;
  SELECT timezone INTO v_tz FROM hotels WHERE property_id = v_property_id;

  SELECT coalesce(array_agg((metadata->>'nightIndex')::int), ARRAY[]::int[])
    INTO v_already
    FROM folio_items
   WHERE folio_id = p_folio_id AND kind = 'room' AND metadata ? 'nightIndex'
     AND (metadata->>'itemId' = p_item_id
          OR (NOT metadata ? 'itemId' AND (v_folio_item IS NULL OR v_folio_item = p_item_id)));

  FOR v_i IN 1 .. v_nights LOOP
    IF v_i = ANY(v_already) THEN CONTINUE; END IF;

    v_price := coalesce((v_breakdown->(v_i - 1)->>'price')::numeric, v_rate_amount / nullif(v_nights, 0), 0);
    v_taxes := coalesce((v_breakdown->(v_i - 1)->>'taxes')::numeric, 0);
    v_posted_at := (v_check_in + (v_i - 1))::timestamp AT TIME ZONE coalesce(v_tz, 'America/Sao_Paulo');

    INSERT INTO folio_items(
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount,
      fiscal_status, posted_by, metadata
    ) VALUES (
      'fi-' || replace(gen_random_uuid()::text, '-', ''), p_folio_id, v_property_id, 'room', v_posted_at,
      'Diária ' || v_i::text || '/' || v_nights::text || coalesce(' — quarto ' || v_room_number, ''),
      1, v_price, v_price, v_taxes,
      'not_applicable', v_profile_id,
      jsonb_build_object('nightIndex', v_i, 'itemId', p_item_id)
    );

    v_posted := v_posted + 1;
    v_charges_sum := v_charges_sum + v_price;
  END LOOP;

  IF v_posted > 0 THEN
    PERFORM pms_recompute_folio_totals(p_folio_id);
  END IF;

  RETURN QUERY SELECT v_posted, v_charges_sum;
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 3. Disponibilidade
-- ═════════════════════════════════════════════════════════════════════

-- Grade de inventário para a equipe (membros da propriedade).
CREATE OR REPLACE FUNCTION inventory_availability(
  p_property_id  text,
  p_from         date,
  p_to           date,
  p_room_type_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_to    date;
  v_types jsonb;
BEGIN
  IF user_role_for(p_property_id) IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'date_end must be >= date_start' USING ERRCODE = '22023';
  END IF;
  v_to := least(p_to, p_from + 180);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', rt.id, 'code', rt.code, 'name', rt.name,
           'days', (SELECT jsonb_agg(jsonb_build_object(
                      'date', g.d, 'total', g.total, 'out_of_order', g.out_of_order,
                      'booked', g.booked, 'held', g.held,
                      'available', greatest(g.available, 0),
                      'overbooked', greatest(-g.available, 0),
                      'kill_switch', g.kill_switch) ORDER BY g.d)
                      FROM pms_inventory_grid(p_property_id, p_from, v_to) g
                     WHERE g.room_type_id = rt.id)
         ) ORDER BY rt.display_order, rt.code), '[]'::jsonb)
    INTO v_types
    FROM room_types rt
   WHERE rt.property_id = p_property_id AND rt.active
     AND (p_room_type_id IS NULL OR rt.id = p_room_type_id);

  RETURN jsonb_build_object('ok', true, 'from', p_from, 'to', v_to,
                            'today', pms_hotel_today(p_property_id), 'room_types', v_types);
END;
$$;

-- Noites com overbooking (vendido acima do inventário) a partir de hoje.
CREATE OR REPLACE FUNCTION inventory_overbooking_alerts(p_property_id text, p_days integer DEFAULT 60)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today  date := pms_hotel_today(p_property_id);
  v_alerts jsonb;
BEGIN
  IF user_role_for(p_property_id) IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'date', g.d, 'room_type_id', g.room_type_id, 'room_type_name', rt.name, 'room_type_code', rt.code,
           'total', g.total, 'out_of_order', g.out_of_order, 'booked', g.booked, 'held', g.held,
           'excess', -g.available) ORDER BY g.d, rt.display_order), '[]'::jsonb)
    INTO v_alerts
    FROM pms_inventory_grid(p_property_id, v_today, v_today + least(greatest(coalesce(p_days, 60), 1), 365)) g
    JOIN room_types rt ON rt.id = g.room_type_id
   WHERE g.available < 0;

  RETURN jsonb_build_object('ok', true, 'today', v_today,
                            'count', jsonb_array_length(v_alerts), 'alerts', v_alerts);
END;
$$;

-- Motor direto / widgets (anon). Mesmo formato de antes (040); agora conta
-- reservas sem quarto, fora de serviço, holds e o kill switch.
CREATE OR REPLACE FUNCTION public_availability(
  p_property_id   text,
  p_date_start    date,
  p_date_end      date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property     jsonb;
  v_room_types   jsonb;
  v_availability jsonb;
BEGIN
  IF p_date_end < p_date_start THEN
    RAISE EXCEPTION 'date_end must be >= date_start' USING ERRCODE = '22023';
  END IF;
  IF (p_date_end - p_date_start) > 90 THEN
    p_date_end := p_date_start + 90;
  END IF;

  SELECT jsonb_build_object('id', id, 'name', name, 'location', location, 'photoUrl', photo_url)
    INTO v_property
    FROM properties
   WHERE id = p_property_id AND status = 'active'
   LIMIT 1;

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'property_not_found');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'code', code, 'name', name, 'description', description,
    'max_occupancy', max_occupancy, 'max_adults', max_adults, 'max_children', max_children,
    'default_price', default_price
  ) ORDER BY display_order), '[]'::jsonb)
  INTO v_room_types
  FROM room_types
  WHERE property_id = p_property_id AND active = true;

  WITH rate_min AS (
    SELECT r.room_type_id AS type_id, r.date,
           min(r.price) FILTER (WHERE NOT r.stop_sell) AS min_price,
           bool_and(r.stop_sell) AS all_stop
      FROM rates r
      JOIN rate_plans rp ON rp.id = r.rate_plan_id AND rp.active
     WHERE r.property_id = p_property_id
       AND r.date >= p_date_start AND r.date <= p_date_end
     GROUP BY r.room_type_id, r.date
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'date', g.d,
    'room_type_id', g.room_type_id,
    'total_rooms', g.total,
    'available', greatest(0, g.available),
    'min_price', coalesce(rm.min_price, rt.default_price),
    'stop_sell', g.kill_switch OR coalesce(rm.all_stop, false)
  ) ORDER BY g.d, g.room_type_id), '[]'::jsonb)
  INTO v_availability
  FROM pms_inventory_grid(p_property_id, p_date_start, p_date_end) g
  JOIN room_types rt ON rt.id = g.room_type_id
  LEFT JOIN rate_min rm ON rm.type_id = g.room_type_id AND rm.date = g.d;

  RETURN jsonb_build_object(
    'ok',           true,
    'property',     v_property,
    'roomTypes',    v_room_types,
    'availability', v_availability,
    'dateStart',    p_date_start,
    'dateEnd',      p_date_end
  );
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 4. Cotação e criação atômica de reserva
-- ═════════════════════════════════════════════════════════════════════

-- Contrato de empresa/agência vigente para a estadia (explícito ou o
-- padrão/mais recente da conta corporativa).
CREATE OR REPLACE FUNCTION _pms_resolve_contract(
  p_property_id text, p_account_id text, p_contract_id text, p_ci date, p_co date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v     contracts%ROWTYPE;
  v_acc corporate_accounts%ROWTYPE;
BEGIN
  IF p_contract_id IS NULL AND p_account_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_account_id IS NOT NULL THEN
    SELECT * INTO v_acc FROM corporate_accounts
     WHERE id = p_account_id AND property_id = p_property_id AND active;
    IF v_acc.id IS NULL THEN RETURN NULL; END IF;
  END IF;

  IF p_contract_id IS NOT NULL THEN
    SELECT * INTO v FROM contracts c
     WHERE c.id = p_contract_id AND c.property_id = p_property_id AND c.active
       AND c.valid_from <= p_ci AND c.valid_to >= p_co - 1
       AND (p_account_id IS NULL OR c.corporate_account_id IS NULL OR c.corporate_account_id = p_account_id);
  ELSE
    SELECT * INTO v FROM contracts c
     WHERE c.property_id = p_property_id AND c.active
       AND c.corporate_account_id = p_account_id
       AND c.valid_from <= p_ci AND c.valid_to >= p_co - 1
     ORDER BY (c.id IS NOT DISTINCT FROM v_acc.default_contract_id) DESC, c.valid_from DESC, c.created_at DESC
     LIMIT 1;
  END IF;
  IF v.id IS NULL THEN RETURN NULL; END IF;

  IF v_acc.id IS NULL AND v.corporate_account_id IS NOT NULL THEN
    SELECT * INTO v_acc FROM corporate_accounts WHERE id = v.corporate_account_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v.id, 'code', v.code, 'name', v.name,
    'rate_type', v.rate_type, 'rate_value', v.rate_value,
    'applicable_room_type_ids', to_jsonb(v.applicable_room_type_ids),
    'applicable_rate_plan_ids', to_jsonb(v.applicable_rate_plan_ids),
    'min_nights', coalesce(v.min_nights, 1),
    'commission_pct', coalesce(v.commission_pct, 0),
    'is_non_refundable', v.is_non_refundable,
    'corporate_account_id', coalesce(v.corporate_account_id, v_acc.id),
    'account_name', coalesce(v_acc.trade_name, v_acc.legal_name)
  );
END;
$$;

-- Cotação no servidor: preço noite a noite (plano + contrato), restrições
-- (LOS, CTA/CTD, stop-sell, cota do plano, kill switch), disponibilidade
-- por tipo e impostos conforme property_fiscal_settings.
-- p_lock = true trava o inventário dos tipos antes de ler a grade (usado
-- por create_reservation; a trava vale até o fim da transação).
CREATE OR REPLACE FUNCTION _pms_quote(
  p_property_id text, p_payload jsonb, p_lock boolean DEFAULT false, p_role text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_p           jsonb := coalesce(p_payload, '{}'::jsonb);
  v_today       date := pms_hotel_today(p_property_id);
  v_walk_in     boolean := coalesce((v_p->>'walk_in')::boolean, false);
  v_override    boolean := coalesce((v_p->>'override_restrictions')::boolean, false)
                           AND coalesce(p_role, '') IN ('owner', 'manager');
  v_ci          date;
  v_co          date;
  v_nights      integer;
  v_rooms_in    jsonb := coalesce(v_p->'rooms', '[]'::jsonb);
  v_errors      jsonb := '[]'::jsonb;
  v_restr       jsonb := '[]'::jsonb;
  v_warnings    jsonb := '[]'::jsonb;
  v_rooms_out   jsonb := '[]'::jsonb;
  v_contract    jsonb;
  v_contract_used boolean := false;
  v_tax         jsonb := _pms_tax_settings(p_property_id);
  v_iss_rate    numeric := 0;
  v_iss_mode    text := 'included';
  v_sf_on       boolean := false;
  v_sf_rate     numeric := 0;
  v_sf_in_nfse  boolean := false;
  v_tt_mode     text := 'none';
  v_tt_amount   numeric := 0;
  v_tt_child    boolean := false;
  v_default_plan text;
  v_room        jsonb;
  v_idx         integer := 0;
  v_i           integer;
  v_rt          room_types%ROWTYPE;
  v_plan        rate_plans%ROWTYPE;
  v_rate        rates%ROWTYPE;
  v_room_rec    rooms%ROWTYPE;
  v_room_id     text;
  v_adults      integer;
  v_children    integer;
  v_d           date;
  v_base        numeric;
  v_price       numeric;
  v_nightly     jsonb;
  v_sub         numeric;
  v_iss         numeric;
  v_sf          numeric;
  v_tt          numeric;
  v_tax_added   numeric;
  v_applies     boolean;
  v_los         jsonb;
  v_ctd         boolean;
  v_used        integer;
  v_types       text[];
  v_room_ids    text[] := ARRAY[]::text[];
  v_g           record;
  v_noavail     text[] := ARRAY[]::text[];
  v_ks_done     boolean := false;
  v_stop_reason text;
  v_tot_sub     numeric := 0;
  v_tot_tax     numeric := 0;
  v_tot_iss_inc numeric := 0;
  v_tot_iss_add numeric := 0;
  v_tot_sf      numeric := 0;
  v_tot_tt      numeric := 0;
  v_avail       jsonb;
BEGIN
  -- Datas
  BEGIN
    v_ci := nullif(v_p->>'check_in', '')::date;
    v_co := nullif(v_p->>'check_out', '')::date;
  EXCEPTION WHEN others THEN
    v_ci := NULL; v_co := NULL;
  END;
  IF v_ci IS NULL OR v_co IS NULL OR v_co <= v_ci THEN
    RETURN jsonb_build_object('ok', false, 'errors', jsonb_build_array(jsonb_build_object(
      'code', 'invalid_dates', 'message', 'Check-out deve ser depois do check-in.')));
  END IF;
  v_nights := v_co - v_ci;
  IF v_nights > 365 THEN
    RETURN jsonb_build_object('ok', false, 'errors', jsonb_build_array(jsonb_build_object(
      'code', 'stay_too_long', 'message', 'Estadia máxima de 365 noites.')));
  END IF;
  IF jsonb_typeof(v_rooms_in) <> 'array' OR jsonb_array_length(v_rooms_in) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'errors', jsonb_build_array(jsonb_build_object(
      'code', 'rooms_required', 'message', 'Informe ao menos um quarto.')));
  END IF;
  IF jsonb_array_length(v_rooms_in) > 30 THEN
    RETURN jsonb_build_object('ok', false, 'errors', jsonb_build_array(jsonb_build_object(
      'code', 'too_many_rooms', 'message', 'Máximo de 30 quartos por reserva. Use um bloco de grupo.')));
  END IF;

  IF v_walk_in THEN
    IF v_ci > v_today OR v_co <= v_today THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'walk_in_dates', 'message', 'Walk-in precisa incluir a noite de hoje.'));
    END IF;
  ELSIF v_ci < v_today THEN
    v_restr := v_restr || jsonb_build_array(jsonb_build_object(
      'code', 'past_check_in', 'message', 'Check-in em data passada.'));
  END IF;

  -- Impostos do hotel (110)
  IF v_tax IS NOT NULL THEN
    v_iss_rate   := coalesce((v_tax->>'iss_rate')::numeric, 0);
    v_iss_mode   := coalesce(v_tax->>'iss_mode', 'included');
    v_sf_on      := coalesce((v_tax->>'service_fee_enabled')::boolean, false)
                    AND coalesce(v_tax->'service_fee_kinds', '[]'::jsonb) ? 'room';
    v_sf_rate    := coalesce((v_tax->>'service_fee_rate')::numeric, 0);
    v_sf_in_nfse := coalesce((v_tax->>'service_fee_in_nfse')::boolean, false);
    v_tt_mode    := coalesce(v_tax->>'tourism_tax_mode', 'none');
    v_tt_amount  := coalesce((v_tax->>'tourism_tax_amount')::numeric, 0);
    v_tt_child   := coalesce((v_tax->>'tourism_tax_children')::boolean, false);
  END IF;

  -- Plano padrão
  IF nullif(v_p->>'rate_plan_id', '') IS NOT NULL THEN
    SELECT id INTO v_default_plan FROM rate_plans
     WHERE id = v_p->>'rate_plan_id' AND property_id = p_property_id AND active;
    IF v_default_plan IS NULL THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'rate_plan_invalid', 'message', 'Plano tarifário inativo ou inexistente.'));
    END IF;
  ELSE
    SELECT id INTO v_default_plan FROM rate_plans
     WHERE property_id = p_property_id AND active
     ORDER BY display_order, created_at LIMIT 1;
  END IF;

  -- Contrato corporativo / agência
  IF nullif(v_p->>'corporate_account_id', '') IS NOT NULL OR nullif(v_p->>'contract_id', '') IS NOT NULL THEN
    v_contract := _pms_resolve_contract(p_property_id, nullif(v_p->>'corporate_account_id', ''),
                                        nullif(v_p->>'contract_id', ''), v_ci, v_co);
    IF v_contract IS NULL THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'contract_not_found',
        'message', 'Sem contrato vigente para estas datas. Tarifa de balcão aplicada.'));
    END IF;
  END IF;

  -- Trava o inventário dos tipos pedidos antes de ler a grade
  SELECT array_agg(DISTINCT x->>'room_type_id') INTO v_types
    FROM jsonb_array_elements(v_rooms_in) x WHERE nullif(x->>'room_type_id', '') IS NOT NULL;
  IF p_lock THEN
    PERFORM pms_lock_inventory(p_property_id, v_types);
  END IF;

  FOR v_room IN SELECT value FROM jsonb_array_elements(v_rooms_in) LOOP
    v_idx := v_idx + 1;
    v_rt := NULL; v_plan := NULL; v_room_rec := NULL;

    SELECT * INTO v_rt FROM room_types
     WHERE id = v_room->>'room_type_id' AND property_id = p_property_id AND active;
    IF v_rt.id IS NULL THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'room_type_required', 'room_index', v_idx,
        'message', format('Escolha o tipo do quarto %s.', v_idx)));
      CONTINUE;
    END IF;

    BEGIN
      v_adults   := coalesce(nullif(v_room->>'adults', '')::integer, 1);
      v_children := coalesce(nullif(v_room->>'children', '')::integer, 0);
    EXCEPTION WHEN others THEN
      v_adults := 0; v_children := 0;
    END;
    IF v_adults < 1 OR v_children < 0 THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'occupancy_invalid', 'room_index', v_idx,
        'message', format('Quarto %s: informe ao menos 1 adulto.', v_idx)));
    ELSIF v_adults > v_rt.max_adults OR v_children > v_rt.max_children
          OR v_adults + v_children > v_rt.max_occupancy THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'occupancy_exceeded', 'room_index', v_idx,
        'message', format('%s comporta até %s adultos e %s crianças (%s pessoas).',
                          v_rt.name, v_rt.max_adults, v_rt.max_children, v_rt.max_occupancy)));
    END IF;

    -- Plano do quarto
    IF nullif(v_room->>'rate_plan_id', '') IS NOT NULL THEN
      SELECT * INTO v_plan FROM rate_plans
       WHERE id = v_room->>'rate_plan_id' AND property_id = p_property_id AND active;
      IF v_plan.id IS NULL THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'rate_plan_invalid', 'room_index', v_idx,
          'message', 'Plano tarifário inativo ou inexistente.'));
      END IF;
    ELSIF v_default_plan IS NOT NULL THEN
      SELECT * INTO v_plan FROM rate_plans WHERE id = v_default_plan;
    END IF;

    IF v_plan.id IS NOT NULL THEN
      v_los := validate_los_for_rate_plan(v_plan.id, v_nights, v_ci);
      IF NOT coalesce((v_los->>'ok')::boolean, false) THEN
        v_restr := v_restr || jsonb_build_array(jsonb_build_object(
          'code', coalesce(v_los->>'reason', 'rate_plan_restriction'), 'room_index', v_idx,
          'message', CASE v_los->>'reason'
            WHEN 'min_los_not_met' THEN format('Estadia mínima de %s noites no plano %s.', v_los->>'required', v_plan.code)
            WHEN 'max_los_exceeded' THEN format('Estadia máxima de %s noites no plano %s.', v_los->>'maximum', v_plan.code)
            WHEN 'advance_purchase_required' THEN format('O plano %s exige reserva com %s dias de antecedência.', v_plan.code, v_los->>'required_days')
            WHEN 'too_far_in_advance' THEN format('O plano %s vende até %s dias antes da chegada.', v_plan.code, v_los->>'maximum_days')
            ELSE format('O plano %s não vale para estas datas.', v_plan.code)
          END));
      END IF;
    END IF;

    -- Quarto específico
    v_room_id := nullif(v_room->>'room_id', '');
    IF v_room_id IS NOT NULL THEN
      SELECT * INTO v_room_rec FROM rooms WHERE id = v_room_id AND property_id = p_property_id;
      IF v_room_rec.id IS NULL THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_not_found', 'room_index', v_idx, 'message', 'Quarto não encontrado neste hotel.'));
      ELSIF v_room_rec.room_type_id <> v_rt.id THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_wrong_type', 'room_index', v_idx,
          'message', format('Quarto %s não é do tipo %s.', v_room_rec.number, v_rt.name)));
      ELSIF NOT v_room_rec.active THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_inactive', 'room_index', v_idx,
          'message', format('Quarto %s está inativo.', v_room_rec.number)));
      ELSIF v_room_id = ANY (v_room_ids) THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_duplicated', 'room_index', v_idx,
          'message', format('Quarto %s escolhido duas vezes.', v_room_rec.number)));
      ELSIF EXISTS (SELECT 1 FROM room_blocks b
                     WHERE b.room_id = v_room_id AND b.status = 'active'
                       AND b.start_date <= v_co - 1 AND b.end_date >= v_ci)
         OR (v_room_rec.status = 'out_of_order'
             AND NOT EXISTS (SELECT 1 FROM room_blocks b WHERE b.room_id = v_room_id AND b.status = 'active')) THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_blocked', 'room_index', v_idx,
          'message', format('Quarto %s está fora de serviço nessas datas.', v_room_rec.number)));
      ELSIF v_walk_in AND v_room_rec.status = 'maintenance' THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_maintenance', 'room_index', v_idx,
          'message', format('Quarto %s está em manutenção.', v_room_rec.number)));
      ELSIF EXISTS (SELECT 1 FROM reservation_items x
                     WHERE x.room_id = v_room_id AND x.status NOT IN ('cancelled', 'checked_out')
                       AND x.check_in_date < v_co AND x.check_out_date > v_ci) THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object(
          'code', 'room_occupied', 'room_index', v_idx,
          'message', format('Quarto %s já está reservado nessas datas.', v_room_rec.number)));
      END IF;
      v_room_ids := v_room_ids || v_room_id;
    ELSIF v_walk_in THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'room_required', 'room_index', v_idx,
        'message', 'Walk-in exige o quarto definido.'));
    END IF;

    -- Contrato se aplica a este quarto?
    v_applies := v_contract IS NOT NULL
      AND (jsonb_typeof(v_contract->'applicable_room_type_ids') IS DISTINCT FROM 'array'
           OR (v_contract->'applicable_room_type_ids') ? v_rt.id)
      AND (jsonb_typeof(v_contract->'applicable_rate_plan_ids') IS DISTINCT FROM 'array'
           OR (v_plan.id IS NOT NULL AND (v_contract->'applicable_rate_plan_ids') ? v_plan.id))
      AND v_nights >= coalesce((v_contract->>'min_nights')::integer, 1);
    IF v_contract IS NOT NULL AND NOT v_applies THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'contract_not_applicable', 'room_index', v_idx,
        'message', format('Contrato %s não cobre %s nestas condições. Tarifa de balcão aplicada.',
                          v_contract->>'code', v_rt.name)));
    END IF;
    v_contract_used := v_contract_used OR v_applies;

    -- Noite a noite
    v_nightly := '[]'::jsonb; v_sub := 0;
    FOR v_i IN 0 .. v_nights - 1 LOOP
      v_d := v_ci + v_i;
      v_rate := NULL;
      IF v_plan.id IS NOT NULL THEN
        SELECT * INTO v_rate FROM rates
         WHERE rate_plan_id = v_plan.id AND room_type_id = v_rt.id AND date = v_d;
      END IF;
      v_base := coalesce(v_rate.price, v_rt.default_price);
      IF v_base IS NULL THEN
        v_restr := v_restr || jsonb_build_array(jsonb_build_object(
          'code', 'rate_not_found', 'room_index', v_idx, 'date', v_d,
          'message', format('Sem tarifa para %s em %s.', v_rt.name, to_char(v_d, 'DD/MM'))));
        v_base := 0;
      END IF;
      v_price := v_base;
      IF v_applies THEN
        v_price := CASE v_contract->>'rate_type'
          WHEN 'flat' THEN CASE WHEN (v_contract->>'rate_value')::numeric > 0
                                THEN (v_contract->>'rate_value')::numeric ELSE v_base END
          WHEN 'discount_pct' THEN round(v_base * (1 - least((v_contract->>'rate_value')::numeric, 100) / 100), 2)
          WHEN 'rack_minus' THEN greatest(0, v_base - (v_contract->>'rate_value')::numeric)
          ELSE v_base
        END;
      END IF;

      IF coalesce(v_rate.stop_sell, false) THEN
        v_restr := v_restr || jsonb_build_array(jsonb_build_object(
          'code', 'stop_sell', 'room_index', v_idx, 'date', v_d,
          'message', format('Venda fechada para %s em %s.', v_rt.name, to_char(v_d, 'DD/MM'))));
      END IF;
      IF v_i = 0 THEN
        IF coalesce(v_rate.closed_to_arrival, false) OR coalesce(v_plan.closed_to_arrival, false) THEN
          v_restr := v_restr || jsonb_build_array(jsonb_build_object(
            'code', 'closed_to_arrival', 'room_index', v_idx, 'date', v_d,
            'message', format('Chegada fechada em %s.', to_char(v_d, 'DD/MM'))));
        END IF;
        IF v_rate.min_los_override IS NOT NULL AND v_nights < v_rate.min_los_override THEN
          v_restr := v_restr || jsonb_build_array(jsonb_build_object(
            'code', 'min_los', 'room_index', v_idx,
            'message', format('Estadia mínima de %s noites para chegada em %s.', v_rate.min_los_override, to_char(v_d, 'DD/MM'))));
        END IF;
        IF v_rate.max_los_override IS NOT NULL AND v_nights > v_rate.max_los_override THEN
          v_restr := v_restr || jsonb_build_array(jsonb_build_object(
            'code', 'max_los', 'room_index', v_idx,
            'message', format('Estadia máxima de %s noites para chegada em %s.', v_rate.max_los_override, to_char(v_d, 'DD/MM'))));
        END IF;
      END IF;
      IF v_rate.allotment IS NOT NULL THEN
        SELECT count(*)::int INTO v_used
          FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
         WHERE ri.property_id = p_property_id AND ri.room_type_id = v_rt.id AND ri.rate_plan_id = v_plan.id
           AND ri.check_in_date <= v_d AND ri.check_out_date > v_d
           AND ri.status IN ('pending', 'assigned', 'in_house')
           AND r.status IN ('tentative', 'confirmed', 'checked_in');
        v_used := v_used + (SELECT count(*)::int FROM jsonb_array_elements(v_rooms_out) x
                             WHERE x->>'room_type_id' = v_rt.id AND x->>'rate_plan_id' = v_plan.id);
        IF v_used + 1 > v_rate.allotment THEN
          v_restr := v_restr || jsonb_build_array(jsonb_build_object(
            'code', 'allotment', 'room_index', v_idx, 'date', v_d,
            'message', format('Cota do plano %s esgotada em %s.', v_plan.code, to_char(v_d, 'DD/MM'))));
        END IF;
      END IF;

      v_nightly := v_nightly || jsonb_build_array(jsonb_build_object(
        'date', to_char(v_d, 'YYYY-MM-DD'), 'price', v_price, 'base_price', v_base,
        'taxes', round(v_price * v_iss_rate / 100, 2)));
      v_sub := v_sub + v_price;
    END LOOP;

    IF v_plan.id IS NOT NULL THEN
      SELECT closed_to_departure INTO v_ctd FROM rates
       WHERE rate_plan_id = v_plan.id AND room_type_id = v_rt.id AND date = v_co;
      IF coalesce(v_ctd, false) OR v_plan.closed_to_departure THEN
        v_restr := v_restr || jsonb_build_array(jsonb_build_object(
          'code', 'closed_to_departure', 'room_index', v_idx, 'date', v_co,
          'message', format('Saída fechada em %s.', to_char(v_co, 'DD/MM'))));
      END IF;
    END IF;

    -- Impostos e taxas do quarto
    v_sf  := CASE WHEN v_sf_on THEN round(v_sub * v_sf_rate / 100, 2) ELSE 0 END;
    v_iss := round((v_sub + CASE WHEN v_sf_in_nfse THEN v_sf ELSE 0 END) * v_iss_rate / 100, 2);
    v_tt  := CASE v_tt_mode
      WHEN 'per_guest_night' THEN round(v_tt_amount * v_nights * (v_adults + CASE WHEN v_tt_child THEN v_children ELSE 0 END), 2)
      WHEN 'per_room_night'  THEN round(v_tt_amount * v_nights, 2)
      WHEN 'percent'         THEN round(v_sub * v_tt_amount / 100, 2)
      ELSE 0
    END;
    v_tax_added := v_sf + v_tt + CASE WHEN v_iss_mode = 'added' THEN v_iss ELSE 0 END;

    v_rooms_out := v_rooms_out || jsonb_build_array(jsonb_build_object(
      'index', v_idx,
      'room_type_id', v_rt.id, 'room_type_code', v_rt.code, 'room_type_name', v_rt.name,
      'room_id', v_room_id, 'room_number', v_room_rec.number,
      'adults', v_adults, 'children', v_children,
      'rate_plan_id', v_plan.id, 'rate_plan_code', v_plan.code,
      'contract_applied', v_applies,
      'nightly', v_nightly,
      'subtotal', v_sub,
      'taxes', jsonb_build_object('iss', v_iss, 'iss_mode', v_iss_mode, 'service_fee', v_sf, 'tourism_tax', v_tt),
      'tax_amount', v_tax_added,
      'total', v_sub + v_tax_added));

    v_tot_sub := v_tot_sub + v_sub;
    v_tot_tax := v_tot_tax + v_tax_added;
    v_tot_sf  := v_tot_sf + v_sf;
    v_tot_tt  := v_tot_tt + v_tt;
    IF v_iss_mode = 'added' THEN v_tot_iss_add := v_tot_iss_add + v_iss;
    ELSE v_tot_iss_inc := v_tot_iss_inc + v_iss; END IF;
  END LOOP;

  -- Disponibilidade por tipo (inclui reservas sem quarto, OOO, holds)
  FOR v_g IN
    WITH req AS (
      SELECT x->>'room_type_id' AS type_id, count(*)::int AS n
        FROM jsonb_array_elements(v_rooms_out) x GROUP BY 1
    )
    SELECT g.room_type_id, g.d, g.available, g.kill_switch, req.n, rt.name
      FROM pms_inventory_grid(p_property_id, v_ci, v_co - 1) g
      JOIN req ON req.type_id = g.room_type_id
      JOIN room_types rt ON rt.id = g.room_type_id
     ORDER BY g.d
  LOOP
    IF v_g.available - v_g.n < 0 AND NOT (v_g.room_type_id = ANY (v_noavail)) THEN
      v_noavail := v_noavail || v_g.room_type_id;
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'code', 'no_availability', 'room_type_id', v_g.room_type_id, 'date', v_g.d,
        'available', greatest(v_g.available, 0), 'requested', v_g.n,
        'message', CASE WHEN v_g.available <= 0
          THEN format('Sem disponibilidade de %s em %s.', v_g.name, to_char(v_g.d, 'DD/MM'))
          ELSE format('Só %s %s disponível(is) em %s.', v_g.available, v_g.name, to_char(v_g.d, 'DD/MM')) END));
    END IF;
    IF v_g.kill_switch AND NOT v_ks_done THEN
      v_ks_done := true;
      SELECT s.reason INTO v_stop_reason FROM sales_stops s
       WHERE s.property_id = p_property_id AND s.status = 'active'
         AND s.date_from <= v_g.d AND s.date_to >= v_g.d
         AND (s.room_type_ids IS NULL OR v_g.room_type_id = ANY (s.room_type_ids))
       ORDER BY s.created_at DESC LIMIT 1;
      v_restr := v_restr || jsonb_build_array(jsonb_build_object(
        'code', 'sales_closed', 'date', v_g.d,
        'message', format('Vendas fechadas em %s: %s.', to_char(v_g.d, 'DD/MM'), coalesce(v_stop_reason, 'kill switch'))));
    END IF;
  END LOOP;

  SELECT coalesce(jsonb_agg(jsonb_build_object('room_type_id', a.room_type_id, 'min_available', a.min_av,
                                               'requested', a.n) ORDER BY a.room_type_id), '[]'::jsonb)
    INTO v_avail
    FROM (
      SELECT g.room_type_id, greatest(min(g.available), 0) AS min_av,
             (SELECT count(*) FROM jsonb_array_elements(v_rooms_out) x WHERE x->>'room_type_id' = g.room_type_id) AS n
        FROM pms_inventory_grid(p_property_id, v_ci, v_co - 1) g
       WHERE g.room_type_id IN (SELECT x->>'room_type_id' FROM jsonb_array_elements(v_rooms_out) x)
       GROUP BY g.room_type_id
    ) a;

  -- Walk-in (hóspede no balcão) e override de gerente: restrições de
  -- distribuição viram aviso. Disponibilidade nunca vira aviso.
  IF v_walk_in OR v_override THEN
    v_warnings := v_warnings || v_restr;
  ELSE
    v_errors := v_errors || v_restr;
  END IF;

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(v_errors) = 0,
    'errors', v_errors,
    'warnings', v_warnings,
    'check_in', v_ci, 'check_out', v_co, 'nights', v_nights,
    'walk_in', v_walk_in, 'override', v_override,
    'rate_plan_id', v_default_plan,
    'contract', CASE WHEN v_contract IS NULL THEN NULL
                     ELSE v_contract - 'applicable_room_type_ids' - 'applicable_rate_plan_ids'
                          || jsonb_build_object('applied', v_contract_used) END,
    'rooms', v_rooms_out,
    'availability', v_avail,
    'taxes', jsonb_build_object(
      'configured', v_tax IS NOT NULL,
      'iss_mode', v_iss_mode, 'iss_rate', v_iss_rate,
      'service_fee_rate', CASE WHEN v_sf_on THEN v_sf_rate END,
      'tourism_tax_mode', v_tt_mode,
      'tourism_tax_label', v_tax->>'tourism_tax_label'),
    'totals', jsonb_build_object(
      'subtotal', v_tot_sub, 'tax_amount', v_tot_tax, 'total', v_tot_sub + v_tot_tax,
      'iss_included', v_tot_iss_inc, 'iss_added', v_tot_iss_add,
      'service_fee', v_tot_sf, 'tourism_tax', v_tot_tt, 'currency', 'BRL'));
END;
$$;

-- Cotação para a UI (sem gravar).
CREATE OR REPLACE FUNCTION reservation_quote(p_property_id text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN _pms_quote(p_property_id, p_payload, false, v_role);
END;
$$;

-- Criação atômica: hóspede, reserva, itens (multi-quarto), estadia, folio,
-- diárias (walk-in), promoção da lista de espera e eventos — tudo numa
-- transação, com o inventário dos tipos travado.
--
-- p_payload:
--   { guest: { id? | full_name, email, phone, document_type, document_number },
--     check_in, check_out, channel, status ('confirmed'|'tentative'),
--     walk_in (bool), rate_plan_id, corporate_account_id, contract_id,
--     special_requests, internal_notes, arrival_time ('HH:MM'),
--     waitlist_id, override_restrictions (owner/manager),
--     rooms: [{ room_type_id, room_id?, adults, children, rate_plan_id? }] }
--
-- Regra de negócio violada → { ok:false, error, message, errors, quote }.
CREATE OR REPLACE FUNCTION create_reservation(p_property_id text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role       text := user_role_for(p_property_id);
  v_actor      text := auth.uid()::text;
  v_p          jsonb := coalesce(p_payload, '{}'::jsonb);
  v_walk_in    boolean := coalesce((v_p->>'walk_in')::boolean, false);
  v_guest      jsonb := coalesce(v_p->'guest', '{}'::jsonb);
  v_guest_id   text;
  v_guest_new  boolean := false;
  v_gname      text;
  v_gdoc_type  text;
  v_gdoc       text;
  v_account    text := nullif(v_p->>'corporate_account_id', '');
  v_channel    text;
  v_status     text;
  v_q          jsonb;
  v_contract   jsonb;
  v_applied    boolean;
  v_wl         reservation_waitlist%ROWTYPE;
  v_code       text;
  v_res_id     text := 'res-' || replace(gen_random_uuid()::text, '-', '');
  v_folio_id   text := 'fo-' || replace(gen_random_uuid()::text, '-', '');
  v_first_item text;
  v_item_id    text;
  v_room       jsonb;
  v_items      jsonb := '[]'::jsonb;
  v_adults     integer;
  v_children   integer;
  v_n_rooms    integer;
  v_src        text;
  v_posted     integer := 0;
  v_pn         integer;
  v_psum       numeric;
  v_folio      jsonb;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- Hóspede
  v_guest_id := nullif(v_guest->>'id', '');
  IF v_guest_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM hotel_guests WHERE id = v_guest_id AND property_id = p_property_id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'guest_not_found', 'message', 'Hóspede não encontrado neste hotel.');
    END IF;
  ELSE
    v_gname := nullif(trim(coalesce(v_guest->>'full_name', v_guest->>'name', '')), '');
    IF v_gname IS NULL OR length(v_gname) < 2 OR length(v_gname) > 160 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'guest_name_required', 'message', 'Informe o nome do hóspede.');
    END IF;
    v_gdoc := nullif(trim(coalesce(v_guest->>'document_number', '')), '');
    v_gdoc_type := CASE WHEN v_gdoc IS NULL THEN NULL
                        WHEN v_guest->>'document_type' IN ('cpf', 'cnpj', 'passport', 'rg', 'foreign_id') THEN v_guest->>'document_type'
                        ELSE 'cpf' END;
  END IF;

  IF v_account IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM corporate_accounts WHERE id = v_account AND property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'account_not_found', 'message', 'Empresa/agência não encontrada.');
  END IF;

  v_channel := CASE WHEN v_walk_in THEN 'walk_in'
                    ELSE _channel_normalize_ota(coalesce(nullif(v_p->>'channel', ''), 'direct')) END;
  v_status := CASE WHEN v_walk_in THEN 'checked_in'
                   WHEN v_p->>'status' = 'tentative' THEN 'tentative'
                   ELSE 'confirmed' END;

  -- Lista de espera (promovida na mesma transação)
  IF nullif(v_p->>'waitlist_id', '') IS NOT NULL THEN
    SELECT * INTO v_wl FROM reservation_waitlist
     WHERE id = v_p->>'waitlist_id' AND property_id = p_property_id FOR UPDATE;
    IF v_wl.id IS NULL OR v_wl.status <> 'waiting' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'waitlist_unavailable',
                                'message', 'Esta entrada da lista de espera já foi tratada.');
    END IF;
  END IF;

  -- Cotação com o inventário travado
  v_q := _pms_quote(p_property_id, v_p, true, v_role);
  IF NOT coalesce((v_q->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false,
      'error', v_q->'errors'->0->>'code', 'message', v_q->'errors'->0->>'message',
      'errors', v_q->'errors', 'quote', v_q);
  END IF;

  v_contract := v_q->'contract';
  v_applied  := coalesce((v_contract->>'applied')::boolean, false);
  SELECT coalesce(sum((x->>'adults')::int), 1), coalesce(sum((x->>'children')::int), 0), count(*)::int
    INTO v_adults, v_children, v_n_rooms
    FROM jsonb_array_elements(v_q->'rooms') x;

  IF v_guest_id IS NULL THEN
    v_guest_id := 'hg-' || replace(gen_random_uuid()::text, '-', '');
    v_guest_new := true;
    INSERT INTO hotel_guests (id, property_id, full_name, email, phone,
                              document_type, document_number, document_country, country, marketing_opt_in)
    VALUES (v_guest_id, p_property_id, v_gname,
            nullif(lower(trim(coalesce(v_guest->>'email', ''))), ''),
            nullif(trim(coalesce(v_guest->>'phone', '')), ''),
            v_gdoc_type, v_gdoc,
            CASE WHEN v_gdoc_type IN ('passport', 'foreign_id') THEN 'XX' ELSE 'BR' END,
            CASE WHEN v_gdoc_type IN ('passport', 'foreign_id') THEN 'XX' ELSE 'BR' END,
            false);
  END IF;

  v_code := pms_next_confirmation_code(p_property_id);
  v_src := CASE WHEN v_walk_in THEN 'walk_in'
                WHEN v_applied THEN 'corporate'
                WHEN v_channel IN ('booking_com', 'expedia', 'airbnb', 'decolar', 'agoda') THEN 'ota'
                ELSE 'direct' END;

  INSERT INTO reservations (
    id, property_id, confirmation_code, channel, status, primary_guest_id,
    check_in_date, check_out_date, nights, adults, children, currency,
    subtotal_amount, tax_amount, extras_amount, discount_amount, total_amount, payment_status,
    arrival_time_estimate, special_requests, internal_notes, source_metadata,
    confirmed_at, checked_in_at,
    confidential_rate, rate_owner, source_category, commission_pct, contract_id, corporate_account_id
  ) VALUES (
    v_res_id, p_property_id, v_code, v_channel, v_status, v_guest_id,
    (v_q->>'check_in')::date, (v_q->>'check_out')::date, (v_q->>'nights')::int,
    greatest(v_adults, 1), v_children, 'BRL',
    (v_q->'totals'->>'subtotal')::numeric, (v_q->'totals'->>'tax_amount')::numeric, 0, 0,
    (v_q->'totals'->>'total')::numeric, 'unpaid',
    CASE WHEN coalesce(v_p->>'arrival_time', '') ~ '^\d{2}:\d{2}$' THEN (v_p->>'arrival_time')::time END,
    left(nullif(trim(coalesce(v_p->>'special_requests', '')), ''), 2000),
    left(nullif(trim(coalesce(v_p->>'internal_notes', '')), ''), 2000),
    jsonb_strip_nulls(jsonb_build_object(
      'via', 'pms', 'rooms', v_n_rooms, 'group', v_n_rooms > 1,
      'waitlist_id', v_wl.id,
      'override', CASE WHEN (v_q->>'override')::boolean THEN true END,
      'warnings', CASE WHEN jsonb_array_length(v_q->'warnings') > 0 THEN v_q->'warnings' END,
      'taxes', v_q->'taxes', 'totals', v_q->'totals')),
    CASE WHEN v_status IN ('confirmed', 'checked_in') THEN now() END,
    CASE WHEN v_walk_in THEN now() END,
    v_applied,
    CASE WHEN v_applied THEN v_contract->>'account_name' END,
    v_src,
    CASE WHEN v_applied THEN coalesce((v_contract->>'commission_pct')::numeric, 0) ELSE 0 END,
    CASE WHEN v_applied THEN v_contract->>'id' END,
    coalesce(v_contract->>'corporate_account_id', v_account)
  );

  FOR v_room IN SELECT value FROM jsonb_array_elements(v_q->'rooms') LOOP
    v_item_id := 'ri-' || replace(gen_random_uuid()::text, '-', '');
    v_first_item := coalesce(v_first_item, v_item_id);
    INSERT INTO reservation_items (
      id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
      check_in_date, check_out_date, nights, adults, children,
      rate_amount, tax_amount, extras_amount, discount_amount, total_amount,
      nightly_breakdown, status
    ) VALUES (
      v_item_id, v_res_id, p_property_id, v_room->>'room_type_id', nullif(v_room->>'room_id', ''),
      nullif(v_room->>'rate_plan_id', ''),
      (v_q->>'check_in')::date, (v_q->>'check_out')::date, (v_q->>'nights')::int,
      (v_room->>'adults')::int, (v_room->>'children')::int,
      (v_room->>'subtotal')::numeric, (v_room->>'tax_amount')::numeric, 0, 0, (v_room->>'total')::numeric,
      v_room->'nightly',
      CASE WHEN v_walk_in THEN 'in_house'
           WHEN nullif(v_room->>'room_id', '') IS NOT NULL THEN 'assigned'
           ELSE 'pending' END
    );
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_item_id, 'room_type_id', v_room->>'room_type_id', 'room_id', nullif(v_room->>'room_id', ''),
      'total', (v_room->>'total')::numeric));

    IF nullif(v_room->>'room_id', '') IS NOT NULL THEN
      UPDATE rooms SET status = CASE WHEN v_walk_in THEN 'occupied' ELSE 'reserved' END, updated_at = now()
       WHERE id = v_room->>'room_id'
         AND (v_walk_in OR status = 'available');
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
      VALUES ('room.assigned', 'operations', p_property_id, v_actor, 'reservation_item', v_item_id,
              jsonb_build_object('reservationId', v_res_id, 'roomId', v_room->>'room_id'));
    END IF;
  END LOOP;

  INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary, actual_check_in_at)
  VALUES ('gs-' || replace(gen_random_uuid()::text, '-', ''), v_guest_id, v_first_item, p_property_id, true,
          CASE WHEN v_walk_in THEN now() END);

  INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id,
                      status, currency, total_charges, total_payments, balance, opened_at)
  VALUES (v_folio_id, p_property_id, v_res_id, v_first_item, v_guest_id, 'open', 'BRL', 0, 0, 0, now());

  -- Walk-in: diárias já vencidas entram no folio agora (como no check-in).
  IF v_walk_in THEN
    FOR v_room IN SELECT value FROM jsonb_array_elements(v_items) LOOP
      SELECT posted_nights, added_charges INTO v_pn, v_psum
        FROM pms_post_missing_nightlies(v_folio_id, v_room->>'id');
      v_posted := v_posted + coalesce(v_pn, 0);
    END LOOP;
  END IF;
  v_folio := pms_recompute_folio_totals(v_folio_id);

  IF v_wl.id IS NOT NULL THEN
    UPDATE reservation_waitlist
       SET status = 'promoted', promoted_to_reservation_id = v_res_id, updated_at = now()
     WHERE id = v_wl.id;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('waitlist.promoted', 'operations', p_property_id, v_actor, 'reservation_waitlist', v_wl.id,
            jsonb_build_object('reservationId', v_res_id, 'confirmationCode', v_code));
  END IF;

  IF v_guest_new THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('guest.registered', 'operations', p_property_id, v_actor, 'hotel_guest', v_guest_id,
            jsonb_build_object('fullName', v_gname, 'via', 'reservation'));
  END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('reservation.created', 'operations', p_property_id, v_actor, 'reservation', v_res_id,
          jsonb_build_object('confirmationCode', v_code, 'channel', v_channel, 'rooms', v_n_rooms,
                             'checkIn', v_q->>'check_in', 'checkOut', v_q->>'check_out',
                             'total', (v_q->'totals'->>'total')::numeric,
                             'contractId', CASE WHEN v_applied THEN v_contract->>'id' END,
                             'walkIn', v_walk_in));
  IF v_status IN ('confirmed', 'checked_in') THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('reservation.confirmed', 'operations', p_property_id, v_actor, 'reservation', v_res_id,
            jsonb_build_object('source', v_channel));
  END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('folio.opened', 'operations', p_property_id, v_actor, 'folio', v_folio_id,
          jsonb_build_object('reservationId', v_res_id, 'primaryGuestId', v_guest_id));
  IF v_walk_in THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('reservation.checked_in', 'operations', p_property_id, v_actor, 'reservation', v_res_id,
            jsonb_build_object('source', 'walk_in', 'postedNights', v_posted));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', v_res_id,
    'confirmationCode', v_code,
    'folioId', v_folio_id,
    'guestId', v_guest_id,
    'items', v_items,
    'status', v_status,
    'postedNights', v_posted,
    'totals', v_q->'totals',
    'folio', v_folio,
    'contractApplied', v_applied,
    'warnings', v_q->'warnings'
  );
END;
$$;

-- Walk-in legado (assinatura de 033/036) — agora delega a create_reservation:
-- mesmo gerador MH, mesma checagem de inventário e de impostos.
CREATE OR REPLACE FUNCTION walk_in_reservation(
  p_property_id     text,
  p_room_id         text,
  p_guest_id        text,
  p_guest_full_name text,
  p_guest_document  text,
  p_guest_doc_type  text,
  p_guest_email     text,
  p_guest_phone     text,
  p_check_in_date   date,
  p_check_out_date  date,
  p_adults          integer,
  p_children        integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text;
  v_r    jsonb;
BEGIN
  IF p_property_id IS NULL OR p_room_id IS NULL THEN
    RAISE EXCEPTION 'property_id and room_id are required' USING ERRCODE = '22023';
  END IF;
  IF p_check_out_date <= p_check_in_date THEN
    RAISE EXCEPTION 'check_out_date must be after check_in_date' USING ERRCODE = '22023';
  END IF;
  SELECT room_type_id INTO v_type FROM rooms WHERE id = p_room_id AND property_id = p_property_id;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'Room % not found', p_room_id USING ERRCODE = '22023';
  END IF;

  v_r := create_reservation(p_property_id, jsonb_build_object(
    'walk_in', true,
    'check_in', p_check_in_date, 'check_out', p_check_out_date,
    'guest', jsonb_strip_nulls(jsonb_build_object(
      'id', p_guest_id, 'full_name', p_guest_full_name, 'email', p_guest_email, 'phone', p_guest_phone,
      'document_type', p_guest_doc_type, 'document_number', p_guest_document)),
    'rooms', jsonb_build_array(jsonb_build_object(
      'room_type_id', v_type, 'room_id', p_room_id, 'adults', p_adults, 'children', p_children))));

  IF NOT coalesce((v_r->>'ok')::boolean, false) THEN
    RAISE EXCEPTION '%', coalesce(v_r->>'message', v_r->>'error', 'walk_in_failed') USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', v_r->>'reservationId',
    'itemId', v_r->'items'->0->>'id',
    'folioId', v_r->>'folioId',
    'guestId', v_r->>'guestId',
    'confirmationCode', v_r->>'confirmationCode',
    'roomId', p_room_id,
    'nights', p_check_out_date - p_check_in_date,
    'totalAmount', (v_r->'totals'->>'total')::numeric,
    'postedNights', (v_r->>'postedNights')::int
  );
END;
$$;

-- Lançamento no folio com totais recalculados no servidor.
-- Sinal pelo tipo: charge (+), discount (−), payment (−, conta em pagamentos),
-- refund (+, reduz pagamentos), adjustment (sinal informado).
CREATE OR REPLACE FUNCTION post_folio_item(
  p_folio_id       text,
  p_kind           text,
  p_amount         numeric,
  p_description    text,
  p_payment_method text DEFAULT NULL,
  p_reference      text DEFAULT NULL,
  p_metadata       jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio   folios%ROWTYPE;
  v_role    text;
  v_abs     numeric;
  v_signed  numeric;
  v_id      text := 'fi-' || replace(gen_random_uuid()::text, '-', '');
  v_totals  jsonb;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF v_folio.id IS NULL THEN
    RAISE EXCEPTION 'Folio % not found', p_folio_id USING ERRCODE = '22023';
  END IF;
  v_role := user_role_for(v_folio.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_folio.status <> 'open' THEN
    RAISE EXCEPTION 'Cannot post to folio in status %', v_folio.status USING ERRCODE = '22023';
  END IF;
  IF p_kind NOT IN ('room', 'tax', 'extra', 'service', 'minibar', 'food_beverage', 'laundry',
                    'payment', 'refund', 'adjustment', 'discount') THEN
    RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount = 0 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  IF nullif(trim(coalesce(p_description, '')), '') IS NULL THEN
    RAISE EXCEPTION 'description_required' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NOT NULL AND p_payment_method NOT IN
     ('cash', 'card_credit', 'card_debit', 'pix', 'bank_transfer', 'voucher', 'ota_prepaid', 'other') THEN
    RAISE EXCEPTION 'invalid_payment_method' USING ERRCODE = '22023';
  END IF;

  v_abs := abs(p_amount);
  v_signed := CASE p_kind
    WHEN 'payment' THEN -v_abs
    WHEN 'refund' THEN v_abs
    WHEN 'discount' THEN -v_abs
    WHEN 'adjustment' THEN p_amount
    ELSE v_abs
  END;

  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                           quantity, unit_price, amount, tax_amount, payment_method, reference,
                           fiscal_status, posted_by, metadata)
  VALUES (v_id, p_folio_id, v_folio.property_id, p_kind, now(), left(trim(p_description), 300),
          1, v_abs, v_signed, 0, CASE WHEN p_kind IN ('payment', 'refund') THEN p_payment_method END,
          p_reference, 'not_applicable', pms_current_profile_id(),
          coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('via', 'post_folio_item'));

  v_totals := pms_recompute_folio_totals(p_folio_id);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES (CASE WHEN p_kind IN ('payment', 'refund') THEN 'folio.payment_posted' ELSE 'folio.charge_posted' END,
          'finance-intel', v_folio.property_id, auth.uid()::text, 'folio_item', v_id,
          jsonb_build_object('folioId', p_folio_id, 'kind', p_kind, 'amount', v_signed,
                             'paymentMethod', p_payment_method, 'balance', v_totals->'balance'));

  RETURN jsonb_build_object('ok', true, 'itemId', v_id, 'amount', v_signed, 'folio', v_totals);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 5. Cancelamento / no-show de TODOS os itens
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION _pms_cancel_core(
  p_reservation_id text, p_new_status text, p_reason text, p_actor text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res        reservations%ROWTYPE;
  v_item       record;
  v_released   integer := 0;
  v_rel        boolean;
  v_items      integer := 0;
  v_folio      record;
  v_kept_open  boolean := false;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  UPDATE reservations
     SET status = p_new_status, cancelled_at = now(),
         cancelled_reason = CASE WHEN p_new_status = 'no_show' THEN 'no_show' ELSE nullif(trim(coalesce(p_reason, '')), '') END,
         updated_at = now()
   WHERE id = p_reservation_id;

  FOR v_item IN
    SELECT id, room_id FROM reservation_items
     WHERE reservation_id = p_reservation_id AND status IN ('pending', 'assigned', 'in_house')
     ORDER BY created_at FOR UPDATE
  LOOP
    UPDATE reservation_items SET status = 'cancelled', updated_at = now() WHERE id = v_item.id;
    v_items := v_items + 1;
    IF v_item.room_id IS NOT NULL THEN
      SELECT pms_release_room_if_free(v_item.room_id) INTO v_rel;
      IF v_rel THEN
        v_released := v_released + 1;
        INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
        VALUES ('room.status_changed', 'operations', v_res.property_id, p_actor, 'room', v_item.room_id,
                jsonb_build_object('status', 'available',
                                   'reason', CASE WHEN p_new_status = 'no_show' THEN 'no_show' ELSE 'reservation_cancelled' END));
      END IF;
    END IF;
  END LOOP;

  -- Folio sem lançamentos é anulado. Com lançamentos (sinal, pré-pagamento,
  -- multa) fica aberto para o acerto — anular esconderia dinheiro.
  FOR v_folio IN SELECT id FROM folios WHERE reservation_id = p_reservation_id AND status = 'open' FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM folio_items WHERE folio_id = v_folio.id) THEN
      v_kept_open := true;
    ELSE
      UPDATE folios SET status = 'voided', updated_at = now() WHERE id = v_folio.id;
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
      VALUES ('folio.voided', 'finance-intel', v_res.property_id, p_actor, 'folio', v_folio.id,
              jsonb_build_object('reason', p_new_status));
    END IF;
  END LOOP;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES (CASE WHEN p_new_status = 'no_show' THEN 'reservation.no_show' ELSE 'reservation.cancelled' END,
          'operations', v_res.property_id, p_actor, 'reservation', p_reservation_id,
          jsonb_build_object('reason', nullif(trim(coalesce(p_reason, '')), ''), 'items', v_items));

  RETURN jsonb_build_object('ok', true, 'reservationId', p_reservation_id,
                            'roomReleased', v_released > 0, 'roomsReleased', v_released,
                            'itemsCancelled', v_items, 'folioKeptOpen', v_kept_open);
END;
$$;

CREATE OR REPLACE FUNCTION cancel_reservation(
  p_reservation_id text,
  p_reason         text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_status      text;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;
  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status IN ('cancelled', 'checked_out') THEN
    RAISE EXCEPTION 'Cannot cancel reservation in status %', v_status USING ERRCODE = '22023';
  END IF;
  IF v_status = 'checked_in' THEN
    RAISE EXCEPTION 'Check the guest out before cancelling' USING ERRCODE = '22023';
  END IF;

  RETURN _pms_cancel_core(p_reservation_id, 'cancelled', p_reason, auth.uid()::text);
END;
$$;

CREATE OR REPLACE FUNCTION mark_no_show(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_status      text;
  v_check_in    date;
BEGIN
  SELECT property_id, status, check_in_date INTO v_property_id, v_status, v_check_in
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;
  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status NOT IN ('confirmed', 'tentative') THEN
    RAISE EXCEPTION 'Cannot mark no-show on reservation in status %', v_status USING ERRCODE = '22023';
  END IF;
  IF v_check_in > pms_hotel_today(v_property_id) THEN
    RAISE EXCEPTION 'Cannot mark no-show before check-in date (%)', v_check_in USING ERRCODE = '22023';
  END IF;

  RETURN _pms_cancel_core(p_reservation_id, 'no_show', 'no_show', auth.uid()::text);
END;
$$;

-- waitlist_promote (054) — religada: verifica papel e que a reserva é da
-- mesma propriedade (antes aceitava qualquer id).
CREATE OR REPLACE FUNCTION waitlist_promote(
  p_waitlist_id    text,
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_wl   reservation_waitlist%ROWTYPE;
  v_role text;
BEGIN
  SELECT * INTO v_wl FROM reservation_waitlist WHERE id = p_waitlist_id FOR UPDATE;
  IF v_wl.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_wl.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_wl.status <> 'waiting' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_handled', 'status', v_wl.status);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM reservations WHERE id = p_reservation_id AND property_id = v_wl.property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;

  UPDATE reservation_waitlist
     SET status = 'promoted', promoted_to_reservation_id = p_reservation_id, updated_at = now()
   WHERE id = p_waitlist_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('waitlist.promoted', 'operations', v_wl.property_id, auth.uid()::text,
          'reservation_waitlist', p_waitlist_id, jsonb_build_object('reservationId', p_reservation_id));

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 6. Reservas vindas de canais (OTA via channel manager / CSV)
-- ═════════════════════════════════════════════════════════════════════

-- Núcleo único de import: cria, altera ou cancela a reserva de um booking
-- normalizado. Nunca recusa por falta de quarto (a OTA já vendeu): grava e
-- sinaliza overbooking (source_metadata.overbooked + evento).
--
-- p_booking:
--   { provider, cm_booking_id, revision_id, status ('new'|'modified'|'cancelled'),
--     channel | ota_name, ota_code | external_ref, check_in, check_out,
--     total, currency, notes, guest: { name, email, phone },
--     rooms: [{ room_type_id, rate_plan_id?, adults, children, total?,
--               nightly?: [{ date, price }] }] }
CREATE OR REPLACE FUNCTION _channel_apply_booking(
  p_property_id   text,
  p_booking       jsonb,
  p_actor         text,
  p_connection_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  b            jsonb := coalesce(p_booking, '{}'::jsonb);
  v_status_in  text := lower(coalesce(nullif(b->>'status', ''), 'new'));
  v_provider   text := coalesce(nullif(b->>'provider', ''), 'manual');
  v_ota_name   text := coalesce(nullif(b->>'ota_name', ''), nullif(b->>'channel', ''));
  v_channel    text;
  v_cm_id      text := nullif(b->>'cm_booking_id', '');
  v_rev        text := nullif(b->>'revision_id', '');
  v_ext        text;
  v_ci         date;
  v_co         date;
  v_nights     integer;
  v_total      numeric;
  v_rooms      jsonb := '[]'::jsonb;
  v_room       jsonb;
  v_r          jsonb;
  v_n          integer;
  v_i          integer;
  v_k          integer;
  v_rt         room_types%ROWTYPE;
  v_room_total numeric;
  v_nightly    jsonb;
  v_acc        numeric;
  v_price      numeric;
  v_hash       text;
  v_res        reservations%ROWTYPE;
  v_link_res   text;
  v_outcome    text;
  v_error      text;
  v_guest_id   text;
  v_gname      text;
  v_gemail     text;
  v_code       text;
  v_res_id     text;
  v_folio_id   text;
  v_first_item text;
  v_item_id_tmp text;
  v_item       record;
  v_items_old  text[];
  v_types      text[];
  v_plan       text;
  v_overbooked boolean := false;
  v_adults     integer;
  v_children   integer;
  v_cancel     jsonb;
  v_unassigned integer := 0;
  v_summary    jsonb;
BEGIN
  v_status_in := CASE
    WHEN v_status_in IN ('cancelled', 'canceled', 'cancel', 'cancellation') THEN 'cancelled'
    WHEN v_status_in IN ('modified', 'modify', 'modification', 'changed', 'updated') THEN 'modified'
    ELSE 'new' END;
  v_channel := _channel_normalize_ota(v_ota_name);
  v_ext := coalesce(nullif(b->>'external_ref', ''), nullif(b->>'ota_code', ''), v_cm_id);
  IF v_ext IS NULL THEN
    RAISE EXCEPTION 'external_ref_required' USING ERRCODE = '22023';
  END IF;

  -- Entregas simultâneas do mesmo booking (retry do webhook × cron) em fila.
  PERFORM pg_advisory_xact_lock(hashtextextended('mh_chan_booking:' || p_property_id || ':' || coalesce(v_cm_id, v_channel || ':' || v_ext), 0));

  v_summary := jsonb_strip_nulls(jsonb_build_object(
    'status', v_status_in, 'ota_name', v_ota_name, 'check_in', b->>'check_in', 'check_out', b->>'check_out',
    'total', b->'total', 'rooms', jsonb_array_length(coalesce(b->'rooms', '[]'::jsonb))));

  -- Mesma revisão já aplicada?
  IF v_rev IS NOT NULL AND p_connection_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM channel_inbound_log
     WHERE connection_id = p_connection_id AND revision_id = v_rev AND outcome NOT IN ('error', 'duplicate')
  ) THEN
    SELECT reservation_id INTO v_link_res FROM channel_inbound_log
     WHERE connection_id = p_connection_id AND revision_id = v_rev AND outcome NOT IN ('error', 'duplicate')
     ORDER BY id DESC LIMIT 1;
    INSERT INTO channel_inbound_log (property_id, connection_id, provider, cm_booking_id, revision_id, external_ref,
                                     channel, status_in, outcome, reservation_id, summary)
    VALUES (p_property_id, p_connection_id, v_provider, v_cm_id, v_rev, v_ext, v_channel, v_status_in,
            'duplicate', v_link_res, v_summary);
    RETURN jsonb_build_object('ok', true, 'outcome', 'duplicate', 'duplicate', true, 'reservationId', v_link_res);
  END IF;

  -- Reserva existente: vínculo do CM → (canal, external_ref) → cm_booking_id
  IF p_connection_id IS NOT NULL AND v_cm_id IS NOT NULL THEN
    SELECT reservation_id INTO v_link_res FROM channel_booking_links
     WHERE connection_id = p_connection_id AND cm_booking_id = v_cm_id;
  END IF;
  IF v_link_res IS NOT NULL THEN
    SELECT * INTO v_res FROM reservations WHERE id = v_link_res FOR UPDATE;
  END IF;
  IF v_res.id IS NULL THEN
    SELECT * INTO v_res FROM reservations
     WHERE property_id = p_property_id AND channel = v_channel AND external_ref = v_ext
     ORDER BY created_at LIMIT 1 FOR UPDATE;
  END IF;
  IF v_res.id IS NULL AND v_cm_id IS NOT NULL THEN
    SELECT * INTO v_res FROM reservations
     WHERE property_id = p_property_id AND source_metadata->>'cm_booking_id' = v_cm_id
     ORDER BY created_at LIMIT 1 FOR UPDATE;
  END IF;

  -- ── Cancelamento ────────────────────────────────────────────────────
  IF v_status_in = 'cancelled' THEN
    IF v_res.id IS NULL THEN
      v_outcome := 'ignored'; v_error := 'cancellation_for_unknown_booking';
    ELSIF v_res.status IN ('cancelled', 'no_show') THEN
      v_outcome := 'duplicate';
    ELSIF v_res.status IN ('tentative', 'confirmed') THEN
      SELECT array_agg(DISTINCT room_type_id) INTO v_types FROM reservation_items WHERE reservation_id = v_res.id;
      PERFORM pms_lock_inventory(p_property_id, v_types);
      v_cancel := _pms_cancel_core(v_res.id, 'cancelled',
                                   'Cancelada no canal ' || coalesce(v_ota_name, v_channel), p_actor);
      UPDATE reservations
         SET source_metadata = source_metadata || jsonb_strip_nulls(jsonb_build_object(
               'cancelled_by_channel', true, 'revision_id', v_rev, 'channel_status', 'cancelled'))
       WHERE id = v_res.id;
      v_outcome := 'cancelled';
    ELSE
      v_outcome := 'needs_review'; v_error := 'cancelled_after_check_in';
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('reservation.channel_review', 'operations', p_property_id, p_actor, 'system', 'reservation', v_res.id,
              jsonb_build_object('reason', v_error, 'status', v_res.status, 'channel', v_channel));
    END IF;
  ELSE
    -- ── Novo / modificado: normaliza datas e quartos ───────────────────
    BEGIN
      v_ci := (b->>'check_in')::date;
      v_co := (b->>'check_out')::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'invalid_dates' USING ERRCODE = '22023';
    END;
    IF v_ci IS NULL OR v_co IS NULL OR v_co <= v_ci THEN
      RAISE EXCEPTION 'check_out_date must be after check_in_date' USING ERRCODE = '22023';
    END IF;
    v_nights := v_co - v_ci;
    v_total := coalesce(nullif(b->>'total', '')::numeric, 0);

    v_r := CASE WHEN jsonb_typeof(b->'rooms') = 'array' AND jsonb_array_length(b->'rooms') > 0 THEN b->'rooms'
                ELSE jsonb_build_array(jsonb_build_object(
                  'room_type_id', b->>'room_type_id', 'adults', b->'adults', 'children', b->'children',
                  'total', b->'total')) END;
    v_n := jsonb_array_length(v_r);
    v_i := 0;
    FOR v_room IN SELECT value FROM jsonb_array_elements(v_r) LOOP
      v_i := v_i + 1;
      v_rt := NULL;
      SELECT * INTO v_rt FROM room_types WHERE id = v_room->>'room_type_id' AND property_id = p_property_id;
      IF v_rt.id IS NULL THEN
        RAISE EXCEPTION 'room_type_not_found: %', coalesce(v_room->>'room_type_id', '(vazio)') USING ERRCODE = '22023';
      END IF;
      v_room_total := coalesce(nullif(v_room->>'total', '')::numeric, round(v_total / v_n, 2));
      -- Diárias: as enviadas pelo canal ou o total rateado (última absorve o arredondamento)
      v_nightly := '[]'::jsonb; v_acc := 0;
      FOR v_k IN 0 .. v_nights - 1 LOOP
        SELECT (x->>'price')::numeric INTO v_price
          FROM jsonb_array_elements(coalesce(v_room->'nightly', '[]'::jsonb)) x
         WHERE (x->>'date')::date = v_ci + v_k LIMIT 1;
        IF v_price IS NULL THEN
          v_price := CASE WHEN v_k = v_nights - 1 THEN v_room_total - v_acc ELSE round(v_room_total / v_nights, 2) END;
        END IF;
        v_nightly := v_nightly || jsonb_build_array(jsonb_build_object(
          'date', to_char(v_ci + v_k, 'YYYY-MM-DD'), 'price', v_price, 'taxes', 0));
        v_acc := v_acc + v_price;
      END LOOP;
      v_rooms := v_rooms || jsonb_build_array(jsonb_build_object(
        'room_type_id', v_rt.id,
        'rate_plan_id', nullif(v_room->>'rate_plan_id', ''),
        'adults', greatest(1, least(coalesce(nullif(v_room->>'adults', '')::int, 1), 20)),
        'children', greatest(0, least(coalesce(nullif(v_room->>'children', '')::int, 0), 20)),
        'total', v_acc, 'nightly', v_nightly));
    END LOOP;
    IF v_total = 0 THEN
      SELECT coalesce(sum((x->>'total')::numeric), 0) INTO v_total FROM jsonb_array_elements(v_rooms) x;
    END IF;
    SELECT sum((x->>'adults')::int), sum((x->>'children')::int), array_agg(DISTINCT x->>'room_type_id')
      INTO v_adults, v_children, v_types
      FROM jsonb_array_elements(v_rooms) x;

    v_hash := md5(jsonb_build_object('ci', v_ci, 'co', v_co, 'total', v_total,
                   'rooms', (SELECT jsonb_agg(jsonb_build_object('t', x->>'room_type_id', 'a', x->>'adults',
                                                                 'c', x->>'children', 'v', x->>'total')
                                              ORDER BY ord)
                               FROM jsonb_array_elements(v_rooms) WITH ORDINALITY AS e(x, ord)))::text);

    IF v_res.id IS NOT NULL THEN
      -- Tipos antigos também entram na trava (a alteração libera inventário)
      SELECT array_agg(DISTINCT t) INTO v_types FROM (
        SELECT unnest(v_types) AS t UNION SELECT room_type_id FROM reservation_items WHERE reservation_id = v_res.id
      ) s;
    END IF;
    PERFORM pms_lock_inventory(p_property_id, v_types);

    -- Mesmo conteúdo já aplicado (inclui reentrega antiga depois de um
    -- cancelamento: não ressuscita a reserva).
    IF v_res.id IS NOT NULL AND v_res.source_metadata->>'channel_hash' = v_hash THEN
      v_outcome := 'duplicate';
    ELSIF v_res.id IS NOT NULL AND v_res.status NOT IN ('tentative', 'confirmed') THEN
      v_outcome := 'needs_review';
      v_error := CASE WHEN v_res.status IN ('cancelled', 'no_show') THEN 'reinstated_after_cancel' ELSE 'modified_after_check_in' END;
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('reservation.channel_review', 'operations', p_property_id, p_actor, 'system', 'reservation', v_res.id,
              jsonb_build_object('reason', v_error, 'status', v_res.status, 'channel', v_channel,
                                 'checkIn', v_ci, 'checkOut', v_co, 'total', v_total));
    ELSIF v_res.id IS NOT NULL THEN
      -- ── Modificação ──────────────────────────────────────────────────
      UPDATE reservations
         SET check_in_date = v_ci, check_out_date = v_co, nights = v_nights,
             adults = greatest(v_adults, 1), children = v_children,
             subtotal_amount = v_total, total_amount = v_total + tax_amount + extras_amount - discount_amount,
             source_metadata = source_metadata || jsonb_strip_nulls(jsonb_build_object(
               'channel_hash', v_hash, 'revision_id', v_rev, 'modified_by_channel_at', now(),
               'channel_status', 'modified')),
             updated_at = now()
       WHERE id = v_res.id;

      SELECT array_agg(id ORDER BY created_at) INTO v_items_old
        FROM reservation_items WHERE reservation_id = v_res.id AND status IN ('pending', 'assigned', 'in_house');
      v_i := 0;
      FOR v_room IN SELECT value FROM jsonb_array_elements(v_rooms) LOOP
        v_i := v_i + 1;
        IF v_items_old IS NOT NULL AND v_i <= array_length(v_items_old, 1) THEN
          SELECT id, room_id, room_type_id INTO v_item FROM reservation_items WHERE id = v_items_old[v_i];
          -- Quarto atribuído só continua se o tipo bate e segue livre nas novas datas
          IF v_item.room_id IS NOT NULL AND (
               v_item.room_type_id <> v_room->>'room_type_id'
               OR EXISTS (SELECT 1 FROM reservation_items x
                           WHERE x.room_id = v_item.room_id AND x.id <> v_item.id
                             AND x.status NOT IN ('cancelled', 'checked_out')
                             AND x.check_in_date < v_co AND x.check_out_date > v_ci)) THEN
            UPDATE reservation_items SET room_id = NULL, status = 'pending' WHERE id = v_item.id;
            PERFORM pms_release_room_if_free(v_item.room_id);
            v_unassigned := v_unassigned + 1;
          END IF;
          UPDATE reservation_items
             SET room_type_id = v_room->>'room_type_id',
                 rate_plan_id = coalesce(nullif(v_room->>'rate_plan_id', ''), rate_plan_id),
                 check_in_date = v_ci, check_out_date = v_co, nights = v_nights,
                 adults = (v_room->>'adults')::int, children = (v_room->>'children')::int,
                 rate_amount = (v_room->>'total')::numeric, total_amount = (v_room->>'total')::numeric,
                 nightly_breakdown = v_room->'nightly', updated_at = now()
           WHERE id = v_item.id;
        ELSE
          INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                         check_in_date, check_out_date, nights, adults, children,
                                         rate_amount, total_amount, nightly_breakdown, status)
          VALUES ('ri-' || replace(gen_random_uuid()::text, '-', ''), v_res.id, p_property_id,
                  v_room->>'room_type_id', NULL, nullif(v_room->>'rate_plan_id', ''),
                  v_ci, v_co, v_nights, (v_room->>'adults')::int, (v_room->>'children')::int,
                  (v_room->>'total')::numeric, (v_room->>'total')::numeric, v_room->'nightly', 'pending');
        END IF;
      END LOOP;
      -- Quartos que saíram da reserva
      IF v_items_old IS NOT NULL AND array_length(v_items_old, 1) > v_i THEN
        FOR v_k IN v_i + 1 .. array_length(v_items_old, 1) LOOP
          SELECT id, room_id INTO v_item FROM reservation_items WHERE id = v_items_old[v_k];
          UPDATE reservation_items SET status = 'cancelled', updated_at = now() WHERE id = v_item.id;
          IF v_item.room_id IS NOT NULL THEN PERFORM pms_release_room_if_free(v_item.room_id); END IF;
        END LOOP;
      END IF;

      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('reservation.modified', 'operations', p_property_id, p_actor, 'system', 'reservation', v_res.id,
              jsonb_build_object('via', 'channel', 'channel', v_channel, 'checkIn', v_ci, 'checkOut', v_co,
                                 'total', v_total, 'rooms', jsonb_array_length(v_rooms),
                                 'roomsUnassigned', v_unassigned));
      v_outcome := 'modified';
    ELSE
      -- ── Nova reserva ─────────────────────────────────────────────────
      v_gname  := coalesce(nullif(trim(coalesce(b->'guest'->>'name', b->>'guest_name', '')), ''), 'Hóspede ' || coalesce(v_ota_name, 'OTA'));
      v_gemail := nullif(lower(trim(coalesce(b->'guest'->>'email', b->>'guest_email', ''))), '');
      IF v_gemail IS NOT NULL THEN
        SELECT id INTO v_guest_id FROM hotel_guests
         WHERE property_id = p_property_id AND lower(email) = v_gemail
         ORDER BY created_at LIMIT 1;
      END IF;
      IF v_guest_id IS NULL THEN
        v_guest_id := 'hg-' || replace(gen_random_uuid()::text, '-', '');
        INSERT INTO hotel_guests (id, property_id, full_name, email, phone, guest_category)
        VALUES (v_guest_id, p_property_id, left(v_gname, 160), v_gemail,
                nullif(trim(coalesce(b->'guest'->>'phone', b->>'guest_phone', '')), ''), 'ota');
        INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
        VALUES ('guest.registered', 'operations', p_property_id, p_actor, 'system', 'hotel_guest', v_guest_id,
                jsonb_build_object('via', 'channel', 'channel', v_channel));
      END IF;

      SELECT id INTO v_plan FROM rate_plans WHERE property_id = p_property_id AND active
       ORDER BY display_order, created_at LIMIT 1;

      v_code := pms_next_confirmation_code(p_property_id);
      v_res_id := 'res-' || replace(gen_random_uuid()::text, '-', '');
      v_folio_id := 'fo-' || replace(gen_random_uuid()::text, '-', '');

      INSERT INTO reservations (id, property_id, confirmation_code, channel, external_ref, status,
                                primary_guest_id, check_in_date, check_out_date, nights, adults, children,
                                currency, subtotal_amount, total_amount, payment_status, special_requests,
                                confirmed_at, source_category, source_metadata)
      VALUES (v_res_id, p_property_id, v_code, v_channel, v_ext, 'confirmed',
              v_guest_id, v_ci, v_co, v_nights, greatest(v_adults, 1), v_children,
              upper(coalesce(nullif(b->>'currency', ''), 'BRL')), v_total, v_total, 'unpaid',
              left(nullif(trim(coalesce(b->>'notes', '')), ''), 2000),
              now(), CASE WHEN v_channel IN ('booking_com', 'expedia', 'airbnb', 'decolar', 'agoda') THEN 'ota' ELSE 'direct' END,
              jsonb_strip_nulls(jsonb_build_object(
                'imported', true, 'channel', v_channel, 'ota_name', v_ota_name,
                'channel_manager', CASE WHEN v_provider <> 'manual' THEN v_provider END,
                'cm_booking_id', v_cm_id, 'revision_id', v_rev, 'channel_hash', v_hash,
                'channel_status', v_status_in)));

      FOR v_room IN SELECT value FROM jsonb_array_elements(v_rooms) LOOP
        INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                       check_in_date, check_out_date, nights, adults, children,
                                       rate_amount, total_amount, nightly_breakdown, status)
        VALUES ('ri-' || replace(gen_random_uuid()::text, '-', ''), v_res_id, p_property_id,
                v_room->>'room_type_id', NULL, coalesce(nullif(v_room->>'rate_plan_id', ''), v_plan),
                v_ci, v_co, v_nights, (v_room->>'adults')::int, (v_room->>'children')::int,
                (v_room->>'total')::numeric, (v_room->>'total')::numeric, v_room->'nightly', 'pending')
        RETURNING id INTO v_item_id_tmp;
        v_first_item := coalesce(v_first_item, v_item_id_tmp);
      END LOOP;

      INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
      VALUES ('gs-' || replace(gen_random_uuid()::text, '-', ''), v_guest_id, v_first_item, p_property_id, true);

      INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id,
                          status, currency, total_charges, total_payments, balance, opened_at)
      VALUES (v_folio_id, p_property_id, v_res_id, v_first_item, v_guest_id, 'open',
              upper(coalesce(nullif(b->>'currency', ''), 'BRL')), 0, 0, 0, now());

      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES
        ('reservation.created', 'operations', p_property_id, p_actor, 'system', 'reservation', v_res_id,
         jsonb_build_object('channel', v_channel, 'externalRef', v_ext, 'confirmationCode', v_code,
                            'imported', true, 'channelManager', v_provider, 'rooms', jsonb_array_length(v_rooms),
                            'checkIn', v_ci, 'checkOut', v_co, 'total', v_total)),
        ('reservation.confirmed', 'operations', p_property_id, p_actor, 'system', 'reservation', v_res_id,
         jsonb_build_object('source', v_channel, 'imported', true)),
        ('folio.opened', 'operations', p_property_id, p_actor, 'system', 'folio', v_folio_id,
         jsonb_build_object('reservationId', v_res_id, 'primaryGuestId', v_guest_id));

      SELECT * INTO v_res FROM reservations WHERE id = v_res_id;
      v_outcome := 'created';
    END IF;

    -- Overbooking: a OTA já vendeu — registra e avisa, não recusa.
    IF v_outcome IN ('created', 'modified') THEN
      SELECT EXISTS (SELECT 1 FROM pms_inventory_grid(p_property_id, v_ci, v_co - 1) g
                      WHERE g.room_type_id = ANY (v_types) AND g.available < 0)
        INTO v_overbooked;
      UPDATE reservations
         SET source_metadata = source_metadata || jsonb_build_object('overbooked', v_overbooked)
       WHERE id = v_res.id;
      IF v_overbooked THEN
        INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
        VALUES ('reservation.overbooked', 'operations', p_property_id, p_actor, 'system', 'reservation', v_res.id,
                jsonb_build_object('channel', v_channel, 'externalRef', v_ext, 'checkIn', v_ci, 'checkOut', v_co));
      END IF;
    END IF;
  END IF;

  IF p_connection_id IS NOT NULL AND v_cm_id IS NOT NULL AND v_res.id IS NOT NULL THEN
    INSERT INTO channel_booking_links (property_id, connection_id, provider, cm_booking_id, ota_name, ota_code,
                                       reservation_id, last_status, last_revision_id, last_payload_hash)
    VALUES (p_property_id, p_connection_id, v_provider, v_cm_id, v_ota_name, v_ext,
            v_res.id, v_status_in, v_rev, v_hash)
    ON CONFLICT (connection_id, cm_booking_id) DO UPDATE SET
      reservation_id = EXCLUDED.reservation_id, last_status = EXCLUDED.last_status,
      last_revision_id = coalesce(EXCLUDED.last_revision_id, channel_booking_links.last_revision_id),
      last_payload_hash = coalesce(EXCLUDED.last_payload_hash, channel_booking_links.last_payload_hash),
      ota_code = coalesce(EXCLUDED.ota_code, channel_booking_links.ota_code),
      revision_count = channel_booking_links.revision_count + 1,
      last_received_at = now();
  END IF;

  INSERT INTO channel_inbound_log (property_id, connection_id, provider, cm_booking_id, revision_id, external_ref,
                                   channel, status_in, outcome, reservation_id, overbooked, payload_hash, summary, error)
  VALUES (p_property_id, p_connection_id, v_provider, v_cm_id,
          CASE WHEN v_outcome IN ('duplicate', 'ignored') THEN NULL ELSE v_rev END,
          v_ext, v_channel, v_status_in, v_outcome, v_res.id, v_overbooked, v_hash, v_summary, v_error);

  RETURN jsonb_build_object(
    'ok', v_outcome NOT IN ('error'),
    'outcome', v_outcome,
    'duplicate', v_outcome = 'duplicate',
    'reservationId', v_res.id,
    'confirmationCode', v_res.confirmation_code,
    'folioId', v_folio_id,
    'guestId', coalesce(v_guest_id, v_res.primary_guest_id),
    'itemId', v_first_item,
    'nights', v_nights,
    'overbooked', v_overbooked,
    'roomsUnassigned', v_unassigned,
    'error', v_error
  );
END;
$$;

-- CSV de canal importado pela equipe (/manager/channels/import). Mesma
-- assinatura de 039, agora com checagem de papel, canal normalizado e o
-- núcleo único (_channel_apply_booking).
CREATE OR REPLACE FUNCTION import_external_reservation(
  p_property_id        text,
  p_channel            text,
  p_external_ref       text,
  p_guest_name         text,
  p_guest_email        text,
  p_guest_phone        text,
  p_check_in_date      date,
  p_check_out_date     date,
  p_adults             integer,
  p_children           integer,
  p_total_amount       numeric,
  p_room_type_code     text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role     text := user_role_for(p_property_id);
  v_type     text;
  v_fallback boolean := false;
  v_r        jsonb;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_property_id IS NULL OR p_channel IS NULL OR p_external_ref IS NULL THEN
    RAISE EXCEPTION 'property_id, channel and external_ref are required' USING ERRCODE = '22023';
  END IF;
  IF p_check_out_date <= p_check_in_date THEN
    RAISE EXCEPTION 'check_out_date must be after check_in_date' USING ERRCODE = '22023';
  END IF;
  IF p_guest_name IS NULL OR trim(p_guest_name) = '' THEN
    RAISE EXCEPTION 'guest_name is required' USING ERRCODE = '22023';
  END IF;

  IF nullif(trim(coalesce(p_room_type_code, '')), '') IS NOT NULL THEN
    SELECT id INTO v_type FROM room_types
     WHERE property_id = p_property_id AND (upper(code) = upper(trim(p_room_type_code)) OR id = trim(p_room_type_code))
     LIMIT 1;
  END IF;
  IF v_type IS NULL THEN
    v_fallback := true;
    SELECT id INTO v_type FROM room_types WHERE property_id = p_property_id AND active
     ORDER BY display_order, created_at LIMIT 1;
  END IF;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'No room types found for property' USING ERRCODE = '22023';
  END IF;

  v_r := _channel_apply_booking(p_property_id, jsonb_build_object(
    'provider', 'csv', 'status', 'new', 'channel', p_channel, 'external_ref', trim(p_external_ref),
    'check_in', p_check_in_date, 'check_out', p_check_out_date, 'total', p_total_amount,
    'guest', jsonb_build_object('name', p_guest_name, 'email', p_guest_email, 'phone', p_guest_phone),
    'rooms', jsonb_build_array(jsonb_build_object(
      'room_type_id', v_type, 'adults', p_adults, 'children', p_children, 'total', p_total_amount))),
    auth.uid()::text, NULL);

  RETURN v_r || jsonb_build_object('roomTypeFallback', v_fallback, 'roomTypeId', v_type);
END;
$$;

-- Caminho de serviço do webhook / reconciliação: SÓ service_role executa.
-- Resolve os quartos pelo mapeamento da conexão e aplica o booking.
CREATE OR REPLACE FUNCTION channel_ingest_booking(p_connection_id text, p_booking jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_conn    channel_connections%ROWTYPE;
  b         jsonb := coalesce(p_booking, '{}'::jsonb);
  v_rooms   jsonb := '[]'::jsonb;
  v_room    jsonb;
  v_map     channel_mappings%ROWTYPE;
  v_type    text;
  v_r       jsonb;
  v_missing text[] := ARRAY[]::text[];
  v_start   timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v_conn FROM channel_connections WHERE id = p_connection_id;
  IF v_conn.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'connection_not_found');
  END IF;

  IF lower(coalesce(b->>'status', 'new')) NOT IN ('cancelled', 'canceled', 'cancel', 'cancellation') THEN
    FOR v_room IN SELECT value FROM jsonb_array_elements(coalesce(b->'rooms', '[]'::jsonb)) LOOP
      v_type := NULL; v_map := NULL;
      IF nullif(v_room->>'room_type_id', '') IS NOT NULL THEN
        SELECT id INTO v_type FROM room_types
         WHERE id = v_room->>'room_type_id' AND property_id = v_conn.property_id;
      END IF;
      IF v_type IS NULL AND nullif(v_room->>'external_room_type_id', '') IS NOT NULL THEN
        SELECT * INTO v_map FROM channel_mappings
         WHERE connection_id = v_conn.id AND external_room_type_id = v_room->>'external_room_type_id' AND active
         ORDER BY (external_rate_plan_id IS NOT DISTINCT FROM nullif(v_room->>'external_rate_plan_id', '')) DESC
         LIMIT 1;
        v_type := v_map.domus_room_type_id;
      END IF;
      IF v_type IS NULL THEN
        v_missing := v_missing || coalesce(v_room->>'external_room_type_id', v_room->>'room_type_id', '?');
      ELSE
        v_rooms := v_rooms || jsonb_build_array(v_room || jsonb_build_object(
          'room_type_id', v_type,
          'rate_plan_id', coalesce(nullif(v_room->>'rate_plan_id', ''), v_map.domus_rate_plan_id)));
      END IF;
    END LOOP;

    IF array_length(v_missing, 1) > 0 OR jsonb_array_length(v_rooms) = 0 THEN
      PERFORM channel_log_sync(v_conn.id, 'pull', 'booking_' || coalesce(b->>'status', 'new'), 'error',
        jsonb_build_object('cm_booking_id', b->>'cm_booking_id', 'external_rooms', to_jsonb(v_missing)),
        NULL, (extract(epoch FROM clock_timestamp() - v_start) * 1000)::int, 'no_mapping_for_room_type');
      INSERT INTO channel_inbound_log (property_id, connection_id, provider, cm_booking_id, revision_id, external_ref,
                                       channel, status_in, outcome, summary, error)
      VALUES (v_conn.property_id, v_conn.id, v_conn.vendor, nullif(b->>'cm_booking_id', ''), nullif(b->>'revision_id', ''),
              coalesce(nullif(b->>'ota_code', ''), nullif(b->>'cm_booking_id', '')),
              _channel_normalize_ota(coalesce(nullif(b->>'ota_name', ''), b->>'channel')),
              coalesce(b->>'status', 'new'), 'error',
              jsonb_build_object('external_rooms', to_jsonb(v_missing)), 'no_mapping_for_room_type');
      RETURN jsonb_build_object('ok', false, 'error', 'no_mapping', 'external_rooms', to_jsonb(v_missing));
    END IF;
    b := b || jsonb_build_object('rooms', v_rooms);
  END IF;

  v_r := _channel_apply_booking(v_conn.property_id, b || jsonb_build_object('provider', v_conn.vendor),
                                'channel:' || v_conn.vendor, v_conn.id);

  PERFORM channel_log_sync(v_conn.id, 'pull', 'booking_' || coalesce(v_r->>'outcome', 'new'),
    CASE WHEN coalesce((v_r->>'ok')::boolean, false) THEN 'ok' ELSE 'error' END,
    jsonb_strip_nulls(jsonb_build_object('cm_booking_id', b->>'cm_booking_id', 'revision_id', b->>'revision_id',
                                         'status', b->>'status', 'check_in', b->>'check_in', 'check_out', b->>'check_out')),
    jsonb_strip_nulls(jsonb_build_object('outcome', v_r->>'outcome', 'reservation_id', v_r->>'reservationId',
                                         'overbooked', v_r->'overbooked')),
    (extract(epoch FROM clock_timestamp() - v_start) * 1000)::int,
    v_r->>'error');

  RETURN v_r;
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 7. Fila de sincronização e ARI
-- ═════════════════════════════════════════════════════════════════════

-- Conexões de channel manager com adapter real.
CREATE OR REPLACE FUNCTION _channel_is_manager(p_vendor text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT p_vendor IN ('myallocator', 'channex') $$;

-- Enfileira push de ARI para os channel managers conectados da propriedade
-- (deduplica: estende a janela de um pedido já na fila). Devolve quantos
-- pedidos ficaram na fila (0 = nenhum channel manager configurado).
CREATE OR REPLACE FUNCTION _channel_enqueue(
  p_property_id   text,
  p_source        text,
  p_from          date DEFAULT NULL,
  p_to            date DEFAULT NULL,
  p_connection_id text DEFAULT NULL,
  p_requested_by  text DEFAULT NULL,
  p_stop_id       text DEFAULT NULL,
  p_kind          text DEFAULT 'ari'
) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_conn record;
  v_n    integer := 0;
  v_id   bigint;
BEGIN
  FOR v_conn IN
    SELECT id FROM channel_connections
     WHERE property_id = p_property_id AND _channel_is_manager(vendor) AND status = 'connected'
       AND (p_connection_id IS NULL OR id = p_connection_id)
  LOOP
    v_id := NULL;
    IF p_stop_id IS NULL THEN
      SELECT id INTO v_id FROM channel_sync_requests
       WHERE connection_id = v_conn.id AND status = 'queued' AND kind = p_kind AND sales_stop_id IS NULL
       ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
    END IF;
    IF v_id IS NOT NULL THEN
      UPDATE channel_sync_requests
         SET date_from = CASE WHEN date_from IS NULL OR p_from IS NULL THEN NULL ELSE least(date_from, p_from) END,
             date_to   = CASE WHEN date_to IS NULL OR p_to IS NULL THEN NULL ELSE greatest(date_to, p_to) END
       WHERE id = v_id;
    ELSE
      INSERT INTO channel_sync_requests (property_id, connection_id, kind, date_from, date_to, source,
                                         sales_stop_id, requested_by)
      VALUES (p_property_id, v_conn.id, p_kind, p_from, p_to, p_source, p_stop_id, p_requested_by);
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

-- Mudanças de inventário (reservas, bloqueios, tarifas) enfileiram ARI.
-- Gatilho por comando (não por linha); sai cedo se não há channel manager.
CREATE OR REPLACE FUNCTION _channel_enqueue_on_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rec    record;
  v_source text := CASE TG_TABLE_NAME WHEN 'rates' THEN 'rates' WHEN 'room_blocks' THEN 'inventory' ELSE 'reservation' END;
  v_cols   text := CASE TG_TABLE_NAME
                     WHEN 'reservation_items' THEN 'property_id, check_in_date, check_out_date'
                     WHEN 'room_blocks' THEN 'property_id, start_date, end_date'
                     ELSE 'property_id, date, date' END;
  v_src    text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_connections WHERE _channel_is_manager(vendor) AND status = 'connected') THEN
    RETURN NULL;
  END IF;

  -- Tabelas de transição só existem conforme a operação: SQL dinâmico.
  v_src := CASE TG_OP
    WHEN 'INSERT' THEN format('SELECT %s FROM new_rows', v_cols)
    WHEN 'DELETE' THEN format('SELECT %s FROM old_rows', v_cols)
    ELSE format('SELECT %1$s FROM new_rows UNION ALL SELECT %1$s FROM old_rows', v_cols)
  END;

  FOR v_rec IN EXECUTE format(
    'SELECT p, min(f) AS f, max(t) AS t FROM (%s) s(p, f, t) GROUP BY p', v_src)
  LOOP
    PERFORM _channel_enqueue(v_rec.p, v_source, v_rec.f, v_rec.t);
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_channel_ari_res_items_ins ON reservation_items;
DROP TRIGGER IF EXISTS trg_channel_ari_res_items_upd ON reservation_items;
DROP TRIGGER IF EXISTS trg_channel_ari_res_items_del ON reservation_items;
CREATE TRIGGER trg_channel_ari_res_items_ins AFTER INSERT ON reservation_items
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();
CREATE TRIGGER trg_channel_ari_res_items_upd AFTER UPDATE ON reservation_items
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();
CREATE TRIGGER trg_channel_ari_res_items_del AFTER DELETE ON reservation_items
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();

DROP TRIGGER IF EXISTS trg_channel_ari_blocks_ins ON room_blocks;
DROP TRIGGER IF EXISTS trg_channel_ari_blocks_upd ON room_blocks;
DROP TRIGGER IF EXISTS trg_channel_ari_blocks_del ON room_blocks;
CREATE TRIGGER trg_channel_ari_blocks_ins AFTER INSERT ON room_blocks
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();
CREATE TRIGGER trg_channel_ari_blocks_upd AFTER UPDATE ON room_blocks
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();
CREATE TRIGGER trg_channel_ari_blocks_del AFTER DELETE ON room_blocks
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();

DROP TRIGGER IF EXISTS trg_channel_ari_rates_ins ON rates;
DROP TRIGGER IF EXISTS trg_channel_ari_rates_upd ON rates;
DROP TRIGGER IF EXISTS trg_channel_ari_rates_del ON rates;
CREATE TRIGGER trg_channel_ari_rates_ins AFTER INSERT ON rates
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();
CREATE TRIGGER trg_channel_ari_rates_upd AFTER UPDATE ON rates
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();
CREATE TRIGGER trg_channel_ari_rates_del AFTER DELETE ON rates
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION _channel_enqueue_on_change();

-- ARI de uma conexão, por mapeamento × noite (service role). Disponibilidade
-- da grade (com reservas sem quarto, OOO, holds); preço e restrições do
-- plano mapeado (ou do plano padrão); kill switch → stop_sell.
CREATE OR REPLACE FUNCTION channel_ari_snapshot(p_connection_id text, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_conn  channel_connections%ROWTYPE;
  v_today date;
  v_from  date;
  v_to    date;
  v_plan  text;
  v_rows  jsonb;
  v_maps  integer;
BEGIN
  SELECT * INTO v_conn FROM channel_connections WHERE id = p_connection_id;
  IF v_conn.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'connection_not_found');
  END IF;
  v_today := pms_hotel_today(v_conn.property_id);
  v_from := greatest(coalesce(p_from, v_today), v_today);
  v_to := least(coalesce(p_to, v_from + 365), v_from + 500);
  IF v_to < v_from THEN v_to := v_from; END IF;

  SELECT id INTO v_plan FROM rate_plans WHERE property_id = v_conn.property_id AND active
   ORDER BY display_order, created_at LIMIT 1;
  SELECT count(*)::int INTO v_maps FROM channel_mappings WHERE connection_id = v_conn.id AND active;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'mapping_id', m.id,
           'domus_room_type_id', m.domus_room_type_id,
           'external_room_type_id', m.external_room_type_id,
           'external_rate_plan_id', m.external_rate_plan_id,
           'date', g.d,
           'availability', greatest(g.available, 0),
           'rate', coalesce(ra.price, rt.default_price),
           'stop_sell', g.kill_switch OR coalesce(ra.stop_sell, false) OR NOT coalesce(rp.active, true)
                        OR coalesce(ra.price, rt.default_price) IS NULL,
           'closed_to_arrival', coalesce(ra.closed_to_arrival, false) OR coalesce(rp.closed_to_arrival, false),
           'closed_to_departure', coalesce(ra.closed_to_departure, false) OR coalesce(rp.closed_to_departure, false),
           'min_stay', greatest(coalesce(ra.min_los_override, rp.min_los, 1), 1),
           'max_stay', coalesce(ra.max_los_override, rp.max_los),
           'kill_switch', g.kill_switch
         ) ORDER BY m.external_room_type_id, g.d), '[]'::jsonb)
    INTO v_rows
    FROM channel_mappings m
    JOIN room_types rt ON rt.id = m.domus_room_type_id
    JOIN pms_inventory_grid(v_conn.property_id, v_from, v_to) g ON g.room_type_id = m.domus_room_type_id
    LEFT JOIN rate_plans rp ON rp.id = coalesce(m.domus_rate_plan_id, v_plan)
    LEFT JOIN rates ra ON ra.rate_plan_id = rp.id AND ra.room_type_id = m.domus_room_type_id AND ra.date = g.d
   WHERE m.connection_id = v_conn.id AND m.active;

  RETURN jsonb_build_object('ok', true, 'connection_id', v_conn.id, 'property_id', v_conn.property_id,
                            'vendor', v_conn.vendor, 'from', v_from, 'to', v_to, 'today', v_today,
                            'mappings', v_maps, 'rows', v_rows);
END;
$$;

-- Fila: pega pedidos (service role). Reabre pedidos travados há 15 min.
CREATE OR REPLACE FUNCTION channel_queue_claim(p_limit integer DEFAULT 20, p_property_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  UPDATE channel_sync_requests SET status = 'queued'
   WHERE status = 'processing' AND started_at < now() - interval '15 minutes' AND attempts < 5;
  UPDATE channel_sync_requests SET status = 'error', processed_at = now(), last_error = coalesce(last_error, 'max_attempts')
   WHERE status = 'processing' AND started_at < now() - interval '15 minutes' AND attempts >= 5;

  WITH c AS (
    SELECT q.id FROM channel_sync_requests q
     WHERE q.status = 'queued' AND (p_property_id IS NULL OR q.property_id = p_property_id)
     ORDER BY (q.source = 'kill_switch') DESC, q.created_at
     LIMIT greatest(1, least(coalesce(p_limit, 20), 200))
     FOR UPDATE SKIP LOCKED
  ), u AS (
    UPDATE channel_sync_requests q
       SET status = 'processing', attempts = q.attempts + 1, started_at = now()
      FROM c WHERE q.id = c.id
    RETURNING q.*
  )
  SELECT coalesce(jsonb_agg(to_jsonb(u) ORDER BY u.created_at), '[]'::jsonb) INTO v_rows FROM u;
  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION channel_queue_finish(
  p_request_id bigint, p_status text, p_error text DEFAULT NULL, p_result jsonb DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_stop text;
BEGIN
  IF p_status NOT IN ('done', 'error', 'skipped', 'queued') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  UPDATE channel_sync_requests
     SET status = p_status, last_error = p_error, result = p_result,
         processed_at = CASE WHEN p_status = 'queued' THEN NULL ELSE now() END
   WHERE id = p_request_id
  RETURNING sales_stop_id INTO v_stop;

  IF v_stop IS NOT NULL AND p_status IN ('done', 'error') THEN
    UPDATE sales_stops
       SET push_status = CASE WHEN p_status = 'done' THEN 'pushed' ELSE 'error' END,
           pushed_at = CASE WHEN p_status = 'done' THEN now() ELSE pushed_at END,
           push_error = p_error, updated_at = now()
     WHERE id = v_stop;
  END IF;
END;
$$;

-- Botão "Sincronizar" (substitui o sync falso de 078/080): enfileira push
-- real no channel manager ou responde "não configurado". O processamento
-- imediato é feito pela rota /api/channels/sync (ou pelo cron).
CREATE OR REPLACE FUNCTION channel_sync_now(
  p_connection_id text,
  p_kind          text DEFAULT 'rates_avail'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_conn    channel_connections%ROWTYPE;
  v_role    text;
  v_manager channel_connections%ROWTYPE;
  v_kind    text := CASE WHEN p_kind LIKE 'reservations%' THEN 'reconcile' ELSE 'ari' END;
  v_n       integer;
BEGIN
  SELECT * INTO v_conn FROM channel_connections WHERE id = p_connection_id;
  IF v_conn.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_conn.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF _channel_is_manager(v_conn.vendor) THEN
    v_manager := v_conn;
  ELSE
    SELECT * INTO v_manager FROM channel_connections
     WHERE property_id = v_conn.property_id AND _channel_is_manager(vendor)
     ORDER BY (status = 'connected') DESC, updated_at DESC LIMIT 1;
  END IF;

  IF v_manager.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_configured',
      'message', 'Sem channel manager configurado. Conecte o Channex ou o MyAllocator para sincronizar com as OTAs.');
  END IF;
  IF v_manager.status <> 'connected' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_connected', 'status', v_manager.status,
      'message', format('O channel manager (%s) está %s. Configure as credenciais antes de sincronizar.',
                        v_manager.vendor, v_manager.status));
  END IF;

  v_n := _channel_enqueue(v_conn.property_id, 'manual', NULL, NULL, v_manager.id, auth.uid()::text, NULL,
                          CASE WHEN p_kind = 'full' THEN 'ari' ELSE v_kind END);
  IF p_kind = 'full' THEN
    PERFORM _channel_enqueue(v_conn.property_id, 'manual', NULL, NULL, v_manager.id, auth.uid()::text, NULL, 'reconcile');
  END IF;

  RETURN jsonb_build_object('ok', true, 'queued', v_n > 0, 'manager_connection_id', v_manager.id,
                            'manager_vendor', v_manager.vendor, 'kind', v_kind);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 8. Conexões e mapeamentos (leitura honesta para a UI)
-- ═════════════════════════════════════════════════════════════════════

-- channel_list (078) + modo de sincronização real:
--   adapter        conexão de channel manager (MyAllocator / Channex)
--   via_manager    OTA distribuída pelo channel manager conectado
--   not_configured OTA sem channel manager conectado — nada é enviado
CREATE OR REPLACE FUNCTION channel_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_manager channel_connections%ROWTYPE;
  v_result  jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT * INTO v_manager FROM channel_connections
   WHERE property_id = p_property_id AND _channel_is_manager(vendor)
   ORDER BY (status = 'connected') DESC, updated_at DESC LIMIT 1;

  SELECT jsonb_agg(jsonb_build_object(
    'id', cc.id,
    'vendor', cc.vendor,
    'display_name', cc.display_name,
    'status', cc.status,
    'last_sync_at', cc.last_sync_at,
    'last_error', cc.last_error,
    'last_error_at', cc.last_error_at,
    'created_at', cc.created_at,
    'is_manager', _channel_is_manager(cc.vendor),
    'sync_mode', CASE
      WHEN _channel_is_manager(cc.vendor) THEN 'adapter'
      WHEN v_manager.id IS NOT NULL AND v_manager.status = 'connected' THEN 'via_manager'
      ELSE 'not_configured' END,
    'manager_connection_id', CASE WHEN _channel_is_manager(cc.vendor) THEN cc.id ELSE v_manager.id END,
    'manager_vendor', CASE WHEN _channel_is_manager(cc.vendor) THEN cc.vendor ELSE v_manager.vendor END,
    'manager_status', CASE WHEN _channel_is_manager(cc.vendor) THEN cc.status ELSE v_manager.status END,
    'mappings_count', (SELECT count(*) FROM channel_mappings cm WHERE cm.connection_id = cc.id AND cm.active),
    'syncs_24h', (SELECT count(*) FROM channel_sync_log csl
                   WHERE csl.connection_id = cc.id AND csl.created_at >= now() - interval '24 hours'),
    'errors_24h', (SELECT count(*) FROM channel_sync_log csl
                    WHERE csl.connection_id = cc.id AND csl.status IN ('error', 'partial')
                      AND csl.created_at >= now() - interval '24 hours'),
    'queued', (SELECT count(*) FROM channel_sync_requests q
                WHERE q.connection_id = cc.id AND q.status IN ('queued', 'processing'))
  ) ORDER BY _channel_is_manager(cc.vendor) DESC, cc.vendor, cc.created_at DESC)
  INTO v_result
  FROM channel_connections cc
  WHERE cc.property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'channels', coalesce(v_result, '[]'::jsonb),
    'manager', CASE WHEN v_manager.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_manager.id, 'vendor', v_manager.vendor, 'status', v_manager.status,
      'last_sync_at', v_manager.last_sync_at, 'last_error', v_manager.last_error) END
  );
END;
$$;

-- channel_detail (078) + plano mapeado, ota_property_id (não secreto),
-- entregas recebidas e fila.
CREATE OR REPLACE FUNCTION channel_detail(p_connection_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_conn     jsonb;
  v_maps     jsonb;
  v_logs     jsonb;
  v_inbound  jsonb;
  v_queue    jsonb;
BEGIN
  SELECT property_id INTO v_property FROM channel_connections WHERE id = p_connection_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT (to_jsonb(cc.*) - 'credentials')
         || jsonb_build_object('ota_property_id', cc.credentials->>'ota_property_id',
                               'is_manager', _channel_is_manager(cc.vendor))
    INTO v_conn
    FROM channel_connections cc WHERE cc.id = p_connection_id;

  SELECT jsonb_agg(jsonb_build_object(
    'id', cm.id,
    'domus_room_type_id', cm.domus_room_type_id,
    'domus_room_type_name', rt.name,
    'domus_rate_plan_id', cm.domus_rate_plan_id,
    'domus_rate_plan_name', rp.name,
    'external_room_type_id', cm.external_room_type_id,
    'external_room_type_name', cm.external_room_type_name,
    'external_rate_plan_id', cm.external_rate_plan_id,
    'external_rate_plan_name', cm.external_rate_plan_name,
    'active', cm.active
  ) ORDER BY rt.display_order, rt.name)
  INTO v_maps
  FROM channel_mappings cm
  LEFT JOIN room_types rt ON rt.id = cm.domus_room_type_id
  LEFT JOIN rate_plans rp ON rp.id = cm.domus_rate_plan_id
  WHERE cm.connection_id = p_connection_id;

  SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'direction', direction, 'kind', kind, 'status', status,
    'duration_ms', duration_ms, 'error_message', error_message,
    'request_summary', request_summary, 'response_summary', response_summary, 'created_at', created_at
  ) ORDER BY created_at DESC)
  INTO v_logs
  FROM (SELECT * FROM channel_sync_log WHERE connection_id = p_connection_id ORDER BY created_at DESC LIMIT 30) recent;

  SELECT jsonb_agg(jsonb_build_object(
    'id', l.id, 'status_in', l.status_in, 'outcome', l.outcome, 'channel', l.channel,
    'external_ref', l.external_ref, 'reservation_id', l.reservation_id,
    'confirmation_code', r.confirmation_code, 'overbooked', l.overbooked,
    'summary', l.summary, 'error', l.error, 'created_at', l.created_at
  ) ORDER BY l.created_at DESC)
  INTO v_inbound
  FROM (SELECT * FROM channel_inbound_log WHERE connection_id = p_connection_id ORDER BY created_at DESC LIMIT 20) l
  LEFT JOIN reservations r ON r.id = l.reservation_id;

  SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'kind', kind, 'source', source, 'status', status, 'date_from', date_from, 'date_to', date_to,
    'attempts', attempts, 'last_error', last_error, 'created_at', created_at, 'processed_at', processed_at
  ) ORDER BY created_at DESC)
  INTO v_queue
  FROM (SELECT * FROM channel_sync_requests WHERE connection_id = p_connection_id ORDER BY created_at DESC LIMIT 10) q;

  RETURN jsonb_build_object(
    'ok', true,
    'connection', v_conn,
    'mappings', coalesce(v_maps, '[]'::jsonb),
    'sync_history', coalesce(v_logs, '[]'::jsonb),
    'inbound', coalesce(v_inbound, '[]'::jsonb),
    'queue', coalesce(v_queue, '[]'::jsonb)
  );
END;
$$;

-- channel_create (078): aceita Channex e não nasce "conectado" sem
-- credencial. Channel manager nasce pending; OTA só nasce connected se a
-- propriedade já tem channel manager conectado.
CREATE OR REPLACE FUNCTION channel_create(
  p_property_id   text,
  p_vendor        text,
  p_display_name  text,
  p_credentials   jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id     text := 'conn_' || replace(gen_random_uuid()::text, '-', '');
  v_role   text := user_role_for(p_property_id);
  v_status text;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_vendor NOT IN ('booking_com', 'airbnb', 'expedia', 'decolar', 'myallocator', 'channex', 'siteminder', 'hotelbeds') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_vendor');
  END IF;
  IF p_display_name IS NULL OR length(trim(p_display_name)) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'display_name_required');
  END IF;
  IF EXISTS (SELECT 1 FROM channel_connections WHERE property_id = p_property_id AND vendor = p_vendor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_exists');
  END IF;

  v_status := CASE
    WHEN _channel_is_manager(p_vendor) OR p_vendor = 'siteminder' THEN 'pending'
    WHEN EXISTS (SELECT 1 FROM channel_connections
                  WHERE property_id = p_property_id AND _channel_is_manager(vendor) AND status = 'connected') THEN 'connected'
    ELSE 'pending' END;

  -- Credenciais secretas não passam por aqui (Integrações / rota de conexão).
  INSERT INTO channel_connections (id, property_id, vendor, display_name, credentials, status, last_error, created_at, updated_at)
  VALUES (v_id, p_property_id, p_vendor, trim(p_display_name),
          jsonb_strip_nulls(jsonb_build_object('ota_property_id', nullif(p_credentials->>'ota_property_id', ''))),
          v_status,
          CASE WHEN v_status = 'pending' AND _channel_is_manager(p_vendor) THEN 'Aguardando credenciais e mapeamento de quartos'
               WHEN v_status = 'pending' THEN 'Sem channel manager conectado: este canal ainda não sincroniza' END,
          now(), now());

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'channel.connected', 'platform', auth.uid()::text, v_role, 'channel_connection', v_id,
          jsonb_build_object('vendor', p_vendor, 'display_name', trim(p_display_name), 'status', v_status));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', v_status);
END;
$$;

-- Mapeamento tipo de quarto do Mobius ↔ quarto/plano no channel manager.
CREATE OR REPLACE FUNCTION channel_mapping_upsert(
  p_connection_id           text,
  p_domus_room_type_id      text,
  p_external_room_type_id   text,
  p_external_room_type_name text DEFAULT NULL,
  p_external_rate_plan_id   text DEFAULT NULL,
  p_external_rate_plan_name text DEFAULT NULL,
  p_domus_rate_plan_id      text DEFAULT NULL,
  p_active                  boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_conn channel_connections%ROWTYPE;
  v_role text;
  v_id   text;
BEGIN
  SELECT * INTO v_conn FROM channel_connections WHERE id = p_connection_id;
  IF v_conn.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_conn.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM room_types WHERE id = p_domus_room_type_id AND property_id = v_conn.property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_type_not_found');
  END IF;
  IF p_domus_rate_plan_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM rate_plans WHERE id = p_domus_rate_plan_id AND property_id = v_conn.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_plan_not_found');
  END IF;
  IF nullif(trim(coalesce(p_external_room_type_id, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'external_room_type_required');
  END IF;

  INSERT INTO channel_mappings (connection_id, domus_room_type_id, external_room_type_id, external_room_type_name,
                                external_rate_plan_id, external_rate_plan_name, domus_rate_plan_id, active)
  VALUES (p_connection_id, p_domus_room_type_id, trim(p_external_room_type_id), nullif(trim(coalesce(p_external_room_type_name, '')), ''),
          nullif(trim(coalesce(p_external_rate_plan_id, '')), ''), nullif(trim(coalesce(p_external_rate_plan_name, '')), ''),
          p_domus_rate_plan_id, coalesce(p_active, true))
  ON CONFLICT (connection_id, domus_room_type_id) DO UPDATE SET
    external_room_type_id = EXCLUDED.external_room_type_id,
    external_room_type_name = EXCLUDED.external_room_type_name,
    external_rate_plan_id = EXCLUDED.external_rate_plan_id,
    external_rate_plan_name = EXCLUDED.external_rate_plan_name,
    domus_rate_plan_id = EXCLUDED.domus_rate_plan_id,
    active = EXCLUDED.active
  RETURNING id INTO v_id;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (v_conn.property_id, 'channel.mapping_saved', 'platform', auth.uid()::text, v_role, 'channel_mapping', v_id,
          jsonb_build_object('connectionId', p_connection_id, 'roomTypeId', p_domus_room_type_id,
                             'externalRoomTypeId', trim(p_external_room_type_id), 'ratePlanId', p_domus_rate_plan_id));

  PERFORM _channel_enqueue(v_conn.property_id, 'connect', NULL, NULL, v_conn.id, auth.uid()::text);
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION channel_mapping_delete(p_mapping_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_map  channel_mappings%ROWTYPE;
  v_prop text;
  v_role text;
BEGIN
  SELECT * INTO v_map FROM channel_mappings WHERE id = p_mapping_id;
  IF v_map.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  SELECT property_id INTO v_prop FROM channel_connections WHERE id = v_map.connection_id;
  v_role := user_role_for(v_prop);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  DELETE FROM channel_mappings WHERE id = p_mapping_id;
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (v_prop, 'channel.mapping_removed', 'platform', auth.uid()::text, v_role, 'channel_mapping', p_mapping_id,
          jsonb_build_object('connectionId', v_map.connection_id, 'roomTypeId', v_map.domus_room_type_id));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 9. Kill switch
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION sales_stop_create(
  p_property_id   text,
  p_date_from     date,
  p_date_to       date,
  p_reason        text,
  p_room_type_ids text[] DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role  text := user_role_for(p_property_id);
  v_today date := pms_hotel_today(p_property_id);
  v_id    text;
  v_n     integer;
  v_types text[];
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_date_from IS NULL OR p_date_to IS NULL OR p_date_to < p_date_from THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_dates', 'message', 'A data final deve ser igual ou posterior à inicial.');
  END IF;
  IF p_date_to < v_today THEN
    RETURN jsonb_build_object('ok', false, 'error', 'past_window', 'message', 'A janela já passou.');
  END IF;
  IF p_date_to - greatest(p_date_from, v_today) > 548 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'window_too_long', 'message', 'Janela máxima de 18 meses.');
  END IF;
  IF nullif(trim(coalesce(p_reason, '')), '') IS NULL OR length(trim(p_reason)) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required', 'message', 'Informe o motivo do fechamento.');
  END IF;

  IF p_room_type_ids IS NOT NULL AND cardinality(p_room_type_ids) > 0 THEN
    SELECT array_agg(id) INTO v_types FROM room_types
     WHERE property_id = p_property_id AND id = ANY (p_room_type_ids);
    IF v_types IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'room_type_not_found', 'message', 'Tipo de quarto não encontrado.');
    END IF;
  END IF;

  INSERT INTO sales_stops (property_id, date_from, date_to, room_type_ids, reason, created_by)
  VALUES (p_property_id, greatest(p_date_from, v_today), p_date_to, v_types, trim(p_reason), auth.uid()::text)
  RETURNING id INTO v_id;

  v_n := _channel_enqueue(p_property_id, 'kill_switch', greatest(p_date_from, v_today), p_date_to,
                          NULL, auth.uid()::text, v_id);
  UPDATE sales_stops SET push_status = CASE WHEN v_n > 0 THEN 'pending' ELSE 'not_configured' END WHERE id = v_id;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'channel.sales_stopped', 'operations', auth.uid()::text, v_role, 'sales_stop', v_id,
          jsonb_build_object('dateFrom', greatest(p_date_from, v_today), 'dateTo', p_date_to,
                             'roomTypeIds', to_jsonb(v_types), 'reason', trim(p_reason), 'queued', v_n));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'queued', v_n,
                            'push_status', CASE WHEN v_n > 0 THEN 'pending' ELSE 'not_configured' END);
END;
$$;

CREATE OR REPLACE FUNCTION sales_stop_release(p_stop_id text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_stop sales_stops%ROWTYPE;
  v_role text;
  v_n    integer;
BEGIN
  SELECT * INTO v_stop FROM sales_stops WHERE id = p_stop_id FOR UPDATE;
  IF v_stop.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_stop.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_stop.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_released');
  END IF;

  UPDATE sales_stops
     SET status = 'released', released_at = now(), released_by = auth.uid()::text,
         release_reason = nullif(trim(coalesce(p_reason, '')), ''), updated_at = now()
   WHERE id = p_stop_id;

  v_n := _channel_enqueue(v_stop.property_id, 'kill_switch',
                          greatest(v_stop.date_from, pms_hotel_today(v_stop.property_id)), v_stop.date_to,
                          NULL, auth.uid()::text, p_stop_id);
  UPDATE sales_stops SET push_status = CASE WHEN v_n > 0 THEN 'pending' ELSE 'not_configured' END, push_error = NULL
   WHERE id = p_stop_id;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (v_stop.property_id, 'channel.sales_resumed', 'operations', auth.uid()::text, v_role, 'sales_stop', p_stop_id,
          jsonb_build_object('dateFrom', v_stop.date_from, 'dateTo', v_stop.date_to,
                             'reason', nullif(trim(coalesce(p_reason, '')), ''), 'queued', v_n));

  RETURN jsonb_build_object('ok', true, 'queued', v_n);
END;
$$;

CREATE OR REPLACE FUNCTION sales_stop_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_active  jsonb;
  v_history jsonb;
  v_today   date := pms_hotel_today(p_property_id);
BEGIN
  IF user_role_for(p_property_id) IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(x ORDER BY x->>'date_from'), '[]'::jsonb) INTO v_active FROM (
    SELECT jsonb_build_object(
             'id', s.id, 'date_from', s.date_from, 'date_to', s.date_to, 'reason', s.reason,
             'room_type_ids', to_jsonb(s.room_type_ids),
             'room_type_names', (SELECT jsonb_agg(rt.name ORDER BY rt.display_order) FROM room_types rt
                                  WHERE rt.id = ANY (s.room_type_ids)),
             'push_status', s.push_status, 'pushed_at', s.pushed_at, 'push_error', s.push_error,
             'created_at', s.created_at,
             'created_by_name', (SELECT p.name FROM profiles p WHERE p.auth_user_id::text = s.created_by LIMIT 1),
             'in_effect', s.date_from <= v_today) AS x
      FROM sales_stops s
     WHERE s.property_id = p_property_id AND s.status = 'active' AND s.date_to >= v_today
  ) a;

  SELECT coalesce(jsonb_agg(x ORDER BY x->>'created_at' DESC), '[]'::jsonb) INTO v_history FROM (
    SELECT jsonb_build_object(
             'id', s.id, 'date_from', s.date_from, 'date_to', s.date_to, 'reason', s.reason,
             'status', CASE WHEN s.status = 'active' THEN 'expired' ELSE s.status END,
             'room_type_names', (SELECT jsonb_agg(rt.name ORDER BY rt.display_order) FROM room_types rt
                                  WHERE rt.id = ANY (s.room_type_ids)),
             'release_reason', s.release_reason, 'released_at', s.released_at,
             'push_status', s.push_status, 'created_at', s.created_at) AS x
      FROM sales_stops s
     WHERE s.property_id = p_property_id AND (s.status = 'released' OR s.date_to < v_today)
     ORDER BY s.created_at DESC LIMIT 20
  ) h;

  RETURN jsonb_build_object('ok', true, 'today', v_today, 'active', v_active, 'history', v_history,
    'managers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'vendor', c.vendor, 'status', c.status,
                                                               'last_sync_at', c.last_sync_at))
                            FROM channel_connections c
                           WHERE c.property_id = p_property_id AND _channel_is_manager(c.vendor)), '[]'::jsonb));
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 10. Privilégios
-- ═════════════════════════════════════════════════════════════════════

-- Internas: só por dentro das RPCs (SECURITY DEFINER) e do service role.
REVOKE ALL ON FUNCTION pms_hotel_today(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pms_next_confirmation_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pms_lock_inventory(text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pms_inventory_grid(text, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pms_recompute_folio_totals(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pms_post_missing_nightlies(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _pms_tax_settings(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _pms_resolve_contract(text, text, text, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _pms_quote(text, jsonb, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _pms_cancel_core(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _channel_normalize_ota(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _channel_is_manager(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _channel_apply_booking(text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _channel_enqueue(text, text, date, date, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _channel_enqueue_on_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pms_hotel_today(text), pms_inventory_grid(text, date, date),
                          pms_recompute_folio_totals(text), pms_next_confirmation_code(text),
                          pms_lock_inventory(text, text[])
  TO service_role;

-- Caminho de serviço (webhooks, cron): nunca anon/authenticated.
REVOKE ALL ON FUNCTION channel_ingest_booking(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION channel_ari_snapshot(text, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION channel_queue_claim(integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION channel_queue_finish(bigint, text, text, jsonb) FROM PUBLIC, anon, authenticated;
-- channel_log_sync (044) estava liberada a qualquer autenticado: dava para
-- forjar "sync ok" e apagar last_error de qualquer conexão.
REVOKE ALL ON FUNCTION channel_log_sync(text, text, text, text, jsonb, jsonb, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION channel_ingest_booking(text, jsonb), channel_ari_snapshot(text, date, date),
                          channel_queue_claim(integer, text), channel_queue_finish(bigint, text, text, jsonb),
                          channel_log_sync(text, text, text, text, jsonb, jsonb, integer, text)
  TO service_role;

-- RPCs da equipe (cada uma checa papel/propriedade).
REVOKE ALL ON FUNCTION inventory_availability(text, date, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION inventory_overbooking_alerts(text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION reservation_quote(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION create_reservation(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION post_folio_item(text, text, numeric, text, text, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION walk_in_reservation(text, text, text, text, text, text, text, text, date, date, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION cancel_reservation(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION mark_no_show(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION waitlist_promote(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION import_external_reservation(text, text, text, text, text, text, date, date, integer, integer, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION channel_sync_now(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION channel_list(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION channel_detail(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION channel_create(text, text, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION channel_mapping_upsert(text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION channel_mapping_delete(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION sales_stop_create(text, date, date, text, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION sales_stop_release(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION sales_stop_list(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  inventory_availability(text, date, date, text),
  inventory_overbooking_alerts(text, integer),
  reservation_quote(text, jsonb),
  create_reservation(text, jsonb),
  post_folio_item(text, text, numeric, text, text, text, jsonb),
  walk_in_reservation(text, text, text, text, text, text, text, text, date, date, integer, integer),
  cancel_reservation(text, text),
  mark_no_show(text),
  waitlist_promote(text, text),
  import_external_reservation(text, text, text, text, text, text, date, date, integer, integer, numeric, text),
  channel_sync_now(text, text),
  channel_list(text),
  channel_detail(text),
  channel_create(text, text, text, jsonb),
  channel_mapping_upsert(text, text, text, text, text, text, text, boolean),
  channel_mapping_delete(text),
  sales_stop_create(text, date, date, text, text[]),
  sales_stop_release(text, text),
  sales_stop_list(text)
TO authenticated, service_role;

-- Motor direto público.
GRANT EXECUTE ON FUNCTION public_availability(text, date, date) TO anon, authenticated, service_role;

-- ═════════════════════════════════════════════════════════════════════
-- 11. Seeds (hc-demo-01) — datas relativas, idempotentes
-- ═════════════════════════════════════════════════════════════════════

-- Base do hotel demo (já existe em produção via scripts/seeds/seed-pms-mock.ts;
-- aqui é no-op lá e completa ambientes novos/harness).
INSERT INTO hotels (property_id, legal_name, trade_name, total_rooms, timezone, currency)
VALUES ('hc-demo-01', 'Hotel Boutique Demo Ltda', 'Hotel Boutique Demo', 11, 'America/Sao_Paulo', 'BRL')
ON CONFLICT DO NOTHING;

INSERT INTO room_types (id, property_id, code, name, max_occupancy, max_adults, max_children, default_price, display_order)
VALUES
  ('rt-std', 'hc-demo-01', 'STD', 'Standard', 2, 2, 0, 350, 1),
  ('rt-dlx', 'hc-demo-01', 'DLX', 'Deluxe',   3, 2, 1, 550, 2),
  ('rt-ste', 'hc-demo-01', 'STE', 'Suíte',    4, 4, 0, 890, 3)
ON CONFLICT DO NOTHING;

INSERT INTO rooms (id, property_id, room_type_id, number, floor, status, housekeeping_status)
VALUES
  ('rm-101', 'hc-demo-01', 'rt-std', '101', '1', 'available',   'clean'),
  ('rm-102', 'hc-demo-01', 'rt-std', '102', '1', 'occupied',    'dirty'),
  ('rm-103', 'hc-demo-01', 'rt-std', '103', '1', 'cleaning',    'dirty'),
  ('rm-104', 'hc-demo-01', 'rt-std', '104', '1', 'available',   'inspected'),
  ('rm-105', 'hc-demo-01', 'rt-std', '105', '1', 'available',   'clean'),
  ('rm-201', 'hc-demo-01', 'rt-dlx', '201', '2', 'occupied',    'clean'),
  ('rm-202', 'hc-demo-01', 'rt-dlx', '202', '2', 'available',   'clean'),
  ('rm-203', 'hc-demo-01', 'rt-dlx', '203', '2', 'maintenance', 'out_of_service'),
  ('rm-204', 'hc-demo-01', 'rt-dlx', '204', '2', 'available',   'clean'),
  ('rm-301', 'hc-demo-01', 'rt-ste', '301', '3', 'occupied',    'clean'),
  ('rm-302', 'hc-demo-01', 'rt-ste', '302', '3', 'available',   'inspected')
ON CONFLICT DO NOTHING;

INSERT INTO rate_plans (id, property_id, code, name, meal_plan, refundable, min_los, advance_purchase_days, display_order)
VALUES
  ('rp-bar', 'hc-demo-01', 'BAR', 'Best Available Rate', 'cp', true,  1, 0, 1),
  ('rp-nrf', 'hc-demo-01', 'NRF', 'Não-reembolsável',    'cp', false, 2, 0, 2)
ON CONFLICT DO NOTHING;

-- Channel manager Channex (sandbox validado, aguardando chave de produção).
INSERT INTO channel_connections (id, property_id, vendor, display_name, credentials, status,
                                 last_sync_at, last_error, last_error_at, created_at, updated_at)
VALUES ('conn-s114-channex', 'hc-demo-01', 'channex', 'Channex · Hotel Boutique Demo',
        '{"ota_property_id":"5d2c9b1e-7a4f-4c3e-9b8a-2f6e1d0c3b7a"}'::jsonb, 'pending',
        now() - interval '3 days', 'Sandbox validado. Informe a API key de produção em Integrações para ativar o envio.',
        now() - interval '3 days', now() - interval '12 days', now() - interval '3 days')
ON CONFLICT DO NOTHING;

INSERT INTO channel_mappings (id, connection_id, domus_room_type_id, external_room_type_id, external_room_type_name,
                              external_rate_plan_id, external_rate_plan_name, domus_rate_plan_id, active)
SELECT v.id, 'conn-s114-channex', v.rt, v.ext_rt, v.ext_rt_name, v.ext_rp, v.ext_rp_name, 'rp-bar', true
  FROM (VALUES
    ('map-s114-std', 'rt-std', '0f6a2c1e-3b4d-4e5f-8a7b-1c2d3e4f5a6b', 'Standard Double',
     '7c1e2d3f-4a5b-4c6d-9e8f-0a1b2c3d4e5f', 'Tarifa flexível com café'),
    ('map-s114-dlx', 'rt-dlx', '1a7b3d2f-4c5e-4f60-9b8c-2d3e4f5a6b7c', 'Deluxe Varanda',
     '8d2f3e4a-5b6c-4d7e-8f90-1b2c3d4e5f60', 'Tarifa flexível com café'),
    ('map-s114-ste', 'rt-ste', '2b8c4e3a-5d6f-4071-8c9d-3e4f5a6b7c8d', 'Suíte Master',
     '9e3a4f5b-6c7d-4e8f-9a01-2c3d4e5f6071', 'Tarifa flexível com café')
  ) AS v(id, rt, ext_rt, ext_rt_name, ext_rp, ext_rp_name)
 WHERE EXISTS (SELECT 1 FROM channel_connections WHERE id = 'conn-s114-channex')
   AND EXISTS (SELECT 1 FROM room_types WHERE id = v.rt)
ON CONFLICT DO NOTHING;

INSERT INTO channel_sync_log (connection_id, direction, kind, status, request_summary, response_summary, duration_ms, error_message, created_at)
SELECT 'conn-s114-channex', v.direction, v.kind, v.status, v.req, v.resp, v.ms, v.err, now() - v.ago
  FROM (VALUES
    ('auth', 'connect', 'ok', '{"mode":"sandbox"}'::jsonb, '{"property":"Hotel Boutique Demo (staging)"}'::jsonb, 412, NULL::text, interval '12 days'),
    ('auth', 'rooms_list', 'ok', NULL, '{"room_types":3,"rate_plans":3}'::jsonb, 388, NULL, interval '12 days' - interval '4 minutes'),
    ('push', 'ari_update', 'ok', '{"rows":1095,"days":365,"mappings":3,"mode":"sandbox"}'::jsonb, '{"accepted":1095,"warnings":0}'::jsonb, 2310, NULL, interval '11 days'),
    ('pull', 'booking_created', 'ok', '{"status":"new","mode":"sandbox"}'::jsonb, '{"outcome":"created"}'::jsonb, 184, NULL, interval '6 days'),
    ('pull', 'booking_duplicate', 'ok', '{"status":"new","mode":"sandbox"}'::jsonb, '{"outcome":"duplicate"}'::jsonb, 41, NULL, interval '6 days' - interval '2 minutes'),
    ('pull', 'booking_cancelled', 'ok', '{"status":"cancelled","mode":"sandbox"}'::jsonb, '{"outcome":"cancelled"}'::jsonb, 133, NULL, interval '4 days'),
    ('push', 'ari_update', 'error', '{"rows":1095,"mode":"live"}'::jsonb, NULL, 95, 'Credenciais de produção ausentes (Integrações › Channel manager).', interval '3 days')
  ) AS v(direction, kind, status, req, resp, ms, err, ago)
 WHERE EXISTS (SELECT 1 FROM channel_connections WHERE id = 'conn-s114-channex')
   AND NOT EXISTS (SELECT 1 FROM channel_sync_log WHERE connection_id = 'conn-s114-channex');

-- Integração do hotel demo passa a apontar para o Channex (106 semeou
-- MyAllocator sem conexão nem segredo). Sem segredos: aguardando a chave.
UPDATE property_integrations
   SET provider = 'channex', mode = 'sandbox', status = 'pending',
       config = jsonb_build_object('property_id', '5d2c9b1e-7a4f-4c3e-9b8a-2f6e1d0c3b7a'),
       last_error = 'Sandbox validado. Informe a API key de produção para ativar o envio.',
       updated_at = now()
 WHERE property_id = 'hc-demo-01' AND kind = 'channel_manager' AND provider = 'myallocator'
   AND secrets = '{}'::jsonb
   AND NOT EXISTS (SELECT 1 FROM channel_connections WHERE property_id = 'hc-demo-01' AND vendor = 'myallocator');

-- Hóspedes das reservas demonstrativas
INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number, guest_category)
VALUES
  ('hg-s114-camila',   'hc-demo-01', 'Camila Rocha',        'camila.rocha@gmail.com',      '+55 11 98123-4410', 'cpf', '318.442.907-16', 'ota'),
  ('hg-s114-rafael',   'hc-demo-01', 'Rafael Monteiro',     'rafael.monteiro@outlook.com', '+55 21 99654-0072', 'cpf', '052.871.334-60', 'particular'),
  ('hg-s114-thiago',   'hc-demo-01', 'Thiago Nakamura',     'thiago.nakamura@magazineluiza.com.br', '+55 16 99102-3388', 'cpf', '274.115.698-02', 'corporate'),
  ('hg-s114-helena',   'hc-demo-01', 'Helena Albuquerque',  'helena.albuquerque@uol.com.br', '+55 31 98877-1203', 'cpf', '401.226.583-49', 'particular'),
  ('hg-s114-marcos',   'hc-demo-01', 'Marcos Vieira',       'marcos.vieira@yahoo.com.br',  '+55 41 99731-5520', 'cpf', '189.664.230-71', 'ota')
ON CONFLICT DO NOTHING;

-- Reservas (código MH gerado pelo mesmo gerador da RPC)
DO $$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01') THEN
    RETURN;
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      -- id, canal, external_ref, status, hóspede, ci, co, adultos, crianças, total, meta, categoria, contrato, conta, confidencial
      ('res-s114-bk-camila',  'booking_com', '4418027365', 'confirmed', 'hg-s114-camila',  21, 24, 2, 0, 2670.00,
       '{"imported":true,"channel":"booking_com","ota_name":"Booking.com","channel_manager":"channex","cm_booking_id":"c3a1f7e2-9b4d-4f6a-8e2c-7d1b5a3f9e04","channel_status":"new","overbooked":false}'::jsonb,
       'ota', NULL::text, NULL::text, false),
      ('res-s114-dir-rafael', 'phone',       NULL,         'confirmed', 'hg-s114-rafael',  22, 23, 2, 0,  890.00,
       '{"via":"pms","rooms":1}'::jsonb, 'direct', NULL, NULL, false),
      ('res-s114-corp-thiago','direct',      NULL,         'confirmed', 'hg-s114-thiago',   8, 10, 1, 0,  640.00,
       '{"via":"pms","rooms":1}'::jsonb, 'corporate', 'ct-magalu-2026', 'ca-magalu', true),
      ('res-s114-grp-helena', 'whatsapp',    NULL,         'confirmed', 'hg-s114-helena',  14, 16, 4, 1, 1800.00,
       '{"via":"pms","rooms":2,"group":true}'::jsonb, 'direct', NULL, NULL, false),
      ('res-s114-exp-marcos', 'expedia',     '7310558824', 'cancelled', 'hg-s114-marcos',  30, 32, 2, 0, 1100.00,
       '{"imported":true,"channel":"expedia","ota_name":"Expedia","channel_manager":"channex","cm_booking_id":"e8b2c4d6-1f3a-4b5c-9d7e-0a2b4c6d8e1f","channel_status":"cancelled","cancelled_by_channel":true}'::jsonb,
       'ota', NULL, NULL, false)
    ) AS t(id, channel, ext, status, guest, ci, co, adults, children, total, meta, cat, contract, account, confidential)
  LOOP
    IF EXISTS (SELECT 1 FROM reservations WHERE id = r.id) THEN CONTINUE; END IF;
    INSERT INTO reservations (id, property_id, confirmation_code, channel, external_ref, status, primary_guest_id,
                              check_in_date, check_out_date, nights, adults, children, currency,
                              subtotal_amount, total_amount, payment_status, source_metadata, source_category,
                              contract_id, corporate_account_id, confidential_rate, rate_owner,
                              confirmed_at, cancelled_at, cancelled_reason, created_at)
    VALUES (r.id, 'hc-demo-01', pms_next_confirmation_code('hc-demo-01'), r.channel, r.ext, r.status, r.guest,
            v_today + r.ci, v_today + r.co, r.co - r.ci, r.adults, r.children, 'BRL',
            r.total, r.total, 'unpaid', r.meta, r.cat,
            r.contract, r.account, r.confidential, CASE WHEN r.confidential THEN 'Magalu' END,
            now() - interval '6 days',
            CASE WHEN r.status = 'cancelled' THEN now() - interval '4 days' END,
            CASE WHEN r.status = 'cancelled' THEN 'Cancelada no canal Expedia' END,
            now() - interval '6 days');
  END LOOP;

  -- Itens: reservas de OTA e direta SEM quarto (contam na disponibilidade da Suíte)
  INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                 check_in_date, check_out_date, nights, adults, children,
                                 rate_amount, total_amount, nightly_breakdown, status)
  VALUES
    ('ri-s114-bk-camila', 'res-s114-bk-camila', 'hc-demo-01', 'rt-ste', NULL, 'rp-bar',
     v_today + 21, v_today + 24, 3, 2, 0, 2670.00, 2670.00,
     jsonb_build_array(jsonb_build_object('date', v_today + 21, 'price', 890, 'taxes', 0),
                       jsonb_build_object('date', v_today + 22, 'price', 890, 'taxes', 0),
                       jsonb_build_object('date', v_today + 23, 'price', 890, 'taxes', 0)), 'pending'),
    ('ri-s114-dir-rafael', 'res-s114-dir-rafael', 'hc-demo-01', 'rt-ste', NULL, 'rp-bar',
     v_today + 22, v_today + 23, 1, 2, 0, 890.00, 890.00,
     jsonb_build_array(jsonb_build_object('date', v_today + 22, 'price', 890, 'taxes', 0)), 'pending'),
    ('ri-s114-corp-thiago', 'res-s114-corp-thiago', 'hc-demo-01', 'rt-std', NULL, 'rp-bar',
     v_today + 8, v_today + 10, 2, 1, 0, 640.00, 640.00,
     jsonb_build_array(jsonb_build_object('date', v_today + 8, 'price', 320, 'base_price', 350, 'taxes', 0),
                       jsonb_build_object('date', v_today + 9, 'price', 320, 'base_price', 350, 'taxes', 0)), 'pending'),
    ('ri-s114-grp-helena-1', 'res-s114-grp-helena', 'hc-demo-01', 'rt-std', NULL, 'rp-bar',
     v_today + 14, v_today + 16, 2, 2, 0, 700.00, 700.00,
     jsonb_build_array(jsonb_build_object('date', v_today + 14, 'price', 350, 'taxes', 0),
                       jsonb_build_object('date', v_today + 15, 'price', 350, 'taxes', 0)), 'pending'),
    ('ri-s114-grp-helena-2', 'res-s114-grp-helena', 'hc-demo-01', 'rt-dlx', NULL, 'rp-bar',
     v_today + 14, v_today + 16, 2, 2, 1, 1100.00, 1100.00,
     jsonb_build_array(jsonb_build_object('date', v_today + 14, 'price', 550, 'taxes', 0),
                       jsonb_build_object('date', v_today + 15, 'price', 550, 'taxes', 0)), 'pending'),
    ('ri-s114-exp-marcos', 'res-s114-exp-marcos', 'hc-demo-01', 'rt-dlx', NULL, 'rp-bar',
     v_today + 30, v_today + 32, 2, 2, 0, 1100.00, 1100.00,
     jsonb_build_array(jsonb_build_object('date', v_today + 30, 'price', 550, 'taxes', 0),
                       jsonb_build_object('date', v_today + 31, 'price', 550, 'taxes', 0)), 'cancelled')
  ON CONFLICT DO NOTHING;

  INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
  VALUES
    ('gs-s114-bk-camila',  'hg-s114-camila', 'ri-s114-bk-camila',    'hc-demo-01', true),
    ('gs-s114-dir-rafael', 'hg-s114-rafael', 'ri-s114-dir-rafael',   'hc-demo-01', true),
    ('gs-s114-corp-thiago','hg-s114-thiago', 'ri-s114-corp-thiago',  'hc-demo-01', true),
    ('gs-s114-grp-helena', 'hg-s114-helena', 'ri-s114-grp-helena-1', 'hc-demo-01', true),
    ('gs-s114-exp-marcos', 'hg-s114-marcos', 'ri-s114-exp-marcos',   'hc-demo-01', true)
  ON CONFLICT DO NOTHING;

  INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id, status, currency,
                      total_charges, total_payments, balance, opened_at)
  VALUES
    ('fo-s114-bk-camila',   'hc-demo-01', 'res-s114-bk-camila',   'ri-s114-bk-camila',    'hg-s114-camila', 'open',   'BRL', 0, 0, 0, now() - interval '6 days'),
    ('fo-s114-dir-rafael',  'hc-demo-01', 'res-s114-dir-rafael',  'ri-s114-dir-rafael',   'hg-s114-rafael', 'open',   'BRL', 0, 0, 0, now() - interval '5 days'),
    ('fo-s114-corp-thiago', 'hc-demo-01', 'res-s114-corp-thiago', 'ri-s114-corp-thiago',  'hg-s114-thiago', 'open',   'BRL', 0, 0, 0, now() - interval '5 days'),
    ('fo-s114-grp-helena',  'hc-demo-01', 'res-s114-grp-helena',  'ri-s114-grp-helena-1', 'hg-s114-helena', 'open',   'BRL', 0, 0, 0, now() - interval '3 days'),
    ('fo-s114-exp-marcos',  'hc-demo-01', 'res-s114-exp-marcos',  'ri-s114-exp-marcos',   'hg-s114-marcos', 'voided', 'BRL', 0, 0, 0, now() - interval '6 days')
  ON CONFLICT DO NOTHING;

  -- Vínculos com o channel manager e entregas recebidas
  IF EXISTS (SELECT 1 FROM channel_connections WHERE id = 'conn-s114-channex') THEN
    INSERT INTO channel_booking_links (id, property_id, connection_id, provider, cm_booking_id, ota_name, ota_code,
                                       reservation_id, last_status, last_revision_id, revision_count, last_received_at, created_at)
    VALUES
      ('cbl-s114-bk', 'hc-demo-01', 'conn-s114-channex', 'channex', 'c3a1f7e2-9b4d-4f6a-8e2c-7d1b5a3f9e04', 'Booking.com', '4418027365',
       'res-s114-bk-camila', 'new', 'rev-5f1c2a90', 2, now() - interval '6 days' + interval '2 minutes', now() - interval '6 days'),
      ('cbl-s114-exp', 'hc-demo-01', 'conn-s114-channex', 'channex', 'e8b2c4d6-1f3a-4b5c-9d7e-0a2b4c6d8e1f', 'Expedia', '7310558824',
       'res-s114-exp-marcos', 'cancelled', 'rev-7a3e4b12', 2, now() - interval '4 days', now() - interval '6 days')
    ON CONFLICT DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM channel_inbound_log WHERE connection_id = 'conn-s114-channex') THEN
      INSERT INTO channel_inbound_log (property_id, connection_id, provider, cm_booking_id, revision_id, external_ref,
                                       channel, status_in, outcome, reservation_id, overbooked, summary, created_at)
      VALUES
        ('hc-demo-01', 'conn-s114-channex', 'channex', 'c3a1f7e2-9b4d-4f6a-8e2c-7d1b5a3f9e04', 'rev-5f1c2a90', '4418027365',
         'booking_com', 'new', 'created', 'res-s114-bk-camila', false,
         jsonb_build_object('ota_name', 'Booking.com', 'check_in', v_today + 21, 'check_out', v_today + 24, 'rooms', 1, 'total', 2670),
         now() - interval '6 days'),
        ('hc-demo-01', 'conn-s114-channex', 'channex', 'c3a1f7e2-9b4d-4f6a-8e2c-7d1b5a3f9e04', NULL, '4418027365',
         'booking_com', 'new', 'duplicate', 'res-s114-bk-camila', false,
         jsonb_build_object('ota_name', 'Booking.com', 'note', 'reentrega do webhook'),
         now() - interval '6 days' + interval '2 minutes'),
        ('hc-demo-01', 'conn-s114-channex', 'channex', 'e8b2c4d6-1f3a-4b5c-9d7e-0a2b4c6d8e1f', 'rev-3c9d8e71', '7310558824',
         'expedia', 'new', 'created', 'res-s114-exp-marcos', false,
         jsonb_build_object('ota_name', 'Expedia', 'check_in', v_today + 30, 'check_out', v_today + 32, 'rooms', 1, 'total', 1100),
         now() - interval '6 days' + interval '3 hours'),
        ('hc-demo-01', 'conn-s114-channex', 'channex', 'e8b2c4d6-1f3a-4b5c-9d7e-0a2b4c6d8e1f', 'rev-7a3e4b12', '7310558824',
         'expedia', 'cancelled', 'cancelled', 'res-s114-exp-marcos', false,
         jsonb_build_object('ota_name', 'Expedia', 'status', 'cancelled'),
         now() - interval '4 days');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM channel_sync_requests WHERE connection_id = 'conn-s114-channex') THEN
      INSERT INTO channel_sync_requests (property_id, connection_id, kind, source, status, attempts, result,
                                         created_at, started_at, processed_at, last_error)
      VALUES
        ('hc-demo-01', 'conn-s114-channex', 'ari', 'connect', 'done', 1, '{"rows":1095,"accepted":1095,"mode":"sandbox"}'::jsonb,
         now() - interval '11 days', now() - interval '11 days', now() - interval '11 days', NULL),
        ('hc-demo-01', 'conn-s114-channex', 'ari', 'cron', 'error', 1, NULL,
         now() - interval '3 days', now() - interval '3 days', now() - interval '3 days',
         'Credenciais de produção ausentes (Integrações › Channel manager).');
    END IF;
  END IF;

  -- Kill switch: um fechamento ativo (evento exclusivo) e um histórico liberado
  INSERT INTO sales_stops (id, property_id, date_from, date_to, room_type_ids, reason, status, push_status,
                           created_at, released_at, release_reason, updated_at)
  VALUES
    ('stop-s114-casamento', 'hc-demo-01', v_today + 45, v_today + 46, NULL,
     'Casamento Andrade & Lima: hotel fechado para o evento', 'active', 'not_configured',
     now() - interval '2 days', NULL, NULL, now() - interval '2 days'),
    ('stop-s114-caldeira', 'hc-demo-01', v_today - 20, v_today - 18, ARRAY['rt-ste'],
     'Manutenção preventiva da caldeira das suítes', 'released', 'not_configured',
     now() - interval '24 days', now() - interval '19 days', 'Manutenção concluída antes do previsto', now() - interval '19 days')
  ON CONFLICT DO NOTHING;

  -- Lista de espera: Suíte esgotada em +22 (duas reservas SEM quarto) e um
  -- Standard com vaga para promover em um clique.
  INSERT INTO reservation_waitlist (id, property_id, contact_name, contact_phone, contact_email, room_type_id,
                                    check_in_date, check_out_date, adults, children, notes, source_channel,
                                    priority, status, created_at)
  VALUES
    ('wl-s114-beatriz', 'hc-demo-01', 'Beatriz Fontes', '+55 11 97342-8810', 'beatriz.fontes@gmail.com', 'rt-ste',
     v_today + 22, v_today + 23, 2, 0, 'Aniversário de casamento. Aceita Deluxe se a Suíte não abrir.', 'whatsapp',
     'high', 'waiting', now() - interval '1 day'),
    ('wl-s114-gustavo', 'hc-demo-01', 'Gustavo Pereira', '+55 19 99218-6604', NULL, 'rt-std',
     v_today + 5, v_today + 7, 1, 0, 'Viagem a trabalho, chega depois das 22h.', 'phone',
     'normal', 'waiting', now() - interval '5 hours')
  ON CONFLICT DO NOTHING;
END $$;

COMMIT;
