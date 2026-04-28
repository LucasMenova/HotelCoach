-- Migration 051: revert_reservation_to_confirmed
--
-- Permite voltar uma reserva em status 'cancelled' ou 'no_show' pra
-- 'confirmed', preservando guest/folio/items. Útil quando:
--   · cliente cancelou e depois voltou atrás
--   · marcou no-show por engano
--   · cliente apareceu tarde no mesmo dia
--
-- O RPC tenta re-atribuir o quarto original (se ainda livre nas mesmas
-- datas). Se o quarto foi ocupado por outra reserva no meio tempo, deixa
-- room_id=null e o usuário re-atribui via UI.

BEGIN;

CREATE OR REPLACE FUNCTION revert_reservation_to_confirmed(
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_status      text;
  v_item_id     text;
  v_room_id     text;
  v_check_in    date;
  v_check_out   date;
  v_room_still_free boolean := false;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
  FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status NOT IN ('cancelled', 'no_show') THEN
    RAISE EXCEPTION 'Cannot revert reservation status %', v_status USING ERRCODE = '22023';
  END IF;

  -- Pega o item principal e tenta restaurar o quarto original.
  SELECT id, room_id, check_in_date, check_out_date
    INTO v_item_id, v_room_id, v_check_in, v_check_out
  FROM reservation_items
  WHERE reservation_id = p_reservation_id
  ORDER BY created_at LIMIT 1
  FOR UPDATE;

  -- Se tinha room_id antes do cancel, verifica se ainda tá livre.
  -- Sem overlap com OUTRA reserva ativa no período.
  IF v_room_id IS NOT NULL THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM reservation_items ri2
      JOIN reservations r2 ON r2.id = ri2.reservation_id
      WHERE ri2.room_id = v_room_id
        AND ri2.id <> v_item_id
        AND r2.status IN ('confirmed', 'checked_in')
        AND ri2.check_in_date < v_check_out
        AND ri2.check_out_date > v_check_in
    ) INTO v_room_still_free;

    IF NOT v_room_still_free THEN
      v_room_id := NULL;
    END IF;
  END IF;

  -- Limpa marcações de cancel/no_show
  UPDATE reservations
  SET status = 'confirmed',
      cancelled_at = NULL,
      cancelled_reason = NULL,
      updated_at = now()
  WHERE id = p_reservation_id;

  -- Volta items pra status compatível (assigned se room_id válido,
  -- senão pending). Atualiza room_id se foi liberado.
  UPDATE reservation_items
  SET room_id = v_room_id,
      status = CASE WHEN v_room_id IS NOT NULL THEN 'assigned' ELSE 'pending' END,
      updated_at = now()
  WHERE reservation_id = p_reservation_id;

  -- Reabre folio se foi voided (no caso do cancel/no_show)
  UPDATE folios
  SET status = 'open',
      closed_at = NULL,
      updated_at = now()
  WHERE reservation_id = p_reservation_id AND status = 'voided';

  -- Se room_id voltou, marca o quarto como reserved
  IF v_room_id IS NOT NULL THEN
    UPDATE rooms SET status = 'reserved', updated_at = now()
    WHERE id = v_room_id AND status NOT IN ('out_of_order', 'maintenance');
  END IF;

  -- Event log
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.reverted', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object(
            'fromStatus', v_status,
            'roomReassigned', v_room_id IS NOT NULL,
            'roomId', v_room_id
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'fromStatus', v_status,
    'roomReassigned', v_room_id IS NOT NULL,
    'roomId', v_room_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION revert_reservation_to_confirmed(text) TO authenticated;

COMMIT;
