-- Migration 117: MFA TOTP utilizável + check-in online unificado.
--
-- Parte A · Verificação em duas etapas (Supabase Auth MFA / TOTP)
--   • auth_mfa_policies: política por hotel e papel (owner/manager/staff) com
--     prazo de adaptação (grace_until). Sem linha = comportamento "graceful"
--     de antes: ninguém é obrigado a cadastrar; quem tem fator passa por AAL2.
--   • auth_mfa_recovery_codes: códigos de recuperação de uso único. O Supabase
--     não oferece recovery codes nativos; guardamos só sha256(salt:código).
--     O consumo (auth_mfa_recovery_consume) tem limite de 5 erros / 15 min e a
--     rota /api/auth/mfa/recover remove os fatores via service role.
--   • auth_mfa_status(): lido pelo middleware (só para quem NÃO tem fator) e
--     pela tela Settings › Segurança.
--   • auth_mfa_member_reset_check(): proprietário com AAL2 autoriza o reset do
--     fator de um membro (celular perdido); a rota faz a remoção.
--
-- Parte B · Check-in online unificado (/checkin/[token])
--   • checkin_online_settings: exigências por hotel (documento, assinatura,
--     pagamento, caução, retenção da foto, regras da casa).
--   • reservation_pre_checkin_data ganha FNRH estendida (jsonb com domínios
--     oficiais v2), assinatura vetorial (path SVG) com hash/IP/user-agent,
--     vínculo de pagamento, ETA e conclusão.
--   • pre_checkin_documents + bucket privado `checkin-documents`: foto do
--     documento com retenção curta (chegada + N horas), acesso só para
--     owner/manager por URL assinada de 60 s, cada acesso em event_log.
--   • RPCs anon por token: checkin_online_context, checkin_online_save,
--     checkin_online_sign. RPCs service role (rotas /api/checkin/*):
--     document_add, payment_quote, payment_register, complete, purge.
--   • Bloqueio de reenvio (#10): pré-check-in aprovado ou reserva encerrada
--     não aceita nova submissão.
--
-- Depende só de 000-106 (validado com MH_BASE_MAX=106 MH_INCLUDE="117").

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- A. MFA
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS auth_mfa_policies (
  property_id    text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  required_roles text[] NOT NULL DEFAULT '{}'::text[]
                 CHECK (required_roles <@ ARRAY['owner', 'manager', 'staff']::text[]),
  grace_until    timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text
);

COMMENT ON TABLE auth_mfa_policies IS
  '{"domain":"platform","label":"Política de verificação em duas etapas","icon":"ShieldCheck","description":"Papéis que precisam de verificação em duas etapas (TOTP) em cada hotel, com prazo de adaptação.","display_fields":["property_id","required_roles","grace_until","updated_at"]}';

ALTER TABLE auth_mfa_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth_mfa_policies FROM anon, authenticated;
GRANT SELECT ON auth_mfa_policies TO authenticated;
GRANT ALL ON auth_mfa_policies TO service_role;

DROP POLICY IF EXISTS auth_mfa_policies_select ON auth_mfa_policies;
CREATE POLICY auth_mfa_policies_select ON auth_mfa_policies FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

CREATE TABLE IF NOT EXISTS auth_mfa_recovery_codes (
  id           text PRIMARY KEY DEFAULT 'mrc_' || replace(gen_random_uuid()::text, '-', ''),
  auth_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  batch_id     text NOT NULL,
  salt         text NOT NULL,
  code_hash    text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  used_at      timestamptz
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user_open
  ON auth_mfa_recovery_codes (auth_user_id) WHERE used_at IS NULL;

COMMENT ON TABLE auth_mfa_recovery_codes IS
  '{"domain":"platform","label":"Códigos de recuperação (MFA)","icon":"KeyRound","description":"Hash dos códigos de recuperação de uso único. O código em claro aparece uma vez para o usuário.","pii":true}';

CREATE TABLE IF NOT EXISTS auth_mfa_recovery_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  auth_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  success      boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_attempts_user_time
  ON auth_mfa_recovery_attempts (auth_user_id, created_at DESC);

-- Sem policy: só RPC SECURITY DEFINER e service role.
ALTER TABLE auth_mfa_recovery_codes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_mfa_recovery_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth_mfa_recovery_codes, auth_mfa_recovery_attempts FROM anon, authenticated;
GRANT ALL ON auth_mfa_recovery_codes, auth_mfa_recovery_attempts TO service_role;

-- ─── Helpers ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION auth__aal() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(auth.jwt() ->> 'aal', ''), 'aal1')
$$;

CREATE OR REPLACE FUNCTION auth__has_verified_factor(p_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = p_uid AND f.status::text = 'verified'
  )
$$;

CREATE OR REPLACE FUNCTION auth__recovery_hash(p_salt text, p_code text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(p_salt || ':' || p_code, 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION auth__mfa_log(p_event text, p_entity_id text, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_prop text;
  v_role text;
BEGIN
  SELECT pm.property_id, pm.role INTO v_prop, v_role
    FROM property_memberships pm WHERE pm.auth_user_id = v_uid
   ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, pm.property_id
   LIMIT 1;
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (p_event, 'identity', v_prop, v_uid::text, v_role, 'auth_user', coalesce(p_entity_id, v_uid::text),
          coalesce(p_payload, '{}'::jsonb));
END;
$$;

-- ─── Status do usuário atual ────────────────────────────────────────

CREATE OR REPLACE FUNCTION auth_mfa_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_props     jsonb;
  v_required  boolean;
  v_enforced  boolean;
  v_grace     timestamptz;
  v_codes     integer;
  v_generated timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'property_id', pm.property_id,
           'property_name', p.name,
           'role', pm.role,
           'grace_until', pol.grace_until,
           'enforced', pol.grace_until IS NULL OR pol.grace_until <= now()
         ) ORDER BY p.name), '[]'::jsonb),
         bool_or(true),
         bool_or(pol.grace_until IS NULL OR pol.grace_until <= now()),
         min(pol.grace_until) FILTER (WHERE pol.grace_until > now())
    INTO v_props, v_required, v_enforced, v_grace
    FROM property_memberships pm
    JOIN auth_mfa_policies pol
      ON pol.property_id = pm.property_id AND pm.role = ANY (pol.required_roles)
    LEFT JOIN properties p ON p.id = pm.property_id
   WHERE pm.auth_user_id = v_uid;

  SELECT count(*) FILTER (WHERE used_at IS NULL), max(created_at)
    INTO v_codes, v_generated
    FROM auth_mfa_recovery_codes WHERE auth_user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'aal', auth__aal(),
    'has_verified_factor', auth__has_verified_factor(v_uid),
    'required', coalesce(v_required, false),
    'enforced', coalesce(v_enforced, false),
    'grace_until', v_grace,
    'requiring_properties', coalesce(v_props, '[]'::jsonb),
    'recovery_codes_remaining', coalesce(v_codes, 0),
    'recovery_codes_generated_at', v_generated
  );
END;
$$;

-- ─── Política por hotel ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION auth_mfa_policy_get(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role    text := user_role_for(p_property_id);
  v_pol     auth_mfa_policies%ROWTYPE;
  v_members jsonb;
  v_stats   jsonb;
BEGIN
  IF v_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT * INTO v_pol FROM auth_mfa_policies WHERE property_id = p_property_id;

  -- Adoção por papel (todos os membros veem os números).
  SELECT coalesce(jsonb_object_agg(x.role, jsonb_build_object('members', x.members, 'with_mfa', x.with_mfa)), '{}'::jsonb)
    INTO v_stats
    FROM (
      SELECT pm.role, count(*) AS members, count(*) FILTER (WHERE auth__has_verified_factor(pm.auth_user_id)) AS with_mfa
        FROM property_memberships pm WHERE pm.property_id = p_property_id
       GROUP BY pm.role
    ) x;

  -- Lista nominal só para owner/manager.
  IF v_role IN ('owner', 'manager') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'auth_user_id', pm.auth_user_id,
             'name', coalesce(pr.name, 'Sem nome'),
             'role', pm.role,
             'has_mfa', auth__has_verified_factor(pm.auth_user_id),
             'is_me', pm.auth_user_id = auth.uid()
           ) ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, pr.name), '[]'::jsonb)
      INTO v_members
      FROM property_memberships pm
      LEFT JOIN LATERAL (
        SELECT p.name FROM profiles p WHERE p.auth_user_id = pm.auth_user_id LIMIT 1
      ) pr ON true
     WHERE pm.property_id = p_property_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'property_id', p_property_id,
    'my_role', v_role,
    'can_edit', v_role = 'owner',
    'required_roles', coalesce(to_jsonb(v_pol.required_roles), '[]'::jsonb),
    'grace_until', v_pol.grace_until,
    'enforced', v_pol.property_id IS NOT NULL AND (v_pol.grace_until IS NULL OR v_pol.grace_until <= now()),
    'updated_at', v_pol.updated_at,
    'updated_by_name', (SELECT p.name FROM profiles p WHERE p.id = v_pol.updated_by),
    'stats', v_stats,
    'members', coalesce(v_members, '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION auth_mfa_policy_save(
  p_property_id    text,
  p_required_roles text[],
  p_grace_days     integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_roles text[];
  v_actor text;
  v_grace timestamptz;
BEGIN
  IF user_role_for(p_property_id) IS DISTINCT FROM 'owner' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  -- Endurecer a política de acesso exige que quem decide esteja em AAL2
  -- quando já tem fator (evita sessão roubada em AAL1 mexer na política).
  IF auth__has_verified_factor(auth.uid()) AND auth__aal() <> 'aal2' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'aal2_required');
  END IF;

  SELECT coalesce(array_agg(DISTINCT r ORDER BY r), '{}'::text[]) INTO v_roles
    FROM unnest(coalesce(p_required_roles, '{}'::text[])) r
   WHERE r IN ('owner', 'manager', 'staff');

  IF p_grace_days IS NULL OR p_grace_days < 0 OR p_grace_days > 30 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_grace');
  END IF;
  v_grace := CASE WHEN p_grace_days > 0 AND cardinality(v_roles) > 0
                  THEN now() + make_interval(days => p_grace_days) END;

  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  INSERT INTO auth_mfa_policies (property_id, required_roles, grace_until, updated_at, updated_by)
  VALUES (p_property_id, v_roles, v_grace, now(), v_actor)
  ON CONFLICT (property_id) DO UPDATE
    SET required_roles = EXCLUDED.required_roles,
        grace_until    = EXCLUDED.grace_until,
        updated_at     = now(),
        updated_by     = EXCLUDED.updated_by;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('auth.mfa_policy_updated', 'identity', p_property_id, auth.uid()::text, 'owner', 'property', p_property_id,
          jsonb_build_object('required_roles', v_roles, 'grace_until', v_grace));

  RETURN jsonb_build_object('ok', true, 'required_roles', to_jsonb(v_roles), 'grace_until', v_grace);
END;
$$;

-- ─── Códigos de recuperação ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION auth_mfa_recovery_generate() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_alpha text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_codes text[] := ARRAY[]::text[];
  v_batch text := 'mrb_' || replace(gen_random_uuid()::text, '-', '');
  v_hex   text;
  v_raw   text;
  v_salt  text;
  i       integer;
  j       integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;
  IF NOT auth__has_verified_factor(v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_factor');
  END IF;
  IF auth__aal() <> 'aal2' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'aal2_required');
  END IF;

  DELETE FROM auth_mfa_recovery_codes WHERE auth_user_id = v_uid;

  FOR i IN 1..10 LOOP
    v_hex := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    v_raw := '';
    FOR j IN 0..9 LOOP
      v_raw := v_raw || substr(v_alpha, (('x' || substr(v_hex, j * 6 + 1, 4))::bit(16)::int % 31) + 1, 1);
    END LOOP;
    v_salt := replace(gen_random_uuid()::text, '-', '');
    INSERT INTO auth_mfa_recovery_codes (auth_user_id, batch_id, salt, code_hash)
    VALUES (v_uid, v_batch, v_salt, auth__recovery_hash(v_salt, v_raw));
    v_codes := array_append(v_codes, substr(v_raw, 1, 5) || '-' || substr(v_raw, 6, 5));
  END LOOP;

  PERFORM auth__mfa_log('auth.mfa_recovery_generated', NULL, jsonb_build_object('count', 10, 'batch', v_batch));

  RETURN jsonb_build_object('ok', true, 'codes', to_jsonb(v_codes), 'generated_at', now());
END;
$$;

CREATE OR REPLACE FUNCTION auth_mfa_recovery_consume(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_norm text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_fail integer;
  v_id   text;
  v_left integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;

  SELECT count(*) INTO v_fail FROM auth_mfa_recovery_attempts
   WHERE auth_user_id = v_uid AND NOT success AND created_at > now() - interval '15 minutes';
  IF v_fail >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited', 'retry_after_minutes', 15);
  END IF;

  IF length(v_norm) = 10 THEN
    SELECT id INTO v_id FROM auth_mfa_recovery_codes
     WHERE auth_user_id = v_uid AND used_at IS NULL
       AND code_hash = auth__recovery_hash(salt, v_norm)
     LIMIT 1
     FOR UPDATE;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO auth_mfa_recovery_attempts (auth_user_id, success) VALUES (v_uid, false);
    PERFORM auth__mfa_log('auth.mfa_recovery_failed', NULL, '{}'::jsonb);
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_code', 'attempts_left', greatest(0, 4 - v_fail));
  END IF;

  UPDATE auth_mfa_recovery_codes SET used_at = now() WHERE id = v_id;
  INSERT INTO auth_mfa_recovery_attempts (auth_user_id, success) VALUES (v_uid, true);
  SELECT count(*) INTO v_left FROM auth_mfa_recovery_codes WHERE auth_user_id = v_uid AND used_at IS NULL;
  PERFORM auth__mfa_log('auth.mfa_recovery_used', NULL, jsonb_build_object('remaining', v_left));

  RETURN jsonb_build_object('ok', true, 'auth_user_id', v_uid, 'remaining', v_left);
END;
$$;

-- Registra enrolment/remoção/falha (chamado pela UI depois da API do Auth).
CREATE OR REPLACE FUNCTION auth_mfa_log(p_event text, p_factor_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;
  IF p_event NOT IN ('enrolled', 'unenrolled', 'challenge_failed', 'verified') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_event');
  END IF;
  PERFORM auth__mfa_log('auth.mfa_' || p_event, NULL,
                        jsonb_strip_nulls(jsonb_build_object('factor_id', p_factor_id, 'aal', auth__aal())));
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Proprietário (AAL2 se tiver fator) autoriza reset do fator de um membro.
CREATE OR REPLACE FUNCTION auth_mfa_member_reset_check(p_property_id text, p_auth_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_target_role text;
BEGIN
  IF user_role_for(p_property_id) IS DISTINCT FROM 'owner' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF auth__has_verified_factor(auth.uid()) AND auth__aal() <> 'aal2' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'aal2_required');
  END IF;
  IF p_auth_user_id = auth.uid() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'use_own_settings');
  END IF;
  SELECT role INTO v_target_role FROM property_memberships
   WHERE property_id = p_property_id AND auth_user_id = p_auth_user_id LIMIT 1;
  IF v_target_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_member');
  END IF;

  DELETE FROM auth_mfa_recovery_codes WHERE auth_user_id = p_auth_user_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('auth.mfa_member_reset', 'identity', p_property_id, auth.uid()::text, 'owner', 'auth_user',
          p_auth_user_id::text, jsonb_build_object('target_role', v_target_role));

  RETURN jsonb_build_object('ok', true, 'auth_user_id', p_auth_user_id, 'target_role', v_target_role);
END;
$$;

REVOKE ALL ON FUNCTION auth__has_verified_factor(uuid), auth__mfa_log(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION auth_mfa_status(), auth_mfa_policy_get(text), auth_mfa_policy_save(text, text[], integer),
                       auth_mfa_recovery_generate(), auth_mfa_recovery_consume(text), auth_mfa_log(text, text),
                       auth_mfa_member_reset_check(text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION auth_mfa_status(), auth_mfa_policy_get(text), auth_mfa_policy_save(text, text[], integer),
                          auth_mfa_recovery_generate(), auth_mfa_recovery_consume(text), auth_mfa_log(text, text),
                          auth_mfa_member_reset_check(text, uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth__has_verified_factor(uuid), auth__mfa_log(text, text, jsonb) TO service_role;

-- ═══════════════════════════════════════════════════════════════════
-- B. Check-in online unificado
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS checkin_online_settings (
  property_id              text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  require_document         boolean NOT NULL DEFAULT true,
  require_signature        boolean NOT NULL DEFAULT true,
  payment_mode             text NOT NULL DEFAULT 'optional' CHECK (payment_mode IN ('off', 'optional', 'required')),
  show_amounts             boolean NOT NULL DEFAULT true,
  deposit_amount           numeric(12, 2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  document_retention_hours integer NOT NULL DEFAULT 72 CHECK (document_retention_hours BETWEEN 1 AND 720),
  checkin_time             text NOT NULL DEFAULT '14:00' CHECK (checkin_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  checkout_time            text NOT NULL DEFAULT '12:00' CHECK (checkout_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  terms_version            text NOT NULL DEFAULT '2026.11',
  house_rules              text,
  updated_at               timestamptz NOT NULL DEFAULT now(),
  updated_by               text
);

COMMENT ON TABLE checkin_online_settings IS
  '{"domain":"guest","label":"Check-in online · configuração","icon":"ClipboardCheck","description":"O que o check-in online pede ao hóspede: documento, assinatura, pagamento, caução, retenção da foto e regras da casa.","display_fields":["property_id","require_document","require_signature","payment_mode","deposit_amount","document_retention_hours"]}';

ALTER TABLE checkin_online_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON checkin_online_settings FROM anon, authenticated;
GRANT SELECT ON checkin_online_settings TO authenticated;
GRANT ALL ON checkin_online_settings TO service_role;

DROP POLICY IF EXISTS checkin_online_settings_select ON checkin_online_settings;
CREATE POLICY checkin_online_settings_select ON checkin_online_settings FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

ALTER TABLE reservation_pre_checkin_data
  ADD COLUMN IF NOT EXISTS fnrh                  jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS document_captured_at  timestamptz,
  ADD COLUMN IF NOT EXISTS signature_svg         text,
  ADD COLUMN IF NOT EXISTS signer_name           text,
  ADD COLUMN IF NOT EXISTS signed_at             timestamptz,
  ADD COLUMN IF NOT EXISTS signature_sha256      text,
  ADD COLUMN IF NOT EXISTS terms_version         text,
  ADD COLUMN IF NOT EXISTS terms_sha256          text,
  ADD COLUMN IF NOT EXISTS acceptance_ip         text,
  ADD COLUMN IF NOT EXISTS acceptance_user_agent text,
  ADD COLUMN IF NOT EXISTS balance_payment_id    text,
  ADD COLUMN IF NOT EXISTS deposit_payment_id    text,
  ADD COLUMN IF NOT EXISTS payment_status        text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS deposit_status        text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS completed_at          timestamptz,
  ADD COLUMN IF NOT EXISTS confirmation_sent_at  timestamptz,
  ADD COLUMN IF NOT EXISTS confirmation_channel  text,
  ADD COLUMN IF NOT EXISTS submission_count      integer NOT NULL DEFAULT 1;

ALTER TABLE reservation_pre_checkin_data DROP CONSTRAINT IF EXISTS pre_checkin_payment_status_check;
ALTER TABLE reservation_pre_checkin_data ADD CONSTRAINT pre_checkin_payment_status_check
  CHECK (payment_status IN ('none', 'pending', 'paid', 'failed', 'at_hotel'));
ALTER TABLE reservation_pre_checkin_data DROP CONSTRAINT IF EXISTS pre_checkin_deposit_status_check;
ALTER TABLE reservation_pre_checkin_data ADD CONSTRAINT pre_checkin_deposit_status_check
  CHECK (deposit_status IN ('none', 'pending', 'authorized', 'paid', 'failed'));

CREATE INDEX IF NOT EXISTS idx_pre_checkin_reservation ON reservation_pre_checkin_data (reservation_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS pre_checkin_documents (
  id               text PRIMARY KEY DEFAULT 'pcdoc_' || replace(gen_random_uuid()::text, '-', ''),
  property_id      text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id   text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  pre_checkin_id   text REFERENCES reservation_pre_checkin_data(id) ON DELETE SET NULL,
  kind             text NOT NULL CHECK (kind IN ('document_front', 'document_back')),
  storage_bucket   text NOT NULL DEFAULT 'checkin-documents',
  storage_path     text NOT NULL,
  mime_type        text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes       integer NOT NULL DEFAULT 0 CHECK (size_bytes BETWEEN 0 AND 8388608),
  sha256           text,
  captured_at      timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  purged_at        timestamptz,
  purge_reason     text CHECK (purge_reason IS NULL OR purge_reason IN ('retention', 'replaced', 'manual', 'lgpd')),
  access_count     integer NOT NULL DEFAULT 0,
  last_accessed_at timestamptz,
  last_accessed_by text,
  UNIQUE (storage_bucket, storage_path)
);

CREATE INDEX IF NOT EXISTS idx_pre_checkin_documents_reservation ON pre_checkin_documents (reservation_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_pre_checkin_documents_expiry ON pre_checkin_documents (expires_at) WHERE purged_at IS NULL;

COMMENT ON TABLE pre_checkin_documents IS
  '{"domain":"guest","label":"Check-in online · documentos","icon":"IdCard","description":"Fotos de documento enviadas no check-in online. Bucket privado, retenção curta (chegada + horas configuradas), acesso por URL assinada auditada.","display_fields":["kind","reservation_id","captured_at","expires_at","purged_at","property_id"],"order_by":"captured_at desc","pii":true}';

ALTER TABLE pre_checkin_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pre_checkin_documents FROM anon, authenticated;
GRANT ALL ON pre_checkin_documents TO service_role;
GRANT SELECT (id, property_id, reservation_id, pre_checkin_id, kind, mime_type, size_bytes, captured_at,
              expires_at, purged_at, purge_reason, access_count, last_accessed_at)
  ON pre_checkin_documents TO authenticated;

DROP POLICY IF EXISTS pre_checkin_documents_select ON pre_checkin_documents;
CREATE POLICY pre_checkin_documents_select ON pre_checkin_documents FOR SELECT TO authenticated
  USING (user_role_for(property_id) IN ('owner', 'manager'));

-- Bucket privado: sem policy em storage.objects (só o service role lê/grava).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('checkin-documents', 'checkin-documents', false, 8388608, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ─── Helpers internos ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION checkin__settings(p_property_id text) RETURNS checkin_online_settings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v checkin_online_settings%ROWTYPE;
BEGIN
  SELECT * INTO v FROM checkin_online_settings WHERE property_id = p_property_id;
  IF NOT FOUND THEN
    v.property_id := p_property_id;
    v.require_document := true;
    v.require_signature := true;
    v.payment_mode := 'optional';
    v.show_amounts := true;
    v.deposit_amount := 0;
    v.document_retention_hours := 72;
    v.checkin_time := '14:00';
    v.checkout_time := '12:00';
    v.terms_version := '2026.11';
  END IF;
  RETURN v;
END;
$$;

-- Texto canônico dos termos. O hash da aceitação é calculado sobre ESTE
-- texto no servidor (nunca sobre o que o navegador envia).
CREATE OR REPLACE FUNCTION checkin__terms_text(p_property_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s    checkin_online_settings := checkin__settings(p_property_id);
  v_name text;
BEGIN
  SELECT name INTO v_name FROM properties WHERE id = p_property_id;
  RETURN concat_ws(E'\n\n',
    'Termos de hospedagem · ' || coalesce(v_name, 'Hotel') || ' · versão ' || v_s.terms_version,
    '1. Entrada a partir das ' || v_s.checkin_time || ' e saída até as ' || v_s.checkout_time
      || '. Horários diferentes dependem de disponibilidade e podem ter custo.',
    '2. Declaro que as informações da Ficha Nacional de Registro de Hóspedes (FNRH) são verdadeiras, '
      || 'conforme a Lei 11.771/2008, e que apresentarei o documento original na chegada.',
    '3. Despesas extras (consumo, danos e serviços) são lançadas na conta da estadia e pagas até a saída.',
    '4. Menores de 18 anos só se hospedam com pais ou responsável legal, ou com autorização expressa (ECA, art. 82).',
    CASE WHEN v_s.deposit_amount > 0 THEN
      '5. O hotel pode pré-autorizar uma caução de R$ '
        || translate(to_char(v_s.deposit_amount, 'FM999,999,990.00'), ',.', '.,')
        || ' no cartão, liberada na saída quando não houver pendências.' END,
    CASE WHEN coalesce(trim(v_s.house_rules), '') <> '' THEN 'Regras da casa' || E'\n' || trim(v_s.house_rules) END,
    'Privacidade · Seus dados são tratados para cumprir a FNRH (obrigação legal) e executar a hospedagem (LGPD, art. 7º, II e V). '
      || 'A foto do documento é descartada automaticamente ' || v_s.document_retention_hours
      || ' horas após a data de chegada.'
  );
END;
$$;

CREATE OR REPLACE FUNCTION checkin__terms_sha256(p_property_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT encode(sha256(convert_to(checkin__terms_text(p_property_id), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION checkin__mask(p text, p_keep integer DEFAULT 3) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(trim(p), '') = '' THEN NULL
              WHEN length(trim(p)) <= p_keep THEN repeat('•', length(trim(p)))
              ELSE repeat('•', least(8, length(trim(p)) - p_keep)) || right(trim(p), p_keep) END
$$;

CREATE OR REPLACE FUNCTION checkin__mask_email(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR position('@' IN p) = 0 THEN NULL
              ELSE left(split_part(p, '@', 1), 2) || '•••@' || split_part(p, '@', 2) END
$$;

-- IP e user-agent da requisição PostgREST (cabeçalhos do gateway).
CREATE OR REPLACE FUNCTION checkin__request_meta() RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_h  jsonb;
  v_ip text;
BEGIN
  BEGIN
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN others THEN
    v_h := NULL;
  END;
  IF v_h IS NULL THEN
    RETURN jsonb_build_object('ip', NULL, 'user_agent', NULL);
  END IF;
  v_ip := coalesce(v_h ->> 'cf-connecting-ip', trim(split_part(coalesce(v_h ->> 'x-forwarded-for', ''), ',', 1)), v_h ->> 'x-real-ip');
  RETURN jsonb_build_object('ip', nullif(v_ip, ''), 'user_agent', left(v_h ->> 'user-agent', 400));
END;
$$;

CREATE OR REPLACE FUNCTION checkin__safe_inet(p text) RETURNS inet
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN p::inet;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- Saldo a pagar: total da reserva − pagamentos confirmados (tabela payments
-- e totais de folio, o que for maior).
CREATE OR REPLACE FUNCTION checkin__balance(p_reservation_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_res    reservations%ROWTYPE;
  v_paid_p numeric := 0;
  v_paid_f numeric := 0;
  v_charge numeric := 0;
  v_folio  text;
  v_total  numeric;
  v_paid   numeric;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT coalesce(sum(p.amount - coalesce(p.refund_amount, 0)), 0) INTO v_paid_p
    FROM payments p
   WHERE p.status IN ('paid', 'partially_refunded')
     AND (p.reservation_id = p_reservation_id
          OR p.folio_id IN (SELECT f.id FROM folios f WHERE f.reservation_id = p_reservation_id));

  SELECT coalesce(sum(f.total_payments), 0), coalesce(sum(f.total_charges), 0)
    INTO v_paid_f, v_charge
    FROM folios f WHERE f.reservation_id = p_reservation_id AND f.status <> 'voided';

  SELECT f.id INTO v_folio FROM folios f
   WHERE f.reservation_id = p_reservation_id AND f.status = 'open'
   ORDER BY f.opened_at DESC LIMIT 1;

  v_total := greatest(coalesce(v_res.total_amount, 0), v_charge);
  v_paid  := greatest(v_paid_p, v_paid_f);

  RETURN jsonb_build_object(
    'total', round(v_total, 2),
    'paid', round(v_paid, 2),
    'due', round(greatest(v_total - v_paid, 0), 2),
    'folio_id', v_folio,
    'currency', v_res.currency
  );
END;
$$;

-- OTAs que recebem o pagamento do hóspede: não cobramos saldo pelo link.
CREATE OR REPLACE FUNCTION checkin__channel_collects(p_channel text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_channel, 'direct') IN ('booking_com', 'expedia', 'airbnb', 'decolar', 'agoda')
$$;

-- Carrega token + reserva e devolve o motivo de bloqueio (NULL = aberto).
CREATE OR REPLACE FUNCTION checkin__token_gate(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok reservation_checkin_tokens%ROWTYPE;
  v_res reservations%ROWTYPE;
BEGIN
  IF coalesce(p_token, '') = '' OR length(p_token) > 200 THEN
    RETURN jsonb_build_object('error', 'invalid_token');
  END IF;
  SELECT * INTO v_tok FROM reservation_checkin_tokens WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'invalid_token');
  END IF;
  IF v_tok.expires_at < now() THEN
    RETURN jsonb_build_object('error', 'expired', 'reservation_id', v_tok.reservation_id, 'property_id', v_tok.property_id);
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_tok.reservation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'invalid_token');
  END IF;
  RETURN jsonb_build_object(
    'error', NULL,
    'reservation_id', v_res.id,
    'property_id', v_res.property_id,
    'guest_id', coalesce(v_tok.guest_id, v_res.primary_guest_id),
    'reservation_status', v_res.status,
    'closed', v_res.status IN ('checked_in', 'checked_out', 'cancelled', 'no_show')
  );
END;
$$;

-- Pré-check-in vigente da reserva (o mais recente).
CREATE OR REPLACE FUNCTION checkin__current(p_reservation_id text) RETURNS reservation_pre_checkin_data
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM reservation_pre_checkin_data
   WHERE reservation_id = p_reservation_id
   ORDER BY (status = 'approved') DESC, submitted_at DESC
   LIMIT 1
$$;

CREATE OR REPLACE FUNCTION checkin__steps(p reservation_pre_checkin_data) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'data', p.id IS NOT NULL AND coalesce(trim(p.full_name), '') <> '' AND coalesce(trim(p.document_number), '') <> '',
    'document', p.id IS NOT NULL AND EXISTS (
       SELECT 1 FROM pre_checkin_documents d
        WHERE d.pre_checkin_id = p.id AND d.kind = 'document_front'
          AND (d.purged_at IS NULL OR d.purge_reason = 'retention')),
    'signature', p.id IS NOT NULL AND p.signed_at IS NOT NULL,
    'payment', p.id IS NOT NULL AND (p.payment_status IN ('paid', 'at_hotel') OR p.deposit_status IN ('authorized', 'paid')),
    'completed', p.id IS NOT NULL AND p.completed_at IS NOT NULL
  )
$$;

-- ─── RPCs públicas (token) ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION checkin_online_context(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate     jsonb := checkin__token_gate(p_token);
  v_res      reservations%ROWTYPE;
  v_prop     properties%ROWTYPE;
  v_s        checkin_online_settings;
  v_pre      reservation_pre_checkin_data;
  v_guest    hotel_guests%ROWTYPE;
  v_bal      jsonb;
  v_state    text;
  v_collect  boolean;
  v_room     text;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;

  SELECT * INTO v_res FROM reservations WHERE id = v_gate ->> 'reservation_id';
  SELECT * INTO v_prop FROM properties WHERE id = v_res.property_id;
  v_s := checkin__settings(v_res.property_id);
  v_pre := checkin__current(v_res.id);
  IF v_gate ->> 'guest_id' IS NOT NULL THEN
    SELECT * INTO v_guest FROM hotel_guests WHERE id = v_gate ->> 'guest_id';
  END IF;
  v_bal := checkin__balance(v_res.id);
  v_collect := checkin__channel_collects(v_res.channel);

  SELECT rt.name INTO v_room
    FROM reservation_items ri JOIN room_types rt ON rt.id = ri.room_type_id
   WHERE ri.reservation_id = v_res.id ORDER BY ri.created_at LIMIT 1;

  v_state := CASE
    WHEN (v_gate ->> 'closed')::boolean THEN 'closed'
    WHEN v_pre.status = 'approved' THEN 'approved'
    WHEN v_pre.id IS NOT NULL AND v_pre.completed_at IS NOT NULL AND v_pre.status <> 'rejected' THEN 'completed'
    ELSE 'open' END;

  RETURN jsonb_build_object(
    'ok', true,
    'state', v_state,
    'reservation', jsonb_build_object(
      'code', v_res.confirmation_code,
      'status', v_res.status,
      'check_in_date', v_res.check_in_date,
      'check_out_date', v_res.check_out_date,
      'nights', v_res.nights,
      'adults', v_res.adults,
      'children', v_res.children,
      'room_type', v_room,
      'arrival_time_estimate', to_char(v_res.arrival_time_estimate, 'HH24:MI')
    ),
    'property', jsonb_build_object('name', v_prop.name, 'location', v_prop.location, 'photo_url', v_prop.photo_url),
    'guest', jsonb_build_object(
      'name_hint', v_guest.full_name,
      'first_name', split_part(trim(coalesce(v_guest.full_name, '')), ' ', 1)
    ),
    'settings', jsonb_build_object(
      'require_document', v_s.require_document,
      'require_signature', v_s.require_signature,
      'payment_mode', v_s.payment_mode,
      'show_amounts', v_s.show_amounts,
      'deposit_amount', v_s.deposit_amount,
      'document_retention_hours', v_s.document_retention_hours,
      'checkin_time', v_s.checkin_time,
      'checkout_time', v_s.checkout_time,
      'terms_version', v_s.terms_version,
      'terms_text', checkin__terms_text(v_res.property_id),
      'terms_sha256', checkin__terms_sha256(v_res.property_id)
    ),
    'payment', jsonb_build_object(
      'enabled', v_s.payment_mode <> 'off',
      'required', v_s.payment_mode = 'required',
      'balance_enabled', v_s.payment_mode <> 'off' AND NOT v_collect,
      'channel_collects', v_collect,
      'show_amounts', v_s.show_amounts,
      'total', CASE WHEN v_s.show_amounts THEN v_bal -> 'total' END,
      'paid', CASE WHEN v_s.show_amounts THEN v_bal -> 'paid' END,
      'due', CASE WHEN v_s.show_amounts AND NOT v_collect THEN v_bal -> 'due' ELSE '0'::jsonb END,
      'has_due', NOT v_collect AND coalesce((v_bal ->> 'due')::numeric, 0) > 0,
      'deposit_amount', CASE WHEN v_s.payment_mode <> 'off' THEN v_s.deposit_amount ELSE 0 END,
      'status', coalesce(v_pre.payment_status, 'none'),
      'deposit_status', coalesce(v_pre.deposit_status, 'none'),
      'currency', coalesce(v_bal ->> 'currency', 'BRL')
    ),
    'pre_checkin', CASE WHEN v_pre.id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', v_pre.status,
      'rejection_reason', v_pre.rejection_reason,
      'completed_at', v_pre.completed_at,
      'submitted_at', v_pre.submitted_at,
      'steps', checkin__steps(v_pre),
      -- Prefill sem dado sensível em claro: documento, e-mail e telefone mascarados.
      'prefill', jsonb_build_object(
        'full_name', v_pre.full_name,
        'document_type', v_pre.document_type,
        'document_country', v_pre.document_country,
        'document_masked', checkin__mask(v_pre.document_number),
        'email_masked', checkin__mask_email(v_pre.email),
        'phone_masked', checkin__mask(v_pre.phone, 4),
        'has_birth_date', v_pre.date_of_birth IS NOT NULL,
        'nationality', v_pre.nationality,
        'gender', v_pre.gender,
        'profession', v_pre.profession,
        'city', v_pre.city,
        'state', v_pre.state,
        'country', v_pre.country,
        'arrival_time_estimate', v_pre.arrival_time_estimate,
        'travel_purpose', v_pre.travel_purpose,
        'travel_origin_city', v_pre.travel_origin_city,
        'transport_means', v_pre.transport_means,
        'companions_count', jsonb_array_length(coalesce(v_pre.companions, '[]'::jsonb)),
        'marketing_opt_in', v_pre.marketing_opt_in
      ),
      'signed_at', v_pre.signed_at,
      'signer_name', v_pre.signer_name,
      'document_captured_at', v_pre.document_captured_at
    ) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_save(p_token text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate   jsonb := checkin__token_gate(p_token);
  v_res_id text;
  v_prop   text;
  v_pre    reservation_pre_checkin_data;
  v_id     text;
  v_name   text := nullif(trim(p_payload ->> 'full_name'), '');
  v_doc    text := nullif(trim(p_payload ->> 'document_number'), '');
  v_dob    date;
  v_eta    text := nullif(trim(p_payload ->> 'arrival_time_estimate'), '');
  v_comp   jsonb := CASE WHEN jsonb_typeof(p_payload -> 'companions') = 'array' THEN p_payload -> 'companions' END;
  v_fnrh   jsonb := CASE WHEN jsonb_typeof(p_payload -> 'fnrh') = 'object' THEN p_payload -> 'fnrh' END;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  IF (v_gate ->> 'closed')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_closed');
  END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payload');
  END IF;

  v_res_id := v_gate ->> 'reservation_id';
  v_prop   := v_gate ->> 'property_id';
  v_pre    := checkin__current(v_res_id);

  IF v_pre.status = 'approved' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_approved');
  END IF;

  BEGIN
    v_dob := nullif(p_payload ->> 'date_of_birth', '')::date;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_birth_date');
  END;
  IF v_dob IS NOT NULL AND (v_dob > CURRENT_DATE OR v_dob < DATE '1900-01-01') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_birth_date');
  END IF;
  IF v_eta IS NOT NULL AND v_eta !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_eta');
  END IF;
  IF v_comp IS NOT NULL AND jsonb_array_length(v_comp) > 12 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many_companions');
  END IF;

  IF v_pre.id IS NULL THEN
    IF v_name IS NULL OR v_doc IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'missing_required');
    END IF;
    v_id := 'pcd-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO reservation_pre_checkin_data (
      id, reservation_id, property_id, token,
      full_name, document_type, document_number, document_country,
      date_of_birth, nationality, gender, profession,
      email, phone, address, city, state, country, zip_code,
      arrival_time_estimate, travel_purpose, travel_origin_city, transport_means,
      companions, fnrh, marketing_opt_in, status, submitted_at
    ) VALUES (
      v_id, v_res_id, v_prop, p_token,
      left(v_name, 200), nullif(p_payload ->> 'document_type', ''), left(v_doc, 40),
      upper(left(coalesce(nullif(p_payload ->> 'document_country', ''), 'BR'), 2)),
      v_dob, upper(left(nullif(p_payload ->> 'nationality', ''), 2)), nullif(p_payload ->> 'gender', ''),
      left(nullif(p_payload ->> 'profession', ''), 120),
      left(nullif(lower(trim(p_payload ->> 'email')), ''), 200), left(nullif(trim(p_payload ->> 'phone'), ''), 40),
      left(nullif(p_payload ->> 'address', ''), 300), left(nullif(p_payload ->> 'city', ''), 120),
      upper(left(nullif(p_payload ->> 'state', ''), 2)), upper(left(coalesce(nullif(p_payload ->> 'country', ''), 'BR'), 2)),
      left(nullif(p_payload ->> 'zip_code', ''), 12),
      v_eta, nullif(p_payload ->> 'travel_purpose', ''), left(nullif(p_payload ->> 'travel_origin_city', ''), 120),
      nullif(p_payload ->> 'transport_means', ''),
      coalesce(v_comp, '[]'::jsonb), coalesce(v_fnrh, '{}'::jsonb),
      coalesce((p_payload ->> 'marketing_opt_in')::boolean, false), 'submitted', now()
    );
    UPDATE reservation_checkin_tokens SET used_at = coalesce(used_at, now()) WHERE token = p_token;
  ELSE
    v_id := v_pre.id;
    -- Campos mascarados no prefill chegam vazios: mantém o valor anterior.
    UPDATE reservation_pre_checkin_data d SET
      token                 = p_token,
      full_name             = coalesce(left(v_name, 200), d.full_name),
      document_type         = coalesce(nullif(p_payload ->> 'document_type', ''), d.document_type),
      document_number       = coalesce(left(v_doc, 40), d.document_number),
      document_country      = coalesce(upper(left(nullif(p_payload ->> 'document_country', ''), 2)), d.document_country),
      date_of_birth         = coalesce(v_dob, d.date_of_birth),
      nationality           = coalesce(upper(left(nullif(p_payload ->> 'nationality', ''), 2)), d.nationality),
      gender                = coalesce(nullif(p_payload ->> 'gender', ''), d.gender),
      profession            = coalesce(left(nullif(p_payload ->> 'profession', ''), 120), d.profession),
      email                 = coalesce(left(nullif(lower(trim(p_payload ->> 'email')), ''), 200), d.email),
      phone                 = coalesce(left(nullif(trim(p_payload ->> 'phone'), ''), 40), d.phone),
      address               = coalesce(left(nullif(p_payload ->> 'address', ''), 300), d.address),
      city                  = coalesce(left(nullif(p_payload ->> 'city', ''), 120), d.city),
      state                 = coalesce(upper(left(nullif(p_payload ->> 'state', ''), 2)), d.state),
      country               = coalesce(upper(left(nullif(p_payload ->> 'country', ''), 2)), d.country),
      zip_code              = coalesce(left(nullif(p_payload ->> 'zip_code', ''), 12), d.zip_code),
      arrival_time_estimate = coalesce(v_eta, d.arrival_time_estimate),
      travel_purpose        = coalesce(nullif(p_payload ->> 'travel_purpose', ''), d.travel_purpose),
      travel_origin_city    = coalesce(left(nullif(p_payload ->> 'travel_origin_city', ''), 120), d.travel_origin_city),
      transport_means       = coalesce(nullif(p_payload ->> 'transport_means', ''), d.transport_means),
      companions            = coalesce(v_comp, d.companions),
      fnrh                  = coalesce(d.fnrh, '{}'::jsonb) || coalesce(v_fnrh, '{}'::jsonb),
      marketing_opt_in      = coalesce((p_payload ->> 'marketing_opt_in')::boolean, d.marketing_opt_in),
      status                = CASE WHEN d.status = 'rejected' THEN 'amended' ELSE d.status END,
      completed_at          = CASE WHEN d.status = 'rejected' THEN NULL ELSE d.completed_at END,
      submission_count      = d.submission_count + CASE WHEN d.status = 'rejected' THEN 1 ELSE 0 END,
      submitted_at          = now()
    WHERE d.id = v_id;
  END IF;

  -- ETA também na reserva (Hoje / chegadas).
  IF v_eta IS NOT NULL THEN
    UPDATE reservations SET arrival_time_estimate = v_eta::time WHERE id = v_res_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'pre_checkin_id', v_id,
                            'steps', checkin__steps(checkin__current(v_res_id)));
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_sign(
  p_token          text,
  p_signature_path text,
  p_signer_name    text,
  p_accept_terms   boolean,
  p_accept_privacy boolean,
  p_marketing      boolean DEFAULT false,
  p_terms_sha256   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate   jsonb := checkin__token_gate(p_token);
  v_res_id text;
  v_prop   text;
  v_pre    reservation_pre_checkin_data;
  v_s      checkin_online_settings;
  v_terms  text;
  v_meta   jsonb := checkin__request_meta();
  v_now    timestamptz := now();
  v_hash   text;
  v_path   text := trim(coalesce(p_signature_path, ''));
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  IF (v_gate ->> 'closed')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_closed');
  END IF;
  v_res_id := v_gate ->> 'reservation_id';
  v_prop   := v_gate ->> 'property_id';
  v_pre    := checkin__current(v_res_id);
  IF v_pre.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'data_first');
  END IF;
  IF v_pre.status = 'approved' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_approved');
  END IF;
  IF NOT coalesce(p_accept_terms, false) OR NOT coalesce(p_accept_privacy, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'terms_required');
  END IF;
  IF coalesce(trim(p_signer_name), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'signer_required');
  END IF;
  v_s := checkin__settings(v_prop);
  -- Path SVG só com comandos e números (renderizado como <path d>, sem HTML).
  IF v_s.require_signature AND (length(v_path) < 40 OR length(v_path) > 60000 OR v_path !~ '^[MLQCZmlqcz0-9 ,.\-]+$') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_signature');
  END IF;
  IF v_path <> '' AND v_path !~ '^[MLQCZmlqcz0-9 ,.\-]+$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_signature');
  END IF;

  v_terms := checkin__terms_sha256(v_prop);
  IF p_terms_sha256 IS NOT NULL AND p_terms_sha256 <> v_terms THEN
    -- Os termos mudaram enquanto o hóspede lia: recarregar antes de assinar.
    RETURN jsonb_build_object('ok', false, 'error', 'terms_changed');
  END IF;

  v_hash := encode(sha256(convert_to(concat_ws('|', v_terms, v_res_id, trim(p_signer_name),
                                               to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                                               v_path), 'UTF8')), 'hex');

  UPDATE reservation_pre_checkin_data SET
    signature_svg         = nullif(v_path, ''),
    signer_name           = left(trim(p_signer_name), 200),
    signed_at             = v_now,
    signature_sha256      = v_hash,
    terms_version         = v_s.terms_version,
    terms_sha256          = v_terms,
    terms_accepted_at     = v_now,
    privacy_accepted_at   = v_now,
    marketing_opt_in      = coalesce(p_marketing, marketing_opt_in),
    acceptance_ip         = v_meta ->> 'ip',
    acceptance_user_agent = v_meta ->> 'user_agent'
  WHERE id = v_pre.id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id,
                         payload, ip, user_agent)
  VALUES ('pre_checkin.signed', 'operations', v_prop, NULL, 'guest', 'reservation', v_res_id,
          jsonb_build_object('pre_checkin_id', v_pre.id, 'terms_version', v_s.terms_version,
                             'terms_sha256', v_terms, 'signature_sha256', v_hash),
          checkin__safe_inet(v_meta ->> 'ip'), v_meta ->> 'user_agent');

  RETURN jsonb_build_object('ok', true, 'signed_at', v_now, 'signature_sha256', v_hash, 'terms_sha256', v_terms,
                            'steps', checkin__steps(checkin__current(v_res_id)));
END;
$$;

-- ─── RPCs de servidor (service role; rotas /api/checkin/*) ──────────

CREATE OR REPLACE FUNCTION checkin_online_document_add(
  p_token  text,
  p_kind   text,
  p_path   text,
  p_mime   text,
  p_size   integer,
  p_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate     jsonb := checkin__token_gate(p_token);
  v_res      reservations%ROWTYPE;
  v_pre      reservation_pre_checkin_data;
  v_s        checkin_online_settings;
  v_expires  timestamptz;
  v_id       text;
  v_replaced jsonb;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  IF (v_gate ->> 'closed')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_closed');
  END IF;
  IF p_kind NOT IN ('document_front', 'document_back') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_gate ->> 'reservation_id';
  v_pre := checkin__current(v_res.id);
  IF v_pre.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'data_first');
  END IF;
  IF v_pre.status = 'approved' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_approved');
  END IF;
  v_s := checkin__settings(v_res.property_id);

  -- Retenção curta: fim do dia de chegada (horário de Brasília) + N horas,
  -- e nunca menos de 24 h a partir do envio.
  v_expires := greatest(
    ((v_res.check_in_date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo') + make_interval(hours => v_s.document_retention_hours),
    now() + interval '24 hours');

  -- Substitui a foto anterior do mesmo lado (a rota apaga o arquivo antigo).
  WITH old AS (
    UPDATE pre_checkin_documents SET purged_at = now(), purge_reason = 'replaced'
     WHERE reservation_id = v_res.id AND kind = p_kind AND purged_at IS NULL
    RETURNING id, storage_bucket, storage_path
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'bucket', storage_bucket, 'path', storage_path)), '[]'::jsonb)
    INTO v_replaced FROM old;

  INSERT INTO pre_checkin_documents (property_id, reservation_id, pre_checkin_id, kind, storage_path, mime_type,
                                     size_bytes, sha256, expires_at)
  VALUES (v_res.property_id, v_res.id, v_pre.id, p_kind, p_path, p_mime, coalesce(p_size, 0), p_sha256, v_expires)
  RETURNING id INTO v_id;

  UPDATE reservation_pre_checkin_data
     SET document_captured_at = now(),
         document_photo_path  = CASE WHEN p_kind = 'document_front' THEN 'pcdoc:' || v_id ELSE document_photo_path END
   WHERE id = v_pre.id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('pre_checkin.document_captured', 'operations', v_res.property_id, NULL, 'guest', 'reservation', v_res.id,
          jsonb_build_object('document_id', v_id, 'kind', p_kind, 'size_bytes', p_size, 'expires_at', v_expires));

  RETURN jsonb_build_object('ok', true, 'document_id', v_id, 'expires_at', v_expires, 'replaced', v_replaced,
                            'steps', checkin__steps(checkin__current(v_res.id)));
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_payment_quote(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate    jsonb := checkin__token_gate(p_token);
  v_res     reservations%ROWTYPE;
  v_pre     reservation_pre_checkin_data;
  v_s       checkin_online_settings;
  v_bal     jsonb;
  v_collect boolean;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_gate ->> 'reservation_id';
  v_pre := checkin__current(v_res.id);
  v_s := checkin__settings(v_res.property_id);
  v_bal := checkin__balance(v_res.id);
  v_collect := checkin__channel_collects(v_res.channel);

  RETURN jsonb_build_object(
    'ok', true,
    'closed', (v_gate ->> 'closed')::boolean,
    'property_id', v_res.property_id,
    'reservation_id', v_res.id,
    'confirmation_code', v_res.confirmation_code,
    'pre_checkin_id', v_pre.id,
    'pre_checkin_status', v_pre.status,
    'payment_mode', v_s.payment_mode,
    'balance_enabled', v_s.payment_mode <> 'off' AND NOT v_collect,
    'balance_due', CASE WHEN v_s.payment_mode <> 'off' AND NOT v_collect THEN (v_bal ->> 'due')::numeric ELSE 0 END,
    'deposit_amount', CASE WHEN v_s.payment_mode <> 'off' THEN v_s.deposit_amount ELSE 0 END,
    'folio_id', v_bal ->> 'folio_id',
    'balance_payment_id', v_pre.balance_payment_id,
    'deposit_payment_id', v_pre.deposit_payment_id,
    'payment_status', coalesce(v_pre.payment_status, 'none'),
    'deposit_status', coalesce(v_pre.deposit_status, 'none'),
    'customer', jsonb_build_object(
      'name', coalesce(v_pre.full_name, (SELECT g.full_name FROM hotel_guests g WHERE g.id = v_res.primary_guest_id)),
      'email', coalesce(v_pre.email, (SELECT g.email FROM hotel_guests g WHERE g.id = v_res.primary_guest_id)),
      'phone', coalesce(v_pre.phone, (SELECT g.phone FROM hotel_guests g WHERE g.id = v_res.primary_guest_id)),
      'cpf', CASE WHEN v_pre.document_type = 'cpf' THEN regexp_replace(coalesce(v_pre.document_number, ''), '\D', '', 'g') END
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_payment_register(
  p_token      text,
  p_kind       text,
  p_payment_id text,
  p_status     text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate jsonb := checkin__token_gate(p_token);
  v_pre  reservation_pre_checkin_data;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  v_pre := checkin__current(v_gate ->> 'reservation_id');
  IF v_pre.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'data_first');
  END IF;

  IF p_kind = 'balance' THEN
    IF p_status NOT IN ('none', 'pending', 'paid', 'failed', 'at_hotel') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
    END IF;
    UPDATE reservation_pre_checkin_data
       SET balance_payment_id = coalesce(p_payment_id, balance_payment_id),
           payment_status = p_status
     WHERE id = v_pre.id;
  ELSIF p_kind = 'deposit' THEN
    IF p_status NOT IN ('none', 'pending', 'authorized', 'paid', 'failed') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
    END IF;
    UPDATE reservation_pre_checkin_data
       SET deposit_payment_id = coalesce(p_payment_id, deposit_payment_id),
           deposit_status = p_status
     WHERE id = v_pre.id;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind');
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('pre_checkin.payment_' || p_status, 'operations', v_gate ->> 'property_id', NULL, 'guest', 'reservation',
          v_gate ->> 'reservation_id', jsonb_build_object('kind', p_kind, 'payment_id', p_payment_id));

  RETURN jsonb_build_object('ok', true, 'steps', checkin__steps(checkin__current(v_gate ->> 'reservation_id')));
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_complete(p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate    jsonb := checkin__token_gate(p_token);
  v_res     reservations%ROWTYPE;
  v_pre     reservation_pre_checkin_data;
  v_s       checkin_online_settings;
  v_steps   jsonb;
  v_bal     jsonb;
  v_missing text[] := ARRAY[]::text[];
  v_prop    text;
  v_first   boolean;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  IF (v_gate ->> 'closed')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_closed');
  END IF;
  SELECT * INTO v_res FROM reservations WHERE id = v_gate ->> 'reservation_id';
  v_pre := checkin__current(v_res.id);
  IF v_pre.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'data_first');
  END IF;
  IF v_pre.status = 'approved' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_approved');
  END IF;

  v_s := checkin__settings(v_res.property_id);
  v_steps := checkin__steps(v_pre);
  v_bal := checkin__balance(v_res.id);

  IF NOT (v_steps ->> 'data')::boolean THEN v_missing := array_append(v_missing, 'data'); END IF;
  IF v_s.require_document AND NOT (v_steps ->> 'document')::boolean THEN v_missing := array_append(v_missing, 'document'); END IF;
  IF v_s.require_signature AND NOT (v_steps ->> 'signature')::boolean THEN v_missing := array_append(v_missing, 'signature'); END IF;
  IF NOT v_s.require_signature AND v_pre.terms_accepted_at IS NULL THEN v_missing := array_append(v_missing, 'terms'); END IF;
  IF v_s.payment_mode = 'required' AND NOT checkin__channel_collects(v_res.channel)
     AND coalesce((v_bal ->> 'due')::numeric, 0) > 0 AND v_pre.payment_status <> 'paid' THEN
    v_missing := array_append(v_missing, 'payment');
  END IF;
  IF v_s.payment_mode = 'required' AND v_s.deposit_amount > 0 AND v_pre.deposit_status NOT IN ('authorized', 'paid') THEN
    v_missing := array_append(v_missing, 'deposit');
  END IF;
  IF cardinality(v_missing) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'incomplete', 'missing', to_jsonb(v_missing));
  END IF;

  v_first := v_pre.completed_at IS NULL;
  UPDATE reservation_pre_checkin_data
     SET completed_at = coalesce(completed_at, now()),
         payment_status = CASE WHEN payment_status = 'none' AND coalesce((v_bal ->> 'due')::numeric, 0) > 0
                               AND v_s.payment_mode <> 'off' AND NOT checkin__channel_collects(v_res.channel)
                               THEN 'at_hotel' ELSE payment_status END
   WHERE id = v_pre.id;

  v_prop := v_res.property_id;
  IF v_first THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    VALUES ('pre_checkin.completed', 'operations', v_prop, NULL, 'guest', 'reservation', v_res.id,
            jsonb_build_object('pre_checkin_id', v_pre.id, 'status', v_pre.status, 'eta', v_pre.arrival_time_estimate));
  END IF;

  v_pre := checkin__current(v_res.id);
  RETURN jsonb_build_object(
    'ok', true,
    'first_completion', v_first,
    'property_id', v_prop,
    'property_name', (SELECT name FROM properties WHERE id = v_prop),
    'reservation_id', v_res.id,
    'guest_id', v_res.primary_guest_id,
    'confirmation_code', v_res.confirmation_code,
    'check_in_date', v_res.check_in_date,
    'check_out_date', v_res.check_out_date,
    'checkin_time', v_s.checkin_time,
    'eta', v_pre.arrival_time_estimate,
    'guest', jsonb_build_object('name', v_pre.full_name, 'email', v_pre.email, 'phone', v_pre.phone),
    'confirmation_sent_at', v_pre.confirmation_sent_at,
    'payment_status', v_pre.payment_status,
    'deposit_status', v_pre.deposit_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_confirmation_sent(p_token text, p_channel text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_gate jsonb := checkin__token_gate(p_token);
  v_pre  reservation_pre_checkin_data;
BEGIN
  IF v_gate ->> 'error' IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_gate ->> 'error');
  END IF;
  v_pre := checkin__current(v_gate ->> 'reservation_id');
  UPDATE reservation_pre_checkin_data
     SET confirmation_sent_at = now(), confirmation_channel = left(p_channel, 20)
   WHERE id = v_pre.id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_documents_due(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'bucket', d.storage_bucket, 'path', d.storage_path)), '[]'::jsonb)
    FROM (SELECT id, storage_bucket, storage_path FROM pre_checkin_documents
           WHERE purged_at IS NULL AND expires_at < now()
           ORDER BY expires_at LIMIT greatest(1, least(coalesce(p_limit, 50), 500))) d
$$;

CREATE OR REPLACE FUNCTION checkin_online_documents_mark_purged(p_ids text[], p_reason text DEFAULT 'retention')
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE pre_checkin_documents
     SET purged_at = now(),
         purge_reason = CASE WHEN p_reason IN ('retention', 'replaced', 'manual', 'lgpd') THEN p_reason ELSE 'retention' END
   WHERE id = ANY (coalesce(p_ids, '{}'::text[])) AND purged_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- ─── RPCs da gerência (authenticated) ───────────────────────────────

-- Owner/manager: autoriza a abertura de uma foto (a rota gera URL de 60 s).
CREATE OR REPLACE FUNCTION checkin_online_document_access(p_document_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_doc   pre_checkin_documents%ROWTYPE;
  v_role  text;
  v_actor text;
BEGIN
  SELECT * INTO v_doc FROM pre_checkin_documents WHERE id = p_document_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_doc.property_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_doc.purged_at IS NOT NULL OR v_doc.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'purged', 'purged_at', coalesce(v_doc.purged_at, v_doc.expires_at),
                              'purge_reason', coalesce(v_doc.purge_reason, 'retention'));
  END IF;

  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;
  UPDATE pre_checkin_documents
     SET access_count = access_count + 1, last_accessed_at = now(), last_accessed_by = v_actor
   WHERE id = p_document_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('pre_checkin.document_accessed', 'operations', v_doc.property_id, auth.uid()::text, v_role,
          'reservation', v_doc.reservation_id, jsonb_build_object('document_id', v_doc.id, 'kind', v_doc.kind));

  RETURN jsonb_build_object('ok', true, 'bucket', v_doc.storage_bucket, 'path', v_doc.storage_path,
                            'mime_type', v_doc.mime_type, 'expires_at', v_doc.expires_at);
END;
$$;

-- Evidências do check-in online de uma reserva (aba da reserva e /pre-checkins).
CREATE OR REPLACE FUNCTION checkin_online_evidence(p_reservation_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_res     reservations%ROWTYPE;
  v_role    text;
  v_pre     reservation_pre_checkin_data;
  v_docs    jsonb;
  v_pays    jsonb;
  v_tokens  jsonb;
  v_full    boolean;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  v_role := user_role_for(v_res.property_id);
  IF v_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  v_full := v_role IN ('owner', 'manager');
  v_pre := checkin__current(p_reservation_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'kind', d.kind, 'captured_at', d.captured_at, 'expires_at', d.expires_at,
           'purged_at', d.purged_at, 'purge_reason', d.purge_reason, 'access_count', d.access_count,
           'available', d.purged_at IS NULL AND d.expires_at > now()
         ) ORDER BY d.captured_at DESC), '[]'::jsonb)
    INTO v_docs
    FROM pre_checkin_documents d
   WHERE d.reservation_id = p_reservation_id AND (d.purge_reason IS DISTINCT FROM 'replaced') AND v_full;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'amount', p.amount, 'method', p.method, 'status', p.status, 'created_at', p.created_at,
           'kind', CASE WHEN p.id = v_pre.deposit_payment_id THEN 'deposit' ELSE 'balance' END
         ) ORDER BY p.created_at DESC), '[]'::jsonb)
    INTO v_pays
    FROM payments p
   WHERE p.id IN (v_pre.balance_payment_id, v_pre.deposit_payment_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'token_hint', left(t.token, 6) || '…', 'expires_at', t.expires_at, 'used_at', t.used_at,
           'active', t.expires_at > now(), 'created_at', t.created_at
         ) ORDER BY t.created_at DESC), '[]'::jsonb)
    INTO v_tokens
    FROM reservation_checkin_tokens t WHERE t.reservation_id = p_reservation_id;

  RETURN jsonb_build_object(
    'ok', true,
    'can_view_documents', v_full,
    'reservation', jsonb_build_object('id', v_res.id, 'code', v_res.confirmation_code, 'status', v_res.status,
                                      'check_in_date', v_res.check_in_date,
                                      'arrival_time_estimate', to_char(v_res.arrival_time_estimate, 'HH24:MI')),
    'tokens', v_tokens,
    'pre_checkin', CASE WHEN v_pre.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_pre.id,
      'status', v_pre.status,
      'rejection_reason', v_pre.rejection_reason,
      'submitted_at', v_pre.submitted_at,
      'completed_at', v_pre.completed_at,
      'submission_count', v_pre.submission_count,
      'steps', checkin__steps(v_pre),
      'full_name', v_pre.full_name,
      'document_type', v_pre.document_type,
      'document_number', CASE WHEN v_full THEN v_pre.document_number ELSE checkin__mask(v_pre.document_number) END,
      'date_of_birth', CASE WHEN v_full THEN v_pre.date_of_birth END,
      'nationality', v_pre.nationality,
      'email', v_pre.email,
      'phone', v_pre.phone,
      'city', v_pre.city,
      'state', v_pre.state,
      'arrival_time_estimate', v_pre.arrival_time_estimate,
      'travel_purpose', v_pre.travel_purpose,
      'transport_means', v_pre.transport_means,
      'companions', v_pre.companions,
      'fnrh', CASE WHEN v_full THEN v_pre.fnrh ELSE '{}'::jsonb END,
      'signature', CASE WHEN v_pre.signed_at IS NULL THEN NULL ELSE jsonb_build_object(
        'signed_at', v_pre.signed_at,
        'signer_name', v_pre.signer_name,
        'svg_path', CASE WHEN v_full THEN v_pre.signature_svg END,
        'terms_version', v_pre.terms_version,
        'terms_sha256', v_pre.terms_sha256,
        'signature_sha256', v_pre.signature_sha256,
        'ip', CASE WHEN v_full THEN v_pre.acceptance_ip END,
        'user_agent', CASE WHEN v_full THEN v_pre.acceptance_user_agent END
      ) END,
      'payment_status', v_pre.payment_status,
      'deposit_status', v_pre.deposit_status,
      'confirmation_sent_at', v_pre.confirmation_sent_at,
      'confirmation_channel', v_pre.confirmation_channel
    ) END,
    'documents', v_docs,
    'payments', v_pays
  );
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_settings_get(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v checkin_online_settings;
BEGIN
  IF user_role_for(p_property_id) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  v := checkin__settings(p_property_id);
  RETURN jsonb_build_object('ok', true, 'settings', to_jsonb(v) - 'updated_by',
                            'terms_text', checkin__terms_text(p_property_id),
                            'can_edit', user_role_for(p_property_id) IN ('owner', 'manager'));
END;
$$;

CREATE OR REPLACE FUNCTION checkin_online_settings_save(p_property_id text, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v     checkin_online_settings := checkin__settings(p_property_id);
  v_act text;
BEGIN
  IF user_role_for(p_property_id) IS NULL OR user_role_for(p_property_id) NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT id INTO v_act FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  INSERT INTO checkin_online_settings (
    property_id, require_document, require_signature, payment_mode, show_amounts, deposit_amount,
    document_retention_hours, checkin_time, checkout_time, terms_version, house_rules, updated_at, updated_by
  ) VALUES (
    p_property_id,
    coalesce((p_settings ->> 'require_document')::boolean, v.require_document),
    coalesce((p_settings ->> 'require_signature')::boolean, v.require_signature),
    coalesce(nullif(p_settings ->> 'payment_mode', ''), v.payment_mode),
    coalesce((p_settings ->> 'show_amounts')::boolean, v.show_amounts),
    coalesce((p_settings ->> 'deposit_amount')::numeric, v.deposit_amount),
    coalesce((p_settings ->> 'document_retention_hours')::integer, v.document_retention_hours),
    coalesce(nullif(p_settings ->> 'checkin_time', ''), v.checkin_time),
    coalesce(nullif(p_settings ->> 'checkout_time', ''), v.checkout_time),
    coalesce(nullif(p_settings ->> 'terms_version', ''), v.terms_version),
    CASE WHEN p_settings ? 'house_rules' THEN nullif(trim(p_settings ->> 'house_rules'), '') ELSE v.house_rules END,
    now(), v_act
  )
  ON CONFLICT (property_id) DO UPDATE SET
    require_document = EXCLUDED.require_document,
    require_signature = EXCLUDED.require_signature,
    payment_mode = EXCLUDED.payment_mode,
    show_amounts = EXCLUDED.show_amounts,
    deposit_amount = EXCLUDED.deposit_amount,
    document_retention_hours = EXCLUDED.document_retention_hours,
    checkin_time = EXCLUDED.checkin_time,
    checkout_time = EXCLUDED.checkout_time,
    terms_version = EXCLUDED.terms_version,
    house_rules = EXCLUDED.house_rules,
    updated_at = now(),
    updated_by = EXCLUDED.updated_by;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('pre_checkin.settings_updated', 'operations', p_property_id, auth.uid()::text, user_role_for(p_property_id),
          'property', p_property_id, coalesce(p_settings, '{}'::jsonb) - 'house_rules');

  RETURN checkin_online_settings_get(p_property_id);
END;
$$;

-- pre_checkin_list: mesmos campos de 076 + estado do check-in online.
-- LATERAL no primeiro item evita linha duplicada em reserva com 2+ quartos.
CREATE OR REPLACE FUNCTION pre_checkin_list(
  p_property_id text,
  p_status      text DEFAULT 'all'
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', d.id,
    'reservation_id', d.reservation_id,
    'confirmation_code', r.confirmation_code,
    'check_in_date', coalesce(ri.check_in_date, r.check_in_date),
    'check_out_date', coalesce(ri.check_out_date, r.check_out_date),
    'days_to_arrival', (coalesce(ri.check_in_date, r.check_in_date) - CURRENT_DATE)::integer,
    'full_name', d.full_name,
    'document_type', d.document_type,
    'document_number', d.document_number,
    'date_of_birth', d.date_of_birth,
    'email', d.email,
    'phone', d.phone,
    'city', d.city,
    'state', d.state,
    'arrival_time_estimate', d.arrival_time_estimate,
    'travel_purpose', d.travel_purpose,
    'travel_origin_city', d.travel_origin_city,
    'companions', d.companions,
    'has_photo', d.document_photo_path IS NOT NULL,
    'status', d.status,
    'submitted_at', d.submitted_at,
    'approved_at', d.approved_at,
    'rejection_reason', d.rejection_reason,
    'approved_by_name', p.name,
    -- check-in online (117)
    'completed_at', d.completed_at,
    'signed_at', d.signed_at,
    'has_signature', d.signed_at IS NOT NULL,
    'payment_status', d.payment_status,
    'deposit_status', d.deposit_status,
    'steps', checkin__steps(d)
  ) ORDER BY coalesce(ri.check_in_date, r.check_in_date) ASC NULLS LAST, d.submitted_at DESC)
  INTO v_result
  FROM reservation_pre_checkin_data d
  LEFT JOIN reservations r ON r.id = d.reservation_id
  LEFT JOIN LATERAL (
    SELECT x.check_in_date, x.check_out_date FROM reservation_items x
     WHERE x.reservation_id = d.reservation_id ORDER BY x.check_in_date LIMIT 1
  ) ri ON true
  LEFT JOIN profiles p ON p.id = d.approved_by
  WHERE d.property_id = p_property_id
    AND (p_status = 'all' OR d.status = p_status);

  RETURN jsonb_build_object(
    'ok', true,
    'pre_checkins', COALESCE(v_result, '[]'::jsonb),
    'count', jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

-- ─── Privilégios ────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION
  checkin__settings(text), checkin__terms_text(text), checkin__terms_sha256(text), checkin__balance(text),
  checkin__token_gate(text), checkin__current(text), checkin__steps(reservation_pre_checkin_data),
  checkin_online_document_add(text, text, text, text, integer, text),
  checkin_online_payment_quote(text), checkin_online_payment_register(text, text, text, text),
  checkin_online_complete(text), checkin_online_confirmation_sent(text, text),
  checkin_online_documents_due(integer), checkin_online_documents_mark_purged(text[], text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  checkin__settings(text), checkin__terms_text(text), checkin__terms_sha256(text), checkin__balance(text),
  checkin__token_gate(text), checkin__current(text), checkin__steps(reservation_pre_checkin_data),
  checkin_online_document_add(text, text, text, text, integer, text),
  checkin_online_payment_quote(text), checkin_online_payment_register(text, text, text, text),
  checkin_online_complete(text), checkin_online_confirmation_sent(text, text),
  checkin_online_documents_due(integer), checkin_online_documents_mark_purged(text[], text)
  TO service_role;

REVOKE ALL ON FUNCTION checkin_online_context(text), checkin_online_save(text, jsonb),
                       checkin_online_sign(text, text, text, boolean, boolean, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION checkin_online_context(text), checkin_online_save(text, jsonb),
                          checkin_online_sign(text, text, text, boolean, boolean, boolean, text)
  TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION checkin_online_document_access(text), checkin_online_evidence(text),
                       checkin_online_settings_get(text), checkin_online_settings_save(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION checkin_online_document_access(text), checkin_online_evidence(text),
                          checkin_online_settings_get(text), checkin_online_settings_save(text, jsonb)
  TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION pre_checkin_list(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- C. SEED — hotéis demo
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO checkin_online_settings (property_id, require_document, require_signature, payment_mode, show_amounts,
                                     deposit_amount, document_retention_hours, checkin_time, checkout_time, house_rules)
SELECT v.property_id, v.req_doc, v.req_sig, v.pay, v.show_amounts, v.deposit, v.retention, v.cin, v.cout, v.rules
  FROM (VALUES
    ('hc-demo-01', true,  true, 'optional', true,  300.00, 72, '14:00', '12:00',
     'Silêncio entre 22h e 8h. Piscina das 8h às 20h. Não é permitido fumar nos quartos (multa de R$ 450,00 pela higienização). Pets até 10 kg mediante aviso.'),
    ('hc-demo-02', true,  true, 'required', true,  0.00,   48, '15:00', '11:00',
     'Café da manhã das 7h às 10h30. Toalhas de praia na recepção. Visitantes precisam ser registrados na recepção.'),
    ('hc-demo-03', false, true, 'off',      false, 0.00,   24, '14:00', '12:00', NULL)
  ) AS v(property_id, req_doc, req_sig, pay, show_amounts, deposit, retention, cin, cout, rules)
 WHERE EXISTS (SELECT 1 FROM properties p WHERE p.id = v.property_id)
ON CONFLICT (property_id) DO NOTHING;

-- Política MFA demo: proprietário obrigatório com 14 dias de adaptação no hotel principal.
INSERT INTO auth_mfa_policies (property_id, required_roles, grace_until)
SELECT 'hc-demo-01', ARRAY['owner']::text[], now() + interval '14 days'
 WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT (property_id) DO NOTHING;

-- Tokens de check-in demo (hotel demo; links /checkin/demo-ci-…).
INSERT INTO reservation_checkin_tokens (token, reservation_id, property_id, guest_id, expires_at, used_at, created_at)
SELECT t.token, r.id, r.property_id, r.primary_guest_id, now() + t.expires, CASE WHEN t.used THEN now() - t.ago END, now() - t.ago
  FROM (VALUES
    ('demo-ci-arr01', 's95-r-arr-01', interval '5 days',  true,  interval '2 days'),
    ('demo-ci-arr02', 's95-r-arr-02', interval '5 days',  true,  interval '3 days'),
    ('demo-ci-arr03', 's95-r-arr-03', interval '6 days',  false, interval '1 day'),
    ('demo-ci-ana',   's95-r-fut-01', interval '6 days',  true,  interval '1 day'),
    ('demo-ci-bea',   's95-r-fut-02', interval '7 days',  true,  interval '2 days'),
    ('demo-ci-carlos','s95-r-fut-03', interval '7 days',  true,  interval '4 days'),
    ('demo-ci-fut04', 's95-r-fut-04', interval '-1 day',  false, interval '8 days'),
    ('demo-ci-r01',   's95-r-01',     interval '-2 days', true,  interval '9 days')
  ) AS t(token, reservation_id, expires, used, ago)
  JOIN reservations r ON r.id = t.reservation_id
ON CONFLICT (token) DO NOTHING;

INSERT INTO reservation_pre_checkin_data (
  id, reservation_id, property_id, token, full_name, document_type, document_number, document_country,
  date_of_birth, nationality, gender, profession, email, phone, address, city, state, country, zip_code,
  arrival_time_estimate, travel_purpose, travel_origin_city, transport_means, companions, fnrh,
  terms_accepted_at, privacy_accepted_at, marketing_opt_in, submitted_at, approved_at, rejection_reason, status,
  signature_svg, signer_name, signed_at, signature_sha256, terms_version, terms_sha256, acceptance_ip,
  acceptance_user_agent, document_captured_at, payment_status, deposit_status, completed_at, submission_count
)
SELECT s.id, r.id, r.property_id, s.token, s.full_name, 'cpf', s.doc, 'BR',
       s.dob, 'BR', s.gender, s.profession, s.email, s.phone, s.address, s.city, s.state, 'BR', s.zip,
       s.eta, s.purpose, s.origin, s.transport, s.companions::jsonb, s.fnrh::jsonb,
       CASE WHEN s.signed THEN now() - s.ago END, CASE WHEN s.signed THEN now() - s.ago END, s.marketing,
       now() - s.ago, CASE WHEN s.status = 'approved' THEN now() - s.ago + interval '3 hours' END, s.rejection, s.status,
       CASE WHEN s.signed THEN 'M 40 140 Q 70 40 100 110 Q 120 170 150 80 Q 170 20 195 115 Q 215 180 250 100 L 270 80 Q 300 60 320 125 Q 340 180 385 95 Q 410 45 445 110 L 490 130 Q 530 145 575 90 M 110 175 Q 320 160 545 172' END,
       CASE WHEN s.signed THEN s.full_name END,
       CASE WHEN s.signed THEN now() - s.ago END,
       CASE WHEN s.signed THEN encode(sha256(convert_to(s.id || '|seed', 'UTF8')), 'hex') END,
       CASE WHEN s.signed THEN '2026.11' END,
       CASE WHEN s.signed THEN checkin__terms_sha256(r.property_id) END,
       CASE WHEN s.signed THEN s.ip END,
       CASE WHEN s.signed THEN 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1' END,
       CASE WHEN s.doc_at THEN now() - s.ago END,
       s.pay_status, s.dep_status,
       CASE WHEN s.completed THEN now() - s.ago END,
       s.submissions
  FROM (VALUES
    -- 1. Chega hoje · completo, aguardando aprovação
    ('pcd-demo-arr01', 's95-r-arr-01', 'demo-ci-arr01', 'Marina Albuquerque Teixeira', '52998224725', DATE '1988-03-14', 'female',
     'Arquiteta', 'marina.teixeira@gmail.com', '+55 11 98123-4410', 'Rua Oscar Freire, 1120, ap 42', 'São Paulo', 'SP', '01426-001',
     '15:30', 'tourism', 'São Paulo', 'car', '[{"full_name":"Rafael Teixeira","document_number":"39053344705","relationship":"spouse"}]',
     '{"travel_purpose":"LAZER_FERIAS","transport":"AUTOMOVEL","race":"NAOINFORMAR","disability":"NAO","street_number":"1120","complement":"ap 42","neighborhood":"Jardins"}',
     true, true, true, 'submitted', NULL, interval '20 hours', '189.40.88.12', 'none', 'authorized', true, 1),
    -- 2. Chega hoje · aprovado pela recepção
    ('pcd-demo-arr02', 's95-r-arr-02', 'demo-ci-arr02', 'Eduardo Lacerda Bastos', '11144477735', DATE '1979-11-02', 'male',
     'Engenheiro', 'eduardo.bastos@itau-unibanco.com.br', '+55 21 99654-2201', 'Av. Atlântica, 2400', 'Rio de Janeiro', 'RJ', '22041-001',
     '18:00', 'business', 'Rio de Janeiro', 'plane', '[]',
     '{"travel_purpose":"NEGOCIOS","transport":"AVIAO","race":"NAOINFORMAR","disability":"NAO","street_number":"2400","neighborhood":"Copacabana"}',
     true, true, false, 'approved', NULL, interval '2 days', '177.92.14.201', 'at_hotel', 'none', true, 1),
    -- 4. Ana · em andamento (dados salvos, falta documento e assinatura)
    ('pcd-demo-ana', 's95-r-fut-01', 'demo-ci-ana', 'Ana Paula Ribeiro', '86288366757', DATE '1992-07-21', 'female',
     'Médica', 'ana.ribeiro@outlook.com', '+55 31 98877-1020', 'Rua da Bahia, 905', 'Belo Horizonte', 'MG', '30160-011',
     '20:00', 'tourism', 'Belo Horizonte', 'plane', '[]',
     '{"travel_purpose":"LAZER_FERIAS","transport":"AVIAO"}',
     false, false, false, 'submitted', NULL, interval '6 hours', NULL, 'none', 'none', false, 1),
    -- 5. Beatriz · recusado, precisa reenviar a foto
    ('pcd-demo-bea', 's95-r-fut-02', 'demo-ci-bea', 'Beatriz Campos Moura', '71428793860', DATE '1985-01-30', 'female',
     'Jornalista', 'beatriz.moura@g.globo', '+55 11 97711-3388', 'Rua Harmonia, 77', 'São Paulo', 'SP', '05435-000',
     '14:00', 'event', 'São Paulo', 'bus', '[{"full_name":"Luiza Moura","document_number":"","birth_date":"2015-05-10","is_minor":true,"relationship":"child"}]',
     '{"travel_purpose":"CONGRESSO_FEIRA","transport":"ONIBUS","guardian_name":"Beatriz Campos Moura"}',
     true, true, false, 'rejected', 'Foto do documento ilegível. Envie outra, com boa luz.', interval '1 day', '200.150.33.9', 'none', 'none', true, 1),
    -- 6. Carlos · reenviado após correção, completo com caução autorizada
    ('pcd-demo-carlos', 's95-r-fut-03', 'demo-ci-carlos', 'Carlos Henrique Duarte', '46014685868', DATE '1975-09-09', 'male',
     'Empresário', 'carlos.duarte@magazineluiza.com.br', '+55 16 99201-7745', 'Av. Presidente Vargas, 2121', 'Ribeirão Preto', 'SP', '14020-260',
     '16:45', 'business', 'Ribeirão Preto', 'car', '[]',
     '{"travel_purpose":"NEGOCIOS","transport":"AUTOMOVEL","race":"NAOINFORMAR","disability":"NAO"}',
     true, true, true, 'amended', NULL, interval '3 hours', '187.11.204.66', 'pending', 'authorized', true, 2),
    -- 8. Estadia em curso · aprovado, foto já descartada pela retenção
    ('pcd-demo-r01', 's95-r-01', 'demo-ci-r01', 'Fernanda Okada Lins', '35379838855', DATE '1990-12-05', 'female',
     'Designer', 'fernanda.lins@gmail.com', '+55 41 98450-6617', 'Rua XV de Novembro, 300', 'Curitiba', 'PR', '80020-310',
     '13:30', 'tourism', 'Curitiba', 'plane', '[]',
     '{"travel_purpose":"LAZER_FERIAS","transport":"AVIAO"}',
     true, true, true, 'approved', NULL, interval '6 days', '191.32.7.140', 'paid', 'none', true, 1)
  ) AS s(id, reservation_id, token, full_name, doc, dob, gender, profession, email, phone, address, city, state, zip,
         eta, purpose, origin, transport, companions, fnrh, signed, doc_at, marketing, status, rejection, ago, ip,
         pay_status, dep_status, completed, submissions)
  JOIN reservations r ON r.id = s.reservation_id
 WHERE EXISTS (SELECT 1 FROM reservation_checkin_tokens t WHERE t.token = s.token)
ON CONFLICT (id) DO NOTHING;

-- Metadados das fotos demo. Não há arquivo no bucket para os seeds: abrir
-- uma foto demo "disponível" responde "arquivo indisponível" (404) e a
-- purga por retenção remove só a linha quando vencer.
INSERT INTO pre_checkin_documents (id, property_id, reservation_id, pre_checkin_id, kind, storage_path, mime_type,
                                   size_bytes, sha256, captured_at, expires_at, purged_at, purge_reason, access_count)
SELECT d.id, p.property_id, p.reservation_id, p.id, d.kind, 'demo/' || d.id || '.jpg', 'image/jpeg', d.size,
       encode(sha256(convert_to(d.id, 'UTF8')), 'hex'), now() - d.ago, now() + d.expires_in,
       CASE WHEN d.purged THEN now() - interval '2 days' END, CASE WHEN d.purged THEN d.reason END, d.accesses
  FROM (VALUES
    ('pcdoc-demo-arr01-f', 'pcd-demo-arr01',  'document_front', 412000, interval '20 hours', interval '3 days',  false, NULL,        0),
    ('pcdoc-demo-arr02-f', 'pcd-demo-arr02',  'document_front', 388000, interval '2 days',   interval '3 days',  false, NULL,        1),
    ('pcdoc-demo-bea-f',   'pcd-demo-bea',    'document_front', 96000,  interval '1 day',    interval '8 days',  true,  'manual',    1),
    ('pcdoc-demo-car-f',   'pcd-demo-carlos', 'document_front', 455000, interval '3 hours',  interval '10 days', false, NULL,        0),
    ('pcdoc-demo-r01-f',   'pcd-demo-r01',    'document_front', 402000, interval '6 days',   interval '-3 days', true,  'retention', 2)
  ) AS d(id, pre_id, kind, size, ago, expires_in, purged, reason, accesses)
  JOIN reservation_pre_checkin_data p ON p.id = d.pre_id
ON CONFLICT (id) DO NOTHING;

UPDATE reservation_pre_checkin_data d
   SET document_photo_path = 'pcdoc:' || x.id
  FROM pre_checkin_documents x
 WHERE x.pre_checkin_id = d.id AND x.kind = 'document_front' AND x.id LIKE 'pcdoc-demo-%'
   AND d.document_photo_path IS NULL;

COMMIT;
