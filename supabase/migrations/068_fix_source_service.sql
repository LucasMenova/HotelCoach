-- Migration 068: corrige source_service nos RPCs novos.
--
-- yield_apply_suggestion (064), update_property_policies (065) e
-- guest_set_loyalty_tier (067) inseriam event_log com source_service =
-- 'main_app', mas a constraint só aceita: identity, finance-intel,
-- operations, wellness, platform, chat.
--
-- Fix: usar 'platform' (que já é o serviço dono de event_log conforme
-- CLAUDE.md → "platform · event_log ingest, audit read/export").

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- yield_apply_suggestion
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS yield_apply_suggestion(text, date, text, numeric);

CREATE OR REPLACE FUNCTION yield_apply_suggestion(
  p_property_id  text,
  p_rate_date    date,
  p_room_type_id text,
  p_new_price    numeric
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor      text := auth.uid()::text;
  v_avg_old    numeric;
  v_multiplier numeric;
  v_updated    integer := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_new_price IS NULL OR p_new_price <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_price');
  END IF;

  SELECT AVG(price)::numeric(14, 2) INTO v_avg_old
  FROM rates
  WHERE property_id = p_property_id
    AND date = p_rate_date
    AND room_type_id = p_room_type_id;

  IF v_avg_old IS NULL OR v_avg_old = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_rates_to_update');
  END IF;

  v_multiplier := p_new_price / v_avg_old;

  UPDATE rates
  SET price = ROUND(price * v_multiplier, 2),
      updated_at = now()
  WHERE property_id = p_property_id
    AND date = p_rate_date
    AND room_type_id = p_room_type_id
    AND stop_sell = false;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO rate_suggestion_log (
    property_id, rate_date, room_type_id,
    previous_price, suggested_price, applied_price,
    decision, decided_by, decided_at
  ) VALUES (
    p_property_id, p_rate_date, p_room_type_id,
    v_avg_old, p_new_price, p_new_price,
    'applied', v_actor, now()
  );

  -- FIX: 'main_app' → 'platform'
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'yield.suggestion_applied', 'platform',
    v_actor, 'manager',
    'rate', p_room_type_id,
    jsonb_build_object(
      'date', p_rate_date,
      'room_type_id', p_room_type_id,
      'previous_avg_price', v_avg_old,
      'new_avg_price', p_new_price,
      'multiplier', v_multiplier,
      'rates_updated', v_updated
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'rates_updated', v_updated,
    'multiplier', v_multiplier
  );
END;
$$;

GRANT EXECUTE ON FUNCTION yield_apply_suggestion(text, date, text, numeric) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- update_property_policies
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS update_property_policies(text, jsonb);

CREATE OR REPLACE FUNCTION update_property_policies(
  p_property_id text,
  p_patch       jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor      text := auth.uid()::text;
  v_role       text;
  v_new        jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT pm.role INTO v_role
  FROM property_memberships pm
  WHERE pm.auth_user_id = auth.uid()
    AND pm.property_id = p_property_id
  LIMIT 1;

  IF v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'manager_only');
  END IF;

  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_patch');
  END IF;

  UPDATE properties
  SET policies = COALESCE(policies, '{}'::jsonb) || p_patch
  WHERE id = p_property_id
  RETURNING policies INTO v_new;

  -- FIX: 'main_app' → 'platform'
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'property.policies_updated', 'platform',
    v_actor, v_role,
    'property', p_property_id,
    jsonb_build_object('patch', p_patch)
  );

  RETURN jsonb_build_object('ok', true, 'policies', v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION update_property_policies(text, jsonb) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- guest_set_loyalty_tier
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS guest_set_loyalty_tier(text, text, text);

CREATE OR REPLACE FUNCTION guest_set_loyalty_tier(
  p_property_id text,
  p_guest_id    text,
  p_tier        text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor text := auth.uid()::text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_tier IS NOT NULL AND p_tier NOT IN ('bronze', 'silver', 'gold', 'vip') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_tier');
  END IF;

  UPDATE hotel_guests
  SET loyalty_tier = p_tier,
      updated_at = now()
  WHERE id = p_guest_id AND property_id = p_property_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  -- FIX: 'main_app' → 'platform'
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'guest.loyalty_tier_changed', 'platform',
    v_actor, 'manager',
    'hotel_guest', p_guest_id,
    jsonb_build_object('tier', p_tier)
  );

  RETURN jsonb_build_object('ok', true, 'tier', p_tier);
END;
$$;

GRANT EXECUTE ON FUNCTION guest_set_loyalty_tier(text, text, text) TO authenticated;

COMMIT;
