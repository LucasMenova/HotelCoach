# Domus Short Stay

**Núcleo universal de operação de campo** para short stay — produto **independente**
(stack próprio: próprio app, próprio banco Supabase, próprio deploy), na marca Domus.

> Reusa os **padrões** provados do Domus Casa / Domus Hotel (housekeeping por foto,
> checklist + QA, manutenção, inventário, adapter de canal, event bus) — porém como
> **port de código**, não como banco compartilhado. Ver `docs/plans/domus-short-stay.md`
> no repo do Hotel pro plano completo de sprints.

## Princípio arquitetural

O núcleo é construído contra um **modelo canônico interno** e atrás de **duas interfaces
de adapter**, o que o torna agnóstico ao cenário (Domus é o PMS × Domus é só a camada):

- **`ReservationSource`** (ingestão) — de onde vêm os eventos de estadia é pluggável:
  `ManualSource` (dev), `StaysAdapter` (polling, SS-8), `DomusPmsSource`/`Guesty`/`Hostaway` (futuro).
- **`OperationalWriteback`** (retorno) — pra onde vai o "pronto/bloqueado" é pluggável:
  `NoopWriteback` (dev), `StaysCalendarWriteback` (SS-9), `DomusAvailabilityWriteback` (futuro).

## Tenancy

Tudo escopado por **`operator_id`** (o operador hoteleiro = tenant). O **`owner_org`**
(fundo dono das unidades) é atributo pra atribuição e evidência. Autorização via
`current_operator_ids()` (RLS) — escala por operador, não por unidade (570 units = 1 linha
de membership, não 570).

## Modelo (SS-0)

```
operators ─┬─ owner_orgs ─┐
           ├─ buildings ──┼─ units (apartamento = unit) ─┬─ unit_readiness
           └─ memberships └──────────────────────────────┼─ external_refs (mapUnit)
                                                          └─ stays (reserva mínima)
                                    event_log (barramento canônico) ← emit_event()
```

## Rodar

```bash
npm install
cp .env.local.example .env.local     # preencher com o projeto Supabase próprio
npm run dev                          # http://localhost:3100
npm run build                        # verificar antes de commitar
```

### Migrations

```bash
# aplicar no projeto Supabase do Short Stay (próprio, não o do Hotel)
supabase db push        # aplica supabase/migrations/001, 002
```

### Gate de diagnóstico (sprint não fecha sem verde)

```bash
SUPABASE_DB_URL=postgres://... npm run diag:ss0
```

## Status

- **SS-0 — Fundação** ✅ — schema canônico, tenancy por operador, barramento de eventos,
  provisionamento idempotente, seed do piloto (migrations `001`–`002`).
- **SS-1 — Seams + dispatcher** ✅ — `ReservationSource`/`OperationalWriteback` +
  `ManualSource`/`NoopWriteback` + `FieldOpsDispatcher` + `factory`; RPC `sync_stay`
  normaliza qualquer fonte nos mesmos eventos internos (migration `003`).
- **SS-2 — Turnover Task Engine** ✅ — `tasks` + trigger no checkout que cria o turnover
  na hora, com `due_at` no próximo check-in; fila (`turnover_queue`), lifecycle
  (`assign`/`start`/`complete`) e SLA/prioridade (migration `004`).
- **SS-3** — UnitReadiness (máquina de estado + gate de QA) — próximo.
- … ver plano completo (`docs/plans/domus-short-stay.md`).

Migrations aplicadas e verificadas contra o projeto Supabase próprio (`001`–`004`).
