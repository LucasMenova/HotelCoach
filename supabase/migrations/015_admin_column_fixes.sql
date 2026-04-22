-- Migration 015: Fix column-name mismatches in migration 013 + 014.
--
-- Migrations 013 (entity metadata) and 014 (user/property RPCs) were
-- written against the names I expected the schema to use; the real
-- schema differs in a handful of places. This migration:
--
--   1. Rewrites affected JSON COMMENTs in display_fields so the
--      entity grid shows actual columns (no missing-column warnings).
--   2. Re-creates admin_user_detail and admin_property_summary with
--      the correct column names (assigned_to, registered_by,
--      current_quantity / minimum_threshold, start_time, user_id).
--
-- Re-applying is safe: pure REPLACE semantics.

BEGIN;

-- ─── 1. Corrigir display_fields das tabelas afetadas ───────────────

COMMENT ON TABLE public.maintenance_tickets IS
$${"domain":"operations","label":"Chamados","icon":"Wrench","description":"Abertura e acompanhamento de reparos.","display_fields":["title","status","priority","assigned_to","property_id","created_at"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.expenses IS
$${"domain":"finance","label":"Despesas","icon":"Receipt","description":"Lançamentos financeiros operacionais e CAPEX.","display_fields":["date","amount","category","description","status","registered_by","property_id"],"order_by":"date desc"}$$;

COMMENT ON TABLE public.inventory_items IS
$${"domain":"operations","label":"Inventário","icon":"Package","description":"Itens em estoque com alerta de mínimo.","display_fields":["name","category","current_quantity","minimum_threshold","status","property_id"],"order_by":"name asc"}$$;

COMMENT ON TABLE public.wellness_sessions IS
$${"domain":"wellness","label":"Sessões","icon":"Dumbbell","description":"Sessões de treino registradas (manual ou via Technogym).","display_fields":["user_id","user_name","start_time","duration_minutes","calories_burned","source","property_id"],"order_by":"start_time desc"}$$;

COMMENT ON TABLE public.purchase_approvals IS
$${"domain":"finance","label":"Aprovações","icon":"BadgeCheck","description":"Pedidos de compra aguardando aprovação do owner.","display_fields":["item","amount","category","status","requested_by","property_id","requested_at"],"order_by":"requested_at desc"}$$;

-- ─── 2. admin_user_detail com nomes corretos ───────────────────────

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
      WHERE assigned_to = v_profile.id AND status IN ('open','in_progress')
    ),
    'expenses_30d', (
      SELECT count(*) FROM expenses
      WHERE registered_by = v_profile.id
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

-- ─── 3. admin_property_summary com nomes corretos ──────────────────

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
                               AND date > now() - interval '30 days'),
      'approvals_pending', (SELECT count(*) FROM purchase_approvals
                            WHERE property_id = p_property_id AND status = 'pending'),
      'inventory_low', (SELECT count(*) FROM inventory_items
                        WHERE property_id = p_property_id
                          AND current_quantity <= minimum_threshold),
      'wellness_sessions_30d', (SELECT count(*) FROM wellness_sessions
                                WHERE property_id = p_property_id
                                  AND start_time > now() - interval '30 days'),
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

COMMIT;
