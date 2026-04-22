-- Migration 022: Emit user.created when a new auth user signs up.
--
-- Rationale: `user.created` was declared in the event taxonomy
-- (supabase/functions/_shared/events.ts) but never actually emitted
-- anywhere. Signup happens client-side via supabase.auth.signUp(),
-- which fires the existing on_auth_user_created trigger → the
-- handle_new_auth_user() function auto-creates the profile row.
--
-- This migration extends that function to also insert a row into
-- event_log. Doing it in the trigger (vs a new edge-function endpoint)
-- gives atomic guarantees — if the profile is created, the event IS
-- logged. No code path can bypass it.
--
-- We also handle the case where event_log INSERT fails: the outer
-- trigger continues (RAISE WARNING, don't RAISE EXCEPTION) so a
-- broken audit log never blocks a real signup.

CREATE OR REPLACE FUNCTION handle_new_auth_user()
RETURNS TRIGGER AS $$
DECLARE
  new_profile_id TEXT;
  new_name       TEXT;
  new_role       TEXT;
BEGIN
  new_profile_id := 'prof_' || gen_random_uuid()::text;
  new_name       := COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1));
  new_role       := COALESCE(NEW.raw_user_meta_data->>'role', 'guest');

  INSERT INTO profiles (id, auth_user_id, email, name, role, phone, active)
  VALUES (
    new_profile_id,
    NEW.id,
    NEW.email,
    new_name,
    new_role,
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    true
  );

  -- Emit user.created. Wrapped in BEGIN/EXCEPTION so a failure in the
  -- audit log (e.g. event_log migration rolled back) never takes down
  -- signup. Matches the fire-and-forget semantics of emitEvent() in Deno.
  BEGIN
    INSERT INTO event_log (
      event_type, source_service, property_id,
      actor_id, actor_role, entity_type, entity_id, payload
    ) VALUES (
      'user.created', 'identity', NULL,
      new_profile_id, 'system', 'profile', new_profile_id,
      jsonb_build_object(
        'authUserId', NEW.id::text,
        'email', NEW.email,
        'name', new_name,
        'role', new_role,
        'source', 'auth.users_trigger'
      )
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[handle_new_auth_user] event_log insert failed: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger definition unchanged from migration 005 / 011 — just re-assert
-- idempotently so this migration can be applied standalone without
-- requiring the earlier ones to run in the same session.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();
