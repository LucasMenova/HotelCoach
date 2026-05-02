-- Migration 058: Sprint 13 — Group blocks & Corporate accounts.
--
-- Adiciona o universo de "venda B2B" do hotel boutique:
--   1. group_blocks — bloqueio multi-noite multi-quarto tipo "Casamento
--      Silva 15 quartos · 3 noites"; tem master_folio que paga por todos
--   2. group_block_rooms — alocação room-type × qty dentro do bloco
--   3. corporate_accounts — empresa cliente com pagamento postpaid mensal
--   4. corporate_invoices — fatura mensal consolidada
--   5. contracts — contrato com tarifa confidencial e regras (NRF, comissão)
--   6. RPCs: create_group_block, allocate_group_room, mark_corporate_invoice_sent,
--      list_corporate_accounts_with_balance, list_group_blocks_with_stats,
--      apply_contract_rate (recalcula reserva com tarifa confidencial)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. group_blocks
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS group_blocks (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code text NOT NULL,                          -- ex: "GRP-CASAM-SILVA-2026"
  name text NOT NULL,                          -- "Casamento Silva — 15 quartos"
  description text,

  -- Datas do bloco
  block_start_date date NOT NULL,
  block_end_date date NOT NULL,
  cutoff_date date,                            -- até quando hóspedes podem pegar

  -- Tipo
  kind text NOT NULL CHECK (kind IN (
    'wedding',          -- casamento
    'corporate_event',  -- evento corporativo
    'tour_group',       -- grupo turístico
    'incentive',        -- viagem incentivo
    'leisure',          -- grupo de lazer
    'other'
  )),

  -- Pagamento — quem paga?
  billing_mode text NOT NULL DEFAULT 'master' CHECK (billing_mode IN (
    'master',     -- folio único do organizador (pagador master)
    'individual', -- cada hóspede paga sua diária
    'split'       -- master paga diária, hóspede paga extras
  )),

  -- Master folio — organizador / contratante
  master_guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  master_corporate_account_id text,            -- ref corporate_accounts (FK abaixo)
  master_folio_id text REFERENCES folios(id) ON DELETE SET NULL,

  -- Tarifa
  contract_rate numeric(14, 2),                -- override de tarifa (se contrato)
  rate_plan_id text REFERENCES rate_plans(id) ON DELETE SET NULL,

  -- Status
  status text NOT NULL DEFAULT 'tentative' CHECK (status IN (
    'tentative',  -- bloco pré-confirmado
    'confirmed',  -- assinado contrato/sinal
    'in_house',   -- grupo já chegou
    'departed',   -- grupo já saiu
    'cancelled'
  )),

  -- Quantidades
  total_rooms integer NOT NULL DEFAULT 0 CHECK (total_rooms >= 0),
  total_nights integer GENERATED ALWAYS AS (block_end_date - block_start_date) STORED,
  expected_guests integer NOT NULL DEFAULT 0 CHECK (expected_guests >= 0),

  -- Notes
  internal_notes text,

  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text REFERENCES profiles(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, code),
  CHECK (block_end_date >= block_start_date)
);

CREATE INDEX IF NOT EXISTS idx_group_blocks_property_status
  ON group_blocks (property_id, status, block_start_date);
CREATE INDEX IF NOT EXISTS idx_group_blocks_dates
  ON group_blocks USING gist (property_id, daterange(block_start_date, block_end_date, '[]'))
  WHERE status NOT IN ('cancelled');

ALTER TABLE group_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS group_blocks_read ON group_blocks;
CREATE POLICY group_blocks_read ON group_blocks
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS group_blocks_write ON group_blocks;
CREATE POLICY group_blocks_write ON group_blocks
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = group_blocks.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = group_blocks.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS group_blocks_updated_at ON group_blocks;
CREATE TRIGGER group_blocks_updated_at
  BEFORE UPDATE ON group_blocks
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 2. group_block_rooms — alocação room-type × qty
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS group_block_rooms (
  id text PRIMARY KEY,
  group_block_id text NOT NULL REFERENCES group_blocks(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  rooms_count integer NOT NULL CHECK (rooms_count > 0),
  rooms_picked_up integer NOT NULL DEFAULT 0 CHECK (rooms_picked_up >= 0),
  -- pickup = quartos efetivamente reservados pelos hóspedes do grupo
  rate_amount numeric(14, 2),                  -- override de tarifa por noite
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rooms_picked_up <= rooms_count),
  UNIQUE (group_block_id, room_type_id)
);

CREATE INDEX IF NOT EXISTS idx_group_block_rooms_block ON group_block_rooms(group_block_id);

ALTER TABLE group_block_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS group_block_rooms_read ON group_block_rooms;
CREATE POLICY group_block_rooms_read ON group_block_rooms
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS group_block_rooms_write ON group_block_rooms;
CREATE POLICY group_block_rooms_write ON group_block_rooms
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  ) WITH CHECK (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ═══════════════════════════════════════════════════════════════════
-- 3. corporate_accounts
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS corporate_accounts (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code text NOT NULL,                          -- "EMP-IBM", "AGN-CVC"
  legal_name text NOT NULL,
  trade_name text,
  cnpj text,
  contact_name text,
  contact_email text,
  contact_phone text,

  -- Endereço fiscal
  address_line1 text,
  address_line2 text,
  city text,
  state text,
  zip_code text,
  country text DEFAULT 'BR',

  -- Pagamento
  payment_terms_days integer NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  -- "30 dias após emissão da NF"
  credit_limit numeric(14, 2),
  current_balance numeric(14, 2) NOT NULL DEFAULT 0,
  -- soma de todas as faturas em aberto

  -- Tarifa
  default_contract_id text,                    -- ref contracts (FK abaixo)

  notes text,
  active boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, code)
);

CREATE INDEX IF NOT EXISTS idx_corporate_accounts_property
  ON corporate_accounts(property_id) WHERE active = true;

ALTER TABLE corporate_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS corporate_accounts_read ON corporate_accounts;
CREATE POLICY corporate_accounts_read ON corporate_accounts
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS corporate_accounts_write ON corporate_accounts;
CREATE POLICY corporate_accounts_write ON corporate_accounts
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = corporate_accounts.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = corporate_accounts.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS corporate_accounts_updated_at ON corporate_accounts;
CREATE TRIGGER corporate_accounts_updated_at
  BEFORE UPDATE ON corporate_accounts
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- Adiciona FK de group_blocks → corporate_accounts agora que existe
ALTER TABLE group_blocks
  ADD CONSTRAINT fk_group_blocks_corporate
  FOREIGN KEY (master_corporate_account_id) REFERENCES corporate_accounts(id) ON DELETE SET NULL;

-- ═══════════════════════════════════════════════════════════════════
-- 4. corporate_invoices — fatura mensal consolidada
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS corporate_invoices (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  corporate_account_id text NOT NULL REFERENCES corporate_accounts(id) ON DELETE CASCADE,
  invoice_number text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  due_date date,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0,
  paid_amount numeric(14, 2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN (
    'open',         -- emitida, aguardando pagamento
    'partial',      -- pagamento parcial recebido
    'paid',         -- paga
    'overdue',      -- atrasada
    'cancelled'     -- cancelada
  )),
  reservation_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  -- Reservas que compõem essa fatura
  notes text,
  pdf_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, invoice_number),
  CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_corporate_invoices_account
  ON corporate_invoices(corporate_account_id, status);

ALTER TABLE corporate_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS corporate_invoices_read ON corporate_invoices;
CREATE POLICY corporate_invoices_read ON corporate_invoices
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS corporate_invoices_write ON corporate_invoices;
CREATE POLICY corporate_invoices_write ON corporate_invoices
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = corporate_invoices.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = corporate_invoices.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS corporate_invoices_updated_at ON corporate_invoices;
CREATE TRIGGER corporate_invoices_updated_at
  BEFORE UPDATE ON corporate_invoices
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 5. contracts — contrato com tarifa confidencial
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS contracts (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  corporate_account_id text REFERENCES corporate_accounts(id) ON DELETE CASCADE,
  -- Pode ser contrato sem corporate (parceiro freelance, agência avulsa)

  code text NOT NULL,
  name text NOT NULL,
  description text,

  -- Validade
  valid_from date NOT NULL,
  valid_to date NOT NULL,

  -- Tarifa confidencial
  rate_type text NOT NULL CHECK (rate_type IN (
    'flat',         -- preço fixo por noite
    'discount_pct', -- % de desconto sobre BAR
    'rack_minus'    -- valor fixo a menos do rack
  )),
  rate_value numeric(14, 2) NOT NULL CHECK (rate_value >= 0),

  -- Aplicabilidade
  applicable_room_type_ids text[],             -- NULL = todos os tipos
  applicable_rate_plan_ids text[],
  min_nights integer DEFAULT 1,

  -- Comissão (se for OTA/agência)
  commission_pct numeric(5, 2) DEFAULT 0 CHECK (commission_pct BETWEEN 0 AND 100),

  -- Cláusulas
  is_non_refundable boolean NOT NULL DEFAULT false,
  cancellation_policy_id text REFERENCES cancellation_policies(id) ON DELETE SET NULL,

  -- Volume mínimo
  minimum_room_nights_year integer,            -- ex: empresa garante 100 RN/ano

  active boolean NOT NULL DEFAULT true,
  pdf_url text,

  signed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, code),
  CHECK (valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS idx_contracts_property_active
  ON contracts(property_id) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_contracts_corporate
  ON contracts(corporate_account_id) WHERE active = true;

ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contracts_read ON contracts;
CREATE POLICY contracts_read ON contracts
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS contracts_write ON contracts;
CREATE POLICY contracts_write ON contracts
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = contracts.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = contracts.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS contracts_updated_at ON contracts;
CREATE TRIGGER contracts_updated_at
  BEFORE UPDATE ON contracts
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- FK corporate_accounts.default_contract_id → contracts(id)
ALTER TABLE corporate_accounts
  ADD CONSTRAINT fk_corporate_accounts_contract
  FOREIGN KEY (default_contract_id) REFERENCES contracts(id) ON DELETE SET NULL;

-- ═══════════════════════════════════════════════════════════════════
-- 6. Adiciona contract_id na reservation pra rastrear qual contrato foi
--    aplicado. Já tem confidential_rate / rate_owner do Sprint 9.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS contract_id text REFERENCES contracts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS group_block_id text REFERENCES group_blocks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS corporate_account_id text REFERENCES corporate_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_reservations_group_block
  ON reservations(group_block_id) WHERE group_block_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reservations_corporate
  ON reservations(corporate_account_id) WHERE corporate_account_id IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPC create_group_block — cria bloco + alocações de uma vez
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION create_group_block(
  p_property_id text,
  p_code text,
  p_name text,
  p_kind text,
  p_billing_mode text,
  p_block_start_date date,
  p_block_end_date date,
  p_master_corporate_account_id text DEFAULT NULL,
  p_master_guest_id text DEFAULT NULL,
  p_room_allocations jsonb DEFAULT '[]'::jsonb,
  -- ex: [{"room_type_id":"rt-deluxe","rooms_count":10,"rate_amount":600}]
  p_contract_rate numeric DEFAULT NULL,
  p_internal_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text;
  v_caller text := auth.uid()::text;
  v_alloc jsonb;
  v_total_rooms integer := 0;
  v_alloc_id text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = p_property_id
      AND pm.role IN ('owner', 'manager')
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  v_id := 'gb_' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO group_blocks (
    id, property_id, code, name, kind, billing_mode,
    block_start_date, block_end_date,
    master_corporate_account_id, master_guest_id,
    contract_rate, internal_notes,
    total_rooms, status, created_by
  ) VALUES (
    v_id, p_property_id, p_code, p_name, p_kind, p_billing_mode,
    p_block_start_date, p_block_end_date,
    p_master_corporate_account_id, p_master_guest_id,
    p_contract_rate, p_internal_notes,
    0, 'tentative', v_caller
  );

  -- Alocações
  FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_room_allocations)
  LOOP
    v_alloc_id := 'gbr_' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO group_block_rooms (
      id, group_block_id, property_id,
      room_type_id, rooms_count, rate_amount
    ) VALUES (
      v_alloc_id, v_id, p_property_id,
      v_alloc->>'room_type_id',
      (v_alloc->>'rooms_count')::integer,
      CASE WHEN v_alloc ? 'rate_amount' THEN (v_alloc->>'rate_amount')::numeric ELSE NULL END
    );
    v_total_rooms := v_total_rooms + (v_alloc->>'rooms_count')::integer;
  END LOOP;

  UPDATE group_blocks SET total_rooms = v_total_rooms WHERE id = v_id;

  -- Audit
  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'group_block.created',
    p_property_id, v_caller,
    'group_block', v_id,
    jsonb_build_object('code', p_code, 'name', p_name, 'total_rooms', v_total_rooms)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'group_block_id', v_id,
    'total_rooms', v_total_rooms
  );
END;
$$;

GRANT EXECUTE ON FUNCTION create_group_block(text, text, text, text, text, date, date, text, text, jsonb, numeric, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 8. RPC confirm_group_block / cancel_group_block
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION confirm_group_block(p_group_block_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_block group_blocks%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_block FROM group_blocks WHERE id = p_group_block_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'group_block_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = v_block.property_id
      AND pm.role IN ('owner', 'manager')
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_block.status NOT IN ('tentative') THEN
    RAISE EXCEPTION 'group_block_invalid_status';
  END IF;

  UPDATE group_blocks
     SET status = 'confirmed', confirmed_at = now(), updated_at = now()
   WHERE id = p_group_block_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'group_block.confirmed',
    v_block.property_id, v_caller,
    'group_block', p_group_block_id,
    jsonb_build_object('code', v_block.code)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION confirm_group_block(text) TO authenticated;

CREATE OR REPLACE FUNCTION cancel_group_block(p_group_block_id text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_block group_blocks%ROWTYPE;
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_block FROM group_blocks WHERE id = p_group_block_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'group_block_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = v_block.property_id
      AND pm.role IN ('owner', 'manager')
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_block.status IN ('cancelled', 'departed') THEN
    RAISE EXCEPTION 'group_block_invalid_status';
  END IF;

  UPDATE group_blocks
     SET status = 'cancelled',
         cancelled_at = now(),
         cancelled_reason = p_reason,
         updated_at = now()
   WHERE id = p_group_block_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'group_block.cancelled',
    v_block.property_id, v_caller,
    'group_block', p_group_block_id,
    jsonb_build_object('code', v_block.code, 'reason', p_reason)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION cancel_group_block(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 9. RPC list_group_blocks_with_stats — bloco + pickup + revenue
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION list_group_blocks_with_stats(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', gb.id,
      'code', gb.code,
      'name', gb.name,
      'kind', gb.kind,
      'status', gb.status,
      'block_start_date', gb.block_start_date,
      'block_end_date', gb.block_end_date,
      'total_rooms', gb.total_rooms,
      'total_nights', gb.total_nights,
      'expected_guests', gb.expected_guests,
      'reservations_count', COALESCE((
        SELECT COUNT(*) FROM reservations r WHERE r.group_block_id = gb.id
          AND r.status NOT IN ('cancelled')
      ), 0),
      'rooms_picked_up', COALESCE((
        SELECT SUM(gbr.rooms_picked_up) FROM group_block_rooms gbr WHERE gbr.group_block_id = gb.id
      ), 0),
      'pickup_pct', CASE WHEN gb.total_rooms > 0
        THEN round(COALESCE((
          SELECT SUM(gbr.rooms_picked_up) FROM group_block_rooms gbr WHERE gbr.group_block_id = gb.id
        ), 0)::numeric * 100 / gb.total_rooms, 1)
        ELSE 0 END,
      'total_revenue', COALESCE((
        SELECT SUM(r.total_amount) FROM reservations r WHERE r.group_block_id = gb.id
          AND r.status NOT IN ('cancelled')
      ), 0)
    ) ORDER BY gb.block_start_date DESC)
    FROM group_blocks gb
    WHERE gb.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION list_group_blocks_with_stats(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 10. RPC list_corporate_accounts_with_balance
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION list_corporate_accounts_with_balance(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', ca.id,
      'code', ca.code,
      'legal_name', ca.legal_name,
      'trade_name', ca.trade_name,
      'cnpj', ca.cnpj,
      'contact_name', ca.contact_name,
      'contact_email', ca.contact_email,
      'payment_terms_days', ca.payment_terms_days,
      'credit_limit', ca.credit_limit,
      'current_balance', ca.current_balance,
      'active', ca.active,
      'open_invoices_count', COALESCE((
        SELECT COUNT(*) FROM corporate_invoices ci
        WHERE ci.corporate_account_id = ca.id AND ci.status IN ('open', 'partial', 'overdue')
      ), 0),
      'open_invoices_amount', COALESCE((
        SELECT SUM(ci.total_amount - ci.paid_amount) FROM corporate_invoices ci
        WHERE ci.corporate_account_id = ca.id AND ci.status IN ('open', 'partial', 'overdue')
      ), 0),
      'overdue_count', COALESCE((
        SELECT COUNT(*) FROM corporate_invoices ci
        WHERE ci.corporate_account_id = ca.id AND ci.status = 'overdue'
      ), 0),
      'reservations_ytd', COALESCE((
        SELECT COUNT(*) FROM reservations r
        WHERE r.corporate_account_id = ca.id
          AND r.check_in_date >= date_trunc('year', CURRENT_DATE)::date
      ), 0),
      'revenue_ytd', COALESCE((
        SELECT SUM(r.total_amount) FROM reservations r
        WHERE r.corporate_account_id = ca.id
          AND r.check_in_date >= date_trunc('year', CURRENT_DATE)::date
          AND r.status NOT IN ('cancelled')
      ), 0)
    ) ORDER BY ca.legal_name)
    FROM corporate_accounts ca
    WHERE ca.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION list_corporate_accounts_with_balance(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 11. RPC generate_corporate_invoice — consolida reservas em fatura
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION generate_corporate_invoice(
  p_corporate_account_id text,
  p_period_start date,
  p_period_end date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account corporate_accounts%ROWTYPE;
  v_caller text := auth.uid()::text;
  v_invoice_id text;
  v_invoice_number text;
  v_total numeric(14, 2) := 0;
  v_count integer;
  v_reservation_ids text[];
BEGIN
  SELECT * INTO v_account FROM corporate_accounts WHERE id = p_corporate_account_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'corporate_account_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = v_account.property_id
      AND pm.role IN ('owner', 'manager')
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  -- Junta reservas do período
  SELECT ARRAY_AGG(r.id), COALESCE(SUM(r.total_amount), 0), COUNT(*)
    INTO v_reservation_ids, v_total, v_count
    FROM reservations r
   WHERE r.corporate_account_id = p_corporate_account_id
     AND r.check_in_date >= p_period_start
     AND r.check_in_date <= p_period_end
     AND r.status IN ('checked_out', 'in_house', 'checked_in', 'confirmed');

  IF v_count = 0 OR v_total = 0 THEN
    RAISE EXCEPTION 'no_reservations_in_period';
  END IF;

  -- Numeração simples: <code>-<YYYYMM>-<seq>
  v_invoice_number := v_account.code || '-' || to_char(p_period_end, 'YYYYMM') || '-' ||
    lpad((1 + COALESCE((SELECT COUNT(*) FROM corporate_invoices WHERE corporate_account_id = p_corporate_account_id), 0))::text, 3, '0');

  v_invoice_id := 'cinv_' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO corporate_invoices (
    id, property_id, corporate_account_id, invoice_number,
    period_start, period_end,
    issued_at, due_date, total_amount,
    reservation_ids, status
  ) VALUES (
    v_invoice_id, v_account.property_id, p_corporate_account_id, v_invoice_number,
    p_period_start, p_period_end,
    now(), CURRENT_DATE + v_account.payment_terms_days, v_total,
    v_reservation_ids, 'open'
  );

  -- Atualiza balance da conta
  UPDATE corporate_accounts
     SET current_balance = current_balance + v_total, updated_at = now()
   WHERE id = p_corporate_account_id;

  -- Audit
  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'corporate_invoice.generated',
    v_account.property_id, v_caller,
    'corporate_invoice', v_invoice_id,
    jsonb_build_object(
      'invoice_number', v_invoice_number,
      'total_amount', v_total,
      'reservations_count', v_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_number,
    'total_amount', v_total,
    'reservations_count', v_count,
    'due_date', CURRENT_DATE + v_account.payment_terms_days
  );
END;
$$;

GRANT EXECUTE ON FUNCTION generate_corporate_invoice(text, date, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 12. RPC mark_corporate_invoice_paid
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION mark_corporate_invoice_paid(
  p_invoice_id text,
  p_amount numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice corporate_invoices%ROWTYPE;
  v_caller text := auth.uid()::text;
  v_pay_amount numeric(14, 2);
  v_new_paid numeric(14, 2);
  v_new_status text;
BEGIN
  SELECT * INTO v_invoice FROM corporate_invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid()
      AND pm.property_id = v_invoice.property_id
      AND pm.role IN ('owner', 'manager')
  ) THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF v_invoice.status IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'invoice_already_settled';
  END IF;

  v_pay_amount := COALESCE(p_amount, v_invoice.total_amount - v_invoice.paid_amount);
  v_new_paid := v_invoice.paid_amount + v_pay_amount;

  IF v_new_paid >= v_invoice.total_amount THEN
    v_new_status := 'paid';
    v_new_paid := v_invoice.total_amount;
  ELSE
    v_new_status := 'partial';
  END IF;

  UPDATE corporate_invoices
     SET paid_amount = v_new_paid,
         status = v_new_status,
         updated_at = now()
   WHERE id = p_invoice_id;

  -- Atualiza balance da conta
  UPDATE corporate_accounts
     SET current_balance = GREATEST(current_balance - v_pay_amount, 0),
         updated_at = now()
   WHERE id = v_invoice.corporate_account_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'corporate_invoice.paid',
    v_invoice.property_id, v_caller,
    'corporate_invoice', p_invoice_id,
    jsonb_build_object(
      'amount', v_pay_amount,
      'new_paid', v_new_paid,
      'new_status', v_new_status
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'paid_amount', v_pay_amount,
    'total_paid', v_new_paid,
    'status', v_new_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION mark_corporate_invoice_paid(text, numeric) TO authenticated;

COMMIT;
