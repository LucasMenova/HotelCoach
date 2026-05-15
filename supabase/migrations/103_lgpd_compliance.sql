-- ─────────────────────────────────────────────────────────────────
-- 103_lgpd_compliance.sql · LGPD compliance package (Art. 7, 18, 37, 48)
--
-- Adiciona consent tracking, função de anonimização, e infraestrutura
-- pra exercício de direitos do titular antes do go-live UHNW.
--
-- Réplica do package criado no Casa em 2026-05-13.
-- ─────────────────────────────────────────────────────────────────

-- ───── 1. Consent tracking em profiles ─────
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS accepted_terms_at         timestamptz,
  ADD COLUMN IF NOT EXISTS accepted_terms_version    text,
  ADD COLUMN IF NOT EXISTS accepted_privacy_at       timestamptz,
  ADD COLUMN IF NOT EXISTS accepted_privacy_version  text,
  ADD COLUMN IF NOT EXISTS cookies_consent_at        timestamptz,
  ADD COLUMN IF NOT EXISTS cookies_consent_functional boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS cookies_consent_analytics  boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS wellness_consent_at       timestamptz,
  ADD COLUMN IF NOT EXISTS deletion_requested_at     timestamptz,
  ADD COLUMN IF NOT EXISTS anonymized_at             timestamptz;

COMMENT ON COLUMN profiles.accepted_terms_at IS
  'Timestamp do aceite dos Termos de Uso (Art. 8 LGPD — consentimento).';
COMMENT ON COLUMN profiles.accepted_privacy_at IS
  'Timestamp do aceite da Política de Privacidade (Art. 9).';
COMMENT ON COLUMN profiles.anonymized_at IS
  'Timestamp quando o titular foi anonimizado (Art. 18 IV — eliminação).';

-- Index pra busca rápida de pendências de aceite
CREATE INDEX IF NOT EXISTS idx_profiles_accepted_terms_at ON profiles(accepted_terms_at)
  WHERE accepted_terms_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_anonymized_at ON profiles(anonymized_at)
  WHERE anonymized_at IS NOT NULL;

-- ───── 2. Função anonymize_profile · Art. 18 IV ─────
-- SECURITY DEFINER pra rodar como service role mesmo chamado de
-- API route com JWT do user (ele só pode anonimizar a SI MESMO).
CREATE OR REPLACE FUNCTION anonymize_profile(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count int;
  v_caller uuid;
BEGIN
  v_caller := auth.uid();

  -- Guard: só o próprio titular ou um service role pode anonimizar
  IF v_caller IS NOT NULL AND v_caller <> p_user_id THEN
    RAISE EXCEPTION 'forbidden: only the data subject can request anonymization';
  END IF;

  -- Guard: sole owner não pode ser anonimizado se há property dependente
  -- (proteção contra órfão de propriedade)
  IF EXISTS (
    SELECT 1 FROM property_memberships pm
    WHERE pm.user_id = p_user_id AND pm.role = 'owner'
    AND NOT EXISTS (
      SELECT 1 FROM property_memberships pm2
      WHERE pm2.property_id = pm.property_id
      AND pm2.user_id <> p_user_id
      AND pm2.role = 'owner'
    )
  ) THEN
    RAISE EXCEPTION 'cannot anonymize: sole owner of one or more properties. Transfer ownership first.';
  END IF;

  -- ───── PII em profiles ─────
  UPDATE profiles SET
    full_name      = 'Usuário removido',
    email          = NULL,
    phone          = NULL,
    avatar_url     = NULL,
    document_number = NULL,
    anonymized_at  = now()
  WHERE id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- ───── Messages: anonimizar body que cite PII ─────
  UPDATE messages SET
    body = '[mensagem removida por solicitação do titular]'
  WHERE sender_id = p_user_id
  AND body IS NOT NULL;

  -- Notifications direcionadas ao user — body em prosa pode ter nome
  UPDATE notifications SET
    body = '[notificação anonimizada]'
  WHERE user_id = p_user_id;

  -- ───── Wellness sessions: HARD DELETE (Art. 11 — dados sensíveis) ─────
  -- Wellness é dado sensível (saúde, biometria); LGPD exige eliminação
  -- mais agressiva. Não basta anonimizar, deleta.
  DELETE FROM wellness_sessions WHERE user_id = p_user_id;

  -- ───── Time clock: notas podem conter info pessoal ─────
  UPDATE time_clock_entries SET
    notes = NULL
  WHERE staff_id = p_user_id AND notes IS NOT NULL;

  -- ───── Emergency contacts: deleta (Art. 18 IV) ─────
  DELETE FROM emergency_contacts WHERE staff_id = p_user_id;

  -- ───── Event log: registra evento ─────
  INSERT INTO event_log (
    type, actor_id, property_id, entity_type, entity_id, payload
  ) VALUES (
    'user.anonymized', v_caller, NULL, 'profile', p_user_id::text,
    jsonb_build_object(
      'anonymized_at', now(),
      'reason', 'data subject request — Art. 18 IV LGPD'
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'anonymized_at', now()
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION anonymize_profile(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION anonymize_profile(uuid) TO authenticated;

COMMENT ON FUNCTION anonymize_profile IS
  'Anonimiza o profile do titular (Art. 18 IV LGPD). Hard-deleta wellness '
  '(sensível Art. 11). Bloqueia se sole owner. Emite evento user.anonymized.';

-- ───── 3. Função export_user_data · Art. 18 II (portabilidade) ─────
CREATE OR REPLACE FUNCTION export_user_data(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile jsonb;
  v_memberships jsonb;
  v_messages jsonb;
  v_notifications jsonb;
  v_caller uuid;
BEGIN
  v_caller := auth.uid();
  IF v_caller IS NOT NULL AND v_caller <> p_user_id THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT to_jsonb(p) INTO v_profile FROM profiles p WHERE id = p_user_id;
  SELECT jsonb_agg(to_jsonb(pm)) INTO v_memberships
    FROM property_memberships pm WHERE pm.user_id = p_user_id;
  SELECT jsonb_agg(to_jsonb(m)) INTO v_messages
    FROM messages m WHERE m.sender_id = p_user_id;
  SELECT jsonb_agg(to_jsonb(n)) INTO v_notifications
    FROM notifications n WHERE n.user_id = p_user_id;

  RETURN jsonb_build_object(
    'exported_at', now(),
    'subject_id', p_user_id,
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
  'Exporta todos os dados do titular em JSON (Art. 18 II — portabilidade).';
