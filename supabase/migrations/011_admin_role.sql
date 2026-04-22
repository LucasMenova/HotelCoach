-- Migration 011: Admin dashboard access flag + config.
--
-- Introduces global admin access for the standalone admin dashboard at
-- admin.casa-coach.com. Admins bypass property scoping in that app.
--
-- Design notes:
--   - `profiles.role` stays property-scoped (owner/manager/staff/guest).
--     A single user can be BOTH an owner (in the main app) AND an admin
--     (in the admin dashboard). We express that as a separate boolean
--     flag, not a role value, so middleware in the main app keeps reading
--     `role` the same way it always has.
--   - `app_config.admin_emails` is the seed list. The signup trigger and
--     manual promotions both consult it.
--   - `auth.users.raw_app_meta_data.admin_access` mirrors the flag so the
--     admin app's middleware can read it without hitting `profiles`.
--
-- Dependencies: 005 (profiles.auth_user_id, handle_new_auth_user trigger),
-- 006 (event_log for audit trail).
--
-- Rollback:
--   DROP TABLE app_config CASCADE;
--   DROP TABLE impersonation_sessions CASCADE;
--   ALTER TABLE profiles DROP COLUMN is_admin;
--   -- (re-apply 005's handle_new_auth_user to revert the trigger)

-- ─── 1. profiles.is_admin flag (created FIRST so policies can reference it)

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_profiles_is_admin ON profiles(is_admin) WHERE is_admin = true;

-- ─── 2. app_config: generic jsonb key/value store ──────────────────────

CREATE TABLE IF NOT EXISTS app_config (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE app_config ENABLE ROW LEVEL SECURITY;

-- Only admins/owners can read config. Writes happen via service_role
-- (admin API routes) — RLS blocks the anon/authenticated roles entirely.
DROP POLICY IF EXISTS app_config_read ON app_config;
CREATE POLICY app_config_read ON app_config
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.auth_user_id = auth.uid()
        AND (p.is_admin = true OR p.role = 'owner')
    )
  );

-- Seed admin email allow-list.
-- Starts empty: add your bootstrap admin email manually after running this
-- migration. Example (run once in the SQL editor, replacing the email):
--   UPDATE app_config
--     SET value = '["your-admin@example.com"]'::jsonb,
--         updated_at = now()
--     WHERE key = 'admin_emails';
-- The handle_new_auth_user trigger reads from this table, so the first user
-- that signs up with a listed email automatically gets is_admin=true.
INSERT INTO app_config (key, value) VALUES
  ('admin_emails', '[]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ─── 3. Promote existing profiles whose email is in the allow-list ────

UPDATE profiles p
SET is_admin = true,
    updated_at = now()
FROM app_config c
WHERE c.key = 'admin_emails'
  AND p.email = ANY (SELECT jsonb_array_elements_text(c.value))
  AND p.is_admin = false;

-- Mirror into auth.users app_metadata so the admin middleware sees it
-- without a database round-trip
UPDATE auth.users u
SET raw_app_meta_data = jsonb_set(
  COALESCE(raw_app_meta_data, '{}'::jsonb),
  '{admin_access}',
  'true'::jsonb,
  true
)
FROM app_config c
WHERE c.key = 'admin_emails'
  AND u.email = ANY (SELECT jsonb_array_elements_text(c.value));

-- ─── 4. Update signup trigger to honor admin_emails ───────────────────
--
-- Critical: we MUST set search_path inside the function. The trigger on
-- auth.users fires as `supabase_auth_admin`, whose default search_path
-- does NOT include `public` — so an unqualified `INSERT INTO profiles`
-- fails with "relation profiles does not exist". Forcing search_path
-- here makes the function portable regardless of who calls it.
--
-- Also: we deliberately do NOT `UPDATE auth.users` from inside this
-- trigger. Writing back to the same table the trigger fires on can
-- cause dashboard failures. app_metadata stamping happens out-of-band
-- via a follow-up SQL after signup, or via the admin invite flow.

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  admin_list jsonb;
  email_is_admin boolean := false;
BEGIN
  -- Safe read: if app_config doesn't exist or RLS blocks us, treat as non-admin
  BEGIN
    SELECT value INTO admin_list FROM public.app_config WHERE key = 'admin_emails' LIMIT 1;
    IF admin_list IS NOT NULL THEN
      email_is_admin := NEW.email = ANY (SELECT jsonb_array_elements_text(admin_list));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    email_is_admin := false;
  END;

  INSERT INTO public.profiles (id, auth_user_id, email, name, role, phone, active, is_admin)
  VALUES (
    'prof_' || extensions.gen_random_uuid()::text,
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'role', 'guest'),
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    true,
    email_is_admin
  );

  RETURN NEW;
END;
$$;

-- Trigger already defined in migration 005; recreate idempotently
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();

-- ─── 5. Impersonation sessions (Phase 3, but table created now) ───────

CREATE TABLE IF NOT EXISTS impersonation_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  ip              inet,
  user_agent      text,
  correlation_id  uuid
);

CREATE INDEX IF NOT EXISTS idx_impersonation_admin ON impersonation_sessions(admin_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_impersonation_target ON impersonation_sessions(target_user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_impersonation_active ON impersonation_sessions(expires_at) WHERE revoked_at IS NULL;

ALTER TABLE impersonation_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS impersonation_admins_only ON impersonation_sessions;
CREATE POLICY impersonation_admins_only ON impersonation_sessions
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.auth_user_id = auth.uid() AND p.is_admin = true
    )
  );

-- ─── 6. Audit: log the initial admin promotion(s) from step 3 ─────────

INSERT INTO event_log (event_type, source_service, actor_role, payload)
SELECT
  'admin.promoted',
  'platform',
  'system',
  jsonb_build_object(
    'email', p.email,
    'profile_id', p.id,
    'method', 'migration_011_seed'
  )
FROM profiles p
WHERE p.is_admin = true
  AND p.email IN (
    SELECT jsonb_array_elements_text(value) FROM app_config WHERE key = 'admin_emails'
  )
  -- Avoid re-logging if migration is re-run
  AND NOT EXISTS (
    SELECT 1 FROM event_log e
    WHERE e.event_type = 'admin.promoted'
      AND e.payload->>'profile_id' = p.id
      AND e.payload->>'method' = 'migration_011_seed'
  );
