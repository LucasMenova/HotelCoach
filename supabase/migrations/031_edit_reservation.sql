-- Migration 031: edit_reservation RPC.
--
-- Permite alterar datas + hóspedes de uma reserva em tentative ou
-- confirmed. Reservas já checked_in/checked_out/cancelled/no_show
-- não podem ter datas alteradas (são terminais ou exigem fluxos
-- específicos — extensão de estadia futuramente será feature separada).
--
-- Regras:
--   · bloqueia se status NOT IN ('tentative', 'confirmed')
--   · valida check_out > check_in (já no CHECK da tabela, mas erro
--     mais legível antes)
--   · valida adults/children ≤ max_adults/max_children do room_type
--     (evita "pai colocou 4 adultos num Standard")
--   · recalcula nights = check_out - check_in
--   · recalcula nightly_breakdown consultando a tabela rates:
--       - match por (property_id, rate_plan_id, room_type_id, date)
--       - fallback: média do rate_amount anterior distribuída por noite
--   · recalcula subtotal_amount e total_amount (mantém tax/extras/
--     discount existentes — isto é um rename/move; ajustes fiscais
--     ficam pro folio)
--   · se item tem room_id, o EXCLUDE constraint da 030 bloqueia
--     sobreposição (retorna 23P01, cliente traduz pro toast de
--     overbooking)
--   · emite event reservation.updated no event_log
--
-- Depende da migration 030 (pms_assert_property_member). Ordem de
-- aplicação é garantida pelo prefixo numérico.

BEGIN;

CREATE OR REPLACE FUNCTION edit_reservation(
  p_reservation_id text,
  p_check_in_date  date,
  p_check_out_date date,
  p_adults         integer,
  p_children       integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id    text;
  v_status         text;
  v_item_id        text;
  v_item_status    text;
  v_room_id        text;
  v_room_type_id   text;
  v_rate_plan_id   text;
  v_max_adults     integer;
  v_max_children   integer;
  v_old_rate       numeric(14, 2);
  v_old_nights     integer;
  v_new_nights     integer;
  v_new_rate       numeric(14, 2) := 0;
  v_breakdown      jsonb := '[]'::jsonb;
  v_day            date;
  v_price_for_day  numeric(14, 2);
  v_folio_id       text;
  v_folio_status   text;
BEGIN
  IF p_check_out_date <= p_check_in_date THEN
    RAISE EXCEPTION 'check_out_date deve ser posterior a check_in_date'
      USING ERRCODE = '22023';
  END IF;

  IF p_adults < 1 THEN
    RAISE EXCEPTION 'adults deve ser >= 1' USING ERRCODE = '22023';
  END IF;

  IF p_children < 0 THEN
    RAISE EXCEPTION 'children deve ser >= 0' USING ERRCODE = '22023';
  END IF;

  -- Trava a reserva + item pra evitar corrida com check-in concorrente
  SELECT property_id, status
    INTO v_property_id, v_status
    FROM reservations WHERE id = p_reservation_id
    FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status NOT IN ('tentative', 'confirmed') THEN
    RAISE EXCEPTION 'Cannot edit reservation in status %', v_status USING ERRCODE = '22023';
  END IF;

  SELECT id, status, room_id, room_type_id, rate_plan_id, rate_amount, nights
    INTO v_item_id, v_item_status, v_room_id, v_room_type_id, v_rate_plan_id, v_old_rate, v_old_nights
    FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at LIMIT 1
    FOR UPDATE;

  IF v_item_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % has no items', p_reservation_id USING ERRCODE = '22023';
  END IF;

  -- Valida capacidade do room_type
  SELECT max_adults, max_children
    INTO v_max_adults, v_max_children
    FROM room_types WHERE id = v_room_type_id;

  IF v_max_adults IS NULL THEN
    RAISE EXCEPTION 'Room type % not found', v_room_type_id USING ERRCODE = '22023';
  END IF;

  IF p_adults > v_max_adults THEN
    RAISE EXCEPTION 'Tipo de quarto aceita até % adultos (tentativa: %)',
      v_max_adults, p_adults USING ERRCODE = '22023';
  END IF;

  IF p_children > v_max_children THEN
    RAISE EXCEPTION 'Tipo de quarto aceita até % crianças (tentativa: %)',
      v_max_children, p_children USING ERRCODE = '22023';
  END IF;

  v_new_nights := (p_check_out_date - p_check_in_date)::integer;

  -- Recalcula breakdown + rate por noite usando tabela rates
  FOR i IN 0..(v_new_nights - 1) LOOP
    v_day := p_check_in_date + i;

    SELECT price INTO v_price_for_day
      FROM rates
      WHERE property_id = v_property_id
        AND rate_plan_id = v_rate_plan_id
        AND room_type_id = v_room_type_id
        AND date = v_day
      LIMIT 1;

    IF v_price_for_day IS NULL THEN
      -- Fallback: média do rate antigo por noite (sem deixar reserva
      -- sem preço se a tarifa nova não existe ainda)
      v_price_for_day := COALESCE(v_old_rate / NULLIF(v_old_nights, 0), 0);
    END IF;

    v_breakdown := v_breakdown || jsonb_build_object(
      'date', to_char(v_day, 'YYYY-MM-DD'),
      'price', v_price_for_day,
      'taxes', 0
    );

    v_new_rate := v_new_rate + v_price_for_day;
  END LOOP;

  -- Atualiza a reservation (o EXCLUDE constraint em reservation_items
  -- vai checar overlap quando atualizarmos o item com novas datas)
  UPDATE reservations SET
    check_in_date     = p_check_in_date,
    check_out_date    = p_check_out_date,
    nights            = v_new_nights,
    adults            = p_adults,
    children          = p_children,
    subtotal_amount   = v_new_rate,
    total_amount      = v_new_rate + tax_amount + extras_amount - discount_amount
  WHERE id = p_reservation_id;

  -- Atualiza o item. Se tiver room_id, o EXCLUDE constraint roda aqui
  -- e levanta 23P01 se bater com outra reserva do mesmo quarto.
  UPDATE reservation_items SET
    check_in_date     = p_check_in_date,
    check_out_date    = p_check_out_date,
    nights            = v_new_nights,
    adults            = p_adults,
    children          = p_children,
    rate_amount       = v_new_rate,
    total_amount      = v_new_rate + tax_amount + extras_amount - discount_amount,
    nightly_breakdown = v_breakdown
  WHERE id = v_item_id;

  -- Folio ainda não tem diárias postadas (estamos em tentative/confirmed),
  -- mas totais podem refletir pré-pagamento — deixamos como estão e
  -- pms_recompute_folio_totals cuidaria do resto se for chamado. Aqui só
  -- tocamos em charges/payments se houver cobrança já postada (extremely
  -- raro em tentative/confirmed). Skip — o próximo check-in vai postar
  -- diárias corretas.

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.updated', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object(
            'checkInDate', p_check_in_date,
            'checkOutDate', p_check_out_date,
            'nights', v_new_nights,
            'adults', p_adults,
            'children', p_children,
            'newTotal', v_new_rate
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'itemId', v_item_id,
    'nights', v_new_nights,
    'newTotal', v_new_rate
  );
END;
$$;

GRANT EXECUTE ON FUNCTION edit_reservation(text, date, date, integer, integer)
  TO authenticated;

COMMIT;
