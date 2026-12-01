-- Migration 126: A&B — KDS (Kitchen Display System) + impressão térmica.
--
-- Lacuna P1 #9 do comparativo TOTVS (docs/plans/comparativo-totvs-2026-12.md):
-- "POS com impressora de cozinha e de conta (térmica) e KDS dedicado".
--
-- O que entra:
--   1. fb_order_items ganha o ciclo de preparo do KDS: rodada de envio
--      (fire_seq), sent_at, started_at, ready_at e quem mexeu por último.
--      O status continua o mesmo CHECK de 087 (pending/preparing/ready/
--      served/cancelled). "Na fila" = preparing sem started_at; "em preparo"
--      = preparing com started_at. Nada que lê status quebra.
--   2. Trigger de carimbo: qualquer caminho que avance o status (comanda do
--      garçom, room service do portal 108, RPCs antigas) preenche os tempos.
--      Room service do portal (RS…, sem garçom) entra direto na fila.
--   3. fb_kds_stations — estações por outlet (cozinha, garde manger, bar,
--      adega, sobremesa) com SLA (atenção/atraso) e impressora por estação.
--   4. fb_print_settings — impressão por outlet: papel 58/80 mm, cópias,
--      cabeçalho/rodapé, dados legais do hotel, transporte (navegador ou
--      ESC/POS via Web Serial/WebUSB/Electron).
--   5. RPCs com gate "equipe do hotel" (owner/manager/staff do próprio hotel):
--      fb_kds_board, fb_kds_item_action, fb_kds_ticket_action, fb_kds_config,
--      fb_print_payload. Configuração (fb_kds_config_save) e reset do demo
--      (fb_kds_demo_reset) exigem owner/manager.
--   6. Redefine fb_send_to_kitchen (rodadas + evento + estações enviadas),
--      fb_mark_item_status (tempos + status da comanda) e fb_get_order
--      (estado de KDS por item, quartos da reserva). Assinaturas iguais.
--   7. Realtime: fb_orders e fb_order_items na publicação supabase_realtime
--      (RLS de leitura por property já existe desde 087).
--   8. Eventos em event_log: fb.kitchen_sent, fb.kds_item_updated,
--      fb.kds_ticket_updated, fb.kds_config_saved, fb.print_requested.
--   9. Seed demo (hc-demo-01): estações, impressão e 8 comandas em estados
--      variados (novo, em preparo, atrasado, pronto, entregue, room service,
--      bar). fb_kds_demo_reset re-carimba os tempos relativos a now().
--
-- Não toca o domínio fiscal: fb_print_payload só LÊ fiscal_invoices (NFC-e
-- da comanda) e property_fiscal_settings (razão social/CNPJ/endereço).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. fb_order_items — ciclo de preparo
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE fb_order_items
  ADD COLUMN IF NOT EXISTS fire_seq        integer,
  ADD COLUMN IF NOT EXISTS sent_at         timestamptz,
  ADD COLUMN IF NOT EXISTS started_at      timestamptz,
  ADD COLUMN IF NOT EXISTS ready_at        timestamptz,
  ADD COLUMN IF NOT EXISTS kds_updated_at  timestamptz,
  ADD COLUMN IF NOT EXISTS kds_updated_by  text REFERENCES profiles(id) ON DELETE SET NULL;

-- Itens já enviados antes desta migration: rodada 1, enviados quando a
-- comanda foi enviada (ou quando foram adicionados).
UPDATE fb_order_items oi
   SET fire_seq   = COALESCE(oi.fire_seq, 1),
       sent_at    = COALESCE(oi.sent_at, o.sent_at, oi.added_at),
       started_at = CASE WHEN oi.status IN ('preparing', 'ready', 'served')
                         THEN COALESCE(oi.started_at, o.sent_at, oi.added_at) ELSE oi.started_at END,
       ready_at   = CASE WHEN oi.status IN ('ready', 'served')
                         THEN COALESCE(oi.ready_at, oi.served_at, o.sent_at, oi.added_at) ELSE oi.ready_at END
  FROM fb_orders o
 WHERE o.id = oi.order_id
   AND oi.status IN ('preparing', 'ready', 'served')
   AND oi.sent_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_fb_order_items_kds
  ON fb_order_items(property_id, sent_at)
  WHERE status IN ('preparing', 'ready', 'served');
CREATE INDEX IF NOT EXISTS idx_fb_order_items_ticket ON fb_order_items(order_id, fire_seq);

-- Estado de KDS derivado (um lugar só para SQL; o front espelha).
CREATE OR REPLACE FUNCTION fb_kds_state(p_status text, p_started_at timestamptz)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_status = 'cancelled' THEN 'cancelled'
    WHEN p_status = 'served'    THEN 'served'
    WHEN p_status = 'ready'     THEN 'ready'
    WHEN p_status = 'preparing' AND p_started_at IS NOT NULL THEN 'cooking'
    WHEN p_status = 'preparing' THEN 'queued'
    ELSE 'pending'
  END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 2. Trigger de carimbo de tempos
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_order_items_kds_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_ostatus text;
BEGIN
  -- Room service do portal (108): comanda RS… já nasce "enviada" e os itens
  -- entram sem garçom (added_by nulo). Vão direto para a fila do KDS.
  IF TG_OP = 'INSERT' AND NEW.status = 'pending' AND NEW.added_by IS NULL THEN
    SELECT number, status INTO v_number, v_ostatus FROM fb_orders WHERE id = NEW.order_id;
    IF v_number LIKE 'RS%' AND v_ostatus = 'sent_to_kitchen' THEN
      NEW.status   := 'preparing';
      NEW.fire_seq := COALESCE(NEW.fire_seq, 1);
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status IN ('preparing', 'ready', 'served') THEN
    NEW.sent_at := COALESCE(NEW.sent_at,
                            CASE WHEN TG_OP = 'INSERT' THEN COALESCE(NEW.added_at, now()) ELSE now() END);
    IF NEW.fire_seq IS NULL THEN
      SELECT COALESCE(max(fire_seq), 0) + 1 INTO NEW.fire_seq
        FROM fb_order_items WHERE order_id = NEW.order_id AND id <> NEW.id;
    END IF;
  END IF;
  IF NEW.status IN ('ready', 'served') THEN
    NEW.started_at := COALESCE(NEW.started_at, NEW.sent_at);
    NEW.ready_at   := COALESCE(NEW.ready_at, now());
  END IF;
  IF NEW.status = 'served' THEN
    NEW.served_at := COALESCE(NEW.served_at, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fb_order_items_kds_stamp ON fb_order_items;
CREATE TRIGGER trg_fb_order_items_kds_stamp
  BEFORE INSERT OR UPDATE OF status ON fb_order_items
  FOR EACH ROW EXECUTE FUNCTION fb_order_items_kds_stamp();

-- ═══════════════════════════════════════════════════════════════════
-- 3. fb_kds_stations — estações por outlet
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_kds_stations (
  id                 text PRIMARY KEY DEFAULT 'kst-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  outlet_id          text NOT NULL REFERENCES fb_outlets(id) ON DELETE CASCADE,
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code               text NOT NULL CHECK (code IN ('kitchen', 'cold_kitchen', 'bar', 'wine_cellar', 'pastry')),
  name               text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  sla_warn_minutes   integer NOT NULL DEFAULT 10 CHECK (sla_warn_minutes BETWEEN 1 AND 240),
  sla_late_minutes   integer NOT NULL DEFAULT 20 CHECK (sla_late_minutes BETWEEN 1 AND 480),
  printer_name       text CHECK (printer_name IS NULL OR length(printer_name) <= 80),
  print_copies       integer NOT NULL DEFAULT 1 CHECK (print_copies BETWEEN 0 AND 5),
  auto_print         boolean NOT NULL DEFAULT true,
  sort_order         integer NOT NULL DEFAULT 0,
  active             boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, code),
  CHECK (sla_late_minutes > sla_warn_minutes)
);

CREATE INDEX IF NOT EXISTS idx_fb_kds_stations_outlet ON fb_kds_stations(outlet_id, sort_order);

ALTER TABLE fb_kds_stations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_kds_stations_read ON fb_kds_stations;
CREATE POLICY fb_kds_stations_read ON fb_kds_stations FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
-- Escrita só pela RPC fb_kds_config_save (SECURITY DEFINER, owner/manager).

-- ═══════════════════════════════════════════════════════════════════
-- 4. fb_print_settings — impressão térmica por outlet
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_print_settings (
  outlet_id          text PRIMARY KEY REFERENCES fb_outlets(id) ON DELETE CASCADE,
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  paper_width_mm     integer NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 80)),
  header_text        text CHECK (header_text IS NULL OR length(header_text) <= 300),
  footer_text        text CHECK (footer_text IS NULL OR length(footer_text) <= 300),
  show_legal_info    boolean NOT NULL DEFAULT true,   -- razão social, CNPJ, endereço
  show_service_note  boolean NOT NULL DEFAULT true,   -- "taxa de serviço opcional" (Lei 13.419/2017)
  kitchen_auto_print boolean NOT NULL DEFAULT false,  -- imprime a via de cozinha ao enviar
  bill_copies        integer NOT NULL DEFAULT 1 CHECK (bill_copies BETWEEN 1 AND 5),
  receipt_copies     integer NOT NULL DEFAULT 1 CHECK (receipt_copies BETWEEN 1 AND 5),
  transport          text NOT NULL DEFAULT 'browser'
                     CHECK (transport IN ('browser', 'escpos_serial', 'escpos_usb')),
  open_cash_drawer   boolean NOT NULL DEFAULT false,  -- pulso de gaveta no recibo (ESC/POS)
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         text REFERENCES profiles(id) ON DELETE SET NULL
);

ALTER TABLE fb_print_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_print_settings_read ON fb_print_settings;
CREATE POLICY fb_print_settings_read ON fb_print_settings FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 5. Helpers internos
-- ═══════════════════════════════════════════════════════════════════

-- Equipe do hotel (owner/manager/staff) ou backend confiável.
CREATE OR REPLACE FUNCTION fb_kds__can_operate(p_property_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_property_id IS NOT NULL AND (
    public.sec_is_trusted_backend()
    OR coalesce(public.user_role_for(p_property_id), '') IN ('owner', 'manager', 'staff')
  );
$$;

CREATE OR REPLACE FUNCTION fb_kds__actor()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION fb_kds__station_label(p_code text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE p_code
    WHEN 'kitchen'      THEN 'Cozinha'
    WHEN 'cold_kitchen' THEN 'Garde manger'
    WHEN 'bar'          THEN 'Bar'
    WHEN 'wine_cellar'  THEN 'Adega'
    WHEN 'pastry'       THEN 'Sobremesas'
    ELSE p_code
  END;
$$;

-- SLA padrão quando o outlet não configurou a estação.
CREATE OR REPLACE FUNCTION fb_kds__default_sla(p_code text, OUT warn_minutes integer, OUT late_minutes integer)
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN p_code IN ('bar', 'wine_cellar') THEN 5
              WHEN p_code IN ('cold_kitchen', 'pastry') THEN 8 ELSE 12 END,
         CASE WHEN p_code IN ('bar', 'wine_cellar') THEN 10
              WHEN p_code IN ('cold_kitchen', 'pastry') THEN 15 ELSE 20 END;
$$;

-- Estações efetivas do outlet: configuradas + as que aparecem no cardápio.
CREATE OR REPLACE FUNCTION fb_kds__stations_json(p_outlet_id text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH codes AS (
    SELECT code FROM fb_kds_stations WHERE outlet_id = p_outlet_id
    UNION
    SELECT DISTINCT station FROM fb_menu_items WHERE outlet_id = p_outlet_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'code', c.code,
           'name', COALESCE(s.name, fb_kds__station_label(c.code)),
           'sla_warn_minutes', COALESCE(s.sla_warn_minutes, (fb_kds__default_sla(c.code)).warn_minutes),
           'sla_late_minutes', COALESCE(s.sla_late_minutes, (fb_kds__default_sla(c.code)).late_minutes),
           'printer_name', s.printer_name,
           'print_copies', COALESCE(s.print_copies, 1),
           'auto_print', COALESCE(s.auto_print, true),
           'active', COALESCE(s.active, true),
           'sort_order', COALESCE(s.sort_order, 99),
           'configured', s.id IS NOT NULL
         ) ORDER BY COALESCE(s.sort_order, 99), c.code), '[]'::jsonb)
    FROM codes c
    LEFT JOIN fb_kds_stations s ON s.outlet_id = p_outlet_id AND s.code = c.code;
$$;

-- Cabeçalho do hotel para impressão (só leitura do fiscal).
CREATE OR REPLACE FUNCTION fb_kds__hotel_json(p_property_id text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'name', p.name,
    'location', p.location,
    'legal_name', f.legal_name,
    'trade_name', f.trade_name,
    'cnpj', f.cnpj,
    'inscricao_estadual', f.inscricao_estadual,
    'address', NULLIF(concat_ws(', ',
        NULLIF(concat_ws(' ', f.address->>'logradouro', f.address->>'numero'), ''),
        NULLIF(f.address->>'complemento', ''),
        NULLIF(f.address->>'bairro', ''),
        NULLIF(p.location, ''),
        NULLIF(f.address->>'cep', '')), '')
  )
  FROM properties p
  LEFT JOIN property_fiscal_settings f ON f.property_id = p.id
  WHERE p.id = p_property_id;
$$;

CREATE OR REPLACE FUNCTION fb_kds__print_json(p_outlet_id text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'paper_width_mm', COALESCE(s.paper_width_mm, 80),
    'header_text', s.header_text,
    'footer_text', s.footer_text,
    'show_legal_info', COALESCE(s.show_legal_info, true),
    'show_service_note', COALESCE(s.show_service_note, true),
    'kitchen_auto_print', COALESCE(s.kitchen_auto_print, false),
    'bill_copies', COALESCE(s.bill_copies, 1),
    'receipt_copies', COALESCE(s.receipt_copies, 1),
    'transport', COALESCE(s.transport, 'browser'),
    'open_cash_drawer', COALESCE(s.open_cash_drawer, false),
    'configured', s.outlet_id IS NOT NULL
  )
  FROM (SELECT p_outlet_id AS id) x
  LEFT JOIN fb_print_settings s ON s.outlet_id = x.id;
$$;

-- Recalcula o status da comanda a partir dos itens (só comandas em curso).
CREATE OR REPLACE FUNCTION fb_kds__sync_order(p_order_id text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_active integer; v_sent integer; v_served integer;
  v_new text;
BEGIN
  SELECT status INTO v_status FROM fb_orders WHERE id = p_order_id;
  IF v_status IS NULL OR v_status NOT IN ('open', 'sent_to_kitchen', 'partially_served', 'served') THEN
    RETURN v_status;
  END IF;

  SELECT count(*) FILTER (WHERE status <> 'cancelled'),
         count(*) FILTER (WHERE status IN ('preparing', 'ready', 'served')),
         count(*) FILTER (WHERE status = 'served')
    INTO v_active, v_sent, v_served
    FROM fb_order_items WHERE order_id = p_order_id;

  v_new := CASE
    WHEN v_sent = 0 THEN v_status
    WHEN v_served = v_active AND v_active > 0 THEN 'served'
    WHEN v_served > 0 THEN 'partially_served'
    ELSE 'sent_to_kitchen'
  END;

  IF v_new IS DISTINCT FROM v_status THEN
    UPDATE fb_orders SET status = v_new, sent_at = COALESCE(sent_at, now()), updated_at = now()
     WHERE id = p_order_id;
  END IF;
  RETURN v_new;
END;
$$;

-- Aplica uma ação de KDS num item. Devolve o novo estado ou NULL se a ação
-- não se aplica ao estado atual (o chamador decide se é erro).
CREATE OR REPLACE FUNCTION fb_kds__apply(p_item_id text, p_action text, p_actor text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text; v_started timestamptz;
  v_state text;
BEGIN
  SELECT status, started_at INTO v_status, v_started FROM fb_order_items WHERE id = p_item_id FOR UPDATE;
  v_state := fb_kds_state(v_status, v_started);

  IF p_action = 'start' AND v_state = 'queued' THEN
    UPDATE fb_order_items SET started_at = now(), kds_updated_at = now(), kds_updated_by = p_actor
     WHERE id = p_item_id;
    RETURN 'cooking';
  ELSIF p_action = 'ready' AND v_state IN ('queued', 'cooking') THEN
    UPDATE fb_order_items
       SET status = 'ready', started_at = COALESCE(started_at, now()), ready_at = now(),
           kds_updated_at = now(), kds_updated_by = p_actor
     WHERE id = p_item_id;
    RETURN 'ready';
  ELSIF p_action = 'serve' AND v_state IN ('queued', 'cooking', 'ready') THEN
    UPDATE fb_order_items
       SET status = 'served', started_at = COALESCE(started_at, now()), ready_at = COALESCE(ready_at, now()),
           served_at = now(), kds_updated_at = now(), kds_updated_by = p_actor
     WHERE id = p_item_id;
    RETURN 'served';
  ELSIF p_action = 'undo' THEN
    IF v_state = 'served' THEN
      UPDATE fb_order_items SET status = 'ready', served_at = NULL, kds_updated_at = now(), kds_updated_by = p_actor
       WHERE id = p_item_id;
      RETURN 'ready';
    ELSIF v_state = 'ready' THEN
      UPDATE fb_order_items SET status = 'preparing', ready_at = NULL, kds_updated_at = now(), kds_updated_by = p_actor
       WHERE id = p_item_id;
      RETURN 'cooking';
    ELSIF v_state = 'cooking' THEN
      UPDATE fb_order_items SET started_at = NULL, kds_updated_at = now(), kds_updated_by = p_actor
       WHERE id = p_item_id;
      RETURN 'queued';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.fb_kds__can_operate(text)', 'public.fb_kds__actor()',
    'public.fb_kds__stations_json(text)', 'public.fb_kds__hotel_json(text)', 'public.fb_kds__print_json(text)',
    'public.fb_kds__sync_order(text)', 'public.fb_kds__apply(text, text, text)',
    'public.fb_order_items_kds_stamp()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RPC fb_kds_board — tickets do KDS
-- ═══════════════════════════════════════════════════════════════════
-- Ticket = (comanda, rodada de envio). Itens filtrados pelas estações
-- pedidas. Inclui tickets com algo na fila/em preparo/pronto e, para
-- desfazer, os entregues nos últimos p_recent_minutes.

CREATE OR REPLACE FUNCTION fb_kds_board(
  p_outlet_id text,
  p_stations text[] DEFAULT NULL,
  p_recent_minutes integer DEFAULT 15
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_outlet jsonb;
  v_tickets jsonb; v_counts jsonb;
  v_recent integer := LEAST(GREATEST(COALESCE(p_recent_minutes, 15), 0), 120);
  v_filter boolean := p_stations IS NOT NULL AND cardinality(p_stations) > 0;
BEGIN
  SELECT property_id, jsonb_build_object('id', id, 'name', name, 'kind', kind)
    INTO v_pid, v_outlet
    FROM fb_outlets WHERE id = p_outlet_id;
  IF v_pid IS NULL OR NOT fb_kds__can_operate(v_pid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  WITH it AS (
    SELECT oi.*, COALESCE(oi.fire_seq, 1) AS seq,
           COALESCE(oi.sent_at, oi.added_at) AS sent,
           fb_kds_state(oi.status, oi.started_at) AS st
      FROM fb_order_items oi
      JOIN fb_orders o ON o.id = oi.order_id
     WHERE o.outlet_id = p_outlet_id
       AND o.status <> 'cancelled'
       AND oi.status IN ('preparing', 'ready', 'served', 'cancelled')
       AND COALESCE(oi.sent_at, oi.added_at) >= now() - interval '18 hours'
       AND (oi.status <> 'cancelled' OR oi.sent_at IS NOT NULL)
       AND (NOT v_filter OR oi.station = ANY (p_stations))
  ), tk AS (
    SELECT order_id, seq, min(sent) AS sent_at,
           count(*) FILTER (WHERE st IN ('queued', 'cooking', 'ready')) AS n_active,
           count(*) FILTER (WHERE st = 'queued') AS n_queued,
           count(*) FILTER (WHERE st = 'ready') AS n_ready,
           max(served_at) AS last_served_at
      FROM it
     GROUP BY order_id, seq
    HAVING count(*) FILTER (WHERE st IN ('queued', 'cooking', 'ready')) > 0
        OR (count(*) FILTER (WHERE st = 'served') > 0
            AND max(served_at) >= now() - make_interval(mins => v_recent))
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'key', tk.order_id || ':' || tk.seq,
           'order_id', tk.order_id,
           'fire_seq', tk.seq,
           'number', o.number,
           'kind', CASE WHEN o.table_id IS NOT NULL THEN 'table'
                        WHEN o.number LIKE 'RS%' THEN 'room_service' ELSE 'counter' END,
           'table_number', t.number,
           'room_numbers', (SELECT array_agg(DISTINCT rm.number ORDER BY rm.number)
                              FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                             WHERE ri.reservation_id = o.reservation_id),
           'guest_name', o.guest_name,
           'guests_count', o.guests_count,
           'server_name', (SELECT name FROM profiles WHERE id = o.server_id),
           'order_notes', o.notes,
           'order_status', o.status,
           'sent_at', tk.sent_at,
           'last_served_at', tk.last_served_at,
           'state', CASE WHEN tk.n_active = 0 THEN 'served'
                         WHEN tk.n_ready = tk.n_active THEN 'ready'
                         WHEN tk.n_queued = tk.n_active THEN 'new'
                         ELSE 'cooking' END,
           'items', (SELECT jsonb_agg(jsonb_build_object(
                        'id', i.id, 'item_name', i.item_name, 'quantity', i.quantity,
                        'station', i.station, 'status', i.status, 'state', i.st,
                        'special_request', i.special_request,
                        'allergens', COALESCE(mi.allergens, ARRAY[]::text[]),
                        'sent_at', i.sent, 'started_at', i.started_at,
                        'ready_at', i.ready_at, 'served_at', i.served_at
                      ) ORDER BY i.station, i.added_at, i.id)
                       FROM it i LEFT JOIN fb_menu_items mi ON mi.id = i.menu_item_id
                      WHERE i.order_id = tk.order_id AND i.seq = tk.seq)
         ) ORDER BY (tk.n_active = 0), tk.sent_at, o.number), '[]'::jsonb)
    INTO v_tickets
    FROM tk
    JOIN fb_orders o ON o.id = tk.order_id
    LEFT JOIN fb_tables t ON t.id = o.table_id;

  -- Itens ativos por estação (sem filtro), para os chips de estação.
  SELECT COALESCE(jsonb_object_agg(station, n), '{}'::jsonb) INTO v_counts
    FROM (SELECT oi.station, count(*) AS n
            FROM fb_order_items oi JOIN fb_orders o ON o.id = oi.order_id
           WHERE o.outlet_id = p_outlet_id AND o.status <> 'cancelled'
             AND oi.status IN ('preparing', 'ready')
             AND COALESCE(oi.sent_at, oi.added_at) >= now() - interval '18 hours'
           GROUP BY oi.station) s;

  RETURN jsonb_build_object(
    'ok', true,
    'server_time', now(),
    'outlet', v_outlet,
    'stations', fb_kds__stations_json(p_outlet_id),
    'station_counts', v_counts,
    'tickets', v_tickets
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPCs de ação — item e ticket
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_kds_item_action(p_order_item_id text, p_action text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_order text; v_ostatus text; v_old text;
  v_actor text; v_new text; v_order_status text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('start', 'ready', 'serve', 'undo') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
  END IF;

  SELECT oi.property_id, oi.order_id, o.status, fb_kds_state(oi.status, oi.started_at)
    INTO v_pid, v_order, v_ostatus, v_old
    FROM fb_order_items oi JOIN fb_orders o ON o.id = oi.order_id
   WHERE oi.id = p_order_item_id;
  IF v_pid IS NULL OR NOT fb_kds__can_operate(v_pid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;
  IF v_ostatus = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_cancelled');
  END IF;

  v_actor := fb_kds__actor();
  v_new := fb_kds__apply(p_order_item_id, p_action, v_actor);
  IF v_new IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_transition', 'state', v_old);
  END IF;
  v_order_status := fb_kds__sync_order(v_order);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('fb.kds_item_updated', 'operations', v_pid, v_actor, user_role_for(v_pid), 'fb_order_item', p_order_item_id,
          jsonb_build_object('order_id', v_order, 'action', p_action, 'from', v_old, 'to', v_new));

  RETURN jsonb_build_object('ok', true, 'item_id', p_order_item_id, 'state', v_new, 'order_status', v_order_status);
END;
$$;

CREATE OR REPLACE FUNCTION fb_kds_ticket_action(
  p_order_id text,
  p_fire_seq integer,
  p_action text,
  p_stations text[] DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_ostatus text; v_actor text;
  v_top text; v_changed integer := 0; v_new text;
  v_order_status text; r record;
  v_filter boolean := p_stations IS NOT NULL AND cardinality(p_stations) > 0;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('start', 'ready', 'serve', 'undo') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
  END IF;

  SELECT property_id, status INTO v_pid, v_ostatus FROM fb_orders WHERE id = p_order_id;
  IF v_pid IS NULL OR NOT fb_kds__can_operate(v_pid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  IF v_ostatus = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_cancelled');
  END IF;

  -- Desfazer no ticket volta só os itens no estado mais avançado.
  IF p_action = 'undo' THEN
    SELECT st INTO v_top FROM (
      SELECT fb_kds_state(status, started_at) AS st
        FROM fb_order_items
       WHERE order_id = p_order_id AND COALESCE(fire_seq, 1) = COALESCE(p_fire_seq, 1)
         AND (NOT v_filter OR station = ANY (p_stations))
    ) s
    WHERE st IN ('served', 'ready', 'cooking')
    ORDER BY CASE st WHEN 'served' THEN 1 WHEN 'ready' THEN 2 ELSE 3 END
    LIMIT 1;
    IF v_top IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'nothing_to_undo');
    END IF;
  END IF;

  v_actor := fb_kds__actor();
  FOR r IN
    SELECT id, fb_kds_state(status, started_at) AS st
      FROM fb_order_items
     WHERE order_id = p_order_id AND COALESCE(fire_seq, 1) = COALESCE(p_fire_seq, 1)
       AND status IN ('preparing', 'ready', 'served')
       AND (NOT v_filter OR station = ANY (p_stations))
     ORDER BY added_at, id
  LOOP
    CONTINUE WHEN p_action = 'undo' AND r.st <> v_top;
    v_new := fb_kds__apply(r.id, p_action, v_actor);
    IF v_new IS NOT NULL THEN v_changed := v_changed + 1; END IF;
  END LOOP;

  IF v_changed = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_transition');
  END IF;
  v_order_status := fb_kds__sync_order(p_order_id);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('fb.kds_ticket_updated', 'operations', v_pid, v_actor, user_role_for(v_pid), 'fb_order', p_order_id,
          jsonb_build_object('fire_seq', COALESCE(p_fire_seq, 1), 'action', p_action,
                             'items', v_changed, 'stations', to_jsonb(p_stations)));

  RETURN jsonb_build_object('ok', true, 'changed', v_changed, 'order_status', v_order_status);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 8. Configuração — leitura (equipe) e gravação (owner/manager)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_kds_config(p_outlet_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_outlet jsonb;
BEGIN
  SELECT property_id, jsonb_build_object('id', id, 'name', name, 'kind', kind, 'service_charge_pct', service_charge_pct)
    INTO v_pid, v_outlet
    FROM fb_outlets WHERE id = p_outlet_id;
  IF v_pid IS NULL OR NOT fb_kds__can_operate(v_pid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'outlet', v_outlet,
    'stations', fb_kds__stations_json(p_outlet_id),
    'print', fb_kds__print_json(p_outlet_id),
    'hotel', fb_kds__hotel_json(v_pid),
    'can_edit', sec_is_trusted_backend() OR coalesce(user_role_for(v_pid), '') IN ('owner', 'manager')
  );
END;
$$;

CREATE OR REPLACE FUNCTION fb_kds_config_save(
  p_outlet_id text,
  p_stations jsonb DEFAULT NULL,
  p_print jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_actor text; s jsonb; v_n integer := 0;
  v_warn integer; v_late integer;
BEGIN
  SELECT property_id INTO v_pid FROM fb_outlets WHERE id = p_outlet_id;
  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) AND NOT sec_is_trusted_backend() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;
  PERFORM sec_require_role(v_pid, ARRAY['owner', 'manager']);
  v_actor := fb_kds__actor();

  IF p_stations IS NOT NULL THEN
    IF jsonb_typeof(p_stations) <> 'array' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_stations');
    END IF;
    FOR s IN SELECT * FROM jsonb_array_elements(p_stations) LOOP
      IF COALESCE(s->>'code', '') NOT IN ('kitchen', 'cold_kitchen', 'bar', 'wine_cellar', 'pastry') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_station_code', 'code', s->>'code');
      END IF;
      v_warn := COALESCE((s->>'sla_warn_minutes')::integer, (fb_kds__default_sla(s->>'code')).warn_minutes);
      v_late := COALESCE((s->>'sla_late_minutes')::integer, (fb_kds__default_sla(s->>'code')).late_minutes);
      IF v_warn < 1 OR v_late <= v_warn OR v_late > 480 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_sla', 'code', s->>'code');
      END IF;
      INSERT INTO fb_kds_stations (outlet_id, property_id, code, name, sla_warn_minutes, sla_late_minutes,
                                   printer_name, print_copies, auto_print, sort_order, active)
      VALUES (p_outlet_id, v_pid, s->>'code',
              left(COALESCE(NULLIF(trim(s->>'name'), ''), fb_kds__station_label(s->>'code')), 40),
              v_warn, v_late,
              NULLIF(left(trim(COALESCE(s->>'printer_name', '')), 80), ''),
              LEAST(GREATEST(COALESCE((s->>'print_copies')::integer, 1), 0), 5),
              COALESCE((s->>'auto_print')::boolean, true),
              COALESCE((s->>'sort_order')::integer, v_n),
              COALESCE((s->>'active')::boolean, true))
      ON CONFLICT (outlet_id, code) DO UPDATE SET
        name = EXCLUDED.name, sla_warn_minutes = EXCLUDED.sla_warn_minutes,
        sla_late_minutes = EXCLUDED.sla_late_minutes, printer_name = EXCLUDED.printer_name,
        print_copies = EXCLUDED.print_copies, auto_print = EXCLUDED.auto_print,
        sort_order = EXCLUDED.sort_order, active = EXCLUDED.active, updated_at = now();
      v_n := v_n + 1;
    END LOOP;
  END IF;

  IF p_print IS NOT NULL THEN
    IF jsonb_typeof(p_print) <> 'object' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_print');
    END IF;
    IF p_print ? 'paper_width_mm' AND (p_print->>'paper_width_mm') NOT IN ('58', '80') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_paper_width');
    END IF;
    IF p_print ? 'transport' AND (p_print->>'transport') NOT IN ('browser', 'escpos_serial', 'escpos_usb') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_transport');
    END IF;
    INSERT INTO fb_print_settings (outlet_id, property_id, updated_by) VALUES (p_outlet_id, v_pid, v_actor)
    ON CONFLICT (outlet_id) DO NOTHING;
    UPDATE fb_print_settings SET
      paper_width_mm     = COALESCE((p_print->>'paper_width_mm')::integer, paper_width_mm),
      header_text        = CASE WHEN p_print ? 'header_text' THEN NULLIF(left(trim(COALESCE(p_print->>'header_text', '')), 300), '') ELSE header_text END,
      footer_text        = CASE WHEN p_print ? 'footer_text' THEN NULLIF(left(trim(COALESCE(p_print->>'footer_text', '')), 300), '') ELSE footer_text END,
      show_legal_info    = COALESCE((p_print->>'show_legal_info')::boolean, show_legal_info),
      show_service_note  = COALESCE((p_print->>'show_service_note')::boolean, show_service_note),
      kitchen_auto_print = COALESCE((p_print->>'kitchen_auto_print')::boolean, kitchen_auto_print),
      bill_copies        = LEAST(GREATEST(COALESCE((p_print->>'bill_copies')::integer, bill_copies), 1), 5),
      receipt_copies     = LEAST(GREATEST(COALESCE((p_print->>'receipt_copies')::integer, receipt_copies), 1), 5),
      transport          = COALESCE(p_print->>'transport', transport),
      open_cash_drawer   = COALESCE((p_print->>'open_cash_drawer')::boolean, open_cash_drawer),
      updated_at = now(), updated_by = v_actor
    WHERE outlet_id = p_outlet_id;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('fb.kds_config_saved', 'operations', v_pid, v_actor, user_role_for(v_pid), 'fb_outlet', p_outlet_id,
          jsonb_build_object('stations', v_n, 'print', p_print IS NOT NULL));

  RETURN jsonb_build_object('ok', true, 'stations', fb_kds__stations_json(p_outlet_id),
                            'print', fb_kds__print_json(p_outlet_id));
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_value');
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 9. RPC fb_print_payload — dados para via de cozinha, pré-conta e recibo
-- ═══════════════════════════════════════════════════════════════════
-- p_kind: 'kitchen' (rodada p_fire_seq ou a última; p_station opcional),
--         'prebill' (conferência da mesa), 'receipt' (pagamento p_payment_id
--         ou o último). Registra fb.print_requested e devolve o nº da via.

CREATE OR REPLACE FUNCTION fb_print_payload(
  p_order_id text,
  p_kind text,
  p_fire_seq integer DEFAULT NULL,
  p_station text DEFAULT NULL,
  p_payment_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  o fb_orders%ROWTYPE;
  v_actor text; v_seq integer; v_copy integer;
  v_header jsonb; v_items jsonb; v_extra jsonb := '{}'::jsonb;
  v_pay jsonb; v_nfce jsonb;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('kitchen', 'prebill', 'receipt') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  SELECT * INTO o FROM fb_orders WHERE id = p_order_id;
  IF o.id IS NULL OR NOT fb_kds__can_operate(o.property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  v_header := jsonb_build_object(
    'id', o.id, 'number', o.number, 'status', o.status,
    'guests_count', o.guests_count, 'guest_name', o.guest_name, 'notes', o.notes,
    'opened_at', o.opened_at, 'sent_at', o.sent_at, 'closed_at', o.closed_at,
    'table_number', (SELECT number FROM fb_tables WHERE id = o.table_id),
    'room_numbers', (SELECT array_agg(DISTINCT rm.number ORDER BY rm.number)
                       FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                      WHERE ri.reservation_id = o.reservation_id),
    'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = o.reservation_id),
    'server_name', (SELECT name FROM profiles WHERE id = o.server_id),
    'subtotal', o.subtotal, 'service_charge', o.service_charge, 'discount', o.discount,
    'total', o.total, 'paid_amount', o.paid_amount, 'remaining', GREATEST(o.total - o.paid_amount, 0)
  );

  IF p_kind = 'kitchen' THEN
    v_seq := COALESCE(p_fire_seq, (SELECT max(fire_seq) FROM fb_order_items WHERE order_id = o.id));
    IF v_seq IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'nothing_sent');
    END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', oi.id, 'item_name', oi.item_name, 'quantity', oi.quantity,
             'station', oi.station, 'special_request', oi.special_request,
             'cancelled', oi.status = 'cancelled',
             'allergens', COALESCE(mi.allergens, ARRAY[]::text[])
           ) ORDER BY oi.station, oi.added_at, oi.id), '[]'::jsonb)
      INTO v_items
      FROM fb_order_items oi LEFT JOIN fb_menu_items mi ON mi.id = oi.menu_item_id
     WHERE oi.order_id = o.id AND COALESCE(oi.fire_seq, 1) = v_seq
       AND oi.status IN ('preparing', 'ready', 'served', 'cancelled')
       AND (oi.status <> 'cancelled' OR oi.sent_at IS NOT NULL)
       AND (p_station IS NULL OR oi.station = p_station);
    v_extra := jsonb_build_object('fire_seq', v_seq,
                                  'sent_at', (SELECT min(sent_at) FROM fb_order_items
                                               WHERE order_id = o.id AND fire_seq = v_seq));
  ELSE
    -- Conta: itens agrupados por nome + preço (cancelados fora).
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'item_name', item_name, 'unit_price', unit_price, 'quantity', qty, 'line_total', total
           ) ORDER BY first_added), '[]'::jsonb)
      INTO v_items
      FROM (SELECT item_name, unit_price, sum(quantity) AS qty, sum(line_total) AS total, min(added_at) AS first_added
              FROM fb_order_items WHERE order_id = o.id AND status <> 'cancelled'
             GROUP BY item_name, unit_price) g;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', p.id, 'amount', p.amount, 'method', p.method, 'payer_name', p.payer_name,
             'reference', p.reference, 'paid_at', p.paid_at,
             'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = p.reservation_id)
           ) ORDER BY p.paid_at), '[]'::jsonb)
      INTO v_pay
      FROM fb_order_payments p WHERE p.order_id = o.id;

    v_extra := jsonb_build_object(
      'payments', v_pay,
      'service_charge_pct', (SELECT service_charge_pct FROM fb_outlets WHERE id = o.outlet_id),
      'per_person', CASE WHEN o.guests_count > 1 THEN round(o.total / o.guests_count, 2) END
    );

    IF p_kind = 'receipt' THEN
      SELECT jsonb_build_object('id', p.id, 'amount', p.amount, 'method', p.method, 'payer_name', p.payer_name,
                                'reference', p.reference, 'paid_at', p.paid_at,
                                'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = p.reservation_id),
                                'paid_by', (SELECT name FROM profiles WHERE id = p.paid_by))
        INTO v_pay
        FROM fb_order_payments p
       WHERE p.order_id = o.id AND (p_payment_id IS NULL OR p.id = p_payment_id)
       ORDER BY p.paid_at DESC LIMIT 1;
      IF v_pay IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'payment_not_found');
      END IF;
      -- NFC-e da comanda (somente leitura do domínio fiscal).
      SELECT jsonb_build_object('doc_type', fi.doc_type, 'status', fi.status, 'provider_status', fi.provider_status,
                                'number', fi.nf_number, 'series', fi.nf_series, 'access_key', fi.access_key,
                                'qrcode_url', fi.qrcode_url, 'public_url', fi.public_url,
                                'environment', fi.environment, 'simulated', fi.simulated, 'issued_at', fi.issued_at)
        INTO v_nfce
        FROM fiscal_invoices fi
       WHERE fi.fb_order_id = o.id AND fi.doc_type = 'nfce' AND fi.status <> 'cancelled'
       ORDER BY fi.created_at DESC LIMIT 1;
      v_extra := v_extra || jsonb_build_object('payment', v_pay, 'nfce', v_nfce);
    END IF;
  END IF;

  SELECT count(*) + 1 INTO v_copy
    FROM event_log
   WHERE entity_type = 'fb_order' AND entity_id = o.id AND event_type = 'fb.print_requested'
     AND payload->>'kind' = p_kind
     AND (p_kind <> 'kitchen' OR (payload->>'fire_seq')::integer = v_seq);

  v_actor := fb_kds__actor();
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('fb.print_requested', 'operations', o.property_id, v_actor, user_role_for(o.property_id), 'fb_order', o.id,
          jsonb_build_object('kind', p_kind, 'fire_seq', v_seq, 'station', p_station,
                             'payment_id', v_pay->>'id', 'copy', v_copy));

  RETURN jsonb_build_object(
    'ok', true,
    'kind', p_kind,
    'copy_number', v_copy,
    'printed_at', now(),
    'printed_by', (SELECT name FROM profiles WHERE id = v_actor),
    'hotel', fb_kds__hotel_json(o.property_id),
    'outlet', (SELECT jsonb_build_object('id', id, 'name', name, 'kind', kind) FROM fb_outlets WHERE id = o.outlet_id),
    'print', fb_kds__print_json(o.outlet_id),
    'stations', fb_kds__stations_json(o.outlet_id),
    'order', v_header,
    'items', v_items
  ) || v_extra;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 10. Redefinições: envio à cozinha, status de item, detalhe da comanda
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_send_to_kitchen(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_status text; v_seq integer; v_count integer; v_actor text;
  v_stations text[];
BEGIN
  SELECT property_id, status INTO v_pid, v_status
    FROM fb_orders
   WHERE id = p_order_id
     AND property_id IN (SELECT property_id FROM user_property_ids());
  IF v_pid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  IF v_status IN ('closed', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_closed');
  END IF;

  SELECT COALESCE(max(fire_seq), 0) + 1 INTO v_seq FROM fb_order_items WHERE order_id = p_order_id;

  UPDATE fb_order_items
     SET status = 'preparing', fire_seq = v_seq, sent_at = now(), started_at = NULL
   WHERE order_id = p_order_id AND status = 'pending';
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count = 0 THEN
    RETURN jsonb_build_object('ok', true, 'items_sent', 0, 'fire_seq', NULL, 'stations', '[]'::jsonb);
  END IF;

  UPDATE fb_orders
     SET status = CASE WHEN status = 'open' THEN 'sent_to_kitchen' ELSE status END,
         sent_at = COALESCE(sent_at, now()), updated_at = now()
   WHERE id = p_order_id;
  PERFORM fb_kds__sync_order(p_order_id);

  SELECT array_agg(DISTINCT station ORDER BY station) INTO v_stations
    FROM fb_order_items WHERE order_id = p_order_id AND fire_seq = v_seq;

  v_actor := fb_kds__actor();
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('fb.kitchen_sent', 'operations', v_pid, v_actor, user_role_for(v_pid), 'fb_order', p_order_id,
          jsonb_build_object('fire_seq', v_seq, 'items', v_count, 'stations', to_jsonb(v_stations)));

  RETURN jsonb_build_object('ok', true, 'items_sent', v_count, 'fire_seq', v_seq,
                            'stations', to_jsonb(v_stations));
END;
$$;

CREATE OR REPLACE FUNCTION fb_mark_item_status(
  p_order_item_id text,
  p_status text -- 'preparing'|'ready'|'served'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order text;
BEGIN
  IF p_status NOT IN ('preparing', 'ready', 'served') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;

  UPDATE fb_order_items
     SET status     = p_status,
         served_at  = CASE WHEN p_status = 'served' THEN now() ELSE NULL END,
         ready_at   = CASE WHEN p_status IN ('ready', 'served') THEN COALESCE(ready_at, now()) ELSE NULL END,
         started_at = CASE WHEN p_status IN ('ready', 'served') THEN COALESCE(started_at, now()) ELSE started_at END,
         kds_updated_at = now(),
         kds_updated_by = fb_kds__actor()
   WHERE id = p_order_item_id
     AND status <> 'cancelled'
     AND property_id IN (SELECT property_id FROM user_property_ids())
  RETURNING order_id INTO v_order;

  IF v_order IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;
  PERFORM fb_kds__sync_order(v_order);

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION fb_get_order(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', o.id, 'number', o.number, 'status', o.status,
    'guests_count', o.guests_count, 'guest_name', o.guest_name,
    'reservation_id', o.reservation_id,
    'reservation', CASE WHEN o.reservation_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', r.id, 'confirmation_code', r.confirmation_code,
        'guest_name', g.full_name, 'check_out', r.check_out_date,
        'room_numbers', (SELECT array_agg(DISTINCT rm.number ORDER BY rm.number)
                           FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                          WHERE ri.reservation_id = r.id))
       FROM reservations r
       LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
       WHERE r.id = o.reservation_id) ELSE NULL END,
    'subtotal', o.subtotal, 'service_charge', o.service_charge,
    'discount', o.discount, 'total', o.total, 'paid_amount', o.paid_amount,
    'remaining', GREATEST(o.total - o.paid_amount, 0),
    'opened_at', o.opened_at, 'sent_at', o.sent_at, 'closed_at', o.closed_at,
    'notes', o.notes, 'payment_method', o.payment_method,
    'table', jsonb_build_object('id', t.id, 'number', t.number, 'location', t.location),
    'outlet', jsonb_build_object('id', ou.id, 'name', ou.name, 'service_charge_pct', ou.service_charge_pct),
    'server', jsonb_build_object('id', p.id, 'name', p.name),
    'items', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', oi.id, 'item_name', oi.item_name, 'unit_price', oi.unit_price,
        'quantity', oi.quantity, 'line_total', oi.line_total,
        'station', oi.station, 'status', oi.status,
        'kds_state', fb_kds_state(oi.status, oi.started_at),
        'fire_seq', oi.fire_seq,
        'special_request', oi.special_request,
        'added_at', oi.added_at, 'sent_at', oi.sent_at, 'started_at', oi.started_at,
        'ready_at', oi.ready_at, 'served_at', oi.served_at
      ) ORDER BY oi.added_at), '[]'::jsonb)
      FROM fb_order_items oi WHERE oi.order_id = o.id
    ),
    'payments', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', pay.id, 'amount', pay.amount, 'method', pay.method,
        'payer_name', pay.payer_name, 'reference', pay.reference,
        'paid_at', pay.paid_at,
        'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = pay.reservation_id)
      ) ORDER BY pay.paid_at), '[]'::jsonb)
      FROM fb_order_payments pay WHERE pay.order_id = o.id
    )
  )
  INTO v_order
  FROM fb_orders o
  LEFT JOIN fb_tables t ON t.id = o.table_id
  LEFT JOIN fb_outlets ou ON ou.id = o.outlet_id
  LEFT JOIN profiles p ON p.id = o.server_id
  WHERE o.id = p_order_id
    AND o.property_id IN (SELECT property_id FROM user_property_ids());

  IF v_order IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'order', v_order);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 11. Seed demo + reset
-- ═══════════════════════════════════════════════════════════════════
-- Idempotente. Comandas s126-* com tempos relativos a now(); re-rodar
-- re-carimba as que não foram fechadas/pagas (é o que o reset faz).

CREATE OR REPLACE FUNCTION fb_kds__seed_demo(p_property_id text DEFAULT 'hc-demo-01')
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fb_outlets WHERE id = 'fb-out-lume' AND property_id = p_property_id)
     OR NOT EXISTS (SELECT 1 FROM fb_outlets WHERE id = 'fb-out-mirante' AND property_id = p_property_id) THEN
    RETURN 0;
  END IF;

  INSERT INTO fb_kds_stations (id, outlet_id, property_id, code, name, sla_warn_minutes, sla_late_minutes,
                               printer_name, print_copies, auto_print, sort_order)
  VALUES
    ('kst-lume-kitchen', 'fb-out-lume', p_property_id, 'kitchen',      'Cozinha quente', 12, 20, 'Epson TM-T20X · Cozinha', 1, true, 1),
    ('kst-lume-cold',    'fb-out-lume', p_property_id, 'cold_kitchen', 'Garde manger',    8, 15, 'Epson TM-T20X · Cozinha', 1, true, 2),
    ('kst-lume-pastry',  'fb-out-lume', p_property_id, 'pastry',       'Sobremesas',      8, 15, 'Elgin i9 · Confeitaria',  1, true, 3),
    ('kst-lume-wine',    'fb-out-lume', p_property_id, 'wine_cellar',  'Adega',           5, 10, NULL,                      0, false, 4),
    ('kst-mira-bar',     'fb-out-mirante', p_property_id, 'bar',          'Bar',          5, 10, 'Elgin i9 · Bar',          1, true, 1),
    ('kst-mira-kitchen', 'fb-out-mirante', p_property_id, 'kitchen',      'Cozinha',     10, 18, 'Elgin i9 · Bar',          1, true, 2),
    ('kst-mira-cold',    'fb-out-mirante', p_property_id, 'cold_kitchen', 'Frios',        8, 15, 'Elgin i9 · Bar',          1, true, 3)
  ON CONFLICT DO NOTHING;

  INSERT INTO fb_print_settings (outlet_id, property_id, paper_width_mm, header_text, footer_text,
                                 show_legal_info, show_service_note, kitchen_auto_print,
                                 bill_copies, receipt_copies, transport, open_cash_drawer)
  VALUES
    ('fb-out-lume', p_property_id, 80, 'Lume · cozinha contemporânea brasileira',
     'Obrigado pela visita. Volte sempre ao Lume.', true, true, false, 1, 1, 'browser', false),
    ('fb-out-mirante', p_property_id, 58, 'Mirante · rooftop bar',
     'Beba com moderação.', true, true, false, 1, 2, 'browser', true)
  ON CONFLICT (outlet_id) DO NOTHING;

  -- Comandas (minutos atrás: aberta / enviada)
  INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count,
                         guest_name, reservation_id, status, notes, opened_at, sent_at)
  SELECT v.id, v.outlet, p_property_id, v.tbl, v.num, v.srv, v.pax, v.guest, v.res, v.st, v.notes,
         now() - make_interval(mins => v.opened), now() - make_interval(mins => v.sent)
  FROM (VALUES
    ('s126-ord-01', 'fb-out-lume',    'fb-tbl-lume-02', 'K101',  'pf-fb-rafael', 2, 'Marina Lopes',               NULL::text, 'sent_to_kitchen',  NULL::text, 7, 2),
    ('s126-ord-02', 'fb-out-lume',    'fb-tbl-lume-03', 'K102',  'pf-fb-clara',  4, 'Família Duarte (qto 204)',  NULL, 'sent_to_kitchen',  'Aniversário: trazer vela na sobremesa', 15, 14),
    ('s126-ord-03', 'fb-out-lume',    'fb-tbl-lume-09', 'K103',  'pf-fb-rafael', 2, 'Henrique Vasconcelos (qto 302)', NULL, 'partially_served', NULL, 55, 48),
    ('s126-ord-04', 'fb-out-lume',    'fb-tbl-lume-10', 'K104',  'pf-fb-clara',  3, 'Beatriz Nogueira',           NULL, 'sent_to_kitchen',  NULL, 20, 16),
    ('s126-ord-05', 'fb-out-lume',    'fb-tbl-lume-11', 'K105',  'pf-fb-rafael', 2, 'Paulo Teixeira',             NULL, 'served',           NULL, 40, 30),
    ('s126-ord-06', 'fb-out-lume',    NULL,             'RS901', NULL,           1, 'Room service · qto 301 · Eduardo', 's95-r-01', 'sent_to_kitchen', 'Pedido pelo portal do hóspede', 11, 11),
    ('s126-ord-07', 'fb-out-mirante', 'fb-tbl-mira-02', 'K201',  'pf-fb-tiago',  2, 'Camila Rocha',               NULL, 'sent_to_kitchen',  NULL, 4, 1),
    ('s126-ord-08', 'fb-out-mirante', 'fb-tbl-mira-05', 'K202',  'pf-fb-tiago',  4, 'Grupo Itaú BBA',             NULL, 'sent_to_kitchen',  'Mesa de negócios: servir tudo junto', 9, 7)
  ) AS v(id, outlet, tbl, num, srv, pax, guest, res, st, notes, opened, sent)
  ON CONFLICT (id) DO UPDATE SET
    status = EXCLUDED.status, opened_at = EXCLUDED.opened_at, sent_at = EXCLUDED.sent_at,
    closed_at = NULL, updated_at = now()
  WHERE fb_orders.status NOT IN ('closed', 'cancelled')
    AND NOT EXISTS (SELECT 1 FROM fb_order_payments p WHERE p.order_id = fb_orders.id);

  -- Itens: estado + minutos atrás (enviado / iniciado / pronto / servido)
  INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total,
                              station, status, special_request, added_by, added_at, fire_seq,
                              sent_at, started_at, ready_at, served_at)
  SELECT v.id, v.ord, v.mi, p_property_id, v.name, v.price, v.qty, v.price * v.qty,
         v.station, v.st, v.req, v.by, now() - make_interval(mins => v.sent + 1), v.seq,
         now() - make_interval(mins => v.sent),
         CASE WHEN v.started IS NULL THEN NULL ELSE now() - make_interval(mins => v.started) END,
         CASE WHEN v.ready IS NULL THEN NULL ELSE now() - make_interval(mins => v.ready) END,
         CASE WHEN v.served IS NULL THEN NULL ELSE now() - make_interval(mins => v.served) END
  FROM (VALUES
    -- K101 · novo (fila)
    ('s126-oi-01a', 's126-ord-01', 'fb-itm-lume-burrata',  'Burrata com mel trufado', 78.00, 1, 'cold_kitchen', 'preparing', 'sem rúcula', 'pf-fb-rafael', 1, 2, NULL::integer, NULL::integer, NULL::integer),
    ('s126-oi-01b', 's126-ord-01', 'fb-itm-lume-risoto',   'Risoto de funghi',        98.00, 1, 'kitchen',      'preparing', NULL,         'pf-fb-rafael', 1, 2, NULL, NULL, NULL),
    ('s126-oi-01c', 's126-ord-01', 'fb-itm-lume-linguini', 'Linguini ao vongole',    118.00, 1, 'kitchen',      'preparing', 'pimenta à parte', 'pf-fb-rafael', 1, 2, NULL, NULL, NULL),
    -- K102 · em preparo, perto do SLA
    ('s126-oi-02a', 's126-ord-02', 'fb-itm-lume-croqueta', 'Croquetas de bacalhau',   56.00, 2, 'kitchen',      'preparing', NULL,         'pf-fb-clara', 1, 14, 12, NULL, NULL),
    ('s126-oi-02b', 's126-ord-02', 'fb-itm-lume-anchio',   'Bife ancho 350g',        168.00, 1, 'kitchen',      'preparing', 'ponto mal passado', 'pf-fb-clara', 1, 14, 12, NULL, NULL),
    ('s126-oi-02c', 's126-ord-02', 'fb-itm-lume-bacalhau', 'Bacalhau confitado',     142.00, 1, 'kitchen',      'preparing', NULL,         'pf-fb-clara', 1, 14, 11, NULL, NULL),
    ('s126-oi-02d', 's126-ord-02', 'fb-itm-lume-carpaccio','Carpaccio de polvo',      92.00, 1, 'cold_kitchen', 'ready',     NULL,         'pf-fb-clara', 1, 14, 12, 3, NULL),
    -- K103 · rodada 1 servida, rodada 2 atrasada
    ('s126-oi-03a', 's126-ord-03', 'fb-itm-lume-tartar',   'Tartar de atum',          88.00, 1, 'cold_kitchen', 'served',    NULL,         'pf-fb-rafael', 1, 48, 46, 40, 38),
    ('s126-oi-03b', 's126-ord-03', 'fb-itm-lume-malbec',   'Malbec Catena Alta 2021',380.00, 1, 'wine_cellar',  'served',    NULL,         'pf-fb-rafael', 1, 48, 47, 46, 45),
    ('s126-oi-03c', 's126-ord-03', 'fb-itm-lume-polvo',    'Polvo grelhado',         138.00, 1, 'kitchen',      'preparing', 'alergia a castanhas', 'pf-fb-rafael', 2, 24, 21, NULL, NULL),
    ('s126-oi-03d', 's126-ord-03', 'fb-itm-lume-niquel',   'Robalo do dia',          128.00, 1, 'kitchen',      'ready',     NULL,         'pf-fb-rafael', 2, 24, 21, 4, NULL),
    -- K104 · tudo pronto, aguardando retirada
    ('s126-oi-04a', 's126-ord-04', 'fb-itm-lume-bacalhau', 'Bacalhau confitado',     142.00, 1, 'kitchen',      'ready',     NULL,         'pf-fb-clara', 1, 16, 15, 2, NULL),
    ('s126-oi-04b', 's126-ord-04', 'fb-itm-lume-risoto',   'Risoto de funghi',        98.00, 2, 'kitchen',      'ready',     'um sem parmesão', 'pf-fb-clara', 1, 16, 15, 2, NULL),
    ('s126-oi-04c', 's126-ord-04', 'fb-itm-lume-tabua',    'Tábua de queijos artesanais', 96.00, 1, 'cold_kitchen', 'ready', NULL,      'pf-fb-clara', 1, 16, 14, 5, NULL),
    -- K105 · entregue há pouco (aparece em "entregues" para desfazer)
    ('s126-oi-05a', 's126-ord-05', 'fb-itm-lume-anchio',   'Bife ancho 350g',        168.00, 1, 'kitchen',      'served',    'ao ponto',   'pf-fb-rafael', 1, 30, 28, 6, 4),
    ('s126-oi-05b', 's126-ord-05', 'fb-itm-lume-petit',    'Petit gâteau de chocolate', 42.00, 1, 'pastry',     'served',    NULL,         'pf-fb-rafael', 1, 30, 18, 6, 4),
    -- RS901 · room service do portal
    ('s126-oi-06a', 's126-ord-06', 'fb-itm-lume-risoto',   'Risoto de funghi',        98.00, 1, 'kitchen',      'preparing', NULL,         NULL, 1, 11, 8, NULL, NULL),
    ('s126-oi-06b', 's126-ord-06', 'fb-itm-lume-petit',    'Petit gâteau de chocolate', 42.00, 1, 'pastry',     'preparing', 'sorvete à parte', NULL, 1, 11, NULL, NULL, NULL),
    -- K201 · bar, novo
    ('s126-oi-07a', 's126-ord-07', 'fb-itm-mira-negroni',  'Negroni',                 42.00, 2, 'bar',          'preparing', NULL,         'pf-fb-tiago', 1, 1, NULL, NULL, NULL),
    ('s126-oi-07b', 's126-ord-07', 'fb-itm-mira-caipi',    'Caipirinha de lima',      32.00, 1, 'bar',          'preparing', 'pouco açúcar', 'pf-fb-tiago', 1, 1, NULL, NULL, NULL),
    -- K202 · bar em preparo (atenção) + cozinha na fila
    ('s126-oi-08a', 's126-ord-08', 'fb-itm-mira-old',      'Old Fashioned',           48.00, 2, 'bar',          'preparing', NULL,         'pf-fb-tiago', 1, 7, 5, NULL, NULL),
    ('s126-oi-08b', 's126-ord-08', 'fb-itm-mira-aperol',   'Aperol Spritz',           38.00, 2, 'bar',          'preparing', NULL,         'pf-fb-tiago', 1, 7, 5, NULL, NULL),
    ('s126-oi-08c', 's126-ord-08', 'fb-itm-mira-batata',   'Batata rústica',          28.00, 1, 'kitchen',      'preparing', NULL,         'pf-fb-tiago', 1, 7, NULL, NULL, NULL),
    ('s126-oi-08d', 's126-ord-08', 'fb-itm-mira-pastel',   'Pastel de queijo · 6 un', 38.00, 1, 'kitchen',      'preparing', NULL,         'pf-fb-tiago', 1, 7, NULL, NULL, NULL)
  ) AS v(id, ord, mi, name, price, qty, station, st, req, by, seq, sent, started, ready, served)
  ON CONFLICT (id) DO UPDATE SET
    status = EXCLUDED.status, fire_seq = EXCLUDED.fire_seq, added_at = EXCLUDED.added_at,
    sent_at = EXCLUDED.sent_at, started_at = EXCLUDED.started_at,
    ready_at = EXCLUDED.ready_at, served_at = EXCLUDED.served_at,
    cancelled_at = NULL, cancellation_reason = NULL
  WHERE NOT EXISTS (SELECT 1 FROM fb_orders o WHERE o.id = fb_order_items.order_id
                     AND (o.status IN ('closed', 'cancelled')
                          OR EXISTS (SELECT 1 FROM fb_order_payments p WHERE p.order_id = o.id)));

  UPDATE fb_tables SET status = 'occupied', updated_at = now()
   WHERE id IN (SELECT table_id FROM fb_orders
                 WHERE id LIKE 's126-ord-%' AND table_id IS NOT NULL
                   AND status NOT IN ('closed', 'cancelled'))
     AND status IN ('free', 'dirty');

  -- Totais (o trigger de 087 não roda quando o seed é aplicado em modo réplica).
  PERFORM fb_recalc_order_totals(id) FROM fb_orders WHERE id LIKE 's126-ord-%' AND status NOT IN ('closed', 'cancelled');

  SELECT count(*) INTO v_n FROM fb_orders WHERE id LIKE 's126-ord-%' AND property_id = p_property_id;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION fb_kds__seed_demo(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION fb_kds_demo_reset(p_outlet_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid text; v_n integer;
BEGIN
  SELECT property_id INTO v_pid FROM fb_outlets WHERE id = p_outlet_id;
  IF v_pid IS NULL OR NOT fb_kds__can_operate(v_pid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;
  PERFORM sec_require_role(v_pid, ARRAY['owner', 'manager']);
  IF NOT EXISTS (SELECT 1 FROM fb_orders WHERE id LIKE 's126-ord-%' AND property_id = v_pid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_demo_property');
  END IF;
  v_n := fb_kds__seed_demo(v_pid);
  RETURN jsonb_build_object('ok', true, 'orders', v_n);
END;
$$;

SELECT fb_kds__seed_demo('hc-demo-01');

-- ═══════════════════════════════════════════════════════════════════
-- 12. Grants + Realtime
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.fb_kds_board(text, text[], integer)',
    'public.fb_kds_item_action(text, text)',
    'public.fb_kds_ticket_action(text, integer, text, text[])',
    'public.fb_kds_config(text)',
    'public.fb_kds_config_save(text, jsonb, jsonb)',
    'public.fb_print_payload(text, text, integer, text, text)',
    'public.fb_kds_demo_reset(text)',
    'public.fb_send_to_kitchen(text)',
    'public.fb_mark_item_status(text, text)',
    'public.fb_get_order(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION fb_kds_state(text, timestamptz) TO authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'fb_order_items') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.fb_order_items;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'fb_orders') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.fb_orders;
    END IF;
  END IF;
END $$;

COMMIT;
