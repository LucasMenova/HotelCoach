'use client'

/**
 * DepositAuthorizeDialog — caução (pré-autorização no cartão).
 *
 * 1. Gera o link de pré-autorização (authorize_only) para o hóspede.
 * 2. Acompanha até "autorizado" (o valor fica reservado no limite).
 * 3. No check-out: captura total/parcial (vira pagamento no folio) ou
 *    libera a caução.
 *
 * Passe `paymentId` para gerenciar uma caução existente.
 *   <DepositAuthorizeDialog open onClose={…} folioId={folio.id}
 *     reservationId={res.id} customer={{ name, email, cpf, phone }} />
 */
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Loader2, LockKeyhole, ShieldCheck, Unlock, XCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { formatBRL, type PaymentSnapshot } from '@/lib/integrations/payments/types'
import {
  cancelPaymentRequest,
  capturePaymentRequest,
  fetchPayment,
  requestCharge,
  simulatePaid,
  type FolioOption,
} from './api'
import { PaymentInstructions } from './PaymentInstructions'
import { PaymentStatusBadge } from './PaymentStatusBadge'
import { usePaymentPolling } from './usePaymentPolling'

export type DepositAuthorizeDialogProps = {
  open: boolean
  onClose: () => void
  propertyId?: string
  folioId?: string
  reservationId?: string
  folios?: FolioOption[]
  /** Caução existente para capturar/liberar. */
  paymentId?: string
  defaultAmount?: number
  customer?: { name?: string | null; email?: string | null; cpf?: string | null; phone?: string | null }
  onChange?: (payment: PaymentSnapshot) => void
}

function parseAmount(v: string): number {
  const n = Number(v.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}
const toInput = (n: number | undefined | null) => (n && n > 0 ? n.toFixed(2).replace('.', ',') : '')

export function DepositAuthorizeDialog(props: DepositAuthorizeDialogProps) {
  const { open, onClose, folios, onChange } = props
  const { tt } = useTheme()

  const [folioId, setFolioId] = useState(props.folioId ?? '')
  const [amount, setAmount] = useState(toInput(props.defaultAmount ?? 500))
  const [cpf, setCpf] = useState(props.customer?.cpf ?? '')
  const [email, setEmail] = useState(props.customer?.email ?? '')
  const [captureAmount, setCaptureAmount] = useState('')
  const [loaded, setLoaded] = useState<PaymentSnapshot | null>(null)
  const [busy, setBusy] = useState<'create' | 'simulate' | 'capture' | 'release' | 'load' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { payment, setPayment } = usePaymentPolling(loaded, { enabled: open })
  const selectedFolio = useMemo(() => folios?.find((f) => f.folio_id === folioId), [folios, folioId])

  useEffect(() => {
    if (!open) return
    setFolioId(props.folioId ?? '')
    setAmount(toInput(props.defaultAmount ?? 500))
    setCpf(props.customer?.cpf ?? '')
    setEmail(props.customer?.email ?? '')
    setError(null)
    setLoaded(null)
    if (props.paymentId) {
      setBusy('load')
      void fetchPayment(props.paymentId).then((res) => {
        setBusy(null)
        if (res.ok) setLoaded(res.payment)
        else setError(res.error)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, props.paymentId])

  useEffect(() => {
    if (!selectedFolio || props.folioId) return
    setCpf(selectedFolio.guest_document ?? '')
    setEmail(selectedFolio.guest_email ?? '')
  }, [selectedFolio, props.folioId])

  useEffect(() => {
    if (payment?.status === 'authorized') setCaptureAmount(toInput(payment.amount))
  }, [payment?.status, payment?.amount])

  const update = (p: PaymentSnapshot) => {
    setPayment(p)
    onChange?.(p)
  }

  const create = async () => {
    const value = parseAmount(amount)
    if (!Number.isFinite(value) || value <= 0) return setError(tt('payments.deposit.amountErr', 'Informe o valor da caução.'))
    if (!props.folioId && !props.reservationId && !folioId) return setError(tt('payments.pickFolio', 'Escolha o hóspede'))
    setBusy('create')
    setError(null)
    const res = await requestCharge({
      folio_id: folioId || undefined,
      property_id: props.propertyId,
      reservation_id: props.reservationId,
      amount: value,
      method: 'card',
      authorize_only: true,
      reference_type: 'deposit',
      customer_name: props.customer?.name ?? selectedFolio?.guest_name ?? undefined,
      customer_email: email.trim() || undefined,
      customer_cpf: cpf.trim() || undefined,
      customer_phone: props.customer?.phone ?? selectedFolio?.guest_phone ?? undefined,
    })
    setBusy(null)
    if (!res.ok) return setError(res.error)
    setLoaded(res.payment)
    onChange?.(res.payment)
  }

  const simulateAuth = async () => {
    if (!payment) return
    setBusy('simulate')
    const res = await simulatePaid(payment.id)
    setBusy(null)
    if (!res.ok) return toast.error(res.error)
    update(res.payment)
    toast.success(tt('payments.deposit.authorizedToast', 'Caução autorizada.'))
  }

  const capture = async () => {
    if (!payment) return
    const value = parseAmount(captureAmount)
    if (!Number.isFinite(value) || value <= 0 || value > payment.amount) {
      return toast.error(tt('payments.deposit.captureErr', 'Valor de captura inválido.'))
    }
    setBusy('capture')
    const res = await capturePaymentRequest(payment.id, value)
    setBusy(null)
    if (!res.ok) return toast.error(res.error)
    update(res.payment)
    toast.success(tt('payments.deposit.captured', 'Caução capturada e lançada no folio.'))
  }

  const release = async () => {
    if (!payment) return
    setBusy('release')
    const res = await cancelPaymentRequest(payment.id, payment.status === 'authorized' ? 'Caução liberada no check-out' : 'Link de caução cancelado')
    setBusy(null)
    if (!res.ok) return toast.error(res.error)
    update(res.payment)
    toast.success(payment.status === 'authorized' ? tt('payments.deposit.released', 'Caução liberada.') : tt('payments.cancelled', 'Cobrança cancelada.'))
  }

  const status = payment?.status
  const guestName = props.customer?.name ?? selectedFolio?.guest_name ?? payment?.customerName ?? null

  const footer = !payment ? (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
      <button type="button" onClick={create} disabled={busy !== null} className="cc-btn-primary">
        {busy === 'create' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <LockKeyhole size={14} strokeWidth={1.5} />}
        {tt('payments.deposit.generate', 'Gerar link da caução')}
      </button>
    </div>
  ) : status === 'pending' ? (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" onClick={release} disabled={busy !== null} className="cc-btn-ghost mr-auto">
        {busy === 'release' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <XCircle size={14} strokeWidth={1.5} />}
        {tt('payments.cancelCharge', 'Cancelar cobrança')}
      </button>
      {payment.simulated ? (
        <button type="button" onClick={simulateAuth} disabled={busy !== null} className="cc-btn-primary">
          {busy === 'simulate' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <ShieldCheck size={14} strokeWidth={1.5} />}
          {tt('payments.deposit.simulate', 'Simular autorização')}
        </button>
      ) : (
        <button type="button" onClick={onClose} className="cc-btn-secondary">{tt('common.close', 'Fechar')}</button>
      )}
    </div>
  ) : status === 'authorized' ? (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" onClick={release} disabled={busy !== null} className="cc-btn-secondary mr-auto">
        {busy === 'release' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Unlock size={14} strokeWidth={1.5} />}
        {tt('payments.deposit.release', 'Liberar caução')}
      </button>
      <button type="button" onClick={capture} disabled={busy !== null} className="cc-btn-primary">
        {busy === 'capture' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={14} strokeWidth={1.5} />}
        {tt('payments.deposit.capture', 'Capturar')}
      </button>
    </div>
  ) : (
    <div className="flex justify-end">
      <button type="button" onClick={onClose} className="cc-btn-primary">{tt('common.close', 'Fechar')}</button>
    </div>
  )

  return (
    <Modal open={open} onClose={onClose} title={tt('payments.deposit.title', 'Caução')} footer={footer}>
      {busy === 'load' ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-10 w-40 rounded-full skeleton-shimmer" />
          <div className="h-32 rounded-[18px] skeleton-shimmer" />
        </div>
      ) : !payment ? (
        <div className="space-y-5">
          <p className="text-sm text-ink-400 leading-relaxed">
            {tt('payments.deposit.intro', 'O valor fica reservado no cartão do hóspede, sem cobrança. No check-out, capture o consumo ou libere.')}
          </p>
          {!props.folioId && !props.reservationId && folios ? (
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="dep-folio">{tt('payments.folio', 'Folio')}</label>
              <select id="dep-folio" className="input w-full" value={folioId} onChange={(e) => setFolioId(e.target.value)}>
                <option value="">{tt('payments.pickFolio', 'Escolha o hóspede')}</option>
                {folios.map((f) => (
                  <option key={f.folio_id} value={f.folio_id}>
                    {(f.guest_name ?? 'Sem hóspede')} · {f.confirmation_code ?? f.folio_id}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="dep-amount">{tt('payments.deposit.amount', 'Valor da caução')}</label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-400 text-sm pointer-events-none">R$</span>
              <input
                id="dep-amount"
                inputMode="decimal"
                autoFocus
                className="input w-full !pl-11 font-display !text-[22px] tabular-nums"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="dep-cpf">{tt('payments.cpf', 'CPF/CNPJ do pagador')}</label>
              <input id="dep-cpf" className="input w-full font-mono" value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="dep-email">{tt('payments.email', 'E-mail')}</label>
              <input id="dep-email" type="email" className="input w-full" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          {error ? (
            <p role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">{error}</p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="kicker">{guestName ?? tt('payments.guest', 'Hóspede')}</p>
              <p className="font-display text-[34px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">{formatBRL(payment.amount)}</p>
            </div>
            <PaymentStatusBadge status={payment.status} size="md" />
          </div>

          {status === 'pending' ? (
            <>
              <PaymentInstructions payment={payment} guestPhone={props.customer?.phone ?? selectedFolio?.guest_phone} />
              <p className="mono-label flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-status-attention-dot animate-pulse" aria-hidden />
                {payment.simulated ? tt('payments.waitingDemo', 'aguardando confirmação manual') : tt('payments.deposit.waiting', 'aguardando o hóspede autorizar')}
              </p>
            </>
          ) : status === 'authorized' ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-[14px] border border-status-progress-border bg-status-progress-soft px-4 py-3 text-status-progress-text">
                <ShieldCheck size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <div className="text-sm">
                  <p className="font-display text-lg leading-tight">{tt('payments.deposit.authorized', 'Caução autorizada.')}</p>
                  <p className="text-xs mt-1 opacity-80">
                    {payment.cardLast4 ? `${(payment.cardBrand ?? 'cartão').toUpperCase()} **** ${payment.cardLast4} · ` : ''}
                    {payment.authorizedAt ? new Date(payment.authorizedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''}
                  </p>
                </div>
              </div>
              {payment.simulated ? (
                <p className="text-xs text-ink-400">{tt('payments.simulated.banner', 'Modo demonstração — nenhum valor será cobrado.')}</p>
              ) : null}
              <div className="space-y-1.5">
                <label className="cc-label" htmlFor="dep-capture">{tt('payments.deposit.captureAmount', 'Valor a capturar')}</label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-400 text-sm pointer-events-none">R$</span>
                  <input
                    id="dep-capture"
                    inputMode="decimal"
                    className="input w-full !pl-11 tabular-nums"
                    value={captureAmount}
                    onChange={(e) => setCaptureAmount(e.target.value)}
                  />
                </div>
                <p className="text-[11px] text-ink-400">
                  {tt('payments.deposit.captureHint', 'Até')} {formatBRL(payment.amount)}. {tt('payments.deposit.captureHint2', 'O restante é liberado.')}
                </p>
              </div>
            </div>
          ) : status === 'paid' ? (
            <div className="flex items-start gap-3 rounded-[14px] border border-status-ready-border bg-status-ready-soft px-4 py-3 text-status-ready-text">
              <CheckCircle2 size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <p className="text-sm">
                {tt('payments.deposit.capturedLine', 'Capturado')} {formatBRL(payment.capturedAmount ?? payment.amount)} · {tt('payments.postedToFolio', 'Lançado no folio.')}
              </p>
            </div>
          ) : (
            <div className="rounded-[14px] border border-bone-200 bg-[var(--glass-tint)] px-4 py-3 text-sm text-ink-500">
              {status === 'cancelled' ? tt('payments.deposit.releasedLine', 'Caução encerrada sem cobrança.') : payment.errorMessage ?? tt('payments.closedCharge', 'Cobrança encerrada sem pagamento.')}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

export default DepositAuthorizeDialog
