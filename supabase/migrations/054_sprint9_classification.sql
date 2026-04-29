-- Migration 054: Sprint 9 — Reservation power-tools.
--
-- Adiciona:
--   1. hotel_guests classification — categoria + flags habitué/incógnito
--      + tags + condições especiais (insights da reunião com Felipe)
--   2. reservations.confidential_rate + rate_owner — tarifa confidencial
--      (CVC etc. — recepção não pode mostrar valor pra cliente)
--   3. waitlist — fila de espera quando hotel lotado
--   4. reservation_attachments — metadata pra arquivos no Storage
--      (contrato assinado, comprovante pagamento, etc.)
--   5. RPC guest_history_summary — agregados pro perfil do hóspede
--   6. RPCs waitlist add/promote/remove

BEGIN;

-- ─── 1. Hotel guests classification ─────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='hotel_guests' AND column_name='guest_category') THEN
    ALTER TABLE hotel_guests
      ADD COLUMN guest_category text DEFAULT 'particular' CHECK (guest_category IN (
        'particular',     -- pagante direto
        'corporate',      -- empresa
        'agency',         -- agência (CVC, Decolar, Trend...)
        'ota',            -- OTA (Booking, Airbnb, Expedia...)
        'group',          -- grupo / evento
        'courtesy',       -- cortesia (proprietário, imprensa, prestador)
        'crew',           -- tripulação aérea / motorista de excursão
        'long_stay',      -- estadia prolongada
        'other'
      ));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='hotel_guests' AND column_name='is_habitue') THEN
    ALTER TABLE hotel_guests
      ADD COLUMN is_habitue boolean NOT NULL DEFAULT false,
      ADD COLUMN habitue_since timestamptz,
      ADD COLUMN habitue_notes text;  -- "só fica no H205", "alérgico a frutos do mar", etc.
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='hotel_guests' AND column_name='is_incognito') THEN
    ALTER TABLE hotel_guests
      ADD COLUMN is_incognito boolean NOT NULL DEFAULT false;
    -- Quando true: recepção NÃO pode confirmar/passar info por telefone
    -- (executivos / famosos / privacidade total)
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='hotel_guests' AND column_name='tags') THEN
    ALTER TABLE hotel_guests ADD COLUMN tags text[] DEFAULT '{}';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='hotel_guests' AND column_name='photo_url') THEN
    ALTER TABLE hotel_guests ADD COLUMN photo_url text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='hotel_guests' AND column_name='profession') THEN
    ALTER TABLE hotel_guests ADD COLUMN profession text;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_hotel_guests_category
  ON hotel_guests (property_id, guest_category) WHERE guest_category <> 'particular';
CREATE INDEX IF NOT EXISTS idx_hotel_guests_habitue
  ON hotel_guests (property_id) WHERE is_habitue = true;
CREATE INDEX IF NOT EXISTS idx_hotel_guests_incognito
  ON hotel_guests (property_id) WHERE is_incognito = true;
CREATE INDEX IF NOT EXISTS idx_hotel_guests_tags
  ON hotel_guests USING gin (tags);

-- ─── 2. Reservations confidential rate ──────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_name='reservations' AND column_name='confidential_rate') THEN
    ALTER TABLE reservations
      ADD COLUMN confidential_rate boolean NOT NULL DEFAULT false,
      ADD COLUMN rate_owner text;  -- "CVC", "Decolar", "TrendOperator", etc.
    -- Quando confidential_rate=true a UI não mostra valor pra recepção
    -- comum (só financeiro). Comissão de agência embutida.
  END IF;
END;
$$;

-- ─── 3. Waitlist ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS reservation_waitlist (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  -- Quem entrou na fila
  guest_id text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  contact_name text NOT NULL,
  contact_phone text,
  contact_email text,

  -- O que quer
  room_type_id text REFERENCES room_types(id) ON DELETE SET NULL,
  check_in_date date NOT NULL,
  check_out_date date NOT NULL,
  adults integer NOT NULL DEFAULT 1 CHECK (adults >= 1),
  children integer NOT NULL DEFAULT 0 CHECK (children >= 0),

  -- Comerciais
  notes text,
  source_channel text,           -- 'phone', 'email', 'whatsapp', 'walk_in', 'site'
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'vip')),

  -- Estado
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN (
    'waiting', 'promoted', 'expired', 'declined', 'cancelled'
  )),
  promoted_to_reservation_id text REFERENCES reservations(id) ON DELETE SET NULL,
  expires_at timestamptz,        -- quando a oferta caduca (opcional)

  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),

  CHECK (check_out_date > check_in_date)
);

CREATE INDEX IF NOT EXISTS idx_waitlist_property_status
  ON reservation_waitlist (property_id, status, priority DESC, created_at);
CREATE INDEX IF NOT EXISTS idx_waitlist_dates
  ON reservation_waitlist (property_id, check_in_date, check_out_date)
  WHERE status = 'waiting';

ALTER TABLE reservation_waitlist ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS waitlist_rls ON reservation_waitlist;
CREATE POLICY waitlist_rls ON reservation_waitlist FOR ALL USING (
  property_id IN (SELECT property_id FROM user_property_ids())
);

-- ─── 4. Reservation attachments (metadata; arquivos no Storage) ─────

CREATE TABLE IF NOT EXISTS reservation_attachments (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,

  kind text NOT NULL CHECK (kind IN (
    'contract',         -- contrato assinado
    'payment_proof',    -- comprovante depósito antecipado
    'voucher',          -- voucher OTA / agência
    'document',         -- doc do hóspede (RG/CNH/passaporte)
    'email',            -- email importante
    'other'
  )),

  -- Storage path: bucket 'reservation-attachments', path = property_id/reservation_id/file
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text,
  size_bytes bigint,

  description text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  uploaded_by text REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_attachments_reservation
  ON reservation_attachments (reservation_id, kind);

ALTER TABLE reservation_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attachments_rls ON reservation_attachments;
CREATE POLICY attachments_rls ON reservation_attachments FOR ALL USING (
  property_id IN (SELECT property_id FROM user_property_ids())
);

-- ─── 5. Guest history summary ───────────────────────────────────────
-- Agrega do guest: total visitas, total noites, total gasto, last stay,
-- canais usados, room types preferidos. Pra exibir no perfil.

CREATE OR REPLACE FUNCTION guest_history_summary(p_guest_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_total_visits integer := 0;
  v_total_nights integer := 0;
  v_total_spent numeric := 0;
  v_first_stay date;
  v_last_stay date;
  v_channels jsonb;
  v_top_room_types jsonb;
  v_avg_lead_time_days numeric;
BEGIN
  SELECT property_id INTO v_property_id FROM hotel_guests WHERE id = p_guest_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'guest_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Visits + nights
  SELECT
    COUNT(DISTINCT r.id),
    COALESCE(SUM(r.nights), 0),
    MIN(r.check_in_date),
    MAX(r.check_in_date),
    AVG(EXTRACT(EPOCH FROM (r.check_in_date::timestamp - r.created_at)) / 86400.0)
  INTO v_total_visits, v_total_nights, v_first_stay, v_last_stay, v_avg_lead_time_days
  FROM reservations r
  WHERE r.primary_guest_id = p_guest_id
    AND r.status IN ('checked_in', 'checked_out');

  -- Total gasto (soma de folio_items kind != payment/refund)
  SELECT COALESCE(SUM(fi.amount), 0)
  INTO v_total_spent
  FROM folio_items fi
  JOIN folios f ON f.id = fi.folio_id
  JOIN reservations r ON r.id = f.reservation_id
  WHERE r.primary_guest_id = p_guest_id
    AND fi.kind NOT IN ('payment', 'refund')
    AND fi.voided = false;

  -- Canais usados
  SELECT jsonb_object_agg(channel, c)
  INTO v_channels
  FROM (
    SELECT r.channel, COUNT(*) AS c
    FROM reservations r
    WHERE r.primary_guest_id = p_guest_id
    GROUP BY r.channel
  ) ch;

  -- Top room types
  SELECT jsonb_agg(
    jsonb_build_object('room_type_id', rt_id, 'name', rt_name, 'visits', c)
    ORDER BY c DESC
  )
  INTO v_top_room_types
  FROM (
    SELECT ri.room_type_id AS rt_id, rt.name AS rt_name, COUNT(*) AS c
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    LEFT JOIN room_types rt ON rt.id = ri.room_type_id
    WHERE r.primary_guest_id = p_guest_id
    GROUP BY ri.room_type_id, rt.name
    LIMIT 5
  ) tt;

  RETURN jsonb_build_object(
    'ok', true,
    'guest_id', p_guest_id,
    'total_visits', v_total_visits,
    'total_nights', v_total_nights,
    'total_spent', v_total_spent,
    'first_stay', v_first_stay,
    'last_stay', v_last_stay,
    'avg_lead_time_days', ROUND(COALESCE(v_avg_lead_time_days, 0)::numeric, 1),
    'channels', COALESCE(v_channels, '{}'::jsonb),
    'top_room_types', COALESCE(v_top_room_types, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION guest_history_summary(text) TO authenticated;

-- ─── 6. Waitlist RPCs ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION waitlist_add(
  p_property_id text,
  p_contact_name text,
  p_check_in_date date,
  p_check_out_date date,
  p_adults integer DEFAULT 1,
  p_children integer DEFAULT 0,
  p_room_type_id text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL,
  p_contact_email text DEFAULT NULL,
  p_guest_id text DEFAULT NULL,
  p_priority text DEFAULT 'normal',
  p_source_channel text DEFAULT 'phone',
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
  v_user_id text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_check_out_date <= p_check_in_date THEN
    RAISE EXCEPTION 'check_out_date must be after check_in_date' USING ERRCODE = '22023';
  END IF;

  v_user_id := auth.uid()::text;
  v_id := 'wl-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO reservation_waitlist (
    id, property_id, guest_id, contact_name, contact_phone, contact_email,
    room_type_id, check_in_date, check_out_date, adults, children,
    priority, source_channel, notes, created_by
  ) VALUES (
    v_id, p_property_id, p_guest_id, p_contact_name, p_contact_phone, p_contact_email,
    p_room_type_id, p_check_in_date, p_check_out_date, p_adults, p_children,
    p_priority, p_source_channel, p_notes, v_user_id
  );

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('waitlist.added', 'operations', p_property_id, v_user_id,
          'reservation_waitlist', v_id,
          jsonb_build_object('contact', p_contact_name, 'priority', p_priority));

  RETURN jsonb_build_object('ok', true, 'waitlist_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION waitlist_add(text, text, date, date, integer, integer, text, text, text, text, text, text, text) TO authenticated;

-- waitlist_remove (cancel/expire/decline)
CREATE OR REPLACE FUNCTION waitlist_remove(
  p_waitlist_id text,
  p_status text DEFAULT 'cancelled',
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_user_id text;
BEGIN
  SELECT property_id INTO v_property_id
  FROM reservation_waitlist WHERE id = p_waitlist_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_status NOT IN ('cancelled', 'expired', 'declined') THEN
    RAISE EXCEPTION 'invalid status %', p_status USING ERRCODE = '22023';
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE reservation_waitlist
  SET status = p_status,
      notes = COALESCE(notes, '') || COALESCE(E'\n[' || p_status || '] ' || p_reason, ''),
      updated_at = now()
  WHERE id = p_waitlist_id;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('waitlist.removed', 'operations', v_property_id, v_user_id,
          'reservation_waitlist', p_waitlist_id,
          jsonb_build_object('status', p_status, 'reason', p_reason));

  RETURN jsonb_build_object('ok', true, 'waitlist_id', p_waitlist_id);
END;
$$;

GRANT EXECUTE ON FUNCTION waitlist_remove(text, text, text) TO authenticated;

-- waitlist_promote — marca como promoted (criação da reserva real fica
-- na UI, que reusa o flow de /reservations new com dados pré-preenchidos)
CREATE OR REPLACE FUNCTION waitlist_promote(
  p_waitlist_id text,
  p_reservation_id text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
  v_user_id text;
BEGIN
  SELECT property_id INTO v_property_id
  FROM reservation_waitlist WHERE id = p_waitlist_id;
  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_user_id := auth.uid()::text;

  UPDATE reservation_waitlist
  SET status = 'promoted',
      promoted_to_reservation_id = p_reservation_id,
      updated_at = now()
  WHERE id = p_waitlist_id;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('waitlist.promoted', 'operations', v_property_id, v_user_id,
          'reservation_waitlist', p_waitlist_id,
          jsonb_build_object('reservationId', p_reservation_id));

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION waitlist_promote(text, text) TO authenticated;

-- ─── 7. Realtime publication ────────────────────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE reservation_waitlist;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE reservation_attachments;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END;
$$;

COMMIT;
