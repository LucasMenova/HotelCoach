-- Migration 035: fechamento de caixa diário.
--
-- Objetivo: no fim do dia, gerar um snapshot dos pagamentos recebidos
-- (por método: cash, pix, cartão, etc.) para conciliação manual com a
-- máquina de cartão e o caixa físico.
--
-- Modelo:
--   · cash_closures: 1 row por (property_id, close_date). Guarda totals
--     agregados em JSONB (chave = payment_method) + metadata (quem
--     fechou, quando, observações).
--   · RPC close_cash_day: agrega folio_items kind IN ('payment','refund')
--     do dia e cria a row. Idempotente: se já existe closure para a
--     data, retorna erro (usuário precisa "reabrir" manualmente via
--     delete se quiser refazer — feature posterior).
--
-- Scope limitado (MVP):
--   · NÃO bloqueia lançamentos retroativos. Pagamentos posteriores
--     caem no próximo closure. Isso é fiscal-friendly porque mantém
--     o histórico real, mas exige que o usuário saiba que "o caixa
--     fechado é só um retrato".
--   · closed_by = profile.id via pms_current_profile_id() (helper 034)

BEGIN;

CREATE TABLE IF NOT EXISTS cash_closures (
  id            text PRIMARY KEY,
  property_id   text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  close_date    date NOT NULL,
  closed_at     timestamptz NOT NULL DEFAULT now(),
  closed_by     text REFERENCES profiles(id) ON DELETE SET NULL,
  totals        jsonb NOT NULL DEFAULT '{}'::jsonb,
  total_amount  numeric(14, 2) NOT NULL DEFAULT 0,
  item_count    integer NOT NULL DEFAULT 0,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, close_date)
);

CREATE INDEX IF NOT EXISTS idx_cash_closures_property_date
  ON cash_closures(property_id, close_date DESC);

ALTER TABLE cash_closures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cash_closures_read ON cash_closures;
CREATE POLICY cash_closures_read ON cash_closures
  FOR SELECT USING (property_id IN (SELECT property_id FROM user_property_ids()));

DROP POLICY IF EXISTS cash_closures_write_members ON cash_closures;
CREATE POLICY cash_closures_write_members ON cash_closures
  FOR ALL USING (property_id IN (SELECT property_id FROM user_property_ids()))
  WITH CHECK (property_id IN (SELECT property_id FROM user_property_ids()));

-- ═════════════════════════════════════════════════════════════════════
-- RPC close_cash_day: fecha o caixa de uma data específica
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION close_cash_day(
  p_property_id text,
  p_close_date  date,
  p_notes       text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_closure_id    text;
  v_existing      text;
  v_totals        jsonb := '{}'::jsonb;
  v_total_amount  numeric(14, 2) := 0;
  v_item_count    integer := 0;
  v_method_row    record;
  v_profile_id    text;
BEGIN
  IF p_property_id IS NULL OR p_close_date IS NULL THEN
    RAISE EXCEPTION 'property_id and close_date are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pms_assert_property_member(p_property_id);

  -- Idempotência: se já existe fechamento pra esta data, erro
  SELECT id INTO v_existing
    FROM cash_closures
    WHERE property_id = p_property_id AND close_date = p_close_date;

  IF v_existing IS NOT NULL THEN
    RAISE EXCEPTION 'Cash already closed for %', p_close_date
      USING ERRCODE = '22023';
  END IF;

  v_profile_id := pms_current_profile_id();
  v_closure_id := 'cc-' || to_char(p_close_date, 'YYYYMMDD') || '-'
                  || substring(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  -- Agrega payments/refunds do dia por payment_method
  FOR v_method_row IN
    SELECT
      COALESCE(payment_method, 'unknown') AS method,
      -- amount é signed: payment=-abs, refund=+abs
      -- O "entrou" real no caixa é -SUM(amount)
      ROUND(-SUM(amount)::numeric, 2) AS net_amount,
      COUNT(*)::int AS n
    FROM folio_items
    WHERE property_id = p_property_id
      AND kind IN ('payment', 'refund')
      AND posted_at >= (p_close_date::timestamptz)
      AND posted_at <  (p_close_date + 1)::timestamptz
    GROUP BY COALESCE(payment_method, 'unknown')
  LOOP
    v_totals := v_totals || jsonb_build_object(
      v_method_row.method,
      jsonb_build_object('amount', v_method_row.net_amount, 'count', v_method_row.n)
    );
    v_total_amount := v_total_amount + v_method_row.net_amount;
    v_item_count := v_item_count + v_method_row.n;
  END LOOP;

  INSERT INTO cash_closures(
    id, property_id, close_date, closed_by,
    totals, total_amount, item_count, notes
  ) VALUES (
    v_closure_id, p_property_id, p_close_date, v_profile_id,
    v_totals, v_total_amount, v_item_count, NULLIF(trim(p_notes), '')
  );

  INSERT INTO event_log(event_type, source_service, property_id, actor_id,
                        entity_type, entity_id, payload)
  VALUES ('cash.closed', 'finance-intel', p_property_id, auth.uid()::text,
          'cash_closure', v_closure_id,
          jsonb_build_object(
            'closeDate',    p_close_date,
            'totalAmount',  v_total_amount,
            'itemCount',    v_item_count,
            'totals',       v_totals
          ));

  RETURN jsonb_build_object(
    'ok',          true,
    'closureId',   v_closure_id,
    'totalAmount', v_total_amount,
    'itemCount',   v_item_count,
    'totals',      v_totals
  );
END;
$$;

GRANT EXECUTE ON FUNCTION close_cash_day(text, date, text) TO authenticated;

-- ═════════════════════════════════════════════════════════════════════
-- RPC preview_cash_day: mostra os totais SEM fechar (pra UI mostrar)
-- ═════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION preview_cash_day(
  p_property_id text,
  p_close_date  date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_totals        jsonb := '{}'::jsonb;
  v_total_amount  numeric(14, 2) := 0;
  v_item_count    integer := 0;
  v_already       boolean := false;
  v_method_row    record;
BEGIN
  PERFORM pms_assert_property_member(p_property_id);

  SELECT EXISTS(
    SELECT 1 FROM cash_closures
    WHERE property_id = p_property_id AND close_date = p_close_date
  ) INTO v_already;

  FOR v_method_row IN
    SELECT
      COALESCE(payment_method, 'unknown') AS method,
      ROUND(-SUM(amount)::numeric, 2) AS net_amount,
      COUNT(*)::int AS n
    FROM folio_items
    WHERE property_id = p_property_id
      AND kind IN ('payment', 'refund')
      AND posted_at >= (p_close_date::timestamptz)
      AND posted_at <  (p_close_date + 1)::timestamptz
    GROUP BY COALESCE(payment_method, 'unknown')
  LOOP
    v_totals := v_totals || jsonb_build_object(
      v_method_row.method,
      jsonb_build_object('amount', v_method_row.net_amount, 'count', v_method_row.n)
    );
    v_total_amount := v_total_amount + v_method_row.net_amount;
    v_item_count := v_item_count + v_method_row.n;
  END LOOP;

  RETURN jsonb_build_object(
    'alreadyClosed', v_already,
    'totalAmount',   v_total_amount,
    'itemCount',     v_item_count,
    'totals',        v_totals
  );
END;
$$;

GRANT EXECUTE ON FUNCTION preview_cash_day(text, date) TO authenticated;

COMMIT;
