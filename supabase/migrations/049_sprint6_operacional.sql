-- Migration 049: Sprint 6 — Operacional core.
--
-- Adiciona:
--   1. housekeeping_tasks — tasks de limpeza atribuídas a camareiras com
--      tempo estimado vs real e link pro quarto. Preserva o kanban
--      existente (rooms.housekeeping_status) — esta tabela complementa
--      pra ter visão "quem-faz-o-quê" e métricas de performance.
--
--   2. night_audits — snapshot do fechamento operacional do dia
--      (occupancy, revenue, AR aging, folios pendentes). Diferente do
--      cash_closures que só fecha o caixa: night audit é o fechamento
--      gerencial completo da operação.
--
--   3. RPC run_night_audit — atomico, calcula KPIs do dia, lista
--      pendências e gera o snapshot.

BEGIN;

-- ─── 1. HOUSEKEEPING TASKS ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS housekeeping_tasks (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,

  -- Tipo da task — define o estado-alvo do quarto após conclusão
  kind text NOT NULL CHECK (kind IN (
    'turn_down',     -- arrumação noturna
    'departure',     -- limpeza pós-checkout (mais profunda)
    'stayover',      -- limpeza diária (hóspede in-house)
    'inspection',    -- vistoria (vira 'inspected')
    'deep_clean',    -- limpeza pesada
    'maintenance'    -- pendência mecânica (vira 'out_of_service')
  )),

  -- Atribuição: housekeeper (camareira) responsável.
  -- nullable pra permitir queue de tasks ainda não atribuídas.
  assigned_to text REFERENCES profiles(id) ON DELETE SET NULL,

  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'in_progress', 'done', 'skipped'
  )),

  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN (
    'low', 'normal', 'high', 'urgent'
  )),

  scheduled_for date NOT NULL DEFAULT CURRENT_DATE,
  estimated_minutes integer NOT NULL DEFAULT 30,

  started_at timestamptz,
  completed_at timestamptz,
  actual_minutes integer,

  notes text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_hk_tasks_property_date
  ON housekeeping_tasks (property_id, scheduled_for, status);
CREATE INDEX IF NOT EXISTS idx_hk_tasks_assigned
  ON housekeeping_tasks (assigned_to, status, scheduled_for)
  WHERE assigned_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hk_tasks_room
  ON housekeeping_tasks (room_id, scheduled_for);

ALTER TABLE housekeeping_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hk_tasks_select ON housekeeping_tasks;
CREATE POLICY hk_tasks_select ON housekeeping_tasks
  FOR SELECT USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

DROP POLICY IF EXISTS hk_tasks_modify ON housekeeping_tasks;
CREATE POLICY hk_tasks_modify ON housekeeping_tasks
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- RPC: assign_housekeeping_task — atribui uma task a um housekeeper.
-- Idempotente — se a task já está assigned pra mesma pessoa, no-op.
CREATE OR REPLACE FUNCTION assign_housekeeping_task(
  p_task_id text,
  p_assigned_to text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property_id text;
BEGIN
  SELECT property_id INTO v_property_id
  FROM housekeeping_tasks WHERE id = p_task_id;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'task_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  UPDATE housekeeping_tasks
  SET assigned_to = p_assigned_to,
      updated_at = now()
  WHERE id = p_task_id;

  RETURN jsonb_build_object('ok', true, 'task_id', p_task_id);
END;
$$;

GRANT EXECUTE ON FUNCTION assign_housekeeping_task(text, text) TO authenticated;

-- RPC: complete_housekeeping_task — marca como done + atualiza
-- rooms.housekeeping_status conforme o kind da task.
CREATE OR REPLACE FUNCTION complete_housekeeping_task(
  p_task_id text,
  p_actual_minutes integer DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_task housekeeping_tasks%ROWTYPE;
  v_new_status text;
BEGIN
  SELECT * INTO v_task FROM housekeeping_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'task_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_task.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Cleaning kinds → quarto vira 'clean'; inspection → 'inspected';
  -- maintenance → 'out_of_service'.
  v_new_status := CASE v_task.kind
    WHEN 'inspection'  THEN 'inspected'
    WHEN 'maintenance' THEN 'out_of_service'
    ELSE 'clean'
  END;

  UPDATE housekeeping_tasks
  SET status = 'done',
      completed_at = now(),
      actual_minutes = COALESCE(p_actual_minutes, EXTRACT(EPOCH FROM (now() - COALESCE(started_at, created_at)))/60),
      notes = COALESCE(p_notes, notes),
      updated_at = now()
  WHERE id = p_task_id;

  UPDATE rooms
  SET housekeeping_status = v_new_status, updated_at = now()
  WHERE id = v_task.room_id;

  RETURN jsonb_build_object(
    'ok', true,
    'task_id', p_task_id,
    'room_id', v_task.room_id,
    'new_room_status', v_new_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION complete_housekeeping_task(text, integer, text) TO authenticated;

-- RPC: generate_daily_housekeeping_tasks — cria tasks automáticas pro
-- dia baseado em check-outs/check-ins/stayovers. Idempotente — se já
-- foi rodado hoje, não duplica.
CREATE OR REPLACE FUNCTION generate_daily_housekeeping_tasks(
  p_property_id text,
  p_target_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_created integer := 0;
  v_skipped integer := 0;
  v_task_id text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Departure tasks: quartos com check-out hoje
  FOR v_task_id IN
    SELECT 'hk-' || ri.id || '-dep-' || p_target_date
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = p_property_id
      AND ri.check_out_date = p_target_date
      AND ri.room_id IS NOT NULL
      AND r.status IN ('checked_in', 'checked_out')
  LOOP
    INSERT INTO housekeeping_tasks (
      id, property_id, room_id, kind, status, priority,
      scheduled_for, estimated_minutes
    )
    SELECT v_task_id, ri.property_id, ri.room_id, 'departure',
           'pending', 'high', p_target_date, 45
    FROM reservation_items ri
    WHERE 'hk-' || ri.id || '-dep-' || p_target_date = v_task_id
    ON CONFLICT (id) DO NOTHING;
    IF FOUND THEN v_created := v_created + 1; ELSE v_skipped := v_skipped + 1; END IF;
  END LOOP;

  -- Stayover tasks: quartos com hóspede in-house (não check-out hoje)
  FOR v_task_id IN
    SELECT 'hk-' || ri.id || '-stay-' || p_target_date
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = p_property_id
      AND ri.check_in_date <= p_target_date
      AND ri.check_out_date > p_target_date
      AND ri.room_id IS NOT NULL
      AND r.status = 'checked_in'
  LOOP
    INSERT INTO housekeeping_tasks (
      id, property_id, room_id, kind, status, priority,
      scheduled_for, estimated_minutes
    )
    SELECT v_task_id, ri.property_id, ri.room_id, 'stayover',
           'pending', 'normal', p_target_date, 25
    FROM reservation_items ri
    WHERE 'hk-' || ri.id || '-stay-' || p_target_date = v_task_id
    ON CONFLICT (id) DO NOTHING;
    IF FOUND THEN v_created := v_created + 1; ELSE v_skipped := v_skipped + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'date', p_target_date,
    'created', v_created,
    'skipped', v_skipped
  );
END;
$$;

GRANT EXECUTE ON FUNCTION generate_daily_housekeeping_tasks(text, date) TO authenticated;

-- ─── 2. NIGHT AUDITS ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS night_audits (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  audit_date date NOT NULL,

  -- KPIs do dia
  total_rooms integer NOT NULL,
  rooms_occupied integer NOT NULL,
  rooms_arrival integer NOT NULL,    -- check-ins do dia
  rooms_departure integer NOT NULL,  -- check-outs do dia
  rooms_in_house integer NOT NULL,   -- hóspedes que continuaram
  rooms_no_show integer NOT NULL DEFAULT 0,

  occupancy_pct numeric(5,2) NOT NULL,
  adr numeric(12,2) NOT NULL DEFAULT 0,
  revpar numeric(12,2) NOT NULL DEFAULT 0,
  total_revenue numeric(14,2) NOT NULL DEFAULT 0,
  total_payments numeric(14,2) NOT NULL DEFAULT 0,
  ar_balance numeric(14,2) NOT NULL DEFAULT 0,

  -- Pendências encontradas (folios em aberto sem checkout, etc.)
  pending_folios integer NOT NULL DEFAULT 0,
  pending_charges_total numeric(14,2) NOT NULL DEFAULT 0,
  rooms_dirty integer NOT NULL DEFAULT 0,
  rooms_out_of_service integer NOT NULL DEFAULT 0,

  -- Snapshot full em jsonb pra auditoria
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,

  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by text REFERENCES profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'closed' CHECK (status IN ('preview', 'closed')),

  UNIQUE (property_id, audit_date)
);

CREATE INDEX IF NOT EXISTS idx_night_audits_property_date
  ON night_audits (property_id, audit_date DESC);

ALTER TABLE night_audits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS night_audits_select ON night_audits;
CREATE POLICY night_audits_select ON night_audits
  FOR SELECT USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

DROP POLICY IF EXISTS night_audits_modify ON night_audits;
CREATE POLICY night_audits_modify ON night_audits
  FOR ALL USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- RPC: preview_night_audit — calcula KPIs do dia sem persistir.
-- Usado pra exibição "preview" antes de Lucas confirmar fechamento.
CREATE OR REPLACE FUNCTION preview_night_audit(
  p_property_id text,
  p_audit_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total_rooms integer;
  v_rooms_occupied integer;
  v_rooms_arrival integer;
  v_rooms_departure integer;
  v_rooms_in_house integer;
  v_rooms_no_show integer;
  v_occupancy_pct numeric;
  v_total_revenue numeric;
  v_total_payments numeric;
  v_ar_balance numeric;
  v_adr numeric;
  v_revpar numeric;
  v_pending_folios integer;
  v_pending_charges numeric;
  v_rooms_dirty integer;
  v_rooms_oos integer;
  v_already_closed boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM night_audits WHERE property_id = p_property_id
      AND audit_date = p_audit_date AND status = 'closed'
  ) INTO v_already_closed;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  SELECT COUNT(DISTINCT ri.room_id) INTO v_rooms_occupied
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date <= p_audit_date
    AND ri.check_out_date > p_audit_date
    AND ri.room_id IS NOT NULL
    AND r.status IN ('checked_in');

  SELECT COUNT(*) INTO v_rooms_arrival
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date = p_audit_date
    AND r.status IN ('checked_in', 'checked_out');

  SELECT COUNT(*) INTO v_rooms_departure
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_out_date = p_audit_date
    AND r.status IN ('checked_out');

  SELECT COUNT(*) INTO v_rooms_in_house
  FROM reservation_items ri
  JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.property_id = p_property_id
    AND ri.check_in_date < p_audit_date
    AND ri.check_out_date > p_audit_date
    AND r.status = 'checked_in';

  SELECT COUNT(*) INTO v_rooms_no_show
  FROM reservations r
  WHERE r.property_id = p_property_id
    AND r.status = 'no_show'
    AND r.no_show_at::date = p_audit_date;

  v_occupancy_pct := CASE WHEN v_total_rooms > 0
    THEN ROUND((v_rooms_occupied::numeric / v_total_rooms) * 100, 2)
    ELSE 0 END;

  SELECT
    COALESCE(SUM(CASE WHEN fi.kind IN ('room','tax','extra','service','minibar','food_beverage','laundry') THEN fi.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN fi.kind = 'payment' THEN -fi.amount ELSE 0 END), 0)
  INTO v_total_revenue, v_total_payments
  FROM folio_items fi
  JOIN folios f ON f.id = fi.folio_id
  WHERE f.property_id = p_property_id
    AND fi.posted_at::date = p_audit_date;

  v_adr := CASE WHEN v_rooms_occupied > 0
    THEN ROUND(v_total_revenue / v_rooms_occupied, 2)
    ELSE 0 END;

  v_revpar := CASE WHEN v_total_rooms > 0
    THEN ROUND(v_total_revenue / v_total_rooms, 2)
    ELSE 0 END;

  SELECT
    COUNT(*) FILTER (WHERE balance > 0),
    COALESCE(SUM(balance) FILTER (WHERE balance > 0), 0)
  INTO v_pending_folios, v_pending_charges
  FROM folios
  WHERE property_id = p_property_id AND status = 'open';

  v_ar_balance := v_pending_charges;

  SELECT
    COUNT(*) FILTER (WHERE housekeeping_status = 'dirty'),
    COUNT(*) FILTER (WHERE housekeeping_status = 'out_of_service')
  INTO v_rooms_dirty, v_rooms_oos
  FROM rooms WHERE property_id = p_property_id AND active = true;

  RETURN jsonb_build_object(
    'ok', true,
    'audit_date', p_audit_date,
    'already_closed', v_already_closed,
    'total_rooms', v_total_rooms,
    'rooms_occupied', v_rooms_occupied,
    'rooms_arrival', v_rooms_arrival,
    'rooms_departure', v_rooms_departure,
    'rooms_in_house', v_rooms_in_house,
    'rooms_no_show', v_rooms_no_show,
    'occupancy_pct', v_occupancy_pct,
    'adr', v_adr,
    'revpar', v_revpar,
    'total_revenue', v_total_revenue,
    'total_payments', v_total_payments,
    'ar_balance', v_ar_balance,
    'pending_folios', v_pending_folios,
    'pending_charges_total', v_pending_charges,
    'rooms_dirty', v_rooms_dirty,
    'rooms_out_of_service', v_rooms_oos
  );
END;
$$;

GRANT EXECUTE ON FUNCTION preview_night_audit(text, date) TO authenticated;

-- RPC: run_night_audit — persiste o snapshot do dia, atualiza
-- housekeeping_status (occupied → dirty pós-checkout) e bloqueia
-- nova execução pro mesmo dia.
CREATE OR REPLACE FUNCTION run_night_audit(
  p_property_id text,
  p_audit_date date DEFAULT CURRENT_DATE,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_preview jsonb;
  v_audit_id text;
  v_user_id text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF EXISTS (
    SELECT 1 FROM night_audits WHERE property_id = p_property_id
      AND audit_date = p_audit_date AND status = 'closed'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_closed');
  END IF;

  v_preview := preview_night_audit(p_property_id, p_audit_date);
  IF (v_preview->>'ok')::boolean = false THEN
    RETURN v_preview;
  END IF;

  v_user_id := auth.uid()::text;
  v_audit_id := 'audit-' || p_property_id || '-' || p_audit_date;

  INSERT INTO night_audits (
    id, property_id, audit_date, total_rooms, rooms_occupied,
    rooms_arrival, rooms_departure, rooms_in_house, rooms_no_show,
    occupancy_pct, adr, revpar, total_revenue, total_payments, ar_balance,
    pending_folios, pending_charges_total, rooms_dirty, rooms_out_of_service,
    summary, notes, closed_by, status
  ) VALUES (
    v_audit_id, p_property_id, p_audit_date,
    (v_preview->>'total_rooms')::integer,
    (v_preview->>'rooms_occupied')::integer,
    (v_preview->>'rooms_arrival')::integer,
    (v_preview->>'rooms_departure')::integer,
    (v_preview->>'rooms_in_house')::integer,
    (v_preview->>'rooms_no_show')::integer,
    (v_preview->>'occupancy_pct')::numeric,
    (v_preview->>'adr')::numeric,
    (v_preview->>'revpar')::numeric,
    (v_preview->>'total_revenue')::numeric,
    (v_preview->>'total_payments')::numeric,
    (v_preview->>'ar_balance')::numeric,
    (v_preview->>'pending_folios')::integer,
    (v_preview->>'pending_charges_total')::numeric,
    (v_preview->>'rooms_dirty')::integer,
    (v_preview->>'rooms_out_of_service')::integer,
    v_preview, p_notes, v_user_id, 'closed'
  );

  -- Auto-bump: quartos que tinham checkout hoje viram 'dirty' (se ainda
  -- estavam 'clean' por algum motivo) — failsafe.
  UPDATE rooms
  SET housekeeping_status = 'dirty', updated_at = now()
  WHERE property_id = p_property_id
    AND id IN (
      SELECT ri.room_id FROM reservation_items ri
      JOIN reservations r ON r.id = ri.reservation_id
      WHERE ri.property_id = p_property_id
        AND ri.check_out_date = p_audit_date
        AND ri.room_id IS NOT NULL
        AND r.status = 'checked_out'
    )
    AND housekeeping_status = 'clean';

  RETURN jsonb_build_object(
    'ok', true,
    'audit_id', v_audit_id,
    'audit_date', p_audit_date,
    'summary', v_preview
  );
END;
$$;

GRANT EXECUTE ON FUNCTION run_night_audit(text, date, text) TO authenticated;

-- Realtime publication pra atualizar UI quando algo muda
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE housekeeping_tasks;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE night_audits;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

COMMIT;
