-- Migration 045: RPCs analíticas — RevPAR, ADR, ocupação histórica,
-- top hóspedes, receita por canal.
--
-- Sprint 4C — Relatórios gerenciais. Todas as RPCs:
--   - SECURITY DEFINER + check de membership na property
--   - STABLE (não modificam dados, podem cachear)
--   - Aceitam (property_id, start_date, end_date) como assinatura comum
--
-- Definições:
--   ADR    = revenue / room_nights_sold     (Average Daily Rate)
--   Occ%   = room_nights_sold / room_nights_available × 100
--   RevPAR = revenue / room_nights_available = ADR × Occ%
--
-- Onde:
--   revenue            = soma de folio_items "stay" (não conta extras)
--   room_nights_sold   = COUNT distinct (room, night) com reservation_item ocupando
--   room_nights_avail  = SUM rooms ativos × dias do período

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- analytics_revpar_adr
-- Retorna { revpar, adr, occupancy_pct, total_revenue, room_nights_sold,
--           room_nights_available, period_days }
-- ═════════════════════════════════════════════════════════════════════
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
  -- Membership check
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Total de quartos ativos
  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  -- Dias do período (inclusive)
  v_period_days := GREATEST(1, (p_end_date - p_start_date) + 1);
  v_room_nights_avail := v_total_rooms * v_period_days;

  -- Receita: soma de folio_items 'stay' faturados no período
  SELECT COALESCE(SUM(fi.quantity * fi.unit_price), 0)
  INTO v_revenue
  FROM folio_items fi
  JOIN folios f ON f.id = fi.folio_id
  WHERE f.property_id = p_property_id
    AND fi.kind = 'stay'
    AND fi.posted_date >= p_start_date AND fi.posted_date <= p_end_date;

  -- Room nights sold: pra cada item, conta dias dentro do período
  SELECT COALESCE(SUM(
    GREATEST(0,
      LEAST(ri.check_out_date, p_end_date + 1) - GREATEST(ri.check_in_date, p_start_date)
    )
  ), 0)
  INTO v_room_nights_sold
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.room_id IS NOT NULL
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

-- ═════════════════════════════════════════════════════════════════════
-- analytics_occupancy_history
-- Mês a mês durante 1 ano. Retorna [{ month: '2026-01', occupancy_pct, revenue, adr }]
-- ═════════════════════════════════════════════════════════════════════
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
        SELECT COALESCE(SUM(fi.quantity * fi.unit_price), 0)
        FROM folio_items fi
        JOIN folios f ON f.id = fi.folio_id
        WHERE f.property_id = p_property_id
          AND fi.kind = 'stay'
          AND fi.posted_date >= m.month_start
          AND fi.posted_date < m.month_start + interval '1 month'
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
          AND ri.room_id IS NOT NULL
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

-- ═════════════════════════════════════════════════════════════════════
-- analytics_top_guests
-- Top N hóspedes por gasto total ou por número de estadias.
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION analytics_top_guests(
  p_property_id text,
  p_limit       integer DEFAULT 10,
  p_order_by    text DEFAULT 'spend'  -- 'spend' | 'stays' | 'nights'
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  WITH guest_stats AS (
    SELECT
      hg.id,
      hg.full_name,
      hg.email,
      hg.phone,
      COUNT(DISTINCT r.id) AS stays,
      SUM(GREATEST(0, ri.check_out_date - ri.check_in_date)) AS nights,
      COALESCE(SUM(r.total_amount), 0) AS total_spent
    FROM hotel_guests hg
    LEFT JOIN reservations r ON r.primary_guest_id = hg.id
      AND r.status IN ('checked_in', 'checked_out', 'confirmed')
    LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE hg.property_id = p_property_id
    GROUP BY hg.id, hg.full_name, hg.email, hg.phone
    HAVING COUNT(DISTINCT r.id) > 0
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'guest_id', id,
      'full_name', full_name,
      'email', email,
      'phone', phone,
      'stays', stays,
      'nights', COALESCE(nights, 0),
      'total_spent', total_spent
    ) ORDER BY
      CASE WHEN p_order_by = 'stays'  THEN stays END DESC NULLS LAST,
      CASE WHEN p_order_by = 'nights' THEN nights END DESC NULLS LAST,
      CASE WHEN p_order_by = 'spend' OR p_order_by IS NULL THEN total_spent END DESC NULLS LAST
  ) INTO v_result
  FROM (
    SELECT * FROM guest_stats
    ORDER BY
      CASE WHEN p_order_by = 'stays'  THEN stays END DESC NULLS LAST,
      CASE WHEN p_order_by = 'nights' THEN nights END DESC NULLS LAST,
      CASE WHEN p_order_by = 'spend' OR p_order_by IS NULL THEN total_spent END DESC NULLS LAST
    LIMIT GREATEST(1, LEAST(p_limit, 100))
  ) sub;

  RETURN jsonb_build_object('ok', true, 'guests', COALESCE(v_result, '[]'::jsonb));
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_top_guests(text, integer, text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- analytics_revenue_by_channel
-- Receita agrupada por canal (booking_com, airbnb, walk_in, direct, etc)
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION analytics_revenue_by_channel(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
  v_total numeric;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(SUM(r.total_amount), 0)
  INTO v_total
  FROM reservations r
  WHERE r.property_id = p_property_id
    AND r.status IN ('checked_in', 'checked_out', 'confirmed')
    AND r.created_at::date >= p_start_date
    AND r.created_at::date <= p_end_date;

  WITH ch AS (
    SELECT
      COALESCE(NULLIF(r.channel, ''), 'direct') AS channel,
      COUNT(*) AS reservations_count,
      COALESCE(SUM(r.total_amount), 0) AS revenue
    FROM reservations r
    WHERE r.property_id = p_property_id
      AND r.status IN ('checked_in', 'checked_out', 'confirmed')
      AND r.created_at::date >= p_start_date
      AND r.created_at::date <= p_end_date
    GROUP BY 1
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'channel', channel,
      'reservations', reservations_count,
      'revenue', revenue,
      'pct', CASE WHEN v_total > 0 THEN ROUND((revenue / v_total) * 100, 2) ELSE 0 END
    ) ORDER BY revenue DESC
  ) INTO v_result FROM ch;

  RETURN jsonb_build_object(
    'ok', true,
    'total_revenue', v_total,
    'channels', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_revenue_by_channel(text, date, date) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- analytics_cancellations
-- Cancelamentos vs no-shows vs check-outs no período
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION analytics_cancellations(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT jsonb_build_object(
    'ok', true,
    'total', COUNT(*),
    'confirmed', COUNT(*) FILTER (WHERE status = 'confirmed'),
    'checked_in', COUNT(*) FILTER (WHERE status = 'checked_in'),
    'checked_out', COUNT(*) FILTER (WHERE status = 'checked_out'),
    'cancelled', COUNT(*) FILTER (WHERE status = 'cancelled'),
    'no_show', COUNT(*) FILTER (WHERE status = 'no_show'),
    'cancellation_rate_pct', CASE WHEN COUNT(*) > 0
      THEN ROUND((COUNT(*) FILTER (WHERE status = 'cancelled')::numeric / COUNT(*)) * 100, 2)
      ELSE 0 END,
    'no_show_rate_pct', CASE WHEN COUNT(*) > 0
      THEN ROUND((COUNT(*) FILTER (WHERE status = 'no_show')::numeric / COUNT(*)) * 100, 2)
      ELSE 0 END
  )
  INTO v_result
  FROM reservations
  WHERE property_id = p_property_id
    AND created_at::date >= p_start_date
    AND created_at::date <= p_end_date;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_cancellations(text, date, date) TO authenticated;

COMMIT;
