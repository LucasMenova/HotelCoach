-- QA 01 · Inventário de schema gerado do catálogo (nada escrito à mão além
-- das exceções justificadas). Rodar via scripts/db-local/qa/run-all.sh.
\i :qa_dir/lib.sql

-- Exceções justificadas (mantidas aqui, revisadas no relatório).
CREATE TEMP TABLE qa_allow (kind text, name text, why text);
INSERT INTO qa_allow VALUES
  -- tabelas com property_id cuja policy não usa os helpers de propriedade, mas é por titular
  ('pid_policy', 'ai_messages',              'escopo por ai_threads.auth_user_id = auth.uid() (conversa do próprio usuário)'),
  ('pid_policy', 'notification_preferences', 'linha do próprio usuário (auth_user_id = auth.uid())'),
  ('pid_policy', 'property_memberships',     'usuário só vê os próprios vínculos; escrita só por RPC/servidor'),
  ('pid_policy', 'time_clock_employees',     'titular ou owner/manager do hotel via property_memberships'),
  -- anon pode executar (páginas públicas: motor, check-in online, pesquisa, LGPD, MCP com chave)
  ('anon_exec', 'booking_calendar', 'motor de reservas público'),
  ('anon_exec', 'booking_engine_public', 'motor de reservas público'),
  ('anon_exec', 'booking_search', 'motor de reservas público'),
  ('anon_exec', 'booking_track', 'funil do motor (telemetria)'),
  ('anon_exec', 'checkin_online_context', 'check-in online por token'),
  ('anon_exec', 'checkin_online_save', 'check-in online por token'),
  ('anon_exec', 'checkin_online_sign', 'check-in online por token'),
  ('anon_exec', 'mcp_call', 'servidor MCP: autentica por chave dentro da função'),
  ('anon_exec', 'privacy_public_hotel', 'portal LGPD público'),
  ('anon_exec', 'privacy_public_request_verify', 'portal LGPD público (token)'),
  ('anon_exec', 'public_availability', 'disponibilidade pública'),
  ('anon_exec', 'submit_post_stay_survey', 'pesquisa por token'),
  ('anon_exec', 'submit_pre_checkin', 'pré-check-in por token'),
  ('anon_exec', 'validate_los_for_rate_plan', 'validação de estadia mínima (motor)'),
  ('anon_exec', 'validate_pre_checkin_token', 'pré-check-in por token'),
  ('anon_exec', 'validate_survey_token', 'pesquisa por token'),
  -- helpers internos executáveis por authenticated: puros, sem leitura de dados
  ('internal_exec', 'crm__segment_defs', 'constante'),
  ('internal_exec', 'crm__tag_defs', 'constante'),
  ('internal_exec', 'privacy__retention_defaults', 'constante'),
  ('internal_exec', 'auth__aal', 'lê o próprio JWT'),
  ('internal_exec', 'auth__recovery_hash', 'hash puro (sal + código), sem acesso a tabela'),
  ('internal_exec', 'checkin__mask', 'máscara de texto'),
  ('internal_exec', 'checkin__mask_email', 'máscara de texto'),
  ('internal_exec', 'checkin__request_meta', 'lê headers da requisição'),
  ('internal_exec', 'checkin__safe_inet', 'conversão de texto'),
  ('internal_exec', 'checkin__channel_collects', 'constante'),
  ('internal_exec', 'ops__is_manager', 'só responde sobre o próprio usuário'),
  ('internal_exec', '_rev_easter', 'cálculo de data');

-- ── A. RLS habilitado em toda tabela de public ─────────────────────────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  PERFORM pg_temp.qa_record('A RLS', 'toda tabela de public tem RLS habilitado', n = 0,
    format('%s tabelas sem RLS: %s · total de tabelas: %s', n, coalesce(v, '-'),
      (SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p'))), 'crítico');
END $$;

-- ── B. Tabelas com property_id: policy escopada por propriedade ────────
CREATE TEMP TABLE qa_pid_tables AS
SELECT c.relname AS t,
       (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
          AND NOT p.roles @> '{mh_sql_console}') AS n_pol,
       (SELECT bool_or(coalesce(p.qual, '') || coalesce(p.with_check, '')
                ~ '(user_property_ids|sec_property_ids_with_role|user_role_for|pms_|sec_|staff_is_self)')
          FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
           AND NOT p.roles @> '{mh_sql_console}') AS scoped
  FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'property_id' AND NOT a.attisdropped
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p');

DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(t, ' ') INTO n, v FROM qa_pid_tables
   WHERE n_pol > 0 AND NOT coalesce(scoped, false)
     AND t NOT IN (SELECT name FROM qa_allow WHERE kind = 'pid_policy');
  PERFORM pg_temp.qa_record('B policies', 'tabela com property_id tem policy por propriedade (ou deny-all)', n = 0,
    format('%s fora do padrão: %s · escopadas=%s · deny-all (só RPC/servidor)=%s · exceções=%s',
      n, coalesce(v, '-'),
      (SELECT count(*) FROM qa_pid_tables WHERE scoped),
      (SELECT string_agg(t, ' ') FROM qa_pid_tables WHERE n_pol = 0),
      (SELECT count(*) FROM qa_allow WHERE kind = 'pid_policy')), 'alto');
END $$;

-- ── C. Nenhuma policy permissiva "sempre verdadeira" para clientes ────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(tablename || '.' || policyname || '[' || cmd || ']', ' ') INTO n, v
    FROM pg_policies
   WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
     AND (roles && '{anon,authenticated,public}'::name[])
     AND (   regexp_replace(coalesce(qual, ''), '[()\s]', '', 'g') IN ('true', 'auth.uid()ISNOTNULL', 'auth.role()=''authenticated''::text')
          OR regexp_replace(coalesce(with_check, ''), '[()\s]', '', 'g') IN ('true', 'auth.uid()ISNOTNULL', 'auth.role()=''authenticated''::text'));
  PERFORM pg_temp.qa_record('C policies', 'nenhuma policy USING(true)/auth.uid() IS NOT NULL para anon/authenticated', n = 0,
    format('%s: %s · (policies USING(true) do papel mh_sql_console são do console somente-leitura sem colunas sensíveis: %s)',
      n, coalesce(v, '-'),
      (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND roles @> '{mh_sql_console}')), 'crítico');
END $$;

-- ── D. anon sem privilégio de tabela/view ─────────────────────────────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
     AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT')
       OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE'));
  PERFORM pg_temp.qa_record('D anon', 'anon sem privilégio em tabelas/views de public', n = 0, format('%s: %s', n, coalesce(v, '-')), 'crítico');
END $$;

-- ── E. Views/matviews que furam RLS (dono sem security_invoker) ───────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'm')
     AND has_table_privilege('authenticated', c.oid, 'SELECT')
     AND NOT coalesce(c.reloptions::text[] && '{security_invoker=true,security_invoker=on}', false);
  PERFORM pg_temp.qa_record('E views', 'nenhuma view sem security_invoker legível por authenticated', n = 0,
    format('%s: %s (view roda como o dono e ignora RLS do chamador)', n, coalesce(v, '-')), 'médio');
END $$;

-- ── F. SECURITY DEFINER com search_path fixo ───────────────────────────
DO $$
DECLARE v text; n int; tot int;
BEGIN
  SELECT count(*) INTO tot FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef;
  SELECT count(*), string_agg(p.oid::regprocedure::text, ' ') INTO n, v FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%');
  PERFORM pg_temp.qa_record('F definer', 'toda SECURITY DEFINER fixa search_path', n = 0,
    format('%s de %s sem search_path: %s', n, tot, coalesce(v, '-')), 'alto');
  SELECT count(*), string_agg(DISTINCT c, ' ') INTO n, v FROM pg_proc p, unnest(p.proconfig) c
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND c LIKE 'search_path=%'
     AND c !~ '^search_path="?(public|extensions|pg_temp|pg_catalog|auth|vault|storage|net|cron|information_schema)"?(, *"?(public|extensions|pg_temp|pg_catalog|auth|vault|storage|net|cron|information_schema)"?)*$';
  PERFORM pg_temp.qa_record('F definer', 'search_path das SECURITY DEFINER só tem schemas confiáveis', n = 0,
    format('%s: %s', n, coalesce(v, '-')), 'alto');
  PERFORM pg_temp.qa_record('F definer', 'clientes não criam objetos em public (sequestro de search_path)',
    NOT has_schema_privilege('authenticated', 'public', 'CREATE') AND NOT has_schema_privilege('anon', 'public', 'CREATE'),
    format('authenticated=%s anon=%s', has_schema_privilege('authenticated', 'public', 'CREATE'),
           has_schema_privilege('anon', 'public', 'CREATE')), 'crítico');
END $$;


-- ── F2. Funções que chamam pgcrypto sem qualificar precisam de extensions
--        no search_path (no Supabase o pgcrypto fica no schema extensions).
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(p.oid::regprocedure::text, ' ') INTO n, v FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
     AND p.prosrc ~ '(^|[^.[:alnum:]_])(gen_random_bytes|digest|hmac|crypt|gen_salt|pgp_sym_encrypt|pgp_sym_decrypt)[[:space:]]*\('
     AND coalesce(array_to_string(p.proconfig, ','), '') !~ 'extensions';
  PERFORM pg_temp.qa_record('F definer', 'pgcrypto sem schema só em função com extensions no search_path', n = 0,
    format('%s quebram em runtime (42883): %s', n, coalesce(v, '-')), 'alto');
END $$;

-- ── G. EXECUTE para anon só na allowlist ───────────────────────────────
DO $$
DECLARE v text; n int; tot int;
BEGIN
  SELECT count(*) INTO tot FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('anon', p.oid, 'EXECUTE')
     AND p.prosecdef;
  SELECT count(*), string_agg(p.oid::regprocedure::text, ' ') INTO n, v FROM pg_proc p
    LEFT JOIN pg_depend d ON d.objid = p.oid AND d.deptype = 'e'
   WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('anon', p.oid, 'EXECUTE')
     AND d.objid IS NULL                                   -- funções de extensão (btree_gist) não contam
     AND p.prorettype <> 'trigger'::regtype                -- trigger não é chamável por RPC
     AND p.proname NOT IN (SELECT name FROM qa_allow WHERE kind = 'anon_exec');
  PERFORM pg_temp.qa_record('G anon exec', 'anon só executa funções da allowlist pública', n = 0,
    format('%s fora da allowlist: %s · SECURITY DEFINER executáveis por anon=%s · allowlist=%s',
      n, coalesce(v, '-'), tot, (SELECT count(*) FROM qa_allow WHERE kind = 'anon_exec')), 'crítico');
END $$;

-- ── H. Implementações internas não expostas a authenticated ────────────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(p.oid::regprocedure::text, ' ') INTO n, v FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '(^_|__)'
     AND p.prorettype <> 'trigger'::regtype
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND p.proname NOT IN (SELECT name FROM qa_allow WHERE kind = 'internal_exec');
  PERFORM pg_temp.qa_record('H internas', 'funções internas (_x / x__y) sem EXECUTE para authenticated', n = 0,
    format('%s: %s', n, coalesce(v, '-')), 'alto');
  SELECT count(*), string_agg(p.oid::regprocedure::text, ' ') INTO n, v FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '\_sec\_impl\_%'
     AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'));
  PERFORM pg_temp.qa_record('H internas', 'implementações _sec_impl_* (115) sem EXECUTE para clientes', n = 0,
    format('%s: %s', n, coalesce(v, '-')), 'alto');
END $$;

-- ── I. property_id com FK para properties e índice ─────────────────────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'property_id' AND NOT a.attisdropped
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
     AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f'
                       AND k.conkey[1] = a.attnum AND k.confrelid = 'public.properties'::regclass);
  PERFORM pg_temp.qa_record('I integridade', 'property_id tem FK para properties', n = 0, format('%s sem FK: %s', n, coalesce(v, '-')), 'baixo');
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'property_id' AND NOT a.attisdropped
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
     AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indkey[0] = a.attnum);
  PERFORM pg_temp.qa_record('I integridade', 'property_id é coluna líder de algum índice (RLS filtra por ela)', n = 0,
    format('%s sem índice: %s', n, coalesce(v, '-')), 'baixo');
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
     AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p');
  PERFORM pg_temp.qa_record('I integridade', 'toda tabela tem chave primária', n = 0, format('%s: %s', n, coalesce(v, '-')), 'baixo');
END $$;

-- ── J. Storage e TRUNCATE ─────────────────────────────────────────────
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*), string_agg(id, ' ') INTO n, v FROM storage.buckets WHERE public;
  PERFORM pg_temp.qa_record('J storage', 'nenhum bucket público (documentos, recibos, relatórios)', n = 0,
    format('%s públicos: %s · buckets: %s', n, coalesce(v, '-'), (SELECT string_agg(id, ' ') FROM storage.buckets)), 'alto');
  SELECT count(*), string_agg(c.relname, ' ') INTO n, v FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
     AND (has_table_privilege('authenticated', c.oid, 'TRUNCATE') OR has_table_privilege('anon', c.oid, 'TRUNCATE'));
  PERFORM pg_temp.qa_record('J truncate', 'clientes sem TRUNCATE (ignora RLS)', n = 0, format('%s: %s', n, coalesce(v, '-')), 'crítico');
END $$;

-- ── K. event_log append-only ───────────────────────────────────────────
SELECT pg_temp.qa_t('K event_log', 'gerente não apaga event_log', 'mgr01',
  $q$DELETE FROM event_log WHERE property_id = 'hc-demo-01'$q$, 'blocked', 'alto');
SELECT pg_temp.qa_t('K event_log', 'gerente não reescreve event_log', 'mgr01',
  $q$UPDATE event_log SET payload = '{}' WHERE property_id = 'hc-demo-01'$q$, 'blocked', 'alto');
SELECT pg_temp.qa_t('K event_log', 'service role não reescreve event_log (trigger append-only)', 'service',
  $q$UPDATE event_log SET payload = '{}' WHERE id = (SELECT id FROM event_log LIMIT 1)$q$, 'blocked', 'alto');

\i :qa_dir/footer.sql
