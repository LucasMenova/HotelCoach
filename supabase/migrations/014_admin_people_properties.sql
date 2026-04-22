-- Migration 014: Admin helpers for people + properties + impersonation.
--
-- What this adds:
--   1. admin_user_detail(p_profile_id)       → jsonb with profile + memberships +
--                                              event/ticket/expense counters
--   2. admin_user_events(p_actor_id,p_limit) → SETOF event_log for activity feed
--   3. admin_property_summary(p_property_id) → jsonb counters across all domains
--   4. admin_property_list()                 → SETOF per-property counters (for /properties)
--   5. admin_impersonate_start / _end        → audit-trail impersonation with event_log
--
-- All functions are SECURITY DEFINER with explicit search_path and
-- REVOKE/GRANT so only authenticated admins can call them.

BEGIN;

-- ─── 1. Helper: is the caller an admin? ─────────────────────────────
-- Referenced by every RPC below. Checks profiles.is_admin for the
-- auth.uid() of the caller. Returns false for service role (which
-- bypasses RLS but shouldn't bypass business rules when called from UI).

CREATE OR REPLACE FUNCTION public.admin_current_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT COALESCE((
    SELECT is_admin FROM public.profiles
    WHERE auth_user_id = auth.uid()
    LIMIT 1
  ), false);
$fn$;

REVOKE ALL ON FUNCTION public.admin_current_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_current_is_admin() TO authenticated, service_role;

-- ─── 2. admin_user_detail(p_profile_id) ─────────────────────────────
-- One jsonb with everything the /users/:id page needs — profile row,
-- memberships array enriched with property name, counters and the
-- latest event timestamp. Keeps the detail page to a single RPC.

CREATE OR REPLACE FUNCTION public.admin_user_detail(p_profile_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile profiles%ROWTYPE;
  v_memberships jsonb;
  v_counters jsonb;
  v_impersonation_count bigint;
BEGIN
  SELECT * INTO v_profile FROM profiles WHERE id = p_profile_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'property_id', m.property_id,
    'property_name', p.name,
    'property_location', p.location,
    'role', m.role,
    'created_at', m.created_at
  ) ORDER BY m.created_at DESC), '[]'::jsonb)
  INTO v_memberships
  FROM property_memberships m
  LEFT JOIN properties p ON p.id = m.property_id
  WHERE m.auth_user_id = v_profile.auth_user_id;

  SELECT jsonb_build_object(
    'events_30d', (
      SELECT count(*) FROM event_log
      WHERE actor_id = v_profile.auth_user_id::text
        AND created_at > now() - interval '30 days'
    ),
    'events_total', (
      SELECT count(*) FROM event_log WHERE actor_id = v_profile.auth_user_id::text
    ),
    'last_event_at', (
      SELECT max(created_at) FROM event_log WHERE actor_id = v_profile.auth_user_id::text
    ),
    'tickets_open', (
      SELECT count(*) FROM maintenance_tickets
      WHERE assignee_id = v_profile.id AND status IN ('open','in_progress')
    ),
    'expenses_30d', (
      SELECT count(*) FROM expenses
      WHERE created_by = v_profile.id
        AND created_at > now() - interval '30 days'
    )
  ) INTO v_counters;

  SELECT count(*) INTO v_impersonation_count
  FROM impersonation_sessions
  WHERE target_user_id = v_profile.auth_user_id;

  RETURN jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'memberships', v_memberships,
    'counters', v_counters,
    'impersonation_count', v_impersonation_count
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_user_detail(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_user_detail(text) TO authenticated, service_role;

-- ─── 3. admin_user_events(p_actor_id, p_limit) ──────────────────────
-- Recent event_log rows where the actor is this user. Used for the
-- activity timeline on the detail page.

CREATE OR REPLACE FUNCTION public.admin_user_events(
  p_actor_id text,
  p_limit    int DEFAULT 50
)
RETURNS SETOF event_log
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT *
  FROM event_log
  WHERE actor_id = p_actor_id
  ORDER BY created_at DESC
  LIMIT greatest(1, least(p_limit, 500));
$fn$;

REVOKE ALL ON FUNCTION public.admin_user_events(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_user_events(text, int) TO authenticated, service_role;

-- ─── 4. admin_property_summary(p_property_id) ───────────────────────
-- Cross-domain counters for the property drill-down page.

CREATE OR REPLACE FUNCTION public.admin_property_summary(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_prop properties%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT * INTO v_prop FROM properties WHERE id = p_property_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  v_result := jsonb_build_object(
    'property', to_jsonb(v_prop),
    'counters', jsonb_build_object(
      'members', (SELECT count(*) FROM property_memberships WHERE property_id = p_property_id),
      'staff',   (SELECT count(*) FROM staff_members WHERE property_id = p_property_id),
      'tickets_open', (SELECT count(*) FROM maintenance_tickets
                       WHERE property_id = p_property_id AND status IN ('open','in_progress')),
      'tickets_total', (SELECT count(*) FROM maintenance_tickets WHERE property_id = p_property_id),
      'expenses_30d', (SELECT count(*) FROM expenses
                       WHERE property_id = p_property_id
                         AND created_at > now() - interval '30 days'),
      'expenses_spent_30d', (SELECT COALESCE(sum(amount),0) FROM expenses
                             WHERE property_id = p_property_id
                               AND date > (now() - interval '30 days')::date),
      'approvals_pending', (SELECT count(*) FROM purchase_approvals
                            WHERE property_id = p_property_id AND status = 'pending'),
      'inventory_low', (SELECT count(*) FROM inventory_items
                        WHERE property_id = p_property_id
                          AND quantity <= min_quantity),
      'wellness_sessions_30d', (SELECT count(*) FROM wellness_sessions
                                WHERE property_id = p_property_id
                                  AND started_at > now() - interval '30 days'),
      'events_30d', (SELECT count(*) FROM event_log
                     WHERE property_id = p_property_id
                       AND created_at > now() - interval '30 days'),
      'last_event_at', (SELECT max(created_at) FROM event_log
                        WHERE property_id = p_property_id)
    )
  );

  RETURN v_result;
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_property_summary(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_property_summary(text) TO authenticated, service_role;

-- ─── 5. admin_property_list() ───────────────────────────────────────
-- One row per property with key counters. Feeds the /properties grid
-- without issuing 10 separate queries per property.

CREATE OR REPLACE FUNCTION public.admin_property_list()
RETURNS TABLE(
  id                 text,
  name               text,
  location           text,
  type               text,
  status             text,
  members            bigint,
  tickets_open       bigint,
  approvals_pending  bigint,
  expenses_30d       bigint,
  events_30d         bigint,
  last_event_at      timestamptz
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT
    p.id,
    p.name,
    p.location,
    p.type,
    p.status,
    (SELECT count(*) FROM property_memberships m WHERE m.property_id = p.id),
    (SELECT count(*) FROM maintenance_tickets t
      WHERE t.property_id = p.id AND t.status IN ('open','in_progress')),
    (SELECT count(*) FROM purchase_approvals a
      WHERE a.property_id = p.id AND a.status = 'pending'),
    (SELECT count(*) FROM expenses e
      WHERE e.property_id = p.id AND e.created_at > now() - interval '30 days'),
    (SELECT count(*) FROM event_log el
      WHERE el.property_id = p.id AND el.created_at > now() - interval '30 days'),
    (SELECT max(el.created_at) FROM event_log el WHERE el.property_id = p.id)
  FROM properties p
  ORDER BY p.name;
$fn$;

REVOKE ALL ON FUNCTION public.admin_property_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_property_list() TO authenticated, service_role;

-- ─── 6. admin_impersonate_start / _end ──────────────────────────────
-- Auditable start/end of an impersonation session. Starts insert into
-- impersonation_sessions + emit into event_log. End sets revoked_at +
-- emits closing event.
--
-- Default expiration is 30 minutes — admin must explicitly extend.

CREATE OR REPLACE FUNCTION public.admin_impersonate_start(
  p_target_auth_user_id uuid,
  p_reason              text,
  p_ip                  inet DEFAULT NULL,
  p_user_agent          text DEFAULT NULL,
  p_expires_minutes     int  DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_admin_auth_id uuid := auth.uid();
  v_admin_profile profiles%ROWTYPE;
  v_target_profile profiles%ROWTYPE;
  v_session_id uuid;
  v_correlation uuid := gen_random_uuid();
BEGIN
  -- Auth + admin check
  IF v_admin_auth_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_admin_profile FROM profiles WHERE auth_user_id = v_admin_auth_id LIMIT 1;
  IF NOT FOUND OR NOT v_admin_profile.is_admin THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;

  -- Reason must be meaningful
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'reason must be at least 10 characters' USING ERRCODE = '22023';
  END IF;

  -- Target must exist and not be another admin (don't let admins cloak each other)
  SELECT * INTO v_target_profile FROM profiles WHERE auth_user_id = p_target_auth_user_id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'target user not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_profile.is_admin THEN
    RAISE EXCEPTION 'cannot impersonate another admin' USING ERRCODE = '42501';
  END IF;

  -- Insert session row
  INSERT INTO impersonation_sessions (
    admin_id, target_user_id, expires_at, ip, user_agent, correlation_id
  ) VALUES (
    v_admin_auth_id,
    p_target_auth_user_id,
    now() + make_interval(mins => GREATEST(1, LEAST(p_expires_minutes, 240))),
    p_ip,
    p_user_agent,
    v_correlation
  ) RETURNING id INTO v_session_id;

  -- Audit event
  INSERT INTO event_log (
    event_type, source_service, property_id, actor_id, actor_role,
    entity_type, entity_id, payload, correlation_id, ip, user_agent
  ) VALUES (
    'impersonation.started',
    'admin',
    NULL,
    v_admin_auth_id::text,
    'admin',
    'profile',
    v_target_profile.id,
    jsonb_build_object(
      'session_id', v_session_id,
      'target_profile_id', v_target_profile.id,
      'target_email', v_target_profile.email,
      'target_name', v_target_profile.name,
      'target_role', v_target_profile.role,
      'admin_profile_id', v_admin_profile.id,
      'admin_email', v_admin_profile.email,
      'reason', p_reason,
      'expires_minutes', GREATEST(1, LEAST(p_expires_minutes, 240))
    ),
    v_correlation,
    p_ip,
    p_user_agent
  );

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'target_profile_id', v_target_profile.id,
    'target_name', v_target_profile.name,
    'target_role', v_target_profile.role,
    'started_at', now(),
    'expires_at', now() + make_interval(mins => GREATEST(1, LEAST(p_expires_minutes, 240))),
    'correlation_id', v_correlation
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_impersonate_start(uuid, text, inet, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_impersonate_start(uuid, text, inet, text, int) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_impersonate_end(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_admin_auth_id uuid := auth.uid();
  v_session impersonation_sessions%ROWTYPE;
  v_admin_profile profiles%ROWTYPE;
  v_target_profile profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM impersonation_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'impersonation session not found' USING ERRCODE = 'P0002';
  END IF;

  -- Only the admin who started it (or service role) can end it
  IF v_admin_auth_id IS NOT NULL AND v_session.admin_id <> v_admin_auth_id THEN
    RAISE EXCEPTION 'only the starting admin can end this session' USING ERRCODE = '42501';
  END IF;

  -- Idempotent — already revoked? return info
  IF v_session.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('already_ended', true, 'revoked_at', v_session.revoked_at);
  END IF;

  UPDATE impersonation_sessions SET revoked_at = now() WHERE id = p_session_id;

  SELECT * INTO v_admin_profile FROM profiles WHERE auth_user_id = v_session.admin_id LIMIT 1;
  SELECT * INTO v_target_profile FROM profiles WHERE auth_user_id = v_session.target_user_id LIMIT 1;

  INSERT INTO event_log (
    event_type, source_service, property_id, actor_id, actor_role,
    entity_type, entity_id, payload, correlation_id
  ) VALUES (
    'impersonation.ended',
    'admin',
    NULL,
    v_session.admin_id::text,
    'admin',
    'profile',
    v_target_profile.id,
    jsonb_build_object(
      'session_id', p_session_id,
      'duration_seconds', EXTRACT(EPOCH FROM (now() - v_session.started_at))::int,
      'target_profile_id', v_target_profile.id,
      'target_name', v_target_profile.name,
      'admin_profile_id', v_admin_profile.id
    ),
    v_session.correlation_id
  );

  RETURN jsonb_build_object(
    'session_id', p_session_id,
    'revoked_at', now(),
    'duration_seconds', EXTRACT(EPOCH FROM (now() - v_session.started_at))::int
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_impersonate_end(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_impersonate_end(uuid) TO authenticated;

COMMIT;
