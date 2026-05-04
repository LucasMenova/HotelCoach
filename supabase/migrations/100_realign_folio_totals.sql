-- Migration 100: realinha total_charges / total_payments / balance dos folios
--
-- Bug: 13 folios com total_charges divergente do SUM dos charge items
--      e 59 folios com total_payments divergente. Causa provável: seed
--      antigo que populou folios sem chamar a RPC OU trigger faltando em
--      operações batch. Detectado via testes adversariais (J1, J4).
--
-- Convenção (de 052_folio_operations.sql):
--   total_charges  = SUM(folio_items.amount) WHERE kind NOT IN ('payment','refund')
--   total_payments = -SUM(folio_items.amount) WHERE kind IN ('payment','refund')
--                    + SUM(payments.amount) WHERE folio_id matches
--   balance        = total_charges - total_payments
--
-- Fix: recalcular pra todos os folios não-voided. Status closed/settled
-- não-voided também são realinhados — se a contabilidade vai usar esses
-- números, melhor estarem certos.

BEGIN;

-- 1) Realinha total_charges
UPDATE folios f SET total_charges = COALESCE((
  SELECT SUM(fi.amount) FROM folio_items fi
   WHERE fi.folio_id = f.id AND fi.kind NOT IN ('payment','refund')
), 0)
WHERE f.status <> 'voided';

-- 2) Realinha total_payments (folio_items negativos + payments table)
UPDATE folios f SET total_payments = (
  COALESCE((
    SELECT -SUM(fi.amount) FROM folio_items fi
     WHERE fi.folio_id = f.id AND fi.kind IN ('payment','refund')
  ), 0) +
  COALESCE((
    SELECT SUM(p.amount) FROM payments p WHERE p.folio_id = f.id
  ), 0)
)
WHERE f.status <> 'voided';

-- 3) Realinha balance
UPDATE folios SET balance = total_charges - total_payments
 WHERE status <> 'voided';

UPDATE folios SET updated_at = now() WHERE status <> 'voided';

COMMIT;
