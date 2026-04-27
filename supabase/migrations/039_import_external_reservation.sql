-- Migration 039: import_external_reservation RPC.
--
-- Caso de uso: Channel Manager. Booking, Airbnb, Decolar etc. mandam
-- relatório CSV com as reservas que vendemos via canal deles. A gerente
-- importa o CSV no painel; cada linha vira uma chamada desta RPC.
--
-- Idempotente por (channel, external_ref) — se a reserva já foi
-- importada antes, a RPC retorna {duplicate: true} e não duplica.
-- Isso permite re-importar o mesmo CSV (ou um overlap parcial) sem
-- preocupação.
--
-- Comportamento:
--   1. Verifica duplicata em reservations.external_ref (mesmo canal).
--   2. Encontra ou cria hotel_guest:
--      - se p_guest_email não for null e match com hotel_guests.email → reusa
--      - senão cria novo
--   3. Cria reservation com status='confirmed' (canal já confirmou pra
--      gente; staff só precisa atribuir o quarto depois).
--   4. Cria reservation_item com status='pending' (sem room_id —
--      staff atribui no check-in).
--   5. Cria folio status='open'.
--   6. Emite events reservation.created + reservation.confirmed +
--      folio.opened.
--
-- O quarto NÃO é atribuído automaticamente: o sistema deixa o quarto
-- nullável no item, e o gerente atribui via UI quando o hóspede
-- chega. Isso evita conflito com reservas diretas que tem quarto.

BEGIN;

CREATE OR REPLACE FUNCTION import_external_reservation(
  p_property_id        text,
  p_channel            text,                -- 'booking_com' | 'airbnb' | 'expedia' | 'decolar' | etc.
  p_external_ref       text,                -- ID/número da reserva no canal (ex: BC-12345678)
  p_guest_name         text,
  p_guest_email        text,                -- pode ser null
  p_guest_phone        text,                -- pode ser null
  p_check_in_date      date,
  p_check_out_date     date,
  p_adults             integer,
  p_children           integer,
  p_total_amount       numeric,             -- valor já liquidado (ou prepaid)
  p_room_type_code     text                 -- code, não id — RPC resolve
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_id      text;
  v_guest_id         text;
  v_room_type_id     text;
  v_reservation_id   text;
  v_item_id          text;
  v_folio_id         text;
  v_stay_id          text;
  v_confirmation     text;
  v_next_seq         integer;
  v_nights           integer;
  v_rate_plan_id     text;
BEGIN
  -- Validações básicas
  IF p_property_id IS NULL OR p_channel IS NULL OR p_external_ref IS NULL THEN
    RAISE EXCEPTION 'property_id, channel and external_ref are required'
      USING ERRCODE = '22023';
  END IF;
  IF p_check_out_date <= p_check_in_date THEN
    RAISE EXCEPTION 'check_out_date must be after check_in_date'
      USING ERRCODE = '22023';
  END IF;
  IF p_guest_name IS NULL OR trim(p_guest_name) = '' THEN
    RAISE EXCEPTION 'guest_name is required' USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(p_property_id);

  -- 1. Idempotência: já importado?
  SELECT id INTO v_existing_id
    FROM reservations
    WHERE property_id = p_property_id
      AND channel = p_channel
      AND external_ref = p_external_ref
    LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok',            true,
      'duplicate',     true,
      'reservationId', v_existing_id
    );
  END IF;

  -- 2. Resolve room_type_code → id (case-insensitive). Se não achar,
  -- pega o primeiro tipo ativo do property como fallback (gerente
  -- atribui correto depois).
  IF p_room_type_code IS NOT NULL AND trim(p_room_type_code) <> '' THEN
    SELECT id INTO v_room_type_id
      FROM room_types
      WHERE property_id = p_property_id
        AND upper(code) = upper(trim(p_room_type_code))
      LIMIT 1;
  END IF;

  IF v_room_type_id IS NULL THEN
    SELECT id INTO v_room_type_id
      FROM room_types
      WHERE property_id = p_property_id AND active = true
      ORDER BY display_order, created_at
      LIMIT 1;
  END IF;

  IF v_room_type_id IS NULL THEN
    RAISE EXCEPTION 'No room types found for property' USING ERRCODE = '22023';
  END IF;

  -- 3. Match guest por email (se passado) ou cria
  IF p_guest_email IS NOT NULL AND trim(p_guest_email) <> '' THEN
    SELECT id INTO v_guest_id
      FROM hotel_guests
      WHERE property_id = p_property_id
        AND lower(email) = lower(trim(p_guest_email))
      LIMIT 1;
  END IF;

  IF v_guest_id IS NULL THEN
    v_guest_id := 'hg-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO hotel_guests(
      id, property_id, full_name, email, phone
    ) VALUES (
      v_guest_id, p_property_id, trim(p_guest_name),
      NULLIF(trim(p_guest_email), ''),
      NULLIF(trim(p_guest_phone), '')
    );
  END IF;

  -- 4. Default rate plan
  SELECT id INTO v_rate_plan_id
    FROM rate_plans
    WHERE property_id = p_property_id AND active = true
    ORDER BY display_order, created_at
    LIMIT 1;

  -- 5. Confirmation code (DM-prefix conforme migration 036)
  SELECT COALESCE(
           MAX(CAST(substring(confirmation_code FROM 3) AS integer)),
           0
         ) + 1
    INTO v_next_seq
    FROM reservations
    WHERE property_id = p_property_id
      AND confirmation_code ~ '^(HC|DM)[0-9]+$';
  v_confirmation := 'DM' || lpad(v_next_seq::text, 4, '0');

  v_nights := (p_check_out_date - p_check_in_date)::integer;
  v_reservation_id := 'res-' || replace(gen_random_uuid()::text, '-', '');
  v_item_id := v_reservation_id || '-item';
  v_folio_id := 'fo-' || replace(gen_random_uuid()::text, '-', '');

  -- 6. Reservation (status=confirmed; canal já garantiu)
  INSERT INTO reservations(
    id, property_id, confirmation_code, channel, external_ref, status,
    primary_guest_id, check_in_date, check_out_date, nights,
    adults, children, currency,
    subtotal_amount, total_amount,
    confirmed_at, source_metadata
  ) VALUES (
    v_reservation_id, p_property_id, v_confirmation, p_channel, p_external_ref, 'confirmed',
    v_guest_id, p_check_in_date, p_check_out_date, v_nights,
    GREATEST(1, p_adults), GREATEST(0, p_children), 'BRL',
    p_total_amount, p_total_amount,
    now(), jsonb_build_object('imported', true, 'channel', p_channel)
  );

  -- 7. Item sem room_id (staff atribui no check-in)
  INSERT INTO reservation_items(
    id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
    check_in_date, check_out_date, nights,
    adults, children,
    rate_amount, total_amount,
    status
  ) VALUES (
    v_item_id, v_reservation_id, p_property_id, v_room_type_id, NULL, v_rate_plan_id,
    p_check_in_date, p_check_out_date, v_nights,
    GREATEST(1, p_adults), GREATEST(0, p_children),
    p_total_amount, p_total_amount,
    'pending'
  );

  -- 8. Folio open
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

  -- 9. Guest stay
  v_stay_id := v_item_id || '-st-1';
  INSERT INTO guest_stays(
    id, hotel_guest_id, reservation_item_id, property_id, is_primary
  ) VALUES (
    v_stay_id, v_guest_id, v_item_id, p_property_id, true
  );

  -- 10. Events
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES
    ('reservation.created', 'operations', p_property_id, auth.uid()::text,
     'reservation', v_reservation_id,
     jsonb_build_object(
       'channel', p_channel,
       'externalRef', p_external_ref,
       'confirmationCode', v_confirmation,
       'guestId', v_guest_id,
       'roomTypeId', v_room_type_id,
       'imported', true
     )),
    ('reservation.confirmed', 'operations', p_property_id, auth.uid()::text,
     'reservation', v_reservation_id,
     jsonb_build_object('source', p_channel, 'imported', true)),
    ('folio.opened', 'operations', p_property_id, auth.uid()::text,
     'folio', v_folio_id,
     jsonb_build_object('reservationId', v_reservation_id, 'primaryGuestId', v_guest_id));

  RETURN jsonb_build_object(
    'ok',               true,
    'duplicate',        false,
    'reservationId',    v_reservation_id,
    'itemId',           v_item_id,
    'folioId',          v_folio_id,
    'guestId',          v_guest_id,
    'confirmationCode', v_confirmation,
    'nights',           v_nights
  );
END;
$$;

GRANT EXECUTE ON FUNCTION import_external_reservation(
  text, text, text, text, text, text,
  date, date, integer, integer, numeric, text
) TO authenticated;

COMMIT;
