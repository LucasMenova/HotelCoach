# Pagamento Online — Sprint 4C

> **Status:** infra completa. Aguardando decisão de provedor.

## Provedores suportados

| Provedor | Pix | Cartão | Boleto | Comissão | Setup |
|----------|-----|--------|--------|----------|-------|
| **Asaas** ⭐ | ✓ | ✓ | ✓ | 1.99% Pix / 4.99% cartão | CNPJ + email |
| **Stripe** | ❌ | ✓ | ❌ | 3.99% + R$0.39 | EUA-friendly |
| **Mercado Pago** | ✓ | ✓ | ✓ | 4.99% | Conta MP |

⭐ Recomendado pra hotel BR: Asaas tem Pix nativo, taxas baixas, suporte BR.

## Arquitetura (adapter)

`src/lib/integrations/payments/index.ts`:

```typescript
interface PaymentProvider {
  name: string
  charge(req): Promise<ChargeResponse>
  getStatus(externalId): Promise<PaymentStatusResponse>
  refund(externalId, amount?): Promise<RefundResponse>
  verifyWebhook(rawBody, signature): { valid; payload? }
}

getPaymentProvider() // lê env PAYMENT_PROVIDER
```

3 stubs (`asaas`, `stripe`, `mercadopago`). Ligar via env:

```bash
PAYMENT_PROVIDER=asaas
PAYMENT_API_KEY=xxx
PAYMENT_WEBHOOK_SECRET=xxx
```

## Banco (migration 046)

```sql
payments (
  id, property_id, folio_id, reservation_id,
  amount, currency='BRL',
  method ('pix'|'card'|'boleto'|'cash'|'auto'),
  provider, external_id,
  pix_qr_code, pix_copy_paste,
  card_brand, card_last4, checkout_url,
  status ('pending'|'paid'|'failed'|'refunded'|'expired'),
  error_message,
  customer_name, customer_email, description,
  expires_at, paid_at, refunded_at, refund_amount,
  created_by, created_at, updated_at
)
```

RLS por property.

## Endpoints

| Endpoint | Método | O que faz |
|----------|--------|-----------|
| `/api/payments/charge` | POST | Queue + chama provider.charge() |
| `/api/payments/webhook` | POST | Recebe callback (HMAC validado) |

## Fluxo Pix (Asaas exemplo)

1. Hotel ou hóspede aciona "Pagar"
2. `POST /api/payments/charge { folio_id, method: 'pix', amount?, customer_* }`
3. Backend:
   - RPC `payment_queue_from_folio` cria `payments.status='pending'`
   - `provider.charge()` retorna `pix_qr_code`, `pix_copy_paste`, `expires_at`
   - Atualiza payment com esses dados
4. UI mostra QR Code + botão "Copiar Pix"
5. Hóspede paga → Asaas → webhook `/api/payments/webhook`
6. Webhook valida HMAC + atualiza `status='paid'`
7. UI atualiza em tempo real (Realtime + listener)

## Fluxo Cartão

Similar mas em vez de QR, retorna `checkout_url` → redireciona pra checkout do provider → após pagamento, redireciona pra `success_url` do Mobius Hotel → webhook confirma.

## UI

- `/book/[slug]`: opção "Pagar agora · Pix" no checkout público
- `/manager/financial`: botão "Cobrar online" por folio aberto
- Status de pagamento mostrado em cada reserva

## Refund

`/api/payments/[id]/refund` (a implementar):
1. Confirma permissão do user
2. Chama `provider.refund(external_id, amount?)`
3. Atualiza `payments.status='refunded'` + `refund_amount`

## Próximos passos

- [ ] Lucas decidir provedor (recomendo **Asaas**)
- [ ] Cadastrar conta + obter API key + webhook secret
- [ ] Implementar `src/lib/integrations/payments/asaas.ts` com calls reais
- [ ] Configurar env vars no Vercel
- [ ] UI cobrar online em `/manager/financial` + `/book/[slug]`
