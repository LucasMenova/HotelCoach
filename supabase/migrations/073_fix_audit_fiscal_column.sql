-- Migration 073: fix audit_log_search_enriched.
--
-- Bug: o branch para entity_type='fiscal_invoice' usava fi.invoice_number,
-- mas a coluna em fiscal_invoices se chama nf_number (NF eletrônica).
-- A página /manager/audit quebrava com "column fi.invoice_number does
-- not exist" toda vez que tentava enriquecer entity_label.

BEGIN;

CREATE OR REPLACE FUNCTION audit_log_search_enriched(
  p_property_id text,
  p_event_type  text DEFAULT NULL,
  p_entity_type text DEFAULT NULL,
  p_entity_id   text DEFAULT NULL,
  p_actor_id    text DEFAULT NULL,
  p_from_date   timestamptz DEFAULT NULL,
  p_to_date     timestamptz DEFAULT NULL,
  p_limit       integer DEFAULT 200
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

  WITH evts AS (
    SELECT * FROM event_log
    WHERE property_id = p_property_id
      AND (p_event_type IS NULL OR event_type = p_event_type)
      AND (p_entity_type IS NULL OR entity_type = p_entity_type)
      AND (p_entity_id IS NULL OR entity_id = p_entity_id)
      AND (p_actor_id IS NULL OR actor_id = p_actor_id)
      AND (p_from_date IS NULL OR created_at >= p_from_date)
      AND (p_to_date IS NULL OR created_at <= p_to_date)
    ORDER BY created_at DESC
    LIMIT p_limit
  )
  SELECT jsonb_agg(jsonb_build_object(
    'id', e.id,
    'event_type', e.event_type,
    'source_service', e.source_service,
    'actor_id', e.actor_id,
    'actor_name', p.name,
    'actor_role', e.actor_role,
    'entity_type', e.entity_type,
    'entity_id', e.entity_id,
    'entity_label', CASE
      WHEN e.entity_type = 'reservation' THEN
        COALESCE(
          (SELECT g.full_name || ' · ' || r.confirmation_code
           FROM reservations r
           LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
           WHERE r.id = e.entity_id),
          'Reserva ' || substr(e.entity_id, 1, 12)
        )
      WHEN e.entity_type = 'reservation_item' THEN
        COALESCE(
          (SELECT g.full_name || ' · ' || r.confirmation_code
           FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
           WHERE ri.id = e.entity_id),
          'Item de reserva'
        )
      WHEN e.entity_type = 'folio' THEN
        COALESCE(
          (SELECT 'Folio · ' || COALESCE(g.full_name, 'sem hóspede')
           FROM folios f
           LEFT JOIN reservations r ON r.id = f.reservation_id
           LEFT JOIN hotel_guests g ON g.id = COALESCE(f.primary_guest_id, r.primary_guest_id)
           WHERE f.id = e.entity_id),
          'Folio ' || substr(e.entity_id, 1, 8)
        )
      WHEN e.entity_type = 'room' THEN
        COALESCE(
          (SELECT 'Quarto ' || rm.number FROM rooms rm WHERE rm.id = e.entity_id),
          'Quarto ' || e.entity_id
        )
      WHEN e.entity_type = 'hotel_guest' THEN
        COALESCE(
          (SELECT g.full_name FROM hotel_guests g WHERE g.id = e.entity_id),
          'Hóspede'
        )
      WHEN e.entity_type = 'group_block' THEN
        COALESCE(
          (SELECT gb.name FROM group_blocks gb WHERE gb.id = e.entity_id),
          'Bloco de grupo'
        )
      WHEN e.entity_type = 'corporate_invoice' THEN
        COALESCE(
          (SELECT 'Fatura ' || ci.invoice_number FROM corporate_invoices ci WHERE ci.id = e.entity_id),
          'Fatura corporate'
        )
      WHEN e.entity_type = 'housekeeping_task' THEN
        COALESCE(
          (SELECT 'Quarto ' || rm.number || ' · ' || ht.kind
           FROM housekeeping_tasks ht
           JOIN rooms rm ON rm.id = ht.room_id
           WHERE ht.id = e.entity_id),
          'Tarefa de governança'
        )
      WHEN e.entity_type = 'lost_item' THEN
        COALESCE(
          (SELECT lf.category || ': ' || substr(lf.description, 1, 40)
           FROM lost_and_found lf WHERE lf.id = e.entity_id),
          'Objeto perdido'
        )
      WHEN e.entity_type = 'laundry_order' THEN
        COALESCE(
          (SELECT 'Lavanderia ' || lo.kind ||
                  CASE WHEN lo.room_id IS NOT NULL
                       THEN ' · Quarto ' || (SELECT number FROM rooms WHERE id = lo.room_id)
                       ELSE '' END
           FROM laundry_orders lo WHERE lo.id = e.entity_id),
          'Ordem lavanderia'
        )
      WHEN e.entity_type = 'promo_code' THEN
        COALESCE(
          (SELECT 'Cupom ' || pc.code FROM promo_codes pc WHERE pc.id = e.entity_id),
          'Cupom'
        )
      WHEN e.entity_type = 'chat_message' THEN 'Mensagem'
      -- FIX: nf_number, não invoice_number
      WHEN e.entity_type = 'fiscal_invoice' THEN
        COALESCE(
          (SELECT 'NF ' || COALESCE(fi.nf_number, substr(fi.id, 1, 8))
           FROM fiscal_invoices fi WHERE fi.id = e.entity_id),
          'NF'
        )
      -- Sprint 17: novo entity_type marketing_campaign
      WHEN e.entity_type = 'marketing_campaign' THEN
        COALESCE(
          (SELECT 'Campanha · ' || mc.name FROM marketing_campaigns mc WHERE mc.id = e.entity_id),
          'Campanha'
        )
      -- Sprint 15: novo entity_type rate
      WHEN e.entity_type = 'rate' THEN
        COALESCE(
          (SELECT 'Tarifa ' || rt.name FROM room_types rt WHERE rt.id = e.entity_id),
          'Tarifa'
        )
      -- Sprint 15: novo entity_type property
      WHEN e.entity_type = 'property' THEN
        COALESCE(
          (SELECT 'Hotel · ' || prop.name FROM properties prop WHERE prop.id = e.entity_id),
          'Hotel'
        )
      ELSE e.entity_type || ' ' || substr(e.entity_id, 1, 8)
    END,
    'payload', e.payload,
    'created_at', e.created_at
  ) ORDER BY e.created_at DESC)
  INTO v_result
  FROM evts e
  LEFT JOIN profiles p ON p.id = e.actor_id;

  RETURN jsonb_build_object(
    'ok', true,
    'events', COALESCE(v_result, '[]'::jsonb),
    'count', jsonb_array_length(COALESCE(v_result, '[]'::jsonb))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION audit_log_search_enriched(text, text, text, text, text, timestamptz, timestamptz, integer) TO authenticated;

COMMIT;
