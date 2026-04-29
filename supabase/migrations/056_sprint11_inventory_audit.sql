-- Migration 056: Sprint 11 — Inventário & auditoria UI.
--
-- Adiciona:
--   1. room_blocks — bloqueios de UH com motivo + período (vs rooms.status
--      out_of_order que é só estado atual sem histórico)
--   2. RPC block_room / unblock_room
--   3. RPC move_all_guests_in_room — cenário evento: coordenadora muda
--      todos os 3 hóspedes do quarto X pro Y de uma vez
--   4. RPC housekeeping_discrepancy — lista quartos checkout do dia que
--      governança precisa confirmar saída física (anti-fraude "esqueci
--      algo no quarto e voltei")
--   5. RPC yearly_occupancy_map — matriz 365d × rooms pra view calendário
--   6. RPC rooming_list — view consolidada do dia
--   7. RPC audit_log_search — query no event_log com filtros

BEGIN;

-- ─── 1. Room blocks ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS room_blocks (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,

  start_date date NOT NULL,
  end_date date NOT NULL,

  kind text NOT NULL CHECK (kind IN (
    'maintenance',     -- pintura, troca de algo, manutenção pesada
    'event',           -- bloqueio pra festa de colaboradores
    'technical',       -- "manga" pra emergência
    'owner_use',       -- proprietário/cortesia
    'long_renovation', -- reforma
    'other'
  )),
  reason text NOT NULL,
  notes text,

  status text NOT NULL DEFAULT 'active' CHECK (status IN (
    'active', 'released'
  )),
  released_at timestamptz,
  released_by text REFERENCES profiles(id) ON DELETE SET NULL,
  released_reason text,

  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),

  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_room_blocks_room
  ON room_blocks (room_id, status, start_date);
CREATE INDEX IF NOT EXISTS idx_room_blocks_property_active
  ON room_blocks (property_id, status, start_date)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_room_blocks_dates
  ON room_blocks USING gist (room_id, daterange(start_date, end_date, '[]'))
  WHERE status = 'active';

ALTER TABLE room_blocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS room_blocks_rls ON room_blocks;
CREATE POLICY room_blocks_rls ON room_blocks FOR ALL USING (
  property_id IN (SELECT property_id FROM user_property_ids())
);

-- RPC block_room
CREATE OR REPLACE FUNCTION block_room(
  p_room_id text,
  p_start_date date,
  p_end_date date,
  p_kind text,
  p_reason text,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_user_id text;
  v_id text;
BEGIN
  SELECT property_id INTO v_property_id FROM rooms WHERE id = p_room_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'end_date < start_date' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;

  -- Verifica overlap com reservas ativas no período
  IF EXISTS (
    SELECT 1 FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.room_id = p_room_id
      AND r.status IN ('confirmed', 'checked_in')
      AND ri.check_in_date <= p_end_date
      AND ri.check_out_date > p_start_date
  ) THEN
    RAISE EXCEPTION 'room_has_active_reservations' USING ERRCODE = '22023';
  END IF;

  v_user_id := auth.uid()::text;
  v_id := 'rb-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO room_blocks (
    id, property_id, room_id, start_date, end_date,
    kind, reason, notes, created_by
  ) VALUES (
    v_id, v_property_id, p_room_id, p_start_date, p_end_date,
    p_kind, trim(p_reason), p_notes, v_user_id
  );

  -- Marca o room como out_of_service se o bloqueio começa hoje ou já
  IF p_start_date <= CURRENT_DATE THEN
    UPDATE rooms SET status = 'out_of_order',
                     housekeeping_status = 'out_of_service',
                     updated_at = now()
    WHERE id = p_room_id;
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('room.blocked', 'operations', v_property_id, v_user_id,
          'room_block', v_id,
          jsonb_build_object(
            'roomId', p_room_id,
            'kind', p_kind,
            'reason', p_reason,
            'startDate', p_start_date,
            'endDate', p_end_date
          ));

  RETURN jsonb_build_object('ok', true, 'block_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION block_room(text, date, date, text, text, text) TO authenticated;

-- RPC unblock_room
CREATE OR REPLACE FUNCTION unblock_room(
  p_block_id text,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_block room_blocks%ROWTYPE;
  v_user_id text;
BEGIN
  SELECT * INTO v_block FROM room_blocks WHERE id = p_block_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'block_not_found');
  END IF;
  IF v_block.status = 'released' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_released');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_block.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE room_blocks
  SET status = 'released',
      released_at = now(),
      released_by = v_user_id,
      released_reason = p_reason,
      updated_at = now()
  WHERE id = p_block_id;

  -- Se não há outros bloqueios ativos pra este room, libera o status
  IF NOT EXISTS (
    SELECT 1 FROM room_blocks
    WHERE room_id = v_block.room_id AND status = 'active'
      AND start_date <= CURRENT_DATE AND end_date >= CURRENT_DATE
      AND id <> p_block_id
  ) THEN
    UPDATE rooms SET status = 'available',
                     housekeeping_status = 'dirty',
                     updated_at = now()
    WHERE id = v_block.room_id AND status = 'out_of_order';
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('room.unblocked', 'operations', v_block.property_id, v_user_id,
          'room_block', p_block_id,
          jsonb_build_object('roomId', v_block.room_id, 'reason', p_reason));

  RETURN jsonb_build_object('ok', true, 'block_id', p_block_id);
END;
$$;

GRANT EXECUTE ON FUNCTION unblock_room(text, text) TO authenticated;

-- ─── 2. Move all guests in room ─────────────────────────────────────
-- Cenário evento: 3 pessoas no quarto 305, coordenadora pede pra ir todos
-- pro 405. Em vez de fazer 3 move_reservation_room separados.

CREATE OR REPLACE FUNCTION move_all_guests_in_room(
  p_from_room_id text,
  p_to_room_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_user_id text;
  v_moved_count integer := 0;
  v_item record;
BEGIN
  SELECT property_id INTO v_property_id FROM rooms WHERE id = p_from_room_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'from_room_not_found');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM rooms WHERE id = p_to_room_id AND property_id = v_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'to_room_not_found_or_cross_property');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  -- Move cada reservation_item ativa do from → to
  FOR v_item IN
    SELECT ri.id, ri.reservation_id
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.room_id = p_from_room_id
      AND r.status IN ('confirmed', 'checked_in')
  LOOP
    -- Reusa move_reservation_room que já valida EXCLUDE constraint
    PERFORM move_reservation_room(v_item.id, p_to_room_id);
    v_moved_count := v_moved_count + 1;
  END LOOP;

  -- Atualiza status físico dos quartos
  IF v_moved_count > 0 THEN
    UPDATE rooms SET status = 'available', updated_at = now()
    WHERE id = p_from_room_id AND status = 'occupied';

    UPDATE rooms SET status = 'occupied', updated_at = now()
    WHERE id = p_to_room_id;
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('room.bulk_moved', 'operations', v_property_id, v_user_id,
          'room', p_from_room_id,
          jsonb_build_object(
            'fromRoomId', p_from_room_id,
            'toRoomId', p_to_room_id,
            'movedCount', v_moved_count
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'from_room_id', p_from_room_id,
    'to_room_id', p_to_room_id,
    'moved_count', v_moved_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION move_all_guests_in_room(text, text) TO authenticated;

-- ─── 3. Housekeeping discrepancy ────────────────────────────────────
-- Lista quartos com checkout no dia que governança precisa verificar
-- fisicamente — anti-fraude "esqueci algo e voltei pro quarto".

CREATE OR REPLACE FUNCTION housekeeping_discrepancy(
  p_property_id text,
  p_audit_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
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
    'reservation_id', r.id,
    'confirmation_code', r.confirmation_code,
    'guest_name', g.full_name,
    'room_id', ri.room_id,
    'room_number', rm.number,
    'check_out_date', ri.check_out_date,
    'check_out_time', r.checked_out_at,
    'housekeeping_status', rm.housekeeping_status,
    'verified', rm.housekeeping_status IN ('clean', 'inspected', 'dirty')
  ) ORDER BY rm.number)
  INTO v_result
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  JOIN rooms rm ON rm.id = ri.room_id
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE ri.property_id = p_property_id
    AND ri.check_out_date = p_audit_date
    AND r.status = 'checked_out';

  RETURN jsonb_build_object(
    'ok', true,
    'audit_date', p_audit_date,
    'rooms', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION housekeeping_discrepancy(text, date) TO authenticated;

-- ─── 4. Yearly occupancy map ────────────────────────────────────────
-- Matriz {room_id: {date: status}} pra um ano. Status:
--   'available' | 'reserved' | 'occupied' | 'blocked' | 'dirty'
-- Volume: 365 dias × N rooms. Pra hotel com 30 quartos = 10.950 cells.

CREATE OR REPLACE FUNCTION yearly_occupancy_map(
  p_property_id text,
  p_year integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year integer;
  v_start date;
  v_end date;
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_year := COALESCE(p_year, EXTRACT(YEAR FROM CURRENT_DATE)::integer);
  v_start := make_date(v_year, 1, 1);
  v_end := make_date(v_year, 12, 31);

  -- Pra cada room+dia, decide qual status tem prioridade:
  -- block > occupied > reserved > available
  WITH days AS (
    SELECT generate_series(v_start, v_end, '1 day'::interval)::date AS d
  ),
  room_list AS (
    SELECT id, number FROM rooms
    WHERE property_id = p_property_id AND active = true
    ORDER BY number
  ),
  occupations AS (
    SELECT ri.room_id, generate_series(ri.check_in_date, ri.check_out_date - 1, '1 day'::interval)::date AS d,
           CASE r.status
             WHEN 'checked_in' THEN 'occupied'
             WHEN 'confirmed' THEN 'reserved'
             ELSE 'reserved'
           END AS status
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = p_property_id
      AND ri.room_id IS NOT NULL
      AND r.status IN ('confirmed', 'checked_in', 'checked_out')
      AND ri.check_in_date <= v_end
      AND ri.check_out_date > v_start
  ),
  blocks AS (
    SELECT rb.room_id, generate_series(rb.start_date, rb.end_date, '1 day'::interval)::date AS d
    FROM room_blocks rb
    WHERE rb.property_id = p_property_id AND rb.status = 'active'
      AND rb.start_date <= v_end AND rb.end_date >= v_start
  ),
  cells AS (
    SELECT
      r.id AS room_id,
      r.number AS room_number,
      d.d AS day,
      CASE
        WHEN EXISTS (SELECT 1 FROM blocks b WHERE b.room_id = r.id AND b.d = d.d) THEN 'blocked'
        ELSE COALESCE(
          (SELECT o.status FROM occupations o WHERE o.room_id = r.id AND o.d = d.d LIMIT 1),
          'available'
        )
      END AS status
    FROM room_list r
    CROSS JOIN days d
  )
  SELECT jsonb_agg(jsonb_build_object(
    'room_id', room_id,
    'room_number', room_number,
    'cells', cells_arr
  ) ORDER BY room_number)
  INTO v_result
  FROM (
    SELECT room_id, room_number,
           jsonb_agg(jsonb_build_object('d', day, 's', status) ORDER BY day) AS cells_arr
    FROM cells
    GROUP BY room_id, room_number
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'year', v_year,
    'start_date', v_start,
    'end_date', v_end,
    'rooms', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION yearly_occupancy_map(text, integer) TO authenticated;

-- ─── 5. Rooming list ────────────────────────────────────────────────
-- View consolidada do dia: quartos ocupados, chegadas, saídas

CREATE OR REPLACE FUNCTION rooming_list(
  p_property_id text,
  p_target_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_in_house jsonb;
  v_arrivals jsonb;
  v_departures jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- In-house: hóspedes hospedados hoje (checked_in & dates ok)
  SELECT jsonb_agg(jsonb_build_object(
    'reservation_id', r.id,
    'confirmation_code', r.confirmation_code,
    'guest_name', CASE WHEN g.is_incognito THEN '— oculto —' ELSE g.full_name END,
    'is_habitue', g.is_habitue,
    'is_incognito', g.is_incognito,
    'room_number', rm.number,
    'room_type', rt.name,
    'check_in_date', ri.check_in_date,
    'check_out_date', ri.check_out_date,
    'adults', ri.adults,
    'children', ri.children,
    'special_requests', r.special_requests
  ) ORDER BY rm.number)
  INTO v_in_house
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  JOIN rooms rm ON rm.id = ri.room_id
  LEFT JOIN room_types rt ON rt.id = ri.room_type_id
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE ri.property_id = p_property_id
    AND r.status = 'checked_in'
    AND ri.check_in_date <= p_target_date
    AND ri.check_out_date > p_target_date;

  -- Arrivals: chegadas no dia
  SELECT jsonb_agg(jsonb_build_object(
    'reservation_id', r.id,
    'confirmation_code', r.confirmation_code,
    'guest_name', CASE WHEN g.is_incognito THEN '— oculto —' ELSE g.full_name END,
    'is_habitue', g.is_habitue,
    'guest_phone', g.phone,
    'room_number', rm.number,
    'room_type', rt.name,
    'check_in_date', ri.check_in_date,
    'check_out_date', ri.check_out_date,
    'arrival_time_estimate', r.arrival_time_estimate,
    'adults', ri.adults,
    'children', ri.children,
    'has_pre_checkin', EXISTS (
      SELECT 1 FROM reservation_pre_checkin_data WHERE reservation_id = r.id AND status IN ('submitted', 'approved')
    ),
    'special_requests', r.special_requests
  ) ORDER BY r.arrival_time_estimate, rm.number)
  INTO v_arrivals
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  LEFT JOIN rooms rm ON rm.id = ri.room_id
  LEFT JOIN room_types rt ON rt.id = ri.room_type_id
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date = p_target_date
    AND r.status IN ('confirmed', 'checked_in');

  -- Departures: saídas previstas
  SELECT jsonb_agg(jsonb_build_object(
    'reservation_id', r.id,
    'confirmation_code', r.confirmation_code,
    'guest_name', CASE WHEN g.is_incognito THEN '— oculto —' ELSE g.full_name END,
    'guest_phone', g.phone,
    'room_number', rm.number,
    'check_in_date', ri.check_in_date,
    'check_out_date', ri.check_out_date,
    'has_balance', EXISTS (
      SELECT 1 FROM folios f WHERE f.reservation_id = r.id AND f.balance > 0
    ),
    'balance', (SELECT COALESCE(SUM(f.balance), 0) FROM folios f WHERE f.reservation_id = r.id)
  ) ORDER BY rm.number)
  INTO v_departures
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  LEFT JOIN rooms rm ON rm.id = ri.room_id
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE ri.property_id = p_property_id
    AND ri.check_out_date = p_target_date
    AND r.status IN ('checked_in', 'checked_out');

  RETURN jsonb_build_object(
    'ok', true,
    'date', p_target_date,
    'in_house', COALESCE(v_in_house, '[]'::jsonb),
    'arrivals', COALESCE(v_arrivals, '[]'::jsonb),
    'departures', COALESCE(v_departures, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION rooming_list(text, date) TO authenticated;

-- ─── 6. Audit log search ─────────────────────────────────────────────
-- Query no event_log com filtros pra UI de auditoria

CREATE OR REPLACE FUNCTION audit_log_search(
  p_property_id text,
  p_event_type text DEFAULT NULL,
  p_entity_type text DEFAULT NULL,
  p_entity_id text DEFAULT NULL,
  p_actor_id text DEFAULT NULL,
  p_from_date timestamptz DEFAULT NULL,
  p_to_date timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS jsonb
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
    'id', e.id,
    'event_type', e.event_type,
    'source_service', e.source_service,
    'actor_id', e.actor_id,
    'actor_name', p.full_name,
    'actor_role', e.actor_role,
    'entity_type', e.entity_type,
    'entity_id', e.entity_id,
    'payload', e.payload,
    'created_at', e.created_at
  ) ORDER BY e.created_at DESC)
  INTO v_result
  FROM (
    SELECT * FROM event_log
    WHERE property_id = p_property_id
      AND (p_event_type IS NULL OR event_type = p_event_type)
      AND (p_entity_type IS NULL OR entity_type = p_entity_type)
      AND (p_entity_id IS NULL OR entity_id = p_entity_id)
      AND (p_actor_id IS NULL OR actor_id = p_actor_id)
      AND (p_from_date IS NULL OR created_at >= p_from_date)
      AND (p_to_date IS NULL OR created_at <= p_to_date)
    ORDER BY created_at DESC
    LIMIT p_limit
  ) e
  LEFT JOIN profiles p ON p.id = e.actor_id;

  RETURN jsonb_build_object(
    'ok', true,
    'events', COALESCE(v_result, '[]'::jsonb),
    'count', jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION audit_log_search(text, text, text, text, text, timestamptz, timestamptz, integer) TO authenticated;

-- Realtime
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE room_blocks;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END;
$$;

COMMIT;
