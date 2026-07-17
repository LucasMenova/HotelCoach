-- ═══════════════════════════════════════════════════════════════════════
-- Domus Short Stay · Migration 002 — Seed do piloto (SS-0)
-- ═══════════════════════════════════════════════════════════════════════
-- Dados realistas (regra do CLAUDE.md): operador BR, bairros de SP, m²
-- plausíveis, datas relativas a CURRENT_DATE. Idempotente via ids fixos +
-- ON CONFLICT DO NOTHING. NÃO cria auth.users (isso é feito por script de
-- provisionamento fora da migration); memberships ficam prontos pra ligar.

BEGIN;

-- ── Operador (tenant) ──────────────────────────────────────────────────
INSERT INTO operators (id, name, legal_name, cnpj, reservation_source, writeback_target)
VALUES ('op_pilot', 'Operadora Paulista Short Stay', 'Paulista Short Stay Adm. de Imóveis Ltda',
        '48.221.005/0001-33', 'manual', 'noop')
ON CONFLICT (id) DO NOTHING;

-- ── Fundo / dono ───────────────────────────────────────────────────────
INSERT INTO owner_orgs (id, operator_id, name, legal_name, cnpj, contact_email)
VALUES ('own_fund', 'op_pilot', 'Fundo Vila SP', 'Vila SP Fundo de Investimento Imobiliário',
        '52.907.114/0001-08', 'ri@vilaspfii.com.br')
ON CONFLICT (id) DO NOTHING;

-- ── Prédios ────────────────────────────────────────────────────────────
INSERT INTO buildings (id, operator_id, name, address_line, neighborhood, city, state) VALUES
  ('bld_jardins',   'op_pilot', 'Edifício Jardins',   'Rua Oscar Freire, 1200',   'Jardins',        'São Paulo', 'SP'),
  ('bld_pinheiros', 'op_pilot', 'Edifício Pinheiros', 'Rua dos Pinheiros, 540',   'Pinheiros',      'São Paulo', 'SP'),
  ('bld_paulista',  'op_pilot', 'Edifício Paulista',  'Alameda Santos, 800',      'Bela Vista',     'São Paulo', 'SP')
ON CONFLICT (id) DO NOTHING;

-- ── 10 apartamentos (units) ────────────────────────────────────────────
-- Provisiona via a RPC seria o caminho de app; no seed inserimos direto pra
-- garantir os ids fixos + a linha de readiness. Estados variados pra demo.
INSERT INTO units (id, operator_id, owner_org_id, building_id, code, label, unit_type, bedrooms, max_occupancy, sqm, floor) VALUES
  ('unit_jd_1204', 'op_pilot', 'own_fund', 'bld_jardins',   'JD-1204', 'Jardins 1204', 'one_bedroom', 1, 3, 42, '12'),
  ('unit_jd_0805', 'op_pilot', 'own_fund', 'bld_jardins',   'JD-0805', 'Jardins 805',  'studio',      0, 2, 28, '8'),
  ('unit_jd_1501', 'op_pilot', 'own_fund', 'bld_jardins',   'JD-1501', 'Jardins 1501', 'two_bedroom', 2, 4, 68, '15'),
  ('unit_pn_0302', 'op_pilot', 'own_fund', 'bld_pinheiros', 'PN-0302', 'Pinheiros 302','studio',      0, 2, 31, '3'),
  ('unit_pn_0710', 'op_pilot', 'own_fund', 'bld_pinheiros', 'PN-0710', 'Pinheiros 710','one_bedroom', 1, 3, 45, '7'),
  ('unit_pn_1105', 'op_pilot', 'own_fund', 'bld_pinheiros', 'PN-1105', 'Pinheiros 1105','loft',       1, 2, 52, '11'),
  ('unit_pa_0402', 'op_pilot', 'own_fund', 'bld_paulista',  'PA-0402', 'Paulista 402', 'studio',      0, 2, 26, '4'),
  ('unit_pa_0906', 'op_pilot', 'own_fund', 'bld_paulista',  'PA-0906', 'Paulista 906', 'one_bedroom', 1, 3, 44, '9'),
  ('unit_pa_1808', 'op_pilot', 'own_fund', 'bld_paulista',  'PA-1808', 'Paulista 1808','two_bedroom', 2, 4, 72, '18'),
  ('unit_pa_2001', 'op_pilot', 'own_fund', 'bld_paulista',  'PA-2001', 'Paulista 2001','two_bedroom', 2, 5, 85, '20')
ON CONFLICT (id) DO NOTHING;

-- Readiness (estados variados pra demo do SS-3)
INSERT INTO unit_readiness (unit_id, operator_id, state, last_ready_at, blocked_reason) VALUES
  ('unit_jd_1204', 'op_pilot', 'ready',               now(), NULL),
  ('unit_jd_0805', 'op_pilot', 'ready',               now(), NULL),
  ('unit_jd_1501', 'op_pilot', 'cleaning',            NULL,  NULL),
  ('unit_pn_0302', 'op_pilot', 'ready',               now(), NULL),
  ('unit_pn_0710', 'op_pilot', 'dirty',               NULL,  NULL),
  ('unit_pn_1105', 'op_pilot', 'inspection',          NULL,  NULL),
  ('unit_pa_0402', 'op_pilot', 'ready',               now(), NULL),
  ('unit_pa_0906', 'op_pilot', 'blocked_maintenance', NULL,  'Ar-condicionado sem gás — aguardando técnico'),
  ('unit_pa_1808', 'op_pilot', 'cleaning',            NULL,  NULL),
  ('unit_pa_2001', 'op_pilot', 'ready',               now(), NULL)
ON CONFLICT (unit_id) DO NOTHING;

-- ── External refs (mapa listing→unit; mock pro futuro StaysAdapter) ─────
INSERT INTO external_refs (id, operator_id, unit_id, source, external_listing_id, external_label) VALUES
  ('xref_jd1204', 'op_pilot', 'unit_jd_1204', 'stays', 'LST-100204', 'Jardins 1BR · Oscar Freire'),
  ('xref_jd0805', 'op_pilot', 'unit_jd_0805', 'stays', 'LST-100805', 'Jardins Studio'),
  ('xref_pn0710', 'op_pilot', 'unit_pn_0710', 'stays', 'LST-200710', 'Pinheiros 1BR'),
  ('xref_pa1808', 'op_pilot', 'unit_pa_1808', 'stays', 'LST-301808', 'Paulista 2BR'),
  ('xref_pa2001', 'op_pilot', 'unit_pa_2001', 'stays', 'LST-302001', 'Paulista 2BR Alto')
ON CONFLICT (source, external_listing_id) DO NOTHING;

-- ── Stays de exemplo (datas relativas a CURRENT_DATE) ──────────────────
-- Mix: já saíram (checked_out), saindo hoje, e chegadas futuras (pra o
-- SS-2 amarrar due_at do turnover no próximo check_in).
INSERT INTO stays (id, operator_id, unit_id, source, external_id, idempotency_key,
                   guest_name, guest_ref, check_in, check_out, status, checked_out_at) VALUES
  ('stay_001', 'op_pilot', 'unit_pn_0710', 'stays', 'RES-55001', 'stays:RES-55001',
   'Marina Costa', 'marina.costa@email.com', CURRENT_DATE - 4, CURRENT_DATE, 'checked_in', NULL),
  ('stay_002', 'op_pilot', 'unit_jd_1501', 'stays', 'RES-55002', 'stays:RES-55002',
   'Rafael Menezes', 'rafael.m@email.com', CURRENT_DATE - 2, CURRENT_DATE, 'checked_in', NULL),
  ('stay_003', 'op_pilot', 'unit_pa_1808', 'manual', NULL, 'manual:unit_pa_1808:' || (CURRENT_DATE - 6)::text,
   'Juliana Prado', 'ju.prado@email.com', CURRENT_DATE - 6, CURRENT_DATE - 3, 'checked_out', now() - interval '3 days'),
  ('stay_004', 'op_pilot', 'unit_jd_1204', 'stays', 'RES-55004', 'stays:RES-55004',
   'Thiago Barros', 'thiago.barros@email.com', CURRENT_DATE + 1, CURRENT_DATE + 4, 'booked', NULL),
  ('stay_005', 'op_pilot', 'unit_pn_0710', 'stays', 'RES-55005', 'stays:RES-55005',
   'Camila Ferreira', 'camila.f@email.com', CURRENT_DATE + 1, CURRENT_DATE + 3, 'booked', NULL),
  ('stay_006', 'op_pilot', 'unit_pa_2001', 'stays', 'RES-55006', 'stays:RES-55006',
   'Eduardo Lima', 'edu.lima@email.com', CURRENT_DATE + 2, CURRENT_DATE + 6, 'booked', NULL)
ON CONFLICT (idempotency_key) DO NOTHING;

-- Evento de fundação (marca o seed no bus)
INSERT INTO event_log (operator_id, event_type, entity_type, entity_id, payload)
VALUES ('op_pilot', 'operator.seeded', 'operator', 'op_pilot',
        jsonb_build_object('units', 10, 'buildings', 3, 'stays', 6));

COMMIT;
