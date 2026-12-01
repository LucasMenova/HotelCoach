-- Migration 125: Reforma tributária (IBS/CBS) na NFS-e Nacional e na NFC-e,
-- exportação contábil por competência e sincronização com o Omie.
--
-- Frente C do plano docs/plans/comparativo-totvs-2026-12.md (P0 #2, parte de
-- código; P1 #7). Nada aqui é homologado: o padrão continua sendo o emissor
-- simulado/homologação (property_integrations.mode = 'sandbox') e o Omie em
-- dry-run (accounting_settings.omie_dry_run = true).
--
-- Fontes (acesso em 01/12/2026):
--   • NFS-e Nacional — documentação técnica e NTs da reforma (NT 004 v2.0,
--     NT 007, NT 009): https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc
--   • Grupo IBSCBS da DPS (CST, cClassTrib, cIndOp, finNFSe) — campos da API
--     Focus NFe para NFS-e Nacional: https://campos.focusnfe.com.br/nfse_nacional/EmissaoDPSXml.html
--   • Alíquotas-teste 2026 (CBS 0,9% · IBS 0,1%, sem recolhimento para quem
--     cumpre as obrigações acessórias): LC 214/2025 (arts. 343–346),
--     https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp214compilado.htm ;
--     guia Focus NFe https://focusnfe.com.br/guides/reforma-tributaria/
--   • Redução de 40% — hotelaria (art. 281, cClassTrib 200048, CST 200) e
--     bares/restaurantes (art. 275, cClassTrib 200047, CST 200). Tabela
--     cClassTrib consultada em https://buscadorncm.com.br/cclasstrib/200048 e
--     /200047 (fonte secundária: CONFERIR na tabela oficial antes de produção).
--   • Exemplo da Receita (base de 2026 sem o ISS): material do curso CFC/RFB,
--     https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/programas-e-atividades/reforma-tributaria-do-consumo/curso/material-de-apoio/
--
-- O que NÃO foi confirmado em fonte pública (ver relatório):
--   • tabela oficial de cIndOp para hospedagem (campo fica configurável, sem default);
--   • se a redução de 40% se aplica às alíquotas-teste de 2026 (aplicada aqui,
--     configurável via ibscbs_reduction_pct);
--   • obrigatoriedade do grupo IBSCBS para o Simples em 2026 (padrão: não
--     destaca, calcula só como informação).
--
-- Seções:
--   A. Reforma: colunas em property_fiscal_settings e fiscal_invoices,
--      cálculo IBS/CBS (espelhado em src/lib/integrations/fiscal/reforma.ts),
--      snapshot por nota (trigger), RPCs de configuração, prévia e resumo.
--   B. Contabilidade: plano de contas, mapeamentos, configurações, fatos por
--      competência (os lançamentos em partidas dobradas são montados em
--      src/lib/accounting/journal.ts), histórico de exportações.
--   C. Omie: vínculos externos (idempotência), fila com retentativa, RPCs de
--      enfileiramento/status (owner/manager) e de processamento (service_role).
--   D. Grants.  E. Seed do hotel demo.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- A. REFORMA TRIBUTÁRIA — NFS-e Nacional + IBS/CBS
-- ═════════════════════════════════════════════════════════════════════

ALTER TABLE property_fiscal_settings
  ADD COLUMN IF NOT EXISTS nfse_standard              text NOT NULL DEFAULT 'municipal',
  ADD COLUMN IF NOT EXISTS nfse_nacional_since        date,
  ADD COLUMN IF NOT EXISTS codigo_tributacao_nacional text DEFAULT '090101',
  ADD COLUMN IF NOT EXISTS ibscbs_enabled             boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ibscbs_send                boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ibscbs_simples_destacar    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ibscbs_cst                 text NOT NULL DEFAULT '200',
  ADD COLUMN IF NOT EXISTS ibscbs_cclasstrib          text NOT NULL DEFAULT '200048',
  ADD COLUMN IF NOT EXISTS ibscbs_reduction_pct       numeric(5,2) NOT NULL DEFAULT 40,
  ADD COLUMN IF NOT EXISTS ibscbs_ind_op              text,
  ADD COLUMN IF NOT EXISTS ibscbs_cbs_rate            numeric(6,4) NOT NULL DEFAULT 0.9,
  ADD COLUMN IF NOT EXISTS ibscbs_ibs_uf_rate         numeric(6,4) NOT NULL DEFAULT 0.1,
  ADD COLUMN IF NOT EXISTS ibscbs_ibs_mun_rate        numeric(6,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ibscbs_deduct_iss          boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ibscbs_deduct_pis_cofins   boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS nfce_ibscbs_cst            text NOT NULL DEFAULT '200',
  ADD COLUMN IF NOT EXISTS nfce_ibscbs_cclasstrib     text NOT NULL DEFAULT '200047',
  ADD COLUMN IF NOT EXISTS nfce_ibscbs_reduction_pct  numeric(5,2) NOT NULL DEFAULT 40;

ALTER TABLE property_fiscal_settings DROP CONSTRAINT IF EXISTS property_fiscal_settings_reforma_check;
ALTER TABLE property_fiscal_settings ADD CONSTRAINT property_fiscal_settings_reforma_check CHECK (
  nfse_standard IN ('municipal', 'nacional')
  AND (codigo_tributacao_nacional IS NULL OR codigo_tributacao_nacional ~ '^\d{6}$')
  AND ibscbs_cst ~ '^\d{3}$' AND nfce_ibscbs_cst ~ '^\d{3}$'
  AND ibscbs_cclasstrib ~ '^\d{6}$' AND nfce_ibscbs_cclasstrib ~ '^\d{6}$'
  AND (ibscbs_ind_op IS NULL OR ibscbs_ind_op ~ '^\d{6}$')
  AND ibscbs_reduction_pct BETWEEN 0 AND 100 AND nfce_ibscbs_reduction_pct BETWEEN 0 AND 100
  AND ibscbs_cbs_rate BETWEEN 0 AND 30 AND ibscbs_ibs_uf_rate BETWEEN 0 AND 30 AND ibscbs_ibs_mun_rate BETWEEN 0 AND 30
);

ALTER TABLE fiscal_invoices
  ADD COLUMN IF NOT EXISTS nfse_standard text,
  ADD COLUMN IF NOT EXISTS ibs_cbs       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS cbs_amount    numeric(12,2),
  ADD COLUMN IF NOT EXISTS ibs_amount    numeric(12,2);

ALTER TABLE fiscal_invoices DROP CONSTRAINT IF EXISTS fiscal_invoices_nfse_standard_check;
ALTER TABLE fiscal_invoices ADD CONSTRAINT fiscal_invoices_nfse_standard_check
  CHECK (nfse_standard IS NULL OR nfse_standard IN ('municipal', 'nacional'));

-- Fase da transição por ano (LC 214/2025): 2026 teste (sem recolhimento),
-- 2027–2028 CBS plena + IBS 0,1%, 2029–2032 escalonamento, 2033 pleno.
CREATE OR REPLACE FUNCTION fiscal_ibscbs_phase(p_year integer) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_year IS NULL OR p_year <= 2025 THEN 'pre'
    WHEN p_year = 2026 THEN 'teste'
    WHEN p_year <= 2028 THEN 'cbs_plena'
    WHEN p_year <= 2032 THEN 'escalonamento'
    ELSE 'pleno' END
$$;

-- Cálculo puro. MESMA regra de src/lib/integrations/fiscal/reforma.ts
-- (calcIbsCbs) — mudou aqui, mude lá e nos testes (tests/unit/fiscal-reforma.test.ts).
--   base            = max(valor − deduções, 0)            (2 casas)
--   alíquota efetiva = alíquota × (1 − redução/100)       (4 casas)
--   valor           = base × efetiva / 100                (2 casas, por tributo)
CREATE OR REPLACE FUNCTION fiscal_ibscbs_calc(
  p_amount        numeric,
  p_deductions    numeric,
  p_cbs_rate      numeric,
  p_ibs_uf_rate   numeric,
  p_ibs_mun_rate  numeric,
  p_reduction_pct numeric,
  p_cst           text,
  p_cclasstrib    text,
  p_destacar      boolean,
  p_year          integer
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_base  numeric := greatest(round(coalesce(p_amount, 0) - coalesce(p_deductions, 0), 2), 0);
  v_f     numeric := 1 - coalesce(p_reduction_pct, 0) / 100;
  e_cbs   numeric := round(coalesce(p_cbs_rate, 0) * v_f, 4);
  e_uf    numeric := round(coalesce(p_ibs_uf_rate, 0) * v_f, 4);
  e_mun   numeric := round(coalesce(p_ibs_mun_rate, 0) * v_f, 4);
  v_cbs   numeric;
  v_uf    numeric;
  v_mun   numeric;
  v_phase text := fiscal_ibscbs_phase(p_year);
BEGIN
  v_cbs := round(v_base * e_cbs / 100, 2);
  v_uf  := round(v_base * e_uf / 100, 2);
  v_mun := round(v_base * e_mun / 100, 2);
  RETURN jsonb_build_object(
    'base', v_base,
    'deductions', round(coalesce(p_deductions, 0), 2),
    'cst', p_cst,
    'cclasstrib', p_cclasstrib,
    'reduction_pct', coalesce(p_reduction_pct, 0),
    'cbs', jsonb_build_object('rate', coalesce(p_cbs_rate, 0), 'effective_rate', e_cbs, 'amount', v_cbs),
    'ibs_uf', jsonb_build_object('rate', coalesce(p_ibs_uf_rate, 0), 'effective_rate', e_uf, 'amount', v_uf),
    'ibs_mun', jsonb_build_object('rate', coalesce(p_ibs_mun_rate, 0), 'effective_rate', e_mun, 'amount', v_mun),
    'ibs_amount', v_uf + v_mun,
    'total', v_cbs + v_uf + v_mun,
    'destacar', coalesce(p_destacar, false),
    'year', p_year,
    'phase', v_phase,
    'collect', v_phase NOT IN ('pre', 'teste')
  );
END;
$$;

-- Cálculo com a configuração do hotel. NULL se não configurado/desligado.
CREATE OR REPLACE FUNCTION fiscal_ibscbs_for(
  p_property_id text,
  p_doc_type    text,
  p_amount      numeric,
  p_iss         numeric DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s         property_fiscal_settings%ROWTYPE;
  v_simples boolean;
  v_ded     numeric := 0;
  v_dest    boolean;
  v_year    integer := extract(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'))::integer;
  v_out     jsonb;
BEGIN
  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = p_property_id;
  IF NOT FOUND OR NOT s.ibscbs_enabled THEN RETURN NULL; END IF;
  v_simples := s.tax_regime IN ('simples_nacional', 'mei');
  IF p_doc_type = 'nfse' AND s.ibscbs_deduct_iss THEN v_ded := v_ded + coalesce(p_iss, 0); END IF;
  IF s.ibscbs_deduct_pis_cofins AND NOT v_simples THEN
    v_ded := v_ded + round(coalesce(p_amount, 0) * (s.pis_rate + s.cofins_rate) / 100, 2);
  END IF;
  v_dest := NOT v_simples OR s.ibscbs_simples_destacar;

  IF p_doc_type = 'nfce' THEN
    v_out := fiscal_ibscbs_calc(p_amount, v_ded, s.ibscbs_cbs_rate, s.ibscbs_ibs_uf_rate, s.ibscbs_ibs_mun_rate,
                                s.nfce_ibscbs_reduction_pct, s.nfce_ibscbs_cst, s.nfce_ibscbs_cclasstrib, v_dest, v_year);
  ELSE
    v_out := fiscal_ibscbs_calc(p_amount, v_ded, s.ibscbs_cbs_rate, s.ibscbs_ibs_uf_rate, s.ibscbs_ibs_mun_rate,
                                s.ibscbs_reduction_pct, s.ibscbs_cst, s.ibscbs_cclasstrib, v_dest, v_year);
  END IF;
  RETURN v_out || jsonb_build_object(
    'doc_type', p_doc_type,
    'regime', s.tax_regime,
    'informative', NOT v_dest,
    'send', s.ibscbs_send AND v_dest,
    'ind_op', s.ibscbs_ind_op,
    'nfse_standard', s.nfse_standard
  );
END;
$$;

-- Texto de destaque na discriminação (mesmo formato de ibsCbsDescription no TS).
CREATE OR REPLACE FUNCTION fiscal_ibscbs_text(v jsonb) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT 'IBS/CBS ' || coalesce(v->>'year', '')
      || CASE v->>'phase' WHEN 'teste' THEN ' (fase de teste, sem recolhimento)' ELSE '' END
      || ': CBS ' || fiscal_pct((v->'cbs'->>'effective_rate')::numeric) || '% ' || fiscal_brl((v->'cbs'->>'amount')::numeric)
      || ' · IBS ' || fiscal_pct((v->'ibs_uf'->>'effective_rate')::numeric + (v->'ibs_mun'->>'effective_rate')::numeric)
      || '% ' || fiscal_brl((v->>'ibs_amount')::numeric)
      || ' · cClassTrib ' || coalesce(v->>'cclasstrib', '')
$$;

-- Snapshot da reforma em cada nota nova (NFS-e e NFC-e). Notas antigas e
-- notas já autorizadas não são recalculadas.
CREATE OR REPLACE FUNCTION fiscal_invoices_ibscbs_snapshot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
  v_std text;
BEGIN
  IF NEW.ibs_cbs IS NOT NULL AND NEW.ibs_cbs <> '{}'::jsonb THEN RETURN NEW; END IF;
  IF NEW.doc_type = 'nfse' THEN
    SELECT nfse_standard INTO v_std FROM property_fiscal_settings WHERE property_id = NEW.property_id;
    NEW.nfse_standard := coalesce(NEW.nfse_standard, v_std, 'municipal');
    v := fiscal_ibscbs_for(NEW.property_id, 'nfse', coalesce(NEW.service_amount, NEW.total_amount), coalesce(NEW.iss_amount, 0));
  ELSE
    v := fiscal_ibscbs_for(NEW.property_id, 'nfce', NEW.total_amount, 0);
  END IF;
  IF v IS NULL THEN RETURN NEW; END IF;
  NEW.ibs_cbs := v;
  NEW.cbs_amount := (v->'cbs'->>'amount')::numeric;
  NEW.ibs_amount := (v->>'ibs_amount')::numeric;
  IF NEW.doc_type = 'nfse' AND (v->>'destacar')::boolean AND NEW.description IS NOT NULL THEN
    NEW.description := NEW.description || ' | ' || fiscal_ibscbs_text(v);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fiscal_invoices_ibscbs ON fiscal_invoices;
CREATE TRIGGER fiscal_invoices_ibscbs
  BEFORE INSERT ON fiscal_invoices
  FOR EACH ROW EXECUTE FUNCTION fiscal_invoices_ibscbs_snapshot();

-- Configuração da reforma / NFS-e Nacional (owner/manager).
CREATE OR REPLACE FUNCTION fiscal_reforma_save(p_property_id text, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'nfse_standard', 'nfse_nacional_since', 'codigo_tributacao_nacional', 'nbs_code', 'municipal_tax_code',
    'ibscbs_enabled', 'ibscbs_send', 'ibscbs_simples_destacar', 'ibscbs_cst', 'ibscbs_cclasstrib',
    'ibscbs_reduction_pct', 'ibscbs_ind_op', 'ibscbs_cbs_rate', 'ibscbs_ibs_uf_rate', 'ibscbs_ibs_mun_rate',
    'ibscbs_deduct_iss', 'ibscbs_deduct_pis_cofins', 'nfce_ibscbs_cst', 'nfce_ibscbs_cclasstrib',
    'nfce_ibscbs_reduction_pct'
  ];
  v_clean jsonb;
  v_cur   jsonb;
  r       property_fiscal_settings%ROWTYPE;
  v_nbs   text;
BEGIN
  PERFORM fiscal_require_role(p_property_id, ARRAY['owner', 'manager']);

  SELECT coalesce(jsonb_object_agg(key, CASE WHEN jsonb_typeof(value) = 'string' AND trim(value #>> '{}') = '' THEN 'null'::jsonb ELSE value END), '{}'::jsonb)
    INTO v_clean
    FROM jsonb_each(coalesce(p_settings, '{}'::jsonb))
   WHERE key = ANY (v_allowed);

  INSERT INTO property_fiscal_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
  SELECT to_jsonb(s) INTO v_cur FROM property_fiscal_settings s WHERE s.property_id = p_property_id;
  BEGIN
    r := jsonb_populate_record(NULL::property_fiscal_settings, v_cur || v_clean);
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Algum valor está em formato inválido.');
  END;

  r.codigo_tributacao_nacional := nullif(regexp_replace(coalesce(r.codigo_tributacao_nacional, ''), '\D', '', 'g'), '');
  v_nbs := nullif(regexp_replace(coalesce(r.nbs_code, ''), '\D', '', 'g'), '');
  r.ibscbs_ind_op := nullif(regexp_replace(coalesce(r.ibscbs_ind_op, ''), '\D', '', 'g'), '');

  IF coalesce(r.nfse_standard, '') NOT IN ('municipal', 'nacional') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_standard', 'message', 'Padrão da NFS-e: municipal ou nacional.');
  END IF;
  IF r.codigo_tributacao_nacional IS NOT NULL AND r.codigo_tributacao_nacional !~ '^\d{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_ctribnac', 'message', 'Código de tributação nacional tem 6 dígitos (ex.: 09.01.01).');
  END IF;
  IF v_nbs IS NOT NULL AND v_nbs !~ '^\d{9}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_nbs', 'message', 'NBS tem 9 dígitos (ex.: 1.0301.11.00).');
  END IF;
  IF coalesce(r.ibscbs_cst, '') !~ '^\d{3}$' OR coalesce(r.nfce_ibscbs_cst, '') !~ '^\d{3}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_cst', 'message', 'CST do IBS/CBS tem 3 dígitos.');
  END IF;
  IF coalesce(r.ibscbs_cclasstrib, '') !~ '^\d{6}$' OR coalesce(r.nfce_ibscbs_cclasstrib, '') !~ '^\d{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_cclasstrib', 'message', 'cClassTrib tem 6 dígitos.');
  END IF;
  IF r.ibscbs_ind_op IS NOT NULL AND r.ibscbs_ind_op !~ '^\d{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_ind_op', 'message', 'Indicador de operação (cIndOp) tem 6 dígitos.');
  END IF;

  BEGIN
    UPDATE property_fiscal_settings SET
      nfse_standard              = r.nfse_standard,
      nfse_nacional_since        = r.nfse_nacional_since,
      codigo_tributacao_nacional = r.codigo_tributacao_nacional,
      nbs_code                   = v_nbs,
      municipal_tax_code         = r.municipal_tax_code,
      ibscbs_enabled             = coalesce(r.ibscbs_enabled, true),
      ibscbs_send                = coalesce(r.ibscbs_send, true),
      ibscbs_simples_destacar    = coalesce(r.ibscbs_simples_destacar, false),
      ibscbs_cst                 = r.ibscbs_cst,
      ibscbs_cclasstrib          = r.ibscbs_cclasstrib,
      ibscbs_reduction_pct       = coalesce(r.ibscbs_reduction_pct, 0),
      ibscbs_ind_op              = r.ibscbs_ind_op,
      ibscbs_cbs_rate            = coalesce(r.ibscbs_cbs_rate, 0.9),
      ibscbs_ibs_uf_rate         = coalesce(r.ibscbs_ibs_uf_rate, 0.1),
      ibscbs_ibs_mun_rate        = coalesce(r.ibscbs_ibs_mun_rate, 0),
      ibscbs_deduct_iss          = coalesce(r.ibscbs_deduct_iss, true),
      ibscbs_deduct_pis_cofins   = coalesce(r.ibscbs_deduct_pis_cofins, false),
      nfce_ibscbs_cst            = r.nfce_ibscbs_cst,
      nfce_ibscbs_cclasstrib     = r.nfce_ibscbs_cclasstrib,
      nfce_ibscbs_reduction_pct  = coalesce(r.nfce_ibscbs_reduction_pct, 0),
      updated_by                 = pms_current_profile_id(),
      updated_at                 = now()
    WHERE property_id = p_property_id;
  EXCEPTION WHEN check_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Algum valor está fora do permitido.');
  END;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('fiscal.reforma_settings_updated', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'property', p_property_id, jsonb_build_object('keys', (SELECT jsonb_agg(k) FROM jsonb_object_keys(v_clean) k)));

  RETURN fiscal_reforma_preview(p_property_id, 1000);
END;
$$;

-- Prévia do cálculo (NFS-e de hospedagem e NFC-e de A&B) + checklist do
-- padrão nacional. Qualquer membro com acesso fiscal.
CREATE OR REPLACE FUNCTION fiscal_reforma_preview(p_property_id text, p_amount numeric DEFAULT 1000) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s       property_fiscal_settings%ROWTYPE;
  v_amt   numeric := greatest(coalesce(p_amount, 1000), 0);
  v_iss   numeric;
  v_check jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);
  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = p_property_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'configured', false);
  END IF;
  v_iss := round(v_amt * s.iss_rate / 100, 2);

  v_check := jsonb_build_array(
    jsonb_build_object('key', 'cnpj', 'ok', coalesce(length(s.cnpj), 0) = 14, 'label', 'CNPJ do prestador'),
    jsonb_build_object('key', 'municipio_ibge', 'ok', s.municipio_ibge ~ '^\d{7}$', 'label', 'Município (IBGE) do prestador e da prestação'),
    jsonb_build_object('key', 'codigo_tributacao_nacional', 'ok', s.codigo_tributacao_nacional ~ '^\d{6}$', 'label', 'Código de tributação nacional (cTribNac)'),
    jsonb_build_object('key', 'nbs_code', 'ok', coalesce(s.nbs_code, '') ~ '^\d{9}$', 'label', 'Código NBS do serviço'),
    jsonb_build_object('key', 'cclasstrib', 'ok', s.ibscbs_cclasstrib ~ '^\d{6}$', 'label', 'CST e cClassTrib do IBS/CBS'),
    jsonb_build_object('key', 'ind_op', 'ok', s.ibscbs_ind_op IS NOT NULL OR NOT s.ibscbs_send, 'label', 'Indicador de operação (cIndOp)'),
    jsonb_build_object('key', 'inscricao_municipal', 'ok', s.inscricao_municipal IS NOT NULL, 'label', 'Inscrição municipal', 'optional', true)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'configured', true,
    'amount', v_amt,
    'nfse_standard', s.nfse_standard,
    'tax_regime', s.tax_regime,
    'nfse', jsonb_build_object('iss', jsonb_build_object('rate', s.iss_rate, 'amount', v_iss),
                               'ibs_cbs', fiscal_ibscbs_for(p_property_id, 'nfse', v_amt, v_iss)),
    'nfce', jsonb_build_object('ibs_cbs', fiscal_ibscbs_for(p_property_id, 'nfce', v_amt, 0)),
    'checklist', v_check,
    'ready_nacional', NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_check) c
       WHERE NOT (c->>'ok')::boolean AND NOT coalesce((c->>'optional')::boolean, false))
  );
END;
$$;

-- Totais de IBS/CBS das notas da competência.
CREATE OR REPLACE FUNCTION fiscal_reforma_summary(p_property_id text, p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := date_trunc('month', coalesce(p_month, (now() AT TIME ZONE 'America/Sao_Paulo')::date))::date;
  v_to   date := (date_trunc('month', coalesce(p_month, (now() AT TIME ZONE 'America/Sao_Paulo')::date)) + interval '1 month - 1 day')::date;
  v_rows jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'doc_type'), '[]'::jsonb) INTO v_rows FROM (
    SELECT jsonb_build_object(
             'doc_type', doc_type,
             'count', count(*),
             'base', coalesce(sum((ibs_cbs->>'base')::numeric), 0),
             'cbs', coalesce(sum(cbs_amount), 0),
             'ibs', coalesce(sum(ibs_amount), 0),
             'highlighted', count(*) FILTER (WHERE (ibs_cbs->>'destacar')::boolean),
             'nacional', count(*) FILTER (WHERE nfse_standard = 'nacional')) AS x
      FROM fiscal_invoices
     WHERE property_id = p_property_id AND status = 'issued' AND ibs_cbs <> '{}'::jsonb
       AND (coalesce(issued_at, created_at) AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_from AND v_to
     GROUP BY doc_type) t;
  RETURN jsonb_build_object('ok', true, 'month', to_char(v_from, 'YYYY-MM'), 'rows', v_rows);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- B. CONTABILIDADE — plano de contas, mapeamentos, exportação
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION accounting_require_manager(p_property_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN 'service'; END IF;
  RETURN fiscal_require_role(p_property_id, ARRAY['owner', 'manager']);
END;
$$;

CREATE TABLE IF NOT EXISTS accounting_accounts (
  id            text PRIMARY KEY DEFAULT 'acc_' || replace(gen_random_uuid()::text, '-', ''),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code          text NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 40),
  name          text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  kind          text NOT NULL CHECK (kind IN ('asset', 'liability', 'equity', 'revenue', 'deduction', 'expense')),
  external_code text CHECK (external_code IS NULL OR length(external_code) <= 40),
  active        boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, code)
);

CREATE TABLE IF NOT EXISTS accounting_mappings (
  id                 text PRIMARY KEY DEFAULT 'acm_' || replace(gen_random_uuid()::text, '-', ''),
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  source_type        text NOT NULL CHECK (source_type IN ('revenue', 'tax', 'payment_method', 'expense_category', 'control', 'fiscal', 'fee')),
  source_key         text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 80),
  account_code       text NOT NULL,
  omie_category_code text CHECK (omie_category_code IS NULL OR length(omie_category_code) <= 20),
  cost_center        text CHECK (cost_center IS NULL OR length(cost_center) <= 20),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, source_type, source_key)
);

CREATE TABLE IF NOT EXISTS accounting_settings (
  property_id            text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  default_history_code   text NOT NULL DEFAULT '1' CHECK (length(default_history_code) <= 10),
  include_tax_provisions boolean NOT NULL DEFAULT true,
  -- Omie
  omie_dry_run           boolean NOT NULL DEFAULT true,
  omie_auto_sync         boolean NOT NULL DEFAULT false,
  omie_bank_account_id   text CHECK (omie_bank_account_id IS NULL OR omie_bank_account_id ~ '^\d{1,15}$'),
  omie_sync_from         date,
  omie_default_category  text CHECK (omie_default_category IS NULL OR length(omie_default_category) <= 20),
  omie_consumer_name     text NOT NULL DEFAULT 'Consumidor final (hóspedes sem CPF)',
  omie_last_run_at       timestamptz,
  omie_last_run_summary  jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by             text,
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accounting_exports (
  id            text PRIMARY KEY DEFAULT 'axp_' || replace(gen_random_uuid()::text, '-', ''),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  competence    date NOT NULL,
  format        text NOT NULL CHECK (format IN ('csv', 'alterdata', 'dominio', 'zip', 'xml_index')),
  entries_count integer NOT NULL DEFAULT 0,
  total_amount  numeric(14,2) NOT NULL DEFAULT 0,
  invoices_count integer NOT NULL DEFAULT 0,
  issues_count  integer NOT NULL DEFAULT 0,
  summary       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_accounting_exports_property ON accounting_exports(property_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_accounts', 'accounting_mappings', 'accounting_settings', 'accounting_exports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON %I TO authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format($p$CREATE POLICY %I ON %I FOR SELECT TO authenticated
                     USING (property_id IN (SELECT property_id FROM user_property_ids())
                            AND user_role_for(property_id) IN ('owner', 'manager'))$p$, t || '_select', t);
  END LOOP;
END $$;

COMMENT ON TABLE accounting_accounts IS
  '{"domain":"finance","label":"Plano de contas","icon":"BookOpen","description":"Contas contábeis do hotel usadas na exportação para o escritório (código, nome, natureza e código reduzido)."}';
COMMENT ON TABLE accounting_mappings IS
  '{"domain":"finance","label":"Mapeamento contábil","icon":"GitMerge","description":"De-para de receitas, impostos, meios de pagamento e categorias de despesa para contas contábeis e categorias do Omie."}';
COMMENT ON TABLE accounting_settings IS
  '{"domain":"finance","label":"Configuração contábil","icon":"Settings2","description":"Histórico padrão, provisões de impostos e parâmetros da sincronização com o Omie (dry-run, conta corrente)."}';
COMMENT ON TABLE accounting_exports IS
  '{"domain":"finance","label":"Exportações contábeis","icon":"Download","description":"Histórico das exportações por competência (CSV, Alterdata, Domínio, pacote ZIP com XML das notas)."}';

-- Plano de contas e de-para padrão (hotel boutique, contabilidade terceirizada).
-- Códigos de classificação + código reduzido (external_code) — o escritório
-- ajusta para o plano dele na tela.
CREATE OR REPLACE FUNCTION accounting_seed_defaults(p_property_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO accounting_accounts (property_id, code, name, kind, external_code, sort_order)
  SELECT p_property_id, a.code, a.name, a.kind, a.ext, a.ord
    FROM (VALUES
      ('1.1.1.01', 'Caixa geral', 'asset', '5', 10),
      ('1.1.1.02', 'Bancos conta movimento', 'asset', '10', 20),
      ('1.1.2.01', 'Clientes - hóspedes a receber', 'asset', '20', 30),
      ('1.1.2.02', 'Clientes - empresas e agências (faturado)', 'asset', '21', 40),
      ('1.1.2.03', 'Cartões de crédito a receber', 'asset', '22', 50),
      ('1.1.2.04', 'Cartões de débito a receber', 'asset', '23', 60),
      ('1.1.2.05', 'OTAs a receber', 'asset', '24', 70),
      ('1.1.2.06', 'Vouchers e cortesias a receber', 'asset', '25', 80),
      ('1.1.9.99', 'Valores a classificar', 'asset', '99', 90),
      ('2.1.1.01', 'Fornecedores a pagar', 'liability', '40', 100),
      ('2.1.2.01', 'ISS a recolher', 'liability', '50', 110),
      ('2.1.2.02', 'Simples Nacional a recolher', 'liability', '51', 120),
      ('2.1.2.03', 'PIS a recolher', 'liability', '52', 130),
      ('2.1.2.04', 'COFINS a recolher', 'liability', '53', 140),
      ('2.1.2.05', 'Taxa de turismo a recolher', 'liability', '54', 150),
      ('2.1.3.01', 'Gorjetas a repassar (Lei 13.419/2017)', 'liability', '60', 160),
      ('3.1.1.01', 'Receita de hospedagem', 'revenue', '100', 200),
      ('3.1.1.02', 'Receita de alimentos e bebidas', 'revenue', '101', 210),
      ('3.1.1.03', 'Receita de frigobar', 'revenue', '102', 220),
      ('3.1.1.04', 'Receita de lavanderia', 'revenue', '103', 230),
      ('3.1.1.05', 'Receita de serviços e extras', 'revenue', '104', 240),
      ('3.1.2.01', '(-) Descontos concedidos', 'deduction', '110', 300),
      ('3.1.2.02', '(-) ISS sobre serviços', 'deduction', '111', 310),
      ('3.1.2.03', '(-) Simples Nacional', 'deduction', '112', 320),
      ('3.1.2.04', '(-) PIS', 'deduction', '113', 330),
      ('3.1.2.05', '(-) COFINS', 'deduction', '114', 340),
      ('3.1.2.06', '(-) Devoluções e estornos', 'deduction', '115', 350),
      ('4.1.1.01', 'Insumos de alimentos e bebidas', 'expense', '200', 400),
      ('4.1.1.02', 'Manutenção e reparos', 'expense', '201', 410),
      ('4.1.1.03', 'Limpeza e enxoval', 'expense', '202', 420),
      ('4.1.1.04', 'Amenities', 'expense', '203', 430),
      ('4.1.1.05', 'Transporte', 'expense', '204', 440),
      ('4.1.1.06', 'Energia, água e internet', 'expense', '205', 450),
      ('4.1.1.07', 'Marketing e comissões', 'expense', '206', 460),
      ('4.1.1.99', 'Outras despesas operacionais', 'expense', '209', 490),
      ('4.1.2.01', 'Tarifas bancárias e de adquirência', 'expense', '210', 500)
    ) AS a(code, name, kind, ext, ord)
  ON CONFLICT (property_id, code) DO NOTHING;

  INSERT INTO accounting_mappings (property_id, source_type, source_key, account_code, omie_category_code)
  SELECT p_property_id, m.t, m.k, m.c, m.omie
    FROM (VALUES
      ('revenue', 'room', '3.1.1.01', '1.01.01'),
      ('revenue', 'food_beverage', '3.1.1.02', '1.01.02'),
      ('revenue', 'minibar', '3.1.1.03', '1.01.02'),
      ('revenue', 'laundry', '3.1.1.04', '1.01.01'),
      ('revenue', 'service', '3.1.1.05', '1.01.01'),
      ('revenue', 'extra', '3.1.1.05', '1.01.01'),
      ('revenue', 'adjustment', '3.1.1.05', NULL),
      ('revenue', 'discount', '3.1.2.01', NULL),
      ('revenue', 'fb_pos', '3.1.1.02', '1.01.02'),
      ('revenue', 'city_ledger_manual', '3.1.1.05', '1.01.01'),
      ('revenue', '*', '1.1.9.99', NULL),
      ('tax', 'service_fee', '2.1.3.01', NULL),
      ('tax', 'tourism_tax', '2.1.2.05', NULL),
      ('tax', 'iss', '2.1.2.01', NULL),
      ('tax', '*', '1.1.9.99', NULL),
      ('payment_method', 'cash', '1.1.1.01', NULL),
      ('payment_method', 'pix', '1.1.1.02', NULL),
      ('payment_method', 'bank_transfer', '1.1.1.02', NULL),
      ('payment_method', 'boleto', '1.1.1.02', NULL),
      ('payment_method', 'card', '1.1.2.03', NULL),
      ('payment_method', 'card_credit', '1.1.2.03', NULL),
      ('payment_method', 'card_debit', '1.1.2.04', NULL),
      ('payment_method', 'voucher', '1.1.2.06', NULL),
      ('payment_method', 'ota_prepaid', '1.1.2.05', NULL),
      ('payment_method', 'other', '1.1.9.99', NULL),
      ('payment_method', '*', '1.1.9.99', NULL),
      ('control', 'receivable_guests', '1.1.2.01', NULL),
      ('control', 'receivable_companies', '1.1.2.02', NULL),
      ('control', 'payable_suppliers', '2.1.1.01', NULL),
      ('control', 'refunds', '3.1.2.06', NULL),
      ('fiscal', 'iss_expense', '3.1.2.02', NULL),
      ('fiscal', 'iss_payable', '2.1.2.01', NULL),
      ('fiscal', 'simples_expense', '3.1.2.03', NULL),
      ('fiscal', 'simples_payable', '2.1.2.02', NULL),
      ('fiscal', 'pis_expense', '3.1.2.04', NULL),
      ('fiscal', 'pis_payable', '2.1.2.03', NULL),
      ('fiscal', 'cofins_expense', '3.1.2.05', NULL),
      ('fiscal', 'cofins_payable', '2.1.2.04', NULL),
      ('fee', 'acquirer_fees', '4.1.2.01', NULL),
      ('expense_category', 'alimentação', '4.1.1.01', '2.01.01'),
      ('expense_category', 'alimentos', '4.1.1.01', '2.01.01'),
      ('expense_category', 'bebidas', '4.1.1.01', '2.01.01'),
      ('expense_category', 'manutenção', '4.1.1.02', '2.01.02'),
      ('expense_category', 'limpeza', '4.1.1.03', '2.01.03'),
      ('expense_category', 'enxoval', '4.1.1.03', '2.01.03'),
      ('expense_category', 'amenities', '4.1.1.04', '2.01.03'),
      ('expense_category', 'transporte', '4.1.1.05', '2.01.04'),
      ('expense_category', 'utilidades', '4.1.1.06', '2.01.05'),
      ('expense_category', 'marketing', '4.1.1.07', '2.01.06'),
      ('expense_category', '*', '4.1.1.99', '2.01.99')
    ) AS m(t, k, c, omie)
  ON CONFLICT (property_id, source_type, source_key) DO NOTHING;

  INSERT INTO accounting_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION accounting_chart_get(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_expense_keys jsonb;
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM accounting_accounts WHERE property_id = p_property_id)
     OR NOT EXISTS (SELECT 1 FROM accounting_settings WHERE property_id = p_property_id) THEN
    PERFORM accounting_seed_defaults(p_property_id);
  END IF;

  SELECT coalesce(jsonb_agg(DISTINCT k ORDER BY k), '[]'::jsonb) INTO v_expense_keys FROM (
    SELECT lower(trim(category)) AS k FROM expenses WHERE property_id = p_property_id AND coalesce(trim(category), '') <> ''
    UNION SELECT source_key FROM accounting_mappings WHERE property_id = p_property_id AND source_type = 'expense_category'
  ) t WHERE k <> '*';

  RETURN jsonb_build_object(
    'ok', true,
    'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'id', id, 'code', code, 'name', name, 'kind', kind, 'external_code', external_code,
                   'active', active) ORDER BY sort_order, code), '[]'::jsonb)
                   FROM accounting_accounts WHERE property_id = p_property_id),
    'mappings', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'source_type', source_type, 'source_key', source_key, 'account_code', account_code,
                   'omie_category_code', omie_category_code, 'cost_center', cost_center) ORDER BY source_type, source_key), '[]'::jsonb)
                   FROM accounting_mappings WHERE property_id = p_property_id),
    'settings', (SELECT to_jsonb(s) - 'updated_by' FROM accounting_settings s WHERE s.property_id = p_property_id),
    'source_keys', jsonb_build_object(
      'revenue', '["room","food_beverage","minibar","laundry","service","extra","adjustment","discount","fb_pos","city_ledger_manual","*"]'::jsonb,
      'tax', '["service_fee","tourism_tax","iss","*"]'::jsonb,
      'payment_method', '["cash","pix","bank_transfer","boleto","card","card_credit","card_debit","voucher","ota_prepaid","other","*"]'::jsonb,
      'control', '["receivable_guests","receivable_companies","payable_suppliers","refunds"]'::jsonb,
      'fiscal', '["iss_expense","iss_payable","simples_expense","simples_payable","pis_expense","pis_payable","cofins_expense","cofins_payable"]'::jsonb,
      'fee', '["acquirer_fees"]'::jsonb,
      'expense_category', v_expense_keys || '["*"]'::jsonb
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION accounting_chart_save(p_property_id text, p_accounts jsonb DEFAULT '[]'::jsonb, p_mappings jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  a jsonb;
  m jsonb;
  v_code text;
  v_n_acc integer := 0;
  v_n_map integer := 0;
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  IF jsonb_typeof(coalesce(p_accounts, '[]'::jsonb)) <> 'array' OR jsonb_typeof(coalesce(p_mappings, '[]'::jsonb)) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payload', 'message', 'Formato inválido.');
  END IF;
  IF jsonb_array_length(coalesce(p_accounts, '[]'::jsonb)) > 500 OR jsonb_array_length(coalesce(p_mappings, '[]'::jsonb)) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many', 'message', 'Limite de 500 linhas por envio.');
  END IF;

  -- Valida tudo antes de gravar (a função retorna erro sem abortar a transação).
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_accounts, '[]'::jsonb)) LOOP
    v_code := trim(coalesce(a->>'code', ''));
    IF v_code = '' OR length(v_code) > 40 OR coalesce(trim(a->>'name'), '') = '' OR length(a->>'name') > 120 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_account', 'message', 'Conta precisa de código (até 40) e nome (até 120).', 'code', v_code);
    END IF;
    IF coalesce(a->>'kind', '') NOT IN ('asset', 'liability', 'equity', 'revenue', 'deduction', 'expense') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind', 'message', 'Natureza da conta inválida.', 'code', v_code);
    END IF;
    IF length(coalesce(a->>'external_code', '')) > 40 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_account', 'message', 'Código reduzido até 40 caracteres.', 'code', v_code);
    END IF;
  END LOOP;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_mappings, '[]'::jsonb)) LOOP
    IF coalesce(m->>'source_type', '') NOT IN ('revenue', 'tax', 'payment_method', 'expense_category', 'control', 'fiscal', 'fee')
       OR coalesce(trim(m->>'source_key'), '') = '' OR length(m->>'source_key') > 80
       OR length(coalesce(m->>'omie_category_code', '')) > 20 OR length(coalesce(m->>'cost_center', '')) > 20 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_mapping', 'message', 'Mapeamento inválido.');
    END IF;
    IF nullif(trim(coalesce(m->>'account_code', '')), '') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM accounting_accounts WHERE property_id = p_property_id AND code = trim(m->>'account_code'))
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_accounts, '[]'::jsonb)) x WHERE trim(x->>'code') = trim(m->>'account_code')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'unknown_account', 'message', 'Conta ' || trim(m->>'account_code') || ' não existe no plano.');
    END IF;
  END LOOP;

  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_accounts, '[]'::jsonb)) LOOP
    v_code := trim(coalesce(a->>'code', ''));
    IF v_code = '' OR length(v_code) > 40 OR coalesce(trim(a->>'name'), '') = '' OR length(a->>'name') > 120 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_account', 'message', 'Conta precisa de código (até 40) e nome (até 120).', 'code', v_code);
    END IF;
    IF coalesce(a->>'kind', '') NOT IN ('asset', 'liability', 'equity', 'revenue', 'deduction', 'expense') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind', 'message', 'Natureza da conta inválida.', 'code', v_code);
    END IF;
    INSERT INTO accounting_accounts (property_id, code, name, kind, external_code, active, sort_order)
    VALUES (p_property_id, v_code, trim(a->>'name'), a->>'kind', nullif(trim(coalesce(a->>'external_code', '')), ''),
            coalesce((a->>'active')::boolean, true), coalesce((a->>'sort_order')::integer, 900))
    ON CONFLICT (property_id, code) DO UPDATE SET
      name = EXCLUDED.name, kind = EXCLUDED.kind, external_code = EXCLUDED.external_code,
      active = EXCLUDED.active, updated_at = now();
    v_n_acc := v_n_acc + 1;
  END LOOP;

  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_mappings, '[]'::jsonb)) LOOP
    IF coalesce(m->>'source_type', '') NOT IN ('revenue', 'tax', 'payment_method', 'expense_category', 'control', 'fiscal', 'fee')
       OR coalesce(trim(m->>'source_key'), '') = '' OR length(m->>'source_key') > 80 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_mapping', 'message', 'Mapeamento inválido.');
    END IF;
    IF nullif(trim(coalesce(m->>'account_code', '')), '') IS NULL THEN
      DELETE FROM accounting_mappings
       WHERE property_id = p_property_id AND source_type = m->>'source_type' AND source_key = lower(trim(m->>'source_key'));
      CONTINUE;
    END IF;
    INSERT INTO accounting_mappings (property_id, source_type, source_key, account_code, omie_category_code, cost_center)
    VALUES (p_property_id, m->>'source_type', lower(trim(m->>'source_key')), trim(m->>'account_code'),
            nullif(trim(coalesce(m->>'omie_category_code', '')), ''), nullif(trim(coalesce(m->>'cost_center', '')), ''))
    ON CONFLICT (property_id, source_type, source_key) DO UPDATE SET
      account_code = EXCLUDED.account_code, omie_category_code = EXCLUDED.omie_category_code,
      cost_center = EXCLUDED.cost_center, updated_at = now();
    v_n_map := v_n_map + 1;
  END LOOP;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('accounting.chart_updated', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'property', p_property_id, jsonb_build_object('accounts', v_n_acc, 'mappings', v_n_map));

  RETURN accounting_chart_get(p_property_id);
EXCEPTION WHEN check_violation OR invalid_text_representation THEN
  RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Algum valor está fora do permitido.');
END;
$$;

CREATE OR REPLACE FUNCTION accounting_settings_save(p_property_id text, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_allowed text[] := ARRAY['default_history_code', 'include_tax_provisions', 'omie_dry_run', 'omie_auto_sync',
                            'omie_bank_account_id', 'omie_sync_from', 'omie_default_category', 'omie_consumer_name'];
  v_clean jsonb;
  v_cur   jsonb;
  r       accounting_settings%ROWTYPE;
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  SELECT coalesce(jsonb_object_agg(key, CASE WHEN jsonb_typeof(value) = 'string' AND trim(value #>> '{}') = '' THEN 'null'::jsonb ELSE value END), '{}'::jsonb)
    INTO v_clean FROM jsonb_each(coalesce(p_settings, '{}'::jsonb)) WHERE key = ANY (v_allowed);

  INSERT INTO accounting_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
  SELECT to_jsonb(s) INTO v_cur FROM accounting_settings s WHERE s.property_id = p_property_id;
  BEGIN
    r := jsonb_populate_record(NULL::accounting_settings, v_cur || v_clean);
    UPDATE accounting_settings SET
      default_history_code   = coalesce(r.default_history_code, '1'),
      include_tax_provisions = coalesce(r.include_tax_provisions, true),
      omie_dry_run           = coalesce(r.omie_dry_run, true),
      omie_auto_sync         = coalesce(r.omie_auto_sync, false),
      omie_bank_account_id   = nullif(regexp_replace(coalesce(r.omie_bank_account_id, ''), '\D', '', 'g'), ''),
      omie_sync_from         = r.omie_sync_from,
      omie_default_category  = r.omie_default_category,
      omie_consumer_name     = coalesce(nullif(trim(r.omie_consumer_name), ''), 'Consumidor final (hóspedes sem CPF)'),
      updated_by             = pms_current_profile_id(),
      updated_at             = now()
    WHERE property_id = p_property_id;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Algum valor está fora do permitido.');
  END;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('accounting.settings_updated', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'property', p_property_id, jsonb_build_object('keys', (SELECT jsonb_agg(k) FROM jsonb_object_keys(v_clean) k)));

  RETURN jsonb_build_object('ok', true, 'settings', (SELECT to_jsonb(s) - 'updated_by' FROM accounting_settings s WHERE s.property_id = p_property_id));
END;
$$;

-- Fatos da competência. Os lançamentos (partidas dobradas) saem de
-- buildJournal (src/lib/accounting/journal.ts) a partir deste retorno.
-- Datas no fuso America/Sao_Paulo.
CREATE OR REPLACE FUNCTION accounting_export_facts(p_property_id text, p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := date_trunc('month', coalesce(p_month, (now() AT TIME ZONE 'America/Sao_Paulo')::date))::date;
  v_to   date := (date_trunc('month', coalesce(p_month, (now() AT TIME ZONE 'America/Sao_Paulo')::date)) + interval '1 month - 1 day')::date;
  s      property_fiscal_settings%ROWTYPE;
  v_has_s boolean;
  tz     text := 'America/Sao_Paulo';
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM accounting_accounts WHERE property_id = p_property_id)
     OR NOT EXISTS (SELECT 1 FROM accounting_settings WHERE property_id = p_property_id) THEN
    PERFORM accounting_seed_defaults(p_property_id);
  END IF;
  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = p_property_id;
  v_has_s := FOUND;

  RETURN jsonb_build_object(
    'ok', true,
    'competence', to_char(v_from, 'YYYY-MM'),
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'property', (SELECT jsonb_build_object('id', p.id, 'name', p.name, 'cnpj', coalesce(s.cnpj, h.cnpj),
                                           'legal_name', coalesce(s.legal_name, h.legal_name))
                   FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = p_property_id LIMIT 1),
    'tax', jsonb_build_object(
      'configured', v_has_s,
      'regime', coalesce(s.tax_regime, 'simples_nacional'),
      'iss_mode', coalesce(s.iss_mode, 'included'),
      'simples_rate', coalesce(s.simples_effective_rate, 0),
      'pis_rate', coalesce(s.pis_rate, 0.65),
      'cofins_rate', coalesce(s.cofins_rate, 3)),
    'settings', (SELECT to_jsonb(x) - 'updated_by' - 'omie_last_run_summary' FROM accounting_settings x WHERE x.property_id = p_property_id),
    'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'kind', kind,
                   'external_code', external_code, 'active', active) ORDER BY sort_order, code), '[]'::jsonb)
                   FROM accounting_accounts WHERE property_id = p_property_id),
    'mappings', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_type', source_type, 'source_key', source_key,
                   'account_code', account_code, 'cost_center', cost_center)), '[]'::jsonb)
                   FROM accounting_mappings WHERE property_id = p_property_id),
    -- Receitas e taxas lançadas nos folios (estornos entram como linhas negativas).
    'folio_revenue', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'date', x->>'kind'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('date', (fi.posted_at AT TIME ZONE tz)::date, 'kind', fi.kind,
                                  'tax_kind', CASE WHEN fi.kind = 'tax' THEN coalesce(fi.tax_kind, 'other') END,
                                  'amount', sum(fi.amount), 'count', count(*)) AS x
          FROM folio_items fi
         WHERE fi.property_id = p_property_id AND fi.kind NOT IN ('payment', 'refund')
           AND (fi.posted_at AT TIME ZONE tz)::date BETWEEN v_from AND v_to
         GROUP BY (fi.posted_at AT TIME ZONE tz)::date, fi.kind, CASE WHEN fi.kind = 'tax' THEN coalesce(fi.tax_kind, 'other') END
        HAVING sum(fi.amount) <> 0) t),
    -- Pagamentos no folio (positivos). city_ledger=true → faturado para empresa.
    'folio_receipts', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'date'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('date', (fi.posted_at AT TIME ZONE tz)::date, 'method', coalesce(fi.payment_method, 'other'),
                                  'city_ledger', fi.metadata ? 'city_ledger_item_id',
                                  'amount', -sum(fi.amount), 'count', count(*)) AS x
          FROM folio_items fi
         WHERE fi.property_id = p_property_id AND fi.kind = 'payment'
           AND (fi.posted_at AT TIME ZONE tz)::date BETWEEN v_from AND v_to
         GROUP BY (fi.posted_at AT TIME ZONE tz)::date, coalesce(fi.payment_method, 'other'), fi.metadata ? 'city_ledger_item_id'
        HAVING sum(fi.amount) <> 0) t),
    'folio_refunds', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'date'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('date', (fi.posted_at AT TIME ZONE tz)::date, 'method', coalesce(fi.payment_method, 'other'),
                                  'amount', sum(fi.amount), 'count', count(*)) AS x
          FROM folio_items fi
         WHERE fi.property_id = p_property_id AND fi.kind = 'refund'
           AND (fi.posted_at AT TIME ZONE tz)::date BETWEEN v_from AND v_to
         GROUP BY (fi.posted_at AT TIME ZONE tz)::date, coalesce(fi.payment_method, 'other')
        HAVING sum(fi.amount) <> 0) t),
    -- Vendas de A&B pagas no balcão (não lançadas em folio).
    'pos_sales', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'date'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('date', d, 'method', method, 'amount', sum(amount), 'count', count(*)) AS x FROM (
          SELECT (p.paid_at AT TIME ZONE tz)::date AS d, p.method, p.amount
            FROM fb_order_payments p JOIN fb_orders o ON o.id = p.order_id
           WHERE p.property_id = p_property_id AND o.status = 'closed' AND p.method <> 'charge_to_room' AND p.folio_item_id IS NULL
             AND (p.paid_at AT TIME ZONE tz)::date BETWEEN v_from AND v_to
          UNION ALL
          SELECT (o.closed_at AT TIME ZONE tz)::date, o.payment_method, o.total
            FROM fb_orders o
           WHERE o.property_id = p_property_id AND o.status = 'closed' AND o.payment_method IS NOT NULL
             AND o.payment_method <> 'charge_to_room'
             AND NOT EXISTS (SELECT 1 FROM fb_order_payments p WHERE p.order_id = o.id)
             AND (o.closed_at AT TIME ZONE tz)::date BETWEEN v_from AND v_to
        ) u GROUP BY d, method HAVING sum(amount) <> 0) t),
    -- City ledger: cobranças manuais, recebimentos e ajustes (a transferência
    -- de folio já aparece como pagamento city_ledger no folio).
    'city_ledger', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', i.id, 'date', (i.posted_at AT TIME ZONE tz)::date, 'source_kind', i.source_kind, 'amount', i.amount,
          'account_name', a.name, 'document', a.document_number, 'description', i.description) ORDER BY i.posted_at), '[]'::jsonb)
        FROM city_ledger_items i JOIN city_ledger_accounts a ON a.id = i.account_id
       WHERE i.property_id = p_property_id AND i.source_kind <> 'folio_transfer'
         AND (i.posted_at AT TIME ZONE tz)::date BETWEEN v_from AND v_to),
    -- Tarifas do PSP/adquirente nos pagamentos online.
    'fees', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'date'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('date', (coalesce(p.paid_at, p.created_at) AT TIME ZONE tz)::date, 'method', p.method,
                                  'amount', sum(p.fee_amount), 'count', count(*)) AS x
          FROM payments p
         WHERE p.property_id = p_property_id AND coalesce(p.fee_amount, 0) > 0
           AND p.status IN ('paid', 'partially_refunded', 'refunded')
           AND (coalesce(p.paid_at, p.created_at) AT TIME ZONE tz)::date BETWEEN v_from AND v_to
         GROUP BY (coalesce(p.paid_at, p.created_at) AT TIME ZONE tz)::date, p.method) t),
    'expenses', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'date', (e.date AT TIME ZONE tz)::date, 'category', lower(trim(e.category)), 'amount', e.amount,
          'supplier', e.supplier_name, 'description', e.description) ORDER BY e.date), '[]'::jsonb)
        FROM expenses e
       WHERE e.property_id = p_property_id AND coalesce(e.status, '') NOT IN ('rejected', 'cancelled', 'voided')
         AND (e.date AT TIME ZONE tz)::date BETWEEN v_from AND v_to),
    'invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', n.id, 'doc_type', n.doc_type, 'status', n.status, 'nf_number', n.nf_number, 'nf_series', n.nf_series,
          'issued_at', coalesce(n.issued_at, n.created_at), 'total', n.total_amount,
          'service_amount', coalesce(n.service_amount, n.total_amount), 'iss_amount', coalesce(n.iss_amount, 0),
          'iss_retained', n.iss_retained, 'cbs_amount', coalesce(n.cbs_amount, 0), 'ibs_amount', coalesce(n.ibs_amount, 0),
          'customer_name', n.customer_name, 'customer_doc', n.customer_doc_number, 'access_key', n.access_key,
          'verification_code', n.verification_code, 'simulated', n.simulated, 'nfse_standard', n.nfse_standard,
          'cancelled_at', n.cancelled_at) ORDER BY coalesce(n.issued_at, n.created_at)), '[]'::jsonb)
        FROM fiscal_invoices n
       WHERE n.property_id = p_property_id AND n.status IN ('issued', 'cancelled')
         AND (coalesce(n.issued_at, n.created_at) AT TIME ZONE tz)::date BETWEEN v_from AND v_to)
  );
END;
$$;

CREATE OR REPLACE FUNCTION accounting_export_log(p_property_id text, p_month date, p_format text, p_summary jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
  v_s  jsonb := coalesce(p_summary, '{}'::jsonb);
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  IF p_format NOT IN ('csv', 'alterdata', 'dominio', 'zip', 'xml_index') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_format');
  END IF;
  INSERT INTO accounting_exports (property_id, competence, format, entries_count, total_amount, invoices_count, issues_count, summary, created_by)
  VALUES (p_property_id, date_trunc('month', coalesce(p_month, current_date))::date, p_format,
          coalesce((v_s->>'entries')::integer, 0), coalesce((v_s->>'total')::numeric, 0),
          coalesce((v_s->>'invoices')::integer, 0), coalesce((v_s->>'issues')::integer, 0),
          v_s, coalesce(pms_current_profile_id(), auth.uid()::text))
  RETURNING id INTO v_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('accounting.export_generated', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'accounting_export', v_id, jsonb_build_object('format', p_format, 'competence', to_char(coalesce(p_month, current_date), 'YYYY-MM'),
                                                         'entries', coalesce((v_s->>'entries')::integer, 0)));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN invalid_text_representation THEN
  RETURN jsonb_build_object('ok', false, 'error', 'invalid_summary');
END;
$$;

CREATE OR REPLACE FUNCTION accounting_export_history(p_property_id text, p_limit integer DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', e.id, 'competence', to_char(e.competence, 'YYYY-MM'), 'format', e.format, 'entries_count', e.entries_count,
            'total_amount', e.total_amount, 'invoices_count', e.invoices_count, 'issues_count', e.issues_count,
            'created_at', e.created_at, 'created_by_name', pr.name) ORDER BY e.created_at DESC), '[]'::jsonb)
            FROM (SELECT * FROM accounting_exports WHERE property_id = p_property_id
                   ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 24), 1), 100)) e
            LEFT JOIN profiles pr ON pr.id = e.created_by);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- C. OMIE — vínculos externos, fila e retentativa
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS accounting_external_links (
  id               text PRIMARY KEY DEFAULT 'axl_' || replace(gen_random_uuid()::text, '-', ''),
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  provider         text NOT NULL CHECK (provider IN ('omie')),
  entity_type      text NOT NULL CHECK (entity_type IN ('customer', 'receivable', 'receipt', 'category')),
  local_id         text NOT NULL,
  external_id      text,
  integration_code text,
  payload_hash     text,
  status           text NOT NULL DEFAULT 'synced' CHECK (status IN ('synced', 'error')),
  last_error       text,
  metadata         jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at   timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, provider, entity_type, local_id)
);

CREATE TABLE IF NOT EXISTS accounting_sync_queue (
  id              text PRIMARY KEY DEFAULT 'asq_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  provider        text NOT NULL CHECK (provider IN ('omie')),
  entity_type     text NOT NULL CHECK (entity_type IN ('customer', 'receivable', 'receipt')),
  local_id        text NOT NULL,
  depends_on_type text CHECK (depends_on_type IS NULL OR depends_on_type IN ('customer', 'receivable')),
  depends_on_id   text,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_hash    text NOT NULL,
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'processing', 'done', 'error', 'dead', 'skipped')),
  attempts        integer NOT NULL DEFAULT 0,
  max_attempts    integer NOT NULL DEFAULT 6,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at       timestamptz,
  last_error      text,
  response        jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounting_sync_queue_open
  ON accounting_sync_queue(property_id, provider, entity_type, local_id)
  WHERE status IN ('pending', 'processing', 'error');
CREATE INDEX IF NOT EXISTS idx_accounting_sync_queue_due
  ON accounting_sync_queue(property_id, status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_accounting_external_links_property
  ON accounting_external_links(property_id, provider, entity_type);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_external_links', 'accounting_sync_queue'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON %I TO authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format($p$CREATE POLICY %I ON %I FOR SELECT TO authenticated
                     USING (property_id IN (SELECT property_id FROM user_property_ids())
                            AND user_role_for(property_id) IN ('owner', 'manager'))$p$, t || '_select', t);
  END LOOP;
END $$;

COMMENT ON TABLE accounting_external_links IS
  '{"domain":"finance","label":"Vínculos com o ERP","icon":"Link","description":"Id do Omie de cada cliente, conta a receber, recebimento e categoria já sincronizados (idempotência)."}';
COMMENT ON TABLE accounting_sync_queue IS
  '{"domain":"finance","label":"Fila de sincronização contábil","icon":"ListOrdered","description":"Envios pendentes ao Omie com tentativas, próxima tentativa e último erro."}';

-- Enfileira um item. Não reenvia o que já foi sincronizado com o mesmo
-- conteúdo; recebimento sincronizado nunca é reenviado.
CREATE OR REPLACE FUNCTION accounting__enqueue(
  p_property_id text, p_provider text, p_entity text, p_local text,
  p_dep_type text, p_dep_id text, p_payload jsonb
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_hash text := md5(p_payload::text);
  v_link accounting_external_links%ROWTYPE;
  v_open accounting_sync_queue%ROWTYPE;
BEGIN
  SELECT * INTO v_link FROM accounting_external_links
   WHERE property_id = p_property_id AND provider = p_provider AND entity_type = p_entity AND local_id = p_local;
  IF FOUND AND v_link.status = 'synced' AND (v_link.payload_hash = v_hash OR p_entity = 'receipt') THEN
    RETURN 'unchanged';
  END IF;

  SELECT * INTO v_open FROM accounting_sync_queue
   WHERE property_id = p_property_id AND provider = p_provider AND entity_type = p_entity AND local_id = p_local
     AND status IN ('pending', 'processing', 'error')
   LIMIT 1;
  IF FOUND THEN
    IF v_open.payload_hash <> v_hash AND v_open.status <> 'processing' THEN
      UPDATE accounting_sync_queue SET payload = p_payload, payload_hash = v_hash, depends_on_type = p_dep_type,
             depends_on_id = p_dep_id, next_attempt_at = now(), updated_at = now()
       WHERE id = v_open.id;
      RETURN 'updated';
    END IF;
    RETURN 'queued_already';
  END IF;

  IF EXISTS (SELECT 1 FROM accounting_sync_queue
              WHERE property_id = p_property_id AND provider = p_provider AND entity_type = p_entity AND local_id = p_local
                AND status IN ('dead', 'skipped') AND payload_hash = v_hash) THEN
    RETURN 'blocked';
  END IF;

  INSERT INTO accounting_sync_queue (property_id, provider, entity_type, local_id, depends_on_type, depends_on_id, payload, payload_hash)
  VALUES (p_property_id, p_provider, p_entity, p_local, p_dep_type, p_dep_id, p_payload, v_hash);
  RETURN 'queued';
END;
$$;

CREATE OR REPLACE FUNCTION accounting__skip(p_property_id text, p_entity text, p_local text, p_payload jsonb, p_reason text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM accounting_sync_queue WHERE property_id = p_property_id AND provider = 'omie'
               AND entity_type = p_entity AND local_id = p_local) THEN
    RETURN;
  END IF;
  INSERT INTO accounting_sync_queue (property_id, provider, entity_type, local_id, payload, payload_hash, status, last_error)
  VALUES (p_property_id, 'omie', p_entity, p_local, p_payload, md5(p_payload::text), 'skipped', p_reason);
END;
$$;

-- Dados do cliente (sem formato Omie: o adapter monta o payload).
CREATE OR REPLACE FUNCTION accounting__guest_customer(g hotel_guests) RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'kind', 'guest', 'name', g.full_name, 'doc_type', g.document_type,
    'doc', CASE WHEN g.document_type IN ('cpf', 'cnpj') THEN regexp_replace(coalesce(g.document_number, ''), '\D', '', 'g') END,
    'email', g.email, 'phone', g.phone, 'address', g.address_line1, 'city', g.city, 'state', g.state,
    'zip', g.zip_code, 'country', g.country))
$$;

CREATE OR REPLACE FUNCTION omie__enqueue_impl(p_property_id text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  tz       text := 'America/Sao_Paulo';
  f        record;
  g        hotel_guests%ROWTYPE;
  v_pi     record;
  c        record;
  pay      record;
  al       record;
  v_cust   text;
  v_cpay   jsonb;
  v_charges numeric;
  v_cl     numeric;
  v_ref    integer;
  v_amount numeric;
  v_doc    text;
  v_res    text;
  v_paid_before numeric;
  v_counts jsonb := '{}'::jsonb;
  v_settings accounting_settings%ROWTYPE;
BEGIN
  SELECT * INTO v_settings FROM accounting_settings WHERE property_id = p_property_id;

  -- 1. Folios fechados no período → cliente + conta a receber + recebimentos.
  FOR f IN
    SELECT fo.id, fo.primary_guest_id, fo.closed_at, r.primary_guest_id AS res_guest, r.confirmation_code,
           r.check_in_date, r.check_out_date
      FROM folios fo LEFT JOIN reservations r ON r.id = fo.reservation_id
     WHERE fo.property_id = p_property_id AND fo.status IN ('closed', 'settled') AND fo.closed_at IS NOT NULL
       AND (fo.closed_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to
     ORDER BY fo.closed_at
  LOOP
    SELECT coalesce(sum(amount) FILTER (WHERE kind NOT IN ('payment', 'refund')), 0),
           coalesce(-sum(amount) FILTER (WHERE kind = 'payment' AND metadata ? 'city_ledger_item_id'), 0),
           count(*) FILTER (WHERE kind = 'refund')
      INTO v_charges, v_cl, v_ref
      FROM folio_items WHERE folio_id = f.id;
    v_amount := round(v_charges - v_cl, 2);
    IF v_amount <= 0.009 THEN CONTINUE; END IF;

    SELECT nf_number INTO v_doc FROM fiscal_invoices
     WHERE folio_id = f.id AND doc_type = 'nfse' AND status = 'issued' ORDER BY issued_at DESC NULLS LAST LIMIT 1;

    IF v_ref > 0 THEN
      PERFORM accounting__skip(p_property_id, 'receivable', 'folio:' || f.id,
        jsonb_build_object('source', 'folio', 'folio_id', f.id, 'amount', v_amount),
        'Folio com estorno ao hóspede: lance no Omie manualmente.');
      v_counts := jsonb_set(v_counts, '{skipped}', to_jsonb(coalesce((v_counts->>'skipped')::integer, 0) + 1));
      CONTINUE;
    END IF;

    SELECT * INTO g FROM hotel_guests WHERE id = coalesce(f.primary_guest_id, f.res_guest);
    IF FOUND AND g.document_type IN ('cpf', 'cnpj') AND coalesce(g.document_number, '') <> '' AND g.anonymized_at IS NULL THEN
      v_cust := 'guest:' || g.id;
      v_cpay := accounting__guest_customer(g);
    ELSE
      v_cust := 'consumer';
      v_cpay := jsonb_build_object('kind', 'consumer', 'name', coalesce(v_settings.omie_consumer_name, 'Consumidor final (hóspedes sem CPF)'));
    END IF;
    v_res := accounting__enqueue(p_property_id, 'omie', 'customer', v_cust, NULL, NULL, v_cpay);
    v_counts := jsonb_set(v_counts, ARRAY['customer_' || v_res], to_jsonb(coalesce((v_counts->>('customer_' || v_res))::integer, 0) + 1));

    v_res := accounting__enqueue(p_property_id, 'omie', 'receivable', 'folio:' || f.id, 'customer', v_cust,
      jsonb_strip_nulls(jsonb_build_object(
        'source', 'folio', 'folio_id', f.id, 'customer_local_id', v_cust, 'amount', v_amount,
        'issue_date', (f.closed_at AT TIME ZONE tz)::date, 'due_date', (f.closed_at AT TIME ZONE tz)::date,
        'document', coalesce(v_doc, f.confirmation_code, f.id), 'nf_number', v_doc, 'category_key', 'room',
        'description', 'Hospedagem' || coalesce(' ' || f.confirmation_code, '')
                       || coalesce(' · ' || to_char(f.check_in_date, 'DD/MM/YYYY') || ' a ' || to_char(f.check_out_date, 'DD/MM/YYYY'), ''))));
    v_counts := jsonb_set(v_counts, ARRAY['receivable_' || v_res], to_jsonb(coalesce((v_counts->>('receivable_' || v_res))::integer, 0) + 1));

    FOR v_pi IN
      SELECT id, -amount AS amount, payment_method, posted_at FROM folio_items
       WHERE folio_id = f.id AND kind = 'payment' AND amount < 0 AND NOT (metadata ? 'city_ledger_item_id')
       ORDER BY posted_at, id
    LOOP
      v_res := accounting__enqueue(p_property_id, 'omie', 'receipt', 'fi:' || v_pi.id, 'receivable', 'folio:' || f.id,
        jsonb_build_object('source', 'folio_payment', 'receivable_local_id', 'folio:' || f.id, 'amount', v_pi.amount,
                           'date', (v_pi.posted_at AT TIME ZONE tz)::date, 'method', coalesce(v_pi.payment_method, 'other')));
      v_counts := jsonb_set(v_counts, ARRAY['receipt_' || v_res], to_jsonb(coalesce((v_counts->>('receipt_' || v_res))::integer, 0) + 1));
    END LOOP;
  END LOOP;

  -- 2. City ledger: cobranças do período → cliente empresa + conta a receber.
  FOR c IN
    SELECT i.*, a.name AS acc_name, a.legal_name, a.document_type AS acc_doc_type, a.document_number AS acc_doc,
           a.email AS acc_email, a.phone AS acc_phone, a.address AS acc_address, a.city AS acc_city,
           a.state AS acc_state, a.zip_code AS acc_zip, a.document_country
      FROM city_ledger_items i JOIN city_ledger_accounts a ON a.id = i.account_id
     WHERE i.property_id = p_property_id AND i.amount > 0
       AND (i.posted_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to
     ORDER BY i.posted_at
  LOOP
    v_res := accounting__enqueue(p_property_id, 'omie', 'customer', 'cl:' || c.account_id, NULL, NULL,
      jsonb_strip_nulls(jsonb_build_object('kind', 'company', 'name', coalesce(c.legal_name, c.acc_name), 'trade_name', c.acc_name,
        'doc_type', lower(c.acc_doc_type), 'doc', regexp_replace(coalesce(c.acc_doc, ''), '\D', '', 'g'),
        'email', c.acc_email, 'phone', c.acc_phone, 'address', c.acc_address, 'city', c.acc_city, 'state', c.acc_state,
        'zip', c.acc_zip, 'country', c.document_country)));
    v_counts := jsonb_set(v_counts, ARRAY['customer_' || v_res], to_jsonb(coalesce((v_counts->>('customer_' || v_res))::integer, 0) + 1));
    v_res := accounting__enqueue(p_property_id, 'omie', 'receivable', 'cli:' || c.id, 'customer', 'cl:' || c.account_id,
      jsonb_strip_nulls(jsonb_build_object('source', 'city_ledger', 'item_id', c.id, 'customer_local_id', 'cl:' || c.account_id,
        'amount', c.amount, 'issue_date', (c.posted_at AT TIME ZONE tz)::date,
        'due_date', coalesce(c.due_date, (c.posted_at AT TIME ZONE tz)::date), 'document', 'CL-' || right(c.id, 10),
        'category_key', CASE WHEN c.source_kind = 'folio_transfer' THEN 'room' ELSE 'city_ledger_manual' END,
        'description', c.description)));
    v_counts := jsonb_set(v_counts, ARRAY['receivable_' || v_res], to_jsonb(coalesce((v_counts->>('receivable_' || v_res))::integer, 0) + 1));
  END LOOP;

  -- 3. City ledger: recebimentos do período, alocados por FIFO (mesma ordem de
  --    city_ledger__settle_fifo: vencimento, lançamento).
  FOR pay IN
    SELECT i.id, i.account_id, -i.amount AS amount, i.posted_at
      FROM city_ledger_items i
     WHERE i.property_id = p_property_id AND i.amount < 0 AND i.source_kind = 'payment'
       AND (i.posted_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to
     ORDER BY i.posted_at, i.id
  LOOP
    SELECT coalesce(-sum(amount), 0) INTO v_paid_before FROM city_ledger_items
     WHERE account_id = pay.account_id AND amount < 0 AND source_kind = 'payment'
       AND (posted_at, id) < (pay.posted_at, pay.id);
    FOR al IN
      WITH ch AS (
        SELECT ci.id, ci.amount, ci.posted_at, ci.due_date, ci.description, ci.source_kind,
               sum(ci.amount) OVER (ORDER BY ci.due_date NULLS LAST, ci.posted_at, ci.id) AS cum
          FROM city_ledger_items ci WHERE ci.account_id = pay.account_id AND ci.amount > 0)
      SELECT ch.*, least(ch.cum, v_paid_before + pay.amount) - greatest(ch.cum - ch.amount, v_paid_before) AS alloc
        FROM ch
       WHERE least(ch.cum, v_paid_before + pay.amount) - greatest(ch.cum - ch.amount, v_paid_before) > 0.009
    LOOP
      -- Garante a conta a receber de origem (pode ser de outro mês).
      PERFORM accounting__enqueue(p_property_id, 'omie', 'receivable', 'cli:' || al.id, 'customer', 'cl:' || pay.account_id,
        jsonb_strip_nulls(jsonb_build_object('source', 'city_ledger', 'item_id', al.id, 'customer_local_id', 'cl:' || pay.account_id,
          'amount', al.amount, 'issue_date', (al.posted_at AT TIME ZONE tz)::date,
          'due_date', coalesce(al.due_date, (al.posted_at AT TIME ZONE tz)::date), 'document', 'CL-' || right(al.id, 10),
          'category_key', CASE WHEN al.source_kind = 'folio_transfer' THEN 'room' ELSE 'city_ledger_manual' END,
          'description', al.description)));
      v_res := accounting__enqueue(p_property_id, 'omie', 'receipt', 'clp:' || pay.id || ':' || al.id, 'receivable', 'cli:' || al.id,
        jsonb_build_object('source', 'city_ledger_payment', 'receivable_local_id', 'cli:' || al.id, 'amount', round(al.alloc, 2),
                           'date', (pay.posted_at AT TIME ZONE tz)::date, 'method', 'bank_transfer'));
      v_counts := jsonb_set(v_counts, ARRAY['receipt_' || v_res], to_jsonb(coalesce((v_counts->>('receipt_' || v_res))::integer, 0) + 1));
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'from', p_from, 'to', p_to, 'counts', v_counts,
    'pending', (SELECT count(*) FROM accounting_sync_queue WHERE property_id = p_property_id AND status IN ('pending', 'error')));
END;
$$;

CREATE OR REPLACE FUNCTION omie_sync_enqueue(p_property_id text, p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date;
  v_to   date := coalesce(p_to, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_out  jsonb;
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM accounting_settings WHERE property_id = p_property_id) THEN
    PERFORM accounting_seed_defaults(p_property_id);
  END IF;
  SELECT coalesce(p_from, omie_sync_from, v_to - 30) INTO v_from FROM accounting_settings WHERE property_id = p_property_id;
  IF v_from > v_to OR v_to - v_from > 370 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range', 'message', 'Período de até 12 meses.');
  END IF;
  v_out := omie__enqueue_impl(p_property_id, v_from, v_to);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('accounting.omie_enqueued', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text, 'system'),
          'property', p_property_id, v_out - 'ok');
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION omie_sync_status(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  RETURN jsonb_build_object(
    'ok', true,
    'integration', (SELECT jsonb_build_object('provider', i.provider, 'mode', i.mode, 'status', i.status,
                      'has_credentials', coalesce(i.secrets ->> 'app_key', '') <> '' AND coalesce(i.secrets ->> 'app_secret', '') <> '',
                      'last_error', i.last_error, 'last_check_at', i.last_check_at)
                      FROM property_integrations i WHERE i.property_id = p_property_id AND i.kind = 'accounting'),
    'settings', (SELECT to_jsonb(s) - 'updated_by' FROM accounting_settings s WHERE s.property_id = p_property_id),
    'queue', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (
                SELECT status, count(*) AS n FROM accounting_sync_queue
                 WHERE property_id = p_property_id AND provider = 'omie' GROUP BY status) t),
    'queue_by_entity', (SELECT coalesce(jsonb_agg(jsonb_build_object('entity_type', entity_type, 'status', status, 'count', n)), '[]'::jsonb) FROM (
                SELECT entity_type, status, count(*) AS n FROM accounting_sync_queue
                 WHERE property_id = p_property_id AND provider = 'omie' GROUP BY 1, 2) t),
    'links', (SELECT coalesce(jsonb_object_agg(entity_type, n), '{}'::jsonb) FROM (
                SELECT entity_type, count(*) AS n FROM accounting_external_links
                 WHERE property_id = p_property_id AND provider = 'omie' AND status = 'synced' GROUP BY entity_type) t),
    'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', local_id, 'description', metadata->>'descricao',
                      'kind', metadata->>'tipo') ORDER BY local_id), '[]'::jsonb)
                     FROM accounting_external_links
                    WHERE property_id = p_property_id AND provider = 'omie' AND entity_type = 'category'),
    'recent', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'entity_type', q.entity_type, 'local_id', q.local_id,
                      'status', q.status, 'attempts', q.attempts, 'last_error', q.last_error, 'amount', q.payload->>'amount',
                      'label', coalesce(q.payload->>'description', q.payload->>'name', q.payload->>'document'),
                      'next_attempt_at', q.next_attempt_at, 'updated_at', q.updated_at) ORDER BY q.updated_at DESC), '[]'::jsonb)
                 FROM (SELECT * FROM accounting_sync_queue WHERE property_id = p_property_id AND provider = 'omie'
                        ORDER BY (status IN ('error', 'dead')) DESC, updated_at DESC LIMIT 30) q)
  );
END;
$$;

CREATE OR REPLACE FUNCTION omie_sync_retry(p_property_id text, p_ids text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_n integer;
BEGIN
  PERFORM accounting_require_manager(p_property_id);
  UPDATE accounting_sync_queue
     SET status = 'pending', attempts = CASE WHEN status = 'dead' THEN 0 ELSE attempts END,
         next_attempt_at = now(), locked_at = NULL, updated_at = now()
   WHERE property_id = p_property_id AND provider = 'omie' AND status IN ('error', 'dead')
     AND (p_ids IS NULL OR id = ANY (p_ids))
     AND NOT EXISTS (SELECT 1 FROM accounting_sync_queue o
                      WHERE o.property_id = accounting_sync_queue.property_id AND o.provider = accounting_sync_queue.provider
                        AND o.entity_type = accounting_sync_queue.entity_type AND o.local_id = accounting_sync_queue.local_id
                        AND o.id <> accounting_sync_queue.id AND o.status IN ('pending', 'processing', 'error'));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('accounting.omie_retry', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'property', p_property_id, jsonb_build_object('count', v_n));
  RETURN jsonb_build_object('ok', true, 'requeued', v_n);
END;
$$;

-- ── Processamento (somente service_role, chamado pelo servidor Next) ──

CREATE OR REPLACE FUNCTION accounting_sync_claim(p_property_id text, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_items jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND session_user::text NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  -- Itens travados há mais de 10 min (processo morreu) voltam para a fila.
  UPDATE accounting_sync_queue SET status = 'pending', locked_at = NULL, updated_at = now()
   WHERE property_id = p_property_id AND status = 'processing' AND locked_at < now() - interval '10 minutes';

  WITH picked AS (
    SELECT id FROM accounting_sync_queue
     WHERE property_id = p_property_id AND provider = 'omie' AND status IN ('pending', 'error')
       AND next_attempt_at <= now()
     ORDER BY CASE entity_type WHEN 'customer' THEN 1 WHEN 'receivable' THEN 2 ELSE 3 END, created_at
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
     FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE accounting_sync_queue q SET status = 'processing', locked_at = now(), updated_at = now()
      FROM picked WHERE q.id = picked.id
    RETURNING q.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'entity_type', u.entity_type, 'local_id', u.local_id, 'payload', u.payload,
           'attempts', u.attempts, 'depends_on_type', u.depends_on_type, 'depends_on_id', u.depends_on_id,
           'existing_external_id', l.external_id, 'existing_integration_code', l.integration_code,
           'dep_external_id', d.external_id, 'dep_integration_code', d.integration_code)
         ORDER BY CASE u.entity_type WHEN 'customer' THEN 1 WHEN 'receivable' THEN 2 ELSE 3 END, u.created_at), '[]'::jsonb)
    INTO v_items
    FROM upd u
    LEFT JOIN accounting_external_links l ON l.property_id = u.property_id AND l.provider = u.provider
                                         AND l.entity_type = u.entity_type AND l.local_id = u.local_id AND l.status = 'synced'
    LEFT JOIN accounting_external_links d ON d.property_id = u.property_id AND d.provider = u.provider
                                         AND d.entity_type = u.depends_on_type AND d.local_id = u.depends_on_id AND d.status = 'synced';
  RETURN v_items;
END;
$$;

-- Resultado de um item: done | error | deferred (dependência ainda não
-- sincronizada; não conta tentativa) | skipped.
CREATE OR REPLACE FUNCTION accounting_sync_apply(
  p_queue_id text, p_result text, p_external_id text DEFAULT NULL, p_integration_code text DEFAULT NULL,
  p_error text DEFAULT NULL, p_response jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  q accounting_sync_queue%ROWTYPE;
  v_attempts integer;
  v_status text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND session_user::text NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO q FROM accounting_sync_queue WHERE id = p_queue_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;

  IF p_result = 'done' THEN
    UPDATE accounting_sync_queue SET status = 'done', locked_at = NULL, last_error = NULL,
           response = p_response, attempts = attempts + 1, updated_at = now()
     WHERE id = q.id;
    INSERT INTO accounting_external_links (property_id, provider, entity_type, local_id, external_id, integration_code,
                                           payload_hash, status, last_error, last_synced_at)
    VALUES (q.property_id, q.provider, q.entity_type, q.local_id, p_external_id, p_integration_code, q.payload_hash, 'synced', NULL, now())
    ON CONFLICT (property_id, provider, entity_type, local_id) DO UPDATE SET
      external_id = coalesce(EXCLUDED.external_id, accounting_external_links.external_id),
      integration_code = coalesce(EXCLUDED.integration_code, accounting_external_links.integration_code),
      payload_hash = EXCLUDED.payload_hash, status = 'synced', last_error = NULL, last_synced_at = now(), updated_at = now();
    RETURN jsonb_build_object('ok', true, 'status', 'done');
  ELSIF p_result = 'deferred' THEN
    UPDATE accounting_sync_queue SET status = 'pending', locked_at = NULL, next_attempt_at = now() + interval '2 minutes',
           last_error = coalesce(p_error, 'Aguardando dependência.'), updated_at = now()
     WHERE id = q.id;
    RETURN jsonb_build_object('ok', true, 'status', 'pending');
  ELSIF p_result = 'skipped' THEN
    UPDATE accounting_sync_queue SET status = 'skipped', locked_at = NULL, last_error = p_error, updated_at = now() WHERE id = q.id;
    RETURN jsonb_build_object('ok', true, 'status', 'skipped');
  ELSIF p_result = 'error' THEN
    v_attempts := q.attempts + 1;
    v_status := CASE WHEN v_attempts >= q.max_attempts THEN 'dead' ELSE 'error' END;
    UPDATE accounting_sync_queue SET status = v_status, attempts = v_attempts, locked_at = NULL,
           next_attempt_at = now() + make_interval(mins => least(power(2, v_attempts)::integer, 360)),
           last_error = left(coalesce(p_error, 'Falha sem detalhe.'), 1000), response = p_response, updated_at = now()
     WHERE id = q.id;
    INSERT INTO accounting_external_links (property_id, provider, entity_type, local_id, payload_hash, status, last_error)
    VALUES (q.property_id, q.provider, q.entity_type, q.local_id, q.payload_hash, 'error', left(coalesce(p_error, ''), 1000))
    ON CONFLICT (property_id, provider, entity_type, local_id) DO UPDATE SET
      last_error = EXCLUDED.last_error, updated_at = now(),
      status = CASE WHEN accounting_external_links.status = 'synced' THEN 'synced' ELSE 'error' END;
    RETURN jsonb_build_object('ok', true, 'status', v_status, 'attempts', v_attempts);
  END IF;
  RETURN jsonb_build_object('ok', false, 'error', 'invalid_result');
END;
$$;

CREATE OR REPLACE FUNCTION accounting_sync_finish(p_property_id text, p_summary jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND session_user::text NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE accounting_settings SET omie_last_run_at = now(), omie_last_run_summary = coalesce(p_summary, '{}'::jsonb)
   WHERE property_id = p_property_id;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('accounting.omie_sync_run', 'finance-intel', p_property_id, 'system', 'property', p_property_id, coalesce(p_summary, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION accounting_store_categories(p_property_id text, p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_n integer := 0; c jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND session_user::text NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    CONTINUE WHEN coalesce(c->>'codigo', '') = '';
    INSERT INTO accounting_external_links (property_id, provider, entity_type, local_id, external_id, status, metadata, last_synced_at)
    VALUES (p_property_id, 'omie', 'category', c->>'codigo', c->>'codigo', 'synced',
            jsonb_strip_nulls(jsonb_build_object('descricao', c->>'descricao', 'tipo', c->>'tipo', 'conta_inativa', c->>'conta_inativa')), now())
    ON CONFLICT (property_id, provider, entity_type, local_id) DO UPDATE SET
      metadata = EXCLUDED.metadata, last_synced_at = now(), updated_at = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

-- Hotéis com sincronização automática ligada (cron).
CREATE OR REPLACE FUNCTION accounting_sync_properties() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND session_user::text NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(s.property_id), '[]'::jsonb)
            FROM accounting_settings s
            JOIN property_integrations i ON i.property_id = s.property_id AND i.kind = 'accounting' AND i.provider = 'omie'
           WHERE s.omie_auto_sync AND NOT s.omie_dry_run AND i.status IN ('connected', 'pending'));
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- D. Grants
-- ═════════════════════════════════════════════════════════════════════

-- Internos
REVOKE ALL ON FUNCTION fiscal_ibscbs_for(text, text, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fiscal_invoices_ibscbs_snapshot() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting_require_manager(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting_seed_defaults(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting__enqueue(text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting__skip(text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting__guest_customer(hotel_guests) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION omie__enqueue_impl(text, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fiscal_ibscbs_for(text, text, numeric, numeric) TO service_role;

-- Só servidor (service_role)
REVOKE ALL ON FUNCTION accounting_sync_claim(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting_sync_apply(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting_sync_finish(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting_store_categories(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION accounting_sync_properties() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION accounting_sync_claim(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION accounting_sync_apply(text, text, text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION accounting_sync_finish(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION accounting_store_categories(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION accounting_sync_properties() TO service_role;

-- Puras
GRANT EXECUTE ON FUNCTION fiscal_ibscbs_phase(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fiscal_ibscbs_calc(numeric, numeric, numeric, numeric, numeric, numeric, text, text, boolean, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fiscal_ibscbs_text(jsonb) TO authenticated, service_role;

-- Usuário autenticado (todas checam papel na propriedade)
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'fiscal_reforma_save(text, jsonb)', 'fiscal_reforma_preview(text, numeric)', 'fiscal_reforma_summary(text, date)',
    'accounting_chart_get(text)', 'accounting_chart_save(text, jsonb, jsonb)', 'accounting_settings_save(text, jsonb)',
    'accounting_export_facts(text, date)', 'accounting_export_log(text, date, text, jsonb)', 'accounting_export_history(text, integer)',
    'omie_sync_enqueue(text, date, date)', 'omie_sync_status(text)', 'omie_sync_retry(text, text[])'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- ═════════════════════════════════════════════════════════════════════
-- E. SEED — Hotel Boutique Demo (hc-demo-01)
-- ═════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_pid text := 'hc-demo-01';
  v_q   record;
  v_i   integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = v_pid) THEN RETURN; END IF;

  -- E.1 Reforma: São Paulo segue no padrão municipal; código nacional, NBS e
  -- classificação já preenchidos para a virada. Simples → IBS/CBS informativo.
  UPDATE property_fiscal_settings SET
    codigo_tributacao_nacional = coalesce(codigo_tributacao_nacional, '090101'),
    nbs_code = coalesce(nullif(nbs_code, ''), '103011100'),
    municipal_tax_code = coalesce(nullif(municipal_tax_code, ''), '06424'),
    ibscbs_ind_op = coalesce(ibscbs_ind_op, NULL)
  WHERE property_id = v_pid;

  -- Snapshot nas notas de demonstração já existentes (sem trigger: backfill).
  UPDATE fiscal_invoices n SET
    ibs_cbs = v.calc, cbs_amount = (v.calc->'cbs'->>'amount')::numeric, ibs_amount = (v.calc->>'ibs_amount')::numeric,
    nfse_standard = CASE WHEN n.doc_type = 'nfse' THEN coalesce(n.nfse_standard, 'municipal') END
  FROM (
    SELECT i.id, fiscal_ibscbs_for(i.property_id, i.doc_type,
             CASE WHEN i.doc_type = 'nfse' THEN coalesce(i.service_amount, i.total_amount) ELSE i.total_amount END,
             CASE WHEN i.doc_type = 'nfse' THEN coalesce(i.iss_amount, 0) ELSE 0 END) AS calc
      FROM fiscal_invoices i WHERE i.property_id = v_pid AND i.ibs_cbs = '{}'::jsonb
  ) v
  WHERE n.id = v.id AND v.calc IS NOT NULL;

  -- E.2 Plano de contas e de-para padrão.
  PERFORM accounting_seed_defaults(v_pid);
  UPDATE accounting_settings SET omie_sync_from = date_trunc('month', CURRENT_DATE - interval '1 month')::date,
         omie_bank_account_id = '4283901', omie_default_category = '1.01.01'
   WHERE property_id = v_pid AND omie_bank_account_id IS NULL;

  -- E.3 Despesas do mês corrente (para a exportação ter conteúdo).
  INSERT INTO expenses (id, property_id, date, amount, category, supplier_name, description, registered_by, status)
  VALUES
    ('exp-125-01', v_pid, date_trunc('month', CURRENT_DATE) + interval '1 day 10 hours', 2840.00, 'Utilidades', 'Enel Distribuição São Paulo', 'Energia elétrica · competência anterior', 'demo-seed', 'approved'),
    ('exp-125-02', v_pid, date_trunc('month', CURRENT_DATE) + interval '1 day 11 hours', 389.90, 'Utilidades', 'Vivo Empresas', 'Internet fibra 600 Mb', 'demo-seed', 'approved'),
    ('exp-125-03', v_pid, CURRENT_DATE - interval '2 days' + interval '9 hours', 1642.35, 'Alimentação', 'Atacadão S.A.', 'Insumos do café da manhã', 'demo-seed', 'registered'),
    ('exp-125-04', v_pid, CURRENT_DATE - interval '1 day' + interval '15 hours', 712.00, 'Limpeza', 'Lavanderia Industrial Paulista', 'Lavagem de enxoval · 180 kg', 'demo-seed', 'registered'),
    ('exp-125-05', v_pid, CURRENT_DATE - interval '1 day' + interval '16 hours', 1290.00, 'Marketing', 'Google Brasil Internet Ltda.', 'Anúncios Google Hotel Ads', 'demo-seed', 'approved'),
    ('exp-125-06', v_pid, CURRENT_DATE + interval '8 hours', 455.80, 'Manutenção', 'Leroy Merlin Cia Brasileira de Bricolagem', 'Peças de hidráulica · quarto 204', 'demo-seed', 'registered')
  ON CONFLICT (id) DO NOTHING;

  -- E.4 Exportações anteriores.
  INSERT INTO accounting_exports (id, property_id, competence, format, entries_count, total_amount, invoices_count, issues_count, summary, created_at)
  VALUES
    ('axp-demo-01', v_pid, date_trunc('month', CURRENT_DATE - interval '2 months')::date, 'csv', 64, 41250.80, 9, 0,
     '{"note":"Enviado ao escritório por e-mail"}'::jsonb, date_trunc('month', CURRENT_DATE - interval '1 month') + interval '3 days 10 hours'),
    ('axp-demo-02', v_pid, date_trunc('month', CURRENT_DATE - interval '1 month')::date, 'zip', 87, 52310.45, 7, 1,
     '{"note":"Pacote com XML das notas"}'::jsonb, date_trunc('month', CURRENT_DATE) + interval '2 hours')
  ON CONFLICT (id) DO NOTHING;

  -- E.5 Omie: fila do último mês + alguns itens já processados (dry-run em demo).
  PERFORM omie__enqueue_impl(v_pid, date_trunc('month', CURRENT_DATE - interval '1 month')::date, CURRENT_DATE);

  FOR v_q IN
    SELECT * FROM accounting_sync_queue WHERE property_id = v_pid AND status = 'pending' AND entity_type = 'customer'
     ORDER BY created_at, id LIMIT 3
  LOOP
    v_i := v_i + 1;
    UPDATE accounting_sync_queue SET status = 'done', attempts = 1, updated_at = now() - interval '1 day' WHERE id = v_q.id;
    INSERT INTO accounting_external_links (property_id, provider, entity_type, local_id, external_id, integration_code,
                                           payload_hash, status, metadata, last_synced_at)
    VALUES (v_pid, 'omie', 'customer', v_q.local_id, (5841200 + v_i)::text, 'MH-' || left(v_q.local_id, 50),
            v_q.payload_hash, 'synced', '{"demo":true}'::jsonb, now() - interval '1 day')
    ON CONFLICT (property_id, provider, entity_type, local_id) DO NOTHING;
  END LOOP;

  UPDATE accounting_sync_queue SET status = 'error', attempts = 2, next_attempt_at = now() + interval '4 minutes',
         last_error = 'Omie: Tag [CODIGO_CATEGORIA] não informada ou inválida (1.01.03).', updated_at = now()
   WHERE id = (SELECT id FROM accounting_sync_queue WHERE property_id = v_pid AND status = 'pending'
                AND entity_type = 'receivable' ORDER BY created_at, id LIMIT 1);

  INSERT INTO accounting_external_links (property_id, provider, entity_type, local_id, external_id, status, metadata, last_synced_at)
  VALUES
    (v_pid, 'omie', 'category', '1.01.01', '1.01.01', 'synced', '{"descricao":"Prestação de serviços","tipo":"R","demo":true}'::jsonb, now() - interval '1 day'),
    (v_pid, 'omie', 'category', '1.01.02', '1.01.02', 'synced', '{"descricao":"Venda de produtos (A&B)","tipo":"R","demo":true}'::jsonb, now() - interval '1 day'),
    (v_pid, 'omie', 'category', '2.01.01', '2.01.01', 'synced', '{"descricao":"Compras de insumos","tipo":"D","demo":true}'::jsonb, now() - interval '1 day'),
    (v_pid, 'omie', 'category', '2.01.99', '2.01.99', 'synced', '{"descricao":"Outras despesas","tipo":"D","demo":true}'::jsonb, now() - interval '1 day')
  ON CONFLICT (property_id, provider, entity_type, local_id) DO NOTHING;

  UPDATE accounting_settings SET omie_last_run_at = now() - interval '1 day',
         omie_last_run_summary = jsonb_build_object('dry_run', true, 'done', 3, 'errors', 1, 'demo', true)
   WHERE property_id = v_pid;
END $$;

COMMIT;
