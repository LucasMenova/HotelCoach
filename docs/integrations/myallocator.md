# Integração MyAllocator (Channel Manager)

> **Status:** infra completa em produção. Aguardando aprovação de Vendor PMS Partner pra ligar credenciais reais.

## Visão geral

Mobius Hotel integra com **MyAllocator** (parte do Cloudbeds) como Channel Partner / PMS Vendor. Cada hotel-cliente paga sua conta MyAllocator (US$30–50/mês) e conecta canais (Booking, Airbnb, Expedia, Decolar, etc.) pelo painel deles. Mobius Hotel sincroniza disponibilidade/preço bidirecional e recebe reservas via webhook.

```
                    ┌──────────────┐
                    │   Booking    │
                    │  Airbnb      │  ← OTAs (200+)
   Push ARI →       │  Expedia     │
                    │  Decolar     │
                    └──────┬───────┘
                           │
                    ┌──────▼───────┐
   Webhook book.   │ MyAllocator  │
   ←─────────────  │   (vendor)   │
                    └──────┬───────┘
                           │
                    ┌──────▼───────┐
                    │  Mobius Hotel PMS   │
                    └──────────────┘
```

## Pré-requisitos comerciais

### 1. Mobius Hotel → Vendor PMS Partner do MyAllocator

Aplicar em https://www.myallocator.com/integration-partners/.
Aprovação leva 1–3 dias úteis. Eles geram:

- `MYALLOCATOR_VENDOR_ID` — identificador do Mobius Hotel como integrador
- `MYALLOCATOR_VENDOR_PASSWORD` — secret pra assinar requests + validar webhooks (HMAC)

Configurar no Vercel:

```bash
vercel env add MYALLOCATOR_VENDOR_ID production
vercel env add MYALLOCATOR_VENDOR_PASSWORD production
vercel env add MYALLOCATOR_BASE_URL production  # default: https://api.myallocator.com/pms/v201408/json
vercel env add CRON_SECRET production            # gerado: openssl rand -hex 32
```

Sandbox dev: `MYALLOCATOR_BASE_URL=https://api-sandbox.myallocator.com/pms/v201408/json`

### 2. Hotel-cliente → conta MyAllocator

- Cadastra-se em https://www.myallocator.com/get-started/
- Conecta Booking/Airbnb/etc pelo painel deles
- Pega no painel do MyAllocator (Settings → API):
  - **PIN** (senha da property)
  - **OTA Property ID** (id numérico da property)
- Cola esses 2 valores no Mobius Hotel em `/manager/channels` → "Conectar MyAllocator"

## Arquitetura

### Banco (migration 044)

```sql
channel_connections (id, property_id, vendor, credentials JSONB, status, last_sync_at, last_error)
channel_mappings    (id, connection_id, domus_room_type_id, external_room_type_id, active)
channel_sync_log    (id, connection_id, direction, kind, status, request/response_summary, duration_ms)
```

RLS: cada hotel só vê suas próprias connections/mappings/logs (via `user_property_ids()`).

### Lib client

`src/lib/integrations/myallocator.ts` — wrapper sobre API REST/JSON do MyAllocator.

```typescript
import { vendorAuthenticate, listRoomTypes, ariUpdate, listBookings } from '@/lib/integrations/myallocator'

await vendorAuthenticate({ pin, ota_property_id })
await listRoomTypes({ pin, ota_property_id })  // → MyAllocatorRoomType[]
await ariUpdate({ pin, ota_property_id }, ariRows)  // → push 90 dias
await listBookings({ pin, ota_property_id }, { since, limit })  // fallback
```

**Mock mode:** se `MYALLOCATOR_VENDOR_ID/PASSWORD` ausentes no env, retorna respostas fake estruturalmente válidas — permite desenvolver UI/fluxo sem aprovação. UI fica funcional mas marca conexões como `pending`.

### Endpoints API

| Endpoint | Método | Quem chama | O que faz |
|----------|--------|------------|-----------|
| `/api/channels/myallocator/connect` | POST | UI Mobius Hotel | Valida creds + cria connection |
| `/api/channels/myallocator/rooms-list` | POST | UI Mobius Hotel | Lista room types externos pra mapping |
| `/api/channels/myallocator/sync` | POST | UI Mobius Hotel / botão "Sync agora" | Push ARI imediato (90 dias) |
| `/api/channels/myallocator/webhook` | POST | MyAllocator | Recebe reservas (HMAC validado) |
| `/api/channels/myallocator/disconnect` | POST | UI Mobius Hotel | Marca connection inativa |
| `/api/cron/myallocator-sync` | GET | Vercel Cron | Push ARI de TODAS connections ativas |

### Cron sync (Vercel Cron)

Configurado em `vercel.json`:

```json
{
  "crons": [
    { "path": "/api/cron/myallocator-sync", "schedule": "0 9 * * *" }
  ]
}
```

**Vercel Hobby plan**: 1× por dia (9h UTC = 6h BRT). Sufficiente pra hotel boutique. Pra sincronização mais frequente, upgrade pra Vercel Pro (permite */10) ou usar pg_cron no Supabase chamando `https://domus-nu-three.vercel.app/api/cron/myallocator-sync` com header de auth.

**Botão "Sincronizar agora"** na UI compensa: hotel pode forçar sync imediato quando atualiza preço ou bloqueio.

A cada execução: itera todas `channel_connections` ativas com vendor=myallocator, calcula availability via `public_availability` RPC, faz push em batches de 1000 linhas.

Auth: header `Authorization: Bearer ${CRON_SECRET}` (Vercel envia automaticamente).

### Webhook (recebe reservas)

`POST /api/channels/myallocator/webhook` — HMAC validado contra `MYALLOCATOR_VENDOR_PASSWORD`:

1. Resolve `connection` pelo `ota_property_id` no payload
2. Resolve `domus_room_type_id` pelo `channel_mappings`
3. Chama RPC `import_external_reservation` (Sprint 3B #3) — **idempotente** por `(channel, external_ref)`
4. Loga em `channel_sync_log`

Se mapping não existir: retorna 422 + log de erro. Hotel precisa ir em "Mapear quartos" e ligar todos os tipos.

## UI

`/manager/channels` exibe:

1. **Card MyAllocator** — quando ainda não conectado, formulário com PIN + Property ID + Display Name. Pós-conexão, mostra:
   - Status: Conectado / Pendente / Erro
   - Última sync (relativa: "5min atrás")
   - Mapeamentos: contagem
   - Logs hoje / Erros 24h
2. **Mapear quartos** — toggle, lista cada `room_type` Mobius Hotel com select dos externos
3. **Logs** — toggle, tabela com últimos 30 syncs (direção, tipo, status, duração)
4. **Sincronizar agora** — push imediato dos 90 dias
5. **Desconectar** — soft delete (mantém logs e reservas já importadas)

## Setup completo (do zero)

```bash
# 1. Dev: aplicar migration
npx tsx scripts/migrations/apply-migration-044.ts

# 2. Dev: configurar .env.local (mock mode OK pra desenvolver)
# Sem MYALLOCATOR_VENDOR_ID, lib retorna mock — UI fica funcional

# 3. Prod: configurar Vercel env (após aprovação MyAllocator)
vercel env add MYALLOCATOR_VENDOR_ID production
vercel env add MYALLOCATOR_VENDOR_PASSWORD production
vercel env add CRON_SECRET production

# 4. Prod: deploy
git push origin main  # auto-deploy via GitHub Vercel

# 5. Hotel: conta MyAllocator + configurar canais (Booking, Airbnb)

# 6. Hotel-cliente: /manager/channels → Conectar MyAllocator

# 7. Hotel-cliente: Mapear quartos (1×, ~5min)

# 8. Hotel-cliente: webhook URL configurar no MyAllocator:
#    https://domus.menova.tech/api/channels/myallocator/webhook
```

## Troubleshooting

| Sintoma | Causa | Fix |
|---------|-------|-----|
| Status "Pendente" pra sempre | `MYALLOCATOR_VENDOR_ID/PASSWORD` ausente no env Vercel | Configurar env vars + redeploy |
| `invalid_credentials` ao conectar | PIN ou OTA Property ID errados | Hotel verifica painel MyAllocator |
| `no_mapping_for_room_type` no log de webhook | Mapping não criado pra esse tipo | Mapear quartos na UI |
| Cron não roda | `CRON_SECRET` errado | Setar env var igual no Vercel + endpoint |
| `availability_failed` no log | Property sem rate plans ativos | Verificar `/manager/rates` da property |

## Cobrança / comissão

- **MyAllocator** cobra do hotel direto (US$30–50/mês)
- **OTAs** cobram comissão via canal direto (Booking 15%, Airbnb 3% host + 14% guest, etc.)
- **Mobius Hotel** não retém nada da reserva — só sincroniza dados

## Roadmap

- [ ] **Sprint 5+:** suporte a SiteMinder (precisa parceria comercial)
- [ ] **Sprint 5+:** suporte a WuBook (foco na América Latina)
- [ ] **Sprint 5+:** webhook de modificação/cancelamento (atualmente cria nova reserva)
- [ ] **Sprint 6:** APIs diretas (Booking Connectivity Premier) — só com volume >50 hotéis
