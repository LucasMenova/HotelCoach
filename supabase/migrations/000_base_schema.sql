-- ═══════════════════════════════════════════════════════════════════════
-- Domus — Base Schema (legado: criada no template Casa Coach)
-- Run BEFORE 001-004 migrations. Creates all core tables.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─── Properties ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS properties (
  id text PRIMARY KEY,
  name text NOT NULL,
  location text NOT NULL,
  type text NOT NULL DEFAULT 'primary',
  photo_url text,
  bedrooms integer DEFAULT 0,
  bathrooms integer DEFAULT 0,
  sq_meters integer DEFAULT 0,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Users / Profiles ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS profiles (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text,
  phone text,
  role text NOT NULL DEFAULT 'staff',
  staff_role text,
  avatar text,
  active boolean NOT NULL DEFAULT true,
  property_id text REFERENCES properties(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Staff Members (extends profiles) ───────────────────────────────

CREATE TABLE IF NOT EXISTS staff_members (
  id text PRIMARY KEY REFERENCES profiles(id),
  property_id text NOT NULL REFERENCES properties(id),
  on_duty boolean NOT NULL DEFAULT true,
  tasks_today integer DEFAULT 0,
  tasks_completed integer DEFAULT 0
);

-- ─── Suppliers ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS suppliers (
  id text PRIMARY KEY,
  property_id text REFERENCES properties(id),
  name text NOT NULL,
  service_type text,
  phone text,
  email text,
  rating integer DEFAULT 5,
  notes text,
  total_spent numeric(14,2) DEFAULT 0,
  last_contact timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Expenses ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS expenses (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  date timestamptz NOT NULL DEFAULT now(),
  amount numeric(14,2) NOT NULL,
  category text NOT NULL,
  subcategory text,
  supplier_id text REFERENCES suppliers(id),
  supplier_name text,
  description text NOT NULL,
  receipt_photo_url text,
  registered_by text NOT NULL,
  status text NOT NULL DEFAULT 'registered',
  approved_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_property ON expenses(property_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);

-- ─── Purchase Approvals ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS purchase_approvals (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  item text NOT NULL,
  amount numeric(14,2) NOT NULL,
  category text NOT NULL,
  supplier_id text REFERENCES suppliers(id),
  supplier_name text,
  justification text NOT NULL,
  requested_by text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending',
  approved_by text,
  approver_comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Monthly Budget ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS monthly_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id text NOT NULL REFERENCES properties(id),
  month text NOT NULL,
  total numeric(14,2) NOT NULL,
  total_spent numeric(14,2) DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, month)
);

CREATE TABLE IF NOT EXISTS budget_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id uuid NOT NULL REFERENCES monthly_budgets(id) ON DELETE CASCADE,
  category text NOT NULL,
  budgeted numeric(14,2) NOT NULL,
  spent numeric(14,2) DEFAULT 0
);

-- ─── Checklist Templates ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS checklist_templates (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  area text,
  recurrence text NOT NULL DEFAULT 'daily',
  assigned_to_role text,
  estimated_minutes integer DEFAULT 30,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_items (
  id text PRIMARY KEY,
  template_id text NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
  description text NOT NULL,
  reference_photo_url text,
  required boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  notes text,
  estimated_minutes integer
);

-- ─── Checklist Executions ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS checklist_executions (
  id text PRIMARY KEY,
  template_id text NOT NULL REFERENCES checklist_templates(id),
  property_id text NOT NULL REFERENCES properties(id),
  assigned_to text NOT NULL,
  assigned_to_name text,
  status text NOT NULL DEFAULT 'pending',
  due_date timestamptz NOT NULL,
  completed_at timestamptz,
  area text,
  completion_percentage integer DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_item_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id text NOT NULL REFERENCES checklist_executions(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  completed boolean NOT NULL DEFAULT false,
  execution_photo_url text,
  completed_at timestamptz,
  notes text
);

-- ─── Maintenance ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS maintenance_tickets (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  title text NOT NULL,
  description text,
  area text,
  priority text NOT NULL DEFAULT 'medium',
  status text NOT NULL DEFAULT 'open',
  photo_url text,
  reported_by text NOT NULL,
  reported_by_name text,
  assigned_to text,
  supplier_id text REFERENCES suppliers(id),
  supplier_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolution_photo_url text,
  resolution_notes text
);

CREATE TABLE IF NOT EXISTS preventive_maintenance (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  area text,
  frequency_days integer NOT NULL,
  last_done timestamptz,
  next_due timestamptz NOT NULL,
  supplier_id text REFERENCES suppliers(id),
  supplier_name text,
  notes text,
  type text
);

-- ─── Inventory ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS inventory_items (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  current_quantity integer NOT NULL DEFAULT 0,
  minimum_threshold integer NOT NULL DEFAULT 5,
  unit text NOT NULL DEFAULT 'unidade',
  preferred_brand text,
  last_restocked timestamptz,
  photo_url text,
  status text NOT NULL DEFAULT 'ok'
);

-- ─── Deliveries ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS deliveries (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  tracking_code text,
  description text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  carrier text,
  status text NOT NULL DEFAULT 'ordered',
  ordered_at timestamptz NOT NULL DEFAULT now(),
  estimated_arrival timestamptz,
  arrived_at timestamptz,
  received_by text,
  recipient_id text NOT NULL,
  recipient_name text NOT NULL,
  supplier text,
  notes text,
  notified_owner boolean NOT NULL DEFAULT false,
  storage_location text,
  photo_url text
);

-- ─── Schedule Events ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS schedule_events (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  title text NOT NULL,
  type text NOT NULL DEFAULT 'event',
  start_time timestamptz NOT NULL,
  end_time timestamptz,
  description text,
  guest_count integer,
  operational_impact text[],
  color text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Guests ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS guests (
  id text PRIMARY KEY DEFAULT 'g-' || gen_random_uuid()::text,
  property_id text NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  type text NOT NULL DEFAULT 'visitor',
  arrival text,
  departure text,
  restrictions text[] DEFAULT '{}',
  notes text,
  photo_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Semaphore / Readiness ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS semaphore_areas (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  icon text,
  status text NOT NULL DEFAULT 'green',
  summary text,
  details text[]
);

-- ─── Resident Preferences ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS resident_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resident_id text NOT NULL,
  property_id text NOT NULL REFERENCES properties(id),
  resident_name text NOT NULL,
  preferences jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resident_id, property_id)
);

-- ─── Documents ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS documents (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  title text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  description text,
  file_name text NOT NULL,
  file_type text NOT NULL DEFAULT 'pdf',
  file_size text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  uploaded_by text NOT NULL,
  expires_at timestamptz,
  access text NOT NULL DEFAULT 'manager',
  tags text[] DEFAULT '{}',
  starred boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1
);

-- ─── Protocols ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS protocols (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  title text NOT NULL,
  category text NOT NULL,
  description text,
  steps jsonb NOT NULL DEFAULT '[]',
  tags text[] DEFAULT '{}',
  priority text NOT NULL DEFAULT 'standard',
  last_updated timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  version integer NOT NULL DEFAULT 1
);

-- ─── Menus ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS daily_menus (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  date date NOT NULL,
  meals jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Shopping Lists ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS shopping_items (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  unit text NOT NULL DEFAULT 'unidade',
  store text,
  purchased boolean NOT NULL DEFAULT false,
  price numeric(10,2),
  category text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Monthly Trend ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS monthly_trend (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id text NOT NULL REFERENCES properties(id),
  month text NOT NULL,
  value numeric(14,2) NOT NULL,
  UNIQUE (property_id, month)
);

-- ─── Enable RLS on all tables ───────────────────────────────────────

ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE checklist_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE checklist_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE checklist_item_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE preventive_maintenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE guests ENABLE ROW LEVEL SECURITY;
ALTER TABLE semaphore_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE resident_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE protocols ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopping_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_trend ENABLE ROW LEVEL SECURITY;

-- ─── Temporary: allow all access via publishable key ────────────────
-- TODO: Replace with proper per-role RLS policies when auth is added

CREATE POLICY "Allow all for now" ON properties FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON profiles FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON staff_members FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON suppliers FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON expenses FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON purchase_approvals FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON monthly_budgets FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON budget_categories FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON checklist_templates FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON checklist_items FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON checklist_executions FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON checklist_item_executions FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON maintenance_tickets FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON preventive_maintenance FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON inventory_items FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON deliveries FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON schedule_events FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON guests FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON semaphore_areas FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON resident_preferences FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON documents FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON protocols FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON daily_menus FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON shopping_items FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for now" ON monthly_trend FOR ALL USING (true) WITH CHECK (true);

COMMIT;
