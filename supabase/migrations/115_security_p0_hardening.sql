-- Migration 115: endurecimento de segurança P0 (item 0-S do roadmap).
--
-- Fecha os achados P0 de docs/plans/paridade-concorrentes-2026-11.md (seção 4
-- P0 #8 e revisão crítica) e itens abertos de SECURITY-AUDIT-2026-06-07.md.
-- Prova executável: scripts/db-local/security-check.sh.
--
--   §1  Helpers de autorização (sec_*) e admin_current_is_admin endurecido
--   §2  profiles: qualquer membro conseguia `UPDATE profiles SET is_admin = true`
--       no próprio registro (007) e virar admin do console SQL, do seed e da
--       impersonação. Agora: trigger de colunas protegidas + RLS por papel.
--   §3  RLS por papel: finanças, caixa, fiscal, city ledger, pagamentos,
--       pré-check-in e canais só para owner/manager. Staff fora.
--       channel_connections.credentials (PIN do MyAllocator) sem SELECT
--       para clientes. event_log com property_id NULL deixa de vazar entre
--       hotéis.
--   §4  Funções SECURITY DEFINER sem checagem: dashboards admin_* liam dados
--       de todos os hotéis com a chave anon; call_platform_cron,
--       channel_log_sync, pms_post_missing_nightlies e pms_release_room_if_free
--       executáveis por anon. Agora só service_role. 28 RPCs de dinheiro e
--       reserva (estorno, caixa, tarifa, cancelamento…) exigem owner/manager.
--   §5  Correções pontuais: push (endpoint validado), handle_new_auth_user
--       (papel e is_admin não vêm de dado controlado pelo usuário),
--       submit_pre_checkin (#10), LGPD fail-closed (#7) com as colunas reais,
--       campaign_send respeitando consentimento e papel.
--   §6  Segredo HMAC por propriedade para webhooks de entrada (Technogym).
--   §7  Console SQL do admin reescrito por papel (não por denylist):
--       papel mh_sql_console sem acesso a segredos, transação somente-leitura,
--       limite de linhas, timeout e auditoria append-only.
--   §8  anon: sem privilégio de tabela; EXECUTE só na allowlist pública;
--       search_path fixo nas SECURITY DEFINER; default privileges.
--
-- Tabelas novas sem seed de propósito: sec_admin_sql_audit é trilha de
-- auditoria (linha fabricada contamina perícia) e webhook_inbound_secrets
-- guarda segredos (segredo versionado no git não é segredo).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- §1 Helpers
-- ═══════════════════════════════════════════════════════════════════

-- Chamada vinda do backend confiável: service role (PostgREST/supabase-js
-- com a chave secreta) ou sessão direta do dono do banco (cron, migrations).
-- Dentro de SECURITY DEFINER, current_user é o dono; o GUC `role` preserva
-- o papel da requisição, por isso a checagem é por ele.
CREATE OR REPLACE FUNCTION public.sec_is_trusted_backend()
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(current_setting('role', true), 'none') = 'service_role'
      OR (coalesce(current_setting('role', true), 'none') = 'none'
          AND session_user::text IN ('postgres', 'supabase_admin'));
$$;

-- Admin da plataforma: precisa das DUAS marcas — profiles.is_admin e
-- app_metadata.admin_access no JWT (só o servidor grava app_metadata; é a
-- mesma marca que o middleware do app admin exige).
CREATE OR REPLACE FUNCTION public.sec_is_platform_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
     AND coalesce(auth.jwt() -> 'app_metadata' ->> 'admin_access', '') = 'true'
     AND EXISTS (SELECT 1 FROM profiles p WHERE p.auth_user_id = auth.uid() AND p.is_admin);
$$;

-- Propriedades em que o usuário tem um dos papéis. Usada nas policies
-- (subplan único por consulta, não uma chamada por linha).
CREATE OR REPLACE FUNCTION public.sec_property_ids_with_role(p_roles text[])
RETURNS TABLE (property_id text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT pm.property_id FROM property_memberships pm
   WHERE pm.auth_user_id = auth.uid() AND pm.role = ANY (p_roles);
$$;

-- Mantém a assinatura (policies e RPCs de 014/018 dependem dela).
CREATE OR REPLACE FUNCTION public.admin_current_is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.sec_is_platform_admin();
$$;

-- Os três SECURITY DEFINER que ainda não fixavam search_path.
ALTER FUNCTION public.user_property_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.user_role_for(text) SET search_path = public, pg_temp;
ALTER FUNCTION public.call_platform_cron(text) SET search_path = public, extensions, pg_temp;

-- ═══════════════════════════════════════════════════════════════════
-- §2 profiles — escalonamento de privilégio
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.sec_profiles_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  -- Colunas que o próprio titular edita (perfil, consentimentos).
  v_self_cols text[] := ARRAY[
    'name', 'phone', 'avatar', 'updated_at',
    'accepted_terms_at', 'accepted_terms_version', 'accepted_privacy_at', 'accepted_privacy_version',
    'cookies_consent_at', 'cookies_consent_functional', 'cookies_consent_analytics',
    'wellness_consent_at', 'deletion_requested_at'];
  -- Só o servidor (service role / RPC SECURITY DEFINER) altera.
  v_locked text[] := ARRAY['is_admin', 'auth_user_id', 'anonymized_at'];
  v_new jsonb;
  v_old jsonb;
  v_role_old text;
  v_role_new text;
  k text;
BEGIN
  -- Só escrita direta de cliente via PostgREST. RPCs SECURITY DEFINER
  -- (current_user = dono) e service role seguem as próprias regras.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  v_new := to_jsonb(NEW);

  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.is_admin, false) OR NEW.auth_user_id IS NOT NULL OR NEW.anonymized_at IS NOT NULL THEN
      RAISE EXCEPTION 'Campo protegido de perfil. Só o servidor grava is_admin, auth_user_id e anonymized_at.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.role = 'owner' AND user_role_for(NEW.property_id) IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'Só o proprietário cria outro proprietário.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  v_old := to_jsonb(OLD);
  FOREACH k IN ARRAY v_locked || ARRAY['id'] LOOP
    IF v_new -> k IS DISTINCT FROM v_old -> k THEN
      RAISE EXCEPTION 'Campo protegido de perfil: %.', k USING ERRCODE = '42501';
    END IF;
  END LOOP;

  v_role_old := CASE WHEN OLD.property_id IS NULL THEN NULL ELSE user_role_for(OLD.property_id) END;
  v_role_new := CASE WHEN NEW.property_id IS NULL THEN NULL ELSE user_role_for(NEW.property_id) END;

  -- Gerência da propriedade (nas duas pontas, se mudar de propriedade).
  IF v_role_old IN ('owner', 'manager') AND v_role_new IN ('owner', 'manager') THEN
    IF NEW.role IS DISTINCT FROM OLD.role AND 'owner' IN (NEW.role, OLD.role) AND v_role_old <> 'owner' THEN
      RAISE EXCEPTION 'Só o proprietário promove ou rebaixa proprietário.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Titular: só as colunas pessoais.
  IF OLD.auth_user_id IS NOT DISTINCT FROM auth.uid() AND auth.uid() IS NOT NULL THEN
    IF (v_new - v_self_cols) IS DISTINCT FROM (v_old - v_self_cols) THEN
      RAISE EXCEPTION 'Papel, status, e-mail e propriedade só a gerência altera.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Sem permissão para alterar este perfil.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_sec_profiles_guard ON profiles;
CREATE TRIGGER trg_sec_profiles_guard
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.sec_profiles_guard();

DROP POLICY IF EXISTS property_members_select ON profiles;
DROP POLICY IF EXISTS property_members_insert ON profiles;
DROP POLICY IF EXISTS property_members_update ON profiles;
DROP POLICY IF EXISTS property_members_delete ON profiles;
DROP POLICY IF EXISTS profiles_select_members ON profiles;
DROP POLICY IF EXISTS profiles_insert_managers ON profiles;
DROP POLICY IF EXISTS profiles_update_managers_or_self ON profiles;
DROP POLICY IF EXISTS profiles_delete_managers ON profiles;

CREATE POLICY profiles_select_members ON profiles FOR SELECT TO authenticated
  USING (property_id IN (SELECT u.property_id FROM user_property_ids() u) OR auth_user_id = auth.uid());
CREATE POLICY profiles_insert_managers ON profiles FOR INSERT TO authenticated
  WITH CHECK (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s));
CREATE POLICY profiles_update_managers_or_self ON profiles FOR UPDATE TO authenticated
  USING (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s)
         OR auth_user_id = auth.uid())
  WITH CHECK (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s)
              OR auth_user_id = auth.uid());
CREATE POLICY profiles_delete_managers ON profiles FOR DELETE TO authenticated
  USING (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s));

-- ═══════════════════════════════════════════════════════════════════
-- §3 RLS por papel
-- ═══════════════════════════════════════════════════════════════════

-- 3.1 Tabelas com property_id: owner/manager para tudo (leitura inclusa).
--     Nenhuma tela /staff lê ou grava estas tabelas; RPCs SECURITY DEFINER
--     e edge functions (service role) não passam por RLS.
DO $$
DECLARE
  t text;
  p record;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'expenses', 'purchase_approvals', 'capex_projects', 'monthly_budgets', 'annual_budgets',
    'monthly_trend', 'monthly_digests',
    'cash_closures', 'cashier_sessions', 'city_ledger_accounts', 'city_ledger_items',
    'fiscal_invoices',
    'reservation_checkin_tokens', 'reservation_pre_checkin_data',
    'channel_connections'
  ] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($f$
      CREATE POLICY sec_owner_manager_all ON public.%I FOR ALL TO authenticated
        USING (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s))
        WITH CHECK (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s))
    $f$, t);
  END LOOP;
END $$;

-- 3.2 Filhas sem property_id: herdam o papel pela tabela pai.
DO $$
DECLARE
  r record;
  p record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('budget_categories',   'budget_id',        'monthly_budgets'),
      ('annual_budget_cells', 'annual_budget_id', 'annual_budgets'),
      ('capex_provisions',    'annual_budget_id', 'annual_budgets'),
      ('channel_mappings',    'connection_id',    'channel_connections'),
      ('channel_sync_log',    'connection_id',    'channel_connections')
    ) AS v(child, fk, parent)
  LOOP
    CONTINUE WHEN to_regclass('public.' || r.child) IS NULL;
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = r.child LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, r.child);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.child);
    EXECUTE format($f$
      CREATE POLICY sec_owner_manager_all ON public.%1$I FOR ALL TO authenticated
        USING (%2$I IN (SELECT x.id FROM public.%3$I x
                         WHERE x.property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s)))
        WITH CHECK (%2$I IN (SELECT x.id FROM public.%3$I x
                         WHERE x.property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s)))
    $f$, r.child, r.fk, r.parent);
  END LOOP;
END $$;

-- 3.3 payments: leitura owner/manager; escrita só servidor (alinha com 109).
DROP POLICY IF EXISTS payments_select ON payments;
DROP POLICY IF EXISTS payments_insert ON payments;
DROP POLICY IF EXISTS payments_update ON payments;
DROP POLICY IF EXISTS payments_select_finance ON payments;
CREATE POLICY payments_select_finance ON payments FOR SELECT TO authenticated
  USING (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON payments FROM anon, authenticated;
GRANT SELECT ON payments TO authenticated;

-- 3.4 channel_connections.credentials (PIN/usuário do MyAllocator) nunca
--     chega ao cliente. Leitura e escrita pelos RPCs SECURITY DEFINER e pelas
--     rotas de servidor (service role).
DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = 'public.channel_connections'::regclass
     AND a.attnum > 0 AND NOT a.attisdropped AND a.attname <> 'credentials';
  EXECUTE 'REVOKE ALL ON public.channel_connections FROM anon, authenticated';
  EXECUTE format('GRANT SELECT (%s), UPDATE (%s) ON public.channel_connections TO authenticated', v_cols, v_cols);
  EXECUTE 'GRANT DELETE ON public.channel_connections TO authenticated';
  EXECUTE 'GRANT ALL ON public.channel_connections TO service_role';
END $$;

-- 3.5 event_log: linhas sem propriedade (user.created, user.anonymized…)
--     eram visíveis a todo usuário autenticado de qualquer hotel.
DROP POLICY IF EXISTS members_see_property_events ON event_log;
DROP POLICY IF EXISTS event_log_select_scoped ON event_log;
CREATE POLICY event_log_select_scoped ON event_log FOR SELECT TO authenticated
  USING (
    property_id IN (SELECT u.property_id FROM user_property_ids() u)
    OR (property_id IS NULL
        AND actor_id IN (SELECT auth.uid()::text UNION ALL SELECT pms_current_profile_id()))
  );

-- 3.6 TRUNCATE ignora RLS. Nenhum cliente precisa dele.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  LOOP
    BEGIN
      EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', t.relname);
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'sec: sem privilégio para revogar TRUNCATE em %', t.relname;
    END;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §4 SECURITY DEFINER sem checagem de membro/papel
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  f text;
BEGIN
  -- Só servidor (service role). Dashboards do app admin são chamados com
  -- createServiceClient(); helpers internos rodam dentro de RPCs.
  FOREACH f IN ARRAY ARRAY[
    'public.admin_detect_insights()', 'public.admin_engineering_dashboard()',
    'public.admin_entity_schema(text)', 'public.admin_errors_summary()',
    'public.admin_finance_dashboard(text)', 'public.admin_health_snapshot()',
    'public.admin_list_entities()', 'public.admin_operations_dashboard(text)',
    'public.admin_people_dashboard()', 'public.admin_product_dashboard()',
    'public.admin_property_list()', 'public.admin_property_summary(text)',
    'public.admin_recent_events(integer, text, text, timestamptz)',
    'public.admin_user_detail(text)', 'public.admin_user_events(text, integer)',
    'public.admin_wellness_dashboard(text)',
    'public.call_platform_cron(text)',
    'public.channel_log_sync(text, text, text, text, jsonb, jsonb, integer, text)',
    'public.pms_post_missing_nightlies(text, text)',
    'public.pms_release_room_if_free(text)',
    'public.integration_set_status(text, text, text, text)'
  ] LOOP
    CONTINUE WHEN to_regprocedure(f) IS NULL;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;

  -- Função de trigger: ninguém chama direto.
  IF to_regprocedure('public.handle_new_auth_user()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
  END IF;

  -- Sessão do admin (app admin chama com o JWT dele); checagem interna.
  FOREACH f IN ARRAY ARRAY[
    'public.admin_current_is_admin()',
    'public.admin_seed_property(text, integer, boolean)',
    'public.admin_delete_seed_data(text)',
    'public.admin_impersonate_start(uuid, text, inet, text, integer)',
    'public.admin_impersonate_end(uuid)'
  ] LOOP
    CONTINUE WHEN to_regprocedure(f) IS NULL;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- 4.2 RPCs de dinheiro/reserva que só checavam membership: staff estornava
--     item de folio, fechava caixa, mudava tarifa em massa, cancelava reserva
--     e nota fiscal direto pelo PostgREST (nenhuma tela /staff usa estas RPCs).
--     Sem reescrever cada corpo: a implementação vira _sec_impl_<nome> (sem
--     EXECUTE para clientes) e um wrapper com a MESMA assinatura exige
--     owner/manager do hotel da entidade. Service role passa (edge
--     functions, cron); entidade inexistente cai na resposta da própria
--     implementação. Ficam fora as que 118 redefine depois desta migration
--     (run/preview_night_audit, city_ledger_post_charge/transfer_folio) e a
--     emissão fiscal da 110 (decisão de papel do domínio fiscal) — patch
--     sugerido no relatório de segurança.
CREATE OR REPLACE FUNCTION public.sec_require_role(p_property_id text, p_roles text[])
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.sec_is_trusted_backend() OR p_property_id IS NULL THEN
    RETURN;
  END IF;
  IF coalesce(user_role_for(p_property_id), '') <> ALL (p_roles) THEN
    RAISE EXCEPTION 'forbidden: requires % of the property', array_to_string(p_roles, ' or ')
      USING ERRCODE = '42501';
  END IF;
END;
$$;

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
      ('apply_promo_code', 'reservation'), ('remove_promo_code', 'reservation'),
      ('auto_apply_package_discount', 'reservation'), ('generate_pre_checkin_token', 'reservation'),
      ('cancel_reservation', 'reservation'),
      ('approve_pre_checkin', 'pre_checkin'), ('reject_pre_checkin', 'pre_checkin'),
      ('budget_vs_actual', 'property'), ('budget_year_summary', 'property'),
      ('bulk_update_rates', 'property'), ('analytics_cancellations', 'property'),
      ('close_cash_day', 'property'), ('preview_cash_day', 'property'), ('open_cashier_session', 'property'),
      ('list_corporate_accounts_with_balance', 'property'), ('list_promo_codes_with_stats', 'property'),
      ('close_cashier_session', 'cashier_session'),
      ('cancel_fiscal_invoice', 'invoice'),
      ('fb_close_order', 'fb_order'), ('fb_register_payment', 'fb_order'), ('fb_payment_methods_report', 'fb_outlet'),
      ('mark_folio_proforma_sent', 'folio'), ('payment_queue_from_folio', 'folio'), ('split_folio', 'source_folio'),
      ('post_taxes_on_folio_item', 'folio_item'), ('transfer_folio_item', 'folio_item'), ('void_folio_item', 'folio_item'),
      ('mice_add_invoice_item', 'event')
    ) AS t(fn, kind)
  LOOP
    v_impl := '_sec_impl_' || g.fn;
    SELECT p.oid INTO v_oid FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = g.fn
       AND p.prorettype = 'jsonb'::regtype AND NOT p.proretset AND p.proargmodes IS NULL;
    CONTINUE WHEN v_oid IS NULL;
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = v_impl);

    v_args  := pg_get_function_arguments(v_oid);
    v_ident := pg_get_function_identity_arguments(v_oid);
    SELECT string_agg(quote_ident(a.n), ', ' ORDER BY a.i) INTO v_names
      FROM pg_proc p, unnest(p.proargnames) WITH ORDINALITY AS a(n, i) WHERE p.oid = v_oid;
    v_res := CASE g.kind
      WHEN 'property'        THEN 'p_property_id'
      WHEN 'reservation'     THEN '(SELECT x.property_id FROM public.reservations x WHERE x.id = p_reservation_id)'
      WHEN 'pre_checkin'     THEN '(SELECT x.property_id FROM public.reservation_pre_checkin_data x WHERE x.id = p_pre_checkin_id)'
      WHEN 'cashier_session' THEN '(SELECT x.property_id FROM public.cashier_sessions x WHERE x.id = p_session_id)'
      WHEN 'invoice'         THEN '(SELECT x.property_id FROM public.fiscal_invoices x WHERE x.id = p_invoice_id)'
      WHEN 'fb_order'        THEN '(SELECT x.property_id FROM public.fb_orders x WHERE x.id = p_order_id)'
      WHEN 'fb_outlet'       THEN '(SELECT x.property_id FROM public.fb_outlets x WHERE x.id = p_outlet_id)'
      WHEN 'folio'           THEN '(SELECT x.property_id FROM public.folios x WHERE x.id = p_folio_id)'
      WHEN 'source_folio'    THEN '(SELECT x.property_id FROM public.folios x WHERE x.id = p_source_folio_id)'
      WHEN 'folio_item'      THEN '(SELECT x.property_id FROM public.folio_items x WHERE x.id = p_folio_item_id)'
      WHEN 'event'           THEN '(SELECT x.property_id FROM public.events x WHERE x.id = p_event_id)'
    END;
    v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
    v_svc  := has_function_privilege('service_role', v_oid, 'EXECUTE');

    EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', g.fn, v_ident, v_impl);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated, service_role', v_impl, v_ident);
    EXECUTE format($w$
      CREATE FUNCTION public.%1$I(%2$s) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
      AS $f$
      BEGIN
        PERFORM public.sec_require_role(%3$s, ARRAY['owner', 'manager']);
        RETURN public.%4$I(%5$s);
      END
      $f$
    $w$, g.fn, v_args, v_res, v_impl, v_names);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon', g.fn, v_ident);
    IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated', g.fn, v_ident); END IF;
    IF v_svc  THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', g.fn, v_ident); END IF;
    EXECUTE format('COMMENT ON FUNCTION public.%I(%s) IS %L', g.fn, v_ident,
                   'Gate owner/manager (migration 115) sobre ' || v_impl || '.');
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §5 Correções pontuais
-- ═══════════════════════════════════════════════════════════════════

-- 5.1 Push: o servidor faz POST no endpoint gravado. Sem validação, um
--     usuário registrava http://169.254.169.254/… (SSRF) ou URL arbitrária.
CREATE OR REPLACE FUNCTION public.push_register_subscription(
  p_endpoint text, p_p256dh text, p_auth_secret text, p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id text;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_auth'); END IF;
  IF NOT public.sec_push_endpoint_ok(p_endpoint) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_endpoint');
  END IF;
  IF coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_=-]{20,200}$' OR coalesce(p_auth_secret, '') !~ '^[A-Za-z0-9_=-]{8,100}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_keys');
  END IF;

  INSERT INTO push_subscriptions (auth_user_id, endpoint, p256dh, auth_secret, user_agent)
  VALUES (v_uid, p_endpoint, p_p256dh, p_auth_secret, left(p_user_agent, 300))
  ON CONFLICT (endpoint) DO UPDATE SET
    auth_user_id = EXCLUDED.auth_user_id,
    p256dh       = EXCLUDED.p256dh,
    auth_secret  = EXCLUDED.auth_secret,
    user_agent   = EXCLUDED.user_agent,
    last_seen_at = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

-- Serviços de Web Push reais (FCM, Mozilla, Apple, WNS). Mesma regra em
-- src/lib/push-endpoint.ts para o envio.
CREATE OR REPLACE FUNCTION public.sec_push_endpoint_ok(p_endpoint text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT p_endpoint IS NOT NULL
     AND length(p_endpoint) <= 2048
     AND p_endpoint ~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$';
$$;

-- 5.2 handle_new_auth_user: papel e is_admin vinham de dado controlado
--     pelo usuário no signup (raw_user_meta_data.role; e-mail da allowlist
--     sem confirmação). Agora papel privilegiado só por app_metadata (gravado
--     pelo servidor) e is_admin só com e-mail confirmado ou admin_access.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  admin_list       jsonb;
  email_is_admin   boolean := false;
  new_profile_id   text;
  new_name         text;
  new_role         text;
  v_meta_role      text := NEW.raw_user_meta_data ->> 'role';
BEGIN
  BEGIN
    SELECT value INTO admin_list FROM public.app_config WHERE key = 'admin_emails' LIMIT 1;
    IF admin_list IS NOT NULL THEN
      email_is_admin := NEW.email = ANY (SELECT jsonb_array_elements_text(admin_list))
        AND (NEW.email_confirmed_at IS NOT NULL
             OR coalesce(NEW.raw_app_meta_data ->> 'admin_access', '') = 'true');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    email_is_admin := false;
  END;

  new_profile_id := 'prof_' || extensions.gen_random_uuid()::text;
  new_name       := COALESCE(NEW.raw_user_meta_data ->> 'name', split_part(NEW.email, '@', 1));
  new_role       := COALESCE(
                      NULLIF(NEW.raw_app_meta_data ->> 'role', ''),
                      CASE WHEN v_meta_role IN ('staff', 'guest') THEN v_meta_role END,
                      'guest');
  IF new_role NOT IN ('owner', 'manager', 'staff', 'guest') THEN
    new_role := 'guest';
  END IF;

  INSERT INTO public.profiles (id, auth_user_id, email, name, role, phone, active, is_admin)
  VALUES (new_profile_id, NEW.id, NEW.email, new_name, new_role,
          COALESCE(NEW.raw_user_meta_data ->> 'phone', ''), true, email_is_admin);

  BEGIN
    INSERT INTO public.event_log (
      event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload
    ) VALUES (
      'user.created', 'identity', NULL, new_profile_id, 'system', 'profile', new_profile_id,
      jsonb_build_object('authUserId', NEW.id::text, 'role', new_role, 'isAdmin', email_is_admin,
                         'source', 'auth.users_trigger')
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[handle_new_auth_user] event_log insert failed: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- 5.3 submit_pre_checkin (#10): reenvio só para corrigir após rejeição;
--     depois de aprovado, nunca.
CREATE OR REPLACE FUNCTION public.submit_pre_checkin(p_token text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token  reservation_checkin_tokens%ROWTYPE;
  v_status text;
  v_id     text;
BEGIN
  SELECT * INTO v_token FROM reservation_checkin_tokens WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF v_token.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;
  IF v_token.approved_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_approved');
  END IF;

  IF v_token.used_at IS NOT NULL THEN
    SELECT d.status INTO v_status FROM reservation_pre_checkin_data d
     WHERE d.token = p_token ORDER BY d.submitted_at DESC NULLS LAST LIMIT 1;
    IF v_status IS DISTINCT FROM 'rejected' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_submitted');
    END IF;

    UPDATE reservation_pre_checkin_data
    SET status = 'amended',
        full_name = COALESCE(p_payload->>'full_name', full_name),
        email = COALESCE(p_payload->>'email', email),
        phone = COALESCE(p_payload->>'phone', phone),
        document_type = COALESCE(p_payload->>'document_type', document_type),
        document_number = COALESCE(p_payload->>'document_number', document_number),
        date_of_birth = COALESCE((p_payload->>'date_of_birth')::date, date_of_birth),
        nationality = COALESCE(p_payload->>'nationality', nationality),
        address = COALESCE(p_payload->>'address', address),
        city = COALESCE(p_payload->>'city', city),
        state = COALESCE(p_payload->>'state', state),
        country = COALESCE(p_payload->>'country', country),
        zip_code = COALESCE(p_payload->>'zip_code', zip_code),
        companions = COALESCE(p_payload->'companions', companions),
        terms_accepted_at = COALESCE((p_payload->>'terms_accepted_at')::timestamptz, terms_accepted_at),
        privacy_accepted_at = COALESCE((p_payload->>'privacy_accepted_at')::timestamptz, privacy_accepted_at),
        submitted_at = now()
    WHERE token = p_token AND status = 'rejected'
    RETURNING id INTO v_id;
  ELSE
    v_id := 'pcd-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO reservation_pre_checkin_data (
      id, reservation_id, property_id, token,
      full_name, document_type, document_number, document_country,
      date_of_birth, nationality, gender, profession,
      email, phone, address, city, state, country, zip_code,
      arrival_time_estimate, travel_purpose, travel_origin_city,
      travel_destination_city, transport_means,
      companions, document_photo_path,
      terms_accepted_at, privacy_accepted_at, marketing_opt_in
    ) VALUES (
      v_id, v_token.reservation_id, v_token.property_id, p_token,
      p_payload->>'full_name',
      p_payload->>'document_type', p_payload->>'document_number',
      COALESCE(p_payload->>'document_country', 'BR'),
      (p_payload->>'date_of_birth')::date,
      p_payload->>'nationality', p_payload->>'gender', p_payload->>'profession',
      p_payload->>'email', p_payload->>'phone',
      p_payload->>'address', p_payload->>'city', p_payload->>'state',
      COALESCE(p_payload->>'country', 'BR'), p_payload->>'zip_code',
      p_payload->>'arrival_time_estimate', p_payload->>'travel_purpose',
      p_payload->>'travel_origin_city', p_payload->>'travel_destination_city',
      p_payload->>'transport_means',
      COALESCE(p_payload->'companions', '[]'::jsonb),
      p_payload->>'document_photo_path',
      (p_payload->>'terms_accepted_at')::timestamptz,
      (p_payload->>'privacy_accepted_at')::timestamptz,
      COALESCE((p_payload->>'marketing_opt_in')::boolean, false)
    );
    UPDATE reservation_checkin_tokens SET used_at = now() WHERE token = p_token;
  END IF;

  RETURN jsonb_build_object('ok', true, 'pre_checkin_id', v_id);
END;
$$;
GRANT EXECUTE ON FUNCTION public.submit_pre_checkin(text, jsonb) TO anon, authenticated;

-- 5.4 LGPD (#7 + bug da 104). A 104 gravava notifications.body e
--     event_log.type (colunas inexistentes): toda autoexclusão falhava.
--     O guard aceitava auth.uid() NULL (fail-open). E as rotas
--     /api/account/{delete,export} chamam com p_user_id, enquanto a 104
--     declarava p_auth_user_id — o PostgREST não achava a função.
--     Assinatura passa a usar p_user_id (o contrato que as rotas usam).
DROP FUNCTION IF EXISTS public.anonymize_profile(uuid);
DROP FUNCTION IF EXISTS public.export_user_data(uuid);

CREATE FUNCTION public.anonymize_profile(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller     uuid := auth.uid();
  v_profile_id text;
  v_now        timestamptz := now();
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user id required' USING ERRCODE = '22023';
  END IF;
  -- Fail-closed: só o titular, ou o backend confiável (service role).
  IF NOT public.sec_is_trusted_backend() AND (v_caller IS NULL OR v_caller <> p_user_id) THEN
    RAISE EXCEPTION 'forbidden: only the data subject can request anonymization' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_profile_id FROM profiles WHERE auth_user_id = p_user_id LIMIT 1;
  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'profile not found' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM property_memberships pm
     WHERE pm.auth_user_id = p_user_id AND pm.role = 'owner'
       AND NOT EXISTS (
         SELECT 1 FROM property_memberships pm2
          WHERE pm2.property_id = pm.property_id AND pm2.auth_user_id <> p_user_id AND pm2.role = 'owner')
  ) THEN
    RAISE EXCEPTION 'cannot anonymize: sole owner of one or more properties. Transfer ownership first.'
      USING ERRCODE = '55000';
  END IF;

  UPDATE profiles SET
    name = 'Usuário removido', email = NULL, phone = NULL, avatar = NULL,
    anonymized_at = v_now, deletion_requested_at = coalesce(deletion_requested_at, v_now)
  WHERE id = v_profile_id;

  UPDATE chat_messages SET body = '[mensagem removida por solicitação do titular]'
   WHERE sender_profile_id = v_profile_id AND body IS NOT NULL;

  UPDATE notifications SET message = '[notificação anonimizada]'
   WHERE recipient_id = v_profile_id;

  -- Art. 11: dado sensível (saúde) é apagado.
  DELETE FROM wellness_sessions WHERE user_id = v_profile_id;
  UPDATE time_clock_entries SET note = NULL WHERE staff_id = v_profile_id AND note IS NOT NULL;
  DELETE FROM emergency_contacts WHERE staff_id = v_profile_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role,
                         entity_type, entity_id, payload)
  VALUES ('user.anonymized', 'identity', NULL, v_profile_id,
          CASE WHEN v_caller IS NULL THEN 'system' ELSE 'self' END,
          'profile', v_profile_id,
          jsonb_build_object('anonymized_at', v_now, 'reason', 'data subject request — Art. 18 IV LGPD'));

  RETURN jsonb_build_object('ok', true, 'profile_id', v_profile_id, 'anonymized_at', v_now);
END;
$$;

CREATE FUNCTION public.export_user_data(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller     uuid := auth.uid();
  v_profile_id text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user id required' USING ERRCODE = '22023';
  END IF;
  IF NOT public.sec_is_trusted_backend() AND (v_caller IS NULL OR v_caller <> p_user_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_profile_id FROM profiles WHERE auth_user_id = p_user_id LIMIT 1;

  RETURN jsonb_build_object(
    'exported_at', now(),
    'subject_auth_id', p_user_id,
    'subject_profile_id', v_profile_id,
    'profile', (SELECT to_jsonb(p) FROM profiles p WHERE p.id = v_profile_id),
    'memberships', coalesce((SELECT jsonb_agg(to_jsonb(pm)) FROM property_memberships pm
                              WHERE pm.auth_user_id = p_user_id), '[]'::jsonb),
    'messages', coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM chat_messages m
                           WHERE m.sender_profile_id = v_profile_id), '[]'::jsonb),
    'notifications', coalesce((SELECT jsonb_agg(to_jsonb(n)) FROM notifications n
                                WHERE n.recipient_id = v_profile_id), '[]'::jsonb),
    'lgpd_basis', 'Art. 18 II — direito à portabilidade'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.anonymize_profile(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.export_user_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anonymize_profile(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.export_user_data(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.anonymize_profile(uuid) IS
  'Anonimiza o perfil do titular (Art. 18 IV LGPD). Só o próprio titular ou service role. Bloqueia sole owner.';
COMMENT ON FUNCTION public.export_user_data(uuid) IS
  'Exporta os dados do titular (Art. 18 II LGPD). Só o próprio titular ou service role.';

-- 5.5 campaign_send (070) disparava para todo hóspede do segmento, sem
--     consentimento, e qualquer membro (staff incluso) disparava.
--     Consentimento: mesma regra de crm__guest_rfv (112) — com algum registro
--     de marketing, o último registro por canal governa (canal sem registro =
--     sem consentimento); sem registro, vale o flag legado marketing_opt_in.
--     SMS exige registro. Sem a 112 aplicada, só o flag legado.
CREATE OR REPLACE FUNCTION public.campaign_send(p_campaign_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor       text := auth.uid()::text;
  v_today       date := CURRENT_DATE;
  v_curr_month  integer := EXTRACT(MONTH FROM v_today)::integer;
  v_campaign    record;
  v_recipients  integer := 0;
  v_no_consent  integer := 0;
BEGIN
  SELECT * INTO v_campaign FROM marketing_campaigns WHERE id = p_campaign_id;
  IF v_campaign.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF coalesce(user_role_for(v_campaign.property_id), '') NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_campaign.status NOT IN ('draft', 'scheduled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'wrong_status', 'status', v_campaign.status);
  END IF;

  UPDATE marketing_campaigns SET status = 'sending', updated_at = now() WHERE id = p_campaign_id;

  IF to_regclass('public.guest_consents') IS NOT NULL THEN
    WITH stays AS (
      SELECT g.id, g.email, g.phone, g.loyalty_tier, g.date_of_birth, g.marketing_opt_in,
             COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
             COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric AS ltv,
             MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
        FROM hotel_guests g
        LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = v_campaign.property_id
        LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
       WHERE g.property_id = v_campaign.property_id AND g.anonymized_at IS NULL
       GROUP BY g.id
    ),
    cons AS (
      SELECT DISTINCT ON (c.guest_id, c.purpose) c.guest_id, c.purpose, c.granted
        FROM guest_consents c
       WHERE c.property_id = v_campaign.property_id
         AND c.purpose IN ('marketing_email', 'marketing_whatsapp', 'marketing_sms')
       ORDER BY c.guest_id, c.purpose, c.created_at DESC, c.id DESC
    ),
    cp AS (
      SELECT k.guest_id,
             bool_or(k.purpose = 'marketing_email' AND k.granted)    AS c_email,
             bool_or(k.purpose = 'marketing_whatsapp' AND k.granted) AS c_wa,
             bool_or(k.purpose = 'marketing_sms' AND k.granted)      AS c_sms
        FROM cons k GROUP BY k.guest_id
    ),
    cand AS (
      SELECT s.id, s.email, s.phone,
             CASE v_campaign.channel
               WHEN 'email' THEN coalesce(length(s.email), 0) > 5
               ELSE coalesce(length(s.phone), 0) > 5 END AS has_contact,
             CASE v_campaign.channel
               WHEN 'email'    THEN CASE WHEN cp.guest_id IS NOT NULL THEN cp.c_email ELSE coalesce(s.marketing_opt_in, false) END
               WHEN 'whatsapp' THEN CASE WHEN cp.guest_id IS NOT NULL THEN cp.c_wa    ELSE coalesce(s.marketing_opt_in, false) END
               ELSE coalesce(cp.c_sms, false) END AS has_consent
        FROM stays s
        LEFT JOIN cp ON cp.guest_id = s.id
       WHERE v_campaign.segment = 'all'
          OR (v_campaign.segment = 'vip'      AND (s.loyalty_tier = 'vip' OR s.stays_count >= 5 OR s.ltv >= 10000))
          OR (v_campaign.segment = 'frequent' AND s.stays_count BETWEEN 3 AND 4)
          OR (v_campaign.segment = 'dormant'  AND s.stays_count >= 1 AND s.last_stay IS NOT NULL AND s.last_stay < v_today - 180)
          OR (v_campaign.segment = 'new'      AND s.stays_count = 0)
          OR (v_campaign.segment = 'birthday' AND s.date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM s.date_of_birth)::integer = v_curr_month)
    ),
    ins AS (
      INSERT INTO marketing_campaign_recipients (campaign_id, property_id, guest_id, email_snapshot, phone_snapshot, status, sent_at)
      SELECT p_campaign_id, v_campaign.property_id, id, email, phone, 'sent', now()
        FROM cand WHERE has_contact AND has_consent
      ON CONFLICT (campaign_id, guest_id) DO NOTHING
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM ins), (SELECT count(*) FROM cand WHERE has_contact AND NOT has_consent)
      INTO v_recipients, v_no_consent;
  ELSE
    WITH stays AS (
      SELECT g.id, g.email, g.phone, g.loyalty_tier, g.date_of_birth, g.marketing_opt_in,
             COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
             COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric AS ltv,
             MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
        FROM hotel_guests g
        LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = v_campaign.property_id
        LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
       WHERE g.property_id = v_campaign.property_id
       GROUP BY g.id
    ),
    cand AS (
      SELECT s.id, s.email, s.phone,
             CASE v_campaign.channel
               WHEN 'email' THEN coalesce(length(s.email), 0) > 5
               ELSE coalesce(length(s.phone), 0) > 5 END AS has_contact,
             CASE WHEN v_campaign.channel IN ('email', 'whatsapp') THEN coalesce(s.marketing_opt_in, false)
                  ELSE false END AS has_consent
        FROM stays s
       WHERE v_campaign.segment = 'all'
          OR (v_campaign.segment = 'vip'      AND (s.loyalty_tier = 'vip' OR s.stays_count >= 5 OR s.ltv >= 10000))
          OR (v_campaign.segment = 'frequent' AND s.stays_count BETWEEN 3 AND 4)
          OR (v_campaign.segment = 'dormant'  AND s.stays_count >= 1 AND s.last_stay IS NOT NULL AND s.last_stay < v_today - 180)
          OR (v_campaign.segment = 'new'      AND s.stays_count = 0)
          OR (v_campaign.segment = 'birthday' AND s.date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM s.date_of_birth)::integer = v_curr_month)
    ),
    ins AS (
      INSERT INTO marketing_campaign_recipients (campaign_id, property_id, guest_id, email_snapshot, phone_snapshot, status, sent_at)
      SELECT p_campaign_id, v_campaign.property_id, id, email, phone, 'sent', now()
        FROM cand WHERE has_contact AND has_consent
      ON CONFLICT (campaign_id, guest_id) DO NOTHING
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM ins), (SELECT count(*) FROM cand WHERE has_contact AND NOT has_consent)
      INTO v_recipients, v_no_consent;
  END IF;

  UPDATE marketing_campaigns SET
    status = 'sent', sent_at = now(),
    recipients_count = v_recipients, sent_count = v_recipients, updated_at = now()
  WHERE id = p_campaign_id;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role,
                         entity_type, entity_id, payload)
  VALUES (v_campaign.property_id, 'campaign.sent', 'platform', v_actor, user_role_for(v_campaign.property_id),
          'marketing_campaign', p_campaign_id,
          jsonb_build_object('recipients', v_recipients, 'excluded_no_consent', v_no_consent,
                             'channel', v_campaign.channel));

  RETURN jsonb_build_object('ok', true, 'recipients', v_recipients, 'excluded_no_consent', v_no_consent);
END;
$$;
REVOKE ALL ON FUNCTION public.campaign_send(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.campaign_send(text) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════
-- §6 Segredo HMAC por propriedade para webhooks de entrada
-- ═══════════════════════════════════════════════════════════════════
-- O webhook Technogym (edge function wellness) era público e aceitava
-- qualquer propertyId. Agora exige assinatura HMAC-SHA256 com o segredo da
-- propriedade; sem segredo cadastrado, o webhook recusa (fail-closed).

CREATE TABLE IF NOT EXISTS webhook_inbound_secrets (
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  source       text NOT NULL CHECK (source IN ('technogym')),
  secret       text NOT NULL,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  rotated_at   timestamptz,
  last_used_at timestamptz,
  created_by   uuid,
  PRIMARY KEY (property_id, source)
);
ALTER TABLE webhook_inbound_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON webhook_inbound_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON webhook_inbound_secrets TO service_role;
COMMENT ON TABLE webhook_inbound_secrets IS
  '{"domain":"platform","label":"Segredos de webhook","icon":"KeyRound","description":"Segredo HMAC por hotel para webhooks de entrada. Só o servidor lê."}';

-- Gera (ou rotaciona) o segredo. Devolve o valor UMA vez; depois só o
-- servidor lê. Owner/manager da propriedade.
CREATE OR REPLACE FUNCTION public.webhook_inbound_secret_rotate(p_property_id text, p_source text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  IF NOT public.sec_is_trusted_backend()
     AND coalesce(user_role_for(p_property_id), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO webhook_inbound_secrets (property_id, source, secret, created_by)
  VALUES (p_property_id, p_source, v_secret, auth.uid())
  ON CONFLICT (property_id, source) DO UPDATE
    SET secret = EXCLUDED.secret, active = true, rotated_at = now(), created_by = EXCLUDED.created_by;
  RETURN jsonb_build_object('ok', true, 'source', p_source, 'secret', v_secret,
                            'signature_header', 'x-technogym-signature',
                            'timestamp_header', 'x-technogym-timestamp');
END;
$$;

CREATE OR REPLACE FUNCTION public.webhook_inbound_secret_revoke(p_property_id text, p_source text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.sec_is_trusted_backend()
     AND coalesce(user_role_for(p_property_id), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE webhook_inbound_secrets SET active = false, rotated_at = now()
   WHERE property_id = p_property_id AND source = p_source;
END;
$$;

-- Status sem o valor do segredo.
CREATE OR REPLACE FUNCTION public.webhook_inbound_secret_status(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF coalesce(user_role_for(p_property_id), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('source', w.source, 'active', w.active, 'created_at', w.created_at,
                                        'rotated_at', w.rotated_at, 'last_used_at', w.last_used_at) ORDER BY w.source)
      FROM webhook_inbound_secrets w WHERE w.property_id = p_property_id), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.webhook_inbound_secret_rotate(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.webhook_inbound_secret_revoke(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.webhook_inbound_secret_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.webhook_inbound_secret_rotate(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.webhook_inbound_secret_revoke(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.webhook_inbound_secret_status(text) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════
-- §7 Console SQL do admin — por papel, não por denylist
-- ═══════════════════════════════════════════════════════════════════
-- Antes (018/020): SECURITY DEFINER como dono do banco + denylist de
-- palavras. Lia secrets de integrações, credenciais de canal e CPF de todos
-- os hotéis; `SELECT cancel_reservation(...)` passava pela denylist.
--
-- Agora:
--   • a consulta roda dentro de sec_console.run, SECURITY DEFINER cujo DONO
--     é mh_sql_console: papel NOLOGIN, sem BYPASSRLS, sem USAGE em auth,
--     vault, storage, net, cron e extensions; SELECT só em colunas que não
--     são segredo, token, hash ou documento (sec_sql_console_sync);
--   • a transação vira READ ONLY antes da consulta e volta ao normal por
--     rollback de subtransação — qualquer escrita, inclusive dentro de
--     função chamada pelo SELECT, falha com 25006;
--   • limite de 1000 linhas, statement_timeout/lock_timeout locais (o teto
--     efetivo por requisição é o statement_timeout do papel authenticated
--     no PostgREST, 8 s no Supabase);
--   • toda execução (ok, erro, negada) fica em sec_admin_sql_audit,
--     append-only, gravada pelo próprio banco.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mh_sql_console') THEN
    CREATE ROLE mh_sql_console NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
  -- Não-superusuário (Supabase): o dono das migrations precisa poder
  -- assumir o papel para transferir a função para ele.
  -- PG16+: quem cria o papel recebe ADMIN sem SET; ALTER ... OWNER TO exige SET.
  IF NOT pg_has_role(current_user, 'mh_sql_console', 'SET') THEN
    BEGIN
      EXECUTE format('GRANT mh_sql_console TO %I WITH SET TRUE, INHERIT FALSE', current_user);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'sec: não foi possível conceder mh_sql_console a %: %', current_user, SQLERRM;
    END;
  END IF;
END $$;

COMMENT ON ROLE mh_sql_console IS
  'Console SQL do admin: somente leitura, sem segredos. Só é assumido via sec_console.run (admin_run_query).';

CREATE SCHEMA IF NOT EXISTS sec_console;
REVOKE ALL ON SCHEMA sec_console FROM PUBLIC;
-- CREATE é exigido pelo Postgres para o papel ser dono de função no
-- schema; o papel só executa dentro de transação READ ONLY.
GRANT USAGE, CREATE ON SCHEMA sec_console TO mh_sql_console;
GRANT USAGE ON SCHEMA public TO mh_sql_console;

CREATE TABLE IF NOT EXISTS sec_admin_sql_audit (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at       timestamptz NOT NULL DEFAULT now(),
  actor_auth_id    uuid,
  actor_profile_id text,
  sql_text         text NOT NULL,
  sql_sha256       text NOT NULL,
  row_limit        integer,
  row_count        integer,
  elapsed_ms       integer,
  status           text NOT NULL CHECK (status IN ('ok', 'error', 'denied', 'rejected')),
  error_code       text,
  error_message    text,
  client_ip        text,
  user_agent       text
);
CREATE INDEX IF NOT EXISTS idx_sec_admin_sql_audit_time ON sec_admin_sql_audit (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sec_admin_sql_audit_actor ON sec_admin_sql_audit (actor_auth_id, created_at DESC);
ALTER TABLE sec_admin_sql_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sec_admin_sql_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON sec_admin_sql_audit TO authenticated;
GRANT SELECT, INSERT ON sec_admin_sql_audit TO service_role;
DROP POLICY IF EXISTS sec_admin_sql_audit_admins ON sec_admin_sql_audit;
CREATE POLICY sec_admin_sql_audit_admins ON sec_admin_sql_audit FOR SELECT TO authenticated
  USING (public.sec_is_platform_admin());
COMMENT ON TABLE sec_admin_sql_audit IS
  '{"domain":"platform","label":"Auditoria do console SQL","icon":"ScrollText","description":"Cada consulta do console SQL do admin: quem, quando, o quê, resultado. Append-only."}';

CREATE OR REPLACE FUNCTION public.sec_block_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% é append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;
DROP TRIGGER IF EXISTS trg_sec_admin_sql_audit_immutable ON sec_admin_sql_audit;
CREATE TRIGGER trg_sec_admin_sql_audit_immutable
  BEFORE UPDATE OR DELETE ON sec_admin_sql_audit
  FOR EACH ROW EXECUTE FUNCTION public.sec_block_mutation();

-- Concede ao console SELECT nas colunas não sensíveis de cada tabela/view
-- de public e a policy de leitura. Idempotente. Tabelas criadas depois
-- ficam invisíveis ao console (fail-closed) até rodar de novo:
--   SELECT public.sec_sql_console_sync();   -- service role / migration
CREATE OR REPLACE FUNCTION public.sec_sql_console_sync()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r          record;
  v_cols     text;
  v_total    integer;
  v_allowed  integer;
  v_full     integer := 0;
  v_partial  integer := 0;
  v_skipped  integer := 0;
  -- Segredos, credenciais, tokens, hashes, chaves e documentos pessoais.
  v_deny     text := '(^|_)(secret|secrets|credential|credentials|token|tokens|password|passwd|hash|salt|otp|totp|cvv|pin|cpf|passport|rg)(_|$)|api_?key$|private_key|p256dh|access_code|document_number';
BEGIN
  IF NOT public.sec_is_trusted_backend() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  FOR r IN
    SELECT c.oid, c.relname, c.relkind, c.relrowsecurity
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
     ORDER BY c.relname
  LOOP
    BEGIN
      EXECUTE format('REVOKE ALL ON public.%I FROM mh_sql_console', r.relname);
      SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) FILTER (WHERE a.attname !~* v_deny),
             count(*), count(*) FILTER (WHERE a.attname !~* v_deny)
        INTO v_cols, v_total, v_allowed
        FROM pg_attribute a
       WHERE a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped;

      IF r.relname IN ('webhook_inbound_secrets') OR coalesce(v_allowed, 0) = 0 THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;

      IF v_allowed = v_total THEN
        EXECUTE format('GRANT SELECT ON public.%I TO mh_sql_console', r.relname);
        v_full := v_full + 1;
      ELSE
        EXECUTE format('GRANT SELECT (%s) ON public.%I TO mh_sql_console', v_cols, r.relname);
        v_partial := v_partial + 1;
      END IF;

      IF r.relkind IN ('r', 'p') AND r.relrowsecurity
         AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = r.oid AND polname = 'sec_sql_console_read') THEN
        EXECUTE format('CREATE POLICY sec_sql_console_read ON public.%I FOR SELECT TO mh_sql_console USING (true)', r.relname);
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      v_skipped := v_skipped + 1;
    END;
  END LOOP;

  RETURN jsonb_build_object('full', v_full, 'partial', v_partial, 'skipped', v_skipped);
END;
$$;
REVOKE ALL ON FUNCTION public.sec_sql_console_sync() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sec_sql_console_sync() TO service_role;

-- Executor. Recusa rodar fora de transação READ ONLY: mesmo chamado por
-- engano, não escreve. Sem USAGE no schema para anon/authenticated.
CREATE OR REPLACE FUNCTION sec_console.run(p_sql text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  IF current_setting('transaction_read_only') <> 'on' THEN
    RAISE EXCEPTION 'console SQL só roda em transação somente-leitura' USING ERRCODE = '25006';
  END IF;
  EXECUTE format(
    'SELECT coalesce(jsonb_agg(to_jsonb(_t)), ''[]''::jsonb) FROM (SELECT * FROM (%s) _inner LIMIT %s) _t',
    p_sql, greatest(1, least(coalesce(p_limit, 100), 1000))
  ) INTO v_rows;
  RETURN v_rows;
END;
$$;
ALTER FUNCTION sec_console.run(text, integer) OWNER TO mh_sql_console;

DROP FUNCTION IF EXISTS public.admin_run_query(text, integer);
CREATE FUNCTION public.admin_run_query(
  p_sql        text,
  p_limit_rows integer DEFAULT 100,
  p_client_ip  text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_sql     text := btrim(coalesce(p_sql, ''));
  v_limit   integer := greatest(1, least(coalesce(p_limit_rows, 100), 1000));
  v_t0      timestamptz := clock_timestamp();
  v_rows    jsonb;
  v_status  text := 'ok';
  v_code    text;
  v_err     text;
BEGIN
  v_sql := regexp_replace(v_sql, ';[[:space:]]*$', '');

  IF NOT public.sec_is_platform_admin() THEN
    v_status := 'denied'; v_code := '42501'; v_err := 'admin role required';
  ELSIF v_sql = '' THEN
    v_status := 'rejected'; v_code := '22023'; v_err := 'sql is required';
  ELSIF length(v_sql) > 20000 THEN
    v_status := 'rejected'; v_code := '54000'; v_err := 'query too long (max 20000 chars)';
  ELSIF lower(v_sql) !~ '^(select|with|table|values)[[:space:]]' THEN
    -- Validação de forma (UX). A fronteira de segurança é o papel + READ ONLY.
    v_status := 'rejected'; v_code := '42601'; v_err := 'query must start with SELECT or WITH';
  ELSIF position(';' IN v_sql) > 0 THEN
    v_status := 'rejected'; v_code := '42601'; v_err := 'one statement per query';
  ELSE
    BEGIN
      PERFORM set_config('transaction_read_only', 'on', true);
      PERFORM set_config('statement_timeout', '5s', true);
      PERFORM set_config('lock_timeout', '1s', true);
      -- Dentro do console não há usuário: RPCs que dependem de auth.uid() negam.
      PERFORM set_config('request.jwt.claims', '{"role":"mh_sql_console"}', true);
      v_rows := sec_console.run(v_sql, v_limit);
      -- Rollback proposital da subtransação: devolve READ WRITE, claims e
      -- timeouts ao estado anterior. v_rows (variável) sobrevive.
      RAISE EXCEPTION USING ERRCODE = 'MHSQL', MESSAGE = 'sql console rollback';
    EXCEPTION
      WHEN SQLSTATE 'MHSQL' THEN NULL;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_err = MESSAGE_TEXT;
        v_status := 'error';
        v_rows := NULL;
    END;
  END IF;

  INSERT INTO sec_admin_sql_audit (actor_auth_id, actor_profile_id, sql_text, sql_sha256, row_limit, row_count,
                                   elapsed_ms, status, error_code, error_message, client_ip, user_agent)
  VALUES (v_uid,
          (SELECT p.id FROM profiles p WHERE p.auth_user_id = v_uid LIMIT 1),
          left(coalesce(p_sql, ''), 8000),
          encode(sha256(convert_to(coalesce(p_sql, ''), 'UTF8')), 'hex'),
          v_limit,
          CASE WHEN v_rows IS NULL THEN NULL ELSE jsonb_array_length(v_rows) END,
          (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer,
          v_status, v_code, left(v_err, 1000), left(p_client_ip, 64), left(p_user_agent, 300));

  IF v_status <> 'ok' THEN
    RETURN jsonb_build_object(
      'error', v_err,
      'code', v_code,
      'hint', CASE WHEN v_code = '42501' AND v_status = 'error'
                   THEN 'Colunas de segredo, token, hash e documento não são legíveis no console. Liste as colunas.'
                   WHEN v_code = '25006'
                   THEN 'O console é somente leitura.' END);
  END IF;
  RETURN coalesce(v_rows, '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_run_query(text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_run_query(text, integer, text, text) TO authenticated;
COMMENT ON FUNCTION public.admin_run_query(text, integer, text, text) IS
  'Console SQL do admin: somente leitura, papel mh_sql_console (sem segredos), até 1000 linhas, auditado em sec_admin_sql_audit. Erro volta como {error, code, hint}.';

-- ═══════════════════════════════════════════════════════════════════
-- §8 anon e privilégios padrão
-- ═══════════════════════════════════════════════════════════════════

-- 8.1 Tabelas: RLS já negava tudo a anon (nenhuma policy aceita auth.uid()
--     nulo). Sem privilégio, nem a avaliação acontece.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- 8.2 Funções: anon executa só a allowlist pública (token de uso único ou
--     sem dado pessoal). As demais perdem anon e PUBLIC; authenticated e
--     service_role mantêm exatamente o acesso que tinham. REVOKE ... FROM
--     anon sozinho não basta: o default do Postgres concede EXECUTE a PUBLIC
--     (a 098 revogou apply_promo_code de anon e ele seguia executável).
DO $$
DECLARE
  r      record;
  v_auth boolean;
  v_svc  boolean;
  v_allow text[] := ARRAY[
    'public_availability', 'validate_los_for_rate_plan',
    'validate_pre_checkin_token', 'submit_pre_checkin',
    'validate_survey_token', 'survey_submit', 'submit_post_stay_survey',
    'privacy_public_hotel', 'privacy_public_request_verify'
  ];
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind IN ('f', 'p')
       AND p.prorettype <> 'trigger'::regtype
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                         AND d.objid = p.oid AND d.deptype = 'e')
       AND has_function_privilege('anon', p.oid, 'EXECUTE')
       AND p.proname <> ALL (v_allow)
  LOOP
    v_auth := has_function_privilege('authenticated', r.oid, 'EXECUTE');
    v_svc  := has_function_privilege('service_role', r.oid, 'EXECUTE');
    BEGIN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
      IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig); END IF;
      IF v_svc  THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'sec: sem privilégio para revogar anon de %', r.sig;
    END;
  END LOOP;
END $$;

-- 8.3 Objetos criados daqui em diante pelo dono das migrations: anon não
--     herda nada; função nova não é executável por PUBLIC. RPC pública nova
--     precisa de GRANT EXECUTE ... TO anon explícito (padrão da 098).
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 8.4 Console por último: enxerga o estado final das tabelas e policies.
SELECT public.sec_sql_console_sync();

COMMIT;
