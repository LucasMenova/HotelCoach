-- Migration 052: Sprint 8 — Folio operations.
--
-- Adiciona operações que TODO PMS sério precisa pro folio:
--   1. void_folio_item     — estornar lançamento (mantém histórico,
--                            cria contra-lançamento + flag voided)
--   2. transfer_folio_item — mover lançamento entre folios (F&B caiu
--                            no folio errado, evento → master, etc.)
--   3. cancel_fiscal_invoice — cancelar NF emitida (com motivo
--                            obrigatório pra Receita BR)
--   4. mark_folio_proforma_sent — registra envio de pré-fatura
--                            ao hóspede pra conferência antes do checkout
--
-- Todas as operações são auditadas em event_log + tem RLS.

BEGIN;

-- ─── 1. Folio_items.voided flags ────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'folio_items' AND column_name = 'voided'
  ) THEN
    ALTER TABLE folio_items ADD COLUMN voided boolean NOT NULL DEFAULT false;
    ALTER TABLE folio_items ADD COLUMN voided_at timestamptz;
    ALTER TABLE folio_items ADD COLUMN voided_by text REFERENCES profiles(id) ON DELETE SET NULL;
    ALTER TABLE folio_items ADD COLUMN void_reason text;
    ALTER TABLE folio_items ADD COLUMN voids_item_id text REFERENCES folio_items(id) ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_folio_items_voided
  ON folio_items (folio_id, voided)
  WHERE voided = true;

-- ─── 2. RPC void_folio_item ─────────────────────────────────────────
-- Cria um contra-lançamento com sinal invertido em vez de deletar.
-- Mantém o item original visível mas marcado como voided=true.
-- O contra-lançamento aponta pro original via voids_item_id.

CREATE OR REPLACE FUNCTION void_folio_item(
  p_folio_item_id text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_item folio_items%ROWTYPE;
  v_property_id text;
  v_user_id text;
  v_folio_status text;
  v_void_id text;
  v_charges_delta numeric := 0;
  v_payments_delta numeric := 0;
BEGIN
  SELECT * INTO v_item FROM folio_items WHERE id = p_folio_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;

  IF v_item.voided THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_voided');
  END IF;

  v_property_id := v_item.property_id;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Folio precisa estar aberto pra estornar
  SELECT status INTO v_folio_status FROM folios WHERE id = v_item.folio_id FOR UPDATE;
  IF v_folio_status <> 'open' THEN
    RAISE EXCEPTION 'Cannot void folio item in status %', v_folio_status USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'void_reason_required' USING ERRCODE = '22023';
  END IF;

  v_user_id := auth.uid()::text;
  v_void_id := 'fi-void-' || replace(gen_random_uuid()::text, '-', '');

  -- Cria contra-lançamento. amount com sinal invertido. fiscal_status
  -- = 'cancelled' pra não emitir NF do contra-lançamento.
  INSERT INTO folio_items (
    id, folio_id, property_id, kind, posted_at, description,
    quantity, unit_price, amount, tax_amount,
    payment_method, fiscal_status, posted_by, metadata,
    voids_item_id
  ) VALUES (
    v_void_id, v_item.folio_id, v_property_id, v_item.kind, now(),
    'Estorno · ' || v_item.description || ' · ' || p_reason,
    v_item.quantity, v_item.unit_price, -v_item.amount, -v_item.tax_amount,
    v_item.payment_method, 'cancelled', v_user_id,
    jsonb_build_object('void_of', p_folio_item_id),
    p_folio_item_id
  );

  -- Marca o original como voided
  UPDATE folio_items
  SET voided = true, voided_at = now(), voided_by = v_user_id, void_reason = p_reason
  WHERE id = p_folio_item_id;

  -- Recalcula folio totals — precisa zerar o efeito do item original.
  -- Lógica: se kind = payment/refund afeta total_payments; senão afeta total_charges.
  IF v_item.kind = 'payment' THEN
    -- payment original tinha amount negativo (-X), conta como pagamento +X
    -- contra-lançamento +X, conta como pagamento -X (zera)
    v_payments_delta := v_item.amount;  -- amount é negativo, então payments_delta também
  ELSIF v_item.kind = 'refund' THEN
    v_payments_delta := -v_item.amount;
  ELSE
    v_charges_delta := -v_item.amount;
  END IF;

  UPDATE folios
  SET total_charges = total_charges + v_charges_delta,
      total_payments = total_payments + v_payments_delta,
      balance = (total_charges + v_charges_delta) - (total_payments + v_payments_delta),
      updated_at = now()
  WHERE id = v_item.folio_id;

  -- Event log
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('folio.item_voided', 'operations', v_property_id, v_user_id,
          'folio_item', p_folio_item_id,
          jsonb_build_object(
            'folioId', v_item.folio_id,
            'kind', v_item.kind,
            'amount', v_item.amount,
            'reason', p_reason,
            'voidId', v_void_id
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_folio_item_id,
    'void_id', v_void_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION void_folio_item(text, text) TO authenticated;

-- ─── 3. RPC transfer_folio_item ─────────────────────────────────────
-- Move um lançamento de um folio pra outro. Atualiza totals dos dois.
-- Limitação: só transfere entre folios da MESMA property.

CREATE OR REPLACE FUNCTION transfer_folio_item(
  p_folio_item_id text,
  p_target_folio_id text,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_item folio_items%ROWTYPE;
  v_source_folio_id text;
  v_property_id text;
  v_target_property text;
  v_target_status text;
  v_user_id text;
  v_amount numeric;
  v_charges_delta numeric := 0;
  v_payments_delta numeric := 0;
BEGIN
  SELECT * INTO v_item FROM folio_items WHERE id = p_folio_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;
  IF v_item.voided THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_voided');
  END IF;

  v_source_folio_id := v_item.folio_id;
  v_property_id := v_item.property_id;
  v_amount := v_item.amount;

  IF v_source_folio_id = p_target_folio_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'same_folio');
  END IF;

  -- Confere target folio existe e está open na mesma property
  SELECT property_id, status INTO v_target_property, v_target_status
  FROM folios WHERE id = p_target_folio_id FOR UPDATE;
  IF v_target_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'target_not_found');
  END IF;
  IF v_target_property <> v_property_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cross_property');
  END IF;
  IF v_target_status <> 'open' THEN
    RAISE EXCEPTION 'Cannot transfer to folio in status %', v_target_status USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  -- Calcula deltas
  IF v_item.kind = 'payment' THEN
    v_payments_delta := -v_amount;
  ELSIF v_item.kind = 'refund' THEN
    v_payments_delta := v_amount;
  ELSE
    v_charges_delta := v_amount;
  END IF;

  -- Subtrai do source
  UPDATE folios
  SET total_charges = total_charges - v_charges_delta,
      total_payments = total_payments - v_payments_delta,
      balance = (total_charges - v_charges_delta) - (total_payments - v_payments_delta),
      updated_at = now()
  WHERE id = v_source_folio_id;

  -- Adiciona ao target
  UPDATE folios
  SET total_charges = total_charges + v_charges_delta,
      total_payments = total_payments + v_payments_delta,
      balance = (total_charges + v_charges_delta) - (total_payments + v_payments_delta),
      updated_at = now()
  WHERE id = p_target_folio_id;

  -- Move o item
  UPDATE folio_items
  SET folio_id = p_target_folio_id,
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'transferred_from', v_source_folio_id,
        'transferred_at', now(),
        'transfer_reason', p_reason
      )
  WHERE id = p_folio_item_id;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('folio.item_transferred', 'operations', v_property_id, v_user_id,
          'folio_item', p_folio_item_id,
          jsonb_build_object(
            'fromFolioId', v_source_folio_id,
            'toFolioId', p_target_folio_id,
            'amount', v_amount,
            'reason', p_reason
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_folio_item_id,
    'from_folio_id', v_source_folio_id,
    'to_folio_id', p_target_folio_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION transfer_folio_item(text, text, text) TO authenticated;

-- ─── 4. RPC cancel_fiscal_invoice ───────────────────────────────────
-- Cancela uma NF emitida. Motivo é obrigatório (Receita exige).
-- Provider real (NFE.io/Plug Notas/Focus) precisaria de chamada externa,
-- aqui apenas marca como cancelled em fila pra worker processar.

CREATE OR REPLACE FUNCTION cancel_fiscal_invoice(
  p_invoice_id text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_status text;
  v_user_id text;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
  FROM fiscal_invoices WHERE id = p_invoice_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_status NOT IN ('issued', 'queued') THEN
    RAISE EXCEPTION 'Cannot cancel invoice in status %', v_status USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 15 THEN
    RAISE EXCEPTION 'cancel_reason_too_short' USING ERRCODE = '22023';
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE fiscal_invoices
  SET status = 'cancelled',
      cancelled_at = now(),
      cancellation_reason = p_reason,
      updated_at = now()
  WHERE id = p_invoice_id;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('fiscal.invoice_cancelled', 'platform', v_property_id, v_user_id,
          'fiscal_invoice', p_invoice_id,
          jsonb_build_object(
            'previousStatus', v_status,
            'reason', p_reason
          ));

  RETURN jsonb_build_object('ok', true, 'invoice_id', p_invoice_id);
END;
$$;

GRANT EXECUTE ON FUNCTION cancel_fiscal_invoice(text, text) TO authenticated;

-- Adiciona colunas de cancelamento (idempotente — schema base usa
-- cancellation_reason, mantemos esse nome). cancelled_at já existia
-- na 046; mantemos por compat caso outro ambiente seja recriado do zero.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'fiscal_invoices' AND column_name = 'cancelled_at'
  ) THEN
    ALTER TABLE fiscal_invoices ADD COLUMN cancelled_at timestamptz;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'fiscal_invoices' AND column_name = 'cancellation_reason'
  ) THEN
    ALTER TABLE fiscal_invoices ADD COLUMN cancellation_reason text;
  END IF;
END;
$$;

-- ─── 5. Pré-fatura (proforma) ───────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'folios' AND column_name = 'proforma_sent_at'
  ) THEN
    ALTER TABLE folios ADD COLUMN proforma_sent_at timestamptz;
    ALTER TABLE folios ADD COLUMN proforma_sent_to text;
    ALTER TABLE folios ADD COLUMN proforma_method text CHECK (proforma_method IN ('whatsapp', 'email', 'print') OR proforma_method IS NULL);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION mark_folio_proforma_sent(
  p_folio_id text,
  p_method text,
  p_sent_to text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_user_id text;
BEGIN
  SELECT property_id INTO v_property_id FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE folios
  SET proforma_sent_at = now(),
      proforma_sent_to = p_sent_to,
      proforma_method = p_method,
      updated_at = now()
  WHERE id = p_folio_id;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('folio.proforma_sent', 'operations', v_property_id, v_user_id,
          'folio', p_folio_id,
          jsonb_build_object('method', p_method, 'sentTo', p_sent_to));

  RETURN jsonb_build_object('ok', true, 'folio_id', p_folio_id);
END;
$$;

GRANT EXECUTE ON FUNCTION mark_folio_proforma_sent(text, text, text) TO authenticated;

-- Event log source_service 'operations' já tem CHECK. Adicionar
-- novos event_types se a tabela tiver constraint nesse campo.
-- (Migration 043 expandiu source_service pra incluir 'chat'; checking now.)

COMMIT;
