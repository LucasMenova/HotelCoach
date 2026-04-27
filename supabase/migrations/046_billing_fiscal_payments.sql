-- Migration 046: Faturamento NF-e/NFS-e + Pagamento online
--
-- Sprint 4C — Receita & Compliance.
--
-- fiscal_invoices: registra cada NFS-e emitida pelo Domus, status,
-- arquivos PDF/XML e link com folio. Independente do provedor (NFE.io,
-- Plug Notas, Focus NFe) — o adapter pattern abstrai.
--
-- payments: pagamentos online (Pix, cartão) com link com folio.
-- Independente do provedor (Asaas, Stripe, Mercado Pago).
--
-- Status:
--   fiscal_invoices: queued | issued | error | cancelled
--   payments: pending | paid | failed | refunded | expired
--
-- RLS: cada hotel só vê suas próprias notas/pagamentos.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- fiscal_invoices
-- ═════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS fiscal_invoices (
  id              text PRIMARY KEY DEFAULT 'inv_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
  folio_id        text REFERENCES folios(id) ON DELETE SET NULL,
  reservation_id  text REFERENCES reservations(id) ON DELETE SET NULL,
  -- Dados do tomador (cliente final)
  customer_name        text,
  customer_doc_type    text CHECK (customer_doc_type IN ('cpf', 'cnpj', NULL)),
  customer_doc_number  text,
  customer_email       text,
  -- Itens (snapshot do folio na hora da emissão)
  items                jsonb,
  total_amount         numeric(12,2) NOT NULL,
  -- Provider info
  provider          text CHECK (provider IN ('nfe_io', 'plug_notas', 'focus_nfe', 'manual')),
  external_id       text,                -- id no provider
  nf_number         text,                -- número formal da NFS-e
  nf_series         text,
  pdf_url           text,
  xml_url           text,
  status            text NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued', 'issued', 'error', 'cancelled')),
  error_message     text,
  cancellation_reason text,
  issued_at         timestamptz,
  cancelled_at      timestamptz,
  created_by        text REFERENCES profiles(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_property ON fiscal_invoices(property_id);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_folio    ON fiscal_invoices(folio_id);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_status   ON fiscal_invoices(property_id, status);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_external ON fiscal_invoices(provider, external_id) WHERE external_id IS NOT NULL;

-- ═════════════════════════════════════════════════════════════════════
-- payments
-- ═════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS payments (
  id              text PRIMARY KEY DEFAULT 'pay_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
  folio_id        text REFERENCES folios(id) ON DELETE SET NULL,
  reservation_id  text REFERENCES reservations(id) ON DELETE SET NULL,
  amount          numeric(12,2) NOT NULL,
  currency        text NOT NULL DEFAULT 'BRL',
  method          text NOT NULL CHECK (method IN ('pix', 'card', 'boleto', 'cash', 'auto')),
  -- Provider info
  provider        text CHECK (provider IN ('asaas', 'stripe', 'mercadopago', 'manual')),
  external_id     text,                  -- id no provider
  -- Pix
  pix_qr_code      text,
  pix_copy_paste   text,
  -- Cartão
  card_brand       text,
  card_last4       text,
  checkout_url     text,
  -- Status
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'expired')),
  error_message   text,
  customer_name   text,
  customer_email  text,
  description     text,
  expires_at      timestamptz,
  paid_at         timestamptz,
  refunded_at     timestamptz,
  refund_amount   numeric(12,2),
  created_by      text REFERENCES profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_property ON payments(property_id);
CREATE INDEX IF NOT EXISTS idx_payments_folio    ON payments(folio_id);
CREATE INDEX IF NOT EXISTS idx_payments_status   ON payments(property_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_external ON payments(provider, external_id) WHERE external_id IS NOT NULL;

-- ═════════════════════════════════════════════════════════════════════
-- RLS
-- ═════════════════════════════════════════════════════════════════════
ALTER TABLE fiscal_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments        ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fiscal_invoices_select ON fiscal_invoices;
CREATE POLICY fiscal_invoices_select ON fiscal_invoices FOR SELECT TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS fiscal_invoices_insert ON fiscal_invoices;
CREATE POLICY fiscal_invoices_insert ON fiscal_invoices FOR INSERT TO authenticated
WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS fiscal_invoices_update ON fiscal_invoices;
CREATE POLICY fiscal_invoices_update ON fiscal_invoices FOR UPDATE TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()))
WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS payments_insert ON payments;
CREATE POLICY payments_insert ON payments FOR INSERT TO authenticated
WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS payments_update ON payments;
CREATE POLICY payments_update ON payments FOR UPDATE TO authenticated
USING (property_id IN (SELECT property_id FROM user_property_ids()))
WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═════════════════════════════════════════════════════════════════════
-- RPCs auxiliares: queue fiscal/payment a partir de um folio
-- ═════════════════════════════════════════════════════════════════════

-- Cria fiscal_invoice em status='queued' a partir de um folio fechado.
-- O endpoint /api/billing/nfse/issue depois lê isso e manda pro provider.
CREATE OR REPLACE FUNCTION fiscal_queue_from_folio(
  p_folio_id     text,
  p_customer_name        text DEFAULT NULL,
  p_customer_doc_type    text DEFAULT NULL,
  p_customer_doc_number  text DEFAULT NULL,
  p_customer_email       text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio record;
  v_items jsonb;
  v_total numeric;
  v_inv_id text;
  v_actor text;
BEGIN
  v_actor := pms_current_profile_id();

  SELECT f.id, f.property_id, f.reservation_id
  INTO v_folio
  FROM folios f
  WHERE f.id = p_folio_id;

  IF v_folio IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_folio.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Snapshot dos items do folio
  SELECT jsonb_agg(jsonb_build_object(
    'kind', kind,
    'description', description,
    'quantity', quantity,
    'unit_price', unit_price,
    'total', quantity * unit_price
  )), COALESCE(SUM(quantity * unit_price), 0)
  INTO v_items, v_total
  FROM folio_items
  WHERE folio_id = p_folio_id;

  INSERT INTO fiscal_invoices (
    property_id, folio_id, reservation_id,
    customer_name, customer_doc_type, customer_doc_number, customer_email,
    items, total_amount, status, created_by
  )
  VALUES (
    v_folio.property_id, p_folio_id, v_folio.reservation_id,
    p_customer_name, p_customer_doc_type, p_customer_doc_number, p_customer_email,
    v_items, v_total, 'queued', v_actor
  )
  RETURNING id INTO v_inv_id;

  RETURN jsonb_build_object('ok', true, 'invoice_id', v_inv_id, 'total', v_total);
END;
$$;

GRANT EXECUTE ON FUNCTION fiscal_queue_from_folio(text, text, text, text, text) TO authenticated;

-- Cria payment em status='pending' a partir de um folio (pra cobrar online)
CREATE OR REPLACE FUNCTION payment_queue_from_folio(
  p_folio_id     text,
  p_amount       numeric DEFAULT NULL,  -- se null, usa total do folio
  p_method       text DEFAULT 'auto',
  p_customer_name  text DEFAULT NULL,
  p_customer_email text DEFAULT NULL,
  p_description    text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio record;
  v_total numeric;
  v_pay_id text;
  v_actor text;
BEGIN
  v_actor := pms_current_profile_id();

  SELECT f.id, f.property_id, f.reservation_id
  INTO v_folio
  FROM folios f
  WHERE f.id = p_folio_id;

  IF v_folio IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_folio.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(SUM(quantity * unit_price), 0) INTO v_total
  FROM folio_items WHERE folio_id = p_folio_id;

  INSERT INTO payments (
    property_id, folio_id, reservation_id,
    amount, method, status,
    customer_name, customer_email, description,
    created_by
  )
  VALUES (
    v_folio.property_id, p_folio_id, v_folio.reservation_id,
    COALESCE(p_amount, v_total), p_method, 'pending',
    p_customer_name, p_customer_email, p_description,
    v_actor
  )
  RETURNING id INTO v_pay_id;

  RETURN jsonb_build_object('ok', true, 'payment_id', v_pay_id, 'amount', COALESCE(p_amount, v_total));
END;
$$;

GRANT EXECUTE ON FUNCTION payment_queue_from_folio(text, numeric, text, text, text, text) TO authenticated;

COMMIT;
