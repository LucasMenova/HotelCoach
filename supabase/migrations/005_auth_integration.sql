-- Migration 005: Supabase Auth integration
-- Links profiles to auth.users, adds property_memberships, auto-creates profile on signup.

-- ─── 1. Link profiles to auth.users ───────────────────────────────────────

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_profiles_auth_user_id ON profiles(auth_user_id);

-- ─── 2. Property memberships (M:N between auth users and properties) ──────

CREATE TABLE IF NOT EXISTS property_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'staff', 'guest')),
  granted_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(auth_user_id, property_id)
);

CREATE INDEX IF NOT EXISTS idx_memberships_user ON property_memberships(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_property ON property_memberships(property_id);

ALTER TABLE property_memberships ENABLE ROW LEVEL SECURITY;

-- Users can see their own memberships
CREATE POLICY "users_see_own_memberships" ON property_memberships
  FOR SELECT USING (auth_user_id = auth.uid());

-- Only owners of a property can grant/revoke memberships for it
CREATE POLICY "owners_manage_memberships" ON property_memberships
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.property_id = property_memberships.property_id
        AND pm.auth_user_id = auth.uid()
        AND pm.role = 'owner'
    )
  );

-- ─── 3. Auto-create profile on new auth user signup ──────────────────────

CREATE OR REPLACE FUNCTION handle_new_auth_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO profiles (id, auth_user_id, email, name, role, phone, active)
  VALUES (
    'prof_' || gen_random_uuid()::text,
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'role', 'guest'),
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    true
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();

-- ─── 4. Helper function: get property IDs current user belongs to ─────────

CREATE OR REPLACE FUNCTION user_property_ids()
RETURNS TABLE(property_id TEXT) AS $$
  SELECT pm.property_id FROM property_memberships pm
  WHERE pm.auth_user_id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- ─── 5. Helper: get current user's role for a property ───────────────────

CREATE OR REPLACE FUNCTION user_role_for(p_property_id TEXT)
RETURNS TEXT AS $$
  SELECT role FROM property_memberships
  WHERE auth_user_id = auth.uid() AND property_id = p_property_id
  LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER;
