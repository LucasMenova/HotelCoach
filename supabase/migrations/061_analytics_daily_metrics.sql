-- Migration 061: analytics_revenue_daily — receita por dia.
--
-- A RPC analytics_occupancy_history retorna mensal (12 meses do ano),
-- não diário. /manager/reports precisa de receita por dia pra gráfico
-- de período custom (7d/30d/mtd). Esta RPC nova devolve OCC/ADR/RevPAR
-- diário no formato esperado pelo frontend.

BEGIN;

CREATE OR REPLACE FUNCTION analytics_revenue_daily(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_rooms integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  RETURN COALESCE((
    SELECT jsonb_agg(daily_data ORDER BY date)
    FROM (
      SELECT jsonb_build_object(
        'date', d.day::date,
        'rooms_sold', (
          SELECT COALESCE(SUM(
            CASE WHEN ri.check_in_date <= d.day::date
                  AND ri.check_out_date > d.day::date
                  AND r.status IN ('checked_in', 'checked_out', 'confirmed')
                THEN 1 ELSE 0 END
          ), 0)
          FROM reservation_items ri
          JOIN reservations r ON r.id = ri.reservation_id
          WHERE ri.property_id = p_property_id
        ),
        'rooms_available', v_total_rooms,
        'revenue', (
          SELECT COALESCE(SUM(fi.amount), 0)
          FROM folio_items fi
          JOIN folios f ON f.id = fi.folio_id
          WHERE f.property_id = p_property_id
            AND fi.kind = 'room'
            AND fi.posted_at::date = d.day::date
        )
      ) AS daily_data,
      d.day::date AS date
      FROM generate_series(p_start_date, p_end_date, '1 day'::interval) AS d(day)
    ) sub
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_revenue_daily(text, date, date) TO authenticated;

-- ─── Wrapper RPC: analytics_revenue_daily_metrics ─────────────────
-- Devolve receita + OCC + ADR + RevPAR pra cada dia, formatted como
-- array de objetos no formato que o frontend usa.

CREATE OR REPLACE FUNCTION analytics_revenue_daily_metrics(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_rooms integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  IF v_total_rooms = 0 THEN
    RETURN '[]'::jsonb;
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(metric ORDER BY (metric->>'date')::date)
    FROM (
      SELECT jsonb_build_object(
        'date', d.day::date,
        'rooms_sold', sold.n,
        'rooms_available', v_total_rooms,
        'revenue', rev.amt,
        'adr', CASE WHEN sold.n > 0 THEN ROUND(rev.amt / sold.n, 2) ELSE 0 END,
        'revpar', ROUND(rev.amt / v_total_rooms, 2),
        'occ_pct', ROUND((sold.n::numeric / v_total_rooms) * 100, 2)
      ) AS metric
      FROM generate_series(p_start_date, p_end_date, '1 day'::interval) AS d(day)
      CROSS JOIN LATERAL (
        SELECT COALESCE(COUNT(DISTINCT ri.id), 0)::integer AS n
        FROM reservation_items ri
        JOIN reservations r ON r.id = ri.reservation_id
        WHERE ri.property_id = p_property_id
          AND ri.check_in_date <= d.day::date
          AND ri.check_out_date > d.day::date
          AND r.status IN ('checked_in', 'checked_out', 'confirmed')
      ) sold
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(fi.amount), 0)::numeric AS amt
        FROM folio_items fi
        JOIN folios f ON f.id = fi.folio_id
        WHERE f.property_id = p_property_id
          AND fi.kind = 'room'
          AND fi.posted_at::date = d.day::date
      ) rev
    ) sub
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_revenue_daily_metrics(text, date, date) TO authenticated;

COMMIT;
