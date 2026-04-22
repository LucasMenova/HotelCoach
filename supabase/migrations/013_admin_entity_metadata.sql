-- Migration 013: Entity metadata + schema discovery RPCs for the admin.
--
-- What this adds:
--   1. COMMENT ON TABLE for every public table with a JSON blob carrying
--      { domain, label, icon, description, display_fields, order_by, pii }.
--      The admin reads these via admin_list_entities() to auto-build the
--      /entities index + grid configuration.
--   2. admin_list_entities()  — lists all public tables that have a
--      comment + parses the JSON + attaches a row-count estimate.
--   3. admin_entity_schema(p_table) — returns column names, types,
--      nullability and primary-key flags. Used to render the grid
--      headers when no display_fields override is declared.
--
-- Conventions for the JSON blob:
--   domain         finance | operations | wellness | people | platform
--   label          human-friendly Portuguese label
--   icon           Lucide icon name (PascalCase) — resolved client-side
--   description    1-sentence "what lives in this table"
--   display_fields ordered array of columns for the default grid
--   order_by       default sort ('created_at desc' if omitted)
--   pii            true for tables that may contain personal data;
--                  UI shows a caution badge and masks fields in exports
--
-- This migration is idempotent — re-running just rewrites COMMENTs.

BEGIN;

-- ─── Properties + identity ───────────────────────────────────────────

COMMENT ON TABLE public.properties IS
$${"domain":"platform","label":"Propriedades","icon":"Building2","description":"Cadastro de residências gerenciadas pelo Casa Coach.","display_fields":["id","name","location","type","status","bedrooms","bathrooms"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.profiles IS
$${"domain":"people","label":"Perfis","icon":"UserRound","description":"Contas de usuário (owner, manager, staff, admin).","display_fields":["name","email","role","is_admin","active","property_id"],"order_by":"created_at desc","pii":true}$$;

COMMENT ON TABLE public.staff_members IS
$${"domain":"people","label":"Equipe","icon":"Users","description":"Dados operacionais da equipe por propriedade.","display_fields":["id","property_id","on_duty","tasks_today","tasks_completed"]}$$;

COMMENT ON TABLE public.property_memberships IS
$${"domain":"people","label":"Memberships","icon":"KeyRound","description":"Vínculo entre auth user e propriedades — governa acesso.","display_fields":["auth_user_id","property_id","role","created_at"],"order_by":"created_at desc"}$$;

-- ─── Finance ─────────────────────────────────────────────────────────

COMMENT ON TABLE public.suppliers IS
$${"domain":"finance","label":"Fornecedores","icon":"Store","description":"Prestadores de serviço e lojas com histórico de compras.","display_fields":["name","service_type","phone","rating","total_spent","property_id"],"order_by":"total_spent desc"}$$;

COMMENT ON TABLE public.expenses IS
$${"domain":"finance","label":"Despesas","icon":"Receipt","description":"Lançamentos financeiros operacionais e CAPEX.","display_fields":["date","amount","category","description","status","property_id"],"order_by":"date desc"}$$;

COMMENT ON TABLE public.purchase_approvals IS
$${"domain":"finance","label":"Aprovações","icon":"BadgeCheck","description":"Pedidos de compra aguardando aprovação do owner.","display_fields":["title","amount","status","requested_by","property_id","created_at"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.capex_projects IS
$${"domain":"finance","label":"Projetos CAPEX","icon":"HardHat","description":"Investimentos estruturais de longo prazo por propriedade.","display_fields":["name","status","budget","spent","start_date","property_id"],"order_by":"start_date desc"}$$;

COMMENT ON TABLE public.capex_provisions IS
$${"domain":"finance","label":"Provisões CAPEX","icon":"PiggyBank","description":"Reservas mensais para investimentos futuros.","display_fields":["property_id","year","month","category","amount"],"order_by":"year desc, month desc"}$$;

COMMENT ON TABLE public.monthly_budgets IS
$${"domain":"finance","label":"Orçamentos mensais","icon":"CalendarRange","description":"Teto mensal por propriedade.","display_fields":["property_id","year","month","amount"],"order_by":"year desc, month desc"}$$;

COMMENT ON TABLE public.budget_categories IS
$${"domain":"finance","label":"Categorias orçamento","icon":"Tags","description":"Quebra de orçamento por categoria dentro de cada mês.","display_fields":["monthly_budget_id","category","amount","spent"]}$$;

COMMENT ON TABLE public.annual_budgets IS
$${"domain":"finance","label":"Orçamentos anuais","icon":"Calendar","description":"Planejamento orçamentário 12 meses por propriedade.","display_fields":["property_id","year","total_planned"],"order_by":"year desc"}$$;

COMMENT ON TABLE public.annual_budget_cells IS
$${"domain":"finance","label":"Células anuais","icon":"Grid2x2","description":"Valor planejado por categoria × mês no orçamento anual.","display_fields":["annual_budget_id","category","month","amount"]}$$;

COMMENT ON TABLE public.monthly_trend IS
$${"domain":"finance","label":"Tendência mensal","icon":"TrendingUp","description":"Agregado de gastos por propriedade × mês (derivado).","display_fields":["property_id","year","month","total"],"order_by":"year desc, month desc"}$$;

COMMENT ON TABLE public.monthly_digests IS
$${"domain":"finance","label":"Digests mensais","icon":"Newspaper","description":"Resumo mensal gerado por cron no dia 1.","display_fields":["property_id","year","month","summary","generated_at"],"order_by":"generated_at desc"}$$;

-- ─── Operations ──────────────────────────────────────────────────────

COMMENT ON TABLE public.maintenance_tickets IS
$${"domain":"operations","label":"Chamados","icon":"Wrench","description":"Abertura e acompanhamento de reparos.","display_fields":["title","status","priority","assignee_id","property_id","created_at"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.preventive_maintenance IS
$${"domain":"operations","label":"Preventivas","icon":"CalendarClock","description":"Manutenções periódicas agendadas — cron abre ticket quando vencem.","display_fields":["name","category","frequency","next_due_date","property_id"],"order_by":"next_due_date asc"}$$;

COMMENT ON TABLE public.inventory_items IS
$${"domain":"operations","label":"Inventário","icon":"Package","description":"Itens em estoque com alerta de mínimo.","display_fields":["name","category","quantity","min_quantity","property_id"],"order_by":"name asc"}$$;

COMMENT ON TABLE public.deliveries IS
$${"domain":"operations","label":"Entregas","icon":"Truck","description":"Recebimentos registrados (correspondência, compras, envios).","display_fields":["description","status","received_at","property_id"],"order_by":"received_at desc"}$$;

COMMENT ON TABLE public.schedule_events IS
$${"domain":"operations","label":"Agenda","icon":"CalendarDays","description":"Eventos, compromissos e reservas.","display_fields":["title","start_time","end_time","location","property_id"],"order_by":"start_time desc"}$$;

COMMENT ON TABLE public.guests IS
$${"domain":"operations","label":"Hóspedes","icon":"UsersRound","description":"Hóspedes visitando a propriedade.","display_fields":["name","check_in","check_out","status","property_id"],"order_by":"check_in desc","pii":true}$$;

COMMENT ON TABLE public.semaphore_areas IS
$${"domain":"operations","label":"Semáforo","icon":"Gauge","description":"Estado visual das áreas (verde / amarelo / vermelho).","display_fields":["area","status","note","updated_at","property_id"],"order_by":"updated_at desc"}$$;

COMMENT ON TABLE public.resident_preferences IS
$${"domain":"operations","label":"Preferências","icon":"Heart","description":"Preferências de residentes (clima, comida, temperatura).","display_fields":["profile_id","category","key","value"],"pii":true}$$;

COMMENT ON TABLE public.documents IS
$${"domain":"operations","label":"Documentos","icon":"FileText","description":"Documentos anexados à propriedade.","display_fields":["title","category","uploaded_at","property_id"],"order_by":"uploaded_at desc"}$$;

COMMENT ON TABLE public.protocols IS
$${"domain":"operations","label":"Protocolos","icon":"BookOpen","description":"Procedimentos operacionais padronizados.","display_fields":["title","category","updated_at","property_id"],"order_by":"updated_at desc"}$$;

COMMENT ON TABLE public.daily_menus IS
$${"domain":"operations","label":"Cardápios","icon":"UtensilsCrossed","description":"Menu do dia por refeição.","display_fields":["date","meal","items","property_id"],"order_by":"date desc"}$$;

COMMENT ON TABLE public.shopping_items IS
$${"domain":"operations","label":"Lista de compras","icon":"ShoppingCart","description":"Itens a comprar sinalizados pelos residentes/staff.","display_fields":["name","quantity","status","property_id","created_at"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.occupancy_log IS
$${"domain":"operations","label":"Ocupação","icon":"Bed","description":"Registro diário de ocupação da propriedade.","display_fields":["property_id","date","occupants","notes"],"order_by":"date desc"}$$;

COMMENT ON TABLE public.checklist_templates IS
$${"domain":"operations","label":"Templates checklist","icon":"ListChecks","description":"Templates reutilizáveis de checklist.","display_fields":["name","category","frequency","property_id"],"order_by":"name asc"}$$;

COMMENT ON TABLE public.checklist_items IS
$${"domain":"operations","label":"Itens de checklist","icon":"ListTodo","description":"Itens dentro de um template de checklist.","display_fields":["template_id","order_index","label","required"]}$$;

COMMENT ON TABLE public.checklist_executions IS
$${"domain":"operations","label":"Execuções","icon":"ClipboardCheck","description":"Cada execução concreta de um checklist.","display_fields":["template_id","executed_by","status","started_at","completed_at","property_id"],"order_by":"started_at desc"}$$;

COMMENT ON TABLE public.checklist_item_executions IS
$${"domain":"operations","label":"Itens executados","icon":"Check","description":"Estado por item dentro de uma execução.","display_fields":["execution_id","item_id","checked","note","checked_at"]}$$;

-- ─── Wellness ────────────────────────────────────────────────────────

COMMENT ON TABLE public.wellness_sessions IS
$${"domain":"wellness","label":"Sessões","icon":"Dumbbell","description":"Sessões de treino registradas (manual ou via Technogym).","display_fields":["profile_id","started_at","duration_minutes","type","calories","property_id"],"order_by":"started_at desc"}$$;

COMMENT ON TABLE public.gym_equipment IS
$${"domain":"wellness","label":"Equipamentos","icon":"Activity","description":"Equipamentos da academia + estado de manutenção.","display_fields":["name","category","status","last_maintenance","property_id"],"order_by":"name asc"}$$;

COMMENT ON TABLE public.wellness_automations IS
$${"domain":"wellness","label":"Automações","icon":"Zap","description":"Regras de automação silenciosa pós-sessão.","display_fields":["name","trigger","action","enabled","property_id"]}$$;

COMMENT ON TABLE public.wellness_automation_logs IS
$${"domain":"wellness","label":"Logs automação","icon":"ScrollText","description":"Execuções de automações com resultado.","display_fields":["automation_id","session_id","status","ran_at"],"order_by":"ran_at desc"}$$;

-- ─── Platform ────────────────────────────────────────────────────────

COMMENT ON TABLE public.event_log IS
$${"domain":"platform","label":"Event log","icon":"Activity","description":"Audit trail cross-serviço — imutável, append-only.","display_fields":["created_at","event_type","source_service","actor_role","entity_type","property_id"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.notifications IS
$${"domain":"platform","label":"Notificações","icon":"Bell","description":"Notificações disparadas para usuários (push, email, in-app).","display_fields":["recipient_id","channel","status","subject","created_at"],"order_by":"created_at desc"}$$;

COMMENT ON TABLE public.staff_performance IS
$${"domain":"people","label":"Performance","icon":"BarChart3","description":"Métricas agregadas de performance por staff.","display_fields":["staff_id","period","tickets_closed","avg_resolution_hours","rating"],"order_by":"period desc"}$$;

COMMENT ON TABLE public.app_config IS
$${"domain":"platform","label":"Configuração","icon":"Settings","description":"Key-value interno do app (ex: lista de admins).","display_fields":["key","value","updated_at"]}$$;

COMMENT ON TABLE public.impersonation_sessions IS
$${"domain":"platform","label":"Impersonações","icon":"UserCog","description":"Trilha de auditoria para impersonação de usuários pelo admin.","display_fields":["admin_user_id","target_user_id","started_at","ended_at","reason"],"order_by":"started_at desc","pii":true}$$;

-- ─── admin_list_entities() ───────────────────────────────────────────
-- Returns every public table that carries a COMMENT ON TABLE, parses
-- the JSON metadata and attaches an approximate row count from
-- pg_stat_user_tables.reltuples (fast, no table scan).

CREATE OR REPLACE FUNCTION public.admin_list_entities()
RETURNS TABLE(
  table_name          text,
  metadata            jsonb,
  row_count_estimate  bigint,
  total_bytes         bigint
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT
    c.relname::text AS table_name,
    CASE
      WHEN d.description IS NULL THEN NULL
      WHEN d.description ~ '^\s*\{' THEN d.description::jsonb
      ELSE jsonb_build_object('description', d.description)
    END AS metadata,
    c.reltuples::bigint AS row_count_estimate,
    pg_total_relation_size(c.oid) AS total_bytes
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_description d ON d.objoid = c.oid AND d.objsubid = 0
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND d.description IS NOT NULL
  ORDER BY c.relname;
$fn$;

REVOKE ALL ON FUNCTION public.admin_list_entities() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_entities() TO authenticated, service_role;

-- ─── admin_entity_schema(p_table) ────────────────────────────────────
-- Returns the columns of a single public table with their types and
-- nullability + whether each column participates in the primary key.
-- Only public schema — we purposely do not expose auth/cron tables here.

CREATE OR REPLACE FUNCTION public.admin_entity_schema(p_table text)
RETURNS TABLE(
  column_name      text,
  data_type        text,
  is_nullable      boolean,
  column_default   text,
  ordinal_position int,
  is_primary_key   boolean
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_catalog, information_schema
AS $fn$
  WITH pk AS (
    SELECT kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON kcu.constraint_name = tc.constraint_name
     AND kcu.table_schema = tc.table_schema
     AND kcu.table_name = tc.table_name
    WHERE tc.constraint_type = 'PRIMARY KEY'
      AND tc.table_schema = 'public'
      AND tc.table_name = p_table
  )
  SELECT
    c.column_name::text,
    c.data_type::text,
    (c.is_nullable = 'YES') AS is_nullable,
    c.column_default::text,
    c.ordinal_position::int,
    (c.column_name IN (SELECT column_name FROM pk)) AS is_primary_key
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = p_table
  ORDER BY c.ordinal_position;
$fn$;

REVOKE ALL ON FUNCTION public.admin_entity_schema(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_entity_schema(text) TO authenticated, service_role;

COMMIT;
