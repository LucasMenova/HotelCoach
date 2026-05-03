-- Migration 092: Sprint 33 — Spa booking (tratamentos, terapeutas, agendamentos, comissão).
--
-- Fluxo: catálogo de tratamentos → terapeutas → agendamento → realizar (lança no folio + paga comissão).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. spa_treatments — catálogo de tratamentos
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS spa_treatments (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text,
  category        text NOT NULL DEFAULT 'massage'
                  CHECK (category IN ('massage','facial','body','wellness','aesthetic','therapy','signature','duo')),
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  price           numeric(10,2) NOT NULL CHECK (price >= 0),
  cost            numeric(10,2) DEFAULT 0,
  therapist_commission_pct numeric(5,2) NOT NULL DEFAULT 30
                  CHECK (therapist_commission_pct >= 0 AND therapist_commission_pct <= 100),
  is_signature    boolean NOT NULL DEFAULT false,
  active          boolean NOT NULL DEFAULT true,
  benefits        text[] DEFAULT ARRAY[]::text[], -- ["relaxante","anti-stress","hidratante"]
  contraindications text,
  photo_url       text,
  sort_order      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spa_treatments_property ON spa_treatments(property_id);
CREATE INDEX IF NOT EXISTS idx_spa_treatments_category ON spa_treatments(property_id, category);

ALTER TABLE spa_treatments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS spa_treatments_read ON spa_treatments;
CREATE POLICY spa_treatments_read ON spa_treatments FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS spa_treatments_write ON spa_treatments;
CREATE POLICY spa_treatments_write ON spa_treatments FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 2. spa_therapists — terapeutas (extensão de profiles)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS spa_therapists (
  id              text PRIMARY KEY REFERENCES profiles(id),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  bio             text,
  specialties     text[] DEFAULT ARRAY[]::text[], -- categorias que atende
  treatment_ids   text[] DEFAULT ARRAY[]::text[], -- tratamentos que executa
  commission_pct  numeric(5,2) NOT NULL DEFAULT 30, -- override do treatment se setado
  hourly_rate     numeric(10,2),
  active          boolean NOT NULL DEFAULT true,
  -- horário de trabalho (simplificado: dia da semana 0-6 → array de slots)
  schedule        jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{dow, start_time, end_time}]
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spa_therapists_property ON spa_therapists(property_id);

ALTER TABLE spa_therapists ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS spa_therapists_read ON spa_therapists;
CREATE POLICY spa_therapists_read ON spa_therapists FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS spa_therapists_write ON spa_therapists;
CREATE POLICY spa_therapists_write ON spa_therapists FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 3. spa_appointments — agendamentos
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS spa_appointments (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  treatment_id    text NOT NULL REFERENCES spa_treatments(id) ON DELETE RESTRICT,
  therapist_id    text REFERENCES spa_therapists(id) ON DELETE SET NULL,
  reservation_id  text REFERENCES reservations(id), -- se hóspede in-house
  guest_name      text NOT NULL,
  guest_phone     text,
  guest_email     text,
  scheduled_at    timestamptz NOT NULL,
  duration_minutes integer NOT NULL,
  ends_at         timestamptz NOT NULL,
  status          text NOT NULL DEFAULT 'scheduled'
                  CHECK (status IN ('scheduled','confirmed','in_progress','completed','no_show','cancelled')),
  -- preços snapshot (folio sobrevive mudança no catálogo)
  price           numeric(10,2) NOT NULL,
  commission_pct  numeric(5,2) NOT NULL,
  commission_amount numeric(10,2) NOT NULL DEFAULT 0,
  payment_method  text CHECK (payment_method IN ('charge_to_room','cash','card_credit','card_debit','pix','voucher')),
  folio_id        text REFERENCES folios(id),
  folio_item_id   text REFERENCES folio_items(id),
  notes           text,
  cancellation_reason text,
  created_by      text REFERENCES profiles(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  cancelled_at    timestamptz
);

CREATE INDEX IF NOT EXISTS idx_spa_appointments_property ON spa_appointments(property_id);
CREATE INDEX IF NOT EXISTS idx_spa_appointments_scheduled ON spa_appointments(property_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_spa_appointments_therapist ON spa_appointments(therapist_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_spa_appointments_status ON spa_appointments(property_id, status);
CREATE INDEX IF NOT EXISTS idx_spa_appointments_reservation ON spa_appointments(reservation_id) WHERE reservation_id IS NOT NULL;

ALTER TABLE spa_appointments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS spa_appointments_read ON spa_appointments;
CREATE POLICY spa_appointments_read ON spa_appointments FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS spa_appointments_write ON spa_appointments;
CREATE POLICY spa_appointments_write ON spa_appointments FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- RPCs
-- ═══════════════════════════════════════════════════════════════════

-- spa_list_treatments
CREATE OR REPLACE FUNCTION spa_list_treatments()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'description', description, 'category', category,
    'duration_minutes', duration_minutes, 'price', price,
    'therapist_commission_pct', therapist_commission_pct,
    'is_signature', is_signature, 'benefits', benefits,
    'contraindications', contraindications
  ) ORDER BY category, sort_order, name)
  INTO v_result
  FROM spa_treatments WHERE property_id = v_pid AND active = true;

  RETURN jsonb_build_object('ok', true, 'treatments', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION spa_list_treatments() TO authenticated;

-- spa_list_therapists
CREATE OR REPLACE FUNCTION spa_list_therapists()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', t.id, 'name', p.name, 'bio', t.bio,
    'specialties', t.specialties, 'treatment_ids', t.treatment_ids,
    'commission_pct', t.commission_pct, 'hourly_rate', t.hourly_rate,
    'schedule', t.schedule
  ) ORDER BY p.name)
  INTO v_result
  FROM spa_therapists t
  JOIN profiles p ON p.id = t.id
  WHERE t.property_id = v_pid AND t.active = true;

  RETURN jsonb_build_object('ok', true, 'therapists', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION spa_list_therapists() TO authenticated;

-- spa_check_availability — slots disponíveis em um dia
CREATE OR REPLACE FUNCTION spa_check_availability(
  p_treatment_id text,
  p_date date,
  p_therapist_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_duration integer;
  v_result jsonb;
BEGIN
  SELECT property_id, duration_minutes INTO v_pid, v_duration
  FROM spa_treatments WHERE id = p_treatment_id;
  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'treatment_not_found');
  END IF;

  -- Lista terapeutas que atendem este tratamento + agendamentos do dia
  SELECT jsonb_agg(jsonb_build_object(
    'therapist_id', t.id,
    'therapist_name', p.name,
    'busy_slots', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'scheduled_at', a.scheduled_at, 'ends_at', a.ends_at,
        'status', a.status
      ) ORDER BY a.scheduled_at), '[]'::jsonb)
      FROM spa_appointments a
      WHERE a.therapist_id = t.id
        AND a.scheduled_at::date = p_date
        AND a.status NOT IN ('cancelled','no_show')
    ),
    'schedule', t.schedule
  ))
  INTO v_result
  FROM spa_therapists t
  JOIN profiles p ON p.id = t.id
  WHERE t.property_id = v_pid AND t.active = true
    AND (p_therapist_id IS NULL OR t.id = p_therapist_id)
    AND (p_treatment_id = ANY(t.treatment_ids) OR array_length(t.treatment_ids, 1) IS NULL);

  RETURN jsonb_build_object('ok', true, 'duration', v_duration,
    'therapists', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION spa_check_availability(text, date, text) TO authenticated;

-- spa_create_appointment
CREATE OR REPLACE FUNCTION spa_create_appointment(
  p_treatment_id text,
  p_scheduled_at timestamptz,
  p_guest_name text,
  p_therapist_id text DEFAULT NULL,
  p_reservation_id text DEFAULT NULL,
  p_guest_phone text DEFAULT NULL,
  p_guest_email text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_id text; v_actor text;
  v_duration integer; v_price numeric(10,2); v_commission_pct numeric(5,2);
  v_treatment_commission numeric(5,2); v_therapist_commission numeric(5,2);
  v_ends timestamptz;
BEGIN
  SELECT property_id, duration_minutes, price, therapist_commission_pct
  INTO v_pid, v_duration, v_price, v_treatment_commission
  FROM spa_treatments WHERE id = p_treatment_id;

  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'treatment_not_found');
  END IF;

  v_ends := p_scheduled_at + (v_duration || ' minutes')::interval;

  -- Define comissão (override do terapeuta se houver)
  IF p_therapist_id IS NOT NULL THEN
    SELECT commission_pct INTO v_therapist_commission
    FROM spa_therapists WHERE id = p_therapist_id;
    v_commission_pct := COALESCE(v_therapist_commission, v_treatment_commission);

    -- Conflito de horário?
    IF EXISTS (
      SELECT 1 FROM spa_appointments
      WHERE therapist_id = p_therapist_id
        AND status NOT IN ('cancelled','no_show')
        AND tstzrange(scheduled_at, ends_at, '[)') &&
            tstzrange(p_scheduled_at, v_ends, '[)')
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'therapist_conflict');
    END IF;
  ELSE
    v_commission_pct := v_treatment_commission;
  END IF;

  v_id := 'spa-app-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  INSERT INTO spa_appointments (
    id, property_id, treatment_id, therapist_id, reservation_id,
    guest_name, guest_phone, guest_email,
    scheduled_at, duration_minutes, ends_at, status,
    price, commission_pct, commission_amount,
    notes, created_by
  ) VALUES (
    v_id, v_pid, p_treatment_id, p_therapist_id, p_reservation_id,
    p_guest_name, p_guest_phone, p_guest_email,
    p_scheduled_at, v_duration, v_ends, 'scheduled',
    v_price, v_commission_pct, ROUND(v_price * v_commission_pct / 100, 2),
    p_notes, v_actor
  );

  RETURN jsonb_build_object('ok', true, 'appointment_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION spa_create_appointment(text, timestamptz, text, text, text, text, text, text) TO authenticated;

-- spa_complete_appointment — marca realizado, opcionalmente lança no folio
CREATE OR REPLACE FUNCTION spa_complete_appointment(
  p_appointment_id text,
  p_payment_method text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_status text; v_price numeric; v_treatment text;
  v_res text; v_therapist_name text; v_treatment_name text;
  v_folio_id text; v_fi_id text; v_actor text;
  v_now timestamptz := now();
BEGIN
  SELECT a.property_id, a.status, a.price, a.reservation_id,
         t.name, p.name
  INTO v_pid, v_status, v_price, v_res, v_treatment_name, v_therapist_name
  FROM spa_appointments a
  JOIN spa_treatments t ON t.id = a.treatment_id
  LEFT JOIN spa_therapists th ON th.id = a.therapist_id
  LEFT JOIN profiles p ON p.id = th.id
  WHERE a.id = p_appointment_id
    AND a.property_id IN (SELECT property_id FROM user_property_ids());

  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found'); END IF;
  IF v_status = 'completed' THEN RETURN jsonb_build_object('ok', false, 'error', 'already_completed'); END IF;

  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  -- charge_to_room: cria folio_item
  IF p_payment_method = 'charge_to_room' THEN
    IF v_res IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_reservation_for_charge_to_room');
    END IF;

    SELECT id INTO v_folio_id
    FROM folios
    WHERE reservation_id = v_res AND status = 'open' AND property_id = v_pid LIMIT 1;

    IF v_folio_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_open_folio');
    END IF;

    v_fi_id := 'fi-' || replace(gen_random_uuid()::text, '-', '');

    INSERT INTO folio_items (
      id, folio_id, property_id, kind, posted_at, description,
      quantity, unit_price, amount, tax_amount, fiscal_status, posted_by, metadata
    ) VALUES (
      v_fi_id, v_folio_id, v_pid, 'service', v_now,
      'Spa · ' || v_treatment_name ||
        COALESCE(' · ' || v_therapist_name, ''),
      1, v_price, v_price, 0, 'not_applicable', v_actor,
      jsonb_build_object('appointment_id', p_appointment_id, 'kind', 'spa')
    );

    UPDATE folios
    SET total_charges = total_charges + v_price,
        balance       = total_charges + v_price - total_payments,
        updated_at    = v_now
    WHERE id = v_folio_id;
  END IF;

  UPDATE spa_appointments
  SET status = 'completed', completed_at = v_now,
      payment_method = p_payment_method,
      folio_id = v_folio_id, folio_item_id = v_fi_id,
      updated_at = v_now
  WHERE id = p_appointment_id;

  RETURN jsonb_build_object('ok', true, 'folio_item_id', v_fi_id);
END $$;

GRANT EXECUTE ON FUNCTION spa_complete_appointment(text, text) TO authenticated;

-- spa_cancel_appointment
CREATE OR REPLACE FUNCTION spa_cancel_appointment(
  p_appointment_id text, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE spa_appointments
  SET status = 'cancelled', cancelled_at = now(),
      cancellation_reason = p_reason, updated_at = now()
  WHERE id = p_appointment_id
    AND property_id IN (SELECT property_id FROM user_property_ids())
    AND status IN ('scheduled','confirmed');
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'cannot_cancel'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION spa_cancel_appointment(text, text) TO authenticated;

-- spa_list_appointments — agenda do dia/período
CREATE OR REPLACE FUNCTION spa_list_appointments(
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_therapist_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb; v_from date; v_to date;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  v_from := COALESCE(p_from, CURRENT_DATE);
  v_to := COALESCE(p_to, CURRENT_DATE);

  SELECT jsonb_agg(jsonb_build_object(
    'id', a.id,
    'scheduled_at', a.scheduled_at, 'ends_at', a.ends_at,
    'duration_minutes', a.duration_minutes, 'status', a.status,
    'guest_name', a.guest_name, 'guest_phone', a.guest_phone,
    'price', a.price, 'commission_pct', a.commission_pct, 'commission_amount', a.commission_amount,
    'payment_method', a.payment_method, 'notes', a.notes,
    'reservation_id', a.reservation_id,
    'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = a.reservation_id),
    'treatment', jsonb_build_object('id', t.id, 'name', t.name, 'category', t.category),
    'therapist', CASE WHEN a.therapist_id IS NOT NULL THEN
      jsonb_build_object('id', a.therapist_id, 'name', p.name) END
  ) ORDER BY a.scheduled_at)
  INTO v_result
  FROM spa_appointments a
  JOIN spa_treatments t ON t.id = a.treatment_id
  LEFT JOIN profiles p ON p.id = a.therapist_id
  WHERE a.property_id = v_pid
    AND a.scheduled_at::date BETWEEN v_from AND v_to
    AND (p_status IS NULL OR a.status = p_status)
    AND (p_therapist_id IS NULL OR a.therapist_id = p_therapist_id);

  RETURN jsonb_build_object('ok', true, 'appointments', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION spa_list_appointments(date, date, text, text) TO authenticated;

-- spa_dashboard
CREATE OR REPLACE FUNCTION spa_dashboard(p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text;
  v_from date := CURRENT_DATE - (p_days - 1);
  v_to date := CURRENT_DATE;
  v_today integer; v_upcoming integer; v_completed integer;
  v_revenue_30d numeric; v_commission_30d numeric;
  v_top_treatments jsonb; v_therapist_perf jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT
    COUNT(*) FILTER (WHERE scheduled_at::date = CURRENT_DATE AND status NOT IN ('cancelled','no_show')),
    COUNT(*) FILTER (WHERE scheduled_at >= now() AND status IN ('scheduled','confirmed')),
    COUNT(*) FILTER (WHERE status = 'completed' AND completed_at::date BETWEEN v_from AND v_to)
  INTO v_today, v_upcoming, v_completed
  FROM spa_appointments WHERE property_id = v_pid;

  SELECT
    COALESCE(SUM(price), 0)::numeric(12,2),
    COALESCE(SUM(commission_amount), 0)::numeric(12,2)
  INTO v_revenue_30d, v_commission_30d
  FROM spa_appointments
  WHERE property_id = v_pid AND status = 'completed'
    AND completed_at::date BETWEEN v_from AND v_to;

  SELECT jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC)
  INTO v_top_treatments
  FROM (
    SELECT t.name, COUNT(*)::integer AS qty, SUM(a.price)::numeric(12,2) AS revenue
    FROM spa_appointments a
    JOIN spa_treatments t ON t.id = a.treatment_id
    WHERE a.property_id = v_pid AND a.status = 'completed'
      AND a.completed_at::date BETWEEN v_from AND v_to
    GROUP BY t.name
    ORDER BY revenue DESC
    LIMIT 5
  ) sub;

  SELECT jsonb_agg(jsonb_build_object(
    'therapist_id', tid, 'name', tname,
    'sessions', sessions, 'revenue', revenue, 'commission', commission
  ) ORDER BY revenue DESC)
  INTO v_therapist_perf
  FROM (
    SELECT a.therapist_id AS tid, p.name AS tname,
      COUNT(*)::integer AS sessions,
      SUM(a.price)::numeric(12,2) AS revenue,
      SUM(a.commission_amount)::numeric(12,2) AS commission
    FROM spa_appointments a
    LEFT JOIN profiles p ON p.id = a.therapist_id
    WHERE a.property_id = v_pid AND a.status = 'completed'
      AND a.completed_at::date BETWEEN v_from AND v_to
      AND a.therapist_id IS NOT NULL
    GROUP BY a.therapist_id, p.name
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'today_appointments', v_today,
    'upcoming_appointments', v_upcoming,
    'completed_30d', v_completed,
    'revenue_30d', v_revenue_30d,
    'commission_30d', v_commission_30d,
    'top_treatments', COALESCE(v_top_treatments, '[]'::jsonb),
    'therapist_performance', COALESCE(v_therapist_perf, '[]'::jsonb)
  );
END $$;

GRANT EXECUTE ON FUNCTION spa_dashboard(integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- SEED — 8 tratamentos, 3 terapeutas, 12 agendamentos demo
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO spa_treatments (id, property_id, name, description, category, duration_minutes, price, cost, therapist_commission_pct, is_signature, benefits, sort_order) VALUES
  ('spa-trt-relax', 'hc-demo-01', 'Massagem Relaxante',
   'Massagem corporal completa com óleos essenciais para alívio de tensões',
   'massage', 60, 280.00, 50.00, 30, false,
   ARRAY['relaxante','anti-stress','circulação']::text[], 1),
  ('spa-trt-pedras', 'hc-demo-01', 'Pedras Quentes',
   'Massagem com pedras vulcânicas aquecidas, profunda e desbloqueadora',
   'massage', 75, 380.00, 70.00, 30, true,
   ARRAY['relaxante','muscular','aquecedora']::text[], 2),
  ('spa-trt-shiatsu', 'hc-demo-01', 'Shiatsu Tradicional',
   'Acupressão japonesa com foco em energia e meridianos',
   'therapy', 60, 320.00, 60.00, 35, false,
   ARRAY['energia','equilíbrio','dor crônica']::text[], 3),
  ('spa-trt-facial', 'hc-demo-01', 'Facial Hidratante Premium',
   'Limpeza profunda + máscara hidratante + massagem facial drenante',
   'facial', 60, 340.00, 90.00, 25, false,
   ARRAY['hidratação','antienvelhecimento','luminosidade']::text[], 4),
  ('spa-trt-corporal', 'hc-demo-01', 'Esfoliação + Banho de Lua',
   'Esfoliação corporal com sais minerais + banho de imersão aromatizado',
   'body', 90, 460.00, 120.00, 25, false,
   ARRAY['detox','renovação','hidratação']::text[], 5),
  ('spa-trt-domus', 'hc-demo-01', 'Ritual Domus · Signature',
   'Experiência completa de 2h: massagem + facial + banho de lua. Inclui taça de prosecco.',
   'signature', 120, 780.00, 180.00, 30, true,
   ARRAY['signature','luxo','completo']::text[], 6),
  ('spa-trt-duo', 'hc-demo-01', 'Massagem para Casais',
   'Massagem relaxante simultânea para 2 pessoas em sala dupla',
   'duo', 60, 520.00, 120.00, 30, false,
   ARRAY['casal','romance','sala_dupla']::text[], 7),
  ('spa-trt-detox', 'hc-demo-01', 'Drenagem Linfática',
   'Massagem linfática com pressão precisa para circulação e desinchaço',
   'wellness', 60, 290.00, 50.00, 30, false,
   ARRAY['drenagem','circulação','desinchaço']::text[], 8)
ON CONFLICT (id) DO NOTHING;

-- Terapeutas (cria profiles + spa_therapists)
INSERT INTO profiles (id, name, email, role, staff_role, active, property_id) VALUES
  ('pf-spa-juliana', 'Juliana Vieira', 'juliana.spa@hotelcoach.dev', 'staff', 'therapist', true, 'hc-demo-01'),
  ('pf-spa-carolina', 'Carolina Rocha', 'carolina.spa@hotelcoach.dev', 'staff', 'therapist', true, 'hc-demo-01'),
  ('pf-spa-felipe',  'Felipe Tanaka',  'felipe.spa@hotelcoach.dev',  'staff', 'therapist', true, 'hc-demo-01')
ON CONFLICT (id) DO NOTHING;

INSERT INTO staff_members (id, property_id, on_duty) VALUES
  ('pf-spa-juliana', 'hc-demo-01', true),
  ('pf-spa-carolina', 'hc-demo-01', true),
  ('pf-spa-felipe', 'hc-demo-01', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO spa_therapists (id, property_id, bio, specialties, treatment_ids, commission_pct, hourly_rate, schedule) VALUES
  ('pf-spa-juliana', 'hc-demo-01',
   '15 anos de experiência · formação em massagem terapêutica e ayurvédica.',
   ARRAY['massage','therapy','wellness']::text[],
   ARRAY['spa-trt-relax','spa-trt-pedras','spa-trt-shiatsu','spa-trt-domus','spa-trt-duo','spa-trt-detox']::text[],
   35.00, 80.00,
   '[{"dow":1,"start_time":"09:00","end_time":"18:00"},{"dow":2,"start_time":"09:00","end_time":"18:00"},
     {"dow":3,"start_time":"09:00","end_time":"18:00"},{"dow":4,"start_time":"12:00","end_time":"21:00"},
     {"dow":5,"start_time":"12:00","end_time":"21:00"},{"dow":6,"start_time":"10:00","end_time":"18:00"}]'::jsonb),
  ('pf-spa-carolina', 'hc-demo-01',
   'Especialista em estética facial e tratamentos antienvelhecimento.',
   ARRAY['facial','body','wellness']::text[],
   ARRAY['spa-trt-facial','spa-trt-corporal','spa-trt-detox','spa-trt-domus']::text[],
   30.00, 75.00,
   '[{"dow":2,"start_time":"10:00","end_time":"19:00"},{"dow":3,"start_time":"10:00","end_time":"19:00"},
     {"dow":4,"start_time":"10:00","end_time":"19:00"},{"dow":5,"start_time":"10:00","end_time":"19:00"},
     {"dow":6,"start_time":"10:00","end_time":"19:00"},{"dow":0,"start_time":"10:00","end_time":"16:00"}]'::jsonb),
  ('pf-spa-felipe', 'hc-demo-01',
   'Formação em shiatsu, tui ná e medicina chinesa.',
   ARRAY['therapy','massage']::text[],
   ARRAY['spa-trt-shiatsu','spa-trt-relax','spa-trt-detox','spa-trt-pedras']::text[],
   35.00, 75.00,
   '[{"dow":1,"start_time":"12:00","end_time":"21:00"},{"dow":2,"start_time":"12:00","end_time":"21:00"},
     {"dow":4,"start_time":"09:00","end_time":"18:00"},{"dow":5,"start_time":"09:00","end_time":"18:00"},
     {"dow":6,"start_time":"10:00","end_time":"18:00"}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- Agendamentos demo: alguns hoje, alguns futuros, alguns realizados
INSERT INTO spa_appointments (
  id, property_id, treatment_id, therapist_id, reservation_id,
  guest_name, guest_phone, scheduled_at, duration_minutes, ends_at,
  status, price, commission_pct, commission_amount, payment_method,
  notes, completed_at
) VALUES
  -- Hoje 10h: pedras quentes Juliana, hóspede in-house, completed earlier today
  ('spa-app-001', 'hc-demo-01', 'spa-trt-pedras', 'pf-spa-juliana',
   (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1),
   'Mariana Costa', '+5511944443333',
   CURRENT_DATE + interval '10 hours', 75,
   CURRENT_DATE + interval '11 hours 15 minutes',
   'completed', 380.00, 35.00, 133.00, 'charge_to_room',
   'Pediu pressão média', CURRENT_DATE + interval '11 hours 15 minutes'),
  -- Hoje 14h: facial Carolina
  ('spa-app-002', 'hc-demo-01', 'spa-trt-facial', 'pf-spa-carolina', NULL,
   'Patricia Almeida', '+5511933332222',
   CURRENT_DATE + interval '14 hours', 60,
   CURRENT_DATE + interval '15 hours',
   'scheduled', 340.00, 30.00, 102.00, NULL,
   NULL, NULL),
  -- Hoje 16h: ritual Domus Juliana, hóspede in-house
  ('spa-app-003', 'hc-demo-01', 'spa-trt-domus', 'pf-spa-juliana',
   (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1 OFFSET 1),
   'Camila Vasconcelos', '+5511922221111',
   CURRENT_DATE + interval '16 hours', 120,
   CURRENT_DATE + interval '18 hours',
   'confirmed', 780.00, 35.00, 273.00, NULL,
   'Aniversário · cuidado especial', NULL),
  -- Amanhã 11h: shiatsu Felipe
  ('spa-app-004', 'hc-demo-01', 'spa-trt-shiatsu', 'pf-spa-felipe', NULL,
   'Ricardo Silva', '+5511911110000',
   CURRENT_DATE + interval '1 day' + interval '11 hours', 60,
   CURRENT_DATE + interval '1 day' + interval '12 hours',
   'scheduled', 320.00, 35.00, 112.00, NULL,
   NULL, NULL),
  -- Ontem: 3 completed
  ('spa-app-005', 'hc-demo-01', 'spa-trt-relax', 'pf-spa-juliana', NULL,
   'Beatriz Lima', '+5511955554444',
   CURRENT_DATE - interval '1 day' + interval '11 hours', 60,
   CURRENT_DATE - interval '1 day' + interval '12 hours',
   'completed', 280.00, 35.00, 98.00, 'card_credit',
   NULL, CURRENT_DATE - interval '1 day' + interval '12 hours'),
  ('spa-app-006', 'hc-demo-01', 'spa-trt-corporal', 'pf-spa-carolina', NULL,
   'Tatiana Mendes', '+5511966665555',
   CURRENT_DATE - interval '1 day' + interval '14 hours', 90,
   CURRENT_DATE - interval '1 day' + interval '15 hours 30 minutes',
   'completed', 460.00, 30.00, 138.00, 'pix',
   NULL, CURRENT_DATE - interval '1 day' + interval '15 hours 30 minutes'),
  ('spa-app-007', 'hc-demo-01', 'spa-trt-duo', 'pf-spa-juliana', NULL,
   'Casal Pereira', '+5511977776666',
   CURRENT_DATE - interval '2 days' + interval '17 hours', 60,
   CURRENT_DATE - interval '2 days' + interval '18 hours',
   'completed', 520.00, 35.00, 182.00, 'card_credit',
   NULL, CURRENT_DATE - interval '2 days' + interval '18 hours'),
  -- Próximos 7 dias
  ('spa-app-008', 'hc-demo-01', 'spa-trt-detox', 'pf-spa-felipe', NULL,
   'Helena Costa', '+5511988887777',
   CURRENT_DATE + interval '3 days' + interval '15 hours', 60,
   CURRENT_DATE + interval '3 days' + interval '16 hours',
   'scheduled', 290.00, 35.00, 101.50, NULL, NULL, NULL),
  ('spa-app-009', 'hc-demo-01', 'spa-trt-pedras', 'pf-spa-juliana', NULL,
   'Rodrigo Santos', '+5511999998888',
   CURRENT_DATE + interval '5 days' + interval '11 hours', 75,
   CURRENT_DATE + interval '5 days' + interval '12 hours 15 minutes',
   'scheduled', 380.00, 35.00, 133.00, NULL, NULL, NULL),
  ('spa-app-010', 'hc-demo-01', 'spa-trt-facial', 'pf-spa-carolina', NULL,
   'Alessandra Lopes', '+5511900009999',
   CURRENT_DATE + interval '6 days' + interval '10 hours', 60,
   CURRENT_DATE + interval '6 days' + interval '11 hours',
   'scheduled', 340.00, 30.00, 102.00, NULL, NULL, NULL),
  ('spa-app-011', 'hc-demo-01', 'spa-trt-domus', 'pf-spa-juliana', NULL,
   'Sandra Ferreira', '+5511911112222',
   CURRENT_DATE + interval '8 days' + interval '15 hours', 120,
   CURRENT_DATE + interval '8 days' + interval '17 hours',
   'scheduled', 780.00, 35.00, 273.00, NULL, NULL, NULL),
  -- 1 cancelado
  ('spa-app-012', 'hc-demo-01', 'spa-trt-relax', 'pf-spa-juliana', NULL,
   'Rebeca Souza', '+5511922223333',
   CURRENT_DATE - interval '3 days' + interval '14 hours', 60,
   CURRENT_DATE - interval '3 days' + interval '15 hours',
   'cancelled', 280.00, 35.00, 98.00, NULL,
   'Cancelada por motivo de saúde', NULL)
ON CONFLICT (id) DO NOTHING;

UPDATE spa_appointments SET cancelled_at = CURRENT_DATE - interval '4 days' WHERE id = 'spa-app-012';

COMMIT;
