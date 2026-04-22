-- Migration 023: Restore handle_new_auth_user() to the full feature set.
--
-- Migration 022 extended the trigger to also insert into event_log, but
-- did it by basing the new function on migration 005's shape — losing
-- TWO critical things migration 011 had added:
--
--   1. `SET search_path = public, extensions`
--      The trigger fires as `supabase_auth_admin`, whose default
--      search_path does NOT include `public`. Without this, the
--      unqualified `INSERT INTO profiles` fails with
--      "relation profiles does not exist" and the whole signup 500s
--      with "Database error creating new user".
--
--   2. admin_emails promotion logic
--      Migration 011 reads `app_config.admin_emails` and sets
--      `profiles.is_admin = true` when a new signup's email matches
--      the allow-list. Losing this broke the "self-promoting admin
--      via signup" flow.
--
-- This migration re-applies the migration 011 logic AND keeps the
-- event_log logging from 022. Both trigger features coexist cleanly.

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  admin_list       jsonb;
  email_is_admin   boolean := false;
  new_profile_id   text;
  new_name         text;
  new_role         text;
BEGIN
  -- Safe read of admin allow-list. RLS or missing table → treat as non-admin.
  BEGIN
    SELECT value INTO admin_list FROM public.app_config WHERE key = 'admin_emails' LIMIT 1;
    IF admin_list IS NOT NULL THEN
      email_is_admin := NEW.email = ANY (SELECT jsonb_array_elements_text(admin_list));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    email_is_admin := false;
  END;

  new_profile_id := 'prof_' || extensions.gen_random_uuid()::text;
  new_name       := COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1));
  new_role       := COALESCE(NEW.raw_user_meta_data->>'role', 'guest');

  INSERT INTO public.profiles (id, auth_user_id, email, name, role, phone, active, is_admin)
  VALUES (
    new_profile_id,
    NEW.id,
    NEW.email,
    new_name,
    new_role,
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    true,
    email_is_admin
  );

  -- Audit — user.created. Wrapped in exception so a broken event_log
  -- (missing table, etc) never blocks signup. Matches fire-and-forget
  -- semantics of emitEvent() in the Deno services.
  BEGIN
    INSERT INTO public.event_log (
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
        'isAdmin', email_is_admin,
        'source', 'auth.users_trigger'
      )
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[handle_new_auth_user] event_log insert failed: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();
