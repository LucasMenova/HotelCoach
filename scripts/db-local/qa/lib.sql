-- Helpers comuns da suíte QA (scripts/db-local/qa/run-all.sh). NÃO é migration.
--
-- Mesmo modelo do security-check: cada teste roda com o contexto que o
-- PostgREST monta (SET ROLE + request.jwt.claims da persona), dentro de uma
-- subtransação desfeita; o arquivo inteiro termina em ROLLBACK.
--
-- Personas (fixtures/security-personas.sql):
--   anon · service · nouid (authenticated sem sub)
--   staff01 (staff hc-demo-01) · subject (staff hc-demo-01, titular LGPD)
--   mgr01 (gerente demo: manager de hc-demo-01/02/03, sem admin_access)
--   admin (mgr01 + app_metadata.admin_access) · mgr02 (manager só de hc-demo-02)
--
-- Expectativas de qa_t:
--   denied            SQLSTATE 42501
--   blocked           42501 OU 0 linhas afetadas OU erro de CHECK/RLS (nada gravado)
--   refused           42501 ou resposta/erro de recusa (forbidden, ok:false, not_found…)
--   ok                sem erro
--   rows=N | value=X  | sqlstate=XXXXX
--   ~regex            o texto do 1º valor casa com a regex (case-insensitive)
--   !~regex           o texto do 1º valor NÃO casa com a regex
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
SET client_min_messages = warning;

BEGIN;

CREATE TEMP TABLE qa_results (n serial, ok boolean, area text, name text, detail text, sev text);
GRANT ALL ON qa_results TO PUBLIC;
GRANT ALL ON SEQUENCE qa_results_n_seq TO PUBLIC;
-- Valores compartilhados entre blocos (ids criados no teste)
CREATE TEMP TABLE qa_vars (k text PRIMARY KEY, v text);
GRANT ALL ON qa_vars TO PUBLIC;

CREATE FUNCTION pg_temp.qa_claims(p_persona text, OUT o_role text, OUT o_claims jsonb)
LANGUAGE plpgsql AS $$
BEGIN
  CASE p_persona
    WHEN 'anon'    THEN o_role := 'anon'; o_claims := '{"role":"anon"}';
    WHEN 'service' THEN o_role := 'service_role'; o_claims := '{"role":"service_role"}';
    WHEN 'nouid'   THEN o_role := 'authenticated'; o_claims := '{"role":"authenticated"}';
    WHEN 'staff01' THEN o_role := 'authenticated';
      o_claims := '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated","app_metadata":{"role":"staff"}}';
    WHEN 'mgr02'   THEN o_role := 'authenticated';
      o_claims := '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated","app_metadata":{"role":"manager"}}';
    WHEN 'subject' THEN o_role := 'authenticated';
      o_claims := '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated","app_metadata":{"role":"staff"}}';
    WHEN 'mgr01'   THEN o_role := 'authenticated';
      o_claims := '{"sub":"07e6b10e-b0a3-49e9-b570-107a0aa93ba1","role":"authenticated","app_metadata":{"role":"manager"}}';
    WHEN 'admin'   THEN o_role := 'authenticated';
      o_claims := '{"sub":"07e6b10e-b0a3-49e9-b570-107a0aa93ba1","role":"authenticated","app_metadata":{"role":"manager","admin_access":true}}';
    ELSE RAISE EXCEPTION 'persona desconhecida: %', p_persona;
  END CASE;
END $$;

CREATE FUNCTION pg_temp.qa_as(p_persona text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
  c := pg_temp.qa_claims(p_persona);
  PERFORM set_config('request.jwt.claims', c.o_claims::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(c.o_claims ->> 'sub', ''), true);
  PERFORM set_config('request.jwt.claim.role', c.o_role, true);
  PERFORM set_config('role', c.o_role, true);
END $$;

CREATE FUNCTION pg_temp.qa_reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  RESET ROLE;
END $$;

CREATE FUNCTION pg_temp.qa_record(p_area text, p_name text, p_ok boolean, p_detail text, p_sev text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO qa_results (ok, area, name, detail, sev) VALUES (coalesce(p_ok, false), p_area, p_name, coalesce(p_detail, '-'), p_sev) $$;

CREATE FUNCTION pg_temp.qa_set(p_k text, p_v text) RETURNS void
LANGUAGE sql AS $$ INSERT INTO qa_vars VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v $$;
CREATE FUNCTION pg_temp.qa_get(p_k text) RETURNS text
LANGUAGE sql AS $$ SELECT v FROM qa_vars WHERE k = p_k $$;

-- Executa p_sql como a persona (subtransação desfeita) e devolve
-- (estado, valor/linhas, mensagem). Não registra nada.
CREATE FUNCTION pg_temp.qa_exec(p_persona text, p_sql text, OUT o_state text, OUT o_got text, OUT o_msg text)
LANGUAGE plpgsql AS $$
DECLARE v_txt text; v_rc bigint;
BEGIN
  BEGIN
    PERFORM pg_temp.qa_as(p_persona);
    IF p_sql ~* '^[[:space:]]*(select|with|values|table)[[:space:]]' THEN
      EXECUTE p_sql INTO v_txt;
      o_got := 'value=' || coalesce(v_txt, '<null>');
    ELSE
      EXECUTE p_sql;
      GET DIAGNOSTICS v_rc = ROW_COUNT;
      o_got := 'rows=' || v_rc;
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'QAT00';
  EXCEPTION
    WHEN SQLSTATE 'QAT00' THEN NULL;
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS o_state = RETURNED_SQLSTATE, o_msg = MESSAGE_TEXT;
      o_got := 'sqlstate=' || o_state;
  END;
  PERFORM pg_temp.qa_reset();
END $$;

CREATE FUNCTION pg_temp.qa_match(p_expect text, p_state text, p_got text, p_msg text DEFAULT NULL) RETURNS boolean
LANGUAGE sql AS $$
  SELECT CASE
    WHEN p_expect = 'denied'  THEN p_state = '42501'
    WHEN p_expect = 'refused' THEN coalesce(p_state = '42501', false)
                                OR (coalesce(p_got, '') || ' ' || coalesce(p_msg, '')) ~* '(forbidden|"ok": ?false|not_found|unauthori|permission denied|manager_only)'
    WHEN p_expect = 'blocked' THEN p_state IN ('42501', '23514', '22023', 'P0001') OR p_got IN ('rows=0', 'value=0', 'value=<null>')
    WHEN p_expect = 'ok'      THEN p_state IS NULL
    WHEN left(p_expect, 2) = '!~' THEN p_state IS NULL AND NOT (p_got ~* substr(p_expect, 3))
    WHEN left(p_expect, 1) = '~'  THEN p_state IS NULL AND p_got ~* substr(p_expect, 2)
    ELSE p_got = p_expect
  END
$$;

CREATE FUNCTION pg_temp.qa_t(p_area text, p_name text, p_persona text, p_sql text, p_expect text, p_sev text DEFAULT 'alto')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  r := pg_temp.qa_exec(p_persona, p_sql);
  PERFORM pg_temp.qa_record(p_area, p_name, pg_temp.qa_match(p_expect, r.o_state, r.o_got, r.o_msg),
    p_persona || ' · ' || left(r.o_got, 160) || ' (esperado ' || p_expect || ')'
      || CASE WHEN r.o_msg IS NOT NULL THEN ' · ' || left(r.o_msg, 120) ELSE '' END, p_sev);
END $$;

-- Expectativa sobre um valor calculado fora (já como superusuário).
CREATE FUNCTION pg_temp.qa_eq(p_area text, p_name text, p_got anyelement, p_want anyelement, p_sev text DEFAULT 'alto')
RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.qa_record(p_area, p_name, p_got IS NOT DISTINCT FROM p_want,
    'obtido=' || coalesce(left(p_got::text, 200), '<null>') || ' esperado=' || coalesce(left(p_want::text, 200), '<null>'), p_sev)
$$;

-- Default privileges da 115 tiram EXECUTE de PUBLIC: libera os helpers
-- temporários para serem chamados depois de um qa_as() (papel de cliente).
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace = pg_my_temp_schema() LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC', f.sig);
  END LOOP;
END $$;
