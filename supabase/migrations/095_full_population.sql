-- Migration 095: População massiva — hotel quase cheio + atividade simultânea.
--
-- Estado-alvo (HOJE):
--   • 8/11 quartos in-house (73% ocupação)
--   • 3 chegadas + 2 saídas no dia
--   • F&B: 5 mesas ocupadas em estados variados
--   • Spa: 6 agendamentos hoje
--   • Mobius: 3 pending + 2 active + 6 completed
--   • Manutenção: 8 tickets ativos (2 urgentes)
--   • Housekeeping: 8+ tasks ativos
--   • Cash session aberta + night audits últimos 30d

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 0. CLEANUP: marca como checked_out reservas fantasma
-- ═══════════════════════════════════════════════════════════════════

UPDATE reservations
SET status = 'checked_out', checked_out_at = COALESCE(checked_out_at, check_out_date::timestamp + interval '11 hours')
WHERE property_id = 'hc-demo-01'
  AND status = 'checked_in'
  AND check_out_date < CURRENT_DATE;

-- Liberta quartos órfãos (reset status pra 'available')
UPDATE rooms
SET status = 'available', housekeeping_status = 'dirty'
WHERE property_id = 'hc-demo-01'
  AND status = 'occupied'
  AND id NOT IN (
    SELECT DISTINCT ri.room_id FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_in'
      AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
      AND ri.room_id IS NOT NULL
  );

-- ═══════════════════════════════════════════════════════════════════
-- 1. NOVOS HÓSPEDES VIPs (8) pras reservas in-house
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number, nationality, is_habitue, loyalty_tier, created_at) VALUES
  ('hg-s95-01', 'hc-demo-01', 'Eduardo Marques Pinto', 'eduardo.marques@uhnw.com', '+5511988880001', 'cpf', '12345678901', 'BR', true, 'vip', now() - interval '380 days'),
  ('hg-s95-02', 'hc-demo-01', 'Francesca Bianchi', 'francesca.bianchi@gmail.com', '+393334445566', 'passport', 'YA1234567', 'IT', true, 'gold', now() - interval '220 days'),
  ('hg-s95-03', 'hc-demo-01', 'Roberto e Camila Andrade', 'roberto.andrade@yahoo.com', '+5521977770002', 'cpf', '23456789012', 'BR', false, 'gold', now() - interval '156 days'),
  ('hg-s95-04', 'hc-demo-01', 'Jonathan Pierce', 'jpierce@goldman.com', '+12125550003', 'passport', 'US7777888', 'US', true, 'vip', now() - interval '90 days'),
  ('hg-s95-05', 'hc-demo-01', 'Mariana Toledo Vasconcellos', 'mariana.toledo@gmail.com', '+5511966660004', 'cpf', '34567890123', 'BR', false, 'silver', now() - interval '45 days'),
  ('hg-s95-06', 'hc-demo-01', 'Charlotte Beaumont', 'c.beaumont@outlook.com', '+33144556677', 'passport', 'FR9988776', 'FR', true, 'gold', now() - interval '60 days'),
  ('hg-s95-07', 'hc-demo-01', 'Família Silva (4 pax)', 'andre.silva@hotmail.com', '+5511955550005', 'cpf', '45678901234', 'BR', false, 'silver', now() - interval '15 days'),
  ('hg-s95-08', 'hc-demo-01', 'Lúcia e Pedro Almeida', 'lucia.almeida@gmail.com', '+5511944440006', 'cpf', '56789012345', 'BR', false, 'silver', now() - interval '8 days'),
  ('hg-s95-09', 'hc-demo-01', 'Yuki Tanaka', 'y.tanaka@samsung.com', '+819012345678', 'passport', 'JP5544332', 'JP', true, 'gold', now() - interval '30 days'),
  ('hg-s95-10', 'hc-demo-01', 'Gabriel Henrique Costa', 'gabriel.costa@gmail.com', '+5511933330007', 'cpf', '67890123456', 'BR', false, 'bronze', now() - interval '5 days')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 2. RESERVAS IN-HOUSE (8) — distribuídas em quartos diferentes
--   2 saindo HOJE + 4 saindo nos próximos 4 dias + 2 long-stay
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO reservations (
  id, property_id, confirmation_code, channel, status, primary_guest_id,
  check_in_date, check_out_date, nights, adults, children,
  subtotal_amount, tax_amount, extras_amount, total_amount, payment_status,
  created_at, confirmed_at, checked_in_at
) VALUES
  -- IN-HOUSE 1: VIP suíte, saindo HOJE (precisa fechar folio)
  ('s95-r-01', 'hc-demo-01', 'DOM-S95001', 'direct', 'checked_in',
   'hg-s95-01', CURRENT_DATE - 4, CURRENT_DATE, 4, 2, 0,
   3560, 178, 240, 3978, 'partial',
   now() - interval '15 days', now() - interval '15 days', (CURRENT_DATE - 4)::timestamp + interval '15 hours'),
  -- IN-HOUSE 2: deluxe, saindo HOJE
  ('s95-r-02', 'hc-demo-01', 'DOM-S95002', 'booking_com', 'checked_in',
   'hg-s95-05', CURRENT_DATE - 2, CURRENT_DATE, 2, 2, 0,
   1100, 55, 80, 1235, 'paid',
   now() - interval '10 days', now() - interval '10 days', (CURRENT_DATE - 2)::timestamp + interval '14 hours'),
  -- IN-HOUSE 3: standard, saindo amanhã
  ('s95-r-03', 'hc-demo-01', 'DOM-S95003', 'direct', 'checked_in',
   'hg-s95-10', CURRENT_DATE - 1, CURRENT_DATE + 1, 2, 1, 0,
   700, 35, 0, 735, 'paid',
   now() - interval '4 days', now() - interval '4 days', (CURRENT_DATE - 1)::timestamp + interval '15 hours'),
  -- IN-HOUSE 4: deluxe, saindo daqui 2 dias
  ('s95-r-04', 'hc-demo-01', 'DOM-S95004', 'expedia', 'checked_in',
   'hg-s95-02', CURRENT_DATE - 3, CURRENT_DATE + 2, 5, 1, 0,
   2750, 137.50, 180, 3067.50, 'paid',
   now() - interval '20 days', now() - interval '20 days', (CURRENT_DATE - 3)::timestamp + interval '13 hours'),
  -- IN-HOUSE 5: suíte, saindo daqui 3 dias (lua de mel)
  ('s95-r-05', 'hc-demo-01', 'DOM-S95005', 'direct', 'checked_in',
   'hg-s95-04', CURRENT_DATE - 1, CURRENT_DATE + 3, 4, 2, 0,
   3560, 178, 320, 4058, 'paid',
   now() - interval '30 days', now() - interval '30 days', (CURRENT_DATE - 1)::timestamp + interval '16 hours'),
  -- IN-HOUSE 6: deluxe, saindo daqui 4 dias
  ('s95-r-06', 'hc-demo-01', 'DOM-S95006', 'airbnb', 'checked_in',
   'hg-s95-06', CURRENT_DATE - 2, CURRENT_DATE + 4, 6, 2, 0,
   3300, 165, 0, 3465, 'paid',
   now() - interval '12 days', now() - interval '12 days', (CURRENT_DATE - 2)::timestamp + interval '14 hours'),
  -- IN-HOUSE 7: standard family, saindo daqui 5 dias
  ('s95-r-07', 'hc-demo-01', 'DOM-S95007', 'direct', 'checked_in',
   'hg-s95-07', CURRENT_DATE - 1, CURRENT_DATE + 5, 6, 2, 2,
   2100, 105, 60, 2265, 'paid',
   now() - interval '7 days', now() - interval '7 days', (CURRENT_DATE - 1)::timestamp + interval '15 hours'),
  -- IN-HOUSE 8: standard, long stay 7 dias
  ('s95-r-08', 'hc-demo-01', 'DOM-S95008', 'decolar', 'checked_in',
   'hg-s95-09', CURRENT_DATE - 2, CURRENT_DATE + 5, 7, 1, 0,
   2450, 122.50, 50, 2622.50, 'paid',
   now() - interval '15 days', now() - interval '15 days', (CURRENT_DATE - 2)::timestamp + interval '15 hours')
ON CONFLICT (id) DO NOTHING;

-- Reservation items pros 8 in-house (atribuir a quartos diferentes)
INSERT INTO reservation_items (
  id, reservation_id, property_id, room_type_id, room_id,
  check_in_date, check_out_date, nights, rate_plan_id,
  rate_amount, tax_amount, total_amount, adults, children
) VALUES
  ('s95-ri-01', 's95-r-01', 'hc-demo-01', 'rt-ste', 'rm-301',
   CURRENT_DATE - 4, CURRENT_DATE, 4, 'rp-bar', 3560, 178, 3738, 2, 0),
  ('s95-ri-02', 's95-r-02', 'hc-demo-01', 'rt-dlx', 'rm-201',
   CURRENT_DATE - 2, CURRENT_DATE, 2, 'rp-bar', 1100, 55, 1155, 2, 0),
  ('s95-ri-03', 's95-r-03', 'hc-demo-01', 'rt-std', 'rm-101',
   CURRENT_DATE - 1, CURRENT_DATE + 1, 2, 'rp-bar', 700, 35, 735, 1, 0),
  ('s95-ri-04', 's95-r-04', 'hc-demo-01', 'rt-dlx', 'rm-203',
   CURRENT_DATE - 3, CURRENT_DATE + 2, 5, 'rp-bar', 2750, 137.50, 2887.50, 1, 0),
  ('s95-ri-05', 's95-r-05', 'hc-demo-01', 'rt-ste', 'rm-302',
   CURRENT_DATE - 1, CURRENT_DATE + 3, 4, 'rp-bar', 3560, 178, 3738, 2, 0),
  ('s95-ri-06', 's95-r-06', 'hc-demo-01', 'rt-dlx', 'rm-204',
   CURRENT_DATE - 2, CURRENT_DATE + 4, 6, 'rp-bar', 3300, 165, 3465, 2, 0),
  ('s95-ri-07', 's95-r-07', 'hc-demo-01', 'rt-std', 'rm-102',
   CURRENT_DATE - 1, CURRENT_DATE + 5, 6, 'rp-bar', 2100, 105, 2205, 2, 2),
  ('s95-ri-08', 's95-r-08', 'hc-demo-01', 'rt-std', 'rm-103',
   CURRENT_DATE - 2, CURRENT_DATE + 5, 7, 'rp-bar', 2450, 122.50, 2572.50, 1, 0)
ON CONFLICT (id) DO NOTHING;

-- Marca os 8 quartos como ocupados
UPDATE rooms SET status = 'occupied', housekeeping_status = 'inspected'
WHERE id IN ('rm-301', 'rm-201', 'rm-101', 'rm-203', 'rm-302', 'rm-204', 'rm-102', 'rm-103');

-- ═══════════════════════════════════════════════════════════════════
-- 3. CHEGADAS HOJE (3) — confirmed, pra fluxo de check-in
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO reservations (
  id, property_id, confirmation_code, channel, status, primary_guest_id,
  check_in_date, check_out_date, nights, adults, children,
  subtotal_amount, tax_amount, extras_amount, total_amount, payment_status,
  arrival_time_estimate, special_requests, created_at, confirmed_at
) VALUES
  ('s95-r-arr-01', 'hc-demo-01', 'DOM-S95011', 'direct', 'confirmed',
   'hg-s95-03', CURRENT_DATE, CURRENT_DATE + 3, 3, 2, 0,
   1650, 82.50, 50, 1782.50, 'unpaid',
   '15:00', 'Aniversário de casamento — flores no quarto se possível',
   now() - interval '5 days', now() - interval '5 days'),
  ('s95-r-arr-02', 'hc-demo-01', 'DOM-S95012', 'booking_com', 'confirmed',
   'hg-s95-08', CURRENT_DATE, CURRENT_DATE + 2, 2, 2, 0,
   1100, 55, 0, 1155, 'paid',
   '17:30', NULL,
   now() - interval '12 days', now() - interval '12 days'),
  ('s95-r-arr-03', 'hc-demo-01', 'DOM-S95013', 'walk_in', 'confirmed',
   NULL, CURRENT_DATE, CURRENT_DATE + 1, 1, 1, 0,
   350, 17.50, 0, 367.50, 'unpaid',
   '20:00', 'Walk-in · vai pagar no check-in',
   now() - interval '2 hours', now() - interval '2 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO reservation_items (
  id, reservation_id, property_id, room_type_id, room_id,
  check_in_date, check_out_date, nights, rate_plan_id,
  rate_amount, tax_amount, total_amount, adults, children
) VALUES
  -- Chegadas SEM room_id (atribuir no check-in) — quartos serão alocados quando concierge fizer check-in
  ('s95-ri-arr-01', 's95-r-arr-01', 'hc-demo-01', 'rt-dlx', NULL,
   CURRENT_DATE, CURRENT_DATE + 3, 3, 'rp-bar', 1650, 82.50, 1732.50, 2, 0),
  ('s95-ri-arr-02', 's95-r-arr-02', 'hc-demo-01', 'rt-dlx', NULL,
   CURRENT_DATE, CURRENT_DATE + 2, 2, 'rp-bar', 1100, 55, 1155, 2, 0),
  ('s95-ri-arr-03', 's95-r-arr-03', 'hc-demo-01', 'rt-std', NULL,
   CURRENT_DATE, CURRENT_DATE + 1, 1, 'rp-bar', 350, 17.50, 367.50, 1, 0)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 4. CHEGADAS PRÓXIMOS 14 DIAS (5)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO reservations (
  id, property_id, confirmation_code, channel, status, primary_guest_id,
  check_in_date, check_out_date, nights, adults, children,
  subtotal_amount, tax_amount, total_amount, payment_status,
  created_at, confirmed_at
) VALUES
  ('s95-r-fut-01', 'hc-demo-01', 'DOM-S95021', 'direct', 'confirmed',
   'hg-ana', CURRENT_DATE + 2, CURRENT_DATE + 5, 3, 2, 0,
   2670, 133.50, 2803.50, 'paid', now() - interval '20 days', now() - interval '20 days'),
  ('s95-r-fut-02', 'hc-demo-01', 'DOM-S95022', 'expedia', 'confirmed',
   'hg-beatriz', CURRENT_DATE + 5, CURRENT_DATE + 8, 3, 1, 0,
   1650, 82.50, 1732.50, 'paid', now() - interval '15 days', now() - interval '15 days'),
  ('s95-r-fut-03', 'hc-demo-01', 'DOM-S95023', 'booking_com', 'confirmed',
   'hg-carlos', CURRENT_DATE + 7, CURRENT_DATE + 10, 3, 2, 1,
   2100, 105, 2205, 'paid', now() - interval '8 days', now() - interval '8 days'),
  ('s95-r-fut-04', 'hc-demo-01', 'DOM-S95024', 'airbnb', 'confirmed',
   NULL, CURRENT_DATE + 10, CURRENT_DATE + 14, 4, 2, 0,
   2200, 110, 2310, 'paid', now() - interval '5 days', now() - interval '5 days'),
  ('s95-r-fut-05', 'hc-demo-01', 'DOM-S95025', 'direct', 'tentative',
   NULL, CURRENT_DATE + 12, CURRENT_DATE + 15, 3, 2, 0,
   2670, 133.50, 2803.50, 'unpaid', now() - interval '1 day', now() - interval '1 day')
ON CONFLICT (id) DO NOTHING;

INSERT INTO reservation_items (
  id, reservation_id, property_id, room_type_id, room_id,
  check_in_date, check_out_date, nights, rate_plan_id,
  rate_amount, tax_amount, total_amount, adults, children
) VALUES
  ('s95-rif-01', 's95-r-fut-01', 'hc-demo-01', 'rt-ste', NULL,
   CURRENT_DATE + 2, CURRENT_DATE + 5, 3, 'rp-bar', 2670, 133.50, 2803.50, 2, 0),
  ('s95-rif-02', 's95-r-fut-02', 'hc-demo-01', 'rt-dlx', NULL,
   CURRENT_DATE + 5, CURRENT_DATE + 8, 3, 'rp-bar', 1650, 82.50, 1732.50, 1, 0),
  ('s95-rif-03', 's95-r-fut-03', 'hc-demo-01', 'rt-std', NULL,
   CURRENT_DATE + 7, CURRENT_DATE + 10, 3, 'rp-bar', 2100, 105, 2205, 2, 1),
  ('s95-rif-04', 's95-r-fut-04', 'hc-demo-01', 'rt-dlx', NULL,
   CURRENT_DATE + 10, CURRENT_DATE + 14, 4, 'rp-bar', 2200, 110, 2310, 2, 0),
  ('s95-rif-05', 's95-r-fut-05', 'hc-demo-01', 'rt-ste', NULL,
   CURRENT_DATE + 12, CURRENT_DATE + 15, 3, 'rp-bar', 2670, 133.50, 2803.50, 2, 0)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 5. FOLIOS pros 8 in-house (com items: room + tax + extras)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO folios (
  id, property_id, reservation_id, primary_guest_id,
  status, currency, total_charges, total_payments, balance,
  opened_at
) VALUES
  ('s95-f-01', 'hc-demo-01', 's95-r-01', 'hg-s95-01', 'open', 'BRL', 3978, 1000, 2978, (CURRENT_DATE - 4)::timestamp),
  ('s95-f-02', 'hc-demo-01', 's95-r-02', 'hg-s95-05', 'open', 'BRL', 1235, 1235, 0, (CURRENT_DATE - 2)::timestamp),
  ('s95-f-03', 'hc-demo-01', 's95-r-03', 'hg-s95-10', 'open', 'BRL', 735, 735, 0, (CURRENT_DATE - 1)::timestamp),
  ('s95-f-04', 'hc-demo-01', 's95-r-04', 'hg-s95-02', 'open', 'BRL', 3067.50, 3067.50, 0, (CURRENT_DATE - 3)::timestamp),
  ('s95-f-05', 'hc-demo-01', 's95-r-05', 'hg-s95-04', 'open', 'BRL', 4058, 4058, 0, (CURRENT_DATE - 1)::timestamp),
  ('s95-f-06', 'hc-demo-01', 's95-r-06', 'hg-s95-06', 'open', 'BRL', 3465, 3465, 0, (CURRENT_DATE - 2)::timestamp),
  ('s95-f-07', 'hc-demo-01', 's95-r-07', 'hg-s95-07', 'open', 'BRL', 2265, 2265, 0, (CURRENT_DATE - 1)::timestamp),
  ('s95-f-08', 'hc-demo-01', 's95-r-08', 'hg-s95-09', 'open', 'BRL', 2622.50, 2000, 622.50, (CURRENT_DATE - 2)::timestamp)
ON CONFLICT (id) DO NOTHING;

-- Items dos folios — room charges (1 por noite) + alguns extras
INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount, tax_amount)
SELECT
  's95-fi-' || f.id || '-room-' || gs::text,
  f.id, 'hc-demo-01', 'room',
  (f.opened_at::date + (gs - 1))::timestamp + interval '23 hours',
  'Diária ' || gs::text || '/' || COALESCE((SELECT nights FROM reservations WHERE id = f.reservation_id), 1)::text,
  1, 0, 0, 0
FROM folios f
CROSS JOIN generate_series(1, 1) gs
WHERE f.id IN ('s95-f-01','s95-f-02','s95-f-03','s95-f-04','s95-f-05','s95-f-06','s95-f-07','s95-f-08')
ON CONFLICT (id) DO NOTHING;

-- Atualiza items com valores corretos via UPDATE (mais simples que recalcular tudo)
DO $$
DECLARE r record; v_price numeric; v_tax numeric;
BEGIN
  FOR r IN SELECT id, total_amount, tax_amount, nights FROM reservations WHERE id LIKE 's95-r-0%' LOOP
    v_price := COALESCE((r.total_amount - r.tax_amount) / NULLIF(r.nights, 0), 0)::numeric(14,2);
    v_tax   := COALESCE(r.tax_amount / NULLIF(r.nights, 0), 0)::numeric(14,2);
    UPDATE folio_items
    SET unit_price = v_price, amount = v_price, tax_amount = v_tax
    WHERE folio_id IN (SELECT id FROM folios WHERE reservation_id = r.id) AND kind = 'room' AND id LIKE 's95-fi-%';
  END LOOP;
END $$;

-- Extras gastronomia (F&B) e payments simulados
INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount, payment_method)
VALUES
  ('s95-fi-01-fb1', 's95-f-01', 'hc-demo-01', 'food_beverage', (CURRENT_DATE - 3)::timestamp + interval '21 hours',
   'F&B · Lume · Jantar 1ª noite', 1, 178, 178, NULL),
  ('s95-fi-04-fb1', 's95-f-04', 'hc-demo-01', 'food_beverage', (CURRENT_DATE - 2)::timestamp + interval '13 hours',
   'F&B · Lume · Almoço', 1, 92, 92, NULL),
  ('s95-fi-05-spa', 's95-f-05', 'hc-demo-01', 'service', (CURRENT_DATE - 1)::timestamp + interval '17 hours',
   'Spa · Massagem para casais · Lua de mel', 1, 520, 520, NULL),
  ('s95-fi-08-mb', 's95-f-08', 'hc-demo-01', 'minibar', CURRENT_DATE::timestamp + interval '2 hours',
   'Minibar · whisky + amêndoas', 1, 78, 78, NULL),
  -- Payments registrados
  ('s95-fi-01-pay1', 's95-f-01', 'hc-demo-01', 'payment', (CURRENT_DATE - 4)::timestamp,
   'Sinal cartão · Visa **** 4421', 1, -1000, -1000, 'card_credit'),
  ('s95-fi-08-pay1', 's95-f-08', 'hc-demo-01', 'payment', (CURRENT_DATE - 2)::timestamp,
   'Pagamento parcial · Pix', 1, -2000, -2000, 'pix')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 6. F&B — 5 mesas ocupadas em estados variados + 3 fechadas hoje
-- ═══════════════════════════════════════════════════════════════════

-- Limpa mesas ocupadas anteriores (do seed antigo) que estavam fantasma
UPDATE fb_tables SET status = 'free' WHERE outlet_id IN ('fb-out-lume','fb-out-mirante')
  AND status = 'occupied'
  AND id NOT IN (SELECT table_id FROM fb_orders WHERE table_id IS NOT NULL AND status IN ('open','sent_to_kitchen','partially_served','served'));

-- 5 comandas ABERTAS HOJE (estados variados)
INSERT INTO fb_orders (
  id, outlet_id, property_id, table_id, number, server_id, guests_count,
  guest_name, reservation_id, status, opened_at, sent_at
) VALUES
  ('s95-fb-ord-01', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-06', 'C0010', 'pf-fb-rafael',
   2, 'Eduardo Marques (qto 301)', 's95-r-01', 'sent_to_kitchen',
   now() - interval '20 minutes', now() - interval '15 minutes'),
  ('s95-fb-ord-02', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-07', 'C0011', 'pf-fb-rafael',
   4, 'Família Silva (qto 102)', 's95-r-07', 'open',
   now() - interval '8 minutes', NULL),
  ('s95-fb-ord-03', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-12', 'C0012', 'pf-fb-clara',
   2, 'Charlotte Beaumont (qto 203)', 's95-r-06', 'partially_served',
   now() - interval '50 minutes', now() - interval '45 minutes'),
  ('s95-fb-ord-04', 'fb-out-mirante', 'hc-demo-01', 'fb-tbl-mira-01', 'C0005', 'pf-fb-tiago',
   2, 'Yuki Tanaka (qto 103)', 's95-r-08', 'served',
   now() - interval '1 hour', now() - interval '55 minutes'),
  ('s95-fb-ord-05', 'fb-out-mirante', 'hc-demo-01', 'fb-tbl-mira-03', 'C0006', 'pf-fb-tiago',
   2, 'Walk-in · Mesa 03', NULL, 'open',
   now() - interval '5 minutes', NULL)
ON CONFLICT (id) DO NOTHING;

-- Marca mesas dessas comandas como ocupadas
UPDATE fb_tables SET status = 'occupied'
WHERE id IN ('fb-tbl-lume-06','fb-tbl-lume-07','fb-tbl-lume-12','fb-tbl-mira-01','fb-tbl-mira-03');

-- Items das comandas (estado dos items varia)
INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total, station, status, added_by, added_at, served_at)
VALUES
  -- C0010 sent_to_kitchen
  ('s95-fboi-01a', 's95-fb-ord-01', 'fb-itm-lume-burrata', 'hc-demo-01', 'Burrata com mel trufado', 78, 1, 78, 'cold_kitchen', 'served', 'pf-fb-rafael', now() - interval '15 minutes', now() - interval '8 minutes'),
  ('s95-fboi-01b', 's95-fb-ord-01', 'fb-itm-lume-anchio', 'hc-demo-01', 'Bife ancho 350g', 168, 1, 168, 'kitchen', 'preparing', 'pf-fb-rafael', now() - interval '15 minutes', NULL),
  ('s95-fboi-01c', 's95-fb-ord-01', 'fb-itm-lume-bacalhau', 'hc-demo-01', 'Bacalhau confitado', 142, 1, 142, 'kitchen', 'preparing', 'pf-fb-rafael', now() - interval '15 minutes', NULL),
  ('s95-fboi-01d', 's95-fb-ord-01', 'fb-itm-lume-malbec', 'hc-demo-01', 'Malbec Catena Alta 2021', 380, 1, 380, 'wine_cellar', 'served', 'pf-fb-rafael', now() - interval '12 minutes', now() - interval '10 minutes'),
  -- C0011 open (sem itens ainda — recém aberta)
  -- C0012 partially_served — alguns servidos, alguns preparing
  ('s95-fboi-03a', 's95-fb-ord-03', 'fb-itm-lume-tabua', 'hc-demo-01', 'Tábua de queijos artesanais', 96, 1, 96, 'cold_kitchen', 'served', 'pf-fb-clara', now() - interval '45 minutes', now() - interval '40 minutes'),
  ('s95-fboi-03b', 's95-fb-ord-03', 'fb-itm-lume-risoto', 'hc-demo-01', 'Risoto de funghi', 98, 1, 98, 'kitchen', 'served', 'pf-fb-clara', now() - interval '45 minutes', now() - interval '20 minutes'),
  ('s95-fboi-03c', 's95-fb-ord-03', 'fb-itm-lume-polvo', 'hc-demo-01', 'Polvo grelhado', 138, 1, 138, 'kitchen', 'preparing', 'pf-fb-clara', now() - interval '20 minutes', NULL),
  -- C0005 Mirante served (esperando fechar)
  ('s95-fboi-04a', 's95-fb-ord-04', 'fb-itm-mira-aperol', 'hc-demo-01', 'Aperol Spritz', 38, 2, 76, 'bar', 'served', 'pf-fb-tiago', now() - interval '55 minutes', now() - interval '50 minutes'),
  ('s95-fboi-04b', 's95-fb-ord-04', 'fb-itm-mira-tabua', 'hc-demo-01', 'Tábua de frios', 78, 1, 78, 'cold_kitchen', 'served', 'pf-fb-tiago', now() - interval '55 minutes', now() - interval '40 minutes')
ON CONFLICT (id) DO NOTHING;

-- 3 comandas FECHADAS hoje (charge_to_room)
INSERT INTO fb_orders (
  id, outlet_id, property_id, table_id, number, server_id, guests_count,
  guest_name, reservation_id, status, payment_method,
  opened_at, sent_at, closed_at, paid_amount
) VALUES
  ('s95-fb-cl-01', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-08', 'C0007', 'pf-fb-rafael',
   2, 'Roberto Andrade (qto 204)', 's95-r-04', 'closed', 'charge_to_room',
   CURRENT_DATE::timestamp + interval '13 hours', CURRENT_DATE::timestamp + interval '13 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '14 hours 30 minutes', 285),
  ('s95-fb-cl-02', 'fb-out-mirante', 'hc-demo-01', 'fb-tbl-mira-05', 'C0003', 'pf-fb-tiago',
   3, 'Drink no rooftop', NULL, 'closed', 'card_credit',
   CURRENT_DATE::timestamp + interval '18 hours', CURRENT_DATE::timestamp + interval '18 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '19 hours 30 minutes', 220),
  ('s95-fb-cl-03', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-09', 'C0008', 'pf-fb-rafael',
   1, 'Mariana Toledo (qto 201)', 's95-r-02', 'closed', 'charge_to_room',
   CURRENT_DATE::timestamp + interval '12 hours', CURRENT_DATE::timestamp + interval '12 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '13 hours 15 minutes', 156)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 7. SPA — 6 agendamentos hoje (estados variados)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO spa_appointments (
  id, property_id, treatment_id, therapist_id, reservation_id,
  guest_name, scheduled_at, duration_minutes, ends_at,
  status, price, commission_pct, commission_amount, payment_method,
  completed_at
) VALUES
  ('s95-spa-01', 'hc-demo-01', 'spa-trt-pedras', 'pf-spa-juliana', 's95-r-04',
   'Francesca Bianchi', CURRENT_DATE::timestamp + interval '9 hours', 75,
   CURRENT_DATE::timestamp + interval '10 hours 15 minutes',
   'completed', 380, 35, 133, 'charge_to_room',
   CURRENT_DATE::timestamp + interval '10 hours 15 minutes'),
  ('s95-spa-02', 'hc-demo-01', 'spa-trt-domus', 'pf-spa-juliana', 's95-r-05',
   'Jonathan Pierce e esposa', CURRENT_DATE::timestamp + interval '11 hours', 120,
   CURRENT_DATE::timestamp + interval '13 hours',
   'in_progress', 780, 35, 273, NULL, NULL),
  ('s95-spa-03', 'hc-demo-01', 'spa-trt-facial', 'pf-spa-carolina', 's95-r-06',
   'Charlotte Beaumont', CURRENT_DATE::timestamp + interval '15 hours', 60,
   CURRENT_DATE::timestamp + interval '16 hours',
   'scheduled', 340, 30, 102, NULL, NULL),
  ('s95-spa-04', 'hc-demo-01', 'spa-trt-relax', 'pf-spa-felipe', 's95-r-08',
   'Yuki Tanaka', CURRENT_DATE::timestamp + interval '16 hours 30 minutes', 60,
   CURRENT_DATE::timestamp + interval '17 hours 30 minutes',
   'confirmed', 280, 35, 98, NULL, NULL),
  ('s95-spa-05', 'hc-demo-01', 'spa-trt-detox', 'pf-spa-felipe', NULL,
   'Cliente externa · agendamento day-spa', CURRENT_DATE::timestamp + interval '14 hours', 60,
   CURRENT_DATE::timestamp + interval '15 hours',
   'completed', 290, 35, 101.50, 'card_credit',
   CURRENT_DATE::timestamp + interval '15 hours'),
  ('s95-spa-06', 'hc-demo-01', 'spa-trt-corporal', 'pf-spa-carolina', NULL,
   'Helena Costa', CURRENT_DATE::timestamp + interval '17 hours 30 minutes', 90,
   CURRENT_DATE::timestamp + interval '19 hours',
   'scheduled', 460, 30, 138, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 8. MOBIUS — atividade do dia (3 pending + 2 active + 6 completed hoje)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO mob_ride_requests (
  id, operator_id, reservation_id, guest_name, guest_phone, kind,
  pickup_address, dropoff_address, scheduled_at, duration_hours, vehicle_category, pax,
  estimated_distance_km, estimated_duration_min, estimated_price, status,
  special_requests, created_at
) VALUES
  -- 3 pending
  ('s95-mob-pend-01', 'hc-demo-01', 's95-r-01', 'Eduardo Marques', '+5511988880001', 'transfer',
   'Hotel Boutique Demo', 'Aeroporto GRU · Terminal 3', NULL, NULL, 'luxury', 2,
   38.5, 65, 480, 'pending',
   'Voo internacional 22h · check-in 19h', now() - interval '15 minutes'),
  ('s95-mob-pend-02', 'hc-demo-01', 's95-r-04', 'Francesca Bianchi', '+393334445566', 'tour',
   'Hotel · saída 9h amanhã', NULL,
   (CURRENT_DATE + 1)::timestamp + interval '9 hours', NULL, 'executive', 1,
   NULL, NULL, 580, 'pending',
   'Tour Paulista cultural · agendado pra amanhã', now() - interval '2 hours'),
  ('s95-mob-pend-03', 'hc-demo-01', NULL, 'Cliente externo · ligou recepção', '+5511977776666', 'on_demand',
   'Hotel Boutique Demo', 'Restaurante D.O.M.', NULL, NULL, 'executive', 2,
   4.8, 18, 78, 'pending',
   'Reserva no D.O.M. 21h', now() - interval '8 minutes')
ON CONFLICT (id) DO NOTHING;

-- 2 rides ativos AGORA
INSERT INTO mob_ride_requests (
  id, operator_id, reservation_id, guest_name, kind,
  pickup_address, dropoff_address, vehicle_category, pax,
  estimated_distance_km, estimated_duration_min, estimated_price, status, created_at
) VALUES
  ('s95-mob-act-01', 'hc-demo-01', 's95-r-06', 'Charlotte Beaumont', 'on_demand',
   'Hotel', 'JK Iguatemi shopping', 'executive', 1, 6.2, 22, 110, 'in_progress', now() - interval '12 minutes'),
  ('s95-mob-act-02', 'hc-demo-01', 's95-r-05', 'Jonathan Pierce', 'transfer',
   'Hotel', 'Restaurante Tuju', 'luxury', 2, 8.5, 28, 220, 'in_progress', now() - interval '5 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_rides (
  id, request_id, driver_id, vehicle_id, operator_id, status,
  driver_assigned_at, driver_arrived_at, ride_started_at,
  base_amount, surge_multiplier
) VALUES
  ('s95-mr-act-01', 's95-mob-act-01', 'mob-drv-andre', 'mob-veh-bmw-530', 'hc-demo-01', 'driver_en_route',
   now() - interval '8 minutes', NULL, NULL, 15, 1),
  ('s95-mr-act-02', 's95-mob-act-02', 'mob-drv-lucas', 'mob-veh-volvo-xc60', 'hc-demo-01', 'in_progress',
   now() - interval '20 minutes', now() - interval '12 minutes', now() - interval '10 minutes', 30, 1)
ON CONFLICT (id) DO NOTHING;

-- 6 corridas completed hoje
INSERT INTO mob_ride_requests (
  id, operator_id, guest_name, kind, pickup_address, dropoff_address,
  vehicle_category, pax, estimated_price, status, created_at
) VALUES
  ('s95-mob-cl-01', 'hc-demo-01', 'Eduardo Marques transfer matinal', 'transfer', 'Hotel', 'Reunião Faria Lima', 'executive', 1, 95, 'completed', CURRENT_DATE::timestamp + interval '7 hours'),
  ('s95-mob-cl-02', 'hc-demo-01', 'Família Silva passeio Ibirapuera', 'on_demand', 'Hotel', 'Parque Ibirapuera', 'suv', 4, 85, 'completed', CURRENT_DATE::timestamp + interval '10 hours'),
  ('s95-mob-cl-03', 'hc-demo-01', 'Mariana Toledo aeroporto chegada', 'transfer', 'Aeroporto CGH', 'Hotel', 'executive', 1, 88, 'completed', CURRENT_DATE::timestamp + interval '11 hours'),
  ('s95-mob-cl-04', 'hc-demo-01', 'Roberto Andrade almoço', 'on_demand', 'Hotel', 'Restaurante Mocoto', 'executive', 2, 78, 'completed', CURRENT_DATE::timestamp + interval '12 hours 30 minutes'),
  ('s95-mob-cl-05', 'hc-demo-01', 'Yuki Tanaka shopping', 'on_demand', 'Hotel', 'Cidade Jardim', 'standard', 1, 65, 'completed', CURRENT_DATE::timestamp + interval '14 hours'),
  ('s95-mob-cl-06', 'hc-demo-01', 'Charlotte volta do shopping', 'on_demand', 'JK Iguatemi', 'Hotel', 'executive', 1, 110, 'completed', CURRENT_DATE::timestamp + interval '17 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO mob_rides (
  id, request_id, driver_id, vehicle_id, operator_id, status,
  driver_assigned_at, ride_started_at, ride_ended_at,
  distance_km, duration_min, total_amount,
  mobius_fee, operator_commission, driver_earnings, payment_method
) VALUES
  ('s95-mr-cl-01', 's95-mob-cl-01', 'mob-drv-andre', 'mob-veh-bmw-530', 'hc-demo-01', 'completed',
   CURRENT_DATE::timestamp + interval '7 hours', CURRENT_DATE::timestamp + interval '7 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '8 hours', 12.5, 35, 95, 0, 17.10, 77.90, 'charge_to_room'),
  ('s95-mr-cl-02', 's95-mob-cl-02', 'mob-drv-marcio', 'mob-veh-audi-q5', 'hc-demo-01', 'completed',
   CURRENT_DATE::timestamp + interval '10 hours', CURRENT_DATE::timestamp + interval '10 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '11 hours', 9.8, 28, 85, 0, 17, 68, 'charge_to_room'),
  ('s95-mr-cl-03', 's95-mob-cl-03', 'mob-drv-lucas', 'mob-veh-volvo-xc60', 'hc-demo-01', 'completed',
   CURRENT_DATE::timestamp + interval '11 hours', CURRENT_DATE::timestamp + interval '11 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '11 hours 50 minutes', 16, 45, 88, 0, 17.60, 70.40, 'card_credit'),
  ('s95-mr-cl-04', 's95-mob-cl-04', 'mob-drv-andre', 'mob-veh-bmw-530', 'hc-demo-01', 'completed',
   CURRENT_DATE::timestamp + interval '12 hours 30 minutes', CURRENT_DATE::timestamp + interval '12 hours 35 minutes',
   CURRENT_DATE::timestamp + interval '13 hours 15 minutes', 11.2, 30, 78, 0, 14, 64, 'charge_to_room'),
  ('s95-mr-cl-05', 's95-mob-cl-05', 'mob-drv-marcio', 'mob-veh-audi-q5', 'hc-demo-01', 'completed',
   CURRENT_DATE::timestamp + interval '14 hours', CURRENT_DATE::timestamp + interval '14 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '14 hours 50 minutes', 8.5, 25, 65, 0, 11.70, 53.30, 'charge_to_room'),
  ('s95-mr-cl-06', 's95-mob-cl-06', 'mob-drv-andre', 'mob-veh-bmw-530', 'hc-demo-01', 'completed',
   CURRENT_DATE::timestamp + interval '17 hours', CURRENT_DATE::timestamp + interval '17 hours 5 minutes',
   CURRENT_DATE::timestamp + interval '17 hours 50 minutes', 6.8, 22, 110, 0, 19.80, 90.20, 'charge_to_room')
ON CONFLICT (id) DO NOTHING;

-- Atualiza total_rides nos motoristas
UPDATE mob_drivers SET total_rides = total_rides + 3 WHERE id = 'mob-drv-andre';
UPDATE mob_drivers SET total_rides = total_rides + 2 WHERE id = 'mob-drv-lucas';
UPDATE mob_drivers SET total_rides = total_rides + 2 WHERE id = 'mob-drv-marcio';

-- ═══════════════════════════════════════════════════════════════════
-- 9. HOUSEKEEPING — tasks ativas (ampliando o existente)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO housekeeping_tasks (id, property_id, room_id, kind, status, priority, assigned_to, scheduled_for, notes)
VALUES
  -- Daily clean nos quartos in-house
  ('s95-hk-01', 'hc-demo-01', 'rm-201', 'stayover', 'pending', 'normal', NULL, CURRENT_DATE, 'Hóspede sai 12h — não bater'),
  ('s95-hk-02', 'hc-demo-01', 'rm-202', 'stayover', 'in_progress', 'normal', NULL, CURRENT_DATE, 'Em curso · camareira Bia'),
  ('s95-hk-03', 'hc-demo-01', 'rm-203', 'stayover', 'pending', 'normal', NULL, CURRENT_DATE, NULL),
  ('s95-hk-04', 'hc-demo-01', 'rm-301', 'stayover', 'pending', 'high', NULL, CURRENT_DATE, 'VIP · atenção especial'),
  ('s95-hk-05', 'hc-demo-01', 'rm-302', 'stayover', 'pending', 'high', NULL, CURRENT_DATE, 'Lua de mel · pétalas + champanhe'),
  -- Turn-over pros checkouts hoje
  ('s95-hk-06', 'hc-demo-01', 'rm-301', 'departure', 'pending', 'high', NULL, CURRENT_DATE, 'Após checkout 12h · prep pro próximo'),
  ('s95-hk-07', 'hc-demo-01', 'rm-201', 'departure', 'pending', 'high', NULL, CURRENT_DATE, 'Após checkout 12h'),
  -- Deep clean planejada
  ('s95-hk-08', 'hc-demo-01', 'rm-104', 'deep_clean', 'pending', 'low', NULL, CURRENT_DATE + 1, 'Quarto livre amanhã · deep clean trimestral')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 10. MANUTENÇÃO — 8 tickets ativos (2 urgentes)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO maintenance_tickets (id, property_id, title, description, area, priority, status, reported_by, reported_by_name, created_at)
VALUES
  ('s95-mt-01', 'hc-demo-01', 'Ar-condicionado quarto 302 com ruído',
   'Hóspede reportou ruído estridente no AC do split. VIP suite, prioridade.',
   'rm-302', 'urgent', 'open', 'pf-fb-rafael', 'Rafael Costa', now() - interval '2 hours'),
  ('s95-mt-02', 'hc-demo-01', 'Vazamento ducha banheiro qto 203',
   'Vazamento no chuveiro · gotejando constante.',
   'rm-203', 'urgent', 'in_progress', 'pf-spa-juliana', 'Juliana Vieira', now() - interval '5 hours'),
  ('s95-mt-03', 'hc-demo-01', 'Lâmpada hall corredor 2º andar queimada',
   'Lâmpada queimada no corredor entre quartos 201-205.',
   'corredor 2', 'medium', 'open', 'pf-fb-clara', 'Clara Mendes', now() - interval '1 day'),
  ('s95-mt-04', 'hc-demo-01', 'TV qto 102 não liga',
   'Hóspede família Silva reportou TV não liga · controle ou aparelho.',
   'rm-102', 'high', 'in_progress', 'pf-fb-rafael', 'Rafael Costa', now() - interval '3 hours'),
  ('s95-mt-05', 'hc-demo-01', 'Manutenção preventiva piscina',
   'Limpeza profunda + química trimestral · agendado 7 dias.',
   'piscina', 'low', 'open', 'pf-fb-rafael', 'Rafael Costa', now() - interval '12 hours'),
  ('s95-mt-06', 'hc-demo-01', 'Persiana eletrônica suíte 301 trava',
   'Persiana motorizada parou de descer · checar motor.',
   'rm-301', 'medium', 'open', 'pf-spa-juliana', 'Juliana Vieira', now() - interval '6 hours'),
  ('s95-mt-07', 'hc-demo-01', 'Ralo cozinha entupido',
   'Cozinha do Lume com ralo lento · limpar trap.',
   'cozinha-lume', 'high', 'open', 'pf-fb-clara', 'Clara Mendes', now() - interval '4 hours'),
  ('s95-mt-08', 'hc-demo-01', 'Wi-fi instável corredor 3 (suítes)',
   'Hóspedes reclamam de instabilidade · checar AP.',
   'corredor 3', 'medium', 'in_progress', 'pf-fb-tiago', 'Tiago Almeida', now() - interval '8 hours')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 11. CASH SESSION ABERTA hoje + NIGHT AUDITS últimos 30d
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO cashier_sessions (id, property_id, opened_by, opened_at, opening_amount, status, totals, item_count)
VALUES
  ('s95-cash-today', 'hc-demo-01',
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1),
   CURRENT_DATE::timestamp + interval '7 hours', 500, 'open',
   '{"cash":1250.00,"card_credit":2380.00,"pix":1100.00,"voucher":0.00}'::jsonb, 12)
ON CONFLICT (id) DO NOTHING;

-- Night audits últimos 30 dias (idempotente via ON CONFLICT)
DO $$
DECLARE d date;
BEGIN
  FOR i IN 1..30 LOOP
    d := CURRENT_DATE - i;
    INSERT INTO night_audits (
      id, property_id, audit_date, total_rooms, rooms_occupied,
      rooms_arrival, rooms_departure, rooms_in_house, rooms_no_show,
      occupancy_pct, adr, revpar, total_revenue, total_payments,
      ar_balance, pending_folios, pending_charges_total,
      rooms_dirty, rooms_out_of_service
    ) VALUES (
      's95-na-' || to_char(d, 'YYYYMMDD'), 'hc-demo-01', d,
      11, (4 + (random() * 5)::int)::int,
      (1 + (random() * 3)::int)::int,
      (1 + (random() * 3)::int)::int,
      (5 + (random() * 4)::int)::int, 0,
      (40 + random() * 35)::numeric(5,2),
      (380 + random() * 200)::numeric(10,2),
      (180 + random() * 120)::numeric(10,2),
      (3500 + random() * 4500)::numeric(12,2),
      (3000 + random() * 4500)::numeric(12,2),
      (random() * 800)::numeric(10,2),
      (random() * 3)::int,
      (random() * 500)::numeric(10,2),
      (random() * 2)::int, 0
    ) ON CONFLICT (property_id, audit_date) DO NOTHING;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- 12. CASH CLOSURES últimos 30 dias
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE d date;
BEGIN
  FOR i IN 1..30 LOOP
    d := CURRENT_DATE - i;
    INSERT INTO cash_closures (id, property_id, close_date, closed_at, total_amount, item_count, totals)
    VALUES (
      's95-cc-' || to_char(d, 'YYYYMMDD'), 'hc-demo-01', d,
      d::timestamp + interval '23 hours',
      (4500 + random() * 5500)::numeric(12,2),
      (15 + (random() * 20)::int)::int,
      jsonb_build_object(
        'cash', (800 + random() * 1500)::numeric(10,2),
        'card_credit', (2000 + random() * 2500)::numeric(10,2),
        'pix', (1200 + random() * 1500)::numeric(10,2)
      )
    ) ON CONFLICT (id) DO NOTHING;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- 13. CHANNEL SYNC LOGS últimos 7 dias (50+ entries)
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE conn_id text; v_kind text; v_dir text; v_status text; i int;
BEGIN
  -- Pega 1 connection ativa
  SELECT id INTO conn_id FROM channel_connections
  WHERE property_id = 'hc-demo-01' AND status = 'active' LIMIT 1;

  IF conn_id IS NOT NULL THEN
    FOR i IN 1..70 LOOP
      v_kind := (ARRAY['ari_push','availability_check','rate_update','booking_pull'])[1 + (random() * 3)::int];
      v_dir := CASE WHEN v_kind = 'booking_pull' THEN 'pull' ELSE 'push' END;
      v_status := CASE WHEN random() > 0.92 THEN 'error' ELSE 'ok' END;
      INSERT INTO channel_sync_log (
        connection_id, direction, kind, status, duration_ms, error_message, created_at
      ) VALUES (
        conn_id, v_dir, v_kind, v_status,
        (200 + random() * 1500)::int,
        CASE WHEN v_status = 'error' THEN 'API rate limit · retry agendado' ELSE NULL END,
        now() - (random() * 7 || ' days')::interval
      );
    END LOOP;
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- 14. PROMO CODE USES (3-5 usos)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO promo_code_uses (id, property_id, promo_code_id, reservation_id, applied_amount, applied_at)
SELECT
  's95-pcu-' || row_number() OVER (), 'hc-demo-01', pc.id, r.id,
  (50 + random() * 200)::numeric(10,2),
  r.created_at + interval '5 minutes'
FROM promo_codes pc
CROSS JOIN LATERAL (
  SELECT id, created_at FROM reservations
  WHERE property_id = 'hc-demo-01' AND status IN ('confirmed','checked_in','checked_out')
  ORDER BY random() LIMIT 1
) r
WHERE pc.property_id = 'hc-demo-01'
LIMIT 5
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 15. WELLNESS AUTOMATION LOGS (tem enum automation_type, vou pular)
-- ═══════════════════════════════════════════════════════════════════
-- Skipping — enum desconhecido sem schema explícito; baixa prioridade.

-- ═══════════════════════════════════════════════════════════════════
-- 16. EVENT_LOG entries de hoje (audit trail enriquecido)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload, created_at)
VALUES
  ('reservation.checked_in', 'platform', 'hc-demo-01', NULL, 'manager', 'reservation', 's95-r-01',
   '{"room_number":"301","method":"manual"}'::jsonb, (CURRENT_DATE - 4)::timestamp + interval '15 hours'),
  ('reservation.checked_in', 'platform', 'hc-demo-01', NULL, 'manager', 'reservation', 's95-r-04',
   '{"room_number":"203","method":"manual"}'::jsonb, (CURRENT_DATE - 3)::timestamp + interval '13 hours'),
  ('folio.payment_received', 'platform', 'hc-demo-01', NULL, 'manager', 'folio', 's95-f-08',
   '{"amount":2000,"method":"pix"}'::jsonb, (CURRENT_DATE - 2)::timestamp + interval '10 hours'),
  ('fb.order_opened', 'operations', 'hc-demo-01', 'pf-fb-rafael', 'staff', 'order', 's95-fb-ord-01',
   '{"table":"06","outlet":"Lume","guests":2}'::jsonb, now() - interval '20 minutes'),
  ('fb.order_closed', 'operations', 'hc-demo-01', 'pf-fb-rafael', 'staff', 'order', 's95-fb-cl-01',
   '{"total":285,"method":"charge_to_room"}'::jsonb, CURRENT_DATE::timestamp + interval '14 hours 30 minutes'),
  ('spa.appointment_completed', 'wellness', 'hc-demo-01', 'pf-spa-juliana', 'staff', 'appointment', 's95-spa-01',
   '{"treatment":"Pedras Quentes","price":380}'::jsonb, CURRENT_DATE::timestamp + interval '10 hours 15 minutes'),
  ('mob.ride_completed', 'operations', 'hc-demo-01', 'mob-drv-andre', 'staff', 'ride', 's95-mr-cl-04',
   '{"total":78,"distance_km":11.2}'::jsonb, CURRENT_DATE::timestamp + interval '13 hours 15 minutes'),
  ('maintenance.ticket_opened', 'operations', 'hc-demo-01', NULL, 'manager', 'maintenance_ticket', 's95-mt-01',
   '{"priority":"urgent","area":"302"}'::jsonb, now() - interval '2 hours');

COMMIT;
