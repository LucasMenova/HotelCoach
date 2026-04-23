-- Migration 032: split_folio RPC.
--
-- Permite dividir um folio aberto em dois — cenário típico:
--   · Viagem corporativa: empresa paga diária, hóspede paga minibar/A&B
--   · Família/casal: titular paga tudo exceto itens do acompanhante
--
-- A RPC move folio_items específicos do folio origem para um folio novo
-- (criado aqui), amarrado à mesma reservation. O novo folio pode ter
-- primary_guest_id diferente (ou NULL, para representar "Empresa" sem
-- hóspede associado).
--
-- Regras:
--   · source folio deve estar em status 'open'
--   · reservation não pode estar cancelled/no_show
--   · novo primary_guest (se passado) precisa pertencer ao mesmo property
--   · folio_item_ids[] não pode ser vazio
--   · folio_item_ids[] não pode ser TODOS os items do folio origem
--     (isso esvaziaria o folio — o usuário deveria renomear/reassign)
--   · todos os items referenciados devem pertencer ao folio origem
--   · recalcula totais dos dois folios do zero (SUM) para garantir
--     consistência mesmo com lançamentos históricos
--   · emite folio.opened (no novo) e folio.split (operação)
--
-- Depende de pms_assert_property_member (migration 030).

BEGIN;

CREATE OR REPLACE FUNCTION split_folio(
  p_source_folio_id       text,
  p_new_primary_guest_id  text,    -- pode ser NULL (empresa sem hóspede)
  p_folio_item_ids        text[]
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id         text;
  v_reservation_id      text;
  v_reservation_item_id text;
  v_source_status       text;
  v_currency            text;
  v_res_status          text;
  v_total_items         integer;
  v_moving_count        integer;
  v_invalid_count       integer;
  v_new_folio_id        text;
  v_guest_property      text;
  v_src_charges         numeric(14, 2);
  v_src_payments        numeric(14, 2);
  v_new_charges         numeric(14, 2);
  v_new_payments        numeric(14, 2);
BEGIN
  IF p_folio_item_ids IS NULL OR array_length(p_folio_item_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'folio_item_ids must not be empty'
      USING ERRCODE = '22023';
  END IF;

  -- Lock folio origem pra evitar corrida com post de cobrança paralelo
  SELECT property_id, reservation_id, reservation_item_id, status, currency
    INTO v_property_id, v_reservation_id, v_reservation_item_id,
         v_source_status, v_currency
    FROM folios
    WHERE id = p_source_folio_id
    FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Folio % not found', p_source_folio_id
      USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_source_status <> 'open' THEN
    RAISE EXCEPTION 'Cannot split folio in status %', v_source_status
      USING ERRCODE = '22023';
  END IF;

  -- Reservation em terminal não deveria ter folio open, mas guarda-corpo
  -- extra não custa nada:
  SELECT status INTO v_res_status
    FROM reservations WHERE id = v_reservation_id;

  IF v_res_status IN ('cancelled', 'no_show') THEN
    RAISE EXCEPTION 'Cannot split folio of % reservation', v_res_status
      USING ERRCODE = '22023';
  END IF;

  -- Valida guest (se passado)
  IF p_new_primary_guest_id IS NOT NULL THEN
    SELECT property_id INTO v_guest_property
      FROM hotel_guests WHERE id = p_new_primary_guest_id;

    IF v_guest_property IS NULL THEN
      RAISE EXCEPTION 'Guest % not found', p_new_primary_guest_id
        USING ERRCODE = '22023';
    END IF;

    IF v_guest_property <> v_property_id THEN
      RAISE EXCEPTION 'Guest belongs to different property'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Valida que TODOS os folio_item_ids pertencem ao folio origem
  SELECT COUNT(*) INTO v_invalid_count
    FROM unnest(p_folio_item_ids) AS fid
    WHERE NOT EXISTS (
      SELECT 1 FROM folio_items
      WHERE id = fid AND folio_id = p_source_folio_id
    );

  IF v_invalid_count > 0 THEN
    RAISE EXCEPTION '% folio item(s) do not belong to source folio',
      v_invalid_count USING ERRCODE = '22023';
  END IF;

  -- Conta items totais no source — se moverem todos, vai esvaziar o folio
  SELECT COUNT(*) INTO v_total_items
    FROM folio_items WHERE folio_id = p_source_folio_id;

  v_moving_count := array_length(p_folio_item_ids, 1);

  IF v_moving_count >= v_total_items THEN
    RAISE EXCEPTION
      'Cannot move all items — would leave source folio empty (total=%, moving=%)',
      v_total_items, v_moving_count USING ERRCODE = '22023';
  END IF;

  -- Cria folio novo (mesma reservation, mesmo reservation_item_id pra
  -- manter o vínculo com a estadia original — o split é sobre billing,
  -- não sobre a unidade física)
  v_new_folio_id := 'fo-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO folios(
    id, property_id, reservation_id, reservation_item_id,
    primary_guest_id, status, currency,
    total_charges, total_payments, balance,
    opened_at
  ) VALUES (
    v_new_folio_id, v_property_id, v_reservation_id, v_reservation_item_id,
    p_new_primary_guest_id, 'open', v_currency,
    0, 0, 0,
    now()
  );

  -- Move os items selecionados pro folio novo
  UPDATE folio_items
    SET folio_id = v_new_folio_id
    WHERE id = ANY(p_folio_item_ids)
      AND folio_id = p_source_folio_id;

  -- Recalcula totais do zero (SUM sobre os items que sobraram / chegaram)
  -- Semântica do `amount` em folio_items:
  --   · kinds de charge (room/tax/extra/service/minibar/food_beverage/
  --     laundry/discount/adjustment): soma em total_charges com sinal
  --     (discount é -abs, adjustment pode ser ±)
  --   · payment/refund: amount já vem com sinal (payment=-abs, refund=+abs).
  --     total_payments é o "dinheiro que entrou líquido" → -amount.
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE kind NOT IN ('payment', 'refund')), 0),
    COALESCE(-SUM(amount) FILTER (WHERE kind IN ('payment', 'refund')), 0)
    INTO v_src_charges, v_src_payments
    FROM folio_items
    WHERE folio_id = p_source_folio_id;

  UPDATE folios SET
    total_charges  = v_src_charges,
    total_payments = v_src_payments,
    balance        = v_src_charges - v_src_payments,
    updated_at     = now()
    WHERE id = p_source_folio_id;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE kind NOT IN ('payment', 'refund')), 0),
    COALESCE(-SUM(amount) FILTER (WHERE kind IN ('payment', 'refund')), 0)
    INTO v_new_charges, v_new_payments
    FROM folio_items
    WHERE folio_id = v_new_folio_id;

  UPDATE folios SET
    total_charges  = v_new_charges,
    total_payments = v_new_payments,
    balance        = v_new_charges - v_new_payments,
    updated_at     = now()
    WHERE id = v_new_folio_id;

  -- Eventos: folio.opened (novo folio) e folio.split (operação semântica)
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES
    ('folio.opened', 'operations', v_property_id, auth.uid()::text,
     'folio', v_new_folio_id,
     jsonb_build_object(
       'reservationId',    v_reservation_id,
       'primaryGuestId',   p_new_primary_guest_id,
       'splitFrom',        p_source_folio_id
     )),
    ('folio.split', 'operations', v_property_id, auth.uid()::text,
     'folio', p_source_folio_id,
     jsonb_build_object(
       'sourceFolioId',     p_source_folio_id,
       'newFolioId',        v_new_folio_id,
       'newPrimaryGuestId', p_new_primary_guest_id,
       'movedItemIds',      p_folio_item_ids,
       'movedCount',        v_moving_count,
       'sourceBalance',     v_src_charges - v_src_payments,
       'newBalance',        v_new_charges - v_new_payments
     ));

  RETURN jsonb_build_object(
    'ok',              true,
    'sourceFolioId',   p_source_folio_id,
    'newFolioId',      v_new_folio_id,
    'movedItemCount',  v_moving_count,
    'sourceBalance',   v_src_charges - v_src_payments,
    'newBalance',      v_new_charges - v_new_payments
  );
END;
$$;

GRANT EXECUTE ON FUNCTION split_folio(text, text, text[])
  TO authenticated;

COMMIT;
