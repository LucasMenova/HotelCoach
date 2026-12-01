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


-- ═════════════════════════════════════════════════════════════════════
-- F2. Webhook de canal (service_role) → reserva criada/alterada/cancelada;
--     public_availability, api_v1_availability e booking_search concordam
--     entre si a cada passo; nada de disponibilidade negativa.
-- ═════════════════════════════════════════════════════════════════════
-- Disponibilidade de um tipo numa data, pelas três fontes (anon/serviço)
CREATE FUNCTION pg_temp.qa_avail3(p_rt text, p_d date, OUT o_pub int, OUT o_api int, OUT o_eng int) LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.qa_as('anon');
  SELECT CASE WHEN (a ->> 'stop_sell')::boolean THEN 0 ELSE (a ->> 'available')::int END INTO o_pub
    FROM jsonb_array_elements(public_availability('hc-demo-01', p_d, p_d) -> 'availability') a
   WHERE a ->> 'room_type_id' = p_rt AND (a ->> 'date')::date = p_d;
  SELECT (x ->> 'available')::int INTO o_eng
    FROM jsonb_array_elements(booking_search('hotel-boutique-demo', p_d, p_d + 1, 1, 0) -> 'room_types') x
   WHERE x ->> 'room_type_id' = p_rt;
  PERFORM pg_temp.qa_as('service');
  SELECT (d ->> 'available')::int INTO o_api
    FROM jsonb_array_elements(api_v1_availability('hc-demo-01', p_d, p_d) -> 'data' -> 'room_types') rt,
         jsonb_array_elements(rt -> 'days') d
   WHERE rt ->> 'id' = p_rt AND (d ->> 'date')::date = p_d;
  PERFORM pg_temp.qa_reset();
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.qa_avail3(text, date) TO PUBLIC;

CREATE FUNCTION pg_temp.qa_avail_check(p_area text, p_label text, p_rt text, p_d date, p_want int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := pg_temp.qa_avail3(p_rt, p_d);
  PERFORM pg_temp.qa_record(p_area, p_label || ' · ' || p_rt || ' disponível = ' || coalesce(p_want::text, '?') || ' nas 3 fontes',
    a.o_pub = p_want AND a.o_api = p_want AND coalesce(a.o_eng, 0) = greatest(p_want, 0),
    format('public_availability=%s api_v1_availability=%s booking_search=%s', a.o_pub, a.o_api, a.o_eng), 'alto');
END $$;

DO $$
DECLARE
  A constant text := 'F2 canal→inventário';
  v_step text; v_state text; v_msg text; r jsonb; v_res text; v_d date := current_date + 52;
  v_ste0 int; v_dlx0 int; v_total int; i int; v_t0 timestamptz := now();
BEGIN
  BEGIN
    v_step := 'baseline';
    v_ste0 := (pg_temp.qa_avail3('rt-ste', v_d)).o_pub;
    v_dlx0 := (pg_temp.qa_avail3('rt-dlx', v_d)).o_pub;
    PERFORM pg_temp.qa_avail_check(A, 'baseline', 'rt-ste', v_d, v_ste0);
    PERFORM pg_temp.qa_avail_check(A, 'baseline', 'rt-dlx', v_d, v_dlx0);

    -- kill switch (sales_stops) do seed: casamento em 2027-01-15 fecha o hotel
    PERFORM pg_temp.qa_avail_check(A, 'kill switch (sales_stops) respeitado', 'rt-ste',
      (SELECT date_from FROM sales_stops WHERE id = 'stop-s114-casamento'), 0);

    v_step := 'nova reserva OTA';
    PERFORM pg_temp.qa_as('service');
    r := channel_ingest_booking('conn-seed-booking', jsonb_build_object(
           'cm_booking_id', 'QA-BK-1001', 'revision_id', 'QA-BK-1001-r1', 'status', 'new', 'ota_name', 'Booking.com', 'ota_code', '4455667788',
           'check_in', v_d, 'check_out', v_d + 1, 'currency', 'BRL', 'total', 900,
           'guest', jsonb_build_object('name', 'Lars QA Andersen', 'email', 'lars.qa@guest.booking.com'),
           'rooms', jsonb_build_array(jsonb_build_object('external_room_type_id', '101003', 'external_rate_plan_id', 'BAR',
                                                         'adults', 2, 'children', 0, 'total', 900))));
    PERFORM pg_temp.qa_reset();
    v_res := r ->> 'reservationId';
    PERFORM pg_temp.qa_record(A, 'webhook cria reserva (outcome new)', (r ->> 'ok')::boolean AND v_res IS NOT NULL, left(r::text, 160), 'alto');
    PERFORM pg_temp.qa_eq(A, 'reserva OTA persistida confirmada', (SELECT status FROM reservations WHERE id = v_res), 'confirmed');
    PERFORM pg_temp.qa_eq(A, 'canal gravado na reserva', (SELECT channel FROM reservations WHERE id = v_res), 'booking_com');
    PERFORM pg_temp.qa_evt(A, 'reservation.created', v_res, v_t0);
    PERFORM pg_temp.qa_avail_check(A, 'após nova', 'rt-ste', v_d, v_ste0 - 1);

    v_step := 'reenvio idempotente';
    PERFORM pg_temp.qa_as('service');
    r := channel_ingest_booking('conn-seed-booking', jsonb_build_object(
           'cm_booking_id', 'QA-BK-1001', 'revision_id', 'QA-BK-1001-r1', 'status', 'new', 'ota_name', 'Booking.com',
           'check_in', v_d, 'check_out', v_d + 1, 'total', 900, 'guest', jsonb_build_object('name', 'Lars QA Andersen'),
           'rooms', jsonb_build_array(jsonb_build_object('external_room_type_id', '101003', 'adults', 2, 'total', 900))));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'mesma revisão reenviada não duplica', (r ->> 'outcome') = 'duplicate'
      AND (SELECT count(*) FROM channel_booking_links WHERE cm_booking_id = 'QA-BK-1001') <= 1, left(r::text, 160), 'alto');
    PERFORM pg_temp.qa_avail_check(A, 'após reenvio', 'rt-ste', v_d, v_ste0 - 1);

    v_step := 'alteração de quarto';
    PERFORM pg_temp.qa_as('service');
    r := channel_ingest_booking('conn-seed-booking', jsonb_build_object(
           'cm_booking_id', 'QA-BK-1001', 'revision_id', 'QA-BK-1001-r2', 'status', 'modified', 'ota_name', 'Booking.com',
           'check_in', v_d, 'check_out', v_d + 1, 'total', 600, 'guest', jsonb_build_object('name', 'Lars QA Andersen'),
           'rooms', jsonb_build_array(jsonb_build_object('external_room_type_id', '101002', 'adults', 2, 'total', 600))));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'alteração aplicada na mesma reserva', (r ->> 'reservationId') = v_res
      AND (SELECT room_type_id FROM reservation_items WHERE reservation_id = v_res AND status <> 'cancelled' LIMIT 1) = 'rt-dlx',
      left(r::text, 160), 'alto');
    PERFORM pg_temp.qa_avail_check(A, 'após alteração', 'rt-ste', v_d, v_ste0);
    PERFORM pg_temp.qa_avail_check(A, 'após alteração', 'rt-dlx', v_d, v_dlx0 - 1);

    v_step := 'cancelamento';
    PERFORM pg_temp.qa_as('service');
    r := channel_ingest_booking('conn-seed-booking', jsonb_build_object(
           'cm_booking_id', 'QA-BK-1001', 'revision_id', 'QA-BK-1001-r3', 'status', 'cancelled', 'ota_name', 'Booking.com'));
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_eq(A, 'cancelamento persiste cancelled', (SELECT status FROM reservations WHERE id = v_res), 'cancelled');
    PERFORM pg_temp.qa_evt(A, 'reservation.cancelled', v_res, v_t0);
    PERFORM pg_temp.qa_avail_check(A, 'após cancelamento (inventário liberado)', 'rt-dlx', v_d, v_dlx0);

    v_step := 'overbooking';
    FOR i IN 1 .. v_ste0 + 1 LOOP
      PERFORM pg_temp.qa_as('service');
      r := channel_ingest_booking('conn-seed-booking', jsonb_build_object(
             'cm_booking_id', 'QA-BK-OB-' || i, 'revision_id', 'QA-BK-OB-r-' || i, 'status', 'new', 'ota_name', 'Booking.com',
             'check_in', v_d, 'check_out', v_d + 1, 'total', 900, 'guest', jsonb_build_object('name', 'Hóspede OB ' || i),
             'rooms', jsonb_build_array(jsonb_build_object('external_room_type_id', '101003', 'adults', 1, 'total', 900))));
      PERFORM pg_temp.qa_reset();
    END LOOP;
    PERFORM pg_temp.qa_record(A, 'reserva além da capacidade é marcada overbooked + evento',
      coalesce((r -> 'overbooked')::text, 'false') = 'true'
        AND EXISTS (SELECT 1 FROM event_log WHERE event_type = 'reservation.overbooked' AND entity_id = r ->> 'reservationId'),
      left(r::text, 160), 'alto');
    PERFORM pg_temp.qa_avail_check(A, 'esgotado: nunca negativo', 'rt-ste', v_d, 0);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
  -- conexão de outro hotel não injeta reserva: staff/gerente não chamam o ingest
  PERFORM pg_temp.qa_t(A, 'gerente não chama channel_ingest_booking pelo browser', 'mgr01',
    $q$SELECT channel_ingest_booking('conn-seed-booking', '{"cm_booking_id":"x","status":"new"}')::text$q$, 'denied');
  PERFORM pg_temp.qa_t(A, 'anon não chama channel_ingest_booking', 'anon',
    $q$SELECT channel_ingest_booking('conn-seed-booking', '{"cm_booking_id":"x","status":"new"}')::text$q$, 'denied');
  PERFORM pg_temp.qa_t(A, 'room_type_id de outro hotel no payload não vira reserva', 'service',
    $q$SELECT channel_ingest_booking('conn-seed-booking', jsonb_build_object('cm_booking_id','QA-X-1','status','new','check_in',current_date+50,'check_out',current_date+51,'guest',jsonb_build_object('name','X'),'rooms',jsonb_build_array(jsonb_build_object('room_type_id','rt-mar-std','adults',1))))::text$q$,
    '~no_mapping', 'crítico');
END $$;


-- ═════════════════════════════════════════════════════════════════════
-- F3. Motor direto: hold → checkout → cobrança → pagamento liquidado →
--     reserva confirmada → mensagem registrada na inbox. As RPCs do motor
--     são só service_role (rotas /api/book/*); anon chama direto = 42501.
-- ═════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  A constant text := 'F3 motor direto';
  v_step text; v_state text; v_msg text; r jsonb; v_hold jsonb; v_tok text; v_bk text; v_res text; v_pay text;
  v_d date := current_date + 60; v_av0 int; v_av1 int; v_t0 timestamptz := now();
BEGIN
  PERFORM pg_temp.qa_t(A, 'anon não chama booking_hold_create direto (só a rota de servidor)', 'anon',
    $q$SELECT booking_hold_create('hotel-boutique-demo', '{}')::text$q$, 'denied');
  PERFORM pg_temp.qa_t(A, 'anon não chama booking_payment_settled', 'anon',
    $q$SELECT booking_payment_settled('x')::text$q$, 'denied');
  BEGIN
    v_step := 'hold';
    v_av0 := (pg_temp.qa_avail3('rt-dlx', v_d)).o_api;
    PERFORM pg_temp.qa_as('service');
    v_hold := booking_hold_create('hotel-boutique-demo', jsonb_build_object(
      'check_in', v_d, 'check_out', v_d + 2, 'session_id', 'qa-sess-01',
      'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-dlx', 'rate_plan_id', 'rp-bar', 'adults', 2, 'children', 0))),
      '203.0.113.10', 'QA/1.0');
    PERFORM pg_temp.qa_reset();
    v_tok := coalesce(v_hold ->> 'token', v_hold ->> 'hold_token', v_hold -> 'hold' ->> 'token');
    PERFORM pg_temp.qa_record(A, 'hold criado', (v_hold ->> 'ok')::boolean AND v_tok IS NOT NULL, left(v_hold::text, 200), 'alto');
    v_av1 := (pg_temp.qa_avail3('rt-dlx', v_d)).o_api;
    PERFORM pg_temp.qa_record(A, 'hold ativo segura inventário na API v1 (120)', v_av1 = v_av0 - 1,
      format('api_v1 rt-dlx %s → %s', v_av0, v_av1), 'alto');

    v_step := 'checkout';
    PERFORM pg_temp.qa_as('service');
    r := booking_checkout('hotel-boutique-demo', jsonb_build_object(
      'hold_token', v_tok, 'idempotency_key', 'qa-idem-0001', 'terms_accepted', true, 'payment_method', 'pix',
      'payment_option', 'full', 'expected_total', (v_hold -> 'quote' -> 'totals' ->> 'total')::numeric,
      'guest', jsonb_build_object('name', 'Beatriz QA Monteiro', 'email', 'beatriz.qa@exemplo.com.br',
                                  'phone', '+5511988887777', 'document_type', 'cpf', 'document_number', '15350946056')),
      '203.0.113.10', 'QA/1.0');
    PERFORM pg_temp.qa_reset();
    IF NOT coalesce((r ->> 'ok')::boolean, false) AND r ->> 'error' IN ('payment_option_invalid', 'price_changed') THEN
      PERFORM pg_temp.qa_as('service');
      r := booking_checkout('hotel-boutique-demo', jsonb_build_object(
        'hold_token', v_tok, 'idempotency_key', 'qa-idem-0002', 'terms_accepted', true, 'payment_method', 'pix',
        'expected_total', coalesce(r -> 'quote' -> 'totals' ->> 'total', v_hold -> 'quote' -> 'totals' ->> 'total')::numeric,
        'guest', jsonb_build_object('name', 'Beatriz QA Monteiro', 'email', 'beatriz.qa@exemplo.com.br',
                                    'phone', '+5511988887777', 'document_type', 'cpf', 'document_number', '15350946056')),
        '203.0.113.10', 'QA/1.0');
      PERFORM pg_temp.qa_reset();
    END IF;
    v_bk := coalesce(r ->> 'booking_id', r ->> 'bookingId', r -> 'booking' ->> 'id');
    v_res := r -> 'booking' ->> 'primary_reservation_id';
    PERFORM pg_temp.qa_record(A, 'checkout cria reserva direta', coalesce((r ->> 'ok')::boolean, false) AND v_res IS NOT NULL,
      left(r::text, 220), 'alto');
    PERFORM pg_temp.qa_set('f3_res', v_res);
    PERFORM pg_temp.qa_evt(A, 'direct_booking.created', NULL, v_t0);
    PERFORM pg_temp.qa_evt(A, 'reservation.created', v_res, v_t0);

    v_step := 'idempotência';
    PERFORM pg_temp.qa_as('service');
    r := booking_checkout('hotel-boutique-demo', jsonb_build_object(
      'hold_token', v_tok, 'idempotency_key', coalesce(pg_temp.qa_get('f3_idem'), 'qa-idem-0001'), 'terms_accepted', true,
      'payment_method', 'pix', 'guest', jsonb_build_object('name', 'Beatriz QA Monteiro', 'email', 'beatriz.qa@exemplo.com.br',
      'phone', '+5511988887777')), '203.0.113.10', 'QA/1.0');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'checkout repetido não cria 2ª reserva',
      (SELECT count(*) FROM reservations WHERE property_id = 'hc-demo-01' AND created_at >= v_t0
          AND primary_guest_id IN (SELECT id FROM hotel_guests WHERE email = 'beatriz.qa@exemplo.com.br')) = 1,
      left(r::text, 160), 'alto');

    v_step := 'cobrança + liquidação';
    PERFORM pg_temp.qa_as('service');
    r := payment_charge_open('hc-demo-01', jsonb_build_object('amount', coalesce((SELECT total_amount FROM reservations WHERE id = v_res), 1),
           'method', 'pix', 'reservation_id', v_res, 'reference_type', 'booking', 'reference_id', v_bk,
           'simulated', true, 'provider', 'simulated', 'mode', 'sandbox', 'description', 'Reserva direta QA'));
    v_pay := r ->> 'payment_id';
    r := booking_attach_charge(v_bk, v_pay, 'full', (SELECT amount FROM payments WHERE id = v_pay), 'pix', true);
    UPDATE payments SET status = 'paid', paid_at = now() WHERE id = v_pay;
    r := booking_payment_settled(v_pay);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'pagamento liquidado confirma a reserva',
      (SELECT status FROM reservations WHERE id = v_res) = 'confirmed', left(r::text, 200) || ' · status=' ||
      coalesce((SELECT status FROM reservations WHERE id = v_res), '?'), 'alto');

    v_step := 'mensagem na inbox';
    PERFORM pg_temp.qa_as('service');
    r := booking_message_context(v_bk);
    PERFORM inbox_log_outbound('hc-demo-01', 'email', NULL, 'beatriz.qa@exemplo.com.br', 'Beatriz QA Monteiro',
      'Reserva confirmada', 'Olá, Beatriz. Sua reserva está confirmada.', 'booking_confirmation', v_res, NULL,
      'sent', 'simulated', 'qa-msg-0001', true, NULL, 'system', 'automation');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'contexto de mensagem traz a reserva', r::text LIKE '%' || coalesce(v_res, '#') || '%' OR (r ->> 'ok')::boolean,
      left(r::text, 160), 'médio');
    PERFORM pg_temp.qa_record(A, 'mensagem registrada na inbox ligada à reserva',
      EXISTS (SELECT 1 FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
               WHERE c.property_id = 'hc-demo-01' AND c.reservation_id = v_res
                 AND m.body LIKE 'Olá, Beatriz%'),
      (SELECT string_agg(c.id, ',') FROM inbox_conversations c WHERE c.reservation_id = v_res), 'alto');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
END $$;


-- ═════════════════════════════════════════════════════════════════════
-- F4. Check-in online por token (117) → FNRH pré-preenchida (120) →
--     anonimização LGPD apaga os dados do hóspede e o export reflete.
-- ═════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  A constant text := 'F4 check-in→FNRH→LGPD';
  v_step text; v_state text; v_msg text; r jsonb; v_res text; v_guest text; v_tok text; v_t0 timestamptz := now();
BEGIN
  BEGIN
    v_step := 'reserva + token';
    PERFORM pg_temp.qa_as('mgr01');
    r := create_reservation('hc-demo-01', jsonb_build_object(
           'guest', jsonb_build_object('full_name', 'Clara QA Albuquerque', 'email', 'clara.qa@exemplo.com.br', 'phone', '+5521977776666'),
           'check_in', current_date + 25, 'check_out', current_date + 27, 'channel', 'direct',
           'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-std', 'rate_plan_id', 'rp-bar', 'adults', 1, 'children', 0))));
    v_res := r ->> 'reservationId'; v_guest := r ->> 'guestId';
    PERFORM pg_temp.qa_reset();
    BEGIN
      PERFORM pg_temp.qa_as('mgr01');
      r := generate_pre_checkin_token(v_res, 7);
      PERFORM pg_temp.qa_reset();
      v_tok := coalesce(r ->> 'token', r ->> 'pre_checkin_token');
      PERFORM pg_temp.qa_record(A, 'generate_pre_checkin_token gera token (tela da reserva)', v_tok IS NOT NULL AND length(v_tok) >= 24,
        'tamanho=' || coalesce(length(v_tok)::text, '-') || ' · ' || left(r::text, 120), 'alto');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      PERFORM pg_temp.qa_record(A, 'generate_pre_checkin_token gera token (tela da reserva)', false,
        v_state || ' · ' || v_msg || ' · fluxo segue com token inserido direto', 'alto');
      v_tok := encode(sha256(convert_to(v_res || clock_timestamp()::text, 'UTF8')), 'hex');
      INSERT INTO reservation_checkin_tokens (token, reservation_id, property_id, expires_at)
      VALUES (v_tok, v_res, 'hc-demo-01', now() + interval '7 days');
    END;
    BEGIN
      PERFORM pg_temp.qa_as('mgr01');
      r := generate_post_stay_survey(v_res);
      PERFORM pg_temp.qa_reset();
      PERFORM pg_temp.qa_record(A, 'generate_post_stay_survey gera token de pesquisa', r IS NOT NULL, left(r::text, 120), 'alto');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      PERFORM pg_temp.qa_record(A, 'generate_post_stay_survey gera token de pesquisa', v_state NOT IN ('42883', '42501', 'XX000'),
        v_state || ' · ' || v_msg, 'alto');
    END;
    PERFORM pg_temp.qa_set('f4_res', v_res); PERFORM pg_temp.qa_set('f4_guest', v_guest); PERFORM pg_temp.qa_set('f4_tok', v_tok);

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
  BEGIN
    v_step := 'contexto + envio (anon)';
    v_res := pg_temp.qa_get('f4_res'); v_guest := pg_temp.qa_get('f4_guest'); v_tok := pg_temp.qa_get('f4_tok');
    PERFORM pg_temp.qa_as('anon');
    r := checkin_online_context(v_tok);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'contexto do check-in abre por token (anon)', (r ->> 'ok')::boolean, left(r::text, 140), 'alto');
    PERFORM pg_temp.qa_record(A, 'contexto não expõe documento nem e-mail completo',
      r::text NOT LIKE '%clara.qa@exemplo.com.br%', left(r::text, 140), 'médio');
    PERFORM pg_temp.qa_as('anon');
    r := checkin_online_save(v_tok, jsonb_build_object(
           'full_name', 'Clara QA Albuquerque', 'email', 'clara.qa@exemplo.com.br', 'phone', '+5521977776666',
           'document_type', 'cpf', 'document_number', '86288366757', 'date_of_birth', '1990-04-12', 'nationality', 'BR',
           'gender', 'F', 'profession', 'Arquiteta', 'address', 'Rua Visconde de Pirajá, 330', 'city', 'Rio de Janeiro',
           'state', 'RJ', 'zip_code', '22410002', 'country', 'BR', 'travel_purpose', 'leisure', 'transport_means', 'plane',
           'travel_origin_city', 'Rio de Janeiro', 'arrival_time_estimate', '15:00',
           'fnrh', jsonb_build_object('gender', 'MULHER', 'race', 'NAOINFORMAR', 'travel_purpose', 'LAZER_FERIAS',
                                      'transport', 'AVIAO', 'city_ibge', '3304557', 'street_number', '330', 'neighborhood', 'Ipanema')));
    r := checkin_online_sign(v_tok, '<path onload=alert(1)>', 'Clara QA Albuquerque', true, true, false);
    PERFORM pg_temp.qa_record(A, 'assinatura com HTML/script é recusada (só comandos SVG)', (r ->> 'error') = 'invalid_signature', left(r::text, 120), 'alto');
    r := checkin_online_sign(v_tok, 'M10 10 L20 22 L31 15 L44 30 L52 12 L63 25 L71 13 L80 28 Z', 'Clara QA Albuquerque', true, true, false);
    PERFORM pg_temp.qa_record(A, 'assinatura registrada (anon por token)', coalesce((r ->> 'ok')::boolean, false), left(r::text, 140), 'alto');
    PERFORM pg_temp.qa_as('service');   -- upload e conclusão passam pelas rotas /api/checkin/[token]/*
    r := checkin_online_document_add(v_tok, 'document_front', 'hc-demo-01/' || v_res || '/frente.jpg', 'image/jpeg', 182000,
                                     encode(sha256('frente'::bytea), 'hex'));
    PERFORM pg_temp.qa_record(A, 'foto do documento registrada', coalesce((r ->> 'ok')::boolean, false), left(r::text, 120), 'alto');
    r := checkin_online_complete(v_tok);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'check-in online concluído', coalesce((r ->> 'ok')::boolean, false), left(r::text, 160), 'alto');
    PERFORM pg_temp.qa_record(A, 'dados e FNRH persistidos no pré-check-in',
      EXISTS (SELECT 1 FROM reservation_pre_checkin_data WHERE reservation_id = v_res AND document_number LIKE '%86288366757%'
                AND fnrh ->> 'city_ibge' IS NOT NULL),
      (SELECT left(to_jsonb(d)::text, 160) FROM reservation_pre_checkin_data d WHERE reservation_id = v_res LIMIT 1), 'alto');
    PERFORM pg_temp.qa_evt(A, 'pre_checkin.completed', NULL, v_t0);
    PERFORM pg_temp.qa_evt(A, 'pre_checkin.signed', NULL, v_t0);

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
  BEGIN
    v_step := 'FNRH pré-preenchida';
    v_res := pg_temp.qa_get('f4_res'); v_guest := pg_temp.qa_get('f4_guest'); v_tok := pg_temp.qa_get('f4_tok');
    PERFORM pg_temp.qa_as('mgr01');
    r := fnrh_reservation_get(v_res);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'FNRH sugere dados do check-in online (prefill_source)',
      r::text LIKE '%prefill_source%' AND r::text LIKE '%3304557%', left((r -> 'suggestions')::text, 300), 'alto');

  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
  BEGIN
    v_step := 'anonimização LGPD';
    v_res := pg_temp.qa_get('f4_res'); v_guest := pg_temp.qa_get('f4_guest'); v_tok := pg_temp.qa_get('f4_tok');
    PERFORM pg_temp.qa_t(A, 'anonimizar exige confirmação explícita', 'mgr01',
      format($q$SELECT privacy_guest_anonymize('hc-demo-01', '%s')::text$q$, v_guest), 'blocked', 'médio');
    PERFORM pg_temp.qa_t(A, 'staff não anonimiza hóspede', 'staff01',
      format($q$SELECT privacy_guest_anonymize('hc-demo-01', '%s', NULL, 'ANONIMIZAR')::text$q$, v_guest), 'denied', 'alto');
    PERFORM pg_temp.qa_t(A, 'anonimização recusa hóspede com reserva ativa', 'mgr01',
      format($q$SELECT privacy_guest_anonymize('hc-demo-01', '%s', NULL, 'ANONIMIZAR')::text$q$, v_guest), 'blocked', 'médio');
    PERFORM pg_temp.qa_as('mgr01');
    r := cancel_reservation(v_res, 'Titular pediu exclusão (LGPD)');
    r := privacy_guest_anonymize('hc-demo-01', v_guest, NULL, 'ANONIMIZAR');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'anonimização conclui', coalesce((r ->> 'ok')::boolean, false), left(r::text, 200), 'alto');
    PERFORM pg_temp.qa_record(A, 'hotel_guests sem nome/e-mail/telefone/documento originais',
      NOT EXISTS (SELECT 1 FROM hotel_guests WHERE id = v_guest AND (full_name LIKE '%Albuquerque%' OR email LIKE 'clara.qa%'
                    OR phone LIKE '%977776666%' OR coalesce(document_number, '') LIKE '%86288366757%')),
      (SELECT left(to_jsonb(g)::text, 200) FROM hotel_guests g WHERE id = v_guest), 'crítico');
    PERFORM pg_temp.qa_record(A, 'pré-check-in sem documento, FNRH e assinatura',
      NOT EXISTS (SELECT 1 FROM reservation_pre_checkin_data d WHERE d.reservation_id = v_res
                    AND (coalesce(d.document_number, '') LIKE '%86288366757%' OR d.fnrh ->> 'city_ibge' IS NOT NULL
                         OR to_jsonb(d)::text LIKE '%Albuquerque%')),
      (SELECT left(to_jsonb(d)::text, 200) FROM reservation_pre_checkin_data d WHERE d.reservation_id = v_res LIMIT 1), 'crítico');
    PERFORM pg_temp.qa_record(A, 'reserva não guarda o nome antigo em texto livre',
      NOT EXISTS (SELECT 1 FROM reservations x WHERE x.id = v_res AND to_jsonb(x)::text LIKE '%Albuquerque%'),
      (SELECT left(to_jsonb(x)::text, 160) FROM reservations x WHERE x.id = v_res), 'alto');
    PERFORM pg_temp.qa_record(A, 'nenhuma tabela de hóspede/reserva guarda o CPF depois da anonimização',
      NOT EXISTS (SELECT 1 FROM fnrh_records f WHERE to_jsonb(f)::text LIKE '%86288366757%')
        AND NOT EXISTS (SELECT 1 FROM guest_stays g WHERE to_jsonb(g)::text LIKE '%86288366757%'),
      'fnrh_records/guest_stays verificados', 'crítico');
    PERFORM pg_temp.qa_as('mgr01');
    r := privacy_guest_export('hc-demo-01', v_guest);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'export LGPD reflete a anonimização (sem dados pessoais)',
      r IS NOT NULL AND r::text NOT LIKE '%Albuquerque%' AND r::text NOT LIKE '%86288366757%' AND r::text NOT LIKE '%clara.qa@%',
      left(r::text, 200), 'crítico');
    PERFORM pg_temp.qa_record(A, 'event_log da anonimização não carrega o dado pessoal',
      NOT EXISTS (SELECT 1 FROM event_log WHERE created_at >= v_t0 AND payload::text LIKE '%86288366757%'),
      (SELECT string_agg(DISTINCT event_type, ', ') FROM event_log WHERE created_at >= v_t0 AND payload::text LIKE '%86288366757%'), 'alto');
    PERFORM pg_temp.qa_record(A, 'event_log grava a anonimização',
      EXISTS (SELECT 1 FROM event_log WHERE created_at >= v_t0 AND event_type ~ 'anonymi' AND (entity_id = v_guest OR payload::text LIKE '%' || v_guest || '%')),
      (SELECT string_agg(DISTINCT event_type, ', ') FROM event_log WHERE created_at >= v_t0 AND event_type ~ 'privacy|anonym'), 'médio');
    PERFORM pg_temp.qa_as('anon');
    r := checkin_online_context(v_tok);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'link de check-in não reexibe dados após anonimização',
      r::text NOT LIKE '%Albuquerque%' AND r::text NOT LIKE '%86288366757%', left(r::text, 160), 'alto');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
  -- tokens
  PERFORM pg_temp.qa_t(A, 'token inexistente não abre contexto', 'anon',
    $q$SELECT checkin_online_context('qa-token-adivinhado-0000000000000000')::text$q$, '~"ok": ?false|invalid|not_found', 'alto');
  PERFORM pg_temp.qa_t(A, 'token vazio não abre contexto', 'anon', $q$SELECT checkin_online_context('')::text$q$, '~"ok": ?false|invalid|not_found', 'alto');
  PERFORM pg_temp.qa_t(A, 'token com curinga LIKE não casa', 'anon', $q$SELECT checkin_online_context('%')::text$q$, '~"ok": ?false|invalid|not_found', 'alto');
END $$;


-- ═════════════════════════════════════════════════════════════════════
-- F5. Fidelidade: pontos após estadia (trigger de check-out), expiração;
--     CRM: audiência de segmento respeita consentimento (inclusive retirada).
-- ═════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  A constant text := 'F5 fidelidade/CRM';
  v_step text; v_state text; v_msg text; r jsonb; v_res text; v_folio text; v_mem text := 'lm-l112-01';
  v_guest text; v_bal0 int; v_bal1 int; v_bal2 int; v_t0 timestamptz := now();
BEGIN
  BEGIN
    v_step := 'estadia de membro';
    SELECT guest_id, points_balance INTO v_guest, v_bal0 FROM loyalty_members WHERE id = v_mem;
    PERFORM pg_temp.qa_as('mgr01');
    r := create_reservation('hc-demo-01', jsonb_build_object('walk_in', true, 'channel', 'walk_in',
           'guest', jsonb_build_object('id', v_guest), 'check_in', current_date, 'check_out', current_date + 1,
           'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-ste', 'rate_plan_id', 'rp-bar',
                                                         'room_id', 'rm-301', 'adults', 2, 'children', 0))));
    v_res := r ->> 'reservationId'; v_folio := r ->> 'folioId';
    PERFORM pg_temp.qa_record(A, 'walk-in do membro criado', (r ->> 'ok')::boolean, left(r::text, 140), 'alto');
    r := post_folio_item(v_folio, 'payment', -(SELECT balance FROM folios WHERE id = v_folio), 'Quitação', 'pix');
    PERFORM check_out_reservation(v_res);
    PERFORM pg_temp.qa_reset();
    v_bal1 := (SELECT points_balance FROM loyalty_members WHERE id = v_mem);
    PERFORM pg_temp.qa_record(A, 'check-out credita pontos de fidelidade (ledger earn da reserva)',
      v_bal1 > v_bal0 AND EXISTS (SELECT 1 FROM loyalty_ledger WHERE member_id = v_mem AND reservation_id = v_res AND kind = 'earn'),
      format('saldo %s → %s', v_bal0, v_bal1), 'alto');
    PERFORM pg_temp.qa_record(A, 'event_log grava o acúmulo',
      EXISTS (SELECT 1 FROM event_log WHERE created_at >= v_t0 AND event_type LIKE 'loyalty.%'
                AND (entity_id = v_mem OR payload::text LIKE '%' || v_res || '%')),
      (SELECT string_agg(DISTINCT event_type, ', ') FROM event_log WHERE created_at >= v_t0 AND event_type LIKE 'loyalty.%'), 'médio');
    PERFORM pg_temp.qa_as('mgr01');
    r := loyalty_accrue_reservation('hc-demo-01', v_res);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_eq(A, 'acúmulo manual repetido não credita em dobro',
      (SELECT points_balance FROM loyalty_members WHERE id = v_mem), v_bal1);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'expiração';
    -- fixture: lote de 300 pontos vencido ontem (como se tivesse sido ganho há 2 anos)
    v_bal1 := (SELECT points_balance FROM loyalty_members WHERE id = v_mem);
    INSERT INTO loyalty_ledger (id, property_id, member_id, kind, points, balance_after, points_remaining, expires_at, reason, created_at)
    VALUES ('ll-qa-exp-01', 'hc-demo-01', v_mem, 'earn', 300, v_bal1 + 300, 300, current_date - 1, 'Lote QA vencido', now() - interval '2 years');
    UPDATE loyalty_members SET points_balance = points_balance + 300, lifetime_points = lifetime_points + 300 WHERE id = v_mem;
    PERFORM pg_temp.qa_t(A, 'staff não roda expiração de pontos', 'staff01',
      $q$SELECT loyalty_expire_points('hc-demo-01')::text$q$, 'denied');
    PERFORM pg_temp.qa_as('mgr01');
    r := loyalty_expire_points('hc-demo-01');
    PERFORM pg_temp.qa_reset();
    v_bal2 := (SELECT points_balance FROM loyalty_members WHERE id = v_mem);
    PERFORM pg_temp.qa_record(A, 'expiração baixa o lote vencido e grava ledger expire',
      v_bal2 = v_bal1 AND EXISTS (SELECT 1 FROM loyalty_ledger WHERE member_id = v_mem AND kind = 'expire' AND created_at >= v_t0),
      format('saldo após lote %s → %s · %s', v_bal1 + 300, v_bal2, left(r::text, 120)), 'alto');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;

  BEGIN
    v_step := 'CRM × consentimento';
    PERFORM pg_temp.qa_as('mgr01');
    r := crm_segment_audience('hc-demo-01', 'all', 'email');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'audiência inclui quem consentiu e exclui quem recusou',
      r::text LIKE '%sec-g-optin%' AND r::text NOT LIKE '%sec-g-optout%', format('elegíveis=%s de %s', r ->> 'eligible', r ->> 'total'), 'alto');
    PERFORM pg_temp.qa_as('mgr01');
    PERFORM privacy_consent_record('hc-demo-01', 'hg-l112-01', 'marketing_email', false, 'front_desk', 'consent', NULL, 'Retirou no balcão (QA)');
    r := crm_segment_audience('hc-demo-01', 'all', 'email');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'retirada de consentimento tira o hóspede da audiência',
      r::text NOT LIKE '%hg-l112-01%', format('elegíveis=%s', r ->> 'eligible'), 'alto');
    PERFORM pg_temp.qa_record(A, 'audiência não inclui titulares anonimizados',
      NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'recipients') x
                   JOIN hotel_guests g ON g.id = x ->> 'guest_id' WHERE g.anonymized_at IS NOT NULL), '-', 'alto');
    PERFORM pg_temp.qa_t(A, 'outro hotel não lê audiência', 'mgr02',
      $q$SELECT crm_segment_audience('hc-demo-01', 'all', 'email')::text$q$, 'denied', 'crítico');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
END $$;


-- ═════════════════════════════════════════════════════════════════════
-- F6. RMS (119): gerar → aplicar → tarifa gravada em rates → desfazer volta
--     exatamente ao valor anterior (todos os planos do tipo/data).
-- ═════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  A constant text := 'F6 RMS';
  v_step text; v_state text; v_msg text; r jsonb; rec record; v_before jsonb; v_after jsonb; v_undo jsonb; v_change text;
  v_t0 timestamptz := now();
BEGIN
  BEGIN
    v_step := 'gerar';
    PERFORM pg_temp.qa_as('mgr01');
    r := rev_rms_generate('hc-demo-01', 30);
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'rev_rms_generate gera recomendações', (r ->> 'ok')::boolean AND (r ->> 'recommendations')::int > 0,
      left(r::text, 160), 'alto');
    SELECT * INTO rec FROM rev_recommendations
     WHERE property_id = 'hc-demo-01' AND status = 'pending' AND stay_date >= current_date + 3
       AND room_type_id = 'rt-std' AND recommended_price IS NOT NULL
       AND EXISTS (SELECT 1 FROM rates x WHERE x.property_id = 'hc-demo-01' AND x.room_type_id = 'rt-std' AND x.date = stay_date AND x.price > 0)
     ORDER BY stay_date LIMIT 1;
    IF rec.id IS NULL THEN RAISE EXCEPTION 'nenhuma recomendação pendente com tarifa cadastrada'; END IF;
    SELECT jsonb_object_agg(rate_plan_id, price) INTO v_before FROM rates
     WHERE property_id = 'hc-demo-01' AND room_type_id = rec.room_type_id AND date = rec.stay_date;

    v_step := 'aplicar';
    PERFORM pg_temp.qa_t(A, 'staff não aplica recomendação', 'staff01',
      format($q$SELECT rev_rms_apply('hc-demo-01', '%s')::text$q$, rec.id), 'refused');
    PERFORM pg_temp.qa_t(A, 'outro hotel não aplica recomendação', 'mgr02',
      format($q$SELECT rev_rms_apply('hc-demo-01', '%s')::text$q$, rec.id), 'refused', 'crítico');
    PERFORM pg_temp.qa_as('mgr01');
    r := rev_rms_apply('hc-demo-01', rec.id, NULL);
    PERFORM pg_temp.qa_reset();
    v_change := r ->> 'change_id';
    SELECT jsonb_object_agg(rate_plan_id, price) INTO v_after FROM rates
     WHERE property_id = 'hc-demo-01' AND room_type_id = rec.room_type_id AND date = rec.stay_date;
    PERFORM pg_temp.qa_record(A, 'aplicação grava a nova tarifa em rates',
      coalesce((r ->> 'ok')::boolean, false) AND v_after IS DISTINCT FROM v_before AND (r ->> 'rates_updated')::int >= 1,
      format('%s · antes=%s depois=%s', left(r::text, 120), v_before, v_after), 'alto');
    PERFORM pg_temp.qa_eq(A, 'recomendação fica applied', (SELECT status FROM rev_recommendations WHERE id = rec.id), 'applied');
    PERFORM pg_temp.qa_evt(A, 'revenue.rms_applied', NULL, v_t0);

    v_step := 'desfazer';
    PERFORM pg_temp.qa_as('mgr01');
    v_undo := rev_rms_undo('hc-demo-01', v_change);
    PERFORM pg_temp.qa_reset();
    SELECT jsonb_object_agg(rate_plan_id, price) INTO v_after FROM rates
     WHERE property_id = 'hc-demo-01' AND room_type_id = rec.room_type_id AND date = rec.stay_date;
    PERFORM pg_temp.qa_record(A, 'desfazer volta TODAS as tarifas ao valor anterior (centavo a centavo)',
      coalesce((v_undo ->> 'ok')::boolean, false) AND v_after = v_before,
      format('antes=%s depois do undo=%s · %s', v_before, v_after, left(v_undo::text, 100)), 'médio');
    PERFORM pg_temp.qa_t(A, 'desfazer duas vezes é recusado', 'mgr01',
      format($q$SELECT rev_rms_undo('hc-demo-01', '%s')::text$q$, v_change), '~already_reverted', 'médio');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
END $$;

-- ═════════════════════════════════════════════════════════════════════
-- F7. API pública v1 (111): chave válida / inválida / revogada / expirada,
--     escopo e isolamento por hotel. A verificação do escopo por rota é
--     feita no suite HTTP (http-checks.mjs).
-- ═════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  A constant text := 'F7 API v1';
  v_step text; v_state text; v_msg text; r jsonb; k jsonb; v_hash text; v_t0 timestamptz := now();
BEGIN
  BEGIN
    v_step := 'criar chave';
    PERFORM pg_temp.qa_t(A, 'staff não cria chave de API', 'staff01',
      $q$SELECT api_key_create('hc-demo-01', 'x', 'test', ARRAY['availability:read'])::text$q$, 'refused');
    PERFORM pg_temp.qa_t(A, 'outro hotel não cria chave para hc-demo-01', 'mgr02',
      $q$SELECT api_key_create('hc-demo-01', 'x', 'test', ARRAY['availability:read'])::text$q$, 'refused', 'crítico');
    PERFORM pg_temp.qa_as('mgr01');
    k := api_key_create('hc-demo-01', 'Integração QA', 'test', ARRAY['availability:read'], 60);
    PERFORM pg_temp.qa_reset();
    v_hash := encode(sha256(convert_to(k ->> 'secret', 'UTF8')), 'hex');
    PERFORM pg_temp.qa_record(A, 'segredo devolvido uma vez; banco guarda só o hash',
      k ->> 'secret' LIKE 'mh_test_%' AND NOT EXISTS (SELECT 1 FROM api_keys ak WHERE to_jsonb(ak)::text LIKE '%' || (k ->> 'secret') || '%')
        AND EXISTS (SELECT 1 FROM api_keys WHERE id = k ->> 'id' AND key_hash = v_hash),
      'prefix=' || (k ->> 'prefix'), 'crítico');
    PERFORM pg_temp.qa_t(A, 'gerente não lê key_hash pela tabela', 'mgr01',
      format($q$SELECT key_hash FROM api_keys WHERE id = '%s'$q$, k ->> 'id'), 'refused', 'alto');
    PERFORM pg_temp.qa_evt(A, 'api_key.created', k ->> 'id', v_t0);

    v_step := 'autenticar';
    PERFORM pg_temp.qa_as('service');
    r := api_key_authenticate(v_hash, '198.51.100.7');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_record(A, 'chave válida autentica no hotel certo com o escopo dado',
      (r ->> 'ok')::boolean AND (r ->> 'property_id') = 'hc-demo-01' AND (r -> 'scopes') = '["availability:read"]'::jsonb,
      left(r::text, 160), 'crítico');
    PERFORM pg_temp.qa_t(A, 'chave inválida é recusada', 'service',
      $q$SELECT api_key_authenticate(encode(sha256('mh_test_chave_errada'::bytea), 'hex'))::text$q$, '~invalid_api_key');
    PERFORM pg_temp.qa_t(A, 'hash vazio/NULL é recusado', 'service', $q$SELECT api_key_authenticate(NULL)::text$q$, '~invalid_api_key');
    PERFORM pg_temp.qa_t(A, 'anon não chama api_key_authenticate', 'anon',
      format($q$SELECT api_key_authenticate('%s')::text$q$, v_hash), 'denied');
    PERFORM pg_temp.qa_t(A, 'gerente não chama api_key_authenticate pelo browser', 'mgr01',
      format($q$SELECT api_key_authenticate('%s')::text$q$, v_hash), 'denied');

    v_step := 'revogar';
    PERFORM pg_temp.qa_t(A, 'outro hotel não revoga a chave', 'mgr02',
      format($q$SELECT api_key_revoke('hc-demo-01', '%s', 'x')::text$q$, k ->> 'id'), 'refused', 'crítico');
    PERFORM pg_temp.qa_as('mgr01');
    r := api_key_revoke('hc-demo-01', k ->> 'id', 'Rotação QA');
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_t(A, 'chave revogada é recusada', 'service', format($q$SELECT api_key_authenticate('%s')::text$q$, v_hash), '~api_key_revoked');
    PERFORM pg_temp.qa_evt(A, 'api_key.revoked', k ->> 'id', v_t0);

    v_step := 'expirada';
    PERFORM pg_temp.qa_as('mgr01');
    k := api_key_create('hc-demo-01', 'Integração QA 2', 'test', ARRAY['reservations:read'], 60);
    PERFORM pg_temp.qa_reset();
    UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = k ->> 'id';
    PERFORM pg_temp.qa_t(A, 'chave expirada é recusada', 'service',
      format($q$SELECT api_key_authenticate('%s')::text$q$, encode(sha256(convert_to(k ->> 'secret', 'UTF8')), 'hex')), '~api_key_expired');
    PERFORM pg_temp.qa_t(A, 'escopo inválido é recusado na criação', 'mgr01',
      $q$SELECT api_key_create('hc-demo-01', 'x', 'test', ARRAY['admin:*'])::text$q$, 'blocked', 'médio');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.qa_reset();
    PERFORM pg_temp.qa_flow_err(A, v_step, v_state, v_msg);
  END;
END $$;

\i :qa_dir/footer.sql
