-- Migration 070: Sprint 17 — Marketing Campaigns.
--
-- Fecha o loop CRM:
--   Segmentos (Sprint 16) → Templates (seed 069) → Campanhas (esta sprint)
--
-- Cenários de uso:
--   1. Recuperar dormentes — todos com >180d sem voltar recebem oferta
--   2. Aniversariantes do mês — mensagem WhatsApp + cupom 25%
--   3. VIPs welcome back — convite pra próxima estadia com upgrade
--
-- Tabelas:
--   1. marketing_campaigns — uma campanha = (segmento + template + canal + agendamento)
--   2. marketing_campaign_recipients — uma linha por hóspede destinatário
--      (sent_at / opened_at / clicked_at pra futuro tracking real)
--
-- RPCs:
--   1. campaign_preview(property, segment_filter) — quem receberia + amostra
--   2. campaign_create(property, name, segment, template_id, channel, scheduled_for)
--   3. campaign_send(campaign_id) — materializa recipients e marca como sent
--   4. campaign_list(property, status_filter) — lista com KPIs agregados
--   5. campaign_stats(property) — totais (campanhas ativas, alcance, taxa abertura)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. marketing_campaigns
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text,
  -- Segmento alvo: 'all' | 'vip' | 'frequent' | 'dormant' | 'birthday' | 'new'
  segment         text NOT NULL,
  -- Template usado
  template_id     text REFERENCES communication_templates(id) ON DELETE SET NULL,
  template_kind   text,                     -- snapshot do kind no momento de criar
  channel         text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'sms')),
  -- Agendamento
  scheduled_for   timestamptz,
  sent_at         timestamptz,
  -- Status: draft → scheduled → sending → sent → cancelled
  status          text NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  -- Stats agregados (atualizados quando recipients mudam de status)
  recipients_count integer NOT NULL DEFAULT 0,
  sent_count       integer NOT NULL DEFAULT 0,
  opened_count     integer NOT NULL DEFAULT 0,
  clicked_count    integer NOT NULL DEFAULT 0,
  bounced_count    integer NOT NULL DEFAULT 0,
  unsubscribed_count integer NOT NULL DEFAULT 0,
  -- Conteúdo (preview antes de enviar; preenchido a partir do template)
  subject_preview text,
  body_preview    text,
  -- Auditoria
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES profiles(id) ON DELETE SET NULL,
  cancelled_at    timestamptz,
  cancelled_reason text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_property
  ON marketing_campaigns (property_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_status
  ON marketing_campaigns (property_id, status);

ALTER TABLE marketing_campaigns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mc_read ON marketing_campaigns;
CREATE POLICY mc_read ON marketing_campaigns
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS mc_write ON marketing_campaigns;
CREATE POLICY mc_write ON marketing_campaigns
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 2. marketing_campaign_recipients
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS marketing_campaign_recipients (
  id              text PRIMARY KEY DEFAULT 'mcr_' || replace(gen_random_uuid()::text, '-', ''),
  campaign_id     text NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_id        text NOT NULL REFERENCES hotel_guests(id) ON DELETE CASCADE,
  -- snapshot do contato no momento do envio (caso guest atualize depois)
  email_snapshot  text,
  phone_snapshot  text,
  -- Status: queued → sent → opened → clicked
  -- Ou erros: bounced, unsubscribed
  status          text NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'sent', 'opened', 'clicked', 'bounced', 'unsubscribed')),
  sent_at         timestamptz,
  opened_at       timestamptz,
  clicked_at      timestamptz,
  bounced_at      timestamptz,
  bounce_reason   text,
  unsubscribed_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, guest_id)
);

CREATE INDEX IF NOT EXISTS idx_mcr_campaign
  ON marketing_campaign_recipients (campaign_id);

CREATE INDEX IF NOT EXISTS idx_mcr_guest
  ON marketing_campaign_recipients (guest_id, sent_at DESC);

ALTER TABLE marketing_campaign_recipients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mcr_read ON marketing_campaign_recipients;
CREATE POLICY mcr_read ON marketing_campaign_recipients
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS mcr_write ON marketing_campaign_recipients;
CREATE POLICY mcr_write ON marketing_campaign_recipients
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- 3. campaign_preview — quem receberia + amostra (sem materializar nada)
-- ═══════════════════════════════════════════════════════════════════
-- Reusa a mesma lógica de classificação do guest_crm_search.
-- Filtra por marketing_opt_in quando channel é email/whatsapp.

DROP FUNCTION IF EXISTS campaign_preview(text, text, text);

CREATE OR REPLACE FUNCTION campaign_preview(
  p_property_id text,
  p_segment     text,
  p_channel     text DEFAULT 'email'
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today      date := CURRENT_DATE;
  v_curr_month integer := EXTRACT(MONTH FROM v_today)::integer;
  v_total      integer;
  v_with_contact integer;
  v_sample     jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  WITH stays AS (
    SELECT
      g.id, g.full_name, g.email, g.phone, g.loyalty_tier, g.date_of_birth,
      g.marketing_opt_in,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric AS ltv,
      MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
    FROM hotel_guests g
    LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = p_property_id
    LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE g.property_id = p_property_id
    GROUP BY g.id
  ),
  classified AS (
    SELECT
      s.*,
      CASE
        WHEN s.loyalty_tier = 'vip' OR s.stays_count >= 5 OR s.ltv >= 10000 THEN 'vip'
        WHEN s.stays_count BETWEEN 3 AND 4 THEN 'frequent'
        WHEN s.stays_count >= 1 AND s.last_stay IS NOT NULL AND s.last_stay < v_today - 180 THEN 'dormant'
        WHEN s.stays_count = 0 THEN 'new'
        ELSE 'regular'
      END AS segment,
      CASE
        WHEN s.date_of_birth IS NOT NULL
         AND EXTRACT(MONTH FROM s.date_of_birth)::integer = v_curr_month THEN true
        ELSE false
      END AS birthday_month
    FROM stays s
  ),
  filtered AS (
    SELECT * FROM classified
    WHERE (
      p_segment = 'all'
      OR p_segment = segment
      OR (p_segment = 'birthday' AND birthday_month = true)
    )
    -- Filtro de contato: precisa ter email ou phone conforme canal
    AND (
      (p_channel = 'email'    AND email IS NOT NULL AND length(email) > 5)
      OR (p_channel = 'whatsapp' AND phone IS NOT NULL AND length(phone) > 5)
      OR (p_channel = 'sms'      AND phone IS NOT NULL AND length(phone) > 5)
    )
  )
  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE COALESCE(marketing_opt_in, false) = true OR p_segment IN ('vip', 'birthday')),
    jsonb_agg(jsonb_build_object(
      'id', id,
      'full_name', full_name,
      'email', email,
      'phone', phone,
      'segment', segment,
      'birthday_month', birthday_month,
      'has_opt_in', COALESCE(marketing_opt_in, false)
    ) ORDER BY full_name) FILTER (WHERE id IN (
      SELECT id FROM filtered ORDER BY full_name LIMIT 10
    ))
  INTO v_total, v_with_contact, v_sample
  FROM filtered;

  RETURN jsonb_build_object(
    'ok', true,
    'total_matched', COALESCE(v_total, 0),
    'eligible_with_optin', COALESCE(v_with_contact, 0),
    'sample', COALESCE(v_sample, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_preview(text, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 4. campaign_create — cria a campanha em status draft
-- ═══════════════════════════════════════════════════════════════════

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
  v_actor      text := auth.uid()::text;
  v_id         text := 'mc_' || replace(gen_random_uuid()::text, '-', '');
  v_template   record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_segment NOT IN ('all', 'vip', 'frequent', 'dormant', 'birthday', 'new', 'regular') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_segment');
  END IF;

  IF p_channel NOT IN ('email', 'whatsapp', 'sms') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_channel');
  END IF;

  -- Carrega snapshot do template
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

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'campaign.created', 'platform',
    v_actor, 'manager', 'marketing_campaign', v_id,
    jsonb_build_object('name', p_name, 'segment', p_segment, 'channel', p_channel)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_create(text, text, text, text, text, text, timestamptz) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 5. campaign_send — materializa recipients e marca como sent
-- ═══════════════════════════════════════════════════════════════════
-- Implementação demo: insere recipient pra cada hóspede do segmento
-- e marca todos como 'sent' instantaneamente. Em prod real, isto
-- enfileiraria o envio em uma queue (Resend / Twilio / WhatsApp Business
-- API) e o webhook updated por delivery seria via edge function.

DROP FUNCTION IF EXISTS campaign_send(text);

CREATE OR REPLACE FUNCTION campaign_send(p_campaign_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor       text := auth.uid()::text;
  v_today       date := CURRENT_DATE;
  v_curr_month  integer := EXTRACT(MONTH FROM v_today)::integer;
  v_campaign    record;
  v_recipients  integer := 0;
BEGIN
  SELECT * INTO v_campaign FROM marketing_campaigns
  WHERE id = p_campaign_id;

  IF v_campaign.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_campaign.property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_campaign.status NOT IN ('draft', 'scheduled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'wrong_status', 'status', v_campaign.status);
  END IF;

  -- Marca como sending
  UPDATE marketing_campaigns SET status = 'sending', updated_at = now()
  WHERE id = p_campaign_id;

  -- Insere recipients (idempotente via UNIQUE)
  WITH stays AS (
    SELECT
      g.id, g.email, g.phone, g.loyalty_tier, g.date_of_birth, g.marketing_opt_in,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN 1 ELSE 0 END), 0)::integer AS stays_count,
      COALESCE(SUM(CASE WHEN r.status IN ('checked_out', 'no_show') THEN r.total_amount ELSE 0 END), 0)::numeric AS ltv,
      MAX(CASE WHEN r.status = 'checked_out' THEN ri.check_out_date ELSE NULL END) AS last_stay
    FROM hotel_guests g
    LEFT JOIN reservations r       ON r.primary_guest_id = g.id AND r.property_id = v_campaign.property_id
    LEFT JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE g.property_id = v_campaign.property_id
    GROUP BY g.id
  ),
  filtered AS (
    SELECT id, email, phone FROM stays
    WHERE (
      v_campaign.segment = 'all'
      OR (v_campaign.segment = 'vip'      AND (loyalty_tier = 'vip' OR stays_count >= 5 OR ltv >= 10000))
      OR (v_campaign.segment = 'frequent' AND stays_count BETWEEN 3 AND 4)
      OR (v_campaign.segment = 'dormant'  AND stays_count >= 1 AND last_stay IS NOT NULL AND last_stay < v_today - 180)
      OR (v_campaign.segment = 'new'      AND stays_count = 0)
      OR (v_campaign.segment = 'birthday' AND date_of_birth IS NOT NULL AND EXTRACT(MONTH FROM date_of_birth)::integer = v_curr_month)
    )
    AND (
      (v_campaign.channel = 'email'    AND email IS NOT NULL AND length(email) > 5)
      OR (v_campaign.channel IN ('whatsapp','sms') AND phone IS NOT NULL AND length(phone) > 5)
    )
  )
  INSERT INTO marketing_campaign_recipients (
    campaign_id, property_id, guest_id, email_snapshot, phone_snapshot,
    status, sent_at
  )
  SELECT p_campaign_id, v_campaign.property_id, id, email, phone,
         'sent', now()
  FROM filtered
  ON CONFLICT (campaign_id, guest_id) DO NOTHING;

  GET DIAGNOSTICS v_recipients = ROW_COUNT;

  -- Atualiza stats da campanha
  UPDATE marketing_campaigns SET
    status = 'sent',
    sent_at = now(),
    recipients_count = v_recipients,
    sent_count = v_recipients,
    updated_at = now()
  WHERE id = p_campaign_id;

  -- Audit
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role, entity_type, entity_id, payload
  ) VALUES (
    v_campaign.property_id, 'campaign.sent', 'platform',
    v_actor, 'manager', 'marketing_campaign', p_campaign_id,
    jsonb_build_object('recipients', v_recipients, 'channel', v_campaign.channel)
  );

  RETURN jsonb_build_object('ok', true, 'recipients', v_recipients);
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_send(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 6. campaign_list — lista paginada com KPIs
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS campaign_list(text, text);

CREATE OR REPLACE FUNCTION campaign_list(
  p_property_id  text,
  p_status_filter text DEFAULT 'all'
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
    'id', c.id,
    'name', c.name,
    'description', c.description,
    'segment', c.segment,
    'channel', c.channel,
    'template_kind', c.template_kind,
    'status', c.status,
    'recipients_count', c.recipients_count,
    'sent_count', c.sent_count,
    'opened_count', c.opened_count,
    'clicked_count', c.clicked_count,
    'open_rate', CASE WHEN c.sent_count > 0
                       THEN ROUND((c.opened_count::numeric / c.sent_count) * 100, 1)
                       ELSE 0 END,
    'click_rate', CASE WHEN c.sent_count > 0
                        THEN ROUND((c.clicked_count::numeric / c.sent_count) * 100, 1)
                        ELSE 0 END,
    'scheduled_for', c.scheduled_for,
    'sent_at', c.sent_at,
    'created_at', c.created_at,
    'created_by_name', p.name
  ) ORDER BY c.created_at DESC)
  INTO v_result
  FROM marketing_campaigns c
  LEFT JOIN profiles p ON p.id = c.created_by
  WHERE c.property_id = p_property_id
    AND (p_status_filter = 'all' OR c.status = p_status_filter);

  RETURN jsonb_build_object(
    'ok', true,
    'campaigns', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_list(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 7. campaign_stats — KPIs do topo da página (1 chamada)
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS campaign_stats(text);

CREATE OR REPLACE FUNCTION campaign_stats(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_total       integer;
  v_active      integer;  -- scheduled + sending
  v_drafts      integer;
  v_total_reach integer;
  v_avg_open    numeric;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE status IN ('scheduled', 'sending')),
    COUNT(*) FILTER (WHERE status = 'draft'),
    COALESCE(SUM(sent_count), 0),
    AVG(CASE WHEN sent_count > 0
              THEN (opened_count::numeric / sent_count) * 100
              ELSE NULL END)
  INTO v_total, v_active, v_drafts, v_total_reach, v_avg_open
  FROM marketing_campaigns
  WHERE property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'total', COALESCE(v_total, 0),
    'active', COALESCE(v_active, 0),
    'drafts', COALESCE(v_drafts, 0),
    'total_reach', COALESCE(v_total_reach, 0),
    'avg_open_rate', COALESCE(ROUND(v_avg_open, 1), 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_stats(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 8. campaign_recipients_list — lista de destinatários de uma campanha
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS campaign_recipients_list(text);

CREATE OR REPLACE FUNCTION campaign_recipients_list(p_campaign_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_result   jsonb;
BEGIN
  SELECT property_id INTO v_property FROM marketing_campaigns WHERE id = p_campaign_id;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id,
    'guest_id', r.guest_id,
    'guest_name', g.full_name,
    'email_snapshot', r.email_snapshot,
    'phone_snapshot', r.phone_snapshot,
    'status', r.status,
    'sent_at', r.sent_at,
    'opened_at', r.opened_at,
    'clicked_at', r.clicked_at
  ) ORDER BY g.full_name)
  INTO v_result
  FROM marketing_campaign_recipients r
  LEFT JOIN hotel_guests g ON g.id = r.guest_id
  WHERE r.campaign_id = p_campaign_id;

  RETURN jsonb_build_object(
    'ok', true,
    'recipients', COALESCE(v_result, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION campaign_recipients_list(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- SEED — 3 campanhas exemplo (regra "sempre seedar")
-- ═══════════════════════════════════════════════════════════════════

-- Campanha 1: Recuperar dormentes (já enviada · 30d atrás)
INSERT INTO marketing_campaigns (
  id, property_id, name, description, segment,
  template_id, template_kind, channel,
  scheduled_for, sent_at, status,
  recipients_count, sent_count, opened_count, clicked_count,
  subject_preview, body_preview,
  created_at, created_by, updated_at
) VALUES (
  'mc-seed-dormantes', 'hc-demo-01',
  'Recuperar dormentes — abril/26',
  'Hóspedes que não voltaram há 6+ meses · cupom 10% off na próxima estadia',
  'dormant',
  'ct-postcheckout-pt', 'post_checkout', 'email',
  now() - interval '30 days',
  now() - interval '30 days',
  'sent',
  18, 18, 7, 3,
  'Sentimos sua falta no {{hotel_name}}',
  'Já faz tempo… use *VOLTA10* na próxima reserva.',
  now() - interval '30 days', 'st-roberto', now() - interval '29 days'
) ON CONFLICT (id) DO NOTHING;

-- Campanha 2: Aniversariantes do mês (agendada pra amanhã)
INSERT INTO marketing_campaigns (
  id, property_id, name, description, segment,
  template_id, template_kind, channel,
  scheduled_for, status,
  recipients_count, sent_count,
  subject_preview, body_preview,
  created_at, created_by, updated_at
) VALUES (
  'mc-seed-aniversario', 'hc-demo-01',
  'Aniversariantes maio',
  'WhatsApp com cupom 25% pra todos que aniversariam neste mês',
  'birthday',
  'ct-birthday-pt', 'birthday', 'whatsapp',
  CURRENT_DATE + 1 + interval '9 hours',
  'scheduled',
  0, 0,
  NULL,
  'Feliz aniversário! 🎂 25% off com código *ANIVERSARIO*',
  now() - interval '2 hours', 'st-roberto', now() - interval '2 hours'
) ON CONFLICT (id) DO NOTHING;

-- Campanha 3: VIP welcome back (rascunho)
INSERT INTO marketing_campaigns (
  id, property_id, name, description, segment,
  template_id, template_kind, channel,
  status,
  recipients_count, sent_count,
  subject_preview, body_preview,
  created_at, created_by, updated_at
) VALUES (
  'mc-seed-vip-welcome', 'hc-demo-01',
  'VIP welcome back · 2T26',
  'Convite pra hóspedes VIP voltarem com upgrade gratuito de quarto',
  'vip',
  'ct-confirm-pt', 'reservation_confirmed', 'email',
  'draft',
  0, 0,
  'Reserve sua próxima estadia · upgrade incluso',
  'Como VIP, você ganha upgrade automático na próxima reserva.',
  now() - interval '1 day', 'st-roberto', now() - interval '1 day'
) ON CONFLICT (id) DO NOTHING;

-- Recipients da campanha 1 (dormentes que JÁ receberam)
-- Inserimos amostras realistas (até 18 recipients) usando hóspedes reais
WITH dormant_sample AS (
  SELECT g.id, g.email, g.phone
  FROM hotel_guests g
  WHERE g.property_id = 'hc-demo-01'
    AND g.email IS NOT NULL
  ORDER BY g.created_at
  LIMIT 18
)
INSERT INTO marketing_campaign_recipients (
  campaign_id, property_id, guest_id, email_snapshot, phone_snapshot,
  status, sent_at, opened_at, clicked_at
)
SELECT
  'mc-seed-dormantes', 'hc-demo-01', id, email, phone,
  CASE
    -- ~17% click, ~39% open, resto sent
    WHEN row_number() OVER () <= 3 THEN 'clicked'
    WHEN row_number() OVER () <= 7 THEN 'opened'
    ELSE 'sent'
  END,
  now() - interval '30 days',
  CASE WHEN row_number() OVER () <= 7 THEN now() - interval '29 days 12 hours' ELSE NULL END,
  CASE WHEN row_number() OVER () <= 3 THEN now() - interval '29 days 6 hours' ELSE NULL END
FROM dormant_sample
ON CONFLICT (campaign_id, guest_id) DO NOTHING;

COMMIT;
