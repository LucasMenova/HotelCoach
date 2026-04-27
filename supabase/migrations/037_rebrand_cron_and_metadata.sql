-- Migration 037: rebrand de cron jobs + admin metadata.
--
-- Limpa as últimas referências internas a "Casa Coach":
--   1. Cron jobs (pg_cron) re-criados com prefixo domus-*.
--      Os 3 antigos casa-coach-* são desagendados; mesmos schedules,
--      mesma função call_platform_cron, só o nome muda.
--   2. COMMENT de tabelas (jsonb metadata usado pelo admin entity
--      browser, migration 013): troca "Casa Coach" → "Domus" no
--      description das properties.
--
-- Idempotente: se os jobs antigos não existem (fresh DB), os SELECT
-- cron.unschedule abaixo levantariam erro — ignoramos via DO block
-- com tratamento. Re-rodar a migration não duplica.
--
-- Não toca em hc-demo-01 (property ID) — esse rename ficaria caro
-- (FKs em reservations, rooms, folios, etc.) pra ganho meramente
-- estético. Marcado como tech debt no CLAUDE.md.

BEGIN;

-- ═════════════════════════════════════════════════════════════════════
-- 1. Cron jobs — desagenda os antigos e cria os novos
-- ═════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  -- Desagenda jobs antigos se existirem (idempotente)
  PERFORM cron.unschedule('casa-coach-monthly-digest')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'casa-coach-monthly-digest');
  PERFORM cron.unschedule('casa-coach-deviation-detect')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'casa-coach-deviation-detect');
  PERFORM cron.unschedule('casa-coach-preventive-due')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'casa-coach-preventive-due');

  -- Também desagenda os domus-* se já existirem (re-running migration)
  PERFORM cron.unschedule('domus-monthly-digest')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'domus-monthly-digest');
  PERFORM cron.unschedule('domus-deviation-detect')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'domus-deviation-detect');
  PERFORM cron.unschedule('domus-preventive-due')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'domus-preventive-due');
END
$$;

-- Re-agenda com prefixo domus-* (mesmos schedules)
SELECT cron.schedule(
  'domus-monthly-digest',
  '0 3 1 * *',
  $$SELECT call_platform_cron('monthly-digest');$$
);

SELECT cron.schedule(
  'domus-deviation-detect',
  '0 7 * * *',
  $$SELECT call_platform_cron('deviation-detect');$$
);

SELECT cron.schedule(
  'domus-preventive-due',
  '0 9 * * *',
  $$SELECT call_platform_cron('preventive-due');$$
);

-- ═════════════════════════════════════════════════════════════════════
-- 2. Admin entity metadata — troca "Casa Coach" → "Domus"
-- ═════════════════════════════════════════════════════════════════════

COMMENT ON TABLE public.properties IS
$${"domain":"platform","label":"Propriedades","icon":"Building2","description":"Cadastro de propriedades gerenciadas pelo Domus.","display_fields":["id","name","location","type","status","bedrooms","bathrooms"],"order_by":"created_at desc"}$$;

COMMIT;
