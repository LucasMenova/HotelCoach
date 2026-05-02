-- Migration 067: Sprint 16 — Guest CRM.
--
-- Hotel boutique vive de hóspede recorrente. Esta sprint dá ao gerente
-- a visão de:
--   1. Histórico completo do hóspede (estadias, gasto, ADR médio)
--   2. Segmentação automática (VIP, Frequente, Dormente, Aniversariante)
--   3. Lifetime value (LTV) calculado a partir das reservas reais
--
-- Sem nova tabela — agregamos em cima de hotel_guests + reservations +
-- reservation_items. Adicionamos só uma coluna loyalty_tier pra override
-- manual do gerente quando ele quiser elevar alguém pra VIP fora da
-- regra automática.
--
-- RPCs novos:
--   1. guest_crm_segments(property_id) — KPIs dos 5 segmentos
--   2. guest_crm_search(property_id, query, segment) — lista com stats
--   3. guest_crm_detail(property_id, guest_id) — detalhe completo +
--      timeline de estadias + próxima reserva (se houver)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- Coluna loyalty_tier (override manual)
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE hotel_guests
  ADD COLUMN IF NOT EXISTS loyalty_tier text
  CHECK (loyalty_tier IS NULL OR loyalty_tier IN ('bronze', 'silver', 'gold', 'vip'));

CREATE INDEX IF NOT EXISTS idx_hotel_guests_loyalty
  ON hotel_guests (property_id, loyalty_tier) WHERE loyalty_tier IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════
-- guest_crm_segments — KPIs agregados (1 chamada pra topo da página)
-- ═══════════════════════════════════════════════════════════════════
-- Define cada segmento com a mesma regra usada em guest_crm_search
-- pra os números baterem.

DROP FUNCTION IF EXISTS guest_crm_segments(text);

CREATE OR REPLACE FUNCTION guest_crm_segments(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today      date := CURRENT_DATE;
  v_curr_month integer := EXTRACT(MONTH FROM v_today)::integer;
  v_total      integer;
  v_vips       integer;
  v_frequent   integer;
  v_dormant    integer;
  v_birthday   integer;
  v_new        integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  WITH stays AS (
    SELECT
      g.id,
      g.loyalty_tier,
      g.date_of_birth,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0) AS stays_count,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0) AS ltv,
      MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
    FROM hotel_guests g
    LEFT JOIN reservations r        ON r.primary_guest_id = g.id AND r.property_id = p_property_id
    LEFT JOIN reservation_items ri  ON ri.reservation_id = r.id
    WHERE g.property_id = p_property_id
    GROUP BY g.id, g.loyalty_tier, g.date_of_birth
  )
  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE loyalty_tier = 'vip' OR stays_count >= 5 OR ltv >= 10000),
    COUNT(*) FILTER (WHERE stays_count BETWEEN 3 AND 4 AND COALESCE(loyalty_tier, '') <> 'vip' AND ltv < 10000),
    COUNT(*) FILTER (WHERE stays_count >= 1 AND last_stay IS NOT NULL AND last_stay < v_today - 180),
    COUNT(*) FILTER (WHERE date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM date_of_birth)::integer = v_curr_month),
    COUNT(*) FILTER (WHERE stays_count = 0)
  INTO v_total, v_vips, v_frequent, v_dormant, v_birthday, v_new
  FROM stays;

  RETURN jsonb_build_object(
    'ok', true,
    'total', COALESCE(v_total, 0),
    'vips', COALESCE(v_vips, 0),
    'frequent', COALESCE(v_frequent, 0),
    'dormant', COALESCE(v_dormant, 0),
    'birthday_this_month', COALESCE(v_birthday, 0),
    'new', COALESCE(v_new, 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION guest_crm_segments(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- guest_crm_search — lista de hóspedes com stats e filtro por segmento
-- ═══════════════════════════════════════════════════════════════════
-- p_query: search por nome, email, doc, phone (case-insensitive)
-- p_segment: 'all' | 'vip' | 'frequent' | 'dormant' | 'birthday' | 'new'

DROP FUNCTION IF EXISTS guest_crm_search(text, text, text);

CREATE OR REPLACE FUNCTION guest_crm_search(
  p_property_id text,
  p_query       text DEFAULT NULL,
  p_segment     text DEFAULT 'all'
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today      date := CURRENT_DATE;
  v_curr_month integer := EXTRACT(MONTH FROM v_today)::integer;
  v_q          text := COALESCE(NULLIF(TRIM(p_query), ''), NULL);
  v_result     jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  WITH stays AS (
    SELECT
      g.id,
      g.full_name,
      g.email,
      g.phone,
      g.document_number,
      g.document_type,
      g.nationality,
      g.city,
      g.loyalty_tier,
      g.date_of_birth,
      g.created_at,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric(14,2) AS ltv,
      MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay,
      AVG(CASE WHEN r.status = 'checked_out' AND ri.nights > 0
               THEN ri.rate_amount / ri.nights ELSE NULL END)::numeric(14,2) AS avg_adr
    FROM hotel_guests g
    LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = p_property_id
    LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE g.property_id = p_property_id
      AND (
        v_q IS NULL
        OR g.full_name       ILIKE '%' || v_q || '%'
        OR g.email           ILIKE '%' || v_q || '%'
        OR g.phone           ILIKE '%' || v_q || '%'
        OR g.document_number ILIKE '%' || v_q || '%'
      )
    GROUP BY g.id
  ),
  classified AS (
    SELECT
      s.*,
      CASE
        WHEN s.loyalty_tier = 'vip' OR s.stays_count >= 5 OR s.ltv >= 10000 THEN 'vip'
        WHEN s.stays_count BETWEEN 3 AND 4 THEN 'frequent'
        WHEN s.stays_count >= 1 AND s.last_stay IS NOT NULL AND s.last_stay < v_today - 180 THEN 'dormant'
        WHEN s.stays_count = 0 THEN 'new'
        ELSE 'regular'
      END AS segment,
      CASE
        WHEN s.date_of_birth IS NOT NULL
         AND EXTRACT(MONTH FROM s.date_of_birth)::integer = v_curr_month THEN true
        ELSE false
      END AS birthday_month
    FROM stays s
  ),
  filtered AS (
    SELECT * FROM classified
    WHERE (
      p_segment = 'all'
      OR p_segment = segment
      OR (p_segment = 'birthday' AND birthday_month = true)
    )
  )
  SELECT jsonb_agg(jsonb_build_object(
    'id', f.id,
    'full_name', f.full_name,
    'email', f.email,
    'phone', f.phone,
    'document_number', f.document_number,
    'document_type', f.document_type,
    'nationality', f.nationality,
    'city', f.city,
    'loyalty_tier', f.loyalty_tier,
    'date_of_birth', f.date_of_birth,
    'stays_count', f.stays_count,
    'ltv', f.ltv,
    'last_stay', f.last_stay,
    'avg_adr', COALESCE(f.avg_adr, 0),
    'segment', f.segment,
    'birthday_month', f.birthday_month
  ) ORDER BY
    -- VIPs primeiro, depois frequentes, depois LTV desc
    CASE f.segment
      WHEN 'vip' THEN 1
      WHEN 'frequent' THEN 2
      WHEN 'regular' THEN 3
      WHEN 'dormant' THEN 4
      ELSE 5
    END,
    f.ltv DESC NULLS LAST,
    f.full_name
  )
  INTO v_result
  FROM filtered f;

  RETURN jsonb_build_object(
    'ok', true,
    'guests', COALESCE(v_result, '[]'::jsonb),
    'count', jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION guest_crm_search(text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- guest_crm_detail — detalhe completo + timeline + próxima reserva
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS guest_crm_detail(text, text);

CREATE OR REPLACE FUNCTION guest_crm_detail(
  p_property_id text,
  p_guest_id    text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today        date := CURRENT_DATE;
  v_guest        jsonb;
  v_stats        jsonb;
  v_history      jsonb;
  v_next         jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Hóspede
  SELECT to_jsonb(g) INTO v_guest
  FROM hotel_guests g
  WHERE g.id = p_guest_id AND g.property_id = p_property_id;

  IF v_guest IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  -- Stats agregados
  SELECT jsonb_build_object(
    'stays_count', COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer,
    'total_nights', COALESCE(SUM(CASE WHEN r.status = 'checked_out' THEN ri.nights ELSE 0 END), 0)::integer,
    'ltv', COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric(14,2),
    'avg_adr', COALESCE(AVG(CASE WHEN r.status = 'checked_out' AND ri.nights > 0
                                  THEN ri.rate_amount / ri.nights ELSE NULL END), 0)::numeric(14,2),
    'first_stay', MIN(CASE WHEN r.status = 'checked_out' THEN ri.check_in_date ELSE NULL END),
    'last_stay',  MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END),
    'no_show_count', COALESCE(SUM(CASE WHEN r.status = 'no_show' THEN 1 ELSE 0 END), 0)::integer,
    'cancel_count', COALESCE(SUM(CASE WHEN r.status = 'cancelled' THEN 1 ELSE 0 END), 0)::integer
  )
  INTO v_stats
  FROM reservations r
  LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
  WHERE r.primary_guest_id = p_guest_id AND r.property_id = p_property_id;

  -- Histórico (últimas 50)
  SELECT jsonb_agg(jsonb_build_object(
    'reservation_id', r.id,
    'confirmation_code', r.confirmation_code,
    'status', r.status,
    'check_in_date', ri.check_in_date,
    'check_out_date', ri.check_out_date,
    'nights', ri.nights,
    'room_type_name', rt.name,
    'room_number', rm.number,
    'rate_amount', ri.rate_amount,
    'total_amount', r.total_amount,
    'created_at', r.created_at
  ) ORDER BY ri.check_in_date DESC NULLS LAST)
  INTO v_history
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  LEFT JOIN room_types rt   ON rt.id = ri.room_type_id
  LEFT JOIN rooms rm        ON rm.id = ri.room_id
  WHERE r.primary_guest_id = p_guest_id
    AND r.property_id = p_property_id
  LIMIT 50;

  -- Próxima reserva (futura confirmada)
  SELECT jsonb_build_object(
    'reservation_id', r.id,
    'confirmation_code', r.confirmation_code,
    'status', r.status,
    'check_in_date', ri.check_in_date,
    'check_out_date', ri.check_out_date,
    'room_type_name', rt.name,
    'room_number', rm.number
  )
  INTO v_next
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  LEFT JOIN room_types rt   ON rt.id = ri.room_type_id
  LEFT JOIN rooms rm        ON rm.id = ri.room_id
  WHERE r.primary_guest_id = p_guest_id
    AND r.property_id = p_property_id
    AND r.status IN ('tentative', 'confirmed', 'checked_in')
    AND ri.check_in_date >= v_today
  ORDER BY ri.check_in_date ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'guest', v_guest,
    'stats', v_stats,
    'history', COALESCE(v_history, '[]'::jsonb),
    'next_reservation', v_next
  );
END;
$$;

GRANT EXECUTE ON FUNCTION guest_crm_detail(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- guest_set_loyalty_tier — manager ajusta tier manualmente
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS guest_set_loyalty_tier(text, text, text);

CREATE OR REPLACE FUNCTION guest_set_loyalty_tier(
  p_property_id text,
  p_guest_id    text,
  p_tier        text  -- null pra remover override
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor text := auth.uid()::text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_tier IS NOT NULL AND p_tier NOT IN ('bronze', 'silver', 'gold', 'vip') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_tier');
  END IF;

  UPDATE hotel_guests
  SET loyalty_tier = p_tier,
      updated_at = now()
  WHERE id = p_guest_id AND property_id = p_property_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'guest.loyalty_tier_changed', 'main_app',
    v_actor, 'manager',
    'hotel_guest', p_guest_id,
    jsonb_build_object('tier', p_tier)
  );

  RETURN jsonb_build_object('ok', true, 'tier', p_tier);
END;
$$;

GRANT EXECUTE ON FUNCTION guest_set_loyalty_tier(text, text, text) TO authenticated;

COMMIT;
