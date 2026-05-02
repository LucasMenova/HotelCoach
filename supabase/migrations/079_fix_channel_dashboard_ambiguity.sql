-- Migration 079: fix channel_dashboard — coluna `status` ambígua entre
-- channel_connections e channel_sync_log no JOIN. Prefixar com csl.status.

BEGIN;

DROP FUNCTION IF EXISTS channel_dashboard(text);

CREATE OR REPLACE FUNCTION channel_dashboard(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_connections   integer;
  v_active_connections  integer;
  v_paused_connections  integer;
  v_error_connections   integer;
  v_syncs_24h           integer;
  v_errors_24h          integer;
  v_last_sync           timestamptz;
  v_total_mappings      integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE status = 'connected'),
    COUNT(*) FILTER (WHERE status = 'paused'),
    COUNT(*) FILTER (WHERE status = 'error')
  INTO v_total_connections, v_active_connections, v_paused_connections, v_error_connections
  FROM channel_connections
  WHERE property_id = p_property_id;

  -- FIX: csl.status (era ambíguo com cc.status no JOIN)
  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE csl.status IN ('error', 'partial'))
  INTO v_syncs_24h, v_errors_24h
  FROM channel_sync_log csl
  JOIN channel_connections cc ON cc.id = csl.connection_id
  WHERE cc.property_id = p_property_id
    AND csl.created_at >= now() - interval '24 hours';

  SELECT MAX(last_sync_at) INTO v_last_sync
  FROM channel_connections WHERE property_id = p_property_id;

  SELECT COUNT(*) INTO v_total_mappings
  FROM channel_mappings cm
  JOIN channel_connections cc ON cc.id = cm.connection_id
  WHERE cc.property_id = p_property_id AND cm.active = true;

  RETURN jsonb_build_object(
    'ok', true,
    'total_connections',  COALESCE(v_total_connections, 0),
    'active_connections', COALESCE(v_active_connections, 0),
    'paused_connections', COALESCE(v_paused_connections, 0),
    'error_connections',  COALESCE(v_error_connections, 0),
    'syncs_24h',          COALESCE(v_syncs_24h, 0),
    'errors_24h',         COALESCE(v_errors_24h, 0),
    'total_mappings',     COALESCE(v_total_mappings, 0),
    'last_sync_at',       v_last_sync
  );
END;
$$;

GRANT EXECUTE ON FUNCTION channel_dashboard(text) TO authenticated;

COMMIT;
