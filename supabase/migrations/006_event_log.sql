-- Migration 006: Central event log for audit / observability
-- Every write operation across all microservices emits an event here.
-- Append-only, RLS-scoped by property.

CREATE TABLE IF NOT EXISTS event_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type     TEXT NOT NULL,
  source_service TEXT NOT NULL CHECK (source_service IN ('identity', 'finance-intel', 'operations', 'wellness', 'platform')),
  property_id    TEXT REFERENCES properties(id) ON DELETE SET NULL,
  actor_id       TEXT,
  actor_role     TEXT,
  entity_type    TEXT,
  entity_id      TEXT,
  payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id UUID,
  ip             INET,
  user_agent     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_log_property_time ON event_log(property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_log_actor ON event_log(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_log_entity ON event_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_event_log_type ON event_log(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_log_correlation ON event_log(correlation_id) WHERE correlation_id IS NOT NULL;

-- Append-only: block UPDATE and DELETE via triggers
CREATE OR REPLACE FUNCTION event_log_block_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'event_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS event_log_no_update ON event_log;
CREATE TRIGGER event_log_no_update BEFORE UPDATE ON event_log
  FOR EACH ROW EXECUTE FUNCTION event_log_block_mutation();

DROP TRIGGER IF EXISTS event_log_no_delete ON event_log;
CREATE TRIGGER event_log_no_delete BEFORE DELETE ON event_log
  FOR EACH ROW EXECUTE FUNCTION event_log_block_mutation();

-- RLS: users see events for properties they belong to
ALTER TABLE event_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_see_property_events" ON event_log
  FOR SELECT USING (
    property_id IS NULL
    OR property_id IN (SELECT property_id FROM user_property_ids())
  );

-- Only service_role can insert (Edge Functions use service client)
-- No policy for INSERT means default deny; service role bypasses RLS.
