-- Migration 065: Políticas do hotel.
--
-- A página /manager/preferences era residual do template residencial
-- (mostrava preferências de "residentes" — almofada favorita, fragrância
-- preferida, restrições alimentares). Pra um hotel boutique isso é
-- inútil. Reescrevemos como "Políticas do Hotel" — config de check-in/
-- check-out, café, wifi, pet, fumante, etc.
--
-- Esquema: jsonb opaco em properties.policies. Frontend valida o shape.
-- Não criamos colunas novas pra cada política porque essa lista cresce
-- (curfew, voltagem, idiomas falados, ...) e fica engessado.
--
-- RPCs:
--   1. get_property_policies(property_id)            — read
--   2. update_property_policies(property_id, jsonb)  — write (manager+)

BEGIN;

ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS policies jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Default policies inicial pra hotéis novos (só preenche se vazio)
UPDATE properties
SET policies = jsonb_build_object(
  'checkInTime',         '15:00',
  'checkOutTime',        '11:00',
  'earlyCheckInFee',     0,
  'lateCheckOutFee',     0,
  'breakfastIncluded',   true,
  'breakfastTimeStart',  '07:00',
  'breakfastTimeEnd',    '10:30',
  'wifiName',            '',
  'wifiPassword',        '',
  'petPolicy',           'not_allowed',
  'petFee',              0,
  'smokingPolicy',       'outdoor_only',
  'kidsAllowed',         true,
  'kidsAgeFreeBreakfast', 6,
  'parkingAvailable',    true,
  'parkingFree',         true,
  'parkingFee',          0,
  'cancellationDefault', 'Até 24h antes do check-in',
  'houseRules',          'Silêncio entre 22h e 7h.',
  'currency',            'BRL',
  'languages',           jsonb_build_array('pt', 'en'),
  'voltage',             '127V',
  'phone',               '',
  'email',               '',
  'address',             ''
)
WHERE policies = '{}'::jsonb OR policies IS NULL;

-- ═══════════════════════════════════════════════════════════════════
-- get_property_policies — read
-- ═══════════════════════════════════════════════════════════════════

DROP FUNCTION IF EXISTS get_property_policies(text);

CREATE OR REPLACE FUNCTION get_property_policies(p_property_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_policies jsonb;
  v_name     text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT policies, name INTO v_policies, v_name
  FROM properties
  WHERE id = p_property_id;

  IF v_policies IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'name', v_name,
    'policies', v_policies
  );
END;
$$;

GRANT EXECUTE ON FUNCTION get_property_policies(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- update_property_policies — write (manager / owner only)
-- ═══════════════════════════════════════════════════════════════════
-- Faz merge raso (||) com as políticas existentes pra que o frontend
-- possa enviar parcialmente (ex: só checkInTime) sem nuke do resto.

DROP FUNCTION IF EXISTS update_property_policies(text, jsonb);

CREATE OR REPLACE FUNCTION update_property_policies(
  p_property_id text,
  p_patch       jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor      text := auth.uid()::text;
  v_role       text;
  v_new        jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_property_ids() upi WHERE upi.property_id = p_property_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- Apenas manager / owner podem editar políticas
  SELECT pm.role INTO v_role
  FROM property_memberships pm
  WHERE pm.auth_user_id = auth.uid()
    AND pm.property_id = p_property_id
  LIMIT 1;

  IF v_role NOT IN ('owner', 'manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'manager_only');
  END IF;

  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_patch');
  END IF;

  UPDATE properties
  SET policies = COALESCE(policies, '{}'::jsonb) || p_patch
  WHERE id = p_property_id
  RETURNING policies INTO v_new;

  -- Audit log
  INSERT INTO event_log (
    property_id, event_type, source_service,
    actor_id, actor_role,
    entity_type, entity_id, payload
  ) VALUES (
    p_property_id, 'property.policies_updated', 'main_app',
    v_actor, v_role,
    'property', p_property_id,
    jsonb_build_object('patch', p_patch)
  );

  RETURN jsonb_build_object('ok', true, 'policies', v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION update_property_policies(text, jsonb) TO authenticated;

COMMIT;
