-- Migration 016: Aggregates for the 4 domain dashboards.
--
--   /domains/finance      → admin_finance_dashboard(p_property_id)
--   /domains/operations   → admin_operations_dashboard(p_property_id)
--   /domains/wellness     → admin_wellness_dashboard(p_property_id)
--   /domains/people       → admin_people_dashboard()  (global only)
--
-- Each returns a single jsonb object so the page renders with one
-- server round-trip. p_property_id = NULL means "all properties".

BEGIN;

-- ══════════════════════════════════════════════════════════════════
-- 1. admin_finance_dashboard
-- ══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_finance_dashboard(
  p_property_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_result jsonb;
  v_spent_30d numeric;
  v_spent_prev_30d numeric;
  v_spend_series jsonb;
  v_top_categories jsonb;
  v_top_suppliers jsonb;
  v_approvals jsonb;
  v_capex_active jsonb;
  v_biggest jsonb;
BEGIN
  -- Top-line: spent in the last 30 days
  SELECT COALESCE(sum(amount), 0)
  INTO v_spent_30d
  FROM expenses
  WHERE date > now() - interval '30 days'
    AND (p_property_id IS NULL OR property_id = p_property_id);

  SELECT COALESCE(sum(amount), 0)
  INTO v_spent_prev_30d
  FROM expenses
  WHERE date BETWEEN now() - interval '60 days' AND now() - interval '30 days'
    AND (p_property_id IS NULL OR property_id = p_property_id);

  -- Spend series: one bucket per day for last 30 days (zero-filled)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'total', COALESCE(bucket.total, 0),
    'count', COALESCE(bucket.cnt, 0)
  ) ORDER BY d)
  INTO v_spend_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT sum(amount) AS total, count(*) AS cnt
    FROM expenses e
    WHERE date_trunc('day', e.date) = date_trunc('day', d)
      AND (p_property_id IS NULL OR e.property_id = p_property_id)
  ) bucket ON true;

  -- Top categories (last 30d)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY total DESC), '[]'::jsonb)
  INTO v_top_categories
  FROM (
    SELECT category, sum(amount)::numeric AS total, count(*)::int AS count
    FROM expenses
    WHERE date > now() - interval '30 days'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    GROUP BY category
    ORDER BY sum(amount) DESC
    LIMIT 10
  ) sub;

  -- Top suppliers (last 30d)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY total DESC), '[]'::jsonb)
  INTO v_top_suppliers
  FROM (
    SELECT
      COALESCE(supplier_name, '— sem fornecedor') AS supplier_name,
      sum(amount)::numeric AS total,
      count(*)::int AS count
    FROM expenses
    WHERE date > now() - interval '30 days'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    GROUP BY supplier_name
    ORDER BY sum(amount) DESC
    LIMIT 10
  ) sub;

  -- Pending approvals (top 10 by amount)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY amount DESC), '[]'::jsonb)
  INTO v_approvals
  FROM (
    SELECT id, item, amount, category, requested_by, requested_at, property_id
    FROM purchase_approvals
    WHERE status = 'pending'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY amount DESC
    LIMIT 10
  ) sub;

  -- Active CAPEX projects
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY start_date DESC), '[]'::jsonb)
  INTO v_capex_active
  FROM (
    SELECT id, name, total_budget, status, start_date, expected_end_date, property_id
    FROM capex_projects
    WHERE status IN ('in_progress', 'approved', 'proposed')
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY start_date DESC
    LIMIT 10
  ) sub;

  -- Biggest 5 expenses in last 30d (outliers for quick scan)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY amount DESC), '[]'::jsonb)
  INTO v_biggest
  FROM (
    SELECT id, date, amount, category, description, supplier_name, property_id
    FROM expenses
    WHERE date > now() - interval '30 days'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY amount DESC
    LIMIT 5
  ) sub;

  v_result := jsonb_build_object(
    'topline', jsonb_build_object(
      'spent_30d', v_spent_30d,
      'spent_prev_30d', v_spent_prev_30d,
      'delta_pct', CASE
        WHEN v_spent_prev_30d > 0
          THEN ROUND(((v_spent_30d - v_spent_prev_30d) / v_spent_prev_30d * 100)::numeric, 1)
        ELSE NULL END,
      'approvals_pending', (
        SELECT count(*) FROM purchase_approvals
        WHERE status = 'pending'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'approvals_amount', (
        SELECT COALESCE(sum(amount), 0) FROM purchase_approvals
        WHERE status = 'pending'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'capex_active', (
        SELECT count(*) FROM capex_projects
        WHERE status IN ('in_progress', 'approved', 'proposed')
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'capex_budget', (
        SELECT COALESCE(sum(total_budget), 0) FROM capex_projects
        WHERE status IN ('in_progress', 'approved', 'proposed')
          AND (p_property_id IS NULL OR property_id = p_property_id)
      )
    ),
    'spend_series', COALESCE(v_spend_series, '[]'::jsonb),
    'top_categories', v_top_categories,
    'top_suppliers', v_top_suppliers,
    'approvals', v_approvals,
    'capex_active', v_capex_active,
    'biggest_expenses', v_biggest
  );

  RETURN v_result;
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_finance_dashboard(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_finance_dashboard(text) TO authenticated, service_role;

-- ══════════════════════════════════════════════════════════════════
-- 2. admin_operations_dashboard
-- ══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_operations_dashboard(
  p_property_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_result jsonb;
  v_tickets_by_priority jsonb;
  v_tickets_series jsonb;
  v_semaphore jsonb;
  v_preventives_due jsonb;
  v_inventory_low jsonb;
  v_deliveries_pending jsonb;
  v_checklist_overdue jsonb;
BEGIN
  -- Tickets by priority (status in open,in_progress)
  SELECT COALESCE(jsonb_object_agg(priority, cnt), '{}'::jsonb)
  INTO v_tickets_by_priority
  FROM (
    SELECT priority, count(*)::int AS cnt
    FROM maintenance_tickets
    WHERE status IN ('open', 'in_progress')
      AND (p_property_id IS NULL OR property_id = p_property_id)
    GROUP BY priority
  ) sub;

  -- Tickets opened/resolved per day (14 days)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'opened', COALESCE(bucket.opened, 0),
    'resolved', COALESCE(bucket.resolved, 0)
  ) ORDER BY d)
  INTO v_tickets_series
  FROM generate_series(now() - interval '13 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (WHERE date_trunc('day', created_at) = date_trunc('day', d)) AS opened,
      count(*) FILTER (WHERE date_trunc('day', resolved_at) = date_trunc('day', d)) AS resolved
    FROM maintenance_tickets t
    WHERE (p_property_id IS NULL OR t.property_id = p_property_id)
  ) bucket ON true;

  -- Semaphore areas
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY property_id, name), '[]'::jsonb)
  INTO v_semaphore
  FROM (
    SELECT id, property_id, name, status, summary, details, icon
    FROM semaphore_areas
    WHERE (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY property_id, name
  ) sub;

  -- Preventives due in next 14 days (or overdue)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY next_due ASC), '[]'::jsonb)
  INTO v_preventives_due
  FROM (
    SELECT id, name, area, next_due, last_done, property_id,
           (next_due < now()) AS overdue
    FROM preventive_maintenance
    WHERE next_due < now() + interval '14 days'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY next_due ASC
    LIMIT 15
  ) sub;

  -- Inventory items below threshold
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY shortage DESC), '[]'::jsonb)
  INTO v_inventory_low
  FROM (
    SELECT id, name, category, current_quantity, minimum_threshold, unit, status,
           (minimum_threshold - current_quantity) AS shortage,
           property_id
    FROM inventory_items
    WHERE current_quantity <= minimum_threshold
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY (minimum_threshold - current_quantity) DESC
    LIMIT 15
  ) sub;

  -- Deliveries: pending or in transit
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY estimated_arrival ASC NULLS LAST), '[]'::jsonb)
  INTO v_deliveries_pending
  FROM (
    SELECT id, description, carrier, status, ordered_at, estimated_arrival, property_id
    FROM deliveries
    WHERE status NOT IN ('arrived', 'delivered', 'cancelled')
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY estimated_arrival ASC NULLS LAST
    LIMIT 10
  ) sub;

  -- Checklist executions overdue or due today
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY due_date ASC), '[]'::jsonb)
  INTO v_checklist_overdue
  FROM (
    SELECT id, template_id, assigned_to_name, status, due_date, completion_percentage, property_id,
           (due_date < now() AND status != 'completed') AS overdue
    FROM checklist_executions
    WHERE status != 'completed'
      AND due_date < now() + interval '2 days'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY due_date ASC
    LIMIT 15
  ) sub;

  v_result := jsonb_build_object(
    'topline', jsonb_build_object(
      'tickets_open', (
        SELECT count(*) FROM maintenance_tickets
        WHERE status IN ('open', 'in_progress')
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'tickets_by_priority', v_tickets_by_priority,
      'preventives_overdue', (
        SELECT count(*) FROM preventive_maintenance
        WHERE next_due < now()
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'inventory_low', (
        SELECT count(*) FROM inventory_items
        WHERE current_quantity <= minimum_threshold
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'deliveries_pending', (
        SELECT count(*) FROM deliveries
        WHERE status NOT IN ('arrived', 'delivered', 'cancelled')
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'checklists_overdue', (
        SELECT count(*) FROM checklist_executions
        WHERE due_date < now() AND status != 'completed'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'checklists_completion_7d', (
        SELECT ROUND(
          CASE WHEN count(*) = 0 THEN 0
               ELSE count(*) FILTER (WHERE status = 'completed')::numeric / count(*)::numeric * 100
          END, 1)
        FROM checklist_executions
        WHERE due_date > now() - interval '7 days'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      )
    ),
    'tickets_series', COALESCE(v_tickets_series, '[]'::jsonb),
    'semaphore', v_semaphore,
    'preventives_due', v_preventives_due,
    'inventory_low', v_inventory_low,
    'deliveries_pending', v_deliveries_pending,
    'checklist_overdue', v_checklist_overdue
  );

  RETURN v_result;
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_operations_dashboard(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_operations_dashboard(text) TO authenticated, service_role;

-- ══════════════════════════════════════════════════════════════════
-- 3. admin_wellness_dashboard
-- ══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_wellness_dashboard(
  p_property_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_result jsonb;
  v_sessions_series jsonb;
  v_top_users jsonb;
  v_equipment jsonb;
  v_automations jsonb;
BEGIN
  -- Sessions per day (last 30 days)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'count', COALESCE(bucket.cnt, 0),
    'minutes', COALESCE(bucket.mins, 0),
    'calories', COALESCE(bucket.cals, 0)
  ) ORDER BY d)
  INTO v_sessions_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT count(*) AS cnt,
           sum(duration_minutes) AS mins,
           sum(calories_burned) AS cals
    FROM wellness_sessions ws
    WHERE date_trunc('day', ws.start_time) = date_trunc('day', d)
      AND (p_property_id IS NULL OR ws.property_id = p_property_id)
  ) bucket ON true;

  -- Top users by sessions (30d)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY sessions DESC), '[]'::jsonb)
  INTO v_top_users
  FROM (
    SELECT
      user_id,
      user_name,
      count(*)::int AS sessions,
      COALESCE(sum(duration_minutes), 0)::int AS minutes,
      COALESCE(sum(calories_burned), 0)::int AS calories
    FROM wellness_sessions
    WHERE start_time > now() - interval '30 days'
      AND (p_property_id IS NULL OR property_id = p_property_id)
    GROUP BY user_id, user_name
    ORDER BY count(*) DESC
    LIMIT 10
  ) sub;

  -- Equipment
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY property_id, name), '[]'::jsonb)
  INTO v_equipment
  FROM (
    SELECT id, property_id, name, model, area, status, last_used, next_maintenance_due
    FROM gym_equipment
    WHERE (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY property_id, name
  ) sub;

  -- Automations
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY property_id, type), '[]'::jsonb)
  INTO v_automations
  FROM (
    SELECT id, property_id, type, enabled, delay_minutes, assign_to_role, description
    FROM wellness_automations
    WHERE (p_property_id IS NULL OR property_id = p_property_id)
    ORDER BY property_id, type
  ) sub;

  v_result := jsonb_build_object(
    'topline', jsonb_build_object(
      'sessions_30d', (
        SELECT count(*) FROM wellness_sessions
        WHERE start_time > now() - interval '30 days'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'minutes_30d', (
        SELECT COALESCE(sum(duration_minutes), 0) FROM wellness_sessions
        WHERE start_time > now() - interval '30 days'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'calories_30d', (
        SELECT COALESCE(sum(calories_burned), 0) FROM wellness_sessions
        WHERE start_time > now() - interval '30 days'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'unique_users_7d', (
        SELECT count(DISTINCT user_id) FROM wellness_sessions
        WHERE start_time > now() - interval '7 days'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'unique_users_30d', (
        SELECT count(DISTINCT user_id) FROM wellness_sessions
        WHERE start_time > now() - interval '30 days'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'equipment_total', (
        SELECT count(*) FROM gym_equipment
        WHERE (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'equipment_ok', (
        SELECT count(*) FROM gym_equipment
        WHERE status = 'operational'
          AND (p_property_id IS NULL OR property_id = p_property_id)
      ),
      'automations_enabled', (
        SELECT count(*) FROM wellness_automations
        WHERE enabled = true
          AND (p_property_id IS NULL OR property_id = p_property_id)
      )
    ),
    'sessions_series', COALESCE(v_sessions_series, '[]'::jsonb),
    'top_users', v_top_users,
    'equipment', v_equipment,
    'automations', v_automations
  );

  RETURN v_result;
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_wellness_dashboard(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_wellness_dashboard(text) TO authenticated, service_role;

-- ══════════════════════════════════════════════════════════════════
-- 4. admin_people_dashboard
-- ══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_people_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_result jsonb;
  v_events_series jsonb;
  v_by_role jsonb;
  v_staff_top jsonb;
  v_new_profiles_series jsonb;
BEGIN
  -- Events + unique actors per day (last 30 days)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'events', COALESCE(bucket.evts, 0),
    'actors', COALESCE(bucket.actors, 0)
  ) ORDER BY d)
  INTO v_events_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT count(*) AS evts, count(DISTINCT actor_id) AS actors
    FROM event_log
    WHERE date_trunc('day', created_at) = date_trunc('day', d)
  ) bucket ON true;

  -- New profiles per day (last 30 days)
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d::date, 'YYYY-MM-DD'),
    'count', COALESCE(bucket.cnt, 0)
  ) ORDER BY d)
  INTO v_new_profiles_series
  FROM generate_series(now() - interval '29 days', now(), interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT count(*) AS cnt
    FROM profiles
    WHERE date_trunc('day', created_at) = date_trunc('day', d)
  ) bucket ON true;

  -- Event counts by role (last 30d)
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY events DESC), '[]'::jsonb)
  INTO v_by_role
  FROM (
    SELECT COALESCE(actor_role, '—') AS role,
           count(*)::int AS events,
           count(DISTINCT actor_id)::int AS actors
    FROM event_log
    WHERE created_at > now() - interval '30 days'
    GROUP BY actor_role
    ORDER BY count(*) DESC
  ) sub;

  -- Staff performance top 10
  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY current_score DESC), '[]'::jsonb)
  INTO v_staff_top
  FROM (
    SELECT sp.staff_id, p.name, sp.property_id, sp.current_score, sp.level, sp.trend
    FROM staff_performance sp
    LEFT JOIN profiles p ON p.id = sp.staff_id
    ORDER BY sp.current_score DESC
    LIMIT 10
  ) sub;

  v_result := jsonb_build_object(
    'topline', jsonb_build_object(
      'total_profiles', (SELECT count(*) FROM profiles),
      'active_profiles', (SELECT count(*) FROM profiles WHERE active = true),
      'admins', (SELECT count(*) FROM profiles WHERE is_admin = true),
      'new_30d', (
        SELECT count(*) FROM profiles
        WHERE created_at > now() - interval '30 days'
      ),
      'dau', (
        SELECT count(DISTINCT actor_id) FROM event_log
        WHERE created_at > now() - interval '1 day'
      ),
      'wau', (
        SELECT count(DISTINCT actor_id) FROM event_log
        WHERE created_at > now() - interval '7 days'
      ),
      'mau', (
        SELECT count(DISTINCT actor_id) FROM event_log
        WHERE created_at > now() - interval '30 days'
      ),
      'memberships_total', (SELECT count(*) FROM property_memberships),
      'impersonations_30d', (
        SELECT count(*) FROM impersonation_sessions
        WHERE started_at > now() - interval '30 days'
      )
    ),
    'events_series', COALESCE(v_events_series, '[]'::jsonb),
    'new_profiles_series', COALESCE(v_new_profiles_series, '[]'::jsonb),
    'by_role', v_by_role,
    'staff_top', v_staff_top
  );

  RETURN v_result;
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_people_dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_people_dashboard() TO authenticated, service_role;

COMMIT;
