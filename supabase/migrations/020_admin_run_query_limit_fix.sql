-- Migration 020: Fix admin_run_query to tolerate a user-supplied
-- LIMIT clause in the query. Previously the wrap appended our safety
-- LIMIT directly after the user SQL, producing "LIMIT 10 LIMIT 100"
-- which is a syntax error.
--
-- The fix wraps the user SQL in an inner subquery first, then applies
-- our outer LIMIT. Works with or without a user-supplied LIMIT and
-- respects the user's ORDER BY.

BEGIN;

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
    'copy ', 'vacuum ', 'cluster ',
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

  -- Must start with SELECT or WITH followed by any whitespace
  IF v_sql_lower !~ '^(select|with)[[:space:]]' THEN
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

  -- Wrap user SQL through TWO subqueries so a user-supplied LIMIT
  -- lives inside its own scope and our outer LIMIT is applied
  -- independently. Order:
  --   _inner: runs the user query verbatim (respects their LIMIT + ORDER BY)
  --   middle: applies our safety LIMIT (caps rows regardless)
  --   outer: aggregates to jsonb
  v_wrapped := format(
    'SELECT COALESCE(jsonb_agg(to_jsonb(_t)), ''[]''::jsonb)
     FROM (SELECT * FROM (%s) _inner LIMIT %s) _t',
    v_sql_trimmed, v_limit
  );

  EXECUTE v_wrapped INTO v_result;

  RETURN COALESCE(v_result, '[]'::jsonb);
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_run_query(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_run_query(text, int)
  TO authenticated;

COMMIT;
