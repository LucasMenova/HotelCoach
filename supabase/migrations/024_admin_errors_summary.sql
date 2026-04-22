-- Migration 024: admin_errors_summary RPC for /ops/errors dashboard.
--
-- Aggregates error-flavored events from event_log in a single round-trip:
--   - counts per 24h / 7d / 30d
--   - top 10 event types by 30d count (with per-window breakdown)
--   - per-hour time series for the last 24h
--   - per-day time series for the last 30d (fills missing days with 0)
--   - last 20 error rows for drill-down
--
-- An "error event" is any event whose type matches one of the common
-- failure patterns (ILIKE). Today that catches:
--   *.failed        (user.login_failed, etc)
--   *.rejected      (expense.rejected, approval decision with decision='rejected')
--   *.error         (future *.error types)
--   *.exception     (future *.exception types)
--   *.denied        (future access/ACL denials)
--   *.timeout       (future *.timeout types)
--
-- Security: gated by public.admin_current_is_admin() — only authenticated
-- users with `profiles.is_admin = true` can call.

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
  IF NOT public.admin_current_is_admin() THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;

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
GRANT EXECUTE ON FUNCTION public.admin_errors_summary() TO authenticated;
