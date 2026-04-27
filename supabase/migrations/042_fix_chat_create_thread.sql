-- Migration 042: fix chat_create_thread — Postgres não aceita
-- set-returning function (`unnest`) dentro de CASE/WHEN.
--
-- Bug: SELECT v_thread_id, unnest(v_participants),
--             CASE WHEN unnest(v_participants) = v_actor THEN 'admin' ELSE 'member' END
-- → erro 42804 "argument of CASE/WHEN must not return a set"
--
-- Fix: usar `FROM unnest(...) AS u(profile_id)` e referenciar a coluna,
-- não chamar unnest 2x na mesma SELECT.

BEGIN;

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

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_participants := array_distinct(array_append(p_participant_profile_ids, v_actor_profile_id));

  IF p_type = 'direct' AND array_length(v_participants, 1) <> 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'direct_requires_two_participants');
  END IF;

  INSERT INTO chat_threads (property_id, type, title, created_by)
  VALUES (p_property_id, p_type, p_title, v_actor_profile_id)
  RETURNING id INTO v_thread_id;

  -- Fix: itera unnest UMA vez via FROM clause; CASE referencia a coluna
  INSERT INTO chat_participants (thread_id, profile_id, role)
  SELECT v_thread_id, u.pid,
         CASE WHEN u.pid = v_actor_profile_id THEN 'admin' ELSE 'member' END
  FROM unnest(v_participants) AS u(pid)
  ON CONFLICT (thread_id, profile_id) DO NOTHING;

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

GRANT EXECUTE ON FUNCTION chat_create_thread(text, text, text[], text, text) TO authenticated;

COMMIT;
