-- Migration 074: Sprint 19 — Reviews / NPS pós-estadia.
--
-- A tabela reservation_post_stay_surveys já existia (do PMS core inicial),
-- com schema:
--   · token + status (pending/sent/responded/expired)
--   · nps_score (0-10) — método NPS clássico
--   · 4 ratings 1-5: room, staff, breakfast, cleanliness
--   · feedback text aberto
-- Estava vazia. Esta sprint:
--   1. RPCs: dashboard, list, request, submit (público via token)
--   2. Seed 20 respostas realistas (mix de promoters/passives/detractors)
--   3. UI /manager/reviews + detalhe
--
-- NPS: 9-10=promoter · 7-8=passive · 0-6=detractor.
-- Score = %promoters - %detractors (range -100 a +100).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. survey_dashboard — KPIs do topo
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS survey_dashboard(text);

CREATE OR REPLACE FUNCTION survey_dashboard(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_sent       integer;
  v_total_responded  integer;
  v_response_rate    numeric;
  v_promoters        integer;
  v_passives         integer;
  v_detractors       integer;
  v_nps              numeric;
  v_avg_room         numeric;
  v_avg_staff        numeric;
  v_avg_breakfast    numeric;
  v_avg_cleanliness  numeric;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE status IN ('sent', 'responded', 'expired')),
    COUNT(*) FILTER (WHERE status = 'responded')
  INTO v_total_sent, v_total_responded
  FROM reservation_post_stay_surveys
  WHERE property_id = p_property_id;

  v_response_rate := CASE WHEN v_total_sent > 0
                          THEN ROUND((v_total_responded::numeric / v_total_sent * 100), 1)
                          ELSE 0 END;

  SELECT
    COUNT(*) FILTER (WHERE nps_score >= 9),
    COUNT(*) FILTER (WHERE nps_score BETWEEN 7 AND 8),
    COUNT(*) FILTER (WHERE nps_score <= 6),
    AVG(rating_room),
    AVG(rating_staff),
    AVG(rating_breakfast),
    AVG(rating_cleanliness)
  INTO v_promoters, v_passives, v_detractors,
       v_avg_room, v_avg_staff, v_avg_breakfast, v_avg_cleanliness
  FROM reservation_post_stay_surveys
  WHERE property_id = p_property_id
    AND status = 'responded'
    AND nps_score IS NOT NULL;

  v_nps := CASE WHEN v_total_responded > 0
                THEN ROUND((v_promoters::numeric - v_detractors::numeric) / v_total_responded * 100)
                ELSE 0 END;

  RETURN jsonb_build_object(
    'ok', true,
    'total_sent',       COALESCE(v_total_sent, 0),
    'total_responded',  COALESCE(v_total_responded, 0),
    'response_rate',    COALESCE(v_response_rate, 0),
    'promoters',        COALESCE(v_promoters, 0),
    'passives',         COALESCE(v_passives, 0),
    'detractors',       COALESCE(v_detractors, 0),
    'nps_score',        COALESCE(v_nps, 0),
    'avg_room',         COALESCE(ROUND(v_avg_room, 2), 0),
    'avg_staff',        COALESCE(ROUND(v_avg_staff, 2), 0),
    'avg_breakfast',    COALESCE(ROUND(v_avg_breakfast, 2), 0),
    'avg_cleanliness',  COALESCE(ROUND(v_avg_cleanliness, 2), 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION survey_dashboard(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 2. survey_list — lista filtrada
-- ═══════════════════════════════════════════════════════════════════
-- p_band: 'all' | 'promoter' | 'passive' | 'detractor' | 'pending'

DROP FUNCTION IF EXISTS survey_list(text, text);

CREATE OR REPLACE FUNCTION survey_list(
  p_property_id text,
  p_band        text DEFAULT 'all'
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

  SELECT jsonb_agg(jsonb_build_object(
    'id', s.id,
    'reservation_id', s.reservation_id,
    'confirmation_code', r.confirmation_code,
    'guest_id', s.guest_id,
    'guest_name', g.full_name,
    'nps_score', s.nps_score,
    'rating_room', s.rating_room,
    'rating_staff', s.rating_staff,
    'rating_breakfast', s.rating_breakfast,
    'rating_cleanliness', s.rating_cleanliness,
    'rating_avg', CASE
      WHEN s.rating_room IS NOT NULL OR s.rating_staff IS NOT NULL
        OR s.rating_breakfast IS NOT NULL OR s.rating_cleanliness IS NOT NULL
      THEN ROUND((COALESCE(s.rating_room, 0) + COALESCE(s.rating_staff, 0) +
                  COALESCE(s.rating_breakfast, 0) + COALESCE(s.rating_cleanliness, 0))::numeric /
        NULLIF(
          (CASE WHEN s.rating_room IS NOT NULL THEN 1 ELSE 0 END) +
          (CASE WHEN s.rating_staff IS NOT NULL THEN 1 ELSE 0 END) +
          (CASE WHEN s.rating_breakfast IS NOT NULL THEN 1 ELSE 0 END) +
          (CASE WHEN s.rating_cleanliness IS NOT NULL THEN 1 ELSE 0 END), 0
        ), 2)
      ELSE NULL
    END,
    'feedback', s.feedback,
    'status', s.status,
    'sent_via', s.sent_via,
    'sent_at', s.sent_at,
    'responded_at', s.responded_at,
    'band', CASE
      WHEN s.nps_score IS NULL THEN 'pending'
      WHEN s.nps_score >= 9 THEN 'promoter'
      WHEN s.nps_score >= 7 THEN 'passive'
      ELSE 'detractor'
    END
  ) ORDER BY COALESCE(s.responded_at, s.sent_at) DESC NULLS LAST)
  INTO v_result
  FROM reservation_post_stay_surveys s
  LEFT JOIN reservations r ON r.id = s.reservation_id
  LEFT JOIN hotel_guests g ON g.id = s.guest_id
  WHERE s.property_id = p_property_id
    AND (
      p_band = 'all'
      OR (p_band = 'promoter'  AND s.nps_score >= 9)
      OR (p_band = 'passive'   AND s.nps_score BETWEEN 7 AND 8)
      OR (p_band = 'detractor' AND s.nps_score <= 6 AND s.nps_score IS NOT NULL)
      OR (p_band = 'pending'   AND s.status IN ('pending', 'sent') AND s.nps_score IS NULL)
    );

  RETURN jsonb_build_object(
    'ok', true,
    'surveys', COALESCE(v_result, '[]'::jsonb),
    'count',   jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION survey_list(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. survey_request — gera token + envia ao hóspede (cria registro)
-- ═══════════════════════════════════════════════════════════════════
-- Em prod real, isto enfileiraria o envio do email/whatsapp via
-- edge function. Aqui só cria o registro com token e marca status='sent'.

DROP FUNCTION IF EXISTS survey_request(text, text);

CREATE OR REPLACE FUNCTION survey_request(
  p_reservation_id text,
  p_channel        text DEFAULT 'email'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor       text := auth.uid()::text;
  v_property    text;
  v_guest_id    text;
  v_token       text;
  v_id          text := 'pss_' || replace(gen_random_uuid()::text, '-', '');
BEGIN
  SELECT property_id, primary_guest_id INTO v_property, v_guest_id
  FROM reservations WHERE id = p_reservation_id;

  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_channel NOT IN ('email', 'whatsapp', 'sms') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_channel');
  END IF;

  -- Idempotente: se já existe survey pendente, retorna o existente
  SELECT id, token INTO v_id, v_token
  FROM reservation_post_stay_surveys
  WHERE reservation_id = p_reservation_id
    AND status IN ('pending', 'sent')
  LIMIT 1;

  IF v_token IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'reused', true);
  END IF;

  v_token := 'pss_tok_' || substr(md5(p_reservation_id || now()::text || random()::text), 1, 32);

  INSERT INTO reservation_post_stay_surveys (
    id, reservation_id, property_id, guest_id, token,
    status, sent_via, sent_at, expires_at
  ) VALUES (
    v_id, p_reservation_id, v_property, v_guest_id, v_token,
    'sent', p_channel, now(), now() + interval '30 days'
  );

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_property, 'survey.requested', 'platform',
    v_actor, 'manager', 'reservation', p_reservation_id,
    jsonb_build_object('channel', p_channel, 'survey_id', v_id)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'reused', false);
END;
$$;

GRANT EXECUTE ON FUNCTION survey_request(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. survey_submit — guest submete via token (público via SECURITY DEFINER)
-- ═══════════════════════════════════════════════════════════════════
-- Endpoint público — não checa RLS. Token é o único gate.

DROP FUNCTION IF EXISTS survey_submit(text, integer, integer, integer, integer, integer, text);

CREATE OR REPLACE FUNCTION survey_submit(
  p_token            text,
  p_nps_score        integer,
  p_rating_room      integer DEFAULT NULL,
  p_rating_staff     integer DEFAULT NULL,
  p_rating_breakfast integer DEFAULT NULL,
  p_rating_cleanliness integer DEFAULT NULL,
  p_feedback         text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_survey   record;
BEGIN
  SELECT * INTO v_survey
  FROM reservation_post_stay_surveys
  WHERE token = p_token;

  IF v_survey.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;

  IF v_survey.status = 'responded' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_responded');
  END IF;

  IF v_survey.expires_at < now() THEN
    UPDATE reservation_post_stay_surveys SET status = 'expired' WHERE id = v_survey.id;
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  IF p_nps_score < 0 OR p_nps_score > 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_nps_score');
  END IF;

  UPDATE reservation_post_stay_surveys SET
    nps_score          = p_nps_score,
    rating_room        = p_rating_room,
    rating_staff       = p_rating_staff,
    rating_breakfast   = p_rating_breakfast,
    rating_cleanliness = p_rating_cleanliness,
    feedback           = NULLIF(TRIM(p_feedback), ''),
    status             = 'responded',
    responded_at       = now()
  WHERE id = v_survey.id;

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_survey.property_id, 'survey.submitted', 'platform',
    NULL, 'guest', 'survey', v_survey.id,
    jsonb_build_object('nps_score', p_nps_score, 'reservation_id', v_survey.reservation_id)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_survey.id);
END;
$$;

-- Público: anônimo pode submeter via token (não chamado direto pelo client
-- porque o token vem do email — Resend webhook ou edge function chama)
GRANT EXECUTE ON FUNCTION survey_submit(text, integer, integer, integer, integer, integer, text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- SEED — 20 surveys realistas no demo hotel
-- ═══════════════════════════════════════════════════════════════════

-- Helper: escolhe 20 reservas checked_out diferentes
WITH eligible AS (
  SELECT r.id AS reservation_id, r.primary_guest_id, r.confirmation_code
  FROM reservations r
  WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_out'
  ORDER BY r.created_at DESC
  LIMIT 20
),
indexed AS (
  SELECT *, ROW_NUMBER() OVER () AS rn FROM eligible
)
INSERT INTO reservation_post_stay_surveys (
  id, reservation_id, property_id, guest_id, token,
  nps_score, feedback,
  rating_room, rating_staff, rating_breakfast, rating_cleanliness,
  sent_at, sent_via, responded_at, expires_at, status
)
SELECT
  'pss-seed-' || lpad(rn::text, 2, '0'),
  reservation_id, 'hc-demo-01', primary_guest_id,
  'pss_seed_tok_' || substr(md5(reservation_id), 1, 24),
  -- NPS distribution: 9-10 (60%), 7-8 (25%), 0-6 (15%) — bom hotel mas com problemas
  CASE
    WHEN rn <= 12 THEN 8 + (rn % 3)               -- 12 promoters (8-10)
    WHEN rn <= 17 THEN 7 + (rn % 2)               -- 5 passives (7-8)
    ELSE 4 + (rn % 4)                             -- 3 detractors (4-7 alguns)
  END,
  -- Feedbacks variados
  CASE rn
    WHEN 1  THEN 'Atendimento impecável. A Marcela foi maravilhosa! Voltaremos com certeza.'
    WHEN 2  THEN 'Adorei o quarto e o café da manhã caprichado. Único ponto: estacionamento apertado.'
    WHEN 3  THEN 'Hotel excelente. Café muito completo, bons frutos e pães fresquinhos.'
    WHEN 4  THEN 'Limpeza nota 10. Ambiente acolhedor.'
    WHEN 5  THEN 'Localização ótima e equipe gentil. Super recomendo.'
    WHEN 6  THEN 'Dormi muito bem. Cama confortável e blackout perfeito.'
    WHEN 7  THEN 'Equipe atenciosa e ambiente charmoso. Pet-friendly de verdade!'
    WHEN 8  THEN NULL
    WHEN 9  THEN 'Tudo nos conformes. Café poderia ter mais opções vegetarianas.'
    WHEN 10 THEN 'Hotel bom, voltaria. Recepção poderia ser mais ágil em horário de pico.'
    WHEN 11 THEN 'Experiência muito boa. Indicaria pra família.'
    WHEN 12 THEN 'Adorei a decoração. Charmoso!'
    WHEN 13 THEN 'Foi ok. Wifi instável no quarto 301 — precisei usar 4G várias vezes.'
    WHEN 14 THEN 'Café fraco comparado a outros hotéis dessa faixa. O resto foi bom.'
    WHEN 15 THEN 'Estadia ok, mas o chuveiro do banheiro vazou na 2ª noite. Demorou 4h pra resolver.'
    WHEN 16 THEN NULL
    WHEN 17 THEN 'Esperava mais pelo preço. Quarto pequeno e barulhento (vi rua).'
    WHEN 18 THEN 'Recepcionista da noite foi grosseira ao pedir um cobertor extra. Decepcionante.'
    WHEN 19 THEN 'Cobertor com mancha amarelada — foi trocado mas ficou a impressão. Limpeza precisa de atenção.'
    WHEN 20 THEN 'Ar-condicionado quebrou na 1ª noite, ficamos sem dormir até resolverem na manhã seguinte.'
  END,
  -- ratings: promoters 4-5, passives 3-4, detractors 1-3
  CASE WHEN rn <= 12 THEN 4 + (rn % 2) WHEN rn <= 17 THEN 3 + (rn % 2) ELSE 1 + (rn % 3) END,
  CASE WHEN rn <= 12 THEN 4 + (rn % 2) WHEN rn <= 17 THEN 3 + (rn % 2) ELSE 1 + (rn % 3) END,
  CASE WHEN rn <= 12 THEN 4 + (rn % 2) WHEN rn <= 17 THEN 3 + (rn % 2) ELSE 1 + (rn % 3) END,
  CASE WHEN rn <= 12 THEN 5                  WHEN rn <= 17 THEN 4                  ELSE 2 + (rn % 2) END,
  -- Datas: distribuídas nos últimos 60 dias
  now() - (rn * interval '3 days'),
  CASE WHEN rn % 2 = 0 THEN 'email' ELSE 'whatsapp' END,
  now() - (rn * interval '3 days') + interval '2 days',  -- respondeu 2 dias depois
  now() + interval '30 days',
  'responded'
FROM indexed
ON CONFLICT (id) DO NOTHING;

-- 5 surveys ainda pendentes (sent mas sem resposta)
WITH eligible AS (
  SELECT r.id AS reservation_id, r.primary_guest_id
  FROM reservations r
  WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_out'
    AND r.id NOT IN (SELECT reservation_id FROM reservation_post_stay_surveys WHERE property_id = 'hc-demo-01')
  ORDER BY r.created_at DESC
  LIMIT 5
),
indexed AS (
  SELECT *, ROW_NUMBER() OVER () AS rn FROM eligible
)
INSERT INTO reservation_post_stay_surveys (
  id, reservation_id, property_id, guest_id, token,
  sent_at, sent_via, expires_at, status
)
SELECT
  'pss-pending-' || lpad(rn::text, 2, '0'),
  reservation_id, 'hc-demo-01', primary_guest_id,
  'pss_pend_tok_' || substr(md5(reservation_id || rn::text), 1, 24),
  now() - (rn * interval '1 day'),
  CASE WHEN rn % 2 = 0 THEN 'email' ELSE 'whatsapp' END,
  now() + interval '29 days',
  'sent'
FROM indexed
ON CONFLICT (id) DO NOTHING;

COMMIT;
