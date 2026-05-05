-- Migration 102: notification_preferences pra remover botão fake em /settings.
--
-- Regra "Toda ação UI persiste no banco — sem fake" (Lucas, 2026-05-04):
-- /settings/notifications era toast fake. Agora preferences são persistidas.
--
-- Schema mínimo viável: 1 row por (auth_user_id, property_id) com flags
-- pra cada canal/evento. Default sensato pra owner/manager (recebe
-- alerts urgentes); staff só recebe próprias atribuições.

BEGIN;

CREATE TABLE IF NOT EXISTS notification_preferences (
  id              text PRIMARY KEY DEFAULT 'np_' || replace(gen_random_uuid()::text, '-', ''),
  auth_user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,

  -- Canais
  email_enabled         boolean NOT NULL DEFAULT true,
  push_enabled          boolean NOT NULL DEFAULT true,
  whatsapp_enabled      boolean NOT NULL DEFAULT false,
  sms_enabled           boolean NOT NULL DEFAULT false,

  -- Eventos
  on_arrival_today      boolean NOT NULL DEFAULT true,   -- chegada hoje
  on_late_arrival       boolean NOT NULL DEFAULT true,   -- chegada atrasada
  on_departure_unpaid   boolean NOT NULL DEFAULT true,   -- saída com saldo aberto
  on_urgent_maintenance boolean NOT NULL DEFAULT true,   -- chamado urgente
  on_low_stock          boolean NOT NULL DEFAULT false,  -- estoque baixo
  on_new_review         boolean NOT NULL DEFAULT true,   -- nova review
  on_low_nps            boolean NOT NULL DEFAULT true,   -- NPS baixo (≤ 6)
  on_pending_approval   boolean NOT NULL DEFAULT true,   -- aprovação financeira
  on_overdue_invoice    boolean NOT NULL DEFAULT false,  -- fatura vencida
  on_yield_suggestion   boolean NOT NULL DEFAULT false,  -- sugestão de tarifa

  -- Modo "não perturbe" — silencia push fora do range
  quiet_hours_start     time DEFAULT '22:00:00',
  quiet_hours_end       time DEFAULT '07:00:00',
  quiet_hours_enabled   boolean NOT NULL DEFAULT true,

  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),

  UNIQUE (auth_user_id, property_id)
);

CREATE INDEX IF NOT EXISTS idx_notif_pref_user_property
  ON notification_preferences (auth_user_id, property_id);

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notif_pref_self ON notification_preferences;
CREATE POLICY notif_pref_self ON notification_preferences
  FOR ALL
  USING (auth_user_id = auth.uid())
  WITH CHECK (auth_user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON notification_preferences TO authenticated;

-- Helper: get-or-create preferences pro user atual numa property
CREATE OR REPLACE FUNCTION get_my_notification_prefs(p_property_id text)
RETURNS notification_preferences
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_row notification_preferences;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM property_memberships
     WHERE auth_user_id = auth.uid() AND property_id = p_property_id
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT * INTO v_row FROM notification_preferences
   WHERE auth_user_id = auth.uid() AND property_id = p_property_id;

  IF NOT FOUND THEN
    INSERT INTO notification_preferences (auth_user_id, property_id)
    VALUES (auth.uid(), p_property_id)
    RETURNING * INTO v_row;
  END IF;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION get_my_notification_prefs(text) TO authenticated;

-- Seed pro lucas@hotelcoach.dev em todas as 3 properties (idempotente)
INSERT INTO notification_preferences (auth_user_id, property_id)
SELECT '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'::uuid, p.id
  FROM properties p
 WHERE p.id IN ('hc-demo-01', 'hc-demo-02', 'hc-demo-03')
ON CONFLICT (auth_user_id, property_id) DO NOTHING;

COMMIT;
