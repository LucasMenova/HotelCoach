-- Migration 038: bulk_update_rates RPC.
--
-- Permite editar preços (e flags de stop_sell / CTA / CTD / allotment)
-- em massa sobre intervalos de data × room_type × rate_plan. Caso de
-- uso típico: aumentar 15% em janeiro inteiro pro tipo Standard, ou
-- bloquear venda em 24/12-25/12 pra todos os tipos.
--
-- Modos de operação:
--   · 'set'        — substitui o preço pelo valor fornecido
--   · 'multiply'   — multiplica o preço atual por um fator (1.15 = +15%)
--   · 'add'        — soma valor (positivo ou negativo) ao preço atual
--
-- Insert ou update: se a row já existe pra (rate_plan, room_type, date),
-- atualiza; senão cria. UNIQUE constraint garante idempotência.
--
-- Bandeiras opcionais (stop_sell, closed_to_arrival, closed_to_departure)
-- são aplicadas SE passadas (não-null) — permite chamada que só altera
-- preço sem mexer em flags, ou só fecha venda sem mudar preço.

BEGIN;

CREATE OR REPLACE FUNCTION bulk_update_rates(
  p_property_id    text,
  p_rate_plan_id   text,
  p_room_type_ids  text[],            -- NULL ou vazio = todos os types do plan
  p_date_start     date,
  p_date_end       date,
  p_mode           text,               -- 'set' | 'multiply' | 'add'
  p_value          numeric,
  p_stop_sell      boolean,            -- NULL = não muda
  p_cta            boolean,             -- closed_to_arrival
  p_ctd            boolean              -- closed_to_departure
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_default_price  numeric(14, 2);
  v_room_types     text[];
  v_total_dates    integer;
  v_affected_rows  integer := 0;
  v_inserted       integer := 0;
  v_d              date;
  v_rt             text;
BEGIN
  -- ─── Validações ────────────────────────────────────────────────
  IF p_property_id IS NULL OR p_rate_plan_id IS NULL THEN
    RAISE EXCEPTION 'property_id and rate_plan_id are required'
      USING ERRCODE = '22023';
  END IF;

  IF p_date_end < p_date_start THEN
    RAISE EXCEPTION 'date_end must be >= date_start' USING ERRCODE = '22023';
  END IF;

  IF p_mode NOT IN ('set', 'multiply', 'add') THEN
    RAISE EXCEPTION 'mode must be one of: set, multiply, add' USING ERRCODE = '22023';
  END IF;

  IF p_mode = 'set' AND p_value < 0 THEN
    RAISE EXCEPTION 'set mode requires non-negative value' USING ERRCODE = '22023';
  END IF;

  IF p_mode = 'multiply' AND p_value <= 0 THEN
    RAISE EXCEPTION 'multiply mode requires positive value' USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(p_property_id);

  -- Resolve room_types: se vazio, usa todos os ativos do property
  IF p_room_type_ids IS NULL OR array_length(p_room_type_ids, 1) IS NULL THEN
    SELECT array_agg(id) INTO v_room_types
      FROM room_types
      WHERE property_id = p_property_id AND active = true;
  ELSE
    v_room_types := p_room_type_ids;
  END IF;

  IF v_room_types IS NULL OR array_length(v_room_types, 1) IS NULL THEN
    RAISE EXCEPTION 'No room types found for property' USING ERRCODE = '22023';
  END IF;

  v_total_dates := (p_date_end - p_date_start)::integer + 1;

  -- ─── Loop por data × room_type ─────────────────────────────────
  -- Single transaction: ou tudo ou nada.
  FOREACH v_rt IN ARRAY v_room_types LOOP
    -- Pega default_price do room_type pro caso de não existir rate
    -- ainda (modo multiply/add precisa de valor base).
    SELECT default_price INTO v_default_price
      FROM room_types WHERE id = v_rt;
    v_default_price := COALESCE(v_default_price, 0);

    FOR v_d IN
      SELECT generate_series(p_date_start, p_date_end, '1 day'::interval)::date
    LOOP
      INSERT INTO rates (
        id, property_id, rate_plan_id, room_type_id, date,
        price, stop_sell, closed_to_arrival, closed_to_departure
      ) VALUES (
        'rt-' || replace(gen_random_uuid()::text, '-', ''),
        p_property_id, p_rate_plan_id, v_rt, v_d,
        CASE p_mode
          WHEN 'set'      THEN p_value
          WHEN 'multiply' THEN v_default_price * p_value
          WHEN 'add'      THEN GREATEST(0, v_default_price + p_value)
        END,
        COALESCE(p_stop_sell, false),
        COALESCE(p_cta, false),
        COALESCE(p_ctd, false)
      )
      ON CONFLICT (rate_plan_id, room_type_id, date) DO UPDATE SET
        price = CASE p_mode
          WHEN 'set'      THEN p_value
          WHEN 'multiply' THEN rates.price * p_value
          WHEN 'add'      THEN GREATEST(0, rates.price + p_value)
        END,
        stop_sell           = COALESCE(p_stop_sell, rates.stop_sell),
        closed_to_arrival   = COALESCE(p_cta,       rates.closed_to_arrival),
        closed_to_departure = COALESCE(p_ctd,       rates.closed_to_departure),
        updated_at          = now();

      GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
      v_inserted := v_inserted + v_affected_rows;
    END LOOP;
  END LOOP;

  -- Evento de auditoria
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('rate.updated', 'finance-intel', p_property_id, auth.uid()::text,
          'rate_bulk', p_rate_plan_id,
          jsonb_build_object(
            'mode',         p_mode,
            'value',        p_value,
            'dateStart',    p_date_start,
            'dateEnd',      p_date_end,
            'roomTypes',    v_room_types,
            'datesAffected',v_total_dates,
            'rowsAffected', v_inserted,
            'stopSell',     p_stop_sell,
            'cta',          p_cta,
            'ctd',          p_ctd
          ));

  RETURN jsonb_build_object(
    'ok',           true,
    'mode',         p_mode,
    'datesAffected',v_total_dates,
    'rowsAffected', v_inserted,
    'roomTypes',    array_length(v_room_types, 1)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION bulk_update_rates(
  text, text, text[], date, date, text, numeric, boolean, boolean, boolean
) TO authenticated;

COMMIT;
