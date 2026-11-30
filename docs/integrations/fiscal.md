# Faturamento Fiscal (NFS-e) — Sprint 4C

> **Status:** infra completa. Aguardando decisão de provedor pra ligar.

## Visão geral

Mobius Hotel emite **NFS-e** (Nota Fiscal de Serviço Eletrônica) — hotel é prestador de serviço. NF-e (produto) não se aplica.

Cada município brasileiro tem API própria. Provedores como **NFE.io / Plug Notas / Focus NFe** abstraem isso. Mobius Hotel integra com 1 provedor via adapter pattern.

## Arquitetura (adapter)

`src/lib/integrations/fiscal/index.ts`:

```typescript
interface FiscalProvider {
  name: string
  issue(req): Promise<FiscalIssueResponse>
  getStatus(externalId): Promise<FiscalStatusResponse>
  cancel(externalId, reason): Promise<FiscalCancelResponse>
}

getFiscalProvider() // lê env FISCAL_PROVIDER, retorna instância
```

Atual: 3 stubs (`nfe_io`, `plug_notas`, `focus_nfe`) que retornam `not_configured`. Quando ligar provedor:

1. Implementar as 3 funções no arquivo do provider
2. Setar env vars:
   ```
   FISCAL_PROVIDER=nfe_io
   FISCAL_API_KEY=xxx
   FISCAL_COMPANY_ID=xxx  # depende do provider
   ```
3. UI continua igual — provider só troca por baixo

## Banco (migration 046)

```sql
fiscal_invoices (
  id, property_id, folio_id, reservation_id,
  customer_name, customer_doc_type ('cpf'|'cnpj'), customer_doc_number, customer_email,
  items JSONB, total_amount,
  provider, external_id, nf_number, nf_series, pdf_url, xml_url,
  status ('queued'|'issued'|'error'|'cancelled'),
  error_message, cancellation_reason,
  issued_at, cancelled_at,
  created_by, created_at, updated_at
)
```

RLS por property.

## Endpoints

| Endpoint | Método | O que faz |
|----------|--------|-----------|
| `/api/billing/nfse/issue` | POST | Queue + chama provider.issue() |
| `/api/billing/nfse/[id]` | GET | Lê status (do banco; opcional getStatus do provider) |
| `/api/billing/nfse/[id]/cancel` | POST | Chama provider.cancel() + atualiza status |
| `/api/billing/nfse/webhook` | POST | Recebe callback do provider quando NF é processada |

## Fluxo

1. Hotel fecha folio (`/manager/financial`)
2. Botão "Emitir NF" abre modal: nome + CPF/CNPJ + email
3. Submit → `POST /api/billing/nfse/issue { folio_id, customer_*}`
4. Backend:
   - RPC `fiscal_queue_from_folio` cria fiscal_invoices (snapshot dos items)
   - Chama `provider.issue()` se configurado
   - Atualiza status='issued' + pdf_url/xml_url se sucesso
5. UI mostra link "Baixar PDF/XML"
6. Webhook do provider atualiza status assíncrono se houver delay (alguns muns demoram)

## Cancelamento

Cada município tem prazo (24-72h geralmente). Se passou, cliente precisa emitir nota substituta — fora do scope do Mobius Hotel por enquanto.

## Provedores recomendados

| Provedor | Custo | Cobertura | Nota |
|----------|-------|-----------|------|
| **NFE.io** | ~R$0,30/nota | 5.500+ municípios | Mais usado |
| **Plug Notas** | ~R$0,40/nota | 5.000+ | Bom suporte BR |
| **Focus NFe** | ~R$1,00/nota | 5.000+ | API mais robusta, mais cara |

## Próximos passos

- [ ] Lucas decidir provedor
- [ ] Implementar `src/lib/integrations/fiscal/{provider}.ts` com calls reais
- [ ] Configurar env vars no Vercel
- [ ] UI em `/manager/financial` ganhar botão "Emitir NF" por folio
