-- Migration 101: timeline_week_summary retorna breakdown por tipo + por hora
--
-- Antes: apenas {date, total, done, overdue} por dia. Card semanal só
-- mostrava "X total" sem indicar QUE tipo de tarefas. Refeito.
--
-- Agora retorna por dia:
--   - total / done / overdue (compat com chamadas atuais)
--   - by_type: {checklist, housekeeping, maintenance, preventive}
--   - peak_hour: hora com mais entries do dia (pra heatmap mini)

BEGIN;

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
  ck AS (
    SELECT due_date::date AS day, status, EXTRACT(HOUR FROM due_date)::int AS h
      FROM checklist_executions WHERE property_id = p_property_id
       AND due_date::date BETWEEN p_start_date AND p_start_date + 6
  ),
  hk AS (
    SELECT scheduled_for AS day, status, COALESCE(EXTRACT(HOUR FROM updated_at)::int, 9) AS h
      FROM housekeeping_tasks WHERE property_id = p_property_id
       AND scheduled_for BETWEEN p_start_date AND p_start_date + 6
  ),
  mt AS (
    SELECT created_at::date AS day, status, EXTRACT(HOUR FROM created_at)::int AS h
      FROM maintenance_tickets WHERE property_id = p_property_id
       AND created_at::date BETWEEN p_start_date AND p_start_date + 6
  ),
  pv AS (
    SELECT next_due::date AS day, 'pending'::text AS status, 9 AS h
      FROM preventive_maintenance WHERE property_id = p_property_id
       AND next_due::date BETWEEN p_start_date AND p_start_date + 6
  ),
  per_day AS (
    SELECT
      d.d AS day,
      (SELECT COUNT(*) FROM ck WHERE ck.day = d.d) +
      (SELECT COUNT(*) FROM hk WHERE hk.day = d.d) +
      (SELECT COUNT(*) FROM mt WHERE mt.day = d.d) +
      (SELECT COUNT(*) FROM pv WHERE pv.day = d.d)
        AS total,
      (SELECT COUNT(*) FROM ck WHERE ck.day = d.d AND status = 'completed') +
      (SELECT COUNT(*) FROM hk WHERE hk.day = d.d AND status = 'done') +
      (SELECT COUNT(*) FROM mt WHERE mt.day = d.d AND status = 'resolved')
        AS done,
      (SELECT COUNT(*) FROM ck WHERE ck.day = d.d AND status = 'overdue')
        AS overdue,
      (SELECT COUNT(*)::int FROM ck WHERE ck.day = d.d) AS n_checklist,
      (SELECT COUNT(*)::int FROM hk WHERE hk.day = d.d) AS n_housekeeping,
      (SELECT COUNT(*)::int FROM mt WHERE mt.day = d.d) AS n_maintenance,
      (SELECT COUNT(*)::int FROM pv WHERE pv.day = d.d) AS n_preventive,
      (SELECT h FROM (
         SELECT h FROM ck WHERE ck.day = d.d
         UNION ALL SELECT h FROM hk WHERE hk.day = d.d
         UNION ALL SELECT h FROM mt WHERE mt.day = d.d
         UNION ALL SELECT h FROM pv WHERE pv.day = d.d
       ) hours
       GROUP BY h ORDER BY COUNT(*) DESC, h ASC LIMIT 1
      ) AS peak_hour,
      (SELECT array_agg(DISTINCT h ORDER BY h) FROM (
         SELECT h FROM ck WHERE ck.day = d.d
         UNION SELECT h FROM hk WHERE hk.day = d.d
         UNION SELECT h FROM mt WHERE mt.day = d.d
         UNION SELECT h FROM pv WHERE pv.day = d.d
       ) hours
      ) AS active_hours
    FROM date_range d
  )
  SELECT jsonb_build_object(
    'ok', true,
    'days', jsonb_agg(jsonb_build_object(
      'date', day,
      'total', total,
      'done', done,
      'overdue', overdue,
      'by_type', jsonb_build_object(
        'checklist',    n_checklist,
        'housekeeping', n_housekeeping,
        'maintenance',  n_maintenance,
        'preventive',   n_preventive
      ),
      'peak_hour', peak_hour,
      'active_hours', COALESCE(active_hours, ARRAY[]::int[])
    ) ORDER BY day)
  )
  INTO v_result
  FROM per_day;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION timeline_week_summary(text, date) TO authenticated;

COMMIT;
