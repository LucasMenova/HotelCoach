-- Migration 094: Sprint 34 — Möbius seed realista (5 motoristas, 7 veículos,
-- 6 zonas, 4 passeios signature, pricing config default).

BEGIN;

-- Pricing config — usa defaults (fee Mobius zerado, comissão 20%)
INSERT INTO mob_pricing_config (operator_id) VALUES ('hc-demo-01')
ON CONFLICT (operator_id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- Zonas — pra pricing fixo opcional
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO mob_zones (id, operator_id, name, kind, description, center_lat, center_lng, radius_km) VALUES
  ('mob-zone-gru', 'hc-demo-01', 'Aeroporto GRU', 'airport',
   'Aeroporto Internacional de Guarulhos', -23.4356, -46.4731, 3.0),
  ('mob-zone-cgh', 'hc-demo-01', 'Aeroporto Congonhas', 'airport',
   'Aeroporto de Congonhas — voos domésticos', -23.6262, -46.6557, 1.5),
  ('mob-zone-paulista', 'hc-demo-01', 'Avenida Paulista', 'district',
   'Centro financeiro · MASP, Trianon, Conjunto Nacional', -23.5613, -46.6566, 1.8),
  ('mob-zone-jardins', 'hc-demo-01', 'Jardins · Oscar Freire', 'district',
   'Distrito de luxo · Oscar Freire, Haddock Lobo, Alameda Lorena', -23.5634, -46.6708, 1.2),
  ('mob-zone-ibirapuera', 'hc-demo-01', 'Parque Ibirapuera', 'landmark',
   'Parque · MAM, Auditório, Pavilhão da Bienal', -23.5874, -46.6576, 1.0),
  ('mob-zone-vinicolas', 'hc-demo-01', 'Vale dos Vinhedos', 'landmark',
   'Bento Gonçalves · Garibaldi · região vinícola RS', -29.1761, -51.5238, 8.0)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- Motoristas (5: 3 aprovados, 1 reviewing, 1 pending)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO mob_drivers (
  id, operator_id, full_name, doc_cpf, cnh_number, cnh_category, cnh_expires,
  phone, email, bio, kyc_status, kyc_approved_at,
  status, rating, total_rides, commission_pct
) VALUES
  ('mob-drv-andre', 'hc-demo-01', 'André Bittencourt', '12345678901',
   '04123456789', 'D', CURRENT_DATE + interval '2 years',
   '+5511966661111', 'andre.b@drivers.com', 'Motorista parceiro · 8 anos · fala inglês fluente',
   'approved', now() - interval '60 days',
   'available', 4.92, 487, 18.00),
  ('mob-drv-lucas', 'hc-demo-01', 'Lucas Tavares', '23456789012',
   '04234567890', 'D', CURRENT_DATE + interval '3 years',
   '+5511955552222', 'lucas.t@drivers.com', 'Especialista em transfers aeroporto · pontualidade absoluta',
   'approved', now() - interval '45 days',
   'available', 4.87, 312, 20.00),
  ('mob-drv-marcio', 'hc-demo-01', 'Márcio Oliveira', '34567890123',
   '04345678901', 'B', CURRENT_DATE + interval '1 year',
   '+5511944443333', 'marcio.o@drivers.com', 'Roteiros turísticos · Ibirapuera, Paulista, Jardins',
   'approved', now() - interval '20 days',
   'busy', 4.95, 156, 22.00),
  ('mob-drv-fernando', 'hc-demo-01', 'Fernando Reis', '45678901234',
   '04456789012', 'D', CURRENT_DATE + interval '4 years',
   '+5511933334444', 'fernando.r@drivers.com', 'Recém-cadastrado · curso defensiva concluído',
   'reviewing', NULL,
   'offline', 5.00, 0, NULL),
  ('mob-drv-pedro', 'hc-demo-01', 'Pedro Henrique Silva', '56789012345',
   '04567890123', 'B', CURRENT_DATE + interval '2 years',
   '+5511922225555', 'pedro.s@drivers.com', 'Inscrição nova · aguardando antecedentes',
   'pending', NULL,
   'offline', 5.00, 0, NULL)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- Veículos (7: 1 do hotel + 6 dos motoristas)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO mob_vehicles (
  id, operator_id, plate, brand, model, year, color, category,
  capacity, driver_id, is_hotel_owned
) VALUES
  -- Mercedes da casa (frota hotel)
  ('mob-veh-mb-e300', 'hc-demo-01', 'BRA2E47', 'Mercedes-Benz', 'E300', 2024, 'Preto Obsidiana',
   'luxury', 4, NULL, true),
  -- André: BMW Executive
  ('mob-veh-bmw-530', 'hc-demo-01', 'EVL5K82', 'BMW', '530i M Sport', 2023, 'Cinza Mineral',
   'executive', 4, 'mob-drv-andre', false),
  -- Lucas: Volvo XC60
  ('mob-veh-volvo-xc60', 'hc-demo-01', 'AKB7R55', 'Volvo', 'XC60 Inscription', 2024, 'Branco Cristal',
   'suv', 4, 'mob-drv-lucas', false),
  -- Lucas tem 2º veículo: Mercedes Sprinter
  ('mob-veh-mb-sprinter', 'hc-demo-01', 'CRJ4M19', 'Mercedes-Benz', 'Sprinter Tourer', 2022, 'Branco',
   'van', 14, 'mob-drv-lucas', false),
  -- Márcio: Audi Q5
  ('mob-veh-audi-q5', 'hc-demo-01', 'GHX2T68', 'Audi', 'Q5 Sportback', 2023, 'Preto Mythos',
   'suv', 4, 'mob-drv-marcio', false),
  -- Fernando: Honda Civic
  ('mob-veh-civic', 'hc-demo-01', 'PSL9D41', 'Honda', 'Civic Touring', 2022, 'Prata Lunar',
   'standard', 4, 'mob-drv-fernando', false),
  -- Pedro: Toyota Corolla
  ('mob-veh-corolla', 'hc-demo-01', 'QFT3W76', 'Toyota', 'Corolla Altis Hybrid', 2023, 'Prata Celeste',
   'standard', 4, 'mob-drv-pedro', false)
ON CONFLICT (id) DO NOTHING;

-- Vincula veículo principal aos motoristas (deferred FK, OK)
UPDATE mob_drivers SET primary_vehicle_id = 'mob-veh-bmw-530'      WHERE id = 'mob-drv-andre';
UPDATE mob_drivers SET primary_vehicle_id = 'mob-veh-volvo-xc60'   WHERE id = 'mob-drv-lucas';
UPDATE mob_drivers SET primary_vehicle_id = 'mob-veh-audi-q5'      WHERE id = 'mob-drv-marcio';
UPDATE mob_drivers SET primary_vehicle_id = 'mob-veh-civic'        WHERE id = 'mob-drv-fernando';
UPDATE mob_drivers SET primary_vehicle_id = 'mob-veh-corolla'      WHERE id = 'mob-drv-pedro';

-- ═══════════════════════════════════════════════════════════════════
-- Passeios signature
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO mob_tour_packages (
  id, operator_id, name, description, duration_hours, price,
  required_category, max_pax, itinerary, highlights
) VALUES
  ('mob-tour-vinicolas', 'hc-demo-01',
   'Vale dos Vinhedos · Day tour completo',
   'Roteiro premium com 3 vinícolas selecionadas, almoço harmonizado em restaurante regional.',
   8.0, 1280.00, 'executive', 4,
   '[
     {"stop":"Saída do hotel","duration_min":0,"description":"Embarque com água e mimo de boas-vindas"},
     {"stop":"Vinícola Miolo","duration_min":90,"description":"Tour guiado + degustação de 5 rótulos"},
     {"stop":"Almoço Restaurante Valle Rustico","duration_min":120,"description":"Menu degustação harmonizado"},
     {"stop":"Vinícola Casa Valduga","duration_min":90,"description":"Espumante method champenoise"},
     {"stop":"Pousada Vale dos Vinhedos","duration_min":60,"description":"Sunset com queijos artesanais"},
     {"stop":"Retorno ao hotel","duration_min":0,"description":"Chegada estimada 19h"}
   ]'::jsonb,
   ARRAY['3 vinícolas','almoço harmonizado','sunset','motorista bilíngue']::text[]),

  ('mob-tour-paulista-cult', 'hc-demo-01',
   'Avenida Paulista Cultural',
   'Tour guiado pelos principais museus e ícones culturais de São Paulo.',
   4.0, 580.00, 'executive', 4,
   '[
     {"stop":"Hotel","duration_min":0,"description":"Saída"},
     {"stop":"MASP","duration_min":75,"description":"Acervo permanente + exposições"},
     {"stop":"Casa das Rosas","duration_min":30,"description":"Casarão histórico de 1935"},
     {"stop":"Itaú Cultural","duration_min":60,"description":"Galeria e mostras temporárias"},
     {"stop":"Parque Trianon","duration_min":30,"description":"Mata atlântica preservada"},
     {"stop":"Retorno","duration_min":0,"description":"Volta ao hotel"}
   ]'::jsonb,
   ARRAY['museus','arquitetura','tickets inclusos']::text[]),

  ('mob-tour-jardins-shopping', 'hc-demo-01',
   'Jardins · Compras &amp; Estilo',
   'Personal shopping pela Oscar Freire, JK Iguatemi e Cidade Jardim.',
   6.0, 920.00, 'luxury', 3,
   '[
     {"stop":"Hotel","duration_min":0,"description":"Saída com personal shopper opcional"},
     {"stop":"Oscar Freire","duration_min":120,"description":"Boutiques internacionais e marcas autorais"},
     {"stop":"Almoço A Casa do Porco / Tuju","duration_min":90,"description":"Reservado conforme preferência"},
     {"stop":"JK Iguatemi","duration_min":120,"description":"Shopping premium"},
     {"stop":"Shopping Cidade Jardim","duration_min":60,"description":"Marcas exclusivas"},
     {"stop":"Retorno","duration_min":0,"description":"Volta ao hotel"}
   ]'::jsonb,
   ARRAY['personal shopper opcional','reserva em restaurantes top','SUV luxo']::text[]),

  ('mob-tour-noite-baixos', 'hc-demo-01',
   'Noite SP · Bares de autor',
   'Tour noturno por 3 bares premiados no circuito gastronômico paulistano.',
   5.0, 760.00, 'executive', 4,
   '[
     {"stop":"Hotel","duration_min":0,"description":"Saída 20h"},
     {"stop":"Sub Astor","duration_min":75,"description":"Speakeasy clássico Vila Madalena"},
     {"stop":"Tan Tan","duration_min":75,"description":"Asia bar premiado · Pinheiros"},
     {"stop":"Bar dos Arcos / Frank Bar","duration_min":60,"description":"Drinks finais"},
     {"stop":"Retorno","duration_min":0,"description":"Volta após meia-noite"}
   ]'::jsonb,
   ARRAY['3 bares premiados','reservas inclusas','motorista até depois da meia-noite']::text[])
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- Corridas demo (8: várias status pra dashboard ficar realista)
-- ═══════════════════════════════════════════════════════════════════

-- Request 1: completed transfer GRU ontem
INSERT INTO mob_ride_requests (
  id, operator_id, reservation_id, guest_name, guest_phone, kind,
  pickup_address, dropoff_address, dropoff_zone_id,
  vehicle_category, pax, estimated_distance_km, estimated_duration_min,
  estimated_price, status
) VALUES (
  'mob-rrq-001', 'hc-demo-01',
  (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1),
  'Patricia Almeida', '+5511933332222', 'transfer',
  'Hotel Boutique Demo · Jardins, SP', 'Aeroporto GRU · Terminal 3',
  'mob-zone-gru', 'executive', 2, 38.5, 65,
  240.00, 'completed'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_rides (
  id, request_id, driver_id, vehicle_id, operator_id,
  status, driver_assigned_at, driver_arrived_at, ride_started_at, ride_ended_at,
  distance_km, duration_min,
  base_amount, km_amount, time_amount, surge_multiplier, peak_pct, night_pct,
  subtotal, total_amount,
  mobius_fee, operator_commission, driver_earnings,
  payment_method
) VALUES (
  'mob-ride-001', 'mob-rrq-001', 'mob-drv-andre', 'mob-veh-bmw-530', 'hc-demo-01',
  'completed',
  now() - interval '1 day' - interval '5 hours',
  now() - interval '1 day' - interval '4 hours 50 minutes',
  now() - interval '1 day' - interval '4 hours 45 minutes',
  now() - interval '1 day' - interval '3 hours 40 minutes',
  39.2, 65,
  15.00, 176.40, 45.50, 1.00, 0, 0,
  236.90, 240.00,
  0.00, 48.00, 192.00,
  'card_credit'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_ratings (id, ride_id, driver_id, operator_id, guest_stars, guest_comment, driver_stars)
VALUES ('mob-rt-001', 'mob-ride-001', 'mob-drv-andre', 'hc-demo-01', 5, 'Excelente! Pontual, conforto impecável.', 5)
ON CONFLICT DO NOTHING;

-- Request 2: completed tour vinícolas (charge_to_room)
INSERT INTO mob_ride_requests (
  id, operator_id, reservation_id, guest_name, kind,
  pickup_address, tour_package_id, vehicle_category, pax,
  estimated_price, status
) VALUES (
  'mob-rrq-002', 'hc-demo-01',
  (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1 OFFSET 1),
  'Camila Vasconcelos', 'tour',
  'Hotel Boutique Demo', 'mob-tour-vinicolas',
  'executive', 4,
  1280.00, 'completed'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_rides (
  id, request_id, driver_id, vehicle_id, operator_id,
  status, driver_assigned_at, ride_started_at, ride_ended_at,
  distance_km, duration_min, total_amount, subtotal,
  mobius_fee, operator_commission, driver_earnings,
  payment_method
) VALUES (
  'mob-ride-002', 'mob-rrq-002', 'mob-drv-lucas', 'mob-veh-volvo-xc60', 'hc-demo-01',
  'completed',
  now() - interval '3 days' - interval '8 hours',
  now() - interval '3 days' - interval '8 hours',
  now() - interval '3 days', -- 8h tour
  280.0, 480, 1280.00, 1280.00,
  0.00, 256.00, 1024.00,
  'card_credit'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_ratings (id, ride_id, driver_id, operator_id, guest_stars, guest_comment, driver_stars)
VALUES ('mob-rt-002', 'mob-ride-002', 'mob-drv-lucas', 'hc-demo-01', 5, 'Lucas é incrível, o dia todo foi mágico. Indicações de vinícolas perfeitas.', 5)
ON CONFLICT DO NOTHING;

-- Request 3: corrida em curso AGORA (driver_en_route)
INSERT INTO mob_ride_requests (
  id, operator_id, guest_name, guest_phone, kind,
  pickup_address, dropoff_address, dropoff_zone_id,
  vehicle_category, pax, estimated_distance_km, estimated_duration_min,
  estimated_price, status
) VALUES (
  'mob-rrq-003', 'hc-demo-01',
  'Helena Souza', '+5511955554444', 'on_demand',
  'Hotel Boutique Demo · lobby', 'Restaurante D.O.M. · Jardins',
  'mob-zone-jardins', 'executive', 2, 4.8, 18,
  68.00, 'in_progress'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_rides (
  id, request_id, driver_id, vehicle_id, operator_id,
  status, driver_assigned_at, driver_arrived_at,
  base_amount, surge_multiplier
) VALUES (
  'mob-ride-003', 'mob-rrq-003', 'mob-drv-marcio', 'mob-veh-audi-q5', 'hc-demo-01',
  'driver_en_route',
  now() - interval '4 minutes',
  NULL,
  15.00, 1.00
) ON CONFLICT (id) DO NOTHING;

-- Request 4: pendente AGORA (esperando matching)
INSERT INTO mob_ride_requests (
  id, operator_id, reservation_id, guest_name, guest_phone, kind,
  pickup_address, dropoff_address, dropoff_zone_id,
  scheduled_at, vehicle_category, pax,
  estimated_distance_km, estimated_duration_min, estimated_price,
  status, special_requests
) VALUES (
  'mob-rrq-004', 'hc-demo-01',
  (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1),
  'Mariana Costa', '+5511944443333', 'scheduled',
  'Hotel Boutique Demo', 'Aeroporto GRU · Terminal 2',
  'mob-zone-gru',
  CURRENT_DATE + 1 + interval '5 hours', -- amanhã 5h
  'luxury', 2, 38.5, 65, 480.00,
  'pending', 'Voo internacional · check-in com 3h antecedência · 2 malas grandes'
) ON CONFLICT (id) DO NOTHING;

-- Request 5: à disposição agendada
INSERT INTO mob_ride_requests (
  id, operator_id, reservation_id, guest_name, kind,
  pickup_address, scheduled_at, duration_hours,
  vehicle_category, pax, estimated_price, status, special_requests
) VALUES (
  'mob-rrq-005', 'hc-demo-01',
  (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1 OFFSET 1),
  'Ricardo Andrade', 'hourly',
  'Hotel Boutique Demo · entrada principal',
  CURRENT_DATE + 2 + interval '9 hours', 8.0,
  'executive', 3, 1100.00, 'pending',
  'Reuniões na Faria Lima e Vila Olímpia · pode ter espera entre cada uma'
) ON CONFLICT (id) DO NOTHING;

-- Request 6: cancelada
INSERT INTO mob_ride_requests (
  id, operator_id, guest_name, kind,
  pickup_address, dropoff_address,
  vehicle_category, pax, estimated_price,
  status, cancelled_at, cancelled_by, cancellation_reason
) VALUES (
  'mob-rrq-006', 'hc-demo-01',
  'João Henrique', 'on_demand',
  'Hotel Boutique Demo', 'Shopping Cidade Jardim',
  'standard', 1, 38.00,
  'cancelled', now() - interval '6 hours', 'guest', 'Mudou os planos'
) ON CONFLICT (id) DO NOTHING;

-- Request 7+8: 2 mais completed pra histórico
INSERT INTO mob_ride_requests (
  id, operator_id, guest_name, kind,
  pickup_address, dropoff_address,
  vehicle_category, pax, estimated_price, status
) VALUES
  ('mob-rrq-007', 'hc-demo-01', 'Sofia Mendes', 'on_demand',
   'Hotel', 'Restaurante Mocotó · Vila Medeiros',
   'executive', 2, 95.00, 'completed'),
  ('mob-rrq-008', 'hc-demo-01', 'Carlos Lima', 'transfer',
   'Aeroporto Congonhas', 'Hotel Boutique Demo',
   'executive', 1, 88.00, 'completed')
ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_rides (
  id, request_id, driver_id, vehicle_id, operator_id,
  status, driver_assigned_at, ride_ended_at,
  distance_km, duration_min, total_amount, subtotal,
  mobius_fee, operator_commission, driver_earnings,
  payment_method
) VALUES
  ('mob-ride-007', 'mob-rrq-007', 'mob-drv-andre', 'mob-veh-bmw-530', 'hc-demo-01',
   'completed', now() - interval '6 days', now() - interval '6 days' + interval '40 minutes',
   12.5, 35, 95.00, 95.00, 0, 17.10, 77.90, 'pix'),
  ('mob-ride-008', 'mob-rrq-008', 'mob-drv-lucas', 'mob-veh-volvo-xc60', 'hc-demo-01',
   'completed', now() - interval '10 days', now() - interval '10 days' + interval '50 minutes',
   16.0, 50, 88.00, 88.00, 0, 17.60, 70.40, 'card_credit')
ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_ratings (id, ride_id, driver_id, operator_id, guest_stars, guest_comment)
VALUES
  ('mob-rt-007', 'mob-ride-007', 'mob-drv-andre', 'hc-demo-01', 5, 'Tudo certo'),
  ('mob-rt-008', 'mob-ride-008', 'mob-drv-lucas', 'hc-demo-01', 4, 'Bom motorista, voo atrasou e ele esperou')
ON CONFLICT DO NOTHING;

-- Atualiza total_rides nos motoristas
UPDATE mob_drivers SET total_rides = 487 WHERE id = 'mob-drv-andre';
UPDATE mob_drivers SET total_rides = 312 WHERE id = 'mob-drv-lucas';
UPDATE mob_drivers SET total_rides = 156 WHERE id = 'mob-drv-marcio';

COMMIT;
