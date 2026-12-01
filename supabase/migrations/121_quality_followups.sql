-- Migration 121: follow-ups de qualidade (PMS, folio, LGPD, demo, fiscal).
--
--   1. Check-in/check-out multi-quarto. check_in_reservation e
--      check_out_reservation (030, nunca redefinidas depois; a 115 não as
--      embrulhou) só tratavam o PRIMEIRO reservation_item. Agora todos os
--      itens não cancelados da reserva ficam in_house / checked_out, todos
--      os quartos ficam occupied no check-in e cleaning + dirty no
--      check-out, guest_stays de todos os itens recebem a hora real e as
--      diárias de cada item entram no folio principal (a 114 já separa o
--      "já lançado" por metadata.itemId justamente para isso). Mesma
--      assinatura, mesma checagem de membership (pms_assert_property_member),
--      mesmos eventos (room.status_changed passa a sair por quarto) e o
--      retorno ganha itemIds/roomIds (itemId/roomId continuam = 1º item).
--      Check-in exige quarto em TODOS os itens (antes só no 1º). As travas da
--      auditoria noturna (118) são triggers e continuam valendo.
--      Fora do escopo: quiosque (113) e portal do hóspede (108) seguem fluxo
--      de um quarto (o hóspede escolhe/recebe um quarto no totem).
--   2. void_folio_item (052, embrulhada pela 115 como _sec_impl_void_folio_item)
--      gravava auth.uid() em folio_items.posted_by / voided_by, que
--      referenciam profiles.id → violação de FK para qualquer usuário real.
--      Agora usa pms_current_profile_id() (profiles.id do auth_user_id), como
--      a 118 fez no city ledger. O wrapper owner/manager da 115 fica.
--   3. LGPD · quiosque. privacy__anonymize_guest também purga as fotos de
--      documento e assinaturas de kiosk_documents (bucket kiosk-documents,
--      mesmo padrão de DELETE em storage.objects da 120; sha256 fica como
--      prova), limpa os dados conferidos no totem (kiosk_sessions.guest_data)
--      e devolve contadores. privacy_guest_export inclui metadados dos
--      atendimentos e documentos do quiosque. Backfill para titulares já
--      anonimizados. kiosk_documents ganha purge_reason.
--   4. Códigos de confirmação legados. Reservas demo (id s95-% ou property
--      hc-demo-%) com prefixo DOM- passam para MH- mantendo o sufixo
--      (DOM-S95001 → MH-S95001). Referências textuais em tabelas demo
--      (pagamentos, folio, auditoria noturna, webhooks, inbox, notas
--      simuladas…) acompanham. event_log é append-only e fica como está.
--   5. (código) /api/account/cookie-consent filtrava profiles.id = auth uid.
--   6. Fiscal · papel na emissão. A 110 aceita staff por padrão em
--      fiscal_require_role, mas NÃO documenta emissão por staff como
--      intencional (a 115 deixou a decisão para o domínio fiscal). Decisão:
--      NFS-e (hospedagem, folio) passa a exigir owner/manager —
--      fiscal_invoice_prepare_from_folio (e, por tabela,
--      fiscal_queue_from_folio) e fiscal_invoice_authorize_send quando a nota
--      é NFS-e. NFC-e (A&B, comanda fechada no ponto de venda) continua
--      aberta a staff: é emissão de balcão no fechamento da comanda e não
--      havia pedido para restringi-la. Mesmo padrão da 115: implementação
--      vira _sec_impl_<nome> (sem EXECUTE para clientes) e um wrapper com a
--      mesma assinatura aplica o papel.
--   7. Seed: reserva demo multi-quarto chegando hoje (Família Ribeiro Lemos,
--      Standard + Deluxe com quartos atribuídos) para demonstrar o item 1.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Check-in / check-out de todos os quartos da reserva
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION check_in_reservation(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id  text;
  v_status       text;
  v_item_ids     text[];
  v_room_ids     text[];
  v_missing      integer;
  v_item         text;
  v_room         text;
  v_folio_id     text;
  v_now          timestamptz := now();
  v_n            integer;
  v_posted       integer := 0;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status NOT IN ('confirmed', 'tentative') THEN
    RAISE EXCEPTION 'Cannot check in reservation in status %', v_status USING ERRCODE = '22023';
  END IF;

  -- Trava todos os itens (ordem estável: created_at, id).
  PERFORM 1 FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at, id
    FOR UPDATE;

  SELECT array_agg(id ORDER BY created_at, id),
         count(*) FILTER (WHERE room_id IS NULL)
    INTO v_item_ids, v_missing
    FROM reservation_items
   WHERE reservation_id = p_reservation_id AND status <> 'cancelled';

  IF v_item_ids IS NULL THEN
    RAISE EXCEPTION 'Reservation % has no items', p_reservation_id USING ERRCODE = '22023';
  END IF;

  IF v_missing > 0 THEN
    RAISE EXCEPTION 'Assign a room before check-in' USING ERRCODE = '22023',
      DETAIL = format('%s de %s quartos da reserva sem atribuição', v_missing, cardinality(v_item_ids));
  END IF;

  -- Quartos distintos, na ordem dos itens.
  SELECT array_agg(room_id ORDER BY first_seen) INTO v_room_ids
    FROM (SELECT room_id, min(array_position(v_item_ids, id)) AS first_seen
            FROM reservation_items WHERE id = ANY (v_item_ids)
           GROUP BY room_id) q;

  UPDATE reservations SET status = 'checked_in', checked_in_at = v_now
    WHERE id = p_reservation_id;

  UPDATE reservation_items SET status = 'in_house'
    WHERE id = ANY (v_item_ids);

  UPDATE rooms SET status = 'occupied' WHERE id = ANY (v_room_ids);

  UPDATE guest_stays SET actual_check_in_at = v_now
    WHERE reservation_item_id = ANY (v_item_ids);

  SELECT id INTO v_folio_id FROM folios
    WHERE reservation_id = p_reservation_id
    ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  IF v_folio_id IS NOT NULL THEN
    FOREACH v_item IN ARRAY v_item_ids LOOP
      SELECT posted_nights INTO v_n FROM pms_post_missing_nightlies(v_folio_id, v_item);
      v_posted := v_posted + coalesce(v_n, 0);
    END LOOP;
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.checked_in', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object('roomId', v_room_ids[1], 'roomIds', to_jsonb(v_room_ids),
                             'itemIds', to_jsonb(v_item_ids), 'postedNights', v_posted));

  FOREACH v_room IN ARRAY v_room_ids LOOP
    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
            'room', v_room,
            jsonb_build_object('status', 'occupied', 'reason', 'check_in',
                               'reservationId', p_reservation_id));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'itemId', v_item_ids[1],
    'roomId', v_room_ids[1],
    'itemIds', to_jsonb(v_item_ids),
    'roomIds', to_jsonb(v_room_ids),
    'folioId', v_folio_id,
    'postedNights', v_posted
  );
END;
$$;

CREATE OR REPLACE FUNCTION check_out_reservation(p_reservation_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_property_id   text;
  v_status        text;
  v_item_ids      text[] := '{}';
  v_room_ids      text[] := '{}';
  v_item          text;
  v_room          text;
  v_folio_id      text;
  v_folio_balance numeric(14,2);
  v_now           timestamptz := now();
  v_n             integer;
  v_posted        integer := 0;
BEGIN
  SELECT property_id, status INTO v_property_id, v_status
    FROM reservations WHERE id = p_reservation_id FOR UPDATE;

  IF v_property_id IS NULL THEN
    RAISE EXCEPTION 'Reservation % not found', p_reservation_id USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(v_property_id);

  IF v_status <> 'checked_in' THEN
    RAISE EXCEPTION 'Cannot check out reservation in status %', v_status USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM reservation_items
    WHERE reservation_id = p_reservation_id
    ORDER BY created_at, id
    FOR UPDATE;

  SELECT coalesce(array_agg(id ORDER BY created_at, id), '{}') INTO v_item_ids
    FROM reservation_items
   WHERE reservation_id = p_reservation_id AND status <> 'cancelled';

  SELECT coalesce(array_agg(room_id ORDER BY first_seen), '{}') INTO v_room_ids
    FROM (SELECT room_id, min(array_position(v_item_ids, id)) AS first_seen
            FROM reservation_items
           WHERE id = ANY (v_item_ids) AND room_id IS NOT NULL
           GROUP BY room_id) q;

  SELECT id INTO v_folio_id FROM folios
    WHERE reservation_id = p_reservation_id
    ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;

  -- Diárias que nunca entraram (reservas legadas, casos de borda), de
  -- TODOS os quartos, antes de conferir o saldo.
  IF v_folio_id IS NOT NULL AND cardinality(v_item_ids) > 0 THEN
    FOREACH v_item IN ARRAY v_item_ids LOOP
      SELECT posted_nights INTO v_n FROM pms_post_missing_nightlies(v_folio_id, v_item);
      v_posted := v_posted + coalesce(v_n, 0);
    END LOOP;

    SELECT balance INTO v_folio_balance FROM folios WHERE id = v_folio_id;

    IF v_folio_balance > 0.005 THEN
      RAISE EXCEPTION 'Folio balance % must be settled before check-out', v_folio_balance
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE reservations SET status = 'checked_out', checked_out_at = v_now
    WHERE id = p_reservation_id;

  UPDATE reservation_items SET status = 'checked_out'
    WHERE id = ANY (v_item_ids);

  FOREACH v_room IN ARRAY v_room_ids LOOP
    UPDATE rooms SET
      status = 'cleaning',
      housekeeping_status = 'dirty'
    WHERE id = v_room;

    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('room.status_changed', 'operations', v_property_id, auth.uid()::text,
            'room', v_room,
            jsonb_build_object('status', 'cleaning', 'reason', 'departure',
                               'reservationId', p_reservation_id));
  END LOOP;

  UPDATE guest_stays SET actual_check_out_at = v_now
    WHERE reservation_item_id = ANY (v_item_ids);

  IF v_folio_id IS NOT NULL THEN
    UPDATE folios SET
      status = 'settled',
      closed_at = v_now,
      settled_at = v_now
    WHERE id = v_folio_id;

    INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                          entity_type, entity_id, payload)
    VALUES ('folio.settled', 'finance-intel', v_property_id, auth.uid()::text,
            'folio', v_folio_id, '{}'::jsonb);
  END IF;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('reservation.checked_out', 'operations', v_property_id, auth.uid()::text,
          'reservation', p_reservation_id,
          jsonb_build_object('postedNights', v_posted, 'roomIds', to_jsonb(v_room_ids),
                             'itemIds', to_jsonb(v_item_ids)));

  RETURN jsonb_build_object(
    'ok', true,
    'reservationId', p_reservation_id,
    'itemId', v_item_ids[1],
    'roomId', v_room_ids[1],
    'itemIds', to_jsonb(v_item_ids),
    'roomIds', to_jsonb(v_room_ids),
    'folioId', v_folio_id,
    'postedNights', v_posted
  );
END;
$$;

REVOKE ALL ON FUNCTION check_in_reservation(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION check_out_reservation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION check_in_reservation(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION check_out_reservation(text) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════
-- 2. Estorno de item de folio grava o perfil, não o uid do auth
-- ═══════════════════════════════════════════════════════════════════
-- Corpo da 052 com posted_by/voided_by = profiles.id. Continua atrás do
-- wrapper owner/manager da 115 (void_folio_item → _sec_impl_void_folio_item).

CREATE OR REPLACE FUNCTION _sec_impl_void_folio_item(
  p_folio_item_id text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_item folio_items%ROWTYPE;
  v_property_id text;
  v_profile_id text;
  v_folio_status text;
  v_void_id text;
  v_charges_delta numeric := 0;
  v_payments_delta numeric := 0;
BEGIN
  SELECT * INTO v_item FROM folio_items WHERE id = p_folio_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'item_not_found');
  END IF;

  IF v_item.voided THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_voided');
  END IF;

  v_property_id := v_item.property_id;
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = v_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT status INTO v_folio_status FROM folios WHERE id = v_item.folio_id FOR UPDATE;
  IF v_folio_status <> 'open' THEN
    RAISE EXCEPTION 'Cannot void folio item in status %', v_folio_status USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'void_reason_required' USING ERRCODE = '22023';
  END IF;

  -- profiles.id (FK de posted_by/voided_by); NULL se o usuário não tiver perfil.
  v_profile_id := pms_current_profile_id();
  v_void_id := 'fi-void-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO folio_items (
    id, folio_id, property_id, kind, posted_at, description,
    quantity, unit_price, amount, tax_amount,
    payment_method, fiscal_status, posted_by, metadata,
    voids_item_id
  ) VALUES (
    v_void_id, v_item.folio_id, v_property_id, v_item.kind, now(),
    'Estorno · ' || v_item.description || ' · ' || p_reason,
    v_item.quantity, v_item.unit_price, -v_item.amount, -v_item.tax_amount,
    v_item.payment_method, 'cancelled', v_profile_id,
    jsonb_build_object('void_of', p_folio_item_id),
    p_folio_item_id
  );

  UPDATE folio_items
  SET voided = true, voided_at = now(), voided_by = v_profile_id, void_reason = p_reason
  WHERE id = p_folio_item_id;

  IF v_item.kind = 'payment' THEN
    v_payments_delta := v_item.amount;
  ELSIF v_item.kind = 'refund' THEN
    v_payments_delta := -v_item.amount;
  ELSE
    v_charges_delta := -v_item.amount;
  END IF;

  UPDATE folios
  SET total_charges = total_charges + v_charges_delta,
      total_payments = total_payments + v_payments_delta,
      balance = (total_charges + v_charges_delta) - (total_payments + v_payments_delta),
      updated_at = now()
  WHERE id = v_item.folio_id;

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('folio.item_voided', 'operations', v_property_id, auth.uid()::text,
          'folio_item', p_folio_item_id,
          jsonb_build_object(
            'folioId', v_item.folio_id,
            'kind', v_item.kind,
            'amount', v_item.amount,
            'reason', p_reason,
            'voidId', v_void_id
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_folio_item_id,
    'void_id', v_void_id
  );
END;
$$;

REVOKE ALL ON FUNCTION _sec_impl_void_folio_item(text, text) FROM PUBLIC, anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════
-- 3. LGPD · dados do quiosque (113)
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE kiosk_documents ADD COLUMN IF NOT EXISTS purge_reason text;
GRANT SELECT (purge_reason) ON kiosk_documents TO authenticated;

-- Apaga do bucket e marca a linha. Interna. Mesmo contrato de
-- checkin_online__purge_documents (120): {purged, storage_pending}. Se o
-- banco recusar o DELETE em storage.objects, a linha NÃO é marcada como
-- purgada e fica vencida (expires_at = now()) para a purga do quiosque
-- (kiosk_documents_expired → Storage API) concluir.
CREATE OR REPLACE FUNCTION kiosk__purge_documents(p_ids text[], p_reason text DEFAULT 'retention')
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  d          record;
  v_reason   text := CASE WHEN p_reason IN ('retention', 'manual', 'lgpd') THEN p_reason ELSE 'retention' END;
  v_storage  boolean := to_regclass('storage.objects') IS NOT NULL;
  v_ok       boolean;
  v_done     text[] := '{}';
  v_pending  integer := 0;
BEGIN
  FOR d IN
    SELECT k.id, k.storage_bucket, k.storage_path FROM kiosk_documents k
     WHERE k.id = ANY (coalesce(p_ids, '{}'::text[])) AND k.purged_at IS NULL
     ORDER BY k.id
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
      UPDATE kiosk_documents SET purged_at = now(), purge_reason = v_reason,
             expires_at = least(coalesce(expires_at, now()), now())
       WHERE id = d.id;
      v_done := v_done || d.id;
    ELSE
      UPDATE kiosk_documents SET expires_at = least(coalesce(expires_at, now()), now()) WHERE id = d.id;
      v_pending := v_pending + 1;
    END IF;
  END LOOP;

  IF cardinality(v_done) > 0 THEN
    INSERT INTO event_log (event_type, source_service, property_id, actor_id, actor_role, entity_type, entity_id, payload)
    SELECT 'kiosk.documents_purged', 'operations', k.property_id,
           coalesce(auth.uid()::text, 'system'), CASE WHEN auth.uid() IS NULL THEN 'system' ELSE user_role_for(k.property_id) END,
           'kiosk_document', CASE WHEN count(*) = 1 THEN min(k.id) END,
           jsonb_build_object('count', count(*), 'reason', v_reason,
                              'reservation_ids', to_jsonb(array_agg(DISTINCT k.reservation_id)))
      FROM kiosk_documents k WHERE k.id = ANY (v_done)
     GROUP BY k.property_id;
  END IF;

  RETURN jsonb_build_object('purged', cardinality(v_done), 'storage_pending', v_pending);
END;
$$;

REVOKE ALL ON FUNCTION kiosk__purge_documents(text[], text) FROM PUBLIC, anon, authenticated;

-- privacy__anonymize_guest / privacy_guest_export
-- Corpo da 120 + bloco do quiosque (marcado "113: quiosque").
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
  v_kdoc_ids   text[] := '{}';
  v_kdocs      jsonb := '{}'::jsonb;
  v_n_ksess    integer := 0;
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

  -- 113: quiosque. Fotos de documento e assinaturas saem do bucket
  -- kiosk-documents (sha256 e datas ficam como prova do aceite, sem dado
  -- pessoal); dados conferidos no totem (cidade de origem, motivo e meio
  -- da viagem, opt-in) saem da sessão. Etapas, pagamento e chave ficam.
  SELECT coalesce(array_agg(k.id), '{}') INTO v_kdoc_ids FROM kiosk_documents k
   WHERE k.property_id = p_property_id AND k.purged_at IS NULL
     AND (k.guest_id = p_guest_id OR k.reservation_id = ANY (v_res_ids));
  IF cardinality(v_kdoc_ids) > 0 THEN
    v_kdocs := kiosk__purge_documents(v_kdoc_ids, 'lgpd');
  END IF;
  UPDATE kiosk_sessions
     SET guest_data = jsonb_strip_nulls(jsonb_build_object('reviewed_at', guest_data -> 'reviewed_at',
                                                           'anonymized_at', now())),
         updated_at = now()
   WHERE property_id = p_property_id
     AND (guest_id = p_guest_id OR reservation_id = ANY (v_res_ids))
     AND NOT (guest_data ? 'anonymized_at');
  GET DIAGNOSTICS v_n_ksess = ROW_COUNT;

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
                                   'kiosk_sessions', v_n_ksess,
                                   'kiosk_documents', coalesce((v_kdocs ->> 'purged')::integer, 0),
                                   'kiosk_documents_pending', coalesce((v_kdocs ->> 'storage_pending')::integer, 0),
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
    -- 113: atendimentos do quiosque e metadados das fotos/assinaturas (o
    -- arquivo fica no bucket privado, com URL assinada auditada).
    'kiosk_sessions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', ks.id, 'reservation_id', ks.reservation_id, 'flow', ks.flow, 'step', ks.step,
        'result', ks.result, 'lookup_method', ks.lookup_method, 'guest_data', ks.guest_data,
        'terms_version', ks.terms_version, 'signed_at', ks.signed_at,
        'document_captured_at', ks.document_captured_at, 'amount_paid', ks.amount_paid,
        'deposit_status', ks.deposit_status, 'started_at', ks.started_at,
        'completed_at', ks.completed_at) ORDER BY ks.started_at)
        FROM kiosk_sessions ks WHERE ks.property_id = p_property_id
         AND (ks.guest_id = p_guest_id OR ks.reservation_id = ANY (v_res_ids))), '[]'::jsonb),
    'kiosk_documents', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', k.id, 'session_id', k.session_id, 'reservation_id', k.reservation_id, 'kind', k.kind,
        'mime_type', k.mime_type, 'size_bytes', k.size_bytes, 'sha256', k.sha256,
        'captured_at', k.captured_at, 'expires_at', k.expires_at, 'purged_at', k.purged_at,
        'purge_reason', k.purge_reason, 'access_count', k.access_count,
        'last_accessed_at', k.last_accessed_at) ORDER BY k.captured_at)
        FROM kiosk_documents k WHERE k.property_id = p_property_id
         AND (k.guest_id = p_guest_id OR k.reservation_id = ANY (v_res_ids))), '[]'::jsonb),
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

-- Titulares anonimizados antes desta migration: mesma limpeza do quiosque.
UPDATE kiosk_sessions ks
   SET guest_data = jsonb_strip_nulls(jsonb_build_object('reviewed_at', ks.guest_data -> 'reviewed_at',
                                                         'anonymized_at', now())),
       updated_at = now()
  FROM hotel_guests g
 WHERE g.anonymized_at IS NOT NULL AND g.property_id = ks.property_id
   AND (ks.guest_id = g.id OR ks.reservation_id IN (SELECT r.id FROM reservations r WHERE r.primary_guest_id = g.id))
   AND NOT (ks.guest_data ? 'anonymized_at');

DO $$
DECLARE
  v_ids text[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT k.id), '{}') INTO v_ids
    FROM kiosk_documents k
    JOIN hotel_guests g ON g.property_id = k.property_id AND g.anonymized_at IS NOT NULL
   WHERE k.purged_at IS NULL
     AND (k.guest_id = g.id OR k.reservation_id IN (SELECT r.id FROM reservations r WHERE r.primary_guest_id = g.id));
  IF cardinality(v_ids) > 0 THEN
    PERFORM kiosk__purge_documents(v_ids, 'lgpd');
  END IF;
END
$$;

REVOKE ALL ON FUNCTION privacy__anonymize_guest(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privacy_guest_export(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privacy_guest_export(text, text, text) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════
-- 4. Códigos de confirmação DOM- → MH- (somente dados demo)
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_suffixes text[];
  v_re       text;
  c          record;
  v_type     text;
  v_n        integer;
BEGIN
  UPDATE reservations r
     SET confirmation_code = 'MH-' || substr(r.confirmation_code, 5)
   WHERE r.confirmation_code LIKE 'DOM-%'
     AND (r.id LIKE 's95-%' OR r.property_id LIKE 'hc-demo-%')
     AND NOT EXISTS (SELECT 1 FROM reservations o
                      WHERE o.property_id = r.property_id
                        AND o.confirmation_code = 'MH-' || substr(r.confirmation_code, 5));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE '121: % códigos DOM- demo renomeados para MH-', v_n;

  -- Sufixos das reservas demo já em MH- (idempotente: reexecução refaz
  -- só as referências textuais que ainda tiverem DOM-).
  SELECT array_agg(DISTINCT substr(r.confirmation_code, 4)) INTO v_suffixes
    FROM reservations r
   WHERE r.confirmation_code ~ '^MH-[A-Za-z0-9]+$'
     AND (r.id LIKE 's95-%' OR r.property_id LIKE 'hc-demo-%');
  IF v_suffixes IS NULL THEN
    RETURN;
  END IF;
  v_re := '\mDOM-(' || array_to_string(v_suffixes, '|') || ')\M';

  -- Texto que copia o código (descrições, payloads, relatórios). Só linhas
  -- de propriedades demo. event_log fica: é append-only (histórico).
  FOR c IN
    SELECT * FROM (VALUES
      ('payments', 'description', ''),
      ('payment_events', 'payload', ''),
      ('folio_items', 'description', ''),
      ('folios', 'notes', ''),
      ('fiscal_invoices', 'description', ' AND (simulated OR environment <> ''production'')'),
      ('fiscal_invoice_events', 'message', ''),
      ('reservation_communications', 'subject', ''),
      ('reservation_communications', 'content', ''),
      ('inbox_messages', 'subject', ''),
      ('inbox_messages', 'body', ''),
      ('inbox_conversations', 'subject', ''),
      ('inbox_conversations', 'last_message_preview', ''),
      ('notifications', 'title', ''),
      ('notifications', 'message', ''),
      ('night_audits', 'report', ''),
      ('night_audit_runs', 'message', ''),
      ('webhook_deliveries', 'payload', ''),
      ('city_ledger_items', 'description', ''),
      ('upsell_orders', 'title', ''),
      ('ai_daily_briefs', 'content', '')
    ) AS t(tbl, col, extra)
  LOOP
    SELECT data_type INTO v_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = c.tbl AND column_name = c.col;
    CONTINUE WHEN v_type IS NULL OR v_type NOT IN ('text', 'jsonb');
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                               WHERE table_schema = 'public' AND table_name = c.tbl AND column_name = 'property_id');
    EXECUTE format(
      'UPDATE public.%1$I SET %2$I = regexp_replace(%2$I::text, $1, ''MH-\1'', ''g'')::%3$s
        WHERE property_id LIKE ''hc-demo-%%'' AND %2$I::text LIKE ''%%DOM-%%''%4$s',
      c.tbl, c.col, v_type, c.extra) USING v_re;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n > 0 THEN
      RAISE NOTICE '121: %.% · % linhas com código demo atualizadas', c.tbl, c.col, v_n;
    END IF;
  END LOOP;
END
$$;

-- ═══════════════════════════════════════════════════════════════════
-- 6. Fiscal · NFS-e só owner/manager; NFC-e de balcão segue com staff
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('fiscal_invoice_prepare_from_folio', 'text, jsonb, boolean'),
      ('fiscal_invoice_authorize_send', 'text')
    ) AS t(fn, args)
  LOOP
    IF to_regprocedure(format('public.%I(%s)', '_sec_impl_' || r.fn, r.args)) IS NULL THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', r.fn, r.args, '_sec_impl_' || r.fn);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated, service_role',
                   '_sec_impl_' || r.fn, r.args);
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION fiscal_invoice_prepare_from_folio(
  p_folio_id       text,
  p_customer       jsonb DEFAULT '{}'::jsonb,
  p_require_closed boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_property_id text;
BEGIN
  SELECT property_id INTO v_property_id FROM folios WHERE id = p_folio_id;
  -- Folio inexistente cai na resposta da própria implementação.
  IF v_property_id IS NOT NULL THEN
    PERFORM fiscal_require_role(v_property_id, ARRAY['owner', 'manager']);
  END IF;
  RETURN public._sec_impl_fiscal_invoice_prepare_from_folio(p_folio_id, p_customer, p_require_closed);
END;
$$;

CREATE OR REPLACE FUNCTION fiscal_invoice_authorize_send(p_invoice_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_property_id text;
  v_doc_type    text;
BEGIN
  SELECT property_id, doc_type INTO v_property_id, v_doc_type FROM fiscal_invoices WHERE id = p_invoice_id;
  -- NFC-e (A&B) continua com o papel padrão da 110 (owner/manager/staff),
  -- aplicado pela implementação.
  IF v_property_id IS NOT NULL AND coalesce(v_doc_type, 'nfse') = 'nfse' THEN
    PERFORM fiscal_require_role(v_property_id, ARRAY['owner', 'manager']);
  END IF;
  RETURN public._sec_impl_fiscal_invoice_authorize_send(p_invoice_id);
END;
$$;

REVOKE ALL ON FUNCTION fiscal_invoice_prepare_from_folio(text, jsonb, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fiscal_invoice_authorize_send(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fiscal_invoice_prepare_from_folio(text, jsonb, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fiscal_invoice_authorize_send(text) TO authenticated, service_role;
COMMENT ON FUNCTION fiscal_invoice_prepare_from_folio(text, jsonb, boolean) IS
  'NFS-e exige owner/manager (migration 121) sobre _sec_impl_fiscal_invoice_prepare_from_folio.';
COMMENT ON FUNCTION fiscal_invoice_authorize_send(text) IS
  'Envio de NFS-e exige owner/manager; NFC-e segue owner/manager/staff (migration 121).';

-- ═══════════════════════════════════════════════════════════════════
-- 7. Seed · reserva multi-quarto chegando hoje (demonstra o item 1)
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO hotel_guests (id, property_id, full_name, email, phone, document_type, document_number, guest_category)
SELECT 'hg-s121-patricia', 'hc-demo-01', 'Patrícia Ribeiro Lemos', 'patricia.lemos@gmail.com',
       '+55 11 99412-7720', 'cpf', '527.318.640-09', 'particular'
 WHERE EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_std   text;
  v_dlx   text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM properties WHERE id = 'hc-demo-01')
     OR NOT EXISTS (SELECT 1 FROM hotel_guests WHERE id = 'hg-s121-patricia')
     OR EXISTS (SELECT 1 FROM reservations WHERE id = 'res-s121-fam-lemos') THEN
    RETURN;
  END IF;

  -- Um Standard e um Deluxe livres hoje e amanhã (sem estadia sobreposta).
  SELECT ro.id INTO v_std FROM rooms ro
   WHERE ro.property_id = 'hc-demo-01' AND ro.room_type_id = 'rt-std' AND ro.status = 'available'
     AND NOT EXISTS (SELECT 1 FROM reservation_items ri JOIN reservations x ON x.id = ri.reservation_id
                      WHERE ri.room_id = ro.id AND ri.status <> 'cancelled'
                        AND x.status NOT IN ('cancelled', 'no_show', 'checked_out')
                        AND ri.check_in_date < v_today + 2 AND ri.check_out_date > v_today)
   ORDER BY ro.number DESC LIMIT 1;
  SELECT ro.id INTO v_dlx FROM rooms ro
   WHERE ro.property_id = 'hc-demo-01' AND ro.room_type_id = 'rt-dlx' AND ro.status = 'available'
     AND NOT EXISTS (SELECT 1 FROM reservation_items ri JOIN reservations x ON x.id = ri.reservation_id
                      WHERE ri.room_id = ro.id AND ri.status <> 'cancelled'
                        AND x.status NOT IN ('cancelled', 'no_show', 'checked_out')
                        AND ri.check_in_date < v_today + 2 AND ri.check_out_date > v_today)
   ORDER BY ro.number LIMIT 1;
  IF v_std IS NULL OR v_dlx IS NULL THEN
    RAISE NOTICE '121: sem Standard + Deluxe livres hoje em hc-demo-01; seed multi-quarto ignorado';
    RETURN;
  END IF;

  INSERT INTO reservations (id, property_id, confirmation_code, channel, status, primary_guest_id,
                            check_in_date, check_out_date, nights, adults, children, currency,
                            subtotal_amount, total_amount, payment_status, special_requests,
                            source_metadata, source_category, confirmed_at, created_at)
  VALUES ('res-s121-fam-lemos', 'hc-demo-01', pms_next_confirmation_code('hc-demo-01'), 'direct', 'confirmed',
          'hg-s121-patricia', v_today, v_today + 2, 2, 3, 1, 'BRL', 1800.00, 1800.00, 'unpaid',
          'Quartos próximos; berço no Deluxe.',
          '{"via":"pms","rooms":2,"family":true}'::jsonb, 'direct', now() - interval '9 days', now() - interval '9 days');

  INSERT INTO reservation_items (id, reservation_id, property_id, room_type_id, room_id, rate_plan_id,
                                 check_in_date, check_out_date, nights, adults, children,
                                 rate_amount, total_amount, nightly_breakdown, status, created_at)
  VALUES
    ('ri-s121-fam-lemos-1', 'res-s121-fam-lemos', 'hc-demo-01', 'rt-std', v_std, 'rp-bar',
     v_today, v_today + 2, 2, 2, 0, 700.00, 700.00,
     jsonb_build_array(jsonb_build_object('date', v_today, 'price', 350, 'taxes', 0),
                       jsonb_build_object('date', v_today + 1, 'price', 350, 'taxes', 0)),
     'assigned', now() - interval '9 days'),
    ('ri-s121-fam-lemos-2', 'res-s121-fam-lemos', 'hc-demo-01', 'rt-dlx', v_dlx, 'rp-bar',
     v_today, v_today + 2, 2, 1, 1, 1100.00, 1100.00,
     jsonb_build_array(jsonb_build_object('date', v_today, 'price', 550, 'taxes', 0),
                       jsonb_build_object('date', v_today + 1, 'price', 550, 'taxes', 0)),
     'assigned', now() - interval '9 days' + interval '1 second')
  ON CONFLICT DO NOTHING;

  INSERT INTO guest_stays (id, hotel_guest_id, reservation_item_id, property_id, is_primary)
  VALUES ('gs-s121-fam-lemos', 'hg-s121-patricia', 'ri-s121-fam-lemos-1', 'hc-demo-01', true)
  ON CONFLICT DO NOTHING;

  INSERT INTO folios (id, property_id, reservation_id, reservation_item_id, primary_guest_id, status, currency,
                      total_charges, total_payments, balance, opened_at)
  VALUES ('fo-s121-fam-lemos', 'hc-demo-01', 'res-s121-fam-lemos', 'ri-s121-fam-lemos-1', 'hg-s121-patricia',
          'open', 'BRL', 0, 0, 0, now() - interval '9 days')
  ON CONFLICT DO NOTHING;
END
$$;

COMMIT;
