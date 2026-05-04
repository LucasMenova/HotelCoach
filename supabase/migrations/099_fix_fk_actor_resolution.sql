-- Migration 099: corrige bugs irmãos do 097 yield_apply
--
-- Padrão de bug: RPCs gravam `auth.uid()::text` (UUID do auth.users) em
-- colunas com FK pra `profiles(id)` (formato 'prof_xxx'). Resultado: FK
-- violation na primeira tentativa real de uso (descoberto via testes
-- adversariais — apply_promo_code estava 100% quebrado).
--
-- Fix: cada RPC resolve `v_actor := (SELECT id FROM profiles WHERE
-- auth_user_id = auth.uid())` antes do INSERT.
--
-- RPCs afetadas:
--   1. apply_promo_code (057) → promo_code_uses.applied_by
--   2. generate_pre_checkin_token (055) → reservation_checkin_tokens.created_by
--   3. approve_pre_checkin (055) → reservation_pre_checkin_data.approved_by
--   4. record_communication (055) → reservation_communications.created_by
--
-- Bonus: limpa valores inválidos existentes (seed antigo gravou strings
-- como 'st-roberto' que NÃO eram profile.id) — viola FK silently se
-- houvesse fk constraint deferred.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 0. Limpa valores inválidos existentes
-- ═══════════════════════════════════════════════════════════════════

UPDATE reservation_pre_checkin_data
   SET approved_by = NULL
 WHERE approved_by IS NOT NULL
   AND approved_by NOT IN (SELECT id FROM profiles);

UPDATE reservation_checkin_tokens
   SET created_by = NULL
 WHERE created_by IS NOT NULL
   AND created_by NOT IN (SELECT id FROM profiles);

UPDATE reservation_communications
   SET created_by = NULL
 WHERE created_by IS NOT NULL
   AND created_by NOT IN (SELECT id FROM profiles);

UPDATE promo_code_uses
   SET applied_by = NULL
 WHERE applied_by IS NOT NULL
   AND applied_by NOT IN (SELECT id FROM profiles);

-- ═══════════════════════════════════════════════════════════════════
-- 1. apply_promo_code · 057
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION apply_promo_code(
  p_reservation_id text,
  p_code text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation reservations%ROWTYPE;
  v_promo promo_codes%ROWTYPE;
  v_discount numeric(14, 2);
  v_new_total numeric(14, 2);
  v_use_id text;
  v_actor text;          -- profile.id (FK válida)
  v_actor_uid text := auth.uid()::text;  -- pra event_log (text livre)
BEGIN
  -- Resolve profile
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  SELECT * INTO v_reservation FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reservation_not_found';
  END IF;

  -- Sem permissão se não pertence ao property
  IF NOT EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = auth.uid() AND pm.property_id = v_reservation.property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Status válido pra alterar valor
  IF v_reservation.status IN ('cancelled', 'checked_out', 'no_show') THEN
    RAISE EXCEPTION 'reservation_status_invalid';
  END IF;

  -- Já tem promo aplicada?
  IF v_reservation.promo_code_id IS NOT NULL THEN
    RAISE EXCEPTION 'promo_already_applied';
  END IF;

  -- Busca promo
  SELECT * INTO v_promo
    FROM promo_codes
   WHERE property_id = v_reservation.property_id
     AND upper(code) = upper(p_code)
     AND active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'promo_code_not_found';
  END IF;

  -- Validações de validade
  IF v_promo.valid_from IS NOT NULL AND v_reservation.check_in_date < v_promo.valid_from THEN
    RAISE EXCEPTION 'promo_not_yet_valid';
  END IF;
  IF v_promo.valid_to IS NOT NULL AND v_reservation.check_in_date > v_promo.valid_to THEN
    RAISE EXCEPTION 'promo_expired';
  END IF;
  IF v_promo.max_uses IS NOT NULL AND v_promo.current_uses >= v_promo.max_uses THEN
    RAISE EXCEPTION 'promo_usage_limit_reached';
  END IF;
  IF v_promo.min_nights IS NOT NULL AND v_reservation.nights < v_promo.min_nights THEN
    RAISE EXCEPTION 'promo_min_nights_not_met';
  END IF;
  IF v_promo.min_total_amount IS NOT NULL AND v_reservation.total_amount < v_promo.min_total_amount THEN
    RAISE EXCEPTION 'promo_min_total_not_met';
  END IF;

  -- Calcula desconto
  IF v_promo.discount_type = 'percent' THEN
    v_discount := round(v_reservation.total_amount * v_promo.discount_value / 100, 2);
  ELSE
    v_discount := LEAST(v_promo.discount_value, v_reservation.total_amount);
  END IF;

  v_new_total := GREATEST(v_reservation.total_amount - v_discount, 0);

  -- Aplica
  UPDATE reservations
     SET promo_code_id = v_promo.id,
         discount_amount = COALESCE(discount_amount, 0) + v_discount,
         total_amount = v_new_total,
         updated_at = now()
   WHERE id = p_reservation_id;

  UPDATE promo_codes SET current_uses = current_uses + 1, updated_at = now()
   WHERE id = v_promo.id;

  v_use_id := 'pcu-' || replace(gen_random_uuid()::text, '-', '');
  -- applied_by: profile.id (FK válida) ou NULL (FK ON DELETE SET NULL aceita)
  INSERT INTO promo_code_uses (id, property_id, promo_code_id, reservation_id, applied_amount, applied_by)
  VALUES (v_use_id, v_reservation.property_id, v_promo.id, p_reservation_id, v_discount, v_actor);

  -- Audit (event_log: target_type/target_id via compat layer 097)
  INSERT INTO event_log (id, event_type, source_service, property_id, actor_id, target_type, target_id, payload)
  VALUES (
    'evt_' || replace(gen_random_uuid()::text, '-', ''),
    'reservation.promo_applied',
    'platform',
    v_reservation.property_id,
    v_actor_uid,
    'reservation', p_reservation_id,
    jsonb_build_object('code', v_promo.code, 'discount', v_discount, 'new_total', v_new_total)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'discount_amount', v_discount,
    'new_total', v_new_total,
    'promo_name', v_promo.name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION apply_promo_code(text, text) TO authenticated;
-- (anon revogado em 098)

-- ═══════════════════════════════════════════════════════════════════
-- 2. generate_pre_checkin_token · 055
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION generate_pre_checkin_token(
  p_reservation_id text,
  p_expires_in_days integer DEFAULT 7
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_guest_id text;
  v_actor text;
  v_token text;
BEGIN
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  SELECT property_id, primary_guest_id INTO v_property_id, v_guest_id
    FROM reservations WHERE id = p_reservation_id;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_token := encode(gen_random_bytes(18), 'base64');
  v_token := replace(replace(replace(v_token, '+', '-'), '/', '_'), '=', '');

  INSERT INTO reservation_checkin_tokens (
    token, reservation_id, property_id, guest_id, expires_at, created_by
  ) VALUES (
    v_token, p_reservation_id, v_property_id, v_guest_id,
    now() + (p_expires_in_days || ' days')::interval,
    v_actor
  );

  RETURN jsonb_build_object('ok', true, 'token', v_token);
END;
$$;

GRANT EXECUTE ON FUNCTION generate_pre_checkin_token(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. approve_pre_checkin · 055
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION approve_pre_checkin(
  p_pre_checkin_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_data reservation_pre_checkin_data%ROWTYPE;
  v_actor text;
BEGIN
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  SELECT * INTO v_data FROM reservation_pre_checkin_data
    WHERE id = p_pre_checkin_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_data.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  UPDATE reservation_pre_checkin_data
     SET status = 'approved', approved_at = now(), approved_by = v_actor
   WHERE id = p_pre_checkin_id;

  -- Sincroniza dados aprovados pro hotel_guest
  UPDATE hotel_guests g
     SET email = COALESCE(v_data.email, g.email),
         phone = COALESCE(v_data.phone, g.phone),
         address_line1 = COALESCE(v_data.address, g.address_line1),
         city = COALESCE(v_data.city, g.city),
         state = COALESCE(v_data.state, g.state),
         country = COALESCE(v_data.country, g.country),
         zip_code = COALESCE(v_data.zip_code, g.zip_code),
         profession = COALESCE(v_data.profession, g.profession),
         marketing_opt_in = v_data.marketing_opt_in,
         updated_at = now()
    FROM reservations r
   WHERE r.id = v_data.reservation_id AND r.primary_guest_id = g.id;

  RETURN jsonb_build_object('ok', true, 'pre_checkin_id', p_pre_checkin_id);
END;
$$;

GRANT EXECUTE ON FUNCTION approve_pre_checkin(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. record_communication · 055
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION record_communication(
  p_reservation_id text,
  p_kind text,
  p_channel text,
  p_recipient text,
  p_content text,
  p_subject text DEFAULT NULL,
  p_status text DEFAULT 'sent',
  p_provider text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_guest_id text;
  v_actor text;
  v_id text;
BEGIN
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  SELECT property_id, primary_guest_id INTO v_property_id, v_guest_id
    FROM reservations WHERE id = p_reservation_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_id := 'comm-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO reservation_communications (
    id, property_id, reservation_id, guest_id, kind, channel,
    recipient, subject, content, status, provider,
    sent_at, created_by
  ) VALUES (
    v_id, v_property_id, p_reservation_id, v_guest_id, p_kind, p_channel,
    p_recipient, p_subject, p_content, p_status, p_provider,
    CASE WHEN p_status = 'sent' THEN now() ELSE NULL END,
    v_actor
  );

  RETURN jsonb_build_object('ok', true, 'comm_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION record_communication(text, text, text, text, text, text, text, text)
  TO authenticated;

COMMIT;
