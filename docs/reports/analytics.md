# Relatórios Analíticos (Sprint 4C)

## Métricas

- **RevPAR** (Revenue per Available Room) = receita / room nights disponíveis
- **ADR** (Average Daily Rate) = receita / room nights vendidos
- **Ocupação %** = room nights vendidos / room nights disponíveis × 100

Onde:
- `revenue` = soma de `folio_items.kind = 'stay'` × quantity × unit_price no período
- `room nights vendidos` = soma de dias (room × noite) com reservation_item ocupando E status ∈ {confirmed, checked_in, checked_out}
- `room nights disponíveis` = total de quartos ativos × dias do período

## Endpoints (RPCs)

Migration 045:

| RPC | Args | Retorno |
|-----|------|---------|
| `analytics_revpar_adr` | property_id, start_date, end_date | RevPAR + ADR + Occ% no período |
| `analytics_occupancy_history` | property_id, year? | Mês a mês durante o ano |
| `analytics_top_guests` | property_id, limit, order_by ('spend'/'stays'/'nights') | Top N hóspedes |
| `analytics_revenue_by_channel` | property_id, start_date, end_date | Receita agrupada por canal |
| `analytics_cancellations` | property_id, start_date, end_date | Counts + taxas cancellation/no_show |

Todas SECURITY DEFINER + check `user_property_ids()`.

## UI

`/manager/reports/analytics`:

- 3 KPI cards (RevPAR, ADR, Ocupação)
- Botões de range: 7d / 30d / 90d / Mês / Ano
- Line chart: ocupação mensal + receita mensal
- Bar chart horizontal: receita por canal
- Pie chart: status das reservas
- Tabela top hóspedes com export CSV/PDF

## Export

`src/lib/export/index.ts` exporta:
- `exportCsv(rows, filename)` — usa `xlsx` (já instalado)
- `exportXlsx(rows, filename)` — Excel real
- `exportPdf({ title, subtitle, rows, columns?, filename })` — usa `jspdf` + `jspdf-autotable`

Cores tabela PDF: header sage-500, alternate bone tint.

## Adicionar nova métrica

1. Criar RPC em nova migration: `CREATE FUNCTION analytics_xxxxx(...) RETURNS jsonb`
2. Adicionar `GRANT EXECUTE` para `authenticated`
3. No frontend: `await supabase.rpc('analytics_xxxxx', { ... })`
4. Renderizar na page (recharts já está instalado)
