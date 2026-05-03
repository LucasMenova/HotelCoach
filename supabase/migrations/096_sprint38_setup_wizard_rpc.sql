-- Migration 096: Sprint 38 — Setup wizard RPC.
--
-- Cria propriedade + hotel + room_types + rooms + rate_plan default em
-- uma transação. Atribui o caller como owner+manager via property_memberships.

BEGIN;

CREATE OR REPLACE FUNCTION setup_create_property(
  p_name text,
  p_descriptor text DEFAULT 'Hotels',
  p_city text DEFAULT NULL,
  p_state text DEFAULT NULL,
  p_country text DEFAULT 'BR',
  p_total_rooms integer DEFAULT 10,
  p_room_types jsonb DEFAULT '[]'::jsonb,  -- [{name, default_price, max_occupancy, qty}]
  p_rate_plan_name text DEFAULT 'Best Available Rate'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile text;
  v_property_id text;
  v_hotel_id text;
  v_rt_id text;
  v_rp_id text;
  v_rt jsonb;
  v_qty integer; v_room_no integer := 0;
  v_floors integer; v_floor integer; v_n integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  SELECT id INTO v_profile FROM profiles WHERE auth_user_id = v_uid LIMIT 1;
  IF v_profile IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_profile');
  END IF;

  IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required');
  END IF;

  -- Generate IDs
  v_property_id := 'p-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  v_hotel_id := v_property_id || '-h';
  v_rp_id := v_property_id || '-rp-bar';

  -- 1. property
  INSERT INTO properties (id, name, type, location, status)
  VALUES (v_property_id, p_name, 'hotel',
    CASE WHEN p_city IS NOT NULL THEN p_city || ', ' || COALESCE(p_state, p_country) ELSE p_country END,
    'active');

  -- 2. hotel descriptor
  INSERT INTO hotels (id, property_id, descriptor, total_rooms, star_rating, name, location)
  VALUES (v_hotel_id, v_property_id, p_descriptor, p_total_rooms, 4, p_name,
    CASE WHEN p_city IS NOT NULL THEN p_city || ', ' || COALESCE(p_state, p_country) ELSE p_country END);

  -- 3. property_membership: caller vira owner + manager
  INSERT INTO property_memberships (auth_user_id, property_id, role, profile_id)
  VALUES (v_uid, v_property_id, 'owner', v_profile)
  ON CONFLICT (auth_user_id, property_id) DO UPDATE SET role = 'owner';

  -- 4. rate plan default
  INSERT INTO rate_plans (id, property_id, name, code, active, display_order, currency)
  VALUES (v_rp_id, v_property_id, p_rate_plan_name, 'BAR', true, 0, 'BRL');

  -- 5. room_types + rooms
  -- p_room_types = [{name:'Standard', default_price:350, max_occupancy:2, qty:5}, ...]
  IF jsonb_array_length(p_room_types) > 0 THEN
    FOR v_rt IN SELECT * FROM jsonb_array_elements(p_room_types)
    LOOP
      v_rt_id := v_property_id || '-rt-' || lower(replace(v_rt->>'name', ' ', '-'));
      v_qty := COALESCE((v_rt->>'qty')::int, 1);

      INSERT INTO room_types (id, property_id, name, code, default_price, max_occupancy, max_adults, active, display_order)
      VALUES (v_rt_id, v_property_id, v_rt->>'name',
        upper(left(replace(v_rt->>'name', ' ', ''), 3)),
        COALESCE((v_rt->>'default_price')::numeric, 0),
        COALESCE((v_rt->>'max_occupancy')::int, 2),
        COALESCE((v_rt->>'max_adults')::int, 2),
        true, v_room_no);

      -- Cria rooms numeradas (101, 102... ou 201, 202...)
      v_floors := 1 + (v_qty / 5)::int;
      FOR v_floor IN 1..v_floors LOOP
        FOR v_n IN 1..LEAST(v_qty - (v_floor - 1) * 5, 5) LOOP
          v_room_no := v_floor * 100 + v_n;
          INSERT INTO rooms (id, property_id, room_type_id, number, floor, status, housekeeping_status, active)
          VALUES (
            v_property_id || '-rm-' || v_room_no::text,
            v_property_id, v_rt_id,
            v_room_no::text, v_floor,
            'available', 'inspected', true
          ) ON CONFLICT (id) DO NOTHING;
        END LOOP;
      END LOOP;
    END LOOP;
  ELSE
    -- Fallback: 1 tipo Standard só com p_total_rooms
    v_rt_id := v_property_id || '-rt-standard';
    INSERT INTO room_types (id, property_id, name, code, default_price, max_occupancy, max_adults, active, display_order)
    VALUES (v_rt_id, v_property_id, 'Standard', 'STD', 350, 2, 2, true, 0);

    FOR v_n IN 1..p_total_rooms LOOP
      INSERT INTO rooms (id, property_id, room_type_id, number, floor, status, housekeeping_status, active)
      VALUES (
        v_property_id || '-rm-' || (100 + v_n)::text,
        v_property_id, v_rt_id,
        (100 + v_n)::text, 1,
        'available', 'inspected', true
      );
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'property_id', v_property_id,
    'hotel_id', v_hotel_id,
    'rate_plan_id', v_rp_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION setup_create_property(text, text, text, text, text, integer, jsonb, text) TO authenticated;

COMMIT;
