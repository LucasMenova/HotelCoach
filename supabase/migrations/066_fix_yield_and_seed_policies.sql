-- Migration 066: fix yield_horizon e seed políticas de cancelamento default.
--
-- Bug 1: yield RPCs usavam ri.nightly_rate, mas a coluna chama
-- rate_amount (total da estadia). Tarifa por noite = rate_amount/nights.
--
-- Bug 2: a página /manager/settings/cancellation-policies estava vazia
-- porque o hotel não tinha NENHUMA política seed. Criamos 3 padrão
-- (Flexível, Moderada, Rigorosa) pra cada hotel ativo.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- Fix yield_horizon — usa rate_amount/nights pra ADR
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS yield_horizon(text, integer);

CREATE OR REPLACE FUNCTION yield_horizon(
  p_property_id  text,
  p_horizon_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
  v_today date := CURRENT_DATE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_horizon_days < 1 OR p_horizon_days > 90 THEN
    p_horizon_days := 30;
  END IF;

  WITH date_range AS (
    SELECT generate_series(v_today, v_today + (p_horizon_days - 1), interval '1 day')::date AS d
  ),
  inv AS (
    SELECT room_type_id, COUNT(*)::integer AS rooms
    FROM rooms
    WHERE property_id = p_property_id AND active = true
      AND room_type_id IS NOT NULL
    GROUP BY room_type_id
  ),
  sold AS (
    SELECT
      d.d                                              AS rate_date,
      ri.room_type_id                                  AS room_type_id,
      COUNT(*)::integer                                AS sold_count,
      AVG(ri.rate_amount / NULLIF(ri.nights, 0))::numeric(14,2) AS avg_sold_rate
    FROM date_range d
    JOIN reservation_items ri
      ON ri.property_id = p_property_id
     AND ri.check_in_date <= d.d
     AND ri.check_out_date > d.d
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE r.status IN ('tentative', 'confirmed', 'checked_in')
    GROUP BY d.d, ri.room_type_id
  ),
  pickup AS (
    SELECT
      d.d                  AS rate_date,
      ri.room_type_id      AS room_type_id,
      COUNT(DISTINCT r.id) AS p7
    FROM date_range d
    JOIN reservation_items ri
      ON ri.property_id = p_property_id
     AND ri.check_in_date <= d.d
     AND ri.check_out_date > d.d
    JOIN reservations r
      ON r.id = ri.reservation_id
     AND r.created_at >= now() - interval '7 days'
    WHERE r.status IN ('tentative', 'confirmed', 'checked_in')
    GROUP BY d.d, ri.room_type_id
  ),
  current_rate AS (
    SELECT
      r.date          AS rate_date,
      r.room_type_id  AS room_type_id,
      AVG(r.price)::numeric(14, 2) AS price
    FROM rates r
    JOIN rate_plans rp ON rp.id = r.rate_plan_id
    WHERE r.property_id = p_property_id
      AND r.date >= v_today
      AND r.date < v_today + p_horizon_days
      AND rp.active = true
      AND r.stop_sell = false
    GROUP BY r.date, r.room_type_id
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date',           d.d,
    'room_type_id',   rt.id,
    'room_type_name', rt.name,
    'inventory',      COALESCE(inv.rooms, 0),
    'sold',           COALESCE(sold.sold_count, 0),
    'occupancy_pct',  CASE
                        WHEN COALESCE(inv.rooms, 0) = 0 THEN 0
                        ELSE ROUND((COALESCE(sold.sold_count, 0)::numeric / inv.rooms) * 100, 1)
                      END,
    'current_price',  COALESCE(current_rate.price, 0),
    'avg_sold_rate',  COALESCE(sold.avg_sold_rate, 0),
    'pickup_d7',      COALESCE(pickup.p7, 0),
    'days_out',       (d.d - v_today)::integer,
    'suggested_price', CASE
      WHEN COALESCE(inv.rooms, 0) = 0 OR COALESCE(current_rate.price, 0) = 0 THEN 0
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.9
        THEN ROUND(current_rate.price * 1.30, 2)
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.8
       AND (d.d - v_today) > 14
        THEN ROUND(current_rate.price * 1.20, 2)
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.7
       AND (d.d - v_today) BETWEEN 7 AND 14
        THEN ROUND(current_rate.price * 1.12, 2)
      WHEN COALESCE(pickup.p7, 0) >= 3
       AND COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.5
        THEN ROUND(current_rate.price * 1.08, 2)
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms <= 0.3
       AND (d.d - v_today) <= 7
        THEN ROUND(current_rate.price * 0.85, 2)
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms <= 0.5
       AND (d.d - v_today) BETWEEN 7 AND 14
        THEN ROUND(current_rate.price * 0.92, 2)
      ELSE current_rate.price
    END,
    'reason', CASE
      WHEN COALESCE(inv.rooms, 0) = 0 OR COALESCE(current_rate.price, 0) = 0
        THEN 'sem_dados'
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.9
        THEN 'lotado_subir_forte'
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.8
       AND (d.d - v_today) > 14
        THEN 'alta_janela_longa'
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.7
       AND (d.d - v_today) BETWEEN 7 AND 14
        THEN 'alta_janela_media'
      WHEN COALESCE(pickup.p7, 0) >= 3
       AND COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.5
        THEN 'pickup_acelerando'
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms <= 0.3
       AND (d.d - v_today) <= 7
        THEN 'last_minute_baixo'
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms <= 0.5
       AND (d.d - v_today) BETWEEN 7 AND 14
        THEN 'pickup_lento'
      ELSE 'manter'
    END
  ) ORDER BY d.d, rt.name)
  INTO v_result
  FROM date_range d
  CROSS JOIN room_types rt
  LEFT JOIN inv         ON inv.room_type_id = rt.id
  LEFT JOIN sold        ON sold.rate_date = d.d AND sold.room_type_id = rt.id
  LEFT JOIN pickup      ON pickup.rate_date = d.d AND pickup.room_type_id = rt.id
  LEFT JOIN current_rate ON current_rate.rate_date = d.d AND current_rate.room_type_id = rt.id
  WHERE rt.property_id = p_property_id
    AND rt.active = true;

  RETURN jsonb_build_object(
    'ok', true,
    'horizon_days', p_horizon_days,
    'rows', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION yield_horizon(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- Fix yield_kpi_summary — mesmo bug
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS yield_kpi_summary(text, integer);

CREATE OR REPLACE FUNCTION yield_kpi_summary(
  p_property_id  text,
  p_horizon_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := CURRENT_DATE;
  v_total_inv         integer;
  v_total_sold        integer;
  v_avg_rate          numeric;
  v_revpar            numeric;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_horizon_days < 1 OR p_horizon_days > 90 THEN
    p_horizon_days := 30;
  END IF;

  SELECT COUNT(*)::integer * p_horizon_days INTO v_total_inv
  FROM rooms
  WHERE property_id = p_property_id AND active = true;

  SELECT COUNT(*)::integer INTO v_total_sold
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  CROSS JOIN generate_series(v_today, v_today + (p_horizon_days - 1), interval '1 day') d
  WHERE ri.property_id = p_property_id
    AND r.status IN ('tentative', 'confirmed', 'checked_in')
    AND ri.check_in_date <= d::date
    AND ri.check_out_date > d::date;

  -- ADR previsto = média de (rate_amount / nights) das reservas no horizonte
  SELECT COALESCE(AVG(ri.rate_amount / NULLIF(ri.nights, 0)), 0)::numeric(14, 2) INTO v_avg_rate
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND r.status IN ('tentative', 'confirmed', 'checked_in')
    AND ri.check_in_date < v_today + p_horizon_days
    AND ri.check_out_date > v_today;

  v_revpar := CASE WHEN v_total_inv = 0 THEN 0
                   ELSE ROUND((v_total_sold * v_avg_rate / v_total_inv)::numeric, 2)
              END;

  RETURN jsonb_build_object(
    'ok', true,
    'horizon_days', p_horizon_days,
    'total_inventory_nights', v_total_inv,
    'total_sold_nights', v_total_sold,
    'occupancy_pct', CASE WHEN v_total_inv = 0 THEN 0
                          ELSE ROUND((v_total_sold::numeric / v_total_inv * 100), 1) END,
    'avg_rate', v_avg_rate,
    'revpar', v_revpar
  );
END;
$$;

GRANT EXECUTE ON FUNCTION yield_kpi_summary(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- Seed políticas de cancelamento default — uma flexível, uma moderada,
-- uma rigorosa em CADA hotel que ainda não tem política.
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  prop record;
BEGIN
  FOR prop IN
    SELECT p.id FROM properties p
    WHERE NOT EXISTS (
      SELECT 1 FROM cancellation_policies cp WHERE cp.property_id = p.id
    )
  LOOP
    INSERT INTO cancellation_policies (
      id, property_id, code, name, description,
      free_until_hours, late_cancel_fee_pct, no_show_fee_pct,
      early_checkout_fee_pct, allow_modification, modification_until_hours,
      is_default, active
    ) VALUES
    -- Flexível
    ('cp_' || prop.id || '_flex',
     prop.id, 'FLEX', 'Flexível',
     'Cancelamento gratuito até 48h antes do check-in. Após isso, multa equivale a 1 diária.',
     48, 100, 100, 0, true, 24, true, true),
    -- Moderada
    ('cp_' || prop.id || '_mod',
     prop.id, 'MOD', 'Moderada',
     'Cancelamento gratuito até 7 dias antes. Após isso, multa de 50% do total.',
     168, 50, 100, 25, true, 48, false, true),
    -- Rigorosa / Não reembolsável
    ('cp_' || prop.id || '_strict',
     prop.id, 'STRICT', 'Não reembolsável',
     'Cancelamento sempre cobra 100% do total. Para tarifas promocionais.',
     0, 100, 100, 100, false, 0, false, true);
  END LOOP;
END $$;

COMMIT;
