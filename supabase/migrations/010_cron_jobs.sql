-- Migration 010: Scheduled jobs (pg_cron + pg_net).
-- Dispatches per-property work to the platform edge function.
--
-- Dependencies:
--   - pg_cron   (scheduler)
--   - pg_net    (http client)
--   - vault     (secret storage)
--
-- Secrets expected in Supabase Vault (Settings → Vault):
--   INTERNAL_EVENT_KEY      — matches the edge function env var of same name
--   PLATFORM_FUNCTION_URL   — base URL of the platform edge function,
--                             e.g. https://<your-project-ref>.supabase.co/functions/v1/platform
--                             The job name ('monthly-digest' etc) is appended.
--
-- If PLATFORM_FUNCTION_URL is missing the cron silently no-ops with a NOTICE
-- so a fresh project stays bootable; set the secret before expecting cron to fire.
--
-- Rollback:
--   SELECT cron.unschedule('casa-coach-monthly-digest');
--   SELECT cron.unschedule('casa-coach-deviation-detect');
--   SELECT cron.unschedule('casa-coach-preventive-due');

CREATE EXTENSION IF NOT EXISTS pg_cron  WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_net   WITH SCHEMA extensions;

-- ─── Helper: POST to the platform cron endpoint ────────────────────
-- `job_name` is appended to the URL (e.g. 'monthly-digest').

CREATE OR REPLACE FUNCTION call_platform_cron(job_name text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  req_id       bigint;
  internal_key text;
  platform_url text;
BEGIN
  -- Read the shared secret from the vault (falls back to current_setting
  -- so a fresh project can override via ALTER DATABASE ... SET).
  BEGIN
    SELECT decrypted_secret INTO internal_key
      FROM vault.decrypted_secrets WHERE name = 'INTERNAL_EVENT_KEY' LIMIT 1;
  EXCEPTION WHEN undefined_table THEN
    internal_key := current_setting('app.internal_event_key', true);
  END;

  IF internal_key IS NULL OR internal_key = '' THEN
    RAISE NOTICE 'INTERNAL_EVENT_KEY missing — skipping cron %', job_name;
    RETURN NULL;
  END IF;

  -- Read the platform function base URL from vault (falls back to setting).
  -- Format expected: https://<project-ref>.supabase.co/functions/v1/platform
  -- (no trailing slash). Keeps this migration portable across projects.
  BEGIN
    SELECT decrypted_secret INTO platform_url
      FROM vault.decrypted_secrets WHERE name = 'PLATFORM_FUNCTION_URL' LIMIT 1;
  EXCEPTION WHEN undefined_table THEN
    platform_url := current_setting('app.platform_function_url', true);
  END;

  IF platform_url IS NULL OR platform_url = '' THEN
    RAISE NOTICE 'PLATFORM_FUNCTION_URL missing — skipping cron %', job_name;
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url     := platform_url || '/cron/' || job_name,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-key', internal_key,
      'apikey', current_setting('supabase.anon_key', true)
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  ) INTO req_id;

  RETURN req_id;
END;
$$;

-- ─── Schedules ─────────────────────────────────────────────────────
-- All times in UTC. Brazil is UTC-3, so 03:00 UTC = 00:00 BRT.

-- Monthly digest: 03:00 UTC on the 1st of every month
SELECT cron.schedule(
  'casa-coach-monthly-digest',
  '0 3 1 * *',
  $$SELECT call_platform_cron('monthly-digest');$$
);

-- Deviation detection: 07:00 UTC every day
SELECT cron.schedule(
  'casa-coach-deviation-detect',
  '0 7 * * *',
  $$SELECT call_platform_cron('deviation-detect');$$
);

-- Preventive-due sweep: 09:00 UTC every day
SELECT cron.schedule(
  'casa-coach-preventive-due',
  '0 9 * * *',
  $$SELECT call_platform_cron('preventive-due');$$
);
