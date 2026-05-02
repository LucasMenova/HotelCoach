-- Migration 060: Sprint 14 — Housekeeping operations.
--
-- Adiciona o universo operacional de governanta + serviços de hóspede:
--   1. lost_and_found — objetos perdidos/achados pelos hóspedes
--   2. laundry_orders + laundry_items — ordens de lavanderia
--      (linho, toalha, hóspede)
--   3. housekeeping_tasks ganha photos_before/photos_after pra
--      auditoria visual + checklist_id pra link com checklist execution
--   4. RPCs operacionais:
--      · assign_housekeeping_task / start_task / complete_task
--      · housekeeping_kanban_view (group by status, priority, floor)
--      · create_lost_item, claim_lost_item, dispose_lost_item
--      · create_laundry_order, advance_laundry_status, complete_laundry_order

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Estende housekeeping_tasks
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE housekeeping_tasks
  ADD COLUMN IF NOT EXISTS photos_before text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS photos_after text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS checklist_execution_id text REFERENCES checklist_executions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_hk_tasks_kanban
  ON housekeeping_tasks (property_id, status, priority, scheduled_for);

-- ═══════════════════════════════════════════════════════════════════
-- 2. lost_and_found — objetos perdidos/achados
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS lost_and_found (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  -- Onde foi achado
  found_at_room_id text REFERENCES rooms(id) ON DELETE SET NULL,
  found_location text,                          -- "lobby", "restaurante", "área externa"
  found_at timestamptz NOT NULL DEFAULT now(),
  found_by text REFERENCES profiles(id) ON DELETE SET NULL,

  -- Item
  category text NOT NULL CHECK (category IN (
    'document',         -- passaporte, RG, doc identidade
    'electronics',      -- celular, fone, carregador, laptop
    'jewelry',          -- joia, bijuteria, relógio
    'clothing',         -- roupa, sapato
    'bag',              -- mala, mochila, bolsa
    'cosmetics',        -- maquiagem, perfume, escova
    'medication',       -- remédios — descarte rápido se não claimed
    'cash',             -- dinheiro
    'other'
  )),
  description text NOT NULL,
  photos text[] NOT NULL DEFAULT ARRAY[]::text[],

  -- Status do ciclo de vida
  status text NOT NULL DEFAULT 'found' CHECK (status IN (
    'found',         -- recém registrado, aguardando reclamar
    'claimed',       -- hóspede reclamou e levou
    'shipped',       -- enviado por correio (custos a pagar)
    'donated',       -- doado após período sem reclamação
    'disposed'       -- descartado (medicamentos vencidos, perecíveis)
  )),

  -- Hóspede que achou (se aplicável)
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  reservation_id text REFERENCES reservations(id) ON DELETE SET NULL,

  -- Quando foi reclamado/devolvido
  claimed_at timestamptz,
  claimed_by_name text,
  claimed_by_document text,                     -- documento apresentado pra retirar
  claimed_notes text,

  -- Quando foi enviado
  shipped_at timestamptz,
  shipping_tracking text,
  shipping_cost numeric(10, 2),

  -- Descarte/doação
  disposed_at timestamptz,
  disposed_reason text,

  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lost_found_property_status
  ON lost_and_found(property_id, status, found_at DESC);

ALTER TABLE lost_and_found ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lost_and_found_read ON lost_and_found;
CREATE POLICY lost_and_found_read ON lost_and_found
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS lost_and_found_write ON lost_and_found;
CREATE POLICY lost_and_found_write ON lost_and_found
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  ) WITH CHECK (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

DROP TRIGGER IF EXISTS lost_and_found_updated_at ON lost_and_found;
CREATE TRIGGER lost_and_found_updated_at
  BEFORE UPDATE ON lost_and_found
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 3. laundry_orders — ordens de lavanderia
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS laundry_orders (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  -- Tipo
  kind text NOT NULL CHECK (kind IN (
    'guest',         -- roupa do hóspede (cobra extra)
    'linen',         -- enxoval do hotel (lençol, fronha, edredom)
    'towel'          -- toalhas
  )),

  -- Origem
  room_id text REFERENCES rooms(id) ON DELETE SET NULL,
  reservation_id text REFERENCES reservations(id) ON DELETE SET NULL,
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,

  -- Vendor
  laundry_vendor text NOT NULL DEFAULT 'in_house' CHECK (laundry_vendor IN (
    'in_house',         -- lavanderia interna
    'outsourced'        -- terceirizada
  )),
  external_vendor_name text,                    -- só pra outsourced

  -- Status (kanban)
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued',          -- aguardando coleta
    'collected',       -- coletado, indo lavar
    'washing',         -- lavando
    'drying',          -- secando
    'folded',          -- dobrado, pronto pra entregar
    'delivered',       -- entregue ao quarto/hóspede
    'cancelled'
  )),

  -- Cobrança (se kind = 'guest')
  total_pieces integer NOT NULL DEFAULT 0,
  total_amount numeric(10, 2) NOT NULL DEFAULT 0,
  charge_to_folio boolean NOT NULL DEFAULT false,
  folio_id text REFERENCES folios(id) ON DELETE SET NULL,

  -- Timing
  requested_at timestamptz NOT NULL DEFAULT now(),
  collected_at timestamptz,
  expected_delivery timestamptz,
  delivered_at timestamptz,

  -- Quem
  requested_by text REFERENCES profiles(id) ON DELETE SET NULL,
  collected_by text REFERENCES profiles(id) ON DELETE SET NULL,
  delivered_by text REFERENCES profiles(id) ON DELETE SET NULL,

  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_laundry_orders_property_status
  ON laundry_orders(property_id, status, requested_at DESC);

ALTER TABLE laundry_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS laundry_orders_read ON laundry_orders;
CREATE POLICY laundry_orders_read ON laundry_orders
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS laundry_orders_write ON laundry_orders;
CREATE POLICY laundry_orders_write ON laundry_orders
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  ) WITH CHECK (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

DROP TRIGGER IF EXISTS laundry_orders_updated_at ON laundry_orders;
CREATE TRIGGER laundry_orders_updated_at
  BEFORE UPDATE ON laundry_orders
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 4. laundry_items — itens dentro de uma ordem
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS laundry_items (
  id text PRIMARY KEY,
  laundry_order_id text NOT NULL REFERENCES laundry_orders(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  description text NOT NULL,                    -- "camiseta", "lençol queen", "toalha banho"
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10, 2),
  total_price numeric(10, 2),

  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_laundry_items_order
  ON laundry_items(laundry_order_id);

ALTER TABLE laundry_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS laundry_items_read ON laundry_items;
CREATE POLICY laundry_items_read ON laundry_items
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS laundry_items_write ON laundry_items;
CREATE POLICY laundry_items_write ON laundry_items
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  ) WITH CHECK (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ═══════════════════════════════════════════════════════════════════
-- 5. RPC: assign_housekeeping_task
-- ═══════════════════════════════════════════════════════════════════

-- Drop existing pra evitar erro de mudança de parâmetro
DROP FUNCTION IF EXISTS assign_housekeeping_task(text, text);
DROP FUNCTION IF EXISTS complete_housekeeping_task(text, integer, text);

CREATE OR REPLACE FUNCTION assign_housekeeping_task(
  p_task_id text,
  p_staff_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task housekeeping_tasks%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_task FROM housekeeping_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_task.property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  UPDATE housekeeping_tasks
     SET assigned_to = p_staff_id,
         updated_at = now()
   WHERE id = p_task_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'housekeeping.assigned',
    v_task.property_id, v_caller,
    'housekeeping_task', p_task_id,
    jsonb_build_object('staff_id', p_staff_id, 'room_id', v_task.room_id)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION assign_housekeeping_task(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RPC: start_housekeeping_task
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION start_housekeeping_task(
  p_task_id text,
  p_photos_before text[] DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task housekeeping_tasks%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_task FROM housekeeping_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_task.property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_task.status NOT IN ('pending') THEN
    RAISE EXCEPTION 'task_invalid_status';
  END IF;

  UPDATE housekeeping_tasks
     SET status = 'in_progress',
         started_at = now(),
         photos_before = COALESCE(p_photos_before, photos_before),
         assigned_to = COALESCE(assigned_to, v_caller),
         updated_at = now()
   WHERE id = p_task_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'housekeeping.started',
    v_task.property_id, v_caller,
    'housekeeping_task', p_task_id,
    jsonb_build_object('room_id', v_task.room_id)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION start_housekeeping_task(text, text[]) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPC: complete_housekeeping_task — auto-bump room status: dirty → clean
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION complete_housekeeping_task(
  p_task_id text,
  p_photos_after text[] DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task housekeeping_tasks%ROWTYPE;
  v_caller text := auth.uid()::text;
  v_actual_minutes integer;
BEGIN
  SELECT * INTO v_task FROM housekeeping_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_task.property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_task.status NOT IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'task_already_completed';
  END IF;

  v_actual_minutes := CASE WHEN v_task.started_at IS NOT NULL
    THEN EXTRACT(EPOCH FROM (now() - v_task.started_at))::integer / 60
    ELSE NULL
  END;

  UPDATE housekeeping_tasks
     SET status = 'completed',
         completed_at = now(),
         photos_after = COALESCE(p_photos_after, photos_after),
         actual_minutes = v_actual_minutes,
         notes = COALESCE(p_notes, notes),
         updated_at = now()
   WHERE id = p_task_id;

  -- Auto-bump room status: dirty/checkout → clean (depois inspection)
  UPDATE rooms
     SET housekeeping_status = CASE
       WHEN housekeeping_status IN ('dirty', 'checkout') THEN 'clean'
       ELSE housekeeping_status
     END,
     updated_at = now()
   WHERE id = v_task.room_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'housekeeping.completed',
    v_task.property_id, v_caller,
    'housekeeping_task', p_task_id,
    jsonb_build_object(
      'room_id', v_task.room_id,
      'actual_minutes', v_actual_minutes,
      'estimated_minutes', v_task.estimated_minutes
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'actual_minutes', v_actual_minutes,
    'estimated_minutes', v_task.estimated_minutes
  );
END;
$$;

GRANT EXECUTE ON FUNCTION complete_housekeeping_task(text, text[], text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 8. RPC: housekeeping_kanban_view — agrupado por status
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION housekeeping_kanban_view(
  p_property_id text,
  p_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'date', p_date,
    'tasks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ht.id,
        'kind', ht.kind,
        'status', ht.status,
        'priority', ht.priority,
        'room_id', ht.room_id,
        'room_number', r.number,
        'room_floor', r.floor,
        'assigned_to', ht.assigned_to,
        'assigned_to_name', p.name,
        'scheduled_for', ht.scheduled_for,
        'estimated_minutes', ht.estimated_minutes,
        'started_at', ht.started_at,
        'completed_at', ht.completed_at,
        'actual_minutes', ht.actual_minutes,
        'photos_before', ht.photos_before,
        'photos_after', ht.photos_after,
        'notes', ht.notes
      ) ORDER BY
        CASE ht.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
        ht.scheduled_for)
      FROM housekeeping_tasks ht
      LEFT JOIN rooms r ON r.id = ht.room_id
      LEFT JOIN profiles p ON p.id = ht.assigned_to
      WHERE ht.property_id = p_property_id
        AND ht.scheduled_for::date = p_date
    ), '[]'::jsonb),
    'summary', jsonb_build_object(
      'pending', COALESCE((SELECT COUNT(*) FROM housekeeping_tasks WHERE property_id = p_property_id
        AND scheduled_for::date = p_date AND status = 'pending'), 0),
      'in_progress', COALESCE((SELECT COUNT(*) FROM housekeeping_tasks WHERE property_id = p_property_id
        AND scheduled_for::date = p_date AND status = 'in_progress'), 0),
      'completed', COALESCE((SELECT COUNT(*) FROM housekeeping_tasks WHERE property_id = p_property_id
        AND scheduled_for::date = p_date AND status = 'completed'), 0),
      'urgent', COALESCE((SELECT COUNT(*) FROM housekeeping_tasks WHERE property_id = p_property_id
        AND scheduled_for::date = p_date AND priority = 'urgent' AND status != 'completed'), 0)
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION housekeeping_kanban_view(text, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 9. RPC: claim_lost_item
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION claim_lost_item(
  p_item_id text,
  p_claimed_by_name text,
  p_claimed_by_document text,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item lost_and_found%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_item FROM lost_and_found WHERE id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_item.property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_item.status NOT IN ('found') THEN
    RAISE EXCEPTION 'item_already_settled';
  END IF;

  UPDATE lost_and_found
     SET status = 'claimed',
         claimed_at = now(),
         claimed_by_name = p_claimed_by_name,
         claimed_by_document = p_claimed_by_document,
         claimed_notes = p_notes,
         updated_at = now()
   WHERE id = p_item_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'lost_found.claimed',
    v_item.property_id, v_caller,
    'lost_item', p_item_id,
    jsonb_build_object('claimed_by_name', p_claimed_by_name, 'category', v_item.category)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION claim_lost_item(text, text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 10. RPC: dispose_lost_item
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION dispose_lost_item(
  p_item_id text,
  p_disposition text,                          -- 'donated' | 'disposed' | 'shipped'
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item lost_and_found%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  IF p_disposition NOT IN ('donated', 'disposed', 'shipped') THEN
    RAISE EXCEPTION 'invalid_disposition';
  END IF;

  SELECT * INTO v_item FROM lost_and_found WHERE id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_item.property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_item.status NOT IN ('found') THEN
    RAISE EXCEPTION 'item_already_settled';
  END IF;

  UPDATE lost_and_found
     SET status = p_disposition,
         disposed_at = now(),
         disposed_reason = p_reason,
         updated_at = now()
   WHERE id = p_item_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'lost_found.disposed',
    v_item.property_id, v_caller,
    'lost_item', p_item_id,
    jsonb_build_object('disposition', p_disposition, 'reason', p_reason)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION dispose_lost_item(text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 11. RPC: advance_laundry_status
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION advance_laundry_status(
  p_order_id text,
  p_new_status text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order laundry_orders%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  IF p_new_status NOT IN ('queued', 'collected', 'washing', 'drying', 'folded', 'delivered', 'cancelled') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;

  SELECT * INTO v_order FROM laundry_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_order.property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  UPDATE laundry_orders
     SET status = p_new_status,
         collected_at = CASE WHEN p_new_status = 'collected' AND collected_at IS NULL
                             THEN now() ELSE collected_at END,
         delivered_at = CASE WHEN p_new_status = 'delivered' AND delivered_at IS NULL
                             THEN now() ELSE delivered_at END,
         collected_by = CASE WHEN p_new_status = 'collected' AND collected_by IS NULL
                             THEN v_caller ELSE collected_by END,
         delivered_by = CASE WHEN p_new_status = 'delivered' AND delivered_by IS NULL
                             THEN v_caller ELSE delivered_by END,
         updated_at = now()
   WHERE id = p_order_id;

  -- Se chegou em 'delivered' e charge_to_folio + folio_id, posta no folio
  IF p_new_status = 'delivered'
     AND v_order.charge_to_folio = true
     AND v_order.folio_id IS NOT NULL
     AND v_order.kind = 'guest'
     AND v_order.total_amount > 0 THEN
    INSERT INTO folio_items (
      id, folio_id, property_id, kind, description, amount,
      quantity, unit_price, tax_amount, posted_at, fiscal_status, metadata
    ) VALUES (
      'fi_laundry_' || replace(gen_random_uuid()::text, '-', ''),
      v_order.folio_id, v_order.property_id, 'laundry',
      'Lavanderia · ' || v_order.total_pieces || ' peças', v_order.total_amount,
      1, v_order.total_amount, 0, now(), 'pending',
      jsonb_build_object('laundry_order_id', p_order_id)
    );
  END IF;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'laundry.status_changed',
    v_order.property_id, v_caller,
    'laundry_order', p_order_id,
    jsonb_build_object('new_status', p_new_status, 'kind', v_order.kind)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION advance_laundry_status(text, text) TO authenticated;

COMMIT;
