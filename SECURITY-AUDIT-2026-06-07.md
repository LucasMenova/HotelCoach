# Security Audit — Domus Hotel — 2026-06-07

> Auditoria read-only automatizada (Claude). Escopo: middleware (app + admin), AuthContext/PropertyContext, os 5 edge functions + `_shared/*`, ~105 migrations (RLS), rotas LLM (`/api/ocr`, `/api/ai/digest-narrative`), rotas admin (sql/run, impersonate, cron) e RPCs públicos/LGPD.

## Resumo — Crítico 3 · Alto 3 · Médio 5 · Baixo 4

A arquitetura de RLS é sólida e consistente. Os furos reais estão concentrados em: (a) duas rotas Next.js de LLM sem auth, (b) IDOR no audit do `platform`, (c) segredos de produção vivos no disco.

---

## 🔴 Crítico

### 1. `/api/ocr` sem autenticação → queima da chave Anthropic / DoS financeiro — `src/app/api/ocr/route.ts:118,185`
O `POST` não chama `getUser()` nem verifica sessão antes de `client.messages.create`. O middleware ignora `/api/` (`src/middleware.ts:78`). Qualquer um na internet faz o servidor chamar a Claude por conta do hotel (custo ilimitado) e grava `event_log` via service-role com payload controlado.
**Correção:** no topo do `POST`, `createSupabaseServerClient()` + `getUser()` → 401 se `!user`; idealmente exigir membership.

### 2. `/api/ai/digest-narrative` sem auth + prompt 100% controlado pelo cliente — `src/app/api/ai/digest-narrative/route.ts:28-45,59`
Sem check de sessão. O atacante controla todo o `context` concatenado no prompt → relay LLM grátis (DoS de custo) + prompt injection trivial. Sem rate-limit.
**Correção:** mesmo gate `getUser()` + 401; validar `propertyId` ∈ memberships; tratar `context` como dado.

### 3. Segredos de produção vivos em texto puro no disco — `.env.local:2,8,12,22` + `.partner-diego.creds`
`SUPABASE_SECRET_KEY` (JWT service_role válido até 2036 — bypassa toda RLS), `ANTHROPIC_API_KEY`, `DATABASE_URL` com senha, `VAPID_PRIVATE_KEY`, e senha em claro em `.partner-diego.creds`. **Não estão no git** (gitignored, histórico limpo) — risco é exposição local/backup, não leak de repo.
**Correção:** rotacionar as 4 chaves (apareceram num artefato lido por terceiros); fonte única no Vercel/Supabase secrets; apagar `.partner-diego.creds`.

---

## 🟠 Alto

### 4. IDOR cross-tenant no audit log do `platform` — `supabase/functions/platform/index.ts:351,355,385,390`
`handleAudit`/`handleAuditExport` chamam `requireAuth(req)` **sem `propertyHint`** e usam `?property=` cru como filtro service-role, sem checar membership. Um manager do Hotel A faz `GET /platform/audit?property=<id-hotel-B>` e lê (ou exporta 5000 linhas CSV) o event_log do Hotel B (PII, finanças).
**Correção:** `requireAuth(req, url.searchParams.get('property'))` e usar `ctx.propertyId` (nunca o raw param).

### 5. Tabela `payments` gravável por qualquer membro, incluindo `staff` — `supabase/migrations/046_billing_fiscal_payments.sql:124,128`
`payments_insert/update` checam só `property_id IN user_property_ids()`, sem role — diferente de `folios`/`folio_items` (que exigem owner/manager). Com ~47 mutações client-side via RLS, um `staff` registra pagamento falso / altera `amount`/`status` do próprio browser.
**Correção:** alinhar com `folios` — exigir `role IN ('owner','manager')` em payments/fiscal_invoices/cash_*.

### 6. CORS `*` em todos os edge functions — `supabase/functions/_shared/cors.ts:2`
`Access-Control-Allow-Origin: '*'` em todo o backend. Risco hoje é baixo-médio (auth por Bearer, não cookie), mas é trivialmente endurecível e vira vetor se algum endpoint passar a depender de credencial ambiente.
**Correção:** allow-list de origem (`NEXT_PUBLIC_DOMUS_URL`, admin URL).

---

## 🟡 Médio

### 7. `anonymize_profile` / `export_user_data`: autz depende de `auth.uid() IS NOT NULL` (footgun destrutivo) — `supabase/migrations/104_lgpd_compliance_fix.sql:36,141`
Guard `IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id`. Pelo caminho `authenticated` é seguro, mas qualquer contexto com `auth.uid()` NULL (service-role, futuro edge proxy) anonimiza/exporta dados de um id arbitrário.
**Correção:** fail-closed — `IF v_caller IS NULL OR v_caller <> p_auth_user_id THEN RAISE`; override admin explícito.

### 8. `handleSignUpload` assina upload sem escopar `path` por propriedade — `supabase/functions/platform/index.ts:469,480`
Valida só o `bucket`; o `path` é controlado pelo cliente. Membro de qualquer property gera signed URL pra caminho de outro tenant em bucket compartilhado.
**Correção:** forçar `path.startsWith(ctx.propertyId + '/')` + membership da property alvo.

### 9. `handleClientEvent` confia no `propertyId` do corpo — `supabase/functions/platform/index.ts:132,138`
Se o `propertyHint` não bate numa membership, `requireAuth` cai no `membershipList[0]` mas o `emitEvent` grava `propertyId` cru do corpo → spoofing do audit trail (não vaza dados).
**Correção:** usar só `ctx.propertyId` no `emitEvent`, ou 403 quando o hint não ∈ memberships.

### 10. `submit_pre_checkin` permite sobrescrita ilimitada de PII enquanto o token não expira — `supabase/migrations/055_sprint10_compliance.sql:403`
Re-submissão atualiza nome/documento/endereço quantas vezes quiser até o token expirar/aprovar. Quem obtiver o link altera dados de FNRH pós-envio. Sem rate-limit.
**Correção:** bloquear amend após `approved_at`; invalidar token no 1º submit.

### 11. Senha de demo embutida no bundle do browser — `src/components/auth/QuickLoginModal.tsx:18`
`NEXT_PUBLIC_DEMO_PASSWORD || 'demo-casa-coach-2026'` — todo `NEXT_PUBLIC_*` vai pro client. Se contas demo usam isso em prod, a senha é pública.
**Correção:** contas demo isoladas/descartáveis; auto-login via endpoint server-side com senha em env server-only.

---

## ⚪ Baixo

### 12. `admin_run_query` usa blacklist de keywords (bypassável) — `supabase/migrations/018_admin_tools.sql:70`
Console SQL admin-only `SECURITY DEFINER` com filtro por substring (contornável). Admin comprometido tem RCE-SQL.
**Correção:** rodar em transação `READ ONLY` / role sem escrita, em vez de blacklist.

### 13. `handleListUsers` retorna email/telefone de todos os membros pra role `manager` — `supabase/functions/identity/index.ts:76,87`
Exposição intra-tenant. Confirmar se manager deve ver contatos completos de outros staff/owners.
**Correção:** mascarar contatos pra manager se a política de RH pedir.

### 14. `handleIngest` confia integralmente no corpo sob a chave interna — `supabase/functions/platform/index.ts:64`
Protegido por `x-internal-key`, mas se a chave vazar, eventos forjados (qualquer actor/property) entram no audit log.
**Correção:** validar `type` contra enum; rotação periódica da chave.

### 15. Mensagens de erro do Postgres repassadas cruas ao cliente — vários (finance-intel:118, operations:104, platform:375)
`return error(dbErr.message, 500)` vaza nomes de colunas/constraints (information disclosure baixo).
**Correção:** logar no servidor, devolver mensagem genérica + código de correlação.

---

## ✅ O que já está bem feito
- Validação de token server-side via `supabase.auth.getUser()` em middleware e `requireAuth` (nunca claims não verificados).
- O bug histórico do `propertyHint` sem verificação **não existe mais** no helper (`_shared/auth.ts:46` valida contra memberships).
- RLS property-scoped real e consistente; `USING (true)` da 000 derrubado pela 007; tabelas financeiras (folios/rates) restritas a owner/manager.
- Service-role nunca no cliente; app admin bem isolada (`admin_access`, impersonation com cookie HttpOnly, bloqueio admin→admin).
- Sem SQL injection por concatenação (usa `format()` com placeholders); RPCs `anon` minimalistas; tokens de check-in com 144 bits.
