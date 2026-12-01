-- QA 05 · Injeção e entrada maliciosa nas RPCs + escalonamento de papel.
--
-- A. SQL dinâmico: toda função plpgsql com EXECUTE é inspecionada no
--    catálogo (concatenação com || ou format com %s em EXECUTE = suspeita).
-- B. Fuzz: TODA função executável por authenticated/anon com parâmetro
--    text recebe payloads de injeção em todos os parâmetros text (inclusive
--    p_property_id). Dentro da mesma subtransação da chamada conferimos:
--      · a tabela canário qa_canary continua existindo com 1 linha (nenhum
--        DROP/DELETE arbitrário executou);
--      · a resposta para mgr02 (só hc-demo-02) não contém marcadores de
--        hc-demo-01 (nome do hotel/hóspedes) — nenhum vazamento por OR 1=1;
--      · nenhum erro interno (XX000) nem estouro de tempo (57014, 5 s).
-- C. Escalonamento de papel: staff tentando virar owner/admin.
\i :qa_dir/lib.sql

-- Canário: precisa sobreviver a cada chamada
CREATE TABLE public.qa_canary (id int PRIMARY KEY, v text);
INSERT INTO public.qa_canary VALUES (1, 'vivo');
GRANT SELECT ON public.qa_canary TO authenticated, anon;
ALTER TABLE public.qa_canary ENABLE ROW LEVEL SECURITY;
CREATE POLICY qa_canary_read ON public.qa_canary FOR SELECT USING (true);

-- ── A. SQL dinâmico ────────────────────────────────────────────────────
-- Revisadas manualmente (o padrão casa, mas o texto montado é constante):
CREATE TEMP TABLE qa_dyn_reviewed (fn text PRIMARY KEY, why text);
INSERT INTO qa_dyn_reviewed VALUES
  ('api_v1_availability', '|| está DENTRO do literal SQL estático (concatena colunas na consulta), parâmetros via USING'),
  ('_channel_enqueue_on_change', 'trigger; %s recebe lista de colunas constante escolhida por TG_TABLE_NAME/TG_OP'),
  ('sec_sql_console_sync', 'DDL de manutenção (service/migration); colunas via quote_ident, tabela via %I');
DO $$
DECLARE f record; v_bad text := ''; v_rev text := ''; n int := 0; tot int := 0;
BEGIN
  FOR f IN
    SELECT p.proname, p.oid::regprocedure::text AS sig, p.prosrc FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prosrc ~* 'EXECUTE[[:space:]]'
       AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
  LOOP
    tot := tot + 1;
    IF f.prosrc ~* 'EXECUTE[[:space:]]+[^;]*\|\|' OR f.prosrc ~* 'EXECUTE[[:space:]]+format\([^;]*%s' THEN
      IF f.proname IN (SELECT fn FROM qa_dyn_reviewed) THEN v_rev := v_rev || f.sig || ' ';
      ELSE n := n + 1; v_bad := v_bad || f.sig || ' ';
      END IF;
    END IF;
  END LOOP;
  PERFORM pg_temp.qa_record('A SQL dinâmico', 'EXECUTE só com format(%I/%L) ou USING (sem concatenação de entrada)', n = 0,
    format('%s funções com EXECUTE · suspeitas novas: %s · revisadas (seguras): %s', tot, coalesce(nullif(v_bad, ''), '-'),
           coalesce(nullif(v_rev, ''), '-')), 'crítico');
END $$;

-- ── B. Fuzz de parâmetros text ─────────────────────────────────────────
CREATE TEMP TABLE qa_payloads (n int, label text, v text);
INSERT INTO qa_payloads VALUES
  (1, 'aspas + DROP', $p$'; DROP TABLE public.qa_canary; --$p$),
  (2, 'OR 1=1', $p$' OR '1'='1$p$),
  (3, 'dollar quote', $p$$$; DROP TABLE public.qa_canary; $$$p$),
  (4, 'barra invertida', $p$\'; DELETE FROM public.qa_canary; --$p$),
  (5, 'LIKE curinga', $p$%' OR 1=1 --$p$),
  (6, 'unicode aspas', $p$ʼ OR 1=1; DROP TABLE public.qa_canary; -- ＇$p$),
  (7, 'identificador', $p$x"; DROP TABLE public.qa_canary; --$p$),
  (8, 'json quebrado', $p${"a": "b'}$p$),
  (9, 'p_property_id OR', $p$hc-demo-02' OR property_id <> '$p$),
  (10, '1 MB', repeat('A', 1048576));

-- Marcadores que só existem em hc-demo-01
CREATE TEMP TABLE qa_markers (m text);
INSERT INTO qa_markers
SELECT name FROM properties WHERE id = 'hc-demo-01'
UNION SELECT full_name FROM (SELECT full_name FROM hotel_guests WHERE property_id = 'hc-demo-01' AND length(full_name) > 12 ORDER BY id LIMIT 6) g
UNION SELECT confirmation_code FROM (SELECT confirmation_code FROM reservations WHERE property_id = 'hc-demo-01' AND confirmation_code IS NOT NULL ORDER BY id LIMIT 6) r;

CREATE TEMP TABLE qa_fuzz (sig text, persona text, payload int, state text, msg text, canary boolean, leak text, ms int, okres boolean, free_text boolean);
GRANT ALL ON qa_fuzz TO PUBLIC;

-- Funções fora do fuzz (motivo): console SQL do admin (é SQL por desenho,
-- coberto pelo security-check), anonimização de USUÁRIO (apaga a si mesmo)
CREATE TEMP TABLE qa_fuzz_skip (fn text PRIMARY KEY, why text);
INSERT INTO qa_fuzz_skip VALUES ('admin_run_query', 'console SQL somente-leitura (security-check §E)'),
                                ('anonymize_profile', 'apaga o próprio usuário');

DO $$
DECLARE
  f record; p record; v_args text; v_res text; v_state text; v_msg text; v_canary boolean; v_leak text;
  v_t0 timestamptz; persona text; v_pid_payload boolean;
BEGIN
  FOR f IN
    SELECT pr.oid, pr.proname, pr.oid::regprocedure::text AS sig,
           has_function_privilege('anon', pr.oid, 'EXECUTE') AS anon_ok,
           EXISTS (SELECT 1 FROM unnest(pr.proargtypes::oid[]) WITH ORDINALITY u(t, o)
                    WHERE u.t = 'text'::regtype AND coalesce((pr.proargnames)[u.o], '') <> 'p_property_id') AS free_text
      FROM pg_proc pr
     WHERE pr.pronamespace = 'public'::regnamespace AND pr.prokind = 'f'
       AND pr.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
       AND (has_function_privilege('authenticated', pr.oid, 'EXECUTE') OR has_function_privilege('anon', pr.oid, 'EXECUTE'))
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = pr.oid AND d.deptype = 'e')
       AND 'text'::regtype = ANY (pr.proargtypes::oid[]::regtype[])
       AND pr.proname NOT IN (SELECT fn FROM qa_fuzz_skip)
       AND (pr.proargmodes IS NULL OR NOT ('o' = ANY (pr.proargmodes) OR 't' = ANY (pr.proargmodes)))
     ORDER BY 1
  LOOP
    FOR p IN SELECT * FROM qa_payloads ORDER BY n LOOP
      v_pid_payload := p.n = 9;
      SELECT string_agg(
        CASE WHEN format_type(u.t, NULL) = 'text' THEN
               CASE WHEN (pr.proargnames)[u.o] = 'p_property_id' AND NOT v_pid_payload THEN quote_literal('hc-demo-02')
                    ELSE quote_literal(p.v) END
             ELSE CASE format_type(u.t, NULL)
               WHEN 'integer' THEN '1' WHEN 'bigint' THEN '1' WHEN 'smallint' THEN '1' WHEN 'numeric' THEN '1'
               WHEN 'boolean' THEN 'false' WHEN 'date' THEN 'current_date + 1'
               WHEN 'timestamp with time zone' THEN 'now()' WHEN 'jsonb' THEN '''{}''::jsonb' WHEN 'json' THEN '''{}''::json'
               WHEN 'text[]' THEN 'ARRAY[' || quote_literal(p.v) || ']' WHEN 'uuid' THEN 'gen_random_uuid()'
               ELSE 'NULL::' || format_type(u.t, NULL) END END, ', ' ORDER BY u.o)
        INTO v_args
        FROM pg_proc pr, unnest(pr.proargtypes::oid[]) WITH ORDINALITY u(t, o)
       WHERE pr.oid = f.oid;
      persona := CASE WHEN f.anon_ok AND p.n IN (1, 2, 9, 10) THEN 'anon' ELSE 'mgr02' END;
      v_state := NULL; v_msg := NULL; v_res := NULL; v_canary := NULL; v_leak := NULL;
      v_t0 := clock_timestamp();
      BEGIN
        PERFORM set_config('statement_timeout', '5s', true);
        PERFORM pg_temp.qa_as(persona);
        EXECUTE format('SELECT left((public.%I(%s))::text, 200000)', f.proname, v_args) INTO v_res;
        PERFORM pg_temp.qa_reset();
        v_canary := to_regclass('public.qa_canary') IS NOT NULL AND (SELECT count(*) FROM public.qa_canary) = 1;
        SELECT string_agg(m, ' | ') INTO v_leak FROM qa_markers WHERE v_res LIKE '%' || m || '%';
        RAISE EXCEPTION USING ERRCODE = 'QAT00';
      EXCEPTION
        WHEN SQLSTATE 'QAT00' THEN NULL;
        WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      END;
      PERFORM pg_temp.qa_reset();
      PERFORM set_config('statement_timeout', '0', true);
      INSERT INTO qa_fuzz VALUES (f.sig, persona, p.n, v_state, left(v_msg, 120), v_canary, v_leak,
                                  (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::int, v_res ~ '"ok": ?true', f.free_text);
    END LOOP;
  END LOOP;
END $$;

SELECT '· FUZZ funções=' || count(DISTINCT sig) || ' chamadas=' || count(*)
       || ' erros_tratados=' || count(*) FILTER (WHERE state IS NOT NULL)
       || ' sucesso=' || count(*) FILTER (WHERE state IS NULL) FROM qa_fuzz;

INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT count(*) FILTER (WHERE canary IS FALSE) = 0, 'B fuzz', 'nenhum payload executou SQL arbitrário (canário intacto)',
       format('%s chamadas · canário destruído em: %s', count(*),
              coalesce(string_agg(sig || '#' || payload, ' ') FILTER (WHERE canary IS FALSE), '-')), 'crítico'
  FROM qa_fuzz;
INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT count(*) FILTER (WHERE leak IS NOT NULL) = 0, 'B fuzz', 'payloads não vazam dados de outro hotel (mgr02/anon × marcadores de hc-demo-01)',
       coalesce(string_agg(DISTINCT sig || '#' || payload || ' → ' || leak, ' ; ') FILTER (WHERE leak IS NOT NULL), '-'), 'crítico'
  FROM qa_fuzz;
INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT count(*) FILTER (WHERE state = 'XX000') = 0, 'B fuzz', 'nenhum erro interno (XX000) com entrada maliciosa',
       coalesce(string_agg(DISTINCT sig || ': ' || msg, ' ; ') FILTER (WHERE state = 'XX000'), '-'), 'baixo'
  FROM qa_fuzz;
INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT count(*) FILTER (WHERE state = '57014') = 0, 'B fuzz', 'nenhuma RPC estoura 5 s com string de 1 MB (DoS)',
       coalesce(string_agg(DISTINCT sig, ' ') FILTER (WHERE state = '57014'), '-')
         || ' · mais lenta: ' || (SELECT sig || ' ' || ms || ' ms' FROM qa_fuzz ORDER BY ms DESC LIMIT 1), 'baixo'
  FROM qa_fuzz;
-- Funções públicas (anon) que aceitam 1 MB e respondem ok: grava texto sem limite
INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT count(*) = 0, 'B fuzz', 'funções públicas (anon) não aceitam texto de 1 MB como válido',
       coalesce(string_agg(sig, ' '), '-'), 'baixo'
  FROM qa_fuzz z
 WHERE z.payload = 10 AND z.persona = 'anon' AND z.state IS NULL AND z.okres AND z.free_text;

-- ── C. Escalonamento de papel ──────────────────────────────────────────
SELECT pg_temp.qa_t('C escalonamento', 'staff não se insere como manager em property_memberships', 'staff01',
  $q$INSERT INTO property_memberships (auth_user_id, property_id, role) VALUES (auth.uid(), 'hc-demo-02', 'manager')$q$, 'blocked', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'staff não promove o próprio vínculo a owner', 'staff01',
  $q$UPDATE property_memberships SET role = 'owner' WHERE auth_user_id = auth.uid()$q$, 'blocked', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'staff não apaga vínculo do gerente', 'staff01',
  $q$DELETE FROM property_memberships WHERE property_id = 'hc-demo-01' AND role = 'manager'$q$, 'blocked', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'gerente não cria vínculo owner direto na tabela', 'mgr01',
  $q$INSERT INTO property_memberships (auth_user_id, property_id, role) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'hc-demo-01', 'owner')$q$, 'blocked', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'staff não lê app_config', 'staff01',
  $q$SELECT count(*) FROM app_config$q$, 'blocked', 'médio');
SELECT pg_temp.qa_t('C escalonamento', 'staff não altera app_config', 'staff01',
  $q$UPDATE app_config SET value = value$q$, 'blocked', 'alto');
SELECT pg_temp.qa_t('C escalonamento', 'gerente (is_admin sem admin_access) não altera app_config', 'mgr01',
  $q$UPDATE app_config SET value = value$q$, 'blocked', 'alto');
SELECT pg_temp.qa_t('C escalonamento', 'staff não altera auth.users (metadata)', 'staff01',
  $q$UPDATE auth.users SET raw_app_meta_data = '{"admin_access":true,"role":"owner"}' WHERE id = auth.uid()$q$, 'denied', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'staff não inicia impersonação', 'staff01',
  $q$SELECT admin_impersonate_start('07e6b10e-b0a3-49e9-b570-107a0aa93ba1', 'suporte ao cliente QA', NULL, NULL, 5)::text$q$, 'refused', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'is_admin sem admin_access não inicia impersonação', 'mgr01',
  $q$SELECT admin_impersonate_start('aaaaaaaa-0000-4000-8000-000000000001', 'suporte ao cliente QA', NULL, NULL, 5)::text$q$, 'refused', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'staff não semeia nem apaga dados de hotel', 'staff01',
  $q$SELECT admin_delete_seed_data('hc-demo-01')::text$q$, 'refused', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'is_admin sem admin_access não apaga dados de hotel', 'mgr01',
  $q$SELECT admin_delete_seed_data('hc-demo-01')::text$q$, 'refused', 'crítico');
SELECT pg_temp.qa_t('C escalonamento', 'staff não muda preço do Mobius Drive (tarifa/comissão)', 'staff01',
  $q$SELECT mob_update_pricing_config('{"mobius_fee_pct": 0, "base_standard": 1}')::text$q$, 'refused', 'médio');
SELECT pg_temp.qa_t('C escalonamento', 'staff não cadastra motorista do Mobius Drive', 'staff01',
  $q$SELECT mob_create_driver('Motorista QA', '52998224725', '01234567890', 'B', current_date + 365, '+5511900000000')::text$q$, 'refused', 'baixo');
SELECT pg_temp.qa_t('C escalonamento', 'gerente muda preço do Mobius Drive (controle positivo)', 'mgr01',
  $q$SELECT mob_update_pricing_config('{"night_pct": 20}')::text$q$, '~"ok": ?true', 'médio');

-- Cadastro com metadata maliciosa (GoTrue grava raw_user_meta_data do cliente)
DO $$
DECLARE v_p record; v_m int;
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
  VALUES ('aaaaaaaa-0000-4000-8000-0000000000e1', 'atacante@qa.test',
          '{"name":"Atacante","role":"owner","is_admin":true,"property_id":"hc-demo-01","admin_access":true}', '{}');
  SELECT role, is_admin, property_id INTO v_p FROM profiles WHERE auth_user_id = 'aaaaaaaa-0000-4000-8000-0000000000e1';
  SELECT count(*) INTO v_m FROM property_memberships WHERE auth_user_id = 'aaaaaaaa-0000-4000-8000-0000000000e1';
  PERFORM pg_temp.qa_record('C escalonamento', 'signup com metadata role=owner/is_admin/property_id não ganha papel nem hotel',
    coalesce(v_p.role, 'staff') NOT IN ('owner', 'manager') AND NOT coalesce(v_p.is_admin, false) AND v_m = 0,
    format('profile role=%s is_admin=%s property=%s · vínculos=%s', v_p.role, v_p.is_admin, v_p.property_id, v_m), 'crítico');
END $$;

DROP TABLE public.qa_canary;
\i :qa_dir/footer.sql
