-- Migration 040: public_availability RPC.
--
-- Permite que qualquer pessoa (sem auth) consulte disponibilidade de
-- um hotel — base pra página pública /book/[slug] e futuras integrações
-- (motores de reserva externos, widgets em sites parceiros).
--
-- SECURITY DEFINER + GRANT TO anon: a função roda com privilégios da
-- role do owner (bypass de RLS), mas EXPÕE APENAS dados públicos —
-- nunca PII de hóspedes, nunca folio, nunca rates internas (só preço
-- mínimo agregado).
--
-- Output JSON:
--   {
--     "property": { "id", "name", "location" },
--     "roomTypes": [{ "id", "code", "name", "max_occupancy", "default_price" }],
--     "availability": [
--       { "date": "2026-05-10", "room_type_id": "rt-...",
--         "total_rooms": 3, "available": 2,
--         "min_price": 450.00, "stop_sell": false }
--     ]
--   }
--
-- Para cada (date × room_type):
--   - total_rooms: count de rooms ativos do tipo
--   - available: total - reservation_items que ocupam o quarto naquela
--     data (status IN tentative/confirmed/checked_in)
--   - min_price: menor preço entre os rate_plans ativos pra (type, date)
--   - stop_sell: TRUE se algum rate plan tem stop_sell=true (gerente
--     fechou venda manualmente)

BEGIN;

CREATE OR REPLACE FUNCTION public_availability(
  p_property_id   text,
  p_date_start    date,
  p_date_end      date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property        jsonb;
  v_room_types      jsonb;
  v_availability    jsonb;
  v_max_days        integer := 90;
BEGIN
  -- Limita janela de query pra evitar abuso (90 dias máximo)
  IF p_date_end < p_date_start THEN
    RAISE EXCEPTION 'date_end must be >= date_start' USING ERRCODE = '22023';
  END IF;
  IF (p_date_end - p_date_start) > v_max_days THEN
    p_date_end := p_date_start + v_max_days;
  END IF;

  -- Property metadata mínimo (sem PII, sem dados financeiros)
  SELECT jsonb_build_object(
    'id', id,
    'name', name,
    'location', location,
    'photoUrl', photo_url
  ) INTO v_property
  FROM properties
  WHERE id = p_property_id AND status = 'active'
  LIMIT 1;

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'property_not_found');
  END IF;

  -- Room types ativos
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'code', code,
    'name', name,
    'description', description,
    'max_occupancy', max_occupancy,
    'max_adults', max_adults,
    'max_children', max_children,
    'default_price', default_price
  ) ORDER BY display_order), '[]'::jsonb)
  INTO v_room_types
  FROM room_types
  WHERE property_id = p_property_id AND active = true;

  -- Availability matrix: per (date × type)
  WITH dates AS (
    SELECT generate_series(p_date_start, p_date_end, '1 day'::interval)::date AS d
  ),
  type_total AS (
    SELECT
      rt.id AS type_id,
      COUNT(r.id) FILTER (WHERE r.active = true) AS total_rooms
    FROM room_types rt
    LEFT JOIN rooms r ON r.room_type_id = rt.id
    WHERE rt.property_id = p_property_id AND rt.active = true
    GROUP BY rt.id
  ),
  occupied AS (
    -- Quartos com reservation_item ocupando aquela data
    SELECT
      ri.room_type_id AS type_id,
      d.d AS date,
      COUNT(DISTINCT ri.room_id) AS occupied_count
    FROM reservation_items ri
    JOIN dates d ON d.d >= ri.check_in_date AND d.d < ri.check_out_date
    WHERE ri.property_id = p_property_id
      AND ri.room_id IS NOT NULL
      AND ri.status IN ('pending', 'assigned', 'in_house')
    GROUP BY ri.room_type_id, d.d
  ),
  rate_min AS (
    SELECT
      r.room_type_id AS type_id,
      r.date AS date,
      MIN(r.price) AS min_price,
      bool_or(r.stop_sell) AS stop_sell
    FROM rates r
    JOIN rate_plans rp ON rp.id = r.rate_plan_id
    WHERE r.property_id = p_property_id
      AND r.date >= p_date_start AND r.date <= p_date_end
      AND rp.active = true
    GROUP BY r.room_type_id, r.date
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'date', d.d,
    'room_type_id', tt.type_id,
    'total_rooms', tt.total_rooms,
    'available', GREATEST(0, tt.total_rooms - COALESCE(o.occupied_count, 0)),
    'min_price', COALESCE(rm.min_price, (
      SELECT default_price FROM room_types WHERE id = tt.type_id
    )),
    'stop_sell', COALESCE(rm.stop_sell, false)
  ) ORDER BY d.d, tt.type_id), '[]'::jsonb)
  INTO v_availability
  FROM dates d
  CROSS JOIN type_total tt
  LEFT JOIN occupied o ON o.type_id = tt.type_id AND o.date = d.d
  LEFT JOIN rate_min rm ON rm.type_id = tt.type_id AND rm.date = d.d;

  RETURN jsonb_build_object(
    'ok',           true,
    'property',     v_property,
    'roomTypes',    v_room_types,
    'availability', v_availability,
    'dateStart',    p_date_start,
    'dateEnd',      p_date_end
  );
END;
$$;

-- Acesso público (anon + authenticated)
GRANT EXECUTE ON FUNCTION public_availability(text, date, date) TO anon, authenticated;

COMMIT;
