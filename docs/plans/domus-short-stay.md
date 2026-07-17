# Domus Short Stay — Design + Plano Completo de Sprints

> **Para:** sócio técnico · **Formato:** design de arquitetura + roadmap de sprints executável no Claude Code
> **Base:** este repositório (Domus Hotel PMS, migrations 000–104) + herança do Domus Casa
> **Decisões travadas nesta sessão:** (1) **apartamento = Property**; (2) **planejar todas as sprints** (design-first, sem alterar schema ainda).
> **Versão:** v1 · 17 jul 2026

---

## 0. Como ler este documento

- **§1–§3** — o "porquê", o que **já existe no código** pra reusar, e o gap real. É a parte que adapta o plano genérico à realidade deste repo.
- **§4–§6** — o modelo canônico mapeado no schema atual, as duas interfaces (seams), e a revisão multi-tenant que "apto = Property" exige.
- **§7** — **o plano de sprints completo** (SS-0 … SS-B3), com migrations numeradas a partir de 105, RPCs, edge endpoints, páginas, eventos, seed e critérios de aceitação por sprint.
- **§8–§10** — registro de decisões (ADR), riscos, e dependências de terceiros (lead time).

Regra de ouro (do plano original, mantida): **construir o núcleo de operação de campo contra um modelo canônico interno e atrás de interfaces de adapter**. O mesmo código serve ao cenário "Domus é o PMS" e ao cenário "Domus é só a camada de campo".

---

## 1. Contexto

Um fundo é dono de **~570 apartamentos de short stay em São Paulo** e contratou um **operador hoteleiro** pra administrá-los. A Domus quer atender esse operador com a linha **Domus Short Stay**. Dois cenários possíveis (decisão de outra reunião):

- **PMS completo** — a Domus é o sistema inteiro (distribuição OTA, reservas, tarifas, financeiro, fiscal **e** operação de campo).
- **Camada de operação** — o operador já tem um PMS (ex.: Stays); a Domus se acopla por cima como a camada de operação de campo.

**Em ambos, a operação de campo é necessária.** As Fases 0–3 (sprints SS-0 … SS-12) constroem essa parte comum. A Fase 4 ramifica (§7, trilhas 4A/4B) e **não muda nada do núcleo**.

---

## 2. O que já existe neste repo (mapa de reuso)

Este repositório **não é um greenfield** — é o Domus Hotel PMS maduro. A tabela abaixo é o inventário real do que a linha Short Stay reaproveita. **Refs de arquivo são reais.**

| Capacidade do plano | Já existe? | Onde (arquivo real) | Nota |
|---|---|---|---|
| Multi-tenant + RLS por escopo | ✅ | `migrations/007_real_rls.sql`, helper `user_property_ids()`, `property_memberships`, `pms_assert_property_member()` | Escopo é `property_id`, não `tenant_id`. Ver §5. |
| Roles owner/manager/staff/guest | ✅ | `src/lib/types.ts:1`, `src/middleware.ts` | Falta `group_manager` (operador). Ver §5. |
| Property + extensão hoteleira | ✅ | `properties` + `hotels` (`migrations/028_pms_core_entities.sql:47`) | 1:1. Base do "apto = Property". |
| Room / RoomType / status housekeeping | ✅ | `rooms`, `room_types` (028), `housekeeping_status ∈ clean/dirty/inspected/out_of_service` | Vira a **Unit vendável** (1 room por apto). |
| Reserva mínima (Stay) | ✅ | `reservations` + `reservation_items` + `guest_stays` (028) | `channel` já inclui `airbnb`; `external_ref` + `source_metadata jsonb` existem. |
| Lifecycle check-in/out/cancel | ✅ | `check_out_reservation()` (`migrations/030_pms_atomic_and_overbooking.sql:333`) | **Já seta room→cleaning/dirty e emite `reservation.checked_out`.** Hook do task engine. |
| Ingestão externa idempotente | ✅ | `import_external_reservation()` (`migrations/039_import_external_reservation.sql`) | **Idempotente por `(channel, external_ref)`.** É o `ReservationSource.mapUnit` + dedup, hoje via CSV. |
| Seam de channel manager | ✅ | `channel_connections`/`channel_mappings`/`channel_sync_log` + `channel_log_sync()` (`migrations/044_channel_manager.sql`) | Vendor enum pluggável (myallocator/siteminder/wubook/direct). **Stays é só mais um vendor.** |
| Task de limpeza | ✅ | `housekeeping_tasks` + RPCs assign/start/complete/kanban (`migrations/060_sprint14_housekeeping_ops.sql`), `generate_daily_housekeeping_tasks()` (049) | **Batch diário, não event-driven, sem deadline no próximo check-in.** Ver §3. |
| Checklist por foto + QA | ✅ | `checklist_executions`, `housekeeping_tasks.photos_before/after` + `checklist_execution_id` (060) | Reuso direto. |
| Manutenção corretiva/preventiva | ✅ | `maintenance` tickets, `/manager/maintenance`, `/staff/tickets` | Reuso direto. |
| Inventário / enxoval | ✅ | `/manager/inventory`, `migrations/056_sprint11_inventory_audit.sql` | Refocar par-level por unidade/prédio. |
| Equipe / escala / ponto | ✅ | `staff_shifts`, `time_clock`, `certifications` (`migrations/027_staff_hr_foundation.sql`), `/manager/staff`, `/staff` | Geo clock-in já modelado (`geo_lat/lng`). |
| App da equipe (mobile) | ✅ | `src/app/(app)/staff/*` (tasks, tickets, checklists, chat) | Base da Fase 1. |
| Evidência ao dono / semáforo | ✅ | `/owner/readiness`, `/owner/digest`, `/owner/financial`, `/owner/approvals` | Semáforo `SemaphoreArea`. Estender pra evidência foto/timeline por unidade. |
| Timeline unificada | ✅ | `migrations/081_timeline_unified.sql`, `/manager/timeline` | Base da timeline de evidência. |
| Roll-up de rede (multi-property) | ✅ | `network_dashboard()` (`migrations/086_sprint27_network_rpcs.sql`), `/manager/network` | **Agrega por `user_property_ids()` sem param.** Backbone do painel do operador. |
| Event bus append-only | ✅ | `event_log` + `emitEvent()` (`supabase/functions/_shared/events.ts`), bridge `src/lib/client-events.ts` | Ver drift de schema em §3. |
| Financeiro / folio / DRE / fiscal | ✅ | `folios`/`folio_items` (028), `migrations/046_billing_fiscal_payments.sql`, `/manager/reports/dre` | Base da espinha financeira do ramo 4A. |
| Cron (pg_cron + pg_net) | ✅ | `migrations/010_cron_jobs.sql` | Base do polling do StaysAdapter. |
| Admin observabilidade | ✅ | workspace `admin/`, schema-driven | Ganha as tabelas novas de graça via `COMMENT ON TABLE`. |

**Conclusão:** ~80% do núcleo universal já está no repo. O trabalho novo é cirúrgico (§3).

---

## 3. O gap real — o que é genuinamente novo

Depois de ler o código, o "novo" se resume a **seis** coisas. Tudo o mais é extensão do que já roda.

1. **Task engine event-driven.** Hoje `generate_daily_housekeeping_tasks()` (049) roda em **batch diário** e cria tasks `departure`/`stayover` **sem deadline amarrado ao próximo check-in**. O plano quer: `stay.checked_out` → cria **turnover** na hora, com prazo = próximo `check_in` da unit. `turnover` **não existe** no código (grep: 0 hits).

2. **Estado de prontidão da unit (UnitReadiness).** `rooms.housekeeping_status` tem `clean/dirty/inspected`, mas não há a máquina `dirty→cleaning→inspection→ready (+blocked_maintenance)` com **gate de QA** e emissão de `unit.ready`. É um estado derivado + first-class, não só uma coluna.

3. **As duas interfaces (seams).** `ReservationSource` e `OperationalWriteback` **não existem como abstração**. Hoje há: ingestão CSV manual (`import_external_reservation`) e channel manager focado em **push ARI**. Falta o contrato pluggável + o **StaysAdapter** (polling pull) + o **calendar-block writeback**.

4. **Camada Operador/Fundo (Tenant/Owner).** Não há org acima de property. Escopo é `property_id` direto. "Apto = Property" com 570 unidades exige: um **operador** (org, `group_manager`) que enxerga N properties, e um **fundo/owner** dono das unidades. Ver §5.

5. **Custo operacional por unidade/estadia (OperationalCostEntry).** Há `folio_items` e `expenses`, mas não um lançamento de custo **escopado por unit/stay** desenhado pra alimentar owner statement (4A) ou export (camada).

6. **Provisionamento em massa de 570 unidades.** Cada apto = Property + `hotels` + 1 `room_type` + 1 `room`. Não há bulk-provisioning; hoje `addProperty()` (`PropertyContext.tsx:109`) é 1 a 1.

Além disso, uma **dívida técnica a normalizar** no SS-0: o `event_log` tem **drift de schema** — migrations inserem com `target_type/target_id` (ex.: 060) enquanto `emitEvent()` e a RPC de checkout usam `entity_type/entity_id`. Precisa consolidar antes de o task engine depender de eventos.

---

## 4. Modelo canônico mapeado neste repo

Como as entidades do plano assentam no schema real, dado "apto = Property":

| Entidade canônica (plano) | Mapeamento neste repo | Trabalho |
|---|---|---|
| **Tenant** (operador) | Nova tabela `operators` + `operator_memberships` (role `group_manager`) | Novo — SS-0 |
| **Owner** (fundo) | Nova tabela `owner_orgs`; FK `properties.owner_org_id` | Novo — SS-0 |
| **Property** (edifício) | `properties` existente **passa a ser o apartamento**; edifício vira atributo (`building_id`/`condo`) opcional | Estende `properties` — SS-0 |
| **Unit** (apto = unidade de operação) | **A própria Property** + exatamente **1 `room`** (a unidade inteira) + 1 `room_type` "Apartamento" | Reuso `rooms` — SS-0 |
| **ExternalRef** (listingId Stays↔unit) | Reusa `reservations.external_ref` + estende `channel_mappings` pra mapear **unit↔listing** (não só room_type) | Estende 044 — SS-1/SS-8 |
| **Stay** (reserva mínima) | `reservations` + `reservation_items` (reuso total) | Reuso — SS-1 |
| **Task** (turnover/maint/inspection) | `housekeeping_tasks` + novo `kind='turnover'`; manutenção via `maintenance` tickets | Estende 060 — SS-2 |
| **Checklist/QA** | `checklist_executions` + `photos_before/after` | Reuso — SS-4 |
| **MaintenanceTicket** | `maintenance` tickets | Reuso — SS-5 |
| **InventoryItem/StockLevel** | inventário existente, par-level por unit/prédio | Reuso — SS-6 |
| **StaffUser** | `profiles` + `staff_shifts`/`time_clock` | Reuso — SS-7 |
| **OperationalCostEntry** | Nova tabela `operational_cost_entries` (unit/stay-scoped) | Novo — SS-10 |
| **UnitReadiness** | Novo estado sobre `rooms.housekeeping_status` + máquina `dirty→cleaning→inspection→ready/blocked` | Novo — SS-3 |

> **Nota sobre "apto = Property + 1 room":** o PMS exige `room_type_id` + `room_id` numa reserva. Modelar o apartamento como Property com **um único room** (o apartamento inteiro) preserva 100% do lifecycle de reserva/checkout/housekeeping/readiness sem reescrever nada. O "room type" é a categoria comercial do apto (Studio, 1BR, 2BR).

---

## 5. Arquitetura multi-tenant revisada (a implicação de "apto = Property")

**Tensão a resolver:** a decisão "single-property-per-session (2026-04-27)" removeu o switcher — cada gerente vê **um** hotel. Mas "apto = Property" com 570 unidades + **um operador que administra todas** quebra isso. A boa notícia: o backlog já previa exatamente esse persona (**"Dashboard de Gerente-Geral de Rede", role `group_manager`, roll-up SQL via RPC**) e o `PropertyContext` **já carrega `allProperties` por membership** (`PropertyContext.tsx:73`) — o single-property só escondeu o switcher, não removeu o multi-property do contexto.

**Modelo de personas Short Stay:**

- **Operador** (`group_manager`) — membership no **operador**, enxerga as N properties dele via roll-up (`network_dashboard()` já faz isso sem param). Trabalha a partir do **painel de rede** + drill-down por unidade; **não** usa switcher.
- **Dono/Fundo** (`owner`) — enxerga só as unidades do seu `owner_org` (subconjunto). Recebe evidência + custos.
- **Equipe de campo** (`staff`) — enxerga as unidades atribuídas a ela (turnovers na fila), across prédios.

**Mudança-chave no SS-0 — escalar a autorização sem 570 linhas por usuário:**

Hoje `user_property_ids()` lê `property_memberships` (1 linha por user×property). Colocar 570 linhas por operador é ruim. Proposta: `operator_memberships` (user×operador) + **reescrever `user_property_ids()`** pra unir (a) memberships diretas + (b) properties do operador onde o user é `group_manager` + (c) properties do `owner_org` onde o user é `owner`. Assim RLS continua sendo a fonte da verdade, sem explosão de linhas. Todas as RPCs `SECURITY DEFINER` que já usam `user_property_ids()` (network, analytics, etc.) passam a funcionar pro operador **sem alteração**.

**Impacto na UI:** o operador entra direto no `/network` (fila de turnovers + SLA + ocupação agregada); `useProperty().currentProperty` só é usado em telas de **detalhe de unidade**. O switcher continua oculto pra gerente single-hotel; pro operador, a navegação é busca/lista de unidades, não switch.

---

## 6. As duas interfaces (seams)

Contratos que tornam o núcleo agnóstico ao cenário. Vivem em `src/lib/field-ops/` (client) + espelho no edge (`supabase/functions/field-ops/` novo, ou estendendo `operations`).

```ts
// src/lib/field-ops/reservation-source.ts
export interface ReservationSource {
  readonly kind: 'manual' | 'stays' | 'domus_pms' | 'guesty' | 'hostaway'
  pullChanges(since: Date): Promise<CanonicalStay[]>   // fontes sem webhook (polling)
  onEvent?(handler: (s: CanonicalStay) => void): void   // fontes com webhook (futuro)
  mapUnit(externalListingId: string): Promise<string | null> // listingId → property_id (unit)
}

// src/lib/field-ops/operational-writeback.ts
export interface OperationalWriteback {
  readonly kind: 'noop' | 'stays_calendar' | 'domus_availability'
  markUnitBlocked(unitId: string, range: DateRange, reason: string): Promise<void>
  markUnitReady(unitId: string): Promise<void>
}
```

Implementações por cenário (injetadas, não hard-coded):

| Cenário | ReservationSource | OperationalWriteback |
|---|---|---|
| Dev / cliente sem PMS | `ManualSource` (envolve `import_external_reservation`) | `NoopWriteback` |
| **Camada sobre Stays** | `StaysAdapter` (polling HTTP Basic) | `StaysCalendarWriteback` (`blocking` + `cleaningTask*`) |
| **PMS completo** | `DomusPmsSource` (reservas internas já existentes) | `DomusAvailabilityWriteback` (grid `rates.allotment` já existe) |
| Multi-cliente futuro | `GuestyAdapter` / `HostawayAdapter` (webhook) | conforme o PMS |

**O núcleo depende só das interfaces.** O `channel_connections.vendor` enum (044) ganha `'stays'`; as credenciais Basic vão no `credentials jsonb` já existente; cada pull loga em `channel_sync_log` via `channel_log_sync()`. **Zero infra nova de conector** — só a implementação do vendor.

---

## 7. Plano de sprints completo

Convenção: sprints Short Stay = **SS-N** (não colidem com a numeração 1–38 do Hotel). Migrations começam em **105**. Toda sprint segue as regras do `CLAUDE.md`: **seed realista obrigatório**, **nunca pela metade** (100% das superfícies), e **gate de diagnóstico** `scripts/diagnostics/ss-N-check.ts` (verde em transaction-rollback antes de fechar).

### Trilha Universal — Fases 0–3 (SS-0 … SS-12) — **começa hoje, serve aos dois cenários**

---

#### SS-0 — Fundação: Operador, Fundo, Unit-as-Property, event bus
**Objetivo:** montar a camada org + provisionar apto como Property + normalizar o barramento antes de qualquer feature.
**Migrations:** `105_ss_orgs.sql`, `106_ss_unit_provisioning.sql`, `107_ss_event_bus_normalize.sql`
**Backend:**
- `operators` (org do operador) + `operator_memberships` (user×operador, role `group_manager`); `owner_orgs` (fundo).
- `ALTER properties ADD owner_org_id, operator_id, building_ref` (edifício/condomínio opcional).
- **Reescrever `user_property_ids()`** pra unir memberships diretas + operador + owner_org (§5). Regression-test todas as RPCs que dependem dela.
- `provision_unit(p_operator_id, p_owner_org_id, p_room_type_code, ...)` RPC: cria Property + `hotels` + `room_type` + 1 `room` atômico, idempotente por `external_ref`/código.
- Normalizar `event_log`: view/coluna canônica `entity_type/entity_id` (migrar inserts com `target_*`). Registrar novos `EventType` em `events.ts`: `stay.checked_out` (alias interno de `reservation.checked_out`), `unit.ready`, `unit.blocked`, `turnover.created`, `turnover.completed`, `cost.captured`.
**Frontend:** role `group_manager` no `middleware.ts` + `types.ts`; guarda de rota; nada visual ainda.
**Seed:** 1 operador ("Operadora Paulista SS"), 1 fundo, **10 apartamentos** reais (bairros SP, m², studio/1BR/2BR) provisionados via `provision_unit`.
**Aceitação / gate SS-0:** criar operador+fundo; provisionar apto como Property+room; `user_property_ids()` retorna as 10 pro `group_manager`; um checkout manual emite `stay.checked_out` observável no bus; `network_dashboard()` agrega as 10.

---

#### SS-1 — Seams: `ReservationSource` + `OperationalWriteback` (ManualSource/NoopWriteback)
**Objetivo:** o contrato pluggável + a primeira implementação (manual), pra desenvolver o núcleo sem depender de terceiro.
**Migrations:** `108_ss_external_refs.sql` (estende `channel_mappings` com `domus_unit_id` além de `room_type_id`).
**Backend/lib:** `src/lib/field-ops/{reservation-source,operational-writeback,canonical-stay}.ts`; `ManualSource` (envolve `import_external_reservation`); `NoopWriteback`; um **dispatcher** que normaliza qualquer fonte no evento interno `stay.checked_out`.
**Frontend:** nenhuma tela nova; fonte é injeção de config por operador.
**Seed:** marcar o operador do SS-0 com `source=manual`, `writeback=noop`.
**Aceitação / gate SS-1:** uma stay criada via `ManualSource` produz o **mesmo** `stay.checked_out` interno que um checkout do PMS; `mapUnit(listing)` resolve `property_id`.

---

#### SS-2 — Turnover Task Engine (event-driven)
**Objetivo:** o coração da operação. Check-out → turnover na hora, com prazo no próximo check-in.
**Migrations:** `109_ss_turnover_engine.sql`
**Backend:**
- `housekeeping_tasks`: adiciona `kind='turnover'`, `stay_id`, `due_at` (deadline), `sla_minutes`, `origin_event_id`.
- `create_turnover_on_checkout(p_reservation_id)` RPC: lookup do **próximo** `reservation_item` da unit (menor `check_in_date` futuro) → `due_at`; cria turnover `pending` idempotente por `(unit, stay)`; emite `turnover.created`.
- Gatilho: chamado por `check_out_reservation()` (030) e pelo dispatcher do SS-1 (fontes externas). **Trigger AFTER UPDATE** em `reservations` quando `status→checked_out` como rede de segurança.
- Mantém `generate_daily_housekeeping_tasks()` como fallback/reconciliação (cron), mas o caminho quente é o evento.
**Frontend:** turnover aparece na fila do `/manager/housekeeping` (kanban existente) com badge de SLA; app da equipe `/staff/tasks`.
**Seed:** turnovers gerados a partir dos checkouts dos 10 aptos seed (datas relativas a `CURRENT_DATE`).
**Aceitação / gate SS-2:** checkout gera turnover em segundos com `due_at` = próximo check-in; sem duplicação em reprocessamento; badge de SLA visível na lista **e** no detalhe da unit.

---

#### SS-3 — UnitReadiness (máquina de estado + gate de QA)
**Objetivo:** fonte da verdade do "pronto pra próximo hóspede".
**Migrations:** `110_ss_unit_readiness.sql`
**Backend:**
- `unit_readiness` (por property/unit): estado `dirty|cleaning|inspection|ready|blocked_maintenance`, `blocked_reason`, `since`, `last_ready_at`.
- Transições dirigidas por eventos: `turnover.created`→dirty; `housekeeping.started`→cleaning; checklist QA aprovada→inspection→ready; ticket de manutenção aberto→blocked_maintenance. Emite `unit.ready`/`unit.blocked`.
- Deriva de `rooms.housekeeping_status` mas adiciona o **gate de QA** (inspection não pula pra ready sem aprovação) e o "ready-to-sell".
**Frontend:** semáforo `/owner/readiness` passa a refletir `unit_readiness` real (hoje é mock, `readiness/page.tsx:40`); coluna de estado no `/manager/network` e no detalhe da unit.
**Seed:** os 10 aptos em estados variados (3 ready, 2 cleaning, 1 blocked, ...).
**Aceitação / gate SS-3:** turnover concluído + QA aprovada → `unit.ready`; ticket aberto → `blocked_maintenance` e a unit **não** vai a ready; estado aparece em lista + detalhe + semáforo do dono (nunca pela metade).

---

#### SS-4 — Checklist por foto + QA no app de campo
**Objetivo:** o turnover executável com evidência visual.
**Migrations:** `111_ss_turnover_checklist.sql` (templates de turnover por `room_type`).
**Backend:** reusa `checklist_executions` + `housekeeping_tasks.checklist_execution_id`; RPC `submit_turnover_qa(task_id, approved, notes)` alimenta o SS-3.
**Frontend:** fluxo `/staff/checklists/[id]` com foto obrigatória por item; tela de QA pro `manager`/inspetor; `photos_before/after` já suportadas.
**Seed:** template "Turnover Studio" + "Turnover 1BR" com 8–12 itens; 2 execuções concluídas com fotos.
**Aceitação / gate SS-4:** equipe conclui checklist com foto; QA aprova; readiness avança; evidência fica na timeline da unit.

---

#### SS-5 — Manutenção corretiva/preventiva integrada ao turnover
**Objetivo:** abrir/rastrear manutenção durante o turnover, com bloqueio de calendário.
**Migrations:** `112_ss_maintenance_link.sql` (liga ticket↔unit_readiness↔writeback).
**Backend:** reuso `maintenance` tickets; abrir ticket a partir do app durante turnover; ticket "bloqueante" → `unit_readiness=blocked_maintenance` → dispara `OperationalWriteback.markUnitBlocked`. Preventiva por unit (frequência) reusa o modelo existente.
**Frontend:** botão "abrir manutenção" no fluxo de turnover; badge de bloqueio na unit; `/manager/maintenance` filtra por unit/prédio.
**Seed:** 1 preventiva por prédio + 2 corretivas (uma bloqueante).
**Aceitação / gate SS-5:** ticket bloqueante durante turnover bloqueia a unit **e** aciona writeback (Noop no piloto, logado); resolução libera.

---

#### SS-6 — Inventário / enxoval por unidade + reposição no turnover
**Objetivo:** par-level de enxoval e reposição atrelada ao turnover.
**Migrations:** `113_ss_linen_par_levels.sql` (par-level por unit/prédio/central).
**Backend:** reuso inventário; consumo de enxoval no turnover; abaixo do par → `inventory.depleted` + item na lista de reposição.
**Frontend:** aba de enxoval no detalhe da unit; `/manager/inventory` com filtro por prédio.
**Seed:** par-levels pros 10 aptos (lençol/toalha/amenities) + 1 item abaixo do par.
**Aceitação / gate SS-6:** turnover baixa enxoval; item abaixo do par gera reposição visível em lista + dashboard.

---

#### SS-7 — Equipe / escala / app de campo (adaptações short-stay)
**Objetivo:** rotear turnovers pra equipe across prédios, com escala e presença.
**Migrations:** `114_ss_field_routing.sql` (atribuição de turnover por zona/prédio; capacidade por turno).
**Backend:** reuso `staff_shifts`/`time_clock`; RPC `assign_turnover(task_id, staff_id)` (estende `assign_housekeeping_task`); geo clock-in por unit.
**Frontend:** `/manager/staff/schedule` ganha visão por prédio; app `/staff` mostra fila ordenada por SLA + rota.
**Seed:** 3 camareiras, escala da semana, turnovers atribuídos.
**Aceitação / gate SS-7:** atribuir turnovers a uma camareira across 2 prédios; produtividade (real vs estimado) no painel.

---

#### SS-8 — `StaysAdapter` (ReservationSource concreto: polling + dedup)
**Objetivo:** conectar a uma fonte real (Stays) sem acoplar o núcleo.
**Migrations:** `115_ss_stays_vendor.sql` (`channel_connections.vendor` += `'stays'`; cron de polling).
**Backend (edge `field-ops` ou `channels`):**
- Auth **HTTP Basic** (creds no `credentials jsonb`).
- **Polling** `GET /external/v1/booking/reservations` + calendário numa janela deslizante de check-ins/check-outs; cada reserva → `import_external_reservation` (**idempotente por `(channel,external_ref)`** — já pronto).
- `mapUnit(listingId→property_id)` via `channel_mappings.domus_unit_id` (SS-1); backoff; loga em `channel_sync_log` via `channel_log_sync`.
- **Confirmar rate limits com o Stays** antes de fixar frequência (não publicados).
**Frontend:** `/manager/channels` ganha card "Stays" (status, último sync, erros) — reusa `channel_get_status`.
**Seed:** connection `stays` mock + 5 mappings unit↔listing + 3 reservas simuladas no formato Stays.
**Aceitação / gate SS-8:** reserva "criada no Stays" aparece como Stay no Domus em minutos (polling), gera turnover, sem duplicação em ciclos repetidos.

---

#### SS-9 — `StaysCalendarWriteback` (OperationalWriteback concreto)
**Objetivo:** devolver "pronto/bloqueado" ao calendário do Stays (único write-back que o Stays permite).
**Migrations:** `116_ss_writeback_log.sql` (auditoria de writeback).
**Backend:** ao `unit.ready`/`unit.blocked` → escreve `blocking` + flags `cleaningTaskBefore/After` no calendário do Stays; loga direção `push` em `channel_sync_log`. Injetável (`Noop` continua default até creds reais).
**Frontend:** indicador "sincronizado com Stays" no detalhe da unit + log no card do canal.
**Seed:** 2 writebacks simulados (1 ready, 1 blocked).
**Aceitação / gate SS-9:** unit ready → calendário liberado no Stays; blocked → bloqueado; ambos auditados; sem status de housekeeping rico (limitação conhecida do Stays).

---

#### SS-10 — Custo operacional (`OperationalCostEntry`) + export
**Objetivo:** o gancho financeiro que serve aos dois cenários.
**Migrations:** `117_ss_operational_costs.sql`
**Backend:** `operational_cost_entries` (`unit_id`/`property_id`, `stay_id?`, `kind ∈ cleaning|consumable|maintenance|linen`, `amount`, `repassable`, `source_ref`, `captured_at`); RPCs de captura disparadas por conclusão de turnover / consumo de enxoval / ticket resolvido; emite `cost.captured`. Export CSV + endpoint API.
**Frontend:** aba "Custos" no detalhe da unit + relatório por unit/prédio/estadia; botão export.
**Seed:** 15–20 lançamentos (limpeza repassável, consumível, manutenção) nos 10 aptos.
**Aceitação / gate SS-10:** custos capturados por estadia; export estruturado (CSV/API) bate com a soma dos lançamentos.

---

#### SS-11 — Evidência operacional (timeline por unidade/estadia) + painel do operador
**Objetivo:** o que operador e fundo veem.
**Migrations:** `118_ss_evidence_timeline.sql` (view consolidando eventos por unit/stay).
**Backend:** reuso `timeline` (081) + `event_log`; RPC `unit_evidence_timeline(unit_id, stay_id?)` (fotos, horários, o que foi limpo/consertado).
**Frontend:**
- **Painel do operador** (`/manager/network` estendido): fila de turnovers, SLA, unidades prontas/pendentes/bloqueadas, produtividade — roll-up via RPCs de rede.
- **Visão do fundo** (`/owner/*`): evidência com foto + timeline por unidade.
**Seed:** timeline populada pros 10 aptos a partir dos eventos das sprints anteriores.
**Aceitação / gate SS-11:** operador acompanha a operação num painel agregado; fundo vê evidência foto por unidade; SLA e produtividade corretos.

---

#### SS-12 — Onboarding do operador + provisionamento em massa (570 unidades)
**Objetivo:** destravar o piloto real (rolling), não só os 10 seed.
**Migrations:** `119_ss_bulk_onboarding.sql` (staging de import + validação).
**Backend:** `bulk_provision_units(csv/json)` em cima de `provision_unit` (SS-0); wizard de mapping unit↔listing Stays; onboarding via **App Center** do Stays (cola creds Basic); rollout por subconjunto (piloto → total).
**Frontend:** `/manager/settings/onboarding` (import CSV, preview, mapping, ativar em lote); reusa padrão de `/manager/channels/import`.
**Seed:** CSV de exemplo com 30 unidades pra testar o import.
**Aceitação / gate SS-12:** importar N unidades → viram Properties+rooms; mapear a listings; ativar subconjunto do piloto; idempotente em reimport.

**→ Fim da Trilha Universal. A partir daqui, ramifica conforme a reunião.**

---

### Trilha 4A — Cenário PMS completo (SS-A1 … SS-A6)

> **Vantagem enorme deste repo:** ele **já é um PMS**. Reservas, tarifas, disponibilidade (`rates.allotment`), folios, DRE e fiscal (046) já existem. 4A é sobretudo **ligar/estender** o que está pronto, não construir do zero.

- **SS-A1 — `DomusPmsSource` + `DomusAvailabilityWriteback`.** A fonte de eventos passa a ser as reservas internas (já existem); o writeback vira o grid `rates.allotment` interno. Troca de adapter, núcleo intacto. Migrations `120_*`.
- **SS-A2 — Channex (CMaaS).** Novo `vendor='channex'` em `channel_connections` (seam pronto); alugar conectividade OTA (Airbnb/Booking/Decolar) — **não certificar direto**. OAuth das contas Airbnb é o maior lead time (Apêndice B). Migrations `121_*`.
- **SS-A3 — Espinha financeira / owner statement.** Ledger append-only (folios já append-only por convenção) → conciliação → **owner statement (waterfall)** consumindo `operational_cost_entries` (SS-10) + folios → repasse ao fundo. Estende `/manager/reports/dre` e `/owner/financial`. Migrations `122_*`.
- **SS-A4 — Pagamento/split via adquirente licenciado** (Asaas/Pagar.me/Mercado Pago), **pass-through, sem custodiar** (zero licença financeira no piloto). Estende `046_billing_fiscal_payments`. Migrations `123_*`.
- **SS-A5 — Guest comms + self check-in + pricing.** WhatsApp, fechaduras, PriceLabs. Migrations `124_*`.
- **SS-A6 — NFS-e/ISS.** Estende o fiscal existente (046) com A1 + CCM SP. Migrations `125_*`.

### Trilha 4B — Cenário só camada (SS-B1 … SS-B3)

- **SS-B1 — Endurecer o `StaysAdapter`** + negociar **webhooks** com o time de parcerias do Stays (não estão na doc pública; reduziriam a latência do polling).
- **SS-B2 — Adapters `Guesty`/`Hostaway`** (têm webhook) pra servir outros clientes — novas implementações da mesma interface, novos `vendor` no enum.
- **SS-B3 — Aprofundar evidência ao dono + export de custos** pro financeiro do PMS do cliente.

---

## 8. Registro de decisões (ADR)

| # | Decisão | Status | Nota |
|---|---|---|---|
| D1 | **Apto = Property** (+ 1 room = a unidade) | ✅ travada (esta sessão) | Reusa lifecycle PMS inteiro; ver §4. |
| D2 | **Planejar todas as sprints (design-first)** | ✅ travada (esta sessão) | Este documento. Sem alterar schema ainda. |
| D3 | Núcleo = **módulo novo no mesmo monorepo**, reusando módulos do Hotel/Casa | ⏳ recomendação | Monorepo já existe (`admin/`, `turbo.json`). Não travar roadmap do Hotel; isolar por escopo. |
| D4 | Operador = **`group_manager`** sobre N properties; escopo via `user_property_ids()` reescrita | ⏳ recomendação (SS-0) | Resolve o conflito com single-property-per-session (§5). |
| D5 | Núcleo **não toca dinheiro** nas Fases 0–3 | ✅ princípio | Zero risco regulatório; financeiro só em 4A com adquirente licenciado. |
| D6 | Cenário 4A vs 4B | 🔴 **decisão da reunião** | Define qual trilha depois do SS-12. Núcleo não muda. |
| D7 | Normalizar `event_log` (`entity_*` vs `target_*`) antes do task engine | ⏳ recomendação (SS-0) | Dívida técnica bloqueante. |

**Perguntas da reunião que fecham D6** (levar respostas): quantas **contas Airbnb** distintas cobrem as 570 unidades e quem detém o login (fator de prazo nº 1); o operador já usa PMS (qual?); o fundo exige relatório específico; quantas unidades entram no piloto primeiro.

---

## 9. Riscos & mitigações

- **Latência do polling do Stays** (sem webhook) — turnover no mesmo dia amplifica atraso. Mitigar: polling frequente na janela de check-outs do dia + pedir webhooks (SS-B1).
- **`user_property_ids()` com 570 properties** — custo em toda RPC `SECURITY DEFINER`. Mitigar: membership por operador (não 570 linhas) + índices; load-test no gate do SS-0 (há `scripts/diagnostics/load-test.ts`).
- **Coopetição no cenário camada** — o Stays tem task manager + parceiros de limpeza próprios (Doinn, Lula). Diferencial Domus: profundidade (preventiva + QA + inventário + equipe) e DNA BR.
- **Rate limits do Stays** não publicados — confirmar ao receber credenciais (SS-8).
- **Drift do `event_log`** — normalizar no SS-0 senão o task engine herda a inconsistência.
- **`single-property-per-session`** — não reverter globalmente; introduzir o persona operador de forma aditiva (§5) pra não regredir o gerente single-hotel.

## 10. Dependências de terceiros (lead time — só afeta 4A)

Dirigido por terceiros, não por dev (Apêndice B do plano): conta PJ ~1 sem · A1 24–72h · verificação Meta 1–4 sem · Channex 2–6 sem · NFS-e 1–3 sem · pagamento+split 2–6 sem · WhatsApp 2–4 sem. **Maior risco: OAuth das 570 contas Airbnb via Channex** (escala com nº de *contas*, não de aptos). **As Fases 0–3 (SS-0…SS-12) não dependem de nenhum desses prazos — podem começar hoje.**

---

## Resumo pro sócio

Comece pelas **SS-0 → SS-12** (núcleo universal de operação de campo). ~80% já existe neste repo — o trabalho novo é cirúrgico: **6 coisas** (task engine event-driven, UnitReadiness, as duas interfaces + StaysAdapter, camada Operador/Fundo, custo operacional, provisionamento em massa). A decisão "apto = Property" reusa o lifecycle PMS inteiro; a única implicação séria é o persona **operador** (`group_manager` sobre N properties), que o backlog já previa e o `PropertyContext` já suporta. A reunião só decide a **trilha 4A vs 4B** — que vem depois do SS-12 e **não muda nada do que se constrói agora**.
