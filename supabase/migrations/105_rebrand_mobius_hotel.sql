-- Migration 105: rebrand Domus → Mobius Hotel (camada de dados).
--
-- 1. Cron jobs (pg_cron): domus-* → mobius-*. Mesmos schedules, mesma
--    função call_platform_cron; só o nome muda. Idempotente.
-- 2. Dados de demo com a marca no nome (tratamento de spa signature).
-- 3. COMMENT de tabelas/colunas (metadata do admin entity browser):
--    "Domus" → "Mobius Hotel".
--
-- Não renomeia identificadores internos (coluna domus_room_type_id,
-- property id hc-demo-01, job IDs antigos em logs): custo alto de FKs e
-- queries pra ganho estético. Registrado como tech debt no CLAUDE.md.

BEGIN;

-- 1. Cron ───────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobname) FROM cron.job
     WHERE jobname IN ('domus-monthly-digest', 'domus-deviation-detect', 'domus-preventive-due',
                       'mobius-monthly-digest', 'mobius-deviation-detect', 'mobius-preventive-due');

    PERFORM cron.schedule('mobius-monthly-digest',   '0 3 1 * *', $cron$SELECT call_platform_cron('monthly-digest');$cron$);
    PERFORM cron.schedule('mobius-deviation-detect', '0 7 * * *', $cron$SELECT call_platform_cron('deviation-detect');$cron$);
    PERFORM cron.schedule('mobius-preventive-due',   '0 9 * * *', $cron$SELECT call_platform_cron('preventive-due');$cron$);
  END IF;
END
$$;

-- 2. Dados de demo ──────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.spa_treatments') IS NOT NULL THEN
    UPDATE public.spa_treatments
       SET name = replace(name, 'Ritual Domus', 'Ritual Möbius')
     WHERE name LIKE '%Ritual Domus%';
  END IF;
END
$$;

-- 3. Metadata (COMMENT ON) ─────────────────────────────────────────────
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass::text AS rel, d.description
      FROM pg_description d
      JOIN pg_class c ON c.oid = d.objoid AND d.objsubid = 0
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('r', 'p')
       AND d.description LIKE '%Domus%'
  LOOP
    EXECUTE format('COMMENT ON TABLE %s IS %L', r.rel,
                   replace(replace(r.description, 'Domus Hotel', 'Mobius Hotel'), 'Domus', 'Mobius Hotel'));
  END LOOP;
END
$$;

COMMIT;
