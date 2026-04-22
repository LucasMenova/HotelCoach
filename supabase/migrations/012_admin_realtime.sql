-- Migration 012: Admin realtime streams + aggregate helpers.
--
-- What this adds:
--   1. Enables Supabase Realtime on `event_log` so the admin can stream
--      INSERTs live into the /ops/events feed (no polling).
--   2. `admin_recent_events()` helper — latest N events with a smart
--      range filter, used by the initial feed render.
--   3. `admin_health_snapshot()` helper — returns a single row of
--      counters for the home page (avoids 6 roundtrips on every page load).
--
-- None of this changes existing app behavior. Pure additive.

-- ─── 1. Realtime publication ──────────────────────────────────────────
-- Supabase ships with a `supabase_realtime` publication. Adding a table
-- to it makes INSERT/UPDATE/DELETE stream to the Realtime server, which
-- the admin's browser subscribes to via the @supabase/supabase-js client.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'event_log'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.event_log;
  END IF;
END $$;

-- ─── 2. admin_recent_events() ────────────────────────────────────────
-- Returns the most recent N events, optionally filtered by source_service.
-- Admins call this to backfill the feed before subscribing to Realtime.

CREATE OR REPLACE FUNCTION public.admin_recent_events(
  p_limit         int  DEFAULT 100,
  p_source        text DEFAULT NULL,
  p_event_type    text DEFAULT NULL,
  p_since         timestamptz DEFAULT NULL
)
RETURNS SETOF event_log
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT *
  FROM public.event_log
  WHERE (p_source IS NULL OR source_service = p_source)
    AND (p_event_type IS NULL OR event_type = p_event_type)
    AND (p_since IS NULL OR created_at >= p_since)
  ORDER BY created_at DESC
  LIMIT greatest(1, least(p_limit, 5000));
$$;

REVOKE ALL ON FUNCTION public.admin_recent_events(int, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_recent_events(int, text, text, timestamptz) TO authenticated, service_role;

-- ─── 3. admin_health_snapshot() ──────────────────────────────────────
-- Single round-trip for the home page stat cards. Returns a row of
-- counters. Admin client decodes into the 6 cards.

CREATE OR REPLACE FUNCTION public.admin_health_snapshot()
RETURNS TABLE(
  property_count      bigint,
  user_count          bigint,
  admin_count         bigint,
  events_24h          bigint,
  pending_approvals   bigint,
  cron_last_run_at    timestamptz,
  db_size_pretty      text,
  open_tickets        bigint,
  errors_24h          bigint
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, extensions, cron
AS $$
  SELECT
    (SELECT count(*) FROM public.properties),
    (SELECT count(*) FROM public.profiles),
    (SELECT count(*) FROM public.profiles WHERE is_admin = true),
    (SELECT count(*) FROM public.event_log WHERE created_at > now() - interval '24 hours'),
    (SELECT count(*) FROM public.purchase_approvals WHERE status = 'pending'),
    (SELECT max(start_time) FROM cron.job_run_details),
    pg_size_pretty(pg_database_size(current_database())),
    (SELECT count(*) FROM public.maintenance_tickets
      WHERE status IN ('open','in_progress')),
    (SELECT count(*) FROM public.event_log
      WHERE created_at > now() - interval '24 hours'
        AND (event_type ILIKE '%error%' OR event_type ILIKE '%failed%'));
$$;

REVOKE ALL ON FUNCTION public.admin_health_snapshot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_health_snapshot() TO authenticated, service_role;

-- ─── 4. admin_cron_jobs_view — overlay of cron.job + run details ────
-- One row per scheduled job with its last run + status. Read by /ops/jobs.

CREATE OR REPLACE VIEW public.admin_cron_jobs_view AS
SELECT
  j.jobid,
  j.jobname,
  j.schedule,
  j.command,
  j.active,
  (
    SELECT start_time FROM cron.job_run_details r
    WHERE r.jobid = j.jobid ORDER BY start_time DESC LIMIT 1
  ) AS last_run_at,
  (
    SELECT status FROM cron.job_run_details r
    WHERE r.jobid = j.jobid ORDER BY start_time DESC LIMIT 1
  ) AS last_status,
  (
    SELECT return_message FROM cron.job_run_details r
    WHERE r.jobid = j.jobid ORDER BY start_time DESC LIMIT 1
  ) AS last_message
FROM cron.job j;

REVOKE ALL ON public.admin_cron_jobs_view FROM PUBLIC;
GRANT SELECT ON public.admin_cron_jobs_view TO authenticated, service_role;
