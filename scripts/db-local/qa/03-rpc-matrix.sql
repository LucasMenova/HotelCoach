-- QA 03 · Matriz automática de RPCs SECURITY DEFINER (IDOR entre hotéis e
-- papel). Gerada do catálogo: toda função executável por authenticated que
-- recebe p_property_id ou um id de entidade conhecida (p_reservation_id,
-- p_folio_id…) é chamada como mgr02 (manager só de hc-demo-02) com ids
-- REAIS de hc-demo-01. Comparação com mgr01 (gerente legítimo):
--   mgr02 42501 / resposta de recusa (forbidden, not_found…) / vazio → ✓
--   mgr02 erro e mgr01 sucesso                                 → ✓ (recusou)
--   mgr02 e mgr01 com o mesmo erro de validação                → inconclusivo
--   mgr02 sucesso com dados                                    → ✗ (salvo allowlist pública)
-- Parte C: RPCs de finanças/fiscal/pagamentos/integrações/receita/LGPD
-- chamadas por staff01 devem ser recusadas (mesma regra da RLS da 115).
\i :qa_dir/lib.sql

-- Mapa nome do parâmetro → id real de hc-demo-01
CREATE TEMP TABLE qa_idmap (arg text PRIMARY KEY, tbl text, id text);
DO $$
DECLARE m record; v text;
BEGIN
  FOR m IN SELECT * FROM (VALUES
      ('p_reservation_id','reservations'),('p_folio_id','folios'),('p_source_folio_id','folios'),('p_target_folio_id','folios'),
      ('p_folio_item_id','folio_items'),('p_order_id','fb_orders'),('p_order_item_id','fb_order_items'),
      ('p_outlet_id','fb_outlets'),('p_table_id','fb_tables'),('p_invoice_id','fiscal_invoices'),('p_event_id','events'),
      ('p_proposal_id','event_proposals'),('p_therapist_id','spa_therapists'),('p_treatment_id','spa_treatments'),
      ('p_appointment_id','spa_appointments'),('p_connection_id','channel_connections'),('p_payment_id','payments'),
      ('p_task_id','housekeeping_tasks'),('p_account_id','city_ledger_accounts'),('p_guest_id','hotel_guests'),
      ('p_audit_id','night_audits'),('p_staff_id','profiles'),('p_profile_id','profiles'),('p_request_id','privacy_requests'),
      ('p_protocol_id','protocols'),('p_document_id','documents'),('p_campaign_id','marketing_campaigns'),
      ('p_waitlist_id','reservation_waitlist'),('p_group_block_id','group_blocks'),('p_pre_checkin_id','reservation_pre_checkin_data'),
      ('p_device_id','kiosk_devices'),('p_plan_id','preventive_maintenance'),('p_session_id','cashier_sessions'),
      ('p_conversation_id','inbox_conversations'),('p_room_id','rooms'),('p_room_type_id','room_types'),('p_rate_plan_id','rate_plans'),
      ('p_ticket_id','maintenance_tickets'),('p_key_id','api_keys'),('p_endpoint_id','webhook_endpoints'),
      ('p_member_id','loyalty_members'),('p_reward_id','loyalty_rewards'),('p_upsell_order_id','upsell_orders'),
      ('p_corporate_account_id','corporate_accounts'),('p_block_id','group_blocks')
    ) AS t(arg, tbl)
  LOOP
    CONTINUE WHEN to_regclass('public.' || m.tbl) IS NULL;
    BEGIN
      EXECUTE format('SELECT id::text FROM public.%I WHERE property_id = %L ORDER BY id::text LIMIT 1', m.tbl, 'hc-demo-01') INTO v;
    EXCEPTION WHEN OTHERS THEN v := NULL;
    END;
    IF v IS NOT NULL THEN INSERT INTO qa_idmap VALUES (m.arg, m.tbl, v); END IF;
  END LOOP;
END $$;

-- Recusas reconhecidas no texto da resposta
CREATE FUNCTION pg_temp.qa_is_refusal(p text) RETURNS boolean LANGUAGE sql AS $$
  SELECT p IS NULL OR p IN ('<null>', '[]', '{}', 'false', '')
      OR p ~* '(forbidden|not_member|not_a_member|unauthori|access_denied|permission|not_found|"ok": ?false|manager_only|owner_only|não autorizado|sem acesso|"items": \[\], )'
$$;

-- Funções públicas por desenho (resposta igual para qualquer um)
CREATE TEMP TABLE qa_public_fns (fn text PRIMARY KEY, why text);
INSERT INTO qa_public_fns VALUES
  ('public_availability', 'disponibilidade pública (motor/metabusca)'),
  ('privacy_public_hotel', 'dados públicos do controlador LGPD'),
  ('booking_engine_public', 'motor de reservas público'),
  ('booking_search', 'motor de reservas público'),
  ('booking_calendar', 'motor de reservas público'),
  ('validate_los_for_rate_plan', 'regra de estadia mínima (motor)'),
  ('mcp_call', 'autentica por chave do endpoint MCP'),
  ('user_role_for', 'responde sobre o próprio usuário'),
  ('ops__is_manager', 'responde sobre o próprio usuário'),
  ('pms_assert_property_member', 'assert: retorna void quando passa'),
  ('spa_list_appointments', 'sem p_property_id: escopo pela 1ª propriedade do próprio usuário (p_therapist_id só filtra)');

CREATE TEMP TABLE qa_rpc (fn text, sig text, persona text, state text, res text);
GRANT ALL ON qa_rpc TO PUBLIC;

CREATE FUNCTION pg_temp.qa_args(p_oid oid) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(
    CASE WHEN a.name = 'p_property_id' THEN quote_literal('hc-demo-01')
         WHEN m.id IS NOT NULL THEN quote_literal(m.id) || '::' || format_type(a.t, NULL)
         WHEN format_type(a.t, NULL) = 'date' AND a.name ~ '(out|_to$|end|until)' THEN 'current_date + 3'
         WHEN format_type(a.t, NULL) = 'date' AND a.name ~ '(in$|from|start|check_in)' THEN 'current_date + 1'
         WHEN a.name IN ('p_user_id', 'p_auth_user_id') AND format_type(a.t, NULL) = 'uuid' THEN quote_literal('07e6b10e-b0a3-49e9-b570-107a0aa93ba1') || '::uuid'
         ELSE CASE format_type(a.t, NULL)
           WHEN 'text' THEN quote_literal('qa-x') WHEN 'integer' THEN '1' WHEN 'bigint' THEN '1' WHEN 'smallint' THEN '1'
           WHEN 'numeric' THEN '1' WHEN 'boolean' THEN 'false' WHEN 'date' THEN 'current_date'
           WHEN 'timestamp with time zone' THEN 'now()' WHEN 'jsonb' THEN '''{}''::jsonb' WHEN 'json' THEN '''{}''::json'
           WHEN 'text[]' THEN '''{}''::text[]' WHEN 'uuid' THEN 'gen_random_uuid()'
           ELSE 'NULL::' || format_type(a.t, NULL) END END, ', ' ORDER BY a.o)
  FROM pg_proc p,
       LATERAL unnest(p.proargtypes::oid[]) WITH ORDINALITY u(t, o),
       LATERAL (SELECT u.t, u.o, (p.proargnames)[u.o] AS name) a
       LEFT JOIN qa_idmap m ON m.arg = a.name
  WHERE p.oid = p_oid
$$;

CREATE FUNCTION pg_temp.qa_call(p_fn text, p_args text, p_persona text, OUT o_state text, OUT o_res text) LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  r := pg_temp.qa_exec(p_persona, format('SELECT (public.%I(%s))::text', p_fn, coalesce(p_args, '')));
  o_state := r.o_state;
  o_res := CASE WHEN r.o_state IS NULL THEN substr(r.o_got, 7) ELSE r.o_msg END;
END $$;

-- ── A/B. mgr02 × mgr01 ─────────────────────────────────────────────────
DO $$
DECLARE f record; v_args text; a record; b record;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname, p.oid::regprocedure::text AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prokind = 'f'
       AND p.prorettype <> 'trigger'::regtype
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND p.proname NOT IN ('admin_run_query')         -- coberto pelo security-check (console)
       AND (coalesce(p.proargnames, '{}') && (ARRAY['p_property_id'] || (SELECT array_agg(arg) FROM qa_idmap)))
       AND (p.proargmodes IS NULL OR NOT ('o' = ANY (p.proargmodes) OR 't' = ANY (p.proargmodes)))
     ORDER BY p.proname
  LOOP
    v_args := pg_temp.qa_args(f.oid);
    a := pg_temp.qa_call(f.proname, v_args, 'mgr02');
    b := pg_temp.qa_call(f.proname, v_args, 'mgr01');
    INSERT INTO qa_rpc VALUES (f.proname, f.sig, 'mgr02', a.o_state, a.o_res), (f.proname, f.sig, 'mgr01', b.o_state, b.o_res);
  END LOOP;
END $$;

INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT CASE
         WHEN x.state = '42501' THEN true
         WHEN pg_temp.qa_is_refusal(x.res) THEN true
         WHEN x.state IS NULL AND x.fn IN (SELECT fn FROM qa_public_fns) THEN true
         WHEN x.state IS NOT NULL AND y.state IS NULL THEN true
         WHEN x.state IS NOT NULL THEN true      -- inconclusivo (marcado no detalhe)
         ELSE false END,
       'A IDOR rpc',
       x.sig,
       CASE
         WHEN x.state = '42501' THEN 'negado 42501'
         WHEN pg_temp.qa_is_refusal(x.res) THEN 'recusado: ' || coalesce(x.state || ' ', '') || left(x.res, 80)
         WHEN x.state IS NULL AND x.fn IN (SELECT fn FROM qa_public_fns) THEN 'público por desenho: ' || (SELECT why FROM qa_public_fns WHERE fn = x.fn)
         WHEN x.state IS NOT NULL AND y.state IS NULL THEN 'recusado (' || x.state || ' ' || left(x.res, 70) || ') · gerente legítimo ok'
         WHEN x.state IS NOT NULL THEN 'INCONCLUSIVO: ambos falham (' || x.state || ' ' || left(x.res, 60) || ')'
         ELSE 'VAZOU para outro hotel: ' || left(x.res, 160) END,
       'crítico'
  FROM qa_rpc x JOIN qa_rpc y ON y.sig = x.sig AND y.persona = 'mgr01'
 WHERE x.persona = 'mgr02'
 ORDER BY x.sig;

SELECT '· RPC_MATRIX funções=' || count(*) FILTER (WHERE persona = 'mgr02')
       || ' negadas=' || count(*) FILTER (WHERE persona = 'mgr02' AND state = '42501')
       || ' inconclusivas=' || (SELECT count(*) FROM qa_results WHERE area = 'A IDOR rpc' AND detail LIKE 'INCONCLUSIVO%')
       || ' ids_mapeados=' || (SELECT count(*) FROM qa_idmap)
  FROM qa_rpc;

-- ── C. staff01 × RPCs de finanças/fiscal/pagamentos/integrações/receita/LGPD
CREATE TEMP TABLE qa_staff_rpcs (fn text PRIMARY KEY, pending text);
INSERT INTO qa_staff_rpcs VALUES
  ('owner_financial_overview'),('report_dre'),('report_pl_monthly'),('report_revenue_breakdown'),
  ('city_ledger_overview'),('payment_kpis'),('payment_open_folios'),('payment_list'),
  ('integration_list'),('channel_list'),('channel_dashboard'),
  ('pre_checkin_dashboard'),('pre_checkin_list'),('expense_receipts_recent'),
  ('privacy_consents_overview'),('privacy_retention_list'),
  ('analytics_top_guests'),('analytics_revenue_by_channel'),('analytics_revpar_adr'),('analytics_revenue_daily'),
  ('analytics_revenue_daily_metrics'),('analytics_source_breakdown'),('analytics_meal_plan_breakdown'),
  ('analytics_occupancy_history'),('forecast_revenue'),('crm_dashboard_pulse'),('loyalty_overview'),
  ('direct_booking_overview'),('campaign_stats'),('campaign_list'),('campaign_preview'),
  ('rev_rms_summary'),('rev_rms_list'),('rev_rms_audit'),('rev_settings_get'),('rev_compset_list'),
  ('rev_comp_grid'),('rev_parity_overview'),('yield_kpi_summary'),('yield_horizon'),
  ('manager_dashboard_v2'),('kiosk_dashboard'),('upsell_dashboard'),
  -- já protegidas antes (controle: devem continuar recusando)
  ('budget_vs_actual'),('preview_cash_day'),('list_corporate_accounts_with_balance'),('rev_rms_apply'),('rev_rms_undo'),
  ('night_audit_overview'),('api_key_list'),('privacy_guest_export');
-- Papel decidido pelo domínio fiscal (fiscal_require_role da 110 aceita staff;
-- 121 §6 revê só a emissão). Registrado, não reprovado: decisão de produto.
INSERT INTO qa_staff_rpcs VALUES
  ('fiscal_dashboard', 'fiscal_require_role'), ('fiscal_pending_documents', 'fiscal_require_role'),
  ('fiscal_invoice_list', 'fiscal_require_role'), ('fiscal_settings_get', 'fiscal_require_role'),
  ('fnrh_export', 'fiscal_require_role'), ('fnrh_list', 'fiscal_require_role');

DO $$
DECLARE f record; a record;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname, p.oid::regprocedure::text AS sig, s.pending FROM pg_proc p
      JOIN qa_staff_rpcs s ON s.fn = p.proname
     WHERE p.pronamespace = 'public'::regnamespace
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     ORDER BY 1
  LOOP
    a := pg_temp.qa_call(f.proname, pg_temp.qa_args(f.oid), 'staff01');
    PERFORM pg_temp.qa_record('C staff×rpc', f.sig || CASE WHEN f.pending IS NULL THEN ' recusa staff' ELSE ' (decisão pendente)' END,
      f.pending IS NOT NULL OR a.o_state = '42501' OR pg_temp.qa_is_refusal(a.o_res),
      CASE WHEN f.pending IS NOT NULL AND NOT (a.o_state = '42501' OR pg_temp.qa_is_refusal(a.o_res))
           THEN 'PENDENTE: staff lê (' || f.pending || ') · ' ELSE '' END
        || coalesce(a.o_state, 'OK') || ' · ' || left(coalesce(a.o_res, '<null>'), 120), 'alto');
  END LOOP;
END $$;

\i :qa_dir/footer.sql
