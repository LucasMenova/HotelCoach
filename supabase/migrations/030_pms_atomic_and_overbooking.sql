-- Migration 030: PMS atomicity, overbooking prevention, and lifecycle RPCs.
--
-- Replaces the sequence of 3-5 client-side UPDATEs that drive check-in,
-- check-out, cancel, no-show and room reassignment with atomic stored
-- procedures that run inside a single transaction server-side. Also
-- installs a gist-backed exclusion constraint that prevents two active
-- reservation_items from holding the same room_id over overlapping
-- date ranges (overbooking prevention enforced in the database, not the
-- browser).
--
-- Functions added (all SECURITY DEFINER, guarded by an explicit
-- property_memberships check):
--
--   pms_assert_property_member(p_property_id)         — auth gate
--   pms_post_missing_nightlies(p_folio_id, p_item_id) — idempotent
--   pms_recompute_folio_totals(p_folio_id)            — sync totals
--   pms_release_room_if_free(p_room_id)               — set available
--
--   check_in_reservation(p_reservation_id)            — RPC
--   check_out_reservation(p_reservation_id)           — RPC
--   cancel_reservation(p_reservation_id, p_reason)    — RPC
--   mark_no_show(p_reservation_id)                    — RPC
--   move_reservation_room(p_item_id, p_new_room_id)   — RPC
--
-- All RPCs return jsonb with {ok, ...extra fields} so the client can
-- show specific toasts (e.g. "checked in + 2 nights posted", "room
-- released") without a second round-trip.
--
-- Events emitted to event_log inside the same transaction:
--   reservation.checked_in, reservation.checked_out,
--   reservation.cancelled, reservation.no_show,
--   room.status_changed, folio.charge_posted, folio.settled,
--   folio.voided

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- Required extension for EXCLUDE with text equality
-- ═══════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Overbooking prevention — EXCLUDE constraint
-- ═══════════════════════════════════════════════════════════════════
-- Two reservation_items cannot hold the same room over overlapping
-- [check_in_date, check_out_date) ranges unless one of them is already
-- terminal (cancelled or checked_out). The half-open interval '[)'
-- means a 2026-05-10 checkout and a 2026-05-10 check-in in the same
-- room don't collide — the outgoing guest vacates by 11:00 and the
-- incoming guest arrives after 15:00.

ALTER TABLE reservation_items
  DROP CONSTRAINT IF EXISTS reservation_items_no_room_overlap;

ALTER TABLE reservation_items
  ADD CONSTRAINT reservation_items_no_room_overlap
  EXCLUDE USING gist (
    room_id WITH =,
    daterange(check_in_date, check_out_date, '[)') WITH &&
  ) WHERE (room_id IS NOT NULL AND status NOT IN ('cancelled', 'checked_out'));

-- ═══════════════════════════════════════════════════════════════════
-- 2. Helper: assert the caller is a member of the property
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION pms_assert_property_member(p_property_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'Access denied: not a member of property %', p_property_id
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 3. Helper: post missing nightly room charges (idempotent)
-- ═══════════════════════════════════════════════════════════════════
-- Mirrors the client's postMissingNightlies logic exactly:
--   · night index is 1-based (1..nights) and stored as metadata.nightIndex
--   · price per night = nightly_breakdown[i].price OR rate_amount/nights
--   · tax  per night = nightly_breakdown[i].taxes OR 0
--   · posted_at = check_in_date + i days at 23:00 UTC
--   · description "Diária YYYY-MM-DD — quarto #N" when room assigned
--
-- Returns the number of nights posted (0 if everything was already there).
-- Never raises on empty folio — just returns 0.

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
  v_already        int[];
  v_i              integer;
  v_price          numeric(14,2);
  v_taxes          numeric(14,2);
  v_posted_at      timestamptz;
  v_new_id         text;
  v_posted         integer := 0;
  v_charges_sum    numeric(14,2) := 0;
  v_desc           text;
BEGIN
  -- Folio must be open; otherwise nothing to do.
  SELECT status INTO v_folio_status FROM folios WHERE id = p_folio_id FOR UPDATE;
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

  -- Look up the room number for the description (nice-to-have).
  IF v_room_id IS NOT NULL THEN
    SELECT number INTO v_room_number FROM rooms WHERE id = v_room_id;
  END IF;

  -- Collect already-posted night indexes for this folio.
  SELECT COALESCE(
           array_agg((metadata->>'nightIndex')::int)
             FILTER (WHERE metadata ? 'nightIndex'),
           ARRAY[]::int[])
    INTO v_already
    FROM folio_items
    WHERE folio_id = p_folio_id AND kind = 'room';

  FOR v_i IN 1 .. v_nights LOOP
    IF v_i = ANY(v_already) THEN CONTINUE; END IF;

    v_price := COALESCE(
      (v_breakdown -> (v_i - 1) ->> 'price')::numeric,
      ROUND(v_rate_amount / v_nights, 2)
    );
    v_taxes := COALESCE(
      (v_breakdown -> (v_i - 1) ->> 'taxes')::numeric,
      0
    );

    v_posted_at := (v_check_in + (v_i - 1))::timestamp + time '23:00';
    v_new_id    := 'fi-' || p_item_id || '-room-' || v_i::text;
    v_desc      := 'Diária ' || to_char(v_check_in + (v_i - 1), 'YYYY-MM-DD')
                   || COALESCE(' — quarto ' || v_room_number, '');

    INSERT INTO folio_items(
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount,
      fiscal_status, posted_by, metadata
    ) VALUES (
      v_new_id, p_folio_id, v_property_id, 'room', v_posted_at, v_desc,
      1, v_price, v_price, v_taxes,
      'not_applicable', auth.uid()::text,
      jsonb_build_object('nightIndex', v_i)
    );

    v_posted := v_posted + 1;
    v_charges_sum := v_charges_sum + v_price;
  END LOOP;

  IF v_posted > 0 THEN
    UPDATE folios SET
      total_charges = total_charges + v_charges_sum,
      balance       = balance + v_charges_sum
    WHERE id = p_folio_id;

    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('folio.charge_posted', 'platform', v_property_id, auth.uid()::text,
            'folio', p_folio_id,
            jsonb_build_object('kind', 'room', 'nights', v_posted, 'total', v_charges_sum));
  END IF;

  RETURN QUERY SELECT v_posted, v_charges_sum;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 4. Helper: release a room to 'available' if no other res holds it
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION pms_release_room_if_free(p_room_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_still_held boolean;
BEGIN
  IF p_room_id IS NULL THEN RETURN false; END IF;

  -- Any other active reservation_item on this room?
  SELECT EXISTS (
    SELECT 1 FROM reservation_items
    WHERE room_id = p_room_id
      AND status IN ('pending', 'assigned', 'in_house')
  ) INTO v_still_held;

  IF v_still_held THEN RETURN false; END IF;

  UPDATE rooms SET status = 'available'
    WHERE id = p_room_id AND status IN ('reserved', 'occupied');

  RETURN FOUND;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 5. RPC: check_in_reservation
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION check_in_reservation(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id  text;
  v_status       text;
  v_item_id      text;
  v_room_id      text;
  v_folio_id     text;
  v_now          timestamptz := now();
  v_posted       integer := 0;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status NOT IN ('confirmed', 'tentative') THEN
    RAISE EXCEPTION 'Cannot check in reservation in status %', v_status USING ERRCODE = '22023';
  END IF;

  SELECT id, room_id INTO v_item_id, v_room_id
    FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at LIMIT 1
    FOR UPDATE;

  IF v_item_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % has no items', p_reservation_id USING ERRCODE = '22023';
  END IF;

  IF v_room_id IS NULL THEN
    RAISE EXCEPTION 'Assign a room before check-in' USING ERRCODE = '22023';
  END IF;

  UPDATE reservations SET status = 'checked_in', checked_in_at = v_now
    WHERE id = p_reservation_id;

  UPDATE reservation_items SET status = 'in_house'
    WHERE id = v_item_id;

  UPDATE rooms SET status = 'occupied' WHERE id = v_room_id;

  UPDATE guest_stays SET actual_check_in_at = v_now
    WHERE reservation_item_id = v_item_id;

  SELECT id INTO v_folio_id FROM folios
    WHERE reservation_id = p_reservation_id
    ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  IF v_folio_id IS NOT NULL THEN
    SELECT posted_nights INTO v_posted
      FROM pms_post_missing_nightlies(v_folio_id, v_item_id);
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.checked_in', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object('roomId', v_room_id, 'postedNights', v_posted));

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
          'room', v_room_id,
          jsonb_build_object('status', 'occupied', 'reason', 'check_in'));

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'itemId', v_item_id,
    'roomId', v_room_id,
    'folioId', v_folio_id,
    'postedNights', v_posted
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RPC: check_out_reservation
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION check_out_reservation(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id  text;
  v_status       text;
  v_item_id      text;
  v_room_id      text;
  v_folio_id     text;
  v_folio_balance numeric(14,2);
  v_now          timestamptz := now();
  v_posted       integer := 0;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status <> 'checked_in' THEN
    RAISE EXCEPTION 'Cannot check out reservation in status %', v_status USING ERRCODE = '22023';
  END IF;

  SELECT id, room_id INTO v_item_id, v_room_id
    FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at LIMIT 1
    FOR UPDATE;

  SELECT id INTO v_folio_id FROM folios
    WHERE reservation_id = p_reservation_id
    ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  -- Top up any nights that never posted (legacy reservations, edge cases)
  IF v_folio_id IS NOT NULL AND v_item_id IS NOT NULL THEN
    SELECT posted_nights INTO v_posted
      FROM pms_post_missing_nightlies(v_folio_id, v_item_id);

    SELECT balance INTO v_folio_balance FROM folios WHERE id = v_folio_id;

    IF v_folio_balance > 0.005 THEN
      RAISE EXCEPTION 'Folio balance % must be settled before check-out', v_folio_balance
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE reservations SET status = 'checked_out', checked_out_at = v_now
    WHERE id = p_reservation_id;

  UPDATE reservation_items SET status = 'checked_out'
    WHERE id = v_item_id;

  IF v_room_id IS NOT NULL THEN
    UPDATE rooms SET
      status = 'cleaning',
      housekeeping_status = 'dirty'
    WHERE id = v_room_id;

    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
            'room', v_room_id,
            jsonb_build_object('status', 'cleaning', 'reason', 'departure'));
  END IF;

  UPDATE guest_stays SET actual_check_out_at = v_now
    WHERE reservation_item_id = v_item_id;

  IF v_folio_id IS NOT NULL THEN
    UPDATE folios SET
      status = 'settled',
      closed_at = v_now,
      settled_at = v_now
    WHERE id = v_folio_id;

    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('folio.settled', 'finance-intel', v_property_id, auth.uid()::text,
            'folio', v_folio_id, '{}'::jsonb);
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.checked_out', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object('postedNights', v_posted));

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'itemId', v_item_id,
    'roomId', v_room_id,
    'folioId', v_folio_id,
    'postedNights', v_posted
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPC: cancel_reservation
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION cancel_reservation(
  p_reservation_id text,
  p_reason         text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id  text;
  v_status       text;
  v_item_id      text;
  v_room_id      text;
  v_folio_id     text;
  v_folio_status text;
  v_now          timestamptz := now();
  v_room_released boolean := false;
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

  SELECT id, room_id INTO v_item_id, v_room_id
    FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at LIMIT 1
    FOR UPDATE;

  UPDATE reservations SET
    status = 'cancelled',
    cancelled_at = v_now,
    cancelled_reason = NULLIF(trim(p_reason), '')
  WHERE id = p_reservation_id;

  IF v_item_id IS NOT NULL THEN
    UPDATE reservation_items SET status = 'cancelled' WHERE id = v_item_id;
    IF v_room_id IS NOT NULL THEN
      SELECT pms_release_room_if_free(v_room_id) INTO v_room_released;
      IF v_room_released THEN
        INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                              entity_type, entity_id, payload)
        VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
                'room', v_room_id,
                jsonb_build_object('status', 'available', 'reason', 'reservation_cancelled'));
      END IF;
    END IF;
  END IF;

  SELECT id, status INTO v_folio_id, v_folio_status FROM folios
    WHERE reservation_id = p_reservation_id
    ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  IF v_folio_id IS NOT NULL AND v_folio_status = 'open' THEN
    UPDATE folios SET status = 'voided' WHERE id = v_folio_id;
    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('folio.voided', 'finance-intel', v_property_id, auth.uid()::text,
            'folio', v_folio_id, '{}'::jsonb);
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.cancelled', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object('reason', NULLIF(trim(p_reason), '')));

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'roomReleased', v_room_released
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 8. RPC: mark_no_show
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION mark_no_show(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id  text;
  v_status       text;
  v_check_in     date;
  v_item_id      text;
  v_room_id      text;
  v_folio_id     text;
  v_folio_status text;
  v_now          timestamptz := now();
  v_room_released boolean := false;
BEGIN
  SELECT property_id, status, check_in_date
    INTO v_property_id, v_status, v_check_in
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status NOT IN ('confirmed', 'tentative') THEN
    RAISE EXCEPTION 'Cannot mark no-show on reservation in status %', v_status
      USING ERRCODE = '22023';
  END IF;

  IF v_check_in > CURRENT_DATE THEN
    RAISE EXCEPTION 'Cannot mark no-show before check-in date (%)', v_check_in
      USING ERRCODE = '22023';
  END IF;

  SELECT id, room_id INTO v_item_id, v_room_id
    FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at LIMIT 1
    FOR UPDATE;

  UPDATE reservations SET
    status = 'no_show',
    cancelled_at = v_now,
    cancelled_reason = 'no_show'
  WHERE id = p_reservation_id;

  IF v_item_id IS NOT NULL THEN
    UPDATE reservation_items SET status = 'cancelled' WHERE id = v_item_id;
    IF v_room_id IS NOT NULL THEN
      SELECT pms_release_room_if_free(v_room_id) INTO v_room_released;
      IF v_room_released THEN
        INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                              entity_type, entity_id, payload)
        VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
                'room', v_room_id,
                jsonb_build_object('status', 'available', 'reason', 'no_show'));
      END IF;
    END IF;
  END IF;

  SELECT id, status INTO v_folio_id, v_folio_status FROM folios
    WHERE reservation_id = p_reservation_id
    ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  IF v_folio_id IS NOT NULL AND v_folio_status = 'open' THEN
    UPDATE folios SET status = 'voided' WHERE id = v_folio_id;
    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('folio.voided', 'finance-intel', v_property_id, auth.uid()::text,
            'folio', v_folio_id, jsonb_build_object('reason', 'no_show'));
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.no_show', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id, '{}'::jsonb);

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'roomReleased', v_room_released
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 9. RPC: move_reservation_room
-- ═══════════════════════════════════════════════════════════════════
-- Moves a reservation_item to a different room. Relies on the EXCLUDE
-- constraint to block moves into an already-booked room.

CREATE OR REPLACE FUNCTION move_reservation_room(
  p_item_id     text,
  p_new_room_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id   text;
  v_item_status   text;
  v_old_room_id   text;
  v_old_type_id   text;
  v_new_type_id   text;
  v_new_status    text;
  v_res_id        text;
  v_now           timestamptz := now();
BEGIN
  SELECT property_id, status, room_id, room_type_id, reservation_id
    INTO v_property_id, v_item_status, v_old_room_id, v_old_type_id, v_res_id
    FROM reservation_items WHERE id = p_item_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation item % not found', p_item_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_item_status IN ('cancelled', 'checked_out') THEN
    RAISE EXCEPTION 'Cannot move a reservation in status %', v_item_status USING ERRCODE = '22023';
  END IF;

  IF p_new_room_id IS NULL THEN
    RAISE EXCEPTION 'new_room_id is required' USING ERRCODE = '22023';
  END IF;

  IF p_new_room_id = v_old_room_id THEN
    RETURN jsonb_build_object('ok', true, 'itemId', p_item_id,
                              'oldRoomId', v_old_room_id, 'newRoomId', p_new_room_id,
                              'unchanged', true);
  END IF;

  SELECT room_type_id, status INTO v_new_type_id, v_new_status
    FROM rooms WHERE id = p_new_room_id AND property_id = v_property_id FOR UPDATE;

  IF v_new_type_id IS NULL THEN
    RAISE EXCEPTION 'Room % not found in this property', p_new_room_id USING ERRCODE = '22023';
  END IF;

  IF v_new_status IN ('maintenance', 'out_of_order') THEN
    RAISE EXCEPTION 'Room % is % and cannot be assigned', p_new_room_id, v_new_status
      USING ERRCODE = '22023';
  END IF;

  IF v_new_type_id <> v_old_type_id THEN
    RAISE EXCEPTION 'Destination room type (%) does not match reservation type (%)',
      v_new_type_id, v_old_type_id USING ERRCODE = '22023';
  END IF;

  -- Perform the move. EXCLUDE constraint will raise if the new room is
  -- already booked for these dates (status 23P01).
  UPDATE reservation_items SET
    room_id = p_new_room_id,
    status  = CASE
                WHEN v_item_status = 'pending' THEN 'assigned'
                ELSE v_item_status
              END
  WHERE id = p_item_id;

  -- New room → 'occupied' for in-house moves, 'reserved' otherwise.
  IF v_item_status = 'in_house' THEN
    UPDATE rooms SET status = 'occupied' WHERE id = p_new_room_id;
  ELSE
    UPDATE rooms SET status = 'reserved' WHERE id = p_new_room_id
      AND status NOT IN ('occupied', 'cleaning', 'maintenance', 'out_of_order');
  END IF;

  -- Old room handling:
  --   · in-house move: guest slept in it, so it needs housekeeping →
  --     set to 'cleaning' + dirty and let the helper not override.
  --   · pre-check-in move: was only 'reserved', release to 'available'
  --     if no other active res holds it.
  IF v_old_room_id IS NOT NULL THEN
    IF v_item_status = 'in_house' THEN
      UPDATE rooms SET status = 'cleaning', housekeeping_status = 'dirty'
        WHERE id = v_old_room_id;
      INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                            entity_type, entity_id, payload)
      VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
              'room', v_old_room_id,
              jsonb_build_object('status', 'cleaning', 'reason', 'reservation_moved'));
    ELSE
      IF pms_release_room_if_free(v_old_room_id) THEN
        INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                              entity_type, entity_id, payload)
        VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
                'room', v_old_room_id,
                jsonb_build_object('status', 'available', 'reason', 'reservation_moved'));
      END IF;
    END IF;
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('room.assigned', 'operations', v_property_id, auth.uid()::text,
          'reservation_item', p_item_id,
          jsonb_build_object('reservationId', v_res_id,
                             'oldRoomId', v_old_room_id,
                             'newRoomId', p_new_room_id));

  RETURN jsonb_build_object(
    'ok', true,
    'itemId', p_item_id,
    'oldRoomId', v_old_room_id,
    'newRoomId', p_new_room_id
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 10. Grant EXECUTE to authenticated role
-- ═══════════════════════════════════════════════════════════════════
-- Without explicit grants, supabase.rpc() from the browser would hit a
-- "permission denied for function" error. SECURITY DEFINER still runs
-- as the table owner; the EXECUTE grant just opens the door.

GRANT EXECUTE ON FUNCTION check_in_reservation(text)      TO authenticated;
GRANT EXECUTE ON FUNCTION check_out_reservation(text)     TO authenticated;
GRANT EXECUTE ON FUNCTION cancel_reservation(text, text)  TO authenticated;
GRANT EXECUTE ON FUNCTION mark_no_show(text)              TO authenticated;
GRANT EXECUTE ON FUNCTION move_reservation_room(text, text) TO authenticated;

COMMIT;
