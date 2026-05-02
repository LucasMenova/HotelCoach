-- Migration 059: Fix bug em preview_night_audit / run_night_audit.
--
-- Bug: a query referencia `r.no_show_at` (coluna que nunca existiu).
-- A coluna `cancelled_at` é setada quando mark_no_show roda — então
-- filtrar por r.status='no_show' AND r.cancelled_at::date = audit_date
-- é a forma correta.
--
-- Side-effect: a página /manager/night-audit dava toast erro
-- "column r.no_show_at does not exist" no load (preview RPC fail) e
-- ao tentar rodar audit (run RPC depende de preview).

BEGIN;

-- Drop primeiro pra evitar erro de "cannot remove parameter defaults"
DROP FUNCTION IF EXISTS preview_night_audit(text, date);

-- Recria preview_night_audit com a query correta
CREATE OR REPLACE FUNCTION preview_night_audit(
  p_property_id text,
  p_audit_date  date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_already_closed       boolean;
  v_total_rooms          integer;
  v_rooms_occupied       integer;
  v_rooms_arrival        integer;
  v_rooms_departure      integer;
  v_rooms_in_house       integer;
  v_rooms_no_show        integer;
  v_occupancy_pct        numeric(5, 2);
  v_total_revenue        numeric(14, 2);
  v_total_payments       numeric(14, 2);
  v_adr                  numeric(14, 2);
  v_revpar               numeric(14, 2);
  v_pending_folios       integer;
  v_pending_charges      numeric(14, 2);
  v_ar_balance           numeric(14, 2);
  v_rooms_dirty          integer;
  v_rooms_oos            integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM night_audits WHERE property_id = p_property_id
      AND audit_date = p_audit_date AND status = 'closed'
  ) INTO v_already_closed;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  SELECT COUNT(DISTINCT ri.room_id) INTO v_rooms_occupied
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date <= p_audit_date
    AND ri.check_out_date > p_audit_date
    AND ri.room_id IS NOT NULL
    AND r.status IN ('checked_in');

  SELECT COUNT(*) INTO v_rooms_arrival
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date = p_audit_date
    AND r.status IN ('checked_in', 'checked_out');

  SELECT COUNT(*) INTO v_rooms_departure
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_out_date = p_audit_date
    AND r.status IN ('checked_out');

  SELECT COUNT(*) INTO v_rooms_in_house
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date < p_audit_date
    AND ri.check_out_date > p_audit_date
    AND r.status = 'checked_in';

  -- FIX: era r.no_show_at (não existe) → agora r.cancelled_at
  -- (mark_no_show seta cancelled_at quando status muda pra no_show)
  SELECT COUNT(*) INTO v_rooms_no_show
  FROM reservations r
  WHERE r.property_id = p_property_id
    AND r.status = 'no_show'
    AND r.cancelled_at::date = p_audit_date;

  v_occupancy_pct := CASE WHEN v_total_rooms > 0
    THEN ROUND((v_rooms_occupied::numeric / v_total_rooms) * 100, 2)
    ELSE 0 END;

  SELECT
    COALESCE(SUM(CASE WHEN fi.kind IN ('room','tax','extra','service','minibar','food_beverage','laundry') THEN fi.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN fi.kind = 'payment' THEN -fi.amount ELSE 0 END), 0)
  INTO v_total_revenue, v_total_payments
  FROM folio_items fi
  JOIN folios f ON f.id = fi.folio_id
  WHERE f.property_id = p_property_id
    AND fi.posted_at::date = p_audit_date;

  v_adr := CASE WHEN v_rooms_occupied > 0
    THEN ROUND(v_total_revenue / v_rooms_occupied, 2)
    ELSE 0 END;

  v_revpar := CASE WHEN v_total_rooms > 0
    THEN ROUND(v_total_revenue / v_total_rooms, 2)
    ELSE 0 END;

  SELECT
    COUNT(*) FILTER (WHERE balance > 0),
    COALESCE(SUM(balance) FILTER (WHERE balance > 0), 0)
  INTO v_pending_folios, v_pending_charges
  FROM folios
  WHERE property_id = p_property_id AND status = 'open';

  v_ar_balance := v_pending_charges;

  SELECT
    COUNT(*) FILTER (WHERE housekeeping_status = 'dirty'),
    COUNT(*) FILTER (WHERE housekeeping_status = 'out_of_service')
  INTO v_rooms_dirty, v_rooms_oos
  FROM rooms WHERE property_id = p_property_id AND active = true;

  RETURN jsonb_build_object(
    'ok', true,
    'audit_date', p_audit_date,
    'already_closed', v_already_closed,
    'total_rooms', v_total_rooms,
    'rooms_occupied', v_rooms_occupied,
    'rooms_arrival', v_rooms_arrival,
    'rooms_departure', v_rooms_departure,
    'rooms_in_house', v_rooms_in_house,
    'rooms_no_show', v_rooms_no_show,
    'occupancy_pct', v_occupancy_pct,
    'adr', v_adr,
    'revpar', v_revpar,
    'total_revenue', v_total_revenue,
    'total_payments', v_total_payments,
    'ar_balance', v_ar_balance,
    'pending_folios', v_pending_folios,
    'pending_charges_total', v_pending_charges,
    'rooms_dirty', v_rooms_dirty,
    'rooms_out_of_service', v_rooms_oos
  );
END;
$$;

GRANT EXECUTE ON FUNCTION preview_night_audit(text, date) TO authenticated;

COMMIT;
