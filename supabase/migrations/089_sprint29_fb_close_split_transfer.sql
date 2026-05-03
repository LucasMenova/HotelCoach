-- Migration 089: Sprint 29 — F&B fechamento + split bill + transferência + lançamento no folio.
--
-- Adiciona pagamentos múltiplos (split), fechamento total/parcial,
-- charge_to_room que cria folio_item de verdade, e transferência de mesa.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. fb_orders: paid_amount (total já pago)
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE fb_orders
  ADD COLUMN IF NOT EXISTS paid_amount numeric(12,2) NOT NULL DEFAULT 0;

-- ═══════════════════════════════════════════════════════════════════
-- 2. fb_order_payments — múltiplos pagamentos por comanda (split)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fb_order_payments (
  id              text PRIMARY KEY,
  order_id        text NOT NULL REFERENCES fb_orders(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  amount          numeric(12,2) NOT NULL CHECK (amount > 0),
  method          text NOT NULL
                  CHECK (method IN ('cash', 'card_credit', 'card_debit', 'pix', 'voucher', 'charge_to_room')),
  reservation_id  text REFERENCES reservations(id), -- só pra charge_to_room
  folio_id        text REFERENCES folios(id),       -- gerado quando charge_to_room
  folio_item_id   text REFERENCES folio_items(id),  -- gerado quando charge_to_room
  reference       text, -- nº cartão últimos 4, txn id, etc
  payer_name      text, -- pra split: nome do pagante específico
  paid_by         text REFERENCES profiles(id),
  paid_at         timestamptz NOT NULL DEFAULT now(),
  notes           text
);

CREATE INDEX IF NOT EXISTS idx_fb_order_payments_order ON fb_order_payments(order_id);
CREATE INDEX IF NOT EXISTS idx_fb_order_payments_reservation ON fb_order_payments(reservation_id) WHERE reservation_id IS NOT NULL;

ALTER TABLE fb_order_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fb_order_payments_read ON fb_order_payments;
CREATE POLICY fb_order_payments_read ON fb_order_payments FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS fb_order_payments_write ON fb_order_payments;
CREATE POLICY fb_order_payments_write ON fb_order_payments FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 3. RPC fb_active_reservations — lista in-house pra charge_to_room
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_active_reservations(p_query text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text;
  v_result jsonb;
  v_q text;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_property');
  END IF;

  v_q := COALESCE('%' || lower(p_query) || '%', '%');

  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id,
    'confirmation_code', r.confirmation_code,
    'guest_name', g.full_name,
    'check_in', r.check_in_date,
    'check_out', r.check_out_date,
    'room_numbers', (
      SELECT array_agg(rm.number ORDER BY rm.number)
      FROM reservation_items ri
      LEFT JOIN rooms rm ON rm.id = ri.room_id
      WHERE ri.reservation_id = r.id AND rm.number IS NOT NULL
    ),
    'folio_id', (SELECT id FROM folios WHERE reservation_id = r.id AND status = 'open' LIMIT 1)
  ) ORDER BY r.check_in_date DESC)
  INTO v_result
  FROM reservations r
  LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
  WHERE r.property_id = v_pid
    AND r.status = 'checked_in'
    AND (
      p_query IS NULL OR p_query = '' OR
      lower(r.confirmation_code) LIKE v_q OR
      lower(COALESCE(g.full_name, '')) LIKE v_q
    );

  RETURN jsonb_build_object('ok', true, 'reservations', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION fb_active_reservations(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. RPC fb_register_payment — registra 1 pagamento (parcial ou total)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_register_payment(
  p_order_id text,
  p_amount numeric,
  p_method text,
  p_reservation_id text DEFAULT NULL,
  p_payer_name text DEFAULT NULL,
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text; v_outlet text; v_status text; v_total numeric(12,2); v_paid numeric(12,2);
  v_pay_id text; v_actor text;
  v_remaining numeric(12,2);
  v_folio_id text; v_folio_item_id text;
  v_outlet_name text; v_order_number text;
  v_desc text; v_now timestamptz := now();
  v_close boolean := false;
  v_table_id text;
BEGIN
  -- valida método
  IF p_method NOT IN ('cash','card_credit','card_debit','pix','voucher','charge_to_room') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_method');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;

  -- carrega comanda
  SELECT property_id, outlet_id, status, total, paid_amount, table_id
  INTO v_property, v_outlet, v_status, v_total, v_paid, v_table_id
  FROM fb_orders
  WHERE id = p_order_id
    AND property_id IN (SELECT property_id FROM user_property_ids());

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  IF v_status = 'closed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_already_closed');
  END IF;
  IF v_status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_cancelled');
  END IF;

  v_remaining := v_total - v_paid;
  IF p_amount > v_remaining + 0.01 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'amount_exceeds_remaining',
      'remaining', v_remaining);
  END IF;

  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);
  v_pay_id := 'fb-pay-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);

  -- charge_to_room: precisa de reserva válida e cria folio_item
  IF p_method = 'charge_to_room' THEN
    IF p_reservation_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'reservation_required_for_charge_to_room');
    END IF;

    SELECT id INTO v_folio_id
    FROM folios
    WHERE reservation_id = p_reservation_id AND status = 'open' AND property_id = v_property
    LIMIT 1;

    IF v_folio_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_open_folio_for_reservation');
    END IF;

    SELECT name INTO v_outlet_name FROM fb_outlets WHERE id = v_outlet;
    SELECT number INTO v_order_number FROM fb_orders WHERE id = p_order_id;
    v_desc := 'F&B · ' || COALESCE(v_outlet_name, 'Outlet') || ' · Comanda ' || v_order_number;
    IF p_payer_name IS NOT NULL AND p_payer_name <> '' THEN
      v_desc := v_desc || ' · ' || p_payer_name;
    END IF;

    v_folio_item_id := 'fi-' || replace(gen_random_uuid()::text, '-', '');

    INSERT INTO folio_items (
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount,
      fiscal_status, posted_by, metadata
    ) VALUES (
      v_folio_item_id, v_folio_id, v_property, 'food_beverage', v_now, v_desc,
      1, p_amount, p_amount, 0,
      'not_applicable', v_actor,
      jsonb_build_object('order_id', p_order_id, 'outlet_id', v_outlet)
    );

    UPDATE folios
    SET total_charges = total_charges + p_amount,
        balance       = total_charges + p_amount - total_payments,
        updated_at    = v_now
    WHERE id = v_folio_id;
  END IF;

  -- registra pagamento
  INSERT INTO fb_order_payments (
    id, order_id, property_id, amount, method,
    reservation_id, folio_id, folio_item_id,
    reference, payer_name, paid_by, paid_at, notes
  ) VALUES (
    v_pay_id, p_order_id, v_property, p_amount, p_method,
    p_reservation_id, v_folio_id, v_folio_item_id,
    p_reference, p_payer_name, v_actor, v_now, p_notes
  );

  -- atualiza paid_amount
  UPDATE fb_orders
  SET paid_amount = paid_amount + p_amount,
      updated_at = v_now
  WHERE id = p_order_id;

  -- se quitou, fecha + libera mesa
  v_close := (v_paid + p_amount) >= v_total - 0.01;
  IF v_close THEN
    UPDATE fb_orders
    SET status = 'closed',
        closed_at = v_now,
        payment_method = COALESCE(payment_method, p_method),
        updated_at = v_now
    WHERE id = p_order_id;

    IF v_table_id IS NOT NULL THEN
      UPDATE fb_tables SET status = 'dirty', updated_at = v_now WHERE id = v_table_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'payment_id', v_pay_id,
    'order_closed', v_close,
    'remaining', GREATEST(v_total - v_paid - p_amount, 0),
    'folio_item_id', v_folio_item_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fb_register_payment(text, numeric, text, text, text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 5. RPC fb_close_order — atalho: paga total numa única transação
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_close_order(
  p_order_id text,
  p_method text,
  p_reservation_id text DEFAULT NULL,
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_total numeric(12,2); v_paid numeric(12,2); v_remaining numeric(12,2);
  v_status text;
BEGIN
  SELECT total, paid_amount, status
  INTO v_total, v_paid, v_status
  FROM fb_orders
  WHERE id = p_order_id
    AND property_id IN (SELECT property_id FROM user_property_ids());

  IF v_total IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  IF v_status = 'closed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_closed');
  END IF;

  v_remaining := v_total - v_paid;
  IF v_remaining <= 0.001 THEN
    -- Já estava quitada — só fecha
    UPDATE fb_orders SET status = 'closed', closed_at = now(), updated_at = now()
    WHERE id = p_order_id;
    RETURN jsonb_build_object('ok', true, 'order_closed', true);
  END IF;

  RETURN fb_register_payment(p_order_id, v_remaining, p_method, p_reservation_id, NULL, p_reference, p_notes);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_close_order(text, text, text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RPC fb_transfer_table — move comanda pra outra mesa
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_transfer_table(
  p_order_id text,
  p_new_table_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text; v_outlet text; v_old_table text;
  v_new_outlet text; v_new_status text;
BEGIN
  SELECT property_id, outlet_id, table_id
  INTO v_property, v_outlet, v_old_table
  FROM fb_orders
  WHERE id = p_order_id
    AND property_id IN (SELECT property_id FROM user_property_ids());

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  SELECT outlet_id, status INTO v_new_outlet, v_new_status
  FROM fb_tables
  WHERE id = p_new_table_id AND property_id = v_property;

  IF v_new_outlet IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'new_table_not_found');
  END IF;
  IF v_new_outlet <> v_outlet THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cannot_transfer_across_outlets');
  END IF;
  IF v_new_status NOT IN ('free', 'reserved') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'new_table_not_available');
  END IF;

  UPDATE fb_orders SET table_id = p_new_table_id, updated_at = now()
  WHERE id = p_order_id;

  IF v_old_table IS NOT NULL THEN
    UPDATE fb_tables SET status = 'dirty', updated_at = now() WHERE id = v_old_table;
  END IF;
  UPDATE fb_tables SET status = 'occupied', updated_at = now() WHERE id = p_new_table_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_transfer_table(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPC fb_link_reservation — vincula reserva a comanda walk-in
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_link_reservation(
  p_order_id text,
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fb_orders WHERE id = p_order_id
    AND property_id IN (SELECT property_id FROM user_property_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  IF p_reservation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM reservations
    WHERE id = p_reservation_id
      AND property_id IN (SELECT property_id FROM user_property_ids())
      AND status = 'checked_in'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_checked_in');
  END IF;

  UPDATE fb_orders SET reservation_id = p_reservation_id, updated_at = now()
  WHERE id = p_order_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_link_reservation(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 8. RPC fb_mark_table_clean — libera mesa após limpeza
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_mark_table_clean(p_table_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE fb_tables
  SET status = 'free', updated_at = now()
  WHERE id = p_table_id
    AND property_id IN (SELECT property_id FROM user_property_ids())
    AND status = 'dirty';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'table_not_dirty');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_mark_table_clean(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 9. fb_get_order — atualizar pra incluir paid_amount + payments
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_get_order(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', o.id, 'number', o.number, 'status', o.status,
    'guests_count', o.guests_count, 'guest_name', o.guest_name,
    'reservation_id', o.reservation_id,
    'reservation', CASE WHEN o.reservation_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', r.id, 'confirmation_code', r.confirmation_code,
        'guest_name', g.full_name, 'check_out', r.check_out_date)
       FROM reservations r
       LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
       WHERE r.id = o.reservation_id) ELSE NULL END,
    'subtotal', o.subtotal, 'service_charge', o.service_charge,
    'discount', o.discount, 'total', o.total, 'paid_amount', o.paid_amount,
    'remaining', GREATEST(o.total - o.paid_amount, 0),
    'opened_at', o.opened_at, 'sent_at', o.sent_at, 'closed_at', o.closed_at,
    'notes', o.notes, 'payment_method', o.payment_method,
    'table', jsonb_build_object('id', t.id, 'number', t.number, 'location', t.location),
    'outlet', jsonb_build_object('id', ou.id, 'name', ou.name, 'service_charge_pct', ou.service_charge_pct),
    'server', jsonb_build_object('id', p.id, 'name', p.name),
    'items', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', oi.id, 'item_name', oi.item_name, 'unit_price', oi.unit_price,
        'quantity', oi.quantity, 'line_total', oi.line_total,
        'station', oi.station, 'status', oi.status,
        'special_request', oi.special_request,
        'added_at', oi.added_at, 'served_at', oi.served_at
      ) ORDER BY oi.added_at), '[]'::jsonb)
      FROM fb_order_items oi WHERE oi.order_id = o.id
    ),
    'payments', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', pay.id, 'amount', pay.amount, 'method', pay.method,
        'payer_name', pay.payer_name, 'reference', pay.reference,
        'paid_at', pay.paid_at,
        'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = pay.reservation_id)
      ) ORDER BY pay.paid_at), '[]'::jsonb)
      FROM fb_order_payments pay WHERE pay.order_id = o.id
    )
  )
  INTO v_order
  FROM fb_orders o
  LEFT JOIN fb_tables t ON t.id = o.table_id
  LEFT JOIN fb_outlets ou ON ou.id = o.outlet_id
  LEFT JOIN profiles p ON p.id = o.server_id
  WHERE o.id = p_order_id
    AND o.property_id IN (SELECT property_id FROM user_property_ids());

  IF v_order IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'order', v_order);
END;
$$;

GRANT EXECUTE ON FUNCTION fb_get_order(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 10. Seed: fechar 2 das comandas demo pra ter histórico
-- ═══════════════════════════════════════════════════════════════════
-- Comanda demo-005 já está closed — vamos backfillar um payment e folio_item
-- pra ela ficar realista (charge_to_room).

DO $$
DECLARE
  v_res_id text;
  v_folio_id text;
  v_pay_id text := 'fb-pay-seed-005';
  v_fi_id text;
  v_total numeric;
BEGIN
  -- pega uma reserva checked_in pra demo
  SELECT r.id, f.id INTO v_res_id, v_folio_id
  FROM reservations r
  JOIN folios f ON f.reservation_id = r.id AND f.status = 'open'
  WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_in'
  LIMIT 1;

  SELECT total INTO v_total FROM fb_orders WHERE id = 'fb-ord-demo-005';

  IF v_res_id IS NOT NULL AND v_total IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM fb_order_payments WHERE id = v_pay_id) THEN

    v_fi_id := 'fi-seed-fb-005';

    INSERT INTO folio_items (
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount,
      fiscal_status, metadata
    ) VALUES (
      v_fi_id, v_folio_id, 'hc-demo-01', 'food_beverage', now() - interval '1 day',
      'F&B · Mirante · Comanda C0002',
      1, v_total, v_total, 0, 'not_applicable',
      jsonb_build_object('order_id', 'fb-ord-demo-005', 'outlet_id', 'fb-out-mirante')
    ) ON CONFLICT (id) DO NOTHING;

    INSERT INTO fb_order_payments (
      id, order_id, property_id, amount, method,
      reservation_id, folio_id, folio_item_id, paid_at
    ) VALUES (
      v_pay_id, 'fb-ord-demo-005', 'hc-demo-01', v_total, 'charge_to_room',
      v_res_id, v_folio_id, v_fi_id, now() - interval '1 day' - interval '1 hour'
    ) ON CONFLICT (id) DO NOTHING;

    UPDATE fb_orders SET paid_amount = v_total, reservation_id = v_res_id WHERE id = 'fb-ord-demo-005';

    UPDATE folios
    SET total_charges = total_charges + v_total,
        balance       = total_charges + v_total - total_payments,
        updated_at    = now()
    WHERE id = v_folio_id
      AND NOT EXISTS (SELECT 1 FROM folio_items WHERE folio_id = v_folio_id AND id = v_fi_id);
    -- Nota: o IF acima previne dupla-soma se reaplicar
  END IF;
END $$;

-- Comanda demo-004 (cartão) — registrar payment cash retroativo
DO $$
DECLARE
  v_total numeric;
  v_pay_id text := 'fb-pay-seed-004';
BEGIN
  SELECT total INTO v_total FROM fb_orders WHERE id = 'fb-ord-demo-004';
  IF v_total IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fb_order_payments WHERE id = v_pay_id) THEN
    INSERT INTO fb_order_payments (
      id, order_id, property_id, amount, method, reference, paid_at
    ) VALUES (
      v_pay_id, 'fb-ord-demo-004', 'hc-demo-01', v_total, 'card_credit',
      'Visa **** 4421', now() - interval '2 hours 30 minutes'
    ) ON CONFLICT (id) DO NOTHING;

    UPDATE fb_orders SET paid_amount = v_total WHERE id = 'fb-ord-demo-004';
  END IF;
END $$;

COMMIT;
