-- Fixtures LOCAIS do security-check (scripts/db-local/security-check.sh).
-- NÃO é migration e não roda em produção. Idempotente. Não segue o padrão
-- before-NNN.sql, então check-migrations.sh não aplica sozinho.
--
-- Personas (auth.uid):
--   lucas    07e6b10e-…a1  manager de hc-demo-01, profiles.is_admin = true (fixture 069)
--   staff01  aaaaaaaa-…01  staff de hc-demo-01
--   mgr02    aaaaaaaa-…02  manager de hc-demo-02 (outro hotel)
--   subject  aaaaaaaa-…04  staff de hc-demo-01 usado no teste de anonimização
-- Dados sensíveis plantados em hc-demo-01: segredo de pagamento, PIN do
-- MyAllocator, compra pendente, despesa, token de pré-check-in, evento sem
-- propriedade de outro ator, campanha com hóspedes com e sem consentimento.

INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'camila.staff@sec.test', '{"name":"Camila"}', '{"role":"staff"}', now()),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'rafael.gerente@sec.test', '{"name":"Rafael"}', '{"role":"manager"}', now()),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'joana.titular@sec.test', '{"name":"Joana"}', '{"role":"staff"}', now())
ON CONFLICT (id) DO NOTHING;

-- handle_new_auth_user já criou um profile 'prof_…' para cada usuário;
-- troca por ids estáveis usados nos testes.
DELETE FROM profiles
 WHERE auth_user_id IN ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002',
                        'aaaaaaaa-0000-4000-8000-000000000004')
   AND id LIKE 'prof\_%';

INSERT INTO profiles (id, name, email, role, property_id, auth_user_id) VALUES
  ('sec-staff-01', 'Camila', 'camila.staff@sec.test', 'staff', 'hc-demo-01', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('sec-mgr-02', 'Rafael', 'rafael.gerente@sec.test', 'manager', 'hc-demo-02', 'aaaaaaaa-0000-4000-8000-000000000002'),
  ('sec-subject', 'Joana Prado', 'joana.titular@sec.test', 'staff', 'hc-demo-01', 'aaaaaaaa-0000-4000-8000-000000000004')
ON CONFLICT (id) DO NOTHING;

INSERT INTO property_memberships (auth_user_id, property_id, role) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'hc-demo-01', 'staff'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'hc-demo-02', 'manager'),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'hc-demo-01', 'staff')
ON CONFLICT (auth_user_id, property_id) DO NOTHING;

-- Segredos
UPDATE property_integrations SET secrets = '{"api_key":"sk_test_SEGREDO_SEC_CHECK"}'::jsonb
 WHERE property_id = 'hc-demo-01' AND kind = 'payments';

INSERT INTO channel_connections (id, property_id, vendor, display_name, credentials, status)
VALUES ('sec-cc-01', 'hc-demo-01', 'myallocator', 'MyAllocator (sec)', '{"user":"hotel","pin":"PIN-9876"}', 'connected')
ON CONFLICT (id) DO NOTHING;

-- Finanças
INSERT INTO purchase_approvals (id, property_id, item, amount, category, justification, requested_by, status)
VALUES ('sec-pa-01', 'hc-demo-01', 'Enxoval 40 jogos', 6800, 'housekeeping', 'Reposição anual', 'sec-staff-01', 'pending')
ON CONFLICT (id) DO NOTHING;
INSERT INTO expenses (id, property_id, amount, category, description, registered_by)
VALUES ('sec-exp-01', 'hc-demo-01', 1250.00, 'maintenance', 'Revisão do gerador', 'lucas')
ON CONFLICT (id) DO NOTHING;

-- Pré-check-in
INSERT INTO reservation_checkin_tokens (token, reservation_id, property_id, expires_at)
VALUES ('sec-token-precheckin-0001', 's95-r-01', 'hc-demo-01', now() + interval '7 days')
ON CONFLICT (token) DO NOTHING;

-- Evento sem propriedade de outro ator (ex.: user.created de outro hotel)
INSERT INTO event_log (id, event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
VALUES ('evt_sec_null_prop', 'user.created', 'identity', NULL, 'prof_outro_hotel', 'system', 'profile', 'prof_outro_hotel',
        '{"email":"alguem@outrohotel.test"}')
ON CONFLICT (id) DO NOTHING;

-- Campanha: 2 hóspedes com e-mail, só 1 com consentimento (flag legado)
INSERT INTO hotel_guests (id, property_id, full_name, email, marketing_opt_in) VALUES
  ('sec-g-optin', 'hc-demo-01', 'Beatriz Consentiu', 'beatriz@sec.test', true),
  ('sec-g-optout', 'hc-demo-01', 'Carlos Recusou', 'carlos@sec.test', false)
ON CONFLICT (id) DO NOTHING;
INSERT INTO marketing_campaigns (id, property_id, name, segment, channel, status)
VALUES ('sec-camp-01', 'hc-demo-01', 'Feriado (sec)', 'new', 'email', 'draft')
ON CONFLICT (id) DO NOTHING;

-- Dados do titular para anonimização
INSERT INTO notifications (id, property_id, type, title, message, recipient_id)
VALUES ('sec-notif-01', 'hc-demo-01', 'general', 'Escala', 'Joana, sua escala mudou para 07:00', 'sec-subject')
ON CONFLICT (id) DO NOTHING;
