-- Migration 018: Tools for the admin — SQL console + saved queries
-- + property seed helper. Everything is admin-gated (checks
-- admin_current_is_admin() before running).

BEGIN;

-- ══════════════════════════════════════════════════════════════════
-- 1. admin_saved_queries — persistent SQL queries the team can share
-- ══════════════════════════════════════════════════════════════════
-- The idea: someone writes a useful query in the console, clicks
-- "save", and it becomes available to the whole tech team with a
-- friendly name + description. Think "reports library".

CREATE TABLE IF NOT EXISTS admin_saved_queries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  description  text,
  sql          text NOT NULL,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_saved_queries_name
  ON admin_saved_queries(name);

ALTER TABLE admin_saved_queries ENABLE ROW LEVEL SECURITY;

-- Only admins can see or change saved queries
DROP POLICY IF EXISTS "admins_all" ON admin_saved_queries;
CREATE POLICY "admins_all" ON admin_saved_queries
  FOR ALL USING (public.admin_current_is_admin())
  WITH CHECK (public.admin_current_is_admin());

COMMENT ON TABLE public.admin_saved_queries IS
$${"domain":"platform","label":"Saved queries","icon":"Terminal","description":"Biblioteca de queries SQL salvas pela equipe para reuso.","display_fields":["name","description","created_by","created_at"],"order_by":"created_at desc"}$$;

-- ══════════════════════════════════════════════════════════════════
-- 2. admin_run_query(sql, limit_rows) — safe SELECT execution
-- ══════════════════════════════════════════════════════════════════
-- Validations:
--   - must start with SELECT or WITH (case-insensitive, after trimming)
--   - no semicolons except at end (prevents stacking)
--   - blocks dangerous keywords (DROP, DELETE, UPDATE, INSERT, ALTER,
--     TRUNCATE, GRANT, REVOKE, CREATE, pg_read_server_files,
--     pg_ls_dir, COPY)
--   - wraps the user SQL as a subquery returning jsonb, which implicitly
--     fails on any non-SELECT statement
--   - 5-second statement timeout (Postgres-level)
--   - row limit cap 1000 (enforced by outer LIMIT)
--
-- Returns a jsonb array of row objects. Empty array if query produces
-- no rows, or errors out cleanly with a message.

CREATE OR REPLACE FUNCTION public.admin_run_query(
  p_sql        text,
  p_limit_rows int DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_sql_trimmed text;
  v_sql_lower   text;
  v_wrapped     text;
  v_result      jsonb;
  v_limit       int;
  v_forbidden   text[] := ARRAY[
    'drop ', 'delete ', 'update ', 'insert ', 'alter ',
    'truncate ', 'grant ', 'revoke ', 'create ',
    'pg_read_server_files', 'pg_ls_dir', 'pg_read_binary_file',
    'copy ', 'vacuum ', 'analyze ', 'cluster ',
    'reindex ', 'lock ', 'listen ', 'notify ',
    'prepare ', 'deallocate ', 'discard ',
    'set session', 'reset '
  ];
  v_needle text;
BEGIN
  -- Admin gate
  IF NOT public.admin_current_is_admin() THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;

  v_sql_trimmed := btrim(p_sql);
  v_sql_lower := lower(v_sql_trimmed);

  -- Must start with SELECT or WITH (CTE that eventually SELECTs)
  IF v_sql_lower NOT LIKE 'select %'
     AND v_sql_lower NOT LIKE 'with %' THEN
    RAISE EXCEPTION 'query must start with SELECT or WITH'
      USING ERRCODE = '42601';
  END IF;

  -- Strip trailing semicolons
  v_sql_trimmed := regexp_replace(v_sql_trimmed, ';\s*$', '');
  v_sql_lower := lower(v_sql_trimmed);

  -- No internal semicolons (prevents stacked statements)
  IF v_sql_trimmed LIKE '%;%' THEN
    RAISE EXCEPTION 'query cannot contain internal semicolons'
      USING ERRCODE = '42601';
  END IF;

  -- Keyword blacklist (defense in depth — wrapping as subquery
  -- already prevents most of these from executing)
  FOREACH v_needle IN ARRAY v_forbidden LOOP
    IF position(v_needle IN v_sql_lower) > 0 THEN
      RAISE EXCEPTION 'query contains forbidden keyword: %', v_needle
        USING ERRCODE = '42501';
    END IF;
  END LOOP;

  v_limit := GREATEST(1, LEAST(p_limit_rows, 1000));

  -- Statement timeout scoped to this transaction
  PERFORM set_config('statement_timeout', '5s', true);

  -- Wrap the user SQL as a subquery; if it's not a valid SELECT, this
  -- will raise a syntax error. LIMIT caps results; COALESCE returns
  -- empty array when no rows matched.
  v_wrapped := format(
    'SELECT COALESCE(jsonb_agg(to_jsonb(_t)), ''[]''::jsonb)
     FROM (%s LIMIT %s) _t',
    v_sql_trimmed, v_limit
  );

  EXECUTE v_wrapped INTO v_result;

  RETURN COALESCE(v_result, '[]'::jsonb);
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_run_query(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_run_query(text, int)
  TO authenticated;

-- ══════════════════════════════════════════════════════════════════
-- 3. admin_seed_property — populate a property with demo data
-- ══════════════════════════════════════════════════════════════════
-- Useful when you need the dashboards to have data to show (e.g.,
-- /product DAU lights up only if there are events). Dry-run returns
-- the counts it *would* insert without writing anything.

CREATE OR REPLACE FUNCTION public.admin_seed_property(
  p_property_id text,
  p_days_back   int DEFAULT 30,
  p_dry_run     boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_property properties%ROWTYPE;
  v_any_profile_id text;
  v_any_auth_id uuid;
  v_events_inserted int := 0;
  v_expenses_inserted int := 0;
  v_tickets_inserted int := 0;
  v_i int;
  v_day timestamptz;
  v_categories text[] := ARRAY['limpeza','manutencao','mercado','utilidades','jardim','piscina','seguranca'];
  v_priorities text[] := ARRAY['low','medium','high'];
  v_statuses text[] := ARRAY['open','in_progress','resolved'];
BEGIN
  IF NOT public.admin_current_is_admin() THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_property FROM properties WHERE id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'property % not found', p_property_id
      USING ERRCODE = 'P0002';
  END IF;

  -- Do not seed into production-flagged properties
  IF v_property.status = 'prod' THEN
    RAISE EXCEPTION 'cannot seed into property with status=prod'
      USING ERRCODE = '42501';
  END IF;

  -- Pick any profile for the seed to attribute rows to
  SELECT id, auth_user_id INTO v_any_profile_id, v_any_auth_id
  FROM profiles
  WHERE active = true
  LIMIT 1;

  IF v_any_profile_id IS NULL THEN
    RAISE EXCEPTION 'no profiles exist — seed requires at least 1 profile'
      USING ERRCODE = 'P0002';
  END IF;

  -- Counters only — dry-run short-circuits here
  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'dry_run', true,
      'property_id', p_property_id,
      'would_insert', jsonb_build_object(
        'events', p_days_back * 3,
        'expenses', p_days_back,
        'tickets', p_days_back / 3
      )
    );
  END IF;

  -- Seed events: 3 per day going back
  FOR v_i IN 1..p_days_back LOOP
    v_day := now() - (v_i || ' days')::interval;

    INSERT INTO event_log (
      event_type, source_service, property_id, actor_id, actor_role,
      entity_type, entity_id, payload, created_at
    ) VALUES (
      'expense.registered', 'finance-intel', p_property_id,
      v_any_auth_id::text, 'staff',
      'expense', 'exp_seed_' || v_i,
      jsonb_build_object(
        'amount', round((random() * 2000 + 100)::numeric, 2),
        'category', v_categories[1 + floor(random() * array_length(v_categories, 1))::int]
      ),
      v_day
    );
    v_events_inserted := v_events_inserted + 1;

    INSERT INTO event_log (
      event_type, source_service, property_id, actor_id, actor_role,
      entity_type, entity_id, payload, created_at
    ) VALUES (
      'ticket.opened', 'operations', p_property_id,
      v_any_auth_id::text, 'staff',
      'ticket', 'tkt_seed_' || v_i,
      jsonb_build_object(
        'priority', v_priorities[1 + floor(random() * array_length(v_priorities, 1))::int]
      ),
      v_day
    );
    v_events_inserted := v_events_inserted + 1;

    IF random() > 0.5 THEN
      INSERT INTO event_log (
        event_type, source_service, property_id, actor_id, actor_role,
        entity_type, entity_id, payload, created_at
      ) VALUES (
        'ticket.resolved', 'operations', p_property_id,
        v_any_auth_id::text, 'staff',
        'ticket', 'tkt_seed_' || v_i,
        jsonb_build_object('resolved_in_hours', floor(random() * 72)),
        v_day + interval '2 hours'
      );
      v_events_inserted := v_events_inserted + 1;
    END IF;
  END LOOP;

  -- Seed expenses: 1 per day
  FOR v_i IN 1..p_days_back LOOP
    v_day := now() - (v_i || ' days')::interval;
    INSERT INTO expenses (
      id, property_id, date, amount, category, description,
      registered_by, status, created_at
    ) VALUES (
      'exp_seed_' || p_property_id || '_' || v_i,
      p_property_id,
      v_day,
      round((random() * 2000 + 100)::numeric, 2),
      v_categories[1 + floor(random() * array_length(v_categories, 1))::int],
      'Despesa seed dia -' || v_i,
      v_any_profile_id,
      'registered',
      v_day
    ) ON CONFLICT (id) DO NOTHING;
    v_expenses_inserted := v_expenses_inserted + 1;
  END LOOP;

  -- Seed tickets: 1 every 3 days
  FOR v_i IN 1..(p_days_back / 3) LOOP
    v_day := now() - ((v_i * 3) || ' days')::interval;
    INSERT INTO maintenance_tickets (
      id, property_id, title, description, priority, status,
      reported_by, created_at
    ) VALUES (
      'tkt_seed_' || p_property_id || '_' || v_i,
      p_property_id,
      'Ticket seed ' || v_i,
      'Ticket gerado automaticamente pelo seed',
      v_priorities[1 + floor(random() * array_length(v_priorities, 1))::int],
      v_statuses[1 + floor(random() * array_length(v_statuses, 1))::int],
      v_any_profile_id,
      v_day
    ) ON CONFLICT (id) DO NOTHING;
    v_tickets_inserted := v_tickets_inserted + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'dry_run', false,
    'property_id', p_property_id,
    'inserted', jsonb_build_object(
      'events', v_events_inserted,
      'expenses', v_expenses_inserted,
      'tickets', v_tickets_inserted
    )
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_seed_property(text, int, boolean)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_seed_property(text, int, boolean)
  TO authenticated;

-- ══════════════════════════════════════════════════════════════════
-- 4. admin_delete_seed_data — undo what admin_seed_property wrote
-- ══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_delete_seed_data(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_events bigint;
  v_expenses bigint;
  v_tickets bigint;
BEGIN
  IF NOT public.admin_current_is_admin() THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;

  DELETE FROM event_log
  WHERE property_id = p_property_id AND entity_id LIKE '%seed%';
  GET DIAGNOSTICS v_events = ROW_COUNT;

  DELETE FROM expenses WHERE id LIKE 'exp_seed_%';
  GET DIAGNOSTICS v_expenses = ROW_COUNT;

  DELETE FROM maintenance_tickets WHERE id LIKE 'tkt_seed_%';
  GET DIAGNOSTICS v_tickets = ROW_COUNT;

  RETURN jsonb_build_object(
    'deleted', jsonb_build_object(
      'events', v_events,
      'expenses', v_expenses,
      'tickets', v_tickets
    )
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_delete_seed_data(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_seed_data(text) TO authenticated;

COMMIT;
