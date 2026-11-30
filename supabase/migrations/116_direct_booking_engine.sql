-- Migration 116: Motor de reservas direto (checkout completo) + metabuscadores.
--
-- Paridade com Mews / Cloudbeds / Little Hotelier / Omnibees / HSystem
-- (docs/plans/paridade-concorrentes-2026-11.md · P0 #6 · item 1.7 · §2.2/2.3):
-- o /book/[slug] deixa de ser vitrine e passa a vender — busca, tarifas e
-- planos (reembolsável × não reembolsável, café, pacotes), carrinho com vários
-- quartos, extras, dados do hóspede, políticas visíveis, pagamento (sinal ou
-- total, Pix/cartão via createCharge), confirmação, "gerenciar minha reserva",
-- widget embutível e feeds do Google Hotel Center (Free Booking Links).
--
-- Reaproveita (não recria): room_types, rooms, rate_plans, rates (preço,
-- stop-sell, CTA/CTD, LOS, cota), cancellation_policies, package_deals,
-- promo_codes + promo_code_uses, hotel_guests, reservations,
-- reservation_items, guest_stays, folios, folio_items, payments (046/109),
-- property_integrations (106, kind 'metasearch'), notifications, event_log.
--
-- Tabelas novas
--   booking_engine_settings  configuração do motor por hotel (slug, publicado,
--                            marca, pagamento, hold, taxa, CDC, feed Google).
--   booking_engine_extras    extras/upsell vendidos no checkout.
--   booking_holds            hold temporário de inventário (expira em X min).
--   booking_hold_rooms       quartos segurados por hold (conta na disponibilidade).
--   direct_bookings          reserva do motor (agrupa 1..N reservations, um
--                            quarto por reservation), pagamento, atribuição
--                            (UTM/origem), token secreto de gestão.
--   direct_booking_rooms     vínculo booking → reservations.
--   direct_booking_charges   cobranças (payments.id) do booking.
--   booking_funnel_events    funil de conversão (sessão única por etapa/dia).
--   booking_rate_limits      contadores de janela fixa (anti-abuso).
--
-- Garantias
--   • Disponibilidade por tipo de quarto conta reservas COM e SEM quarto
--     atribuído (tentative/confirmed/checked_in) + holds ativos, contra
--     quartos ativos fora de out_of_order. Hold, checkout e reativação
--     serializam por tipo com pg_advisory_xact_lock('mh_avail:<prop>:<tipo>')
--     — mesma chave de api_v1_reservation_create (111) — e recontam dentro
--     da mesma transação antes de gravar. Sem overbooking concorrente.
--   • Preço sempre calculado no servidor (rates → default_price, pacotes,
--     promo, taxa) e conferido contra o total que o hóspede viu (CDC).
--   • Checkout idempotente por (property_id, idempotency_key).
--   • Reserva nasce 'tentative' com prazo de pagamento; confirma quando as
--     cobranças pagas cobrem o valor devido (sinal ou total). Sem pagamento
--     no prazo, expira e libera o inventário (lazy em toda busca + cron).
--   • Pagamento confirmado chega por gatilho em payments (qualquer caminho:
--     webhook, simulação do gerente, refresh) e também pela função
--     booking_payment_settled(payment_id), exposta ao service role.
--
-- Segurança
--   • RPCs anon (booking_engine_public, booking_search, booking_calendar,
--     booking_track): só hotel com motor publicado (ou membro logado em
--     pré-visualização), só dados públicos (nada de hóspedes, folios ou
--     tarifas internas além do preço de venda), rate limit por IP.
--   • Escrita pública (hold, checkout, gerenciar, lookup) só via rotas de
--     servidor /api/book/** com service role: IP vem do servidor, rate limit
--     por IP/e-mail/token, máximo de holds ativos por IP, hold expira.
--   • Token de gestão (64 hex) nunca legível por anon/authenticated.
--   • Toda RPC confere que o booking/token pertence ao hotel do slug.

BEGIN;

SET LOCAL search_path = public, extensions;

-- ═════════════════════════════════════════════════════════════════════
-- 1. Tabelas
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS booking_engine_settings (
  property_id            text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  slug                   text NOT NULL CHECK (
                           slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'
                           AND slug NOT IN ('checkin', 'survey', 'embed', 'manage', 'api', 'admin', 'new')
                         ),
  published              boolean NOT NULL DEFAULT false,
  headline               text CHECK (headline IS NULL OR length(headline) <= 140),
  about                  text CHECK (about IS NULL OR length(about) <= 1200),
  accent_color           text NOT NULL DEFAULT '#BF5216' CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  logo_url               text CHECK (logo_url IS NULL OR logo_url ~* '^https://[^[:space:]"''<>]+$'),
  cover_url              text CHECK (cover_url IS NULL OR cover_url ~* '^https://[^[:space:]"''<>]+$'),
  payment_mode           text NOT NULL DEFAULT 'choice' CHECK (payment_mode IN ('deposit', 'full', 'choice')),
  deposit_pct            numeric(5,2) NOT NULL DEFAULT 30 CHECK (deposit_pct BETWEEN 10 AND 100),
  payment_methods        text[] NOT NULL DEFAULT ARRAY['pix', 'card']::text[] CHECK (
                           cardinality(payment_methods) BETWEEN 1 AND 2
                           AND payment_methods <@ ARRAY['pix', 'card']::text[]
                         ),
  hold_minutes           integer NOT NULL DEFAULT 15 CHECK (hold_minutes BETWEEN 5 AND 30),
  payment_window_minutes integer NOT NULL DEFAULT 60 CHECK (payment_window_minutes BETWEEN 15 AND 1440),
  max_rooms              integer NOT NULL DEFAULT 4 CHECK (max_rooms BETWEEN 1 AND 8),
  max_nights             integer NOT NULL DEFAULT 30 CHECK (max_nights BETWEEN 1 AND 60),
  max_advance_days       integer NOT NULL DEFAULT 365 CHECK (max_advance_days BETWEEN 30 AND 540),
  min_advance_hours      integer NOT NULL DEFAULT 2 CHECK (min_advance_hours BETWEEN 0 AND 72),
  service_fee_pct        numeric(5,2) NOT NULL DEFAULT 0 CHECK (service_fee_pct BETWEEN 0 AND 20),
  service_fee_label      text NOT NULL DEFAULT 'Taxa de serviço' CHECK (length(service_fee_label) BETWEEN 2 AND 40),
  withdrawal_days        integer NOT NULL DEFAULT 7 CHECK (withdrawal_days BETWEEN 0 AND 30),
  terms_text             text CHECK (terms_text IS NULL OR length(terms_text) <= 4000),
  contact_email          text CHECK (contact_email IS NULL OR contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  contact_phone          text CHECK (contact_phone IS NULL OR length(contact_phone) <= 30),
  ota_commission_pct     numeric(5,2) NOT NULL DEFAULT 15 CHECK (ota_commission_pct BETWEEN 0 AND 40),
  google_feed_enabled    boolean NOT NULL DEFAULT false,
  feed_token             text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_engine_settings_slug ON booking_engine_settings (lower(slug));

DROP TRIGGER IF EXISTS booking_engine_settings_updated_at ON booking_engine_settings;
CREATE TRIGGER booking_engine_settings_updated_at
  BEFORE UPDATE ON booking_engine_settings
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

COMMENT ON TABLE booking_engine_settings IS
  '{"domain":"distribution","label":"Motor de reservas","icon":"Globe","description":"Configuração do motor de reservas direto por hotel: slug público, publicação, marca, pagamento (sinal/total), hold, taxas, CDC e feed do Google Hotel Center."}';

CREATE TABLE IF NOT EXISTS booking_engine_extras (
  id              text PRIMARY KEY DEFAULT 'bx-' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code            text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,24}$'),
  name            text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description     text CHECK (description IS NULL OR length(description) <= 300),
  icon            text NOT NULL DEFAULT 'Sparkles' CHECK (icon ~ '^[A-Za-z0-9]{2,40}$'),
  price           numeric(12,2) NOT NULL CHECK (price >= 0 AND price <= 100000),
  pricing         text NOT NULL DEFAULT 'per_stay'
                    CHECK (pricing IN ('per_stay', 'per_night', 'per_guest', 'per_guest_night')),
  max_qty         integer NOT NULL DEFAULT 1 CHECK (max_qty BETWEEN 1 AND 10),
  only_meal_plans text[] CHECK (only_meal_plans IS NULL OR only_meal_plans <@ ARRAY['ep', 'cp', 'ap', 'map', 'ai']::text[]),
  active          boolean NOT NULL DEFAULT true,
  display_order   integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, code)
);

CREATE INDEX IF NOT EXISTS idx_booking_engine_extras_property ON booking_engine_extras (property_id) WHERE active;

DROP TRIGGER IF EXISTS booking_engine_extras_updated_at ON booking_engine_extras;
CREATE TRIGGER booking_engine_extras_updated_at
  BEFORE UPDATE ON booking_engine_extras
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

COMMENT ON TABLE booking_engine_extras IS
  '{"domain":"distribution","label":"Extras do motor","icon":"Sparkles","description":"Extras e upsell oferecidos no checkout do motor (café avulso, estacionamento, transfer, late check-out)."}';

CREATE TABLE IF NOT EXISTS booking_holds (
  id            text PRIMARY KEY,
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  token         text NOT NULL UNIQUE,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'expired', 'released')),
  check_in      date NOT NULL,
  check_out     date NOT NULL,
  request       jsonb NOT NULL,
  quote         jsonb NOT NULL,
  total_amount  numeric(14,2) NOT NULL,
  session_id    text,
  ip_hash       text,
  user_agent    text,
  attribution   jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at    timestamptz NOT NULL,
  booking_id    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);

CREATE INDEX IF NOT EXISTS idx_booking_holds_active  ON booking_holds (property_id, expires_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_booking_holds_ip      ON booking_holds (ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_booking_holds_session ON booking_holds (property_id, session_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS booking_hold_rooms (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hold_id       text NOT NULL REFERENCES booking_holds(id) ON DELETE CASCADE,
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id  text NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  rate_plan_id  text REFERENCES rate_plans(id) ON DELETE SET NULL,
  check_in      date NOT NULL,
  check_out     date NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_booking_hold_rooms_lookup
  ON booking_hold_rooms (property_id, room_type_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_booking_hold_rooms_hold ON booking_hold_rooms (hold_id);

CREATE TABLE IF NOT EXISTS direct_bookings (
  id                     text PRIMARY KEY,
  property_id            text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code                   text NOT NULL,
  manage_token           text NOT NULL UNIQUE,
  status                 text NOT NULL DEFAULT 'pending_payment'
                           CHECK (status IN ('pending_payment', 'confirmed', 'cancelled', 'expired')),
  primary_reservation_id text REFERENCES reservations(id) ON DELETE SET NULL,
  primary_folio_id       text REFERENCES folios(id) ON DELETE SET NULL,
  hold_id                text,
  session_id             text,
  guest_id               text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  guest_name             text NOT NULL,
  guest_email            text NOT NULL,
  guest_phone            text,
  check_in               date NOT NULL,
  check_out              date NOT NULL,
  nights                 integer NOT NULL CHECK (nights > 0),
  rooms_count            integer NOT NULL CHECK (rooms_count > 0),
  adults                 integer NOT NULL DEFAULT 1,
  children               integer NOT NULL DEFAULT 0,
  currency               text NOT NULL DEFAULT 'BRL',
  rooms_amount           numeric(14,2) NOT NULL DEFAULT 0,
  extras_amount          numeric(14,2) NOT NULL DEFAULT 0,
  discount_amount        numeric(14,2) NOT NULL DEFAULT 0,
  fee_amount             numeric(14,2) NOT NULL DEFAULT 0,
  total_amount           numeric(14,2) NOT NULL DEFAULT 0,
  payment_option         text NOT NULL CHECK (payment_option IN ('deposit', 'full')),
  payment_method         text NOT NULL CHECK (payment_method IN ('pix', 'card')),
  amount_due_now         numeric(14,2) NOT NULL,
  amount_paid            numeric(14,2) NOT NULL DEFAULT 0,
  refunded_amount        numeric(14,2) NOT NULL DEFAULT 0,
  payment_deadline       timestamptz,
  promo_code_id          text REFERENCES promo_codes(id) ON DELETE SET NULL,
  quote                  jsonb NOT NULL,
  attribution            jsonb NOT NULL DEFAULT '{}'::jsonb,
  source                 text NOT NULL DEFAULT 'direct',
  idempotency_key        text NOT NULL,
  ip_hash                text,
  user_agent             text,
  terms_accepted_at      timestamptz NOT NULL,
  marketing_opt_in       boolean NOT NULL DEFAULT false,
  arrival_time           time,
  special_requests       text,
  confirmed_at           timestamptz,
  cancelled_at           timestamptz,
  cancelled_by           text CHECK (cancelled_by IS NULL OR cancelled_by IN ('guest', 'hotel', 'system')),
  cancel_reason          text,
  cancel_fee             numeric(14,2),
  needs_refund           boolean NOT NULL DEFAULT false,
  notified               jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, idempotency_key),
  CHECK (check_out > check_in)
);

CREATE INDEX IF NOT EXISTS idx_direct_bookings_property_created ON direct_bookings (property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_direct_bookings_pending ON direct_bookings (payment_deadline) WHERE status = 'pending_payment';
CREATE INDEX IF NOT EXISTS idx_direct_bookings_code ON direct_bookings (property_id, upper(code));
CREATE INDEX IF NOT EXISTS idx_direct_bookings_email ON direct_bookings (property_id, lower(guest_email));

DROP TRIGGER IF EXISTS direct_bookings_updated_at ON direct_bookings;
CREATE TRIGGER direct_bookings_updated_at
  BEFORE UPDATE ON direct_bookings
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

COMMENT ON TABLE direct_bookings IS
  '{"domain":"distribution","label":"Reservas diretas","icon":"Globe","description":"Reservas feitas no motor do hotel: quartos, pagamento (sinal/total), atribuição de origem (UTM, Google, Instagram, widget) e gestão pelo hóspede."}';

CREATE TABLE IF NOT EXISTS direct_booking_rooms (
  booking_id      text NOT NULL REFERENCES direct_bookings(id) ON DELETE CASCADE,
  reservation_id  text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  position        integer NOT NULL DEFAULT 1,
  line_total      numeric(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (booking_id, reservation_id)
);

CREATE INDEX IF NOT EXISTS idx_direct_booking_rooms_reservation ON direct_booking_rooms (reservation_id);

CREATE TABLE IF NOT EXISTS direct_booking_charges (
  payment_id   text PRIMARY KEY,
  booking_id   text NOT NULL REFERENCES direct_bookings(id) ON DELETE CASCADE,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('deposit', 'full', 'balance')),
  amount       numeric(14,2) NOT NULL CHECK (amount > 0),
  method       text NOT NULL CHECK (method IN ('pix', 'card')),
  status       text NOT NULL DEFAULT 'pending',
  simulated    boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_direct_booking_charges_booking ON direct_booking_charges (booking_id, created_at);

CREATE TABLE IF NOT EXISTS booking_funnel_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  session_id   text NOT NULL,
  step         text NOT NULL CHECK (step IN ('view', 'search', 'select', 'hold', 'checkout', 'paid')),
  day          date NOT NULL DEFAULT CURRENT_DATE,
  source       text,
  ip_hash      text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, session_id, step, day)
);

CREATE INDEX IF NOT EXISTS idx_booking_funnel_property_day ON booking_funnel_events (property_id, day, step);

CREATE TABLE IF NOT EXISTS booking_rate_limits (
  bucket        text NOT NULL,
  window_start  timestamptz NOT NULL,
  hits          integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

-- ─── RLS e privilégios ────────────────────────────────────────────────
ALTER TABLE booking_engine_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_engine_extras   ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_holds           ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_hold_rooms      ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_bookings         ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_booking_rooms    ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_booking_charges  ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_funnel_events   ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_rate_limits     ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON booking_engine_settings, booking_engine_extras, booking_holds, booking_hold_rooms,
              direct_bookings, direct_booking_rooms, direct_booking_charges,
              booking_funnel_events, booking_rate_limits
  FROM anon, authenticated;
GRANT ALL ON booking_engine_settings, booking_engine_extras, booking_holds, booking_hold_rooms,
             direct_bookings, direct_booking_rooms, direct_booking_charges,
             booking_funnel_events, booking_rate_limits
  TO service_role;

-- Leitura por membros do hotel (escrita só via RPC). Segredos fora:
-- feed_token (settings), manage_token / ip_hash / user_agent (bookings).
GRANT SELECT (property_id, slug, published, headline, about, accent_color, logo_url, cover_url,
              payment_mode, deposit_pct, payment_methods, hold_minutes, payment_window_minutes,
              max_rooms, max_nights, max_advance_days, min_advance_hours, service_fee_pct,
              service_fee_label, withdrawal_days, terms_text, contact_email, contact_phone,
              ota_commission_pct, google_feed_enabled, created_at, updated_at)
  ON booking_engine_settings TO authenticated;
GRANT SELECT ON booking_engine_extras TO authenticated;
GRANT SELECT (id, property_id, code, status, primary_reservation_id, primary_folio_id, guest_id,
              guest_name, guest_email, guest_phone, check_in, check_out, nights, rooms_count, adults,
              children, currency, rooms_amount, extras_amount, discount_amount, fee_amount, total_amount,
              payment_option, payment_method, amount_due_now, amount_paid, refunded_amount,
              payment_deadline, promo_code_id, attribution, source, marketing_opt_in, arrival_time,
              special_requests, confirmed_at, cancelled_at, cancelled_by, cancel_reason, cancel_fee,
              needs_refund, created_at, updated_at)
  ON direct_bookings TO authenticated;
GRANT SELECT ON direct_booking_rooms, direct_booking_charges TO authenticated;

DROP POLICY IF EXISTS booking_engine_settings_read ON booking_engine_settings;
CREATE POLICY booking_engine_settings_read ON booking_engine_settings
  FOR SELECT TO authenticated USING (property_id IN (SELECT user_property_ids()));

DROP POLICY IF EXISTS booking_engine_extras_read ON booking_engine_extras;
CREATE POLICY booking_engine_extras_read ON booking_engine_extras
  FOR SELECT TO authenticated USING (property_id IN (SELECT user_property_ids()));

DROP POLICY IF EXISTS direct_bookings_read ON direct_bookings;
CREATE POLICY direct_bookings_read ON direct_bookings
  FOR SELECT TO authenticated USING (property_id IN (SELECT user_property_ids()));

DROP POLICY IF EXISTS direct_booking_rooms_read ON direct_booking_rooms;
CREATE POLICY direct_booking_rooms_read ON direct_booking_rooms
  FOR SELECT TO authenticated USING (property_id IN (SELECT user_property_ids()));

DROP POLICY IF EXISTS direct_booking_charges_read ON direct_booking_charges;
CREATE POLICY direct_booking_charges_read ON direct_booking_charges
  FOR SELECT TO authenticated USING (property_id IN (SELECT user_property_ids()));

-- ═════════════════════════════════════════════════════════════════════
-- 2. Helpers internos (_book_*) — ninguém fora do banco chama
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION _book_new_id(p_prefix text)
RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT p_prefix || replace(gen_random_uuid()::text, '-', '')
$$;

-- Token secreto de 64 hex (2 × uuid v4 = 244 bits aleatórios).
CREATE OR REPLACE FUNCTION _book_token()
RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

-- Hash para IP/e-mail em chaves de rate limit e auditoria (LGPD: sem IP cru).
CREATE OR REPLACE FUNCTION _book_hash(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN nullif(trim(coalesce(p_value, '')), '') IS NULL THEN NULL
              ELSE encode(sha256(convert_to('mh-book:' || lower(trim(p_value)), 'UTF8')), 'hex') END
$$;

-- IP do cliente quando a RPC é chamada direto pelo PostgREST (anon).
CREATE OR REPLACE FUNCTION _book_request_ip()
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_h  jsonb;
  v_ip text;
BEGIN
  BEGIN
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_h := NULL;
  END;
  IF v_h IS NULL THEN RETURN NULL; END IF;
  v_ip := coalesce(nullif(v_h ->> 'cf-connecting-ip', ''),
                   nullif(trim(split_part(coalesce(v_h ->> 'x-forwarded-for', ''), ',', 1)), ''),
                   nullif(v_h ->> 'x-real-ip', ''));
  RETURN v_ip;
END;
$$;

-- Janela fixa: true = dentro do limite. Bucket NULL (sem IP) não limita.
CREATE OR REPLACE FUNCTION _book_rate_hit(p_bucket text, p_limit integer, p_window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_window timestamptz;
  v_hits   integer;
BEGIN
  IF p_bucket IS NULL THEN RETURN true; END IF;
  v_window := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds);
  INSERT INTO booking_rate_limits (bucket, window_start, hits)
  VALUES (p_bucket, v_window, 1)
  ON CONFLICT (bucket, window_start) DO UPDATE SET hits = booking_rate_limits.hits + 1
  RETURNING hits INTO v_hits;
  RETURN v_hits <= p_limit;
END;
$$;

-- Configuração do motor pelo slug (ou property id, compatível com links antigos).
CREATE OR REPLACE FUNCTION _book_settings(p_slug text)
RETURNS booking_engine_settings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT s.*
    FROM booking_engine_settings s
    JOIN properties p ON p.id = s.property_id AND p.status = 'active'
   WHERE lower(s.slug) = lower(trim(coalesce(p_slug, ''))) OR s.property_id = trim(coalesce(p_slug, ''))
   ORDER BY (lower(s.slug) = lower(trim(coalesce(p_slug, '')))) DESC
   LIMIT 1
$$;

-- Relógio do hotel: fuso, hoje local e horários padrão.
CREATE OR REPLACE FUNCTION _book_clock(
  p_property text,
  OUT tz text, OUT today date, OUT check_in_time time, OUT check_out_time time
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pol jsonb;
BEGIN
  SELECT h.timezone, h.default_check_in_time, h.default_check_out_time
    INTO tz, check_in_time, check_out_time
    FROM hotels h WHERE h.property_id = p_property;
  SELECT p.policies INTO v_pol FROM properties p WHERE p.id = p_property;
  IF check_in_time IS NULL AND coalesce(v_pol ->> 'checkInTime', '') ~ '^\d{2}:\d{2}$' THEN
    check_in_time := (v_pol ->> 'checkInTime')::time;
  END IF;
  IF check_out_time IS NULL AND coalesce(v_pol ->> 'checkOutTime', '') ~ '^\d{2}:\d{2}$' THEN
    check_out_time := (v_pol ->> 'checkOutTime')::time;
  END IF;
  tz := coalesce(tz, 'America/Sao_Paulo');
  check_in_time := coalesce(check_in_time, '15:00'::time);
  check_out_time := coalesce(check_out_time, '11:00'::time);
  today := (now() AT TIME ZONE tz)::date;
END;
$$;

-- Momento do check-in (data + horário padrão no fuso do hotel).
CREATE OR REPLACE FUNCTION _book_check_in_ts(p_property text, p_date date)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT (p_date + c.check_in_time) AT TIME ZONE c.tz FROM _book_clock(p_property) c
$$;

-- Serializa disponibilidade por tipo de quarto (ordem fixa = sem deadlock).
-- Mesma chave usada por api_v1_reservation_create (111).
CREATE OR REPLACE FUNCTION _book_lock_types(p_property text, p_type_ids text[])
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id text;
BEGIN
  FOR v_id IN SELECT DISTINCT t FROM unnest(coalesce(p_type_ids, ARRAY[]::text[])) AS t WHERE t IS NOT NULL ORDER BY t LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('mh_avail:' || p_property || ':' || v_id, 0));
  END LOOP;
END;
$$;

-- Grade de inventário por tipo × dia: quartos vendáveis − reservas ativas
-- (com e sem quarto atribuído) − holds ativos do motor.
-- Convergência com a 114: se pms_inventory_grid existir (bloqueios de
-- quarto por data, holds de grupo/evento e kill switch), ela é a base e o
-- motor só desconta os próprios holds. Sem ela, grade própria equivalente.
CREATE OR REPLACE FUNCTION _book_inventory_grid(
  p_property     text,
  p_from         date,
  p_to           date,
  p_exclude_hold text DEFAULT NULL
)
RETURNS TABLE (room_type_id text, d date, total integer, booked integer, held integer, available integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_pms boolean := false;
BEGIN
  IF to_regprocedure('public.pms_inventory_grid(text,date,date)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT count(*) FROM (SELECT g.room_type_id, g.d, g.total, g.booked, g.held, g.available, g.kill_switch
                                       FROM pms_inventory_grid($1, $2, $2) g LIMIT 0) x'
        USING p_property, p_from;
      v_pms := true;
    EXCEPTION WHEN OTHERS THEN
      v_pms := false;
    END;
  END IF;

  IF v_pms THEN
    RETURN QUERY EXECUTE $q$
      SELECT g.room_type_id::text, g.d::date, g.total::int, g.booked::int,
             (g.held + coalesce(hh.n, 0))::int,
             (CASE WHEN g.kill_switch THEN 0 ELSE greatest(g.available - coalesce(hh.n, 0), 0) END)::int
        FROM pms_inventory_grid($1, $2, $3) g
        LEFT JOIN LATERAL (
          SELECT count(*) AS n
            FROM booking_hold_rooms hr
            JOIN booking_holds h ON h.id = hr.hold_id
           WHERE hr.property_id = $1
             AND hr.room_type_id = g.room_type_id
             AND hr.check_in <= g.d AND hr.check_out > g.d
             AND h.status = 'active' AND h.expires_at > now()
             AND h.id IS DISTINCT FROM $4
        ) hh ON true
    $q$ USING p_property, p_from, p_to, p_exclude_hold;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT t.id,
         dd.d::date,
         coalesce(inv.total, 0)::int,
         coalesce(b.n, 0)::int,
         coalesce(hh.n, 0)::int,
         greatest(coalesce(inv.total, 0) - coalesce(b.n, 0) - coalesce(hh.n, 0), 0)::int
    FROM room_types t
   CROSS JOIN generate_series(p_from, p_to, interval '1 day') AS dd(d)
    LEFT JOIN (
      SELECT r.room_type_id AS type_id, count(*) AS total
        FROM rooms r
       WHERE r.property_id = p_property AND r.active AND r.status <> 'out_of_order'
       GROUP BY r.room_type_id
    ) inv ON inv.type_id = t.id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n
        FROM reservation_items ri
        JOIN reservations rs ON rs.id = ri.reservation_id
       WHERE ri.property_id = p_property
         AND ri.room_type_id = t.id
         AND ri.check_in_date <= dd.d::date AND ri.check_out_date > dd.d::date
         AND ri.status IN ('pending', 'assigned', 'in_house')
         AND rs.status IN ('tentative', 'confirmed', 'checked_in')
    ) b ON true
    LEFT JOIN LATERAL (
      SELECT count(*) AS n
        FROM booking_hold_rooms hr
        JOIN booking_holds h ON h.id = hr.hold_id
       WHERE hr.property_id = p_property
         AND hr.room_type_id = t.id
         AND hr.check_in <= dd.d::date AND hr.check_out > dd.d::date
         AND h.status = 'active' AND h.expires_at > now()
         AND h.id IS DISTINCT FROM p_exclude_hold
    ) hh ON true
   WHERE t.property_id = p_property AND t.active;
END;
$$;

-- Formatação pt-BR para textos gerados no banco (avisos, folio).
CREATE OR REPLACE FUNCTION _book_brl(p_value numeric)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'R$ ' || translate(to_char(round(coalesce(p_value, 0), 2), 'FM999,999,990.00'), ',.', '.,')
$$;

CREATE OR REPLACE FUNCTION _book_pct(p_value numeric)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(rtrim(rtrim(round(coalesce(p_value, 0), 2)::text, '0'), '.'), '.', ',')
$$;

-- Atribuição: whitelist de chaves, tamanho limitado e origem classificada.
CREATE OR REPLACE FUNCTION _book_attribution(p_attr jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_in   jsonb := CASE WHEN jsonb_typeof(p_attr) = 'object' THEN p_attr ELSE '{}'::jsonb END;
  v_out  jsonb := '{}'::jsonb;
  v_key  text;
  v_val  text;
  v_src  text;
  v_med  text;
  v_ref  text;
  v_source text;
BEGIN
  FOREACH v_key IN ARRAY ARRAY['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
                               'referrer', 'landing', 'embed_host', 'device'] LOOP
    v_val := left(regexp_replace(coalesce(v_in ->> v_key, ''), '[[:cntrl:]<>"]', '', 'g'), 120);
    IF v_val <> '' THEN v_out := v_out || jsonb_build_object(v_key, v_val); END IF;
  END LOOP;
  IF coalesce(v_in ->> 'gclid', '') <> '' THEN v_out := v_out || '{"gclid": true}'::jsonb; END IF;
  IF coalesce(v_in ->> 'fbclid', '') <> '' THEN v_out := v_out || '{"fbclid": true}'::jsonb; END IF;

  v_src := lower(coalesce(v_out ->> 'utm_source', ''));
  v_med := lower(coalesce(v_out ->> 'utm_medium', ''));
  v_ref := lower(coalesce(v_out ->> 'referrer', ''));

  v_source := CASE
    WHEN v_med IN ('free_booking_link', 'fbl', 'metasearch', 'hotel_ads', 'hotel_center')
      OR (v_src IN ('google', 'google_hotels') AND v_med LIKE '%hotel%') THEN 'google_hotels'
    WHEN v_out ? 'gclid' OR (v_src = 'google' AND v_med IN ('cpc', 'ppc', 'paid')) THEN 'google_ads'
    WHEN v_src IN ('instagram', 'ig') OR v_ref LIKE '%instagram.%' THEN 'instagram'
    WHEN v_src IN ('facebook', 'fb', 'meta') OR v_out ? 'fbclid' OR v_ref LIKE '%facebook.%' THEN 'facebook'
    WHEN v_med = 'widget' OR v_out ? 'embed_host' THEN 'site_widget'
    WHEN v_src IN ('whatsapp', 'wa') OR v_med = 'whatsapp' OR v_ref LIKE '%whatsapp.%' THEN 'whatsapp'
    WHEN v_med IN ('email', 'e-mail', 'newsletter') OR v_src IN ('newsletter', 'email') THEN 'email'
    WHEN v_src IN ('mcp', 'chatgpt', 'claude', 'gemini', 'perplexity', 'copilot') OR v_med = 'ai_assistant' THEN 'ai_assistant'
    WHEN v_src = 'google' OR v_ref ~ '(^|\.)google\.' THEN 'google_organic'
    WHEN v_src <> '' THEN left(regexp_replace(v_src, '[^a-z0-9_-]', '', 'g'), 30)
    ELSE 'direct'
  END;
  IF v_source = '' THEN v_source := 'direct'; END IF;
  RETURN v_out || jsonb_build_object('source', v_source);
END;
$$;

-- Funil: uma linha por (hotel, sessão, etapa, dia). Nunca derruba a operação.
CREATE OR REPLACE FUNCTION _book_funnel(p_property text, p_session text, p_step text, p_source text, p_ip_hash text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_session IS NULL OR p_session !~ '^[A-Za-z0-9_-]{8,64}$' THEN RETURN; END IF;
  INSERT INTO booking_funnel_events (property_id, session_id, step, day, source, ip_hash)
  VALUES (p_property, p_session, p_step, CURRENT_DATE, nullif(left(coalesce(p_source, ''), 30), ''), p_ip_hash)
  ON CONFLICT (property_id, session_id, step, day) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

-- Notificação interna para a equipe do hotel.
CREATE OR REPLACE FUNCTION _book_notify(
  p_property text, p_title text, p_message text, p_priority text DEFAULT 'normal', p_icon text DEFAULT 'Globe'
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
  VALUES (_book_new_id('ntf-book-'), p_property, 'direct_booking', left(p_title, 140), left(p_message, 500),
          ARRAY['owner', 'manager'], '/manager/direct-booking', p_priority::notification_priority, p_icon);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

-- Política de cancelamento aplicável a um plano, materializada para a estadia.
CREATE OR REPLACE FUNCTION _book_policy(p_property text, p_rate_plan_id text, p_check_in date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rp         rate_plans%ROWTYPE;
  v_cp         cancellation_policies%ROWTYPE;
  v_found      boolean := false;
  v_refundable boolean;
  v_free       integer;
  v_late       numeric;
  v_noshow     numeric;
  v_name       text;
  v_code       text;
  v_desc       text;
  v_ts         timestamptz := _book_check_in_ts(p_property, p_check_in);
BEGIN
  SELECT * INTO v_rp FROM rate_plans WHERE id = p_rate_plan_id AND property_id = p_property;
  IF v_rp.cancellation_policy_id IS NOT NULL THEN
    SELECT * INTO v_cp FROM cancellation_policies
     WHERE id = v_rp.cancellation_policy_id AND property_id = p_property AND active;
    v_found := FOUND;
  END IF;
  IF NOT v_found THEN
    SELECT * INTO v_cp FROM cancellation_policies
     WHERE property_id = p_property AND is_default AND active
     LIMIT 1;
    v_found := FOUND;
  END IF;

  IF v_found THEN
    v_free := v_cp.free_until_hours; v_late := v_cp.late_cancel_fee_pct; v_noshow := v_cp.no_show_fee_pct;
    v_name := v_cp.name; v_code := v_cp.code; v_desc := v_cp.description;
  ELSE
    v_free := 48; v_late := 100; v_noshow := 100; v_code := 'STD'; v_name := 'Flexível';
    v_desc := 'Cancelamento gratuito até 48 horas antes do check-in.';
  END IF;

  v_refundable := coalesce(v_rp.refundable, true) AND NOT (v_free = 0 AND v_late >= 100);
  IF NOT v_refundable THEN
    RETURN jsonb_build_object(
      'code', CASE WHEN coalesce(v_rp.refundable, true) THEN v_code ELSE 'NRF' END,
      'name', 'Não reembolsável',
      'description', 'Tarifa promocional: o valor pago não é devolvido em caso de cancelamento ou não comparecimento.',
      'refundable', false,
      'free_until_hours', NULL,
      'free_until', NULL,
      'late_cancel_fee_pct', 100,
      'no_show_fee_pct', greatest(coalesce(v_noshow, 100), 100)
    );
  END IF;

  RETURN jsonb_build_object(
    'code', v_code,
    'name', v_name,
    'description', v_desc,
    'refundable', true,
    'free_until_hours', v_free,
    'free_until', v_ts - make_interval(hours => v_free),
    'late_cancel_fee_pct', v_late,
    'no_show_fee_pct', v_noshow
  );
END;
$$;

-- Validação de estadia comum a busca, hold e checkout. NULL = válida.
CREATE OR REPLACE FUNCTION _book_validate_stay(
  p_settings booking_engine_settings, p_check_in date, p_check_out date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clock record;
BEGIN
  IF p_check_in IS NULL OR p_check_out IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_dates');
  END IF;
  SELECT * INTO v_clock FROM _book_clock(p_settings.property_id);
  IF p_check_out <= p_check_in THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_dates');
  END IF;
  IF p_check_in < v_clock.today THEN
    RETURN jsonb_build_object('ok', false, 'error', 'check_in_in_past');
  END IF;
  IF p_settings.min_advance_hours > 0
     AND (p_check_in + v_clock.check_in_time) AT TIME ZONE v_clock.tz < now() + make_interval(hours => p_settings.min_advance_hours) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_late_today', 'value', p_settings.min_advance_hours);
  END IF;
  IF p_check_in > v_clock.today + p_settings.max_advance_days THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_far_in_advance', 'value', p_settings.max_advance_days);
  END IF;
  IF p_check_out - p_check_in > p_settings.max_nights THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stay_too_long', 'value', p_settings.max_nights);
  END IF;
  RETURN NULL;
END;
$$;

-- Oferta de um tipo × plano para a estadia: preço noite a noite e
-- restrições (stop-sell, CTA/CTD, LOS, antecedência, validade, cota, ocupação).
CREATE OR REPLACE FUNCTION _book_offer(
  p_property     text,
  p_room_type_id text,
  p_rate_plan_id text,
  p_check_in     date,
  p_check_out    date,
  p_adults       integer,
  p_children     integer,
  p_today        date,
  p_available    integer,
  p_exclude_hold text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rt      room_types%ROWTYPE;
  v_rp      rate_plans%ROWTYPE;
  v_nights  integer := p_check_out - p_check_in;
  v_d       date;
  v_rate    rates%ROWTYPE;
  v_price   numeric;
  v_sub     numeric := 0;
  v_nightly jsonb := '[]'::jsonb;
  v_min_los integer;
  v_max_los integer;
  v_ctd     boolean;
  v_used    integer;
  v_alloc   integer;
  v_avail   integer := coalesce(p_available, 0);
  v_reason  text;
  v_value   integer;
BEGIN
  SELECT * INTO v_rt FROM room_types WHERE id = p_room_type_id AND property_id = p_property AND active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'room_type_unavailable'); END IF;
  SELECT * INTO v_rp FROM rate_plans WHERE id = p_rate_plan_id AND property_id = p_property AND active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'rate_plan_unavailable'); END IF;

  IF p_adults > v_rt.max_adults OR p_children > v_rt.max_children OR p_adults + p_children > v_rt.max_occupancy THEN
    v_reason := 'occupancy'; v_value := v_rt.max_occupancy;
  ELSIF (v_rp.valid_from IS NOT NULL AND p_check_in < v_rp.valid_from)
     OR (v_rp.valid_to IS NOT NULL AND p_check_out - 1 > v_rp.valid_to) THEN
    v_reason := 'plan_not_valid';
  ELSIF p_check_in - p_today < v_rp.advance_purchase_days THEN
    v_reason := 'advance_purchase'; v_value := v_rp.advance_purchase_days;
  ELSIF v_rp.max_advance_purchase_days IS NOT NULL AND p_check_in - p_today > v_rp.max_advance_purchase_days THEN
    v_reason := 'too_far'; v_value := v_rp.max_advance_purchase_days;
  END IF;

  v_min_los := v_rp.min_los;
  v_max_los := v_rp.max_los;

  v_d := p_check_in;
  WHILE v_d < p_check_out LOOP
    v_rate := NULL;
    SELECT * INTO v_rate FROM rates
     WHERE rate_plan_id = v_rp.id AND room_type_id = v_rt.id AND date = v_d;

    IF v_reason IS NULL AND coalesce(v_rate.stop_sell, false) THEN
      v_reason := 'stop_sell';
    END IF;
    IF v_d = p_check_in THEN
      IF v_reason IS NULL AND coalesce(v_rate.closed_to_arrival, false) THEN
        v_reason := 'closed_to_arrival';
      END IF;
      v_min_los := greatest(v_min_los, coalesce(v_rate.min_los_override, v_min_los));
      v_max_los := coalesce(v_rate.max_los_override, v_max_los);
    END IF;

    v_price := coalesce(v_rate.price, v_rt.default_price);
    IF v_price IS NULL THEN
      IF v_reason IS NULL THEN v_reason := 'no_rate'; END IF;
      v_price := 0;
    END IF;

    IF v_rate.allotment IS NOT NULL THEN
      SELECT count(*)::int INTO v_used
        FROM reservation_items ri JOIN reservations rs ON rs.id = ri.reservation_id
       WHERE ri.property_id = p_property AND ri.room_type_id = v_rt.id AND ri.rate_plan_id = v_rp.id
         AND ri.check_in_date <= v_d AND ri.check_out_date > v_d
         AND ri.status IN ('pending', 'assigned', 'in_house')
         AND rs.status IN ('tentative', 'confirmed', 'checked_in');
      v_used := v_used + (
        SELECT count(*)::int
          FROM booking_hold_rooms hr JOIN booking_holds h ON h.id = hr.hold_id
         WHERE hr.property_id = p_property AND hr.room_type_id = v_rt.id AND hr.rate_plan_id = v_rp.id
           AND hr.check_in <= v_d AND hr.check_out > v_d
           AND h.status = 'active' AND h.expires_at > now()
           AND h.id IS DISTINCT FROM p_exclude_hold);
      v_alloc := least(coalesce(v_alloc, v_rate.allotment - v_used), v_rate.allotment - v_used);
    END IF;

    v_nightly := v_nightly || jsonb_build_array(jsonb_build_object('date', v_d, 'price', round(v_price, 2)));
    v_sub := v_sub + round(v_price, 2);
    v_d := v_d + 1;
  END LOOP;

  SELECT closed_to_departure INTO v_ctd FROM rates
   WHERE rate_plan_id = v_rp.id AND room_type_id = v_rt.id AND date = p_check_out;
  IF v_reason IS NULL AND coalesce(v_ctd, false) THEN
    v_reason := 'closed_to_departure';
  END IF;
  IF v_reason IS NULL AND v_nights < v_min_los THEN
    v_reason := 'min_los'; v_value := v_min_los;
  END IF;
  IF v_reason IS NULL AND v_max_los IS NOT NULL AND v_nights > v_max_los THEN
    v_reason := 'max_los'; v_value := v_max_los;
  END IF;

  IF v_alloc IS NOT NULL THEN
    v_avail := least(v_avail, greatest(v_alloc, 0));
  END IF;
  IF v_reason IS NULL AND v_avail <= 0 THEN
    v_reason := 'sold_out';
  END IF;

  RETURN jsonb_build_object(
    'ok', v_reason IS NULL,
    'reason', v_reason,
    'reason_value', v_value,
    'room_type_id', v_rt.id,
    'rate_plan_id', v_rp.id,
    'available', greatest(v_avail, 0),
    'nights', v_nights,
    'nightly', v_nightly,
    'subtotal', round(v_sub, 2),
    'min_los', v_min_los
  );
END;
$$;

-- Desconto de pacote sobre as diárias (percent, fixo ou "fique N, pague M").
CREATE OR REPLACE FUNCTION _book_package_discount(p_type text, p_value numeric, p_nightly jsonb, p_subtotal numeric)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_n    integer;
  v_disc numeric := 0;
BEGIN
  IF p_type = 'percent' THEN
    v_disc := round(p_subtotal * least(p_value, 100) / 100, 2);
  ELSIF p_type = 'fixed' THEN
    v_disc := least(p_value, p_subtotal);
  ELSIF p_type = 'free_nights' THEN
    v_n := least(floor(p_value)::int, jsonb_array_length(p_nightly) - 1);
    IF v_n > 0 THEN
      SELECT coalesce(sum(price), 0) INTO v_disc
        FROM (SELECT (e ->> 'price')::numeric AS price
                FROM jsonb_array_elements(p_nightly) e
               ORDER BY 1 ASC LIMIT v_n) s;
    END IF;
  END IF;
  RETURN greatest(round(coalesce(v_disc, 0), 2), 0);
END;
$$;

-- Código digitado pelo hóspede: promo_codes (canal direto) ou pacote manual.
CREATE OR REPLACE FUNCTION _book_promo(p_property text, p_code text, p_check_in date, p_nights integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_code text := nullif(upper(trim(coalesce(p_code, ''))), '');
  v_p    promo_codes%ROWTYPE;
  v_pkg  package_deals%ROWTYPE;
BEGIN
  IF v_code IS NULL THEN RETURN NULL; END IF;
  IF length(v_code) > 40 THEN
    RETURN jsonb_build_object('ok', false, 'code', left(v_code, 40), 'reason', 'not_found');
  END IF;

  SELECT * INTO v_p FROM promo_codes WHERE property_id = p_property AND upper(code) = v_code AND active;
  IF NOT FOUND THEN
    SELECT * INTO v_pkg FROM package_deals
     WHERE property_id = p_property AND upper(code) = v_code AND active AND NOT auto_apply
     LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'kind', 'package', 'code', v_code, 'package_id', v_pkg.id, 'name', v_pkg.name);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', 'not_found');
  END IF;

  IF v_p.applicable_channels IS NOT NULL
     AND NOT ('direct' = ANY (v_p.applicable_channels) OR 'motor' = ANY (v_p.applicable_channels)) THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', 'channel');
  END IF;
  IF v_p.valid_from IS NOT NULL AND p_check_in < v_p.valid_from THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', 'not_yet_valid', 'value', v_p.valid_from);
  END IF;
  IF v_p.valid_to IS NOT NULL AND p_check_in > v_p.valid_to THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', 'expired', 'value', v_p.valid_to);
  END IF;
  IF v_p.max_uses IS NOT NULL AND v_p.current_uses >= v_p.max_uses THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', 'usage_limit');
  END IF;
  IF v_p.min_nights IS NOT NULL AND p_nights < v_p.min_nights THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', 'min_nights', 'value', v_p.min_nights);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'kind', 'promo',
    'id', v_p.id,
    'code', v_code,
    'name', v_p.name,
    'description', v_p.description,
    'discount_type', v_p.discount_type,
    'discount_value', v_p.discount_value,
    'min_total_amount', coalesce(v_p.min_total_amount, 0),
    'rate_plan_ids', to_jsonb(v_p.applicable_rate_plan_ids)
  );
END;
$$;

-- Distribui um desconto pelas noites (proporcional; resto na última).
CREATE OR REPLACE FUNCTION _book_spread_discount(p_nightly jsonb, p_discount numeric)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_total numeric;
  v_n     integer := jsonb_array_length(p_nightly);
  v_out   jsonb := '[]'::jsonb;
  v_acc   numeric := 0;
  v_i     integer := 0;
  v_e     jsonb;
  v_p     numeric;
  v_d     numeric;
BEGIN
  SELECT coalesce(sum((e ->> 'price')::numeric), 0) INTO v_total FROM jsonb_array_elements(p_nightly) e;
  FOR v_e IN SELECT * FROM jsonb_array_elements(p_nightly) LOOP
    v_i := v_i + 1;
    v_p := (v_e ->> 'price')::numeric;
    IF coalesce(p_discount, 0) <= 0 OR v_total <= 0 THEN
      v_d := 0;
    ELSIF v_i = v_n THEN
      v_d := round(p_discount - v_acc, 2);
    ELSE
      v_d := round(p_discount * v_p / v_total, 2);
    END IF;
    v_acc := v_acc + v_d;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'date', v_e ->> 'date', 'gross', v_p, 'discount', v_d, 'price', round(v_p - v_d, 2)));
  END LOOP;
  RETURN v_out;
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 3. Cotação autoritativa (carrinho multi-quarto + extras + promo + taxa)
-- ═════════════════════════════════════════════════════════════════════
-- p_req: { check_in, check_out, promo_code,
--          rooms:  [{ room_type_id, rate_plan_id, package_id?, adults, children }],
--          extras: [{ id, qty }] }
-- p_skip_checks: só para seeds (precifica sem validar data/inventário).
CREATE OR REPLACE FUNCTION _book_quote(
  p_property     text,
  p_req          jsonb,
  p_exclude_hold text DEFAULT NULL,
  p_skip_checks  boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s            booking_engine_settings%ROWTYPE;
  v_clock        record;
  v_check_in     date;
  v_check_out    date;
  v_nights       integer;
  v_err          jsonb;
  v_rooms        jsonb := CASE WHEN jsonb_typeof(p_req -> 'rooms') = 'array' THEN p_req -> 'rooms' ELSE '[]'::jsonb END;
  v_extras_req   jsonb := CASE WHEN jsonb_typeof(p_req -> 'extras') = 'array' THEN p_req -> 'extras' ELSE '[]'::jsonb END;
  v_promo_code   text := nullif(upper(trim(coalesce(p_req ->> 'promo_code', ''))), '');
  v_avail        jsonb := '{}'::jsonb;
  v_cnt_type     jsonb := '{}'::jsonb;
  v_cnt_plan     jsonb := '{}'::jsonb;
  v_room         jsonb;
  v_i            integer := 0;
  v_rt_id        text;
  v_rp_id        text;
  v_pkg_id       text;
  v_adults       integer;
  v_children     integer;
  v_offer        jsonb;
  v_rt           room_types%ROWTYPE;
  v_rp           rate_plans%ROWTYPE;
  v_pkg          package_deals%ROWTYPE;
  v_pkg_disc     numeric;
  v_lines        jsonb := '[]'::jsonb;
  v_line         jsonb;
  v_promo        jsonb;
  v_promo_status text;
  v_elig_sub     numeric := 0;
  v_promo_total  numeric := 0;
  v_promo_value  numeric;
  v_promo_acc    numeric := 0;
  v_elig_count   integer := 0;
  v_elig_seen    integer := 0;
  v_pd           numeric;
  v_out_lines    jsonb := '[]'::jsonb;
  v_net          numeric;
  v_fee          numeric;
  v_rooms_gross  numeric := 0;
  v_pkg_total    numeric := 0;
  v_rooms_net    numeric := 0;
  v_fee_total    numeric := 0;
  v_guests       integer := 0;
  v_meals        text[] := ARRAY[]::text[];
  v_meal_guests  jsonb := '{}'::jsonb;
  v_x_guests     integer;
  v_x            jsonb;
  v_extra        booking_engine_extras%ROWTYPE;
  v_qty          integer;
  v_mult         integer;
  v_x_amount     numeric;
  v_extras_lines jsonb := '[]'::jsonb;
  v_extras_total numeric := 0;
  v_extras_fee   numeric := 0;
  v_total        numeric;
  v_deposit      numeric;
BEGIN
  SELECT * INTO v_s FROM booking_engine_settings WHERE property_id = p_property;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'engine_not_found'); END IF;
  SELECT * INTO v_clock FROM _book_clock(p_property);

  BEGIN
    v_check_in := (p_req ->> 'check_in')::date;
    v_check_out := (p_req ->> 'check_out')::date;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_dates');
  END;
  IF v_check_in IS NULL OR v_check_out IS NULL OR v_check_out <= v_check_in THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_dates');
  END IF;
  IF NOT p_skip_checks THEN
    v_err := _book_validate_stay(v_s, v_check_in, v_check_out);
    IF v_err IS NOT NULL THEN RETURN v_err; END IF;
  END IF;
  v_nights := v_check_out - v_check_in;

  IF jsonb_array_length(v_rooms) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_cart');
  END IF;
  IF jsonb_array_length(v_rooms) > v_s.max_rooms THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many_rooms', 'value', v_s.max_rooms);
  END IF;

  SELECT coalesce(jsonb_object_agg(g.room_type_id, g.avail), '{}'::jsonb) INTO v_avail
    FROM (SELECT room_type_id, min(available) AS avail
            FROM _book_inventory_grid(p_property, v_check_in, v_check_out - 1, p_exclude_hold)
           GROUP BY room_type_id) g;

  v_promo := _book_promo(p_property, v_promo_code, v_check_in, v_nights);

  FOR v_room IN SELECT * FROM jsonb_array_elements(v_rooms) LOOP
    v_i := v_i + 1;
    v_rt_id := v_room ->> 'room_type_id';
    v_rp_id := v_room ->> 'rate_plan_id';
    v_pkg_id := nullif(v_room ->> 'package_id', '');
    BEGIN
      v_adults := least(greatest(coalesce((v_room ->> 'adults')::int, 2), 1), 10);
      v_children := least(greatest(coalesce((v_room ->> 'children')::int, 0), 0), 8);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_occupancy', 'room_index', v_i);
    END;

    v_offer := _book_offer(p_property, v_rt_id, v_rp_id, v_check_in, v_check_out, v_adults, v_children,
                           CASE WHEN p_skip_checks THEN v_check_in ELSE v_clock.today END,
                           CASE WHEN p_skip_checks THEN 99 ELSE coalesce((v_avail ->> coalesce(v_rt_id, ''))::int, 0) END,
                           p_exclude_hold);
    IF NOT coalesce((v_offer ->> 'ok')::boolean, false)
       AND NOT (p_skip_checks AND v_offer ->> 'reason' NOT IN ('room_type_unavailable', 'rate_plan_unavailable', 'no_rate')) THEN
      RETURN jsonb_build_object('ok', false, 'error', coalesce(v_offer ->> 'reason', 'unavailable'),
                                'value', v_offer -> 'reason_value', 'room_index', v_i, 'room_type_id', v_rt_id);
    END IF;

    v_cnt_type := v_cnt_type || jsonb_build_object(v_rt_id, coalesce((v_cnt_type ->> v_rt_id)::int, 0) + 1);
    IF NOT p_skip_checks AND (v_cnt_type ->> v_rt_id)::int > coalesce((v_avail ->> v_rt_id)::int, 0) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'sold_out', 'room_index', v_i, 'room_type_id', v_rt_id,
                                'value', coalesce((v_avail ->> v_rt_id)::int, 0));
    END IF;
    v_cnt_plan := v_cnt_plan || jsonb_build_object(v_rt_id || '|' || v_rp_id,
                                                   coalesce((v_cnt_plan ->> (v_rt_id || '|' || v_rp_id))::int, 0) + 1);
    IF NOT p_skip_checks AND (v_cnt_plan ->> (v_rt_id || '|' || v_rp_id))::int > (v_offer ->> 'available')::int THEN
      RETURN jsonb_build_object('ok', false, 'error', 'sold_out', 'room_index', v_i, 'room_type_id', v_rt_id,
                                'value', (v_offer ->> 'available')::int);
    END IF;

    SELECT * INTO v_rt FROM room_types WHERE id = v_rt_id;
    SELECT * INTO v_rp FROM rate_plans WHERE id = v_rp_id;

    v_pkg_disc := 0;
    v_pkg := NULL;
    IF v_pkg_id IS NOT NULL THEN
      SELECT * INTO v_pkg FROM package_deals
       WHERE id = v_pkg_id AND property_id = p_property AND active
         AND (p_skip_checks OR (
              v_nights >= min_nights AND (max_nights IS NULL OR v_nights <= max_nights)
              AND (valid_from IS NULL OR v_check_in >= valid_from)
              AND (valid_to IS NULL OR v_check_in <= valid_to)
              AND (auto_apply OR upper(code) = coalesce(v_promo_code, ''))))
         AND (applicable_rate_plan_ids IS NULL OR v_rp_id = ANY (applicable_rate_plan_ids));
      IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'package_unavailable', 'room_index', v_i);
      END IF;
      v_pkg_disc := _book_package_discount(v_pkg.discount_type, v_pkg.discount_value,
                                           v_offer -> 'nightly', (v_offer ->> 'subtotal')::numeric);
    END IF;

    v_guests := v_guests + v_adults + v_children;
    v_meals := v_meals || v_rp.meal_plan;
    v_meal_guests := v_meal_guests || jsonb_build_object(
      v_rp.meal_plan, coalesce((v_meal_guests ->> v_rp.meal_plan)::int, 0) + v_adults + v_children);

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'index', v_i,
      'room_type_id', v_rt.id,
      'room_type_name', v_rt.name,
      'room_type_code', v_rt.code,
      'rate_plan_id', v_rp.id,
      'rate_plan_name', v_rp.name,
      'rate_plan_code', v_rp.code,
      'meal_plan', v_rp.meal_plan,
      'refundable', v_rp.refundable,
      'package_id', v_pkg.id,
      'package_name', v_pkg.name,
      'package_perks', CASE WHEN v_pkg.id IS NULL THEN '[]'::jsonb ELSE to_jsonb(array_remove(ARRAY[
                          CASE WHEN v_pkg.includes_breakfast THEN 'breakfast' END,
                          CASE WHEN v_pkg.includes_parking THEN 'parking' END,
                          CASE WHEN v_pkg.includes_late_checkout THEN 'late_checkout' END], NULL)) END,
      'adults', v_adults,
      'children', v_children,
      'nightly', v_offer -> 'nightly',
      'subtotal', (v_offer ->> 'subtotal')::numeric,
      'package_discount', v_pkg_disc,
      'policy', _book_policy(p_property, v_rp.id, v_check_in)
    ));
  END LOOP;

  -- Promo: não cumulativo com pacote; respeita planos aplicáveis e mínimo.
  IF v_promo IS NOT NULL THEN
    IF NOT (v_promo ->> 'ok')::boolean THEN
      v_promo_status := 'invalid';
    ELSIF v_promo ->> 'kind' = 'package' THEN
      v_promo_status := CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_lines) l
                                           WHERE l ->> 'package_id' = v_promo ->> 'package_id')
                             THEN 'applied' ELSE 'package_available' END;
    ELSE
      SELECT coalesce(sum((l ->> 'subtotal')::numeric), 0), count(*)
        INTO v_elig_sub, v_elig_count
        FROM jsonb_array_elements(v_lines) l
       WHERE l ->> 'package_id' IS NULL
         AND (jsonb_typeof(v_promo -> 'rate_plan_ids') <> 'array'
              OR (v_promo -> 'rate_plan_ids') ? (l ->> 'rate_plan_id'));
      IF v_elig_count = 0 OR v_elig_sub <= 0 THEN
        v_promo_status := 'not_applicable';
      ELSIF v_elig_sub < (v_promo ->> 'min_total_amount')::numeric THEN
        v_promo_status := 'min_total';
      ELSE
        v_promo_status := 'applied';
        v_promo_value := (v_promo ->> 'discount_value')::numeric;
        IF v_promo ->> 'discount_type' = 'fixed' THEN
          v_promo_total := least(v_promo_value, v_elig_sub);
        END IF;
      END IF;
    END IF;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    v_pd := 0;
    IF v_promo_status = 'applied' AND v_promo ->> 'kind' = 'promo'
       AND v_line ->> 'package_id' IS NULL
       AND (jsonb_typeof(v_promo -> 'rate_plan_ids') <> 'array'
            OR (v_promo -> 'rate_plan_ids') ? (v_line ->> 'rate_plan_id')) THEN
      v_elig_seen := v_elig_seen + 1;
      IF v_promo ->> 'discount_type' = 'percent' THEN
        v_pd := round((v_line ->> 'subtotal')::numeric * least(v_promo_value, 100) / 100, 2);
      ELSIF v_elig_seen = v_elig_count THEN
        v_pd := round(v_promo_total - v_promo_acc, 2);
      ELSE
        v_pd := round(v_promo_total * (v_line ->> 'subtotal')::numeric / v_elig_sub, 2);
      END IF;
      v_promo_acc := v_promo_acc + v_pd;
    END IF;
    v_net := (v_line ->> 'subtotal')::numeric - (v_line ->> 'package_discount')::numeric - v_pd;
    v_net := greatest(v_net, 0);
    v_fee := round(v_net * v_s.service_fee_pct / 100, 2);
    v_rooms_gross := v_rooms_gross + (v_line ->> 'subtotal')::numeric;
    v_pkg_total := v_pkg_total + (v_line ->> 'package_discount')::numeric;
    v_rooms_net := v_rooms_net + v_net;
    v_fee_total := v_fee_total + v_fee;
    v_out_lines := v_out_lines || jsonb_build_array(v_line || jsonb_build_object(
      'promo_discount', v_pd,
      'discount', (v_line ->> 'package_discount')::numeric + v_pd,
      'net', v_net,
      'fee', v_fee,
      'total', v_net + v_fee,
      'nightly', _book_spread_discount(v_line -> 'nightly', (v_line ->> 'package_discount')::numeric + v_pd)
    ));
  END LOOP;

  -- Extras
  FOR v_x IN SELECT * FROM jsonb_array_elements(v_extras_req) LOOP
    BEGIN
      v_qty := coalesce((v_x ->> 'qty')::int, 1);
    EXCEPTION WHEN OTHERS THEN
      v_qty := 1;
    END;
    CONTINUE WHEN v_qty <= 0;
    SELECT * INTO v_extra FROM booking_engine_extras
     WHERE id = v_x ->> 'id' AND property_id = p_property AND active;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'extra_unavailable', 'extra_id', v_x ->> 'id');
    END IF;
    IF v_extra.only_meal_plans IS NOT NULL AND NOT (v_meals && v_extra.only_meal_plans) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'extra_not_applicable', 'extra_id', v_extra.id);
    END IF;
    v_qty := least(v_qty, v_extra.max_qty);
    -- Extra restrito a planos (ex.: café avulso só para quem está sem café)
    -- conta apenas os hóspedes dos quartos desses planos.
    IF v_extra.only_meal_plans IS NULL THEN
      v_x_guests := v_guests;
    ELSE
      SELECT coalesce(sum(value::int), 0) INTO v_x_guests
        FROM jsonb_each_text(v_meal_guests) WHERE key = ANY (v_extra.only_meal_plans);
    END IF;
    v_mult := CASE v_extra.pricing
                WHEN 'per_night' THEN v_nights
                WHEN 'per_guest' THEN v_x_guests
                WHEN 'per_guest_night' THEN v_x_guests * v_nights
                ELSE 1 END;
    v_x_amount := round(v_extra.price * v_qty * v_mult, 2);
    v_extras_total := v_extras_total + v_x_amount;
    v_extras_lines := v_extras_lines || jsonb_build_array(jsonb_build_object(
      'id', v_extra.id, 'code', v_extra.code, 'name', v_extra.name, 'icon', v_extra.icon,
      'pricing', v_extra.pricing, 'unit_price', v_extra.price, 'qty', v_qty, 'multiplier', v_mult,
      'amount', v_x_amount));
  END LOOP;

  v_extras_fee := round(v_extras_total * v_s.service_fee_pct / 100, 2);
  v_fee_total := v_fee_total + v_extras_fee;
  v_total := v_rooms_net + v_extras_total + v_fee_total;
  v_deposit := CASE WHEN v_s.deposit_pct >= 100 THEN v_total ELSE round(v_total * v_s.deposit_pct / 100, 2) END;

  RETURN jsonb_build_object(
    'ok', true,
    'check_in', v_check_in,
    'check_out', v_check_out,
    'nights', v_nights,
    'currency', 'BRL',
    'guests', v_guests,
    'rooms', v_out_lines,
    'extras', v_extras_lines,
    'promo', CASE WHEN v_promo IS NULL THEN NULL
                  ELSE (v_promo - 'rate_plan_ids' - 'min_total_amount')
                       || jsonb_build_object('status', v_promo_status,
                                             'min_total_amount', v_promo -> 'min_total_amount',
                                             'discount', round(v_promo_acc, 2)) END,
    'totals', jsonb_build_object(
      'rooms_gross', round(v_rooms_gross, 2),
      'package_discount', round(v_pkg_total, 2),
      'promo_discount', round(v_promo_acc, 2),
      'discount', round(v_pkg_total + v_promo_acc, 2),
      'rooms_net', round(v_rooms_net, 2),
      'extras', round(v_extras_total, 2),
      'extras_fee', v_extras_fee,
      'fee', round(v_fee_total, 2),
      'fee_pct', v_s.service_fee_pct,
      'fee_label', v_s.service_fee_label,
      'total', round(v_total, 2),
      'deposit', v_deposit,
      'deposit_pct', v_s.deposit_pct
    )
  );
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 4. Ciclo de vida interno do booking
-- ═════════════════════════════════════════════════════════════════════

-- Cancela as reservations ativas do booking (sem mexer no folio).
CREATE OR REPLACE FUNCTION _book_cancel_reservations(p_booking_id text, p_reason text, p_actor text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_r  record;
  v_n  integer := 0;
BEGIN
  FOR v_r IN
    SELECT rs.id, rs.property_id
      FROM direct_booking_rooms dr
      JOIN reservations rs ON rs.id = dr.reservation_id
     WHERE dr.booking_id = p_booking_id AND rs.status IN ('tentative', 'confirmed')
     ORDER BY dr.position
       FOR UPDATE OF rs
  LOOP
    UPDATE reservations
       SET status = 'cancelled', cancelled_at = now(), cancelled_reason = left(p_reason, 300)
     WHERE id = v_r.id;
    UPDATE reservation_items SET status = 'cancelled'
     WHERE reservation_id = v_r.id AND status NOT IN ('checked_out', 'cancelled');
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('reservation.cancelled', 'operations', v_r.property_id, NULL, p_actor, 'reservation', v_r.id,
            jsonb_build_object('reason', left(p_reason, 300), 'via', 'booking_engine', 'directBookingId', p_booking_id));
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

-- Anula folios do booking que não têm lançamento nem pagamento.
CREATE OR REPLACE FUNCTION _book_void_empty_folios(p_booking_id text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE folios f SET status = 'voided', updated_at = now()
   WHERE f.reservation_id IN (SELECT reservation_id FROM direct_booking_rooms WHERE booking_id = p_booking_id)
     AND f.status = 'open'
     AND f.total_payments = 0
     AND f.balance = 0
     AND NOT EXISTS (SELECT 1 FROM folio_items fi WHERE fi.folio_id = f.id AND fi.kind IN ('payment', 'refund'));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- Libera um booking sem pagamento (expiração ou cancelamento antes de pagar).
CREATE OR REPLACE FUNCTION _book_release_booking(p_booking_id text, p_status text, p_by text, p_reason text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b direct_bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_b.status NOT IN ('pending_payment') THEN RETURN; END IF;

  PERFORM _book_cancel_reservations(v_b.id, p_reason, CASE WHEN p_by = 'guest' THEN 'guest' ELSE 'system' END);
  PERFORM _book_void_empty_folios(v_b.id);

  UPDATE direct_bookings
     SET status = p_status, cancelled_at = now(), cancelled_by = p_by, cancel_reason = left(p_reason, 300),
         cancel_fee = 0
   WHERE id = v_b.id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('direct_booking.' || p_status, 'platform', v_b.property_id, NULL, p_by, 'direct_booking', v_b.id,
          jsonb_build_object('code', v_b.code, 'reason', left(p_reason, 300), 'total', v_b.total_amount));
END;
$$;

-- Expira holds vencidos e bookings sem pagamento no prazo.
CREATE OR REPLACE FUNCTION _book_expire_stale(p_property text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_holds    integer := 0;
  v_bookings integer := 0;
  v_b        record;
  v_payments text[] := ARRAY[]::text[];
BEGIN
  UPDATE booking_holds SET status = 'expired', updated_at = now()
   WHERE status = 'active' AND expires_at <= now()
     AND (p_property IS NULL OR property_id = p_property);
  GET DIAGNOSTICS v_holds = ROW_COUNT;

  FOR v_b IN
    SELECT id FROM direct_bookings
     WHERE status = 'pending_payment' AND payment_deadline <= now() AND amount_paid <= 0
       AND (p_property IS NULL OR property_id = p_property)
     ORDER BY payment_deadline
     LIMIT 200
       FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM _book_release_booking(v_b.id, 'expired', 'system', 'Pagamento não concluído no prazo.');
    v_bookings := v_bookings + 1;
    v_payments := v_payments || ARRAY(
      SELECT payment_id FROM direct_booking_charges
       WHERE booking_id = v_b.id AND status IN ('pending', 'authorized'));
  END LOOP;

  RETURN jsonb_build_object('holds', v_holds, 'bookings', v_bookings, 'pending_payment_ids', to_jsonb(v_payments));
END;
$$;

-- Lança no folio, uma vez, o que o hóspede comprou além das diárias:
-- extras (folio principal) e taxa de serviço (por quarto). Diárias seguem
-- pelo night audit / check-in (pms_post_missing_nightlies, preço líquido).
CREATE OR REPLACE FUNCTION _book_post_charges(p_booking_id text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b      direct_bookings%ROWTYPE;
  v_line   jsonb;
  v_x      jsonb;
  v_res    record;
  v_folio  text;
  v_amount numeric;
  v_key    text;
  v_posted integer := 0;
  v_label  text;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  v_label := coalesce(v_b.quote -> 'totals' ->> 'fee_label', 'Taxa de serviço');

  -- Taxa por quarto
  FOR v_res IN
    SELECT dr.reservation_id, dr.position,
           (SELECT f.id FROM folios f WHERE f.reservation_id = dr.reservation_id AND f.status = 'open'
             ORDER BY f.opened_at LIMIT 1) AS folio_id
      FROM direct_booking_rooms dr
     WHERE dr.booking_id = p_booking_id
     ORDER BY dr.position
  LOOP
    v_line := v_b.quote -> 'rooms' -> (v_res.position - 1);
    v_amount := coalesce((v_line ->> 'fee')::numeric, 0);
    v_key := 'fee:' || v_res.position;
    IF v_res.folio_id IS NOT NULL AND v_amount > 0 AND NOT EXISTS (
      SELECT 1 FROM folio_items WHERE folio_id = v_res.folio_id
         AND metadata ->> 'direct_booking_id' = p_booking_id AND metadata ->> 'line' = v_key) THEN
      INSERT INTO folio_items (id, folio_id, property_id, kind, description, quantity, unit_price, amount,
                               tax_rate, metadata)
      VALUES (_book_new_id('fi-dbk-'), v_res.folio_id, v_b.property_id, 'tax',
              v_label || ' (' || _book_pct((v_b.quote -> 'totals' ->> 'fee_pct')::numeric) || '%)',
              1, v_amount, v_amount, (v_b.quote -> 'totals' ->> 'fee_pct')::numeric / 100,
              jsonb_build_object('direct_booking_id', p_booking_id, 'line', v_key));
      UPDATE folios SET total_charges = total_charges + v_amount, balance = balance + v_amount, updated_at = now()
       WHERE id = v_res.folio_id;
      v_posted := v_posted + 1;
    END IF;
  END LOOP;

  v_folio := v_b.primary_folio_id;
  IF v_folio IS NULL OR NOT EXISTS (SELECT 1 FROM folios WHERE id = v_folio AND status = 'open') THEN
    RETURN v_posted;
  END IF;

  -- Extras no folio principal
  FOR v_x IN SELECT * FROM jsonb_array_elements(coalesce(v_b.quote -> 'extras', '[]'::jsonb)) LOOP
    v_key := 'extra:' || (v_x ->> 'id');
    v_amount := (v_x ->> 'amount')::numeric;
    IF v_amount > 0 AND NOT EXISTS (
      SELECT 1 FROM folio_items WHERE folio_id = v_folio
         AND metadata ->> 'direct_booking_id' = p_booking_id AND metadata ->> 'line' = v_key) THEN
      INSERT INTO folio_items (id, folio_id, property_id, kind, description, quantity, unit_price, amount, metadata)
      VALUES (_book_new_id('fi-dbk-'), v_folio, v_b.property_id, 'extra',
              (v_x ->> 'name') || CASE WHEN (v_x ->> 'qty')::int > 1 THEN ' × ' || (v_x ->> 'qty') ELSE '' END,
              ((v_x ->> 'qty')::int * (v_x ->> 'multiplier')::int), (v_x ->> 'unit_price')::numeric, v_amount,
              jsonb_build_object('direct_booking_id', p_booking_id, 'line', v_key, 'extra_id', v_x ->> 'id'));
      UPDATE folios SET total_charges = total_charges + v_amount, balance = balance + v_amount, updated_at = now()
       WHERE id = v_folio;
      v_posted := v_posted + 1;
    END IF;
  END LOOP;

  -- Taxa sobre extras
  v_amount := coalesce((v_b.quote -> 'totals' ->> 'extras_fee')::numeric, 0);
  v_key := 'fee:extras';
  IF v_amount > 0 AND NOT EXISTS (
    SELECT 1 FROM folio_items WHERE folio_id = v_folio
       AND metadata ->> 'direct_booking_id' = p_booking_id AND metadata ->> 'line' = v_key) THEN
    INSERT INTO folio_items (id, folio_id, property_id, kind, description, quantity, unit_price, amount, metadata)
    VALUES (_book_new_id('fi-dbk-'), v_folio, v_b.property_id, 'tax', v_label || ' · extras', 1, v_amount, v_amount,
            jsonb_build_object('direct_booking_id', p_booking_id, 'line', v_key));
    UPDATE folios SET total_charges = total_charges + v_amount, balance = balance + v_amount, updated_at = now()
     WHERE id = v_folio;
    v_posted := v_posted + 1;
  END IF;

  IF v_posted > 0 THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('folio.charge_posted', 'platform', v_b.property_id, NULL, 'system', 'folio', v_folio,
            jsonb_build_object('via', 'booking_engine', 'directBookingId', p_booking_id, 'lines', v_posted));
  END IF;
  RETURN v_posted;
END;
$$;

-- Estorna (lançamento negativo) o que _book_post_charges lançou.
CREATE OR REPLACE FUNCTION _book_reverse_charges(p_booking_id text)
RETURNS numeric
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_i     record;
  v_total numeric := 0;
BEGIN
  FOR v_i IN
    SELECT fi.*
      FROM folio_items fi
      JOIN folios f ON f.id = fi.folio_id AND f.status IN ('open', 'closed')
     WHERE fi.metadata ->> 'direct_booking_id' = p_booking_id
       AND fi.kind IN ('extra', 'tax')
       AND NOT (fi.metadata ? 'reversal_of')
       AND NOT EXISTS (SELECT 1 FROM folio_items r WHERE r.folio_id = fi.folio_id AND r.metadata ->> 'reversal_of' = fi.id)
  LOOP
    INSERT INTO folio_items (id, folio_id, property_id, kind, description, quantity, unit_price, amount, metadata)
    VALUES (_book_new_id('fi-dbk-'), v_i.folio_id, v_i.property_id, 'adjustment',
            'Estorno · ' || v_i.description, 1, -v_i.amount, -v_i.amount,
            jsonb_build_object('direct_booking_id', p_booking_id, 'reversal_of', v_i.id));
    UPDATE folios SET total_charges = total_charges - v_i.amount, balance = balance - v_i.amount, updated_at = now()
     WHERE id = v_i.folio_id;
    v_total := v_total + v_i.amount;
  END LOOP;
  RETURN v_total;
END;
$$;

-- Confirma o booking: reservations → confirmed, lançamentos, funil e aviso.
CREATE OR REPLACE FUNCTION _book_confirm(p_booking_id text, p_via text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b direct_bookings%ROWTYPE;
  v_r record;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_b.status <> 'pending_payment' THEN RETURN false; END IF;

  FOR v_r IN
    SELECT rs.id FROM direct_booking_rooms dr JOIN reservations rs ON rs.id = dr.reservation_id
     WHERE dr.booking_id = p_booking_id AND rs.status = 'tentative'
  LOOP
    UPDATE reservations SET status = 'confirmed', confirmed_at = now() WHERE id = v_r.id;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('reservation.confirmed', 'operations', v_b.property_id, NULL, 'system', 'reservation', v_r.id,
            jsonb_build_object('via', 'booking_engine', 'directBookingId', v_b.id, 'payment', p_via));
  END LOOP;

  UPDATE direct_bookings SET status = 'confirmed', confirmed_at = now(), needs_refund = false WHERE id = v_b.id;
  PERFORM _book_post_charges(v_b.id);
  PERFORM _book_funnel(v_b.property_id, v_b.session_id, 'paid', v_b.source, v_b.ip_hash);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('direct_booking.confirmed', 'platform', v_b.property_id, NULL, 'system', 'direct_booking', v_b.id,
          jsonb_build_object('code', v_b.code, 'total', v_b.total_amount, 'paid', v_b.amount_paid,
                             'source', v_b.source, 'via', p_via));

  PERFORM _book_notify(v_b.property_id,
    'Reserva direta confirmada · ' || v_b.code,
    split_part(v_b.guest_name, ' ', 1) || ' · ' || to_char(v_b.check_in, 'DD/MM') || '–' || to_char(v_b.check_out, 'DD/MM')
      || ' · ' || v_b.rooms_count || CASE WHEN v_b.rooms_count = 1 THEN ' quarto' ELSE ' quartos' END
      || ' · ' || _book_brl(v_b.total_amount) || ' sem comissão',
    'normal', 'BadgeCheck');
  RETURN true;
END;
$$;

-- Pagamento chegou depois da expiração: reativa se ainda houver inventário.
CREATE OR REPLACE FUNCTION _book_reinstate(p_booking_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b       direct_bookings%ROWTYPE;
  v_types   text[];
  v_need    record;
  v_avail   integer;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_b.status <> 'expired' THEN RETURN false; END IF;

  SELECT array_agg(DISTINCT ri.room_type_id) INTO v_types
    FROM direct_booking_rooms dr JOIN reservation_items ri ON ri.reservation_id = dr.reservation_id
   WHERE dr.booking_id = p_booking_id;
  PERFORM _book_lock_types(v_b.property_id, v_types);

  FOR v_need IN
    SELECT ri.room_type_id, count(*)::int AS n
      FROM direct_booking_rooms dr JOIN reservation_items ri ON ri.reservation_id = dr.reservation_id
     WHERE dr.booking_id = p_booking_id
     GROUP BY ri.room_type_id
  LOOP
    SELECT min(g.available) INTO v_avail
      FROM _book_inventory_grid(v_b.property_id, v_b.check_in, v_b.check_out - 1, NULL) g
     WHERE g.room_type_id = v_need.room_type_id;
    IF coalesce(v_avail, 0) < v_need.n THEN
      RETURN false;
    END IF;
  END LOOP;

  UPDATE reservations rs
     SET status = 'tentative', cancelled_at = NULL, cancelled_reason = NULL
    FROM direct_booking_rooms dr
   WHERE dr.booking_id = p_booking_id AND rs.id = dr.reservation_id AND rs.status = 'cancelled';
  UPDATE reservation_items ri SET status = 'pending'
    FROM direct_booking_rooms dr
   WHERE dr.booking_id = p_booking_id AND ri.reservation_id = dr.reservation_id AND ri.status = 'cancelled';
  UPDATE folios f SET status = 'open', updated_at = now()
    FROM direct_booking_rooms dr
   WHERE dr.booking_id = p_booking_id AND f.reservation_id = dr.reservation_id AND f.status = 'voided';
  UPDATE direct_bookings
     SET status = 'pending_payment', cancelled_at = NULL, cancelled_by = NULL, cancel_reason = NULL, cancel_fee = NULL
   WHERE id = p_booking_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('direct_booking.reinstated', 'platform', v_b.property_id, NULL, 'system', 'direct_booking', v_b.id,
          jsonb_build_object('code', v_b.code, 'reason', 'late_payment'));
  RETURN true;
END;
$$;

-- Prévia de cancelamento pelo hóspede (CDC art. 49 + política por quarto).
CREATE OR REPLACE FUNCTION _book_cancel_preview(p_booking_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b          direct_bookings%ROWTYPE;
  v_s          booking_engine_settings%ROWTYPE;
  v_check_in   timestamptz;
  v_hours      numeric;
  v_line       jsonb;
  v_pol        jsonb;
  v_pct        numeric;
  v_fee        numeric;
  v_fee_total  numeric := 0;
  v_rooms      jsonb := '[]'::jsonb;
  v_net_paid   numeric;
  v_retained   numeric;
  v_withdrawal boolean := false;
  v_free_until timestamptz;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'not_found'); END IF;
  SELECT * INTO v_s FROM booking_engine_settings WHERE property_id = v_b.property_id;

  IF v_b.status NOT IN ('pending_payment', 'confirmed') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'status_' || v_b.status);
  END IF;
  IF EXISTS (SELECT 1 FROM direct_booking_rooms dr JOIN reservations rs ON rs.id = dr.reservation_id
              WHERE dr.booking_id = v_b.id AND rs.status IN ('checked_in', 'checked_out', 'no_show')) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'in_house');
  END IF;

  v_check_in := _book_check_in_ts(v_b.property_id, v_b.check_in);
  IF now() >= v_check_in THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'after_check_in');
  END IF;
  v_net_paid := greatest(v_b.amount_paid - v_b.refunded_amount, 0);

  IF v_b.status = 'pending_payment' THEN
    RETURN jsonb_build_object('allowed', true, 'kind', 'unpaid', 'fee_policy', 0, 'fee_retained', 0,
                              'refund', 0, 'paid', v_net_paid, 'rooms', '[]'::jsonb);
  END IF;

  v_hours := extract(epoch FROM (v_check_in - now())) / 3600;
  v_withdrawal := coalesce(v_s.withdrawal_days, 0) > 0
                  AND now() < v_b.created_at + make_interval(days => v_s.withdrawal_days);

  FOR v_line IN SELECT * FROM jsonb_array_elements(coalesce(v_b.quote -> 'rooms', '[]'::jsonb)) LOOP
    v_pol := v_line -> 'policy';
    IF v_withdrawal THEN
      v_pct := 0;
    ELSIF NOT coalesce((v_pol ->> 'refundable')::boolean, true) THEN
      v_pct := 100;
    ELSIF v_hours >= coalesce((v_pol ->> 'free_until_hours')::numeric, 48) THEN
      v_pct := 0;
    ELSE
      v_pct := coalesce((v_pol ->> 'late_cancel_fee_pct')::numeric, 100);
    END IF;
    v_fee := round(coalesce((v_line ->> 'total')::numeric, 0) * v_pct / 100, 2);
    v_fee_total := v_fee_total + v_fee;
    IF (v_pol ->> 'free_until') IS NOT NULL THEN
      v_free_until := least(coalesce(v_free_until, (v_pol ->> 'free_until')::timestamptz), (v_pol ->> 'free_until')::timestamptz);
    END IF;
    v_rooms := v_rooms || jsonb_build_array(jsonb_build_object(
      'index', v_line -> 'index', 'room_type_name', v_line ->> 'room_type_name', 'pct', v_pct, 'fee', v_fee,
      'policy', v_pol ->> 'name'));
  END LOOP;

  -- Online só se retém até o que foi pago (sinal não cobre multa maior).
  v_retained := least(v_fee_total, v_net_paid);
  RETURN jsonb_build_object(
    'allowed', true,
    'kind', CASE WHEN v_withdrawal THEN 'withdrawal'
                 WHEN v_fee_total = 0 THEN 'free'
                 WHEN v_retained >= v_net_paid THEN 'full'
                 ELSE 'partial' END,
    'withdrawal_until', CASE WHEN v_withdrawal THEN v_b.created_at + make_interval(days => v_s.withdrawal_days) END,
    'free_until', v_free_until,
    'fee_policy', v_fee_total,
    'fee_retained', v_retained,
    'refund', round(v_net_paid - v_retained, 2),
    'paid', v_net_paid,
    'rooms', v_rooms
  );
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 5. RPCs públicas (anon) — leitura do motor
-- ═════════════════════════════════════════════════════════════════════

-- Pré-visualização: motor não publicado só abre para membro logado.
CREATE OR REPLACE FUNCTION _book_can_view(p_settings booking_engine_settings)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_settings.property_id IS NULL THEN RETURN 'not_found'; END IF;
  IF p_settings.published THEN RETURN 'published'; END IF;
  IF auth.uid() IS NOT NULL AND p_settings.property_id IN (SELECT user_property_ids()) THEN RETURN 'preview'; END IF;
  RETURN 'not_published';
END;
$$;

-- Configuração pública + catálogo (quartos, planos, extras, pacotes).
CREATE OR REPLACE FUNCTION booking_engine_public(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s      booking_engine_settings%ROWTYPE;
  v_access text;
  v_p      properties%ROWTYPE;
  v_h      hotels%ROWTYPE;
  v_pol    jsonb;
  v_clock  record;
BEGIN
  v_s := _book_settings(p_slug);
  v_access := _book_can_view(v_s);
  IF v_access = 'not_found' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  SELECT * INTO v_p FROM properties WHERE id = v_s.property_id;
  IF v_access = 'not_published' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_published',
      'property', jsonb_build_object('name', v_p.name, 'location', v_p.location),
      'engine', jsonb_build_object('slug', v_s.slug, 'accent_color', v_s.accent_color, 'logo_url', v_s.logo_url,
                                   'contact_email', v_s.contact_email, 'contact_phone', v_s.contact_phone));
  END IF;

  SELECT * INTO v_h FROM hotels WHERE property_id = v_s.property_id;
  SELECT * INTO v_clock FROM _book_clock(v_s.property_id);
  v_pol := coalesce(v_p.policies, '{}'::jsonb);

  RETURN jsonb_build_object(
    'ok', true,
    'preview', v_access = 'preview',
    'property', jsonb_build_object('id', v_p.id, 'name', v_p.name, 'location', v_p.location, 'photo_url', v_p.photo_url),
    'engine', jsonb_build_object(
      'slug', v_s.slug, 'headline', v_s.headline, 'about', v_s.about, 'accent_color', v_s.accent_color,
      'logo_url', v_s.logo_url, 'cover_url', v_s.cover_url, 'payment_mode', v_s.payment_mode,
      'deposit_pct', v_s.deposit_pct, 'payment_methods', to_jsonb(v_s.payment_methods),
      'hold_minutes', v_s.hold_minutes, 'payment_window_minutes', v_s.payment_window_minutes,
      'max_rooms', v_s.max_rooms, 'max_nights', v_s.max_nights, 'max_advance_days', v_s.max_advance_days,
      'min_advance_hours', v_s.min_advance_hours, 'service_fee_pct', v_s.service_fee_pct,
      'service_fee_label', v_s.service_fee_label, 'withdrawal_days', v_s.withdrawal_days,
      'terms_text', v_s.terms_text, 'contact_email', v_s.contact_email, 'contact_phone', v_s.contact_phone),
    'hotel', jsonb_build_object(
      'legal_name', v_h.legal_name, 'trade_name', v_h.trade_name, 'cnpj', v_h.cnpj,
      'cadastur_code', v_h.cadastur_code, 'star_rating', v_h.star_rating,
      'check_in_time', to_char(v_clock.check_in_time, 'HH24:MI'),
      'check_out_time', to_char(v_clock.check_out_time, 'HH24:MI'),
      'timezone', v_clock.tz, 'today', v_clock.today,
      'address', nullif(v_pol ->> 'address', ''), 'phone', nullif(v_pol ->> 'phone', ''),
      'email', nullif(v_pol ->> 'email', '')),
    'policies', coalesce((
      SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(v_pol) e
       WHERE e.key = ANY (ARRAY['breakfastIncluded', 'breakfastTimeStart', 'breakfastTimeEnd', 'petPolicy',
                                'petFee', 'smokingPolicy', 'kidsAllowed', 'kidsAgeFreeBreakfast',
                                'parkingAvailable', 'parkingFree', 'parkingFee', 'houseRules', 'languages'])
    ), '{}'::jsonb),
    'room_types', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name, 'description', t.description,
        'max_occupancy', t.max_occupancy, 'max_adults', t.max_adults, 'max_children', t.max_children,
        'size_sqm', t.base_size_sqm, 'amenities', to_jsonb(t.amenities), 'photo_urls', to_jsonb(t.photo_urls),
        'default_price', t.default_price,
        'rooms', (SELECT count(*) FROM rooms r WHERE r.room_type_id = t.id AND r.active AND r.status <> 'out_of_order')
      ) ORDER BY t.display_order, t.code)
        FROM room_types t WHERE t.property_id = v_s.property_id AND t.active
    ), '[]'::jsonb),
    'rate_plans', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rp.id, 'code', rp.code, 'name', rp.name, 'description', rp.description,
        'meal_plan', rp.meal_plan, 'refundable', rp.refundable, 'min_los', rp.min_los,
        'advance_purchase_days', rp.advance_purchase_days
      ) ORDER BY rp.display_order, rp.code)
        FROM rate_plans rp WHERE rp.property_id = v_s.property_id AND rp.active
    ), '[]'::jsonb),
    'extras', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', x.id, 'code', x.code, 'name', x.name, 'description', x.description, 'icon', x.icon,
        'price', x.price, 'pricing', x.pricing, 'max_qty', x.max_qty, 'only_meal_plans', to_jsonb(x.only_meal_plans)
      ) ORDER BY x.display_order, x.name)
        FROM booking_engine_extras x WHERE x.property_id = v_s.property_id AND x.active
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'code', pk.code, 'name', pk.name, 'description', pk.description,
        'min_nights', pk.min_nights, 'max_nights', pk.max_nights, 'discount_type', pk.discount_type,
        'discount_value', pk.discount_value, 'includes_breakfast', pk.includes_breakfast,
        'includes_parking', pk.includes_parking, 'includes_late_checkout', pk.includes_late_checkout,
        'valid_to', pk.valid_to
      ) ORDER BY pk.min_nights, pk.name)
        FROM package_deals pk
       WHERE pk.property_id = v_s.property_id AND pk.active AND pk.auto_apply
         AND (pk.valid_to IS NULL OR pk.valid_to >= v_clock.today)
    ), '[]'::jsonb)
  );
END;
$$;

-- Busca: ofertas por tipo de quarto × plano (+ pacotes) para a estadia.
CREATE OR REPLACE FUNCTION booking_search(
  p_slug        text,
  p_check_in    date,
  p_check_out   date,
  p_adults      integer DEFAULT 2,
  p_children    integer DEFAULT 0,
  p_promo_code  text DEFAULT NULL,
  p_session_id  text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s        booking_engine_settings%ROWTYPE;
  v_access   text;
  v_clock    record;
  v_err      jsonb;
  v_ip       text := _book_hash(_book_request_ip());
  v_adults   integer := least(greatest(coalesce(p_adults, 2), 1), 10);
  v_children integer := least(greatest(coalesce(p_children, 0), 0), 8);
  v_nights   integer;
  v_avail    jsonb;
  v_promo    jsonb;
  v_rt       record;
  v_rp       record;
  v_pkg      record;
  v_offer    jsonb;
  v_offers   jsonb;
  v_types    jsonb := '[]'::jsonb;
  v_policy   jsonb;
  v_sub      numeric;
  v_disc     numeric;
  v_pdisc    numeric;
  v_net      numeric;
  v_fee_pct  numeric;
  v_ok       boolean;
BEGIN
  v_s := _book_settings(p_slug);
  v_access := _book_can_view(v_s);
  IF v_access IN ('not_found', 'not_published') THEN
    RETURN jsonb_build_object('ok', false, 'error', v_access);
  END IF;
  IF NOT _book_rate_hit('search:' || v_ip, 90, 600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  PERFORM _book_expire_stale(v_s.property_id);
  v_err := _book_validate_stay(v_s, p_check_in, p_check_out);
  IF v_err IS NOT NULL THEN RETURN v_err; END IF;

  SELECT * INTO v_clock FROM _book_clock(v_s.property_id);
  v_nights := p_check_out - p_check_in;
  v_fee_pct := v_s.service_fee_pct;

  SELECT coalesce(jsonb_object_agg(g.room_type_id, g.avail), '{}'::jsonb) INTO v_avail
    FROM (SELECT room_type_id, min(available) AS avail
            FROM _book_inventory_grid(v_s.property_id, p_check_in, p_check_out - 1, NULL)
           GROUP BY room_type_id) g;

  v_promo := _book_promo(v_s.property_id, p_promo_code, p_check_in, v_nights);

  FOR v_rt IN
    SELECT * FROM room_types WHERE property_id = v_s.property_id AND active ORDER BY display_order, code
  LOOP
    v_offers := '[]'::jsonb;
    FOR v_rp IN
      SELECT * FROM rate_plans WHERE property_id = v_s.property_id AND active ORDER BY display_order, code
    LOOP
      v_offer := _book_offer(v_s.property_id, v_rt.id, v_rp.id, p_check_in, p_check_out, v_adults, v_children,
                             v_clock.today, coalesce((v_avail ->> v_rt.id)::int, 0), NULL);
      CONTINUE WHEN v_offer ->> 'reason' IN ('plan_not_valid');
      v_policy := _book_policy(v_s.property_id, v_rp.id, p_check_in);
      v_ok := coalesce((v_offer ->> 'ok')::boolean, false);
      v_sub := coalesce((v_offer ->> 'subtotal')::numeric, 0);

      -- Promo estimada (o carrinho recalcula com o mínimo somado).
      v_pdisc := 0;
      IF v_promo IS NOT NULL AND (v_promo ->> 'ok')::boolean AND v_promo ->> 'kind' = 'promo'
         AND (jsonb_typeof(v_promo -> 'rate_plan_ids') <> 'array' OR (v_promo -> 'rate_plan_ids') ? v_rp.id)
         AND v_sub >= (v_promo ->> 'min_total_amount')::numeric THEN
        v_pdisc := CASE WHEN v_promo ->> 'discount_type' = 'percent'
                        THEN round(v_sub * least((v_promo ->> 'discount_value')::numeric, 100) / 100, 2)
                        ELSE least((v_promo ->> 'discount_value')::numeric, v_sub) END;
      END IF;
      v_net := v_sub - v_pdisc;
      v_offers := v_offers || jsonb_build_array(jsonb_build_object(
        'kind', 'plan',
        'rate_plan_id', v_rp.id, 'rate_plan_name', v_rp.name, 'rate_plan_code', v_rp.code,
        'description', v_rp.description, 'meal_plan', v_rp.meal_plan, 'refundable', (v_policy ->> 'refundable')::boolean,
        'package_id', NULL, 'package_name', NULL, 'perks', '[]'::jsonb,
        'ok', v_ok, 'reason', v_offer ->> 'reason', 'reason_value', v_offer -> 'reason_value',
        'available', (v_offer ->> 'available')::int,
        'subtotal', v_sub, 'discount', 0, 'promo_discount', v_pdisc,
        'net', v_net, 'fee', round(v_net * v_fee_pct / 100, 2),
        'total', v_net + round(v_net * v_fee_pct / 100, 2),
        'nightly_avg', CASE WHEN v_nights > 0 THEN round((v_net + round(v_net * v_fee_pct / 100, 2)) / v_nights, 2) END,
        'policy', v_policy
      ));

      -- Pacotes sobre este plano (automáticos ou pelo código digitado).
      FOR v_pkg IN
        SELECT * FROM package_deals pk
         WHERE pk.property_id = v_s.property_id AND pk.active
           AND v_nights >= pk.min_nights AND (pk.max_nights IS NULL OR v_nights <= pk.max_nights)
           AND (pk.valid_from IS NULL OR p_check_in >= pk.valid_from)
           AND (pk.valid_to IS NULL OR p_check_in <= pk.valid_to)
           AND (pk.applicable_rate_plan_ids IS NULL OR v_rp.id = ANY (pk.applicable_rate_plan_ids))
           AND (pk.auto_apply OR upper(pk.code) = upper(trim(coalesce(p_promo_code, ''))))
         ORDER BY pk.min_nights, pk.name
      LOOP
        v_disc := _book_package_discount(v_pkg.discount_type, v_pkg.discount_value, v_offer -> 'nightly', v_sub);
        CONTINUE WHEN v_disc <= 0 AND NOT (v_pkg.includes_breakfast OR v_pkg.includes_parking OR v_pkg.includes_late_checkout);
        v_net := v_sub - v_disc;
        v_offers := v_offers || jsonb_build_array(jsonb_build_object(
          'kind', 'package',
          'rate_plan_id', v_rp.id, 'rate_plan_name', v_rp.name, 'rate_plan_code', v_rp.code,
          'description', v_pkg.description, 'meal_plan', CASE WHEN v_pkg.includes_breakfast AND v_rp.meal_plan = 'ep' THEN 'cp' ELSE v_rp.meal_plan END,
          'refundable', (v_policy ->> 'refundable')::boolean,
          'package_id', v_pkg.id, 'package_name', v_pkg.name,
          'perks', to_jsonb(array_remove(ARRAY[
                     CASE WHEN v_pkg.includes_breakfast THEN 'breakfast' END,
                     CASE WHEN v_pkg.includes_parking THEN 'parking' END,
                     CASE WHEN v_pkg.includes_late_checkout THEN 'late_checkout' END], NULL)),
          'ok', v_ok, 'reason', v_offer ->> 'reason', 'reason_value', v_offer -> 'reason_value',
          'available', (v_offer ->> 'available')::int,
          'subtotal', v_sub, 'discount', v_disc, 'promo_discount', 0,
          'net', v_net, 'fee', round(v_net * v_fee_pct / 100, 2),
          'total', v_net + round(v_net * v_fee_pct / 100, 2),
          'nightly_avg', CASE WHEN v_nights > 0 THEN round((v_net + round(v_net * v_fee_pct / 100, 2)) / v_nights, 2) END,
          'policy', v_policy
        ));
      END LOOP;
    END LOOP;

    v_types := v_types || jsonb_build_array(jsonb_build_object(
      'room_type_id', v_rt.id,
      'available', coalesce((v_avail ->> v_rt.id)::int, 0),
      'fits', v_adults <= v_rt.max_adults AND v_children <= v_rt.max_children AND v_adults + v_children <= v_rt.max_occupancy,
      'offers', v_offers
    ));
  END LOOP;

  PERFORM _book_funnel(v_s.property_id, p_session_id, 'search', NULL, v_ip);

  RETURN jsonb_build_object(
    'ok', true,
    'preview', v_access = 'preview',
    'check_in', p_check_in,
    'check_out', p_check_out,
    'nights', v_nights,
    'adults', v_adults,
    'children', v_children,
    'fee_pct', v_fee_pct,
    'promo', CASE WHEN v_promo IS NULL THEN NULL ELSE v_promo - 'rate_plan_ids' END,
    'room_types', v_types
  );
END;
$$;

-- Calendário de preços: por dia, menor tarifa vendável e quartos livres.
CREATE OR REPLACE FUNCTION booking_calendar(
  p_slug     text,
  p_from     date,
  p_to       date,
  p_adults   integer DEFAULT 1,
  p_children integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s        booking_engine_settings%ROWTYPE;
  v_access   text;
  v_clock    record;
  v_from     date;
  v_to       date;
  v_adults   integer := least(greatest(coalesce(p_adults, 1), 1), 10);
  v_children integer := least(greatest(coalesce(p_children, 0), 0), 8);
  v_days     jsonb;
BEGIN
  v_s := _book_settings(p_slug);
  v_access := _book_can_view(v_s);
  IF v_access IN ('not_found', 'not_published') THEN
    RETURN jsonb_build_object('ok', false, 'error', v_access);
  END IF;
  SELECT * INTO v_clock FROM _book_clock(v_s.property_id);
  v_from := greatest(coalesce(p_from, v_clock.today), v_clock.today);
  v_to := least(coalesce(p_to, v_from + 60), v_from + 120, v_clock.today + v_s.max_advance_days);
  IF v_to < v_from THEN
    RETURN jsonb_build_object('ok', true, 'from', v_from, 'to', v_to, 'days', '[]'::jsonb);
  END IF;

  WITH grid AS (
    SELECT g.* FROM _book_inventory_grid(v_s.property_id, v_from, v_to, NULL) g
  ),
  types AS (
    SELECT t.* FROM room_types t
     WHERE t.property_id = v_s.property_id AND t.active
       AND v_adults <= t.max_adults AND v_children <= t.max_children AND v_adults + v_children <= t.max_occupancy
  ),
  cells AS (
    SELECT t.id AS rt, p.id AS rp, g.d, g.available,
           coalesce(ra.price, t.default_price) AS price,
           coalesce(ra.stop_sell, false) AS ss,
           coalesce(ra.closed_to_arrival, false) AS cta,
           greatest(p.min_los, coalesce(ra.min_los_override, p.min_los)) AS min_los,
           (p.valid_from IS NULL OR g.d >= p.valid_from) AND (p.valid_to IS NULL OR g.d <= p.valid_to)
             AND g.d - v_clock.today >= p.advance_purchase_days AS valid
      FROM types t
      JOIN grid g ON g.room_type_id = t.id
     CROSS JOIN rate_plans p
      LEFT JOIN rates ra ON ra.rate_plan_id = p.id AND ra.room_type_id = t.id AND ra.date = g.d
     WHERE p.property_id = v_s.property_id AND p.active
  ),
  per_day AS (
    SELECT g.d,
           coalesce(sum(g.available) FILTER (WHERE t.id IS NOT NULL), 0)::int AS available
      FROM grid g LEFT JOIN types t ON t.id = g.room_type_id
     GROUP BY g.d
  ),
  sell AS (
    SELECT c.d,
           min(c.price) FILTER (WHERE c.available > 0 AND NOT c.ss AND c.valid AND c.price IS NOT NULL) AS min_price,
           bool_or(c.available > 0 AND NOT c.ss AND c.valid AND c.price IS NOT NULL) AS sellable,
           bool_or(c.available > 0 AND NOT c.ss AND c.valid AND c.price IS NOT NULL AND NOT c.cta) AS arrival_ok,
           min(c.min_los) FILTER (WHERE c.available > 0 AND NOT c.ss AND c.valid AND c.price IS NOT NULL) AS min_los
      FROM cells c GROUP BY c.d
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'date', pd.d,
           'available', pd.available,
           'min_price', CASE WHEN coalesce(s.sellable, false) THEN round(s.min_price * (1 + v_s.service_fee_pct / 100), 2) END,
           'closed', NOT coalesce(s.sellable, false),
           'cta', coalesce(s.sellable, false) AND NOT coalesce(s.arrival_ok, false),
           'min_los', s.min_los
         ) ORDER BY pd.d), '[]'::jsonb)
    INTO v_days
    FROM per_day pd LEFT JOIN sell s ON s.d = pd.d;

  RETURN jsonb_build_object('ok', true, 'from', v_from, 'to', v_to, 'days', v_days, 'fee_pct', v_s.service_fee_pct);
END;
$$;

-- Funil do lado do navegador: visita e seleção de oferta.
CREATE OR REPLACE FUNCTION booking_track(p_slug text, p_session_id text, p_step text, p_attribution jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s  booking_engine_settings%ROWTYPE;
  v_ip text := _book_hash(_book_request_ip());
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL OR NOT v_s.published THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  IF p_step NOT IN ('view', 'select') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_step');
  END IF;
  IF NOT _book_rate_hit('track:' || v_ip, 300, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;
  PERFORM _book_funnel(v_s.property_id, p_session_id, p_step, _book_attribution(p_attribution) ->> 'source', v_ip);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 6. RPCs do servidor (service_role) — hold, checkout, pagamento, gestão
-- ═════════════════════════════════════════════════════════════════════

-- Resolve slug → hotel (rotas de servidor, feeds).
CREATE OR REPLACE FUNCTION booking_resolve(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s booking_engine_settings%ROWTYPE;
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'property_id', v_s.property_id, 'slug', v_s.slug, 'published', v_s.published,
                            'google_feed_enabled', v_s.google_feed_enabled,
                            'name', (SELECT name FROM properties WHERE id = v_s.property_id));
END;
$$;

CREATE OR REPLACE FUNCTION booking_hold_create(
  p_slug       text,
  p_payload    jsonb,
  p_ip         text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s       booking_engine_settings%ROWTYPE;
  v_ip      text := _book_hash(p_ip);
  v_session text := nullif(trim(coalesce(p_payload ->> 'session_id', '')), '');
  v_req     jsonb;
  v_types   text[];
  v_quote   jsonb;
  v_attr    jsonb;
  v_id      text;
  v_token   text;
  v_expires timestamptz;
  v_active  integer;
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT v_s.published THEN RETURN jsonb_build_object('ok', false, 'error', 'not_published'); END IF;
  IF v_session IS NOT NULL AND v_session !~ '^[A-Za-z0-9_-]{8,64}$' THEN v_session := NULL; END IF;

  IF NOT _book_rate_hit('hold:ip:' || v_ip, 20, 900) OR NOT _book_rate_hit('hold:prop:' || v_s.property_id, 600, 900) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  PERFORM _book_expire_stale(v_s.property_id);

  -- Uma sessão segura um carrinho por vez.
  UPDATE booking_holds SET status = 'released', updated_at = now()
   WHERE property_id = v_s.property_id AND status = 'active'
     AND ((v_session IS NOT NULL AND session_id = v_session)
          OR token = nullif(p_payload ->> 'previous_token', ''));

  IF v_ip IS NOT NULL THEN
    SELECT count(*) INTO v_active FROM booking_holds
     WHERE ip_hash = v_ip AND status = 'active' AND expires_at > now();
    IF v_active >= 3 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'too_many_holds');
    END IF;
  END IF;

  IF jsonb_typeof(p_payload -> 'rooms') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_cart');
  END IF;
  v_req := jsonb_build_object(
    'check_in', p_payload -> 'check_in',
    'check_out', p_payload -> 'check_out',
    'promo_code', left(coalesce(p_payload ->> 'promo_code', ''), 40),
    'rooms', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'room_type_id', e ->> 'room_type_id', 'rate_plan_id', e ->> 'rate_plan_id',
                'package_id', nullif(e ->> 'package_id', ''), 'adults', e -> 'adults', 'children', e -> 'children')), '[]'::jsonb)
                FROM (SELECT e FROM jsonb_array_elements(p_payload -> 'rooms') e LIMIT 9) x)
  );

  SELECT array_agg(DISTINCT e ->> 'room_type_id') INTO v_types FROM jsonb_array_elements(v_req -> 'rooms') e;
  PERFORM _book_lock_types(v_s.property_id, v_types);

  v_quote := _book_quote(v_s.property_id, v_req, NULL);
  IF NOT coalesce((v_quote ->> 'ok')::boolean, false) THEN
    RETURN v_quote;
  END IF;

  v_attr := _book_attribution(p_payload -> 'attribution');
  v_id := _book_new_id('bh-');
  v_token := _book_token();
  v_expires := now() + make_interval(mins => v_s.hold_minutes);

  INSERT INTO booking_holds (id, property_id, token, status, check_in, check_out, request, quote, total_amount,
                             session_id, ip_hash, user_agent, attribution, expires_at)
  VALUES (v_id, v_s.property_id, v_token, 'active', (v_quote ->> 'check_in')::date, (v_quote ->> 'check_out')::date,
          v_req, v_quote, (v_quote -> 'totals' ->> 'total')::numeric, v_session, v_ip, left(p_user_agent, 300),
          v_attr, v_expires);

  INSERT INTO booking_hold_rooms (hold_id, property_id, room_type_id, rate_plan_id, check_in, check_out)
  SELECT v_id, v_s.property_id, l ->> 'room_type_id', l ->> 'rate_plan_id',
         (v_quote ->> 'check_in')::date, (v_quote ->> 'check_out')::date
    FROM jsonb_array_elements(v_quote -> 'rooms') l;

  PERFORM _book_funnel(v_s.property_id, v_session, 'hold', v_attr ->> 'source', v_ip);

  RETURN jsonb_build_object(
    'ok', true,
    'hold', jsonb_build_object('token', v_token, 'expires_at', v_expires, 'minutes', v_s.hold_minutes),
    'quote', v_quote
  );
END;
$$;

CREATE OR REPLACE FUNCTION booking_hold_release(p_slug text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s booking_engine_settings%ROWTYPE;
  v_n integer;
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  UPDATE booking_holds SET status = 'released', updated_at = now()
   WHERE token = p_token AND property_id = v_s.property_id AND status = 'active';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'released', v_n > 0);
END;
$$;

-- Resultado do checkout para a rota (inclui segredos: só service role).
CREATE OR REPLACE FUNCTION _book_checkout_result(p_booking_id text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', b.id, 'code', b.code, 'token', b.manage_token, 'status', b.status, 'property_id', b.property_id,
    'total', b.total_amount, 'amount_due_now', b.amount_due_now, 'amount_paid', b.amount_paid,
    'payment_option', b.payment_option, 'payment_method', b.payment_method, 'payment_deadline', b.payment_deadline,
    'primary_reservation_id', b.primary_reservation_id, 'primary_folio_id', b.primary_folio_id,
    'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.nights, 'rooms_count', b.rooms_count,
    'guest', jsonb_build_object('name', b.guest_name, 'email', b.guest_email, 'phone', b.guest_phone,
                                'document', (SELECT g.document_number FROM hotel_guests g WHERE g.id = b.guest_id AND g.document_type = 'cpf')),
    'hotel_name', (SELECT p.name FROM properties p WHERE p.id = b.property_id),
    'codes', (SELECT coalesce(jsonb_agg(r.confirmation_code ORDER BY dr.position), '[]'::jsonb)
                FROM direct_booking_rooms dr JOIN reservations r ON r.id = dr.reservation_id WHERE dr.booking_id = b.id),
    'charges', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'payment_id', c.payment_id, 'kind', c.kind, 'amount', c.amount, 'method', c.method,
                  'status', coalesce(p.status, c.status), 'simulated', c.simulated,
                  'expires_at', p.expires_at) ORDER BY c.created_at), '[]'::jsonb)
                  FROM direct_booking_charges c LEFT JOIN payments p ON p.id = c.payment_id WHERE c.booking_id = b.id)
  )
  FROM direct_bookings b WHERE b.id = p_booking_id
$$;

-- Checkout atômico e idempotente: hóspede + reservations (uma por quarto)
-- + itens + estadias + folios + uso de promo + booking pendente de pagamento.
CREATE OR REPLACE FUNCTION booking_checkout(
  p_slug       text,
  p_payload    jsonb,
  p_ip         text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s            booking_engine_settings%ROWTYPE;
  v_ip           text := _book_hash(p_ip);
  v_key          text := nullif(trim(coalesce(p_payload ->> 'idempotency_key', '')), '');
  v_existing     direct_bookings%ROWTYPE;
  v_hold         booking_holds%ROWTYPE;
  v_guest        jsonb := CASE WHEN jsonb_typeof(p_payload -> 'guest') = 'object' THEN p_payload -> 'guest' ELSE '{}'::jsonb END;
  v_name         text;
  v_email        text;
  v_phone        text;
  v_doc_type     text;
  v_doc          text;
  v_country      text;
  v_opt_in       boolean := coalesce((p_payload ->> 'marketing_opt_in')::boolean, false);
  v_option       text;
  v_method       text;
  v_expected     numeric;
  v_req          jsonb;
  v_types        text[];
  v_quote        jsonb;
  v_guest_id     text;
  v_guest_new    boolean := false;
  v_booking_id   text;
  v_token        text;
  v_seq          integer;
  v_line         jsonb;
  v_pos          integer := 0;
  v_count        integer;
  v_res_id       text;
  v_item_id      text;
  v_folio_id     text;
  v_res_code     text;
  v_primary_code text;
  v_primary_res  text;
  v_primary_fo   text;
  v_total        numeric;
  v_due          numeric;
  v_arrival      time;
  v_requests     text;
  v_attr         jsonb;
  v_extras       numeric;
  v_extras_fee   numeric;
  v_promo_id     text;
  v_adults       integer;
  v_children     integer;
  v_codes        text[] := ARRAY[]::text[];
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT v_s.published THEN RETURN jsonb_build_object('ok', false, 'error', 'not_published'); END IF;

  IF v_key IS NULL OR length(v_key) NOT BETWEEN 8 AND 80 OR v_key !~ '^[A-Za-z0-9_-]+$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'idempotency_key_required');
  END IF;

  -- 1. Idempotência ──────────────────────────────────────────────────
  PERFORM pg_advisory_xact_lock(hashtextextended('mh_book_idem:' || v_s.property_id || ':' || v_key, 0));
  SELECT * INTO v_existing FROM direct_bookings WHERE property_id = v_s.property_id AND idempotency_key = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'booking', _book_checkout_result(v_existing.id));
  END IF;

  IF NOT _book_rate_hit('checkout:ip:' || v_ip, 10, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  -- 2. Hóspede, aceite e pagamento ───────────────────────────────────
  v_name := left(regexp_replace(trim(coalesce(v_guest ->> 'name', '')), '[[:space:]]+', ' ', 'g'), 120);
  IF length(v_name) < 5 OR position(' ' IN v_name) = 0 OR v_name ~ '[<>]' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'guest_name_invalid');
  END IF;
  v_email := lower(trim(coalesce(v_guest ->> 'email', '')));
  IF length(v_email) > 160 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'guest_email_invalid');
  END IF;
  v_phone := nullif(regexp_replace(coalesce(v_guest ->> 'phone', ''), '[^0-9+]', '', 'g'), '');
  IF v_phone IS NOT NULL AND length(regexp_replace(v_phone, '[^0-9]', '', 'g')) NOT BETWEEN 10 AND 15 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'guest_phone_invalid');
  END IF;
  v_doc := nullif(regexp_replace(coalesce(v_guest ->> 'document_number', ''), '[^0-9A-Za-z]', '', 'g'), '');
  v_doc_type := CASE WHEN v_doc IS NULL THEN NULL ELSE coalesce(nullif(v_guest ->> 'document_type', ''), 'cpf') END;
  IF v_doc IS NOT NULL AND (v_doc_type NOT IN ('cpf', 'passport', 'rg', 'foreign_id')
                            OR (v_doc_type = 'cpf' AND v_doc !~ '^[0-9]{11}$')
                            OR length(v_doc) > 20) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'guest_document_invalid');
  END IF;
  v_country := upper(coalesce(nullif(v_guest ->> 'country', ''), 'BR'));
  IF v_country !~ '^[A-Z]{2}$' THEN v_country := 'BR'; END IF;

  IF NOT coalesce((p_payload ->> 'terms_accepted')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'terms_required');
  END IF;
  IF NOT _book_rate_hit('checkout:email:' || _book_hash(v_email), 6, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  v_option := CASE v_s.payment_mode WHEN 'choice' THEN coalesce(nullif(p_payload ->> 'payment_option', ''), 'full')
                                    ELSE v_s.payment_mode END;
  IF v_option NOT IN ('deposit', 'full') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_option_invalid');
  END IF;
  v_method := coalesce(nullif(p_payload ->> 'payment_method', ''), v_s.payment_methods[1]);
  IF NOT (v_method = ANY (v_s.payment_methods)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_method_invalid');
  END IF;

  -- 3. Hold + recotação sob lock (mesma transação da gravação) ───────
  SELECT * INTO v_hold FROM booking_holds
   WHERE token = coalesce(p_payload ->> 'hold_token', '') AND property_id = v_s.property_id
     FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'hold_not_found'); END IF;
  IF v_hold.status = 'converted' THEN RETURN jsonb_build_object('ok', false, 'error', 'hold_already_used'); END IF;
  IF v_hold.status = 'released' THEN RETURN jsonb_build_object('ok', false, 'error', 'hold_released'); END IF;
  -- Hold vencido não bloqueia: recotamos e só seguimos se ainda há quarto e o preço não mudou.

  v_req := v_hold.request || jsonb_build_object(
    'extras', CASE WHEN jsonb_typeof(p_payload -> 'extras') = 'array' THEN p_payload -> 'extras' ELSE '[]'::jsonb END);
  SELECT array_agg(DISTINCT e ->> 'room_type_id') INTO v_types FROM jsonb_array_elements(v_hold.request -> 'rooms') e;
  PERFORM _book_lock_types(v_s.property_id, v_types);

  v_quote := _book_quote(v_s.property_id, v_req, v_hold.id);
  IF NOT coalesce((v_quote ->> 'ok')::boolean, false) THEN
    RETURN v_quote || jsonb_build_object('stage', 'checkout');
  END IF;
  IF (v_quote -> 'totals' ->> 'rooms_net')::numeric <> (v_hold.quote -> 'totals' ->> 'rooms_net')::numeric THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_changed', 'quote', v_quote);
  END IF;
  BEGIN
    v_expected := (p_payload ->> 'expected_total')::numeric;
  EXCEPTION WHEN OTHERS THEN
    v_expected := NULL;
  END;
  IF v_expected IS NULL OR abs(v_expected - (v_quote -> 'totals' ->> 'total')::numeric) > 0.01 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_changed', 'quote', v_quote);
  END IF;

  v_total := (v_quote -> 'totals' ->> 'total')::numeric;
  v_due := CASE WHEN v_option = 'deposit' THEN (v_quote -> 'totals' ->> 'deposit')::numeric ELSE v_total END;
  v_arrival := CASE WHEN coalesce(p_payload ->> 'arrival_time', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                    THEN (p_payload ->> 'arrival_time')::time END;
  v_requests := left(nullif(trim(regexp_replace(coalesce(p_payload ->> 'special_requests', ''), '[<>]', '', 'g')), ''), 1000);
  v_attr := v_hold.attribution;
  v_extras := (v_quote -> 'totals' ->> 'extras')::numeric;
  v_extras_fee := (v_quote -> 'totals' ->> 'extras_fee')::numeric;
  v_promo_id := CASE WHEN v_quote -> 'promo' ->> 'status' = 'applied' AND v_quote -> 'promo' ->> 'kind' = 'promo'
                     THEN v_quote -> 'promo' ->> 'id' END;
  v_count := jsonb_array_length(v_quote -> 'rooms');
  SELECT coalesce(sum((l ->> 'adults')::int), 0), coalesce(sum((l ->> 'children')::int), 0)
    INTO v_adults, v_children FROM jsonb_array_elements(v_quote -> 'rooms') l;

  -- 4. Hóspede (reaproveita mesmo nome + e-mail; nunca sobrescreve) ──
  SELECT id INTO v_guest_id FROM hotel_guests
   WHERE property_id = v_s.property_id AND lower(email) = v_email AND lower(full_name) = lower(v_name)
   ORDER BY created_at LIMIT 1;
  IF v_guest_id IS NULL THEN
    v_guest_id := _book_new_id('hg-');
    v_guest_new := true;
    INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number,
                              document_country, nationality, country, marketing_opt_in, notes)
    VALUES (v_guest_id, v_s.property_id, v_name, v_email, v_phone, v_doc_type, v_doc,
            v_country, v_country, v_country, v_opt_in, 'Cadastro pelo motor de reservas.');
  ELSE
    UPDATE hotel_guests
       SET phone = coalesce(phone, v_phone),
           document_type = CASE WHEN document_number IS NULL THEN v_doc_type ELSE document_type END,
           document_number = coalesce(document_number, v_doc),
           marketing_opt_in = marketing_opt_in OR v_opt_in
     WHERE id = v_guest_id;
  END IF;

  -- 5. Booking + reservations ─────────────────────────────────────────
  v_booking_id := _book_new_id('dbk-');
  v_token := _book_token();

  PERFORM pg_advisory_xact_lock(hashtextextended('mh_confcode:' || v_s.property_id, 0));
  SELECT coalesce(max(substring(confirmation_code FROM 3)::integer), 0) INTO v_seq
    FROM reservations
   WHERE property_id = v_s.property_id AND confirmation_code ~ '^(HC|DM|MH)[0-9]{1,9}$';
  v_primary_code := 'MH' || lpad((v_seq + 1)::text, 4, '0');

  INSERT INTO direct_bookings (
    id, property_id, code, manage_token, status, hold_id, session_id, guest_id, guest_name, guest_email, guest_phone,
    check_in, check_out, nights, rooms_count, adults, children, currency,
    rooms_amount, extras_amount, discount_amount, fee_amount, total_amount,
    payment_option, payment_method, amount_due_now, payment_deadline, promo_code_id, quote, attribution, source,
    idempotency_key, ip_hash, user_agent, terms_accepted_at, marketing_opt_in, arrival_time, special_requests
  ) VALUES (
    v_booking_id, v_s.property_id, v_primary_code, v_token, 'pending_payment', v_hold.id, v_hold.session_id, v_guest_id,
    v_name, v_email, v_phone,
    (v_quote ->> 'check_in')::date, (v_quote ->> 'check_out')::date, (v_quote ->> 'nights')::int, v_count,
    v_adults, v_children, 'BRL',
    (v_quote -> 'totals' ->> 'rooms_gross')::numeric, v_extras, (v_quote -> 'totals' ->> 'discount')::numeric,
    (v_quote -> 'totals' ->> 'fee')::numeric, v_total,
    v_option, v_method, v_due, now() + make_interval(mins => v_s.payment_window_minutes), v_promo_id, v_quote,
    v_attr, coalesce(v_attr ->> 'source', 'direct'),
    v_key, v_ip, left(p_user_agent, 300), now(), v_opt_in, v_arrival, v_requests
  );

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_quote -> 'rooms') LOOP
    v_pos := v_pos + 1;
    v_seq := v_seq + 1;
    v_res_code := 'MH' || lpad(v_seq::text, 4, '0');
    v_codes := v_codes || v_res_code;
    v_res_id := _book_new_id('res-');
    v_item_id := _book_new_id('ri-');
    v_folio_id := _book_new_id('fo-');
    IF v_pos = 1 THEN
      v_primary_res := v_res_id;
      v_primary_fo := v_folio_id;
    END IF;

    INSERT INTO reservations (
      id, property_id, confirmation_code, channel, status, primary_guest_id, check_in_date, check_out_date, nights,
      adults, children, currency, subtotal_amount, tax_amount, extras_amount, discount_amount, total_amount,
      payment_status, arrival_time_estimate, special_requests, source_metadata, source_category, source_subcategory,
      commission_pct, commission_amount, promo_code_id, package_deal_id, cancellation_policy_snapshot
    ) VALUES (
      v_res_id, v_s.property_id, v_res_code, 'direct', 'tentative', v_guest_id,
      (v_quote ->> 'check_in')::date, (v_quote ->> 'check_out')::date, (v_quote ->> 'nights')::int,
      (v_line ->> 'adults')::int, (v_line ->> 'children')::int, 'BRL',
      (v_line ->> 'subtotal')::numeric,
      (v_line ->> 'fee')::numeric + CASE WHEN v_pos = 1 THEN v_extras_fee ELSE 0 END,
      CASE WHEN v_pos = 1 THEN v_extras ELSE 0 END,
      (v_line ->> 'discount')::numeric,
      (v_line ->> 'total')::numeric + CASE WHEN v_pos = 1 THEN v_extras + v_extras_fee ELSE 0 END,
      'unpaid', v_arrival, v_requests,
      jsonb_build_object('via', 'booking_engine', 'direct_booking_id', v_booking_id, 'booking_code', v_primary_code,
                         'room', v_pos, 'rooms', v_count, 'hold_id', v_hold.id, 'attribution', v_attr),
      'direct', left('motor · ' || coalesce(v_attr ->> 'source', 'direct'), 80), 0, 0,
      CASE WHEN (v_line ->> 'promo_discount')::numeric > 0 THEN v_promo_id END,
      nullif(v_line ->> 'package_id', ''),
      (v_line -> 'policy') || jsonb_build_object(
        'free_until_hours', coalesce((v_line -> 'policy' ->> 'free_until_hours')::int, 0),
        'rate_plan_id', v_line ->> 'rate_plan_id', 'snapshot_at', now(), 'via', 'booking_engine')
    );

    INSERT INTO reservation_items (
      id, reservation_id, property_id, room_type_id, room_id, rate_plan_id, check_in_date, check_out_date, nights,
      adults, children, rate_amount, tax_amount, extras_amount, discount_amount, total_amount, nightly_breakdown, status
    ) VALUES (
      v_item_id, v_res_id, v_s.property_id, v_line ->> 'room_type_id', NULL, v_line ->> 'rate_plan_id',
      (v_quote ->> 'check_in')::date, (v_quote ->> 'check_out')::date, (v_quote ->> 'nights')::int,
      (v_line ->> 'adults')::int, (v_line ->> 'children')::int,
      (v_line ->> 'net')::numeric, (v_line ->> 'fee')::numeric, 0, (v_line ->> 'discount')::numeric,
      (v_line ->> 'total')::numeric, v_line -> 'nightly', 'pending'
    );

    INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
    VALUES (_book_new_id('gs-'), v_guest_id, v_item_id, v_s.property_id, true);

    INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id, status, currency)
    VALUES (v_folio_id, v_s.property_id, v_res_id, v_item_id, v_guest_id, 'open', 'BRL');

    INSERT INTO direct_booking_rooms (booking_id, reservation_id, property_id, position, line_total)
    VALUES (v_booking_id, v_res_id, v_s.property_id, v_pos, (v_line ->> 'total')::numeric);

    IF v_promo_id IS NOT NULL AND (v_line ->> 'promo_discount')::numeric > 0 THEN
      INSERT INTO promo_code_uses (id, property_id, promo_code_id, reservation_id, applied_amount, applied_by)
      VALUES (_book_new_id('promouse_'), v_s.property_id, v_promo_id, v_res_id, (v_line ->> 'promo_discount')::numeric, NULL)
      ON CONFLICT DO NOTHING;
    END IF;

    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('reservation.created', 'platform', v_s.property_id, NULL, 'guest', 'reservation', v_res_id,
            jsonb_build_object('via', 'booking_engine', 'confirmationCode', v_res_code, 'channel', 'direct',
                               'checkIn', v_quote ->> 'check_in', 'checkOut', v_quote ->> 'check_out',
                               'total', (v_line ->> 'total')::numeric, 'directBookingId', v_booking_id,
                               'source', v_attr ->> 'source'));
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('folio.opened', 'platform', v_s.property_id, NULL, 'guest', 'folio', v_folio_id,
            jsonb_build_object('via', 'booking_engine', 'reservationId', v_res_id));
  END LOOP;

  UPDATE direct_bookings SET primary_reservation_id = v_primary_res, primary_folio_id = v_primary_fo
   WHERE id = v_booking_id;

  IF v_promo_id IS NOT NULL THEN
    UPDATE promo_codes SET current_uses = current_uses + 1 WHERE id = v_promo_id;
  END IF;

  UPDATE booking_holds SET status = 'converted', booking_id = v_booking_id, updated_at = now() WHERE id = v_hold.id;

  IF v_guest_new THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('guest.registered', 'platform', v_s.property_id, NULL, 'guest', 'hotel_guest', v_guest_id,
            jsonb_build_object('via', 'booking_engine'));
  END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('direct_booking.created', 'platform', v_s.property_id, NULL, 'guest', 'direct_booking', v_booking_id,
          jsonb_build_object('code', v_primary_code, 'codes', to_jsonb(v_codes), 'total', v_total, 'due_now', v_due,
                             'option', v_option, 'method', v_method, 'source', v_attr ->> 'source',
                             'promo', v_quote -> 'promo' ->> 'code'));

  PERFORM _book_funnel(v_s.property_id, v_hold.session_id, 'checkout', v_attr ->> 'source', v_ip);

  IF v_due <= 0 THEN
    PERFORM _book_confirm(v_booking_id, 'no_payment_due');
  END IF;

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'booking', _book_checkout_result(v_booking_id));
END;
$$;

-- Liga uma cobrança (payments.id, criada por createCharge) ao booking.
CREATE OR REPLACE FUNCTION booking_attach_charge(
  p_booking_id text,
  p_payment_id text,
  p_kind       text,
  p_amount     numeric,
  p_method     text,
  p_simulated  boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b direct_bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'booking_not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM payments WHERE id = p_payment_id AND property_id = v_b.property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_not_found');
  END IF;
  INSERT INTO direct_booking_charges (payment_id, booking_id, property_id, kind, amount, method, simulated)
  VALUES (p_payment_id, v_b.id, v_b.property_id,
          CASE WHEN p_kind IN ('deposit', 'full', 'balance') THEN p_kind ELSE 'full' END,
          round(p_amount, 2), CASE WHEN p_method = 'pix' THEN 'pix' ELSE 'card' END, coalesce(p_simulated, false))
  ON CONFLICT (payment_id) DO NOTHING;
  RETURN booking_payment_settled(p_payment_id);
END;
$$;

-- Reconcilia o booking a partir do estado da cobrança. Idempotente.
-- Chamada pelo gatilho em payments e exposta ao webhook de pagamentos.
CREATE OR REPLACE FUNCTION booking_payment_settled(p_payment_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_c        direct_booking_charges%ROWTYPE;
  v_pay      jsonb;
  v_b        direct_bookings%ROWTYPE;
  v_paid     numeric;
  v_refunded numeric;
  v_changed  boolean := false;
  v_status   text;
BEGIN
  SELECT * INTO v_c FROM direct_booking_charges WHERE payment_id = p_payment_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_a_booking_payment'); END IF;
  SELECT to_jsonb(p) INTO v_pay FROM payments p WHERE p.id = p_payment_id;
  IF v_pay IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'payment_not_found'); END IF;

  SELECT * INTO v_b FROM direct_bookings WHERE id = v_c.booking_id FOR UPDATE;
  UPDATE direct_booking_charges SET status = v_pay ->> 'status', updated_at = now()
   WHERE payment_id = p_payment_id AND status IS DISTINCT FROM v_pay ->> 'status';

  SELECT coalesce(sum(CASE WHEN p.status IN ('paid', 'partially_refunded', 'refunded')
                           THEN coalesce((to_jsonb(p) ->> 'captured_amount')::numeric, p.amount) ELSE 0 END), 0),
         coalesce(sum(CASE WHEN p.status IN ('paid', 'partially_refunded', 'refunded')
                           THEN coalesce(p.refund_amount, 0) ELSE 0 END), 0)
    INTO v_paid, v_refunded
    FROM direct_booking_charges c JOIN payments p ON p.id = c.payment_id
   WHERE c.booking_id = v_b.id;

  UPDATE direct_bookings
     SET amount_paid = v_paid,
         refunded_amount = v_refunded,
         needs_refund = CASE WHEN status IN ('cancelled', 'expired')
                             THEN v_paid - v_refunded > coalesce(cancel_fee, 0) + 0.009
                             ELSE false END
   WHERE id = v_b.id;

  IF v_b.status = 'pending_payment' AND v_paid > 0 AND v_paid + 0.009 >= v_b.amount_due_now THEN
    v_changed := _book_confirm(v_b.id, 'payment');
  ELSIF v_b.status = 'expired' AND v_b.cancelled_by = 'system' AND v_pay ->> 'status' = 'paid' THEN
    IF _book_reinstate(v_b.id) THEN
      v_changed := _book_confirm(v_b.id, 'late_payment');
    ELSE
      UPDATE direct_bookings SET needs_refund = true WHERE id = v_b.id;
      PERFORM _book_notify(v_b.property_id, 'Pagamento após expiração · ' || v_b.code,
        'O hóspede pagou depois do prazo e não há mais quarto disponível. Estorne em Pagamentos.', 'high', 'AlertTriangle');
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('direct_booking.late_payment_unavailable', 'platform', v_b.property_id, NULL, 'system', 'direct_booking', v_b.id,
              jsonb_build_object('code', v_b.code, 'paymentId', p_payment_id, 'paid', v_paid));
    END IF;
  END IF;

  SELECT status INTO v_status FROM direct_bookings WHERE id = v_b.id;
  RETURN jsonb_build_object('ok', true, 'booking_id', v_b.id, 'status', v_status, 'changed', v_changed,
                            'amount_paid', v_paid, 'refunded', v_refunded);
END;
$$;

-- Gatilho: qualquer mudança de status em payments ligada a um booking.
-- Nunca derruba a operação de pagamento (subtransação + log).
CREATE OR REPLACE FUNCTION _book_payments_status_trigger()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     OR coalesce(NEW.refund_amount, 0) IS DISTINCT FROM coalesce(OLD.refund_amount, 0) THEN
    IF EXISTS (SELECT 1 FROM direct_booking_charges WHERE payment_id = NEW.id) THEN
      BEGIN
        PERFORM booking_payment_settled(NEW.id);
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO event_log (event_type, source_service, property_id, entity_type, entity_id, payload)
        VALUES ('direct_booking.settle_failed', 'platform', NEW.property_id, 'payment', NEW.id,
                jsonb_build_object('error', SQLERRM, 'status', NEW.status));
      END;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payments_direct_booking_settle ON payments;
CREATE TRIGGER payments_direct_booking_settle
  AFTER UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION _book_payments_status_trigger();

-- Visão do booking para o hóspede (token) e para mensagens.
CREATE OR REPLACE FUNCTION _book_view(p_booking_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b       direct_bookings%ROWTYPE;
  v_s       booking_engine_settings%ROWTYPE;
  v_p       properties%ROWTYPE;
  v_h       hotels%ROWTYPE;
  v_clock   record;
  v_cancel  jsonb;
  v_ts      timestamptz;
  v_pending boolean;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_s FROM booking_engine_settings WHERE property_id = v_b.property_id;
  SELECT * INTO v_p FROM properties WHERE id = v_b.property_id;
  SELECT * INTO v_h FROM hotels WHERE property_id = v_b.property_id;
  SELECT * INTO v_clock FROM _book_clock(v_b.property_id);
  v_cancel := _book_cancel_preview(v_b.id);
  v_ts := _book_check_in_ts(v_b.property_id, v_b.check_in);
  SELECT EXISTS (SELECT 1 FROM direct_booking_charges c JOIN payments p ON p.id = c.payment_id
                  WHERE c.booking_id = v_b.id AND p.status IN ('pending', 'authorized')
                    AND (p.expires_at IS NULL OR p.expires_at > now()))
    INTO v_pending;

  RETURN jsonb_build_object(
    'id', v_b.id, 'code', v_b.code, 'status', v_b.status, 'property_id', v_b.property_id,
    'created_at', v_b.created_at, 'confirmed_at', v_b.confirmed_at, 'cancelled_at', v_b.cancelled_at,
    'cancelled_by', v_b.cancelled_by, 'cancel_reason', v_b.cancel_reason, 'cancel_fee', v_b.cancel_fee,
    'needs_refund', v_b.needs_refund,
    'check_in', v_b.check_in, 'check_out', v_b.check_out, 'nights', v_b.nights,
    'rooms_count', v_b.rooms_count, 'adults', v_b.adults, 'children', v_b.children,
    'guest', jsonb_build_object('name', v_b.guest_name, 'email', v_b.guest_email, 'phone', v_b.guest_phone,
                                'arrival_time', to_char(v_b.arrival_time, 'HH24:MI'),
                                'special_requests', v_b.special_requests),
    'quote', v_b.quote,
    'rooms', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'position', dr.position, 'code', r.confirmation_code, 'status', r.status,
                'reservation_id', r.id) ORDER BY dr.position), '[]'::jsonb)
                FROM direct_booking_rooms dr JOIN reservations r ON r.id = dr.reservation_id
               WHERE dr.booking_id = v_b.id),
    'payment', jsonb_build_object(
      'option', v_b.payment_option, 'method', v_b.payment_method, 'amount_due_now', v_b.amount_due_now,
      'amount_paid', v_b.amount_paid, 'refunded', v_b.refunded_amount,
      'balance', CASE WHEN v_b.status IN ('cancelled', 'expired') THEN 0
                      ELSE greatest(round(v_b.total_amount - (v_b.amount_paid - v_b.refunded_amount), 2), 0) END,
      'deadline', v_b.payment_deadline),
    'charges', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'payment_id', c.payment_id, 'kind', c.kind, 'amount', c.amount, 'method', c.method,
                  'simulated', c.simulated, 'status', coalesce(p.status, c.status),
                  'pix_copy_paste', p.pix_copy_paste, 'pix_qr_base64', to_jsonb(p) ->> 'pix_qr_base64',
                  'checkout_url', p.checkout_url, 'expires_at', p.expires_at, 'paid_at', p.paid_at,
                  'refund_amount', p.refund_amount) ORDER BY c.created_at), '[]'::jsonb)
                  FROM direct_booking_charges c LEFT JOIN payments p ON p.id = c.payment_id
                 WHERE c.booking_id = v_b.id),
    'cancel', v_cancel,
    'can_edit', v_b.status IN ('pending_payment', 'confirmed') AND now() < v_ts,
    'can_cancel', coalesce((v_cancel ->> 'allowed')::boolean, false),
    'can_pay', v_b.status = 'pending_payment' AND coalesce(v_b.payment_deadline > now(), false) AND NOT v_pending,
    'hotel', jsonb_build_object(
      'name', v_p.name, 'location', v_p.location, 'slug', v_s.slug, 'accent_color', v_s.accent_color,
      'logo_url', v_s.logo_url, 'contact_email', v_s.contact_email, 'contact_phone', v_s.contact_phone,
      'check_in_time', to_char(v_clock.check_in_time, 'HH24:MI'),
      'check_out_time', to_char(v_clock.check_out_time, 'HH24:MI'),
      'legal_name', v_h.legal_name, 'cnpj', v_h.cnpj, 'withdrawal_days', v_s.withdrawal_days,
      'address', nullif(v_p.policies ->> 'address', ''))
  );
END;
$$;

-- Carrega o booking pelo token, conferindo o hotel do slug.
CREATE OR REPLACE FUNCTION _book_by_token(p_slug text, p_token text)
RETURNS direct_bookings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT b.* FROM direct_bookings b
   WHERE b.manage_token = coalesce(p_token, '')
     AND length(coalesce(p_token, '')) = 64
     AND b.property_id = (_book_settings(p_slug)).property_id
$$;

CREATE OR REPLACE FUNCTION booking_manage_get(p_slug text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b direct_bookings%ROWTYPE;
BEGIN
  v_b := _book_by_token(p_slug, p_token);
  IF v_b.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'booking', _book_view(v_b.id));
END;
$$;

-- Hóspede altera contato, horário de chegada e pedidos especiais.
CREATE OR REPLACE FUNCTION booking_manage_update(p_slug text, p_token text, p_patch jsonb, p_ip text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b        direct_bookings%ROWTYPE;
  v_patch    jsonb := CASE WHEN jsonb_typeof(p_patch) = 'object' THEN p_patch ELSE '{}'::jsonb END;
  v_name     text;
  v_email    text;
  v_phone    text;
  v_arrival  time;
  v_requests text;
  v_changed  text[] := ARRAY[]::text[];
  v_r        record;
BEGIN
  v_b := _book_by_token(p_slug, p_token);
  IF v_b.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT _book_rate_hit('manage:' || v_b.id, 30, 3600) OR NOT _book_rate_hit('manage:ip:' || _book_hash(p_ip), 60, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;
  SELECT * INTO v_b FROM direct_bookings WHERE id = v_b.id FOR UPDATE;
  IF v_b.status NOT IN ('pending_payment', 'confirmed') OR now() >= _book_check_in_ts(v_b.property_id, v_b.check_in) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_editable');
  END IF;

  v_name := v_b.guest_name;
  IF v_patch ? 'name' THEN
    v_name := left(regexp_replace(trim(coalesce(v_patch ->> 'name', '')), '[[:space:]]+', ' ', 'g'), 120);
    IF length(v_name) < 5 OR position(' ' IN v_name) = 0 OR v_name ~ '[<>]' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'guest_name_invalid');
    END IF;
    IF v_name <> v_b.guest_name THEN v_changed := array_append(v_changed, 'name'); END IF;
  END IF;
  v_email := v_b.guest_email;
  IF v_patch ? 'email' THEN
    v_email := lower(trim(coalesce(v_patch ->> 'email', '')));
    IF length(v_email) > 160 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'guest_email_invalid');
    END IF;
    IF v_email <> v_b.guest_email THEN v_changed := array_append(v_changed, 'email'); END IF;
  END IF;
  v_phone := v_b.guest_phone;
  IF v_patch ? 'phone' THEN
    v_phone := nullif(regexp_replace(coalesce(v_patch ->> 'phone', ''), '[^0-9+]', '', 'g'), '');
    IF v_phone IS NOT NULL AND length(regexp_replace(v_phone, '[^0-9]', '', 'g')) NOT BETWEEN 10 AND 15 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'guest_phone_invalid');
    END IF;
    IF v_phone IS DISTINCT FROM v_b.guest_phone THEN v_changed := array_append(v_changed, 'phone'); END IF;
  END IF;
  v_arrival := v_b.arrival_time;
  IF v_patch ? 'arrival_time' THEN
    v_arrival := CASE WHEN coalesce(v_patch ->> 'arrival_time', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                      THEN (v_patch ->> 'arrival_time')::time END;
    IF v_arrival IS DISTINCT FROM v_b.arrival_time THEN v_changed := array_append(v_changed, 'arrival_time'); END IF;
  END IF;
  v_requests := v_b.special_requests;
  IF v_patch ? 'special_requests' THEN
    v_requests := left(nullif(trim(regexp_replace(coalesce(v_patch ->> 'special_requests', ''), '[<>]', '', 'g')), ''), 1000);
    IF v_requests IS DISTINCT FROM v_b.special_requests THEN v_changed := array_append(v_changed, 'special_requests'); END IF;
  END IF;

  IF cardinality(v_changed) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'changed', '[]'::jsonb, 'booking', _book_view(v_b.id));
  END IF;

  UPDATE direct_bookings
     SET guest_name = v_name, guest_email = v_email, guest_phone = v_phone,
         arrival_time = v_arrival, special_requests = v_requests
   WHERE id = v_b.id;
  IF v_b.guest_id IS NOT NULL AND (v_changed && ARRAY['name', 'email', 'phone']) THEN
    UPDATE hotel_guests SET full_name = v_name, email = v_email, phone = v_phone WHERE id = v_b.guest_id;
  END IF;
  FOR v_r IN SELECT reservation_id FROM direct_booking_rooms WHERE booking_id = v_b.id LOOP
    UPDATE reservations SET arrival_time_estimate = v_arrival, special_requests = v_requests WHERE id = v_r.reservation_id;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('reservation.updated', 'operations', v_b.property_id, NULL, 'guest', 'reservation', v_r.reservation_id,
            jsonb_build_object('via', 'booking_engine', 'fields', to_jsonb(v_changed), 'directBookingId', v_b.id));
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'changed', to_jsonb(v_changed), 'booking', _book_view(v_b.id));
END;
$$;

-- Cancelamento pelo hóspede dentro da política. Devolve o plano de
-- estorno; a rota executa refundPayment/cancelPayment no provedor.
CREATE OR REPLACE FUNCTION booking_manage_cancel(p_slug text, p_token text, p_reason text DEFAULT NULL, p_ip text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b        direct_bookings%ROWTYPE;
  v_prev     jsonb;
  v_reason   text := left(nullif(trim(regexp_replace(coalesce(p_reason, ''), '[<>]', '', 'g')), ''), 300);
  v_pending  jsonb;
  v_fee      numeric;
  v_refund   numeric;
  v_left     numeric;
  v_c        record;
  v_take     numeric;
  v_refunds  jsonb := '[]'::jsonb;
BEGIN
  v_b := _book_by_token(p_slug, p_token);
  IF v_b.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT _book_rate_hit('manage:' || v_b.id, 30, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;
  SELECT * INTO v_b FROM direct_bookings WHERE id = v_b.id FOR UPDATE;
  v_prev := _book_cancel_preview(v_b.id);
  IF NOT coalesce((v_prev ->> 'allowed')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_cancellable', 'reason', v_prev ->> 'reason');
  END IF;

  SELECT coalesce(jsonb_agg(c.payment_id), '[]'::jsonb) INTO v_pending
    FROM direct_booking_charges c JOIN payments p ON p.id = c.payment_id
   WHERE c.booking_id = v_b.id AND p.status IN ('pending', 'authorized');

  IF v_b.status = 'pending_payment' THEN
    PERFORM _book_release_booking(v_b.id, 'cancelled', 'guest',
      'Cancelada pelo hóspede antes do pagamento' || coalesce(' · ' || v_reason, '') || '.');
    PERFORM _book_notify(v_b.property_id, 'Reserva direta cancelada · ' || v_b.code,
      split_part(v_b.guest_name, ' ', 1) || ' cancelou antes de pagar. Inventário liberado.', 'normal', 'CalendarX');
    RETURN jsonb_build_object('ok', true, 'kind', 'unpaid', 'fee', 0, 'refund_total', 0, 'refunds', '[]'::jsonb,
                              'cancel_payment_ids', v_pending, 'booking', _book_view(v_b.id));
  END IF;

  v_fee := (v_prev ->> 'fee_retained')::numeric;
  v_refund := (v_prev ->> 'refund')::numeric;

  PERFORM _book_cancel_reservations(v_b.id,
    'Cancelada pelo hóspede no motor' || coalesce(' · ' || v_reason, ''), 'guest');
  PERFORM _book_reverse_charges(v_b.id);

  IF v_fee > 0 AND EXISTS (SELECT 1 FROM folios WHERE id = v_b.primary_folio_id AND status = 'open') THEN
    INSERT INTO folio_items (id, folio_id, property_id, kind, description, quantity, unit_price, amount, metadata)
    VALUES (_book_new_id('fi-dbk-'), v_b.primary_folio_id, v_b.property_id, 'service',
            'Multa de cancelamento · política da tarifa', 1, v_fee, v_fee,
            jsonb_build_object('direct_booking_id', v_b.id, 'line', 'cancel_fee', 'preview', v_prev));
    UPDATE folios SET total_charges = total_charges + v_fee, balance = balance + v_fee, updated_at = now()
     WHERE id = v_b.primary_folio_id;
  END IF;
  PERFORM _book_void_empty_folios(v_b.id);

  -- Estorno distribuído pelas cobranças pagas (mais recente primeiro).
  v_left := v_refund;
  FOR v_c IN
    SELECT c.payment_id,
           coalesce((to_jsonb(p) ->> 'captured_amount')::numeric, p.amount) - coalesce(p.refund_amount, 0) AS refundable
      FROM direct_booking_charges c JOIN payments p ON p.id = c.payment_id
     WHERE c.booking_id = v_b.id AND p.status IN ('paid', 'partially_refunded')
     ORDER BY c.created_at DESC
  LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(v_left, v_c.refundable);
    CONTINUE WHEN v_take <= 0;
    v_refunds := v_refunds || jsonb_build_array(jsonb_build_object('payment_id', v_c.payment_id, 'amount', round(v_take, 2)));
    v_left := v_left - v_take;
  END LOOP;

  UPDATE direct_bookings
     SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest',
         cancel_reason = coalesce(v_reason, 'Cancelada pelo hóspede'), cancel_fee = v_fee,
         needs_refund = v_refund > 0
   WHERE id = v_b.id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('direct_booking.cancelled', 'platform', v_b.property_id, NULL, 'guest', 'direct_booking', v_b.id,
          jsonb_build_object('code', v_b.code, 'kind', v_prev ->> 'kind', 'fee', v_fee, 'refund', v_refund,
                             'reason', v_reason));
  PERFORM _book_notify(v_b.property_id, 'Reserva direta cancelada · ' || v_b.code,
    split_part(v_b.guest_name, ' ', 1) || ' cancelou pelo motor. Multa retida '
      || _book_brl(v_fee) || ' · estorno ' || _book_brl(v_refund) || '.',
    CASE WHEN v_refund > 0 THEN 'high' ELSE 'normal' END, 'CalendarX');

  RETURN jsonb_build_object('ok', true, 'kind', v_prev ->> 'kind', 'fee', v_fee, 'refund_total', v_refund,
                            'refunds', v_refunds, 'cancel_payment_ids', v_pending, 'booking', _book_view(v_b.id));
END;
$$;

-- "Esqueci o link": código + e-mail. A rota envia o link ao contato
-- cadastrado e responde sempre a mesma frase (sem enumeração).
CREATE OR REPLACE FUNCTION booking_lookup(p_slug text, p_code text, p_email text, p_ip text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s     booking_engine_settings%ROWTYPE;
  v_code  text := upper(trim(coalesce(p_code, '')));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_b     direct_bookings%ROWTYPE;
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF NOT _book_rate_hit('lookup:ip:' || _book_hash(p_ip), 6, 900)
     OR NOT _book_rate_hit('lookup:email:' || _book_hash(v_email), 5, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;
  IF length(v_code) NOT BETWEEN 3 AND 20 OR length(v_email) NOT BETWEEN 5 AND 160 THEN
    RETURN jsonb_build_object('ok', true, 'found', false);
  END IF;

  SELECT b.* INTO v_b FROM direct_bookings b
   WHERE b.property_id = v_s.property_id AND lower(b.guest_email) = v_email
     AND (upper(b.code) = v_code OR EXISTS (
           SELECT 1 FROM direct_booking_rooms dr JOIN reservations r ON r.id = dr.reservation_id
            WHERE dr.booking_id = b.id AND upper(r.confirmation_code) = v_code))
   ORDER BY b.created_at DESC
   LIMIT 1;
  IF v_b.id IS NULL THEN RETURN jsonb_build_object('ok', true, 'found', false); END IF;
  RETURN jsonb_build_object('ok', true, 'found', true, 'booking_id', v_b.id);
END;
$$;

-- Contexto para mensagens ao hóspede (inclui token: só service role).
CREATE OR REPLACE FUNCTION booking_message_context(p_booking_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b direct_bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'token', v_b.manage_token, 'property_id', v_b.property_id,
                            'primary_reservation_id', v_b.primary_reservation_id, 'guest_id', v_b.guest_id,
                            'notified', v_b.notified, 'booking', _book_view(v_b.id));
END;
$$;

-- Reserva o envio de uma mensagem (evita duplicidade entre abas/cron).
CREATE OR REPLACE FUNCTION booking_claim_notification(p_booking_id text, p_kind text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b   direct_bookings%ROWTYPE;
  v_cur jsonb;
BEGIN
  IF p_kind NOT IN ('received', 'confirmed', 'cancelled') THEN RETURN false; END IF;
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF (p_kind = 'received' AND v_b.status <> 'pending_payment')
     OR (p_kind = 'confirmed' AND v_b.status <> 'confirmed')
     OR (p_kind = 'cancelled' AND v_b.status NOT IN ('cancelled', 'expired')) THEN
    RETURN false;
  END IF;
  v_cur := v_b.notified -> p_kind;
  IF v_cur IS NOT NULL AND (
       coalesce((v_cur ->> 'ok')::boolean, false)
       OR coalesce((v_cur ->> 'attempts')::int, 0) >= 3
       OR (v_cur ->> 'at')::timestamptz > now() - interval '10 minutes') THEN
    RETURN false;
  END IF;
  UPDATE direct_bookings
     SET notified = notified || jsonb_build_object(p_kind, jsonb_build_object(
           'ok', false, 'at', now(), 'attempts', coalesce((v_cur ->> 'attempts')::int, 0) + 1, 'state', 'sending'))
   WHERE id = p_booking_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION booking_mark_notified(p_booking_id text, p_kind text, p_result jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_kind NOT IN ('received', 'confirmed', 'cancelled', 'link', 'resend') THEN RETURN; END IF;
  UPDATE direct_bookings
     SET notified = notified || jsonb_build_object(p_kind,
           coalesce(notified -> p_kind, '{}'::jsonb) - 'state'
           || (CASE WHEN jsonb_typeof(p_result) = 'object' THEN p_result ELSE '{}'::jsonb END)
           || jsonb_build_object('at', now()))
   WHERE id = p_booking_id;
END;
$$;

-- Mensagens pendentes (cron de recuperação).
CREATE OR REPLACE FUNCTION booking_notifications_due(p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('booking_id', x.id, 'kind', x.kind)), '[]'::jsonb)
    FROM (
      SELECT b.id, k.kind
        FROM direct_bookings b
       CROSS JOIN LATERAL (VALUES (CASE
                  WHEN b.status = 'confirmed' THEN 'confirmed'
                  WHEN b.status IN ('cancelled', 'expired') THEN 'cancelled'
                  ELSE 'received' END)) AS k(kind)
       WHERE b.updated_at > now() - interval '3 days'
         AND (b.notified -> k.kind IS NULL
              OR (NOT coalesce((b.notified -> k.kind ->> 'ok')::boolean, false)
                  AND coalesce((b.notified -> k.kind ->> 'attempts')::int, 0) < 3
                  AND (b.notified -> k.kind ->> 'at')::timestamptz < now() - interval '10 minutes'))
         AND NOT (b.status = 'expired' AND b.notified -> 'received' IS NULL)
       ORDER BY b.updated_at
       LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
    ) x
$$;

-- Cron: expira holds/bookings sem pagamento e limpa contadores antigos.
CREATE OR REPLACE FUNCTION booking_expire_stale(p_property_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res   jsonb;
  v_rl    integer;
  v_holds integer;
BEGIN
  v_res := _book_expire_stale(p_property_id);
  DELETE FROM booking_rate_limits WHERE window_start < now() - interval '1 day';
  GET DIAGNOSTICS v_rl = ROW_COUNT;
  DELETE FROM booking_holds WHERE status IN ('expired', 'released') AND updated_at < now() - interval '30 days';
  GET DIAGNOSTICS v_holds = ROW_COUNT;
  RETURN v_res || jsonb_build_object('rate_limit_rows_deleted', v_rl, 'old_holds_deleted', v_holds);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 7. Metabuscadores — dados do feed do Google Hotel Center
-- ═════════════════════════════════════════════════════════════════════
-- Menor oferta vendável por (check-in, noites) para p_adults, com motivo
-- de indisponibilidade (Transaction <Unavailable>). Baserate = diárias
-- líquidas; Tax = taxa de serviço do motor; OtherFees = 0.
CREATE OR REPLACE FUNCTION booking_google_feed(
  p_slug       text,
  p_token      text,
  p_from       date DEFAULT NULL,
  p_days       integer DEFAULT 60,
  p_max_nights integer DEFAULT 3,
  p_adults     integer DEFAULT 2
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s       booking_engine_settings%ROWTYPE;
  v_p       properties%ROWTYPE;
  v_h       hotels%ROWTYPE;
  v_clock   record;
  v_from    date;
  v_days    integer := least(greatest(coalesce(p_days, 60), 1), 180);
  v_maxn    integer := least(greatest(coalesce(p_max_nights, 3), 1), 14);
  v_adults  integer := least(greatest(coalesce(p_adults, 2), 1), 10);
  v_last    date;
  v_cfg     jsonb;
  v_results jsonb;
  v_loc     text[];
BEGIN
  v_s := _book_settings(p_slug);
  IF v_s.property_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF coalesce(p_token, '') <> v_s.feed_token THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF NOT (v_s.published AND v_s.google_feed_enabled) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'disabled');
  END IF;

  SELECT * INTO v_p FROM properties WHERE id = v_s.property_id;
  SELECT * INTO v_h FROM hotels WHERE property_id = v_s.property_id;
  SELECT * INTO v_clock FROM _book_clock(v_s.property_id);
  SELECT config INTO v_cfg FROM property_integrations WHERE property_id = v_s.property_id AND kind = 'metasearch';
  v_from := greatest(coalesce(p_from, v_clock.today), v_clock.today);
  v_last := v_from + v_days - 1 + v_maxn;
  v_loc := regexp_split_to_array(coalesce(v_p.location, ''), '\s*,\s*');

  WITH grid AS (
    SELECT g.* FROM _book_inventory_grid(v_s.property_id, v_from, v_last - 1, NULL) g
  ),
  types AS (
    SELECT t.* FROM room_types t
     WHERE t.property_id = v_s.property_id AND t.active AND t.max_adults >= v_adults AND t.max_occupancy >= v_adults
  ),
  plans AS (
    SELECT rp.*, _book_policy(v_s.property_id, rp.id, v_from) AS pol
      FROM rate_plans rp WHERE rp.property_id = v_s.property_id AND rp.active
  ),
  cells AS (
    SELECT t.id AS rt, p.id AS rp, g.d, g.available,
           coalesce(ra.price, t.default_price) AS price,
           coalesce(ra.stop_sell, false) AS ss,
           coalesce(ra.closed_to_arrival, false) AS cta,
           greatest(p.min_los, coalesce(ra.min_los_override, p.min_los)) AS min_los,
           coalesce(ra.max_los_override, p.max_los) AS max_los,
           (p.valid_from IS NULL OR g.d >= p.valid_from) AND (p.valid_to IS NULL OR g.d <= p.valid_to) AS valid
      FROM types t
      JOIN grid g ON g.room_type_id = t.id
     CROSS JOIN plans p
      LEFT JOIN rates ra ON ra.rate_plan_id = p.id AND ra.room_type_id = t.id AND ra.date = g.d
  ),
  stays AS (
    SELECT c::date AS checkin, n
      FROM generate_series(v_from, v_from + v_days - 1, interval '1 day') AS c
     CROSS JOIN generate_series(1, v_maxn) AS n
  ),
  agg AS (
    SELECT s.checkin, s.n, c.rt, c.rp,
           sum(c.price) AS total,
           count(*) AS cnt,
           bool_and(c.available > 0) AS has_room,
           bool_and(NOT c.ss AND c.valid AND c.price IS NOT NULL) AS sellable
      FROM stays s
      JOIN cells c ON c.d >= s.checkin AND c.d < s.checkin + s.n
     GROUP BY s.checkin, s.n, c.rt, c.rp
  ),
  eval AS (
    SELECT a.checkin, a.n, a.rt, a.rp, a.total, arr.min_los, p.pol,
           CASE
             WHEN a.cnt < a.n OR NOT a.sellable THEN 'closed'
             WHEN NOT a.has_room THEN 'no_vacancy'
             WHEN arr.cta THEN 'cta'
             WHEN EXISTS (SELECT 1 FROM rates x WHERE x.rate_plan_id = a.rp AND x.room_type_id = a.rt
                            AND x.date = a.checkin + a.n AND x.closed_to_departure) THEN 'ctd'
             WHEN a.checkin - v_clock.today < p.advance_purchase_days THEN 'closed'
             WHEN p.max_advance_purchase_days IS NOT NULL AND a.checkin - v_clock.today > p.max_advance_purchase_days THEN 'closed'
             WHEN a.n < arr.min_los THEN 'min_los'
             WHEN arr.max_los IS NOT NULL AND a.n > arr.max_los THEN 'closed'
             ELSE NULL
           END AS reason
      FROM agg a
      JOIN cells arr ON arr.rt = a.rt AND arr.rp = a.rp AND arr.d = a.checkin
      JOIN plans p ON p.id = a.rp
  ),
  best AS (
    SELECT DISTINCT ON (checkin, n) checkin, n, rt, rp, total, reason, pol
      FROM eval
     ORDER BY checkin, n, (reason IS NULL) DESC, total ASC
  ),
  why AS (
    SELECT checkin, n,
           bool_or(reason = 'min_los') AS any_min_los,
           min(min_los) FILTER (WHERE reason = 'min_los') AS min_los_value,
           bool_or(reason = 'cta') AS any_cta,
           bool_or(reason = 'ctd') AS any_ctd
      FROM eval GROUP BY checkin, n
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'checkin', b.checkin,
           'nights', b.n,
           'available', b.reason IS NULL,
           'baserate', CASE WHEN b.reason IS NULL THEN round(b.total, 2) END,
           'tax', CASE WHEN b.reason IS NULL THEN round(b.total * v_s.service_fee_pct / 100, 2) END,
           'other_fees', CASE WHEN b.reason IS NULL THEN 0 END,
           'room_type_id', b.rt,
           'rate_plan_id', b.rp,
           'refundable', coalesce((b.pol ->> 'refundable')::boolean, false),
           'refundable_until_days', CASE WHEN coalesce((b.pol ->> 'refundable')::boolean, false)
                                         THEN ceil(coalesce((b.pol ->> 'free_until_hours')::numeric, 0) / 24)::int END,
           'reason', CASE WHEN b.reason IS NULL THEN NULL
                          WHEN w.any_min_los THEN 'min_los'
                          WHEN w.any_cta THEN 'cta'
                          WHEN w.any_ctd THEN 'ctd'
                          ELSE 'no_vacancy' END,
           'reason_value', CASE WHEN b.reason IS NOT NULL AND w.any_min_los THEN w.min_los_value END
         ) ORDER BY b.checkin, b.n), '[]'::jsonb)
    INTO v_results
    FROM best b JOIN why w ON w.checkin = b.checkin AND w.n = b.n;

  RETURN jsonb_build_object(
    'ok', true,
    'generated_at', now(),
    'currency', 'BRL',
    'from', v_from,
    'days', v_days,
    'max_nights', v_maxn,
    'adults', v_adults,
    'partner_key', nullif(v_cfg ->> 'partner_key', ''),
    'hotel_id', coalesce(nullif(v_cfg ->> 'hotel_id', ''), v_s.property_id),
    'property', jsonb_build_object(
      'id', v_s.property_id, 'slug', v_s.slug, 'name', v_p.name, 'location', v_p.location,
      'address', coalesce(nullif(v_p.policies ->> 'address', ''), v_p.location),
      'city', nullif(v_loc[1], ''), 'province', nullif(v_loc[2], ''), 'country', 'BR',
      'phone', coalesce(nullif(v_p.policies ->> 'phone', ''), v_s.contact_phone),
      'email', coalesce(nullif(v_p.policies ->> 'email', ''), v_s.contact_email),
      'star_rating', v_h.star_rating, 'photo_url', coalesce(v_s.cover_url, v_p.photo_url),
      'description', coalesce(v_s.about, v_s.headline)),
    'results', v_results
  );
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 8. RPCs do gerente (authenticated) — /manager/direct-booking
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION _book_slugify(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT left(trim(BOTH '-' FROM regexp_replace(
           lower(translate(coalesce(p_text, ''), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
                                               'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')),
           '[^a-z0-9]+', '-', 'g')), 48)
$$;

-- Painel: configuração, extras, funil, KPIs, origens e reservas recentes.
CREATE OR REPLACE FUNCTION direct_booking_overview(p_property_id text, p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role   text := user_role_for(p_property_id);
  v_days   integer := least(greatest(coalesce(p_days, 30), 7), 365);
  v_s      booking_engine_settings%ROWTYPE;
  v_clock  record;
  v_from   date;
  v_since  timestamptz;
  v_rev    numeric;
  v_comm   numeric;
BEGIN
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_s FROM booking_engine_settings WHERE property_id = p_property_id;
  SELECT * INTO v_clock FROM _book_clock(p_property_id);
  v_from := v_clock.today - v_days + 1;
  v_since := v_from::timestamp AT TIME ZONE v_clock.tz;

  SELECT coalesce(sum(CASE WHEN status = 'confirmed' THEN total_amount
                           WHEN status = 'cancelled' THEN coalesce(cancel_fee, 0) ELSE 0 END), 0)
    INTO v_rev
    FROM direct_bookings WHERE property_id = p_property_id AND created_at >= v_since;
  v_comm := round(v_rev * coalesce(v_s.ota_commission_pct, 15) / 100, 2);

  RETURN jsonb_build_object(
    'ok', true,
    'role', v_role,
    'today', v_clock.today,
    'from', v_from,
    'days', v_days,
    'property', (SELECT jsonb_build_object('id', p.id, 'name', p.name, 'location', p.location, 'photo_url', p.photo_url)
                   FROM properties p WHERE p.id = p_property_id),
    'suggested_slug', _book_slugify((SELECT name FROM properties WHERE id = p_property_id)),
    'settings', CASE WHEN v_s.property_id IS NULL THEN NULL ELSE
      (to_jsonb(v_s) - 'feed_token') || CASE WHEN v_role IN ('owner', 'manager')
                                            THEN jsonb_build_object('feed_token', v_s.feed_token) ELSE '{}'::jsonb END
    END,
    'extras', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.active DESC, x.display_order, x.name)
                          FROM booking_engine_extras x WHERE x.property_id = p_property_id), '[]'::jsonb),
    'catalog', jsonb_build_object(
      'room_types', (SELECT count(*) FROM room_types WHERE property_id = p_property_id AND active),
      'rooms', (SELECT count(*) FROM rooms WHERE property_id = p_property_id AND active AND status <> 'out_of_order'),
      'rate_plans', (SELECT count(*) FROM rate_plans WHERE property_id = p_property_id AND active),
      'packages', (SELECT count(*) FROM package_deals WHERE property_id = p_property_id AND active),
      'rates_next_90', (SELECT count(DISTINCT date) FROM rates WHERE property_id = p_property_id
                          AND date BETWEEN v_clock.today AND v_clock.today + 90)
    ),
    'promo_codes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pc.id, 'code', pc.code, 'name', pc.name, 'discount_type', pc.discount_type,
        'discount_value', pc.discount_value, 'valid_from', pc.valid_from, 'valid_to', pc.valid_to,
        'max_uses', pc.max_uses, 'current_uses', pc.current_uses, 'min_nights', pc.min_nights,
        'min_total_amount', pc.min_total_amount,
        'direct_uses', (SELECT count(*) FROM promo_code_uses u JOIN reservations r ON r.id = u.reservation_id
                         WHERE u.promo_code_id = pc.id AND r.channel = 'direct'),
        'live', pc.active AND (pc.valid_to IS NULL OR pc.valid_to >= v_clock.today)
                AND (pc.max_uses IS NULL OR pc.current_uses < pc.max_uses)
      ) ORDER BY (pc.valid_to IS NULL OR pc.valid_to >= v_clock.today) DESC, pc.current_uses DESC)
        FROM promo_codes pc
       WHERE pc.property_id = p_property_id AND pc.active
         AND (pc.applicable_channels IS NULL OR 'direct' = ANY (pc.applicable_channels))
    ), '[]'::jsonb),
    'funnel', jsonb_build_object(
      'view', (SELECT count(DISTINCT session_id) FROM booking_funnel_events WHERE property_id = p_property_id AND day >= v_from AND step = 'view'),
      'search', (SELECT count(DISTINCT session_id) FROM booking_funnel_events WHERE property_id = p_property_id AND day >= v_from AND step = 'search'),
      'select', (SELECT count(DISTINCT session_id) FROM booking_funnel_events WHERE property_id = p_property_id AND day >= v_from AND step = 'select'),
      'hold', (SELECT count(DISTINCT session_id) FROM booking_funnel_events WHERE property_id = p_property_id AND day >= v_from AND step = 'hold'),
      'checkout', (SELECT count(DISTINCT session_id) FROM booking_funnel_events WHERE property_id = p_property_id AND day >= v_from AND step = 'checkout'),
      'paid', (SELECT count(DISTINCT session_id) FROM booking_funnel_events WHERE property_id = p_property_id AND day >= v_from AND step = 'paid')
    ),
    'kpis', (
      SELECT jsonb_build_object(
        'bookings', count(*) FILTER (WHERE status <> 'expired'),
        'confirmed', count(*) FILTER (WHERE status = 'confirmed'),
        'pending', count(*) FILTER (WHERE status = 'pending_payment'),
        'pending_amount', coalesce(sum(total_amount) FILTER (WHERE status = 'pending_payment'), 0),
        'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
        'expired', count(*) FILTER (WHERE status = 'expired'),
        'revenue', v_rev,
        'commission_saved', v_comm,
        'ota_commission_pct', coalesce(v_s.ota_commission_pct, 15),
        'room_nights', coalesce(sum(nights * rooms_count) FILTER (WHERE status = 'confirmed'), 0),
        'avg_value', CASE WHEN count(*) FILTER (WHERE status = 'confirmed') > 0
                          THEN round(sum(total_amount) FILTER (WHERE status = 'confirmed')
                                     / count(*) FILTER (WHERE status = 'confirmed'), 2) ELSE 0 END,
        'collected', coalesce(sum(amount_paid - refunded_amount), 0),
        'needs_refund', count(*) FILTER (WHERE needs_refund)
      )
      FROM direct_bookings WHERE property_id = p_property_id AND created_at >= v_since
    ),
    'by_source', coalesce((
      SELECT jsonb_agg(jsonb_build_object('source', s.source, 'bookings', s.n, 'revenue', s.rev) ORDER BY s.rev DESC, s.n DESC)
        FROM (SELECT source, count(*) AS n, coalesce(sum(total_amount), 0) AS rev
                FROM direct_bookings
               WHERE property_id = p_property_id AND created_at >= v_since AND status = 'confirmed'
               GROUP BY source) s
    ), '[]'::jsonb),
    'daily', coalesce((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'bookings', coalesce(x.n, 0), 'revenue', coalesce(x.rev, 0)) ORDER BY d.day)
        FROM generate_series(v_from, v_clock.today, interval '1 day') AS d(day)
        LEFT JOIN (SELECT (created_at AT TIME ZONE v_clock.tz)::date AS day, count(*) AS n, sum(total_amount) AS rev
                     FROM direct_bookings
                    WHERE property_id = p_property_id AND created_at >= v_since AND status = 'confirmed'
                    GROUP BY 1) x ON x.day = d.day::date
    ), '[]'::jsonb),
    'recent', coalesce((
      SELECT jsonb_agg(r ORDER BY (r ->> 'created_at') DESC) FROM (
        SELECT jsonb_build_object(
          'id', b.id, 'code', b.code, 'status', b.status, 'guest_name', b.guest_name,
          'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.nights, 'rooms_count', b.rooms_count,
          'total', b.total_amount, 'amount_paid', b.amount_paid, 'refunded', b.refunded_amount,
          'payment_option', b.payment_option, 'payment_method', b.payment_method, 'source', b.source,
          'utm_campaign', b.attribution ->> 'utm_campaign', 'promo', b.quote -> 'promo' ->> 'code',
          'needs_refund', b.needs_refund, 'created_at', b.created_at,
          'primary_reservation_id', b.primary_reservation_id,
          'notified', b.notified ? 'confirmed' OR b.notified ? 'received'
        ) AS r
          FROM direct_bookings b
         WHERE b.property_id = p_property_id
         ORDER BY b.created_at DESC
         LIMIT 25) q
    ), '[]'::jsonb),
    'integration', (SELECT jsonb_build_object('provider', i.provider, 'status', i.status, 'mode', i.mode,
                                              'partner_key', i.config ->> 'partner_key', 'hotel_id', i.config ->> 'hotel_id',
                                              'last_check_at', i.last_check_at)
                      FROM property_integrations i WHERE i.property_id = p_property_id AND i.kind = 'metasearch')
  );
END;
$$;

-- Cria/atualiza a configuração do motor (owner/manager).
CREATE OR REPLACE FUNCTION booking_engine_save(p_property_id text, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role  text := user_role_for(p_property_id);
  v_patch jsonb := CASE WHEN jsonb_typeof(p_patch) = 'object' THEN p_patch ELSE '{}'::jsonb END;
  v_cur   booking_engine_settings%ROWTYPE;
  v_slug  text;
  v_new   booking_engine_settings%ROWTYPE;
  v_methods text[];
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_cur FROM booking_engine_settings WHERE property_id = p_property_id;
  v_slug := lower(trim(coalesce(v_patch ->> 'slug', v_cur.slug,
                                _book_slugify((SELECT name FROM properties WHERE id = p_property_id)))));
  IF v_slug !~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'
     OR v_slug IN ('checkin', 'survey', 'embed', 'manage', 'api', 'admin', 'new') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'slug_invalid');
  END IF;
  IF EXISTS (SELECT 1 FROM booking_engine_settings WHERE lower(slug) = v_slug AND property_id <> p_property_id)
     OR EXISTS (SELECT 1 FROM properties WHERE id = v_slug AND id <> p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'slug_taken');
  END IF;

  IF v_patch ? 'payment_methods' THEN
    SELECT array_agg(DISTINCT m) INTO v_methods
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_patch -> 'payment_methods') = 'array'
                                          THEN v_patch -> 'payment_methods' ELSE '[]'::jsonb END) m
     WHERE m IN ('pix', 'card');
    IF v_methods IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'payment_methods_required');
    END IF;
  END IF;

  BEGIN
    INSERT INTO booking_engine_settings AS s (
      property_id, slug, published, headline, about, accent_color, logo_url, cover_url, payment_mode, deposit_pct,
      payment_methods, hold_minutes, payment_window_minutes, max_rooms, max_nights, max_advance_days,
      min_advance_hours, service_fee_pct, service_fee_label, withdrawal_days, terms_text, contact_email,
      contact_phone, ota_commission_pct, google_feed_enabled
    ) VALUES (
      p_property_id, v_slug,
      coalesce((v_patch ->> 'published')::boolean, v_cur.published, false),
      CASE WHEN v_patch ? 'headline' THEN nullif(trim(v_patch ->> 'headline'), '') ELSE v_cur.headline END,
      CASE WHEN v_patch ? 'about' THEN nullif(trim(v_patch ->> 'about'), '') ELSE v_cur.about END,
      upper(coalesce(nullif(v_patch ->> 'accent_color', ''), v_cur.accent_color, '#BF5216')),
      CASE WHEN v_patch ? 'logo_url' THEN nullif(trim(v_patch ->> 'logo_url'), '') ELSE v_cur.logo_url END,
      CASE WHEN v_patch ? 'cover_url' THEN nullif(trim(v_patch ->> 'cover_url'), '') ELSE v_cur.cover_url END,
      coalesce(nullif(v_patch ->> 'payment_mode', ''), v_cur.payment_mode, 'choice'),
      coalesce((v_patch ->> 'deposit_pct')::numeric, v_cur.deposit_pct, 30),
      coalesce(v_methods, v_cur.payment_methods, ARRAY['pix', 'card']::text[]),
      coalesce((v_patch ->> 'hold_minutes')::int, v_cur.hold_minutes, 15),
      coalesce((v_patch ->> 'payment_window_minutes')::int, v_cur.payment_window_minutes, 60),
      coalesce((v_patch ->> 'max_rooms')::int, v_cur.max_rooms, 4),
      coalesce((v_patch ->> 'max_nights')::int, v_cur.max_nights, 30),
      coalesce((v_patch ->> 'max_advance_days')::int, v_cur.max_advance_days, 365),
      coalesce((v_patch ->> 'min_advance_hours')::int, v_cur.min_advance_hours, 2),
      coalesce((v_patch ->> 'service_fee_pct')::numeric, v_cur.service_fee_pct, 0),
      coalesce(nullif(trim(v_patch ->> 'service_fee_label'), ''), v_cur.service_fee_label, 'Taxa de serviço'),
      coalesce((v_patch ->> 'withdrawal_days')::int, v_cur.withdrawal_days, 7),
      CASE WHEN v_patch ? 'terms_text' THEN nullif(trim(v_patch ->> 'terms_text'), '') ELSE v_cur.terms_text END,
      CASE WHEN v_patch ? 'contact_email' THEN nullif(lower(trim(v_patch ->> 'contact_email')), '') ELSE v_cur.contact_email END,
      CASE WHEN v_patch ? 'contact_phone' THEN nullif(trim(v_patch ->> 'contact_phone'), '') ELSE v_cur.contact_phone END,
      coalesce((v_patch ->> 'ota_commission_pct')::numeric, v_cur.ota_commission_pct, 15),
      coalesce((v_patch ->> 'google_feed_enabled')::boolean, v_cur.google_feed_enabled, false)
    )
    ON CONFLICT (property_id) DO UPDATE SET
      slug = EXCLUDED.slug, published = EXCLUDED.published, headline = EXCLUDED.headline, about = EXCLUDED.about,
      accent_color = EXCLUDED.accent_color, logo_url = EXCLUDED.logo_url, cover_url = EXCLUDED.cover_url,
      payment_mode = EXCLUDED.payment_mode, deposit_pct = EXCLUDED.deposit_pct,
      payment_methods = EXCLUDED.payment_methods, hold_minutes = EXCLUDED.hold_minutes,
      payment_window_minutes = EXCLUDED.payment_window_minutes, max_rooms = EXCLUDED.max_rooms,
      max_nights = EXCLUDED.max_nights, max_advance_days = EXCLUDED.max_advance_days,
      min_advance_hours = EXCLUDED.min_advance_hours, service_fee_pct = EXCLUDED.service_fee_pct,
      service_fee_label = EXCLUDED.service_fee_label, withdrawal_days = EXCLUDED.withdrawal_days,
      terms_text = EXCLUDED.terms_text, contact_email = EXCLUDED.contact_email,
      contact_phone = EXCLUDED.contact_phone, ota_commission_pct = EXCLUDED.ota_commission_pct,
      google_feed_enabled = EXCLUDED.google_feed_enabled
    RETURNING * INTO v_new;
  EXCEPTION
    WHEN check_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'detail', SQLERRM);
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'slug_taken');
  END;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('booking_engine.updated', 'platform', p_property_id, auth.uid()::text, v_role, 'booking_engine', p_property_id,
          jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(v_patch) k),
                             'published', v_new.published, 'slug', v_new.slug));

  RETURN jsonb_build_object('ok', true, 'settings', (to_jsonb(v_new) - 'feed_token') || jsonb_build_object('feed_token', v_new.feed_token));
END;
$$;

CREATE OR REPLACE FUNCTION booking_engine_rotate_feed_token(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role  text := user_role_for(p_property_id);
  v_token text := replace(gen_random_uuid()::text, '-', '');
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE booking_engine_settings SET feed_token = v_token WHERE property_id = p_property_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'engine_not_found'); END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('booking_engine.feed_token_rotated', 'platform', p_property_id, auth.uid()::text, v_role, 'booking_engine',
          p_property_id, '{}'::jsonb);
  RETURN jsonb_build_object('ok', true, 'feed_token', v_token);
END;
$$;

-- Cria/atualiza um extra (owner/manager). Desativar = active false.
CREATE OR REPLACE FUNCTION booking_engine_extra_save(p_property_id text, p_extra jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
  v_x    jsonb := CASE WHEN jsonb_typeof(p_extra) = 'object' THEN p_extra ELSE '{}'::jsonb END;
  v_id   text := nullif(v_x ->> 'id', '');
  v_cur  booking_engine_extras%ROWTYPE;
  v_row  booking_engine_extras%ROWTYPE;
  v_meal text[];
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_id IS NOT NULL THEN
    SELECT * INTO v_cur FROM booking_engine_extras WHERE id = v_id AND property_id = p_property_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  END IF;
  IF v_x ? 'only_meal_plans' THEN
    SELECT array_agg(DISTINCT m) INTO v_meal
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_x -> 'only_meal_plans') = 'array'
                                          THEN v_x -> 'only_meal_plans' ELSE '[]'::jsonb END) m
     WHERE m IN ('ep', 'cp', 'ap', 'map', 'ai');
  ELSE
    v_meal := v_cur.only_meal_plans;
  END IF;

  BEGIN
    IF v_id IS NULL THEN
      INSERT INTO booking_engine_extras (property_id, code, name, description, icon, price, pricing, max_qty,
                                         only_meal_plans, active, display_order)
      VALUES (p_property_id,
              upper(coalesce(nullif(trim(v_x ->> 'code'), ''), left(regexp_replace(upper(_book_slugify(v_x ->> 'name')), '-', '_', 'g'), 24))),
              trim(v_x ->> 'name'), nullif(trim(v_x ->> 'description'), ''),
              coalesce(nullif(v_x ->> 'icon', ''), 'Sparkles'), (v_x ->> 'price')::numeric,
              coalesce(nullif(v_x ->> 'pricing', ''), 'per_stay'), coalesce((v_x ->> 'max_qty')::int, 1),
              v_meal, coalesce((v_x ->> 'active')::boolean, true), coalesce((v_x ->> 'display_order')::int, 0))
      RETURNING * INTO v_row;
    ELSE
      UPDATE booking_engine_extras SET
        name = coalesce(nullif(trim(v_x ->> 'name'), ''), name),
        description = CASE WHEN v_x ? 'description' THEN nullif(trim(v_x ->> 'description'), '') ELSE description END,
        icon = coalesce(nullif(v_x ->> 'icon', ''), icon),
        price = coalesce((v_x ->> 'price')::numeric, price),
        pricing = coalesce(nullif(v_x ->> 'pricing', ''), pricing),
        max_qty = coalesce((v_x ->> 'max_qty')::int, max_qty),
        only_meal_plans = v_meal,
        active = coalesce((v_x ->> 'active')::boolean, active),
        display_order = coalesce((v_x ->> 'display_order')::int, display_order)
      WHERE id = v_id
      RETURNING * INTO v_row;
    END IF;
  EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'detail', SQLERRM);
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'code_taken');
  END;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('booking_engine.extra_saved', 'platform', p_property_id, auth.uid()::text, v_role, 'booking_engine_extra',
          v_row.id, jsonb_build_object('code', v_row.code, 'price', v_row.price, 'active', v_row.active));
  RETURN jsonb_build_object('ok', true, 'extra', to_jsonb(v_row));
END;
$$;

-- Reenvio da confirmação pelo gerente: valida acesso; a rota envia.
CREATE OR REPLACE FUNCTION direct_booking_admin_check(p_booking_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b direct_bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM direct_bookings WHERE id = p_booking_id;
  IF NOT FOUND OR user_role_for(v_b.property_id) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  RETURN jsonb_build_object('ok', true, 'booking_id', v_b.id, 'property_id', v_b.property_id, 'status', v_b.status,
                            'actor_id', (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1));
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 9. GRANTs
-- ═════════════════════════════════════════════════════════════════════

-- Helpers internos: ninguém chama direto.
REVOKE ALL ON FUNCTION _book_new_id(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_token() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_hash(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_request_ip() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_rate_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_settings(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_clock(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_check_in_ts(text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_lock_types(text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_inventory_grid(text, date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_brl(numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_pct(numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_attribution(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_funnel(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_notify(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_policy(text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_validate_stay(booking_engine_settings, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_offer(text, text, text, date, date, integer, integer, date, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_package_discount(text, numeric, jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_promo(text, text, date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_spread_discount(jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_quote(text, jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_cancel_reservations(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_void_empty_folios(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_release_booking(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_expire_stale(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_post_charges(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_reverse_charges(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_confirm(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_reinstate(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_cancel_preview(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_can_view(booking_engine_settings) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_checkout_result(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_payments_status_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_view(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_by_token(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _book_slugify(text) FROM PUBLIC, anon, authenticated;

-- Público (anon + authenticated): leitura do motor publicado.
REVOKE ALL ON FUNCTION booking_engine_public(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION booking_search(text, date, date, integer, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION booking_calendar(text, date, date, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION booking_track(text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking_engine_public(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION booking_search(text, date, date, integer, integer, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION booking_calendar(text, date, date, integer, integer) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION booking_track(text, text, text, jsonb) TO anon, authenticated, service_role;

-- Servidor (service role): escrita pública, pagamento, mensagens, cron, feeds.
REVOKE ALL ON FUNCTION booking_resolve(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_hold_create(text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_hold_release(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_checkout(text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_attach_charge(text, text, text, numeric, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_payment_settled(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_manage_get(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_manage_update(text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_manage_cancel(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_lookup(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_message_context(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_claim_notification(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_mark_notified(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_notifications_due(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_expire_stale(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION booking_google_feed(text, text, date, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION booking_resolve(text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_hold_create(text, jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_hold_release(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_checkout(text, jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_attach_charge(text, text, text, numeric, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION booking_payment_settled(text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_manage_get(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_manage_update(text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_manage_cancel(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_lookup(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_message_context(text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_claim_notification(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_mark_notified(text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION booking_notifications_due(integer) TO service_role;
GRANT EXECUTE ON FUNCTION booking_expire_stale(text) TO service_role;
GRANT EXECUTE ON FUNCTION booking_google_feed(text, text, date, integer, integer, integer) TO service_role;

-- Painel do gerente (papel checado dentro de cada RPC).
REVOKE ALL ON FUNCTION direct_booking_overview(text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION booking_engine_save(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION booking_engine_rotate_feed_token(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION booking_engine_extra_save(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION direct_booking_admin_check(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION direct_booking_overview(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION booking_engine_save(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION booking_engine_rotate_feed_token(text) TO authenticated;
GRANT EXECUTE ON FUNCTION booking_engine_extra_save(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION direct_booking_admin_check(text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- 10. Seeds — motor publicado do hc-demo-01 + configuração dos demais
-- ═════════════════════════════════════════════════════════════════════
-- Idempotente: ON CONFLICT DO NOTHING / chaves de idempotência fixas.
-- Catálogo-base (tipos, quartos, planos, tarifas) espelha
-- scripts/seeds/seed-pms-mock.ts e só é criado se faltar.

DO $seed$
DECLARE
  v_prop  text := 'hc-demo-01';
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_d     date;
  v_rt    record;
  v_rp    record;
  v_base  numeric;
  v_price numeric;
  v_p     record;
  v_slug  text;
  v_n     integer;
BEGIN
  -- Configuração (não publicada) para os demais hotéis ativos.
  FOR v_p IN SELECT id, name FROM properties WHERE status = 'active' AND id <> v_prop LOOP
    v_slug := _book_slugify(v_p.name);
    IF length(v_slug) < 3 OR EXISTS (SELECT 1 FROM booking_engine_settings WHERE lower(slug) = v_slug) THEN
      v_slug := left(v_slug || '-' || lower(regexp_replace(v_p.id, '[^a-zA-Z0-9]', '', 'g')), 48);
    END IF;
    BEGIN
      INSERT INTO booking_engine_settings (property_id, slug, published)
      VALUES (v_p.id, v_slug, false)
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      NULL;
    END;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = v_prop) THEN
    RETURN;
  END IF;

  -- Identificação do fornecedor (CDC / Decreto 7.962) — só se faltar.
  INSERT INTO hotels (property_id, legal_name, trade_name, cnpj, cadastur_code, star_rating, total_rooms)
  VALUES (v_prop, 'Hotel Boutique Demo Hospedagem Ltda.', 'Hotel Boutique Demo', '34.512.876/0001-39',
          '35.004812.10.0001-6', 4, 11)
  ON CONFLICT DO NOTHING;

  UPDATE properties
     SET policies = coalesce(policies, '{}'::jsonb) || jsonb_build_object(
           'address', 'Alameda Lorena, 1420 · Jardins · São Paulo, SP · 01424-002',
           'phone', '+55 11 3061-4200',
           'email', 'reservas@hotelboutiquedemo.com.br')
   WHERE id = v_prop AND coalesce(policies ->> 'address', '') = '';

  -- Tipos de quarto
  INSERT INTO room_types (id, property_id, code, name, description, max_occupancy, max_adults, max_children,
                          base_size_sqm, default_price, amenities, photo_urls, display_order)
  VALUES
    ('rt-std', v_prop, 'STD', 'Standard',
     'Quarto de 22 m² voltado para o jardim interno, cama queen e enxoval de algodão egípcio.',
     2, 2, 0, 22, 350,
     ARRAY['Wi-Fi 300 Mb', 'Ar-condicionado', 'Smart TV', 'Cofre', 'Amenities Granado'],
     ARRAY['https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1200&q=70&auto=format&fit=crop'], 1),
    ('rt-dlx', v_prop, 'DLX', 'Deluxe',
     'Quarto de 30 m² com varanda para a Alameda, cama king, poltrona de leitura e frigobar abastecido.',
     3, 2, 1, 30, 550,
     ARRAY['Wi-Fi 300 Mb', 'Ar-condicionado', 'Varanda', 'Frigobar', 'Máquina de café', 'Amenities Granado'],
     ARRAY['https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=1200&q=70&auto=format&fit=crop'], 2),
    ('rt-ste', v_prop, 'STE', 'Suíte',
     'Suíte de 48 m² com sala de estar, banheira de imersão e vista para a copa das árvores.',
     4, 4, 0, 48, 890,
     ARRAY['Wi-Fi 300 Mb', 'Ar-condicionado', 'Sala de estar', 'Banheira', 'Roupão e chinelos', 'Máquina de café'],
     ARRAY['https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=1200&q=70&auto=format&fit=crop',
           'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1200&q=70&auto=format&fit=crop'], 3)
  ON CONFLICT DO NOTHING;

  -- Enriquecer tipos já existentes sem descrição/fotos (sem sobrescrever).
  UPDATE room_types t SET
    description = coalesce(t.description, s.description),
    amenities = CASE WHEN cardinality(t.amenities) = 0 THEN s.amenities ELSE t.amenities END,
    photo_urls = CASE WHEN cardinality(t.photo_urls) = 0 THEN s.photo_urls ELSE t.photo_urls END,
    base_size_sqm = coalesce(t.base_size_sqm, s.size)
  FROM (VALUES
    ('rt-std', 'Quarto de 22 m² voltado para o jardim interno, cama queen e enxoval de algodão egípcio.',
     ARRAY['Wi-Fi 300 Mb', 'Ar-condicionado', 'Smart TV', 'Cofre', 'Amenities Granado'],
     ARRAY['https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1200&q=70&auto=format&fit=crop'], 22),
    ('rt-dlx', 'Quarto de 30 m² com varanda para a Alameda, cama king, poltrona de leitura e frigobar abastecido.',
     ARRAY['Wi-Fi 300 Mb', 'Ar-condicionado', 'Varanda', 'Frigobar', 'Máquina de café', 'Amenities Granado'],
     ARRAY['https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=1200&q=70&auto=format&fit=crop'], 30),
    ('rt-ste', 'Suíte de 48 m² com sala de estar, banheira de imersão e vista para a copa das árvores.',
     ARRAY['Wi-Fi 300 Mb', 'Ar-condicionado', 'Sala de estar', 'Banheira', 'Roupão e chinelos', 'Máquina de café'],
     ARRAY['https://images.unsplash.com/photo-1631049421450-348ccd7f8949?w=1200&q=70&auto=format&fit=crop',
           'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1200&q=70&auto=format&fit=crop'], 48)
  ) AS s(id, description, amenities, photo_urls, size)
  WHERE t.id = s.id AND t.property_id = v_prop;

  -- Quartos físicos
  INSERT INTO rooms (id, property_id, room_type_id, number, floor, status, housekeeping_status)
  VALUES
    ('rm-101', v_prop, 'rt-std', '101', '1', 'available', 'clean'),
    ('rm-102', v_prop, 'rt-std', '102', '1', 'available', 'clean'),
    ('rm-103', v_prop, 'rt-std', '103', '1', 'available', 'clean'),
    ('rm-104', v_prop, 'rt-std', '104', '1', 'available', 'inspected'),
    ('rm-105', v_prop, 'rt-std', '105', '1', 'available', 'clean'),
    ('rm-201', v_prop, 'rt-dlx', '201', '2', 'available', 'clean'),
    ('rm-202', v_prop, 'rt-dlx', '202', '2', 'available', 'clean'),
    ('rm-203', v_prop, 'rt-dlx', '203', '2', 'available', 'clean'),
    ('rm-204', v_prop, 'rt-dlx', '204', '2', 'available', 'clean'),
    ('rm-301', v_prop, 'rt-ste', '301', '3', 'available', 'clean'),
    ('rm-302', v_prop, 'rt-ste', '302', '3', 'available', 'inspected')
  ON CONFLICT DO NOTHING;

  -- Políticas de cancelamento (mesmas da 066) — só se faltarem.
  INSERT INTO cancellation_policies (id, property_id, code, name, description, free_until_hours, late_cancel_fee_pct,
                                     no_show_fee_pct, early_checkout_fee_pct, allow_modification,
                                     modification_until_hours, is_default, active)
  VALUES
    ('cp_' || v_prop || '_flex', v_prop, 'FLEX', 'Flexível',
     'Cancelamento gratuito até 48h antes do check-in. Depois disso, cobrança do valor da estadia.',
     48, 100, 100, 0, true, 24, true, true),
    ('cp_' || v_prop || '_mod', v_prop, 'MOD', 'Moderada',
     'Cancelamento gratuito até 7 dias antes. Após isso, multa de 50% do total.',
     168, 50, 100, 25, true, 48, false, true),
    ('cp_' || v_prop || '_strict', v_prop, 'STRICT', 'Não reembolsável',
     'Cancelamento sempre cobra 100% do total. Para tarifas promocionais.',
     0, 100, 100, 100, false, 0, false, true)
  ON CONFLICT DO NOTHING;

  -- Planos tarifários: flexível com café (BAR), não reembolsável e só hospedagem.
  INSERT INTO rate_plans (id, property_id, code, name, description, meal_plan, refundable, min_los,
                          advance_purchase_days, display_order)
  VALUES
    ('rp-bar', v_prop, 'BAR', 'Flexível com café',
     'Café da manhã no jardim e cancelamento gratuito até 48 horas antes.', 'cp', true, 1, 0, 1),
    ('rp-nrf', v_prop, 'NRF', 'Não reembolsável',
     'Melhor preço, com café da manhã. Pagamento não reembolsável.', 'cp', false, 2, 0, 2),
    ('rp-solo', v_prop, 'SOLO', 'Só hospedagem',
     'Sem café da manhã — inclua no checkout se quiser. Cancelamento gratuito até 48 horas antes.', 'ep', true, 1, 0, 3)
  ON CONFLICT DO NOTHING;

  UPDATE rate_plans SET cancellation_policy_id = 'cp_' || v_prop || '_flex'
   WHERE property_id = v_prop AND id IN ('rp-bar', 'rp-solo') AND cancellation_policy_id IS NULL
     AND EXISTS (SELECT 1 FROM cancellation_policies WHERE id = 'cp_' || v_prop || '_flex');
  UPDATE rate_plans SET cancellation_policy_id = 'cp_' || v_prop || '_strict'
   WHERE property_id = v_prop AND id = 'rp-nrf' AND cancellation_policy_id IS NULL
     AND EXISTS (SELECT 1 FROM cancellation_policies WHERE id = 'cp_' || v_prop || '_strict');

  -- Grade de tarifas dos próximos 180 dias (só datas sem tarifa).
  -- Fim de semana +18%, festas de fim de ano +35%; NRF −12%; só hospedagem −R$ 55.
  FOR v_rt IN SELECT id, default_price FROM room_types WHERE property_id = v_prop AND id IN ('rt-std', 'rt-dlx', 'rt-ste') LOOP
    FOR v_rp IN SELECT id FROM rate_plans WHERE property_id = v_prop AND id IN ('rp-bar', 'rp-nrf', 'rp-solo') LOOP
      v_d := v_today - 1;
      WHILE v_d <= v_today + 180 LOOP
        v_base := coalesce(v_rt.default_price, 400);
        IF extract(isodow FROM v_d) IN (5, 6) THEN v_base := v_base * 1.18; END IF;
        IF (extract(month FROM v_d) = 12 AND extract(day FROM v_d) >= 20)
           OR (extract(month FROM v_d) = 1 AND extract(day FROM v_d) <= 4) THEN
          v_base := v_base * 1.35;
        END IF;
        v_price := CASE v_rp.id
                     WHEN 'rp-nrf' THEN round(v_base * 0.88 / 10) * 10
                     WHEN 'rp-solo' THEN round((v_base - 55) / 10) * 10
                     ELSE round(v_base / 10) * 10 END;
        INSERT INTO rates (id, property_id, rate_plan_id, room_type_id, date, price, min_los_override)
        VALUES ('rate-s116-' || v_rp.id || '-' || v_rt.id || '-' || to_char(v_d, 'YYYYMMDD'), v_prop, v_rp.id, v_rt.id,
                v_d, v_price,
                CASE WHEN extract(month FROM v_d) = 12 AND extract(day FROM v_d) BETWEEN 29 AND 31 THEN 3 END)
        ON CONFLICT DO NOTHING;
        v_d := v_d + 1;
      END LOOP;
    END LOOP;
  END LOOP;

  -- Pacote automático novo (os da 069 seguem válidos até 31/12).
  INSERT INTO package_deals (id, property_id, code, name, description, min_nights, max_nights, discount_type,
                             discount_value, includes_breakfast, includes_parking, includes_late_checkout,
                             valid_from, valid_to, applicable_rate_plan_ids, auto_apply, active)
  VALUES ('pkg-s116-fique4', v_prop, 'FIQUE4', 'Fique 4, pague 3',
          'Quatro noites ou mais: a diária mais baixa sai por nossa conta. Late check-out até 14h.',
          4, 7, 'free_nights', 1, false, false, true, v_today, v_today + 365, ARRAY['rp-bar', 'rp-solo'], true, true)
  ON CONFLICT DO NOTHING;

  -- 3 códigos promocionais do canal direto.
  INSERT INTO promo_codes (id, property_id, code, name, description, discount_type, discount_value, valid_from,
                           valid_to, max_uses, current_uses, min_total_amount, min_nights, applicable_rate_plan_ids,
                           applicable_channels, active)
  VALUES
    ('pc-s116-direto10', v_prop, 'DIRETO10', 'Reserva direta · 10%',
     'Desconto exclusivo para quem reserva no site do hotel.', 'percent', 10,
     v_today - 30, v_today + 365, 500, 3, 0, 1, NULL, ARRAY['direct'], true),
    ('pc-s116-verao27', v_prop, 'VERAO27', 'Verão 2027 · 15%',
     'Estadias de 2 noites ou mais entre dezembro e março.', 'percent', 15,
     v_today, v_today + 120, 200, 0, 800, 2, ARRAY['rp-bar', 'rp-solo'], ARRAY['direct'], true),
    ('pc-s116-fiquemais', v_prop, 'FIQUEMAIS', 'Fique mais · R$ 150',
     'R$ 150 de desconto em estadias de 3 noites ou mais.', 'fixed', 150,
     v_today, v_today + 180, 100, 0, 900, 3, NULL, ARRAY['direct'], true)
  ON CONFLICT DO NOTHING;

  -- Motor publicado
  INSERT INTO booking_engine_settings (
    property_id, slug, published, headline, about, accent_color, payment_mode, deposit_pct, payment_methods,
    hold_minutes, payment_window_minutes, max_rooms, max_nights, max_advance_days, min_advance_hours,
    service_fee_pct, service_fee_label, withdrawal_days, terms_text, contact_email, contact_phone,
    ota_commission_pct, google_feed_enabled
  ) VALUES (
    v_prop, 'hotel-boutique-demo', true,
    'Onze quartos e um jardim interno no coração dos Jardins.',
    'Um casarão de 1948 restaurado na Alameda Lorena, a duas quadras da Oscar Freire. Café da manhã com pães de fermentação natural, pátio com jabuticabeiras e equipe que chama você pelo nome.',
    '#1F5C5E', 'choice', 30, ARRAY['pix', 'card']::text[],
    15, 60, 4, 21, 365, 2,
    5, 'ISS', 7,
    'Check-in a partir das 15h e check-out até 11h. Crianças até 6 anos não pagam café da manhã. Pets não são permitidos. A reserva só é confirmada após o pagamento do valor escolhido (sinal ou total); o saldo, quando houver, é pago no check-in.',
    'reservas@hotelboutiquedemo.com.br', '+55 11 3061-4200',
    17, true
  )
  ON CONFLICT (property_id) DO NOTHING;

  -- Extras do checkout
  INSERT INTO booking_engine_extras (id, property_id, code, name, description, icon, price, pricing, max_qty,
                                     only_meal_plans, display_order)
  VALUES
    ('bx-s116-cafe', v_prop, 'CAFE', 'Café da manhã no jardim',
     'Buffet com pães de fermentação natural, frutas da estação e ovos do jeito que você preferir.',
     'Coffee', 65, 'per_guest_night', 1, ARRAY['ep'], 1),
    ('bx-s116-estac', v_prop, 'ESTACIONAMENTO', 'Estacionamento com manobrista',
     'Vaga coberta a 50 m do hotel, com manobrista 24h.', 'Car', 45, 'per_night', 2, NULL, 2),
    ('bx-s116-transfer', v_prop, 'TRANSFER_GRU', 'Transfer de Guarulhos',
     'Motorista bilíngue com placa de recepção. Até 3 passageiros e 4 malas.', 'Plane', 280, 'per_stay', 2, NULL, 3),
    ('bx-s116-late', v_prop, 'LATE_CHECKOUT', 'Late check-out até 16h',
     'Aproveite o último dia sem pressa. Sujeito à confirmação do hotel na véspera.', 'Clock', 180, 'per_stay', 1, NULL, 4),
    ('bx-s116-espumante', v_prop, 'ESPUMANTE', 'Espumante e flores na chegada',
     'Espumante Cave Geisse Brut e arranjo de flores do Ceagesp no quarto.', 'Wine', 220, 'per_stay', 1, NULL, 5),
    ('bx-s116-romance', v_prop, 'DECORACAO', 'Decoração romântica',
     'Pétalas, velas de led e cartão escrito à mão. Ideal para aniversários e pedidos.', 'Heart', 350, 'per_stay', 1, NULL, 6)
  ON CONFLICT DO NOTHING;

  -- Metabuscador: Google Hotel Center (aguardando verificação manual).
  INSERT INTO property_integrations (property_id, kind, provider, mode, status, config)
  VALUES (v_prop, 'metasearch', 'google_hotel', 'sandbox', 'pending',
          jsonb_build_object('partner_key', 'mobius_hotel_demo', 'hotel_id', v_prop))
  ON CONFLICT (property_id, kind) DO NOTHING;

  -- Funil dos últimos 30 dias (sessões únicas por etapa).
  INSERT INTO booking_funnel_events (property_id, session_id, step, day, source, created_at)
  SELECT v_prop,
         's116-' || to_char(s.d, 'YYYYMMDD') || '-' || s.i,
         st.step,
         s.d,
         (ARRAY['google_hotels', 'google_hotels', 'google_hotels', 'instagram', 'instagram', 'facebook',
                'direct', 'direct', 'site_widget', 'email'])[1 + (s.h2 % 10)],
         (s.d + time '08:00' + make_interval(mins => (s.h % 780))) AT TIME ZONE 'America/Sao_Paulo'
    FROM (
      SELECT d::date AS d, i,
             abs(hashtext(d::date::text || '-' || i)) % 1000 AS h,
             abs(hashtext('src' || d::date::text || '-' || i)) AS h2
        FROM generate_series(v_today - 29, v_today, interval '1 day') AS d
       CROSS JOIN LATERAL generate_series(1, 5 + abs(hashtext(d::date::text)) % 6) AS i
    ) s
   CROSS JOIN LATERAL (
     SELECT unnest(ARRAY['view', 'search', 'select', 'hold', 'checkout', 'paid']) AS step,
            unnest(ARRAY[1000, 480, 160, 70, 24, 14]) AS cutoff
   ) st
   WHERE s.h < st.cutoff
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'seed 116: % eventos de funil', v_n;
END
$seed$;

-- 6 reservas diretas com origens diferentes (Google FBL, Instagram, widget
-- do site, newsletter, WhatsApp, Facebook) — confirmadas, sinal, estadia
-- concluída, cancelada com estorno e uma aguardando Pix. Usa a mesma
-- precificação do motor (_book_quote) e marca as mensagens como enviadas
-- (o cron não escreve para hóspedes de demonstração).
CREATE OR REPLACE FUNCTION _book_seed_booking(p jsonb)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_prop        text := 'hc-demo-01';
  v_key         text := 'seed-116-' || (p ->> 'key');
  v_today       date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_ci          date := v_today + (p ->> 'check_in_offset')::int;
  v_nights      integer := (p ->> 'nights')::int;
  v_created     timestamptz := now() - make_interval(mins => (p ->> 'created_minutes_ago')::int);
  v_status      text := p ->> 'status';
  v_option      text := p ->> 'payment_option';
  v_method      text := p ->> 'payment_method';
  v_attr        jsonb := _book_attribution(p -> 'attribution');
  v_guest_id    text := 'hg-s116-' || (p ->> 'key');
  v_booking_id  text := 'dbk-s116-' || (p ->> 'key');
  v_pay_id      text := 'pay-s116-' || (p ->> 'key');
  v_extras      jsonb;
  v_req         jsonb;
  v_quote       jsonb;
  v_total       numeric;
  v_due         numeric;
  v_paid        numeric := 0;
  v_refund      numeric := 0;
  v_seq         integer;
  v_primary     text;
  v_line        jsonb;
  v_pos         integer := 0;
  v_count       integer;
  v_res_id      text;
  v_item_id     text;
  v_folio_id    text;
  v_code        text;
  v_res_status  text;
  v_item_status text;
  v_promo_id    text;
  v_adults      integer;
  v_children    integer;
  v_primary_res text;
  v_primary_fo  text;
  v_fi_pay      text;
  v_has109      boolean;
  v_notified    jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM direct_bookings WHERE property_id = v_prop AND idempotency_key = v_key) THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'qty', e.qty)), '[]'::jsonb) INTO v_extras
    FROM jsonb_to_recordset(coalesce(p -> 'extras', '[]'::jsonb)) AS e(code text, qty integer)
    JOIN booking_engine_extras x ON x.property_id = v_prop AND x.code = e.code;
  v_req := jsonb_build_object('check_in', v_ci, 'check_out', v_ci + v_nights, 'promo_code', p ->> 'promo_code',
                              'rooms', p -> 'rooms', 'extras', v_extras);
  v_quote := _book_quote(v_prop, v_req, NULL, true);
  IF NOT coalesce((v_quote ->> 'ok')::boolean, false) THEN
    RAISE NOTICE 'seed 116 % ignorado: %', p ->> 'key', v_quote;
    RETURN NULL;
  END IF;

  v_total := (v_quote -> 'totals' ->> 'total')::numeric;
  v_due := CASE WHEN v_option = 'deposit' THEN (v_quote -> 'totals' ->> 'deposit')::numeric ELSE v_total END;
  IF coalesce((p ->> 'paid')::boolean, false) THEN v_paid := v_due; END IF;
  IF v_status = 'cancelled' THEN v_refund := v_paid; END IF;
  v_count := jsonb_array_length(v_quote -> 'rooms');
  v_promo_id := CASE WHEN v_quote -> 'promo' ->> 'status' = 'applied' AND v_quote -> 'promo' ->> 'kind' = 'promo'
                     THEN v_quote -> 'promo' ->> 'id' END;
  SELECT coalesce(sum((l ->> 'adults')::int), 0), coalesce(sum((l ->> 'children')::int), 0)
    INTO v_adults, v_children FROM jsonb_array_elements(v_quote -> 'rooms') l;
  v_res_status := CASE v_status WHEN 'confirmed' THEN 'confirmed' WHEN 'pending' THEN 'tentative'
                                WHEN 'cancelled' THEN 'cancelled' ELSE 'checked_out' END;
  v_item_status := CASE v_status WHEN 'cancelled' THEN 'cancelled' WHEN 'checked_out' THEN 'checked_out' ELSE 'pending' END;
  v_notified := CASE v_status
    WHEN 'pending' THEN jsonb_build_object('received', jsonb_build_object('ok', true, 'channel', 'email', 'simulated', true, 'at', v_created))
    WHEN 'cancelled' THEN jsonb_build_object('confirmed', jsonb_build_object('ok', true, 'channel', 'email', 'simulated', true, 'at', v_created),
                                             'cancelled', jsonb_build_object('ok', true, 'channel', 'email', 'simulated', true, 'at', v_created + interval '1 day'))
    ELSE jsonb_build_object('confirmed', jsonb_build_object('ok', true, 'channel', 'email', 'simulated', true, 'at', v_created + interval '5 minutes'))
  END;

  INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number,
                            document_country, nationality, country, marketing_opt_in, notes, created_at)
  VALUES (v_guest_id, v_prop, p -> 'guest' ->> 'name', p -> 'guest' ->> 'email', p -> 'guest' ->> 'phone',
          CASE WHEN p -> 'guest' ->> 'cpf' IS NOT NULL THEN 'cpf' END, p -> 'guest' ->> 'cpf',
          'BR', 'BR', 'BR', coalesce((p -> 'guest' ->> 'opt_in')::boolean, false),
          'Cadastro pelo motor de reservas.', v_created)
  ON CONFLICT DO NOTHING;

  PERFORM pg_advisory_xact_lock(hashtextextended('mh_confcode:' || v_prop, 0));
  SELECT coalesce(max(substring(confirmation_code FROM 3)::integer), 0) INTO v_seq
    FROM reservations WHERE property_id = v_prop AND confirmation_code ~ '^(HC|DM|MH)[0-9]{1,9}$';
  v_primary := 'MH' || lpad((v_seq + 1)::text, 4, '0');

  INSERT INTO direct_bookings (
    id, property_id, code, manage_token, status, session_id, guest_id, guest_name, guest_email, guest_phone,
    check_in, check_out, nights, rooms_count, adults, children, rooms_amount, extras_amount, discount_amount,
    fee_amount, total_amount, payment_option, payment_method, amount_due_now, amount_paid, refunded_amount,
    payment_deadline, promo_code_id, quote, attribution, source, idempotency_key, terms_accepted_at,
    marketing_opt_in, arrival_time, special_requests, confirmed_at, cancelled_at, cancelled_by, cancel_reason,
    cancel_fee, notified, created_at, updated_at
  ) VALUES (
    v_booking_id, v_prop, v_primary, _book_token(),
    CASE v_status WHEN 'pending' THEN 'pending_payment' WHEN 'cancelled' THEN 'cancelled' ELSE 'confirmed' END,
    's116-session-' || (p ->> 'key'), v_guest_id, p -> 'guest' ->> 'name', p -> 'guest' ->> 'email', p -> 'guest' ->> 'phone',
    v_ci, v_ci + v_nights, v_nights, v_count, v_adults, v_children,
    (v_quote -> 'totals' ->> 'rooms_gross')::numeric, (v_quote -> 'totals' ->> 'extras')::numeric,
    (v_quote -> 'totals' ->> 'discount')::numeric, (v_quote -> 'totals' ->> 'fee')::numeric, v_total,
    v_option, v_method, v_due, v_paid, v_refund,
    CASE WHEN v_status = 'pending' THEN now() + interval '45 minutes' ELSE v_created + interval '1 hour' END,
    v_promo_id, v_quote, v_attr, coalesce(v_attr ->> 'source', 'direct'), v_key, v_created,
    coalesce((p -> 'guest' ->> 'opt_in')::boolean, false),
    CASE WHEN p ->> 'arrival_time' IS NOT NULL THEN (p ->> 'arrival_time')::time END, p ->> 'special_requests',
    CASE WHEN v_status IN ('confirmed', 'checked_out', 'cancelled') THEN v_created + interval '4 minutes' END,
    CASE WHEN v_status = 'cancelled' THEN v_created + interval '1 day' END,
    CASE WHEN v_status = 'cancelled' THEN 'guest' END,
    CASE WHEN v_status = 'cancelled' THEN 'Mudança de planos — viagem adiada.' END,
    CASE WHEN v_status = 'cancelled' THEN 0 END,
    v_notified, v_created, v_created + CASE WHEN v_status = 'cancelled' THEN interval '1 day' ELSE interval '4 minutes' END
  );

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_quote -> 'rooms') LOOP
    v_pos := v_pos + 1;
    v_seq := v_seq + 1;
    v_code := 'MH' || lpad(v_seq::text, 4, '0');
    v_res_id := 'res-s116-' || (p ->> 'key') || '-' || v_pos;
    v_item_id := 'ri-s116-' || (p ->> 'key') || '-' || v_pos;
    v_folio_id := 'fo-s116-' || (p ->> 'key') || '-' || v_pos;
    IF v_pos = 1 THEN v_primary_res := v_res_id; v_primary_fo := v_folio_id; END IF;

    INSERT INTO reservations (
      id, property_id, confirmation_code, channel, status, primary_guest_id, check_in_date, check_out_date, nights,
      adults, children, currency, subtotal_amount, tax_amount, extras_amount, discount_amount, total_amount,
      payment_status, arrival_time_estimate, special_requests, source_metadata, source_category, source_subcategory,
      commission_pct, commission_amount, promo_code_id, package_deal_id, cancellation_policy_snapshot,
      created_at, confirmed_at, checked_in_at, checked_out_at, cancelled_at, cancelled_reason
    ) VALUES (
      v_res_id, v_prop, v_code, 'direct', v_res_status, v_guest_id, v_ci, v_ci + v_nights, v_nights,
      (v_line ->> 'adults')::int, (v_line ->> 'children')::int, 'BRL',
      (v_line ->> 'subtotal')::numeric,
      (v_line ->> 'fee')::numeric + CASE WHEN v_pos = 1 THEN (v_quote -> 'totals' ->> 'extras_fee')::numeric ELSE 0 END,
      CASE WHEN v_pos = 1 THEN (v_quote -> 'totals' ->> 'extras')::numeric ELSE 0 END,
      (v_line ->> 'discount')::numeric,
      (v_line ->> 'total')::numeric + CASE WHEN v_pos = 1 THEN (v_quote -> 'totals' ->> 'extras')::numeric
                                                        + (v_quote -> 'totals' ->> 'extras_fee')::numeric ELSE 0 END,
      CASE WHEN v_status = 'cancelled' THEN 'refunded'
           WHEN v_paid <= 0 THEN 'unpaid'
           WHEN v_option = 'deposit' THEN 'partial' ELSE 'paid' END,
      CASE WHEN p ->> 'arrival_time' IS NOT NULL THEN (p ->> 'arrival_time')::time END, p ->> 'special_requests',
      jsonb_build_object('via', 'booking_engine', 'direct_booking_id', v_booking_id, 'booking_code', v_primary,
                         'room', v_pos, 'rooms', v_count, 'attribution', v_attr, 'seed', '116'),
      'direct', left('motor · ' || coalesce(v_attr ->> 'source', 'direct'), 80), 0, 0,
      CASE WHEN (v_line ->> 'promo_discount')::numeric > 0 THEN v_promo_id END,
      nullif(v_line ->> 'package_id', ''),
      (v_line -> 'policy') || jsonb_build_object('free_until_hours', coalesce((v_line -> 'policy' ->> 'free_until_hours')::int, 0),
                                                 'rate_plan_id', v_line ->> 'rate_plan_id', 'via', 'booking_engine'),
      v_created,
      CASE WHEN v_status <> 'pending' THEN v_created + interval '4 minutes' END,
      CASE WHEN v_status = 'checked_out' THEN (v_ci + time '15:40') AT TIME ZONE 'America/Sao_Paulo' END,
      CASE WHEN v_status = 'checked_out' THEN (v_ci + v_nights + time '10:50') AT TIME ZONE 'America/Sao_Paulo' END,
      CASE WHEN v_status = 'cancelled' THEN v_created + interval '1 day' END,
      CASE WHEN v_status = 'cancelled' THEN 'Cancelada pelo hóspede no motor · direito de arrependimento' END
    ) ON CONFLICT DO NOTHING;

    INSERT INTO reservation_items (
      id, reservation_id, property_id, room_type_id, room_id, rate_plan_id, check_in_date, check_out_date, nights,
      adults, children, rate_amount, tax_amount, extras_amount, discount_amount, total_amount, nightly_breakdown,
      status, created_at
    ) VALUES (
      v_item_id, v_res_id, v_prop, v_line ->> 'room_type_id', NULL, v_line ->> 'rate_plan_id', v_ci, v_ci + v_nights,
      v_nights, (v_line ->> 'adults')::int, (v_line ->> 'children')::int, (v_line ->> 'net')::numeric,
      (v_line ->> 'fee')::numeric, 0, (v_line ->> 'discount')::numeric, (v_line ->> 'total')::numeric,
      v_line -> 'nightly', v_item_status, v_created
    ) ON CONFLICT DO NOTHING;

    INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary,
                             actual_check_in_at, actual_check_out_at)
    VALUES ('gs-s116-' || (p ->> 'key') || '-' || v_pos, v_guest_id, v_item_id, v_prop, true,
            CASE WHEN v_status = 'checked_out' THEN (v_ci + time '15:40') AT TIME ZONE 'America/Sao_Paulo' END,
            CASE WHEN v_status = 'checked_out' THEN (v_ci + v_nights + time '10:50') AT TIME ZONE 'America/Sao_Paulo' END)
    ON CONFLICT DO NOTHING;

    INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id, status, currency, opened_at)
    VALUES (v_folio_id, v_prop, v_res_id, v_item_id, v_guest_id, 'open', 'BRL', v_created)
    ON CONFLICT DO NOTHING;

    INSERT INTO direct_booking_rooms (booking_id, reservation_id, property_id, position, line_total)
    VALUES (v_booking_id, v_res_id, v_prop, v_pos, (v_line ->> 'total')::numeric)
    ON CONFLICT DO NOTHING;

    IF v_promo_id IS NOT NULL AND (v_line ->> 'promo_discount')::numeric > 0 THEN
      INSERT INTO promo_code_uses (id, property_id, promo_code_id, reservation_id, applied_amount, applied_at)
      VALUES ('promouse_s116_' || (p ->> 'key') || '_' || v_pos, v_prop, v_promo_id, v_res_id,
              (v_line ->> 'promo_discount')::numeric, v_created)
      ON CONFLICT DO NOTHING;
    END IF;

    INSERT INTO event_log (event_type, source_service, property_id, actor_role, entity_type, entity_id, payload, created_at)
    VALUES ('reservation.created', 'platform', v_prop, 'guest', 'reservation', v_res_id,
            jsonb_build_object('via', 'booking_engine', 'confirmationCode', v_code, 'channel', 'direct',
                               'directBookingId', v_booking_id, 'source', v_attr ->> 'source', 'seed', '116'),
            v_created);
  END LOOP;

  UPDATE direct_bookings SET primary_reservation_id = v_primary_res, primary_folio_id = v_primary_fo
   WHERE id = v_booking_id;

  -- Extras e taxa no folio (como na confirmação real).
  IF v_status IN ('confirmed', 'checked_out') THEN
    PERFORM _book_post_charges(v_booking_id);
  END IF;
  -- Estadia concluída: diárias lançadas.
  IF v_status = 'checked_out' THEN
    PERFORM pms_post_missing_nightlies('fo-s116-' || (p ->> 'key') || '-' || n, 'ri-s116-' || (p ->> 'key') || '-' || n)
       FROM generate_series(1, v_count) n;
  END IF;

  -- Pagamento (registrado como cobrança de demonstração) + lançamento no folio.
  IF v_paid > 0 THEN
    INSERT INTO payments (id, property_id, folio_id, reservation_id, amount, currency, method, provider, external_id,
                          status, customer_name, customer_email, description, paid_at, refunded_at, refund_amount,
                          created_at, updated_at)
    VALUES (v_pay_id, v_prop, v_primary_fo, v_primary_res, v_paid, 'BRL', v_method, 'manual',
            'sim_' || replace(v_pay_id, '-', '_'),
            CASE WHEN v_refund > 0 THEN 'refunded' ELSE 'paid' END,
            p -> 'guest' ->> 'name', p -> 'guest' ->> 'email',
            CASE WHEN v_option = 'deposit' THEN 'Sinal' ELSE 'Pagamento' END || ' · reserva direta ' || v_primary,
            v_created + interval '3 minutes',
            CASE WHEN v_refund > 0 THEN v_created + interval '1 day' END,
            CASE WHEN v_refund > 0 THEN v_refund END,
            v_created, v_created + interval '3 minutes')
    ON CONFLICT DO NOTHING;

    v_fi_pay := 'fi-pay-s116-' || (p ->> 'key');
    INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount,
                             payment_method, reference, metadata)
    VALUES (v_fi_pay, v_primary_fo, v_prop, 'payment', v_created + interval '3 minutes',
            CASE WHEN v_method = 'pix' THEN 'Pagamento Pix' ELSE 'Pagamento cartão' END || ' · motor · demonstração',
            1, -v_paid, -v_paid, CASE WHEN v_method = 'pix' THEN 'pix' ELSE 'card_credit' END, v_pay_id,
            jsonb_build_object('payment_id', v_pay_id, 'provider', 'simulated', 'simulated', true, 'direct_booking_id', v_booking_id))
    ON CONFLICT DO NOTHING;
    UPDATE folios SET total_payments = total_payments + v_paid, balance = balance - v_paid WHERE id = v_primary_fo;

    IF v_refund > 0 THEN
      INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount,
                               payment_method, reference, metadata)
      VALUES ('fi-rfd-s116-' || (p ->> 'key'), v_primary_fo, v_prop, 'refund', v_created + interval '1 day',
              'Estorno Pix · cancelamento no prazo de arrependimento', 1, v_refund, v_refund,
              CASE WHEN v_method = 'pix' THEN 'pix' ELSE 'card_credit' END, v_pay_id,
              jsonb_build_object('payment_id', v_pay_id, 'refund', true, 'direct_booking_id', v_booking_id))
      ON CONFLICT DO NOTHING;
      UPDATE folios SET total_payments = total_payments - v_refund, balance = balance + v_refund WHERE id = v_primary_fo;
    END IF;

    INSERT INTO direct_booking_charges (payment_id, booking_id, property_id, kind, amount, method, status, simulated, created_at, updated_at)
    VALUES (v_pay_id, v_booking_id, v_prop, CASE WHEN v_option = 'deposit' THEN 'deposit' ELSE 'full' END, v_paid,
            v_method, CASE WHEN v_refund > 0 THEN 'refunded' ELSE 'paid' END, true, v_created, v_created + interval '3 minutes')
    ON CONFLICT DO NOTHING;

    -- Colunas da 109 (pagamentos por hotel), quando presentes.
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'reference_type')
      INTO v_has109;
    IF v_has109 THEN
      EXECUTE 'UPDATE payments SET reference_type = $1, reference_id = $2, simulated = true, mode = $3,
                                   folio_item_id = $4, provider_data = provider_data || $5
                WHERE id = $6'
        USING 'booking', v_primary_res, 'sandbox', v_fi_pay,
              jsonb_build_object('paid_method', v_method, 'seed', '116'), v_pay_id;
    END IF;
  END IF;

  IF v_status = 'cancelled' THEN
    UPDATE folios SET status = 'voided' WHERE reservation_id IN (
      SELECT reservation_id FROM direct_booking_rooms WHERE booking_id = v_booking_id) AND id <> v_primary_fo;
    UPDATE folios SET status = 'settled', settled_at = v_created + interval '1 day', closed_at = v_created + interval '1 day'
     WHERE id = v_primary_fo AND balance = 0;
  ELSIF v_status = 'checked_out' THEN
    UPDATE folios SET status = 'settled', settled_at = (v_ci + v_nights + time '10:50') AT TIME ZONE 'America/Sao_Paulo',
                      closed_at = (v_ci + v_nights + time '10:50') AT TIME ZONE 'America/Sao_Paulo'
     WHERE reservation_id IN (SELECT reservation_id FROM direct_booking_rooms WHERE booking_id = v_booking_id)
       AND balance <= 0.01;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_role, entity_type, entity_id, payload, created_at)
  VALUES ('direct_booking.created', 'platform', v_prop, 'guest', 'direct_booking', v_booking_id,
          jsonb_build_object('code', v_primary, 'total', v_total, 'source', v_attr ->> 'source', 'seed', '116'), v_created);
  RETURN v_booking_id;
END;
$$;

DO $seed_bookings$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM booking_engine_settings WHERE property_id = 'hc-demo-01') THEN
    RETURN;
  END IF;

  -- 4 · Newsletter · estadia concluída no mês passado
  PERFORM _book_seed_booking(jsonb_build_object(
    'key', '04', 'status', 'checked_out', 'paid', true, 'payment_option', 'full', 'payment_method', 'card',
    'check_in_offset', -16, 'nights', 3, 'created_minutes_ago', 40 * 1440,
    'guest', jsonb_build_object('name', 'Henrique Vasconcelos Prado', 'email', 'hvprado@gmail.com',
                                'phone', '+5531991227845', 'opt_in', true),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-dlx', 'rate_plan_id', 'rp-bar', 'adults', 2, 'children', 1)),
    'extras', jsonb_build_array(jsonb_build_object('code', 'LATE_CHECKOUT', 'qty', 1)),
    'attribution', jsonb_build_object('utm_source', 'newsletter', 'utm_medium', 'email', 'utm_campaign', 'outubro_jardins')));

  -- 1 · Google Free Booking Link · Deluxe · pago integral no cartão
  PERFORM _book_seed_booking(jsonb_build_object(
    'key', '01', 'status', 'confirmed', 'paid', true, 'payment_option', 'full', 'payment_method', 'card',
    'check_in_offset', 12, 'nights', 2, 'created_minutes_ago', 9 * 1440 + 312,
    'guest', jsonb_build_object('name', 'Renata Figueiredo Lima', 'email', 'renata.figueiredo@gmail.com',
                                'phone', '+5511987412233', 'opt_in', true),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-dlx', 'rate_plan_id', 'rp-bar', 'adults', 2, 'children', 0)),
    'extras', jsonb_build_array(jsonb_build_object('code', 'ESTACIONAMENTO', 'qty', 1)),
    'arrival_time', '16:30',
    'attribution', jsonb_build_object('utm_source', 'google', 'utm_medium', 'free_booking_link',
                                      'utm_campaign', 'hotel_center', 'landing', '/book/hotel-boutique-demo')));

  -- 2 · Instagram (link da bio) · Suíte com Pacote Romântico · sinal 30% via Pix
  PERFORM _book_seed_booking(jsonb_build_object(
    'key', '02', 'status', 'confirmed', 'paid', true, 'payment_option', 'deposit', 'payment_method', 'pix',
    'check_in_offset', 20, 'nights', 3, 'created_minutes_ago', 6 * 1440 + 95,
    'guest', jsonb_build_object('name', 'Thiago Moreira Bastos', 'email', 'thiago.bastos@outlook.com',
                                'phone', '+5521998104477'),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-ste', 'rate_plan_id', 'rp-bar',
                                                  'package_id', 'pkg-romantico', 'adults', 2, 'children', 0)),
    'promo_code', 'ROMANTICO',
    'extras', jsonb_build_array(jsonb_build_object('code', 'ESPUMANTE', 'qty', 1)),
    'special_requests', 'Pedido de casamento na primeira noite — por favor, discrição.',
    'attribution', jsonb_build_object('utm_source', 'instagram', 'utm_medium', 'social', 'utm_campaign', 'bio_link')));

  -- 5 · WhatsApp · cancelada no prazo de arrependimento, estorno integral
  PERFORM _book_seed_booking(jsonb_build_object(
    'key', '05', 'status', 'cancelled', 'paid', true, 'payment_option', 'full', 'payment_method', 'pix',
    'check_in_offset', 35, 'nights', 2, 'created_minutes_ago', 5 * 1440 + 210,
    'guest', jsonb_build_object('name', 'Juliana Arantes Costa', 'email', 'ju.arantes@gmail.com',
                                'phone', '+5511994556012'),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-std', 'rate_plan_id', 'rp-bar', 'adults', 2, 'children', 0)),
    'attribution', jsonb_build_object('utm_source', 'whatsapp', 'utm_medium', 'chat', 'utm_campaign', 'atendimento')));

  -- 3 · Widget no site do hotel · 2 quartos Standard não reembolsáveis · DIRETO10
  PERFORM _book_seed_booking(jsonb_build_object(
    'key', '03', 'status', 'confirmed', 'paid', true, 'payment_option', 'full', 'payment_method', 'pix',
    'check_in_offset', 7, 'nights', 3, 'created_minutes_ago', 3 * 1440 + 640,
    'guest', jsonb_build_object('name', 'Carolina Okamoto Reis', 'email', 'carolina.okamoto@yahoo.com.br',
                                'phone', '+5511976338120', 'cpf', '52998224725'),
    'rooms', jsonb_build_array(
      jsonb_build_object('room_type_id', 'rt-std', 'rate_plan_id', 'rp-nrf', 'adults', 2, 'children', 0),
      jsonb_build_object('room_type_id', 'rt-std', 'rate_plan_id', 'rp-nrf', 'adults', 2, 'children', 0)),
    'promo_code', 'DIRETO10',
    'extras', jsonb_build_array(jsonb_build_object('code', 'TRANSFER_GRU', 'qty', 2)),
    'arrival_time', '14:00',
    'attribution', jsonb_build_object('utm_medium', 'widget', 'embed_host', 'www.hotelboutiquedemo.com.br',
                                      'referrer', 'www.hotelboutiquedemo.com.br')));

  -- 6 · Facebook Ads · só hospedagem + café avulso · aguardando o Pix do sinal
  PERFORM _book_seed_booking(jsonb_build_object(
    'key', '06', 'status', 'pending', 'paid', false, 'payment_option', 'deposit', 'payment_method', 'pix',
    'check_in_offset', 30, 'nights', 2, 'created_minutes_ago', 12,
    'guest', jsonb_build_object('name', 'Marcelo Antunes Ribeiro', 'email', 'marcelo.antunes@hotmail.com',
                                'phone', '+5541988871203'),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'rt-dlx', 'rate_plan_id', 'rp-solo', 'adults', 2, 'children', 0)),
    'extras', jsonb_build_array(jsonb_build_object('code', 'CAFE', 'qty', 1)),
    'attribution', jsonb_build_object('utm_source', 'facebook', 'utm_medium', 'paid_social',
                                      'utm_campaign', 'verao_jardins', 'fbclid', 'IwAR2demo')));
END
$seed_bookings$;

DROP FUNCTION _book_seed_booking(jsonb);

COMMIT;
