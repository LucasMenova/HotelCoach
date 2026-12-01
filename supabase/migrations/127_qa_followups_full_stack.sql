-- ═══════════════════════════════════════════════════════════════════
-- 127 · Ajustes da suíte de QA sobre a pilha completa (000–126)
--
-- A suíte scripts/db-local/qa/run-all.sh, rodada com todas as migrations,
-- apontou dois itens introduzidos pela 126 (KDS/impressão):
--   1. Funções internas fb_kds__* executáveis por authenticated (alto).
--      São helpers usados só dentro das RPCs SECURITY DEFINER.
--   2. property_id sem índice líder em tabelas novas (baixo): as policies
--      de RLS filtram por property_id.
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════

-- §1 Helpers internos do KDS: sem EXECUTE para clientes
REVOKE ALL ON FUNCTION public.fb_kds__station_label(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fb_kds__default_sla(text) FROM PUBLIC, anon, authenticated;

-- §2 Índices por property_id (RLS)
CREATE INDEX IF NOT EXISTS idx_import_batch_rows_property ON public.import_batch_rows (property_id);
CREATE INDEX IF NOT EXISTS idx_fb_kds_stations_property ON public.fb_kds_stations (property_id);
CREATE INDEX IF NOT EXISTS idx_fb_print_settings_property ON public.fb_print_settings (property_id);
