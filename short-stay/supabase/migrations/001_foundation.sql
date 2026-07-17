-- ═══════════════════════════════════════════════════════════════════════
-- Domus Short Stay · Migration 001 — Fundação (SS-0)
-- ═══════════════════════════════════════════════════════════════════════
--
-- Produto INDEPENDENTE. Schema canônico greenfield — sem herança cc-*/hc-*
-- do Domus Hotel. O reuso do Casa/Hotel é a nível de PADRÃO (housekeeping,
-- checklist, adapter de canal, event bus), não de banco compartilhado.
--
-- Decisão de modelagem (travada): "apartamento = a entidade operável de
-- primeiro nível". Aqui ela é a tabela `units` (cada linha = 1 apartamento),
-- agrupável opcionalmente sob `buildings` (edifício/condomínio).
--
-- Tenancy: tudo escopado por `operator_id` (o operador hoteleiro = tenant).
-- O `owner_org` (fundo dono das unidades) é atributo pra atribuição/evidência.
--
-- Entrega SS-0:
--   · org layer (operators, owner_orgs, profiles, memberships) + role group_manager
--   · buildings + units (apto = unit) + provisionamento idempotente
--   · external_refs (mapa listing→unit pro futuro adapter)
--   · stays (reserva mínima) + lifecycle checkout que emite stay.checked_out
--   · unit_readiness (estado; máquina de transição vem no SS-3)
--   · event_log canônico (entity_type/entity_id — SEM o drift do Hotel)
--   · RLS por tenant via current_operator_ids()
--
-- Convenção de id: text com prefixo semântico + uuid sem hífen.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Helper de id curto e legível: 'op_' || uuid
CREATE OR REPLACE FUNCTION ss_id(prefix text)
RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT prefix || '_' || replace(gen_random_uuid()::text, '-', '');
$$;

-- Trigger compartilhado: touch updated_at
CREATE OR REPLACE FUNCTION ss_touch_updated()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;

-- ═══════════════════════════════════════════════════════════════════════
-- 1. profiles — espelho do auth.users (Supabase Auth)
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS profiles (
  id          uuid PRIMARY KEY,               -- = auth.users.id
  full_name   text NOT NULL DEFAULT '',
  email       text,
  phone       text,
  avatar_url  text,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════════
-- 2. operators — o operador hoteleiro (TENANT). Isolamento por operator_id.
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS operators (
  id          text PRIMARY KEY DEFAULT ss_id('op'),
  name        text NOT NULL,
  legal_name  text,
  cnpj        text,
  timezone    text NOT NULL DEFAULT 'America/Sao_Paulo',
  currency    text NOT NULL DEFAULT 'BRL',
  -- fonte de reservas + destino do writeback default deste operador (SS-1)
  reservation_source text NOT NULL DEFAULT 'manual'
                     CHECK (reservation_source IN ('manual', 'stays', 'domus_pms', 'guesty', 'hostaway')),
  writeback_target   text NOT NULL DEFAULT 'noop'
                     CHECK (writeback_target IN ('noop', 'stays_calendar', 'domus_availability')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════════
-- 3. owner_orgs — fundo / proprietário dono das unidades
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS owner_orgs (
  id          text PRIMARY KEY DEFAULT ss_id('own'),
  operator_id text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  name        text NOT NULL,
  legal_name  text,
  cnpj        text,
  contact_email text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_owner_orgs_operator ON owner_orgs(operator_id);

-- ═══════════════════════════════════════════════════════════════════════
-- 4. memberships — user × operador, com role. Fonte da autorização.
-- ═══════════════════════════════════════════════════════════════════════
--   group_manager — o operador: enxerga TODAS as units do operador
--   manager       — gestão de um subconjunto (futuro)
--   staff         — equipe de campo (turnovers atribuídos)
--   owner         — fundo: enxerga só as units do seu owner_org
CREATE TABLE IF NOT EXISTS memberships (
  id            text PRIMARY KEY DEFAULT ss_id('mem'),
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  operator_id   text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('group_manager', 'manager', 'staff', 'owner')),
  owner_org_id  text REFERENCES owner_orgs(id) ON DELETE CASCADE,  -- só quando role='owner'
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, operator_id, role, owner_org_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_operator ON memberships(operator_id);

-- ── Helper de autorização (RLS). SECURITY DEFINER pra ler memberships. ──
-- Retorna os operator_ids visíveis pro usuário logado. Escala por operador,
-- não por unidade — pro operador com 570 units isso é 1 linha, não 570.
CREATE OR REPLACE FUNCTION current_operator_ids()
RETURNS TABLE (operator_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT m.operator_id FROM memberships m WHERE m.user_id = auth.uid();
$$;
GRANT EXECUTE ON FUNCTION current_operator_ids() TO authenticated;

-- Os owner_org_ids do usuário (pra escopo do fundo)
CREATE OR REPLACE FUNCTION current_owner_org_ids()
RETURNS TABLE (owner_org_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT m.owner_org_id FROM memberships m
  WHERE m.user_id = auth.uid() AND m.role = 'owner' AND m.owner_org_id IS NOT NULL;
$$;
GRANT EXECUTE ON FUNCTION current_owner_org_ids() TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- 5. buildings — edifício / condomínio (agrupamento opcional das units)
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS buildings (
  id          text PRIMARY KEY DEFAULT ss_id('bld'),
  operator_id text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  name        text NOT NULL,
  address_line text,
  neighborhood text,
  city        text NOT NULL DEFAULT 'São Paulo',
  state       text NOT NULL DEFAULT 'SP',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_buildings_operator ON buildings(operator_id);

-- ═══════════════════════════════════════════════════════════════════════
-- 6. units — o APARTAMENTO (entidade operável e vendável de 1º nível)
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS units (
  id            text PRIMARY KEY DEFAULT ss_id('unit'),
  operator_id   text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  owner_org_id  text REFERENCES owner_orgs(id) ON DELETE SET NULL,
  building_id   text REFERENCES buildings(id) ON DELETE SET NULL,
  code          text NOT NULL,                 -- código interno único no operador (ex: "JD-1204")
  label         text NOT NULL,                 -- nome amigável (ex: "Jardins 1204")
  unit_type     text NOT NULL DEFAULT 'studio'
                CHECK (unit_type IN ('studio', 'one_bedroom', 'two_bedroom', 'loft', 'other')),
  bedrooms      integer NOT NULL DEFAULT 0,
  max_occupancy integer NOT NULL DEFAULT 2,
  sqm           integer,
  floor         text,
  status        text NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'onboarding', 'paused', 'offboarded')),
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operator_id, code)
);
CREATE INDEX IF NOT EXISTS idx_units_operator ON units(operator_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_units_owner ON units(owner_org_id);
CREATE INDEX IF NOT EXISTS idx_units_building ON units(building_id);

-- ═══════════════════════════════════════════════════════════════════════
-- 7. unit_readiness — estado de prontidão (1:1 com unit)
-- ═══════════════════════════════════════════════════════════════════════
-- SS-0 cria a linha; a MÁQUINA de transição (dirty→cleaning→inspection→ready
-- + gate de QA) é o SS-3. Aqui só o estado + timestamps.
CREATE TABLE IF NOT EXISTS unit_readiness (
  unit_id        text PRIMARY KEY REFERENCES units(id) ON DELETE CASCADE,
  operator_id    text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  state          text NOT NULL DEFAULT 'ready'
                 CHECK (state IN ('dirty', 'cleaning', 'inspection', 'ready', 'blocked_maintenance')),
  blocked_reason text,
  since          timestamptz NOT NULL DEFAULT now(),
  last_ready_at  timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_unit_readiness_operator_state ON unit_readiness(operator_id, state);

-- ═══════════════════════════════════════════════════════════════════════
-- 8. external_refs — mapa (source, external_listing_id) → unit  [mapUnit()]
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS external_refs (
  id                  text PRIMARY KEY DEFAULT ss_id('xref'),
  operator_id         text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  unit_id             text NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  source              text NOT NULL CHECK (source IN ('stays', 'airbnb', 'booking', 'guesty', 'hostaway', 'manual')),
  external_listing_id text NOT NULL,
  external_label      text,
  active              boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, external_listing_id)
);
CREATE INDEX IF NOT EXISTS idx_external_refs_unit ON external_refs(unit_id);
CREATE INDEX IF NOT EXISTS idx_external_refs_operator ON external_refs(operator_id);

-- ═══════════════════════════════════════════════════════════════════════
-- 9. stays — reserva MÍNIMA (só o que a operação precisa)
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS stays (
  id              text PRIMARY KEY DEFAULT ss_id('stay'),
  operator_id     text NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  unit_id         text NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  source          text NOT NULL DEFAULT 'manual'
                  CHECK (source IN ('manual', 'stays', 'airbnb', 'booking', 'guesty', 'hostaway', 'domus_pms')),
  external_id     text,                          -- id da reserva no sistema-fonte
  idempotency_key text,                          -- dedup do polling: source + external_id + updated
  guest_name      text,
  guest_ref       text,                          -- email/telefone/hash — mínimo
  check_in        date NOT NULL,
  check_out       date NOT NULL,
  status          text NOT NULL DEFAULT 'booked'
                  CHECK (status IN ('booked', 'checked_in', 'checked_out', 'cancelled')),
  checked_in_at   timestamptz,
  checked_out_at  timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in),
  UNIQUE (idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_stays_unit_dates ON stays(unit_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_stays_operator_checkout ON stays(operator_id, check_out);
CREATE INDEX IF NOT EXISTS idx_stays_source_ext ON stays(source, external_id) WHERE external_id IS NOT NULL;

-- ═══════════════════════════════════════════════════════════════════════
-- 10. event_log — barramento append-only CANÔNICO (entity_*, sem drift)
-- ═══════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS event_log (
  id           bigserial PRIMARY KEY,
  operator_id  text REFERENCES operators(id) ON DELETE SET NULL,
  event_type   text NOT NULL,                    -- ex: 'stay.checked_out', 'unit.ready'
  actor_id     uuid,                             -- auth.uid() ou null (sistema)
  entity_type  text,                             -- 'stay' | 'unit' | 'task' | ...
  entity_id    text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  correlation_id text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_event_log_operator_created ON event_log(operator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_log_entity ON event_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_event_log_type ON event_log(event_type, created_at DESC);

-- Helper de emissão (append-only). Nunca lança — log falho não quebra a op.
CREATE OR REPLACE FUNCTION emit_event(
  p_operator_id text, p_event_type text, p_entity_type text, p_entity_id text,
  p_payload jsonb DEFAULT '{}'::jsonb, p_correlation_id text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id bigint;
BEGIN
  INSERT INTO event_log (operator_id, event_type, actor_id, entity_type, entity_id, payload, correlation_id)
  VALUES (p_operator_id, p_event_type, auth.uid(), p_entity_type, p_entity_id, COALESCE(p_payload, '{}'::jsonb), p_correlation_id)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'emit_event failed: %', SQLERRM;
  RETURN NULL;
END; $$;
GRANT EXECUTE ON FUNCTION emit_event(text, text, text, text, jsonb, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- updated_at triggers
-- ═══════════════════════════════════════════════════════════════════════
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','operators','owner_orgs','buildings','units','unit_readiness','stays']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_touch ON %I;', t, t);
    EXECUTE format('CREATE TRIGGER %I_touch BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION ss_touch_updated();', t, t);
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════════
-- RLS — tudo escopado por operator_id via current_operator_ids()
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE profiles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE operators      ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_orgs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships    ENABLE ROW LEVEL SECURITY;
ALTER TABLE buildings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE units          ENABLE ROW LEVEL SECURITY;
ALTER TABLE unit_readiness ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_refs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE stays          ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_log      ENABLE ROW LEVEL SECURITY;

-- profiles: cada um lê/atualiza o próprio; leitura de colegas do mesmo operador
DROP POLICY IF EXISTS profiles_self ON profiles;
CREATE POLICY profiles_self ON profiles FOR ALL TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());
DROP POLICY IF EXISTS profiles_read_peers ON profiles;
CREATE POLICY profiles_read_peers ON profiles FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM memberships m1
    JOIN memberships m2 ON m2.operator_id = m1.operator_id
    WHERE m1.user_id = auth.uid() AND m2.user_id = profiles.id));

-- operators: membros leem; escrita só group_manager
DROP POLICY IF EXISTS operators_read ON operators;
CREATE POLICY operators_read ON operators FOR SELECT TO authenticated
  USING (id IN (SELECT operator_id FROM current_operator_ids()));
DROP POLICY IF EXISTS operators_write_gm ON operators;
CREATE POLICY operators_write_gm ON operators FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid()
                 AND m.operator_id = operators.id AND m.role = 'group_manager'))
  WITH CHECK (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid()
                 AND m.operator_id = operators.id AND m.role = 'group_manager'));

-- memberships: usuário lê as próprias; group_manager gere as do operador
DROP POLICY IF EXISTS memberships_self ON memberships;
CREATE POLICY memberships_self ON memberships FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR operator_id IN (SELECT operator_id FROM current_operator_ids()));
DROP POLICY IF EXISTS memberships_manage_gm ON memberships;
CREATE POLICY memberships_manage_gm ON memberships FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid()
                 AND m.operator_id = memberships.operator_id AND m.role = 'group_manager'))
  WITH CHECK (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid()
                 AND m.operator_id = memberships.operator_id AND m.role = 'group_manager'));

-- Tabelas operator-scoped: leitura por membro; escrita por membro não-owner.
-- (refino owner read-only detalhado vem junto das telas do fundo.)
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['owner_orgs','buildings','units','unit_readiness','external_refs','stays']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_read ON %I;', tbl, tbl);
    EXECUTE format($f$CREATE POLICY %I_read ON %I FOR SELECT TO authenticated
      USING (operator_id IN (SELECT operator_id FROM current_operator_ids()));$f$, tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_write ON %I;', tbl, tbl);
    EXECUTE format($f$CREATE POLICY %I_write ON %I FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid()
                     AND m.operator_id = %I.operator_id AND m.role IN ('group_manager','manager','staff')))
      WITH CHECK (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid()
                     AND m.operator_id = %I.operator_id AND m.role IN ('group_manager','manager','staff')));$f$,
      tbl, tbl, tbl, tbl);
  END LOOP;
END $$;

-- event_log: leitura por membro do operador; INSERT só via emit_event (definer)
DROP POLICY IF EXISTS event_log_read ON event_log;
CREATE POLICY event_log_read ON event_log FOR SELECT TO authenticated
  USING (operator_id IN (SELECT operator_id FROM current_operator_ids()));

-- ═══════════════════════════════════════════════════════════════════════
-- RPC: provision_unit — cria a unit + linha de readiness, idempotente
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION provision_unit(
  p_operator_id   text,
  p_code          text,
  p_label         text,
  p_owner_org_id  text DEFAULT NULL,
  p_building_id   text DEFAULT NULL,
  p_unit_type     text DEFAULT 'studio',
  p_bedrooms      integer DEFAULT 0,
  p_max_occupancy integer DEFAULT 2,
  p_sqm           integer DEFAULT NULL,
  p_floor         text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_unit_id text;
  v_existing text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id = p_operator_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_existing FROM units WHERE operator_id = p_operator_id AND code = p_code;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'unit_id', v_existing);
  END IF;

  v_unit_id := ss_id('unit');
  INSERT INTO units (id, operator_id, owner_org_id, building_id, code, label,
                     unit_type, bedrooms, max_occupancy, sqm, floor)
  VALUES (v_unit_id, p_operator_id, p_owner_org_id, p_building_id, p_code, p_label,
          p_unit_type, p_bedrooms, p_max_occupancy, p_sqm, p_floor);

  INSERT INTO unit_readiness (unit_id, operator_id, state, last_ready_at)
  VALUES (v_unit_id, p_operator_id, 'ready', now())
  ON CONFLICT (unit_id) DO NOTHING;

  PERFORM emit_event(p_operator_id, 'unit.provisioned', 'unit', v_unit_id,
                     jsonb_build_object('code', p_code, 'unit_type', p_unit_type));

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'unit_id', v_unit_id);
END; $$;
GRANT EXECUTE ON FUNCTION provision_unit(text, text, text, text, text, text, integer, integer, integer, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- RPC: create_stay — registra reserva mínima (idempotente por source+ext id)
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION create_stay(
  p_operator_id text,
  p_unit_id     text,
  p_check_in    date,
  p_check_out   date,
  p_source      text DEFAULT 'manual',
  p_external_id text DEFAULT NULL,
  p_guest_name  text DEFAULT NULL,
  p_guest_ref   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_stay_id text;
  v_idem    text;
  v_existing text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id = p_operator_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM units u WHERE u.id = p_unit_id AND u.operator_id = p_operator_id) THEN
    RAISE EXCEPTION 'unit_not_found' USING ERRCODE = '22023';
  END IF;

  v_idem := p_source || ':' || COALESCE(p_external_id, p_unit_id || ':' || p_check_in::text);

  SELECT id INTO v_existing FROM stays WHERE idempotency_key = v_idem;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'stay_id', v_existing);
  END IF;

  v_stay_id := ss_id('stay');
  INSERT INTO stays (id, operator_id, unit_id, source, external_id, idempotency_key,
                     guest_name, guest_ref, check_in, check_out, status)
  VALUES (v_stay_id, p_operator_id, p_unit_id, p_source, p_external_id, v_idem,
          p_guest_name, p_guest_ref, p_check_in, p_check_out, 'booked');

  PERFORM emit_event(p_operator_id, 'reservation.created', 'stay', v_stay_id,
                     jsonb_build_object('unit_id', p_unit_id, 'source', p_source,
                                        'check_in', p_check_in, 'check_out', p_check_out));

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'stay_id', v_stay_id);
END; $$;
GRANT EXECUTE ON FUNCTION create_stay(text, text, date, date, text, text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- RPC: checkout_stay — o HOOK do task engine. Emite stay.checked_out.
-- ═══════════════════════════════════════════════════════════════════════
-- SS-2 vai pendurar aqui a criação do turnover; SS-0 só faz o lifecycle
-- + marca a unit como dirty + emite o evento canônico.
CREATE OR REPLACE FUNCTION checkout_stay(p_stay_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_operator_id text;
  v_unit_id     text;
  v_status      text;
BEGIN
  SELECT operator_id, unit_id, status INTO v_operator_id, v_unit_id, v_status
    FROM stays WHERE id = p_stay_id FOR UPDATE;
  IF v_operator_id IS NULL THEN RAISE EXCEPTION 'stay_not_found' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id = v_operator_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_status = 'checked_out' THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'stay_id', p_stay_id);
  END IF;

  UPDATE stays SET status = 'checked_out', checked_out_at = now() WHERE id = p_stay_id;

  -- unidade fica suja aguardando turnover (readiness real vem no SS-3)
  UPDATE unit_readiness SET state = 'dirty', since = now() WHERE unit_id = v_unit_id;

  PERFORM emit_event(v_operator_id, 'stay.checked_out', 'stay', p_stay_id,
                     jsonb_build_object('unit_id', v_unit_id));

  RETURN jsonb_build_object('ok', true, 'stay_id', p_stay_id, 'unit_id', v_unit_id);
END; $$;
GRANT EXECUTE ON FUNCTION checkout_stay(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- RPC: operator_overview — roll-up simples (base do painel do operador SS-11)
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION operator_overview(p_operator_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM current_operator_ids() c WHERE c.operator_id = p_operator_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'units_total',     (SELECT count(*) FROM units WHERE operator_id = p_operator_id AND status = 'active'),
    'buildings_total', (SELECT count(*) FROM buildings WHERE operator_id = p_operator_id),
    'stays_upcoming',  (SELECT count(*) FROM stays WHERE operator_id = p_operator_id AND check_in >= CURRENT_DATE),
    'readiness', (
      SELECT COALESCE(jsonb_object_agg(state, n), '{}'::jsonb) FROM (
        SELECT state, count(*) n FROM unit_readiness
        WHERE operator_id = p_operator_id GROUP BY state
      ) s
    )
  );
END; $$;
GRANT EXECUTE ON FUNCTION operator_overview(text) TO authenticated;

-- Metadados pra o admin schema-driven (padrão herdado do Hotel)
COMMENT ON TABLE units IS 'Short Stay · apartamento (entidade operável de 1º nível)';
COMMENT ON TABLE stays IS 'Short Stay · reserva mínima (só campos da operação)';
COMMENT ON TABLE unit_readiness IS 'Short Stay · estado de prontidão da unidade';
COMMENT ON TABLE event_log IS 'Short Stay · barramento append-only canônico';

COMMIT;
