-- Migration 098: hardening de segurança
--
-- 1) apply_promo_code estava com GRANT TO anon (desde 057). Como tem
--    efeito monetário e a função já valida property_membership por
--    auth.uid(), anon NUNCA passaria — mas é melhor revogar pra explicitar
--    a postura "fail closed" e remover a confusão de leitura.
--
-- 2) Define as RPCs anon-callable (token-based) num bloco único e
--    documentado, pra futura revisão de superfície de ataque.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- 1. Revoke anon de funções autenticadas
-- ═══════════════════════════════════════════════════════════════════

-- apply_promo_code: efeito monetário, requer membership da property.
REVOKE EXECUTE ON FUNCTION apply_promo_code(text, text) FROM anon;

-- ═══════════════════════════════════════════════════════════════════
-- 2. Anon-callable surface (whitelist explícita)
-- ═══════════════════════════════════════════════════════════════════
-- Estas RPCs são intencionalmente públicas para suportar fluxos
-- pré-login (calendário público, pre-checkin via link, survey via link).
-- Cada uma valida acesso via token de uso único OU não toca dados
-- pessoais/monetários.
--
--   public_availability(text, date, date)         · 040 · calendário
--   validate_pre_checkin_token(text)              · 055 · token check
--   submit_pre_checkin(text, jsonb)               · 055 · usa token
--   validate_survey_token(text)                   · 055 · token check
--   survey_submit(text, ...)                      · 074 · usa token
--   validate_los_for_rate_plan(text, integer, date) · 057 · sem dado pessoal

-- (Sem ALTER necessário — só documentação acima)

COMMIT;
