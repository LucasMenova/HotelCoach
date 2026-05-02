-- Migration 062: Fix bug em audit_log_search.
--
-- Bug: a query referencia `p.full_name` mas a coluna em profiles é
-- `name` (não full_name). RPC quebrava com "column p.full_name does
-- not exist" e a página /manager/audit ficava vazia.

BEGIN;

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
    'actor_name', p.name,                       -- FIX: era p.full_name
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

COMMIT;
