-- ═══════════════════════════════════════════════════════════════════════
-- Domus Short Stay · Migration 003 — SS-1: sync + normalização de fontes
-- ═══════════════════════════════════════════════════════════════════════
--
-- Objetivo: QUALQUER fonte de reserva (manual, Stays, PMS…) entra pelo mesmo
-- caminho e produz os MESMOS eventos internos. O dispatcher (TS) chama
-- sync_stay() por CanonicalStay; sync_stay decide created/updated e dispara
-- as transições de ciclo (checked_in / checked_out / cancelled).
--
-- Refatora o checkout: os EFEITOS de checkout (marcar dirty + emitir
-- stay.checked_out) passam pra um interno _apply_checkout(), reusado tanto
-- pelo checkout_stay() público (com auth) quanto pelo sync_stay() (fontes
-- externas / cron). Fonte única da verdade dos efeitos de checkout.

BEGIN;

-- ── interno: aplica os efeitos de um checkout (sem auth — chamado por wrappers)
CREATE OR REPLACE FUNCTION _apply_checkout(p_stay_id text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_operator_id text; v_unit_id text; v_status text;
BEGIN
  SELECT operator_id, unit_id, status INTO v_operator_id, v_unit_id, v_status
    FROM stays WHERE id = p_stay_id FOR UPDATE;
  IF v_operator_id IS NULL THEN RAISE EXCEPTION 'stay_not_found' USING ERRCODE='22023'; END IF;
  IF v_status = 'checked_out' THEN RETURN v_unit_id; END IF;

  UPDATE stays SET status='checked_out', checked_out_at=now() WHERE id=p_stay_id;
  UPDATE unit_readiness SET state='dirty', since=now() WHERE unit_id=v_unit_id;
  PERFORM emit_event(v_operator_id, 'stay.checked_out', 'stay', p_stay_id,
                     jsonb_build_object('unit_id', v_unit_id));
  RETURN v_unit_id;
END; $$;

-- ── público: checkout_stay agora delega ao interno (mantém a assinatura SS-0)
CREATE OR REPLACE FUNCTION checkout_stay(p_stay_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_operator_id text; v_unit_id text;
BEGIN
  SELECT operator_id INTO v_operator_id FROM stays WHERE id = p_stay_id;
  IF v_operator_id IS NULL THEN RAISE EXCEPTION 'stay_not_found' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id = v_operator_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  v_unit_id := _apply_checkout(p_stay_id);
  RETURN jsonb_build_object('ok', true, 'stay_id', p_stay_id, 'unit_id', v_unit_id);
END; $$;

-- ── sync_stay: upsert canônico de qualquer fonte + transições de ciclo
-- Auth: se chamado por usuário (auth.uid() não nulo) exige membership no
-- operador; se chamado por serviço/cron (auth.uid() nulo) permite.
CREATE OR REPLACE FUNCTION sync_stay(
  p_operator_id text,
  p_unit_id     text,
  p_check_in    date,
  p_check_out   date,
  p_status      text,                       -- booked | checked_in | checked_out | cancelled
  p_source      text DEFAULT 'manual',
  p_external_id text DEFAULT NULL,
  p_guest_name  text DEFAULT NULL,
  p_guest_ref   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_idem text;
  v_stay stays%ROWTYPE;
  v_stay_id text;
  v_action text;
BEGIN
  IF p_status NOT IN ('booked','checked_in','checked_out','cancelled') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE='22023';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM memberships m WHERE m.user_id = auth.uid() AND m.operator_id = p_operator_id
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM units u WHERE u.id=p_unit_id AND u.operator_id=p_operator_id) THEN
    RAISE EXCEPTION 'unit_not_found' USING ERRCODE='22023';
  END IF;

  v_idem := p_source || ':' || COALESCE(p_external_id, p_unit_id || ':' || p_check_in::text);

  SELECT * INTO v_stay FROM stays WHERE idempotency_key = v_idem FOR UPDATE;

  IF NOT FOUND THEN
    -- nova reserva
    v_stay_id := ss_id('stay');
    INSERT INTO stays (id, operator_id, unit_id, source, external_id, idempotency_key,
                       guest_name, guest_ref, check_in, check_out, status)
    VALUES (v_stay_id, p_operator_id, p_unit_id, p_source, p_external_id, v_idem,
            p_guest_name, p_guest_ref, p_check_in, p_check_out, 'booked');
    PERFORM emit_event(p_operator_id, 'reservation.created', 'stay', v_stay_id,
                       jsonb_build_object('unit_id', p_unit_id, 'source', p_source,
                                          'check_in', p_check_in, 'check_out', p_check_out));
    v_stay.id := v_stay_id;
    v_stay.status := 'booked';
    v_action := 'created';
  ELSE
    v_stay_id := v_stay.id;
    -- atualiza datas/hóspede se mudaram
    IF v_stay.check_in <> p_check_in OR v_stay.check_out <> p_check_out
       OR COALESCE(v_stay.guest_name,'') <> COALESCE(p_guest_name,'') THEN
      UPDATE stays SET check_in=p_check_in, check_out=p_check_out,
             guest_name=COALESCE(p_guest_name, guest_name),
             guest_ref=COALESCE(p_guest_ref, guest_ref)
      WHERE id=v_stay_id;
      PERFORM emit_event(p_operator_id, 'reservation.updated', 'stay', v_stay_id,
                         jsonb_build_object('check_in', p_check_in, 'check_out', p_check_out));
    END IF;
    v_action := 'updated';
  END IF;

  -- transições de ciclo (idempotentes: só se o status realmente avança)
  IF p_status = 'checked_in' AND v_stay.status = 'booked' THEN
    UPDATE stays SET status='checked_in', checked_in_at=now() WHERE id=v_stay_id;
    PERFORM emit_event(p_operator_id, 'stay.checked_in', 'stay', v_stay_id,
                       jsonb_build_object('unit_id', p_unit_id));
  ELSIF p_status = 'checked_out' AND v_stay.status <> 'checked_out' THEN
    PERFORM _apply_checkout(v_stay_id);   -- efeitos + turnover (trigger SS-2)
  ELSIF p_status = 'cancelled' AND v_stay.status <> 'cancelled' THEN
    UPDATE stays SET status='cancelled', cancelled_at=now() WHERE id=v_stay_id;
    PERFORM emit_event(p_operator_id, 'reservation.cancelled', 'stay', v_stay_id,
                       jsonb_build_object('unit_id', p_unit_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'stay_id', v_stay_id, 'action', v_action);
END; $$;
GRANT EXECUTE ON FUNCTION sync_stay(text, text, date, date, text, text, text, text, text) TO authenticated, service_role;

COMMIT;
