# Ambiente local de validação (sem Supabase de produção)

Ferramentas para validar migrations, RPCs e o app inteiro numa máquina sem
acesso ao Supabase real. Tudo roda contra um **Postgres 16 local** com um
stub mínimo do ambiente Supabase.

> Nunca aponte estes scripts para produção. O mini-supabase conecta como
> superusuário local e simula autenticação.

## 1. Postgres local

Qualquer cluster Postgres 16 serve. Exemplo (Linux, usuário `postgres`):

```bash
D=/home/postgres/mhdb
sudo -u postgres /usr/lib/postgresql/16/bin/initdb -D $D/data -U postgres --auth=trust -E UTF8
sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D $D/data -o "-p 54329 -k $D" -l $D/log.txt start
```

Os scripts usam por padrão `PGHOST=/home/postgres/mhdb` e `PGPORT=54329`
(sobrescreva pelas variáveis de ambiente).

As migrations pedem `pg_cron` e `pg_net`. Se o cluster não tiver as
extensões, instale stubs locais (arquivos `.control` + `--1.0.sql` em
`$(pg_config --sharedir)/extension/`) que criem `cron.job`,
`cron.schedule/unschedule` e `net.http_post` — ver histórico do PR que
introduziu este diretório.

## 2. Validar migrations — `check-migrations.sh`

```bash
scripts/db-local/check-migrations.sh                       # todas
MH_CHECK_DB=mh_x MH_BASE_MAX=106 MH_INCLUDE="110" \
  scripts/db-local/check-migrations.sh                     # base até 106 + a 110
```

- Recria o database (`MH_CHECK_DB`, default `mh_check`), aplica
  `supabase-stub.sql` (roles anon/authenticated/service_role, schema `auth`
  com `auth.uid()` lendo o JWT, `vault`, `storage`, publicação realtime) e
  as migrations em ordem, parando na primeira falha.
- `fixtures/before-NNN.sql` é aplicado antes da migration NNN (dados-base
  que em produção vêm dos seeds TypeScript).
- **Limitação:** roda com `session_replication_role = replica` (FKs não
  checadas), porque parte dos dados-base vem de `scripts/seeds/*.ts` via
  API. DDL, tipos, NOT NULL, CHECK, UNIQUE e compilação de funções são
  validados.
- Agentes/devs em paralelo: use `MH_CHECK_DB` distintos.

## 3. Executar RPCs como usuário — `rpc.sh`

```bash
scripts/db-local/rpc.sh "select integration_list('hc-demo-01');"
```

Executa o SQL numa transação com `ROLLBACK`, como o gerente demo
(`auth.uid() = 07e6b10e-…`, membro de `hc-demo-01`) com `ROLE authenticated`.
plpgsql só falha em runtime: chame toda RPC nova.

## 4. Rodar o app inteiro localmente — `mini-supabase.mjs`

```bash
scripts/db-local/check-migrations.sh                 # prepara mh_check
node scripts/db-local/mini-supabase.mjs              # :54321
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-anon \
SUPABASE_SECRET_KEY=local-service \
npx next dev -p 3100
```

Qualquer email/senha entra como o gerente demo. Requisições com a chave de
serviço (`local-service`, ou `MINI_SERVICE_KEY`) rodam como `service_role`,
como as rotas de servidor do Next em produção. Cada requisição REST roda
com `SET LOCAL ROLE authenticated` + claims do JWT, então RLS e RPCs
`SECURITY DEFINER` se comportam como em produção.

Cobertura: RPC (`/rest/v1/rpc/*`), select com colunas/alias/embed por FK
(1-1 e 1-N, com hint), filtros `eq/neq/gt/gte/lt/lte/like/ilike/is/in/
cs/cd/not.*/or=()`, `order`, `limit/offset/Range`, `Prefer: count=exact`,
`return=representation`, upsert (`resolution=merge-duplicates` +
`on_conflict`), update, delete, `application/vnd.pgrst.object+json`.
Datas e números no formato do PostgREST.

Não simulado: Realtime (o WebSocket falha e o app segue sem live updates),
Storage e Edge Functions.

## 5. Ver as telas — roteiro Playwright

Com o app rodando, um script Playwright pode fazer login pelo formulário
real (`#email`, `#password`), esperar a hidratação (botão habilitado) e
visitar rotas tirando screenshots em claro, escuro (`localStorage
hotel-coach-theme=dark`), modo leve (`mh-fx=lite`) e mobile (390px).
Dispense o banner de cookies gravando `domus_cookie_consent` com
`{ decidedAt, functional, analytics }`.

Erros `Invalid or unexpected token` no `next dev` logo após editar arquivos
são chunks servidos no meio da recompilação — recarregue. Compilação de
verdade é validada pelo `next build` do CI.
