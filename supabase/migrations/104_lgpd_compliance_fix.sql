-- ─────────────────────────────────────────────────────────────────
-- 104_lgpd_compliance_fix.sql · Correção do schema das funções LGPD
--
-- A migration 103 foi escrita assumindo schema "padrão" (user_id uuid),
-- mas no Domus Hotel o schema é:
--   - profiles.id é TEXT, com FK profiles.auth_user_id pra auth.users.id (uuid)
--   - property_memberships.auth_user_id (não user_id)
--   - chat_messages.sender_profile_id (text), tabela chat_messages
--   - notifications.recipient_id (text)
--   - wellness_sessions.user_id é text (= profiles.id)
--   - time_clock_entries.staff_id, .note (singular)
--   - emergency_contacts.staff_id
--   - profiles.name (não full_name), .avatar (não avatar_url)
--
-- Esta migration substitui anonymize_profile e export_user_data com
-- queries corretas pro schema real.
-- ─────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS anonymize_profile(uuid);
DROP FUNCTION IF EXISTS export_user_data(uuid);

-- ───── anonymize_profile — recebe auth.users.id (uuid) ─────
CREATE OR REPLACE FUNCTION anonymize_profile(p_auth_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller       uuid;
  v_profile_id   text;
BEGIN
  v_caller := auth.uid();

  -- Guard: só o próprio titular (ou service role) pode anonimizar
  IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
    RAISE EXCEPTION 'forbidden: only the data subject can request anonymization';
  END IF;

  -- Resolve profile_id (text) a partir do auth_user_id (uuid)
  SELECT id INTO v_profile_id
    FROM profiles
    WHERE auth_user_id = p_auth_user_id
    LIMIT 1;

  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'profile not found for auth_user_id %', p_auth_user_id;
  END IF;

  -- Guard: sole owner não pode ser anonimizado
  IF EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.auth_user_id = p_auth_user_id AND pm.role = 'owner'
    AND NOT EXISTS (
      SELECT 1 FROM property_memberships pm2
      WHERE pm2.property_id = pm.property_id
        AND pm2.auth_user_id <> p_auth_user_id
        AND pm2.role = 'owner'
    )
  ) THEN
    RAISE EXCEPTION 'cannot anonymize: sole owner of one or more properties. Transfer ownership first.';
  END IF;

  -- ───── PII em profiles ─────
  UPDATE profiles SET
    name           = 'Usuário removido',
    email          = NULL,
    phone          = NULL,
    avatar         = NULL,
    anonymized_at  = now()
  WHERE id = v_profile_id;

  -- ───── chat_messages: anonimizar body do sender ─────
  UPDATE chat_messages SET
    body = '[mensagem removida por solicitação do titular]'
  WHERE sender_profile_id = v_profile_id
    AND body IS NOT NULL;

  -- ───── Notifications direcionadas ─────
  UPDATE notifications SET
    body = '[notificação anonimizada]'
  WHERE recipient_id = v_profile_id;

  -- ───── Wellness sessions: HARD DELETE (Art. 11 — dados sensíveis) ─────
  DELETE FROM wellness_sessions WHERE user_id = v_profile_id;

  -- ───── Time clock: nota pode conter info pessoal ─────
  UPDATE time_clock_entries SET note = NULL
    WHERE staff_id = v_profile_id AND note IS NOT NULL;

  -- ───── Emergency contacts: deleta ─────
  DELETE FROM emergency_contacts WHERE staff_id = v_profile_id;

  -- ───── Event log ─────
  INSERT INTO event_log (
    type, actor_id, property_id, entity_type, entity_id, payload
  ) VALUES (
    'user.anonymized',
    v_caller::text,
    NULL,
    'profile',
    v_profile_id,
    jsonb_build_object(
      'anonymized_at', now(),
      'reason', 'data subject request — Art. 18 IV LGPD'
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'profile_id', v_profile_id,
    'anonymized_at', now()
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION anonymize_profile(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION anonymize_profile(uuid) TO authenticated;

COMMENT ON FUNCTION anonymize_profile IS
  'Anonimiza o profile do titular (Art. 18 IV LGPD). Recebe auth_user_id, '
  'resolve profile_id internamente. Hard-deleta wellness_sessions (Art. 11). '
  'Bloqueia se sole owner.';

-- ───── export_user_data — recebe auth.users.id (uuid) ─────
CREATE OR REPLACE FUNCTION export_user_data(p_auth_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller       uuid;
  v_profile_id   text;
  v_profile      jsonb;
  v_memberships  jsonb;
  v_messages     jsonb;
  v_notifications jsonb;
BEGIN
  v_caller := auth.uid();
  IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT id INTO v_profile_id
    FROM profiles WHERE auth_user_id = p_auth_user_id LIMIT 1;

  SELECT to_jsonb(p) INTO v_profile
    FROM profiles p WHERE p.id = v_profile_id;

  SELECT jsonb_agg(to_jsonb(pm)) INTO v_memberships
    FROM property_memberships pm WHERE pm.auth_user_id = p_auth_user_id;

  SELECT jsonb_agg(to_jsonb(m)) INTO v_messages
    FROM chat_messages m WHERE m.sender_profile_id = v_profile_id;

  SELECT jsonb_agg(to_jsonb(n)) INTO v_notifications
    FROM notifications n WHERE n.recipient_id = v_profile_id;

  RETURN jsonb_build_object(
    'exported_at', now(),
    'subject_auth_id', p_auth_user_id,
    'subject_profile_id', v_profile_id,
    'profile', v_profile,
    'memberships', COALESCE(v_memberships, '[]'::jsonb),
    'messages', COALESCE(v_messages, '[]'::jsonb),
    'notifications', COALESCE(v_notifications, '[]'::jsonb),
    'lgpd_basis', 'Art. 18 II — direito à portabilidade'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION export_user_data(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION export_user_data(uuid) TO authenticated;

COMMENT ON FUNCTION export_user_data IS
  'Exporta dados do titular em JSON (Art. 18 II — portabilidade). Recebe '
  'auth_user_id (uuid) e resolve profile_id (text) internamente.';
