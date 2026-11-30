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
           SUM(CASE WHEN fi.kind = 'payment' THEN -fi.amount ELSE -fi.amount END)::numeric(14,2) AS amount,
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
  PERFORM ops__require_member(p_property_id);
  RETURN night_audit__preview(p_property_id, p_audit_date);
END $$;

-- Fechamento manual (mantém a assinatura de 053).
CREATE OR REPLACE FUNCTION run_night_audit(
  p_property_id text, p_audit_date date DEFAULT CURRENT_DATE, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text; v_res jsonb;
BEGIN
  v_actor := ops__require_member(p_property_id);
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
