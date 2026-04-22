-- Migration 008: Wellness domain tables.
-- Adds wellness_sessions, gym_equipment, wellness_automations, and
-- wellness_automation_logs. Each table is property-scoped and joins the
-- existing property_memberships RLS model via user_property_ids().

-- ─── Types ──────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE wellness_source AS ENUM ('technogym', 'apple_health', 'garmin', 'whoop', 'manual');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE gym_equipment_status AS ENUM ('operational', 'maintenance_due', 'maintenance_scheduled', 'offline');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE wellness_automation_type AS ENUM (
    'post_workout_cleanup', 'heavy_workout_nutrition', 'equipment_cleaning',
    'guest_workout_protocol', 'idle_deep_clean'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── Wellness sessions ──────────────────────────────────────────────
-- One row per workout. Exercise breakdown lives in JSONB so we don't
-- need a child table for the initial release.

CREATE TABLE IF NOT EXISTS wellness_sessions (
  id                text PRIMARY KEY,
  property_id       text NOT NULL REFERENCES properties(id),
  user_id           text NOT NULL,
  user_name         text NOT NULL,
  start_time        timestamptz NOT NULL,
  end_time          timestamptz NOT NULL,
  duration_minutes  integer NOT NULL,
  calories_burned   integer NOT NULL DEFAULT 0,
  moves             integer NOT NULL DEFAULT 0,
  heart_rate_avg    integer,
  heart_rate_max    integer,
  equipment_used    text[] DEFAULT '{}',
  exercises         jsonb NOT NULL DEFAULT '[]',
  source            wellness_source NOT NULL DEFAULT 'manual',
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wellness_sessions_property_time
  ON wellness_sessions(property_id, start_time DESC);

CREATE INDEX IF NOT EXISTS idx_wellness_sessions_user
  ON wellness_sessions(user_id, start_time DESC);

-- ─── Gym equipment ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS gym_equipment (
  id                            text PRIMARY KEY,
  property_id                   text NOT NULL REFERENCES properties(id),
  name                          text NOT NULL,
  model                         text NOT NULL,
  area                          text NOT NULL,
  total_hours_used              numeric(10,2) NOT NULL DEFAULT 0,
  last_used                     timestamptz,
  maintenance_interval_hours    integer NOT NULL DEFAULT 200,
  next_maintenance_due          timestamptz,
  status                        gym_equipment_status NOT NULL DEFAULT 'operational',
  created_at                    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gym_equipment_property
  ON gym_equipment(property_id, status);

-- ─── Wellness automations + logs ────────────────────────────────────

CREATE TABLE IF NOT EXISTS wellness_automations (
  id               text PRIMARY KEY,
  property_id      text NOT NULL REFERENCES properties(id),
  type             wellness_automation_type NOT NULL,
  enabled          boolean NOT NULL DEFAULT true,
  delay_minutes    integer NOT NULL DEFAULT 0,
  assign_to_role   text NOT NULL,
  config           jsonb NOT NULL DEFAULT '{}',
  description      text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, type)
);

CREATE TABLE IF NOT EXISTS wellness_automation_logs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id    text NOT NULL REFERENCES wellness_automations(id) ON DELETE CASCADE,
  automation_type  wellness_automation_type NOT NULL,
  session_id       text REFERENCES wellness_sessions(id) ON DELETE SET NULL,
  property_id      text NOT NULL REFERENCES properties(id),
  assigned_to_name text NOT NULL,
  description      text NOT NULL,
  triggered_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wellness_logs_property_time
  ON wellness_automation_logs(property_id, triggered_at DESC);

-- ─── RLS ────────────────────────────────────────────────────────────

ALTER TABLE wellness_sessions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE gym_equipment             ENABLE ROW LEVEL SECURITY;
ALTER TABLE wellness_automations      ENABLE ROW LEVEL SECURITY;
ALTER TABLE wellness_automation_logs  ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_rw_wellness_sessions" ON wellness_sessions FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE POLICY "members_rw_gym_equipment" ON gym_equipment FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE POLICY "members_rw_wellness_automations" ON wellness_automations FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE POLICY "members_rw_wellness_automation_logs" ON wellness_automation_logs FOR ALL
  USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));
