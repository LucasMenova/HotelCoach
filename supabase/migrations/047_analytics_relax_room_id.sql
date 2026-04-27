-- Migration 047: relaxa condition `room_id IS NOT NULL` nos RPCs analíticos.
--
-- Motivo: analytics deve contar room nights vendidas mesmo quando o quarto
-- ainda não foi atribuído (reserva 'confirmed' mas sem assign). Antes
-- exigia ri.room_id IS NOT NULL — perdia receita real em casos comuns:
--   - reservas vindas de canais antes do check-in (sem assign)
--   - reservas mock pra demo
--
-- Mantém o filtro de status (confirmed/checked_in/checked_out) que é o que
-- realmente importa pra "noite vendida".

BEGIN;

CREATE OR REPLACE FUNCTION analytics_revpar_adr(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_revenue numeric := 0;
  v_room_nights_sold integer := 0;
  v_total_rooms integer;
  v_period_days integer;
  v_room_nights_avail integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  v_period_days := GREATEST(1, (p_end_date - p_start_date) + 1);
  v_room_nights_avail := v_total_rooms * v_period_days;

  -- Receita: stay items no período
  SELECT COALESCE(SUM(fi.amount), 0)
  INTO v_revenue
  FROM folio_items fi
  JOIN folios f ON f.id = fi.folio_id
  WHERE f.property_id = p_property_id
    AND fi.kind = 'stay'
    AND fi.posted_at::date >= p_start_date AND fi.posted_at::date <= p_end_date;

  -- Room nights sold: NÃO exige room_id (assign pode estar pendente)
  SELECT COALESCE(SUM(
    GREATEST(0,
      LEAST(ri.check_out_date, p_end_date + 1) - GREATEST(ri.check_in_date, p_start_date)
    )
  ), 0)
  INTO v_room_nights_sold
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND r.status IN ('checked_in', 'checked_out', 'confirmed')
    AND ri.check_in_date <= p_end_date
    AND ri.check_out_date > p_start_date;

  RETURN jsonb_build_object(
    'ok', true,
    'period_days', v_period_days,
    'total_rooms', v_total_rooms,
    'room_nights_available', v_room_nights_avail,
    'room_nights_sold', v_room_nights_sold,
    'total_revenue', v_revenue,
    'adr', CASE WHEN v_room_nights_sold > 0 THEN ROUND(v_revenue / v_room_nights_sold, 2) ELSE 0 END,
    'occupancy_pct', CASE WHEN v_room_nights_avail > 0 THEN ROUND((v_room_nights_sold::numeric / v_room_nights_avail) * 100, 2) ELSE 0 END,
    'revpar', CASE WHEN v_room_nights_avail > 0 THEN ROUND(v_revenue / v_room_nights_avail, 2) ELSE 0 END
  );
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_revpar_adr(text, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_occupancy_history(
  p_property_id text,
  p_year        integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year integer;
  v_total_rooms integer;
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_year := COALESCE(p_year, EXTRACT(YEAR FROM CURRENT_DATE)::integer);

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  WITH months AS (
    SELECT generate_series(
      make_date(v_year, 1, 1),
      make_date(v_year, 12, 1),
      '1 month'::interval
    )::date AS month_start
  ),
  agg AS (
    SELECT
      m.month_start,
      (m.month_start + interval '1 month')::date - 1 AS month_end,
      EXTRACT(DAY FROM (m.month_start + interval '1 month - 1 day'))::integer AS days_in_month,
      v_total_rooms * EXTRACT(DAY FROM (m.month_start + interval '1 month - 1 day'))::integer AS rn_avail,
      (
        SELECT COALESCE(SUM(fi.amount), 0)
        FROM folio_items fi
        JOIN folios f ON f.id = fi.folio_id
        WHERE f.property_id = p_property_id
          AND fi.kind = 'stay'
          AND fi.posted_at >= m.month_start
          AND fi.posted_at < m.month_start + interval '1 month'
      ) AS revenue,
      (
        SELECT COALESCE(SUM(
          GREATEST(0,
            LEAST(ri.check_out_date, (m.month_start + interval '1 month')::date) -
            GREATEST(ri.check_in_date, m.month_start)
          )
        ), 0)
        FROM reservation_items ri
        JOIN reservations r ON r.id = ri.reservation_id
        WHERE ri.property_id = p_property_id
          AND r.status IN ('checked_in', 'checked_out', 'confirmed')
          AND ri.check_in_date < (m.month_start + interval '1 month')::date
          AND ri.check_out_date > m.month_start
      ) AS rn_sold
    FROM months m
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'month', to_char(month_start, 'YYYY-MM'),
      'month_label', to_char(month_start, 'TMMon/YY'),
      'days', days_in_month,
      'revenue', revenue,
      'room_nights_sold', rn_sold,
      'room_nights_available', rn_avail,
      'occupancy_pct', CASE WHEN rn_avail > 0 THEN ROUND((rn_sold::numeric / rn_avail) * 100, 2) ELSE 0 END,
      'adr', CASE WHEN rn_sold > 0 THEN ROUND(revenue / rn_sold, 2) ELSE 0 END,
      'revpar', CASE WHEN rn_avail > 0 THEN ROUND(revenue / rn_avail, 2) ELSE 0 END
    ) ORDER BY month_start
  ) INTO v_result
  FROM agg;

  RETURN jsonb_build_object('ok', true, 'year', v_year, 'months', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_occupancy_history(text, integer) TO authenticated;

COMMIT;
