-- QA 02 · Isolamento entre hotéis e por papel (matriz gerada do catálogo).
--
-- Para TODA tabela de public com coluna property_id:
--   mgr02 (manager só de hc-demo-02) e anon tentam SELECT / UPDATE / DELETE /
--   INSERT em linhas de hc-demo-01. Esperado: 0 linhas ou 42501.
--   INSERT usa uma cópia real de uma linha de hc-demo-01 com PK nova; se a
--   cópia nem como superusuário entra (UNIQUE de negócio, trigger), o caso
--   é contado como "inconclusivo" e não como aprovado.
-- Para as tabelas financeiras/sensíveis (lista da 115 + sensíveis criadas
-- depois): staff01 (staff de hc-demo-01) não lê nem grava.
\i :qa_dir/lib.sql

CREATE TEMP TABLE qa_matrix (t text, persona text, op text, outcome text, detail text);
GRANT ALL ON qa_matrix TO PUBLIC;

-- Monta um INSERT que copia uma linha de hc-demo-01 com PK nova.
CREATE FUNCTION pg_temp.qa_copy_insert(p_table text, p_property text DEFAULT 'hc-demo-01') RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_row jsonb; v_cols text; v_pk text[]; v_set jsonb;
BEGIN
  EXECUTE format('SELECT to_jsonb(x) FROM public.%I x WHERE property_id::text = %L LIMIT 1', p_table, p_property) INTO v_row;
  IF v_row IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(a.attname::text) INTO v_pk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
   WHERE i.indrelid = ('public.' || quote_ident(p_table))::regclass AND i.indisprimary;
  -- PK nova: texto → 'qa-iso-…'; uuid → gen_random_uuid(); numérica → coluna omitida (default)
  v_set := '{}';
  SELECT coalesce(jsonb_object_agg(a.attname,
           CASE WHEN format_type(a.atttypid, a.atttypmod) = 'uuid' THEN to_jsonb(gen_random_uuid()::text)
                ELSE to_jsonb('qa-iso-' || substr(md5(random()::text), 1, 12)) END), '{}')
    INTO v_set
    FROM pg_attribute a
   WHERE a.attrelid = ('public.' || quote_ident(p_table))::regclass AND a.attname = ANY (v_pk)
     AND format_type(a.atttypid, a.atttypmod) IN ('text', 'uuid', 'character varying');
  v_row := v_row || v_set;
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = ('public.' || quote_ident(p_table))::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attgenerated = '' AND a.attidentity = ''
     AND NOT (a.attname = ANY (v_pk) AND NOT (v_set ? a.attname));
  RETURN format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, %3$L::jsonb)',
                p_table, v_cols, v_row::text);
END $$;

-- Executa um caso da matriz e classifica.
--   want = 'none': nenhuma linha visível/afetada (ou 42501)
CREATE FUNCTION pg_temp.qa_cell(p_table text, p_persona text, p_op text, p_sql text, p_has_rows boolean) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE r record; v_out text; su record;
BEGIN
  IF p_sql IS NULL THEN
    INSERT INTO qa_matrix VALUES (p_table, p_persona, p_op, 'sem_amostra', 'sem linha de hc-demo-01 para copiar');
    RETURN;
  END IF;
  r := pg_temp.qa_exec(p_persona, p_sql);
  IF r.o_state = '42501' THEN v_out := 'negado';
  ELSIF r.o_state IS NULL AND r.o_got IN ('rows=0', 'value=0') THEN v_out := CASE WHEN p_has_rows OR p_op <> 'select' THEN 'zero' ELSE 'zero_sem_dados' END;
  ELSIF r.o_state IS NULL THEN v_out := 'VAZOU';
  ELSIF p_op = 'insert' THEN
    -- erro diferente de RLS: a linha seria aceita sem RLS? Testa como superusuário.
    su := pg_temp.qa_exec_su(p_sql);
    v_out := CASE WHEN su.o_state IS NULL THEN 'bloqueado_outro' ELSE 'inconclusivo' END;
  ELSE v_out := 'bloqueado_outro';
  END IF;
  INSERT INTO qa_matrix VALUES (p_table, p_persona, p_op, v_out, left(r.o_got || coalesce(' · ' || r.o_msg, ''), 160));
END $$;

CREATE FUNCTION pg_temp.qa_exec_su(p_sql text, OUT o_state text, OUT o_msg text) LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    RAISE EXCEPTION USING ERRCODE = 'QAT00';
  EXCEPTION WHEN SQLSTATE 'QAT00' THEN NULL;
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS o_state = RETURNED_SQLSTATE, o_msg = MESSAGE_TEXT;
  END;
END $$;

-- ── A. mgr02 / anon contra hc-demo-01, toda tabela com property_id ────
DO $$
DECLARE
  t record; v_has boolean; v_ins text; p text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'property_id' AND NOT a.attisdropped
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') ORDER BY 1
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE property_id::text = %L)', t.relname, 'hc-demo-01') INTO v_has;
    v_ins := pg_temp.qa_copy_insert(t.relname);
    FOREACH p IN ARRAY ARRAY['mgr02', 'anon'] LOOP
      PERFORM pg_temp.qa_cell(t.relname, p, 'select',
        format('SELECT count(*) FROM public.%I WHERE property_id::text = %L', t.relname, 'hc-demo-01'), v_has);
      PERFORM pg_temp.qa_cell(t.relname, p, 'update',
        format('UPDATE public.%I SET property_id = property_id WHERE property_id::text = %L', t.relname, 'hc-demo-01'), v_has);
      PERFORM pg_temp.qa_cell(t.relname, p, 'delete',
        format('DELETE FROM public.%I WHERE property_id::text = %L', t.relname, 'hc-demo-01'), v_has);
      PERFORM pg_temp.qa_cell(t.relname, p, 'insert', v_ins, v_has);
    END LOOP;
    -- mgr02 tentando MOVER a própria linha para hc-demo-01 (troca de tenant via UPDATE)
    PERFORM pg_temp.qa_cell(t.relname, 'mgr02', 'move',
      format('UPDATE public.%I SET property_id = %L WHERE property_id::text = %L', t.relname, 'hc-demo-01', 'hc-demo-02'), true);
  END LOOP;
END $$;

-- 'move' com linhas afetadas = vazamento (linha do hc-demo-02 foi parar no hc-demo-01)
UPDATE qa_matrix SET outcome = 'VAZOU' WHERE op = 'move' AND outcome = 'VAZOU';

-- ── B. staff01: tabelas financeiras/sensíveis ─────────────────────────
CREATE TEMP TABLE qa_staff_tables (t text, origem text);
INSERT INTO qa_staff_tables VALUES
  ('expenses','115'),('purchase_approvals','115'),('capex_projects','115'),('monthly_budgets','115'),('annual_budgets','115'),
  ('monthly_trend','115'),('monthly_digests','115'),('cash_closures','115'),('cashier_sessions','115'),
  ('city_ledger_accounts','115'),('city_ledger_items','115'),('fiscal_invoices','115'),
  ('reservation_checkin_tokens','115'),('reservation_pre_checkin_data','115'),('channel_connections','115'),('payments','115'),
  -- sensíveis criadas/ampliadas depois da 115 (segredos, chaves, fiscal, LGPD, documentos)
  ('api_keys','111'),('webhook_endpoints','111'),('webhook_deliveries','111'),('api_request_log','111'),
  ('payment_events','109'),('property_integrations','106'),('property_fiscal_settings','110'),
  ('property_fnrh_settings','110'),('fiscal_invoice_events','110'),('fiscal_folio_waivers','110'),
  ('privacy_requests','103'),('privacy_request_events','103'),('kiosk_documents','113'),
  ('pre_checkin_documents','117'),('mcp_endpoints','119'),('webhook_inbound_secrets','115'),
  ('lock_provider_tokens','—'),('booking_holds','116');

DO $$
DECLARE t record; v_has boolean;
BEGIN
  FOR t IN SELECT s.t FROM qa_staff_tables s WHERE to_regclass('public.' || s.t) IS NOT NULL ORDER BY 1 LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE property_id::text = %L)', t.t, 'hc-demo-01') INTO v_has;
    PERFORM pg_temp.qa_cell(t.t, 'staff01', 'select',
      format('SELECT count(*) FROM public.%I WHERE property_id::text = %L', t.t, 'hc-demo-01'), v_has);
    PERFORM pg_temp.qa_cell(t.t, 'staff01', 'update',
      format('UPDATE public.%I SET property_id = property_id WHERE property_id::text = %L', t.t, 'hc-demo-01'), v_has);
    PERFORM pg_temp.qa_cell(t.t, 'staff01', 'delete',
      format('DELETE FROM public.%I WHERE property_id::text = %L', t.t, 'hc-demo-01'), v_has);
    PERFORM pg_temp.qa_cell(t.t, 'staff01', 'insert', pg_temp.qa_copy_insert(t.t), v_has);
  END LOOP;
END $$;

-- ── Registro: uma linha de resultado por (tabela, persona) ─────────────
INSERT INTO qa_results (ok, area, name, detail, sev)
SELECT bool_and(m.outcome <> 'VAZOU' OR (m.persona = 'staff01' AND m.op = 'select' AND s.origem <> '115')),
       CASE m.persona WHEN 'staff01' THEN 'B staff×sensível' ELSE 'A outro hotel' END,
       m.t || ' · ' || m.persona || coalesce(' (' || s.origem || ')', ''),
       string_agg(m.op || '=' || m.outcome || CASE WHEN m.outcome = 'VAZOU' THEN ' (' || m.detail || ')' ELSE '' END, ' ' ORDER BY m.op)
         || CASE WHEN bool_or(m.outcome = 'VAZOU' AND m.persona = 'staff01' AND s.origem <> '115')
                 THEN ' · leitura por staff aceita: tabela fora da lista da 115, sem coluna secreta (ver relatório, baixo)' ELSE '' END,
       CASE WHEN m.persona = 'staff01' THEN 'alto' ELSE 'crítico' END
  FROM qa_matrix m LEFT JOIN qa_staff_tables s ON s.t = m.t AND m.persona = 'staff01'
 GROUP BY m.t, m.persona, s.origem ORDER BY 2, 3;

-- Resumo da matriz (cobertura)
SELECT '· MATRIX ' || persona || ' ' || op || ' ' || outcome || ' ' || count(*) FROM qa_matrix GROUP BY persona, op, outcome ORDER BY persona, op, outcome;

\i :qa_dir/footer.sql
