-- Fixture mínima equivalente ao que scripts/seeds/seed-hotel-coach.ts cria
-- via API (property + hotel + usuário gerente). Aplicada pelo harness local
-- imediatamente antes de 069_seed_all_modules.sql.
INSERT INTO properties (id, name, location, type, status)
VALUES ('hc-demo-01', 'Hotel Boutique Demo', 'São Paulo, SP', 'primary', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
VALUES ('00000000-0000-4000-8000-000000000001', 'lucas@hotelcoach.dev',
        '{"name":"Lucas","role":"manager"}', '{"admin_access":true}')
ON CONFLICT (id) DO NOTHING;

-- Usuário gerente de produção referenciado por 095_full_population (auth_user_id fixo)
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('07e6b10e-b0a3-49e9-b570-107a0aa93ba1', 'lucas+prod@hotelcoach.dev', '{"name":"Lucas","role":"manager"}')
ON CONFLICT (id) DO NOTHING;
INSERT INTO profiles (id, name, email, role, property_id, auth_user_id, is_admin)
VALUES ('lucas', 'Lucas', 'lucas@hotelcoach.dev', 'manager', 'hc-demo-01', '07e6b10e-b0a3-49e9-b570-107a0aa93ba1', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO property_memberships (auth_user_id, property_id, role)
VALUES ('07e6b10e-b0a3-49e9-b570-107a0aa93ba1', 'hc-demo-01', 'manager')
ON CONFLICT (auth_user_id, property_id) DO NOTHING;
