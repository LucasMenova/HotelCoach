-- Migration 064: Sprint 15 — Yield Management.
--
-- Objetivo: o sistema sugere tarifa pra cada dia × tipo de quarto nos
-- próximos N dias, baseado em ocupação prevista e velocidade de pickup
-- (quantas reservas entraram nos últimos 7d). Heurísticas:
--
--   Ocupação alta + dia distante  → subir tarifa (mais demanda)
--   Ocupação baixa + dia próximo  → baixar tarifa (last-minute)
--   Pickup acelerando (>= 3 nos últimos 7d pra UMA data) → reforça subida
--
-- Tabelas novas:
--   1. rate_suggestion_log — auditoria de sugestões aceitas/rejeitadas
--      (não bloqueia, é só pra ver depois "essa subida valeu a pena?")
--
-- RPCs:
--   1. yield_horizon(property_id, horizon_days) — retorna array com
--      ocupação prevista, pickup, tarifa atual, sugerida e razão pra
--      cada (date, room_type) dos próximos N dias
--   2. yield_apply_suggestion(property_id, date, room_type_id, new_price)
--      — aplica a nova tarifa em TODOS os rate_plans desse room_type
--      pro dia escolhido + grava log

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Log de sugestões (auditoria)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS rate_suggestion_log (
  id              text PRIMARY KEY DEFAULT 'rsl_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  rate_date       date NOT NULL,
  room_type_id    text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  previous_price  numeric(14, 2) NOT NULL,
  suggested_price numeric(14, 2) NOT NULL,
  applied_price   numeric(14, 2),                -- preenche se foi aplicada
  decision        text NOT NULL CHECK (decision IN ('applied', 'rejected', 'pending')),
  reason          text,
  occupancy_pct   numeric(5, 2),
  pickup_d7       integer,
  decided_by      text REFERENCES profiles(id) ON DELETE SET NULL,
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rate_suggestion_property_date
  ON rate_suggestion_log (property_id, rate_date DESC);

ALTER TABLE rate_suggestion_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rsl_read ON rate_suggestion_log;
CREATE POLICY rsl_read ON rate_suggestion_log
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS rsl_write ON rate_suggestion_log;
CREATE POLICY rsl_write ON rate_suggestion_log
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 2. yield_horizon — retorna sugestão por data × room_type
-- ═══════════════════════════════════════════════════════════════════
-- Output: array de objetos com:
--   date, room_type_id, room_type_name, inventory, sold, occupancy_pct,
--   current_price, suggested_price, delta_pct, pickup_d7, reason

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

  -- Sanitize horizonte (1..90 dias)
  IF p_horizon_days < 1 OR p_horizon_days > 90 THEN
    p_horizon_days := 30;
  END IF;

  WITH date_range AS (
    SELECT generate_series(v_today, v_today + (p_horizon_days - 1), interval '1 day')::date AS d
  ),
  -- Inventário físico por room_type (quartos ativos)
  inv AS (
    SELECT room_type_id, COUNT(*)::integer AS rooms
    FROM rooms
    WHERE property_id = p_property_id AND active = true
      AND room_type_id IS NOT NULL
    GROUP BY room_type_id
  ),
  -- Vendido por (data, room_type) — counts reservation_items que cobrem aquela noite
  sold AS (
    SELECT
      d.d                                 AS rate_date,
      ri.room_type_id                     AS room_type_id,
      COUNT(*)::integer                   AS sold_count,
      AVG(ri.nightly_rate)::numeric(14,2) AS avg_sold_rate
    FROM date_range d
    JOIN reservation_items ri
      ON ri.property_id = p_property_id
     AND ri.check_in_date <= d.d
     AND ri.check_out_date > d.d
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE r.status IN ('tentative', 'confirmed', 'checked_in')
    GROUP BY d.d, ri.room_type_id
  ),
  -- Pickup últimos 7 dias: reservas CRIADAS nos últimos 7d que tem
  -- noites caindo nas datas do horizonte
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
  -- Tarifa atual: mediana dos rate_plans pra (data, room_type) — pegamos
  -- o BAR (Best Available Rate) ou primeiro plano público encontrado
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
    -- Sugestão heurística simples:
    'suggested_price', CASE
      WHEN COALESCE(inv.rooms, 0) = 0 OR COALESCE(current_rate.price, 0) = 0 THEN 0
      -- Quase lotado em qualquer janela: subir forte
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.9
        THEN ROUND(current_rate.price * 1.30, 2)
      -- Alta + janela > 14d: subir bastante
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.8
       AND (d.d - v_today) > 14
        THEN ROUND(current_rate.price * 1.20, 2)
      -- Alta + janela 7-14d: subir moderado
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.7
       AND (d.d - v_today) BETWEEN 7 AND 14
        THEN ROUND(current_rate.price * 1.12, 2)
      -- Pickup acelerando (>= 3 reservas em 7d) reforça subida moderada
      WHEN COALESCE(pickup.p7, 0) >= 3
       AND COALESCE(sold.sold_count, 0)::numeric / inv.rooms >= 0.5
        THEN ROUND(current_rate.price * 1.08, 2)
      -- Vazio + last-minute (≤7d): desconto
      WHEN COALESCE(sold.sold_count, 0)::numeric / inv.rooms <= 0.3
       AND (d.d - v_today) <= 7
        THEN ROUND(current_rate.price * 0.85, 2)
      -- Médio-baixo + 8-14d: desconto leve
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
-- 3. yield_apply_suggestion — aplica a nova tarifa em todos os
--    rate_plans pro (data, room_type) escolhido
-- ═══════════════════════════════════════════════════════════════════
-- Multiplicador: nova_tarifa / tarifa_atual_média. Aplicamos o mesmo
-- multiplicador em CADA rate_plan pra preservar a estrutura (BAR vs
-- non-refundable mais barata, etc) — não achatamos todo mundo no
-- mesmo preço. Isso é o que yielders profissionais esperam.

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

  -- Tarifa média atual pra calcular multiplicador
  SELECT AVG(price)::numeric(14, 2) INTO v_avg_old
  FROM rates
  WHERE property_id = p_property_id
    AND date = p_rate_date
    AND room_type_id = p_room_type_id;

  IF v_avg_old IS NULL OR v_avg_old = 0 THEN
    -- Sem rates ainda: criamos linha pro rate_plan público de menor min_los
    -- (fallback raro — quase sempre tem rates)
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

  -- Log de auditoria
  INSERT INTO rate_suggestion_log (
    property_id, rate_date, room_type_id,
    previous_price, suggested_price, applied_price,
    decision, decided_by, decided_at
  ) VALUES (
    p_property_id, p_rate_date, p_room_type_id,
    v_avg_old, p_new_price, p_new_price,
    'applied', v_actor, now()
  );

  -- Event log
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'yield.suggestion_applied', 'main_app',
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
-- 4. yield_kpi_summary — KPIs do horizonte completo (1 chamada)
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
  v_suggestions_up    integer;
  v_suggestions_down  integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_horizon_days < 1 OR p_horizon_days > 90 THEN
    p_horizon_days := 30;
  END IF;

  -- Inventário total = quartos ativos × N dias
  SELECT COUNT(*)::integer * p_horizon_days INTO v_total_inv
  FROM rooms
  WHERE property_id = p_property_id AND active = true;

  -- Sold = soma de noites vendidas no horizonte
  SELECT COUNT(*)::integer INTO v_total_sold
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  CROSS JOIN generate_series(v_today, v_today + (p_horizon_days - 1), interval '1 day') d
  WHERE ri.property_id = p_property_id
    AND r.status IN ('tentative', 'confirmed', 'checked_in')
    AND ri.check_in_date <= d::date
    AND ri.check_out_date > d::date;

  -- ADR previsto (média das tarifas vendidas)
  SELECT COALESCE(AVG(ri.nightly_rate), 0)::numeric(14, 2) INTO v_avg_rate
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

COMMIT;
