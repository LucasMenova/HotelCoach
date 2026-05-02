-- Migration 081: Timeline unificada — Cronograma real puxando do DB.
--
-- Página /manager/timeline usava useData() (mock context) e ficava
-- vazia mesmo com dados nas tabelas. Criamos uma RPC que junta:
--   1. checklist_executions (limpeza diária, vistoria, etc)
--   2. housekeeping_tasks (departure, turn_down, deep_clean)
--   3. maintenance_tickets (chamados não resolvidos)
--   4. preventive_maintenance (manutenções preventivas com next_due)
--
-- E re-seedamos algumas tarefas pra HOJE (CURRENT_DATE) garantindo que
-- a página tenha conteúdo no dia atual.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. timeline_day — retorna entries pra um dia específico
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS timeline_day(text, date);

CREATE OR REPLACE FUNCTION timeline_day(
  p_property_id text,
  p_date        date DEFAULT CURRENT_DATE
) RETURNS jsonb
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

  WITH all_entries AS (
    -- Checklists agendadas pro dia
    SELECT
      ce.id,
      'checklist'::text AS type,
      COALESCE(ct.name, 'Checklist') AS title,
      COALESCE(ce.due_date, p_date::timestamptz) AS time,
      ce.status,
      ce.assigned_to_name AS assignee,
      ce.assigned_to AS assignee_id,
      ce.area,
      ce.completion_percentage AS completion,
      '/manager/checklists/' || ce.id AS href
    FROM checklist_executions ce
    LEFT JOIN checklist_templates ct ON ct.id = ce.template_id
    WHERE ce.property_id = p_property_id
      AND ce.due_date::date = p_date

    UNION ALL

    -- Tarefas de governança agendadas
    SELECT
      ht.id,
      'housekeeping'::text AS type,
      CASE ht.kind
        WHEN 'departure'  THEN 'Saída · ' || rm.number
        WHEN 'turn_down'  THEN 'Turn-down · ' || rm.number
        WHEN 'stayover'   THEN 'Estadia · ' || rm.number
        WHEN 'deep_clean' THEN 'Limpeza profunda · ' || rm.number
        WHEN 'inspection' THEN 'Inspeção · ' || rm.number
        WHEN 'maintenance'THEN 'Manutenção · ' || rm.number
        ELSE ht.kind || ' · ' || rm.number
      END AS title,
      ht.scheduled_for::timestamptz + (
        CASE WHEN ht.kind = 'turn_down' THEN '18:00'::time
             WHEN ht.kind = 'departure' THEN '11:00'::time
             ELSE '09:00'::time END
      )::interval AS time,
      ht.status,
      p.name AS assignee,
      ht.assigned_to AS assignee_id,
      'Governança' AS area,
      CASE ht.status
        WHEN 'done' THEN 100
        WHEN 'in_progress' THEN 50
        ELSE 0
      END AS completion,
      '/manager/housekeeping' AS href
    FROM housekeeping_tasks ht
    LEFT JOIN rooms rm ON rm.id = ht.room_id
    LEFT JOIN profiles p ON p.id = ht.assigned_to
    WHERE ht.property_id = p_property_id
      AND ht.scheduled_for = p_date

    UNION ALL

    -- Chamados de manutenção criados ou abertos hoje
    SELECT
      mt.id,
      'maintenance'::text AS type,
      mt.title,
      COALESCE(mt.created_at, p_date::timestamptz) AS time,
      mt.status,
      COALESCE(mt.supplier_name, mt.reported_by_name, 'Sem responsável') AS assignee,
      mt.assigned_to AS assignee_id,
      mt.area,
      CASE WHEN mt.status = 'resolved' THEN 100 ELSE 0 END AS completion,
      '/manager/maintenance' AS href
    FROM maintenance_tickets mt
    WHERE mt.property_id = p_property_id
      AND (mt.created_at::date = p_date
           OR (mt.status NOT IN ('resolved') AND mt.created_at::date <= p_date))

    UNION ALL

    -- Manutenções preventivas com next_due hoje
    SELECT
      pm.id,
      'preventive'::text AS type,
      pm.name AS title,
      pm.next_due AS time,
      CASE
        WHEN pm.next_due < CURRENT_DATE THEN 'overdue'
        WHEN pm.next_due::date = p_date THEN 'open'
        ELSE 'scheduled'
      END AS status,
      COALESCE(pm.supplier_name, 'Equipe interna') AS assignee,
      NULL::text AS assignee_id,
      pm.area,
      0 AS completion,
      '/manager/maintenance' AS href
    FROM preventive_maintenance pm
    WHERE pm.property_id = p_property_id
      AND pm.next_due::date = p_date
  )
  SELECT jsonb_agg(jsonb_build_object(
    'id', id,
    'type', type,
    'title', title,
    'time', time,
    'status', status,
    'assignee', COALESCE(assignee, '—'),
    'assignee_id', assignee_id,
    'area', area,
    'completion', completion,
    'href', href
  ) ORDER BY time)
  INTO v_result
  FROM all_entries;

  RETURN jsonb_build_object(
    'ok', true,
    'date', p_date,
    'entries', COALESCE(v_result, '[]'::jsonb),
    'count', jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION timeline_day(text, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 2. timeline_week_summary — agregados pra semana (7 dias)
-- ═══════════════════════════════════════════════════════════════════
-- Usado pelo seletor "Semana" da página: retorna pra cada dia
-- contadores total/done/overdue. Detalhe vem via timeline_day quando
-- usuário clica num dia.

DROP FUNCTION IF EXISTS timeline_week_summary(text, date);

CREATE OR REPLACE FUNCTION timeline_week_summary(
  p_property_id text,
  p_start_date  date DEFAULT CURRENT_DATE
) RETURNS jsonb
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

  WITH date_range AS (
    SELECT generate_series(p_start_date, p_start_date + 6, interval '1 day')::date AS d
  ),
  per_day AS (
    SELECT d.d AS day,
      (SELECT COUNT(*) FROM checklist_executions WHERE property_id = p_property_id AND due_date::date = d.d) +
      (SELECT COUNT(*) FROM housekeeping_tasks WHERE property_id = p_property_id AND scheduled_for = d.d) +
      (SELECT COUNT(*) FROM maintenance_tickets WHERE property_id = p_property_id AND created_at::date = d.d) +
      (SELECT COUNT(*) FROM preventive_maintenance WHERE property_id = p_property_id AND next_due::date = d.d)
        AS total,
      (SELECT COUNT(*) FROM checklist_executions WHERE property_id = p_property_id AND due_date::date = d.d AND status = 'completed') +
      (SELECT COUNT(*) FROM housekeeping_tasks WHERE property_id = p_property_id AND scheduled_for = d.d AND status = 'done') +
      (SELECT COUNT(*) FROM maintenance_tickets WHERE property_id = p_property_id AND created_at::date = d.d AND status = 'resolved')
        AS done,
      (SELECT COUNT(*) FROM checklist_executions WHERE property_id = p_property_id AND due_date::date = d.d AND status = 'overdue')
        AS overdue
    FROM date_range d
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date', day,
    'total', total,
    'done', done,
    'overdue', overdue
  ) ORDER BY day)
  INTO v_result
  FROM per_day;

  RETURN jsonb_build_object(
    'ok', true,
    'days', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION timeline_week_summary(text, date) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- RE-SEED — atualizar housekeeping_tasks + checklist_executions
-- pra que TENHA conteúdo hoje (CURRENT_DATE)
-- ═══════════════════════════════════════════════════════════════════

-- Atualiza housekeeping_tasks que foram seedadas com CURRENT_DATE
-- mas onde "hoje" mudou desde o seed inicial. Já têm scheduled_for=CURRENT_DATE
-- por causa do default, mas o seed migration 069 fixou pra naquela data.
-- Vamos shiftar as antigas pra agora.

UPDATE housekeeping_tasks
SET scheduled_for = CASE
      WHEN id IN ('hkt-001', 'hkt-002', 'hkt-003', 'hkt-004', 'hkt-005')
        THEN CURRENT_DATE
      WHEN id = 'hkt-006' THEN CURRENT_DATE - 1
      WHEN id = 'hkt-007' THEN CURRENT_DATE + 1
      WHEN id = 'hkt-008' THEN CURRENT_DATE + 2
      ELSE scheduled_for
    END
WHERE property_id = 'hc-demo-01';

-- Adiciona checklist_executions pra hoje + amanhã (essa tabela tinha
-- 6 rows mas com datas antigas). Vamos criar 4 novas pra hoje + 2 amanhã.

INSERT INTO checklist_executions (
  id, template_id, property_id, assigned_to, assigned_to_name,
  status, due_date, area, completion_percentage, created_at
)
SELECT
  'ce-today-' || lpad(rn::text, 2, '0'),
  ct.id,
  'hc-demo-01',
  CASE rn % 3 WHEN 0 THEN 'st-marcela' WHEN 1 THEN 'st-roberto' ELSE 'ana' END,
  CASE rn % 3 WHEN 0 THEN 'Marcela Ferreira' WHEN 1 THEN 'Roberto Dias' ELSE 'Ana Costa' END,
  CASE rn
    WHEN 1 THEN 'completed'
    WHEN 2 THEN 'in_progress'
    WHEN 3 THEN 'open'
    WHEN 4 THEN 'open'
    ELSE 'open'
  END,
  CURRENT_DATE::timestamptz + (
    CASE rn
      WHEN 1 THEN '08:00'::time
      WHEN 2 THEN '10:30'::time
      WHEN 3 THEN '14:00'::time
      WHEN 4 THEN '16:00'::time
      ELSE '17:30'::time
    END
  )::interval,
  CASE rn % 3 WHEN 0 THEN 'Lobby' WHEN 1 THEN 'Cozinha' ELSE 'Quartos' END,
  CASE rn WHEN 1 THEN 100 WHEN 2 THEN 60 ELSE 0 END,
  now() - interval '1 day'
FROM (SELECT generate_series(1, 4) AS rn) gen
CROSS JOIN LATERAL (
  SELECT id FROM checklist_templates WHERE property_id = 'hc-demo-01' LIMIT 1
) ct
ON CONFLICT (id) DO NOTHING;

-- Amanhã: 2 checklists
INSERT INTO checklist_executions (
  id, template_id, property_id, assigned_to, assigned_to_name,
  status, due_date, area, completion_percentage, created_at
)
SELECT
  'ce-tomorrow-' || lpad(rn::text, 2, '0'),
  ct.id,
  'hc-demo-01',
  'st-roberto', 'Roberto Dias',
  'open',
  (CURRENT_DATE + 1)::timestamptz + (
    CASE rn WHEN 1 THEN '07:30'::time ELSE '15:00'::time END
  )::interval,
  CASE rn WHEN 1 THEN 'Café da manhã' ELSE 'Lobby' END,
  0,
  now()
FROM (SELECT generate_series(1, 2) AS rn) gen
CROSS JOIN LATERAL (
  SELECT id FROM checklist_templates WHERE property_id = 'hc-demo-01' LIMIT 1
) ct
ON CONFLICT (id) DO NOTHING;

-- Atualiza preventive_maintenance pra ter algum next_due hoje
UPDATE preventive_maintenance
SET next_due = CURRENT_DATE::timestamptz + '13:00'::interval,
    last_done = CURRENT_DATE - 30
WHERE property_id = 'hc-demo-01'
  AND id IN (SELECT id FROM preventive_maintenance WHERE property_id = 'hc-demo-01' LIMIT 1);

-- Atualiza um maintenance_ticket pra ter created_at hoje
UPDATE maintenance_tickets
SET created_at = now() - interval '2 hours'
WHERE property_id = 'hc-demo-01'
  AND status = 'open'
  AND id IN (SELECT id FROM maintenance_tickets WHERE property_id = 'hc-demo-01' AND status = 'open' LIMIT 1);

COMMIT;
