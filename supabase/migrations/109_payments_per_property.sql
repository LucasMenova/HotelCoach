-- Migration 109: pagamentos por hotel (Asaas · Mercado Pago · Pagar.me).
--
-- Evolui a tabela `payments` (046) para o fluxo completo de cobrança:
--   • provedor do hotel (property_integrations kind='payments', 106) ou
--     modo simulado (sem credenciais → simulated = true, provider='simulated');
--   • Pix (copia e cola + QR base64), link de checkout (cartão), boleto;
--   • pré-autorização / caução (authorize_only → authorized → captura ou
--     cancelamento);
--   • reembolso parcial/total, taxa e líquido do provedor, conciliação;
--   • referência de origem (folio, reserva, upsell, check-out, caução);
--   • trilha de eventos (payment_events) com deduplicação de webhooks.
--
-- Escrita:
--   • Estado vindo do provedor (criação, webhook, captura, cancelamento,
--     reembolso) entra SOMENTE pelo servidor: payment_charge_open /
--     payment_apply (service_role).
--   • Ações do gerente no navegador: payment_simulate_paid,
--     payment_reconcile (SECURITY DEFINER + user_role_for).
--   • As policies antigas de INSERT/UPDATE direto em `payments` são
--     removidas: nenhum cliente escreve na tabela sem passar por RPC.
--
-- Folio: ao confirmar (paid), o pagamento vira folio_items kind='payment'
-- (valor negativo, reference = payments.id) e os totais do folio são
-- ajustados por delta — a mesma convenção de void_folio_item (052).
-- Reembolso vira kind='refund' (valor positivo). Idempotente.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- 1. payments — novas colunas e constraints
-- ═════════════════════════════════════════════════════════════════════
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS reference_type      text,
  ADD COLUMN IF NOT EXISTS reference_id        text,
  ADD COLUMN IF NOT EXISTS simulated           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mode                text,
  ADD COLUMN IF NOT EXISTS pix_qr_base64       text,
  ADD COLUMN IF NOT EXISTS boleto_url          text,
  ADD COLUMN IF NOT EXISTS boleto_line         text,
  ADD COLUMN IF NOT EXISTS authorize_only      boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS authorized_at       timestamptz,
  ADD COLUMN IF NOT EXISTS captured_at         timestamptz,
  ADD COLUMN IF NOT EXISTS captured_amount     numeric(12,2),
  ADD COLUMN IF NOT EXISTS cancelled_at        timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason       text,
  ADD COLUMN IF NOT EXISTS refund_reason       text,
  ADD COLUMN IF NOT EXISTS installments        integer,
  ADD COLUMN IF NOT EXISTS fee_amount          numeric(12,2),
  ADD COLUMN IF NOT EXISTS net_amount          numeric(12,2),
  ADD COLUMN IF NOT EXISTS customer_document   text,
  ADD COLUMN IF NOT EXISTS customer_phone      text,
  ADD COLUMN IF NOT EXISTS provider_data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS folio_item_id       text,
  ADD COLUMN IF NOT EXISTS refund_posted_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reconciled_at       timestamptz,
  ADD COLUMN IF NOT EXISTS reconciled_by       text,
  ADD COLUMN IF NOT EXISTS reconciliation_note text;

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check CHECK (
  provider IS NULL OR provider IN ('asaas', 'mercado_pago', 'mercadopago', 'pagarme', 'stripe', 'manual', 'simulated')
);

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (
  status IN ('pending', 'authorized', 'paid', 'partially_refunded', 'refunded', 'failed', 'expired', 'cancelled')
);

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_reference_type_check;
ALTER TABLE payments ADD CONSTRAINT payments_reference_type_check CHECK (
  reference_type IS NULL OR reference_type IN ('folio', 'booking', 'upsell', 'checkout', 'deposit', 'manual')
);

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_mode_check;
ALTER TABLE payments ADD CONSTRAINT payments_mode_check CHECK (mode IS NULL OR mode IN ('sandbox', 'live'));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_amount_positive;
ALTER TABLE payments ADD CONSTRAINT payments_amount_positive CHECK (amount > 0) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_payments_reference   ON payments(property_id, reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_payments_created     ON payments(property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_reservation ON payments(reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_unreconciled ON payments(property_id)
  WHERE status IN ('paid', 'partially_refunded') AND reconciled_at IS NULL;

-- Escrita direta sai: tudo passa por RPC (SECURITY DEFINER) ou service role.
DROP POLICY IF EXISTS payments_insert ON payments;
DROP POLICY IF EXISTS payments_update ON payments;
REVOKE INSERT, UPDATE, DELETE ON payments FROM anon, authenticated;
GRANT SELECT ON payments TO authenticated;
GRANT ALL ON payments TO service_role;

COMMENT ON TABLE payments IS
  '{"domain":"finance","label":"Pagamentos","icon":"CreditCard","description":"Cobranças Pix, cartão, boleto e cauções por hotel (Asaas, Mercado Pago, Pagar.me ou modo demonstração), com reembolso e conciliação."}';

-- ═════════════════════════════════════════════════════════════════════
-- 2. payment_events — trilha de cada cobrança
-- ═════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS payment_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id   text NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  event_type   text NOT NULL,
  source       text NOT NULL DEFAULT 'system'
               CHECK (source IN ('system', 'manager', 'webhook', 'provider', 'simulation')),
  status_from  text,
  status_to    text,
  amount       numeric(12,2),
  dedupe_key   text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id     text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_events_payment  ON payment_events(payment_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payment_events_property ON payment_events(property_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_events_dedupe
  ON payment_events(payment_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON payment_events FROM anon, authenticated;
GRANT SELECT ON payment_events TO authenticated;
GRANT ALL ON payment_events TO service_role;

DROP POLICY IF EXISTS payment_events_select ON payment_events;
CREATE POLICY payment_events_select ON payment_events FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE payment_events IS
  '{"domain":"finance","label":"Eventos de pagamento","icon":"History","description":"Linha do tempo de cada cobrança: criação, webhooks do provedor, captura, reembolso, lançamento no folio e conciliação."}';

-- ═════════════════════════════════════════════════════════════════════
-- 3. Helpers internos (sem GRANT para clientes)
-- ═════════════════════════════════════════════════════════════════════

-- Registra evento; dedupe_key repetida → ignora (webhook reenviado).
CREATE OR REPLACE FUNCTION _payment_log(
  p_payment_id  text,
  p_property_id text,
  p_event_type  text,
  p_source      text DEFAULT 'system',
  p_status_from text DEFAULT NULL,
  p_status_to   text DEFAULT NULL,
  p_amount      numeric DEFAULT NULL,
  p_payload     jsonb DEFAULT '{}'::jsonb,
  p_actor_id    text DEFAULT NULL,
  p_dedupe_key  text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO payment_events (payment_id, property_id, event_type, source, status_from, status_to,
                              amount, payload, actor_id, dedupe_key)
  VALUES (p_payment_id, p_property_id, p_event_type,
          CASE WHEN p_source IN ('system', 'manager', 'webhook', 'provider', 'simulation') THEN p_source ELSE 'system' END,
          p_status_from, p_status_to, p_amount, coalesce(p_payload, '{}'::jsonb), p_actor_id, p_dedupe_key)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$$;

-- Mapeia o método da cobrança para folio_items.payment_method.
CREATE OR REPLACE FUNCTION _payment_folio_method(p_method text, p_provider_data jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT CASE coalesce(nullif(p_provider_data ->> 'paid_method', ''), p_method)
    WHEN 'pix'    THEN 'pix'
    WHEN 'card'   THEN 'card_credit'
    WHEN 'debit'  THEN 'card_debit'
    WHEN 'boleto' THEN 'bank_transfer'
    WHEN 'cash'   THEN 'cash'
    ELSE 'other'
  END
$$;

-- Recalcula reservations.payment_status a partir dos folios da reserva.
CREATE OR REPLACE FUNCTION _payment_sync_reservation(p_reservation_id text, p_after_refund boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total    numeric;
  v_charges  numeric;
  v_payments numeric;
  v_status   text;
BEGIN
  IF p_reservation_id IS NULL THEN RETURN; END IF;
  SELECT r.total_amount INTO v_total FROM reservations r WHERE r.id = p_reservation_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT coalesce(sum(f.total_charges), 0), coalesce(sum(f.total_payments), 0)
    INTO v_charges, v_payments
    FROM folios f
   WHERE f.reservation_id = p_reservation_id AND f.status <> 'voided';

  v_status := CASE
    WHEN v_payments <= 0 THEN CASE WHEN p_after_refund THEN 'refunded' ELSE 'unpaid' END
    WHEN v_payments >= greatest(coalesce(v_total, 0), v_charges) THEN 'paid'
    ELSE 'partial'
  END;

  UPDATE reservations SET payment_status = v_status, updated_at = now()
   WHERE id = p_reservation_id AND payment_status IS DISTINCT FROM v_status;
END;
$$;

-- Lança o pagamento confirmado no folio (uma vez). Retorna o folio_item.
CREATE OR REPLACE FUNCTION _payment_post_folio(p_payment_id text, p_actor_id text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay    payments%ROWTYPE;
  v_folio  folios%ROWTYPE;
  v_folio_id text;
  v_amount numeric;
  v_item_id text;
  v_desc   text;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_pay.folio_item_id IS NOT NULL THEN
    RETURN v_pay.folio_item_id;
  END IF;

  v_folio_id := v_pay.folio_id;
  IF v_folio_id IS NULL AND v_pay.reservation_id IS NOT NULL THEN
    SELECT f.id INTO v_folio_id
      FROM folios f
     WHERE f.reservation_id = v_pay.reservation_id AND f.status = 'open'
     ORDER BY (f.primary_guest_id IS NULL), f.opened_at
     LIMIT 1;
  END IF;
  IF v_folio_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_folio FROM folios WHERE id = v_folio_id FOR UPDATE;
  IF NOT FOUND OR v_folio.property_id <> v_pay.property_id OR v_folio.status NOT IN ('open', 'closed') THEN
    PERFORM _payment_log(v_pay.id, v_pay.property_id, 'folio_skipped', 'system', NULL, NULL, NULL,
                         jsonb_build_object('folio_id', v_folio_id, 'folio_status', v_folio.status));
    RETURN NULL;
  END IF;

  v_amount := coalesce(v_pay.captured_amount, v_pay.amount);
  v_item_id := 'fi-pay-' || replace(gen_random_uuid()::text, '-', '');
  v_desc := CASE coalesce(nullif(v_pay.provider_data ->> 'paid_method', ''), v_pay.method)
              WHEN 'pix' THEN 'Pagamento Pix'
              WHEN 'card' THEN 'Pagamento cartão'
              WHEN 'boleto' THEN 'Pagamento boleto'
              ELSE 'Pagamento online'
            END
            || CASE WHEN v_pay.reference_type = 'deposit' THEN ' · caução capturada' ELSE '' END
            || CASE WHEN v_pay.card_last4 IS NOT NULL THEN ' · ' || coalesce(initcap(v_pay.card_brand), 'cartão') || ' **** ' || v_pay.card_last4 ELSE '' END
            || CASE WHEN v_pay.simulated THEN ' · demonstração' ELSE '' END;

  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                           quantity, unit_price, amount, payment_method, reference, posted_by, metadata)
  VALUES (v_item_id, v_folio_id, v_pay.property_id, 'payment', coalesce(v_pay.paid_at, now()), v_desc,
          1, -v_amount, -v_amount, _payment_folio_method(v_pay.method, v_pay.provider_data), v_pay.id,
          p_actor_id,
          jsonb_build_object('payment_id', v_pay.id, 'provider', v_pay.provider,
                             'external_id', v_pay.external_id, 'simulated', v_pay.simulated));

  UPDATE folios
     SET total_payments = total_payments + v_amount,
         balance = total_charges - (total_payments + v_amount),
         updated_at = now()
   WHERE id = v_folio_id;

  UPDATE payments SET folio_item_id = v_item_id, folio_id = v_folio_id,
                      reservation_id = coalesce(reservation_id, v_folio.reservation_id), updated_at = now()
   WHERE id = v_pay.id;

  PERFORM _payment_log(v_pay.id, v_pay.property_id, 'folio_posted', 'system', NULL, NULL, v_amount,
                       jsonb_build_object('folio_id', v_folio_id, 'folio_item_id', v_item_id));

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('folio.payment_posted', 'finance-intel', v_pay.property_id, p_actor_id, 'folio_item', v_item_id,
          jsonb_build_object('folioId', v_folio_id, 'paymentId', v_pay.id, 'amount', v_amount,
                             'method', v_pay.method, 'provider', v_pay.provider, 'simulated', v_pay.simulated));

  PERFORM _payment_sync_reservation(v_folio.reservation_id);
  RETURN v_item_id;
END;
$$;

-- Lança o estorno (delta) no folio, se o pagamento já estava lançado.
CREATE OR REPLACE FUNCTION _payment_post_refund(p_payment_id text, p_actor_id text DEFAULT NULL)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay   payments%ROWTYPE;
  v_delta numeric;
  v_item_id text;
  v_res_id text;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_pay.folio_item_id IS NULL OR v_pay.folio_id IS NULL THEN
    RETURN 0;
  END IF;
  v_delta := coalesce(v_pay.refund_amount, 0) - coalesce(v_pay.refund_posted_amount, 0);
  IF v_delta <= 0 THEN
    RETURN 0;
  END IF;

  v_item_id := 'fi-rfd-' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                           quantity, unit_price, amount, payment_method, reference, posted_by, metadata)
  VALUES (v_item_id, v_pay.folio_id, v_pay.property_id, 'refund', coalesce(v_pay.refunded_at, now()),
          'Estorno ' || CASE v_pay.method WHEN 'pix' THEN 'Pix' WHEN 'card' THEN 'cartão' WHEN 'boleto' THEN 'boleto' ELSE 'online' END
            || coalesce(' · ' || nullif(v_pay.refund_reason, ''), ''),
          1, v_delta, v_delta, _payment_folio_method(v_pay.method, v_pay.provider_data), v_pay.id, p_actor_id,
          jsonb_build_object('payment_id', v_pay.id, 'provider', v_pay.provider, 'refund', true));

  UPDATE folios
     SET total_payments = total_payments - v_delta,
         balance = total_charges - (total_payments - v_delta),
         updated_at = now()
   WHERE id = v_pay.folio_id
  RETURNING reservation_id INTO v_res_id;

  UPDATE payments SET refund_posted_amount = refund_posted_amount + v_delta, updated_at = now()
   WHERE id = v_pay.id;

  PERFORM _payment_log(v_pay.id, v_pay.property_id, 'folio_refund_posted', 'system', NULL, NULL, v_delta,
                       jsonb_build_object('folio_id', v_pay.folio_id, 'folio_item_id', v_item_id));

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('folio.payment_posted', 'finance-intel', v_pay.property_id, p_actor_id, 'folio_item', v_item_id,
          jsonb_build_object('folioId', v_pay.folio_id, 'paymentId', v_pay.id, 'amount', -v_delta, 'refund', true));

  PERFORM _payment_sync_reservation(v_res_id, true);
  RETURN v_delta;
END;
$$;

REVOKE ALL ON FUNCTION _payment_log(text, text, text, text, text, text, numeric, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _payment_folio_method(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _payment_sync_reservation(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _payment_post_folio(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _payment_post_refund(text, text) FROM PUBLIC, anon, authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- 4. RPCs do servidor (service_role) — estado vindo do provedor
-- ═════════════════════════════════════════════════════════════════════

-- Abre a cobrança (status pending) antes de chamar o provedor.
-- p_data: amount, method, description, reference_type, reference_id,
--         folio_id, reservation_id, authorize_only, expires_at, simulated,
--         provider, mode, created_by, customer {name,email,document,phone}
CREATE OR REPLACE FUNCTION payment_charge_open(p_property_id text, p_data jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_amount   numeric := round(coalesce((p_data ->> 'amount')::numeric, 0), 2);
  v_method   text := coalesce(nullif(p_data ->> 'method', ''), 'auto');
  v_ref_type text := nullif(p_data ->> 'reference_type', '');
  v_ref_id   text := nullif(p_data ->> 'reference_id', '');
  v_folio_id text := nullif(p_data ->> 'folio_id', '');
  v_res_id   text := nullif(p_data ->> 'reservation_id', '');
  v_cust     jsonb := coalesce(p_data -> 'customer', '{}'::jsonb);
  v_creator  text := nullif(p_data ->> 'created_by', '');
  v_id       text;
  v_simulated boolean := coalesce((p_data ->> 'simulated')::boolean, false);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'property_not_found');
  END IF;
  IF v_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;
  IF v_method NOT IN ('pix', 'card', 'boleto', 'auto') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_method');
  END IF;
  IF v_ref_type IS NOT NULL AND v_ref_type NOT IN ('folio', 'booking', 'upsell', 'checkout', 'deposit', 'manual') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reference');
  END IF;

  -- Folio: explícito ou pela referência; precisa ser deste hotel.
  IF v_folio_id IS NULL AND v_ref_type = 'folio' THEN
    v_folio_id := v_ref_id;
  END IF;
  IF v_folio_id IS NOT NULL THEN
    SELECT f.reservation_id INTO v_res_id
      FROM folios f WHERE f.id = v_folio_id AND f.property_id = p_property_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
    END IF;
  END IF;

  -- Reserva: explícita ou pela referência (booking/checkout/deposit), se existir neste hotel.
  IF v_res_id IS NULL AND v_ref_id IS NOT NULL AND v_ref_type IN ('booking', 'checkout', 'deposit') THEN
    SELECT r.id INTO v_res_id FROM reservations r WHERE r.id = v_ref_id AND r.property_id = p_property_id;
  ELSIF v_res_id IS NOT NULL AND v_folio_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = v_res_id AND r.property_id = p_property_id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
    END IF;
  END IF;

  IF v_creator IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = v_creator) THEN
    v_creator := NULL;
  END IF;

  INSERT INTO payments (
    property_id, folio_id, reservation_id, amount, currency, method, provider, mode, status,
    customer_name, customer_email, customer_document, customer_phone, description,
    reference_type, reference_id, authorize_only, expires_at, simulated, installments, created_by
  ) VALUES (
    p_property_id, v_folio_id, v_res_id, v_amount, 'BRL', v_method,
    nullif(p_data ->> 'provider', ''), nullif(p_data ->> 'mode', ''), 'pending',
    nullif(v_cust ->> 'name', ''), nullif(v_cust ->> 'email', ''),
    nullif(regexp_replace(coalesce(v_cust ->> 'document', ''), '[^0-9A-Za-z]', '', 'g'), ''),
    nullif(v_cust ->> 'phone', ''),
    left(nullif(p_data ->> 'description', ''), 500),
    v_ref_type, v_ref_id, coalesce((p_data ->> 'authorize_only')::boolean, false),
    nullif(p_data ->> 'expires_at', '')::timestamptz, v_simulated,
    nullif(p_data ->> 'installments', '')::integer, v_creator
  )
  RETURNING id INTO v_id;

  PERFORM _payment_log(v_id, p_property_id, 'created', CASE WHEN v_creator IS NULL THEN 'system' ELSE 'manager' END,
                       NULL, 'pending', v_amount,
                       jsonb_build_object('method', v_method, 'reference_type', v_ref_type, 'reference_id', v_ref_id,
                                          'authorize_only', coalesce((p_data ->> 'authorize_only')::boolean, false),
                                          'simulated', v_simulated, 'provider', p_data ->> 'provider'),
                       v_creator);

  RETURN jsonb_build_object('ok', true, 'payment_id', v_id, 'folio_id', v_folio_id, 'reservation_id', v_res_id,
                            'amount', v_amount);
END;
$$;

-- Aplica atualização vinda do provedor (ou da simulação) com máquina de
-- estados, efeitos no folio e trilha de eventos.
-- p_patch: status, provider, external_id, mode, pix_copy_paste, pix_qr_base64,
--          checkout_url, boleto_url, boleto_line, expires_at, card_brand,
--          card_last4, installments, fee_amount, net_amount, paid_at,
--          captured_amount, refund_amount (acumulado), refund_reason,
--          cancel_reason, error_message, provider_data (mesclado)
-- p_event: type, source, actor_id, dedupe_key, payload
CREATE OR REPLACE FUNCTION payment_apply(p_payment_id text, p_patch jsonb, p_event jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay      payments%ROWTYPE;
  v_new      payments%ROWTYPE;
  v_patch    jsonb := coalesce(p_patch, '{}'::jsonb);
  v_event    jsonb := coalesce(p_event, '{}'::jsonb);
  v_from     text;
  v_to       text;
  v_allowed  boolean;
  v_actor    text := nullif(v_event ->> 'actor_id', '');
  v_source   text := coalesce(nullif(v_event ->> 'source', ''), 'system');
  v_dedupe   text := nullif(v_event ->> 'dedupe_key', '');
  v_refund   numeric;
  v_base     numeric;
  v_item     text;
  v_refunded numeric := 0;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_not_found');
  END IF;

  IF v_dedupe IS NOT NULL AND EXISTS (
    SELECT 1 FROM payment_events WHERE payment_id = p_payment_id AND dedupe_key = v_dedupe
  ) THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'payment_id', p_payment_id, 'status', v_pay.status);
  END IF;

  IF v_actor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = v_actor) THEN
    v_actor := NULL;
  END IF;

  v_from := v_pay.status;
  v_to   := coalesce(nullif(v_patch ->> 'status', ''), v_from);
  v_base := coalesce((v_patch ->> 'captured_amount')::numeric, v_pay.captured_amount, v_pay.amount);

  -- Reembolso acumulado define parcial/total quando o status não veio.
  v_refund := (v_patch ->> 'refund_amount')::numeric;
  IF v_refund IS NOT NULL AND v_refund > coalesce(v_pay.refund_amount, 0) THEN
    v_refund := least(v_refund, v_base);
    IF v_patch ->> 'status' IS NULL OR v_to IN ('paid', 'partially_refunded', 'refunded') THEN
      v_to := CASE WHEN v_refund >= v_base THEN 'refunded' ELSE 'partially_refunded' END;
    END IF;
  ELSE
    v_refund := NULL;
  END IF;

  -- Status total "refunded" sem valor informado = estorno do total.
  IF v_to = 'refunded' AND v_refund IS NULL AND coalesce(v_pay.refund_amount, 0) < v_base THEN
    v_refund := v_base;
  END IF;

  v_allowed := v_to = v_from OR CASE v_from
    WHEN 'pending'            THEN v_to IN ('authorized', 'paid', 'failed', 'expired', 'cancelled')
    WHEN 'authorized'         THEN v_to IN ('paid', 'cancelled', 'failed', 'expired')
    WHEN 'paid'               THEN v_to IN ('partially_refunded', 'refunded')
    WHEN 'partially_refunded' THEN v_to IN ('refunded')
    -- dinheiro que chega depois de expirar/falhar/cancelar é registrado
    WHEN 'failed'             THEN v_to IN ('paid', 'authorized', 'pending')
    WHEN 'expired'            THEN v_to IN ('paid')
    WHEN 'cancelled'          THEN v_to IN ('paid')
    ELSE false
  END;

  IF NOT v_allowed THEN
    PERFORM _payment_log(p_payment_id, v_pay.property_id, 'status_ignored', v_source, v_from, v_to, NULL,
                         coalesce(v_event -> 'payload', '{}'::jsonb), v_actor, v_dedupe);
    v_to := v_from;
    v_refund := NULL;
  END IF;

  UPDATE payments SET
    status          = v_to,
    provider        = coalesce(nullif(v_patch ->> 'provider', ''), provider),
    external_id     = coalesce(nullif(v_patch ->> 'external_id', ''), external_id),
    mode            = coalesce(nullif(v_patch ->> 'mode', ''), mode),
    pix_copy_paste  = coalesce(nullif(v_patch ->> 'pix_copy_paste', ''), pix_copy_paste),
    pix_qr_code     = coalesce(nullif(v_patch ->> 'pix_copy_paste', ''), pix_qr_code),
    pix_qr_base64   = coalesce(nullif(v_patch ->> 'pix_qr_base64', ''), pix_qr_base64),
    checkout_url    = coalesce(nullif(v_patch ->> 'checkout_url', ''), checkout_url),
    boleto_url      = coalesce(nullif(v_patch ->> 'boleto_url', ''), boleto_url),
    boleto_line     = coalesce(nullif(v_patch ->> 'boleto_line', ''), boleto_line),
    expires_at      = coalesce(nullif(v_patch ->> 'expires_at', '')::timestamptz, expires_at),
    card_brand      = coalesce(nullif(v_patch ->> 'card_brand', ''), card_brand),
    card_last4      = coalesce(nullif(v_patch ->> 'card_last4', ''), card_last4),
    installments    = coalesce(nullif(v_patch ->> 'installments', '')::integer, installments),
    fee_amount      = coalesce(nullif(v_patch ->> 'fee_amount', '')::numeric, fee_amount),
    net_amount      = coalesce(nullif(v_patch ->> 'net_amount', '')::numeric, net_amount),
    error_message   = CASE WHEN v_to IN ('failed') THEN coalesce(nullif(v_patch ->> 'error_message', ''), error_message)
                           WHEN v_to IN ('paid', 'authorized') THEN NULL
                           ELSE coalesce(nullif(v_patch ->> 'error_message', ''), error_message) END,
    provider_data   = provider_data || coalesce(v_patch -> 'provider_data', '{}'::jsonb),
    authorized_at   = CASE WHEN v_to = 'authorized' AND v_from <> 'authorized' THEN now() ELSE authorized_at END,
    paid_at         = CASE WHEN v_to = 'paid' AND v_from <> 'paid'
                           THEN coalesce(nullif(v_patch ->> 'paid_at', '')::timestamptz, now()) ELSE paid_at END,
    captured_at     = CASE WHEN v_to = 'paid' AND v_from = 'authorized' THEN now() ELSE captured_at END,
    captured_amount = CASE WHEN v_to = 'paid' AND v_from = 'authorized'
                           THEN least(coalesce(nullif(v_patch ->> 'captured_amount', '')::numeric, amount), amount)
                           ELSE captured_amount END,
    cancelled_at    = CASE WHEN v_to = 'cancelled' AND v_from <> 'cancelled' THEN now() ELSE cancelled_at END,
    cancel_reason   = coalesce(nullif(v_patch ->> 'cancel_reason', ''), cancel_reason),
    refund_amount   = coalesce(v_refund, refund_amount),
    refunded_at     = CASE WHEN v_refund IS NOT NULL THEN now() ELSE refunded_at END,
    refund_reason   = coalesce(nullif(v_patch ->> 'refund_reason', ''), refund_reason),
    updated_at      = now()
  WHERE id = p_payment_id
  RETURNING * INTO v_new;

  IF v_to <> v_from OR v_dedupe IS NOT NULL OR v_event ? 'type' THEN
    PERFORM _payment_log(
      p_payment_id, v_pay.property_id,
      coalesce(nullif(v_event ->> 'type', ''), CASE WHEN v_to <> v_from THEN v_to ELSE 'updated' END),
      v_source,
      CASE WHEN v_to <> v_from THEN v_from END,
      CASE WHEN v_to <> v_from THEN v_to END,
      CASE WHEN v_refund IS NOT NULL THEN v_refund - coalesce(v_pay.refund_amount, 0)
           WHEN v_to = 'paid' THEN coalesce(v_new.captured_amount, v_new.amount)
           ELSE NULL END,
      coalesce(v_event -> 'payload', '{}'::jsonb), v_actor, v_dedupe
    );
  END IF;

  -- Efeitos no folio
  IF v_to = 'paid' AND v_from <> 'paid' THEN
    v_item := _payment_post_folio(p_payment_id, v_actor);
  END IF;
  IF v_refund IS NOT NULL THEN
    v_refunded := _payment_post_refund(p_payment_id, v_actor);
  END IF;

  IF v_to <> v_from THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('payment.' || v_to, 'finance-intel', v_pay.property_id, v_actor, 'payment', p_payment_id,
            jsonb_build_object('from', v_from, 'to', v_to, 'amount', v_new.amount, 'method', v_new.method,
                               'provider', v_new.provider, 'simulated', v_new.simulated, 'source', v_source));
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'payment_id', p_payment_id, 'status', v_to, 'previous_status', v_from,
    'changed', v_to <> v_from, 'ignored', NOT v_allowed,
    'folio_item_id', coalesce(v_item, v_new.folio_item_id), 'refund_posted', v_refunded
  );
END;
$$;

REVOKE ALL ON FUNCTION payment_charge_open(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION payment_apply(text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION payment_charge_open(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION payment_apply(text, jsonb, jsonb) TO service_role;

-- ═════════════════════════════════════════════════════════════════════
-- 5. RPCs do gerente (authenticated)
-- ═════════════════════════════════════════════════════════════════════

-- Contexto para abrir cobrança: valida acesso e devolve hóspede/saldo.
CREATE OR REPLACE FUNCTION payment_charge_context(
  p_property_id    text,
  p_folio_id       text DEFAULT NULL,
  p_reservation_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role         text := user_role_for(p_property_id);
  v_folio_id     text;
  v_folio_status text;
  v_balance      numeric;
  v_folio_guest  text;
  v_res_id       text := p_reservation_id;
  v_code         text;
  v_res_guest    text;
  v_res_total    numeric;
  v_guest        jsonb := '{}'::jsonb;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_folio_id IS NOT NULL THEN
    SELECT f.id, f.status, f.balance, f.primary_guest_id, f.reservation_id
      INTO v_folio_id, v_folio_status, v_balance, v_folio_guest, v_res_id
      FROM folios f WHERE f.id = p_folio_id AND f.property_id = p_property_id;
    IF v_folio_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
    END IF;
  END IF;

  IF v_res_id IS NOT NULL THEN
    SELECT r.id, r.confirmation_code, r.primary_guest_id, r.total_amount
      INTO v_res_id, v_code, v_res_guest, v_res_total
      FROM reservations r WHERE r.id = v_res_id AND r.property_id = p_property_id;
    IF v_res_id IS NULL AND p_reservation_id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
    END IF;
  END IF;

  SELECT jsonb_build_object('name', g.full_name, 'email', g.email, 'document', g.document_number, 'phone', g.phone)
    INTO v_guest
    FROM hotel_guests g WHERE g.id = coalesce(v_folio_guest, v_res_guest);

  RETURN jsonb_build_object(
    'ok', true,
    'role', v_role,
    'actor_id', pms_current_profile_id(),
    'property_id', p_property_id,
    'folio_id', v_folio_id,
    'folio_status', v_folio_status,
    'balance', coalesce(v_balance, 0),
    'reservation_id', v_res_id,
    'confirmation_code', v_code,
    'reservation_total', v_res_total,
    'guest', coalesce(v_guest, '{}'::jsonb)
  );
END;
$$;

-- Guarda das ações do gerente (as rotas de API chamam antes do provedor).
CREATE OR REPLACE FUNCTION payment_guard(p_payment_id text, p_action text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay  payments%ROWTYPE;
  v_role text;
  v_ok_state boolean;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_pay.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF p_action <> 'view' AND v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_ok_state := CASE p_action
    WHEN 'view'     THEN true
    WHEN 'refresh'  THEN true
    WHEN 'refund'   THEN v_pay.status IN ('paid', 'partially_refunded')
    WHEN 'capture'  THEN v_pay.status = 'authorized'
    WHEN 'cancel'   THEN v_pay.status IN ('pending', 'authorized')
    WHEN 'simulate' THEN v_pay.simulated AND v_pay.status IN ('pending', 'authorized')
    ELSE false
  END;
  IF NOT v_ok_state THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state', 'status', v_pay.status);
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'role', v_role, 'actor_id', pms_current_profile_id(),
    'payment_id', v_pay.id, 'property_id', v_pay.property_id, 'status', v_pay.status,
    'provider', v_pay.provider, 'external_id', v_pay.external_id, 'simulated', v_pay.simulated,
    'amount', v_pay.amount, 'captured_amount', v_pay.captured_amount,
    'refund_amount', coalesce(v_pay.refund_amount, 0), 'method', v_pay.method,
    'authorize_only', v_pay.authorize_only
  );
END;
$$;

-- Lista com filtros (status, método, provedor, período, busca).
CREATE OR REPLACE FUNCTION payment_list(
  p_property_id text,
  p_status      text DEFAULT NULL,
  p_method      text DEFAULT NULL,
  p_provider    text DEFAULT NULL,
  p_from        date DEFAULT NULL,
  p_to          date DEFAULT NULL,
  p_search      text DEFAULT NULL,
  p_limit       integer DEFAULT 300
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_q text := nullif(trim(coalesce(p_search, '')), '');
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(t)::jsonb ORDER BY t.created_at DESC)
    FROM (
      SELECT p.id, p.status, p.method, p.provider, p.mode, p.simulated, p.amount, p.currency,
             p.captured_amount, p.refund_amount, p.fee_amount, p.net_amount,
             p.reference_type, p.reference_id, p.folio_id, p.reservation_id, p.folio_item_id,
             p.authorize_only, p.description, p.external_id, p.card_brand, p.card_last4, p.installments,
             p.expires_at, p.paid_at, p.authorized_at, p.captured_at, p.cancelled_at, p.refunded_at,
             p.reconciled_at, p.error_message, p.created_at, p.updated_at,
             coalesce(p.customer_name, g.full_name) AS customer_name,
             coalesce(p.customer_email, g.email) AS customer_email,
             r.confirmation_code
        FROM payments p
        LEFT JOIN reservations r ON r.id = p.reservation_id
        LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
       WHERE p.property_id = p_property_id
         AND (p_status IS NULL OR p.status = p_status
              OR (p_status = 'refunded_any' AND p.status IN ('refunded', 'partially_refunded')))
         AND (p_method IS NULL OR p.method = p_method)
         AND (p_provider IS NULL OR coalesce(p.provider, 'manual') = p_provider)
         AND (p_from IS NULL OR (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date >= p_from)
         AND (p_to   IS NULL OR (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date <= p_to)
         AND (v_q IS NULL
              OR coalesce(p.customer_name, g.full_name, '') ILIKE '%' || v_q || '%'
              OR coalesce(r.confirmation_code, '') ILIKE '%' || v_q || '%'
              OR coalesce(p.description, '') ILIKE '%' || v_q || '%'
              OR p.id ILIKE '%' || v_q || '%'
              OR coalesce(p.external_id, '') ILIKE '%' || v_q || '%')
       ORDER BY p.created_at DESC
       LIMIT greatest(1, least(coalesce(p_limit, 300), 1000))
    ) t
  ), '[]'::jsonb);
END;
$$;

-- Detalhe: pagamento completo + eventos + folio/reserva.
CREATE OR REPLACE FUNCTION payment_detail(p_payment_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay payments%ROWTYPE;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id;
  IF NOT FOUND OR v_pay.property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'payment', (to_jsonb(v_pay) - 'provider_data') || jsonb_build_object(
      'provider_ref', jsonb_strip_nulls(jsonb_build_object(
        'preference_id', v_pay.provider_data ->> 'preference_id',
        'charge_id', v_pay.provider_data ->> 'charge_id',
        'order_id', v_pay.provider_data ->> 'order_id',
        'paid_method', v_pay.provider_data ->> 'paid_method',
        'intended_provider', v_pay.provider_data ->> 'intended_provider'))),
    'reservation', (
      SELECT jsonb_build_object('id', r.id, 'confirmation_code', r.confirmation_code, 'status', r.status,
                                'payment_status', r.payment_status, 'check_in_date', r.check_in_date,
                                'check_out_date', r.check_out_date, 'guest_name', g.full_name)
        FROM reservations r LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
       WHERE r.id = v_pay.reservation_id
    ),
    'folio', (
      SELECT jsonb_build_object('id', f.id, 'status', f.status, 'balance', f.balance,
                                'total_charges', f.total_charges, 'total_payments', f.total_payments)
        FROM folios f WHERE f.id = v_pay.folio_id
    ),
    'reconciled_by_name', (SELECT pr.name FROM profiles pr WHERE pr.id = v_pay.reconciled_by),
    'created_by_name', (SELECT pr.name FROM profiles pr WHERE pr.id = v_pay.created_by),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', e.id, 'event_type', e.event_type, 'source', e.source, 'status_from', e.status_from,
               'status_to', e.status_to, 'amount', e.amount, 'payload', e.payload, 'created_at', e.created_at,
               'actor_name', (SELECT pr.name FROM profiles pr WHERE pr.id = e.actor_id))
             ORDER BY e.created_at, e.id)
        FROM payment_events e WHERE e.payment_id = v_pay.id
    ), '[]'::jsonb)
  );
END;
$$;

-- KPIs do período (recebido, pendente, aprovação, cauções, conciliação).
CREATE OR REPLACE FUNCTION payment_kpis(p_property_id text, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := coalesce(p_from, (now() AT TIME ZONE 'America/Sao_Paulo')::date - 29);
  v_to   date := coalesce(p_to, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_res  jsonb;
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT p.*,
           (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS created_day,
           coalesce(p.captured_amount, p.amount) AS settled_amount,
           p.status IN ('authorized', 'paid', 'partially_refunded', 'refunded') AS approved
      FROM payments p
     WHERE p.property_id = p_property_id
       AND (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_from AND v_to
  ),
  paid AS (
    SELECT * FROM base WHERE status IN ('paid', 'partially_refunded', 'refunded')
  )
  SELECT jsonb_build_object(
    'from', v_from, 'to', v_to,
    'count', (SELECT count(*) FROM base),
    'received_amount', (SELECT coalesce(sum(settled_amount), 0) FROM paid),
    'received_count', (SELECT count(*) FROM paid),
    'refunded_amount', (SELECT coalesce(sum(refund_amount), 0) FROM paid),
    'net_received', (SELECT coalesce(sum(settled_amount - coalesce(refund_amount, 0)), 0) FROM paid),
    'fees_amount', (SELECT coalesce(sum(fee_amount), 0) FROM paid),
    'pending_amount', (SELECT coalesce(sum(amount), 0) FROM base WHERE status = 'pending'),
    'pending_count', (SELECT count(*) FROM base WHERE status = 'pending'),
    'authorized_amount', (SELECT coalesce(sum(amount), 0) FROM base WHERE status = 'authorized'),
    'authorized_count', (SELECT count(*) FROM base WHERE status = 'authorized'),
    'failed_count', (SELECT count(*) FROM base WHERE status IN ('failed', 'expired')),
    'approval_rate', (
      SELECT CASE WHEN count(*) FILTER (WHERE approved OR status IN ('failed', 'expired')) = 0 THEN NULL
                  ELSE round(100.0 * count(*) FILTER (WHERE approved)
                             / count(*) FILTER (WHERE approved OR status IN ('failed', 'expired')), 1) END
        FROM base),
    'avg_ticket', (SELECT coalesce(round(avg(settled_amount), 2), 0) FROM paid),
    'simulated_count', (SELECT count(*) FROM base WHERE simulated),
    'by_method', coalesce((
      SELECT jsonb_agg(jsonb_build_object('method', method, 'count', n, 'amount', amt) ORDER BY amt DESC)
        FROM (SELECT method, count(*) AS n, sum(settled_amount) AS amt FROM paid GROUP BY method) m), '[]'::jsonb),
    'by_provider', coalesce((
      SELECT jsonb_agg(jsonb_build_object('provider', provider, 'count', n, 'amount', amt) ORDER BY amt DESC)
        FROM (SELECT coalesce(provider, 'manual') AS provider, count(*) AS n, sum(settled_amount) AS amt
                FROM paid GROUP BY 1) m), '[]'::jsonb),
    'daily', coalesce((
      SELECT jsonb_agg(jsonb_build_object('day', d, 'amount', amt) ORDER BY d)
        FROM (SELECT (paid_at AT TIME ZONE 'America/Sao_Paulo')::date AS d, sum(settled_amount) AS amt
                FROM paid WHERE paid_at IS NOT NULL GROUP BY 1) x), '[]'::jsonb),
    'reconciliation', jsonb_build_object(
      'to_reconcile_count', (SELECT count(*) FROM paid WHERE reconciled_at IS NULL),
      'to_reconcile_amount', (SELECT coalesce(sum(settled_amount), 0) FROM paid WHERE reconciled_at IS NULL),
      'reconciled_count', (SELECT count(*) FROM paid WHERE reconciled_at IS NOT NULL),
      'reconciled_amount', (SELECT coalesce(sum(settled_amount), 0) FROM paid WHERE reconciled_at IS NOT NULL),
      'unposted_count', (SELECT count(*) FROM paid WHERE folio_item_id IS NULL),
      'gross', (SELECT coalesce(sum(settled_amount), 0) FROM paid),
      'fees', (SELECT coalesce(sum(fee_amount), 0) FROM paid),
      'net', (SELECT coalesce(sum(coalesce(net_amount, settled_amount - coalesce(fee_amount, 0))), 0) FROM paid)
    )
  ) INTO v_res;

  RETURN v_res;
END;
$$;

-- Folios abertos do hotel (para escolher onde cobrar).
CREATE OR REPLACE FUNCTION payment_open_folios(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'folio_id', f.id, 'reservation_id', f.reservation_id, 'balance', f.balance,
             'confirmation_code', r.confirmation_code, 'check_out_date', r.check_out_date,
             'guest_name', g.full_name, 'guest_email', g.email, 'guest_document', g.document_number,
             'guest_phone', g.phone, 'status', r.status)
           ORDER BY (f.balance <= 0), r.check_out_date NULLS LAST, g.full_name)
      FROM folios f
      JOIN reservations r ON r.id = f.reservation_id
      LEFT JOIN hotel_guests g ON g.id = coalesce(f.primary_guest_id, r.primary_guest_id)
     WHERE f.property_id = p_property_id AND f.status = 'open'
  ), '[]'::jsonb);
END;
$$;

-- Demonstração: gerente confirma uma cobrança simulada.
-- pending → paid (ou authorized, se for caução). Lança no folio.
CREATE OR REPLACE FUNCTION payment_simulate_paid(p_payment_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay  payments%ROWTYPE;
  v_role text;
  v_to   text;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_pay.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF NOT v_pay.simulated THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_simulated');
  END IF;
  IF v_pay.status NOT IN ('pending', 'authorized') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state', 'status', v_pay.status);
  END IF;

  v_to := CASE WHEN v_pay.authorize_only AND v_pay.status = 'pending' THEN 'authorized' ELSE 'paid' END;

  RETURN payment_apply(
    p_payment_id,
    jsonb_build_object(
      'status', v_to,
      'card_brand', CASE WHEN v_pay.method IN ('card', 'auto') THEN coalesce(v_pay.card_brand, 'visa') END,
      'card_last4', CASE WHEN v_pay.method IN ('card', 'auto') THEN coalesce(v_pay.card_last4, '0000') END,
      'net_amount', CASE WHEN v_to = 'paid' THEN coalesce(v_pay.captured_amount, v_pay.amount) END,
      'fee_amount', CASE WHEN v_to = 'paid' THEN 0 END,
      'provider_data', jsonb_build_object('paid_method', CASE WHEN v_pay.method = 'auto' THEN 'pix' ELSE v_pay.method END)
    ),
    jsonb_build_object('type', CASE WHEN v_to = 'authorized' THEN 'simulated_authorized' ELSE 'simulated_paid' END,
                       'source', 'simulation', 'actor_id', pms_current_profile_id())
  );
END;
$$;

-- Conciliação: gerente confere o pagamento contra o extrato do provedor.
CREATE OR REPLACE FUNCTION payment_reconcile(p_payment_id text, p_reconciled boolean DEFAULT true, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay   payments%ROWTYPE;
  v_role  text;
  v_actor text := pms_current_profile_id();
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_pay.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_reconciled AND v_pay.status NOT IN ('paid', 'partially_refunded', 'refunded') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state', 'status', v_pay.status);
  END IF;

  UPDATE payments SET
    reconciled_at = CASE WHEN p_reconciled THEN now() ELSE NULL END,
    reconciled_by = CASE WHEN p_reconciled THEN v_actor ELSE NULL END,
    reconciliation_note = CASE WHEN p_reconciled THEN coalesce(nullif(trim(p_note), ''), reconciliation_note) ELSE NULL END,
    updated_at = now()
  WHERE id = p_payment_id;

  PERFORM _payment_log(p_payment_id, v_pay.property_id,
                       CASE WHEN p_reconciled THEN 'reconciled' ELSE 'unreconciled' END,
                       'manager', NULL, NULL, coalesce(v_pay.captured_amount, v_pay.amount),
                       jsonb_build_object('note', nullif(trim(coalesce(p_note, '')), '')), v_actor);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES (CASE WHEN p_reconciled THEN 'payment.reconciled' ELSE 'payment.unreconciled' END, 'finance-intel',
          v_pay.property_id, v_actor, 'payment', p_payment_id,
          jsonb_build_object('amount', v_pay.amount, 'note', p_note));

  RETURN jsonb_build_object('ok', true, 'payment_id', p_payment_id, 'reconciled', p_reconciled);
END;
$$;

REVOKE ALL ON FUNCTION payment_charge_context(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_guard(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_list(text, text, text, text, date, date, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_detail(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_kpis(text, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_open_folios(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_simulate_paid(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION payment_reconcile(text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION payment_charge_context(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION payment_guard(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION payment_list(text, text, text, text, date, date, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION payment_detail(text) TO authenticated;
GRANT EXECUTE ON FUNCTION payment_kpis(text, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION payment_open_folios(text) TO authenticated;
GRANT EXECUTE ON FUNCTION payment_simulate_paid(text) TO authenticated;
GRANT EXECUTE ON FUNCTION payment_reconcile(text, boolean, text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- 6. Seed demo (hc-demo-01) — 12 cobranças variadas nos folios in-house
-- ═════════════════════════════════════════════════════════════════════
-- Histórico: o hotel usou Mercado Pago até trocar para Asaas (sandbox,
-- aguardando credenciais). As cobranças pendentes/caução são simuladas
-- para que o fluxo completo (marcar como pago, capturar, liberar) possa
-- ser testado sem credenciais.
INSERT INTO payments (
  id, property_id, folio_id, reservation_id, amount, currency, method, provider, mode, status,
  external_id, pix_copy_paste, pix_qr_code, checkout_url, boleto_url, boleto_line,
  card_brand, card_last4, installments, customer_name, customer_email, customer_document, description,
  reference_type, reference_id, simulated, authorize_only,
  expires_at, paid_at, authorized_at, captured_at, captured_amount, cancelled_at, cancel_reason,
  refunded_at, refund_amount, refund_reason, fee_amount, net_amount, error_message,
  folio_item_id, refund_posted_amount, reconciled_at, reconciliation_note, provider_data, created_at, updated_at
)
SELECT v.id, 'hc-demo-01', f.id, r.id, v.amount, 'BRL', v.method, v.provider, v.mode, v.status,
       v.external_id, v.pix, v.pix, v.checkout_url, v.boleto_url, v.boleto_line,
       v.card_brand, v.card_last4, v.installments, g.full_name, g.email, g.document_number, v.description,
       v.reference_type,
       CASE v.reference_type WHEN 'folio' THEN f.id WHEN 'upsell' THEN 'spa-booking-' || v.id ELSE r.id END,
       v.simulated, v.authorize_only,
       v.expires_at, v.paid_at, v.authorized_at, v.captured_at, v.captured_amount, v.cancelled_at, v.cancel_reason,
       v.refunded_at, v.refund_amount, v.refund_reason, v.fee_amount, v.net_amount, v.error_message,
       CASE WHEN fi.id IS NOT NULL THEN fi.id END, 0, v.reconciled_at, v.reconciliation_note,
       v.provider_data, v.created_at, v.created_at
FROM (VALUES
  -- 01 · sinal no cartão (Mercado Pago), já lançado no folio pelo seed 095
  ('pay-s109-01', 's95-f-01', 1000.00::numeric, 'card', 'mercado_pago', 'live', 'paid',
   '1325874412', NULL::text, 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=demo-s109-01', NULL::text, NULL::text,
   'visa', '4421', 1, 'Sinal da reserva DOM-S95001', 'booking',
   false, false, NULL::timestamptz,
   (CURRENT_DATE - 4)::timestamptz + interval '10 hours 12 minutes', NULL::timestamptz, NULL::timestamptz, NULL::numeric, NULL::timestamptz, NULL::text,
   NULL::timestamptz, NULL::numeric, NULL::text, 49.90::numeric, 950.10::numeric, NULL::text,
   's95-fi-01-pay1', (CURRENT_DATE - 3)::timestamptz + interval '9 hours', 'Conferido no extrato Mercado Pago',
   '{"paid_method":"card","preference_id":"demo-s109-01"}'::jsonb, (CURRENT_DATE - 4)::timestamptz + interval '10 hours'),
  -- 02 · Pix parcial (Asaas), já lançado no folio pelo seed 095
  ('pay-s109-02', 's95-f-08', 2000.00, 'pix', 'asaas', 'live', 'paid',
   'pay_demo_s109_02', '00020101021226820014br.gov.bcb.pix2560qrpix.asaas.com/demo-s109-02 (histórico)', NULL, NULL, NULL,
   NULL, NULL, NULL, 'Pagamento parcial DOM-S95008', 'folio',
   false, false, (CURRENT_DATE - 2)::timestamptz + interval '20 hours',
   (CURRENT_DATE - 2)::timestamptz + interval '15 hours 41 minutes', NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, 1.99, 1998.01, NULL,
   's95-fi-08-pay1', NULL, NULL,
   '{"paid_method":"pix"}'::jsonb, (CURRENT_DATE - 2)::timestamptz + interval '15 hours 30 minutes'),
  -- 03 · Pix quitando o folio (Asaas) — lançado abaixo
  ('pay-s109-03', 's95-f-02', 590.00, 'pix', 'asaas', 'live', 'paid',
   'pay_demo_s109_03', '00020101021226820014br.gov.bcb.pix2560qrpix.asaas.com/demo-s109-03 (histórico)', NULL, NULL, NULL,
   NULL, NULL, NULL, 'Saldo do folio DOM-S95002', 'folio',
   false, false, now() + interval '20 hours',
   now() - interval '3 hours', NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, 1.99, 588.01, NULL,
   NULL, NULL, NULL,
   '{"paid_method":"pix"}'::jsonb, now() - interval '3 hours 20 minutes'),
  -- 04 · Pix pendente (simulado)
  ('pay-s109-04', 's95-f-03', 350.00, 'pix', 'simulated', 'sandbox', 'pending',
   'sim_s109_04', 'MOBIUS-PIX-SIMULADO|pay-s109-04|R$ 350,00|DEMONSTRACAO-NAO-PAGUE', NULL, NULL, NULL,
   NULL, NULL, NULL, 'Consumo F&B e diária extra DOM-S95003', 'folio',
   true, false, now() + interval '35 minutes',
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL,
   '{"intended_provider":"asaas"}'::jsonb, now() - interval '25 minutes'),
  -- 05 · link de cartão pendente (simulado)
  ('pay-s109-05', 's95-f-05', 1490.00, 'card', 'simulated', 'sandbox', 'pending',
   'sim_s109_05', NULL, '/api/payments/simulated/pay-s109-05', NULL, NULL,
   NULL, NULL, 3, 'Antecipação da estadia DOM-S95005 · até 3x', 'folio',
   true, false, now() + interval '2 days',
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL,
   '{"intended_provider":"asaas"}'::jsonb, now() - interval '2 hours'),
  -- 06 · caução autorizada no check-in (simulada) — capturar ou liberar
  ('pay-s109-06', 's95-f-06', 800.00, 'card', 'simulated', 'sandbox', 'authorized',
   'sim_s109_06', NULL, '/api/payments/simulated/pay-s109-06', NULL, NULL,
   'mastercard', '5148', 1, 'Caução de consumo DOM-S95006', 'deposit',
   true, true, (CURRENT_DATE + 5)::timestamptz,
   NULL, (CURRENT_DATE - 2)::timestamptz + interval '15 hours 5 minutes', NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL,
   '{"intended_provider":"asaas"}'::jsonb, (CURRENT_DATE - 2)::timestamptz + interval '15 hours'),
  -- 07 · cartão com estorno parcial (minibar contestado) — Mercado Pago
  ('pay-s109-07', 's95-f-04', 678.00, 'card', 'mercado_pago', 'live', 'partially_refunded',
   '1325990187', NULL, 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=demo-s109-07', NULL, NULL,
   'master', '7302', 2, 'Saldo do folio DOM-S95004', 'folio',
   false, false, NULL,
   (CURRENT_DATE - 1)::timestamptz + interval '11 hours 20 minutes', NULL, NULL, NULL, NULL, NULL,
   (CURRENT_DATE - 1)::timestamptz + interval '18 hours', 120.00, 'Minibar contestado pela hóspede', 33.84, 644.16, NULL,
   NULL, NULL, NULL,
   '{"paid_method":"card","preference_id":"demo-s109-07"}'::jsonb, (CURRENT_DATE - 1)::timestamptz + interval '11 hours'),
  -- 08 · boleto de pré-pagamento vencido (Asaas)
  ('pay-s109-08', 's95-f-07', 680.00, 'boleto', 'asaas', 'live', 'expired',
   'pay_demo_s109_08', NULL, NULL, 'https://www.asaas.com/b/pdf/demo-s109-08', '23793.38128 60000.000003 00000.000400 1 00000000068000',
   NULL, NULL, NULL, 'Pré-pagamento 30% DOM-S95007', 'booking',
   false, false, (CURRENT_DATE - 5)::timestamptz + interval '23 hours 59 minutes',
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, 'Boleto vencido sem pagamento',
   NULL, NULL, NULL,
   '{}'::jsonb, (CURRENT_DATE - 8)::timestamptz + interval '14 hours'),
  -- 09 · cartão recusado (Asaas)
  ('pay-s109-09', 's95-f-07', 2265.00, 'card', 'asaas', 'live', 'failed',
   'pay_demo_s109_09', NULL, 'https://www.asaas.com/i/demo-s109-09', NULL, NULL,
   'elo', '0071', 1, 'Total da estadia DOM-S95007', 'folio',
   false, false, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, 'Transação não autorizada pelo emissor (saldo insuficiente)',
   NULL, NULL, NULL,
   '{}'::jsonb, (CURRENT_DATE - 1)::timestamptz + interval '19 hours'),
  -- 10 · Pix pago e conferido (Asaas) — lançado abaixo
  ('pay-s109-10', 's95-f-06', 550.00, 'pix', 'asaas', 'live', 'paid',
   'pay_demo_s109_10', '00020101021226820014br.gov.bcb.pix2560qrpix.asaas.com/demo-s109-10 (histórico)', NULL, NULL, NULL,
   NULL, NULL, NULL, 'Diárias DOM-S95006', 'folio',
   false, false, (CURRENT_DATE - 1)::timestamptz + interval '22 hours',
   (CURRENT_DATE - 1)::timestamptz + interval '10 hours 3 minutes', NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, 1.99, 548.01, NULL,
   NULL, CURRENT_DATE::timestamptz + interval '8 hours 30 minutes', 'Extrato Asaas do dia',
   '{"paid_method":"pix"}'::jsonb, (CURRENT_DATE - 1)::timestamptz + interval '9 hours 50 minutes'),
  -- 11 · caução liberada (Asaas)
  ('pay-s109-11', 's95-f-05', 1000.00, 'card', 'asaas', 'live', 'cancelled',
   'pay_demo_s109_11', NULL, 'https://www.asaas.com/i/demo-s109-11', NULL, NULL,
   'amex', '1009', 1, 'Caução de consumo DOM-S95005', 'deposit',
   false, true, NULL,
   NULL, (CURRENT_DATE - 1)::timestamptz + interval '16 hours', NULL, NULL,
   (CURRENT_DATE - 1)::timestamptz + interval '16 hours 40 minutes', 'Substituída por antecipação da estadia',
   NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL,
   '{}'::jsonb, (CURRENT_DATE - 1)::timestamptz + interval '15 hours 55 minutes'),
  -- 12 · spa cancelado, estorno total (Mercado Pago)
  ('pay-s109-12', 's95-f-02', 150.00, 'pix', 'mercado_pago', 'live', 'refunded',
   '1326001450', '00020126580014br.gov.bcb.pix0136demo-s109-12 (histórico)', NULL, NULL, NULL,
   NULL, NULL, NULL, 'Spa · massagem relaxante DOM-S95002', 'upsell',
   false, false, NULL,
   (CURRENT_DATE - 2)::timestamptz + interval '9 hours 15 minutes', NULL, NULL, NULL, NULL, NULL,
   (CURRENT_DATE - 1)::timestamptz + interval '12 hours', 150.00, 'Sessão de spa cancelada pelo hotel', 1.49, 148.51, NULL,
   NULL, (CURRENT_DATE - 1)::timestamptz + interval '13 hours', 'Estorno conferido',
   '{"paid_method":"pix"}'::jsonb, (CURRENT_DATE - 2)::timestamptz + interval '9 hours')
) AS v(id, folio_ref, amount, method, provider, mode, status,
       external_id, pix, checkout_url, boleto_url, boleto_line,
       card_brand, card_last4, installments, description, reference_type,
       simulated, authorize_only, expires_at,
       paid_at, authorized_at, captured_at, captured_amount, cancelled_at, cancel_reason,
       refunded_at, refund_amount, refund_reason, fee_amount, net_amount, error_message,
       folio_item_ref, reconciled_at, reconciliation_note,
       provider_data, created_at)
JOIN properties pr ON pr.id = 'hc-demo-01'
LEFT JOIN folios f ON f.id = v.folio_ref
LEFT JOIN reservations r ON r.id = f.reservation_id
LEFT JOIN hotel_guests g ON g.id = coalesce(f.primary_guest_id, r.primary_guest_id)
LEFT JOIN folio_items fi ON fi.id = v.folio_item_ref
ON CONFLICT (id) DO NOTHING;

-- Lançamentos no folio das cobranças pagas que ainda não estavam lá
-- (pagamento negativo, estorno positivo). Totais ajustados só para o
-- que foi inserido agora (idempotente).
WITH src(item_id, payment_id, kind, amount, method, descr, posted_at) AS (
  VALUES
    ('fi-s109-03-pay', 'pay-s109-03', 'payment', -590.00::numeric, 'pix', 'Pagamento Pix', now() - interval '3 hours'),
    ('fi-s109-07-pay', 'pay-s109-07', 'payment', -678.00, 'card_credit', 'Pagamento cartão · Master **** 7302', (CURRENT_DATE - 1)::timestamptz + interval '11 hours 20 minutes'),
    ('fi-s109-07-rfd', 'pay-s109-07', 'refund',   120.00, 'card_credit', 'Estorno cartão · Minibar contestado pela hóspede', (CURRENT_DATE - 1)::timestamptz + interval '18 hours'),
    ('fi-s109-10-pay', 'pay-s109-10', 'payment', -550.00, 'pix', 'Pagamento Pix', (CURRENT_DATE - 1)::timestamptz + interval '10 hours 3 minutes'),
    ('fi-s109-12-pay', 'pay-s109-12', 'payment', -150.00, 'pix', 'Pagamento Pix · spa', (CURRENT_DATE - 2)::timestamptz + interval '9 hours 15 minutes'),
    ('fi-s109-12-rfd', 'pay-s109-12', 'refund',   150.00, 'pix', 'Estorno Pix · Sessão de spa cancelada pelo hotel', (CURRENT_DATE - 1)::timestamptz + interval '12 hours')
),
ins AS (
  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                           quantity, unit_price, amount, payment_method, reference, metadata)
  SELECT s.item_id, p.folio_id, p.property_id, s.kind, s.posted_at, s.descr, 1, s.amount, s.amount,
         s.method, p.id, jsonb_build_object('payment_id', p.id, 'provider', p.provider, 'seed', 's109')
    FROM src s
    JOIN payments p ON p.id = s.payment_id AND p.folio_id IS NOT NULL
    JOIN folios f ON f.id = p.folio_id
  ON CONFLICT (id) DO NOTHING
  RETURNING id, folio_id, kind, amount, reference
),
upd_folios AS (
  UPDATE folios f
     SET total_payments = f.total_payments - d.delta,
         balance = f.total_charges - (f.total_payments - d.delta),
         updated_at = now()
    FROM (SELECT folio_id, sum(amount) AS delta FROM ins GROUP BY folio_id) d
   WHERE f.id = d.folio_id
  RETURNING f.id
)
UPDATE payments p
   SET folio_item_id = coalesce(p.folio_item_id, (SELECT i.id FROM ins i WHERE i.reference = p.id AND i.kind = 'payment')),
       refund_posted_amount = p.refund_posted_amount
                              + coalesce((SELECT sum(i.amount) FROM ins i WHERE i.reference = p.id AND i.kind = 'refund'), 0)
 WHERE p.id IN (SELECT reference FROM ins);

-- Linha do tempo das cobranças seed (dedupe_key determinística).
INSERT INTO payment_events (payment_id, property_id, event_type, source, status_from, status_to, amount, payload, dedupe_key, created_at)
SELECT e.payment_id, 'hc-demo-01', e.event_type, e.source, e.status_from, e.status_to, e.amount,
       coalesce(e.payload, '{}'::jsonb), 'seed-s109-' || e.k, e.at
FROM (VALUES
  ('01a', 'pay-s109-01', 'created',        'manager',  NULL::text, 'pending'::text, 1000.00::numeric, NULL::jsonb, (CURRENT_DATE - 4)::timestamptz + interval '10 hours'),
  ('01b', 'pay-s109-01', 'paid',           'webhook',  'pending', 'paid', 1000.00, '{"event":"payment.updated","status":"approved"}', (CURRENT_DATE - 4)::timestamptz + interval '10 hours 12 minutes'),
  ('01c', 'pay-s109-01', 'reconciled',     'manager',  NULL, NULL, 1000.00, '{"note":"Conferido no extrato Mercado Pago"}', (CURRENT_DATE - 3)::timestamptz + interval '9 hours'),
  ('02a', 'pay-s109-02', 'created',        'manager',  NULL, 'pending', 2000.00, NULL, (CURRENT_DATE - 2)::timestamptz + interval '15 hours 30 minutes'),
  ('02b', 'pay-s109-02', 'paid',           'webhook',  'pending', 'paid', 2000.00, '{"event":"PAYMENT_RECEIVED"}', (CURRENT_DATE - 2)::timestamptz + interval '15 hours 41 minutes'),
  ('03a', 'pay-s109-03', 'created',        'manager',  NULL, 'pending', 590.00, NULL, now() - interval '3 hours 20 minutes'),
  ('03b', 'pay-s109-03', 'paid',           'webhook',  'pending', 'paid', 590.00, '{"event":"PAYMENT_RECEIVED"}', now() - interval '3 hours'),
  ('03c', 'pay-s109-03', 'folio_posted',   'system',   NULL, NULL, 590.00, '{"folio_item_id":"fi-s109-03-pay"}', now() - interval '3 hours'),
  ('04a', 'pay-s109-04', 'created',        'manager',  NULL, 'pending', 350.00, '{"simulated":true}', now() - interval '25 minutes'),
  ('05a', 'pay-s109-05', 'created',        'manager',  NULL, 'pending', 1490.00, '{"simulated":true}', now() - interval '2 hours'),
  ('06a', 'pay-s109-06', 'created',        'manager',  NULL, 'pending', 800.00, '{"simulated":true,"authorize_only":true}', (CURRENT_DATE - 2)::timestamptz + interval '15 hours'),
  ('06b', 'pay-s109-06', 'simulated_authorized', 'simulation', 'pending', 'authorized', 800.00, NULL, (CURRENT_DATE - 2)::timestamptz + interval '15 hours 5 minutes'),
  ('07a', 'pay-s109-07', 'created',        'manager',  NULL, 'pending', 678.00, NULL, (CURRENT_DATE - 1)::timestamptz + interval '11 hours'),
  ('07b', 'pay-s109-07', 'paid',           'webhook',  'pending', 'paid', 678.00, '{"event":"payment.updated","status":"approved"}', (CURRENT_DATE - 1)::timestamptz + interval '11 hours 20 minutes'),
  ('07c', 'pay-s109-07', 'refund',         'manager',  'paid', 'partially_refunded', 120.00, '{"reason":"Minibar contestado pela hóspede"}', (CURRENT_DATE - 1)::timestamptz + interval '18 hours'),
  ('08a', 'pay-s109-08', 'created',        'manager',  NULL, 'pending', 680.00, NULL, (CURRENT_DATE - 8)::timestamptz + interval '14 hours'),
  ('08b', 'pay-s109-08', 'expired',        'webhook',  'pending', 'expired', NULL, '{"event":"PAYMENT_OVERDUE"}', (CURRENT_DATE - 4)::timestamptz + interval '0 hours 5 minutes'),
  ('09a', 'pay-s109-09', 'created',        'manager',  NULL, 'pending', 2265.00, NULL, (CURRENT_DATE - 1)::timestamptz + interval '19 hours'),
  ('09b', 'pay-s109-09', 'failed',         'webhook',  'pending', 'failed', NULL, '{"event":"PAYMENT_CREDIT_CARD_CAPTURE_REFUSED"}', (CURRENT_DATE - 1)::timestamptz + interval '19 hours 6 minutes'),
  ('10a', 'pay-s109-10', 'created',        'manager',  NULL, 'pending', 550.00, NULL, (CURRENT_DATE - 1)::timestamptz + interval '9 hours 50 minutes'),
  ('10b', 'pay-s109-10', 'paid',           'webhook',  'pending', 'paid', 550.00, '{"event":"PAYMENT_RECEIVED"}', (CURRENT_DATE - 1)::timestamptz + interval '10 hours 3 minutes'),
  ('10c', 'pay-s109-10', 'reconciled',     'manager',  NULL, NULL, 550.00, '{"note":"Extrato Asaas do dia"}', CURRENT_DATE::timestamptz + interval '8 hours 30 minutes'),
  ('11a', 'pay-s109-11', 'created',        'manager',  NULL, 'pending', 1000.00, '{"authorize_only":true}', (CURRENT_DATE - 1)::timestamptz + interval '15 hours 55 minutes'),
  ('11b', 'pay-s109-11', 'authorized',     'webhook',  'pending', 'authorized', 1000.00, '{"event":"PAYMENT_AUTHORIZED"}', (CURRENT_DATE - 1)::timestamptz + interval '16 hours'),
  ('11c', 'pay-s109-11', 'cancelled',      'manager',  'authorized', 'cancelled', 1000.00, '{"reason":"Substituída por antecipação da estadia"}', (CURRENT_DATE - 1)::timestamptz + interval '16 hours 40 minutes'),
  ('12a', 'pay-s109-12', 'created',        'manager',  NULL, 'pending', 150.00, NULL, (CURRENT_DATE - 2)::timestamptz + interval '9 hours'),
  ('12b', 'pay-s109-12', 'paid',           'webhook',  'pending', 'paid', 150.00, '{"event":"payment.updated","status":"approved"}', (CURRENT_DATE - 2)::timestamptz + interval '9 hours 15 minutes'),
  ('12c', 'pay-s109-12', 'refund',         'manager',  'paid', 'refunded', 150.00, '{"reason":"Sessão de spa cancelada pelo hotel"}', (CURRENT_DATE - 1)::timestamptz + interval '12 hours'),
  ('12d', 'pay-s109-12', 'reconciled',     'manager',  NULL, NULL, 150.00, '{"note":"Estorno conferido"}', (CURRENT_DATE - 1)::timestamptz + interval '13 hours')
) AS e(k, payment_id, event_type, source, status_from, status_to, amount, payload, at)
JOIN payments p ON p.id = e.payment_id
ON CONFLICT DO NOTHING;

-- Situação de pagamento das reservas afetadas pelo seed.
SELECT _payment_sync_reservation(r_id)
  FROM (SELECT DISTINCT reservation_id AS r_id FROM payments
         WHERE id LIKE 'pay-s109-%' AND reservation_id IS NOT NULL AND status IN ('paid', 'partially_refunded', 'refunded')) x;

COMMIT;
