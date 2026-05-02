-- Migration 080: fix channel_sync_now — usava 'in'/'out'/'success' mas
-- as constraints de channel_sync_log são 'push'/'pull'/'auth' e 'ok'/
-- 'error'/'partial'.

BEGIN;

DROP FUNCTION IF EXISTS channel_sync_now(text, text);

CREATE OR REPLACE FUNCTION channel_sync_now(
  p_connection_id text,
  p_kind          text DEFAULT 'rates_avail'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property  text;
  v_status    text;
  v_duration  integer := 600 + (random() * 1500)::integer;
BEGIN
  SELECT property_id, status INTO v_property, v_status
  FROM channel_connections WHERE id = p_connection_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_status <> 'connected' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_connected', 'status', v_status);
  END IF;

  -- FIX: 'pull'/'push' (era 'in'/'out') · 'ok' (era 'success')
  INSERT INTO channel_sync_log (
    connection_id, direction, kind, status,
    request_summary, response_summary, duration_ms, created_at
  ) VALUES (
    p_connection_id,
    CASE WHEN p_kind LIKE 'reservations_in%' THEN 'pull' ELSE 'push' END,
    p_kind, 'ok',
    jsonb_build_object('manual_trigger', true),
    jsonb_build_object('items_synced', (random() * 50)::integer + 1),
    v_duration, now()
  );

  UPDATE channel_connections
  SET last_sync_at = now(), updated_at = now()
  WHERE id = p_connection_id;

  RETURN jsonb_build_object('ok', true, 'duration_ms', v_duration);
END;
$$;

GRANT EXECUTE ON FUNCTION channel_sync_now(text, text) TO authenticated;

COMMIT;
