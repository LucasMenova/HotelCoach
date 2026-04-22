-- Migration 027: HR foundation tables for 20+ staff operations.
--
-- D2 Phase 1 of the staff expansion roadmap. Four new tables owned by
-- the `operations` service (same as staff_members):
--
--   staff_shifts         — weekly scheduling grid
--   time_clock_entries   — check-in/check-out records
--   staff_certifications — job-related certs with expiration tracking
--   emergency_contacts   — HR-required contact fallback
--
-- RLS pattern consistent with every other tenant table: property member
-- can read, only managers/owners can write (certs + emergency contacts
-- are sensitive). Staff can read their own records regardless of role,
-- via the `is_self` branch in each policy.
--
-- Events emitted by app code consuming these (NOT by DB triggers):
--   shift.scheduled, shift.cancelled
--   time.clock_in, time.clock_out
--   cert.added, cert.expiring   (cron)
--   contact.added

-- ═══════════════════════════════════════════════════════════════════
-- Helper: is the current auth user the staff row's owner (same
-- auth_user_id)? Used across every policy below so staff can always
-- read/update their own records even without manager/owner role.
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION staff_is_self(p_staff_id text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = p_staff_id
      AND p.auth_user_id = auth.uid()
  );
$$;

-- ─── 1. staff_shifts ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS staff_shifts (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  staff_id        text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL,
  role            text,                              -- optional role override for this shift
  status          text NOT NULL DEFAULT 'scheduled'
                    CHECK (status IN ('scheduled', 'confirmed', 'completed', 'no_show', 'cancelled')),
  notes           text,
  created_by      text,                              -- profile id of the manager who scheduled
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_shifts_property_time ON staff_shifts(property_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_shifts_staff_time ON staff_shifts(staff_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_shifts_upcoming ON staff_shifts(property_id, starts_at)
  WHERE status IN ('scheduled', 'confirmed');

ALTER TABLE staff_shifts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shifts_read ON staff_shifts;
CREATE POLICY shifts_read ON staff_shifts
  FOR SELECT USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

DROP POLICY IF EXISTS shifts_write_managers ON staff_shifts;
CREATE POLICY shifts_write_managers ON staff_shifts
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = staff_shifts.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = staff_shifts.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

CREATE OR REPLACE FUNCTION shifts_touch_updated()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS shifts_updated_at ON staff_shifts;
CREATE TRIGGER shifts_updated_at
  BEFORE UPDATE ON staff_shifts
  FOR EACH ROW EXECUTE FUNCTION shifts_touch_updated();

-- ─── 2. time_clock_entries ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS time_clock_entries (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  staff_id        text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('clock_in', 'clock_out')),
  at              timestamptz NOT NULL DEFAULT now(),
  note            text,
  shift_id        text REFERENCES staff_shifts(id) ON DELETE SET NULL, -- soft link; NULL if ad-hoc
  geo_lat         numeric(9, 6),                     -- optional: captured from device
  geo_lng         numeric(9, 6),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clock_staff_time ON time_clock_entries(staff_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_clock_property_time ON time_clock_entries(property_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_clock_shift ON time_clock_entries(shift_id) WHERE shift_id IS NOT NULL;

ALTER TABLE time_clock_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clock_read ON time_clock_entries;
CREATE POLICY clock_read ON time_clock_entries
  FOR SELECT USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- Staff can insert their own clock-ins. Managers/owners can also
-- insert on behalf (covering forgot-to-clock-out correction flow).
DROP POLICY IF EXISTS clock_write_self ON time_clock_entries;
CREATE POLICY clock_write_self ON time_clock_entries
  FOR INSERT WITH CHECK (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = time_clock_entries.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

-- Updates only by managers/owners (corrections).
DROP POLICY IF EXISTS clock_update_managers ON time_clock_entries;
CREATE POLICY clock_update_managers ON time_clock_entries
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = time_clock_entries.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

-- ─── 3. staff_certifications ────────────────────────────────────────

CREATE TABLE IF NOT EXISTS staff_certifications (
  id              text PRIMARY KEY,
  staff_id        text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name            text NOT NULL,
  issuer          text,
  issued_at       date,
  expires_at      date,                              -- NULL for lifetime certs
  document_url    text,                              -- Supabase Storage signed URL
  category        text,                              -- "first_aid", "pool_safety", "driving", "food_safety"...
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_certs_staff ON staff_certifications(staff_id);
CREATE INDEX IF NOT EXISTS idx_certs_expiring ON staff_certifications(expires_at)
  WHERE expires_at IS NOT NULL;

ALTER TABLE staff_certifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS certs_read ON staff_certifications;
CREATE POLICY certs_read ON staff_certifications
  FOR SELECT USING (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      JOIN profiles target ON target.id = staff_certifications.staff_id
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = target.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP POLICY IF EXISTS certs_write_managers ON staff_certifications;
CREATE POLICY certs_write_managers ON staff_certifications
  FOR ALL USING (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      JOIN profiles target ON target.id = staff_certifications.staff_id
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = target.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      JOIN profiles target ON target.id = staff_certifications.staff_id
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = target.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS certs_updated_at ON staff_certifications;
CREATE TRIGGER certs_updated_at
  BEFORE UPDATE ON staff_certifications
  FOR EACH ROW EXECUTE FUNCTION shifts_touch_updated();

-- ─── 4. emergency_contacts ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS emergency_contacts (
  id              text PRIMARY KEY,
  staff_id        text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name            text NOT NULL,
  relationship    text,                              -- "mãe", "cônjuge", "irmão"
  phone           text,
  email           text,
  is_primary      boolean NOT NULL DEFAULT false,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contacts_staff ON emergency_contacts(staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_primary_per_staff
  ON emergency_contacts(staff_id)
  WHERE is_primary = true;

ALTER TABLE emergency_contacts ENABLE ROW LEVEL SECURITY;

-- Same read gate as certs — sensitive personal data.
DROP POLICY IF EXISTS contacts_read ON emergency_contacts;
CREATE POLICY contacts_read ON emergency_contacts
  FOR SELECT USING (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      JOIN profiles target ON target.id = emergency_contacts.staff_id
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = target.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP POLICY IF EXISTS contacts_write ON emergency_contacts;
CREATE POLICY contacts_write ON emergency_contacts
  FOR ALL USING (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      JOIN profiles target ON target.id = emergency_contacts.staff_id
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = target.property_id
        AND pm.role IN ('owner', 'manager')
    )
  ) WITH CHECK (
    staff_is_self(staff_id)
    OR EXISTS (
      SELECT 1 FROM property_memberships pm
      JOIN profiles target ON target.id = emergency_contacts.staff_id
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = target.property_id
        AND pm.role IN ('owner', 'manager')
    )
  );

DROP TRIGGER IF EXISTS contacts_updated_at ON emergency_contacts;
CREATE TRIGGER contacts_updated_at
  BEFORE UPDATE ON emergency_contacts
  FOR EACH ROW EXECUTE FUNCTION shifts_touch_updated();
