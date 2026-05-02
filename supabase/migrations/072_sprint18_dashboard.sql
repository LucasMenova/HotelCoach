-- Migration 072: Sprint 18 — Manager Dashboard.
--
-- A página /manager (rota raiz) era um misto de useData() mock + alguns
-- KPIs reais (PmsKpis). Para fechar o loop de tudo que construímos
-- (Sprint 14 housekeeping + 15 yield/policies + 16 CRM + 17 campaigns
-- + 069 seed massivo), criamos UMA RPC que devolve em 1 chamada todos
-- os KPIs cross-módulo + alertas operacionais.
--
-- Vantagens:
--   1. Single round-trip → dashboard renderiza rápido
--   2. Lógica de "alerta" (overbooking, vencidas, low stock) centralizada
--      no DB — não precisa cada componente do front replicar
--   3. Fácil de evoluir (adicionar bloco novo = mexe SÓ aqui)

BEGIN;

DROP FUNCTION IF EXISTS manager_dashboard_v2(text);

CREATE OR REPLACE FUNCTION manager_dashboard_v2(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := CURRENT_DATE;
  v_tomorrow date := CURRENT_DATE + 1;
  v_month_start date := date_trunc('month', v_today);
  v_last_month_start date := date_trunc('month', v_today - interval '1 month');
  v_curr_month integer := EXTRACT(MONTH FROM v_today)::integer;

  -- Today block
  v_arrivals_count        integer;
  v_arrivals_late         integer;
  v_departures_count      integer;
  v_departures_unpaid     integer;
  v_departures_unpaid_val numeric;
  v_in_house_count        integer;
  v_total_rooms           integer;

  -- Occupancy
  v_occ_today    numeric;
  v_occ_tomorrow numeric;
  v_occ_week_avg numeric;

  -- Revenue
  v_revenue_mtd        numeric;
  v_revenue_last_mtd   numeric;

  -- Finance
  v_pending_approvals_count integer;
  v_pending_approvals_value numeric;
  v_overdue_invoices_count  integer;
  v_overdue_invoices_value  numeric;
  v_cash_balance            numeric;

  -- Operations
  v_housekeeping_pending integer;
  v_maintenance_urgent   integer;
  v_lost_found_pending   integer;
  v_low_stock            integer;

  -- CRM
  v_vips_total       integer;
  v_dormant_total    integer;
  v_birthday_month   integer;

  -- Marketing
  v_campaigns_active integer;
  v_campaigns_sent_30d integer;
  v_reach_30d        integer;

  -- Yield
  v_yield_recent_applied integer;

  -- Alerts (montado no fim)
  v_alerts jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- ─── Today ─────────────────────────────────────────────
  SELECT COUNT(DISTINCT r.id), COUNT(DISTINCT r.id) FILTER (WHERE ri.check_in_date < v_today)
  INTO v_arrivals_count, v_arrivals_late
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  WHERE r.property_id = p_property_id
    AND r.status IN ('tentative', 'confirmed')
    AND ri.check_in_date <= v_today
    AND ri.check_out_date > v_today;

  SELECT COUNT(DISTINCT r.id),
         COUNT(DISTINCT r.id) FILTER (WHERE COALESCE(f.balance, 0) > 0),
         COALESCE(SUM(CASE WHEN COALESCE(f.balance, 0) > 0 THEN f.balance ELSE 0 END), 0)
  INTO v_departures_count, v_departures_unpaid, v_departures_unpaid_val
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  LEFT JOIN folios f ON f.reservation_id = r.id AND f.status = 'open'
  WHERE r.property_id = p_property_id
    AND r.status = 'checked_in'
    AND ri.check_out_date = v_today;

  SELECT COUNT(DISTINCT r.id) INTO v_in_house_count
  FROM reservations r
  JOIN reservation_items ri ON ri.reservation_id = r.id
  WHERE r.property_id = p_property_id
    AND r.status = 'checked_in'
    AND ri.check_in_date <= v_today
    AND ri.check_out_date > v_today;

  SELECT COUNT(*) INTO v_total_rooms
  FROM rooms WHERE property_id = p_property_id AND active = true;

  -- ─── Occupancy ───────────────────────────────────────────
  IF v_total_rooms > 0 THEN
    SELECT ROUND((COUNT(*)::numeric / v_total_rooms * 100), 1) INTO v_occ_today
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = p_property_id
      AND r.status IN ('confirmed', 'checked_in')
      AND ri.check_in_date <= v_today
      AND ri.check_out_date > v_today;

    SELECT ROUND((COUNT(*)::numeric / v_total_rooms * 100), 1) INTO v_occ_tomorrow
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = p_property_id
      AND r.status IN ('confirmed', 'checked_in')
      AND ri.check_in_date <= v_tomorrow
      AND ri.check_out_date > v_tomorrow;

    SELECT ROUND(AVG(daily_pct), 1) INTO v_occ_week_avg
    FROM (
      SELECT (COUNT(*) * 100.0 / v_total_rooms) AS daily_pct
      FROM generate_series(v_today, v_today + 6, interval '1 day') d
      LEFT JOIN reservation_items ri
        ON ri.property_id = p_property_id
       AND ri.check_in_date <= d::date
       AND ri.check_out_date > d::date
      LEFT JOIN reservations r
        ON r.id = ri.reservation_id
       AND r.status IN ('confirmed', 'checked_in')
      WHERE r.id IS NOT NULL OR ri.id IS NULL
      GROUP BY d
    ) weekly;
  ELSE
    v_occ_today := 0; v_occ_tomorrow := 0; v_occ_week_avg := 0;
  END IF;

  -- ─── Revenue ─────────────────────────────────────────────
  SELECT COALESCE(SUM(r.total_amount), 0) INTO v_revenue_mtd
  FROM reservations r
  WHERE r.property_id = p_property_id
    AND r.status IN ('checked_out', 'checked_in')
    AND r.created_at >= v_month_start;

  SELECT COALESCE(SUM(r.total_amount), 0) INTO v_revenue_last_mtd
  FROM reservations r
  WHERE r.property_id = p_property_id
    AND r.status IN ('checked_out')
    AND r.created_at >= v_last_month_start
    AND r.created_at < v_last_month_start + (v_today - v_month_start);

  -- ─── Finance ─────────────────────────────────────────────
  SELECT COUNT(*), COALESCE(SUM(amount), 0)
  INTO v_pending_approvals_count, v_pending_approvals_value
  FROM purchase_approvals
  WHERE property_id = p_property_id AND status = 'pending';

  SELECT COUNT(*), COALESCE(SUM(total_amount - paid_amount), 0)
  INTO v_overdue_invoices_count, v_overdue_invoices_value
  FROM corporate_invoices
  WHERE property_id = p_property_id
    AND status IN ('open', 'partial', 'overdue')
    AND due_date < v_today;

  -- Cash balance: sessões abertas (expected_amount = sum em caixa esperado)
  SELECT COALESCE(SUM(COALESCE(expected_amount, opening_amount, 0)), 0) INTO v_cash_balance
  FROM cashier_sessions
  WHERE property_id = p_property_id AND status = 'open';

  -- ─── Operations ──────────────────────────────────────────
  SELECT COUNT(*) INTO v_housekeeping_pending
  FROM housekeeping_tasks
  WHERE property_id = p_property_id
    AND status IN ('pending', 'in_progress')
    AND scheduled_for <= v_today;

  SELECT COUNT(*) INTO v_maintenance_urgent
  FROM maintenance_tickets
  WHERE property_id = p_property_id
    AND status NOT IN ('resolved')
    AND priority IN ('high', 'urgent');

  SELECT COUNT(*) INTO v_lost_found_pending
  FROM lost_and_found
  WHERE property_id = p_property_id
    AND status = 'found'
    AND found_at < now() - interval '7 days';

  SELECT COUNT(*) INTO v_low_stock
  FROM inventory_items
  WHERE property_id = p_property_id
    AND current_quantity <= minimum_threshold;

  -- ─── CRM ─────────────────────────────────────────────────
  WITH stays AS (
    SELECT g.id, g.loyalty_tier, g.date_of_birth,
           COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
           COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0) AS ltv,
           MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
    FROM hotel_guests g
    LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = p_property_id
    LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE g.property_id = p_property_id
    GROUP BY g.id
  )
  SELECT
    COUNT(*) FILTER (WHERE loyalty_tier = 'vip' OR stays_count >= 5 OR ltv >= 10000),
    COUNT(*) FILTER (WHERE stays_count >= 1 AND last_stay IS NOT NULL AND last_stay < v_today - 180),
    COUNT(*) FILTER (WHERE date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM date_of_birth)::integer = v_curr_month)
  INTO v_vips_total, v_dormant_total, v_birthday_month
  FROM stays;

  -- ─── Marketing ───────────────────────────────────────────
  SELECT
    COUNT(*) FILTER (WHERE status IN ('scheduled', 'sending')),
    COUNT(*) FILTER (WHERE status = 'sent' AND sent_at >= v_today - 30),
    COALESCE(SUM(sent_count) FILTER (WHERE status = 'sent' AND sent_at >= v_today - 30), 0)
  INTO v_campaigns_active, v_campaigns_sent_30d, v_reach_30d
  FROM marketing_campaigns
  WHERE property_id = p_property_id;

  -- ─── Yield ───────────────────────────────────────────────
  SELECT COUNT(*) INTO v_yield_recent_applied
  FROM rate_suggestion_log
  WHERE property_id = p_property_id
    AND decision = 'applied'
    AND decided_at >= v_today - 7;

  -- ─── Alerts ──────────────────────────────────────────────
  IF v_arrivals_late > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'high',
      'kind', 'late_arrivals',
      'message', v_arrivals_late || ' chegada' || CASE WHEN v_arrivals_late > 1 THEN 's' ELSE '' END || ' atrasada' || CASE WHEN v_arrivals_late > 1 THEN 's' ELSE '' END,
      'link', '/manager/today'
    );
  END IF;

  IF v_departures_unpaid > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'high',
      'kind', 'unpaid_departures',
      'message', v_departures_unpaid || ' saída' || CASE WHEN v_departures_unpaid > 1 THEN 's' ELSE '' END || ' com saldo aberto · R$ ' || trim(to_char(v_departures_unpaid_val, '999G999G990D00')),
      'link', '/manager/today'
    );
  END IF;

  IF v_overdue_invoices_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'medium',
      'kind', 'overdue_invoices',
      'message', v_overdue_invoices_count || ' fatura' || CASE WHEN v_overdue_invoices_count > 1 THEN 's' ELSE '' END || ' vencida' || CASE WHEN v_overdue_invoices_count > 1 THEN 's' ELSE '' END || ' · R$ ' || trim(to_char(v_overdue_invoices_value, '999G999G990D00')),
      'link', '/manager/corporate'
    );
  END IF;

  IF v_pending_approvals_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'medium',
      'kind', 'pending_approvals',
      'message', v_pending_approvals_count || ' aprovaç' || CASE WHEN v_pending_approvals_count > 1 THEN 'ões' ELSE 'ão' END || ' pendente' || CASE WHEN v_pending_approvals_count > 1 THEN 's' ELSE '' END,
      'link', '/manager/financial'
    );
  END IF;

  IF v_maintenance_urgent > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'high',
      'kind', 'urgent_maintenance',
      'message', v_maintenance_urgent || ' chamado' || CASE WHEN v_maintenance_urgent > 1 THEN 's' ELSE '' END || ' urgente' || CASE WHEN v_maintenance_urgent > 1 THEN 's' ELSE '' END || ' de manutenção',
      'link', '/manager/maintenance'
    );
  END IF;

  IF v_lost_found_pending > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'low',
      'kind', 'lost_found_pending',
      'message', v_lost_found_pending || CASE WHEN v_lost_found_pending > 1 THEN ' itens achados' ELSE ' item achado' END || CASE WHEN v_lost_found_pending > 1 THEN 's' ELSE '' END || ' há mais de 7 dias',
      'link', '/manager/lost-found'
    );
  END IF;

  IF v_low_stock > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'medium',
      'kind', 'low_stock',
      'message', v_low_stock || CASE WHEN v_low_stock > 1 THEN ' itens' ELSE ' item' END || ' com estoque baixo',
      'link', '/manager/inventory'
    );
  END IF;

  IF v_birthday_month > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'severity', 'info',
      'kind', 'birthday_opportunity',
      'message', v_birthday_month || ' hóspede' || CASE WHEN v_birthday_month > 1 THEN 's' ELSE '' END || ' faz aniversário neste mês — boa oportunidade de campanha',
      'link', '/manager/campaigns'
    );
  END IF;

  -- ─── Output ──────────────────────────────────────────────
  RETURN jsonb_build_object(
    'ok', true,
    'today', jsonb_build_object(
      'arrivals',         COALESCE(v_arrivals_count, 0),
      'arrivals_late',    COALESCE(v_arrivals_late, 0),
      'departures',       COALESCE(v_departures_count, 0),
      'departures_unpaid', COALESCE(v_departures_unpaid, 0),
      'departures_unpaid_value', COALESCE(v_departures_unpaid_val, 0),
      'in_house',         COALESCE(v_in_house_count, 0),
      'total_rooms',      COALESCE(v_total_rooms, 0)
    ),
    'occupancy', jsonb_build_object(
      'today_pct',    COALESCE(v_occ_today, 0),
      'tomorrow_pct', COALESCE(v_occ_tomorrow, 0),
      'week_avg_pct', COALESCE(v_occ_week_avg, 0)
    ),
    'revenue', jsonb_build_object(
      'mtd',                  COALESCE(v_revenue_mtd, 0),
      'last_mtd_same_period', COALESCE(v_revenue_last_mtd, 0),
      'vs_last_pct',          CASE WHEN COALESCE(v_revenue_last_mtd, 0) > 0
                               THEN ROUND(((v_revenue_mtd - v_revenue_last_mtd) / v_revenue_last_mtd * 100), 1)
                               ELSE 0 END
    ),
    'finance', jsonb_build_object(
      'pending_approvals_count', COALESCE(v_pending_approvals_count, 0),
      'pending_approvals_value', COALESCE(v_pending_approvals_value, 0),
      'overdue_invoices_count',  COALESCE(v_overdue_invoices_count, 0),
      'overdue_invoices_value',  COALESCE(v_overdue_invoices_value, 0),
      'cash_balance',            COALESCE(v_cash_balance, 0)
    ),
    'operations', jsonb_build_object(
      'housekeeping_pending', COALESCE(v_housekeeping_pending, 0),
      'maintenance_urgent',   COALESCE(v_maintenance_urgent, 0),
      'lost_found_pending',   COALESCE(v_lost_found_pending, 0),
      'low_stock',            COALESCE(v_low_stock, 0)
    ),
    'crm', jsonb_build_object(
      'vips_total',     COALESCE(v_vips_total, 0),
      'dormant_total',  COALESCE(v_dormant_total, 0),
      'birthday_month', COALESCE(v_birthday_month, 0)
    ),
    'marketing', jsonb_build_object(
      'campaigns_active',   COALESCE(v_campaigns_active, 0),
      'campaigns_sent_30d', COALESCE(v_campaigns_sent_30d, 0),
      'reach_30d',          COALESCE(v_reach_30d, 0)
    ),
    'yield', jsonb_build_object(
      'recent_applied_7d', COALESCE(v_yield_recent_applied, 0)
    ),
    'alerts', v_alerts
  );
END;
$$;

GRANT EXECUTE ON FUNCTION manager_dashboard_v2(text) TO authenticated;

COMMIT;
