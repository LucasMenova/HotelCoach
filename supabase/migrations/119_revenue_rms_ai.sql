-- Migration 119: Revenue v2 + IA (slug `rev`).
--
-- Cobre os itens 2.5 (Revenue v2), 3.2 (copiloto), 3.3 (MCP), 3.4
-- (briefing diário) e 3.6 (revenue copilot / Autopilot) do roadmap
-- docs/plans/paridade-concorrentes-2026-11.md.
--
--   1. Comp set e paridade
--      rev_competitors · rev_comp_rates (histórico append-only de coletas,
--      manual / CSV / provedor) · rev_parity_checks (direto × OTA) ·
--      rev_alerts (paridade, comp set, RMS).
--   2. RMS
--      rev_settings (modo manual/autopilot, estratégia, guarda-corpos) ·
--      rev_room_limits (piso e teto por tipo) · rev_calendar_events
--      (feriados BR calculados + eventos locais) · rev_rms_runs ·
--      rev_recommendations (preço por data × tipo com drivers explicados) ·
--      rev_rate_changes (trilha de auditoria, com desfazer).
--   3. IA
--      ai_threads/ai_messages (copiloto "Pergunte ao Mobius") ·
--      ai_review_replies (rascunhos de resposta a avaliações) ·
--      ai_daily_briefs (resumo diário) · ai_usage_log (governança/custos).
--      RPCs somente-leitura usadas como ferramentas do copiloto.
--   4. Distribuição para assistentes de IA (MCP)
--      mcp_endpoints (chave por hotel, hash SHA-256, rate limit) ·
--      mcp_request_log · mcp_call (autoriza + limita + executa ferramenta
--      somente-leitura; chamado pela rota /api/mcp/[propertyId]).
--
-- Segurança: todas as tabelas com RLS; leitura por membership; escrita
-- só por RPC SECURITY DEFINER com checagem de papel. Funções `_rev_*` e
-- `_ai_*` são internas (sem EXECUTE para anon/authenticated).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 0. Helpers internos
-- ═══════════════════════════════════════════════════════════════════

-- Exige papel na propriedade. p_level: 'member' (owner/manager/staff) ou
-- 'manager' (owner/manager). Devolve o papel.
CREATE OR REPLACE FUNCTION _rev_require(p_property_id text, p_level text DEFAULT 'member')
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT role INTO v_role
    FROM property_memberships
   WHERE auth_user_id = auth.uid() AND property_id = p_property_id
   LIMIT 1;
  IF v_role IS NULL OR v_role = 'guest'
     OR (p_level = 'manager' AND v_role NOT IN ('owner', 'manager')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END;
$$;

CREATE OR REPLACE FUNCTION _rev_actor_profile()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

-- Domingo de Páscoa (algoritmo gregoriano anônimo / Meeus).
CREATE OR REPLACE FUNCTION _rev_easter(p_year integer)
RETURNS date
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  a int := p_year % 19;
  b int := p_year / 100;
  c int := p_year % 100;
  d int := b / 4;
  e int := b % 4;
  f int := (b + 8) / 25;
  g int := (b - f + 1) / 3;
  h int := (19 * a + b - d - g + 15) % 30;
  i int := c / 4;
  k int := c % 4;
  l int := (32 + 2 * e + 2 * i - h - k) % 7;
  m int := (a + 11 * h + 22 * l) / 451;
  mon int := (h + l - 7 * m + 114) / 31;
  dy int := ((h + l - 7 * m + 114) % 31) + 1;
BEGIN
  RETURN make_date(p_year, mon, dy);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Tabelas · Revenue
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS rev_settings (
  property_id              text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  mode                     text NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'autopilot')),
  strategy                 text NOT NULL DEFAULT 'moderada'
                             CHECK (strategy IN ('conservadora', 'moderada', 'arrojada')),
  target_occupancy         numeric(5,2) NOT NULL DEFAULT 78 CHECK (target_occupancy BETWEEN 30 AND 100),
  max_change_pct           numeric(5,2) NOT NULL DEFAULT 20 CHECK (max_change_pct BETWEEN 1 AND 60),
  autopilot_max_change_pct numeric(5,2) NOT NULL DEFAULT 8 CHECK (autopilot_max_change_pct BETWEEN 1 AND 30),
  autopilot_min_days_out   integer NOT NULL DEFAULT 2 CHECK (autopilot_min_days_out BETWEEN 0 AND 60),
  autopilot_max_per_run    integer NOT NULL DEFAULT 30 CHECK (autopilot_max_per_run BETWEEN 1 AND 500),
  autopilot_min_confidence numeric(3,2) NOT NULL DEFAULT 0.60 CHECK (autopilot_min_confidence BETWEEN 0 AND 1),
  parity_tolerance_pct     numeric(5,2) NOT NULL DEFAULT 2 CHECK (parity_tolerance_pct BETWEEN 0 AND 20),
  rounding                 integer NOT NULL DEFAULT 5 CHECK (rounding IN (1, 5, 10)),
  horizon_days             integer NOT NULL DEFAULT 30 CHECK (horizon_days BETWEEN 7 AND 90),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  updated_by               text
);

CREATE TABLE IF NOT EXISTS rev_room_limits (
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id  text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  floor_price   numeric(12,2) NOT NULL CHECK (floor_price > 0),
  ceiling_price numeric(12,2) NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, room_type_id),
  CHECK (ceiling_price >= floor_price)
);

CREATE TABLE IF NOT EXISTS rev_competitors (
  id            text PRIMARY KEY DEFAULT 'cmp_' || replace(gen_random_uuid()::text, '-', ''),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
  url           text,
  stars         smallint CHECK (stars BETWEEN 1 AND 5),
  distance_km   numeric(6,2) CHECK (distance_km >= 0),
  room_category text,
  weight        numeric(4,2) NOT NULL DEFAULT 1 CHECK (weight > 0 AND weight <= 5),
  active        boolean NOT NULL DEFAULT true,
  notes         text,
  external_ref  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, name)
);

CREATE TABLE IF NOT EXISTS rev_comp_rates (
  id            text PRIMARY KEY DEFAULT 'crt_' || replace(gen_random_uuid()::text, '-', ''),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  competitor_id text NOT NULL REFERENCES rev_competitors(id) ON DELETE CASCADE,
  stay_date     date NOT NULL,
  price         numeric(12,2) CHECK (price IS NULL OR price > 0),
  is_sold_out   boolean NOT NULL DEFAULT false,
  channel       text NOT NULL DEFAULT 'booking_com' CHECK (channel IN (
                  'booking_com', 'expedia', 'decolar', 'airbnb', 'agoda', 'hoteis_com', 'google', 'site', 'other')),
  room_category text,
  los           integer NOT NULL DEFAULT 1 CHECK (los BETWEEN 1 AND 30),
  currency      text NOT NULL DEFAULT 'BRL',
  source        text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv', 'provider', 'seed')),
  collected_at  timestamptz NOT NULL DEFAULT now(),
  collected_by  text,
  CHECK (is_sold_out OR price IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_rev_comp_rates_prop_date ON rev_comp_rates (property_id, stay_date);
CREATE INDEX IF NOT EXISTS idx_rev_comp_rates_latest ON rev_comp_rates (competitor_id, stay_date, collected_at DESC);

CREATE TABLE IF NOT EXISTS rev_parity_checks (
  id            text PRIMARY KEY DEFAULT 'par_' || replace(gen_random_uuid()::text, '-', ''),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  stay_date     date NOT NULL,
  room_type_id  text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN (
                  'booking_com', 'expedia', 'decolar', 'airbnb', 'agoda', 'hoteis_com', 'google', 'other')),
  ota_price     numeric(12,2) NOT NULL CHECK (ota_price > 0),
  direct_price  numeric(12,2) NOT NULL CHECK (direct_price > 0),
  diff_pct      numeric(7,2) NOT NULL,
  status        text NOT NULL CHECK (status IN ('ok', 'undercut', 'above')),
  source        text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv', 'provider', 'seed')),
  collected_at  timestamptz NOT NULL DEFAULT now(),
  collected_by  text
);
CREATE INDEX IF NOT EXISTS idx_rev_parity_prop_date ON rev_parity_checks (property_id, stay_date, room_type_id, channel, collected_at DESC);

CREATE TABLE IF NOT EXISTS rev_alerts (
  id          text PRIMARY KEY DEFAULT 'ral_' || replace(gen_random_uuid()::text, '-', ''),
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('parity', 'compset', 'rms', 'pickup')),
  severity    text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high')),
  title       text NOT NULL,
  detail      text,
  stay_date   date,
  ref_id      text,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text
);
CREATE INDEX IF NOT EXISTS idx_rev_alerts_prop_status ON rev_alerts (property_id, status, created_at DESC);

-- property_id NULL = calendário nacional (somente-leitura para os hotéis).
CREATE TABLE IF NOT EXISTS rev_calendar_events (
  id          text PRIMARY KEY DEFAULT 'rce_' || replace(gen_random_uuid()::text, '-', ''),
  property_id text REFERENCES properties(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
  kind        text NOT NULL CHECK (kind IN (
                'feriado_nacional', 'feriado_estadual', 'feriado_municipal',
                'evento', 'alta_temporada', 'baixa_temporada')),
  date_start  date NOT NULL,
  date_end    date NOT NULL,
  impact_pct  numeric(5,2) NOT NULL DEFAULT 10 CHECK (impact_pct BETWEEN -40 AND 80),
  city        text,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  CHECK (date_end >= date_start AND date_end - date_start <= 120)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rev_calendar_events
  ON rev_calendar_events (coalesce(property_id, '*'), name, date_start);
CREATE INDEX IF NOT EXISTS idx_rev_calendar_events_dates ON rev_calendar_events (date_start, date_end);

CREATE TABLE IF NOT EXISTS rev_rms_runs (
  id                 text PRIMARY KEY DEFAULT 'rrn_' || replace(gen_random_uuid()::text, '-', ''),
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  generated_at       timestamptz NOT NULL DEFAULT now(),
  horizon_days       integer NOT NULL,
  strategy           text NOT NULL,
  mode               text NOT NULL,
  trigger            text NOT NULL CHECK (trigger IN ('manual', 'cron', 'seed')),
  recommendations    integer NOT NULL DEFAULT 0,
  changes            integer NOT NULL DEFAULT 0,
  autopilot_applied  integer NOT NULL DEFAULT 0,
  autopilot_skipped  integer NOT NULL DEFAULT 0,
  actor              text
);
CREATE INDEX IF NOT EXISTS idx_rev_rms_runs_prop ON rev_rms_runs (property_id, generated_at DESC);

CREATE TABLE IF NOT EXISTS rev_recommendations (
  id                text PRIMARY KEY DEFAULT 'rrc_' || replace(gen_random_uuid()::text, '-', ''),
  property_id       text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  run_id            text REFERENCES rev_rms_runs(id) ON DELETE SET NULL,
  stay_date         date NOT NULL,
  room_type_id      text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  current_price     numeric(12,2) NOT NULL,
  recommended_price numeric(12,2) NOT NULL,
  floor_price       numeric(12,2) NOT NULL,
  ceiling_price     numeric(12,2) NOT NULL,
  delta_pct         numeric(7,2) NOT NULL,
  action            text NOT NULL CHECK (action IN ('increase', 'decrease', 'hold')),
  confidence        numeric(3,2) NOT NULL,
  inventory         integer NOT NULL,
  otb               integer NOT NULL,
  occupancy_pct     numeric(5,1) NOT NULL,
  pickup_7d         integer NOT NULL DEFAULT 0,
  stly_otb          integer NOT NULL DEFAULT 0,
  comp_median       numeric(12,2),
  event_name        text,
  drivers           jsonb NOT NULL DEFAULT '[]'::jsonb,
  explanation       text NOT NULL,
  status            text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'applied', 'rejected', 'superseded', 'expired')),
  decided_at        timestamptz,
  decided_by        text,
  applied_price     numeric(12,2),
  apply_mode        text CHECK (apply_mode IN ('manual', 'autopilot')),
  feedback          text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rev_rec_pending
  ON rev_recommendations (property_id, stay_date, room_type_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_rev_rec_prop_date ON rev_recommendations (property_id, stay_date, status);

CREATE TABLE IF NOT EXISTS rev_rate_changes (
  id                text PRIMARY KEY DEFAULT 'rch_' || replace(gen_random_uuid()::text, '-', ''),
  property_id       text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  recommendation_id text REFERENCES rev_recommendations(id) ON DELETE SET NULL,
  stay_date         date NOT NULL,
  room_type_id      text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  old_price         numeric(12,2) NOT NULL,
  new_price         numeric(12,2) NOT NULL,
  rates_updated     integer NOT NULL DEFAULT 0,
  mode              text NOT NULL CHECK (mode IN ('manual', 'autopilot', 'undo')),
  actor_profile     text,
  actor_label       text,
  reason            text,
  reverted_at       timestamptz,
  reverted_by       text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rev_rate_changes_prop ON rev_rate_changes (property_id, created_at DESC);

-- ═══════════════════════════════════════════════════════════════════
-- 2. Tabelas · IA e MCP
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS ai_threads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  auth_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  archived_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_ai_threads_user ON ai_threads (auth_user_id, property_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id     uuid NOT NULL REFERENCES ai_threads(id) ON DELETE CASCADE,
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('user', 'assistant')),
  content       text NOT NULL,
  tool_calls    jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposals     jsonb NOT NULL DEFAULT '[]'::jsonb,
  model         text,
  input_tokens  integer,
  output_tokens integer,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_thread ON ai_messages (thread_id, created_at);

CREATE TABLE IF NOT EXISTS ai_usage_log (
  id            text PRIMARY KEY DEFAULT 'aiu_' || replace(gen_random_uuid()::text, '-', ''),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  feature       text NOT NULL CHECK (feature IN ('copilot', 'review_reply', 'daily_brief')),
  model         text,
  key_source    text CHECK (key_source IN ('hotel', 'platform', 'template')),
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  auth_user_id  uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_prop ON ai_usage_log (property_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_review_replies (
  id          text PRIMARY KEY DEFAULT 'arr_' || replace(gen_random_uuid()::text, '-', ''),
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  survey_id   text NOT NULL REFERENCES reservation_post_stay_surveys(id) ON DELETE CASCADE,
  draft       text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'discarded')),
  model       text,
  versions    integer NOT NULL DEFAULT 1,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  approved_by uuid,
  UNIQUE (survey_id)
);

CREATE TABLE IF NOT EXISTS ai_daily_briefs (
  id           text PRIMARY KEY DEFAULT 'adb_' || replace(gen_random_uuid()::text, '-', ''),
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  brief_date   date NOT NULL,
  content      text NOT NULL,
  facts        jsonb NOT NULL DEFAULT '{}'::jsonb,
  model        text,
  generated_by text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, brief_date)
);

CREATE TABLE IF NOT EXISTS mcp_endpoints (
  property_id        text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  enabled            boolean NOT NULL DEFAULT false,
  key_hash           text,
  key_prefix         text,
  rate_limit_per_min integer NOT NULL DEFAULT 30 CHECK (rate_limit_per_min BETWEEN 5 AND 600),
  booking_base_url   text CHECK (booking_base_url IS NULL OR booking_base_url ~ '^https?://'),
  instructions       text CHECK (instructions IS NULL OR length(instructions) <= 1200),
  requests_total     bigint NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  rotated_at         timestamptz,
  last_used_at       timestamptz
);

CREATE TABLE IF NOT EXISTS mcp_request_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  tool        text NOT NULL,
  status      text NOT NULL CHECK (status IN ('ok', 'unauthorized', 'rate_limited', 'error', 'disabled')),
  client_name text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mcp_request_log_prop ON mcp_request_log (property_id, created_at DESC);

-- ═══════════════════════════════════════════════════════════════════
-- 3. RLS e privilégios
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'rev_settings', 'rev_room_limits', 'rev_competitors', 'rev_comp_rates',
    'rev_parity_checks', 'rev_alerts', 'rev_rms_runs', 'rev_recommendations',
    'rev_rate_changes', 'ai_usage_log', 'ai_review_replies', 'ai_daily_briefs',
    'mcp_request_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON %I TO authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_member_read', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (property_id IN (SELECT user_property_ids()))',
      t || '_member_read', t);
  END LOOP;
END;
$$;

ALTER TABLE rev_calendar_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rev_calendar_events FROM anon, authenticated;
GRANT SELECT ON rev_calendar_events TO authenticated;
GRANT ALL ON rev_calendar_events TO service_role;
DROP POLICY IF EXISTS rev_calendar_events_read ON rev_calendar_events;
CREATE POLICY rev_calendar_events_read ON rev_calendar_events FOR SELECT TO authenticated
  USING (property_id IS NULL OR property_id IN (SELECT user_property_ids()));

-- Conversas do copiloto são do usuário que as criou.
ALTER TABLE ai_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_threads FROM anon, authenticated;
REVOKE ALL ON ai_messages FROM anon, authenticated;
GRANT SELECT ON ai_threads, ai_messages TO authenticated;
GRANT ALL ON ai_threads, ai_messages TO service_role;
DROP POLICY IF EXISTS ai_threads_own ON ai_threads;
CREATE POLICY ai_threads_own ON ai_threads FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid() AND property_id IN (SELECT user_property_ids()));
DROP POLICY IF EXISTS ai_messages_own ON ai_messages;
CREATE POLICY ai_messages_own ON ai_messages FOR SELECT TO authenticated
  USING (thread_id IN (SELECT id FROM ai_threads WHERE auth_user_id = auth.uid()));

-- mcp_endpoints: nem o hash da chave é legível fora das RPCs.
ALTER TABLE mcp_endpoints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mcp_endpoints FROM anon, authenticated;
GRANT ALL ON mcp_endpoints TO service_role;

COMMENT ON TABLE rev_competitors IS
  '{"domain":"revenue","label":"Comp set","icon":"Building2","description":"Concorrentes monitorados pelo hotel."}';
COMMENT ON TABLE rev_comp_rates IS
  '{"domain":"revenue","label":"Tarifas do comp set","icon":"LineChart","description":"Coletas de tarifa dos concorrentes, com histórico (manual, CSV ou provedor)."}';
COMMENT ON TABLE rev_parity_checks IS
  '{"domain":"revenue","label":"Paridade","icon":"Scale","description":"Tarifa direta comparada às OTAs por data e tipo de quarto."}';
COMMENT ON TABLE rev_recommendations IS
  '{"domain":"revenue","label":"Recomendações de preço","icon":"Sparkles","description":"RMS: preço recomendado por data e tipo, com explicação."}';
COMMENT ON TABLE rev_rate_changes IS
  '{"domain":"revenue","label":"Trilha de preços","icon":"History","description":"Auditoria de cada mudança de tarifa feita pelo RMS (manual, autopilot, desfazer)."}';
COMMENT ON TABLE ai_threads IS
  '{"domain":"ai","label":"Copiloto","icon":"MessageSquare","description":"Conversas do Pergunte ao Mobius."}';
COMMENT ON TABLE mcp_endpoints IS
  '{"domain":"ai","label":"Servidor MCP","icon":"Bot","description":"Distribuição somente-leitura para assistentes de IA, com chave e limite."}';

-- ═══════════════════════════════════════════════════════════════════
-- 4. Preços de referência
-- ═══════════════════════════════════════════════════════════════════

-- Tarifa direta pública (menor tarifa entre planos ativos, sem stop-sell;
-- sem tarifa cadastrada cai no preço padrão do tipo).
CREATE OR REPLACE FUNCTION _rev_direct_price(p_property_id text, p_room_type_id text, p_date date)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT min(r.price) FROM rates r JOIN rate_plans rp ON rp.id = r.rate_plan_id AND rp.active
      WHERE r.property_id = p_property_id AND r.room_type_id = p_room_type_id
        AND r.date = p_date AND r.stop_sell = false AND r.price > 0),
    (SELECT default_price FROM room_types WHERE id = p_room_type_id AND property_id = p_property_id)
  );
$$;

-- Tipo de quarto de referência (base) para comparar com o comp set.
CREATE OR REPLACE FUNCTION _rev_base_room_type(p_property_id text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM room_types
   WHERE property_id = p_property_id AND active AND coalesce(default_price, 0) > 0
   ORDER BY default_price, display_order NULLS LAST, id
   LIMIT 1;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 5. Alertas, comp set e paridade (núcleo interno)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION _rev_alert_open(
  p_property_id text, p_kind text, p_severity text, p_title text, p_detail text,
  p_stay_date date, p_ref_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Um alerta aberto por (tipo, data, referência): atualiza em vez de duplicar.
  UPDATE rev_alerts
     SET severity = p_severity, title = p_title, detail = p_detail, created_at = now()
   WHERE property_id = p_property_id AND kind = p_kind AND status = 'open'
     AND stay_date IS NOT DISTINCT FROM p_stay_date
     AND ref_id IS NOT DISTINCT FROM p_ref_id;
  IF NOT FOUND THEN
    INSERT INTO rev_alerts (property_id, kind, severity, title, detail, stay_date, ref_id)
    VALUES (p_property_id, p_kind, p_severity, p_title, p_detail, p_stay_date, p_ref_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION _rev_comp_rate_record(
  p_property_id text, p_competitor_id text, p_stay_date date, p_price numeric,
  p_channel text, p_is_sold_out boolean, p_room_category text, p_source text,
  p_collected_by text, p_collected_at timestamptz DEFAULT now()
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
  v_prev numeric;
  v_name text;
BEGIN
  SELECT name INTO v_name FROM rev_competitors WHERE id = p_competitor_id AND property_id = p_property_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'competitor_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT price INTO v_prev FROM rev_comp_rates
   WHERE competitor_id = p_competitor_id AND stay_date = p_stay_date AND NOT is_sold_out
   ORDER BY collected_at DESC LIMIT 1;

  INSERT INTO rev_comp_rates (property_id, competitor_id, stay_date, price, is_sold_out, channel,
                              room_category, source, collected_by, collected_at)
  VALUES (p_property_id, p_competitor_id, p_stay_date,
          CASE WHEN coalesce(p_is_sold_out, false) THEN NULL ELSE p_price END,
          coalesce(p_is_sold_out, false), coalesce(p_channel, 'booking_com'),
          p_room_category, coalesce(p_source, 'manual'), p_collected_by, coalesce(p_collected_at, now()))
  RETURNING id INTO v_id;

  -- Queda brusca de concorrente para data futura vira alerta.
  IF NOT coalesce(p_is_sold_out, false) AND v_prev IS NOT NULL AND p_stay_date >= CURRENT_DATE
     AND p_price < v_prev * 0.85 THEN
    PERFORM _rev_alert_open(
      p_property_id, 'compset', 'medium',
      v_name || ' baixou ' || round((1 - p_price / v_prev) * 100) || '%',
      'R$ ' || to_char(v_prev, 'FM999G990') || ' para R$ ' || to_char(p_price, 'FM999G990')
        || ' em ' || to_char(p_stay_date, 'DD/MM'),
      p_stay_date, p_competitor_id);
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION _rev_parity_record(
  p_property_id text, p_stay_date date, p_room_type_id text, p_channel text,
  p_ota_price numeric, p_source text, p_collected_by text, p_collected_at timestamptz DEFAULT now()
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_direct numeric;
  v_tol numeric;
  v_diff numeric;
  v_status text;
  v_id text;
  v_rt_name text;
BEGIN
  SELECT name INTO v_rt_name FROM room_types WHERE id = p_room_type_id AND property_id = p_property_id;
  IF v_rt_name IS NULL THEN
    RAISE EXCEPTION 'room_type_not_found' USING ERRCODE = '22023';
  END IF;
  IF p_ota_price IS NULL OR p_ota_price <= 0 THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;

  v_direct := _rev_direct_price(p_property_id, p_room_type_id, p_stay_date);
  IF v_direct IS NULL OR v_direct <= 0 THEN
    RAISE EXCEPTION 'no_direct_price' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(parity_tolerance_pct, 2) INTO v_tol FROM rev_settings WHERE property_id = p_property_id;
  v_tol := coalesce(v_tol, 2);
  v_diff := round((p_ota_price - v_direct) / v_direct * 100, 2);
  v_status := CASE WHEN v_diff < -v_tol THEN 'undercut' WHEN v_diff > v_tol THEN 'above' ELSE 'ok' END;

  INSERT INTO rev_parity_checks (property_id, stay_date, room_type_id, channel, ota_price, direct_price,
                                 diff_pct, status, source, collected_by, collected_at)
  VALUES (p_property_id, p_stay_date, p_room_type_id, p_channel, p_ota_price, v_direct, v_diff,
          v_status, coalesce(p_source, 'manual'), p_collected_by, coalesce(p_collected_at, now()))
  RETURNING id INTO v_id;

  IF v_status = 'undercut' AND p_stay_date >= CURRENT_DATE THEN
    PERFORM _rev_alert_open(
      p_property_id, 'parity', CASE WHEN v_diff <= -5 THEN 'high' ELSE 'medium' END,
      'Paridade · ' || replace(initcap(replace(p_channel, '_', '.')), '.Com', '.com') || ' abaixo do direto',
      v_rt_name || ' em ' || to_char(p_stay_date, 'DD/MM') || ': R$ ' || to_char(p_ota_price, 'FM999G990')
        || ' na OTA × R$ ' || to_char(v_direct, 'FM999G990') || ' no direto ('
        || replace(round(v_diff, 1)::text, '.', ',') || '%)',
      p_stay_date, p_room_type_id || ':' || p_channel);
  ELSIF v_status <> 'undercut' THEN
    -- Paridade restabelecida resolve o alerta daquela combinação.
    UPDATE rev_alerts SET status = 'resolved', resolved_at = now(), resolved_by = 'sistema'
     WHERE property_id = p_property_id AND kind = 'parity' AND status <> 'resolved'
       AND stay_date = p_stay_date AND ref_id = p_room_type_id || ':' || p_channel;
  END IF;

  RETURN jsonb_build_object('id', v_id, 'direct_price', v_direct, 'diff_pct', v_diff, 'status', v_status);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RMS · aplicar e gerar (núcleo interno)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION _rev_rms_apply(
  p_rec_id text, p_price numeric, p_mode text, p_actor_profile text, p_actor_label text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  rec rev_recommendations%ROWTYPE;
  v_price numeric;
  v_old numeric;
  v_mult numeric;
  v_updated integer := 0;
  v_plan text;
  v_change_id text;
  v_top_driver text;
BEGIN
  SELECT * INTO rec FROM rev_recommendations WHERE id = p_rec_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF rec.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_pending', 'status', rec.status);
  END IF;
  IF rec.stay_date < CURRENT_DATE THEN
    UPDATE rev_recommendations SET status = 'expired' WHERE id = rec.id;
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  v_price := round(coalesce(p_price, rec.recommended_price), 2);
  IF v_price IS NULL OR v_price <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_price');
  END IF;
  -- Guarda-corpo 1: piso e teto do tipo de quarto.
  IF v_price < rec.floor_price OR v_price > rec.ceiling_price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outside_limits',
                              'floor', rec.floor_price, 'ceiling', rec.ceiling_price);
  END IF;

  SELECT avg(r.price) INTO v_old
    FROM rates r JOIN rate_plans rp ON rp.id = r.rate_plan_id AND rp.active
   WHERE r.property_id = rec.property_id AND r.room_type_id = rec.room_type_id
     AND r.date = rec.stay_date AND r.stop_sell = false AND r.price > 0;

  -- Guarda-corpo 2: variação máxima de 50% sobre a tarifa vigente.
  IF abs(v_price - coalesce(v_old, rec.current_price)) / nullif(coalesce(v_old, rec.current_price), 0) > 0.5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'change_too_large');
  END IF;

  IF v_old IS NOT NULL AND v_old > 0 THEN
    -- Mesmo critério de yield_apply_suggestion: preserva o spread entre planos.
    v_mult := v_price / v_old;
    UPDATE rates r
       SET price = round(r.price * v_mult, 2), updated_at = now()
      FROM rate_plans rp
     WHERE rp.id = r.rate_plan_id AND rp.active
       AND r.property_id = rec.property_id AND r.room_type_id = rec.room_type_id
       AND r.date = rec.stay_date AND r.stop_sell = false AND r.price > 0;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
  ELSE
    -- Sem tarifa cadastrada: cria no plano principal (menor display_order).
    v_old := rec.current_price;
    SELECT id INTO v_plan FROM rate_plans
     WHERE property_id = rec.property_id AND active
     ORDER BY display_order NULLS LAST, created_at LIMIT 1;
    IF v_plan IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_rate_plan');
    END IF;
    INSERT INTO rates (id, property_id, rate_plan_id, room_type_id, date, price, stop_sell,
                       closed_to_arrival, closed_to_departure, updated_at)
    VALUES ('rt-' || replace(gen_random_uuid()::text, '-', ''), rec.property_id, v_plan,
            rec.room_type_id, rec.stay_date, v_price, false, false, false, now())
    ON CONFLICT (rate_plan_id, room_type_id, date)
      DO UPDATE SET price = EXCLUDED.price, updated_at = now();
    v_updated := 1;
  END IF;

  SELECT d ->> 'key' INTO v_top_driver
    FROM jsonb_array_elements(rec.drivers) d
   WHERE coalesce((d ->> 'impact_pct')::numeric, 0) <> 0
   ORDER BY abs((d ->> 'impact_pct')::numeric) DESC LIMIT 1;

  UPDATE rev_recommendations
     SET status = 'applied', applied_price = v_price, apply_mode = p_mode,
         decided_at = now(), decided_by = coalesce(p_actor_profile, p_actor_label)
   WHERE id = rec.id;

  INSERT INTO rev_rate_changes (property_id, recommendation_id, stay_date, room_type_id, old_price,
                                new_price, rates_updated, mode, actor_profile, actor_label, reason)
  VALUES (rec.property_id, rec.id, rec.stay_date, rec.room_type_id, round(v_old, 2), v_price,
          v_updated, p_mode, p_actor_profile, p_actor_label, rec.explanation)
  RETURNING id INTO v_change_id;

  -- Continuidade com o histórico do yield heurístico (migration 064).
  INSERT INTO rate_suggestion_log (property_id, rate_date, room_type_id, previous_price, suggested_price,
                                   applied_price, decision, reason, occupancy_pct, pickup_d7,
                                   decided_by, decided_at)
  VALUES (rec.property_id, rec.stay_date, rec.room_type_id, round(v_old, 2), rec.recommended_price,
          v_price, 'applied', 'rms:' || coalesce(v_top_driver, 'manter'), rec.occupancy_pct, rec.pickup_7d,
          p_actor_profile, now());

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role,
                         entity_type, entity_id, payload)
  VALUES (rec.property_id, 'revenue.rms_applied', 'platform',
          coalesce(auth.uid()::text, p_actor_label),
          CASE WHEN p_mode = 'autopilot' THEN 'system' ELSE 'manager' END,
          'rate', rec.room_type_id,
          jsonb_build_object('recommendation_id', rec.id, 'change_id', v_change_id,
                             'date', rec.stay_date, 'old_price', round(v_old, 2), 'new_price', v_price,
                             'mode', p_mode, 'rates_updated', v_updated));

  RETURN jsonb_build_object('ok', true, 'change_id', v_change_id, 'old_price', round(v_old, 2),
                            'new_price', v_price, 'rates_updated', v_updated);
END;
$$;

CREATE OR REPLACE FUNCTION _rev_rms_generate(
  p_property_id text, p_horizon integer, p_trigger text, p_actor text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s rev_settings%ROWTYPE;
  v_today date := CURRENT_DATE;
  v_run text;
  v_strat numeric;
  v_base_rt text;
  v_base_name text;
  r record;
  v_occ numeric; v_expected numeric; v_pace numeric;
  d_occ numeric; d_pick numeric; d_stly numeric; d_comp numeric; d_event numeric; d_sold numeric;
  v_total numeric; v_raw numeric; v_round numeric; v_rec numeric; v_floor numeric; v_ceil numeric;
  v_delta numeric; v_action text; v_conf numeric; v_gap numeric;
  v_drivers jsonb; v_expl text; v_clamped boolean;
  v_count integer := 0; v_changes integer := 0;
  v_applied integer := 0; v_skipped integer := 0;
  a record; v_res jsonb;
BEGIN
  INSERT INTO rev_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
  SELECT * INTO s FROM rev_settings WHERE property_id = p_property_id;
  p_horizon := least(greatest(coalesce(p_horizon, s.horizon_days), 7), 90);
  v_strat := CASE s.strategy WHEN 'conservadora' THEN 0.6 WHEN 'arrojada' THEN 1.4 ELSE 1.0 END;
  v_base_rt := _rev_base_room_type(p_property_id);
  SELECT name INTO v_base_name FROM room_types WHERE id = v_base_rt;

  INSERT INTO rev_rms_runs (property_id, horizon_days, strategy, mode, trigger, actor)
  VALUES (p_property_id, p_horizon, s.strategy, s.mode, p_trigger, p_actor)
  RETURNING id INTO v_run;

  UPDATE rev_recommendations SET status = 'expired'
   WHERE property_id = p_property_id AND status = 'pending' AND stay_date < v_today;
  UPDATE rev_recommendations SET status = 'superseded'
   WHERE property_id = p_property_id AND status = 'pending'
     AND stay_date >= v_today AND stay_date < v_today + p_horizon;

  FOR r IN
    WITH dates AS (
      SELECT generate_series(v_today, v_today + (p_horizon - 1), interval '1 day')::date AS d
    ),
    rt AS (
      SELECT id, name, default_price FROM room_types
       WHERE property_id = p_property_id AND active AND coalesce(default_price, 0) > 0
    ),
    inv AS (
      SELECT room_type_id, count(*)::int AS rooms FROM rooms
       WHERE property_id = p_property_id AND active AND room_type_id IS NOT NULL
       GROUP BY room_type_id
    ),
    otb AS (
      SELECT dt.d, ri.room_type_id, count(*)::int AS n
        FROM dates dt
        JOIN reservation_items ri ON ri.property_id = p_property_id
         AND ri.check_in_date <= dt.d AND ri.check_out_date > dt.d
        JOIN reservations res ON res.id = ri.reservation_id
         AND res.status IN ('tentative', 'confirmed', 'checked_in')
       GROUP BY dt.d, ri.room_type_id
    ),
    pick AS (
      SELECT dt.d, ri.room_type_id, count(DISTINCT res.id)::int AS n
        FROM dates dt
        JOIN reservation_items ri ON ri.property_id = p_property_id
         AND ri.check_in_date <= dt.d AND ri.check_out_date > dt.d
        JOIN reservations res ON res.id = ri.reservation_id
         AND res.status IN ('tentative', 'confirmed', 'checked_in')
         AND res.created_at >= now() - interval '7 days'
       GROUP BY dt.d, ri.room_type_id
    ),
    stly AS (
      -- Mesmo dia da semana do ano anterior (364 dias), vendido até este ponto.
      SELECT dt.d, ri.room_type_id, count(*)::int AS n
        FROM dates dt
        JOIN reservation_items ri ON ri.property_id = p_property_id
         AND ri.check_in_date <= dt.d - 364 AND ri.check_out_date > dt.d - 364
        JOIN reservations res ON res.id = ri.reservation_id
         AND res.status NOT IN ('cancelled', 'no_show')
         AND res.created_at <= now() - interval '364 days'
       GROUP BY dt.d, ri.room_type_id
    ),
    cur AS (
      SELECT r2.date AS d, r2.room_type_id, avg(r2.price) AS price
        FROM rates r2 JOIN rate_plans rp ON rp.id = r2.rate_plan_id AND rp.active
       WHERE r2.property_id = p_property_id AND r2.stop_sell = false AND r2.price > 0
         AND r2.date >= v_today AND r2.date < v_today + p_horizon
       GROUP BY r2.date, r2.room_type_id
    ),
    comp_latest AS (
      SELECT DISTINCT ON (cr.competitor_id, cr.stay_date)
             cr.stay_date, cr.price, cr.is_sold_out
        FROM rev_comp_rates cr
        JOIN rev_competitors c ON c.id = cr.competitor_id AND c.active
       WHERE cr.property_id = p_property_id
         AND cr.stay_date >= v_today AND cr.stay_date < v_today + p_horizon
       ORDER BY cr.competitor_id, cr.stay_date, cr.collected_at DESC
    ),
    comp AS (
      SELECT stay_date AS d,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY price) FILTER (WHERE NOT is_sold_out) AS median,
             count(*) FILTER (WHERE is_sold_out)::int AS sold_out,
             count(*)::int AS n
        FROM comp_latest GROUP BY stay_date
    ),
    ev AS (
      SELECT dt.d,
             (array_agg(e.impact_pct ORDER BY abs(e.impact_pct) DESC))[1] AS impact,
             string_agg(e.name, ' · ' ORDER BY abs(e.impact_pct) DESC) AS names
        FROM dates dt
        JOIN rev_calendar_events e ON (e.property_id = p_property_id OR e.property_id IS NULL)
         AND dt.d BETWEEN e.date_start AND e.date_end
       GROUP BY dt.d
    ),
    base AS (
      SELECT dt.d, coalesce(c2.price, (SELECT default_price FROM room_types WHERE id = v_base_rt)) AS price
        FROM dates dt LEFT JOIN cur c2 ON c2.d = dt.d AND c2.room_type_id = v_base_rt
    )
    SELECT dt.d, (dt.d - v_today) AS days_out, rt.id AS rt_id, rt.name AS rt_name,
           rt.default_price,
           coalesce(inv.rooms, 0) AS inv, coalesce(otb.n, 0) AS otb, coalesce(pick.n, 0) AS pick,
           coalesce(stly.n, 0) AS stly, cur.price AS cur_rate,
           coalesce(cur.price, rt.default_price) AS cur_price,
           comp.median AS comp_median, coalesce(comp.sold_out, 0) AS comp_sold_out, coalesce(comp.n, 0) AS comp_n,
           ev.impact AS ev_impact, ev.names AS ev_names, base.price AS base_price,
           lim.floor_price, lim.ceiling_price
      FROM dates dt
      CROSS JOIN rt
      LEFT JOIN inv  ON inv.room_type_id = rt.id
      LEFT JOIN otb  ON otb.d = dt.d AND otb.room_type_id = rt.id
      LEFT JOIN pick ON pick.d = dt.d AND pick.room_type_id = rt.id
      LEFT JOIN stly ON stly.d = dt.d AND stly.room_type_id = rt.id
      LEFT JOIN cur  ON cur.d = dt.d AND cur.room_type_id = rt.id
      LEFT JOIN comp ON comp.d = dt.d
      LEFT JOIN ev   ON ev.d = dt.d
      LEFT JOIN base ON base.d = dt.d
      LEFT JOIN rev_room_limits lim ON lim.property_id = p_property_id AND lim.room_type_id = rt.id
     ORDER BY dt.d, rt.default_price
  LOOP
    CONTINUE WHEN r.inv = 0 OR coalesce(r.cur_price, 0) <= 0;

    v_occ := least(r.otb::numeric / r.inv, 1.5);
    v_expected := (s.target_occupancy / 100.0) * greatest(0.15, 1 - r.days_out / 60.0);
    v_pace := v_occ / nullif(v_expected, 0);

    d_occ := CASE
      WHEN v_occ >= 0.9 THEN 0.12
      WHEN v_occ >= 0.8 THEN 0.07
      WHEN v_pace >= 1.3 THEN 0.06
      WHEN v_pace >= 1.1 THEN 0.03
      WHEN r.days_out <= 21 AND v_pace <= 0.5 THEN -0.07
      WHEN r.days_out <= 30 AND v_pace <= 0.75 THEN -0.03
      ELSE 0 END;
    d_pick := CASE
      WHEN r.pick >= 3 THEN 0.05
      WHEN r.pick = 2 THEN 0.03
      WHEN r.pick = 1 AND v_occ >= 0.5 THEN 0.01
      WHEN r.pick = 0 AND r.days_out <= 14 AND v_occ < 0.4 THEN -0.02
      ELSE 0 END;
    d_stly := CASE
      WHEN r.stly >= 2 AND r.otb >= r.stly * 1.25 THEN 0.03
      WHEN r.stly >= 2 AND r.otb <= r.stly * 0.75 THEN -0.03
      ELSE 0 END;
    v_gap := CASE WHEN r.comp_median IS NULL OR coalesce(r.base_price, 0) <= 0 THEN NULL
                  ELSE (r.comp_median - r.base_price) / r.base_price END;
    d_comp := CASE
      WHEN v_gap IS NULL THEN 0
      WHEN v_gap >= 0.10 THEN least(v_gap * 0.5, 0.08)
      WHEN v_gap <= -0.12 AND v_occ < 0.6 THEN -least(abs(v_gap) * 0.4, 0.06)
      ELSE 0 END;
    d_sold := CASE WHEN r.comp_n >= 2 AND r.comp_sold_out::numeric / r.comp_n >= 0.5 THEN 0.04 ELSE 0 END;
    d_event := coalesce(r.ev_impact, 0) / 100.0 * 0.7;

    v_total := (d_occ + d_pick + d_stly + d_comp + d_sold + d_event) * v_strat;
    v_clamped := abs(v_total) > s.max_change_pct / 100.0;
    v_total := least(greatest(v_total, -s.max_change_pct / 100.0), s.max_change_pct / 100.0);

    v_raw := r.cur_price * (1 + v_total);
    v_round := round(v_raw / s.rounding) * s.rounding;
    v_floor := coalesce(r.floor_price, round(r.default_price * 0.7));
    v_ceil := coalesce(r.ceiling_price, round(r.default_price * 2.0));
    v_rec := least(greatest(v_round, v_floor), v_ceil);
    v_delta := round((v_rec - r.cur_price) / r.cur_price * 100, 2);
    v_action := CASE WHEN abs(v_delta) < 1 THEN 'hold' WHEN v_delta > 0 THEN 'increase' ELSE 'decrease' END;
    IF v_action = 'hold' THEN
      v_rec := r.cur_price;
      v_delta := 0;
    END IF;

    v_conf := least(0.95,
      0.45
      + CASE WHEN r.comp_n >= 2 THEN 0.20 ELSE 0 END
      + CASE WHEN r.cur_rate IS NOT NULL THEN 0.15 ELSE 0 END
      + CASE WHEN r.stly >= 1 THEN 0.10 ELSE 0 END
      + CASE WHEN r.days_out <= 45 THEN 0.05 ELSE 0 END);

    v_drivers := '[]'::jsonb;
    v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
      'key', 'ocupacao', 'label', 'Ocupação on-the-books',
      'impact_pct', round(d_occ * v_strat * 100, 1),
      'detail', 'Ocupação ' || round(v_occ * 100) || '% (' || r.otb || ' de ' || r.inv || ')'
                || ' · curva esperada ' || round(v_expected * 100) || '% '
                || CASE r.days_out WHEN 0 THEN 'para hoje' WHEN 1 THEN 'a 1 dia' ELSE 'a ' || r.days_out || ' dias' END));
    IF d_pick <> 0 THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', 'pickup', 'label', 'Pickup 7 dias', 'impact_pct', round(d_pick * v_strat * 100, 1),
        'detail', CASE WHEN r.pick = 0 THEN 'Nenhuma reserva nova em 7 dias'
                       WHEN r.pick = 1 THEN '1 reserva nova em 7 dias'
                       ELSE r.pick || ' reservas novas em 7 dias' END));
    END IF;
    IF d_stly <> 0 OR r.stly > 0 THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', 'ano_anterior', 'label', 'Ritmo vs. ano anterior', 'impact_pct', round(d_stly * v_strat * 100, 1),
        'detail', r.otb || ' vendidos × ' || r.stly || ' no mesmo ponto do ano passado'));
    END IF;
    IF r.comp_median IS NOT NULL THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', 'compset', 'label', 'Comp set', 'impact_pct', round(d_comp * v_strat * 100, 1),
        'detail', 'Mediana R$ ' || to_char(r.comp_median, 'FM999G990') || ' · '
                  || CASE WHEN v_gap >= 0 THEN round(v_gap * 100) || '% acima' ELSE round(abs(v_gap) * 100) || '% abaixo' END
                  || ' da nossa base (' || coalesce(v_base_name, 'tipo base') || ') R$ '
                  || to_char(r.base_price, 'FM999G990')));
    END IF;
    IF d_sold <> 0 THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', 'compset_esgotado', 'label', 'Concorrentes esgotados', 'impact_pct', round(d_sold * v_strat * 100, 1),
        'detail', r.comp_sold_out || ' de ' || r.comp_n || ' concorrentes sem disponibilidade'));
    END IF;
    IF d_event <> 0 THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', 'evento', 'label', 'Evento ou feriado', 'impact_pct', round(d_event * v_strat * 100, 1),
        'detail', r.ev_names));
    END IF;
    IF v_clamped THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', 'limite_variacao', 'label', 'Guarda-corpo', 'impact_pct', 0,
        'detail', 'Variação limitada a ' || round(s.max_change_pct) || '% por recomendação'));
    END IF;
    IF v_round <> v_rec AND v_action <> 'hold' THEN
      v_drivers := v_drivers || jsonb_build_array(jsonb_build_object(
        'key', CASE WHEN v_rec = v_floor THEN 'piso' ELSE 'teto' END, 'label', 'Guarda-corpo', 'impact_pct', 0,
        'detail', CASE WHEN v_rec = v_floor THEN 'Piso do tipo: R$ ' ELSE 'Teto do tipo: R$ ' END
                  || to_char(v_rec, 'FM999G990')));
    END IF;

    SELECT CASE v_action WHEN 'increase' THEN 'Subir ' || round(abs(v_delta)) || '%'
                         WHEN 'decrease' THEN 'Baixar ' || round(abs(v_delta)) || '%'
                         ELSE 'Manter' END
           || '. ' || coalesce(string_agg(x.detail, '; ' ORDER BY x.ord), 'Sem sinais fortes') || '.'
      INTO v_expl
      FROM (
        SELECT d ->> 'detail' AS detail,
               row_number() OVER (ORDER BY abs((d ->> 'impact_pct')::numeric) DESC) AS ord
          FROM jsonb_array_elements(v_drivers) d
         WHERE (d ->> 'impact_pct')::numeric <> 0 OR d ->> 'key' = 'ocupacao'
      ) x WHERE x.ord <= 3;

    INSERT INTO rev_recommendations (
      property_id, run_id, stay_date, room_type_id, current_price, recommended_price,
      floor_price, ceiling_price, delta_pct, action, confidence, inventory, otb, occupancy_pct,
      pickup_7d, stly_otb, comp_median, event_name, drivers, explanation)
    VALUES (
      p_property_id, v_run, r.d, r.rt_id, round(r.cur_price, 2), v_rec,
      v_floor, v_ceil, v_delta, v_action, round(v_conf, 2), r.inv, r.otb, round(v_occ * 100, 1),
      r.pick, r.stly, round(r.comp_median::numeric, 2), r.ev_names, v_drivers, v_expl);

    v_count := v_count + 1;
    IF v_action <> 'hold' THEN v_changes := v_changes + 1; END IF;
  END LOOP;

  -- Autopilot: só aplica dentro dos guarda-corpos; o resto fica para o gerente.
  IF s.mode = 'autopilot' AND p_trigger <> 'seed' THEN
    FOR a IN
      SELECT rr.id, rr.delta_pct, rr.confidence, rr.stay_date, rr.room_type_id
        FROM rev_recommendations rr
       WHERE rr.run_id = v_run AND rr.action <> 'hold'
       ORDER BY rr.stay_date, abs(rr.delta_pct) DESC
    LOOP
      IF v_applied >= s.autopilot_max_per_run
         OR abs(a.delta_pct) > s.autopilot_max_change_pct
         OR (a.stay_date - v_today) < s.autopilot_min_days_out
         OR a.confidence < s.autopilot_min_confidence
         OR EXISTS (SELECT 1 FROM rev_rate_changes c
                     WHERE c.property_id = p_property_id AND c.stay_date = a.stay_date
                       AND c.room_type_id = a.room_type_id AND c.mode = 'autopilot'
                       AND c.created_at > now() - interval '20 hours') THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;
      v_res := _rev_rms_apply(a.id, NULL, 'autopilot', NULL, 'rms-autopilot');
      IF coalesce((v_res ->> 'ok')::boolean, false) THEN
        v_applied := v_applied + 1;
      ELSE
        v_skipped := v_skipped + 1;
      END IF;
    END LOOP;
  END IF;

  UPDATE rev_rms_runs
     SET recommendations = v_count, changes = v_changes,
         autopilot_applied = v_applied, autopilot_skipped = v_skipped
   WHERE id = v_run;

  RETURN jsonb_build_object('ok', true, 'run_id', v_run, 'horizon_days', p_horizon,
                            'recommendations', v_count, 'changes', v_changes,
                            'autopilot_applied', v_applied, 'autopilot_skipped', v_skipped,
                            'mode', s.mode, 'strategy', s.strategy);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 7. RPCs públicas · RMS
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION rev_rms_generate(p_property_id text, p_horizon_days integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  v_res := _rev_rms_generate(p_property_id, p_horizon_days, 'manual', coalesce(_rev_actor_profile(), auth.uid()::text));
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.rms_generated', 'platform', auth.uid()::text, 'manager',
          'rms_run', v_res ->> 'run_id', v_res);
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_list(
  p_property_id text,
  p_from date DEFAULT CURRENT_DATE,
  p_to date DEFAULT CURRENT_DATE + 29,
  p_status text DEFAULT 'pending'
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
  v_counts jsonb;
  v_last jsonb;
  s rev_settings%ROWTYPE;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF p_to - p_from > 120 THEN p_to := p_from + 120; END IF;
  SELECT * INTO s FROM rev_settings WHERE property_id = p_property_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', rr.id, 'stay_date', rr.stay_date, 'room_type_id', rr.room_type_id,
           'room_type_name', rt.name, 'current_price', rr.current_price,
           'recommended_price', rr.recommended_price, 'floor_price', rr.floor_price,
           'ceiling_price', rr.ceiling_price, 'delta_pct', rr.delta_pct, 'action', rr.action,
           'confidence', rr.confidence, 'inventory', rr.inventory, 'otb', rr.otb,
           'occupancy_pct', rr.occupancy_pct, 'pickup_7d', rr.pickup_7d, 'stly_otb', rr.stly_otb,
           'comp_median', rr.comp_median, 'event_name', rr.event_name, 'drivers', rr.drivers,
           'explanation', rr.explanation, 'status', rr.status, 'applied_price', rr.applied_price,
           'apply_mode', rr.apply_mode, 'decided_at', rr.decided_at, 'feedback', rr.feedback,
           'created_at', rr.created_at
         ) ORDER BY rr.stay_date, rt.default_price), '[]'::jsonb)
    INTO v_rows
    FROM rev_recommendations rr
    JOIN room_types rt ON rt.id = rr.room_type_id
   WHERE rr.property_id = p_property_id
     AND rr.stay_date BETWEEN p_from AND p_to
     AND (p_status = 'all' OR rr.status = p_status
          OR (p_status = 'decided' AND rr.status IN ('applied', 'rejected')));

  SELECT jsonb_build_object(
           'pending', count(*) FILTER (WHERE status = 'pending' AND action <> 'hold'),
           'increase', count(*) FILTER (WHERE status = 'pending' AND action = 'increase'),
           'decrease', count(*) FILTER (WHERE status = 'pending' AND action = 'decrease'),
           'hold', count(*) FILTER (WHERE status = 'pending' AND action = 'hold'),
           'applied', count(*) FILTER (WHERE status = 'applied'),
           'rejected', count(*) FILTER (WHERE status = 'rejected'))
    INTO v_counts
    FROM rev_recommendations
   WHERE property_id = p_property_id AND stay_date BETWEEN p_from AND p_to;

  SELECT to_jsonb(x) INTO v_last FROM (
    SELECT id, generated_at, horizon_days, strategy, mode, trigger, recommendations, changes,
           autopilot_applied, autopilot_skipped
      FROM rev_rms_runs WHERE property_id = p_property_id ORDER BY generated_at DESC LIMIT 1
  ) x;

  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'counts', v_counts, 'last_run', v_last,
                            'mode', coalesce(s.mode, 'manual'), 'strategy', coalesce(s.strategy, 'moderada'));
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_get(p_property_id text, p_recommendation_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT jsonb_build_object(
           'id', rr.id, 'stay_date', rr.stay_date, 'room_type_id', rr.room_type_id,
           'room_type_name', rt.name, 'current_price', rr.current_price,
           'recommended_price', rr.recommended_price, 'floor_price', rr.floor_price,
           'ceiling_price', rr.ceiling_price, 'delta_pct', rr.delta_pct, 'action', rr.action,
           'confidence', rr.confidence, 'explanation', rr.explanation, 'drivers', rr.drivers,
           'status', rr.status)
    INTO v
    FROM rev_recommendations rr JOIN room_types rt ON rt.id = rr.room_type_id
   WHERE rr.id = p_recommendation_id AND rr.property_id = p_property_id;
  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  RETURN jsonb_build_object('ok', true, 'recommendation', v);
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_apply(p_property_id text, p_recommendation_id text, p_price numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF NOT EXISTS (SELECT 1 FROM rev_recommendations WHERE id = p_recommendation_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  RETURN _rev_rms_apply(p_recommendation_id, p_price, 'manual', _rev_actor_profile(), 'gerente');
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_apply_bulk(p_property_id text, p_ids text[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
  v_res jsonb;
  v_ok integer := 0;
  v_fail jsonb := '[]'::jsonb;
  v_actor text := _rev_actor_profile();
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF coalesce(array_length(p_ids, 1), 0) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many');
  END IF;
  FOREACH v_id IN ARRAY coalesce(p_ids, ARRAY[]::text[]) LOOP
    IF NOT EXISTS (SELECT 1 FROM rev_recommendations WHERE id = v_id AND property_id = p_property_id) THEN
      v_fail := v_fail || jsonb_build_array(jsonb_build_object('id', v_id, 'error', 'not_found'));
      CONTINUE;
    END IF;
    v_res := _rev_rms_apply(v_id, NULL, 'manual', v_actor, 'gerente');
    IF coalesce((v_res ->> 'ok')::boolean, false) THEN
      v_ok := v_ok + 1;
    ELSE
      v_fail := v_fail || jsonb_build_array(jsonb_build_object('id', v_id, 'error', v_res ->> 'error'));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'applied', v_ok, 'failed', v_fail);
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_reject(p_property_id text, p_recommendation_id text, p_feedback text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  rec rev_recommendations%ROWTYPE;
  v_actor text := _rev_actor_profile();
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT * INTO rec FROM rev_recommendations
   WHERE id = p_recommendation_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF rec.status <> 'pending' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_pending'); END IF;

  UPDATE rev_recommendations
     SET status = 'rejected', decided_at = now(), decided_by = coalesce(v_actor, 'gerente'),
         feedback = nullif(left(trim(coalesce(p_feedback, '')), 500), '')
   WHERE id = rec.id;

  INSERT INTO rate_suggestion_log (property_id, rate_date, room_type_id, previous_price, suggested_price,
                                   decision, reason, occupancy_pct, pickup_d7, decided_by, decided_at)
  VALUES (rec.property_id, rec.stay_date, rec.room_type_id, rec.current_price, rec.recommended_price,
          'rejected', 'rms:' || coalesce(nullif(left(trim(coalesce(p_feedback, '')), 120), ''), 'rejeitada'),
          rec.occupancy_pct, rec.pickup_7d, v_actor, now());

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.rms_rejected', 'platform', auth.uid()::text, 'manager', 'rate', rec.room_type_id,
          jsonb_build_object('recommendation_id', rec.id, 'date', rec.stay_date,
                             'recommended_price', rec.recommended_price, 'feedback', p_feedback));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_undo(p_property_id text, p_change_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c rev_rate_changes%ROWTYPE;
  v_now numeric;
  v_mult numeric;
  v_updated integer := 0;
  v_actor text := _rev_actor_profile();
  v_new_id text;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT * INTO c FROM rev_rate_changes WHERE id = p_change_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF c.reverted_at IS NOT NULL OR c.mode = 'undo' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_reverted');
  END IF;
  IF c.stay_date < CURRENT_DATE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'past_date');
  END IF;

  SELECT avg(r.price) INTO v_now
    FROM rates r JOIN rate_plans rp ON rp.id = r.rate_plan_id AND rp.active
   WHERE r.property_id = p_property_id AND r.room_type_id = c.room_type_id
     AND r.date = c.stay_date AND r.stop_sell = false AND r.price > 0;
  IF v_now IS NULL OR v_now <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_rates_to_update');
  END IF;

  v_mult := c.old_price / v_now;
  UPDATE rates r SET price = round(r.price * v_mult, 2), updated_at = now()
    FROM rate_plans rp
   WHERE rp.id = r.rate_plan_id AND rp.active
     AND r.property_id = p_property_id AND r.room_type_id = c.room_type_id
     AND r.date = c.stay_date AND r.stop_sell = false AND r.price > 0;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  UPDATE rev_rate_changes SET reverted_at = now(), reverted_by = coalesce(v_actor, 'gerente') WHERE id = c.id;
  INSERT INTO rev_rate_changes (property_id, recommendation_id, stay_date, room_type_id, old_price, new_price,
                                rates_updated, mode, actor_profile, actor_label, reason)
  VALUES (p_property_id, c.recommendation_id, c.stay_date, c.room_type_id, round(v_now, 2), c.old_price,
          v_updated, 'undo', v_actor, 'gerente', 'Desfeito: ' || c.id)
  RETURNING id INTO v_new_id;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.rms_reverted', 'platform', auth.uid()::text, 'manager', 'rate', c.room_type_id,
          jsonb_build_object('change_id', c.id, 'undo_id', v_new_id, 'date', c.stay_date,
                             'restored_price', c.old_price, 'rates_updated', v_updated));
  RETURN jsonb_build_object('ok', true, 'undo_id', v_new_id, 'rates_updated', v_updated);
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_audit(p_property_id text, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) INTO v_rows FROM (
    SELECT c.id, c.recommendation_id, c.stay_date, c.room_type_id, rt.name AS room_type_name,
           c.old_price, c.new_price,
           round((c.new_price - c.old_price) / nullif(c.old_price, 0) * 100, 1) AS delta_pct,
           c.rates_updated, c.mode, coalesce(p.name, c.actor_label) AS actor_name, c.reason,
           c.reverted_at, c.created_at
      FROM rev_rate_changes c
      JOIN room_types rt ON rt.id = c.room_type_id
      LEFT JOIN profiles p ON p.id = c.actor_profile
     WHERE c.property_id = p_property_id
     ORDER BY c.created_at DESC
     LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
  ) x;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION rev_rms_summary(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT jsonb_build_object(
    'ok', true,
    'mode', coalesce((SELECT mode FROM rev_settings WHERE property_id = p_property_id), 'manual'),
    'strategy', coalesce((SELECT strategy FROM rev_settings WHERE property_id = p_property_id), 'moderada'),
    'pending', (SELECT count(*) FROM rev_recommendations WHERE property_id = p_property_id
                   AND status = 'pending' AND action <> 'hold' AND stay_date >= CURRENT_DATE),
    'pending_14d', (SELECT count(*) FROM rev_recommendations WHERE property_id = p_property_id
                   AND status = 'pending' AND action <> 'hold'
                   AND stay_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 13),
    'increase', (SELECT count(*) FROM rev_recommendations WHERE property_id = p_property_id
                   AND status = 'pending' AND action = 'increase' AND stay_date >= CURRENT_DATE),
    'decrease', (SELECT count(*) FROM rev_recommendations WHERE property_id = p_property_id
                   AND status = 'pending' AND action = 'decrease' AND stay_date >= CURRENT_DATE),
    'last_run_at', (SELECT max(generated_at) FROM rev_rms_runs WHERE property_id = p_property_id),
    'applied_7d', (SELECT count(*) FROM rev_rate_changes WHERE property_id = p_property_id
                   AND mode <> 'undo' AND created_at > now() - interval '7 days'),
    'alerts_open', (SELECT count(*) FROM rev_alerts WHERE property_id = p_property_id AND status = 'open'),
    'parity_open', (SELECT count(*) FROM rev_alerts WHERE property_id = p_property_id
                   AND status = 'open' AND kind = 'parity'),
    'competitors', (SELECT count(*) FROM rev_competitors WHERE property_id = p_property_id AND active)
  ) INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION rev_settings_get(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_settings jsonb;
  v_limits jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT to_jsonb(s) - 'property_id' INTO v_settings FROM rev_settings s WHERE s.property_id = p_property_id;
  IF v_settings IS NULL THEN
    -- Padrões (registro criado na primeira gravação ou geração).
    SELECT to_jsonb(d) - 'property_id' INTO v_settings FROM (
      SELECT p_property_id AS property_id, 'manual'::text AS mode, 'moderada'::text AS strategy,
             78::numeric AS target_occupancy, 20::numeric AS max_change_pct,
             8::numeric AS autopilot_max_change_pct, 2 AS autopilot_min_days_out,
             30 AS autopilot_max_per_run, 0.60::numeric AS autopilot_min_confidence,
             2::numeric AS parity_tolerance_pct, 5 AS rounding, 30 AS horizon_days,
             NULL::timestamptz AS updated_at, NULL::text AS updated_by
    ) d;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'room_type_id', rt.id, 'room_type_name', rt.name, 'default_price', rt.default_price,
           'floor_price', coalesce(l.floor_price, round(rt.default_price * 0.7)),
           'ceiling_price', coalesce(l.ceiling_price, round(rt.default_price * 2.0)),
           'custom', l.room_type_id IS NOT NULL
         ) ORDER BY rt.default_price), '[]'::jsonb)
    INTO v_limits
    FROM room_types rt
    LEFT JOIN rev_room_limits l ON l.property_id = p_property_id AND l.room_type_id = rt.id
   WHERE rt.property_id = p_property_id AND rt.active AND coalesce(rt.default_price, 0) > 0;

  RETURN jsonb_build_object('ok', true, 'settings', v_settings, 'limits', v_limits);
END;
$$;

CREATE OR REPLACE FUNCTION rev_settings_save(p_property_id text, p_settings jsonb, p_limits jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor text := _rev_actor_profile();
  l jsonb;
  v_floor numeric;
  v_ceil numeric;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  p_settings := coalesce(p_settings, '{}'::jsonb);

  INSERT INTO rev_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
  UPDATE rev_settings SET
    mode                     = coalesce(p_settings ->> 'mode', mode),
    strategy                 = coalesce(p_settings ->> 'strategy', strategy),
    target_occupancy         = coalesce((p_settings ->> 'target_occupancy')::numeric, target_occupancy),
    max_change_pct           = coalesce((p_settings ->> 'max_change_pct')::numeric, max_change_pct),
    autopilot_max_change_pct = coalesce((p_settings ->> 'autopilot_max_change_pct')::numeric, autopilot_max_change_pct),
    autopilot_min_days_out   = coalesce((p_settings ->> 'autopilot_min_days_out')::int, autopilot_min_days_out),
    autopilot_max_per_run    = coalesce((p_settings ->> 'autopilot_max_per_run')::int, autopilot_max_per_run),
    autopilot_min_confidence = coalesce((p_settings ->> 'autopilot_min_confidence')::numeric, autopilot_min_confidence),
    parity_tolerance_pct     = coalesce((p_settings ->> 'parity_tolerance_pct')::numeric, parity_tolerance_pct),
    rounding                 = coalesce((p_settings ->> 'rounding')::int, rounding),
    horizon_days             = coalesce((p_settings ->> 'horizon_days')::int, horizon_days),
    updated_at               = now(),
    updated_by               = coalesce(v_actor, auth.uid()::text)
  WHERE property_id = p_property_id;

  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(p_limits, '[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM room_types WHERE id = l ->> 'room_type_id' AND property_id = p_property_id) THEN
      RAISE EXCEPTION 'room_type_not_found' USING ERRCODE = '22023';
    END IF;
    v_floor := (l ->> 'floor_price')::numeric;
    v_ceil := (l ->> 'ceiling_price')::numeric;
    IF v_floor IS NULL OR v_ceil IS NULL OR v_floor <= 0 OR v_ceil < v_floor THEN
      RAISE EXCEPTION 'invalid_limits' USING ERRCODE = '22023';
    END IF;
    INSERT INTO rev_room_limits (property_id, room_type_id, floor_price, ceiling_price, updated_at)
    VALUES (p_property_id, l ->> 'room_type_id', v_floor, v_ceil, now())
    ON CONFLICT (property_id, room_type_id)
      DO UPDATE SET floor_price = EXCLUDED.floor_price, ceiling_price = EXCLUDED.ceiling_price, updated_at = now();
  END LOOP;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.settings_updated', 'platform', auth.uid()::text, 'manager', 'rev_settings',
          p_property_id, jsonb_build_object('settings', p_settings, 'limits', p_limits));

  RETURN rev_settings_get(p_property_id);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 8. RPCs públicas · comp set, paridade, alertas, calendário
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION rev_compset_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'name', c.name, 'url', c.url, 'stars', c.stars, 'distance_km', c.distance_km,
           'room_category', c.room_category, 'weight', c.weight, 'active', c.active, 'notes', c.notes,
           'external_ref', c.external_ref,
           'observations', (SELECT count(*) FROM rev_comp_rates cr WHERE cr.competitor_id = c.id),
           'last_collected_at', (SELECT max(collected_at) FROM rev_comp_rates cr WHERE cr.competitor_id = c.id),
           'avg_next_7d', (
             SELECT round(avg(x.price), 2) FROM (
               SELECT DISTINCT ON (cr.stay_date) cr.price
                 FROM rev_comp_rates cr
                WHERE cr.competitor_id = c.id AND NOT cr.is_sold_out
                  AND cr.stay_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 6
                ORDER BY cr.stay_date, cr.collected_at DESC) x)
         ) ORDER BY c.active DESC, c.name), '[]'::jsonb)
    INTO v
    FROM rev_competitors c WHERE c.property_id = p_property_id;
  RETURN jsonb_build_object('ok', true, 'competitors', v);
END;
$$;

CREATE OR REPLACE FUNCTION rev_competitor_save(p_property_id text, p_competitor jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text := nullif(p_competitor ->> 'id', '');
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF length(trim(coalesce(p_competitor ->> 'name', ''))) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required');
  END IF;
  IF v_id IS NULL THEN
    IF (SELECT count(*) FROM rev_competitors WHERE property_id = p_property_id AND active) >= 12 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'too_many_competitors');
    END IF;
    INSERT INTO rev_competitors (property_id, name, url, stars, distance_km, room_category, weight, notes, external_ref)
    VALUES (p_property_id, trim(p_competitor ->> 'name'), nullif(trim(p_competitor ->> 'url'), ''),
            nullif(p_competitor ->> 'stars', '')::smallint, nullif(p_competitor ->> 'distance_km', '')::numeric,
            nullif(trim(p_competitor ->> 'room_category'), ''), coalesce(nullif(p_competitor ->> 'weight', '')::numeric, 1),
            nullif(trim(p_competitor ->> 'notes'), ''), nullif(trim(p_competitor ->> 'external_ref'), ''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE rev_competitors SET
      name = trim(p_competitor ->> 'name'),
      url = nullif(trim(p_competitor ->> 'url'), ''),
      stars = nullif(p_competitor ->> 'stars', '')::smallint,
      distance_km = nullif(p_competitor ->> 'distance_km', '')::numeric,
      room_category = nullif(trim(p_competitor ->> 'room_category'), ''),
      weight = coalesce(nullif(p_competitor ->> 'weight', '')::numeric, weight),
      notes = nullif(trim(p_competitor ->> 'notes'), ''),
      external_ref = nullif(trim(p_competitor ->> 'external_ref'), ''),
      updated_at = now()
    WHERE id = v_id AND property_id = p_property_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  END IF;
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.competitor_saved', 'platform', auth.uid()::text, 'manager', 'competitor', v_id,
          p_competitor - 'id');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'error', 'duplicate_name');
END;
$$;

CREATE OR REPLACE FUNCTION rev_competitor_set_active(p_property_id text, p_id text, p_active boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  UPDATE rev_competitors SET active = coalesce(p_active, false), updated_at = now()
   WHERE id = p_id AND property_id = p_property_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.competitor_saved', 'platform', auth.uid()::text, 'manager', 'competitor', p_id,
          jsonb_build_object('active', p_active));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION rev_comp_rate_add(
  p_property_id text, p_competitor_id text, p_stay_date date, p_price numeric,
  p_channel text DEFAULT 'booking_com', p_is_sold_out boolean DEFAULT false, p_room_category text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF p_stay_date IS NULL OR p_stay_date < CURRENT_DATE - 60 OR p_stay_date > CURRENT_DATE + 365 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END IF;
  IF NOT coalesce(p_is_sold_out, false) AND (p_price IS NULL OR p_price <= 0 OR p_price > 100000) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_price');
  END IF;
  v_id := _rev_comp_rate_record(p_property_id, p_competitor_id, p_stay_date, p_price, p_channel,
                                p_is_sold_out, p_room_category, 'manual', coalesce(_rev_actor_profile(), auth.uid()::text));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION
  WHEN check_violation THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_channel');
  WHEN invalid_parameter_value THEN RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- Importação em lote (CSV já parseado no cliente). Linhas:
--   { competitor, stay_date, price, channel?, sold_out?, room_category? }
-- `competitor` aceita id ou nome (sem diferenciar maiúsculas).
CREATE OR REPLACE FUNCTION _rev_comp_rates_import(p_property_id text, p_rows jsonb, p_source text, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  rw jsonb;
  i integer := 0;
  v_ok integer := 0;
  v_err jsonb := '[]'::jsonb;
  v_cmp text;
  v_date date;
  v_price numeric;
  v_sold boolean;
  v_channel text;
  v_actor text := p_actor;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_rows'); END IF;
  IF jsonb_array_length(p_rows) > 3000 THEN RETURN jsonb_build_object('ok', false, 'error', 'too_many_rows'); END IF;
  IF coalesce(p_source, 'csv') NOT IN ('csv', 'provider') THEN p_source := 'csv'; END IF;

  FOR rw IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    BEGIN
      SELECT id INTO v_cmp FROM rev_competitors
       WHERE property_id = p_property_id
         AND (id = rw ->> 'competitor' OR lower(trim(name)) = lower(trim(rw ->> 'competitor')))
       LIMIT 1;
      IF v_cmp IS NULL THEN
        v_err := v_err || jsonb_build_array(jsonb_build_object('row', i, 'error', 'concorrente desconhecido: ' || coalesce(rw ->> 'competitor', '—')));
        CONTINUE;
      END IF;
      v_date := (rw ->> 'stay_date')::date;
      v_sold := lower(coalesce(rw ->> 'sold_out', 'false')) IN ('true', '1', 'sim', 's', 'esgotado', 'yes');
      v_price := CASE WHEN v_sold THEN NULL ELSE replace(rw ->> 'price', ',', '.')::numeric END;
      v_channel := coalesce(nullif(lower(trim(rw ->> 'channel')), ''), 'booking_com');
      IF v_channel IN ('booking', 'booking.com') THEN v_channel := 'booking_com'; END IF;
      IF v_channel IN ('hoteis.com', 'hotels.com', 'hotels_com') THEN v_channel := 'hoteis_com'; END IF;
      IF v_date < CURRENT_DATE - 60 OR v_date > CURRENT_DATE + 365 THEN
        v_err := v_err || jsonb_build_array(jsonb_build_object('row', i, 'error', 'data fora da janela'));
        CONTINUE;
      END IF;
      IF NOT v_sold AND (v_price IS NULL OR v_price <= 0 OR v_price > 100000) THEN
        v_err := v_err || jsonb_build_array(jsonb_build_object('row', i, 'error', 'preço inválido'));
        CONTINUE;
      END IF;
      PERFORM _rev_comp_rate_record(p_property_id, v_cmp, v_date, v_price, v_channel, v_sold,
                                    nullif(trim(rw ->> 'room_category'), ''), p_source, v_actor);
      v_ok := v_ok + 1;
    EXCEPTION WHEN OTHERS THEN
      v_err := v_err || jsonb_build_array(jsonb_build_object('row', i, 'error', 'linha inválida'));
    END;
  END LOOP;

  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'revenue.comp_rates_imported', 'platform', coalesce(auth.uid()::text, p_actor),
          CASE WHEN auth.uid() IS NULL THEN 'system' ELSE 'manager' END, 'comp_rates',
          p_property_id, jsonb_build_object('inserted', v_ok, 'errors', jsonb_array_length(v_err), 'source', p_source));

  RETURN jsonb_build_object('ok', true, 'inserted', v_ok, 'total', i, 'errors', v_err);
END;
$$;

CREATE OR REPLACE FUNCTION rev_comp_rates_import(p_property_id text, p_rows jsonb, p_source text DEFAULT 'csv')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  RETURN _rev_comp_rates_import(p_property_id, p_rows, p_source, coalesce(_rev_actor_profile(), auth.uid()::text));
END;
$$;

CREATE OR REPLACE FUNCTION rev_comp_grid(p_property_id text, p_from date DEFAULT CURRENT_DATE, p_to date DEFAULT CURRENT_DATE + 13)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_base text;
  v_cmps jsonb;
  v_days jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF p_to < p_from THEN p_to := p_from; END IF;
  IF p_to - p_from > 62 THEN p_to := p_from + 62; END IF;
  v_base := _rev_base_room_type(p_property_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'stars', stars, 'distance_km', distance_km)
                            ORDER BY name), '[]'::jsonb)
    INTO v_cmps FROM rev_competitors WHERE property_id = p_property_id AND active;

  WITH dates AS (SELECT generate_series(p_from, p_to, interval '1 day')::date AS d),
  latest AS (
    SELECT DISTINCT ON (cr.competitor_id, cr.stay_date)
           cr.competitor_id, cr.stay_date, cr.price, cr.is_sold_out, cr.channel, cr.collected_at, cr.source
      FROM rev_comp_rates cr JOIN rev_competitors c ON c.id = cr.competitor_id AND c.active
     WHERE cr.property_id = p_property_id AND cr.stay_date BETWEEN p_from AND p_to
     ORDER BY cr.competitor_id, cr.stay_date, cr.collected_at DESC
  ),
  agg AS (
    SELECT stay_date AS d,
           jsonb_object_agg(competitor_id, jsonb_build_object(
             'price', price, 'sold_out', is_sold_out, 'channel', channel,
             'collected_at', collected_at, 'source', source)) AS comp,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY price) FILTER (WHERE NOT is_sold_out) AS median,
           min(price) AS min_price, max(price) AS max_price,
           count(*) FILTER (WHERE is_sold_out) AS sold_out
      FROM latest GROUP BY stay_date
  ),
  ev AS (
    SELECT dt.d, string_agg(e.name, ' · ' ORDER BY abs(e.impact_pct) DESC) AS names
      FROM dates dt JOIN rev_calendar_events e ON (e.property_id = p_property_id OR e.property_id IS NULL)
       AND dt.d BETWEEN e.date_start AND e.date_end
     GROUP BY dt.d
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'date', dt.d,
           'our_price', CASE WHEN v_base IS NULL THEN NULL ELSE _rev_direct_price(p_property_id, v_base, dt.d) END,
           'comp', coalesce(agg.comp, '{}'::jsonb),
           'median', round(agg.median::numeric, 2), 'min', agg.min_price, 'max', agg.max_price,
           'sold_out', coalesce(agg.sold_out, 0),
           'gap_pct', CASE WHEN agg.median IS NULL OR v_base IS NULL THEN NULL
                           ELSE round(((_rev_direct_price(p_property_id, v_base, dt.d) - agg.median::numeric)
                                       / agg.median::numeric * 100), 1) END,
           'rank', CASE WHEN v_base IS NULL OR agg.comp IS NULL THEN NULL ELSE 1 + (
                     SELECT count(*) FROM latest l WHERE l.stay_date = dt.d AND NOT l.is_sold_out
                        AND l.price < _rev_direct_price(p_property_id, v_base, dt.d)) END,
           'event', ev.names
         ) ORDER BY dt.d), '[]'::jsonb)
    INTO v_days
    FROM dates dt LEFT JOIN agg ON agg.d = dt.d LEFT JOIN ev ON ev.d = dt.d;

  RETURN jsonb_build_object('ok', true, 'base_room_type_id', v_base,
                            'base_room_type_name', (SELECT name FROM room_types WHERE id = v_base),
                            'competitors', v_cmps, 'days', v_days);
END;
$$;

CREATE OR REPLACE FUNCTION rev_comp_rate_history(p_property_id text, p_competitor_id text, p_stay_date date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', cr.id, 'price', cr.price, 'sold_out', cr.is_sold_out, 'channel', cr.channel,
           'source', cr.source, 'collected_at', cr.collected_at,
           'collected_by', coalesce(p.name, cr.collected_by)
         ) ORDER BY cr.collected_at DESC), '[]'::jsonb)
    INTO v
    FROM rev_comp_rates cr LEFT JOIN profiles p ON p.id = cr.collected_by
   WHERE cr.property_id = p_property_id AND cr.competitor_id = p_competitor_id AND cr.stay_date = p_stay_date;
  RETURN jsonb_build_object('ok', true, 'rows', v);
END;
$$;

CREATE OR REPLACE FUNCTION rev_parity_add(
  p_property_id text, p_stay_date date, p_room_type_id text, p_channel text, p_ota_price numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF p_stay_date IS NULL OR p_stay_date < CURRENT_DATE - 30 OR p_stay_date > CURRENT_DATE + 365 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END IF;
  v := _rev_parity_record(p_property_id, p_stay_date, p_room_type_id, p_channel, p_ota_price, 'manual',
                          coalesce(_rev_actor_profile(), auth.uid()::text));
  RETURN jsonb_build_object('ok', true) || v;
EXCEPTION
  WHEN check_violation THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_channel');
  WHEN invalid_parameter_value THEN RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- Linhas: { stay_date, room_type (id, código ou nome), channel, price }
CREATE OR REPLACE FUNCTION rev_parity_import(p_property_id text, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  rw jsonb;
  i integer := 0;
  v_ok integer := 0;
  v_err jsonb := '[]'::jsonb;
  v_rt text;
  v_channel text;
  v_actor text := coalesce(_rev_actor_profile(), auth.uid()::text);
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF jsonb_typeof(p_rows) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_rows'); END IF;
  IF jsonb_array_length(p_rows) > 3000 THEN RETURN jsonb_build_object('ok', false, 'error', 'too_many_rows'); END IF;
  FOR rw IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    BEGIN
      SELECT id INTO v_rt FROM room_types
       WHERE property_id = p_property_id
         AND (id = rw ->> 'room_type' OR lower(code) = lower(trim(rw ->> 'room_type'))
              OR lower(name) = lower(trim(rw ->> 'room_type')))
       LIMIT 1;
      IF v_rt IS NULL THEN
        v_err := v_err || jsonb_build_array(jsonb_build_object('row', i, 'error', 'tipo de quarto desconhecido'));
        CONTINUE;
      END IF;
      v_channel := lower(trim(coalesce(rw ->> 'channel', '')));
      IF v_channel IN ('booking', 'booking.com') THEN v_channel := 'booking_com'; END IF;
      IF v_channel IN ('hoteis.com', 'hotels.com', 'hotels_com') THEN v_channel := 'hoteis_com'; END IF;
      PERFORM _rev_parity_record(p_property_id, (rw ->> 'stay_date')::date, v_rt, v_channel,
                                 replace(rw ->> 'price', ',', '.')::numeric, 'csv', v_actor);
      v_ok := v_ok + 1;
    EXCEPTION WHEN OTHERS THEN
      v_err := v_err || jsonb_build_array(jsonb_build_object('row', i, 'error', 'linha inválida'));
    END;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'inserted', v_ok, 'total', i, 'errors', v_err);
END;
$$;

CREATE OR REPLACE FUNCTION rev_parity_overview(p_property_id text, p_from date DEFAULT CURRENT_DATE, p_to date DEFAULT CURRENT_DATE + 29)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
  v_counts jsonb;
  v_channels jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF p_to - p_from > 90 THEN p_to := p_from + 90; END IF;

  WITH latest AS (
    SELECT DISTINCT ON (pc.stay_date, pc.room_type_id, pc.channel) pc.*
      FROM rev_parity_checks pc
     WHERE pc.property_id = p_property_id AND pc.stay_date BETWEEN p_from AND p_to
     ORDER BY pc.stay_date, pc.room_type_id, pc.channel, pc.collected_at DESC
  ),
  r AS (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', l.id, 'stay_date', l.stay_date, 'room_type_id', l.room_type_id, 'room_type_name', rt.name,
             'channel', l.channel, 'ota_price', l.ota_price, 'direct_price', l.direct_price,
             'current_direct_price', _rev_direct_price(p_property_id, l.room_type_id, l.stay_date),
             'diff_pct', l.diff_pct, 'status', l.status, 'source', l.source, 'collected_at', l.collected_at
           ) ORDER BY l.stay_date, rt.default_price, l.channel), '[]'::jsonb) AS v
      FROM latest l JOIN room_types rt ON rt.id = l.room_type_id
  ),
  c AS (
    SELECT jsonb_build_object(
             'total', count(*), 'ok', count(*) FILTER (WHERE status = 'ok'),
             'undercut', count(*) FILTER (WHERE status = 'undercut'),
             'above', count(*) FILTER (WHERE status = 'above'),
             'parity_index', CASE WHEN count(*) = 0 THEN NULL
                                  ELSE round(count(*) FILTER (WHERE status <> 'undercut')::numeric / count(*) * 100, 1) END) AS v
      FROM latest
  ),
  ch AS (
    SELECT coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'total', total, 'undercut', undercut,
                                                 'avg_diff_pct', avg_diff) ORDER BY channel), '[]'::jsonb) AS v
      FROM (SELECT channel, count(*) AS total, count(*) FILTER (WHERE status = 'undercut') AS undercut,
                   round(avg(diff_pct), 1) AS avg_diff
              FROM latest GROUP BY channel) x
  )
  SELECT r.v, c.v, ch.v INTO v_rows, v_counts, v_channels FROM r, c, ch;

  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'counts', v_counts, 'channels', v_channels);
END;
$$;

CREATE OR REPLACE FUNCTION rev_alerts_list(p_property_id text, p_status text DEFAULT 'open')
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT coalesce(jsonb_agg(to_jsonb(a) - 'property_id'
           ORDER BY CASE a.severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, a.stay_date NULLS LAST,
                    a.created_at DESC), '[]'::jsonb)
    INTO v
    FROM (SELECT * FROM rev_alerts
           WHERE property_id = p_property_id AND (p_status = 'all' OR status = p_status)
           ORDER BY created_at DESC LIMIT 200) a;
  RETURN jsonb_build_object('ok', true, 'alerts', v);
END;
$$;

CREATE OR REPLACE FUNCTION rev_alert_update(p_property_id text, p_id text, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  IF p_status NOT IN ('open', 'acknowledged', 'resolved') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;
  UPDATE rev_alerts
     SET status = p_status,
         resolved_at = CASE WHEN p_status = 'resolved' THEN now() ELSE NULL END,
         resolved_by = CASE WHEN p_status = 'resolved' THEN coalesce(_rev_actor_profile(), auth.uid()::text) ELSE NULL END
   WHERE id = p_id AND property_id = p_property_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION rev_events_list(p_property_id text, p_from date DEFAULT CURRENT_DATE, p_to date DEFAULT CURRENT_DATE + 120)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'name', e.name, 'kind', e.kind, 'date_start', e.date_start, 'date_end', e.date_end,
           'impact_pct', e.impact_pct, 'city', e.city, 'notes', e.notes,
           'scope', CASE WHEN e.property_id IS NULL THEN 'nacional' ELSE 'hotel' END
         ) ORDER BY e.date_start, e.name), '[]'::jsonb)
    INTO v
    FROM rev_calendar_events e
   WHERE (e.property_id = p_property_id OR e.property_id IS NULL)
     AND e.date_end >= p_from AND e.date_start <= p_to;
  RETURN jsonb_build_object('ok', true, 'events', v);
END;
$$;

CREATE OR REPLACE FUNCTION rev_event_save(p_property_id text, p_event jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text := nullif(p_event ->> 'id', '');
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF v_id IS NULL THEN
    INSERT INTO rev_calendar_events (property_id, name, kind, date_start, date_end, impact_pct, city, notes, created_by)
    VALUES (p_property_id, trim(p_event ->> 'name'), coalesce(p_event ->> 'kind', 'evento'),
            (p_event ->> 'date_start')::date, coalesce((p_event ->> 'date_end')::date, (p_event ->> 'date_start')::date),
            coalesce((p_event ->> 'impact_pct')::numeric, 10), nullif(trim(p_event ->> 'city'), ''),
            nullif(trim(p_event ->> 'notes'), ''), coalesce(_rev_actor_profile(), auth.uid()::text))
    RETURNING id INTO v_id;
  ELSE
    UPDATE rev_calendar_events SET
      name = trim(p_event ->> 'name'), kind = coalesce(p_event ->> 'kind', kind),
      date_start = (p_event ->> 'date_start')::date,
      date_end = coalesce((p_event ->> 'date_end')::date, (p_event ->> 'date_start')::date),
      impact_pct = coalesce((p_event ->> 'impact_pct')::numeric, impact_pct),
      city = nullif(trim(p_event ->> 'city'), ''), notes = nullif(trim(p_event ->> 'notes'), '')
    WHERE id = v_id AND property_id = p_property_id;  -- calendário nacional não é editável
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION
  WHEN check_violation THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_event');
  WHEN not_null_violation THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_event');
  WHEN unique_violation THEN RETURN jsonb_build_object('ok', false, 'error', 'duplicate_event');
  WHEN invalid_datetime_format THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
END;
$$;

CREATE OR REPLACE FUNCTION rev_event_delete(p_property_id text, p_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  DELETE FROM rev_calendar_events WHERE id = p_id AND property_id = p_property_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 9. RPCs de IA · somente-leitura (ferramentas do copiloto) e persistência
-- ═══════════════════════════════════════════════════════════════════

-- Primeiro nome + inicial do sobrenome: minimiza dados pessoais enviados ao modelo.
CREATE OR REPLACE FUNCTION _ai_short_name(p_full text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_full IS NULL OR trim(p_full) = '' THEN 'Hóspede'
    WHEN position(' ' IN trim(p_full)) = 0 THEN trim(p_full)
    ELSE split_part(trim(p_full), ' ', 1) || ' '
         || left(regexp_replace(trim(p_full), '^.*\s', ''), 1) || '.'
  END;
$$;

CREATE OR REPLACE FUNCTION ai_reservations_lookup(
  p_property_id text,
  p_mode text DEFAULT 'arrivals',
  p_date date DEFAULT CURRENT_DATE,
  p_query text DEFAULT NULL,
  p_limit integer DEFAULT 30
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
  v_q text := nullif(lower(trim(coalesce(p_query, ''))), '');
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  p_limit := least(greatest(coalesce(p_limit, 30), 1), 60);
  p_date := coalesce(p_date, CURRENT_DATE);

  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v FROM (
    SELECT r.confirmation_code AS codigo,
           _ai_short_name(hg.full_name) AS hospede,
           r.status, r.channel AS canal, r.check_in_date AS chegada, r.check_out_date AS saida, r.nights AS noites,
           r.adults + r.children AS pessoas, r.total_amount AS total,
           (SELECT string_agg(DISTINCT rt.name, ', ') FROM reservation_items ri
              JOIN room_types rt ON rt.id = ri.room_type_id WHERE ri.reservation_id = r.id) AS tipo_quarto,
           (SELECT string_agg(DISTINCT rm.number, ', ') FROM reservation_items ri
              JOIN rooms rm ON rm.id = ri.room_id WHERE ri.reservation_id = r.id) AS quarto,
           (SELECT sum(f.balance) FROM folios f WHERE f.reservation_id = r.id) AS saldo_aberto,
           r.payment_status AS pagamento
      FROM reservations r
      LEFT JOIN hotel_guests hg ON hg.id = r.primary_guest_id
     WHERE r.property_id = p_property_id
       AND CASE p_mode
             WHEN 'arrivals'   THEN r.check_in_date = p_date AND r.status IN ('tentative', 'confirmed', 'checked_in')
             WHEN 'departures' THEN r.check_out_date = p_date AND r.status IN ('confirmed', 'checked_in', 'checked_out')
             WHEN 'in_house'   THEN r.check_in_date <= p_date AND r.check_out_date > p_date
                                    AND r.status IN ('confirmed', 'checked_in')
             WHEN 'created'    THEN r.created_at::date = p_date
             WHEN 'cancelled'  THEN r.cancelled_at::date = p_date
             ELSE (v_q IS NULL OR lower(r.confirmation_code) LIKE '%' || v_q || '%'
                   OR lower(coalesce(hg.full_name, '')) LIKE '%' || v_q || '%')
                  AND r.check_out_date >= p_date - 30
           END
     ORDER BY r.check_in_date, r.confirmation_code
     LIMIT p_limit
  ) x;
  RETURN jsonb_build_object('ok', true, 'mode', p_mode, 'date', p_date, 'reservations', v);
END;
$$;

-- Fatos do dia (compartilhado entre o briefing e o copiloto).
CREATE OR REPLACE FUNCTION _ai_brief_facts(p_property_id text, p_date date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rooms integer;
  v jsonb;
BEGIN
  SELECT count(*) INTO v_rooms FROM rooms WHERE property_id = p_property_id AND active;

  WITH stays AS (
    SELECT ri.check_in_date, ri.check_out_date, ri.rate_amount / nullif(ri.nights, 0) AS nightly, r.status, r.id
      FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
     WHERE ri.property_id = p_property_id AND r.status IN ('tentative', 'confirmed', 'checked_in', 'checked_out')
  )
  SELECT jsonb_build_object(
    'data', p_date,
    'hotel', (SELECT name FROM properties WHERE id = p_property_id),
    'quartos_ativos', v_rooms,
    'chegadas', (SELECT count(*) FROM reservations WHERE property_id = p_property_id
                   AND check_in_date = p_date AND status IN ('tentative', 'confirmed', 'checked_in')),
    'chegadas_pendentes', (SELECT count(*) FROM reservations WHERE property_id = p_property_id
                   AND check_in_date = p_date AND status IN ('tentative', 'confirmed')),
    'saidas', (SELECT count(*) FROM reservations WHERE property_id = p_property_id
                   AND check_out_date = p_date AND status IN ('confirmed', 'checked_in', 'checked_out')),
    'hospedados', (SELECT count(*) FROM reservations WHERE property_id = p_property_id
                   AND check_in_date <= p_date AND check_out_date > p_date AND status IN ('confirmed', 'checked_in')),
    'quartos_vendidos_hoje', (SELECT count(*) FROM stays s WHERE s.check_in_date <= p_date AND s.check_out_date > p_date),
    'ocupacao_hoje_pct', CASE WHEN v_rooms = 0 THEN NULL ELSE round((SELECT count(*) FROM stays s
                            WHERE s.check_in_date <= p_date AND s.check_out_date > p_date)::numeric / v_rooms * 100, 1) END,
    'ocupacao_amanha_pct', CASE WHEN v_rooms = 0 THEN NULL ELSE round((SELECT count(*) FROM stays s
                            WHERE s.check_in_date <= p_date + 1 AND s.check_out_date > p_date + 1
                              AND s.status <> 'checked_out')::numeric / v_rooms * 100, 1) END,
    'ocupacao_7d_pct', CASE WHEN v_rooms = 0 THEN NULL ELSE round((SELECT count(*) FROM stays s
                            CROSS JOIN generate_series(p_date, p_date + 6, interval '1 day') g
                            WHERE s.check_in_date <= g::date AND s.check_out_date > g::date
                              AND s.status <> 'checked_out')::numeric / (v_rooms * 7) * 100, 1) END,
    'receita_hospedagem_ontem', (SELECT round(coalesce(sum(nightly), 0), 2) FROM stays s
                            WHERE s.check_in_date <= p_date - 1 AND s.check_out_date > p_date - 1),
    'adr_ontem', (SELECT round(avg(nightly), 2) FROM stays s
                            WHERE s.check_in_date <= p_date - 1 AND s.check_out_date > p_date - 1),
    'reservas_novas_24h', (SELECT count(*) FROM reservations WHERE property_id = p_property_id
                            AND created_at > now() - interval '24 hours'),
    'valor_reservas_novas_24h', (SELECT round(coalesce(sum(total_amount), 0), 2) FROM reservations
                            WHERE property_id = p_property_id AND created_at > now() - interval '24 hours'),
    'cancelamentos_24h', (SELECT count(*) FROM reservations WHERE property_id = p_property_id
                            AND cancelled_at > now() - interval '24 hours'),
    'saidas_com_saldo', (SELECT count(*) FROM reservations r WHERE r.property_id = p_property_id
                            AND r.check_out_date = p_date AND r.status IN ('confirmed', 'checked_in')
                            AND EXISTS (SELECT 1 FROM folios f WHERE f.reservation_id = r.id AND f.balance > 0)),
    'manutencao_urgente', (SELECT count(*) FROM maintenance_tickets WHERE property_id = p_property_id
                            AND status NOT IN ('resolved', 'closed', 'cancelled') AND priority IN ('urgent', 'high')),
    'governanca_pendente', (SELECT count(*) FROM housekeeping_tasks WHERE property_id = p_property_id
                            AND scheduled_for = p_date AND status IN ('pending', 'in_progress')),
    'nps_30d', (SELECT round(avg(nps_score), 1) FROM reservation_post_stay_surveys
                 WHERE property_id = p_property_id AND responded_at > now() - interval '30 days'),
    'avaliacoes_30d', (SELECT count(*) FROM reservation_post_stay_surveys
                 WHERE property_id = p_property_id AND responded_at > now() - interval '30 days'),
    'detratores_30d', (SELECT count(*) FROM reservation_post_stay_surveys
                 WHERE property_id = p_property_id AND responded_at > now() - interval '30 days' AND nps_score <= 6),
    'rms_pendentes', (SELECT count(*) FROM rev_recommendations WHERE property_id = p_property_id
                 AND status = 'pending' AND action <> 'hold' AND stay_date >= p_date),
    'rms_destaques', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                         'id', x.id, 'data', x.stay_date, 'tipo', x.name, 'atual', x.current_price,
                         'recomendado', x.recommended_price, 'variacao_pct', x.delta_pct)), '[]'::jsonb)
                       FROM (SELECT rr.id, rr.stay_date, rt.name, rr.current_price, rr.recommended_price, rr.delta_pct
                               FROM rev_recommendations rr JOIN room_types rt ON rt.id = rr.room_type_id
                              WHERE rr.property_id = p_property_id AND rr.status = 'pending'
                                AND rr.action <> 'hold' AND rr.stay_date BETWEEN p_date AND p_date + 13
                              ORDER BY abs(rr.delta_pct) DESC LIMIT 3) x),
    'alertas_paridade', (SELECT count(*) FROM rev_alerts WHERE property_id = p_property_id
                 AND status = 'open' AND kind = 'parity'),
    'proximo_evento', (SELECT jsonb_build_object('nome', e.name, 'inicio', e.date_start, 'fim', e.date_end)
                         FROM rev_calendar_events e
                        WHERE (e.property_id = p_property_id OR e.property_id IS NULL)
                          AND e.date_end >= p_date AND e.date_start <= p_date + 30
                        ORDER BY e.date_start LIMIT 1)
  ) INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION ai_brief_facts(p_property_id text, p_date date DEFAULT CURRENT_DATE)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  RETURN jsonb_build_object('ok', true, 'facts', _ai_brief_facts(p_property_id, coalesce(p_date, CURRENT_DATE)));
END;
$$;

CREATE OR REPLACE FUNCTION _ai_usage_add(
  p_property_id text, p_feature text, p_model text, p_key_source text,
  p_input integer, p_output integer, p_user uuid
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO ai_usage_log (property_id, feature, model, key_source, input_tokens, output_tokens, auth_user_id)
  VALUES (p_property_id, p_feature, p_model, p_key_source, coalesce(p_input, 0), coalesce(p_output, 0), p_user);
$$;

CREATE OR REPLACE FUNCTION _ai_daily_brief_store(
  p_property_id text, p_date date, p_content text, p_facts jsonb, p_model text,
  p_generated_by text, p_key_source text, p_input integer, p_output integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
BEGIN
  IF length(trim(coalesce(p_content, ''))) < 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_content');
  END IF;
  INSERT INTO ai_daily_briefs (property_id, brief_date, content, facts, model, generated_by)
  VALUES (p_property_id, p_date, left(trim(p_content), 4000), coalesce(p_facts, '{}'::jsonb), p_model, p_generated_by)
  ON CONFLICT (property_id, brief_date) DO UPDATE
    SET content = EXCLUDED.content, facts = EXCLUDED.facts, model = EXCLUDED.model,
        generated_by = EXCLUDED.generated_by, created_at = now()
  RETURNING id INTO v_id;
  IF p_key_source IN ('hotel', 'platform') THEN
    PERFORM _ai_usage_add(p_property_id, 'daily_brief', p_model, p_key_source, p_input, p_output, auth.uid());
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION ai_daily_brief_save(
  p_property_id text, p_date date, p_content text, p_facts jsonb, p_model text,
  p_key_source text DEFAULT NULL, p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  RETURN _ai_daily_brief_store(p_property_id, coalesce(p_date, CURRENT_DATE), p_content, p_facts, p_model,
                               coalesce(_rev_actor_profile(), auth.uid()::text), p_key_source,
                               p_input_tokens, p_output_tokens);
END;
$$;

CREATE OR REPLACE FUNCTION ai_daily_brief_get(p_property_id text, p_date date DEFAULT CURRENT_DATE)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
  v_hist jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT to_jsonb(b) - 'property_id' INTO v FROM ai_daily_briefs b
   WHERE b.property_id = p_property_id AND b.brief_date = coalesce(p_date, CURRENT_DATE);
  SELECT coalesce(jsonb_agg(jsonb_build_object('brief_date', brief_date, 'model', model, 'created_at', created_at)
                            ORDER BY brief_date DESC), '[]'::jsonb)
    INTO v_hist FROM (SELECT brief_date, model, created_at FROM ai_daily_briefs
                       WHERE property_id = p_property_id ORDER BY brief_date DESC LIMIT 14) h;
  RETURN jsonb_build_object('ok', true, 'brief', v, 'history', v_hist);
END;
$$;

CREATE OR REPLACE FUNCTION ai_review_context(p_property_id text, p_survey_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT jsonb_build_object(
           'hotel', p.name,
           'cidade', p.location,
           'hospede_primeiro_nome', split_part(trim(coalesce(hg.full_name, 'Hóspede')), ' ', 1),
           'nps', s.nps_score, 'nota_quarto', s.rating_room, 'nota_atendimento', s.rating_staff,
           'nota_cafe', s.rating_breakfast, 'nota_limpeza', s.rating_cleanliness,
           'comentario', s.feedback, 'respondido_em', s.responded_at,
           'chegada', r.check_in_date, 'saida', r.check_out_date, 'noites', r.nights,
           'tipo_quarto', (SELECT string_agg(DISTINCT rt.name, ', ') FROM reservation_items ri
                             JOIN room_types rt ON rt.id = ri.room_type_id WHERE ri.reservation_id = r.id),
           'status', s.status)
    INTO v
    FROM reservation_post_stay_surveys s
    JOIN properties p ON p.id = s.property_id
    LEFT JOIN reservations r ON r.id = s.reservation_id
    LEFT JOIN hotel_guests hg ON hg.id = coalesce(s.guest_id, r.primary_guest_id)
   WHERE s.id = p_survey_id AND s.property_id = p_property_id;
  IF v IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'context', v);
END;
$$;

CREATE OR REPLACE FUNCTION ai_review_reply_get(p_property_id text, p_survey_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'member');
  SELECT to_jsonb(r) - 'property_id' INTO v FROM ai_review_replies r
   WHERE r.property_id = p_property_id AND r.survey_id = p_survey_id;
  RETURN jsonb_build_object('ok', true, 'reply', v);
END;
$$;

CREATE OR REPLACE FUNCTION ai_review_reply_save(
  p_property_id text, p_survey_id text, p_draft text, p_status text DEFAULT 'draft',
  p_model text DEFAULT NULL, p_key_source text DEFAULT NULL,
  p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_row ai_review_replies%ROWTYPE;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF NOT EXISTS (SELECT 1 FROM reservation_post_stay_surveys WHERE id = p_survey_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF p_status NOT IN ('draft', 'approved', 'discarded') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;
  IF length(trim(coalesce(p_draft, ''))) < 10 AND p_status <> 'discarded' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_draft');
  END IF;

  INSERT INTO ai_review_replies (property_id, survey_id, draft, status, model, created_by,
                                 approved_at, approved_by)
  VALUES (p_property_id, p_survey_id, left(trim(coalesce(p_draft, '')), 3000), p_status, p_model, auth.uid(),
          CASE WHEN p_status = 'approved' THEN now() END, CASE WHEN p_status = 'approved' THEN auth.uid() END)
  ON CONFLICT (survey_id) DO UPDATE SET
    draft = CASE WHEN EXCLUDED.draft = '' THEN ai_review_replies.draft ELSE EXCLUDED.draft END,
    status = EXCLUDED.status,
    model = coalesce(EXCLUDED.model, ai_review_replies.model),
    versions = ai_review_replies.versions + CASE WHEN EXCLUDED.model IS NOT NULL THEN 1 ELSE 0 END,
    updated_at = now(),
    approved_at = CASE WHEN EXCLUDED.status = 'approved' THEN now() ELSE NULL END,
    approved_by = CASE WHEN EXCLUDED.status = 'approved' THEN auth.uid() ELSE NULL END
  RETURNING * INTO v_row;

  IF p_key_source IN ('hotel', 'platform') THEN
    PERFORM _ai_usage_add(p_property_id, 'review_reply', p_model, p_key_source, p_input_tokens, p_output_tokens, auth.uid());
  END IF;
  IF p_status = 'approved' THEN
    INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES (p_property_id, 'ai.review_reply_approved', 'platform', auth.uid()::text, 'manager', 'survey', p_survey_id,
            jsonb_build_object('reply_id', v_row.id, 'versions', v_row.versions));
  END IF;
  RETURN jsonb_build_object('ok', true, 'reply', to_jsonb(v_row) - 'property_id');
END;
$$;

CREATE OR REPLACE FUNCTION ai_chat_threads(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'title', t.title, 'created_at', t.created_at, 'updated_at', t.updated_at,
           'messages', (SELECT count(*) FROM ai_messages m WHERE m.thread_id = t.id)
         ) ORDER BY t.updated_at DESC), '[]'::jsonb)
    INTO v
    FROM (SELECT * FROM ai_threads
           WHERE property_id = p_property_id AND auth_user_id = auth.uid() AND archived_at IS NULL
           ORDER BY updated_at DESC LIMIT 50) t;
  RETURN jsonb_build_object('ok', true, 'threads', v);
END;
$$;

CREATE OR REPLACE FUNCTION ai_chat_messages(p_property_id text, p_thread_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF NOT EXISTS (SELECT 1 FROM ai_threads WHERE id = p_thread_id AND property_id = p_property_id
                  AND auth_user_id = auth.uid()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'role', m.role, 'content', m.content, 'tool_calls', m.tool_calls,
           'proposals', m.proposals, 'model', m.model, 'created_at', m.created_at
         ) ORDER BY m.created_at, m.role DESC), '[]'::jsonb)
    INTO v FROM ai_messages m WHERE m.thread_id = p_thread_id;
  RETURN jsonb_build_object('ok', true, 'messages', v);
END;
$$;

CREATE OR REPLACE FUNCTION ai_chat_save_turn(
  p_property_id text, p_thread_id uuid, p_user_text text, p_assistant_text text,
  p_tool_calls jsonb DEFAULT '[]'::jsonb, p_proposals jsonb DEFAULT '[]'::jsonb,
  p_model text DEFAULT NULL, p_key_source text DEFAULT NULL,
  p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_thread uuid := p_thread_id;
  v_user_msg uuid;
  v_asst_msg uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  IF length(trim(coalesce(p_user_text, ''))) = 0 OR length(trim(coalesce(p_assistant_text, ''))) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_message');
  END IF;
  IF v_thread IS NULL THEN
    INSERT INTO ai_threads (property_id, auth_user_id, title)
    VALUES (p_property_id, auth.uid(), left(regexp_replace(trim(p_user_text), '\s+', ' ', 'g'), 80))
    RETURNING id INTO v_thread;
  ELSIF NOT EXISTS (SELECT 1 FROM ai_threads WHERE id = v_thread AND property_id = p_property_id
                     AND auth_user_id = auth.uid() AND archived_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'thread_not_found');
  END IF;

  INSERT INTO ai_messages (thread_id, property_id, role, content, created_at)
  VALUES (v_thread, p_property_id, 'user', left(p_user_text, 4000), v_now)
  RETURNING id INTO v_user_msg;
  INSERT INTO ai_messages (thread_id, property_id, role, content, tool_calls, proposals, model,
                           input_tokens, output_tokens, created_at)
  VALUES (v_thread, p_property_id, 'assistant', left(p_assistant_text, 20000), coalesce(p_tool_calls, '[]'::jsonb),
          coalesce(p_proposals, '[]'::jsonb), p_model, p_input_tokens, p_output_tokens, v_now + interval '1 millisecond')
  RETURNING id INTO v_asst_msg;
  UPDATE ai_threads SET updated_at = now() WHERE id = v_thread;

  IF p_key_source IN ('hotel', 'platform') THEN
    PERFORM _ai_usage_add(p_property_id, 'copilot', p_model, p_key_source, p_input_tokens, p_output_tokens, auth.uid());
  END IF;
  RETURN jsonb_build_object('ok', true, 'thread_id', v_thread, 'user_message_id', v_user_msg,
                            'assistant_message_id', v_asst_msg);
END;
$$;

CREATE OR REPLACE FUNCTION ai_chat_archive(p_property_id text, p_thread_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  UPDATE ai_threads SET archived_at = now()
   WHERE id = p_thread_id AND property_id = p_property_id AND auth_user_id = auth.uid();
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION ai_usage_summary(p_property_id text, p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT coalesce(jsonb_agg(jsonb_build_object('feature', feature, 'calls', calls,
                                               'input_tokens', inp, 'output_tokens', outp) ORDER BY feature), '[]'::jsonb)
    INTO v FROM (
      SELECT feature, count(*) AS calls, sum(input_tokens) AS inp, sum(output_tokens) AS outp
        FROM ai_usage_log
       WHERE property_id = p_property_id
         AND created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
       GROUP BY feature) x;
  RETURN jsonb_build_object('ok', true, 'features', v);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 10. MCP · configuração (gerente) e chamada (pública, com chave)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION mcp_endpoint_get(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e mcp_endpoints%ROWTYPE;
  v_recent jsonb;
  v_stats jsonb;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  SELECT * INTO e FROM mcp_endpoints WHERE property_id = p_property_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('tool', tool, 'status', status, 'client_name', client_name,
                                               'created_at', created_at) ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_recent FROM (SELECT * FROM mcp_request_log WHERE property_id = p_property_id
                         ORDER BY created_at DESC LIMIT 25) l;
  SELECT jsonb_build_object(
           'calls_24h', count(*) FILTER (WHERE created_at > now() - interval '24 hours'),
           'calls_7d', count(*),
           'ok_7d', count(*) FILTER (WHERE status = 'ok'),
           'blocked_7d', count(*) FILTER (WHERE status IN ('unauthorized', 'rate_limited', 'disabled')))
    INTO v_stats FROM mcp_request_log
   WHERE property_id = p_property_id AND created_at > now() - interval '7 days';

  RETURN jsonb_build_object(
    'ok', true,
    'endpoint', jsonb_build_object(
      'enabled', coalesce(e.enabled, false), 'has_key', e.key_hash IS NOT NULL, 'key_prefix', e.key_prefix,
      'rate_limit_per_min', coalesce(e.rate_limit_per_min, 30), 'booking_base_url', e.booking_base_url,
      'instructions', e.instructions, 'requests_total', coalesce(e.requests_total, 0),
      'rotated_at', e.rotated_at, 'last_used_at', e.last_used_at, 'updated_at', e.updated_at),
    'recent', v_recent, 'stats', v_stats);
END;
$$;

CREATE OR REPLACE FUNCTION mcp_endpoint_save(
  p_property_id text, p_enabled boolean, p_rate_limit_per_min integer DEFAULT 30,
  p_booking_base_url text DEFAULT NULL, p_instructions text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  INSERT INTO mcp_endpoints (property_id, enabled, rate_limit_per_min, booking_base_url, instructions)
  VALUES (p_property_id, coalesce(p_enabled, false), coalesce(p_rate_limit_per_min, 30),
          nullif(trim(p_booking_base_url), ''), nullif(trim(p_instructions), ''))
  ON CONFLICT (property_id) DO UPDATE SET
    enabled = EXCLUDED.enabled, rate_limit_per_min = EXCLUDED.rate_limit_per_min,
    booking_base_url = EXCLUDED.booking_base_url, instructions = EXCLUDED.instructions, updated_at = now();
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'ai.mcp_configured', 'platform', auth.uid()::text, 'manager', 'mcp_endpoint', p_property_id,
          jsonb_build_object('enabled', p_enabled, 'rate_limit_per_min', p_rate_limit_per_min));
  RETURN mcp_endpoint_get(p_property_id);
EXCEPTION WHEN check_violation THEN
  RETURN jsonb_build_object('ok', false, 'error', 'invalid_settings');
END;
$$;

-- Gera chave nova (devolvida UMA vez). Guarda só o SHA-256.
CREATE OR REPLACE FUNCTION mcp_endpoint_rotate_key(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_key text;
BEGIN
  PERFORM _rev_require(p_property_id, 'manager');
  v_key := 'mh_mcp_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO mcp_endpoints (property_id, key_hash, key_prefix, rotated_at)
  VALUES (p_property_id, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), left(v_key, 14), now())
  ON CONFLICT (property_id) DO UPDATE SET
    key_hash = EXCLUDED.key_hash, key_prefix = EXCLUDED.key_prefix, rotated_at = now(), updated_at = now();
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, 'ai.mcp_key_rotated', 'platform', auth.uid()::text, 'manager', 'mcp_endpoint', p_property_id,
          jsonb_build_object('key_prefix', left(v_key, 14)));
  RETURN jsonb_build_object('ok', true, 'key', v_key, 'key_prefix', left(v_key, 14));
END;
$$;

-- Ponto único de entrada do servidor MCP. Autentica a chave, aplica o
-- rate limit (janela de 60 s), registra a chamada e executa a ferramenta
-- somente-leitura. Nunca devolve dados pessoais nem financeiros.
CREATE OR REPLACE FUNCTION mcp_call(
  p_property_id text, p_key text, p_tool text, p_args jsonb DEFAULT '{}'::jsonb,
  p_client text DEFAULT NULL, p_app_url text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e mcp_endpoints%ROWTYPE;
  v_recent integer;
  v_client text := left(nullif(trim(coalesce(p_client, '')), ''), 80);
  v_base text;
  v_in date; v_out date; v_from date; v_to date;
  v_adults integer; v_children integer;
  v_avail jsonb;
  v_result jsonb;
  v_link text;
BEGIN
  SELECT * INTO e FROM mcp_endpoints WHERE property_id = p_property_id;
  IF NOT FOUND OR NOT e.enabled THEN
    IF FOUND THEN
      INSERT INTO mcp_request_log (property_id, tool, status, client_name) VALUES (p_property_id, left(p_tool, 60), 'disabled', v_client);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'disabled');
  END IF;
  IF e.key_hash IS NULL OR p_key IS NULL
     OR encode(sha256(convert_to(p_key, 'UTF8')), 'hex') <> e.key_hash THEN
    INSERT INTO mcp_request_log (property_id, tool, status, client_name) VALUES (p_property_id, left(p_tool, 60), 'unauthorized', v_client);
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized');
  END IF;

  SELECT count(*) INTO v_recent FROM mcp_request_log
   WHERE property_id = p_property_id AND created_at > now() - interval '60 seconds'
     AND status IN ('ok', 'error');
  IF v_recent >= e.rate_limit_per_min THEN
    INSERT INTO mcp_request_log (property_id, tool, status, client_name) VALUES (p_property_id, left(p_tool, 60), 'rate_limited', v_client);
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited', 'retry_after', 60);
  END IF;

  v_base := coalesce(e.booking_base_url,
                     CASE WHEN p_app_url ~ '^https?://' THEN rtrim(p_app_url, '/') || '/book/' || p_property_id END);

  BEGIN
    IF p_tool IN ('__auth', 'initialize', 'server/discover', 'tools/list', 'ping') THEN
      -- Métodos de protocolo: só autenticam (e entram no log/limite).
      v_result := jsonb_build_object('authorized', true, 'instructions', e.instructions);

    ELSIF p_tool = 'hotel_info' THEN
      SELECT jsonb_build_object(
               'hotel_id', p.id, 'nome', coalesce(h.trade_name, p.name), 'cidade', p.location,
               'estrelas', h.star_rating, 'quartos', h.total_rooms,
               'check_in', to_char(h.default_check_in_time, 'HH24:MI'),
               'check_out', to_char(h.default_check_out_time, 'HH24:MI'),
               'moeda', coalesce(h.currency, 'BRL'),
               'politicas', coalesce(p.policies, '{}'::jsonb),
               'tipos_de_quarto', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', rt.id, 'nome', rt.name, 'descricao', rt.description,
                    'capacidade', rt.max_occupancy, 'adultos_max', rt.max_adults, 'criancas_max', rt.max_children,
                    'area_m2', rt.base_size_sqm, 'comodidades', to_jsonb(rt.amenities),
                    'a_partir_de', rt.default_price) ORDER BY rt.display_order NULLS LAST, rt.default_price), '[]'::jsonb)
                  FROM room_types rt WHERE rt.property_id = p.id AND rt.active),
               'link_reserva', v_base,
               'instrucoes_do_hotel', e.instructions)
        INTO v_result
        FROM properties p LEFT JOIN hotels h ON h.property_id = p.id
       WHERE p.id = p_property_id AND p.status = 'active';
      IF v_result IS NULL THEN
        RAISE EXCEPTION 'property_not_found' USING ERRCODE = '22023';
      END IF;

    ELSIF p_tool IN ('availability', 'booking_link') THEN
      v_in := (p_args ->> 'check_in')::date;
      v_out := (p_args ->> 'check_out')::date;
      v_adults := least(greatest(coalesce((p_args ->> 'adults')::int, 2), 1), 12);
      v_children := least(greatest(coalesce((p_args ->> 'children')::int, 0), 0), 8);
      IF v_in IS NULL OR v_out IS NULL OR v_out <= v_in THEN
        RAISE EXCEPTION 'check_out deve ser depois de check_in (AAAA-MM-DD)' USING ERRCODE = '22023';
      END IF;
      IF v_in < CURRENT_DATE OR v_in > CURRENT_DATE + 365 OR v_out - v_in > 30 THEN
        RAISE EXCEPTION 'datas fora da janela: chegada entre hoje e 365 dias, até 30 noites' USING ERRCODE = '22023';
      END IF;
      v_link := CASE WHEN v_base IS NULL THEN NULL ELSE v_base
                  || '?checkin=' || v_in || '&checkout=' || v_out || '&adults=' || v_adults
                  || CASE WHEN v_children > 0 THEN '&children=' || v_children ELSE '' END
                  || CASE WHEN p_tool = 'booking_link' AND nullif(p_args ->> 'room_type_id', '') IS NOT NULL
                          THEN '&room_type=' || (p_args ->> 'room_type_id') ELSE '' END
                  || '&utm_source=mcp' END;

      IF p_tool = 'booking_link' THEN
        v_result := jsonb_build_object('link_reserva', v_link, 'check_in', v_in, 'check_out', v_out,
                                       'adultos', v_adults, 'criancas', v_children);
      ELSE
        v_avail := public_availability(p_property_id, v_in, v_out - 1);
        IF NOT coalesce((v_avail ->> 'ok')::boolean, false) THEN
          RAISE EXCEPTION 'property_not_found' USING ERRCODE = '22023';
        END IF;
        SELECT jsonb_build_object(
                 'check_in', v_in, 'check_out', v_out, 'noites', v_out - v_in,
                 'adultos', v_adults, 'criancas', v_children, 'moeda', 'BRL',
                 'opcoes', coalesce(jsonb_agg(o ORDER BY (o ->> 'total')::numeric NULLS LAST), '[]'::jsonb),
                 'link_reserva', v_link)
          INTO v_result
          FROM (
            SELECT jsonb_build_object(
                     'room_type_id', rt ->> 'id', 'nome', rt ->> 'name',
                     'capacidade', (rt ->> 'max_occupancy')::int,
                     'disponivel', bool_and((a ->> 'available')::int > 0 AND NOT (a ->> 'stop_sell')::boolean),
                     'quartos_livres_min', min((a ->> 'available')::int),
                     'total', CASE WHEN bool_and((a ->> 'available')::int > 0 AND NOT (a ->> 'stop_sell')::boolean)
                                   THEN round(sum((a ->> 'min_price')::numeric), 2) END,
                     'media_noite', round(avg((a ->> 'min_price')::numeric), 2),
                     'noites', jsonb_agg(jsonb_build_object('data', a ->> 'date', 'preco', (a ->> 'min_price')::numeric,
                                                             'livres', (a ->> 'available')::int) ORDER BY a ->> 'date')
                   ) AS o
              FROM jsonb_array_elements(v_avail -> 'roomTypes') rt
              JOIN jsonb_array_elements(v_avail -> 'availability') a ON a ->> 'room_type_id' = rt ->> 'id'
             WHERE (rt ->> 'max_occupancy')::int >= v_adults + v_children
             GROUP BY rt ->> 'id', rt ->> 'name', rt ->> 'max_occupancy'
          ) x;
      END IF;

    ELSIF p_tool = 'rates' THEN
      v_from := coalesce((p_args ->> 'date_from')::date, CURRENT_DATE);
      v_to := coalesce((p_args ->> 'date_to')::date, v_from + 13);
      IF v_from < CURRENT_DATE OR v_to < v_from OR v_to - v_from > 30 OR v_from > CURRENT_DATE + 365 THEN
        RAISE EXCEPTION 'janela inválida: de hoje em diante, no máximo 31 dias' USING ERRCODE = '22023';
      END IF;
      v_avail := public_availability(p_property_id, v_from, v_to);
      SELECT jsonb_build_object(
               'de', v_from, 'ate', v_to, 'moeda', 'BRL',
               'tarifas', coalesce(jsonb_agg(jsonb_build_object(
                  'data', a ->> 'date', 'room_type_id', a ->> 'room_type_id',
                  'tipo', (SELECT r2 ->> 'name' FROM jsonb_array_elements(v_avail -> 'roomTypes') r2
                            WHERE r2 ->> 'id' = a ->> 'room_type_id'),
                  'preco_a_partir_de', (a ->> 'min_price')::numeric,
                  'disponivel', (a ->> 'available')::int > 0 AND NOT (a ->> 'stop_sell')::boolean
               ) ORDER BY a ->> 'date', a ->> 'room_type_id'), '[]'::jsonb),
               'link_reserva', v_base)
        INTO v_result
        FROM jsonb_array_elements(coalesce(v_avail -> 'availability', '[]'::jsonb)) a;

    ELSE
      RAISE EXCEPTION 'ferramenta desconhecida' USING ERRCODE = '22023';
    END IF;
  EXCEPTION
    WHEN invalid_parameter_value OR invalid_datetime_format OR datetime_field_overflow
         OR invalid_text_representation THEN
      INSERT INTO mcp_request_log (property_id, tool, status, client_name) VALUES (p_property_id, left(p_tool, 60), 'error', v_client);
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_arguments', 'message', SQLERRM);
  END;

  INSERT INTO mcp_request_log (property_id, tool, status, client_name) VALUES (p_property_id, left(p_tool, 60), 'ok', v_client);
  UPDATE mcp_endpoints SET last_used_at = now(), requests_total = requests_total + 1 WHERE property_id = p_property_id;
  RETURN jsonb_build_object('ok', true, 'result', v_result);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 11. Privilégios das funções
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       -- lista explícita: não mexe em funções de outras migrations
       AND p.proname = ANY (ARRAY[
         '_ai_brief_facts', '_ai_daily_brief_store', '_ai_short_name', '_ai_usage_add',
         '_rev_actor_profile', '_rev_alert_open', '_rev_base_room_type', '_rev_comp_rate_record',
         '_rev_comp_rates_import', '_rev_direct_price', '_rev_easter', '_rev_parity_record', '_rev_require',
         '_rev_rms_apply', '_rev_rms_generate', 'ai_brief_facts', 'ai_chat_archive',
         'ai_chat_messages', 'ai_chat_save_turn', 'ai_chat_threads', 'ai_daily_brief_get',
         'ai_daily_brief_save', 'ai_reservations_lookup', 'ai_review_context', 'ai_review_reply_get',
         'ai_review_reply_save', 'ai_usage_summary', 'mcp_call', 'mcp_endpoint_get',
         'mcp_endpoint_rotate_key', 'mcp_endpoint_save', 'rev_alert_update', 'rev_alerts_list',
         'rev_comp_grid', 'rev_comp_rate_add', 'rev_comp_rate_history', 'rev_comp_rates_import',
         'rev_competitor_save', 'rev_competitor_set_active', 'rev_compset_list', 'rev_event_delete',
         'rev_event_save', 'rev_events_list', 'rev_parity_add', 'rev_parity_import',
         'rev_parity_overview', 'rev_rms_apply', 'rev_rms_apply_bulk', 'rev_rms_audit',
         'rev_rms_generate', 'rev_rms_get', 'rev_rms_list', 'rev_rms_reject',
         'rev_rms_summary', 'rev_rms_undo', 'rev_settings_get', 'rev_settings_save'
       ])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    IF f.proname NOT LIKE '\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END;
$$;

-- O servidor MCP chama com a chave publishable (anon); a checagem é a chave do hotel.
GRANT EXECUTE ON FUNCTION mcp_call(text, text, text, jsonb, text, text) TO anon;
-- Helpers puros (sem acesso a dados) liberados para uso em consultas.
GRANT EXECUTE ON FUNCTION _rev_easter(integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 12. SEED
-- ═══════════════════════════════════════════════════════════════════

-- 12.1 Calendário nacional: feriados fixos e móveis (Páscoa calculada) do
-- ano corrente e do próximo; Réveillon e Carnaval com janela estendida.
INSERT INTO rev_calendar_events (property_id, name, kind, date_start, date_end, impact_pct, notes, created_by)
SELECT NULL, x.name, x.kind, x.ds, x.de, x.impact, x.notes, 'seed'
  FROM generate_series(extract(year FROM CURRENT_DATE)::int, extract(year FROM CURRENT_DATE)::int + 1) AS y(yr)
  CROSS JOIN LATERAL (VALUES
    ('Confraternização Universal', 'feriado_nacional', make_date(y.yr, 1, 1),  make_date(y.yr, 1, 1),  20::numeric, 'Volta do Réveillon'),
    ('Carnaval',                   'feriado_nacional', _rev_easter(y.yr) - 51, _rev_easter(y.yr) - 46, 30::numeric, 'Sexta a Quarta de Cinzas'),
    ('Sexta-feira Santa e Páscoa', 'feriado_nacional', _rev_easter(y.yr) - 3,  _rev_easter(y.yr),      18::numeric, 'Feriadão de Páscoa'),
    ('Tiradentes',                 'feriado_nacional', make_date(y.yr, 4, 21), make_date(y.yr, 4, 21), 10::numeric, NULL),
    ('Dia do Trabalho',            'feriado_nacional', make_date(y.yr, 5, 1),  make_date(y.yr, 5, 1),  10::numeric, NULL),
    ('Corpus Christi',             'feriado_nacional', _rev_easter(y.yr) + 60, _rev_easter(y.yr) + 63, 14::numeric, 'Quinta a domingo (ponto facultativo enforcado)'),
    ('Independência do Brasil',    'feriado_nacional', make_date(y.yr, 9, 7),  make_date(y.yr, 9, 7),  10::numeric, NULL),
    ('Nossa Senhora Aparecida',    'feriado_nacional', make_date(y.yr, 10, 12), make_date(y.yr, 10, 12), 10::numeric, 'Dia das Crianças'),
    ('Finados',                    'feriado_nacional', make_date(y.yr, 11, 2), make_date(y.yr, 11, 2), 8::numeric, NULL),
    ('Proclamação da República',   'feriado_nacional', make_date(y.yr, 11, 15), make_date(y.yr, 11, 15), 8::numeric, NULL),
    ('Dia da Consciência Negra',   'feriado_nacional', make_date(y.yr, 11, 20), make_date(y.yr, 11, 20), 8::numeric, 'Feriado nacional desde 2024'),
    ('Natal',                      'feriado_nacional', make_date(y.yr, 12, 24), make_date(y.yr, 12, 25), 15::numeric, 'Véspera e Natal'),
    ('Réveillon',                  'feriado_nacional', make_date(y.yr, 12, 29), make_date(y.yr, 12, 31), 35::numeric, 'Pacotes de Ano Novo')
  ) AS x(name, kind, ds, de, impact, notes)
ON CONFLICT DO NOTHING;

-- 12.2 Eventos e temporadas locais por hotel (datas relativas ou sazonais).
INSERT INTO rev_calendar_events (property_id, name, kind, date_start, date_end, impact_pct, city, notes, created_by)
SELECT x.pid, x.name, x.kind, x.ds, x.de, x.impact, x.city, x.notes, 'seed'
  FROM (VALUES
    ('hc-demo-01', 'Congresso Brasileiro de Cardiologia · Transamerica Expo', 'evento', CURRENT_DATE + 12, CURRENT_DATE + 14, 18::numeric, 'São Paulo', 'Demanda corporativa forte na Zona Sul'),
    ('hc-demo-01', 'Show internacional · Allianz Parque', 'evento', CURRENT_DATE + 23, CURRENT_DATE + 23, 12::numeric, 'São Paulo', 'Público de fora da cidade'),
    ('hc-demo-01', 'Corrida Internacional de São Silvestre', 'evento', make_date(extract(year FROM CURRENT_DATE)::int, 12, 31), make_date(extract(year FROM CURRENT_DATE)::int, 12, 31), 10::numeric, 'São Paulo', 'Largada na Av. Paulista'),
    ('hc-demo-01', 'Recesso corporativo de janeiro', 'baixa_temporada', make_date(extract(year FROM CURRENT_DATE)::int + 1, 1, 5), make_date(extract(year FROM CURRENT_DATE)::int + 1, 1, 25), -12::numeric, 'São Paulo', 'Viagens a negócio caem'),
    ('hc-demo-02', 'Alta temporada de verão', 'alta_temporada', make_date(extract(year FROM CURRENT_DATE)::int, 12, 15), make_date(extract(year FROM CURRENT_DATE)::int + 1, 2, 28), 20::numeric, 'Florianópolis', 'Argentinos e paulistas no litoral norte'),
    ('hc-demo-02', 'Réveillon Jurerê Internacional', 'evento', make_date(extract(year FROM CURRENT_DATE)::int, 12, 30), make_date(extract(year FROM CURRENT_DATE)::int + 1, 1, 1), 25::numeric, 'Florianópolis', NULL),
    ('hc-demo-02', 'Regata Volta à Ilha', 'evento', CURRENT_DATE + 19, CURRENT_DATE + 20, 10::numeric, 'Florianópolis', NULL),
    ('hc-demo-03', 'Alta temporada de verão', 'alta_temporada', make_date(extract(year FROM CURRENT_DATE)::int, 12, 20), make_date(extract(year FROM CURRENT_DATE)::int + 1, 3, 1), 25::numeric, 'Búzios', NULL),
    ('hc-demo-03', 'Búzios Jazz & Blues', 'evento', CURRENT_DATE + 16, CURRENT_DATE + 18, 15::numeric, 'Búzios', 'Palcos na Rua das Pedras')
  ) AS x(pid, name, kind, ds, de, impact, city, notes)
 WHERE EXISTS (SELECT 1 FROM properties p WHERE p.id = x.pid)
ON CONFLICT DO NOTHING;

-- 12.3 Configuração do RMS e limites por tipo de quarto.
INSERT INTO rev_settings (property_id, updated_by)
SELECT p.id, 'seed' FROM properties p
 WHERE p.id IN ('hc-demo-01', 'hc-demo-02', 'hc-demo-03')
ON CONFLICT (property_id) DO NOTHING;

INSERT INTO rev_room_limits (property_id, room_type_id, floor_price, ceiling_price)
SELECT rt.property_id, rt.id, round(rt.default_price * 0.75 / 5) * 5, round(rt.default_price * 1.9 / 5) * 5
  FROM room_types rt
 WHERE rt.property_id IN ('hc-demo-01', 'hc-demo-02', 'hc-demo-03') AND rt.active AND coalesce(rt.default_price, 0) > 0
ON CONFLICT (property_id, room_type_id) DO NOTHING;

-- 12.4 Comp set: 4 concorrentes por hotel.
INSERT INTO rev_competitors (id, property_id, name, url, stars, distance_km, room_category, weight, notes)
SELECT x.id, x.pid, x.name, x.url, x.stars, x.dist, x.cat, x.weight, x.notes
  FROM (VALUES
    ('cmp-hc01-1', 'hc-demo-01', 'Casa Jardins Hotel',       'https://www.booking.com/hotel/br/casa-jardins.html', 4::smallint, 0.8::numeric, 'Superior casal', 1.2::numeric, 'Concorrente direto na Alameda Lorena'),
    ('cmp-hc01-2', 'hc-demo-01', 'Vila Madalena Boutique',   'https://www.booking.com/hotel/br/vila-madalena-boutique.html', 4::smallint, 3.1::numeric, 'Standard', 1.0::numeric, NULL),
    ('cmp-hc01-3', 'hc-demo-01', 'Pinheiros Design Hotel',   'https://www.expedia.com.br/pinheiros-design-hotel', 5::smallint, 2.4::numeric, 'Deluxe', 0.8::numeric, 'Posicionamento acima: referência de teto'),
    ('cmp-hc01-4', 'hc-demo-01', 'Hotel Paulista Garden',    'https://www.decolar.com/hoteis/paulista-garden', 3::smallint, 1.5::numeric, 'Standard', 0.7::numeric, 'Preço de entrada da região'),
    ('cmp-hc02-1', 'hc-demo-02', 'Pousada Canto da Ilha',    'https://www.booking.com/hotel/br/canto-da-ilha.html', 4::smallint, 1.2::numeric, 'Standard', 1.2::numeric, NULL),
    ('cmp-hc02-2', 'hc-demo-02', 'Jurerê Beach Village',     'https://www.expedia.com.br/jurere-beach-village', 4::smallint, 4.0::numeric, 'Superior', 1.0::numeric, NULL),
    ('cmp-hc02-3', 'hc-demo-02', 'Pousada Brisa do Santinho','https://www.booking.com/hotel/br/brisa-do-santinho.html', 3::smallint, 2.6::numeric, 'Standard', 0.8::numeric, NULL),
    ('cmp-hc02-4', 'hc-demo-02', 'Hotel Lagoa da Conceição', 'https://www.decolar.com/hoteis/lagoa-da-conceicao', 3::smallint, 9.5::numeric, 'Standard', 0.6::numeric, NULL),
    ('cmp-hc03-1', 'hc-demo-03', 'Pousada Ferradura Mar',    'https://www.booking.com/hotel/br/ferradura-mar.html', 4::smallint, 1.0::numeric, 'Vista mar', 1.2::numeric, NULL),
    ('cmp-hc03-2', 'hc-demo-03', 'Casas Brancas Geribá',     'https://www.expedia.com.br/casas-brancas-geriba', 5::smallint, 2.2::numeric, 'Deluxe', 0.9::numeric, NULL),
    ('cmp-hc03-3', 'hc-demo-03', 'Pousada Rua das Pedras',   'https://www.booking.com/hotel/br/rua-das-pedras.html', 3::smallint, 0.4::numeric, 'Standard', 1.0::numeric, NULL),
    ('cmp-hc03-4', 'hc-demo-03', 'Hotel Ossos Boutique',     'https://www.decolar.com/hoteis/ossos-boutique', 4::smallint, 0.9::numeric, 'Superior', 0.8::numeric, NULL)
  ) AS x(id, pid, name, url, stars, dist, cat, weight, notes)
 WHERE EXISTS (SELECT 1 FROM properties p WHERE p.id = x.pid)
ON CONFLICT (id) DO NOTHING;

-- 12.5 Tarifas do comp set: 60 dias (D-14 a D+45), com histórico de coletas.
WITH cmp AS (
  SELECT c.id, c.property_id,
         CASE right(c.id, 1) WHEN '1' THEN 1.10 WHEN '2' THEN 0.95 WHEN '3' THEN 1.28 ELSE 0.84 END AS factor,
         CASE right(c.id, 1) WHEN '1' THEN 'booking_com' WHEN '2' THEN 'expedia' WHEN '3' THEN 'site' ELSE 'decolar' END AS channel,
         coalesce((SELECT min(default_price) FROM room_types rt
                    WHERE rt.property_id = c.property_id AND rt.active AND coalesce(rt.default_price, 0) > 0),
                  CASE c.property_id WHEN 'hc-demo-01' THEN 350 WHEN 'hc-demo-02' THEN 280 ELSE 420 END) AS base
    FROM rev_competitors c WHERE c.id LIKE 'cmp-hc0%'
),
days AS (
  SELECT generate_series(CURRENT_DATE - 14, CURRENT_DATE + 45, interval '1 day')::date AS d
),
ev AS (
  SELECT cmp.id AS cmp_id, days.d,
         coalesce(max(e.impact_pct) FILTER (WHERE e.impact_pct > 0), 0) + coalesce(min(e.impact_pct) FILTER (WHERE e.impact_pct < 0), 0) AS impact
    FROM cmp CROSS JOIN days
    LEFT JOIN rev_calendar_events e ON (e.property_id = cmp.property_id OR e.property_id IS NULL)
     AND days.d BETWEEN e.date_start AND e.date_end
   GROUP BY cmp.id, days.d
),
priced AS (
  SELECT cmp.id, cmp.property_id, cmp.channel, days.d, ev.impact,
         round(cmp.base * cmp.factor
               * CASE WHEN cmp.property_id = 'hc-demo-01'
                      THEN CASE extract(isodow FROM days.d) WHEN 2 THEN 1.06 WHEN 3 THEN 1.08 WHEN 4 THEN 1.06
                                                            WHEN 7 THEN 0.90 WHEN 1 THEN 0.95 ELSE 1.0 END
                      ELSE CASE extract(isodow FROM days.d) WHEN 5 THEN 1.18 WHEN 6 THEN 1.22 WHEN 7 THEN 0.95 ELSE 1.0 END
                 END
               * (1 + ev.impact / 100.0 * 0.8)
               * (1 + ((abs(hashtext(cmp.id || days.d::text)) % 160) - 80) / 1000.0)
               / 5) * 5 AS price,
         (ev.impact >= 25 AND abs(hashtext(cmp.id || days.d::text)) % 4 = 0) AS sold_out
    FROM cmp CROSS JOIN days JOIN ev ON ev.cmp_id = cmp.id AND ev.d = days.d
),
obs AS (
  -- Datas futuras: 3 coletas (D-21, D-10, ontem). Passadas: 2 coletas antes da data.
  SELECT p.*, o.k,
         CASE WHEN p.d >= CURRENT_DATE THEN now() - make_interval(days => (ARRAY[21, 10, 1])[o.k]) - interval '3 hours'
              ELSE (p.d - (ARRAY[10, 2, 0])[o.k])::timestamptz + interval '10 hours' END AS collected_at,
         (ARRAY[0.94, 0.97, 1.0])[o.k] AS drift
    FROM priced p CROSS JOIN generate_series(1, 3) AS o(k)
   WHERE p.d >= CURRENT_DATE OR o.k <= 2
)
INSERT INTO rev_comp_rates (property_id, competitor_id, stay_date, price, is_sold_out, channel, source,
                            collected_at, collected_by)
SELECT obs.property_id, obs.id, obs.d,
       CASE WHEN obs.sold_out AND obs.k = 3 THEN NULL ELSE round(obs.price * obs.drift / 5) * 5 END,
       obs.sold_out AND obs.k = 3, obs.channel, 'seed', obs.collected_at, 'seed'
  FROM obs
 WHERE NOT EXISTS (SELECT 1 FROM rev_comp_rates x WHERE x.competitor_id = obs.id AND x.source = 'seed');

-- 12.6 Paridade: 30 dias × tipos × 3 OTAs. Alguns dias com OTA abaixo do direto.
DO $$
DECLARE
  rw record;
  v_direct numeric;
  v_delta numeric;
BEGIN
  IF EXISTS (SELECT 1 FROM rev_parity_checks WHERE source = 'seed') THEN RETURN; END IF;
  FOR rw IN
    SELECT rt.property_id, rt.id AS rt_id, d::date AS d, ch.channel, ch.k
      FROM room_types rt
      CROSS JOIN generate_series(CURRENT_DATE, CURRENT_DATE + 29, interval '1 day') d
      CROSS JOIN (VALUES ('booking_com', 1), ('expedia', 2), ('decolar', 3)) AS ch(channel, k)
     WHERE rt.property_id IN ('hc-demo-01', 'hc-demo-02', 'hc-demo-03') AND rt.active
       AND coalesce(rt.default_price, 0) > 0
  LOOP
    v_direct := _rev_direct_price(rw.property_id, rw.rt_id, rw.d);
    CONTINUE WHEN v_direct IS NULL OR v_direct <= 0;
    v_delta := CASE
      WHEN rw.channel = 'booking_com' AND abs(hashtext(rw.rt_id || rw.d::text)) % 9 = 0 THEN -0.06
      WHEN rw.channel = 'expedia' AND abs(hashtext(rw.rt_id || rw.d::text || 'e')) % 13 = 0 THEN -0.035
      WHEN rw.channel = 'decolar' THEN 0.04
      ELSE ((abs(hashtext(rw.rt_id || rw.d::text || rw.channel)) % 30) / 1000.0)
    END;
    PERFORM _rev_parity_record(rw.property_id, rw.d, rw.rt_id, rw.channel,
                               round(v_direct * (1 + v_delta), 2), 'seed', 'seed',
                               now() - make_interval(hours => 2 + rw.k));
  END LOOP;
END;
$$;

-- 12.7 Recomendações dos próximos 30 dias + histórico de decisões.
DO $$
DECLARE
  p text;
  v_rec text;
BEGIN
  FOREACH p IN ARRAY ARRAY['hc-demo-01', 'hc-demo-02', 'hc-demo-03'] LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM room_types WHERE property_id = p AND active);
    CONTINUE WHEN EXISTS (SELECT 1 FROM rev_rms_runs WHERE property_id = p AND trigger = 'seed');
    PERFORM _rev_rms_generate(p, 30, 'seed', 'seed');

    -- Duas aplicadas pelo gerente (menor variação) e uma rejeitada com feedback.
    FOR v_rec IN
      SELECT id FROM rev_recommendations
       WHERE property_id = p AND status = 'pending' AND action <> 'hold' AND stay_date > CURRENT_DATE + 2
       ORDER BY abs(delta_pct), stay_date LIMIT 2
    LOOP
      PERFORM _rev_rms_apply(v_rec, NULL, 'manual', NULL, 'Lucas (seed)');
    END LOOP;
    UPDATE rev_recommendations
       SET status = 'rejected', decided_at = now() - interval '2 hours', decided_by = 'Lucas (seed)',
           feedback = 'Grupo corporativo negociado para esta data; manter tarifa do contrato.'
     WHERE id = (SELECT id FROM rev_recommendations
                  WHERE property_id = p AND status = 'pending' AND action = 'increase'
                  ORDER BY delta_pct DESC, stay_date LIMIT 1);
  END LOOP;
END;
$$;

-- 12.8 Briefing de hoje (texto de modelo determinístico, sem IA) para o demo.
INSERT INTO ai_daily_briefs (property_id, brief_date, content, facts, model, generated_by)
SELECT p.id, CURRENT_DATE,
       'Hoje: ' || coalesce(f ->> 'chegadas', '0') || ' chegadas, ' || coalesce(f ->> 'saidas', '0') || ' saídas e '
       || coalesce(f ->> 'hospedados', '0') || ' hospedagens em andamento. '
       || CASE WHEN f ->> 'ocupacao_hoje_pct' IS NOT NULL THEN 'Ocupação de ' || (f ->> 'ocupacao_hoje_pct') || '% hoje e '
               || coalesce(f ->> 'ocupacao_7d_pct', '—') || '% na média dos próximos 7 dias. ' ELSE '' END
       || coalesce(f ->> 'reservas_novas_24h', '0') || ' reservas novas nas últimas 24 horas. '
       || CASE WHEN (f ->> 'rms_pendentes')::int > 0 THEN (f ->> 'rms_pendentes') || ' recomendações de preço aguardam você. ' ELSE '' END
       || CASE WHEN (f ->> 'alertas_paridade')::int > 0 THEN (f ->> 'alertas_paridade') || ' alertas de paridade abertos. ' ELSE '' END
       || CASE WHEN (f ->> 'manutencao_urgente')::int > 0 THEN (f ->> 'manutencao_urgente') || ' chamados urgentes de manutenção.' ELSE '' END,
       f, 'template', 'seed'
  FROM properties p
  CROSS JOIN LATERAL (SELECT _ai_brief_facts(p.id, CURRENT_DATE) AS f) x
 WHERE p.id IN ('hc-demo-01', 'hc-demo-02', 'hc-demo-03')
ON CONFLICT (property_id, brief_date) DO NOTHING;

-- 12.9 Rascunhos de resposta para avaliações respondidas (modelo determinístico).
INSERT INTO ai_review_replies (property_id, survey_id, draft, status, model, created_at, updated_at)
SELECT s.property_id, s.id,
       'Olá ' || split_part(trim(coalesce(hg.full_name, 'hóspede')), ' ', 1) || ', obrigado por avaliar a sua estadia. '
       || CASE WHEN s.nps_score >= 9 THEN 'Ficamos felizes em saber que a experiência foi marcante. Vamos compartilhar o seu comentário com a equipe.'
               WHEN s.nps_score >= 7 THEN 'Anotamos os pontos que podem melhorar e já estamos revendo com a equipe.'
               ELSE 'Lamentamos que a estadia não tenha sido como esperado. A gerência vai entrar em contato para entender melhor e corrigir.' END
       || ' Esperamos receber você de novo. Equipe ' || p.name,
       CASE WHEN s.nps_score >= 9 THEN 'approved' ELSE 'draft' END, 'template',
       coalesce(s.responded_at, now()) + interval '6 hours', coalesce(s.responded_at, now()) + interval '6 hours'
  FROM reservation_post_stay_surveys s
  JOIN properties p ON p.id = s.property_id
  LEFT JOIN reservations r ON r.id = s.reservation_id
  LEFT JOIN hotel_guests hg ON hg.id = coalesce(s.guest_id, r.primary_guest_id)
 WHERE s.status = 'responded' AND s.nps_score IS NOT NULL
   AND s.id IN (SELECT id FROM reservation_post_stay_surveys WHERE status = 'responded'
                 ORDER BY responded_at DESC NULLS LAST LIMIT 6)
ON CONFLICT (survey_id) DO NOTHING;

-- 12.10 Copiloto: conversa de exemplo do gerente demo, com respostas montadas
-- a partir dos dados reais do hotel (modelo determinístico, sem IA).
DO $$
DECLARE
  v_uid uuid := '07e6b10e-b0a3-49e9-b570-107a0aa93ba1';
  v_thread uuid;
  f jsonb;
  v_recs text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_uid)
     OR NOT EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
     OR EXISTS (SELECT 1 FROM ai_threads WHERE property_id = 'hc-demo-01') THEN
    RETURN;
  END IF;
  f := _ai_brief_facts('hc-demo-01', CURRENT_DATE);
  SELECT string_agg(to_char((x ->> 'data')::date, 'DD/MM') || ' · ' || (x ->> 'tipo') || ': R$ '
                    || to_char((x ->> 'atual')::numeric, 'FM999G990') || ' para R$ '
                    || to_char((x ->> 'recomendado')::numeric, 'FM999G990'), E'\n')
    INTO v_recs FROM jsonb_array_elements(coalesce(f -> 'rms_destaques', '[]'::jsonb)) x;

  INSERT INTO ai_threads (property_id, auth_user_id, title, created_at, updated_at)
  VALUES ('hc-demo-01', v_uid, 'Como está a semana?', now() - interval '1 day', now() - interval '1 day')
  RETURNING id INTO v_thread;

  INSERT INTO ai_messages (thread_id, property_id, role, content, created_at) VALUES
    (v_thread, 'hc-demo-01', 'user', 'Como está a semana?', now() - interval '1 day'),
    (v_thread, 'hc-demo-01', 'assistant',
     'Hoje são ' || coalesce(f ->> 'chegadas', '0') || ' chegadas e ' || coalesce(f ->> 'saidas', '0') || ' saídas, com '
     || coalesce(f ->> 'hospedados', '0') || ' hospedagens em andamento. '
     || CASE WHEN f ->> 'ocupacao_7d_pct' IS NOT NULL THEN 'A ocupação média dos próximos 7 dias está em ' || (f ->> 'ocupacao_7d_pct') || '%. ' ELSE '' END
     || CASE WHEN coalesce((f ->> 'rms_pendentes')::int, 0) = 0 THEN 'Nenhuma recomendação de preço pendente.'
             ELSE (f ->> 'rms_pendentes') || ' recomendações de preço aguardam decisão.' END,
     now() - interval '1 day' + interval '8 seconds'),
    (v_thread, 'hc-demo-01', 'user', 'Quais recomendações de preço merecem atenção?', now() - interval '1 day' + interval '1 minute'),
    (v_thread, 'hc-demo-01', 'assistant',
     coalesce('As três maiores variações nos próximos 14 dias:' || E'\n' || v_recs,
              'Nenhuma recomendação pendente nos próximos 14 dias.'),
     now() - interval '1 day' + interval '68 seconds');
  UPDATE ai_messages SET model = 'template',
         tool_calls = '[{"name":"resumo_do_dia","ok":true}]'::jsonb
   WHERE thread_id = v_thread AND role = 'assistant';
END;
$$;

-- 12.11 MCP: hotel demo configurado (desligado, sem chave) com chamadas de teste.
INSERT INTO mcp_endpoints (property_id, enabled, rate_limit_per_min, instructions, requests_total, last_used_at)
SELECT 'hc-demo-01', false, 30,
       'Hotel boutique de 11 quartos nos Jardins. Café da manhã incluso na tarifa BAR. Pet friendly com aviso prévio.',
       8, now() - interval '2 days'
 WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT (property_id) DO NOTHING;

INSERT INTO mcp_request_log (property_id, tool, status, client_name, created_at)
SELECT 'hc-demo-01', x.tool, x.status, x.client, now() - x.ago
  FROM (VALUES
    ('hotel_info',   'ok',           'Claude',          interval '6 days 3 hours'),
    ('availability', 'ok',           'Claude',          interval '6 days 3 hours' - interval '40 seconds'),
    ('booking_link', 'ok',           'Claude',          interval '6 days 3 hours' - interval '75 seconds'),
    ('rates',        'ok',           'ChatGPT',         interval '4 days 20 hours'),
    ('availability', 'ok',           'ChatGPT',         interval '4 days 20 hours' - interval '30 seconds'),
    ('availability', 'unauthorized', 'desconhecido',    interval '3 days 2 hours'),
    ('hotel_info',   'ok',           'Gemini',          interval '2 days 1 hour'),
    ('availability', 'ok',           'Gemini',          interval '2 days 1 hour' - interval '20 seconds')
  ) AS x(tool, status, client, ago)
 WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
   AND NOT EXISTS (SELECT 1 FROM mcp_request_log WHERE property_id = 'hc-demo-01');

-- 12.12 Uso de IA (governança): histórico dos últimos dias no demo.
INSERT INTO ai_usage_log (property_id, feature, model, key_source, input_tokens, output_tokens, created_at)
SELECT 'hc-demo-01', x.feature, 'claude-opus-5-5', 'platform', x.inp, x.outp, now() - x.ago
  FROM (VALUES
    ('copilot', 9800, 620, interval '5 days'), ('copilot', 12400, 810, interval '5 days' - interval '3 minutes'),
    ('daily_brief', 2100, 260, interval '4 days'), ('daily_brief', 2050, 240, interval '3 days'),
    ('review_reply', 1300, 190, interval '3 days'), ('copilot', 11200, 700, interval '2 days'),
    ('daily_brief', 2200, 250, interval '1 day'), ('review_reply', 1250, 175, interval '20 hours')
  ) AS x(feature, inp, outp, ago)
 WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
   AND NOT EXISTS (SELECT 1 FROM ai_usage_log WHERE property_id = 'hc-demo-01');

COMMIT;
