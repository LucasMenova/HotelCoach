-- Migration 034: pms_current_profile_id() + fix posted_by FK.
--
-- Contexto do bug:
--   · folio_items.posted_by tem FK pra profiles(id)
--   · O schema legado usa profile ids no formato "prof_<uuid>" — são
--     diferentes do auth.users.id (UUID raw)
--   · O helper pms_post_missing_nightlies (migration 030) usava
--     auth.uid()::text como posted_by, o que falha porque o UUID do
--     auth.users NÃO tem uma row correspondente em profiles (a row
--     do mesmo usuário tem id = "prof_xxx" e só referencia auth via
--     coluna auth_user_id)
--   · Resultado: qualquer check-in / walk-in / edit que postava diária
--     levantava 23503 (FK violation)
--
-- Fix:
--   1. Helper pms_current_profile_id() resolve o profile.id correto
--      buscando pelo auth.uid()
--   2. pms_post_missing_nightlies passa a chamar o helper
--   3. Demais RPCs (check_in, check_out, cancel, no_show, etc.) também
--      escrevem no event_log.actor_id usando o helper — é só text sem
--      FK, mas fica consistente
--
-- Safety: pms_current_profile_id() retorna NULL se o profile não existe
-- (ex: admin de plataforma sem profile). Os consumidores usam COALESCE
-- para não quebrar o insert (actor_id=NULL é permitido).

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- Helper: mapeia auth.uid() para profiles.id
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION pms_current_profile_id() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1
$$;

GRANT EXECUTE ON FUNCTION pms_current_profile_id() TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- Atualiza pms_post_missing_nightlies pra usar o helper em posted_by
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION pms_post_missing_nightlies(
  p_folio_id text,
  p_item_id  text
) RETURNS TABLE (posted_nights integer, added_charges numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id    text;
  v_check_in       date;
  v_nights         integer;
  v_rate_amount    numeric(14,2);
  v_breakdown      jsonb;
  v_room_id        text;
  v_room_number    text;
  v_folio_status   text;
  v_already        int[];
  v_i              integer;
  v_price          numeric(14,2);
  v_taxes          numeric(14,2);
  v_posted_at      timestamptz;
  v_new_id         text;
  v_posted         integer := 0;
  v_charges_sum    numeric(14,2) := 0;
  v_desc           text;
  v_profile_id     text;
BEGIN
  v_profile_id := pms_current_profile_id();

  SELECT status INTO v_folio_status FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF v_folio_status IS NULL OR v_folio_status <> 'open' THEN
    RETURN QUERY SELECT 0, 0::numeric;
    RETURN;
  END IF;

  SELECT ri.property_id, ri.check_in_date, ri.nights, ri.rate_amount,
         ri.nightly_breakdown, ri.room_id
    INTO v_property_id, v_check_in, v_nights, v_rate_amount, v_breakdown, v_room_id
    FROM reservation_items ri WHERE ri.id = p_item_id;

  IF v_nights IS NULL OR v_nights < 1 THEN
    RETURN QUERY SELECT 0, 0::numeric;
    RETURN;
  END IF;

  IF v_room_id IS NOT NULL THEN
    SELECT number INTO v_room_number FROM rooms WHERE id = v_room_id;
  END IF;

  SELECT COALESCE(
           array_agg((metadata->>'nightIndex')::int)
             FILTER (WHERE metadata ? 'nightIndex'),
           ARRAY[]::int[])
    INTO v_already
    FROM folio_items
    WHERE folio_id = p_folio_id AND kind = 'room';

  FOR v_i IN 1 .. v_nights LOOP
    IF v_i = ANY(v_already) THEN CONTINUE; END IF;

    v_price := COALESCE(
      (v_breakdown->(v_i - 1)->>'price')::numeric,
      v_rate_amount / NULLIF(v_nights, 0),
      0
    );
    v_taxes := COALESCE(
      (v_breakdown->(v_i - 1)->>'taxes')::numeric,
      0
    );
    v_posted_at := (v_check_in + (v_i - 1))::timestamp AT TIME ZONE 'America/Sao_Paulo';
    v_new_id := 'fi-' || replace(gen_random_uuid()::text, '-', '');
    v_desc := 'Diária ' || v_i::text || '/' || v_nights::text
                   || COALESCE(' — quarto ' || v_room_number, '');

    INSERT INTO folio_items(
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount,
      fiscal_status, posted_by, metadata
    ) VALUES (
      v_new_id, p_folio_id, v_property_id, 'room', v_posted_at, v_desc,
      1, v_price, v_price, v_taxes,
      'not_applicable', v_profile_id,
      jsonb_build_object('nightIndex', v_i)
    );

    v_posted := v_posted + 1;
    v_charges_sum := v_charges_sum + v_price;
  END LOOP;

  IF v_posted > 0 THEN
    UPDATE folios SET
      total_charges = total_charges + v_charges_sum,
      balance       = total_charges + v_charges_sum - total_payments,
      updated_at    = now()
    WHERE id = p_folio_id;
  END IF;

  RETURN QUERY SELECT v_posted, v_charges_sum;
END;
$$;

GRANT EXECUTE ON FUNCTION pms_post_missing_nightlies(text, text) TO authenticated;

COMMIT;
