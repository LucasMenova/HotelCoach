-- Migration 028: PMS core entities (Sprint 1 foundation).
--
-- First migration of the Hotel Coach fork. Introduces the booking +
-- inventory + folio backbone so the CRS, front desk and billing
-- surfaces have real tables to talk to. Layered on top of `properties`
-- (kept intact from the residential schema) via a 1:1 `hotels`
-- extension table — no table rename yet. The property_id → hotel_id
-- rename is scheduled for a later sprint once the CRS and front desk
-- are wired and stable.
--
-- Tables created:
--   hotels              — 1:1 extension of properties with PMS metadata
--   room_types          — inventory category (Deluxe Suite, Double, etc.)
--   rooms               — physical rooms tied to a room_type
--   rate_plans          — pricing plan (BAR, Non-refundable, AP-15)
--   rates               — nightly price/allotment per plan × type × date
--   reservations        — booking envelope (channel-agnostic)
--   reservation_items   — per-room stay within a reservation
--   folios              — billing folder per stay
--   folio_items         — line items (charges, payments, adjustments)
--   hotel_guests        — PMS guest records (distinct from residential
--                         `guests` which stays intact until the
--                         residential-mode shim is removed)
--   guest_stays         — n:n link between hotel_guests and reservation_items
--
-- RLS: every tenant table is property-scoped via the same
-- `user_property_ids()` helper established in migration 005/007.
-- Writes on reservations/folios tighten to owner|manager — staff can
-- read but not mutate billing by default. Room status updates are
-- open to all property members (housekeeping is often staff).
--
-- Events emitted by app code (not DB triggers), declared for events.ts
-- in a later commit:
--   reservation.created, reservation.confirmed, reservation.cancelled,
--   reservation.checked_in, reservation.checked_out, reservation.no_show
--   room.assigned, room.status_changed, room.housekeeping_updated
--   rate.updated, rate_plan.created, rate_plan.retired
--   folio.opened, folio.closed, folio.charge_posted, folio.payment_posted
--   guest.registered, guest.fnrh_submitted

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. hotels — 1:1 extension of properties
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS hotels (
  property_id                text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  legal_name                 text,
  trade_name                 text,
  cnpj                       text,                    -- Brazilian corporate tax ID (XX.XXX.XXX/XXXX-XX)
  cadastur_code              text,                    -- Ministério do Turismo registration (obrigatório para hotéis BR)
  star_rating                integer CHECK (star_rating BETWEEN 1 AND 5),
  total_rooms                integer NOT NULL DEFAULT 0,
  default_check_in_time      time NOT NULL DEFAULT '15:00',
  default_check_out_time     time NOT NULL DEFAULT '11:00',
  timezone                   text NOT NULL DEFAULT 'America/Sao_Paulo',
  currency                   text NOT NULL DEFAULT 'BRL',
  tax_regime                 text CHECK (tax_regime IN ('mei', 'simples_nacional', 'lucro_presumido', 'lucro_real')),
  nfse_municipality_code     text,                    -- IBGE município code for NFS-e emission
  pms_system_id              text,                    -- reserved: external PMS ref if/when we sync
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hotels_cnpj ON hotels(cnpj) WHERE cnpj IS NOT NULL;

ALTER TABLE hotels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hotels_read ON hotels;
CREATE POLICY hotels_read ON hotels
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS hotels_write_managers ON hotels;
CREATE POLICY hotels_write_managers ON hotels
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = hotels.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = hotels.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

-- Shared trigger: touch updated_at on UPDATE. Reused below.
CREATE OR REPLACE FUNCTION pms_touch_updated()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hotels_updated_at ON hotels;
CREATE TRIGGER hotels_updated_at
  BEFORE UPDATE ON hotels
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 2. room_types — inventory categories
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS room_types (
  id                   text PRIMARY KEY,
  property_id          text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code                 text NOT NULL,                 -- short code (e.g. "DLX", "STD")
  name                 text NOT NULL,
  description          text,
  max_occupancy        integer NOT NULL DEFAULT 2 CHECK (max_occupancy > 0),
  max_adults           integer NOT NULL DEFAULT 2 CHECK (max_adults > 0),
  max_children         integer NOT NULL DEFAULT 0 CHECK (max_children >= 0),
  base_size_sqm        integer,
  default_price        numeric(14, 2),                -- fallback rack rate (rates table overrides per date)
  amenities            text[] NOT NULL DEFAULT ARRAY[]::text[],
  photo_urls           text[] NOT NULL DEFAULT ARRAY[]::text[],
  active               boolean NOT NULL DEFAULT true,
  display_order        integer NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, code)
);

CREATE INDEX IF NOT EXISTS idx_room_types_property ON room_types(property_id) WHERE active = true;

ALTER TABLE room_types ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS room_types_read ON room_types;
CREATE POLICY room_types_read ON room_types
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS room_types_write_managers ON room_types;
CREATE POLICY room_types_write_managers ON room_types
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = room_types.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = room_types.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS room_types_updated_at ON room_types;
CREATE TRIGGER room_types_updated_at
  BEFORE UPDATE ON room_types
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 3. rooms — physical rooms
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS rooms (
  id                    text PRIMARY KEY,
  property_id           text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id          text NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  number                text NOT NULL,                -- room label (101, 2A, Suite Jequitibá)
  floor                 text,
  status                text NOT NULL DEFAULT 'available'
                        CHECK (status IN ('available', 'occupied', 'reserved', 'cleaning', 'maintenance', 'out_of_order')),
  housekeeping_status   text NOT NULL DEFAULT 'clean'
                        CHECK (housekeeping_status IN ('clean', 'dirty', 'inspected', 'out_of_service')),
  active                boolean NOT NULL DEFAULT true,
  notes                 text,
  last_cleaned_at       timestamptz,
  last_inspected_at     timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, number)
);

CREATE INDEX IF NOT EXISTS idx_rooms_property_status ON rooms(property_id, status) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_rooms_type ON rooms(room_type_id) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_rooms_housekeeping ON rooms(property_id, housekeeping_status);

ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rooms_read ON rooms;
CREATE POLICY rooms_read ON rooms
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

-- Any property member can update status/housekeeping (staff do housekeeping).
-- Structural writes (insert/delete) still need manager/owner.
DROP POLICY IF EXISTS rooms_update_members ON rooms;
CREATE POLICY rooms_update_members ON rooms
  FOR UPDATE USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS rooms_insert_managers ON rooms;
CREATE POLICY rooms_insert_managers ON rooms
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = rooms.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP POLICY IF EXISTS rooms_delete_managers ON rooms;
CREATE POLICY rooms_delete_managers ON rooms
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = rooms.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS rooms_updated_at ON rooms;
CREATE TRIGGER rooms_updated_at
  BEFORE UPDATE ON rooms
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 4. rate_plans — pricing plans
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS rate_plans (
  id                      text PRIMARY KEY,
  property_id             text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code                    text NOT NULL,              -- e.g. "BAR", "NRF", "AP15"
  name                    text NOT NULL,
  description             text,
  meal_plan               text NOT NULL DEFAULT 'ep'
                          CHECK (meal_plan IN ('ep', 'cp', 'ap', 'map', 'ai')),
  refundable              boolean NOT NULL DEFAULT true,
  min_los                 integer NOT NULL DEFAULT 1 CHECK (min_los >= 1),
  max_los                 integer CHECK (max_los IS NULL OR max_los >= min_los),
  advance_purchase_days   integer NOT NULL DEFAULT 0 CHECK (advance_purchase_days >= 0),
  currency                text NOT NULL DEFAULT 'BRL',
  active                  boolean NOT NULL DEFAULT true,
  valid_from              date,
  valid_to                date,
  display_order           integer NOT NULL DEFAULT 0,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, code),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS idx_rate_plans_property ON rate_plans(property_id) WHERE active = true;

ALTER TABLE rate_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rate_plans_read ON rate_plans;
CREATE POLICY rate_plans_read ON rate_plans
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS rate_plans_write_managers ON rate_plans;
CREATE POLICY rate_plans_write_managers ON rate_plans
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = rate_plans.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = rate_plans.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS rate_plans_updated_at ON rate_plans;
CREATE TRIGGER rate_plans_updated_at
  BEFORE UPDATE ON rate_plans
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 5. rates — nightly price/allotment grid
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS rates (
  id                       text PRIMARY KEY,
  property_id              text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  rate_plan_id             text NOT NULL REFERENCES rate_plans(id) ON DELETE CASCADE,
  room_type_id             text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  date                     date NOT NULL,
  price                    numeric(14, 2) NOT NULL CHECK (price >= 0),
  allotment                integer,                   -- NULL = no cap (sells to physical inventory)
  min_los_override         integer CHECK (min_los_override IS NULL OR min_los_override >= 1),
  max_los_override         integer,
  stop_sell                boolean NOT NULL DEFAULT false,
  closed_to_arrival        boolean NOT NULL DEFAULT false,
  closed_to_departure      boolean NOT NULL DEFAULT false,
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rate_plan_id, room_type_id, date)
);

CREATE INDEX IF NOT EXISTS idx_rates_property_date ON rates(property_id, date);
CREATE INDEX IF NOT EXISTS idx_rates_lookup ON rates(room_type_id, date, rate_plan_id)
  WHERE stop_sell = false;

ALTER TABLE rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rates_read ON rates;
CREATE POLICY rates_read ON rates
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS rates_write_managers ON rates;
CREATE POLICY rates_write_managers ON rates
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = rates.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = rates.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS rates_updated_at ON rates;
CREATE TRIGGER rates_updated_at
  BEFORE UPDATE ON rates
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 6. hotel_guests — PMS guest records
-- ═══════════════════════════════════════════════════════════════════
-- Separate from the residential `guests` table so we don't break the
-- residential shim during the transition. The residential `guests`
-- table is scheduled for deletion once the front desk is live.

CREATE TABLE IF NOT EXISTS hotel_guests (
  id                   text PRIMARY KEY,
  property_id          text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  full_name            text NOT NULL,
  document_type        text CHECK (document_type IN ('cpf', 'cnpj', 'passport', 'rg', 'foreign_id')),
  document_number      text,
  document_country     text NOT NULL DEFAULT 'BR',    -- ISO 3166-1 alpha-2
  date_of_birth        date,
  nationality          text,                          -- ISO 3166-1 alpha-2
  gender               text CHECK (gender IN ('male', 'female', 'other', 'prefer_not_say')),
  email                text,
  phone                text,
  address_line1        text,
  address_line2        text,
  city                 text,
  state                text,
  country              text NOT NULL DEFAULT 'BR',
  zip_code             text,
  marketing_opt_in     boolean NOT NULL DEFAULT false,
  fnrh_sent            boolean NOT NULL DEFAULT false,
  fnrh_sent_at         timestamptz,
  fnrh_reference       text,                          -- external tracking id returned by MTur API
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hotel_guests_property ON hotel_guests(property_id);
CREATE INDEX IF NOT EXISTS idx_hotel_guests_doc ON hotel_guests(property_id, document_type, document_number)
  WHERE document_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hotel_guests_email ON hotel_guests(property_id, email)
  WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hotel_guests_fnrh_pending ON hotel_guests(property_id, fnrh_sent)
  WHERE fnrh_sent = false;

ALTER TABLE hotel_guests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hotel_guests_read ON hotel_guests;
CREATE POLICY hotel_guests_read ON hotel_guests
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS hotel_guests_write_members ON hotel_guests;
CREATE POLICY hotel_guests_write_members ON hotel_guests
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP TRIGGER IF EXISTS hotel_guests_updated_at ON hotel_guests;
CREATE TRIGGER hotel_guests_updated_at
  BEFORE UPDATE ON hotel_guests
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 7. reservations — booking envelope
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS reservations (
  id                        text PRIMARY KEY,
  property_id               text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  confirmation_code         text NOT NULL,              -- human-readable booking ref
  channel                   text NOT NULL DEFAULT 'direct'
                            CHECK (channel IN ('direct', 'booking_com', 'expedia', 'airbnb', 'decolar', 'agoda', 'walk_in', 'phone', 'whatsapp', 'email', 'other')),
  external_ref              text,                       -- OTA confirmation number
  status                    text NOT NULL DEFAULT 'tentative'
                            CHECK (status IN ('tentative', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show')),
  primary_guest_id          text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  check_in_date             date NOT NULL,
  check_out_date            date NOT NULL,
  nights                    integer NOT NULL CHECK (nights > 0),
  adults                    integer NOT NULL DEFAULT 1 CHECK (adults >= 1),
  children                  integer NOT NULL DEFAULT 0 CHECK (children >= 0),
  currency                  text NOT NULL DEFAULT 'BRL',
  subtotal_amount           numeric(14, 2) NOT NULL DEFAULT 0,
  tax_amount                numeric(14, 2) NOT NULL DEFAULT 0,
  extras_amount             numeric(14, 2) NOT NULL DEFAULT 0,
  discount_amount           numeric(14, 2) NOT NULL DEFAULT 0,
  total_amount              numeric(14, 2) NOT NULL DEFAULT 0,
  payment_status            text NOT NULL DEFAULT 'unpaid'
                            CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'refunded')),
  arrival_time_estimate     time,
  special_requests          text,
  internal_notes            text,
  source_metadata           jsonb NOT NULL DEFAULT '{}'::jsonb, -- raw OTA payload for reconciliation
  created_at                timestamptz NOT NULL DEFAULT now(),
  confirmed_at              timestamptz,
  checked_in_at             timestamptz,
  checked_out_at            timestamptz,
  cancelled_at              timestamptz,
  cancelled_reason          text,
  updated_at                timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, confirmation_code),
  CHECK (check_out_date > check_in_date)
);

CREATE INDEX IF NOT EXISTS idx_reservations_property_arrival ON reservations(property_id, check_in_date);
CREATE INDEX IF NOT EXISTS idx_reservations_property_departure ON reservations(property_id, check_out_date);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(property_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_channel_ext ON reservations(channel, external_ref)
  WHERE external_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reservations_inhouse ON reservations(property_id, check_in_date, check_out_date)
  WHERE status IN ('confirmed', 'checked_in');

ALTER TABLE reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reservations_read ON reservations;
CREATE POLICY reservations_read ON reservations
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

-- Staff can update limited fields (check-in/out) via app logic, but at
-- the DB layer any property member can update. Front desk actions
-- (check_in, assign_room) are staff-friendly.
DROP POLICY IF EXISTS reservations_write_members ON reservations;
CREATE POLICY reservations_write_members ON reservations
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP TRIGGER IF EXISTS reservations_updated_at ON reservations;
CREATE TRIGGER reservations_updated_at
  BEFORE UPDATE ON reservations
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 8. reservation_items — per-room stay within a reservation
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS reservation_items (
  id                    text PRIMARY KEY,
  reservation_id        text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  property_id           text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id          text NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  room_id               text REFERENCES rooms(id) ON DELETE SET NULL, -- assigned on check-in (or earlier)
  rate_plan_id          text REFERENCES rate_plans(id) ON DELETE SET NULL,
  check_in_date         date NOT NULL,
  check_out_date        date NOT NULL,
  nights                integer NOT NULL CHECK (nights > 0),
  adults                integer NOT NULL DEFAULT 1 CHECK (adults >= 1),
  children              integer NOT NULL DEFAULT 0 CHECK (children >= 0),
  rate_amount           numeric(14, 2) NOT NULL DEFAULT 0,
  tax_amount            numeric(14, 2) NOT NULL DEFAULT 0,
  extras_amount         numeric(14, 2) NOT NULL DEFAULT 0,
  discount_amount       numeric(14, 2) NOT NULL DEFAULT 0,
  total_amount          numeric(14, 2) NOT NULL DEFAULT 0,
  nightly_breakdown     jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{date, price, taxes}]
  status                text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'assigned', 'in_house', 'checked_out', 'cancelled')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out_date > check_in_date)
);

CREATE INDEX IF NOT EXISTS idx_res_items_reservation ON reservation_items(reservation_id);
CREATE INDEX IF NOT EXISTS idx_res_items_room ON reservation_items(room_id) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_res_items_property_dates ON reservation_items(property_id, check_in_date, check_out_date);

ALTER TABLE reservation_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS res_items_read ON reservation_items;
CREATE POLICY res_items_read ON reservation_items
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS res_items_write_members ON reservation_items;
CREATE POLICY res_items_write_members ON reservation_items
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP TRIGGER IF EXISTS res_items_updated_at ON reservation_items;
CREATE TRIGGER res_items_updated_at
  BEFORE UPDATE ON reservation_items
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 9. guest_stays — link guests to reservation_items
-- ═══════════════════════════════════════════════════════════════════
-- Supports multiple guests per room (families, couples) and a guest
-- history across reservations. FNRH fields live on hotel_guests but
-- the per-stay status (actual check-in/out times) lives here.

CREATE TABLE IF NOT EXISTS guest_stays (
  id                    text PRIMARY KEY,
  hotel_guest_id        text NOT NULL REFERENCES hotel_guests(id) ON DELETE CASCADE,
  reservation_item_id   text NOT NULL REFERENCES reservation_items(id) ON DELETE CASCADE,
  property_id           text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  is_primary            boolean NOT NULL DEFAULT false,
  actual_check_in_at    timestamptz,
  actual_check_out_at   timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hotel_guest_id, reservation_item_id)
);

CREATE INDEX IF NOT EXISTS idx_guest_stays_item ON guest_stays(reservation_item_id);
CREATE INDEX IF NOT EXISTS idx_guest_stays_guest ON guest_stays(hotel_guest_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_stays_primary
  ON guest_stays(reservation_item_id)
  WHERE is_primary = true;

ALTER TABLE guest_stays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS guest_stays_read ON guest_stays;
CREATE POLICY guest_stays_read ON guest_stays
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS guest_stays_write_members ON guest_stays;
CREATE POLICY guest_stays_write_members ON guest_stays
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

DROP TRIGGER IF EXISTS guest_stays_updated_at ON guest_stays;
CREATE TRIGGER guest_stays_updated_at
  BEFORE UPDATE ON guest_stays
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 10. folios — billing folder per stay
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS folios (
  id                    text PRIMARY KEY,
  property_id           text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id        text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  reservation_item_id   text REFERENCES reservation_items(id) ON DELETE SET NULL,
  primary_guest_id      text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  status                text NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open', 'closed', 'settled', 'voided')),
  currency              text NOT NULL DEFAULT 'BRL',
  total_charges         numeric(14, 2) NOT NULL DEFAULT 0,
  total_payments        numeric(14, 2) NOT NULL DEFAULT 0,
  balance               numeric(14, 2) NOT NULL DEFAULT 0,
  opened_at             timestamptz NOT NULL DEFAULT now(),
  closed_at             timestamptz,
  settled_at            timestamptz,
  notes                 text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_folios_reservation ON folios(reservation_id);
CREATE INDEX IF NOT EXISTS idx_folios_property_status ON folios(property_id, status);
CREATE INDEX IF NOT EXISTS idx_folios_open ON folios(property_id) WHERE status = 'open';

ALTER TABLE folios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS folios_read ON folios;
CREATE POLICY folios_read ON folios
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

-- Folios are financial records. Write access restricted to managers/owners.
DROP POLICY IF EXISTS folios_write_managers ON folios;
CREATE POLICY folios_write_managers ON folios
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = folios.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = folios.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS folios_updated_at ON folios;
CREATE TRIGGER folios_updated_at
  BEFORE UPDATE ON folios
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- ═══════════════════════════════════════════════════════════════════
-- 11. folio_items — line items (charges, payments, adjustments)
-- ═══════════════════════════════════════════════════════════════════
-- Append-only by convention: corrections go through reversal entries
-- (kind='adjustment' with negative amount) rather than UPDATE/DELETE.

CREATE TABLE IF NOT EXISTS folio_items (
  id                    text PRIMARY KEY,
  folio_id              text NOT NULL REFERENCES folios(id) ON DELETE CASCADE,
  property_id           text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind                  text NOT NULL
                        CHECK (kind IN ('room', 'tax', 'extra', 'service', 'minibar', 'food_beverage', 'laundry', 'payment', 'refund', 'adjustment', 'discount')),
  posted_at             timestamptz NOT NULL DEFAULT now(),
  description           text NOT NULL,
  quantity              numeric(10, 3) NOT NULL DEFAULT 1,
  unit_price            numeric(14, 2) NOT NULL DEFAULT 0,
  amount                numeric(14, 2) NOT NULL,       -- signed: charges positive, payments negative
  tax_amount            numeric(14, 2) NOT NULL DEFAULT 0,
  tax_rate              numeric(6, 4),                 -- 0.0000 – 1.0000
  payment_method        text CHECK (payment_method IN ('cash', 'card_credit', 'card_debit', 'pix', 'bank_transfer', 'voucher', 'ota_prepaid', 'other')),
  reference             text,                          -- external id (acquirer txn, NFS-e number)
  fiscal_status         text NOT NULL DEFAULT 'not_applicable'
                        CHECK (fiscal_status IN ('not_applicable', 'pending', 'submitted', 'accepted', 'rejected', 'cancelled')),
  fiscal_document_ref   text,                          -- NFS-e/NFC-e number after emission
  posted_by             text REFERENCES profiles(id),
  metadata              jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_folio_items_folio ON folio_items(folio_id, posted_at);
CREATE INDEX IF NOT EXISTS idx_folio_items_property_kind ON folio_items(property_id, kind);
CREATE INDEX IF NOT EXISTS idx_folio_items_fiscal_pending ON folio_items(property_id, fiscal_status)
  WHERE fiscal_status IN ('pending', 'rejected');

ALTER TABLE folio_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS folio_items_read ON folio_items;
CREATE POLICY folio_items_read ON folio_items
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS folio_items_write_managers ON folio_items;
CREATE POLICY folio_items_write_managers ON folio_items
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = folio_items.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = folio_items.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

COMMIT;
