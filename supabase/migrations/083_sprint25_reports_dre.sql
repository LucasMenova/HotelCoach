-- Migration 083: Sprint 25 — Reports avançados (DRE, P&L, breakdowns).
--
-- Já existem 9 RPCs `analytics_*` cobrindo ocupação/RevPAR/cancelamentos
-- /canal. Faltava DRE estruturada (Receita - Custos = Lucro) com margem,
-- P&L 12 meses (mês a mês), e breakdown por segmento de hóspede.
--
-- 3 RPCs novas:
--   1. report_dre(property, start, end) — receita, custos, lucro, margem
--      + top categorias de custo
--   2. report_pl_monthly(property, year) — array 12 meses com R/C/L/Margem
--   3. report_revenue_breakdown(property, start, end) — por canal +
--      por segmento de hóspede (VIP, frequente, etc)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. report_dre — DRE estruturada
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS report_dre(text, date, date);

CREATE OR REPLACE FUNCTION report_dre(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_revenue_total       numeric := 0;
  v_revenue_room        numeric := 0;
  v_revenue_extras      numeric := 0;
  v_revenue_taxes       numeric := 0;
  v_revenue_by_source   jsonb;
  v_opex_total          numeric := 0;
  v_capex_total         numeric := 0;
  v_opex_by_category    jsonb;
  v_gross_profit        numeric := 0;
  v_margin_pct          numeric := 0;
  v_room_revenue_pct    numeric := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Receita: reservation_items dentro do período (checked_out / checked_in)
  -- Decompor em room (rate_amount), extras, taxes
  SELECT
    COALESCE(SUM(ri.rate_amount), 0),
    COALESCE(SUM(ri.extras_amount), 0),
    COALESCE(SUM(ri.tax_amount), 0)
  INTO v_revenue_room, v_revenue_extras, v_revenue_taxes
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND r.status IN ('checked_out', 'checked_in')
    AND ri.check_in_date >= p_start_date
    AND ri.check_in_date <= p_end_date;

  v_revenue_total := v_revenue_room + v_revenue_extras + v_revenue_taxes;

  -- Receita por fonte (direct / ota / walk_in / corporate)
  SELECT jsonb_agg(jsonb_build_object(
    'source', source,
    'reservations', cnt,
    'revenue', revenue,
    'pct', CASE WHEN v_revenue_total > 0 THEN ROUND((revenue / v_revenue_total * 100)::numeric, 1) ELSE 0 END
  ) ORDER BY revenue DESC)
  INTO v_revenue_by_source
  FROM (
    SELECT
      COALESCE(r.source_category, 'direct') AS source,
      COUNT(*) AS cnt,
      COALESCE(SUM(r.total_amount), 0)::numeric(14, 2) AS revenue
    FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE r.property_id = p_property_id
      AND r.status IN ('checked_out', 'checked_in')
      AND ri.check_in_date >= p_start_date
      AND ri.check_in_date <= p_end_date
    GROUP BY r.source_category
  ) sub;

  -- Custos OPEX (status approved + registered) e CAPEX
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE expense_type = 'opex' AND status = 'approved'), 0),
    COALESCE(SUM(amount) FILTER (WHERE expense_type = 'capex'), 0)
  INTO v_opex_total, v_capex_total
  FROM expenses
  WHERE property_id = p_property_id
    AND date >= p_start_date
    AND date <= p_end_date;

  -- OPEX por categoria (top 10) — normalizando case insensitivamente
  SELECT jsonb_agg(jsonb_build_object(
    'category', cat,
    'total', total,
    'count', cnt,
    'pct', CASE WHEN v_opex_total > 0 THEN ROUND((total / v_opex_total * 100)::numeric, 1) ELSE 0 END
  ) ORDER BY total DESC)
  INTO v_opex_by_category
  FROM (
    SELECT
      lower(category) AS cat,
      SUM(amount)::numeric(14, 2) AS total,
      COUNT(*) AS cnt
    FROM expenses
    WHERE property_id = p_property_id
      AND expense_type = 'opex'
      AND status = 'approved'
      AND date >= p_start_date
      AND date <= p_end_date
    GROUP BY lower(category)
    ORDER BY total DESC
    LIMIT 10
  ) sub;

  v_gross_profit := v_revenue_total - v_opex_total;
  v_margin_pct := CASE WHEN v_revenue_total > 0
                       THEN ROUND((v_gross_profit / v_revenue_total * 100)::numeric, 1)
                       ELSE 0 END;
  v_room_revenue_pct := CASE WHEN v_revenue_total > 0
                              THEN ROUND((v_revenue_room / v_revenue_total * 100)::numeric, 1)
                              ELSE 0 END;

  RETURN jsonb_build_object(
    'ok', true,
    'period', jsonb_build_object('start', p_start_date, 'end', p_end_date),
    'revenue', jsonb_build_object(
      'total',  v_revenue_total,
      'room',   v_revenue_room,
      'extras', v_revenue_extras,
      'taxes',  v_revenue_taxes,
      'room_pct', v_room_revenue_pct,
      'by_source', COALESCE(v_revenue_by_source, '[]'::jsonb)
    ),
    'costs', jsonb_build_object(
      'opex_total',    v_opex_total,
      'capex_total',   v_capex_total,
      'by_category',   COALESCE(v_opex_by_category, '[]'::jsonb)
    ),
    'gross_profit', v_gross_profit,
    'margin_pct',   v_margin_pct
  );
END;
$$;

GRANT EXECUTE ON FUNCTION report_dre(text, date, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 2. report_pl_monthly — P&L 12 meses do ano
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS report_pl_monthly(text, integer);

CREATE OR REPLACE FUNCTION report_pl_monthly(
  p_property_id text,
  p_year        integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year integer;
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_year := COALESCE(p_year, EXTRACT(YEAR FROM CURRENT_DATE)::integer);

  WITH months AS (
    SELECT generate_series(1, 12) AS m
  ),
  rev_per_month AS (
    SELECT EXTRACT(MONTH FROM ri.check_in_date)::integer AS m,
           SUM(ri.rate_amount + ri.extras_amount + ri.tax_amount)::numeric(14, 2) AS revenue
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = p_property_id
      AND r.status IN ('checked_out', 'checked_in')
      AND EXTRACT(YEAR FROM ri.check_in_date)::integer = v_year
    GROUP BY EXTRACT(MONTH FROM ri.check_in_date)::integer
  ),
  cost_per_month AS (
    SELECT EXTRACT(MONTH FROM date)::integer AS m,
           SUM(amount)::numeric(14, 2) AS opex
    FROM expenses
    WHERE property_id = p_property_id
      AND expense_type = 'opex'
      AND status = 'approved'
      AND EXTRACT(YEAR FROM date)::integer = v_year
    GROUP BY EXTRACT(MONTH FROM date)::integer
  )
  SELECT jsonb_agg(jsonb_build_object(
    'month', m.m,
    'month_name', to_char(make_date(v_year, m.m, 1), 'TMMon'),
    'revenue', COALESCE(rev.revenue, 0),
    'opex',    COALESCE(cost.opex, 0),
    'profit',  COALESCE(rev.revenue, 0) - COALESCE(cost.opex, 0),
    'margin_pct', CASE WHEN COALESCE(rev.revenue, 0) > 0
                       THEN ROUND(((COALESCE(rev.revenue, 0) - COALESCE(cost.opex, 0)) / rev.revenue * 100)::numeric, 1)
                       ELSE 0 END
  ) ORDER BY m.m)
  INTO v_result
  FROM months m
  LEFT JOIN rev_per_month rev ON rev.m = m.m
  LEFT JOIN cost_per_month cost ON cost.m = m.m;

  RETURN jsonb_build_object(
    'ok', true,
    'year', v_year,
    'months', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION report_pl_monthly(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. report_revenue_breakdown — receita por canal + por segmento
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS report_revenue_breakdown(text, date, date);

CREATE OR REPLACE FUNCTION report_revenue_breakdown(
  p_property_id text,
  p_start_date  date,
  p_end_date    date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := CURRENT_DATE;
  v_total numeric;
  v_by_source   jsonb;
  v_by_segment  jsonb;
  v_by_dow      jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Total no período
  SELECT COALESCE(SUM(r.total_amount), 0)::numeric(14, 2) INTO v_total
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  WHERE r.property_id = p_property_id
    AND r.status IN ('checked_out', 'checked_in')
    AND ri.check_in_date >= p_start_date
    AND ri.check_in_date <= p_end_date;

  -- Por canal/source
  SELECT jsonb_agg(jsonb_build_object(
    'source', source,
    'subcategory', subcategory,
    'reservations', cnt,
    'revenue', revenue,
    'avg_ticket', avg_ticket,
    'pct', CASE WHEN v_total > 0 THEN ROUND((revenue / v_total * 100)::numeric, 1) ELSE 0 END
  ) ORDER BY revenue DESC)
  INTO v_by_source
  FROM (
    SELECT
      COALESCE(r.source_category, 'direct') AS source,
      r.source_subcategory                  AS subcategory,
      COUNT(*)                              AS cnt,
      SUM(r.total_amount)::numeric(14, 2)   AS revenue,
      AVG(r.total_amount)::numeric(14, 2)   AS avg_ticket
    FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE r.property_id = p_property_id
      AND r.status IN ('checked_out', 'checked_in')
      AND ri.check_in_date >= p_start_date
      AND ri.check_in_date <= p_end_date
    GROUP BY r.source_category, r.source_subcategory
  ) sub;

  -- Por segmento de hóspede (mesma classificação do CRM)
  WITH guest_stays AS (
    SELECT
      g.id,
      g.loyalty_tier,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric AS ltv,
      MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
    FROM hotel_guests g
    LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = p_property_id
    LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE g.property_id = p_property_id
    GROUP BY g.id, g.loyalty_tier
  ),
  classified AS (
    SELECT id,
      CASE
        WHEN loyalty_tier = 'vip' OR stays_count >= 5 OR ltv >= 10000 THEN 'vip'
        WHEN stays_count BETWEEN 3 AND 4 THEN 'frequent'
        WHEN stays_count >= 1 AND last_stay IS NOT NULL AND last_stay < v_today - 180 THEN 'dormant'
        WHEN stays_count = 0 THEN 'new'
        ELSE 'regular'
      END AS segment
    FROM guest_stays
  ),
  rev_per_segment AS (
    SELECT
      cl.segment,
      COUNT(DISTINCT r.id) AS cnt,
      SUM(r.total_amount)::numeric(14, 2) AS revenue
    FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    JOIN classified cl ON cl.id = r.primary_guest_id
    WHERE r.property_id = p_property_id
      AND r.status IN ('checked_out', 'checked_in')
      AND ri.check_in_date >= p_start_date
      AND ri.check_in_date <= p_end_date
    GROUP BY cl.segment
  )
  SELECT jsonb_agg(jsonb_build_object(
    'segment', segment,
    'reservations', cnt,
    'revenue', revenue,
    'pct', CASE WHEN v_total > 0 THEN ROUND((revenue / v_total * 100)::numeric, 1) ELSE 0 END
  ) ORDER BY revenue DESC)
  INTO v_by_segment
  FROM rev_per_segment;

  -- Por dia da semana (0=domingo, 6=sábado)
  SELECT jsonb_agg(jsonb_build_object(
    'dow', dow,
    'dow_name', dow_name,
    'reservations', cnt,
    'revenue', revenue,
    'avg_ticket', avg_ticket
  ) ORDER BY dow)
  INTO v_by_dow
  FROM (
    SELECT
      EXTRACT(DOW FROM ri.check_in_date)::integer AS dow,
      CASE EXTRACT(DOW FROM ri.check_in_date)::integer
        WHEN 0 THEN 'Dom' WHEN 1 THEN 'Seg' WHEN 2 THEN 'Ter'
        WHEN 3 THEN 'Qua' WHEN 4 THEN 'Qui' WHEN 5 THEN 'Sex'
        WHEN 6 THEN 'Sáb' END AS dow_name,
      COUNT(*) AS cnt,
      SUM(r.total_amount)::numeric(14, 2) AS revenue,
      AVG(r.total_amount)::numeric(14, 2) AS avg_ticket
    FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE r.property_id = p_property_id
      AND r.status IN ('checked_out', 'checked_in')
      AND ri.check_in_date >= p_start_date
      AND ri.check_in_date <= p_end_date
    GROUP BY EXTRACT(DOW FROM ri.check_in_date)::integer
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'period', jsonb_build_object('start', p_start_date, 'end', p_end_date),
    'total_revenue', v_total,
    'by_source', COALESCE(v_by_source, '[]'::jsonb),
    'by_segment', COALESCE(v_by_segment, '[]'::jsonb),
    'by_dow',     COALESCE(v_by_dow, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION report_revenue_breakdown(text, date, date) TO authenticated;

COMMIT;
