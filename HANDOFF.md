# Handoff — Domus Hotel

**Versão 2.1** · 02/06/2026 (atualizado de v2.0 · 15/05)

Oi. Você está pegando o **Domus Hotel** — hospitality OS pra boutique
hotels (5-30 quartos), construído sobre fork do `casa-coach-template`
(residencial do Bernardo).

Esse documento é o que você precisa pra **operar o repo a partir de
hoje**. Pra contexto completo do projeto (decisões, brand book,
auditoria, LGPD, performance) leia também:

- `CLAUDE.md` — guia técnico operacional (regras firmes, padrões)
- `docs/CONTEXTO-DOMUS-HOTEL.pdf` — 15 páginas, contexto editorial
- `docs/LGPD/` — Política, Termos, ROPA, Incident Response

---

## Estado atual em uma linha

**104 migrations · ~70k LOC TypeScript · ~120 páginas · 5 edge
functions · diagnóstico final 23/23 verde · smoke completo 14 camadas
75/76 verde · stress 100 VUs / 32k ops / p99 110ms · pronto pra UHNW.**

## Mudanças desde v2.0 (15/05 → 02/06)

- ✅ Smoke completo de 14 camadas portado do Casa (`npm run test:smoke:complete`)
- ✅ Scripts demo: `check-demo-data.mjs` + `seed-demo-data.mjs`
- ✅ Diego Menova provisionado como owner em `hc-demo-01` (script `onboard-partner.ts`)
- ✅ MFA gate ficou **graceful** — sem fator enrolled passa; com fator força AAL2
- ✅ Página `/owner/digest` redesenhada + nova rota `/api/ai/digest-narrative`
- ✅ Dados demo populados: 8 canais OTA · 31 NPS · 9 lost-found · 5 campanhas · 3 rate plans

---

## 1. Acesso

```
Produção:  https://domus-nu-three.vercel.app
GitHub:    https://github.com/LucasMenova/HotelCoach
Login:     lucas@hotelcoach.dev
Senha:     <fornecida por canal seguro — nunca no repositório>
Supabase:  ymqzvsfxwesqahburpvr.supabase.co  (sa-east-1)
DPO email: dpo@menova.tech
```

Branch ativa: `main`. Working tree deve estar limpa (`git status`).

---

## 2. Reabrir o projeto local

```bash
cd "C:/Users/lucas/Desktop/Menova/Hotel Coach/hotel-coach"
npm install
npm run dev               # http://localhost:3000
```

Validação rápida antes de mexer:
```bash
npm run build             # production build
npm run lint              # zero erros (alguns warnings de hooks)
npm run test              # vitest (3 testes verdes)
npm run audit:toasts      # 5 false positives conhecidos
npm run diag:final        # 23/23 verde — gate de sprint close
```

---

## 3. Stack técnico

| Camada | Tecnologia |
|---|---|
| Frontend | Next.js 14.2.35 App Router · React 18 · TS 5 · Tailwind |
| DB | Supabase Postgres sa-east-1 · RLS via `user_property_ids()` |
| Auth | Supabase Auth · cookies SSR · MFA TOTP gate no middleware |
| Edge | 5 Deno functions: identity, finance-intel, operations, platform, wellness |
| Cron | pg_cron: monthly-digest, deviation-detect, preventive-due |
| Deploy | Vercel main + Vercel admin separado |
| Testes | Vitest unit · Playwright e2e · stress + resilience custom |
| Observ | Sentry · event_log append-only · Audit log |

---

## 4. Regras firmes (NÃO negociar)

Estabelecidas no decorrer dos 23 dias, todas no `CLAUDE.md`:

1. **Single-tenant per session** — gerente entra e só vê o hotel dele. Sem switcher.
2. **Desktop-ready** — Electron wrapper Fase B; nada de `fs`/`process` no client.
3. **Sprint diagnostic gate** — sprint não fecha sem `npm run diag:final` verde.
4. **Nunca pela metade** — feature precisa estar 100% em todas as superfícies (backend + lista + detalhe + dashboard).
5. **Sempre seedar dados realistas** — toda tabela nova vem com 5-10 registros mock BR.
6. **Toda ação UI persiste no banco** — `toast.success()` sem mutation = proibido.
7. **Testes default = suite completa** — code review por agente NÃO substitui execução.
8. **Latência zero** — sem `setTimeout` decorativo.
9. **Toda mudança termina com bloco de acesso** — URL + login + senha + checklist do que testar.
10. **Pattern de carregamento obrigatório** — `usePageBootstrap(load, setLoading)`.

---

## 5. Estado de pré-entrega (15/05) · validações

Replicação do processo de auditoria UHNW do Casa. Todas verdes:

| Fase | Escopo | Resultado |
|---|---|---|
| 0 | Inventário | 104 mig · 68k LOC · branch limpo |
| 1 | Mocks vs DB real | 2 fakes deletados · 2 setTimeouts removidos |
| 2 | Front ↔ backend | Smoke test 40+ rotas · build verde |
| 3 | CRUD por módulo | Todos os módulos top OK |
| 4 | **Stress 100 VUs** | **32.000 ops · p99 110ms · 0 erros · 0 RLS bypass** |
| 5 | Resilience (5xx) | App nunca tela branca |
| 6 | Auth + MFA | AAL2 gate · CORS const · service role isolado |
| 7 | **LGPD compliance** | 4 docs · /privacy · /terms · export · delete · banner |
| 8 | CORS + build fixes | Edge OK · Vercel build verde |
| 9 | Diagnóstico final | **23/23 verde** |

Comando que sintetiza tudo: `npm run diag:final`. Se ficar vermelho, NÃO deploya.

---

## 6. Páginas e módulos (~120)

```
Auth pública    login, forgot, reset, demo, book, checkin
Owner (8)       home, approvals, chat, digest, financial,
                readiness, layout
Manager (46)    today, reservations, waitlist, rooming-list,
                pre-checkins, yearly-map, groups, corporate, timeline,
                rooms, rates, yield, channels, guests, checklists, tasks,
                maintenance, housekeeping, inventory, shopping, deliveries,
                suppliers, staff, fb, spa, events, mobius, laundry,
                lost-found, night-audit, cash-close, billing, financial,
                reports, forecast, audit, reviews, campaigns, network,
                documents, preferences, chat, protocols, settings/*
Staff (4)       home, chat, tasks, tickets, checklists/[id]
Settings (5)    index, profile, security, notifications, account (LGPD)
Admin (2)       audit, layout
Pública nova    /privacy, /terms (brand DOMUS)
API routes      billing, channels, cron, ocr, payments, push,
                account/{export,delete,cookie-consent}
```

---

## 7. LGPD compliance package

Tudo em `docs/LGPD/` + páginas + APIs + 2 migrations (103, 104):

- **POLITICA_PRIVACIDADE.md** (15 seções · DPO · subprocessadores)
- **TERMOS_USO.md** (14 seções · foro SP)
- **ROPA.md** (Art. 37 · 8 grupos × 30+ tratamentos)
- **INCIDENT_RESPONSE.md** (Art. 48 · SLA 48h ANPD)
- `/privacy` + `/terms` com brand DOMUS aplicado
- `/settings/account` — export JSON + delete com confirmação dupla
- `CookieBanner` global com opt-in granular
- RPC `anonymize_profile(uuid)` — hard-deleta wellness, anonimiza profile/chat/notifications, bloqueia sole owner
- RPC `export_user_data(uuid)` — JSON com profile + memberships + messages + notifications

---

## 8. Scripts úteis

```bash
# Operação
npm run dev               # Next dev :3000
npm run build             # Production build (verificar antes de deploy)
npm run lint              # ESLint Next core-web-vitals
npm run dev:admin         # Admin workspace :3001

# Testes
npm run test              # Vitest unit
npm run test:e2e:smoke    # Playwright smoke (40+ rotas)
npm run test:smoke:local  # idem com BASE_URL=localhost
npm run test:smoke:complete  # ★ NOVO · 14 camadas, ~50s, gera relatório md
npm run test:stress:local # Stress 100 VUs Supabase direct
npm run test:resilience   # Playwright page.route 5xx + network fail

# Auditoria / diag
npm run audit:toasts      # Detecta toast sem mutation
npm run diag:final        # 23 checks — gate de sprint close
node scripts/check-demo-data.mjs   # ★ NOVO · inventário 35 tabelas
node scripts/seed-demo-data.mjs    # ★ NOVO · popular tabelas (idempotente)

# Onboarding de sócio
npx tsx scripts/onboard-partner.ts <email> "<nome>" --role=owner

# Codemods
node scripts/codemod-i18n-dates.mjs "src/app/(app)"
node scripts/codemod-i18n-header-titles.mjs "src/app/(app)"

# Migrations (aplica via pg direto, sem supabase CLI)
npx tsx scripts/migrations/apply-migration-NNN.ts
```

---

## 9. Pendências / backlog

| Item | Nota |
|---|---|
| Strings PT internas restantes | Header titles via codemod OK; conteúdo interno de reservations/today/billing/audit/etc ainda PT |
| Network dashboard multi-property | Rota existe; group_manager role não implementada |
| Signup público | Não tem por design; admin app cria users |
| MFA challenge UI | Middleware faz bounce; passo TOTP no /login falta |
| DPA com subprocessadores | Documentado, não assinado fisicamente |
| CNPJ Menova nos docs LGPD | Placeholder `[a preencher]` |
| Electron wrapper (Fase B) | Pós primeiro hotel pagante |

---

## 10. Arquivos-chave

| Caminho | Propósito |
|---|---|
| `CLAUDE.md` | Manual técnico canônico |
| `docs/CONTEXTO-DOMUS-HOTEL.pdf` | Contexto editorial (15 páginas) |
| `docs/LGPD/` | 4 docs canônicos LGPD |
| `src/contexts/DataContext.tsx` | Fonte de dados property-scoped |
| `src/contexts/ThemeContext.tsx` | Dark mode + i18n + `tt` helper |
| `src/lib/translations.ts` | ~3.700 linhas, 500+ keys × 3 idiomas |
| `src/lib/usePageBootstrap.ts` | Hook obrigatório pra load de dados |
| `src/lib/utils.ts` | `getBcpLocaleNow`, `formatDate`, etc |
| `src/middleware.ts` | Role gates + MFA gate (AAL2) |
| `src/components/legal/LegalLayout.tsx` | Primitives docs legais |
| `src/components/shared/CookieBanner.tsx` | Opt-in LGPD |
| `scripts/diagnostics/sprint-final-check.ts` | Gate de sprint close |
| `scripts/audit-toast-fakes.mjs` | Detector de fakes |
| `tests/e2e/persistence/_stress-100.mjs` | Stress 100 VUs |

---

# Setup do zero (cópia fiel em outro ambiente)

**Atalho (recomendado):** rodar `npm run bootstrap:fresh` provisiona TUDO
em ~10 minutos. Pré-requisitos abaixo.

**Manual:** se algo falhar no bootstrap, as etapas detalhadas em A-G
seguem servindo como referência.

## Bootstrap automatizado · `npm run bootstrap:fresh`

Esse comando único:
- Valida `.env.local`
- Aplica as 104 migrations (via `supabase db push`)
- Deploya as 5 edge functions
- Roda 7 seeds na **ordem correta**: `seed.ts` → `seed-hotel-coach.ts`
  → `seed-pms-mock.ts` → `seed-mock-sprint5-4c.ts`
  → `seed-mock-sprint6-7.ts` → `seed-reports-data.ts` → `seed-full-mock.ts`
- Provisiona 10 demo Auth users (`seed-demo-domus.ts`)
- Provisiona Lucas (admin) + Diego (sócio) via `onboard-partner.ts`
- Popula channel_connections, surveys NPS, lost-found, campaigns
- Configura `app_config.admin_emails`
- Roda `diag:final` pra validar 23/23

Não automatiza (requer UI do Supabase Dashboard):
- ⚠ Habilitar extensões `pg_cron`, `pg_net`, `pgcrypto`, `uuid-ossp`
- ⚠ Setar Vault secrets (`INTERNAL_EVENT_KEY`, `PLATFORM_FUNCTION_URL`)
- ⚠ Criar projeto Vercel + setar env vars + deploy

**Tempo total estimado:** ~60 minutos (do zero), sendo ~10 min via
`bootstrap:fresh` + ~50 min de setup manual (criar Supabase,
extensões, Vault, Vercel).

## A. Pré-requisitos

| Item | Pra quê |
|---|---|
| GitHub account | Repo (já existe: LucasMenova/HotelCoach) |
| Supabase account | DB + Auth + Storage + Edge Functions |
| Vercel account | Deploy main + admin (2 projects) |
| Node 20+ | Build local |
| Supabase CLI | `brew install supabase/tap/supabase` |
| Anthropic API key | OCR de notas fiscais |

## B. Criar projeto Supabase novo (se for fork)

1. Dashboard Supabase → **New Project** · região **sa-east-1**
2. Copia: Project Ref, URL, anon key, service_role key
3. Aplica migrations:
   ```bash
   supabase link --project-ref <seu-ref>
   supabase db push    # aplica todas as 104 migrations
   ```
4. Deploy edge functions:
   ```bash
   supabase functions deploy --no-verify-jwt identity
   supabase functions deploy --no-verify-jwt platform
   supabase functions deploy --no-verify-jwt finance-intel
   supabase functions deploy --no-verify-jwt operations
   supabase functions deploy --no-verify-jwt wellness
   ```
5. Vault secrets:
   - `INTERNAL_EVENT_KEY` = `$(openssl rand -hex 32)`
   - `PLATFORM_FUNCTION_URL` = `https://<seu-ref>.supabase.co/functions/v1/platform`

## C. Env vars

`.env.local` na raiz:
```bash
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
DATABASE_URL=postgres://...   # pra scripts/migrations/*
ANTHROPIC_API_KEY=sk-ant-...  # opcional, OCR
NEXT_PUBLIC_SENTRY_DSN=        # opcional
VAPID_PUBLIC_KEY=              # web push
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:dpo@menova.tech
```

`admin/.env.local`:
```bash
NEXT_PUBLIC_DOMUS_URL=http://localhost:3000
NEXT_PUBLIC_ADMIN_URL=http://localhost:3001
INTERNAL_EVENT_KEY=<mesmo-do-vault>
# + mesmas keys Supabase
```

## D. Bootstrap admin

```sql
-- Supabase SQL Editor
UPDATE app_config
   SET value = '["seu@email.com"]'::jsonb, updated_at = now()
 WHERE key = 'admin_emails';
```

Cria conta com esse email → trigger `handle_new_auth_user` te dá
`admin_access=true`.

## E. Rodar local

```bash
npm install
npm run dev:all           # main :3000 + admin :3001
```

## F. Seed inicial (opcional)

```bash
npx tsx scripts/seed.ts                                   # 3 propriedades + suppliers
DEMO_PASSWORD='senha' npx tsx scripts/seed-demo-auth.ts   # 10 contas demo
```

## G. Deploy Vercel

```bash
npx vercel link              # liga repo ao Vercel
npx vercel env add ...       # adiciona cada env var
npx vercel deploy --prod
```

Repete pra `admin/` em projeto Vercel separado.

---

## Onde reportar problemas

- **Bug**: abrir issue no GitHub
- **Vazamento/segurança**: `dpo@menova.tech` direto (SLA 48h conforme `INCIDENT_RESPONSE.md`)
- **Dúvida arquitetural**: consulta `CLAUDE.md` primeiro, depois `CONTEXTO-DOMUS-HOTEL.pdf`

---

**Última atualização do handoff:** 15/05/2026 · após auditoria pré-entrega UHNW (diagnóstico 23/23 verde).
