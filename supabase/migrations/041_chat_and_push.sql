-- Migration 041: Chat real-time + Push Subscriptions (Sprint 4B)
--
-- Sistema completo de mensageria interna do hotel + endpoints Web Push.
-- Realtime via Supabase Realtime channels (websocket nativo).
--
-- Modelo:
--   chat_threads        — uma "conversa" (DM 1-1 ou grupo)
--   chat_participants   — quem participa de cada thread
--   chat_messages       — as mensagens em si
--   push_subscriptions  — endpoint Web Push de cada device do user
--
-- RLS:
--   - Vê thread se: é da minha property E sou participante
--   - Vê msg se: sou participante da thread
--   - Insere msg se: sou participante + sender_profile_id = eu
--   - Atualiza msg só se: sender = eu (edit/delete)
--   - Atualiza participant só pra mim (last_read_at, muted)
--   - push_subscriptions: só do próprio auth_user_id
--
-- Realtime: chat_messages + chat_threads adicionadas à publication
-- supabase_realtime — qualquer client autenticado recebe INSERT/UPDATE
-- via websocket (com RLS aplicada).
--
-- RPCs (SECURITY DEFINER, gateadas por pms_assert_property_member):
--   chat_create_thread()        cria thread + participantes + msg inicial opcional
--   chat_send_message()         insere msg + atualiza last_msg + emite event
--   chat_mark_read()            atualiza last_read_at do participante
--   chat_list_threads()         lista do user com unread_count
--   chat_thread_messages()      paginação de msgs de uma thread

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- Tabelas
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS chat_threads (
  id              text PRIMARY KEY DEFAULT 'thread_' || replace(gen_random_uuid()::text, '-', ''),
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  type            text NOT NULL CHECK (type IN ('direct', 'group', 'broadcast')),
  title           text,
  created_by      text REFERENCES profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  last_message_preview text,
  archived        boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS chat_participants (
  thread_id       text NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  profile_id      text NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role            text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  joined_at       timestamptz NOT NULL DEFAULT now(),
  last_read_at    timestamptz NOT NULL DEFAULT now(),
  muted           boolean NOT NULL DEFAULT false,
  PRIMARY KEY (thread_id, profile_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id                  text PRIMARY KEY DEFAULT 'msg_' || replace(gen_random_uuid()::text, '-', ''),
  thread_id           text NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  sender_profile_id   text NOT NULL REFERENCES profiles(id) ON DELETE SET NULL,
  body                text NOT NULL,
  kind                text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'image', 'file', 'system')),
  attachments         jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  edited_at           timestamptz,
  deleted_at          timestamptz,
  reply_to_message_id text REFERENCES chat_messages(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id            text PRIMARY KEY DEFAULT 'pushsub_' || replace(gen_random_uuid()::text, '-', ''),
  auth_user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint      text NOT NULL UNIQUE,
  p256dh        text NOT NULL,
  auth_secret   text NOT NULL,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);

-- ═════════════════════════════════════════════════════════════════════
-- Índices
-- ═════════════════════════════════════════════════════════════════════
CREATE INDEX IF NOT EXISTS idx_chat_messages_thread_created
  ON chat_messages(thread_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_threads_property_last_msg
  ON chat_threads(property_id, last_message_at DESC) WHERE archived = false;
CREATE INDEX IF NOT EXISTS idx_chat_participants_profile
  ON chat_participants(profile_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON push_subscriptions(auth_user_id);

-- ═════════════════════════════════════════════════════════════════════
-- RLS
-- ═════════════════════════════════════════════════════════════════════
ALTER TABLE chat_threads        ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_participants   ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages       ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chat_threads_select ON chat_threads;
CREATE POLICY chat_threads_select ON chat_threads FOR SELECT TO authenticated
USING (
  property_id IN (SELECT property_id FROM user_property_ids())
  AND id IN (
    SELECT thread_id FROM chat_participants WHERE profile_id = pms_current_profile_id()
  )
);

DROP POLICY IF EXISTS chat_participants_select ON chat_participants;
CREATE POLICY chat_participants_select ON chat_participants FOR SELECT TO authenticated
USING (
  thread_id IN (
    SELECT thread_id FROM chat_participants WHERE profile_id = pms_current_profile_id()
  )
);

DROP POLICY IF EXISTS chat_participants_update ON chat_participants;
CREATE POLICY chat_participants_update ON chat_participants FOR UPDATE TO authenticated
USING (profile_id = pms_current_profile_id())
WITH CHECK (profile_id = pms_current_profile_id());

DROP POLICY IF EXISTS chat_messages_select ON chat_messages;
CREATE POLICY chat_messages_select ON chat_messages FOR SELECT TO authenticated
USING (
  thread_id IN (
    SELECT thread_id FROM chat_participants WHERE profile_id = pms_current_profile_id()
  )
);

DROP POLICY IF EXISTS chat_messages_insert ON chat_messages;
CREATE POLICY chat_messages_insert ON chat_messages FOR INSERT TO authenticated
WITH CHECK (
  sender_profile_id = pms_current_profile_id()
  AND thread_id IN (
    SELECT thread_id FROM chat_participants WHERE profile_id = pms_current_profile_id()
  )
);

DROP POLICY IF EXISTS chat_messages_update ON chat_messages;
CREATE POLICY chat_messages_update ON chat_messages FOR UPDATE TO authenticated
USING (sender_profile_id = pms_current_profile_id())
WITH CHECK (sender_profile_id = pms_current_profile_id());

DROP POLICY IF EXISTS push_subs_select ON push_subscriptions;
CREATE POLICY push_subs_select ON push_subscriptions FOR SELECT TO authenticated
USING (auth_user_id = auth.uid());

DROP POLICY IF EXISTS push_subs_insert ON push_subscriptions;
CREATE POLICY push_subs_insert ON push_subscriptions FOR INSERT TO authenticated
WITH CHECK (auth_user_id = auth.uid());

DROP POLICY IF EXISTS push_subs_delete ON push_subscriptions;
CREATE POLICY push_subs_delete ON push_subscriptions FOR DELETE TO authenticated
USING (auth_user_id = auth.uid());

-- ═════════════════════════════════════════════════════════════════════
-- Realtime publication — clients recebem INSERT/UPDATE via websocket
-- ═════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE chat_messages;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'chat_threads'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE chat_threads;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'chat_participants'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE chat_participants;
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- supabase_realtime publication pode não existir em ambientes raw Postgres
  RAISE NOTICE 'realtime publication skipped: %', SQLERRM;
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: chat_create_thread
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION chat_create_thread(
  p_property_id  text,
  p_type         text,
  p_participant_profile_ids text[],
  p_title        text DEFAULT NULL,
  p_initial_message text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor_profile_id text;
  v_thread_id text;
  v_message_id text;
  v_participants text[];
BEGIN
  v_actor_profile_id := pms_current_profile_id();
  IF v_actor_profile_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_profile');
  END IF;

  -- Verifica se o user é da property
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Garante que o criador está na lista
  v_participants := array_distinct(array_append(p_participant_profile_ids, v_actor_profile_id));

  -- Direct: exige exatamente 2 participantes (auto-dedup)
  IF p_type = 'direct' AND array_length(v_participants, 1) <> 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'direct_requires_two_participants');
  END IF;

  INSERT INTO chat_threads (property_id, type, title, created_by)
  VALUES (p_property_id, p_type, p_title, v_actor_profile_id)
  RETURNING id INTO v_thread_id;

  -- Adiciona todos os participantes (criador como admin)
  INSERT INTO chat_participants (thread_id, profile_id, role)
  SELECT v_thread_id, unnest(v_participants),
         CASE WHEN unnest(v_participants) = v_actor_profile_id THEN 'admin' ELSE 'member' END
  ON CONFLICT (thread_id, profile_id) DO NOTHING;

  -- Mensagem inicial opcional
  IF p_initial_message IS NOT NULL AND length(trim(p_initial_message)) > 0 THEN
    INSERT INTO chat_messages (thread_id, sender_profile_id, body, kind)
    VALUES (v_thread_id, v_actor_profile_id, p_initial_message, 'text')
    RETURNING id INTO v_message_id;

    UPDATE chat_threads SET
      last_message_at = now(),
      last_message_preview = LEFT(p_initial_message, 120)
    WHERE id = v_thread_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'thread_id', v_thread_id,
    'message_id', v_message_id,
    'participants', v_participants
  );
END;
$$;

-- Helper utilitário pra dedup de array
CREATE OR REPLACE FUNCTION array_distinct(anyarray) RETURNS anyarray
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY(SELECT DISTINCT unnest($1) ORDER BY 1)
$$;

GRANT EXECUTE ON FUNCTION chat_create_thread(text, text, text[], text, text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: chat_send_message
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION chat_send_message(
  p_thread_id    text,
  p_body         text,
  p_kind         text DEFAULT 'text',
  p_attachments  jsonb DEFAULT NULL,
  p_reply_to_message_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor_profile_id text;
  v_message_id text;
  v_property_id text;
  v_participants jsonb;
BEGIN
  v_actor_profile_id := pms_current_profile_id();
  IF v_actor_profile_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_profile');
  END IF;

  -- Confirma que sou participante e pega property_id pra emit event
  SELECT t.property_id INTO v_property_id
  FROM chat_threads t
  JOIN chat_participants p ON p.thread_id = t.id
  WHERE t.id = p_thread_id AND p.profile_id = v_actor_profile_id
  LIMIT 1;

  IF v_property_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden_or_missing');
  END IF;

  IF length(trim(p_body)) = 0 AND p_attachments IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_message');
  END IF;

  INSERT INTO chat_messages (thread_id, sender_profile_id, body, kind, attachments, reply_to_message_id)
  VALUES (p_thread_id, v_actor_profile_id, p_body, p_kind, p_attachments, p_reply_to_message_id)
  RETURNING id INTO v_message_id;

  UPDATE chat_threads SET
    last_message_at = now(),
    last_message_preview = LEFT(p_body, 120)
  WHERE id = p_thread_id;

  -- Auto mark-as-read pro próprio sender
  UPDATE chat_participants SET last_read_at = now()
  WHERE thread_id = p_thread_id AND profile_id = v_actor_profile_id;

  -- Lista de outros participantes (pra Sprint 4B push fan-out)
  SELECT jsonb_agg(jsonb_build_object(
    'profile_id', p.profile_id,
    'auth_user_id', pr.auth_user_id
  )) INTO v_participants
  FROM chat_participants p
  JOIN profiles pr ON pr.id = p.profile_id
  WHERE p.thread_id = p_thread_id
    AND p.profile_id <> v_actor_profile_id
    AND p.muted = false;

  -- Event log
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (
    'chat.message_sent', 'chat', v_property_id, v_actor_profile_id, NULL,
    'chat_message', v_message_id,
    jsonb_build_object(
      'thread_id', p_thread_id,
      'sender_profile_id', v_actor_profile_id,
      'body_preview', LEFT(p_body, 200),
      'kind', p_kind,
      'recipients', v_participants
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'message_id', v_message_id,
    'recipients', v_participants
  );
END;
$$;

GRANT EXECUTE ON FUNCTION chat_send_message(text, text, text, jsonb, text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: chat_mark_read
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION chat_mark_read(p_thread_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile_id text;
BEGIN
  v_profile_id := pms_current_profile_id();
  IF v_profile_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_profile'); END IF;

  UPDATE chat_participants
  SET last_read_at = now()
  WHERE thread_id = p_thread_id AND profile_id = v_profile_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION chat_mark_read(text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: chat_list_threads — todas as threads do user com unread_count
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION chat_list_threads() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile_id text;
  v_result jsonb;
BEGIN
  v_profile_id := pms_current_profile_id();
  IF v_profile_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_profile'); END IF;

  SELECT COALESCE(jsonb_agg(thread_data ORDER BY last_message_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      jsonb_build_object(
        'id', t.id,
        'property_id', t.property_id,
        'type', t.type,
        'title', t.title,
        'last_message_at', t.last_message_at,
        'last_message_preview', t.last_message_preview,
        'archived', t.archived,
        'unread_count', (
          SELECT COUNT(*)::int FROM chat_messages m
          WHERE m.thread_id = t.id
            AND m.created_at > p.last_read_at
            AND m.sender_profile_id <> v_profile_id
            AND m.deleted_at IS NULL
        ),
        'participants', (
          SELECT jsonb_agg(jsonb_build_object(
            'profile_id', cp.profile_id,
            'name', pr.name,
            'avatar', pr.avatar,
            'role', cp.role,
            'last_read_at', cp.last_read_at
          ))
          FROM chat_participants cp
          JOIN profiles pr ON pr.id = cp.profile_id
          WHERE cp.thread_id = t.id
        )
      ) AS thread_data,
      t.last_message_at AS last_message_at
    FROM chat_threads t
    JOIN chat_participants p ON p.thread_id = t.id
    WHERE p.profile_id = v_profile_id
      AND t.archived = false
  ) sub;

  RETURN jsonb_build_object('ok', true, 'threads', v_result);
END;
$$;

GRANT EXECUTE ON FUNCTION chat_list_threads() TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: chat_thread_messages — paginação cursor-based
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION chat_thread_messages(
  p_thread_id text,
  p_before    timestamptz DEFAULT NULL,
  p_limit     integer DEFAULT 50
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile_id text;
  v_result jsonb;
BEGIN
  v_profile_id := pms_current_profile_id();
  IF v_profile_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_profile'); END IF;

  -- Confirma que sou participante
  IF NOT EXISTS (
    SELECT 1 FROM chat_participants
    WHERE thread_id = p_thread_id AND profile_id = v_profile_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(jsonb_agg(msg_data ORDER BY created_at), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      jsonb_build_object(
        'id', m.id,
        'thread_id', m.thread_id,
        'sender_profile_id', m.sender_profile_id,
        'sender_name', pr.name,
        'sender_avatar', pr.avatar,
        'body', m.body,
        'kind', m.kind,
        'attachments', m.attachments,
        'created_at', m.created_at,
        'edited_at', m.edited_at,
        'deleted_at', m.deleted_at,
        'reply_to_message_id', m.reply_to_message_id
      ) AS msg_data,
      m.created_at AS created_at
    FROM chat_messages m
    JOIN profiles pr ON pr.id = m.sender_profile_id
    WHERE m.thread_id = p_thread_id
      AND (p_before IS NULL OR m.created_at < p_before)
    ORDER BY m.created_at DESC
    LIMIT GREATEST(1, LEAST(p_limit, 200))
  ) sub;

  RETURN jsonb_build_object('ok', true, 'messages', v_result);
END;
$$;

GRANT EXECUTE ON FUNCTION chat_thread_messages(text, timestamptz, integer) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC: push_register_subscription
-- Registra Web Push subscription do device atual.
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION push_register_subscription(
  p_endpoint    text,
  p_p256dh      text,
  p_auth_secret text,
  p_user_agent  text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_id text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_auth'); END IF;

  INSERT INTO push_subscriptions (auth_user_id, endpoint, p256dh, auth_secret, user_agent)
  VALUES (v_uid, p_endpoint, p_p256dh, p_auth_secret, p_user_agent)
  ON CONFLICT (endpoint) DO UPDATE SET
    auth_user_id = EXCLUDED.auth_user_id,
    p256dh = EXCLUDED.p256dh,
    auth_secret = EXCLUDED.auth_secret,
    user_agent = EXCLUDED.user_agent,
    last_seen_at = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION push_register_subscription(text, text, text, text) TO authenticated;

COMMIT;
