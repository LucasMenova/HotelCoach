-- QA 04 · Persistência e integração entre módulos (round-trips reais).
--
-- Cada fluxo encadeia RPCs como as telas/rotas fazem (mgr01 = gerente,
-- service = rotas de servidor / webhooks, anon = hóspede com token), confere
-- o estado gravado nas tabelas e o event_log de cada mutação. Tudo dentro de
-- uma transação com ROLLBACK no fim. Um fluxo que quebra no meio registra ✗
-- com a mensagem e os seguintes continuam (bloco com EXCEPTION próprio).
\i :qa_dir/lib.sql

-- event_log gravado para a entidade com o tipo esperado?
CREATE FUNCTION pg_temp.qa_evt(p_area text, p_type text, p_entity text, p_since timestamptz DEFAULT now() - interval '1 hour')
RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.qa_record(p_area, 'event_log grava ' || p_type,
    EXISTS (SELECT 1 FROM event_log e WHERE e.event_type = p_type
              AND (p_entity IS NULL OR e.entity_id = p_entity OR e.target_id = p_entity
                   OR e.payload::text LIKE '%' || p_entity || '%')
              AND e.created_at >= p_since),
    'entidade ' || coalesce(p_entity, '*') || ' · tipos vistos para ela: ' || coalesce((
      SELECT string_agg(DISTINCT e.event_type, ', ') FROM event_log e
       WHERE p_entity IS NOT NULL AND (e.entity_id = p_entity OR e.target_id = p_entity)), '-'), 'médio')
$$;

-- Registra falha inesperada de um fluxo
CREATE FUNCTION pg_temp.qa_flow_err(p_area text, p_step text, p_state text, p_msg text) RETURNS void
LANGUAGE sql AS $$ SELECT pg_temp.qa_record(p_area, 'fluxo executou até o fim (' || p_step || ')', false,
  'quebrou: ' || p_state || ' · ' || left(p_msg, 220), 'alto') $$;

-- ═════════════════════════════════════════════════════════════════════
-- F1. Reserva → folio → lançamento → pagamento → night audit → travas → NFS-e
--     (hc-demo-03, que tem quartos livres hoje; mgr01 é manager lá)
-- ═════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  A constant text := 'F1 reserva→fiscal';
  v_step text := 'início';
  r jsonb; v_res text; v_folio text; v_bal0 numeric; v_bal1 numeric; v_bal2 numeric; v_pay text;
  v_item text; v_night text; v_state text; v_msg text; v_t0 timestamptz := now();
BEGIN
  BEGIN
    v_step := 'create_reservation walk-in';
    PERFORM pg_temp.qa_as('mgr01');
    r := create_reservation('hc-demo-03', jsonb_build_object(
           'walk_in', true, 'channel', 'walk_in',
           'guest', jsonb_build_object('full_name', 'Helena QA Bittencourt', 'email', 'helena.qa@exemplo.com.br',
                                       'phone', '+5548999990001', 'document_type', 'cpf', 'document_number', '52998224725'),
           'check_in', current_date, 'check_out', current_date + 2,
           'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-buz-std', 'rate_plan_id', 'rp-buz-bar',
                                                         'room_id', 'rm-buz-201', 'adults', 2, 'children', 0))));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'create_reservation (walk-in) devolve ok', (r ->> 'ok')::boolean, left(r::text, 200), 'alto');
    v_res := r ->> 'reservationId'; v_folio := r ->> 'folioId';
    PERFORM pg_temp.qa_set('f1_res', v_res); PERFORM pg_temp.qa_set('f1_folio', v_folio);
    PERFORM pg_temp.qa_eq(A, 'reserva persistida como checked_in',
      (SELECT status FROM reservations WHERE id = v_res), 'checked_in');
    PERFORM pg_temp.qa_eq(A, 'item da reserva no quarto rm-buz-201',
      (SELECT room_id FROM reservation_items WHERE reservation_id = v_res LIMIT 1), 'rm-buz-201');
    PERFORM pg_temp.qa_eq(A, 'quarto ocupado após walk-in', (SELECT status FROM rooms WHERE id = 'rm-buz-201'), 'occupied');
    PERFORM pg_temp.qa_record(A, 'folio aberto com diária lançada',
      (SELECT count(*) FROM folio_items WHERE folio_id = v_folio AND kind = 'room') >= 1,
      format('itens room=%s total_charges=%s', (SELECT count(*) FROM folio_items WHERE folio_id = v_folio AND kind = 'room'),
             (SELECT total_charges FROM folios WHERE id = v_folio)), 'alto');
    PERFORM pg_temp.qa_evt(A, 'reservation.created', v_res, v_t0);
    PERFORM pg_temp.qa_evt(A, 'folio.opened', v_folio, v_t0);
    PERFORM pg_temp.qa_evt(A, 'reservation.checked_in', v_res, v_t0);

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'post_folio_item';
    v_bal0 := (SELECT balance FROM folios WHERE id = v_folio);
    PERFORM pg_temp.qa_as('mgr01');
    r := post_folio_item(v_folio, 'minibar', 85.00, 'Frigobar: água e castanhas');
    PERFORM pg_temp.qa_reset();
    v_item := coalesce(r ->> 'itemId', r ->> 'item_id', r ->> 'id');
    v_bal1 := (SELECT balance FROM folios WHERE id = v_folio);
    PERFORM pg_temp.qa_record(A, 'post_folio_item soma no saldo do folio', v_bal1 = v_bal0 + 85.00,
      format('saldo %s → %s · %s', v_bal0, v_bal1, left(r::text, 120)), 'alto');
    PERFORM pg_temp.qa_evt(A, 'folio.charge_posted', NULL, v_t0);

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'cobrança simulada';
    PERFORM pg_temp.qa_as('service');
    r := payment_charge_open('hc-demo-03', jsonb_build_object('amount', 100.00, 'method', 'pix', 'folio_id', v_folio,
           'reference_type', 'folio', 'reference_id', v_folio, 'simulated', true, 'provider', 'simulated', 'mode', 'sandbox',
           'description', 'Adiantamento QA', 'customer', jsonb_build_object('name', 'Helena QA Bittencourt')));
    PERFORM pg_temp.qa_reset();
    v_pay := r ->> 'payment_id';
    PERFORM pg_temp.qa_record(A, 'payment_charge_open (servidor) cria cobrança pendente',
      (SELECT status FROM payments WHERE id = v_pay) = 'pending', left(r::text, 160), 'alto');
    PERFORM pg_temp.qa_t(A, 'gerente não abre cobrança pelo browser (só servidor)', 'mgr01',
      format($q$SELECT payment_charge_open('hc-demo-03', '{"amount": 1, "method": "pix", "folio_id": "%s", "reference_type": "folio", "reference_id": "%s"}')::text$q$, v_folio, v_folio),
      'denied');
    PERFORM pg_temp.qa_as('mgr01');
    r := payment_simulate_paid(v_pay);
    PERFORM pg_temp.qa_reset();
    v_bal2 := (SELECT balance FROM folios WHERE id = v_folio);
    PERFORM pg_temp.qa_eq(A, 'pagamento simulado confirmado (paid)', (SELECT status FROM payments WHERE id = v_pay), 'paid');
    PERFORM pg_temp.qa_record(A, 'pagamento vira folio_item kind=payment e abate o saldo',
      v_bal2 = v_bal1 - 100.00 AND EXISTS (SELECT 1 FROM folio_items WHERE folio_id = v_folio AND kind = 'payment' AND reference = v_pay),
      format('saldo %s → %s · %s', v_bal1, v_bal2, left(r::text, 120)), 'alto');
    PERFORM pg_temp.qa_evt(A, 'payment.paid', v_pay, v_t0);
    PERFORM pg_temp.qa_t(A, 'pagar de novo o mesmo pagamento é recusado (idempotência)', 'mgr01',
      format($q$SELECT payment_simulate_paid('%s')::text$q$, v_pay), '~invalid_state|already', 'médio');

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'quitação + check-out';
    PERFORM pg_temp.qa_as('mgr01');
    r := post_folio_item(v_folio, 'payment', -(SELECT balance FROM folios WHERE id = v_folio), 'Quitação no balcão', 'card_credit');
    r := to_jsonb(check_out_reservation(v_res));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_eq(A, 'check-out persiste checked_out', (SELECT status FROM reservations WHERE id = v_res), 'checked_out');
    PERFORM pg_temp.qa_eq(A, 'saldo do folio zerado', (SELECT balance FROM folios WHERE id = v_folio), 0.00::numeric);
    PERFORM pg_temp.qa_evt(A, 'reservation.checked_out', v_res, v_t0);

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'NFS-e';
    PERFORM pg_temp.qa_as('mgr01');
    IF (SELECT status FROM folios WHERE id = v_folio) NOT IN ('closed', 'settled') THEN
      PERFORM fiscal_close_folio(v_folio);
    END IF;
    r := fiscal_invoice_prepare_from_folio(v_folio, jsonb_build_object('name', 'Helena QA Bittencourt', 'document_type', 'cpf',
           'document_number', '52998224725', 'email', 'helena.qa@exemplo.com.br'));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'NFS-e enfileirada a partir do folio fechado',
      coalesce((r ->> 'ok')::boolean, false) AND EXISTS (SELECT 1 FROM fiscal_invoices WHERE folio_id = v_folio),
      left(r::text, 200), 'alto');
    PERFORM pg_temp.qa_evt(A, 'fiscal.invoice_queued', r ->> 'invoice_id', v_t0);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'segunda estadia (em casa durante o audit)';
    PERFORM pg_temp.qa_as('mgr01');
    r := create_reservation('hc-demo-03', jsonb_build_object(
           'walk_in', true, 'channel', 'walk_in',
           'guest', jsonb_build_object('full_name', 'Otávio QA Ramos', 'email', 'otavio.qa@exemplo.com.br'),
           'check_in', current_date, 'check_out', current_date + 3,
           'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-buz-std', 'rate_plan_id', 'rp-buz-bar',
                                                         'room_id', 'rm-buz-202', 'adults', 1, 'children', 0))));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_set('f1_folio_b', r ->> 'folioId');
    PERFORM pg_temp.qa_record(A, 'segunda estadia criada', (r ->> 'ok')::boolean, left(r::text, 120), 'alto');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'run_night_audit';
    PERFORM pg_temp.qa_as('mgr01');
    r := run_night_audit('hc-demo-03', current_date, 'QA integração');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'run_night_audit conclui o dia', coalesce((r ->> 'ok')::boolean, false), left(r::text, 200), 'alto');
    PERFORM pg_temp.qa_record(A, 'night_audits persiste o dia auditado',
      EXISTS (SELECT 1 FROM night_audits WHERE property_id = 'hc-demo-03' AND audit_date = current_date),
      (SELECT string_agg(audit_date::text || ':' || coalesce(status, '?'), ', ') FROM night_audits WHERE property_id = 'hc-demo-03'), 'alto');
    PERFORM pg_temp.qa_evt(A, 'night_audit.closed', 'audit-hc-demo-03-' || current_date, v_t0);

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'travas do dia auditado';
    v_folio := pg_temp.qa_get('f1_folio_b');
    SELECT id INTO v_night FROM folio_items WHERE folio_id = v_folio AND kind = 'room' ORDER BY created_at LIMIT 1;
    PERFORM pg_temp.qa_t(A, 'estornar diária de dia auditado é bloqueado', 'mgr01',
      format($q$SELECT void_folio_item('%s', 'teste QA')::text$q$, v_night), 'blocked');
    PERFORM pg_temp.qa_t(A, 'editar valor de lançamento auditado direto na tabela é bloqueado', 'mgr01',
      format($q$UPDATE folio_items SET amount = 1 WHERE id = '%s'$q$, v_night), 'blocked');
    PERFORM pg_temp.qa_t(A, 'retrodatar lançamento para dia auditado é bloqueado', 'mgr01',
      format($q$SELECT post_folio_item('%s', 'extra', 10, 'retroativo', NULL, NULL, '{"service_date": "%s"}')::text$q$, v_folio, current_date - 1),
      'blocked', 'médio');

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

END $$;

\i :qa_dir/footer.sql
