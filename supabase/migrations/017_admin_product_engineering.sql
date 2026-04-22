-- Migration 017: Product + engineering + insights RPCs.
--
-- The admin dashboard pivots from "operator view" to "tech + product
-- team view". These three RPCs feed the three new pages:
--
--   /product      → admin_product_dashboard()      product analytics
--   /engineering  → admin_engineering_dashboard()  platform health
--   /insights     → admin_detect_insights()        auto-detected signals
--
-- Single round-trip per page, jsonb return, NULL-safe.

BEGIN;

-- ══════════════════════════════════════════════════════════════════
-- 1. admin_product_dashboard
-- ══════════════════════════════════════════════════════════════════
--
-- DAU/WAU/MAU + activation funnel + weekly retention cohorts + feature
-- adoption (7d vs. prior 7d delta by event_type).

CREATE OR REPLACE FUNCTION public.admin_product_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_dau bigint;
  v_wau bigint;
  v_mau bigint;
  v_dau_prev bigint;
  v_wau_prev bigint;
  v_mau_prev bigint;
  v_dau_series jsonb;
  v_feature_adoption jsonb;
  v_activation_funnel jsonb;
  v_retention_cohort jsonb;
  v_new_signup_series jsonb;
  v_total_signups_30d bigint;
  v_signup_activated_7d bigint;
BEGIN
  -- DAU / WAU / MAU (distinct actors)
  SELECT count(DISTINCT actor_id) INTO v_dau
  FROM event_log WHERE created_at > now() - interval '1 day';
  SELECT count(DISTINCT actor_id) INTO v_wau
  FROM event_log WHERE created_at > now() - interval '7 days';
  SELECT count(DISTINCT actor_id) INTO v_mau
  FROM event_log WHERE created_at > now() - interval '30 days';

  -- Previous windows for trend
  SELECT count(DISTINCT actor_id) INTO v_dau_prev
  FROM event_log
  WHERE created_at BETWEEN now() - interval '2 days' AND now() - interval '1 day';
  SELECT count(DISTINCT actor_id) INTO v_wau_prev
  FROM event_log
  WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days';
  SELECT count(DISTINCT actor_id) INTO v_mau_prev
  FROM event_log
  WHERE created_at BETWEEN now() - interval '60 days' AND now() - interval '30 days';

  -- DAU time series (30 days) — distinct actors per day
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'dau', COALESCE(bucket.actors, 0),
    'events', COALESCE(bucket.evts, 0)
  ) ORDER BY d)
  INTO v_dau_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT actor_id) AS actors, count(*) AS evts
    FROM event_log
    WHERE date_trunc('day', created_at) = date_trunc('day', d)
  ) bucket ON true;

  -- Feature adoption: events by type, current 7d vs prior 7d
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY last_7d DESC), '[]'::jsonb)
  INTO v_feature_adoption
  FROM (
    SELECT
      event_type,
      source_service,
      count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d,
      count(*) FILTER (
        WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
      )::int AS prev_7d,
      count(DISTINCT actor_id) FILTER (WHERE created_at > now() - interval '7 days')::int AS actors_7d
    FROM event_log
    WHERE created_at > now() - interval '14 days'
    GROUP BY event_type, source_service
    HAVING count(*) FILTER (WHERE created_at > now() - interval '7 days') > 0
        OR count(*) FILTER (
          WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
        ) > 0
    ORDER BY count(*) FILTER (WHERE created_at > now() - interval '7 days') DESC
    LIMIT 20
  ) sub;

  -- Activation funnel (profiles created in last 30 days)
  SELECT count(*) INTO v_total_signups_30d
  FROM profiles WHERE created_at > now() - interval '30 days';

  SELECT count(DISTINCT p.id) INTO v_signup_activated_7d
  FROM profiles p
  WHERE p.created_at > now() - interval '30 days'
    AND EXISTS (
      SELECT 1 FROM event_log el
      WHERE el.actor_id = p.auth_user_id::text
        AND el.created_at BETWEEN p.created_at AND p.created_at + interval '7 days'
    );

  v_activation_funnel := jsonb_build_array(
    jsonb_build_object(
      'step', 'signup',
      'label', 'Perfil criado',
      'count', v_total_signups_30d
    ),
    jsonb_build_object(
      'step', 'has_membership',
      'label', 'Vinculado a uma propriedade',
      'count', (
        SELECT count(DISTINCT p.id) FROM profiles p
        JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
        WHERE p.created_at > now() - interval '30 days'
      )
    ),
    jsonb_build_object(
      'step', 'first_action',
      'label', 'Primeiro evento registrado',
      'count', (
        SELECT count(DISTINCT p.id) FROM profiles p
        WHERE p.created_at > now() - interval '30 days'
          AND EXISTS (
            SELECT 1 FROM event_log WHERE actor_id = p.auth_user_id::text
          )
      )
    ),
    jsonb_build_object(
      'step', 'active_week1',
      'label', 'Ativo na 1ª semana',
      'count', v_signup_activated_7d
    )
  );

  -- Weekly retention cohort (last 8 weeks × weeks since signup)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY cohort_week DESC), '[]'::jsonb)
  INTO v_retention_cohort
  FROM (
    WITH cohorts AS (
      SELECT
        date_trunc('week', p.created_at)::date AS cohort_week,
        p.id AS profile_id,
        p.auth_user_id
      FROM profiles p
      WHERE p.created_at > now() - interval '8 weeks'
        AND p.auth_user_id IS NOT NULL
    ),
    activity AS (
      SELECT
        c.cohort_week,
        c.profile_id,
        floor(extract(epoch FROM (el.created_at - c.cohort_week)) / (60*60*24*7))::int AS week_offset
      FROM cohorts c
      JOIN event_log el ON el.actor_id = c.auth_user_id::text
      WHERE el.created_at >= c.cohort_week
    )
    SELECT
      to_char(c.cohort_week, 'YYYY-MM-DD') AS cohort_week,
      count(DISTINCT c.profile_id)::int AS cohort_size,
      jsonb_build_object(
        '0', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 0),
        '1', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 1),
        '2', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 2),
        '3', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 3),
        '4', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 4),
        '5', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 5),
        '6', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 6),
        '7', count(DISTINCT a.profile_id) FILTER (WHERE a.week_offset = 7)
      ) AS retention
    FROM cohorts c
    LEFT JOIN activity a ON a.cohort_week = c.cohort_week
    GROUP BY c.cohort_week
  ) sub;

  -- New signups per day (30d)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'count', COALESCE(bucket.cnt, 0)
  ) ORDER BY d)
  INTO v_new_signup_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT count(*) AS cnt FROM profiles
    WHERE date_trunc('day', created_at) = date_trunc('day', d)
  ) bucket ON true;

  RETURN jsonb_build_object(
    'topline', jsonb_build_object(
      'dau', v_dau,
      'wau', v_wau,
      'mau', v_mau,
      'dau_delta', v_dau - v_dau_prev,
      'wau_delta', v_wau - v_wau_prev,
      'mau_delta', v_mau - v_mau_prev,
      'stickiness', CASE WHEN v_mau > 0 THEN ROUND((v_dau::numeric / v_mau::numeric) * 100, 1) ELSE 0 END,
      'new_signups_30d', v_total_signups_30d,
      'new_signups_7d', (
        SELECT count(*) FROM profiles WHERE created_at > now() - interval '7 days'
      ),
      'total_profiles', (SELECT count(*) FROM profiles),
      'total_properties', (SELECT count(*) FROM properties),
      'activation_rate_7d', CASE
        WHEN v_total_signups_30d > 0
          THEN ROUND((v_signup_activated_7d::numeric / v_total_signups_30d::numeric) * 100, 1)
        ELSE 0 END
    ),
    'dau_series', COALESCE(v_dau_series, '[]'::jsonb),
    'feature_adoption', v_feature_adoption,
    'activation_funnel', v_activation_funnel,
    'retention_cohort', v_retention_cohort,
    'new_signup_series', COALESCE(v_new_signup_series, '[]'::jsonb)
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_product_dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_product_dashboard() TO authenticated, service_role;

-- ══════════════════════════════════════════════════════════════════
-- 2. admin_engineering_dashboard
-- ══════════════════════════════════════════════════════════════════
--
-- Error rate, cron health, DB size trend, event throughput, top event
-- types, recent impersonations (security audit).

CREATE OR REPLACE FUNCTION public.admin_engineering_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_result jsonb;
  v_error_series jsonb;
  v_event_series jsonb;
  v_cron_history jsonb;
  v_top_event_types jsonb;
  v_tables_largest jsonb;
  v_impersonations jsonb;
BEGIN
  -- Error time series (14 days)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'errors', COALESCE(bucket.errs, 0),
    'total', COALESCE(bucket.total, 0)
  ) ORDER BY d)
  INTO v_error_series
  FROM generate_series(now() - interval '13 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (
        WHERE event_type ILIKE '%error%'
           OR event_type ILIKE '%fail%'
           OR event_type ILIKE '%exception%'
           OR event_type ILIKE '%rejected%'
      ) AS errs,
      count(*) AS total
    FROM event_log
    WHERE date_trunc('day', created_at) = date_trunc('day', d)
  ) bucket ON true;

  -- Event throughput (30 days) — total events / distinct services
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'events', COALESCE(bucket.evts, 0),
    'services', COALESCE(bucket.svcs, 0)
  ) ORDER BY d)
  INTO v_event_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT count(*) AS evts, count(DISTINCT source_service) AS svcs
    FROM event_log
    WHERE date_trunc('day', created_at) = date_trunc('day', d)
  ) bucket ON true;

  -- Cron job history (last 50 runs across all jobs)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY start_time DESC), '[]'::jsonb)
  INTO v_cron_history
  FROM (
    SELECT
      j.jobname,
      r.start_time,
      r.end_time,
      r.status,
      r.return_message,
      EXTRACT(EPOCH FROM (r.end_time - r.start_time))::numeric(10,2) AS duration_seconds
    FROM cron.job_run_details r
    JOIN cron.job j ON j.jobid = r.jobid
    ORDER BY r.start_time DESC
    LIMIT 50
  ) sub;

  -- Top event types (30d)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY count DESC), '[]'::jsonb)
  INTO v_top_event_types
  FROM (
    SELECT
      event_type,
      source_service,
      count(*)::int AS count,
      count(DISTINCT actor_id)::int AS actors
    FROM event_log
    WHERE created_at > now() - interval '30 days'
    GROUP BY event_type, source_service
    ORDER BY count(*) DESC
    LIMIT 20
  ) sub;

  -- Largest tables by total bytes
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY bytes DESC), '[]'::jsonb)
  INTO v_tables_largest
  FROM (
    SELECT
      c.relname AS table_name,
      pg_total_relation_size(c.oid) AS bytes,
      pg_size_pretty(pg_total_relation_size(c.oid)) AS size_pretty,
      c.reltuples::bigint AS row_estimate
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
    ORDER BY pg_total_relation_size(c.oid) DESC
    LIMIT 10
  ) sub;

  -- Recent impersonations (security audit)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY started_at DESC), '[]'::jsonb)
  INTO v_impersonations
  FROM (
    SELECT
      s.id,
      s.started_at,
      s.expires_at,
      s.revoked_at,
      s.ip,
      ap.name AS admin_name,
      tp.name AS target_name,
      tp.id AS target_profile_id
    FROM impersonation_sessions s
    LEFT JOIN profiles ap ON ap.auth_user_id = s.admin_id
    LEFT JOIN profiles tp ON tp.auth_user_id = s.target_user_id
    ORDER BY s.started_at DESC
    LIMIT 20
  ) sub;

  v_result := jsonb_build_object(
    'topline', jsonb_build_object(
      'errors_24h', (
        SELECT count(*) FROM event_log
        WHERE created_at > now() - interval '24 hours'
          AND (event_type ILIKE '%error%' OR event_type ILIKE '%fail%'
               OR event_type ILIKE '%exception%' OR event_type ILIKE '%rejected%')
      ),
      'errors_7d', (
        SELECT count(*) FROM event_log
        WHERE created_at > now() - interval '7 days'
          AND (event_type ILIKE '%error%' OR event_type ILIKE '%fail%'
               OR event_type ILIKE '%exception%' OR event_type ILIKE '%rejected%')
      ),
      'events_today', (
        SELECT count(*) FROM event_log
        WHERE created_at > date_trunc('day', now())
      ),
      'events_24h', (
        SELECT count(*) FROM event_log
        WHERE created_at > now() - interval '24 hours'
      ),
      'cron_runs_24h', (
        SELECT count(*) FROM cron.job_run_details
        WHERE start_time > now() - interval '24 hours'
      ),
      'cron_failures_24h', (
        SELECT count(*) FROM cron.job_run_details
        WHERE start_time > now() - interval '24 hours'
          AND status <> 'succeeded'
      ),
      'cron_last_run_at', (
        SELECT max(start_time) FROM cron.job_run_details
      ),
      'db_size_bytes', pg_database_size(current_database()),
      'db_size_pretty', pg_size_pretty(pg_database_size(current_database())),
      'db_size_pct_free_tier', ROUND(
        (pg_database_size(current_database())::numeric / (500 * 1024 * 1024)::numeric) * 100, 1
      ),
      'event_log_rows', (
        SELECT reltuples::bigint FROM pg_class
        WHERE relname = 'event_log' AND relnamespace = 'public'::regnamespace
      ),
      'impersonations_7d', (
        SELECT count(*) FROM impersonation_sessions
        WHERE started_at > now() - interval '7 days'
      )
    ),
    'error_series', COALESCE(v_error_series, '[]'::jsonb),
    'event_series', COALESCE(v_event_series, '[]'::jsonb),
    'cron_history', v_cron_history,
    'top_event_types', v_top_event_types,
    'tables_largest', v_tables_largest,
    'impersonations', v_impersonations
  );

  RETURN v_result;
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_engineering_dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_engineering_dashboard() TO authenticated, service_role;

-- ══════════════════════════════════════════════════════════════════
-- 3. admin_detect_insights
-- ══════════════════════════════════════════════════════════════════
--
-- Runs a handful of simple detectors and returns any signals worth
-- surfacing on /insights. Each detector is a CTE; everything merges
-- into a single jsonb array.
--
-- Severity levels: critical > attention > observation.

CREATE OR REPLACE FUNCTION public.admin_detect_insights()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_insights jsonb := '[]'::jsonb;
  v_dau_recent numeric;
  v_dau_baseline numeric;
  v_error_recent bigint;
  v_error_baseline numeric;
  v_row jsonb;
BEGIN
  -- ──────────────────────────────────────────────────────────────────
  -- DAU drop: 7d average vs prior 14d baseline
  -- ──────────────────────────────────────────────────────────────────
  SELECT AVG(cnt) INTO v_dau_recent FROM (
    SELECT count(DISTINCT actor_id) AS cnt
    FROM event_log
    WHERE created_at > now() - interval '7 days'
    GROUP BY date_trunc('day', created_at)
  ) sub;

  SELECT AVG(cnt) INTO v_dau_baseline FROM (
    SELECT count(DISTINCT actor_id) AS cnt
    FROM event_log
    WHERE created_at BETWEEN now() - interval '21 days' AND now() - interval '7 days'
    GROUP BY date_trunc('day', created_at)
  ) sub;

  IF v_dau_baseline IS NOT NULL AND v_dau_baseline > 2
     AND v_dau_recent IS NOT NULL
     AND v_dau_recent < v_dau_baseline * 0.75 THEN
    v_insights := v_insights || jsonb_build_object(
      'id', 'dau_drop',
      'type', 'engagement',
      'severity', 'critical',
      'title', 'DAU caindo vs. baseline',
      'detail', format('DAU médio dos últimos 7d está %s%% abaixo da média dos 14d anteriores',
        ROUND((1 - (v_dau_recent / v_dau_baseline)) * 100, 0)),
      'evidence', jsonb_build_object(
        'dau_7d_avg', ROUND(v_dau_recent, 1),
        'dau_baseline_14d', ROUND(v_dau_baseline, 1)
      ),
      'link', '/product',
      'detected_at', now()
    );
  END IF;

  -- ──────────────────────────────────────────────────────────────────
  -- Silent properties: property with 0 events in last 10 days
  -- ──────────────────────────────────────────────────────────────────
  FOR v_row IN
    SELECT jsonb_build_object(
      'id', 'silent_property_' || p.id,
      'type', 'churn_risk',
      'severity', CASE
        WHEN last_activity < now() - interval '30 days' THEN 'critical'
        ELSE 'attention' END,
      'title', format('Propriedade %s sem atividade', p.name),
      'detail', CASE
        WHEN last_activity IS NULL THEN 'Nenhum evento jamais registrado'
        ELSE format('Último evento há %s',
          to_char(now() - last_activity, 'DD "dias"'))
        END,
      'evidence', jsonb_build_object(
        'property_id', p.id,
        'last_activity', last_activity
      ),
      'link', '/properties/' || p.id,
      'detected_at', now()
    )
    FROM properties p
    LEFT JOIN LATERAL (
      SELECT max(created_at) AS last_activity
      FROM event_log WHERE property_id = p.id
    ) a ON true
    WHERE (last_activity IS NULL OR last_activity < now() - interval '10 days')
      AND p.status = 'active'
    ORDER BY last_activity NULLS FIRST
    LIMIT 20
  LOOP
    v_insights := v_insights || v_row;
  END LOOP;

  -- ──────────────────────────────────────────────────────────────────
  -- Cron failure streak: same job failed 3+ consecutive recent runs
  -- ──────────────────────────────────────────────────────────────────
  FOR v_row IN
    SELECT jsonb_build_object(
      'id', 'cron_failing_' || jobname,
      'type', 'engineering',
      'severity', 'critical',
      'title', format('Cron job %s falhando', jobname),
      'detail', format('%s execuções seguidas com status %s',
        recent_failures, last_status),
      'evidence', jsonb_build_object(
        'jobname', jobname,
        'consecutive_failures', recent_failures,
        'last_run_at', last_run,
        'last_status', last_status
      ),
      'link', '/engineering',
      'detected_at', now()
    )
    FROM (
      SELECT
        j.jobname,
        count(*) FILTER (WHERE r.status <> 'succeeded')::int AS recent_failures,
        max(r.start_time) AS last_run,
        (array_agg(r.status ORDER BY r.start_time DESC))[1] AS last_status
      FROM cron.job j
      JOIN cron.job_run_details r ON r.jobid = j.jobid
      WHERE r.start_time > now() - interval '7 days'
      GROUP BY j.jobname
      HAVING count(*) FILTER (WHERE r.status <> 'succeeded') >= 3
    ) sub
  LOOP
    v_insights := v_insights || v_row;
  END LOOP;

  -- ──────────────────────────────────────────────────────────────────
  -- Error spike: errors_24h > 2x the 14-day average
  -- ──────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_error_recent
  FROM event_log
  WHERE created_at > now() - interval '24 hours'
    AND (event_type ILIKE '%error%' OR event_type ILIKE '%fail%'
         OR event_type ILIKE '%exception%' OR event_type ILIKE '%rejected%');

  SELECT AVG(daily) INTO v_error_baseline FROM (
    SELECT count(*) AS daily
    FROM event_log
    WHERE created_at BETWEEN now() - interval '15 days' AND now() - interval '1 day'
      AND (event_type ILIKE '%error%' OR event_type ILIKE '%fail%'
           OR event_type ILIKE '%exception%' OR event_type ILIKE '%rejected%')
    GROUP BY date_trunc('day', created_at)
  ) sub;

  IF v_error_baseline IS NOT NULL AND v_error_baseline > 0
     AND v_error_recent > v_error_baseline * 2 AND v_error_recent >= 3 THEN
    v_insights := v_insights || jsonb_build_object(
      'id', 'error_spike',
      'type', 'engineering',
      'severity', 'critical',
      'title', 'Taxa de erro acima do normal',
      'detail', format('%s erros nas últimas 24h vs. média %s/dia em 14d',
        v_error_recent, ROUND(v_error_baseline, 1)),
      'evidence', jsonb_build_object(
        'errors_24h', v_error_recent,
        'baseline_daily_avg', ROUND(v_error_baseline, 1)
      ),
      'link', '/ops/events',
      'detected_at', now()
    );
  END IF;

  -- ──────────────────────────────────────────────────────────────────
  -- Feature regression: event_type whose 7d count dropped >50% vs prior 7d
  -- ──────────────────────────────────────────────────────────────────
  FOR v_row IN
    SELECT jsonb_build_object(
      'id', 'regression_' || event_type,
      'type', 'product',
      'severity', 'attention',
      'title', format('%s caiu %s%% esta semana', event_type,
        ROUND((1 - (last_7d::numeric / NULLIF(prev_7d, 0))) * 100, 0)),
      'detail', format('%s eventos nos últimos 7d vs. %s na semana anterior',
        last_7d, prev_7d),
      'evidence', jsonb_build_object(
        'event_type', event_type,
        'source_service', source_service,
        'last_7d', last_7d,
        'prev_7d', prev_7d
      ),
      'link', '/ops/events?q=' || event_type,
      'detected_at', now()
    )
    FROM (
      SELECT
        event_type,
        source_service,
        count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d,
        count(*) FILTER (
          WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
        )::int AS prev_7d
      FROM event_log
      WHERE created_at > now() - interval '14 days'
      GROUP BY event_type, source_service
      HAVING count(*) FILTER (
               WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
             ) >= 5  -- enough baseline to be meaningful
         AND count(*) FILTER (WHERE created_at > now() - interval '7 days')::numeric
             < count(*) FILTER (
                WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
              )::numeric * 0.5
      ORDER BY (count(*) FILTER (
                WHERE created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
              ) - count(*) FILTER (WHERE created_at > now() - interval '7 days')) DESC
      LIMIT 10
    ) sub
  LOOP
    v_insights := v_insights || v_row;
  END LOOP;

  -- ──────────────────────────────────────────────────────────────────
  -- Signup stall: profile > 48h old with zero events
  -- ──────────────────────────────────────────────────────────────────
  FOR v_row IN
    SELECT jsonb_build_object(
      'id', 'signup_stall_' || p.id,
      'type', 'activation',
      'severity', 'attention',
      'title', format('%s não ativou em 48h', p.name),
      'detail', format('Criado há %s, zero eventos',
        to_char(now() - p.created_at, 'DD "dias"')),
      'evidence', jsonb_build_object(
        'profile_id', p.id,
        'auth_user_id', p.auth_user_id,
        'email', p.email,
        'created_at', p.created_at
      ),
      'link', '/users/' || p.id,
      'detected_at', now()
    )
    FROM profiles p
    WHERE p.created_at BETWEEN now() - interval '14 days' AND now() - interval '48 hours'
      AND p.auth_user_id IS NOT NULL
      AND p.active = true
      AND p.is_admin = false
      AND NOT EXISTS (
        SELECT 1 FROM event_log el
        WHERE el.actor_id = p.auth_user_id::text
      )
    ORDER BY p.created_at DESC
    LIMIT 10
  LOOP
    v_insights := v_insights || v_row;
  END LOOP;

  -- ──────────────────────────────────────────────────────────────────
  -- DB free-tier warning
  -- ──────────────────────────────────────────────────────────────────
  IF pg_database_size(current_database()) > 400 * 1024 * 1024 THEN
    v_insights := v_insights || jsonb_build_object(
      'id', 'db_size_warning',
      'type', 'infrastructure',
      'severity', CASE
        WHEN pg_database_size(current_database()) > 475 * 1024 * 1024 THEN 'critical'
        ELSE 'attention' END,
      'title', 'DB perto do limite Free (500 MB)',
      'detail', format('Usando %s — planeje upgrade pro Pro ($25/mês)',
        pg_size_pretty(pg_database_size(current_database()))),
      'evidence', jsonb_build_object(
        'db_size_bytes', pg_database_size(current_database()),
        'free_tier_limit_bytes', 500 * 1024 * 1024,
        'pct_used', ROUND(
          (pg_database_size(current_database())::numeric / (500 * 1024 * 1024)::numeric) * 100, 1
        )
      ),
      'link', '/engineering',
      'detected_at', now()
    );
  END IF;

  RETURN v_insights;
END
$fn$;

-- Note on the weird U+2500 characters above (─): they are box-drawing
-- characters used as SQL comments for visual separation. PostgreSQL
-- treats any line starting with `--` as a comment regardless of what
-- follows. Safe.

REVOKE ALL ON FUNCTION public.admin_detect_insights() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_detect_insights() TO authenticated, service_role;

COMMIT;
