-- ═══════════════════════════════════════════════════════════════════════
-- Domus Short Stay · Migration 004 — SS-2: Turnover Task Engine (event-driven)
-- ═══════════════════════════════════════════════════════════════════════
--
-- Coração da operação. Ao um stay virar checked_out (por qualquer caminho —
-- checkout_stay ou sync_stay externo), um TRIGGER cria o turnover na hora,
-- com prazo (due_at) amarrado ao PRÓXIMO check-in da unidade. Idempotente:
-- um turnover por (stay). SLA e prioridade calculados no ato.
--
-- Lifecycle: pending → assigned → in_progress → done. start bumpa readiness
-- pra 'cleaning'; complete leva a 'ready' (SS-3 insere depois o gate de QA
-- entre inspection→ready). Manutenção/inspeção reusam a mesma tabela tasks.

BEGIN;

-- ── tasks — a Task canônica (turnover | maintenance | inspection) ───────
CREATE TABLE IF NOT EXISTS tasks (
  id             text PRIMARY KEY DEFAULT ss_id('task'),
  operator_id    text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  unit_id        text NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  stay_id        text REFERENCES stays(id) ON DELETE SET NULL,
  type           text NOT NULL DEFAULT 'turnover'
                 CHECK (type IN ('turnover', 'maintenance', 'inspection')),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'assigned', 'in_progress', 'done', 'cancelled')),
  priority       text NOT NULL DEFAULT 'normal'
                 CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assigned_to    uuid REFERENCES profiles(id) ON DELETE SET NULL,
  due_at         timestamptz,
  sla_minutes    integer,
  origin_event_id bigint,
  photos_before  text[] NOT NULL DEFAULT ARRAY[]::text[],
  photos_after   text[] NOT NULL DEFAULT ARRAY[]::text[],
  notes          text,
  started_at     timestamptz,
  completed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tasks_operator_status ON tasks(operator_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_unit ON tasks(unit_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned ON tasks(assigned_to) WHERE assigned_to IS NOT NULL;
-- Idempotência: um turnover por stay
CREATE UNIQUE INDEX IF NOT EXISTS uq_turnover_per_stay
  ON tasks(stay_id) WHERE type = 'turnover' AND stay_id IS NOT NULL;

DROP TRIGGER IF EXISTS tasks_touch ON tasks;
CREATE TRIGGER tasks_touch BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION ss_touch_updated();

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tasks_read ON tasks;
CREATE POLICY tasks_read ON tasks FOR SELECT TO authenticated
  USING (operator_id IN (SELECT operator_id FROM current_operator_ids()));
DROP POLICY IF EXISTS tasks_write ON tasks;
CREATE POLICY tasks_write ON tasks FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=auth.uid()
                 AND m.operator_id=tasks.operator_id AND m.role IN ('group_manager','manager','staff')))
  WITH CHECK (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=auth.uid()
                 AND m.operator_id=tasks.operator_id AND m.role IN ('group_manager','manager','staff')));

COMMENT ON TABLE tasks IS 'Short Stay · tarefa operacional (turnover/manutenção/inspeção)';

-- ── interno: cria/garante o turnover de um stay (sem auth — trigger/backfill)
-- Prazo (due_at) = próximo check-in da unidade às 15:00 (janela de entrada).
-- Sem próximo check-in → checkout + 1 dia (folga). Prioridade pela urgência.
CREATE OR REPLACE FUNCTION _upsert_turnover(p_stay_id text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_operator_id text; v_unit_id text; v_unit_type text; v_check_out date;
  v_next_checkin date; v_due timestamptz; v_priority text; v_sla int;
  v_task_id text; v_evt bigint;
BEGIN
  SELECT s.operator_id, s.unit_id, s.check_out, u.unit_type
    INTO v_operator_id, v_unit_id, v_check_out, v_unit_type
  FROM stays s JOIN units u ON u.id = s.unit_id
  WHERE s.id = p_stay_id;
  IF v_operator_id IS NULL THEN RETURN NULL; END IF;

  -- próximo check-in da unidade (não cancelado), a partir do checkout
  SELECT min(check_in) INTO v_next_checkin
  FROM stays
  WHERE unit_id = v_unit_id AND id <> p_stay_id
    AND status IN ('booked', 'checked_in') AND check_in >= v_check_out;

  IF v_next_checkin IS NOT NULL THEN
    v_due := (v_next_checkin::timestamptz + time '15:00');
    v_priority := CASE
      WHEN v_next_checkin <= v_check_out THEN 'urgent'      -- turnover no mesmo dia
      WHEN v_next_checkin <= v_check_out + 1 THEN 'high'
      ELSE 'normal' END;
  ELSE
    v_due := (v_check_out::timestamptz + interval '1 day' + time '12:00');
    v_priority := 'normal';
  END IF;

  v_sla := CASE v_unit_type
    WHEN 'studio' THEN 90 WHEN 'one_bedroom' THEN 120
    WHEN 'two_bedroom' THEN 180 WHEN 'loft' THEN 120 ELSE 120 END;

  INSERT INTO tasks (operator_id, unit_id, stay_id, type, status, priority, due_at, sla_minutes)
  VALUES (v_operator_id, v_unit_id, p_stay_id, 'turnover', 'pending', v_priority, v_due, v_sla)
  ON CONFLICT (stay_id) WHERE type='turnover' AND stay_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_task_id;

  IF v_task_id IS NOT NULL THEN
    v_evt := emit_event(v_operator_id, 'turnover.created', 'task', v_task_id,
               jsonb_build_object('unit_id', v_unit_id, 'stay_id', p_stay_id,
                                  'due_at', v_due, 'priority', v_priority, 'sla_minutes', v_sla));
    UPDATE tasks SET origin_event_id = v_evt WHERE id = v_task_id;
  END IF;
  RETURN v_task_id;
END; $$;

-- ── trigger: qualquer stay que vira checked_out cria o turnover ─────────
CREATE OR REPLACE FUNCTION trg_stay_turnover()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'checked_out' AND OLD.status IS DISTINCT FROM 'checked_out' THEN
    PERFORM _upsert_turnover(NEW.id);
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS stay_turnover ON stays;
CREATE TRIGGER stay_turnover AFTER UPDATE ON stays
  FOR EACH ROW EXECUTE FUNCTION trg_stay_turnover();

-- ── público: criação manual/backfill (com auth) ────────────────────────
CREATE OR REPLACE FUNCTION create_turnover_for_stay(p_stay_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_operator_id text; v_task_id text;
BEGIN
  SELECT operator_id INTO v_operator_id FROM stays WHERE id=p_stay_id;
  IF v_operator_id IS NULL THEN RAISE EXCEPTION 'stay_not_found' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id=v_operator_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  v_task_id := _upsert_turnover(p_stay_id);
  RETURN jsonb_build_object('ok', true, 'task_id', v_task_id, 'duplicate', v_task_id IS NULL);
END; $$;
GRANT EXECUTE ON FUNCTION create_turnover_for_stay(text) TO authenticated;

-- ── lifecycle: assign / start / complete ───────────────────────────────
CREATE OR REPLACE FUNCTION assign_turnover(p_task_id text, p_staff_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_op text;
BEGIN
  SELECT operator_id INTO v_op FROM tasks WHERE id=p_task_id;
  IF v_op IS NULL THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id=v_op) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  UPDATE tasks SET assigned_to=p_staff_id,
         status=CASE WHEN status='pending' THEN 'assigned' ELSE status END
   WHERE id=p_task_id;
  PERFORM emit_event(v_op, 'turnover.assigned', 'task', p_task_id,
                     jsonb_build_object('staff_id', p_staff_id));
  RETURN jsonb_build_object('ok', true);
END; $$;
GRANT EXECUTE ON FUNCTION assign_turnover(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION start_turnover(p_task_id text, p_photos_before text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_op text; v_unit text;
BEGIN
  SELECT operator_id, unit_id INTO v_op, v_unit FROM tasks WHERE id=p_task_id;
  IF v_op IS NULL THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id=v_op) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  UPDATE tasks SET status='in_progress', started_at=now(),
         photos_before=COALESCE(p_photos_before, photos_before),
         assigned_to=COALESCE(assigned_to, auth.uid())
   WHERE id=p_task_id AND status IN ('pending','assigned');
  UPDATE unit_readiness SET state='cleaning', since=now() WHERE unit_id=v_unit;
  PERFORM emit_event(v_op, 'turnover.started', 'task', p_task_id, jsonb_build_object('unit_id', v_unit));
  RETURN jsonb_build_object('ok', true);
END; $$;
GRANT EXECUTE ON FUNCTION start_turnover(text, text[]) TO authenticated;

-- complete: SS-2 leva direto a 'ready'. SS-3 insere o gate inspection→QA→ready.
CREATE OR REPLACE FUNCTION complete_turnover(
  p_task_id text, p_photos_after text[] DEFAULT NULL, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_op text; v_unit text;
BEGIN
  SELECT operator_id, unit_id INTO v_op, v_unit FROM tasks WHERE id=p_task_id;
  IF v_op IS NULL THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id=v_op) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  UPDATE tasks SET status='done', completed_at=now(),
         photos_after=COALESCE(p_photos_after, photos_after),
         notes=COALESCE(p_notes, notes)
   WHERE id=p_task_id AND status <> 'done';
  UPDATE unit_readiness SET state='ready', last_ready_at=now(), since=now(), blocked_reason=NULL
   WHERE unit_id=v_unit;
  PERFORM emit_event(v_op, 'turnover.completed', 'task', p_task_id, jsonb_build_object('unit_id', v_unit));
  PERFORM emit_event(v_op, 'unit.ready', 'unit', v_unit, jsonb_build_object('via', 'turnover'));
  RETURN jsonb_build_object('ok', true);
END; $$;
GRANT EXECUTE ON FUNCTION complete_turnover(text, text[], text) TO authenticated;

-- ── fila do operador: turnovers com SLA/atraso/estado da unit ──────────
CREATE OR REPLACE FUNCTION turnover_queue(p_operator_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id=p_operator_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'tasks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'unit_id', t.unit_id, 'unit_label', u.label, 'unit_type', u.unit_type,
        'building', b.name, 'stay_id', t.stay_id,
        'status', t.status, 'priority', t.priority,
        'due_at', t.due_at, 'sla_minutes', t.sla_minutes,
        'overdue', (t.due_at IS NOT NULL AND t.due_at < now() AND t.status <> 'done'),
        'assigned_to', t.assigned_to, 'readiness', r.state,
        'started_at', t.started_at, 'completed_at', t.completed_at
      ) ORDER BY
        CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END,
        t.due_at NULLS LAST)
      FROM tasks t
      JOIN units u ON u.id = t.unit_id
      LEFT JOIN buildings b ON b.id = u.building_id
      LEFT JOIN unit_readiness r ON r.unit_id = t.unit_id
      WHERE t.operator_id = p_operator_id AND t.type='turnover' AND t.status <> 'cancelled'
    ), '[]'::jsonb),
    'summary', jsonb_build_object(
      'pending',     (SELECT count(*) FROM tasks WHERE operator_id=p_operator_id AND type='turnover' AND status='pending'),
      'in_progress', (SELECT count(*) FROM tasks WHERE operator_id=p_operator_id AND type='turnover' AND status='in_progress'),
      'done',        (SELECT count(*) FROM tasks WHERE operator_id=p_operator_id AND type='turnover' AND status='done'),
      'overdue',     (SELECT count(*) FROM tasks WHERE operator_id=p_operator_id AND type='turnover'
                        AND status<>'done' AND due_at IS NOT NULL AND due_at < now())
    )
  );
END; $$;
GRANT EXECUTE ON FUNCTION turnover_queue(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- SEED: backfill + demo pra a fila não nascer vazia (Lucas abre e vê)
-- ═══════════════════════════════════════════════════════════════════════
-- 1) turnover real do stay já checked_out (stay_003, unit_pa_1808)
SELECT _upsert_turnover('stay_003');

-- 2) turnovers de demonstração (ids fixos, idempotentes) em estados variados,
--    amarrados aos próximos check-ins do seed.
INSERT INTO tasks (id, operator_id, unit_id, stay_id, type, status, priority, due_at, sla_minutes, started_at) VALUES
  ('task_demo_jd1204', 'op_pilot', 'unit_jd_1204', 'stay_004', 'turnover', 'pending',     'high',   (CURRENT_DATE + 1)::timestamptz + time '15:00', 120, NULL),
  ('task_demo_pn0710', 'op_pilot', 'unit_pn_0710', 'stay_005', 'turnover', 'in_progress', 'high',   (CURRENT_DATE + 1)::timestamptz + time '15:00', 120, now() - interval '20 min'),
  ('task_demo_pa2001', 'op_pilot', 'unit_pa_2001', 'stay_006', 'turnover', 'pending',     'normal', (CURRENT_DATE + 2)::timestamptz + time '15:00', 180, NULL)
ON CONFLICT (id) DO NOTHING;

COMMIT;
