-- Migration 069: seed massivo realista pra hotel demo.
--
-- Lucas estava vendo /manager/corporate, /manager/groups, /manager/lost-found,
-- /manager/laundry, /manager/yield (suggestion log), /manager/promo-codes,
-- /manager/packages, /manager/contracts, /manager/waitlist, /manager/pre-checkins,
-- /manager/documents, /manager/housekeeping, /manager/settings/templates,
-- /manager/protocols, government submissions — todas vazias.
--
-- Este seed ancora em FKs reais já no banco:
--   · property_id  hc-demo-01
--   · rooms        rm-101..rm-115 (15 quartos)
--   · room_types   rt-std, rt-dlx, rt-ste
--   · rate_plans   rp-bar, rp-nrf
--   · staff        st-marcela, st-roberto, st-paulo, ana
--   · guests       69 hotel_guests (pega os primeiros via subquery)
--
-- Idempotente: ON CONFLICT DO NOTHING. Se rodar de novo, não duplica.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. CORPORATE ACCOUNTS — empresas com acordo
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO corporate_accounts (id, property_id, code, legal_name, trade_name, cnpj,
  contact_name, contact_email, contact_phone, city, state, country,
  payment_terms_days, credit_limit, current_balance, active)
VALUES
  ('ca-magalu',  'hc-demo-01', 'MAGALU', 'Magazine Luiza S.A.', 'Magalu',
   '47.960.950/0001-21', 'Mariana Castro', 'mariana.castro@magalu.com.br',
   '(11) 3504-2400', 'Franca', 'SP', 'BR', 30, 50000, 8400, true),
  ('ca-itau',    'hc-demo-01', 'ITAU',   'Itaú Unibanco S.A.',  'Itaú',
   '60.701.190/0001-04', 'Pedro Aragão',  'p.aragao@itau-unibanco.com.br',
   '(11) 5019-4000', 'São Paulo', 'SP', 'BR', 45, 80000, 0, true),
  ('ca-globo',   'hc-demo-01', 'GLOBO',  'Globo Comunicação S.A.', 'TV Globo',
   '27.865.757/0001-02', 'Aline Borges',  'aline.borges@globo.com',
   '(21) 2540-2000', 'Rio de Janeiro', 'RJ', 'BR', 30, 30000, 4200, true),
  ('ca-natura',  'hc-demo-01', 'NATURA', 'Natura Cosméticos S.A.', 'Natura',
   '71.673.990/0001-77', 'Camila Reis',   'camila.reis@natura.net',
   '(11) 4196-7000', 'Cajamar', 'SP', 'BR', 30, 20000, 1500, true),
  ('ca-petrobras', 'hc-demo-01', 'PETRO', 'Petróleo Brasileiro S.A.', 'Petrobras',
   '33.000.167/0001-01', 'Rafael Toledo', 'rtoledo@petrobras.com.br',
   '(21) 3224-1510', 'Rio de Janeiro', 'RJ', 'BR', 60, 100000, 12500, true)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 2. CONTRACTS — contratos com as corporates + um OTA
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO contracts (id, property_id, corporate_account_id, code, name,
  description, valid_from, valid_to, rate_type, rate_value,
  applicable_room_type_ids, min_nights, commission_pct, is_non_refundable,
  active, signed_at)
VALUES
  ('ct-magalu-2026', 'hc-demo-01', 'ca-magalu', 'MAGALU-26',
   'Magalu — corporate 2026',
   'Tarifa fixa Standard/Deluxe pra 30+ pernoites/ano. Café incluso.',
   '2026-01-01', '2026-12-31', 'flat', 320,
   ARRAY['rt-std','rt-dlx'], 1, 0, false, true, '2025-12-15 14:00:00+00'),
  ('ct-itau-2026', 'hc-demo-01', 'ca-itau', 'ITAU-26',
   'Itaú — corporate 2026',
   'Desconto 18% sobre BAR. Late check-out gratuito até 14h.',
   '2026-01-01', '2026-12-31', 'discount_pct', 18,
   ARRAY['rt-std','rt-dlx','rt-ste'], 1, 0, false, true, '2025-11-20 10:30:00+00'),
  ('ct-globo-2026', 'hc-demo-01', 'ca-globo', 'GLOBO-26',
   'TV Globo — corporate 2026',
   'Tarifa rack -25%. Min 2 noites.',
   '2026-01-01', '2026-12-31', 'rack_minus', 25,
   ARRAY['rt-std','rt-dlx'], 2, 0, false, true, '2025-12-01 09:00:00+00'),
  ('ct-booking', 'hc-demo-01', NULL, 'BOOKING-OTA',
   'Booking.com — comissão padrão',
   'OTA Booking.com. Comissão 15% sobre a venda.',
   '2026-01-01', '2026-12-31', 'flat', 0,
   NULL, 1, 15, false, true, '2025-10-10 16:00:00+00'),
  ('ct-airbnb',   'hc-demo-01', NULL, 'AIRBNB-OTA',
   'Airbnb — host plus',
   'OTA Airbnb plano host plus. Comissão 14%.',
   '2026-01-01', '2026-12-31', 'flat', 0,
   NULL, 1, 14, false, true, '2025-10-15 11:00:00+00')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 3. CORPORATE INVOICES — faturas (algumas em aberto, vencidas, pagas)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO corporate_invoices (id, property_id, corporate_account_id,
  invoice_number, period_start, period_end, issued_at, due_date,
  total_amount, paid_amount, status, reservation_ids, notes)
VALUES
  ('ci-magalu-202604', 'hc-demo-01', 'ca-magalu', 'MAGALU-202604',
   '2026-04-01', '2026-04-30', '2026-05-01 09:00:00+00', '2026-05-31',
   8400, 0, 'open',
   ARRAY['r_mk_46_9012','r_mk_26_7192']::text[],
   '4 estadias · abril/2026'),
  ('ci-magalu-202603', 'hc-demo-01', 'ca-magalu', 'MAGALU-202603',
   '2026-03-01', '2026-03-31', '2026-04-01 09:00:00+00', '2026-04-30',
   6720, 6720, 'paid',
   ARRAY['r_mk_59_113']::text[],
   '3 estadias · março/2026'),
  ('ci-globo-202604', 'hc-demo-01', 'ca-globo', 'GLOBO-202604',
   '2026-04-01', '2026-04-30', '2026-05-01 09:00:00+00', '2026-05-15',
   4200, 0, 'open',
   ARRAY[]::text[],
   '2 estadias · abril/2026'),
  ('ci-globo-202602', 'hc-demo-01', 'ca-globo', 'GLOBO-202602',
   '2026-02-01', '2026-02-28', '2026-03-01 09:00:00+00', '2026-03-31',
   3680, 1840, 'partial',
   ARRAY[]::text[],
   'Pagamento parcial recebido em 25/03'),
  ('ci-natura-202603', 'hc-demo-01', 'ca-natura', 'NATURA-202603',
   '2026-03-01', '2026-03-31', '2026-04-01 09:00:00+00', '2026-04-30',
   1500, 0, 'overdue',
   ARRAY[]::text[],
   'Vencida há 2 dias — escalar com Camila Reis'),
  ('ci-petrobras-202604', 'hc-demo-01', 'ca-petrobras', 'PETRO-202604',
   '2026-04-01', '2026-04-30', '2026-05-01 09:00:00+00', '2026-06-30',
   12500, 0, 'open',
   ARRAY[]::text[],
   '8 estadias · abril/2026 · prazo 60 dias')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 4. GROUP BLOCKS — eventos de grupo
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO group_blocks (id, property_id, code, name, description,
  block_start_date, block_end_date, cutoff_date, kind, billing_mode,
  contract_rate, rate_plan_id, status, total_rooms,
  expected_guests, internal_notes)
VALUES
  ('gb-casamento-silva', 'hc-demo-01', 'CASA-SILVA',
   'Casamento Silva & Oliveira',
   '12 quartos pra família e padrinhos. Cerimônia no jardim, recepção no salão.',
   '2026-06-12', '2026-06-14', '2026-05-15', 'wedding', 'master',
   480, 'rp-bar', 'confirmed', 12, 24,
   'Noiva: Carolina Silva. Buffet: Sabor & Arte. Decoração: Flores do Campo.'),
  ('gb-conf-tech', 'hc-demo-01', 'TECH-MAR26',
   'Conferência Tech Latam',
   'Empresa de SaaS reservou 8 quartos para palestrantes da conferência.',
   '2026-05-20', '2026-05-23', '2026-05-05', 'corporate_event', 'master',
   520, 'rp-bar', 'confirmed', 8, 8,
   'Empresa: TechCorp Brasil. Welcome kit no quarto. Café reforçado às 7h.'),
  ('gb-incentivo-natura', 'hc-demo-01', 'NAT-INC',
   'Incentivo Natura — top sellers',
   '6 quartos pra premiação dos melhores consultores Natura.',
   '2026-07-04', '2026-07-06', '2026-06-15', 'incentive', 'master',
   590, 'rp-bar', 'tentative', 6, 12,
   'Aguardando confirmação até 15/06. Spa incluso na diária.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO group_block_rooms (id, group_block_id, property_id, room_type_id,
  rooms_count, rooms_picked_up, rate_amount)
VALUES
  ('gbr-casa-silva-std', 'gb-casamento-silva', 'hc-demo-01', 'rt-std', 8, 6, 480),
  ('gbr-casa-silva-dlx', 'gb-casamento-silva', 'hc-demo-01', 'rt-dlx', 4, 3, 580),
  ('gbr-tech-std',       'gb-conf-tech',        'hc-demo-01', 'rt-std', 5, 5, 520),
  ('gbr-tech-dlx',       'gb-conf-tech',        'hc-demo-01', 'rt-dlx', 3, 3, 620),
  ('gbr-natura-dlx',     'gb-incentivo-natura', 'hc-demo-01', 'rt-dlx', 4, 0, 590),
  ('gbr-natura-ste',     'gb-incentivo-natura', 'hc-demo-01', 'rt-ste', 2, 0, 890)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 5. LOST & FOUND — itens encontrados em quartos
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO lost_and_found (id, property_id, found_at_room_id, found_location,
  found_at, found_by, category, description, status,
  claimed_at, claimed_by_name, claimed_by_document, notes)
VALUES
  ('lf-001', 'hc-demo-01', 'rm-104', 'mesa de cabeceira',
   '2026-04-28 11:30:00+00', 'st-marcela', 'electronics',
   'Carregador iPhone branco · cabo lightning · 1m', 'found',
   NULL, NULL, NULL, NULL),
  ('lf-002', 'hc-demo-01', 'rm-202', 'gaveta da cômoda',
   '2026-04-25 10:15:00+00', 'st-marcela', 'jewelry',
   'Anel ouro com pedra azul · gravação interna "M&L 2018"', 'claimed',
   '2026-04-26 16:00:00+00', 'Mariana Lima', 'CPF 123.456.789-00',
   'Cliente passou pra retirar no dia seguinte. Conferimos foto + documento.'),
  ('lf-003', 'hc-demo-01', 'rm-105', 'banheiro',
   '2026-04-27 09:00:00+00', 'ana', 'cosmetics',
   'Necessaire couro marrom · perfume Chanel + 2 batons', 'found',
   NULL, NULL, NULL, 'Tentamos contato 3x · sem resposta'),
  ('lf-004', 'hc-demo-01', 'rm-301', 'guarda-roupa',
   '2026-04-22 14:00:00+00', 'st-marcela', 'clothing',
   'Casaco lã preto tamanho M · etiqueta Zara', 'shipped',
   NULL, NULL, NULL, 'Hóspede pediu envio. Correios PAC · enviado dia 24/04.'),
  ('lf-005', 'hc-demo-01', 'rm-103', 'mesa do escritório',
   '2026-04-20 12:00:00+00', 'ana', 'document',
   'Caderno Moleskine preto · anotações em inglês · iniciais "JK" na capa', 'found',
   NULL, NULL, NULL, NULL),
  ('lf-006', 'hc-demo-01', 'rm-204', 'mesa do café da manhã',
   '2026-04-18 09:00:00+00', 'st-roberto', 'medication',
   'Cartela Losartana 50mg · 14 comprimidos restantes', 'disposed',
   NULL, NULL, NULL, 'Política: medicamento descartado após 7 dias sem reclamação. Descartado em 25/04.')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 6. LAUNDRY ORDERS — ordens de lavanderia
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO laundry_orders (id, property_id, kind, room_id, laundry_vendor,
  status, total_pieces, total_amount, charge_to_folio, requested_at,
  collected_at, expected_delivery, delivered_at, requested_by, notes)
VALUES
  ('lo-001', 'hc-demo-01', 'guest', 'rm-202', 'in_house',
   'delivered', 6, 95, true,
   '2026-04-28 08:00:00+00', '2026-04-28 09:30:00+00',
   '2026-04-29 18:00:00+00', '2026-04-29 17:45:00+00',
   'st-marcela', 'Cliente VIP — extra cuidado com tecidos delicados'),
  ('lo-002', 'hc-demo-01', 'linen', NULL, 'in_house',
   'folded', 24, 0, false,
   '2026-04-30 06:00:00+00', '2026-04-30 06:30:00+00',
   NULL, NULL, 'st-marcela', 'Lençóis da torre A · trocas de quartos vazios'),
  ('lo-003', 'hc-demo-01', 'guest', 'rm-301', 'outsourced',
   'washing', 3, 0, true,
   '2026-05-01 09:00:00+00', '2026-05-01 11:00:00+00',
   '2026-05-03 14:00:00+00', NULL,
   'st-roberto', 'Terno + 2 camisas — Lavanderia Excellence (vendor)'),
  ('lo-004', 'hc-demo-01', 'towel', NULL, 'in_house',
   'drying', 32, 0, false,
   '2026-05-02 06:00:00+00', '2026-05-02 06:15:00+00',
   NULL, NULL, 'ana', 'Toalhas de banho · estoque mínimo'),
  ('lo-005', 'hc-demo-01', 'guest', 'rm-105', 'in_house',
   'queued', 0, 0, true,
   '2026-05-02 07:30:00+00', NULL, NULL, NULL,
   'st-marcela', 'Cliente solicitou no app — peças ainda no quarto'),
  ('lo-006', 'hc-demo-01', 'linen', NULL, 'in_house',
   'collected', 18, 0, false,
   '2026-05-02 06:30:00+00', '2026-05-02 07:00:00+00',
   NULL, NULL, 'ana', 'Lençóis torre B'),
  ('lo-007', 'hc-demo-01', 'guest', 'rm-104', 'in_house',
   'delivered', 4, 60, true,
   '2026-04-25 10:00:00+00', '2026-04-25 10:30:00+00',
   '2026-04-26 16:00:00+00', '2026-04-26 15:50:00+00',
   'st-marcela', NULL),
  ('lo-008', 'hc-demo-01', 'guest', 'rm-203', 'in_house',
   'cancelled', 0, 0, true,
   '2026-04-26 14:00:00+00', NULL, NULL, NULL,
   'st-roberto', 'Hóspede cancelou — fez check-out antes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO laundry_items (id, laundry_order_id, property_id, description,
  quantity, unit_price, total_price)
VALUES
  ('li-001-1', 'lo-001', 'hc-demo-01', 'Camisa social', 2, 15, 30),
  ('li-001-2', 'lo-001', 'hc-demo-01', 'Calça social',  2, 18, 36),
  ('li-001-3', 'lo-001', 'hc-demo-01', 'Lenço de seda', 1, 12, 12),
  ('li-001-4', 'lo-001', 'hc-demo-01', 'Vestido',       1, 17, 17),
  ('li-003-1', 'lo-003', 'hc-demo-01', 'Terno completo · grafite', 1, 80, 80),
  ('li-003-2', 'lo-003', 'hc-demo-01', 'Camisa branca',            2, 18, 36),
  ('li-007-1', 'lo-007', 'hc-demo-01', 'Camiseta', 3, 12, 36),
  ('li-007-2', 'lo-007', 'hc-demo-01', 'Jaqueta',  1, 24, 24)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 7. PROMO CODES
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO promo_codes (id, property_id, code, name, description,
  discount_type, discount_value, valid_from, valid_to, max_uses,
  current_uses, min_total_amount, min_nights, applicable_rate_plan_ids,
  applicable_channels, active)
VALUES
  ('pc-bemvindo10', 'hc-demo-01', 'BEMVINDO10', 'Boas-vindas 10%',
   'Desconto pra primeira reserva direta — 10% off',
   'percent', 10, '2026-01-01', '2026-12-31', 500, 47,
   400, 1, ARRAY['rp-bar'], ARRAY['direct'], true),
  ('pc-fim-semana15', 'hc-demo-01', 'FIMSEMANA15', 'Fim de semana — 15% off',
   'Aplicável em sex/sáb/dom · mín 2 noites',
   'percent', 15, '2026-04-01', '2026-09-30', 200, 23,
   600, 2, ARRAY['rp-bar'], ARRAY['direct','google_hotels'], true),
  ('pc-corporate20', 'hc-demo-01', 'CORP20', 'Corporate · 20% off',
   'Para clientes corporate sem contrato · só uso direto pelo gerente',
   'percent', 20, '2026-01-01', '2026-12-31', NULL, 8,
   1000, 1, ARRAY['rp-bar','rp-nrf'], ARRAY['direct'], true),
  ('pc-flash50', 'hc-demo-01', 'FLASH50', 'Flash Sale · R$50 off',
   'Última hora — uso único por hóspede · só restantes deste mês',
   'fixed', 50, '2026-05-01', '2026-05-31', 100, 12,
   300, 1, ARRAY['rp-bar'], ARRAY['direct'], true),
  ('pc-aniversario', 'hc-demo-01', 'ANIVERSARIO', 'Aniversário · 25% off',
   'Para hóspedes com aniversário no mês — uso único',
   'percent', 25, '2026-01-01', '2026-12-31', NULL, 4,
   0, 1, ARRAY['rp-bar'], ARRAY['direct'], true)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 8. PACKAGE DEALS — pacotes
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO package_deals (id, property_id, code, name, description,
  min_nights, max_nights, discount_type, discount_value,
  includes_breakfast, includes_parking, includes_late_checkout,
  valid_from, valid_to, applicable_rate_plan_ids, auto_apply, active)
VALUES
  ('pkg-romantico', 'hc-demo-01', 'ROMANTICO',
   'Pacote Romântico',
   'Para casais — café no quarto, garrafa de vinho, late check-out grátis até 14h. Mín 2 noites.',
   2, 4, 'percent', 12,
   true, true, true,
   '2026-01-01', '2026-12-31', ARRAY['rp-bar'], false, true),
  ('pkg-fimde', 'hc-demo-01', 'FIM-DE-SEMANA',
   'Fim de semana relax',
   'Sex+sáb+dom com café estendido até 11h e estacionamento incluso.',
   3, 3, 'percent', 18,
   true, true, false,
   '2026-04-01', '2026-12-31', ARRAY['rp-bar'], true, true),
  ('pkg-business', 'hc-demo-01', 'BUSINESS-3',
   'Business 3+ noites',
   'Estadias corporate de 3+ noites · early check-in e wifi premium grátis.',
   3, NULL, 'percent', 8,
   true, false, false,
   '2026-01-01', '2026-12-31', ARRAY['rp-bar'], true, true),
  ('pkg-luademel', 'hc-demo-01', 'LUA-DE-MEL',
   'Lua de mel · 4 noites',
   '4 noites na suíte com champagne, pétalas de rosa, jantar a la carte.',
   4, 7, 'fixed', 350,
   true, true, true,
   '2026-01-01', '2026-12-31', ARRAY['rp-bar'], false, true)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 9. WAITLIST — lista de espera
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO reservation_waitlist (id, property_id, contact_name, contact_phone,
  contact_email, room_type_id, check_in_date, check_out_date, adults, children,
  notes, source_channel, priority, status, expires_at)
VALUES
  ('wl-001', 'hc-demo-01', 'Patrícia Almeida', '(11) 99876-5432',
   'patricia.almeida@gmail.com', 'rt-ste',
   '2026-06-12', '2026-06-14', 2, 0,
   'Aniversário de casamento. Pagaria diferença pra suíte com vista.',
   'direct', 'high', 'waiting', '2026-05-25 23:59:00+00'),
  ('wl-002', 'hc-demo-01', 'Bruno Cardoso', '(21) 98765-4321',
   'bruno.cardoso@empresa.com.br', 'rt-dlx',
   '2026-05-15', '2026-05-17', 2, 1,
   'Tem flexibilidade — qualquer Deluxe disponível serve',
   'phone', 'normal', 'waiting', '2026-05-10 23:59:00+00'),
  ('wl-003', 'hc-demo-01', 'Yumi Tanaka', '(11) 91234-5678',
   'yumi.tanaka@example.com', 'rt-std',
   '2026-05-09', '2026-05-11', 1, 0,
   'Cliente recorrente. Sempre fica no 2º andar.',
   'whatsapp', 'high', 'waiting', '2026-05-05 23:59:00+00'),
  ('wl-004', 'hc-demo-01', 'Sergio Pinto',  '(31) 97654-3210',
   NULL, 'rt-dlx',
   '2026-04-28', '2026-04-30', 2, 0,
   NULL, 'phone', 'normal', 'expired', '2026-04-25 23:59:00+00'),
  ('wl-005', 'hc-demo-01', 'Eduarda Cunha', '(85) 99988-7766',
   'eduarda.cunha@hotmail.com', 'rt-ste',
   '2026-08-01', '2026-08-05', 2, 2,
   'Família com crianças pequenas. Suíte familiar com berço.',
   'direct', 'normal', 'waiting', '2026-07-15 23:59:00+00')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 10. PRE-CHECKINS — dados que hóspedes preencheram antes de chegar
-- ═══════════════════════════════════════════════════════════════════
-- Cria token primeiro (FK), depois pre_checkin_data referenciando o token
DO $$
DECLARE
  rec record;
  v_token text;
  v_count integer := 0;
BEGIN
  FOR rec IN
    SELECT r.id AS reservation_id, ri.check_in_date,
           r.primary_guest_id, g.full_name, g.email, g.phone,
           g.document_type, g.document_number
    FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    LEFT JOIN hotel_guests g  ON g.id = r.primary_guest_id
    WHERE r.property_id = 'hc-demo-01'
      AND r.status IN ('confirmed', 'tentative')
      AND ri.check_in_date >= CURRENT_DATE
      AND ri.check_in_date <= CURRENT_DATE + 14
    LIMIT 4
  LOOP
    v_token := 'tok_seed_' || substr(md5(rec.reservation_id), 1, 24);

    -- Cria token (FK do pre_checkin_data)
    INSERT INTO reservation_checkin_tokens (
      token, reservation_id, property_id, guest_id, expires_at, created_at
    ) VALUES (
      v_token, rec.reservation_id, 'hc-demo-01', rec.primary_guest_id,
      rec.check_in_date + 1, now() - interval '2 days'
    ) ON CONFLICT (token) DO NOTHING;

    -- Cria pre_checkin_data
    INSERT INTO reservation_pre_checkin_data (
      id, reservation_id, property_id, token,
      full_name, document_type, document_number, document_country,
      date_of_birth, nationality, email, phone, city, state, country,
      arrival_time_estimate, travel_purpose, travel_origin_city,
      status, submitted_at, terms_accepted_at, privacy_accepted_at,
      marketing_opt_in,
      approved_at, approved_by
    ) VALUES (
      'pck-' || substr(md5(rec.reservation_id), 1, 16),
      rec.reservation_id, 'hc-demo-01', v_token,
      COALESCE(rec.full_name, 'Hóspede'),
      COALESCE(rec.document_type, 'cpf'), rec.document_number, 'BR',
      '1985-04-12'::date, 'BR', rec.email, rec.phone,
      'São Paulo', 'SP', 'BR',
      '15:30', 'lazer', 'São Paulo',
      CASE WHEN v_count < 2 THEN 'approved' ELSE 'submitted' END,
      now() - interval '2 days',
      now() - interval '2 days',
      now() - interval '2 days',
      false,
      CASE WHEN v_count < 2 THEN now() - interval '1 day' ELSE NULL END,
      CASE WHEN v_count < 2 THEN 'st-roberto' ELSE NULL END
    ) ON CONFLICT (id) DO NOTHING;

    v_count := v_count + 1;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- 11. RATE SUGGESTION LOG — histórico de yield (sugestões aceitas/rejeitadas)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO rate_suggestion_log (id, property_id, rate_date, room_type_id,
  previous_price, suggested_price, applied_price, decision, reason,
  occupancy_pct, pickup_d7, decided_at, created_at)
VALUES
  ('rsl-seed-1', 'hc-demo-01', CURRENT_DATE - 2, 'rt-dlx',
   580, 696, 696, 'applied', 'lotado_subir_forte',
   92.0, 4, now() - interval '2 days', now() - interval '2 days'),
  ('rsl-seed-2', 'hc-demo-01', CURRENT_DATE - 3, 'rt-std',
   399, 478.8, 478.8, 'applied', 'alta_janela_longa',
   85.0, 3, now() - interval '3 days', now() - interval '3 days'),
  ('rsl-seed-3', 'hc-demo-01', CURRENT_DATE - 5, 'rt-ste',
   890, 1068, NULL, 'rejected', 'pickup_acelerando',
   60.0, 3, now() - interval '5 days', now() - interval '5 days'),
  ('rsl-seed-4', 'hc-demo-01', CURRENT_DATE - 7, 'rt-std',
   399, 339.15, 339.15, 'applied', 'last_minute_baixo',
   25.0, 0, now() - interval '7 days', now() - interval '7 days'),
  ('rsl-seed-5', 'hc-demo-01', CURRENT_DATE - 10, 'rt-dlx',
   580, 522, 522, 'applied', 'pickup_lento',
   45.0, 1, now() - interval '10 days', now() - interval '10 days'),
  ('rsl-seed-6', 'hc-demo-01', CURRENT_DATE - 12, 'rt-dlx',
   580, 649.6, NULL, 'rejected', 'alta_janela_media',
   72.0, 2, now() - interval '12 days', now() - interval '12 days')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 12. COMMUNICATION TEMPLATES — emails/whatsapp prontos pro gerente
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO communication_templates (id, property_id, kind, channel, language,
  subject, body, active)
VALUES
  ('ct-confirm-pt', 'hc-demo-01', 'reservation_confirmed', 'email', 'pt-BR',
   'Sua reserva está confirmada — {{hotel_name}}',
   'Olá {{guest_name}},

Confirmamos sua reserva para {{check_in_date}} → {{check_out_date}}.

Código: {{confirmation_code}}
Quarto: {{room_type}}
Total: {{total_amount}}

Check-in a partir das 15h. Café da manhã das 7h às 10h30.

Qualquer dúvida, é só responder este email.

— Equipe {{hotel_name}}',
   true),
  ('ct-prearrival-pt', 'hc-demo-01', 'pre_arrival', 'whatsapp', 'pt-BR',
   NULL,
   'Oi {{guest_name}}! Aqui é a equipe do {{hotel_name}}.

Sua estadia chega em 2 dias 🎉. Preencheu o pré-check-in? Demora 2 minutos: {{pre_checkin_url}}

Qualquer ajuste, me chama por aqui mesmo.',
   true),
  ('ct-postcheckout-pt', 'hc-demo-01', 'post_checkout', 'email', 'pt-BR',
   'Obrigado pela sua estadia · {{hotel_name}}',
   'Oi {{guest_name}},

Foi um prazer te receber. Esperamos que sua experiência tenha sido marcante.

Se tiver 30 segundos, conta pra gente como foi: {{review_url}}

Para sua próxima estadia, use o cupom *VOLTA10* — 10% off.

Até breve.

— Equipe {{hotel_name}}',
   true),
  ('ct-noshow-pt', 'hc-demo-01', 'no_show_charge', 'email', 'pt-BR',
   'Cobrança no-show · reserva {{confirmation_code}}',
   'Prezado {{guest_name}},

Como não houve check-in até {{cutoff_time}}, conforme política da reserva, foi cobrada multa de {{fee_amount}} ({{fee_pct}}% do total).

Caso ainda queira utilizar a estadia, entre em contato.

Atenciosamente,
{{hotel_name}}',
   true),
  ('ct-birthday-pt', 'hc-demo-01', 'birthday', 'whatsapp', 'pt-BR',
   NULL,
   'Feliz aniversário, {{guest_name}}! 🎂

Pra comemorar, te oferecemos *25% off* na próxima estadia com o código *ANIVERSARIO*.

Te esperamos em breve no {{hotel_name}}.',
   true)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 13. PROTOCOLS — protocolos operacionais
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO protocols (id, property_id, title, category, description,
  steps, tags, priority, last_updated, updated_by, version)
VALUES
  ('pr-checkin-vip', 'hc-demo-01', 'Check-in de hóspede VIP',
   'front_desk',
   'Ritual de boas-vindas para hóspedes classificados como VIP no CRM.',
   '[
     {"order":1,"text":"Receber na porta com champagne ou suco fresco"},
     {"order":2,"text":"Acompanhar até o quarto com bagagem"},
     {"order":3,"text":"Apresentar amenidades e wifi pessoalmente"},
     {"order":4,"text":"Deixar fruteira + chocolate no quarto"},
     {"order":5,"text":"Mensagem WhatsApp 30min depois oferecendo serviços"}
   ]'::jsonb,
   ARRAY['vip','checkin','boas-vindas']::text[],
   'high',
   now() - interval '15 days', 'st-roberto', 1),
  ('pr-emergencia-medica', 'hc-demo-01', 'Emergência médica',
   'safety',
   'O que fazer quando hóspede ou colaborador precisa de socorro médico.',
   '[
     {"order":1,"text":"Ligar imediatamente 192 (SAMU)"},
     {"order":2,"text":"Chamar gerente de plantão"},
     {"order":3,"text":"Liberar elevador de serviço pra equipe médica"},
     {"order":4,"text":"Acompanhar até a chegada do socorro"},
     {"order":5,"text":"Registrar ocorrência no sistema + comunicar família"},
     {"order":6,"text":"NÃO administrar medicamento sem autorização médica"}
   ]'::jsonb,
   ARRAY['emergencia','saude','samu']::text[],
   'critical',
   now() - interval '60 days', 'st-paulo', 2),
  ('pr-incendio', 'hc-demo-01', 'Procedimento contra incêndio',
   'safety',
   'Atendimento à brigada e evacuação dos hóspedes.',
   '[
     {"order":1,"text":"Disparar alarme manual + acionar 193 (Bombeiros)"},
     {"order":2,"text":"Cortar gás central (chave próximo à recepção)"},
     {"order":3,"text":"Iniciar evacuação por escadas — NUNCA usar elevadores"},
     {"order":4,"text":"Ponto de encontro: estacionamento frontal"},
     {"order":5,"text":"Conferir lista de hóspedes presentes vs check-in"},
     {"order":6,"text":"Liberar prédio só após autorização da brigada"}
   ]'::jsonb,
   ARRAY['incendio','emergencia','bombeiros']::text[],
   'critical',
   now() - interval '30 days', 'st-paulo', 3),
  ('pr-overbooking', 'hc-demo-01', 'Walk-the-guest (overbooking)',
   'front_desk',
   'Quando precisamos transferir hóspede confirmado pra outro hotel.',
   '[
     {"order":1,"text":"Chamar gerente IMEDIATAMENTE — nunca decidir sozinho"},
     {"order":2,"text":"Identificar hotel parceiro com vaga (lista no whatsapp)"},
     {"order":3,"text":"Pagar transfer + 1ª noite no parceiro"},
     {"order":4,"text":"Oferecer upgrade gratuito quando voltar pro hotel"},
     {"order":5,"text":"Pedir desculpas pessoalmente + carta escrita"},
     {"order":6,"text":"Registrar incidente — precisamos auditar overbooking"}
   ]'::jsonb,
   ARRAY['overbooking','front-desk','crise']::text[],
   'high',
   now() - interval '45 days', 'st-roberto', 1)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 14. GOVERNMENT SUBMISSIONS — FNRH (cadastro federal de hóspedes)
-- ═══════════════════════════════════════════════════════════════════

WITH some_guests AS (
  SELECT g.id AS guest_id, g.full_name, g.document_number,
         r.id AS reservation_id
  FROM hotel_guests g
  JOIN reservations r ON r.primary_guest_id = g.id AND r.status = 'checked_out'
  WHERE g.property_id = 'hc-demo-01'
  LIMIT 5
)
INSERT INTO government_submissions (id, property_id, guest_id, reservation_id,
  kind, provider, protocol_number, payload, response, status,
  created_at, sent_at, accepted_at)
SELECT
  'gs-fnrh-' || substr(md5(reservation_id), 1, 8),
  'hc-demo-01', guest_id, reservation_id,
  'fnrh', 'mtur_api',
  'FNRH-2026-' || lpad(floor(random() * 99999)::text, 5, '0'),
  jsonb_build_object(
    'guest_name', full_name,
    'document', document_number,
    'reservation', reservation_id
  ),
  jsonb_build_object('accepted', true, 'protocol_received', true),
  'accepted',
  now() - interval '5 days',
  now() - interval '5 days' + interval '2 minutes',
  now() - interval '5 days' + interval '5 minutes'
FROM some_guests
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 15. DOCUMENTS — biblioteca de docs do hotel
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO documents (id, property_id, title, category, description,
  file_name, file_type, file_size, uploaded_at, uploaded_by,
  expires_at, access, tags, starred)
VALUES
  ('doc-001', 'hc-demo-01', 'Alvará de funcionamento 2026',
   'license', 'Alvará da prefeitura · válido até dez/26',
   'alvara-2026.pdf', 'pdf', '420 KB',
   now() - interval '120 days', 'st-roberto',
   '2026-12-31 23:59:59+00', 'manager',
   ARRAY['licenca','prefeitura']::text[], true),
  ('doc-002', 'hc-demo-01', 'AVCB — Auto de Vistoria do Corpo de Bombeiros',
   'license', 'Vistoria 2026 · vence em jul/26 · agendar renovação até maio',
   'avcb-2026.pdf', 'pdf', '1.2 MB',
   now() - interval '180 days', 'st-paulo',
   '2026-07-15 23:59:59+00', 'manager',
   ARRAY['licenca','bombeiros','seguranca']::text[], true),
  ('doc-003', 'hc-demo-01', 'Manual de operação · receção',
   'manual', 'Procedimentos completos da recepção · v3 · revisado abr/26',
   'manual-recepcao-v3.pdf', 'pdf', '3.8 MB',
   now() - interval '20 days', 'st-roberto',
   NULL, 'staff',
   ARRAY['manual','recepcao','sop']::text[], false),
  ('doc-004', 'hc-demo-01', 'Contrato Booking.com 2026',
   'contract', 'Contrato OTA assinado · comissão 15%',
   'contrato-booking-2026.pdf', 'pdf', '850 KB',
   now() - interval '200 days', 'st-roberto',
   '2026-12-31 23:59:59+00', 'manager',
   ARRAY['contrato','ota','booking']::text[], false),
  ('doc-005', 'hc-demo-01', 'Política de privacidade (LGPD)',
   'compliance', 'Documento publicado no site · revisado por advogado',
   'lgpd-politica.pdf', 'pdf', '180 KB',
   now() - interval '90 days', 'st-roberto',
   NULL, 'public',
   ARRAY['lgpd','privacidade','juridico']::text[], false),
  ('doc-006', 'hc-demo-01', 'Cardápio café da manhã',
   'menu', 'Lista atual de itens do buffet — atualizada conforme estação',
   'cardapio-cafe-2026.pdf', 'pdf', '280 KB',
   now() - interval '30 days', 'ana',
   NULL, 'staff',
   ARRAY['cardapio','cafe','f-and-b']::text[], false)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 16. HOUSEKEEPING TASKS — tarefas de governança pra hoje + amanhã
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO housekeeping_tasks (id, property_id, room_id, kind, assigned_to,
  status, priority, scheduled_for, estimated_minutes,
  started_at, completed_at, actual_minutes, notes, created_by)
VALUES
  ('hkt-001', 'hc-demo-01', 'rm-101', 'departure', 'st-marcela',
   'done', 'normal', CURRENT_DATE, 45,
   CURRENT_DATE::timestamptz + interval '8 hours',
   CURRENT_DATE::timestamptz + interval '8 hours 38 minutes',
   38, 'Rápido — hóspede já tinha arrumado tudo', 'st-roberto'),
  ('hkt-002', 'hc-demo-01', 'rm-102', 'departure', 'st-marcela',
   'in_progress', 'normal', CURRENT_DATE, 45,
   CURRENT_DATE::timestamptz + interval '9 hours', NULL, NULL,
   NULL, 'st-roberto'),
  ('hkt-003', 'hc-demo-01', 'rm-104', 'departure', 'ana',
   'pending', 'high', CURRENT_DATE, 45, NULL, NULL, NULL,
   'Cliente vai chegar às 14h — prioridade', 'st-roberto'),
  ('hkt-004', 'hc-demo-01', 'rm-105', 'stayover', 'ana',
   'pending', 'normal', CURRENT_DATE, 25, NULL, NULL, NULL,
   NULL, 'st-roberto'),
  ('hkt-005', 'hc-demo-01', 'rm-202', 'turn_down', 'ana',
   'pending', 'low', CURRENT_DATE, 15, NULL, NULL, NULL,
   'Cliente VIP — chocolate na cama', 'st-roberto'),
  ('hkt-006', 'hc-demo-01', 'rm-203', 'departure', 'st-marcela',
   'done', 'normal', CURRENT_DATE - 1, 45,
   (CURRENT_DATE - 1)::timestamptz + interval '10 hours',
   (CURRENT_DATE - 1)::timestamptz + interval '10 hours 52 minutes',
   52, 'Limpeza pesada — tinha mancha de café no carpete', 'st-roberto'),
  ('hkt-007', 'hc-demo-01', 'rm-301', 'inspection', 'st-paulo',
   'pending', 'normal', CURRENT_DATE + 1, 30, NULL, NULL, NULL,
   'Inspeção mensal · check de manutenção preventiva', 'st-roberto'),
  ('hkt-008', 'hc-demo-01', 'rm-302', 'deep_clean', 'st-marcela',
   'pending', 'low', CURRENT_DATE + 2, 90, NULL, NULL, NULL,
   'Quarto vai ficar vazio dia 04/05 · aproveitar pra limpeza profunda', 'st-roberto')
ON CONFLICT (id) DO NOTHING;

COMMIT;
