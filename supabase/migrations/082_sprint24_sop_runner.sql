-- Migration 082: Sprint 24 — Operations Workflow (SOP Runner).
--
-- protocols já existia (4 seeds). Esta sprint cria o motor de execução:
-- gerente clica "Iniciar protocolo VIP check-in" → app abre tela de
-- runner com cada step como checkbox → cada step concluído grava
-- horário e quem fez → ao final, audit log + medição de tempo total.
--
-- Casos de uso reais:
--   · Hóspede VIP chegou → recepcionista executa o protocolo step-by-step
--     e o registro fica para auditoria + treinamento de novos staff.
--   · Emergência médica → manager dispara protocolo, todos os passos
--     ficam timestamp-ados (pra defesa legal se precisar).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. protocol_executions
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS protocol_executions (
  id              text PRIMARY KEY DEFAULT 'pe_' || replace(gen_random_uuid()::text, '-', ''),
  protocol_id     text NOT NULL REFERENCES protocols(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  -- Snapshot dos steps no momento de iniciar (caso protocol mude depois)
  steps_snapshot  jsonb NOT NULL,
  -- Steps concluídos: array de {order, completed_at, completed_by, notes}
  completed_steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Contexto: qualquer FK relevante (reservation_id, room_id, guest_id, ticket_id)
  context         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'in_progress'
                  CHECK (status IN ('in_progress', 'completed', 'abandoned')),
  started_by      text REFERENCES profiles(id) ON DELETE SET NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  abandoned_at    timestamptz,
  abandon_reason  text,
  duration_seconds integer GENERATED ALWAYS AS (
    EXTRACT(EPOCH FROM (COALESCE(completed_at, abandoned_at) - started_at))::integer
  ) STORED,
  notes           text
);

CREATE INDEX IF NOT EXISTS idx_protocol_executions_property
  ON protocol_executions (property_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_protocol_executions_protocol
  ON protocol_executions (protocol_id, started_at DESC);

ALTER TABLE protocol_executions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pe_read ON protocol_executions;
CREATE POLICY pe_read ON protocol_executions
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS pe_write ON protocol_executions;
CREATE POLICY pe_write ON protocol_executions
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 2. protocol_dashboard — KPIs do topo
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_dashboard(text);

CREATE OR REPLACE FUNCTION protocol_dashboard(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_protocols   integer;
  v_in_progress       integer;
  v_completed_30d     integer;
  v_avg_duration_s    numeric;
  v_critical_count    integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COUNT(*) INTO v_total_protocols
  FROM protocols WHERE property_id = p_property_id;

  SELECT COUNT(*) INTO v_critical_count
  FROM protocols WHERE property_id = p_property_id AND priority = 'critical';

  SELECT
    COUNT(*) FILTER (WHERE status = 'in_progress'),
    COUNT(*) FILTER (WHERE status = 'completed' AND started_at >= now() - interval '30 days'),
    AVG(duration_seconds) FILTER (WHERE status = 'completed' AND started_at >= now() - interval '30 days')
  INTO v_in_progress, v_completed_30d, v_avg_duration_s
  FROM protocol_executions
  WHERE property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'total_protocols',  COALESCE(v_total_protocols, 0),
    'critical_count',   COALESCE(v_critical_count, 0),
    'in_progress',      COALESCE(v_in_progress, 0),
    'completed_30d',    COALESCE(v_completed_30d, 0),
    'avg_duration_minutes', COALESCE(ROUND(v_avg_duration_s / 60, 1), 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_dashboard(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. protocol_list — lista com counts de execução
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_list(text);

CREATE OR REPLACE FUNCTION protocol_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'category', p.category,
    'description', p.description,
    'priority', p.priority,
    'step_count', jsonb_array_length(p.steps),
    'last_updated', p.last_updated,
    'version', p.version,
    'in_progress_count', (
      SELECT COUNT(*) FROM protocol_executions pe
      WHERE pe.protocol_id = p.id AND pe.status = 'in_progress'
    ),
    'total_executions', (
      SELECT COUNT(*) FROM protocol_executions pe WHERE pe.protocol_id = p.id
    ),
    'last_executed_at', (
      SELECT MAX(started_at) FROM protocol_executions pe WHERE pe.protocol_id = p.id
    )
  ) ORDER BY
    CASE p.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 ELSE 3 END,
    p.title)
  INTO v_result
  FROM protocols p
  WHERE p.property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'protocols', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_list(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. protocol_detail — protocol + history das últimas 30 execuções
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_detail(text);

CREATE OR REPLACE FUNCTION protocol_detail(p_protocol_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_p        jsonb;
  v_history  jsonb;
BEGIN
  SELECT property_id INTO v_property FROM protocols WHERE id = p_protocol_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT to_jsonb(p) INTO v_p FROM protocols p WHERE p.id = p_protocol_id;

  SELECT jsonb_agg(jsonb_build_object(
    'id', pe.id,
    'status', pe.status,
    'started_at', pe.started_at,
    'completed_at', pe.completed_at,
    'abandoned_at', pe.abandoned_at,
    'abandon_reason', pe.abandon_reason,
    'duration_seconds', pe.duration_seconds,
    'started_by', pe.started_by,
    'started_by_name', prof.name,
    'completed_steps_count', jsonb_array_length(pe.completed_steps),
    'total_steps', jsonb_array_length(pe.steps_snapshot),
    'context', pe.context,
    'notes', pe.notes
  ) ORDER BY pe.started_at DESC)
  INTO v_history
  FROM (
    SELECT * FROM protocol_executions
    WHERE protocol_id = p_protocol_id
    ORDER BY started_at DESC LIMIT 30
  ) pe
  LEFT JOIN profiles prof ON prof.id = pe.started_by;

  RETURN jsonb_build_object(
    'ok', true,
    'protocol', v_p,
    'history', COALESCE(v_history, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_detail(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 5. protocol_start — inicia execução
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_start(text, jsonb);

CREATE OR REPLACE FUNCTION protocol_start(
  p_protocol_id text,
  p_context     jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_steps    jsonb;
  v_id       text;
  v_actor    text;
BEGIN
  SELECT property_id, steps INTO v_property, v_steps FROM protocols WHERE id = p_protocol_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'protocol_not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- profile.id (não auth.uid)
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;
  v_id := 'pe_' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO protocol_executions (
    id, protocol_id, property_id, steps_snapshot, context,
    status, started_by, started_at
  ) VALUES (
    v_id, p_protocol_id, v_property, v_steps, p_context,
    'in_progress', v_actor, now()
  );

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_property, 'protocol.started', 'platform',
    auth.uid()::text, 'manager', 'protocol_execution', v_id,
    jsonb_build_object('protocol_id', p_protocol_id, 'context', p_context)
  );

  RETURN jsonb_build_object('ok', true, 'execution_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_start(text, jsonb) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 6. protocol_complete_step — marca um step como concluído
-- ═══════════════════════════════════════════════════════════════════
-- Idempotente: se step_order já existe em completed_steps, atualiza
-- (caso usuário desmarque + remarque com nota nova).

DROP FUNCTION IF EXISTS protocol_complete_step(text, integer, text);

CREATE OR REPLACE FUNCTION protocol_complete_step(
  p_execution_id text,
  p_step_order   integer,
  p_notes        text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_exec     protocol_executions%ROWTYPE;
  v_actor    text;
  v_new_steps jsonb;
BEGIN
  SELECT * INTO v_exec FROM protocol_executions WHERE id = p_execution_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_exec.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_exec.status <> 'in_progress' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'wrong_status', 'status', v_exec.status);
  END IF;

  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  -- Remove qualquer entry pre-existente desse step e adiciona a nova
  WITH filtered AS (
    SELECT jsonb_agg(elem) AS arr
    FROM jsonb_array_elements(v_exec.completed_steps) elem
    WHERE (elem->>'order')::integer <> p_step_order
  )
  SELECT COALESCE(filtered.arr, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'order', p_step_order,
    'completed_at', now(),
    'completed_by', v_actor,
    'notes', p_notes
  )) INTO v_new_steps
  FROM filtered;

  UPDATE protocol_executions
  SET completed_steps = v_new_steps
  WHERE id = p_execution_id;

  RETURN jsonb_build_object(
    'ok', true,
    'completed_count', jsonb_array_length(v_new_steps),
    'total', jsonb_array_length(v_exec.steps_snapshot)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_complete_step(text, integer, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 7. protocol_finish — marca execução como concluída
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_finish(text, text);

CREATE OR REPLACE FUNCTION protocol_finish(
  p_execution_id text,
  p_notes        text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_exec protocol_executions%ROWTYPE;
BEGIN
  SELECT * INTO v_exec FROM protocol_executions WHERE id = p_execution_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_exec.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_exec.status <> 'in_progress' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'wrong_status');
  END IF;

  UPDATE protocol_executions
  SET status = 'completed',
      completed_at = now(),
      notes = p_notes
  WHERE id = p_execution_id;

  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_exec.property_id, 'protocol.completed', 'platform',
    auth.uid()::text, 'manager', 'protocol_execution', p_execution_id,
    jsonb_build_object(
      'protocol_id', v_exec.protocol_id,
      'completed_steps', jsonb_array_length(v_exec.completed_steps),
      'total_steps', jsonb_array_length(v_exec.steps_snapshot)
    )
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_finish(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 8. protocol_abandon — marca como abandonada com motivo
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_abandon(text, text);

CREATE OR REPLACE FUNCTION protocol_abandon(
  p_execution_id text,
  p_reason       text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_exec protocol_executions%ROWTYPE;
BEGIN
  SELECT * INTO v_exec FROM protocol_executions WHERE id = p_execution_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_exec.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_exec.status <> 'in_progress' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'wrong_status');
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;

  UPDATE protocol_executions
  SET status = 'abandoned',
      abandoned_at = now(),
      abandon_reason = p_reason
  WHERE id = p_execution_id;

  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_exec.property_id, 'protocol.abandoned', 'platform',
    auth.uid()::text, 'manager', 'protocol_execution', p_execution_id,
    jsonb_build_object('protocol_id', v_exec.protocol_id, 'reason', p_reason)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_abandon(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 9. protocol_execution_get — runner state (steps + completed)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS protocol_execution_get(text);

CREATE OR REPLACE FUNCTION protocol_execution_get(p_execution_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_exec protocol_executions%ROWTYPE;
  v_proto record;
  v_starter_name text;
BEGIN
  SELECT * INTO v_exec FROM protocol_executions WHERE id = p_execution_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_exec.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT title, category, priority INTO v_proto FROM protocols WHERE id = v_exec.protocol_id;
  SELECT name INTO v_starter_name FROM profiles WHERE id = v_exec.started_by;

  RETURN jsonb_build_object(
    'ok', true,
    'execution', jsonb_build_object(
      'id', v_exec.id,
      'protocol_id', v_exec.protocol_id,
      'protocol_title', v_proto.title,
      'protocol_category', v_proto.category,
      'protocol_priority', v_proto.priority,
      'status', v_exec.status,
      'started_at', v_exec.started_at,
      'completed_at', v_exec.completed_at,
      'abandoned_at', v_exec.abandoned_at,
      'abandon_reason', v_exec.abandon_reason,
      'duration_seconds', v_exec.duration_seconds,
      'started_by', v_exec.started_by,
      'started_by_name', v_starter_name,
      'steps', v_exec.steps_snapshot,
      'completed_steps', v_exec.completed_steps,
      'context', v_exec.context,
      'notes', v_exec.notes
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION protocol_execution_get(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- SEED — 6 execuções de exemplo (mix in_progress / completed / abandoned)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO protocol_executions (
  id, protocol_id, property_id, steps_snapshot, completed_steps,
  context, status, started_by, started_at, completed_at, notes
) VALUES
  -- 1. VIP check-in completo (5 de 5 steps · 8min)
  ('pe-seed-vip-1', 'pr-checkin-vip', 'hc-demo-01',
   (SELECT steps FROM protocols WHERE id = 'pr-checkin-vip'),
   jsonb_build_array(
     jsonb_build_object('order', 1, 'completed_at', now() - interval '7 days' + interval '1 minute', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 2, 'completed_at', now() - interval '7 days' + interval '3 minutes', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 3, 'completed_at', now() - interval '7 days' + interval '5 minutes', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 4, 'completed_at', now() - interval '7 days' + interval '6 minutes', 'completed_by', 'st-roberto', 'notes', 'Cliente prefere chocolate amargo'),
     jsonb_build_object('order', 5, 'completed_at', now() - interval '7 days' + interval '8 minutes', 'completed_by', 'st-roberto')
   ),
   jsonb_build_object('reservation_id', 'r_mk_46_9012', 'guest_name', 'Patrícia Almeida'),
   'completed', 'st-roberto',
   now() - interval '7 days', now() - interval '7 days' + interval '8 minutes',
   'Hóspede satisfeita, pediu late check-out. Concedido.'),

  -- 2. VIP check-in completo (5 de 5 · 12min)
  ('pe-seed-vip-2', 'pr-checkin-vip', 'hc-demo-01',
   (SELECT steps FROM protocols WHERE id = 'pr-checkin-vip'),
   jsonb_build_array(
     jsonb_build_object('order', 1, 'completed_at', now() - interval '3 days' + interval '2 minutes', 'completed_by', 'st-marcela'),
     jsonb_build_object('order', 2, 'completed_at', now() - interval '3 days' + interval '5 minutes', 'completed_by', 'st-marcela'),
     jsonb_build_object('order', 3, 'completed_at', now() - interval '3 days' + interval '7 minutes', 'completed_by', 'st-marcela'),
     jsonb_build_object('order', 4, 'completed_at', now() - interval '3 days' + interval '10 minutes', 'completed_by', 'st-marcela'),
     jsonb_build_object('order', 5, 'completed_at', now() - interval '3 days' + interval '12 minutes', 'completed_by', 'st-marcela')
   ),
   jsonb_build_object('reservation_id', 'r_mk_26_7192', 'guest_name', 'Renata Nascimento'),
   'completed', 'st-marcela',
   now() - interval '3 days', now() - interval '3 days' + interval '12 minutes',
   NULL),

  -- 3. Emergência médica completa (6 de 6 · 23min)
  ('pe-seed-medica-1', 'pr-emergencia-medica', 'hc-demo-01',
   (SELECT steps FROM protocols WHERE id = 'pr-emergencia-medica'),
   jsonb_build_array(
     jsonb_build_object('order', 1, 'completed_at', now() - interval '20 days' + interval '30 seconds', 'completed_by', 'st-roberto', 'notes', 'SAMU acionado às 14:32'),
     jsonb_build_object('order', 2, 'completed_at', now() - interval '20 days' + interval '1 minute', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 3, 'completed_at', now() - interval '20 days' + interval '3 minutes', 'completed_by', 'st-paulo'),
     jsonb_build_object('order', 4, 'completed_at', now() - interval '20 days' + interval '15 minutes', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 5, 'completed_at', now() - interval '20 days' + interval '20 minutes', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 6, 'completed_at', now() - interval '20 days' + interval '23 minutes', 'completed_by', 'st-roberto', 'notes', 'Família avisada e a caminho do hospital')
   ),
   jsonb_build_object('reservation_id', 'r_mk_8_5683', 'guest_name', 'Rodrigo Souza', 'severity', 'medium'),
   'completed', 'st-roberto',
   now() - interval '20 days', now() - interval '20 days' + interval '23 minutes',
   'Hóspede passou mal após o jantar. SAMU levou pro Hospital Sírio. Recuperou em 24h.'),

  -- 4. Walk-the-guest abandonada (1 de 6, recepcionista achou vaga em outro lugar)
  ('pe-seed-walk-1', 'pr-overbooking', 'hc-demo-01',
   (SELECT steps FROM protocols WHERE id = 'pr-overbooking'),
   jsonb_build_array(
     jsonb_build_object('order', 1, 'completed_at', now() - interval '5 days' + interval '1 minute', 'completed_by', 'st-roberto')
   ),
   jsonb_build_object('reservation_id', 'r_mk_50_9344', 'reason_started', 'Cancelamento de última hora liberou quarto'),
   'abandoned', 'st-roberto',
   now() - interval '5 days', NULL,
   NULL),

  -- 5. VIP check-in EM ANDAMENTO (3 de 5, faltam 2)
  ('pe-seed-vip-progress', 'pr-checkin-vip', 'hc-demo-01',
   (SELECT steps FROM protocols WHERE id = 'pr-checkin-vip'),
   jsonb_build_array(
     jsonb_build_object('order', 1, 'completed_at', now() - interval '20 minutes', 'completed_by', 'ana'),
     jsonb_build_object('order', 2, 'completed_at', now() - interval '15 minutes', 'completed_by', 'ana'),
     jsonb_build_object('order', 3, 'completed_at', now() - interval '5 minutes', 'completed_by', 'ana')
   ),
   jsonb_build_object('reservation_id', 'res_seed_28_1777729030956', 'guest_name', 'Rafael Rocha'),
   'in_progress', 'ana',
   now() - interval '20 minutes', NULL,
   NULL),

  -- 6. Incêndio simulado (drill — completed)
  ('pe-seed-incendio-1', 'pr-incendio', 'hc-demo-01',
   (SELECT steps FROM protocols WHERE id = 'pr-incendio'),
   jsonb_build_array(
     jsonb_build_object('order', 1, 'completed_at', now() - interval '15 days' + interval '1 minute', 'completed_by', 'st-paulo', 'notes', 'Drill anual'),
     jsonb_build_object('order', 2, 'completed_at', now() - interval '15 days' + interval '2 minutes', 'completed_by', 'st-paulo'),
     jsonb_build_object('order', 3, 'completed_at', now() - interval '15 days' + interval '5 minutes', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 4, 'completed_at', now() - interval '15 days' + interval '7 minutes', 'completed_by', 'st-roberto'),
     jsonb_build_object('order', 5, 'completed_at', now() - interval '15 days' + interval '15 minutes', 'completed_by', 'st-paulo', 'notes', '23 hóspedes evacuados em 14min'),
     jsonb_build_object('order', 6, 'completed_at', now() - interval '15 days' + interval '25 minutes', 'completed_by', 'st-paulo')
   ),
   jsonb_build_object('drill', true, 'simulado', true),
   'completed', 'st-paulo',
   now() - interval '15 days', now() - interval '15 days' + interval '25 minutes',
   'Drill anual obrigatório. 14 minutos pra evacuação completa. Ponto de encontro no estacionamento ok. Próximo drill: nov/26.')
ON CONFLICT (id) DO NOTHING;

COMMIT;
