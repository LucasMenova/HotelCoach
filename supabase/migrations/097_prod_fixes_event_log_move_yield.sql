-- Migration 097: fixes pra 3 bugs reportados em prod (Lucas, 04/05/2026)
--
-- 1) event_log: 14 RPCs legacy (057/058/060) inseriam com colunas
--    `target_type` / `target_id` (não existem) + id 'evt_xxx' (UUID)
--    + sem source_service. Resultado: confirmar/cancelar grupo,
--    aplicar promo, housekeeping ops, etc — tudo quebrava em prod.
--    Não recriaremos as 14 RPCs (custo alto, risco maior). Em vez
--    disso adicionamos compat layer na tabela.
--
-- 2) move_all_guests_in_room: rejeitava troca pra quarto de outro
--    tipo. Mas o caso de uso é exatamente upgrade/troca emergencial
--    em block ou problema mecânico. Reescrevemos pra permitir.
--
-- 3) yield_apply_suggestion: decided_by gravava auth.uid() (UUID)
--    mas FK aponta pra profiles(id) que tem formato 'prof_xxx'.
--    Resolve via lookup profiles WHERE auth_user_id = auth.uid().

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- FIX 1 · event_log compat layer
-- ═══════════════════════════════════════════════════════════════════

-- 1a) id passa a ser TEXT pra aceitar 'evt_xxx' das RPCs legacy
--     UUIDs antigos preservados como string (formato compatível).
ALTER TABLE event_log ALTER COLUMN id DROP DEFAULT;
ALTER TABLE event_log ALTER COLUMN id TYPE TEXT USING id::text;
ALTER TABLE event_log ALTER COLUMN id SET DEFAULT
  'evt_' || replace(gen_random_uuid()::text, '-', '');

-- 1b) source_service ganha default pra RPCs legacy que não passam
ALTER TABLE event_log ALTER COLUMN source_service SET DEFAULT 'platform';
ALTER TABLE event_log ALTER COLUMN source_service DROP NOT NULL;

-- 1c) Colunas alias target_type / target_id (espelham entity_*)
ALTER TABLE event_log
  ADD COLUMN IF NOT EXISTS target_type TEXT,
  ADD COLUMN IF NOT EXISTS target_id TEXT;

-- 1d) Trigger BEFORE INSERT sincroniza alias ↔ canonical
--     - se RPC legacy passar target_*, copia pra entity_*
--     - se RPC moderna passar entity_*, copia pra target_*
--     - se source_service ausente, default 'platform'
CREATE OR REPLACE FUNCTION event_log_sync_target_aliases()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.entity_type IS NULL AND NEW.target_type IS NOT NULL THEN
    NEW.entity_type := NEW.target_type;
  END IF;
  IF NEW.entity_id IS NULL AND NEW.target_id IS NOT NULL THEN
    NEW.entity_id := NEW.target_id;
  END IF;
  IF NEW.target_type IS NULL AND NEW.entity_type IS NOT NULL THEN
    NEW.target_type := NEW.entity_type;
  END IF;
  IF NEW.target_id IS NULL AND NEW.entity_id IS NOT NULL THEN
    NEW.target_id := NEW.entity_id;
  END IF;
  IF NEW.source_service IS NULL THEN
    NEW.source_service := 'platform';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS event_log_target_alias_sync ON event_log;
CREATE TRIGGER event_log_target_alias_sync
  BEFORE INSERT ON event_log
  FOR EACH ROW EXECUTE FUNCTION event_log_sync_target_aliases();

-- 1e) Backfill: registros antigos. event_log tem trigger append-only
--     então pulamos UPDATE retroativo. Frontend lê via entity_* (canonical),
--     não precisa de backfill em target_*.

-- ═══════════════════════════════════════════════════════════════════
-- FIX 2 · move_all_guests_in_room permite troca de tipo
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS move_all_guests_in_room(text, text);

CREATE OR REPLACE FUNCTION move_all_guests_in_room(
  p_from_room_id text,
  p_to_room_id   text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_user_id     text;
  v_moved_count integer := 0;
  v_item        record;
  v_new_type    text;
  v_to_status   text;
BEGIN
  SELECT property_id INTO v_property_id FROM rooms WHERE id = p_from_room_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'from_room_not_found');
  END IF;

  SELECT room_type_id, status INTO v_new_type, v_to_status
    FROM rooms WHERE id = p_to_room_id AND property_id = v_property_id;
  IF v_new_type IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'to_room_not_found_or_cross_property');
  END IF;

  IF v_to_status IN ('maintenance', 'out_of_order') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'destination_unavailable');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  -- UPDATE direto: bypass do type check de move_reservation_room.
  -- Caso de uso é upgrade/troca emergencial — realinhamos room_type_id
  -- ao novo quarto pra preservar consistência tarifária downstream.
  FOR v_item IN
    SELECT ri.id, ri.reservation_id
      FROM reservation_items ri
      JOIN reservations r ON r.id = ri.reservation_id
     WHERE ri.room_id = p_from_room_id
       AND r.status IN ('confirmed', 'checked_in')
  LOOP
    UPDATE reservation_items
       SET room_id      = p_to_room_id,
           room_type_id = v_new_type,
           status       = CASE WHEN status = 'pending' THEN 'assigned' ELSE status END
     WHERE id = v_item.id;
    v_moved_count := v_moved_count + 1;
  END LOOP;

  IF v_moved_count > 0 THEN
    UPDATE rooms SET status = 'available', updated_at = now()
     WHERE id = p_from_room_id AND status = 'occupied';
    UPDATE rooms SET status = 'occupied', updated_at = now()
     WHERE id = p_to_room_id;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id,
                         entity_type, entity_id, payload)
  VALUES ('room.bulk_moved', 'operations', v_property_id, v_user_id,
          'room', p_from_room_id,
          jsonb_build_object(
            'fromRoomId', p_from_room_id,
            'toRoomId', p_to_room_id,
            'movedCount', v_moved_count,
            'allowedTypeChange', true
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

-- ═══════════════════════════════════════════════════════════════════
-- FIX 3 · yield_apply_suggestion FK decided_by
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS yield_apply_suggestion(text, date, text, numeric);

CREATE OR REPLACE FUNCTION yield_apply_suggestion(
  p_property_id  text,
  p_rate_date    date,
  p_room_type_id text,
  p_new_price    numeric
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor_profile text;
  v_actor_uid     text := auth.uid()::text;
  v_avg_old       numeric;
  v_multiplier    numeric;
  v_updated       integer := 0;
BEGIN
  -- decided_by tem FK pra profiles(id) — formato 'prof_xxx'
  -- auth.uid() retorna o auth.users(id) UUID — incompatível.
  SELECT id INTO v_actor_profile
    FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_new_price IS NULL OR p_new_price <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_price');
  END IF;

  SELECT AVG(price)::numeric(14, 2) INTO v_avg_old
    FROM rates
   WHERE property_id = p_property_id
     AND date = p_rate_date
     AND room_type_id = p_room_type_id;

  IF v_avg_old IS NULL OR v_avg_old = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_rates_to_update');
  END IF;

  v_multiplier := p_new_price / v_avg_old;

  UPDATE rates
     SET price      = ROUND(price * v_multiplier, 2),
         updated_at = now()
   WHERE property_id  = p_property_id
     AND date         = p_rate_date
     AND room_type_id = p_room_type_id
     AND stop_sell    = false;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO rate_suggestion_log (
    property_id, rate_date, room_type_id,
    previous_price, suggested_price, applied_price,
    decision, decided_by, decided_at
  ) VALUES (
    p_property_id, p_rate_date, p_room_type_id,
    v_avg_old, p_new_price, p_new_price,
    'applied', v_actor_profile, now()  -- profiles(id) ou NULL (FK ON DELETE SET NULL)
  );

  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'yield.suggestion_applied', 'platform',
    v_actor_uid, 'manager',
    'rate', p_room_type_id,
    jsonb_build_object(
      'date', p_rate_date,
      'room_type_id', p_room_type_id,
      'previous_avg_price', v_avg_old,
      'new_avg_price', p_new_price,
      'multiplier', v_multiplier,
      'rates_updated', v_updated
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'rates_updated', v_updated,
    'multiplier', v_multiplier
  );
END;
$$;

GRANT EXECUTE ON FUNCTION yield_apply_suggestion(text, date, text, numeric) TO authenticated;

COMMIT;
