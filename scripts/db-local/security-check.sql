-- Testes de segurança executáveis (rodar via scripts/db-local/security-check.sh).
--
-- Cada teste roda com o MESMO contexto que o PostgREST monta para uma
-- requisição REST: SET ROLE anon|authenticated|service_role +
-- request.jwt.claims da persona. O efeito de cada teste é desfeito
-- (rollback de subtransação) e a transação inteira termina em ROLLBACK.
--
-- Personas: anon · staff01 (staff hc-demo-01) · mgr01 (manager hc-demo-01,
-- profiles.is_admin = true, SEM admin_access no JWT) · mgr02 (manager de
-- outro hotel) · admin (mgr01 + app_metadata.admin_access) · subject (staff
-- usado na anonimização) · nouid (authenticated sem sub) · service.
--
-- Expectativas: denied (SQLSTATE 42501) · rows=N (DML) · value=X (1ª coluna)
--               · sqlstate=XXXXX · ok
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
SET client_min_messages = warning;

BEGIN;

CREATE TEMP TABLE sec_results (n serial, ok boolean, area text, name text, detail text);

CREATE FUNCTION pg_temp.sec_claims(p_persona text, OUT o_role text, OUT o_claims jsonb)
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

CREATE FUNCTION pg_temp.sec_as(p_persona text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
  c := pg_temp.sec_claims(p_persona);
  PERFORM set_config('request.jwt.claims', c.o_claims::text, true);
  PERFORM set_config('role', c.o_role, true);
END $$;

CREATE FUNCTION pg_temp.sec_record(p_area text, p_name text, p_ok boolean, p_detail text) RETURNS void
LANGUAGE sql AS $$ INSERT INTO sec_results (ok, area, name, detail) VALUES (coalesce(p_ok, false), p_area, p_name, p_detail) $$;

CREATE FUNCTION pg_temp.sec_t(p_area text, p_name text, p_persona text, p_sql text, p_expect text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_txt   text;
  v_rc    bigint;
  v_state text;
  v_msg   text;
  v_got   text;
BEGIN
  BEGIN
    PERFORM pg_temp.sec_as(p_persona);
    IF p_sql ~* '^[[:space:]]*(select|with|values|table)[[:space:]]' THEN
      EXECUTE p_sql INTO v_txt;
      v_got := 'value=' || coalesce(v_txt, '<null>');
    ELSE
      EXECUTE p_sql;
      GET DIAGNOSTICS v_rc = ROW_COUNT;
      v_got := 'rows=' || v_rc;
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'SECT0';
  EXCEPTION
    WHEN SQLSTATE 'SECT0' THEN NULL;
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      v_got := 'sqlstate=' || v_state;
  END;
  PERFORM pg_temp.sec_record(p_area, p_name,
    CASE
      WHEN p_expect = 'denied' THEN v_state = '42501'
      WHEN p_expect = 'ok' THEN v_state IS NULL
      ELSE v_got = p_expect
    END,
    p_persona || ' · ' || v_got || ' (esperado ' || p_expect || ')'
      || CASE WHEN v_msg IS NOT NULL THEN ' · ' || left(v_msg, 110) ELSE '' END);
END $$;

-- ─── A. Escalonamento de privilégio via profiles ─────────────────────
SELECT pg_temp.sec_t('A profiles', 'staff não vira admin (is_admin)', 'staff01',
  $q$UPDATE profiles SET is_admin = true WHERE auth_user_id = auth.uid()$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'staff não se promove a owner', 'staff01',
  $q$UPDATE profiles SET role = 'owner' WHERE id = 'sec-staff-01'$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'staff não muda o próprio perfil de hotel', 'staff01',
  $q$UPDATE profiles SET property_id = 'hc-demo-02' WHERE id = 'sec-staff-01'$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'staff não troca auth_user_id', 'staff01',
  $q$UPDATE profiles SET auth_user_id = NULL WHERE id = 'sec-staff-01'$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'staff edita o próprio nome (controle positivo)', 'staff01',
  $q$UPDATE profiles SET name = 'Camila S.', phone = '+55 11 98888-0001' WHERE id = 'sec-staff-01'$q$, 'rows=1');
SELECT pg_temp.sec_t('A profiles', 'staff não edita o gerente', 'staff01',
  $q$UPDATE profiles SET name = 'X' WHERE id = 'lucas'$q$, 'rows=0');
SELECT pg_temp.sec_t('A profiles', 'staff não cria perfil admin', 'staff01',
  $q$INSERT INTO profiles (id, name, role, property_id, is_admin) VALUES ('sec-x', 'X', 'staff', 'hc-demo-01', true)$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'gerente não concede is_admin', 'mgr01',
  $q$UPDATE profiles SET is_admin = true WHERE id = 'sec-staff-01'$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'gerente não promove a owner', 'mgr01',
  $q$UPDATE profiles SET role = 'owner' WHERE id = 'sec-staff-01'$q$, 'denied');
SELECT pg_temp.sec_t('A profiles', 'gerente edita a equipe (controle positivo)', 'mgr01',
  $q$UPDATE profiles SET staff_role = 'housekeeping', name = 'Camila Souza' WHERE id = 'sec-staff-01'$q$, 'rows=1');
SELECT pg_temp.sec_t('A profiles', 'gerente cria staff sem is_admin (controle positivo)', 'mgr01',
  $q$INSERT INTO profiles (id, name, role, property_id) VALUES ('sec-new-staff', 'Diego Alves', 'staff', 'hc-demo-01')$q$, 'rows=1');
SELECT pg_temp.sec_t('A profiles', 'outro hotel não edita perfil', 'mgr02',
  $q$UPDATE profiles SET name = 'X' WHERE id = 'sec-staff-01'$q$, 'rows=0');
SELECT pg_temp.sec_t('A profiles', 'outro hotel não lê perfis', 'mgr02',
  $q$SELECT count(*) FROM profiles WHERE property_id = 'hc-demo-01'$q$, 'value=0');

-- ─── B. Finanças por papel ───────────────────────────────────────────
SELECT pg_temp.sec_t('B finanças', 'staff não lê despesas', 'staff01',
  $q$SELECT count(*) FROM expenses$q$, 'value=0');
SELECT pg_temp.sec_t('B finanças', 'staff não lê compras', 'staff01',
  $q$SELECT count(*) FROM purchase_approvals$q$, 'value=0');
SELECT pg_temp.sec_t('B finanças', 'staff não aprova compra (UPDATE)', 'staff01',
  $q$UPDATE purchase_approvals SET status = 'approved' WHERE id = 'sec-pa-01'$q$, 'rows=0');
SELECT pg_temp.sec_t('B finanças', 'staff não cria compra já aprovada', 'staff01',
  $q$INSERT INTO purchase_approvals (id, property_id, item, amount, category, justification, requested_by, status)
     VALUES ('sec-pa-x', 'hc-demo-01', 'x', 1, 'x', 'x', 'sec-staff-01', 'approved')$q$, 'denied');
SELECT pg_temp.sec_t('B finanças', 'staff não lança despesa', 'staff01',
  $q$INSERT INTO expenses (id, property_id, amount, category, description, registered_by)
     VALUES ('sec-exp-x', 'hc-demo-01', 1, 'x', 'x', 'sec-staff-01')$q$, 'denied');
SELECT pg_temp.sec_t('B finanças', 'staff não apaga CAPEX nem orçamento', 'staff01',
  $q$WITH a AS (DELETE FROM capex_projects RETURNING 1), b AS (DELETE FROM monthly_budgets RETURNING 1),
          c AS (DELETE FROM annual_budget_cells RETURNING 1)
     SELECT (SELECT count(*) FROM a) + (SELECT count(*) FROM b) + (SELECT count(*) FROM c)$q$, 'value=0');
SELECT pg_temp.sec_t('B finanças', 'gerente aprova compra (controle positivo)', 'mgr01',
  $q$UPDATE purchase_approvals SET status = 'approved' WHERE id = 'sec-pa-01'$q$, 'rows=1');
SELECT pg_temp.sec_t('B finanças', 'gerente lê despesa (controle positivo)', 'mgr01',
  $q$SELECT count(*) FROM expenses WHERE id = 'sec-exp-01'$q$, 'value=1');
SELECT pg_temp.sec_t('B finanças', 'outro hotel não lê despesas', 'mgr02',
  $q$SELECT count(*) FROM expenses WHERE property_id = 'hc-demo-01'$q$, 'value=0');
SELECT pg_temp.sec_t('B finanças', 'outro hotel não aprova compra', 'mgr02',
  $q$UPDATE purchase_approvals SET status = 'approved' WHERE id = 'sec-pa-01'$q$, 'rows=0');

-- ─── B2. RPCs de dinheiro/reserva exigem owner/manager ──────────────
SELECT pg_temp.sec_t('B2 RPCs', 'staff não estorna item de folio', 'staff01',
  format($q$SELECT void_folio_item(%L, 'estorno indevido de teste')::text$q$,
         (SELECT id FROM folio_items WHERE property_id = 'hc-demo-01' ORDER BY id LIMIT 1)), 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'staff não fecha o caixa do dia', 'staff01',
  $q$SELECT close_cash_day('hc-demo-01', current_date, 'teste')::text$q$, 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'staff não vê prévia do caixa', 'staff01',
  $q$SELECT preview_cash_day('hc-demo-01', current_date)::text$q$, 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'staff não muda tarifa em massa', 'staff01',
  $q$SELECT bulk_update_rates('hc-demo-01', 'rp', ARRAY['rt'], current_date, current_date + 1, 'set', 1, false, false, false)::text$q$, 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'staff não cancela reserva', 'staff01',
  $q$SELECT cancel_reservation('s95-r-01', 'teste')::text$q$, 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'staff não lê orçamento x realizado', 'staff01',
  $q$SELECT budget_vs_actual('hc-demo-01', 2026)::text$q$, 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'outro hotel não fecha caixa', 'mgr02',
  $q$SELECT close_cash_day('hc-demo-01', current_date, 'teste')::text$q$, 'denied');
SELECT pg_temp.sec_t('B2 RPCs', 'gerente vê prévia do caixa (controle positivo)', 'mgr01',
  $q$SELECT preview_cash_day('hc-demo-01', current_date) IS NOT NULL$q$, 'value=true');
SELECT pg_temp.sec_t('B2 RPCs', 'implementação interna não é executável', 'mgr01',
  $q$SELECT _sec_impl_close_cash_day('hc-demo-01', current_date, 'x')::text$q$, 'denied');

-- ─── C. Pagamentos, caixa, fiscal ────────────────────────────────────
SELECT pg_temp.sec_t('C pagamentos', 'staff não lê pagamentos', 'staff01',
  $q$SELECT count(*) FROM payments$q$, 'value=0');
SELECT pg_temp.sec_t('C pagamentos', 'staff não grava pagamento', 'staff01',
  $q$INSERT INTO payments (id) VALUES ('sec-pay-x')$q$, 'denied');
SELECT pg_temp.sec_t('C pagamentos', 'gerente não grava pagamento pelo browser', 'mgr01',
  $q$INSERT INTO payments (id) VALUES ('sec-pay-x')$q$, 'denied');
SELECT pg_temp.sec_t('C pagamentos', 'staff não altera pagamento', 'staff01',
  $q$UPDATE payments SET amount = 1$q$, 'denied');
SELECT pg_temp.sec_t('C pagamentos', 'staff não lê caixa, fiscal, city ledger', 'staff01',
  $q$SELECT (SELECT count(*) FROM cash_closures) + (SELECT count(*) FROM cashier_sessions)
          + (SELECT count(*) FROM fiscal_invoices) + (SELECT count(*) FROM city_ledger_accounts)$q$, 'value=0');
SELECT pg_temp.sec_t('C pagamentos', 'gerente lê pagamentos (controle positivo)', 'mgr01',
  $q$SELECT count(*) >= 0 FROM payments$q$, 'value=true');

-- ─── D. Segredos ─────────────────────────────────────────────────────
SELECT pg_temp.sec_t('D segredos', 'staff não lê PIN do MyAllocator', 'staff01',
  $q$SELECT credentials::text FROM channel_connections LIMIT 1$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'gerente não lê PIN do MyAllocator', 'mgr01',
  $q$SELECT credentials::text FROM channel_connections WHERE id = 'sec-cc-01'$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'gerente não sobrescreve credenciais', 'mgr01',
  $q$UPDATE channel_connections SET credentials = '{}' WHERE id = 'sec-cc-01'$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'gerente vê a conexão sem segredo (controle positivo)', 'mgr01',
  $q$SELECT display_name FROM channel_connections WHERE id = 'sec-cc-01'$q$, 'value=MyAllocator (sec)');
SELECT pg_temp.sec_t('D segredos', 'staff não vê conexões de canal', 'staff01',
  $q$SELECT count(*) FROM channel_connections$q$, 'value=0');
SELECT pg_temp.sec_t('D segredos', 'outro hotel não vê conexões', 'mgr02',
  $q$SELECT count(*) FROM channel_connections WHERE property_id = 'hc-demo-01'$q$, 'value=0');
SELECT pg_temp.sec_t('D segredos', 'gerente não lê property_integrations.secrets', 'mgr01',
  $q$SELECT secrets::text FROM property_integrations LIMIT 1$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'outro hotel não lista integrações', 'mgr02',
  $q$SELECT integration_list('hc-demo-01')::text$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'staff não lê segredo de webhook', 'staff01',
  $q$SELECT count(*) FROM webhook_inbound_secrets$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'staff não gera segredo de webhook', 'staff01',
  $q$SELECT webhook_inbound_secret_rotate('hc-demo-01', 'technogym')::text$q$, 'denied');
SELECT pg_temp.sec_t('D segredos', 'gerente gera segredo Technogym (controle positivo)', 'mgr01',
  $q$SELECT webhook_inbound_secret_rotate('hc-demo-01', 'technogym') ->> 'ok'$q$, 'value=true');
SELECT pg_temp.sec_t('D segredos', 'staff não lê tokens nem dados de pré-check-in', 'staff01',
  $q$SELECT (SELECT count(*) FROM reservation_checkin_tokens) + (SELECT count(*) FROM reservation_pre_checkin_data)$q$, 'value=0');
SELECT pg_temp.sec_t('D segredos', 'event_log sem propriedade não vaza (staff)', 'staff01',
  $q$SELECT count(*) FROM event_log WHERE id = 'evt_sec_null_prop'$q$, 'value=0');
SELECT pg_temp.sec_t('D segredos', 'event_log sem propriedade não vaza (outro hotel)', 'mgr02',
  $q$SELECT count(*) FROM event_log WHERE property_id IS NULL AND actor_id = 'prof_outro_hotel'$q$, 'value=0');

-- ─── E. Console SQL do admin ─────────────────────────────────────────
SELECT pg_temp.sec_t('E console', 'staff não usa o console', 'staff01',
  $q$SELECT admin_run_query('select 1 as x') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'is_admin sem admin_access no JWT não usa o console', 'mgr01',
  $q$SELECT admin_run_query('select 1 as x') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'anon não executa o console', 'anon',
  $q$SELECT admin_run_query('select 1 as x')::text$q$, 'denied');
SELECT pg_temp.sec_t('E console', 'admin lê dados não sensíveis (controle positivo)', 'admin',
  $q$SELECT jsonb_typeof(admin_run_query('select id, kind, provider from property_integrations'))$q$, 'value=array');
SELECT pg_temp.sec_t('E console', 'admin não lê property_integrations.secrets', 'admin',
  $q$SELECT admin_run_query('select secrets from property_integrations') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê secrets via SELECT *', 'admin',
  $q$SELECT admin_run_query('select * from property_integrations') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê secrets via to_jsonb(linha)', 'admin',
  $q$SELECT admin_run_query('select to_jsonb(i) from property_integrations i') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê channel_connections.credentials', 'admin',
  $q$SELECT admin_run_query('select credentials from channel_connections') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê token de pré-check-in', 'admin',
  $q$SELECT admin_run_query('select token from reservation_checkin_tokens') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê documento de hóspede', 'admin',
  $q$SELECT admin_run_query('select document_number from hotel_guests') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê segredo de webhook', 'admin',
  $q$SELECT admin_run_query('select property_id from webhook_inbound_secrets') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê vault.secrets', 'admin',
  $q$SELECT admin_run_query('select * from vault.secrets') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê vault.decrypted_secrets', 'admin',
  $q$SELECT admin_run_query('select * from vault.decrypted_secrets') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê auth.users', 'admin',
  $q$SELECT admin_run_query('select email, encrypted_password from auth.users') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'admin não lê push_subscriptions.auth_secret', 'admin',
  $q$SELECT admin_run_query('select auth_secret from push_subscriptions') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'SELECT que chama função de escrita falha (read-only)', 'admin',
  $q$SELECT admin_run_query('select submit_pre_checkin(''sec-token-precheckin-0001'', ''{"full_name":"x"}'')') ->> 'code'$q$, 'value=25006');
SELECT pg_temp.sec_t('E console', 'função interna de mutação não é executável', 'admin',
  $q$SELECT admin_run_query('select pms_release_room_if_free(''r-1'')') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'RPC de membro não roda no console (sem usuário)', 'admin',
  $q$SELECT admin_run_query('select campaign_send(''sec-camp-01'')') ->> 'code'$q$, 'value=42501');
SELECT pg_temp.sec_t('E console', 'não desliga o read-only', 'admin',
  $q$SELECT admin_run_query('select set_config(''transaction_read_only'', ''off'', true)') ? 'error'$q$, 'value=true');
SELECT pg_temp.sec_t('E console', 'não troca de papel', 'admin',
  $q$SELECT admin_run_query('select set_config(''role'', ''postgres'', true)') ? 'error'$q$, 'value=true');
SELECT pg_temp.sec_t('E console', 'CTE com DELETE falha', 'admin',
  $q$SELECT admin_run_query('with x as (delete from expenses returning id) select * from x') ? 'error'$q$, 'value=true');
SELECT pg_temp.sec_t('E console', 'comando empilhado é recusado', 'admin',
  $q$SELECT admin_run_query('select 1; delete from expenses') ->> 'code'$q$, 'value=42601');
SELECT pg_temp.sec_t('E console', 'DML direto é recusado', 'admin',
  $q$SELECT admin_run_query('delete from expenses') ->> 'code'$q$, 'value=42601');
SELECT pg_temp.sec_t('E console', 'limite de 1000 linhas', 'admin',
  $q$SELECT jsonb_array_length(admin_run_query('select generate_series(1, 5000) as n', 5000))$q$, 'value=1000');
SELECT pg_temp.sec_t('E console', 'service role não altera a auditoria', 'service',
  $q$UPDATE sec_admin_sql_audit SET status = 'ok'$q$, 'denied');

-- Auditoria: grava ok, erro e negado (precisa de várias instruções).
DO $$
DECLARE
  v_marker text := 'select ' || quote_literal('sec-audit-' || txid_current()) || ' as m';
  v_ok int; v_den int; v_err int;
BEGIN
  PERFORM pg_temp.sec_as('admin');
  PERFORM admin_run_query(v_marker);
  PERFORM admin_run_query(v_marker || ' from nao_existe');
  RESET ROLE;
  PERFORM pg_temp.sec_as('staff01');
  PERFORM admin_run_query(v_marker);
  RESET ROLE;
  SELECT count(*) FILTER (WHERE status = 'ok'), count(*) FILTER (WHERE status = 'denied'),
         count(*) FILTER (WHERE status = 'error')
    INTO v_ok, v_den, v_err
    FROM sec_admin_sql_audit WHERE sql_text LIKE v_marker || '%';
  PERFORM pg_temp.sec_record('E console', 'auditoria grava ok, erro e tentativa negada',
    v_ok = 1 AND v_den = 1 AND v_err = 1, format('ok=%s negado=%s erro=%s', v_ok, v_den, v_err));
  -- UPDATE com linha existente também é bloqueado pelo trigger
  BEGIN
    UPDATE sec_admin_sql_audit SET status = 'ok' WHERE sql_text LIKE v_marker || '%';
    PERFORM pg_temp.sec_record('E console', 'auditoria não aceita UPDATE em linha existente', false, 'UPDATE passou');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.sec_record('E console', 'auditoria não aceita UPDATE em linha existente', true, 'postgres · sqlstate=42501');
  END;
END $$;

-- ─── F. SECURITY DEFINER expostas e anon ─────────────────────────────
SELECT pg_temp.sec_t('F definer/anon', 'anon não lê dashboard admin (todos os hotéis)', 'anon',
  $q$SELECT admin_health_snapshot()::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não lê event_log global', 'anon',
  $q$SELECT admin_recent_events(10, NULL, NULL, NULL)::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'staff não lê finanças de outro hotel via admin_*', 'staff01',
  $q$SELECT admin_finance_dashboard('hc-demo-02')::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'staff não roda admin_entity_schema', 'staff01',
  $q$SELECT admin_entity_schema('payments')::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não dispara cron', 'anon',
  $q$SELECT call_platform_cron('monthly-digest')::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'staff não forja log de canal', 'staff01',
  $q$SELECT channel_log_sync('sec-cc-01', 'outbound', 'ari', 'ok')::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não lança diárias em folio', 'anon',
  $q$SELECT posted_nights::text FROM pms_post_missing_nightlies('f', 'i')$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'staff não libera quarto direto', 'staff01',
  $q$SELECT pms_release_room_if_free('r-1')::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não aplica promo (098 revogava só anon)', 'anon',
  $q$SELECT apply_promo_code('x', 'y')::text$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não lê properties', 'anon',
  $q$SELECT count(*) FROM properties$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não lê profiles', 'anon',
  $q$SELECT count(*) FROM profiles$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não lê property_integrations', 'anon',
  $q$SELECT count(*) FROM property_integrations$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon não lê admin_cron_jobs_view', 'anon',
  $q$SELECT count(*) FROM admin_cron_jobs_view$q$, 'denied');
SELECT pg_temp.sec_t('F definer/anon', 'anon consulta disponibilidade pública (controle positivo)', 'anon',
  $q$SELECT public_availability('hc-demo-01', current_date, current_date + 2) IS NOT NULL$q$, 'value=true');
SELECT pg_temp.sec_t('F definer/anon', 'anon valida token de pré-check-in (controle positivo)', 'anon',
  $q$SELECT validate_pre_checkin_token('sec-token-precheckin-0001') ->> 'ok'$q$, 'value=true');

DO $$
DECLARE v_n int; v_list text;
BEGIN
  -- EXECUTE acidental: via PUBLIC (ACL nula = default do Postgres, ou entrada '=X/').
  SELECT count(*), string_agg(p.proname, ', ') INTO v_n, v_list
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'trigger'::regtype
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                       AND d.objid = p.oid AND d.deptype = 'e')
     AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM unnest(p.proacl) a WHERE a::text LIKE '=%X%'))
     AND p.proname NOT IN ('public_availability', 'validate_los_for_rate_plan', 'validate_pre_checkin_token',
                           'submit_pre_checkin', 'validate_survey_token', 'survey_submit',
                           'submit_post_stay_survey', 'privacy_public_hotel', 'privacy_public_request_verify');
  PERFORM pg_temp.sec_record('F definer/anon', 'inventário: nenhuma função executável via PUBLIC fora da allowlist', v_n = 0,
    'via PUBLIC: ' || v_n || coalesce(' · ' || left(v_list, 200), ''));

  -- Informativo: o que anon executa (allowlist da 115 + GRANT explícito de migrations posteriores).
  SELECT count(*), string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_n, v_list
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'trigger'::regtype
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                       AND d.objid = p.oid AND d.deptype = 'e')
     AND has_function_privilege('anon', p.oid, 'EXECUTE');
  PERFORM pg_temp.sec_record('F definer/anon', 'inventário: RPCs públicas (anon)', true, v_n || ' · ' || coalesce(v_list, ''));

  SELECT count(*), string_agg(c.relname, ', ') INTO v_n, v_list
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
     AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT')
          OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE'));
  PERFORM pg_temp.sec_record('F definer/anon', 'inventário: anon sem privilégio de tabela', v_n = 0,
    'tabelas: ' || v_n || coalesce(' · ' || left(v_list, 200), ''));

  SELECT count(*), string_agg(c.relname, ', ') INTO v_n, v_list
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
     AND has_table_privilege('authenticated', c.oid, 'TRUNCATE');
  PERFORM pg_temp.sec_record('F definer/anon', 'inventário: authenticated sem TRUNCATE (ignora RLS)', v_n = 0,
    'tabelas: ' || v_n || coalesce(' · ' || left(v_list, 200), ''));

  SELECT count(*), string_agg(p.proname, ', ') INTO v_n, v_list
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%');
  PERFORM pg_temp.sec_record('F definer/anon', 'inventário: SECURITY DEFINER com search_path fixo', v_n = 0,
    'sem search_path: ' || v_n || coalesce(' · ' || v_list, ''));

  SELECT count(*), string_agg(p.proname, ', ') INTO v_n, v_list
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.proname LIKE 'admin\_%'
     AND p.proname NOT IN ('admin_current_is_admin', 'admin_run_query', 'admin_seed_property',
                           'admin_delete_seed_data', 'admin_impersonate_start', 'admin_impersonate_end')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE');
  PERFORM pg_temp.sec_record('F definer/anon', 'inventário: dashboards admin_* só service_role', v_n = 0,
    'expostos a authenticated: ' || v_n || coalesce(' · ' || v_list, ''));
END $$;

-- ─── G. LGPD ─────────────────────────────────────────────────────────
SELECT pg_temp.sec_t('G LGPD', 'staff não anonimiza outra pessoa', 'staff01',
  $q$SELECT anonymize_profile('aaaaaaaa-0000-4000-8000-000000000004')::text$q$, 'denied');
SELECT pg_temp.sec_t('G LGPD', 'sem auth.uid() não anonimiza (fail-closed)', 'nouid',
  $q$SELECT anonymize_profile('aaaaaaaa-0000-4000-8000-000000000004')::text$q$, 'denied');
SELECT pg_temp.sec_t('G LGPD', 'anon não anonimiza', 'anon',
  $q$SELECT anonymize_profile('aaaaaaaa-0000-4000-8000-000000000004')::text$q$, 'denied');
SELECT pg_temp.sec_t('G LGPD', 'staff não exporta dados de outra pessoa', 'staff01',
  $q$SELECT export_user_data('aaaaaaaa-0000-4000-8000-000000000004')::text$q$, 'denied');
SELECT pg_temp.sec_t('G LGPD', 'titular exporta os próprios dados', 'subject',
  $q$SELECT export_user_data('aaaaaaaa-0000-4000-8000-000000000004') ->> 'subject_profile_id'$q$, 'value=sec-subject');

DO $$
DECLARE r jsonb; v_name text; v_email text; v_msg text; v_evt int;
BEGIN
  PERFORM pg_temp.sec_as('subject');
  r := anonymize_profile('aaaaaaaa-0000-4000-8000-000000000004');
  RESET ROLE;
  SELECT name, email INTO v_name, v_email FROM profiles WHERE id = 'sec-subject';
  SELECT message INTO v_msg FROM notifications WHERE id = 'sec-notif-01';
  SELECT count(*) INTO v_evt FROM event_log WHERE event_type = 'user.anonymized' AND entity_id = 'sec-subject';
  PERFORM pg_temp.sec_record('G LGPD', 'titular se anonimiza (rota /api/account/delete)',
    (r ->> 'ok') = 'true' AND v_name = 'Usuário removido' AND v_email IS NULL
      AND v_msg = '[notificação anonimizada]' AND v_evt = 1,
    format('ok=%s nome=%s email=%s notificação=%s evento=%s', r ->> 'ok', v_name, coalesce(v_email, 'NULL'), v_msg, v_evt));
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM pg_temp.sec_record('G LGPD', 'titular se anonimiza (rota /api/account/delete)', false, SQLSTATE || ' ' || SQLERRM);
END $$;

-- ─── H. Push ─────────────────────────────────────────────────────────
SELECT pg_temp.sec_t('H push', 'endpoint de metadata (SSRF) recusado', 'staff01',
  $q$SELECT push_register_subscription('http://169.254.169.254/latest/meta-data/x',
       'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u', 'tBHItJI5svbpez7KI4CCXg') ->> 'error'$q$,
  'value=invalid_endpoint');
SELECT pg_temp.sec_t('H push', 'endpoint fora dos serviços de push recusado', 'staff01',
  $q$SELECT push_register_subscription('https://evil.example.com/collect',
       'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u', 'tBHItJI5svbpez7KI4CCXg') ->> 'error'$q$,
  'value=invalid_endpoint');
SELECT pg_temp.sec_t('H push', 'endpoint FCM aceito (controle positivo)', 'staff01',
  $q$SELECT push_register_subscription('https://fcm.googleapis.com/fcm/send/dXk2T0sec',
       'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u', 'tBHItJI5svbpez7KI4CCXg') ->> 'ok'$q$,
  'value=true');

-- ─── I. Pré-check-in (#10) ───────────────────────────────────────────
DO $$
DECLARE r1 jsonb; r2 jsonb;
BEGIN
  PERFORM pg_temp.sec_as('anon');
  r1 := submit_pre_checkin('sec-token-precheckin-0001', '{"full_name":"Marina Couto","document_number":"12345678900"}');
  r2 := submit_pre_checkin('sec-token-precheckin-0001', '{"full_name":"Outra Pessoa","document_number":"00000000000"}');
  RESET ROLE;
  PERFORM pg_temp.sec_record('I pré-check-in', 'reenvio com o mesmo link não sobrescreve dados',
    (r1 ->> 'ok') = 'true' AND (r2 ->> 'error') = 'already_submitted'
      AND (SELECT full_name FROM reservation_pre_checkin_data WHERE token = 'sec-token-precheckin-0001') = 'Marina Couto',
    format('1º=%s 2º=%s', r1::text, r2::text));
END $$;

-- ─── J. Campanhas e consentimento ────────────────────────────────────
SELECT pg_temp.sec_t('J campanha', 'staff não dispara campanha', 'staff01',
  $q$SELECT campaign_send('sec-camp-01') ->> 'error'$q$, 'value=forbidden');
DO $$
DECLARE r jsonb; v_in boolean; v_out boolean;
BEGIN
  PERFORM pg_temp.sec_as('mgr01');
  r := campaign_send('sec-camp-01');
  RESET ROLE;
  v_in  := EXISTS (SELECT 1 FROM marketing_campaign_recipients WHERE campaign_id = 'sec-camp-01' AND guest_id = 'sec-g-optin');
  v_out := EXISTS (SELECT 1 FROM marketing_campaign_recipients WHERE campaign_id = 'sec-camp-01' AND guest_id = 'sec-g-optout');
  PERFORM pg_temp.sec_record('J campanha', 'disparo respeita consentimento',
    (r ->> 'ok') = 'true' AND v_in AND NOT v_out AND (r ->> 'excluded_no_consent')::int >= 1,
    format('%s · com consentimento=%s · sem consentimento=%s', r::text, v_in, v_out));
END $$;

-- ─── Resultado ───────────────────────────────────────────────────────
SELECT CASE WHEN ok THEN '✓' ELSE '✗' END || ' [' || area || '] ' || name || ' — ' || detail
  FROM sec_results ORDER BY n;
SELECT 'SQL_CHECK total=' || count(*) || ' fail=' || count(*) FILTER (WHERE NOT ok) FROM sec_results;

ROLLBACK;
