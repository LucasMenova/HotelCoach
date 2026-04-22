# Handoff — bootstrapping a fresh project from Casa Coach

Oi Lucas, bem-vindo. Este doc é pra você rodar uma cópia limpa desta
base no seu ambiente — conta GitHub sua, projeto Supabase seu, projetos
Vercel seus. Nada aqui aponta pra infraestrutura do Bernardo.

Tempo estimado do zero até rodar localmente: **~60 minutos** (metade
esperando DNS + Supabase provisionar).

---

## O que você está herdando

O Casa Coach hoje é:

- **Monorepo Next.js 14** — main app (residentes/governanta/staff) em `src/`,
  admin dashboard em `admin/`. Turborepo + npm workspaces.
- **Supabase Postgres** — 28 migrations versionadas, RLS real escopada por
  `property_id`, 5 edge functions (Deno) pro backend microserviços.
- **Event log + audit trail** — toda mutação emite um evento declarado
  em `supabase/functions/_shared/events.ts`.
- **Cron** — 3 jobs agendados (pg_cron + pg_net) pra digest mensal,
  deviation detection, preventive maintenance.
- **Client bridge** — `emitClientEvent` permite que o DataContext
  escreva direto via RLS e ainda tenha audit trail server-side.
- **Dados mock** — 3 propriedades ficcionais (`sp-alphaville`,
  `rj-buzios`, `sp-fazenda`) com ~18k linhas de código de seed.
  Slugs dos IDs ficaram — você pode renomear depois.

---

## Pré-requisitos

Você precisa criar/ter:

| Item | Pra quê |
|---|---|
| **GitHub account** | Repo dele (pode ser privado) |
| **Supabase account** (free tier é suficiente) | DB + Auth + Storage + Edge Functions |
| **Vercel account** | Deploy do main + admin (2 projects separados) |
| **Node 20+** (recomendo `nvm`) | Build local |
| **Supabase CLI** | `brew install supabase/tap/supabase` |
| **Vercel CLI** (opcional) | Deploy via linha de comando |
| **Anthropic API key** (opcional) | OCR de notas fiscais |

Contas que **você vai precisar** mais pra frente (skip por enquanto):
Sentry (error tracking), Resend (SMTP pra invites).

---

## 1. Criar o seu repo

A partir do template (jeito recomendado):

1. No GitHub, clica em **"Use this template" → Create a new repository**
2. Dá um nome (ex: `hotel-pms` ou `<seu-projeto>`)
3. Marca como **Private** (pelo menos até você decidir a licença)
4. Clona local:
   ```bash
   git clone git@github.com:<seu-usuario>/<seu-repo>.git
   cd <seu-repo>
   ```

Se o Bernardo passar como `.tar.gz` ou pasta, o passo é o mesmo —
apenas cria o repo GitHub vazio e faz push inicial:

```bash
cd <pasta-recebida>
git init
git add -A
git commit -m "Initial commit (base Casa Coach template)"
git remote add origin git@github.com:<seu-usuario>/<seu-repo>.git
git push -u origin main
```

## 2. Instalar dependências

```bash
npm install
```

Isso instala os 2 workspaces (`.` e `admin/`). Usa Node 20+ —
verificado com `node --version`.

## 3. Criar o projeto Supabase

1. Dashboard Supabase → **New Project**
2. Região: recomendo **South America (São Paulo)** pra latência BR,
   mas qualquer uma funciona. Anota a senha do DB em lugar seguro.
3. Depois de ~2 min o projeto está pronto. Copia:
   - **Project Ref** (no URL do dashboard, parte entre `project/` e `/settings`)
   - **Project URL** (Settings → API)
   - **anon/publishable key** (Settings → API → Project API keys)
   - **service_role key** (Settings → API → abaixo, marcada como "secret")

### 3a. Rodar as migrations

```bash
# Link o CLI ao seu projeto
supabase link --project-ref <seu-project-ref>

# Aplica todas as 28 migrations de uma vez
supabase db push
```

Vai perguntar a senha do DB que você anotou. Ao final:
`Finished supabase db push.`

Se algo falhar no meio: leia o erro, ajuste, rode `supabase db reset`
e tenta de novo. As migrations são idempotentes (usam
`CREATE TABLE IF NOT EXISTS` / `DROP POLICY IF EXISTS`).

### 3b. Deployar as edge functions

```bash
supabase functions deploy --no-verify-jwt identity
supabase functions deploy --no-verify-jwt platform
supabase functions deploy --no-verify-jwt finance-intel
supabase functions deploy --no-verify-jwt operations
supabase functions deploy --no-verify-jwt wellness
```

O `--no-verify-jwt` é necessário porque cada edge function tem sua
própria lógica de auth (JWT + service-role + webhooks públicos).

### 3c. Configurar o Vault (secrets)

As migrations 010 (cron) e edge functions usam secrets no Vault
do Supabase. Vai em **Settings → Vault** e adiciona:

| Nome | Valor | Uso |
|---|---|---|
| `INTERNAL_EVENT_KEY` | `$(openssl rand -hex 32)` | Cron → edge functions auth |
| `PLATFORM_FUNCTION_URL` | `https://<seu-ref>.supabase.co/functions/v1/platform` | Cron sabe onde bater |

Adiciona os mesmos valores como **Edge Function secrets** (mesmo dashboard, aba Edge Functions → Settings → Secrets) pra que o edge
function leia o `INTERNAL_EVENT_KEY` quando o cron o chamar.

### 3d. Bootstrap do primeiro admin

A migration 011 cria a tabela `app_config` com `admin_emails = []`
(vazio). Adiciona o seu email nela antes de criar sua conta:

```sql
-- Abra SQL Editor no dashboard Supabase
UPDATE app_config
  SET value = '["lucas@seu-dominio.com"]'::jsonb,
      updated_at = now()
  WHERE key = 'admin_emails';
```

Agora quando você criar uma conta Supabase Auth com esse email
(signup na main app ou via dashboard), a trigger
`handle_new_auth_user` vai automaticamente te dar `is_admin=true`
no `profiles` e `app_metadata.admin_access=true` no `auth.users`.

## 4. Configurar env vars

### Main app (`.env.local` na raiz)

```bash
cp .env.local.example .env.local
```

Preencha:

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://<seu-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...

# OCR (opcional — sem isso /api/ocr falha)
ANTHROPIC_API_KEY=sk-ant-...

# Sentry — deixa em branco por enquanto
NEXT_PUBLIC_SENTRY_DSN=
```

### Admin (`admin/.env.local`)

```bash
cp admin/.env.example admin/.env.local
```

Preencha as mesmas keys Supabase + mais:

```bash
NEXT_PUBLIC_CASA_COACH_URL=http://localhost:3000
NEXT_PUBLIC_ADMIN_URL=http://localhost:3001
INTERNAL_EVENT_KEY=<mesmo-valor-que-você-pôs-no-vault>
```

## 5. Rodar local

```bash
# Main + admin ao mesmo tempo
npm run dev:all

# Ou separado
npm run dev          # main em :3000
npm run dev:admin    # admin em :3001
```

Abre http://localhost:3000 — você verá a tela de login. Cria uma
conta com o email que você pôs em `admin_emails` e confirma via
email (se seu Supabase não tem SMTP custom, use o link
"magic link" que aparece no log do dashboard → Logs → Auth).

Depois de logar, http://localhost:3001 abre o admin e te deixa
entrar porque sua conta tem `admin_access=true`.

## 6. (Opcional) Popular dados demo

Pra ter algo pra olhar além de tela vazia:

```bash
# Cria as 3 propriedades + suppliers + seed inicial
npx tsx scripts/seed.ts

# Cria as 10 contas Auth demo (todas com a mesma senha — ajuste DEMO_PASSWORD se quiser)
DEMO_PASSWORD='minha-senha-demo' npx tsx scripts/seed-demo-auth.ts
```

Logins pós-seed:
- Owner: `clara@example.com` / `rafael@example.com`
- Manager: `fernanda@example.com`
- Staff: `maria`, `joao`, `carlos`, `roberto`, `ana`, `pedro`, `andre` (todos @example.com)

**Todos com a senha que você setou em `DEMO_PASSWORD`.**

## 7. Deploy no Vercel

### 7a. Main app

```bash
npx vercel link        # liga o repo ao seu Vercel account
npx vercel env add NEXT_PUBLIC_SUPABASE_URL production
# ... (todas as env vars de .env.local)
npx vercel deploy --prod
```

### 7b. Admin app (projeto separado!)

```bash
cd admin
npx vercel link        # projeto DIFERENTE; escolhe "create new"
# Adiciona cada env var de admin/.env.local
npx vercel deploy --prod
```

Depois que as duas apps estão up, atualiza os env vars de produção
pra apontar uma pra outra:

```bash
# No admin Vercel project, atualiza:
NEXT_PUBLIC_CASA_COACH_URL=https://<url-do-main>.vercel.app

# No main Vercel project (se for usar o invite flow):
# nada a mudar — o main não sabe do admin.
```

## 8. (Opcional) Sentry + SMTP

Depois que a base tá rodando:

- **Sentry** (error tracking) — `docs/SENTRY_SETUP.md` passo-a-passo
- **SMTP** (Resend + Supabase pra invites via email real) —
  `docs/SMTP_SETUP.md` passo-a-passo

Ambos são zero-risk: se os env vars estão vazios, o código se comporta
como se não tivesse nada (build idêntico).

---

## O que o código faz hoje

Vista de alto nível — você vai querer ler o CLAUDE.md depois:

- **Multi-tenant por `property_id`** — toda tabela tem essa coluna,
  RLS filtra por `user_property_ids()`. Um user pode ter acesso a N
  propriedades via `property_memberships`.
- **3 perfis principais**: `owner` (morador/dono), `manager`
  (governanta/operador), `staff` (equipe).
- **5 domínios** separados em edge functions:
  - `identity` — profiles, memberships, roles
  - `finance-intel` — OPEX/CAPEX, aprovações, digest mensal
  - `operations` — tickets, checklists, inventário, preventivas
  - `wellness` — sessões de treino, equipamentos (Technogym mock)
  - `platform` — event log, audit, OCR, notificações, cron
- **Event log universal** — 45 tipos declarados, todos persistidos.
- **Admin dashboard separado** — schema-driven, dá pra ver qualquer
  tabela + rodar SQL + ver cron + ver audit trail.

Documentação detalhada:
- `README.md` — overview + start
- `TECHNICAL_DOCS.md` — stack + arquitetura + features
- `CLAUDE.md` — convenções de código
- `DESIGN.md` — brand book (cores/fonts/copy)
- `docs/ENDPOINTS.md` — catálogo dos 37 endpoints
- `docs/plans/*` — planos e findings (audit completo do produto)

---

## Adaptando pra hotel (sugestões)

Como você vai construir um PMS de hotel em cima dessa base, aqui vão
os pontos onde eu começaria:

1. **Multi-tenancy**: o conceito de `property_id` mapeia direto pra
   "hotel" (cada hotel = um tenant). `property_memberships` vira
   "qual staff trabalha em qual hotel". Zero mudança de schema.

2. **Owner → Guest**: o papel "owner" do morador não faz sentido pra
   hotel. Você pode:
   - Apagar o papel e deixar só manager/staff (operadores do hotel)
   - Ou renomear `owner` → `guest` e adaptar as páginas `/owner/*`
     pra ser o "portal do hóspede" (pedir serviço, ver conta, etc.)

3. **Módulos a apagar (não se aplicam)**: CAPEX (hotel tem, mas é
   controladoria diferente), preventiva de piscina residencial,
   trading cards, wellness automations.

4. **Módulos a manter + adaptar**:
   - `finance-intel` → receitas por reserva/noite + despesas operacionais
   - `operations` → housekeeping (já existe), manutenção, inventário
     de amenities
   - `platform` → event log, OCR, audit (tudo útil)
   - `identity` → auth multi-hotel (já é)

5. **Módulos novos que hotel precisa** (você vai construir):
   - **Reservas** (CRUD + ARI/BAR tarifário)
   - **Check-in/out** (folio, extras, departure clean task)
   - **Channel manager** (Booking.com, Expedia — via OTA APIs)
   - **Guest profile** (histórico, preferências, fidelidade)
   - **Revenue management** (pricing dinâmico, YoY comparisons)

6. **Branding**: cores em `tailwind.config.ts` + `globals.css`.
   Fonts em `src/app/layout.tsx`. Logo/nome em metadata + `Sidebar.tsx`
   + `Header.tsx`. Translations em `src/lib/translations.ts`
   (979 chaves × 3 idiomas — pode manter ou substituir).

---

## Troubleshooting

### `supabase db push` falha com "extension pg_net not found"
O `pg_net` precisa ser habilitado manualmente no dashboard Supabase
(Database → Extensions → `pg_net`) antes de rodar a migration 010.
Roda `supabase db push` de novo depois.

### Middleware redireciona pro login mesmo logado
Confirma que o email da sua conta está em `app_config.admin_emails`
**antes** de criar a conta no Supabase Auth. Se você criou a conta
primeiro, rode:

```sql
UPDATE profiles SET is_admin = true WHERE email = 'lucas@...';
UPDATE auth.users
  SET raw_app_meta_data = jsonb_set(
    COALESCE(raw_app_meta_data, '{}'::jsonb),
    '{admin_access}', 'true'::jsonb, true
  )
  WHERE email = 'lucas@...';
```

Faz logout e login de novo no admin.

### `/api/ocr` retorna 500
Sem `ANTHROPIC_API_KEY` ou a key é inválida. OCR é opcional — sem
isso os scanners (nota fiscal, card) mostram erro mas o resto do
app funciona.

### Edge function retorna 401
Se for chamada de cron, o `INTERNAL_EVENT_KEY` nos Function Secrets
não bate com o do Vault. Re-sincroniza.

Se for chamada do frontend, o JWT do usuário não foi passado no
header `Authorization: Bearer <token>` OU o usuário não está logado
em Supabase Auth.

### Dados mock aparecem mesmo depois de rodar os seeds
Normal. O `DataContext` usa mock-data como fallback inicial enquanto
a primeira query ao DB não retorna. Troca de propriedade no sidebar
ou refresh faz buscar do DB.

---

## Próximos passos depois que funcionar

1. **Bota branco como domínio custom** (Vercel → Domains)
2. **Sentry** (zero risk, 10 min)
3. **SMTP** (pra invitar membros reais do time)
4. **Apaga o que não faz sentido** (wellness, cards, CAPEX se escolher)
5. **Começa a construir as peças de hotel** (reservas primeiro)

Qualquer dúvida, me chama. Boa sorte.

— Bernardo
