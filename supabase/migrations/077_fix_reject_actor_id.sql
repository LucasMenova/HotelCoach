-- Migration 077: fix reject_pre_checkin — approved_by precisa ser
-- profile.id, não auth_user_id (mesmo bug que migration 071/068).
--
-- reservation_pre_checkin_data.approved_by tem FK em profiles(id),
-- mas o RPC reject_pre_checkin gravava auth.uid()::text direto, que
-- é o auth_user_id (UUID). FK quebra.

BEGIN;

DROP FUNCTION IF EXISTS reject_pre_checkin(text, text);

CREATE OR REPLACE FUNCTION reject_pre_checkin(
  p_pre_checkin_id text,
  p_reason         text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_data     reservation_pre_checkin_data%ROWTYPE;
  v_actor    text;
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

  -- FIX: profile.id (não auth.uid)
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  UPDATE reservation_pre_checkin_data
  SET status = 'rejected',
      rejection_reason = p_reason,
      approved_by = v_actor,
      approved_at = now()
  WHERE id = p_pre_checkin_id;

  -- Audit (event_log.actor_id sem FK, então auth.uid serve)
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_data.property_id, 'pre_checkin.rejected', 'platform',
    auth.uid()::text, 'manager', 'reservation', v_data.reservation_id,
    jsonb_build_object('pre_checkin_id', p_pre_checkin_id, 'reason', p_reason)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION reject_pre_checkin(text, text) TO authenticated;

-- Mesmo problema no pre_checkin_resend_token (created_by FK)
DROP FUNCTION IF EXISTS pre_checkin_resend_token(text);

CREATE OR REPLACE FUNCTION pre_checkin_resend_token(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_guest_id text;
  v_actor    text;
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

  -- profile.id (não auth.uid)
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;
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
    now() + interval '7 days', v_actor, now()
  );

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_property, 'pre_checkin.token_resent', 'platform',
    auth.uid()::text, 'manager', 'reservation', p_reservation_id,
    jsonb_build_object('token', v_token)
  );

  RETURN jsonb_build_object('ok', true, 'token', v_token);
END;
$$;

GRANT EXECUTE ON FUNCTION pre_checkin_resend_token(text) TO authenticated;

COMMIT;
