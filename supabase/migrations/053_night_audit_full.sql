-- Migration 053: Sprint 8 — Night audit expandido.
--
-- O run_night_audit existente (mig 049) só calcula KPIs e cria
-- snapshot. Mas o "auditor noturno" do Totvs (e qualquer PMS sério)
-- faz mais coisa nesse fechamento:
--
--   1. POSTA todas as diárias pendentes (chama pms_post_missing_nightlies
--      pra cada folio aberto com reserva ativa)
--   2. BUMP de housekeeping_status: occupied → dirty (failsafe se governança
--      não marcou — já fazemos)
--   3. AUTO-TRANSFER de diárias pra conta-master de evento, se reserva
--      pertence a grupo. Hóspede só vê extras (consumo) na conta dele.
--   4. CHECK de reservas confirmed que não fizeram check-in até check-in date
--      (potenciais no-show — só sinaliza, não marca automático)
--
-- A função volta jsonb com as ações executadas pra UI mostrar resumo.

BEGIN;

-- Adiciona campo group_id em reservations pra ligar reserva → conta master
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'reservations' AND column_name = 'group_master_folio_id'
  ) THEN
    ALTER TABLE reservations
      ADD COLUMN group_master_folio_id text REFERENCES folios(id) ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_reservations_group_master
  ON reservations (group_master_folio_id)
  WHERE group_master_folio_id IS NOT NULL;

CREATE OR REPLACE FUNCTION run_night_audit(
  p_property_id text,
  p_audit_date date DEFAULT CURRENT_DATE,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_preview jsonb;
  v_audit_id text;
  v_user_id text;
  v_folio_rec record;
  v_post_result record;
  v_diaries_posted integer := 0;
  v_charges_posted numeric := 0;
  v_rooms_bumped integer := 0;
  v_pending_no_show integer := 0;
  v_master_transfers integer := 0;
  v_master_transfer_amount numeric := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF EXISTS (
    SELECT 1 FROM night_audits WHERE property_id = p_property_id
      AND audit_date = p_audit_date AND status = 'closed'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_closed');
  END IF;

  v_user_id := auth.uid()::text;

  -- ─── PASSO 1: Posta diárias pendentes ─────────────────────────────
  -- Pra cada folio aberto de reserva ativa (checked_in OR confirmed),
  -- chama pms_post_missing_nightlies. Esta função só posta noites que
  -- ainda não foram lançadas (idempotente via metadata.nightIndex).
  FOR v_folio_rec IN
    SELECT f.id AS folio_id, ri.id AS item_id
    FROM folios f
    JOIN reservations r ON r.id = f.reservation_id
    JOIN reservation_items ri ON ri.reservation_id = r.id
    WHERE f.property_id = p_property_id
      AND f.status = 'open'
      AND r.status IN ('checked_in')
      AND ri.check_in_date <= p_audit_date
      AND ri.check_out_date > p_audit_date
    ORDER BY ri.created_at
  LOOP
    SELECT * INTO v_post_result
    FROM pms_post_missing_nightlies(v_folio_rec.folio_id, v_folio_rec.item_id);
    v_diaries_posted := v_diaries_posted + COALESCE(v_post_result.posted_nights, 0);
    v_charges_posted := v_charges_posted + COALESCE(v_post_result.added_charges, 0);
  END LOOP;

  -- ─── PASSO 2: Auto-transfer diárias pra conta master de evento ───
  -- Reservas com group_master_folio_id setado tem suas diárias do dia
  -- transferidas pro folio master. Hóspede só paga extras.
  WITH transfers AS (
    UPDATE folio_items fi
    SET folio_id = r.group_master_folio_id,
        metadata = COALESCE(fi.metadata, '{}'::jsonb) || jsonb_build_object(
          'auto_transferred_from', fi.folio_id,
          'auto_transferred_at', now(),
          'auto_transfer_reason', 'group_master_audit'
        )
    FROM folios f
    JOIN reservations r ON r.id = f.reservation_id
    WHERE fi.folio_id = f.id
      AND fi.kind = 'room'
      AND fi.posted_at::date = p_audit_date
      AND fi.voided = false
      AND r.group_master_folio_id IS NOT NULL
      AND r.group_master_folio_id <> f.id
    RETURNING fi.amount
  )
  SELECT COUNT(*), COALESCE(SUM(amount), 0)
  INTO v_master_transfers, v_master_transfer_amount FROM transfers;

  -- Recalcula totals dos folios afetados
  IF v_master_transfers > 0 THEN
    UPDATE folios f
    SET total_charges = COALESCE((
      SELECT SUM(fi.amount) FROM folio_items fi
      WHERE fi.folio_id = f.id AND fi.kind <> 'payment' AND fi.kind <> 'refund' AND fi.voided = false
    ), 0),
    total_payments = COALESCE((
      SELECT SUM(-fi.amount) FROM folio_items fi
      WHERE fi.folio_id = f.id AND fi.kind = 'payment' AND fi.voided = false
    ), 0) + COALESCE((
      SELECT SUM(fi.amount) FROM folio_items fi
      WHERE fi.folio_id = f.id AND fi.kind = 'refund' AND fi.voided = false
    ), 0)
    WHERE f.property_id = p_property_id
      AND (f.id IN (
        SELECT DISTINCT r2.group_master_folio_id FROM reservations r2
        WHERE r2.property_id = p_property_id AND r2.group_master_folio_id IS NOT NULL
      ) OR f.reservation_id IN (
        SELECT r2.id FROM reservations r2
        WHERE r2.group_master_folio_id IS NOT NULL
      ));

    UPDATE folios SET balance = total_charges - total_payments, updated_at = now()
    WHERE property_id = p_property_id;
  END IF;

  -- ─── PASSO 3: Calcula KPIs (preview) ─────────────────────────────
  v_preview := preview_night_audit(p_property_id, p_audit_date);
  IF (v_preview->>'ok')::boolean = false THEN
    RETURN v_preview;
  END IF;

  -- ─── PASSO 4: Bump rooms occupied → dirty ────────────────────────
  WITH bumped AS (
    UPDATE rooms
    SET housekeeping_status = 'dirty', updated_at = now()
    WHERE property_id = p_property_id
      AND id IN (
        SELECT ri.room_id FROM reservation_items ri
        JOIN reservations r ON r.id = ri.reservation_id
        WHERE ri.property_id = p_property_id
          AND ri.check_out_date = p_audit_date
          AND ri.room_id IS NOT NULL
          AND r.status = 'checked_out'
      )
      AND housekeeping_status = 'clean'
    RETURNING id
  )
  SELECT COUNT(*) INTO v_rooms_bumped FROM bumped;

  -- ─── PASSO 5: Sinaliza confirmed sem check-in (potencial no-show) ─
  SELECT COUNT(*) INTO v_pending_no_show
  FROM reservations r
  WHERE r.property_id = p_property_id
    AND r.status = 'confirmed'
    AND r.check_in_date <= p_audit_date;

  -- ─── PASSO 6: Persiste snapshot ──────────────────────────────────
  v_audit_id := 'audit-' || p_property_id || '-' || p_audit_date;

  INSERT INTO night_audits (
    id, property_id, audit_date, total_rooms, rooms_occupied,
    rooms_arrival, rooms_departure, rooms_in_house, rooms_no_show,
    occupancy_pct, adr, revpar, total_revenue, total_payments, ar_balance,
    pending_folios, pending_charges_total, rooms_dirty, rooms_out_of_service,
    summary, notes, closed_by, status
  ) VALUES (
    v_audit_id, p_property_id, p_audit_date,
    (v_preview->>'total_rooms')::integer,
    (v_preview->>'rooms_occupied')::integer,
    (v_preview->>'rooms_arrival')::integer,
    (v_preview->>'rooms_departure')::integer,
    (v_preview->>'rooms_in_house')::integer,
    (v_preview->>'rooms_no_show')::integer,
    (v_preview->>'occupancy_pct')::numeric,
    (v_preview->>'adr')::numeric,
    (v_preview->>'revpar')::numeric,
    (v_preview->>'total_revenue')::numeric,
    (v_preview->>'total_payments')::numeric,
    (v_preview->>'ar_balance')::numeric,
    (v_preview->>'pending_folios')::integer,
    (v_preview->>'pending_charges_total')::numeric,
    (v_preview->>'rooms_dirty')::integer + v_rooms_bumped,
    (v_preview->>'rooms_out_of_service')::integer,
    v_preview || jsonb_build_object(
      'diaries_posted', v_diaries_posted,
      'charges_posted', v_charges_posted,
      'rooms_bumped_dirty', v_rooms_bumped,
      'pending_no_show', v_pending_no_show,
      'master_transfers', v_master_transfers,
      'master_transfer_amount', v_master_transfer_amount
    ),
    p_notes, v_user_id, 'closed'
  )
  ON CONFLICT (property_id, audit_date) DO UPDATE
  SET summary = EXCLUDED.summary,
      notes = COALESCE(EXCLUDED.notes, night_audits.notes),
      closed_at = now();

  -- Event log
  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('night_audit.closed', 'platform', p_property_id, v_user_id,
          'night_audit', v_audit_id,
          jsonb_build_object(
            'auditDate', p_audit_date,
            'diariesPosted', v_diaries_posted,
            'chargesPosted', v_charges_posted,
            'roomsBumped', v_rooms_bumped,
            'pendingNoShow', v_pending_no_show,
            'masterTransfers', v_master_transfers
          ));

  RETURN jsonb_build_object(
    'ok', true,
    'audit_id', v_audit_id,
    'audit_date', p_audit_date,
    'summary', v_preview,
    'actions', jsonb_build_object(
      'diaries_posted', v_diaries_posted,
      'charges_posted', v_charges_posted,
      'rooms_bumped_dirty', v_rooms_bumped,
      'pending_no_show_alerts', v_pending_no_show,
      'group_master_transfers', v_master_transfers,
      'group_master_transfer_amount', v_master_transfer_amount
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION run_night_audit(text, date, text) TO authenticated;

COMMIT;
