-- Migration 090: Sprint 30 — F&B reports (sales, CMV, server performance, payment methods).
--
-- Adiciona commission_pct em profiles e 4 RPCs agregadores.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. profiles.commission_pct — % de comissão por garçom
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS commission_pct numeric(5,2) NOT NULL DEFAULT 0
    CHECK (commission_pct >= 0 AND commission_pct <= 100);

-- Default 5% pros garçons/bartender existentes
UPDATE profiles SET commission_pct = 5.00
WHERE staff_role IN ('waiter', 'bartender') AND commission_pct = 0;

-- ═══════════════════════════════════════════════════════════════════
-- 2. RPC fb_sales_report — vendas por dia + top items + horários
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_sales_report(
  p_outlet_id text,
  p_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text;
  v_from date := CURRENT_DATE - (p_days - 1);
  v_to date := CURRENT_DATE;
  v_daily jsonb; v_top jsonb; v_hours jsonb;
  v_total numeric; v_orders integer; v_avg_ticket numeric;
  v_total_items integer; v_total_pax integer; v_avg_per_person numeric;
BEGIN
  SELECT property_id INTO v_property FROM fb_outlets WHERE id = p_outlet_id;
  IF v_property IS NULL OR v_property NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  -- Totais agregados
  SELECT
    COALESCE(SUM(o.total), 0)::numeric(12,2),
    COUNT(*)::integer,
    COALESCE(SUM(o.guests_count), 0)::integer
  INTO v_total, v_orders, v_total_pax
  FROM fb_orders o
  WHERE o.outlet_id = p_outlet_id
    AND o.status = 'closed'
    AND o.closed_at::date BETWEEN v_from AND v_to;

  v_avg_ticket := CASE WHEN v_orders > 0 THEN ROUND(v_total / v_orders, 2) ELSE 0 END;
  v_avg_per_person := CASE WHEN v_total_pax > 0 THEN ROUND(v_total / v_total_pax, 2) ELSE 0 END;

  SELECT COUNT(*)::integer INTO v_total_items
  FROM fb_order_items oi
  JOIN fb_orders o ON o.id = oi.order_id
  WHERE o.outlet_id = p_outlet_id AND o.status = 'closed'
    AND o.closed_at::date BETWEEN v_from AND v_to
    AND oi.status != 'cancelled';

  -- Vendas por dia (preenchendo zeros)
  SELECT jsonb_agg(jsonb_build_object(
    'date', d::date,
    'revenue', COALESCE(rev, 0),
    'orders', COALESCE(orders, 0),
    'pax', COALESCE(pax, 0)
  ) ORDER BY d::date)
  INTO v_daily
  FROM generate_series(v_from, v_to, interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(SUM(total), 0)::numeric(12,2) AS rev,
      COUNT(*)::integer AS orders,
      COALESCE(SUM(guests_count), 0)::integer AS pax
    FROM fb_orders
    WHERE outlet_id = p_outlet_id AND status = 'closed'
      AND closed_at::date = d::date
  ) day_data ON true;

  -- Top 10 items por receita
  SELECT jsonb_agg(jsonb_build_object(
    'name', name, 'qty', qty, 'revenue', revenue
  ) ORDER BY revenue DESC)
  INTO v_top
  FROM (
    SELECT oi.item_name AS name, SUM(oi.quantity)::integer AS qty,
           SUM(oi.line_total)::numeric(12,2) AS revenue
    FROM fb_order_items oi
    JOIN fb_orders o ON o.id = oi.order_id
    WHERE o.outlet_id = p_outlet_id AND o.status = 'closed'
      AND o.closed_at::date BETWEEN v_from AND v_to
      AND oi.status != 'cancelled'
    GROUP BY oi.item_name
    ORDER BY revenue DESC
    LIMIT 10
  ) t;

  -- Receita por hora do dia (médio das 24h)
  SELECT jsonb_agg(jsonb_build_object(
    'hour', hour, 'revenue', revenue, 'orders', orders
  ) ORDER BY hour)
  INTO v_hours
  FROM (
    SELECT EXTRACT(HOUR FROM o.closed_at)::integer AS hour,
           SUM(o.total)::numeric(12,2) AS revenue,
           COUNT(*)::integer AS orders
    FROM fb_orders o
    WHERE o.outlet_id = p_outlet_id AND o.status = 'closed'
      AND o.closed_at::date BETWEEN v_from AND v_to
    GROUP BY EXTRACT(HOUR FROM o.closed_at)
  ) h;

  RETURN jsonb_build_object(
    'ok', true,
    'from', v_from, 'to', v_to,
    'total_revenue', v_total,
    'total_orders', v_orders,
    'total_items', v_total_items,
    'total_pax', v_total_pax,
    'avg_ticket', v_avg_ticket,
    'avg_per_person', v_avg_per_person,
    'daily', COALESCE(v_daily, '[]'::jsonb),
    'top_items', COALESCE(v_top, '[]'::jsonb),
    'hours', COALESCE(v_hours, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fb_sales_report(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. RPC fb_cmv_report — Custo da Mercadoria Vendida + margem
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_cmv_report(
  p_outlet_id text,
  p_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text;
  v_from date := CURRENT_DATE - (p_days - 1);
  v_to date := CURRENT_DATE;
  v_revenue numeric; v_cost numeric; v_margin_pct numeric;
  v_by_category jsonb; v_low_margin jsonb;
BEGIN
  SELECT property_id INTO v_property FROM fb_outlets WHERE id = p_outlet_id;
  IF v_property IS NULL OR v_property NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT
    COALESCE(SUM(oi.line_total), 0)::numeric(14,2),
    COALESCE(SUM(COALESCE(mi.cost, 0) * oi.quantity), 0)::numeric(14,2)
  INTO v_revenue, v_cost
  FROM fb_order_items oi
  JOIN fb_orders o ON o.id = oi.order_id
  LEFT JOIN fb_menu_items mi ON mi.id = oi.menu_item_id
  WHERE o.outlet_id = p_outlet_id AND o.status = 'closed'
    AND o.closed_at::date BETWEEN v_from AND v_to
    AND oi.status != 'cancelled';

  v_margin_pct := CASE WHEN v_revenue > 0
    THEN ROUND(((v_revenue - v_cost) / v_revenue * 100), 1) ELSE 0 END;

  -- CMV por categoria
  SELECT jsonb_agg(jsonb_build_object(
    'category', category, 'revenue', revenue, 'cost', cost, 'margin_pct', margin_pct
  ) ORDER BY revenue DESC)
  INTO v_by_category
  FROM (
    SELECT
      c.name AS category,
      SUM(oi.line_total)::numeric(12,2) AS revenue,
      SUM(COALESCE(mi.cost, 0) * oi.quantity)::numeric(12,2) AS cost,
      CASE WHEN SUM(oi.line_total) > 0 THEN
        ROUND(((SUM(oi.line_total) - SUM(COALESCE(mi.cost, 0) * oi.quantity)) / SUM(oi.line_total) * 100)::numeric, 1)
      ELSE 0 END AS margin_pct
    FROM fb_order_items oi
    JOIN fb_orders o ON o.id = oi.order_id
    LEFT JOIN fb_menu_items mi ON mi.id = oi.menu_item_id
    LEFT JOIN fb_categories c ON c.id = mi.category_id
    WHERE o.outlet_id = p_outlet_id AND o.status = 'closed'
      AND o.closed_at::date BETWEEN v_from AND v_to
      AND oi.status != 'cancelled'
    GROUP BY c.name
  ) sub;

  -- Top 5 itens com margem mais baixa (alvos pra ajuste de preço/custo)
  SELECT jsonb_agg(jsonb_build_object(
    'name', name, 'revenue', revenue, 'cost', cost, 'margin_pct', margin_pct, 'qty', qty
  ) ORDER BY margin_pct ASC)
  INTO v_low_margin
  FROM (
    SELECT
      oi.item_name AS name,
      SUM(oi.line_total)::numeric(12,2) AS revenue,
      SUM(COALESCE(mi.cost, 0) * oi.quantity)::numeric(12,2) AS cost,
      CASE WHEN SUM(oi.line_total) > 0 THEN
        ROUND(((SUM(oi.line_total) - SUM(COALESCE(mi.cost, 0) * oi.quantity)) / SUM(oi.line_total) * 100)::numeric, 1)
      ELSE 0 END AS margin_pct,
      SUM(oi.quantity)::integer AS qty
    FROM fb_order_items oi
    JOIN fb_orders o ON o.id = oi.order_id
    LEFT JOIN fb_menu_items mi ON mi.id = oi.menu_item_id
    WHERE o.outlet_id = p_outlet_id AND o.status = 'closed'
      AND o.closed_at::date BETWEEN v_from AND v_to
      AND oi.status != 'cancelled'
      AND mi.cost IS NOT NULL AND mi.cost > 0
    GROUP BY oi.item_name
    HAVING SUM(oi.line_total) > 0
    ORDER BY margin_pct ASC
    LIMIT 5
  ) lm;

  RETURN jsonb_build_object(
    'ok', true,
    'from', v_from, 'to', v_to,
    'revenue', v_revenue,
    'cost', v_cost,
    'gross_profit', v_revenue - v_cost,
    'margin_pct', v_margin_pct,
    'by_category', COALESCE(v_by_category, '[]'::jsonb),
    'low_margin_items', COALESCE(v_low_margin, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fb_cmv_report(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. RPC fb_server_performance — vendas + comissão por garçom
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_server_performance(
  p_outlet_id text,
  p_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text;
  v_from date := CURRENT_DATE - (p_days - 1);
  v_to date := CURRENT_DATE;
  v_servers jsonb;
BEGIN
  SELECT property_id INTO v_property FROM fb_outlets WHERE id = p_outlet_id;
  IF v_property IS NULL OR v_property NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'staff_role', staff_role,
    'commission_pct', commission_pct,
    'orders', orders, 'revenue', revenue,
    'avg_ticket', avg_ticket, 'pax', pax,
    'commission_amount', commission_amount
  ) ORDER BY revenue DESC)
  INTO v_servers
  FROM (
    SELECT
      p.id, p.name, p.staff_role, p.commission_pct,
      COUNT(o.id)::integer AS orders,
      COALESCE(SUM(o.total), 0)::numeric(12,2) AS revenue,
      CASE WHEN COUNT(o.id) > 0
        THEN ROUND(COALESCE(SUM(o.total), 0) / COUNT(o.id), 2)
        ELSE 0 END AS avg_ticket,
      COALESCE(SUM(o.guests_count), 0)::integer AS pax,
      ROUND((COALESCE(SUM(o.total), 0) * p.commission_pct / 100)::numeric, 2) AS commission_amount
    FROM profiles p
    LEFT JOIN fb_orders o ON o.server_id = p.id
      AND o.outlet_id = p_outlet_id
      AND o.status = 'closed'
      AND o.closed_at::date BETWEEN v_from AND v_to
    WHERE p.staff_role IN ('waiter','bartender')
      AND p.property_id = v_property
    GROUP BY p.id, p.name, p.staff_role, p.commission_pct
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'from', v_from, 'to', v_to,
    'servers', COALESCE(v_servers, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fb_server_performance(text, integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 5. RPC fb_payment_methods_report — distribuição por método
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fb_payment_methods_report(
  p_outlet_id text,
  p_days integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_property text;
  v_from date := CURRENT_DATE - (p_days - 1);
  v_to date := CURRENT_DATE;
  v_total numeric;
  v_methods jsonb;
BEGIN
  SELECT property_id INTO v_property FROM fb_outlets WHERE id = p_outlet_id;
  IF v_property IS NULL OR v_property NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;

  SELECT COALESCE(SUM(amount), 0)::numeric(12,2) INTO v_total
  FROM fb_order_payments pay
  JOIN fb_orders o ON o.id = pay.order_id
  WHERE o.outlet_id = p_outlet_id
    AND pay.paid_at::date BETWEEN v_from AND v_to;

  SELECT jsonb_agg(jsonb_build_object(
    'method', method, 'amount', amount, 'count', count,
    'pct', CASE WHEN v_total > 0 THEN ROUND((amount / v_total * 100)::numeric, 1) ELSE 0 END
  ) ORDER BY amount DESC)
  INTO v_methods
  FROM (
    SELECT pay.method, SUM(pay.amount)::numeric(12,2) AS amount, COUNT(*)::integer AS count
    FROM fb_order_payments pay
    JOIN fb_orders o ON o.id = pay.order_id
    WHERE o.outlet_id = p_outlet_id
      AND pay.paid_at::date BETWEEN v_from AND v_to
    GROUP BY pay.method
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'from', v_from, 'to', v_to,
    'total', v_total,
    'methods', COALESCE(v_methods, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION fb_payment_methods_report(text, integer) TO authenticated;

COMMIT;
