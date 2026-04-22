-- Mudança 6 do plano de evolução Financeiro: orçamento anual + provisões CAPEX
-- Não executar contra o banco até que Supabase esteja configurado.

BEGIN;

DO $$ BEGIN
  CREATE TYPE annual_budget_status AS ENUM ('draft', 'pending_approval', 'approved');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS annual_budgets (
  id            text PRIMARY KEY,
  property_id   text NOT NULL,
  year          integer NOT NULL,
  status        annual_budget_status NOT NULL DEFAULT 'draft',
  proposed_by   text NOT NULL,
  approved_by   text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, year)
);

CREATE TABLE IF NOT EXISTS annual_budget_cells (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  annual_budget_id   text NOT NULL REFERENCES annual_budgets(id) ON DELETE CASCADE,
  month              integer NOT NULL CHECK (month BETWEEN 0 AND 11),
  category           text NOT NULL,
  budgeted           numeric(14,2) NOT NULL DEFAULT 0,
  UNIQUE (annual_budget_id, month, category)
);

CREATE TABLE IF NOT EXISTS capex_provisions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  annual_budget_id   text NOT NULL REFERENCES annual_budgets(id) ON DELETE CASCADE,
  capex_project_id   text NOT NULL REFERENCES capex_projects(id) ON DELETE CASCADE,
  month              integer NOT NULL CHECK (month BETWEEN 0 AND 11),
  amount             numeric(14,2) NOT NULL,
  UNIQUE (annual_budget_id, capex_project_id, month)
);

CREATE INDEX IF NOT EXISTS idx_annual_budgets_property ON annual_budgets(property_id);
CREATE INDEX IF NOT EXISTS idx_annual_cells_budget     ON annual_budget_cells(annual_budget_id);
CREATE INDEX IF NOT EXISTS idx_capex_provisions_budget ON capex_provisions(annual_budget_id);

COMMIT;
