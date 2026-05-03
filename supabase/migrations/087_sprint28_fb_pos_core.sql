-- Migration 087: Sprint 28 — F&B POS core (Parte 1).
--
-- Estrutura para outlets (pontos de venda), mesas, cardápio, comandas.
-- Lançamento no folio + split bill + transferência fica para Sprint 29.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. fb_outlets — pontos de venda dentro do hotel
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_outlets (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('restaurant', 'bar', 'room_service', 'breakfast', 'pool_bar', 'cafe')),
  description     text,
  active          boolean NOT NULL DEFAULT true,
  opens_at        time,
  closes_at       time,
  service_charge_pct numeric(5,2) NOT NULL DEFAULT 10.00, -- 10% gorjeta opcional padrão BR
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fb_outlets_property ON fb_outlets(property_id);

ALTER TABLE fb_outlets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_outlets_read ON fb_outlets;
CREATE POLICY fb_outlets_read ON fb_outlets FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_outlets_write ON fb_outlets;
CREATE POLICY fb_outlets_write ON fb_outlets FOR ALL
  USING (EXISTS (SELECT 1 FROM property_memberships pm WHERE pm.auth_user_id = auth.uid()
    AND pm.property_id = fb_outlets.property_id AND pm.role IN ('owner', 'manager')))
  WITH CHECK (EXISTS (SELECT 1 FROM property_memberships pm WHERE pm.auth_user_id = auth.uid()
    AND pm.property_id = fb_outlets.property_id AND pm.role IN ('owner', 'manager')));

-- ═══════════════════════════════════════════════════════════════════
-- 2. fb_tables — mesas físicas por outlet
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_tables (
  id              text PRIMARY KEY,
  outlet_id       text NOT NULL REFERENCES fb_outlets(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  number          text NOT NULL,
  capacity        integer NOT NULL DEFAULT 2 CHECK (capacity > 0),
  location        text, -- 'salão', 'varanda', 'jardim', 'balcão'
  status          text NOT NULL DEFAULT 'free'
                  CHECK (status IN ('free', 'occupied', 'reserved', 'dirty', 'out_of_service')),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, number)
);

CREATE INDEX IF NOT EXISTS idx_fb_tables_outlet ON fb_tables(outlet_id);
CREATE INDEX IF NOT EXISTS idx_fb_tables_status ON fb_tables(outlet_id, status);

ALTER TABLE fb_tables ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_tables_read ON fb_tables;
CREATE POLICY fb_tables_read ON fb_tables FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_tables_write ON fb_tables;
CREATE POLICY fb_tables_write ON fb_tables FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 3. fb_categories — categorias do cardápio
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_categories (
  id              text PRIMARY KEY,
  outlet_id       text NOT NULL REFERENCES fb_outlets(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  sort_order      integer NOT NULL DEFAULT 0,
  kind            text NOT NULL DEFAULT 'food'
                  CHECK (kind IN ('food', 'beverage', 'wine', 'cocktail', 'beer', 'dessert', 'other')),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fb_categories_outlet ON fb_categories(outlet_id, sort_order);

ALTER TABLE fb_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_categories_read ON fb_categories;
CREATE POLICY fb_categories_read ON fb_categories FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_categories_write ON fb_categories;
CREATE POLICY fb_categories_write ON fb_categories FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 4. fb_menu_items — itens do cardápio
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_menu_items (
  id              text PRIMARY KEY,
  outlet_id       text NOT NULL REFERENCES fb_outlets(id) ON DELETE CASCADE,
  category_id     text NOT NULL REFERENCES fb_categories(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text,
  price           numeric(10,2) NOT NULL CHECK (price >= 0),
  cost            numeric(10,2), -- CMV pra Sprint 30 (relatórios)
  prep_minutes    integer DEFAULT 15,
  station         text NOT NULL DEFAULT 'kitchen'
                  CHECK (station IN ('kitchen', 'cold_kitchen', 'bar', 'wine_cellar', 'pastry')),
  allergens       text[] DEFAULT ARRAY[]::text[], -- ['gluten','lactose','nuts','shellfish']
  is_signature    boolean NOT NULL DEFAULT false,
  available       boolean NOT NULL DEFAULT true,
  photo_url       text,
  sort_order      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fb_menu_items_outlet ON fb_menu_items(outlet_id);
CREATE INDEX IF NOT EXISTS idx_fb_menu_items_category ON fb_menu_items(category_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_fb_menu_items_available ON fb_menu_items(outlet_id) WHERE available = true;

ALTER TABLE fb_menu_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_menu_items_read ON fb_menu_items;
CREATE POLICY fb_menu_items_read ON fb_menu_items FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_menu_items_write ON fb_menu_items;
CREATE POLICY fb_menu_items_write ON fb_menu_items FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 5. fb_orders — comandas
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_orders (
  id              text PRIMARY KEY,
  outlet_id       text NOT NULL REFERENCES fb_outlets(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  table_id        text REFERENCES fb_tables(id) ON DELETE SET NULL,
  number          text NOT NULL, -- número da comanda (visível ao staff)
  server_id       text REFERENCES profiles(id), -- garçom que abriu
  guests_count    integer NOT NULL DEFAULT 1 CHECK (guests_count > 0),
  reservation_id  text REFERENCES reservations(id), -- preenchido se for hóspede in-house
  guest_name      text, -- pra walk-in passante
  status          text NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open', 'sent_to_kitchen', 'partially_served', 'served', 'closed', 'cancelled')),
  subtotal        numeric(12,2) NOT NULL DEFAULT 0,
  service_charge  numeric(12,2) NOT NULL DEFAULT 0, -- 10% gorjeta opcional
  discount        numeric(12,2) NOT NULL DEFAULT 0,
  total           numeric(12,2) NOT NULL DEFAULT 0,
  payment_method  text CHECK (payment_method IN ('charge_to_room', 'cash', 'card_credit', 'card_debit', 'pix', 'voucher')),
  -- charge_to_room = lança no folio da reserva (Sprint 29)
  -- demais métodos = pagamento direto, registra mas não toca folio
  notes           text,
  opened_at       timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz, -- quando enviado pra cozinha
  closed_at       timestamptz,
  cancelled_at    timestamptz,
  cancellation_reason text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, number)
);

CREATE INDEX IF NOT EXISTS idx_fb_orders_outlet ON fb_orders(outlet_id);
CREATE INDEX IF NOT EXISTS idx_fb_orders_table ON fb_orders(table_id);
CREATE INDEX IF NOT EXISTS idx_fb_orders_server ON fb_orders(server_id);
CREATE INDEX IF NOT EXISTS idx_fb_orders_open ON fb_orders(outlet_id) WHERE status IN ('open','sent_to_kitchen','partially_served','served');
CREATE INDEX IF NOT EXISTS idx_fb_orders_reservation ON fb_orders(reservation_id);

ALTER TABLE fb_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_orders_read ON fb_orders;
CREATE POLICY fb_orders_read ON fb_orders FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_orders_write ON fb_orders;
CREATE POLICY fb_orders_write ON fb_orders FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 6. fb_order_items — itens dentro da comanda
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_order_items (
  id              text PRIMARY KEY,
  order_id        text NOT NULL REFERENCES fb_orders(id) ON DELETE CASCADE,
  menu_item_id    text NOT NULL REFERENCES fb_menu_items(id) ON DELETE RESTRICT,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  -- snapshot do nome/preço no momento (relatórios sobrevivem mudança no menu)
  item_name       text NOT NULL,
  unit_price      numeric(10,2) NOT NULL,
  quantity        integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  line_total      numeric(12,2) NOT NULL,
  station         text NOT NULL DEFAULT 'kitchen',
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'preparing', 'ready', 'served', 'cancelled')),
  special_request text, -- "sem cebola", "ponto da carne: mal passado"
  added_by        text REFERENCES profiles(id),
  added_at        timestamptz NOT NULL DEFAULT now(),
  served_at       timestamptz,
  cancelled_at    timestamptz,
  cancellation_reason text
);

CREATE INDEX IF NOT EXISTS idx_fb_order_items_order ON fb_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_fb_order_items_status ON fb_order_items(status);

ALTER TABLE fb_order_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_order_items_read ON fb_order_items;
CREATE POLICY fb_order_items_read ON fb_order_items FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_order_items_write ON fb_order_items;
CREATE POLICY fb_order_items_write ON fb_order_items FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 7. Trigger: atualizar totais da comanda quando itens mudam
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_recalc_order_totals(p_order_id text)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_subtotal numeric(12,2);
  v_outlet text;
  v_pct numeric(5,2);
  v_discount numeric(12,2);
BEGIN
  SELECT outlet_id, discount INTO v_outlet, v_discount FROM fb_orders WHERE id = p_order_id;

  SELECT COALESCE(SUM(line_total), 0)::numeric(12,2) INTO v_subtotal
  FROM fb_order_items
  WHERE order_id = p_order_id AND status != 'cancelled';

  SELECT service_charge_pct INTO v_pct FROM fb_outlets WHERE id = v_outlet;

  UPDATE fb_orders
  SET subtotal = v_subtotal,
      service_charge = ROUND(v_subtotal * COALESCE(v_pct, 10) / 100, 2),
      total = ROUND(v_subtotal + (v_subtotal * COALESCE(v_pct, 10) / 100) - COALESCE(v_discount, 0), 2),
      updated_at = now()
  WHERE id = p_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION fb_order_items_after_change()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fb_recalc_order_totals(COALESCE(NEW.order_id, OLD.order_id));
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_fb_order_items_recalc ON fb_order_items;
CREATE TRIGGER trg_fb_order_items_recalc
  AFTER INSERT OR UPDATE OR DELETE ON fb_order_items
  FOR EACH ROW EXECUTE FUNCTION fb_order_items_after_change();

-- ═══════════════════════════════════════════════════════════════════
-- RPCS
-- ═══════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────
-- fb_list_outlets — lista outlets ativos da property
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_list_outlets(p_property_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text;
  v_result jsonb;
BEGIN
  v_pid := COALESCE(p_property_id, (SELECT property_id FROM user_property_ids() LIMIT 1));
  IF v_pid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_property');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', o.id, 'name', o.name, 'kind', o.kind,
    'description', o.description, 'opens_at', o.opens_at, 'closes_at', o.closes_at,
    'service_charge_pct', o.service_charge_pct,
    'tables_total', (SELECT COUNT(*) FROM fb_tables WHERE outlet_id = o.id AND active = true),
    'tables_occupied', (SELECT COUNT(*) FROM fb_tables WHERE outlet_id = o.id AND status = 'occupied'),
    'open_orders', (SELECT COUNT(*) FROM fb_orders WHERE outlet_id = o.id AND status IN ('open','sent_to_kitchen','partially_served','served')),
    'revenue_today', COALESCE((SELECT SUM(total) FROM fb_orders WHERE outlet_id = o.id AND status = 'closed' AND closed_at::date = CURRENT_DATE), 0)
  ) ORDER BY o.name)
  INTO v_result
  FROM fb_outlets o
  WHERE o.property_id = v_pid AND o.active = true;

  RETURN jsonb_build_object('ok', true, 'outlets', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION fb_list_outlets(text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_list_tables — mesas de um outlet com status
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_list_tables(p_outlet_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fb_outlets WHERE id = p_outlet_id
    AND property_id IN (SELECT property_id FROM user_property_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', t.id, 'number', t.number, 'capacity', t.capacity,
    'location', t.location, 'status', t.status,
    'open_order', (
      SELECT jsonb_build_object('id', o.id, 'number', o.number, 'guests_count', o.guests_count,
        'opened_at', o.opened_at, 'total', o.total, 'guest_name', o.guest_name,
        'server_name', (SELECT name FROM profiles WHERE id = o.server_id))
      FROM fb_orders o
      WHERE o.table_id = t.id
        AND o.status IN ('open','sent_to_kitchen','partially_served','served')
      LIMIT 1
    )
  ) ORDER BY t.number)
  INTO v_result
  FROM fb_tables t
  WHERE t.outlet_id = p_outlet_id AND t.active = true;

  RETURN jsonb_build_object('ok', true, 'tables', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION fb_list_tables(text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_get_menu — cardápio agrupado por categoria
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_get_menu(p_outlet_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fb_outlets WHERE id = p_outlet_id
    AND property_id IN (SELECT property_id FROM user_property_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'kind', c.kind, 'sort_order', c.sort_order,
    'items', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'description', m.description,
        'price', m.price, 'station', m.station, 'prep_minutes', m.prep_minutes,
        'allergens', m.allergens, 'is_signature', m.is_signature,
        'available', m.available, 'photo_url', m.photo_url
      ) ORDER BY m.sort_order, m.name), '[]'::jsonb)
      FROM fb_menu_items m WHERE m.category_id = c.id
    )
  ) ORDER BY c.sort_order, c.name)
  INTO v_result
  FROM fb_categories c
  WHERE c.outlet_id = p_outlet_id AND c.active = true;

  RETURN jsonb_build_object('ok', true, 'menu', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION fb_get_menu(text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_open_order — abre comanda numa mesa
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_open_order(
  p_table_id text,
  p_guests_count integer DEFAULT 1,
  p_guest_name text DEFAULT NULL,
  p_reservation_id text DEFAULT NULL,
  p_server_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_outlet text; v_property text; v_status text;
  v_order_id text; v_number text; v_server text;
BEGIN
  -- valida mesa
  SELECT t.outlet_id, t.property_id, t.status
  INTO v_outlet, v_property, v_status
  FROM fb_tables t
  WHERE t.id = p_table_id
    AND t.property_id IN (SELECT property_id FROM user_property_ids());

  IF v_outlet IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'table_not_found');
  END IF;
  IF v_status = 'occupied' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'table_already_occupied');
  END IF;
  IF v_status = 'out_of_service' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'table_out_of_service');
  END IF;

  -- número sequencial diário por outlet
  SELECT 'C' || LPAD((COUNT(*) + 1)::text, 4, '0') INTO v_number
  FROM fb_orders
  WHERE outlet_id = v_outlet AND opened_at::date = CURRENT_DATE;

  v_order_id := 'fb-ord-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  v_server := COALESCE(p_server_id, (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1));

  INSERT INTO fb_orders (
    id, outlet_id, property_id, table_id, number,
    server_id, guests_count, reservation_id, guest_name, status
  ) VALUES (
    v_order_id, v_outlet, v_property, p_table_id, v_number,
    v_server, p_guests_count, p_reservation_id, p_guest_name, 'open'
  );

  UPDATE fb_tables SET status = 'occupied', updated_at = now() WHERE id = p_table_id;

  RETURN jsonb_build_object('ok', true, 'order_id', v_order_id, 'number', v_number);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_open_order(text, integer, text, text, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_add_item — adiciona item à comanda
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_add_item(
  p_order_id text,
  p_menu_item_id text,
  p_quantity integer DEFAULT 1,
  p_special_request text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text; v_order_status text;
  v_item_name text; v_price numeric(10,2); v_station text;
  v_oi_id text; v_actor text;
BEGIN
  SELECT o.property_id, o.status INTO v_property, v_order_status
  FROM fb_orders o
  WHERE o.id = p_order_id
    AND o.property_id IN (SELECT property_id FROM user_property_ids());

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  IF v_order_status NOT IN ('open', 'sent_to_kitchen', 'partially_served', 'served') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_closed');
  END IF;

  SELECT name, price, station INTO v_item_name, v_price, v_station
  FROM fb_menu_items
  WHERE id = p_menu_item_id AND available = true;

  IF v_item_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_available');
  END IF;

  v_oi_id := 'fb-oi-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  INSERT INTO fb_order_items (
    id, order_id, menu_item_id, property_id,
    item_name, unit_price, quantity, line_total,
    station, status, special_request, added_by
  ) VALUES (
    v_oi_id, p_order_id, p_menu_item_id, v_property,
    v_item_name, v_price, p_quantity, v_price * p_quantity,
    v_station, 'pending', p_special_request, v_actor
  );

  RETURN jsonb_build_object('ok', true, 'order_item_id', v_oi_id);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_add_item(text, text, integer, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_remove_item — cancela item (não deleta, marca status)
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_remove_item(
  p_order_item_id text,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text; v_status text;
BEGIN
  SELECT property_id, status INTO v_property, v_status
  FROM fb_order_items
  WHERE id = p_order_item_id
    AND property_id IN (SELECT property_id FROM user_property_ids());

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;
  IF v_status = 'served' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_served');
  END IF;

  UPDATE fb_order_items
  SET status = 'cancelled', cancelled_at = now(), cancellation_reason = p_reason
  WHERE id = p_order_item_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_remove_item(text, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_send_to_kitchen — marca comanda como enviada (status pra cozinha)
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_send_to_kitchen(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE fb_orders
  SET status = CASE WHEN status = 'open' THEN 'sent_to_kitchen' ELSE status END,
      sent_at = COALESCE(sent_at, now()),
      updated_at = now()
  WHERE id = p_order_id
    AND property_id IN (SELECT property_id FROM user_property_ids());

  UPDATE fb_order_items
  SET status = 'preparing'
  WHERE order_id = p_order_id AND status = 'pending';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_send_to_kitchen(text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_mark_item_status — atualiza status individual do item
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_mark_item_status(
  p_order_item_id text,
  p_status text -- 'preparing'|'ready'|'served'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_status NOT IN ('preparing','ready','served') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;

  UPDATE fb_order_items
  SET status = p_status,
      served_at = CASE WHEN p_status = 'served' THEN now() ELSE served_at END
  WHERE id = p_order_item_id
    AND property_id IN (SELECT property_id FROM user_property_ids());

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_mark_item_status(text, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_get_order — detalhe completo da comanda (com itens)
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_get_order(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', o.id, 'number', o.number, 'status', o.status,
    'guests_count', o.guests_count, 'guest_name', o.guest_name,
    'reservation_id', o.reservation_id,
    'subtotal', o.subtotal, 'service_charge', o.service_charge,
    'discount', o.discount, 'total', o.total,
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
        'special_request', oi.special_request,
        'added_at', oi.added_at, 'served_at', oi.served_at
      ) ORDER BY oi.added_at), '[]'::jsonb)
      FROM fb_order_items oi WHERE oi.order_id = o.id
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

GRANT EXECUTE ON FUNCTION fb_get_order(text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_outlet_dashboard — KPIs do outlet
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_outlet_dashboard(p_outlet_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text; v_today date := CURRENT_DATE;
  v_revenue numeric; v_orders integer; v_avg_ticket numeric;
  v_open integer; v_tables_total integer; v_tables_occupied integer;
  v_top_items jsonb;
BEGIN
  SELECT property_id INTO v_property FROM fb_outlets WHERE id = p_outlet_id;
  IF v_property IS NULL OR v_property NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT COALESCE(SUM(total), 0)::numeric(12,2), COUNT(*)::integer
  INTO v_revenue, v_orders
  FROM fb_orders WHERE outlet_id = p_outlet_id AND status = 'closed' AND closed_at::date = v_today;

  v_avg_ticket := CASE WHEN v_orders > 0 THEN ROUND(v_revenue / v_orders, 2) ELSE 0 END;

  SELECT COUNT(*)::integer INTO v_open
  FROM fb_orders WHERE outlet_id = p_outlet_id
    AND status IN ('open','sent_to_kitchen','partially_served','served');

  SELECT
    COUNT(*) FILTER (WHERE active = true),
    COUNT(*) FILTER (WHERE active = true AND status = 'occupied')
  INTO v_tables_total, v_tables_occupied
  FROM fb_tables WHERE outlet_id = p_outlet_id;

  SELECT jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'revenue', revenue))
  INTO v_top_items
  FROM (
    SELECT oi.item_name AS name, SUM(oi.quantity)::integer AS qty,
           SUM(oi.line_total)::numeric(12,2) AS revenue
    FROM fb_order_items oi
    JOIN fb_orders o ON o.id = oi.order_id
    WHERE o.outlet_id = p_outlet_id
      AND o.opened_at >= CURRENT_DATE - 7
      AND oi.status != 'cancelled'
    GROUP BY oi.item_name
    ORDER BY revenue DESC
    LIMIT 5
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'revenue_today', v_revenue,
    'orders_today', v_orders,
    'avg_ticket_today', v_avg_ticket,
    'open_orders', v_open,
    'tables_total', v_tables_total,
    'tables_occupied', v_tables_occupied,
    'occupancy_pct', CASE WHEN v_tables_total > 0
                          THEN ROUND(v_tables_occupied::numeric / v_tables_total * 100, 1)
                          ELSE 0 END,
    'top_items_7d', COALESCE(v_top_items, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fb_outlet_dashboard(text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────
-- fb_list_open_orders — comandas abertas (mesa, garçom, total)
-- ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fb_list_open_orders(p_outlet_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fb_outlets WHERE id = p_outlet_id
    AND property_id IN (SELECT property_id FROM user_property_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', o.id, 'number', o.number, 'status', o.status,
    'guests_count', o.guests_count, 'guest_name', o.guest_name,
    'subtotal', o.subtotal, 'total', o.total,
    'opened_at', o.opened_at,
    'minutes_open', EXTRACT(EPOCH FROM (now() - o.opened_at)) / 60,
    'table_number', (SELECT number FROM fb_tables WHERE id = o.table_id),
    'server_name', (SELECT name FROM profiles WHERE id = o.server_id),
    'items_count', (SELECT COUNT(*) FROM fb_order_items WHERE order_id = o.id AND status != 'cancelled')
  ) ORDER BY o.opened_at DESC)
  INTO v_result
  FROM fb_orders o
  WHERE o.outlet_id = p_outlet_id
    AND o.status IN ('open','sent_to_kitchen','partially_served','served');

  RETURN jsonb_build_object('ok', true, 'orders', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION fb_list_open_orders(text) TO authenticated;

COMMIT;
