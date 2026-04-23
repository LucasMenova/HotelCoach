-- Migration 033: walk_in_reservation RPC.
--
-- Front desk "walk-in" = hóspede chega sem reserva prévia e queremos
-- alocar um quarto AGORA. Em vez de forçar o usuário a criar reserva,
-- atribuir quarto e rodar check-in em 3 telas, esta RPC faz tudo em
-- uma única transação:
--   1. Cria (ou reusa) o hotel_guest
--   2. Cria reservations(status=checked_in) com confirmation_code novo
--   3. Cria reservation_items(status=in_house, room_id=...) — o EXCLUDE
--      constraint criado na 030 bloqueia overbooking aqui
--   4. Cria folio(status=open)
--   5. Posta diárias via pms_post_missing_nightlies (helper da 030)
--   6. Atualiza room.status='occupied' (housekeeping inalterado)
--   7. Cria guest_stay(is_primary=true)
--   8. Emite eventos de reservation.created/confirmed/checked_in +
--      folio.opened + folio.charge_posted (1 por noite postada)
--
-- Regras:
--   · caller deve ser membro do property (assert igual aos outros RPCs)
--   · room deve existir no mesmo property, estar active e não estar
--     em maintenance/out_of_order
--   · se p_guest_id foi passado, valida que o guest existe no mesmo
--     property; senão cria um guest novo usando p_guest_full_name +
--     campos opcionais
--   · confirmation_code = próximo HC sequencial (zero-padded)
--
-- Depende de pms_assert_property_member e pms_post_missing_nightlies
-- (migration 030).

BEGIN;

CREATE OR REPLACE FUNCTION walk_in_reservation(
  p_property_id     text,
  p_room_id         text,
  p_guest_id        text,       -- null = criar novo guest
  p_guest_full_name text,       -- obrigatório se p_guest_id é null
  p_guest_document  text,       -- opcional (se guest novo)
  p_guest_doc_type  text,       -- opcional (se guest novo)
  p_guest_email     text,       -- opcional (se guest novo)
  p_guest_phone     text,       -- opcional (se guest novo)
  p_check_in_date   date,
  p_check_out_date  date,
  p_adults          integer,
  p_children        integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room_property   text;
  v_room_type_id    text;
  v_room_active     boolean;
  v_room_status     text;
  v_max_adults      integer;
  v_max_children    integer;
  v_guest_id        text;
  v_guest_property  text;
  v_reservation_id  text;
  v_item_id         text;
  v_folio_id        text;
  v_stay_id         text;
  v_confirmation    text;
  v_next_seq        integer;
  v_nights          integer;
  v_rate_plan_id    text;
  v_rate_amount     numeric(14, 2) := 0;
  v_breakdown       jsonb := '[]'::jsonb;
  v_day             date;
  v_price_for_day   numeric(14, 2);
  v_i               integer;
  v_posted_nights   integer;
  v_added_charges   numeric(14, 2);
BEGIN
  -- Validação básica de parâmetros
  IF p_property_id IS NULL OR p_room_id IS NULL THEN
    RAISE EXCEPTION 'property_id and room_id are required'
      USING ERRCODE = '22023';
  END IF;

  IF p_check_out_date <= p_check_in_date THEN
    RAISE EXCEPTION 'check_out_date must be after check_in_date'
      USING ERRCODE = '22023';
  END IF;

  IF p_adults < 1 THEN
    RAISE EXCEPTION 'adults must be >= 1' USING ERRCODE = '22023';
  END IF;

  IF p_children < 0 THEN
    RAISE EXCEPTION 'children must be >= 0' USING ERRCODE = '22023';
  END IF;

  -- Gate: chamador é membro do property
  PERFORM pms_assert_property_member(p_property_id);

  -- Valida room: existe no mesmo property, está ativo, não está
  -- em maintenance/out_of_order. Trava pra evitar corrida com
  -- move_reservation_room concorrente.
  SELECT property_id, room_type_id, active, status
    INTO v_room_property, v_room_type_id, v_room_active, v_room_status
    FROM rooms WHERE id = p_room_id
    FOR UPDATE;

  IF v_room_property IS NULL THEN
    RAISE EXCEPTION 'Room % not found', p_room_id USING ERRCODE = '22023';
  END IF;

  IF v_room_property <> p_property_id THEN
    RAISE EXCEPTION 'Room % belongs to a different property', p_room_id
      USING ERRCODE = '22023';
  END IF;

  IF NOT v_room_active THEN
    RAISE EXCEPTION 'Room % is not active', p_room_id USING ERRCODE = '22023';
  END IF;

  IF v_room_status IN ('maintenance', 'out_of_order') THEN
    RAISE EXCEPTION 'Room % is % and cannot accept a walk-in',
      p_room_id, v_room_status USING ERRCODE = '22023';
  END IF;

  -- Valida ocupação contra capacidade do room_type
  SELECT max_adults, max_children
    INTO v_max_adults, v_max_children
    FROM room_types WHERE id = v_room_type_id;

  IF p_adults > v_max_adults THEN
    RAISE EXCEPTION 'Room type accepts up to % adults (got %)',
      v_max_adults, p_adults USING ERRCODE = '22023';
  END IF;

  IF p_children > v_max_children THEN
    RAISE EXCEPTION 'Room type accepts up to % children (got %)',
      v_max_children, p_children USING ERRCODE = '22023';
  END IF;

  -- Guest: reusar ou criar
  IF p_guest_id IS NOT NULL THEN
    SELECT property_id INTO v_guest_property
      FROM hotel_guests WHERE id = p_guest_id;

    IF v_guest_property IS NULL THEN
      RAISE EXCEPTION 'Guest % not found', p_guest_id USING ERRCODE = '22023';
    END IF;

    IF v_guest_property <> p_property_id THEN
      RAISE EXCEPTION 'Guest belongs to different property'
        USING ERRCODE = '22023';
    END IF;

    v_guest_id := p_guest_id;
  ELSE
    IF p_guest_full_name IS NULL OR trim(p_guest_full_name) = '' THEN
      RAISE EXCEPTION 'guest_full_name is required when guest_id is null'
        USING ERRCODE = '22023';
    END IF;

    v_guest_id := 'hg-' || replace(gen_random_uuid()::text, '-', '');

    INSERT INTO hotel_guests(
      id, property_id, full_name,
      document_type, document_number,
      email, phone
    ) VALUES (
      v_guest_id, p_property_id, trim(p_guest_full_name),
      NULLIF(p_guest_doc_type, ''), NULLIF(p_guest_document, ''),
      NULLIF(p_guest_email, ''), NULLIF(p_guest_phone, '')
    );
  END IF;

  -- Próximo confirmation_code HC sequencial (4 dígitos min).
  -- Se não há nenhum HC* ainda, começa em HC0001.
  SELECT COALESCE(
           MAX(CAST(substring(confirmation_code FROM 3) AS integer)),
           0
         ) + 1
    INTO v_next_seq
    FROM reservations
    WHERE property_id = p_property_id
      AND confirmation_code ~ '^HC[0-9]+$';

  v_confirmation := 'HC' || lpad(v_next_seq::text, 4, '0');

  v_nights := (p_check_out_date - p_check_in_date)::integer;
  v_reservation_id := 'res-' || replace(gen_random_uuid()::text, '-', '');
  v_item_id := v_reservation_id || '-item';
  v_folio_id := 'fo-' || replace(gen_random_uuid()::text, '-', '');

  -- Rate plan: pega o default do property (primeiro ativo), se existir.
  -- Se não houver, fica null e o item usa rate_amount=0 (manager ajusta
  -- manualmente). Não trava o walk-in.
  SELECT id INTO v_rate_plan_id
    FROM rate_plans
    WHERE property_id = p_property_id AND active = true
    ORDER BY display_order, created_at
    LIMIT 1;

  -- Calcula rate/breakdown consultando tabela rates (mesma lógica do
  -- edit_reservation — mantém consistência)
  FOR v_i IN 0..(v_nights - 1) LOOP
    v_day := p_check_in_date + v_i;

    SELECT price INTO v_price_for_day
      FROM rates
      WHERE property_id = p_property_id
        AND rate_plan_id = v_rate_plan_id
        AND room_type_id = v_room_type_id
        AND date = v_day
      LIMIT 1;

    IF v_price_for_day IS NULL THEN
      -- Fallback: default_price do room_type
      SELECT COALESCE(default_price, 0) INTO v_price_for_day
        FROM room_types WHERE id = v_room_type_id;
    END IF;

    v_breakdown := v_breakdown || jsonb_build_object(
      'date', to_char(v_day, 'YYYY-MM-DD'),
      'price', v_price_for_day,
      'taxes', 0
    );
    v_rate_amount := v_rate_amount + v_price_for_day;
  END LOOP;

  -- Reservation (já em checked_in — é walk-in direto)
  INSERT INTO reservations(
    id, property_id, confirmation_code, channel, status,
    primary_guest_id, check_in_date, check_out_date, nights,
    adults, children, currency,
    subtotal_amount, total_amount,
    confirmed_at, checked_in_at
  ) VALUES (
    v_reservation_id, p_property_id, v_confirmation, 'walk_in', 'checked_in',
    v_guest_id, p_check_in_date, p_check_out_date, v_nights,
    p_adults, p_children, 'BRL',
    v_rate_amount, v_rate_amount,
    now(), now()
  );

  -- Reservation item (com room_id preenchido — EXCLUDE constraint roda aqui
  -- e raise 23P01 se outra reserva já ocupar o quarto nessas datas).
  INSERT INTO reservation_items(
    id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
    check_in_date, check_out_date, nights,
    adults, children,
    rate_amount, total_amount, nightly_breakdown,
    status
  ) VALUES (
    v_item_id, v_reservation_id, p_property_id, v_room_type_id, p_room_id, v_rate_plan_id,
    p_check_in_date, p_check_out_date, v_nights,
    p_adults, p_children,
    v_rate_amount, v_rate_amount, v_breakdown,
    'in_house'
  );

  -- Folio (open, primary = o guest do walk-in)
  INSERT INTO folios(
    id, property_id, reservation_id, reservation_item_id,
    primary_guest_id, status, currency,
    total_charges, total_payments, balance,
    opened_at
  ) VALUES (
    v_folio_id, p_property_id, v_reservation_id, v_item_id,
    v_guest_id, 'open', 'BRL',
    0, 0, 0,
    now()
  );

  -- Guest stay (is_primary=true — o walk-in é sempre o titular)
  v_stay_id := v_item_id || '-st-1';
  INSERT INTO guest_stays(
    id, hotel_guest_id, reservation_item_id, property_id,
    is_primary, actual_check_in_at
  ) VALUES (
    v_stay_id, v_guest_id, v_item_id, p_property_id,
    true, now()
  );

  -- Posta as diárias da estadia via helper (já sabe tratar
  -- nightly_breakdown, atualiza totals do folio, emite metadata
  -- com nightIndex pra idempotência futura)
  SELECT posted_nights, added_charges
    INTO v_posted_nights, v_added_charges
    FROM pms_post_missing_nightlies(v_folio_id, v_item_id);

  -- Marca quarto como ocupado (housekeeping mantém — pode ter sido
  -- inspected/clean ou dirty; check-in não deveria mexer nisso)
  UPDATE rooms SET
    status = 'occupied',
    updated_at = now()
  WHERE id = p_room_id;

  -- Eventos (3 de reservation + 1 folio.opened)
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES
    ('reservation.created', 'operations', p_property_id, auth.uid()::text,
     'reservation', v_reservation_id,
     jsonb_build_object(
       'channel', 'walk_in',
       'confirmationCode', v_confirmation,
       'guestId', v_guest_id,
       'roomId', p_room_id,
       'nights', v_nights,
       'totalAmount', v_rate_amount
     )),
    ('reservation.confirmed', 'operations', p_property_id, auth.uid()::text,
     'reservation', v_reservation_id,
     jsonb_build_object('source', 'walk_in')),
    ('reservation.checked_in', 'operations', p_property_id, auth.uid()::text,
     'reservation', v_reservation_id,
     jsonb_build_object(
       'roomId', p_room_id,
       'postedNights', v_posted_nights,
       'source', 'walk_in'
     )),
    ('folio.opened', 'operations', p_property_id, auth.uid()::text,
     'folio', v_folio_id,
     jsonb_build_object(
       'reservationId', v_reservation_id,
       'primaryGuestId', v_guest_id
     ));

  RETURN jsonb_build_object(
    'ok',               true,
    'reservationId',    v_reservation_id,
    'itemId',           v_item_id,
    'folioId',          v_folio_id,
    'guestId',          v_guest_id,
    'confirmationCode', v_confirmation,
    'roomId',           p_room_id,
    'nights',           v_nights,
    'totalAmount',      v_rate_amount,
    'postedNights',     v_posted_nights
  );
END;
$$;

GRANT EXECUTE ON FUNCTION walk_in_reservation(
  text, text, text, text, text, text, text, text,
  date, date, integer, integer
) TO authenticated;

COMMIT;
