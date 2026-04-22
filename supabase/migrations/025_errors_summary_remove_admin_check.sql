-- Migration 025: remove admin_current_is_admin() gate from
-- admin_errors_summary.
--
-- Pattern drift: migration 024 added `IF NOT public.admin_current_is_admin()`
-- at the top of the function. That makes sense for admin_run_query (a SQL
-- escape hatch that needs defense in depth), but every OTHER admin dashboard
-- RPC (admin_health_snapshot, admin_product_dashboard, admin_engineering_dashboard,
-- admin_detect_insights, the 4 domain dashboards...) delegates security to:
--
--   1. REVOKE FROM PUBLIC + GRANT TO authenticated (blocks anon)
--   2. The admin app's middleware (blocks non-admins at the edge)
--   3. service_role key being server-only (never in the browser)
--
-- The admin_current_is_admin() check relies on auth.uid() — which is NULL
-- when the admin server calls via service_role, so every call 500s with
-- "admin role required". Removing the check aligns the RPC with the rest
-- of the admin RPC fleet.

CREATE OR REPLACE FUNCTION public.admin_errors_summary()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_result  jsonb;
  v_now     timestamptz := now();
  v_24h     timestamptz := now() - interval '24 hours';
  v_7d      timestamptz := now() - interval '7 days';
  v_30d     timestamptz := now() - interval '30 days';
BEGIN
  WITH error_events AS (
    SELECT *
    FROM event_log
    WHERE created_at >= v_30d
      AND (
           event_type ILIKE '%failed%'
        OR event_type ILIKE '%error%'
        OR event_type ILIKE '%rejected%'
        OR event_type ILIKE '%exception%'
        OR event_type ILIKE '%denied%'
        OR event_type ILIKE '%timeout%'
      )
  ),
  totals AS (
    SELECT
      COUNT(*) FILTER (WHERE created_at >= v_24h) AS t24,
      COUNT(*) FILTER (WHERE created_at >= v_7d)  AS t7,
      COUNT(*)                                    AS t30
    FROM error_events
  ),
  top_types AS (
    SELECT
      event_type,
      source_service,
      COUNT(*) FILTER (WHERE created_at >= v_24h) AS c24,
      COUNT(*) FILTER (WHERE created_at >= v_7d)  AS c7,
      COUNT(*)                                    AS c30
    FROM error_events
    GROUP BY event_type, source_service
    ORDER BY c30 DESC, event_type ASC
    LIMIT 10
  ),
  hour_slots AS (
    SELECT generate_series(
      date_trunc('hour', v_24h),
      date_trunc('hour', v_now),
      interval '1 hour'
    ) AS hr
  ),
  per_hour AS (
    SELECT
      h.hr,
      COALESCE(COUNT(e.id), 0)::int AS count
    FROM hour_slots h
    LEFT JOIN error_events e
      ON date_trunc('hour', e.created_at) = h.hr
    GROUP BY h.hr
    ORDER BY h.hr
  ),
  day_slots AS (
    SELECT generate_series(
      date_trunc('day', v_30d),
      date_trunc('day', v_now),
      interval '1 day'
    )::date AS dy
  ),
  per_day AS (
    SELECT
      d.dy,
      COALESCE(COUNT(e.id), 0)::int AS count
    FROM day_slots d
    LEFT JOIN error_events e
      ON date_trunc('day', e.created_at)::date = d.dy
    GROUP BY d.dy
    ORDER BY d.dy
  ),
  recent AS (
    SELECT
      id,
      event_type,
      source_service,
      property_id,
      actor_id,
      actor_role,
      entity_type,
      entity_id,
      payload,
      correlation_id,
      created_at
    FROM error_events
    ORDER BY created_at DESC
    LIMIT 20
  )
  SELECT jsonb_build_object(
    'window', jsonb_build_object(
      'start', v_30d,
      'end', v_now
    ),
    'totals', (
      SELECT jsonb_build_object('t24', t24, 't7', t7, 't30', t30)
      FROM totals
    ),
    'top_types', COALESCE(
      (SELECT jsonb_agg(to_jsonb(tt)) FROM top_types tt),
      '[]'::jsonb
    ),
    'per_hour_24h', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('hour', hr, 'count', count))
       FROM per_hour),
      '[]'::jsonb
    ),
    'per_day_30d', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('day', dy, 'count', count))
       FROM per_day),
      '[]'::jsonb
    ),
    'recent', COALESCE(
      (SELECT jsonb_agg(to_jsonb(r)) FROM recent r),
      '[]'::jsonb
    )
  ) INTO v_result;

  RETURN v_result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.admin_errors_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_errors_summary() TO authenticated, service_role;
