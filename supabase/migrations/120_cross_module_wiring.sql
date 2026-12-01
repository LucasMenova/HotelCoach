-- Migration 120: costura entre módulos criados em paralelo (107–119).
--
--   1. FNRH ← check-in online. fnrh_reservation_get (110) passa a usar
--      reservation_pre_checkin_data.fnrh (117, campos FNRH v2 no domínio
--      oficial) como pré-preenchimento da sugestão do titular. Só entra em
--      `suggestions` (hóspedes ainda sem ficha); fichas salvas pela equipe
--      (`records`) nunca são tocadas. Reserva sem cadastro do titular mas
--      com check-in online ganha sugestão montada do envio. Mesma
--      assinatura, mesmo formato (chave nova opcional `prefill_source`).
--   2. LGPD. privacy__anonymize_guest (112) também limpa fnrh, assinatura,
--      nome do signatário e IP/UA do aceite (117) e purga as fotos de
--      documento do bucket `checkin-documents` (purge_reason 'lgpd').
--      privacy_guest_export inclui metadados das fotos e as fichas FNRH.
--      Backfill para titulares anonimizados antes desta migration.
--      anonymize_profile/export_user_data (115) são de USUÁRIO da equipe
--      (auth.users), não de hóspede: contrato das rotas /api/account/*
--      intocado.
--   3. api_v1_availability (111) deriva de pms_inventory_grid (114):
--      room_blocks por data, holds de grupo/evento, kill switch
--      (sales_stops) e, havendo motor direto (116), holds ativos de
--      booking_hold_rooms. Saída igual + campos aditivos.
--   4. payment_events_select alinhada a payments (owner/manager, 115).
--   5. pg_cron: mobius-loyalty-expire, mobius-privacy-retention,
--      mobius-checkin-documents-purge (função nova
--      checkin_documents_purge_expired, só service_role).
--   6. Eventos: pre_checkin.documents_purged, cron.job_completed.
--
-- Storage: o Supabase pode bloquear DELETE direto em storage.objects
-- (trigger storage.protect_delete). A purga tenta o DELETE; se o banco
-- recusar, a linha NÃO é marcada como purgada e fica vencida
-- (expires_at = now()) para a purga oportunista das rotas /api/checkin/*
-- (Storage API) concluir. Nada fica marcado como apagado sem ter sido.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 0. Helpers
-- ═══════════════════════════════════════════════════════════════════

-- Campos FNRH v2 do check-in online, filtrados pelo domínio de fnrh_records.
CREATE OR REPLACE FUNCTION fnrh__precheckin_extra(p_fnrh jsonb)
RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  WITH f AS (
    SELECT CASE WHEN jsonb_typeof(p_fnrh) = 'object' THEN p_fnrh ELSE '{}'::jsonb END AS j
  ), v AS (
    SELECT
      nullif(left(trim(j ->> 'social_name'), 200), '') AS social_name,
      CASE WHEN upper(j ->> 'race') IN ('AMARELA', 'BRANCA', 'INDIGENA', 'PARDA', 'PRETA', 'NAOINFORMAR')
           THEN upper(j ->> 'race') END AS race,
      CASE WHEN upper(j ->> 'disability') IN ('SIM', 'NAO', 'NAOINFORMAR') THEN upper(j ->> 'disability') END AS disability,
      CASE WHEN upper(j ->> 'disability') = 'SIM'
            AND upper(j ->> 'disability_type') IN ('FISICA', 'AUDITIVA_SURDEZ', 'VISUAL', 'INTELECTUAL', 'MULTIPLA')
           THEN upper(j ->> 'disability_type') END AS disability_type,
      CASE WHEN upper(j ->> 'gender') IN ('HOMEM', 'MULHER', 'OUTRO', 'NAOINFORMADO') THEN upper(j ->> 'gender') END AS gender,
      CASE WHEN upper(j ->> 'gender') = 'OUTRO' THEN nullif(left(trim(j ->> 'gender_description'), 100), '') END AS gender_description,
      nullif(left(trim(j ->> 'street_number'), 20), '') AS street_number,
      nullif(left(trim(j ->> 'complement'), 120), '') AS complement,
      nullif(left(trim(j ->> 'neighborhood'), 120), '') AS neighborhood,
      CASE WHEN regexp_replace(coalesce(j ->> 'city_ibge', ''), '\D', '', 'g') ~ '^[1-5][0-9]{6}$'
           THEN regexp_replace(j ->> 'city_ibge', '\D', '', 'g')::integer END AS city_ibge,
      CASE WHEN upper(j ->> 'travel_purpose') IN ('COMPRAS', 'CONGRESSO_FEIRA', 'ESTUDOS_CURSOS', 'LAZER_FERIAS',
                                                  'NEGOCIOS', 'PARENTES_AMIGOS', 'RELIGIAO', 'SAUDE')
           THEN upper(j ->> 'travel_purpose') END AS travel_purpose,
      CASE WHEN upper(j ->> 'transport') IN ('ONIBUS', 'AUTOMOVEL', 'AVIAO', 'MOTO', 'NAVIO_BARCO', 'PE', 'TREM', 'BICICLETA')
           THEN upper(j ->> 'transport') END AS transport,
      nullif(left(trim(j ->> 'guardian_name'), 200), '') AS guardian_name,
      CASE WHEN upper(j ->> 'guardian_document_type') IN ('CPF', 'PASSAPORTE') THEN upper(j ->> 'guardian_document_type') END
        AS guardian_document_type,
      CASE WHEN upper(j ->> 'guardian_document_type') = 'CPF'
           THEN nullif(regexp_replace(coalesce(j ->> 'guardian_document_number', ''), '\D', '', 'g'), '')
           ELSE nullif(upper(regexp_replace(coalesce(j ->> 'guardian_document_number', ''), '\s', '', 'g')), '') END
        AS guardian_document_number
    FROM f
  )
  SELECT jsonb_strip_nulls(to_jsonb(v)) FROM v
$$;

-- Apaga fotos do check-in online do bucket e marca a linha. Interna.
-- Retorna {purged, storage_pending}. Emite pre_checkin.documents_purged.
CREATE OR REPLACE FUNCTION checkin_online__purge_documents(p_ids text[], p_reason text DEFAULT 'retention')
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  d          record;
  v_reason   text := CASE WHEN p_reason IN ('retention', 'replaced', 'manual', 'lgpd') THEN p_reason ELSE 'retention' END;
  v_storage  boolean := to_regclass('storage.objects') IS NOT NULL;
  v_ok       boolean;
  v_done     text[] := '{}';
  v_pending  integer := 0;
BEGIN
  FOR d IN
    SELECT x.id, x.storage_bucket, x.storage_path FROM pre_checkin_documents x
     WHERE x.id = ANY (coalesce(p_ids, '{}'::text[])) AND x.purged_at IS NULL
     ORDER BY x.id
     FOR UPDATE
  LOOP
    v_ok := true;
    IF v_storage THEN
      BEGIN
        PERFORM set_config('storage.allow_delete_query', 'true', true);
        EXECUTE 'DELETE FROM storage.objects WHERE bucket_id = $1 AND name = $2' USING d.storage_bucket, d.storage_path;
        PERFORM set_config('storage.allow_delete_query', 'false', true);
      EXCEPTION WHEN OTHERS THEN
        v_ok := false;
      END;
    END IF;
    IF v_ok THEN
      UPDATE pre_checkin_documents SET purged_at = now(), purge_reason = v_reason WHERE id = d.id;
      v_done := v_done || d.id;
    ELSE
      UPDATE pre_checkin_documents SET expires_at = least(expires_at, now()) WHERE id = d.id;
      v_pending := v_pending + 1;
    END IF;
  END LOOP;

  IF cardinality(v_done) > 0 THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    SELECT 'pre_checkin.documents_purged', 'operations', x.property_id,
           coalesce(auth.uid()::text, 'system'), CASE WHEN auth.uid() IS NULL THEN 'system' ELSE user_role_for(x.property_id) END,
           'pre_checkin_document', CASE WHEN count(*) = 1 THEN min(x.id) END,
           jsonb_build_object('count', count(*), 'reason', v_reason,
                              'reservation_ids', to_jsonb(array_agg(DISTINCT x.reservation_id)))
      FROM pre_checkin_documents x WHERE x.id = ANY (v_done)
     GROUP BY x.property_id;
  END IF;

  RETURN jsonb_build_object('purged', cardinality(v_done), 'storage_pending', v_pending);
END;
$$;

-- Purga por retenção (cron mobius-checkin-documents-purge). Só service_role.
CREATE OR REPLACE FUNCTION checkin_documents_purge_expired(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ids text[];
BEGIN
  SELECT coalesce(array_agg(id), '{}') INTO v_ids
    FROM (SELECT id FROM pre_checkin_documents
           WHERE purged_at IS NULL AND expires_at < now()
           ORDER BY expires_at
           LIMIT greatest(1, least(coalesce(p_limit, 200), 1000))) x;
  IF cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'due', 0, 'purged', 0, 'storage_pending', 0);
  END IF;
  RETURN jsonb_build_object('ok', true, 'due', cardinality(v_ids)) || checkin_online__purge_documents(v_ids, 'retention');
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 1. FNRH ← check-in online
-- ═══════════════════════════════════════════════════════════════════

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
  v_fnrh       jsonb := '{}'::jsonb;
  v_fnrh_low   jsonb := '{}'::jsonb;
  v_fnrh_high  jsonb := '{}'::jsonb;
  v_orphan     jsonb;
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

  -- 120: campos FNRH v2 coletados no check-in online (117). Só chaves e
  -- valores do domínio oficial: valor inválido não chega ao formulário nem
  -- derruba o fnrh_record_save com check_violation.
  IF v_has_pre THEN
    v_fnrh := fnrh__precheckin_extra(v_pre.fnrh);
    -- Cadastro do hóspede vence o pré-check-in, exceto motivo e transporte:
    -- o domínio oficial informado pelo hóspede vence o mapeamento legado.
    v_fnrh_high := jsonb_strip_nulls(jsonb_build_object('travel_purpose', v_fnrh -> 'travel_purpose',
                                                        'transport', v_fnrh -> 'transport'));
    v_fnrh_low  := v_fnrh - 'travel_purpose' - 'transport';
    IF v_fnrh <> '{}'::jsonb THEN
      v_fnrh_high := v_fnrh_high || jsonb_build_object('prefill_source', 'pre_checkin');
    END IF;
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(fr) ORDER BY fr.is_primary DESC, fr.created_at), '[]'::jsonb)
    INTO v_records FROM fnrh_records fr WHERE fr.reservation_id = p_reservation_id;

  SELECT coalesce(jsonb_agg(
           CASE WHEN g.id = v_res.primary_guest_id THEN v_fnrh_low ELSE '{}'::jsonb END
           || jsonb_strip_nulls(jsonb_build_object(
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
         ))
           || CASE WHEN g.id = v_res.primary_guest_id THEN v_fnrh_high ELSE '{}'::jsonb END
         ORDER BY g.id = v_res.primary_guest_id DESC, g.full_name), '[]'::jsonb)
    INTO v_suggest
    FROM hotel_guests g
   WHERE (g.id = v_res.primary_guest_id
          OR g.id IN (SELECT gs.hotel_guest_id FROM guest_stays gs
                        JOIN reservation_items ri ON ri.id = gs.reservation_item_id
                       WHERE ri.reservation_id = p_reservation_id))
     AND NOT EXISTS (SELECT 1 FROM fnrh_records fr WHERE fr.reservation_id = p_reservation_id AND fr.hotel_guest_id = g.id);

  -- 120: reserva sem cadastro do titular (ex.: OTA ainda não vinculada),
  -- mas com check-in online enviado: sugere a ficha a partir do envio.
  IF v_has_pre
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_suggest) s WHERE (s ->> 'is_primary')::boolean)
     AND NOT EXISTS (SELECT 1 FROM fnrh_records fr WHERE fr.reservation_id = p_reservation_id AND fr.is_primary)
     AND NOT EXISTS (SELECT 1 FROM fnrh_records fr WHERE fr.reservation_id = p_reservation_id
                                                     AND fr.hotel_guest_id = v_res.primary_guest_id) THEN
    v_orphan := v_fnrh_low || jsonb_strip_nulls(jsonb_build_object(
      'is_primary', true,
      'full_name', nullif(trim(coalesce(v_pre.full_name, '')), ''),
      'document_type', CASE lower(coalesce(v_pre.document_type, '')) WHEN 'cpf' THEN 'CPF'
                         WHEN 'passport' THEN 'PASSAPORTE' WHEN 'foreign_id' THEN 'PASSAPORTE' END,
      'document_number', CASE WHEN lower(coalesce(v_pre.document_type, '')) = 'cpf'
                              THEN nullif(regexp_replace(coalesce(v_pre.document_number, ''), '\D', '', 'g'), '')
                              ELSE nullif(trim(coalesce(v_pre.document_number, '')), '') END,
      'nationality', upper(coalesce(CASE WHEN length(trim(coalesce(v_pre.nationality, ''))) = 2 THEN trim(v_pre.nationality) END,
                                    CASE WHEN length(trim(coalesce(v_pre.document_country, ''))) = 2 THEN trim(v_pre.document_country) END,
                                    'BR')),
      'residence_country', upper(coalesce(CASE WHEN length(trim(coalesce(v_pre.country, ''))) = 2 THEN trim(v_pre.country) END, 'BR')),
      'birth_date', v_pre.date_of_birth,
      'gender', CASE v_pre.gender WHEN 'male' THEN 'HOMEM' WHEN 'female' THEN 'MULHER' WHEN 'other' THEN 'OUTRO'
                                  WHEN 'prefer_not_say' THEN 'NAOINFORMADO' END,
      'email', v_pre.email,
      'phone', v_pre.phone,
      'street', v_pre.address,
      'city_name', v_pre.city,
      'state', CASE WHEN length(trim(coalesce(v_pre.state, ''))) = 2 THEN upper(trim(v_pre.state)) END,
      'cep', nullif(regexp_replace(coalesce(v_pre.zip_code, ''), '\D', '', 'g'), ''),
      'travel_purpose', v_purpose,
      'transport', v_transport
    )) || v_fnrh_high || jsonb_build_object('prefill_source', 'pre_checkin');
    IF v_orphan ? 'full_name' THEN
      v_suggest := jsonb_build_array(v_orphan) || v_suggest;
    END IF;
  END IF;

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

-- ═══════════════════════════════════════════════════════════════════
-- 2. LGPD · anonimização e exportação cobrem o check-in online (117)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION privacy__anonymize_guest(
  p_property_id text,
  p_guest_id    text,
  p_request_id  text DEFAULT NULL,
  p_reason      text DEFAULT 'Solicitação do titular — Art. 18 LGPD'
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_g          hotel_guests%ROWTYPE;
  v_actor      text := crm__actor();
  v_months     integer := privacy__retention_months(p_property_id, 'fiscal_documents');
  v_last       date;
  v_until      date;
  v_label      text;
  v_keep_id    boolean;
  v_res_ids    text[];
  v_n_res      integer := 0;
  v_n_comm     integer := 0;
  v_n_pre      integer := 0;
  v_n_photos   integer := 0;
  v_n_misc     integer := 0;
  v_member     loyalty_members%ROWTYPE;
  v_purpose    text;
  v_conv_ids   text[] := '{}';
  v_n_conv     integer := 0;
  v_n_msg      integer := 0;
  v_scrub      jsonb := '{}'::jsonb;
  v_n_sign     integer := 0;
  v_doc_ids    text[] := '{}';
  v_docs       jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO v_g FROM hotel_guests WHERE id = p_guest_id AND property_id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM reservations r
              WHERE r.primary_guest_id = p_guest_id
                AND (r.status = 'checked_in'
                     OR (r.status IN ('confirmed', 'tentative') AND r.check_out_date >= CURRENT_DATE))) THEN
    RAISE EXCEPTION 'active_reservations' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(r.id), '{}') INTO v_res_ids FROM reservations r WHERE r.primary_guest_id = p_guest_id;
  SELECT max(r.check_out_date) INTO v_last FROM reservations r
   WHERE r.primary_guest_id = p_guest_id AND r.status = 'checked_out';
  IF v_last IS NOT NULL AND (v_last + make_interval(months => v_months))::date > CURRENT_DATE THEN
    v_until := (v_last + make_interval(months => v_months))::date;
  END IF;
  v_keep_id := v_until IS NOT NULL;
  v_label := 'Titular anonimizado · ' || upper(substr(md5(p_guest_id), 1, 6));

  UPDATE hotel_guests SET
    full_name       = CASE WHEN v_keep_id THEN full_name ELSE v_label END,
    document_type   = CASE WHEN v_keep_id THEN document_type ELSE NULL END,
    document_number = CASE WHEN v_keep_id THEN document_number ELSE NULL END,
    date_of_birth = NULL, gender = NULL, email = NULL, phone = NULL,
    address_line1 = NULL, address_line2 = NULL, city = NULL, state = NULL, zip_code = NULL,
    notes = NULL, habitue_notes = NULL, tags = '{}', photo_url = NULL, profession = NULL,
    is_habitue = false, is_incognito = false, marketing_opt_in = false, loyalty_tier = NULL,
    anonymized_at = coalesce(anonymized_at, now()),
    privacy_retained_until = v_until
  WHERE id = p_guest_id;

  -- Reservas: valores ficam (fiscal); texto livre e payload de OTA saem.
  UPDATE reservations SET special_requests = NULL, internal_notes = NULL, source_metadata = '{}'::jsonb
   WHERE id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_res = ROW_COUNT;

  UPDATE reservation_communications
     SET recipient = '[removido · LGPD]', subject = '[removido · LGPD]', content = '[conteúdo removido por solicitação do titular]',
         metadata = '{}'::jsonb
   WHERE guest_id = p_guest_id OR reservation_id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_comm = ROW_COUNT;

  SELECT count(*) INTO v_n_photos FROM reservation_pre_checkin_data d
   WHERE d.reservation_id = ANY (v_res_ids) AND d.document_photo_path IS NOT NULL;
  SELECT count(*) INTO v_n_sign FROM reservation_pre_checkin_data d
   WHERE d.reservation_id = ANY (v_res_ids) AND (d.signature_svg IS NOT NULL OR d.acceptance_ip IS NOT NULL);
  -- 117: ficha FNRH v2 coletada no check-in online, traço da assinatura e
  -- metadados do aceite (IP/UA) saem; hashes e versão dos termos ficam
  -- (prova do aceite sem dado pessoal).
  UPDATE reservation_pre_checkin_data SET
    fnrh = '{}'::jsonb, signature_svg = NULL, signer_name = NULL,
    acceptance_ip = NULL, acceptance_user_agent = NULL,
    full_name = CASE WHEN v_keep_id THEN full_name ELSE v_label END,
    document_number = CASE WHEN v_keep_id THEN document_number ELSE NULL END,
    date_of_birth = NULL, gender = NULL, profession = NULL, email = NULL, phone = NULL, address = NULL,
    city = NULL, state = NULL, zip_code = NULL, companions = '[]'::jsonb, document_photo_path = NULL,
    travel_origin_city = NULL, travel_destination_city = NULL, marketing_opt_in = false
   WHERE reservation_id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_pre = ROW_COUNT;

  -- 117: fotos de documento do check-in online (bucket checkin-documents).
  SELECT coalesce(array_agg(x.id), '{}') INTO v_doc_ids FROM pre_checkin_documents x
   WHERE x.reservation_id = ANY (v_res_ids) AND x.purged_at IS NULL;
  IF cardinality(v_doc_ids) > 0 THEN
    v_docs := checkin_online__purge_documents(v_doc_ids, 'lgpd');
  END IF;

  UPDATE reservation_post_stay_surveys SET feedback = NULL WHERE guest_id = p_guest_id AND feedback IS NOT NULL;
  UPDATE marketing_campaign_recipients SET email_snapshot = NULL, phone_snapshot = NULL WHERE guest_id = p_guest_id;
  UPDATE reservation_waitlist SET contact_name = v_label, contact_phone = NULL, contact_email = NULL, notes = NULL
   WHERE guest_id = p_guest_id;
  UPDATE lost_and_found SET claimed_by_document = NULL, claimed_notes = NULL WHERE guest_id = p_guest_id;
  UPDATE spa_appointments SET guest_phone = NULL, guest_email = NULL, notes = NULL,
         guest_name = CASE WHEN v_keep_id THEN guest_name ELSE v_label END
   WHERE reservation_id = ANY (v_res_ids);
  GET DIAGNOSTICS v_n_misc = ROW_COUNT;
  UPDATE mob_ride_requests SET guest_phone = NULL, guest_email = NULL, special_requests = NULL,
         guest_name = CASE WHEN v_keep_id THEN guest_name ELSE v_label END
   WHERE reservation_id = ANY (v_res_ids);
  UPDATE fb_orders SET guest_name = CASE WHEN v_keep_id THEN guest_name ELSE v_label END, notes = NULL
   WHERE reservation_id = ANY (v_res_ids) AND guest_name IS NOT NULL;

  -- Inbox (migration 107): conversas e mensagens de WhatsApp/e-mail/SMS.
  -- v_g ainda guarda e-mail/telefone originais (lidos antes do UPDATE).
  v_conv_ids := privacy__guest_inbox_ids(p_property_id, p_guest_id, v_res_ids, v_g.email, v_g.phone);
  IF cardinality(v_conv_ids) > 0 THEN
    UPDATE inbox_messages
       SET body = '[mensagem removida por solicitação do titular]', subject = NULL, metadata = '{}'::jsonb
     WHERE conversation_id = ANY (v_conv_ids);
    GET DIAGNOSTICS v_n_msg = ROW_COUNT;
    UPDATE inbox_conversations
       SET contact_key = 'anon_' || id, contact_name = v_label, contact_phone = NULL, contact_email = NULL,
           subject = NULL, last_message_preview = '[removido · LGPD]'
     WHERE id = ANY (v_conv_ids);
    GET DIAGNOSTICS v_n_conv = ROW_COUNT;
  END IF;

  -- API pública (migration 111): cópias em payloads de webhook e respostas
  -- de idempotência.
  IF to_regprocedure('public.public_api_scrub_guest(text,text)') IS NOT NULL THEN
    v_scrub := coalesce(public_api_scrub_guest(p_property_id, p_guest_id), '{}'::jsonb);
  END IF;

  -- Fidelidade: zera saldo e encerra.
  SELECT * INTO v_member FROM loyalty_members WHERE guest_id = p_guest_id AND property_id = p_property_id;
  IF FOUND AND v_member.status <> 'closed' THEN
    IF v_member.points_balance > 0 THEN
      PERFORM loyalty__post(v_member.id, 'adjust', -v_member.points_balance,
                            'Encerramento por solicitação LGPD', NULL, NULL, v_actor);
    END IF;
    UPDATE loyalty_members SET status = 'closed', closed_at = now(), notes = NULL WHERE id = v_member.id;
  END IF;

  -- Consentimentos: revoga finalidades de marketing; evidências perdem IP/UA.
  FOREACH v_purpose IN ARRAY ARRAY['marketing_email', 'marketing_whatsapp', 'marketing_sms', 'profiling', 'loyalty_program'] LOOP
    INSERT INTO guest_consents (property_id, guest_id, purpose, granted, legal_basis, source, recorded_by, notes)
    VALUES (p_property_id, p_guest_id, v_purpose, false, 'consent', 'anonymization', v_actor, p_reason);
  END LOOP;
  UPDATE guest_consents SET evidence = evidence - 'ip' - 'user_agent' - 'email' - 'phone'
   WHERE guest_id = p_guest_id;

  PERFORM crm__log(p_property_id, 'guest.anonymized', 'hotel_guest', p_guest_id,
                   jsonb_build_object('request_id', p_request_id, 'retained_until', v_until, 'reason', p_reason));

  RETURN jsonb_build_object(
    'ok', true,
    'guest_id', p_guest_id,
    'label', CASE WHEN v_keep_id THEN NULL ELSE v_label END,
    'retained_until', v_until,
    'retained', jsonb_build_array(
      jsonb_build_object('category', 'fiscal_documents', 'items', 'Fólios, notas fiscais e pagamentos', 'until', v_until),
      jsonb_build_object('category', 'fnrh', 'items', 'Envios da FNRH ao governo', 'until', NULL)
    ) || CASE WHEN v_keep_id THEN jsonb_build_array(jsonb_build_object(
           'category', 'guest_profile', 'items', 'Nome e documento no cadastro (bloqueados)', 'until', v_until))
         ELSE '[]'::jsonb END,
    'redacted', jsonb_build_object('reservations', v_n_res, 'communications', v_n_comm,
                                   'pre_checkins', v_n_pre, 'document_photos', v_n_photos,
                                   'pre_checkin_signatures', v_n_sign,
                                   'checkin_documents', coalesce((v_docs ->> 'purged')::integer, 0),
                                   'checkin_documents_pending', coalesce((v_docs ->> 'storage_pending')::integer, 0),
                                   'spa_appointments', v_n_misc,
                                   'inbox_conversations', v_n_conv, 'inbox_messages', v_n_msg,
                                   'webhook_deliveries', coalesce((v_scrub ->> 'webhook_deliveries')::integer, 0),
                                   'idempotency_responses', coalesce((v_scrub ->> 'idempotency_responses')::integer, 0),
                                   'loyalty_closed', v_member.id IS NOT NULL)
  );
END;
$$;


CREATE OR REPLACE FUNCTION privacy_guest_export(p_property_id text, p_guest_id text, p_request_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_res_ids    text[];
  v_folio_ids  text[];
  v_member_ids text[];
  v_conv_ids   text[];
  v_g          hotel_guests%ROWTYPE;
  v_out        jsonb;
BEGIN
  PERFORM crm__require(p_property_id, ARRAY['owner', 'manager']);
  SELECT * INTO v_g FROM hotel_guests g WHERE g.id = p_guest_id AND g.property_id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(r.id), '{}') INTO v_res_ids FROM reservations r WHERE r.primary_guest_id = p_guest_id;
  SELECT coalesce(array_agg(f.id), '{}') INTO v_folio_ids FROM folios f
   WHERE f.primary_guest_id = p_guest_id OR f.reservation_id = ANY (v_res_ids);
  SELECT coalesce(array_agg(m.id), '{}') INTO v_member_ids FROM loyalty_members m WHERE m.guest_id = p_guest_id;

  v_out := jsonb_build_object(
    'exported_at', now(),
    'format', 'mobius.guest-export.v1',
    'lgpd_basis', 'Art. 18, II (acesso) e V (portabilidade) — Lei 13.709/2018',
    'controller', (SELECT jsonb_build_object('property_id', p.id, 'name', p.name,
                     'legal_name', h.legal_name, 'cnpj', h.cnpj)
                     FROM properties p LEFT JOIN hotels h ON h.property_id = p.id WHERE p.id = p_property_id),
    'subject', (SELECT to_jsonb(g) FROM hotel_guests g WHERE g.id = p_guest_id),
    'consents', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at) FROM guest_consents c WHERE c.guest_id = p_guest_id), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(to_jsonb(r) || jsonb_build_object(
        'items', coalesce((SELECT jsonb_agg(to_jsonb(i)) FROM reservation_items i WHERE i.reservation_id = r.id), '[]'::jsonb))
        ORDER BY r.check_in_date) FROM reservations r WHERE r.id = ANY (v_res_ids)), '[]'::jsonb),
    'stays', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM guest_stays s WHERE s.hotel_guest_id = p_guest_id), '[]'::jsonb),
    'folios', coalesce((SELECT jsonb_agg(to_jsonb(f) || jsonb_build_object(
        'items', coalesce((SELECT jsonb_agg(to_jsonb(fi) ORDER BY fi.posted_at) FROM folio_items fi WHERE fi.folio_id = f.id), '[]'::jsonb)))
        FROM folios f WHERE f.id = ANY (v_folio_ids)), '[]'::jsonb),
    'fiscal_invoices', coalesce((SELECT jsonb_agg(to_jsonb(n)) FROM fiscal_invoices n
        WHERE n.reservation_id = ANY (v_res_ids) OR n.folio_id = ANY (v_folio_ids)), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(to_jsonb(pm) - 'pix_qr_code' - 'pix_copy_paste' - 'checkout_url') FROM payments pm
        WHERE pm.reservation_id = ANY (v_res_ids) OR pm.folio_id = ANY (v_folio_ids)), '[]'::jsonb),
    'pre_checkins', coalesce((SELECT jsonb_agg(to_jsonb(d) - 'token') FROM reservation_pre_checkin_data d
        WHERE d.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    -- 117: metadados das fotos de documento (o arquivo em si tem retenção
    -- curta e é entregue por URL assinada, não no JSON).
    'pre_checkin_documents', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', x.id, 'reservation_id', x.reservation_id, 'kind', x.kind, 'mime_type', x.mime_type,
        'size_bytes', x.size_bytes, 'sha256', x.sha256, 'captured_at', x.captured_at, 'expires_at', x.expires_at,
        'purged_at', x.purged_at, 'purge_reason', x.purge_reason, 'access_count', x.access_count,
        'last_accessed_at', x.last_accessed_at) ORDER BY x.captured_at)
        FROM pre_checkin_documents x WHERE x.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    -- 110: fichas FNRH conferidas pela equipe (envio ao governo).
    'fnrh_records', coalesce((SELECT jsonb_agg(to_jsonb(fr) - 'last_error' ORDER BY fr.created_at)
        FROM fnrh_records fr WHERE fr.hotel_guest_id = p_guest_id
           OR (fr.hotel_guest_id IS NULL AND fr.is_primary AND fr.reservation_id = ANY (v_res_ids))), '[]'::jsonb),
    'communications', coalesce((SELECT jsonb_agg(to_jsonb(cm) ORDER BY cm.created_at) FROM reservation_communications cm
        WHERE cm.guest_id = p_guest_id OR cm.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'surveys', coalesce((SELECT jsonb_agg(to_jsonb(sv) - 'token') FROM reservation_post_stay_surveys sv
        WHERE sv.guest_id = p_guest_id), '[]'::jsonb),
    'marketing', coalesce((SELECT jsonb_agg(to_jsonb(mr) || jsonb_build_object('campaign_name', mc.name))
        FROM marketing_campaign_recipients mr LEFT JOIN marketing_campaigns mc ON mc.id = mr.campaign_id
        WHERE mr.guest_id = p_guest_id), '[]'::jsonb),
    'government_submissions', coalesce((SELECT jsonb_agg(to_jsonb(gs) - 'response') FROM government_submissions gs
        WHERE gs.guest_id = p_guest_id), '[]'::jsonb),
    'spa_appointments', coalesce((SELECT jsonb_agg(to_jsonb(sa)) FROM spa_appointments sa
        WHERE sa.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'transfers', coalesce((SELECT jsonb_agg(to_jsonb(mr2)) FROM mob_ride_requests mr2
        WHERE mr2.reservation_id = ANY (v_res_ids)), '[]'::jsonb),
    'waitlist', coalesce((SELECT jsonb_agg(to_jsonb(w)) FROM reservation_waitlist w WHERE w.guest_id = p_guest_id), '[]'::jsonb),
    'lost_and_found', coalesce((SELECT jsonb_agg(to_jsonb(lf)) FROM lost_and_found lf WHERE lf.guest_id = p_guest_id), '[]'::jsonb),
    'laundry', coalesce((SELECT jsonb_agg(to_jsonb(lo)) FROM laundry_orders lo WHERE lo.guest_id = p_guest_id), '[]'::jsonb),
    'loyalty', jsonb_build_object(
      'memberships', coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM loyalty_members m WHERE m.id = ANY (v_member_ids)), '[]'::jsonb),
      'ledger', coalesce((SELECT jsonb_agg(to_jsonb(l) - 'points_remaining' ORDER BY l.created_at) FROM loyalty_ledger l
                          WHERE l.member_id = ANY (v_member_ids)), '[]'::jsonb),
      'redemptions', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM loyalty_redemptions d WHERE d.member_id = ANY (v_member_ids)), '[]'::jsonb)),
    'privacy_requests', coalesce((SELECT jsonb_agg(jsonb_build_object('protocol', r.protocol, 'request_type', r.request_type,
        'status', r.status, 'received_at', r.received_at, 'completed_at', r.completed_at))
        FROM privacy_requests r WHERE r.guest_id = p_guest_id), '[]'::jsonb)
  );

  -- Inbox (migration 107): conversas com as mensagens.
  v_conv_ids := privacy__guest_inbox_ids(p_property_id, p_guest_id, v_res_ids, v_g.email, v_g.phone);
  IF cardinality(v_conv_ids) > 0 THEN
    v_out := v_out || jsonb_build_object('inbox', (
      SELECT coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('messages', coalesce((
               SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at) FROM inbox_messages m WHERE m.conversation_id = c.id
             ), '[]'::jsonb)) ORDER BY c.created_at), '[]'::jsonb)
        FROM inbox_conversations c WHERE c.id = ANY (v_conv_ids)));
  ELSE
    v_out := v_out || jsonb_build_object('inbox', '[]'::jsonb);
  END IF;

  IF p_request_id IS NOT NULL THEN
    PERFORM privacy__event(p_request_id, 'exported', 'Exportação JSON gerada.',
                           jsonb_build_object('bytes', length(v_out::text), 'reservations', cardinality(v_res_ids)));
    UPDATE privacy_requests SET status = 'in_progress', assigned_to = coalesce(assigned_to, crm__actor())
     WHERE id = p_request_id AND property_id = p_property_id AND status = 'open';
  END IF;
  PERFORM crm__log(p_property_id, 'guest.data_exported', 'hotel_guest', p_guest_id,
                   jsonb_build_object('request_id', p_request_id));
  RETURN v_out;
END;
$$;

-- Titulares anonimizados antes desta migration: mesmos campos do 117.
UPDATE reservation_pre_checkin_data d
   SET fnrh = '{}'::jsonb, signature_svg = NULL, signer_name = NULL,
       acceptance_ip = NULL, acceptance_user_agent = NULL
  FROM reservations r JOIN hotel_guests g ON g.id = r.primary_guest_id
 WHERE r.id = d.reservation_id AND g.anonymized_at IS NOT NULL
   AND (d.fnrh <> '{}'::jsonb OR d.signature_svg IS NOT NULL OR d.signer_name IS NOT NULL
        OR d.acceptance_ip IS NOT NULL OR d.acceptance_user_agent IS NOT NULL);

DO $$
DECLARE
  v_ids text[];
BEGIN
  SELECT coalesce(array_agg(x.id), '{}') INTO v_ids
    FROM pre_checkin_documents x
    JOIN reservations r ON r.id = x.reservation_id
    JOIN hotel_guests g ON g.id = r.primary_guest_id
   WHERE g.anonymized_at IS NOT NULL AND x.purged_at IS NULL;
  IF cardinality(v_ids) > 0 THEN
    PERFORM checkin_online__purge_documents(v_ids, 'lgpd');
  END IF;
END
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 3. API pública · disponibilidade a partir da grade de inventário
-- ═══════════════════════════════════════════════════════════════════
-- Campos de cada dia (inalterados): date, total_rooms, booked, available,
-- min_price, stop_sell, closed_to_arrival, bookable. Semântica:
--   total_rooms  quartos vendáveis na noite (ativos − bloqueados na data)
--   booked       itens de reservas ativas (com e sem quarto)
--   available    total − bloqueios − reservas − holds (grupo, evento e
--                motor direto); 0 com kill switch; nunca negativo
--   stop_sell    stop sell da tarifa OU venda fechada (sales_stops)
-- Aditivos: out_of_order, held, sales_closed.
CREATE OR REPLACE FUNCTION api_v1_availability(
  p_property_id   text,
  p_from          date,
  p_to            date,
  p_room_type_id  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_to        date := least(p_to, p_from + 92);
  v_has_plans boolean;
  v_types     jsonb;
  v_holds     jsonb := '{}'::jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RETURN api_v1_err(400, 'parameter_invalid', 'Intervalo de datas inválido.', 'to');
  END IF;

  SELECT EXISTS (SELECT 1 FROM rate_plans WHERE property_id = p_property_id AND active) INTO v_has_plans;

  -- Holds do motor direto (116): ficam fora da grade da 114. Mesmo critério
  -- de _book_inventory_grid (status active e não expirado).
  IF to_regclass('public.booking_hold_rooms') IS NOT NULL AND to_regclass('public.booking_holds') IS NOT NULL THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) FROM (
        SELECT hr.room_type_id || '|' || dd.d::date::text AS k, count(*)::int AS n
          FROM booking_hold_rooms hr
          JOIN booking_holds h ON h.id = hr.hold_id
          JOIN generate_series($2::date, $3::date, interval '1 day') AS dd(d)
            ON hr.check_in <= dd.d::date AND hr.check_out > dd.d::date
         WHERE hr.property_id = $1 AND h.status = 'active' AND h.expires_at > now()
         GROUP BY 1) x
    $q$ INTO v_holds USING p_property_id, p_from, v_to;
  END IF;

  WITH days AS (
    SELECT generate_series(p_from, v_to, interval '1 day')::date AS d
  ),
  types AS (
    SELECT * FROM room_types
     WHERE property_id = p_property_id AND active
       AND (p_room_type_id IS NULL OR id = p_room_type_id)
  ),
  inv AS (
    SELECT g.room_type_id, g.d, g.total, g.out_of_order, g.booked, g.held, g.available, g.kill_switch
      FROM pms_inventory_grid(p_property_id, p_from, v_to) g
  ),
  prices AS (
    SELECT t.id AS room_type_id, dd.d,
           min(coalesce(ra.price, t.default_price))
             FILTER (WHERE NOT coalesce(ra.stop_sell, false)) AS min_price,
           count(*) FILTER (WHERE NOT coalesce(ra.stop_sell, false)) AS sellable,
           coalesce(bool_and(coalesce(ra.closed_to_arrival, false))
             FILTER (WHERE NOT coalesce(ra.stop_sell, false)), false) AS cta
      FROM types t
      CROSS JOIN days dd
      JOIN rate_plans p ON p.property_id = p_property_id AND p.active
                       AND (p.valid_from IS NULL OR dd.d >= p.valid_from)
                       AND (p.valid_to IS NULL OR dd.d <= p.valid_to)
      LEFT JOIN rates ra ON ra.rate_plan_id = p.id AND ra.room_type_id = t.id AND ra.date = dd.d
     GROUP BY t.id, dd.d
  ),
  base AS (
    SELECT t.id AS room_type_id, dd.d,
           greatest(coalesce(i.total, 0) - coalesce(i.out_of_order, 0), 0) AS total,
           coalesce(i.out_of_order, 0) AS out_of_order,
           coalesce(i.booked, 0) AS booked,
           coalesce(i.held, 0) + coalesce((v_holds ->> (t.id || '|' || dd.d::text))::int, 0) AS held,
           coalesce(i.available, 0) - coalesce((v_holds ->> (t.id || '|' || dd.d::text))::int, 0) AS raw_available,
           coalesce(i.kill_switch, false) AS kill_switch,
           CASE WHEN v_has_plans THEN pr.min_price ELSE t.default_price END AS min_price,
           CASE WHEN v_has_plans THEN coalesce(pr.sellable, 0) = 0 ELSE false END AS rate_stop,
           coalesce(pr.cta, false) AS cta
      FROM types t
      CROSS JOIN days dd
      LEFT JOIN inv i     ON i.room_type_id = t.id AND i.d = dd.d
      LEFT JOIN prices pr ON pr.room_type_id = t.id AND pr.d = dd.d
  ),
  grid AS (
    SELECT b.room_type_id, b.d, b.total, b.out_of_order, b.booked, b.held, b.kill_switch, b.min_price, b.cta,
           CASE WHEN b.kill_switch THEN 0 ELSE greatest(b.raw_available, 0) END AS available,
           b.rate_stop OR b.kill_switch AS stop_sell
      FROM base b
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'code', t.code,
    'name', t.name,
    'max_occupancy', t.max_occupancy,
    'max_adults', t.max_adults,
    'max_children', t.max_children,
    'default_price', t.default_price,
    'days', (
      SELECT jsonb_agg(jsonb_build_object(
        'date', g.d,
        'total_rooms', g.total,
        'booked', g.booked,
        'available', g.available,
        'min_price', g.min_price,
        'stop_sell', g.stop_sell,
        'closed_to_arrival', g.cta,
        'bookable', g.available > 0 AND NOT g.stop_sell AND g.min_price IS NOT NULL,
        'out_of_order', g.out_of_order,
        'held', g.held,
        'sales_closed', g.kill_switch
      ) ORDER BY g.d)
      FROM grid g WHERE g.room_type_id = t.id
    )
  ) ORDER BY t.display_order, t.code), '[]'::jsonb)
  INTO v_types
  FROM types t;

  RETURN jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'object', 'availability',
      'property_id', p_property_id,
      'from', p_from,
      'to', v_to,
      'currency', 'BRL',
      'room_types', v_types
    )
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 4. payment_events · mesma régua de payments (owner/manager)
-- ═══════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS payment_events_select ON payment_events;
CREATE POLICY payment_events_select ON payment_events FOR SELECT TO authenticated
  USING (property_id IN (SELECT s.property_id FROM sec_property_ids_with_role(ARRAY['owner', 'manager']) s));

-- ═══════════════════════════════════════════════════════════════════
-- 5. Rotinas periódicas (pg_cron)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION cron__log(p_job text, p_payload jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
  VALUES ('cron.job_completed', 'platform', NULL, 'system', 'system', 'cron_job', p_job, coalesce(p_payload, '{}'::jsonb));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cron__log(%): %', p_job, SQLERRM;
END;
$$;

-- Expira pontos vencidos em todos os hotéis com programa de fidelidade.
CREATE OR REPLACE FUNCTION loyalty_expire_points_all()
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r        record;
  v_res    jsonb;
  v_out    jsonb := '[]'::jsonb;
  v_failed integer := 0;
BEGIN
  IF NOT crm__is_service() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR r IN SELECT DISTINCT m.property_id FROM loyalty_members m WHERE m.status <> 'closed' ORDER BY 1 LOOP
    BEGIN
      v_res := loyalty_expire_points(r.property_id);
      IF coalesce((v_res ->> 'entries')::int, 0) > 0 THEN
        v_out := v_out || jsonb_build_array(jsonb_build_object('property_id', r.property_id) || v_res);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      RAISE WARNING 'loyalty_expire_points(%): %', r.property_id, SQLERRM;
    END;
  END LOOP;
  PERFORM cron__log('mobius-loyalty-expire', jsonb_build_object('properties', v_out, 'failed', v_failed));
  RETURN jsonb_build_object('ok', v_failed = 0, 'properties', v_out, 'failed', v_failed);
END;
$$;

-- Retenção LGPD em todos os hotéis. Aplica (anonimiza) só onde o hotel
-- salvou política de cadastro (guest_profile) diferente de 'review'; nos
-- demais (inclusive sem política salva) só conta.
CREATE OR REPLACE FUNCTION privacy_retention_sweep_all()
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r        record;
  v_apply  boolean;
  v_res    jsonb;
  v_out    jsonb := '[]'::jsonb;
  v_failed integer := 0;
BEGIN
  IF NOT crm__is_service() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR r IN SELECT DISTINCT g.property_id FROM hotel_guests g WHERE g.property_id IS NOT NULL ORDER BY 1 LOOP
    -- Anonimização é irreversível: o cron só aplica onde o hotel salvou
    -- explicitamente uma política de cadastro diferente de 'review'.
    -- Sem política salva (só os padrões), apenas conta.
    v_apply := coalesce(
      (SELECT p.action_after FROM privacy_retention_policies p
        WHERE p.property_id = r.property_id AND p.data_category = 'guest_profile'),
      'review'
    ) <> 'review';
    BEGIN
      v_res := privacy_retention_sweep(r.property_id, v_apply);
      IF coalesce((v_res ->> 'finalized')::int, 0) + coalesce((v_res ->> 'inactive')::int, 0) > 0 THEN
        v_out := v_out || jsonb_build_array(jsonb_build_object('property_id', r.property_id) || v_res);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      RAISE WARNING 'privacy_retention_sweep(%): %', r.property_id, SQLERRM;
    END;
  END LOOP;
  PERFORM cron__log('mobius-privacy-retention', jsonb_build_object('properties', v_out, 'failed', v_failed));
  RETURN jsonb_build_object('ok', v_failed = 0, 'properties', v_out, 'failed', v_failed);
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobname) FROM cron.job
     WHERE jobname IN ('mobius-loyalty-expire', 'mobius-privacy-retention', 'mobius-checkin-documents-purge');

    PERFORM cron.schedule('mobius-loyalty-expire',          '17 4 * * *',
                          $cron$SELECT public.loyalty_expire_points_all();$cron$);
    PERFORM cron.schedule('mobius-privacy-retention',       '43 4 * * *',
                          $cron$SELECT public.privacy_retention_sweep_all();$cron$);
    PERFORM cron.schedule('mobius-checkin-documents-purge', '23 * * * *',
                          $cron$SELECT public.checkin_documents_purge_expired(500);$cron$);
  END IF;
END
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. Demo (hc-demo-01): IBGE no check-in online para o pré-preenchimento
-- ═══════════════════════════════════════════════════════════════════

UPDATE reservation_pre_checkin_data d
   SET fnrh = jsonb_build_object('city_ibge', x.ibge) || d.fnrh
  FROM (VALUES ('pcd-demo-arr01', '3550308'), ('pcd-demo-arr02', '3304557'),
               ('pcd-demo-carlos', '3543402')) AS x(id, ibge)
 WHERE d.id = x.id AND d.property_id = 'hc-demo-01' AND NOT (d.fnrh ? 'city_ibge')
   AND NOT EXISTS (SELECT 1 FROM hotel_guests g JOIN reservations r ON r.primary_guest_id = g.id
                    WHERE r.id = d.reservation_id AND g.anonymized_at IS NOT NULL);

-- ═══════════════════════════════════════════════════════════════════
-- 7. Privilégios
-- ═══════════════════════════════════════════════════════════════════
-- CREATE OR REPLACE preserva os grants de fnrh_reservation_get,
-- privacy__anonymize_guest, privacy_guest_export e api_v1_availability;
-- reafirmados abaixo para não depender disso.

REVOKE ALL ON FUNCTION fnrh__precheckin_extra(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION checkin_online__purge_documents(text[], text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION checkin_documents_purge_expired(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION cron__log(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION loyalty_expire_points_all() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy_retention_sweep_all() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION checkin_documents_purge_expired(integer), loyalty_expire_points_all(),
                          privacy_retention_sweep_all() TO service_role;

REVOKE ALL ON FUNCTION fnrh_reservation_get(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fnrh_reservation_get(text) TO authenticated;
REVOKE ALL ON FUNCTION privacy__anonymize_guest(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy_guest_export(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privacy_guest_export(text, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION api_v1_availability(text, date, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api_v1_availability(text, date, date, text) TO service_role;

-- Motor direto (116): leitura pública só por GRANT explícito, nunca via PUBLIC.
REVOKE ALL ON FUNCTION booking_engine_public(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION booking_search(text, date, date, integer, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION booking_calendar(text, date, date, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION booking_track(text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking_engine_public(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION booking_search(text, date, date, integer, integer, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION booking_calendar(text, date, date, integer, integer) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION booking_track(text, text, text, jsonb) TO anon, authenticated, service_role;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- Seed: alinha os pré-check-ins demo (117) ao hóspede titular da reserva.
-- A 117 semeou nomes/documentos que não batiam com o titular da 095
-- (ex.: s95-r-01 é de Eduardo Marques Pinto, não de outra pessoa).
-- Só toca linhas demo (pcd-demo-*) com titular cadastrado.
-- ═══════════════════════════════════════════════════════════════════
UPDATE reservation_pre_checkin_data d
   SET full_name       = g.full_name,
       signer_name     = CASE WHEN d.signer_name IS NOT NULL THEN g.full_name ELSE NULL END,
       document_number = coalesce(nullif(g.document_number, ''), d.document_number),
       email           = coalesce(nullif(g.email, ''), d.email),
       phone           = coalesce(nullif(g.phone, ''), d.phone)
  FROM reservations r
  JOIN hotel_guests g ON g.id = r.primary_guest_id
 WHERE d.id LIKE 'pcd-demo-%'
   AND r.id = d.reservation_id
   AND d.full_name IS DISTINCT FROM g.full_name;
