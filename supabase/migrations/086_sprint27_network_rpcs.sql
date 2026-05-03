-- Migration 086: Sprint 27 — Network RPCs (multi-property roll-up).
--
-- Agregam todas as propriedades onde o user logado tem membership.
-- Sem param de property_id — usa user_property_ids() pra autorização.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. network_dashboard — KPIs agregados de TODAS as propriedades
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS network_dashboard();

CREATE OR REPLACE FUNCTION network_dashboard()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today               date := CURRENT_DATE;
  v_property_ids        text[];
  v_total_properties    integer;
  v_total_rooms         integer;
  v_active_props        integer;
  v_in_house_now        integer;
  v_revenue_30d         numeric;
  v_revenue_ytd         numeric;
  v_reservations_30d    integer;
  v_avg_adr             numeric;
  v_avg_occupancy       numeric;
  v_inventory_30d       integer;
  v_sold_30d            integer;
BEGIN
  -- Pega TODAS as properties que o user vê
  SELECT array_agg(property_id) INTO v_property_ids
  FROM user_property_ids();

  IF v_property_ids IS NULL OR array_length(v_property_ids, 1) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_properties');
  END IF;

  v_total_properties := array_length(v_property_ids, 1);

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = ANY(v_property_ids) AND active = true;

  SELECT COUNT(DISTINCT p.id) INTO v_active_props
  FROM properties p WHERE p.id = ANY(v_property_ids) AND p.status = 'active';

  SELECT COUNT(DISTINCT r.id) INTO v_in_house_now
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  WHERE r.property_id = ANY(v_property_ids)
    AND r.status = 'checked_in'
    AND ri.check_in_date <= v_today
    AND ri.check_out_date > v_today;

  SELECT
    COALESCE(SUM(r.total_amount) FILTER (WHERE r.status IN ('checked_out','checked_in') AND r.created_at >= v_today - 30), 0)::numeric(14,2),
    COALESCE(SUM(r.total_amount) FILTER (WHERE r.status IN ('checked_out','checked_in') AND EXTRACT(YEAR FROM r.created_at)::integer = EXTRACT(YEAR FROM v_today)::integer), 0)::numeric(14,2),
    COUNT(*) FILTER (WHERE r.status IN ('checked_out','checked_in') AND r.created_at >= v_today - 30)::integer
  INTO v_revenue_30d, v_revenue_ytd, v_reservations_30d
  FROM reservations r
  WHERE r.property_id = ANY(v_property_ids);

  -- ADR médio (30 dias)
  SELECT COALESCE(AVG(ri.rate_amount / NULLIF(ri.nights, 0)), 0)::numeric(14, 2) INTO v_avg_adr
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = ANY(v_property_ids)
    AND r.status IN ('checked_out', 'checked_in')
    AND ri.check_in_date >= v_today - 30
    AND ri.check_in_date <= v_today;

  -- Ocupação média 30d (sold/inventory)
  v_inventory_30d := v_total_rooms * 30;

  SELECT COUNT(*)::integer INTO v_sold_30d
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  CROSS JOIN generate_series(v_today - 30, v_today, interval '1 day') d
  WHERE ri.property_id = ANY(v_property_ids)
    AND r.status IN ('checked_out', 'checked_in')
    AND ri.check_in_date <= d::date
    AND ri.check_out_date > d::date;

  v_avg_occupancy := CASE WHEN v_inventory_30d > 0
                          THEN ROUND((v_sold_30d::numeric / v_inventory_30d * 100), 1)
                          ELSE 0 END;

  RETURN jsonb_build_object(
    'ok', true,
    'properties', v_property_ids,
    'total_properties', v_total_properties,
    'active_properties', v_active_props,
    'total_rooms', v_total_rooms,
    'in_house_now', v_in_house_now,
    'reservations_30d', v_reservations_30d,
    'revenue_30d', v_revenue_30d,
    'revenue_ytd', v_revenue_ytd,
    'avg_adr', v_avg_adr,
    'avg_occupancy_pct', v_avg_occupancy
  );
END;
$$;

GRANT EXECUTE ON FUNCTION network_dashboard() TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 2. network_compare — KPIs por property (side-by-side)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS network_compare();

CREATE OR REPLACE FUNCTION network_compare()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today        date := CURRENT_DATE;
  v_property_ids text[];
  v_result       jsonb;
BEGIN
  SELECT array_agg(property_id) INTO v_property_ids
  FROM user_property_ids();

  IF v_property_ids IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_properties');
  END IF;

  WITH per_property AS (
    SELECT
      p.id,
      p.name,
      p.location,
      COALESCE(h.star_rating, 0) AS stars,
      COALESCE(h.total_rooms, (SELECT COUNT(*) FROM rooms rm WHERE rm.property_id = p.id AND rm.active = true)) AS total_rooms,
      -- Em casa agora
      (SELECT COUNT(DISTINCT r.id)
       FROM reservations r
       JOIN reservation_items ri ON ri.reservation_id = r.id
       WHERE r.property_id = p.id AND r.status = 'checked_in'
         AND ri.check_in_date <= v_today AND ri.check_out_date > v_today) AS in_house,
      -- Receita 30 dias
      (SELECT COALESCE(SUM(r.total_amount), 0)::numeric(14,2)
       FROM reservations r
       WHERE r.property_id = p.id
         AND r.status IN ('checked_out', 'checked_in')
         AND r.created_at >= v_today - 30) AS revenue_30d,
      -- Receita YTD
      (SELECT COALESCE(SUM(r.total_amount), 0)::numeric(14,2)
       FROM reservations r
       WHERE r.property_id = p.id
         AND r.status IN ('checked_out', 'checked_in')
         AND EXTRACT(YEAR FROM r.created_at)::integer = EXTRACT(YEAR FROM v_today)::integer) AS revenue_ytd,
      -- Reservas 30 dias
      (SELECT COUNT(*)::integer FROM reservations r
       WHERE r.property_id = p.id
         AND r.status IN ('checked_out', 'checked_in')
         AND r.created_at >= v_today - 30) AS reservations_30d,
      -- ADR 30d
      (SELECT COALESCE(AVG(ri.rate_amount / NULLIF(ri.nights, 0)), 0)::numeric(14,2)
       FROM reservation_items ri
       JOIN reservations r ON r.id = ri.reservation_id
       WHERE ri.property_id = p.id
         AND r.status IN ('checked_out', 'checked_in')
         AND ri.check_in_date >= v_today - 30
         AND ri.check_in_date <= v_today) AS adr_30d
    FROM properties p
    LEFT JOIN hotels h ON h.property_id = p.id
    WHERE p.id = ANY(v_property_ids)
  ),
  with_occupancy AS (
    SELECT pp.*,
      CASE WHEN pp.total_rooms > 0 THEN
        (SELECT COUNT(*)::integer FROM reservation_items ri
         JOIN reservations r ON r.id = ri.reservation_id
         CROSS JOIN generate_series(v_today - 30, v_today, interval '1 day') d
         WHERE ri.property_id = pp.id
           AND r.status IN ('checked_out', 'checked_in')
           AND ri.check_in_date <= d::date
           AND ri.check_out_date > d::date)::numeric / (pp.total_rooms * 30) * 100
      ELSE 0 END AS occupancy_pct,
      CASE WHEN pp.total_rooms > 0 THEN
        ROUND((pp.adr_30d *
          (SELECT COUNT(*)::integer FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           CROSS JOIN generate_series(v_today - 30, v_today, interval '1 day') d
           WHERE ri.property_id = pp.id
             AND r.status IN ('checked_out', 'checked_in')
             AND ri.check_in_date <= d::date
             AND ri.check_out_date > d::date)::numeric / (pp.total_rooms * 30))::numeric, 2)
      ELSE 0 END AS revpar
    FROM per_property pp
  )
  SELECT jsonb_agg(jsonb_build_object(
    'id', id,
    'name', name,
    'location', location,
    'stars', stars,
    'total_rooms', total_rooms,
    'in_house', in_house,
    'revenue_30d', revenue_30d,
    'revenue_ytd', revenue_ytd,
    'reservations_30d', reservations_30d,
    'adr_30d', adr_30d,
    'occupancy_pct', ROUND(occupancy_pct, 1),
    'revpar', revpar
  ) ORDER BY revenue_30d DESC)
  INTO v_result
  FROM with_occupancy;

  RETURN jsonb_build_object(
    'ok', true,
    'properties', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION network_compare() TO authenticated;

COMMIT;
