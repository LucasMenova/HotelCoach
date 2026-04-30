-- Migration 057: Sprint 12 — Pricing avançado.
--
-- Adiciona:
--   1. cancellation_policies — política configurável por rate_plan
--      (free_until_hours, no_show_fee_pct, modificação permitida)
--   2. package_deals — pacotes multi-noite com desconto auto-aplicado
--   3. promo_codes + promo_code_uses — códigos promocionais com
--      validação (datas, limite uso, aplicabilidade por rate_plan)
--   4. Colunas em reservations: source_category, source_subcategory,
--      commission_pct, commission_amount, promo_code_id, package_deal_id,
--      cancellation_policy_snapshot (jsonb pra histórico imutável)
--   5. Colunas em rate_plans: cancellation_policy_id, breakfast_price,
--      max_advance_purchase_days
--   6. RPCs:
--      · apply_promo_code(reservation_id, code) — valida + aplica
--      · validate_los_for_rate_plan(plan_id, nights) — checa min/max
--      · calculate_cancellation_fee(reservation_id, cancel_at) — preview
--      · auto_apply_package_discount(reservation_id) — pacote auto
--      · analytics_source_breakdown(prop, from, to) — relatório canal
--      · analytics_meal_plan_breakdown(prop, from, to) — café incluso×extra

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Cancellation policies
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS cancellation_policies (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,

  -- Janela grátis. Cancela ATÉ X horas ANTES do check-in sem multa.
  free_until_hours integer NOT NULL DEFAULT 48 CHECK (free_until_hours >= 0),

  -- Multa por cancelamento dentro da janela (% do total).
  late_cancel_fee_pct numeric(5, 2) NOT NULL DEFAULT 100.00
    CHECK (late_cancel_fee_pct BETWEEN 0 AND 100),

  -- Multa por no-show (% do total).
  no_show_fee_pct numeric(5, 2) NOT NULL DEFAULT 100.00
    CHECK (no_show_fee_pct BETWEEN 0 AND 100),

  -- Multa por check-out antecipado (% do valor restante).
  early_checkout_fee_pct numeric(5, 2) NOT NULL DEFAULT 0.00
    CHECK (early_checkout_fee_pct BETWEEN 0 AND 100),

  -- Permite modificar datas? (estende ou encurta sem cancelar)
  allow_modification boolean NOT NULL DEFAULT true,
  modification_until_hours integer NOT NULL DEFAULT 24
    CHECK (modification_until_hours >= 0),

  active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, code)
);

CREATE INDEX IF NOT EXISTS idx_cancellation_policies_property
  ON cancellation_policies(property_id) WHERE active = true;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cancellation_policies_default
  ON cancellation_policies(property_id) WHERE is_default = true;

ALTER TABLE cancellation_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cancellation_policies_read ON cancellation_policies;
CREATE POLICY cancellation_policies_read ON cancellation_policies
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS cancellation_policies_write ON cancellation_policies;
CREATE POLICY cancellation_policies_write ON cancellation_policies
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = cancellation_policies.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = cancellation_policies.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS cancellation_policies_updated_at ON cancellation_policies;
CREATE TRIGGER cancellation_policies_updated_at
  BEFORE UPDATE ON cancellation_policies
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 2. Package deals (estadia multi-noite com desconto)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS package_deals (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,

  -- Critério de aplicação
  min_nights integer NOT NULL CHECK (min_nights >= 2),
  max_nights integer CHECK (max_nights IS NULL OR max_nights >= min_nights),

  -- Desconto
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed', 'free_nights')),
  discount_value numeric(10, 2) NOT NULL CHECK (discount_value >= 0),
  -- Para 'free_nights': discount_value = nº de noites grátis (ex: "fique 5, pague 4")

  -- Inclusões adicionais
  includes_breakfast boolean NOT NULL DEFAULT false,
  includes_parking boolean NOT NULL DEFAULT false,
  includes_late_checkout boolean NOT NULL DEFAULT false,

  -- Validade
  valid_from date,
  valid_to date,
  -- Aplicável a quais planos? (NULL = todos)
  applicable_rate_plan_ids text[],

  -- Aplicação
  auto_apply boolean NOT NULL DEFAULT true,
  -- Se true: aplica automaticamente quando reserva atende critérios.
  -- Se false: só com código manual.

  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, code),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS idx_package_deals_property_active
  ON package_deals(property_id) WHERE active = true;

ALTER TABLE package_deals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS package_deals_read ON package_deals;
CREATE POLICY package_deals_read ON package_deals
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS package_deals_write ON package_deals;
CREATE POLICY package_deals_write ON package_deals
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = package_deals.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = package_deals.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS package_deals_updated_at ON package_deals;
CREATE TRIGGER package_deals_updated_at
  BEFORE UPDATE ON package_deals
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 3. Promo codes
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS promo_codes (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code text NOT NULL,                      -- código que hóspede digita
  name text NOT NULL,                       -- "Friends & Family", "Janeiro 20%"
  description text,

  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value numeric(10, 2) NOT NULL CHECK (discount_value > 0),

  valid_from date,
  valid_to date,

  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  current_uses integer NOT NULL DEFAULT 0,

  min_total_amount numeric(14, 2) DEFAULT 0,    -- valor mínimo da reserva
  min_nights integer DEFAULT 1,                  -- noites mínimas

  applicable_rate_plan_ids text[],               -- NULL = todos
  applicable_channels text[],                    -- NULL = todos
  -- ex: ARRAY['direct'] pra só aplicar em reserva direta

  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, code),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS idx_promo_codes_lookup
  ON promo_codes(property_id, code) WHERE active = true;

ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS promo_codes_read ON promo_codes;
CREATE POLICY promo_codes_read ON promo_codes
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS promo_codes_write ON promo_codes;
CREATE POLICY promo_codes_write ON promo_codes
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = promo_codes.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = promo_codes.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS promo_codes_updated_at ON promo_codes;
CREATE TRIGGER promo_codes_updated_at
  BEFORE UPDATE ON promo_codes
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

CREATE TABLE IF NOT EXISTS promo_code_uses (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  promo_code_id text NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  reservation_id text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  applied_amount numeric(14, 2) NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  applied_by text REFERENCES profiles(id) ON DELETE SET NULL,
  UNIQUE (reservation_id, promo_code_id)
);

CREATE INDEX IF NOT EXISTS idx_promo_uses_code ON promo_code_uses(promo_code_id);

ALTER TABLE promo_code_uses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS promo_code_uses_read ON promo_code_uses;
CREATE POLICY promo_code_uses_read ON promo_code_uses
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS promo_code_uses_write ON promo_code_uses;
CREATE POLICY promo_code_uses_write ON promo_code_uses
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  ) WITH CHECK (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ═══════════════════════════════════════════════════════════════════
-- 4. Colunas adicionais em rate_plans
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE rate_plans
  ADD COLUMN IF NOT EXISTS cancellation_policy_id text REFERENCES cancellation_policies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS breakfast_price numeric(10, 2),
  -- Preço do café da manhã quando meal_plan='ep' mas hóspede comprar
  ADD COLUMN IF NOT EXISTS max_advance_purchase_days integer
    CHECK (max_advance_purchase_days IS NULL OR max_advance_purchase_days >= 0),
  -- Antecedência máxima (rate só vendável até X dias antes)
  ADD COLUMN IF NOT EXISTS closed_to_arrival boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS closed_to_departure boolean NOT NULL DEFAULT false;

-- ═══════════════════════════════════════════════════════════════════
-- 5. Colunas em reservations
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS source_category text CHECK (source_category IN (
    'direct',          -- site/telefone/whatsapp do hotel
    'ota',             -- Booking, Expedia, Decolar, Airbnb…
    'corporate',       -- empresa via contrato
    'walk_in',         -- passou e pediu na hora
    'agency',          -- agência de viagens
    'event',           -- pacote de evento/casamento
    'group',           -- grupo turístico
    'loyalty'          -- programa de fidelidade
  )),
  ADD COLUMN IF NOT EXISTS source_subcategory text,
  -- Detalhamento livre: "booking_com", "Empresa X CNPJ Y", "Casamento Silva"
  ADD COLUMN IF NOT EXISTS commission_pct numeric(5, 2) DEFAULT 0
    CHECK (commission_pct >= 0 AND commission_pct <= 100),
  ADD COLUMN IF NOT EXISTS commission_amount numeric(14, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promo_code_id text REFERENCES promo_codes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS package_deal_id text REFERENCES package_deals(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancellation_policy_snapshot jsonb;
  -- Snapshot da política no momento da reserva. Imutável mesmo se
  -- política for alterada/desativada depois — garante histórico.

CREATE INDEX IF NOT EXISTS idx_reservations_source
  ON reservations(property_id, source_category, check_in_date)
  WHERE source_category IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RPC apply_promo_code
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION apply_promo_code(
  p_reservation_id text,
  p_code text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation reservations%ROWTYPE;
  v_promo promo_codes%ROWTYPE;
  v_discount numeric(14, 2);
  v_new_total numeric(14, 2);
  v_use_id text;
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_reservation FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reservation_not_found';
  END IF;

  -- Sem permissão se não pertence ao property
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_reservation.property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Status válido pra alterar valor
  IF v_reservation.status IN ('cancelled', 'checked_out', 'no_show') THEN
    RAISE EXCEPTION 'reservation_status_invalid';
  END IF;

  -- Já tem promo aplicada?
  IF v_reservation.promo_code_id IS NOT NULL THEN
    RAISE EXCEPTION 'promo_already_applied';
  END IF;

  -- Busca promo
  SELECT * INTO v_promo
    FROM promo_codes
   WHERE property_id = v_reservation.property_id
     AND upper(code) = upper(p_code)
     AND active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'promo_code_not_found';
  END IF;

  -- Validações
  IF v_promo.valid_from IS NOT NULL AND v_reservation.check_in_date < v_promo.valid_from THEN
    RAISE EXCEPTION 'promo_not_yet_valid';
  END IF;
  IF v_promo.valid_to IS NOT NULL AND v_reservation.check_in_date > v_promo.valid_to THEN
    RAISE EXCEPTION 'promo_expired';
  END IF;
  IF v_promo.max_uses IS NOT NULL AND v_promo.current_uses >= v_promo.max_uses THEN
    RAISE EXCEPTION 'promo_usage_limit_reached';
  END IF;
  IF v_promo.min_total_amount IS NOT NULL AND v_reservation.total_amount < v_promo.min_total_amount THEN
    RAISE EXCEPTION 'promo_min_amount_not_met';
  END IF;
  IF v_promo.min_nights IS NOT NULL AND v_reservation.nights < v_promo.min_nights THEN
    RAISE EXCEPTION 'promo_min_nights_not_met';
  END IF;
  IF v_promo.applicable_channels IS NOT NULL
     AND NOT (v_reservation.channel = ANY(v_promo.applicable_channels)) THEN
    RAISE EXCEPTION 'promo_channel_not_allowed';
  END IF;

  -- Calcula desconto
  IF v_promo.discount_type = 'percent' THEN
    v_discount := round(v_reservation.total_amount * v_promo.discount_value / 100, 2);
  ELSE -- fixed
    v_discount := LEAST(v_promo.discount_value, v_reservation.total_amount);
  END IF;

  v_new_total := GREATEST(v_reservation.total_amount - v_discount, 0);

  -- Aplica
  UPDATE reservations
     SET promo_code_id = v_promo.id,
         discount_amount = COALESCE(discount_amount, 0) + v_discount,
         total_amount = v_new_total,
         updated_at = now()
   WHERE id = p_reservation_id;

  -- Conta uso
  UPDATE promo_codes SET current_uses = current_uses + 1, updated_at = now()
   WHERE id = v_promo.id;

  -- Registra
  v_use_id := 'promouse_' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO promo_code_uses (id, property_id, promo_code_id, reservation_id, applied_amount, applied_by)
  VALUES (v_use_id, v_reservation.property_id, v_promo.id, p_reservation_id, v_discount, v_caller);

  -- Audit
  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'reservation.promo_applied',
    v_reservation.property_id,
    v_caller,
    'reservation', p_reservation_id,
    jsonb_build_object('code', v_promo.code, 'discount', v_discount, 'new_total', v_new_total)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'discount_amount', v_discount,
    'new_total', v_new_total,
    'promo_name', v_promo.name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION apply_promo_code(text, text) TO authenticated, anon;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPC remove_promo_code (rollback)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION remove_promo_code(
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation reservations%ROWTYPE;
  v_use promo_code_uses%ROWTYPE;
  v_new_total numeric(14, 2);
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_reservation FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_not_found'; END IF;

  IF v_reservation.promo_code_id IS NULL THEN
    RAISE EXCEPTION 'no_promo_to_remove';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_reservation.property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT * INTO v_use
    FROM promo_code_uses
   WHERE reservation_id = p_reservation_id
     AND promo_code_id = v_reservation.promo_code_id
   ORDER BY applied_at DESC LIMIT 1;

  IF NOT FOUND THEN
    -- Sem registro de uso → só limpa promo_code_id
    UPDATE reservations SET promo_code_id = NULL, updated_at = now()
     WHERE id = p_reservation_id;
    RETURN jsonb_build_object('ok', true, 'restored_amount', 0);
  END IF;

  v_new_total := v_reservation.total_amount + v_use.applied_amount;

  UPDATE reservations
     SET promo_code_id = NULL,
         discount_amount = GREATEST(COALESCE(discount_amount, 0) - v_use.applied_amount, 0),
         total_amount = v_new_total,
         updated_at = now()
   WHERE id = p_reservation_id;

  UPDATE promo_codes SET current_uses = GREATEST(current_uses - 1, 0), updated_at = now()
   WHERE id = v_use.promo_code_id;

  DELETE FROM promo_code_uses WHERE id = v_use.id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'reservation.promo_removed',
    v_reservation.property_id,
    v_caller,
    'reservation', p_reservation_id,
    jsonb_build_object('restored_amount', v_use.applied_amount, 'new_total', v_new_total)
  );

  RETURN jsonb_build_object('ok', true, 'restored_amount', v_use.applied_amount, 'new_total', v_new_total);
END;
$$;

GRANT EXECUTE ON FUNCTION remove_promo_code(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 8. RPC validate_los_for_rate_plan
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION validate_los_for_rate_plan(
  p_rate_plan_id text,
  p_nights integer,
  p_check_in_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan rate_plans%ROWTYPE;
  v_days_until integer;
BEGIN
  SELECT * INTO v_plan FROM rate_plans WHERE id = p_rate_plan_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate_plan_not_found');
  END IF;
  IF NOT v_plan.active THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate_plan_inactive');
  END IF;

  IF p_nights < v_plan.min_los THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'min_los_not_met',
                              'required', v_plan.min_los, 'provided', p_nights);
  END IF;
  IF v_plan.max_los IS NOT NULL AND p_nights > v_plan.max_los THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'max_los_exceeded',
                              'maximum', v_plan.max_los, 'provided', p_nights);
  END IF;

  IF p_check_in_date IS NOT NULL THEN
    v_days_until := p_check_in_date - CURRENT_DATE;
    IF v_days_until < v_plan.advance_purchase_days THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'advance_purchase_required',
                                'required_days', v_plan.advance_purchase_days,
                                'days_until', v_days_until);
    END IF;
    IF v_plan.max_advance_purchase_days IS NOT NULL
       AND v_days_until > v_plan.max_advance_purchase_days THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'too_far_in_advance',
                                'maximum_days', v_plan.max_advance_purchase_days,
                                'days_until', v_days_until);
    END IF;
    IF v_plan.valid_from IS NOT NULL AND p_check_in_date < v_plan.valid_from THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'plan_not_yet_valid');
    END IF;
    IF v_plan.valid_to IS NOT NULL AND p_check_in_date > v_plan.valid_to THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'plan_expired');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION validate_los_for_rate_plan(text, integer, date) TO authenticated, anon;

-- ═══════════════════════════════════════════════════════════════════
-- 9. RPC calculate_cancellation_fee
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION calculate_cancellation_fee(
  p_reservation_id text,
  p_cancel_at timestamptz DEFAULT now()
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation reservations%ROWTYPE;
  v_policy cancellation_policies%ROWTYPE;
  v_snapshot jsonb;
  v_check_in_ts timestamptz;
  v_hours_before numeric;
  v_fee numeric(14, 2);
  v_fee_pct numeric(5, 2);
  v_fee_kind text;
BEGIN
  SELECT * INTO v_reservation FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_reservation.property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Pega snapshot ou política atual
  IF v_reservation.cancellation_policy_snapshot IS NOT NULL THEN
    v_snapshot := v_reservation.cancellation_policy_snapshot;
    v_fee_pct := COALESCE((v_snapshot->>'late_cancel_fee_pct')::numeric, 100);
  ELSE
    -- Tenta achar política via rate_plan
    SELECT cp.* INTO v_policy
      FROM rate_plans rp
      JOIN cancellation_policies cp ON cp.id = rp.cancellation_policy_id
     WHERE rp.property_id = v_reservation.property_id
       AND rp.active = true
     LIMIT 1;
    IF NOT FOUND THEN
      -- Fallback: política default do property
      SELECT * INTO v_policy
        FROM cancellation_policies
       WHERE property_id = v_reservation.property_id
         AND is_default = true
         AND active = true
       LIMIT 1;
    END IF;
    IF NOT FOUND THEN
      -- Sem política → cobra 100%
      RETURN jsonb_build_object(
        'ok', true,
        'fee_amount', v_reservation.total_amount,
        'fee_pct', 100,
        'fee_kind', 'no_policy_default',
        'hours_before_checkin', NULL,
        'free_window_hours', NULL
      );
    END IF;
    v_snapshot := jsonb_build_object(
      'free_until_hours', v_policy.free_until_hours,
      'late_cancel_fee_pct', v_policy.late_cancel_fee_pct,
      'no_show_fee_pct', v_policy.no_show_fee_pct
    );
    v_fee_pct := v_policy.late_cancel_fee_pct;
  END IF;

  -- Constrói datetime de check-in usando arrival_time_estimate ou padrão 15:00
  v_check_in_ts := (v_reservation.check_in_date
                    + COALESCE(v_reservation.arrival_time_estimate, '15:00'::time))
                   AT TIME ZONE 'America/Sao_Paulo';

  v_hours_before := EXTRACT(EPOCH FROM (v_check_in_ts - p_cancel_at)) / 3600;

  -- Se cancelando depois do check-in → no-show
  IF v_hours_before < 0 THEN
    v_fee_pct := COALESCE((v_snapshot->>'no_show_fee_pct')::numeric, 100);
    v_fee_kind := 'no_show';
  -- Dentro da janela grátis
  ELSIF v_hours_before >= COALESCE((v_snapshot->>'free_until_hours')::numeric, 48) THEN
    v_fee_pct := 0;
    v_fee_kind := 'free';
  ELSE
    v_fee_pct := COALESCE((v_snapshot->>'late_cancel_fee_pct')::numeric, 100);
    v_fee_kind := 'late_cancel';
  END IF;

  v_fee := round(v_reservation.total_amount * v_fee_pct / 100, 2);

  RETURN jsonb_build_object(
    'ok', true,
    'fee_amount', v_fee,
    'fee_pct', v_fee_pct,
    'fee_kind', v_fee_kind,
    'total_amount', v_reservation.total_amount,
    'hours_before_checkin', round(v_hours_before, 1),
    'free_window_hours', COALESCE((v_snapshot->>'free_until_hours')::integer, 48)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION calculate_cancellation_fee(text, timestamptz) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 10. RPC auto_apply_package_discount
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION auto_apply_package_discount(
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation reservations%ROWTYPE;
  v_package package_deals%ROWTYPE;
  v_discount numeric(14, 2);
  v_new_total numeric(14, 2);
  v_caller text := auth.uid()::text;
BEGIN
  SELECT * INTO v_reservation FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_reservation.property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF v_reservation.package_deal_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'package_already_applied');
  END IF;

  -- Procura primeiro pacote elegível
  SELECT pd.* INTO v_package
    FROM package_deals pd
   WHERE pd.property_id = v_reservation.property_id
     AND pd.active = true
     AND pd.auto_apply = true
     AND v_reservation.nights >= pd.min_nights
     AND (pd.max_nights IS NULL OR v_reservation.nights <= pd.max_nights)
     AND (pd.valid_from IS NULL OR v_reservation.check_in_date >= pd.valid_from)
     AND (pd.valid_to IS NULL OR v_reservation.check_in_date <= pd.valid_to)
   ORDER BY
     -- Prioriza o que dá mais desconto
     CASE WHEN pd.discount_type = 'percent' THEN
       v_reservation.total_amount * pd.discount_value / 100
     ELSE pd.discount_value END DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_eligible_package');
  END IF;

  IF v_package.discount_type = 'percent' THEN
    v_discount := round(v_reservation.total_amount * v_package.discount_value / 100, 2);
  ELSIF v_package.discount_type = 'fixed' THEN
    v_discount := LEAST(v_package.discount_value, v_reservation.total_amount);
  ELSE -- free_nights: desconta N noites do total
    v_discount := round(v_reservation.total_amount * v_package.discount_value / v_reservation.nights, 2);
  END IF;

  v_new_total := GREATEST(v_reservation.total_amount - v_discount, 0);

  UPDATE reservations
     SET package_deal_id = v_package.id,
         discount_amount = COALESCE(discount_amount, 0) + v_discount,
         total_amount = v_new_total,
         updated_at = now()
   WHERE id = p_reservation_id;

  INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'reservation.package_applied',
    v_reservation.property_id,
    v_caller,
    'reservation', p_reservation_id,
    jsonb_build_object('package_code', v_package.code, 'discount', v_discount)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'package_name', v_package.name,
    'discount_amount', v_discount,
    'new_total', v_new_total
  );
END;
$$;

GRANT EXECUTE ON FUNCTION auto_apply_package_discount(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 11. RPC analytics_source_breakdown
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION analytics_source_breakdown(
  p_property_id text,
  p_date_from date,
  p_date_to date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
  v_total_count integer;
  v_total_revenue numeric(14, 2);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT COUNT(*), COALESCE(SUM(total_amount), 0)
    INTO v_total_count, v_total_revenue
    FROM reservations
   WHERE property_id = p_property_id
     AND check_in_date >= p_date_from
     AND check_in_date <= p_date_to
     AND status NOT IN ('cancelled');

  SELECT jsonb_build_object(
    'ok', true,
    'period', jsonb_build_object('from', p_date_from, 'to', p_date_to),
    'total_count', v_total_count,
    'total_revenue', v_total_revenue,
    'by_category', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'category', COALESCE(source_category, 'unknown'),
        'count', cnt,
        'revenue', revenue,
        'commission', commission,
        'net_revenue', revenue - commission,
        'pct_of_total', CASE WHEN v_total_revenue > 0
                              THEN round(revenue / v_total_revenue * 100, 1)
                              ELSE 0 END
      ) ORDER BY revenue DESC)
      FROM (
        SELECT source_category,
               COUNT(*) AS cnt,
               COALESCE(SUM(total_amount), 0) AS revenue,
               COALESCE(SUM(commission_amount), 0) AS commission
          FROM reservations
         WHERE property_id = p_property_id
           AND check_in_date >= p_date_from
           AND check_in_date <= p_date_to
           AND status NOT IN ('cancelled')
         GROUP BY source_category
      ) t
    ), '[]'::jsonb),
    'by_channel', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'channel', channel,
        'count', cnt,
        'revenue', revenue
      ) ORDER BY revenue DESC)
      FROM (
        SELECT channel,
               COUNT(*) AS cnt,
               COALESCE(SUM(total_amount), 0) AS revenue
          FROM reservations
         WHERE property_id = p_property_id
           AND check_in_date >= p_date_from
           AND check_in_date <= p_date_to
           AND status NOT IN ('cancelled')
         GROUP BY channel
      ) t
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_source_breakdown(text, date, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 12. RPC analytics_meal_plan_breakdown
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION analytics_meal_plan_breakdown(
  p_property_id text,
  p_date_from date,
  p_date_to date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'period', jsonb_build_object('from', p_date_from, 'to', p_date_to),
    'by_meal_plan', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'meal_plan', meal_plan,
        'count', cnt,
        'revenue', revenue
      ) ORDER BY revenue DESC)
      FROM (
        SELECT COALESCE(rp.meal_plan, 'unknown') AS meal_plan,
               COUNT(DISTINCT r.id) AS cnt,
               COALESCE(SUM(r.total_amount), 0) AS revenue
          FROM reservations r
          LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
          LEFT JOIN rate_plans rp ON rp.id = ri.rate_plan_id
         WHERE r.property_id = p_property_id
           AND r.check_in_date >= p_date_from
           AND r.check_in_date <= p_date_to
           AND r.status NOT IN ('cancelled')
         GROUP BY rp.meal_plan
      ) t
    ), '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_meal_plan_breakdown(text, date, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 13. RPC list_promo_codes_with_stats (admin view)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION list_promo_codes_with_stats(
  p_property_id text
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', pc.id,
      'code', pc.code,
      'name', pc.name,
      'discount_type', pc.discount_type,
      'discount_value', pc.discount_value,
      'valid_from', pc.valid_from,
      'valid_to', pc.valid_to,
      'max_uses', pc.max_uses,
      'current_uses', pc.current_uses,
      'active', pc.active,
      'total_revenue_impact', COALESCE((
        SELECT SUM(applied_amount) FROM promo_code_uses WHERE promo_code_id = pc.id
      ), 0)
    ) ORDER BY pc.created_at DESC)
    FROM promo_codes pc
   WHERE pc.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION list_promo_codes_with_stats(text) TO authenticated;

COMMIT;
