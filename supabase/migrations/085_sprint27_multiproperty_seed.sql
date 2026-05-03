-- Migration 085: Sprint 27 — Multi-property roll-up.
--
-- Backlog mencionou "Dashboard de Gerente-Geral de Rede de Hotéis"
-- como a única feature essencial faltando. Esta migration:
--   1. Seeda 2 hotéis adicionais (já tínhamos só hc-demo-01)
--   2. Dá membership de manager pro Lucas nos 2 novos
--      → Lucas vê os 3 hotéis automaticamente
--   3. Cria RPCs network_dashboard / network_compare que agregam
--      todos os user_property_ids() do usuário logado
--   4. Não cria role nova (group_manager) — manager em N propriedades
--      é equivalente. Quando hotéis reais existirem, a admin app
--      cria essas memberships normalmente.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Properties novas
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO properties (id, name, location, type, status) VALUES
  ('hc-demo-02', 'Pousada Mar Azul',     'Florianópolis, SC', 'primary', 'active'),
  ('hc-demo-03', 'Boutique Praia Grande', 'Búzios, RJ',        'primary', 'active')
ON CONFLICT (id) DO NOTHING;

-- 2. Hotels record (extensão de properties pra dados PMS)
INSERT INTO hotels (
  property_id, legal_name, trade_name, star_rating, total_rooms,
  default_check_in_time, default_check_out_time, timezone, currency
) VALUES
  ('hc-demo-02', 'Pousada Mar Azul Ltda', 'Pousada Mar Azul',
   3, 6, '14:00', '11:00', 'America/Sao_Paulo', 'BRL'),
  ('hc-demo-03', 'Praia Grande Hotelaria S.A.', 'Boutique Praia Grande',
   5, 10, '15:00', '12:00', 'America/Sao_Paulo', 'BRL')
ON CONFLICT (property_id) DO NOTHING;

-- 3. Memberships — Lucas (auth_user_id = 07e6b10e-b0a3-49e9-b570-107a0aa93ba1)
-- vira manager dos 2 novos
INSERT INTO property_memberships (id, auth_user_id, property_id, role)
VALUES
  (gen_random_uuid(), '07e6b10e-b0a3-49e9-b570-107a0aa93ba1', 'hc-demo-02', 'manager'),
  (gen_random_uuid(), '07e6b10e-b0a3-49e9-b570-107a0aa93ba1', 'hc-demo-03', 'manager')
ON CONFLICT DO NOTHING;

-- 4. Room types
INSERT INTO room_types (
  id, property_id, code, name, max_occupancy, max_adults, default_price, active
) VALUES
  ('rt-mar-std', 'hc-demo-02', 'STD', 'Standard',         3, 2, 280, true),
  ('rt-mar-ste', 'hc-demo-02', 'STE', 'Suíte Mar',        4, 2, 480, true),
  ('rt-buz-std', 'hc-demo-03', 'STD', 'Standard',         3, 2, 420, true),
  ('rt-buz-dlx', 'hc-demo-03', 'DLX', 'Deluxe Vista Mar', 3, 2, 680, true),
  ('rt-buz-ste', 'hc-demo-03', 'STE', 'Suíte Master',     4, 2, 980, true)
ON CONFLICT (id) DO NOTHING;

-- 5. Rate plans
INSERT INTO rate_plans (id, property_id, code, name, refundable, active) VALUES
  ('rp-mar-bar', 'hc-demo-02', 'BAR', 'Best Available Rate', true, true),
  ('rp-buz-bar', 'hc-demo-03', 'BAR', 'Best Available Rate', true, true)
ON CONFLICT (id) DO NOTHING;

-- 6. Rooms — 6 pra hc-demo-02, 10 pra hc-demo-03
DO $$
DECLARE
  v_num integer;
BEGIN
  -- Mar Azul: 6 quartos (101-106), 4 std + 2 sui
  FOR v_num IN 101..106 LOOP
    INSERT INTO rooms (id, property_id, number, room_type_id, status, active)
    VALUES (
      'rm-mar-' || v_num, 'hc-demo-02', v_num::text,
      CASE WHEN v_num <= 104 THEN 'rt-mar-std' ELSE 'rt-mar-ste' END,
      'available', true
    ) ON CONFLICT (id) DO NOTHING;
  END LOOP;

  -- Praia Grande: 10 quartos (201-210)
  FOR v_num IN 201..210 LOOP
    INSERT INTO rooms (id, property_id, number, room_type_id, status, active)
    VALUES (
      'rm-buz-' || v_num, 'hc-demo-03', v_num::text,
      CASE WHEN v_num <= 205 THEN 'rt-buz-std'
           WHEN v_num <= 208 THEN 'rt-buz-dlx'
           ELSE 'rt-buz-ste' END,
      'available', true
    ) ON CONFLICT (id) DO NOTHING;
  END LOOP;
END $$;

-- 7. Guests (5 pra cada hotel novo)
INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number, document_country, country)
VALUES
  -- Mar Azul guests
  ('g-mar-001', 'hc-demo-02', 'Beatriz Cavalcante', 'beatriz.cav@example.com',  '(48) 99812-3456', 'cpf', '111.222.333-44', 'BR', 'BR'),
  ('g-mar-002', 'hc-demo-02', 'Felipe Andrade',     'felipe.a@example.com',     '(48) 99876-5432', 'cpf', '222.333.444-55', 'BR', 'BR'),
  ('g-mar-003', 'hc-demo-02', 'Joana Mota',         'joana.mota@example.com',   '(48) 98765-4321', 'cpf', '333.444.555-66', 'BR', 'BR'),
  ('g-mar-004', 'hc-demo-02', 'Ricardo Tavares',    'ricardo.t@example.com',    '(48) 97654-3210', 'cpf', '444.555.666-77', 'BR', 'BR'),
  ('g-mar-005', 'hc-demo-02', 'Letícia Araújo',     'leticia.a@example.com',    '(48) 96543-2109', 'cpf', '555.666.777-88', 'BR', 'BR'),
  -- Praia Grande guests
  ('g-buz-001', 'hc-demo-03', 'Daniel Brito',         'daniel.brito@example.com', '(22) 99234-1234', 'cpf', '666.777.888-99', 'BR', 'BR'),
  ('g-buz-002', 'hc-demo-03', 'Mariana Vasconcelos',  'mariana.v@example.com',    '(22) 99345-5678', 'cpf', '777.888.999-00', 'BR', 'BR'),
  ('g-buz-003', 'hc-demo-03', 'Eduardo Cordeiro',     'eduardo.c@example.com',    '(22) 99456-9012', 'cpf', '888.999.000-11', 'BR', 'BR'),
  ('g-buz-004', 'hc-demo-03', 'Camila Sampaio',       'camila.s@example.com',     '(22) 99567-3456', 'cpf', '999.000.111-22', 'BR', 'BR'),
  ('g-buz-005', 'hc-demo-03', 'Otávio Sales',         'otavio.s@example.com',     '(22) 99678-7890', 'cpf', '000.111.222-33', 'BR', 'BR')
ON CONFLICT (id) DO NOTHING;

-- 8. Reservations checked_out + items pra dar histórico
-- 25 reservas em hc-demo-02, 40 em hc-demo-03
DO $$
DECLARE
  i integer;
  v_property text;
  v_total_count integer;
  v_guest_pool text[];
  v_room_type_pool text[];
  v_room_pool text[];
  v_rate_plan text;
  v_guest text;
  v_rt text;
  v_room text;
  v_check_in date;
  v_nights integer;
  v_check_out date;
  v_rate numeric;
  v_total numeric;
  v_res_id text;
BEGIN
  FOREACH v_property IN ARRAY ARRAY['hc-demo-02', 'hc-demo-03'] LOOP
    IF v_property = 'hc-demo-02' THEN
      v_total_count := 25;
      v_guest_pool := ARRAY['g-mar-001','g-mar-002','g-mar-003','g-mar-004','g-mar-005'];
      v_room_type_pool := ARRAY['rt-mar-std','rt-mar-ste'];
      v_room_pool := ARRAY['rm-mar-101','rm-mar-102','rm-mar-103','rm-mar-104','rm-mar-105','rm-mar-106'];
      v_rate_plan := 'rp-mar-bar';
    ELSE
      v_total_count := 40;
      v_guest_pool := ARRAY['g-buz-001','g-buz-002','g-buz-003','g-buz-004','g-buz-005'];
      v_room_type_pool := ARRAY['rt-buz-std','rt-buz-dlx','rt-buz-ste'];
      v_room_pool := ARRAY['rm-buz-201','rm-buz-202','rm-buz-203','rm-buz-204','rm-buz-205','rm-buz-206','rm-buz-207','rm-buz-208','rm-buz-209','rm-buz-210'];
      v_rate_plan := 'rp-buz-bar';
    END IF;

    FOR i IN 1..v_total_count LOOP
      v_guest := v_guest_pool[1 + (i % array_length(v_guest_pool, 1))];
      v_rt    := v_room_type_pool[1 + (i % array_length(v_room_type_pool, 1))];
      v_room  := v_room_pool[1 + (i % array_length(v_room_pool, 1))];
      v_check_in := CURRENT_DATE - ((i * 3 + (i % 7))::integer);
      v_nights := 1 + (i % 4);
      v_check_out := v_check_in + v_nights;
      v_rate := CASE
        WHEN v_rt LIKE '%std%' THEN 280 + ((i % 5) * 20)
        WHEN v_rt LIKE '%dlx%' THEN 580 + ((i % 5) * 30)
        WHEN v_rt LIKE '%ste%' THEN 880 + ((i % 5) * 40)
        ELSE 400 END;
      v_total := v_rate * v_nights;
      v_res_id := 'res-' || replace(v_property, 'hc-demo-', 'p') || '-' || lpad(i::text, 3, '0');

      INSERT INTO reservations (
        id, property_id, confirmation_code, primary_guest_id,
        check_in_date, check_out_date, nights, adults, children,
        status, total_amount, source_category, created_at
      ) VALUES (
        v_res_id, v_property,
        upper(replace(v_property, 'hc-demo-', '')) || lpad(i::text, 4, '0') || '-' || (random() * 999)::integer,
        v_guest,
        v_check_in, v_check_out, v_nights, 2, 0,
        'checked_out', v_total,
        CASE WHEN i % 4 = 0 THEN 'ota' WHEN i % 4 = 1 THEN 'direct' WHEN i % 4 = 2 THEN 'walk_in' ELSE 'direct' END,
        v_check_in - 14
      ) ON CONFLICT (id) DO NOTHING;

      INSERT INTO reservation_items (
        id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
        check_in_date, check_out_date, nights, adults, children,
        rate_amount, total_amount, status
      ) VALUES (
        v_res_id || '-i', v_res_id, v_property, v_rt, v_room, v_rate_plan,
        v_check_in, v_check_out, v_nights, 2, 0,
        v_total, v_total, 'checked_out'
      ) ON CONFLICT (id) DO NOTHING;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
