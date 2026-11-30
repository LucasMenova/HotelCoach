-- Migration 110: Fiscal por propriedade — NFS-e (hospedagem), NFC-e (A&B),
-- impostos no folio (ISS, taxa de serviço, taxa de turismo) e FNRH Digital.
--
-- Reaproveita:
--   • fiscal_invoices (046)         — ganha doc_type (nfse|nfce), provider_status,
--                                     ambiente, modo simulado, ISS, chave NFC-e…
--   • folio_items.tax_kind/tax_base (050) — linhas automáticas de imposto
--   • post_taxes_on_folio_item (050) — nunca era chamado e postava PIS/COFINS
--                                     na conta do hóspede (errado no BR). Fica
--                                     intocado; o cálculo novo é
--                                     fiscal_recalc_folio_taxes (config por hotel).
--   • property_integrations (106)   — credenciais do emissor fiscal (kind=fiscal)
--   • government_submissions (055)  — log de cada envio à FNRH
--   • hotel_guests.fnrh_* (028)     — marcação de envio no perfil do hóspede
--
-- Novas tabelas:
--   property_fiscal_settings  — configuração tributária do hotel
--   fiscal_folio_waivers      — dispensa por folio (taxa de serviço é opcional)
--   fiscal_invoice_events     — linha do tempo de cada nota
--   property_fnrh_settings    — credenciais da API FNRH Digital (segredos só no servidor)
--   fnrh_records              — Ficha Nacional de Registro de Hóspedes (uma por hóspede/estadia)
--
-- Status de fiscal_invoices.status continua o mesmo (queued|issued|error|cancelled)
-- para não quebrar telas existentes. O detalhe fino vai em provider_status:
--   draft · sending · processing · authorized · rejected ·
--   cancel_requested · cancel_processing · cancelled
--
-- Impostos no folio:
--   apply_mode = on_post  → trigger após cada lançamento tributável recalcula
--                           as linhas automáticas (incremento por delta, nunca
--                           recalcula o total inteiro dentro de outra RPC).
--   apply_mode = on_close → aplicadas em fiscal_close_folio.
--   apply_mode = manual   → só pelo botão "Aplicar impostos".
--   Linhas automáticas: kind='tax', tax_kind, metadata.fiscal_auto=true.
--   Append-only (só INSERT de diferença/estorno) — compatível com a trava
--   da auditoria noturna. Estorno manual (void) da linha é respeitado.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- 0. Helpers
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fiscal_require_role(
  p_property_id text,
  p_roles text[] DEFAULT ARRAY['owner', 'manager', 'staff']
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := user_role_for(p_property_id);
  IF v_role IS NULL OR NOT (v_role = ANY (p_roles)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_brl(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT 'R$ ' || replace(replace(replace(to_char(coalesce(p, 0), 'FM999G999G990D00'), ',', '#'), '.', ','), '#', '.')
$$;

CREATE OR REPLACE FUNCTION fiscal_pct(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT replace(rtrim(rtrim(to_char(coalesce(p, 0), 'FM9990D0099'), '0'), '.'), '.', ',')
$$;

CREATE OR REPLACE FUNCTION fiscal_display_status(p_status text, p_provider_status text) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_status = 'issued' AND p_provider_status IN ('cancel_requested', 'cancel_processing') THEN 'cancel_processing'
    WHEN p_status = 'queued' AND p_provider_status = 'processing' THEN 'processing'
    WHEN p_status = 'queued' THEN 'draft'
    ELSE p_status
  END
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 1. property_fiscal_settings
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS property_fiscal_settings (
  property_id                 text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  -- Emitente
  legal_name                  text,
  trade_name                  text,
  cnpj                        text,
  inscricao_municipal         text,
  inscricao_estadual          text,
  municipio_ibge              text,
  uf                          text,
  address                     jsonb NOT NULL DEFAULT '{}'::jsonb, -- {logradouro, numero, complemento, bairro, cep}
  -- Regime
  tax_regime                  text NOT NULL DEFAULT 'simples_nacional'
                              CHECK (tax_regime IN ('mei', 'simples_nacional', 'lucro_presumido', 'lucro_real')),
  regime_especial_tributacao  text CHECK (regime_especial_tributacao IS NULL OR regime_especial_tributacao IN ('1', '2', '3', '4', '5', '6')),
  simples_effective_rate      numeric(5,2) NOT NULL DEFAULT 0 CHECK (simples_effective_rate BETWEEN 0 AND 33),
  pis_rate                    numeric(5,2) NOT NULL DEFAULT 0.65 CHECK (pis_rate BETWEEN 0 AND 10),
  cofins_rate                 numeric(5,2) NOT NULL DEFAULT 3.00 CHECK (cofins_rate BETWEEN 0 AND 10),
  -- NFS-e
  iss_rate                    numeric(5,2) NOT NULL DEFAULT 5.00 CHECK (iss_rate BETWEEN 0 AND 5),
  iss_mode                    text NOT NULL DEFAULT 'included' CHECK (iss_mode IN ('included', 'added')),
  iss_retained_pj             boolean NOT NULL DEFAULT false,
  service_list_item           text NOT NULL DEFAULT '09.01',
  municipal_tax_code          text,
  cnae                        text DEFAULT '5510801',
  nbs_code                    text,
  nfse_series                 text NOT NULL DEFAULT '1',
  fb_document                 text NOT NULL DEFAULT 'nfce' CHECK (fb_document IN ('nfce', 'nfse')),
  -- Taxa de serviço (gorjeta, Lei 13.419/2017) — opcional ao hóspede
  service_fee_enabled         boolean NOT NULL DEFAULT false,
  service_fee_rate            numeric(5,2) NOT NULL DEFAULT 10.00 CHECK (service_fee_rate BETWEEN 0 AND 20),
  service_fee_kinds           text[] NOT NULL DEFAULT ARRAY['room', 'extra', 'service', 'laundry', 'minibar'],
  service_fee_in_nfse         boolean NOT NULL DEFAULT false,
  -- Taxa de turismo municipal
  tourism_tax_mode            text NOT NULL DEFAULT 'none'
                              CHECK (tourism_tax_mode IN ('none', 'per_guest_night', 'per_room_night', 'percent')),
  tourism_tax_amount          numeric(10,2) NOT NULL DEFAULT 0 CHECK (tourism_tax_amount >= 0),
  tourism_tax_label           text NOT NULL DEFAULT 'Taxa de turismo',
  tourism_tax_children        boolean NOT NULL DEFAULT false,
  -- Quando aplicar no folio
  apply_mode                  text NOT NULL DEFAULT 'on_close' CHECK (apply_mode IN ('on_post', 'on_close', 'manual')),
  -- NFC-e (restaurante/bar)
  nfce_enabled                boolean NOT NULL DEFAULT true,
  nfce_series                 text NOT NULL DEFAULT '1',
  nfce_cfop                   text NOT NULL DEFAULT '5102',
  nfce_icms_cst               text NOT NULL DEFAULT '102',
  nfce_icms_rate              numeric(5,2) NOT NULL DEFAULT 0 CHECK (nfce_icms_rate BETWEEN 0 AND 30),
  nfce_ncm_map                jsonb NOT NULL DEFAULT '{"food":"21069090","beverage":"22029900","wine":"22042100","beer":"22030000","cocktail":"22089000","dessert":"21069090","other":"21069090"}'::jsonb,
  nfce_include_service_charge boolean NOT NULL DEFAULT false,
  updated_by                  text,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE property_fiscal_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON property_fiscal_settings FROM anon, authenticated;
GRANT SELECT ON property_fiscal_settings TO authenticated;
GRANT ALL ON property_fiscal_settings TO service_role;

DROP POLICY IF EXISTS property_fiscal_settings_select ON property_fiscal_settings;
CREATE POLICY property_fiscal_settings_select ON property_fiscal_settings
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE property_fiscal_settings IS
  '{"domain":"finance","label":"Configuração tributária","icon":"Landmark","description":"Regime, ISS, item LC 116, CNAE, taxa de serviço, taxa de turismo e parâmetros de NFS-e/NFC-e por hotel."}';

-- ═════════════════════════════════════════════════════════════════════
-- 2. fiscal_folio_waivers — dispensa de taxas por folio
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fiscal_folio_waivers (
  folio_id           text PRIMARY KEY REFERENCES folios(id) ON DELETE CASCADE,
  property_id        text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  waive_service_fee  boolean NOT NULL DEFAULT false,
  waive_tourism_tax  boolean NOT NULL DEFAULT false,
  reason             text,
  updated_by         text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE fiscal_folio_waivers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fiscal_folio_waivers FROM anon, authenticated;
GRANT SELECT ON fiscal_folio_waivers TO authenticated;
GRANT ALL ON fiscal_folio_waivers TO service_role;

DROP POLICY IF EXISTS fiscal_folio_waivers_select ON fiscal_folio_waivers;
CREATE POLICY fiscal_folio_waivers_select ON fiscal_folio_waivers
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE fiscal_folio_waivers IS
  '{"domain":"finance","label":"Dispensas de taxa","icon":"BadgePercent","description":"Folios em que o hóspede recusou a taxa de serviço ou a taxa de turismo foi dispensada."}';

-- ═════════════════════════════════════════════════════════════════════
-- 3. fiscal_invoices — novas colunas e constraints
-- ═════════════════════════════════════════════════════════════════════

ALTER TABLE fiscal_invoices
  ADD COLUMN IF NOT EXISTS doc_type            text NOT NULL DEFAULT 'nfse',
  ADD COLUMN IF NOT EXISTS fb_order_id         text REFERENCES fb_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS provider_status     text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS environment         text NOT NULL DEFAULT 'sandbox',
  ADD COLUMN IF NOT EXISTS simulated           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provider_ref        text,
  ADD COLUMN IF NOT EXISTS rps_number          text,
  ADD COLUMN IF NOT EXISTS verification_code   text,
  ADD COLUMN IF NOT EXISTS access_key          text,
  ADD COLUMN IF NOT EXISTS qrcode_url          text,
  ADD COLUMN IF NOT EXISTS public_url          text,
  ADD COLUMN IF NOT EXISTS description         text,
  ADD COLUMN IF NOT EXISTS service_amount      numeric(12,2),
  ADD COLUMN IF NOT EXISTS iss_rate            numeric(5,2),
  ADD COLUMN IF NOT EXISTS iss_amount          numeric(12,2),
  ADD COLUMN IF NOT EXISTS iss_retained        boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tax_breakdown       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS customer_address    jsonb,
  ADD COLUMN IF NOT EXISTS customer_phone      text,
  ADD COLUMN IF NOT EXISTS attempts            integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_sync_at        timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_response   jsonb;

-- Notas legadas (046) já emitidas viram provider_status coerente.
UPDATE fiscal_invoices SET provider_status = CASE status
  WHEN 'issued' THEN 'authorized' WHEN 'cancelled' THEN 'cancelled' WHEN 'error' THEN 'rejected' ELSE 'draft' END
WHERE provider_status = 'draft' AND status <> 'queued';

ALTER TABLE fiscal_invoices DROP CONSTRAINT IF EXISTS fiscal_invoices_provider_check;
ALTER TABLE fiscal_invoices ADD CONSTRAINT fiscal_invoices_provider_check
  CHECK (provider IS NULL OR provider IN ('nfe_io', 'plug_notas', 'plugnotas', 'focus_nfe', 'manual', 'simulated'));

ALTER TABLE fiscal_invoices DROP CONSTRAINT IF EXISTS fiscal_invoices_customer_doc_type_check;
ALTER TABLE fiscal_invoices ADD CONSTRAINT fiscal_invoices_customer_doc_type_check
  CHECK (customer_doc_type IS NULL OR customer_doc_type IN ('cpf', 'cnpj', 'foreign'));

ALTER TABLE fiscal_invoices DROP CONSTRAINT IF EXISTS fiscal_invoices_doc_type_check;
ALTER TABLE fiscal_invoices ADD CONSTRAINT fiscal_invoices_doc_type_check
  CHECK (doc_type IN ('nfse', 'nfce'));

ALTER TABLE fiscal_invoices DROP CONSTRAINT IF EXISTS fiscal_invoices_environment_check;
ALTER TABLE fiscal_invoices ADD CONSTRAINT fiscal_invoices_environment_check
  CHECK (environment IN ('sandbox', 'live'));

ALTER TABLE fiscal_invoices DROP CONSTRAINT IF EXISTS fiscal_invoices_provider_status_check;
ALTER TABLE fiscal_invoices ADD CONSTRAINT fiscal_invoices_provider_status_check
  CHECK (provider_status IN ('draft', 'sending', 'processing', 'authorized', 'rejected',
                             'cancel_requested', 'cancel_processing', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_doc_type ON fiscal_invoices(property_id, doc_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_fb_order ON fiscal_invoices(fb_order_id) WHERE fb_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_provider_ref ON fiscal_invoices(provider_ref) WHERE provider_ref IS NOT NULL;

COMMENT ON TABLE fiscal_invoices IS
  '{"domain":"finance","label":"Notas fiscais","icon":"Receipt","description":"NFS-e de hospedagem e NFC-e do restaurante/bar emitidas pelo hotel, com status, PDF/XML e vínculo com folio ou comanda."}';

-- ═════════════════════════════════════════════════════════════════════
-- 4. fiscal_invoice_events — linha do tempo da nota
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fiscal_invoice_events (
  id           text PRIMARY KEY DEFAULT 'fie_' || replace(gen_random_uuid()::text, '-', ''),
  invoice_id   text NOT NULL REFERENCES fiscal_invoices(id) ON DELETE CASCADE,
  property_id  text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  message      text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id     text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_invoice_events_invoice ON fiscal_invoice_events(invoice_id, created_at);

ALTER TABLE fiscal_invoice_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fiscal_invoice_events FROM anon, authenticated;
GRANT SELECT ON fiscal_invoice_events TO authenticated;
GRANT ALL ON fiscal_invoice_events TO service_role;

DROP POLICY IF EXISTS fiscal_invoice_events_select ON fiscal_invoice_events;
CREATE POLICY fiscal_invoice_events_select ON fiscal_invoice_events
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE fiscal_invoice_events IS
  '{"domain":"finance","label":"Histórico de notas","icon":"History","description":"Eventos de cada nota fiscal: preparação, envio, autorização, rejeição, cancelamento e webhooks do provedor."}';

-- ═════════════════════════════════════════════════════════════════════
-- 5. property_fnrh_settings — API FNRH Digital (MTur/Serpro)
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS property_fnrh_settings (
  property_id           text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  mode                  text NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'live')),
  status                text NOT NULL DEFAULT 'disconnected'
                        CHECK (status IN ('disconnected', 'pending', 'connected', 'error')),
  cpf_solicitante       text,
  auto_send_on_checkin  boolean NOT NULL DEFAULT false,
  secrets               jsonb NOT NULL DEFAULT '{}'::jsonb, -- {usuario, senha} — nunca legível pelo navegador
  last_check_at         timestamptz,
  last_error            text,
  updated_by            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE property_fnrh_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON property_fnrh_settings FROM anon, authenticated;
GRANT SELECT (property_id, mode, status, auto_send_on_checkin, last_check_at, last_error, updated_at)
  ON property_fnrh_settings TO authenticated;
GRANT ALL ON property_fnrh_settings TO service_role;

DROP POLICY IF EXISTS property_fnrh_settings_select ON property_fnrh_settings;
CREATE POLICY property_fnrh_settings_select ON property_fnrh_settings
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

COMMENT ON TABLE property_fnrh_settings IS
  '{"domain":"guest","label":"FNRH Digital","icon":"Landmark","description":"Conexão do hotel com a API oficial FNRH Digital (Ministério do Turismo/Serpro). Credenciais só no servidor."}';

-- ═════════════════════════════════════════════════════════════════════
-- 6. fnrh_records — Ficha Nacional de Registro de Hóspedes
-- ═════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fnrh_records (
  id                       text PRIMARY KEY DEFAULT 'fnrh_' || replace(gen_random_uuid()::text, '-', ''),
  property_id              text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reservation_id           text NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  hotel_guest_id           text REFERENCES hotel_guests(id) ON DELETE SET NULL,
  is_primary               boolean NOT NULL DEFAULT false,
  -- Dados pessoais (domínios FNRH v2)
  full_name                text NOT NULL,
  social_name              text,
  document_type            text CHECK (document_type IN ('CPF', 'PASSAPORTE')),
  document_number          text,
  nationality              text DEFAULT 'BR' CHECK (nationality IS NULL OR nationality ~ '^[A-Z]{2}$'),
  residence_country        text DEFAULT 'BR' CHECK (residence_country IS NULL OR residence_country ~ '^[A-Z]{2}$'),
  birth_date               date,
  gender                   text CHECK (gender IN ('HOMEM', 'MULHER', 'OUTRO', 'NAOINFORMADO')),
  gender_description       text,
  race                     text CHECK (race IN ('AMARELA', 'BRANCA', 'INDIGENA', 'PARDA', 'PRETA', 'NAOINFORMAR')),
  disability               text CHECK (disability IN ('SIM', 'NAO', 'NAOINFORMAR')),
  disability_type          text CHECK (disability_type IN ('FISICA', 'AUDITIVA_SURDEZ', 'VISUAL', 'INTELECTUAL', 'MULTIPLA')),
  email                    text,
  phone                    text,
  -- Endereço de residência
  cep                      text,
  street                   text,
  street_number            text,
  complement               text,
  neighborhood             text,
  city_ibge                integer,
  city_name                text,
  state                    text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),
  -- Responsável (menor de 18)
  guardian_name            text,
  guardian_document_type   text CHECK (guardian_document_type IN ('CPF', 'PASSAPORTE')),
  guardian_document_number text,
  -- Dados da ficha
  travel_purpose           text CHECK (travel_purpose IN ('COMPRAS', 'CONGRESSO_FEIRA', 'ESTUDOS_CURSOS', 'LAZER_FERIAS',
                                                          'NEGOCIOS', 'PARENTES_AMIGOS', 'RELIGIAO', 'SAUDE')),
  transport                text CHECK (transport IN ('ONIBUS', 'AUTOMOVEL', 'AVIAO', 'MOTO', 'NAVIO_BARCO', 'PE', 'TREM', 'BICICLETA')),
  -- Envio
  status                   text NOT NULL DEFAULT 'incomplete'
                           CHECK (status IN ('incomplete', 'ready', 'sent', 'checked_in', 'checked_out', 'error', 'cancelled')),
  missing_fields           text[] NOT NULL DEFAULT '{}',
  sync_mode                text CHECK (sync_mode IN ('api', 'manual', 'simulated')),
  gov_reservation_id       text,
  gov_guest_id             text,
  gov_person_id            text,
  precheckin_link          text,
  sent_at                  timestamptz,
  checked_in_at            timestamptz,
  checked_out_at           timestamptz,
  last_error               text,
  last_sync_at             timestamptz,
  consent_at               timestamptz,
  created_by               text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fnrh_records_reservation ON fnrh_records(reservation_id);
CREATE INDEX IF NOT EXISTS idx_fnrh_records_property_status ON fnrh_records(property_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fnrh_records_primary ON fnrh_records(reservation_id) WHERE is_primary;
CREATE UNIQUE INDEX IF NOT EXISTS idx_fnrh_records_document ON fnrh_records(reservation_id, document_type, document_number)
  WHERE document_number IS NOT NULL;

ALTER TABLE fnrh_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fnrh_records FROM anon, authenticated;
GRANT SELECT ON fnrh_records TO authenticated;
GRANT ALL ON fnrh_records TO service_role;

DROP POLICY IF EXISTS fnrh_records_select ON fnrh_records;
CREATE POLICY fnrh_records_select ON fnrh_records
  FOR SELECT TO authenticated
  USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP TRIGGER IF EXISTS fnrh_records_updated_at ON fnrh_records;
CREATE TRIGGER fnrh_records_updated_at
  BEFORE UPDATE ON fnrh_records
  FOR EACH ROW EXECUTE FUNCTION pms_touch_updated();

COMMENT ON TABLE fnrh_records IS
  '{"domain":"guest","label":"Fichas FNRH","icon":"IdCard","description":"Ficha Nacional de Registro de Hóspedes por hóspede e estadia, com campos obrigatórios da FNRH Digital e status de envio ao Ministério do Turismo."}';

-- Campos obrigatórios faltantes (regras da API FNRH v2 — /hospedagem/registrar)
CREATE OR REPLACE FUNCTION fnrh_missing_fields(r fnrh_records, p_check_in date) RETURNS text[]
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  m text[] := ARRAY[]::text[];
BEGIN
  IF coalesce(trim(r.full_name), '') = '' THEN m := array_append(m, 'full_name'); END IF;
  IF r.document_type IS NULL THEN m := array_append(m, 'document_type'); END IF;
  IF coalesce(r.document_number, '') = '' THEN
    m := array_append(m, 'document_number');
  ELSIF r.document_type = 'CPF' AND r.document_number !~ '^\d{11}$' THEN
    m := array_append(m, 'document_number');
  END IF;
  IF r.birth_date IS NULL THEN m := array_append(m, 'birth_date'); END IF;
  IF r.nationality IS NULL THEN m := array_append(m, 'nationality'); END IF;
  IF r.gender IS NULL THEN m := array_append(m, 'gender'); END IF;
  IF r.gender = 'OUTRO' AND coalesce(trim(r.gender_description), '') = '' THEN m := array_append(m, 'gender_description'); END IF;
  IF r.race IS NULL THEN m := array_append(m, 'race'); END IF;
  IF r.disability IS NULL THEN m := array_append(m, 'disability'); END IF;
  IF r.disability = 'SIM' AND r.disability_type IS NULL THEN m := array_append(m, 'disability_type'); END IF;
  IF coalesce(trim(r.email), '') = '' AND coalesce(trim(r.phone), '') = '' THEN m := array_append(m, 'contact'); END IF;
  IF r.residence_country IS NULL THEN m := array_append(m, 'residence_country'); END IF;
  IF r.residence_country = 'BR' THEN
    IF r.city_ibge IS NULL THEN m := array_append(m, 'city_ibge'); END IF;
    IF r.state IS NULL THEN m := array_append(m, 'state'); END IF;
  END IF;
  IF coalesce(r.cep, '') <> '' THEN
    IF coalesce(trim(r.street), '') = '' THEN m := array_append(m, 'street'); END IF;
    IF coalesce(trim(r.street_number), '') = '' THEN m := array_append(m, 'street_number'); END IF;
    IF coalesce(trim(r.neighborhood), '') = '' THEN m := array_append(m, 'neighborhood'); END IF;
  END IF;
  IF r.travel_purpose IS NULL THEN m := array_append(m, 'travel_purpose'); END IF;
  IF r.transport IS NULL THEN m := array_append(m, 'transport'); END IF;
  IF r.birth_date IS NOT NULL AND r.birth_date > (coalesce(p_check_in, CURRENT_DATE) - interval '18 years')::date THEN
    IF r.guardian_document_type IS NULL OR coalesce(trim(r.guardian_document_number), '') = '' THEN
      m := array_append(m, 'guardian');
    END IF;
  END IF;
  RETURN m;
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 7. Impostos no folio
-- ═════════════════════════════════════════════════════════════════════

-- Calcula (sem gravar) as taxas do folio conforme a configuração do hotel.
CREATE OR REPLACE FUNCTION fiscal_compute_folio_taxes(p_folio_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio     folios%ROWTYPE;
  s           property_fiscal_settings%ROWTYPE;
  w           fiscal_folio_waivers%ROWTYPE;
  v_kinds     text[];
  v_sf_base   numeric := 0;
  v_sf_amount numeric := 0;
  v_nights    integer := 0;
  v_guests    integer := 1;
  v_tt_base   numeric := 0;
  v_tt_units  numeric := 0;
  v_tt_amount numeric := 0;
  v_tt_desc   text;
  v_tt_rate   numeric;
  v_iss_base  numeric := 0;
  v_iss       numeric := 0;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = v_folio.property_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('configured', false);
  END IF;
  SELECT * INTO w FROM fiscal_folio_waivers WHERE folio_id = p_folio_id;

  -- Taxa de serviço
  SELECT coalesce(sum(amount), 0) INTO v_sf_base
    FROM folio_items
   WHERE folio_id = p_folio_id
     AND kind = ANY (s.service_fee_kinds)
     AND coalesce(metadata->>'fiscal_auto', '') <> 'true';
  v_sf_base := greatest(v_sf_base, 0);
  IF s.service_fee_enabled AND NOT coalesce(w.waive_service_fee, false) THEN
    v_sf_amount := round(v_sf_base * s.service_fee_rate / 100, 2);
  END IF;

  -- Diárias efetivamente postadas (estornos excluídos)
  SELECT count(*) INTO v_nights
    FROM folio_items
   WHERE folio_id = p_folio_id AND kind = 'room' AND amount > 0 AND NOT coalesce(voided, false);
  SELECT greatest(coalesce(r.adults, 1) + CASE WHEN s.tourism_tax_children THEN coalesce(r.children, 0) ELSE 0 END, 1)
    INTO v_guests
    FROM reservations r WHERE r.id = v_folio.reservation_id;
  v_guests := coalesce(v_guests, 1);

  IF NOT coalesce(w.waive_tourism_tax, false) AND s.tourism_tax_amount > 0 THEN
    IF s.tourism_tax_mode = 'per_guest_night' THEN
      v_tt_units  := v_nights * v_guests;
      v_tt_amount := round(v_tt_units * s.tourism_tax_amount, 2);
      v_tt_desc   := s.tourism_tax_label || ' · ' || v_nights || ' diária(s) × ' || v_guests || ' hóspede(s)';
    ELSIF s.tourism_tax_mode = 'per_room_night' THEN
      v_tt_units  := v_nights;
      v_tt_amount := round(v_tt_units * s.tourism_tax_amount, 2);
      v_tt_desc   := s.tourism_tax_label || ' · ' || v_nights || ' diária(s)';
    ELSIF s.tourism_tax_mode = 'percent' THEN
      SELECT coalesce(sum(amount), 0) INTO v_tt_base
        FROM folio_items WHERE folio_id = p_folio_id AND kind = 'room';
      v_tt_base   := greatest(v_tt_base, 0);
      v_tt_units  := v_tt_base;
      v_tt_rate   := s.tourism_tax_amount / 100;
      v_tt_amount := round(v_tt_base * s.tourism_tax_amount / 100, 2);
      v_tt_desc   := s.tourism_tax_label || ' ' || fiscal_pct(s.tourism_tax_amount) || '% sobre diárias';
    END IF;
  END IF;

  -- ISS (base = serviços que vão na NFS-e)
  v_kinds := ARRAY['room', 'service', 'laundry', 'extra', 'discount', 'adjustment'];
  IF s.fb_document = 'nfse' THEN v_kinds := v_kinds || ARRAY['food_beverage', 'minibar']; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_iss_base
    FROM folio_items
   WHERE folio_id = p_folio_id
     AND kind = ANY (v_kinds)
     AND coalesce(metadata->>'fiscal_auto', '') <> 'true';
  IF s.service_fee_in_nfse THEN v_iss_base := v_iss_base + v_sf_amount; END IF;
  v_iss_base := greatest(v_iss_base, 0);
  v_iss := round(v_iss_base * s.iss_rate / 100, 2);

  RETURN jsonb_build_object(
    'configured', true,
    'apply_mode', s.apply_mode,
    'tax_regime', s.tax_regime,
    'service_fee', jsonb_build_object(
      'enabled', s.service_fee_enabled,
      'waived', coalesce(w.waive_service_fee, false),
      'rate', s.service_fee_rate,
      'base', v_sf_base,
      'amount', v_sf_amount,
      'description', 'Taxa de serviço ' || fiscal_pct(s.service_fee_rate) || '% (opcional)'
    ),
    'tourism_tax', jsonb_build_object(
      'mode', s.tourism_tax_mode,
      'waived', coalesce(w.waive_tourism_tax, false),
      'unit_amount', s.tourism_tax_amount,
      'rate', v_tt_rate,
      'units', v_tt_units,
      'nights', v_nights,
      'guests', v_guests,
      'amount', v_tt_amount,
      'description', coalesce(v_tt_desc, s.tourism_tax_label)
    ),
    'iss', jsonb_build_object(
      'mode', s.iss_mode,
      'rate', s.iss_rate,
      'base', v_iss_base,
      'amount', v_iss,
      'posted', s.iss_mode = 'added',
      'description', 'ISS ' || fiscal_pct(s.iss_rate) || '%'
    )
  );
END;
$$;

-- Ajusta as linhas automáticas de imposto de um folio ABERTO.
-- Append-only: compara o valor-alvo de cada taxa com a soma das linhas
-- automáticas já lançadas e insere só a diferença (lançamento ou estorno).
-- Nunca faz UPDATE/DELETE em folio_items — compatível com a trava da
-- auditoria noturna (migration 118), que bloqueia edição de dias fechados.
-- Linha automática estornada manualmente (void) = taxa dispensada naquele
-- folio: não é relançada.
-- p_recompute_totals=false → ajusta os totais por delta (seguro dentro de
-- outras RPCs que incrementam total_charges depois do INSERT).
CREATE OR REPLACE FUNCTION fiscal_recalc_folio_taxes(p_folio_id text, p_recompute_totals boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio   folios%ROWTYPE;
  v_calc    jsonb;
  v_kind    text;
  v_target  numeric;
  v_posted  numeric;
  v_voided  boolean;
  v_diff    numeric;
  v_base    numeric;
  v_rate    numeric;
  v_desc    text;
  v_delta   numeric := 0;
  v_charges numeric;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;
  IF v_folio.status <> 'open' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_open');
  END IF;

  v_calc := fiscal_compute_folio_taxes(p_folio_id);
  IF v_calc IS NULL OR NOT coalesce((v_calc->>'configured')::boolean, false) THEN
    RETURN jsonb_build_object('ok', true, 'configured', false, 'delta', 0);
  END IF;

  FOREACH v_kind IN ARRAY ARRAY['service_fee', 'tourism_tax', 'iss'] LOOP
    IF v_kind = 'service_fee' THEN
      v_target := (v_calc->'service_fee'->>'amount')::numeric;
      v_base   := (v_calc->'service_fee'->>'base')::numeric;
      v_rate   := (v_calc->'service_fee'->>'rate')::numeric / 100;
      v_desc   := v_calc->'service_fee'->>'description';
    ELSIF v_kind = 'tourism_tax' THEN
      v_target := (v_calc->'tourism_tax'->>'amount')::numeric;
      v_base   := (v_calc->'tourism_tax'->>'units')::numeric;
      v_rate   := (v_calc->'tourism_tax'->>'rate')::numeric;
      v_desc   := v_calc->'tourism_tax'->>'description';
    ELSE
      v_target := CASE WHEN (v_calc->'iss'->>'posted')::boolean THEN (v_calc->'iss'->>'amount')::numeric ELSE 0 END;
      v_base   := (v_calc->'iss'->>'base')::numeric;
      v_rate   := (v_calc->'iss'->>'rate')::numeric / 100;
      v_desc   := v_calc->'iss'->>'description';
    END IF;
    v_target := coalesce(v_target, 0);

    SELECT coalesce(sum(amount), 0), coalesce(bool_or(coalesce(voided, false)), false)
      INTO v_posted, v_voided
      FROM folio_items
     WHERE folio_id = p_folio_id AND kind = 'tax' AND tax_kind = v_kind
       AND coalesce(metadata->>'fiscal_auto', '') = 'true';

    IF v_voided THEN
      CONTINUE; -- estornada manualmente: respeita a decisão
    END IF;

    v_diff := round(v_target - v_posted, 2);
    IF v_diff <> 0 THEN
      INSERT INTO folio_items (
        id, folio_id, property_id, kind, posted_at, description,
        quantity, unit_price, amount, tax_amount, tax_rate, tax_kind, tax_base,
        fiscal_status, metadata
      ) VALUES (
        'fi-ftx-' || replace(gen_random_uuid()::text, '-', ''), p_folio_id, v_folio.property_id, 'tax', now(),
        v_desc || CASE WHEN v_posted = 0 THEN ''
                       WHEN v_diff > 0 THEN ' · ajuste'
                       ELSE ' · estorno' END,
        1, v_diff, v_diff, v_diff, v_rate, v_kind, v_base,
        'not_applicable',
        jsonb_build_object('fiscal_auto', true, 'computed_at', now(), 'target', v_target)
      );
      v_delta := v_delta + v_diff;
    END IF;
  END LOOP;

  IF p_recompute_totals THEN
    SELECT coalesce(sum(amount), 0) INTO v_charges
      FROM folio_items WHERE folio_id = p_folio_id AND kind NOT IN ('payment', 'refund');
    UPDATE folios
       SET total_charges = v_charges, balance = v_charges - total_payments, updated_at = now()
     WHERE id = p_folio_id;
  ELSIF v_delta <> 0 THEN
    UPDATE folios
       SET total_charges = total_charges + v_delta, balance = balance + v_delta, updated_at = now()
     WHERE id = p_folio_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'configured', true, 'delta', v_delta, 'taxes', v_calc);
END;
$$;

-- Trigger: modo on_post — cada lançamento tributável recalcula as taxas.
CREATE OR REPLACE FUNCTION fiscal_folio_items_auto_tax() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_mode   text;
  v_status text;
BEGIN
  IF NEW.kind IN ('tax', 'payment', 'refund') THEN RETURN NULL; END IF;
  IF coalesce(NEW.metadata->>'fiscal_auto', '') = 'true' THEN RETURN NULL; END IF;
  SELECT apply_mode INTO v_mode FROM property_fiscal_settings WHERE property_id = NEW.property_id;
  IF v_mode IS DISTINCT FROM 'on_post' THEN RETURN NULL; END IF;
  SELECT status INTO v_status FROM folios WHERE id = NEW.folio_id;
  IF v_status IS DISTINCT FROM 'open' THEN RETURN NULL; END IF;
  PERFORM fiscal_recalc_folio_taxes(NEW.folio_id, false);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_fiscal_folio_items_auto_tax ON folio_items;
CREATE TRIGGER trg_fiscal_folio_items_auto_tax
  AFTER INSERT ON folio_items
  FOR EACH ROW EXECUTE FUNCTION fiscal_folio_items_auto_tax();

-- Trigger de proteção (só hotéis em on_post): quando o NAVEGADOR grava
-- total_charges direto (padrão antigo, calculado no cliente), o total é
-- recalculado a partir dos itens — senão a taxa automática somada pelo
-- trigger acima seria sobrescrita. RPCs SECURITY DEFINER não passam aqui
-- (current_user é o dono da função).
CREATE OR REPLACE FUNCTION fiscal_folios_guard_totals() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_mode    text;
  v_charges numeric;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF NEW.total_charges IS NOT DISTINCT FROM OLD.total_charges THEN RETURN NEW; END IF;
  SELECT apply_mode INTO v_mode FROM property_fiscal_settings WHERE property_id = NEW.property_id;
  IF v_mode IS DISTINCT FROM 'on_post' THEN RETURN NEW; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_charges
    FROM folio_items WHERE folio_id = NEW.id AND kind NOT IN ('payment', 'refund');
  NEW.total_charges := v_charges;
  NEW.balance := v_charges - NEW.total_payments;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fiscal_folios_guard_totals ON folios;
CREATE TRIGGER trg_fiscal_folios_guard_totals
  BEFORE UPDATE ON folios
  FOR EACH ROW EXECUTE FUNCTION fiscal_folios_guard_totals();

-- Prévia: calculado × lançado
CREATE OR REPLACE FUNCTION fiscal_folio_tax_preview(p_folio_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio folios%ROWTYPE;
  v_posted jsonb;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;
  PERFORM fiscal_require_role(v_folio.property_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'tax_kind', tax_kind, 'description', description, 'amount', amount,
           'base', tax_base, 'voided', coalesce(voided, false), 'auto', coalesce(metadata->>'fiscal_auto', '') = 'true'
         ) ORDER BY posted_at), '[]'::jsonb)
    INTO v_posted
    FROM folio_items WHERE folio_id = p_folio_id AND kind = 'tax';

  RETURN jsonb_build_object(
    'ok', true,
    'folio', jsonb_build_object('id', v_folio.id, 'status', v_folio.status, 'total_charges', v_folio.total_charges,
                                'total_payments', v_folio.total_payments, 'balance', v_folio.balance),
    'computed', fiscal_compute_folio_taxes(p_folio_id),
    'posted', v_posted
  );
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_apply_folio_taxes(p_folio_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio folios%ROWTYPE;
  v_res   jsonb;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;
  PERFORM fiscal_require_role(v_folio.property_id, ARRAY['owner', 'manager']);
  IF v_folio.status <> 'open' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_open', 'message', 'Folio fechado não recebe novos lançamentos.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM property_fiscal_settings WHERE property_id = v_folio.property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fiscal_not_configured', 'message', 'Configure os impostos em Fiscal.');
  END IF;
  v_res := fiscal_recalc_folio_taxes(p_folio_id, true);
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('folio.charge_posted', 'finance-intel', v_folio.property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'folio', p_folio_id, jsonb_build_object('kind', 'tax', 'delta', v_res->'delta', 'source', 'fiscal_apply'));

  RETURN jsonb_build_object('ok', true, 'delta', v_res->'delta', 'taxes', v_res->'taxes',
                            'total_charges', v_folio.total_charges, 'balance', v_folio.balance);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_close_folio(p_folio_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio   folios%ROWTYPE;
  v_mode    text;
  v_res     jsonb;
  v_charges numeric;
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;
  PERFORM fiscal_require_role(v_folio.property_id, ARRAY['owner', 'manager']);
  IF v_folio.status <> 'open' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_open', 'message', 'Este folio já está fechado.');
  END IF;

  SELECT apply_mode INTO v_mode FROM property_fiscal_settings WHERE property_id = v_folio.property_id;
  IF v_mode IS NOT NULL AND v_mode <> 'manual' THEN
    v_res := fiscal_recalc_folio_taxes(p_folio_id, true);
  ELSE
    SELECT coalesce(sum(amount), 0) INTO v_charges
      FROM folio_items WHERE folio_id = p_folio_id AND kind NOT IN ('payment', 'refund');
    UPDATE folios SET total_charges = v_charges, balance = v_charges - total_payments WHERE id = p_folio_id;
  END IF;

  UPDATE folios SET status = 'closed', closed_at = now(), updated_at = now()
   WHERE id = p_folio_id
  RETURNING * INTO v_folio;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('folio.closed', 'finance-intel', v_folio.property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'folio', p_folio_id, jsonb_build_object('totalCharges', v_folio.total_charges, 'balance', v_folio.balance,
                                                  'taxesApplied', v_res IS NOT NULL));

  RETURN jsonb_build_object('ok', true, 'folio_id', p_folio_id, 'status', v_folio.status,
                            'total_charges', v_folio.total_charges, 'total_payments', v_folio.total_payments,
                            'balance', v_folio.balance, 'taxes', v_res->'taxes');
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_folio_waive(p_folio_id text, p_tax_kind text, p_waive boolean, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio folios%ROWTYPE;
BEGIN
  IF p_tax_kind NOT IN ('service_fee', 'tourism_tax') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_tax_kind');
  END IF;
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found');
  END IF;
  PERFORM fiscal_require_role(v_folio.property_id, ARRAY['owner', 'manager']);
  IF v_folio.status <> 'open' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_open', 'message', 'Folio fechado não pode ser alterado.');
  END IF;

  INSERT INTO fiscal_folio_waivers (folio_id, property_id, waive_service_fee, waive_tourism_tax, reason, updated_by)
  VALUES (p_folio_id, v_folio.property_id,
          p_tax_kind = 'service_fee' AND p_waive, p_tax_kind = 'tourism_tax' AND p_waive,
          nullif(trim(coalesce(p_reason, '')), ''), pms_current_profile_id())
  ON CONFLICT (folio_id) DO UPDATE SET
    waive_service_fee = CASE WHEN p_tax_kind = 'service_fee' THEN p_waive ELSE fiscal_folio_waivers.waive_service_fee END,
    waive_tourism_tax = CASE WHEN p_tax_kind = 'tourism_tax' THEN p_waive ELSE fiscal_folio_waivers.waive_tourism_tax END,
    reason            = coalesce(nullif(trim(coalesce(p_reason, '')), ''), fiscal_folio_waivers.reason),
    updated_by        = pms_current_profile_id(),
    updated_at        = now();

  PERFORM fiscal_recalc_folio_taxes(p_folio_id, true);
  RETURN fiscal_folio_tax_preview(p_folio_id);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_recalc_open_folios(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r record;
  v_count integer := 0;
BEGIN
  PERFORM fiscal_require_role(p_property_id, ARRAY['owner', 'manager']);
  FOR r IN SELECT id FROM folios WHERE property_id = p_property_id AND status = 'open' LOOP
    PERFORM fiscal_recalc_folio_taxes(r.id, true);
    v_count := v_count + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'folios', v_count);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 8. Configuração tributária
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fiscal_settings_get(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_settings jsonb;
  v_integration jsonb;
  v_fnrh jsonb;
  v_hotel jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);

  SELECT to_jsonb(s) - 'updated_by' INTO v_settings FROM property_fiscal_settings s WHERE s.property_id = p_property_id;

  SELECT jsonb_build_object(
           'provider', i.provider, 'mode', i.mode, 'status', i.status, 'config', i.config,
           'has_credentials', i.secrets <> '{}'::jsonb AND i.status <> 'disconnected',
           'last_error', i.last_error, 'last_check_at', i.last_check_at)
    INTO v_integration
    FROM property_integrations i WHERE i.property_id = p_property_id AND i.kind = 'fiscal';

  SELECT jsonb_build_object(
           'mode', f.mode, 'status', f.status, 'cpf_solicitante', f.cpf_solicitante,
           'auto_send_on_checkin', f.auto_send_on_checkin,
           'has_credentials', coalesce(f.secrets ->> 'usuario', '') <> '' AND coalesce(f.secrets ->> 'senha', '') <> '',
           'last_check_at', f.last_check_at, 'last_error', f.last_error)
    INTO v_fnrh
    FROM property_fnrh_settings f WHERE f.property_id = p_property_id;

  SELECT jsonb_build_object('legal_name', h.legal_name, 'trade_name', h.trade_name, 'cnpj', h.cnpj,
                            'tax_regime', h.tax_regime, 'municipio_ibge', h.nfse_municipality_code,
                            'cadastur_code', h.cadastur_code)
    INTO v_hotel
    FROM hotels h WHERE h.property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'configured', v_settings IS NOT NULL,
    'settings', v_settings,
    'integration', v_integration,
    'fnrh', v_fnrh,
    'hotel', v_hotel,
    'property_name', (SELECT name FROM properties WHERE id = p_property_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_settings_save(p_property_id text, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'legal_name', 'trade_name', 'cnpj', 'inscricao_municipal', 'inscricao_estadual', 'municipio_ibge', 'uf', 'address',
    'tax_regime', 'regime_especial_tributacao', 'simples_effective_rate', 'pis_rate', 'cofins_rate',
    'iss_rate', 'iss_mode', 'iss_retained_pj', 'service_list_item', 'municipal_tax_code', 'cnae', 'nbs_code',
    'nfse_series', 'fb_document', 'service_fee_enabled', 'service_fee_rate', 'service_fee_kinds', 'service_fee_in_nfse',
    'tourism_tax_mode', 'tourism_tax_amount', 'tourism_tax_label', 'tourism_tax_children', 'apply_mode',
    'nfce_enabled', 'nfce_series', 'nfce_cfop', 'nfce_icms_cst', 'nfce_icms_rate', 'nfce_ncm_map',
    'nfce_include_service_charge'
  ];
  v_clean  jsonb;
  v_cur    jsonb;
  r        property_fiscal_settings%ROWTYPE;
  v_cnpj   text;
BEGIN
  PERFORM fiscal_require_role(p_property_id, ARRAY['owner', 'manager']);

  SELECT coalesce(jsonb_object_agg(key, CASE WHEN jsonb_typeof(value) = 'string' AND trim(value #>> '{}') = '' THEN 'null'::jsonb ELSE value END), '{}'::jsonb)
    INTO v_clean
    FROM jsonb_each(coalesce(p_settings, '{}'::jsonb))
   WHERE key = ANY (v_allowed);

  INSERT INTO property_fiscal_settings (property_id) VALUES (p_property_id) ON CONFLICT (property_id) DO NOTHING;
  SELECT to_jsonb(s) INTO v_cur FROM property_fiscal_settings s WHERE s.property_id = p_property_id;
  r := jsonb_populate_record(NULL::property_fiscal_settings, v_cur || v_clean);

  -- Campos NOT NULL não podem ficar nulos: volta ao valor atual.
  r.tax_regime        := coalesce(r.tax_regime, v_cur->>'tax_regime');
  r.iss_mode          := coalesce(r.iss_mode, v_cur->>'iss_mode');
  r.service_list_item := coalesce(r.service_list_item, v_cur->>'service_list_item');
  r.nfse_series       := coalesce(r.nfse_series, v_cur->>'nfse_series');
  r.nfce_series       := coalesce(r.nfce_series, v_cur->>'nfce_series');
  r.nfce_cfop         := coalesce(r.nfce_cfop, v_cur->>'nfce_cfop');
  r.nfce_icms_cst     := coalesce(r.nfce_icms_cst, v_cur->>'nfce_icms_cst');
  r.fb_document       := coalesce(r.fb_document, v_cur->>'fb_document');
  r.tourism_tax_mode  := coalesce(r.tourism_tax_mode, v_cur->>'tourism_tax_mode');
  r.tourism_tax_label := coalesce(r.tourism_tax_label, 'Taxa de turismo');
  r.apply_mode        := coalesce(r.apply_mode, v_cur->>'apply_mode');
  r.address           := coalesce(r.address, '{}'::jsonb);
  r.nfce_ncm_map      := coalesce(r.nfce_ncm_map, (v_cur->'nfce_ncm_map'));
  r.service_fee_kinds := coalesce(r.service_fee_kinds, ARRAY['room', 'extra', 'service', 'laundry', 'minibar']);

  v_cnpj := nullif(regexp_replace(coalesce(r.cnpj, ''), '\D', '', 'g'), '');
  IF v_cnpj IS NOT NULL AND length(v_cnpj) <> 14 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_cnpj', 'message', 'CNPJ precisa ter 14 dígitos.');
  END IF;
  IF r.municipio_ibge IS NOT NULL AND r.municipio_ibge !~ '^\d{7}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_municipio', 'message', 'Código IBGE do município tem 7 dígitos.');
  END IF;
  IF r.uf IS NOT NULL AND upper(r.uf) !~ '^[A-Z]{2}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_uf', 'message', 'UF tem 2 letras.');
  END IF;
  IF coalesce(r.iss_rate, 0) < 0 OR coalesce(r.iss_rate, 0) > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_iss', 'message', 'Alíquota de ISS vai de 0% a 5% (LC 116).');
  END IF;
  IF coalesce(r.service_fee_rate, 0) < 0 OR coalesce(r.service_fee_rate, 0) > 20 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_service_fee', 'message', 'Taxa de serviço vai de 0% a 20%.');
  END IF;
  IF r.cnae IS NOT NULL AND regexp_replace(r.cnae, '\D', '', 'g') !~ '^\d{7}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_cnae', 'message', 'CNAE tem 7 dígitos.');
  END IF;

  BEGIN
    UPDATE property_fiscal_settings SET
      legal_name                  = r.legal_name,
      trade_name                  = r.trade_name,
      cnpj                        = v_cnpj,
      inscricao_municipal         = r.inscricao_municipal,
      inscricao_estadual          = r.inscricao_estadual,
      municipio_ibge              = r.municipio_ibge,
      uf                          = upper(r.uf),
      address                     = r.address,
      tax_regime                  = r.tax_regime,
      regime_especial_tributacao  = r.regime_especial_tributacao,
      simples_effective_rate      = coalesce(r.simples_effective_rate, 0),
      pis_rate                    = coalesce(r.pis_rate, 0.65),
      cofins_rate                 = coalesce(r.cofins_rate, 3),
      iss_rate                    = coalesce(r.iss_rate, 5),
      iss_mode                    = r.iss_mode,
      iss_retained_pj             = coalesce(r.iss_retained_pj, false),
      service_list_item           = r.service_list_item,
      municipal_tax_code          = r.municipal_tax_code,
      cnae                        = nullif(regexp_replace(coalesce(r.cnae, ''), '\D', '', 'g'), ''),
      nbs_code                    = r.nbs_code,
      nfse_series                 = r.nfse_series,
      fb_document                 = r.fb_document,
      service_fee_enabled         = coalesce(r.service_fee_enabled, false),
      service_fee_rate            = coalesce(r.service_fee_rate, 10),
      service_fee_kinds           = r.service_fee_kinds,
      service_fee_in_nfse         = coalesce(r.service_fee_in_nfse, false),
      tourism_tax_mode            = r.tourism_tax_mode,
      tourism_tax_amount          = coalesce(r.tourism_tax_amount, 0),
      tourism_tax_label           = r.tourism_tax_label,
      tourism_tax_children        = coalesce(r.tourism_tax_children, false),
      apply_mode                  = r.apply_mode,
      nfce_enabled                = coalesce(r.nfce_enabled, true),
      nfce_series                 = r.nfce_series,
      nfce_cfop                   = r.nfce_cfop,
      nfce_icms_cst               = r.nfce_icms_cst,
      nfce_icms_rate              = coalesce(r.nfce_icms_rate, 0),
      nfce_ncm_map                = r.nfce_ncm_map,
      nfce_include_service_charge = coalesce(r.nfce_include_service_charge, false),
      updated_by                  = pms_current_profile_id(),
      updated_at                  = now()
    WHERE property_id = p_property_id;
  EXCEPTION WHEN check_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Algum valor está fora do permitido.');
  END;

  -- Mantém hotels (028) coerente, quando existir.
  UPDATE hotels SET
    tax_regime             = r.tax_regime,
    cnpj                   = coalesce(v_cnpj, cnpj),
    nfse_municipality_code = coalesce(r.municipio_ibge, nfse_municipality_code)
  WHERE property_id = p_property_id;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('fiscal.settings_updated', 'finance-intel', p_property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'property', p_property_id, jsonb_build_object('keys', (SELECT jsonb_agg(k) FROM jsonb_object_keys(v_clean) k)));

  RETURN fiscal_settings_get(p_property_id);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 9. Preparação de notas
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fiscal_invoice_prepare_from_folio(
  p_folio_id       text,
  p_customer       jsonb DEFAULT '{}'::jsonb,
  p_require_closed boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folio     folios%ROWTYPE;
  v_res       reservations%ROWTYPE;
  v_guest     hotel_guests%ROWTYPE;
  s           property_fiscal_settings%ROWTYPE;
  v_has_s     boolean;
  v_kinds     text[];
  v_items     jsonb;
  v_service   numeric;
  v_iss_rate  numeric;
  v_iss       numeric;
  v_existing  text;
  v_inv_id    text;
  v_name      text;
  v_doc_type  text;
  v_doc       text;
  v_email     text;
  v_phone     text;
  v_addr      jsonb;
  v_lines     text;
  v_desc      text;
  v_room      text;
  v_env       text;
  v_retained  boolean := false;
  v_use_guest boolean := true;
  v_customer  jsonb := coalesce(p_customer, '{}'::jsonb);
BEGIN
  SELECT * INTO v_folio FROM folios WHERE id = p_folio_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_found', 'message', 'Folio não encontrado.');
  END IF;
  PERFORM fiscal_require_role(v_folio.property_id);

  IF v_folio.status = 'voided' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_voided', 'message', 'Folio anulado.');
  END IF;
  IF p_require_closed AND v_folio.status NOT IN ('closed', 'settled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'folio_not_closed', 'message', 'Feche o folio antes de emitir a NFS-e.');
  END IF;

  SELECT id INTO v_existing FROM fiscal_invoices
   WHERE folio_id = p_folio_id AND doc_type = 'nfse' AND status IN ('queued', 'issued')
   LIMIT 1;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_already_exists', 'invoice_id', v_existing,
                              'message', 'Este folio já tem NFS-e ativa.');
  END IF;

  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = v_folio.property_id;
  v_has_s := FOUND;
  v_kinds := ARRAY['room', 'service', 'laundry', 'extra', 'discount', 'adjustment'];
  IF v_has_s AND s.fb_document = 'nfse' THEN v_kinds := v_kinds || ARRAY['food_beverage', 'minibar']; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'folio_item_id', fi.id, 'kind', fi.kind, 'description', fi.description,
           'quantity', fi.quantity, 'unit_price', fi.unit_price, 'total', fi.amount
         ) ORDER BY fi.posted_at, fi.id), '[]'::jsonb),
         coalesce(sum(fi.amount), 0)
    INTO v_items, v_service
    FROM folio_items fi
   WHERE fi.folio_id = p_folio_id
     AND (fi.kind = ANY (v_kinds)
          OR (v_has_s AND s.service_fee_in_nfse AND fi.kind = 'tax' AND fi.tax_kind = 'service_fee'))
     AND NOT coalesce(fi.voided, false)
     AND fi.voids_item_id IS NULL;

  v_service := greatest(round(v_service, 2), 0);
  IF v_service <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nothing_to_invoice', 'message', 'Folio sem serviços para a NFS-e.');
  END IF;
  v_iss_rate := CASE WHEN v_has_s THEN s.iss_rate ELSE 5 END;
  v_iss := round(v_service * v_iss_rate / 100, 2);

  SELECT * INTO v_res FROM reservations WHERE id = v_folio.reservation_id;
  SELECT * INTO v_guest FROM hotel_guests WHERE id = coalesce(v_folio.primary_guest_id, v_res.primary_guest_id);

  -- Tomador informado explicitamente (empresa, outro pagante) não herda dados do hóspede.
  v_use_guest := nullif(trim(coalesce(v_customer->>'name', '')), '') IS NULL
             AND nullif(trim(coalesce(v_customer->>'doc_number', '')), '') IS NULL;
  v_name := coalesce(nullif(trim(v_customer->>'name'), ''), v_guest.full_name);
  v_doc_type := lower(coalesce(nullif(trim(v_customer->>'doc_type'), ''), CASE WHEN v_use_guest THEN v_guest.document_type END, ''));
  v_doc_type := CASE WHEN v_doc_type IN ('cpf', 'cnpj') THEN v_doc_type
                     WHEN v_doc_type IN ('foreign', 'passport', 'foreign_id') THEN 'foreign'
                     ELSE NULL END;
  v_doc := coalesce(nullif(trim(v_customer->>'doc_number'), ''),
                    CASE WHEN v_use_guest AND v_guest.document_type IN ('cpf', 'cnpj', 'passport', 'foreign_id')
                         THEN v_guest.document_number END);
  IF v_doc_type IN ('cpf', 'cnpj') THEN v_doc := regexp_replace(coalesce(v_doc, ''), '\D', '', 'g'); END IF;
  v_doc := nullif(trim(coalesce(v_doc, '')), '');
  IF v_doc IS NULL THEN v_doc_type := NULL; END IF;
  IF v_doc_type = 'cpf' AND length(v_doc) <> 11 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document', 'message', 'CPF precisa ter 11 dígitos.');
  END IF;
  IF v_doc_type = 'cnpj' AND length(v_doc) <> 14 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document', 'message', 'CNPJ precisa ter 14 dígitos.');
  END IF;
  IF v_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'customer_required', 'message', 'Informe o tomador da nota.');
  END IF;

  v_email := coalesce(nullif(trim(v_customer->>'email'), ''), CASE WHEN v_use_guest THEN v_guest.email END);
  v_phone := coalesce(nullif(trim(v_customer->>'phone'), ''), CASE WHEN v_use_guest THEN v_guest.phone END);
  v_addr := CASE WHEN jsonb_typeof(v_customer->'address') = 'object' THEN v_customer->'address'
                 WHEN NOT v_use_guest THEN NULL
                 ELSE jsonb_strip_nulls(jsonb_build_object(
                        'logradouro', v_guest.address_line1, 'complemento', v_guest.address_line2,
                        'cidade', v_guest.city, 'uf', v_guest.state, 'cep', v_guest.zip_code)) END;

  v_retained := v_has_s AND s.iss_retained_pj AND v_doc_type = 'cnpj';
  IF v_customer ? 'iss_retained' AND jsonb_typeof(v_customer->'iss_retained') = 'boolean' THEN
    v_retained := (v_customer->>'iss_retained')::boolean;
  END IF;

  SELECT ro.number INTO v_room
    FROM reservation_items ri JOIN rooms ro ON ro.id = ri.room_id
   WHERE ri.reservation_id = v_res.id
   ORDER BY ri.created_at LIMIT 1;

  SELECT string_agg(label || ': ' || fiscal_brl(total), ' | ' ORDER BY ord)
    INTO v_lines
    FROM (
      SELECT CASE x.kind
               WHEN 'room' THEN 'Diárias (' || count(*) FILTER (WHERE x.total > 0) || ')'
               WHEN 'service' THEN 'Serviços'
               WHEN 'laundry' THEN 'Lavanderia'
               WHEN 'extra' THEN 'Extras'
               WHEN 'food_beverage' THEN 'Alimentos e bebidas'
               WHEN 'minibar' THEN 'Frigobar'
               WHEN 'discount' THEN 'Descontos'
               WHEN 'adjustment' THEN 'Ajustes'
               WHEN 'tax' THEN 'Taxa de serviço'
               ELSE x.kind END AS label,
             sum(x.total) AS total,
             coalesce(array_position(ARRAY['room', 'service', 'laundry', 'extra', 'food_beverage', 'minibar', 'tax', 'adjustment', 'discount'], x.kind), 99) AS ord
        FROM jsonb_to_recordset(v_items) AS x(kind text, total numeric)
       GROUP BY x.kind
    ) t;

  v_desc := 'Serviços de hospedagem'
         || coalesce(' · Reserva ' || v_res.confirmation_code, '')
         || coalesce(' · Quarto ' || v_room, '')
         || coalesce(' · ' || to_char(v_res.check_in_date, 'DD/MM/YYYY') || ' a ' || to_char(v_res.check_out_date, 'DD/MM/YYYY'), '')
         || ' | ' || coalesce(v_lines, '')
         || ' | Item LC 116: ' || coalesce(s.service_list_item, '09.01')
         || ' · ISS ' || fiscal_pct(v_iss_rate) || '%: ' || fiscal_brl(v_iss)
         || CASE WHEN v_retained THEN ' (retido pelo tomador)' ELSE '' END;
  IF nullif(trim(coalesce(v_customer->>'notes', '')), '') IS NOT NULL THEN
    v_desc := v_desc || ' | ' || trim(v_customer->>'notes');
  END IF;

  SELECT mode INTO v_env FROM property_integrations WHERE property_id = v_folio.property_id AND kind = 'fiscal';

  v_inv_id := 'inv_' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO fiscal_invoices (
    id, property_id, folio_id, reservation_id, doc_type,
    customer_name, customer_doc_type, customer_doc_number, customer_email, customer_phone, customer_address,
    items, total_amount, service_amount, iss_rate, iss_amount, iss_retained, description,
    status, provider_status, environment, provider_ref, nf_series, tax_breakdown, created_by
  ) VALUES (
    v_inv_id, v_folio.property_id, p_folio_id, v_folio.reservation_id, 'nfse',
    v_name, v_doc_type, v_doc, v_email, v_phone, v_addr,
    v_items, v_service, v_service, v_iss_rate, v_iss, v_retained, v_desc,
    'queued', 'draft', coalesce(v_env, 'sandbox'), v_inv_id, CASE WHEN v_has_s THEN s.nfse_series ELSE '1' END,
    jsonb_build_object('service_amount', v_service, 'iss_rate', v_iss_rate, 'iss_amount', v_iss,
                       'tax_regime', s.tax_regime, 'service_list_item', coalesce(s.service_list_item, '09.01'),
                       'cnae', s.cnae, 'iss_retained', v_retained),
    pms_current_profile_id()
  );

  INSERT INTO fiscal_invoice_events (invoice_id, property_id, kind, message, actor_id)
  VALUES (v_inv_id, v_folio.property_id, 'queued',
          'NFS-e preparada a partir do folio ' || p_folio_id || ' · ' || fiscal_brl(v_service), pms_current_profile_id());

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('fiscal.invoice_queued', 'finance-intel', v_folio.property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'fiscal_invoice', v_inv_id, jsonb_build_object('docType', 'nfse', 'folioId', p_folio_id, 'total', v_service));

  RETURN jsonb_build_object('ok', true, 'invoice_id', v_inv_id, 'doc_type', 'nfse',
                            'total', v_service, 'service_amount', v_service, 'iss_amount', v_iss);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_invoice_prepare_from_fb_order(p_order_id text, p_customer jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order     fb_orders%ROWTYPE;
  s           property_fiscal_settings%ROWTYPE;
  v_has_s     boolean;
  v_existing  text;
  v_items     jsonb;
  v_subtotal  numeric;
  v_total     numeric;
  v_service   numeric := 0;
  v_pay       jsonb;
  v_pay_total numeric;
  v_outlet    text;
  v_inv_id    text;
  v_doc       text;
  v_doc_type  text;
  v_env       text;
  v_customer  jsonb := coalesce(p_customer, '{}'::jsonb);
BEGIN
  SELECT * INTO v_order FROM fb_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found', 'message', 'Comanda não encontrada.');
  END IF;
  PERFORM fiscal_require_role(v_order.property_id);
  IF v_order.status <> 'closed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_closed', 'message', 'Feche a comanda antes de emitir a NFC-e.');
  END IF;

  SELECT id INTO v_existing FROM fiscal_invoices
   WHERE fb_order_id = p_order_id AND doc_type = 'nfce' AND status IN ('queued', 'issued') LIMIT 1;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_already_exists', 'invoice_id', v_existing,
                              'message', 'Esta comanda já tem NFC-e ativa.');
  END IF;

  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = v_order.property_id;
  v_has_s := FOUND;
  IF v_has_s AND NOT s.nfce_enabled THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nfce_disabled', 'message', 'NFC-e desativada na configuração fiscal.');
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'code', oi.menu_item_id,
           'description', oi.item_name,
           'quantity', oi.quantity,
           'unit_price', oi.unit_price,
           'total', oi.line_total,
           'category', coalesce(c.kind, 'other'),
           'ncm', coalesce(s.nfce_ncm_map ->> coalesce(c.kind, 'other'), s.nfce_ncm_map ->> 'other', '21069090'),
           'cfop', coalesce(s.nfce_cfop, '5102')
         ) ORDER BY oi.added_at, oi.id), '[]'::jsonb),
         coalesce(sum(oi.line_total), 0)
    INTO v_items, v_subtotal
    FROM fb_order_items oi
    LEFT JOIN fb_menu_items mi ON mi.id = oi.menu_item_id
    LEFT JOIN fb_categories c ON c.id = mi.category_id
   WHERE oi.order_id = p_order_id AND oi.status <> 'cancelled';

  IF v_subtotal <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nothing_to_invoice', 'message', 'Comanda sem itens.');
  END IF;

  IF v_has_s AND s.nfce_include_service_charge THEN v_service := coalesce(v_order.service_charge, 0); END IF;
  v_total := round(v_subtotal - coalesce(v_order.discount, 0) + v_service, 2);

  SELECT coalesce(jsonb_agg(jsonb_build_object('method', method, 'amount', amount) ORDER BY paid_at), '[]'::jsonb),
         coalesce(sum(amount), 0)
    INTO v_pay, v_pay_total
    FROM fb_order_payments WHERE order_id = p_order_id;
  IF v_pay_total = 0 THEN
    v_pay := jsonb_build_array(jsonb_build_object('method', coalesce(v_order.payment_method, 'cash'), 'amount', v_total));
  END IF;

  v_doc := regexp_replace(coalesce(v_customer->>'doc_number', ''), '\D', '', 'g');
  v_doc_type := CASE length(v_doc) WHEN 11 THEN 'cpf' WHEN 14 THEN 'cnpj' ELSE NULL END;
  IF v_doc <> '' AND v_doc_type IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document', 'message', 'CPF tem 11 dígitos; CNPJ, 14.');
  END IF;

  SELECT name INTO v_outlet FROM fb_outlets WHERE id = v_order.outlet_id;
  SELECT mode INTO v_env FROM property_integrations WHERE property_id = v_order.property_id AND kind = 'fiscal';

  v_inv_id := 'inv_' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO fiscal_invoices (
    id, property_id, fb_order_id, reservation_id, doc_type,
    customer_name, customer_doc_type, customer_doc_number, customer_email,
    items, total_amount, description, status, provider_status, environment, provider_ref, nf_series,
    tax_breakdown, created_by
  ) VALUES (
    v_inv_id, v_order.property_id, p_order_id, v_order.reservation_id, 'nfce',
    coalesce(nullif(trim(v_customer->>'name'), ''), v_order.guest_name, 'Consumidor final'),
    v_doc_type, nullif(v_doc, ''), nullif(trim(coalesce(v_customer->>'email', '')), ''),
    v_items, v_total,
    'Consumo · ' || coalesce(v_outlet, 'A&B') || ' · Comanda ' || v_order.number,
    'queued', 'draft', coalesce(v_env, 'sandbox'), v_inv_id, CASE WHEN v_has_s THEN s.nfce_series ELSE '1' END,
    jsonb_build_object('subtotal', v_subtotal, 'discount', coalesce(v_order.discount, 0),
                       'service_charge', coalesce(v_order.service_charge, 0), 'service_charge_included', v_service > 0,
                       'payments', v_pay, 'icms_cst', coalesce(s.nfce_icms_cst, '102'),
                       'icms_rate', coalesce(s.nfce_icms_rate, 0), 'outlet', v_outlet),
    pms_current_profile_id()
  );

  INSERT INTO fiscal_invoice_events (invoice_id, property_id, kind, message, actor_id)
  VALUES (v_inv_id, v_order.property_id, 'queued',
          'NFC-e preparada da comanda ' || v_order.number || ' · ' || fiscal_brl(v_total), pms_current_profile_id());

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('fiscal.invoice_queued', 'finance-intel', v_order.property_id, coalesce(pms_current_profile_id(), auth.uid()::text),
          'fiscal_invoice', v_inv_id, jsonb_build_object('docType', 'nfce', 'orderId', p_order_id, 'total', v_total));

  RETURN jsonb_build_object('ok', true, 'invoice_id', v_inv_id, 'doc_type', 'nfce', 'total', v_total);
END;
$$;

-- Usuário autoriza (re)envio de nota em fila ou com erro.
CREATE OR REPLACE FUNCTION fiscal_invoice_authorize_send(p_invoice_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_inv fiscal_invoices%ROWTYPE;
BEGIN
  SELECT * INTO v_inv FROM fiscal_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_not_found');
  END IF;
  PERFORM fiscal_require_role(v_inv.property_id);
  IF v_inv.status NOT IN ('queued', 'error') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status', 'message', 'Só notas em fila ou com erro podem ser enviadas.');
  END IF;
  IF v_inv.provider_status = 'processing' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_processing', 'message', 'A nota já está em processamento.');
  END IF;
  IF v_inv.provider_status = 'sending' AND v_inv.updated_at > now() - interval '2 minutes' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_processing', 'message', 'Envio em andamento.');
  END IF;

  UPDATE fiscal_invoices
     SET status = 'queued', provider_status = 'sending', error_message = NULL, updated_at = now()
   WHERE id = p_invoice_id;

  INSERT INTO fiscal_invoice_events (invoice_id, property_id, kind, message, actor_id)
  VALUES (p_invoice_id, v_inv.property_id, 'send_requested',
          CASE WHEN v_inv.status = 'error' THEN 'Reenvio solicitado' ELSE 'Envio solicitado' END, pms_current_profile_id());

  RETURN jsonb_build_object('ok', true, 'invoice_id', p_invoice_id, 'doc_type', v_inv.doc_type, 'property_id', v_inv.property_id);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_invoice_request_cancel(p_invoice_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_inv    fiscal_invoices%ROWTYPE;
  v_reason text := trim(coalesce(p_reason, ''));
BEGIN
  SELECT * INTO v_inv FROM fiscal_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_not_found');
  END IF;
  PERFORM fiscal_require_role(v_inv.property_id, ARRAY['owner', 'manager']);
  IF v_inv.status <> 'issued' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status', 'message', 'Só notas emitidas podem ser canceladas.');
  END IF;
  IF v_inv.provider_status = 'cancel_processing' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_processing', 'message', 'Cancelamento já em processamento.');
  END IF;
  IF length(v_reason) < 15 OR length(v_reason) > 255 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason', 'message', 'Motivo entre 15 e 255 caracteres.');
  END IF;

  UPDATE fiscal_invoices
     SET cancellation_reason = v_reason, cancel_requested_at = now(), provider_status = 'cancel_requested', updated_at = now()
   WHERE id = p_invoice_id;

  INSERT INTO fiscal_invoice_events (invoice_id, property_id, kind, message, actor_id)
  VALUES (p_invoice_id, v_inv.property_id, 'cancel_requested', v_reason, pms_current_profile_id());

  RETURN jsonb_build_object('ok', true, 'invoice_id', p_invoice_id, 'doc_type', v_inv.doc_type, 'property_id', v_inv.property_id);
END;
$$;

-- Servidor (service role) grava o resultado do provedor.
CREATE OR REPLACE FUNCTION fiscal_invoice_apply_result(
  p_invoice_id text,
  p_patch      jsonb,
  p_event_kind text DEFAULT NULL,
  p_message    text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_inv        fiscal_invoices%ROWTYPE;
  v_old_status text;
  v_new_status text;
  v_fiscal     text;
  v_patch      jsonb := coalesce(p_patch, '{}'::jsonb);
BEGIN
  SELECT * INTO v_inv FROM fiscal_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_not_found');
  END IF;
  v_old_status := v_inv.status;
  v_new_status := coalesce(v_patch->>'status', v_inv.status);

  UPDATE fiscal_invoices SET
    status            = v_new_status,
    provider_status   = coalesce(v_patch->>'provider_status', provider_status),
    provider          = coalesce(v_patch->>'provider', provider),
    environment       = coalesce(v_patch->>'environment', environment),
    simulated         = coalesce((v_patch->>'simulated')::boolean, simulated),
    external_id       = coalesce(v_patch->>'external_id', external_id),
    nf_number         = coalesce(v_patch->>'nf_number', nf_number),
    nf_series         = coalesce(v_patch->>'nf_series', nf_series),
    rps_number        = coalesce(v_patch->>'rps_number', rps_number),
    verification_code = coalesce(v_patch->>'verification_code', verification_code),
    access_key        = coalesce(v_patch->>'access_key', access_key),
    qrcode_url        = coalesce(v_patch->>'qrcode_url', qrcode_url),
    public_url        = coalesce(v_patch->>'public_url', public_url),
    pdf_url           = coalesce(v_patch->>'pdf_url', pdf_url),
    xml_url           = coalesce(v_patch->>'xml_url', xml_url),
    error_message     = CASE WHEN v_patch ? 'error_message' THEN v_patch->>'error_message' ELSE error_message END,
    provider_response = coalesce(v_patch->'provider_response', provider_response),
    issued_at         = CASE WHEN v_new_status = 'issued' AND issued_at IS NULL
                             THEN coalesce((v_patch->>'issued_at')::timestamptz, now()) ELSE issued_at END,
    cancelled_at      = CASE WHEN v_new_status = 'cancelled' AND cancelled_at IS NULL THEN now() ELSE cancelled_at END,
    attempts          = attempts + CASE WHEN coalesce((v_patch->>'count_attempt')::boolean, false) THEN 1 ELSE 0 END,
    last_sync_at      = now(),
    updated_at        = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_inv;

  IF v_inv.folio_id IS NOT NULL AND v_inv.doc_type = 'nfse' AND jsonb_typeof(v_inv.items) = 'array' THEN
    v_fiscal := CASE v_new_status WHEN 'issued' THEN 'accepted' WHEN 'cancelled' THEN 'cancelled'
                                  WHEN 'error' THEN 'rejected' ELSE 'submitted' END;
    UPDATE folio_items
       SET fiscal_status = v_fiscal,
           fiscal_document_ref = CASE WHEN v_new_status IN ('issued', 'cancelled') THEN coalesce(v_inv.nf_number, fiscal_document_ref)
                                      ELSE fiscal_document_ref END
     WHERE id IN (SELECT x->>'folio_item_id' FROM jsonb_array_elements(v_inv.items) x WHERE x ? 'folio_item_id');
  END IF;

  IF p_event_kind IS NOT NULL THEN
    INSERT INTO fiscal_invoice_events (invoice_id, property_id, kind, message, payload)
    VALUES (p_invoice_id, v_inv.property_id, p_event_kind, p_message,
            jsonb_strip_nulls(jsonb_build_object('status', v_new_status, 'provider_status', v_inv.provider_status,
                                                 'nf_number', v_inv.nf_number, 'simulated', v_inv.simulated)));
  END IF;

  IF v_new_status IS DISTINCT FROM v_old_status AND v_new_status IN ('issued', 'cancelled', 'error') THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('fiscal.invoice_' || v_new_status, 'finance-intel', v_inv.property_id, NULL, 'fiscal_invoice', p_invoice_id,
            jsonb_build_object('docType', v_inv.doc_type, 'number', v_inv.nf_number, 'total', v_inv.total_amount,
                               'simulated', v_inv.simulated, 'reason', v_inv.cancellation_reason));
  END IF;

  RETURN jsonb_build_object('ok', true, 'invoice_id', p_invoice_id, 'status', v_inv.status,
                            'provider_status', v_inv.provider_status);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 10. Compatibilidade com RPCs antigos (046/052)
-- ═════════════════════════════════════════════════════════════════════

-- fiscal_queue_from_folio: somava unit_price de pagamentos como receita.
-- Agora delega à preparação nova (só serviços tributáveis).
CREATE OR REPLACE FUNCTION fiscal_queue_from_folio(
  p_folio_id             text,
  p_customer_name        text DEFAULT NULL,
  p_customer_doc_type    text DEFAULT NULL,
  p_customer_doc_number  text DEFAULT NULL,
  p_customer_email       text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := fiscal_invoice_prepare_from_folio(
    p_folio_id,
    jsonb_strip_nulls(jsonb_build_object('name', p_customer_name, 'doc_type', p_customer_doc_type,
                                         'doc_number', p_customer_doc_number, 'email', p_customer_email)),
    false
  );
  IF NOT coalesce((v_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', coalesce(v_res->>'message', v_res->>'error'), 'invoice_id', v_res->'invoice_id');
  END IF;
  RETURN jsonb_build_object('ok', true, 'invoice_id', v_res->>'invoice_id', 'total', v_res->'total');
END;
$$;

-- cancel_fiscal_invoice: cancelava só no banco. Nota autorizada por
-- provedor real precisa ser cancelada no provedor (tela Fiscal / API).
CREATE OR REPLACE FUNCTION cancel_fiscal_invoice(p_invoice_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_inv fiscal_invoices%ROWTYPE;
BEGIN
  SELECT * INTO v_inv FROM fiscal_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_not_found');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_inv.property_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_inv.status NOT IN ('issued', 'queued') THEN
    RAISE EXCEPTION 'Cannot cancel invoice in status %', v_inv.status USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 15 THEN
    RAISE EXCEPTION 'cancel_reason_too_short' USING ERRCODE = '22023';
  END IF;
  IF v_inv.status = 'issued' AND NOT v_inv.simulated AND v_inv.external_id IS NOT NULL
     AND v_inv.provider IN ('focus_nfe', 'plugnotas', 'plug_notas', 'nfe_io') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Cancele pela tela Fiscal: a nota precisa ser cancelada no emissor.');
  END IF;

  UPDATE fiscal_invoices
     SET status = 'cancelled', provider_status = 'cancelled', cancelled_at = now(),
         cancellation_reason = trim(p_reason), updated_at = now()
   WHERE id = p_invoice_id;

  INSERT INTO fiscal_invoice_events (invoice_id, property_id, kind, message, actor_id)
  VALUES (p_invoice_id, v_inv.property_id, 'cancelled', trim(p_reason), pms_current_profile_id());

  IF v_inv.folio_id IS NOT NULL AND jsonb_typeof(v_inv.items) = 'array' THEN
    UPDATE folio_items SET fiscal_status = 'cancelled'
     WHERE id IN (SELECT x->>'folio_item_id' FROM jsonb_array_elements(v_inv.items) x WHERE x ? 'folio_item_id');
  END IF;

  INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
  VALUES ('fiscal.invoice_cancelled', 'platform', v_inv.property_id, auth.uid()::text, 'fiscal_invoice', p_invoice_id,
          jsonb_build_object('previousStatus', v_inv.status, 'reason', trim(p_reason)));

  RETURN jsonb_build_object('ok', true, 'invoice_id', p_invoice_id);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 11. Listas, detalhe e painel
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fiscal_invoice_list(
  p_property_id text,
  p_doc_type    text DEFAULT NULL,
  p_status      text DEFAULT NULL,
  p_month       date DEFAULT NULL,
  p_limit       integer DEFAULT 200
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_start date;
  v_end   date;
BEGIN
  PERFORM fiscal_require_role(p_property_id);
  IF p_month IS NOT NULL THEN
    v_start := date_trunc('month', p_month)::date;
    v_end := (v_start + interval '1 month')::date;
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(row ORDER BY ts DESC)
      FROM (
        SELECT jsonb_build_object(
                 'id', fi.id, 'doc_type', fi.doc_type, 'status', fi.status, 'provider_status', fi.provider_status,
                 'display_status', fiscal_display_status(fi.status, fi.provider_status),
                 'provider', fi.provider, 'environment', fi.environment, 'simulated', fi.simulated,
                 'nf_number', fi.nf_number, 'nf_series', fi.nf_series, 'rps_number', fi.rps_number,
                 'verification_code', fi.verification_code, 'access_key', fi.access_key,
                 'total_amount', fi.total_amount, 'service_amount', fi.service_amount,
                 'iss_rate', fi.iss_rate, 'iss_amount', fi.iss_amount, 'iss_retained', fi.iss_retained,
                 'customer_name', fi.customer_name, 'customer_doc_type', fi.customer_doc_type,
                 'customer_doc_number', fi.customer_doc_number, 'customer_email', fi.customer_email,
                 'folio_id', fi.folio_id, 'fb_order_id', fi.fb_order_id, 'reservation_id', fi.reservation_id,
                 'confirmation_code', r.confirmation_code, 'order_number', o.number,
                 'pdf_url', fi.pdf_url, 'xml_url', fi.xml_url, 'public_url', fi.public_url,
                 'error_message', fi.error_message, 'cancellation_reason', fi.cancellation_reason,
                 'issued_at', fi.issued_at, 'cancelled_at', fi.cancelled_at, 'created_at', fi.created_at,
                 'description', fi.description, 'attempts', fi.attempts
               ) AS row,
               coalesce(fi.issued_at, fi.created_at) AS ts
          FROM fiscal_invoices fi
          LEFT JOIN reservations r ON r.id = fi.reservation_id
          LEFT JOIN fb_orders o ON o.id = fi.fb_order_id
         WHERE fi.property_id = p_property_id
           AND (p_doc_type IS NULL OR fi.doc_type = p_doc_type)
           AND (p_status IS NULL OR fiscal_display_status(fi.status, fi.provider_status) = p_status)
           AND (p_month IS NULL OR (coalesce(fi.issued_at, fi.created_at) AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
                                AND (coalesce(fi.issued_at, fi.created_at) AT TIME ZONE 'America/Sao_Paulo')::date < v_end)
         ORDER BY coalesce(fi.issued_at, fi.created_at) DESC
         LIMIT greatest(coalesce(p_limit, 200), 1)
      ) t
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_invoice_detail(p_invoice_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_inv    fiscal_invoices%ROWTYPE;
  v_events jsonb;
  v_folio  jsonb;
  v_order  jsonb;
  v_res    jsonb;
BEGIN
  SELECT * INTO v_inv FROM fiscal_invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice_not_found');
  END IF;
  PERFORM fiscal_require_role(v_inv.property_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'message', e.message,
                                               'payload', e.payload, 'created_at', e.created_at) ORDER BY e.created_at), '[]'::jsonb)
    INTO v_events FROM fiscal_invoice_events e WHERE e.invoice_id = p_invoice_id;

  IF v_inv.folio_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', f.id, 'status', f.status, 'total_charges', f.total_charges,
                              'total_payments', f.total_payments, 'balance', f.balance, 'closed_at', f.closed_at)
      INTO v_folio FROM folios f WHERE f.id = v_inv.folio_id;
  END IF;
  IF v_inv.fb_order_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', o.id, 'number', o.number, 'outlet', ou.name, 'total', o.total,
                              'service_charge', o.service_charge, 'payment_method', o.payment_method, 'closed_at', o.closed_at)
      INTO v_order FROM fb_orders o LEFT JOIN fb_outlets ou ON ou.id = o.outlet_id WHERE o.id = v_inv.fb_order_id;
  END IF;
  IF v_inv.reservation_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', r.id, 'confirmation_code', r.confirmation_code, 'check_in_date', r.check_in_date,
                              'check_out_date', r.check_out_date, 'guest_name', g.full_name)
      INTO v_res FROM reservations r LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id WHERE r.id = v_inv.reservation_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'invoice', to_jsonb(v_inv) || jsonb_build_object('display_status', fiscal_display_status(v_inv.status, v_inv.provider_status)),
    'events', v_events,
    'folio', v_folio,
    'order', v_order,
    'reservation', v_res
  );
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_pending_documents(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_folios jsonb;
  v_orders jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);

  SELECT coalesce(jsonb_agg(row ORDER BY ts DESC), '[]'::jsonb) INTO v_folios
    FROM (
      SELECT jsonb_build_object(
               'folio_id', f.id, 'status', f.status, 'closed_at', coalesce(f.closed_at, f.settled_at),
               'total_charges', f.total_charges, 'balance', f.balance,
               'reservation_id', r.id, 'confirmation_code', r.confirmation_code,
               'check_in_date', r.check_in_date, 'check_out_date', r.check_out_date,
               'guest_name', g.full_name, 'guest_document_type', g.document_type, 'guest_document', g.document_number,
               'guest_email', g.email,
               'last_invoice_status', (SELECT fi.status FROM fiscal_invoices fi WHERE fi.folio_id = f.id AND fi.doc_type = 'nfse'
                                       ORDER BY fi.created_at DESC LIMIT 1)
             ) AS row,
             coalesce(f.closed_at, f.settled_at, f.updated_at) AS ts
        FROM folios f
        JOIN reservations r ON r.id = f.reservation_id
        LEFT JOIN hotel_guests g ON g.id = coalesce(f.primary_guest_id, r.primary_guest_id)
       WHERE f.property_id = p_property_id
         AND f.status IN ('closed', 'settled')
         AND coalesce(f.closed_at, f.settled_at, f.updated_at) >= now() - interval '90 days'
         AND f.total_charges > 0
         AND NOT EXISTS (SELECT 1 FROM fiscal_invoices fi WHERE fi.folio_id = f.id AND fi.doc_type = 'nfse'
                          AND fi.status IN ('queued', 'issued'))
       ORDER BY coalesce(f.closed_at, f.settled_at, f.updated_at) DESC
       LIMIT 100
    ) t;

  SELECT coalesce(jsonb_agg(row ORDER BY ts DESC), '[]'::jsonb) INTO v_orders
    FROM (
      SELECT jsonb_build_object(
               'order_id', o.id, 'number', o.number, 'outlet', ou.name, 'closed_at', o.closed_at,
               'subtotal', o.subtotal, 'service_charge', o.service_charge, 'discount', o.discount, 'total', o.total,
               'payment_method', o.payment_method, 'guest_name', o.guest_name, 'reservation_id', o.reservation_id,
               'items_count', (SELECT count(*) FROM fb_order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled'),
               'items_total', (SELECT coalesce(sum(oi.line_total), 0) FROM fb_order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled')
             ) AS row,
             o.closed_at AS ts
        FROM fb_orders o
        LEFT JOIN fb_outlets ou ON ou.id = o.outlet_id
       WHERE o.property_id = p_property_id
         AND o.status = 'closed'
         AND o.closed_at >= now() - interval '45 days'
         AND EXISTS (SELECT 1 FROM fb_order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled' AND oi.line_total > 0)
         AND NOT EXISTS (SELECT 1 FROM fiscal_invoices fi WHERE fi.fb_order_id = o.id AND fi.doc_type = 'nfce'
                          AND fi.status IN ('queued', 'issued'))
       ORDER BY o.closed_at DESC
       LIMIT 100
    ) t;

  RETURN jsonb_build_object('ok', true, 'folios', v_folios, 'fb_orders', v_orders);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_dashboard(p_property_id text, p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s            property_fiscal_settings%ROWTYPE;
  v_has_s      boolean;
  v_start      date := date_trunc('month', coalesce(p_month, (now() AT TIME ZONE 'America/Sao_Paulo')::date))::date;
  v_end        date;
  v_nfse       jsonb;
  v_nfce       jsonb;
  v_counts     jsonb;
  v_pending    jsonb;
  v_folio_tax  jsonb;
  v_estimated  numeric := 0;
  v_revenue    numeric := 0;
  v_iss        numeric := 0;
  v_fnrh       jsonb;
  v_daily      jsonb;
  v_integ      jsonb;
  v_fnrh_integ jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);
  v_end := (v_start + interval '1 month')::date;
  SELECT * INTO s FROM property_fiscal_settings WHERE property_id = p_property_id;
  v_has_s := FOUND;

  SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(total_amount), 0), 'iss', coalesce(sum(iss_amount), 0),
                            'iss_retained', coalesce(sum(iss_amount) FILTER (WHERE iss_retained), 0)),
         coalesce(sum(total_amount), 0), coalesce(sum(iss_amount) FILTER (WHERE NOT iss_retained), 0)
    INTO v_nfse, v_revenue, v_iss
    FROM fiscal_invoices
   WHERE property_id = p_property_id AND doc_type = 'nfse' AND status = 'issued'
     AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
     AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date < v_end;

  SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(total_amount), 0))
    INTO v_nfce
    FROM fiscal_invoices
   WHERE property_id = p_property_id AND doc_type = 'nfce' AND status = 'issued'
     AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
     AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date < v_end;
  v_revenue := v_revenue + coalesce((v_nfce->>'amount')::numeric, 0);

  SELECT jsonb_build_object(
           'cancelled_month', count(*) FILTER (WHERE status = 'cancelled'
                                 AND (cancelled_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
                                 AND (cancelled_at AT TIME ZONE 'America/Sao_Paulo')::date < v_end),
           'errors', count(*) FILTER (WHERE status = 'error'),
           'processing', count(*) FILTER (WHERE fiscal_display_status(status, provider_status) IN ('processing', 'cancel_processing')),
           'drafts', count(*) FILTER (WHERE fiscal_display_status(status, provider_status) = 'draft'),
           'simulated_month', count(*) FILTER (WHERE simulated AND status = 'issued'
                                 AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
                                 AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date < v_end))
    INTO v_counts
    FROM fiscal_invoices WHERE property_id = p_property_id;

  SELECT jsonb_build_object(
           'folios', (SELECT count(*) FROM folios f
                       WHERE f.property_id = p_property_id AND f.status IN ('closed', 'settled')
                         AND coalesce(f.closed_at, f.settled_at, f.updated_at) >= now() - interval '90 days'
                         AND f.total_charges > 0
                         AND NOT EXISTS (SELECT 1 FROM fiscal_invoices fi WHERE fi.folio_id = f.id AND fi.doc_type = 'nfse'
                                          AND fi.status IN ('queued', 'issued'))),
           'fb_orders', (SELECT count(*) FROM fb_orders o
                          WHERE o.property_id = p_property_id AND o.status = 'closed'
                            AND o.closed_at >= now() - interval '45 days'
                            AND EXISTS (SELECT 1 FROM fb_order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled' AND oi.line_total > 0)
                            AND NOT EXISTS (SELECT 1 FROM fiscal_invoices fi WHERE fi.fb_order_id = o.id AND fi.doc_type = 'nfce'
                                             AND fi.status IN ('queued', 'issued'))))
    INTO v_pending;

  SELECT jsonb_build_object(
           'service_fee', coalesce(sum(fi.amount) FILTER (WHERE fi.tax_kind = 'service_fee'), 0),
           'tourism_tax', coalesce(sum(fi.amount) FILTER (WHERE fi.tax_kind = 'tourism_tax'), 0),
           'iss_added', coalesce(sum(fi.amount) FILTER (WHERE fi.tax_kind = 'iss'), 0))
    INTO v_folio_tax
    FROM folio_items fi
   WHERE fi.property_id = p_property_id AND fi.kind = 'tax' AND NOT coalesce(fi.voided, false)
     AND (fi.posted_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
     AND (fi.posted_at AT TIME ZONE 'America/Sao_Paulo')::date < v_end;

  IF v_has_s THEN
    IF s.tax_regime IN ('simples_nacional', 'mei') THEN
      v_estimated := round(v_revenue * s.simples_effective_rate / 100, 2);
    ELSE
      v_estimated := round(v_iss + v_revenue * (s.pis_rate + s.cofins_rate) / 100, 2);
    END IF;
  END IF;

  SELECT jsonb_build_object(
           'total', count(*),
           'sent', count(*) FILTER (WHERE fr.status IN ('sent', 'checked_in', 'checked_out')),
           'ready', count(*) FILTER (WHERE fr.status = 'ready'),
           'incomplete', count(*) FILTER (WHERE fr.status = 'incomplete'),
           'error', count(*) FILTER (WHERE fr.status = 'error'),
           'missing_reservations', (SELECT count(*) FROM reservations r2
                                     WHERE r2.property_id = p_property_id
                                       AND r2.status IN ('checked_in', 'checked_out')
                                       AND r2.check_in_date >= v_start AND r2.check_in_date < v_end
                                       AND NOT EXISTS (SELECT 1 FROM fnrh_records x WHERE x.reservation_id = r2.id)))
    INTO v_fnrh
    FROM fnrh_records fr
    JOIN reservations r ON r.id = fr.reservation_id
   WHERE fr.property_id = p_property_id
     AND r.check_in_date >= v_start AND r.check_in_date < v_end;

  SELECT coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'nfse', coalesce(x.nfse, 0), 'nfce', coalesce(x.nfce, 0)) ORDER BY d), '[]'::jsonb)
    INTO v_daily
    FROM generate_series(v_start, (v_end - 1), interval '1 day') d
    LEFT JOIN (
      SELECT (issued_at AT TIME ZONE 'America/Sao_Paulo')::date AS day,
             sum(total_amount) FILTER (WHERE doc_type = 'nfse') AS nfse,
             sum(total_amount) FILTER (WHERE doc_type = 'nfce') AS nfce
        FROM fiscal_invoices
       WHERE property_id = p_property_id AND status = 'issued'
         AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_start
         AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date < v_end
       GROUP BY 1
    ) x ON x.day = d::date;

  SELECT jsonb_build_object('provider', i.provider, 'mode', i.mode, 'status', i.status,
                            'has_credentials', i.secrets <> '{}'::jsonb AND i.status <> 'disconnected')
    INTO v_integ FROM property_integrations i WHERE i.property_id = p_property_id AND i.kind = 'fiscal';
  SELECT jsonb_build_object('mode', f.mode, 'status', f.status,
                            'has_credentials', coalesce(f.secrets ->> 'usuario', '') <> '' AND coalesce(f.secrets ->> 'senha', '') <> '')
    INTO v_fnrh_integ FROM property_fnrh_settings f WHERE f.property_id = p_property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'month', v_start,
    'configured', v_has_s,
    'tax_regime', s.tax_regime,
    'nfse', v_nfse,
    'nfce', v_nfce,
    'counts', v_counts,
    'pending', v_pending,
    'folio_taxes', v_folio_tax,
    'revenue_invoiced', v_revenue,
    'estimated_taxes', v_estimated,
    'fnrh', v_fnrh,
    'daily', v_daily,
    'integration', v_integ,
    'fnrh_integration', v_fnrh_integ,
    'demo_mode', NOT coalesce((v_integ->>'has_credentials')::boolean, false)
  );
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 12. FNRH Digital
-- ═════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fnrh_settings_save(
  p_property_id  text,
  p_mode         text DEFAULT 'sandbox',
  p_cpf_solicitante text DEFAULT NULL,
  p_auto_send    boolean DEFAULT false,
  p_secrets      jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clean jsonb;
  v_cpf   text := nullif(regexp_replace(coalesce(p_cpf_solicitante, ''), '\D', '', 'g'), '');
BEGIN
  PERFORM fiscal_require_role(p_property_id, ARRAY['owner', 'manager']);
  IF p_mode NOT IN ('sandbox', 'live') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_mode');
  END IF;
  IF v_cpf IS NOT NULL AND length(v_cpf) <> 11 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_cpf', 'message', 'CPF do solicitante tem 11 dígitos.');
  END IF;

  SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) INTO v_clean
    FROM jsonb_each(coalesce(p_secrets, '{}'::jsonb))
   WHERE key IN ('usuario', 'senha') AND jsonb_typeof(value) = 'string' AND trim(value #>> '{}') <> '';

  INSERT INTO property_fnrh_settings (property_id, mode, cpf_solicitante, auto_send_on_checkin, secrets, status, updated_by)
  VALUES (p_property_id, p_mode, v_cpf, coalesce(p_auto_send, false), v_clean,
          CASE WHEN v_clean ? 'usuario' AND v_clean ? 'senha' THEN 'pending' ELSE 'disconnected' END,
          pms_current_profile_id())
  ON CONFLICT (property_id) DO UPDATE SET
    mode                 = EXCLUDED.mode,
    cpf_solicitante      = coalesce(EXCLUDED.cpf_solicitante, property_fnrh_settings.cpf_solicitante),
    auto_send_on_checkin = EXCLUDED.auto_send_on_checkin,
    secrets              = property_fnrh_settings.secrets || v_clean,
    status               = CASE WHEN (property_fnrh_settings.secrets || v_clean) ? 'usuario'
                                 AND (property_fnrh_settings.secrets || v_clean) ? 'senha'
                                THEN CASE WHEN v_clean = '{}'::jsonb AND property_fnrh_settings.mode = EXCLUDED.mode
                                          THEN property_fnrh_settings.status ELSE 'pending' END
                                ELSE 'disconnected' END,
    last_error           = CASE WHEN v_clean = '{}'::jsonb THEN property_fnrh_settings.last_error ELSE NULL END,
    updated_by           = pms_current_profile_id(),
    updated_at           = now();

  RETURN fiscal_settings_get(p_property_id);
END;
$$;

CREATE OR REPLACE FUNCTION fnrh_settings_disconnect(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM fiscal_require_role(p_property_id, ARRAY['owner', 'manager']);
  UPDATE property_fnrh_settings
     SET secrets = '{}'::jsonb, status = 'disconnected', last_error = NULL, updated_at = now()
   WHERE property_id = p_property_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION fnrh_settings_set_status(p_property_id text, p_status text, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE property_fnrh_settings
     SET status = p_status, last_error = p_error, last_check_at = now(), updated_at = now()
   WHERE property_id = p_property_id;
$$;

-- Ficha + sugestões pré-preenchidas (perfil do hóspede, pré-check-in).
CREATE OR REPLACE FUNCTION fnrh_reservation_get(p_reservation_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res        reservations%ROWTYPE;
  v_records    jsonb;
  v_suggest    jsonb;
  v_pre        reservation_pre_checkin_data%ROWTYPE;
  v_has_pre    boolean;
  v_purpose    text;
  v_transport  text;
  v_room       text;
  v_settings   jsonb;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  PERFORM fiscal_require_role(v_res.property_id);

  SELECT * INTO v_pre FROM reservation_pre_checkin_data
   WHERE reservation_id = p_reservation_id AND status IN ('submitted', 'approved', 'amended')
   ORDER BY submitted_at DESC LIMIT 1;
  v_has_pre := FOUND;
  v_purpose := CASE WHEN v_has_pre THEN CASE lower(coalesce(v_pre.travel_purpose, ''))
                 WHEN 'tourism' THEN 'LAZER_FERIAS' WHEN 'business' THEN 'NEGOCIOS' WHEN 'event' THEN 'CONGRESSO_FEIRA'
                 WHEN 'health' THEN 'SAUDE' ELSE NULL END END;
  v_transport := CASE WHEN v_has_pre THEN CASE lower(coalesce(v_pre.transport_means, ''))
                 WHEN 'car' THEN 'AUTOMOVEL' WHEN 'plane' THEN 'AVIAO' WHEN 'bus' THEN 'ONIBUS' ELSE NULL END END;

  SELECT coalesce(jsonb_agg(to_jsonb(fr) ORDER BY fr.is_primary DESC, fr.created_at), '[]'::jsonb)
    INTO v_records FROM fnrh_records fr WHERE fr.reservation_id = p_reservation_id;

  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'hotel_guest_id', g.id,
           'is_primary', g.id = v_res.primary_guest_id,
           'full_name', g.full_name,
           'document_type', CASE g.document_type WHEN 'cpf' THEN 'CPF' WHEN 'passport' THEN 'PASSAPORTE'
                                                 WHEN 'foreign_id' THEN 'PASSAPORTE' END,
           'document_number', CASE WHEN g.document_type = 'cpf' THEN regexp_replace(coalesce(g.document_number, ''), '\D', '', 'g')
                                   WHEN g.document_type IN ('passport', 'foreign_id') THEN g.document_number END,
           'nationality', upper(coalesce(CASE WHEN length(trim(coalesce(g.nationality, ''))) = 2 THEN trim(g.nationality) END,
                                         CASE WHEN v_has_pre AND g.id = v_res.primary_guest_id AND length(trim(coalesce(v_pre.nationality, ''))) = 2
                                              THEN trim(v_pre.nationality) END,
                                         g.document_country, 'BR')),
           'residence_country', upper(coalesce(g.country, 'BR')),
           'birth_date', coalesce(g.date_of_birth, CASE WHEN v_has_pre AND g.id = v_res.primary_guest_id THEN v_pre.date_of_birth END),
           'gender', CASE coalesce(g.gender, CASE WHEN v_has_pre AND g.id = v_res.primary_guest_id THEN v_pre.gender END)
                       WHEN 'male' THEN 'HOMEM' WHEN 'female' THEN 'MULHER' WHEN 'other' THEN 'OUTRO'
                       WHEN 'prefer_not_say' THEN 'NAOINFORMADO' END,
           'email', g.email,
           'phone', g.phone,
           'street', coalesce(g.address_line1, CASE WHEN v_has_pre AND g.id = v_res.primary_guest_id THEN v_pre.address END),
           'complement', g.address_line2,
           'city_name', coalesce(g.city, CASE WHEN v_has_pre AND g.id = v_res.primary_guest_id THEN v_pre.city END),
           'state', CASE WHEN length(trim(coalesce(g.state, ''))) = 2 THEN upper(trim(g.state))
                         WHEN v_has_pre AND g.id = v_res.primary_guest_id AND length(trim(coalesce(v_pre.state, ''))) = 2
                         THEN upper(trim(v_pre.state)) END,
           'cep', nullif(regexp_replace(coalesce(g.zip_code, CASE WHEN v_has_pre AND g.id = v_res.primary_guest_id THEN v_pre.zip_code END, ''), '\D', '', 'g'), ''),
           'travel_purpose', v_purpose,
           'transport', v_transport
         )) ORDER BY g.id = v_res.primary_guest_id DESC, g.full_name), '[]'::jsonb)
    INTO v_suggest
    FROM hotel_guests g
   WHERE (g.id = v_res.primary_guest_id
          OR g.id IN (SELECT gs.hotel_guest_id FROM guest_stays gs
                        JOIN reservation_items ri ON ri.id = gs.reservation_item_id
                       WHERE ri.reservation_id = p_reservation_id))
     AND NOT EXISTS (SELECT 1 FROM fnrh_records fr WHERE fr.reservation_id = p_reservation_id AND fr.hotel_guest_id = g.id);

  SELECT ro.number INTO v_room
    FROM reservation_items ri JOIN rooms ro ON ro.id = ri.room_id
   WHERE ri.reservation_id = p_reservation_id ORDER BY ri.created_at LIMIT 1;

  SELECT jsonb_build_object('mode', f.mode, 'status', f.status, 'auto_send_on_checkin', f.auto_send_on_checkin,
                            'has_credentials', coalesce(f.secrets ->> 'usuario', '') <> '' AND coalesce(f.secrets ->> 'senha', '') <> '')
    INTO v_settings FROM property_fnrh_settings f WHERE f.property_id = v_res.property_id;

  RETURN jsonb_build_object(
    'ok', true,
    'reservation', jsonb_build_object(
      'id', v_res.id, 'property_id', v_res.property_id, 'confirmation_code', v_res.confirmation_code,
      'status', v_res.status, 'channel', v_res.channel, 'external_ref', v_res.external_ref,
      'check_in_date', v_res.check_in_date, 'check_out_date', v_res.check_out_date,
      'adults', v_res.adults, 'children', v_res.children, 'room_number', v_room,
      'checked_in_at', v_res.checked_in_at, 'checked_out_at', v_res.checked_out_at
    ),
    'records', v_records,
    'suggestions', v_suggest,
    'settings', coalesce(v_settings, jsonb_build_object('mode', 'sandbox', 'status', 'disconnected', 'has_credentials', false,
                                                        'auto_send_on_checkin', false))
  );
END;
$$;

CREATE OR REPLACE FUNCTION fnrh_record_save(p_reservation_id text, p_record jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res      reservations%ROWTYPE;
  v_existing fnrh_records%ROWTYPE;
  v_has_ex   boolean := false;
  v          fnrh_records%ROWTYPE;
  v_in       jsonb := coalesce(p_record, '{}'::jsonb);
  v_clean    jsonb;
  v_missing  text[];
  v_id       text;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;
  PERFORM fiscal_require_role(v_res.property_id);

  IF nullif(v_in->>'id', '') IS NOT NULL THEN
    SELECT * INTO v_existing FROM fnrh_records WHERE id = v_in->>'id' AND reservation_id = p_reservation_id FOR UPDATE;
    v_has_ex := FOUND;
    IF NOT v_has_ex THEN
      RETURN jsonb_build_object('ok', false, 'error', 'record_not_found');
    END IF;
    IF v_existing.status IN ('sent', 'checked_in', 'checked_out') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_sent',
                                'message', 'Ficha já enviada à FNRH. Alterações são feitas no portal FNRH Digital.');
    END IF;
  END IF;

  -- Strings vazias → null
  SELECT coalesce(jsonb_object_agg(key, CASE WHEN jsonb_typeof(value) = 'string' AND trim(value #>> '{}') = '' THEN 'null'::jsonb ELSE value END), '{}'::jsonb)
    INTO v_clean FROM jsonb_each(v_in);

  v := jsonb_populate_record(NULL::fnrh_records, v_clean);
  v.full_name := trim(coalesce(v.full_name, v_existing.full_name, ''));
  IF v.full_name = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required', 'message', 'Informe o nome completo.');
  END IF;
  v.document_type := upper(v.document_type);
  IF v.document_type = 'CPF' THEN v.document_number := regexp_replace(coalesce(v.document_number, ''), '\D', '', 'g');
  ELSE v.document_number := upper(regexp_replace(coalesce(v.document_number, ''), '\s', '', 'g')); END IF;
  v.document_number := nullif(v.document_number, '');
  v.nationality := upper(left(v.nationality, 2));
  v.residence_country := upper(left(v.residence_country, 2));
  v.state := upper(left(v.state, 2));
  v.cep := nullif(regexp_replace(coalesce(v.cep, ''), '\D', '', 'g'), '');
  v.phone := nullif(regexp_replace(coalesce(v.phone, ''), '[^\d+]', '', 'g'), '');
  v.guardian_document_type := upper(v.guardian_document_type);
  IF v.guardian_document_type = 'CPF' THEN
    v.guardian_document_number := nullif(regexp_replace(coalesce(v.guardian_document_number, ''), '\D', '', 'g'), '');
  END IF;
  IF v.disability IS DISTINCT FROM 'SIM' THEN v.disability_type := NULL; END IF;
  IF v.hotel_guest_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM hotel_guests WHERE id = v.hotel_guest_id AND property_id = v_res.property_id) THEN
    v.hotel_guest_id := NULL;
  END IF;
  IF v.gender IS DISTINCT FROM 'OUTRO' THEN v.gender_description := NULL; END IF;

  IF coalesce((v_in->>'is_primary')::boolean, false) THEN
    UPDATE fnrh_records SET is_primary = false
     WHERE reservation_id = p_reservation_id AND is_primary AND id IS DISTINCT FROM v_existing.id;
  END IF;

  v_id := coalesce(v_existing.id, 'fnrh_' || replace(gen_random_uuid()::text, '-', ''));

  BEGIN
    INSERT INTO fnrh_records (
      id, property_id, reservation_id, hotel_guest_id, is_primary,
      full_name, social_name, document_type, document_number, nationality, residence_country, birth_date,
      gender, gender_description, race, disability, disability_type, email, phone,
      cep, street, street_number, complement, neighborhood, city_ibge, city_name, state,
      guardian_name, guardian_document_type, guardian_document_number, travel_purpose, transport,
      consent_at, created_by
    ) VALUES (
      v_id, v_res.property_id, p_reservation_id, coalesce(v.hotel_guest_id, v_existing.hotel_guest_id),
      coalesce((v_in->>'is_primary')::boolean, v_existing.is_primary, false),
      v.full_name, v.social_name, v.document_type, v.document_number, v.nationality, v.residence_country, v.birth_date,
      v.gender, v.gender_description, v.race, v.disability, v.disability_type, v.email, v.phone,
      v.cep, v.street, v.street_number, v.complement, v.neighborhood, v.city_ibge, v.city_name, v.state,
      v.guardian_name, v.guardian_document_type, v.guardian_document_number, v.travel_purpose, v.transport,
      CASE WHEN coalesce((v_in->>'consent')::boolean, false) THEN now() END, pms_current_profile_id()
    )
    ON CONFLICT (id) DO UPDATE SET
      hotel_guest_id = EXCLUDED.hotel_guest_id, is_primary = EXCLUDED.is_primary,
      full_name = EXCLUDED.full_name, social_name = EXCLUDED.social_name,
      document_type = EXCLUDED.document_type, document_number = EXCLUDED.document_number,
      nationality = EXCLUDED.nationality, residence_country = EXCLUDED.residence_country, birth_date = EXCLUDED.birth_date,
      gender = EXCLUDED.gender, gender_description = EXCLUDED.gender_description, race = EXCLUDED.race,
      disability = EXCLUDED.disability, disability_type = EXCLUDED.disability_type,
      email = EXCLUDED.email, phone = EXCLUDED.phone, cep = EXCLUDED.cep, street = EXCLUDED.street,
      street_number = EXCLUDED.street_number, complement = EXCLUDED.complement, neighborhood = EXCLUDED.neighborhood,
      city_ibge = EXCLUDED.city_ibge, city_name = EXCLUDED.city_name, state = EXCLUDED.state,
      guardian_name = EXCLUDED.guardian_name, guardian_document_type = EXCLUDED.guardian_document_type,
      guardian_document_number = EXCLUDED.guardian_document_number,
      travel_purpose = EXCLUDED.travel_purpose, transport = EXCLUDED.transport,
      consent_at = coalesce(fnrh_records.consent_at, EXCLUDED.consent_at),
      last_error = NULL;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'duplicate_document', 'message', 'Este documento já tem ficha nesta reserva.');
    WHEN check_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Algum campo tem valor fora do domínio FNRH.');
  END;

  SELECT * INTO v FROM fnrh_records WHERE id = v_id;
  v_missing := fnrh_missing_fields(v, v_res.check_in_date);
  UPDATE fnrh_records
     SET missing_fields = v_missing,
         status = CASE WHEN cardinality(v_missing) = 0 THEN 'ready' ELSE 'incomplete' END
   WHERE id = v_id
  RETURNING * INTO v;

  -- Perfil do hóspede recebe os dados conferidos no balcão.
  IF v.hotel_guest_id IS NOT NULL THEN
    UPDATE hotel_guests SET
      date_of_birth   = coalesce(v.birth_date, date_of_birth),
      gender          = coalesce(CASE v.gender WHEN 'HOMEM' THEN 'male' WHEN 'MULHER' THEN 'female' WHEN 'OUTRO' THEN 'other'
                                               WHEN 'NAOINFORMADO' THEN 'prefer_not_say' END, gender),
      nationality     = coalesce(v.nationality, nationality),
      document_type   = coalesce(CASE v.document_type WHEN 'CPF' THEN 'cpf' WHEN 'PASSAPORTE' THEN 'passport' END, document_type),
      document_number = coalesce(v.document_number, document_number),
      email           = coalesce(v.email, email),
      phone           = coalesce(v.phone, phone),
      address_line1   = coalesce(nullif(concat_ws(', ', v.street, v.street_number), ''), address_line1),
      address_line2   = coalesce(nullif(concat_ws(' · ', v.complement, v.neighborhood), ''), address_line2),
      city            = coalesce(v.city_name, city),
      state           = coalesce(v.state, state),
      zip_code        = coalesce(v.cep, zip_code),
      country         = coalesce(v.residence_country, country)
    WHERE id = v.hotel_guest_id AND property_id = v_res.property_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'record', to_jsonb(v));
END;
$$;

CREATE OR REPLACE FUNCTION fnrh_record_delete(p_record_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v fnrh_records%ROWTYPE;
BEGIN
  SELECT * INTO v FROM fnrh_records WHERE id = p_record_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'record_not_found');
  END IF;
  PERFORM fiscal_require_role(v.property_id);
  IF v.status IN ('sent', 'checked_in', 'checked_out') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_sent', 'message', 'Ficha já enviada não pode ser removida.');
  END IF;
  DELETE FROM fnrh_records WHERE id = p_record_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Monta o corpo de POST /hospedagem/registrar (API FNRH v2) da reserva.
CREATE OR REPLACE FUNCTION fnrh_build_payload(p_reservation_id text, p_only_unsent boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res        reservations%ROWTYPE;
  v_situacao   text;
  v_checkin    text;
  v_checkout   text;
  v_guests     jsonb;
  v_ids        jsonb;
  v_missing    jsonb;
  v_adults     integer;
  v_minors     integer;
  v_gov_res    text;
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;

  v_situacao := CASE v_res.status WHEN 'checked_in' THEN 'CHECKIN_REALIZADO'
                                  WHEN 'checked_out' THEN 'CHECKOUT_REALIZADO'
                                  ELSE 'PRECHECKIN_PENDENTE' END;
  v_checkin := CASE WHEN v_res.status IN ('checked_in', 'checked_out')
                    THEN to_char(coalesce(v_res.checked_in_at, (v_res.check_in_date + time '15:00') AT TIME ZONE 'America/Sao_Paulo')
                                 AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE '' END;
  v_checkout := CASE WHEN v_res.status = 'checked_out'
                     THEN to_char(coalesce(v_res.checked_out_at, (v_res.check_out_date + time '11:00') AT TIME ZONE 'America/Sao_Paulo')
                                  AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE '' END;

  SELECT gov_reservation_id INTO v_gov_res FROM fnrh_records
   WHERE reservation_id = p_reservation_id AND gov_reservation_id IS NOT NULL LIMIT 1;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'is_principal', fr.is_primary,
           'situacao_hospede', v_situacao,
           'check_in_em', v_checkin,
           'check_out_em', v_checkout,
           'dados_pessoais', jsonb_build_object(
             'nome', upper(fr.full_name),
             'nome_social', coalesce(fr.social_name, ''),
             'PaisNacionalidade_id', fr.nationality,
             'genero_id', fr.gender,
             'GeneroDescricao', coalesce(fr.gender_description, ''),
             'data_nascimento', to_char(fr.birth_date, 'YYYY-MM-DD'),
             'raca_id', fr.race,
             'deficiencia_id', fr.disability,
             'tipo_deficiencia_id', coalesce(fr.disability_type, ''),
             'documento_id', jsonb_build_object('numero_documento', fr.document_number, 'tipo_documento_id', fr.document_type),
             'contato', jsonb_build_object(
               'email', coalesce(fr.email, ''), 'telefone', coalesce(regexp_replace(fr.phone, '\D', '', 'g'), ''),
               'cep', coalesce(fr.cep, ''), 'logradouro', coalesce(fr.street, ''), 'numero', coalesce(fr.street_number, ''),
               'complemento', coalesce(fr.complement, ''), 'bairro', coalesce(fr.neighborhood, ''),
               'PaisResidencia_id', fr.residence_country,
               'cidade_id', fr.city_ibge, 'estado_id', fr.state
             )
           ),
           'responsavel', jsonb_build_object('numero_documento', coalesce(fr.guardian_document_number, ''),
                                             'tipo_documento_id', coalesce(fr.guardian_document_type, '')),
           'dados_ficha', jsonb_build_object('motivo_viagem_id', fr.travel_purpose, 'meio_transporte_id', fr.transport)
         ) ORDER BY fr.is_primary DESC, fr.created_at), '[]'::jsonb),
         coalesce(jsonb_agg(fr.id ORDER BY fr.is_primary DESC, fr.created_at), '[]'::jsonb)
    INTO v_guests, v_ids
    FROM fnrh_records fr
   WHERE fr.reservation_id = p_reservation_id
     AND fr.status IN ('ready', 'error')
     AND cardinality(fr.missing_fields) = 0
     AND (NOT p_only_unsent OR fr.gov_guest_id IS NULL);

  SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', fr.id, 'name', fr.full_name, 'fields', fr.missing_fields)), '[]'::jsonb)
    INTO v_missing
    FROM fnrh_records fr
   WHERE fr.reservation_id = p_reservation_id AND fr.status = 'incomplete';

  SELECT count(*) FILTER (WHERE birth_date IS NULL OR birth_date <= (v_res.check_in_date - interval '18 years')::date),
         count(*) FILTER (WHERE birth_date > (v_res.check_in_date - interval '18 years')::date)
    INTO v_adults, v_minors
    FROM fnrh_records WHERE reservation_id = p_reservation_id AND status <> 'cancelled';

  RETURN jsonb_build_object(
    'ok', true,
    'reservation_id', p_reservation_id,
    'property_id', v_res.property_id,
    'gov_reservation_id', v_gov_res,
    'situacao', v_situacao,
    'record_ids', v_ids,
    'missing', v_missing,
    'payload', jsonb_build_object(
      'reserva', jsonb_build_object(
        'numero_reserva', v_res.confirmation_code,
        'numero_reserva_ota', CASE WHEN v_res.channel IN ('booking_com', 'expedia', 'airbnb', 'decolar', 'agoda')
                                   THEN coalesce(v_res.external_ref, '') ELSE '' END,
        'data_entrada', to_char(v_res.check_in_date, 'YYYY-MM-DD'),
        'data_saida', to_char(v_res.check_out_date, 'YYYY-MM-DD'),
        'quantidade_hospede_adulto', greatest(coalesce(v_adults, 0), v_res.adults),
        'quantidade_hospede_menor', greatest(coalesce(v_minors, 0), v_res.children),
        'origem_reserva_id', CASE WHEN v_res.channel IN ('booking_com', 'expedia', 'airbnb', 'decolar', 'agoda')
                                  THEN 'OTA' ELSE 'MEIOHOSPEDAGEM' END
      ),
      'dados_hospede', v_guests
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION fnrh_list(
  p_property_id text,
  p_from        date DEFAULT NULL,
  p_to          date DEFAULT NULL,
  p_status      text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from    date := coalesce(p_from, CURRENT_DATE - 30);
  v_to      date := coalesce(p_to, CURRENT_DATE + 7);
  v_records jsonb;
  v_missing jsonb;
  v_counts  jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', fr.id, 'reservation_id', fr.reservation_id, 'confirmation_code', r.confirmation_code,
           'reservation_status', r.status, 'check_in_date', r.check_in_date, 'check_out_date', r.check_out_date,
           'full_name', fr.full_name, 'is_primary', fr.is_primary, 'document_type', fr.document_type,
           'document_number', fr.document_number, 'nationality', fr.nationality, 'birth_date', fr.birth_date,
           'status', fr.status, 'missing_fields', fr.missing_fields, 'sync_mode', fr.sync_mode,
           'gov_reservation_id', fr.gov_reservation_id, 'sent_at', fr.sent_at, 'last_error', fr.last_error,
           'updated_at', fr.updated_at
         ) ORDER BY r.check_in_date DESC, r.confirmation_code, fr.is_primary DESC), '[]'::jsonb)
    INTO v_records
    FROM fnrh_records fr
    JOIN reservations r ON r.id = fr.reservation_id
   WHERE fr.property_id = p_property_id
     AND r.check_in_date BETWEEN v_from AND v_to
     AND (p_status IS NULL OR fr.status = p_status
          OR (p_status = 'sent' AND fr.status IN ('sent', 'checked_in', 'checked_out')));

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'reservation_id', r.id, 'confirmation_code', r.confirmation_code, 'status', r.status,
           'check_in_date', r.check_in_date, 'check_out_date', r.check_out_date,
           'guest_name', g.full_name, 'adults', r.adults, 'children', r.children
         ) ORDER BY r.check_in_date), '[]'::jsonb)
    INTO v_missing
    FROM reservations r
    LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
   WHERE r.property_id = p_property_id
     AND r.status IN ('confirmed', 'checked_in', 'checked_out')
     AND r.check_in_date BETWEEN v_from AND least(v_to, CURRENT_DATE + 1)
     AND NOT EXISTS (SELECT 1 FROM fnrh_records fr WHERE fr.reservation_id = r.id);

  SELECT jsonb_build_object(
           'total', count(*),
           'sent', count(*) FILTER (WHERE fr.status IN ('sent', 'checked_in', 'checked_out')),
           'ready', count(*) FILTER (WHERE fr.status = 'ready'),
           'incomplete', count(*) FILTER (WHERE fr.status = 'incomplete'),
           'error', count(*) FILTER (WHERE fr.status = 'error'))
    INTO v_counts
    FROM fnrh_records fr JOIN reservations r ON r.id = fr.reservation_id
   WHERE fr.property_id = p_property_id AND r.check_in_date BETWEEN v_from AND v_to;

  RETURN jsonb_build_object('ok', true, 'from', v_from, 'to', v_to, 'records', v_records,
                            'missing_reservations', v_missing, 'counts', v_counts);
END;
$$;

-- Exportação para envio manual (portal FNRH Digital) ou contingência.
CREATE OR REPLACE FUNCTION fnrh_export(
  p_property_id  text,
  p_from         date,
  p_to           date,
  p_only_pending boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r      record;
  v_out  jsonb := '[]'::jsonb;
  v_one  jsonb;
  v_rows jsonb;
BEGIN
  PERFORM fiscal_require_role(p_property_id);

  FOR r IN
    SELECT DISTINCT res.id, res.check_in_date
      FROM fnrh_records fr JOIN reservations res ON res.id = fr.reservation_id
     WHERE fr.property_id = p_property_id
       AND res.check_in_date BETWEEN p_from AND p_to
       AND (NOT p_only_pending OR fr.status IN ('ready', 'error'))
     ORDER BY res.check_in_date, res.id
  LOOP
    v_one := fnrh_build_payload(r.id, p_only_pending);
    IF jsonb_array_length(v_one->'payload'->'dados_hospede') > 0 THEN
      v_out := v_out || jsonb_build_array(jsonb_build_object('reservation_id', r.id, 'record_ids', v_one->'record_ids',
                                                             'payload', v_one->'payload'));
    END IF;
  END LOOP;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'reserva', res.confirmation_code, 'entrada', res.check_in_date, 'saida', res.check_out_date,
           'principal', fr.is_primary, 'nome', fr.full_name, 'documento_tipo', fr.document_type,
           'documento', fr.document_number, 'nascimento', fr.birth_date, 'nacionalidade', fr.nationality,
           'genero', fr.gender, 'raca', fr.race, 'deficiencia', fr.disability, 'email', fr.email, 'telefone', fr.phone,
           'pais_residencia', fr.residence_country, 'cep', fr.cep, 'cidade_ibge', fr.city_ibge, 'cidade', fr.city_name,
           'uf', fr.state, 'motivo_viagem', fr.travel_purpose, 'meio_transporte', fr.transport,
           'responsavel_documento', fr.guardian_document_number, 'status', fr.status
         ) ORDER BY res.check_in_date, res.confirmation_code, fr.is_primary DESC), '[]'::jsonb)
    INTO v_rows
    FROM fnrh_records fr JOIN reservations res ON res.id = fr.reservation_id
   WHERE fr.property_id = p_property_id
     AND res.check_in_date BETWEEN p_from AND p_to
     AND (NOT p_only_pending OR fr.status IN ('ready', 'error', 'incomplete'));

  RETURN jsonb_build_object('ok', true, 'generated_at', now(), 'property_id', p_property_id,
                            'from', p_from, 'to', p_to, 'reservations', v_out, 'rows', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION fnrh_mark_manual_sent(p_record_ids text[], p_reference text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_property text;
  v_count    integer := 0;
  r          record;
BEGIN
  SELECT DISTINCT property_id INTO v_property FROM fnrh_records WHERE id = ANY (p_record_ids) LIMIT 1;
  IF v_property IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'records_not_found');
  END IF;
  PERFORM fiscal_require_role(v_property);
  IF EXISTS (SELECT 1 FROM fnrh_records WHERE id = ANY (p_record_ids) AND property_id <> v_property) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  FOR r IN
    SELECT fr.id, fr.reservation_id, fr.hotel_guest_id, res.status AS res_status
      FROM fnrh_records fr JOIN reservations res ON res.id = fr.reservation_id
     WHERE fr.id = ANY (p_record_ids) AND fr.status IN ('ready', 'error')
  LOOP
    UPDATE fnrh_records SET
      status = CASE r.res_status WHEN 'checked_in' THEN 'checked_in' WHEN 'checked_out' THEN 'checked_out' ELSE 'sent' END,
      sync_mode = 'manual', sent_at = now(), last_error = NULL, last_sync_at = now(),
      gov_reservation_id = coalesce(gov_reservation_id, nullif(trim(coalesce(p_reference, '')), ''))
    WHERE id = r.id;

    IF r.hotel_guest_id IS NOT NULL THEN
      UPDATE hotel_guests SET fnrh_sent = true, fnrh_sent_at = now(),
             fnrh_reference = coalesce(nullif(trim(coalesce(p_reference, '')), ''), 'FNRH-MANUAL-' || to_char(now(), 'YYYYMMDD'))
       WHERE id = r.hotel_guest_id;
    END IF;

    INSERT INTO government_submissions (id, property_id, guest_id, reservation_id, kind, provider, protocol_number,
                                        payload, status, sent_at, accepted_at, created_by)
    VALUES ('gs-fnrh-' || replace(gen_random_uuid()::text, '-', ''), v_property, r.hotel_guest_id, r.reservation_id,
            'fnrh', 'manual', nullif(trim(coalesce(p_reference, '')), ''),
            jsonb_build_object('record_id', r.id, 'source', 'portal_fnrh'), 'accepted', now(), now(), pms_current_profile_id());

    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('guest.fnrh_submitted', 'operations', v_property, coalesce(pms_current_profile_id(), auth.uid()::text),
            'reservation', r.reservation_id, jsonb_build_object('recordId', r.id, 'mode', 'manual', 'reference', p_reference));
    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'marked', v_count);
END;
$$;

-- Servidor (service role) grava o resultado de uma chamada à API FNRH.
CREATE OR REPLACE FUNCTION fnrh_apply_sync_result(p_reservation_id text, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res     reservations%ROWTYPE;
  v_ok      boolean := coalesce((p_result->>'ok')::boolean, false);
  v_mode    text := coalesce(p_result->>'mode', 'api');
  v_action  text := coalesce(p_result->>'action', 'register');
  g         jsonb;
  v_ids     text[];
BEGIN
  SELECT * INTO v_res FROM reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reservation_not_found');
  END IF;

  SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO v_ids
    FROM jsonb_array_elements_text(coalesce(p_result->'record_ids', '[]'::jsonb)) x;

  IF v_ok THEN
    FOR g IN SELECT * FROM jsonb_array_elements(coalesce(p_result->'guests', '[]'::jsonb)) LOOP
      UPDATE fnrh_records SET
        status             = coalesce(g->>'status', status),
        gov_guest_id       = coalesce(g->>'gov_guest_id', gov_guest_id),
        gov_person_id      = coalesce(g->>'gov_person_id', gov_person_id),
        gov_reservation_id = coalesce(p_result->>'gov_reservation_id', gov_reservation_id),
        precheckin_link    = coalesce(p_result->>'precheckin_link', precheckin_link),
        sync_mode          = v_mode,
        sent_at            = coalesce(sent_at, now()),
        checked_in_at      = CASE WHEN g->>'status' IN ('checked_in', 'checked_out') THEN coalesce(checked_in_at, now()) ELSE checked_in_at END,
        checked_out_at     = CASE WHEN g->>'status' = 'checked_out' THEN coalesce(checked_out_at, now()) ELSE checked_out_at END,
        last_error         = NULL,
        last_sync_at       = now()
      WHERE id = g->>'record_id' AND reservation_id = p_reservation_id;
    END LOOP;

    UPDATE hotel_guests hg SET fnrh_sent = true, fnrh_sent_at = coalesce(hg.fnrh_sent_at, now()),
           fnrh_reference = coalesce(p_result->>'gov_reservation_id', hg.fnrh_reference)
      FROM fnrh_records fr
     WHERE fr.reservation_id = p_reservation_id AND fr.hotel_guest_id = hg.id
       AND fr.id = ANY (v_ids);
  ELSE
    UPDATE fnrh_records SET status = CASE WHEN status IN ('ready', 'incomplete', 'error') THEN 'error' ELSE status END,
           last_error = left(coalesce(p_result->>'error', 'Falha no envio à FNRH.'), 500), last_sync_at = now()
     WHERE reservation_id = p_reservation_id AND id = ANY (v_ids);
  END IF;

  INSERT INTO government_submissions (id, property_id, guest_id, reservation_id, kind, provider, protocol_number,
                                      payload, response, status, error_message, sent_at, accepted_at, rejected_at)
  VALUES ('gs-fnrh-' || replace(gen_random_uuid()::text, '-', ''), v_res.property_id,
          v_res.primary_guest_id, p_reservation_id, 'fnrh',
          CASE v_mode WHEN 'simulated' THEN 'simulated' ELSE 'gov_br_api' END,
          p_result->>'gov_reservation_id',
          coalesce(p_result->'request', '{}'::jsonb) || jsonb_build_object('action', v_action),
          p_result->'response',
          CASE WHEN v_ok THEN 'accepted' ELSE 'rejected' END,
          CASE WHEN v_ok THEN NULL ELSE left(p_result->>'error', 500) END,
          now(), CASE WHEN v_ok THEN now() END, CASE WHEN v_ok THEN NULL ELSE now() END);

  IF v_ok THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, entity_type, entity_id, payload)
    VALUES ('guest.fnrh_submitted', 'operations', v_res.property_id, NULL, 'reservation', p_reservation_id,
            jsonb_build_object('action', v_action, 'mode', v_mode, 'govReservationId', p_result->>'gov_reservation_id',
                               'records', cardinality(v_ids)));
  END IF;

  RETURN jsonb_build_object('ok', true, 'applied', v_ok);
END;
$$;

-- ═════════════════════════════════════════════════════════════════════
-- 13. Grants
-- ═════════════════════════════════════════════════════════════════════

-- Internos (chamados só por outras funções SECURITY DEFINER ou pelo servidor)
REVOKE ALL ON FUNCTION fiscal_require_role(text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fiscal_compute_folio_taxes(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fiscal_recalc_folio_taxes(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fiscal_folio_items_auto_tax() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fiscal_invoice_apply_result(text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fnrh_settings_set_status(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fnrh_build_payload(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fnrh_apply_sync_result(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_apply_result(text, jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION fnrh_settings_set_status(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION fnrh_build_payload(text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION fnrh_apply_sync_result(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION fiscal_compute_folio_taxes(text) TO service_role;

-- Utilitários puros
GRANT EXECUTE ON FUNCTION fiscal_brl(numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fiscal_pct(numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fiscal_display_status(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fnrh_missing_fields(fnrh_records, date) TO authenticated, service_role;

-- Usuário autenticado (todas checam papel na propriedade)
REVOKE ALL ON FUNCTION fiscal_folio_tax_preview(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_apply_folio_taxes(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_close_folio(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_folio_waive(text, text, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_recalc_open_folios(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_settings_get(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_settings_save(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_prepare_from_folio(text, jsonb, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_prepare_from_fb_order(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_authorize_send(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_request_cancel(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_list(text, text, text, date, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_detail(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_pending_documents(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_dashboard(text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_settings_save(text, text, text, boolean, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_settings_disconnect(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_reservation_get(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_record_save(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_record_delete(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_list(text, date, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_export(text, date, date, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fnrh_mark_manual_sent(text[], text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION fiscal_folio_tax_preview(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_apply_folio_taxes(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_close_folio(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_folio_waive(text, text, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_recalc_open_folios(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_settings_get(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_settings_save(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_prepare_from_folio(text, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_prepare_from_fb_order(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_authorize_send(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_request_cancel(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_list(text, text, text, date, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_invoice_detail(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_pending_documents(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_dashboard(text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION fiscal_queue_from_folio(text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION cancel_fiscal_invoice(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_settings_save(text, text, text, boolean, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_settings_disconnect(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_reservation_get(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_record_save(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_record_delete(text) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_list(text, date, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_export(text, date, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION fnrh_mark_manual_sent(text[], text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- 14. SEED — Hotel Boutique Demo (hc-demo-01)
-- ═════════════════════════════════════════════════════════════════════
-- Datas relativas a CURRENT_DATE. Tudo condicionado à existência das
-- linhas-pai (INSERT … SELECT), para não falhar se o demo foi alterado.

-- 14.1 Configuração tributária: Simples Nacional, ISS 5% (São Paulo),
--      taxa de serviço 10% opcional lançada a cada diária.
INSERT INTO property_fiscal_settings (
  property_id, legal_name, trade_name, cnpj, inscricao_municipal, inscricao_estadual, municipio_ibge, uf, address,
  tax_regime, simples_effective_rate, iss_rate, iss_mode, service_list_item, cnae, nfse_series,
  service_fee_enabled, service_fee_rate, service_fee_kinds, tourism_tax_mode, apply_mode,
  nfce_enabled, nfce_series, nfce_cfop, nfce_icms_cst
)
SELECT 'hc-demo-01', 'Hotel Boutique Demo Hospedagem Ltda', 'Hotel Boutique Demo', '12345678000195', '7.654.321-0',
       '123.456.789.110', '3550308', 'SP',
       '{"logradouro":"Rua Haddock Lobo","numero":"1200","complemento":"","bairro":"Cerqueira César","cep":"01414002"}'::jsonb,
       'simples_nacional', 11.20, 5.00, 'included', '09.01', '5510801', '1',
       true, 10.00, ARRAY['room', 'extra', 'service', 'laundry', 'minibar'], 'none', 'on_post',
       true, '1', '5102', '102'
WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT (property_id) DO NOTHING;

-- Credenciais do emissor ficam na integração (106). Completa a config do
-- provedor escolhido no demo (Focus NFe, sandbox, sem token → modo demonstração).
UPDATE property_integrations
   SET config = config || '{"cnpj":"12345678000195","inscricao_municipal":"7.654.321-0","item_lista_servico":"09.01"}'::jsonb
 WHERE property_id = 'hc-demo-01' AND kind = 'fiscal' AND NOT (config ? 'cnpj');

INSERT INTO property_fnrh_settings (property_id, mode, status, auto_send_on_checkin)
SELECT 'hc-demo-01', 'sandbox', 'disconnected', true
WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT (property_id) DO NOTHING;

-- 14.2 Hóspedes e estadias encerradas (folios fechados para NFS-e)
INSERT INTO hotel_guests (id, property_id, full_name, document_type, document_number, document_country, date_of_birth,
                          nationality, gender, email, phone, address_line1, city, state, country, zip_code)
SELECT v.* FROM (VALUES
  ('hg-f110-01', 'hc-demo-01', 'Renata Albuquerque Siqueira', 'cpf', '52998224725', 'BR', DATE '1984-03-12', 'BR', 'female',
   'renata.siqueira@gmail.com', '+5511987654321', 'Rua Oscar Freire, 455', 'São Paulo', 'SP', 'BR', '01426001'),
  ('hg-f110-02', 'hc-demo-01', 'Marcelo Tavares Lins', 'cpf', '16899535009', 'BR', DATE '1979-11-02', 'BR', 'male',
   'marcelo.lins@itau-unibanco.com.br', '+5511991230001', 'Av. Brigadeiro Faria Lima, 3500', 'São Paulo', 'SP', 'BR', '04538132'),
  ('hg-f110-03', 'hc-demo-01', 'Beatriz Nogueira Prado', 'cpf', '11144477735', 'BR', DATE '1991-07-25', 'BR', 'female',
   'bia.prado@outlook.com', '+5521998887766', 'Rua Dias Ferreira, 120', 'Rio de Janeiro', 'RJ', 'BR', '22431050'),
  ('hg-f110-04', 'hc-demo-01', 'Thiago Moreira Couto', 'cpf', '39053344705', 'BR', DATE '1987-01-30', 'BR', 'male',
   'thiago.couto@magazineluiza.com.br', '+5516997001234', 'Rua Voluntários da Franca, 1465', 'Franca', 'SP', 'BR', '14400490'),
  ('hg-f110-05', 'hc-demo-01', 'Helena Duarte Vasconcelos', 'cpf', '74682489070', 'BR', DATE '1969-09-18', 'BR', 'female',
   'helena.vasconcelos@globo.com', '+5521996543210', 'Rua Jardim Botânico, 266', 'Rio de Janeiro', 'RJ', 'BR', '22461000'),
  ('hg-f110-06', 'hc-demo-01', 'Lucas Ferraz Bittencourt', 'cpf', '98765432100', 'BR', DATE '1995-05-05', 'BR', 'male',
   'lucas.bittencourt@gmail.com', '+5541999112233', 'Rua XV de Novembro, 700', 'Curitiba', 'PR', 'BR', '80020310'),
  ('hg-f110-07', 'hc-demo-01', 'Sophie Laurent', 'passport', '19FV28461', 'FR', DATE '1990-02-14', 'FR', 'female',
   'sophie.laurent@orange.fr', '+33612345678', '18 Rue de Rivoli', 'Paris', NULL, 'FR', '75004')
) AS v(id, property_id, full_name, document_type, document_number, document_country, date_of_birth, nationality, gender,
       email, phone, address_line1, city, state, country, zip_code)
WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT (id) DO NOTHING;

INSERT INTO reservations (id, property_id, confirmation_code, channel, status, primary_guest_id,
                          check_in_date, check_out_date, nights, adults, children,
                          subtotal_amount, tax_amount, total_amount, payment_status,
                          created_at, confirmed_at, checked_in_at, checked_out_at)
SELECT v.id, 'hc-demo-01', v.code, v.channel, 'checked_out', v.guest,
       CURRENT_DATE - v.ci, CURRENT_DATE - v.co, v.ci - v.co, v.adults, 0,
       v.total, 0, v.total, 'paid',
       now() - (v.ci + 20) * interval '1 day', now() - (v.ci + 19) * interval '1 day',
       (CURRENT_DATE - v.ci + time '15:20') AT TIME ZONE 'America/Sao_Paulo',
       (CURRENT_DATE - v.co + time '11:05') AT TIME ZONE 'America/Sao_Paulo'
FROM (VALUES
  ('f110-r-01', 'MH-F110-01', 'direct',      'hg-f110-01', 22, 19, 2, 3300.00),
  ('f110-r-02', 'MH-F110-02', 'email',       'hg-f110-02', 18, 15, 1, 3300.00),
  ('f110-r-03', 'MH-F110-03', 'booking_com', 'hg-f110-03', 14, 12, 2, 2200.00),
  ('f110-r-04', 'MH-F110-04', 'phone',       'hg-f110-04', 11,  8, 1, 2100.00),
  ('f110-r-05', 'MH-F110-05', 'direct',      'hg-f110-05',  9,  6, 2, 3300.00),
  ('f110-r-06', 'MH-F110-06', 'whatsapp',    'hg-f110-06',  3,  1, 1, 1400.00),
  ('f110-r-07', 'MH-F110-07', 'expedia',     'hg-f110-07',  4,  1, 2, 3300.00)
) AS v(id, code, channel, guest, ci, co, adults, total)
WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
  AND EXISTS (SELECT 1 FROM hotel_guests WHERE id = v.guest)
ON CONFLICT (id) DO NOTHING;

INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, check_in_date, check_out_date,
                               nights, adults, children, rate_amount, total_amount, status)
SELECT 'f110-ri-' || right(r.id, 2), r.id, r.property_id, rt.id, NULL, r.check_in_date, r.check_out_date,
       r.nights, r.adults, 0, r.total_amount, r.total_amount, 'checked_out'
  FROM reservations r
  JOIN LATERAL (SELECT id FROM room_types WHERE property_id = r.property_id AND active ORDER BY display_order, id LIMIT 1) rt ON true
 WHERE r.id LIKE 'f110-r-%'
ON CONFLICT (id) DO NOTHING;

INSERT INTO folios (id, property_id, reservation_id, primary_guest_id, status, total_charges, total_payments, balance,
                    opened_at, closed_at, settled_at)
SELECT 'f110-f-' || right(r.id, 2), r.property_id, r.id, r.primary_guest_id, 'settled', 0, 0, 0,
       r.checked_in_at, r.checked_out_at, r.checked_out_at
  FROM reservations r
 WHERE r.id LIKE 'f110-r-%'
ON CONFLICT (id) DO NOTHING;

-- Lançamentos: diárias + extras + taxa de serviço 10% + pagamento total
INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount,
                         tax_amount, payment_method, fiscal_status, metadata)
SELECT v.id, v.folio, 'hc-demo-01', v.kind,
       (CURRENT_DATE - v.days_ago + time '23:00') AT TIME ZONE 'America/Sao_Paulo',
       v.description, 1, abs(v.amount), v.amount, 0, v.method, 'not_applicable', v.meta::jsonb
FROM (VALUES
  ('f110-fi-01-1', 'f110-f-01', 'room',    22, 'Diária — quarto 201 (Deluxe)',        1100.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-01-2', 'f110-f-01', 'room',    21, 'Diária — quarto 201 (Deluxe)',        1100.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-01-3', 'f110-f-01', 'room',    20, 'Diária — quarto 201 (Deluxe)',        1100.00, NULL, '{"nightIndex":3}'),
  ('f110-fi-01-4', 'f110-f-01', 'laundry', 20, 'Lavanderia · 4 peças',                  96.00, NULL, '{}'),
  ('f110-fi-01-p', 'f110-f-01', 'payment', 19, 'Pagamento · cartão de crédito',       -3735.60, 'card_credit', '{}'),
  ('f110-fi-02-1', 'f110-f-02', 'room',    18, 'Diária — quarto 301 (Suíte)',         1100.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-02-2', 'f110-f-02', 'room',    17, 'Diária — quarto 301 (Suíte)',         1100.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-02-3', 'f110-f-02', 'room',    16, 'Diária — quarto 301 (Suíte)',         1100.00, NULL, '{"nightIndex":3}'),
  ('f110-fi-02-4', 'f110-f-02', 'service', 16, 'Sala de reunião · meio período',       450.00, NULL, '{}'),
  ('f110-fi-02-p', 'f110-f-02', 'payment', 15, 'Faturado · Itaú Unibanco (city ledger)', -4125.00, 'bank_transfer', '{}'),
  ('f110-fi-03-1', 'f110-f-03', 'room',    14, 'Diária — quarto 203 (Deluxe)',        1100.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-03-2', 'f110-f-03', 'room',    13, 'Diária — quarto 203 (Deluxe)',        1100.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-03-p', 'f110-f-03', 'payment', 14, 'Pré-pago Booking.com',               -2200.00, 'ota_prepaid', '{}'),
  ('f110-fi-04-1', 'f110-f-04', 'room',    11, 'Diária — quarto 102 (Standard)',       700.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-04-2', 'f110-f-04', 'room',    10, 'Diária — quarto 102 (Standard)',       700.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-04-3', 'f110-f-04', 'room',     9, 'Diária — quarto 102 (Standard)',       700.00, NULL, '{"nightIndex":3}'),
  ('f110-fi-04-p', 'f110-f-04', 'payment',  8, 'Pix · Magazine Luiza',               -2310.00, 'pix', '{}'),
  ('f110-fi-05-1', 'f110-f-05', 'room',     9, 'Diária — quarto 302 (Suíte)',         1100.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-05-2', 'f110-f-05', 'room',     8, 'Diária — quarto 302 (Suíte)',         1100.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-05-3', 'f110-f-05', 'room',     7, 'Diária — quarto 302 (Suíte)',         1100.00, NULL, '{"nightIndex":3}'),
  ('f110-fi-05-4', 'f110-f-05', 'minibar',  7, 'Frigobar · espumante e águas',         186.00, NULL, '{}'),
  ('f110-fi-05-p', 'f110-f-05', 'payment',  6, 'Pagamento · cartão de crédito',       -3834.60, 'card_credit', '{}'),
  ('f110-fi-06-1', 'f110-f-06', 'room',     3, 'Diária — quarto 204 (Deluxe)',         700.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-06-2', 'f110-f-06', 'room',     2, 'Diária — quarto 204 (Deluxe)',         700.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-06-3', 'f110-f-06', 'extra',    2, 'Transfer aeroporto GRU',               280.00, NULL, '{}'),
  ('f110-fi-06-p', 'f110-f-06', 'payment',  1, 'Pix',                                 -1848.00, 'pix', '{}'),
  ('f110-fi-07-1', 'f110-f-07', 'room',     4, 'Diária — quarto 303 (Suíte)',         1100.00, NULL, '{"nightIndex":1}'),
  ('f110-fi-07-2', 'f110-f-07', 'room',     3, 'Diária — quarto 303 (Suíte)',         1100.00, NULL, '{"nightIndex":2}'),
  ('f110-fi-07-3', 'f110-f-07', 'room',     2, 'Diária — quarto 303 (Suíte)',         1100.00, NULL, '{"nightIndex":3}'),
  ('f110-fi-07-4', 'f110-f-07', 'service',  2, 'Spa · massagem relaxante 60 min',      320.00, NULL, '{}'),
  ('f110-fi-07-p', 'f110-f-07', 'payment',  1, 'Pré-pago Expedia',                   -3982.00, 'ota_prepaid', '{}')
) AS v(id, folio, kind, days_ago, description, amount, method, meta)
WHERE EXISTS (SELECT 1 FROM folios WHERE id = v.folio)
ON CONFLICT (id) DO NOTHING;

-- Taxa de serviço 10% (linha automática) — mesmo formato do recálculo
INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description, quantity, unit_price, amount,
                         tax_amount, tax_rate, tax_kind, tax_base, fiscal_status, metadata)
SELECT 'fi-ftx-' || f.id || '-service_fee', f.id, f.property_id, 'tax', f.closed_at - interval '10 minutes',
       'Taxa de serviço 10% (opcional)', 1, round(b.base * 0.10, 2), round(b.base * 0.10, 2), round(b.base * 0.10, 2),
       0.10, 'service_fee', b.base, 'not_applicable', '{"fiscal_auto":true}'::jsonb
  FROM folios f
  JOIN LATERAL (SELECT coalesce(sum(amount), 0) AS base FROM folio_items
                 WHERE folio_id = f.id AND kind IN ('room', 'extra', 'service', 'laundry', 'minibar')) b ON b.base > 0
 WHERE f.id LIKE 'f110-f-%'
   AND f.id <> 'f110-f-03'  -- hóspede recusou a taxa (dispensa registrada abaixo)
ON CONFLICT (id) DO NOTHING;

INSERT INTO fiscal_folio_waivers (folio_id, property_id, waive_service_fee, reason)
SELECT 'f110-f-03', 'hc-demo-01', true, 'Hóspede optou por não pagar a taxa de serviço'
WHERE EXISTS (SELECT 1 FROM folios WHERE id = 'f110-f-03')
ON CONFLICT (folio_id) DO NOTHING;

-- Totais coerentes com os itens
UPDATE folios f SET
  total_charges  = coalesce((SELECT sum(amount) FROM folio_items WHERE folio_id = f.id AND kind NOT IN ('payment', 'refund')), 0),
  total_payments = coalesce((SELECT -sum(amount) FROM folio_items WHERE folio_id = f.id AND kind IN ('payment', 'refund')), 0)
 WHERE f.id LIKE 'f110-f-%';
UPDATE folios SET balance = total_charges - total_payments WHERE id LIKE 'f110-f-%';

-- 14.3 Oito notas: 4 emitidas, 1 cancelada, 1 com erro, 2 processando.
--      Todas em modo demonstração (hotel demo sem token do emissor): "Consultar"
--      conclui as processando; "Reenviar" a com erro passa pelo emissor simulado.
INSERT INTO fiscal_invoices (
  id, property_id, folio_id, fb_order_id, reservation_id, doc_type,
  customer_name, customer_doc_type, customer_doc_number, customer_email,
  items, total_amount, service_amount, iss_rate, iss_amount, iss_retained, description,
  provider, external_id, provider_ref, nf_number, nf_series, rps_number, verification_code, access_key,
  status, provider_status, environment, simulated, error_message, cancellation_reason,
  issued_at, cancelled_at, cancel_requested_at, attempts, last_sync_at, created_at, updated_at,
  pdf_url, xml_url, tax_breakdown
)
SELECT v.id, 'hc-demo-01', v.folio, NULL, v.reservation, 'nfse',
       v.cname, v.cdoc_type, v.cdoc, v.cemail,
       coalesce((SELECT jsonb_agg(jsonb_build_object('folio_item_id', fi.id, 'kind', fi.kind, 'description', fi.description,
                                                     'quantity', fi.quantity, 'unit_price', fi.unit_price, 'total', fi.amount)
                                  ORDER BY fi.posted_at)
                   FROM folio_items fi WHERE fi.folio_id = v.folio AND fi.kind IN ('room', 'service', 'laundry', 'extra')), '[]'::jsonb),
       v.service, v.service, 5.00, round(v.service * 0.05, 2), v.retained,
       'Serviços de hospedagem · Reserva ' || v.code || ' | Item LC 116: 09.01 · ISS 5%: ' || fiscal_brl(round(v.service * 0.05, 2)),
       'simulated',
       CASE WHEN v.nf IS NOT NULL THEN 'demo-' || v.id END, v.id,
       v.nf, '1', v.rps, v.vcode, NULL,
       v.status, v.pstatus, 'sandbox', true, v.err, v.reason,
       CASE WHEN v.status IN ('issued', 'cancelled') THEN now() - v.issued_days * interval '1 day' END,
       CASE WHEN v.status = 'cancelled' THEN now() - (v.issued_days - 1) * interval '1 day' END,
       CASE WHEN v.status = 'cancelled' THEN now() - (v.issued_days - 1) * interval '1 day' END,
       CASE WHEN v.status = 'error' THEN 2 ELSE 1 END,
       now() - interval '20 minutes',
       now() - (v.issued_days + 0.02) * interval '1 day', now() - interval '20 minutes',
       CASE WHEN v.status IN ('issued', 'cancelled') THEN '/api/fiscal/invoices/' || v.id || '/document?kind=pdf' END,
       CASE WHEN v.status IN ('issued', 'cancelled') THEN '/api/fiscal/invoices/' || v.id || '/document?kind=xml' END,
       jsonb_build_object('service_amount', v.service, 'iss_rate', 5, 'iss_amount', round(v.service * 0.05, 2),
                          'tax_regime', 'simples_nacional', 'service_list_item', '09.01', 'cnae', '5510801')
FROM (VALUES
  ('inv-f110-01', 'f110-f-01', 'f110-r-01', 'MH-F110-01', 'Renata Albuquerque Siqueira', 'cpf', '52998224725',
   'renata.siqueira@gmail.com', 3396.00, false, 'issued', 'authorized', '2026000141', '141', 'K7Q2M9XA', NULL, NULL, 18.6),
  ('inv-f110-02', 'f110-f-02', 'f110-r-02', 'MH-F110-02', 'Itaú Unibanco S.A.', 'cnpj', '60701190000104',
   'notas.fiscais@itau-unibanco.com.br', 3750.00, false, 'issued', 'authorized', '2026000146', '146', 'P3W8T1ZC', NULL, NULL, 14.7),
  ('inv-f110-03', 'f110-f-03', 'f110-r-03', 'MH-F110-03', 'Beatriz Nogueira Prado', 'cpf', '11144477735',
   'bia.prado@outlook.com', 2200.00, false, 'issued', 'authorized', '2026000149', '149', 'H5N4R7QD', NULL, NULL, 11.6),
  ('inv-f110-04', 'f110-f-04', 'f110-r-04', 'MH-F110-04', 'Thiago Moreira Couto', 'cpf', '39053344705',
   'thiago.couto@magazineluiza.com.br', 2100.00, false, 'cancelled', 'cancelled', '2026000152', '152', 'M2B6X9LE', NULL,
   'Tomador incorreto: despesa corporativa, reemitida para o CNPJ da empresa', 7.7),
  ('inv-f110-05', 'f110-f-04', 'f110-r-04', 'MH-F110-04', 'Magazine Luiza S.A.', 'cnpj', '47960950000121',
   'fiscal@magazineluiza.com.br', 2100.00, false, 'queued', 'processing', NULL, '153', NULL, NULL, NULL, 6.9),
  ('inv-f110-06', 'f110-f-05', 'f110-r-05', 'MH-F110-05', 'Globo Comunicação e Participações S.A.', 'cnpj', '27865757000102',
   'contasapagar@g.globo', 3300.00, true, 'error', 'rejected', NULL, '155', NULL,
   'E160 · Item da lista de serviço 09.01 não habilitado no cadastro do prestador na prefeitura. Confirme com o contador.', NULL, 5.8)
) AS v(id, folio, reservation, code, cname, cdoc_type, cdoc, cemail, service, retained, status, pstatus, nf, rps, vcode,
       err, reason, issued_days)
WHERE EXISTS (SELECT 1 FROM folios WHERE id = v.folio)
ON CONFLICT (id) DO NOTHING;

-- NFC-e do restaurante Lume (emitida) e do bar Mirante (processando)
INSERT INTO fiscal_invoices (
  id, property_id, fb_order_id, reservation_id, doc_type, customer_name, customer_doc_type, customer_doc_number,
  items, total_amount, description, provider, external_id, provider_ref, nf_number, nf_series, access_key,
  status, provider_status, environment, simulated, issued_at, attempts, last_sync_at, created_at, updated_at,
  pdf_url, xml_url, public_url, tax_breakdown
)
SELECT v.id, o.property_id, o.id, o.reservation_id, 'nfce', v.cname, v.cdoc_type, v.cdoc,
       coalesce((SELECT jsonb_agg(jsonb_build_object('code', oi.menu_item_id, 'description', oi.item_name, 'quantity', oi.quantity,
                                                     'unit_price', oi.unit_price, 'total', oi.line_total,
                                                     'category', coalesce(c.kind, 'other'),
                                                     'ncm', CASE c.kind WHEN 'wine' THEN '22042100' WHEN 'cocktail' THEN '22089000'
                                                                        WHEN 'beer' THEN '22030000' WHEN 'beverage' THEN '22029900'
                                                                        ELSE '21069090' END,
                                                     'cfop', '5102') ORDER BY oi.added_at)
                   FROM fb_order_items oi
                   LEFT JOIN fb_menu_items mi ON mi.id = oi.menu_item_id
                   LEFT JOIN fb_categories c ON c.id = mi.category_id
                  WHERE oi.order_id = o.id AND oi.status <> 'cancelled'), '[]'::jsonb),
       coalesce((SELECT sum(oi.line_total) FROM fb_order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled'), 0)
         - coalesce(o.discount, 0),
       'Consumo · ' || coalesce(ou.name, 'A&B') || ' · Comanda ' || o.number,
       'simulated',
       CASE WHEN v.status = 'issued' THEN 'demo-' || v.id END, v.id, v.nf, '1', v.chave,
       v.status, v.pstatus, 'sandbox', true,
       CASE WHEN v.status = 'issued' THEN coalesce(o.closed_at, now()) + interval '2 minutes' END,
       1, now() - interval '15 minutes', coalesce(o.closed_at, now()) + interval '1 minute', now() - interval '15 minutes',
       CASE WHEN v.status = 'issued' THEN '/api/fiscal/invoices/' || v.id || '/document?kind=pdf' END,
       CASE WHEN v.status = 'issued' THEN '/api/fiscal/invoices/' || v.id || '/document?kind=xml' END,
       NULL,
       jsonb_build_object('subtotal', o.subtotal, 'discount', o.discount, 'service_charge', o.service_charge,
                          'service_charge_included', false, 'icms_cst', '102', 'icms_rate', 0, 'outlet', ou.name,
                          'payments', jsonb_build_array(jsonb_build_object('method', coalesce(o.payment_method, 'cash'),
                                                                           'amount', o.subtotal - coalesce(o.discount, 0))))
FROM (VALUES
  ('inv-f110-07', 'fb-ord-demo-004', 'Consumidor final', NULL, NULL, 'issued', 'authorized', '8841',
   '35' || to_char(CURRENT_DATE, 'YYMM') || '12345678000195650010000088411000088419'),
  ('inv-f110-08', 'fb-ord-demo-005', 'Consumidor final', 'cpf', '52998224725', 'queued', 'processing', NULL, NULL)
) AS v(id, order_id, cname, cdoc_type, cdoc, status, pstatus, nf, chave)
JOIN fb_orders o ON o.id = v.order_id AND o.property_id = 'hc-demo-01'
LEFT JOIN fb_outlets ou ON ou.id = o.outlet_id
ON CONFLICT (id) DO NOTHING;

-- Duas comandas fechadas aguardando NFC-e (Lume no Pix, Mirante em dinheiro)
INSERT INTO fb_orders (id, outlet_id, property_id, number, guests_count, guest_name, status, subtotal, service_charge,
                       discount, total, payment_method, opened_at, sent_at, closed_at)
SELECT v.id, v.outlet, 'hc-demo-01', v.num, v.guests, v.guest, 'closed', v.subtotal, round(v.subtotal * 0.10, 2), 0,
       round(v.subtotal * 1.10, 2), v.method,
       now() - v.hours_ago * interval '1 hour' - interval '95 minutes',
       now() - v.hours_ago * interval '1 hour' - interval '80 minutes',
       now() - v.hours_ago * interval '1 hour'
FROM (VALUES
  ('fb-ord-f110-01', 'fb-out-lume',    'F110-01', 2, 'Carolina e Rafael Monteiro', 708.00, 'pix',  20),
  ('fb-ord-f110-02', 'fb-out-mirante', 'F110-02', 3, 'Mesa varanda 4',             230.00, 'cash',  3)
) AS v(id, outlet, num, guests, guest, subtotal, method, hours_ago)
WHERE EXISTS (SELECT 1 FROM fb_outlets WHERE id = v.outlet AND property_id = 'hc-demo-01')
ON CONFLICT (id) DO NOTHING;

INSERT INTO fb_order_items (id, order_id, menu_item_id, property_id, item_name, unit_price, quantity, line_total,
                            station, status, added_at, served_at)
SELECT v.id, v.order_id, mi.id, 'hc-demo-01', mi.name, mi.price, v.qty, mi.price * v.qty, mi.station, 'served',
       o.opened_at + interval '5 minutes', o.opened_at + interval '40 minutes'
FROM (VALUES
  ('fb-oi-f110-01', 'fb-ord-f110-01', 'fb-itm-lume-burrata',    1),
  ('fb-oi-f110-02', 'fb-ord-f110-01', 'fb-itm-lume-bacalhau',   1),
  ('fb-oi-f110-03', 'fb-ord-f110-01', 'fb-itm-lume-anchio',     1),
  ('fb-oi-f110-04', 'fb-ord-f110-01', 'fb-itm-lume-tinto-port', 1),
  ('fb-oi-f110-05', 'fb-ord-f110-02', 'fb-itm-mira-aperol',     3),
  ('fb-oi-f110-06', 'fb-ord-f110-02', 'fb-itm-mira-bolinho',    1),
  ('fb-oi-f110-07', 'fb-ord-f110-02', 'fb-itm-mira-batata',     1),
  ('fb-oi-f110-08', 'fb-ord-f110-02', 'fb-itm-mira-heineken',   2)
) AS v(id, order_id, menu_item, qty)
JOIN fb_orders o ON o.id = v.order_id
JOIN fb_menu_items mi ON mi.id = v.menu_item
ON CONFLICT (id) DO NOTHING;

-- Itens dos folios faturados refletem o status fiscal
UPDATE folio_items fi SET fiscal_status = 'accepted', fiscal_document_ref = inv.nf_number
  FROM fiscal_invoices inv, jsonb_array_elements(inv.items) x
 WHERE inv.id IN ('inv-f110-01', 'inv-f110-02', 'inv-f110-03') AND x->>'folio_item_id' = fi.id;
UPDATE folio_items fi SET fiscal_status = 'submitted'
  FROM fiscal_invoices inv, jsonb_array_elements(inv.items) x
 WHERE inv.id = 'inv-f110-05' AND x->>'folio_item_id' = fi.id;
UPDATE folio_items fi SET fiscal_status = 'rejected'
  FROM fiscal_invoices inv, jsonb_array_elements(inv.items) x
 WHERE inv.id = 'inv-f110-06' AND x->>'folio_item_id' = fi.id;

-- Linha do tempo das notas
INSERT INTO fiscal_invoice_events (id, invoice_id, property_id, kind, message, created_at)
SELECT v.id, v.inv, 'hc-demo-01', v.kind, v.message, inv.created_at + v.offset_min * interval '1 minute'
FROM (VALUES
  ('fie-f110-01a', 'inv-f110-01', 'queued',    'NFS-e preparada a partir do folio f110-f-01', 0),
  ('fie-f110-01b', 'inv-f110-01', 'issued',    'Autorizada (modo demonstração) · nº 2026000141', 1),
  ('fie-f110-02a', 'inv-f110-02', 'queued',    'NFS-e preparada a partir do folio f110-f-02 · tomador PJ', 0),
  ('fie-f110-02b', 'inv-f110-02', 'issued',    'Autorizada (modo demonstração) · nº 2026000146', 1),
  ('fie-f110-03a', 'inv-f110-03', 'queued',    'NFS-e preparada a partir do folio f110-f-03', 0),
  ('fie-f110-03b', 'inv-f110-03', 'issued',    'Autorizada (modo demonstração) · nº 2026000149', 1),
  ('fie-f110-04a', 'inv-f110-04', 'queued',    'NFS-e preparada a partir do folio f110-f-04', 0),
  ('fie-f110-04b', 'inv-f110-04', 'issued',    'Autorizada (modo demonstração) · nº 2026000152', 1),
  ('fie-f110-04c', 'inv-f110-04', 'cancel_requested', 'Tomador incorreto: despesa corporativa, reemitida para o CNPJ da empresa', 1440),
  ('fie-f110-04d', 'inv-f110-04', 'cancelled', 'Cancelamento homologado (modo demonstração)', 1441),
  ('fie-f110-05a', 'inv-f110-05', 'queued',    'NFS-e de substituição preparada · Magazine Luiza S.A.', 0),
  ('fie-f110-05b', 'inv-f110-05', 'sent',      'Enviada ao emissor (modo demonstração) · aguardando prefeitura de São Paulo', 1),
  ('fie-f110-06a', 'inv-f110-06', 'queued',    'NFS-e preparada a partir do folio f110-f-05 · ISS retido pelo tomador', 0),
  ('fie-f110-06b', 'inv-f110-06', 'error',     'E160 · Item da lista de serviço 09.01 não habilitado no cadastro do prestador', 2),
  ('fie-f110-07a', 'inv-f110-07', 'queued',    'NFC-e preparada da comanda do Lume', 0),
  ('fie-f110-07b', 'inv-f110-07', 'issued',    'Autorizada (modo demonstração) · nº 8841', 1),
  ('fie-f110-08a', 'inv-f110-08', 'queued',    'NFC-e preparada da comanda do Mirante · CPF na nota', 0),
  ('fie-f110-08b', 'inv-f110-08', 'sent',      'Enviada ao emissor (modo demonstração) · aguardando SEFAZ-SP', 1)
) AS v(id, inv, kind, message, offset_min)
JOIN fiscal_invoices inv ON inv.id = v.inv
ON CONFLICT (id) DO NOTHING;

-- 14.4 Fichas FNRH (hóspedes in-house e estadias encerradas)
INSERT INTO fnrh_records (
  id, property_id, reservation_id, hotel_guest_id, is_primary, full_name, document_type, document_number,
  nationality, residence_country, birth_date, gender, race, disability, email, phone,
  cep, street, street_number, neighborhood, city_ibge, city_name, state,
  guardian_name, guardian_document_type, guardian_document_number,
  travel_purpose, transport, status, sync_mode, gov_reservation_id, gov_guest_id, sent_at, checked_in_at, checked_out_at,
  last_error, consent_at, created_at
)
SELECT v.id, r.property_id, r.id, v.guest, v.is_primary, v.name, v.doc_type, v.doc,
       v.nat, v.res_country, v.birth, v.gender, v.race, v.disability, v.email, v.phone,
       v.cep, v.street, v.num, v.bairro, v.ibge, v.city, v.uf,
       v.guardian_name, v.guardian_type, v.guardian_doc,
       v.purpose, v.transport, v.status, v.sync_mode,
       CASE WHEN v.sync_mode IS NOT NULL THEN 'demo-' || md5(r.id)::uuid::text END,
       CASE WHEN v.sync_mode IS NOT NULL THEN md5(v.id)::uuid::text END,
       CASE WHEN v.sync_mode IS NOT NULL THEN coalesce(r.checked_in_at, now() - interval '1 day') + interval '12 minutes' END,
       CASE WHEN v.status IN ('checked_in', 'checked_out') THEN r.checked_in_at END,
       CASE WHEN v.status = 'checked_out' THEN r.checked_out_at END,
       v.err, coalesce(r.checked_in_at, now()), coalesce(r.checked_in_at, now() - interval '1 day')
FROM (VALUES
  ('fnrh-f110-01', 's95-r-01', 'hg-s95-01', true,  'Eduardo Marques Pinto', 'CPF', '12345678909', 'BR', 'BR', DATE '1972-06-21', 'HOMEM', 'BRANCA', 'NAO',
   'eduardo.marques@uhnw.com', '+5511999001122', '01452000', 'Av. Brigadeiro Faria Lima', '2232', 'Jardim Paulistano', 3550308, 'São Paulo', 'SP',
   NULL, NULL, NULL, 'NEGOCIOS', 'AUTOMOVEL', 'checked_in', 'simulated', NULL),
  ('fnrh-f110-02', 's95-r-02', 'hg-s95-05', true,  'Mariana Toledo Vasconcellos', 'CPF', '34567890123', 'BR', 'BR', DATE '1988-10-03', 'MULHER', 'PARDA', 'NAO',
   'mariana.toledo@gmail.com', '+5531988776655', '30140071', 'Rua da Bahia', '1148', 'Centro', 3106200, 'Belo Horizonte', 'MG',
   NULL, NULL, NULL, 'LAZER_FERIAS', 'AVIAO', 'checked_in', 'simulated', NULL),
  ('fnrh-f110-03', 's95-r-04', 'hg-s95-02', true,  'Francesca Bianchi', 'PASSAPORTE', 'YA1234567', 'IT', 'IT', DATE '1985-04-17', 'MULHER', 'BRANCA', 'NAO',
   'francesca.bianchi@gmail.com', '+393471234567', NULL, NULL, NULL, NULL, NULL, 'Milão', NULL,
   NULL, NULL, NULL, 'LAZER_FERIAS', 'AVIAO', 'ready', NULL, NULL),
  ('fnrh-f110-04', 's95-r-05', 'hg-s95-04', true,  'Jonathan Pierce', 'PASSAPORTE', 'US7777888', 'US', 'US', DATE '1976-12-09', 'HOMEM', 'BRANCA', 'NAO',
   'jpierce@goldman.com', '+12125551234', NULL, NULL, NULL, NULL, NULL, 'Nova York', NULL,
   NULL, NULL, NULL, 'NEGOCIOS', 'AVIAO', 'error', NULL,
   'HTTP 400 · Credenciais FNRH ausentes neste hotel. Conecte a API ou envie pelo portal.'),
  ('fnrh-f110-05', 's95-r-06', 'hg-s95-06', true,  'Charlotte Beaumont', 'PASSAPORTE', 'FR9988776', 'FR', 'FR', NULL, 'MULHER', NULL, NULL,
   'c.beaumont@outlook.com', NULL, NULL, NULL, NULL, NULL, NULL, 'Lyon', NULL,
   NULL, NULL, NULL, 'LAZER_FERIAS', NULL, 'incomplete', NULL, NULL),
  ('fnrh-f110-06', 's95-r-07', 'hg-s95-07', true,  'André Luiz Silva', 'CPF', '45678901234', 'BR', 'BR', DATE '1983-08-30', 'HOMEM', 'PARDA', 'NAO',
   'andre.silva@hotmail.com', '+5519991112233', '13015904', 'Rua Barão de Jaguara', '1481', 'Centro', 3509502, 'Campinas', 'SP',
   NULL, NULL, NULL, 'LAZER_FERIAS', 'AUTOMOVEL', 'checked_in', 'simulated', NULL),
  ('fnrh-f110-07', 's95-r-07', NULL,        false, 'Laura Mendes Silva', 'CPF', '84434895000', 'BR', 'BR', (CURRENT_DATE - interval '9 years')::date, 'MULHER', 'PARDA', 'NAO',
   'andre.silva@hotmail.com', NULL, '13015904', 'Rua Barão de Jaguara', '1481', 'Centro', 3509502, 'Campinas', 'SP',
   'André Luiz Silva', 'CPF', '45678901234', 'LAZER_FERIAS', 'AUTOMOVEL', 'ready', NULL, NULL),
  ('fnrh-f110-08', 'f110-r-01', 'hg-f110-01', true, 'Renata Albuquerque Siqueira', 'CPF', '52998224725', 'BR', 'BR', DATE '1984-03-12', 'MULHER', 'BRANCA', 'NAO',
   'renata.siqueira@gmail.com', '+5511987654321', '01426001', 'Rua Oscar Freire', '455', 'Cerqueira César', 3550308, 'São Paulo', 'SP',
   NULL, NULL, NULL, 'LAZER_FERIAS', 'AUTOMOVEL', 'checked_out', 'simulated', NULL),
  ('fnrh-f110-09', 'f110-r-02', 'hg-f110-02', true, 'Marcelo Tavares Lins', 'CPF', '16899535009', 'BR', 'BR', DATE '1979-11-02', 'HOMEM', 'BRANCA', 'NAO',
   'marcelo.lins@itau-unibanco.com.br', '+5511991230001', '04538132', 'Av. Brigadeiro Faria Lima', '3500', 'Itaim Bibi', 3550308, 'São Paulo', 'SP',
   NULL, NULL, NULL, 'NEGOCIOS', 'AVIAO', 'checked_out', 'manual', NULL)
) AS v(id, reservation, guest, is_primary, name, doc_type, doc, nat, res_country, birth, gender, race, disability, email, phone,
       cep, street, num, bairro, ibge, city, uf, guardian_name, guardian_type, guardian_doc, purpose, transport, status, sync_mode, err)
JOIN reservations r ON r.id = v.reservation AND r.property_id = 'hc-demo-01'
ON CONFLICT (id) DO NOTHING;

-- Campos faltantes calculados pela mesma regra do RPC
UPDATE fnrh_records fr SET missing_fields = fnrh_missing_fields(fr, r.check_in_date)
  FROM reservations r
 WHERE r.id = fr.reservation_id AND fr.id LIKE 'fnrh-f110-%';

-- Envios registrados (log oficial)
INSERT INTO government_submissions (id, property_id, guest_id, reservation_id, kind, provider, protocol_number, payload,
                                    status, sent_at, accepted_at, created_at)
SELECT 'gs-fnrh-f110-' || right(fr.id, 2), fr.property_id, fr.hotel_guest_id, fr.reservation_id, 'fnrh',
       CASE fr.sync_mode WHEN 'manual' THEN 'manual' ELSE 'simulated' END, fr.gov_reservation_id,
       jsonb_build_object('record_id', fr.id, 'action', 'register'), 'accepted', fr.sent_at, fr.sent_at, fr.sent_at
  FROM fnrh_records fr
 WHERE fr.id LIKE 'fnrh-f110-%' AND fr.sync_mode IS NOT NULL
ON CONFLICT (id) DO NOTHING;

UPDATE hotel_guests hg SET fnrh_sent = true, fnrh_sent_at = fr.sent_at, fnrh_reference = fr.gov_reservation_id
  FROM fnrh_records fr
 WHERE fr.hotel_guest_id = hg.id AND fr.id LIKE 'fnrh-f110-%' AND fr.sync_mode IS NOT NULL AND NOT hg.fnrh_sent;

-- 14.5 Folios abertos do demo passam a ter a taxa de serviço automática
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM folios WHERE property_id = 'hc-demo-01' AND status = 'open' LOOP
    PERFORM fiscal_recalc_folio_taxes(r.id, true);
  END LOOP;
END;
$$;

COMMIT;
