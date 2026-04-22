-- Mudança 1 do plano de evolução Financeiro: separação OPEX/CAPEX
-- Não executar contra o banco até que Supabase esteja configurado (ver auth/Supabase como pré-requisito futuro).

BEGIN;

-- ─── 1. Tipo enum expense_type ─────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE expense_type AS ENUM ('opex', 'capex');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ─── 2. Tipo enum capex_status ─────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE capex_status AS ENUM ('proposed', 'approved', 'in_progress', 'completed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ─── 3. Tabela capex_projects ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS capex_projects (
  id               text PRIMARY KEY,
  property_id      text NOT NULL,
  name             text NOT NULL,
  description      text NOT NULL DEFAULT '',
  total_budget     numeric(14,2) NOT NULL,
  start_date       timestamptz NOT NULL,
  expected_end_date timestamptz NOT NULL,
  completed_at     timestamptz,
  status           capex_status NOT NULL DEFAULT 'proposed',
  business_case    text NOT NULL,
  payback_months   integer,
  proposed_by      text NOT NULL,
  approved_by      text,
  photo_urls       text[] NOT NULL DEFAULT '{}',
  document_ids     text[] NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_capex_projects_property ON capex_projects(property_id);
CREATE INDEX IF NOT EXISTS idx_capex_projects_status   ON capex_projects(status);

-- ─── 4. Adicionar expense_type e capex_project_id em expenses ──────────
-- Pressupõe que a tabela `expenses` já existe. Se ainda não existir,
-- a migration de criação dela virá antes desta quando o backend subir.
ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS expense_type    expense_type NOT NULL DEFAULT 'opex',
  ADD COLUMN IF NOT EXISTS capex_project_id text REFERENCES capex_projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_type            ON expenses(expense_type);
CREATE INDEX IF NOT EXISTS idx_expenses_capex_project   ON expenses(capex_project_id);

-- ─── 5. Enriquecer purchase_approvals com campos de CAPEX e fotos ──────
ALTER TABLE purchase_approvals
  ADD COLUMN IF NOT EXISTS photo_urls          text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS projected_savings   numeric(14,2),
  ADD COLUMN IF NOT EXISTS payback_months      integer,
  ADD COLUMN IF NOT EXISTS request_info_comment text,
  ADD COLUMN IF NOT EXISTS expense_type        expense_type NOT NULL DEFAULT 'opex',
  ADD COLUMN IF NOT EXISTS capex_project_id    text REFERENCES capex_projects(id) ON DELETE SET NULL;

-- Nota: a enum do status também ganha 'info_requested'. Se o tipo enum
-- atual já foi criado, o ALTER TYPE ... ADD VALUE precisa rodar fora de
-- transação; isolar aqui conforme a convenção do projeto.
-- ALTER TYPE approval_status ADD VALUE IF NOT EXISTS 'info_requested';

COMMIT;
