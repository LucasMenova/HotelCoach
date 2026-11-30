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
