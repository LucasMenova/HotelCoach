-- Migration 071: fix campaign_create — created_by precisa ser profile.id, não auth_user_id.
--
-- Bug: marketing_campaigns.created_by tem FK em profiles(id). O RPC
-- usava auth.uid()::text direto, que retorna o auth_user_id (UUID
-- do auth.users). profiles.id não é o auth_user_id — é um id text
-- separado (ex: 'prof_xxx', 'st-roberto').
--
-- Fix: lookup profile.id via auth.uid() no início do RPC.

BEGIN;

DROP FUNCTION IF EXISTS campaign_create(text, text, text, text, text, text, timestamptz);

CREATE OR REPLACE FUNCTION campaign_create(
  p_property_id  text,
  p_name         text,
  p_segment      text,
  p_template_id  text,
  p_channel      text,
  p_description  text DEFAULT NULL,
  p_scheduled_for timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor      text;
  v_id         text := 'mc_' || replace(gen_random_uuid()::text, '-', '');
  v_template   record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- FIX: profile.id, não auth.uid (que é o auth_user_id)
  SELECT id INTO v_actor FROM profiles WHERE auth_user_id = auth.uid() LIMIT 1;

  IF p_segment NOT IN ('all', 'vip', 'frequent', 'dormant', 'birthday', 'new', 'regular') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_segment');
  END IF;

  IF p_channel NOT IN ('email', 'whatsapp', 'sms') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_channel');
  END IF;

  SELECT id, kind, subject, body INTO v_template
  FROM communication_templates
  WHERE id = p_template_id AND property_id = p_property_id;

  IF v_template.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'template_not_found');
  END IF;

  INSERT INTO marketing_campaigns (
    id, property_id, name, description, segment,
    template_id, template_kind, channel,
    scheduled_for, status,
    subject_preview, body_preview,
    created_by
  ) VALUES (
    v_id, p_property_id, p_name, p_description, p_segment,
    p_template_id, v_template.kind, p_channel,
    p_scheduled_for,
    CASE WHEN p_scheduled_for IS NOT NULL THEN 'scheduled' ELSE 'draft' END,
    v_template.subject, v_template.body,
    v_actor
  );

  -- Audit (event_log.actor_id não tem FK, então auth.uid serve)
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'campaign.created', 'platform',
    auth.uid()::text, 'manager', 'marketing_campaign', v_id,
    jsonb_build_object('name', p_name, 'segment', p_segment, 'channel', p_channel)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_create(text, text, text, text, text, text, timestamptz) TO authenticated;

COMMIT;
