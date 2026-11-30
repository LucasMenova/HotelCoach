-- Migration 106: núcleo de integrações por propriedade.
--
-- Cada hotel conecta as próprias contas (gateway de pagamento, emissor
-- fiscal, WhatsApp, e-mail, channel manager, fechaduras, metabuscadores…).
-- Esta tabela guarda provedor, modo (sandbox/live), status, configuração
-- não-secreta e segredos.
--
-- Segurança:
--   • `secrets` NUNCA é legível por anon/authenticated (privilégio de
--     coluna revogado). Só o service role (rotas de API no servidor) lê.
--   • Escrita só via RPC SECURITY DEFINER com checagem de papel
--     (owner/manager da propriedade). Segredos são mesclados: chave
--     omitida ou vazia mantém o valor atual.
--   • integration_list devolve quais chaves secretas existem, nunca os
--     valores.

BEGIN;

CREATE TABLE IF NOT EXISTS property_integrations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN (
                  'payments', 'fiscal', 'messaging_whatsapp', 'messaging_email',
                  'messaging_sms', 'channel_manager', 'metasearch', 'locks',
                  'accounting', 'rate_shopping', 'ai', 'pos_terminal'
                )),
  provider      text NOT NULL,
  mode          text NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'live')),
  status        text NOT NULL DEFAULT 'disconnected'
                  CHECK (status IN ('disconnected', 'pending', 'connected', 'error')),
  config        jsonb NOT NULL DEFAULT '{}'::jsonb,
  secrets       jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_check_at timestamptz,
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_property_integrations_property ON property_integrations(property_id);

ALTER TABLE property_integrations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON property_integrations FROM anon, authenticated;
GRANT SELECT (id, property_id, kind, provider, mode, status, config, last_check_at, last_error, created_at, updated_at)
  ON property_integrations TO authenticated;
GRANT ALL ON property_integrations TO service_role;

DROP POLICY IF EXISTS property_integrations_select ON property_integrations;
CREATE POLICY property_integrations_select ON property_integrations
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT user_property_ids()));

COMMENT ON TABLE property_integrations IS
  '{"domain":"platform","label":"Integrações","icon":"Plug","description":"Contas externas conectadas por hotel (pagamentos, fiscal, mensageria, canais, fechaduras). Segredos só no servidor."}';

-- ─── RPCs ──────────────────────────────────────────────────────────────

-- Lista integrações da propriedade sem expor segredos.
CREATE OR REPLACE FUNCTION integration_list(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_property_id NOT IN (SELECT user_property_ids()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id,
      'kind', i.kind,
      'provider', i.provider,
      'mode', i.mode,
      'status', i.status,
      'config', i.config,
      'secret_keys', coalesce((
        SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(i.secrets) AS k
        WHERE coalesce(i.secrets ->> k, '') <> ''
      ), '[]'::jsonb),
      'last_check_at', i.last_check_at,
      'last_error', i.last_error,
      'updated_at', i.updated_at
    ) ORDER BY i.kind)
    FROM property_integrations i
    WHERE i.property_id = p_property_id
  ), '[]'::jsonb);
END;
$$;

-- Cria/atualiza a integração de um tipo. Segredos são mesclados.
CREATE OR REPLACE FUNCTION integration_save(
  p_property_id text,
  p_kind        text,
  p_provider    text,
  p_mode        text DEFAULT 'sandbox',
  p_config      jsonb DEFAULT '{}'::jsonb,
  p_secrets     jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
  v_clean jsonb;
  v_row property_integrations%ROWTYPE;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- Remove chaves vazias: vazio = "manter o valor atual"
  SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) INTO v_clean
    FROM jsonb_each(coalesce(p_secrets, '{}'::jsonb))
   WHERE jsonb_typeof(value) <> 'null' AND value::text <> '""';

  INSERT INTO property_integrations (property_id, kind, provider, mode, config, secrets, status)
  VALUES (p_property_id, p_kind, p_provider, coalesce(p_mode, 'sandbox'), coalesce(p_config, '{}'::jsonb), v_clean, 'pending')
  ON CONFLICT (property_id, kind) DO UPDATE SET
    provider   = EXCLUDED.provider,
    mode       = EXCLUDED.mode,
    config     = EXCLUDED.config,
    -- trocar de provedor descarta segredos do provedor anterior
    secrets    = CASE WHEN property_integrations.provider = EXCLUDED.provider
                      THEN property_integrations.secrets || v_clean
                      ELSE v_clean END,
    status     = 'pending',
    last_error = NULL,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'provider', v_row.provider,
                            'mode', v_row.mode, 'status', v_row.status);
END;
$$;

-- Desconecta (apaga segredos, mantém histórico de provedor/config).
CREATE OR REPLACE FUNCTION integration_disconnect(p_property_id text, p_kind text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := user_role_for(p_property_id);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE property_integrations
     SET secrets = '{}'::jsonb, status = 'disconnected', last_error = NULL, updated_at = now()
   WHERE property_id = p_property_id AND kind = p_kind;
END;
$$;

-- Usado pelo servidor (service role) após testar a conexão.
CREATE OR REPLACE FUNCTION integration_set_status(
  p_property_id text, p_kind text, p_status text, p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE property_integrations
     SET status = p_status, last_error = p_error, last_check_at = now(), updated_at = now()
   WHERE property_id = p_property_id AND kind = p_kind;
$$;

REVOKE ALL ON FUNCTION integration_set_status(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integration_set_status(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION integration_list(text) TO authenticated;
GRANT EXECUTE ON FUNCTION integration_save(text, text, text, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION integration_disconnect(text, text) TO authenticated;

-- ─── Seed demo (hc-demo-01) ────────────────────────────────────────────
-- Sem segredos reais: o hotel demo mostra provedores escolhidos em sandbox,
-- aguardando credenciais. MyAllocator reflete a integração existente.
INSERT INTO property_integrations (property_id, kind, provider, mode, status, config, last_error)
VALUES
  ('hc-demo-01', 'payments',           'asaas',       'sandbox', 'pending',      '{"methods":["pix","card","boleto"]}', NULL),
  ('hc-demo-01', 'fiscal',             'focus_nfe',   'sandbox', 'pending',      '{"municipio_ibge":"3550308","serie_rps":"1","aliquota_iss":5}', NULL),
  ('hc-demo-01', 'messaging_whatsapp', 'meta_cloud',  'sandbox', 'disconnected', '{"display_phone":"+55 11 4000-1234"}', NULL),
  ('hc-demo-01', 'messaging_email',    'resend',      'sandbox', 'disconnected', '{"from_name":"Hotel Boutique Demo","from_email":"reservas@hotelboutiquedemo.com.br"}', NULL),
  ('hc-demo-01', 'channel_manager',    'myallocator', 'sandbox', 'pending',      '{}', 'Aguardando certificação de vendor PMS')
ON CONFLICT (property_id, kind) DO NOTHING;

COMMIT;
