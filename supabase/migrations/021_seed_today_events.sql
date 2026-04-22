-- Migration 021: Seed now also inserts events on "today" so DAU shows
-- realistic numbers right after applying. Previous version started at
-- "1 day ago", leaving the last 24h bucket empty.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_seed_property(
  p_property_id text,
  p_days_back   int DEFAULT 30,
  p_dry_run     boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_property properties%ROWTYPE;
  v_any_profile_id text;
  v_any_auth_id uuid;
  v_events_inserted int := 0;
  v_expenses_inserted int := 0;
  v_tickets_inserted int := 0;
  v_i int;
  v_day timestamptz;
  v_categories text[] := ARRAY['limpeza','manutencao','mercado','utilidades','jardim','piscina','seguranca'];
  v_priorities text[] := ARRAY['low','medium','high'];
  v_statuses text[] := ARRAY['open','in_progress','resolved'];
BEGIN
  IF NOT public.admin_current_is_admin() THEN
    RAISE EXCEPTION 'admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_property FROM properties WHERE id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'property % not found', p_property_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_property.status = 'prod' THEN
    RAISE EXCEPTION 'cannot seed into property with status=prod'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, auth_user_id INTO v_any_profile_id, v_any_auth_id
  FROM profiles
  WHERE active = true AND auth_user_id IS NOT NULL
  LIMIT 1;

  IF v_any_profile_id IS NULL THEN
    RAISE EXCEPTION 'no active profiles with auth exist — seed requires at least 1'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'dry_run', true,
      'property_id', p_property_id,
      'would_insert', jsonb_build_object(
        'events', (p_days_back + 1) * 3,
        'expenses', p_days_back + 1,
        'tickets', (p_days_back / 3) + 1
      )
    );
  END IF;

  -- Events: 3 per day from today (v_i = 0) back to p_days_back
  FOR v_i IN 0..p_days_back LOOP
    -- Offset events within the day by a random portion so DAU/hourly
    -- buckets don't all land at midnight
    v_day := now() - (v_i || ' days')::interval
             - (floor(random() * 18) || ' hours')::interval;

    INSERT INTO event_log (
      event_type, source_service, property_id, actor_id, actor_role,
      entity_type, entity_id, payload, created_at
    ) VALUES (
      'expense.registered', 'finance-intel', p_property_id,
      v_any_auth_id::text, 'staff',
      'expense', 'exp_seed_' || p_property_id || '_' || v_i,
      jsonb_build_object(
        'amount', round((random() * 2000 + 100)::numeric, 2),
        'category', v_categories[1 + floor(random() * array_length(v_categories, 1))::int]
      ),
      v_day
    );
    v_events_inserted := v_events_inserted + 1;

    INSERT INTO event_log (
      event_type, source_service, property_id, actor_id, actor_role,
      entity_type, entity_id, payload, created_at
    ) VALUES (
      'ticket.opened', 'operations', p_property_id,
      v_any_auth_id::text, 'staff',
      'ticket', 'tkt_seed_' || p_property_id || '_' || v_i,
      jsonb_build_object(
        'priority', v_priorities[1 + floor(random() * array_length(v_priorities, 1))::int]
      ),
      v_day
    );
    v_events_inserted := v_events_inserted + 1;

    IF random() > 0.5 THEN
      INSERT INTO event_log (
        event_type, source_service, property_id, actor_id, actor_role,
        entity_type, entity_id, payload, created_at
      ) VALUES (
        'ticket.resolved', 'operations', p_property_id,
        v_any_auth_id::text, 'staff',
        'ticket', 'tkt_seed_' || p_property_id || '_' || v_i,
        jsonb_build_object('resolved_in_hours', floor(random() * 72)),
        v_day + interval '2 hours'
      );
      v_events_inserted := v_events_inserted + 1;
    END IF;
  END LOOP;

  -- Expenses: 1 per day including today
  FOR v_i IN 0..p_days_back LOOP
    v_day := now() - (v_i || ' days')::interval;
    INSERT INTO expenses (
      id, property_id, date, amount, category, description,
      registered_by, status, created_at
    ) VALUES (
      'exp_seed_' || p_property_id || '_' || v_i,
      p_property_id,
      v_day,
      round((random() * 2000 + 100)::numeric, 2),
      v_categories[1 + floor(random() * array_length(v_categories, 1))::int],
      CASE WHEN v_i = 0 THEN 'Despesa seed de hoje'
           ELSE 'Despesa seed há ' || v_i || ' dia(s)' END,
      v_any_profile_id,
      'registered',
      v_day
    ) ON CONFLICT (id) DO NOTHING;
    v_expenses_inserted := v_expenses_inserted + 1;
  END LOOP;

  -- Tickets: 1 every 3 days including today
  FOR v_i IN 0..(p_days_back / 3) LOOP
    v_day := now() - ((v_i * 3) || ' days')::interval;
    INSERT INTO maintenance_tickets (
      id, property_id, title, description, priority, status,
      reported_by, created_at
    ) VALUES (
      'tkt_seed_' || p_property_id || '_' || v_i,
      p_property_id,
      'Ticket seed ' || v_i,
      'Ticket gerado automaticamente pelo seed',
      v_priorities[1 + floor(random() * array_length(v_priorities, 1))::int],
      v_statuses[1 + floor(random() * array_length(v_statuses, 1))::int],
      v_any_profile_id,
      v_day
    ) ON CONFLICT (id) DO NOTHING;
    v_tickets_inserted := v_tickets_inserted + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'dry_run', false,
    'property_id', p_property_id,
    'inserted', jsonb_build_object(
      'events', v_events_inserted,
      'expenses', v_expenses_inserted,
      'tickets', v_tickets_inserted
    )
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_seed_property(text, int, boolean)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_seed_property(text, int, boolean)
  TO authenticated;

COMMIT;
