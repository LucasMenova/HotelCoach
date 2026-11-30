-- Migration 107: Mensageria + Inbox unificada do hóspede.
--
-- Uma caixa de entrada por hotel com WhatsApp, e-mail e SMS:
--   • inbox_conversations — uma conversa por contato e canal (telefone ou
--     e-mail normalizado), ligada ao hóspede e à reserva mais relevante,
--     com não lidas, responsável e janela de 24h do WhatsApp.
--   • inbox_messages — mensagens de entrada e saída, status de entrega,
--     IDs do provedor e marca de "simulada" (hotel sem credenciais).
--
-- Reaproveita o que já existe:
--   • reservation_communications (055) continua sendo a fila automática e o
--     log por reserva. Toda saída com reserva grava/atualiza uma linha lá
--     (aba "Comunicações" do detalhe da reserva) e inbox_messages.communication_id
--     aponta para ela.
--   • communication_templates (055/069) vira a biblioteca de respostas do
--     composer. Ganha provider_template_name/language para mapear um modelo
--     local a um template aprovado na Meta (envio fora da janela de 24h).
--   • event_log recebe guest_message.sent/received e inbox.* com
--     payload.reservationId (aparece no "Histórico" da reserva).
--   • notifications recebe um aviso quando uma conversa passa a ter não lidas.
--
-- Segurança:
--   • Leitura por RLS com user_property_ids(); nenhuma escrita direta.
--   • RPCs de usuário (SECURITY DEFINER) exigem papel owner/manager/staff
--     na propriedade via user_role_for().
--   • inbox_log_outbound / inbox_log_inbound / inbox_apply_status /
--     inbox_whatsapp_property só para service_role (rotas de API, webhook, cron).

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Tabelas
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS inbox_conversations (
  id                   text PRIMARY KEY DEFAULT 'ibx_' || replace(gen_random_uuid()::text, '-', ''),
  property_id          text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  channel              text NOT NULL CHECK (channel IN ('whatsapp', 'email', 'sms')),
  -- Telefone só dígitos com DDI (whatsapp/sms) ou e-mail minúsculo.
  contact_key          text NOT NULL,
  contact_name         text,
  contact_phone        text,
  contact_email        text,
  guest_id             text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  reservation_id       text REFERENCES reservations(id) ON DELETE SET NULL,
  subject              text,
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  assigned_to          text REFERENCES profiles(id) ON DELETE SET NULL,
  unread_count         integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_message_at      timestamptz,
  last_message_preview text,
  last_direction       text CHECK (last_direction IN ('inbound', 'outbound')),
  -- Última mensagem do hóspede: abre a janela de 24h do WhatsApp.
  last_inbound_at      timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, channel, contact_key)
);

CREATE INDEX IF NOT EXISTS idx_inbox_conv_property_recent
  ON inbox_conversations (property_id, status, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_conv_reservation
  ON inbox_conversations (property_id, reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inbox_conv_guest
  ON inbox_conversations (guest_id) WHERE guest_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inbox_conv_unread
  ON inbox_conversations (property_id) WHERE unread_count > 0;

CREATE TABLE IF NOT EXISTS inbox_messages (
  id                  text PRIMARY KEY DEFAULT 'ibm_' || replace(gen_random_uuid()::text, '-', ''),
  conversation_id     text NOT NULL REFERENCES inbox_conversations(id) ON DELETE CASCADE,
  property_id         text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  direction           text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  channel             text NOT NULL CHECK (channel IN ('whatsapp', 'email', 'sms')),
  subject             text,
  body                text NOT NULL,
  template_name       text,
  -- queued → sent → delivered → read · failed · received (entrada)
  status              text NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed', 'received')),
  simulated           boolean NOT NULL DEFAULT false,
  provider            text,
  provider_message_id text,
  error_message       text,
  sent_by             text REFERENCES profiles(id) ON DELETE SET NULL,
  communication_id    text REFERENCES reservation_communications(id) ON DELETE SET NULL,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  sent_at             timestamptz,
  delivered_at        timestamptz,
  -- saída: lida pelo hóspede · entrada: lida pela equipe
  read_at             timestamptz,
  failed_at           timestamptz
);

CREATE INDEX IF NOT EXISTS idx_inbox_msg_conversation
  ON inbox_messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_inbox_msg_property
  ON inbox_messages (property_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbox_msg_provider_id
  ON inbox_messages (provider, provider_message_id) WHERE provider_message_id IS NOT NULL;

-- Template aprovado na Meta associado a um modelo local (fora da janela de 24h).
ALTER TABLE communication_templates
  ADD COLUMN IF NOT EXISTS provider_template_name text,
  ADD COLUMN IF NOT EXISTS provider_template_language text;

-- ─── RLS: leitura por propriedade, escrita só via RPC ─────────────────

ALTER TABLE inbox_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON inbox_conversations FROM anon, authenticated;
REVOKE ALL ON inbox_messages FROM anon, authenticated;
GRANT SELECT ON inbox_conversations TO authenticated;
GRANT SELECT ON inbox_messages TO authenticated;
GRANT ALL ON inbox_conversations TO service_role;
GRANT ALL ON inbox_messages TO service_role;

DROP POLICY IF EXISTS inbox_conversations_select ON inbox_conversations;
CREATE POLICY inbox_conversations_select ON inbox_conversations
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS inbox_messages_select ON inbox_messages;
CREATE POLICY inbox_messages_select ON inbox_messages
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE inbox_conversations IS
  '{"domain":"guest","label":"Conversas da inbox","icon":"Inbox","description":"Uma conversa por contato e canal (WhatsApp, e-mail, SMS), ligada a hóspede e reserva, com não lidas e responsável."}';
COMMENT ON TABLE inbox_messages IS
  '{"domain":"guest","label":"Mensagens da inbox","icon":"MessagesSquare","description":"Mensagens de entrada e saída ao hóspede com status de entrega, IDs do provedor e marca de envio simulado."}';

-- ═══════════════════════════════════════════════════════════════════
-- 2. Helpers internos (sem EXECUTE para usuários)
-- ═══════════════════════════════════════════════════════════════════

-- Telefone → só dígitos com DDI. Com "+" (ou "00") é internacional e fica
-- como está; sem prefixo, 10/11 dígitos = Brasil doméstico (+55).
-- Espelhado em src/lib/integrations/messaging/contact.ts.
CREATE OR REPLACE FUNCTION inbox_normalize_phone(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH t AS (SELECT btrim(coalesce(p_phone, '')) AS s),
       d AS (SELECT left(s, 1) = '+' OR left(s, 2) = '00' AS intl,
                    regexp_replace(s, '\D', '', 'g') AS raw FROM t),
       z AS (SELECT intl,
                    CASE WHEN left(raw, 2) = '00' THEN substr(raw, 3)
                         WHEN left(raw, 1) = '0' THEN substr(raw, 2)
                         ELSE raw END AS digits FROM d)
  SELECT CASE
           WHEN digits = '' THEN NULL
           WHEN NOT intl AND length(digits) IN (10, 11) THEN '55' || digits
           ELSE digits
         END
    FROM z;
$$;

CREATE OR REPLACE FUNCTION inbox_contact_key(p_channel text, p_phone text, p_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
           WHEN p_channel = 'email' THEN nullif(lower(btrim(coalesce(p_email, ''))), '')
           ELSE inbox_normalize_phone(p_phone)
         END;
$$;

-- Papel do usuário na propriedade (owner/manager/staff) ou 42501.
CREATE OR REPLACE FUNCTION inbox_assert_member(p_property_id text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'staff') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END;
$$;

-- Hóspede da propriedade pelo telefone/e-mail.
CREATE OR REPLACE FUNCTION inbox_resolve_guest(p_property_id text, p_phone text, p_email text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT g.id
    FROM hotel_guests g
   WHERE g.property_id = p_property_id
     AND (
       (inbox_normalize_phone(p_phone) IS NOT NULL AND inbox_normalize_phone(g.phone) = inbox_normalize_phone(p_phone))
       OR (nullif(btrim(coalesce(p_email, '')), '') IS NOT NULL AND lower(g.email) = lower(btrim(p_email)))
     )
   ORDER BY g.updated_at DESC
   LIMIT 1;
$$;

-- Reserva mais relevante do hóspede: hospedado > próxima chegada > última saída.
CREATE OR REPLACE FUNCTION inbox_resolve_reservation(p_property_id text, p_guest_id text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id
    FROM reservations r
   WHERE r.property_id = p_property_id
     AND r.primary_guest_id = p_guest_id
     AND r.status <> 'cancelled'
   ORDER BY CASE
              WHEN r.status = 'checked_in' THEN 0
              WHEN r.status IN ('confirmed', 'tentative') AND r.check_in_date >= CURRENT_DATE - 1 THEN 1
              WHEN r.status = 'checked_out' THEN 2
              ELSE 3
            END,
            CASE WHEN r.status IN ('confirmed', 'tentative') THEN r.check_in_date END ASC NULLS LAST,
            r.check_out_date DESC
   LIMIT 1;
$$;

-- Cria ou reaproveita a conversa do contato no canal. Devolve o id.
CREATE OR REPLACE FUNCTION inbox_upsert_conversation(
  p_property_id     text,
  p_channel         text,
  p_phone           text,
  p_email           text,
  p_name            text,
  p_guest_id        text,
  p_reservation_id  text,
  p_subject         text,
  p_conversation_id text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id    text;
  v_key   text;
  v_guest text;
  v_res   text;
BEGIN
  IF p_conversation_id IS NOT NULL THEN
    SELECT id INTO v_id FROM inbox_conversations
     WHERE id = p_conversation_id AND property_id = p_property_id AND channel = p_channel;
    IF v_id IS NOT NULL THEN
      UPDATE inbox_conversations
         SET guest_id       = coalesce(guest_id, p_guest_id),
             reservation_id = coalesce(p_reservation_id, reservation_id),
             contact_name   = coalesce(contact_name, nullif(btrim(p_name), '')),
             updated_at     = now()
       WHERE id = v_id;
      RETURN v_id;
    END IF;
  END IF;

  IF p_channel NOT IN ('whatsapp', 'email', 'sms') THEN
    RAISE EXCEPTION 'invalid_channel' USING ERRCODE = '22023';
  END IF;
  v_key := inbox_contact_key(p_channel, p_phone, p_email);
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'invalid_contact' USING ERRCODE = '22023';
  END IF;

  v_guest := coalesce(p_guest_id, inbox_resolve_guest(p_property_id, p_phone, p_email));
  v_res := coalesce(p_reservation_id,
                    CASE WHEN v_guest IS NOT NULL THEN inbox_resolve_reservation(p_property_id, v_guest) END);

  INSERT INTO inbox_conversations AS c (
    property_id, channel, contact_key, contact_name, contact_phone, contact_email,
    guest_id, reservation_id, subject
  ) VALUES (
    p_property_id, p_channel, v_key, nullif(btrim(p_name), ''),
    CASE WHEN p_channel <> 'email' THEN nullif(btrim(p_phone), '') END,
    CASE WHEN p_channel = 'email' THEN lower(btrim(p_email)) END,
    v_guest, v_res, nullif(btrim(p_subject), '')
  )
  ON CONFLICT (property_id, channel, contact_key) DO UPDATE SET
    contact_name   = coalesce(c.contact_name, EXCLUDED.contact_name),
    guest_id       = coalesce(c.guest_id, EXCLUDED.guest_id),
    reservation_id = coalesce(p_reservation_id, c.reservation_id, EXCLUDED.reservation_id),
    subject        = coalesce(c.subject, EXCLUDED.subject),
    updated_at     = now()
  RETURNING c.id INTO v_id;

  RETURN v_id;
END;
$$;

-- JSON de uma conversa com hóspede, reserva, quarto e responsável.
CREATE OR REPLACE FUNCTION inbox_conversation_json(p_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'channel', c.channel,
    'contact_name', coalesce(c.contact_name, g.full_name),
    'contact_phone', c.contact_phone,
    'contact_email', c.contact_email,
    'guest_id', c.guest_id,
    'guest_name', g.full_name,
    'guest_phone', g.phone,
    'guest_email', g.email,
    'reservation_id', c.reservation_id,
    'reservation_code', r.confirmation_code,
    'reservation_status', r.status,
    'check_in_date', r.check_in_date,
    'check_out_date', r.check_out_date,
    'room_number', (
      SELECT rm.number FROM reservation_items ri
        JOIN rooms rm ON rm.id = ri.room_id
       WHERE ri.reservation_id = c.reservation_id
       ORDER BY ri.check_in_date LIMIT 1
    ),
    'subject', c.subject,
    'status', c.status,
    'assigned_to', c.assigned_to,
    'assigned_name', p.name,
    'unread_count', c.unread_count,
    'last_message_at', c.last_message_at,
    'last_message_preview', c.last_message_preview,
    'last_direction', c.last_direction,
    'last_inbound_at', c.last_inbound_at,
    'last_status', (
      SELECT m.status FROM inbox_messages m
       WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1
    ),
    'window_open', c.channel = 'whatsapp' AND c.last_inbound_at > now() - interval '24 hours',
    'window_expires_at', CASE WHEN c.channel = 'whatsapp' THEN c.last_inbound_at + interval '24 hours' END,
    'created_at', c.created_at
  )
  FROM inbox_conversations c
  LEFT JOIN hotel_guests g ON g.id = c.guest_id
  LEFT JOIN reservations r ON r.id = c.reservation_id
  LEFT JOIN profiles p ON p.id = c.assigned_to
  WHERE c.id = p_id;
$$;

REVOKE ALL ON FUNCTION inbox_normalize_phone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION inbox_normalize_phone(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_contact_key(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION inbox_contact_key(text, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_assert_member(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_resolve_guest(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_resolve_reservation(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_upsert_conversation(text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_conversation_json(text) FROM PUBLIC, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 3. RPCs de usuário (equipe do hotel)
-- ═══════════════════════════════════════════════════════════════════

-- Lista de conversas + contadores da propriedade.
--   p_status   'open' | 'closed' | 'all'
--   p_assigned 'me' | 'unassigned' | NULL
CREATE OR REPLACE FUNCTION inbox_list(
  p_property_id    text,
  p_channel        text    DEFAULT NULL,
  p_unread_only    boolean DEFAULT false,
  p_reservation_id text    DEFAULT NULL,
  p_status         text    DEFAULT 'open',
  p_search         text    DEFAULT NULL,
  p_assigned       text    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor  text;
  v_q      text := nullif(btrim(coalesce(p_search, '')), '');
  v_items  jsonb;
  v_counts jsonb;
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  SELECT coalesce(jsonb_agg(inbox_conversation_json(x.id) ORDER BY x.sort_at DESC), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT c.id, coalesce(c.last_message_at, c.created_at) AS sort_at
        FROM inbox_conversations c
        LEFT JOIN hotel_guests g ON g.id = c.guest_id
        LEFT JOIN reservations r ON r.id = c.reservation_id
       WHERE c.property_id = p_property_id
         AND (p_channel IS NULL OR c.channel = p_channel)
         AND (NOT coalesce(p_unread_only, false) OR c.unread_count > 0)
         AND (p_reservation_id IS NULL OR c.reservation_id = p_reservation_id)
         AND (coalesce(p_status, 'all') = 'all' OR c.status = p_status)
         AND (p_assigned IS NULL
              OR (p_assigned = 'me' AND c.assigned_to = v_actor)
              OR (p_assigned = 'unassigned' AND c.assigned_to IS NULL))
         AND (v_q IS NULL
              OR c.contact_name ILIKE '%' || v_q || '%'
              OR c.contact_phone ILIKE '%' || v_q || '%'
              OR c.contact_email ILIKE '%' || v_q || '%'
              OR g.full_name ILIKE '%' || v_q || '%'
              OR r.confirmation_code ILIKE '%' || v_q || '%'
              OR c.last_message_preview ILIKE '%' || v_q || '%')
       ORDER BY sort_at DESC
       LIMIT 200
    ) x;

  SELECT jsonb_build_object(
    'open',                 count(*) FILTER (WHERE status = 'open'),
    'closed',               count(*) FILTER (WHERE status = 'closed'),
    'unread_conversations', count(*) FILTER (WHERE unread_count > 0),
    'unread_messages',      coalesce(sum(unread_count), 0),
    'awaiting_reply',       count(*) FILTER (WHERE status = 'open' AND last_direction = 'inbound'),
    'whatsapp',             count(*) FILTER (WHERE status = 'open' AND channel = 'whatsapp'),
    'email',                count(*) FILTER (WHERE status = 'open' AND channel = 'email'),
    'sms',                  count(*) FILTER (WHERE status = 'open' AND channel = 'sms'),
    'mine',                 count(*) FILTER (WHERE status = 'open' AND assigned_to = v_actor),
    'unassigned',           count(*) FILTER (WHERE status = 'open' AND assigned_to IS NULL)
  )
    INTO v_counts
    FROM inbox_conversations
   WHERE property_id = p_property_id;

  RETURN jsonb_build_object('items', v_items, 'counts', v_counts, 'me', v_actor);
END;
$$;

-- Conversa completa (mensagens em ordem cronológica).
CREATE OR REPLACE FUNCTION inbox_thread(p_property_id text, p_conversation_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exists boolean;
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  SELECT EXISTS (SELECT 1 FROM inbox_conversations WHERE id = p_conversation_id AND property_id = p_property_id)
    INTO v_exists;
  IF NOT v_exists THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'conversation', inbox_conversation_json(p_conversation_id),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id,
        'direction', m.direction,
        'channel', m.channel,
        'subject', m.subject,
        'body', m.body,
        'template_name', m.template_name,
        'status', m.status,
        'simulated', m.simulated,
        'provider', m.provider,
        'provider_message_id', m.provider_message_id,
        'error_message', m.error_message,
        'sent_by', m.sent_by,
        'sent_by_name', p.name,
        'created_at', m.created_at,
        'sent_at', m.sent_at,
        'delivered_at', m.delivered_at,
        'read_at', m.read_at,
        'failed_at', m.failed_at
      ) ORDER BY m.created_at)
        FROM (
          SELECT * FROM inbox_messages
           WHERE conversation_id = p_conversation_id
           ORDER BY created_at DESC
           LIMIT 500
        ) m
        LEFT JOIN profiles p ON p.id = m.sent_by
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION inbox_mark_read(p_property_id text, p_conversation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_marked integer;
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  IF NOT EXISTS (SELECT 1 FROM inbox_conversations WHERE id = p_conversation_id AND property_id = p_property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  UPDATE inbox_messages
     SET read_at = now()
   WHERE conversation_id = p_conversation_id
     AND direction = 'inbound'
     AND read_at IS NULL;
  GET DIAGNOSTICS v_marked = ROW_COUNT;

  UPDATE inbox_conversations
     SET unread_count = 0, updated_at = now()
   WHERE id = p_conversation_id AND unread_count <> 0;

  RETURN jsonb_build_object('ok', true, 'marked', v_marked);
END;
$$;

CREATE OR REPLACE FUNCTION inbox_mark_unread(p_property_id text, p_conversation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  UPDATE inbox_conversations
     SET unread_count = greatest(unread_count, 1), updated_at = now()
   WHERE id = p_conversation_id AND property_id = p_property_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Atribui responsável (NULL = remove). Responsável precisa ser da propriedade.
CREATE OR REPLACE FUNCTION inbox_assign(p_property_id text, p_conversation_id text, p_profile_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role  text;
  v_actor text;
  v_name  text;
  v_res   text;
BEGIN
  v_role := inbox_assert_member(p_property_id);
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  IF p_profile_id IS NOT NULL THEN
    SELECT p.name INTO v_name
      FROM profiles p
     WHERE p.id = p_profile_id
       AND coalesce(p.active, true)
       AND (p.property_id = p_property_id
            OR p.auth_user_id IN (SELECT pm.auth_user_id FROM property_memberships pm WHERE pm.property_id = p_property_id));
    IF v_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_assignee');
    END IF;
  END IF;

  UPDATE inbox_conversations
     SET assigned_to = p_profile_id, updated_at = now()
   WHERE id = p_conversation_id AND property_id = p_property_id
  RETURNING reservation_id INTO v_res;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('inbox.assigned', 'operations', p_property_id, v_actor, v_role, 'inbox_conversation', p_conversation_id,
          jsonb_build_object('conversationId', p_conversation_id, 'assignedTo', p_profile_id, 'reservationId', v_res));

  RETURN jsonb_build_object('ok', true, 'assigned_to', p_profile_id, 'assigned_name', v_name);
END;
$$;

-- Abre/encerra a conversa (encerrada volta a abrir quando chega mensagem).
CREATE OR REPLACE FUNCTION inbox_set_status(p_property_id text, p_conversation_id text, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role  text;
  v_actor text;
  v_res   text;
BEGIN
  v_role := inbox_assert_member(p_property_id);
  IF p_status NOT IN ('open', 'closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  UPDATE inbox_conversations
     SET status = p_status,
         unread_count = CASE WHEN p_status = 'closed' THEN 0 ELSE unread_count END,
         updated_at = now()
   WHERE id = p_conversation_id AND property_id = p_property_id
  RETURNING reservation_id INTO v_res;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES (CASE WHEN p_status = 'closed' THEN 'inbox.closed' ELSE 'inbox.reopened' END, 'operations',
          p_property_id, v_actor, v_role, 'inbox_conversation', p_conversation_id,
          jsonb_build_object('conversationId', p_conversation_id, 'reservationId', v_res));

  RETURN jsonb_build_object('ok', true, 'status', p_status);
END;
$$;

-- Equipe que pode ser responsável por conversas.
CREATE OR REPLACE FUNCTION inbox_assignees(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'role', p.role, 'staff_role', p.staff_role)
                     ORDER BY CASE p.role WHEN 'manager' THEN 0 WHEN 'owner' THEN 1 ELSE 2 END, p.name)
      FROM profiles p
     WHERE coalesce(p.active, true)
       AND (p.property_id = p_property_id
            OR p.auth_user_id IN (SELECT pm.auth_user_id FROM property_memberships pm WHERE pm.property_id = p_property_id))
  ), '[]'::jsonb);
END;
$$;

-- Resumo para o painel do gerente.
CREATE OR REPLACE FUNCTION inbox_summary(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text;
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  RETURN (
    SELECT jsonb_build_object(
      'open',                 count(*) FILTER (WHERE c.status = 'open'),
      'unread_conversations', count(*) FILTER (WHERE c.unread_count > 0),
      'unread_messages',      coalesce(sum(c.unread_count), 0),
      'awaiting_reply',       count(*) FILTER (WHERE c.status = 'open' AND c.last_direction = 'inbound'),
      'mine',                 count(*) FILTER (WHERE c.status = 'open' AND c.assigned_to = v_actor),
      'oldest_waiting_at',    min(c.last_message_at) FILTER (WHERE c.status = 'open' AND c.last_direction = 'inbound'),
      'latest', coalesce((
        SELECT jsonb_agg(inbox_conversation_json(l.id) ORDER BY l.last_message_at DESC)
          FROM (
            SELECT id, last_message_at FROM inbox_conversations
             WHERE property_id = p_property_id AND status = 'open'
             ORDER BY (unread_count > 0) DESC, last_message_at DESC NULLS LAST
             LIMIT 3
          ) l
      ), '[]'::jsonb)
    )
    FROM inbox_conversations c
    WHERE c.property_id = p_property_id
  );
END;
$$;

-- Modelos de resposta ativos (composer).
CREATE OR REPLACE FUNCTION inbox_templates(p_property_id text, p_channel text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'channel', t.channel, 'language', t.language,
      'subject', t.subject, 'body', t.body,
      'provider_template_name', t.provider_template_name,
      'provider_template_language', t.provider_template_language
    ) ORDER BY t.channel, t.kind)
      FROM communication_templates t
     WHERE t.property_id = p_property_id
       AND t.active
       AND (p_channel IS NULL OR t.channel = p_channel)
  ), '[]'::jsonb);
END;
$$;

-- Contexto de envio: autoriza o usuário e resolve destinatário no servidor.
-- Usado pela rota /api/inbox/send com a sessão do usuário.
CREATE OR REPLACE FUNCTION inbox_send_context(
  p_property_id     text,
  p_conversation_id text DEFAULT NULL,
  p_reservation_id  text DEFAULT NULL,
  p_guest_id        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role  text;
  v_actor text;
  v_conv  inbox_conversations%ROWTYPE;
  v_guest hotel_guests%ROWTYPE;
  v_res   reservations%ROWTYPE;
  v_phone text;
  v_email text;
  v_wa_at timestamptz;
BEGIN
  v_role := inbox_assert_member(p_property_id);
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  IF p_conversation_id IS NOT NULL THEN
    SELECT * INTO v_conv FROM inbox_conversations
     WHERE id = p_conversation_id AND property_id = p_property_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;
  END IF;

  IF coalesce(p_reservation_id, v_conv.reservation_id) IS NOT NULL THEN
    SELECT * INTO v_res FROM reservations
     WHERE id = coalesce(p_reservation_id, v_conv.reservation_id) AND property_id = p_property_id;
    IF p_reservation_id IS NOT NULL AND NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
    END IF;
  END IF;

  IF coalesce(p_guest_id, v_conv.guest_id, v_res.primary_guest_id) IS NOT NULL THEN
    SELECT * INTO v_guest FROM hotel_guests
     WHERE id = coalesce(p_guest_id, v_conv.guest_id, v_res.primary_guest_id) AND property_id = p_property_id;
  END IF;

  v_phone := coalesce(v_conv.contact_phone, v_guest.phone);
  v_email := coalesce(v_conv.contact_email, v_guest.email);

  IF v_phone IS NOT NULL THEN
    SELECT last_inbound_at INTO v_wa_at FROM inbox_conversations
     WHERE property_id = p_property_id AND channel = 'whatsapp'
       AND contact_key = inbox_normalize_phone(v_phone);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'role', v_role,
    'actor_profile_id', v_actor,
    'conversation_id', v_conv.id,
    'conversation_channel', v_conv.channel,
    'guest_id', v_guest.id,
    'name', coalesce(v_conv.contact_name, v_guest.full_name),
    'phone', v_phone,
    'email', v_email,
    'reservation_id', v_res.id,
    'reservation_code', v_res.confirmation_code,
    'check_in_date', v_res.check_in_date,
    'check_out_date', v_res.check_out_date,
    'hotel_name', (SELECT name FROM properties WHERE id = p_property_id),
    'whatsapp_last_inbound_at', v_wa_at,
    'whatsapp_window_open', coalesce(v_wa_at > now() - interval '24 hours', false)
  );
END;
$$;

-- Reservas para iniciar conversa (hospedados, chegadas próximas, saídas recentes).
CREATE OR REPLACE FUNCTION inbox_search_reservations(p_property_id text, p_query text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
BEGIN
  PERFORM inbox_assert_member(p_property_id);
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.rank, x.check_in_date)
      FROM (
        SELECT r.id AS reservation_id, r.confirmation_code AS reservation_code, r.status,
               r.check_in_date, r.check_out_date, g.id AS guest_id, g.full_name AS guest_name,
               g.phone, g.email,
               CASE WHEN r.status = 'checked_in' THEN 0
                    WHEN r.status IN ('confirmed', 'tentative') THEN 1 ELSE 2 END AS rank
          FROM reservations r
          JOIN hotel_guests g ON g.id = r.primary_guest_id
         WHERE r.property_id = p_property_id
           AND r.status <> 'cancelled'
           AND (g.phone IS NOT NULL OR g.email IS NOT NULL)
           AND (
             (v_q IS NULL AND (r.status = 'checked_in'
                               OR (r.status IN ('confirmed', 'tentative') AND r.check_in_date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 30)
                               OR (r.status = 'checked_out' AND r.check_out_date >= CURRENT_DATE - 7)))
             OR (v_q IS NOT NULL AND (g.full_name ILIKE '%' || v_q || '%'
                                      OR r.confirmation_code ILIKE '%' || v_q || '%'
                                      OR g.email ILIKE '%' || v_q || '%'
                                      OR g.phone ILIKE '%' || v_q || '%'))
           )
         ORDER BY rank, r.check_in_date
         LIMIT 20
      ) x
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION inbox_list(text, text, boolean, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_thread(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_mark_read(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_mark_unread(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_assign(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_set_status(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_assignees(text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_summary(text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_templates(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_send_context(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION inbox_search_reservations(text, text) TO authenticated;
REVOKE ALL ON FUNCTION inbox_list(text, text, boolean, text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_thread(text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_mark_read(text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_mark_unread(text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_assign(text, text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_set_status(text, text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_assignees(text) FROM anon;
REVOKE ALL ON FUNCTION inbox_summary(text) FROM anon;
REVOKE ALL ON FUNCTION inbox_templates(text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_send_context(text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION inbox_search_reservations(text, text) FROM anon;

-- ═══════════════════════════════════════════════════════════════════
-- 4. RPCs de servidor (service_role: sendGuestMessage, webhooks, cron)
-- ═══════════════════════════════════════════════════════════════════

-- Registra uma mensagem de saída (real ou simulada) na inbox e no log da reserva.
CREATE OR REPLACE FUNCTION inbox_log_outbound(
  p_property_id         text,
  p_channel             text,
  p_phone               text,
  p_email               text,
  p_name                text,
  p_subject             text,
  p_body                text,
  p_template_name       text,
  p_reservation_id      text,
  p_guest_id            text,
  p_status              text,
  p_provider            text,
  p_provider_message_id text,
  p_simulated           boolean,
  p_error               text,
  p_actor               text,
  p_kind                text DEFAULT 'manual',
  p_communication_id    text DEFAULT NULL,
  p_conversation_id     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv   text;
  v_msg    text;
  v_comm   text := p_communication_id;
  v_res    text;
  v_guest  text;
  v_status text := CASE WHEN p_status IN ('queued', 'sent', 'delivered', 'read', 'failed') THEN p_status ELSE 'sent' END;
  v_actor  text;
  v_kind   text := CASE WHEN p_kind IN ('pre_arrival_d3', 'pre_arrival_d1', 'pre_checkin_link', 'in_house_welcome',
                                        'in_house_request', 'post_stay_survey', 'post_stay_thanks', 'manual')
                        THEN p_kind ELSE 'manual' END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = p_property_id) THEN
    RAISE EXCEPTION 'property_not_found' USING ERRCODE = '22023';
  END IF;
  IF coalesce(btrim(p_body), '') = '' THEN
    RAISE EXCEPTION 'empty_body' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_actor FROM profiles WHERE id = p_actor;

  v_conv := inbox_upsert_conversation(p_property_id, p_channel, p_phone, p_email, p_name,
                                      p_guest_id, p_reservation_id, p_subject, p_conversation_id);
  SELECT reservation_id, guest_id INTO v_res, v_guest FROM inbox_conversations WHERE id = v_conv;
  v_res := coalesce(p_reservation_id, v_res);
  IF v_res IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reservations WHERE id = v_res AND property_id = p_property_id) THEN
    v_res := NULL;
  END IF;

  -- Log da reserva: atualiza a linha da fila ou cria uma nova.
  IF v_comm IS NOT NULL THEN
    UPDATE reservation_communications
       SET status        = CASE WHEN v_status = 'failed' THEN 'failed' WHEN v_status = 'queued' THEN 'queued' ELSE 'sent' END,
           -- a fila pode cair para outro canal (ex.: WhatsApp sem template → e-mail)
           channel       = p_channel,
           recipient     = coalesce(CASE WHEN p_channel = 'email' THEN p_email ELSE p_phone END, recipient),
           provider      = coalesce(p_provider, provider),
           provider_id   = coalesce(p_provider_message_id, provider_id),
           sent_at       = CASE WHEN v_status IN ('sent', 'delivered', 'read') THEN coalesce(sent_at, now()) ELSE sent_at END,
           failed_at     = CASE WHEN v_status = 'failed' THEN now() ELSE failed_at END,
           error_message = CASE WHEN v_status = 'failed' THEN p_error ELSE NULL END,
           metadata      = metadata || jsonb_build_object('simulated', coalesce(p_simulated, false))
     WHERE id = v_comm AND property_id = p_property_id;
    IF NOT FOUND THEN v_comm := NULL; END IF;
  ELSIF v_res IS NOT NULL THEN
    v_comm := 'comm-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO reservation_communications (
      id, property_id, reservation_id, guest_id, kind, channel, recipient, subject, content,
      status, sent_at, failed_at, error_message, provider, provider_id, metadata, created_by
    ) VALUES (
      v_comm, p_property_id, v_res, coalesce(p_guest_id, v_guest), v_kind, p_channel,
      coalesce(CASE WHEN p_channel = 'email' THEN p_email ELSE p_phone END, '—'),
      p_subject, p_body,
      CASE WHEN v_status = 'failed' THEN 'failed' WHEN v_status = 'queued' THEN 'queued' ELSE 'sent' END,
      CASE WHEN v_status IN ('sent', 'delivered', 'read') THEN now() END,
      CASE WHEN v_status = 'failed' THEN now() END,
      CASE WHEN v_status = 'failed' THEN p_error END,
      p_provider, p_provider_message_id,
      jsonb_build_object('simulated', coalesce(p_simulated, false), 'source', 'inbox'),
      v_actor
    );
  END IF;

  INSERT INTO inbox_messages (
    conversation_id, property_id, direction, channel, subject, body, template_name, status,
    simulated, provider, provider_message_id, error_message, sent_by, communication_id,
    sent_at, failed_at
  ) VALUES (
    v_conv, p_property_id, 'outbound', p_channel, nullif(btrim(p_subject), ''), p_body, p_template_name, v_status,
    coalesce(p_simulated, false), p_provider, p_provider_message_id,
    CASE WHEN v_status = 'failed' THEN p_error END, v_actor, v_comm,
    CASE WHEN v_status IN ('sent', 'delivered', 'read') THEN now() END,
    CASE WHEN v_status = 'failed' THEN now() END
  ) RETURNING id INTO v_msg;

  -- Resposta de alguém da equipe = conversa lida.
  IF v_actor IS NOT NULL THEN
    UPDATE inbox_messages SET read_at = now()
     WHERE conversation_id = v_conv AND direction = 'inbound' AND read_at IS NULL;
  END IF;

  UPDATE inbox_conversations
     SET last_message_at      = now(),
         last_message_preview = left(regexp_replace(p_body, '\s+', ' ', 'g'), 160),
         last_direction       = 'outbound',
         status               = 'open',
         unread_count         = CASE WHEN v_actor IS NOT NULL THEN 0 ELSE unread_count END,
         reservation_id       = coalesce(v_res, reservation_id),
         updated_at           = now()
   WHERE id = v_conv;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('guest_message.sent', 'operations', p_property_id, v_actor, 'inbox_message', v_msg,
          jsonb_build_object('conversationId', v_conv, 'reservationId', v_res, 'channel', p_channel,
                             'status', v_status, 'simulated', coalesce(p_simulated, false),
                             'template', p_template_name, 'kind', v_kind));

  RETURN jsonb_build_object('message_id', v_msg, 'conversation_id', v_conv, 'communication_id', v_comm);
END;
$$;

-- Registra uma mensagem recebida (webhook). Idempotente pelo ID do provedor.
CREATE OR REPLACE FUNCTION inbox_log_inbound(
  p_property_id         text,
  p_channel             text,
  p_phone               text,
  p_email               text,
  p_name                text,
  p_body                text,
  p_subject             text,
  p_provider            text,
  p_provider_message_id text,
  p_received_at         timestamptz DEFAULT now(),
  p_metadata            jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv     text;
  v_msg      text;
  v_prev     integer;
  v_res      text;
  v_name     text;
  v_at       timestamptz := coalesce(p_received_at, now());
BEGIN
  IF p_provider_message_id IS NOT NULL THEN
    SELECT id, conversation_id INTO v_msg, v_conv FROM inbox_messages
     WHERE provider = p_provider AND provider_message_id = p_provider_message_id;
    IF v_msg IS NOT NULL THEN
      RETURN jsonb_build_object('message_id', v_msg, 'conversation_id', v_conv, 'duplicate', true);
    END IF;
  END IF;

  v_conv := inbox_upsert_conversation(p_property_id, p_channel, p_phone, p_email, p_name, NULL, NULL, p_subject, NULL);

  INSERT INTO inbox_messages (
    conversation_id, property_id, direction, channel, subject, body, status, simulated,
    provider, provider_message_id, metadata, created_at
  ) VALUES (
    v_conv, p_property_id, 'inbound', p_channel, nullif(btrim(p_subject), ''),
    coalesce(nullif(p_body, ''), '[mensagem sem texto]'), 'received',
    coalesce((p_metadata ->> 'simulated')::boolean, false),
    p_provider, p_provider_message_id, coalesce(p_metadata, '{}'::jsonb), v_at
  ) RETURNING id INTO v_msg;

  SELECT unread_count INTO v_prev FROM inbox_conversations WHERE id = v_conv;

  UPDATE inbox_conversations
     SET unread_count         = unread_count + 1,
         last_message_at      = greatest(coalesce(last_message_at, v_at), v_at),
         last_message_preview = left(regexp_replace(coalesce(nullif(p_body, ''), '[mensagem sem texto]'), '\s+', ' ', 'g'), 160),
         last_direction       = 'inbound',
         last_inbound_at      = greatest(coalesce(last_inbound_at, v_at), v_at),
         status               = 'open',
         updated_at           = now()
   WHERE id = v_conv
  RETURNING reservation_id, coalesce(contact_name, contact_phone, contact_email) INTO v_res, v_name;

  -- Aviso no sino só quando a conversa passa a ter não lidas.
  IF coalesce(v_prev, 0) = 0 THEN
    INSERT INTO notifications (id, property_id, type, title, message, recipient_role, action_url, priority, icon)
    VALUES ('ntf-ibx-' || replace(gen_random_uuid()::text, '-', ''), p_property_id, 'guest_message',
            'Mensagem de ' || split_part(coalesce(v_name, 'hóspede'), ' ', 1),
            left(coalesce(nullif(p_body, ''), '[mensagem sem texto]'), 140),
            ARRAY['owner', 'manager', 'staff'], '/manager/inbox?c=' || v_conv, 'normal', 'MessageCircle');
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, entity_type, entity_id, payload)
  VALUES ('guest_message.received', 'operations', p_property_id, 'inbox_message', v_msg,
          jsonb_build_object('conversationId', v_conv, 'reservationId', v_res, 'channel', p_channel));

  RETURN jsonb_build_object('message_id', v_msg, 'conversation_id', v_conv, 'duplicate', false);
END;
$$;

-- Atualiza status de entrega a partir do webhook. Nunca regride
-- (sent < delivered < read); failed só sobrepõe o que ainda não foi lido.
CREATE OR REPLACE FUNCTION inbox_apply_status(
  p_provider            text,
  p_provider_message_id text,
  p_status              text,
  p_error               text DEFAULT NULL,
  p_at                  timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_msg  inbox_messages%ROWTYPE;
  v_rank_old integer;
  v_rank_new integer;
  v_at   timestamptz := coalesce(p_at, now());
BEGIN
  IF p_status NOT IN ('sent', 'delivered', 'read', 'failed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;

  SELECT * INTO v_msg FROM inbox_messages
   WHERE provider = p_provider AND provider_message_id = p_provider_message_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_rank_old := CASE v_msg.status WHEN 'queued' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 1 ELSE 0 END;
  v_rank_new := CASE p_status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END;

  IF p_status = 'failed' THEN
    IF v_msg.status = 'read' THEN
      RETURN jsonb_build_object('ok', true, 'message_id', v_msg.id, 'ignored', true);
    END IF;
    UPDATE inbox_messages
       SET status = 'failed', failed_at = v_at, error_message = coalesce(p_error, error_message)
     WHERE id = v_msg.id;
  ELSIF v_rank_new > v_rank_old OR v_msg.status = 'failed' THEN
    UPDATE inbox_messages
       SET status       = p_status,
           sent_at      = coalesce(sent_at, v_at),
           delivered_at = CASE WHEN p_status IN ('delivered', 'read') THEN coalesce(delivered_at, v_at) ELSE delivered_at END,
           read_at      = CASE WHEN p_status = 'read' THEN coalesce(read_at, v_at) ELSE read_at END,
           failed_at    = NULL,
           error_message = NULL
     WHERE id = v_msg.id;
  ELSE
    RETURN jsonb_build_object('ok', true, 'message_id', v_msg.id, 'ignored', true);
  END IF;

  IF v_msg.communication_id IS NOT NULL THEN
    UPDATE reservation_communications
       SET status        = p_status,
           delivered_at  = CASE WHEN p_status IN ('delivered', 'read') THEN coalesce(delivered_at, v_at) ELSE delivered_at END,
           read_at       = CASE WHEN p_status = 'read' THEN coalesce(read_at, v_at) ELSE read_at END,
           failed_at     = CASE WHEN p_status = 'failed' THEN v_at ELSE failed_at END,
           error_message = CASE WHEN p_status = 'failed' THEN coalesce(p_error, error_message) ELSE error_message END
     WHERE id = v_msg.communication_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'message_id', v_msg.id, 'status', p_status);
END;
$$;

-- Propriedade dona de um phone_number_id do WhatsApp (webhook).
CREATE OR REPLACE FUNCTION inbox_whatsapp_property(p_phone_number_id text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT property_id FROM property_integrations
   WHERE kind = 'messaging_whatsapp'
     AND provider = 'meta_cloud'
     AND config ->> 'phone_number_id' = p_phone_number_id
   ORDER BY (status = 'connected') DESC, updated_at DESC
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION inbox_log_outbound(text, text, text, text, text, text, text, text, text, text, text, text, text, boolean, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_log_inbound(text, text, text, text, text, text, text, text, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_apply_status(text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_whatsapp_property(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inbox_log_outbound(text, text, text, text, text, text, text, text, text, text, text, text, text, boolean, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_log_inbound(text, text, text, text, text, text, text, text, text, timestamptz, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_apply_status(text, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_whatsapp_property(text) TO service_role;

-- ─── Realtime ─────────────────────────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE inbox_conversations; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE inbox_messages; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 5. SEED — hc-demo-01 (8 conversas, WhatsApp e e-mail, datas relativas)
-- ═══════════════════════════════════════════════════════════════════

-- Respostas rápidas do composer (+1 modelo mapeado a template aprovado na Meta).
INSERT INTO communication_templates (id, property_id, kind, channel, language, subject, body, active,
                                     provider_template_name, provider_template_language)
VALUES
  ('ct-ibx-late-checkout', 'hc-demo-01', 'quick_late_checkout', 'whatsapp', 'pt-BR', NULL,
   'Olá {{guest_first_name}}, conseguimos estender seu check-out até as 16h, sem custo adicional. Bom restante de estadia.',
   true, NULL, NULL),
  ('ct-ibx-wifi', 'hc-demo-01', 'quick_wifi', 'whatsapp', 'pt-BR', NULL,
   '{{guest_first_name}}, a rede é MOBIUS-HOSPEDES e a senha está no cartão sobre a escrivaninha. Qualquer coisa, estamos por aqui.',
   true, NULL, NULL),
  ('ct-ibx-reengage', 'hc-demo-01', 'reengage', 'whatsapp', 'pt-BR', NULL,
   'Olá {{guest_first_name}}, aqui é a recepção do {{hotel_name}}. Podemos continuar seu atendimento por aqui?',
   true, 'retomar_atendimento', 'pt_BR'),
  ('ct-ibx-directions', 'hc-demo-01', 'quick_directions', 'email', 'pt-BR', 'Como chegar · {{hotel_name}}',
   'Olá {{guest_first_name}},

O {{hotel_name}} fica a 35 minutos de Congonhas e 50 minutos de Guarulhos. Temos estacionamento coberto com manobrista (R$ 45 por diária).

Check-in a partir das 14h. Se chegar antes, guardamos sua bagagem.

Até breve,
Recepção {{hotel_name}}',
   true, NULL, NULL),
  ('ct-ibx-transfer', 'hc-demo-01', 'quick_transfer', 'email', 'pt-BR', 'Transfer confirmado · reserva {{reservation_code}}',
   'Olá {{guest_first_name}},

Seu transfer está confirmado. O motorista estará na recepção 15 minutos antes do horário combinado, com placa no seu nome.

Valor: R$ 280 até Guarulhos, lançado no folio da reserva {{reservation_code}}.

Recepção {{hotel_name}}',
   true, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO inbox_conversations (
  id, property_id, channel, contact_key, contact_name, contact_phone, contact_email,
  guest_id, reservation_id, subject, status, assigned_to, unread_count,
  last_message_at, last_message_preview, last_direction, last_inbound_at, created_at, updated_at
) VALUES
  -- 1. VIP saindo hoje pede late check-out (não lida, responsável Lucas)
  ('ibx-c-01', 'hc-demo-01', 'whatsapp', '5511988880001', 'Eduardo Marques Pinto', '+5511988880001', NULL,
   'hg-s95-01', 's95-r-01', NULL, 'open',
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), 2,
   now() - interval '42 minutes', 'Se tiver custo extra, sem problema.', 'inbound',
   now() - interval '42 minutes', now() - interval '4 days', now() - interval '42 minutes'),
  -- 2. Chegada hoje · aniversário de casamento (respondida)
  ('ibx-c-02', 'hc-demo-01', 'whatsapp', '5521977770002', 'Roberto Andrade', '+5521977770002', NULL,
   'hg-s95-03', 's95-r-arr-01', NULL, 'open',
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), 0,
   now() - interval '2 hours 50 minutes', 'Que data especial, Roberto. Deixaremos um espumante gelado e flores no quarto. Até mais tarde.', 'outbound',
   now() - interval '3 hours', now() - interval '1 day', now() - interval '2 hours 50 minutes'),
  -- 3. E-mail em inglês · transfer para GRU (não lida, sem responsável)
  ('ibx-c-03', 'hc-demo-01', 'email', 'jpierce@goldman.com', 'Jonathan Pierce', NULL, 'jpierce@goldman.com',
   'hg-s95-04', 's95-r-05', 'Airport transfer on departure', 'open', NULL, 1,
   now() - interval '5 hours', 'Hi, could you arrange a transfer to GRU on our departure day at 6am? Two passengers, three bags.', 'inbound',
   now() - interval '5 hours', now() - interval '5 hours', now() - interval '5 hours'),
  -- 4. Manutenção resolvida ontem (encerrada)
  ('ibx-c-04', 'hc-demo-01', 'whatsapp', '393334445566', 'Francesca Bianchi', '+393334445566', NULL,
   'hg-s95-02', 's95-r-04', NULL, 'closed',
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), 0,
   now() - interval '20 hours', 'Resolvido, grazie mille.', 'inbound',
   now() - interval '20 hours', now() - interval '21 hours', now() - interval '20 hours'),
  -- 5. E-mail pré-chegada · estacionamento (resposta simulada, sem credenciais)
  ('ibx-c-05', 'hc-demo-01', 'email', 'ana@example.com', 'Ana Paula Oliveira', NULL, 'ana@example.com',
   'hg-ana', 's95-r-fut-01', 'Estacionamento no hotel', 'open', NULL, 0,
   now() - interval '26 hours', 'Olá Ana Paula, temos estacionamento coberto com manobrista.', 'outbound',
   now() - interval '27 hours', now() - interval '27 hours', now() - interval '26 hours'),
  -- 6. Objeto esquecido no quarto (não lida)
  ('ibx-c-06', 'hc-demo-01', 'whatsapp', '5511966660004', 'Mariana Toledo', '+5511966660004', NULL,
   'hg-s95-05', 's95-r-02', NULL, 'open', NULL, 1,
   now() - interval '25 minutes', 'Oi, esqueci o carregador do notebook no quarto 201. Vocês encontraram?', 'inbound',
   now() - interval '25 minutes', now() - interval '25 minutes', now() - interval '25 minutes'),
  -- 7. Falha de entrega fora da janela de 24h, retomada por template
  ('ibx-c-07', 'hc-demo-01', 'whatsapp', '5511933330007', 'Gabriel Costa', '+5511933330007', NULL,
   'hg-s95-10', 's95-r-03', NULL, 'open', NULL, 0,
   now() - interval '1 hour 30 minutes', 'Olá Gabriel, aqui é a recepção do Hotel Boutique Demo. Podemos continuar seu atendimento por aqui?', 'outbound',
   now() - interval '3 days', now() - interval '3 days', now() - interval '1 hour 30 minutes'),
  -- 8. E-mail corporativo · nota fiscal em nome da empresa
  ('ibx-c-08', 'hc-demo-01', 'email', 'y.tanaka@samsung.com', 'Yuki Tanaka', NULL, 'y.tanaka@samsung.com',
   'hg-s95-09', 's95-r-08', 'Nota fiscal em nome da Samsung', 'open',
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), 0,
   now() - interval '22 hours', 'Yuki-san, a nota será emitida para a Samsung Eletrônica da Amazônia no check-out.', 'outbound',
   now() - interval '23 hours', now() - interval '23 hours', now() - interval '22 hours')
ON CONFLICT (id) DO NOTHING;

-- Log da reserva para as saídas reais (aba Comunicações).
INSERT INTO reservation_communications (id, property_id, reservation_id, guest_id, kind, channel, recipient,
                                        subject, content, status, sent_at, delivered_at, read_at,
                                        provider, provider_id, metadata, created_at)
VALUES
  ('comm-ibx-02a', 'hc-demo-01', 's95-r-arr-01', 'hg-s95-03', 'pre_arrival_d1', 'whatsapp', '+5521977770002', NULL,
   'Olá Roberto, te esperamos amanhã no Hotel Boutique Demo. Check-in a partir das 14h. Boa viagem.',
   'read', now() - interval '1 day', now() - interval '1 day' + interval '1 minute', now() - interval '20 hours',
   'meta_cloud', 'wamid.SEED02A', '{"source":"cron"}', now() - interval '1 day'),
  ('comm-ibx-02b', 'hc-demo-01', 's95-r-arr-01', 'hg-s95-03', 'manual', 'whatsapp', '+5521977770002', NULL,
   'Que data especial, Roberto. Deixaremos um espumante gelado e flores no quarto. Até mais tarde.',
   'read', now() - interval '2 hours 50 minutes', now() - interval '2 hours 49 minutes', now() - interval '2 hours 40 minutes',
   'meta_cloud', 'wamid.SEED02B', '{"source":"inbox"}', now() - interval '2 hours 50 minutes'),
  ('comm-ibx-08a', 'hc-demo-01', 's95-r-08', 'hg-s95-09', 'manual', 'email', 'y.tanaka@samsung.com',
   'Re: Nota fiscal em nome da Samsung',
   'Yuki-san, a nota será emitida para a Samsung Eletrônica da Amazônia no check-out.',
   'delivered', now() - interval '22 hours', now() - interval '22 hours', NULL,
   'resend', 'seed-resend-08a', '{"source":"inbox"}', now() - interval '22 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO inbox_messages (id, conversation_id, property_id, direction, channel, subject, body, template_name,
                            status, simulated, provider, provider_message_id, error_message, sent_by,
                            communication_id, created_at, sent_at, delivered_at, read_at, failed_at)
VALUES
  -- 1. Eduardo
  ('ibm-01-1', 'ibx-c-01', 'hc-demo-01', 'outbound', 'whatsapp', NULL,
   'Bem-vindo ao Hotel Boutique Demo, Eduardo. Sua suíte 301 está pronta. Qualquer pedido, é só escrever aqui.',
   NULL, 'read', false, 'meta_cloud', 'wamid.SEED01A', NULL,
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), NULL,
   now() - interval '4 days', now() - interval '4 days', now() - interval '4 days', now() - interval '4 days' + interval '6 minutes', NULL),
  ('ibm-01-2', 'ibx-c-01', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Bom dia. Conseguimos estender o check-out até as 16h? Nosso voo é só às 21h.',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED01B', NULL, NULL, NULL,
   now() - interval '50 minutes', NULL, NULL, NULL, NULL),
  ('ibm-01-3', 'ibx-c-01', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Se tiver custo extra, sem problema.',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED01C', NULL, NULL, NULL,
   now() - interval '42 minutes', NULL, NULL, NULL, NULL),
  -- 2. Roberto
  ('ibm-02-1', 'ibx-c-02', 'hc-demo-01', 'outbound', 'whatsapp', NULL,
   'Olá Roberto, te esperamos amanhã no Hotel Boutique Demo. Check-in a partir das 14h. Boa viagem.',
   NULL, 'read', false, 'meta_cloud', 'wamid.SEED02A', NULL, NULL, 'comm-ibx-02a',
   now() - interval '1 day', now() - interval '1 day', now() - interval '1 day' + interval '1 minute', now() - interval '20 hours', NULL),
  ('ibm-02-2', 'ibx-c-02', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Chegamos por volta das 15h. Vocês conseguem deixar um espumante no quarto? É nosso aniversário de 10 anos.',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED02C', NULL, NULL, NULL,
   now() - interval '3 hours', NULL, NULL, now() - interval '2 hours 55 minutes', NULL),
  ('ibm-02-3', 'ibx-c-02', 'hc-demo-01', 'outbound', 'whatsapp', NULL,
   'Que data especial, Roberto. Deixaremos um espumante gelado e flores no quarto. Até mais tarde.',
   NULL, 'read', false, 'meta_cloud', 'wamid.SEED02B', NULL,
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), 'comm-ibx-02b',
   now() - interval '2 hours 50 minutes', now() - interval '2 hours 50 minutes', now() - interval '2 hours 49 minutes', now() - interval '2 hours 40 minutes', NULL),
  -- 3. Jonathan (e-mail)
  ('ibm-03-1', 'ibx-c-03', 'hc-demo-01', 'inbound', 'email', 'Airport transfer on departure',
   'Hi, could you arrange a transfer to GRU on our departure day at 6am? Two passengers, three bags. Thanks, Jonathan',
   NULL, 'received', false, 'resend', 'seed-inbound-03', NULL, NULL, NULL,
   now() - interval '5 hours', NULL, NULL, NULL, NULL),
  -- 4. Francesca (encerrada)
  ('ibm-04-1', 'ibx-c-04', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Buonasera. O ar-condicionado do quarto 203 está fazendo um barulho alto.',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED04A', NULL, NULL, NULL,
   now() - interval '21 hours', NULL, NULL, now() - interval '21 hours', NULL),
  ('ibm-04-2', 'ibx-c-04', 'hc-demo-01', 'outbound', 'whatsapp', NULL,
   'Francesca, já acionamos a manutenção. O técnico chega ao 203 em 10 minutos.',
   NULL, 'read', false, 'meta_cloud', 'wamid.SEED04B', NULL,
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), NULL,
   now() - interval '20 hours 56 minutes', now() - interval '20 hours 56 minutes', now() - interval '20 hours 56 minutes', now() - interval '20 hours 55 minutes', NULL),
  ('ibm-04-3', 'ibx-c-04', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Resolvido, grazie mille.',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED04C', NULL, NULL, NULL,
   now() - interval '20 hours', NULL, NULL, now() - interval '19 hours', NULL),
  -- 5. Ana Paula (e-mail, resposta simulada)
  ('ibm-05-1', 'ibx-c-05', 'hc-demo-01', 'inbound', 'email', 'Estacionamento no hotel',
   'Olá, vocês têm estacionamento no hotel? Vamos de carro de Belo Horizonte e chegamos no fim da tarde.',
   NULL, 'received', false, 'resend', 'seed-inbound-05', NULL, NULL, NULL,
   now() - interval '27 hours', NULL, NULL, now() - interval '26 hours 10 minutes', NULL),
  ('ibm-05-2', 'ibx-c-05', 'hc-demo-01', 'outbound', 'email', 'Re: Estacionamento no hotel',
   'Olá Ana Paula, temos estacionamento coberto com manobrista (R$ 45 por diária). Se chegar depois das 18h, avise por aqui que deixamos a vaga reservada.

Recepção Hotel Boutique Demo',
   NULL, 'sent', true, 'demo', 'sim_seed05', NULL,
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), NULL,
   now() - interval '26 hours', now() - interval '26 hours', NULL, NULL, NULL),
  -- 6. Mariana
  ('ibm-06-1', 'ibx-c-06', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Oi, esqueci o carregador do notebook no quarto 201. Vocês encontraram?',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED06A', NULL, NULL, NULL,
   now() - interval '25 minutes', NULL, NULL, NULL, NULL),
  -- 7. Gabriel (falha fora da janela, retomada por template)
  ('ibm-07-1', 'ibx-c-07', 'hc-demo-01', 'inbound', 'whatsapp', NULL,
   'Reserva confirmada, obrigado. Chego por volta das 15h.',
   NULL, 'received', false, 'meta_cloud', 'wamid.SEED07A', NULL, NULL, NULL,
   now() - interval '3 days', NULL, NULL, now() - interval '3 days', NULL),
  ('ibm-07-2', 'ibx-c-07', 'hc-demo-01', 'outbound', 'whatsapp', NULL,
   'Gabriel, seu café da manhã de amanhã pode ser servido no quarto. Quer que a gente agende?',
   NULL, 'failed', false, 'meta_cloud', NULL,
   'Fora da janela de 24h do WhatsApp (131047). Use um template aprovado.',
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), NULL,
   now() - interval '1 hour 35 minutes', NULL, NULL, NULL, now() - interval '1 hour 35 minutes'),
  ('ibm-07-3', 'ibx-c-07', 'hc-demo-01', 'outbound', 'whatsapp', NULL,
   'Olá Gabriel, aqui é a recepção do Hotel Boutique Demo. Podemos continuar seu atendimento por aqui?',
   'retomar_atendimento', 'delivered', false, 'meta_cloud', 'wamid.SEED07C', NULL,
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), NULL,
   now() - interval '1 hour 30 minutes', now() - interval '1 hour 30 minutes', now() - interval '1 hour 29 minutes', NULL, NULL),
  -- 8. Yuki (e-mail corporativo)
  ('ibm-08-1', 'ibx-c-08', 'hc-demo-01', 'inbound', 'email', 'Nota fiscal em nome da Samsung',
   'Hello, could you issue the invoice for my stay to Samsung Eletrônica da Amazônia Ltda, CNPJ 00.280.273/0001-37? Thank you, Yuki Tanaka',
   NULL, 'received', false, 'resend', 'seed-inbound-08', NULL, NULL, NULL,
   now() - interval '23 hours', NULL, NULL, now() - interval '22 hours 10 minutes', NULL),
  ('ibm-08-2', 'ibx-c-08', 'hc-demo-01', 'outbound', 'email', 'Re: Nota fiscal em nome da Samsung',
   'Yuki-san, a nota será emitida para a Samsung Eletrônica da Amazônia no check-out. Enviaremos o PDF para este e-mail.

Recepção Hotel Boutique Demo',
   NULL, 'delivered', false, 'resend', 'seed-resend-08a', NULL,
   (SELECT id FROM profiles WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1' LIMIT 1), 'comm-ibx-08a',
   now() - interval '22 hours', now() - interval '22 hours', now() - interval '22 hours', NULL, NULL)
ON CONFLICT (id) DO NOTHING;

COMMIT;
