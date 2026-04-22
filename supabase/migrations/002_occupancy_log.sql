-- Mudança 5 do plano de evolução Financeiro: log de ocupação
-- Não executar contra o banco até que Supabase esteja configurado.

BEGIN;

DO $$ BEGIN
  CREATE TYPE occupancy_status AS ENUM ('occupied', 'empty', 'partial');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS occupancy_log (
  id           text PRIMARY KEY,
  property_id  text NOT NULL,
  date         date NOT NULL,
  status       occupancy_status NOT NULL,
  guest_count  integer,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, date)
);

CREATE INDEX IF NOT EXISTS idx_occupancy_property_date ON occupancy_log(property_id, date);
CREATE INDEX IF NOT EXISTS idx_occupancy_status        ON occupancy_log(status);

COMMIT;
