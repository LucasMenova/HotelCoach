-- Migration 091: Sprint 31+32 — MICE (eventos, propostas, contratos, room blocks, faturamento).
--
-- Estrutura completa: salões → eventos → propostas → contratos → quartos do grupo → faturamento → folio.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. event_venues — salões/espaços do hotel
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_venues (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text,
  capacity_max    integer NOT NULL DEFAULT 50 CHECK (capacity_max > 0),
  area_m2         numeric(8,2),
  layouts         jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{name, capacity}]
  hourly_rate     numeric(12,2) NOT NULL DEFAULT 0,
  daily_rate      numeric(12,2) NOT NULL DEFAULT 0,
  features        text[] DEFAULT ARRAY[]::text[], -- ['ac','projetor','som','wifi']
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_venues_property ON event_venues(property_id);
ALTER TABLE event_venues ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_venues_read ON event_venues;
CREATE POLICY event_venues_read ON event_venues FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS event_venues_write ON event_venues;
CREATE POLICY event_venues_write ON event_venues FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 2. events — eventos
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS events (
  id                text PRIMARY KEY,
  property_id       text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name              text NOT NULL,
  kind              text NOT NULL DEFAULT 'social'
                    CHECK (kind IN ('wedding','corporate','birthday','meeting','workshop','social','gala','retreat','press','other')),
  status            text NOT NULL DEFAULT 'inquiry'
                    CHECK (status IN ('inquiry','proposal_sent','negotiating','confirmed','contract_signed','executed','cancelled')),
  start_date        date NOT NULL,
  end_date          date NOT NULL,
  start_time        time,
  end_time          time,
  expected_pax      integer NOT NULL DEFAULT 1 CHECK (expected_pax > 0),
  actual_pax        integer,
  organizer_name    text NOT NULL,
  organizer_company text,
  organizer_email   text,
  organizer_phone   text,
  organizer_doc     text, -- CPF ou CNPJ
  primary_venue_id  text REFERENCES event_venues(id),
  layout            text, -- 'banquete','auditório','U','coquetel'
  sales_rep_id      text REFERENCES profiles(id),
  notes             text,
  special_requests  text,
  -- agregados (atualizados ao criar/aceitar proposta)
  estimated_total   numeric(14,2) NOT NULL DEFAULT 0,
  contracted_total  numeric(14,2) NOT NULL DEFAULT 0,
  invoiced_total    numeric(14,2) NOT NULL DEFAULT 0,
  paid_total        numeric(14,2) NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  confirmed_at      timestamptz,
  cancelled_at      timestamptz,
  cancellation_reason text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_events_property_status ON events(property_id, status);
CREATE INDEX IF NOT EXISTS idx_events_start ON events(property_id, start_date);
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS events_read ON events;
CREATE POLICY events_read ON events FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS events_write ON events;
CREATE POLICY events_write ON events FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 3. event_venue_bookings — bloqueio de salão por dia
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_venue_bookings (
  id              text PRIMARY KEY,
  event_id        text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  venue_id        text NOT NULL REFERENCES event_venues(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  date            date NOT NULL,
  status          text NOT NULL DEFAULT 'blocked'
                  CHECK (status IN ('blocked','confirmed','released')),
  setup_minutes   integer DEFAULT 60,
  teardown_minutes integer DEFAULT 60,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, date) -- 1 evento por salão por dia (boutique)
);

CREATE INDEX IF NOT EXISTS idx_event_venue_bookings_event ON event_venue_bookings(event_id);
CREATE INDEX IF NOT EXISTS idx_event_venue_bookings_venue_date ON event_venue_bookings(venue_id, date);
ALTER TABLE event_venue_bookings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_venue_bookings_read ON event_venue_bookings;
CREATE POLICY event_venue_bookings_read ON event_venue_bookings FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS event_venue_bookings_write ON event_venue_bookings;
CREATE POLICY event_venue_bookings_write ON event_venue_bookings FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 4. event_proposals — propostas (versionadas)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_proposals (
  id              text PRIMARY KEY,
  event_id        text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  version         integer NOT NULL DEFAULT 1,
  status          text NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft','sent','accepted','rejected','expired','superseded')),
  items           jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{kind, description, qty, unit_price, total}]
  subtotal        numeric(14,2) NOT NULL DEFAULT 0,
  discount        numeric(14,2) NOT NULL DEFAULT 0,
  total           numeric(14,2) NOT NULL DEFAULT 0,
  valid_until     date,
  notes           text,
  created_by      text REFERENCES profiles(id),
  sent_at         timestamptz,
  accepted_at     timestamptz,
  rejected_at     timestamptz,
  rejection_reason text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, version)
);

CREATE INDEX IF NOT EXISTS idx_event_proposals_event ON event_proposals(event_id);
ALTER TABLE event_proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_proposals_read ON event_proposals;
CREATE POLICY event_proposals_read ON event_proposals FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS event_proposals_write ON event_proposals;
CREATE POLICY event_proposals_write ON event_proposals FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 5. event_contracts — contrato assinado
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_contracts (
  id              text PRIMARY KEY,
  event_id        text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  proposal_id     text REFERENCES event_proposals(id),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'pending_signature'
                  CHECK (status IN ('pending_signature','signed','cancelled','expired')),
  total           numeric(14,2) NOT NULL DEFAULT 0,
  terms           text NOT NULL,
  payment_terms   text, -- "30% sinal, 70% até 7 dias antes"
  cancellation_terms text,
  signed_by_name  text,
  signed_by_doc   text,
  signed_at       timestamptz,
  signed_file_url text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_contracts_event ON event_contracts(event_id);
ALTER TABLE event_contracts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_contracts_read ON event_contracts;
CREATE POLICY event_contracts_read ON event_contracts FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS event_contracts_write ON event_contracts;
CREATE POLICY event_contracts_write ON event_contracts FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 6. event_room_blocks — bloco de quartos do grupo
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_room_blocks (
  id              text PRIMARY KEY,
  event_id        text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id    text NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  qty             integer NOT NULL DEFAULT 1 CHECK (qty > 0),
  check_in        date NOT NULL,
  check_out       date NOT NULL,
  rate_amount     numeric(12,2) NOT NULL DEFAULT 0, -- rate por quarto/noite
  total_amount    numeric(14,2) NOT NULL DEFAULT 0, -- qty * nights * rate
  qty_picked_up   integer NOT NULL DEFAULT 0, -- quartos efetivamente convertidos em reserva
  status          text NOT NULL DEFAULT 'blocked'
                  CHECK (status IN ('blocked','released','converted','expired')),
  release_date    date, -- prazo de release
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);

CREATE INDEX IF NOT EXISTS idx_event_room_blocks_event ON event_room_blocks(event_id);
ALTER TABLE event_room_blocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_room_blocks_read ON event_room_blocks;
CREATE POLICY event_room_blocks_read ON event_room_blocks FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS event_room_blocks_write ON event_room_blocks;
CREATE POLICY event_room_blocks_write ON event_room_blocks FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 7. event_invoice_items — itens de faturamento ao grupo
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_invoice_items (
  id              text PRIMARY KEY,
  event_id        text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind            text NOT NULL
                  CHECK (kind IN ('venue_rental','catering','av','accommodation','open_bar','staff','decoration','extra','other')),
  description     text NOT NULL,
  qty             numeric(10,2) NOT NULL DEFAULT 1,
  unit_price      numeric(12,2) NOT NULL DEFAULT 0,
  total           numeric(14,2) NOT NULL,
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','invoiced','paid','cancelled')),
  folio_id        text REFERENCES folios(id),
  folio_item_id   text REFERENCES folio_items(id),
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_invoice_items_event ON event_invoice_items(event_id);
ALTER TABLE event_invoice_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_invoice_items_read ON event_invoice_items;
CREATE POLICY event_invoice_items_read ON event_invoice_items FOR SELECT
  USING (property_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS event_invoice_items_write ON event_invoice_items;
CREATE POLICY event_invoice_items_write ON event_invoice_items FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- RPCs
-- ═══════════════════════════════════════════════════════════════════

-- mice_list_venues
CREATE OR REPLACE FUNCTION mice_list_venues()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', v.id, 'name', v.name, 'description', v.description,
    'capacity_max', v.capacity_max, 'area_m2', v.area_m2,
    'layouts', v.layouts, 'features', v.features,
    'hourly_rate', v.hourly_rate, 'daily_rate', v.daily_rate
  ) ORDER BY v.name)
  INTO v_result
  FROM event_venues v WHERE v.property_id = v_pid AND v.active = true;

  RETURN jsonb_build_object('ok', true, 'venues', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mice_list_venues() TO authenticated;

-- mice_venue_grid
CREATE OR REPLACE FUNCTION mice_venue_grid(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'venue_id', v.id, 'venue_name', v.name, 'capacity_max', v.capacity_max,
    'bookings', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', b.date, 'event_id', b.event_id, 'status', b.status,
        'event_name', e.name, 'event_kind', e.kind, 'event_status', e.status,
        'pax', e.expected_pax
      ) ORDER BY b.date), '[]'::jsonb)
      FROM event_venue_bookings b
      JOIN events e ON e.id = b.event_id
      WHERE b.venue_id = v.id AND b.date BETWEEN p_from AND p_to AND b.status != 'released'
    )
  ) ORDER BY v.name)
  INTO v_result
  FROM event_venues v WHERE v.property_id = v_pid AND v.active = true;

  RETURN jsonb_build_object('ok', true, 'from', p_from, 'to', p_to,
    'venues', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mice_venue_grid(date, date) TO authenticated;

-- mice_list_events
CREATE OR REPLACE FUNCTION mice_list_events(
  p_status text DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', e.id, 'name', e.name, 'kind', e.kind, 'status', e.status,
    'start_date', e.start_date, 'end_date', e.end_date,
    'expected_pax', e.expected_pax, 'organizer_name', e.organizer_name,
    'organizer_company', e.organizer_company,
    'venue_name', (SELECT name FROM event_venues WHERE id = e.primary_venue_id),
    'estimated_total', e.estimated_total,
    'contracted_total', e.contracted_total,
    'has_contract', EXISTS (SELECT 1 FROM event_contracts WHERE event_id = e.id AND status = 'signed'),
    'sales_rep_name', (SELECT name FROM profiles WHERE id = e.sales_rep_id)
  ) ORDER BY e.start_date)
  INTO v_result
  FROM events e
  WHERE e.property_id = v_pid
    AND (p_status IS NULL OR e.status = p_status)
    AND (p_from IS NULL OR e.start_date >= p_from)
    AND (p_to IS NULL OR e.start_date <= p_to);

  RETURN jsonb_build_object('ok', true, 'events', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mice_list_events(text, date, date) TO authenticated;

-- mice_create_event
CREATE OR REPLACE FUNCTION mice_create_event(
  p_name text, p_kind text, p_start_date date, p_end_date date,
  p_expected_pax integer, p_organizer_name text,
  p_organizer_company text DEFAULT NULL,
  p_organizer_email text DEFAULT NULL,
  p_organizer_phone text DEFAULT NULL,
  p_organizer_doc text DEFAULT NULL,
  p_venue_id text DEFAULT NULL,
  p_layout text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_id text; v_actor text; v_d date;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  IF p_venue_id IS NOT NULL THEN
    -- Check venue belongs to property
    IF NOT EXISTS (SELECT 1 FROM event_venues WHERE id = p_venue_id AND property_id = v_pid) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'venue_not_found');
    END IF;
    -- Check no conflict
    IF EXISTS (
      SELECT 1 FROM event_venue_bookings
      WHERE venue_id = p_venue_id AND date BETWEEN p_start_date AND p_end_date AND status != 'released'
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'venue_conflict');
    END IF;
  END IF;

  v_id := 'evt-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  INSERT INTO events (
    id, property_id, name, kind, status, start_date, end_date, expected_pax,
    organizer_name, organizer_company, organizer_email, organizer_phone, organizer_doc,
    primary_venue_id, layout, sales_rep_id, notes
  ) VALUES (
    v_id, v_pid, p_name, p_kind, 'inquiry', p_start_date, p_end_date, p_expected_pax,
    p_organizer_name, p_organizer_company, p_organizer_email, p_organizer_phone, p_organizer_doc,
    p_venue_id, p_layout, v_actor, p_notes
  );

  -- Bloqueia salão
  IF p_venue_id IS NOT NULL THEN
    v_d := p_start_date;
    WHILE v_d <= p_end_date LOOP
      INSERT INTO event_venue_bookings (id, event_id, venue_id, property_id, date, status)
      VALUES ('evb-' || substr(md5(random()::text || v_d::text), 1, 12),
              v_id, p_venue_id, v_pid, v_d, 'blocked')
      ON CONFLICT DO NOTHING;
      v_d := v_d + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('ok', true, 'event_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION mice_create_event(text, text, date, date, integer, text, text, text, text, text, text, text, text) TO authenticated;

-- mice_get_event (detalhe completo)
CREATE OR REPLACE FUNCTION mice_get_event(p_event_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_evt jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', e.id, 'name', e.name, 'kind', e.kind, 'status', e.status,
    'start_date', e.start_date, 'end_date', e.end_date,
    'start_time', e.start_time, 'end_time', e.end_time,
    'expected_pax', e.expected_pax, 'actual_pax', e.actual_pax,
    'organizer_name', e.organizer_name, 'organizer_company', e.organizer_company,
    'organizer_email', e.organizer_email, 'organizer_phone', e.organizer_phone,
    'organizer_doc', e.organizer_doc,
    'layout', e.layout, 'notes', e.notes, 'special_requests', e.special_requests,
    'estimated_total', e.estimated_total, 'contracted_total', e.contracted_total,
    'invoiced_total', e.invoiced_total, 'paid_total', e.paid_total,
    'created_at', e.created_at, 'confirmed_at', e.confirmed_at,
    'venue', CASE WHEN e.primary_venue_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', id, 'name', name, 'capacity_max', capacity_max,
        'daily_rate', daily_rate, 'features', features)
       FROM event_venues WHERE id = e.primary_venue_id) END,
    'sales_rep', CASE WHEN e.sales_rep_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', id, 'name', name) FROM profiles WHERE id = e.sales_rep_id) END,
    'venue_dates', (
      SELECT COALESCE(jsonb_agg(date ORDER BY date), '[]'::jsonb)
      FROM event_venue_bookings WHERE event_id = e.id AND status != 'released'
    ),
    'proposals', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.id, 'version', p.version, 'status', p.status,
        'subtotal', p.subtotal, 'discount', p.discount, 'total', p.total,
        'valid_until', p.valid_until, 'sent_at', p.sent_at, 'accepted_at', p.accepted_at,
        'items', p.items, 'notes', p.notes, 'created_at', p.created_at
      ) ORDER BY p.version DESC), '[]'::jsonb)
      FROM event_proposals p WHERE p.event_id = e.id
    ),
    'contract', (
      SELECT jsonb_build_object('id', c.id, 'status', c.status, 'total', c.total,
        'terms', c.terms, 'payment_terms', c.payment_terms, 'cancellation_terms', c.cancellation_terms,
        'signed_by_name', c.signed_by_name, 'signed_by_doc', c.signed_by_doc,
        'signed_at', c.signed_at)
      FROM event_contracts c WHERE c.event_id = e.id
      ORDER BY c.created_at DESC LIMIT 1
    ),
    'room_blocks', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', b.id, 'qty', b.qty, 'qty_picked_up', b.qty_picked_up,
        'check_in', b.check_in, 'check_out', b.check_out,
        'rate_amount', b.rate_amount, 'total_amount', b.total_amount,
        'status', b.status,
        'room_type_name', (SELECT name FROM room_types WHERE id = b.room_type_id)
      ) ORDER BY b.check_in), '[]'::jsonb)
      FROM event_room_blocks b WHERE b.event_id = e.id
    ),
    'invoice_items', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'description', i.description,
        'qty', i.qty, 'unit_price', i.unit_price, 'total', i.total,
        'status', i.status, 'folio_id', i.folio_id
      ) ORDER BY i.created_at), '[]'::jsonb)
      FROM event_invoice_items i WHERE i.event_id = e.id
    )
  )
  INTO v_evt
  FROM events e
  WHERE e.id = p_event_id
    AND e.property_id IN (SELECT property_id FROM user_property_ids());

  IF v_evt IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'event_not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'event', v_evt);
END $$;

GRANT EXECUTE ON FUNCTION mice_get_event(text) TO authenticated;

-- mice_create_proposal
CREATE OR REPLACE FUNCTION mice_create_proposal(
  p_event_id text,
  p_items jsonb, -- [{kind, description, qty, unit_price, total}]
  p_discount numeric DEFAULT 0,
  p_valid_until date DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_id text; v_v integer; v_actor text;
  v_subtotal numeric(14,2);
BEGIN
  SELECT property_id INTO v_pid FROM events WHERE id = p_event_id;
  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'event_not_found');
  END IF;

  SELECT COALESCE(MAX(version), 0) + 1 INTO v_v
  FROM event_proposals WHERE event_id = p_event_id;

  -- Marca propostas anteriores como superseded
  UPDATE event_proposals
  SET status = 'superseded'
  WHERE event_id = p_event_id AND status IN ('draft','sent');

  -- Calcula subtotal
  SELECT COALESCE(SUM((item->>'total')::numeric), 0)::numeric(14,2) INTO v_subtotal
  FROM jsonb_array_elements(p_items) item;

  v_id := 'evp-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  INSERT INTO event_proposals (
    id, event_id, property_id, version, status,
    items, subtotal, discount, total,
    valid_until, notes, created_by
  ) VALUES (
    v_id, p_event_id, v_pid, v_v, 'draft',
    p_items, v_subtotal, p_discount, v_subtotal - p_discount,
    p_valid_until, p_notes, v_actor
  );

  -- Atualiza estimado no evento
  UPDATE events
  SET estimated_total = v_subtotal - p_discount,
      status = CASE WHEN status = 'inquiry' THEN 'proposal_sent' ELSE status END,
      updated_at = now()
  WHERE id = p_event_id;

  RETURN jsonb_build_object('ok', true, 'proposal_id', v_id, 'version', v_v);
END $$;

GRANT EXECUTE ON FUNCTION mice_create_proposal(text, jsonb, numeric, date, text) TO authenticated;

-- mice_send_proposal
CREATE OR REPLACE FUNCTION mice_send_proposal(p_proposal_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE event_proposals
  SET status = 'sent', sent_at = now(), updated_at = now()
  WHERE id = p_proposal_id AND status = 'draft'
    AND property_id IN (SELECT property_id FROM user_property_ids());
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_draft_or_not_found'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION mice_send_proposal(text) TO authenticated;

-- mice_accept_proposal
CREATE OR REPLACE FUNCTION mice_accept_proposal(p_proposal_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_event text; v_total numeric;
BEGIN
  SELECT event_id, total INTO v_event, v_total
  FROM event_proposals
  WHERE id = p_proposal_id AND status IN ('draft','sent')
    AND property_id IN (SELECT property_id FROM user_property_ids());

  IF v_event IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'cannot_accept'); END IF;

  UPDATE event_proposals
  SET status = 'accepted', accepted_at = now(), updated_at = now()
  WHERE id = p_proposal_id;

  UPDATE events
  SET status = 'confirmed', confirmed_at = now(),
      contracted_total = v_total, updated_at = now()
  WHERE id = v_event;

  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION mice_accept_proposal(text) TO authenticated;

-- mice_create_contract
CREATE OR REPLACE FUNCTION mice_create_contract(
  p_event_id text,
  p_proposal_id text,
  p_terms text,
  p_payment_terms text DEFAULT NULL,
  p_cancellation_terms text DEFAULT NULL,
  p_signed_by_name text DEFAULT NULL,
  p_signed_by_doc text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_id text; v_total numeric;
BEGIN
  SELECT e.property_id, p.total
  INTO v_pid, v_total
  FROM events e
  LEFT JOIN event_proposals p ON p.id = p_proposal_id
  WHERE e.id = p_event_id;

  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'event_not_found');
  END IF;

  v_id := 'evc-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);

  INSERT INTO event_contracts (
    id, event_id, proposal_id, property_id,
    status, total, terms, payment_terms, cancellation_terms,
    signed_by_name, signed_by_doc,
    signed_at
  ) VALUES (
    v_id, p_event_id, p_proposal_id, v_pid,
    CASE WHEN p_signed_by_name IS NOT NULL THEN 'signed' ELSE 'pending_signature' END,
    COALESCE(v_total, 0), p_terms, p_payment_terms, p_cancellation_terms,
    p_signed_by_name, p_signed_by_doc,
    CASE WHEN p_signed_by_name IS NOT NULL THEN now() END
  );

  IF p_signed_by_name IS NOT NULL THEN
    UPDATE events SET status = 'contract_signed', updated_at = now() WHERE id = p_event_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'contract_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION mice_create_contract(text, text, text, text, text, text, text) TO authenticated;

-- mice_sign_contract
CREATE OR REPLACE FUNCTION mice_sign_contract(
  p_contract_id text, p_signed_by_name text, p_signed_by_doc text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_event text;
BEGIN
  SELECT event_id INTO v_event FROM event_contracts
  WHERE id = p_contract_id AND property_id IN (SELECT property_id FROM user_property_ids());
  IF v_event IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'contract_not_found'); END IF;

  UPDATE event_contracts
  SET status = 'signed', signed_by_name = p_signed_by_name,
      signed_by_doc = p_signed_by_doc, signed_at = now(), updated_at = now()
  WHERE id = p_contract_id;

  UPDATE events SET status = 'contract_signed', updated_at = now() WHERE id = v_event;
  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION mice_sign_contract(text, text, text) TO authenticated;

-- mice_add_room_block
CREATE OR REPLACE FUNCTION mice_add_room_block(
  p_event_id text,
  p_room_type_id text,
  p_qty integer,
  p_check_in date,
  p_check_out date,
  p_rate_amount numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_id text; v_total numeric;
BEGIN
  SELECT property_id INTO v_pid FROM events WHERE id = p_event_id;
  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'event_not_found');
  END IF;

  v_total := p_qty * (p_check_out - p_check_in) * p_rate_amount;

  v_id := 'evrb-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);

  INSERT INTO event_room_blocks (
    id, event_id, property_id, room_type_id, qty,
    check_in, check_out, rate_amount, total_amount, status
  ) VALUES (
    v_id, p_event_id, v_pid, p_room_type_id, p_qty,
    p_check_in, p_check_out, p_rate_amount, v_total, 'blocked'
  );

  RETURN jsonb_build_object('ok', true, 'room_block_id', v_id, 'total', v_total);
END $$;

GRANT EXECUTE ON FUNCTION mice_add_room_block(text, text, integer, date, date, numeric) TO authenticated;

-- mice_add_invoice_item
CREATE OR REPLACE FUNCTION mice_add_invoice_item(
  p_event_id text,
  p_kind text,
  p_description text,
  p_qty numeric,
  p_unit_price numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_id text;
BEGIN
  SELECT property_id INTO v_pid FROM events WHERE id = p_event_id;
  IF v_pid IS NULL OR v_pid NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'event_not_found');
  END IF;

  v_id := 'evi-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);

  INSERT INTO event_invoice_items (
    id, event_id, property_id, kind, description, qty, unit_price, total, status
  ) VALUES (
    v_id, p_event_id, v_pid, p_kind, p_description, p_qty, p_unit_price,
    p_qty * p_unit_price, 'pending'
  );

  RETURN jsonb_build_object('ok', true, 'invoice_item_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION mice_add_invoice_item(text, text, text, numeric, numeric) TO authenticated;

-- mice_dashboard
CREATE OR REPLACE FUNCTION mice_dashboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text;
  v_active integer; v_inquiry integer; v_proposal integer; v_confirmed integer; v_signed integer;
  v_revenue_30d numeric; v_pipeline numeric; v_upcoming jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT
    COUNT(*) FILTER (WHERE status NOT IN ('cancelled','executed')),
    COUNT(*) FILTER (WHERE status = 'inquiry'),
    COUNT(*) FILTER (WHERE status IN ('proposal_sent','negotiating')),
    COUNT(*) FILTER (WHERE status = 'confirmed'),
    COUNT(*) FILTER (WHERE status IN ('contract_signed','executed'))
  INTO v_active, v_inquiry, v_proposal, v_confirmed, v_signed
  FROM events WHERE property_id = v_pid;

  SELECT COALESCE(SUM(contracted_total), 0)::numeric(14,2) INTO v_revenue_30d
  FROM events
  WHERE property_id = v_pid AND start_date BETWEEN CURRENT_DATE - 30 AND CURRENT_DATE
    AND status IN ('contract_signed','executed');

  SELECT COALESCE(SUM(estimated_total), 0)::numeric(14,2) INTO v_pipeline
  FROM events WHERE property_id = v_pid
    AND status IN ('proposal_sent','negotiating','confirmed');

  SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'kind', kind, 'status', status,
    'start_date', start_date, 'expected_pax', expected_pax,
    'organizer_name', organizer_name,
    'contracted_total', contracted_total,
    'venue_name', (SELECT name FROM event_venues WHERE id = primary_venue_id)
  ) ORDER BY start_date)
  INTO v_upcoming
  FROM events
  WHERE property_id = v_pid AND start_date >= CURRENT_DATE
    AND status NOT IN ('cancelled')
  LIMIT 10;

  RETURN jsonb_build_object(
    'ok', true,
    'active_events', v_active,
    'inquiry', v_inquiry,
    'in_proposal', v_proposal,
    'confirmed', v_confirmed,
    'signed', v_signed,
    'revenue_30d', v_revenue_30d,
    'pipeline_value', v_pipeline,
    'upcoming', COALESCE(v_upcoming, '[]'::jsonb)
  );
END $$;

GRANT EXECUTE ON FUNCTION mice_dashboard() TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- SEED — 3 venues, 4 eventos demo (1 por status), proposta+contrato no executado
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO event_venues (id, property_id, name, description, capacity_max, area_m2, layouts, hourly_rate, daily_rate, features) VALUES
  ('evv-salao-jade', 'hc-demo-01', 'Salão Jade',
   'Salão principal · pé-direito 4m, vista jardim',
   120, 180.00,
   '[{"name":"Banquete","capacity":80},{"name":"Auditório","capacity":120},{"name":"U","capacity":40},{"name":"Coquetel","capacity":150}]'::jsonb,
   400.00, 4500.00,
   ARRAY['ac','projetor','som','wifi','iluminacao_cenica']::text[]),
  ('evv-terraco', 'hc-demo-01', 'Terraço Mirante',
   'Espaço aberto rooftop · ideal para coquetéis e cerimônias',
   80, 120.00,
   '[{"name":"Coquetel","capacity":80},{"name":"Cerimonia","capacity":60},{"name":"Banquete","capacity":50}]'::jsonb,
   350.00, 3800.00,
   ARRAY['vista','som','iluminacao','toldo']::text[]),
  ('evv-sala-onix', 'hc-demo-01', 'Sala Ônix',
   'Sala executiva para reuniões corporativas pequenas',
   20, 35.00,
   '[{"name":"Reuniao","capacity":12},{"name":"U","capacity":18},{"name":"Auditorio","capacity":20}]'::jsonb,
   180.00, 1500.00,
   ARRAY['ac','tv_75','videoconf','wifi','flipchart']::text[])
ON CONFLICT (id) DO NOTHING;

-- Evento 1: INQUIRY (ainda pra avaliar)
INSERT INTO events (
  id, property_id, name, kind, status, start_date, end_date,
  expected_pax, organizer_name, organizer_company, organizer_email, organizer_phone,
  primary_venue_id, layout, sales_rep_id, notes
) VALUES (
  'evt-demo-001', 'hc-demo-01', 'Aniversário 50 anos · Helena',
  'birthday', 'inquiry',
  CURRENT_DATE + 45, CURRENT_DATE + 45,
  60, 'Helena Marques', NULL, 'helena.m@gmail.com', '+5511987654321',
  'evv-terraco', 'Coquetel', NULL,
  'Cliente quer open bar de drinks autorais e DJ até 02h.'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO event_venue_bookings (id, event_id, venue_id, property_id, date, status)
VALUES ('evb-demo-001a', 'evt-demo-001', 'evv-terraco', 'hc-demo-01', CURRENT_DATE + 45, 'blocked')
ON CONFLICT DO NOTHING;

-- Evento 2: PROPOSAL_SENT
INSERT INTO events (
  id, property_id, name, kind, status, start_date, end_date,
  expected_pax, organizer_name, organizer_company, organizer_email, organizer_phone, organizer_doc,
  primary_venue_id, layout, sales_rep_id, notes,
  estimated_total
) VALUES (
  'evt-demo-002', 'hc-demo-01', 'Reunião Conselho · Acme Holdings',
  'corporate', 'proposal_sent',
  CURRENT_DATE + 14, CURRENT_DATE + 15,
  18, 'Maria Silva', 'Acme Holdings S.A.', 'maria.silva@acme.com.br', '+5511933334444', '12345678000199',
  'evv-sala-onix', 'U', NULL,
  'Reunião de 2 dias com almoço executivo e coffee break.',
  18500.00
) ON CONFLICT (id) DO NOTHING;

INSERT INTO event_venue_bookings (id, event_id, venue_id, property_id, date, status) VALUES
  ('evb-demo-002a', 'evt-demo-002', 'evv-sala-onix', 'hc-demo-01', CURRENT_DATE + 14, 'blocked'),
  ('evb-demo-002b', 'evt-demo-002', 'evv-sala-onix', 'hc-demo-01', CURRENT_DATE + 15, 'blocked')
ON CONFLICT DO NOTHING;

INSERT INTO event_proposals (id, event_id, property_id, version, status, items, subtotal, total, valid_until, sent_at)
VALUES (
  'evp-demo-002-v1', 'evt-demo-002', 'hc-demo-01', 1, 'sent',
  '[
    {"kind":"venue_rental","description":"Sala Ônix · 2 diárias","qty":2,"unit_price":1500,"total":3000},
    {"kind":"av","description":"Equipamento de videoconferência completo","qty":1,"unit_price":1200,"total":1200},
    {"kind":"catering","description":"Coffee break × 2","qty":2,"unit_price":1800,"total":3600},
    {"kind":"catering","description":"Almoço executivo · 18 pax × 2 dias","qty":36,"unit_price":180,"total":6480},
    {"kind":"accommodation","description":"5 quartos Standard · 1 noite","qty":5,"unit_price":650,"total":3250},
    {"kind":"staff","description":"Capitão de salão dedicado","qty":2,"unit_price":485,"total":970}
  ]'::jsonb,
  18500.00, 18500.00,
  CURRENT_DATE + 7, now() - interval '3 days'
) ON CONFLICT DO NOTHING;

-- Evento 3: CONTRACT_SIGNED com tudo (proposta aceita, contrato, room block, invoice items)
INSERT INTO events (
  id, property_id, name, kind, status, start_date, end_date,
  expected_pax, organizer_name, organizer_company, organizer_email, organizer_phone, organizer_doc,
  primary_venue_id, layout, sales_rep_id, notes,
  estimated_total, contracted_total
) VALUES (
  'evt-demo-003', 'hc-demo-01', 'Casamento · Beatriz & Rafael',
  'wedding', 'contract_signed',
  CURRENT_DATE + 60, CURRENT_DATE + 60,
  120, 'Beatriz Andrade', NULL, 'bia.andrade@gmail.com', '+5511955556666', '11122233344',
  'evv-salao-jade', 'Banquete', NULL,
  'Cerimônia 18h, banquete 19h30, festa até 03h. Bolo da casa Cris Confeitaria, banda The Set Live.',
  78000.00, 78000.00
) ON CONFLICT (id) DO NOTHING;

INSERT INTO event_venue_bookings (id, event_id, venue_id, property_id, date, status)
VALUES ('evb-demo-003a', 'evt-demo-003', 'evv-salao-jade', 'hc-demo-01', CURRENT_DATE + 60, 'confirmed')
ON CONFLICT DO NOTHING;

INSERT INTO event_proposals (id, event_id, property_id, version, status, items, subtotal, total, valid_until, sent_at, accepted_at)
VALUES (
  'evp-demo-003-v2', 'evt-demo-003', 'hc-demo-01', 2, 'accepted',
  '[
    {"kind":"venue_rental","description":"Salão Jade · 12h","qty":1,"unit_price":4500,"total":4500},
    {"kind":"venue_rental","description":"Terraço Mirante · cerimônia 1h","qty":1,"unit_price":2500,"total":2500},
    {"kind":"catering","description":"Banquete sentado · 120 pax · entrada+prato+sobremesa","qty":120,"unit_price":380,"total":45600},
    {"kind":"open_bar","description":"Open bar premium · 6h · drinks autorais","qty":120,"unit_price":120,"total":14400},
    {"kind":"av","description":"Som, iluminação cênica, projeção","qty":1,"unit_price":4800,"total":4800},
    {"kind":"decoration","description":"Decoração floral completa (cerimônia + banquete)","qty":1,"unit_price":4200,"total":4200},
    {"kind":"staff","description":"Capitão de salão + 12 garçons","qty":13,"unit_price":154,"total":2000}
  ]'::jsonb,
  78000.00, 78000.00,
  CURRENT_DATE + 5, now() - interval '20 days', now() - interval '15 days'
) ON CONFLICT DO NOTHING;

INSERT INTO event_contracts (id, event_id, proposal_id, property_id, status, total, terms, payment_terms, cancellation_terms, signed_by_name, signed_by_doc, signed_at)
VALUES (
  'evc-demo-003', 'evt-demo-003', 'evp-demo-003-v2', 'hc-demo-01', 'signed', 78000.00,
  'Contrato de prestação de serviços para realização de casamento conforme proposta v2 aceita em ' ||
   to_char(now() - interval '15 days', 'DD/MM/YYYY') || '. ' ||
   'Inclui salão, terraço, catering, open bar, decoração floral, AV e equipe de serviço.',
  '40% sinal na assinatura · 60% até 7 dias antes do evento · pagamento via Pix ou transferência',
  'Cancelamento até 60 dias antes: 70% de retenção. Entre 60 e 30 dias: 85%. Menos de 30 dias: 100%.',
  'Beatriz Andrade', '11122233344',
  now() - interval '10 days'
) ON CONFLICT DO NOTHING;

INSERT INTO event_room_blocks (id, event_id, property_id, room_type_id, qty, check_in, check_out, rate_amount, total_amount, status)
SELECT
  'evrb-demo-003a', 'evt-demo-003', 'hc-demo-01', rt.id, 8, CURRENT_DATE + 60, CURRENT_DATE + 61, 850.00, 6800.00, 'blocked'
FROM room_types rt WHERE rt.property_id = 'hc-demo-01' LIMIT 1
ON CONFLICT DO NOTHING;

INSERT INTO event_invoice_items (id, event_id, property_id, kind, description, qty, unit_price, total, status)
VALUES
  ('evi-demo-003a', 'evt-demo-003', 'hc-demo-01', 'venue_rental', 'Sinal 40% · Salão Jade + Terraço', 1, 31200, 31200, 'paid'),
  ('evi-demo-003b', 'evt-demo-003', 'hc-demo-01', 'venue_rental', 'Saldo 60% · até 53 dias', 1, 46800, 46800, 'pending')
ON CONFLICT DO NOTHING;

-- Evento 4: CANCELADO histórico
INSERT INTO events (
  id, property_id, name, kind, status, start_date, end_date,
  expected_pax, organizer_name, organizer_company, organizer_email,
  primary_venue_id, layout,
  estimated_total, contracted_total,
  cancelled_at, cancellation_reason
) VALUES (
  'evt-demo-004', 'hc-demo-01', 'Lançamento Produto · TechCo',
  'corporate', 'cancelled',
  CURRENT_DATE - 20, CURRENT_DATE - 20,
  80, 'Bruno Pereira', 'TechCo Brasil', 'bruno@techco.com.br',
  'evv-salao-jade', 'Auditório',
  35000.00, 0.00,
  now() - interval '40 days', 'Cancelamento por reorganização interna · cliente pediu reembolso 70% do sinal'
) ON CONFLICT (id) DO NOTHING;

COMMIT;
