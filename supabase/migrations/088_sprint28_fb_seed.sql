-- Migration 088: Sprint 28 — F&B seed (Lume + Mirante para hc-demo-01).
--
-- Seeds outlets, mesas, cardápio BR boutique, garçons (profiles), comandas demo.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Outlets — Lume (restaurante) + Mirante (bar)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO fb_outlets (id, property_id, name, kind, description, opens_at, closes_at, service_charge_pct)
VALUES
  ('fb-out-lume', 'hc-demo-01', 'Lume',
   'restaurant', 'Restaurante autoral com cozinha contemporânea brasileira',
   '07:00'::time, '23:00'::time, 10.00),
  ('fb-out-mirante', 'hc-demo-01', 'Mirante',
   'bar', 'Bar do rooftop · drinks autorais e petiscos',
   '17:00'::time, '01:00'::time, 10.00)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 2. Mesas — 12 no Lume, 6 no Mirante
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO fb_tables (id, outlet_id, property_id, number, capacity, location, status)
VALUES
  -- Lume: 12 mesas (4 varanda 2-pax, 6 salão 4-pax, 2 jantar privê 6-pax)
  ('fb-tbl-lume-01', 'fb-out-lume', 'hc-demo-01', '01', 2, 'varanda', 'free'),
  ('fb-tbl-lume-02', 'fb-out-lume', 'hc-demo-01', '02', 2, 'varanda', 'free'),
  ('fb-tbl-lume-03', 'fb-out-lume', 'hc-demo-01', '03', 2, 'varanda', 'free'),
  ('fb-tbl-lume-04', 'fb-out-lume', 'hc-demo-01', '04', 2, 'varanda', 'free'),
  ('fb-tbl-lume-05', 'fb-out-lume', 'hc-demo-01', '05', 4, 'salão', 'free'),
  ('fb-tbl-lume-06', 'fb-out-lume', 'hc-demo-01', '06', 4, 'salão', 'free'),
  ('fb-tbl-lume-07', 'fb-out-lume', 'hc-demo-01', '07', 4, 'salão', 'free'),
  ('fb-tbl-lume-08', 'fb-out-lume', 'hc-demo-01', '08', 4, 'salão', 'free'),
  ('fb-tbl-lume-09', 'fb-out-lume', 'hc-demo-01', '09', 4, 'salão', 'free'),
  ('fb-tbl-lume-10', 'fb-out-lume', 'hc-demo-01', '10', 4, 'salão', 'free'),
  ('fb-tbl-lume-11', 'fb-out-lume', 'hc-demo-01', '11', 6, 'privê', 'free'),
  ('fb-tbl-lume-12', 'fb-out-lume', 'hc-demo-01', '12', 6, 'privê', 'free'),
  -- Mirante: 6 mesas (4 lounge 2-pax, 2 sofá 4-pax)
  ('fb-tbl-mira-01', 'fb-out-mirante', 'hc-demo-01', '01', 2, 'lounge', 'free'),
  ('fb-tbl-mira-02', 'fb-out-mirante', 'hc-demo-01', '02', 2, 'lounge', 'free'),
  ('fb-tbl-mira-03', 'fb-out-mirante', 'hc-demo-01', '03', 2, 'lounge', 'free'),
  ('fb-tbl-mira-04', 'fb-out-mirante', 'hc-demo-01', '04', 2, 'lounge', 'free'),
  ('fb-tbl-mira-05', 'fb-out-mirante', 'hc-demo-01', '05', 4, 'sofá', 'free'),
  ('fb-tbl-mira-06', 'fb-out-mirante', 'hc-demo-01', '06', 4, 'sofá', 'free')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 3. Categorias do cardápio
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO fb_categories (id, outlet_id, property_id, name, sort_order, kind)
VALUES
  -- Lume
  ('fb-cat-lume-entrada',    'fb-out-lume', 'hc-demo-01', 'Entradas',     1, 'food'),
  ('fb-cat-lume-principal',  'fb-out-lume', 'hc-demo-01', 'Pratos principais', 2, 'food'),
  ('fb-cat-lume-sobremesa',  'fb-out-lume', 'hc-demo-01', 'Sobremesas',   3, 'dessert'),
  ('fb-cat-lume-vinho',      'fb-out-lume', 'hc-demo-01', 'Vinhos',       4, 'wine'),
  -- Mirante
  ('fb-cat-mira-petisco',    'fb-out-mirante', 'hc-demo-01', 'Petiscos',  1, 'food'),
  ('fb-cat-mira-drink',      'fb-out-mirante', 'hc-demo-01', 'Drinks autorais', 2, 'cocktail'),
  ('fb-cat-mira-cerveja',    'fb-out-mirante', 'hc-demo-01', 'Cervejas',  3, 'beer'),
  ('fb-cat-mira-vinho',      'fb-out-mirante', 'hc-demo-01', 'Vinhos em taça', 4, 'wine')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 4. Itens do cardápio — Lume (~22 itens)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO fb_menu_items (id, outlet_id, category_id, property_id, name, description, price, cost, prep_minutes, station, allergens, is_signature, sort_order)
VALUES
  -- Entradas
  ('fb-itm-lume-burrata', 'fb-out-lume', 'fb-cat-lume-entrada', 'hc-demo-01',
   'Burrata com mel trufado', 'Burrata pugliese 250g, mel trufado siciliano, rúcula, pão da casa', 78.00, 22.00,
   10, 'cold_kitchen', ARRAY['lactose','gluten']::text[], true, 1),
  ('fb-itm-lume-carpaccio', 'fb-out-lume', 'fb-cat-lume-entrada', 'hc-demo-01',
   'Carpaccio de polvo', 'Polvo cozido em baixa temperatura, batata roxa, alcaparras, pesto de manjericão', 92.00, 28.00,
   12, 'cold_kitchen', ARRAY['shellfish']::text[], false, 2),
  ('fb-itm-lume-tartar', 'fb-out-lume', 'fb-cat-lume-entrada', 'hc-demo-01',
   'Tartar de atum', 'Atum bluefin, abacate, gengibre, shoyu, tostas crocantes', 88.00, 30.00,
   10, 'cold_kitchen', ARRAY['fish','soy','gluten']::text[], false, 3),
  ('fb-itm-lume-croqueta', 'fb-out-lume', 'fb-cat-lume-entrada', 'hc-demo-01',
   'Croquetas de bacalhau', '6 unidades, alioli de açafrão', 56.00, 14.00,
   12, 'kitchen', ARRAY['fish','egg','gluten']::text[], false, 4),
  ('fb-itm-lume-tabua', 'fb-out-lume', 'fb-cat-lume-entrada', 'hc-demo-01',
   'Tábua de queijos artesanais', 'Seleção de 5 queijos brasileiros, geléia, frutas, pães', 96.00, 32.00,
   8, 'cold_kitchen', ARRAY['lactose','gluten']::text[], false, 5),
  -- Principais
  ('fb-itm-lume-risoto', 'fb-out-lume', 'fb-cat-lume-principal', 'hc-demo-01',
   'Risoto de funghi', 'Arroz arbóreo, mix de funghi secchi, parmesão 24 meses, redução de balsâmico', 98.00, 28.00,
   25, 'kitchen', ARRAY['lactose']::text[], true, 1),
  ('fb-itm-lume-bacalhau', 'fb-out-lume', 'fb-cat-lume-principal', 'hc-demo-01',
   'Bacalhau confitado', 'Bacalhau norueguês, batatas ao murro, brócolis assado, azeitonas pretas', 142.00, 48.00,
   30, 'kitchen', ARRAY['fish']::text[], true, 2),
  ('fb-itm-lume-anchio', 'fb-out-lume', 'fb-cat-lume-principal', 'hc-demo-01',
   'Bife ancho 350g', 'Carne maturada 30 dias, batata gratinada, manteiga de ervas', 168.00, 62.00,
   25, 'kitchen', ARRAY['lactose']::text[], false, 3),
  ('fb-itm-lume-linguini', 'fb-out-lume', 'fb-cat-lume-principal', 'hc-demo-01',
   'Linguini ao vongole', 'Massa fresca, vongoles, vinho branco, pimenta calabresa', 118.00, 36.00,
   20, 'kitchen', ARRAY['shellfish','gluten']::text[], false, 4),
  ('fb-itm-lume-polvo', 'fb-out-lume', 'fb-cat-lume-principal', 'hc-demo-01',
   'Polvo grelhado', 'Polvo confitado, purê de grão de bico, chimichurri', 138.00, 52.00,
   28, 'kitchen', ARRAY['shellfish']::text[], false, 5),
  ('fb-itm-lume-niquel', 'fb-out-lume', 'fb-cat-lume-principal', 'hc-demo-01',
   'Robalo do dia', 'Filé de robalo grelhado, legumes da estação, molho de manteiga noisette', 128.00, 42.00,
   22, 'kitchen', ARRAY['fish','lactose']::text[], false, 6),
  -- Sobremesas
  ('fb-itm-lume-tiramisu', 'fb-out-lume', 'fb-cat-lume-sobremesa', 'hc-demo-01',
   'Tiramisù', 'Mascarpone, café espresso, cacau amaro', 38.00, 9.00,
   5, 'pastry', ARRAY['lactose','egg','gluten']::text[], false, 1),
  ('fb-itm-lume-petit', 'fb-out-lume', 'fb-cat-lume-sobremesa', 'hc-demo-01',
   'Petit gâteau de chocolate', 'Bolinho quente de chocolate 70%, sorvete de creme', 42.00, 11.00,
   12, 'pastry', ARRAY['lactose','egg','gluten']::text[], true, 2),
  ('fb-itm-lume-sorvete', 'fb-out-lume', 'fb-cat-lume-sobremesa', 'hc-demo-01',
   'Sorvete artesanal · 3 sabores', 'Seleção rotativa do dia', 32.00, 8.00,
   3, 'pastry', ARRAY['lactose','egg']::text[], false, 3),
  ('fb-itm-lume-cheesecake', 'fb-out-lume', 'fb-cat-lume-sobremesa', 'hc-demo-01',
   'Cheesecake de frutas vermelhas', 'Base crocante, recheio cremoso, calda de frutas', 36.00, 9.00,
   5, 'pastry', ARRAY['lactose','gluten']::text[], false, 4),
  -- Vinhos
  ('fb-itm-lume-malbec', 'fb-out-lume', 'fb-cat-lume-vinho', 'hc-demo-01',
   'Malbec Catena Alta 2021', 'Argentina · Mendoza · garrafa 750ml', 380.00, 145.00,
   3, 'wine_cellar', ARRAY[]::text[], false, 1),
  ('fb-itm-lume-sauvignon', 'fb-out-lume', 'fb-cat-lume-vinho', 'hc-demo-01',
   'Sauvignon Blanc Cloudy Bay 2022', 'Nova Zelândia · Marlborough · garrafa 750ml', 420.00, 165.00,
   3, 'wine_cellar', ARRAY[]::text[], false, 2),
  ('fb-itm-lume-veuve', 'fb-out-lume', 'fb-cat-lume-vinho', 'hc-demo-01',
   'Champagne Veuve Clicquot Brut', 'França · Champagne · garrafa 750ml', 680.00, 280.00,
   3, 'wine_cellar', ARRAY[]::text[], true, 3),
  ('fb-itm-lume-tinto-port', 'fb-out-lume', 'fb-cat-lume-vinho', 'hc-demo-01',
   'Tinto Quinta do Crasto 2020', 'Portugal · Douro · garrafa 750ml', 320.00, 120.00,
   3, 'wine_cellar', ARRAY[]::text[], false, 4)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 5. Itens do cardápio — Mirante (~13 itens)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO fb_menu_items (id, outlet_id, category_id, property_id, name, description, price, cost, prep_minutes, station, allergens, is_signature, sort_order)
VALUES
  -- Petiscos
  ('fb-itm-mira-pastel', 'fb-out-mirante', 'fb-cat-mira-petisco', 'hc-demo-01',
   'Pastel de queijo · 6 un', 'Massa caseira, queijo coalho, melado de cana', 38.00, 8.00,
   10, 'kitchen', ARRAY['lactose','gluten','egg']::text[], false, 1),
  ('fb-itm-mira-bolinho', 'fb-out-mirante', 'fb-cat-mira-petisco', 'hc-demo-01',
   'Bolinho de bacalhau · 8 un', 'Receita portuguesa tradicional', 52.00, 12.00,
   12, 'kitchen', ARRAY['fish','egg','gluten']::text[], false, 2),
  ('fb-itm-mira-tabua', 'fb-out-mirante', 'fb-cat-mira-petisco', 'hc-demo-01',
   'Tábua de frios', 'Presunto cru, salame, queijos, geléias', 78.00, 24.00,
   8, 'cold_kitchen', ARRAY['lactose']::text[], false, 3),
  ('fb-itm-mira-batata', 'fb-out-mirante', 'fb-cat-mira-petisco', 'hc-demo-01',
   'Batata rústica', 'Com alecrim e alioli', 28.00, 6.00,
   12, 'kitchen', ARRAY['egg']::text[], false, 4),
  -- Drinks autorais
  ('fb-itm-mira-negroni', 'fb-out-mirante', 'fb-cat-mira-drink', 'hc-demo-01',
   'Negroni', 'Gin, Campari, vermute rosso, casca de laranja', 42.00, 11.00,
   4, 'bar', ARRAY[]::text[], false, 1),
  ('fb-itm-mira-old', 'fb-out-mirante', 'fb-cat-mira-drink', 'hc-demo-01',
   'Old Fashioned', 'Bourbon, açúcar, angostura, casca de laranja', 48.00, 14.00,
   4, 'bar', ARRAY[]::text[], false, 2),
  ('fb-itm-mira-margarita', 'fb-out-mirante', 'fb-cat-mira-drink', 'hc-demo-01',
   'Margarita', 'Tequila, Cointreau, limão, sal', 38.00, 10.00,
   3, 'bar', ARRAY[]::text[], false, 3),
  ('fb-itm-mira-mojito', 'fb-out-mirante', 'fb-cat-mira-drink', 'hc-demo-01',
   'Mojito cubano', 'Rum branco, hortelã, limão, açúcar, soda', 36.00, 8.00,
   4, 'bar', ARRAY[]::text[], false, 4),
  ('fb-itm-mira-caipi', 'fb-out-mirante', 'fb-cat-mira-drink', 'hc-demo-01',
   'Caipirinha de lima', 'Cachaça artesanal, lima, açúcar mascavo', 32.00, 7.00,
   3, 'bar', ARRAY[]::text[], true, 5),
  ('fb-itm-mira-aperol', 'fb-out-mirante', 'fb-cat-mira-drink', 'hc-demo-01',
   'Aperol Spritz', 'Aperol, prosecco, soda, casca de laranja', 38.00, 10.00,
   3, 'bar', ARRAY[]::text[], false, 6),
  -- Cervejas
  ('fb-itm-mira-heineken', 'fb-out-mirante', 'fb-cat-mira-cerveja', 'hc-demo-01',
   'Heineken Long Neck 330ml', 'Lager holandesa', 18.00, 5.00,
   1, 'bar', ARRAY['gluten']::text[], false, 1),
  ('fb-itm-mira-ipa', 'fb-out-mirante', 'fb-cat-mira-cerveja', 'hc-demo-01',
   'IPA Colorado Indica 600ml', 'Cerveja artesanal brasileira', 32.00, 11.00,
   1, 'bar', ARRAY['gluten']::text[], false, 2),
  ('fb-itm-mira-estrella', 'fb-out-mirante', 'fb-cat-mira-cerveja', 'hc-demo-01',
   'Estrella Galicia 330ml', 'Lager espanhola', 22.00, 7.00,
   1, 'bar', ARRAY['gluten']::text[], false, 3),
  -- Vinhos em taça
  ('fb-itm-mira-tinto-tac', 'fb-out-mirante', 'fb-cat-mira-vinho', 'hc-demo-01',
   'Tinto da casa · taça', 'Cabernet Sauvignon chileno · 150ml', 32.00, 10.00,
   2, 'bar', ARRAY[]::text[], false, 1),
  ('fb-itm-mira-branco-tac', 'fb-out-mirante', 'fb-cat-mira-vinho', 'hc-demo-01',
   'Branco da casa · taça', 'Chardonnay argentino · 150ml', 32.00, 10.00,
   2, 'bar', ARRAY[]::text[], false, 2),
  ('fb-itm-mira-prosecco', 'fb-out-mirante', 'fb-cat-mira-vinho', 'hc-demo-01',
   'Prosecco · taça', 'Italiano · 150ml', 38.00, 13.00,
   2, 'bar', ARRAY[]::text[], false, 3)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 6. Garçons / Bartender — profiles novos
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO profiles (id, name, email, role, staff_role, active, property_id)
VALUES
  ('pf-fb-rafael', 'Rafael Costa',  'rafael.fb@hotelcoach.dev',  'staff', 'waiter',     true, 'hc-demo-01'),
  ('pf-fb-clara',  'Clara Mendes',  'clara.fb@hotelcoach.dev',   'staff', 'waiter',     true, 'hc-demo-01'),
  ('pf-fb-tiago',  'Tiago Almeida', 'tiago.fb@hotelcoach.dev',   'staff', 'bartender',  true, 'hc-demo-01')
ON CONFLICT (id) DO NOTHING;

INSERT INTO staff_members (id, property_id, on_duty)
VALUES
  ('pf-fb-rafael', 'hc-demo-01', true),
  ('pf-fb-clara',  'hc-demo-01', true),
  ('pf-fb-tiago',  'hc-demo-01', true)
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 7. Comandas demo — 3 abertas + 2 fechadas
-- ═══════════════════════════════════════════════════════════════════

-- Comanda 1: ABERTA, mesa Lume 05, casal, hóspede in-house, ainda sem fechar
INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count, guest_name, status, opened_at, sent_at)
VALUES
  ('fb-ord-demo-001', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-05', 'C0001',
   'pf-fb-rafael', 2, 'Mariana e Pedro', 'sent_to_kitchen',
   now() - interval '45 minutes', now() - interval '40 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total, station, status, special_request, added_by, added_at, served_at)
VALUES
  ('fb-oi-demo-001a', 'fb-ord-demo-001', 'fb-itm-lume-burrata',  'hc-demo-01', 'Burrata com mel trufado', 78.00, 1, 78.00, 'cold_kitchen', 'served',  NULL, 'pf-fb-rafael', now() - interval '40 minutes', now() - interval '30 minutes'),
  ('fb-oi-demo-001b', 'fb-ord-demo-001', 'fb-itm-lume-tartar',   'hc-demo-01', 'Tartar de atum',          88.00, 1, 88.00, 'cold_kitchen', 'served',  NULL, 'pf-fb-rafael', now() - interval '40 minutes', now() - interval '30 minutes'),
  ('fb-oi-demo-001c', 'fb-ord-demo-001', 'fb-itm-lume-anchio',   'hc-demo-01', 'Bife ancho 350g',         168.00, 1, 168.00, 'kitchen',    'preparing', 'ponto: ao ponto', 'pf-fb-rafael', now() - interval '40 minutes', NULL),
  ('fb-oi-demo-001d', 'fb-ord-demo-001', 'fb-itm-lume-risoto',   'hc-demo-01', 'Risoto de funghi',        98.00, 1, 98.00, 'kitchen',     'preparing', NULL, 'pf-fb-rafael', now() - interval '40 minutes', NULL),
  ('fb-oi-demo-001e', 'fb-ord-demo-001', 'fb-itm-lume-malbec',   'hc-demo-01', 'Malbec Catena Alta 2021', 380.00, 1, 380.00, 'wine_cellar', 'served',  NULL, 'pf-fb-rafael', now() - interval '38 minutes', now() - interval '36 minutes')
ON CONFLICT (id) DO NOTHING;

UPDATE fb_tables SET status = 'occupied' WHERE id = 'fb-tbl-lume-05';

-- Comanda 2: ABERTA, mesa Lume 11 (privê), grupo 5, recém-aberta
INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count, guest_name, status, opened_at)
VALUES
  ('fb-ord-demo-002', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-11', 'C0002',
   'pf-fb-clara', 5, 'Família Oliveira', 'open',
   now() - interval '12 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total, station, status, special_request, added_by, added_at)
VALUES
  ('fb-oi-demo-002a', 'fb-ord-demo-002', 'fb-itm-lume-tabua',     'hc-demo-01', 'Tábua de queijos artesanais', 96.00, 2, 192.00, 'cold_kitchen', 'pending', NULL, 'pf-fb-clara', now() - interval '8 minutes'),
  ('fb-oi-demo-002b', 'fb-ord-demo-002', 'fb-itm-lume-croqueta',  'hc-demo-01', 'Croquetas de bacalhau',       56.00, 1, 56.00,  'kitchen',      'pending', NULL, 'pf-fb-clara', now() - interval '8 minutes')
ON CONFLICT (id) DO NOTHING;

UPDATE fb_tables SET status = 'occupied' WHERE id = 'fb-tbl-lume-11';

-- Comanda 3: ABERTA Mirante, drinks
INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count, guest_name, status, opened_at, sent_at)
VALUES
  ('fb-ord-demo-003', 'fb-out-mirante', 'hc-demo-01', 'fb-tbl-mira-05', 'C0001',
   'pf-fb-tiago', 4, 'Casal Silva + amigos', 'served',
   now() - interval '1 hour', now() - interval '55 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total, station, status, special_request, added_by, added_at, served_at)
VALUES
  ('fb-oi-demo-003a', 'fb-ord-demo-003', 'fb-itm-mira-negroni',  'hc-demo-01', 'Negroni',          42.00, 2, 84.00, 'bar', 'served', NULL, 'pf-fb-tiago', now() - interval '55 minutes', now() - interval '50 minutes'),
  ('fb-oi-demo-003b', 'fb-ord-demo-003', 'fb-itm-mira-aperol',   'hc-demo-01', 'Aperol Spritz',    38.00, 2, 76.00, 'bar', 'served', NULL, 'pf-fb-tiago', now() - interval '55 minutes', now() - interval '50 minutes'),
  ('fb-oi-demo-003c', 'fb-ord-demo-003', 'fb-itm-mira-tabua',    'hc-demo-01', 'Tábua de frios',   78.00, 1, 78.00, 'cold_kitchen', 'served', NULL, 'pf-fb-tiago', now() - interval '55 minutes', now() - interval '40 minutes'),
  ('fb-oi-demo-003d', 'fb-ord-demo-003', 'fb-itm-mira-bolinho',  'hc-demo-01', 'Bolinho de bacalhau · 8 un', 52.00, 1, 52.00, 'kitchen', 'served', NULL, 'pf-fb-tiago', now() - interval '55 minutes', now() - interval '45 minutes'),
  ('fb-oi-demo-003e', 'fb-ord-demo-003', 'fb-itm-mira-old',      'hc-demo-01', 'Old Fashioned',    48.00, 1, 48.00, 'bar', 'preparing', NULL, 'pf-fb-tiago', now() - interval '5 minutes', NULL)
ON CONFLICT (id) DO NOTHING;

UPDATE fb_tables SET status = 'occupied' WHERE id = 'fb-tbl-mira-05';

-- Comanda 4: FECHADA hoje, almoço, foi pago no cartão
INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count, guest_name, status, payment_method, opened_at, sent_at, closed_at)
VALUES
  ('fb-ord-demo-004', 'fb-out-lume', 'hc-demo-01', 'fb-tbl-lume-08', 'C0003',
   'pf-fb-rafael', 2, 'Almoço executivo', 'closed', 'card_credit',
   now() - interval '4 hours', now() - interval '3 hours 55 minutes', now() - interval '2 hours 30 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total, station, status, added_by, added_at, served_at)
VALUES
  ('fb-oi-demo-004a', 'fb-ord-demo-004', 'fb-itm-lume-carpaccio', 'hc-demo-01', 'Carpaccio de polvo', 92.00, 1, 92.00, 'cold_kitchen', 'served', 'pf-fb-rafael', now() - interval '3 hours 55 minutes', now() - interval '3 hours 30 minutes'),
  ('fb-oi-demo-004b', 'fb-ord-demo-004', 'fb-itm-lume-linguini',  'hc-demo-01', 'Linguini ao vongole', 118.00, 1, 118.00, 'kitchen', 'served', 'pf-fb-rafael', now() - interval '3 hours 55 minutes', now() - interval '3 hours 25 minutes'),
  ('fb-oi-demo-004c', 'fb-ord-demo-004', 'fb-itm-lume-niquel',    'hc-demo-01', 'Robalo do dia',       128.00, 1, 128.00, 'kitchen', 'served', 'pf-fb-rafael', now() - interval '3 hours 55 minutes', now() - interval '3 hours 25 minutes'),
  ('fb-oi-demo-004d', 'fb-ord-demo-004', 'fb-itm-lume-petit',     'hc-demo-01', 'Petit gâteau de chocolate', 42.00, 2, 84.00, 'pastry', 'served', 'pf-fb-rafael', now() - interval '3 hours', now() - interval '2 hours 50 minutes'),
  ('fb-oi-demo-004e', 'fb-ord-demo-004', 'fb-itm-lume-malbec',    'hc-demo-01', 'Malbec Catena Alta 2021', 380.00, 1, 380.00, 'wine_cellar', 'served', 'pf-fb-rafael', now() - interval '3 hours 55 minutes', now() - interval '3 hours 50 minutes')
ON CONFLICT (id) DO NOTHING;

-- Comanda 5: FECHADA ontem (charge_to_room — hóspede in-house)
INSERT INTO fb_orders (id, outlet_id, property_id, table_id, number, server_id, guests_count, guest_name, status, payment_method, opened_at, sent_at, closed_at)
VALUES
  ('fb-ord-demo-005', 'fb-out-mirante', 'hc-demo-01', 'fb-tbl-mira-02', 'C0002',
   'pf-fb-tiago', 2, 'Hóspede 502', 'closed', 'charge_to_room',
   now() - interval '1 day' - interval '3 hours', now() - interval '1 day' - interval '2 hours 55 minutes', now() - interval '1 day' - interval '1 hour')
ON CONFLICT (id) DO NOTHING;

INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total, station, status, added_by, added_at, served_at)
VALUES
  ('fb-oi-demo-005a', 'fb-ord-demo-005', 'fb-itm-mira-mojito',   'hc-demo-01', 'Mojito cubano',       36.00, 2, 72.00, 'bar', 'served', 'pf-fb-tiago', now() - interval '1 day' - interval '2 hours 55 minutes', now() - interval '1 day' - interval '2 hours 50 minutes'),
  ('fb-oi-demo-005b', 'fb-ord-demo-005', 'fb-itm-mira-pastel',   'hc-demo-01', 'Pastel de queijo · 6 un', 38.00, 1, 38.00, 'kitchen', 'served', 'pf-fb-tiago', now() - interval '1 day' - interval '2 hours 55 minutes', now() - interval '1 day' - interval '2 hours 40 minutes'),
  ('fb-oi-demo-005c', 'fb-ord-demo-005', 'fb-itm-mira-batata',   'hc-demo-01', 'Batata rústica',      28.00, 1, 28.00, 'kitchen', 'served', 'pf-fb-tiago', now() - interval '1 day' - interval '2 hours 55 minutes', now() - interval '1 day' - interval '2 hours 40 minutes')
ON CONFLICT (id) DO NOTHING;

-- Recalcula totais (trigger faz isso, mas garantimos)
SELECT fb_recalc_order_totals(id) FROM fb_orders WHERE id LIKE 'fb-ord-demo-%';

COMMIT;
