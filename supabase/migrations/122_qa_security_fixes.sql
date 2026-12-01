-- Migration 122: correções da rodada de QA de integração e segurança.
--
-- Relatório: docs/qa/relatorio-integracao-seguranca-2026-12.md
-- Prova executável: scripts/db-local/qa/run-all.sh (+ security-check.sh).
--
--   §1  pgcrypto fora do search_path. generate_pre_checkin_token (wrapper da
--       115 sobre _sec_impl_generate_pre_checkin_token) e
--       generate_post_stay_survey chamam gen_random_bytes sem schema, mas
--       têm search_path = public desde a 055/099. No Supabase o pgcrypto
--       mora em `extensions`: as duas falhavam com 42883 e os botões "Gerar
--       link de pré-check-in" / "Enviar pesquisa" da reserva quebravam.
--   §2  Staff lia finanças pelos RPCs. A 115 fechou as TABELAS de finanças,
--       pagamentos, city ledger, pré-check-in e canais para owner/manager,
--       mas 45 RPCs SECURITY DEFINER de leitura (DRE, P&L, painel do dono,
--       KPIs de pagamento, folios em aberto com e-mail do hóspede, city
--       ledger, canais, integrações, recibos de despesa, LGPD, RMS, analytics
--       com PII…) só checavam membership: qualquer staff recebia tudo pelo
--       PostgREST. Mesmo padrão da 115 §4.2: a implementação vira
--       _sec_impl_<nome> sem EXECUTE para clientes e um wrapper com a mesma
--       assinatura exige owner/manager. Nenhuma tela /staff usa estas RPCs.
--       Fora de propósito: fiscal_* e fnrh_* (papel decidido pelo domínio
--       fiscal — fiscal_require_role da 110, revisto na 121 §6).
--   §3  fb_list_outlets(p_property_id) não checava membership: qualquer
--       usuário autenticado lia pontos de venda, mesas ocupadas, comandas
--       abertas e faturamento do dia de OUTRO hotel. Agora exige vínculo.
--   §4  Mobius Drive: mob_update_pricing_config (tarifas e comissão) e os
--       cadastros de motorista/veículo/pacote aceitavam staff. Owner/manager.
--   §5  admin_cron_jobs_view era legível por qualquer authenticated (lista
--       de jobs, comandos e última mensagem de erro da plataforma inteira,
--       sem RLS). O app admin lê com a service role.
--   §6  stay_portal_tokens: staff lia os tokens do portal do hóspede (acesso
--       ao folio e ao check-out com pagamento). Owner/manager, como
--       reservation_checkin_tokens na 115.
--   §7  Impersonação: admin_impersonate_start/end checavam só
--       profiles.is_admin (a 115 exige também app_metadata.admin_access) e
--       gravavam event_log com source_service = 'admin', que o CHECK da
--       tabela recusa — as duas falhavam sempre. Agora usam
--       sec_is_platform_admin() e source_service = 'platform'.
--   §8  Índice em property_id onde ele faltava (50 tabelas): toda policy
--       filtra por property_id. FK para properties nas 3 tabelas sem ela.
--   §9  MCP: room_type_id ia cru para o link de reserva (booking_link).
--
-- Idempotente. Sem seed: não cria tabela nem fluxo novo.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- §1 pgcrypto no search_path
-- ═══════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regprocedure('public._sec_impl_generate_pre_checkin_token(text,integer)') IS NOT NULL THEN
    ALTER FUNCTION public._sec_impl_generate_pre_checkin_token(text, integer) SET search_path = public, extensions, pg_temp;
  END IF;
  IF to_regprocedure('public.generate_pre_checkin_token(text,integer)') IS NOT NULL THEN
    ALTER FUNCTION public.generate_pre_checkin_token(text, integer) SET search_path = public, extensions, pg_temp;
  END IF;
  IF to_regprocedure('public.generate_post_stay_survey(text)') IS NOT NULL THEN
    ALTER FUNCTION public.generate_post_stay_survey(text) SET search_path = public, extensions, pg_temp;
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §2–§4 Gate por papel sobre RPCs que só checavam membership
-- ═══════════════════════════════════════════════════════════════════

-- Como sec_require_role (115), mas sem atalho para p_property_id NULL:
-- RPCs que recebem NULL usam a "primeira propriedade" do usuário
-- (user_property_ids() LIMIT 1, sem ordem). Nesse caso o papel é exigido
-- em TODOS os vínculos — determinístico, sem depender de qual linha vem.
CREATE OR REPLACE FUNCTION public.sec_require_role_strict(p_property_id text, p_roles text[])
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.sec_is_trusted_backend() THEN
    RETURN;
  END IF;
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_property_id IS NOT NULL THEN
    IF coalesce(user_role_for(p_property_id), '') <> ALL (p_roles) THEN
      RAISE EXCEPTION 'forbidden: requires % of the property', array_to_string(p_roles, ' or ')
        USING ERRCODE = '42501';
    END IF;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM property_memberships pm WHERE pm.auth_user_id = auth.uid())
     OR EXISTS (SELECT 1 FROM property_memberships pm
                 WHERE pm.auth_user_id = auth.uid() AND pm.role <> ALL (p_roles)) THEN
    RAISE EXCEPTION 'forbidden: requires % of the property', array_to_string(p_roles, ' or ')
      USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.sec_require_role_strict(text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sec_require_role_strict(text, text[]) TO authenticated, service_role;

DO $$
DECLARE
  g        record;
  v_oid    oid;
  v_args   text;
  v_ident  text;
  v_names  text;
  v_res    text;
  v_impl   text;
  v_auth   boolean;
  v_svc    boolean;
BEGIN
  FOR g IN SELECT * FROM (VALUES
      -- §2 finanças / pagamentos / city ledger / relatórios
      ('owner_financial_overview', 'property', 'om'), ('report_dre', 'property', 'om'),
      ('report_pl_monthly', 'property', 'om'), ('report_revenue_breakdown', 'property', 'om'),
      ('city_ledger_overview', 'property', 'om'), ('expense_receipts_recent', 'property', 'om'),
      ('payment_kpis', 'property', 'om'), ('payment_open_folios', 'property', 'om'), ('payment_list', 'property', 'om'),
      ('night_audit_overview', 'property', 'om'),
      -- §2 analytics, previsão, receita, RMS, yield
      ('analytics_top_guests', 'property', 'om'), ('analytics_revenue_by_channel', 'property', 'om'),
      ('analytics_revpar_adr', 'property', 'om'), ('analytics_revenue_daily', 'property', 'om'),
      ('analytics_revenue_daily_metrics', 'property', 'om'), ('analytics_source_breakdown', 'property', 'om'),
      ('analytics_meal_plan_breakdown', 'property', 'om'), ('analytics_occupancy_history', 'property', 'om'),
      ('forecast_revenue', 'property', 'om'), ('manager_dashboard_v2', 'property', 'om'),
      ('rev_rms_summary', 'property', 'om'), ('rev_rms_list', 'property', 'om'), ('rev_rms_audit', 'property', 'om'),
      ('rev_settings_get', 'property', 'om'), ('rev_compset_list', 'property', 'om'), ('rev_comp_grid', 'property', 'om'),
      ('rev_parity_overview', 'property', 'om'), ('yield_kpi_summary', 'property', 'om'), ('yield_horizon', 'property', 'om'),
      ('direct_booking_overview', 'property', 'om'), ('upsell_dashboard', 'property', 'om'), ('kiosk_dashboard', 'property', 'om'),
      -- §2 canais, integrações, pré-check-in, CRM/fidelidade, campanhas, LGPD
      ('channel_list', 'property', 'om'), ('channel_dashboard', 'property', 'om'), ('integration_list', 'property', 'om'),
      ('pre_checkin_dashboard', 'property', 'om'), ('pre_checkin_list', 'property', 'om'),
      ('crm_dashboard_pulse', 'property', 'om'), ('loyalty_overview', 'property', 'om'),
      ('campaign_stats', 'property', 'om'), ('campaign_list', 'property', 'om'), ('campaign_preview', 'property', 'om'),
      ('privacy_consents_overview', 'property', 'om'), ('privacy_retention_list', 'property', 'om'),
      -- §3 F&B: qualquer membro do hotel
      ('fb_list_outlets', 'property', 'oms'),
      -- §4 Mobius Drive (sem p_property_id: usa a 1ª propriedade do usuário)
      ('mob_update_pricing_config', 'first_property', 'om'), ('mob_create_driver', 'first_property', 'om'),
      ('mob_create_vehicle', 'first_property', 'om'), ('mob_create_tour_package', 'first_property', 'om')
    ) AS t(fn, kind, roles)
  LOOP
    v_impl := '_sec_impl_' || g.fn;
    SELECT p.oid INTO v_oid FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = g.fn
       AND p.prorettype = 'jsonb'::regtype AND NOT p.proretset AND p.proargmodes IS NULL;
    CONTINUE WHEN v_oid IS NULL;
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = v_impl);

    v_args  := pg_get_function_arguments(v_oid);
    v_ident := pg_get_function_identity_arguments(v_oid);
    SELECT coalesce(string_agg(quote_ident(a.n), ', ' ORDER BY a.i), '') INTO v_names
      FROM pg_proc p, unnest(p.proargnames) WITH ORDINALITY AS a(n, i) WHERE p.oid = v_oid;
    v_res := CASE g.kind WHEN 'property' THEN 'p_property_id' ELSE 'NULL::text' END;
    v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
    v_svc  := has_function_privilege('service_role', v_oid, 'EXECUTE');

    EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', g.fn, v_ident, v_impl);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated, service_role', v_impl, v_ident);
    EXECUTE format($w$
      CREATE FUNCTION public.%1$I(%2$s) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
      AS $f$
      BEGIN
        PERFORM public.sec_require_role_strict(%3$s, %6$L::text[]);
        RETURN public.%4$I(%5$s);
      END
      $f$
    $w$, g.fn, v_args, v_res, v_impl, v_names,
         CASE g.roles WHEN 'oms' THEN '{owner,manager,staff}' ELSE '{owner,manager}' END);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon', g.fn, v_ident);
    IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated', g.fn, v_ident); END IF;
    IF v_svc  THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', g.fn, v_ident); END IF;
    EXECUTE format('COMMENT ON FUNCTION public.%I(%s) IS %L', g.fn, v_ident,
                   'Gate de papel (migration 122) sobre ' || v_impl || '.');
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §5 admin_cron_jobs_view só para o servidor
-- ═══════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.admin_cron_jobs_view') IS NOT NULL THEN
    REVOKE ALL ON public.admin_cron_jobs_view FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.admin_cron_jobs_view TO service_role;
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §6 stay_portal_tokens: owner/manager
-- ═══════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS stay_portal_tokens_select ON public.stay_portal_tokens;
CREATE POLICY stay_portal_tokens_select ON public.stay_portal_tokens FOR SELECT TO authenticated
  USING (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s));

-- ═══════════════════════════════════════════════════════════════════
-- §7 Impersonação: as duas marcas de admin + source_service válido
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.admin_impersonate_start(
  p_target_auth_user_id uuid, p_reason text, p_ip inet DEFAULT NULL::inet,
  p_user_agent text DEFAULT NULL::text, p_expires_minutes integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_auth_id uuid := auth.uid();
  v_admin_profile profiles%ROWTYPE;
  v_target_profile profiles%ROWTYPE;
  v_session_id uuid;
  v_correlation uuid := gen_random_uuid();
BEGIN
  IF v_admin_auth_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  -- 122: profiles.is_admin E app_metadata.admin_access (mesma regra do console da 115)
  IF NOT public.sec_is_platform_admin() THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_admin_profile FROM profiles WHERE auth_user_id = v_admin_auth_id LIMIT 1;

  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'reason must be at least 10 characters' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_target_profile FROM profiles WHERE auth_user_id = p_target_auth_user_id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'target user not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_profile.is_admin THEN
    RAISE EXCEPTION 'cannot impersonate another admin' USING ERRCODE = '42501';
  END IF;

  INSERT INTO impersonation_sessions (admin_id, target_user_id, expires_at, ip, user_agent, correlation_id)
  VALUES (v_admin_auth_id, p_target_auth_user_id,
          now() + make_interval(mins => GREATEST(1, LEAST(p_expires_minutes, 240))),
          p_ip, p_user_agent, v_correlation)
  RETURNING id INTO v_session_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role,
                         entity_type, entity_id, payload, correlation_id, ip, user_agent)
  VALUES ('impersonation.started', 'platform', NULL, v_admin_auth_id::text, 'admin',
          'profile', v_target_profile.id,
          jsonb_build_object(
            'session_id', v_session_id, 'target_profile_id', v_target_profile.id,
            'target_email', v_target_profile.email, 'target_name', v_target_profile.name,
            'target_role', v_target_profile.role, 'admin_profile_id', v_admin_profile.id,
            'admin_email', v_admin_profile.email, 'reason', p_reason,
            'expires_minutes', GREATEST(1, LEAST(p_expires_minutes, 240))),
          v_correlation, p_ip, p_user_agent);

  RETURN jsonb_build_object(
    'session_id', v_session_id, 'target_profile_id', v_target_profile.id,
    'target_name', v_target_profile.name, 'target_role', v_target_profile.role,
    'started_at', now(),
    'expires_at', now() + make_interval(mins => GREATEST(1, LEAST(p_expires_minutes, 240))),
    'correlation_id', v_correlation);
END
$$;

CREATE OR REPLACE FUNCTION public.admin_impersonate_end(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_auth_id uuid := auth.uid();
  v_session impersonation_sessions%ROWTYPE;
  v_admin_profile profiles%ROWTYPE;
  v_target_profile profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM impersonation_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'impersonation session not found' USING ERRCODE = 'P0002';
  END IF;

  -- Só o admin que iniciou (ou o servidor) encerra
  IF NOT public.sec_is_trusted_backend() THEN
    IF v_admin_auth_id IS NULL OR v_session.admin_id <> v_admin_auth_id THEN
      RAISE EXCEPTION 'only the starting admin can end this session' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_session.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('already_ended', true, 'revoked_at', v_session.revoked_at);
  END IF;

  UPDATE impersonation_sessions SET revoked_at = now() WHERE id = p_session_id;

  SELECT * INTO v_admin_profile FROM profiles WHERE auth_user_id = v_session.admin_id LIMIT 1;
  SELECT * INTO v_target_profile FROM profiles WHERE auth_user_id = v_session.target_user_id LIMIT 1;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role,
                         entity_type, entity_id, payload, correlation_id)
  VALUES ('impersonation.ended', 'platform', NULL, v_session.admin_id::text, 'admin',
          'profile', v_target_profile.id,
          jsonb_build_object(
            'session_id', p_session_id,
            'duration_seconds', EXTRACT(EPOCH FROM (now() - v_session.started_at))::int,
            'target_profile_id', v_target_profile.id, 'target_name', v_target_profile.name,
            'admin_profile_id', v_admin_profile.id),
          v_session.correlation_id);

  RETURN jsonb_build_object(
    'session_id', p_session_id, 'revoked_at', now(),
    'duration_seconds', EXTRACT(EPOCH FROM (now() - v_session.started_at))::int);
END
$$;

REVOKE ALL ON FUNCTION public.admin_impersonate_start(uuid, text, inet, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_impersonate_end(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_impersonate_start(uuid, text, inet, text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_impersonate_end(uuid) TO authenticated, service_role;

-- A policy antiga (só is_admin) deixava um is_admin sem admin_access ler as sessões.
DROP POLICY IF EXISTS impersonation_admins_only ON public.impersonation_sessions;
CREATE POLICY impersonation_admins_only ON public.impersonation_sessions FOR ALL TO authenticated
  USING (public.sec_is_platform_admin()) WITH CHECK (public.sec_is_platform_admin());

-- ═══════════════════════════════════════════════════════════════════
-- §8 Índice em property_id
-- ═══════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'property_id' AND NOT a.attisdropped
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indkey[0] = a.attnum)
  LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (property_id)',
                   left('idx_' || t.relname || '_property_id', 63), t.relname);
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §9 MCP: room_type_id entra cru no link de reserva (booking_link)
--     mcp_call (119) concatena p_args->>'room_type_id' na URL sem
--     codificar: '"><script>…' voltava no link entregue ao agente de IA.
--     Wrapper descarta valor fora do formato de id antes da implementação.
-- ═══════════════════════════════════════════════════════════════════
DO $$
DECLARE
  v_oid oid := to_regprocedure('public.mcp_call(text,text,text,jsonb,text,text)');
  v_anon boolean; v_auth boolean; v_svc boolean;
BEGIN
  IF v_oid IS NULL OR to_regprocedure('public._sec_impl_mcp_call(text,text,text,jsonb,text,text)') IS NOT NULL THEN
    RETURN;
  END IF;
  v_anon := has_function_privilege('anon', v_oid, 'EXECUTE');
  v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
  v_svc  := has_function_privilege('service_role', v_oid, 'EXECUTE');
  ALTER FUNCTION public.mcp_call(text, text, text, jsonb, text, text) RENAME TO _sec_impl_mcp_call;
  REVOKE ALL ON FUNCTION public._sec_impl_mcp_call(text, text, text, jsonb, text, text) FROM PUBLIC, anon, authenticated, service_role;
  CREATE FUNCTION public.mcp_call(
    p_property_id text, p_key text, p_tool text, p_args jsonb DEFAULT '{}'::jsonb,
    p_client text DEFAULT NULL, p_app_url text DEFAULT NULL
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $f$
  DECLARE
    v_args jsonb := CASE WHEN jsonb_typeof(p_args) = 'object' THEN p_args ELSE '{}'::jsonb END;
  BEGIN
    IF v_args ? 'room_type_id' AND coalesce(v_args ->> 'room_type_id', '') !~ '^[A-Za-z0-9_-]{1,64}$' THEN
      v_args := v_args - 'room_type_id';
    END IF;
    RETURN public._sec_impl_mcp_call(p_property_id, p_key, p_tool, v_args, p_client, p_app_url);
  END
  $f$;
  REVOKE ALL ON FUNCTION public.mcp_call(text, text, text, jsonb, text, text) FROM PUBLIC;
  IF v_anon THEN GRANT EXECUTE ON FUNCTION public.mcp_call(text, text, text, jsonb, text, text) TO anon; END IF;
  IF v_auth THEN GRANT EXECUTE ON FUNCTION public.mcp_call(text, text, text, jsonb, text, text) TO authenticated; END IF;
  IF v_svc  THEN GRANT EXECUTE ON FUNCTION public.mcp_call(text, text, text, jsonb, text, text) TO service_role; END IF;
  COMMENT ON FUNCTION public.mcp_call(text, text, text, jsonb, text, text) IS
    'Saneia room_type_id (migration 122) e delega para _sec_impl_mcp_call (119).';
END $$;

-- §8b FK para properties nas três tabelas que não tinham (capex_projects,
--     annual_budgets, occupancy_log). ON DELETE CASCADE como as outras 149.
--     NOT VALID + VALIDATE tentado: se houver órfãos antigos em produção a
--     FK vale para linhas novas e o VALIDATE fica para depois da limpeza.
DO $$
DECLARE
  t text;
  c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['capex_projects', 'annual_budgets', 'occupancy_log'] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    c := t || '_property_id_fkey';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = ('public.' || t)::regclass
                            AND k.contype = 'f' AND k.confrelid = 'public.properties'::regclass);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE NOT VALID', t, c);
    BEGIN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', t, c);
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE NOTICE '122: % tem property_id órfão; FK fica NOT VALID (vale para linhas novas)', t;
    END;
  END LOOP;
END $$;

COMMIT;
