-- Migration 113: Quiosque de auto check-in/out + chave digital.
--
-- Paridade com Mews Kiosk, Opera Kiosk, Canary e RoomRaccoon:
--   • Um tablet pareado ao hotel (kiosk_devices) faz o atendimento inteiro:
--     localizar reserva → conferir dados FNRH → foto do documento →
--     assinatura dos termos → saldo/caução (Pix) → quarto pronto → chave
--     digital (ou instrução de retirada).
--   • Check-out expresso: revisa o folio, paga o saldo, encerra a estadia e
--     revoga a chave.
--   • Fechaduras: mapeamento quarto ↔ fechadura (room_locks) e códigos
--     temporários emitidos por estadia (room_access_codes).
--
-- Segurança
--   • O quiosque não tem sessão Supabase. As rotas /api/kiosk/* validam o
--     token do dispositivo (só o sha256 fica em kiosk_devices.token_hash) e
--     chamam as RPCs de quiosque com o service role. Essas RPCs NÃO são
--     executáveis por anon/authenticated (GRANTs no fim do arquivo).
--   • Fotos de documento: bucket privado `kiosk-documents`, sem policy em
--     storage.objects (só o service role lê/escreve). Retenção curta
--     configurável (default 72 h); a purga roda no heartbeat do quiosque,
--     na tela da gerência e no cron /api/kiosk/cron/purge.
--     A gerência só abre a imagem por URL assinada de 60 s e cada acesso
--     fica em event_log (kiosk.document_accessed).
--   • Códigos de fechadura: coluna `code` sem GRANT para authenticated (a
--     gerência vê só o final ••••42). Token OAuth do provedor fica em
--     lock_provider_tokens, legível só pelo service role.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Tabelas
-- ═══════════════════════════════════════════════════════════════════

-- 1.1 Configuração do fluxo por hotel
CREATE TABLE IF NOT EXISTS kiosk_settings (
  property_id              text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  enabled                  boolean NOT NULL DEFAULT true,
  require_document         boolean NOT NULL DEFAULT true,
  require_signature        boolean NOT NULL DEFAULT true,
  require_payment          boolean NOT NULL DEFAULT true,
  require_deposit          boolean NOT NULL DEFAULT false,
  deposit_amount           numeric(12, 2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0 AND deposit_amount <= 50000),
  allow_checkout           boolean NOT NULL DEFAULT true,
  allow_early_checkin      boolean NOT NULL DEFAULT false,
  checkin_from             time NOT NULL DEFAULT '14:00',
  checkout_until           time NOT NULL DEFAULT '12:00',
  timezone                 text NOT NULL DEFAULT 'America/Sao_Paulo',
  key_delivery             text NOT NULL DEFAULT 'digital' CHECK (key_delivery IN ('digital', 'desk', 'keybox')),
  pickup_instructions      text,
  idle_timeout_seconds     integer NOT NULL DEFAULT 90 CHECK (idle_timeout_seconds BETWEEN 30 AND 600),
  document_retention_hours integer NOT NULL DEFAULT 72 CHECK (document_retention_hours BETWEEN 1 AND 720),
  terms_version            text NOT NULL DEFAULT '2026.11',
  terms_text               text NOT NULL DEFAULT
    'Declaro que as informações prestadas são verdadeiras e autorizo o registro na Ficha Nacional de Registro de Hóspedes (FNRH), conforme a Lei 11.771/2008. '
    'Check-out até 12h. Silêncio entre 22h e 8h. É proibido fumar nas acomodações. '
    'Danos ao quarto e consumos não pagos podem ser cobrados no cartão ou na caução. '
    'Meus dados pessoais são tratados conforme a LGPD apenas para hospedagem, obrigações legais e segurança.',
  updated_at               timestamptz NOT NULL DEFAULT now(),
  updated_by               text
);

COMMENT ON TABLE kiosk_settings IS
  '{"domain":"operations","label":"Quiosque · configuração","icon":"SlidersHorizontal","description":"Etapas obrigatórias, caução, horários, entrega de chave e retenção de documentos do quiosque de auto check-in.","display_fields":["property_id","enabled","require_document","require_payment","require_deposit","deposit_amount","key_delivery"]}';

-- 1.2 Dispositivos pareados
CREATE TABLE IF NOT EXISTS kiosk_devices (
  id                 text PRIMARY KEY DEFAULT 'kd-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  location           text,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  pairing_code_hash  text,
  pairing_expires_at timestamptz,
  token_hash         text UNIQUE,
  paired_at          timestamptz,
  last_heartbeat_at  timestamptz,
  last_ip            text,
  user_agent         text,
  app_version        text,
  current_step       text,
  lookup_failures    integer NOT NULL DEFAULT 0,
  lookup_window_at   timestamptz,
  created_by         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  revoked_at         timestamptz
);

CREATE INDEX IF NOT EXISTS idx_kiosk_devices_property ON kiosk_devices(property_id) WHERE status <> 'revoked';

COMMENT ON TABLE kiosk_devices IS
  '{"domain":"operations","label":"Quiosques","icon":"Tablet","description":"Tablets de auto check-in pareados ao hotel. Token do dispositivo guardado só como hash.","display_fields":["name","location","status","last_heartbeat_at","property_id"],"order_by":"created_at desc"}';

-- 1.3 Atendimentos (cada uso do quiosque)
CREATE TABLE IF NOT EXISTS kiosk_sessions (
  id                   text PRIMARY KEY DEFAULT 'ks-' || replace(gen_random_uuid()::text, '-', ''),
  property_id          text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  device_id            text REFERENCES kiosk_devices(id) ON DELETE SET NULL,
  flow                 text NOT NULL CHECK (flow IN ('checkin', 'checkout')),
  reservation_id       text REFERENCES reservations(id) ON DELETE SET NULL,
  guest_id             text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  lookup_method        text NOT NULL DEFAULT 'surname_code' CHECK (lookup_method IN ('surname_code', 'qr')),
  step                 text NOT NULL DEFAULT 'review'
                       CHECK (step IN ('review', 'document', 'signature', 'payment', 'room', 'key', 'folio', 'done')),
  result               text NOT NULL DEFAULT 'in_progress'
                       CHECK (result IN ('in_progress', 'completed', 'abandoned', 'handed_off', 'failed')),
  result_reason        text,
  room_id              text REFERENCES rooms(id) ON DELETE SET NULL,
  folio_id             text REFERENCES folios(id) ON DELETE SET NULL,
  amount_due           numeric(12, 2) NOT NULL DEFAULT 0,
  amount_paid          numeric(12, 2) NOT NULL DEFAULT 0,
  deposit_amount       numeric(12, 2) NOT NULL DEFAULT 0,
  deposit_status       text NOT NULL DEFAULT 'none'
                       CHECK (deposit_status IN ('none', 'pending', 'authorized', 'paid', 'failed')),
  payments             jsonb NOT NULL DEFAULT '[]'::jsonb,
  guest_data           jsonb NOT NULL DEFAULT '{}'::jsonb,
  terms_version        text,
  signed_at            timestamptz,
  document_captured_at timestamptz,
  key_code_id          text,
  timeline             jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz
);

CREATE INDEX IF NOT EXISTS idx_kiosk_sessions_property_time ON kiosk_sessions(property_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_kiosk_sessions_reservation ON kiosk_sessions(reservation_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_sessions_device_open ON kiosk_sessions(device_id) WHERE result = 'in_progress';

COMMENT ON TABLE kiosk_sessions IS
  '{"domain":"operations","label":"Quiosque · atendimentos","icon":"ScanFace","description":"Cada atendimento de auto check-in/check-out: etapa atual, resultado, pagamento e chave.","display_fields":["flow","step","result","reservation_id","started_at","property_id"],"order_by":"started_at desc","pii":true}';

-- 1.4 Documentos capturados (foto de documento e assinatura)
CREATE TABLE IF NOT EXISTS kiosk_documents (
  id               text PRIMARY KEY DEFAULT 'kdoc-' || replace(gen_random_uuid()::text, '-', ''),
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  session_id       text REFERENCES kiosk_sessions(id) ON DELETE SET NULL,
  reservation_id   text REFERENCES reservations(id) ON DELETE SET NULL,
  guest_id         text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  kind             text NOT NULL CHECK (kind IN ('document_front', 'document_back', 'signature')),
  storage_bucket   text NOT NULL DEFAULT 'kiosk-documents',
  storage_path     text NOT NULL,
  mime_type        text NOT NULL,
  size_bytes       integer NOT NULL DEFAULT 0 CHECK (size_bytes BETWEEN 0 AND 10485760),
  sha256           text,
  captured_at      timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz,
  purged_at        timestamptz,
  access_count     integer NOT NULL DEFAULT 0,
  last_accessed_at timestamptz,
  last_accessed_by text,
  UNIQUE (storage_bucket, storage_path)
);

CREATE INDEX IF NOT EXISTS idx_kiosk_documents_session ON kiosk_documents(session_id);
CREATE INDEX IF NOT EXISTS idx_kiosk_documents_expiry ON kiosk_documents(expires_at) WHERE purged_at IS NULL;

COMMENT ON TABLE kiosk_documents IS
  '{"domain":"operations","label":"Quiosque · documentos","icon":"IdCard","description":"Fotos de documento (retenção curta) e assinaturas capturadas no quiosque. Arquivo em bucket privado; acesso por URL assinada auditada.","display_fields":["kind","session_id","captured_at","expires_at","purged_at","property_id"],"order_by":"captured_at desc","pii":true}';

-- 1.5 Mapeamento quarto ↔ fechadura
CREATE TABLE IF NOT EXISTS room_locks (
  id               text PRIMARY KEY DEFAULT 'rl-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id          text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  provider         text NOT NULL DEFAULT 'ttlock' CHECK (length(trim(provider)) > 0),
  external_lock_id text NOT NULL CHECK (length(trim(external_lock_id)) > 0),
  lock_alias       text,
  has_gateway      boolean NOT NULL DEFAULT false,
  battery_level    integer CHECK (battery_level IS NULL OR battery_level BETWEEN 0 AND 100),
  active           boolean NOT NULL DEFAULT true,
  last_sync_at     timestamptz,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id),
  UNIQUE (property_id, provider, external_lock_id)
);

CREATE INDEX IF NOT EXISTS idx_room_locks_property ON room_locks(property_id);

COMMENT ON TABLE room_locks IS
  '{"domain":"operations","label":"Fechaduras","icon":"LockKeyhole","description":"Fechadura eletrônica instalada em cada quarto (TTLock), com gateway e bateria.","display_fields":["room_id","provider","external_lock_id","lock_alias","has_gateway","battery_level"],"order_by":"room_id asc"}';

-- 1.6 Códigos de acesso emitidos por estadia
CREATE TABLE IF NOT EXISTS room_access_codes (
  id               text PRIMARY KEY DEFAULT 'rac-' || replace(gen_random_uuid()::text, '-', ''),
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id          text REFERENCES rooms(id) ON DELETE SET NULL,
  room_lock_id     text REFERENCES room_locks(id) ON DELETE SET NULL,
  reservation_id   text REFERENCES reservations(id) ON DELETE CASCADE,
  session_id       text REFERENCES kiosk_sessions(id) ON DELETE SET NULL,
  provider         text NOT NULL,
  code             text,
  code_hint        text,
  external_code_id text,
  method           text CHECK (method IN ('custom_gateway', 'period_offline', 'simulated')),
  valid_from       timestamptz NOT NULL,
  valid_until      timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'revoked', 'expiring', 'expired', 'failed')),
  simulated        boolean NOT NULL DEFAULT false,
  issued_via       text NOT NULL DEFAULT 'kiosk' CHECK (issued_via IN ('kiosk', 'front_desk', 'manager')),
  last_error       text,
  revoked_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until > valid_from)
);

CREATE INDEX IF NOT EXISTS idx_room_access_codes_reservation ON room_access_codes(reservation_id);
CREATE INDEX IF NOT EXISTS idx_room_access_codes_active ON room_access_codes(property_id, valid_until) WHERE status IN ('active', 'expiring');

COMMENT ON TABLE room_access_codes IS
  '{"domain":"operations","label":"Chaves digitais","icon":"KeyRound","description":"Senhas temporárias de fechadura emitidas por estadia, válidas na janela da hospedagem e revogadas no check-out.","display_fields":["room_id","reservation_id","code_hint","valid_until","status","simulated"],"order_by":"created_at desc"}';

-- 1.7 Token OAuth do provedor de fechaduras (cache, só service role)
CREATE TABLE IF NOT EXISTS lock_provider_tokens (
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  provider      text NOT NULL,
  access_token  text NOT NULL,
  refresh_token text,
  account_uid   text,
  expires_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, provider)
);

COMMENT ON TABLE lock_provider_tokens IS
  '{"domain":"platform","label":"Tokens de fechadura","icon":"ShieldCheck","description":"Cache do access token OAuth do provedor de fechaduras. Legível só pelo servidor."}';

-- ═══════════════════════════════════════════════════════════════════
-- 2. RLS + privilégios de tabela
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE kiosk_settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE kiosk_devices        ENABLE ROW LEVEL SECURITY;
ALTER TABLE kiosk_sessions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE kiosk_documents      ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_locks           ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_access_codes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE lock_provider_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON kiosk_settings, kiosk_devices, kiosk_sessions, kiosk_documents,
              room_locks, room_access_codes, lock_provider_tokens FROM anon, authenticated;
GRANT ALL ON kiosk_settings, kiosk_devices, kiosk_sessions, kiosk_documents,
             room_locks, room_access_codes, lock_provider_tokens TO service_role;

-- Leitura por membros do hotel. Escrita sempre via RPC SECURITY DEFINER.
GRANT SELECT ON kiosk_settings, kiosk_sessions, room_locks TO authenticated;
GRANT SELECT (id, property_id, name, location, status, pairing_expires_at, paired_at, last_heartbeat_at,
              app_version, current_step, created_at, updated_at, revoked_at)
  ON kiosk_devices TO authenticated;
GRANT SELECT (id, property_id, session_id, reservation_id, guest_id, kind, mime_type, size_bytes,
              captured_at, expires_at, purged_at, access_count, last_accessed_at)
  ON kiosk_documents TO authenticated;
GRANT SELECT (id, property_id, room_id, room_lock_id, reservation_id, session_id, provider, code_hint,
              method, valid_from, valid_until, status, simulated, issued_via, last_error, revoked_at,
              created_at, updated_at)
  ON room_access_codes TO authenticated;

DROP POLICY IF EXISTS kiosk_settings_select ON kiosk_settings;
CREATE POLICY kiosk_settings_select ON kiosk_settings FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS kiosk_devices_select ON kiosk_devices;
CREATE POLICY kiosk_devices_select ON kiosk_devices FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS kiosk_sessions_select ON kiosk_sessions;
CREATE POLICY kiosk_sessions_select ON kiosk_sessions FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

-- Documentos: só owner/manager enxergam os metadados.
DROP POLICY IF EXISTS kiosk_documents_select ON kiosk_documents;
CREATE POLICY kiosk_documents_select ON kiosk_documents FOR SELECT TO authenticated
  USING (user_role_for(property_id) IN ('owner', 'manager'));

DROP POLICY IF EXISTS room_locks_select ON room_locks;
CREATE POLICY room_locks_select ON room_locks FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS room_access_codes_select ON room_access_codes;
CREATE POLICY room_access_codes_select ON room_access_codes FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

-- lock_provider_tokens: sem policy → nenhum acesso fora do service role.

-- ═══════════════════════════════════════════════════════════════════
-- 3. Bucket privado das fotos de documento
-- ═══════════════════════════════════════════════════════════════════
-- Sem policy em storage.objects: anon/authenticated não leem nem gravam.
-- O servidor (service role) faz upload, gera URL assinada curta e purga.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('kiosk-documents', 'kiosk-documents', false, 10485760,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- 4. Helpers internos (não expostos)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION kiosk__sha256(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex')
$$;

-- Normaliza nomes para comparação: minúsculas, sem acento, só [a-z0-9 ].
CREATE OR REPLACE FUNCTION kiosk__norm(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT trim(regexp_replace(
           translate(lower(coalesce(p, '')),
                     'áàâãäåéèêëíìîïóòôõöúùûüçñý',
                     'aaaaaaeeeeiiiiooooouuuucny'),
           '[^a-z0-9]+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION kiosk__mask_email(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR position('@' IN p) = 0 THEN NULL
              ELSE left(split_part(p, '@', 1), 2) || '•••@' || split_part(p, '@', 2) END
$$;

CREATE OR REPLACE FUNCTION kiosk__mask_tail(p text, p_keep integer DEFAULT 4) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(regexp_replace(p, '\s', '', 'g'), '') = '' THEN NULL
              ELSE '•••• ' || right(regexp_replace(p, '\s', '', 'g'), p_keep) END
$$;

-- CPF: 11 dígitos + dígitos verificadores.
CREATE OR REPLACE FUNCTION kiosk__cpf_valid(p text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
  s integer;
  r integer;
  i integer;
BEGIN
  IF length(d) <> 11 OR d ~ '^(\d)\1{10}$' THEN RETURN false; END IF;
  s := 0;
  FOR i IN 1..9 LOOP s := s + substr(d, i, 1)::int * (11 - i); END LOOP;
  r := (s * 10) % 11; IF r = 10 THEN r := 0; END IF;
  IF r <> substr(d, 10, 1)::int THEN RETURN false; END IF;
  s := 0;
  FOR i IN 1..10 LOOP s := s + substr(d, i, 1)::int * (12 - i); END LOOP;
  r := (s * 10) % 11; IF r = 10 THEN r := 0; END IF;
  RETURN r = substr(d, 11, 1)::int;
END;
$$;

-- Código de pareamento: 8 caracteres sem ambiguidade (sem 0/O/1/I/L), "ABCD-2345".
CREATE OR REPLACE FUNCTION kiosk__new_pairing_code() RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_alpha text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_hex   text := encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex');
  v_out   text := '';
  i       integer;
BEGIN
  FOR i IN 0..7 LOOP
    v_out := v_out || substr(v_alpha, (('x' || substr(v_hex, i * 4 + 1, 4))::bit(16)::int % 31) + 1, 1);
  END LOOP;
  RETURN substr(v_out, 1, 4) || '-' || substr(v_out, 5, 4);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk__log(
  p_property_id text, p_event text, p_entity_type text, p_entity_id text,
  p_actor text, p_actor_role text, p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role,
                         entity_type, entity_id, payload)
  VALUES (p_event, 'operations', p_property_id, p_actor, p_actor_role,
          p_entity_type, p_entity_id, coalesce(p_payload, '{}'::jsonb));
$$;

-- Owner/manager da propriedade. Retorna o profiles.id do ator (pode ser NULL).
CREATE OR REPLACE FUNCTION kiosk__assert_manager(p_property_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT id FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk__assert_member(p_property_id text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_property_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM user_property_ids() u WHERE u.property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Configuração do hotel (cria a linha default na primeira leitura).
CREATE OR REPLACE FUNCTION kiosk__settings(p_property_id text) RETURNS kiosk_settings
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v kiosk_settings%ROWTYPE;
BEGIN
  SELECT * INTO v FROM kiosk_settings WHERE property_id = p_property_id;
  IF NOT FOUND THEN
    INSERT INTO kiosk_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
    SELECT * INTO v FROM kiosk_settings WHERE property_id = p_property_id;
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION kiosk__settings_json(v kiosk_settings) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT to_jsonb(v) - 'updated_by' - 'property_id'
$$;

-- Etapas do fluxo conforme a configuração.
CREATE OR REPLACE FUNCTION kiosk__steps(v kiosk_settings, p_flow text) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_flow = 'checkout' THEN '["folio","payment","done"]'::jsonb
    ELSE (
      SELECT jsonb_agg(s ORDER BY o) FROM (VALUES
        (1, 'review', true),
        (2, 'document', v.require_document),
        (3, 'signature', v.require_signature),
        (4, 'payment', v.require_payment OR (v.require_deposit AND v.deposit_amount > 0)),
        (5, 'room', true),
        (6, 'key', true)
      ) AS t(o, s, on_)
      WHERE on_
    ) END
$$;

CREATE OR REPLACE FUNCTION kiosk__next_step(v kiosk_settings, p_flow text, p_current text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_steps jsonb := kiosk__steps(v, p_flow);
  v_ord   bigint;
BEGIN
  SELECT e.ord INTO v_ord FROM jsonb_array_elements_text(v_steps) WITH ORDINALITY AS e(s, ord) WHERE e.s = p_current;
  IF v_ord IS NULL THEN RETURN v_steps ->> 0; END IF;
  RETURN coalesce(v_steps ->> v_ord::int, 'done');
END;
$$;

CREATE OR REPLACE FUNCTION kiosk__timeline(p_session_id text, p_step text, p_note text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE kiosk_sessions
     SET timeline = timeline || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('at', now(), 'step', p_step, 'note', p_note))),
         updated_at = now()
   WHERE id = p_session_id;
$$;

-- Sessão em andamento do dispositivo (trava a linha). Erros → RAISE.
CREATE OR REPLACE FUNCTION kiosk__session(p_device_id text, p_session_id text) RETURNS kiosk_sessions
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v        kiosk_sessions%ROWTYPE;
  v_prop   text;
BEGIN
  SELECT property_id INTO v_prop FROM kiosk_devices WHERE id = p_device_id AND status = 'active';
  IF v_prop IS NULL THEN
    RAISE EXCEPTION 'device_not_active' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM kiosk_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v.property_id <> v_prop OR v.device_id IS DISTINCT FROM p_device_id THEN
    RAISE EXCEPTION 'session_not_found' USING ERRCODE = '42501';
  END IF;
  IF v.result <> 'in_progress' THEN
    RAISE EXCEPTION 'session_closed' USING ERRCODE = '22023';
  END IF;
  IF v.updated_at < now() - interval '30 minutes' THEN
    RAISE EXCEPTION 'session_expired' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

-- Primeiro item da reserva (mesma regra de check_in_reservation).
CREATE OR REPLACE FUNCTION kiosk__first_item(p_reservation_id text) RETURNS reservation_items
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM reservation_items WHERE reservation_id = p_reservation_id
   ORDER BY created_at LIMIT 1
$$;

-- Valor de diárias do primeiro item (mesma regra de pms_post_missing_nightlies).
CREATE OR REPLACE FUNCTION kiosk__nightly_total(p_reservation_id text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(coalesce((ri.nightly_breakdown -> (g.i - 1) ->> 'price')::numeric,
                               round(ri.rate_amount / ri.nights, 2))), 0)
    FROM (SELECT * FROM reservation_items WHERE reservation_id = p_reservation_id
           ORDER BY created_at LIMIT 1) ri
    CROSS JOIN LATERAL generate_series(1, ri.nights) AS g(i)
$$;

-- Folio "legado": diárias lançadas sem metadata.nightIndex (lançamento manual
-- ou seed). Nesses casos o quiosque não lança diárias automaticamente para
-- não duplicar — vale o folio como está.
CREATE OR REPLACE FUNCTION kiosk__folio_is_legacy(p_folio_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM folio_items fi
     WHERE fi.folio_id = p_folio_id AND fi.kind = 'room'
       AND NOT coalesce(fi.voided, false) AND fi.voids_item_id IS NULL
       AND NOT (fi.metadata ? 'nightIndex')
  )
$$;

-- Saldo projetado da estadia: o que o folio terá depois do check-in menos
-- o que já foi pago. Calculado por SIMULAÇÃO: dentro de um sub-bloco o
-- folio é aberto e as diárias lançadas exatamente como no check-in (com os
-- gatilhos de outros módulos — impostos automáticos, taxa de serviço…),
-- os totais são lidos e o sub-bloco é desfeito. Reserva já quitada sem
-- folio (pré-paga na OTA) não gera cobrança, como no check-in da recepção.
CREATE OR REPLACE FUNCTION kiosk__stay_due(p_reservation_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_res      reservations%ROWTYPE;
  v_folio_id text;
  v_existing boolean;
  v_nightly  numeric := kiosk__nightly_total(p_reservation_id);
  v_legacy   boolean := false;
  v_charges  numeric := 0;
  v_payments numeric := 0;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  SELECT id INTO v_folio_id FROM folios
   WHERE reservation_id = p_reservation_id AND status = 'open'
   ORDER BY opened_at DESC LIMIT 1;
  v_existing := v_folio_id IS NOT NULL;

  IF NOT v_existing AND v_res.payment_status = 'paid' THEN
    RETURN jsonb_build_object('folio_id', NULL, 'charges', round(v_nightly, 2), 'payments', round(v_nightly, 2),
                              'due', 0, 'nightly_total', round(v_nightly, 2), 'legacy_folio', false,
                              'prepaid', true, 'nights', v_res.nights);
  END IF;

  BEGIN
    IF NOT v_existing THEN
      v_folio_id := kiosk__ensure_folio(p_reservation_id);
    END IF;
    PERFORM kiosk__post_nightlies(v_folio_id, p_reservation_id);
    SELECT total_charges, total_payments INTO v_charges, v_payments FROM folios WHERE id = v_folio_id;
    v_legacy := kiosk__folio_is_legacy(v_folio_id);
    RAISE EXCEPTION 'kiosk_dry_run' USING ERRCODE = 'KD001';
  EXCEPTION WHEN SQLSTATE 'KD001' THEN
    NULL; -- desfaz a simulação; as variáveis locais preservam os totais
  END;

  RETURN jsonb_build_object(
    'folio_id', CASE WHEN v_existing THEN v_folio_id END,
    'charges', round(coalesce(v_charges, 0), 2),
    'payments', round(coalesce(v_payments, 0), 2),
    'due', greatest(round(coalesce(v_charges, 0) - coalesce(v_payments, 0), 2), 0),
    'nightly_total', round(v_nightly, 2),
    'legacy_folio', v_legacy,
    'prepaid', false,
    'nights', v_res.nights
  );
END;
$$;

-- Lança diárias pendentes (exceto folio legado). Retorna nº de noites.
CREATE OR REPLACE FUNCTION kiosk__post_nightlies(p_folio_id text, p_reservation_id text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item   reservation_items%ROWTYPE := kiosk__first_item(p_reservation_id);
  v_posted integer := 0;
BEGIN
  IF p_folio_id IS NULL OR v_item.id IS NULL OR kiosk__folio_is_legacy(p_folio_id) THEN
    RETURN 0;
  END IF;
  SELECT posted_nights INTO v_posted FROM pms_post_missing_nightlies(p_folio_id, v_item.id);
  RETURN coalesce(v_posted, 0);
END;
$$;

-- Folio aberto da reserva; cria se não existir. Pagamentos já recebidos sem
-- folio (exceto p_exclude_payment) passam a contar nele: com a migration 109
-- viram lançamentos via _payment_post_folio; sem ela, convenção da 100.
CREATE OR REPLACE FUNCTION kiosk__ensure_folio(p_reservation_id text, p_exclude_payment text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_res   reservations%ROWTYPE;
  v_item  reservation_items%ROWTYPE;
  v_id    text;
  v_prior numeric := 0;
  r       record;
BEGIN
  SELECT id INTO v_id FROM folios
   WHERE reservation_id = p_reservation_id AND status = 'open'
   ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  v_item := kiosk__first_item(p_reservation_id);
  v_id := 'fol-k-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);

  INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id,
                      status, currency, total_charges, total_payments, balance, opened_at, notes)
  VALUES (v_id, v_res.property_id, v_res.id, v_item.id, v_res.primary_guest_id,
          'open', 'BRL', 0, 0, 0, now(), 'Aberto pelo quiosque de auto check-in');

  IF to_regprocedure('_payment_post_folio(text,text)') IS NOT NULL THEN
    FOR r IN SELECT id FROM payments
              WHERE reservation_id = p_reservation_id AND status = 'paid' AND folio_id IS NULL
                AND id IS DISTINCT FROM p_exclude_payment
    LOOP
      PERFORM _payment_post_folio(r.id, NULL);
    END LOOP;
  ELSE
    SELECT coalesce(sum(amount), 0) INTO v_prior FROM payments
     WHERE reservation_id = p_reservation_id AND status = 'paid' AND folio_id IS NULL
       AND id IS DISTINCT FROM p_exclude_payment;
    UPDATE payments SET folio_id = v_id, updated_at = now()
     WHERE reservation_id = p_reservation_id AND status = 'paid' AND folio_id IS NULL
       AND id IS DISTINCT FROM p_exclude_payment;
    UPDATE folios SET total_payments = v_prior, balance = -v_prior WHERE id = v_id;
  END IF;

  RETURN v_id;
END;
$$;

-- Pré-requisitos para liberar o quarto. NULL = liberado.
CREATE OR REPLACE FUNCTION kiosk__checkin_gate(v kiosk_sessions, v_s kiosk_settings) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (v.guest_data ? 'reviewed_at') THEN RETURN 'review_required'; END IF;
  IF v_s.require_document AND v.document_captured_at IS NULL THEN RETURN 'document_required'; END IF;
  IF v_s.require_signature AND v.signed_at IS NULL THEN RETURN 'signature_required'; END IF;
  IF v_s.require_payment AND (kiosk__stay_due(v.reservation_id) ->> 'due')::numeric > 0.009 THEN
    RETURN 'payment_required';
  END IF;
  IF v_s.require_deposit AND v_s.deposit_amount > 0 AND v.deposit_status NOT IN ('authorized', 'paid') THEN
    RETURN 'deposit_required';
  END IF;
  RETURN NULL;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 5. RPCs da gerência (authenticated)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION kiosk_manager_check(p_property_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM kiosk__assert_manager(p_property_id);
  RETURN user_role_for(p_property_id);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_device_create(p_property_id text, p_name text, p_location text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text := kiosk__assert_manager(p_property_id);
  v_code  text;
  v_id    text;
  v_exp   timestamptz := now() + interval '15 minutes';
BEGIN
  IF coalesce(trim(p_name), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required');
  END IF;
  IF (SELECT count(*) FROM kiosk_devices WHERE property_id = p_property_id AND status <> 'revoked') >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'device_limit');
  END IF;

  v_code := kiosk__new_pairing_code();
  INSERT INTO kiosk_devices (property_id, name, location, status, pairing_code_hash, pairing_expires_at, created_by)
  VALUES (p_property_id, left(trim(p_name), 60), nullif(left(trim(coalesce(p_location, '')), 80), ''),
          'pending', kiosk__sha256(replace(v_code, '-', '')), v_exp, v_actor)
  RETURNING id INTO v_id;

  PERFORM kiosk__log(p_property_id, 'kiosk.device_created', 'kiosk_device', v_id, v_actor, 'manager',
                     jsonb_build_object('name', left(trim(p_name), 60)));

  RETURN jsonb_build_object('ok', true, 'device_id', v_id, 'pairing_code', v_code, 'expires_at', v_exp);
END;
$$;

-- Novo código de pareamento. Invalida o token atual: o tablet volta a
-- pedir pareamento (útil para trocar o aparelho).
CREATE OR REPLACE FUNCTION kiosk_device_new_code(p_device_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_dev   kiosk_devices%ROWTYPE;
  v_actor text;
  v_code  text := kiosk__new_pairing_code();
  v_exp   timestamptz := now() + interval '15 minutes';
BEGIN
  SELECT * INTO v_dev FROM kiosk_devices WHERE id = p_device_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  v_actor := kiosk__assert_manager(v_dev.property_id);
  IF v_dev.status = 'revoked' THEN RETURN jsonb_build_object('ok', false, 'error', 'revoked'); END IF;

  UPDATE kiosk_devices
     SET status = 'pending', token_hash = NULL,
         pairing_code_hash = kiosk__sha256(replace(v_code, '-', '')), pairing_expires_at = v_exp,
         updated_at = now()
   WHERE id = p_device_id;

  PERFORM kiosk__log(v_dev.property_id, 'kiosk.device_code_regenerated', 'kiosk_device', p_device_id, v_actor, 'manager', '{}'::jsonb);
  RETURN jsonb_build_object('ok', true, 'device_id', p_device_id, 'pairing_code', v_code, 'expires_at', v_exp);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_device_revoke(p_device_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_dev   kiosk_devices%ROWTYPE;
  v_actor text;
BEGIN
  SELECT * INTO v_dev FROM kiosk_devices WHERE id = p_device_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  v_actor := kiosk__assert_manager(v_dev.property_id);

  UPDATE kiosk_devices
     SET status = 'revoked', token_hash = NULL, pairing_code_hash = NULL, pairing_expires_at = NULL,
         revoked_at = now(), updated_at = now()
   WHERE id = p_device_id;
  UPDATE kiosk_sessions SET result = 'abandoned', result_reason = 'device_revoked', updated_at = now()
   WHERE device_id = p_device_id AND result = 'in_progress';

  PERFORM kiosk__log(v_dev.property_id, 'kiosk.device_revoked', 'kiosk_device', p_device_id, v_actor, 'manager',
                     jsonb_build_object('name', v_dev.name));
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_settings_save(p_property_id text, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text := kiosk__assert_manager(p_property_id);
  v       kiosk_settings%ROWTYPE := kiosk__settings(p_property_id);
  p       jsonb := coalesce(p_settings, '{}'::jsonb);
  v_tz    text;
BEGIN
  v_tz := coalesce(nullif(trim(p ->> 'timezone'), ''), v.timezone);
  BEGIN
    PERFORM now() AT TIME ZONE v_tz;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_timezone');
  END;
  IF p ? 'key_delivery' AND (p ->> 'key_delivery') NOT IN ('digital', 'desk', 'keybox') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_key_delivery');
  END IF;

  BEGIN
    UPDATE kiosk_settings SET
      enabled                  = coalesce((p ->> 'enabled')::boolean, enabled),
      require_document         = coalesce((p ->> 'require_document')::boolean, require_document),
      require_signature        = coalesce((p ->> 'require_signature')::boolean, require_signature),
      require_payment          = coalesce((p ->> 'require_payment')::boolean, require_payment),
      require_deposit          = coalesce((p ->> 'require_deposit')::boolean, require_deposit),
      deposit_amount           = coalesce(round((p ->> 'deposit_amount')::numeric, 2), deposit_amount),
      allow_checkout           = coalesce((p ->> 'allow_checkout')::boolean, allow_checkout),
      allow_early_checkin      = coalesce((p ->> 'allow_early_checkin')::boolean, allow_early_checkin),
      checkin_from             = coalesce((p ->> 'checkin_from')::time, checkin_from),
      checkout_until           = coalesce((p ->> 'checkout_until')::time, checkout_until),
      timezone                 = v_tz,
      key_delivery             = coalesce(p ->> 'key_delivery', key_delivery),
      pickup_instructions      = CASE WHEN p ? 'pickup_instructions'
                                      THEN nullif(left(trim(coalesce(p ->> 'pickup_instructions', '')), 600), '')
                                      ELSE pickup_instructions END,
      idle_timeout_seconds     = coalesce((p ->> 'idle_timeout_seconds')::int, idle_timeout_seconds),
      document_retention_hours = coalesce((p ->> 'document_retention_hours')::int, document_retention_hours),
      terms_text               = coalesce(nullif(left(trim(coalesce(p ->> 'terms_text', '')), 4000), ''), terms_text),
      terms_version            = CASE
                                   WHEN nullif(trim(coalesce(p ->> 'terms_text', '')), '') IS NOT NULL
                                        AND trim(p ->> 'terms_text') IS DISTINCT FROM terms_text
                                   THEN to_char(now() AT TIME ZONE v_tz, 'YYYY.MM.DD-HH24MI')
                                   ELSE terms_version END,
      updated_at               = now(),
      updated_by               = v_actor
    WHERE property_id = p_property_id
    RETURNING * INTO v;
  EXCEPTION
    WHEN check_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'out_of_range');
    WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_value');
  END;

  PERFORM kiosk__log(p_property_id, 'kiosk.settings_updated', 'kiosk_settings', p_property_id, v_actor, 'manager',
                     jsonb_build_object('keys', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p) AS k)));
  RETURN jsonb_build_object('ok', true, 'settings', kiosk__settings_json(v));
END;
$$;

CREATE OR REPLACE FUNCTION room_lock_save(
  p_property_id      text,
  p_room_id          text,
  p_external_lock_id text,
  p_lock_alias       text DEFAULT NULL,
  p_has_gateway      boolean DEFAULT false,
  p_notes            text DEFAULT NULL,
  p_provider         text DEFAULT 'ttlock'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text := kiosk__assert_manager(p_property_id);
  v_id    text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM rooms WHERE id = p_room_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_not_found');
  END IF;
  IF coalesce(trim(p_external_lock_id), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'lock_id_required');
  END IF;
  IF EXISTS (SELECT 1 FROM room_locks
              WHERE property_id = p_property_id AND provider = coalesce(nullif(trim(p_provider), ''), 'ttlock')
                AND external_lock_id = trim(p_external_lock_id) AND room_id <> p_room_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'lock_in_use');
  END IF;

  INSERT INTO room_locks (property_id, room_id, provider, external_lock_id, lock_alias, has_gateway, notes)
  VALUES (p_property_id, p_room_id, coalesce(nullif(trim(p_provider), ''), 'ttlock'), trim(p_external_lock_id),
          nullif(left(trim(coalesce(p_lock_alias, '')), 80), ''), coalesce(p_has_gateway, false),
          nullif(left(trim(coalesce(p_notes, '')), 300), ''))
  ON CONFLICT (room_id) DO UPDATE SET
    provider         = EXCLUDED.provider,
    external_lock_id = EXCLUDED.external_lock_id,
    lock_alias       = EXCLUDED.lock_alias,
    has_gateway      = EXCLUDED.has_gateway,
    notes            = EXCLUDED.notes,
    active           = true,
    updated_at       = now()
  RETURNING id INTO v_id;

  PERFORM kiosk__log(p_property_id, 'lock.mapped', 'room_lock', v_id, v_actor, 'manager',
                     jsonb_build_object('roomId', p_room_id, 'lockId', trim(p_external_lock_id)));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION room_lock_delete(p_property_id text, p_room_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text := kiosk__assert_manager(p_property_id);
  v_id    text;
BEGIN
  DELETE FROM room_locks WHERE property_id = p_property_id AND room_id = p_room_id RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  PERFORM kiosk__log(p_property_id, 'lock.unmapped', 'room_lock', v_id, v_actor, 'manager',
                     jsonb_build_object('roomId', p_room_id));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Painel da gerência: KPIs, dispositivos, atendimentos, fechaduras, chaves,
-- documentos e estado das integrações.
CREATE OR REPLACE FUNCTION kiosk_dashboard(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s        kiosk_settings%ROWTYPE;
  v_tz       text;
  v_today    date;
  v_kpis     jsonb;
  v_devices  jsonb;
  v_sessions jsonb;
  v_locks    jsonb;
  v_rooms    jsonb;
  v_codes    jsonb;
  v_docs     jsonb;
  v_int      jsonb;
BEGIN
  PERFORM kiosk__assert_member(p_property_id);
  v_s := kiosk__settings(p_property_id);
  v_tz := v_s.timezone;
  v_today := (now() AT TIME ZONE v_tz)::date;

  UPDATE room_access_codes SET status = 'expired', updated_at = now()
   WHERE property_id = p_property_id AND status IN ('active', 'expiring') AND valid_until < now();

  SELECT jsonb_build_object(
    'checkins_today',  count(*) FILTER (WHERE flow = 'checkin'  AND result = 'completed' AND (completed_at AT TIME ZONE v_tz)::date = v_today),
    'checkouts_today', count(*) FILTER (WHERE flow = 'checkout' AND result = 'completed' AND (completed_at AT TIME ZONE v_tz)::date = v_today),
    'sessions_today',  count(*) FILTER (WHERE (started_at AT TIME ZONE v_tz)::date = v_today),
    'checkins_7d',     count(*) FILTER (WHERE flow = 'checkin'  AND result = 'completed' AND started_at >= now() - interval '7 days'),
    'checkouts_7d',    count(*) FILTER (WHERE flow = 'checkout' AND result = 'completed' AND started_at >= now() - interval '7 days'),
    'completed_7d',    count(*) FILTER (WHERE result = 'completed' AND started_at >= now() - interval '7 days'),
    'finished_7d',     count(*) FILTER (WHERE result <> 'in_progress' AND started_at >= now() - interval '7 days'),
    'handed_off_7d',   count(*) FILTER (WHERE result = 'handed_off' AND started_at >= now() - interval '7 days'),
    'abandoned_7d',    count(*) FILTER (WHERE result IN ('abandoned', 'failed') AND started_at >= now() - interval '7 days'),
    'avg_seconds_7d',  round(avg(extract(epoch FROM completed_at - started_at))
                             FILTER (WHERE result = 'completed' AND started_at >= now() - interval '7 days'))
  ) INTO v_kpis
  FROM kiosk_sessions
  WHERE property_id = p_property_id AND started_at >= now() - interval '8 days';

  v_kpis := v_kpis || jsonb_build_object(
    'completion_rate_7d', CASE WHEN (v_kpis ->> 'finished_7d')::int > 0
                               THEN round(100.0 * (v_kpis ->> 'completed_7d')::int / (v_kpis ->> 'finished_7d')::int)
                          END,
    'arrivals_today',   (SELECT count(*) FROM reservations
                          WHERE property_id = p_property_id AND check_in_date = v_today AND status = 'confirmed'),
    'departures_today', (SELECT count(*) FROM reservations
                          WHERE property_id = p_property_id AND check_out_date = v_today AND status = 'checked_in'),
    'devices_online',   (SELECT count(*) FROM kiosk_devices
                          WHERE property_id = p_property_id AND status = 'active'
                            AND last_heartbeat_at > now() - interval '3 minutes')
  );

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'name', d.name, 'location', d.location, 'status', d.status,
           'online', d.status = 'active' AND d.last_heartbeat_at > now() - interval '3 minutes',
           'last_heartbeat_at', d.last_heartbeat_at, 'paired_at', d.paired_at,
           'pairing_expires_at', CASE WHEN d.status = 'pending' THEN d.pairing_expires_at END,
           'current_step', d.current_step, 'app_version', d.app_version,
           'sessions_today', (SELECT count(*) FROM kiosk_sessions s
                               WHERE s.device_id = d.id AND (s.started_at AT TIME ZONE v_tz)::date = v_today),
           'completed_7d', (SELECT count(*) FROM kiosk_sessions s
                             WHERE s.device_id = d.id AND s.result = 'completed' AND s.started_at >= now() - interval '7 days')
         ) ORDER BY d.created_at), '[]'::jsonb)
    INTO v_devices
    FROM kiosk_devices d
   WHERE d.property_id = p_property_id AND d.status <> 'revoked';

  SELECT coalesce(jsonb_agg(x.j ORDER BY x.started_at DESC), '[]'::jsonb) INTO v_sessions FROM (
    SELECT s.started_at, jsonb_build_object(
             'id', s.id, 'flow', s.flow, 'step', s.step, 'result', s.result, 'result_reason', s.result_reason,
             'started_at', s.started_at, 'completed_at', s.completed_at,
             'duration_seconds', CASE WHEN s.completed_at IS NOT NULL
                                      THEN round(extract(epoch FROM s.completed_at - s.started_at)) END,
             'device_name', d.name, 'lookup_method', s.lookup_method,
             'reservation_id', s.reservation_id, 'confirmation_code', r.confirmation_code,
             'guest_name', g.full_name, 'room_number', rm.number,
             'amount_paid', s.amount_paid, 'deposit_status', s.deposit_status,
             'signed', s.signed_at IS NOT NULL, 'document', s.document_captured_at IS NOT NULL,
             'key_status', (SELECT c.status FROM room_access_codes c WHERE c.id = s.key_code_id)
           ) AS j
      FROM kiosk_sessions s
      LEFT JOIN kiosk_devices d ON d.id = s.device_id
      LEFT JOIN reservations r ON r.id = s.reservation_id
      LEFT JOIN hotel_guests g ON g.id = coalesce(s.guest_id, r.primary_guest_id)
      LEFT JOIN rooms rm ON rm.id = s.room_id
     WHERE s.property_id = p_property_id
     ORDER BY s.started_at DESC
     LIMIT 60
  ) x;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'room_id', l.room_id, 'room_number', rm.number, 'room_type', rt.name,
           'provider', l.provider, 'external_lock_id', l.external_lock_id, 'lock_alias', l.lock_alias,
           'has_gateway', l.has_gateway, 'battery_level', l.battery_level, 'active', l.active,
           'last_sync_at', l.last_sync_at, 'notes', l.notes,
           'active_codes', (SELECT count(*) FROM room_access_codes c
                             WHERE c.room_lock_id = l.id AND c.status IN ('active', 'expiring'))
         ) ORDER BY rm.number), '[]'::jsonb)
    INTO v_locks
    FROM room_locks l
    LEFT JOIN rooms rm ON rm.id = l.room_id
    LEFT JOIN room_types rt ON rt.id = rm.room_type_id
   WHERE l.property_id = p_property_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', rm.id, 'number', rm.number, 'floor', rm.floor, 'room_type', rt.name,
           'status', rm.status, 'housekeeping_status', rm.housekeeping_status,
           'lock_id', (SELECT l.id FROM room_locks l WHERE l.room_id = rm.id)
         ) ORDER BY rm.number), '[]'::jsonb)
    INTO v_rooms
    FROM rooms rm
    LEFT JOIN room_types rt ON rt.id = rm.room_type_id
   WHERE rm.property_id = p_property_id AND rm.active;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'room_number', rm.number, 'guest_name', g.full_name,
           'confirmation_code', r.confirmation_code, 'reservation_id', c.reservation_id,
           'code_hint', c.code_hint, 'provider', c.provider, 'method', c.method,
           'valid_from', c.valid_from, 'valid_until', c.valid_until, 'status', c.status,
           'simulated', c.simulated, 'issued_via', c.issued_via, 'last_error', c.last_error
         ) ORDER BY c.valid_until), '[]'::jsonb)
    INTO v_codes
    FROM room_access_codes c
    LEFT JOIN rooms rm ON rm.id = c.room_id
    LEFT JOIN reservations r ON r.id = c.reservation_id
    LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
   WHERE c.property_id = p_property_id AND c.status IN ('active', 'expiring');

  SELECT jsonb_build_object(
           'active', count(*) FILTER (WHERE purged_at IS NULL AND kind <> 'signature'),
           'signatures', count(*) FILTER (WHERE purged_at IS NULL AND kind = 'signature'),
           'purged_30d', count(*) FILTER (WHERE purged_at >= now() - interval '30 days'),
           'expired_pending', count(*) FILTER (WHERE purged_at IS NULL AND expires_at < now()),
           'next_expiry', min(expires_at) FILTER (WHERE purged_at IS NULL AND kind <> 'signature'),
           'accesses_30d', coalesce(sum(access_count) FILTER (WHERE captured_at >= now() - interval '30 days'), 0)
         ) INTO v_docs
    FROM kiosk_documents WHERE property_id = p_property_id;

  SELECT coalesce(jsonb_object_agg(i.kind, jsonb_build_object(
           'provider', i.provider, 'status', i.status, 'mode', i.mode,
           'usable', i.status <> 'disconnected' AND i.secrets <> '{}'::jsonb,
           'last_error', i.last_error)), '{}'::jsonb)
    INTO v_int
    FROM property_integrations i
   WHERE i.property_id = p_property_id AND i.kind IN ('payments', 'locks', 'messaging_whatsapp', 'messaging_email');

  RETURN jsonb_build_object(
    'ok', true,
    'today', v_today,
    'settings', kiosk__settings_json(v_s),
    'steps', kiosk__steps(v_s, 'checkin'),
    'kpis', v_kpis,
    'devices', v_devices,
    'sessions', v_sessions,
    'locks', v_locks,
    'rooms', v_rooms,
    'codes', v_codes,
    'documents', v_docs,
    'integrations', v_int
  );
END;
$$;

-- Detalhe de um atendimento (linha do tempo, pagamentos, documentos, chave).
CREATE OR REPLACE FUNCTION kiosk_session_detail(p_session_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v     kiosk_sessions%ROWTYPE;
  v_mgr boolean;
BEGIN
  SELECT * INTO v FROM kiosk_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  PERFORM kiosk__assert_member(v.property_id);
  v_mgr := user_role_for(v.property_id) IN ('owner', 'manager');

  RETURN jsonb_build_object(
    'ok', true,
    'session', jsonb_build_object(
      'id', v.id, 'flow', v.flow, 'step', v.step, 'result', v.result, 'result_reason', v.result_reason,
      'lookup_method', v.lookup_method, 'started_at', v.started_at, 'completed_at', v.completed_at,
      'amount_due', v.amount_due, 'amount_paid', v.amount_paid,
      'deposit_amount', v.deposit_amount, 'deposit_status', v.deposit_status,
      'terms_version', v.terms_version, 'signed_at', v.signed_at,
      'document_captured_at', v.document_captured_at,
      'guest_data', v.guest_data - 'reviewed_at',
      'reviewed_at', v.guest_data -> 'reviewed_at',
      'payments', v.payments, 'timeline', v.timeline
    ),
    'device', (SELECT jsonb_build_object('id', d.id, 'name', d.name, 'location', d.location)
                 FROM kiosk_devices d WHERE d.id = v.device_id),
    'reservation', (SELECT jsonb_build_object(
                       'id', r.id, 'confirmation_code', r.confirmation_code, 'status', r.status,
                       'check_in_date', r.check_in_date, 'check_out_date', r.check_out_date,
                       'nights', r.nights, 'adults', r.adults, 'children', r.children,
                       'guest_name', g.full_name, 'channel', r.channel)
                      FROM reservations r LEFT JOIN hotel_guests g ON g.id = coalesce(v.guest_id, r.primary_guest_id)
                     WHERE r.id = v.reservation_id),
    'room', (SELECT jsonb_build_object('id', rm.id, 'number', rm.number, 'floor', rm.floor, 'room_type', rt.name)
               FROM rooms rm LEFT JOIN room_types rt ON rt.id = rm.room_type_id WHERE rm.id = v.room_id),
    'key', (SELECT jsonb_build_object('id', c.id, 'code_hint', c.code_hint, 'status', c.status,
                                      'valid_from', c.valid_from, 'valid_until', c.valid_until,
                                      'simulated', c.simulated, 'provider', c.provider, 'method', c.method,
                                      'last_error', c.last_error, 'revoked_at', c.revoked_at)
              FROM room_access_codes c WHERE c.id = v.key_code_id),
    'documents', CASE WHEN v_mgr THEN coalesce((
                   SELECT jsonb_agg(jsonb_build_object(
                            'id', k.id, 'kind', k.kind, 'captured_at', k.captured_at,
                            'expires_at', k.expires_at, 'purged_at', k.purged_at,
                            'size_bytes', k.size_bytes, 'access_count', k.access_count,
                            'last_accessed_at', k.last_accessed_at) ORDER BY k.captured_at)
                     FROM kiosk_documents k WHERE k.session_id = v.id), '[]'::jsonb)
                 ELSE '[]'::jsonb END,
    'can_view_documents', v_mgr
  );
END;
$$;

-- Histórico do quiosque de uma reserva (para o detalhe da reserva).
CREATE OR REPLACE FUNCTION kiosk_reservation_activity(p_reservation_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prop text;
BEGIN
  SELECT property_id INTO v_prop FROM reservations WHERE id = p_reservation_id;
  IF v_prop IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  PERFORM kiosk__assert_member(v_prop);
  RETURN jsonb_build_object(
    'ok', true,
    'sessions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', s.id, 'flow', s.flow, 'step', s.step, 'result', s.result, 'result_reason', s.result_reason,
               'started_at', s.started_at, 'completed_at', s.completed_at, 'amount_paid', s.amount_paid,
               'device_name', d.name) ORDER BY s.started_at DESC)
        FROM kiosk_sessions s LEFT JOIN kiosk_devices d ON d.id = s.device_id
       WHERE s.reservation_id = p_reservation_id), '[]'::jsonb),
    'codes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', c.id, 'room_number', rm.number, 'code_hint', c.code_hint, 'status', c.status,
               'valid_from', c.valid_from, 'valid_until', c.valid_until, 'simulated', c.simulated,
               'provider', c.provider) ORDER BY c.created_at DESC)
        FROM room_access_codes c LEFT JOIN rooms rm ON rm.id = c.room_id
       WHERE c.reservation_id = p_reservation_id), '[]'::jsonb)
  );
END;
$$;

-- Acesso auditado à foto de documento. Retorna onde está o arquivo; a rota
-- do servidor gera a URL assinada (60 s).
CREATE OR REPLACE FUNCTION kiosk_document_access(p_document_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_doc   kiosk_documents%ROWTYPE;
  v_actor text;
BEGIN
  SELECT * INTO v_doc FROM kiosk_documents WHERE id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  v_actor := kiosk__assert_manager(v_doc.property_id);
  IF v_doc.purged_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'purged'); END IF;
  IF v_doc.expires_at IS NOT NULL AND v_doc.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  UPDATE kiosk_documents
     SET access_count = access_count + 1, last_accessed_at = now(), last_accessed_by = coalesce(v_actor, auth.uid()::text)
   WHERE id = p_document_id;

  PERFORM kiosk__log(v_doc.property_id, 'kiosk.document_accessed', 'kiosk_document', p_document_id,
                     coalesce(v_actor, auth.uid()::text), user_role_for(v_doc.property_id),
                     jsonb_build_object('kind', v_doc.kind, 'sessionId', v_doc.session_id));

  RETURN jsonb_build_object('ok', true, 'property_id', v_doc.property_id, 'bucket', v_doc.storage_bucket,
                            'path', v_doc.storage_path, 'mime_type', v_doc.mime_type, 'kind', v_doc.kind);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. RPCs do quiosque (service role, chamadas pelas rotas /api/kiosk)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION kiosk_device_pair(
  p_property_id text, p_code text, p_token_hash text,
  p_user_agent text DEFAULT NULL, p_ip text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hash text := kiosk__sha256(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')));
  v      kiosk_devices%ROWTYPE;
BEGIN
  IF coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  SELECT * INTO v FROM kiosk_devices
   WHERE property_id = p_property_id AND pairing_code_hash = v_hash
     AND status <> 'revoked' AND pairing_expires_at > now()
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_code'); END IF;

  UPDATE kiosk_devices
     SET status = 'active', token_hash = p_token_hash, pairing_code_hash = NULL, pairing_expires_at = NULL,
         paired_at = now(), last_heartbeat_at = now(), user_agent = left(p_user_agent, 300),
         last_ip = left(p_ip, 64), lookup_failures = 0, lookup_window_at = NULL, updated_at = now()
   WHERE id = v.id;

  PERFORM kiosk__log(v.property_id, 'kiosk.device_paired', 'kiosk_device', v.id, 'kiosk:' || v.id, 'kiosk',
                     jsonb_build_object('name', v.name));
  RETURN jsonb_build_object('ok', true, 'device',
           jsonb_build_object('id', v.id, 'name', v.name, 'location', v.location, 'property_id', v.property_id));
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_device_auth(p_token_hash text, p_ip text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v kiosk_devices%ROWTYPE;
BEGIN
  SELECT * INTO v FROM kiosk_devices WHERE token_hash = p_token_hash AND status = 'active';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'unauthorized'); END IF;
  IF v.last_heartbeat_at IS NULL OR v.last_heartbeat_at < now() - interval '20 seconds' THEN
    UPDATE kiosk_devices SET last_heartbeat_at = now(), last_ip = coalesce(left(p_ip, 64), last_ip) WHERE id = v.id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'device',
           jsonb_build_object('id', v.id, 'name', v.name, 'location', v.location, 'property_id', v.property_id));
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_heartbeat(p_device_id text, p_step text DEFAULT NULL, p_app_version text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prop    text;
  v_expired integer;
  v_s       kiosk_settings%ROWTYPE;
BEGIN
  UPDATE kiosk_devices
     SET last_heartbeat_at = now(), current_step = left(p_step, 30),
         app_version = coalesce(left(p_app_version, 30), app_version), updated_at = now()
   WHERE id = p_device_id AND status = 'active'
  RETURNING property_id INTO v_prop;
  IF v_prop IS NULL THEN RAISE EXCEPTION 'device_not_active' USING ERRCODE = '42501'; END IF;

  -- Atendimentos parados há 30 min viram "abandonado" (timeout).
  UPDATE kiosk_sessions SET result = 'abandoned', result_reason = 'timeout', updated_at = now()
   WHERE device_id = p_device_id AND result = 'in_progress' AND updated_at < now() - interval '30 minutes';
  -- Códigos vencidos.
  UPDATE room_access_codes SET status = 'expired', updated_at = now()
   WHERE property_id = v_prop AND status IN ('active', 'expiring') AND valid_until < now();

  SELECT count(*) INTO v_expired FROM kiosk_documents
   WHERE property_id = v_prop AND purged_at IS NULL AND expires_at < now();
  v_s := kiosk__settings(v_prop);

  RETURN jsonb_build_object('ok', true, 'server_time', now(), 'documents_expired', v_expired,
                            'settings_updated_at', v_s.updated_at, 'enabled', v_s.enabled);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_bootstrap(p_device_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_dev kiosk_devices%ROWTYPE;
  v_s   kiosk_settings%ROWTYPE;
  v_p   properties%ROWTYPE;
BEGIN
  SELECT * INTO v_dev FROM kiosk_devices WHERE id = p_device_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'device_not_active' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_p FROM properties WHERE id = v_dev.property_id;
  v_s := kiosk__settings(v_dev.property_id);

  RETURN jsonb_build_object(
    'ok', true,
    'device', jsonb_build_object('id', v_dev.id, 'name', v_dev.name, 'location', v_dev.location),
    'property', jsonb_build_object('id', v_p.id, 'name', v_p.name, 'location', v_p.location),
    'settings', kiosk__settings_json(v_s) - 'terms_text',
    'terms', jsonb_build_object('version', v_s.terms_version, 'text', v_s.terms_text),
    'steps', kiosk__steps(v_s, 'checkin'),
    'demo', jsonb_build_object(
      'payments', NOT EXISTS (SELECT 1 FROM property_integrations i
                               WHERE i.property_id = v_dev.property_id AND i.kind = 'payments'
                                 AND i.status <> 'disconnected' AND i.secrets <> '{}'::jsonb),
      'locks', NOT EXISTS (SELECT 1 FROM property_integrations i
                            WHERE i.property_id = v_dev.property_id AND i.kind = 'locks'
                              AND i.status <> 'disconnected' AND i.secrets <> '{}'::jsonb)
    )
  );
END;
$$;

-- Localiza a reserva (sobrenome + código/OTA, ou token de pré-check-in do QR)
-- e abre um atendimento. Falhas contam para o limite do dispositivo
-- (8 tentativas erradas em 10 min bloqueiam a busca).
CREATE OR REPLACE FUNCTION kiosk_lookup(
  p_device_id text, p_flow text, p_surname text DEFAULT NULL,
  p_code text DEFAULT NULL, p_precheckin_token text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_dev     kiosk_devices%ROWTYPE;
  v_s       kiosk_settings%ROWTYPE;
  v_res     reservations%ROWTYPE;
  v_g       hotel_guests%ROWTYPE;
  v_item    reservation_items%ROWTYPE;
  v_today   date;
  v_code    text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_surname text := kiosk__norm(p_surname);
  v_method  text := 'surname_code';
  v_session text;
  v_pre     jsonb;
  v_missing text[] := ARRAY[]::text[];
  v_room    jsonb;
BEGIN
  SELECT * INTO v_dev FROM kiosk_devices WHERE id = p_device_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_not_active' USING ERRCODE = '42501'; END IF;
  v_s := kiosk__settings(v_dev.property_id);
  IF NOT v_s.enabled THEN RETURN jsonb_build_object('ok', false, 'error', 'kiosk_disabled'); END IF;
  IF p_flow NOT IN ('checkin', 'checkout') THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_flow'); END IF;
  IF p_flow = 'checkout' AND NOT v_s.allow_checkout THEN
    RETURN jsonb_build_object('ok', false, 'error', 'checkout_disabled');
  END IF;
  IF v_dev.lookup_window_at > now() - interval '10 minutes' AND v_dev.lookup_failures >= 8 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited',
                              'retry_at', v_dev.lookup_window_at + interval '10 minutes');
  END IF;
  v_today := (now() AT TIME ZONE v_s.timezone)::date;

  IF coalesce(p_precheckin_token, '') <> '' THEN
    v_method := 'qr';
    SELECT r.* INTO v_res
      FROM reservation_checkin_tokens t JOIN reservations r ON r.id = t.reservation_id
     WHERE t.token = p_precheckin_token AND t.property_id = v_dev.property_id
       AND t.expires_at > now() - interval '3 days'
     LIMIT 1;
  ELSE
    IF length(v_code) < 4 OR length(v_surname) < 2 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_input');
    END IF;
    SELECT r.* INTO v_res
      FROM reservations r
     WHERE r.property_id = v_dev.property_id
       AND (upper(regexp_replace(r.confirmation_code, '[^A-Za-z0-9]', '', 'g')) = v_code
            OR upper(regexp_replace(coalesce(r.external_ref, ''), '[^A-Za-z0-9]', '', 'g')) = v_code)
       AND EXISTS (
         SELECT 1 FROM hotel_guests g
          WHERE g.property_id = r.property_id
            AND (g.id = r.primary_guest_id
                 OR g.id IN (SELECT gs.hotel_guest_id FROM guest_stays gs
                               JOIN reservation_items ri ON ri.id = gs.reservation_item_id
                              WHERE ri.reservation_id = r.id))
            AND (' ' || kiosk__norm(g.full_name) || ' ') LIKE ('% ' || v_surname || ' %'))
     ORDER BY r.check_in_date DESC
     LIMIT 1;
  END IF;

  IF v_res.id IS NULL THEN
    UPDATE kiosk_devices
       SET lookup_failures  = CASE WHEN lookup_window_at IS NULL OR lookup_window_at < now() - interval '10 minutes'
                                   THEN 1 ELSE lookup_failures + 1 END,
           lookup_window_at = CASE WHEN lookup_window_at IS NULL OR lookup_window_at < now() - interval '10 minutes'
                                   THEN now() ELSE lookup_window_at END
     WHERE id = v_dev.id;
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  UPDATE kiosk_devices SET lookup_failures = 0, lookup_window_at = NULL WHERE id = v_dev.id;

  -- Elegibilidade
  IF p_flow = 'checkin' THEN
    IF v_res.status = 'checked_in' THEN RETURN jsonb_build_object('ok', false, 'error', 'already_checked_in'); END IF;
    IF v_res.status <> 'confirmed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_eligible', 'status', v_res.status);
    END IF;
    IF v_res.check_in_date > v_today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'too_early', 'check_in_date', v_res.check_in_date);
    END IF;
    IF v_res.check_out_date <= v_today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_eligible', 'status', v_res.status);
    END IF;
  ELSE
    IF v_res.status = 'checked_out' THEN RETURN jsonb_build_object('ok', false, 'error', 'already_checked_out'); END IF;
    IF v_res.status <> 'checked_in' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_eligible', 'status', v_res.status);
    END IF;
    IF v_res.check_out_date > v_today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_departure_day', 'check_out_date', v_res.check_out_date);
    END IF;
  END IF;

  -- Novo atendimento encerra o anterior deste dispositivo.
  UPDATE kiosk_sessions SET result = 'abandoned', result_reason = 'superseded', updated_at = now()
   WHERE device_id = v_dev.id AND result = 'in_progress';

  v_item := kiosk__first_item(v_res.id);
  INSERT INTO kiosk_sessions (property_id, device_id, flow, reservation_id, guest_id, lookup_method,
                              step, room_id, timeline)
  VALUES (v_dev.property_id, v_dev.id, p_flow, v_res.id, v_res.primary_guest_id, v_method,
          CASE WHEN p_flow = 'checkin' THEN 'review' ELSE 'folio' END,
          CASE WHEN p_flow = 'checkout' THEN v_item.room_id END,
          jsonb_build_array(jsonb_build_object('at', now(), 'step', 'lookup', 'note', v_method)))
  RETURNING id INTO v_session;

  SELECT * INTO v_g FROM hotel_guests WHERE id = v_res.primary_guest_id;
  IF v_g.id IS NULL OR v_g.document_number IS NULL THEN v_missing := v_missing || 'document_number'::text; END IF;
  IF v_g.id IS NULL OR v_g.date_of_birth IS NULL THEN v_missing := v_missing || 'date_of_birth'::text; END IF;
  IF v_g.id IS NULL OR v_g.nationality IS NULL THEN v_missing := v_missing || 'nationality'::text; END IF;
  IF v_g.id IS NULL OR (v_g.email IS NULL AND v_g.phone IS NULL) THEN v_missing := v_missing || 'contact'::text; END IF;

  SELECT jsonb_build_object('status', p.status, 'submitted_at', p.submitted_at) INTO v_pre
    FROM reservation_pre_checkin_data p WHERE p.reservation_id = v_res.id
   ORDER BY p.submitted_at DESC LIMIT 1;

  SELECT jsonb_build_object('id', rm.id, 'number', rm.number, 'floor', rm.floor) INTO v_room
    FROM rooms rm WHERE rm.id = v_item.room_id;

  PERFORM kiosk__log(v_dev.property_id, 'kiosk.session_started', 'kiosk_session', v_session,
                     'kiosk:' || v_dev.id, 'kiosk',
                     jsonb_build_object('flow', p_flow, 'reservationId', v_res.id, 'method', v_method));

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', v_session,
    'flow', p_flow,
    'steps', kiosk__steps(v_s, p_flow),
    'reservation', jsonb_build_object(
      'id', v_res.id, 'confirmation_code', v_res.confirmation_code,
      'check_in_date', v_res.check_in_date, 'check_out_date', v_res.check_out_date,
      'nights', v_res.nights, 'adults', v_res.adults, 'children', v_res.children,
      'room_type', (SELECT rt.name FROM room_types rt WHERE rt.id = v_item.room_type_id),
      'room', v_room, 'special_requests', v_res.special_requests),
    'guest', CASE WHEN v_g.id IS NULL THEN NULL ELSE jsonb_build_object(
      'first_name', split_part(trim(v_g.full_name), ' ', 1),
      'full_name', v_g.full_name,
      'document_type', v_g.document_type,
      'document_masked', kiosk__mask_tail(v_g.document_number, 3),
      'document_country', v_g.document_country,
      'has_date_of_birth', v_g.date_of_birth IS NOT NULL,
      'nationality', v_g.nationality,
      'gender', v_g.gender,
      'email_masked', kiosk__mask_email(v_g.email),
      'phone_masked', kiosk__mask_tail(v_g.phone, 4),
      'city', v_g.city, 'state', v_g.state, 'country', v_g.country,
      'profession', v_g.profession,
      'marketing_opt_in', v_g.marketing_opt_in) END,
    'fnrh_missing', to_jsonb(v_missing),
    'pre_checkin', v_pre
  );
END;
$$;

-- Confirma/atualiza os dados FNRH do hóspede principal.
CREATE OR REPLACE FUNCTION kiosk_session_review(p_device_id text, p_session_id text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v         kiosk_sessions%ROWTYPE;
  v_s       kiosk_settings%ROWTYPE;
  v_res     reservations%ROWTYPE;
  v_g       hotel_guests%ROWTYPE;
  v_item    reservation_items%ROWTYPE;
  d         jsonb := coalesce(p_data, '{}'::jsonb);
  v_changed text[] := ARRAY[]::text[];
  v_missing text[] := ARRAY[]::text[];
  v_doctype text := nullif(lower(trim(coalesce(d ->> 'document_type', ''))), '');
  v_doc     text := nullif(upper(regexp_replace(coalesce(d ->> 'document_number', ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_nat     text := nullif(upper(left(regexp_replace(coalesce(d ->> 'nationality', ''), '[^A-Za-z]', '', 'g'), 2)), '');
  v_gender  text := nullif(lower(trim(coalesce(d ->> 'gender', ''))), '');
  v_email   text := nullif(lower(trim(coalesce(d ->> 'email', ''))), '');
  v_phone   text := nullif(regexp_replace(coalesce(d ->> 'phone', ''), '[^0-9+]', '', 'g'), '');
  v_dob     date;
  v_gid     text;
  v_next    text;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF v.flow <> 'checkin' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_flow'); END IF;
  v_s := kiosk__settings(v.property_id);

  BEGIN
    v_dob := nullif(trim(coalesce(d ->> 'date_of_birth', '')), '')::date;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date_of_birth');
  END;
  IF v_dob IS NOT NULL AND (v_dob > current_date OR v_dob < date '1900-01-01') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date_of_birth');
  END IF;
  IF v_doctype IS NOT NULL AND v_doctype NOT IN ('cpf', 'rg', 'passport', 'foreign_id', 'cnpj') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document_type');
  END IF;
  IF v_doc IS NOT NULL AND length(v_doc) NOT BETWEEN 5 AND 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document');
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_email');
  END IF;
  IF v_phone IS NOT NULL AND length(regexp_replace(v_phone, '\D', '', 'g')) NOT BETWEEN 8 AND 15 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_phone');
  END IF;
  IF v_gender IS NOT NULL AND v_gender NOT IN ('male', 'female', 'other', 'prefer_not_say') THEN
    v_gender := NULL;
  END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id FOR UPDATE;
  v_gid := v_res.primary_guest_id;

  -- Reserva sem hóspede cadastrado: cria o hóspede a partir do quiosque.
  IF v_gid IS NULL THEN
    IF coalesce(trim(d ->> 'full_name'), '') = '' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'missing_fields', 'fields', jsonb_build_array('full_name'));
    END IF;
    v_gid := 'hg-k-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
    INSERT INTO hotel_guests (id, property_id, full_name, document_country, country)
    VALUES (v_gid, v.property_id, left(trim(d ->> 'full_name'), 120), 'BR', 'BR');
    UPDATE reservations SET primary_guest_id = v_gid WHERE id = v_res.id;
    v_item := kiosk__first_item(v_res.id);
    IF v_item.id IS NOT NULL THEN
      INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
      VALUES ('gs-k-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20), v_gid, v_item.id, v.property_id,
              NOT EXISTS (SELECT 1 FROM guest_stays WHERE reservation_item_id = v_item.id AND is_primary))
      ON CONFLICT (hotel_guest_id, reservation_item_id) DO NOTHING;
    END IF;
    v_changed := v_changed || 'guest_created'::text;
  END IF;

  SELECT * INTO v_g FROM hotel_guests WHERE id = v_gid FOR UPDATE;
  IF v_doc IS NOT NULL AND v_doc IS DISTINCT FROM v_g.document_number THEN v_changed := v_changed || 'document'::text; END IF;
  IF v_dob IS NOT NULL AND v_dob IS DISTINCT FROM v_g.date_of_birth THEN v_changed := v_changed || 'date_of_birth'::text; END IF;
  IF v_nat IS NOT NULL AND v_nat IS DISTINCT FROM v_g.nationality THEN v_changed := v_changed || 'nationality'::text; END IF;
  IF v_email IS NOT NULL AND v_email IS DISTINCT FROM v_g.email THEN v_changed := v_changed || 'email'::text; END IF;
  IF v_phone IS NOT NULL AND v_phone IS DISTINCT FROM v_g.phone THEN v_changed := v_changed || 'phone'::text; END IF;
  IF nullif(trim(coalesce(d ->> 'city', '')), '') IS NOT NULL
     AND trim(d ->> 'city') IS DISTINCT FROM v_g.city THEN v_changed := v_changed || 'address'::text; END IF;
  IF v_doc IS NOT NULL AND coalesce(v_doctype, v_g.document_type, 'cpf') = 'cpf' AND NOT kiosk__cpf_valid(v_doc) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_cpf');
  END IF;

  UPDATE hotel_guests SET
    document_type    = coalesce(v_doctype, document_type),
    document_number  = coalesce(v_doc, document_number),
    document_country = coalesce(nullif(upper(left(regexp_replace(coalesce(d ->> 'document_country', ''), '[^A-Za-z]', '', 'g'), 2)), ''), document_country),
    date_of_birth    = coalesce(v_dob, date_of_birth),
    nationality      = coalesce(v_nat, nationality),
    gender           = coalesce(v_gender, gender),
    email            = coalesce(v_email, email),
    phone            = coalesce(v_phone, phone),
    address_line1    = coalesce(nullif(left(trim(coalesce(d ->> 'address', '')), 160), ''), address_line1),
    city             = coalesce(nullif(left(trim(coalesce(d ->> 'city', '')), 80), ''), city),
    state            = coalesce(nullif(upper(left(trim(coalesce(d ->> 'state', '')), 2)), ''), state),
    country          = coalesce(nullif(upper(left(regexp_replace(coalesce(d ->> 'country', ''), '[^A-Za-z]', '', 'g'), 2)), ''), country),
    zip_code         = coalesce(nullif(left(regexp_replace(coalesce(d ->> 'zip_code', ''), '[^0-9A-Za-z-]', '', 'g'), 12), ''), zip_code),
    profession       = coalesce(nullif(left(trim(coalesce(d ->> 'profession', '')), 80), ''), profession),
    marketing_opt_in = CASE WHEN d ? 'marketing_opt_in' THEN coalesce((d ->> 'marketing_opt_in')::boolean, marketing_opt_in)
                            ELSE marketing_opt_in END,
    updated_at       = now()
  WHERE id = v_gid
  RETURNING * INTO v_g;

  IF v_g.document_number IS NULL THEN v_missing := v_missing || 'document_number'::text; END IF;
  IF v_g.date_of_birth IS NULL THEN v_missing := v_missing || 'date_of_birth'::text; END IF;
  IF v_g.nationality IS NULL THEN v_missing := v_missing || 'nationality'::text; END IF;
  IF v_g.email IS NULL AND v_g.phone IS NULL THEN v_missing := v_missing || 'contact'::text; END IF;

  UPDATE kiosk_sessions SET guest_id = v_gid, updated_at = now() WHERE id = v.id;

  IF array_length(v_missing, 1) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'missing_fields', 'fields', to_jsonb(v_missing));
  END IF;

  v_next := kiosk__next_step(v_s, 'checkin', 'review');
  UPDATE kiosk_sessions SET
    step = v_next,
    guest_data = guest_data || jsonb_strip_nulls(jsonb_build_object(
      'reviewed_at', now(),
      'changed', to_jsonb(v_changed),
      'travel_purpose', nullif(left(trim(coalesce(d ->> 'travel_purpose', '')), 30), ''),
      'transport_means', nullif(left(trim(coalesce(d ->> 'transport_means', '')), 30), ''),
      'origin_city', nullif(left(trim(coalesce(d ->> 'origin_city', '')), 80), ''),
      'marketing_opt_in', CASE WHEN d ? 'marketing_opt_in' THEN (d ->> 'marketing_opt_in')::boolean END)),
    updated_at = now()
  WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'review', CASE WHEN array_length(v_changed, 1) > 0 THEN array_to_string(v_changed, ',') END);

  PERFORM kiosk__log(v.property_id, 'kiosk.guest_data_confirmed', 'hotel_guest', v_gid, 'kiosk:' || p_device_id, 'kiosk',
                     jsonb_build_object('sessionId', v.id, 'changed', to_jsonb(v_changed)));

  RETURN jsonb_build_object('ok', true, 'next_step', v_next, 'first_name', split_part(trim(v_g.full_name), ' ', 1));
END;
$$;

-- Registra foto de documento já enviada ao bucket privado.
CREATE OR REPLACE FUNCTION kiosk_document_add(
  p_device_id text, p_session_id text, p_kind text, p_path text,
  p_mime text, p_size integer, p_sha256 text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v      kiosk_sessions%ROWTYPE;
  v_s    kiosk_settings%ROWTYPE;
  v_id   text;
  v_exp  timestamptz;
  v_next text;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF p_kind NOT IN ('document_front', 'document_back') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  IF p_path IS NULL OR position(v.property_id || '/' || v.id || '/' IN p_path) <> 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_path');
  END IF;
  IF p_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_mime');
  END IF;
  v_s := kiosk__settings(v.property_id);
  v_exp := now() + make_interval(hours => v_s.document_retention_hours);

  INSERT INTO kiosk_documents (property_id, session_id, reservation_id, guest_id, kind, storage_path,
                               mime_type, size_bytes, sha256, expires_at)
  VALUES (v.property_id, v.id, v.reservation_id, v.guest_id, p_kind, p_path, p_mime,
          greatest(coalesce(p_size, 0), 0), p_sha256, v_exp)
  RETURNING id INTO v_id;

  v_next := kiosk__next_step(v_s, 'checkin', 'document');
  UPDATE kiosk_sessions SET document_captured_at = now(), step = v_next, updated_at = now() WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'document', p_kind);
  PERFORM kiosk__log(v.property_id, 'kiosk.document_captured', 'kiosk_document', v_id, 'kiosk:' || p_device_id, 'kiosk',
                     jsonb_build_object('sessionId', v.id, 'kind', p_kind, 'expiresAt', v_exp));

  RETURN jsonb_build_object('ok', true, 'document_id', v_id, 'expires_at', v_exp,
                            'retention_hours', v_s.document_retention_hours, 'next_step', v_next);
END;
$$;

-- Assinatura dos termos/FNRH (imagem PNG no bucket privado, guardada 5 anos).
CREATE OR REPLACE FUNCTION kiosk_session_sign(
  p_device_id text, p_session_id text, p_path text, p_size integer,
  p_sha256 text, p_terms_version text, p_marketing_opt_in boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v      kiosk_sessions%ROWTYPE;
  v_s    kiosk_settings%ROWTYPE;
  v_id   text;
  v_next text;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF p_path IS NULL OR position(v.property_id || '/' || v.id || '/' IN p_path) <> 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_path');
  END IF;
  v_s := kiosk__settings(v.property_id);
  IF p_terms_version IS DISTINCT FROM v_s.terms_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'terms_outdated', 'terms_version', v_s.terms_version);
  END IF;

  INSERT INTO kiosk_documents (property_id, session_id, reservation_id, guest_id, kind, storage_path,
                               mime_type, size_bytes, sha256, expires_at)
  VALUES (v.property_id, v.id, v.reservation_id, v.guest_id, 'signature', p_path, 'image/png',
          greatest(coalesce(p_size, 0), 0), p_sha256, now() + interval '5 years')
  RETURNING id INTO v_id;

  IF p_marketing_opt_in IS NOT NULL AND v.guest_id IS NOT NULL THEN
    UPDATE hotel_guests SET marketing_opt_in = p_marketing_opt_in, updated_at = now() WHERE id = v.guest_id;
  END IF;

  v_next := kiosk__next_step(v_s, 'checkin', 'signature');
  UPDATE kiosk_sessions SET signed_at = now(), terms_version = v_s.terms_version, step = v_next, updated_at = now()
   WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'signature', v_s.terms_version);
  PERFORM kiosk__log(v.property_id, 'kiosk.terms_signed', 'kiosk_session', v.id, 'kiosk:' || p_device_id, 'kiosk',
                     jsonb_build_object('termsVersion', v_s.terms_version, 'documentId', v_id));

  RETURN jsonb_build_object('ok', true, 'document_id', v_id, 'next_step', v_next);
END;
$$;

-- Valores a cobrar no quiosque (saldo e caução) + dados do pagador para o
-- gateway. Os dados do pagador ficam no servidor (não voltam ao tablet).
CREATE OR REPLACE FUNCTION kiosk_payment_quote(p_device_id text, p_session_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v        kiosk_sessions%ROWTYPE;
  v_s      kiosk_settings%ROWTYPE;
  v_res    reservations%ROWTYPE;
  v_g      hotel_guests%ROWTYPE;
  v_folio  folios%ROWTYPE;
  v_due    jsonb;
  v_bal    numeric := 0;
  v_dep    numeric := 0;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  v_s := kiosk__settings(v.property_id);
  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id;
  SELECT * INTO v_g FROM hotel_guests WHERE id = coalesce(v.guest_id, v_res.primary_guest_id);

  IF v.flow = 'checkout' THEN
    SELECT * INTO v_folio FROM folios WHERE reservation_id = v_res.id AND status = 'open'
     ORDER BY opened_at DESC LIMIT 1;
    v_bal := greatest(round(coalesce(v_folio.balance, 0), 2), 0);
    v_due := jsonb_build_object('folio_id', v_folio.id, 'charges', coalesce(v_folio.total_charges, 0),
                                'payments', coalesce(v_folio.total_payments, 0), 'due', v_bal);
  ELSE
    v_due := kiosk__stay_due(v_res.id);
    v_bal := (v_due ->> 'due')::numeric;
    IF v_s.require_deposit AND v_s.deposit_amount > 0 AND v.deposit_status NOT IN ('authorized', 'paid') THEN
      v_dep := v_s.deposit_amount;
    END IF;
  END IF;

  UPDATE kiosk_sessions SET amount_due = v_bal,
         deposit_amount = CASE WHEN v.flow = 'checkin' AND v_s.require_deposit THEN v_s.deposit_amount ELSE deposit_amount END,
         step = CASE WHEN step IN ('room', 'key', 'done') THEN step ELSE 'payment' END,
         updated_at = now()
   WHERE id = v.id;

  RETURN jsonb_build_object(
    'ok', true,
    'flow', v.flow,
    'balance_due', v_bal,
    'deposit_due', v_dep,
    'deposit_required', v_s.require_deposit AND v_s.deposit_amount > 0,
    'payment_required', v.flow = 'checkout' OR v_s.require_payment,
    'breakdown', v_due,
    'reservation', jsonb_build_object('id', v_res.id, 'confirmation_code', v_res.confirmation_code,
                                      'nights', v_res.nights),
    'payer', jsonb_build_object('name', v_g.full_name, 'email', v_g.email, 'phone', v_g.phone,
                                'cpf', CASE WHEN v_g.document_type = 'cpf' THEN v_g.document_number END),
    'amount_paid', v.amount_paid,
    'deposit_status', v.deposit_status
  );
END;
$$;

-- Registra a cobrança criada no gateway (ou simulada) para o atendimento.
CREATE OR REPLACE FUNCTION kiosk_payment_register(
  p_device_id text, p_session_id text, p_kind text, p_amount numeric,
  p_method text, p_reference text, p_simulated boolean
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v kiosk_sessions%ROWTYPE;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF p_kind NOT IN ('balance', 'deposit') OR coalesce(p_amount, 0) <= 0 OR coalesce(p_reference, '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payment');
  END IF;

  UPDATE kiosk_sessions SET
    payments = payments || jsonb_build_array(jsonb_build_object(
      'kind', p_kind, 'amount', round(p_amount, 2), 'method', p_method, 'reference', p_reference,
      'simulated', coalesce(p_simulated, false), 'status', 'pending', 'created_at', now())),
    deposit_status = CASE WHEN p_kind = 'deposit' THEN 'pending' ELSE deposit_status END,
    step = CASE WHEN step IN ('room', 'key', 'done') THEN step ELSE 'payment' END,
    updated_at = now()
  WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'payment', p_kind || ':' || CASE WHEN p_simulated THEN 'demo' ELSE p_method END);

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Confirma pagamento (webhook/polling real ou demonstração). Saldo vira
-- lançamento de pagamento no folio; caução fica no atendimento (não é
-- receita). Idempotente pela referência.
CREATE OR REPLACE FUNCTION kiosk_payment_confirm(
  p_device_id text, p_session_id text, p_kind text, p_amount numeric,
  p_method text, p_reference text, p_simulated boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v        kiosk_sessions%ROWTYPE;
  v_entry  jsonb;
  v_folio  text;
  v_item   text;
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_bal    numeric;
  v_res    reservations%ROWTYPE;
  v_pm     text := CASE p_method WHEN 'pix' THEN 'pix' WHEN 'card' THEN 'card_credit' ELSE 'other' END;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  SELECT e INTO v_entry FROM jsonb_array_elements(v.payments) e
   WHERE e ->> 'reference' = p_reference AND e ->> 'kind' = p_kind LIMIT 1;
  IF v_entry IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'payment_not_found'); END IF;
  IF v_entry ->> 'status' = 'confirmed' THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'amount_paid', v.amount_paid);
  END IF;
  IF v_amount <= 0 THEN v_amount := (v_entry ->> 'amount')::numeric; END IF;
  IF coalesce((v_entry ->> 'simulated')::boolean, false) IS DISTINCT FROM coalesce(p_simulated, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'mode_mismatch');
  END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id FOR UPDATE;

  IF p_kind = 'balance' THEN
    -- Já lançado (pelo webhook/simulação de pagamentos — migration 109 — ou
    -- por uma confirmação anterior)? Então só lê o saldo daquele folio.
    SELECT fi.folio_id INTO v_folio FROM folio_items fi
     WHERE fi.kind = 'payment' AND (fi.reference = p_reference OR fi.metadata ->> 'payment_id' = p_reference)
     LIMIT 1;
    IF v_folio IS NULL THEN
      v_folio := kiosk__ensure_folio(v_res.id, p_reference);
    END IF;
    v_item := 'fi-kiosk-' || substr(md5(p_reference), 1, 24);
    IF NOT EXISTS (SELECT 1 FROM folio_items
                    WHERE id = v_item OR (kind = 'payment'
                                          AND (reference = p_reference OR metadata ->> 'payment_id' = p_reference))) THEN
      INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price,
                               amount, tax_amount, payment_method, reference, fiscal_status, metadata)
      VALUES (v_item, v_folio, v.property_id, 'payment', now(),
              CASE WHEN p_method = 'pix' THEN 'Pix' ELSE 'Cartão' END || ' · quiosque'
                || CASE WHEN p_simulated THEN ' (demonstração)' ELSE '' END,
              1, v_amount, -v_amount, 0, v_pm, p_reference, 'not_applicable',
              jsonb_build_object('source', 'kiosk', 'session_id', v.id, 'payment_id', p_reference,
                                 'simulated', coalesce(p_simulated, false), 'flow', v.flow));
      UPDATE folios SET total_payments = total_payments + v_amount, balance = balance - v_amount, updated_at = now()
       WHERE id = v_folio
      RETURNING balance INTO v_bal;
      -- Marca a cobrança como lançada (evita lançamento duplo pelo módulo de pagamentos).
      IF EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'folio_item_id') THEN
        EXECUTE 'UPDATE payments SET folio_item_id = $1, folio_id = $2, updated_at = now()
                  WHERE id = $3 AND folio_item_id IS NULL'
          USING v_item, v_folio, p_reference;
      END IF;
    ELSE
      SELECT balance INTO v_bal FROM folios WHERE id = v_folio;
    END IF;

    UPDATE reservations SET payment_status = CASE
             WHEN v.flow = 'checkout' AND v_bal <= 0.009 THEN 'paid'
             WHEN v.flow = 'checkin' AND (kiosk__stay_due(v_res.id) ->> 'due')::numeric <= 0.009 THEN 'paid'
             ELSE 'partial' END
     WHERE id = v_res.id;

    UPDATE kiosk_sessions SET amount_paid = amount_paid + v_amount, folio_id = v_folio, updated_at = now() WHERE id = v.id;

    PERFORM kiosk__log(v.property_id, 'folio.payment_posted', 'folio', v_folio, 'kiosk:' || p_device_id, 'kiosk',
                       jsonb_build_object('amount', v_amount, 'method', v_pm, 'reference', p_reference,
                                          'simulated', coalesce(p_simulated, false), 'sessionId', v.id));
  ELSE
    UPDATE kiosk_sessions SET
      deposit_status = CASE WHEN p_method = 'pix' AND NOT coalesce(p_simulated, false) THEN 'paid' ELSE 'authorized' END,
      deposit_amount = v_amount,
      updated_at = now()
    WHERE id = v.id;
    PERFORM kiosk__log(v.property_id, 'kiosk.deposit_secured', 'kiosk_session', v.id, 'kiosk:' || p_device_id, 'kiosk',
                       jsonb_build_object('amount', v_amount, 'method', p_method, 'reference', p_reference,
                                          'simulated', coalesce(p_simulated, false)));
  END IF;

  UPDATE kiosk_sessions SET payments = (
           SELECT jsonb_agg(CASE WHEN e ->> 'reference' = p_reference AND e ->> 'kind' = p_kind
                                 THEN e || jsonb_build_object('status', 'confirmed', 'confirmed_at', now())
                                 ELSE e END ORDER BY ord)
             FROM jsonb_array_elements(payments) WITH ORDINALITY AS t(e, ord))
   WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'payment', p_kind || ':confirmed');

  SELECT * INTO v FROM kiosk_sessions WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'amount_paid', v.amount_paid, 'deposit_status', v.deposit_status,
                            'balance_due', CASE WHEN v.flow = 'checkout'
                                                THEN greatest(coalesce(v_bal, 0), 0)
                                                ELSE (kiosk__stay_due(v.reservation_id) ->> 'due')::numeric END);
END;
$$;

-- Atribui um quarto pronto (limpo/inspecionado, livre na janela da estadia).
CREATE OR REPLACE FUNCTION kiosk_room_assign(p_device_id text, p_session_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v       kiosk_sessions%ROWTYPE;
  v_s     kiosk_settings%ROWTYPE;
  v_res   reservations%ROWTYPE;
  v_item  reservation_items%ROWTYPE;
  v_room  rooms%ROWTYPE;
  v_gate  text;
  v_local timestamp;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF v.flow <> 'checkin' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_flow'); END IF;
  v_s := kiosk__settings(v.property_id);
  v_gate := kiosk__checkin_gate(v, v_s);
  IF v_gate IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v_gate); END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id FOR UPDATE;
  v_local := now() AT TIME ZONE v_s.timezone;
  IF NOT v_s.allow_early_checkin AND v_res.check_in_date = v_local::date AND v_local::time < v_s.checkin_from THEN
    RETURN jsonb_build_object('ok', false, 'error', 'early', 'available_at', to_char(v_s.checkin_from, 'HH24:MI'));
  END IF;

  SELECT * INTO v_item FROM reservation_items WHERE reservation_id = v_res.id ORDER BY created_at LIMIT 1 FOR UPDATE;
  IF v_item.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_items'); END IF;

  IF v_item.room_id IS NOT NULL THEN
    SELECT * INTO v_room FROM rooms WHERE id = v_item.room_id;
    IF NOT (v_room.active AND v_room.status IN ('available', 'reserved')
            AND v_room.housekeeping_status IN ('clean', 'inspected')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'room_not_ready', 'room_number', v_room.number);
    END IF;
  ELSE
    SELECT rm.* INTO v_room
      FROM rooms rm
     WHERE rm.property_id = v.property_id AND rm.active
       AND rm.room_type_id = v_item.room_type_id
       AND rm.status = 'available' AND rm.housekeeping_status IN ('clean', 'inspected')
       AND NOT EXISTS (
         SELECT 1 FROM reservation_items o
          WHERE o.room_id = rm.id AND o.id <> v_item.id
            AND o.status NOT IN ('cancelled', 'checked_out')
            AND daterange(o.check_in_date, o.check_out_date, '[)') && daterange(v_item.check_in_date, v_item.check_out_date, '[)'))
       AND NOT EXISTS (
         SELECT 1 FROM room_blocks b
          WHERE b.room_id = rm.id AND b.status = 'active'
            AND daterange(b.start_date, b.end_date, '[]') && daterange(v_item.check_in_date, v_item.check_out_date, '[)'))
     ORDER BY (EXISTS (SELECT 1 FROM room_locks l WHERE l.room_id = rm.id AND l.active)) DESC,
              (rm.housekeeping_status = 'inspected') DESC,
              rm.number
     LIMIT 1
     FOR UPDATE SKIP LOCKED;

    IF v_room.id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_room_ready');
    END IF;
    UPDATE reservation_items SET room_id = v_room.id, status = 'assigned' WHERE id = v_item.id;
  END IF;

  UPDATE kiosk_sessions SET room_id = v_room.id, step = 'room', updated_at = now() WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'room', v_room.number);

  RETURN jsonb_build_object(
    'ok', true,
    'room', jsonb_build_object(
      'id', v_room.id, 'number', v_room.number, 'floor', v_room.floor,
      'room_type', (SELECT rt.name FROM room_types rt WHERE rt.id = v_room.room_type_id)),
    'has_lock', EXISTS (SELECT 1 FROM room_locks l WHERE l.room_id = v_room.id AND l.active)
  );
END;
$$;

-- Efetiva o check-in (mesma semântica de check_in_reservation, sem sessão
-- de usuário): reserva in-house, quarto ocupado, diárias no folio.
CREATE OR REPLACE FUNCTION kiosk_checkin_complete(p_device_id text, p_session_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v        kiosk_sessions%ROWTYPE;
  v_s      kiosk_settings%ROWTYPE;
  v_res    reservations%ROWTYPE;
  v_item   reservation_items%ROWTYPE;
  v_room   rooms%ROWTYPE;
  v_g      hotel_guests%ROWTYPE;
  v_lock   room_locks%ROWTYPE;
  v_gate   text;
  v_folio  text;
  v_posted integer := 0;
  v_actor  text := 'kiosk:' || p_device_id;
  v_from   timestamptz := date_trunc('minute', now());
  v_until  timestamptz;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF v.flow <> 'checkin' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_flow'); END IF;
  v_s := kiosk__settings(v.property_id);
  v_gate := kiosk__checkin_gate(v, v_s);
  IF v_gate IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v_gate); END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id FOR UPDATE;
  IF v_res.status NOT IN ('confirmed', 'tentative') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_eligible', 'status', v_res.status);
  END IF;
  SELECT * INTO v_item FROM reservation_items WHERE reservation_id = v_res.id ORDER BY created_at LIMIT 1 FOR UPDATE;
  IF v_item.room_id IS NULL OR v_item.room_id IS DISTINCT FROM v.room_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'room_required');
  END IF;
  SELECT * INTO v_room FROM rooms WHERE id = v_item.room_id FOR UPDATE;

  -- Folio: usa o aberto; cria se a reserva não estiver quitada.
  SELECT id INTO v_folio FROM folios WHERE reservation_id = v_res.id AND status = 'open'
   ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
  IF v_folio IS NULL AND v_res.payment_status <> 'paid' THEN
    v_folio := kiosk__ensure_folio(v_res.id);
  END IF;

  UPDATE reservations SET status = 'checked_in', checked_in_at = now() WHERE id = v_res.id;
  UPDATE reservation_items SET status = 'in_house' WHERE id = v_item.id;
  UPDATE rooms SET status = 'occupied' WHERE id = v_room.id;

  IF v_res.primary_guest_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM guest_stays WHERE reservation_item_id = v_item.id AND hotel_guest_id = v_res.primary_guest_id
  ) THEN
    INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
    VALUES ('gs-k-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20), v_res.primary_guest_id, v_item.id,
            v.property_id, NOT EXISTS (SELECT 1 FROM guest_stays WHERE reservation_item_id = v_item.id AND is_primary));
  END IF;
  UPDATE guest_stays SET actual_check_in_at = now() WHERE reservation_item_id = v_item.id;

  IF v_folio IS NOT NULL THEN
    v_posted := kiosk__post_nightlies(v_folio, v_res.id);
  END IF;

  v_until := ((v_res.check_out_date + v_s.checkout_until)::timestamp) AT TIME ZONE v_s.timezone;
  IF v_until <= v_from THEN v_until := v_from + interval '2 hours'; END IF;

  UPDATE kiosk_sessions SET step = 'key', result = 'completed', completed_at = now(),
         folio_id = coalesce(v_folio, folio_id), updated_at = now()
   WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'checked_in', v_room.number);

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('reservation.checked_in', 'operations', v.property_id, v_actor, 'kiosk', 'reservation', v_res.id,
          jsonb_build_object('roomId', v_room.id, 'postedNights', v_posted, 'via', 'kiosk', 'sessionId', v.id));
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('room.status_changed', 'operations', v.property_id, v_actor, 'kiosk', 'room', v_room.id,
          jsonb_build_object('status', 'occupied', 'reason', 'check_in', 'via', 'kiosk'));
  PERFORM kiosk__log(v.property_id, 'kiosk.checkin_completed', 'kiosk_session', v.id, v_actor, 'kiosk',
                     jsonb_build_object('reservationId', v_res.id, 'roomId', v_room.id,
                                        'durationSeconds', round(extract(epoch FROM now() - v.started_at))));

  SELECT * INTO v_g FROM hotel_guests WHERE id = coalesce(v.guest_id, v_res.primary_guest_id);
  SELECT * INTO v_lock FROM room_locks WHERE room_id = v_room.id AND active;

  RETURN jsonb_build_object(
    'ok', true,
    'reservation_id', v_res.id,
    'confirmation_code', v_res.confirmation_code,
    'folio_id', v_folio,
    'room', jsonb_build_object('id', v_room.id, 'number', v_room.number, 'floor', v_room.floor,
                               'room_type', (SELECT rt.name FROM room_types rt WHERE rt.id = v_room.room_type_id)),
    'lock', CASE WHEN v_lock.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', v_lock.id, 'provider', v_lock.provider, 'external_lock_id', v_lock.external_lock_id,
              'has_gateway', v_lock.has_gateway, 'alias', v_lock.lock_alias) END,
    'key_delivery', v_s.key_delivery,
    'pickup_instructions', v_s.pickup_instructions,
    'valid_from', v_from,
    'valid_until', v_until,
    'check_out_date', v_res.check_out_date,
    'checkout_until', to_char(v_s.checkout_until, 'HH24:MI'),
    'guest', jsonb_build_object('first_name', split_part(trim(coalesce(v_g.full_name, '')), ' ', 1),
                                'full_name', v_g.full_name, 'email', v_g.email, 'phone', v_g.phone)
  );
END;
$$;

-- Registra a chave emitida (ou a falha) para a estadia.
CREATE OR REPLACE FUNCTION kiosk_access_code_record(
  p_property_id text, p_reservation_id text, p_room_id text, p_room_lock_id text,
  p_session_id text, p_provider text, p_code text, p_external_id text, p_method text,
  p_valid_from timestamptz, p_valid_until timestamptz, p_simulated boolean,
  p_status text DEFAULT 'active', p_error text DEFAULT NULL, p_issued_via text DEFAULT 'kiosk'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM reservations WHERE id = p_reservation_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  INSERT INTO room_access_codes (property_id, room_id, room_lock_id, reservation_id, session_id, provider, code,
                                 code_hint, external_code_id, method, valid_from, valid_until, status, simulated,
                                 issued_via, last_error)
  VALUES (p_property_id, p_room_id, p_room_lock_id, p_reservation_id, p_session_id, p_provider, p_code,
          CASE WHEN p_code IS NOT NULL THEN '••••' || right(p_code, 2) END, p_external_id, p_method,
          p_valid_from, p_valid_until, coalesce(p_status, 'active'), coalesce(p_simulated, false),
          coalesce(p_issued_via, 'kiosk'), p_error)
  RETURNING id INTO v_id;

  IF p_session_id IS NOT NULL THEN
    UPDATE kiosk_sessions SET key_code_id = v_id, updated_at = now()
     WHERE id = p_session_id AND property_id = p_property_id;
    PERFORM kiosk__timeline(p_session_id, 'key', CASE WHEN p_status = 'failed' THEN 'failed'
                                                     WHEN p_simulated THEN 'demo' ELSE p_provider END);
  END IF;

  PERFORM kiosk__log(p_property_id, CASE WHEN p_status = 'failed' THEN 'lock.code_failed' ELSE 'lock.code_issued' END,
                     'room_access_code', v_id, coalesce('kiosk-session:' || p_session_id, 'system'), 'kiosk',
                     jsonb_build_object('roomId', p_room_id, 'reservationId', p_reservation_id, 'provider', p_provider,
                                        'simulated', coalesce(p_simulated, false), 'validUntil', p_valid_until,
                                        'error', p_error));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION kiosk_access_code_set_status(p_code_id text, p_status text, p_error text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v room_access_codes%ROWTYPE;
BEGIN
  UPDATE room_access_codes SET
    status = p_status,
    last_error = p_error,
    revoked_at = CASE WHEN p_status = 'revoked' THEN now() ELSE revoked_at END,
    updated_at = now()
  WHERE id = p_code_id
  RETURNING * INTO v;
  IF v.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF p_status IN ('revoked', 'expiring') THEN
    PERFORM kiosk__log(v.property_id, 'lock.code_revoked', 'room_access_code', v.id, 'system', 'kiosk',
                       jsonb_build_object('status', p_status, 'reservationId', v.reservation_id, 'note', p_error));
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Check-out: folio para revisão (lança diárias pendentes antes).
CREATE OR REPLACE FUNCTION kiosk_checkout_folio(p_device_id text, p_session_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v       kiosk_sessions%ROWTYPE;
  v_res   reservations%ROWTYPE;
  v_folio folios%ROWTYPE;
  v_g     hotel_guests%ROWTYPE;
  v_lines jsonb;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF v.flow <> 'checkout' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_flow'); END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id;
  SELECT * INTO v_g FROM hotel_guests WHERE id = coalesce(v.guest_id, v_res.primary_guest_id);
  SELECT * INTO v_folio FROM folios WHERE reservation_id = v_res.id AND status = 'open'
   ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  IF v_folio.id IS NOT NULL THEN
    PERFORM kiosk__post_nightlies(v_folio.id, v_res.id);
    SELECT * INTO v_folio FROM folios WHERE id = v_folio.id;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', fi.id, 'kind', fi.kind, 'description', fi.description, 'posted_at', fi.posted_at,
             'quantity', fi.quantity, 'amount', fi.amount, 'payment_method', fi.payment_method)
             ORDER BY fi.posted_at, fi.created_at), '[]'::jsonb)
      INTO v_lines
      FROM folio_items fi
     WHERE fi.folio_id = v_folio.id AND NOT coalesce(fi.voided, false) AND fi.voids_item_id IS NULL;
  END IF;

  UPDATE kiosk_sessions SET folio_id = v_folio.id, amount_due = greatest(coalesce(v_folio.balance, 0), 0),
         step = 'folio', updated_at = now()
   WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'folio', NULL);

  RETURN jsonb_build_object(
    'ok', true,
    'folio_id', v_folio.id,
    'lines', coalesce(v_lines, '[]'::jsonb),
    'charges', coalesce(v_folio.total_charges, 0),
    'payments', coalesce(v_folio.total_payments, 0),
    'balance', coalesce(v_folio.balance, 0),
    'balance_due', greatest(round(coalesce(v_folio.balance, 0), 2), 0),
    'guest', jsonb_build_object('first_name', split_part(trim(coalesce(v_g.full_name, '')), ' ', 1),
                                'email_masked', kiosk__mask_email(v_g.email)),
    'reservation', jsonb_build_object('confirmation_code', v_res.confirmation_code, 'nights', v_res.nights,
                                      'check_in_date', v_res.check_in_date, 'check_out_date', v_res.check_out_date),
    'room_number', (SELECT rm.number FROM rooms rm WHERE rm.id = v.room_id),
    'deposit_pending', EXISTS (SELECT 1 FROM kiosk_sessions s
                                WHERE s.reservation_id = v_res.id AND s.flow = 'checkin'
                                  AND s.deposit_status IN ('authorized', 'paid'))
  );
END;
$$;

-- Encerra a estadia (mesma semântica de check_out_reservation). Retorna as
-- chaves ativas para o servidor revogar no provedor.
CREATE OR REPLACE FUNCTION kiosk_checkout_complete(p_device_id text, p_session_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v       kiosk_sessions%ROWTYPE;
  v_res   reservations%ROWTYPE;
  v_item  reservation_items%ROWTYPE;
  v_folio folios%ROWTYPE;
  v_actor text := 'kiosk:' || p_device_id;
  v_codes jsonb;
  v_g     hotel_guests%ROWTYPE;
  v_dep   boolean;
BEGIN
  v := kiosk__session(p_device_id, p_session_id);
  IF v.flow <> 'checkout' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_flow'); END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id FOR UPDATE;
  IF v_res.status <> 'checked_in' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_eligible', 'status', v_res.status);
  END IF;
  SELECT * INTO v_item FROM reservation_items WHERE reservation_id = v_res.id ORDER BY created_at LIMIT 1 FOR UPDATE;
  SELECT * INTO v_folio FROM folios WHERE reservation_id = v_res.id AND status = 'open'
   ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  IF v_folio.id IS NOT NULL THEN
    PERFORM kiosk__post_nightlies(v_folio.id, v_res.id);
    SELECT * INTO v_folio FROM folios WHERE id = v_folio.id;
    IF v_folio.balance > 0.005 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'balance_due', 'balance', v_folio.balance);
    END IF;
  END IF;

  UPDATE reservations SET status = 'checked_out', checked_out_at = now() WHERE id = v_res.id;
  IF v_item.id IS NOT NULL THEN
    UPDATE reservation_items SET status = 'checked_out' WHERE id = v_item.id;
    UPDATE guest_stays SET actual_check_out_at = now() WHERE reservation_item_id = v_item.id;
  END IF;
  IF v_item.room_id IS NOT NULL THEN
    UPDATE rooms SET status = 'cleaning', housekeeping_status = 'dirty' WHERE id = v_item.room_id;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('room.status_changed', 'operations', v.property_id, v_actor, 'kiosk', 'room', v_item.room_id,
            jsonb_build_object('status', 'cleaning', 'reason', 'departure', 'via', 'kiosk'));
  END IF;
  IF v_folio.id IS NOT NULL THEN
    UPDATE folios SET status = 'settled', closed_at = now(), settled_at = now() WHERE id = v_folio.id;
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('folio.settled', 'finance-intel', v.property_id, v_actor, 'kiosk', 'folio', v_folio.id,
            jsonb_build_object('via', 'kiosk'));
  END IF;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('reservation.checked_out', 'operations', v.property_id, v_actor, 'kiosk', 'reservation', v_res.id,
          jsonb_build_object('via', 'kiosk', 'sessionId', v.id));

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'provider', c.provider, 'method', c.method, 'simulated', c.simulated,
           'external_code_id', c.external_code_id, 'room_lock_id', c.room_lock_id)), '[]'::jsonb)
    INTO v_codes
    FROM room_access_codes c
   WHERE c.reservation_id = v_res.id AND c.status IN ('active', 'expiring');

  v_dep := EXISTS (SELECT 1 FROM kiosk_sessions s WHERE s.reservation_id = v_res.id AND s.flow = 'checkin'
                     AND s.deposit_status IN ('authorized', 'paid'));
  IF v_dep THEN
    -- Liberação/estorno da caução fica com a recepção (aviso).
    INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
    VALUES ('ntf-ksk-' || replace(gen_random_uuid()::text, '-', ''), v.property_id, 'kiosk_deposit',
            'Caução a liberar · ' || v_res.confirmation_code,
            'Check-out expresso concluído no quiosque. Libere ou estorne a caução.',
            ARRAY['owner', 'manager', 'staff'], '/manager/kiosk?s=' || v.id, 'normal', 'Wallet');
  END IF;

  UPDATE kiosk_sessions SET step = 'done', result = 'completed', completed_at = now(),
         folio_id = coalesce(v_folio.id, folio_id), updated_at = now()
   WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, 'checked_out', NULL);
  PERFORM kiosk__log(v.property_id, 'kiosk.checkout_completed', 'kiosk_session', v.id, v_actor, 'kiosk',
                     jsonb_build_object('reservationId', v_res.id,
                                        'durationSeconds', round(extract(epoch FROM now() - v.started_at))));

  SELECT * INTO v_g FROM hotel_guests WHERE id = coalesce(v.guest_id, v_res.primary_guest_id);
  RETURN jsonb_build_object('ok', true, 'reservation_id', v_res.id, 'folio_id', v_folio.id, 'codes', v_codes,
                            'deposit_pending', v_dep,
                            'guest', jsonb_build_object('first_name', split_part(trim(coalesce(v_g.full_name, '')), ' ', 1)));
END;
$$;

-- Encerra o atendimento sem concluir (desistência, timeout, recepção).
CREATE OR REPLACE FUNCTION kiosk_session_finish(p_device_id text, p_session_id text, p_result text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v     kiosk_sessions%ROWTYPE;
  v_res reservations%ROWTYPE;
  v_g   hotel_guests%ROWTYPE;
BEGIN
  IF p_result NOT IN ('abandoned', 'handed_off', 'failed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_result');
  END IF;
  SELECT * INTO v FROM kiosk_sessions WHERE id = p_session_id AND device_id = p_device_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'session_not_found'); END IF;
  IF v.result <> 'in_progress' THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;

  UPDATE kiosk_sessions SET result = p_result, result_reason = left(p_reason, 60), updated_at = now() WHERE id = v.id;
  PERFORM kiosk__timeline(v.id, p_result, left(p_reason, 60));

  IF p_result = 'handed_off' THEN
    SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id;
    SELECT * INTO v_g FROM hotel_guests WHERE id = coalesce(v.guest_id, v_res.primary_guest_id);
    INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
    VALUES ('ntf-ksk-' || replace(gen_random_uuid()::text, '-', ''), v.property_id, 'kiosk_handoff',
            'Quiosque · ' || split_part(trim(coalesce(v_g.full_name, 'Hóspede')), ' ', 1) || ' precisa de você',
            CASE left(p_reason, 60)
              WHEN 'no_room_ready'  THEN 'Nenhum quarto pronto para ' || coalesce(v_res.confirmation_code, 'a reserva') || '.'
              WHEN 'room_not_ready' THEN 'Quarto designado ainda não liberado · ' || coalesce(v_res.confirmation_code, '') || '.'
              WHEN 'early'          THEN 'Chegada antes do horário de check-in · ' || coalesce(v_res.confirmation_code, '') || '.'
              WHEN 'payment_failed' THEN 'Pagamento não concluído no quiosque · ' || coalesce(v_res.confirmation_code, '') || '.'
              ELSE 'Atendimento encaminhado à recepção · ' || coalesce(v_res.confirmation_code, '') || '.'
            END,
            ARRAY['owner', 'manager', 'staff'], '/manager/kiosk?s=' || v.id, 'high', 'Tablet');
  END IF;

  PERFORM kiosk__log(v.property_id, 'kiosk.session_' || p_result, 'kiosk_session', v.id, 'kiosk:' || p_device_id, 'kiosk',
                     jsonb_build_object('reason', left(p_reason, 60), 'step', v.step));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Nota livre na linha do tempo (chave enviada, recibo enviado…). Vale para
-- atendimentos do mesmo dispositivo nos últimos 30 min, mesmo concluídos.
CREATE OR REPLACE FUNCTION kiosk_session_note(p_device_id text, p_session_id text, p_step text, p_note text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM kiosk_sessions WHERE id = p_session_id AND device_id = p_device_id
                   AND updated_at > now() - interval '30 minutes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;
  PERFORM kiosk__timeline(p_session_id, left(p_step, 30), left(p_note, 120));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Contato do hóspede + chave ativa para envio por WhatsApp/e-mail (servidor).
CREATE OR REPLACE FUNCTION kiosk_session_contact(p_device_id text, p_session_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v     kiosk_sessions%ROWTYPE;
  v_res reservations%ROWTYPE;
  v_g   hotel_guests%ROWTYPE;
  v_p   properties%ROWTYPE;
  v_c   room_access_codes%ROWTYPE;
  v_f   folios%ROWTYPE;
BEGIN
  SELECT * INTO v FROM kiosk_sessions WHERE id = p_session_id AND device_id = p_device_id
     AND updated_at > now() - interval '30 minutes';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'session_not_found'); END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v.reservation_id;
  SELECT * INTO v_g FROM hotel_guests WHERE id = coalesce(v.guest_id, v_res.primary_guest_id);
  SELECT * INTO v_p FROM properties WHERE id = v.property_id;
  SELECT * INTO v_c FROM room_access_codes WHERE id = v.key_code_id;
  SELECT * INTO v_f FROM folios WHERE id = v.folio_id;
  RETURN jsonb_build_object(
    'ok', true, 'flow', v.flow, 'result', v.result, 'property_id', v.property_id, 'property_name', v_p.name,
    'reservation_id', v_res.id, 'confirmation_code', v_res.confirmation_code,
    'check_out_date', v_res.check_out_date,
    'guest_id', v_g.id, 'first_name', split_part(trim(coalesce(v_g.full_name, '')), ' ', 1),
    'full_name', v_g.full_name, 'email', v_g.email, 'phone', v_g.phone,
    'room_number', (SELECT number FROM rooms WHERE id = v.room_id),
    'code', CASE WHEN v_c.status IN ('active', 'expiring') THEN v_c.code END,
    'code_valid_until', v_c.valid_until, 'code_simulated', v_c.simulated,
    'folio', CASE WHEN v_f.id IS NULL THEN NULL ELSE jsonb_build_object(
               'id', v_f.id, 'charges', v_f.total_charges, 'payments', v_f.total_payments, 'balance', v_f.balance) END
  );
END;
$$;

-- Purga de documentos vencidos (servidor remove do bucket e marca aqui).
CREATE OR REPLACE FUNCTION kiosk_documents_expired(p_property_id text DEFAULT NULL, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'property_id', property_id,
                                               'bucket', storage_bucket, 'path', storage_path)), '[]'::jsonb)
    FROM (SELECT * FROM kiosk_documents
           WHERE purged_at IS NULL AND expires_at < now()
             AND (p_property_id IS NULL OR property_id = p_property_id)
           ORDER BY expires_at
           LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) d
$$;

CREATE OR REPLACE FUNCTION kiosk_documents_mark_purged(p_ids text[], p_reason text DEFAULT 'retention')
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n integer := 0;
BEGIN
  UPDATE kiosk_documents SET purged_at = now(), expires_at = least(coalesce(expires_at, now()), now())
   WHERE id = ANY(p_ids) AND purged_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    SELECT 'kiosk.documents_purged', 'operations', property_id, 'system', 'kiosk', 'kiosk_document', NULL,
           jsonb_build_object('count', count(*), 'reason', left(p_reason, 30))
      FROM kiosk_documents WHERE id = ANY(p_ids) AND purged_at >= now() - interval '1 minute'
     GROUP BY property_id;
  END IF;
  RETURN v_n;
END;
$$;

-- Atualiza bateria/gateway das fechaduras mapeadas após sincronizar com o provedor.
CREATE OR REPLACE FUNCTION kiosk_locks_sync_apply(p_property_id text, p_provider text, p_locks jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n integer := 0;
BEGIN
  UPDATE room_locks l SET
    battery_level = CASE WHEN (x ->> 'battery') ~ '^\d+$' THEN least(100, (x ->> 'battery')::int) ELSE l.battery_level END,
    has_gateway   = coalesce((x ->> 'has_gateway')::boolean, l.has_gateway),
    lock_alias    = coalesce(l.lock_alias, nullif(x ->> 'alias', '')),
    last_sync_at  = now(),
    updated_at    = now()
  FROM jsonb_array_elements(coalesce(p_locks, '[]'::jsonb)) AS x
  WHERE l.property_id = p_property_id AND l.provider = p_provider AND l.external_lock_id = x ->> 'id';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 7. GRANTs de função
-- ═══════════════════════════════════════════════════════════════════

-- Helpers: ninguém além do dono/service role.
REVOKE ALL ON FUNCTION kiosk__sha256(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__norm(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__mask_email(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__mask_tail(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__cpf_valid(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__new_pairing_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__log(text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__assert_manager(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__assert_member(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__settings(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__settings_json(kiosk_settings) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__steps(kiosk_settings, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__next_step(kiosk_settings, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__timeline(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__session(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__first_item(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__nightly_total(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__folio_is_legacy(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__stay_due(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__post_nightlies(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__ensure_folio(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk__checkin_gate(kiosk_sessions, kiosk_settings) FROM PUBLIC, anon, authenticated;

-- Gerência (sessão do usuário; cada RPC checa papel/membership).
REVOKE ALL ON FUNCTION kiosk_manager_check(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_device_create(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_device_new_code(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_device_revoke(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_settings_save(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION room_lock_save(text, text, text, text, boolean, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION room_lock_delete(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_dashboard(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_session_detail(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_reservation_activity(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION kiosk_document_access(text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION kiosk_manager_check(text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_device_create(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_device_new_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_device_revoke(text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_settings_save(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION room_lock_save(text, text, text, text, boolean, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION room_lock_delete(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_dashboard(text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_session_detail(text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_reservation_activity(text) TO authenticated;
GRANT EXECUTE ON FUNCTION kiosk_document_access(text) TO authenticated;

-- Quiosque: só service role (rotas /api/kiosk após validar o token).
REVOKE ALL ON FUNCTION kiosk_device_pair(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_device_auth(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_heartbeat(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_bootstrap(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_lookup(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_session_review(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_document_add(text, text, text, text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_session_sign(text, text, text, integer, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_payment_quote(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_payment_register(text, text, text, numeric, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_payment_confirm(text, text, text, numeric, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_room_assign(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_checkin_complete(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_access_code_record(text, text, text, text, text, text, text, text, text, timestamptz, timestamptz, boolean, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_access_code_set_status(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_checkout_folio(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_checkout_complete(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_session_finish(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_session_note(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_session_contact(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_documents_expired(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_documents_mark_purged(text[], text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION kiosk_locks_sync_apply(text, text, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION kiosk_device_pair(text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_device_auth(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_heartbeat(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_bootstrap(text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_lookup(text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_session_review(text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_document_add(text, text, text, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_session_sign(text, text, text, integer, text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_payment_quote(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_payment_register(text, text, text, numeric, text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_payment_confirm(text, text, text, numeric, text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_room_assign(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_checkin_complete(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_access_code_record(text, text, text, text, text, text, text, text, text, timestamptz, timestamptz, boolean, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_access_code_set_status(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_checkout_folio(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_checkout_complete(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_session_finish(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_session_note(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_session_contact(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_documents_expired(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_documents_mark_purged(text[], text) TO service_role;
GRANT EXECUTE ON FUNCTION kiosk_locks_sync_apply(text, text, jsonb) TO service_role;

-- ═══════════════════════════════════════════════════════════════════
-- 8. Seed demo (hc-demo-01)
-- ═══════════════════════════════════════════════════════════════════
-- Datas relativas a now()/CURRENT_DATE. Os atendimentos concluídos usam o
-- checked_in_at real das reservas in-house (migration 095) para manter a
-- história coerente. Tokens dos dispositivos demo são hashes de valores
-- aleatórios descartados: para usar um tablet, gere um código novo.

INSERT INTO kiosk_settings (property_id, enabled, require_document, require_signature, require_payment,
                            require_deposit, deposit_amount, allow_checkout, allow_early_checkin,
                            checkin_from, checkout_until, key_delivery, pickup_instructions,
                            idle_timeout_seconds, document_retention_hours, terms_version)
VALUES ('hc-demo-01', true, true, true, true, true, 300.00, true, false, '14:00', '12:00', 'digital',
        'Seu cartão-chave reserva está no envelope com seu nome, na bandeja de madeira ao lado do quiosque.',
        90, 72, '2026.11')
ON CONFLICT (property_id) DO NOTHING;

INSERT INTO kiosk_devices (id, property_id, name, location, status, token_hash, paired_at, last_heartbeat_at,
                           user_agent, app_version, current_step, created_at, updated_at)
VALUES
  ('kd-demo-lobby', 'hc-demo-01', 'Totem do lobby', 'Lobby · ao lado da recepção', 'active',
   kiosk__sha256(gen_random_uuid()::text || clock_timestamp()::text),
   now() - interval '21 days', now() - interval '35 seconds',
   'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', '2026.11.2', 'attract',
   now() - interval '21 days', now() - interval '35 seconds'),
  ('kd-demo-varanda', 'hc-demo-01', 'iPad da varanda', 'Varanda · entrada lateral', 'active',
   kiosk__sha256(gen_random_uuid()::text || clock_timestamp()::text || 'v'),
   now() - interval '9 days', now() - interval '3 hours 12 minutes',
   'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', '2026.11.2', 'attract',
   now() - interval '9 days', now() - interval '3 hours 12 minutes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO room_locks (id, property_id, room_id, provider, external_lock_id, lock_alias, has_gateway,
                        battery_level, active, last_sync_at, notes)
VALUES
  ('rl-demo-101', 'hc-demo-01', 'rm-101', 'ttlock', '18294031', 'Quarto 101 · S31', true,  86, true, now() - interval '2 hours', NULL),
  ('rl-demo-102', 'hc-demo-01', 'rm-102', 'ttlock', '18294044', 'Quarto 102 · S31', true,  74, true, now() - interval '2 hours', NULL),
  ('rl-demo-104', 'hc-demo-01', 'rm-104', 'ttlock', '18294057', 'Quarto 104 · S31', true,  91, true, now() - interval '2 hours', NULL),
  ('rl-demo-105', 'hc-demo-01', 'rm-105', 'ttlock', '18294063', 'Quarto 105 · S31', false, 38, true, now() - interval '2 hours', 'Sem gateway · senha offline por período'),
  ('rl-demo-202', 'hc-demo-01', 'rm-202', 'ttlock', '18301120', 'Quarto 202 · K5',  true,  67, true, now() - interval '2 hours', NULL),
  ('rl-demo-302', 'hc-demo-01', 'rm-302', 'ttlock', '18301187', 'Suíte 302 · K5',   true,  22, true, now() - interval '2 hours', 'Trocar pilhas AA na próxima arrumação')
ON CONFLICT (id) DO NOTHING;

-- 8 atendimentos: 5 check-ins concluídos (in-house), 1 check-in abandonado,
-- 1 encaminhado à recepção hoje (quarto ainda não pronto) e 1 check-out
-- expresso interrompido hoje na revisão do folio.
INSERT INTO kiosk_sessions (id, property_id, device_id, flow, reservation_id, guest_id, lookup_method, step,
                            result, result_reason, room_id, folio_id, amount_due, amount_paid, deposit_amount,
                            deposit_status, payments, guest_data, terms_version, signed_at,
                            document_captured_at, timeline, started_at, updated_at, completed_at)
SELECT v.id, 'hc-demo-01', v.device_id, v.flow, v.reservation_id, v.guest_id, v.lookup_method, v.step,
       v.result, v.result_reason, v.room_id, v.folio_id, v.amount_due, v.amount_paid, v.deposit_amount,
       v.deposit_status,
       CASE WHEN v.amount_paid > 0 OR v.deposit_status <> 'none' THEN jsonb_build_array(
              jsonb_build_object('kind', 'deposit', 'amount', 300, 'method', 'card', 'reference', 'demo-dep-' || v.id,
                                 'simulated', true, 'status', CASE WHEN v.deposit_status = 'authorized' THEN 'confirmed' ELSE 'pending' END,
                                 'created_at', v.t0 + interval '3 minutes'))
            ELSE '[]'::jsonb END,
       jsonb_strip_nulls(jsonb_build_object('reviewed_at', CASE WHEN v.flow = 'checkin' AND v.step <> 'review' THEN v.t0 + interval '70 seconds' END,
                                            'changed', '[]'::jsonb, 'travel_purpose', v.purpose,
                                            'transport_means', v.transport, 'origin_city', v.origin)),
       CASE WHEN v.signed THEN '2026.11' END,
       CASE WHEN v.signed THEN v.t0 + interval '2 minutes 30 seconds' END,
       CASE WHEN v.doc THEN v.t0 + interval '1 minute 50 seconds' END,
       v.timeline,
       v.t0, coalesce(v.t1, v.t0 + interval '2 minutes'), v.t1
FROM (
  SELECT 'ks-demo-01' AS id, 'kd-demo-lobby' AS device_id, 'checkin' AS flow, 's95-r-03' AS reservation_id,
         'hg-s95-10' AS guest_id, 'surname_code' AS lookup_method, 'key' AS step, 'completed' AS result,
         NULL::text AS result_reason, 'rm-101' AS room_id, 's95-f-03' AS folio_id, 0::numeric AS amount_due,
         0::numeric AS amount_paid, 300::numeric AS deposit_amount, 'authorized' AS deposit_status,
         'business' AS purpose, 'plane' AS transport, 'Belo Horizonte' AS origin, true AS signed, true AS doc,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-03'), now() - interval '1 day') - interval '4 minutes 10 seconds' AS t0,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-03'), now() - interval '1 day') AS t1,
         '[{"step":"lookup","note":"surname_code"},{"step":"review"},{"step":"document","note":"document_front"},{"step":"signature","note":"2026.11"},{"step":"payment","note":"deposit:confirmed"},{"step":"room","note":"101"},{"step":"checked_in","note":"101"},{"step":"key","note":"demo"}]'::jsonb AS timeline
  UNION ALL
  SELECT 'ks-demo-02', 'kd-demo-lobby', 'checkin', 's95-r-07', 'hg-s95-07', 'qr', 'key', 'completed', NULL,
         'rm-102', 's95-f-07', 0, 0, 300, 'authorized', 'leisure', 'car', 'Campinas', true, true,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-07'), now() - interval '1 day') - interval '5 minutes 40 seconds',
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-07'), now() - interval '1 day'),
         '[{"step":"lookup","note":"qr"},{"step":"review","note":"phone"},{"step":"document","note":"document_front"},{"step":"signature","note":"2026.11"},{"step":"payment","note":"deposit:confirmed"},{"step":"room","note":"102"},{"step":"checked_in","note":"102"},{"step":"key","note":"demo"}]'::jsonb
  UNION ALL
  SELECT 'ks-demo-03', 'kd-demo-lobby', 'checkin', 's95-r-05', 'hg-s95-04', 'surname_code', 'key', 'completed', NULL,
         'rm-302', 's95-f-05', 0, 0, 300, 'authorized', 'business', 'plane', 'New York', true, true,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-05'), now() - interval '1 day') - interval '3 minutes 25 seconds',
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-05'), now() - interval '1 day'),
         '[{"step":"lookup","note":"surname_code"},{"step":"review"},{"step":"document","note":"document_front"},{"step":"signature","note":"2026.11"},{"step":"payment","note":"deposit:confirmed"},{"step":"room","note":"302"},{"step":"checked_in","note":"302"},{"step":"key","note":"demo"}]'::jsonb
  UNION ALL
  SELECT 'ks-demo-04', 'kd-demo-varanda', 'checkin', 's95-r-08', 'hg-s95-09', 'surname_code', 'key', 'completed', NULL,
         'rm-103', 's95-f-08', 0, 0, 300, 'authorized', 'business', 'plane', 'Seul', true, true,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-08'), now() - interval '2 days') - interval '6 minutes 5 seconds',
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-08'), now() - interval '2 days'),
         '[{"step":"lookup","note":"surname_code"},{"step":"review","note":"email"},{"step":"document","note":"document_front"},{"step":"signature","note":"2026.11"},{"step":"payment","note":"deposit:confirmed"},{"step":"room","note":"103"},{"step":"checked_in","note":"103"}]'::jsonb
  UNION ALL
  SELECT 'ks-demo-05', 'kd-demo-lobby', 'checkin', 's95-r-06', 'hg-s95-06', 'qr', 'key', 'completed', NULL,
         'rm-204', 's95-f-06', 0, 0, 300, 'authorized', 'leisure', 'rideshare', 'Paris', true, true,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-06'), now() - interval '2 days') - interval '4 minutes 50 seconds',
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-06'), now() - interval '2 days'),
         '[{"step":"lookup","note":"qr"},{"step":"review"},{"step":"document","note":"document_front"},{"step":"signature","note":"2026.11"},{"step":"payment","note":"deposit:confirmed"},{"step":"room","note":"204"},{"step":"checked_in","note":"204"}]'::jsonb
  UNION ALL
  SELECT 'ks-demo-06', 'kd-demo-varanda', 'checkin', 's95-r-02', 'hg-s95-05', 'surname_code', 'document', 'abandoned', 'timeout',
         NULL, NULL, 0, 0, 0, 'none', 'leisure', 'car', 'São Paulo', false, false,
         coalesce((SELECT checked_in_at FROM reservations WHERE id = 's95-r-02'), now() - interval '2 days') - interval '25 minutes',
         NULL,
         '[{"step":"lookup","note":"surname_code"},{"step":"review"},{"step":"abandoned","note":"timeout"}]'::jsonb
  UNION ALL
  SELECT 'ks-demo-07', 'kd-demo-lobby', 'checkin', 's95-r-arr-02', 'hg-s95-08', 'surname_code', 'room', 'handed_off', 'early',
         NULL, NULL, 0, 0, 300, 'authorized', 'leisure', 'car', 'Ribeirão Preto', true, true,
         now() - interval '55 minutes', NULL,
         '[{"step":"lookup","note":"surname_code"},{"step":"review"},{"step":"document","note":"document_front"},{"step":"signature","note":"2026.11"},{"step":"payment","note":"deposit:confirmed"},{"step":"handed_off","note":"early"}]'::jsonb
  UNION ALL
  SELECT 'ks-demo-08', 'kd-demo-lobby', 'checkout', 's95-r-01', 'hg-s95-01', 'surname_code', 'folio', 'abandoned', 'guest_cancelled',
         'rm-301', 's95-f-01', 128.00, 0, 0, 'none', NULL, NULL, NULL, false, false,
         now() - interval '2 hours 10 minutes', NULL,
         '[{"step":"lookup","note":"surname_code"},{"step":"folio"},{"step":"abandoned","note":"guest_cancelled"}]'::jsonb
) v
ON CONFLICT (id) DO NOTHING;

-- Fotos de documento dos check-ins concluídos: conferidas pela recepção e
-- descartadas antes do fim da retenção (registro fica; arquivo não existe).
INSERT INTO kiosk_documents (id, property_id, session_id, reservation_id, guest_id, kind, storage_path, mime_type,
                             size_bytes, captured_at, expires_at, purged_at, access_count, last_accessed_at)
SELECT 'kdoc-demo-' || s.id, s.property_id, s.id, s.reservation_id, s.guest_id, 'document_front',
       s.property_id || '/' || s.id || '/document_front-demo.jpg', 'image/jpeg',
       238000 + (row_number() OVER (ORDER BY s.id))::int * 7311,
       s.document_captured_at, s.document_captured_at + interval '72 hours',
       s.document_captured_at + interval '1 hour', 1, s.document_captured_at + interval '35 minutes'
  FROM kiosk_sessions s
 WHERE s.id IN ('ks-demo-01', 'ks-demo-02', 'ks-demo-03', 'ks-demo-04', 'ks-demo-05')
   AND s.document_captured_at IS NOT NULL
ON CONFLICT (id) DO NOTHING;

-- Chaves digitais das estadias abertas pelo quiosque (demonstração).
INSERT INTO room_access_codes (id, property_id, room_id, room_lock_id, reservation_id, session_id, provider, code,
                               code_hint, external_code_id, method, valid_from, valid_until, status, simulated,
                               issued_via, created_at, updated_at)
SELECT v.id, 'hc-demo-01', v.room_id, v.lock_id, v.reservation_id, v.session_id, 'demo', v.code,
       '••••' || right(v.code, 2), NULL, 'simulated', s.completed_at,
       ((r.check_out_date + time '12:00')::timestamp AT TIME ZONE 'America/Sao_Paulo'),
       CASE WHEN ((r.check_out_date + time '12:00')::timestamp AT TIME ZONE 'America/Sao_Paulo') < now() THEN 'expired' ELSE 'active' END,
       true, 'kiosk', s.completed_at, s.completed_at
  FROM (VALUES
    ('rac-demo-01', 'rm-101', 'rl-demo-101', 's95-r-03', 'ks-demo-01', '482915'),
    ('rac-demo-02', 'rm-102', 'rl-demo-102', 's95-r-07', 'ks-demo-02', '730268'),
    ('rac-demo-03', 'rm-302', 'rl-demo-302', 's95-r-05', 'ks-demo-03', '615047')
  ) AS v(id, room_id, lock_id, reservation_id, session_id, code)
  JOIN kiosk_sessions s ON s.id = v.session_id
  JOIN reservations r ON r.id = v.reservation_id
 WHERE s.completed_at IS NOT NULL
ON CONFLICT (id) DO NOTHING;

UPDATE kiosk_sessions s SET key_code_id = c.id
  FROM room_access_codes c
 WHERE c.session_id = s.id AND c.id LIKE 'rac-demo-%' AND s.key_code_id IS NULL;

COMMIT;
