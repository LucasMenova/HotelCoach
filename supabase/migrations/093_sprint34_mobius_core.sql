-- Migration 093: Sprint 34 — Möbius core (mobilidade urbana).
--
-- Marketplace de motoristas autônomos integrado ao Domus PMS.
-- Schema isolado com prefix mob_* — preparado pra extrair em service
-- standalone no futuro. Cada registro tem operator_id (= property_id
-- quando integrado a um hotel Domus, ou outros tenants no MVP futuro).
--
-- Pricing Uber-style: base + km + minuto + dynamic surge + categoria + hora.
-- Tudo configurável via mob_pricing_config (1 linha por operador).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. mob_drivers — motoristas parceiros (KYC controlado pelo Mobius)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_drivers (
  id              text PRIMARY KEY,
  profile_id      text REFERENCES profiles(id), -- vincula ao staff_role='driver' se for funcionário
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  full_name       text NOT NULL,
  doc_cpf         text NOT NULL,
  cnh_number      text NOT NULL,
  cnh_category    text NOT NULL DEFAULT 'B' CHECK (cnh_category IN ('B','C','D','E')),
  cnh_expires     date NOT NULL,
  phone           text NOT NULL,
  email           text,
  photo_url       text,
  bio             text,
  -- KYC
  kyc_status      text NOT NULL DEFAULT 'pending'
                  CHECK (kyc_status IN ('pending','reviewing','approved','rejected','suspended')),
  kyc_approved_at timestamptz,
  kyc_approved_by text REFERENCES profiles(id),
  kyc_rejection_reason text,
  background_check_url text, -- antecedentes criminais
  -- Operacional
  status          text NOT NULL DEFAULT 'offline'
                  CHECK (status IN ('offline','available','busy','on_break')),
  current_lat     numeric(10,7),
  current_lng     numeric(10,7),
  location_updated_at timestamptz,
  rating          numeric(3,2) NOT NULL DEFAULT 5.00 CHECK (rating >= 0 AND rating <= 5),
  total_rides     integer NOT NULL DEFAULT 0,
  -- Comissão (override do default do operador)
  commission_pct  numeric(5,2), -- nullable: usa default do operador se NULL
  -- Veículo principal (1:1 simplificado no MVP)
  primary_vehicle_id text,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mob_drivers_operator ON mob_drivers(operator_id);
CREATE INDEX IF NOT EXISTS idx_mob_drivers_kyc ON mob_drivers(operator_id, kyc_status);
CREATE INDEX IF NOT EXISTS idx_mob_drivers_available ON mob_drivers(operator_id) WHERE status = 'available' AND kyc_status = 'approved';

ALTER TABLE mob_drivers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_drivers_read ON mob_drivers;
CREATE POLICY mob_drivers_read ON mob_drivers FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_drivers_write ON mob_drivers;
CREATE POLICY mob_drivers_write ON mob_drivers FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 2. mob_vehicles — veículos
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_vehicles (
  id              text PRIMARY KEY,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  plate           text NOT NULL,
  model           text NOT NULL,
  brand           text NOT NULL,
  year            integer NOT NULL,
  color           text,
  category        text NOT NULL
                  CHECK (category IN ('standard','executive','suv','van','luxury','armored')),
  capacity        integer NOT NULL DEFAULT 4 CHECK (capacity > 0),
  photo_url       text,
  -- Quem opera
  driver_id       text REFERENCES mob_drivers(id), -- principal
  is_hotel_owned  boolean NOT NULL DEFAULT false, -- Mercedes da casa = true
  insurance_expires date,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operator_id, plate)
);

CREATE INDEX IF NOT EXISTS idx_mob_vehicles_operator ON mob_vehicles(operator_id);
CREATE INDEX IF NOT EXISTS idx_mob_vehicles_category ON mob_vehicles(operator_id, category);

ALTER TABLE mob_vehicles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_vehicles_read ON mob_vehicles;
CREATE POLICY mob_vehicles_read ON mob_vehicles FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_vehicles_write ON mob_vehicles;
CREATE POLICY mob_vehicles_write ON mob_vehicles FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

ALTER TABLE mob_drivers
  ADD CONSTRAINT mob_drivers_primary_vehicle_fk
  FOREIGN KEY (primary_vehicle_id) REFERENCES mob_vehicles(id) DEFERRABLE INITIALLY DEFERRED;

-- ═══════════════════════════════════════════════════════════════════
-- 3. mob_zones — zonas pra pricing fixo (aeroporto, centro, etc)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_zones (
  id              text PRIMARY KEY,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  kind            text NOT NULL DEFAULT 'landmark'
                  CHECK (kind IN ('airport','landmark','district','hotel','event_venue')),
  description     text,
  center_lat      numeric(10,7),
  center_lng      numeric(10,7),
  radius_km       numeric(6,2) DEFAULT 1.0,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mob_zones_operator ON mob_zones(operator_id);

ALTER TABLE mob_zones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_zones_read ON mob_zones;
CREATE POLICY mob_zones_read ON mob_zones FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_zones_write ON mob_zones;
CREATE POLICY mob_zones_write ON mob_zones FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 4. mob_pricing_config — config Uber-style por operador
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_pricing_config (
  operator_id     text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  -- Bandeirada por categoria
  base_standard   numeric(10,2) NOT NULL DEFAULT 8.00,
  base_executive  numeric(10,2) NOT NULL DEFAULT 15.00,
  base_suv        numeric(10,2) NOT NULL DEFAULT 18.00,
  base_van        numeric(10,2) NOT NULL DEFAULT 22.00,
  base_luxury     numeric(10,2) NOT NULL DEFAULT 30.00,
  base_armored    numeric(10,2) NOT NULL DEFAULT 50.00,
  -- Por km
  per_km_standard   numeric(10,2) NOT NULL DEFAULT 2.50,
  per_km_executive  numeric(10,2) NOT NULL DEFAULT 4.50,
  per_km_suv        numeric(10,2) NOT NULL DEFAULT 5.80,
  per_km_van        numeric(10,2) NOT NULL DEFAULT 6.50,
  per_km_luxury     numeric(10,2) NOT NULL DEFAULT 9.00,
  per_km_armored    numeric(10,2) NOT NULL DEFAULT 14.00,
  -- Por minuto (parado/lento)
  per_min_standard  numeric(10,2) NOT NULL DEFAULT 0.40,
  per_min_executive numeric(10,2) NOT NULL DEFAULT 0.70,
  per_min_suv       numeric(10,2) NOT NULL DEFAULT 0.80,
  per_min_van       numeric(10,2) NOT NULL DEFAULT 0.90,
  per_min_luxury    numeric(10,2) NOT NULL DEFAULT 1.20,
  per_min_armored   numeric(10,2) NOT NULL DEFAULT 1.80,
  -- Mínimo
  min_fare_standard numeric(10,2) NOT NULL DEFAULT 25.00,
  min_fare_executive numeric(10,2) NOT NULL DEFAULT 45.00,
  min_fare_suv     numeric(10,2) NOT NULL DEFAULT 55.00,
  min_fare_van     numeric(10,2) NOT NULL DEFAULT 65.00,
  min_fare_luxury  numeric(10,2) NOT NULL DEFAULT 90.00,
  min_fare_armored numeric(10,2) NOT NULL DEFAULT 150.00,
  -- Surge: multiplier dinâmico (1.0 = normal, 2.5 = pico extremo)
  surge_enabled       boolean NOT NULL DEFAULT true,
  surge_min           numeric(4,2) NOT NULL DEFAULT 1.00 CHECK (surge_min >= 1.0),
  surge_max           numeric(4,2) NOT NULL DEFAULT 2.50 CHECK (surge_max >= 1.0),
  surge_demand_threshold numeric(4,2) NOT NULL DEFAULT 1.5, -- requests/drivers > N → surge
  -- Hora pico (multiplicador adicional, janela configurável)
  peak_enabled    boolean NOT NULL DEFAULT true,
  peak_pct        numeric(5,2) NOT NULL DEFAULT 20.00, -- +20%
  peak_windows    jsonb NOT NULL DEFAULT '[{"days":[1,2,3,4,5],"start":"18:00","end":"22:00"}]'::jsonb,
  -- Hora noturna
  night_enabled   boolean NOT NULL DEFAULT true,
  night_pct       numeric(5,2) NOT NULL DEFAULT 30.00, -- +30%
  night_start     time NOT NULL DEFAULT '23:00',
  night_end       time NOT NULL DEFAULT '05:00',
  -- Fee Möbius (% sobre valor da corrida) — zerado no MVP
  mobius_fee_pct  numeric(5,2) NOT NULL DEFAULT 0.00,
  -- Comissão default operador (do que sobra após fee Mobius)
  default_commission_pct numeric(5,2) NOT NULL DEFAULT 20.00,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text REFERENCES profiles(id)
);

ALTER TABLE mob_pricing_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_pricing_config_read ON mob_pricing_config;
CREATE POLICY mob_pricing_config_read ON mob_pricing_config FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_pricing_config_write ON mob_pricing_config;
CREATE POLICY mob_pricing_config_write ON mob_pricing_config FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 5. mob_tour_packages — passeios signature
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_tour_packages (
  id              text PRIMARY KEY,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text,
  duration_hours  numeric(4,1) NOT NULL CHECK (duration_hours > 0),
  price           numeric(12,2) NOT NULL CHECK (price >= 0),
  required_category text NOT NULL DEFAULT 'executive'
                  CHECK (required_category IN ('standard','executive','suv','van','luxury','armored')),
  max_pax         integer NOT NULL DEFAULT 4,
  itinerary       jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{stop_name, duration_min, description}]
  highlights      text[] DEFAULT ARRAY[]::text[],
  photo_url       text,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mob_tour_packages_operator ON mob_tour_packages(operator_id);

ALTER TABLE mob_tour_packages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_tour_packages_read ON mob_tour_packages;
CREATE POLICY mob_tour_packages_read ON mob_tour_packages FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_tour_packages_write ON mob_tour_packages;
CREATE POLICY mob_tour_packages_write ON mob_tour_packages FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 6. mob_ride_requests — pedido do hóspede
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_ride_requests (
  id              text PRIMARY KEY,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id  text REFERENCES reservations(id), -- se hóspede in-house
  guest_name      text NOT NULL,
  guest_phone     text,
  guest_email     text,
  kind            text NOT NULL
                  CHECK (kind IN ('on_demand','scheduled','transfer','hourly','tour')),
  -- Origem/destino
  pickup_address  text,
  pickup_lat      numeric(10,7),
  pickup_lng      numeric(10,7),
  pickup_zone_id  text REFERENCES mob_zones(id),
  dropoff_address text,
  dropoff_lat     numeric(10,7),
  dropoff_lng     numeric(10,7),
  dropoff_zone_id text REFERENCES mob_zones(id),
  -- Modalidade
  scheduled_at    timestamptz, -- pra scheduled
  duration_hours  numeric(4,1), -- pra hourly (à disposição)
  tour_package_id text REFERENCES mob_tour_packages(id),
  -- Preferências
  vehicle_category text NOT NULL DEFAULT 'standard'
                  CHECK (vehicle_category IN ('standard','executive','suv','van','luxury','armored')),
  pax             integer NOT NULL DEFAULT 1 CHECK (pax > 0),
  special_requests text,
  -- Estimativa + valor final
  estimated_distance_km numeric(8,2),
  estimated_duration_min integer,
  estimated_price numeric(12,2) NOT NULL DEFAULT 0,
  -- Status
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','matching','assigned','accepted','in_progress','completed','cancelled','expired')),
  cancelled_at    timestamptz,
  cancellation_reason text,
  cancelled_by    text, -- 'guest' | 'driver' | 'manager' | 'system'
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mob_ride_requests_operator ON mob_ride_requests(operator_id);
CREATE INDEX IF NOT EXISTS idx_mob_ride_requests_status ON mob_ride_requests(operator_id, status);
CREATE INDEX IF NOT EXISTS idx_mob_ride_requests_reservation ON mob_ride_requests(reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mob_ride_requests_pending ON mob_ride_requests(operator_id, created_at)
  WHERE status IN ('pending','matching');

ALTER TABLE mob_ride_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_ride_requests_read ON mob_ride_requests;
CREATE POLICY mob_ride_requests_read ON mob_ride_requests FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_ride_requests_write ON mob_ride_requests;
CREATE POLICY mob_ride_requests_write ON mob_ride_requests FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 7. mob_ride_assignments — oferta enviada pro motorista (auto-broadcast)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_ride_assignments (
  id              text PRIMARY KEY,
  request_id      text NOT NULL REFERENCES mob_ride_requests(id) ON DELETE CASCADE,
  driver_id       text NOT NULL REFERENCES mob_drivers(id) ON DELETE CASCADE,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'offered'
                  CHECK (status IN ('offered','accepted','declined','expired','cancelled')),
  offered_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL DEFAULT (now() + interval '90 seconds'),
  accepted_at     timestamptz,
  declined_at     timestamptz,
  decline_reason  text,
  distance_to_pickup_km numeric(6,2),
  UNIQUE (request_id, driver_id)
);

CREATE INDEX IF NOT EXISTS idx_mob_ride_assignments_request ON mob_ride_assignments(request_id);
CREATE INDEX IF NOT EXISTS idx_mob_ride_assignments_driver ON mob_ride_assignments(driver_id, status);

ALTER TABLE mob_ride_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_ride_assignments_read ON mob_ride_assignments;
CREATE POLICY mob_ride_assignments_read ON mob_ride_assignments FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_ride_assignments_write ON mob_ride_assignments;
CREATE POLICY mob_ride_assignments_write ON mob_ride_assignments FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 8. mob_rides — corridas (em curso + histórico)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_rides (
  id              text PRIMARY KEY,
  request_id      text NOT NULL REFERENCES mob_ride_requests(id),
  driver_id       text NOT NULL REFERENCES mob_drivers(id),
  vehicle_id      text REFERENCES mob_vehicles(id),
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'driver_en_route'
                  CHECK (status IN ('driver_en_route','arrived_at_pickup','in_progress','completed','cancelled')),
  -- Timestamps do flow
  driver_assigned_at timestamptz NOT NULL DEFAULT now(),
  driver_arrived_at  timestamptz,
  ride_started_at    timestamptz,
  ride_ended_at      timestamptz,
  cancelled_at       timestamptz,
  -- Métricas reais
  distance_km     numeric(8,2),
  duration_min    integer,
  -- Pricing
  base_amount     numeric(12,2) NOT NULL DEFAULT 0,
  km_amount       numeric(12,2) NOT NULL DEFAULT 0,
  time_amount     numeric(12,2) NOT NULL DEFAULT 0,
  surge_multiplier numeric(4,2) NOT NULL DEFAULT 1.00,
  peak_pct        numeric(5,2) NOT NULL DEFAULT 0,
  night_pct       numeric(5,2) NOT NULL DEFAULT 0,
  subtotal        numeric(12,2) NOT NULL DEFAULT 0,
  tolls_amount    numeric(12,2) NOT NULL DEFAULT 0,
  tip_amount      numeric(12,2) NOT NULL DEFAULT 0,
  total_amount    numeric(12,2) NOT NULL DEFAULT 0,
  -- Splits
  mobius_fee      numeric(12,2) NOT NULL DEFAULT 0,
  operator_commission numeric(12,2) NOT NULL DEFAULT 0,
  driver_earnings numeric(12,2) NOT NULL DEFAULT 0,
  -- Pagamento
  payment_method  text CHECK (payment_method IN ('charge_to_room','cash','card_credit','card_debit','pix','voucher')),
  folio_id        text REFERENCES folios(id),
  folio_item_id   text REFERENCES folio_items(id),
  reference       text, -- Pix txn id, cartão last 4
  notes           text,
  cancellation_reason text,
  cancelled_by    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mob_rides_operator ON mob_rides(operator_id);
CREATE INDEX IF NOT EXISTS idx_mob_rides_driver ON mob_rides(driver_id);
CREATE INDEX IF NOT EXISTS idx_mob_rides_status ON mob_rides(operator_id, status);
CREATE INDEX IF NOT EXISTS idx_mob_rides_active ON mob_rides(operator_id) WHERE status IN ('driver_en_route','arrived_at_pickup','in_progress');

ALTER TABLE mob_rides ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_rides_read ON mob_rides;
CREATE POLICY mob_rides_read ON mob_rides FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_rides_write ON mob_rides;
CREATE POLICY mob_rides_write ON mob_rides FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 9. mob_ride_locations — GPS pings (retention 30d)
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_ride_locations (
  id              bigserial PRIMARY KEY,
  ride_id         text NOT NULL REFERENCES mob_rides(id) ON DELETE CASCADE,
  driver_id       text NOT NULL REFERENCES mob_drivers(id) ON DELETE CASCADE,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  lat             numeric(10,7) NOT NULL,
  lng             numeric(10,7) NOT NULL,
  speed_kmh       numeric(6,2),
  recorded_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mob_ride_locations_ride ON mob_ride_locations(ride_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_mob_ride_locations_driver ON mob_ride_locations(driver_id, recorded_at);

ALTER TABLE mob_ride_locations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_ride_locations_read ON mob_ride_locations;
CREATE POLICY mob_ride_locations_read ON mob_ride_locations FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_ride_locations_write ON mob_ride_locations;
CREATE POLICY mob_ride_locations_write ON mob_ride_locations FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 10. mob_ratings — avaliação pós-corrida
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS mob_ratings (
  id              text PRIMARY KEY,
  ride_id         text NOT NULL REFERENCES mob_rides(id) ON DELETE CASCADE,
  driver_id       text NOT NULL REFERENCES mob_drivers(id) ON DELETE CASCADE,
  operator_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_stars     integer NOT NULL CHECK (guest_stars >= 1 AND guest_stars <= 5),
  guest_comment   text,
  driver_stars    integer CHECK (driver_stars >= 1 AND driver_stars <= 5),
  driver_comment  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id)
);

CREATE INDEX IF NOT EXISTS idx_mob_ratings_driver ON mob_ratings(driver_id);

ALTER TABLE mob_ratings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mob_ratings_read ON mob_ratings;
CREATE POLICY mob_ratings_read ON mob_ratings FOR SELECT
  USING (operator_id IN (SELECT property_id FROM user_property_ids()));
DROP POLICY IF EXISTS mob_ratings_write ON mob_ratings;
CREATE POLICY mob_ratings_write ON mob_ratings FOR ALL
  USING (operator_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (operator_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- RPCs
-- ═══════════════════════════════════════════════════════════════════

-- mob_get_pricing_config — lê config (cria default se não existir)
CREATE OR REPLACE FUNCTION mob_get_pricing_config()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_row mob_pricing_config%ROWTYPE;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT * INTO v_row FROM mob_pricing_config WHERE operator_id = v_pid;
  IF NOT FOUND THEN
    INSERT INTO mob_pricing_config (operator_id) VALUES (v_pid)
    RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object('ok', true, 'config', to_jsonb(v_row));
END $$;

GRANT EXECUTE ON FUNCTION mob_get_pricing_config() TO authenticated;

-- mob_update_pricing_config
CREATE OR REPLACE FUNCTION mob_update_pricing_config(p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_actor text;
  v_keys text[] := ARRAY[
    'base_standard','base_executive','base_suv','base_van','base_luxury','base_armored',
    'per_km_standard','per_km_executive','per_km_suv','per_km_van','per_km_luxury','per_km_armored',
    'per_min_standard','per_min_executive','per_min_suv','per_min_van','per_min_luxury','per_min_armored',
    'min_fare_standard','min_fare_executive','min_fare_suv','min_fare_van','min_fare_luxury','min_fare_armored',
    'surge_min','surge_max','surge_demand_threshold','peak_pct','night_pct',
    'mobius_fee_pct','default_commission_pct'
  ];
  v_key text; v_sql text;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  -- Garante row existe
  INSERT INTO mob_pricing_config (operator_id) VALUES (v_pid) ON CONFLICT DO NOTHING;

  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  -- Aplica numeric keys do patch
  FOREACH v_key IN ARRAY v_keys LOOP
    IF p_patch ? v_key THEN
      EXECUTE format('UPDATE mob_pricing_config SET %I = $1 WHERE operator_id = $2',
        v_key) USING (p_patch->>v_key)::numeric, v_pid;
    END IF;
  END LOOP;

  -- Boolean flags
  FOR v_key IN SELECT unnest(ARRAY['surge_enabled','peak_enabled','night_enabled']) LOOP
    IF p_patch ? v_key THEN
      EXECUTE format('UPDATE mob_pricing_config SET %I = $1 WHERE operator_id = $2',
        v_key) USING (p_patch->>v_key)::boolean, v_pid;
    END IF;
  END LOOP;

  -- Time keys
  FOR v_key IN SELECT unnest(ARRAY['night_start','night_end']) LOOP
    IF p_patch ? v_key THEN
      EXECUTE format('UPDATE mob_pricing_config SET %I = $1 WHERE operator_id = $2',
        v_key) USING (p_patch->>v_key)::time, v_pid;
    END IF;
  END LOOP;

  IF p_patch ? 'peak_windows' THEN
    UPDATE mob_pricing_config SET peak_windows = p_patch->'peak_windows' WHERE operator_id = v_pid;
  END IF;

  UPDATE mob_pricing_config SET updated_at = now(), updated_by = v_actor WHERE operator_id = v_pid;

  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION mob_update_pricing_config(jsonb) TO authenticated;

-- mob_calc_fare — calculadora Uber-style
CREATE OR REPLACE FUNCTION mob_calc_fare(
  p_category text,
  p_distance_km numeric,
  p_duration_min integer,
  p_at timestamptz DEFAULT now()
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text; v_cfg mob_pricing_config%ROWTYPE;
  v_base numeric; v_per_km numeric; v_per_min numeric; v_min_fare numeric;
  v_surge numeric := 1.0;
  v_peak_pct numeric := 0; v_night_pct numeric := 0;
  v_demand_drivers integer; v_demand_requests integer; v_demand_ratio numeric;
  v_dow integer; v_t time;
  v_window jsonb; v_mb_fee_pct numeric; v_op_comm_pct numeric;
  v_subtotal numeric; v_total numeric;
  v_mb_fee numeric; v_op_comm numeric; v_drv numeric;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT * INTO v_cfg FROM mob_pricing_config WHERE operator_id = v_pid;
  IF NOT FOUND THEN
    INSERT INTO mob_pricing_config (operator_id) VALUES (v_pid) RETURNING * INTO v_cfg;
  END IF;

  -- Resolve preços por categoria
  v_base := CASE p_category
    WHEN 'standard'  THEN v_cfg.base_standard
    WHEN 'executive' THEN v_cfg.base_executive
    WHEN 'suv'       THEN v_cfg.base_suv
    WHEN 'van'       THEN v_cfg.base_van
    WHEN 'luxury'    THEN v_cfg.base_luxury
    WHEN 'armored'   THEN v_cfg.base_armored
    ELSE v_cfg.base_standard END;
  v_per_km := CASE p_category
    WHEN 'standard'  THEN v_cfg.per_km_standard
    WHEN 'executive' THEN v_cfg.per_km_executive
    WHEN 'suv'       THEN v_cfg.per_km_suv
    WHEN 'van'       THEN v_cfg.per_km_van
    WHEN 'luxury'    THEN v_cfg.per_km_luxury
    WHEN 'armored'   THEN v_cfg.per_km_armored END;
  v_per_min := CASE p_category
    WHEN 'standard'  THEN v_cfg.per_min_standard
    WHEN 'executive' THEN v_cfg.per_min_executive
    WHEN 'suv'       THEN v_cfg.per_min_suv
    WHEN 'van'       THEN v_cfg.per_min_van
    WHEN 'luxury'    THEN v_cfg.per_min_luxury
    WHEN 'armored'   THEN v_cfg.per_min_armored END;
  v_min_fare := CASE p_category
    WHEN 'standard'  THEN v_cfg.min_fare_standard
    WHEN 'executive' THEN v_cfg.min_fare_executive
    WHEN 'suv'       THEN v_cfg.min_fare_suv
    WHEN 'van'       THEN v_cfg.min_fare_van
    WHEN 'luxury'    THEN v_cfg.min_fare_luxury
    WHEN 'armored'   THEN v_cfg.min_fare_armored END;

  -- Surge baseado em demanda real-time
  IF v_cfg.surge_enabled THEN
    SELECT COUNT(*) INTO v_demand_drivers
    FROM mob_drivers WHERE operator_id = v_pid AND status = 'available' AND kyc_status = 'approved';
    SELECT COUNT(*) INTO v_demand_requests
    FROM mob_ride_requests WHERE operator_id = v_pid AND status IN ('pending','matching');

    IF v_demand_drivers > 0 THEN
      v_demand_ratio := v_demand_requests::numeric / v_demand_drivers;
      IF v_demand_ratio > v_cfg.surge_demand_threshold THEN
        v_surge := LEAST(v_cfg.surge_max,
          v_cfg.surge_min + (v_demand_ratio - v_cfg.surge_demand_threshold) * 0.5);
      END IF;
    ELSIF v_demand_requests > 0 THEN
      v_surge := v_cfg.surge_max; -- ninguém disponível = surge max
    END IF;
  END IF;

  v_dow := EXTRACT(DOW FROM p_at)::integer; -- 0=dom, 6=sab
  v_t := p_at::time;

  -- Hora pico (janelas configuráveis)
  IF v_cfg.peak_enabled THEN
    FOR v_window IN SELECT * FROM jsonb_array_elements(v_cfg.peak_windows) LOOP
      IF v_dow = ANY(ARRAY(SELECT jsonb_array_elements_text(v_window->'days'))::integer[])
         AND v_t >= (v_window->>'start')::time
         AND v_t < (v_window->>'end')::time THEN
        v_peak_pct := v_cfg.peak_pct;
        EXIT;
      END IF;
    END LOOP;
  END IF;

  -- Hora noturna
  IF v_cfg.night_enabled THEN
    IF v_cfg.night_start < v_cfg.night_end THEN
      IF v_t >= v_cfg.night_start AND v_t < v_cfg.night_end THEN
        v_night_pct := v_cfg.night_pct;
      END IF;
    ELSE
      -- janela cruza meia-noite
      IF v_t >= v_cfg.night_start OR v_t < v_cfg.night_end THEN
        v_night_pct := v_cfg.night_pct;
      END IF;
    END IF;
  END IF;

  -- Subtotal = (base + km + tempo) * surge * (1 + peak%) * (1 + night%)
  v_subtotal := (v_base + (v_per_km * p_distance_km) + (v_per_min * p_duration_min))
                * v_surge
                * (1 + v_peak_pct / 100)
                * (1 + v_night_pct / 100);
  v_subtotal := ROUND(v_subtotal::numeric, 2);

  -- Aplica mínimo
  v_total := GREATEST(v_subtotal, v_min_fare);

  -- Splits financeiros
  v_mb_fee_pct := v_cfg.mobius_fee_pct;
  v_op_comm_pct := v_cfg.default_commission_pct;
  v_mb_fee := ROUND((v_total * v_mb_fee_pct / 100)::numeric, 2);
  v_op_comm := ROUND(((v_total - v_mb_fee) * v_op_comm_pct / 100)::numeric, 2);
  v_drv := v_total - v_mb_fee - v_op_comm;

  RETURN jsonb_build_object(
    'ok', true,
    'category', p_category,
    'base', v_base,
    'distance_km', p_distance_km,
    'duration_min', p_duration_min,
    'per_km_total', ROUND((v_per_km * p_distance_km)::numeric, 2),
    'per_min_total', ROUND((v_per_min * p_duration_min)::numeric, 2),
    'surge_multiplier', v_surge,
    'peak_pct', v_peak_pct,
    'night_pct', v_night_pct,
    'subtotal', v_subtotal,
    'min_fare', v_min_fare,
    'total', v_total,
    'mobius_fee', v_mb_fee,
    'operator_commission', v_op_comm,
    'driver_earnings', v_drv,
    'demand_drivers_available', v_demand_drivers,
    'demand_requests_pending', v_demand_requests
  );
END $$;

GRANT EXECUTE ON FUNCTION mob_calc_fare(text, numeric, integer, timestamptz) TO authenticated;

-- mob_list_drivers
CREATE OR REPLACE FUNCTION mob_list_drivers(p_kyc_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', d.id, 'full_name', d.full_name, 'doc_cpf', d.doc_cpf,
    'cnh_number', d.cnh_number, 'cnh_category', d.cnh_category,
    'cnh_expires', d.cnh_expires, 'phone', d.phone, 'email', d.email,
    'photo_url', d.photo_url, 'bio', d.bio,
    'kyc_status', d.kyc_status, 'kyc_approved_at', d.kyc_approved_at,
    'kyc_rejection_reason', d.kyc_rejection_reason,
    'status', d.status, 'rating', d.rating, 'total_rides', d.total_rides,
    'commission_pct', d.commission_pct,
    'vehicle', CASE WHEN d.primary_vehicle_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', id, 'plate', plate, 'model', model,
        'brand', brand, 'category', category, 'photo_url', photo_url)
       FROM mob_vehicles WHERE id = d.primary_vehicle_id) END,
    'is_hotel_owned', COALESCE((SELECT is_hotel_owned FROM mob_vehicles WHERE id = d.primary_vehicle_id), false),
    'created_at', d.created_at
  ) ORDER BY d.kyc_status, d.full_name)
  INTO v_result
  FROM mob_drivers d
  WHERE d.operator_id = v_pid
    AND (p_kyc_status IS NULL OR d.kyc_status = p_kyc_status)
    AND d.active = true;

  RETURN jsonb_build_object('ok', true, 'drivers', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mob_list_drivers(text) TO authenticated;

-- mob_create_driver
CREATE OR REPLACE FUNCTION mob_create_driver(
  p_full_name text, p_doc_cpf text, p_cnh_number text, p_cnh_category text,
  p_cnh_expires date, p_phone text,
  p_email text DEFAULT NULL, p_photo_url text DEFAULT NULL, p_bio text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_id text;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  v_id := 'mob-drv-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  INSERT INTO mob_drivers (
    id, operator_id, full_name, doc_cpf, cnh_number, cnh_category,
    cnh_expires, phone, email, photo_url, bio
  ) VALUES (
    v_id, v_pid, p_full_name, p_doc_cpf, p_cnh_number, p_cnh_category,
    p_cnh_expires, p_phone, p_email, p_photo_url, p_bio
  );

  RETURN jsonb_build_object('ok', true, 'driver_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION mob_create_driver(text, text, text, text, date, text, text, text, text) TO authenticated;

-- mob_kyc_decision
CREATE OR REPLACE FUNCTION mob_kyc_decision(
  p_driver_id text, p_decision text, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor text;
BEGIN
  IF p_decision NOT IN ('approved','rejected','reviewing','suspended') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_decision');
  END IF;

  v_actor := (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);

  UPDATE mob_drivers
  SET kyc_status = p_decision,
      kyc_approved_at = CASE WHEN p_decision = 'approved' THEN now() ELSE NULL END,
      kyc_approved_by = CASE WHEN p_decision = 'approved' THEN v_actor ELSE NULL END,
      kyc_rejection_reason = CASE WHEN p_decision IN ('rejected','suspended') THEN p_reason ELSE NULL END,
      updated_at = now()
  WHERE id = p_driver_id
    AND operator_id IN (SELECT property_id FROM user_property_ids());

  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'driver_not_found'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

GRANT EXECUTE ON FUNCTION mob_kyc_decision(text, text, text) TO authenticated;

-- mob_create_vehicle
CREATE OR REPLACE FUNCTION mob_create_vehicle(
  p_plate text, p_brand text, p_model text, p_year integer, p_category text,
  p_capacity integer DEFAULT 4, p_color text DEFAULT NULL,
  p_photo_url text DEFAULT NULL, p_driver_id text DEFAULT NULL,
  p_is_hotel_owned boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_id text;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  v_id := 'mob-veh-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);

  INSERT INTO mob_vehicles (
    id, operator_id, plate, brand, model, year, color,
    category, capacity, photo_url, driver_id, is_hotel_owned
  ) VALUES (
    v_id, v_pid, p_plate, p_brand, p_model, p_year, p_color,
    p_category, p_capacity, p_photo_url, p_driver_id, p_is_hotel_owned
  );

  IF p_driver_id IS NOT NULL THEN
    UPDATE mob_drivers SET primary_vehicle_id = v_id WHERE id = p_driver_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'vehicle_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION mob_create_vehicle(text, text, text, integer, text, integer, text, text, text, boolean) TO authenticated;

-- mob_list_tour_packages
CREATE OR REPLACE FUNCTION mob_list_tour_packages()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'description', description,
    'duration_hours', duration_hours, 'price', price,
    'required_category', required_category, 'max_pax', max_pax,
    'itinerary', itinerary, 'highlights', highlights, 'photo_url', photo_url
  ) ORDER BY price)
  INTO v_result
  FROM mob_tour_packages WHERE operator_id = v_pid AND active = true;

  RETURN jsonb_build_object('ok', true, 'packages', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mob_list_tour_packages() TO authenticated;

-- mob_manager_dashboard
CREATE OR REPLACE FUNCTION mob_manager_dashboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pid text;
  v_drivers_total integer; v_drivers_approved integer;
  v_drivers_pending integer; v_drivers_online integer;
  v_pending_requests integer; v_active_rides integer;
  v_revenue_today numeric; v_revenue_30d numeric;
  v_rides_today integer; v_rides_30d integer; v_avg_rating numeric;
  v_commission_30d numeric; v_mobius_fee_30d numeric; v_driver_pay_30d numeric;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE kyc_status = 'approved'),
    COUNT(*) FILTER (WHERE kyc_status IN ('pending','reviewing')),
    COUNT(*) FILTER (WHERE status = 'available' AND kyc_status = 'approved')
  INTO v_drivers_total, v_drivers_approved, v_drivers_pending, v_drivers_online
  FROM mob_drivers WHERE operator_id = v_pid AND active = true;

  SELECT COUNT(*) INTO v_pending_requests
  FROM mob_ride_requests WHERE operator_id = v_pid AND status IN ('pending','matching');

  SELECT COUNT(*) INTO v_active_rides
  FROM mob_rides WHERE operator_id = v_pid
    AND status IN ('driver_en_route','arrived_at_pickup','in_progress');

  SELECT
    COALESCE(SUM(total_amount) FILTER (WHERE ride_ended_at::date = CURRENT_DATE), 0)::numeric(14,2),
    COALESCE(SUM(total_amount) FILTER (WHERE ride_ended_at::date >= CURRENT_DATE - 30), 0)::numeric(14,2),
    COUNT(*) FILTER (WHERE ride_ended_at::date = CURRENT_DATE)::integer,
    COUNT(*) FILTER (WHERE ride_ended_at::date >= CURRENT_DATE - 30)::integer,
    COALESCE(SUM(operator_commission) FILTER (WHERE ride_ended_at::date >= CURRENT_DATE - 30), 0)::numeric(14,2),
    COALESCE(SUM(mobius_fee) FILTER (WHERE ride_ended_at::date >= CURRENT_DATE - 30), 0)::numeric(14,2),
    COALESCE(SUM(driver_earnings) FILTER (WHERE ride_ended_at::date >= CURRENT_DATE - 30), 0)::numeric(14,2)
  INTO v_revenue_today, v_revenue_30d, v_rides_today, v_rides_30d,
       v_commission_30d, v_mobius_fee_30d, v_driver_pay_30d
  FROM mob_rides WHERE operator_id = v_pid AND status = 'completed';

  SELECT COALESCE(AVG(guest_stars), 5)::numeric(3,2) INTO v_avg_rating
  FROM mob_ratings WHERE operator_id = v_pid;

  RETURN jsonb_build_object(
    'ok', true,
    'drivers_total', v_drivers_total,
    'drivers_approved', v_drivers_approved,
    'drivers_pending_kyc', v_drivers_pending,
    'drivers_online', v_drivers_online,
    'pending_requests', v_pending_requests,
    'active_rides', v_active_rides,
    'revenue_today', v_revenue_today,
    'revenue_30d', v_revenue_30d,
    'rides_today', v_rides_today,
    'rides_30d', v_rides_30d,
    'avg_rating', v_avg_rating,
    'commission_30d', v_commission_30d,
    'mobius_fee_30d', v_mobius_fee_30d,
    'driver_pay_30d', v_driver_pay_30d
  );
END $$;

GRANT EXECUTE ON FUNCTION mob_manager_dashboard() TO authenticated;

-- mob_list_rides — histórico
CREATE OR REPLACE FUNCTION mob_list_rides(p_status text DEFAULT NULL, p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id, 'status', r.status,
    'driver_assigned_at', r.driver_assigned_at,
    'ride_started_at', r.ride_started_at, 'ride_ended_at', r.ride_ended_at,
    'distance_km', r.distance_km, 'duration_min', r.duration_min,
    'total_amount', r.total_amount, 'driver_earnings', r.driver_earnings,
    'operator_commission', r.operator_commission, 'mobius_fee', r.mobius_fee,
    'payment_method', r.payment_method,
    'driver_name', (SELECT full_name FROM mob_drivers WHERE id = r.driver_id),
    'guest_name', (SELECT guest_name FROM mob_ride_requests WHERE id = r.request_id),
    'kind', (SELECT kind FROM mob_ride_requests WHERE id = r.request_id),
    'pickup_address', (SELECT pickup_address FROM mob_ride_requests WHERE id = r.request_id),
    'dropoff_address', (SELECT dropoff_address FROM mob_ride_requests WHERE id = r.request_id),
    'rating', (SELECT guest_stars FROM mob_ratings WHERE ride_id = r.id)
  ) ORDER BY r.driver_assigned_at DESC)
  INTO v_result
  FROM (
    SELECT * FROM mob_rides
    WHERE operator_id = v_pid AND (p_status IS NULL OR status = p_status)
    ORDER BY driver_assigned_at DESC LIMIT p_limit
  ) r;

  RETURN jsonb_build_object('ok', true, 'rides', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mob_list_rides(text, integer) TO authenticated;

-- mob_list_pending_requests
CREATE OR REPLACE FUNCTION mob_list_pending_requests()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_result jsonb;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id, 'kind', r.kind, 'status', r.status,
    'guest_name', r.guest_name, 'guest_phone', r.guest_phone,
    'pickup_address', r.pickup_address, 'dropoff_address', r.dropoff_address,
    'scheduled_at', r.scheduled_at, 'duration_hours', r.duration_hours,
    'vehicle_category', r.vehicle_category, 'pax', r.pax,
    'special_requests', r.special_requests,
    'estimated_price', r.estimated_price,
    'created_at', r.created_at,
    'minutes_waiting', EXTRACT(EPOCH FROM (now() - r.created_at)) / 60,
    'reservation_code', (SELECT confirmation_code FROM reservations WHERE id = r.reservation_id),
    'tour_name', (SELECT name FROM mob_tour_packages WHERE id = r.tour_package_id)
  ) ORDER BY r.created_at)
  INTO v_result
  FROM mob_ride_requests r
  WHERE r.operator_id = v_pid AND r.status IN ('pending','matching','assigned');

  RETURN jsonb_build_object('ok', true, 'requests', COALESCE(v_result, '[]'::jsonb));
END $$;

GRANT EXECUTE ON FUNCTION mob_list_pending_requests() TO authenticated;

-- mob_create_tour_package
CREATE OR REPLACE FUNCTION mob_create_tour_package(
  p_name text, p_description text, p_duration_hours numeric, p_price numeric,
  p_required_category text, p_max_pax integer,
  p_itinerary jsonb, p_highlights text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pid text; v_id text;
BEGIN
  v_pid := (SELECT property_id FROM user_property_ids() LIMIT 1);
  IF v_pid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_property'); END IF;

  v_id := 'mob-tour-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
  INSERT INTO mob_tour_packages (
    id, operator_id, name, description, duration_hours, price,
    required_category, max_pax, itinerary, highlights
  ) VALUES (
    v_id, v_pid, p_name, p_description, p_duration_hours, p_price,
    p_required_category, p_max_pax, p_itinerary, p_highlights
  );

  RETURN jsonb_build_object('ok', true, 'package_id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION mob_create_tour_package(text, text, numeric, numeric, text, integer, jsonb, text[]) TO authenticated;

COMMIT;
