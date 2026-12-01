-- ─────────────────────────────────────────────────────────────────
-- 112_loyalty_crm_guest_privacy.sql
-- Fidelidade, CRM (RFV + tags) e LGPD do hóspede.
--
-- Paridade com Revinate / Cloudbeds / Mews / Omnibees:
--
-- 1. FIDELIDADE
--    loyalty_programs     — 1 programa por hotel (pontos por R$, validade,
--                           valor do ponto, bônus de boas-vindas, adesão
--                           automática no check-out)
--    loyalty_tiers        — Prata / Ouro / Platina (nome, limiar, multiplicador
--                           e benefícios editáveis)
--    loyalty_members      — membros ligados a hotel_guests
--    loyalty_ledger       — extrato (earn, bonus, adjust, redeem, reversal,
--                           expire). Consumo FIFO por validade:
--                           points_remaining em cada crédito.
--    loyalty_rewards      — catálogo de recompensas
--    loyalty_redemptions  — resgates (requested → fulfilled | cancelled)
--    Acúmulo automático: gatilho AFTER UPDATE em reservations quando o
--    status vira checked_out (idempotente por reserva, nunca bloqueia o
--    check-out).
--
-- 2. CRM
--    crm__guest_rfv(property) — recência, frequência, valor (1-5),
--    segmento e tags calculadas. RPCs guest_segments, crm_guest_list,
--    crm_segment_audience (audiência com consentimento — pronta para
--    campanhas), crm_guest_profile e crm_dashboard_pulse.
--
-- 3. LGPD DO HÓSPEDE (a 103/104 cobre só a equipe)
--    guest_consents             — histórico append-only por finalidade
--    privacy_requests           — solicitações do titular (Art. 18), prazo
--                                 de 15 dias (Art. 19, II)
--    privacy_request_events     — trilha de cada solicitação
--    privacy_retention_policies — retenção configurável por categoria
--    hotel_guests.anonymized_at / privacy_retained_until
--    RPCs: exportação JSON, correção, anonimização respeitando retenção
--    fiscal (bloqueio de nome+documento até o fim do prazo), varredura
--    de retenção e fluxo público com verificação por e-mail.
--    Cobre também a inbox (107: inbox_conversations/inbox_messages) e as
--    cópias da API pública (111: public_api_scrub_guest), com guarda
--    to_regclass/to_regprocedure.
--
-- Escrita só por RPC SECURITY DEFINER com checagem de papel
-- (user_role_for). Leitura por RLS via user_property_ids(); solicitações
-- LGPD só para owner/manager.
-- ─────────────────────────────────────────────────────────────────

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 0. hotel_guests — estado de privacidade
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE hotel_guests
  ADD COLUMN IF NOT EXISTS anonymized_at          timestamptz,
  ADD COLUMN IF NOT EXISTS privacy_retained_until date;

CREATE INDEX IF NOT EXISTS idx_hotel_guests_anonymized
  ON hotel_guests (property_id) WHERE anonymized_at IS NOT NULL;

COMMENT ON COLUMN hotel_guests.anonymized_at IS
  'Quando o titular foi anonimizado (Art. 18, IV e VI LGPD).';
COMMENT ON COLUMN hotel_guests.privacy_retained_until IS
  'Nome e documento ficam bloqueados até esta data por obrigação fiscal (Art. 16, I). Depois, a varredura de retenção conclui a anonimização.';

-- ═══════════════════════════════════════════════════════════════════
-- 1. Tabelas de fidelidade
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS loyalty_programs (
  id               text PRIMARY KEY DEFAULT 'lp_' || replace(gen_random_uuid()::text, '-', ''),
  property_id      text NOT NULL UNIQUE REFERENCES properties(id) ON DELETE CASCADE,
  name             text NOT NULL DEFAULT 'Programa de fidelidade',
  currency_name    text NOT NULL DEFAULT 'pontos',
  points_per_brl   numeric(8,3)  NOT NULL DEFAULT 1    CHECK (points_per_brl >= 0 AND points_per_brl <= 100),
  point_value_brl  numeric(10,4) NOT NULL DEFAULT 0.05 CHECK (point_value_brl >= 0),
  expiry_months    integer NOT NULL DEFAULT 24 CHECK (expiry_months BETWEEN 1 AND 120),
  welcome_bonus    integer NOT NULL DEFAULT 0  CHECK (welcome_bonus >= 0),
  auto_enroll      boolean NOT NULL DEFAULT true,
  active           boolean NOT NULL DEFAULT true,
  terms_url        text,
  launched_at      date NOT NULL DEFAULT CURRENT_DATE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS loyalty_tiers (
  id           text PRIMARY KEY DEFAULT 'lt_' || replace(gen_random_uuid()::text, '-', ''),
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  program_id   text NOT NULL REFERENCES loyalty_programs(id) ON DELETE CASCADE,
  code         text NOT NULL CHECK (code IN ('silver', 'gold', 'platinum')),
  name         text NOT NULL,
  position     smallint NOT NULL,
  min_points   integer NOT NULL DEFAULT 0 CHECK (min_points >= 0),
  multiplier   numeric(4,2) NOT NULL DEFAULT 1 CHECK (multiplier BETWEEN 1 AND 5),
  benefits     text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (program_id, code)
);

CREATE TABLE IF NOT EXISTS loyalty_members (
  id                 text PRIMARY KEY DEFAULT 'lm_' || replace(gen_random_uuid()::text, '-', ''),
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  program_id         text NOT NULL REFERENCES loyalty_programs(id) ON DELETE CASCADE,
  guest_id           text NOT NULL REFERENCES hotel_guests(id) ON DELETE CASCADE,
  member_number      text NOT NULL,
  tier_id            text REFERENCES loyalty_tiers(id) ON DELETE SET NULL,
  tier_locked        boolean NOT NULL DEFAULT false,
  points_balance     integer NOT NULL DEFAULT 0,
  lifetime_points    integer NOT NULL DEFAULT 0,
  qualifying_points  integer NOT NULL DEFAULT 0,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  enrolled_via       text NOT NULL DEFAULT 'front_desk'
                     CHECK (enrolled_via IN ('checkout', 'front_desk', 'booking_engine', 'import', 'public')),
  enrolled_at        timestamptz NOT NULL DEFAULT now(),
  enrolled_by        text,
  last_activity_at   timestamptz,
  closed_at          timestamptz,
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, guest_id),
  UNIQUE (property_id, member_number)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_members_tier ON loyalty_members (property_id, tier_id);

CREATE TABLE IF NOT EXISTS loyalty_rewards (
  id             text PRIMARY KEY DEFAULT 'lr_' || replace(gen_random_uuid()::text, '-', ''),
  property_id    text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name           text NOT NULL,
  description    text,
  category       text NOT NULL DEFAULT 'experience'
                 CHECK (category IN ('stay', 'upgrade', 'fb', 'spa', 'experience', 'transfer', 'amenity')),
  points_cost    integer NOT NULL CHECK (points_cost > 0),
  min_tier_code  text CHECK (min_tier_code IS NULL OR min_tier_code IN ('silver', 'gold', 'platinum')),
  stock          integer CHECK (stock IS NULL OR stock >= 0),
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_property ON loyalty_rewards (property_id, active);

CREATE TABLE IF NOT EXISTS loyalty_redemptions (
  id              text PRIMARY KEY DEFAULT 'lrd_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  member_id       text NOT NULL REFERENCES loyalty_members(id) ON DELETE CASCADE,
  reward_id       text REFERENCES loyalty_rewards(id) ON DELETE SET NULL,
  reward_name     text NOT NULL,
  points          integer NOT NULL CHECK (points > 0),
  status          text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'fulfilled', 'cancelled')),
  reservation_id  text REFERENCES reservations(id) ON DELETE SET NULL,
  notes           text,
  cancel_reason   text,
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  fulfilled_at    timestamptz,
  cancelled_at    timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_redemptions_member ON loyalty_redemptions (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loyalty_redemptions_open ON loyalty_redemptions (property_id) WHERE status = 'requested';

CREATE TABLE IF NOT EXISTS loyalty_ledger (
  id                text PRIMARY KEY DEFAULT 'll_' || replace(gen_random_uuid()::text, '-', ''),
  property_id       text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  member_id         text NOT NULL REFERENCES loyalty_members(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('earn', 'bonus', 'adjust', 'redeem', 'reversal', 'expire')),
  points            integer NOT NULL CHECK (points <> 0),
  balance_after     integer NOT NULL DEFAULT 0,
  points_remaining  integer NOT NULL DEFAULT 0 CHECK (points_remaining >= 0),
  expires_at        date,
  reason            text,
  reservation_id    text REFERENCES reservations(id) ON DELETE SET NULL,
  redemption_id     text REFERENCES loyalty_redemptions(id) ON DELETE SET NULL,
  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_member ON loyalty_ledger (member_id, created_at);
CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_property ON loyalty_ledger (property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_open_credit ON loyalty_ledger (member_id, expires_at) WHERE points_remaining > 0;
-- Idempotência: uma estadia credita pontos uma única vez.
CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_ledger_earn_reservation
  ON loyalty_ledger (reservation_id) WHERE kind = 'earn';

-- ═══════════════════════════════════════════════════════════════════
-- 2. Tabelas LGPD do hóspede
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS guest_consents (
  id              text PRIMARY KEY DEFAULT 'gc_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_id        text NOT NULL REFERENCES hotel_guests(id) ON DELETE CASCADE,
  purpose         text NOT NULL CHECK (purpose IN (
                    'terms', 'privacy_notice', 'marketing_email', 'marketing_whatsapp',
                    'marketing_sms', 'loyalty_program', 'profiling', 'data_sharing')),
  granted         boolean NOT NULL,
  legal_basis     text NOT NULL DEFAULT 'consent'
                  CHECK (legal_basis IN ('consent', 'contract', 'legal_obligation', 'legitimate_interest')),
  source          text NOT NULL DEFAULT 'front_desk' CHECK (source IN (
                    'booking_engine', 'pre_checkin', 'front_desk', 'kiosk', 'guest_portal',
                    'public_form', 'email_link', 'import', 'manager', 'loyalty_enrollment', 'anonymization')),
  policy_version  text,
  evidence        jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes           text,
  recorded_by     text,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_guest_consents_guest ON guest_consents (guest_id, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_guest_consents_property ON guest_consents (property_id, created_at DESC);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id                       text PRIMARY KEY DEFAULT 'pr_' || replace(gen_random_uuid()::text, '-', ''),
  property_id              text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  protocol                 text NOT NULL UNIQUE,
  guest_id                 text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  request_type             text NOT NULL CHECK (request_type IN (
                             'access', 'export', 'correction', 'deletion', 'consent_withdrawal', 'sharing_info')),
  status                   text NOT NULL DEFAULT 'open' CHECK (status IN (
                             'pending_verification', 'open', 'in_progress', 'completed', 'rejected', 'cancelled')),
  channel                  text NOT NULL DEFAULT 'public_form'
                           CHECK (channel IN ('public_form', 'email', 'front_desk', 'phone', 'whatsapp', 'manager')),
  requester_name           text NOT NULL,
  requester_email          text,
  requester_phone          text,
  requester_document       text,
  details                  text,
  received_at              timestamptz NOT NULL DEFAULT now(),
  due_at                   timestamptz NOT NULL,
  verification_token_hash  text,
  verification_sent_at     timestamptz,
  verification_expires_at  timestamptz,
  verified_at              timestamptz,
  verified_by              text,
  assigned_to              text,
  completed_at             timestamptz,
  resolution_notes         text,
  result                   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by               text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_privacy_requests_property ON privacy_requests (property_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_guest ON privacy_requests (guest_id) WHERE guest_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_privacy_requests_token ON privacy_requests (verification_token_hash)
  WHERE verification_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS privacy_request_events (
  id           text PRIMARY KEY DEFAULT 'pre_' || replace(gen_random_uuid()::text, '-', ''),
  request_id   text NOT NULL REFERENCES privacy_requests(id) ON DELETE CASCADE,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN (
                 'created', 'verification_sent', 'verification_failed', 'verified', 'linked',
                 'status_changed', 'exported', 'corrected', 'anonymized', 'notified', 'note')),
  actor_id     text,
  actor_label  text,
  notes        text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_privacy_request_events_request ON privacy_request_events (request_id, created_at);

CREATE TABLE IF NOT EXISTS privacy_retention_policies (
  id                text PRIMARY KEY DEFAULT 'prp_' || replace(gen_random_uuid()::text, '-', ''),
  property_id       text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  data_category     text NOT NULL CHECK (data_category IN (
                      'guest_profile', 'fiscal_documents', 'fnrh', 'marketing', 'communications',
                      'loyalty', 'pre_checkin_documents', 'access_logs')),
  retention_months  integer NOT NULL CHECK (retention_months BETWEEN 1 AND 240),
  action_after      text NOT NULL DEFAULT 'anonymize' CHECK (action_after IN ('anonymize', 'delete', 'review')),
  legal_basis       text NOT NULL,
  description       text,
  updated_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, data_category)
);

-- ═══════════════════════════════════════════════════════════════════
-- 3. updated_at, RLS, grants, metadados
-- ═══════════════════════════════════════════════════════════════════

DROP TRIGGER IF EXISTS loyalty_programs_updated_at ON loyalty_programs;
CREATE TRIGGER loyalty_programs_updated_at BEFORE UPDATE ON loyalty_programs
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();
DROP TRIGGER IF EXISTS loyalty_tiers_updated_at ON loyalty_tiers;
CREATE TRIGGER loyalty_tiers_updated_at BEFORE UPDATE ON loyalty_tiers
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();
DROP TRIGGER IF EXISTS loyalty_members_updated_at ON loyalty_members;
CREATE TRIGGER loyalty_members_updated_at BEFORE UPDATE ON loyalty_members
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();
DROP TRIGGER IF EXISTS loyalty_rewards_updated_at ON loyalty_rewards;
CREATE TRIGGER loyalty_rewards_updated_at BEFORE UPDATE ON loyalty_rewards
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();
DROP TRIGGER IF EXISTS loyalty_redemptions_updated_at ON loyalty_redemptions;
CREATE TRIGGER loyalty_redemptions_updated_at BEFORE UPDATE ON loyalty_redemptions
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();
DROP TRIGGER IF EXISTS privacy_requests_updated_at ON privacy_requests;
CREATE TRIGGER privacy_requests_updated_at BEFORE UPDATE ON privacy_requests
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();
DROP TRIGGER IF EXISTS privacy_retention_policies_updated_at ON privacy_retention_policies;
CREATE TRIGGER privacy_retention_policies_updated_at BEFORE UPDATE ON privacy_retention_policies
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

-- Prazo legal: 15 dias a partir do requerimento (Art. 19, II LGPD).
CREATE OR REPLACE FUNCTION privacy_requests__set_due()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.due_at IS NULL THEN
    NEW.due_at := NEW.received_at + interval '15 days';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS privacy_requests_set_due ON privacy_requests;
CREATE TRIGGER privacy_requests_set_due BEFORE INSERT ON privacy_requests
  FOR EACH ROW EXECUTE FUNCTION privacy_requests__set_due();

ALTER TABLE loyalty_programs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_tiers              ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_members            ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_rewards            ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_redemptions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_ledger             ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_consents             ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_requests           ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_request_events     ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_retention_policies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON loyalty_programs, loyalty_tiers, loyalty_members, loyalty_rewards, loyalty_redemptions,
              loyalty_ledger, guest_consents, privacy_requests, privacy_request_events,
              privacy_retention_policies
  FROM anon, authenticated;

GRANT SELECT ON loyalty_programs, loyalty_tiers, loyalty_members, loyalty_rewards, loyalty_redemptions,
                loyalty_ledger, guest_consents, privacy_request_events, privacy_retention_policies
  TO authenticated;
-- O hash do token de verificação nunca sai do banco.
GRANT SELECT (id, property_id, protocol, guest_id, request_type, status, channel, requester_name,
              requester_email, requester_phone, requester_document, details, received_at, due_at,
              verification_sent_at, verification_expires_at, verified_at, verified_by, assigned_to,
              completed_at, resolution_notes, result, created_by, created_at, updated_at)
  ON privacy_requests TO authenticated;

GRANT ALL ON loyalty_programs, loyalty_tiers, loyalty_members, loyalty_rewards, loyalty_redemptions,
             loyalty_ledger, guest_consents, privacy_requests, privacy_request_events,
             privacy_retention_policies
  TO service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['loyalty_programs', 'loyalty_tiers', 'loyalty_members', 'loyalty_rewards',
                           'loyalty_redemptions', 'loyalty_ledger', 'guest_consents',
                           'privacy_retention_policies']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_read', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (property_id IN (SELECT property_id FROM user_property_ids()))',
      t || '_read', t);
  END LOOP;
END $$;

-- Solicitações do titular: só quem responde por elas (owner/manager).
DROP POLICY IF EXISTS privacy_requests_read ON privacy_requests;
CREATE POLICY privacy_requests_read ON privacy_requests
  FOR SELECT TO authenticated
  USING (user_role_for(property_id) IN ('owner', 'manager'));

DROP POLICY IF EXISTS privacy_request_events_read ON privacy_request_events;
CREATE POLICY privacy_request_events_read ON privacy_request_events
  FOR SELECT TO authenticated
  USING (user_role_for(property_id) IN ('owner', 'manager'));

COMMENT ON TABLE loyalty_programs IS
  '{"domain":"people","label":"Programa de fidelidade","icon":"Award","description":"Regras do programa do hotel: pontos por real, validade, valor do ponto e adesão automática."}';
COMMENT ON TABLE loyalty_tiers IS
  '{"domain":"people","label":"Níveis de fidelidade","icon":"Medal","description":"Prata, Ouro e Platina com limiar, multiplicador e benefícios editáveis."}';
COMMENT ON TABLE loyalty_members IS
  '{"domain":"people","label":"Membros de fidelidade","icon":"BadgeCheck","description":"Hóspedes inscritos no programa, com saldo, nível e pontos qualificáveis.","pii":true}';
COMMENT ON TABLE loyalty_rewards IS
  '{"domain":"people","label":"Recompensas","icon":"Gift","description":"Catálogo de recompensas resgatáveis com pontos."}';
COMMENT ON TABLE loyalty_redemptions IS
  '{"domain":"people","label":"Resgates","icon":"Ticket","description":"Resgates de recompensas por membros: solicitado, entregue ou cancelado."}';
COMMENT ON TABLE loyalty_ledger IS
  '{"domain":"people","label":"Extrato de pontos","icon":"ListOrdered","description":"Acúmulos, bônus, ajustes, resgates, estornos e expirações. Consumo FIFO por validade."}';
COMMENT ON TABLE guest_consents IS
  '{"domain":"people","label":"Consentimentos do hóspede","icon":"ShieldCheck","description":"Histórico de consentimentos por finalidade, base legal e origem (LGPD Art. 7 e 8).","pii":true}';
COMMENT ON TABLE privacy_requests IS
  '{"domain":"people","label":"Solicitações do titular","icon":"FileLock","description":"Pedidos LGPD de acesso, exportação, correção e exclusão. Prazo de 15 dias.","pii":true}';
COMMENT ON TABLE privacy_request_events IS
  '{"domain":"people","label":"Histórico LGPD","icon":"History","description":"Trilha de cada solicitação do titular: verificação, exportação, correção, anonimização."}';
COMMENT ON TABLE privacy_retention_policies IS
  '{"domain":"people","label":"Política de retenção","icon":"Archive","description":"Prazo de guarda por categoria de dado e o que acontece depois."}';

-- ═══════════════════════════════════════════════════════════════════
-- 4. Helpers internos (sem EXECUTE para clientes)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION crm__actor()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p.id FROM profiles p WHERE p.auth_user_id = auth.uid() LIMIT 1
$$;

CREATE OR REPLACE FUNCTION crm__require(
  p_property_id text,
  p_roles       text[] DEFAULT ARRAY['owner', 'manager', 'staff']
)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (p_roles)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END;
$$;

-- Service role (rotas de API / cron) ou postgres sem JWT.
CREATE OR REPLACE FUNCTION crm__is_service()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(auth.role(), '') = 'service_role'
      OR (auth.uid() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
$$;

CREATE OR REPLACE FUNCTION crm__log(
  p_property_id text,
  p_event       text,
  p_entity_type text,
  p_entity_id   text,
  p_payload     jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_property_id, p_event, 'platform', crm__actor(), user_role_for(p_property_id),
          p_entity_type, p_entity_id, coalesce(p_payload, '{}'::jsonb));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'crm__log(%): %', p_event, SQLERRM;
END;
$$;

-- Consome pontos dos créditos com saldo, do que vence primeiro ao último.
-- p_as_of limita aos créditos lançados até aquele instante (replay);
-- p_expired_by limita aos créditos vencidos até aquela data (expiração).
CREATE OR REPLACE FUNCTION loyalty__consume(
  p_member_id  text,
  p_points     integer,
  p_as_of      timestamptz DEFAULT NULL,
  p_expired_by date DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r      record;
  v_left integer := p_points;
BEGIN
  FOR r IN
    SELECT l.id, l.points_remaining
      FROM loyalty_ledger l
     WHERE l.member_id = p_member_id
       AND l.points_remaining > 0
       AND (p_as_of IS NULL OR l.created_at <= p_as_of)
       AND (p_expired_by IS NULL OR l.expires_at <= p_expired_by)
     ORDER BY l.expires_at NULLS LAST, l.created_at, l.id
     FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;
    IF r.points_remaining <= v_left THEN
      UPDATE loyalty_ledger SET points_remaining = 0 WHERE id = r.id;
      v_left := v_left - r.points_remaining;
    ELSE
      UPDATE loyalty_ledger SET points_remaining = r.points_remaining - v_left WHERE id = r.id;
      v_left := 0;
    END IF;
  END LOOP;
  RETURN p_points - v_left;
END;
$$;

-- Nível = maior limiar atingido pelos pontos de estadia (earn) dos últimos
-- 12 meses. Nível travado manualmente não muda.
CREATE OR REPLACE FUNCTION loyalty__recalc_tier(p_member_id text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_m    loyalty_members%ROWTYPE;
  v_q    integer;
  v_tier text;
BEGIN
  SELECT * INTO v_m FROM loyalty_members WHERE id = p_member_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT coalesce(sum(l.points), 0)::integer INTO v_q
    FROM loyalty_ledger l
   WHERE l.member_id = p_member_id AND l.kind = 'earn' AND l.created_at >= now() - interval '12 months';

  IF v_m.tier_locked THEN
    v_tier := v_m.tier_id;
  ELSE
    SELECT t.id INTO v_tier
      FROM loyalty_tiers t
     WHERE t.program_id = v_m.program_id AND t.min_points <= v_q
     ORDER BY t.min_points DESC, t.position DESC
     LIMIT 1;
  END IF;

  UPDATE loyalty_members
     SET qualifying_points = v_q, tier_id = coalesce(v_tier, tier_id)
   WHERE id = p_member_id;
END;
$$;

-- Lança no extrato e atualiza saldo. Débitos (exceto expire, que já zerou
-- o crédito vencido) consomem créditos FIFO e exigem saldo.
CREATE OR REPLACE FUNCTION loyalty__post(
  p_member_id      text,
  p_kind           text,
  p_points         integer,
  p_reason         text,
  p_reservation_id text DEFAULT NULL,
  p_redemption_id  text DEFAULT NULL,
  p_actor          text DEFAULT NULL,
  p_created_at     timestamptz DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_m       loyalty_members%ROWTYPE;
  v_prog    loyalty_programs%ROWTYPE;
  v_id      text := 'll_' || replace(gen_random_uuid()::text, '-', '');
  v_at      timestamptz := coalesce(p_created_at, clock_timestamp());
  v_expires date;
BEGIN
  IF p_points IS NULL OR p_points = 0 THEN
    RAISE EXCEPTION 'zero_points' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_m FROM loyalty_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_prog FROM loyalty_programs WHERE id = v_m.program_id;

  IF p_points < 0 THEN
    IF p_kind <> 'expire' THEN
      IF v_m.points_balance + p_points < 0 THEN
        RAISE EXCEPTION 'insufficient_points' USING ERRCODE = '22023';
      END IF;
      PERFORM loyalty__consume(p_member_id, -p_points);
    END IF;
  ELSE
    v_expires := (v_at::date + make_interval(months => v_prog.expiry_months))::date;
  END IF;

  INSERT INTO loyalty_ledger (id, property_id, member_id, kind, points, balance_after, points_remaining,
                              expires_at, reason, reservation_id, redemption_id, created_by, created_at)
  VALUES (v_id, v_m.property_id, p_member_id, p_kind, p_points, v_m.points_balance + p_points,
          greatest(p_points, 0), v_expires, p_reason, p_reservation_id, p_redemption_id, p_actor, v_at);

  UPDATE loyalty_members SET
    points_balance   = points_balance + p_points,
    lifetime_points  = lifetime_points
                       + CASE WHEN p_points > 0 AND p_kind IN ('earn', 'bonus', 'adjust') THEN p_points ELSE 0 END,
    last_activity_at = greatest(coalesce(last_activity_at, v_at), v_at)
  WHERE id = p_member_id;

  IF p_kind = 'earn' THEN
    PERFORM loyalty__recalc_tier(p_member_id);
  END IF;
  RETURN v_id;
END;
$$;

-- Recalcula FIFO, saldos corridos, totais e nível a partir do extrato.
-- Usado pelos seeds e para reparo.
CREATE OR REPLACE FUNCTION loyalty__rebuild_member(p_member_id text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r      record;
  v_bal  integer := 0;
  v_life integer := 0;
  v_last timestamptz;
BEGIN
  UPDATE loyalty_ledger
     SET points_remaining = CASE WHEN points > 0 THEN points ELSE 0 END
   WHERE member_id = p_member_id;

  FOR r IN
    SELECT l.id, l.kind, l.points, l.created_at
      FROM loyalty_ledger l
     WHERE l.member_id = p_member_id
     ORDER BY l.created_at, l.id
  LOOP
    v_bal := v_bal + r.points;
    IF r.points > 0 AND r.kind IN ('earn', 'bonus', 'adjust') THEN
      v_life := v_life + r.points;
    END IF;
    IF r.points < 0 THEN
      IF r.kind = 'expire' THEN
        PERFORM loyalty__consume(p_member_id, -r.points, r.created_at, r.created_at::date);
      ELSE
        PERFORM loyalty__consume(p_member_id, -r.points, r.created_at, NULL);
      END IF;
    END IF;
    UPDATE loyalty_ledger SET balance_after = v_bal WHERE id = r.id;
    v_last := r.created_at;
  END LOOP;

  UPDATE loyalty_members
     SET points_balance = v_bal, lifetime_points = v_life,
         last_activity_at = coalesce(v_last, last_activity_at)
   WHERE id = p_member_id;
  PERFORM loyalty__recalc_tier(p_member_id);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty__enroll(
  p_property_id text,
  p_guest_id    text,
  p_via         text,
  p_actor       text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_prog  loyalty_programs%ROWTYPE;
  v_guest hotel_guests%ROWTYPE;
  v_id    text;
  v_stat  text;
  v_num   integer;
  v_tier  text;
BEGIN
  SELECT * INTO v_prog FROM loyalty_programs WHERE property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'program_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_guest FROM hotel_guests WHERE id = p_guest_id AND property_id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;
  IF v_guest.anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION 'guest_anonymized' USING ERRCODE = '22023';
  END IF;

  SELECT m.id, m.status INTO v_id, v_stat
    FROM loyalty_members m WHERE m.property_id = p_property_id AND m.guest_id = p_guest_id;
  IF v_id IS NOT NULL THEN
    IF v_stat <> 'active' THEN
      UPDATE loyalty_members SET status = 'active', closed_at = NULL WHERE id = v_id;
    END IF;
    RETURN v_id;
  END IF;

  SELECT coalesce(max(nullif(regexp_replace(m.member_number, '\D', '', 'g'), '')::integer), 0) + 1
    INTO v_num FROM loyalty_members m WHERE m.property_id = p_property_id;
  SELECT t.id INTO v_tier FROM loyalty_tiers t
   WHERE t.program_id = v_prog.id ORDER BY t.min_points, t.position LIMIT 1;

  v_id := 'lm_' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO loyalty_members (id, property_id, program_id, guest_id, member_number, tier_id,
                               enrolled_via, enrolled_by, last_activity_at)
  VALUES (v_id, p_property_id, v_prog.id, p_guest_id, 'MH-' || lpad(v_num::text, 5, '0'), v_tier,
          p_via, p_actor, now());

  INSERT INTO guest_consents (property_id, guest_id, purpose, granted, legal_basis, source, recorded_by, notes)
  VALUES (p_property_id, p_guest_id, 'loyalty_program', true, 'contract', 'loyalty_enrollment', p_actor,
          CASE WHEN p_via = 'checkout' THEN 'Adesão automática no check-out, conforme termos do programa.'
               ELSE 'Adesão ao programa de fidelidade.' END);

  IF v_prog.welcome_bonus > 0 THEN
    PERFORM loyalty__post(v_id, 'bonus', v_prog.welcome_bonus, 'Bônus de boas-vindas', NULL, NULL, p_actor);
  END IF;
  RETURN v_id;
END;
$$;

-- Acúmulo de uma estadia encerrada. Nunca lança exceção para "não se
-- aplica": devolve o motivo em `skipped`.
CREATE OR REPLACE FUNCTION loyalty__accrue(p_reservation_id text, p_actor text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_r     reservations%ROWTYPE;
  v_prog  loyalty_programs%ROWTYPE;
  v_g     hotel_guests%ROWTYPE;
  v_m     loyalty_members%ROWTYPE;
  v_mid   text;
  v_mult  numeric := 1;
  v_base  numeric;
  v_pts   integer;
  v_ll    text;
  v_opt   boolean;
BEGIN
  SELECT * INTO v_r FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'skipped', 'reservation_not_found'); END IF;
  IF v_r.status <> 'checked_out' THEN RETURN jsonb_build_object('ok', false, 'skipped', 'not_checked_out'); END IF;
  IF v_r.primary_guest_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'skipped', 'no_guest'); END IF;

  SELECT * INTO v_prog FROM loyalty_programs WHERE property_id = v_r.property_id;
  IF NOT FOUND OR NOT v_prog.active THEN RETURN jsonb_build_object('ok', false, 'skipped', 'no_program'); END IF;
  IF v_r.check_out_date < v_prog.launched_at THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'before_program');
  END IF;

  SELECT * INTO v_g FROM hotel_guests WHERE id = v_r.primary_guest_id;
  IF NOT FOUND OR v_g.anonymized_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'guest_unavailable');
  END IF;

  IF EXISTS (SELECT 1 FROM loyalty_ledger l WHERE l.reservation_id = p_reservation_id AND l.kind = 'earn') THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'already_accrued');
  END IF;

  SELECT * INTO v_m FROM loyalty_members m
   WHERE m.property_id = v_r.property_id AND m.guest_id = v_r.primary_guest_id;
  IF NOT FOUND THEN
    IF NOT v_prog.auto_enroll THEN
      RETURN jsonb_build_object('ok', false, 'skipped', 'not_member');
    END IF;
    SELECT c.granted INTO v_opt FROM guest_consents c
     WHERE c.guest_id = v_r.primary_guest_id AND c.purpose = 'loyalty_program'
     ORDER BY c.created_at DESC, c.id DESC LIMIT 1;
    IF v_opt IS FALSE THEN
      RETURN jsonb_build_object('ok', false, 'skipped', 'opted_out');
    END IF;
    v_mid := loyalty__enroll(v_r.property_id, v_r.primary_guest_id, 'checkout', p_actor);
    SELECT * INTO v_m FROM loyalty_members WHERE id = v_mid;
  END IF;

  IF v_m.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'member_inactive');
  END IF;

  SELECT t.multiplier INTO v_mult FROM loyalty_tiers t WHERE t.id = v_m.tier_id;
  v_base := greatest(coalesce(v_r.total_amount, 0) - coalesce(v_r.tax_amount, 0), 0);
  v_pts := floor(v_base * v_prog.points_per_brl * coalesce(v_mult, 1))::integer;
  IF v_pts <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'zero_points');
  END IF;

  v_ll := loyalty__post(v_m.id, 'earn', v_pts,
                        format('Estadia %s · %s noite%s', v_r.confirmation_code, v_r.nights,
                               CASE WHEN v_r.nights > 1 THEN 's' ELSE '' END),
                        p_reservation_id, NULL, p_actor);

  PERFORM crm__log(v_r.property_id, 'loyalty.points_earned', 'loyalty_member', v_m.id,
                   jsonb_build_object('reservation_id', p_reservation_id, 'points', v_pts));

  RETURN jsonb_build_object('ok', true, 'member_id', v_m.id, 'points', v_pts, 'ledger_id', v_ll);
END;
$$;

-- Gatilho do check-out: credita pontos sem nunca bloquear o check-out.
CREATE OR REPLACE FUNCTION loyalty__on_reservation_checkout()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  BEGIN
    PERFORM loyalty__accrue(NEW.id, crm__actor());
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'loyalty accrual skipped for reservation %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_loyalty_on_checkout ON reservations;
CREATE TRIGGER trg_loyalty_on_checkout
  AFTER UPDATE OF status ON reservations
  FOR EACH ROW
  WHEN (NEW.status = 'checked_out' AND OLD.status IS DISTINCT FROM 'checked_out')
  EXECUTE FUNCTION loyalty__on_reservation_checkout();

-- Consentimentos de marketing espelham hotel_guests.marketing_opt_in,
-- que as campanhas existentes já usam.
CREATE OR REPLACE FUNCTION guest_consents__sync_opt_in()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.purpose IN ('marketing_email', 'marketing_whatsapp', 'marketing_sms') THEN
    UPDATE hotel_guests g
       SET marketing_opt_in = EXISTS (
             SELECT 1 FROM (
               SELECT DISTINCT ON (c.purpose) c.purpose, c.granted
                 FROM guest_consents c
                WHERE c.guest_id = NEW.guest_id
                  AND c.purpose IN ('marketing_email', 'marketing_whatsapp', 'marketing_sms')
                ORDER BY c.purpose, c.created_at DESC, c.id DESC
             ) x WHERE x.granted)
     WHERE g.id = NEW.guest_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guest_consents_sync_opt_in ON guest_consents;
CREATE TRIGGER trg_guest_consents_sync_opt_in
  AFTER INSERT ON guest_consents
  FOR EACH ROW EXECUTE FUNCTION guest_consents__sync_opt_in();

-- ═══════════════════════════════════════════════════════════════════
-- 5. RPCs de fidelidade
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION loyalty_overview(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_prog loyalty_programs%ROWTYPE;
BEGIN
  PERFORM crm__require(p_property_id);
  SELECT * INTO v_prog FROM loyalty_programs WHERE property_id = p_property_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('program', NULL, 'tiers', '[]'::jsonb, 'kpis', '{}'::jsonb,
                              'recent', '[]'::jsonb, 'open_redemptions', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'program', jsonb_build_object(
      'id', v_prog.id, 'name', v_prog.name, 'currency_name', v_prog.currency_name,
      'points_per_brl', v_prog.points_per_brl, 'point_value_brl', v_prog.point_value_brl,
      'expiry_months', v_prog.expiry_months, 'welcome_bonus', v_prog.welcome_bonus,
      'auto_enroll', v_prog.auto_enroll, 'active', v_prog.active, 'terms_url', v_prog.terms_url,
      'launched_at', v_prog.launched_at),
    'tiers', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name, 'position', t.position,
        'min_points', t.min_points, 'multiplier', t.multiplier, 'benefits', to_jsonb(t.benefits),
        'members', (SELECT count(*) FROM loyalty_members m WHERE m.tier_id = t.id AND m.status = 'active')
      ) ORDER BY t.position)
      FROM loyalty_tiers t WHERE t.program_id = v_prog.id), '[]'::jsonb),
    'kpis', (
      SELECT jsonb_build_object(
        'members',            (SELECT count(*) FROM loyalty_members m WHERE m.property_id = p_property_id AND m.status = 'active'),
        'new_30d',            (SELECT count(*) FROM loyalty_members m WHERE m.property_id = p_property_id AND m.enrolled_at >= now() - interval '30 days'),
        'active_12m',         (SELECT count(DISTINCT l.member_id) FROM loyalty_ledger l
                                WHERE l.property_id = p_property_id AND l.kind = 'earn' AND l.created_at >= now() - interval '12 months'),
        'points_outstanding', coalesce((SELECT sum(m.points_balance) FROM loyalty_members m WHERE m.property_id = p_property_id AND m.status = 'active'), 0),
        'liability_brl',      round(coalesce((SELECT sum(m.points_balance) FROM loyalty_members m WHERE m.property_id = p_property_id AND m.status = 'active'), 0) * v_prog.point_value_brl, 2),
        'issued_30d',         coalesce((SELECT sum(l.points) FROM loyalty_ledger l WHERE l.property_id = p_property_id AND l.points > 0
                                AND l.kind IN ('earn', 'bonus', 'adjust') AND l.created_at >= now() - interval '30 days'), 0),
        'redeemed_30d',       coalesce((SELECT -sum(l.points) FROM loyalty_ledger l WHERE l.property_id = p_property_id
                                AND l.kind = 'redeem' AND l.created_at >= now() - interval '30 days'), 0),
        'expiring_90d',       coalesce((SELECT sum(l.points_remaining) FROM loyalty_ledger l WHERE l.property_id = p_property_id
                                AND l.points_remaining > 0 AND l.expires_at BETWEEN CURRENT_DATE AND CURRENT_DATE + 90), 0),
        'expired_pending',    coalesce((SELECT sum(l.points_remaining) FROM loyalty_ledger l WHERE l.property_id = p_property_id
                                AND l.points_remaining > 0 AND l.expires_at < CURRENT_DATE), 0),
        'redemptions_open',   (SELECT count(*) FROM loyalty_redemptions d WHERE d.property_id = p_property_id AND d.status = 'requested'),
        'redemption_rate',    coalesce((
                                SELECT round(100.0 * coalesce(-sum(l.points) FILTER (WHERE l.kind = 'redeem'), 0)
                                       / nullif(sum(l.points) FILTER (WHERE l.points > 0 AND l.kind IN ('earn', 'bonus', 'adjust')), 0), 1)
                                FROM loyalty_ledger l WHERE l.property_id = p_property_id), 0)
      )),
    'recent', coalesce((
      SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
        SELECT l.created_at, jsonb_build_object(
          'id', l.id, 'kind', l.kind, 'points', l.points, 'reason', l.reason, 'created_at', l.created_at,
          'member_id', m.id, 'member_number', m.member_number, 'full_name', g.full_name) AS j
          FROM loyalty_ledger l
          JOIN loyalty_members m ON m.id = l.member_id
          JOIN hotel_guests g ON g.id = m.guest_id
         WHERE l.property_id = p_property_id
         ORDER BY l.created_at DESC
         LIMIT 12) x), '[]'::jsonb),
    'open_redemptions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'reward_name', d.reward_name, 'points', d.points, 'created_at', d.created_at,
        'notes', d.notes, 'member_id', m.id, 'member_number', m.member_number, 'full_name', g.full_name
      ) ORDER BY d.created_at)
        FROM loyalty_redemptions d
        JOIN loyalty_members m ON m.id = d.member_id
        JOIN hotel_guests g ON g.id = m.guest_id
       WHERE d.property_id = p_property_id AND d.status = 'requested'), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_members_list(
  p_property_id text,
  p_tier_code   text DEFAULT NULL,
  p_query       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_q text := nullif(trim(coalesce(p_query, '')), '');
BEGIN
  PERFORM crm__require(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', m.id, 'member_number', m.member_number, 'guest_id', g.id, 'full_name', g.full_name,
      'email', g.email, 'phone', g.phone, 'status', m.status,
      'tier_id', t.id, 'tier_code', t.code, 'tier_name', t.name, 'tier_locked', m.tier_locked,
      'points_balance', m.points_balance, 'lifetime_points', m.lifetime_points,
      'qualifying_points', m.qualifying_points, 'enrolled_at', m.enrolled_at,
      'enrolled_via', m.enrolled_via, 'last_activity_at', m.last_activity_at,
      'next_tier_name', nt.name,
      'points_to_next', CASE WHEN nt.min_points IS NULL THEN NULL ELSE greatest(nt.min_points - m.qualifying_points, 0) END
    ) ORDER BY coalesce(t.position, 0) DESC, m.points_balance DESC, g.full_name)
    FROM loyalty_members m
    JOIN hotel_guests g ON g.id = m.guest_id
    LEFT JOIN loyalty_tiers t ON t.id = m.tier_id
    LEFT JOIN LATERAL (
      SELECT t2.name, t2.min_points FROM loyalty_tiers t2
       WHERE t2.program_id = m.program_id AND t2.min_points > m.qualifying_points
       ORDER BY t2.min_points LIMIT 1
    ) nt ON true
    WHERE m.property_id = p_property_id
      AND (p_tier_code IS NULL OR p_tier_code = '' OR p_tier_code = 'all' OR t.code = p_tier_code)
      AND (v_q IS NULL OR g.full_name ILIKE '%' || v_q || '%' OR g.email ILIKE '%' || v_q || '%'
           OR m.member_number ILIKE '%' || v_q || '%')
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_member_detail(p_property_id text, p_member_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_m    loyalty_members%ROWTYPE;
  v_prog loyalty_programs%ROWTYPE;
  v_mult numeric := 1;
  v_pos  integer := 0;
BEGIN
  PERFORM crm__require(p_property_id);
  SELECT * INTO v_m FROM loyalty_members WHERE id = p_member_id AND property_id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_prog FROM loyalty_programs WHERE id = v_m.program_id;
  SELECT t.multiplier, t.position INTO v_mult, v_pos FROM loyalty_tiers t WHERE t.id = v_m.tier_id;

  RETURN jsonb_build_object(
    'member', jsonb_build_object(
      'id', v_m.id, 'member_number', v_m.member_number, 'status', v_m.status,
      'tier_id', v_m.tier_id, 'tier_locked', v_m.tier_locked, 'points_balance', v_m.points_balance,
      'lifetime_points', v_m.lifetime_points, 'qualifying_points', v_m.qualifying_points,
      'enrolled_at', v_m.enrolled_at, 'enrolled_via', v_m.enrolled_via,
      'last_activity_at', v_m.last_activity_at, 'notes', v_m.notes,
      'liability_brl', round(v_m.points_balance * v_prog.point_value_brl, 2)),
    'program', jsonb_build_object('name', v_prog.name, 'currency_name', v_prog.currency_name,
      'points_per_brl', v_prog.points_per_brl, 'expiry_months', v_prog.expiry_months,
      'point_value_brl', v_prog.point_value_brl),
    'guest', (SELECT jsonb_build_object(
      'id', g.id, 'full_name', g.full_name, 'email', g.email, 'phone', g.phone,
      'nationality', g.nationality, 'city', g.city, 'date_of_birth', g.date_of_birth,
      'marketing_opt_in', g.marketing_opt_in, 'anonymized_at', g.anonymized_at)
      FROM hotel_guests g WHERE g.id = v_m.guest_id),
    'tiers', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'code', t.code, 'name', t.name, 'position', t.position, 'min_points', t.min_points,
      'multiplier', t.multiplier, 'benefits', to_jsonb(t.benefits)) ORDER BY t.position)
      FROM loyalty_tiers t WHERE t.program_id = v_m.program_id), '[]'::jsonb),
    'ledger', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'kind', l.kind, 'points', l.points, 'balance_after', l.balance_after,
      'points_remaining', l.points_remaining, 'expires_at', l.expires_at, 'reason', l.reason,
      'reservation_id', l.reservation_id, 'redemption_id', l.redemption_id, 'created_at', l.created_at,
      'created_by_name', p.name) ORDER BY l.created_at DESC, l.id DESC)
      FROM loyalty_ledger l LEFT JOIN profiles p ON p.id = l.created_by
      WHERE l.member_id = v_m.id), '[]'::jsonb),
    'redemptions', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'reward_id', d.reward_id, 'reward_name', d.reward_name, 'points', d.points,
      'status', d.status, 'notes', d.notes, 'cancel_reason', d.cancel_reason, 'created_at', d.created_at,
      'fulfilled_at', d.fulfilled_at, 'cancelled_at', d.cancelled_at) ORDER BY d.created_at DESC)
      FROM loyalty_redemptions d WHERE d.member_id = v_m.id), '[]'::jsonb),
    'expiring', coalesce((SELECT jsonb_agg(jsonb_build_object('expires_at', x.expires_at, 'points', x.pts)
      ORDER BY x.expires_at) FROM (
        SELECT l.expires_at, sum(l.points_remaining)::integer AS pts
          FROM loyalty_ledger l
         WHERE l.member_id = v_m.id AND l.points_remaining > 0 AND l.expires_at IS NOT NULL
         GROUP BY l.expires_at) x), '[]'::jsonb),
    'unaccrued_stays', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'reservation_id', r.id, 'confirmation_code', r.confirmation_code, 'check_in_date', r.check_in_date,
      'check_out_date', r.check_out_date, 'nights', r.nights, 'total_amount', r.total_amount,
      'estimated_points', floor(greatest(r.total_amount - r.tax_amount, 0) * v_prog.points_per_brl * coalesce(v_mult, 1))::integer
    ) ORDER BY r.check_out_date DESC)
      FROM reservations r
     WHERE r.property_id = p_property_id AND r.primary_guest_id = v_m.guest_id AND r.status = 'checked_out'
       AND r.check_out_date >= v_prog.launched_at
       AND NOT EXISTS (SELECT 1 FROM loyalty_ledger l WHERE l.reservation_id = r.id AND l.kind = 'earn')), '[]'::jsonb),
    'rewards', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', w.id, 'name', w.name, 'category', w.category, 'points_cost', w.points_cost,
      'min_tier_code', w.min_tier_code, 'stock', w.stock,
      'affordable', w.points_cost <= v_m.points_balance,
      'tier_ok', w.min_tier_code IS NULL OR coalesce(v_pos, 0) >= coalesce(
        (SELECT t.position FROM loyalty_tiers t WHERE t.program_id = v_m.program_id AND t.code = w.min_tier_code), 0),
      'in_stock', w.stock IS NULL OR w.stock > 0) ORDER BY w.points_cost)
      FROM loyalty_rewards w WHERE w.property_id = p_property_id AND w.active), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_program_save(p_property_id text, p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_prog loyalty_programs%ROWTYPE;
  v_new  boolean := false;
  s      jsonb := coalesce(p_settings, '{}'::jsonb);
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);

  SELECT * INTO v_prog FROM loyalty_programs WHERE property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    v_new := true;
    INSERT INTO loyalty_programs (property_id) VALUES (p_property_id) RETURNING * INTO v_prog;
  END IF;

  UPDATE loyalty_programs SET
    name            = coalesce(nullif(trim(s ->> 'name'), ''), name),
    currency_name   = coalesce(nullif(trim(s ->> 'currency_name'), ''), currency_name),
    points_per_brl  = coalesce((s ->> 'points_per_brl')::numeric, points_per_brl),
    point_value_brl = coalesce((s ->> 'point_value_brl')::numeric, point_value_brl),
    expiry_months   = coalesce((s ->> 'expiry_months')::integer, expiry_months),
    welcome_bonus   = coalesce((s ->> 'welcome_bonus')::integer, welcome_bonus),
    auto_enroll     = coalesce((s ->> 'auto_enroll')::boolean, auto_enroll),
    active          = coalesce((s ->> 'active')::boolean, active),
    terms_url       = CASE WHEN s ? 'terms_url' THEN nullif(trim(s ->> 'terms_url'), '') ELSE terms_url END
  WHERE id = v_prog.id
  RETURNING * INTO v_prog;

  IF v_new THEN
    INSERT INTO loyalty_tiers (property_id, program_id, code, name, position, min_points, multiplier, benefits) VALUES
      (p_property_id, v_prog.id, 'silver',   'Prata',   1, 0,     1.00, ARRAY['Late check-out até 13h, conforme disponibilidade', 'Água e frutas de boas-vindas']),
      (p_property_id, v_prog.id, 'gold',     'Ouro',    2, 4000,  1.25, ARRAY['Upgrade na chegada, conforme disponibilidade', 'Late check-out até 14h', 'Drink de boas-vindas']),
      (p_property_id, v_prog.id, 'platinum', 'Platina', 3, 12000, 1.50, ARRAY['Upgrade garantido com 72h de antecedência', 'Late check-out até 16h', 'Transfer de chegada'])
    ON CONFLICT (program_id, code) DO NOTHING;
  END IF;

  PERFORM crm__log(p_property_id, CASE WHEN v_new THEN 'loyalty.program_created' ELSE 'loyalty.program_updated' END,
                   'loyalty_program', v_prog.id, s);
  RETURN jsonb_build_object('ok', true, 'id', v_prog.id, 'created', v_new);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_tier_save(
  p_property_id text,
  p_tier_id     text,
  p_name        text,
  p_min_points  integer,
  p_multiplier  numeric,
  p_benefits    text[]
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_t loyalty_tiers%ROWTYPE;
  r   record;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO v_t FROM loyalty_tiers WHERE id = p_tier_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'tier_not_found' USING ERRCODE = '22023';
  END IF;
  IF nullif(trim(coalesce(p_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'name_required' USING ERRCODE = '22023';
  END IF;
  IF v_t.position = 1 AND coalesce(p_min_points, 0) <> 0 THEN
    RAISE EXCEPTION 'base_tier_must_start_at_zero' USING ERRCODE = '22023';
  END IF;
  -- Limiares crescentes por posição.
  IF EXISTS (SELECT 1 FROM loyalty_tiers t WHERE t.program_id = v_t.program_id AND t.id <> v_t.id
               AND ((t.position < v_t.position AND t.min_points >= p_min_points)
                 OR (t.position > v_t.position AND t.min_points <= p_min_points))) THEN
    RAISE EXCEPTION 'tier_thresholds_out_of_order' USING ERRCODE = '22023';
  END IF;

  UPDATE loyalty_tiers SET
    name = trim(p_name),
    min_points = greatest(coalesce(p_min_points, 0), 0),
    multiplier = coalesce(p_multiplier, multiplier),
    benefits = coalesce(array_remove(p_benefits, ''), '{}')
  WHERE id = v_t.id;

  FOR r IN SELECT m.id FROM loyalty_members m WHERE m.program_id = v_t.program_id AND m.status = 'active' LOOP
    PERFORM loyalty__recalc_tier(r.id);
  END LOOP;

  PERFORM crm__log(p_property_id, 'loyalty.tier_updated', 'loyalty_tier', v_t.id,
                   jsonb_build_object('name', p_name, 'min_points', p_min_points, 'multiplier', p_multiplier));
  RETURN jsonb_build_object('ok', true, 'id', v_t.id);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_enroll_candidates(p_property_id text, p_query text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_q text := nullif(trim(coalesce(p_query, '')), '');
BEGIN
  PERFORM crm__require(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'full_name', x.full_name, 'email', x.email,
                                        'phone', x.phone, 'stays', x.stays) ORDER BY x.stays DESC, x.full_name)
    FROM (
      SELECT g.id, g.full_name, g.email, g.phone,
             (SELECT count(*) FROM reservations r WHERE r.primary_guest_id = g.id AND r.status = 'checked_out') AS stays
        FROM hotel_guests g
       WHERE g.property_id = p_property_id AND g.anonymized_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM loyalty_members m WHERE m.guest_id = g.id AND m.status = 'active')
         AND (v_q IS NULL OR g.full_name ILIKE '%' || v_q || '%' OR g.email ILIKE '%' || v_q || '%'
              OR g.document_number ILIKE '%' || v_q || '%')
       ORDER BY g.full_name
       LIMIT 20) x
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_enroll(p_property_id text, p_guest_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
BEGIN
  PERFORM crm__require(p_property_id);
  v_id := loyalty__enroll(p_property_id, p_guest_id, 'front_desk', crm__actor());
  PERFORM crm__log(p_property_id, 'loyalty.member_enrolled', 'loyalty_member', v_id,
                   jsonb_build_object('guest_id', p_guest_id));
  RETURN jsonb_build_object('ok', true, 'member_id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_adjust(
  p_property_id text,
  p_member_id   text,
  p_points      integer,
  p_reason      text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ll  text;
  v_bal integer;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  IF NOT EXISTS (SELECT 1 FROM loyalty_members m WHERE m.id = p_member_id AND m.property_id = p_property_id AND m.status = 'active') THEN
    RAISE EXCEPTION 'member_not_found' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;
  IF p_points IS NULL OR p_points = 0 OR abs(p_points) > 1000000 THEN
    RAISE EXCEPTION 'invalid_points' USING ERRCODE = '22023';
  END IF;

  v_ll := loyalty__post(p_member_id, 'adjust', p_points, trim(p_reason), NULL, NULL, crm__actor());
  SELECT points_balance INTO v_bal FROM loyalty_members WHERE id = p_member_id;
  PERFORM crm__log(p_property_id, 'loyalty.points_adjusted', 'loyalty_member', p_member_id,
                   jsonb_build_object('points', p_points, 'reason', p_reason));
  RETURN jsonb_build_object('ok', true, 'ledger_id', v_ll, 'balance', v_bal);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_member_set_tier(
  p_property_id text,
  p_member_id   text,
  p_tier_id     text,
  p_locked      boolean
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_m loyalty_members%ROWTYPE;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO v_m FROM loyalty_members WHERE id = p_member_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member_not_found' USING ERRCODE = '22023';
  END IF;
  IF p_locked AND NOT EXISTS (SELECT 1 FROM loyalty_tiers t WHERE t.id = p_tier_id AND t.program_id = v_m.program_id) THEN
    RAISE EXCEPTION 'tier_not_found' USING ERRCODE = '22023';
  END IF;

  UPDATE loyalty_members
     SET tier_locked = coalesce(p_locked, false),
         tier_id = CASE WHEN coalesce(p_locked, false) THEN p_tier_id ELSE tier_id END
   WHERE id = p_member_id;
  PERFORM loyalty__recalc_tier(p_member_id);
  PERFORM crm__log(p_property_id, 'loyalty.tier_overridden', 'loyalty_member', p_member_id,
                   jsonb_build_object('tier_id', p_tier_id, 'locked', p_locked));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_rewards_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', w.id, 'name', w.name, 'description', w.description, 'category', w.category,
      'points_cost', w.points_cost, 'min_tier_code', w.min_tier_code, 'stock', w.stock, 'active', w.active,
      'redemptions', (SELECT count(*) FROM loyalty_redemptions d WHERE d.reward_id = w.id AND d.status <> 'cancelled'),
      'updated_at', w.updated_at
    ) ORDER BY w.active DESC, w.points_cost)
    FROM loyalty_rewards w WHERE w.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_reward_save(p_property_id text, p_reward jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  w    jsonb := coalesce(p_reward, '{}'::jsonb);
  v_id text := nullif(w ->> 'id', '');
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  IF nullif(trim(coalesce(w ->> 'name', '')), '') IS NULL THEN
    RAISE EXCEPTION 'name_required' USING ERRCODE = '22023';
  END IF;
  IF coalesce((w ->> 'points_cost')::integer, 0) <= 0 THEN
    RAISE EXCEPTION 'invalid_points' USING ERRCODE = '22023';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO loyalty_rewards (property_id, name, description, category, points_cost, min_tier_code, stock, active)
    VALUES (p_property_id, trim(w ->> 'name'), nullif(trim(coalesce(w ->> 'description', '')), ''),
            coalesce(nullif(w ->> 'category', ''), 'experience'), (w ->> 'points_cost')::integer,
            nullif(w ->> 'min_tier_code', ''), nullif(w ->> 'stock', '')::integer,
            coalesce((w ->> 'active')::boolean, true))
    RETURNING id INTO v_id;
  ELSE
    UPDATE loyalty_rewards SET
      name = trim(w ->> 'name'),
      description = nullif(trim(coalesce(w ->> 'description', '')), ''),
      category = coalesce(nullif(w ->> 'category', ''), category),
      points_cost = (w ->> 'points_cost')::integer,
      min_tier_code = nullif(w ->> 'min_tier_code', ''),
      stock = nullif(w ->> 'stock', '')::integer,
      active = coalesce((w ->> 'active')::boolean, active)
    WHERE id = v_id AND property_id = p_property_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'reward_not_found' USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM crm__log(p_property_id, 'loyalty.reward_saved', 'loyalty_reward', v_id, w);
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_redeem(
  p_property_id    text,
  p_member_id      text,
  p_reward_id      text,
  p_notes          text DEFAULT NULL,
  p_reservation_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_m     loyalty_members%ROWTYPE;
  v_w     loyalty_rewards%ROWTYPE;
  v_pos   integer;
  v_need  integer;
  v_id    text := 'lrd_' || replace(gen_random_uuid()::text, '-', '');
  v_actor text := crm__actor();
  v_bal   integer;
BEGIN
  PERFORM crm__require(p_property_id);
  SELECT * INTO v_m FROM loyalty_members WHERE id = p_member_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND OR v_m.status <> 'active' THEN
    RAISE EXCEPTION 'member_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_w FROM loyalty_rewards WHERE id = p_reward_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND OR NOT v_w.active THEN
    RAISE EXCEPTION 'reward_not_found' USING ERRCODE = '22023';
  END IF;
  IF v_w.stock IS NOT NULL AND v_w.stock <= 0 THEN
    RAISE EXCEPTION 'out_of_stock' USING ERRCODE = '22023';
  END IF;
  IF v_w.min_tier_code IS NOT NULL THEN
    SELECT t.position INTO v_pos FROM loyalty_tiers t WHERE t.id = v_m.tier_id;
    SELECT t.position INTO v_need FROM loyalty_tiers t WHERE t.program_id = v_m.program_id AND t.code = v_w.min_tier_code;
    IF coalesce(v_pos, 0) < coalesce(v_need, 0) THEN
      RAISE EXCEPTION 'tier_required' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_m.points_balance < v_w.points_cost THEN
    RAISE EXCEPTION 'insufficient_points' USING ERRCODE = '22023';
  END IF;

  INSERT INTO loyalty_redemptions (id, property_id, member_id, reward_id, reward_name, points, status,
                                   reservation_id, notes, created_by)
  VALUES (v_id, p_property_id, p_member_id, v_w.id, v_w.name, v_w.points_cost, 'requested',
          nullif(p_reservation_id, ''), nullif(trim(coalesce(p_notes, '')), ''), v_actor);

  PERFORM loyalty__post(p_member_id, 'redeem', -v_w.points_cost, 'Resgate · ' || v_w.name, NULL, v_id, v_actor);

  IF v_w.stock IS NOT NULL THEN
    UPDATE loyalty_rewards SET stock = stock - 1 WHERE id = v_w.id;
  END IF;

  SELECT points_balance INTO v_bal FROM loyalty_members WHERE id = p_member_id;
  PERFORM crm__log(p_property_id, 'loyalty.reward_redeemed', 'loyalty_redemption', v_id,
                   jsonb_build_object('member_id', p_member_id, 'reward_id', v_w.id, 'points', v_w.points_cost));
  RETURN jsonb_build_object('ok', true, 'redemption_id', v_id, 'balance', v_bal);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_redemption_set_status(
  p_property_id   text,
  p_redemption_id text,
  p_status        text,
  p_reason        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_d     loyalty_redemptions%ROWTYPE;
  v_actor text := crm__actor();
BEGIN
  IF p_status = 'cancelled' THEN
    PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  ELSE
    PERFORM crm__require(p_property_id);
  END IF;
  SELECT * INTO v_d FROM loyalty_redemptions WHERE id = p_redemption_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'redemption_not_found' USING ERRCODE = '22023';
  END IF;
  IF v_d.status <> 'requested' THEN
    RAISE EXCEPTION 'redemption_closed' USING ERRCODE = '22023';
  END IF;

  IF p_status = 'fulfilled' THEN
    UPDATE loyalty_redemptions SET status = 'fulfilled', fulfilled_at = now() WHERE id = v_d.id;
  ELSIF p_status = 'cancelled' THEN
    UPDATE loyalty_redemptions SET status = 'cancelled', cancelled_at = now(),
           cancel_reason = nullif(trim(coalesce(p_reason, '')), '') WHERE id = v_d.id;
    PERFORM loyalty__post(v_d.member_id, 'reversal', v_d.points, 'Estorno · ' || v_d.reward_name, NULL, v_d.id, v_actor);
    UPDATE loyalty_rewards SET stock = stock + 1 WHERE id = v_d.reward_id AND stock IS NOT NULL;
  ELSE
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;

  PERFORM crm__log(p_property_id, 'loyalty.redemption_' || p_status, 'loyalty_redemption', v_d.id,
                   jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION loyalty_accrue_reservation(p_property_id text, p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  IF NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = p_reservation_id AND r.property_id = p_property_id) THEN
    RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = '22023';
  END IF;
  RETURN loyalty__accrue(p_reservation_id, crm__actor());
END;
$$;

-- Processa créditos vencidos e recalcula níveis. Gerente (botão) ou cron.
CREATE OR REPLACE FUNCTION loyalty_expire_points(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r         record;
  v_count   integer := 0;
  v_points  integer := 0;
  v_members integer := 0;
BEGIN
  IF NOT crm__is_service() THEN
    PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  END IF;

  FOR r IN
    SELECT l.id, l.member_id, l.points_remaining, l.expires_at
      FROM loyalty_ledger l
      JOIN loyalty_members m ON m.id = l.member_id
     WHERE l.property_id = p_property_id AND l.points_remaining > 0 AND l.expires_at < CURRENT_DATE
       AND m.status <> 'closed'
     ORDER BY l.member_id, l.expires_at, l.created_at
     FOR UPDATE OF l
  LOOP
    UPDATE loyalty_ledger SET points_remaining = 0 WHERE id = r.id;
    PERFORM loyalty__post(r.member_id, 'expire', -r.points_remaining,
                          'Pontos vencidos em ' || to_char(r.expires_at, 'DD/MM/YYYY'), NULL, NULL, crm__actor());
    v_count := v_count + 1;
    v_points := v_points + r.points_remaining;
  END LOOP;

  FOR r IN SELECT m.id FROM loyalty_members m WHERE m.property_id = p_property_id AND m.status = 'active' LOOP
    PERFORM loyalty__recalc_tier(r.id);
    v_members := v_members + 1;
  END LOOP;

  IF v_count > 0 THEN
    PERFORM crm__log(p_property_id, 'loyalty.points_expired', 'loyalty_program', p_property_id,
                     jsonb_build_object('entries', v_count, 'points', v_points));
  END IF;
  RETURN jsonb_build_object('ok', true, 'entries', v_count, 'points', v_points, 'members_recalculated', v_members);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. CRM — RFV, segmentos e tags
-- ═══════════════════════════════════════════════════════════════════
-- Escalas (hotel boutique, poucas estadias por hóspede):
--   R  ≤90d=5 · ≤180d=4 · ≤365d=3 · ≤730d=2 · >730d=1 · sem estadia=0
--   F  ≥6=5 · 4-5=4 · 3=3 · 2=2 · 1=1 · 0=0           (estadias concluídas)
--   V  ≥R$20k=5 · ≥10k=4 · ≥5k=3 · ≥2k=2 · >0=1        (soma total_amount)
-- Consentimento de marketing: havendo qualquer registro de marketing em
-- guest_consents, ele governa todos os canais; sem registro algum, vale o
-- flag legado hotel_guests.marketing_opt_in (e-mail e WhatsApp).

CREATE OR REPLACE FUNCTION crm__guest_rfv(p_property_id text)
RETURNS TABLE (
  guest_id         text,
  full_name        text,
  email            text,
  phone            text,
  nationality      text,
  city             text,
  guest_category   text,
  created_at       timestamptz,
  stays            integer,
  nights           integer,
  monetary         numeric,
  first_stay       date,
  last_stay        date,
  recency_days     integer,
  r_score          integer,
  f_score          integer,
  v_score          integer,
  segment          text,
  tags             text[],
  consent_email    boolean,
  consent_whatsapp boolean,
  consent_sms      boolean,
  consent_source   text,
  member_id        text,
  tier_code        text,
  points_balance   integer,
  upcoming         boolean,
  in_house         boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH st AS (
    SELECT r.primary_guest_id AS gid,
           (count(*) FILTER (WHERE r.status = 'checked_out'))::integer AS stays,
           coalesce(sum(r.nights) FILTER (WHERE r.status = 'checked_out'), 0)::integer AS nights,
           coalesce(sum(r.total_amount) FILTER (WHERE r.status = 'checked_out'), 0)::numeric(14,2) AS monetary,
           min(r.check_in_date) FILTER (WHERE r.status = 'checked_out') AS first_stay,
           max(r.check_out_date) FILTER (WHERE r.status = 'checked_out') AS last_stay,
           (count(*) FILTER (WHERE r.status = 'checked_out'
              AND r.channel IN ('direct', 'phone', 'whatsapp', 'email', 'walk_in')))::integer AS direct_stays,
           (count(*) FILTER (WHERE r.status = 'checked_out'
              AND r.channel IN ('booking_com', 'expedia', 'airbnb', 'decolar', 'agoda')))::integer AS ota_stays,
           coalesce(bool_or(r.status IN ('confirmed', 'tentative') AND r.check_in_date >= CURRENT_DATE), false) AS upcoming,
           coalesce(bool_or(r.status = 'checked_in'), false) AS in_house
      FROM reservations r
     WHERE r.property_id = p_property_id AND r.primary_guest_id IS NOT NULL
     GROUP BY r.primary_guest_id
  ),
  cons AS (
    SELECT DISTINCT ON (c.guest_id, c.purpose) c.guest_id, c.purpose, c.granted
      FROM guest_consents c
     WHERE c.property_id = p_property_id
       AND c.purpose IN ('marketing_email', 'marketing_whatsapp', 'marketing_sms')
     ORDER BY c.guest_id, c.purpose, c.created_at DESC, c.id DESC
  ),
  cp AS (
    SELECT k.guest_id,
           bool_or(k.purpose = 'marketing_email' AND k.granted)    AS c_email,
           bool_or(k.purpose = 'marketing_whatsapp' AND k.granted) AS c_wa,
           bool_or(k.purpose = 'marketing_sms' AND k.granted)      AS c_sms,
           bool_or(k.purpose = 'marketing_email')    AS rec_email,
           bool_or(k.purpose = 'marketing_whatsapp') AS rec_wa,
           bool_or(k.purpose = 'marketing_sms')      AS rec_sms
      FROM cons k
     GROUP BY k.guest_id
  ),
  base AS (
    SELECT g.id AS gid, g.full_name AS gname, g.email AS gemail, g.phone AS gphone,
           g.nationality AS gnat, g.city AS gcity, g.guest_category AS gcat, g.created_at AS gcreated,
           g.date_of_birth, g.is_habitue, g.loyalty_tier, g.marketing_opt_in,
           coalesce(st.stays, 0) AS n_stays, coalesce(st.nights, 0) AS n_nights,
           coalesce(st.monetary, 0) AS money, st.first_stay AS fs, st.last_stay AS ls,
           CASE WHEN st.last_stay IS NULL THEN NULL ELSE (CURRENT_DATE - st.last_stay) END AS rec_days,
           coalesce(st.direct_stays, 0) AS direct_stays, coalesce(st.ota_stays, 0) AS ota_stays,
           coalesce(st.upcoming, false) AS is_upcoming, coalesce(st.in_house, false) AS is_in_house,
           coalesce(cp.c_email, false) AS c_email, coalesce(cp.c_wa, false) AS c_wa, coalesce(cp.c_sms, false) AS c_sms,
           coalesce(cp.rec_email, false) AS rec_email, coalesce(cp.rec_wa, false) AS rec_wa,
           coalesce(cp.rec_sms, false) AS rec_sms,
           m.id AS mid, t.code AS tcode, m.points_balance AS pts
      FROM hotel_guests g
      LEFT JOIN st ON st.gid = g.id
      LEFT JOIN cp ON cp.guest_id = g.id
      LEFT JOIN loyalty_members m ON m.guest_id = g.id AND m.property_id = p_property_id AND m.status = 'active'
      LEFT JOIN loyalty_tiers t ON t.id = m.tier_id
     WHERE g.property_id = p_property_id AND g.anonymized_at IS NULL
  ),
  scored AS (
    SELECT b.*,
           CASE WHEN b.rec_days IS NULL THEN 0 WHEN b.rec_days <= 90 THEN 5 WHEN b.rec_days <= 180 THEN 4
                WHEN b.rec_days <= 365 THEN 3 WHEN b.rec_days <= 730 THEN 2 ELSE 1 END AS rs,
           CASE WHEN b.n_stays >= 6 THEN 5 WHEN b.n_stays >= 4 THEN 4 WHEN b.n_stays = 3 THEN 3
                WHEN b.n_stays = 2 THEN 2 WHEN b.n_stays = 1 THEN 1 ELSE 0 END AS fs_score,
           CASE WHEN b.money >= 20000 THEN 5 WHEN b.money >= 10000 THEN 4 WHEN b.money >= 5000 THEN 3
                WHEN b.money >= 2000 THEN 2 WHEN b.money > 0 THEN 1 ELSE 0 END AS vs,
           -- Com qualquer registro de marketing, o registro governa todos os canais
           -- (canal sem registro = sem consentimento). Sem registro: flag legado.
           CASE WHEN b.rec_email OR b.rec_wa OR b.rec_sms THEN b.c_email ELSE b.marketing_opt_in END AS ce,
           CASE WHEN b.rec_email OR b.rec_wa OR b.rec_sms THEN b.c_wa ELSE b.marketing_opt_in END AS cw,
           b.c_sms AS cs
      FROM base b
  )
  SELECT s.gid, s.gname, s.gemail, s.gphone, s.gnat, s.gcity, s.gcat, s.gcreated,
         s.n_stays, s.n_nights, s.money, s.fs, s.ls, s.rec_days,
         s.rs, s.fs_score, s.vs,
         CASE
           WHEN s.n_stays = 0                                  THEN 'prospects'
           WHEN s.rs >= 4 AND s.fs_score >= 4 AND s.vs >= 4    THEN 'champions'
           WHEN s.fs_score >= 3 AND s.rs >= 3                  THEN 'loyal'
           WHEN s.vs >= 4 AND s.rs >= 3                        THEN 'high_value'
           WHEN s.fs_score = 1 AND s.rs >= 4                   THEN 'new'
           WHEN s.fs_score >= 2 AND s.rs <= 2                  THEN 'at_risk'
           WHEN s.fs_score = 1 AND s.rs <= 2                   THEN 'hibernating'
           ELSE 'potential'
         END,
         array_remove(ARRAY[
           CASE WHEN s.loyalty_tier IN ('vip', 'gold') OR s.tcode = 'platinum' OR s.money >= 20000 THEN 'vip' END,
           CASE WHEN s.mid IS NOT NULL THEN 'fidelidade' END,
           CASE WHEN s.date_of_birth IS NOT NULL
                 AND EXTRACT(MONTH FROM s.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE) THEN 'aniversario_mes' END,
           CASE WHEN s.gnat IS NOT NULL AND s.gnat <> 'BR' THEN 'internacional' END,
           CASE WHEN s.gcat = 'corporate' THEN 'corporativo' END,
           CASE WHEN s.n_stays > 0 AND s.direct_stays * 2 > s.n_stays THEN 'reserva_direta' END,
           CASE WHEN s.ota_stays > 0 AND s.ota_stays * 2 >= s.n_stays THEN 'ota' END,
           CASE WHEN s.n_stays > 0 AND s.n_nights::numeric / s.n_stays >= 5 THEN 'longa_estadia' END,
           CASE WHEN s.is_habitue THEN 'habitue' END,
           CASE WHEN s.is_upcoming THEN 'estadia_futura' END,
           CASE WHEN s.is_in_house THEN 'hospedado' END,
           CASE WHEN s.ce OR s.cw OR s.cs THEN 'opt_in' END,
           CASE WHEN coalesce(length(s.gemail), 0) < 5 AND coalesce(length(s.gphone), 0) < 5 THEN 'sem_contato' END
         ]::text[], NULL),
         s.ce, s.cw, s.cs,
         CASE WHEN s.rec_email OR s.rec_wa OR s.rec_sms THEN 'registry'
              WHEN s.marketing_opt_in THEN 'legacy_flag' ELSE 'none' END,
         s.mid, s.tcode, s.pts, s.is_upcoming, s.is_in_house
    FROM scored s
$$;

-- Catálogo de segmentos e tags (rótulos em PT; a UI pode traduzir pela chave).
CREATE OR REPLACE FUNCTION crm__segment_defs()
RETURNS TABLE (key text, label text, description text, action text, ord integer)
LANGUAGE sql IMMUTABLE
AS $$
  VALUES
    ('champions',   'Campeões',          'Voltam com frequência, estiveram aqui há pouco e gastam bem.', 'Convite antecipado e upgrade surpresa.', 1),
    ('loyal',       'Fiéis',             'Três ou mais estadias e retorno no último ano.',               'Reconhecimento e benefícios do programa.', 2),
    ('high_value',  'Alto valor',        'Gasto alto em poucas estadias.',                               'Suítes e experiências exclusivas.', 3),
    ('new',         'Primeira estadia',  'Uma estadia nos últimos seis meses.',                          'Agradecimento e convite para voltar.', 4),
    ('potential',   'Potenciais',        'Retorno moderado, com espaço para crescer.',                   'Pacotes de fim de semana.', 5),
    ('at_risk',     'Em risco',          'Já voltaram, mas a última estadia passou de um ano.',          'Reativação com condição especial.', 6),
    ('hibernating', 'Hibernando',        'Uma estadia, há mais de um ano.',                              'Campanha sazonal leve.', 7),
    ('prospects',   'Sem estadia',       'Cadastro sem estadia concluída.',                              'Boas-vindas antes da chegada.', 8)
$$;

CREATE OR REPLACE FUNCTION crm__tag_defs()
RETURNS TABLE (key text, label text, ord integer)
LANGUAGE sql IMMUTABLE
AS $$
  VALUES
    ('vip', 'VIP', 1), ('fidelidade', 'Membro fidelidade', 2), ('aniversario_mes', 'Aniversário no mês', 3),
    ('internacional', 'Internacional', 4), ('corporativo', 'Corporativo', 5), ('reserva_direta', 'Reserva direta', 6),
    ('ota', 'Via OTA', 7), ('longa_estadia', 'Longa estadia', 8), ('habitue', 'Habitué', 9),
    ('estadia_futura', 'Estadia futura', 10), ('hospedado', 'Hospedado agora', 11),
    ('opt_in', 'Aceita marketing', 12), ('sem_contato', 'Sem contato', 13)
$$;

CREATE OR REPLACE FUNCTION guest_segments(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_out jsonb;
BEGIN
  PERFORM crm__require(p_property_id);

  WITH g AS (SELECT * FROM crm__guest_rfv(p_property_id)),
  tot AS (SELECT count(*)::numeric AS n FROM g)
  SELECT jsonb_build_object(
    'total',              (SELECT count(*) FROM g),
    'with_stays',         (SELECT count(*) FROM g WHERE g.stays > 0),
    'marketing_eligible', (SELECT count(*) FROM g WHERE (g.consent_email AND coalesce(length(g.email), 0) > 5)
                                                       OR (g.consent_whatsapp AND coalesce(length(g.phone), 0) > 5)),
    'avg_monetary',       coalesce((SELECT round(avg(g.monetary), 2) FROM g WHERE g.stays > 0), 0),
    'segments', (
      SELECT jsonb_agg(jsonb_build_object(
        'key', d.key, 'label', d.label, 'description', d.description, 'action', d.action,
        'count', coalesce(x.cnt, 0),
        'share', CASE WHEN (SELECT n FROM tot) > 0 THEN round(100 * coalesce(x.cnt, 0) / (SELECT n FROM tot), 1) ELSE 0 END,
        'marketing_eligible', coalesce(x.elig, 0),
        'total_monetary', coalesce(x.money, 0),
        'avg_monetary', coalesce(x.avg_money, 0),
        'avg_recency_days', x.avg_rec
      ) ORDER BY d.ord)
      FROM crm__segment_defs() d
      LEFT JOIN (
        SELECT g.segment, count(*) AS cnt,
               count(*) FILTER (WHERE (g.consent_email AND coalesce(length(g.email), 0) > 5)
                                   OR (g.consent_whatsapp AND coalesce(length(g.phone), 0) > 5)) AS elig,
               sum(g.monetary) AS money, round(avg(g.monetary), 2) AS avg_money,
               round(avg(g.recency_days))::integer AS avg_rec
          FROM g GROUP BY g.segment
      ) x ON x.segment = d.key
    ),
    'tags', (
      SELECT jsonb_agg(jsonb_build_object('key', d.key, 'label', d.label, 'count', coalesce(x.cnt, 0)) ORDER BY d.ord)
      FROM crm__tag_defs() d
      LEFT JOIN (SELECT u.tag, count(*) AS cnt FROM g, unnest(g.tags) AS u(tag) GROUP BY u.tag) x ON x.tag = d.key
    ),
    'matrix', coalesce((
      SELECT jsonb_agg(jsonb_build_object('r', m.r_score, 'f', m.f_score, 'count', m.cnt) ORDER BY m.r_score DESC, m.f_score DESC)
      FROM (SELECT g.r_score, g.f_score, count(*) AS cnt FROM g WHERE g.stays > 0 GROUP BY g.r_score, g.f_score) m
    ), '[]'::jsonb),
    'thresholds', jsonb_build_object(
      'recency_days', jsonb_build_array(90, 180, 365, 730),
      'frequency_stays', jsonb_build_array(1, 2, 3, 4, 6),
      'value_brl', jsonb_build_array(2000, 5000, 10000, 20000))
  ) INTO v_out;

  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION crm_guest_list(
  p_property_id text,
  p_segment     text DEFAULT NULL,
  p_tag         text DEFAULT NULL,
  p_query       text DEFAULT NULL,
  p_limit       integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_q text := nullif(trim(coalesce(p_query, '')), '');
BEGIN
  PERFORM crm__require(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.r_score DESC, x.monetary DESC, x.full_name)
    FROM (
      SELECT g.guest_id, g.full_name, g.email, g.phone, g.nationality, g.city, g.stays, g.nights,
             g.monetary, g.last_stay, g.recency_days, g.r_score, g.f_score, g.v_score,
             (g.r_score::text || g.f_score::text || g.v_score::text) AS rfv,
             g.segment, g.tags, g.consent_email, g.consent_whatsapp, g.consent_sms, g.consent_source,
             g.member_id, g.tier_code, g.points_balance
        FROM crm__guest_rfv(p_property_id) g
       WHERE (p_segment IS NULL OR p_segment IN ('', 'all') OR g.segment = p_segment)
         AND (p_tag IS NULL OR p_tag = '' OR p_tag = ANY (g.tags))
         AND (v_q IS NULL OR g.full_name ILIKE '%' || v_q || '%' OR g.email ILIKE '%' || v_q || '%')
       ORDER BY g.r_score DESC, g.monetary DESC, g.full_name
       LIMIT greatest(coalesce(p_limit, 300), 1)
    ) x
  ), '[]'::jsonb);
END;
$$;

-- Audiência pronta para campanhas: só quem tem consentimento vigente e
-- contato válido para o canal. Hóspedes anonimizados nunca entram.
CREATE OR REPLACE FUNCTION crm_segment_audience(
  p_property_id text,
  p_segment     text DEFAULT 'all',
  p_channel     text DEFAULT 'email',
  p_tag         text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_out jsonb;
BEGIN
  PERFORM crm__require(p_property_id);
  IF p_channel NOT IN ('email', 'whatsapp', 'sms') THEN
    RAISE EXCEPTION 'invalid_channel' USING ERRCODE = '22023';
  END IF;

  WITH g AS (
    SELECT * FROM crm__guest_rfv(p_property_id) r
     WHERE (p_segment IS NULL OR p_segment IN ('', 'all') OR r.segment = p_segment)
       AND (p_tag IS NULL OR p_tag = '' OR p_tag = ANY (r.tags))
  ),
  c AS (
    SELECT g.*,
           CASE p_channel WHEN 'email' THEN coalesce(length(g.email), 0) > 5 ELSE coalesce(length(g.phone), 0) > 5 END AS has_contact,
           CASE p_channel WHEN 'email' THEN g.consent_email WHEN 'whatsapp' THEN g.consent_whatsapp ELSE g.consent_sms END AS has_consent
      FROM g
  )
  SELECT jsonb_build_object(
    'ok', true, 'segment', coalesce(p_segment, 'all'), 'channel', p_channel, 'tag', p_tag,
    'total', (SELECT count(*) FROM c),
    'eligible', (SELECT count(*) FROM c WHERE c.has_contact AND c.has_consent),
    'excluded_no_consent', (SELECT count(*) FROM c WHERE c.has_contact AND NOT c.has_consent),
    'excluded_no_contact', (SELECT count(*) FROM c WHERE NOT c.has_contact),
    'recipients', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'guest_id', c.guest_id, 'full_name', c.full_name, 'email', c.email, 'phone', c.phone,
        'segment', c.segment, 'consent_source', c.consent_source) ORDER BY c.full_name)
      FROM c WHERE c.has_contact AND c.has_consent), '[]'::jsonb)
  ) INTO v_out;
  RETURN v_out;
END;
$$;

-- Painel CRM/LGPD de um hóspede (para o detalhe do hóspede).
CREATE OR REPLACE FUNCTION crm_guest_profile(p_property_id text, p_guest_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := crm__require(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id) THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'guest', (SELECT jsonb_build_object('id', g.id, 'full_name', g.full_name, 'anonymized_at', g.anonymized_at,
                                        'privacy_retained_until', g.privacy_retained_until)
                FROM hotel_guests g WHERE g.id = p_guest_id),
    'rfv', (SELECT jsonb_build_object('segment', r.segment, 'r', r.r_score, 'f', r.f_score, 'v', r.v_score,
                                      'stays', r.stays, 'monetary', r.monetary, 'last_stay', r.last_stay,
                                      'recency_days', r.recency_days, 'tags', to_jsonb(r.tags),
                                      'segment_label', (SELECT d.label FROM crm__segment_defs() d WHERE d.key = r.segment))
              FROM crm__guest_rfv(p_property_id) r WHERE r.guest_id = p_guest_id),
    'loyalty', (SELECT jsonb_build_object('member_id', m.id, 'member_number', m.member_number, 'status', m.status,
                                          'tier_code', t.code, 'tier_name', t.name, 'points_balance', m.points_balance,
                                          'lifetime_points', m.lifetime_points)
                  FROM loyalty_members m LEFT JOIN loyalty_tiers t ON t.id = m.tier_id
                 WHERE m.guest_id = p_guest_id AND m.property_id = p_property_id),
    'consents', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'granted', c.granted,
                                          'legal_basis', c.legal_basis, 'source', c.source, 'created_at', c.created_at)
                                          ORDER BY c.purpose)
                  FROM (SELECT DISTINCT ON (c0.purpose) c0.* FROM guest_consents c0
                         WHERE c0.guest_id = p_guest_id ORDER BY c0.purpose, c0.created_at DESC, c0.id DESC) c), '[]'::jsonb),
    'privacy_requests', CASE WHEN v_role IN ('owner', 'manager') THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', p.id, 'protocol', p.protocol, 'request_type', p.request_type,
                                            'status', p.status, 'due_at', p.due_at) ORDER BY p.received_at DESC)
          FROM privacy_requests p WHERE p.guest_id = p_guest_id), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 7. LGPD do hóspede
-- ═══════════════════════════════════════════════════════════════════

-- Padrões de retenção (aplicados quando o hotel não configurou).
CREATE OR REPLACE FUNCTION privacy__retention_defaults()
RETURNS TABLE (data_category text, retention_months integer, action_after text, legal_basis text, description text, ord integer)
LANGUAGE sql IMMUTABLE
AS $$
  VALUES
    ('guest_profile',         60, 'anonymize', 'LGPD Art. 15 e 16 — término do tratamento',
     'Cadastro do hóspede sem estadia há mais tempo que o prazo.', 1),
    ('fiscal_documents',      60, 'review',    'CTN Art. 173 e 174 — prazo decadencial e prescricional',
     'Fólios, notas fiscais e pagamentos. Nome e documento ficam bloqueados até o fim do prazo.', 2),
    ('fnrh',                  60, 'review',    'Lei 11.771/2008 — Ficha Nacional de Registro de Hóspedes',
     'Registros enviados ao governo. Mantidos pelo prazo regulatório.', 3),
    ('marketing',             24, 'delete',    'LGPD Art. 8, §5 — consentimento revogável',
     'Preferências e histórico de campanhas sem interação no período.', 4),
    ('communications',        24, 'anonymize', 'LGPD Art. 6, III — necessidade',
     'Mensagens, e-mails e WhatsApp trocados com o hóspede.', 5),
    ('loyalty',               24, 'anonymize', 'Termos do programa — execução de contrato (Art. 7, V)',
     'Membros sem atividade no período: pontos expiram e o cadastro é encerrado.', 6),
    ('pre_checkin_documents', 12, 'delete',    'LGPD Art. 6, III — necessidade',
     'Fotos de documento enviadas no pré-check-in.', 7),
    ('access_logs',            6, 'delete',    'Marco Civil da Internet (Lei 12.965/2014), Art. 15',
     'Registros de acesso ao motor de reservas e ao portal.', 8)
$$;

CREATE OR REPLACE FUNCTION privacy__retention_months(p_property_id text, p_category text)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT p.retention_months FROM privacy_retention_policies p
      WHERE p.property_id = p_property_id AND p.data_category = p_category),
    (SELECT d.retention_months FROM privacy__retention_defaults() d WHERE d.data_category = p_category))
$$;

CREATE OR REPLACE FUNCTION privacy__event(
  p_request_id text,
  p_action     text,
  p_notes      text DEFAULT NULL,
  p_payload    jsonb DEFAULT '{}'::jsonb,
  p_actor_label text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_prop  text;
  v_actor text := crm__actor();
BEGIN
  SELECT property_id INTO v_prop FROM privacy_requests WHERE id = p_request_id;
  IF v_prop IS NULL THEN RETURN; END IF;
  INSERT INTO privacy_request_events (request_id, property_id, action, actor_id, actor_label, notes, payload)
  VALUES (p_request_id, v_prop, p_action, v_actor,
          coalesce(p_actor_label, (SELECT p.name FROM profiles p WHERE p.id = v_actor),
                   CASE WHEN crm__is_service() THEN 'Sistema' ELSE 'Titular' END),
          p_notes, coalesce(p_payload, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION privacy__next_protocol(p_property_id text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year text := to_char(CURRENT_DATE, 'YYYY');
  v_n    integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('privacy_protocol:' || p_property_id));
  SELECT coalesce(max(nullif(split_part(r.protocol, '-', 4), '')::integer), 0) + 1 INTO v_n
    FROM privacy_requests r
   WHERE r.property_id = p_property_id AND r.protocol LIKE 'LGPD-' || v_year || '-%';
  -- Formato: LGPD-<ano>-<sufixo do hotel>-<sequencial>
  RETURN 'LGPD-' || v_year || '-' || upper(substr(md5(p_property_id), 1, 4)) || '-' || lpad(v_n::text, 4, '0');
END;
$$;

-- Conversas da inbox (migration 107) do hóspede: por vínculo, por reserva ou
-- pela chave de contato exata (e-mail minúsculo / telefone normalizado).
-- Sem a 107 aplicada, devolve vazio.
CREATE OR REPLACE FUNCTION privacy__guest_inbox_ids(
  p_property_id text,
  p_guest_id    text,
  p_res_ids     text[],
  p_email       text,
  p_phone       text
)
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ids   text[] := '{}';
  v_phone text;
BEGIN
  IF to_regclass('public.inbox_conversations') IS NULL THEN
    RETURN v_ids;
  END IF;
  IF length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 8 THEN
    v_phone := inbox_normalize_phone(p_phone);
  END IF;
  SELECT coalesce(array_agg(c.id), '{}') INTO v_ids
    FROM inbox_conversations c
   WHERE c.property_id = p_property_id
     AND (c.guest_id = p_guest_id
          OR c.reservation_id = ANY (coalesce(p_res_ids, '{}'))
          OR (nullif(btrim(coalesce(p_email, '')), '') IS NOT NULL AND c.channel = 'email'
              AND c.contact_key = lower(btrim(p_email)))
          OR (v_phone IS NOT NULL AND c.channel IN ('whatsapp', 'sms') AND c.contact_key = v_phone));
  RETURN v_ids;
END;
$$;

-- Núcleo da anonimização. Mantém (bloqueado) só o necessário por obrigação
-- legal: fólios, notas, pagamentos e FNRH ficam intactos; nome e documento
-- no cadastro ficam até o fim da retenção fiscal.
CREATE OR REPLACE FUNCTION privacy__anonymize_guest(
  p_property_id text,
  p_guest_id    text,
  p_request_id  text DEFAULT NULL,
  p_reason      text DEFAULT 'Solicitação do titular — Art. 18 LGPD'
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_g          hotel_guests%ROWTYPE;
  v_actor      text := crm__actor();
  v_months     integer := privacy__retention_months(p_property_id, 'fiscal_documents');
  v_last       date;
  v_until      date;
  v_label      text;
  v_keep_id    boolean;
  v_res_ids    text[];
  v_n_res      integer := 0;
  v_n_comm     integer := 0;
  v_n_pre      integer := 0;
  v_n_photos   integer := 0;
  v_n_misc     integer := 0;
  v_member     loyalty_members%ROWTYPE;
  v_purpose    text;
  v_conv_ids   text[] := '{}';
  v_n_conv     integer := 0;
  v_n_msg      integer := 0;
  v_scrub      jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO v_g FROM hotel_guests WHERE id = p_guest_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM reservations r
              WHERE r.primary_guest_id = p_guest_id
                AND (r.status = 'checked_in'
                     OR (r.status IN ('confirmed', 'tentative') AND r.check_out_date >= CURRENT_DATE))) THEN
    RAISE EXCEPTION 'active_reservations' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(r.id), '{}') INTO v_res_ids FROM reservations r WHERE r.primary_guest_id = p_guest_id;
  SELECT max(r.check_out_date) INTO v_last FROM reservations r
   WHERE r.primary_guest_id = p_guest_id AND r.status = 'checked_out';
  IF v_last IS NOT NULL AND (v_last + make_interval(months => v_months))::date > CURRENT_DATE THEN
    v_until := (v_last + make_interval(months => v_months))::date;
  END IF;
  v_keep_id := v_until IS NOT NULL;
  v_label := 'Titular anonimizado · ' || upper(substr(md5(p_guest_id), 1, 6));

  UPDATE hotel_guests SET
    full_name       = CASE WHEN v_keep_id THEN full_name ELSE v_label END,
    document_type   = CASE WHEN v_keep_id THEN document_type ELSE NULL END,
    document_number = CASE WHEN v_keep_id THEN document_number ELSE NULL END,
    date_of_birth = NULL, gender = NULL, email = NULL, phone = NULL,
    address_line1 = NULL, address_line2 = NULL, city = NULL, state = NULL, zip_code = NULL,
    notes = NULL, habitue_notes = NULL, tags = '{}', photo_url = NULL, profession = NULL,
    is_habitue = false, is_incognito = false, marketing_opt_in = false, loyalty_tier = NULL,
    anonymized_at = coalesce(anonymized_at, now()),
    privacy_retained_until = v_until
  WHERE id = p_guest_id;

  -- Reservas: valores ficam (fiscal); texto livre e payload de OTA saem.
  UPDATE reservations SET special_requests = NULL, internal_notes = NULL, source_metadata = '{}'::jsonb
   WHERE id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_res = ROW_COUNT;

  UPDATE reservation_communications
     SET recipient = '[removido · LGPD]', subject = '[removido · LGPD]', content = '[conteúdo removido por solicitação do titular]',
         metadata = '{}'::jsonb
   WHERE guest_id = p_guest_id OR reservation_id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_comm = ROW_COUNT;

  SELECT count(*) INTO v_n_photos FROM reservation_pre_checkin_data d
   WHERE d.reservation_id = ANY (v_res_ids) AND d.document_photo_path IS NOT NULL;
  UPDATE reservation_pre_checkin_data SET
    full_name = CASE WHEN v_keep_id THEN full_name ELSE v_label END,
    document_number = CASE WHEN v_keep_id THEN document_number ELSE NULL END,
    date_of_birth = NULL, gender = NULL, profession = NULL, email = NULL, phone = NULL, address = NULL,
    city = NULL, state = NULL, zip_code = NULL, companions = '[]'::jsonb, document_photo_path = NULL,
    travel_origin_city = NULL, travel_destination_city = NULL, marketing_opt_in = false
   WHERE reservation_id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_pre = ROW_COUNT;

  UPDATE reservation_post_stay_surveys SET feedback = NULL WHERE guest_id = p_guest_id AND feedback IS NOT NULL;
  UPDATE marketing_campaign_recipients SET email_snapshot = NULL, phone_snapshot = NULL WHERE guest_id = p_guest_id;
  UPDATE reservation_waitlist SET contact_name = v_label, contact_phone = NULL, contact_email = NULL, notes = NULL
   WHERE guest_id = p_guest_id;
  UPDATE lost_and_found SET claimed_by_document = NULL, claimed_notes = NULL WHERE guest_id = p_guest_id;
  UPDATE spa_appointments SET guest_phone = NULL, guest_email = NULL, notes = NULL,
         guest_name = CASE WHEN v_keep_id THEN guest_name ELSE v_label END
   WHERE reservation_id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_misc = ROW_COUNT;
  UPDATE mob_ride_requests SET guest_phone = NULL, guest_email = NULL, special_requests = NULL,
         guest_name = CASE WHEN v_keep_id THEN guest_name ELSE v_label END
   WHERE reservation_id = ANY (v_res_ids);
  UPDATE fb_orders SET guest_name = CASE WHEN v_keep_id THEN guest_name ELSE v_label END, notes = NULL
   WHERE reservation_id = ANY (v_res_ids) AND guest_name IS NOT NULL;

  -- Inbox (migration 107): conversas e mensagens de WhatsApp/e-mail/SMS.
  -- v_g ainda guarda e-mail/telefone originais (lidos antes do UPDATE).
  v_conv_ids := privacy__guest_inbox_ids(p_property_id, p_guest_id, v_res_ids, v_g.email, v_g.phone);
  IF cardinality(v_conv_ids) > 0 THEN
    UPDATE inbox_messages
       SET body = '[mensagem removida por solicitação do titular]', subject = NULL, metadata = '{}'::jsonb
     WHERE conversation_id = ANY (v_conv_ids);
    GET DIAGNOSTICS v_n_msg = ROW_COUNT;
    UPDATE inbox_conversations
       SET contact_key = 'anon_' || id, contact_name = v_label, contact_phone = NULL, contact_email = NULL,
           subject = NULL, last_message_preview = '[removido · LGPD]'
     WHERE id = ANY (v_conv_ids);
    GET DIAGNOSTICS v_n_conv = ROW_COUNT;
  END IF;

  -- API pública (migration 111): cópias em payloads de webhook e respostas
  -- de idempotência.
  IF to_regprocedure('public.public_api_scrub_guest(text,text)') IS NOT NULL THEN
    v_scrub := coalesce(public_api_scrub_guest(p_property_id, p_guest_id), '{}'::jsonb);
  END IF;

  -- Fidelidade: zera saldo e encerra.
  SELECT * INTO v_member FROM loyalty_members WHERE guest_id = p_guest_id AND property_id = p_property_id;
  IF FOUND AND v_member.status <> 'closed' THEN
    IF v_member.points_balance > 0 THEN
      PERFORM loyalty__post(v_member.id, 'adjust', -v_member.points_balance,
                            'Encerramento por solicitação LGPD', NULL, NULL, v_actor);
    END IF;
    UPDATE loyalty_members SET status = 'closed', closed_at = now(), notes = NULL WHERE id = v_member.id;
  END IF;

  -- Consentimentos: revoga finalidades de marketing; evidências perdem IP/UA.
  FOREACH v_purpose IN ARRAY ARRAY['marketing_email', 'marketing_whatsapp', 'marketing_sms', 'profiling', 'loyalty_program'] LOOP
    INSERT INTO guest_consents (property_id, guest_id, purpose, granted, legal_basis, source, recorded_by, notes)
    VALUES (p_property_id, p_guest_id, v_purpose, false, 'consent', 'anonymization', v_actor, p_reason);
  END LOOP;
  UPDATE guest_consents SET evidence = evidence - 'ip' - 'user_agent' - 'email' - 'phone'
   WHERE guest_id = p_guest_id;

  PERFORM crm__log(p_property_id, 'guest.anonymized', 'hotel_guest', p_guest_id,
                   jsonb_build_object('request_id', p_request_id, 'retained_until', v_until, 'reason', p_reason));

  RETURN jsonb_build_object(
    'ok', true,
    'guest_id', p_guest_id,
    'label', CASE WHEN v_keep_id THEN NULL ELSE v_label END,
    'retained_until', v_until,
    'retained', jsonb_build_array(
      jsonb_build_object('category', 'fiscal_documents', 'items', 'Fólios, notas fiscais e pagamentos', 'until', v_until),
      jsonb_build_object('category', 'fnrh', 'items', 'Envios da FNRH ao governo', 'until', NULL)
    ) || CASE WHEN v_keep_id THEN jsonb_build_array(jsonb_build_object(
           'category', 'guest_profile', 'items', 'Nome e documento no cadastro (bloqueados)', 'until', v_until))
         ELSE '[]'::jsonb END,
    'redacted', jsonb_build_object('reservations', v_n_res, 'communications', v_n_comm,
                                   'pre_checkins', v_n_pre, 'document_photos', v_n_photos,
                                   'spa_appointments', v_n_misc,
                                   'inbox_conversations', v_n_conv, 'inbox_messages', v_n_msg,
                                   'webhook_deliveries', coalesce((v_scrub ->> 'webhook_deliveries')::integer, 0),
                                   'idempotency_responses', coalesce((v_scrub ->> 'idempotency_responses')::integer, 0),
                                   'loyalty_closed', v_member.id IS NOT NULL)
  );
END;
$$;

-- ── Leitura ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION privacy_requests_list(p_property_id text, p_status text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  RETURN jsonb_build_object(
    'kpis', (SELECT jsonb_build_object(
      'open',                 count(*) FILTER (WHERE r.status IN ('open', 'in_progress')),
      'pending_verification', count(*) FILTER (WHERE r.status = 'pending_verification'),
      'due_soon',             count(*) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress')
                                                 AND r.due_at >= now() AND r.due_at < now() + interval '3 days'),
      'overdue',              count(*) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress') AND r.due_at < now()),
      'completed_30d',        count(*) FILTER (WHERE r.status = 'completed' AND r.completed_at >= now() - interval '30 days'),
      'avg_resolution_days',  coalesce(round(avg(extract(epoch FROM r.completed_at - r.received_at) / 86400)
                                FILTER (WHERE r.status = 'completed'), 1), 0),
      'next_due_at',          min(r.due_at) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress')))
      FROM privacy_requests r WHERE r.property_id = p_property_id),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'protocol', r.protocol, 'request_type', r.request_type, 'status', r.status,
      'channel', r.channel, 'requester_name', r.requester_name, 'requester_email', r.requester_email,
      'guest_id', r.guest_id, 'guest_name', g.full_name, 'received_at', r.received_at, 'due_at', r.due_at,
      'verified_at', r.verified_at, 'completed_at', r.completed_at,
      'days_left', ceil(extract(epoch FROM r.due_at - now()) / 86400)::integer,
      'overdue', r.status IN ('pending_verification', 'open', 'in_progress') AND r.due_at < now()
    ) ORDER BY (r.status IN ('pending_verification', 'open', 'in_progress')) DESC, r.due_at, r.received_at DESC)
      FROM privacy_requests r LEFT JOIN hotel_guests g ON g.id = r.guest_id
     WHERE r.property_id = p_property_id
       AND (p_status IS NULL OR p_status IN ('', 'all')
            OR (p_status = 'active' AND r.status IN ('pending_verification', 'open', 'in_progress'))
            OR (p_status = 'closed' AND r.status IN ('completed', 'rejected', 'cancelled'))
            OR r.status = p_status)), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION privacy_request_detail(p_property_id text, p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_r      privacy_requests%ROWTYPE;
  v_months integer := privacy__retention_months(p_property_id, 'fiscal_documents');
  v_last   date;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO v_r FROM privacy_requests WHERE id = p_request_id AND property_id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = '22023';
  END IF;
  IF v_r.guest_id IS NOT NULL THEN
    SELECT max(r.check_out_date) INTO v_last FROM reservations r
     WHERE r.primary_guest_id = v_r.guest_id AND r.status = 'checked_out';
  END IF;

  RETURN jsonb_build_object(
    'request', jsonb_build_object(
      'id', v_r.id, 'protocol', v_r.protocol, 'request_type', v_r.request_type, 'status', v_r.status,
      'channel', v_r.channel, 'requester_name', v_r.requester_name, 'requester_email', v_r.requester_email,
      'requester_phone', v_r.requester_phone, 'requester_document', v_r.requester_document,
      'details', v_r.details, 'received_at', v_r.received_at, 'due_at', v_r.due_at,
      'days_left', ceil(extract(epoch FROM v_r.due_at - now()) / 86400)::integer,
      'verification_sent_at', v_r.verification_sent_at, 'verified_at', v_r.verified_at,
      'completed_at', v_r.completed_at, 'resolution_notes', v_r.resolution_notes, 'result', v_r.result,
      'guest_id', v_r.guest_id),
    'guest', (SELECT jsonb_build_object(
      'id', g.id, 'full_name', g.full_name, 'email', g.email, 'phone', g.phone,
      'document_type', g.document_type, 'document_number', g.document_number, 'date_of_birth', g.date_of_birth,
      'nationality', g.nationality, 'city', g.city, 'state', g.state, 'country', g.country,
      'address_line1', g.address_line1, 'address_line2', g.address_line2, 'zip_code', g.zip_code,
      'profession', g.profession, 'gender', g.gender, 'document_country', g.document_country,
      'anonymized_at', g.anonymized_at, 'privacy_retained_until', g.privacy_retained_until,
      'stays', (SELECT count(*) FROM reservations r WHERE r.primary_guest_id = g.id AND r.status = 'checked_out'),
      'is_member', EXISTS (SELECT 1 FROM loyalty_members m WHERE m.guest_id = g.id AND m.status = 'active'))
      FROM hotel_guests g WHERE g.id = v_r.guest_id),
    'matches', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', g.id, 'full_name', g.full_name, 'email', g.email, 'phone', g.phone,
      'document_number', g.document_number,
      'match', CASE WHEN v_r.requester_email IS NOT NULL AND lower(g.email) = lower(v_r.requester_email) THEN 'email'
                    WHEN v_r.requester_document IS NOT NULL
                         AND regexp_replace(coalesce(g.document_number, ''), '\D', '', 'g')
                           = regexp_replace(v_r.requester_document, '\D', '', 'g') THEN 'document'
                    ELSE 'phone' END) ORDER BY g.full_name)
      FROM hotel_guests g
     WHERE g.property_id = p_property_id AND g.anonymized_at IS NULL AND g.id IS DISTINCT FROM v_r.guest_id
       AND ((v_r.requester_email IS NOT NULL AND lower(g.email) = lower(v_r.requester_email))
         OR (length(regexp_replace(coalesce(v_r.requester_document, ''), '\D', '', 'g')) >= 5
             AND regexp_replace(coalesce(g.document_number, ''), '\D', '', 'g')
               = regexp_replace(v_r.requester_document, '\D', '', 'g'))
         OR (length(regexp_replace(coalesce(v_r.requester_phone, ''), '\D', '', 'g')) >= 8
             AND right(regexp_replace(coalesce(g.phone, ''), '\D', '', 'g'), 8)
               = right(regexp_replace(v_r.requester_phone, '\D', '', 'g'), 8)))), '[]'::jsonb),
    'consents', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'granted', c.granted,
                                          'legal_basis', c.legal_basis, 'source', c.source, 'created_at', c.created_at)
                                          ORDER BY c.purpose)
      FROM (SELECT DISTINCT ON (c0.purpose) c0.* FROM guest_consents c0
             WHERE c0.guest_id = v_r.guest_id ORDER BY c0.purpose, c0.created_at DESC, c0.id DESC) c), '[]'::jsonb),
    'retention', jsonb_build_object(
      'fiscal_months', v_months,
      'last_stay', v_last,
      'retain_until', CASE WHEN v_last IS NOT NULL AND (v_last + make_interval(months => v_months))::date > CURRENT_DATE
                           THEN (v_last + make_interval(months => v_months))::date END,
      'active_reservations', (SELECT count(*) FROM reservations r
                                WHERE r.primary_guest_id = v_r.guest_id
                                  AND (r.status = 'checked_in'
                                       OR (r.status IN ('confirmed', 'tentative') AND r.check_out_date >= CURRENT_DATE)))),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'action', e.action, 'actor_label', e.actor_label, 'notes', e.notes, 'payload', e.payload,
      'created_at', e.created_at) ORDER BY e.created_at DESC, e.id DESC)
      FROM privacy_request_events e WHERE e.request_id = v_r.id), '[]'::jsonb)
  );
END;
$$;

-- ── Escrita (gerente) ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION privacy_request_create(
  p_property_id  text,
  p_request_type text,
  p_name         text,
  p_email        text DEFAULT NULL,
  p_phone        text DEFAULT NULL,
  p_document     text DEFAULT NULL,
  p_details      text DEFAULT NULL,
  p_channel      text DEFAULT 'front_desk',
  p_guest_id     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id    text := 'pr_' || replace(gen_random_uuid()::text, '-', '');
  v_proto text;
  v_actor text := crm__actor();
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  IF length(trim(coalesce(p_name, ''))) < 3 THEN
    RAISE EXCEPTION 'name_required' USING ERRCODE = '22023';
  END IF;
  IF p_guest_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id) THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  v_proto := privacy__next_protocol(p_property_id);
  INSERT INTO privacy_requests (id, property_id, protocol, guest_id, request_type, status, channel,
                                requester_name, requester_email, requester_phone, requester_document, details,
                                verified_at, verified_by, created_by)
  VALUES (v_id, p_property_id, v_proto, p_guest_id, p_request_type, 'open', coalesce(p_channel, 'front_desk'),
          trim(p_name), nullif(lower(trim(coalesce(p_email, ''))), ''), nullif(trim(coalesce(p_phone, '')), ''),
          nullif(trim(coalesce(p_document, '')), ''), nullif(trim(coalesce(p_details, '')), ''),
          now(), v_actor, v_actor);

  PERFORM privacy__event(v_id, 'created', 'Registrada pela equipe.', jsonb_build_object('channel', p_channel));
  PERFORM privacy__event(v_id, 'verified', 'Identidade conferida no registro.');
  PERFORM crm__log(p_property_id, 'privacy.request_created', 'privacy_request', v_id,
                   jsonb_build_object('type', p_request_type, 'channel', p_channel));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'protocol', v_proto);
END;
$$;

CREATE OR REPLACE FUNCTION privacy_request_link_guest(p_property_id text, p_request_id text, p_guest_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name text;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT g.full_name INTO v_name FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;
  UPDATE privacy_requests SET guest_id = p_guest_id WHERE id = p_request_id AND property_id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = '22023';
  END IF;
  PERFORM privacy__event(p_request_id, 'linked', 'Vinculada ao cadastro ' || v_name || '.',
                         jsonb_build_object('guest_id', p_guest_id));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION privacy_request_verify_manual(p_property_id text, p_request_id text, p_notes text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  UPDATE privacy_requests
     SET status = 'open', verified_at = now(), verified_by = crm__actor(), verification_token_hash = NULL
   WHERE id = p_request_id AND property_id = p_property_id AND status = 'pending_verification';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'request_not_pending' USING ERRCODE = '22023';
  END IF;
  PERFORM privacy__event(p_request_id, 'verified',
                         coalesce(nullif(trim(coalesce(p_notes, '')), ''), 'Identidade conferida pela equipe.'));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION privacy_request_set_status(
  p_property_id text,
  p_request_id  text,
  p_status      text,
  p_notes       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_r privacy_requests%ROWTYPE;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO v_r FROM privacy_requests WHERE id = p_request_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = '22023';
  END IF;
  IF p_status NOT IN ('open', 'in_progress', 'completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  IF v_r.status IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'request_closed' USING ERRCODE = '22023';
  END IF;
  IF p_status IN ('open', 'in_progress', 'completed') AND v_r.status = 'pending_verification' THEN
    RAISE EXCEPTION 'request_not_verified' USING ERRCODE = '22023';
  END IF;
  IF p_status IN ('completed', 'rejected') AND length(trim(coalesce(p_notes, ''))) < 5 THEN
    RAISE EXCEPTION 'notes_required' USING ERRCODE = '22023';
  END IF;

  UPDATE privacy_requests SET
    status = p_status,
    assigned_to = CASE WHEN p_status = 'in_progress' THEN coalesce(assigned_to, crm__actor()) ELSE assigned_to END,
    completed_at = CASE WHEN p_status IN ('completed', 'rejected', 'cancelled') THEN now() ELSE NULL END,
    resolution_notes = CASE WHEN p_status IN ('completed', 'rejected', 'cancelled')
                            THEN nullif(trim(coalesce(p_notes, '')), '') ELSE resolution_notes END
  WHERE id = v_r.id;

  PERFORM privacy__event(v_r.id, 'status_changed', nullif(trim(coalesce(p_notes, '')), ''),
                         jsonb_build_object('from', v_r.status, 'to', p_status));
  PERFORM crm__log(p_property_id, 'privacy.request_' || p_status, 'privacy_request', v_r.id,
                   jsonb_build_object('type', v_r.request_type));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION privacy_request_add_event(
  p_property_id text,
  p_request_id  text,
  p_action      text,
  p_notes       text DEFAULT NULL,
  p_payload     jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  IF p_action NOT IN ('note', 'notified') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM privacy_requests r WHERE r.id = p_request_id AND r.property_id = p_property_id) THEN
    RAISE EXCEPTION 'request_not_found' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_notes, ''))) < 2 THEN
    RAISE EXCEPTION 'notes_required' USING ERRCODE = '22023';
  END IF;
  PERFORM privacy__event(p_request_id, p_action, trim(p_notes), p_payload);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Exportação completa (Art. 18, II e V). Não persiste o JSON: gera sob
-- demanda e registra o evento.
CREATE OR REPLACE FUNCTION privacy_guest_export(p_property_id text, p_guest_id text, p_request_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res_ids    text[];
  v_folio_ids  text[];
  v_member_ids text[];
  v_conv_ids   text[];
  v_g          hotel_guests%ROWTYPE;
  v_out        jsonb;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO v_g FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(r.id), '{}') INTO v_res_ids FROM reservations r WHERE r.primary_guest_id = p_guest_id;
  SELECT coalesce(array_agg(f.id), '{}') INTO v_folio_ids FROM folios f
   WHERE f.primary_guest_id = p_guest_id OR f.reservation_id = ANY (v_res_ids);
  SELECT coalesce(array_agg(m.id), '{}') INTO v_member_ids FROM loyalty_members m WHERE m.guest_id = p_guest_id;

  v_out := jsonb_build_object(
    'exported_at', now(),
    'format', 'mobius.guest-export.v1',
    'lgpd_basis', 'Art. 18, II (acesso) e V (portabilidade) — Lei 13.709/2018',
    'controller', (SELECT jsonb_build_object('property_id', p.id, 'name', p.name,
                     'legal_name', h.legal_name, 'cnpj', h.cnpj)
                     FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = p_property_id),
    'subject', (SELECT to_jsonb(g) FROM hotel_guests g WHERE g.id = p_guest_id),
    'consents', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at) FROM guest_consents c WHERE c.guest_id = p_guest_id), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(to_jsonb(r) || jsonb_build_object(
        'items', coalesce((SELECT jsonb_agg(to_jsonb(i)) FROM reservation_items i WHERE i.reservation_id = r.id), '[]'::jsonb))
        ORDER BY r.check_in_date) FROM reservations r WHERE r.id = ANY (v_res_ids)), '[]'::jsonb),
    'stays', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM guest_stays s WHERE s.hotel_guest_id = p_guest_id), '[]'::jsonb),
    'folios', coalesce((SELECT jsonb_agg(to_jsonb(f) || jsonb_build_object(
        'items', coalesce((SELECT jsonb_agg(to_jsonb(fi) ORDER BY fi.posted_at) FROM folio_items fi WHERE fi.folio_id = f.id), '[]'::jsonb)))
        FROM folios f WHERE f.id = ANY (v_folio_ids)), '[]'::jsonb),
    'fiscal_invoices', coalesce((SELECT jsonb_agg(to_jsonb(n)) FROM fiscal_invoices n
        WHERE n.reservation_id = ANY (v_res_ids) OR n.folio_id = ANY (v_folio_ids)), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(to_jsonb(pm) - 'pix_qr_code' - 'pix_copy_paste' - 'checkout_url') FROM payments pm
        WHERE pm.reservation_id = ANY (v_res_ids) OR pm.folio_id = ANY (v_folio_ids)), '[]'::jsonb),
    'pre_checkins', coalesce((SELECT jsonb_agg(to_jsonb(d) - 'token') FROM reservation_pre_checkin_data d
        WHERE d.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'communications', coalesce((SELECT jsonb_agg(to_jsonb(cm) ORDER BY cm.created_at) FROM reservation_communications cm
        WHERE cm.guest_id = p_guest_id OR cm.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'surveys', coalesce((SELECT jsonb_agg(to_jsonb(sv) - 'token') FROM reservation_post_stay_surveys sv
        WHERE sv.guest_id = p_guest_id), '[]'::jsonb),
    'marketing', coalesce((SELECT jsonb_agg(to_jsonb(mr) || jsonb_build_object('campaign_name', mc.name))
        FROM marketing_campaign_recipients mr LEFT JOIN marketing_campaigns mc ON mc.id = mr.campaign_id
        WHERE mr.guest_id = p_guest_id), '[]'::jsonb),
    'government_submissions', coalesce((SELECT jsonb_agg(to_jsonb(gs) - 'response') FROM government_submissions gs
        WHERE gs.guest_id = p_guest_id), '[]'::jsonb),
    'spa_appointments', coalesce((SELECT jsonb_agg(to_jsonb(sa)) FROM spa_appointments sa
        WHERE sa.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'transfers', coalesce((SELECT jsonb_agg(to_jsonb(mr2)) FROM mob_ride_requests mr2
        WHERE mr2.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'waitlist', coalesce((SELECT jsonb_agg(to_jsonb(w)) FROM reservation_waitlist w WHERE w.guest_id = p_guest_id), '[]'::jsonb),
    'lost_and_found', coalesce((SELECT jsonb_agg(to_jsonb(lf)) FROM lost_and_found lf WHERE lf.guest_id = p_guest_id), '[]'::jsonb),
    'laundry', coalesce((SELECT jsonb_agg(to_jsonb(lo)) FROM laundry_orders lo WHERE lo.guest_id = p_guest_id), '[]'::jsonb),
    'loyalty', jsonb_build_object(
      'memberships', coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM loyalty_members m WHERE m.id = ANY (v_member_ids)), '[]'::jsonb),
      'ledger', coalesce((SELECT jsonb_agg(to_jsonb(l) - 'points_remaining' ORDER BY l.created_at) FROM loyalty_ledger l
                          WHERE l.member_id = ANY (v_member_ids)), '[]'::jsonb),
      'redemptions', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM loyalty_redemptions d WHERE d.member_id = ANY (v_member_ids)), '[]'::jsonb)),
    'privacy_requests', coalesce((SELECT jsonb_agg(jsonb_build_object('protocol', r.protocol, 'request_type', r.request_type,
        'status', r.status, 'received_at', r.received_at, 'completed_at', r.completed_at))
        FROM privacy_requests r WHERE r.guest_id = p_guest_id), '[]'::jsonb)
  );

  -- Inbox (migration 107): conversas com as mensagens.
  v_conv_ids := privacy__guest_inbox_ids(p_property_id, p_guest_id, v_res_ids, v_g.email, v_g.phone);
  IF cardinality(v_conv_ids) > 0 THEN
    v_out := v_out || jsonb_build_object('inbox', (
      SELECT coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('messages', coalesce((
               SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at) FROM inbox_messages m WHERE m.conversation_id = c.id
             ), '[]'::jsonb)) ORDER BY c.created_at), '[]'::jsonb)
        FROM inbox_conversations c WHERE c.id = ANY (v_conv_ids)));
  ELSE
    v_out := v_out || jsonb_build_object('inbox', '[]'::jsonb);
  END IF;

  IF p_request_id IS NOT NULL THEN
    PERFORM privacy__event(p_request_id, 'exported', 'Exportação JSON gerada.',
                           jsonb_build_object('bytes', length(v_out::text), 'reservations', cardinality(v_res_ids)));
    UPDATE privacy_requests SET status = 'in_progress', assigned_to = coalesce(assigned_to, crm__actor())
     WHERE id = p_request_id AND property_id = p_property_id AND status = 'open';
  END IF;
  PERFORM crm__log(p_property_id, 'guest.data_exported', 'hotel_guest', p_guest_id,
                   jsonb_build_object('request_id', p_request_id));
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION privacy_guest_correct(
  p_property_id text,
  p_guest_id    text,
  p_changes     jsonb,
  p_request_id  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c        jsonb := coalesce(p_changes, '{}'::jsonb);
  v_fields text[];
  v_allow  text[] := ARRAY['full_name', 'email', 'phone', 'document_type', 'document_number', 'document_country',
                           'date_of_birth', 'nationality', 'gender', 'address_line1', 'address_line2', 'city',
                           'state', 'country', 'zip_code', 'profession'];
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_fields
    FROM jsonb_object_keys(c) k WHERE k = ANY (v_allow);
  IF cardinality(v_fields) = 0 THEN
    RAISE EXCEPTION 'no_changes' USING ERRCODE = '22023';
  END IF;

  UPDATE hotel_guests g SET
    full_name        = CASE WHEN c ? 'full_name' THEN coalesce(nullif(trim(c ->> 'full_name'), ''), g.full_name) ELSE g.full_name END,
    email            = CASE WHEN c ? 'email' THEN nullif(lower(trim(c ->> 'email')), '') ELSE g.email END,
    phone            = CASE WHEN c ? 'phone' THEN nullif(trim(c ->> 'phone'), '') ELSE g.phone END,
    document_type    = CASE WHEN c ? 'document_type' THEN nullif(c ->> 'document_type', '') ELSE g.document_type END,
    document_number  = CASE WHEN c ? 'document_number' THEN nullif(trim(c ->> 'document_number'), '') ELSE g.document_number END,
    document_country = CASE WHEN c ? 'document_country' THEN coalesce(nullif(upper(trim(c ->> 'document_country')), ''), g.document_country) ELSE g.document_country END,
    date_of_birth    = CASE WHEN c ? 'date_of_birth' THEN nullif(c ->> 'date_of_birth', '')::date ELSE g.date_of_birth END,
    nationality      = CASE WHEN c ? 'nationality' THEN nullif(upper(trim(c ->> 'nationality')), '') ELSE g.nationality END,
    gender           = CASE WHEN c ? 'gender' THEN nullif(c ->> 'gender', '') ELSE g.gender END,
    address_line1    = CASE WHEN c ? 'address_line1' THEN nullif(trim(c ->> 'address_line1'), '') ELSE g.address_line1 END,
    address_line2    = CASE WHEN c ? 'address_line2' THEN nullif(trim(c ->> 'address_line2'), '') ELSE g.address_line2 END,
    city             = CASE WHEN c ? 'city' THEN nullif(trim(c ->> 'city'), '') ELSE g.city END,
    state            = CASE WHEN c ? 'state' THEN nullif(trim(c ->> 'state'), '') ELSE g.state END,
    country          = CASE WHEN c ? 'country' THEN coalesce(nullif(upper(trim(c ->> 'country')), ''), g.country) ELSE g.country END,
    zip_code         = CASE WHEN c ? 'zip_code' THEN nullif(trim(c ->> 'zip_code'), '') ELSE g.zip_code END,
    profession       = CASE WHEN c ? 'profession' THEN nullif(trim(c ->> 'profession'), '') ELSE g.profession END
  WHERE g.id = p_guest_id AND g.property_id = p_property_id AND g.anonymized_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  -- Trilha sem valores (só os campos), para não duplicar dado pessoal.
  IF p_request_id IS NOT NULL THEN
    PERFORM privacy__event(p_request_id, 'corrected', 'Campos corrigidos: ' || array_to_string(v_fields, ', ') || '.',
                           jsonb_build_object('fields', to_jsonb(v_fields)));
    UPDATE privacy_requests SET status = 'in_progress', assigned_to = coalesce(assigned_to, crm__actor())
     WHERE id = p_request_id AND property_id = p_property_id AND status = 'open';
  END IF;
  PERFORM crm__log(p_property_id, 'guest.data_corrected', 'hotel_guest', p_guest_id,
                   jsonb_build_object('fields', to_jsonb(v_fields), 'request_id', p_request_id));
  RETURN jsonb_build_object('ok', true, 'fields', to_jsonb(v_fields));
END;
$$;

CREATE OR REPLACE FUNCTION privacy_guest_anonymize(
  p_property_id text,
  p_guest_id    text,
  p_request_id  text DEFAULT NULL,
  p_confirm     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  IF p_confirm IS DISTINCT FROM 'ANONIMIZAR' THEN
    RAISE EXCEPTION 'confirmation_required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id
               AND g.anonymized_at IS NOT NULL) THEN
    RAISE EXCEPTION 'already_anonymized' USING ERRCODE = '22023';
  END IF;

  v_res := privacy__anonymize_guest(p_property_id, p_guest_id, p_request_id);

  IF p_request_id IS NOT NULL THEN
    PERFORM privacy__event(p_request_id, 'anonymized',
                           CASE WHEN v_res ->> 'retained_until' IS NOT NULL
                                THEN 'Dados anonimizados. Nome e documento bloqueados até '
                                     || to_char((v_res ->> 'retained_until')::date, 'DD/MM/YYYY') || ' por obrigação fiscal.'
                                ELSE 'Dados anonimizados.' END,
                           v_res);
    UPDATE privacy_requests SET status = 'in_progress', result = v_res,
           assigned_to = coalesce(assigned_to, crm__actor())
     WHERE id = p_request_id AND property_id = p_property_id AND status IN ('open', 'in_progress');
  END IF;
  RETURN v_res;
END;
$$;

-- ── Consentimentos ─────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION privacy_consent_record(
  p_property_id    text,
  p_guest_id       text,
  p_purpose        text,
  p_granted        boolean,
  p_source         text DEFAULT 'front_desk',
  p_legal_basis    text DEFAULT 'consent',
  p_policy_version text DEFAULT NULL,
  p_notes          text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text := 'gc_' || replace(gen_random_uuid()::text, '-', '');
BEGIN
  PERFORM crm__require(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id
                   AND g.anonymized_at IS NULL) THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;
  INSERT INTO guest_consents (id, property_id, guest_id, purpose, granted, legal_basis, source, policy_version,
                              evidence, notes, recorded_by)
  VALUES (v_id, p_property_id, p_guest_id, p_purpose, p_granted, coalesce(p_legal_basis, 'consent'),
          coalesce(p_source, 'front_desk'), nullif(p_policy_version, ''),
          jsonb_build_object('recorded_via', 'mobius_manager'), nullif(trim(coalesce(p_notes, '')), ''), crm__actor());
  PERFORM crm__log(p_property_id, CASE WHEN p_granted THEN 'guest.consent_granted' ELSE 'guest.consent_withdrawn' END,
                   'hotel_guest', p_guest_id, jsonb_build_object('purpose', p_purpose, 'source', p_source));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION privacy_consents_overview(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id);
  RETURN (
    WITH cur AS (
      SELECT DISTINCT ON (c.guest_id, c.purpose) c.guest_id, c.purpose, c.granted, c.created_at
        FROM guest_consents c
        JOIN hotel_guests g ON g.id = c.guest_id AND g.anonymized_at IS NULL
       WHERE c.property_id = p_property_id
       ORDER BY c.guest_id, c.purpose, c.created_at DESC, c.id DESC
    )
    SELECT jsonb_build_object(
      'kpis', jsonb_build_object(
        'guests',             (SELECT count(*) FROM hotel_guests g WHERE g.property_id = p_property_id AND g.anonymized_at IS NULL),
        'with_record',        (SELECT count(DISTINCT cur.guest_id) FROM cur),
        'marketing_email',    (SELECT count(*) FROM cur WHERE cur.purpose = 'marketing_email' AND cur.granted),
        'marketing_whatsapp', (SELECT count(*) FROM cur WHERE cur.purpose = 'marketing_whatsapp' AND cur.granted),
        'withdrawals_30d',    (SELECT count(*) FROM guest_consents c WHERE c.property_id = p_property_id AND NOT c.granted
                                 AND c.source <> 'anonymization' AND c.created_at >= now() - interval '30 days'),
        'records_30d',        (SELECT count(*) FROM guest_consents c WHERE c.property_id = p_property_id
                                 AND c.created_at >= now() - interval '30 days')),
      'by_purpose', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', x.purpose, 'granted', x.g, 'withdrawn', x.w)
                                ORDER BY x.purpose)
        FROM (SELECT cur.purpose, count(*) FILTER (WHERE cur.granted) AS g, count(*) FILTER (WHERE NOT cur.granted) AS w
                FROM cur GROUP BY cur.purpose) x), '[]'::jsonb),
      'recent', coalesce((SELECT jsonb_agg(y.j ORDER BY y.created_at DESC) FROM (
        SELECT c.created_at, jsonb_build_object(
          'id', c.id, 'guest_id', c.guest_id, 'guest_name', g.full_name, 'purpose', c.purpose,
          'granted', c.granted, 'legal_basis', c.legal_basis, 'source', c.source,
          'policy_version', c.policy_version, 'created_at', c.created_at, 'recorded_by_name', p.name) AS j
          FROM guest_consents c
          JOIN hotel_guests g ON g.id = c.guest_id
          LEFT JOIN profiles p ON p.id = c.recorded_by
         WHERE c.property_id = p_property_id
         ORDER BY c.created_at DESC
         LIMIT 40) y), '[]'::jsonb)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION privacy_guest_consents(p_property_id text, p_guest_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM crm__require(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id) THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'current', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'granted', c.granted,
        'legal_basis', c.legal_basis, 'source', c.source, 'policy_version', c.policy_version, 'created_at', c.created_at)
        ORDER BY c.purpose)
      FROM (SELECT DISTINCT ON (c0.purpose) c0.* FROM guest_consents c0
             WHERE c0.guest_id = p_guest_id ORDER BY c0.purpose, c0.created_at DESC, c0.id DESC) c), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'purpose', c.purpose, 'granted', c.granted,
        'legal_basis', c.legal_basis, 'source', c.source, 'policy_version', c.policy_version, 'notes', c.notes,
        'created_at', c.created_at, 'recorded_by_name', p.name) ORDER BY c.created_at DESC)
      FROM guest_consents c LEFT JOIN profiles p ON p.id = c.recorded_by WHERE c.guest_id = p_guest_id), '[]'::jsonb)
  );
END;
$$;

-- ── Retenção ───────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION privacy_retention_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile_months integer := privacy__retention_months(p_property_id, 'guest_profile');
  v_comm_months    integer := privacy__retention_months(p_property_id, 'communications');
BEGIN
  PERFORM crm__require(p_property_id);
  RETURN jsonb_build_object(
    'policies', (SELECT jsonb_agg(jsonb_build_object(
        'data_category', d.data_category,
        'retention_months', coalesce(p.retention_months, d.retention_months),
        'action_after', coalesce(p.action_after, d.action_after),
        'legal_basis', coalesce(p.legal_basis, d.legal_basis),
        'description', coalesce(p.description, d.description),
        'customized', p.id IS NOT NULL,
        'updated_at', p.updated_at,
        'updated_by_name', pr.name) ORDER BY d.ord)
      FROM privacy__retention_defaults() d
      LEFT JOIN privacy_retention_policies p ON p.property_id = p_property_id AND p.data_category = d.data_category
      LEFT JOIN profiles pr ON pr.id = p.updated_by),
    'preview', jsonb_build_object(
      'inactive_guests', (SELECT count(*) FROM hotel_guests g
                           WHERE g.property_id = p_property_id AND g.anonymized_at IS NULL
                             AND g.created_at < now() - make_interval(months => v_profile_months)
                             AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.primary_guest_id = g.id
                                               AND (r.check_out_date >= (CURRENT_DATE - make_interval(months => v_profile_months))::date
                                                    OR r.status IN ('confirmed', 'tentative', 'checked_in')))),
      'retained_expired', (SELECT count(*) FROM hotel_guests g
                            WHERE g.property_id = p_property_id AND g.anonymized_at IS NOT NULL
                              AND g.privacy_retained_until IS NOT NULL AND g.privacy_retained_until < CURRENT_DATE),
      'retained_active', (SELECT count(*) FROM hotel_guests g
                           WHERE g.property_id = p_property_id AND g.anonymized_at IS NOT NULL
                             AND g.privacy_retained_until >= CURRENT_DATE),
      'anonymized_total', (SELECT count(*) FROM hotel_guests g
                            WHERE g.property_id = p_property_id AND g.anonymized_at IS NOT NULL),
      'old_communications', (SELECT count(*) FROM reservation_communications c
                              WHERE c.property_id = p_property_id
                                AND c.created_at < now() - make_interval(months => v_comm_months)
                                AND c.content IS DISTINCT FROM '[conteúdo removido por solicitação do titular]'))
  );
END;
$$;

CREATE OR REPLACE FUNCTION privacy_retention_save(
  p_property_id      text,
  p_category         text,
  p_retention_months integer,
  p_action_after     text,
  p_legal_basis      text DEFAULT NULL,
  p_description      text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  d record;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO d FROM privacy__retention_defaults() x WHERE x.data_category = p_category;
  IF d.data_category IS NULL THEN
    RAISE EXCEPTION 'invalid_category' USING ERRCODE = '22023';
  END IF;
  -- Fiscal e FNRH não podem ficar abaixo do mínimo legal sugerido.
  IF p_category IN ('fiscal_documents', 'fnrh') AND p_retention_months < 60 THEN
    RAISE EXCEPTION 'below_legal_minimum' USING ERRCODE = '22023';
  END IF;

  INSERT INTO privacy_retention_policies (property_id, data_category, retention_months, action_after, legal_basis,
                                          description, updated_by)
  VALUES (p_property_id, p_category, p_retention_months, coalesce(p_action_after, d.action_after),
          coalesce(nullif(trim(coalesce(p_legal_basis, '')), ''), d.legal_basis),
          coalesce(nullif(trim(coalesce(p_description, '')), ''), d.description), crm__actor())
  ON CONFLICT (property_id, data_category) DO UPDATE SET
    retention_months = EXCLUDED.retention_months,
    action_after = EXCLUDED.action_after,
    legal_basis = EXCLUDED.legal_basis,
    description = EXCLUDED.description,
    updated_by = EXCLUDED.updated_by;

  PERFORM crm__log(p_property_id, 'privacy.retention_updated', 'privacy_retention_policy', p_category,
                   jsonb_build_object('months', p_retention_months, 'action', p_action_after));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Conclui bloqueios fiscais vencidos e (com p_apply) anonimiza cadastros
-- inativos além do prazo. Sem p_apply, só conta.
CREATE OR REPLACE FUNCTION privacy_retention_sweep(p_property_id text, p_apply boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_months    integer := privacy__retention_months(p_property_id, 'guest_profile');
  r           record;
  v_final     integer := 0;
  v_inactive  integer := 0;
  v_skipped   integer := 0;
BEGIN
  IF NOT crm__is_service() THEN
    PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  END IF;

  FOR r IN
    SELECT g.id FROM hotel_guests g
     WHERE g.property_id = p_property_id AND g.anonymized_at IS NOT NULL
       AND g.privacy_retained_until IS NOT NULL AND g.privacy_retained_until < CURRENT_DATE
  LOOP
    v_final := v_final + 1;
    IF p_apply THEN
      UPDATE hotel_guests SET full_name = 'Titular anonimizado · ' || upper(substr(md5(id), 1, 6)),
             document_type = NULL, document_number = NULL, privacy_retained_until = NULL
       WHERE id = r.id;
      UPDATE reservation_pre_checkin_data d SET full_name = 'Titular anonimizado', document_number = NULL
        FROM reservations x WHERE x.id = d.reservation_id AND x.primary_guest_id = r.id;
    END IF;
  END LOOP;

  FOR r IN
    SELECT g.id FROM hotel_guests g
     WHERE g.property_id = p_property_id AND g.anonymized_at IS NULL
       AND g.created_at < now() - make_interval(months => v_months)
       AND NOT EXISTS (SELECT 1 FROM reservations x WHERE x.primary_guest_id = g.id
                         AND (x.check_out_date >= (CURRENT_DATE - make_interval(months => v_months))::date
                              OR x.status IN ('confirmed', 'tentative', 'checked_in')))
     LIMIT 200
  LOOP
    v_inactive := v_inactive + 1;
    IF p_apply THEN
      BEGIN
        PERFORM privacy__anonymize_guest(p_property_id, r.id, NULL, 'Fim do prazo de retenção do cadastro');
      EXCEPTION WHEN OTHERS THEN
        v_skipped := v_skipped + 1;
      END;
    END IF;
  END LOOP;

  IF p_apply THEN
    PERFORM crm__log(p_property_id, 'privacy.retention_sweep', 'privacy_retention_policy', 'guest_profile',
                     jsonb_build_object('finalized', v_final, 'anonymized', v_inactive - v_skipped, 'skipped', v_skipped));
  END IF;
  RETURN jsonb_build_object('ok', true, 'applied', p_apply, 'finalized', v_final,
                            'inactive', v_inactive, 'skipped', v_skipped);
END;
$$;

-- ── Fluxo público (sem login) ──────────────────────────────────────

CREATE OR REPLACE FUNCTION privacy_public_hotel(p_property_id text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object('ok', true, 'id', p.id, 'name', coalesce(h.trade_name, p.name),
                               'legal_name', h.legal_name, 'location', p.location)
       FROM properties p LEFT JOIN hotels h ON h.property_id = p.id
      WHERE p.id = p_property_id),
    jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- Chamado só pela rota /api/privacy/request (service role), que envia o
-- e-mail de verificação. O token volta uma única vez e só o hash fica.
CREATE OR REPLACE FUNCTION privacy_public_request_create(
  p_property_id  text,
  p_request_type text,
  p_name         text,
  p_email        text,
  p_phone        text DEFAULT NULL,
  p_document     text DEFAULT NULL,
  p_details      text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  v_id    text := 'pr_' || replace(gen_random_uuid()::text, '-', '');
  v_email text := lower(trim(coalesce(p_email, '')));
  v_token text;
  v_proto text;
  v_name  text;
BEGIN
  SELECT coalesce(h.trade_name, p.name) INTO v_name
    FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = p_property_id;
  IF v_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'hotel_not_found');
  END IF;
  IF p_request_type NOT IN ('access', 'export', 'correction', 'deletion', 'consent_withdrawal', 'sharing_info') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_type');
  END IF;
  IF length(trim(coalesce(p_name, ''))) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required');
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_email');
  END IF;
  IF (SELECT count(*) FROM privacy_requests r
       WHERE r.property_id = p_property_id AND r.requester_email = v_email
         AND r.received_at >= now() - interval '24 hours') >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  v_token := encode(gen_random_bytes(24), 'hex');
  v_proto := privacy__next_protocol(p_property_id);
  INSERT INTO privacy_requests (id, property_id, protocol, request_type, status, channel, requester_name,
                                requester_email, requester_phone, requester_document, details,
                                verification_token_hash, verification_expires_at)
  VALUES (v_id, p_property_id, v_proto, p_request_type, 'pending_verification', 'public_form',
          left(trim(p_name), 160), v_email, nullif(left(trim(coalesce(p_phone, '')), 40), ''),
          nullif(left(trim(coalesce(p_document, '')), 40), ''), nullif(left(trim(coalesce(p_details, '')), 4000), ''),
          encode(digest(v_token, 'sha256'), 'hex'), now() + interval '72 hours');

  PERFORM privacy__event(v_id, 'created', 'Recebida pelo formulário público.', jsonb_build_object('channel', 'public_form'), 'Titular');
  RETURN jsonb_build_object('ok', true, 'request_id', v_id, 'protocol', v_proto, 'token', v_token,
                            'due_at', now() + interval '15 days', 'hotel_name', v_name);
END;
$$;

CREATE OR REPLACE FUNCTION privacy_request_mark_verification(p_request_id text, p_sent boolean, p_detail text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_sent THEN
    UPDATE privacy_requests SET verification_sent_at = now() WHERE id = p_request_id;
    PERFORM privacy__event(p_request_id, 'verification_sent', coalesce(p_detail, 'Link de verificação enviado por e-mail.'), '{}'::jsonb, 'Sistema');
  ELSE
    PERFORM privacy__event(p_request_id, 'verification_failed',
                           coalesce(p_detail, 'E-mail não enviado. Confira a identidade pela equipe.'), '{}'::jsonb, 'Sistema');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION privacy_public_request_verify(p_token text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  v_r     privacy_requests%ROWTYPE;
  v_guest text;
  v_n     integer;
  v_name  text;
BEGIN
  IF length(coalesce(p_token, '')) < 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO v_r FROM privacy_requests
   WHERE verification_token_hash = encode(digest(p_token, 'sha256'), 'hex') FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF v_r.status <> 'pending_verification' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_verified', 'protocol', v_r.protocol);
  END IF;
  IF v_r.verification_expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired', 'protocol', v_r.protocol);
  END IF;

  -- Vincula automaticamente quando o e-mail identifica um único cadastro.
  IF v_r.guest_id IS NULL AND v_r.requester_email IS NOT NULL THEN
    SELECT count(*), min(g.id) INTO v_n, v_guest FROM hotel_guests g
     WHERE g.property_id = v_r.property_id AND g.anonymized_at IS NULL AND lower(g.email) = v_r.requester_email;
    IF v_n <> 1 THEN v_guest := NULL; END IF;
  END IF;

  UPDATE privacy_requests SET status = 'open', verified_at = now(), verification_token_hash = NULL,
         guest_id = coalesce(guest_id, v_guest)
   WHERE id = v_r.id;
  PERFORM privacy__event(v_r.id, 'verified', 'E-mail confirmado pelo titular.', '{}'::jsonb, 'Titular');
  IF v_guest IS NOT NULL THEN
    PERFORM privacy__event(v_r.id, 'linked', 'Vinculada automaticamente pelo e-mail.', jsonb_build_object('guest_id', v_guest), 'Sistema');
  END IF;

  SELECT coalesce(h.trade_name, p.name) INTO v_name
    FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = v_r.property_id;
  RETURN jsonb_build_object('ok', true, 'protocol', v_r.protocol, 'request_type', v_r.request_type,
                            'due_at', v_r.due_at, 'hotel_name', v_name);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 8. Painel (dashboard)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION crm_dashboard_pulse(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text;
  v_seg  jsonb;
BEGIN
  v_role := crm__require(p_property_id);
  SELECT jsonb_build_object(
    'champions',          count(*) FILTER (WHERE g.segment = 'champions'),
    'at_risk',            count(*) FILTER (WHERE g.segment = 'at_risk'),
    'guests',             count(*),
    'marketing_eligible', count(*) FILTER (WHERE (g.consent_email AND coalesce(length(g.email), 0) > 5)
                                              OR (g.consent_whatsapp AND coalesce(length(g.phone), 0) > 5)))
    INTO v_seg FROM crm__guest_rfv(p_property_id) g;

  RETURN jsonb_build_object(
    'loyalty', (SELECT jsonb_build_object(
      'members', count(*) FILTER (WHERE m.status = 'active'),
      'points_outstanding', coalesce(sum(m.points_balance) FILTER (WHERE m.status = 'active'), 0),
      'liability_brl', round(coalesce(sum(m.points_balance) FILTER (WHERE m.status = 'active'), 0)
                       * coalesce((SELECT lp.point_value_brl FROM loyalty_programs lp WHERE lp.property_id = p_property_id), 0), 2),
      'redemptions_open', (SELECT count(*) FROM loyalty_redemptions d WHERE d.property_id = p_property_id AND d.status = 'requested'))
      FROM loyalty_members m WHERE m.property_id = p_property_id),
    'crm', v_seg,
    'privacy', CASE WHEN v_role IN ('owner', 'manager') THEN (SELECT jsonb_build_object(
      'open', count(*) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress')),
      'due_soon', count(*) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress')
                                     AND r.due_at >= now() AND r.due_at < now() + interval '3 days'),
      'overdue', count(*) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress') AND r.due_at < now()),
      'next_due_at', min(r.due_at) FILTER (WHERE r.status IN ('pending_verification', 'open', 'in_progress')))
      FROM privacy_requests r WHERE r.property_id = p_property_id) ELSE NULL END
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 9. Grants de funções
-- ═══════════════════════════════════════════════════════════════════

-- Internas: ninguém executa direto.
REVOKE ALL ON FUNCTION crm__actor() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm__require(text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm__is_service() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm__log(text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__consume(text, integer, timestamptz, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__recalc_tier(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__post(text, text, integer, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__rebuild_member(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__enroll(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__accrue(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty__on_reservation_checkout() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION guest_consents__sync_opt_in() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy_requests__set_due() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm__guest_rfv(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm__segment_defs() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION crm__tag_defs() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION privacy__retention_defaults() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION privacy__retention_months(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy__event(text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy__next_protocol(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy__anonymize_guest(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy__guest_inbox_ids(text, text, text[], text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION crm__segment_defs(), crm__tag_defs(), privacy__retention_defaults() TO authenticated;

-- Autenticados (checagem de papel dentro de cada uma).
REVOKE ALL ON FUNCTION
  loyalty_overview(text),
  loyalty_members_list(text, text, text),
  loyalty_member_detail(text, text),
  loyalty_program_save(text, jsonb),
  loyalty_tier_save(text, text, text, integer, numeric, text[]),
  loyalty_enroll_candidates(text, text),
  loyalty_enroll(text, text),
  loyalty_adjust(text, text, integer, text),
  loyalty_member_set_tier(text, text, text, boolean),
  loyalty_rewards_list(text),
  loyalty_reward_save(text, jsonb),
  loyalty_redeem(text, text, text, text, text),
  loyalty_redemption_set_status(text, text, text, text),
  loyalty_accrue_reservation(text, text),
  loyalty_expire_points(text),
  guest_segments(text),
  crm_guest_list(text, text, text, text, integer),
  crm_segment_audience(text, text, text, text),
  crm_guest_profile(text, text),
  crm_dashboard_pulse(text),
  privacy_requests_list(text, text),
  privacy_request_detail(text, text),
  privacy_request_create(text, text, text, text, text, text, text, text, text),
  privacy_request_link_guest(text, text, text),
  privacy_request_verify_manual(text, text, text),
  privacy_request_set_status(text, text, text, text),
  privacy_request_add_event(text, text, text, text, jsonb),
  privacy_guest_export(text, text, text),
  privacy_guest_correct(text, text, jsonb, text),
  privacy_guest_anonymize(text, text, text, text),
  privacy_consent_record(text, text, text, boolean, text, text, text, text),
  privacy_consents_overview(text),
  privacy_guest_consents(text, text),
  privacy_retention_list(text),
  privacy_retention_save(text, text, integer, text, text, text),
  privacy_retention_sweep(text, boolean)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  loyalty_overview(text),
  loyalty_members_list(text, text, text),
  loyalty_member_detail(text, text),
  loyalty_program_save(text, jsonb),
  loyalty_tier_save(text, text, text, integer, numeric, text[]),
  loyalty_enroll_candidates(text, text),
  loyalty_enroll(text, text),
  loyalty_adjust(text, text, integer, text),
  loyalty_member_set_tier(text, text, text, boolean),
  loyalty_rewards_list(text),
  loyalty_reward_save(text, jsonb),
  loyalty_redeem(text, text, text, text, text),
  loyalty_redemption_set_status(text, text, text, text),
  loyalty_accrue_reservation(text, text),
  loyalty_expire_points(text),
  guest_segments(text),
  crm_guest_list(text, text, text, text, integer),
  crm_segment_audience(text, text, text, text),
  crm_guest_profile(text, text),
  crm_dashboard_pulse(text),
  privacy_requests_list(text, text),
  privacy_request_detail(text, text),
  privacy_request_create(text, text, text, text, text, text, text, text, text),
  privacy_request_link_guest(text, text, text),
  privacy_request_verify_manual(text, text, text),
  privacy_request_set_status(text, text, text, text),
  privacy_request_add_event(text, text, text, text, jsonb),
  privacy_guest_export(text, text, text),
  privacy_guest_correct(text, text, jsonb, text),
  privacy_guest_anonymize(text, text, text, text),
  privacy_consent_record(text, text, text, boolean, text, text, text, text),
  privacy_consents_overview(text),
  privacy_guest_consents(text, text),
  privacy_retention_list(text),
  privacy_retention_save(text, text, integer, text, text, text),
  privacy_retention_sweep(text, boolean)
TO authenticated, service_role;

-- Público (formulário sem login).
REVOKE ALL ON FUNCTION privacy_public_hotel(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION privacy_public_request_verify(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy_public_hotel(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION privacy_public_request_verify(text) TO anon, authenticated, service_role;

-- Só servidor (rota de API com service role).
REVOKE ALL ON FUNCTION privacy_public_request_create(text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy_request_mark_verification(text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privacy_public_request_create(text, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION privacy_request_mark_verification(text, boolean, text) TO service_role;

-- ═══════════════════════════════════════════════════════════════════
-- 10. SEED — hc-demo-01
-- ═══════════════════════════════════════════════════════════════════
-- 15 hóspedes novos + os 10 da migration 095 = 25 membros. 48 estadias
-- históricas (checked_out) alimentam RFV e o extrato. Datas relativas a
-- CURRENT_DATE. Idempotente por id.

-- 10.1 Hóspedes
INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number, nationality,
                          date_of_birth, city, state, country, guest_category, profession, notes, created_at)
VALUES
  ('hg-l112-01', 'hc-demo-01', 'Ana Beatriz Rocha',        'ana.rocha@gmail.com',          '+5511987650101', 'cpf', '41827365090', 'BR', '1988-03-14', 'São Paulo',      'SP', 'BR', 'particular', 'Arquiteta',            NULL, now() - interval '240 days'),
  ('hg-l112-02', 'hc-demo-01', 'Rafael Monteiro Lima',     'rafael.lima@itau-unibanco.com.br', '+5511987650102', 'cpf', '52938476101', 'BR', '1981-07-22', 'São Paulo',  'SP', 'BR', 'corporate',  'Diretor comercial',    'Viaja pelo Itaú Unibanco (CNPJ 60.701.190/0001-04).', now() - interval '560 days'),
  ('hg-l112-03', 'hc-demo-01', 'Juliana Freitas',          'juliana.freitas@outlook.com',  '+5521987650103', 'cpf', '63049587212', 'BR', '1993-11-02', 'Rio de Janeiro', 'RJ', 'BR', 'particular', 'Jornalista',           NULL, now() - interval '60 days'),
  ('hg-l112-04', 'hc-demo-01', 'Thiago Nogueira Prado',    'thiago.prado@gmail.com',       '+5531987650104', 'cpf', '74150698323', 'BR', '1979-01-30', 'Belo Horizonte', 'MG', 'BR', 'particular', 'Médico',               NULL, now() - interval '990 days'),
  ('hg-l112-05', 'hc-demo-01', 'Camila Duarte Ribeiro',    'camila.ribeiro@gmail.com',     '+5511987650105', 'cpf', '85261709434', 'BR', make_date(1990, EXTRACT(MONTH FROM CURRENT_DATE)::int, 18), 'Campinas', 'SP', 'BR', 'particular', 'Engenheira', NULL, now() - interval '100 days'),
  ('hg-l112-06', 'hc-demo-01', 'Marcelo Azevedo',          'marcelo.azevedo@magazineluiza.com.br', '+5516987650106', 'cpf', '96372810545', 'BR', '1977-05-09', 'Franca', 'SP', 'BR', 'corporate', 'Gerente de compras', 'Conta corporativa Magazine Luiza (CNPJ 47.960.950/0001-21).', now() - interval '420 days'),
  ('hg-l112-07', 'hc-demo-01', 'Patrícia Gomes Salles',    'patricia.salles@yahoo.com.br', '+5541987650107', 'cpf', '17483921656', 'BR', '1985-09-17', 'Curitiba',       'PR', 'BR', 'particular', 'Advogada',             NULL, now() - interval '840 days'),
  ('hg-l112-08', 'hc-demo-01', 'Sofia Lindqvist',          'sofia.lindqvist@telia.se',     '+46701234567',   'passport', 'SE8812345', 'SE', '1991-04-25', 'Estocolmo', NULL, 'SE', 'particular', 'Designer',          NULL, now() - interval '480 days'),
  ('hg-l112-09', 'hc-demo-01', 'Fernanda Carvalho Mendes', 'fernanda.mendes@gmail.com',    '+5511987650109', 'cpf', '28594032767', 'BR', '1987-12-05', 'Santos',         'SP', 'BR', 'particular', 'Psicóloga',            NULL, now() - interval '460 days'),
  ('hg-l112-10', 'hc-demo-01', 'Bruno Cavalcanti',         'bruno.cavalcanti@uol.com.br',  '+5581987650110', 'cpf', '39605143878', 'BR', '1983-02-11', 'Recife',         'PE', 'BR', 'particular', 'Empresário',           NULL, now() - interval '640 days'),
  ('hg-l112-11', 'hc-demo-01', 'Isabela Martins Correia',  'isabela.correia@gmail.com',    '+5511987650111', 'cpf', '40716254989', 'BR', '1975-08-28', 'São Paulo',      'SP', 'BR', 'long_stay',  'Consultora',           'Prefere andar alto e travesseiro de pluma.', now() - interval '700 days'),
  ('hg-l112-12', 'hc-demo-01', 'Diego Fernández',          'diego.fernandez@gmail.com',    '+5491145678901', 'passport', 'AR3456789', 'AR', '1989-06-03', 'Buenos Aires', NULL, 'AR', 'particular', 'Chef',              NULL, now() - interval '80 days'),
  ('hg-l112-13', 'hc-demo-01', 'Renata Queiroz Barros',    'renata.barros@g.globo',        '+5521987650113', 'cpf', '51827365001', 'BR', '1984-10-19', 'Rio de Janeiro', 'RJ', 'BR', 'corporate',  'Produtora executiva',  'Hospedagem pela Globo Comunicação (CNPJ 27.865.757/0001-02).', now() - interval '330 days'),
  ('hg-l112-14', 'hc-demo-01', 'Gustavo Teixeira Lopes',   'gustavo.lopes@gmail.com',      '+5511987650114', 'cpf', '62938476112', 'BR', make_date(1986, EXTRACT(MONTH FROM CURRENT_DATE)::int, 3), 'Sorocaba', 'SP', 'BR', 'particular', 'Professor', NULL, now() - interval '280 days'),
  ('hg-l112-15', 'hc-demo-01', 'Helena Vasconcelos',       'helena.vasconcelos@gmail.com', '+5511987650115', 'cpf', '73049587223', 'BR', '1969-04-07', 'São Paulo',      'SP', 'BR', 'particular', 'Colecionadora de arte', 'Amiga da proprietária. Sempre suíte 301.', now() - interval '650 days')
ON CONFLICT (id) DO NOTHING;

-- 10.2 Estadias históricas (sem quarto atribuído: não ocupam inventário)
INSERT INTO reservations (id, property_id, confirmation_code, channel, status, primary_guest_id,
                          check_in_date, check_out_date, nights, adults, children,
                          subtotal_amount, tax_amount, extras_amount, total_amount, payment_status,
                          created_at, confirmed_at, checked_in_at, checked_out_at)
SELECT 'l112-r-' || v.n, 'hc-demo-01', '1120' || v.n || '-' || (400 + v.n::int)::text, v.channel, 'checked_out', v.guest,
       CURRENT_DATE - v.ago - v.nights, CURRENT_DATE - v.ago, v.nights, v.adults, 0,
       rt.adr * v.nights, round(rt.adr * v.nights * 0.05, 2), v.extras,
       rt.adr * v.nights + round(rt.adr * v.nights * 0.05, 2) + v.extras, 'paid',
       (CURRENT_DATE - v.ago - v.nights - 20)::timestamp + interval '10 hours',
       (CURRENT_DATE - v.ago - v.nights - 20)::timestamp + interval '10 hours',
       (CURRENT_DATE - v.ago - v.nights)::timestamp + interval '15 hours',
       (CURRENT_DATE - v.ago)::timestamp + interval '11 hours'
  FROM (VALUES
    ('01', 'hg-s95-01', 'direct',       40,  4, 'ste', 2, 640),
    ('02', 'hg-s95-01', 'direct',      150,  3, 'ste', 2, 420),
    ('03', 'hg-s95-01', 'phone',       320,  2, 'ste', 2, 300),
    ('04', 'hg-s95-01', 'direct',      500,  3, 'dlx', 2, 260),
    ('05', 'hg-l112-15', 'direct',      20,  2, 'ste', 1, 380),
    ('06', 'hg-l112-15', 'whatsapp',   110,  2, 'ste', 1, 290),
    ('07', 'hg-l112-15', 'direct',     230,  2, 'ste', 1, 310),
    ('08', 'hg-l112-15', 'direct',     400,  3, 'ste', 1, 450),
    ('09', 'hg-l112-15', 'phone',      610,  2, 'ste', 1, 240),
    ('10', 'hg-l112-02', 'direct',      15,  2, 'dlx', 1, 120),
    ('11', 'hg-l112-02', 'email',       75,  2, 'dlx', 1,  90),
    ('12', 'hg-l112-02', 'direct',     140,  1, 'dlx', 1,  60),
    ('13', 'hg-l112-02', 'direct',     210,  2, 'dlx', 1, 110),
    ('14', 'hg-l112-02', 'email',      290,  2, 'std', 1,  80),
    ('15', 'hg-l112-02', 'direct',     520,  1, 'std', 1,  40),
    ('16', 'hg-s95-02', 'expedia',     100,  4, 'dlx', 1, 160),
    ('17', 'hg-s95-02', 'booking_com', 400,  3, 'dlx', 1, 120),
    ('18', 'hg-s95-02', 'expedia',     700,  3, 'std', 1,  90),
    ('19', 'hg-l112-06', 'direct',      60,  2, 'dlx', 1, 140),
    ('20', 'hg-l112-06', 'email',      200,  2, 'dlx', 1,  90),
    ('21', 'hg-l112-06', 'direct',     380,  2, 'std', 1,  60),
    ('22', 'hg-l112-11', 'direct',      90, 12, 'dlx', 1, 980),
    ('23', 'hg-l112-11', 'direct',     300,  8, 'dlx', 1, 640),
    ('24', 'hg-l112-11', 'phone',      660,  6, 'dlx', 1, 420),
    ('25', 'hg-s95-04', 'direct',      120,  5, 'ste', 2, 720),
    ('26', 'hg-s95-04', 'booking_com', 480,  3, 'ste', 2, 380),
    ('27', 'hg-s95-09', 'decolar',     200,  7, 'ste', 1, 560),
    ('28', 'hg-l112-03', 'booking_com', 25,  3, 'std', 1, 110),
    ('29', 'hg-l112-05', 'airbnb',      70,  2, 'std', 2,  80),
    ('30', 'hg-l112-12', 'booking_com', 45,  3, 'dlx', 2, 150),
    ('31', 'hg-l112-04', 'direct',     420,  3, 'dlx', 2, 180),
    ('32', 'hg-l112-04', 'direct',     700,  2, 'dlx', 2, 120),
    ('33', 'hg-l112-04', 'phone',      950,  2, 'std', 2,  60),
    ('34', 'hg-l112-07', 'booking_com', 500, 2, 'dlx', 1,  90),
    ('35', 'hg-l112-07', 'expedia',    800,  2, 'std', 1,  50),
    ('36', 'hg-s95-06', 'airbnb',      400,  4, 'dlx', 2, 200),
    ('37', 'hg-s95-06', 'booking_com', 760,  3, 'dlx', 2, 140),
    ('38', 'hg-l112-10', 'decolar',    600,  2, 'std', 2,  70),
    ('39', 'hg-l112-08', 'booking_com', 450, 5, 'dlx', 1, 210),
    ('40', 'hg-l112-13', 'direct',     150,  2, 'dlx', 1, 130),
    ('41', 'hg-l112-13', 'email',      300,  2, 'dlx', 1, 120),
    ('42', 'hg-l112-14', 'direct',     250,  2, 'std', 2, 160),
    ('43', 'hg-l112-09', 'direct',     200,  2, 'dlx', 2, 180),
    ('44', 'hg-l112-09', 'airbnb',     420,  2, 'std', 2,  90),
    ('45', 'hg-s95-05', 'booking_com', 300,  2, 'std', 1,  60),
    ('46', 'hg-s95-03', 'direct',      160,  3, 'dlx', 2, 280),
    ('47', 'hg-l112-01', 'direct',      35,  2, 'std', 1,  90),
    ('48', 'hg-l112-01', 'whatsapp',   210,  2, 'dlx', 1, 110)
  ) AS v(n, guest, channel, ago, nights, cat, adults, extras)
  JOIN (VALUES ('std', 690), ('dlx', 980), ('ste', 1780)) AS rt(cat, adr) ON rt.cat = v.cat
ON CONFLICT (id) DO NOTHING;

INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                               check_in_date, check_out_date, nights, adults, children,
                               rate_amount, tax_amount, extras_amount, total_amount, status)
SELECT 'l112-ri-' || substr(r.id, 8), r.id, r.property_id,
       CASE WHEN r.subtotal_amount / r.nights >= 1700 THEN 'rt-ste'
            WHEN r.subtotal_amount / r.nights >= 900 THEN 'rt-dlx' ELSE 'rt-std' END,
       NULL, NULL, r.check_in_date, r.check_out_date, r.nights, r.adults, 0,
       r.subtotal_amount, r.tax_amount, r.extras_amount, r.total_amount, 'checked_out'
  FROM reservations r
 WHERE r.id LIKE 'l112-r-%'
ON CONFLICT (id) DO NOTHING;

-- 10.3 Programa, níveis e catálogo
INSERT INTO loyalty_programs (id, property_id, name, currency_name, points_per_brl, point_value_brl, expiry_months,
                              welcome_bonus, auto_enroll, active, launched_at)
VALUES ('lp-hc-demo-01', 'hc-demo-01', 'Círculo Mobius', 'pontos', 1, 0.05, 24, 250, true, true,
        CURRENT_DATE - 900)
ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_tiers (id, property_id, program_id, code, name, position, min_points, multiplier, benefits)
VALUES
  ('lt-hc-demo-01-silver', 'hc-demo-01', 'lp-hc-demo-01', 'silver', 'Prata', 1, 0, 1.00,
   ARRAY['Late check-out até 13h, conforme disponibilidade', 'Água e frutas de boas-vindas', 'Wi-Fi premium']),
  ('lt-hc-demo-01-gold', 'hc-demo-01', 'lp-hc-demo-01', 'gold', 'Ouro', 2, 4000, 1.25,
   ARRAY['Upgrade na chegada, conforme disponibilidade', 'Late check-out até 14h', 'Drink de boas-vindas no bar', '10% no spa']),
  ('lt-hc-demo-01-platinum', 'hc-demo-01', 'lp-hc-demo-01', 'platinum', 'Platina', 3, 12000, 1.50,
   ARRAY['Upgrade garantido com 72h de antecedência', 'Late check-out até 16h', 'Café da manhã no quarto',
         'Transfer GRU ou CGH uma vez por estadia', 'Concierge dedicado'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_rewards (id, property_id, name, description, category, points_cost, min_tier_code, stock, active)
VALUES
  ('lr-l112-01', 'hc-demo-01', 'Diária de cortesia · Standard', 'Uma noite em quarto Standard, de domingo a quinta.', 'stay', 12000, NULL, NULL, true),
  ('lr-l112-02', 'hc-demo-01', 'Upgrade para suíte', 'Upgrade confirmado na reserva, até 3 noites.', 'upgrade', 6000, NULL, NULL, true),
  ('lr-l112-03', 'hc-demo-01', 'Jantar degustação para dois', 'Menu de sete tempos com harmonização no restaurante.', 'fb', 5000, NULL, 12, true),
  ('lr-l112-04', 'hc-demo-01', 'Massagem relaxante · 60 min', 'Uma sessão no spa, com horário marcado.', 'spa', 4000, NULL, NULL, true),
  ('lr-l112-05', 'hc-demo-01', 'Transfer aeroporto GRU', 'Sedan executivo, ida ou volta.', 'transfer', 3500, NULL, NULL, true),
  ('lr-l112-06', 'hc-demo-01', 'Late check-out garantido até 18h', 'Válido em qualquer estadia, sem custo extra.', 'amenity', 1500, NULL, NULL, true),
  ('lr-l112-07', 'hc-demo-01', 'Espumante Chandon Brut no quarto', 'Garrafa gelada na chegada.', 'amenity', 1200, NULL, 30, true),
  ('lr-l112-08', 'hc-demo-01', 'Dia na vinícola · São Roque', 'Tour guiado com degustação e almoço, para dois.', 'experience', 8000, 'gold', 6, true)
ON CONFLICT (id) DO NOTHING;

-- 10.4 Membros (25)
INSERT INTO loyalty_members (id, property_id, program_id, guest_id, member_number, tier_id, tier_locked,
                             enrolled_via, enrolled_at, last_activity_at)
SELECT 'lm-l112-' || lpad(v.n::text, 2, '0'), 'hc-demo-01', 'lp-hc-demo-01', v.guest,
       'MH-' || lpad(v.n::text, 5, '0'),
       CASE WHEN v.locked THEN 'lt-hc-demo-01-platinum' ELSE 'lt-hc-demo-01-silver' END, v.locked,
       v.via, now() - make_interval(days => v.enrolled_ago), now() - make_interval(days => v.enrolled_ago)
  FROM (VALUES
    (1,  'hg-l112-04', 'checkout',   952, false),
    (2,  'hg-l112-07', 'checkout',   802, false),
    (3,  'hg-s95-06',  'checkout',   762, false),
    (4,  'hg-s95-02',  'booking_engine', 702, false),
    (5,  'hg-l112-11', 'front_desk', 666, false),
    (6,  'hg-l112-15', 'front_desk', 612, true),
    (7,  'hg-l112-10', 'checkout',   602, false),
    (8,  'hg-l112-02', 'front_desk', 522, false),
    (9,  'hg-s95-01',  'front_desk', 503, false),
    (10, 'hg-s95-04',  'checkout',   483, false),
    (11, 'hg-l112-08', 'checkout',   452, false),
    (12, 'hg-l112-09', 'checkout',   422, false),
    (13, 'hg-l112-06', 'front_desk', 382, false),
    (14, 'hg-l112-13', 'checkout',   302, false),
    (15, 'hg-s95-05',  'checkout',   302, false),
    (16, 'hg-l112-14', 'checkout',   252, false),
    (17, 'hg-l112-01', 'front_desk', 212, false),
    (18, 'hg-s95-09',  'checkout',   202, false),
    (19, 'hg-s95-03',  'checkout',   162, false),
    (20, 'hg-l112-05', 'checkout',    72, false),
    (21, 'hg-l112-12', 'checkout',    47, false),
    (22, 'hg-l112-03', 'checkout',    27, false),
    (23, 'hg-s95-07',  'front_desk',  14, false),
    (24, 'hg-s95-08',  'front_desk',   7, false),
    (25, 'hg-s95-10',  'front_desk',   4, false)
  ) AS v(n, guest, via, enrolled_ago, locked)
ON CONFLICT (id) DO NOTHING;

-- 10.5 Extrato — acúmulo de cada estadia dentro da vigência do programa
INSERT INTO loyalty_ledger (id, property_id, member_id, kind, points, reason, reservation_id, created_at, expires_at)
SELECT 'll-l112-e' || substr(r.id, 8), 'hc-demo-01', m.id, 'earn',
       floor(r.total_amount - r.tax_amount)::integer,
       format('Estadia %s · %s noite%s', r.confirmation_code, r.nights, CASE WHEN r.nights > 1 THEN 's' ELSE '' END),
       r.id, r.checked_out_at, (r.check_out_date + interval '24 months')::date
  FROM reservations r
  JOIN loyalty_members m ON m.guest_id = r.primary_guest_id AND m.property_id = 'hc-demo-01'
 WHERE r.id LIKE 'l112-r-%' AND r.check_out_date >= CURRENT_DATE - 900
ON CONFLICT (id) DO NOTHING;

-- Resgates (5): 3 entregues, 1 aguardando, 1 cancelado com estorno
INSERT INTO loyalty_redemptions (id, property_id, member_id, reward_id, reward_name, points, status, reservation_id,
                                 notes, cancel_reason, created_at, fulfilled_at, cancelled_at)
VALUES
  ('lrd-l112-01', 'hc-demo-01', 'lm-l112-09', 'lr-l112-02', 'Upgrade para suíte', 6000, 'fulfilled', 'l112-r-01',
   'Upgrade para a suíte 301 na chegada.', NULL, now() - interval '44 days', now() - interval '44 days', NULL),
  ('lrd-l112-02', 'hc-demo-01', 'lm-l112-05', 'lr-l112-03', 'Jantar degustação para dois', 5000, 'fulfilled', NULL,
   'Reserva às 20h30, mesa da varanda.', NULL, now() - interval '85 days', now() - interval '84 days', NULL),
  ('lrd-l112-03', 'hc-demo-01', 'lm-l112-08', 'lr-l112-06', 'Late check-out garantido até 18h', 1500, 'fulfilled', 'l112-r-10',
   NULL, NULL, now() - interval '15 days' - interval '2 hours', now() - interval '15 days', NULL),
  ('lrd-l112-04', 'hc-demo-01', 'lm-l112-06', 'lr-l112-04', 'Massagem relaxante · 60 min', 4000, 'requested', NULL,
   'Para a próxima estadia. Prefere terapeuta mulher.', NULL, now() - interval '2 days', NULL, NULL),
  ('lrd-l112-05', 'hc-demo-01', 'lm-l112-04', 'lr-l112-07', 'Espumante Chandon Brut no quarto', 1200, 'cancelled', NULL,
   NULL, 'Hóspede não bebe álcool; trocou por outra recompensa.', now() - interval '96 days', NULL, now() - interval '95 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_ledger (id, property_id, member_id, kind, points, reason, reservation_id, redemption_id, created_at, expires_at)
VALUES
  ('ll-l112-x01', 'hc-demo-01', 'lm-l112-09', 'redeem', -6000, 'Resgate · Upgrade para suíte', NULL, 'lrd-l112-01', now() - interval '44 days', NULL),
  ('ll-l112-x02', 'hc-demo-01', 'lm-l112-05', 'redeem', -5000, 'Resgate · Jantar degustação para dois', NULL, 'lrd-l112-02', now() - interval '85 days', NULL),
  ('ll-l112-x03', 'hc-demo-01', 'lm-l112-08', 'redeem', -1500, 'Resgate · Late check-out garantido até 18h', NULL, 'lrd-l112-03', now() - interval '15 days' - interval '2 hours', NULL),
  ('ll-l112-x04', 'hc-demo-01', 'lm-l112-06', 'redeem', -4000, 'Resgate · Massagem relaxante · 60 min', NULL, 'lrd-l112-04', now() - interval '2 days', NULL),
  ('ll-l112-x05', 'hc-demo-01', 'lm-l112-04', 'redeem', -1200, 'Resgate · Espumante Chandon Brut no quarto', NULL, 'lrd-l112-05', now() - interval '96 days', NULL),
  ('ll-l112-x06', 'hc-demo-01', 'lm-l112-04', 'reversal', 1200, 'Estorno · Espumante Chandon Brut no quarto', NULL, 'lrd-l112-05', now() - interval '95 days', CURRENT_DATE - 95 + 730),
  -- Ajustes manuais com motivo
  ('ll-l112-x07', 'hc-demo-01', 'lm-l112-22', 'adjust', 500, 'Cortesia: ar-condicionado do 204 falhou na primeira noite', NULL, NULL, now() - interval '24 days', CURRENT_DATE - 24 + 730),
  ('ll-l112-x08', 'hc-demo-01', 'lm-l112-01', 'adjust', -300, 'Estorno parcial: diária reembolsada após cancelamento de noite', NULL, NULL, now() - interval '418 days', NULL),
  ('ll-l112-x09', 'hc-demo-01', 'lm-l112-13', 'adjust', 1000, 'Campanha Volte em Março: bônus de retorno', NULL, NULL, now() - interval '58 days', CURRENT_DATE - 58 + 730),
  -- Bônus
  ('ll-l112-x10', 'hc-demo-01', 'lm-l112-23', 'bonus', 250, 'Bônus de boas-vindas', NULL, NULL, now() - interval '14 days', CURRENT_DATE - 14 + 730),
  ('ll-l112-x11', 'hc-demo-01', 'lm-l112-24', 'bonus', 250, 'Bônus de boas-vindas', NULL, NULL, now() - interval '7 days', CURRENT_DATE - 7 + 730),
  ('ll-l112-x12', 'hc-demo-01', 'lm-l112-25', 'bonus', 250, 'Bônus de boas-vindas', NULL, NULL, now() - interval '4 days', CURRENT_DATE - 4 + 730),
  ('ll-l112-x13', 'hc-demo-01', 'lm-l112-20', 'bonus', 300, 'Bônus de aniversário', NULL, NULL, now() - interval '3 days', CURRENT_DATE - 3 + 730)
ON CONFLICT (id) DO NOTHING;

-- Expirações já processadas: créditos com mais de 24 meses
INSERT INTO loyalty_ledger (id, property_id, member_id, kind, points, reason, created_at)
SELECT 'll-l112-v' || substr(l.id, 10), l.property_id, l.member_id, 'expire', -l.points,
       'Pontos vencidos em ' || to_char(l.expires_at, 'DD/MM/YYYY'), (l.expires_at + 1)::timestamp + interval '3 hours'
  FROM loyalty_ledger l
 WHERE l.id IN ('ll-l112-e35', 'll-l112-e37')
   AND l.expires_at < CURRENT_DATE
ON CONFLICT (id) DO NOTHING;

-- Saldos, FIFO, níveis
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM loyalty_members WHERE id LIKE 'lm-l112-%' LOOP
    PERFORM loyalty__rebuild_member(r.id);
  END LOOP;
END $$;

-- 10.6 Consentimentos coerentes
-- Termos e aviso de privacidade na primeira estadia (ou no cadastro).
INSERT INTO guest_consents (id, property_id, guest_id, purpose, granted, legal_basis, source, policy_version, evidence, created_at)
SELECT 'gc-l112-' || g.id || '-' || p.purpose, 'hc-demo-01', g.id, p.purpose, true, p.basis,
       CASE WHEN fr.channel IN ('booking_com', 'expedia', 'airbnb', 'decolar') THEN 'pre_checkin'
            WHEN fr.channel IS NULL THEN 'front_desk' ELSE 'booking_engine' END,
       'v2.1', '{"collected_by":"seed"}'::jsonb,
       coalesce(fr.created_at, g.created_at) + p.offset_
  FROM hotel_guests g
  LEFT JOIN LATERAL (SELECT r.channel, r.created_at FROM reservations r
                      WHERE r.primary_guest_id = g.id ORDER BY r.check_in_date LIMIT 1) fr ON true
  CROSS JOIN (VALUES ('terms', 'contract', interval '0 minutes'),
                     ('privacy_notice', 'legal_obligation', interval '1 minute')) AS p(purpose, basis, offset_)
 WHERE g.id LIKE 'hg-l112-%' OR g.id LIKE 'hg-s95-%'
ON CONFLICT (id) DO NOTHING;

-- Adesão ao programa (execução de contrato)
INSERT INTO guest_consents (id, property_id, guest_id, purpose, granted, legal_basis, source, policy_version, notes, created_at)
SELECT 'gc-l112-' || m.guest_id || '-loyalty', 'hc-demo-01', m.guest_id, 'loyalty_program', true, 'contract',
       'loyalty_enrollment', 'v1.0',
       CASE WHEN m.enrolled_via = 'checkout' THEN 'Adesão automática no check-out, conforme termos do programa.'
            ELSE 'Adesão ao programa de fidelidade.' END,
       m.enrolled_at
  FROM loyalty_members m WHERE m.id LIKE 'lm-l112-%'
ON CONFLICT (id) DO NOTHING;

-- Marketing (consentimento explícito) e revogações
INSERT INTO guest_consents (id, property_id, guest_id, purpose, granted, legal_basis, source, policy_version, evidence, notes, created_at)
SELECT 'gc-l112-' || v.guest || '-' || v.purpose || '-' || v.seq, 'hc-demo-01', v.guest, v.purpose, v.granted, 'consent',
       v.source, 'v2.1', jsonb_build_object('channel_text', 'Quero receber ofertas e novidades do hotel.'),
       v.notes, now() - make_interval(days => v.ago)
  FROM (VALUES
    ('hg-s95-01',  'marketing_email',    1, true,  'front_desk',     500, NULL),
    ('hg-s95-01',  'marketing_whatsapp', 1, true,  'front_desk',     500, NULL),
    ('hg-s95-02',  'marketing_email',    1, true,  'pre_checkin',    700, NULL),
    ('hg-s95-04',  'marketing_email',    1, true,  'booking_engine', 480, NULL),
    ('hg-s95-06',  'marketing_email',    1, true,  'pre_checkin',    760, NULL),
    ('hg-s95-09',  'marketing_email',    1, true,  'pre_checkin',    205, NULL),
    ('hg-s95-09',  'marketing_whatsapp', 1, true,  'pre_checkin',    205, NULL),
    ('hg-s95-03',  'marketing_whatsapp', 1, true,  'front_desk',     162, NULL),
    ('hg-l112-01', 'marketing_email',    1, true,  'booking_engine', 212, NULL),
    ('hg-l112-01', 'marketing_whatsapp', 1, true,  'booking_engine', 212, NULL),
    ('hg-l112-02', 'marketing_email',    1, true,  'front_desk',     522, NULL),
    ('hg-l112-03', 'marketing_email',    1, true,  'pre_checkin',     28, NULL),
    ('hg-l112-04', 'marketing_email',    1, true,  'front_desk',     950, NULL),
    ('hg-l112-05', 'marketing_whatsapp', 1, true,  'pre_checkin',     72, NULL),
    ('hg-l112-06', 'marketing_email',    1, true,  'front_desk',     382, NULL),
    ('hg-l112-06', 'marketing_whatsapp', 1, true,  'front_desk',     382, NULL),
    ('hg-l112-07', 'marketing_email',    1, true,  'pre_checkin',    800, NULL),
    ('hg-l112-07', 'marketing_email',    2, false, 'email_link',     120, 'Descadastro pelo link do e-mail.'),
    ('hg-l112-09', 'marketing_email',    1, true,  'front_desk',     420, NULL),
    ('hg-l112-09', 'marketing_whatsapp', 1, true,  'front_desk',     420, NULL),
    ('hg-l112-09', 'marketing_email',    2, false, 'public_form',     12, 'Revogação junto ao pedido de exclusão.'),
    ('hg-l112-09', 'marketing_whatsapp', 2, false, 'public_form',     12, 'Revogação junto ao pedido de exclusão.'),
    ('hg-l112-10', 'marketing_whatsapp', 1, true,  'front_desk',     600, NULL),
    ('hg-l112-10', 'marketing_whatsapp', 2, false, 'front_desk',      40, 'Pediu por telefone para não receber mensagens.'),
    ('hg-l112-11', 'marketing_email',    1, true,  'front_desk',     660, NULL),
    ('hg-l112-11', 'profiling',          1, true,  'front_desk',     660, 'Aceitou personalização de ofertas.'),
    ('hg-l112-13', 'marketing_email',    1, true,  'front_desk',     302, NULL),
    ('hg-l112-14', 'marketing_email',    1, true,  'booking_engine', 252, NULL),
    ('hg-l112-14', 'marketing_whatsapp', 1, true,  'booking_engine', 252, NULL),
    ('hg-l112-15', 'marketing_email',    1, true,  'front_desk',     612, NULL),
    ('hg-l112-15', 'marketing_whatsapp', 1, true,  'front_desk',     612, NULL),
    ('hg-l112-15', 'profiling',          1, true,  'front_desk',     612, 'Aceitou personalização de ofertas.'),
    ('hg-l112-12', 'marketing_email',    1, true,  'pre_checkin',     47, NULL),
    ('hg-s95-07',  'marketing_whatsapp', 1, true,  'front_desk',      14, NULL),
    ('hg-s95-08',  'marketing_email',    1, true,  'front_desk',       7, NULL)
  ) AS v(guest, purpose, seq, granted, source, ago, notes)
ON CONFLICT (id) DO NOTHING;

-- Espelha o consentimento vigente no flag legado (campanhas existentes).
UPDATE hotel_guests g
   SET marketing_opt_in = EXISTS (
         SELECT 1 FROM (
           SELECT DISTINCT ON (c.purpose) c.purpose, c.granted
             FROM guest_consents c
            WHERE c.guest_id = g.id AND c.purpose IN ('marketing_email', 'marketing_whatsapp', 'marketing_sms')
            ORDER BY c.purpose, c.created_at DESC, c.id DESC) x
         WHERE x.granted)
 WHERE g.id LIKE 'hg-l112-%' OR g.id LIKE 'hg-s95-%';

-- 10.7 Política de retenção (o hotel ajustou duas categorias)
INSERT INTO privacy_retention_policies (id, property_id, data_category, retention_months, action_after, legal_basis, description)
SELECT 'prp-hc-demo-01-' || d.data_category, 'hc-demo-01', d.data_category,
       CASE d.data_category WHEN 'communications' THEN 18 WHEN 'guest_profile' THEN 48 ELSE d.retention_months END,
       d.action_after, d.legal_basis, d.description
  FROM privacy__retention_defaults() d
ON CONFLICT (id) DO NOTHING;

-- 10.8 Solicitações do titular (5) e histórico
INSERT INTO privacy_requests (id, property_id, protocol, guest_id, request_type, status, channel, requester_name,
                              requester_email, requester_phone, requester_document, details, received_at, due_at,
                              verification_sent_at, verified_at, completed_at, resolution_notes, verification_expires_at)
VALUES
  ('pr-l112-01', 'hc-demo-01', 'LGPD-DEMO-0001', 'hg-l112-03', 'export', 'open', 'public_form',
   'Juliana Freitas', 'juliana.freitas@outlook.com', '+5521987650103', NULL,
   'Quero uma cópia de todos os meus dados, inclusive reservas e mensagens.',
   now() - interval '3 days', now() - interval '3 days' + interval '15 days',
   now() - interval '3 days', now() - interval '3 days' + interval '40 minutes', NULL, NULL, NULL),
  ('pr-l112-02', 'hc-demo-01', 'LGPD-DEMO-0002', 'hg-l112-09', 'deletion', 'in_progress', 'public_form',
   'Fernanda Carvalho Mendes', 'fernanda.mendes@gmail.com', '+5511987650109', '285.940.327-67',
   'Peço a exclusão dos meus dados e que não me enviem mais mensagens.',
   now() - interval '12 days' - interval '5 hours', now() - interval '12 days' - interval '5 hours' + interval '15 days',
   now() - interval '12 days' - interval '5 hours', now() - interval '12 days', NULL, NULL, NULL),
  ('pr-l112-03', 'hc-demo-01', 'LGPD-DEMO-0003', 'hg-l112-14', 'correction', 'completed', 'email',
   'Gustavo Teixeira Lopes', 'gustavo.lopes@gmail.com', '+5511987650114', NULL,
   'Meu e-mail estava com erro de digitação no cadastro (gustavo.lopez).',
   now() - interval '25 days', now() - interval '25 days' + interval '15 days',
   NULL, now() - interval '25 days', now() - interval '22 days', 'E-mail corrigido e titular avisado por e-mail.', NULL),
  ('pr-l112-04', 'hc-demo-01', 'LGPD-DEMO-0004', NULL, 'consent_withdrawal', 'pending_verification', 'public_form',
   'Carlos Eduardo Ramos', 'carlos.ramos@hotmail.com', NULL, NULL,
   'Não quero mais receber WhatsApp de promoções.',
   now() - interval '5 hours', now() - interval '5 hours' + interval '15 days',
   now() - interval '5 hours', NULL, NULL, NULL, now() - interval '5 hours' + interval '72 hours'),
  ('pr-l112-05', 'hc-demo-01', 'LGPD-DEMO-0005', 'hg-l112-08', 'access', 'open', 'email',
   'Sofia Lindqvist', 'sofia.lindqvist@telia.se', NULL, 'SE8812345',
   'I would like to know which personal data you keep about me and who you share it with.',
   now() - interval '17 days', now() - interval '17 days' + interval '15 days',
   NULL, now() - interval '16 days', NULL, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO privacy_request_events (id, request_id, property_id, action, actor_label, notes, payload, created_at)
VALUES
  ('pre-l112-01', 'pr-l112-01', 'hc-demo-01', 'created', 'Titular', 'Recebida pelo formulário público.', '{"channel":"public_form"}', now() - interval '3 days'),
  ('pre-l112-02', 'pr-l112-01', 'hc-demo-01', 'verification_sent', 'Sistema', 'Link de verificação enviado por e-mail.', '{}', now() - interval '3 days' + interval '1 minute'),
  ('pre-l112-03', 'pr-l112-01', 'hc-demo-01', 'verified', 'Titular', 'E-mail confirmado pelo titular.', '{}', now() - interval '3 days' + interval '40 minutes'),
  ('pre-l112-04', 'pr-l112-01', 'hc-demo-01', 'linked', 'Sistema', 'Vinculada automaticamente pelo e-mail.', '{"guest_id":"hg-l112-03"}', now() - interval '3 days' + interval '40 minutes'),
  ('pre-l112-05', 'pr-l112-02', 'hc-demo-01', 'created', 'Titular', 'Recebida pelo formulário público.', '{"channel":"public_form"}', now() - interval '12 days' - interval '5 hours'),
  ('pre-l112-06', 'pr-l112-02', 'hc-demo-01', 'verification_sent', 'Sistema', 'Link de verificação enviado por e-mail.', '{}', now() - interval '12 days' - interval '5 hours' + interval '1 minute'),
  ('pre-l112-07', 'pr-l112-02', 'hc-demo-01', 'verified', 'Titular', 'E-mail confirmado pelo titular.', '{}', now() - interval '12 days'),
  ('pre-l112-08', 'pr-l112-02', 'hc-demo-01', 'linked', 'Sistema', 'Vinculada automaticamente pelo e-mail.', '{"guest_id":"hg-l112-09"}', now() - interval '12 days'),
  ('pre-l112-09', 'pr-l112-02', 'hc-demo-01', 'status_changed', 'Lucas', 'Conferindo retenção fiscal antes de anonimizar.', '{"from":"open","to":"in_progress"}', now() - interval '10 days'),
  ('pre-l112-10', 'pr-l112-03', 'hc-demo-01', 'created', 'Lucas', 'Registrada pela equipe.', '{"channel":"email"}', now() - interval '25 days'),
  ('pre-l112-11', 'pr-l112-03', 'hc-demo-01', 'verified', 'Lucas', 'Identidade conferida no registro.', '{}', now() - interval '25 days'),
  ('pre-l112-12', 'pr-l112-03', 'hc-demo-01', 'corrected', 'Lucas', 'Campos corrigidos: email.', '{"fields":["email"]}', now() - interval '23 days'),
  ('pre-l112-13', 'pr-l112-03', 'hc-demo-01', 'notified', 'Lucas', 'Resposta enviada ao titular por e-mail.', '{"channel":"email"}', now() - interval '22 days' - interval '10 minutes'),
  ('pre-l112-14', 'pr-l112-03', 'hc-demo-01', 'status_changed', 'Lucas', 'E-mail corrigido e titular avisado por e-mail.', '{"from":"in_progress","to":"completed"}', now() - interval '22 days'),
  ('pre-l112-15', 'pr-l112-04', 'hc-demo-01', 'created', 'Titular', 'Recebida pelo formulário público.', '{"channel":"public_form"}', now() - interval '5 hours'),
  ('pre-l112-16', 'pr-l112-04', 'hc-demo-01', 'verification_sent', 'Sistema', 'Link de verificação enviado por e-mail.', '{}', now() - interval '5 hours' + interval '1 minute'),
  ('pre-l112-17', 'pr-l112-05', 'hc-demo-01', 'created', 'Lucas', 'Recebida em dpo@ e registrada pela equipe.', '{"channel":"email"}', now() - interval '17 days'),
  ('pre-l112-18', 'pr-l112-05', 'hc-demo-01', 'verified', 'Lucas', 'Passaporte conferido com o cadastro.', '{}', now() - interval '16 days')
ON CONFLICT (id) DO NOTHING;

COMMIT;
