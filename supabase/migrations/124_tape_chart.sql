-- Migration 124: mapa de reservas (tape chart) com arrastar e soltar.
--
-- Lacuna P1 #6 do comparativo TOTVS (docs/plans/comparativo-totvs-2026-12.md).
-- A aba "Mapa" de /manager/reservations era só leitura. Para arrastar
-- barras com segurança o servidor precisa de:
--
--   1. tape_chart_grid(property, from, days) — tudo que a grade desenha numa
--      chamada: quartos (status + governança), tipos, bloqueios datados
--      (room_blocks), itens de reserva na janela (com e sem quarto, nome,
--      canal, noites, total, saldo), disponibilidade por tipo/noite
--      (pms_inventory_grid, 114), data do hotel, fechamento da auditoria
--      noturna (118) e o que o papel do usuário pode fazer.
--   2. tape_chart_quote_change(item, payload) — prévia sem gravar: troca de
--      quarto, troca de tipo (upgrade), mover datas, estender/encurtar.
--      Devolve antes/depois, diferença de valor, diárias noite a noite,
--      erros (disponibilidade, conflito no quarto, bloqueio, trava da
--      auditoria, status) e avisos.
--   3. tape_chart_apply_change(item, payload) — a mesma regra, atômica:
--      trava o inventário dos tipos (chave 'mh_avail:' da 114), revalida,
--      recalcula diárias/impostos do item e os totais da reserva, ajusta o
--      status dos quartos, lança/estorna diárias do folio de quem já está
--      hospedado e grava reservation.updated / room.assigned no event_log.
--      Se a cotação mudou entre a prévia e a confirmação (expected_total),
--      recusa com quote_changed.
--
-- Regras de preço (iguais às de Mews/Cloudbeds):
--   · noites que permanecem mantêm o preço já combinado; só noites novas
--     usam a tarifa do dia (plano do item + contrato da reserva);
--   · reprice = true recalcula todas as noites pela tarifa atual (não vale
--     para hóspede já hospedado: as diárias dele já estão no folio);
--   · troca de tipo sem reprice = upgrade de cortesia (preço mantido).
-- Disponibilidade nunca vira aviso (como na 114). Restrições de venda
-- (LOS, CTA/CTD, stop-sell, cota) valem quando as datas mudam e podem ser
-- liberadas por owner/manager com override_restrictions.
--
-- Papéis: grade para owner/manager/staff; alterar exige owner/manager/staff
-- (gate sec_require_role da 115). Tarifa confidencial esconde valores para
-- staff, como a lista de reservas.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- 1. Helpers internos
-- ═════════════════════════════════════════════════════════════════════

-- Impostos/taxas de hospedagem de um subtotal, com a mesma fórmula de
-- _pms_quote (114): taxa de serviço, ISS (incluso ou somado) e taxa de
-- turismo. Devolve só o que SOMA ao total (tax_amount do item).
CREATE OR REPLACE FUNCTION _tape_tax(
  p_property_id text, p_sub numeric, p_nights integer, p_adults integer, p_children integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_tax jsonb := _pms_tax_settings(p_property_id);
  v_iss_rate numeric := 0; v_iss_mode text := 'included';
  v_sf_on boolean := false; v_sf_rate numeric := 0; v_sf_in_nfse boolean := false;
  v_tt_mode text := 'none'; v_tt_amount numeric := 0; v_tt_child boolean := false;
  v_sf numeric; v_iss numeric; v_tt numeric;
BEGIN
  IF v_tax IS NOT NULL THEN
    v_iss_rate   := coalesce((v_tax->>'iss_rate')::numeric, 0);
    v_iss_mode   := coalesce(v_tax->>'iss_mode', 'included');
    v_sf_on      := coalesce((v_tax->>'service_fee_enabled')::boolean, false)
                    AND coalesce(v_tax->'service_fee_kinds', '[]'::jsonb) ? 'room';
    v_sf_rate    := coalesce((v_tax->>'service_fee_rate')::numeric, 0);
    v_sf_in_nfse := coalesce((v_tax->>'service_fee_in_nfse')::boolean, false);
    v_tt_mode    := coalesce(v_tax->>'tourism_tax_mode', 'none');
    v_tt_amount  := coalesce((v_tax->>'tourism_tax_amount')::numeric, 0);
    v_tt_child   := coalesce((v_tax->>'tourism_tax_children')::boolean, false);
  END IF;
  v_sf  := CASE WHEN v_sf_on THEN round(p_sub * v_sf_rate / 100, 2) ELSE 0 END;
  v_iss := round((p_sub + CASE WHEN v_sf_in_nfse THEN v_sf ELSE 0 END) * v_iss_rate / 100, 2);
  v_tt  := CASE v_tt_mode
    WHEN 'per_guest_night' THEN round(v_tt_amount * p_nights * (p_adults + CASE WHEN v_tt_child THEN p_children ELSE 0 END), 2)
    WHEN 'per_room_night'  THEN round(v_tt_amount * p_nights, 2)
    WHEN 'percent'         THEN round(p_sub * v_tt_amount / 100, 2)
    ELSE 0
  END;
  RETURN jsonb_build_object(
    'iss', v_iss, 'iss_mode', v_iss_mode, 'iss_rate', v_iss_rate, 'service_fee', v_sf, 'tourism_tax', v_tt,
    'tax_amount', v_sf + v_tt + CASE WHEN v_iss_mode = 'added' THEN v_iss ELSE 0 END);
END;
$$;

-- Planeja (e valida) a alteração de um item. Não grava nada.
--   p_payload: { room_id?, unassign?, room_type_id?, check_in?, check_out?,
--                reprice?, override_restrictions? }
--   Campos omitidos mantêm o valor atual. room_id define o tipo.
--   p_lock = true trava o item, a reserva e o inventário dos tipos (apply).
CREATE OR REPLACE FUNCTION _tape_plan_change(
  p_item_id text, p_payload jsonb, p_role text, p_lock boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_p          jsonb := coalesce(p_payload, '{}'::jsonb);
  it           reservation_items%ROWTYPE;
  r            reservations%ROWTYPE;
  v_today      date;
  v_closed     date;
  v_lock_on    boolean;
  v_in_house   boolean;
  v_errors     jsonb := '[]'::jsonb;
  v_warnings   jsonb := '[]'::jsonb;
  v_new_ci     date;
  v_new_co     date;
  v_new_room   text;
  v_new_type   text;
  v_unassign   boolean := coalesce((v_p->>'unassign')::boolean, false);
  v_reprice    boolean := coalesce((v_p->>'reprice')::boolean, false);
  v_override   boolean := coalesce((v_p->>'override_restrictions')::boolean, false)
                          AND coalesce(p_role, '') IN ('owner', 'manager');
  v_room       rooms%ROWTYPE;
  v_old_room   rooms%ROWTYPE;
  v_rt_new     room_types%ROWTYPE;
  v_rt_old     room_types%ROWTYPE;
  v_dates_chg  boolean;
  v_room_chg   boolean;
  v_type_chg   boolean;
  v_nights     integer;
  v_q          jsonb;
  v_qroom      jsonb;
  v_qn         jsonb;
  v_e          jsonb;
  v_restr_codes text[] := ARRAY[
    'stop_sell', 'sales_closed', 'closed_to_arrival', 'closed_to_departure', 'min_los', 'max_los',
    'min_los_not_met', 'max_los_exceeded', 'advance_purchase_required', 'too_far_in_advance',
    'plan_not_yet_valid', 'plan_expired', 'allotment', 'past_check_in', 'rate_not_found',
    'rate_plan_restriction'];
  v_old_avg    numeric;
  v_nightly    jsonb := '[]'::jsonb;
  v_sub        numeric := 0;
  v_full_sub   numeric := 0;
  v_d          date;
  v_old_price  jsonb;
  v_price      numeric;
  v_base       numeric;
  v_kept       boolean;
  v_tax        jsonb;
  v_full_tax   jsonb;
  v_new_total  numeric;
  v_conf       record;
  v_g          record;
  v_need       integer;
  v_noavail    boolean := false;
  v_res_total  numeric;
  v_post       integer := 0;
  v_void       integer := 0;
  v_guest      text;
  v_confidential boolean;
BEGIN
  -- Ordem de travas igual à de check-in/cancelamento: reserva, depois item.
  IF p_lock THEN
    PERFORM 1 FROM reservations
     WHERE id = (SELECT x.reservation_id FROM reservation_items x WHERE x.id = p_item_id) FOR UPDATE;
    SELECT * INTO it FROM reservation_items WHERE id = p_item_id FOR UPDATE;
  ELSE
    SELECT * INTO it FROM reservation_items WHERE id = p_item_id;
  END IF;
  IF it.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found',
      'errors', jsonb_build_array(jsonb_build_object('code', 'item_not_found', 'message', 'Reserva não encontrada.')));
  END IF;
  SELECT * INTO r FROM reservations WHERE id = it.reservation_id;

  v_today    := pms_hotel_today(it.property_id);
  v_closed   := night_audit__closed_through(it.property_id);
  v_lock_on  := coalesce((night_audit__settings(it.property_id)->>'lock_reopen_stays')::boolean, true);
  v_in_house := r.status = 'checked_in' OR it.status = 'in_house';
  v_confidential := coalesce(r.confidential_rate, false) AND coalesce(p_role, '') NOT IN ('owner', 'manager');
  SELECT CASE WHEN g.is_incognito THEN 'Hóspede reservado' ELSE g.full_name END INTO v_guest
    FROM hotel_guests g WHERE g.id = r.primary_guest_id;

  -- Destino
  BEGIN
    v_new_ci := coalesce(nullif(v_p->>'check_in', '')::date, it.check_in_date);
    v_new_co := coalesce(nullif(v_p->>'check_out', '')::date, it.check_out_date);
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_dates',
      'errors', jsonb_build_array(jsonb_build_object('code', 'invalid_dates', 'message', 'Datas inválidas.')));
  END;
  IF v_unassign THEN
    v_new_room := NULL;
  ELSE
    v_new_room := coalesce(nullif(v_p->>'room_id', ''), it.room_id);
  END IF;

  IF v_new_room IS NOT NULL THEN
    SELECT * INTO v_room FROM rooms WHERE id = v_new_room AND property_id = it.property_id;
    IF v_room.id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'room_not_found',
        'errors', jsonb_build_array(jsonb_build_object('code', 'room_not_found', 'message', 'Quarto não encontrado neste hotel.')));
    END IF;
    v_new_type := v_room.room_type_id;
  ELSE
    v_new_type := coalesce(nullif(v_p->>'room_type_id', ''), it.room_type_id);
  END IF;
  IF it.room_id IS NOT NULL THEN
    SELECT * INTO v_old_room FROM rooms WHERE id = it.room_id;
  END IF;
  SELECT * INTO v_rt_old FROM room_types WHERE id = it.room_type_id;
  SELECT * INTO v_rt_new FROM room_types WHERE id = v_new_type AND property_id = it.property_id;
  IF v_rt_new.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_type_required',
      'errors', jsonb_build_array(jsonb_build_object('code', 'room_type_required', 'message', 'Tipo de quarto inválido.')));
  END IF;

  v_dates_chg := v_new_ci IS DISTINCT FROM it.check_in_date OR v_new_co IS DISTINCT FROM it.check_out_date;
  v_room_chg  := v_new_room IS DISTINCT FROM it.room_id;
  v_type_chg  := v_new_type IS DISTINCT FROM it.room_type_id;
  v_nights    := v_new_co - v_new_ci;
  IF v_in_house THEN v_reprice := false; END IF;

  IF p_lock THEN
    PERFORM pms_lock_inventory(it.property_id, ARRAY[it.room_type_id, v_new_type]);
  END IF;

  -- Status
  IF r.status NOT IN ('tentative', 'confirmed', 'checked_in') OR it.status NOT IN ('pending', 'assigned', 'in_house') THEN
    v_errors := v_errors || jsonb_build_object('code', 'status_locked',
      'message', 'Só reservas pendentes, confirmadas ou hospedadas podem ser alteradas no mapa.');
  END IF;

  -- Datas
  IF v_new_co <= v_new_ci THEN
    v_errors := v_errors || jsonb_build_object('code', 'invalid_dates', 'message', 'A saída precisa ser depois da chegada.');
  ELSIF v_nights > 365 THEN
    v_errors := v_errors || jsonb_build_object('code', 'stay_too_long', 'message', 'Estadia máxima de 365 noites.');
  END IF;
  IF v_in_house THEN
    IF v_new_ci IS DISTINCT FROM it.check_in_date THEN
      v_errors := v_errors || jsonb_build_object('code', 'in_house_check_in',
        'message', 'O hóspede já fez check-in: a chegada não muda. Ajuste só a saída.');
    END IF;
    IF v_new_co < v_today THEN
      v_errors := v_errors || jsonb_build_object('code', 'in_house_past_check_out',
        'message', 'Saída de hóspede hospedado não pode ficar antes de hoje.');
    END IF;
    IF v_unassign THEN
      v_errors := v_errors || jsonb_build_object('code', 'in_house_unassign',
        'message', 'Hóspede hospedado precisa de um quarto.');
    END IF;
  END IF;

  -- Trava da auditoria noturna (mesma regra do gatilho da 118)
  IF v_closed IS NOT NULL AND v_lock_on THEN
    IF v_new_ci IS DISTINCT FROM it.check_in_date
       AND (v_new_ci <= v_closed OR (it.check_in_date <= v_closed AND r.status IN ('checked_in', 'checked_out'))) THEN
      v_errors := v_errors || jsonb_build_object('code', 'night_audit_locked',
        'message', night_audit__lock_message(v_closed, 'Alterar chegada'));
    END IF;
    IF v_new_co IS DISTINCT FROM it.check_out_date AND (v_new_co <= v_closed OR it.check_out_date <= v_closed) THEN
      v_errors := v_errors || jsonb_build_object('code', 'night_audit_locked',
        'message', night_audit__lock_message(v_closed, 'Alterar saída'));
    END IF;
  END IF;

  -- Ocupação no tipo novo
  IF v_type_chg AND (it.adults > v_rt_new.max_adults OR it.children > v_rt_new.max_children
                     OR it.adults + it.children > v_rt_new.max_occupancy) THEN
    v_errors := v_errors || jsonb_build_object('code', 'occupancy_exceeded',
      'message', format('%s comporta até %s adultos e %s crianças.', v_rt_new.name, v_rt_new.max_adults, v_rt_new.max_children));
  END IF;

  -- Quarto de destino (ou o atual, se as datas mudaram)
  IF v_new_room IS NOT NULL AND (v_room_chg OR v_dates_chg) AND v_new_co > v_new_ci THEN
    IF NOT v_room.active THEN
      v_errors := v_errors || jsonb_build_object('code', 'room_inactive',
        'message', format('Quarto %s está inativo.', v_room.number));
    END IF;
    IF EXISTS (SELECT 1 FROM room_blocks b
                WHERE b.room_id = v_new_room AND b.status = 'active'
                  AND b.start_date <= v_new_co - 1 AND b.end_date >= v_new_ci)
       OR (v_room.status = 'out_of_order'
           AND NOT EXISTS (SELECT 1 FROM room_blocks b WHERE b.room_id = v_new_room AND b.status = 'active')) THEN
      v_errors := v_errors || jsonb_build_object('code', 'room_blocked',
        'message', format('Quarto %s está bloqueado nessas datas.', v_room.number));
    ELSIF v_room.status = 'maintenance' AND v_room_chg THEN
      IF v_new_ci <= v_today AND v_new_co > v_today THEN
        v_errors := v_errors || jsonb_build_object('code', 'room_maintenance',
          'message', format('Quarto %s está em manutenção hoje.', v_room.number));
      ELSE
        v_warnings := v_warnings || jsonb_build_object('code', 'room_maintenance',
          'message', format('Quarto %s está em manutenção agora; confirme a liberação até a chegada.', v_room.number));
      END IF;
    END IF;
    SELECT x.id, x.check_in_date, x.check_out_date, rr.confirmation_code,
           CASE WHEN g.is_incognito THEN 'Hóspede reservado' ELSE g.full_name END AS guest
      INTO v_conf
      FROM reservation_items x
      JOIN reservations rr ON rr.id = x.reservation_id
      LEFT JOIN hotel_guests g ON g.id = rr.primary_guest_id
     WHERE x.room_id = v_new_room AND x.id <> it.id
       AND x.status NOT IN ('cancelled', 'checked_out')
       AND x.check_in_date < v_new_co AND x.check_out_date > v_new_ci
     ORDER BY x.check_in_date LIMIT 1;
    IF v_conf.id IS NOT NULL THEN
      v_errors := v_errors || jsonb_build_object('code', 'room_occupied',
        'conflict_item_id', v_conf.id,
        'message', format('Quarto %s ocupado por %s (%s) de %s a %s.', v_room.number,
                          coalesce(v_conf.guest, 'outra reserva'), v_conf.confirmation_code,
                          to_char(v_conf.check_in_date, 'DD/MM'), to_char(v_conf.check_out_date, 'DD/MM')));
    END IF;
    IF v_room.status IN ('cleaning') OR v_room.housekeeping_status = 'dirty' THEN
      IF v_room_chg AND v_new_ci <= v_today THEN
        v_warnings := v_warnings || jsonb_build_object('code', 'room_dirty',
          'message', format('Quarto %s ainda não está limpo.', v_room.number));
      END IF;
    END IF;
  END IF;

  -- Preço: noites mantidas conservam o preço; novas vêm da tarifa do dia.
  IF jsonb_array_length(v_errors) = 0 OR v_new_co > v_new_ci THEN
    IF v_new_co > v_new_ci AND (v_dates_chg OR v_type_chg OR v_reprice) THEN
      v_q := _pms_quote(it.property_id, jsonb_build_object(
        'check_in', v_new_ci, 'check_out', v_new_co,
        'rate_plan_id', it.rate_plan_id,
        'corporate_account_id', r.corporate_account_id,
        'contract_id', r.contract_id,
        'override_restrictions', v_override,
        'rooms', jsonb_build_array(jsonb_build_object(
          'room_type_id', v_new_type, 'adults', it.adults, 'children', it.children,
          'rate_plan_id', it.rate_plan_id))), false, p_role);
      v_qroom := v_q->'rooms'->0;
      FOR v_e IN SELECT value FROM jsonb_array_elements(coalesce(v_q->'errors', '[]'::jsonb)) LOOP
        CONTINUE WHEN v_e->>'code' IN ('no_availability', 'occupancy_exceeded', 'invalid_dates', 'stay_too_long');
        CONTINUE WHEN v_in_house AND v_e->>'code' = 'past_check_in';
        IF (NOT v_dates_chg OR v_in_house) AND v_e->>'code' = ANY (v_restr_codes) THEN
          -- só troca de tipo, ou extensão de quem já está hospedado: a
          -- estadia já foi vendida; restrição de distribuição vira aviso.
          v_warnings := v_warnings || v_e;
        ELSE
          v_errors := v_errors || (v_e || jsonb_build_object('overridable', v_e->>'code' = ANY (v_restr_codes)));
        END IF;
      END LOOP;
      FOR v_e IN SELECT value FROM jsonb_array_elements(coalesce(v_q->'warnings', '[]'::jsonb)) LOOP
        CONTINUE WHEN v_in_house AND v_e->>'code' = 'past_check_in';
        v_warnings := v_warnings || v_e;
      END LOOP;
    END IF;

    v_old_avg := round(coalesce(it.rate_amount / nullif(it.nights, 0), 0), 2);
    FOR i IN 0 .. greatest(v_nights - 1, -1) LOOP
      v_d := v_new_ci + i;
      v_old_price := NULL; v_kept := false;
      IF v_d >= it.check_in_date AND v_d < it.check_out_date THEN
        SELECT x INTO v_old_price FROM jsonb_array_elements(coalesce(it.nightly_breakdown, '[]'::jsonb)) x
         WHERE x->>'date' = to_char(v_d, 'YYYY-MM-DD') LIMIT 1;
        IF v_old_price IS NULL THEN
          v_old_price := jsonb_build_object('price', v_old_avg, 'base_price', v_old_avg);
        END IF;
      END IF;
      v_qn := NULL;
      IF v_qroom IS NOT NULL THEN
        SELECT x INTO v_qn FROM jsonb_array_elements(v_qroom->'nightly') x
         WHERE x->>'date' = to_char(v_d, 'YYYY-MM-DD') LIMIT 1;
      END IF;
      IF v_old_price IS NOT NULL AND NOT v_reprice THEN
        v_price := coalesce((v_old_price->>'price')::numeric, v_old_avg);
        v_base  := coalesce((v_old_price->>'base_price')::numeric, v_price);
        v_kept  := true;
      ELSE
        v_price := coalesce((v_qn->>'price')::numeric, (v_old_price->>'price')::numeric, v_old_avg);
        v_base  := coalesce((v_qn->>'base_price')::numeric, v_price);
      END IF;
      v_nightly := v_nightly || jsonb_build_array(jsonb_build_object(
        'date', to_char(v_d, 'YYYY-MM-DD'), 'price', v_price, 'base_price', v_base,
        'taxes', round(v_price * coalesce((_pms_tax_settings(it.property_id)->>'iss_rate')::numeric, 0) / 100, 2),
        'kept', v_kept));
      v_sub := v_sub + v_price;
      v_full_sub := v_full_sub + coalesce((v_qn->>'price')::numeric, v_price);
    END LOOP;
  END IF;

  v_full_tax := _tape_tax(it.property_id, v_full_sub, greatest(v_nights, 0), it.adults, it.children);
  IF NOT (v_dates_chg OR v_type_chg OR v_reprice) THEN
    -- Só troca de quarto do mesmo tipo: valores da reserva não mudam.
    v_sub := it.rate_amount;
    v_tax := jsonb_build_object('tax_amount', it.tax_amount, 'unchanged', true);
    v_new_total := it.total_amount;
    IF jsonb_typeof(it.nightly_breakdown) = 'array' AND jsonb_array_length(it.nightly_breakdown) > 0 THEN
      v_nightly := it.nightly_breakdown;
    END IF;
  ELSE
    v_tax := _tape_tax(it.property_id, v_sub, greatest(v_nights, 0), it.adults, it.children);
    v_new_total := v_sub + (v_tax->>'tax_amount')::numeric + coalesce(it.extras_amount, 0) - coalesce(it.discount_amount, 0);
  END IF;

  -- Disponibilidade do tipo (exclui o próprio item, que já conta nas noites
  -- antigas do tipo antigo). Nunca vira aviso.
  IF v_new_co > v_new_ci AND (v_dates_chg OR v_type_chg) AND it.status IN ('pending', 'assigned', 'in_house')
     AND r.status IN ('tentative', 'confirmed', 'checked_in') THEN
    FOR v_g IN
      SELECT g.d, g.available FROM pms_inventory_grid(it.property_id, v_new_ci, v_new_co - 1) g
       WHERE g.room_type_id = v_new_type ORDER BY g.d
    LOOP
      v_need := CASE WHEN v_type_chg OR v_g.d < it.check_in_date OR v_g.d >= it.check_out_date THEN 1 ELSE 0 END;
      IF v_need = 1 AND v_g.available - 1 < 0 AND NOT v_noavail THEN
        v_noavail := true;
        v_errors := v_errors || jsonb_build_object('code', 'no_availability', 'date', v_g.d,
          'message', format('Sem disponibilidade de %s em %s (%s).', v_rt_new.name, to_char(v_g.d, 'DD/MM'),
                            CASE WHEN v_g.available < 0 THEN 'já vendido acima do inventário' ELSE 'esgotado' END));
      END IF;
    END LOOP;
  END IF;

  -- Folio de quem está hospedado: diárias a lançar/estornar
  IF v_in_house AND v_dates_chg THEN
    v_post := greatest(v_nights - it.nights, 0);
    v_void := greatest(it.nights - v_nights, 0);
  END IF;

  SELECT coalesce(sum(x.total_amount), 0) INTO v_res_total
    FROM reservation_items x WHERE x.reservation_id = r.id AND x.id <> it.id AND x.status <> 'cancelled';
  v_res_total := v_res_total + v_new_total + coalesce(r.extras_amount, 0) - coalesce(r.discount_amount, 0)
                 - (SELECT coalesce(sum(x.extras_amount - x.discount_amount), 0) FROM reservation_items x
                     WHERE x.reservation_id = r.id AND x.status <> 'cancelled');

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(v_errors) = 0,
    'error', v_errors->0->>'code',
    'message', v_errors->0->>'message',
    'errors', v_errors,
    'warnings', v_warnings,
    'item_id', it.id,
    'reservation', jsonb_build_object(
      'id', r.id, 'code', r.confirmation_code, 'status', r.status, 'guest_name', v_guest,
      'channel', r.channel, 'confidential', v_confidential,
      'total_before', CASE WHEN v_confidential THEN NULL ELSE r.total_amount END,
      'total_after', CASE WHEN v_confidential THEN NULL ELSE v_res_total END),
    'changes', jsonb_build_object('room', v_room_chg, 'type', v_type_chg, 'dates', v_dates_chg,
                                  'unassign', v_unassign AND it.room_id IS NOT NULL, 'none', NOT (v_room_chg OR v_type_chg OR v_dates_chg)),
    'before', jsonb_build_object(
      'room_id', it.room_id, 'room_number', v_old_room.number,
      'room_type_id', it.room_type_id, 'room_type_name', v_rt_old.name,
      'check_in', it.check_in_date, 'check_out', it.check_out_date, 'nights', it.nights,
      'subtotal', CASE WHEN v_confidential THEN NULL ELSE it.rate_amount END,
      'tax_amount', CASE WHEN v_confidential THEN NULL ELSE it.tax_amount END,
      'total', CASE WHEN v_confidential THEN NULL ELSE it.total_amount END),
    'after', jsonb_build_object(
      'room_id', v_new_room, 'room_number', v_room.number,
      'room_type_id', v_new_type, 'room_type_name', v_rt_new.name,
      'check_in', v_new_ci, 'check_out', v_new_co, 'nights', v_nights,
      'subtotal', CASE WHEN v_confidential THEN NULL ELSE v_sub END,
      'tax_amount', CASE WHEN v_confidential THEN NULL ELSE (v_tax->>'tax_amount')::numeric END,
      'total', CASE WHEN v_confidential THEN NULL ELSE v_new_total END,
      'nightly', CASE WHEN v_confidential THEN '[]'::jsonb ELSE v_nightly END),
    'diff', CASE WHEN v_confidential THEN NULL ELSE v_new_total - it.total_amount END,
    'reprice', v_reprice,
    'can_reprice', NOT v_in_house AND (v_dates_chg OR v_type_chg),
    'reprice_total', CASE WHEN v_confidential OR v_in_house THEN NULL
                          ELSE v_full_sub + (v_full_tax->>'tax_amount')::numeric
                               + coalesce(it.extras_amount, 0) - coalesce(it.discount_amount, 0) END,
    'override', v_override,
    'folio', jsonb_build_object('post_nights', v_post, 'void_nights', v_void),
    'taxes', v_tax,
    '_internal', jsonb_build_object('total', v_new_total, 'sub', v_sub, 'tax', (v_tax->>'tax_amount')::numeric,
                                    'nightly', v_nightly)
  );
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 2. RPCs públicas
-- ═════════════════════════════════════════════════════════════════════

-- Tudo que o mapa desenha numa chamada. p_days entre 1 e 62.
CREATE OR REPLACE FUNCTION tape_chart_grid(p_property_id text, p_from date, p_days integer DEFAULT 14)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role   text := user_role_for(p_property_id);
  v_from   date := coalesce(p_from, pms_hotel_today(p_property_id));
  v_days   integer := least(greatest(coalesce(p_days, 14), 1), 62);
  v_to     date;
  v_hide   boolean;
  v_types  jsonb;
  v_rooms  jsonb;
  v_blocks jsonb;
  v_items  jsonb;
  v_avail  jsonb;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_to := v_from + v_days;          -- exclusivo
  v_hide := v_role NOT IN ('owner', 'manager');

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', rt.id, 'code', rt.code, 'name', rt.name,
           'max_adults', rt.max_adults, 'max_children', rt.max_children, 'max_occupancy', rt.max_occupancy,
           'default_price', rt.default_price) ORDER BY rt.display_order, rt.code), '[]'::jsonb)
    INTO v_types
    FROM room_types rt WHERE rt.property_id = p_property_id AND rt.active;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', ro.id, 'number', ro.number, 'floor', ro.floor, 'room_type_id', ro.room_type_id,
           'status', ro.status, 'housekeeping_status', ro.housekeeping_status) ORDER BY ro.number), '[]'::jsonb)
    INTO v_rooms
    FROM rooms ro WHERE ro.property_id = p_property_id AND ro.active;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'room_id', b.room_id, 'start_date', b.start_date, 'end_date', b.end_date,
           'kind', b.kind, 'reason', b.reason) ORDER BY b.start_date), '[]'::jsonb)
    INTO v_blocks
    FROM room_blocks b
   WHERE b.property_id = p_property_id AND b.status = 'active'
     AND b.start_date < v_to AND b.end_date >= v_from;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', ri.id, 'reservation_id', r.id, 'code', r.confirmation_code,
           'status', r.status, 'item_status', ri.status, 'channel', r.channel,
           'room_id', ri.room_id, 'room_type_id', ri.room_type_id,
           'check_in', ri.check_in_date, 'check_out', ri.check_out_date, 'nights', ri.nights,
           'adults', ri.adults, 'children', ri.children,
           'guest_name', CASE WHEN g.is_incognito THEN 'Hóspede reservado' ELSE coalesce(g.full_name, 'Sem hóspede') END,
           'vip', coalesce(g.is_habitue, false),
           'confidential', coalesce(r.confidential_rate, false),
           'total', CASE WHEN coalesce(r.confidential_rate, false) AND v_hide THEN NULL ELSE ri.total_amount END,
           'balance', CASE WHEN coalesce(r.confidential_rate, false) AND v_hide THEN NULL ELSE f.balance END,
           'payment_status', r.payment_status,
           'group', (SELECT count(*) FROM reservation_items x WHERE x.reservation_id = r.id AND x.status <> 'cancelled') > 1,
           'arrival_time', to_char(r.arrival_time_estimate, 'HH24:MI'),
           'has_requests', nullif(trim(coalesce(r.special_requests, '')), '') IS NOT NULL
         ) ORDER BY ri.check_in_date, r.confirmation_code), '[]'::jsonb)
    INTO v_items
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
    LEFT JOIN LATERAL (
      SELECT greatest(r.total_amount, coalesce(sum(fo.total_charges), 0)) - coalesce(sum(fo.total_payments), 0) AS balance
        FROM folios fo WHERE fo.reservation_id = r.id AND fo.status <> 'voided'
    ) f ON true
   WHERE ri.property_id = p_property_id
     AND ri.check_in_date < v_to AND ri.check_out_date > v_from
     AND ri.status <> 'cancelled'
     AND r.status NOT IN ('cancelled', 'no_show');

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'room_type_id', g.room_type_id, 'date', g.d, 'total', g.total,
           'out_of_order', g.out_of_order, 'booked', g.booked, 'held', g.held,
           'available', g.available, 'kill_switch', g.kill_switch) ORDER BY g.room_type_id, g.d), '[]'::jsonb)
    INTO v_avail
    FROM pms_inventory_grid(p_property_id, v_from, v_to - 1) g;

  RETURN jsonb_build_object(
    'ok', true,
    'from', v_from, 'to', v_to, 'days', v_days,
    'today', pms_hotel_today(p_property_id),
    'closed_through', night_audit__closed_through(p_property_id),
    'role', v_role,
    'can_edit', v_role IN ('owner', 'manager', 'staff'),
    'can_override', v_role IN ('owner', 'manager'),
    'room_types', v_types, 'rooms', v_rooms, 'blocks', v_blocks,
    'items', v_items, 'availability', v_avail);
END;
$$;

-- Prévia da alteração (sem gravar).
CREATE OR REPLACE FUNCTION tape_chart_quote_change(p_item_id text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pid  text := (SELECT property_id FROM reservation_items WHERE id = p_item_id);
  v_role text;
  v_plan jsonb;
BEGIN
  IF v_pid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found', 'message', 'Reserva não encontrada.');
  END IF;
  v_role := user_role_for(v_pid);
  IF NOT sec_is_trusted_backend() AND (v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_plan := _tape_plan_change(p_item_id, p_payload, v_role, false);
  RETURN v_plan - '_internal';
END;
$$;

-- Aplica a alteração de forma atômica.
--   p_payload: o mesmo da prévia + expected_total (total do item mostrado
--   na confirmação; se a tarifa mudou nesse meio-tempo → quote_changed).
CREATE OR REPLACE FUNCTION tape_chart_apply_change(p_item_id text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pid      text := (SELECT property_id FROM reservation_items WHERE id = p_item_id);
  v_role     text;
  v_actor    text := auth.uid()::text;
  v_plan     jsonb;
  v_int      jsonb;
  it         reservation_items%ROWTYPE;
  r          reservations%ROWTYPE;
  v_new_room text;
  v_new_type text;
  v_ci       date;
  v_co       date;
  v_nights   integer;
  v_in_house boolean;
  v_expected numeric;
  v_folio    text;
  v_fi       folio_items%ROWTYPE;
  v_profile  text := pms_current_profile_id();
  v_posted   integer := 0;
  v_voided   integer := 0;
  v_i        integer;
  v_n        jsonb;
  v_tz       text;
  v_folio_tot jsonb;
BEGIN
  IF v_pid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found', 'message', 'Reserva não encontrada.');
  END IF;
  PERFORM sec_require_role(v_pid, ARRAY['owner', 'manager', 'staff']);
  v_role := coalesce(user_role_for(v_pid), CASE WHEN sec_is_trusted_backend() THEN 'manager' END);

  v_plan := _tape_plan_change(p_item_id, p_payload, v_role, true);
  IF NOT coalesce((v_plan->>'ok')::boolean, false) THEN
    RETURN v_plan - '_internal';
  END IF;
  IF coalesce((v_plan->'changes'->>'none')::boolean, false) THEN
    RETURN (v_plan - '_internal') || jsonb_build_object('unchanged', true);
  END IF;
  v_int := v_plan->'_internal';

  BEGIN
    v_expected := nullif(p_payload->>'expected_total', '')::numeric;
  EXCEPTION WHEN others THEN v_expected := NULL;
  END;
  IF v_expected IS NOT NULL AND abs(v_expected - (v_int->>'total')::numeric) > 0.009 THEN
    RETURN (v_plan - '_internal') || jsonb_build_object('ok', false, 'error', 'quote_changed',
      'message', 'A tarifa mudou desde a prévia. Revise o novo valor e confirme de novo.');
  END IF;

  SELECT * INTO it FROM reservation_items WHERE id = p_item_id;   -- já travado no plano
  SELECT * INTO r FROM reservations WHERE id = it.reservation_id;
  v_in_house := r.status = 'checked_in' OR it.status = 'in_house';
  v_tz := (SELECT timezone FROM hotels WHERE property_id = v_pid);
  v_new_room := v_plan->'after'->>'room_id';
  v_new_type := v_plan->'after'->>'room_type_id';
  v_ci := (v_plan->'after'->>'check_in')::date;
  v_co := (v_plan->'after'->>'check_out')::date;
  v_nights := v_co - v_ci;

  UPDATE reservation_items SET
    room_id           = v_new_room,
    room_type_id      = v_new_type,
    check_in_date     = v_ci,
    check_out_date    = v_co,
    nights            = v_nights,
    rate_amount       = (v_int->>'sub')::numeric,
    tax_amount        = (v_int->>'tax')::numeric,
    total_amount      = (v_int->>'total')::numeric,
    nightly_breakdown = (SELECT coalesce(jsonb_agg(x - 'kept'), '[]'::jsonb) FROM jsonb_array_elements(v_int->'nightly') x),
    status            = CASE WHEN it.status = 'in_house' THEN 'in_house'
                             WHEN v_new_room IS NULL THEN 'pending'
                             ELSE 'assigned' END
  WHERE id = it.id;

  -- Reserva: datas = envelope dos itens ativos; totais = soma dos itens.
  UPDATE reservations rr SET
    check_in_date   = a.ci,
    check_out_date  = a.co,
    nights          = a.co - a.ci,
    subtotal_amount = a.sub,
    tax_amount      = a.tax,
    total_amount    = a.sub + a.tax + coalesce(rr.extras_amount, 0) - coalesce(rr.discount_amount, 0),
    updated_at      = now()
  FROM (
    SELECT min(x.check_in_date) AS ci, max(x.check_out_date) AS co,
           sum(x.rate_amount) AS sub, sum(x.tax_amount) AS tax
      FROM reservation_items x WHERE x.reservation_id = r.id AND x.status <> 'cancelled'
  ) a
  WHERE rr.id = r.id;

  -- Status dos quartos (mesma regra de move_reservation_room, 030)
  IF (v_plan->'changes'->>'room')::boolean THEN
    IF v_new_room IS NOT NULL THEN
      IF v_in_house THEN
        UPDATE rooms SET status = 'occupied', updated_at = now() WHERE id = v_new_room;
      ELSIF v_ci <= pms_hotel_today(v_pid) THEN
        UPDATE rooms SET status = 'reserved', updated_at = now()
         WHERE id = v_new_room AND status = 'available';
      END IF;
    END IF;
    IF it.room_id IS NOT NULL THEN
      IF v_in_house THEN
        UPDATE rooms SET status = 'cleaning', housekeeping_status = 'dirty', updated_at = now() WHERE id = it.room_id;
        INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
        VALUES ('room.status_changed', 'operations', v_pid, v_actor, 'room', it.room_id,
                jsonb_build_object('status', 'cleaning', 'reason', 'reservation_moved', 'via', 'tape_chart'));
      ELSIF pms_release_room_if_free(it.room_id) THEN
        INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
        VALUES ('room.status_changed', 'operations', v_pid, v_actor, 'room', it.room_id,
                jsonb_build_object('status', 'available', 'reason', 'reservation_moved', 'via', 'tape_chart'));
      END IF;
    END IF;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('room.assigned', 'operations', v_pid, v_actor, 'reservation_item', it.id,
            jsonb_build_object('reservationId', r.id, 'oldRoomId', it.room_id, 'newRoomId', v_new_room,
                               'oldRoomTypeId', it.room_type_id, 'newRoomTypeId', v_new_type, 'via', 'tape_chart'));
  END IF;

  -- Hospedado: diárias novas entram no folio; noites removidas são estornadas.
  IF v_in_house AND (v_plan->'changes'->>'dates')::boolean THEN
    SELECT id INTO v_folio FROM folios
     WHERE reservation_id = r.id AND status = 'open'
     ORDER BY (reservation_item_id IS NOT DISTINCT FROM it.id) DESC, opened_at LIMIT 1;
    IF v_folio IS NOT NULL THEN
      FOR v_fi IN
        SELECT fi.* FROM folio_items fi
          JOIN folios fo ON fo.id = fi.folio_id
         WHERE fo.reservation_id = r.id AND fi.kind = 'room' AND NOT fi.voided
           AND fi.metadata ? 'nightIndex' AND (fi.metadata->>'nightIndex')::int > v_nights
           AND (fi.metadata->>'itemId' = it.id
                OR (NOT fi.metadata ? 'itemId' AND (fo.reservation_item_id IS NULL OR fo.reservation_item_id = it.id)))
         FOR UPDATE OF fi
      LOOP
        INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                                 quantity, unit_price, amount, tax_amount, fiscal_status, posted_by,
                                 metadata, voids_item_id)
        VALUES ('fi-void-' || replace(gen_random_uuid()::text, '-', ''), v_fi.folio_id, v_pid, 'room', now(),
                'Estorno · ' || v_fi.description || ' · estadia encurtada',
                v_fi.quantity, v_fi.unit_price, -v_fi.amount, -coalesce(v_fi.tax_amount, 0), 'cancelled', v_profile,
                jsonb_build_object('void_of', v_fi.id, 'itemId', it.id, 'via', 'tape_chart'), v_fi.id);
        UPDATE folio_items
           SET voided = true, voided_at = now(), voided_by = v_profile, void_reason = 'Estadia encurtada no mapa',
               metadata = (metadata - 'nightIndex') || jsonb_build_object('voidedNightIndex', metadata->'nightIndex')
         WHERE id = v_fi.id;
        INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
        VALUES ('folio.item_voided', 'operations', v_pid, v_actor, 'folio_item', v_fi.id,
                jsonb_build_object('folioId', v_fi.folio_id, 'kind', 'room', 'amount', v_fi.amount,
                                   'reason', 'stay_shortened', 'via', 'tape_chart'));
        v_voided := v_voided + 1;
      END LOOP;
      -- Só as noites novas (índice > noites antigas). pms_post_missing_nightlies
      -- relançaria noites antigas de folios legados sem metadata.nightIndex.
      FOR v_i IN (it.nights + 1) .. v_nights LOOP
        CONTINUE WHEN EXISTS (
          SELECT 1 FROM folio_items fi JOIN folios fo ON fo.id = fi.folio_id
           WHERE fo.reservation_id = r.id AND fi.kind = 'room' AND NOT fi.voided
             AND fi.metadata->>'nightIndex' = v_i::text
             AND (fi.metadata->>'itemId' = it.id
                  OR (NOT fi.metadata ? 'itemId' AND (fo.reservation_item_id IS NULL OR fo.reservation_item_id = it.id))));
        v_n := (v_int->'nightly'->(v_i - 1));
        INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                                 quantity, unit_price, amount, tax_amount, fiscal_status, posted_by, metadata)
        VALUES ('fi-' || replace(gen_random_uuid()::text, '-', ''), v_folio, v_pid, 'room',
                (v_ci + (v_i - 1))::timestamp AT TIME ZONE coalesce(v_tz, 'America/Sao_Paulo'),
                'Diária ' || v_i || '/' || v_nights || coalesce(' — quarto ' || (SELECT number FROM rooms WHERE id = v_new_room), ''),
                1, coalesce((v_n->>'price')::numeric, 0), coalesce((v_n->>'price')::numeric, 0),
                coalesce((v_n->>'taxes')::numeric, 0), 'not_applicable', v_profile,
                jsonb_build_object('nightIndex', v_i, 'itemId', it.id, 'via', 'tape_chart'));
        v_posted := v_posted + 1;
      END LOOP;
      FOR v_folio IN SELECT id FROM folios WHERE reservation_id = r.id AND status = 'open' LOOP
        v_folio_tot := pms_recompute_folio_totals(v_folio);
      END LOOP;
    END IF;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('reservation.updated', 'operations', v_pid, v_actor, 'reservation', r.id,
          jsonb_build_object(
            'via', 'tape_chart', 'itemId', it.id,
            'changes', v_plan->'changes',
            'before', (v_plan->'before') - 'subtotal' - 'tax_amount',
            'after', (v_plan->'after') - 'nightly' - 'subtotal' - 'tax_amount',
            'checkInDate', v_ci, 'checkOutDate', v_co, 'nights', v_nights,
            'diff', (v_int->>'total')::numeric - it.total_amount,
            'reprice', v_plan->'reprice', 'override', v_plan->'override',
            'postedNights', v_posted, 'voidedNights', v_voided,
            'newTotal', (SELECT total_amount FROM reservations WHERE id = r.id)));

  RETURN (v_plan - '_internal') || jsonb_build_object(
    'ok', true, 'applied', true,
    'folio', jsonb_build_object('post_nights', v_posted, 'void_nights', v_voided),
    'reservation', (v_plan->'reservation') || jsonb_build_object(
      'total_after', CASE WHEN (v_plan->'reservation'->>'confidential')::boolean THEN NULL
                          ELSE (SELECT total_amount FROM reservations WHERE id = r.id) END));
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 3. Grants
-- ═════════════════════════════════════════════════════════════════════

REVOKE ALL ON FUNCTION _tape_tax(text, numeric, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _tape_plan_change(text, jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tape_chart_grid(text, date, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION tape_chart_quote_change(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION tape_chart_apply_change(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tape_chart_grid(text, date, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION tape_chart_quote_change(text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION tape_chart_apply_change(text, jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION tape_chart_grid(text, date, integer) IS
  'Mapa de reservas: quartos, bloqueios, itens, disponibilidade e travas da janela (migration 124).';
COMMENT ON FUNCTION tape_chart_quote_change(text, jsonb) IS
  'Prévia de troca de quarto/tipo, mudança de datas e extensão no mapa, com diferença de valor (migration 124).';
COMMENT ON FUNCTION tape_chart_apply_change(text, jsonb) IS
  'Aplica a alteração do mapa de forma atômica: inventário travado, diárias, folio e event_log (migration 124).';

-- ═════════════════════════════════════════════════════════════════════
-- 4. Seed · mapa com conteúdo (hc-demo-01)
-- ═════════════════════════════════════════════════════════════════════
-- Hóspedes, 6 reservas com quarto em canais/status diferentes, um sinal
-- pago (saldo parcial) e dois bloqueios datados (manutenção e uso do
-- proprietário). Datas relativas à data do hotel; cada reserva só entra
-- se o quarto escolhido estiver livre nas datas (o EXCLUDE da 030 não
-- pode falhar no deploy).

INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number, guest_category)
SELECT v.id, 'hc-demo-01', v.name, v.email, v.phone, 'cpf', v.doc, 'particular'
  FROM (VALUES
    ('hg-s124-renata',  'Renata Albuquerque Prado', 'renata.prado@gmail.com',     '+55 21 99831-4410', '318.552.907-41'),
    ('hg-s124-thiago',  'Thiago Moreira Castro',    'thiago.castro@outlook.com',  '+55 11 98702-1185', '642.019.338-50'),
    ('hg-s124-camila',  'Camila Nogueira Freitas',  'camila.freitas@yahoo.com.br','+55 31 99145-7023', '205.887.461-02'),
    ('hg-s124-eduardo', 'Eduardo Sampaio Rocha',    'edu.rocha@itau-unibanco.com.br', '+55 11 97411-6390', '771.430.256-88'),
    ('hg-s124-luiza',   'Luíza Fonseca Barreto',    'luiza.barreto@globo.com',    '+55 21 98120-5547', '459.306.172-35'),
    ('hg-s124-marcelo', 'Marcelo Antunes Viana',    'marcelo.viana@magazineluiza.com.br', '+55 16 99633-0821', '583.214.690-17')
  ) AS v(id, name, email, phone, doc)
 WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_today date := pms_hotel_today('hc-demo-01');
  s       record;
  v_room  text;
  v_price numeric;
  v_bd    jsonb;
  v_n     integer;
  v_code  text;
  v_tax   numeric;
  v_dep   numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01') THEN RETURN; END IF;

  FOR s IN SELECT * FROM (VALUES
      -- id, hóspede, tipo, chegada (+dias), noites, canal, status, preço/noite, sinal (-1 = pré-pago total)
      ('s124-renata',  'hg-s124-renata',  'rt-ste', 2, 3, 'booking_com', 'confirmed', 890.00, 0.00),
      ('s124-thiago',  'hg-s124-thiago',  'rt-std', 1, 2, 'airbnb',      'confirmed', 420.00, -1),
      ('s124-camila',  'hg-s124-camila',  'rt-dlx', 3, 4, 'direct',      'confirmed', 610.00, 732.00),
      ('s124-eduardo', 'hg-s124-eduardo', 'rt-std', 5, 2, 'expedia',     'tentative', 435.00, 0.00),
      ('s124-luiza',   'hg-s124-luiza',   'rt-dlx', 7, 3, 'whatsapp',    'confirmed', 640.00, 0.00),
      ('s124-marcelo', 'hg-s124-marcelo', 'rt-std', 8, 5, 'phone',       'confirmed', 410.00, 615.00)
    ) AS t(id, guest, rtype, off, nights, channel, status, price, deposit)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM reservations WHERE id = 'res-' || s.id);
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM hotel_guests WHERE id = s.guest);
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM room_types WHERE id = s.rtype AND property_id = 'hc-demo-01');

    SELECT ro.id INTO v_room FROM rooms ro
     WHERE ro.property_id = 'hc-demo-01' AND ro.room_type_id = s.rtype AND ro.active
       AND ro.status NOT IN ('maintenance', 'out_of_order')
       AND NOT EXISTS (SELECT 1 FROM reservation_items ri
                        WHERE ri.room_id = ro.id AND ri.status NOT IN ('cancelled', 'checked_out')
                          AND ri.check_in_date < v_today + s.off + s.nights AND ri.check_out_date > v_today + s.off)
       AND NOT EXISTS (SELECT 1 FROM room_blocks b
                        WHERE b.room_id = ro.id AND b.status = 'active'
                          AND b.start_date < v_today + s.off + s.nights AND b.end_date >= v_today + s.off)
     ORDER BY ro.number LIMIT 1;
    IF v_room IS NULL THEN
      RAISE NOTICE '124: sem quarto % livre para %; ignorado', s.rtype, s.id;
      CONTINUE;
    END IF;

    v_n := s.nights;
    v_price := s.price * v_n;
    v_tax := (_tape_tax('hc-demo-01', v_price, v_n, 2, 0)->>'tax_amount')::numeric;
    v_dep := CASE WHEN s.deposit < 0 THEN v_price + v_tax ELSE s.deposit END;
    SELECT jsonb_agg(jsonb_build_object('date', to_char(v_today + s.off + g, 'YYYY-MM-DD'),
                                        'price', s.price, 'base_price', s.price, 'taxes', 0) ORDER BY g)
      INTO v_bd FROM generate_series(0, v_n - 1) g;
    v_code := pms_next_confirmation_code('hc-demo-01');

    INSERT INTO reservations (id, property_id, confirmation_code, channel, status, primary_guest_id,
                              check_in_date, check_out_date, nights, adults, children, currency,
                              subtotal_amount, tax_amount, total_amount, payment_status, source_metadata, source_category,
                              confirmed_at, created_at)
    VALUES ('res-' || s.id, 'hc-demo-01', v_code, s.channel, s.status, s.guest,
            v_today + s.off, v_today + s.off + v_n, v_n, 2, 0, 'BRL', v_price, v_tax, v_price + v_tax,
            CASE WHEN v_dep >= v_price + v_tax THEN 'paid' WHEN v_dep > 0 THEN 'partial' ELSE 'unpaid' END,
            '{"via":"seed","seed":"124"}'::jsonb,
            CASE WHEN s.channel IN ('booking_com', 'airbnb', 'expedia') THEN 'ota' ELSE 'direct' END,
            CASE WHEN s.status = 'confirmed' THEN now() - interval '6 days' END, now() - interval '6 days')
    ON CONFLICT DO NOTHING;

    INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                   check_in_date, check_out_date, nights, adults, children,
                                   rate_amount, tax_amount, total_amount, nightly_breakdown, status, created_at)
    VALUES ('ri-' || s.id, 'res-' || s.id, 'hc-demo-01', s.rtype, v_room,
            (SELECT id FROM rate_plans WHERE property_id = 'hc-demo-01' AND active ORDER BY display_order, created_at LIMIT 1),
            v_today + s.off, v_today + s.off + v_n, v_n, 2, 0, v_price, v_tax, v_price + v_tax, v_bd, 'assigned', now() - interval '6 days')
    ON CONFLICT DO NOTHING;

    INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
    VALUES ('gs-' || s.id, s.guest, 'ri-' || s.id, 'hc-demo-01', true)
    ON CONFLICT DO NOTHING;

    INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id, status, currency,
                        total_charges, total_payments, balance, opened_at)
    VALUES ('fo-' || s.id, 'hc-demo-01', 'res-' || s.id, 'ri-' || s.id, s.guest, 'open', 'BRL', 0, 0, 0,
            now() - interval '6 days')
    ON CONFLICT DO NOTHING;

    IF v_dep > 0 THEN
      INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                               quantity, unit_price, amount, tax_amount, payment_method, fiscal_status, metadata)
      VALUES ('fi-' || s.id || '-sinal', 'fo-' || s.id, 'hc-demo-01', 'payment', now(),
              CASE WHEN s.channel = 'airbnb' THEN 'Pré-pago pela OTA' ELSE 'Sinal via Pix' END,
              1, -v_dep, -v_dep, 0,
              CASE WHEN s.channel = 'airbnb' THEN 'ota_prepaid' ELSE 'pix' END, 'not_applicable',
              '{"seed":"124"}'::jsonb)
      ON CONFLICT DO NOTHING;
      PERFORM pms_recompute_folio_totals('fo-' || s.id);
    END IF;

    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('reservation.created', 'operations', 'hc-demo-01', NULL, 'reservation', 'res-' || s.id,
            jsonb_build_object('confirmationCode', v_code, 'channel', s.channel, 'via', 'seed_124'));
  END LOOP;

  -- Bloqueios datados: Deluxe em manutenção (ar-condicionado) e Suíte para
  -- uso do proprietário. Só se não houver reserva ativa no período.
  INSERT INTO room_blocks (id, property_id, room_id, start_date, end_date, kind, reason, notes, status)
  SELECT 'rb-s124-' || v.tag, 'hc-demo-01', ro.id, v_today + v.off, v_today + v.off + v.len - 1, v.kind, v.reason, v.notes, 'active'
    FROM (VALUES
      ('ac',    'rt-dlx', 3,  3, 'maintenance', 'Troca do ar-condicionado', 'Split Daikin 12.000 BTU · técnico agendado'),
      ('owner', 'rt-ste', 12, 3, 'owner_use',   'Uso do proprietário',      'Família do proprietário · fim de semana')
    ) AS v(tag, rtype, off, len, kind, reason, notes)
    JOIN LATERAL (
      SELECT r2.id FROM rooms r2
       WHERE r2.property_id = 'hc-demo-01' AND r2.room_type_id = v.rtype AND r2.active
         AND NOT EXISTS (SELECT 1 FROM reservation_items ri
                          WHERE ri.room_id = r2.id AND ri.status NOT IN ('cancelled', 'checked_out')
                            AND ri.check_in_date <= v_today + v.off + v.len - 1 AND ri.check_out_date > v_today + v.off)
       ORDER BY (r2.status = 'maintenance') DESC, r2.number DESC LIMIT 1
    ) ro ON true
  ON CONFLICT (id) DO NOTHING;
END
$$;

COMMIT;
