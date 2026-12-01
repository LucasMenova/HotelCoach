# Relatório QA — integração entre módulos, persistência, RLS e injeção

Data: 01/12/2026 · Ambiente: Postgres 16 local (harness `scripts/db-local`),
mini-supabase (PostgREST/GoTrue simulados, RLS real), `next dev` 14.2.35,
Chromium via Playwright. Nada foi apontado para produção.

## 1. Como reexecutar

```bash
scripts/db-local/qa/run-all.sh                          # 120 + 122 (padrão), tudo
MH_INCLUDE="121 122" scripts/db-local/qa/run-all.sh     # com a 121 da outra frente
MH_QA_SKIP_APP=1 scripts/db-local/qa/run-all.sh         # só SQL + REST (≈1 min)
MH_QA_SKIP_SWEEP=1 …                                    # sem a varredura de todas as rotas
scripts/db-local/security-check.sh                      # 139 checks da 115 (não duplicados aqui)
```

Banco padrão `mh_qa_full`; portas próprias (mini-supabase `:54397`, `next dev
-p 3200`), encerradas no fim. Saídas completas em `scripts/db-local/qa/out/`
(incluindo `schema-matrix.tsv`, a matriz de schema gerada do catálogo).

| Arquivo | O que prova |
|---|---|
| `qa/lib.sql`, `qa/footer.sql` | personas (anon, staff, gerente, outro hotel, admin, titular, service) com `SET ROLE` + claims, subtransação desfeita, ROLLBACK |
| `qa/01-schema-inventory.sql` | RLS em toda tabela; policy por propriedade; nenhuma `USING (true)` para clientes; anon sem privilégio de tabela; views que furam RLS; SECURITY DEFINER com `search_path` fixo e confiável; pgcrypto no `search_path`; EXECUTE de anon só na allowlist; internas sem EXECUTE; FK/índice em `property_id`; buckets; TRUNCATE; `event_log` append-only |
| `qa/02-isolation-matrix.sql` | para as 173 tabelas com `property_id`: outro hotel e anon × SELECT/UPDATE/DELETE/INSERT (cópia real de linha de hc-demo-01)/"mover" linha para hc-demo-01; staff × 35 tabelas financeiras/sensíveis |
| `qa/03-rpc-matrix.sql` | 369 RPCs SECURITY DEFINER chamadas como outro hotel com ids REAIS de hc-demo-01 (45 tipos de id mapeados), comparando com o gerente legítimo; staff × 58 RPCs de finanças/receita/LGPD |
| `qa/04-integration.sql` | 7 fluxos ponta a ponta com estado gravado e `event_log` conferidos (seção 4) |
| `qa/05-injection.sql` | SQL dinâmico no catálogo; fuzz de 4.280 chamadas (428 funções × 10 payloads) com tabela canário e marcadores de outro hotel; escalonamento de papel; signup com metadata maliciosa |
| `qa/rest-checks.mjs` | PostgREST: 26 tabelas (1+ por módulo) × leitura/`or=()`/`neq`/PATCH de tenant/DELETE/anon, embeds proibidos, colunas protegidas, mass assignment, filtros maliciosos, RPC, NUL e 1 MB, estado do banco depois |
| `qa/http-checks.mjs` | rotas do Next: varredura de TODAS as rotas sem credencial (GET+POST) + crons, webhooks, MCP, API v1, motor direto, portal do hóspede, check-in |
| `qa/xss-check.mjs` | XSS armazenado em hóspede, reserva, inbox, manutenção, pesquisa e concorrente do RMS, renderizado em 11 telas no Chromium |

## 2. Resultado

Rodada final (01/12/2026), banco recriado do zero a cada execução:

| Suíte | Checks | Falhas 120+122 | Falhas 120+121+122 |
|---|---:|---:|---:|
| SQL 01 inventário de schema | 20 | 0 | 0 |
| SQL 02 matriz de isolamento | 380 | 0 | 0 |
| SQL 03 matriz de RPCs | 427 | 0 | 0 |
| SQL 04 integração (7 fluxos) | 120 | 1 (A3, corrigido pela 121) | 0 |
| SQL 05 injeção/escalonamento | 22 | 0 | 0 |
| REST mini-supabase | 184 | 0 | 0 |
| HTTP rotas Next (com varredura) | 285 | 0 | 0 |
| XSS Playwright | 13 | 0 | 0 |
| grep `dangerouslySetInnerHTML` | 1 | 0 | 0 |
| **Total** | **1.452** | **1** | **0 — veredito verde** |

`security-check.sh` (139 checks da 115) continua 139/0 com 122 e com 121+122.

Antes das correções (só até a 120) a mesma suíte reprovava: inventário 4
(view que fura RLS, pgcrypto fora do search_path, FK e índices), matriz de
RPCs 49 (1 IDOR entre hotéis + 48 RPCs de finanças/receita/LGPD abertas a
staff), integração 3, escalonamento 3 (Mobius Drive, impersonação), REST 1
(tokens do portal), HTTP 2 (chave revogada aceita, link MCP com `<script>`).

## 3. Achados

Severidade: crítico · alto · médio · baixo. Status: **corrigido** (122 ou TS
desta rodada), **121** (corrigido pela migration da outra frente),
**pendente** (decisão/fora do escopo).

### C1 · crítico · Data Cache do Next 14 repete respostas do Supabase em rotas GET — corrigido

- **O quê:** em Route Handler que só exporta `GET`, o Next 14.2 guarda no Data
  Cache todo `fetch` — inclusive os `POST` do supabase-js para `/rest/v1/rpc/*`
  — mesmo com `export const dynamic = 'force-dynamic'` (o `force-dynamic` só
  liga `forceDynamic`, não zera `revalidate`; `fetch` cai em "auto cache").
  Efeitos reproduzidos: chave da API v1 **revogada continua autenticando**
  depois de ter sido usada uma vez; contador de rate limit não anda;
  `api_request_log_write` deduplicado (log perdido); `booking_expire_stale` e
  `booking_notifications_due` do cron do motor guardados (holds não expiram,
  notificações não saem); `stay_portal_get` com saldo antigo.
- **Reprodução:** criar chave (`api_key_create`), `GET /api/v1/availability`
  (200), `api_key_revoke`, repetir o GET → 200. Revogada antes do 1º uso → 401.
  `.next/cache/fetch-cache/*` contém as respostas de `api_key_authenticate`.
- **Onde:** `src/lib/supabase.ts:15-21` (antes); comportamento em
  `node_modules/next/dist/server/future/route-modules/app-route/module.js:195-219`
  e `node_modules/next/dist/server/lib/patch-fetch.js:353-367`. 27 rotas
  GET-only em `src/app/api` (v1/*, cron/*, public/stay/[token], feeds/*,
  payments/[id], fiscal/*/cron, kiosk/cron, inbox/status…).
- **Correção aplicada:** `getServiceClient()` passa `global.fetch` com
  `cache: 'no-store'` (`src/lib/supabase.ts`, helper exportado `noStoreFetch`).
  Cobre API v1, portal, motor, pagamentos, fiscal. Teste: "chave revogada → 401
  (mesmo depois de já ter sido usada)" e "contador de rate limit anda".
  Os três crons GET-only que criam o próprio client (`cron/night-audit`,
  `cron/daily-pulse`, `cron/revenue-daily`) passaram a usar o mesmo
  `noStoreFetch`.
- **Pendente (defesa em profundidade):** `export const fetchCache = 'force-no-store'`
  nas 27 rotas GET-only, para cobrir clients criados no futuro (a edição em
  massa foi bloqueada pela política de permissões desta sessão). Validar o
  comportamento num preview da Vercel.

### A1 · alto · Staff lia finanças, receita, LGPD e integrações pelos RPCs — corrigido (122 §2)

- A 115 fechou as **tabelas** para owner/manager, mas 45 RPCs de leitura só
  checavam membership. Staff recebia DRE/P&L, painel do dono, KPIs e lista de
  pagamentos, folios em aberto com e-mail do hóspede, city ledger com aging,
  recibos de despesa (CNPJ/valor), canais e integrações, consentimentos LGPD,
  top hóspedes com telefone/e-mail, RMS, yield, forecast.
- Reprodução: `rpc.sh` como staff01 → `select owner_financial_overview('hc-demo-01', current_date)`.
- Onde (exemplos): `118_qa_night_audit_orphans.sql:2479` (owner_financial_overview),
  `:1083` (city_ledger_overview), `:1867` (expense_receipts_recent),
  `083_sprint25_reports_dre.sql:22`, `109_payments_per_property.sql:886`,
  `106_integrations_core.sql:60`, `045_analytics_rpcs.sql:185`, `114…:2639`.
- Correção: wrapper owner/manager (`sec_require_role_strict`, mesmo padrão da
  115 §4.2); nenhuma tela `/staff` usa essas RPCs. Teste: 03 §C.

### A2 · alto · `generate_pre_checkin_token` e `generate_post_stay_survey` quebram (42883) — corrigido (122 §1)

- Chamam `gen_random_bytes` sem schema com `search_path = public` (055/099);
  no Supabase o pgcrypto fica em `extensions`. Os botões "link de
  pré-check-in" e "pesquisa" da tela da reserva falhavam.
- Onde: `099_fix_fk_actor_resolution.sql:175-216`, `055_sprint10_compliance.sql:595`.
- Correção: `search_path = public, extensions, pg_temp`. Check automático novo
  no inventário (01 §F2) para qualquer função futura.

### A3 · alto · `void_folio_item` grava `auth.uid()` em FK de `profiles` — 121

- Estorno de qualquer lançamento falhava com 23503 (`folio_items_posted_by_fkey`),
  o que também mascarava a trava da auditoria noturna. Corrigido pela 121 §2;
  com a 121 o teste "estornar diária de dia auditado é bloqueado" passa pela
  trava certa (P0001 da 118). Sem a 121 este é o único ✗ restante do SQL.

### M1 · médio · `fb_list_outlets` lia outro hotel — corrigido (122 §3)

- Qualquer autenticado passava `p_property_id` alheio e recebia pontos de
  venda, mesas ocupadas, comandas abertas e faturamento do dia.
  `087_sprint28_fb_pos_core.sql:273-280`. Agora exige vínculo.

### M2 · médio · Staff alterava preço/comissão do Mobius Drive — corrigido (122 §4)

- `mob_update_pricing_config` e `mob_create_driver/vehicle/tour_package` só
  usavam `user_property_ids() LIMIT 1`. `093_sprint34_mobius_core.sql:467`, `:705`.

### M3 · médio · Impersonação: só `is_admin` e sempre falhava — corrigido (122 §7)

- `admin_impersonate_start/end` (014:239, :263) não exigiam
  `app_metadata.admin_access` (a 115 exige as duas marcas) e gravavam
  `source_service = 'admin'`, recusado pelo CHECK de `event_log` (014:299,
  :373) — as duas falhavam sempre. `end` com `auth.uid()` nulo encerrava
  qualquer sessão. Policy de `impersonation_sessions` também passou para
  `sec_is_platform_admin()`.

### M4 · médio · `admin_cron_jobs_view` legível por qualquer usuário — corrigido (122 §5)

- View sem `security_invoker` (ignora RLS) com jobs, comandos e última
  mensagem de erro da plataforma. `012_admin_realtime.sql:118`. O admin lê com
  service role.

### M5 · médio · Staff lia tokens do portal do hóspede — corrigido (122 §6)

- `stay_portal_tokens` (policy da `108_guest_portal_upsell.sql:187-190`) por
  membership: o token dá acesso ao folio e ao check-out com pagamento.
  Owner/manager, como `reservation_checkin_tokens` na 115.

### B1 · baixo · MCP devolvia `room_type_id` cru no link de reserva — corrigido (122 §9)

- `'&room_type=' || (p_args ->> 'room_type_id')` sem codificação
  (`119_revenue_rms_ai.sql:2511`). Wrapper descarta valor fora de `[A-Za-z0-9_-]`.

### B2 · baixo · 50 tabelas sem índice em `property_id`, 3 sem FK — corrigido (122 §8)

### Pendentes (decisão ou fora do escopo)

| # | Sev. | Achado | Onde | Sugestão |
|---|---|---|---|---|
| P1 | médio | Rotas GET-only sem `fetchCache = 'force-no-store'` (C1, defesa em profundidade) | 27 arquivos `src/app/api/**/route.ts` só com GET | adicionar a linha; validar em preview |
| P2 | médio | Deduplicação do webhook de canal só por `(connection_id, revision_id)`, sem `cm_booking_id`: CM que numere revisões por reserva (1, 2…) perde a 2ª reserva com a mesma revisão. Channex usa UUID (ok hoje) | `114_channels_reservation_integrity.sql:1871` | incluir `cm_booking_id` na chave |
| P3 | médio | Staff lê `fiscal_dashboard`, `fiscal_pending_documents`, `fiscal_invoice_list`, `fiscal_settings_get`, `fnrh_list`, `fnrh_export` | `fiscal_require_role` (110) | decidir com o domínio fiscal (121 §6 só revê a emissão) |
| P4 | baixo | Staff lê `property_integrations` (config sem segredo), `property_fiscal_settings`, `property_fnrh_settings`, eventos/isenções fiscais | RLS por membership | owner/manager se não houver tela de staff que precise |
| P5 | baixo | `mcp_call` grava `mcp_request_log` para toda tentativa `unauthorized` de anon, sem limite (inflar log) | `119…:2453` | limitar por IP/janela ou não logar sem endpoint válido |
| P6 | baixo | MCP aceita a chave em `?key=` (vai para logs de proxy) | `src/app/api/mcp/[propertyId]/route.ts:61` | aceitar só header |
| P7 | baixo | Limites por IP (falhas de auth da API v1, holds do motor) usam `X-Forwarded-For`; seguros só atrás da Vercel | `src/lib/public-api/http.server.ts:100` | documentar; no desktop/Electron usar IP do socket |
| P8 | baixo | `user_property_ids() LIMIT 1` sem ordem em RPCs sem `p_property_id` (spa, F&B, Mobius): usuário com 2+ hotéis cai em hotel arbitrário | 087, 093 | exigir `p_property_id` |
| P9 | baixo | `mice_create_event` aceita staff (não testado a fundo) | 093/MICE | owner/manager se a regra for de gerente |

## 4. Integração entre módulos (o que cada fluxo prova)

- **F1 reserva → fiscal** (hc-demo-03): walk-in por `create_reservation` (reserva
  checked_in, quarto ocupado, folio com diária) → `post_folio_item` soma no
  saldo → cobrança simulada aberta só pelo servidor (`payment_charge_open`;
  gerente recebe 42501) → `payment_simulate_paid` vira `folio_items` payment e
  abate o saldo; repetir é recusado → quitação + `check_out_reservation` →
  NFS-e enfileirada por `fiscal_invoice_prepare_from_folio` → `run_night_audit`
  fecha o dia → estorno, edição direta e lançamento retroativo em dia
  auditado bloqueados. `event_log`: reservation.created/checked_in/checked_out,
  folio.opened/charge_posted, payment.paid, fiscal.invoice_queued, night_audit.closed.
- **F2 canal → inventário:** `channel_ingest_booking` (service) cria, reenvia
  (duplicate), altera (Suíte → Deluxe) e cancela; a cada passo
  `public_availability`, `api_v1_availability` e `booking_search` concordam;
  kill switch (sales_stops) respeitado nas três; reserva além da capacidade sai
  `overbooked` com evento; disponibilidade nunca negativa; `room_type_id` de
  outro hotel no payload é recusado; browser/anon não chamam o ingest.
- **F3 motor direto:** hold (segura inventário na API v1) → checkout →
  replay idempotente não duplica → cobrança + `booking_attach_charge` +
  `booking_payment_settled` confirmam a reserva → mensagem registrada na inbox
  ligada à reserva. RPCs do motor só service_role.
- **F4 check-in online → FNRH → LGPD:** contexto por token sem PII completa;
  assinatura só aceita path SVG (HTML recusado); envio, foto e conclusão;
  FNRH sugere os campos v2 (`prefill_source`); anonimização exige confirmação,
  recusa reserva ativa e staff; depois dela `hotel_guests`, pré-check-in,
  reserva, FNRH, `guest_stays`, `event_log`, o export LGPD e o próprio link de
  check-in não têm mais nome/CPF/e-mail.
- **F5 fidelidade/CRM:** check-out credita pontos (ledger earn + evento), acúmulo
  manual não duplica, expiração baixa o lote vencido; audiência do CRM inclui
  quem consentiu, exclui recusa, retirada e anonimizados; outro hotel negado.
- **F6 RMS:** gerar → aplicar (rates gravadas, recomendação applied, evento)
  → desfazer volta todas as tarifas do tipo/data ao centavo; 2º undo recusado;
  staff e outro hotel negados.
- **F7 API v1:** chave mostrada uma vez (banco só com hash, coluna não legível);
  autentica no hotel e escopo certos; inválida, NULL, revogada e expirada
  recusadas; outro hotel não cria/revoga; HTTP: escopo (403), IDOR (404),
  `property_id` na query ignorado, revogação efetiva, rate limit.

## 5. Injeção e entrada maliciosa — resumo

- SQL dinâmico: 8 funções com `EXECUTE`; todas com `%I`/`USING` ou texto
  constante (3 revisadas e documentadas no teste). Nenhum caminho de
  concatenação de entrada.
- Fuzz: 4.280 chamadas, canário intacto, nenhum vazamento de hc-demo-01 para
  outro hotel/anon, nenhum XX000, nenhuma RPC acima de 5 s com 1 MB.
- PostgREST: `or=()`, `neq`, embeds para tabelas proibidas, nomes de coluna e
  `order`/`limit` com SQL, NUL, 1 MB — nada fura RLS.
- HTTP: crons sem/errado/sem "Bearer" → 401; MyAllocator/Channex sem ou com
  assinatura errada → 401/404; pagamentos/fiscal/WhatsApp sem assinatura não
  aplicam nada; token adivinhado, path traversal e `' OR '1'='1` → 4xx;
  JSON quebrado e corpo de 3 MB → 400; mass assignment no checkout ignorado
  (hotel, status, total, pago, reserva alheia); lookup com e-mail errado devolve
  resposta genérica; varredura sem credencial de todas as rotas sem 5xx nem 2xx
  indevido.
- XSS: payloads `<img onerror>`, `<script>`, `<svg onload>` e `javascript:`
  gravados em 6 superfícies; em 11 telas nenhum executa, vira tag ou `href`;
  aparecem escapados. `dangerouslySetInnerHTML`: 4 usos, todos estáticos. O
  motor recusa HTML no nome e remove `<>` dos pedidos especiais.
- Escalonamento: staff não se insere/promove em `property_memberships`, não lê
  nem altera `app_config`, não toca `auth.users`, não impersona nem apaga
  dados; `is_admin` sem `admin_access` também não; signup com metadata
  `role=owner, is_admin, property_id` nasce `guest` sem vínculo.

## 6. Limitações

- `check-migrations.sh` aplica com `session_replication_role = replica`; os
  testes rodam com FKs ativas, mas o seed base vem de fixtures.
- mini-supabase não é o PostgREST real (subset de filtros/embeds); as mesmas
  verificações são feitas em SQL com os papéis do PostgREST.
- `next dev` recompila sob demanda; 5xx com página de erro do webpack são
  repetidos até 2 vezes antes de contar. Webhooks rodam com
  `VERCEL_ENV=preview` para exigir assinatura como em produção.
- 31 tabelas sem linha em hc-demo-01 não têm INSERT-cópia (contadas como
  "sem amostra" na matriz); SELECT/UPDATE/DELETE cobrem todas.
