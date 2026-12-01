-- Migration 108: Portal do hóspede, check-out expresso e upsell.
--
-- Paridade com Mews / Cloudbeds / Duve / Canary:
--   • Link único por reserva (/stay/[token]) — o hóspede vê estadia, wifi,
--     conta (folio) e saldo, pede serviços (governança, manutenção, itens),
--     faz pedidos ao quarto (cardápio F&B → folio), compra ofertas e faz
--     check-out expresso (pagar saldo + avaliação rápida → NPS).
--   • Catálogo de upsell por hotel com preço, regras e janela de exibição
--     (pré-chegada / durante a estadia). Compra lança no folio; pagamento
--     online via createCharge (src/lib/integrations/payments/server.ts).
--
-- Reaproveita (não recria):
--   folios / folio_items (lançamentos), housekeeping_tasks (governança e
--   itens), maintenance_tickets (manutenção), fb_outlets / fb_menu_items /
--   fb_orders / fb_order_items / fb_order_payments (room service),
--   spa_treatments / spa_appointments (spa), mob_ride_requests (transfer
--   Mobius Drive), reservation_post_stay_surveys (NPS),
--   reservation_communications (registro de envio), notifications, event_log.
--
-- Segurança:
--   • Tabelas novas: RLS por property (user_property_ids()); escrita só via
--     RPC SECURITY DEFINER.
--   • RPCs públicas (stay_*) recebem o token e NÃO são executáveis por anon
--     nem authenticated: só service_role. As rotas /api/public/stay/[token]
--     (servidor) validam o formato do token e chamam com o service client.
--     Cada RPC restringe tudo à reserva/propriedade do token.
--   • RPCs do gerente checam user_role_for(property_id).
--
-- Pagamentos: o folio recebe o lançamento de pagamento (kind 'payment') e a
-- cobrança fica ligada por upsell_orders.payment_id / stay_checkouts.payment_id
-- (= payments.id criado por createCharge). Cobranças pendentes (Pix) são
-- conciliadas na leitura do portal (stay__sync_payments) quando payments.status
-- vira 'paid'. Idempotência: folio_items.reference = payments.id.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Tabelas
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS stay_portal_tokens (
  token            text PRIMARY KEY,
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id   text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  guest_id         text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  expires_at       timestamptz NOT NULL,
  revoked_at       timestamptz,
  first_opened_at  timestamptz,
  last_opened_at   timestamptz,
  open_count       integer NOT NULL DEFAULT 0,
  sent_at          timestamptz,
  sent_via         text CHECK (sent_via IS NULL OR sent_via IN ('whatsapp', 'email', 'sms', 'copy')),
  sent_count       integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       text REFERENCES profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_stay_portal_tokens_reservation ON stay_portal_tokens (reservation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stay_portal_tokens_property ON stay_portal_tokens (property_id, created_at DESC);

CREATE TABLE IF NOT EXISTS upsell_offers (
  id                     text PRIMARY KEY,
  property_id            text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  category               text NOT NULL CHECK (category IN (
                           'early_checkin', 'late_checkout', 'upgrade', 'breakfast',
                           'transfer', 'spa', 'experience', 'extra')),
  title                  text NOT NULL CHECK (length(trim(title)) > 0),
  description            text,
  price                  numeric(12,2) NOT NULL CHECK (price >= 0),
  pricing_unit           text NOT NULL DEFAULT 'per_stay'
                           CHECK (pricing_unit IN ('per_stay', 'per_night', 'per_guest', 'per_guest_night')),
  display_window         text NOT NULL DEFAULT 'both'
                           CHECK (display_window IN ('pre_arrival', 'in_stay', 'both')),
  show_days_before       integer NOT NULL DEFAULT 7 CHECK (show_days_before BETWEEN 0 AND 60),
  min_nights             integer NOT NULL DEFAULT 1 CHECK (min_nights >= 1),
  max_quantity           integer NOT NULL DEFAULT 1 CHECK (max_quantity BETWEEN 1 AND 20),
  max_per_stay           integer NOT NULL DEFAULT 1 CHECK (max_per_stay BETWEEN 1 AND 20),
  requires_approval      boolean NOT NULL DEFAULT false,
  eligible_room_type_ids text[] NOT NULL DEFAULT ARRAY[]::text[],   -- vazio = todos
  target_room_type_id    text REFERENCES room_types(id) ON DELETE SET NULL, -- upgrade
  spa_treatment_id       text REFERENCES spa_treatments(id) ON DELETE SET NULL,
  icon                   text NOT NULL DEFAULT 'Sparkles',
  image_url              text,
  terms                  text,
  metadata               jsonb NOT NULL DEFAULT '{}'::jsonb,   -- transfer: pickup/zone/vehicle; late: until
  active                 boolean NOT NULL DEFAULT true,
  sort_order             integer NOT NULL DEFAULT 0,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  created_by             text REFERENCES profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_upsell_offers_property ON upsell_offers (property_id, active, sort_order);

CREATE TABLE IF NOT EXISTS upsell_orders (
  id                  text PRIMARY KEY,
  property_id         text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  offer_id            text REFERENCES upsell_offers(id) ON DELETE SET NULL,
  reservation_id      text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  guest_id            text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  category            text NOT NULL,
  title               text NOT NULL,
  quantity            integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  nights              integer NOT NULL DEFAULT 1 CHECK (nights > 0),
  unit_price          numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  total_amount        numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  status              text NOT NULL DEFAULT 'requested'
                        CHECK (status IN ('requested', 'confirmed', 'fulfilled', 'declined', 'cancelled')),
  stay_phase          text NOT NULL DEFAULT 'in_stay' CHECK (stay_phase IN ('pre_arrival', 'in_stay')),
  source              text NOT NULL DEFAULT 'portal' CHECK (source IN ('portal', 'staff')),
  payment_mode        text NOT NULL DEFAULT 'room_charge' CHECK (payment_mode IN ('room_charge', 'online')),
  payment_status      text NOT NULL DEFAULT 'unpaid'
                        CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'simulated', 'failed')),
  payment_id          text,
  payment_info        jsonb NOT NULL DEFAULT '{}'::jsonb,
  folio_id            text REFERENCES folios(id) ON DELETE SET NULL,
  folio_item_id       text REFERENCES folio_items(id) ON DELETE SET NULL,
  linked_entity_type  text,
  linked_entity_id    text,
  requested_for       timestamptz,
  guest_notes         text,
  staff_notes         text,
  decided_at          timestamptz,
  decided_by          text REFERENCES profiles(id) ON DELETE SET NULL,
  fulfilled_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_upsell_orders_property ON upsell_orders (property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_upsell_orders_reservation ON upsell_orders (reservation_id);
CREATE INDEX IF NOT EXISTS idx_upsell_orders_pending_pay ON upsell_orders (reservation_id) WHERE payment_status = 'pending';

CREATE TABLE IF NOT EXISTS stay_guest_requests (
  id                  text PRIMARY KEY,
  property_id         text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id      text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  room_id             text REFERENCES rooms(id) ON DELETE SET NULL,
  category            text NOT NULL CHECK (category IN ('housekeeping', 'maintenance', 'amenity', 'other')),
  item_code           text NOT NULL,
  label               text NOT NULL,
  note                text,
  preferred_time      text,
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  linked_entity_type  text CHECK (linked_entity_type IS NULL OR linked_entity_type IN ('housekeeping_task', 'maintenance_ticket')),
  linked_entity_id    text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stay_guest_requests_property ON stay_guest_requests (property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stay_guest_requests_reservation ON stay_guest_requests (reservation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stay_checkouts (
  id                  text PRIMARY KEY,
  property_id         text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id      text NOT NULL UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
  folio_id            text REFERENCES folios(id) ON DELETE SET NULL,
  status              text NOT NULL DEFAULT 'started'
                        CHECK (status IN ('started', 'pending_payment', 'scheduled', 'requested', 'completed', 'cancelled')),
  balance_at_start    numeric(12,2) NOT NULL DEFAULT 0,
  amount_paid         numeric(12,2) NOT NULL DEFAULT 0,
  payment_id          text,
  payment_status      text NOT NULL DEFAULT 'none'
                        CHECK (payment_status IN ('none', 'pending', 'paid', 'simulated', 'failed')),
  payment_info        jsonb NOT NULL DEFAULT '{}'::jsonb,
  settle_at_desk      boolean NOT NULL DEFAULT false,
  nps_score           integer CHECK (nps_score IS NULL OR nps_score BETWEEN 0 AND 10),
  rating_room         integer CHECK (rating_room IS NULL OR rating_room BETWEEN 1 AND 5),
  rating_staff        integer CHECK (rating_staff IS NULL OR rating_staff BETWEEN 1 AND 5),
  rating_cleanliness  integer CHECK (rating_cleanliness IS NULL OR rating_cleanliness BETWEEN 1 AND 5),
  feedback            text,
  survey_id           text,
  requested_at        timestamptz,
  completed_at        timestamptz,
  completed_via       text CHECK (completed_via IS NULL OR completed_via IN ('portal', 'staff')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stay_checkouts_property ON stay_checkouts (property_id, created_at DESC);

-- RLS + privilégios: leitura para membros da propriedade, escrita só via RPC.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stay_portal_tokens', 'upsell_offers', 'upsell_orders', 'stay_guest_requests', 'stay_checkouts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON %I TO authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (property_id IN (SELECT property_id FROM user_property_ids()))',
      t || '_select', t);
  END LOOP;
END
$$;

COMMENT ON TABLE stay_portal_tokens IS
  '{"domain":"guest","label":"Links do portal do hóspede","icon":"Link2","description":"Token por reserva para o portal /stay: estadia, conta, pedidos, ofertas e check-out expresso. Aberturas e envios registrados."}';
COMMENT ON TABLE upsell_offers IS
  '{"domain":"guest","label":"Ofertas de upsell","icon":"Sparkles","description":"Catálogo por hotel: early check-in, late check-out, upgrade, café, transfer Mobius Drive, spa e extras, com preço, regras e janela de exibição."}';
COMMENT ON TABLE upsell_orders IS
  '{"domain":"guest","label":"Pedidos de upsell","icon":"ShoppingBag","description":"Compras de ofertas feitas no portal ou pela equipe. Lançadas no folio; pagamento online via gateway do hotel."}';
COMMENT ON TABLE stay_guest_requests IS
  '{"domain":"guest","label":"Solicitações do portal","icon":"ConciergeBell","description":"Pedidos do hóspede pelo portal (governança, manutenção, itens). Viram tarefa de governança ou chamado de manutenção."}';
COMMENT ON TABLE stay_checkouts IS
  '{"domain":"guest","label":"Check-outs expressos","icon":"DoorOpen","description":"Saída pelo portal: revisão da conta, pagamento do saldo e avaliação rápida (NPS)."}';

-- ═══════════════════════════════════════════════════════════════════
-- 2. Helpers internos (não expostos)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION stay__local_now() RETURNS timestamp
LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo') $$;

CREATE OR REPLACE FUNCTION stay__today() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date $$;

-- Data + hora locais do hotel → timestamptz.
CREATE OR REPLACE FUNCTION stay__local_ts(p_date date, p_time time) RETURNS timestamptz
LANGUAGE sql STABLE AS $$ SELECT (p_date + p_time) AT TIME ZONE 'America/Sao_Paulo' $$;

-- 32 bytes aleatórios (2 UUIDs v4) em base64url — sem depender de pgcrypto.
CREATE OR REPLACE FUNCTION stay__new_token() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT rtrim(translate(encode(decode(
    replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
    'hex'), 'base64'), '+/', '-_'), '=')
$$;

CREATE OR REPLACE FUNCTION stay__new_id(p_prefix text) RETURNS text
LANGUAGE sql VOLATILE AS $$ SELECT p_prefix || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18) $$;

CREATE OR REPLACE FUNCTION stay__token_error(t stay_portal_tokens) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN t.token IS NULL THEN 'invalid_token'
    WHEN t.revoked_at IS NOT NULL THEN 'revoked'
    WHEN t.expires_at < now() THEN 'expired'
    ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION stay__phase(p_status text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_status IN ('tentative', 'confirmed') THEN 'pre_arrival'
    WHEN p_status = 'checked_in' THEN 'in_stay'
    WHEN p_status = 'checked_out' THEN 'post_stay'
    ELSE 'closed' END
$$;

CREATE OR REPLACE FUNCTION stay__first_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(split_part(trim(coalesce(p_name, '')), ' ', 1), '') $$;

-- Noites que ainda cabem na estadia (upgrade/café por noite).
CREATE OR REPLACE FUNCTION stay__remaining_nights(p_phase text, p_check_in date, p_check_out date, p_nights integer)
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_phase = 'in_stay' THEN GREATEST(p_check_out - GREATEST(stay__today(), p_check_in), 1)
    ELSE GREATEST(coalesce(p_nights, 1), 1) END
$$;

CREATE OR REPLACE FUNCTION stay__offer_multiplier(p_unit text, p_remaining integer)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_unit IN ('per_night', 'per_guest_night') THEN GREATEST(p_remaining, 1) ELSE 1 END
$$;

-- Motivo pelo qual a oferta não pode ser exibida/comprada (NULL = elegível).
CREATE OR REPLACE FUNCTION stay__offer_block(
  o upsell_offers, p_phase text, p_check_in date, p_nights integer, p_room_type text, p_taken integer
) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN o.id IS NULL THEN 'not_found'
    WHEN NOT o.active THEN 'inactive'
    WHEN p_phase NOT IN ('pre_arrival', 'in_stay') THEN 'phase'
    WHEN o.display_window = 'pre_arrival' AND p_phase <> 'pre_arrival' THEN 'window'
    WHEN o.display_window = 'in_stay' AND p_phase <> 'in_stay' THEN 'window'
    WHEN p_phase = 'pre_arrival' AND stay__today() < p_check_in - o.show_days_before THEN 'too_early'
    WHEN coalesce(p_nights, 1) < o.min_nights THEN 'min_nights'
    WHEN cardinality(o.eligible_room_type_ids) > 0
         AND (p_room_type IS NULL OR NOT (p_room_type = ANY (o.eligible_room_type_ids))) THEN 'room_type'
    WHEN o.target_room_type_id IS NOT NULL AND o.target_room_type_id = p_room_type THEN 'same_room_type'
    WHEN coalesce(p_taken, 0) >= o.max_per_stay THEN 'limit'
    ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION stay__folio_kind(p_category text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_category = 'breakfast' THEN 'food_beverage'
    WHEN p_category IN ('spa', 'transfer', 'experience') THEN 'service'
    ELSE 'extra' END
$$;

CREATE OR REPLACE FUNCTION stay__pay_method(p_method text, p_simulated boolean) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN coalesce(p_simulated, false) THEN 'other'
    WHEN p_method = 'pix' THEN 'pix'
    WHEN p_method = 'card' THEN 'card_credit'
    WHEN p_method = 'boleto' THEN 'bank_transfer'
    ELSE 'other' END
$$;

CREATE OR REPLACE FUNCTION stay__outlet_open(p_opens time, p_closes time) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_opens IS NULL OR p_closes IS NULL THEN true
    WHEN p_opens <= p_closes THEN stay__local_now()::time >= p_opens AND stay__local_now()::time < p_closes
    ELSE stay__local_now()::time >= p_opens OR stay__local_now()::time < p_closes END
$$;

-- Catálogo fixo de solicitações (rótulo gravado é sempre o do servidor).
CREATE OR REPLACE FUNCTION stay__request_label(p_category text, p_code text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_category
    WHEN 'housekeeping' THEN CASE p_code
      WHEN 'cleaning' THEN 'Arrumação do quarto'
      WHEN 'turn_down' THEN 'Arrumação noturna'
      WHEN 'towels' THEN 'Toalhas extras'
      WHEN 'linen' THEN 'Troca de roupa de cama'
      ELSE NULL END
    WHEN 'amenity' THEN CASE p_code
      WHEN 'pillow' THEN 'Travesseiro extra'
      WHEN 'blanket' THEN 'Cobertor extra'
      WHEN 'toiletries' THEN 'Amenidades de banho'
      WHEN 'crib' THEN 'Berço no quarto'
      WHEN 'iron' THEN 'Ferro e tábua de passar'
      WHEN 'adapter' THEN 'Adaptador de tomada'
      ELSE NULL END
    WHEN 'maintenance' THEN CASE p_code
      WHEN 'ac' THEN 'Ar-condicionado'
      WHEN 'shower' THEN 'Chuveiro ou água quente'
      WHEN 'tv' THEN 'TV ou streaming'
      WHEN 'wifi' THEN 'Wi-fi'
      WHEN 'lighting' THEN 'Iluminação'
      WHEN 'other' THEN 'Outro reparo'
      ELSE NULL END
    WHEN 'other' THEN CASE p_code WHEN 'other' THEN 'Outro pedido' ELSE NULL END
    ELSE NULL END
$$;

-- Status vivo da solicitação (segue a tarefa/chamado vinculado).
CREATE OR REPLACE FUNCTION stay__request_status(q stay_guest_requests) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN q.linked_entity_type = 'housekeeping_task' THEN coalesce((
      SELECT CASE h.status WHEN 'pending' THEN 'open' WHEN 'in_progress' THEN 'in_progress'
                           WHEN 'done' THEN 'done' ELSE 'cancelled' END
        FROM housekeeping_tasks h WHERE h.id = q.linked_entity_id), q.status)
    WHEN q.linked_entity_type = 'maintenance_ticket' THEN coalesce((
      SELECT CASE WHEN m.status IN ('resolved', 'completed', 'closed', 'done') THEN 'done'
                  WHEN m.status IN ('cancelled', 'canceled') THEN 'cancelled'
                  WHEN m.status = 'open' THEN 'open'
                  ELSE 'in_progress' END
        FROM maintenance_tickets m WHERE m.id = q.linked_entity_id), q.status)
    ELSE q.status END
$$;

-- Folio aberto da reserva (o mais recente, como check_in/check_out_reservation).
CREATE OR REPLACE FUNCTION stay__open_folio(p_reservation_id text, p_create boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id   text;
  v_res  reservations%ROWTYPE;
  v_item text;
BEGIN
  SELECT id INTO v_id FROM folios
   WHERE reservation_id = p_reservation_id AND status = 'open'
   ORDER BY opened_at DESC LIMIT 1;
  IF v_id IS NOT NULL OR NOT p_create THEN
    RETURN v_id;
  END IF;

  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF v_res.id IS NULL OR v_res.status IN ('checked_out', 'cancelled', 'no_show') THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_item FROM reservation_items WHERE reservation_id = p_reservation_id ORDER BY created_at LIMIT 1;

  v_id := stay__new_id('fo-stay-');
  INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id,
                      status, currency, total_charges, total_payments, balance)
  VALUES (v_id, v_res.property_id, v_res.id, v_item, v_res.primary_guest_id, 'open', 'BRL', 0, 0, 0);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION stay__post_charge(
  p_folio_id text, p_kind text, p_description text,
  p_quantity numeric, p_unit_price numeric, p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prop   text;
  v_id     text;
  v_amount numeric(14,2) := round(coalesce(p_quantity, 1) * coalesce(p_unit_price, 0), 2);
BEGIN
  SELECT property_id INTO v_prop FROM folios WHERE id = p_folio_id AND status = 'open' FOR UPDATE;
  IF v_prop IS NULL THEN
    RAISE EXCEPTION 'folio_not_open' USING ERRCODE = '22023';
  END IF;
  v_id := 'fi-' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                           quantity, unit_price, amount, tax_amount, fiscal_status, posted_by, metadata)
  VALUES (v_id, p_folio_id, v_prop, p_kind, now(), p_description,
          coalesce(p_quantity, 1), coalesce(p_unit_price, 0), v_amount, 0, 'not_applicable', NULL,
          coalesce(p_metadata, '{}'::jsonb));
  UPDATE folios
     SET total_charges = total_charges + v_amount,
         balance       = total_charges + v_amount - total_payments,
         updated_at    = now()
   WHERE id = p_folio_id;
  RETURN v_id;
END;
$$;

-- Lança pagamento (valor negativo). Idempotente por (folio, reference).
CREATE OR REPLACE FUNCTION stay__post_payment(
  p_folio_id text, p_amount numeric, p_method text, p_reference text,
  p_description text, p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prop text;
  v_id   text;
  v_amt  numeric(14,2) := round(coalesce(p_amount, 0), 2);
BEGIN
  IF v_amt <= 0 THEN
    RETURN NULL;
  END IF;
  SELECT property_id INTO v_prop FROM folios WHERE id = p_folio_id AND status <> 'voided' FOR UPDATE;
  IF v_prop IS NULL THEN
    RAISE EXCEPTION 'folio_not_found' USING ERRCODE = '22023';
  END IF;
  IF p_reference IS NOT NULL THEN
    SELECT id INTO v_id FROM folio_items
     WHERE folio_id = p_folio_id AND kind = 'payment' AND reference = p_reference AND NOT voided
     LIMIT 1;
    IF v_id IS NOT NULL THEN
      RETURN v_id;
    END IF;
  END IF;
  v_id := 'fi-' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity,
                           unit_price, amount, tax_amount, payment_method, reference, fiscal_status, metadata)
  VALUES (v_id, p_folio_id, v_prop, 'payment', now(), p_description, 1,
          -v_amt, -v_amt, 0, p_method, p_reference, 'not_applicable', coalesce(p_metadata, '{}'::jsonb));
  UPDATE folios
     SET total_payments = total_payments + v_amt,
         balance        = total_charges - (total_payments + v_amt),
         updated_at     = now()
   WHERE id = p_folio_id;
  RETURN v_id;
END;
$$;

-- Estorno por contra-lançamento (mesmo padrão de void_folio_item, sem
-- checagem de sessão — chamado só por RPCs que já validaram o acesso).
CREATE OR REPLACE FUNCTION stay__void_item(p_item_id text, p_reason text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item folio_items%ROWTYPE;
  v_status text;
BEGIN
  SELECT * INTO v_item FROM folio_items WHERE id = p_item_id FOR UPDATE;
  IF v_item.id IS NULL OR v_item.voided THEN
    RETURN false;
  END IF;
  SELECT status INTO v_status FROM folios WHERE id = v_item.folio_id FOR UPDATE;
  IF v_status IS DISTINCT FROM 'open' THEN
    RETURN false;
  END IF;
  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity,
                           unit_price, amount, tax_amount, fiscal_status, metadata, voids_item_id)
  VALUES ('fi-void-' || replace(gen_random_uuid()::text, '-', ''), v_item.folio_id, v_item.property_id,
          v_item.kind, now(), 'Estorno · ' || v_item.description || ' · ' || p_reason,
          v_item.quantity, v_item.unit_price, -v_item.amount, -v_item.tax_amount, 'cancelled',
          jsonb_build_object('void_of', p_item_id), p_item_id);
  UPDATE folio_items SET voided = true, voided_at = now(), void_reason = p_reason WHERE id = p_item_id;
  IF v_item.kind IN ('payment', 'refund') THEN
    -- pagamento tem valor negativo: estornar reduz total_payments
    UPDATE folios
       SET total_payments = total_payments + v_item.amount,
           balance        = total_charges - (total_payments + v_item.amount),
           updated_at     = now()
     WHERE id = v_item.folio_id;
  ELSE
    UPDATE folios
       SET total_charges = total_charges - v_item.amount,
           balance       = total_charges - v_item.amount - total_payments,
           updated_at    = now()
     WHERE id = v_item.folio_id;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION stay__notify(
  p_property_id text, p_title text, p_message text, p_priority text DEFAULT 'normal', p_icon text DEFAULT 'ConciergeBell'
) RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
  VALUES (stay__new_id('ntf-stay-'), p_property_id, 'guest_portal', p_title, p_message,
          ARRAY['owner', 'manager', 'staff'], '/manager/upsell', p_priority::notification_priority, p_icon);
$$;

-- Efeitos operacionais de uma compra confirmada (transfer, passeio, spa).
CREATE OR REPLACE FUNCTION stay__upsell_side_effects(p_order_id text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_o      upsell_orders%ROWTYPE;
  v_offer  upsell_offers%ROWTYPE;
  v_res    reservations%ROWTYPE;
  v_guest  hotel_guests%ROWTYPE;
  v_trt    spa_treatments%ROWTYPE;
  v_meta   jsonb;
  v_hotel_addr text;
  v_zone   text;
  v_tour   text;
  v_when   timestamptz;
  v_id     text;
  v_arrival boolean;
BEGIN
  SELECT * INTO v_o FROM upsell_orders WHERE id = p_order_id;
  IF v_o.id IS NULL OR v_o.linked_entity_id IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT * INTO v_offer FROM upsell_offers WHERE id = v_o.offer_id;
  SELECT * INTO v_res FROM reservations WHERE id = v_o.reservation_id;
  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;
  v_meta := coalesce(v_offer.metadata, '{}'::jsonb);
  SELECT coalesce(nullif(p.policies ->> 'address', ''), p.name || ' · ' || p.location)
    INTO v_hotel_addr FROM properties p WHERE p.id = v_o.property_id;

  IF v_o.category IN ('transfer', 'experience') AND (v_o.category = 'transfer' OR v_meta ? 'tour_package_id') THEN
    v_zone := (SELECT z.id FROM mob_zones z WHERE z.id = v_meta ->> 'zone_id' AND z.operator_id = v_o.property_id);
    v_tour := (SELECT t.id FROM mob_tour_packages t WHERE t.id = v_meta ->> 'tour_package_id' AND t.operator_id = v_o.property_id);
    v_arrival := v_o.stay_phase = 'pre_arrival';
    v_when := coalesce(v_o.requested_for,
                       CASE WHEN v_o.category = 'experience' THEN stay__local_ts(stay__today() + 1, '09:00')
                            WHEN v_arrival THEN stay__local_ts(v_res.check_in_date, '13:00')
                            ELSE stay__local_ts(v_res.check_out_date, '09:00') END);
    v_id := stay__new_id('mob-req-stay-');
    INSERT INTO mob_ride_requests (
      id, operator_id, reservation_id, guest_name, guest_phone, guest_email, kind,
      pickup_address, pickup_zone_id, dropoff_address, dropoff_zone_id,
      scheduled_at, duration_hours, tour_package_id, vehicle_category, pax,
      special_requests, estimated_price, status
    ) VALUES (
      v_id, v_o.property_id, v_res.id, coalesce(v_guest.full_name, 'Hóspede'), v_guest.phone, v_guest.email,
      CASE WHEN v_o.category = 'experience' THEN 'tour' ELSE 'transfer' END,
      CASE WHEN v_o.category = 'transfer' AND v_arrival THEN coalesce(v_meta ->> 'pickup', 'Aeroporto') ELSE v_hotel_addr END,
      CASE WHEN v_o.category = 'transfer' AND v_arrival THEN v_zone ELSE NULL END,
      CASE WHEN v_o.category = 'transfer' AND NOT v_arrival THEN coalesce(v_meta ->> 'pickup', 'Aeroporto')
           WHEN v_o.category = 'transfer' THEN v_hotel_addr ELSE NULL END,
      CASE WHEN v_o.category = 'transfer' AND NOT v_arrival THEN v_zone ELSE NULL END,
      v_when,
      CASE WHEN v_o.category = 'experience' THEN nullif(v_meta ->> 'duration_hours', '')::numeric ELSE NULL END,
      v_tour,
      coalesce(nullif(v_meta ->> 'vehicle_category', ''), 'executive'),
      GREATEST(LEAST(v_res.adults + v_res.children, 6), 1),
      concat_ws(' · ', 'Upsell portal do hóspede', v_o.title, v_o.guest_notes),
      v_o.total_amount, 'pending'
    );
    UPDATE upsell_orders SET linked_entity_type = 'mob_ride_request', linked_entity_id = v_id, updated_at = now()
     WHERE id = v_o.id;

  ELSIF v_o.category = 'spa' AND v_offer.spa_treatment_id IS NOT NULL THEN
    SELECT * INTO v_trt FROM spa_treatments WHERE id = v_offer.spa_treatment_id;
    IF v_trt.id IS NULL THEN
      RETURN;
    END IF;
    v_when := coalesce(v_o.requested_for, stay__local_ts(stay__today() + 1, '17:00'));
    v_id := stay__new_id('spa-apt-stay-');
    INSERT INTO spa_appointments (
      id, property_id, treatment_id, reservation_id, guest_name, guest_phone, guest_email,
      scheduled_at, duration_minutes, ends_at, status, price, commission_pct, commission_amount,
      payment_method, folio_id, folio_item_id, notes
    ) VALUES (
      v_id, v_o.property_id, v_trt.id, v_res.id, coalesce(v_guest.full_name, 'Hóspede'), v_guest.phone, v_guest.email,
      v_when, v_trt.duration_minutes, v_when + make_interval(mins => v_trt.duration_minutes), 'scheduled',
      v_o.total_amount, v_trt.therapist_commission_pct,
      round(v_o.total_amount * v_trt.therapist_commission_pct / 100, 2),
      'charge_to_room', v_o.folio_id, v_o.folio_item_id,
      concat_ws(' · ', 'Upsell portal do hóspede', v_o.guest_notes)
    );
    UPDATE upsell_orders SET linked_entity_type = 'spa_appointment', linked_entity_id = v_id, updated_at = now()
     WHERE id = v_o.id;
  END IF;
END;
$$;

-- Confirma pedido: lança no folio e dispara efeitos operacionais.
CREATE OR REPLACE FUNCTION stay__upsell_confirm(p_order_id text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_o     upsell_orders%ROWTYPE;
  v_folio text;
  v_item  text;
  v_desc  text;
BEGIN
  SELECT * INTO v_o FROM upsell_orders WHERE id = p_order_id FOR UPDATE;
  IF v_o.id IS NULL THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = '22023';
  END IF;
  IF v_o.folio_item_id IS NULL AND v_o.total_amount > 0 THEN
    v_folio := stay__open_folio(v_o.reservation_id, true);
    IF v_folio IS NULL THEN
      RAISE EXCEPTION 'folio_unavailable' USING ERRCODE = '22023';
    END IF;
    v_desc := 'Upsell · ' || v_o.title
              || CASE WHEN v_o.nights > 1 THEN ' · ' || v_o.nights || ' noites' ELSE '' END
              || CASE WHEN v_o.quantity > 1 THEN ' · ' || v_o.quantity || 'x' ELSE '' END;
    v_item := stay__post_charge(v_folio, stay__folio_kind(v_o.category), v_desc,
                                v_o.quantity * v_o.nights, v_o.unit_price,
                                jsonb_build_object('source', 'upsell', 'upsell_order_id', v_o.id, 'offer_id', v_o.offer_id));
    UPDATE upsell_orders SET folio_id = v_folio, folio_item_id = v_item WHERE id = v_o.id;
  END IF;
  UPDATE upsell_orders SET status = 'confirmed', updated_at = now() WHERE id = v_o.id;
  PERFORM stay__upsell_side_effects(v_o.id);
  RETURN v_item;
END;
$$;

-- Registra pagamento confirmado de um pedido/check-out no folio.
CREATE OR REPLACE FUNCTION stay__settle_payment(
  p_ref_type text, p_ref_id text, p_payment_id text, p_method text, p_simulated boolean
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_o      upsell_orders%ROWTYPE;
  v_c      stay_checkouts%ROWTYPE;
  v_folio  text;
  v_item   text;
  v_suffix text := CASE WHEN coalesce(p_simulated, false) THEN ' · demonstração' ELSE '' END;
  v_meta   jsonb;
BEGIN
  v_meta := jsonb_build_object('source', 'guest_portal', 'ref_type', p_ref_type, 'ref_id', p_ref_id,
                               'simulated', coalesce(p_simulated, false), 'payment_id', p_payment_id);
  IF p_ref_type = 'upsell' THEN
    SELECT * INTO v_o FROM upsell_orders WHERE id = p_ref_id FOR UPDATE;
    IF v_o.id IS NULL THEN RETURN NULL; END IF;
    v_folio := coalesce(v_o.folio_id, stay__open_folio(v_o.reservation_id, true));
    IF v_folio IS NULL THEN RETURN NULL; END IF;
    v_item := stay__post_payment(v_folio, v_o.total_amount, stay__pay_method(p_method, p_simulated),
                                 coalesce(p_payment_id, 'sim-' || v_o.id),
                                 'Pagamento online · ' || v_o.title || v_suffix, v_meta);
    UPDATE upsell_orders
       SET payment_status = CASE WHEN coalesce(p_simulated, false) THEN 'simulated' ELSE 'paid' END,
           payment_id = coalesce(p_payment_id, payment_id), payment_mode = 'online', updated_at = now()
     WHERE id = v_o.id;
  ELSIF p_ref_type = 'checkout' THEN
    SELECT * INTO v_c FROM stay_checkouts WHERE id = p_ref_id FOR UPDATE;
    IF v_c.id IS NULL OR v_c.balance_at_start <= 0 THEN RETURN NULL; END IF;
    v_folio := coalesce(v_c.folio_id, stay__open_folio(v_c.reservation_id, false));
    IF v_folio IS NULL THEN RETURN NULL; END IF;
    v_item := stay__post_payment(v_folio, v_c.balance_at_start, stay__pay_method(p_method, p_simulated),
                                 coalesce(p_payment_id, 'sim-' || v_c.id || '-' || round(v_c.amount_paid * 100)::bigint),
                                 'Pagamento check-out expresso' || v_suffix, v_meta);
    UPDATE stay_checkouts
       SET payment_status = CASE WHEN coalesce(p_simulated, false) THEN 'simulated' ELSE 'paid' END,
           payment_id = coalesce(p_payment_id, payment_id),
           amount_paid = amount_paid + balance_at_start,
           status = CASE WHEN status = 'pending_payment' THEN 'started' ELSE status END,
           updated_at = now()
     WHERE id = v_c.id;
  END IF;
  RETURN v_item;
END;
$$;

-- Concilia cobranças pendentes (Pix/cartão) com a tabela payments.
CREATE OR REPLACE FUNCTION stay__sync_payments(p_reservation_id text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r      record;
  v_n    integer := 0;
BEGIN
  FOR r IN
    SELECT o.id, p.status AS pay_status, p.method
      FROM upsell_orders o JOIN payments p ON p.id = o.payment_id
     WHERE o.reservation_id = p_reservation_id AND o.payment_status = 'pending'
  LOOP
    IF r.pay_status = 'paid' THEN
      PERFORM stay__settle_payment('upsell', r.id, (SELECT payment_id FROM upsell_orders WHERE id = r.id), r.method, false);
      v_n := v_n + 1;
    ELSIF r.pay_status IN ('failed', 'expired', 'cancelled', 'refunded') THEN
      UPDATE upsell_orders SET payment_status = 'failed', payment_mode = 'room_charge', updated_at = now() WHERE id = r.id;
    END IF;
  END LOOP;

  FOR r IN
    SELECT c.id, p.status AS pay_status, p.method, c.payment_id
      FROM stay_checkouts c JOIN payments p ON p.id = c.payment_id
     WHERE c.reservation_id = p_reservation_id AND c.payment_status = 'pending'
  LOOP
    IF r.pay_status = 'paid' THEN
      PERFORM stay__settle_payment('checkout', r.id, r.payment_id, r.method, false);
      v_n := v_n + 1;
    ELSIF r.pay_status IN ('failed', 'expired', 'cancelled', 'refunded') THEN
      UPDATE stay_checkouts SET payment_status = 'failed', status = 'started', updated_at = now() WHERE id = r.id;
    END IF;
  END LOOP;
  RETURN v_n;
END;
$$;

-- Conciliação imediata: quando a cobrança muda de status em payments
-- (webhook do provedor ou confirmação manual em /manager/payments), o
-- pedido/check-out pendente é liquidado no folio. Idempotente (reference =
-- payments.id) e nunca bloqueia o fluxo de pagamentos.
CREATE INDEX IF NOT EXISTS idx_upsell_orders_payment ON upsell_orders (payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stay_checkouts_payment ON stay_checkouts (payment_id) WHERE payment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION stay__on_payment_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
BEGIN
  BEGIN
    IF NEW.status = 'paid' THEN
      FOR r IN SELECT id FROM upsell_orders WHERE payment_id = NEW.id AND payment_status = 'pending' LOOP
        PERFORM stay__settle_payment('upsell', r.id, NEW.id, NEW.method, false);
      END LOOP;
      FOR r IN SELECT id FROM stay_checkouts WHERE payment_id = NEW.id AND payment_status = 'pending' LOOP
        PERFORM stay__settle_payment('checkout', r.id, NEW.id, NEW.method, false);
      END LOOP;
    ELSIF NEW.status IN ('failed', 'expired', 'cancelled', 'refunded') THEN
      UPDATE upsell_orders SET payment_status = 'failed', payment_mode = 'room_charge', updated_at = now()
       WHERE payment_id = NEW.id AND payment_status = 'pending';
      UPDATE stay_checkouts SET payment_status = 'failed', status = 'started', updated_at = now()
       WHERE payment_id = NEW.id AND payment_status = 'pending';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'stay__on_payment_status(%): %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stay_payment_status ON payments;
CREATE TRIGGER trg_stay_payment_status
  AFTER UPDATE OF status ON payments
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION stay__on_payment_status();

-- ═══════════════════════════════════════════════════════════════════
-- 3. RPCs públicas (token) — somente service_role
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION stay_portal_get(p_token text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok        stay_portal_tokens%ROWTYPE;
  v_err        text;
  v_res        reservations%ROWTYPE;
  v_guest      hotel_guests%ROWTYPE;
  v_prop       properties%ROWTYPE;
  v_hotel      hotels%ROWTYPE;
  v_item       reservation_items%ROWTYPE;
  v_folio      folios%ROWTYPE;
  v_checkout   stay_checkouts%ROWTYPE;
  v_phase      text;
  v_room_no    text;
  v_room_type  text;
  v_pol        jsonb;
  v_today      date := stay__today();
  v_remaining  integer;
  v_guests     integer;
  v_has_rs     boolean;
  v_offers     jsonb;
  v_rs         jsonb;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id AND property_id = v_tok.property_id;
  IF v_res.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;

  PERFORM stay__sync_payments(v_res.id);

  -- Visitas: nova abertura após 15 min de inatividade.
  UPDATE stay_portal_tokens
     SET open_count = open_count + CASE WHEN last_opened_at IS NULL OR last_opened_at < now() - interval '15 minutes' THEN 1 ELSE 0 END,
         first_opened_at = coalesce(first_opened_at, now()),
         last_opened_at = now()
   WHERE token = p_token;
  IF v_tok.first_opened_at IS NULL THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('stay.portal_opened', 'platform', v_res.property_id, NULL, 'guest', 'reservation', v_res.id,
            jsonb_build_object('phase', stay__phase(v_res.status)));
  END IF;

  v_phase := stay__phase(v_res.status);
  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;
  SELECT * INTO v_prop FROM properties WHERE id = v_res.property_id;
  SELECT * INTO v_hotel FROM hotels WHERE property_id = v_res.property_id;
  v_pol := coalesce(v_prop.policies, '{}'::jsonb);
  SELECT * INTO v_item FROM reservation_items WHERE reservation_id = v_res.id ORDER BY created_at LIMIT 1;
  SELECT number INTO v_room_no FROM rooms WHERE id = v_item.room_id;
  SELECT name INTO v_room_type FROM room_types WHERE id = v_item.room_type_id;
  SELECT * INTO v_folio FROM folios
   WHERE reservation_id = v_res.id AND status <> 'voided'
   ORDER BY (status = 'open') DESC, opened_at DESC LIMIT 1;
  SELECT * INTO v_checkout FROM stay_checkouts WHERE reservation_id = v_res.id;
  v_remaining := stay__remaining_nights(v_phase, v_res.check_in_date, v_res.check_out_date, v_res.nights);
  v_guests := GREATEST(v_res.adults + v_res.children, 1);

  -- Ofertas elegíveis
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'category', o.category, 'title', o.title, 'description', o.description,
           'price', o.price, 'pricing_unit', o.pricing_unit, 'requires_approval', o.requires_approval,
           'icon', o.icon, 'image_url', o.image_url, 'terms', o.terms,
           'max_quantity', o.max_quantity,
           'default_quantity', CASE WHEN o.pricing_unit IN ('per_guest', 'per_guest_night') THEN LEAST(v_guests, o.max_quantity) ELSE 1 END,
           'multiplier', stay__offer_multiplier(o.pricing_unit, v_remaining),
           'needs_schedule', o.category IN ('spa', 'transfer', 'experience')
         ) ORDER BY o.sort_order, o.title), '[]'::jsonb)
    INTO v_offers
    FROM upsell_offers o
   WHERE o.property_id = v_res.property_id
     AND stay__offer_block(o, v_phase, v_res.check_in_date, v_res.nights, v_item.room_type_id,
           (SELECT count(*)::int FROM upsell_orders uo
             WHERE uo.reservation_id = v_res.id AND uo.offer_id = o.id
               AND uo.status NOT IN ('declined', 'cancelled'))) IS NULL;

  -- Room service: cardápio dos outlets (dedicados, se existirem)
  v_has_rs := EXISTS (SELECT 1 FROM fb_outlets WHERE property_id = v_res.property_id AND active AND kind = 'room_service');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', fo.id, 'name', fo.name, 'kind', fo.kind, 'description', fo.description,
           'opens_at', to_char(fo.opens_at, 'HH24:MI'), 'closes_at', to_char(fo.closes_at, 'HH24:MI'),
           'open_now', stay__outlet_open(fo.opens_at, fo.closes_at),
           'service_charge_pct', fo.service_charge_pct,
           'categories', coalesce((
             SELECT jsonb_agg(jsonb_build_object(
                      'id', c.id, 'name', c.name, 'kind', c.kind,
                      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                                 'id', mi.id, 'name', mi.name, 'description', mi.description,
                                 'price', mi.price, 'allergens', mi.allergens,
                                 'is_signature', mi.is_signature, 'prep_minutes', mi.prep_minutes,
                                 'photo_url', mi.photo_url
                               ) ORDER BY mi.sort_order, mi.name), '[]'::jsonb)
                                FROM fb_menu_items mi
                               WHERE mi.category_id = c.id AND mi.available)
                    ) ORDER BY c.sort_order, c.name)
               FROM fb_categories c
              WHERE c.outlet_id = fo.id AND c.active
                AND EXISTS (SELECT 1 FROM fb_menu_items mi WHERE mi.category_id = c.id AND mi.available)
           ), '[]'::jsonb)
         ) ORDER BY fo.name), '[]'::jsonb)
    INTO v_rs
    FROM fb_outlets fo
   WHERE fo.property_id = v_res.property_id AND fo.active
     AND ((v_has_rs AND fo.kind = 'room_service')
          OR (NOT v_has_rs AND fo.kind IN ('restaurant', 'bar', 'cafe', 'breakfast')));

  RETURN jsonb_build_object(
    'ok', true,
    'phase', v_phase,
    'today', v_today,
    'token_expires_at', v_tok.expires_at,
    'hotel', jsonb_build_object(
      'property_id', v_prop.id,
      'name', coalesce(nullif(v_hotel.trade_name, ''), v_prop.name),
      'location', v_prop.location,
      'address', nullif(v_pol ->> 'address', ''),
      'phone', nullif(v_pol ->> 'phone', ''),
      'email', nullif(v_pol ->> 'email', ''),
      'photo_url', v_prop.photo_url,
      'wifi_name', nullif(v_pol ->> 'wifiName', ''),
      'wifi_password', CASE WHEN v_phase IN ('in_stay', 'pre_arrival') THEN nullif(v_pol ->> 'wifiPassword', '') ELSE NULL END,
      'check_in_time', coalesce(nullif(v_pol ->> 'checkInTime', ''), to_char(v_hotel.default_check_in_time, 'HH24:MI'), '15:00'),
      'check_out_time', coalesce(nullif(v_pol ->> 'checkOutTime', ''), to_char(v_hotel.default_check_out_time, 'HH24:MI'), '11:00'),
      'breakfast_included', coalesce((v_pol ->> 'breakfastIncluded')::boolean, false),
      'breakfast_start', nullif(v_pol ->> 'breakfastTimeStart', ''),
      'breakfast_end', nullif(v_pol ->> 'breakfastTimeEnd', ''),
      'house_rules', nullif(v_pol ->> 'houseRules', ''),
      'parking', nullif(v_pol ->> 'parkingAvailable', '')
    ),
    'guest', jsonb_build_object(
      'first_name', stay__first_name(v_guest.full_name),
      'full_name', v_guest.full_name,
      'has_email', coalesce(v_guest.email, '') <> '',
      'has_phone', coalesce(v_guest.phone, '') <> ''
    ),
    'reservation', jsonb_build_object(
      'id', v_res.id, 'code', v_res.confirmation_code, 'status', v_res.status,
      'check_in_date', v_res.check_in_date, 'check_out_date', v_res.check_out_date,
      'nights', v_res.nights, 'remaining_nights', v_remaining,
      'adults', v_res.adults, 'children', v_res.children,
      'room_number', v_room_no, 'room_type', v_room_type,
      'arrival_time_estimate', to_char(v_res.arrival_time_estimate, 'HH24:MI')
    ),
    'folio', CASE WHEN v_folio.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_folio.id, 'status', v_folio.status,
      'total_charges', v_folio.total_charges, 'total_payments', v_folio.total_payments,
      'balance', v_folio.balance,
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', fi.id, 'kind', fi.kind, 'description', fi.description,
                 'posted_at', fi.posted_at, 'quantity', fi.quantity, 'unit_price', fi.unit_price,
                 'amount', fi.amount
               ) ORDER BY fi.posted_at, fi.created_at)
          FROM folio_items fi
         WHERE fi.folio_id = v_folio.id AND NOT fi.voided AND fi.voids_item_id IS NULL
      ), '[]'::jsonb)
    ) END,
    'requests', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', q.id, 'category', q.category, 'item_code', q.item_code, 'label', q.label,
               'note', q.note, 'preferred_time', q.preferred_time, 'created_at', q.created_at,
               'status', stay__request_status(q)
             ) ORDER BY q.created_at DESC)
        FROM stay_guest_requests q WHERE q.reservation_id = v_res.id
    ), '[]'::jsonb),
    'offers', CASE WHEN v_phase IN ('pre_arrival', 'in_stay') THEN v_offers ELSE '[]'::jsonb END,
    'orders', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', uo.id, 'title', uo.title, 'category', uo.category, 'quantity', uo.quantity,
               'nights', uo.nights, 'total_amount', uo.total_amount, 'status', uo.status,
               'payment_mode', uo.payment_mode, 'payment_status', uo.payment_status,
               'payment_info', uo.payment_info, 'requested_for', uo.requested_for,
               'staff_notes', uo.staff_notes, 'created_at', uo.created_at,
               'icon', (SELECT icon FROM upsell_offers WHERE id = uo.offer_id)
             ) ORDER BY uo.created_at DESC)
        FROM upsell_orders uo WHERE uo.reservation_id = v_res.id
    ), '[]'::jsonb),
    'room_service', jsonb_build_object(
      'available', v_phase = 'in_stay' AND v_item.room_id IS NOT NULL AND jsonb_array_length(v_rs) > 0,
      'reason', CASE WHEN v_phase <> 'in_stay' THEN 'requires_checkin'
                     WHEN v_item.room_id IS NULL THEN 'room_not_assigned'
                     WHEN jsonb_array_length(v_rs) = 0 THEN 'no_menu' ELSE NULL END,
      'outlets', CASE WHEN v_phase = 'in_stay' THEN v_rs ELSE '[]'::jsonb END,
      'orders', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', fo.id, 'number', fo.number, 'status', fo.status, 'total', fo.total,
                 'opened_at', fo.opened_at,
                 'outlet', (SELECT name FROM fb_outlets WHERE id = fo.outlet_id),
                 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', oi.item_name, 'quantity', oi.quantity) ORDER BY oi.added_at), '[]'::jsonb)
                             FROM fb_order_items oi WHERE oi.order_id = fo.id AND oi.status <> 'cancelled')
               ) ORDER BY fo.opened_at DESC)
          FROM fb_orders fo WHERE fo.reservation_id = v_res.id AND fo.number LIKE 'RS%'
      ), '[]'::jsonb)
    ),
    'checkout', jsonb_build_object(
      'available', v_phase = 'in_stay' AND v_today >= v_res.check_out_date - 1,
      'opens_on', v_res.check_out_date - 1,
      'departure_day', v_today >= v_res.check_out_date,
      'balance', coalesce(CASE WHEN v_folio.status = 'open' THEN v_folio.balance ELSE 0 END, 0),
      'state', CASE WHEN v_checkout.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', v_checkout.id, 'status', v_checkout.status, 'payment_status', v_checkout.payment_status,
        'payment_info', v_checkout.payment_info, 'amount_paid', v_checkout.amount_paid,
        'nps_score', v_checkout.nps_score, 'completed_at', v_checkout.completed_at,
        'requested_at', v_checkout.requested_at, 'settle_at_desk', v_checkout.settle_at_desk
      ) END
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION stay_request_create(
  p_token text, p_category text, p_item_code text, p_note text DEFAULT NULL, p_preferred_time text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok    stay_portal_tokens%ROWTYPE;
  v_err    text;
  v_res    reservations%ROWTYPE;
  v_guest  hotel_guests%ROWTYPE;
  v_phase  text;
  v_label  text;
  v_note   text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_pref   text := nullif(left(trim(coalesce(p_preferred_time, '')), 40), '');
  v_room   text;
  v_room_no text;
  v_id     text := stay__new_id('sgr-');
  v_link_type text;
  v_link_id   text;
  v_recent integer;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id AND property_id = v_tok.property_id;
  v_phase := stay__phase(v_res.status);
  IF v_phase NOT IN ('pre_arrival', 'in_stay') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_available');
  END IF;

  v_label := stay__request_label(p_category, p_item_code);
  IF v_label IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_item');
  END IF;
  IF p_item_code = 'other' AND v_note IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'note_required');
  END IF;

  SELECT count(*) INTO v_recent FROM stay_guest_requests
   WHERE reservation_id = v_res.id AND created_at > now() - interval '1 day';
  IF v_recent >= 25 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many_requests');
  END IF;

  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;
  SELECT ri.room_id, rm.number INTO v_room, v_room_no
    FROM reservation_items ri LEFT JOIN rooms rm ON rm.id = ri.room_id
   WHERE ri.reservation_id = v_res.id ORDER BY ri.created_at LIMIT 1;

  IF v_phase = 'in_stay' AND v_room IS NOT NULL THEN
    IF p_category = 'maintenance' THEN
      v_link_type := 'maintenance_ticket';
      v_link_id := stay__new_id('mt-stay-');
      INSERT INTO maintenance_tickets (id, property_id, title, description, area, priority, status,
                                       reported_by, reported_by_name)
      VALUES (v_link_id, v_res.property_id, 'Quarto ' || v_room_no || ' · ' || v_label,
              concat_ws(' · ', 'Portal do hóspede', v_note, CASE WHEN v_pref IS NOT NULL THEN 'Preferência: ' || v_pref END),
              'Quarto ' || v_room_no,
              CASE WHEN p_item_code IN ('ac', 'shower') THEN 'high' ELSE 'medium' END,
              'open', 'guest_portal', coalesce(v_guest.full_name, 'Hóspede'));
    ELSE
      v_link_type := 'housekeeping_task';
      v_link_id := stay__new_id('hkt-stay-');
      INSERT INTO housekeeping_tasks (id, property_id, room_id, kind, status, priority, scheduled_for,
                                      estimated_minutes, notes, metadata)
      VALUES (v_link_id, v_res.property_id, v_room,
              CASE WHEN p_item_code = 'turn_down' THEN 'turn_down' ELSE 'stayover' END,
              'pending',
              CASE WHEN p_category = 'amenity' THEN 'high' ELSE 'normal' END,
              stay__today(),
              CASE WHEN p_category = 'amenity' THEN 10 WHEN p_item_code = 'turn_down' THEN 15 ELSE 30 END,
              concat_ws(' · ', 'Portal do hóspede', v_label, v_note, CASE WHEN v_pref IS NOT NULL THEN 'Preferência: ' || v_pref END),
              jsonb_build_object('source', 'guest_portal', 'request_id', v_id, 'item_code', p_item_code,
                                 'reservation_id', v_res.id));
    END IF;
  ELSIF v_phase = 'pre_arrival' THEN
    UPDATE reservations
       SET special_requests = concat_ws(E'\n', nullif(special_requests, ''),
                                        'Portal: ' || v_label || coalesce(' — ' || v_note, ''))
     WHERE id = v_res.id;
  END IF;

  INSERT INTO stay_guest_requests (id, property_id, reservation_id, room_id, category, item_code, label,
                                   note, preferred_time, status, linked_entity_type, linked_entity_id)
  VALUES (v_id, v_res.property_id, v_res.id, v_room, p_category, p_item_code, v_label,
          v_note, v_pref, 'open', v_link_type, v_link_id);

  PERFORM stay__notify(v_res.property_id,
                       CASE WHEN v_room_no IS NOT NULL THEN 'Quarto ' || v_room_no || ' · ' || v_label ELSE v_label END,
                       coalesce(stay__first_name(v_guest.full_name), 'Hóspede') || ' pediu pelo portal'
                         || coalesce(': ' || v_note, '.'),
                       CASE WHEN p_category = 'maintenance' THEN 'high' ELSE 'normal' END,
                       CASE WHEN p_category = 'maintenance' THEN 'Wrench' ELSE 'ConciergeBell' END);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('stay.request_created', 'operations', v_res.property_id, NULL, 'guest', 'stay_guest_request', v_id,
          jsonb_build_object('reservation_id', v_res.id, 'category', p_category, 'item_code', p_item_code,
                             'linked_type', v_link_type, 'linked_id', v_link_id));

  RETURN jsonb_build_object('ok', true, 'request_id', v_id, 'label', v_label,
                            'linked', v_link_type IS NOT NULL, 'room_number', v_room_no);
END;
$$;

CREATE OR REPLACE FUNCTION stay_room_service_order(
  p_token text, p_outlet_id text, p_items jsonb, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok     stay_portal_tokens%ROWTYPE;
  v_err     text;
  v_res     reservations%ROWTYPE;
  v_guest   hotel_guests%ROWTYPE;
  v_outlet  fb_outlets%ROWTYPE;
  v_mi      fb_menu_items%ROWTYPE;
  v_line    record;
  v_room    text;
  v_room_no text;
  v_folio   text;
  v_order   text := stay__new_id('fb-ord-rs-');
  v_number  text;
  v_seq     integer;
  v_total   numeric(12,2);
  v_count   integer := 0;
  v_prep    integer := 0;
  v_fi      text;
  v_try     integer := 0;
  v_has_rs  boolean;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id AND property_id = v_tok.property_id;
  IF stay__phase(v_res.status) <> 'in_stay' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'requires_checkin');
  END IF;
  SELECT ri.room_id, rm.number INTO v_room, v_room_no
    FROM reservation_items ri LEFT JOIN rooms rm ON rm.id = ri.room_id
   WHERE ri.reservation_id = v_res.id ORDER BY ri.created_at LIMIT 1;
  IF v_room IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_not_assigned');
  END IF;

  v_has_rs := EXISTS (SELECT 1 FROM fb_outlets WHERE property_id = v_res.property_id AND active AND kind = 'room_service');
  SELECT * INTO v_outlet FROM fb_outlets
   WHERE id = p_outlet_id AND property_id = v_res.property_id AND active
     AND ((v_has_rs AND kind = 'room_service') OR (NOT v_has_rs AND kind IN ('restaurant', 'bar', 'cafe', 'breakfast')));
  IF v_outlet.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_not_found');
  END IF;
  IF NOT stay__outlet_open(v_outlet.opens_at, v_outlet.closes_at) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outlet_closed', 'opens_at', to_char(v_outlet.opens_at, 'HH24:MI'));
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_order');
  END IF;
  IF jsonb_array_length(p_items) > 30 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many_items');
  END IF;

  v_folio := stay__open_folio(v_res.id, true);
  IF v_folio IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_unavailable');
  END IF;
  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;

  -- Número sequencial diário "RS001" por outlet (retenta em corrida).
  SELECT count(*) INTO v_seq FROM fb_orders
   WHERE outlet_id = v_outlet.id AND number LIKE 'RS%' AND opened_at::date = current_date;
  LOOP
    v_try := v_try + 1;
    v_number := 'RS' || lpad((v_seq + v_try)::text, 3, '0');
    BEGIN
      INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count,
                             reservation_id, guest_name, status, notes, opened_at, sent_at)
      VALUES (v_order, v_outlet.id, v_res.property_id, NULL, v_number, NULL, GREATEST(v_res.adults, 1),
              v_res.id,
              'Room service · qto ' || v_room_no || ' · ' || coalesce(stay__first_name(v_guest.full_name), 'Hóspede'),
              'sent_to_kitchen',
              concat_ws(' · ', 'Pedido pelo portal do hóspede', nullif(left(trim(coalesce(p_notes, '')), 300), '')),
              now(), now());
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try >= 8 THEN RAISE; END IF;
    END;
  END LOOP;

  FOR v_line IN
    SELECT * FROM jsonb_to_recordset(p_items) AS x(menu_item_id text, quantity integer, note text)
  LOOP
    SELECT * INTO v_mi FROM fb_menu_items
     WHERE id = v_line.menu_item_id AND outlet_id = v_outlet.id AND available;
    IF v_mi.id IS NULL THEN
      RAISE EXCEPTION 'item_unavailable' USING ERRCODE = '22023';
    END IF;
    INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity,
                                line_total, station, status, special_request, added_by)
    VALUES (stay__new_id('fb-oi-rs-'), v_order, v_mi.id, v_res.property_id, v_mi.name, v_mi.price,
            LEAST(GREATEST(coalesce(v_line.quantity, 1), 1), 20),
            v_mi.price * LEAST(GREATEST(coalesce(v_line.quantity, 1), 1), 20),
            v_mi.station, 'pending', nullif(left(trim(coalesce(v_line.note, '')), 200), ''), NULL);
    v_count := v_count + 1;
    v_prep := GREATEST(v_prep, coalesce(v_mi.prep_minutes, 15));
  END LOOP;

  SELECT total INTO v_total FROM fb_orders WHERE id = v_order;
  IF coalesce(v_total, 0) > 0 THEN
    v_fi := stay__post_charge(v_folio, 'food_beverage',
                              'Room service · ' || v_outlet.name || ' · ' || v_number, 1, v_total,
                              jsonb_build_object('source', 'guest_portal', 'order_id', v_order, 'outlet_id', v_outlet.id));
    INSERT INTO fb_order_payments (id, order_id, property_id, amount, method, reservation_id, folio_id,
                                   folio_item_id, payer_name, notes)
    VALUES (stay__new_id('fb-pay-rs-'), v_order, v_res.property_id, v_total, 'charge_to_room', v_res.id,
            v_folio, v_fi, v_guest.full_name, 'Lançado na conta pelo portal do hóspede');
    UPDATE fb_orders SET paid_amount = v_total, payment_method = 'charge_to_room', updated_at = now()
     WHERE id = v_order;
  END IF;

  PERFORM stay__notify(v_res.property_id, 'Room service · quarto ' || v_room_no,
                       v_outlet.name || ' · ' || v_number || ' · ' || v_count || ' itens · R$ '
                         || to_char(coalesce(v_total, 0), 'FM999G990D00'),
                       'high', 'UtensilsCrossed');
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('stay.room_service_ordered', 'operations', v_res.property_id, NULL, 'guest', 'fb_order', v_order,
          jsonb_build_object('reservation_id', v_res.id, 'number', v_number, 'total', v_total, 'items', v_count));

  RETURN jsonb_build_object('ok', true, 'order_id', v_order, 'number', v_number, 'total', coalesce(v_total, 0),
                            'items', v_count, 'eta_minutes', v_prep + 15, 'folio_item_id', v_fi);
END;
$$;

CREATE OR REPLACE FUNCTION stay_upsell_purchase(
  p_token text, p_offer_id text, p_quantity integer DEFAULT 1,
  p_requested_for timestamptz DEFAULT NULL, p_notes text DEFAULT NULL, p_pay_now boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok     stay_portal_tokens%ROWTYPE;
  v_err     text;
  v_res     reservations%ROWTYPE;
  v_guest   hotel_guests%ROWTYPE;
  v_offer   upsell_offers%ROWTYPE;
  v_phase   text;
  v_room_type text;
  v_taken   integer;
  v_block   text;
  v_qty     integer;
  v_mult    integer;
  v_total   numeric(12,2);
  v_status  text;
  v_pay_now boolean;
  v_id      text := stay__new_id('ups-ord-');
  v_hotel   text;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id AND property_id = v_tok.property_id;
  v_phase := stay__phase(v_res.status);
  IF v_phase NOT IN ('pre_arrival', 'in_stay') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_available');
  END IF;

  SELECT * INTO v_offer FROM upsell_offers WHERE id = p_offer_id AND property_id = v_res.property_id;
  SELECT room_type_id INTO v_room_type FROM reservation_items WHERE reservation_id = v_res.id ORDER BY created_at LIMIT 1;
  SELECT count(*) INTO v_taken FROM upsell_orders
   WHERE reservation_id = v_res.id AND offer_id = p_offer_id AND status NOT IN ('declined', 'cancelled');
  v_block := stay__offer_block(v_offer, v_phase, v_res.check_in_date, v_res.nights, v_room_type, v_taken);
  IF v_block IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'offer_unavailable', 'reason', v_block);
  END IF;
  IF p_requested_for IS NOT NULL AND (p_requested_for < now() - interval '1 hour' OR p_requested_for > now() + interval '120 days') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_schedule');
  END IF;

  v_qty := LEAST(GREATEST(coalesce(p_quantity, 1), 1), v_offer.max_quantity);
  v_mult := stay__offer_multiplier(v_offer.pricing_unit,
              stay__remaining_nights(v_phase, v_res.check_in_date, v_res.check_out_date, v_res.nights));
  v_total := round(v_offer.price * v_qty * v_mult, 2);
  v_status := CASE WHEN v_offer.requires_approval THEN 'requested' ELSE 'confirmed' END;
  v_pay_now := coalesce(p_pay_now, false) AND NOT v_offer.requires_approval AND v_total > 0;

  INSERT INTO upsell_orders (id, property_id, offer_id, reservation_id, guest_id, category, title, quantity,
                             nights, unit_price, total_amount, status, stay_phase, source, payment_mode,
                             payment_status, requested_for, guest_notes)
  VALUES (v_id, v_res.property_id, v_offer.id, v_res.id, v_res.primary_guest_id, v_offer.category, v_offer.title,
          v_qty, v_mult, v_offer.price, v_total, 'requested', v_phase, 'portal',
          CASE WHEN v_pay_now THEN 'online' ELSE 'room_charge' END, 'unpaid', p_requested_for,
          nullif(left(trim(coalesce(p_notes, '')), 500), ''));

  IF v_status = 'confirmed' THEN
    PERFORM stay__upsell_confirm(v_id);
  END IF;

  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;
  SELECT coalesce(nullif(h.trade_name, ''), p.name) INTO v_hotel
    FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = v_res.property_id;

  PERFORM stay__notify(v_res.property_id,
                       CASE WHEN v_status = 'requested' THEN 'Upsell aguarda aprovação' ELSE 'Upsell vendido' END,
                       coalesce(stay__first_name(v_guest.full_name), 'Hóspede') || ' · ' || v_offer.title || ' · R$ '
                         || to_char(v_total, 'FM999G990D00'),
                       CASE WHEN v_status = 'requested' THEN 'high' ELSE 'normal' END, 'Sparkles');
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('upsell.ordered', 'finance-intel', v_res.property_id, NULL, 'guest', 'upsell_order', v_id,
          jsonb_build_object('reservation_id', v_res.id, 'offer_id', v_offer.id, 'category', v_offer.category,
                             'total', v_total, 'status', v_status, 'pay_now', v_pay_now));

  RETURN jsonb_build_object(
    'ok', true, 'order_id', v_id, 'status', v_status, 'title', v_offer.title, 'property_id', v_res.property_id,
    'total_amount', v_total, 'requires_approval', v_offer.requires_approval,
    'needs_charge', v_pay_now,
    'charge', CASE WHEN v_pay_now THEN jsonb_build_object(
      'amount', v_total,
      'description', v_offer.title || ' · ' || v_hotel || ' · reserva ' || v_res.confirmation_code,
      'customer', jsonb_build_object('name', v_guest.full_name, 'email', v_guest.email, 'phone', v_guest.phone,
                                     'cpf', CASE WHEN v_guest.document_type = 'cpf' THEN v_guest.document_number END)
    ) ELSE NULL END
  );
END;
$$;

-- Resultado da cobrança (createCharge) para um pedido ou check-out.
CREATE OR REPLACE FUNCTION stay_payment_attach(
  p_token text, p_ref_type text, p_ref_id text, p_payment_id text, p_status text,
  p_method text DEFAULT NULL, p_info jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok   stay_portal_tokens%ROWTYPE;
  v_err   text;
  v_owner text;
  v_item  text;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;
  IF p_ref_type NOT IN ('upsell', 'checkout') OR p_status NOT IN ('pending', 'paid', 'simulated', 'failed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;

  IF p_ref_type = 'upsell' THEN
    SELECT reservation_id INTO v_owner FROM upsell_orders WHERE id = p_ref_id;
  ELSE
    SELECT reservation_id INTO v_owner FROM stay_checkouts WHERE id = p_ref_id;
  END IF;
  IF v_owner IS DISTINCT FROM v_tok.reservation_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF p_status IN ('paid', 'simulated') THEN
    v_item := stay__settle_payment(p_ref_type, p_ref_id, p_payment_id, p_method, p_status = 'simulated');
    IF p_ref_type = 'upsell' THEN
      UPDATE upsell_orders SET payment_info = coalesce(p_info, '{}'::jsonb) WHERE id = p_ref_id;
    ELSE
      UPDATE stay_checkouts SET payment_info = coalesce(p_info, '{}'::jsonb) WHERE id = p_ref_id;
    END IF;
  ELSIF p_status = 'pending' THEN
    IF p_ref_type = 'upsell' THEN
      UPDATE upsell_orders SET payment_status = 'pending', payment_id = p_payment_id, payment_mode = 'online',
                               payment_info = coalesce(p_info, '{}'::jsonb), updated_at = now()
       WHERE id = p_ref_id;
    ELSE
      UPDATE stay_checkouts SET payment_status = 'pending', payment_id = p_payment_id, status = 'pending_payment',
                                payment_info = coalesce(p_info, '{}'::jsonb), updated_at = now()
       WHERE id = p_ref_id;
    END IF;
  ELSE
    IF p_ref_type = 'upsell' THEN
      UPDATE upsell_orders SET payment_status = 'failed', payment_mode = 'room_charge',
                               payment_info = jsonb_build_object('error', p_error), updated_at = now()
       WHERE id = p_ref_id;
    ELSE
      UPDATE stay_checkouts SET payment_status = 'failed', status = 'started',
                                payment_info = jsonb_build_object('error', p_error), updated_at = now()
       WHERE id = p_ref_id;
    END IF;
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('stay.payment_recorded', 'finance-intel', v_tok.property_id, NULL, 'guest',
          CASE WHEN p_ref_type = 'upsell' THEN 'upsell_order' ELSE 'stay_checkout' END, p_ref_id,
          jsonb_build_object('status', p_status, 'payment_id', p_payment_id, 'method', p_method,
                             'folio_item_id', v_item, 'error', p_error));

  RETURN jsonb_build_object('ok', true, 'status', p_status, 'folio_item_id', v_item);
END;
$$;

CREATE OR REPLACE FUNCTION stay_checkout_start(p_token text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok    stay_portal_tokens%ROWTYPE;
  v_err    text;
  v_res    reservations%ROWTYPE;
  v_guest  hotel_guests%ROWTYPE;
  v_folio  folios%ROWTYPE;
  v_c      stay_checkouts%ROWTYPE;
  v_hotel  text;
  v_balance numeric(12,2);
  v_folio_id text;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id AND property_id = v_tok.property_id;
  IF v_res.status = 'checked_out' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_checked_out');
  END IF;
  IF v_res.status <> 'checked_in' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'requires_checkin');
  END IF;
  IF stay__today() < v_res.check_out_date - 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_early', 'opens_on', v_res.check_out_date - 1);
  END IF;

  PERFORM stay__sync_payments(v_res.id);
  v_folio_id := stay__open_folio(v_res.id, false);
  SELECT * INTO v_folio FROM folios WHERE id = v_folio_id;
  v_balance := GREATEST(coalesce(v_folio.balance, 0), 0);

  SELECT * INTO v_c FROM stay_checkouts WHERE reservation_id = v_res.id FOR UPDATE;
  IF v_c.id IS NOT NULL AND v_c.payment_status = 'pending' THEN
    RETURN jsonb_build_object('ok', true, 'checkout_id', v_c.id, 'amount', v_c.balance_at_start,
                              'pending', true, 'payment_info', v_c.payment_info);
  END IF;
  IF v_c.id IS NULL THEN
    INSERT INTO stay_checkouts (id, property_id, reservation_id, folio_id, status, balance_at_start)
    VALUES (stay__new_id('sco-'), v_res.property_id, v_res.id, v_folio.id,
            CASE WHEN v_balance > 0 THEN 'pending_payment' ELSE 'started' END, v_balance)
    RETURNING * INTO v_c;
  ELSIF v_c.status IN ('started', 'pending_payment', 'requested', 'scheduled') THEN
    UPDATE stay_checkouts
       SET folio_id = v_folio.id, balance_at_start = v_balance,
           status = CASE WHEN v_c.status IN ('requested', 'scheduled') THEN v_c.status
                         WHEN v_balance > 0 THEN 'pending_payment' ELSE 'started' END,
           payment_status = CASE WHEN payment_status = 'failed' THEN 'none' ELSE payment_status END,
           updated_at = now()
     WHERE id = v_c.id
    RETURNING * INTO v_c;
  END IF;

  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;
  SELECT coalesce(nullif(h.trade_name, ''), p.name) INTO v_hotel
    FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = v_res.property_id;

  RETURN jsonb_build_object(
    'ok', true, 'checkout_id', v_c.id, 'amount', v_balance, 'pending', false, 'property_id', v_res.property_id,
    'description', 'Check-out · ' || v_hotel || ' · reserva ' || v_res.confirmation_code,
    'customer', jsonb_build_object('name', v_guest.full_name, 'email', v_guest.email, 'phone', v_guest.phone,
                                   'cpf', CASE WHEN v_guest.document_type = 'cpf' THEN v_guest.document_number END)
  );
END;
$$;

CREATE OR REPLACE FUNCTION stay_checkout_complete(
  p_token text,
  p_nps integer DEFAULT NULL,
  p_rating_room integer DEFAULT NULL,
  p_rating_staff integer DEFAULT NULL,
  p_rating_cleanliness integer DEFAULT NULL,
  p_feedback text DEFAULT NULL,
  p_settle_at_desk boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok      stay_portal_tokens%ROWTYPE;
  v_err      text;
  v_res      reservations%ROWTYPE;
  v_guest    hotel_guests%ROWTYPE;
  v_folio    folios%ROWTYPE;
  v_c        stay_checkouts%ROWTYPE;
  v_today    date := stay__today();
  v_balance  numeric(12,2);
  v_status   text;
  v_survey   text;
  v_room     text;
  v_room_no  text;
  v_feedback text := nullif(left(trim(coalesce(p_feedback, '')), 1000), '');
  v_rate     integer;
  v_folio_id text;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  v_err := stay__token_error(v_tok);
  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err);
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id AND property_id = v_tok.property_id FOR UPDATE;
  IF v_res.status = 'checked_out' THEN
    RETURN jsonb_build_object('ok', true, 'status', 'completed', 'checked_out', true, 'already', true);
  END IF;
  IF v_res.status <> 'checked_in' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'requires_checkin');
  END IF;
  IF v_today < v_res.check_out_date - 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_early', 'opens_on', v_res.check_out_date - 1);
  END IF;
  IF p_nps IS NOT NULL AND (p_nps < 0 OR p_nps > 10) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_nps');
  END IF;
  FOREACH v_rate IN ARRAY ARRAY[p_rating_room, p_rating_staff, p_rating_cleanliness] LOOP
    IF v_rate IS NOT NULL AND (v_rate < 1 OR v_rate > 5) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_rating');
    END IF;
  END LOOP;

  PERFORM stay__sync_payments(v_res.id);
  v_folio_id := stay__open_folio(v_res.id, false);
  SELECT * INTO v_folio FROM folios WHERE id = v_folio_id FOR UPDATE;
  v_balance := GREATEST(coalesce(v_folio.balance, 0), 0);
  IF v_balance > 0.005 AND NOT coalesce(p_settle_at_desk, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'balance_due', 'balance', v_balance);
  END IF;

  v_status := CASE WHEN v_balance > 0.005 THEN 'requested'
                   WHEN v_today >= v_res.check_out_date THEN 'completed'
                   ELSE 'scheduled' END;

  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;

  -- NPS → pesquisa pós-estadia existente (reaproveita a pendente, se houver)
  IF p_nps IS NOT NULL THEN
    SELECT id INTO v_survey FROM reservation_post_stay_surveys
     WHERE reservation_id = v_res.id AND status IN ('pending', 'sent')
     ORDER BY sent_at DESC NULLS LAST, id LIMIT 1;
    IF v_survey IS NOT NULL THEN
      UPDATE reservation_post_stay_surveys
         SET nps_score = p_nps, rating_room = p_rating_room, rating_staff = p_rating_staff,
             rating_cleanliness = p_rating_cleanliness, feedback = v_feedback,
             status = 'responded', responded_at = now()
       WHERE id = v_survey;
    ELSIF NOT EXISTS (SELECT 1 FROM reservation_post_stay_surveys WHERE reservation_id = v_res.id AND status = 'responded') THEN
      v_survey := 'pss_' || replace(gen_random_uuid()::text, '-', '');
      INSERT INTO reservation_post_stay_surveys (id, reservation_id, property_id, guest_id, token, nps_score,
                                                 feedback, rating_room, rating_staff, rating_cleanliness,
                                                 responded_at, expires_at, status)
      VALUES (v_survey, v_res.id, v_res.property_id, v_res.primary_guest_id,
              'pss_tok_' || replace(gen_random_uuid()::text, '-', ''), p_nps, v_feedback,
              p_rating_room, p_rating_staff, p_rating_cleanliness, now(), now() + interval '30 days', 'responded');
    END IF;
    IF v_survey IS NOT NULL THEN
      INSERT INTO event_log (property_id, event_type, source_service, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES (v_res.property_id, 'survey.submitted', 'platform', NULL, 'guest', 'survey', v_survey,
              jsonb_build_object('nps_score', p_nps, 'reservation_id', v_res.id, 'source', 'express_checkout'));
    END IF;
  END IF;

  INSERT INTO stay_checkouts (id, property_id, reservation_id, folio_id, status, balance_at_start)
  VALUES (stay__new_id('sco-'), v_res.property_id, v_res.id, v_folio.id, 'started', v_balance)
  ON CONFLICT (reservation_id) DO NOTHING;
  UPDATE stay_checkouts
     SET status = v_status, folio_id = coalesce(v_folio.id, folio_id),
         settle_at_desk = v_balance > 0.005,
         nps_score = coalesce(p_nps, nps_score), rating_room = coalesce(p_rating_room, rating_room),
         rating_staff = coalesce(p_rating_staff, rating_staff),
         rating_cleanliness = coalesce(p_rating_cleanliness, rating_cleanliness),
         feedback = coalesce(v_feedback, feedback),
         survey_id = coalesce(v_survey, survey_id),
         requested_at = now(),
         completed_at = CASE WHEN v_status = 'completed' THEN now() ELSE NULL END,
         completed_via = CASE WHEN v_status = 'completed' THEN 'portal' ELSE NULL END,
         updated_at = now()
   WHERE reservation_id = v_res.id
  RETURNING * INTO v_c;

  SELECT ri.room_id, rm.number INTO v_room, v_room_no
    FROM reservation_items ri LEFT JOIN rooms rm ON rm.id = ri.room_id
   WHERE ri.reservation_id = v_res.id ORDER BY ri.created_at LIMIT 1;

  IF v_status = 'completed' THEN
    -- Mesmo efeito de check_out_reservation (030), sem sessão de staff.
    UPDATE reservations SET status = 'checked_out', checked_out_at = now() WHERE id = v_res.id;
    UPDATE reservation_items SET status = 'checked_out' WHERE reservation_id = v_res.id AND status <> 'cancelled';
    UPDATE guest_stays SET actual_check_out_at = now()
     WHERE reservation_item_id IN (SELECT id FROM reservation_items WHERE reservation_id = v_res.id);
    IF v_folio.id IS NOT NULL THEN
      UPDATE folios SET status = 'settled', closed_at = now(), settled_at = now() WHERE id = v_folio.id;
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('folio.settled', 'finance-intel', v_res.property_id, NULL, 'guest', 'folio', v_folio.id,
              jsonb_build_object('source', 'express_checkout'));
    END IF;
    IF v_room IS NOT NULL THEN
      UPDATE rooms SET status = 'cleaning', housekeeping_status = 'dirty' WHERE id = v_room;
      IF NOT EXISTS (SELECT 1 FROM housekeeping_tasks
                      WHERE room_id = v_room AND kind = 'departure' AND scheduled_for = v_today
                        AND status IN ('pending', 'in_progress')) THEN
        INSERT INTO housekeeping_tasks (id, property_id, room_id, kind, status, priority, scheduled_for,
                                        estimated_minutes, notes, metadata)
        VALUES (stay__new_id('hkt-stay-'), v_res.property_id, v_room, 'departure', 'pending', 'high', v_today, 45,
                'Check-out expresso pelo portal',
                jsonb_build_object('source', 'guest_portal', 'reservation_id', v_res.id));
      END IF;
      INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
      VALUES ('room.status_changed', 'operations', v_res.property_id, NULL, 'guest', 'room', v_room,
              jsonb_build_object('status', 'cleaning', 'reason', 'express_checkout'));
    END IF;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('reservation.checked_out', 'operations', v_res.property_id, NULL, 'guest', 'reservation', v_res.id,
            jsonb_build_object('source', 'express_checkout'));
  END IF;

  PERFORM stay__notify(v_res.property_id,
                       CASE v_status WHEN 'completed' THEN 'Check-out expresso concluído'
                                     WHEN 'scheduled' THEN 'Check-out expresso agendado'
                                     ELSE 'Check-out expresso · saldo na recepção' END,
                       coalesce(stay__first_name(v_guest.full_name), 'Hóspede')
                         || coalesce(' · quarto ' || v_room_no, '')
                         || CASE WHEN v_balance > 0.005 THEN ' · saldo R$ ' || to_char(v_balance, 'FM999G990D00') ELSE '' END
                         || coalesce(' · NPS ' || p_nps, ''),
                       CASE WHEN v_balance > 0.005 THEN 'high' ELSE 'normal' END, 'DoorOpen');
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('stay.express_checkout', 'operations', v_res.property_id, NULL, 'guest', 'stay_checkout', v_c.id,
          jsonb_build_object('reservation_id', v_res.id, 'status', v_status, 'balance', v_balance, 'nps', p_nps));

  RETURN jsonb_build_object('ok', true, 'status', v_status, 'checked_out', v_status = 'completed',
                            'balance', v_balance, 'checkout_id', v_c.id);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 4. RPCs do gerente (authenticated + user_role_for)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION upsell_dashboard(p_property_id text, p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_since     timestamptz := now() - make_interval(days => GREATEST(coalesce(p_days, 30), 1));
  v_revenue   numeric(14,2);
  v_orders    integer;
  v_sold      integer;
  v_pending   integer;
  v_opened    integer;
  v_converted integer;
  v_sent      integer;
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(sum(total_amount) FILTER (WHERE status IN ('confirmed', 'fulfilled')), 0),
         count(*),
         count(*) FILTER (WHERE status IN ('confirmed', 'fulfilled')),
         count(*) FILTER (WHERE status = 'requested')
    INTO v_revenue, v_orders, v_sold, v_pending
    FROM upsell_orders WHERE property_id = p_property_id AND created_at >= v_since;

  SELECT count(DISTINCT reservation_id) FILTER (WHERE open_count > 0 AND last_opened_at >= v_since),
         count(DISTINCT reservation_id) FILTER (WHERE sent_at >= v_since)
    INTO v_opened, v_sent
    FROM stay_portal_tokens WHERE property_id = p_property_id;

  SELECT count(DISTINCT t.reservation_id) INTO v_converted
    FROM stay_portal_tokens t
   WHERE t.property_id = p_property_id AND t.open_count > 0 AND t.last_opened_at >= v_since
     AND EXISTS (SELECT 1 FROM upsell_orders o
                  WHERE o.reservation_id = t.reservation_id AND o.status NOT IN ('declined', 'cancelled'));

  RETURN jsonb_build_object(
    'period_days', GREATEST(coalesce(p_days, 30), 1),
    'revenue', v_revenue,
    'orders', v_orders,
    'orders_sold', v_sold,
    'pending_approval', v_pending,
    'avg_ticket', CASE WHEN v_sold > 0 THEN round(v_revenue / v_sold, 2) ELSE 0 END,
    'portals_opened', v_opened,
    'portals_sent', v_sent,
    'converted_reservations', v_converted,
    'conversion_rate', CASE WHEN v_opened > 0 THEN round(v_converted::numeric * 100 / v_opened, 1) ELSE 0 END,
    'by_category', coalesce((
      SELECT jsonb_agg(jsonb_build_object('category', category, 'revenue', revenue, 'orders', n) ORDER BY revenue DESC)
        FROM (SELECT category, sum(total_amount) AS revenue, count(*) AS n
                FROM upsell_orders
               WHERE property_id = p_property_id AND created_at >= v_since AND status IN ('confirmed', 'fulfilled')
               GROUP BY category) s
    ), '[]'::jsonb),
    'requests_open', (SELECT count(*) FROM stay_guest_requests q
                       WHERE q.property_id = p_property_id AND stay__request_status(q) IN ('open', 'in_progress')),
    'express_checkouts', (SELECT count(*) FROM stay_checkouts
                           WHERE property_id = p_property_id AND created_at >= v_since
                             AND status IN ('completed', 'scheduled', 'requested')),
    'avg_nps', (SELECT round(avg(nps_score)::numeric, 1) FROM stay_checkouts
                 WHERE property_id = p_property_id AND nps_score IS NOT NULL AND created_at >= v_since)
  );
END;
$$;

CREATE OR REPLACE FUNCTION upsell_list_orders(
  p_property_id text, p_status text DEFAULT NULL, p_reservation_id text DEFAULT NULL, p_limit integer DEFAULT 100
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC)
      FROM (
        SELECT o.id, o.offer_id, o.reservation_id, o.category, o.title, o.quantity, o.nights, o.unit_price,
               o.total_amount, o.status, o.stay_phase, o.source, o.payment_mode, o.payment_status,
               o.requested_for, o.guest_notes, o.staff_notes, o.decided_at, o.fulfilled_at, o.created_at,
               o.folio_item_id, o.linked_entity_type, o.linked_entity_id,
               r.confirmation_code, r.check_in_date, r.check_out_date, r.status AS reservation_status,
               g.full_name AS guest_name,
               (SELECT rm.number FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                 WHERE ri.reservation_id = r.id ORDER BY ri.created_at LIMIT 1) AS room_number,
               (SELECT icon FROM upsell_offers WHERE id = o.offer_id) AS icon,
               (SELECT name FROM profiles WHERE id = o.decided_by) AS decided_by_name
          FROM upsell_orders o
          JOIN reservations r ON r.id = o.reservation_id
          LEFT JOIN hotel_guests g ON g.id = o.guest_id
         WHERE o.property_id = p_property_id
           AND (p_status IS NULL OR o.status = p_status)
           AND (p_reservation_id IS NULL OR o.reservation_id = p_reservation_id)
         ORDER BY o.created_at DESC
         LIMIT LEAST(GREATEST(coalesce(p_limit, 100), 1), 500)
      ) x
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION upsell_offer_list(p_property_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg((to_jsonb(o) - 'created_by') || jsonb_build_object(
             'orders_count', (SELECT count(*) FROM upsell_orders uo WHERE uo.offer_id = o.id AND uo.status NOT IN ('declined', 'cancelled')),
             'revenue', (SELECT coalesce(sum(total_amount), 0) FROM upsell_orders uo WHERE uo.offer_id = o.id AND uo.status IN ('confirmed', 'fulfilled')),
             'target_room_type_name', (SELECT name FROM room_types WHERE id = o.target_room_type_id),
             'spa_treatment_name', (SELECT name FROM spa_treatments WHERE id = o.spa_treatment_id)
           ) ORDER BY o.active DESC, o.sort_order, o.title)
      FROM upsell_offers o WHERE o.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION upsell_offer_save(p_property_id text, p_offer jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role  text := user_role_for(p_property_id);
  v_id    text := nullif(p_offer ->> 'id', '');
  v_title text := nullif(trim(coalesce(p_offer ->> 'title', '')), '');
  v_price numeric;
  v_rt    text[];
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_title IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'title_required');
  END IF;
  v_price := nullif(p_offer ->> 'price', '')::numeric;
  IF v_price IS NULL OR v_price < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_price');
  END IF;
  IF coalesce(p_offer ->> 'category', '') NOT IN ('early_checkin', 'late_checkout', 'upgrade', 'breakfast',
                                                  'transfer', 'spa', 'experience', 'extra') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_category');
  END IF;
  IF jsonb_typeof(p_offer -> 'eligible_room_type_ids') = 'array' THEN
    SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO v_rt
      FROM jsonb_array_elements_text(p_offer -> 'eligible_room_type_ids') x
     WHERE x IN (SELECT id FROM room_types WHERE property_id = p_property_id);
  ELSE
    v_rt := ARRAY[]::text[];
  END IF;

  IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM upsell_offers WHERE id = v_id AND property_id <> p_property_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_id := coalesce(v_id, stay__new_id('ups-'));

  INSERT INTO upsell_offers (id, property_id, category, title, description, price, pricing_unit, display_window,
                             show_days_before, min_nights, max_quantity, max_per_stay, requires_approval,
                             eligible_room_type_ids, target_room_type_id, spa_treatment_id, icon, image_url,
                             terms, metadata, active, sort_order, created_by)
  VALUES (
    v_id, p_property_id, p_offer ->> 'category', v_title, nullif(trim(coalesce(p_offer ->> 'description', '')), ''),
    round(v_price, 2),
    coalesce(nullif(p_offer ->> 'pricing_unit', ''), 'per_stay'),
    coalesce(nullif(p_offer ->> 'display_window', ''), 'both'),
    coalesce(nullif(p_offer ->> 'show_days_before', '')::integer, 7),
    coalesce(nullif(p_offer ->> 'min_nights', '')::integer, 1),
    coalesce(nullif(p_offer ->> 'max_quantity', '')::integer, 1),
    coalesce(nullif(p_offer ->> 'max_per_stay', '')::integer, 1),
    coalesce((p_offer ->> 'requires_approval')::boolean, false),
    v_rt,
    (SELECT id FROM room_types WHERE id = nullif(p_offer ->> 'target_room_type_id', '') AND property_id = p_property_id),
    (SELECT id FROM spa_treatments WHERE id = nullif(p_offer ->> 'spa_treatment_id', '') AND property_id = p_property_id),
    coalesce(nullif(p_offer ->> 'icon', ''), 'Sparkles'),
    nullif(trim(coalesce(p_offer ->> 'image_url', '')), ''),
    nullif(trim(coalesce(p_offer ->> 'terms', '')), ''),
    CASE WHEN jsonb_typeof(p_offer -> 'metadata') = 'object' THEN p_offer -> 'metadata' ELSE '{}'::jsonb END,
    coalesce((p_offer ->> 'active')::boolean, true),
    coalesce(nullif(p_offer ->> 'sort_order', '')::integer, 0),
    pms_current_profile_id()
  )
  ON CONFLICT (id) DO UPDATE SET
    category = EXCLUDED.category, title = EXCLUDED.title, description = EXCLUDED.description,
    price = EXCLUDED.price, pricing_unit = EXCLUDED.pricing_unit, display_window = EXCLUDED.display_window,
    show_days_before = EXCLUDED.show_days_before, min_nights = EXCLUDED.min_nights,
    max_quantity = EXCLUDED.max_quantity, max_per_stay = EXCLUDED.max_per_stay,
    requires_approval = EXCLUDED.requires_approval, eligible_room_type_ids = EXCLUDED.eligible_room_type_ids,
    target_room_type_id = EXCLUDED.target_room_type_id, spa_treatment_id = EXCLUDED.spa_treatment_id,
    icon = EXCLUDED.icon, image_url = EXCLUDED.image_url, terms = EXCLUDED.terms,
    metadata = EXCLUDED.metadata, active = EXCLUDED.active, sort_order = EXCLUDED.sort_order,
    updated_at = now();

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('upsell.offer_saved', 'platform', p_property_id, auth.uid()::text, v_role, 'upsell_offer', v_id,
          jsonb_build_object('title', v_title, 'price', v_price, 'active', coalesce((p_offer ->> 'active')::boolean, true)));

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION upsell_offer_set_active(p_offer_id text, p_active boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prop text;
  v_role text;
BEGIN
  SELECT property_id INTO v_prop FROM upsell_offers WHERE id = p_offer_id;
  v_role := user_role_for(v_prop);
  IF v_prop IS NULL OR v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE upsell_offers SET active = coalesce(p_active, false), updated_at = now() WHERE id = p_offer_id;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('upsell.offer_toggled', 'platform', v_prop, auth.uid()::text, v_role, 'upsell_offer', p_offer_id,
          jsonb_build_object('active', p_active));
  RETURN jsonb_build_object('ok', true, 'active', coalesce(p_active, false));
END;
$$;

CREATE OR REPLACE FUNCTION upsell_order_set_status(p_order_id text, p_status text, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_o     upsell_orders%ROWTYPE;
  v_role  text;
  v_note  text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_voided boolean := false;
BEGIN
  SELECT * INTO v_o FROM upsell_orders WHERE id = p_order_id FOR UPDATE;
  IF v_o.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  v_role := user_role_for(v_o.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF NOT (
       (v_o.status = 'requested' AND p_status IN ('confirmed', 'declined', 'cancelled'))
    OR (v_o.status = 'confirmed' AND p_status IN ('fulfilled', 'cancelled'))
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_transition', 'from', v_o.status, 'to', p_status);
  END IF;
  IF p_status = 'cancelled' AND v_o.payment_status IN ('paid', 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'paid_online_refund_required');
  END IF;

  IF p_status = 'confirmed' THEN
    PERFORM stay__upsell_confirm(v_o.id);
  ELSIF p_status = 'cancelled' AND v_o.folio_item_id IS NOT NULL THEN
    v_voided := stay__void_item(v_o.folio_item_id, 'Upsell cancelado');
    -- Pagamento de demonstração acompanha o estorno (pagamento real exige reembolso).
    IF v_o.payment_status = 'simulated' THEN
      PERFORM stay__void_item(fi.id, 'Upsell cancelado')
         FROM folio_items fi
        WHERE fi.folio_id = v_o.folio_id AND fi.kind = 'payment' AND NOT fi.voided
          AND fi.reference = coalesce(v_o.payment_id, 'sim-' || v_o.id);
    END IF;
  END IF;

  UPDATE upsell_orders
     SET status = p_status,
         staff_notes = coalesce(v_note, staff_notes),
         decided_at = CASE WHEN p_status IN ('confirmed', 'declined', 'cancelled') THEN now() ELSE decided_at END,
         decided_by = CASE WHEN p_status IN ('confirmed', 'declined', 'cancelled') THEN pms_current_profile_id() ELSE decided_by END,
         fulfilled_at = CASE WHEN p_status = 'fulfilled' THEN now() ELSE fulfilled_at END,
         updated_at = now()
   WHERE id = v_o.id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('upsell.status_changed', 'finance-intel', v_o.property_id, auth.uid()::text, v_role, 'upsell_order', v_o.id,
          jsonb_build_object('from', v_o.status, 'to', p_status, 'note', v_note, 'folio_voided', v_voided,
                             'reservation_id', v_o.reservation_id, 'total', v_o.total_amount));

  RETURN jsonb_build_object('ok', true, 'status', p_status, 'folio_voided', v_voided);
END;
$$;

-- Gera (ou reaproveita) o link do portal para uma reserva.
CREATE OR REPLACE FUNCTION stay_portal_link(p_reservation_id text, p_regenerate boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_res   reservations%ROWTYPE;
  v_role  text;
  v_guest hotel_guests%ROWTYPE;
  v_tok   stay_portal_tokens%ROWTYPE;
  v_hotel text;
  v_new   boolean := false;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF v_res.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  v_role := user_role_for(v_res.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_res.status IN ('cancelled', 'no_show') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_closed');
  END IF;

  IF coalesce(p_regenerate, false) THEN
    UPDATE stay_portal_tokens SET revoked_at = now()
     WHERE reservation_id = v_res.id AND revoked_at IS NULL;
  ELSE
    SELECT * INTO v_tok FROM stay_portal_tokens
     WHERE reservation_id = v_res.id AND revoked_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC LIMIT 1;
  END IF;

  IF v_tok.token IS NULL THEN
    INSERT INTO stay_portal_tokens (token, property_id, reservation_id, guest_id, expires_at, created_by)
    VALUES (stay__new_token(), v_res.property_id, v_res.id, v_res.primary_guest_id,
            GREATEST((v_res.check_out_date + 7)::timestamp AT TIME ZONE 'America/Sao_Paulo', now() + interval '7 days'),
            pms_current_profile_id())
    RETURNING * INTO v_tok;
    v_new := true;
  ELSIF v_tok.expires_at < (v_res.check_out_date + 7)::timestamp AT TIME ZONE 'America/Sao_Paulo' THEN
    -- Reserva estendida: acompanha a nova data de saída.
    UPDATE stay_portal_tokens SET expires_at = (v_res.check_out_date + 7)::timestamp AT TIME ZONE 'America/Sao_Paulo'
     WHERE token = v_tok.token RETURNING * INTO v_tok;
  END IF;

  SELECT * INTO v_guest FROM hotel_guests WHERE id = v_res.primary_guest_id;
  SELECT coalesce(nullif(h.trade_name, ''), p.name) INTO v_hotel
    FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = v_res.property_id;

  RETURN jsonb_build_object(
    'ok', true, 'token', v_tok.token, 'path', '/stay/' || v_tok.token, 'created', v_new,
    'expires_at', v_tok.expires_at, 'opened', v_tok.open_count > 0, 'open_count', v_tok.open_count,
    'sent_at', v_tok.sent_at, 'property_id', v_res.property_id, 'reservation_id', v_res.id,
    'confirmation_code', v_res.confirmation_code, 'phase', stay__phase(v_res.status),
    'check_in_date', v_res.check_in_date, 'check_out_date', v_res.check_out_date, 'hotel_name', v_hotel,
    'guest', jsonb_build_object('id', v_guest.id, 'name', v_guest.full_name,
                                'first_name', stay__first_name(v_guest.full_name),
                                'email', v_guest.email, 'phone', v_guest.phone)
  );
END;
$$;

CREATE OR REPLACE FUNCTION stay_portal_mark_sent(
  p_token text, p_channel text, p_simulated boolean DEFAULT false, p_message_id text DEFAULT NULL,
  p_log boolean DEFAULT false, p_recipient text DEFAULT NULL, p_subject text DEFAULT NULL, p_body text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok  stay_portal_tokens%ROWTYPE;
  v_role text;
  v_comm text;
  v_channel text := CASE WHEN p_channel IN ('whatsapp', 'email', 'sms', 'copy') THEN p_channel ELSE 'whatsapp' END;
BEGIN
  SELECT * INTO v_tok FROM stay_portal_tokens WHERE token = p_token;
  IF v_tok.token IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  v_role := user_role_for(v_tok.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  UPDATE stay_portal_tokens
     SET sent_at = now(), sent_via = v_channel, sent_count = sent_count + 1
   WHERE token = p_token;

  IF coalesce(p_log, false) AND v_channel <> 'copy' THEN
    v_comm := stay__new_id('rc-stay-');
    INSERT INTO reservation_communications (id, property_id, reservation_id, guest_id, kind, channel, recipient,
                                            subject, content, status, sent_at, provider, provider_id, metadata, created_by)
    VALUES (v_comm, v_tok.property_id, v_tok.reservation_id, v_tok.guest_id, 'manual', v_channel,
            coalesce(nullif(p_recipient, ''), '—'), p_subject,
            coalesce(nullif(p_body, ''), 'Link do portal do hóspede'),
            CASE WHEN coalesce(p_simulated, false) THEN 'queued' ELSE 'sent' END,
            now(), CASE WHEN coalesce(p_simulated, false) THEN 'demonstracao' ELSE 'mobius' END, p_message_id,
            jsonb_build_object('portal_link', true, 'simulated', coalesce(p_simulated, false)),
            pms_current_profile_id());
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('stay.portal_link_sent', 'platform', v_tok.property_id, auth.uid()::text, v_role, 'reservation',
          v_tok.reservation_id,
          jsonb_build_object('channel', v_channel, 'simulated', coalesce(p_simulated, false),
                             'message_id', p_message_id, 'communication_id', v_comm));

  RETURN jsonb_build_object('ok', true, 'communication_id', v_comm);
END;
$$;

-- Reservas ativas/chegando + estado do link (aba "Portal" do gerente).
CREATE OR REPLACE FUNCTION stay_portal_candidates(p_property_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.phase_order, x.check_in_date)
      FROM (
        SELECT r.id AS reservation_id, r.confirmation_code, r.status, stay__phase(r.status) AS phase,
               CASE WHEN r.status = 'checked_in' THEN 0 ELSE 1 END AS phase_order,
               r.check_in_date, r.check_out_date, r.nights,
               g.full_name AS guest_name, coalesce(g.email, '') <> '' AS has_email,
               coalesce(g.phone, '') <> '' AS has_phone,
               (SELECT rm.number FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                 WHERE ri.reservation_id = r.id ORDER BY ri.created_at LIMIT 1) AS room_number,
               t.token IS NOT NULL AS has_link, t.open_count, t.last_opened_at, t.sent_at, t.sent_via,
               (SELECT count(*) FROM upsell_orders o WHERE o.reservation_id = r.id AND o.status NOT IN ('declined', 'cancelled')) AS orders_count
          FROM reservations r
          LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
          LEFT JOIN LATERAL (
            SELECT * FROM stay_portal_tokens st
             WHERE st.reservation_id = r.id AND st.revoked_at IS NULL AND st.expires_at > now()
             ORDER BY st.created_at DESC LIMIT 1
          ) t ON true
         WHERE r.property_id = p_property_id
           AND r.status IN ('confirmed', 'tentative', 'checked_in')
           AND r.check_out_date >= stay__today()
           AND r.check_in_date <= stay__today() + 30
         ORDER BY phase_order, r.check_in_date
         LIMIT 80
      ) x
  ), '[]'::jsonb);
END;
$$;

-- Solicitações, check-outs e links recentes (aba "Portal").
CREATE OR REPLACE FUNCTION stay_portal_activity(p_property_id text, p_limit integer DEFAULT 40)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_lim integer := LEAST(GREATEST(coalesce(p_limit, 40), 1), 200);
BEGIN
  IF p_property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'requests', coalesce((
      SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC) FROM (
        SELECT q.id, q.reservation_id, q.category, q.item_code, q.label, q.note, q.preferred_time,
               q.created_at, stay__request_status(q) AS status, q.linked_entity_type, q.linked_entity_id,
               rm.number AS room_number, r.confirmation_code, g.full_name AS guest_name
          FROM stay_guest_requests q
          JOIN reservations r ON r.id = q.reservation_id
          LEFT JOIN rooms rm ON rm.id = q.room_id
          LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
         WHERE q.property_id = p_property_id
         ORDER BY q.created_at DESC LIMIT v_lim) x
    ), '[]'::jsonb),
    'checkouts', coalesce((
      SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.updated_at DESC) FROM (
        SELECT c.id, c.reservation_id, c.status, c.balance_at_start, c.amount_paid, c.payment_status,
               c.settle_at_desk, c.nps_score, c.rating_room, c.rating_staff, c.rating_cleanliness, c.feedback,
               c.requested_at, c.completed_at, c.updated_at, r.confirmation_code, r.check_out_date,
               r.status AS reservation_status, g.full_name AS guest_name,
               (SELECT rm.number FROM reservation_items ri JOIN rooms rm ON rm.id = ri.room_id
                 WHERE ri.reservation_id = r.id ORDER BY ri.created_at LIMIT 1) AS room_number
          FROM stay_checkouts c
          JOIN reservations r ON r.id = c.reservation_id
          LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
         WHERE c.property_id = p_property_id AND c.status IN ('completed', 'scheduled', 'requested', 'pending_payment')
         ORDER BY c.updated_at DESC LIMIT v_lim) x
    ), '[]'::jsonb)
  );
END;
$$;

-- Resumo do portal para o detalhe da reserva.
CREATE OR REPLACE FUNCTION stay_reservation_summary(p_reservation_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_res reservations%ROWTYPE;
  v_tok stay_portal_tokens%ROWTYPE;
  v_c   stay_checkouts%ROWTYPE;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF v_res.id IS NULL OR v_res.property_id NOT IN (SELECT property_id FROM user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_tok FROM stay_portal_tokens
   WHERE reservation_id = v_res.id AND revoked_at IS NULL AND expires_at > now()
   ORDER BY created_at DESC LIMIT 1;
  SELECT * INTO v_c FROM stay_checkouts WHERE reservation_id = v_res.id;
  RETURN jsonb_build_object(
    'reservation_id', v_res.id, 'phase', stay__phase(v_res.status),
    'link', CASE WHEN v_tok.token IS NULL THEN NULL ELSE jsonb_build_object(
      'path', '/stay/' || v_tok.token, 'expires_at', v_tok.expires_at, 'open_count', v_tok.open_count,
      'last_opened_at', v_tok.last_opened_at, 'sent_at', v_tok.sent_at, 'sent_via', v_tok.sent_via) END,
    'orders', upsell_list_orders(v_res.property_id, NULL, v_res.id, 50),
    'requests', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', q.id, 'category', q.category, 'label', q.label, 'note', q.note,
                                          'status', stay__request_status(q), 'created_at', q.created_at)
                       ORDER BY q.created_at DESC)
        FROM stay_guest_requests q WHERE q.reservation_id = v_res.id
    ), '[]'::jsonb),
    'checkout', CASE WHEN v_c.id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', v_c.status, 'nps_score', v_c.nps_score, 'feedback', v_c.feedback,
      'amount_paid', v_c.amount_paid, 'completed_at', v_c.completed_at, 'requested_at', v_c.requested_at) END
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 5. Privilégios de execução
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  f text;
BEGIN
  -- Helpers internos: ninguém além do dono (as RPCs SECURITY DEFINER) executa.
  FOREACH f IN ARRAY ARRAY[
    'stay__local_now()', 'stay__today()', 'stay__local_ts(date, time)', 'stay__new_token()', 'stay__new_id(text)',
    'stay__token_error(stay_portal_tokens)', 'stay__phase(text)', 'stay__first_name(text)',
    'stay__remaining_nights(text, date, date, integer)', 'stay__offer_multiplier(text, integer)',
    'stay__offer_block(upsell_offers, text, date, integer, text, integer)', 'stay__folio_kind(text)',
    'stay__pay_method(text, boolean)', 'stay__outlet_open(time, time)', 'stay__request_label(text, text)',
    'stay__request_status(stay_guest_requests)', 'stay__open_folio(text, boolean)',
    'stay__post_charge(text, text, text, numeric, numeric, jsonb)',
    'stay__post_payment(text, numeric, text, text, text, jsonb)', 'stay__void_item(text, text)',
    'stay__notify(text, text, text, text, text)', 'stay__upsell_side_effects(text)',
    'stay__upsell_confirm(text)', 'stay__settle_payment(text, text, text, text, boolean)',
    'stay__sync_payments(text)', 'stay__on_payment_status()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;

  -- Portal público: só o servidor (service role) com o token.
  FOREACH f IN ARRAY ARRAY[
    'stay_portal_get(text)', 'stay_request_create(text, text, text, text, text)',
    'stay_room_service_order(text, text, jsonb, text)',
    'stay_upsell_purchase(text, text, integer, timestamptz, text, boolean)',
    'stay_payment_attach(text, text, text, text, text, text, jsonb, text)',
    'stay_checkout_start(text)',
    'stay_checkout_complete(text, integer, integer, integer, integer, text, boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;

  -- Gerente / equipe (papel checado dentro de cada RPC).
  FOREACH f IN ARRAY ARRAY[
    'upsell_dashboard(text, integer)', 'upsell_list_orders(text, text, text, integer)',
    'upsell_offer_list(text)', 'upsell_offer_save(text, jsonb)', 'upsell_offer_set_active(text, boolean)',
    'upsell_order_set_status(text, text, text)', 'stay_portal_link(text, boolean)',
    'stay_portal_mark_sent(text, text, boolean, text, boolean, text, text, text)',
    'stay_portal_candidates(text)', 'stay_portal_activity(text, integer)', 'stay_reservation_summary(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. SEED — hc-demo-01 (datas relativas a CURRENT_DATE, idempotente)
-- ═══════════════════════════════════════════════════════════════════

-- Wi-fi e contato do hotel demo (só preenche o que estiver vazio).
UPDATE properties
   SET policies = coalesce(policies, '{}'::jsonb)
                  || CASE WHEN coalesce(policies ->> 'wifiName', '') = '' THEN
                       jsonb_build_object('wifiName', 'HotelBoutique-Hospedes', 'wifiPassword', 'jardins2026') ELSE '{}'::jsonb END
                  || CASE WHEN coalesce(policies ->> 'phone', '') = '' THEN
                       jsonb_build_object('phone', '+55 11 4000-1234') ELSE '{}'::jsonb END
                  || CASE WHEN coalesce(policies ->> 'address', '') = '' THEN
                       jsonb_build_object('address', 'Alameda Lorena, 1748 · Jardins · São Paulo, SP') ELSE '{}'::jsonb END
 WHERE id = 'hc-demo-01';

-- 8 ofertas
INSERT INTO upsell_offers (id, property_id, category, title, description, price, pricing_unit, display_window,
                           show_days_before, min_nights, max_quantity, max_per_stay, requires_approval,
                           eligible_room_type_ids, target_room_type_id, spa_treatment_id, icon, terms, metadata, sort_order)
VALUES
  ('ups-demo-early-checkin', 'hc-demo-01', 'early_checkin', 'Entrada antecipada às 10h',
   'Seu quarto pronto às 10h, sem esperar o horário padrão das 15h.',
   180.00, 'per_stay', 'pre_arrival', 7, 1, 1, 1, true, ARRAY[]::text[], NULL, NULL, 'Sunrise',
   'Sujeito à disponibilidade. Confirmamos até a véspera; sem cobrança se não houver quarto livre.',
   '{"from":"10:00"}', 10),
  ('ups-demo-late-checkout', 'hc-demo-01', 'late_checkout', 'Saída tardia até 16h',
   'Aproveite a manhã sem pressa e deixe o quarto às 16h.',
   220.00, 'per_stay', 'both', 7, 1, 1, 1, true, ARRAY[]::text[], NULL, NULL, 'Sunset',
   'Sujeito à disponibilidade. A confirmação chega por aqui e pelo WhatsApp.',
   '{"until":"16:00"}', 20),
  ('ups-demo-upgrade-suite', 'hc-demo-01', 'upgrade', 'Upgrade para a Suíte',
   'Sala de estar, banheira e vista para os Jardins. Valor por noite restante.',
   290.00, 'per_night', 'both', 5, 1, 1, 1, true, ARRAY['rt-std', 'rt-dlx']::text[],
   (SELECT id FROM room_types WHERE id = 'rt-ste'), NULL, 'Crown',
   'Sujeito à disponibilidade de suítes em todas as noites.', '{}', 30),
  ('ups-demo-breakfast-room', 'hc-demo-01', 'breakfast', 'Café da manhã servido no quarto',
   'Pães da casa, frutas da estação, ovos do jeito que preferir e café coado.',
   45.00, 'per_guest', 'both', 3, 1, 6, 4, false, ARRAY[]::text[], NULL, NULL, 'Coffee',
   'Servido entre 7h e 10h30. Informe o horário nas observações.', '{}', 40),
  ('ups-demo-transfer-gru', 'hc-demo-01', 'transfer', 'Transfer Mobius Drive · Aeroporto GRU',
   'Motorista executivo esperando no desembarque, água e wi-fi a bordo.',
   260.00, 'per_stay', 'both', 14, 1, 1, 2, false, ARRAY[]::text[], NULL, NULL, 'Car',
   'Informe o número do voo. Atraso de voo acompanhado sem custo.',
   '{"pickup":"Aeroporto Internacional de Guarulhos (GRU)","zone_id":"mob-zone-gru","vehicle_category":"executive"}', 50),
  ('ups-demo-spa-pedras', 'hc-demo-01', 'spa', 'Massagem com pedras quentes · 75 min',
   'Pedras vulcânicas aquecidas e óleos essenciais para soltar a musculatura.',
   380.00, 'per_stay', 'both', 3, 1, 2, 2, true, ARRAY[]::text[], NULL,
   (SELECT id FROM spa_treatments WHERE id = 'spa-trt-pedras'), 'Flower2',
   'Agendamento confirmado pelo spa conforme agenda das terapeutas.', '{}', 60),
  ('ups-demo-romance', 'hc-demo-01', 'extra', 'Chegada romântica',
   'Espumante Cave Geisse, pétalas sobre a cama e chocolates artesanais.',
   340.00, 'per_stay', 'pre_arrival', 14, 1, 1, 1, false, ARRAY[]::text[], NULL, NULL, 'Heart',
   'Montado antes da sua chegada. Pedidos até 24h antes do check-in.', '{}', 70),
  ('ups-demo-city-tour', 'hc-demo-01', 'experience', 'Paulista cultural · 4h com motorista',
   'MASP, Japan House e Instituto Moreira Salles com motorista bilíngue.',
   580.00, 'per_stay', 'both', 7, 2, 1, 1, true, ARRAY[]::text[], NULL, NULL, 'Map',
   'Saída às 9h ou 14h. Ingressos não inclusos.',
   '{"tour_package_id":"mob-tour-paulista-cult","duration_hours":"4","vehicle_category":"executive"}', 80)
ON CONFLICT (id) DO NOTHING;

-- Hóspedes, reservas, itens, folios, tokens, pedidos, solicitações e check-outs.
DO $$
DECLARE
  d       date := CURRENT_DATE;
  v_room1 text; v_type1 text;
  v_room4 text; v_type4 text;
  v_room3 text; v_type3 text;
  v_def_type text := coalesce((SELECT id FROM room_types WHERE property_id = 'hc-demo-01' ORDER BY display_order LIMIT 1), 'rt-dlx');
  v_dlx text := coalesce((SELECT id FROM room_types WHERE id = 'rt-dlx'), 'rt-dlx');
  v_std text := coalesce((SELECT id FROM room_types WHERE id = 'rt-std'), 'rt-std');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01') THEN
    RETURN;
  END IF;

  INSERT INTO hotel_guests (id, property_id, full_name, document_type, document_number, nationality, email, phone, city, state, created_at)
  VALUES
    ('hg-stay-01', 'hc-demo-01', 'Helena Duarte Prado', 'cpf', '31245678904', 'BR', 'helena.prado@gmail.com', '+5511987650101', 'Belo Horizonte', 'MG', now() - interval '40 days'),
    ('hg-stay-02', 'hc-demo-01', 'Marcelo Antunes Ribeiro', 'cpf', '42356789015', 'BR', 'marcelo.ribeiro@magazineluiza.com.br', '+5516976540202', 'Franca', 'SP', now() - interval '12 days'),
    ('hg-stay-03', 'hc-demo-01', 'Patrícia Nogueira Lima', 'cpf', '53467890126', 'BR', 'patricia.nlima@g.globo', '+5521965430303', 'Rio de Janeiro', 'RJ', now() - interval '30 days'),
    ('hg-stay-04', 'hc-demo-01', 'Rafael Cunha Bastos', 'cpf', '64578901237', 'BR', 'rafael.bastos@outlook.com', '+5531954320404', 'Nova Lima', 'MG', now() - interval '9 days'),
    ('hg-stay-05', 'hc-demo-01', 'Juliana Mendes Carvalho', 'cpf', '75689012348', 'BR', 'ju.mendes.carvalho@gmail.com', '+5541943210505', 'Curitiba', 'PR', now() - interval '6 days'),
    ('hg-stay-06', 'hc-demo-01', 'Carolina Faria Lopes', 'cpf', '86790123459', 'BR', 'carolina.lopes@itau-unibanco.com.br', '+5511932100606', 'São Paulo', 'SP', now() - interval '25 days')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO reservations (id, property_id, confirmation_code, channel, status, primary_guest_id,
                            check_in_date, check_out_date, nights, adults, children,
                            subtotal_amount, total_amount, payment_status, special_requests,
                            created_at, confirmed_at, checked_in_at, checked_out_at)
  VALUES
    ('stay-r-01', 'hc-demo-01', 'DOM-STY101', 'direct', 'checked_in', 'hg-stay-01', d - 2, d + 1, 3, 2, 0,
     1650, 1650, 'partial', 'Aniversário de 10 anos de casamento', now() - interval '20 days', now() - interval '20 days',
     stay__local_ts(d - 2, '15:20'), NULL),
    ('stay-r-02', 'hc-demo-01', 'DOM-STY102', 'direct', 'confirmed', 'hg-stay-02', d + 3, d + 6, 3, 1, 0,
     1650, 1650, 'unpaid', NULL, now() - interval '9 days', now() - interval '9 days', NULL, NULL),
    ('stay-r-03', 'hc-demo-01', 'DOM-STY103', 'booking_com', 'checked_out', 'hg-stay-03', d - 6, d - 3, 3, 2, 0,
     1050, 1050, 'paid', NULL, now() - interval '25 days', now() - interval '25 days',
     stay__local_ts(d - 6, '16:05'), stay__local_ts(d - 3, '10:12')),
    ('stay-r-04', 'hc-demo-01', 'DOM-STY104', 'direct', 'checked_in', 'hg-stay-04', d - 1, d + 3, 4, 2, 0,
     1400, 1400, 'partial', NULL, now() - interval '8 days', now() - interval '8 days',
     stay__local_ts(d - 1, '14:40'), NULL),
    ('stay-r-05', 'hc-demo-01', 'DOM-STY105', 'expedia', 'confirmed', 'hg-stay-05', d + 1, d + 3, 2, 2, 0,
     1100, 1100, 'paid', 'Portal: Berço no quarto — Bebê de 8 meses', now() - interval '6 days', now() - interval '6 days', NULL, NULL),
    ('stay-r-06', 'hc-demo-01', 'DOM-STY106', 'direct', 'checked_out', 'hg-stay-06', d - 8, d - 5, 3, 1, 0,
     1050, 1050, 'paid', NULL, now() - interval '22 days', now() - interval '22 days',
     stay__local_ts(d - 8, '18:30'), stay__local_ts(d - 5, '07:48'))
  ON CONFLICT (id) DO NOTHING;

  -- Quartos livres no período (evita o EXCLUDE de overbooking).
  SELECT r.id, r.room_type_id INTO v_room1, v_type1 FROM rooms r
   WHERE r.property_id = 'hc-demo-01' AND r.active
     AND NOT EXISTS (SELECT 1 FROM reservation_items ri
                      WHERE ri.room_id = r.id AND ri.status NOT IN ('cancelled', 'checked_out')
                        AND daterange(ri.check_in_date, ri.check_out_date, '[)') && daterange(d - 2, d + 1, '[)'))
   ORDER BY (r.room_type_id = 'rt-dlx') DESC, r.number LIMIT 1;
  SELECT r.id, r.room_type_id INTO v_room4, v_type4 FROM rooms r
   WHERE r.property_id = 'hc-demo-01' AND r.active AND r.id IS DISTINCT FROM v_room1
     AND NOT EXISTS (SELECT 1 FROM reservation_items ri
                      WHERE ri.room_id = r.id AND ri.status NOT IN ('cancelled', 'checked_out')
                        AND daterange(ri.check_in_date, ri.check_out_date, '[)') && daterange(d - 1, d + 3, '[)'))
   ORDER BY (r.room_type_id = 'rt-std') DESC, r.number LIMIT 1;
  SELECT r.id, r.room_type_id INTO v_room3, v_type3 FROM rooms r
   WHERE r.property_id = 'hc-demo-01' AND r.active ORDER BY (r.room_type_id = 'rt-std') DESC, r.number DESC LIMIT 1;

  INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                 check_in_date, check_out_date, nights, adults, children,
                                 rate_amount, total_amount, nightly_breakdown, status)
  VALUES
    ('stay-ri-01', 'stay-r-01', 'hc-demo-01', coalesce(v_type1, v_dlx, v_def_type), v_room1, NULL, d - 2, d + 1, 3, 2, 0, 1650, 1650,
     jsonb_build_array(jsonb_build_object('date', d - 2, 'price', 550, 'taxes', 0),
                       jsonb_build_object('date', d - 1, 'price', 550, 'taxes', 0),
                       jsonb_build_object('date', d, 'price', 550, 'taxes', 0)), 'in_house'),
    ('stay-ri-02', 'stay-r-02', 'hc-demo-01', v_dlx, NULL, NULL, d + 3, d + 6, 3, 1, 0, 1650, 1650, '[]', 'pending'),
    ('stay-ri-03', 'stay-r-03', 'hc-demo-01', coalesce(v_type3, v_std), v_room3, NULL, d - 6, d - 3, 3, 2, 0, 1050, 1050, '[]', 'checked_out'),
    ('stay-ri-04', 'stay-r-04', 'hc-demo-01', coalesce(v_type4, v_std, v_def_type), v_room4, NULL, d - 1, d + 3, 4, 2, 0, 1400, 1400,
     jsonb_build_array(jsonb_build_object('date', d - 1, 'price', 350, 'taxes', 0),
                       jsonb_build_object('date', d, 'price', 350, 'taxes', 0),
                       jsonb_build_object('date', d + 1, 'price', 350, 'taxes', 0),
                       jsonb_build_object('date', d + 2, 'price', 350, 'taxes', 0)), 'in_house'),
    ('stay-ri-05', 'stay-r-05', 'hc-demo-01', v_dlx, NULL, NULL, d + 1, d + 3, 2, 2, 0, 1100, 1100, '[]', 'pending'),
    ('stay-ri-06', 'stay-r-06', 'hc-demo-01', coalesce(v_type3, v_std), v_room3, NULL, d - 8, d - 5, 3, 1, 0, 1050, 1050, '[]', 'checked_out')
  ON CONFLICT DO NOTHING;

  UPDATE rooms SET status = 'occupied' WHERE id IN (v_room1, v_room4) AND status = 'available';

  INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary, actual_check_in_at, actual_check_out_at)
  VALUES
    ('stay-gs-01', 'hg-stay-01', 'stay-ri-01', 'hc-demo-01', true, stay__local_ts(d - 2, '15:20'), NULL),
    ('stay-gs-03', 'hg-stay-03', 'stay-ri-03', 'hc-demo-01', true, stay__local_ts(d - 6, '16:05'), stay__local_ts(d - 3, '10:12')),
    ('stay-gs-04', 'hg-stay-04', 'stay-ri-04', 'hc-demo-01', true, stay__local_ts(d - 1, '14:40'), NULL),
    ('stay-gs-06', 'hg-stay-06', 'stay-ri-06', 'hc-demo-01', true, stay__local_ts(d - 8, '18:30'), stay__local_ts(d - 5, '07:48'))
  ON CONFLICT DO NOTHING;

  -- Folios (totais coerentes com os lançamentos abaixo)
  INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id, status, currency,
                      total_charges, total_payments, balance, opened_at, closed_at, settled_at)
  VALUES
    ('stay-fo-01', 'hc-demo-01', 'stay-r-01', 'stay-ri-01', 'hg-stay-01', 'open', 'BRL', 1968, 825, 1143, now() - interval '20 days', NULL, NULL),
    ('stay-fo-02', 'hc-demo-01', 'stay-r-02', 'stay-ri-02', 'hg-stay-02', 'open', 'BRL', 260, 260, 0, now() - interval '9 days', NULL, NULL),
    ('stay-fo-03', 'hc-demo-01', 'stay-r-03', 'stay-ri-03', 'hg-stay-03', 'settled', 'BRL', 1270, 1270, 0, now() - interval '25 days', stay__local_ts(d - 3, '10:12'), stay__local_ts(d - 3, '10:12')),
    ('stay-fo-04', 'hc-demo-01', 'stay-r-04', 'stay-ri-04', 'hg-stay-04', 'open', 'BRL', 1436, 700, 736, now() - interval '8 days', NULL, NULL),
    ('stay-fo-05', 'hc-demo-01', 'stay-r-05', 'stay-ri-05', 'hg-stay-05', 'open', 'BRL', 0, 0, 0, now() - interval '6 days', NULL, NULL),
    ('stay-fo-06', 'hc-demo-01', 'stay-r-06', 'stay-ri-06', 'hg-stay-06', 'settled', 'BRL', 1050, 1050, 0, now() - interval '22 days', stay__local_ts(d - 5, '07:48'), stay__local_ts(d - 5, '07:48'))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount,
                           tax_amount, payment_method, reference, fiscal_status, metadata)
  VALUES
    -- Helena (stay-r-01): 3 diárias + jantar + minibar + café no quarto (upsell) − sinal Pix
    ('stay-fi-01-n1', 'stay-fo-01', 'hc-demo-01', 'room', stay__local_ts(d - 2, '15:20'), 'Diária 1/3', 1, 550, 550, 0, NULL, NULL, 'not_applicable', '{"nightIndex":1}'),
    ('stay-fi-01-n2', 'stay-fo-01', 'hc-demo-01', 'room', stay__local_ts(d - 2, '15:20'), 'Diária 2/3', 1, 550, 550, 0, NULL, NULL, 'not_applicable', '{"nightIndex":2}'),
    ('stay-fi-01-n3', 'stay-fo-01', 'hc-demo-01', 'room', stay__local_ts(d - 2, '15:20'), 'Diária 3/3', 1, 550, 550, 0, NULL, NULL, 'not_applicable', '{"nightIndex":3}'),
    ('stay-fi-01-fb', 'stay-fo-01', 'hc-demo-01', 'food_beverage', stay__local_ts(d - 2, '21:10'), 'F&B · Lume · Jantar a dois', 1, 186, 186, 0, NULL, NULL, 'not_applicable', '{}'),
    ('stay-fi-01-mb', 'stay-fo-01', 'hc-demo-01', 'minibar', stay__local_ts(d - 1, '23:40'), 'Minibar · água com gás e castanhas', 1, 42, 42, 0, NULL, NULL, 'not_applicable', '{}'),
    ('stay-fi-01-ups', 'stay-fo-01', 'hc-demo-01', 'food_beverage', stay__local_ts(d - 1, '08:05'), 'Upsell · Café da manhã servido no quarto · 2x', 2, 45, 90, 0, NULL, NULL, 'not_applicable', '{"source":"upsell","upsell_order_id":"ups-ord-demo-01","offer_id":"ups-demo-breakfast-room"}'),
    ('stay-fi-01-pay', 'stay-fo-01', 'hc-demo-01', 'payment', now() - interval '20 days', 'Sinal 50% · Pix', 1, -825, -825, 0, 'pix', NULL, 'not_applicable', '{}'),
    -- Marcelo (stay-r-02, pré-chegada): transfer pago online (demonstração)
    ('stay-fi-02-ups', 'stay-fo-02', 'hc-demo-01', 'service', now() - interval '2 days', 'Upsell · Transfer Mobius Drive · Aeroporto GRU', 1, 260, 260, 0, NULL, NULL, 'not_applicable', '{"source":"upsell","upsell_order_id":"ups-ord-demo-03","offer_id":"ups-demo-transfer-gru"}'),
    ('stay-fi-02-pay', 'stay-fo-02', 'hc-demo-01', 'payment', now() - interval '2 days', 'Pagamento online · Transfer Mobius Drive · Aeroporto GRU · demonstração', 1, -260, -260, 0, 'other', 'sim-ups-ord-demo-03', 'not_applicable', '{"source":"guest_portal","ref_type":"upsell","simulated":true}'),
    -- Patrícia (stay-r-03, saiu): diárias + late check-out − pagamento no check-out expresso
    ('stay-fi-03-n1', 'stay-fo-03', 'hc-demo-01', 'room', stay__local_ts(d - 6, '16:05'), 'Diária 1/3', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":1}'),
    ('stay-fi-03-n2', 'stay-fo-03', 'hc-demo-01', 'room', stay__local_ts(d - 6, '16:05'), 'Diária 2/3', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":2}'),
    ('stay-fi-03-n3', 'stay-fo-03', 'hc-demo-01', 'room', stay__local_ts(d - 6, '16:05'), 'Diária 3/3', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":3}'),
    ('stay-fi-03-ups', 'stay-fo-03', 'hc-demo-01', 'extra', stay__local_ts(d - 4, '19:30'), 'Upsell · Saída tardia até 16h', 1, 220, 220, 0, NULL, NULL, 'not_applicable', '{"source":"upsell","upsell_order_id":"ups-ord-demo-05","offer_id":"ups-demo-late-checkout"}'),
    ('stay-fi-03-pay', 'stay-fo-03', 'hc-demo-01', 'payment', stay__local_ts(d - 3, '10:10'), 'Pagamento check-out expresso · cartão', 1, -1270, -1270, 0, 'card_credit', 'pay_demo_stay_r03', 'not_applicable', '{"source":"guest_portal","ref_type":"checkout"}'),
    -- Rafael (stay-r-04): 4 diárias + minibar − sinal
    ('stay-fi-04-n1', 'stay-fo-04', 'hc-demo-01', 'room', stay__local_ts(d - 1, '14:40'), 'Diária 1/4', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":1}'),
    ('stay-fi-04-n2', 'stay-fo-04', 'hc-demo-01', 'room', stay__local_ts(d - 1, '14:40'), 'Diária 2/4', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":2}'),
    ('stay-fi-04-n3', 'stay-fo-04', 'hc-demo-01', 'room', stay__local_ts(d - 1, '14:40'), 'Diária 3/4', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":3}'),
    ('stay-fi-04-n4', 'stay-fo-04', 'hc-demo-01', 'room', stay__local_ts(d - 1, '14:40'), 'Diária 4/4', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":4}'),
    ('stay-fi-04-mb', 'stay-fo-04', 'hc-demo-01', 'minibar', stay__local_ts(d, '00:30'), 'Minibar · cerveja artesanal Baden Baden', 1, 36, 36, 0, NULL, NULL, 'not_applicable', '{}'),
    ('stay-fi-04-pay', 'stay-fo-04', 'hc-demo-01', 'payment', now() - interval '8 days', 'Sinal 50% · cartão Visa final 7731', 1, -700, -700, 0, 'card_credit', NULL, 'not_applicable', '{}'),
    -- Carolina (stay-r-06, saiu)
    ('stay-fi-06-n1', 'stay-fo-06', 'hc-demo-01', 'room', stay__local_ts(d - 8, '18:30'), 'Diária 1/3', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":1}'),
    ('stay-fi-06-n2', 'stay-fo-06', 'hc-demo-01', 'room', stay__local_ts(d - 8, '18:30'), 'Diária 2/3', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":2}'),
    ('stay-fi-06-n3', 'stay-fo-06', 'hc-demo-01', 'room', stay__local_ts(d - 8, '18:30'), 'Diária 3/3', 1, 350, 350, 0, NULL, NULL, 'not_applicable', '{"nightIndex":3}'),
    ('stay-fi-06-pay', 'stay-fo-06', 'hc-demo-01', 'payment', stay__local_ts(d - 5, '07:45'), 'Pagamento check-out expresso · Pix', 1, -1050, -1050, 0, 'pix', 'pay_demo_stay_r06', 'not_applicable', '{"source":"guest_portal","ref_type":"checkout"}')
  ON CONFLICT (id) DO NOTHING;

  -- Links do portal (tokens aleatórios; o gerente copia em /manager/upsell → Portal)
  INSERT INTO stay_portal_tokens (token, property_id, reservation_id, guest_id, expires_at, first_opened_at,
                                  last_opened_at, open_count, sent_at, sent_via, sent_count, created_at)
  SELECT stay__new_token(), 'hc-demo-01', v.res, v.guest,
         (v.co + 7)::timestamp AT TIME ZONE 'America/Sao_Paulo',
         CASE WHEN v.opens > 0 THEN now() - v.sent_ago + interval '20 minutes' END,
         CASE WHEN v.opens > 0 THEN now() - v.last_ago END,
         v.opens, now() - v.sent_ago, v.via, 1, now() - v.sent_ago - interval '2 minutes'
    FROM (VALUES
      ('stay-r-01', 'hg-stay-01', d + 1, 6, interval '3 days', interval '3 hours', 'whatsapp'),
      ('stay-r-02', 'hg-stay-02', d + 6, 2, interval '4 days', interval '2 days', 'email'),
      ('stay-r-03', 'hg-stay-03', d - 3, 4, interval '8 days', interval '3 days', 'whatsapp'),
      ('stay-r-04', 'hg-stay-04', d + 3, 3, interval '1 day', interval '40 minutes', 'whatsapp'),
      ('stay-r-05', 'hg-stay-05', d + 3, 2, interval '5 days', interval '1 day', 'email'),
      ('stay-r-06', 'hg-stay-06', d - 5, 2, interval '10 days', interval '5 days', 'whatsapp')
    ) AS v(res, guest, co, opens, sent_ago, last_ago, via)
   WHERE EXISTS (SELECT 1 FROM reservations WHERE id = v.res)
     AND NOT EXISTS (SELECT 1 FROM stay_portal_tokens t WHERE t.reservation_id = v.res);

  -- Transfer do Marcelo no Mobius Drive
  INSERT INTO mob_ride_requests (id, operator_id, reservation_id, guest_name, guest_phone, guest_email, kind,
                                 pickup_address, pickup_zone_id, dropoff_address, scheduled_at, vehicle_category,
                                 pax, special_requests, estimated_price, status, created_at)
  VALUES ('mob-req-stay-demo-01', 'hc-demo-01', 'stay-r-02', 'Marcelo Antunes Ribeiro', '+5516976540202',
          'marcelo.ribeiro@magazineluiza.com.br', 'transfer', 'Aeroporto Internacional de Guarulhos (GRU) · Terminal 3',
          (SELECT id FROM mob_zones WHERE id = 'mob-zone-gru'), 'Alameda Lorena, 1748 · Jardins · São Paulo, SP',
          stay__local_ts(d + 3, '13:30'), 'executive', 1,
          'Upsell portal do hóspede · Voo LA3054 chega 12h45 em GRU T3', 260, 'pending', now() - interval '2 days')
  ON CONFLICT (id) DO NOTHING;

  -- 6 pedidos de upsell
  INSERT INTO upsell_orders (id, property_id, offer_id, reservation_id, guest_id, category, title, quantity, nights,
                             unit_price, total_amount, status, stay_phase, source, payment_mode, payment_status,
                             payment_id, folio_id, folio_item_id, linked_entity_type, linked_entity_id,
                             requested_for, guest_notes, staff_notes, decided_at, fulfilled_at, created_at, updated_at)
  VALUES
    ('ups-ord-demo-01', 'hc-demo-01', 'ups-demo-breakfast-room', 'stay-r-01', 'hg-stay-01', 'breakfast',
     'Café da manhã servido no quarto', 2, 1, 45, 90, 'fulfilled', 'in_stay', 'portal', 'room_charge', 'unpaid',
     NULL, 'stay-fo-01', 'stay-fi-01-ups', NULL, NULL, stay__local_ts(d - 1, '08:00'),
     'Às 8h, por favor. Um dos cafés sem lactose.', NULL, NULL, now() - interval '30 hours', now() - interval '40 hours', now() - interval '30 hours'),
    ('ups-ord-demo-02', 'hc-demo-01', 'ups-demo-late-checkout', 'stay-r-01', 'hg-stay-01', 'late_checkout',
     'Saída tardia até 16h', 1, 1, 220, 220, 'requested', 'in_stay', 'portal', 'room_charge', 'unpaid',
     NULL, NULL, NULL, NULL, NULL, stay__local_ts(d + 1, '16:00'),
     'Nosso voo é às 20h. Gostaríamos de ficar até as 16h.', NULL, NULL, NULL, now() - interval '3 hours', now() - interval '3 hours'),
    ('ups-ord-demo-03', 'hc-demo-01', 'ups-demo-transfer-gru', 'stay-r-02', 'hg-stay-02', 'transfer',
     'Transfer Mobius Drive · Aeroporto GRU', 1, 1, 260, 260, 'confirmed', 'pre_arrival', 'portal', 'online', 'simulated',
     NULL, 'stay-fo-02', 'stay-fi-02-ups', 'mob_ride_request', 'mob-req-stay-demo-01',
     stay__local_ts(d + 3, '13:30'),
     'Voo LA3054 chega 12h45 em GRU T3.', NULL, now() - interval '2 days', NULL, now() - interval '2 days', now() - interval '2 days'),
    ('ups-ord-demo-04', 'hc-demo-01', 'ups-demo-upgrade-suite', 'stay-r-05', 'hg-stay-05', 'upgrade',
     'Upgrade para a Suíte', 1, 2, 290, 580, 'declined', 'pre_arrival', 'portal', 'room_charge', 'unpaid',
     NULL, NULL, NULL, NULL, NULL, NULL, 'Viagem de aniversário.',
     'Suítes ocupadas nas duas noites. Oferecemos o upgrade na próxima estadia.',
     now() - interval '20 hours', NULL, now() - interval '26 hours', now() - interval '20 hours'),
    ('ups-ord-demo-05', 'hc-demo-01', 'ups-demo-late-checkout', 'stay-r-03', 'hg-stay-03', 'late_checkout',
     'Saída tardia até 16h', 1, 1, 220, 220, 'fulfilled', 'in_stay', 'portal', 'room_charge', 'unpaid',
     NULL, 'stay-fo-03', 'stay-fi-03-ups', NULL, NULL, stay__local_ts(d - 3, '16:00'),
     NULL, 'Liberado pela governança.', now() - interval '4 days', stay__local_ts(d - 3, '16:00'), now() - interval '4 days', now() - interval '3 days'),
    ('ups-ord-demo-06', 'hc-demo-01', 'ups-demo-spa-pedras', 'stay-r-04', 'hg-stay-04', 'spa',
     'Massagem com pedras quentes · 75 min', 1, 1, 380, 380, 'requested', 'in_stay', 'portal', 'room_charge', 'unpaid',
     NULL, NULL, NULL, NULL, NULL, stay__local_ts(d + 1, '17:00'),
     'Preferência por terapeuta mulher.', NULL, NULL, NULL, now() - interval '40 minutes', now() - interval '40 minutes')
  ON CONFLICT (id) DO NOTHING;

  -- Solicitações pelo portal (+ tarefas/chamados vinculados quando há quarto)
  IF v_room1 IS NOT NULL THEN
    INSERT INTO housekeeping_tasks (id, property_id, room_id, kind, status, priority, scheduled_for, estimated_minutes,
                                    notes, metadata, created_at, completed_at)
    VALUES ('hkt-stay-demo-01', 'hc-demo-01', v_room1, 'stayover', 'done', 'high', d - 1, 10,
            'Portal do hóspede · Toalhas extras · 2 toalhas de banho',
            '{"source":"guest_portal","request_id":"sgr-demo-01","item_code":"towels"}', now() - interval '20 hours', now() - interval '19 hours')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO maintenance_tickets (id, property_id, title, description, area, priority, status, reported_by, reported_by_name, created_at)
    VALUES ('mt-stay-demo-01', 'hc-demo-01', 'Quarto ' || (SELECT number FROM rooms WHERE id = v_room1) || ' · Ar-condicionado',
            'Portal do hóspede · Fazendo barulho durante a noite', 'Quarto ' || (SELECT number FROM rooms WHERE id = v_room1),
            'high', 'in_progress', 'guest_portal', 'Helena Duarte Prado', now() - interval '5 hours')
    ON CONFLICT (id) DO NOTHING;
  END IF;
  IF v_room4 IS NOT NULL THEN
    INSERT INTO housekeeping_tasks (id, property_id, room_id, kind, status, priority, scheduled_for, estimated_minutes,
                                    notes, metadata, created_at)
    VALUES
      ('hkt-stay-demo-02', 'hc-demo-01', v_room4, 'stayover', 'pending', 'high', d, 10,
       'Portal do hóspede · Travesseiro extra · De pena, se tiver',
       '{"source":"guest_portal","request_id":"sgr-demo-03","item_code":"pillow"}', now() - interval '25 minutes'),
      ('hkt-stay-demo-03', 'hc-demo-01', v_room4, 'turn_down', 'pending', 'normal', d, 15,
       'Portal do hóspede · Arrumação noturna · Preferência: 20:00',
       '{"source":"guest_portal","request_id":"sgr-demo-04","item_code":"turn_down"}', now() - interval '2 hours')
    ON CONFLICT (id) DO NOTHING;
  END IF;

  INSERT INTO stay_guest_requests (id, property_id, reservation_id, room_id, category, item_code, label, note,
                                   preferred_time, status, linked_entity_type, linked_entity_id, created_at, updated_at)
  VALUES
    ('sgr-demo-01', 'hc-demo-01', 'stay-r-01', v_room1, 'housekeeping', 'towels', 'Toalhas extras', '2 toalhas de banho',
     NULL, 'done', CASE WHEN v_room1 IS NOT NULL THEN 'housekeeping_task' END, CASE WHEN v_room1 IS NOT NULL THEN 'hkt-stay-demo-01' END,
     now() - interval '20 hours', now() - interval '19 hours'),
    ('sgr-demo-02', 'hc-demo-01', 'stay-r-01', v_room1, 'maintenance', 'ac', 'Ar-condicionado', 'Fazendo barulho durante a noite',
     NULL, 'in_progress', CASE WHEN v_room1 IS NOT NULL THEN 'maintenance_ticket' END, CASE WHEN v_room1 IS NOT NULL THEN 'mt-stay-demo-01' END,
     now() - interval '5 hours', now() - interval '4 hours'),
    ('sgr-demo-03', 'hc-demo-01', 'stay-r-04', v_room4, 'amenity', 'pillow', 'Travesseiro extra', 'De pena, se tiver',
     NULL, 'open', CASE WHEN v_room4 IS NOT NULL THEN 'housekeeping_task' END, CASE WHEN v_room4 IS NOT NULL THEN 'hkt-stay-demo-02' END,
     now() - interval '25 minutes', now() - interval '25 minutes'),
    ('sgr-demo-04', 'hc-demo-01', 'stay-r-04', v_room4, 'housekeeping', 'turn_down', 'Arrumação noturna', NULL,
     '20:00', 'open', CASE WHEN v_room4 IS NOT NULL THEN 'housekeeping_task' END, CASE WHEN v_room4 IS NOT NULL THEN 'hkt-stay-demo-03' END,
     now() - interval '2 hours', now() - interval '2 hours'),
    ('sgr-demo-05', 'hc-demo-01', 'stay-r-05', NULL, 'amenity', 'crib', 'Berço no quarto', 'Bebê de 8 meses',
     NULL, 'open', NULL, NULL, now() - interval '1 day', now() - interval '1 day')
  ON CONFLICT (id) DO NOTHING;

  -- Check-outs expressos + NPS (pesquisa pós-estadia)
  INSERT INTO reservation_post_stay_surveys (id, reservation_id, property_id, guest_id, token, nps_score, feedback,
                                             rating_room, rating_staff, rating_cleanliness, responded_at, expires_at, status)
  VALUES
    ('pss_stay_demo_03', 'stay-r-03', 'hc-demo-01', 'hg-stay-03', 'pss_tok_stay_demo_03_' || substr(md5(random()::text), 1, 12),
     10, 'Check-out em dois minutos pelo celular. A saída tardia salvou o dia.', 5, 5, 5,
     stay__local_ts(d - 3, '10:12'), (d - 3) + interval '30 days', 'responded'),
    ('pss_stay_demo_06', 'stay-r-06', 'hc-demo-01', 'hg-stay-06', 'pss_tok_stay_demo_06_' || substr(md5(random()::text), 1, 12),
     9, 'Paguei o Pix pelo portal e deixei a chave. Prático para quem sai cedo.', 4, 5, 5,
     stay__local_ts(d - 5, '07:48'), (d - 5) + interval '30 days', 'responded')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO stay_checkouts (id, property_id, reservation_id, folio_id, status, balance_at_start, amount_paid,
                              payment_id, payment_status, settle_at_desk, nps_score, rating_room, rating_staff,
                              rating_cleanliness, feedback, survey_id, requested_at, completed_at, completed_via,
                              created_at, updated_at)
  VALUES
    ('sco-demo-03', 'hc-demo-01', 'stay-r-03', 'stay-fo-03', 'completed', 1270, 1270, NULL, 'paid', false, 10, 5, 5, 5,
     'Check-out em dois minutos pelo celular. A saída tardia salvou o dia.', 'pss_stay_demo_03',
     stay__local_ts(d - 3, '10:12'), stay__local_ts(d - 3, '10:12'), 'portal', stay__local_ts(d - 3, '10:08'), stay__local_ts(d - 3, '10:12')),
    ('sco-demo-06', 'hc-demo-01', 'stay-r-06', 'stay-fo-06', 'completed', 1050, 1050, NULL, 'paid', false, 9, 4, 5, 5,
     'Paguei o Pix pelo portal e deixei a chave. Prático para quem sai cedo.', 'pss_stay_demo_06',
     stay__local_ts(d - 5, '07:48'), stay__local_ts(d - 5, '07:48'), 'portal', stay__local_ts(d - 5, '07:40'), stay__local_ts(d - 5, '07:48'))
  ON CONFLICT DO NOTHING;
END
$$;

COMMIT;
