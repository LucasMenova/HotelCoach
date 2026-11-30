-- Migration 118: Qualidade · night audit automático + funções pela metade.
--
-- Evidência: docs/plans/paridade-concorrentes-2026-11.md — P1 #12 (night
-- audit manual), #14 (12 RPCs sem consumidor, 9 rotas órfãs), #15 (mocks
-- visíveis); roadmap 1.10 e 1.12.
--
-- Conteúdo (todas as seções são idempotentes):
--   §0  Helpers internos (ops__*): membro/gerente, perfil atual, fuso do hotel.
--   §1  Night audit: agendamento por propriedade (horário + fuso), histórico
--       de execuções, relatório (receita por tipo, ocupação, ADR/RevPAR,
--       pagamentos por método, divergências), PDF arquivado no storage e
--       regras que impedem reabrir estadia / alterar lançamento de dia já
--       auditado. Execução agendada via /api/cron/night-audit (service role).
--   §2  City ledger: RPCs reescritas (perfil real em posted_by, papel de
--       gerente, limite de crédito, baixa FIFO), visão geral, extrato e
--       transferência de folio para conta a faturar.
--   §3  Pacotes: auto_apply_package_discount ganha prévia de elegíveis.
--   §4  Manutenção preventiva: equipamentos, planos (CRUD) e histórico.
--   §5  Ponto eletrônico (Portaria MTP 671/2021): marcação com NSR e hash
--       encadeado, comprovante, espelho mensal, ajuste justificado e AFD.
--   §6  OCR de recibo → despesa (com recibo no storage).
--   §7  Cofre de documentos: arquivo real no storage + alertas de vencimento.
--   §8  Mobius Drive: criar, despachar, avançar, concluir (lança no folio),
--       cancelar corrida.
--   §9  Religações: spa (conflito de agenda no servidor), dados reais para
--       /owner/readiness, /owner/financial e /owner/schedule.
--   §10 Remoção de legado sem uso hoteleiro (documentado abaixo).
--   §11 Buckets de storage + policies por prefixo de propriedade.
--   §12 Seeds realistas (hc-demo-01) para tudo que ganhou tela.
--
-- ── Remoção documentada de legado (§10) ─────────────────────────────
--   · survey_request(text,text) e survey_submit(...) (074/075): duplicatas
--     de generate_post_stay_survey / submit_post_stay_survey (055), que são
--     as usadas por reservations/[id] e /book/survey/[token]. survey_submit
--     era executável por anon sem uso — superfície de ataque sem valor.
--   · admin_wellness_dashboard() (016): painel de academia/Technogym herdado
--     do produto residencial; nenhum consumidor no app nem no admin.
--   · Edge function supabase/functions/wellness (webhook Technogym público,
--     sessões de treino, automações de academia): removida do repositório
--     nesta entrega. Em produção rodar `supabase functions delete wellness`.
--     As tabelas wellness_* / gym_equipment ficam até o DataContext deixar
--     de lê-las (item 0.11 do roadmap) — dropá-las agora quebraria o
--     carregamento do contexto, que está fora do escopo desta entrega.
--   Para restaurar: reaplicar as definições de 016/074/075 e o diretório da
--   edge function a partir do histórico do git.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- §0 Helpers internos
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION ops__profile_id() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1
$$;

-- Membro da propriedade? Levanta 42501 se não for. Devolve o profile id.
CREATE OR REPLACE FUNCTION ops__require_member(p_property_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN ops__profile_id();
END $$;

-- Gerente ou dono da propriedade? Levanta 42501 se não for.
CREATE OR REPLACE FUNCTION ops__require_manager(p_property_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
      AND pm.role IN ('owner', 'manager')
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN ops__profile_id();
END $$;

CREATE OR REPLACE FUNCTION ops__is_manager(p_property_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
      AND pm.role IN ('owner', 'manager'))
$$;

CREATE OR REPLACE FUNCTION ops__new_id(p_prefix text) RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT p_prefix || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
$$;

-- ═══════════════════════════════════════════════════════════════════
-- §1 Night audit
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS night_audit_settings (
  property_id          text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  enabled              boolean NOT NULL DEFAULT true,
  run_at               time NOT NULL DEFAULT '03:00',
  timezone             text,              -- NULL = hotels.timezone
  lock_reopen_stays    boolean NOT NULL DEFAULT true,
  lock_closed_postings boolean NOT NULL DEFAULT true,
  notify               boolean NOT NULL DEFAULT true,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  updated_by           text REFERENCES profiles(id) ON DELETE SET NULL
);

ALTER TABLE night_audit_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS night_audit_settings_read ON night_audit_settings;
CREATE POLICY night_audit_settings_read ON night_audit_settings
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE TABLE IF NOT EXISTS night_audit_runs (
  id           text PRIMARY KEY,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  audit_date   date NOT NULL,
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('manual', 'scheduled')),
  status       text NOT NULL CHECK (status IN ('ok', 'skipped', 'error')),
  message      text,
  audit_id     text,
  pdf_path     text,
  actor_id     text REFERENCES profiles(id) ON DELETE SET NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_night_audit_runs_property
  ON night_audit_runs (property_id, started_at DESC);

ALTER TABLE night_audit_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS night_audit_runs_read ON night_audit_runs;
CREATE POLICY night_audit_runs_read ON night_audit_runs
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

ALTER TABLE night_audits
  ADD COLUMN IF NOT EXISTS trigger_kind text NOT NULL DEFAULT 'manual'
    CHECK (trigger_kind IN ('manual', 'scheduled')),
  ADD COLUMN IF NOT EXISTS report jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pdf_path text,
  ADD COLUMN IF NOT EXISTS pdf_generated_at timestamptz;

-- O snapshot do dia só muda via RPC. A policy FOR ALL de 049 permitia a
-- qualquer membro apagar o snapshot pelo browser e "reabrir" o dia.
DROP POLICY IF EXISTS night_audits_modify ON night_audits;

-- Fuso do hotel (configuração do night audit > hotels > São Paulo).
CREATE OR REPLACE FUNCTION ops__hotel_tz(p_property_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT s.timezone FROM night_audit_settings s WHERE s.property_id = p_property_id),
    (SELECT h.timezone FROM hotels h WHERE h.property_id = p_property_id),
    'America/Sao_Paulo')
$$;

CREATE OR REPLACE FUNCTION ops__local_date(p_property_id text, p_at timestamptz DEFAULT now())
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (p_at AT TIME ZONE ops__hotel_tz(p_property_id))::date
$$;

CREATE OR REPLACE FUNCTION night_audit__closed_through(p_property_id text) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT max(audit_date) FROM night_audits
  WHERE property_id = p_property_id AND status = 'closed'
$$;

-- Configuração efetiva (linha salva ou defaults).
CREATE OR REPLACE FUNCTION night_audit__settings(p_property_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'enabled',              COALESCE(s.enabled, true),
    'run_at',               to_char(COALESCE(s.run_at, '03:00'::time), 'HH24:MI'),
    'timezone',             ops__hotel_tz(p_property_id),
    'timezone_override',    s.timezone,
    'lock_reopen_stays',    COALESCE(s.lock_reopen_stays, true),
    'lock_closed_postings', COALESCE(s.lock_closed_postings, true),
    'notify',               COALESCE(s.notify, true),
    'saved',                s.property_id IS NOT NULL,
    'updated_at',           s.updated_at)
  FROM (SELECT 1) one
  LEFT JOIN night_audit_settings s ON s.property_id = p_property_id
$$;

-- Dia de negócio que o próximo fechamento agendado vai auditar.
-- run_at antes do meio-dia fecha o dia anterior (padrão 03:00);
-- run_at à tarde/noite fecha o próprio dia.
CREATE OR REPLACE FUNCTION night_audit__business_date(p_property_id text, p_now timestamptz DEFAULT now())
RETURNS date LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_local timestamp := p_now AT TIME ZONE ops__hotel_tz(p_property_id);
  v_run   time;
  v_date  date;
BEGIN
  SELECT COALESCE((SELECT run_at FROM night_audit_settings WHERE property_id = p_property_id), '03:00')
    INTO v_run;
  v_date := v_local::date;
  IF v_local::time < v_run THEN v_date := v_date - 1; END IF;   -- ainda não chegou a hora de hoje
  IF v_run < '12:00' THEN v_date := v_date - 1; END IF;         -- madrugada fecha o dia anterior
  RETURN v_date;
END $$;

-- Prévia (sem checagem de acesso — interna). Receita pelo dia LOCAL do
-- hotel; ADR e RevPAR usam só a receita de diárias (kind = 'room').
CREATE OR REPLACE FUNCTION night_audit__preview(p_property_id text, p_audit_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text := ops__hotel_tz(p_property_id);
  v_total_rooms int; v_occupied int; v_arrival int; v_departure int; v_in_house int; v_no_show int;
  v_revenue numeric(14,2); v_room_revenue numeric(14,2); v_payments numeric(14,2);
  v_pending_folios int; v_pending_charges numeric(14,2); v_dirty int; v_oos int;
BEGIN
  SELECT COUNT(*) INTO v_total_rooms FROM rooms WHERE property_id = p_property_id AND active = true;

  SELECT COUNT(DISTINCT ri.room_id) INTO v_occupied
  FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id AND ri.room_id IS NOT NULL
    AND ri.check_in_date <= p_audit_date AND ri.check_out_date > p_audit_date
    AND r.status IN ('checked_in', 'checked_out');

  SELECT COUNT(*) INTO v_arrival
  FROM reservations r WHERE r.property_id = p_property_id
    AND r.check_in_date = p_audit_date AND r.status IN ('checked_in', 'checked_out');

  SELECT COUNT(*) INTO v_departure
  FROM reservations r WHERE r.property_id = p_property_id
    AND r.check_out_date = p_audit_date AND r.status = 'checked_out';

  SELECT COUNT(*) INTO v_in_house
  FROM reservations r WHERE r.property_id = p_property_id
    AND r.check_in_date < p_audit_date AND r.check_out_date > p_audit_date
    AND r.status = 'checked_in';

  SELECT COUNT(*) INTO v_no_show
  FROM reservations r WHERE r.property_id = p_property_id
    AND r.status = 'no_show' AND r.check_in_date = p_audit_date;

  SELECT
    COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind NOT IN ('payment', 'refund')), 0),
    COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind = 'room'), 0),
    COALESCE(SUM(-fi.amount) FILTER (WHERE fi.kind = 'payment'), 0)
     - COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind = 'refund'), 0)
  INTO v_revenue, v_room_revenue, v_payments
  FROM folio_items fi
  WHERE fi.property_id = p_property_id
    AND (fi.posted_at AT TIME ZONE v_tz)::date = p_audit_date;

  SELECT COUNT(*) FILTER (WHERE balance > 0.009),
         COALESCE(SUM(balance) FILTER (WHERE balance > 0.009), 0)
  INTO v_pending_folios, v_pending_charges
  FROM folios WHERE property_id = p_property_id AND status = 'open';

  SELECT COUNT(*) FILTER (WHERE housekeeping_status = 'dirty'),
         COUNT(*) FILTER (WHERE housekeeping_status = 'out_of_service')
  INTO v_dirty, v_oos
  FROM rooms WHERE property_id = p_property_id AND active = true;

  RETURN jsonb_build_object(
    'ok', true,
    'audit_date', p_audit_date,
    'already_closed', EXISTS (SELECT 1 FROM night_audits WHERE property_id = p_property_id
                                AND audit_date = p_audit_date AND status = 'closed'),
    'total_rooms', v_total_rooms,
    'rooms_occupied', v_occupied,
    'rooms_arrival', v_arrival,
    'rooms_departure', v_departure,
    'rooms_in_house', v_in_house,
    'rooms_no_show', v_no_show,
    'occupancy_pct', CASE WHEN v_total_rooms > 0 THEN ROUND(v_occupied::numeric / v_total_rooms * 100, 2) ELSE 0 END,
    'room_revenue', v_room_revenue,
    'adr', CASE WHEN v_occupied > 0 THEN ROUND(v_room_revenue / v_occupied, 2) ELSE 0 END,
    'revpar', CASE WHEN v_total_rooms > 0 THEN ROUND(v_room_revenue / v_total_rooms, 2) ELSE 0 END,
    'total_revenue', v_revenue,
    'total_payments', v_payments,
    'ar_balance', v_pending_charges,
    'pending_folios', v_pending_folios,
    'pending_charges_total', v_pending_charges,
    'rooms_dirty', v_dirty,
    'rooms_out_of_service', v_oos
  );
END $$;

-- Relatório detalhado (interno): receita por tipo, pagamentos por método
-- e divergências que o auditor precisa ver antes/depois de fechar.
CREATE OR REPLACE FUNCTION night_audit__report(p_property_id text, p_audit_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text := ops__hotel_tz(p_property_id);
  v_by_kind jsonb; v_by_method jsonb; v_div jsonb := '[]'::jsonb;
  v_count int; v_amount numeric; v_items jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'count', n) ORDER BY amount DESC), '[]'::jsonb)
  INTO v_by_kind
  FROM (
    SELECT fi.kind, SUM(fi.amount)::numeric(14,2) AS amount, COUNT(*) AS n
    FROM folio_items fi
    WHERE fi.property_id = p_property_id
      AND fi.kind NOT IN ('payment', 'refund')
      AND (fi.posted_at AT TIME ZONE v_tz)::date = p_audit_date
    GROUP BY fi.kind
  ) k;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('method', method, 'amount', amount, 'count', n) ORDER BY amount DESC), '[]'::jsonb)
  INTO v_by_method
  FROM (
    SELECT CASE WHEN fi.metadata ? 'city_ledger_account_id' THEN 'city_ledger'
                ELSE COALESCE(fi.payment_method, 'other') END AS method,
           SUM(-fi.amount)::numeric(14,2) AS amount,
           COUNT(*) AS n
    FROM folio_items fi
    WHERE fi.property_id = p_property_id
      AND fi.kind IN ('payment', 'refund')
      AND (fi.posted_at AT TIME ZONE v_tz)::date = p_audit_date
    GROUP BY 1
  ) m;

  -- 1. Folio com saldo após o check-out
  SELECT COUNT(*), COALESCE(SUM(f.balance), 0),
         COALESCE(jsonb_agg(jsonb_build_object('ref', r.confirmation_code, 'detail',
           COALESCE(g.full_name, 'Hóspede') || ' · saldo ' || to_char(f.balance, 'FM999G999G990D00'))
           ORDER BY f.balance DESC) FILTER (WHERE f.id IS NOT NULL), '[]'::jsonb)
  INTO v_count, v_amount, v_items
  FROM folios f
  JOIN reservations r ON r.id = f.reservation_id
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE f.property_id = p_property_id AND f.status = 'open' AND f.balance > 0.009
    AND r.status = 'checked_out';
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'open_folio_after_checkout', 'severity', 'alert',
      'label', 'Folio com saldo após o check-out', 'count', v_count, 'amount', v_amount,
      'items', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_items) e LIMIT 10) x));
  END IF;

  -- 2. Hospedado além da data de saída
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('ref', r.confirmation_code, 'detail',
           COALESCE(g.full_name, 'Hóspede') || ' · saída prevista ' || to_char(r.check_out_date, 'DD/MM'))), '[]'::jsonb)
  INTO v_count, v_items
  FROM reservations r LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE r.property_id = p_property_id AND r.status = 'checked_in' AND r.check_out_date <= p_audit_date;
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'overstay', 'severity', 'alert',
      'label', 'Hospedado após a data de saída', 'count', v_count, 'amount', 0,
      'items', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_items) e LIMIT 10) x));
  END IF;

  -- 3. Chegada sem check-in (no-show potencial)
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('ref', r.confirmation_code, 'detail',
           COALESCE(g.full_name, 'Hóspede') || ' · chegada ' || to_char(r.check_in_date, 'DD/MM'))), '[]'::jsonb)
  INTO v_count, v_items
  FROM reservations r LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE r.property_id = p_property_id AND r.status IN ('confirmed', 'tentative')
    AND r.check_in_date <= p_audit_date;
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'pending_no_show', 'severity', 'attention',
      'label', 'Chegada sem check-in', 'count', v_count, 'amount', 0,
      'items', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_items) e LIMIT 10) x));
  END IF;

  -- 4. Total do folio diferente da soma dos lançamentos
  SELECT COUNT(*), COALESCE(SUM(ABS(diff)), 0),
         COALESCE(jsonb_agg(jsonb_build_object('ref', COALESCE(code, folio_id), 'detail',
           'total ' || to_char(total_charges, 'FM999G999G990D00') || ' · itens ' || to_char(items_sum, 'FM999G999G990D00'))), '[]'::jsonb)
  INTO v_count, v_amount, v_items
  FROM (
    SELECT f.id AS folio_id, r.confirmation_code AS code, f.total_charges,
           COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind NOT IN ('payment', 'refund')), 0) AS items_sum,
           f.total_charges - COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind NOT IN ('payment', 'refund')), 0) AS diff
    FROM folios f
    LEFT JOIN reservations r ON r.id = f.reservation_id
    LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = p_property_id AND f.status = 'open'
    GROUP BY f.id, r.confirmation_code, f.total_charges
  ) t WHERE ABS(diff) > 0.01;
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'folio_total_mismatch', 'severity', 'alert',
      'label', 'Total do folio diverge dos lançamentos', 'count', v_count, 'amount', v_amount,
      'items', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_items) e LIMIT 10) x));
  END IF;

  -- 5. Hospedado sem quarto atribuído
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('ref', r.confirmation_code, 'detail',
           COALESCE(g.full_name, 'Hóspede'))), '[]'::jsonb)
  INTO v_count, v_items
  FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE ri.property_id = p_property_id AND r.status = 'checked_in' AND ri.room_id IS NULL;
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'checked_in_without_room', 'severity', 'attention',
      'label', 'Hospedado sem quarto atribuído', 'count', v_count, 'amount', 0,
      'items', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_items) e LIMIT 10) x));
  END IF;

  -- 6. Diárias lançadas depois em dia já auditado
  SELECT COUNT(*), COALESCE(SUM(fi.amount), 0),
         COALESCE(jsonb_agg(jsonb_build_object('ref', fi.id, 'detail',
           fi.description || ' · ' || to_char((fi.posted_at AT TIME ZONE v_tz)::date, 'DD/MM'))), '[]'::jsonb)
  INTO v_count, v_amount, v_items
  FROM folio_items fi
  WHERE fi.property_id = p_property_id
    AND fi.metadata ? 'posted_after_audit'
    AND (fi.created_at AT TIME ZONE v_tz)::date = p_audit_date;
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'posted_after_audit', 'severity', 'attention',
      'label', 'Diárias lançadas em dia já auditado', 'count', v_count, 'amount', v_amount,
      'items', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_items) e LIMIT 10) x));
  END IF;

  -- 7. Caixa aberto
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('ref', cs.id, 'detail',
           COALESCE(p.name, 'Operador') || ' · aberto ' || to_char(cs.opened_at AT TIME ZONE v_tz, 'DD/MM HH24:MI'))), '[]'::jsonb)
  INTO v_count, v_items
  FROM cashier_sessions cs LEFT JOIN profiles p ON p.id = cs.opened_by
  WHERE cs.property_id = p_property_id AND cs.status = 'open'
    AND (cs.opened_at AT TIME ZONE v_tz)::date <= p_audit_date;
  IF v_count > 0 THEN
    v_div := v_div || jsonb_build_object('code', 'cashier_open', 'severity', 'attention',
      'label', 'Caixa ainda aberto', 'count', v_count, 'amount', 0, 'items', v_items);
  END IF;

  RETURN jsonb_build_object(
    'revenue_by_kind', v_by_kind,
    'payments_by_method', v_by_method,
    'divergences', v_div,
    'divergences_count', jsonb_array_length(v_div),
    'generated_at', now(),
    'timezone', v_tz
  );
END $$;

-- Execução (interna). Usada pelo botão (run_night_audit) e pelo cron.
CREATE OR REPLACE FUNCTION night_audit__execute(
  p_property_id text, p_audit_date date, p_notes text, p_actor text, p_trigger text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_preview jsonb; v_report jsonb; v_audit_id text;
  v_rec record; v_post record;
  v_diaries int := 0; v_charges numeric := 0; v_bumped int := 0; v_no_show int := 0;
  v_master int := 0; v_master_amount numeric := 0; v_settings jsonb; v_div int;
BEGIN
  IF EXISTS (SELECT 1 FROM night_audits WHERE property_id = p_property_id
               AND audit_date = p_audit_date AND status = 'closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_closed');
  END IF;
  IF p_audit_date > ops__local_date(p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'future_date');
  END IF;

  -- 1. Diárias pendentes das estadias em casa
  FOR v_rec IN
    SELECT f.id AS folio_id, ri.id AS item_id
    FROM folios f
    JOIN reservations r ON r.id = f.reservation_id
    JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE f.property_id = p_property_id AND f.status = 'open' AND r.status = 'checked_in'
      AND ri.check_in_date <= p_audit_date AND ri.check_out_date > p_audit_date
    ORDER BY ri.created_at
  LOOP
    SELECT * INTO v_post FROM pms_post_missing_nightlies(v_rec.folio_id, v_rec.item_id);
    v_diaries := v_diaries + COALESCE(v_post.posted_nights, 0);
    v_charges := v_charges + COALESCE(v_post.added_charges, 0);
  END LOOP;

  -- 2. Diárias do dia → conta master do grupo
  WITH moved AS (
    UPDATE folio_items fi
    SET folio_id = r.group_master_folio_id,
        metadata = COALESCE(fi.metadata, '{}'::jsonb) || jsonb_build_object(
          'auto_transferred_from', fi.folio_id, 'auto_transferred_at', now(),
          'auto_transfer_reason', 'group_master_audit')
    FROM folios f JOIN reservations r ON r.id = f.reservation_id
    WHERE fi.folio_id = f.id AND fi.kind = 'room' AND fi.voided = false
      AND f.property_id = p_property_id
      AND (fi.posted_at AT TIME ZONE ops__hotel_tz(p_property_id))::date = p_audit_date
      AND r.group_master_folio_id IS NOT NULL AND r.group_master_folio_id <> f.id
    RETURNING fi.amount, fi.folio_id AS to_folio, f.id AS from_folio
  ), agg AS (
    SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amt FROM moved
  ), upd_from AS (
    UPDATE folios fo SET total_charges = fo.total_charges - s.amt,
                         balance = fo.balance - s.amt, updated_at = now()
    FROM (SELECT from_folio, SUM(amount) AS amt FROM moved GROUP BY from_folio) s
    WHERE fo.id = s.from_folio
    RETURNING fo.id
  ), upd_to AS (
    UPDATE folios fo SET total_charges = fo.total_charges + s.amt,
                         balance = fo.balance + s.amt, updated_at = now()
    FROM (SELECT to_folio, SUM(amount) AS amt FROM moved GROUP BY to_folio) s
    WHERE fo.id = s.to_folio
    RETURNING fo.id
  )
  SELECT agg.n, agg.amt INTO v_master, v_master_amount FROM agg;

  -- 3. Quartos com check-out do dia: limpo → sujo (failsafe da governança)
  WITH bumped AS (
    UPDATE rooms SET housekeeping_status = 'dirty', updated_at = now()
    WHERE property_id = p_property_id AND housekeeping_status = 'clean'
      AND id IN (
        SELECT ri.room_id FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
        WHERE ri.property_id = p_property_id AND ri.check_out_date = p_audit_date
          AND ri.room_id IS NOT NULL AND r.status = 'checked_out')
    RETURNING id
  ) SELECT COUNT(*) INTO v_bumped FROM bumped;

  SELECT COUNT(*) INTO v_no_show FROM reservations
  WHERE property_id = p_property_id AND status IN ('confirmed', 'tentative') AND check_in_date <= p_audit_date;

  v_preview := night_audit__preview(p_property_id, p_audit_date);
  v_report  := night_audit__report(p_property_id, p_audit_date)
               || jsonb_build_object('actions', jsonb_build_object(
                    'diaries_posted', v_diaries, 'charges_posted', v_charges,
                    'rooms_bumped_dirty', v_bumped, 'pending_no_show', v_no_show,
                    'group_master_transfers', v_master, 'group_master_amount', v_master_amount));

  v_audit_id := 'audit-' || p_property_id || '-' || p_audit_date;

  INSERT INTO night_audits (
    id, property_id, audit_date, total_rooms, rooms_occupied, rooms_arrival, rooms_departure,
    rooms_in_house, rooms_no_show, occupancy_pct, adr, revpar, total_revenue, total_payments,
    ar_balance, pending_folios, pending_charges_total, rooms_dirty, rooms_out_of_service,
    summary, notes, closed_by, status, trigger_kind, report, closed_at
  ) VALUES (
    v_audit_id, p_property_id, p_audit_date,
    (v_preview->>'total_rooms')::int, (v_preview->>'rooms_occupied')::int,
    (v_preview->>'rooms_arrival')::int, (v_preview->>'rooms_departure')::int,
    (v_preview->>'rooms_in_house')::int, (v_preview->>'rooms_no_show')::int,
    (v_preview->>'occupancy_pct')::numeric, (v_preview->>'adr')::numeric,
    (v_preview->>'revpar')::numeric, (v_preview->>'total_revenue')::numeric,
    (v_preview->>'total_payments')::numeric, (v_preview->>'ar_balance')::numeric,
    (v_preview->>'pending_folios')::int, (v_preview->>'pending_charges_total')::numeric,
    (v_preview->>'rooms_dirty')::int, (v_preview->>'rooms_out_of_service')::int,
    v_preview, NULLIF(trim(COALESCE(p_notes, '')), ''), p_actor, 'closed', p_trigger, v_report, now()
  )
  ON CONFLICT (property_id, audit_date) DO UPDATE SET
    total_rooms = EXCLUDED.total_rooms, rooms_occupied = EXCLUDED.rooms_occupied,
    rooms_arrival = EXCLUDED.rooms_arrival, rooms_departure = EXCLUDED.rooms_departure,
    rooms_in_house = EXCLUDED.rooms_in_house, rooms_no_show = EXCLUDED.rooms_no_show,
    occupancy_pct = EXCLUDED.occupancy_pct, adr = EXCLUDED.adr, revpar = EXCLUDED.revpar,
    total_revenue = EXCLUDED.total_revenue, total_payments = EXCLUDED.total_payments,
    ar_balance = EXCLUDED.ar_balance, pending_folios = EXCLUDED.pending_folios,
    pending_charges_total = EXCLUDED.pending_charges_total, rooms_dirty = EXCLUDED.rooms_dirty,
    rooms_out_of_service = EXCLUDED.rooms_out_of_service, summary = EXCLUDED.summary,
    notes = COALESCE(EXCLUDED.notes, night_audits.notes), closed_by = EXCLUDED.closed_by,
    status = 'closed', trigger_kind = EXCLUDED.trigger_kind, report = EXCLUDED.report,
    closed_at = now()
  RETURNING id INTO v_audit_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('night_audit.closed', 'platform', p_property_id, p_actor, 'night_audit', v_audit_id,
          jsonb_build_object('auditDate', p_audit_date, 'trigger', p_trigger,
            'diariesPosted', v_diaries, 'roomsBumped', v_bumped, 'pendingNoShow', v_no_show,
            'divergences', v_report->'divergences_count'));

  v_settings := night_audit__settings(p_property_id);
  v_div := COALESCE((v_report->>'divergences_count')::int, 0);
  IF (v_settings->>'notify')::boolean THEN
    INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
    VALUES (
      ops__new_id('ntf-na'), p_property_id, 'night_audit',
      'Auditoria de ' || to_char(p_audit_date, 'DD/MM') || ' concluída',
      'Ocupação ' || to_char((v_preview->>'occupancy_pct')::numeric, 'FM990D0') || '% · receita R$ '
        || to_char((v_preview->>'total_revenue')::numeric, 'FM999G999G990D00')
        || CASE WHEN v_div > 0 THEN ' · ' || v_div || ' divergência' || CASE WHEN v_div > 1 THEN 's' ELSE '' END ELSE '' END,
      ARRAY['owner', 'manager'], '/manager/night-audit',
      (CASE WHEN v_div > 0 THEN 'high' ELSE 'normal' END)::notification_priority, 'clipboard-check');
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'audit_id', v_audit_id, 'audit_date', p_audit_date,
    'summary', v_preview, 'report', v_report, 'actions', v_report->'actions');
END $$;

CREATE OR REPLACE FUNCTION night_audit__log_run(
  p_property_id text, p_audit_date date, p_trigger text, p_status text,
  p_message text, p_audit_id text, p_actor text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id text := ops__new_id('nar');
BEGIN
  INSERT INTO night_audit_runs (id, property_id, audit_date, trigger_kind, status, message, audit_id, actor_id, finished_at)
  VALUES (v_id, p_property_id, p_audit_date, p_trigger, p_status, p_message, p_audit_id, p_actor, now());
  RETURN v_id;
END $$;

-- Prévia pública (mantém a assinatura de 059).
CREATE OR REPLACE FUNCTION preview_night_audit(p_property_id text, p_audit_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_manager(p_property_id);
  RETURN night_audit__preview(p_property_id, p_audit_date);
END $$;

-- Fechamento manual (mantém a assinatura de 053).
CREATE OR REPLACE FUNCTION run_night_audit(
  p_property_id text, p_audit_date date DEFAULT CURRENT_DATE, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_res jsonb;
BEGIN
  v_actor := ops__require_manager(p_property_id);
  v_res := night_audit__execute(p_property_id, p_audit_date, p_notes, v_actor, 'manual');
  PERFORM night_audit__log_run(p_property_id, p_audit_date, 'manual',
    CASE WHEN (v_res->>'ok')::boolean THEN 'ok' ELSE 'error' END,
    v_res->>'error', v_res->>'audit_id', v_actor);
  RETURN v_res;
END $$;

-- Tudo que a página /manager/night-audit precisa numa chamada.
CREATE OR REPLACE FUNCTION night_audit_overview(p_property_id text, p_audit_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_date date; v_closed jsonb;
BEGIN
  PERFORM ops__require_member(p_property_id);
  v_date := COALESCE(p_audit_date, ops__local_date(p_property_id));

  SELECT to_jsonb(na) - 'summary' INTO v_closed
  FROM night_audits na WHERE na.property_id = p_property_id AND na.audit_date = v_date AND na.status = 'closed';

  RETURN jsonb_build_object(
    'ok', true,
    'audit_date', v_date,
    'today', ops__local_date(p_property_id),
    'preview', night_audit__preview(p_property_id, v_date),
    'report', CASE WHEN v_closed IS NOT NULL AND v_closed->'report' <> '{}'::jsonb
                   THEN v_closed->'report' ELSE night_audit__report(p_property_id, v_date) END,
    'closed', v_closed,
    'settings', night_audit__settings(p_property_id),
    'closed_through', night_audit__closed_through(p_property_id),
    'next_business_date', night_audit__business_date(p_property_id),
    'can_manage', ops__is_manager(p_property_id),
    'history', COALESCE((
      SELECT jsonb_agg(h ORDER BY h->>'audit_date' DESC) FROM (
        SELECT jsonb_build_object(
          'id', na.id, 'audit_date', na.audit_date, 'closed_at', na.closed_at,
          'occupancy_pct', na.occupancy_pct, 'adr', na.adr, 'revpar', na.revpar,
          'total_revenue', na.total_revenue, 'total_payments', na.total_payments,
          'rooms_occupied', na.rooms_occupied, 'total_rooms', na.total_rooms,
          'notes', na.notes, 'trigger_kind', na.trigger_kind, 'pdf_path', na.pdf_path,
          'closed_by_name', p.name,
          'divergences_count', COALESCE((na.report->>'divergences_count')::int, 0)) AS h
        FROM night_audits na LEFT JOIN profiles p ON p.id = na.closed_by
        WHERE na.property_id = p_property_id AND na.status = 'closed'
        ORDER BY na.audit_date DESC LIMIT 30) x), '[]'::jsonb),
    'runs', COALESCE((
      SELECT jsonb_agg(r ORDER BY r->>'started_at' DESC) FROM (
        SELECT jsonb_build_object(
          'id', nr.id, 'audit_date', nr.audit_date, 'trigger_kind', nr.trigger_kind,
          'status', nr.status, 'message', nr.message, 'started_at', nr.started_at,
          'actor_name', p.name) AS r
        FROM night_audit_runs nr LEFT JOIN profiles p ON p.id = nr.actor_id
        WHERE nr.property_id = p_property_id
        ORDER BY nr.started_at DESC LIMIT 15) y), '[]'::jsonb)
  );
END $$;

-- Snapshot completo de um dia já fechado (para gerar/baixar o PDF).
CREATE OR REPLACE FUNCTION night_audit_get(p_audit_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row night_audits%ROWTYPE; v_hotel jsonb;
BEGIN
  SELECT * INTO v_row FROM night_audits WHERE id = p_audit_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF auth.role() IS DISTINCT FROM 'service_role' THEN PERFORM ops__require_member(v_row.property_id); END IF;
  SELECT jsonb_build_object('name', COALESCE(h.trade_name, pr.name), 'legal_name', h.legal_name, 'cnpj', h.cnpj,
                            'timezone', ops__hotel_tz(pr.id))
  INTO v_hotel FROM properties pr LEFT JOIN hotels h ON h.property_id = pr.id WHERE pr.id = v_row.property_id;
  RETURN jsonb_build_object('ok', true, 'audit', to_jsonb(v_row) || jsonb_build_object(
    'closed_by_name', (SELECT name FROM profiles WHERE id = v_row.closed_by)), 'hotel', v_hotel);
END $$;

CREATE OR REPLACE FUNCTION night_audit_settings_save(p_property_id text, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_tz text;
BEGIN
  v_actor := ops__require_manager(p_property_id);
  v_tz := NULLIF(trim(COALESCE(p_patch->>'timezone', '')), '');
  IF v_tz IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_timezone');
  END IF;
  IF p_patch ? 'run_at' AND (p_patch->>'run_at') !~ '^\d{2}:\d{2}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_time');
  END IF;

  INSERT INTO night_audit_settings (property_id, updated_by) VALUES (p_property_id, v_actor)
  ON CONFLICT (property_id) DO NOTHING;

  UPDATE night_audit_settings SET
    enabled              = COALESCE((p_patch->>'enabled')::boolean, enabled),
    run_at               = COALESCE((p_patch->>'run_at')::time, run_at),
    timezone             = CASE WHEN p_patch ? 'timezone' THEN v_tz ELSE timezone END,
    lock_reopen_stays    = COALESCE((p_patch->>'lock_reopen_stays')::boolean, lock_reopen_stays),
    lock_closed_postings = COALESCE((p_patch->>'lock_closed_postings')::boolean, lock_closed_postings),
    notify               = COALESCE((p_patch->>'notify')::boolean, notify),
    updated_at = now(), updated_by = v_actor
  WHERE property_id = p_property_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('night_audit.settings_changed', 'platform', p_property_id, v_actor, 'night_audit_settings', p_property_id, p_patch);

  RETURN jsonb_build_object('ok', true, 'settings', night_audit__settings(p_property_id));
END $$;

-- Cron (service role): propriedades cujo fechamento está vencido agora.
CREATE OR REPLACE FUNCTION night_audit_due_properties()
RETURNS TABLE (property_id text, audit_date date, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, night_audit__business_date(p.id), ops__hotel_tz(p.id)
  FROM properties p
  LEFT JOIN night_audit_settings s ON s.property_id = p.id
  WHERE COALESCE(s.enabled, true)
    AND COALESCE(p.status, 'active') <> 'archived'
    AND EXISTS (SELECT 1 FROM rooms r WHERE r.property_id = p.id AND r.active = true)
    AND NOT EXISTS (SELECT 1 FROM night_audits na WHERE na.property_id = p.id
                      AND na.audit_date = night_audit__business_date(p.id) AND na.status = 'closed')
    AND (SELECT COUNT(*) FROM night_audit_runs nr WHERE nr.property_id = p.id
           AND nr.audit_date = night_audit__business_date(p.id) AND nr.status = 'error') < 3
$$;

CREATE OR REPLACE FUNCTION night_audit_run_scheduled(p_property_id text, p_audit_date date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_res jsonb; v_run text;
BEGIN
  BEGIN
    v_res := night_audit__execute(p_property_id, p_audit_date, NULL, NULL, 'scheduled');
  EXCEPTION WHEN OTHERS THEN
    v_res := jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
  v_run := night_audit__log_run(p_property_id, p_audit_date, 'scheduled',
    CASE WHEN (v_res->>'ok')::boolean THEN 'ok'
         WHEN v_res->>'error' = 'already_closed' THEN 'skipped' ELSE 'error' END,
    v_res->>'error', v_res->>'audit_id', NULL);
  RETURN v_res || jsonb_build_object('run_id', v_run);
END $$;

CREATE OR REPLACE FUNCTION night_audit_attach_pdf(p_audit_id text, p_path text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text;
BEGIN
  SELECT property_id INTO v_pid FROM night_audits WHERE id = p_audit_id;
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF auth.role() IS DISTINCT FROM 'service_role' THEN PERFORM ops__require_member(v_pid); END IF;
  IF p_path IS NULL OR split_part(p_path, '/', 1) <> v_pid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_path');
  END IF;
  UPDATE night_audits SET pdf_path = p_path, pdf_generated_at = now() WHERE id = p_audit_id;
  UPDATE night_audit_runs SET pdf_path = p_path
  WHERE id = (SELECT id FROM night_audit_runs WHERE audit_id = p_audit_id ORDER BY started_at DESC LIMIT 1);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ─── Regras de bloqueio pós-auditoria ───────────────────────────────
-- Bypass explícito para manutenção: SET LOCAL mh.night_audit_unlock = 'on'.

CREATE OR REPLACE FUNCTION night_audit__lock_message(p_closed date, p_what text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_what || ' em dia já auditado (até ' || to_char(p_closed, 'DD/MM/YYYY')
         || '). Bloqueado pela auditoria noturna.'
$$;

CREATE OR REPLACE FUNCTION night_audit__lock_reservations() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_closed date; v_tz text; v_out date; v_in date;
BEGIN
  IF current_setting('mh.night_audit_unlock', true) = 'on' THEN RETURN NEW; END IF;
  IF NOT COALESCE((SELECT lock_reopen_stays FROM night_audit_settings WHERE property_id = NEW.property_id), true) THEN
    RETURN NEW;
  END IF;
  v_closed := night_audit__closed_through(NEW.property_id);
  IF v_closed IS NULL THEN RETURN NEW; END IF;
  v_tz := ops__hotel_tz(NEW.property_id);
  v_out := LEAST(OLD.check_out_date, COALESCE((OLD.checked_out_at AT TIME ZONE v_tz)::date, OLD.check_out_date));
  v_in  := COALESCE((OLD.checked_in_at AT TIME ZONE v_tz)::date, OLD.check_in_date);

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'checked_out' AND v_out <= v_closed THEN
      RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Reabrir estadia encerrada')
        USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
    END IF;
    IF OLD.status IN ('no_show', 'cancelled') AND NEW.status IN ('tentative', 'confirmed', 'checked_in')
       AND OLD.check_in_date <= v_closed THEN
      RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Reativar reserva com chegada')
        USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
    END IF;
    IF OLD.status = 'checked_in' AND NEW.status IN ('tentative', 'confirmed') AND v_in <= v_closed THEN
      RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Desfazer check-in feito')
        USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
    END IF;
  END IF;

  IF NEW.check_in_date IS DISTINCT FROM OLD.check_in_date
     AND (NEW.check_in_date <= v_closed OR (OLD.check_in_date <= v_closed AND OLD.status IN ('checked_in', 'checked_out'))) THEN
    RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Alterar chegada')
      USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
  END IF;
  IF NEW.check_out_date IS DISTINCT FROM OLD.check_out_date
     AND (NEW.check_out_date <= v_closed OR OLD.check_out_date <= v_closed) THEN
    RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Alterar saída')
      USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_night_audit_lock_reservations ON reservations;
CREATE TRIGGER trg_night_audit_lock_reservations
  BEFORE UPDATE OF status, check_in_date, check_out_date ON reservations
  FOR EACH ROW EXECUTE FUNCTION night_audit__lock_reservations();

-- Lançamentos: proíbe retrodatar, estornar, editar ou apagar item de dia
-- já auditado. Diárias/taxas geradas pelo sistema (check-in tardio após o
-- fechamento) passam, mas ficam marcadas e aparecem como divergência.
CREATE OR REPLACE FUNCTION night_audit__lock_folio_items() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_closed date; v_tz text; v_day date;
BEGIN
  IF current_setting('mh.night_audit_unlock', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  v_pid := CASE WHEN TG_OP = 'DELETE' THEN OLD.property_id ELSE NEW.property_id END;
  IF NOT COALESCE((SELECT lock_closed_postings FROM night_audit_settings WHERE property_id = v_pid), true) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  v_closed := night_audit__closed_through(v_pid);
  IF v_closed IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  v_tz := ops__hotel_tz(v_pid);

  IF TG_OP = 'INSERT' THEN
    v_day := (NEW.posted_at AT TIME ZONE v_tz)::date;
    IF v_day <= v_closed THEN
      IF NEW.kind IN ('room', 'tax') THEN
        NEW.metadata := COALESCE(NEW.metadata, '{}'::jsonb)
          || jsonb_build_object('posted_after_audit', true, 'audit_closed_through', v_closed);
        RETURN NEW;
      END IF;
      RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Lançamento com data')
        USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
    END IF;
    RETURN NEW;
  END IF;

  v_day := (OLD.posted_at AT TIME ZONE v_tz)::date;
  IF TG_OP = 'DELETE' THEN
    -- Cascata (ex.: excluir a propriedade inteira) não é edição de lançamento.
    IF v_day <= v_closed AND pg_trigger_depth() <= 1 THEN
      RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Excluir lançamento')
        USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
    END IF;
    RETURN OLD;
  END IF;

  IF v_day <= v_closed AND (
       NEW.voided IS DISTINCT FROM OLD.voided OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
    OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.posted_at IS DISTINCT FROM OLD.posted_at) THEN
    RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Estornar ou editar lançamento')
      USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
  END IF;
  IF (NEW.posted_at AT TIME ZONE v_tz)::date <= v_closed AND NEW.posted_at IS DISTINCT FROM OLD.posted_at THEN
    RAISE EXCEPTION '%', night_audit__lock_message(v_closed, 'Retrodatar lançamento')
      USING ERRCODE = 'P0001', HINT = 'night_audit_locked';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_night_audit_lock_folio_items ON folio_items;
CREATE TRIGGER trg_night_audit_lock_folio_items
  BEFORE INSERT OR UPDATE OR DELETE ON folio_items
  FOR EACH ROW EXECUTE FUNCTION night_audit__lock_folio_items();

-- Para a UI explicar transições indisponíveis (reservations/[id]).
CREATE OR REPLACE FUNCTION night_audit_lock_status(p_reservation_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r reservations%ROWTYPE; v_closed date; v_s jsonb; v_reasons jsonb := '[]'::jsonb; v_tz text;
BEGIN
  SELECT * INTO r FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  PERFORM ops__require_member(r.property_id);
  v_closed := night_audit__closed_through(r.property_id);
  v_s := night_audit__settings(r.property_id);
  v_tz := ops__hotel_tz(r.property_id);
  IF v_closed IS NOT NULL AND (v_s->>'lock_reopen_stays')::boolean THEN
    IF r.status = 'checked_out'
       AND LEAST(r.check_out_date, COALESCE((r.checked_out_at AT TIME ZONE v_tz)::date, r.check_out_date)) <= v_closed THEN
      v_reasons := v_reasons || jsonb_build_object('action', 'reopen', 'message', night_audit__lock_message(v_closed, 'Reabrir estadia encerrada'));
    END IF;
    IF r.status = 'checked_in' AND COALESCE((r.checked_in_at AT TIME ZONE v_tz)::date, r.check_in_date) <= v_closed THEN
      v_reasons := v_reasons || jsonb_build_object('action', 'revert_check_in', 'message', night_audit__lock_message(v_closed, 'Desfazer check-in feito'));
      v_reasons := v_reasons || jsonb_build_object('action', 'change_check_in', 'message', night_audit__lock_message(v_closed, 'Alterar chegada'));
    END IF;
    IF r.status IN ('no_show', 'cancelled') AND r.check_in_date <= v_closed THEN
      v_reasons := v_reasons || jsonb_build_object('action', 'reactivate', 'message', night_audit__lock_message(v_closed, 'Reativar reserva com chegada'));
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'closed_through', v_closed,
    'locked', jsonb_array_length(v_reasons) > 0, 'reasons', v_reasons);
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §2 City ledger (contas a faturar)
-- ═══════════════════════════════════════════════════════════════════
-- 050 gravava posted_by = auth.uid()::text (não é um profiles.id → FK) e
-- aceitava qualquer membro. Reescritas com a mesma assinatura.

CREATE OR REPLACE FUNCTION city_ledger__settle_fifo(p_account_id text, p_credit numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_left numeric := p_credit; v_item record; v_open numeric;
BEGIN
  FOR v_item IN
    SELECT id, amount, COALESCE((metadata->>'paid_amount')::numeric, 0) AS paid
    FROM city_ledger_items
    WHERE account_id = p_account_id AND amount > 0 AND paid_at IS NULL
    ORDER BY due_date NULLS LAST, posted_at
  LOOP
    EXIT WHEN v_left <= 0.009;
    v_open := v_item.amount - v_item.paid;
    IF v_left >= v_open - 0.009 THEN
      UPDATE city_ledger_items SET paid_at = now(),
        metadata = metadata || jsonb_build_object('paid_amount', v_item.amount)
      WHERE id = v_item.id;
      v_left := v_left - v_open;
    ELSE
      UPDATE city_ledger_items
      SET metadata = metadata || jsonb_build_object('paid_amount', v_item.paid + v_left)
      WHERE id = v_item.id;
      v_left := 0;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION city_ledger_post_charge(
  p_account_id text, p_amount numeric, p_description text,
  p_source_kind text DEFAULT 'manual_charge', p_source_folio_id text DEFAULT NULL,
  p_due_date date DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_acc city_ledger_accounts%ROWTYPE; v_actor text; v_amount numeric; v_item text; v_new numeric;
BEGIN
  SELECT * INTO v_acc FROM city_ledger_accounts WHERE id = p_account_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'account_not_found'); END IF;
  v_actor := ops__require_manager(v_acc.property_id);

  IF p_source_kind NOT IN ('manual_charge', 'payment', 'adjustment') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_source_kind');
  END IF;
  IF p_amount IS NULL OR p_amount = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount'); END IF;
  IF NULLIF(trim(COALESCE(p_description, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'description_required');
  END IF;

  v_amount := CASE p_source_kind WHEN 'payment' THEN -abs(p_amount)
                                 WHEN 'manual_charge' THEN abs(p_amount) ELSE p_amount END;
  IF v_amount > 0 AND v_acc.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'account_not_active');
  END IF;
  v_new := v_acc.current_balance + v_amount;
  IF v_amount > 0 AND v_acc.credit_limit > 0 AND v_new > v_acc.credit_limit THEN
    RETURN jsonb_build_object('ok', false, 'error', 'credit_limit_exceeded',
      'credit_limit', v_acc.credit_limit, 'new_balance', v_new);
  END IF;

  v_item := ops__new_id('cli');
  INSERT INTO city_ledger_items (id, account_id, property_id, source_kind, source_folio_id,
    description, amount, due_date, paid_at, posted_by)
  VALUES (v_item, p_account_id, v_acc.property_id, p_source_kind, p_source_folio_id,
    trim(p_description), v_amount,
    CASE WHEN v_amount > 0 THEN COALESCE(p_due_date, CURRENT_DATE + v_acc.payment_terms_days) END,
    CASE WHEN p_source_kind = 'payment' THEN now() END, v_actor);

  UPDATE city_ledger_accounts SET current_balance = v_new, updated_at = now() WHERE id = p_account_id;
  IF v_amount < 0 THEN PERFORM city_ledger__settle_fifo(p_account_id, -v_amount); END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('city_ledger.posted', 'finance-intel', v_acc.property_id, v_actor, 'city_ledger_account', p_account_id,
          jsonb_build_object('itemId', v_item, 'kind', p_source_kind, 'amount', v_amount));

  RETURN jsonb_build_object('ok', true, 'item_id', v_item, 'new_balance', v_new);
END $$;

CREATE OR REPLACE FUNCTION city_ledger_transfer_folio(
  p_folio_id text, p_account_id text, p_due_date date DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_folio folios%ROWTYPE; v_acc city_ledger_accounts%ROWTYPE; v_actor text;
  v_res reservations%ROWTYPE; v_guest text; v_item text; v_fi text; v_balance numeric; v_close boolean;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found'); END IF;
  SELECT * INTO v_acc FROM city_ledger_accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'account_not_found'); END IF;
  IF v_folio.property_id <> v_acc.property_id THEN RETURN jsonb_build_object('ok', false, 'error', 'cross_property'); END IF;
  v_actor := ops__require_manager(v_folio.property_id);
  IF v_acc.status <> 'active' THEN RETURN jsonb_build_object('ok', false, 'error', 'account_not_active'); END IF;

  v_balance := v_folio.balance;
  IF v_balance IS NULL OR v_balance <= 0.009 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_balance_to_transfer');
  END IF;
  IF v_acc.credit_limit > 0 AND v_acc.current_balance + v_balance > v_acc.credit_limit THEN
    RETURN jsonb_build_object('ok', false, 'error', 'credit_limit_exceeded',
      'credit_limit', v_acc.credit_limit, 'new_balance', v_acc.current_balance + v_balance);
  END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v_folio.reservation_id;
  SELECT full_name INTO v_guest FROM hotel_guests WHERE id = COALESCE(v_folio.primary_guest_id, v_res.primary_guest_id);

  v_item := ops__new_id('cli');
  v_fi := ops__new_id('fi-cl');

  INSERT INTO city_ledger_items (id, account_id, property_id, source_kind, source_folio_id,
    source_reservation_id, description, amount, due_date, posted_by, metadata)
  VALUES (v_item, p_account_id, v_folio.property_id, 'folio_transfer', p_folio_id, v_folio.reservation_id,
    'Folio ' || COALESCE(v_res.confirmation_code, p_folio_id) || COALESCE(' · ' || v_guest, ''),
    v_balance, COALESCE(p_due_date, CURRENT_DATE + v_acc.payment_terms_days), v_actor,
    jsonb_build_object('folio_item_id', v_fi));

  UPDATE city_ledger_accounts SET current_balance = current_balance + v_balance, updated_at = now()
  WHERE id = p_account_id;

  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity,
    unit_price, amount, payment_method, reference, fiscal_status, posted_by, metadata)
  VALUES (v_fi, p_folio_id, v_folio.property_id, 'payment', now(),
    'Faturado para ' || v_acc.name, 1, v_balance, -v_balance, 'other',
    'CL:' || p_account_id, 'not_applicable', v_actor,
    jsonb_build_object('city_ledger_account_id', p_account_id, 'city_ledger_item_id', v_item));

  v_close := v_res.id IS NULL OR v_res.status IN ('checked_out', 'cancelled', 'no_show');
  UPDATE folios SET total_payments = total_payments + v_balance, balance = balance - v_balance,
    status = CASE WHEN v_close THEN 'closed' ELSE status END,
    closed_at = CASE WHEN v_close THEN now() ELSE closed_at END,
    updated_at = now()
  WHERE id = p_folio_id;

  IF v_res.id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM folios WHERE reservation_id = v_res.id AND balance > 0.009) THEN
    UPDATE reservations SET payment_status = 'paid', updated_at = now() WHERE id = v_res.id;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('city_ledger.folio_transferred', 'finance-intel', v_folio.property_id, v_actor, 'folio', p_folio_id,
          jsonb_build_object('accountId', p_account_id, 'itemId', v_item, 'amount', v_balance));

  RETURN jsonb_build_object('ok', true, 'item_id', v_item, 'transferred_amount', v_balance);
END $$;

CREATE OR REPLACE FUNCTION city_ledger_account_save(p_property_id text, p_account jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_id text := NULLIF(p_account->>'id', ''); v_name text := NULLIF(trim(COALESCE(p_account->>'name', '')), '');
BEGIN
  v_actor := ops__require_manager(p_property_id);
  IF v_name IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'name_required'); END IF;
  IF COALESCE(p_account->>'account_kind', 'company') NOT IN ('company', 'agency', 'corporate_event', 'group', 'other') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  IF v_id IS NULL THEN
    v_id := ops__new_id('cla');
    INSERT INTO city_ledger_accounts (id, property_id, account_kind, name, legal_name, document_type,
      document_number, email, phone, city, state, payment_terms_days, credit_limit, notes)
    VALUES (v_id, p_property_id, COALESCE(p_account->>'account_kind', 'company'), v_name,
      NULLIF(p_account->>'legal_name', ''), CASE WHEN NULLIF(p_account->>'document_number', '') IS NOT NULL THEN 'cnpj' END,
      NULLIF(p_account->>'document_number', ''), NULLIF(p_account->>'email', ''), NULLIF(p_account->>'phone', ''),
      NULLIF(p_account->>'city', ''), NULLIF(p_account->>'state', ''),
      COALESCE(NULLIF(p_account->>'payment_terms_days', '')::int, 30),
      COALESCE(NULLIF(p_account->>'credit_limit', '')::numeric, 0), NULLIF(p_account->>'notes', ''));
  ELSE
    UPDATE city_ledger_accounts SET
      account_kind = COALESCE(p_account->>'account_kind', account_kind), name = v_name,
      legal_name = NULLIF(p_account->>'legal_name', ''), document_number = NULLIF(p_account->>'document_number', ''),
      email = NULLIF(p_account->>'email', ''), phone = NULLIF(p_account->>'phone', ''),
      payment_terms_days = COALESCE(NULLIF(p_account->>'payment_terms_days', '')::int, payment_terms_days),
      credit_limit = COALESCE(NULLIF(p_account->>'credit_limit', '')::numeric, credit_limit),
      status = COALESCE(NULLIF(p_account->>'status', ''), status),
      notes = NULLIF(p_account->>'notes', ''), updated_at = now()
    WHERE id = v_id AND property_id = p_property_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'account_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION city_ledger_overview(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object(
    'ok', true,
    'can_manage', ops__is_manager(p_property_id),
    'accounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'legal_name', a.legal_name, 'account_kind', a.account_kind,
        'document_number', a.document_number, 'email', a.email, 'phone', a.phone,
        'payment_terms_days', a.payment_terms_days, 'credit_limit', a.credit_limit,
        'current_balance', a.current_balance, 'status', a.status, 'notes', a.notes,
        'overdue', COALESCE((SELECT SUM(i.amount - COALESCE((i.metadata->>'paid_amount')::numeric, 0))
                             FROM city_ledger_items i WHERE i.account_id = a.id AND i.amount > 0
                               AND i.paid_at IS NULL AND i.due_date < CURRENT_DATE), 0),
        'next_due', (SELECT MIN(i.due_date) FROM city_ledger_items i WHERE i.account_id = a.id
                       AND i.amount > 0 AND i.paid_at IS NULL),
        'last_activity', (SELECT MAX(i.posted_at) FROM city_ledger_items i WHERE i.account_id = a.id))
        ORDER BY a.current_balance DESC, a.name)
      FROM city_ledger_accounts a WHERE a.property_id = p_property_id), '[]'::jsonb),
    'aging', (
      SELECT jsonb_build_object(
        'current', COALESCE(SUM(open_amt) FILTER (WHERE due_date >= CURRENT_DATE OR due_date IS NULL), 0),
        'd1_30',   COALESCE(SUM(open_amt) FILTER (WHERE due_date < CURRENT_DATE AND due_date >= CURRENT_DATE - 30), 0),
        'd31_60',  COALESCE(SUM(open_amt) FILTER (WHERE due_date < CURRENT_DATE - 30 AND due_date >= CURRENT_DATE - 60), 0),
        'd60_plus',COALESCE(SUM(open_amt) FILTER (WHERE due_date < CURRENT_DATE - 60), 0))
      FROM (SELECT i.due_date, i.amount - COALESCE((i.metadata->>'paid_amount')::numeric, 0) AS open_amt
            FROM city_ledger_items i WHERE i.property_id = p_property_id AND i.amount > 0 AND i.paid_at IS NULL) o),
    'transferable', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'folio_id', f.id, 'balance', f.balance, 'reservation_id', r.id,
        'confirmation_code', r.confirmation_code, 'status', r.status,
        'check_in_date', r.check_in_date, 'check_out_date', r.check_out_date,
        'guest_name', g.full_name, 'corporate_account_id', r.corporate_account_id)
        ORDER BY r.check_out_date DESC)
      FROM folios f
      JOIN reservations r ON r.id = f.reservation_id
      LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
      WHERE f.property_id = p_property_id AND f.status = 'open' AND f.balance > 0.009
        AND r.status IN ('checked_in', 'checked_out')), '[]'::jsonb)
  );
END $$;

CREATE OR REPLACE FUNCTION city_ledger_account_detail(p_account_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_acc city_ledger_accounts%ROWTYPE;
BEGIN
  SELECT * INTO v_acc FROM city_ledger_accounts WHERE id = p_account_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'account_not_found'); END IF;
  PERFORM ops__require_member(v_acc.property_id);
  RETURN jsonb_build_object('ok', true, 'account', to_jsonb(v_acc),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'source_kind', i.source_kind, 'description', i.description, 'amount', i.amount,
        'due_date', i.due_date, 'paid_at', i.paid_at, 'posted_at', i.posted_at,
        'paid_amount', COALESCE((i.metadata->>'paid_amount')::numeric, 0),
        'confirmation_code', r.confirmation_code, 'reservation_id', i.source_reservation_id,
        'posted_by_name', p.name) ORDER BY i.posted_at DESC)
      FROM city_ledger_items i
      LEFT JOIN reservations r ON r.id = i.source_reservation_id
      LEFT JOIN profiles p ON p.id = i.posted_by
      WHERE i.account_id = p_account_id), '[]'::jsonb));
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §3 Pacotes — prévia de reservas elegíveis ao desconto automático
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION package_eligible_reservations(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object('ok', true, 'reservations', COALESCE((
    SELECT jsonb_agg(row ORDER BY row->>'check_in_date') FROM (
      SELECT jsonb_build_object(
        'reservation_id', r.id, 'confirmation_code', r.confirmation_code, 'status', r.status,
        'check_in_date', r.check_in_date, 'check_out_date', r.check_out_date, 'nights', r.nights,
        'total_amount', r.total_amount, 'guest_name', g.full_name,
        'package_id', pk.id, 'package_name', pk.name, 'package_code', pk.code,
        'discount', pk.discount) AS row
      FROM reservations r
      LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
      CROSS JOIN LATERAL (
        SELECT pd.id, pd.name, pd.code,
          round(CASE WHEN pd.discount_type = 'percent' THEN r.total_amount * pd.discount_value / 100
                     WHEN pd.discount_type = 'fixed' THEN LEAST(pd.discount_value, r.total_amount)
                     ELSE r.total_amount * pd.discount_value / NULLIF(r.nights, 0) END, 2) AS discount
        FROM package_deals pd
        WHERE pd.property_id = r.property_id AND pd.active AND pd.auto_apply
          AND r.nights >= pd.min_nights AND (pd.max_nights IS NULL OR r.nights <= pd.max_nights)
          AND (pd.valid_from IS NULL OR r.check_in_date >= pd.valid_from)
          AND (pd.valid_to IS NULL OR r.check_in_date <= pd.valid_to)
        ORDER BY 4 DESC NULLS LAST LIMIT 1
      ) pk
      WHERE r.property_id = p_property_id AND r.package_deal_id IS NULL
        AND r.status IN ('tentative', 'confirmed')
        AND r.check_in_date >= ops__local_date(p_property_id)
        AND r.total_amount > 0
      LIMIT 50) x), '[]'::jsonb));
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §4 Manutenção preventiva — equipamentos, planos e histórico
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS maintenance_equipment (
  id            text PRIMARY KEY,
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name          text NOT NULL,
  category      text NOT NULL DEFAULT 'other'
                CHECK (category IN ('hvac', 'electrical', 'plumbing', 'pool', 'kitchen', 'elevator',
                                    'safety', 'laundry', 'it', 'vehicle', 'other')),
  location      text,
  room_id       text REFERENCES rooms(id) ON DELETE SET NULL,
  brand         text,
  model         text,
  serial_number text,
  installed_at  date,
  warranty_until date,
  supplier_id   text REFERENCES suppliers(id) ON DELETE SET NULL,
  notes         text,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_maintenance_equipment_property ON maintenance_equipment(property_id) WHERE active;
ALTER TABLE maintenance_equipment ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maintenance_equipment_read ON maintenance_equipment;
CREATE POLICY maintenance_equipment_read ON maintenance_equipment
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

ALTER TABLE preventive_maintenance
  ADD COLUMN IF NOT EXISTS equipment_id text REFERENCES maintenance_equipment(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS checklist text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS estimated_cost numeric(12,2),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS preventive_maintenance_logs (
  id           text PRIMARY KEY,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  plan_id      text REFERENCES preventive_maintenance(id) ON DELETE SET NULL,
  equipment_id text REFERENCES maintenance_equipment(id) ON DELETE SET NULL,
  kind         text NOT NULL DEFAULT 'preventive' CHECK (kind IN ('preventive', 'corrective', 'inspection')),
  done_at      timestamptz NOT NULL DEFAULT now(),
  done_by      text REFERENCES profiles(id) ON DELETE SET NULL,
  supplier_id  text REFERENCES suppliers(id) ON DELETE SET NULL,
  supplier_name text,
  cost         numeric(12,2) NOT NULL DEFAULT 0,
  notes        text,
  ticket_id    text REFERENCES maintenance_tickets(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pm_logs_equipment ON preventive_maintenance_logs(equipment_id, done_at DESC);
CREATE INDEX IF NOT EXISTS idx_pm_logs_plan ON preventive_maintenance_logs(plan_id, done_at DESC);
ALTER TABLE preventive_maintenance_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pm_logs_read ON preventive_maintenance_logs;
CREATE POLICY pm_logs_read ON preventive_maintenance_logs
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE OR REPLACE FUNCTION preventive_overview(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_today date;
BEGIN
  PERFORM ops__require_member(p_property_id);
  v_today := ops__local_date(p_property_id);
  RETURN jsonb_build_object(
    'ok', true, 'today', v_today, 'can_manage', ops__is_manager(p_property_id),
    'plans', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pm.id, 'name', pm.name, 'area', pm.area, 'type', pm.type, 'frequency_days', pm.frequency_days,
        'last_done', pm.last_done, 'next_due', pm.next_due, 'supplier_id', pm.supplier_id,
        'supplier_name', COALESCE(s.name, pm.supplier_name), 'notes', pm.notes,
        'equipment_id', pm.equipment_id, 'equipment_name', e.name, 'checklist', pm.checklist,
        'estimated_cost', pm.estimated_cost,
        'days_left', (pm.next_due AT TIME ZONE ops__hotel_tz(p_property_id))::date - v_today)
        ORDER BY pm.next_due)
      FROM preventive_maintenance pm
      LEFT JOIN maintenance_equipment e ON e.id = pm.equipment_id
      LEFT JOIN suppliers s ON s.id = pm.supplier_id
      WHERE pm.property_id = p_property_id AND pm.active), '[]'::jsonb),
    'equipment', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'category', e.category, 'location', e.location,
        'room_id', e.room_id, 'room_number', rm.number, 'brand', e.brand, 'model', e.model,
        'serial_number', e.serial_number, 'installed_at', e.installed_at,
        'warranty_until', e.warranty_until, 'supplier_id', e.supplier_id, 'supplier_name', s.name,
        'notes', e.notes,
        'plans_count', (SELECT COUNT(*) FROM preventive_maintenance pm WHERE pm.equipment_id = e.id AND pm.active),
        'last_service', (SELECT MAX(l.done_at) FROM preventive_maintenance_logs l WHERE l.equipment_id = e.id),
        'total_cost', COALESCE((SELECT SUM(l.cost) FROM preventive_maintenance_logs l WHERE l.equipment_id = e.id), 0))
        ORDER BY e.name)
      FROM maintenance_equipment e
      LEFT JOIN rooms rm ON rm.id = e.room_id
      LEFT JOIN suppliers s ON s.id = e.supplier_id
      WHERE e.property_id = p_property_id AND e.active), '[]'::jsonb),
    'recent_logs', COALESCE((
      SELECT jsonb_agg(row ORDER BY row->>'done_at' DESC) FROM (
        SELECT jsonb_build_object('id', l.id, 'kind', l.kind, 'done_at', l.done_at, 'cost', l.cost,
          'notes', l.notes, 'plan_name', pm.name, 'equipment_name', e.name,
          'done_by_name', p.name, 'supplier_name', COALESCE(s.name, l.supplier_name)) AS row
        FROM preventive_maintenance_logs l
        LEFT JOIN preventive_maintenance pm ON pm.id = l.plan_id
        LEFT JOIN maintenance_equipment e ON e.id = l.equipment_id
        LEFT JOIN profiles p ON p.id = l.done_by
        LEFT JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.property_id = p_property_id ORDER BY l.done_at DESC LIMIT 20) x), '[]'::jsonb),
    'suppliers', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) ORDER BY s.name)
                           FROM suppliers s WHERE s.property_id = p_property_id), '[]'::jsonb),
    'rooms', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number) ORDER BY r.number)
                       FROM rooms r WHERE r.property_id = p_property_id AND r.active), '[]'::jsonb)
  );
END $$;

CREATE OR REPLACE FUNCTION preventive_plan_save(p_property_id text, p_plan jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text; v_id text := NULLIF(p_plan->>'id', ''); v_freq int; v_last timestamptz; v_next timestamptz;
  v_name text := NULLIF(trim(COALESCE(p_plan->>'name', '')), '');
BEGIN
  v_actor := ops__require_manager(p_property_id);
  v_freq := NULLIF(p_plan->>'frequency_days', '')::int;
  IF v_name IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'name_required'); END IF;
  IF v_freq IS NULL OR v_freq < 1 OR v_freq > 3650 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_frequency'); END IF;
  v_last := NULLIF(p_plan->>'last_done', '')::timestamptz;
  v_next := COALESCE(NULLIF(p_plan->>'next_due', '')::timestamptz,
                     COALESCE(v_last, now()) + make_interval(days => v_freq));
  IF NULLIF(p_plan->>'equipment_id', '') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM maintenance_equipment WHERE id = p_plan->>'equipment_id' AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'equipment_not_found');
  END IF;

  IF v_id IS NULL THEN
    v_id := ops__new_id('pm');
    INSERT INTO preventive_maintenance (id, property_id, name, area, type, frequency_days, last_done, next_due,
      supplier_id, supplier_name, notes, equipment_id, checklist, estimated_cost)
    VALUES (v_id, p_property_id, v_name, NULLIF(p_plan->>'area', ''), NULLIF(p_plan->>'type', ''), v_freq, v_last, v_next,
      NULLIF(p_plan->>'supplier_id', ''), (SELECT name FROM suppliers WHERE id = NULLIF(p_plan->>'supplier_id', '')),
      NULLIF(p_plan->>'notes', ''), NULLIF(p_plan->>'equipment_id', ''),
      COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_plan->'checklist', '[]'::jsonb))), '{}'),
      NULLIF(p_plan->>'estimated_cost', '')::numeric);
  ELSE
    UPDATE preventive_maintenance SET name = v_name, area = NULLIF(p_plan->>'area', ''),
      type = NULLIF(p_plan->>'type', ''), frequency_days = v_freq, next_due = v_next,
      supplier_id = NULLIF(p_plan->>'supplier_id', ''),
      supplier_name = (SELECT name FROM suppliers WHERE id = NULLIF(p_plan->>'supplier_id', '')),
      notes = NULLIF(p_plan->>'notes', ''), equipment_id = NULLIF(p_plan->>'equipment_id', ''),
      checklist = COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_plan->'checklist', '[]'::jsonb))), '{}'),
      estimated_cost = NULLIF(p_plan->>'estimated_cost', '')::numeric, updated_at = now()
    WHERE id = v_id AND property_id = p_property_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'plan_not_found'); END IF;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('preventive.saved', 'operations', p_property_id, v_actor, 'preventive', v_id, p_plan);
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION preventive_plan_delete(p_plan_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_actor text;
BEGIN
  SELECT property_id INTO v_pid FROM preventive_maintenance WHERE id = p_plan_id;
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'plan_not_found'); END IF;
  v_actor := ops__require_manager(v_pid);
  -- Desativa (mantém o histórico de execuções apontando para o plano).
  UPDATE preventive_maintenance SET active = false, updated_at = now() WHERE id = p_plan_id;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('preventive.archived', 'operations', v_pid, v_actor, 'preventive', p_plan_id, '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION preventive_plan_complete(
  p_plan_id text, p_done_at timestamptz DEFAULT now(), p_cost numeric DEFAULT 0,
  p_notes text DEFAULT NULL, p_supplier_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_plan preventive_maintenance%ROWTYPE; v_actor text; v_log text; v_next timestamptz;
BEGIN
  SELECT * INTO v_plan FROM preventive_maintenance WHERE id = p_plan_id AND active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'plan_not_found'); END IF;
  v_actor := ops__require_member(v_plan.property_id);
  IF p_done_at > now() + interval '1 hour' THEN RETURN jsonb_build_object('ok', false, 'error', 'future_date'); END IF;
  IF COALESCE(p_cost, 0) < 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_cost'); END IF;

  v_log := ops__new_id('pml');
  INSERT INTO preventive_maintenance_logs (id, property_id, plan_id, equipment_id, kind, done_at, done_by,
    supplier_id, supplier_name, cost, notes)
  VALUES (v_log, v_plan.property_id, p_plan_id, v_plan.equipment_id, 'preventive', COALESCE(p_done_at, now()), v_actor,
    COALESCE(NULLIF(p_supplier_id, ''), v_plan.supplier_id),
    (SELECT name FROM suppliers WHERE id = COALESCE(NULLIF(p_supplier_id, ''), v_plan.supplier_id)),
    COALESCE(p_cost, 0), NULLIF(trim(COALESCE(p_notes, '')), ''));

  v_next := COALESCE(p_done_at, now()) + make_interval(days => v_plan.frequency_days);
  UPDATE preventive_maintenance SET last_done = COALESCE(p_done_at, now()), next_due = v_next, updated_at = now()
  WHERE id = p_plan_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('preventive.completed', 'operations', v_plan.property_id, v_actor, 'preventive', p_plan_id,
          jsonb_build_object('logId', v_log, 'cost', COALESCE(p_cost, 0), 'nextDue', v_next));
  RETURN jsonb_build_object('ok', true, 'log_id', v_log, 'next_due', v_next);
END $$;

CREATE OR REPLACE FUNCTION maintenance_equipment_save(p_property_id text, p_equipment jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_id text := NULLIF(p_equipment->>'id', ''); v_name text := NULLIF(trim(COALESCE(p_equipment->>'name', '')), '');
BEGIN
  v_actor := ops__require_manager(p_property_id);
  IF v_name IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'name_required'); END IF;
  IF COALESCE(p_equipment->>'category', 'other') NOT IN ('hvac', 'electrical', 'plumbing', 'pool', 'kitchen',
       'elevator', 'safety', 'laundry', 'it', 'vehicle', 'other') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_category');
  END IF;
  IF v_id IS NULL THEN
    v_id := ops__new_id('eq');
    INSERT INTO maintenance_equipment (id, property_id, name, category, location, room_id, brand, model,
      serial_number, installed_at, warranty_until, supplier_id, notes)
    VALUES (v_id, p_property_id, v_name, COALESCE(p_equipment->>'category', 'other'),
      NULLIF(p_equipment->>'location', ''), NULLIF(p_equipment->>'room_id', ''), NULLIF(p_equipment->>'brand', ''),
      NULLIF(p_equipment->>'model', ''), NULLIF(p_equipment->>'serial_number', ''),
      NULLIF(p_equipment->>'installed_at', '')::date, NULLIF(p_equipment->>'warranty_until', '')::date,
      NULLIF(p_equipment->>'supplier_id', ''), NULLIF(p_equipment->>'notes', ''));
  ELSE
    UPDATE maintenance_equipment SET name = v_name, category = COALESCE(p_equipment->>'category', category),
      location = NULLIF(p_equipment->>'location', ''), room_id = NULLIF(p_equipment->>'room_id', ''),
      brand = NULLIF(p_equipment->>'brand', ''), model = NULLIF(p_equipment->>'model', ''),
      serial_number = NULLIF(p_equipment->>'serial_number', ''),
      installed_at = NULLIF(p_equipment->>'installed_at', '')::date,
      warranty_until = NULLIF(p_equipment->>'warranty_until', '')::date,
      supplier_id = NULLIF(p_equipment->>'supplier_id', ''), notes = NULLIF(p_equipment->>'notes', ''),
      updated_at = now()
    WHERE id = v_id AND property_id = p_property_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'equipment_not_found'); END IF;
  END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('equipment.saved', 'operations', p_property_id, v_actor, 'equipment', v_id, p_equipment);
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE OR REPLACE FUNCTION maintenance_equipment_archive(p_equipment_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_actor text;
BEGIN
  SELECT property_id INTO v_pid FROM maintenance_equipment WHERE id = p_equipment_id;
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'equipment_not_found'); END IF;
  v_actor := ops__require_manager(v_pid);
  UPDATE maintenance_equipment SET active = false, updated_at = now() WHERE id = p_equipment_id;
  UPDATE preventive_maintenance SET active = false, updated_at = now() WHERE equipment_id = p_equipment_id;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('equipment.archived', 'operations', v_pid, v_actor, 'equipment', p_equipment_id, '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION maintenance_equipment_history(p_equipment_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text;
BEGIN
  SELECT property_id INTO v_pid FROM maintenance_equipment WHERE id = p_equipment_id;
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'equipment_not_found'); END IF;
  PERFORM ops__require_member(v_pid);
  RETURN jsonb_build_object('ok', true,
    'logs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'done_at', l.done_at, 'cost', l.cost,
        'notes', l.notes, 'plan_name', pm.name, 'done_by_name', p.name,
        'supplier_name', COALESCE(s.name, l.supplier_name), 'ticket_id', l.ticket_id) ORDER BY l.done_at DESC)
      FROM preventive_maintenance_logs l
      LEFT JOIN preventive_maintenance pm ON pm.id = l.plan_id
      LEFT JOIN profiles p ON p.id = l.done_by
      LEFT JOIN suppliers s ON s.id = l.supplier_id
      WHERE l.equipment_id = p_equipment_id), '[]'::jsonb),
    'tickets', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status,
        'priority', t.priority, 'created_at', t.created_at, 'resolved_at', t.resolved_at) ORDER BY t.created_at DESC)
      FROM maintenance_tickets t
      WHERE t.property_id = v_pid AND t.area IS NOT NULL
        AND t.area = (SELECT COALESCE(location, name) FROM maintenance_equipment WHERE id = p_equipment_id)), '[]'::jsonb));
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §5 Ponto eletrônico (REP-P · Portaria MTP 671/2021)
-- ═══════════════════════════════════════════════════════════════════
-- Marcação imutável com NSR sequencial por propriedade e hash SHA-256
-- encadeado (cada registro inclui o hash do anterior). Correções viram
-- marcações novas com source = 'manual' e justificativa — nada é editado.

ALTER TABLE time_clock_entries
  ADD COLUMN IF NOT EXISTS nsr bigint,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'mobile', 'manual', 'kiosk')),
  ADD COLUMN IF NOT EXISTS hash text,
  ADD COLUMN IF NOT EXISTS recorded_by text REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS justification text;
CREATE UNIQUE INDEX IF NOT EXISTS idx_clock_property_nsr ON time_clock_entries(property_id, nsr) WHERE nsr IS NOT NULL;

-- Cadastro do empregado para o ponto (CPF é exigido no AFD). Leitura só
-- de gestores e do próprio empregado.
CREATE TABLE IF NOT EXISTS time_clock_employees (
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  profile_id       text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  cpf              text,
  pis              text,
  admission_date   date,
  daily_minutes    integer NOT NULL DEFAULT 480 CHECK (daily_minutes BETWEEN 60 AND 720),
  break_minutes    integer NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 240),
  work_days        integer[] NOT NULL DEFAULT ARRAY[1,2,3,4,5,6],
  active           boolean NOT NULL DEFAULT true,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, profile_id)
);
ALTER TABLE time_clock_employees ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS time_clock_employees_read ON time_clock_employees;
CREATE POLICY time_clock_employees_read ON time_clock_employees FOR SELECT USING (
  staff_is_self(profile_id) OR EXISTS (
    SELECT 1 FROM property_memberships pm WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = time_clock_employees.property_id AND pm.role IN ('owner', 'manager')));

CREATE OR REPLACE FUNCTION time_clock__insert(
  p_property_id text, p_staff_id text, p_kind text, p_at timestamptz,
  p_source text, p_note text, p_justification text, p_recorded_by text,
  p_lat numeric DEFAULT NULL, p_lng numeric DEFAULT NULL
) RETURNS time_clock_entries LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_prev text; v_nsr bigint; v_row time_clock_entries; v_cpf text;
BEGIN
  -- Serializa a numeração por propriedade.
  PERFORM pg_advisory_xact_lock(hashtext('time_clock:' || p_property_id));
  SELECT COALESCE(MAX(nsr), 0) + 1 INTO v_nsr FROM time_clock_entries WHERE property_id = p_property_id;
  SELECT hash INTO v_prev FROM time_clock_entries WHERE property_id = p_property_id AND nsr = v_nsr - 1;
  SELECT cpf INTO v_cpf FROM time_clock_employees WHERE property_id = p_property_id AND profile_id = p_staff_id;

  INSERT INTO time_clock_entries (id, property_id, staff_id, kind, at, note, geo_lat, geo_lng,
    nsr, source, hash, recorded_by, justification)
  VALUES (ops__new_id('tc'), p_property_id, p_staff_id, p_kind, p_at, p_note, p_lat, p_lng,
    v_nsr, p_source,
    encode(extensions.digest(convert_to(
      COALESCE(v_prev, '') || '|' || v_nsr || '|' || to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
      || '|' || COALESCE(v_cpf, p_staff_id) || '|' || p_kind, 'UTF8'), 'sha256'), 'hex'),
    p_recorded_by, p_justification)
  RETURNING * INTO v_row;
  RETURN v_row;
END $$;

-- Marca o ponto do próprio usuário. Alterna entrada/saída automaticamente.
CREATE OR REPLACE FUNCTION time_clock_punch(
  p_property_id text, p_note text DEFAULT NULL, p_lat numeric DEFAULT NULL, p_lng numeric DEFAULT NULL,
  p_source text DEFAULT 'web'
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_me text; v_last time_clock_entries; v_kind text; v_row time_clock_entries; v_hotel record;
BEGIN
  v_me := ops__require_member(p_property_id);
  IF v_me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_profile'); END IF;
  SELECT * INTO v_last FROM time_clock_entries WHERE property_id = p_property_id AND staff_id = v_me
  ORDER BY at DESC LIMIT 1;
  IF v_last.id IS NOT NULL AND v_last.at > now() - interval '1 minute' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_soon');
  END IF;
  v_kind := CASE WHEN v_last.kind = 'clock_in' THEN 'clock_out' ELSE 'clock_in' END;
  v_row := time_clock__insert(p_property_id, v_me, v_kind, now(),
    CASE WHEN p_source IN ('web', 'mobile', 'kiosk') THEN p_source ELSE 'web' END,
    NULLIF(trim(COALESCE(p_note, '')), ''), NULL, v_me, p_lat, p_lng);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES (CASE WHEN v_kind = 'clock_in' THEN 'time.clock_in' ELSE 'time.clock_out' END, 'operations',
          p_property_id, v_me, 'time_clock', v_row.id, jsonb_build_object('nsr', v_row.nsr));

  SELECT COALESCE(h.legal_name, pr.name) AS legal_name, h.cnpj INTO v_hotel
  FROM properties pr LEFT JOIN hotels h ON h.property_id = pr.id WHERE pr.id = p_property_id;

  RETURN jsonb_build_object('ok', true, 'entry', to_jsonb(v_row),
    'receipt', jsonb_build_object(
      'nsr', v_row.nsr, 'at', v_row.at, 'kind', v_kind, 'hash', v_row.hash,
      'employer', v_hotel.legal_name, 'cnpj', v_hotel.cnpj,
      'employee', (SELECT name FROM profiles WHERE id = v_me),
      'cpf', (SELECT cpf FROM time_clock_employees WHERE property_id = p_property_id AND profile_id = v_me),
      'timezone', ops__hotel_tz(p_property_id)));
END $$;

CREATE OR REPLACE FUNCTION time_clock_status(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_me text; v_tz text; v_today date;
BEGIN
  v_me := ops__require_member(p_property_id);
  v_tz := ops__hotel_tz(p_property_id);
  v_today := ops__local_date(p_property_id);
  RETURN jsonb_build_object('ok', true, 'today', v_today, 'timezone', v_tz,
    'profile_id', v_me, 'name', (SELECT name FROM profiles WHERE id = v_me),
    'last', (SELECT to_jsonb(e) FROM time_clock_entries e WHERE e.property_id = p_property_id AND e.staff_id = v_me
             ORDER BY e.at DESC LIMIT 1),
    'entries_today', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.at,
                        'nsr', e.nsr, 'source', e.source, 'hash', e.hash) ORDER BY e.at)
                      FROM time_clock_entries e WHERE e.property_id = p_property_id AND e.staff_id = v_me
                        AND (e.at AT TIME ZONE v_tz)::date = v_today), '[]'::jsonb),
    'shift_today', (SELECT jsonb_build_object('starts_at', s.starts_at, 'ends_at', s.ends_at, 'role', s.role)
                    FROM staff_shifts s WHERE s.property_id = p_property_id AND s.staff_id = v_me
                      AND (s.starts_at AT TIME ZONE v_tz)::date = v_today AND s.status <> 'cancelled'
                    ORDER BY s.starts_at LIMIT 1));
END $$;

-- Espelho de ponto mensal (dia a dia). Empregado vê o seu; gestor vê todos.
CREATE OR REPLACE FUNCTION time_clock_mirror(p_property_id text, p_staff_id text, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_me text; v_tz text; v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_emp record; v_days jsonb; v_worked int; v_expected int;
BEGIN
  v_me := ops__require_member(p_property_id);
  IF p_staff_id IS DISTINCT FROM v_me AND NOT ops__is_manager(p_property_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_tz := ops__hotel_tz(p_property_id);
  SELECT COALESCE(e.daily_minutes, 480) AS daily_minutes, COALESCE(e.work_days, ARRAY[1,2,3,4,5,6]) AS work_days,
         e.cpf, e.pis, e.admission_date
  INTO v_emp FROM (SELECT 1) one
  LEFT JOIN time_clock_employees e ON e.property_id = p_property_id AND e.profile_id = p_staff_id;

  WITH days AS (
    SELECT d::date AS day FROM generate_series(v_from, v_to, interval '1 day') d
  ), marks AS (
    SELECT (e.at AT TIME ZONE v_tz)::date AS day, e.kind, e.at, e.nsr, e.source, e.justification,
           LEAD(e.at) OVER (PARTITION BY (e.at AT TIME ZONE v_tz)::date ORDER BY e.at) AS next_at,
           LEAD(e.kind) OVER (PARTITION BY (e.at AT TIME ZONE v_tz)::date ORDER BY e.at) AS next_kind
    FROM time_clock_entries e
    WHERE e.property_id = p_property_id AND e.staff_id = p_staff_id
      AND (e.at AT TIME ZONE v_tz)::date BETWEEN v_from AND v_to
  ), per_day AS (
    SELECT d.day,
      COALESCE(jsonb_agg(jsonb_build_object('kind', m.kind, 'at', m.at, 'time', to_char(m.at AT TIME ZONE v_tz, 'HH24:MI'),
        'nsr', m.nsr, 'source', m.source, 'justification', m.justification) ORDER BY m.at)
        FILTER (WHERE m.at IS NOT NULL), '[]'::jsonb) AS marks,
      COALESCE(SUM(EXTRACT(EPOCH FROM (m.next_at - m.at)) / 60)
        FILTER (WHERE m.kind = 'clock_in' AND m.next_kind = 'clock_out'), 0)::int AS worked,
      CASE WHEN EXTRACT(ISODOW FROM d.day)::int = ANY(v_emp.work_days) THEN v_emp.daily_minutes ELSE 0 END AS expected,
      COUNT(m.at) FILTER (WHERE m.at IS NOT NULL) % 2 = 1 AS incomplete
    FROM days d LEFT JOIN marks m ON m.day = d.day
    GROUP BY d.day
  )
  SELECT jsonb_agg(jsonb_build_object('day', day, 'marks', marks, 'worked_minutes', worked,
           'expected_minutes', CASE WHEN day < ops__local_date(p_property_id) THEN expected ELSE 0 END,
           'balance_minutes', CASE WHEN day < ops__local_date(p_property_id) THEN worked - expected ELSE worked END,
           'incomplete', incomplete) ORDER BY day),
         SUM(worked), SUM(CASE WHEN day < ops__local_date(p_property_id) THEN expected ELSE 0 END)
  INTO v_days, v_worked, v_expected FROM per_day;

  RETURN jsonb_build_object('ok', true, 'from', v_from, 'to', v_to, 'timezone', v_tz,
    'staff', jsonb_build_object('id', p_staff_id, 'name', (SELECT name FROM profiles WHERE id = p_staff_id),
      'cpf', v_emp.cpf, 'pis', v_emp.pis, 'admission_date', v_emp.admission_date,
      'daily_minutes', v_emp.daily_minutes),
    'employer', (SELECT jsonb_build_object('legal_name', COALESCE(h.legal_name, pr.name), 'cnpj', h.cnpj)
                 FROM properties pr LEFT JOIN hotels h ON h.property_id = pr.id WHERE pr.id = p_property_id),
    'days', COALESCE(v_days, '[]'::jsonb),
    'totals', jsonb_build_object('worked_minutes', COALESCE(v_worked, 0), 'expected_minutes', COALESCE(v_expected, 0),
      'balance_minutes', COALESCE(v_worked, 0) - COALESCE(v_expected, 0)));
END $$;

CREATE OR REPLACE FUNCTION time_clock_team(p_property_id text, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tz text; v_from date := date_trunc('month', p_month)::date;
        v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
BEGIN
  PERFORM ops__require_manager(p_property_id);
  v_tz := ops__hotel_tz(p_property_id);
  RETURN jsonb_build_object('ok', true, 'from', v_from, 'to', v_to,
    'team', COALESCE((
      SELECT jsonb_agg(row ORDER BY row->>'name') FROM (
        SELECT jsonb_build_object(
          'profile_id', p.id, 'name', p.name, 'staff_role', p.staff_role,
          'cpf', e.cpf, 'pis', e.pis, 'admission_date', e.admission_date,
          'daily_minutes', COALESCE(e.daily_minutes, 480), 'registered', e.profile_id IS NOT NULL,
          'marks', (SELECT COUNT(*) FROM time_clock_entries t WHERE t.property_id = p_property_id AND t.staff_id = p.id
                      AND (t.at AT TIME ZONE v_tz)::date BETWEEN v_from AND v_to),
          'manual_marks', (SELECT COUNT(*) FROM time_clock_entries t WHERE t.property_id = p_property_id AND t.staff_id = p.id
                      AND t.source = 'manual' AND (t.at AT TIME ZONE v_tz)::date BETWEEN v_from AND v_to),
          'last_at', (SELECT MAX(t.at) FROM time_clock_entries t WHERE t.property_id = p_property_id AND t.staff_id = p.id),
          'on_duty', (SELECT t.kind = 'clock_in' FROM time_clock_entries t WHERE t.property_id = p_property_id
                        AND t.staff_id = p.id ORDER BY t.at DESC LIMIT 1)) AS row
        FROM profiles p
        LEFT JOIN time_clock_employees e ON e.property_id = p_property_id AND e.profile_id = p.id
        WHERE p.property_id = p_property_id AND COALESCE(p.active, true) AND p.role IN ('staff', 'manager')
      ) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION time_clock_employee_save(p_property_id text, p_profile_id text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_cpf text := regexp_replace(COALESCE(p_data->>'cpf', ''), '\D', '', 'g');
BEGIN
  v_actor := ops__require_manager(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_profile_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;
  IF v_cpf <> '' AND length(v_cpf) <> 11 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_cpf'); END IF;
  INSERT INTO time_clock_employees (property_id, profile_id, cpf, pis, admission_date, daily_minutes, break_minutes)
  VALUES (p_property_id, p_profile_id, NULLIF(v_cpf, ''), NULLIF(regexp_replace(COALESCE(p_data->>'pis', ''), '\D', '', 'g'), ''),
          NULLIF(p_data->>'admission_date', '')::date, COALESCE(NULLIF(p_data->>'daily_minutes', '')::int, 480),
          COALESCE(NULLIF(p_data->>'break_minutes', '')::int, 60))
  ON CONFLICT (property_id, profile_id) DO UPDATE SET
    cpf = EXCLUDED.cpf, pis = EXCLUDED.pis, admission_date = EXCLUDED.admission_date,
    daily_minutes = EXCLUDED.daily_minutes, break_minutes = EXCLUDED.break_minutes, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END $$;

-- Marcação manual (esquecimento, falha do dispositivo). Exige justificativa.
CREATE OR REPLACE FUNCTION time_clock_manual_entry(
  p_property_id text, p_staff_id text, p_kind text, p_at timestamptz, p_justification text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_row time_clock_entries;
BEGIN
  v_actor := ops__require_manager(p_property_id);
  IF p_kind NOT IN ('clock_in', 'clock_out') THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind'); END IF;
  IF length(trim(COALESCE(p_justification, ''))) < 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'justification_required');
  END IF;
  IF p_at > now() THEN RETURN jsonb_build_object('ok', false, 'error', 'future_date'); END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_staff_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;
  v_row := time_clock__insert(p_property_id, p_staff_id, p_kind, p_at, 'manual', NULL, trim(p_justification), v_actor);
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('time.manual_entry', 'operations', p_property_id, v_actor, 'time_clock', v_row.id,
          jsonb_build_object('staffId', p_staff_id, 'kind', p_kind, 'at', p_at, 'nsr', v_row.nsr));
  RETURN jsonb_build_object('ok', true, 'entry', to_jsonb(v_row));
END $$;

-- AFD (Arquivo Fonte de Dados) — leiaute 003 do Anexo I da Portaria 671,
-- registros tipo 1 (cabeçalho), 7 (marcação REP-P) e 9 (trailer).
CREATE OR REPLACE FUNCTION time_clock_afd_export(p_property_id text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text; v_lines text[] := ARRAY[]::text[]; v_h record; v_count int := 0; v_e record;
  v_offset text; v_missing int;
BEGIN
  PERFORM ops__require_manager(p_property_id);
  IF p_to < p_from OR p_to - p_from > 366 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_period'); END IF;
  v_tz := ops__hotel_tz(p_property_id);
  SELECT regexp_replace(COALESCE(h.cnpj, ''), '\D', '', 'g') AS cnpj, COALESCE(h.legal_name, pr.name) AS legal_name
  INTO v_h FROM properties pr LEFT JOIN hotels h ON h.property_id = pr.id WHERE pr.id = p_property_id;

  v_offset := CASE WHEN (now() AT TIME ZONE v_tz) < (now() AT TIME ZONE 'UTC') THEN '-' ELSE '+' END
              || lpad(abs(EXTRACT(HOUR FROM (now() AT TIME ZONE v_tz - now() AT TIME ZONE 'UTC')))::int::text, 2, '0')
              || lpad(abs(EXTRACT(MINUTE FROM (now() AT TIME ZONE v_tz - now() AT TIME ZONE 'UTC')))::int::text, 2, '0');

  v_lines := v_lines || (
    '000000000' || '1' || '1' || lpad(v_h.cnpj, 14, '0') || lpad('', 14, '0')
    || rpad(left(v_h.legal_name, 150), 150) || lpad('', 17, '0')
    || to_char(p_from, 'YYYY-MM-DD') || to_char(p_to, 'YYYY-MM-DD')
    || to_char(now() AT TIME ZONE v_tz, 'YYYY-MM-DD"T"HH24:MI:"00"') || v_offset
    || '003' || '1' || lpad(v_h.cnpj, 14, '0') || rpad('MOBIUS HOTEL PMS', 30));

  SELECT COUNT(*) INTO v_missing
  FROM (SELECT DISTINCT e.staff_id FROM time_clock_entries e
        LEFT JOIN time_clock_employees te ON te.property_id = e.property_id AND te.profile_id = e.staff_id
        WHERE e.property_id = p_property_id AND (e.at AT TIME ZONE v_tz)::date BETWEEN p_from AND p_to
          AND te.cpf IS NULL) s;

  FOR v_e IN
    SELECT e.nsr, e.at, e.created_at, e.source, e.hash, te.cpf
    FROM time_clock_entries e
    LEFT JOIN time_clock_employees te ON te.property_id = e.property_id AND te.profile_id = e.staff_id
    WHERE e.property_id = p_property_id AND e.nsr IS NOT NULL
      AND (e.at AT TIME ZONE v_tz)::date BETWEEN p_from AND p_to
    ORDER BY e.nsr
  LOOP
    v_count := v_count + 1;
    v_lines := v_lines || (
      lpad(v_e.nsr::text, 9, '0') || '7'
      || to_char(v_e.at AT TIME ZONE v_tz, 'YYYY-MM-DD"T"HH24:MI:"00"') || v_offset
      || lpad(COALESCE(v_e.cpf, ''), 12, '0')
      || to_char(v_e.created_at AT TIME ZONE v_tz, 'YYYY-MM-DD"T"HH24:MI:SS') || v_offset
      || CASE v_e.source WHEN 'mobile' THEN '01' WHEN 'web' THEN '02' WHEN 'kiosk' THEN '04' ELSE '05' END
      || CASE WHEN v_e.source = 'manual' THEN '1' ELSE '0' END
      || rpad(COALESCE(v_e.hash, ''), 64, '0'));
  END LOOP;

  v_lines := v_lines || ('999999999' || lpad('0', 9, '0') || lpad('0', 9, '0') || lpad('0', 9, '0')
                        || lpad('0', 9, '0') || lpad('0', 9, '0') || lpad(v_count::text, 9, '0') || '9');

  RETURN jsonb_build_object('ok', true,
    'filename', 'AFD' || COALESCE(NULLIF(v_h.cnpj, ''), p_property_id) || to_char(p_from, 'YYYYMMDD') || to_char(p_to, 'YYYYMMDD') || '.txt',
    'content', array_to_string(v_lines, E'\r\n') || E'\r\n',
    'records', v_count, 'missing_cpf', v_missing, 'cnpj_missing', COALESCE(v_h.cnpj, '') = '');
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §6 OCR de recibo → despesa
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS cnpj text;
CREATE INDEX IF NOT EXISTS idx_suppliers_cnpj ON suppliers(property_id, cnpj) WHERE cnpj IS NOT NULL;

CREATE TABLE IF NOT EXISTS expense_receipts (
  id           text PRIMARY KEY,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  expense_id   text REFERENCES expenses(id) ON DELETE SET NULL,
  storage_path text,
  ocr          jsonb NOT NULL DEFAULT '{}'::jsonb,
  cnpj         text,
  issuer_name  text,
  issued_on    date,
  total        numeric(14,2),
  status       text NOT NULL DEFAULT 'converted' CHECK (status IN ('converted', 'discarded')),
  created_by   text REFERENCES profiles(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_expense_receipts_property ON expense_receipts(property_id, created_at DESC);
ALTER TABLE expense_receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_receipts_read ON expense_receipts;
CREATE POLICY expense_receipts_read ON expense_receipts
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE OR REPLACE FUNCTION expense__guess_category(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_text ~* '(mercado|supermerc|atacad|hortifruti|padaria|açougue|acougue|bebida|cerveja|caf[eé]|alimento)' THEN 'Alimentação'
    WHEN p_text ~* '(limpeza|detergente|desinfet|sabão|sabao|amaciante|lavanderia|enxoval)' THEN 'Limpeza'
    WHEN p_text ~* '(el[eé]tric|hidr[aá]ul|ferragem|ferramenta|tinta|constru|material|l[aâ]mpada|manuten)' THEN 'Manutenção'
    WHEN p_text ~* '(posto|combust|gasolina|diesel|etanol|estacionamento|ped[aá]gio)' THEN 'Transporte'
    WHEN p_text ~* '(energia|enel|cemig|light|copel|sabesp|[aá]gua|g[aá]s|internet|telefon|vivo|claro|tim )' THEN 'Utilidades'
    WHEN p_text ~* '(amenit|shampoo|sabonete|toalha|papel higi)' THEN 'Amenities'
    ELSE 'Outros'
  END
$$;

CREATE OR REPLACE FUNCTION expense_create_from_receipt(
  p_property_id text, p_ocr jsonb, p_overrides jsonb DEFAULT '{}'::jsonb, p_storage_path text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text; v_cnpj text; v_name text; v_total numeric; v_date date; v_supplier record;
  v_category text; v_desc text; v_expense text; v_receipt text; v_items text;
BEGIN
  v_actor := ops__require_member(p_property_id);
  IF p_storage_path IS NOT NULL AND split_part(p_storage_path, '/', 1) <> p_property_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_path');
  END IF;

  v_cnpj  := NULLIF(regexp_replace(COALESCE(p_overrides->>'cnpj', p_ocr->>'cnpj', ''), '\D', '', 'g'), '');
  v_name  := NULLIF(trim(COALESCE(p_overrides->>'supplier_name', p_ocr->>'nomeEstabelecimento', '')), '');
  v_total := COALESCE(NULLIF(p_overrides->>'amount', '')::numeric, NULLIF(p_ocr->>'valorTotal', '')::numeric);
  BEGIN
    v_date := COALESCE(NULLIF(p_overrides->>'date', '')::date, to_date(NULLIF(p_ocr->>'dataEmissao', ''), 'DD/MM/YYYY'));
  EXCEPTION WHEN OTHERS THEN v_date := NULL; END;
  v_date := COALESCE(v_date, ops__local_date(p_property_id));

  IF v_total IS NULL OR v_total <= 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'amount_required'); END IF;
  IF v_date > ops__local_date(p_property_id) + 1 THEN RETURN jsonb_build_object('ok', false, 'error', 'future_date'); END IF;

  SELECT s.id, s.name, s.service_type INTO v_supplier FROM suppliers s
  WHERE s.property_id = p_property_id
    AND ((v_cnpj IS NOT NULL AND regexp_replace(COALESCE(s.cnpj, ''), '\D', '', 'g') = v_cnpj)
      OR (v_name IS NOT NULL AND lower(s.name) = lower(v_name)))
  ORDER BY (v_cnpj IS NOT NULL AND regexp_replace(COALESCE(s.cnpj, ''), '\D', '', 'g') = v_cnpj) DESC
  LIMIT 1;

  SELECT string_agg(i->>'descricao', ', ') INTO v_items
  FROM jsonb_array_elements(COALESCE(p_ocr->'itens', '[]'::jsonb)) i;

  v_category := COALESCE(NULLIF(p_overrides->>'category', ''),
    expense__guess_category(COALESCE(v_name, '') || ' ' || COALESCE(v_items, '') || ' ' || COALESCE(v_supplier.service_type, '')));
  v_desc := COALESCE(NULLIF(trim(p_overrides->>'description'), ''),
    left(COALESCE(v_name, 'Recibo') || COALESCE(' · NF ' || NULLIF(p_ocr->>'numeroNF', ''), '')
      || COALESCE(' · ' || v_items, ''), 240));

  v_expense := ops__new_id('exp');
  INSERT INTO expenses (id, property_id, date, amount, category, supplier_id, supplier_name, description,
    receipt_photo_url, registered_by, status, expense_type)
  VALUES (v_expense, p_property_id, v_date::timestamp + interval '12 hours', round(v_total, 2), v_category,
    v_supplier.id, COALESCE(v_supplier.name, v_name), v_desc, p_storage_path, COALESCE(v_actor, 'system'),
    'registered', 'opex');

  v_receipt := ops__new_id('rcp');
  INSERT INTO expense_receipts (id, property_id, expense_id, storage_path, ocr, cnpj, issuer_name, issued_on, total, created_by)
  VALUES (v_receipt, p_property_id, v_expense, p_storage_path, COALESCE(p_ocr, '{}'::jsonb), v_cnpj, v_name, v_date, v_total, v_actor);

  -- Aprende o CNPJ do fornecedor reconhecido pelo nome.
  IF v_supplier.id IS NOT NULL AND v_cnpj IS NOT NULL THEN
    UPDATE suppliers SET cnpj = COALESCE(cnpj, v_cnpj) WHERE id = v_supplier.id;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('expense.created', 'finance-intel', p_property_id, v_actor, 'expense', v_expense,
          jsonb_build_object('source', 'ocr', 'receiptId', v_receipt, 'amount', v_total, 'category', v_category));

  RETURN jsonb_build_object('ok', true, 'expense_id', v_expense, 'receipt_id', v_receipt,
    'category', v_category, 'supplier_id', v_supplier.id, 'supplier_matched', v_supplier.id IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION expense_receipts_recent(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object('ok', true, 'receipts', COALESCE((
    SELECT jsonb_agg(row ORDER BY row->>'created_at' DESC) FROM (
      SELECT jsonb_build_object('id', r.id, 'expense_id', r.expense_id, 'issuer_name', r.issuer_name,
        'cnpj', r.cnpj, 'total', r.total, 'issued_on', r.issued_on, 'storage_path', r.storage_path,
        'created_at', r.created_at, 'category', e.category, 'created_by_name', p.name) AS row
      FROM expense_receipts r
      LEFT JOIN expenses e ON e.id = r.expense_id
      LEFT JOIN profiles p ON p.id = r.created_by
      WHERE r.property_id = p_property_id ORDER BY r.created_at DESC LIMIT 10) x), '[]'::jsonb));
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §7 Cofre de documentos — arquivo no storage + vencimentos
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS mime_type text,
  ADD COLUMN IF NOT EXISTS size_bytes bigint,
  ADD COLUMN IF NOT EXISTS alert_days integer NOT NULL DEFAULT 30 CHECK (alert_days BETWEEN 0 AND 365),
  ADD COLUMN IF NOT EXISTS last_alert_at timestamptz;

CREATE OR REPLACE FUNCTION documents_expiring(p_property_id text, p_days integer DEFAULT 60) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_today date;
BEGIN
  PERFORM ops__require_member(p_property_id);
  v_today := ops__local_date(p_property_id);
  RETURN jsonb_build_object('ok', true, 'documents', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'category', d.category,
      'expires_at', d.expires_at, 'alert_days', d.alert_days,
      'days_left', (d.expires_at AT TIME ZONE ops__hotel_tz(p_property_id))::date - v_today,
      'has_file', d.storage_path IS NOT NULL) ORDER BY d.expires_at)
    FROM documents d
    WHERE d.property_id = p_property_id AND d.expires_at IS NOT NULL
      AND (d.expires_at AT TIME ZONE ops__hotel_tz(p_property_id))::date <= v_today + GREATEST(p_days, d.alert_days)), '[]'::jsonb));
END $$;

-- Cron (service role): avisa quando o documento entra na janela de alerta
-- (até 30 dias), de novo na última semana, no dia e, vencido, 1x/semana.
-- Deduplica por faixa a partir de last_alert_at.
CREATE OR REPLACE FUNCTION documents_expiry_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_doc record; v_sent int := 0; v_days int; v_bucket text; v_last_bucket text;
  v_today date; v_exp date; v_last date;
BEGIN
  FOR v_doc IN SELECT d.* FROM documents d WHERE d.expires_at IS NOT NULL LOOP
    v_today := ops__local_date(v_doc.property_id);
    v_exp := ops__local_date(v_doc.property_id, v_doc.expires_at);
    v_last := CASE WHEN v_doc.last_alert_at IS NOT NULL THEN ops__local_date(v_doc.property_id, v_doc.last_alert_at) END;
    v_days := v_exp - v_today;
    CONTINUE WHEN v_days > LEAST(v_doc.alert_days, 30) OR v_days < -90 OR v_last = v_today;
    v_bucket := CASE WHEN v_days < 0 THEN 'expired' WHEN v_days = 0 THEN 'today' WHEN v_days <= 7 THEN 'week' ELSE 'early' END;
    v_last_bucket := CASE WHEN v_last IS NULL THEN NULL
                          WHEN v_exp - v_last < 0 THEN 'expired' WHEN v_exp - v_last = 0 THEN 'today'
                          WHEN v_exp - v_last <= 7 THEN 'week' ELSE 'early' END;
    CONTINUE WHEN v_last_bucket = v_bucket AND NOT (v_bucket = 'expired' AND v_today - v_last >= 7);
    INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
    VALUES (ops__new_id('ntf-doc'), v_doc.property_id, 'document_expiry',
      CASE WHEN v_days < 0 THEN v_doc.title || ' venceu'
           WHEN v_days = 0 THEN v_doc.title || ' vence hoje'
           ELSE v_doc.title || ' vence em ' || v_days || CASE WHEN v_days = 1 THEN ' dia' ELSE ' dias' END END,
      'Vencimento ' || to_char(v_exp, 'DD/MM/YYYY') || ' · cofre de documentos',
      CASE WHEN v_doc.access = 'owner_only' THEN ARRAY['owner'] ELSE ARRAY['owner', 'manager'] END,
      '/manager/documents',
      (CASE WHEN v_days <= 7 THEN 'high' ELSE 'normal' END)::notification_priority, 'calendar-clock');
    UPDATE documents SET last_alert_at = now() WHERE id = v_doc.id;
    v_sent := v_sent + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'sent', v_sent);
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §8 Mobius Drive — ciclo da corrida
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE mob_ride_requests ADD COLUMN IF NOT EXISTS created_by text REFERENCES profiles(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION mob__fare(p_property_id text, p_category text, p_km numeric, p_min integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE c mob_pricing_config%ROWTYPE; v_base numeric; v_km numeric; v_min numeric; v_floor numeric;
        v_sub numeric; v_total numeric; v_fee numeric; v_comm numeric; v_local time;
        v_night numeric := 0;
BEGIN
  INSERT INTO mob_pricing_config (operator_id) VALUES (p_property_id) ON CONFLICT DO NOTHING;
  SELECT * INTO c FROM mob_pricing_config WHERE operator_id = p_property_id;
  v_base := CASE p_category WHEN 'executive' THEN c.base_executive WHEN 'suv' THEN c.base_suv WHEN 'van' THEN c.base_van
                            WHEN 'luxury' THEN c.base_luxury WHEN 'armored' THEN c.base_armored ELSE c.base_standard END;
  v_km := CASE p_category WHEN 'executive' THEN c.per_km_executive WHEN 'suv' THEN c.per_km_suv WHEN 'van' THEN c.per_km_van
                          WHEN 'luxury' THEN c.per_km_luxury WHEN 'armored' THEN c.per_km_armored ELSE c.per_km_standard END;
  v_min := CASE p_category WHEN 'executive' THEN c.per_min_executive WHEN 'suv' THEN c.per_min_suv WHEN 'van' THEN c.per_min_van
                           WHEN 'luxury' THEN c.per_min_luxury WHEN 'armored' THEN c.per_min_armored ELSE c.per_min_standard END;
  v_floor := CASE p_category WHEN 'executive' THEN c.min_fare_executive WHEN 'suv' THEN c.min_fare_suv WHEN 'van' THEN c.min_fare_van
                             WHEN 'luxury' THEN c.min_fare_luxury WHEN 'armored' THEN c.min_fare_armored ELSE c.min_fare_standard END;
  v_local := (now() AT TIME ZONE ops__hotel_tz(p_property_id))::time;
  IF c.night_enabled AND ((c.night_start < c.night_end AND v_local >= c.night_start AND v_local < c.night_end)
                       OR (c.night_start >= c.night_end AND (v_local >= c.night_start OR v_local < c.night_end))) THEN
    v_night := c.night_pct;
  END IF;
  v_sub := round((v_base + v_km * COALESCE(p_km, 0) + v_min * COALESCE(p_min, 0)) * (1 + v_night / 100), 2);
  v_total := GREATEST(v_sub, v_floor);
  v_fee := round(v_total * c.mobius_fee_pct / 100, 2);
  v_comm := round((v_total - v_fee) * c.default_commission_pct / 100, 2);
  RETURN jsonb_build_object('base', v_base, 'km_amount', round(v_km * COALESCE(p_km, 0), 2),
    'time_amount', round(v_min * COALESCE(p_min, 0), 2), 'night_pct', v_night, 'subtotal', v_sub,
    'total', v_total, 'mobius_fee', v_fee, 'operator_commission', v_comm, 'driver_earnings', v_total - v_fee - v_comm,
    'mobius_fee_pct', c.mobius_fee_pct, 'commission_pct', c.default_commission_pct);
END $$;

CREATE OR REPLACE FUNCTION mob_ride_quote(p_property_id text, p_category text, p_distance_km numeric, p_duration_min integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object('ok', true) || mob__fare(p_property_id, COALESCE(p_category, 'standard'), p_distance_km, p_duration_min);
END $$;

-- Hóspedes em casa / chegando para vincular a corrida ao folio.
CREATE OR REPLACE FUNCTION mob_inhouse_guests(p_property_id text, p_query text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object('ok', true, 'reservations', COALESCE((
    SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('reservation_id', r.id, 'confirmation_code', r.confirmation_code,
        'status', r.status, 'guest_name', g.full_name, 'guest_phone', g.phone, 'guest_email', g.email,
        'room_number', (SELECT rm.number FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                        WHERE ri.reservation_id = r.id LIMIT 1),
        'has_open_folio', EXISTS (SELECT 1 FROM folios f WHERE f.reservation_id = r.id AND f.status = 'open')) AS row
      FROM reservations r LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
      WHERE r.property_id = p_property_id
        AND (r.status = 'checked_in' OR (r.status = 'confirmed' AND r.check_in_date BETWEEN ops__local_date(p_property_id) - 1 AND ops__local_date(p_property_id) + 1))
        AND (p_query IS NULL OR p_query = '' OR g.full_name ILIKE '%' || p_query || '%' OR r.confirmation_code ILIKE '%' || p_query || '%')
      ORDER BY (r.status = 'checked_in') DESC, g.full_name LIMIT 20) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION mob_ride_create(p_property_id text, p_ride jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text; v_id text; v_res reservations%ROWTYPE; v_kind text; v_cat text;
  v_km numeric; v_min int; v_fare jsonb; v_name text; v_sched timestamptz;
  v_g_name text; v_g_phone text; v_g_email text;
BEGIN
  v_actor := ops__require_member(p_property_id);
  v_kind := COALESCE(NULLIF(p_ride->>'kind', ''), 'on_demand');
  v_cat := COALESCE(NULLIF(p_ride->>'vehicle_category', ''), 'standard');
  IF v_kind NOT IN ('on_demand', 'scheduled', 'transfer', 'hourly', 'tour') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  IF v_cat NOT IN ('standard', 'executive', 'suv', 'van', 'luxury', 'armored') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_category');
  END IF;
  IF NULLIF(p_ride->>'reservation_id', '') IS NOT NULL THEN
    SELECT * INTO v_res FROM reservations WHERE id = p_ride->>'reservation_id' AND property_id = p_property_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found'); END IF;
    SELECT full_name, phone, email INTO v_g_name, v_g_phone, v_g_email FROM hotel_guests WHERE id = v_res.primary_guest_id;
  END IF;
  v_name := COALESCE(NULLIF(trim(COALESCE(p_ride->>'guest_name', '')), ''), v_g_name);
  IF v_name IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'guest_required'); END IF;
  IF NULLIF(trim(COALESCE(p_ride->>'pickup_address', '')), '') IS NULL
     OR (v_kind <> 'hourly' AND NULLIF(trim(COALESCE(p_ride->>'dropoff_address', '')), '') IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'address_required');
  END IF;
  v_sched := NULLIF(p_ride->>'scheduled_at', '')::timestamptz;
  IF v_kind = 'scheduled' AND (v_sched IS NULL OR v_sched < now() - interval '5 minutes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_schedule');
  END IF;
  v_km := COALESCE(NULLIF(p_ride->>'distance_km', '')::numeric, 10);
  v_min := COALESCE(NULLIF(p_ride->>'duration_min', '')::int, 20);
  v_fare := mob__fare(p_property_id, v_cat, v_km, v_min);

  v_id := ops__new_id('mob-req');
  INSERT INTO mob_ride_requests (id, operator_id, reservation_id, guest_name, guest_phone, guest_email, kind,
    pickup_address, dropoff_address, scheduled_at, duration_hours, vehicle_category, pax, special_requests,
    estimated_distance_km, estimated_duration_min, estimated_price, status, created_by)
  VALUES (v_id, p_property_id, v_res.id, v_name,
    COALESCE(NULLIF(p_ride->>'guest_phone', ''), v_g_phone), COALESCE(NULLIF(p_ride->>'guest_email', ''), v_g_email),
    v_kind, trim(p_ride->>'pickup_address'), NULLIF(trim(COALESCE(p_ride->>'dropoff_address', '')), ''),
    v_sched, NULLIF(p_ride->>'duration_hours', '')::numeric, v_cat,
    GREATEST(COALESCE(NULLIF(p_ride->>'pax', '')::int, 1), 1), NULLIF(p_ride->>'special_requests', ''),
    v_km, v_min, (v_fare->>'total')::numeric, 'pending', v_actor);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('mobius.ride_requested', 'operations', p_property_id, v_actor, 'mob_ride_request', v_id,
          jsonb_build_object('kind', v_kind, 'category', v_cat, 'estimated', v_fare->'total', 'reservationId', v_res.id));
  RETURN jsonb_build_object('ok', true, 'request_id', v_id, 'estimated_price', v_fare->'total');
END $$;

CREATE OR REPLACE FUNCTION mob_available_drivers(p_property_id text, p_category text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object('ok', true, 'drivers', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'full_name', d.full_name, 'phone', d.phone,
      'status', d.status, 'rating', d.rating, 'total_rides', d.total_rides,
      'vehicle_id', v.id, 'vehicle', CASE WHEN v.id IS NOT NULL THEN concat_ws(' ', v.brand, v.model, '·', v.plate) END,
      'vehicle_category', v.category) ORDER BY (d.status = 'available') DESC, d.rating DESC)
    FROM mob_drivers d LEFT JOIN mob_vehicles v ON v.id = d.primary_vehicle_id
    WHERE d.operator_id = p_property_id AND d.active AND d.kyc_status = 'approved'
      AND d.status IN ('available', 'offline', 'on_break')
      AND d.cnh_expires >= CURRENT_DATE
      AND NOT EXISTS (SELECT 1 FROM mob_rides m WHERE m.driver_id = d.id
                        AND m.status IN ('driver_en_route', 'arrived_at_pickup', 'in_progress'))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION mob_ride_dispatch(p_request_id text, p_driver_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_req mob_ride_requests%ROWTYPE; v_drv mob_drivers%ROWTYPE; v_actor text; v_ride text;
BEGIN
  SELECT * INTO v_req FROM mob_ride_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'request_not_found'); END IF;
  v_actor := ops__require_member(v_req.operator_id);
  IF v_req.status NOT IN ('pending', 'matching', 'assigned') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_not_open');
  END IF;
  SELECT * INTO v_drv FROM mob_drivers WHERE id = p_driver_id AND operator_id = v_req.operator_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'driver_not_found'); END IF;
  IF v_drv.kyc_status <> 'approved' OR NOT v_drv.active OR v_drv.cnh_expires < CURRENT_DATE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'driver_not_eligible');
  END IF;
  IF v_drv.status = 'busy' OR EXISTS (SELECT 1 FROM mob_rides WHERE driver_id = p_driver_id
       AND status IN ('driver_en_route', 'arrived_at_pickup', 'in_progress')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'driver_busy');
  END IF;

  INSERT INTO mob_ride_assignments (id, request_id, driver_id, operator_id, status, accepted_at)
  VALUES (ops__new_id('mob-asg'), p_request_id, p_driver_id, v_req.operator_id, 'accepted', now())
  ON CONFLICT (request_id, driver_id) DO UPDATE SET status = 'accepted', accepted_at = now();

  v_ride := ops__new_id('mob-ride');
  INSERT INTO mob_rides (id, request_id, driver_id, vehicle_id, operator_id, status, driver_assigned_at)
  VALUES (v_ride, p_request_id, p_driver_id, v_drv.primary_vehicle_id, v_req.operator_id, 'driver_en_route', now());

  UPDATE mob_ride_requests SET status = 'accepted', updated_at = now() WHERE id = p_request_id;
  UPDATE mob_drivers SET status = 'busy', updated_at = now() WHERE id = p_driver_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('mobius.ride_dispatched', 'operations', v_req.operator_id, v_actor, 'mob_ride', v_ride,
          jsonb_build_object('requestId', p_request_id, 'driverId', p_driver_id));
  RETURN jsonb_build_object('ok', true, 'ride_id', v_ride);
END $$;

CREATE OR REPLACE FUNCTION mob_ride_advance(p_ride_id text, p_status text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ride mob_rides%ROWTYPE; v_actor text;
BEGIN
  SELECT * INTO v_ride FROM mob_rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ride_not_found'); END IF;
  v_actor := ops__require_member(v_ride.operator_id);
  IF NOT ((v_ride.status = 'driver_en_route' AND p_status = 'arrived_at_pickup')
       OR (v_ride.status IN ('driver_en_route', 'arrived_at_pickup') AND p_status = 'in_progress')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_transition');
  END IF;
  UPDATE mob_rides SET status = p_status,
    driver_arrived_at = CASE WHEN p_status = 'arrived_at_pickup' THEN now() ELSE driver_arrived_at END,
    ride_started_at = CASE WHEN p_status = 'in_progress' THEN now() ELSE ride_started_at END,
    updated_at = now()
  WHERE id = p_ride_id;
  IF p_status = 'in_progress' THEN
    UPDATE mob_ride_requests SET status = 'in_progress', updated_at = now() WHERE id = v_ride.request_id;
  END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('mobius.ride_' || p_status, 'operations', v_ride.operator_id, v_actor, 'mob_ride', p_ride_id, '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

-- Lança uma corrida concluída no folio aberto da reserva.
CREATE OR REPLACE FUNCTION mob__post_folio(p_ride_id text, p_actor text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ride mob_rides%ROWTYPE; v_req mob_ride_requests%ROWTYPE; v_folio text; v_fi text; v_desc text;
BEGIN
  SELECT * INTO v_ride FROM mob_rides WHERE id = p_ride_id;
  SELECT * INTO v_req FROM mob_ride_requests WHERE id = v_ride.request_id;
  IF v_ride.folio_item_id IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'already_posted'); END IF;
  IF v_req.reservation_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_reservation_for_charge_to_room'); END IF;
  SELECT id INTO v_folio FROM folios WHERE reservation_id = v_req.reservation_id AND status = 'open'
  ORDER BY opened_at LIMIT 1;
  IF v_folio IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_open_folio'); END IF;
  v_fi := ops__new_id('fi-mob');
  v_desc := 'Transporte · ' || COALESCE(left(v_req.pickup_address, 40), 'origem') || ' → '
            || COALESCE(left(v_req.dropoff_address, 40), 'à disposição');
  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price,
    amount, tax_amount, fiscal_status, posted_by, metadata)
  VALUES (v_fi, v_folio, v_ride.operator_id, 'service', now(), v_desc, 1, v_ride.total_amount,
    v_ride.total_amount, 0, 'not_applicable', p_actor,
    jsonb_build_object('kind', 'mobius_ride', 'ride_id', p_ride_id, 'request_id', v_req.id));
  UPDATE folios SET total_charges = total_charges + v_ride.total_amount,
    balance = balance + v_ride.total_amount, updated_at = now()
  WHERE id = v_folio;
  UPDATE mob_rides SET folio_id = v_folio, folio_item_id = v_fi, payment_method = 'charge_to_room', updated_at = now()
  WHERE id = p_ride_id;
  RETURN jsonb_build_object('ok', true, 'folio_id', v_folio, 'folio_item_id', v_fi);
END $$;

CREATE OR REPLACE FUNCTION mob_ride_complete(p_ride_id text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ride mob_rides%ROWTYPE; v_req mob_ride_requests%ROWTYPE; v_actor text; v_fare jsonb;
  v_km numeric; v_min int; v_tolls numeric; v_tip numeric; v_method text; v_total numeric; v_post jsonb;
BEGIN
  SELECT * INTO v_ride FROM mob_rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ride_not_found'); END IF;
  v_actor := ops__require_member(v_ride.operator_id);
  IF v_ride.status NOT IN ('driver_en_route', 'arrived_at_pickup', 'in_progress') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ride_not_active');
  END IF;
  SELECT * INTO v_req FROM mob_ride_requests WHERE id = v_ride.request_id;
  v_method := COALESCE(NULLIF(p_data->>'payment_method', ''), CASE WHEN v_req.reservation_id IS NOT NULL THEN 'charge_to_room' ELSE 'pix' END);
  IF v_method NOT IN ('charge_to_room', 'cash', 'card_credit', 'card_debit', 'pix', 'voucher') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payment_method');
  END IF;
  IF v_method = 'charge_to_room' AND v_req.reservation_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_reservation_for_charge_to_room');
  END IF;
  v_km := COALESCE(NULLIF(p_data->>'distance_km', '')::numeric, v_req.estimated_distance_km, 0);
  v_min := COALESCE(NULLIF(p_data->>'duration_min', '')::int,
    CASE WHEN v_ride.ride_started_at IS NOT NULL THEN GREATEST(1, (EXTRACT(EPOCH FROM now() - v_ride.ride_started_at) / 60)::int) END,
    v_req.estimated_duration_min, 0);
  v_tolls := GREATEST(COALESCE(NULLIF(p_data->>'tolls_amount', '')::numeric, 0), 0);
  v_tip := GREATEST(COALESCE(NULLIF(p_data->>'tip_amount', '')::numeric, 0), 0);
  v_fare := mob__fare(v_ride.operator_id, v_req.vehicle_category, v_km, v_min);
  v_total := (v_fare->>'total')::numeric + v_tolls + v_tip;

  UPDATE mob_rides SET status = 'completed', ride_ended_at = now(),
    ride_started_at = COALESCE(ride_started_at, now() - make_interval(mins => v_min)),
    distance_km = v_km, duration_min = v_min,
    base_amount = (v_fare->>'base')::numeric, km_amount = (v_fare->>'km_amount')::numeric,
    time_amount = (v_fare->>'time_amount')::numeric, night_pct = (v_fare->>'night_pct')::numeric,
    subtotal = (v_fare->>'subtotal')::numeric, tolls_amount = v_tolls, tip_amount = v_tip,
    total_amount = v_total, mobius_fee = (v_fare->>'mobius_fee')::numeric,
    operator_commission = (v_fare->>'operator_commission')::numeric,
    driver_earnings = (v_fare->>'driver_earnings')::numeric + v_tolls + v_tip,
    payment_method = v_method, reference = NULLIF(p_data->>'reference', ''),
    notes = NULLIF(p_data->>'notes', ''), updated_at = now()
  WHERE id = p_ride_id;

  UPDATE mob_ride_requests SET status = 'completed', updated_at = now() WHERE id = v_ride.request_id;
  UPDATE mob_drivers SET status = 'available', total_rides = total_rides + 1, updated_at = now() WHERE id = v_ride.driver_id;

  IF v_method = 'charge_to_room' THEN
    v_post := mob__post_folio(p_ride_id, v_actor);
    IF NOT (v_post->>'ok')::boolean THEN
      RAISE EXCEPTION '%', v_post->>'error' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('mobius.ride_completed', 'operations', v_ride.operator_id, v_actor, 'mob_ride', p_ride_id,
          jsonb_build_object('total', v_total, 'method', v_method, 'folioItemId', v_post->>'folio_item_id'));
  RETURN jsonb_build_object('ok', true, 'total', v_total, 'folio_item_id', v_post->>'folio_item_id');
END $$;

CREATE OR REPLACE FUNCTION mob_ride_post_to_folio(p_ride_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ride mob_rides%ROWTYPE; v_actor text; v_res jsonb;
BEGIN
  SELECT * INTO v_ride FROM mob_rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ride_not_found'); END IF;
  v_actor := ops__require_member(v_ride.operator_id);
  IF v_ride.status <> 'completed' THEN RETURN jsonb_build_object('ok', false, 'error', 'ride_not_completed'); END IF;
  IF v_ride.payment_method IS NOT NULL AND v_ride.payment_method <> 'charge_to_room' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_paid');
  END IF;
  v_res := mob__post_folio(p_ride_id, v_actor);
  IF (v_res->>'ok')::boolean THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('mobius.ride_posted_to_folio', 'operations', v_ride.operator_id, v_actor, 'mob_ride', p_ride_id, v_res);
  END IF;
  RETURN v_res;
END $$;

CREATE OR REPLACE FUNCTION mob_ride_cancel(p_request_id text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_req mob_ride_requests%ROWTYPE; v_actor text; v_ride mob_rides%ROWTYPE;
BEGIN
  SELECT * INTO v_req FROM mob_ride_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'request_not_found'); END IF;
  v_actor := ops__require_member(v_req.operator_id);
  IF v_req.status IN ('completed', 'cancelled', 'expired') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_closed');
  END IF;
  SELECT * INTO v_ride FROM mob_rides WHERE request_id = p_request_id
    AND status IN ('driver_en_route', 'arrived_at_pickup', 'in_progress') LIMIT 1;
  IF v_ride.id IS NOT NULL THEN
    IF v_ride.status = 'in_progress' THEN RETURN jsonb_build_object('ok', false, 'error', 'ride_in_progress'); END IF;
    UPDATE mob_rides SET status = 'cancelled', cancelled_at = now(), cancellation_reason = p_reason,
      cancelled_by = 'manager', updated_at = now() WHERE id = v_ride.id;
    UPDATE mob_drivers SET status = 'available', updated_at = now() WHERE id = v_ride.driver_id;
  END IF;
  UPDATE mob_ride_requests SET status = 'cancelled', cancelled_at = now(),
    cancellation_reason = NULLIF(trim(COALESCE(p_reason, '')), ''), cancelled_by = 'manager', updated_at = now()
  WHERE id = p_request_id;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('mobius.ride_cancelled', 'operations', v_req.operator_id, v_actor, 'mob_ride_request', p_request_id,
          jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Painel operacional: pedidos abertos + corridas ativas + concluídas
-- recentes (com id da corrida e estado do lançamento no folio).
CREATE OR REPLACE FUNCTION mob_ops_board(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ops__require_member(p_property_id);
  RETURN jsonb_build_object('ok', true,
    'requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'status', q.status, 'guest_name', q.guest_name,
        'pickup_address', q.pickup_address, 'dropoff_address', q.dropoff_address, 'scheduled_at', q.scheduled_at,
        'vehicle_category', q.vehicle_category, 'pax', q.pax, 'estimated_price', q.estimated_price,
        'created_at', q.created_at, 'confirmation_code', r.confirmation_code) ORDER BY COALESCE(q.scheduled_at, q.created_at))
      FROM mob_ride_requests q LEFT JOIN reservations r ON r.id = q.reservation_id
      WHERE q.operator_id = p_property_id AND q.status IN ('pending', 'matching', 'assigned')), '[]'::jsonb),
    'active', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', m.id, 'request_id', m.request_id, 'status', m.status,
        'driver_name', d.full_name, 'driver_phone', d.phone, 'guest_name', q.guest_name,
        'pickup_address', q.pickup_address, 'dropoff_address', q.dropoff_address,
        'estimated_price', q.estimated_price, 'reservation_id', q.reservation_id,
        'confirmation_code', r.confirmation_code, 'driver_assigned_at', m.driver_assigned_at,
        'ride_started_at', m.ride_started_at, 'estimated_distance_km', q.estimated_distance_km,
        'estimated_duration_min', q.estimated_duration_min) ORDER BY m.driver_assigned_at)
      FROM mob_rides m JOIN mob_ride_requests q ON q.id = m.request_id
      JOIN mob_drivers d ON d.id = m.driver_id LEFT JOIN reservations r ON r.id = q.reservation_id
      WHERE m.operator_id = p_property_id AND m.status IN ('driver_en_route', 'arrived_at_pickup', 'in_progress')), '[]'::jsonb),
    'completed', COALESCE((
      SELECT jsonb_agg(row ORDER BY row->>'ride_ended_at' DESC) FROM (
        SELECT jsonb_build_object('id', m.id, 'total_amount', m.total_amount, 'payment_method', m.payment_method,
          'ride_ended_at', m.ride_ended_at, 'driver_name', d.full_name, 'guest_name', q.guest_name,
          'pickup_address', q.pickup_address, 'dropoff_address', q.dropoff_address,
          'reservation_id', q.reservation_id, 'confirmation_code', r.confirmation_code,
          'posted_to_folio', m.folio_item_id IS NOT NULL) AS row
        FROM mob_rides m JOIN mob_ride_requests q ON q.id = m.request_id
        JOIN mob_drivers d ON d.id = m.driver_id LEFT JOIN reservations r ON r.id = q.reservation_id
        WHERE m.operator_id = p_property_id AND m.status = 'completed'
        ORDER BY m.ride_ended_at DESC NULLS LAST LIMIT 15) x), '[]'::jsonb));
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §9 Religações
-- ═══════════════════════════════════════════════════════════════════

-- Spa: o servidor agora recusa terapeuta com horário sobreposto.
CREATE OR REPLACE FUNCTION spa__therapist_conflict(
  p_therapist_id text, p_starts timestamptz, p_ends timestamptz, p_ignore text DEFAULT NULL
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM spa_appointments a
    WHERE a.therapist_id = p_therapist_id AND a.status NOT IN ('cancelled', 'no_show')
      AND (p_ignore IS NULL OR a.id <> p_ignore)
      AND a.scheduled_at < p_ends AND COALESCE(a.ends_at, a.scheduled_at + interval '60 minutes') > p_starts)
$$;

CREATE OR REPLACE FUNCTION spa_slot_check(
  p_treatment_id text, p_scheduled_at timestamptz, p_therapist_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_dur int; v_ends timestamptz; v_free jsonb;
BEGIN
  SELECT property_id, duration_minutes INTO v_pid, v_dur FROM spa_treatments WHERE id = p_treatment_id;
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'treatment_not_found'); END IF;
  PERFORM ops__require_member(v_pid);
  v_ends := p_scheduled_at + make_interval(mins => COALESCE(v_dur, 60));
  SELECT COALESCE(jsonb_agg(jsonb_build_object('therapist_id', t.id, 'therapist_name', p.name)), '[]'::jsonb)
  INTO v_free
  FROM spa_therapists t JOIN profiles p ON p.id = t.id
  WHERE t.property_id = v_pid AND t.active
    AND (p_treatment_id = ANY(t.treatment_ids) OR array_length(t.treatment_ids, 1) IS NULL)
    AND NOT spa__therapist_conflict(t.id, p_scheduled_at, v_ends);
  RETURN jsonb_build_object('ok', true, 'ends_at', v_ends,
    'conflict', p_therapist_id IS NOT NULL AND spa__therapist_conflict(p_therapist_id, p_scheduled_at, v_ends),
    'free_therapists', v_free);
END $$;

CREATE OR REPLACE FUNCTION spa__appointments_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.therapist_id IS NULL OR NEW.status IN ('cancelled', 'no_show', 'completed') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.scheduled_at IS NOT DISTINCT FROM OLD.scheduled_at
     AND NEW.ends_at IS NOT DISTINCT FROM OLD.ends_at AND NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id
     AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  IF spa__therapist_conflict(NEW.therapist_id, NEW.scheduled_at,
       COALESCE(NEW.ends_at, NEW.scheduled_at + interval '60 minutes'), NEW.id) THEN
    RAISE EXCEPTION 'Terapeuta já tem atendimento nesse horário.' USING ERRCODE = 'P0001', HINT = 'spa_therapist_conflict';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_spa_appointments_guard ON spa_appointments;
CREATE TRIGGER trg_spa_appointments_guard
  BEFORE INSERT OR UPDATE ON spa_appointments
  FOR EACH ROW EXECUTE FUNCTION spa__appointments_guard();

-- /owner/readiness — prontidão do hotel com dados reais.
CREATE OR REPLACE FUNCTION owner_readiness(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text; v_today date; v_areas jsonb := '[]'::jsonb; v_tasks jsonb; v_total int; v_bad int; v_crit int;
BEGIN
  PERFORM ops__require_member(p_property_id);
  v_tz := ops__hotel_tz(p_property_id);
  v_today := ops__local_date(p_property_id);

  -- Quartos
  SELECT COUNT(*), COUNT(*) FILTER (WHERE housekeeping_status IN ('dirty')),
         COUNT(*) FILTER (WHERE housekeeping_status = 'out_of_service')
  INTO v_total, v_bad, v_crit FROM rooms WHERE property_id = p_property_id AND active;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', ht.id,
      'name', CASE ht.kind WHEN 'departure' THEN 'Limpeza de saída' WHEN 'stayover' THEN 'Arrumação diária'
                           WHEN 'turn_down' THEN 'Turn-down' WHEN 'inspection' THEN 'Vistoria'
                           WHEN 'deep_clean' THEN 'Limpeza pesada' ELSE 'Pendência' END || ' · quarto ' || rm.number,
      'status', CASE WHEN ht.status = 'completed' THEN 'completed' WHEN ht.status = 'in_progress' THEN 'in_progress'
                     WHEN ht.scheduled_for < v_today THEN 'overdue' ELSE 'pending' END,
      'assignee', p.name, 'href', '/manager/housekeeping') ORDER BY rm.number), '[]'::jsonb)
  INTO v_tasks
  FROM housekeeping_tasks ht JOIN rooms rm ON rm.id = ht.room_id LEFT JOIN profiles p ON p.id = ht.assigned_to
  WHERE ht.property_id = p_property_id AND (ht.scheduled_for = v_today OR (ht.scheduled_for < v_today AND ht.status NOT IN ('completed', 'cancelled')));
  v_areas := v_areas || jsonb_build_object('id', 'rooms', 'name', 'Quartos', 'icon', 'bed',
    'status', CASE WHEN v_crit > 0 OR (v_total > 0 AND v_bad::numeric / v_total > 0.3) THEN 'red' WHEN v_bad > 0 THEN 'yellow' ELSE 'green' END,
    'summary', (v_total - v_bad - v_crit) || ' de ' || v_total || ' prontos'
               || CASE WHEN v_bad > 0 THEN ' · ' || v_bad || ' sujos' ELSE '' END
               || CASE WHEN v_crit > 0 THEN ' · ' || v_crit || ' fora de serviço' ELSE '' END,
    'tasks', v_tasks, 'href', '/manager/housekeeping');

  -- Chegadas do dia
  SELECT COUNT(*), COUNT(*) FILTER (WHERE NOT EXISTS (
           SELECT 1 FROM reservation_items ri WHERE ri.reservation_id = r.id AND ri.room_id IS NOT NULL)),
         COUNT(*) FILTER (WHERE r.status IN ('confirmed', 'tentative'))
  INTO v_total, v_bad, v_crit
  FROM reservations r WHERE r.property_id = p_property_id AND r.check_in_date = v_today
    AND r.status IN ('confirmed', 'tentative', 'checked_in');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id,
      'name', COALESCE(g.full_name, 'Hóspede') || ' · ' || r.confirmation_code,
      'status', CASE WHEN r.status = 'checked_in' THEN 'completed'
                     WHEN NOT EXISTS (SELECT 1 FROM reservation_items ri WHERE ri.reservation_id = r.id AND ri.room_id IS NOT NULL) THEN 'overdue'
                     ELSE 'pending' END,
      'assignee', COALESCE((SELECT 'Quarto ' || rm.number FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                            WHERE ri.reservation_id = r.id LIMIT 1), 'Sem quarto'),
      'due_time', to_char(r.arrival_time_estimate, 'HH24:MI'),
      'href', '/manager/reservations/' || r.id) ORDER BY r.arrival_time_estimate NULLS LAST), '[]'::jsonb)
  INTO v_tasks
  FROM reservations r LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE r.property_id = p_property_id AND r.check_in_date = v_today AND r.status IN ('confirmed', 'tentative', 'checked_in');
  v_areas := v_areas || jsonb_build_object('id', 'arrivals', 'name', 'Chegadas', 'icon', 'home',
    'status', CASE WHEN v_bad > 0 THEN 'red' WHEN v_crit > 0 THEN 'yellow' ELSE 'green' END,
    'summary', v_total || ' chegadas hoje' || CASE WHEN v_bad > 0 THEN ' · ' || v_bad || ' sem quarto' ELSE '' END,
    'tasks', v_tasks, 'href', '/manager/reservations');

  -- Manutenção
  SELECT COUNT(*), COUNT(*) FILTER (WHERE priority IN ('urgent', 'high'))
  INTO v_total, v_crit FROM maintenance_tickets
  WHERE property_id = p_property_id AND status IN ('open', 'in_progress');
  SELECT COUNT(*) INTO v_bad FROM preventive_maintenance
  WHERE property_id = p_property_id AND COALESCE(active, true) AND (next_due AT TIME ZONE v_tz)::date < v_today;
  SELECT COALESCE(jsonb_agg(t ORDER BY t->>'status' DESC), '[]'::jsonb) INTO v_tasks FROM (
    SELECT jsonb_build_object('id', mt.id, 'name', mt.title,
      'status', CASE WHEN mt.status = 'in_progress' THEN 'in_progress' WHEN mt.priority IN ('urgent', 'high') THEN 'overdue' ELSE 'pending' END,
      'assignee', COALESCE(mt.supplier_name, mt.area, 'Sem responsável'), 'href', '/manager/maintenance/' || mt.id) AS t
    FROM maintenance_tickets mt WHERE mt.property_id = p_property_id AND mt.status IN ('open', 'in_progress')
    UNION ALL
    SELECT jsonb_build_object('id', pm.id, 'name', 'Preventiva: ' || pm.name, 'status', 'overdue',
      'assignee', COALESCE(pm.supplier_name, pm.area, 'Equipe'),
      'due_time', to_char(pm.next_due AT TIME ZONE v_tz, 'DD/MM'), 'href', '/manager/maintenance/preventive')
    FROM preventive_maintenance pm WHERE pm.property_id = p_property_id AND COALESCE(pm.active, true)
      AND (pm.next_due AT TIME ZONE v_tz)::date < v_today
    LIMIT 15) x;
  v_areas := v_areas || jsonb_build_object('id', 'maintenance', 'name', 'Manutenção', 'icon', 'wrench',
    'status', CASE WHEN v_crit > 0 THEN 'red' WHEN v_total > 0 OR v_bad > 0 THEN 'yellow' ELSE 'green' END,
    'summary', v_total || ' chamados abertos' || CASE WHEN v_bad > 0 THEN ' · ' || v_bad || ' preventivas atrasadas' ELSE '' END,
    'tasks', v_tasks, 'href', '/manager/maintenance');

  -- Estoque (A&B e amenities)
  SELECT COUNT(*) FILTER (WHERE current_quantity <= minimum_threshold),
         COUNT(*) FILTER (WHERE current_quantity = 0 OR status = 'critical')
  INTO v_bad, v_crit FROM inventory_items WHERE property_id = p_property_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', i.id, 'name', 'Repor ' || i.name,
      'status', CASE WHEN i.current_quantity = 0 OR i.status = 'critical' THEN 'overdue' ELSE 'pending' END,
      'assignee', i.current_quantity || '/' || i.minimum_threshold || ' ' || i.unit, 'href', '/manager/inventory')
      ORDER BY i.current_quantity), '[]'::jsonb)
  INTO v_tasks FROM inventory_items i WHERE i.property_id = p_property_id AND i.current_quantity <= i.minimum_threshold;
  v_areas := v_areas || jsonb_build_object('id', 'inventory', 'name', 'Estoque', 'icon', 'package',
    'status', CASE WHEN v_crit > 0 THEN 'red' WHEN v_bad > 0 THEN 'yellow' ELSE 'green' END,
    'summary', CASE WHEN v_bad = 0 THEN 'Itens acima do mínimo' ELSE v_bad || ' itens no mínimo ou abaixo' END,
    'tasks', v_tasks, 'href', '/manager/inventory');

  -- Rotinas (checklists do dia)
  SELECT COUNT(*), COUNT(*) FILTER (WHERE status = 'completed'),
         COUNT(*) FILTER (WHERE status <> 'completed' AND due_date < now())
  INTO v_total, v_bad, v_crit
  FROM checklist_executions WHERE property_id = p_property_id AND (due_date AT TIME ZONE v_tz)::date = v_today;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', ce.id, 'name', COALESCE(ct.name, 'Checklist'),
      'status', CASE WHEN ce.status = 'completed' THEN 'completed' WHEN ce.due_date < now() THEN 'overdue'
                     WHEN ce.status = 'in_progress' THEN 'in_progress' ELSE 'pending' END,
      'assignee', COALESCE(ce.assigned_to_name, p.name, 'Equipe'),
      'due_time', to_char(ce.due_date AT TIME ZONE v_tz, 'HH24:MI'), 'completion', ce.completion_percentage,
      'href', '/manager/checklists/' || ce.id) ORDER BY ce.due_date), '[]'::jsonb)
  INTO v_tasks
  FROM checklist_executions ce LEFT JOIN checklist_templates ct ON ct.id = ce.template_id
  LEFT JOIN profiles p ON p.id = ce.assigned_to
  WHERE ce.property_id = p_property_id AND (ce.due_date AT TIME ZONE v_tz)::date = v_today;
  v_areas := v_areas || jsonb_build_object('id', 'routines', 'name', 'Rotinas do dia', 'icon', 'clipboard',
    'status', CASE WHEN v_crit > 0 THEN 'red' WHEN v_total > v_bad THEN 'yellow' ELSE 'green' END,
    'summary', v_bad || ' de ' || v_total || ' concluídas' || CASE WHEN v_crit > 0 THEN ' · ' || v_crit || ' atrasadas' ELSE '' END,
    'tasks', v_tasks, 'href', '/manager/checklists');

  RETURN jsonb_build_object('ok', true, 'today', v_today, 'areas', v_areas);
END $$;

-- /owner/financial — gasto do mês, mês anterior, orçamento e tendência.
CREATE OR REPLACE FUNCTION owner_financial_overview(p_property_id text, p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text; v_month date; v_prev date; v_opex numeric; v_capex numeric; v_prev_total numeric;
  v_budget numeric; v_cats jsonb; v_trend jsonb; v_annual jsonb; v_year int; v_m int;
BEGIN
  PERFORM ops__require_member(p_property_id);
  v_tz := ops__hotel_tz(p_property_id);
  v_month := date_trunc('month', COALESCE(p_month, ops__local_date(p_property_id)))::date;
  v_prev := (v_month - interval '1 month')::date;
  v_year := EXTRACT(YEAR FROM v_month)::int;
  v_m := EXTRACT(MONTH FROM v_month)::int - 1;

  SELECT COALESCE(SUM(amount) FILTER (WHERE expense_type::text = 'opex'), 0),
         COALESCE(SUM(amount) FILTER (WHERE expense_type::text = 'capex'), 0)
  INTO v_opex, v_capex FROM expenses
  WHERE property_id = p_property_id AND date_trunc('month', date AT TIME ZONE v_tz)::date = v_month
    AND COALESCE(status, '') <> 'rejected';
  SELECT COALESCE(SUM(amount), 0) INTO v_prev_total FROM expenses
  WHERE property_id = p_property_id AND date_trunc('month', date AT TIME ZONE v_tz)::date = v_prev
    AND COALESCE(status, '') <> 'rejected';

  -- Orçamento: orçamento anual aprovado/proposto do ano > orçamento mensal legado.
  SELECT COALESCE(SUM(c.budgeted), 0) INTO v_budget
  FROM annual_budgets ab JOIN annual_budget_cells c ON c.annual_budget_id = ab.id
  WHERE ab.property_id = p_property_id AND ab.year = v_year AND c.month = v_m;
  IF COALESCE(v_budget, 0) = 0 THEN
    SELECT total INTO v_budget FROM monthly_budgets
    WHERE property_id = p_property_id AND month IN (to_char(v_month, 'YYYY-MM'), to_char(v_month, 'MM/YYYY'))
    LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'spent', spent, 'budgeted', budgeted)
           ORDER BY spent DESC), '[]'::jsonb)
  INTO v_cats FROM (
    SELECT COALESCE(s.category, b.category) AS category, COALESCE(s.spent, 0) AS spent, COALESCE(b.budgeted, 0) AS budgeted
    FROM (SELECT category, SUM(amount) AS spent FROM expenses
          WHERE property_id = p_property_id AND date_trunc('month', date AT TIME ZONE v_tz)::date = v_month
            AND COALESCE(status, '') <> 'rejected' GROUP BY category) s
    FULL JOIN (SELECT c.category, SUM(c.budgeted) AS budgeted
               FROM annual_budgets ab JOIN annual_budget_cells c ON c.annual_budget_id = ab.id
               WHERE ab.property_id = p_property_id AND ab.year = v_year AND c.month = v_m GROUP BY c.category) b
      ON b.category = s.category) x;

  SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'MM/YY'), 'value', COALESCE(t.total, 0)) ORDER BY m)
  INTO v_trend
  FROM generate_series(v_month - interval '5 months', v_month, interval '1 month') m
  LEFT JOIN (SELECT date_trunc('month', date AT TIME ZONE v_tz) AS mm, SUM(amount) AS total FROM expenses
             WHERE property_id = p_property_id AND COALESCE(status, '') <> 'rejected' GROUP BY 1) t ON t.mm = m;

  SELECT jsonb_build_object('id', ab.id, 'year', ab.year, 'status', ab.status, 'approved_by', ab.approved_by,
    'approved_by_name', (SELECT name FROM profiles WHERE id = ab.approved_by),
    'total', COALESCE((SELECT SUM(budgeted) FROM annual_budget_cells WHERE annual_budget_id = ab.id), 0))
  INTO v_annual FROM annual_budgets ab WHERE ab.property_id = p_property_id ORDER BY ab.year DESC LIMIT 1;

  RETURN jsonb_build_object('ok', true, 'month', v_month,
    'opex', v_opex, 'capex', v_capex, 'total', v_opex + v_capex, 'previous_total', v_prev_total,
    'change_pct', CASE WHEN v_prev_total > 0 THEN round(((v_opex + v_capex) - v_prev_total) / v_prev_total * 100, 1) END,
    'budget', COALESCE(v_budget, 0), 'categories', v_cats, 'trend', COALESCE(v_trend, '[]'::jsonb),
    'annual', v_annual, 'is_owner', EXISTS (SELECT 1 FROM property_memberships pm WHERE pm.auth_user_id = auth.uid()
                                             AND pm.property_id = p_property_id AND pm.role = 'owner'));
END $$;

CREATE OR REPLACE FUNCTION annual_budget_approve(p_budget_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ab annual_budgets%ROWTYPE; v_actor text;
BEGIN
  SELECT * INTO v_ab FROM annual_budgets WHERE id = p_budget_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM property_memberships pm WHERE pm.auth_user_id = auth.uid()
                   AND pm.property_id = v_ab.property_id AND pm.role = 'owner') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_ab.status::text <> 'pending_approval' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_pending'); END IF;
  v_actor := ops__profile_id();
  UPDATE annual_budgets SET status = 'approved', approved_by = v_actor, updated_at = now() WHERE id = p_budget_id;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('budget.annual_approved', 'finance-intel', v_ab.property_id, v_actor, 'annual_budget', p_budget_id,
          jsonb_build_object('year', v_ab.year));
  RETURN jsonb_build_object('ok', true);
END $$;

-- /owner/schedule — agenda do dono: o que acontece nos próximos dias.
CREATE OR REPLACE FUNCTION owner_agenda(p_property_id text, p_days integer DEFAULT 14) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tz text; v_today date; v_to date;
BEGIN
  PERFORM ops__require_member(p_property_id);
  v_tz := ops__hotel_tz(p_property_id);
  v_today := ops__local_date(p_property_id);
  v_to := v_today + LEAST(GREATEST(COALESCE(p_days, 14), 1), 60);
  RETURN jsonb_build_object('ok', true, 'from', v_today, 'to', v_to,
    'days', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d::date,
        'arrivals', (SELECT COUNT(*) FROM reservations r WHERE r.property_id = p_property_id AND r.check_in_date = d::date
                       AND r.status IN ('confirmed', 'tentative', 'checked_in', 'checked_out')),
        'departures', (SELECT COUNT(*) FROM reservations r WHERE r.property_id = p_property_id AND r.check_out_date = d::date
                         AND r.status IN ('confirmed', 'checked_in', 'checked_out')),
        'occupied', (SELECT COUNT(DISTINCT ri.room_id) FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
                       WHERE ri.property_id = p_property_id AND ri.check_in_date <= d::date AND ri.check_out_date > d::date
                         AND ri.room_id IS NOT NULL AND r.status IN ('confirmed', 'checked_in', 'checked_out')),
        'shifts', (SELECT COUNT(*) FROM staff_shifts s WHERE s.property_id = p_property_id
                     AND (s.starts_at AT TIME ZONE v_tz)::date = d::date AND s.status <> 'cancelled')) ORDER BY d)
      FROM generate_series(v_today, v_to, interval '1 day') d), '[]'::jsonb),
    'total_rooms', (SELECT COUNT(*) FROM rooms WHERE property_id = p_property_id AND active),
    'items', COALESCE((
      SELECT jsonb_agg(i ORDER BY i->>'date', i->>'kind') FROM (
        SELECT jsonb_build_object('kind', 'event', 'date', e.start_date, 'title', e.name,
          'meta', COALESCE(e.organizer_company, e.organizer_name, '') || COALESCE(' · ' || e.expected_pax || ' pax', ''),
          'href', '/manager/events/' || e.id) AS i
        FROM events e WHERE e.property_id = p_property_id AND e.start_date BETWEEN v_today AND v_to
          AND e.status NOT IN ('cancelled', 'lost')
        UNION ALL
        SELECT jsonb_build_object('kind', 'group', 'date', g.block_start_date, 'title', g.name,
          'meta', g.total_rooms || ' quartos · até ' || to_char(g.block_end_date, 'DD/MM'), 'href', '/manager/groups')
        FROM group_blocks g WHERE g.property_id = p_property_id AND g.block_start_date BETWEEN v_today AND v_to
          AND g.status NOT IN ('cancelled', 'released')
        UNION ALL
        SELECT jsonb_build_object('kind', 'vip', 'date', r.check_in_date, 'title', g.full_name,
          'meta', 'Hóspede ' || COALESCE(g.guest_category, 'VIP') || ' · ' || r.confirmation_code,
          'href', '/manager/reservations/' || r.id)
        FROM reservations r JOIN hotel_guests g ON g.id = r.primary_guest_id
        WHERE r.property_id = p_property_id AND r.check_in_date BETWEEN v_today AND v_to
          AND r.status IN ('confirmed', 'tentative') AND (g.guest_category IN ('vip', 'vvip', 'celebrity') OR g.is_habitue)
        UNION ALL
        SELECT jsonb_build_object('kind', 'preventive', 'date', (pm.next_due AT TIME ZONE v_tz)::date, 'title', pm.name,
          'meta', COALESCE(pm.supplier_name, pm.area, 'Manutenção preventiva'), 'href', '/manager/maintenance/preventive')
        FROM preventive_maintenance pm WHERE pm.property_id = p_property_id AND COALESCE(pm.active, true)
          AND (pm.next_due AT TIME ZONE v_tz)::date <= v_to
        UNION ALL
        SELECT jsonb_build_object('kind', 'document', 'date', (d.expires_at AT TIME ZONE v_tz)::date, 'title', d.title,
          'meta', 'Vencimento de documento', 'href', '/manager/documents')
        FROM documents d WHERE d.property_id = p_property_id AND d.expires_at IS NOT NULL
          AND (d.expires_at AT TIME ZONE v_tz)::date <= v_to
          AND (d.expires_at AT TIME ZONE v_tz)::date >= v_today - 30
        UNION ALL
        SELECT jsonb_build_object('kind', 'city_ledger', 'date', i.due_date, 'title', a.name,
          'meta', 'Fatura vence · R$ ' || to_char(i.amount, 'FM999G999G990D00'), 'href', '/manager/city-ledger')
        FROM city_ledger_items i JOIN city_ledger_accounts a ON a.id = i.account_id
        WHERE i.property_id = p_property_id AND i.amount > 0 AND i.paid_at IS NULL AND i.due_date BETWEEN v_today AND v_to
      ) x), '[]'::jsonb));
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §10 Remoção de legado (ver cabeçalho)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS survey_request(text, text);
DROP FUNCTION IF EXISTS survey_submit(text, integer, integer, integer, integer, integer, text);
DROP FUNCTION IF EXISTS admin_wellness_dashboard();

-- ═══════════════════════════════════════════════════════════════════
-- §11 Storage: buckets privados com policy por prefixo de propriedade
-- ═══════════════════════════════════════════════════════════════════
-- Caminho sempre "<property_id>/...". Membros leem/gravam no prefixo do
-- próprio hotel; relatórios do night audit só o service role grava.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
  ('platform-documents', 'platform-documents', false, 26214400, NULL),
  ('finance-receipts', 'finance-receipts', false, 10485760,
     ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']),
  ('night-audit-reports', 'night-audit-reports', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  EXECUTE 'ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

DROP POLICY IF EXISTS mh_property_docs_select ON storage.objects;
CREATE POLICY mh_property_docs_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id IN ('platform-documents', 'finance-receipts', 'night-audit-reports')
         AND (storage.foldername(name))[1] IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mh_property_docs_insert ON storage.objects;
CREATE POLICY mh_property_docs_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('platform-documents', 'finance-receipts', 'night-audit-reports')
              AND (storage.foldername(name))[1] IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mh_property_docs_delete ON storage.objects;
CREATE POLICY mh_property_docs_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id IN ('platform-documents', 'finance-receipts')
         AND (storage.foldername(name))[1] IN (SELECT property_id FROM user_property_ids())
         AND ops__is_manager((storage.foldername(name))[1]));

-- ═══════════════════════════════════════════════════════════════════
-- Grants — RPCs públicas só para authenticated; internas e de cron fora
-- do alcance do browser (o default do Supabase concede EXECUTE a anon).
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_fn regprocedure;
  v_public text[] := ARRAY[
    'preview_night_audit', 'run_night_audit', 'night_audit_overview', 'night_audit_get',
    'night_audit_settings_save', 'night_audit_attach_pdf', 'night_audit_lock_status',
    'city_ledger_post_charge', 'city_ledger_transfer_folio', 'city_ledger_account_save',
    'city_ledger_overview', 'city_ledger_account_detail', 'package_eligible_reservations',
    'preventive_overview', 'preventive_plan_save', 'preventive_plan_delete', 'preventive_plan_complete',
    'maintenance_equipment_save', 'maintenance_equipment_archive', 'maintenance_equipment_history',
    'time_clock_punch', 'time_clock_status', 'time_clock_mirror', 'time_clock_team',
    'time_clock_employee_save', 'time_clock_manual_entry', 'time_clock_afd_export',
    'expense_create_from_receipt', 'expense_receipts_recent', 'documents_expiring',
    'mob_ride_quote', 'mob_inhouse_guests', 'mob_ride_create', 'mob_available_drivers', 'mob_ride_dispatch',
    'mob_ride_advance', 'mob_ride_complete', 'mob_ride_post_to_folio', 'mob_ride_cancel', 'mob_ops_board',
    'spa_slot_check', 'owner_readiness', 'owner_financial_overview', 'annual_budget_approve', 'owner_agenda',
    'ops__is_manager'];
  v_service text[] := ARRAY['night_audit_due_properties', 'night_audit_run_scheduled', 'documents_expiry_sweep'];
  v_internal text[] := ARRAY[
    'ops__profile_id', 'ops__require_member', 'ops__require_manager', 'ops__new_id', 'ops__hotel_tz',
    'ops__local_date', 'night_audit__closed_through', 'night_audit__settings', 'night_audit__business_date',
    'night_audit__preview', 'night_audit__report', 'night_audit__execute', 'night_audit__log_run',
    'night_audit__lock_message', 'night_audit__lock_reservations', 'night_audit__lock_folio_items',
    'city_ledger__settle_fifo', 'time_clock__insert', 'expense__guess_category', 'mob__fare',
    'mob__post_folio', 'spa__therapist_conflict', 'spa__appointments_guard'];
BEGIN
  FOR v_fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = ANY (v_public || v_service || v_internal) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_fn);
  END LOOP;
  FOR v_fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = ANY (v_public) LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_fn);
  END LOOP;
  FOR v_fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = ANY (v_service || v_internal) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- §12 Seeds (hc-demo-01) — datas relativas a CURRENT_DATE, idempotentes
-- ═══════════════════════════════════════════════════════════════════

DO $seed$
DECLARE
  v_pid text := 'hc-demo-01';
  v_mgr text;
  v_staff record; v_day date; v_tz text := 'America/Sao_Paulo'; v_i int := 0;
  v_res text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = v_pid) THEN RETURN; END IF;
  v_mgr := COALESCE((SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1),
                    (SELECT id FROM profiles WHERE property_id = v_pid AND role IN ('manager', 'owner') ORDER BY id LIMIT 1));

  -- Night audit: agendamento + histórico de execuções das últimas noites.
  INSERT INTO night_audit_settings (property_id, enabled, run_at, lock_reopen_stays, lock_closed_postings, notify, updated_by)
  VALUES (v_pid, true, '03:00', true, true, true, v_mgr) ON CONFLICT (property_id) DO NOTHING;

  UPDATE night_audits na
  SET report = night_audit__report(na.property_id, na.audit_date),
      trigger_kind = CASE WHEN na.audit_date < CURRENT_DATE - 3 THEN 'scheduled' ELSE na.trigger_kind END
  WHERE na.property_id = v_pid AND na.report = '{}'::jsonb;

  INSERT INTO night_audit_runs (id, property_id, audit_date, trigger_kind, status, message, audit_id, actor_id, started_at, finished_at)
  SELECT 'nar-seed-' || to_char(na.audit_date, 'YYYYMMDD'), v_pid, na.audit_date, na.trigger_kind, 'ok', NULL, na.id,
         CASE WHEN na.trigger_kind = 'manual' THEN v_mgr END,
         ((na.audit_date + 1)::timestamp + time '03:00') AT TIME ZONE v_tz,
         ((na.audit_date + 1)::timestamp + time '03:01') AT TIME ZONE v_tz
  FROM night_audits na
  WHERE na.property_id = v_pid AND na.status = 'closed' AND na.audit_date >= CURRENT_DATE - 10
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO night_audit_runs (id, property_id, audit_date, trigger_kind, status, message, actor_id, started_at, finished_at)
  VALUES ('nar-seed-err-1', v_pid, CURRENT_DATE - 12, 'scheduled', 'error',
          'Tempo esgotado ao gerar o PDF. Nova tentativa às 03:15 concluiu o fechamento.', NULL,
          ((CURRENT_DATE - 11)::timestamp + time '03:00') AT TIME ZONE v_tz,
          ((CURRENT_DATE - 11)::timestamp + time '03:02') AT TIME ZONE v_tz)
  ON CONFLICT (id) DO NOTHING;

  -- City ledger: empresas e agência com faturas em aberto, vencidas e pagas.
  INSERT INTO city_ledger_accounts (id, property_id, account_kind, name, legal_name, document_type, document_number,
    email, phone, city, state, payment_terms_days, credit_limit, current_balance, status, notes)
  VALUES
    ('cla-seed-magalu', v_pid, 'company', 'Magazine Luiza', 'Magazine Luiza S.A.', 'cnpj', '47.960.950/0001-21',
     'viagens@magazineluiza.com.br', '(16) 3711-2002', 'Franca', 'SP', 30, 25000, 6840.00, 'active',
     'Faturamento mensal consolidado · centro de custo Comercial'),
    ('cla-seed-itau', v_pid, 'company', 'Itaú Unibanco', 'Itaú Unibanco S.A.', 'cnpj', '60.701.190/0001-04',
     'eventos.corporativos@itau.com.br', '(11) 4004-4828', 'São Paulo', 'SP', 45, 40000, 12380.00, 'active',
     'Hospedagem de diretoria regional'),
    ('cla-seed-cvc', v_pid, 'agency', 'CVC Corp', 'CVC Brasil Operadora e Agência de Viagens S.A.', 'cnpj', '10.760.260/0001-19',
     'financeiro.hotelaria@cvc.com.br', '(11) 2124-6000', 'Santo André', 'SP', 30, 15000, 0, 'active',
     'Repasse de grupos de lazer')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO city_ledger_items (id, account_id, property_id, source_kind, description, amount, due_date, paid_at, posted_at, posted_by, metadata)
  VALUES
    ('cli-seed-01', 'cla-seed-magalu', v_pid, 'manual_charge', 'Hospedagem · Juliana Prado · 3 diárias', 2580.00, CURRENT_DATE + 18, NULL, now() - interval '12 days', v_mgr, '{}'),
    ('cli-seed-02', 'cla-seed-magalu', v_pid, 'manual_charge', 'Hospedagem · Rodrigo Teles · 4 diárias', 4260.00, CURRENT_DATE - 6, NULL, now() - interval '36 days', v_mgr, '{}'),
    ('cli-seed-03', 'cla-seed-itau', v_pid, 'manual_charge', 'Diretoria regional · 2 quartos · 3 diárias', 7980.00, CURRENT_DATE - 34, NULL, now() - interval '79 days', v_mgr, '{}'),
    ('cli-seed-04', 'cla-seed-itau', v_pid, 'manual_charge', 'Sala de reunião · meio período', 1400.00, CURRENT_DATE + 25, NULL, now() - interval '20 days', v_mgr, '{}'),
    ('cli-seed-05', 'cla-seed-itau', v_pid, 'manual_charge', 'Hospedagem · Marcelo Antunes · 3 diárias', 3000.00, CURRENT_DATE + 31, NULL, now() - interval '14 days', v_mgr, '{}'),
    ('cli-seed-06', 'cla-seed-cvc', v_pid, 'manual_charge', 'Grupo Feriado · 4 quartos · 2 diárias', 5120.00, CURRENT_DATE - 20, now() - interval '18 days', now() - interval '50 days', v_mgr, '{"paid_amount": 5120}'),
    ('cli-seed-07', 'cla-seed-cvc', v_pid, 'payment', 'TED recebida · CVC Corp', -5120.00, NULL, now() - interval '18 days', now() - interval '18 days', v_mgr, '{}')
  ON CONFLICT (id) DO NOTHING;

  -- Manutenção preventiva: equipamentos, planos e histórico.
  INSERT INTO maintenance_equipment (id, property_id, name, category, location, brand, model, serial_number, installed_at, warranty_until, notes)
  VALUES
    ('eq-seed-split-suites', v_pid, 'Splits das suítes (9 un.)', 'hvac', 'Suítes 101–203', 'Daikin', 'EcoSwing 12.000 BTU', 'DK-ECO-12K-2023', CURRENT_DATE - 900, CURRENT_DATE + 195, 'Limpeza de filtro trimestral, higienização semestral'),
    ('eq-seed-aquecedor', v_pid, 'Aquecimento solar + boiler', 'plumbing', 'Casa de máquinas', 'Komeco', 'Boiler 1000 L', 'KOM-B1000-1187', CURRENT_DATE - 1400, NULL, 'Ânodo de magnésio a cada 12 meses'),
    ('eq-seed-gerador', v_pid, 'Gerador de emergência', 'electrical', 'Subsolo', 'Stemac', 'GTA 55 kVA', 'STM-55-20419', CURRENT_DATE - 2100, NULL, 'Teste em carga mensal'),
    ('eq-seed-bomba-piscina', v_pid, 'Bomba e filtro da piscina', 'pool', 'Área da piscina', 'Jacuzzi', 'Filtro 15TP', 'JCZ-15TP-0932', CURRENT_DATE - 700, CURRENT_DATE - 5, NULL),
    ('eq-seed-extintores', v_pid, 'Extintores (14 un.)', 'safety', 'Todos os andares', 'Kidde', 'PQS 4 kg / CO2 6 kg', NULL, CURRENT_DATE - 300, NULL, 'Recarga anual obrigatória (NBR 12962)'),
    ('eq-seed-coifa', v_pid, 'Coifa e exaustão da cozinha', 'kitchen', 'Cozinha', 'Tramontina', 'Exaustor industrial', NULL, CURRENT_DATE - 1100, NULL, 'Limpeza de dutos semestral')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO preventive_maintenance (id, property_id, name, area, type, frequency_days, last_done, next_due,
    supplier_name, notes, equipment_id, checklist, estimated_cost, active)
  VALUES
    ('pm-seed-filtros', v_pid, 'Limpeza de filtros dos splits', 'Suítes', 'hvac', 90, now() - interval '84 days', now() + interval '6 days',
     'Clima Frio Refrigeração', NULL, 'eq-seed-split-suites', ARRAY['Desligar disjuntor', 'Lavar filtros', 'Verificar dreno', 'Testar controle'], 450, true),
    ('pm-seed-higienizacao', v_pid, 'Higienização completa dos splits', 'Suítes', 'hvac', 180, now() - interval '190 days', now() - interval '10 days',
     'Clima Frio Refrigeração', 'Agendar com ocupação baixa', 'eq-seed-split-suites', ARRAY['Bactericida na serpentina', 'Limpeza da turbina'], 1800, true),
    ('pm-seed-anodo', v_pid, 'Troca do ânodo do boiler', 'Casa de máquinas', 'plumbing', 365, now() - interval '300 days', now() + interval '65 days',
     'Hidráulica Paulista', NULL, 'eq-seed-aquecedor', ARRAY['Fechar registro', 'Drenar 20 L', 'Trocar ânodo'], 380, true),
    ('pm-seed-gerador', v_pid, 'Teste do gerador em carga', 'Subsolo', 'electrical', 30, now() - interval '33 days', now() - interval '3 days',
     'Stemac Assistência', NULL, 'eq-seed-gerador', ARRAY['Nível de óleo', 'Bateria', 'Teste 15 min em carga'], 0, true),
    ('pm-seed-piscina', v_pid, 'Retrolavagem do filtro', 'Piscina', 'pool', 7, now() - interval '5 days', now() + interval '2 days',
     NULL, 'Equipe interna', 'eq-seed-bomba-piscina', ARRAY['Retrolavar 3 min', 'Enxaguar 1 min', 'Medir pH e cloro'], 0, true),
    ('pm-seed-extintores', v_pid, 'Recarga e inspeção dos extintores', 'Hotel', 'safety', 365, now() - interval '340 days', now() + interval '25 days',
     'Extinfire Brasil', 'Exigência do AVCB', 'eq-seed-extintores', ARRAY['Pesagem', 'Lacre', 'Etiqueta de validade'], 980, true),
    ('pm-seed-coifa', v_pid, 'Limpeza de dutos da coifa', 'Cozinha', 'kitchen', 180, now() - interval '150 days', now() + interval '30 days',
     'Exaustão Limpa', NULL, 'eq-seed-coifa', ARRAY['Desengraxe dos filtros', 'Limpeza do duto'], 1200, true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO preventive_maintenance_logs (id, property_id, plan_id, equipment_id, kind, done_at, done_by, supplier_name, cost, notes)
  VALUES
    ('pml-seed-01', v_pid, 'pm-seed-filtros', 'eq-seed-split-suites', 'preventive', now() - interval '84 days', v_mgr, 'Clima Frio Refrigeração', 450, 'Filtro da 203 trocado'),
    ('pml-seed-02', v_pid, 'pm-seed-filtros', 'eq-seed-split-suites', 'preventive', now() - interval '174 days', v_mgr, 'Clima Frio Refrigeração', 450, NULL),
    ('pml-seed-03', v_pid, 'pm-seed-higienizacao', 'eq-seed-split-suites', 'preventive', now() - interval '190 days', v_mgr, 'Clima Frio Refrigeração', 1800, NULL),
    ('pml-seed-04', v_pid, NULL, 'eq-seed-split-suites', 'corrective', now() - interval '40 days', v_mgr, 'Clima Frio Refrigeração', 620, 'Recarga de gás · suíte 102'),
    ('pml-seed-05', v_pid, 'pm-seed-gerador', 'eq-seed-gerador', 'preventive', now() - interval '33 days', v_mgr, 'Stemac Assistência', 0, 'Bateria em 12,6 V'),
    ('pml-seed-06', v_pid, 'pm-seed-gerador', 'eq-seed-gerador', 'preventive', now() - interval '63 days', v_mgr, 'Stemac Assistência', 0, NULL),
    ('pml-seed-07', v_pid, 'pm-seed-anodo', 'eq-seed-aquecedor', 'preventive', now() - interval '300 days', v_mgr, 'Hidráulica Paulista', 380, NULL),
    ('pml-seed-08', v_pid, 'pm-seed-piscina', 'eq-seed-bomba-piscina', 'preventive', now() - interval '5 days', v_mgr, NULL, 0, 'pH 7,4 · cloro 1,8 ppm'),
    ('pml-seed-09', v_pid, 'pm-seed-extintores', 'eq-seed-extintores', 'preventive', now() - interval '340 days', v_mgr, 'Extinfire Brasil', 940, '14 unidades recarregadas')
  ON CONFLICT (id) DO NOTHING;

  -- OCR: fornecedores com CNPJ e despesas criadas a partir de recibos.
  INSERT INTO suppliers (id, property_id, name, service_type, phone, email, rating, notes, total_spent, cnpj)
  VALUES
    ('sup-seed-atacadao', v_pid, 'Atacadão', 'Alimentos e bebidas', '(11) 3779-6000', NULL, 4, 'Compras semanais do café da manhã', 0, '75.315.333/0001-09'),
    ('sup-seed-leroy', v_pid, 'Leroy Merlin', 'Material de manutenção', '(11) 4020-5376', NULL, 4, NULL, 0, '01.438.784/0001-05')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO expenses (id, property_id, date, amount, category, supplier_id, supplier_name, description,
    receipt_photo_url, registered_by, status, expense_type)
  VALUES
    ('exp-seed-ocr-1', v_pid, now() - interval '3 days', 1286.40, 'Alimentação', 'sup-seed-atacadao', 'Atacadão',
     'Atacadão · NF 184233 · café, leite integral, frios, frutas', NULL, COALESCE(v_mgr, 'system'), 'registered', 'opex'),
    ('exp-seed-ocr-2', v_pid, now() - interval '6 days', 342.90, 'Manutenção', 'sup-seed-leroy', 'Leroy Merlin',
     'Leroy Merlin · NF 77812 · lâmpadas LED, vedante, sifão', NULL, COALESCE(v_mgr, 'system'), 'registered', 'opex'),
    ('exp-seed-ocr-3', v_pid, now() - interval '9 days', 218.75, 'Transporte', NULL, 'Posto Shell Av. Paulista',
     'Posto Shell · NF 5521 · combustível do transfer', NULL, COALESCE(v_mgr, 'system'), 'registered', 'opex')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO expense_receipts (id, property_id, expense_id, storage_path, ocr, cnpj, issuer_name, issued_on, total, created_by, created_at)
  VALUES
    ('rcp-seed-1', v_pid, 'exp-seed-ocr-1', NULL, '{"cnpj":"75.315.333/0001-09","nomeEstabelecimento":"Atacadão","numeroNF":"184233","valorTotal":1286.40,"formaPagamento":"Cartão de débito"}',
     '75315333000109', 'Atacadão', CURRENT_DATE - 3, 1286.40, v_mgr, now() - interval '3 days'),
    ('rcp-seed-2', v_pid, 'exp-seed-ocr-2', NULL, '{"cnpj":"01.438.784/0001-05","nomeEstabelecimento":"Leroy Merlin","numeroNF":"77812","valorTotal":342.90,"formaPagamento":"Pix"}',
     '01438784000105', 'Leroy Merlin', CURRENT_DATE - 6, 342.90, v_mgr, now() - interval '6 days'),
    ('rcp-seed-3', v_pid, 'exp-seed-ocr-3', NULL, '{"nomeEstabelecimento":"Posto Shell Av. Paulista","numeroNF":"5521","valorTotal":218.75}',
     NULL, 'Posto Shell Av. Paulista', CURRENT_DATE - 9, 218.75, v_mgr, now() - interval '9 days')
  ON CONFLICT (id) DO NOTHING;

  -- Cofre: licenças e apólices com vencimento próximo.
  INSERT INTO documents (id, property_id, title, category, description, file_name, file_type, uploaded_at,
    uploaded_by, expires_at, access, tags, starred, version, alert_days)
  VALUES
    ('doc-seed-sanitaria', v_pid, 'Licença sanitária · cozinha', 'property', 'Vigilância Sanitária municipal',
     'licenca_sanitaria.pdf', 'pdf', now() - interval '360 days', COALESCE(v_mgr, 'system'), now() + interval '6 days', 'manager',
     ARRAY['licença', 'cozinha'], false, 1, 30),
    ('doc-seed-seguro', v_pid, 'Apólice de seguro patrimonial', 'insurance', 'Porto Seguro · cobertura incêndio e responsabilidade civil',
     'apolice_porto_2026.pdf', 'pdf', now() - interval '200 days', COALESCE(v_mgr, 'system'), now() + interval '165 days', 'owner_only',
     ARRAY['seguro'], false, 1, 30),
    ('doc-seed-cadastur', v_pid, 'Certificado Cadastur', 'tax', 'Ministério do Turismo · meio de hospedagem',
     'cadastur.pdf', 'pdf', now() - interval '700 days', COALESCE(v_mgr, 'system'), now() - interval '4 days', 'manager',
     ARRAY['cadastur'], false, 1, 30)
  ON CONFLICT (id) DO NOTHING;

  -- Ponto eletrônico: cadastro e marcações dos últimos 12 dias úteis.
  IF NOT EXISTS (SELECT 1 FROM time_clock_entries WHERE property_id = v_pid AND nsr IS NOT NULL) THEN
    FOR v_staff IN
      SELECT id, row_number() OVER (ORDER BY id) AS n FROM profiles
      WHERE property_id = v_pid AND role = 'staff' AND COALESCE(active, true) ORDER BY id LIMIT 4
    LOOP
      INSERT INTO time_clock_employees (property_id, profile_id, cpf, pis, admission_date, daily_minutes, break_minutes)
      VALUES (v_pid, v_staff.id, (ARRAY['52998224725', '11144477735', '39053344705', '87748248800'])[v_staff.n::int],
              NULL, CURRENT_DATE - (200 + v_staff.n * 90)::int, 440, 60)
      ON CONFLICT DO NOTHING;
    END LOOP;
    FOR v_day IN SELECT d::date FROM generate_series(CURRENT_DATE - 40, CURRENT_DATE - 1, interval '1 day') d ORDER BY d LOOP
      CONTINUE WHEN EXTRACT(ISODOW FROM v_day) = 7;
      FOR v_staff IN
        SELECT id, row_number() OVER (ORDER BY id) AS n FROM profiles
        WHERE property_id = v_pid AND role = 'staff' AND COALESCE(active, true) ORDER BY id LIMIT 4
      LOOP
        v_i := v_i + 1;
        PERFORM time_clock__insert(v_pid, v_staff.id, 'clock_in',
          (v_day::timestamp + time '07:00' + make_interval(mins => (v_i * 7) % 13)) AT TIME ZONE v_tz, 'mobile', NULL, NULL, v_staff.id);
        PERFORM time_clock__insert(v_pid, v_staff.id, 'clock_out',
          (v_day::timestamp + time '11:30' + make_interval(mins => (v_i * 5) % 9)) AT TIME ZONE v_tz, 'mobile', NULL, NULL, v_staff.id);
        PERFORM time_clock__insert(v_pid, v_staff.id, 'clock_in',
          (v_day::timestamp + time '12:30' + make_interval(mins => (v_i * 3) % 7)) AT TIME ZONE v_tz, 'mobile', NULL, NULL, v_staff.id);
        -- Um esquecimento por pessoa: saída lançada pelo gestor com justificativa.
        IF v_day = CURRENT_DATE - 3 - v_staff.n::int THEN
          PERFORM time_clock__insert(v_pid, v_staff.id, 'clock_out',
            (v_day::timestamp + time '15:20') AT TIME ZONE v_tz, 'manual', NULL,
            'Esqueceu de marcar a saída; confirmado pela escala.', v_mgr);
        ELSE
          PERFORM time_clock__insert(v_pid, v_staff.id, 'clock_out',
            (v_day::timestamp + time '15:20' + make_interval(mins => (v_i * 11) % 17)) AT TIME ZONE v_tz, 'mobile', NULL, NULL, v_staff.id);
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  -- Mobius Drive: motorista livre para despacho + pedidos aguardando
  -- (um ligado a hóspede em casa, para lançar no folio).
  INSERT INTO mob_vehicles (id, operator_id, plate, model, brand, year, color, category, capacity, is_hotel_owned, active)
  VALUES ('mob-veh-seed-tcross', v_pid, 'RTA4E21', 'T-Cross Highline', 'Volkswagen', 2024, 'Cinza Platinum', 'executive', 4, true, true)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO mob_drivers (id, operator_id, full_name, doc_cpf, cnh_number, cnh_category, cnh_expires, phone, email,
    kyc_status, kyc_approved_at, status, rating, total_rides, primary_vehicle_id, active)
  VALUES ('mob-drv-seed-rafaela', v_pid, 'Rafaela Moura', '390.533.447-05', '04821937155', 'B', CURRENT_DATE + 900,
    '(11) 97412-5530', 'rafaela.moura@motoristas.mobius.app', 'approved', now() - interval '60 days', 'available',
    4.93, 212, 'mob-veh-seed-tcross', true)
  ON CONFLICT (id) DO NOTHING;
  UPDATE mob_vehicles SET driver_id = 'mob-drv-seed-rafaela' WHERE id = 'mob-veh-seed-tcross' AND driver_id IS NULL;

  SELECT r.id INTO v_res FROM reservations r WHERE r.property_id = v_pid AND r.status = 'checked_in'
  ORDER BY r.check_in_date DESC LIMIT 1;
  INSERT INTO mob_ride_requests (id, operator_id, reservation_id, guest_name, guest_phone, kind, pickup_address,
    dropoff_address, scheduled_at, vehicle_category, pax, special_requests, estimated_distance_km,
    estimated_duration_min, estimated_price, status, created_by)
  VALUES
    ('mob-req-seed-gru', v_pid, v_res, COALESCE((SELECT g.full_name FROM reservations r JOIN hotel_guests g ON g.id = r.primary_guest_id WHERE r.id = v_res), 'Helena Duarte'),
     '(11) 98123-4410', 'transfer', 'Hotel · recepção', 'Aeroporto de Guarulhos · Terminal 3',
     now() + interval '3 hours', 'executive', 2, '2 malas grandes', 32, 50, 268.00, 'pending', v_mgr),
    ('mob-req-seed-masp', v_pid, NULL, 'Renato Siqueira', '(21) 99654-0021', 'on_demand', 'Hotel · recepção',
     'MASP · Av. Paulista, 1578', NULL, 'standard', 1, NULL, 6.5, 18, 42.00, 'pending', v_mgr)
  ON CONFLICT (id) DO NOTHING;
END
$seed$;

COMMIT;
