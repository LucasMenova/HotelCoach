-- Migration 055: Sprint 10 — Compliance BR + hóspede-facing.
--
-- Adiciona:
--   1. Pre-check-in online — token público, dados preenchidos pelo hóspede
--      antes de chegar (regulação MTur 2026 sugere via gov.br)
--   2. Survey pós-stay — NPS + feedback, link D+1 checkout
--   3. Communications log — histórico de mensagens enviadas (WhatsApp/email/SMS)
--   4. Templates de mensagem — pré-arrival D-3, D-1, in-house, post-stay
--   5. Government submissions — log de envios pro Cadastur/MTur (provider stub)

BEGIN;

-- ─── 1. Pre-check-in tokens (links públicos sem auth) ───────────────

CREATE TABLE IF NOT EXISTS reservation_checkin_tokens (
  token text PRIMARY KEY,
  reservation_id text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,

  expires_at timestamptz NOT NULL,
  used_at timestamptz,                  -- quando hóspede submeteu
  approved_at timestamptz,              -- quando recepção validou
  approved_by text REFERENCES profiles(id) ON DELETE SET NULL,

  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_checkin_tokens_reservation
  ON reservation_checkin_tokens (reservation_id);
CREATE INDEX IF NOT EXISTS idx_checkin_tokens_active
  ON reservation_checkin_tokens (expires_at) WHERE used_at IS NULL;

-- Sem RLS — leitura pública via RPC validate_checkin_token (precisa do token)
ALTER TABLE reservation_checkin_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS checkin_tokens_manager ON reservation_checkin_tokens;
CREATE POLICY checkin_tokens_manager ON reservation_checkin_tokens
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- Pré-checkin data — dados que o hóspede preenche via link público.
-- O RLS é pelo property mas o INSERT acontece via RPC SECURITY DEFINER
-- que valida o token antes (pula RLS).
CREATE TABLE IF NOT EXISTS reservation_pre_checkin_data (
  id text PRIMARY KEY,
  reservation_id text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  token text NOT NULL REFERENCES reservation_checkin_tokens(token) ON DELETE CASCADE,

  -- Dados oficiais (espelhamento do FNRH)
  full_name text NOT NULL,
  document_type text,
  document_number text,
  document_country text DEFAULT 'BR',
  date_of_birth date,
  nationality text,
  gender text,
  profession text,

  -- Contato
  email text,
  phone text,

  -- Endereço
  address text,
  city text,
  state text,
  country text,
  zip_code text,

  -- Viagem
  arrival_time_estimate text,
  travel_purpose text,                  -- 'tourism', 'business', 'event', 'health', 'other'
  travel_origin_city text,
  travel_destination_city text,         -- normalmente cidade do hotel
  transport_means text,                 -- 'car', 'plane', 'bus', 'other'

  -- Acompanhantes (jsonb pra flexibilidade)
  companions jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- Documento foto/scan
  document_photo_path text,             -- Storage path

  -- Aceites
  terms_accepted_at timestamptz,
  privacy_accepted_at timestamptz,
  marketing_opt_in boolean DEFAULT false,

  submitted_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  approved_by text REFERENCES profiles(id) ON DELETE SET NULL,
  rejection_reason text,

  status text NOT NULL DEFAULT 'submitted' CHECK (status IN (
    'submitted',     -- hóspede preencheu
    'approved',      -- recepção validou
    'rejected',      -- recepção pediu correção
    'amended'        -- hóspede corrigiu após reject
  ))
);

CREATE INDEX IF NOT EXISTS idx_pre_checkin_property_status
  ON reservation_pre_checkin_data (property_id, status, submitted_at DESC);

ALTER TABLE reservation_pre_checkin_data ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pre_checkin_manager ON reservation_pre_checkin_data;
CREATE POLICY pre_checkin_manager ON reservation_pre_checkin_data
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ─── 2. Post-stay surveys (NPS) ─────────────────────────────────────

CREATE TABLE IF NOT EXISTS reservation_post_stay_surveys (
  id text PRIMARY KEY,
  reservation_id text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  token text NOT NULL UNIQUE,

  -- NPS
  nps_score integer CHECK (nps_score IS NULL OR (nps_score >= 0 AND nps_score <= 10)),
  feedback text,

  -- Sub-scores opcionais (1-5)
  rating_room integer CHECK (rating_room IS NULL OR (rating_room >= 1 AND rating_room <= 5)),
  rating_staff integer CHECK (rating_staff IS NULL OR (rating_staff >= 1 AND rating_staff <= 5)),
  rating_breakfast integer CHECK (rating_breakfast IS NULL OR (rating_breakfast >= 1 AND rating_breakfast <= 5)),
  rating_cleanliness integer CHECK (rating_cleanliness IS NULL OR (rating_cleanliness >= 1 AND rating_cleanliness <= 5)),

  sent_at timestamptz,
  sent_via text CHECK (sent_via IN ('whatsapp', 'email', 'sms') OR sent_via IS NULL),
  responded_at timestamptz,
  expires_at timestamptz NOT NULL,

  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending',       -- gerada, ainda não enviada
    'sent',          -- enviada ao hóspede
    'responded',     -- hóspede respondeu
    'expired'
  ))
);

CREATE INDEX IF NOT EXISTS idx_surveys_property
  ON reservation_post_stay_surveys (property_id, status, responded_at DESC);
CREATE INDEX IF NOT EXISTS idx_surveys_nps
  ON reservation_post_stay_surveys (property_id, nps_score)
  WHERE nps_score IS NOT NULL;

ALTER TABLE reservation_post_stay_surveys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS surveys_manager ON reservation_post_stay_surveys;
CREATE POLICY surveys_manager ON reservation_post_stay_surveys
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ─── 3. Communications log ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS reservation_communications (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id text REFERENCES reservations(id) ON DELETE CASCADE,
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,

  kind text NOT NULL CHECK (kind IN (
    'pre_arrival_d3',     -- 3 dias antes
    'pre_arrival_d1',     -- 1 dia antes
    'pre_checkin_link',   -- link manual pra preencher
    'in_house_welcome',   -- chegou
    'in_house_request',   -- mensagem operacional
    'post_stay_survey',   -- NPS pós-saída
    'post_stay_thanks',   -- agradecimento
    'manual'              -- envio manual da recepção
  )),

  channel text NOT NULL CHECK (channel IN ('whatsapp', 'email', 'sms', 'in_app')),
  recipient text NOT NULL,             -- número/email
  subject text,                        -- só email
  content text NOT NULL,

  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued',        -- aguardando envio
    'sent',          -- saiu pro provider
    'delivered',     -- chegou ao destinatário
    'read',          -- foi lido (se canal suporta — WhatsApp/email)
    'failed',
    'cancelled'
  )),

  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  error_message text,

  -- Provider tracking
  provider text,                       -- 'twilio', 'sendgrid', 'manual', etc.
  provider_id text,                    -- ID do envio no provider
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_comms_reservation
  ON reservation_communications (reservation_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_comms_property_kind
  ON reservation_communications (property_id, kind, status);

ALTER TABLE reservation_communications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS comms_manager ON reservation_communications;
CREATE POLICY comms_manager ON reservation_communications
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ─── 4. Communication templates ─────────────────────────────────────

CREATE TABLE IF NOT EXISTS communication_templates (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  kind text NOT NULL,                  -- mesmo enum de reservation_communications.kind
  channel text NOT NULL,
  language text NOT NULL DEFAULT 'pt-BR',

  subject text,                        -- só email
  body text NOT NULL,                  -- suporta {{guest_name}}, {{check_in_date}}, {{hotel_name}}, {{checkin_link}}, {{survey_link}}

  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (property_id, kind, channel, language)
);

CREATE INDEX IF NOT EXISTS idx_templates_property
  ON communication_templates (property_id, active, kind);

ALTER TABLE communication_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS templates_manager ON communication_templates;
CREATE POLICY templates_manager ON communication_templates
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ─── 5. Government submissions (Cadastur / FNRH gov.br) ─────────────

CREATE TABLE IF NOT EXISTS government_submissions (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  reservation_id text REFERENCES reservations(id) ON DELETE SET NULL,

  kind text NOT NULL CHECK (kind IN (
    'fnrh',              -- Ficha Nacional de Registro de Hóspede (Cadastur)
    'sefaz_check_in',    -- gov.br MTur SCIH (regulação 2026)
    'cadastur_export',   -- batch de FNRH
    'sefaz_other'
  )),

  provider text NOT NULL DEFAULT 'manual',  -- 'manual', 'cadastur_api', 'gov_br_api'
  protocol_number text,                     -- número devolvido pelo gov

  payload jsonb NOT NULL,
  response jsonb,

  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'sent', 'accepted', 'rejected', 'cancelled'
  )),
  error_message text,

  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  accepted_at timestamptz,
  rejected_at timestamptz,

  created_by text REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_gov_property_status
  ON government_submissions (property_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gov_guest
  ON government_submissions (guest_id, kind);

ALTER TABLE government_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gov_manager ON government_submissions;
CREATE POLICY gov_manager ON government_submissions
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- ─── 6. RPCs ────────────────────────────────────────────────────────

-- Gera token de pré-checkin pra reserva
CREATE OR REPLACE FUNCTION generate_pre_checkin_token(
  p_reservation_id text,
  p_expires_in_days integer DEFAULT 7
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_guest_id text;
  v_user_id text;
  v_token text;
BEGIN
  SELECT property_id, primary_guest_id INTO v_property_id, v_guest_id
  FROM reservations WHERE id = p_reservation_id;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;
  -- Token humanamente legível mas único
  v_token := encode(gen_random_bytes(18), 'base64');
  v_token := replace(replace(replace(v_token, '+', '-'), '/', '_'), '=', '');

  INSERT INTO reservation_checkin_tokens (
    token, reservation_id, property_id, guest_id, expires_at, created_by
  ) VALUES (
    v_token, p_reservation_id, v_property_id, v_guest_id,
    now() + (p_expires_in_days || ' days')::interval, v_user_id
  );

  RETURN jsonb_build_object('ok', true, 'token', v_token);
END;
$$;

GRANT EXECUTE ON FUNCTION generate_pre_checkin_token(text, integer) TO authenticated;

-- Valida token pra mostrar form de checkin (uso público — sem auth)
CREATE OR REPLACE FUNCTION validate_pre_checkin_token(p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_token reservation_checkin_tokens%ROWTYPE;
  v_reservation reservations%ROWTYPE;
  v_property_name text;
  v_guest_name text;
BEGIN
  SELECT * INTO v_token FROM reservation_checkin_tokens WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF v_token.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  SELECT * INTO v_reservation FROM reservations WHERE id = v_token.reservation_id;
  SELECT name INTO v_property_name FROM properties WHERE id = v_token.property_id;
  IF v_token.guest_id IS NOT NULL THEN
    SELECT full_name INTO v_guest_name FROM hotel_guests WHERE id = v_token.guest_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'token', p_token,
    'reservation_id', v_token.reservation_id,
    'reservation_code', v_reservation.confirmation_code,
    'property_name', v_property_name,
    'guest_name_hint', v_guest_name,
    'check_in_date', v_reservation.check_in_date,
    'check_out_date', v_reservation.check_out_date,
    'nights', v_reservation.nights,
    'adults', v_reservation.adults,
    'children', v_reservation.children,
    'already_used', v_token.used_at IS NOT NULL
  );
END;
$$;

GRANT EXECUTE ON FUNCTION validate_pre_checkin_token(text) TO anon, authenticated;

-- Submete pré-checkin (uso público via token)
CREATE OR REPLACE FUNCTION submit_pre_checkin(
  p_token text,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_token reservation_checkin_tokens%ROWTYPE;
  v_id text;
BEGIN
  SELECT * INTO v_token FROM reservation_checkin_tokens
  WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF v_token.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;
  IF v_token.used_at IS NOT NULL THEN
    -- Permite re-submissão (correção após reject) — atualiza dados
    UPDATE reservation_pre_checkin_data
    SET status = 'amended',
        full_name = COALESCE(p_payload->>'full_name', full_name),
        email = COALESCE(p_payload->>'email', email),
        phone = COALESCE(p_payload->>'phone', phone),
        document_type = COALESCE(p_payload->>'document_type', document_type),
        document_number = COALESCE(p_payload->>'document_number', document_number),
        date_of_birth = COALESCE((p_payload->>'date_of_birth')::date, date_of_birth),
        nationality = COALESCE(p_payload->>'nationality', nationality),
        address = COALESCE(p_payload->>'address', address),
        city = COALESCE(p_payload->>'city', city),
        state = COALESCE(p_payload->>'state', state),
        country = COALESCE(p_payload->>'country', country),
        zip_code = COALESCE(p_payload->>'zip_code', zip_code),
        companions = COALESCE(p_payload->'companions', companions),
        terms_accepted_at = COALESCE((p_payload->>'terms_accepted_at')::timestamptz, terms_accepted_at),
        privacy_accepted_at = COALESCE((p_payload->>'privacy_accepted_at')::timestamptz, privacy_accepted_at),
        submitted_at = now()
    WHERE token = p_token
    RETURNING id INTO v_id;
  ELSE
    v_id := 'pcd-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO reservation_pre_checkin_data (
      id, reservation_id, property_id, token,
      full_name, document_type, document_number, document_country,
      date_of_birth, nationality, gender, profession,
      email, phone, address, city, state, country, zip_code,
      arrival_time_estimate, travel_purpose, travel_origin_city,
      travel_destination_city, transport_means,
      companions, document_photo_path,
      terms_accepted_at, privacy_accepted_at, marketing_opt_in
    ) VALUES (
      v_id, v_token.reservation_id, v_token.property_id, p_token,
      p_payload->>'full_name',
      p_payload->>'document_type', p_payload->>'document_number',
      COALESCE(p_payload->>'document_country', 'BR'),
      (p_payload->>'date_of_birth')::date,
      p_payload->>'nationality', p_payload->>'gender', p_payload->>'profession',
      p_payload->>'email', p_payload->>'phone',
      p_payload->>'address', p_payload->>'city', p_payload->>'state',
      COALESCE(p_payload->>'country', 'BR'), p_payload->>'zip_code',
      p_payload->>'arrival_time_estimate', p_payload->>'travel_purpose',
      p_payload->>'travel_origin_city', p_payload->>'travel_destination_city',
      p_payload->>'transport_means',
      COALESCE(p_payload->'companions', '[]'::jsonb),
      p_payload->>'document_photo_path',
      (p_payload->>'terms_accepted_at')::timestamptz,
      (p_payload->>'privacy_accepted_at')::timestamptz,
      COALESCE((p_payload->>'marketing_opt_in')::boolean, false)
    );

    UPDATE reservation_checkin_tokens SET used_at = now() WHERE token = p_token;
  END IF;

  RETURN jsonb_build_object('ok', true, 'pre_checkin_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION submit_pre_checkin(text, jsonb) TO anon, authenticated;

-- Aprova pré-checkin (recepção)
CREATE OR REPLACE FUNCTION approve_pre_checkin(
  p_pre_checkin_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_data reservation_pre_checkin_data%ROWTYPE;
  v_user_id text;
BEGIN
  SELECT * INTO v_data FROM reservation_pre_checkin_data WHERE id = p_pre_checkin_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_data.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE reservation_pre_checkin_data
  SET status = 'approved', approved_at = now(), approved_by = v_user_id
  WHERE id = p_pre_checkin_id;

  -- Sincroniza dados aprovados pro hotel_guest (se exists)
  UPDATE hotel_guests g
  SET email = COALESCE(v_data.email, g.email),
      phone = COALESCE(v_data.phone, g.phone),
      address_line1 = COALESCE(v_data.address, g.address_line1),
      city = COALESCE(v_data.city, g.city),
      state = COALESCE(v_data.state, g.state),
      country = COALESCE(v_data.country, g.country),
      zip_code = COALESCE(v_data.zip_code, g.zip_code),
      profession = COALESCE(v_data.profession, g.profession),
      marketing_opt_in = v_data.marketing_opt_in,
      updated_at = now()
  FROM reservations r
  WHERE r.id = v_data.reservation_id AND r.primary_guest_id = g.id;

  RETURN jsonb_build_object('ok', true, 'pre_checkin_id', p_pre_checkin_id);
END;
$$;

GRANT EXECUTE ON FUNCTION approve_pre_checkin(text) TO authenticated;

-- Survey post-stay submission (público via token)
CREATE OR REPLACE FUNCTION submit_post_stay_survey(
  p_token text,
  p_nps_score integer,
  p_feedback text DEFAULT NULL,
  p_rating_room integer DEFAULT NULL,
  p_rating_staff integer DEFAULT NULL,
  p_rating_breakfast integer DEFAULT NULL,
  p_rating_cleanliness integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_survey reservation_post_stay_surveys%ROWTYPE;
BEGIN
  SELECT * INTO v_survey FROM reservation_post_stay_surveys WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF v_survey.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;
  IF v_survey.responded_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_responded');
  END IF;
  IF p_nps_score < 0 OR p_nps_score > 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_nps');
  END IF;

  UPDATE reservation_post_stay_surveys
  SET nps_score = p_nps_score,
      feedback = p_feedback,
      rating_room = p_rating_room,
      rating_staff = p_rating_staff,
      rating_breakfast = p_rating_breakfast,
      rating_cleanliness = p_rating_cleanliness,
      responded_at = now(),
      status = 'responded'
  WHERE token = p_token;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION submit_post_stay_survey(text, integer, text, integer, integer, integer, integer)
  TO anon, authenticated;

-- Validate survey token (public)
CREATE OR REPLACE FUNCTION validate_survey_token(p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_survey reservation_post_stay_surveys%ROWTYPE;
  v_property_name text;
  v_guest_name text;
BEGIN
  SELECT * INTO v_survey FROM reservation_post_stay_surveys WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF v_survey.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  SELECT name INTO v_property_name FROM properties WHERE id = v_survey.property_id;
  IF v_survey.guest_id IS NOT NULL THEN
    SELECT full_name INTO v_guest_name FROM hotel_guests WHERE id = v_survey.guest_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'property_name', v_property_name,
    'guest_first_name', split_part(COALESCE(v_guest_name, ''), ' ', 1),
    'already_responded', v_survey.responded_at IS NOT NULL,
    'nps_score', v_survey.nps_score
  );
END;
$$;

GRANT EXECUTE ON FUNCTION validate_survey_token(text) TO anon, authenticated;

-- Generate post-stay survey (chamada no checkout)
CREATE OR REPLACE FUNCTION generate_post_stay_survey(
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_guest_id text;
  v_id text;
  v_token text;
BEGIN
  SELECT property_id, primary_guest_id INTO v_property_id, v_guest_id
  FROM reservations WHERE id = p_reservation_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Não duplica
  IF EXISTS (
    SELECT 1 FROM reservation_post_stay_surveys
    WHERE reservation_id = p_reservation_id AND status IN ('pending', 'sent', 'responded')
  ) THEN
    SELECT id, token INTO v_id, v_token FROM reservation_post_stay_surveys
    WHERE reservation_id = p_reservation_id LIMIT 1;
    RETURN jsonb_build_object('ok', true, 'survey_id', v_id, 'token', v_token, 'reused', true);
  END IF;

  v_id := 'sv-' || replace(gen_random_uuid()::text, '-', '');
  v_token := encode(gen_random_bytes(16), 'base64');
  v_token := replace(replace(replace(v_token, '+', '-'), '/', '_'), '=', '');

  INSERT INTO reservation_post_stay_surveys (
    id, reservation_id, property_id, guest_id, token, expires_at
  ) VALUES (
    v_id, p_reservation_id, v_property_id, v_guest_id, v_token,
    now() + interval '30 days'
  );

  RETURN jsonb_build_object('ok', true, 'survey_id', v_id, 'token', v_token);
END;
$$;

GRANT EXECUTE ON FUNCTION generate_post_stay_survey(text) TO authenticated;

-- Record communication (log de envio)
CREATE OR REPLACE FUNCTION record_communication(
  p_reservation_id text,
  p_kind text,
  p_channel text,
  p_recipient text,
  p_content text,
  p_subject text DEFAULT NULL,
  p_status text DEFAULT 'sent',
  p_provider text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_guest_id text;
  v_user_id text;
  v_id text;
BEGIN
  SELECT property_id, primary_guest_id INTO v_property_id, v_guest_id
  FROM reservations WHERE id = p_reservation_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;
  v_id := 'comm-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO reservation_communications (
    id, property_id, reservation_id, guest_id, kind, channel,
    recipient, subject, content, status, provider,
    sent_at, created_by
  ) VALUES (
    v_id, v_property_id, p_reservation_id, v_guest_id, p_kind, p_channel,
    p_recipient, p_subject, p_content, p_status, p_provider,
    CASE WHEN p_status = 'sent' THEN now() ELSE NULL END,
    v_user_id
  );

  RETURN jsonb_build_object('ok', true, 'comm_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION record_communication(text, text, text, text, text, text, text, text)
  TO authenticated;

-- ─── 7. Realtime publication ────────────────────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE reservation_pre_checkin_data; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE reservation_post_stay_surveys; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE reservation_communications; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END;
$$;

COMMIT;
