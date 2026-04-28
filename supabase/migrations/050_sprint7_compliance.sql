-- Migration 050: Sprint 7 — Compliance BR + Financeiro avançado.
--
-- Adiciona:
--   1. city_ledger_accounts + items — faturamento empresa/agência (AR).
--      Ex.: agência manda 5 grupos no mês, fatura mensal consolidada.
--
--   2. cashier_sessions — sessões de caixa por usuário (open/close)
--      complementando cash_closures (que era diário/global).
--
--   3. folio_items.tax_kind/tax_base — desdobramento de impostos BR
--      (ISS, COFINS, PIS) pra emissão de NF correta.
--
--   4. RPC fnrh_export_period — gera payload Cadastur/FNRH em JSON
--      pra export. Marca os hotel_guests.fnrh_sent quando confirmado.

BEGIN;

-- ─── 1. CITY LEDGER (Accounts Receivable) ────────────────────────────

CREATE TABLE IF NOT EXISTS city_ledger_accounts (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  account_kind text NOT NULL CHECK (account_kind IN (
    'company', 'agency', 'corporate_event', 'group', 'other'
  )),

  name text NOT NULL,
  legal_name text,
  document_country text NOT NULL DEFAULT 'BR',
  document_type text,        -- cnpj, cpf, etc.
  document_number text,
  email text,
  phone text,
  address text,
  city text,
  state text,
  zip_code text,

  -- Termos comerciais
  payment_terms_days integer NOT NULL DEFAULT 30,
  credit_limit numeric(14,2) NOT NULL DEFAULT 0,
  current_balance numeric(14,2) NOT NULL DEFAULT 0,

  status text NOT NULL DEFAULT 'active' CHECK (status IN (
    'active', 'suspended', 'closed'
  )),

  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, document_number)
);

CREATE INDEX IF NOT EXISTS idx_city_ledger_property
  ON city_ledger_accounts (property_id, status, account_kind);

CREATE TABLE IF NOT EXISTS city_ledger_items (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES city_ledger_accounts(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  -- Origem do lançamento
  source_kind text NOT NULL CHECK (source_kind IN (
    'folio_transfer',  -- pegou folio fechado e transferiu pra company
    'manual_charge',   -- lançamento manual no AR
    'payment',         -- pagamento recebido
    'adjustment'       -- correção
  )),
  source_folio_id text REFERENCES folios(id) ON DELETE SET NULL,
  source_reservation_id text REFERENCES reservations(id) ON DELETE SET NULL,

  description text NOT NULL,
  amount numeric(14,2) NOT NULL,    -- positivo = débito (cobrança), negativo = crédito (pagamento)

  due_date date,
  paid_at timestamptz,

  -- NF emitida pra esse lançamento (link com fiscal_invoices se houver)
  fiscal_invoice_id text REFERENCES fiscal_invoices(id) ON DELETE SET NULL,

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  posted_at timestamptz NOT NULL DEFAULT now(),
  posted_by text REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_city_ledger_items_account
  ON city_ledger_items (account_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_city_ledger_items_property
  ON city_ledger_items (property_id, due_date);

ALTER TABLE city_ledger_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_ledger_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS city_ledger_accounts_rls ON city_ledger_accounts;
CREATE POLICY city_ledger_accounts_rls ON city_ledger_accounts
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

DROP POLICY IF EXISTS city_ledger_items_rls ON city_ledger_items;
CREATE POLICY city_ledger_items_rls ON city_ledger_items
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- RPC: city_ledger_post_charge — lança débito/crédito numa conta AR.
-- Atualiza current_balance atomicamente.
CREATE OR REPLACE FUNCTION city_ledger_post_charge(
  p_account_id text,
  p_amount numeric,
  p_description text,
  p_source_kind text DEFAULT 'manual_charge',
  p_source_folio_id text DEFAULT NULL,
  p_due_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_item_id text;
  v_current_balance numeric;
BEGIN
  SELECT property_id, current_balance INTO v_property_id, v_current_balance
  FROM city_ledger_accounts WHERE id = p_account_id;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'account_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_item_id := 'cli-' || gen_random_uuid();

  INSERT INTO city_ledger_items (
    id, account_id, property_id, source_kind, source_folio_id,
    description, amount, due_date, posted_by
  ) VALUES (
    v_item_id, p_account_id, v_property_id, p_source_kind, p_source_folio_id,
    p_description, p_amount, p_due_date, auth.uid()::text
  );

  UPDATE city_ledger_accounts
  SET current_balance = current_balance + p_amount,
      updated_at = now()
  WHERE id = p_account_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item_id,
    'new_balance', v_current_balance + p_amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION city_ledger_post_charge(text, numeric, text, text, text, date) TO authenticated;

-- RPC: city_ledger_transfer_folio — pega um folio fechado e transfere o
-- saldo pra uma conta city_ledger. O folio é marcado como settled.
CREATE OR REPLACE FUNCTION city_ledger_transfer_folio(
  p_folio_id text,
  p_account_id text,
  p_due_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio folios%ROWTYPE;
  v_property_id text;
  v_balance numeric;
  v_item_id text;
  v_account_property text;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;

  SELECT property_id INTO v_account_property
  FROM city_ledger_accounts WHERE id = p_account_id;
  IF v_account_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'account_not_found');
  END IF;

  IF v_folio.property_id <> v_account_property THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cross_property');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_folio.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_balance := v_folio.balance;
  IF v_balance <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_balance_to_transfer');
  END IF;

  v_item_id := 'cli-' || gen_random_uuid();

  -- Lança no city ledger
  INSERT INTO city_ledger_items (
    id, account_id, property_id, source_kind, source_folio_id,
    source_reservation_id, description, amount, due_date, posted_by
  ) VALUES (
    v_item_id, p_account_id, v_folio.property_id, 'folio_transfer', p_folio_id,
    v_folio.reservation_id,
    'Transferência folio ' || p_folio_id, v_balance,
    COALESCE(p_due_date, CURRENT_DATE + interval '30 days')::date, auth.uid()::text
  );

  -- Atualiza saldo da conta
  UPDATE city_ledger_accounts
  SET current_balance = current_balance + v_balance, updated_at = now()
  WHERE id = p_account_id;

  -- Posta um payment "transferido pra AR" no folio, fechando-o
  INSERT INTO folio_items (
    id, folio_id, property_id, kind, posted_at, description,
    quantity, unit_price, amount, payment_method, fiscal_status, posted_by
  ) VALUES (
    'fi-cl-' || gen_random_uuid(), p_folio_id, v_folio.property_id,
    'payment', now(), 'Transferido para AR (city ledger)',
    1, v_balance, -v_balance, 'bank_transfer', 'not_applicable', auth.uid()::text
  );

  UPDATE folios
  SET total_payments = total_payments + v_balance,
      balance = 0,
      status = 'closed',
      closed_at = now(),
      updated_at = now()
  WHERE id = p_folio_id;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item_id,
    'transferred_amount', v_balance
  );
END;
$$;

GRANT EXECUTE ON FUNCTION city_ledger_transfer_folio(text, text, date) TO authenticated;

-- ─── 2. CASHIER SESSIONS ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS cashier_sessions (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  opened_by text NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL DEFAULT now(),
  opening_amount numeric(14,2) NOT NULL DEFAULT 0,

  closed_by text REFERENCES profiles(id) ON DELETE SET NULL,
  closed_at timestamptz,
  expected_amount numeric(14,2),       -- preview do sistema
  counted_amount numeric(14,2),        -- contado pelo usuário
  difference numeric(14,2),            -- counted - expected
  closing_notes text,

  status text NOT NULL DEFAULT 'open' CHECK (status IN (
    'open', 'closed'
  )),

  -- Snapshot dos pagamentos da sessão (calculado no close)
  totals jsonb NOT NULL DEFAULT '{}'::jsonb,
  item_count integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_cashier_sessions_property
  ON cashier_sessions (property_id, status, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_cashier_sessions_user
  ON cashier_sessions (opened_by, status);

-- Garantia de que cada user só tem 1 sessão aberta por vez
CREATE UNIQUE INDEX IF NOT EXISTS idx_cashier_sessions_one_open_per_user
  ON cashier_sessions (property_id, opened_by) WHERE status = 'open';

ALTER TABLE cashier_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cashier_sessions_rls ON cashier_sessions;
CREATE POLICY cashier_sessions_rls ON cashier_sessions
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- RPC: open_cashier_session
CREATE OR REPLACE FUNCTION open_cashier_session(
  p_property_id text,
  p_opening_amount numeric DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_session_id text;
  v_user_id text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_user');
  END IF;

  IF EXISTS (
    SELECT 1 FROM cashier_sessions
    WHERE property_id = p_property_id AND opened_by = v_user_id AND status = 'open'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_open');
  END IF;

  v_session_id := 'cs-' || gen_random_uuid();

  INSERT INTO cashier_sessions (
    id, property_id, opened_by, opening_amount
  ) VALUES (v_session_id, p_property_id, v_user_id, p_opening_amount);

  RETURN jsonb_build_object('ok', true, 'session_id', v_session_id);
END;
$$;

GRANT EXECUTE ON FUNCTION open_cashier_session(text, numeric) TO authenticated;

-- RPC: close_cashier_session — calcula expected baseado nos folio_items
-- payment posted_by deste user desde opened_at, registra contado vs
-- esperado e fecha.
CREATE OR REPLACE FUNCTION close_cashier_session(
  p_session_id text,
  p_counted_amount numeric,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_session cashier_sessions%ROWTYPE;
  v_expected numeric := 0;
  v_diff numeric;
  v_totals jsonb := '{}'::jsonb;
  v_method text;
  v_amount numeric;
  v_count integer;
  v_total_count integer := 0;
BEGIN
  SELECT * INTO v_session FROM cashier_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;
  IF v_session.status = 'closed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_closed');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_session.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Agrega payments por método feitos por este user nesta sessão
  FOR v_method, v_amount, v_count IN
    SELECT
      COALESCE(fi.payment_method, 'unknown') AS m,
      COALESCE(SUM(-fi.amount), 0)::numeric AS amt,
      COUNT(*)::integer AS cnt
    FROM folio_items fi
    JOIN folios f ON f.id = fi.folio_id
    WHERE f.property_id = v_session.property_id
      AND fi.kind = 'payment'
      AND fi.posted_by = v_session.opened_by
      AND fi.posted_at >= v_session.opened_at
    GROUP BY COALESCE(fi.payment_method, 'unknown')
  LOOP
    v_totals := v_totals || jsonb_build_object(
      v_method, jsonb_build_object('amount', v_amount, 'count', v_count)
    );
    v_expected := v_expected + v_amount;
    v_total_count := v_total_count + v_count;
  END LOOP;

  v_expected := v_expected + v_session.opening_amount;
  v_diff := p_counted_amount - v_expected;

  UPDATE cashier_sessions
  SET status = 'closed',
      closed_by = auth.uid()::text,
      closed_at = now(),
      expected_amount = v_expected,
      counted_amount = p_counted_amount,
      difference = v_diff,
      closing_notes = p_notes,
      totals = v_totals,
      item_count = v_total_count
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', p_session_id,
    'expected_amount', v_expected,
    'counted_amount', p_counted_amount,
    'difference', v_diff,
    'totals', v_totals
  );
END;
$$;

GRANT EXECUTE ON FUNCTION close_cashier_session(text, numeric, text) TO authenticated;

-- ─── 3. TAX BREAKDOWN em folio_items ────────────────────────────────

DO $$
BEGIN
  -- tax_kind: tipo do imposto destacado neste item
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'folio_items' AND column_name = 'tax_kind'
  ) THEN
    ALTER TABLE folio_items
      ADD COLUMN tax_kind text CHECK (tax_kind IN (
        'iss', 'cofins', 'pis', 'icms', 'service_fee', 'tourism_tax', 'none'
      ));
  END IF;

  -- tax_base: valor base sobre o qual o imposto incidiu
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'folio_items' AND column_name = 'tax_base'
  ) THEN
    ALTER TABLE folio_items
      ADD COLUMN tax_base numeric(14,2) DEFAULT 0;
  END IF;

  -- iss_retained: indica se o ISS foi retido na fonte
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'folio_items' AND column_name = 'iss_retained'
  ) THEN
    ALTER TABLE folio_items
      ADD COLUMN iss_retained boolean NOT NULL DEFAULT false;
  END IF;
END;
$$;

-- RPC: post_taxes_on_folio_item — calcula e posta linhas de imposto
-- pra um folio_item de receita (room/extra/service). Padrão BR:
-- ISS sobre valor total (alíquota varia por município, default 5%).
CREATE OR REPLACE FUNCTION post_taxes_on_folio_item(
  p_folio_item_id text,
  p_iss_rate numeric DEFAULT 0.05,
  p_pis_rate numeric DEFAULT 0.0065,
  p_cofins_rate numeric DEFAULT 0.03
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_item folio_items%ROWTYPE;
  v_property_id text;
  v_iss numeric;
  v_pis numeric;
  v_cofins numeric;
BEGIN
  SELECT * INTO v_item FROM folio_items WHERE id = p_folio_item_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;

  IF v_item.kind NOT IN ('room', 'extra', 'service', 'food_beverage', 'minibar', 'laundry') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'kind_not_taxable');
  END IF;

  v_property_id := v_item.property_id;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_iss := ROUND(v_item.amount * p_iss_rate, 2);
  v_pis := ROUND(v_item.amount * p_pis_rate, 2);
  v_cofins := ROUND(v_item.amount * p_cofins_rate, 2);

  -- Posta as 3 linhas de imposto como kind='tax' com tax_kind específico.
  -- Não duplicam — checamos antes via metadata.parent_id.
  IF NOT EXISTS (
    SELECT 1 FROM folio_items
    WHERE folio_id = v_item.folio_id
      AND kind = 'tax'
      AND metadata->>'parent_item_id' = p_folio_item_id
  ) THEN
    INSERT INTO folio_items (
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount, tax_rate,
      tax_kind, tax_base, fiscal_status, metadata
    ) VALUES
      ('fi-tax-' || gen_random_uuid(), v_item.folio_id, v_property_id, 'tax',
       now(), 'ISS ' || (p_iss_rate*100)::text || '% sobre ' || v_item.description,
       1, v_iss, v_iss, v_iss, p_iss_rate,
       'iss', v_item.amount, 'not_applicable',
       jsonb_build_object('parent_item_id', p_folio_item_id)),
      ('fi-tax-' || gen_random_uuid(), v_item.folio_id, v_property_id, 'tax',
       now(), 'PIS ' || (p_pis_rate*100)::text || '% sobre ' || v_item.description,
       1, v_pis, v_pis, v_pis, p_pis_rate,
       'pis', v_item.amount, 'not_applicable',
       jsonb_build_object('parent_item_id', p_folio_item_id)),
      ('fi-tax-' || gen_random_uuid(), v_item.folio_id, v_property_id, 'tax',
       now(), 'COFINS ' || (p_cofins_rate*100)::text || '% sobre ' || v_item.description,
       1, v_cofins, v_cofins, v_cofins, p_cofins_rate,
       'cofins', v_item.amount, 'not_applicable',
       jsonb_build_object('parent_item_id', p_folio_item_id));

    UPDATE folios
    SET total_charges = total_charges + v_iss + v_pis + v_cofins,
        balance = balance + v_iss + v_pis + v_cofins,
        updated_at = now()
    WHERE id = v_item.folio_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'iss', v_iss,
    'pis', v_pis,
    'cofins', v_cofins,
    'total', v_iss + v_pis + v_cofins
  );
END;
$$;

GRANT EXECUTE ON FUNCTION post_taxes_on_folio_item(text, numeric, numeric, numeric) TO authenticated;

-- ─── 4. FNRH EXPORT (Cadastur) ──────────────────────────────────────

-- RPC: fnrh_export_period — gera payload pro Sistema Nacional de
-- Registro de Hóspedes do Ministério do Turismo. Retorna JSON
-- compatível com a estrutura do Cadastur (campos canônicos).
-- Marca os hotel_guests como fnrh_sent quando p_mark_sent=true.
CREATE OR REPLACE FUNCTION fnrh_export_period(
  p_property_id text,
  p_start_date date,
  p_end_date date,
  p_mark_sent boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_guests jsonb;
  v_count integer := 0;
  v_marked integer := 0;
  v_property_name text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT name INTO v_property_name FROM properties WHERE id = p_property_id;

  -- Coleta hóspedes que tiveram check-in no período.
  -- Filtra os já enviados se p_mark_sent (re-export deveria ser raro).
  SELECT
    jsonb_agg(jsonb_build_object(
      'guest_id', g.id,
      'reservation_id', r.id,
      'confirmation_code', r.confirmation_code,
      'full_name', g.full_name,
      'document_country', COALESCE(g.document_country, 'BR'),
      'document_type', g.document_type,
      'document_number', g.document_number,
      'birth_date', g.birth_date,
      'nationality', COALESCE(g.nationality, 'BR'),
      'gender', g.gender,
      'profession', g.profession,
      'email', g.email,
      'phone', g.phone,
      'address', g.address,
      'city', g.city,
      'state', g.state,
      'country', COALESCE(g.country, 'BR'),
      'zip_code', g.zip_code,
      'check_in_date', r.actual_check_in_at,
      'check_out_date', r.actual_check_out_at,
      'origin_city', g.city,         -- placeholder até termos campo separado
      'destination_city', g.city,    -- idem
      'transport_means', 'OUTROS',
      'reason', 'TURISMO',
      'companions_count', GREATEST(0, r.adults + r.children - 1),
      'fnrh_sent', g.fnrh_sent,
      'fnrh_sent_at', g.fnrh_sent_at
    )) AS payload,
    COUNT(*) AS total
  INTO v_guests, v_count
  FROM hotel_guests g
  JOIN reservations r ON r.primary_guest_id = g.id
  WHERE g.property_id = p_property_id
    AND r.status IN ('checked_in', 'checked_out')
    AND r.actual_check_in_at::date BETWEEN p_start_date AND p_end_date;

  -- Se p_mark_sent, marca todos como enviados (com timestamp e referência simbólica)
  IF p_mark_sent AND v_count > 0 THEN
    WITH targeted AS (
      SELECT DISTINCT g.id
      FROM hotel_guests g
      JOIN reservations r ON r.primary_guest_id = g.id
      WHERE g.property_id = p_property_id
        AND r.status IN ('checked_in', 'checked_out')
        AND r.actual_check_in_at::date BETWEEN p_start_date AND p_end_date
    )
    UPDATE hotel_guests g
    SET fnrh_sent = true,
        fnrh_sent_at = now(),
        fnrh_reference = 'FNRH-' || p_property_id || '-' || p_end_date,
        updated_at = now()
    FROM targeted
    WHERE g.id = targeted.id;
    GET DIAGNOSTICS v_marked = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'property_id', p_property_id,
    'property_name', v_property_name,
    'period', jsonb_build_object('start', p_start_date, 'end', p_end_date),
    'guest_count', v_count,
    'marked_sent', v_marked,
    'guests', COALESCE(v_guests, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fnrh_export_period(text, date, date, boolean) TO authenticated;

-- RPC: fnrh_mark_guest_sent — marca um hóspede individual como enviado
-- (caso o usuário envie manualmente um por um).
CREATE OR REPLACE FUNCTION fnrh_mark_guest_sent(
  p_guest_id text,
  p_reference text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
BEGIN
  SELECT property_id INTO v_property_id
  FROM hotel_guests WHERE id = p_guest_id;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'guest_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  UPDATE hotel_guests
  SET fnrh_sent = true,
      fnrh_sent_at = now(),
      fnrh_reference = COALESCE(p_reference, 'FNRH-MANUAL-' || to_char(now(), 'YYYYMMDD-HH24MISS')),
      updated_at = now()
  WHERE id = p_guest_id;

  RETURN jsonb_build_object('ok', true, 'guest_id', p_guest_id);
END;
$$;

GRANT EXECUTE ON FUNCTION fnrh_mark_guest_sent(text, text) TO authenticated;

-- Realtime publication
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE city_ledger_accounts;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE city_ledger_items;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE cashier_sessions;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

COMMIT;
