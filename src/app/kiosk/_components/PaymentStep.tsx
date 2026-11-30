'use client'

/**
 * Pagamento no quiosque: saldo da estadia (Pix na tela) e caução
 * (pré-autorização no cartão pelo celular, ou Pix devolvido no check-out).
 * Cobrança criada no servidor via createCharge; sem gateway, cobrança de
 * demonstração com confirmação manual rotulada.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, CreditCard, Loader2, QrCode as QrIcon, ShieldCheck, Smartphone } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { brl, errorText, type Flow, type KioskApi } from '../_lib/client'
import { QrCode } from './QrCode'
import { DemoBadge, ErrorNote, GhostButton, Kicker, Lead, Panel, PrimaryButton, SecondaryButton, Title } from './ui'

type QuoteRes = {
  balance_due: number
  deposit_due: number
  deposit_required: boolean
  payment_required: boolean
  amount_paid: number
  deposit_status: string
  breakdown: { charges?: number; payments?: number; nights?: number; prepaid?: boolean; legacy_folio?: boolean }
}

type ChargeRes = {
  settled?: boolean
  kind: 'balance' | 'deposit'
  method: 'pix' | 'card'
  amount: number
  reference: string
  simulated: boolean
  status: 'pending' | 'confirmed'
  pix: { copyPaste: string; qrCodeBase64: string | null; expiresAt: string | null } | null
  checkoutUrl: string | null
}

type Kind = 'balance' | 'deposit'

export function PaymentStep({
  api,
  sessionId,
  flow,
  demo,
  onDone,
  onHandOff,
  onBack,
}: {
  api: KioskApi
  sessionId: string
  flow: Flow
  demo: boolean
  onDone: () => void
  onHandOff: (reason: string) => void
  onBack?: () => void
}) {
  const { tt } = useTheme()
  const [quote, setQuote] = useState<QuoteRes | null>(null)
  const [queue, setQueue] = useState<Kind[]>([])
  const [charge, setCharge] = useState<ChargeRes | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState<Kind[]>([])
  const [now, setNow] = useState(Date.now())
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const loadQuote = useCallback(async () => {
    const r = await api.call<QuoteRes>('quote', { session_id: sessionId })
    if (!r.ok) {
      setError(errorText(tt, r.error))
      return
    }
    setQuote(r)
    const q: Kind[] = []
    if (Number(r.balance_due) > 0 && (r.payment_required || flow === 'checkout')) q.push('balance')
    if (flow === 'checkin' && r.deposit_required && Number(r.deposit_due) > 0) q.push('deposit')
    setQueue(q)
  }, [api, sessionId, flow, tt])

  useEffect(() => {
    void loadQuote()
  }, [loadQuote])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const stopPolling = () => {
    if (pollRef.current) clearInterval(pollRef.current)
    pollRef.current = null
  }
  useEffect(() => stopPolling, [])

  const current = queue.find((k) => !confirmed.includes(k)) ?? null

  const markConfirmed = useCallback((kind: Kind) => {
    stopPolling()
    setCharge(null)
    setConfirmed((c) => (c.includes(kind) ? c : [...c, kind]))
  }, [])

  const poll = useCallback(
    (ref: string, kind: Kind) => {
      stopPolling()
      pollRef.current = setInterval(async () => {
        const r = await api.call<{ status: string }>('payment-status', { session_id: sessionId, reference: ref })
        if (r.ok && r.status === 'confirmed') markConfirmed(kind)
        else if (r.ok && r.status === 'failed') {
          stopPolling()
          setCharge(null)
          setError(tt('kiosk.pay.failed', 'O pagamento não foi concluído. Tente de novo ou fale com a recepção.'))
        }
      }, 3000)
    },
    [api, sessionId, markConfirmed, tt],
  )

  const start = async (kind: Kind, method: 'pix' | 'card') => {
    setBusy(true)
    setError(null)
    const r = await api.call<ChargeRes>('payment', { session_id: sessionId, kind, method })
    setBusy(false)
    if (!r.ok) {
      setError(errorText(tt, r.error))
      return
    }
    if (r.settled || r.status === 'confirmed') {
      markConfirmed(kind)
      return
    }
    setCharge(r)
    if (!r.simulated) poll(r.reference, kind)
  }

  const confirmDemo = async () => {
    if (!charge) return
    setBusy(true)
    const r = await api.call<{ status: string }>('payment-status', {
      session_id: sessionId,
      reference: charge.reference,
      simulate: true,
    })
    setBusy(false)
    if (r.ok && r.status === 'confirmed') markConfirmed(charge.kind)
    else setError(errorText(tt, r.ok ? 'server_error' : r.error))
  }

  if (!quote) {
    return (
      <div className="space-y-6">
        <Kicker>{tt('kiosk.pay.kicker', 'Pagamento')}</Kicker>
        <ErrorNote>{error}</ErrorNote>
        {!error ? (
          <p className="flex items-center gap-3 font-sans text-[18px] text-mob-marfim-muted">
            <Loader2 size={20} strokeWidth={1.5} className="animate-spin" />
            {tt('kiosk.pay.loading', 'Calculando o saldo…')}
          </p>
        ) : null}
      </div>
    )
  }

  const balance = Number(quote.balance_due)
  const deposit = Number(quote.deposit_due)
  const allDone = queue.length === 0 || queue.every((k) => confirmed.includes(k))
  const expiresIn = charge?.pix?.expiresAt ? Math.max(0, new Date(charge.pix.expiresAt).getTime() - now) : null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Kicker className="mb-3">{tt('kiosk.pay.kicker', 'Pagamento')}</Kicker>
          <Title>
            {allDone
              ? tt('kiosk.pay.doneTitle', 'Tudo certo com o pagamento.')
              : current === 'deposit'
                ? tt('kiosk.pay.depositTitle', 'Caução da estadia.')
                : tt('kiosk.pay.balanceTitle', 'Saldo da estadia.')}
          </Title>
        </div>
        {demo ? <DemoBadge label={tt('kiosk.demoPayments', 'Pagamento de demonstração')} /> : null}
      </div>

      {/* Resumo */}
      <Panel className="!p-5 sm:!p-6">
        <dl className="grid gap-3 font-sans text-[17px]">
          {flow === 'checkin' && quote.breakdown?.charges !== undefined ? (
            <Row label={tt('kiosk.pay.stay', 'Estadia')} value={brl(quote.breakdown.charges)} />
          ) : null}
          {Number(quote.breakdown?.payments ?? 0) > 0 ? (
            <Row label={tt('kiosk.pay.received', 'Já pago')} value={`− ${brl(quote.breakdown.payments)}`} muted />
          ) : null}
          <Row
            label={flow === 'checkout' ? tt('kiosk.pay.toPayOut', 'Saldo a pagar') : tt('kiosk.pay.toPay', 'Saldo')}
            value={brl(balance)}
            strong
            done={confirmed.includes('balance') || balance <= 0}
          />
          {flow === 'checkin' && quote.deposit_required ? (
            <Row
              label={tt('kiosk.pay.deposit', 'Caução (liberada no check-out)')}
              value={brl(deposit > 0 ? deposit : 0)}
              done={confirmed.includes('deposit') || deposit <= 0}
            />
          ) : null}
        </dl>
      </Panel>

      <ErrorNote>{error}</ErrorNote>

      {allDone ? (
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton onClick={onDone} icon={<CheckCircle2 size={22} strokeWidth={1.5} />} className="flex-1 sm:flex-none">
            {tt('kiosk.continue', 'Continuar')}
          </PrimaryButton>
        </div>
      ) : charge ? (
        <Panel className="!p-5 sm:!p-6">
          <div className="grid items-center gap-6 sm:grid-cols-[auto_1fr]">
            <div className="mx-auto overflow-hidden rounded-[20px] bg-bone-50 p-3">
              {charge.pix?.qrCodeBase64 ? (
                <img
                  src={`data:image/png;base64,${charge.pix.qrCodeBase64}`}
                  alt={tt('kiosk.pay.qrAlt', 'QR code do Pix')}
                  className="h-[260px] w-[260px]"
                />
              ) : (
                <QrCode
                  value={charge.pix?.copyPaste ?? charge.checkoutUrl ?? charge.reference}
                  size={260}
                  label={tt('kiosk.pay.qrAlt', 'QR code do Pix')}
                />
              )}
            </div>
            <div className="space-y-4">
              <p className="font-display text-[44px] leading-none tracking-[-0.02em] text-bone-100">{brl(charge.amount)}</p>
              <Lead>
                {charge.method === 'pix'
                  ? tt('kiosk.pay.pixHow', 'Abra o app do seu banco, escolha Pix e aponte a câmera para o código.')
                  : tt('kiosk.pay.cardHow', 'Aponte a câmera do celular para o código e autorize no cartão. Nada é cobrado agora.')}
              </Lead>
              {charge.simulated ? (
                <p className="font-sans text-[14px] text-clay-200">
                  {tt('kiosk.pay.demoNote', 'Modo demonstração — este código não cobra nada. Conecte um gateway em Integrações.')}
                </p>
              ) : (
                <p className="flex items-center gap-2 font-sans text-[16px] text-mob-marfim-muted">
                  <Loader2 size={18} strokeWidth={1.5} className="animate-spin" />
                  {tt('kiosk.pay.waiting', 'Aguardando a confirmação…')}
                  {expiresIn !== null ? (
                    <span className="mob-mono ml-1 text-[14px] text-mob-marfim-soft">
                      {String(Math.floor(expiresIn / 60000)).padStart(2, '0')}:{String(Math.floor((expiresIn % 60000) / 1000)).padStart(2, '0')}
                    </span>
                  ) : null}
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                {charge.simulated ? (
                  <PrimaryButton onClick={confirmDemo} loading={busy} icon={<CheckCircle2 size={22} strokeWidth={1.5} />}>
                    {tt('kiosk.pay.confirmDemo', 'Confirmar pagamento de demonstração')}
                  </PrimaryButton>
                ) : null}
                <GhostButton
                  onClick={() => {
                    stopPolling()
                    setCharge(null)
                  }}
                >
                  {tt('kiosk.pay.otherMethod', 'Outra forma de pagamento')}
                </GhostButton>
              </div>
            </div>
          </div>
        </Panel>
      ) : current ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {current === 'balance' ? (
            <>
              <MethodButton
                icon={<QrIcon size={28} strokeWidth={1.5} />}
                title={tt('kiosk.pay.pix', 'Pix')}
                text={tt('kiosk.pay.pixText', 'QR code na tela · confirmação na hora')}
                onClick={() => start('balance', 'pix')}
                disabled={busy}
                primary
              />
              <MethodButton
                icon={<CreditCard size={28} strokeWidth={1.5} />}
                title={tt('kiosk.pay.card', 'Cartão de crédito')}
                text={tt('kiosk.pay.cardText', 'Link seguro no seu celular')}
                onClick={() => start('balance', 'card')}
                disabled={busy}
              />
            </>
          ) : (
            <>
              <MethodButton
                icon={<Smartphone size={28} strokeWidth={1.5} />}
                title={tt('kiosk.pay.preauth', 'Pré-autorizar no cartão')}
                text={tt('kiosk.pay.preauthText', 'O valor fica reservado, não cobrado')}
                onClick={() => start('deposit', 'card')}
                disabled={busy}
                primary
              />
              <MethodButton
                icon={<QrIcon size={28} strokeWidth={1.5} />}
                title={tt('kiosk.pay.depositPix', 'Caução por Pix')}
                text={tt('kiosk.pay.depositPixText', 'Devolvida no check-out')}
                onClick={() => start('deposit', 'pix')}
                disabled={busy}
              />
            </>
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {!allDone ? (
          <SecondaryButton onClick={() => onHandOff('payment_failed')} icon={<ShieldCheck size={20} strokeWidth={1.5} />}>
            {tt('kiosk.pay.desk', 'Pagar na recepção')}
          </SecondaryButton>
        ) : null}
        {onBack ? (
          <GhostButton onClick={onBack} className="ml-auto">
            {tt('kiosk.back', 'Voltar')}
          </GhostButton>
        ) : null}
      </div>
    </div>
  )
}

function Row({ label, value, strong, muted, done }: { label: string; value: string; strong?: boolean; muted?: boolean; done?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={cn('flex items-center gap-2', muted ? 'text-mob-marfim-soft' : 'text-mob-marfim-muted')}>
        {done ? <CheckCircle2 size={18} strokeWidth={1.5} className="text-sage-300" /> : null}
        {label}
      </dt>
      <dd className={cn('mob-mono', strong ? 'text-[24px] text-bone-100' : 'text-[18px] text-bone-100/90', muted && 'text-mob-marfim-soft')}>
        {value}
      </dd>
    </div>
  )
}

function MethodButton({
  icon,
  title,
  text,
  onClick,
  disabled,
  primary,
}: {
  icon: React.ReactNode
  title: string
  text: string
  onClick: () => void
  disabled?: boolean
  primary?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex min-h-[112px] items-center gap-5 rounded-[24px] border p-6 text-left transition-all duration-mh-fast ease-mh active:scale-[0.98] disabled:opacity-50',
        primary
          ? 'border-clay-300/50 bg-clay-400/15 hover:bg-clay-400/25'
          : 'border-white/10 bg-white/[0.04] hover:border-white/25',
      )}
    >
      <span className={cn('flex h-14 w-14 shrink-0 items-center justify-center rounded-full', primary ? 'bg-clay-400 text-white' : 'bg-white/10 text-bone-100')}>
        {icon}
      </span>
      <span>
        <span className="block font-display text-[24px] leading-tight text-bone-100">{title}</span>
        <span className="mt-1 block font-sans text-[15px] text-mob-marfim-muted">{text}</span>
      </span>
    </button>
  )
}
