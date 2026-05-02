-- Migration 075: fix survey_request — v_id ficava null quando não havia
-- survey existente. SELECT INTO de zero rows preenche todas variáveis com NULL,
-- então o "v_id := 'pss_' || ..." inicial era sobrescrito por NULL no
-- SELECT INTO antes do UUID novo ser gerado.

BEGIN;

DROP FUNCTION IF EXISTS survey_request(text, text);

CREATE OR REPLACE FUNCTION survey_request(
  p_reservation_id text,
  p_channel        text DEFAULT 'email'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor       text := auth.uid()::text;
  v_property    text;
  v_guest_id    text;
  v_existing_id text;
  v_existing_token text;
  v_id          text;
  v_token       text;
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

  IF p_channel NOT IN ('email', 'whatsapp', 'sms') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_channel');
  END IF;

  -- Idempotente: variáveis separadas pra não conflitar com criação nova
  SELECT id, token INTO v_existing_id, v_existing_token
  FROM reservation_post_stay_surveys
  WHERE reservation_id = p_reservation_id
    AND status IN ('pending', 'sent')
  LIMIT 1;

  IF v_existing_token IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', v_existing_id, 'token', v_existing_token, 'reused', true);
  END IF;

  v_id    := 'pss_' || replace(gen_random_uuid()::text, '-', '');
  v_token := 'pss_tok_' || substr(md5(p_reservation_id || now()::text || random()::text), 1, 32);

  INSERT INTO reservation_post_stay_surveys (
    id, reservation_id, property_id, guest_id, token,
    status, sent_via, sent_at, expires_at
  ) VALUES (
    v_id, p_reservation_id, v_property, v_guest_id, v_token,
    'sent', p_channel, now(), now() + interval '30 days'
  );

  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_property, 'survey.requested', 'platform',
    v_actor, 'manager', 'reservation', p_reservation_id,
    jsonb_build_object('channel', p_channel, 'survey_id', v_id)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'reused', false);
END;
$$;

GRANT EXECUTE ON FUNCTION survey_request(text, text) TO authenticated;

COMMIT;
