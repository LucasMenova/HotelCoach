-- Migration 084: Sprint 26 — Forecast & Budget anual.
--
-- Yield Management (Sprint 15) deu sugestão de tarifa 30/60d.
-- DRE/P&L (Sprint 25) deu retrospectiva.
-- Esta sprint fecha o ciclo financeiro com:
--   1. Forecast de ocupação até 180 dias (on-the-books + pickup pace
--      + sazonalidade do ano anterior)
--   2. Forecast de receita pelo mesmo horizonte
--   3. Budget vs realizado anual com variação por categoria/mês
--      (annual_budget_cells × expenses)
--
-- Tabelas usadas (já existiam):
--   · annual_budgets       — header anual
--   · annual_budget_cells  — budget por mês × categoria
--   · expenses             — realizado
--   · reservation_items    — on-the-books
--   · reservations         — pickup pace (created_at recente)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. forecast_occupancy — ocupação prevista por dia
-- ═══════════════════════════════════════════════════════════════════
-- Combina três sinais:
--   · on_books_pct: ocupação garantida (reservas confirmed/checked_in
--     já cobrindo aquele dia)
--   · pickup_proj_pct: projeção de novas reservas pra aquela data,
--     baseado na velocidade média de pickup dos últimos 14 dias
--     (linear, decay leve quanto mais distante)
--   · sazonal_yoy_pct: ocupação no MESMO DIA do ano anterior
--     (se houver dado histórico — caso contrário, usa só os 2 acima)
--
-- forecast_pct = média ponderada: on_books * 1.0 + pickup_proj * 0.7 +
--                sazonal_yoy * 0.3 (capped em 100%)

DROP FUNCTION IF EXISTS forecast_occupancy(text, integer);

CREATE OR REPLACE FUNCTION forecast_occupancy(
  p_property_id text,
  p_days_ahead  integer DEFAULT 90
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today        date := CURRENT_DATE;
  v_total_rooms  integer;
  v_pickup_velocity numeric;  -- reservas/dia média
  v_result       jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_days_ahead < 7 OR p_days_ahead > 365 THEN
    p_days_ahead := 90;
  END IF;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  IF v_total_rooms = 0 THEN
    RETURN jsonb_build_object('ok', true, 'days', '[]'::jsonb, 'total_rooms', 0);
  END IF;

  -- Pickup velocity: quantas reservas foram criadas por dia
  -- nos últimos 14 dias, em média
  SELECT COALESCE(COUNT(*)::numeric / 14, 0) INTO v_pickup_velocity
  FROM reservations
  WHERE property_id = p_property_id
    AND created_at >= now() - interval '14 days'
    AND status IN ('tentative', 'confirmed', 'checked_in', 'checked_out');

  WITH date_range AS (
    SELECT generate_series(v_today, v_today + (p_days_ahead - 1), interval '1 day')::date AS d
  ),
  on_books AS (
    -- Quartos reservados pra cada noite (não-cancelled)
    SELECT
      d.d AS rate_date,
      COUNT(DISTINCT ri.id)::integer AS sold
    FROM date_range d
    LEFT JOIN reservation_items ri
      ON ri.property_id = p_property_id
     AND ri.check_in_date <= d.d
     AND ri.check_out_date > d.d
    LEFT JOIN reservations r
      ON r.id = ri.reservation_id
     AND r.status IN ('tentative', 'confirmed', 'checked_in')
    WHERE r.id IS NOT NULL OR ri.id IS NULL
    GROUP BY d.d
  ),
  yoy_seasonal AS (
    -- Ocupação no MESMO DIA do ano anterior (se houver dado)
    SELECT
      d.d                                AS rate_date,
      COUNT(DISTINCT ri.id)::integer     AS sold_yoy
    FROM date_range d
    LEFT JOIN reservation_items ri
      ON ri.property_id = p_property_id
     AND ri.check_in_date <= (d.d - interval '1 year')::date
     AND ri.check_out_date > (d.d - interval '1 year')::date
    LEFT JOIN reservations r
      ON r.id = ri.reservation_id
     AND r.status IN ('checked_out', 'no_show', 'checked_in', 'confirmed')
    WHERE r.id IS NOT NULL OR ri.id IS NULL
    GROUP BY d.d
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date',           d.d,
    'days_out',       (d.d - v_today)::integer,
    'on_books',       COALESCE(ob.sold, 0),
    'on_books_pct',   ROUND((COALESCE(ob.sold, 0)::numeric / v_total_rooms * 100), 1),
    -- Pickup decai conforme datas mais distantes:
    --   100% peso pra próximos 7 dias, decai linearmente até 30 dias,
    --   depois decai ainda mais devagar até zero em 180 dias
    'pickup_proj_pct', ROUND((
      LEAST(
        v_total_rooms::numeric,
        v_pickup_velocity *
          GREATEST(0.1, 1.0 - (d.d - v_today)::numeric / 60.0)
      )::numeric / v_total_rooms * 100
    ), 1),
    'yoy_pct',        ROUND((COALESCE(yoy.sold_yoy, 0)::numeric / v_total_rooms * 100), 1),
    'forecast_pct',   LEAST(100, ROUND((
      (COALESCE(ob.sold, 0)::numeric / v_total_rooms * 100) +
      ((LEAST(
        v_total_rooms::numeric,
        v_pickup_velocity *
          GREATEST(0.1, 1.0 - (d.d - v_today)::numeric / 60.0)
      )::numeric / v_total_rooms * 100) * 0.7) +
      ((COALESCE(yoy.sold_yoy, 0)::numeric / v_total_rooms * 100) * 0.3)
    ), 1))
  ) ORDER BY d.d)
  INTO v_result
  FROM date_range d
  LEFT JOIN on_books ob   ON ob.rate_date = d.d
  LEFT JOIN yoy_seasonal yoy ON yoy.rate_date = d.d;

  RETURN jsonb_build_object(
    'ok', true,
    'horizon_days', p_days_ahead,
    'total_rooms', v_total_rooms,
    'pickup_velocity_per_day', ROUND(v_pickup_velocity, 2),
    'days', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION forecast_occupancy(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 2. forecast_revenue — receita projetada por dia
-- ═══════════════════════════════════════════════════════════════════
-- Receita on-the-books: soma das diárias já vendidas para aquela noite.
-- Receita projetada: forecast_pct * tarifa_média * total_rooms.

DROP FUNCTION IF EXISTS forecast_revenue(text, integer);

CREATE OR REPLACE FUNCTION forecast_revenue(
  p_property_id text,
  p_days_ahead  integer DEFAULT 90
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today       date := CURRENT_DATE;
  v_total_rooms integer;
  v_avg_rate    numeric;
  v_result      jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_days_ahead < 7 OR p_days_ahead > 365 THEN
    p_days_ahead := 90;
  END IF;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  -- ADR médio das reservas dos últimos 30 dias
  SELECT COALESCE(AVG(ri.rate_amount / NULLIF(ri.nights, 0)), 0)::numeric(14, 2) INTO v_avg_rate
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND r.status IN ('checked_out', 'checked_in', 'confirmed')
    AND ri.check_in_date >= v_today - 30
    AND ri.check_in_date <= v_today + 30;

  IF v_avg_rate = 0 THEN v_avg_rate := 400; END IF;  -- fallback

  WITH date_range AS (
    SELECT generate_series(v_today, v_today + (p_days_ahead - 1), interval '1 day')::date AS d
  ),
  on_books AS (
    SELECT
      d.d AS rate_date,
      COUNT(DISTINCT ri.id)::integer AS sold,
      COALESCE(SUM(ri.rate_amount / NULLIF(ri.nights, 0)), 0)::numeric(14, 2) AS revenue_obooks
    FROM date_range d
    LEFT JOIN reservation_items ri
      ON ri.property_id = p_property_id
     AND ri.check_in_date <= d.d
     AND ri.check_out_date > d.d
    LEFT JOIN reservations r
      ON r.id = ri.reservation_id
     AND r.status IN ('tentative', 'confirmed', 'checked_in')
    WHERE r.id IS NOT NULL OR ri.id IS NULL
    GROUP BY d.d
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date',          d.d,
    'days_out',      (d.d - v_today)::integer,
    'revenue_obooks', COALESCE(ob.revenue_obooks, 0),
    -- Projeção: gap pra fechar (rooms_disponíveis * rate * pickup_pct)
    'revenue_pickup_proj', GREATEST(0, ROUND((
      (v_total_rooms - COALESCE(ob.sold, 0)) * v_avg_rate *
      GREATEST(0.1, 1.0 - (d.d - v_today)::numeric / 60.0) * 0.5
    )::numeric, 2)),
    'revenue_total_proj', COALESCE(ob.revenue_obooks, 0) + GREATEST(0, ROUND((
      (v_total_rooms - COALESCE(ob.sold, 0)) * v_avg_rate *
      GREATEST(0.1, 1.0 - (d.d - v_today)::numeric / 60.0) * 0.5
    )::numeric, 2))
  ) ORDER BY d.d)
  INTO v_result
  FROM date_range d
  LEFT JOIN on_books ob ON ob.rate_date = d.d;

  RETURN jsonb_build_object(
    'ok', true,
    'horizon_days', p_days_ahead,
    'avg_rate', v_avg_rate,
    'total_rooms', v_total_rooms,
    'days', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION forecast_revenue(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. budget_vs_actual — matriz de budget vs realizado por mês × cat
-- ═══════════════════════════════════════════════════════════════════
-- annual_budget_cells.month é 0-indexed (jan=0). Normalizamos pra 1-12
-- na resposta.

DROP FUNCTION IF EXISTS budget_vs_actual(text, integer);

CREATE OR REPLACE FUNCTION budget_vs_actual(
  p_property_id text,
  p_year        integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_budget_id text;
  v_result    jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT id INTO v_budget_id FROM annual_budgets
  WHERE property_id = p_property_id AND year = p_year;

  IF v_budget_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'year', p_year, 'cells', '[]'::jsonb,
      'note', 'Sem orçamento aprovado pra este ano');
  END IF;

  WITH all_categories AS (
    SELECT DISTINCT category FROM annual_budget_cells
    WHERE annual_budget_id = v_budget_id
  ),
  all_months AS (
    SELECT generate_series(1, 12) AS m
  ),
  budget_data AS (
    SELECT cat.category, mo.m AS month_idx,
           COALESCE(c.budgeted, 0)::numeric(14, 2) AS budgeted
    FROM all_categories cat
    CROSS JOIN all_months mo
    LEFT JOIN annual_budget_cells c
      ON c.annual_budget_id = v_budget_id
     AND c.category = cat.category
     AND c.month = mo.m - 1  -- 0-indexed no DB
  ),
  expense_data AS (
    SELECT
      lower(category) AS cat_lower,
      EXTRACT(MONTH FROM date)::integer AS m,
      SUM(amount)::numeric(14, 2) AS spent
    FROM expenses
    WHERE property_id = p_property_id
      AND status = 'approved'
      AND EXTRACT(YEAR FROM date)::integer = p_year
    GROUP BY lower(category), EXTRACT(MONTH FROM date)::integer
  )
  SELECT jsonb_agg(jsonb_build_object(
    'category', b.category,
    'month', b.month_idx,
    'budgeted', b.budgeted,
    'actual', COALESCE(e.spent, 0),
    'variance', COALESCE(e.spent, 0) - b.budgeted,
    'variance_pct', CASE WHEN b.budgeted > 0
                          THEN ROUND(((COALESCE(e.spent, 0) - b.budgeted) / b.budgeted * 100)::numeric, 1)
                          ELSE 0 END,
    'status', CASE
      WHEN b.budgeted = 0 THEN 'no_budget'
      WHEN COALESCE(e.spent, 0) <= b.budgeted * 0.85 THEN 'under'
      WHEN COALESCE(e.spent, 0) <= b.budgeted * 1.05 THEN 'on_track'
      WHEN COALESCE(e.spent, 0) <= b.budgeted * 1.20 THEN 'over_warn'
      ELSE 'over_critical'
    END
  ) ORDER BY b.category, b.month_idx)
  INTO v_result
  FROM budget_data b
  LEFT JOIN expense_data e ON e.cat_lower = lower(b.category) AND e.m = b.month_idx;

  RETURN jsonb_build_object(
    'ok', true,
    'year', p_year,
    'budget_id', v_budget_id,
    'cells', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION budget_vs_actual(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. budget_year_summary — totais e projeção do ano
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS budget_year_summary(text, integer);

CREATE OR REPLACE FUNCTION budget_year_summary(
  p_property_id text,
  p_year        integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_budget_id      text;
  v_total_budget   numeric;
  v_total_actual   numeric;
  v_actual_ytd     numeric;
  v_months_elapsed integer;
  v_proj_eoy       numeric;
  v_today          date := CURRENT_DATE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT id INTO v_budget_id FROM annual_budgets
  WHERE property_id = p_property_id AND year = p_year;

  IF v_budget_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_budget_for_year');
  END IF;

  SELECT COALESCE(SUM(budgeted), 0)::numeric(14, 2) INTO v_total_budget
  FROM annual_budget_cells WHERE annual_budget_id = v_budget_id;

  SELECT COALESCE(SUM(amount), 0)::numeric(14, 2) INTO v_total_actual
  FROM expenses
  WHERE property_id = p_property_id
    AND status = 'approved'
    AND EXTRACT(YEAR FROM date)::integer = p_year;

  -- YTD = jan a mês atual (se ano corrente)
  IF p_year = EXTRACT(YEAR FROM v_today)::integer THEN
    v_months_elapsed := EXTRACT(MONTH FROM v_today)::integer;
    v_actual_ytd := v_total_actual;
    -- Projeção EOY: extrapolação linear simples (actual_ytd / months_elapsed * 12)
    v_proj_eoy := CASE WHEN v_months_elapsed > 0
                       THEN ROUND((v_actual_ytd / v_months_elapsed * 12)::numeric, 2)
                       ELSE 0 END;
  ELSE
    v_months_elapsed := 12;
    v_actual_ytd := v_total_actual;
    v_proj_eoy := v_total_actual;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'year', p_year,
    'total_budget', v_total_budget,
    'total_actual_ytd', v_actual_ytd,
    'months_elapsed', v_months_elapsed,
    'projection_eoy', v_proj_eoy,
    'utilization_pct', CASE WHEN v_total_budget > 0
                             THEN ROUND((v_total_actual / v_total_budget * 100)::numeric, 1)
                             ELSE 0 END,
    'projection_vs_budget_pct', CASE WHEN v_total_budget > 0
                                      THEN ROUND((v_proj_eoy / v_total_budget * 100)::numeric, 1)
                                      ELSE 0 END,
    'projection_status', CASE
      WHEN v_total_budget = 0 THEN 'no_budget'
      WHEN v_proj_eoy <= v_total_budget * 0.95 THEN 'under'
      WHEN v_proj_eoy <= v_total_budget * 1.05 THEN 'on_track'
      WHEN v_proj_eoy <= v_total_budget * 1.20 THEN 'over_warn'
      ELSE 'over_critical'
    END
  );
END;
$$;

GRANT EXECUTE ON FUNCTION budget_year_summary(text, integer) TO authenticated;

COMMIT;
