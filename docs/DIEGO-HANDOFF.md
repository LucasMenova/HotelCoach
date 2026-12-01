# Diego · onboarding completo no Mobius Hotel

**Versão 1.1** · atualizado em 02/06/2026

Oi Diego, bem-vindo ao Mobius Hotel. Este doc é tudo que você precisa
pra começar a contribuir de fato — código, banco, deploy.

**Status do projeto:** 104 migrations · ~70k LOC · ~120 páginas ·
diagnóstico final 23/23 verde · smoke completo 14 camadas 75/76 verde ·
stress 100 VUs / p99 110ms / 0 erros. Pronto pra UHNW.

**O que mudou desde a v1.0 (20/05):**
- Smoke completo de 14 camadas (`npm run test:smoke:complete`)
- Scripts de demo: `check-demo-data.mjs` + `seed-demo-data.mjs`
- Página `/owner/digest` redesenhada com narrativa IA
- Dados populados em todas as 35 tabelas críticas
- **`npm run bootstrap:fresh`** — orchestrator único que monta cópia fiel
  do ambiente em ~10 min num projeto Supabase novo (você OPTA por usar
  o ambiente compartilhado OU criar o seu)

---

## 1. Suas credenciais

```
URL produção:  https://domus-nu-three.vercel.app/login
Email:         diego@menova.tech
Senha:         (te mando via canal seguro — Signal ou 1Password,
                NUNCA email/Slack/WhatsApp)
Role:          owner (acesso total)
Propriedade:   hc-demo-01 (Hotel Boutique Demo · SP)
```

Primeiro login: troca a senha em `/settings/security` e configura
TOTP. **Owner + TOTP enrolled** ativa o gate AAL2 do middleware
(você terá que fazer step-up TOTP em rotas administrativas).

---

## 2. Acessos que o Lucas precisa te dar (fora do código)

| Plataforma | Como adicionar | Status |
|---|---|---|
| **GitHub** | LucasMenova/HotelCoach → Settings → Collaborators → adicionar `diegomenova` | ☐ Pendente |
| **Vercel** | Hobby plan bloqueia invites — Lucas te passa o token via Signal | ☐ Pendente |
| **Supabase** | Dashboard org → adicionar `diego@menova.tech` como Developer | ☐ Pendente |
| **Sentry** | Org Menova → invite `diego@menova.tech` (member) | ☐ Pendente |

Sem GitHub você não consegue clonar nem fazer push. Lucas cuida disso
em paralelo a você ler esse doc.

---

## 2.5 Dois cenários · escolhe um

### Cenário A · Ambiente compartilhado (mais rápido · padrão)

Você loga no MESMO Supabase + Vercel do Lucas. Trabalham em par no
mesmo banco. **Setup em ~30 min**. Tudo que você criar/deletar afeta
o Lucas.

Quando usar: trabalho colaborativo do dia-a-dia.

### Cenário B · Cópia fiel (instância sua, isolada)

Você cria seu próprio projeto Supabase + Vercel e roda
`npm run bootstrap:fresh` — script automatiza tudo. **Setup em ~60 min**
(10 min do script + 50 min de cliques no dashboard pra criar projeto,
habilitar extensões, etc).

Quando usar: testar coisas destrutivas sem afetar o Lucas; demo
isolada pra cliente potencial; load test sem riscar a prod.

A escolha não é definitiva — você pode começar com A e depois criar
o seu próprio com B.

## 3. Setup local (~30 min)

### 3.1 Clonar

```bash
git clone git@github.com:LucasMenova/HotelCoach.git
cd HotelCoach
git config user.email "diego@menova.tech"
git config user.name "Diego Menova"
```

### 3.2 Node + dependências

```bash
# Verificar Node 20+
node --version

# Instalar
npm install
```

### 3.3 `.env.local`

Cria o arquivo `.env.local` na raiz (NÃO comita). O Lucas te passa
os valores via Signal ou 1Password:

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://ymqzvsfxwesqahburpvr.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<pede pro Lucas>
SUPABASE_SECRET_KEY=<pede pro Lucas — secret!>
DATABASE_URL=<pede pro Lucas — pra rodar scripts/migrations/*>

# OCR (opcional — só /api/ocr usa)
ANTHROPIC_API_KEY=<pode deixar vazio inicialmente>

# Observabilidade (opcional)
NEXT_PUBLIC_SENTRY_DSN=
SENTRY_AUTH_TOKEN=

# Push notifications (opcional)
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<pede pro Lucas>
VAPID_PRIVATE_KEY=<pede pro Lucas>
VAPID_SUBJECT=mailto:dpo@menova.tech
```

### 3.4 Rodar dev

```bash
npm run dev               # http://localhost:3000
```

Login com `diego@menova.tech` + senha que o Lucas te passou. Deve
abrir o `/manager` dashboard com dados de `hc-demo-01`.

### 3.5 Validar suite completa antes de mexer

```bash
npm run build                    # production build verde
npm run lint                     # zero erros (warnings de hooks são OK)
npm run test                     # vitest unit
npm run audit:toasts             # 5 false positives conhecidos
npm run diag:final               # 23/23 verde — gate de sprint close
npm run test:smoke:complete      # 14 camadas, ~50s, gera relatório md
node scripts/check-demo-data.mjs # confere se hc-demo-01 tem dados em 35 tabelas
```

Se algum falhar, **não comita nada** até entender. Lucas saberá ajudar.

---

## 4. Como o repo está organizado

```
src/
  app/(app)/      pages role-scoped (owner, manager, staff)
  app/api/        Next.js API routes
  app/privacy/    LGPD pública
  app/terms/      LGPD pública
  contexts/       DataContext, PropertyContext, ThemeContext, AuthContext
  lib/            translations.ts (~3700 linhas), types.ts, supabase.ts, utils.ts
  components/     compartilhados + brand + legal + layout + shared
  middleware.ts   auth gate + MFA gate

supabase/
  migrations/     104 .sql files (000_base → 104_lgpd_compliance_fix)
  functions/      5 Deno edge functions

docs/
  CONTEXTO-DOMUS-HOTEL.pdf   contexto editorial (15 páginas)
  LGPD/                       4 docs canônicos (Política, Termos, ROPA, Incident)

scripts/
  diagnostics/sprint-final-check.ts   gate de sprint close
  migrations/apply-migration-NNN.ts   aplica migration via pg direto
  audit-toast-fakes.mjs               detector de fakes
  onboard-partner.ts                  provisiona owner novo (te criou hoje)
  codemod-i18n-dates.mjs              codemod 71 files
  codemod-i18n-header-titles.mjs      codemod 35 files

tests/
  unit/           vitest
  e2e/            playwright + scripts custom (stress, resilience)
```

---

## 5. Regras firmes (NÃO negociar)

Estabelecidas nos 23 dias do projeto. Todas no `CLAUDE.md`:

1. **Single-tenant per session** — sem switcher de propriedade na UI
2. **Desktop-ready** — pages sempre `'use client'`, sem `fs`/`process` no browser
3. **Sprint diagnostic gate** — `npm run diag:final` verde antes de fechar
4. **Nunca pela metade** — feature 100% em todas as superfícies
5. **Sempre seedar dados realistas** — toda tabela nova com 5-10 registros mock BR
6. **Toda ação UI persiste no banco** — `toast.success()` sem mutation é proibido
7. **Testes default = suite completa** — code review não substitui execução
8. **Latência zero** — sem `setTimeout` decorativo
9. **Toda mudança termina com bloco de acesso** — URL + login + senha + checklist
10. **Pattern de carregamento obrigatório** — `usePageBootstrap(load, setLoading)`

---

## 6. DOMUS Design System

**Paleta canônica (95/5):**
- `bone-50` (#FBF9F5) — fundo, 95% do plano
- `ink-700` (#1C1C17) — texto primário (NUNCA `#000`)
- `sage-500` (#3E5435) — marca, selo institucional
- `clay-400` (#CC8B62) — CTA primário (≤ 5% do viewport)

**Tipografia (três famílias):**
- `font-display` (Fraunces) — títulos, wordmark
- `font-sans` (Inter) — UI, body
- `font-mono` (IBM Plex Mono) — dados, timestamps

**Tom de voz UHNW:**
- Calmo · Preciso · Pessoal · Disciplinado
- Sem `!`, sem emojis na UI, sem "Oops!"
- Empty state como afirmação: "Nada requer você."
- Estilo Apple/Linear/Stripe — silent luxury

Detalhes: leia `CLAUDE.md` seção "DOMUS Design System".

---

## 7. Convenções de colaboração

### 7.1 Branches

- `main` é deploy automático pra produção via Vercel
- Pra feature nova: `feature/<short-slug>` → PR pra `main`
- Hotfix urgente: `fix/<short-slug>` → PR
- Sem push direto pra `main` exceto em casos combinados com Lucas

### 7.2 Commits

Style do projeto (vê `git log --oneline -10`):
```
feat(zero-mock): 9 pages 100% reais · banco como fonte única
fix(maintenance/detail): persistência real · era 100% fake
i18n(dashboards): owner + staff dashboards 100% traduzidas
docs(handoff): atualiza HANDOFF.md v2.0
```

Padrão: `<tipo>(<área>): <verbo no infinitivo> · <contexto>`.

Co-Authored-By no commit se for trabalho em par.

### 7.3 PR template

Cada PR descreve:
- Problema/contexto
- Solução
- Como testar (URL local ou produção)
- Diagnóstico `npm run diag:final` verde

### 7.4 Não tocar sem alinhar

Áreas críticas que mexem em estado compartilhado — combina com Lucas
antes de mudar:
- `supabase/migrations/` — toda migration nova é numerada sequencialmente
- `src/middleware.ts` — auth gate
- `src/contexts/DataContext.tsx` — fonte de dados global
- `src/lib/translations.ts` — chaves não podem duplicar entre idiomas
- `src/styles/globals.css` — design tokens

### 7.5 Divisão sugerida de trabalho

Como ainda não está formalizado, sugestão:

| Área | Sugestão de owner |
|---|---|
| Operação manager (today, reservations, channels, rates, etc) | Lucas |
| Hospitality lateral (F&B, spa, events, mobius) | Aberto — discutir |
| Owner dashboard + financial deep dive | Aberto — Diego se quiser |
| Infraestrutura (edge functions, cron, migrations) | Lucas (até passar contexto) |
| QA / smoke / stress / resilience | Compartilhado |
| LGPD / docs | Lucas (mantenedor do DPO) |

Combina semanal: o que cada um vai fazer na semana.

---

## 8. Como gerar contexto pra Claude

Se você usar Claude Code junto:

1. Sempre apontar pro `CLAUDE.md` no início — ele tem as regras firmes
2. Antes de pedir feature nova, lê `docs/CONTEXTO-DOMUS-HOTEL.pdf` ou pede pro Claude ler
3. Pra reabrir o estado:
   ```bash
   git log --oneline -20    # últimos 20 commits
   git status               # estado atual
   npm run diag:final       # confirma que está verde
   ```

---

## 9. Estado de pendências (15/05)

Coisas que o projeto ainda precisa, em ordem de prioridade:

1. **UI do MFA challenge** no `/login?mfa=1` (passo TOTP) — high
2. **Strings PT internas** nas páginas grandes (reservations 1402 linhas, today, billing, audit, etc) — medium
3. **Network dashboard multi-property** — backlog
4. **Group manager role** — backlog
5. **Signup público** — não tem por design (admin app cria users)
6. **CNPJ Menova nos docs LGPD** — placeholder `[a preencher]`
7. **DPA com subprocessadores** assinados — pendente
8. **Electron desktop wrapper (Fase B)** — depois do primeiro hotel pagante

Pega 1 ou 2 desses primeiros pra entrar no fluxo.

---

## 10. Onde reportar

- **Bug**: issue no GitHub LucasMenova/HotelCoach
- **Vazamento/segurança**: dpo@menova.tech (SLA 48h conforme `docs/LGPD/INCIDENT_RESPONSE.md`)
- **Dúvida arquitetural**: consulta `CLAUDE.md` primeiro → `CONTEXTO-DOMUS-HOTEL.pdf` → Lucas
- **Senha esquecida**: te resetto via Supabase Admin (`scripts/onboard-partner.ts` é idempotente)

---

## 11. Checklist primeiro dia

- [ ] Receber convite GitHub do Lucas e aceitar
- [ ] Receber senha + .env.local via Signal/1Password
- [ ] Clonar repo, `npm install`, `npm run dev`
- [ ] Login local com `diego@menova.tech`
- [ ] Login produção com mesma conta — confirmar que vê `/owner` e `/manager`
- [ ] Rodar `npm run diag:final` — confirmar 23/23 verde
- [ ] Ler `CLAUDE.md` integralmente (~15 min)
- [ ] Ler `docs/CONTEXTO-DOMUS-HOTEL.pdf` (15 páginas)
- [ ] Trocar senha em `/settings/security` + enrolar TOTP
- [ ] Combinar com Lucas o que vai pegar primeiro

---

**Bem-vindo ao projeto. Qualquer dúvida que não estiver aqui — pergunta ao Lucas ou consulta o CLAUDE.md.**

— equipe Mobius Hotel · 15/05/2026
