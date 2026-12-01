'use client'

/**
 * ChargeDialog — cobrar um folio/reserva por Pix, cartão (link), boleto ou
 * link com todos os métodos. Cria via /api/payments/charge (provedor do
 * hotel ou modo demonstração), mostra QR/copia e cola ou link e acompanha o
 * status até a confirmação (polling + webhook do provedor).
 *
 * Uso típico (detalhe da reserva):
 *   <ChargeDialog open={open} onClose={() => setOpen(false)}
 *     folioId={folio.id} defaultAmount={folio.balance}
 *     customer={{ name: guest.fullName, email: guest.email, cpf: guest.documentNumber, phone: guest.phone }}
 *     onPaid={() => reload()} />
 *
 * Sem folioId, passe `folios` (payment_open_folios) para escolher, ou
 * `propertyId` + `reservationId` para cobrar uma reserva sem folio.
 */
import { useEffect, useMemo, useState } from 'react'
import { Banknote, CheckCircle2, CreditCard, FileText, Link2, Loader2, QrCode, RefreshCw, XCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { formatBRL, isOpenStatus, type PaymentSnapshot } from '@/lib/integrations/payments/types'
import { cancelPaymentRequest, requestCharge, simulatePaid, type ChargeMethodUI, type FolioOption } from './api'
import { PaymentInstructions } from './PaymentInstructions'
import { PaymentStatusBadge } from './PaymentStatusBadge'
import { usePaymentPolling } from './usePaymentPolling'

export type ChargeDialogProps = {
  open: boolean
  onClose: () => void
  propertyId?: string
  folioId?: string
  reservationId?: string
  /** Lista para escolher o folio quando `folioId` não é passado. */
  folios?: FolioOption[]
  defaultAmount?: number
  defaultMethod?: ChargeMethodUI
  customer?: { name?: string | null; email?: string | null; cpf?: string | null; phone?: string | null }
  description?: string
  referenceType?: 'folio' | 'booking' | 'upsell' | 'checkout'
  referenceId?: string
  onCreated?: (payment: PaymentSnapshot) => void
  onPaid?: (payment: PaymentSnapshot) => void
}

const METHOD_OPTIONS: { id: ChargeMethodUI; label: string; icon: typeof QrCode; hint: string }[] = [
  { id: 'pix', label: 'Pix', icon: QrCode, hint: 'QR e copia e cola' },
  { id: 'card', label: 'Cartão', icon: CreditCard, hint: 'Link de checkout' },
  { id: 'boleto', label: 'Boleto', icon: FileText, hint: 'Vence em 3 dias' },
  { id: 'auto', label: 'Link', icon: Link2, hint: 'Hóspede escolhe' },
]

function parseAmount(v: string): number {
  const n = Number(v.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}

function toInput(n: number | undefined): string {
  if (!n || n <= 0) return ''
  return n.toFixed(2).replace('.', ',')
}

export function ChargeDialog(props: ChargeDialogProps) {
  const { open, onClose, folios, onCreated, onPaid } = props
  const { tt } = useTheme()

  const [folioId, setFolioId] = useState(props.folioId ?? '')
  const [amount, setAmount] = useState(toInput(props.defaultAmount))
  const [method, setMethod] = useState<ChargeMethodUI>(props.defaultMethod ?? 'pix')
  const [cpf, setCpf] = useState(props.customer?.cpf ?? '')
  const [email, setEmail] = useState(props.customer?.email ?? '')
  const [description, setDescription] = useState(props.description ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<PaymentSnapshot | null>(null)
  const [busy, setBusy] = useState<'simulate' | 'cancel' | 'refresh' | null>(null)

  const { payment, setPayment, refreshNow } = usePaymentPolling(created, { enabled: open })
  const selectedFolio = useMemo(() => folios?.find((f) => f.folio_id === folioId), [folios, folioId])

  // Reabrir = formulário novo com os valores do contexto.
  useEffect(() => {
    if (!open) return
    setFolioId(props.folioId ?? '')
    setAmount(toInput(props.defaultAmount))
    setMethod(props.defaultMethod ?? 'pix')
    setCpf(props.customer?.cpf ?? '')
    setEmail(props.customer?.email ?? '')
    setDescription(props.description ?? '')
    setError(null)
    setCreated(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Ao escolher um folio da lista, preenche saldo e hóspede.
  useEffect(() => {
    if (!selectedFolio || props.folioId) return
    setAmount(toInput(Number(selectedFolio.balance)))
    setCpf(selectedFolio.guest_document ?? '')
    setEmail(selectedFolio.guest_email ?? '')
  }, [selectedFolio, props.folioId])

  // Avisa quem abriu quando confirmar.
  const [notifiedPaid, setNotifiedPaid] = useState<string | null>(null)
  useEffect(() => {
    if (payment && payment.status === 'paid' && notifiedPaid !== payment.id) {
      setNotifiedPaid(payment.id)
      onPaid?.(payment)
    }
  }, [payment, notifiedPaid, onPaid])

  const value = parseAmount(amount)
  const needsTarget = !props.folioId && !props.reservationId
  const canSubmit = !submitting && Number.isFinite(value) && value > 0 && (!needsTarget || !!folioId)

  const submit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    const res = await requestCharge({
      folio_id: folioId || undefined,
      property_id: props.propertyId,
      reservation_id: props.reservationId,
      amount: value,
      method,
      customer_name: props.customer?.name ?? selectedFolio?.guest_name ?? undefined,
      customer_email: email.trim() || undefined,
      customer_cpf: cpf.trim() || undefined,
      customer_phone: props.customer?.phone ?? selectedFolio?.guest_phone ?? undefined,
      description: description.trim() || undefined,
      reference_type: props.referenceType,
      reference_id: props.referenceId,
    })
    setSubmitting(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    setCreated(res.payment)
    onCreated?.(res.payment)
    toast.success(res.payment.simulated ? tt('payments.createdDemo', 'Cobrança de demonstração criada.') : tt('payments.created', 'Cobrança criada.'))
  }

  const markPaid = async () => {
    if (!payment) return
    setBusy('simulate')
    const res = await simulatePaid(payment.id)
    setBusy(null)
    if (!res.ok) return toast.error(res.error)
    setPayment(res.payment)
    toast.success(tt('payments.markedPaid', 'Pagamento confirmado e lançado no folio.'))
  }

  const cancel = async () => {
    if (!payment) return
    setBusy('cancel')
    const res = await cancelPaymentRequest(payment.id)
    setBusy(null)
    if (!res.ok) return toast.error(res.error)
    setPayment(res.payment)
    toast.success(tt('payments.cancelled', 'Cobrança cancelada.'))
  }

  const refresh = async () => {
    setBusy('refresh')
    await refreshNow()
    setBusy(null)
  }

  const guestName = props.customer?.name ?? selectedFolio?.guest_name ?? null
  const guestPhone = props.customer?.phone ?? selectedFolio?.guest_phone ?? null
  const isOpen = payment ? isOpenStatus(payment.status) : false

  const footer = payment ? (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {isOpen ? (
        <button type="button" onClick={cancel} disabled={!!busy} className="cc-btn-ghost mr-auto">
          {busy === 'cancel' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <XCircle size={14} strokeWidth={1.5} />}
          {tt('payments.cancelCharge', 'Cancelar cobrança')}
        </button>
      ) : null}
      {isOpen && !payment.simulated ? (
        <button type="button" onClick={refresh} disabled={!!busy} className="cc-btn-ghost">
          <RefreshCw size={14} strokeWidth={1.5} className={cn(busy === 'refresh' && 'animate-spin')} />
          {tt('payments.refresh', 'Atualizar')}
        </button>
      ) : null}
      {isOpen && payment.simulated ? (
        <button type="button" onClick={markPaid} disabled={!!busy} className="cc-btn-primary">
          {busy === 'simulate' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={14} strokeWidth={1.5} />}
          {tt('payments.markPaidDemo', 'Marcar como pago (demonstração)')}
        </button>
      ) : (
        <button type="button" onClick={onClose} className={isOpen ? 'cc-btn-secondary' : 'cc-btn-primary'}>
          {tt('common.close', 'Fechar')}
        </button>
      )}
    </div>
  ) : (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} className="cc-btn-ghost">
        {tt('common.cancel', 'Cancelar')}
      </button>
      <button type="button" onClick={submit} disabled={!canSubmit} className="cc-btn-primary">
        {submitting ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Banknote size={14} strokeWidth={1.5} />}
        {tt('payments.generate', 'Gerar cobrança')}
      </button>
    </div>
  )

  return (
    <Modal open={open} onClose={onClose} title={payment ? tt('payments.chargeTitle', 'Cobrança') : tt('payments.newCharge', 'Nova cobrança')} footer={footer}>
      {payment ? (
        <div className="space-y-5">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="kicker">{guestName ?? tt('payments.guest', 'Hóspede')}</p>
              <p className="font-display text-[34px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">{formatBRL(payment.amount)}</p>
              {payment.description ? <p className="text-xs text-ink-400 mt-1.5 truncate">{payment.description}</p> : null}
            </div>
            <PaymentStatusBadge status={payment.status} size="md" />
          </div>

          {payment.status === 'paid' ? (
            <div className="flex items-start gap-3 rounded-[14px] border border-status-ready-border bg-status-ready-soft px-4 py-3 text-status-ready-text animate-scale-in">
              <CheckCircle2 size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-display text-lg leading-tight">{tt('payments.paidTitle', 'Pagamento confirmado.')}</p>
                <p className="text-xs mt-1 opacity-80">
                  {payment.folioId ? tt('payments.postedToFolio', 'Lançado no folio.') : tt('payments.notPosted', 'Sem folio vinculado.')}
                  {payment.paidAt ? ` · ${new Date(payment.paidAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                </p>
              </div>
            </div>
          ) : payment.status === 'failed' || payment.status === 'expired' || payment.status === 'cancelled' ? (
            <div className="rounded-[14px] border border-bone-200 bg-[var(--glass-tint)] px-4 py-3 text-sm text-ink-500">
              {payment.errorMessage ?? tt('payments.closedCharge', 'Cobrança encerrada sem pagamento.')}
            </div>
          ) : (
            <PaymentInstructions payment={payment} guestPhone={guestPhone} />
          )}

          {isOpen ? (
            <p className="mono-label flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-status-attention-dot animate-pulse" aria-hidden />
              {payment.simulated
                ? tt('payments.waitingDemo', 'aguardando confirmação manual')
                : tt('payments.waiting', 'aguardando pagamento · atualiza sozinho')}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-5">
          {needsTarget && folios ? (
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="charge-folio">{tt('payments.folio', 'Folio')}</label>
              <select id="charge-folio" className="input w-full" value={folioId} onChange={(e) => setFolioId(e.target.value)}>
                <option value="">{tt('payments.pickFolio', 'Escolha o hóspede')}</option>
                {folios.map((f) => (
                  <option key={f.folio_id} value={f.folio_id}>
                    {(f.guest_name ?? 'Sem hóspede')} · {f.confirmation_code ?? f.folio_id} · {tt('payments.balance', 'saldo')} {formatBRL(f.balance)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="charge-amount">{tt('payments.amount', 'Valor')}</label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-400 text-sm pointer-events-none">R$</span>
              <input
                id="charge-amount"
                inputMode="decimal"
                autoFocus
                className="input w-full !pl-11 font-display !text-[22px] tabular-nums"
                placeholder="0,00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit()
                }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="cc-label">{tt('payments.method', 'Forma de pagamento')}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label={tt('payments.method', 'Forma de pagamento')}>
              {METHOD_OPTIONS.map((m) => {
                const Icon = m.icon
                const active = method === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMethod(m.id)}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-[14px] border px-3 py-2.5 text-left transition duration-mh-fast ease-mh',
                      active ? 'mh-nav-pill border-transparent text-ink-700' : 'border-bone-200 text-ink-500 hover:text-ink-700 hover:bg-[var(--glass-tint)]',
                    )}
                  >
                    <Icon size={16} strokeWidth={1.5} />
                    <span className="text-sm font-medium">{tt(`payments.method.${m.id}`, m.label)}</span>
                    <span className="text-[10.5px] text-ink-400 leading-tight">{tt(`payments.methodHint.${m.id}`, m.hint)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="charge-cpf">{tt('payments.cpf', 'CPF/CNPJ do pagador')}</label>
              <input id="charge-cpf" className="input w-full font-mono" inputMode="numeric" value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="charge-email">{tt('payments.email', 'E-mail')}</label>
              <input id="charge-email" type="email" className="input w-full" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="hospede@email.com" />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="charge-desc">{tt('payments.description', 'Descrição')}</label>
            <input
              id="charge-desc"
              className="input w-full"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={tt('payments.descriptionPh', 'Saldo do folio')}
            />
          </div>

          {error ? (
            <p role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  )
}

export default ChargeDialog
