-- Migration 076: Sprint 21 — Online Check-in (manager side).
--
-- O backend público (validate_pre_checkin_token, submit_pre_checkin)
-- já existia desde sprints anteriores. Falta:
--   1. RPC pra manager listar pre_checkins pendentes
--   2. RPC pra rejeitar (existe approve, faltava reject)
--   3. RPC pra reenviar token (caso expirado ou perdido)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- pre_checkin_list — lista pra manager review
-- ═══════════════════════════════════════════════════════════════════
-- p_status: 'all' | 'submitted' | 'approved' | 'rejected' | 'amended'

DROP FUNCTION IF EXISTS pre_checkin_list(text, text);

CREATE OR REPLACE FUNCTION pre_checkin_list(
  p_property_id text,
  p_status      text DEFAULT 'all'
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
    'id', d.id,
    'reservation_id', d.reservation_id,
    'confirmation_code', r.confirmation_code,
    'check_in_date', ri.check_in_date,
    'check_out_date', ri.check_out_date,
    'days_to_arrival', (ri.check_in_date - CURRENT_DATE)::integer,
    'full_name', d.full_name,
    'document_type', d.document_type,
    'document_number', d.document_number,
    'date_of_birth', d.date_of_birth,
    'email', d.email,
    'phone', d.phone,
    'city', d.city,
    'state', d.state,
    'arrival_time_estimate', d.arrival_time_estimate,
    'travel_purpose', d.travel_purpose,
    'travel_origin_city', d.travel_origin_city,
    'companions', d.companions,
    'has_photo', d.document_photo_path IS NOT NULL,
    'status', d.status,
    'submitted_at', d.submitted_at,
    'approved_at', d.approved_at,
    'rejection_reason', d.rejection_reason,
    'approved_by_name', p.name
  ) ORDER BY ri.check_in_date ASC NULLS LAST, d.submitted_at DESC)
  INTO v_result
  FROM reservation_pre_checkin_data d
  LEFT JOIN reservations r       ON r.id = d.reservation_id
  LEFT JOIN reservation_items ri ON ri.reservation_id = d.reservation_id
  LEFT JOIN profiles p           ON p.id = d.approved_by
  WHERE d.property_id = p_property_id
    AND (p_status = 'all' OR d.status = p_status);

  RETURN jsonb_build_object(
    'ok', true,
    'pre_checkins', COALESCE(v_result, '[]'::jsonb),
    'count', jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION pre_checkin_list(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- reject_pre_checkin — manager rejeita (com motivo)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS reject_pre_checkin(text, text);

CREATE OR REPLACE FUNCTION reject_pre_checkin(
  p_pre_checkin_id text,
  p_reason         text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_data     reservation_pre_checkin_data%ROWTYPE;
  v_user_id  text;
BEGIN
  SELECT * INTO v_data FROM reservation_pre_checkin_data WHERE id = p_pre_checkin_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_data.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_reason IS NULL OR length(TRIM(p_reason)) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE reservation_pre_checkin_data
  SET status = 'rejected',
      rejection_reason = p_reason,
      approved_by = v_user_id,
      approved_at = now()
  WHERE id = p_pre_checkin_id;

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_data.property_id, 'pre_checkin.rejected', 'platform',
    v_user_id, 'manager', 'reservation', v_data.reservation_id,
    jsonb_build_object('pre_checkin_id', p_pre_checkin_id, 'reason', p_reason)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION reject_pre_checkin(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- pre_checkin_resend_token — manager reenvia (gera novo token)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS pre_checkin_resend_token(text);

CREATE OR REPLACE FUNCTION pre_checkin_resend_token(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_guest_id text;
  v_user_id  text;
  v_token    text;
BEGIN
  SELECT property_id, primary_guest_id INTO v_property, v_guest_id
  FROM reservations WHERE id = p_reservation_id;

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;
  v_token := 'pck_' || substr(md5(p_reservation_id || now()::text || random()::text), 1, 28);

  -- Invalida tokens anteriores não usados
  UPDATE reservation_checkin_tokens
  SET expires_at = now() - interval '1 second'
  WHERE reservation_id = p_reservation_id
    AND used_at IS NULL
    AND expires_at > now();

  -- Cria novo
  INSERT INTO reservation_checkin_tokens (
    token, reservation_id, property_id, guest_id, expires_at, created_by, created_at
  ) VALUES (
    v_token, p_reservation_id, v_property, v_guest_id,
    now() + interval '7 days', v_user_id, now()
  );

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_property, 'pre_checkin.token_resent', 'platform',
    v_user_id, 'manager', 'reservation', p_reservation_id,
    jsonb_build_object('token', v_token)
  );

  RETURN jsonb_build_object('ok', true, 'token', v_token);
END;
$$;

GRANT EXECUTE ON FUNCTION pre_checkin_resend_token(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- pre_checkin_dashboard — KPIs do topo da página
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS pre_checkin_dashboard(text);

CREATE OR REPLACE FUNCTION pre_checkin_dashboard(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pending integer;
  v_approved integer;
  v_rejected integer;
  v_amended  integer;
  v_total    integer;
  v_arriving_today integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE status = 'submitted'),
    COUNT(*) FILTER (WHERE status = 'approved'),
    COUNT(*) FILTER (WHERE status = 'rejected'),
    COUNT(*) FILTER (WHERE status = 'amended'),
    COUNT(*)
  INTO v_pending, v_approved, v_rejected, v_amended, v_total
  FROM reservation_pre_checkin_data
  WHERE property_id = p_property_id;

  -- Reservas chegando hoje SEM pre_checkin
  SELECT COUNT(*) INTO v_arriving_today
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  WHERE r.property_id = p_property_id
    AND r.status IN ('confirmed', 'tentative')
    AND ri.check_in_date = CURRENT_DATE
    AND NOT EXISTS (
      SELECT 1 FROM reservation_pre_checkin_data d
      WHERE d.reservation_id = r.id
    );

  RETURN jsonb_build_object(
    'ok', true,
    'total', COALESCE(v_total, 0),
    'pending_review', COALESCE(v_pending, 0),
    'approved', COALESCE(v_approved, 0),
    'rejected', COALESCE(v_rejected, 0),
    'amended', COALESCE(v_amended, 0),
    'arriving_today_no_checkin', COALESCE(v_arriving_today, 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION pre_checkin_dashboard(text) TO authenticated;

COMMIT;
