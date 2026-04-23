-- Migration 029: fix infinite recursion in property_memberships RLS
-- Migration 005 created a policy "owners_manage_memberships" that does
--   SELECT FROM property_memberships
-- inside its own USING clause. When Postgres evaluates any query on
-- property_memberships it recurses into the same policy, producing:
--   42P17 "infinite recursion detected in policy for relation property_memberships"
-- Fix: drop the recursive policy. Admin/owner mutations go through the
-- service_role (edge functions or seed scripts), which bypass RLS.
-- The non-recursive policy "users_see_own_memberships" remains and lets
-- authenticated users SELECT their own rows.

BEGIN;

DROP POLICY IF EXISTS "owners_manage_memberships" ON property_memberships;

-- Explicit non-recursive SELECT policy (already exists from 005 but re-asserted
-- here so the fix is visible in a single migration).
DROP POLICY IF EXISTS "users_see_own_memberships" ON property_memberships;
CREATE POLICY "users_see_own_memberships" ON property_memberships
  FOR SELECT USING (auth_user_id = auth.uid());

COMMIT;
