'use client'

/**
 * CheckinPayment — saldo (Pix ou cartão) e caução (pré-autorização no
 * cartão) dentro do check-in online.
 *
 * Fala só com /api/checkin/[token]/payment: o valor é calculado no
 * servidor (createCharge do contrato de pagamentos). Acompanha a cobrança
 * a cada 4 s enquanto estiver aberta. Em modo demonstração, avisa que nada
 * será cobrado.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, CreditCard, ExternalLink, Loader2, Lock, QrCode, ShieldCheck, Wallet } from 'lucide-react'
import { CopyField } from '@/components/payments/PaymentInstructions'
import { formatBRL } from '@/lib/integrations/payments/types'
import { cn } from '@/lib/utils'
import { checkinError, type CheckinContext, type GuestPayment } from './types'

type Kind = 'balance' | 'deposit'

const OPEN = new Set(['pending'])

function statusLine(p: GuestPayment): { text: string; tone: 'ok' | 'wait' | 'bad' } {
  if (p.status === 'paid') return { text: 'Pagamento confirmado.', tone: 'ok' }
  if (p.status === 'authorized') return { text: 'Caução autorizada. Nada foi cobrado.', tone: 'ok' }
  if (p.status === 'pending') return { text: p.authorize_only ? 'Aguardando a autorização no cartão.' : 'Aguardando o pagamento.', tone: 'wait' }
  if (p.status === 'expired') return { text: 'A cobrança expirou. Gere outra.', tone: 'bad' }
  return { text: 'Pagamento não concluído. Tente de novo.', tone: 'bad' }
}

function PaymentBox({ token, payment, onUpdate }: { token: string; payment: GuestPayment; onUpdate: (p: GuestPayment) => void }) {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    if (!OPEN.has(payment.status)) return
    const t = setInterval(async () => {
      try {
        const res = await fetch(`/api/checkin/${encodeURIComponent(token)}/payment?id=${encodeURIComponent(payment.id)}`, { cache: 'no-store' })
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; payment?: GuestPayment }
        if (alive.current && json.ok && json.payment && json.payment.status !== payment.status) onUpdate(json.payment)
      } catch {
        /* tenta no próximo ciclo */
      }
    }, 4000)
    return () => {
      alive.current = false
      clearInterval(t)
    }
  }, [token, payment.id, payment.status, onUpdate])

  const st = statusLine(payment)
  const open = OPEN.has(payment.status)

  return (
    <div className="space-y-4 rounded-[18px] border border-bone-200 p-4">
      {payment.simulated && (
        <p className="rounded-[12px] border border-status-attention-border bg-status-attention-soft px-3 py-2 text-[12px] text-status-attention-text">
          Modo demonstração · nenhum valor será cobrado.
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="font-display text-[22px] tabular-nums text-ink-700">{formatBRL(payment.amount)}</p>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 text-[12px]',
            st.tone === 'ok' ? 'text-status-ready-text' : st.tone === 'bad' ? 'text-status-alert-text' : 'text-ink-400',
          )}
        >
          {st.tone === 'ok' ? <Check size={13} strokeWidth={1.5} /> : st.tone === 'wait' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
          {st.text}
        </span>
      </div>

      {open && payment.pix && (
        <div className="grid items-start gap-4 sm:grid-cols-[168px_1fr]">
          <div className="relative mx-auto h-[168px] w-[168px] rounded-[16px] bg-bone-50 p-2 shadow-[inset_0_0_0_1px_rgba(14,42,51,0.08)] sm:mx-0">
            {payment.pix.qrCodeBase64 ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`data:image/png;base64,${payment.pix.qrCodeBase64}`} alt="QR Code Pix" className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink-300">
                <QrCode size={40} strokeWidth={1.5} />
              </div>
            )}
            {payment.simulated && (
              <span className="absolute inset-x-5 top-1/2 -translate-y-1/2 rounded-full bg-ink-700 py-1 text-center font-mono text-[10px] tracking-[0.18em] text-bone-50">
                SIMULADO
              </span>
            )}
          </div>
          <div className="min-w-0 space-y-2">
            <CopyField value={payment.pix.copyPaste} label="Pix copia e cola" />
            <p className="text-[12px] text-ink-400">Abra o app do seu banco, escolha Pix e cole o código. A confirmação aparece aqui.</p>
          </div>
        </div>
      )}

      {open && !payment.pix && payment.checkout_url && (
        <a href={payment.checkout_url} target="_blank" rel="noreferrer" className="cc-btn-primary w-full sm:w-auto">
          <Lock size={14} strokeWidth={1.5} />
          {payment.authorize_only ? 'Autorizar no cartão' : 'Pagar com cartão'}
          <ExternalLink size={13} strokeWidth={1.5} />
        </a>
      )}
    </div>
  )
}

export function CheckinPayment({
  token, ctx, onStatus,
}: {
  token: string
  ctx: CheckinContext
  onStatus: (kind: Kind, status: string) => void
}) {
  const p = ctx.payment
  const [method, setMethod] = useState<'pix' | 'card'>('pix')
  const [busy, setBusy] = useState<Kind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [balance, setBalance] = useState<GuestPayment | null>(null)
  const [deposit, setDeposit] = useState<GuestPayment | null>(null)

  const balanceDone = p.status === 'paid' || balance?.status === 'paid'
  const depositDone = p.deposit_status === 'authorized' || p.deposit_status === 'paid' || deposit?.status === 'authorized' || deposit?.status === 'paid'
  const showBalance = p.balance_enabled && p.has_due
  const showDeposit = p.enabled && p.deposit_amount > 0

  const create = async (kind: Kind) => {
    setBusy(kind)
    setError(null)
    try {
      const res = await fetch(`/api/checkin/${encodeURIComponent(token)}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, method: kind === 'deposit' ? 'card' : method }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string; payment?: GuestPayment }
      if (!res.ok || !json.ok || !json.payment) {
        setError(json.message || checkinError(json.error, 'Não foi possível gerar a cobrança. Tente de novo em um momento.'))
        return
      }
      if (kind === 'balance') setBalance(json.payment)
      else setDeposit(json.payment)
      onStatus(kind, json.payment.status)
    } catch {
      setError('Sem conexão. Tente de novo em um momento.')
    } finally {
      setBusy(null)
    }
  }

  const updBalance = useCallback(
    (pay: GuestPayment) => {
      setBalance(pay)
      onStatus('balance', pay.status)
    },
    [onStatus],
  )
  const updDeposit = useCallback(
    (pay: GuestPayment) => {
      setDeposit(pay)
      onStatus('deposit', pay.status)
    },
    [onStatus],
  )

  if (!showBalance && !showDeposit) {
    return (
      <div className="flex items-start gap-3 rounded-[18px] border border-bone-200 px-4 py-4 text-sm text-ink-500">
        <Wallet size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-600" />
        <p>
          {p.channel_collects
            ? 'O pagamento desta reserva é feito pelo site onde você reservou. Nada a pagar aqui.'
            : 'Nada a pagar agora. Extras da estadia são acertados na saída.'}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {showBalance && (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink-700">Saldo da estadia</p>
              {p.show_amounts && p.total != null && (
                <p className="mono-label mt-0.5">
                  total {formatBRL(p.total)} · pago {formatBRL(p.paid ?? 0)}
                </p>
              )}
            </div>
            {p.show_amounts && <p className="font-display text-[24px] tabular-nums text-ink-700">{formatBRL(p.due)}</p>}
          </div>

          {balanceDone && !balance ? (
            <p className="inline-flex items-center gap-1.5 text-sm text-status-ready-text">
              <Check size={14} strokeWidth={1.5} />
              Saldo pago.
            </p>
          ) : balance ? (
            <PaymentBox token={token} payment={balance} onUpdate={updBalance} />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Forma de pagamento">
                {(
                  [
                    { id: 'pix', label: 'Pix', hint: 'na hora', icon: QrCode },
                    { id: 'card', label: 'Cartão', hint: 'crédito', icon: CreditCard },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={method === m.id}
                    onClick={() => setMethod(m.id)}
                    className={cn(
                      'flex items-center gap-3 rounded-[16px] border px-3.5 py-3 text-left transition-colors duration-mh-fast',
                      method === m.id ? 'border-sage-500/40 bg-sage-500/[0.07]' : 'border-bone-200 hover:border-bone-300',
                    )}
                  >
                    <m.icon size={18} strokeWidth={1.5} className={method === m.id ? 'text-sage-600' : 'text-ink-400'} />
                    <span>
                      <span className="block text-sm font-medium text-ink-700">{m.label}</span>
                      <span className="block text-[11px] text-ink-400">{m.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => void create('balance')} disabled={!!busy} className="cc-btn-secondary w-full sm:w-auto">
                {busy === 'balance' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Wallet size={14} strokeWidth={1.5} />}
                {method === 'pix' ? 'Gerar Pix' : 'Ir para o pagamento'}
              </button>
              {!p.required && <p className="text-[12px] text-ink-400">Prefere pagar no hotel? Pode seguir sem pagar agora.</p>}
            </>
          )}
        </div>
      )}

      {showBalance && showDeposit && <div className="cc-rule" />}

      {showDeposit && (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink-700">Caução</p>
              <p className="mt-0.5 text-[12px] text-ink-400">Pré-autorização no cartão. Liberada na saída, sem cobrança se não houver pendências.</p>
            </div>
            <p className="font-display text-[24px] tabular-nums text-ink-700">{formatBRL(p.deposit_amount)}</p>
          </div>
          {depositDone && !deposit ? (
            <p className="inline-flex items-center gap-1.5 text-sm text-status-ready-text">
              <ShieldCheck size={14} strokeWidth={1.5} />
              Caução autorizada.
            </p>
          ) : deposit ? (
            <PaymentBox token={token} payment={deposit} onUpdate={updDeposit} />
          ) : (
            <button type="button" onClick={() => void create('deposit')} disabled={!!busy} className="cc-btn-secondary w-full sm:w-auto">
              {busy === 'deposit' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <CreditCard size={14} strokeWidth={1.5} />}
              Autorizar caução
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
          {error}
        </p>
      )}
    </div>
  )
}
