-- Migration 007: Real RLS policies replacing "Allow all" placeholders.
-- All tenant tables become property-scoped via user_property_ids() helper from 005.
--
-- ⚠️  Apply ONLY after frontend uses real Supabase Auth (AuthContext migrated).
--     Otherwise the app will break because anonymous requests cannot pass RLS.

-- ─── Helper: drop all policies on a table ────────────────────────────────
CREATE OR REPLACE FUNCTION drop_all_policies(tbl TEXT) RETURNS void AS $$
DECLARE p RECORD;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE tablename = tbl AND schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, tbl);
  END LOOP;
END;
$$ LANGUAGE plpgsql;

-- ─── Tenant tables (have property_id) ────────────────────────────────────
-- Rule: any property member can do anything on rows of their property.
-- Role-based tightening (e.g. only owner approves) handled in service layer for now.

DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'profiles', 'staff_members', 'suppliers',
    'expenses', 'purchase_approvals', 'capex_projects',
    'monthly_budgets', 'annual_budgets', 'monthly_trend',
    'maintenance_tickets', 'preventive_maintenance', 'inventory_items',
    'deliveries', 'schedule_events', 'guests', 'semaphore_areas',
    'resident_preferences', 'documents', 'protocols', 'daily_menus',
    'shopping_items', 'checklist_templates', 'checklist_executions',
    'occupancy_log'
  ])
  LOOP
    PERFORM drop_all_policies(t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($f$
      CREATE POLICY "property_members_select" ON public.%I FOR SELECT
        USING (property_id IN (SELECT property_id FROM user_property_ids()))
    $f$, t);
    EXECUTE format($f$
      CREATE POLICY "property_members_insert" ON public.%I FOR INSERT
        WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()))
    $f$, t);
    EXECUTE format($f$
      CREATE POLICY "property_members_update" ON public.%I FOR UPDATE
        USING (property_id IN (SELECT property_id FROM user_property_ids()))
    $f$, t);
    EXECUTE format($f$
      CREATE POLICY "property_members_delete" ON public.%I FOR DELETE
        USING (property_id IN (SELECT property_id FROM user_property_ids()))
    $f$, t);
  END LOOP;
END $$;

-- ─── Child tables (no property_id, inherit via parent FK) ────────────────

-- budget_categories → monthly_budgets
SELECT drop_all_policies('budget_categories');
ALTER TABLE budget_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "budget_categories_inherit" ON budget_categories FOR ALL
  USING (budget_id IN (
    SELECT id FROM monthly_budgets
    WHERE property_id IN (SELECT property_id FROM user_property_ids())
  ));

-- checklist_items → checklist_templates
SELECT drop_all_policies('checklist_items');
ALTER TABLE checklist_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "checklist_items_inherit" ON checklist_items FOR ALL
  USING (template_id IN (
    SELECT id FROM checklist_templates
    WHERE property_id IN (SELECT property_id FROM user_property_ids())
  ));

-- checklist_item_executions → checklist_executions
SELECT drop_all_policies('checklist_item_executions');
ALTER TABLE checklist_item_executions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "checklist_item_exec_inherit" ON checklist_item_executions FOR ALL
  USING (execution_id IN (
    SELECT id FROM checklist_executions
    WHERE property_id IN (SELECT property_id FROM user_property_ids())
  ));

-- annual_budget_cells → annual_budgets
SELECT drop_all_policies('annual_budget_cells');
ALTER TABLE annual_budget_cells ENABLE ROW LEVEL SECURITY;
CREATE POLICY "annual_budget_cells_inherit" ON annual_budget_cells FOR ALL
  USING (annual_budget_id IN (
    SELECT id FROM annual_budgets
    WHERE property_id IN (SELECT property_id FROM user_property_ids())
  ));

-- capex_provisions → annual_budgets
SELECT drop_all_policies('capex_provisions');
ALTER TABLE capex_provisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "capex_provisions_inherit" ON capex_provisions FOR ALL
  USING (annual_budget_id IN (
    SELECT id FROM annual_budgets
    WHERE property_id IN (SELECT property_id FROM user_property_ids())
  ));

-- ─── Properties: users see only their own ────────────────────────────────

SELECT drop_all_policies('properties');
ALTER TABLE properties ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_see_properties" ON properties FOR SELECT
  USING (id IN (SELECT property_id FROM user_property_ids()));

CREATE POLICY "owners_update_properties" ON properties FOR UPDATE
  USING (id IN (
    SELECT property_id FROM property_memberships
    WHERE auth_user_id = auth.uid() AND role = 'owner'
  ));

-- Anyone authenticated can create a property (becomes owner via app logic)
CREATE POLICY "authenticated_create_property" ON properties FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL);

-- Clean up helper
DROP FUNCTION drop_all_policies(TEXT);
