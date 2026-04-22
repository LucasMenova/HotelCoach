-- Mudança 7 do plano de evolução Financeiro: tag de despesa de hóspede
-- Não executar contra o banco até que Supabase esteja configurado.

BEGIN;

ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS is_guest_related BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS guest_occupancy_id text REFERENCES occupancy_log(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_guest_related    ON expenses(is_guest_related) WHERE is_guest_related IS TRUE;
CREATE INDEX IF NOT EXISTS idx_expenses_guest_occupancy ON expenses(guest_occupancy_id);

COMMIT;
