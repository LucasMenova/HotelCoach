'use client'

/**
 * /kiosk/[slug] — quiosque de auto check-in/check-out para tablet.
 *
 * `slug` = property.id (mesma convenção de /book/[slug]). O tablet é
 * pareado uma vez com um código gerado em /manager/kiosk; depois disso cada
 * chamada usa o token do dispositivo (rotas /api/kiosk/device/*).
 *
 * Check-in: reserva → dados FNRH → documento → assinatura → saldo/caução →
 * quarto pronto → chave digital. Check-out expresso: conta → pagamento →
 * encerrar (chave revogada). Inatividade devolve à tela de atração e
 * encerra o atendimento; nenhum dado do hóspede fica no navegador.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  BedDouble,
  CalendarDays,
  CheckCircle2,
  ConciergeBell,
  DoorOpen,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  MessageCircle,
  QrCode as QrIcon,
  Receipt,
  ShieldCheck,
  Tablet,
  Users,
  X,
} from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { MobiusHero } from '@/components/fx/MobiusHero'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import {
  brl,
  clearToken,
  dateTimeShort,
  dayMonth,
  errorText,
  KioskApi,
  loadToken,
  pairDevice,
  saveToken,
  weekdayDate,
  type Flow,
} from '../_lib/client'
import { DocumentCapture } from '../_components/DocumentCapture'
import { PaymentStep } from '../_components/PaymentStep'
import { QrScanner, qrScanSupported } from '../_components/QrScanner'
import { SignaturePad } from '../_components/SignaturePad'
import {
  DemoBadge,
  ErrorNote,
  Field,
  GhostButton,
  inputCls,
  Kicker,
  Lead,
  Panel,
  PrimaryButton,
  SecondaryButton,
  Stepper,
  Title,
  type StepDef,
} from '../_components/ui'

const APP_VERSION = '2026.11.3'

// ─── Tipos ───────────────────────────────────────────────────────────────

type Settings = {
  enabled: boolean
  require_document: boolean
  require_signature: boolean
  require_payment: boolean
  require_deposit: boolean
  deposit_amount: number
  allow_checkout: boolean
  key_delivery: 'digital' | 'desk' | 'keybox'
  pickup_instructions: string | null
  idle_timeout_seconds: number
  document_retention_hours: number
  checkin_from: string
  checkout_until: string
  updated_at: string
}

type Boot = {
  device: { id: string; name: string; location: string | null }
  property: { id: string; name: string; location: string | null }
  settings: Settings
  terms: { version: string; text: string }
  steps: string[]
  demo: { payments: boolean; locks: boolean }
}

type Guest = {
  first_name: string
  full_name: string
  document_type: string | null
  document_masked: string | null
  document_country: string | null
  has_date_of_birth: boolean
  nationality: string | null
  gender: string | null
  email_masked: string | null
  phone_masked: string | null
  city: string | null
  state: string | null
  country: string | null
  profession: string | null
}

type LookupRes = {
  session_id: string
  flow: Flow
  steps: string[]
  reservation: {
    id: string
    confirmation_code: string
    check_in_date: string
    check_out_date: string
    nights: number
    adults: number
    children: number
    room_type: string | null
    room: { number: string } | null
  }
  guest: Guest | null
  fnrh_missing: string[]
  pre_checkin: { status: string } | null
}

type KeyRes = {
  room: { id: string; number: string; floor: string | null; room_type: string | null }
  key: { ok: boolean; code?: string; valid_until?: string; simulated?: boolean; note?: string | null; error?: string } | null
  key_delivery: 'digital' | 'desk' | 'keybox'
  pickup_instructions: string | null
  valid_until: string
  check_out_date: string
  checkout_until: string
  guest: { first_name: string; has_email: boolean; has_phone: boolean }
}

type FolioRes = {
  folio_id: string | null
  lines: { id: string; kind: string; description: string; posted_at: string; amount: number }[]
  charges: number
  payments: number
  balance: number
  balance_due: number
  guest: { first_name: string; email_masked: string | null }
  reservation: { confirmation_code: string; nights: number; check_in_date: string; check_out_date: string }
  room_number: string | null
  deposit_pending: boolean
}

type Screen =
  | 'boot'
  | 'pair'
  | 'attract'
  | 'lookup'
  | 'review'
  | 'document'
  | 'signature'
  | 'payment'
  | 'room'
  | 'key'
  | 'folio'
  | 'checkout-done'
  | 'handoff'
  | 'disabled'

const FLOW_SCREENS: Screen[] = ['lookup', 'review', 'document', 'signature', 'payment', 'room', 'folio']
const FRAMED_SCREENS: Screen[] = [...FLOW_SCREENS, 'key', 'checkout-done']
const IDLE_WARNING_SECONDS = 15

export default function KioskPage() {
  const params = useParams<{ slug: string }>()
  const slug = params.slug
  const { tt } = useTheme()

  const [screen, setScreen] = useState<Screen>('boot')
  const [token, setToken] = useState<string | null>(null)
  const [boot, setBoot] = useState<Boot | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [flow, setFlow] = useState<Flow>('checkin')
  const [lookup, setLookup] = useState<LookupRes | null>(null)
  const [keyRes, setKeyRes] = useState<KeyRes | null>(null)
  const [checkoutRes, setCheckoutRes] = useState<{ first_name: string; deposit_pending: boolean } | null>(null)
  const [handoff, setHandoff] = useState<{ reason: string; extra?: string } | null>(null)
  const [idleLeft, setIdleLeft] = useState<number | null>(null)
  const lastActivity = useRef(Date.now())

  const unauthorized = useCallback(() => {
    clearToken(slug)
    setToken(null)
    setBoot(null)
    setScreen('pair')
  }, [slug])

  const api = useMemo(() => (token ? new KioskApi(slug, token, unauthorized) : null), [slug, token, unauthorized])

  // ── Boot ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const t = loadToken(slug)
    if (t) setToken(t)
    else setScreen('pair')
  }, [slug])

  const loadBoot = useCallback(async () => {
    if (!api) return
    const r = await api.call<Boot>('bootstrap')
    if (!r.ok) {
      if (r.error !== 'unauthorized') setBootError(errorText(tt, r.error))
      return
    }
    setBootError(null)
    setBoot(r)
    setScreen((s) => (s === 'boot' || s === 'disabled' || s === 'attract' ? (r.settings.enabled ? 'attract' : 'disabled') : s))
  }, [api, tt])

  useEffect(() => {
    void loadBoot()
  }, [loadBoot])

  // ── Reset ─────────────────────────────────────────────────────────────
  const resetToAttract = useCallback(() => {
    setLookup(null)
    setKeyRes(null)
    setCheckoutRes(null)
    setHandoff(null)
    setIdleLeft(null)
    setScreen(boot?.settings.enabled === false ? 'disabled' : 'attract')
  }, [boot])

  const finishSession = useCallback(
    async (result: 'abandoned' | 'handed_off', reason: string) => {
      if (api && lookup?.session_id) await api.call('finish', { session_id: lookup.session_id, result, reason })
    },
    [api, lookup],
  )

  const cancel = useCallback(async () => {
    await finishSession('abandoned', 'guest_cancelled')
    resetToAttract()
  }, [finishSession, resetToAttract])

  const handOff = useCallback(
    async (reason: string, extra?: string) => {
      await finishSession('handed_off', reason)
      setHandoff({ reason, extra })
      setScreen('handoff')
    },
    [finishSession],
  )

  // ── Heartbeat (60 s) ─────────────────────────────────────────────────
  const screenRef = useRef(screen)
  screenRef.current = screen
  useEffect(() => {
    if (!api) return
    const beat = async () => {
      const r = await api.call<{ enabled: boolean; settings_updated_at: string | null }>('heartbeat', {
        step: screenRef.current,
        app_version: APP_VERSION,
      })
      if (r.ok && boot && r.settings_updated_at && r.settings_updated_at !== boot.settings.updated_at) {
        if (screenRef.current === 'attract' || screenRef.current === 'disabled') void loadBoot()
      }
    }
    void beat()
    const t = setInterval(beat, 60_000)
    return () => clearInterval(t)
  }, [api, boot, loadBoot])

  // ── Inatividade ──────────────────────────────────────────────────────
  useEffect(() => {
    const touch = () => {
      lastActivity.current = Date.now()
      setIdleLeft((v) => (v === null ? v : null))
    }
    window.addEventListener('pointerdown', touch)
    window.addEventListener('keydown', touch)
    return () => {
      window.removeEventListener('pointerdown', touch)
      window.removeEventListener('keydown', touch)
    }
  }, [])

  useEffect(() => {
    lastActivity.current = Date.now()
    setIdleLeft(null)
  }, [screen])

  useEffect(() => {
    const limit = boot?.settings.idle_timeout_seconds ?? 90
    const t = setInterval(() => {
      const idle = (Date.now() - lastActivity.current) / 1000
      if (FLOW_SCREENS.includes(screen)) {
        if (idle >= limit + IDLE_WARNING_SECONDS) {
          void finishSession('abandoned', 'timeout')
          resetToAttract()
        } else if (idle >= limit) {
          setIdleLeft(Math.ceil(limit + IDLE_WARNING_SECONDS - idle))
        }
      } else if ((screen === 'key' || screen === 'checkout-done' || screen === 'handoff') && idle >= 60) {
        resetToAttract()
      }
    }, 1000)
    return () => clearInterval(t)
  }, [screen, boot, finishSession, resetToAttract])

  // ── Navegação do check-in ────────────────────────────────────────────
  const go = useCallback((next: string | undefined) => {
    const map: Record<string, Screen> = {
      review: 'review',
      document: 'document',
      signature: 'signature',
      payment: 'payment',
      room: 'room',
      key: 'room',
      done: 'room',
    }
    setScreen(map[next ?? 'room'] ?? 'room')
  }, [])

  const stepDefs: StepDef[] = useMemo(() => {
    const labels: Record<string, string> = {
      review: tt('kiosk.step.review', 'Dados'),
      document: tt('kiosk.step.document', 'Documento'),
      signature: tt('kiosk.step.signature', 'Assinatura'),
      payment: tt('kiosk.step.payment', 'Pagamento'),
      room: tt('kiosk.step.room', 'Quarto'),
      key: tt('kiosk.step.key', 'Chave'),
      folio: tt('kiosk.step.folio', 'Conta'),
      done: tt('kiosk.step.done', 'Encerrar'),
    }
    const keys = flow === 'checkout' ? ['folio', 'payment', 'done'] : (lookup?.steps ?? boot?.steps ?? ['review', 'room', 'key'])
    return [{ key: 'lookup', label: tt('kiosk.step.lookup', 'Reserva') }, ...keys.map((k) => ({ key: k, label: labels[k] ?? k }))]
  }, [flow, lookup, boot, tt])

  const currentStep = screen === 'room' ? 'room' : screen === 'key' ? 'key' : screen === 'checkout-done' ? 'done' : screen

  // ── Render ───────────────────────────────────────────────────────────
  const demoLabel = tt('kiosk.demo', 'Modo demonstração — conecte em Integrações')
  const isDemo = !!boot && (boot.demo.payments || boot.demo.locks)

  const framed = !!api && !!boot && FRAMED_SCREENS.includes(screen)
  const enter = {
    initial: { opacity: 0, y: 14 },
    animate: { opacity: 1, y: 0, transitionEnd: { transform: 'none' } },
    exit: { opacity: 0, y: -10 },
    transition: { duration: 0.26, ease: [0.2, 0.8, 0.2, 1] as [number, number, number, number] },
  }

  return (
    <div className="mh-kiosk-root mob-canvas relative !min-h-[100dvh] overflow-hidden font-sans">
      {framed && api && boot ? (
        <FlowFrame
          boot={boot}
          steps={stepDefs}
          current={currentStep}
          guestName={lookup?.guest?.first_name ?? null}
          flow={flow}
          demoLabel={isDemo ? demoLabel : null}
          onCancel={screen === 'key' || screen === 'checkout-done' ? null : () => void cancel()}
          onHelp={lookup && screen !== 'key' && screen !== 'checkout-done' ? () => void handOff('guest_request') : null}
        >
          <AnimatePresence mode="wait">
            <motion.div key={screen} {...enter}>
              {screen === 'lookup' ? (
                <LookupScreen
                  api={api}
                  flow={flow}
                  onFound={(r) => {
                    setLookup(r)
                    setScreen(r.flow === 'checkout' ? 'folio' : 'review')
                  }}
                  onBack={resetToAttract}
                />
              ) : null}

              {screen === 'review' && lookup ? <ReviewScreen api={api} lookup={lookup} onNext={go} /> : null}

              {screen === 'document' && lookup ? (
                <DocumentCapture
                  retentionHours={boot.settings.document_retention_hours}
                  onBack={() => setScreen('review')}
                  onSubmit={async (blob) => {
                    const r = await api.upload<{ next_step: string }>(lookup.session_id, 'document_front', blob)
                    if (!r.ok) return errorText(tt, r.error)
                    go(r.next_step)
                    return null
                  }}
                />
              ) : null}

              {screen === 'signature' && lookup ? (
                <SignaturePad
                  guestName={lookup.guest?.full_name ?? lookup.reservation.confirmation_code}
                  termsText={boot.terms.text}
                  onBack={() => setScreen(boot.settings.require_document ? 'document' : 'review')}
                  onSubmit={async (dataUrl, marketing) => {
                    const r = await api.call<{ next_step: string }>('signature', {
                      session_id: lookup.session_id,
                      data_url: dataUrl,
                      accept_terms: true,
                      marketing_opt_in: marketing,
                      terms_version: boot.terms.version,
                    })
                    if (!r.ok) {
                      if (r.error === 'terms_outdated') void loadBoot()
                      return errorText(tt, r.error)
                    }
                    go(r.next_step)
                    return null
                  }}
                />
              ) : null}

              {screen === 'payment' && lookup ? (
                <PaymentStep
                  api={api}
                  sessionId={lookup.session_id}
                  flow={flow}
                  demo={boot.demo.payments}
                  onDone={() => setScreen(flow === 'checkout' ? 'folio' : 'room')}
                  onHandOff={(reason) => void handOff(reason)}
                  onBack={flow === 'checkout' ? () => setScreen('folio') : undefined}
                />
              ) : null}

              {screen === 'room' && lookup ? (
                <RoomScreen
                  api={api}
                  sessionId={lookup.session_id}
                  checkinFrom={boot.settings.checkin_from}
                  onReady={(k) => {
                    setKeyRes(k)
                    setScreen('key')
                  }}
                  onBlocked={(reason, extra) => void handOff(reason, extra)}
                  onMissingStep={(step) => go(step)}
                />
              ) : null}

              {screen === 'key' && keyRes && lookup ? (
                <KeyScreen api={api} sessionId={lookup.session_id} res={keyRes} demoLocks={boot.demo.locks} onFinish={resetToAttract} />
              ) : null}

              {screen === 'folio' && lookup ? (
                <FolioScreen
                  api={api}
                  sessionId={lookup.session_id}
                  onPay={() => setScreen('payment')}
                  onDone={(r) => {
                    setCheckoutRes(r)
                    setScreen('checkout-done')
                  }}
                />
              ) : null}

              {screen === 'checkout-done' && lookup && checkoutRes ? (
                <CheckoutDone api={api} sessionId={lookup.session_id} res={checkoutRes} onFinish={resetToAttract} />
              ) : null}
            </motion.div>
          </AnimatePresence>
        </FlowFrame>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div key={screen} {...enter} className="relative z-10 min-h-[100dvh]">
            {screen === 'boot' ? (
              <Centered>
                <Logo variant="primary" theme="ink" size={40} animated />
                {bootError ? (
                  <div className="mt-8 max-w-md space-y-4 text-center">
                    <ErrorNote>{bootError}</ErrorNote>
                    <SecondaryButton onClick={() => void loadBoot()}>{tt('kiosk.retry', 'Tentar de novo')}</SecondaryButton>
                  </div>
                ) : (
                  <Loader2 size={26} strokeWidth={1.5} className="mt-8 animate-spin text-mob-marfim-soft" />
                )}
              </Centered>
            ) : null}

            {screen === 'pair' ? (
              <PairScreen
                slug={slug}
                onPaired={(t) => {
                  saveToken(slug, t)
                  setToken(t)
                  setScreen('boot')
                }}
              />
            ) : null}

            {screen === 'disabled' && boot ? (
              <Centered>
                <Logo variant="primary" theme="ink" size={40} />
                <Title className="mt-10 text-center">{boot.property.name}</Title>
                <Lead className="mt-4 text-center">{errorText(tt, 'kiosk_disabled')}</Lead>
              </Centered>
            ) : null}

            {screen === 'attract' && boot ? (
              <AttractScreen
                boot={boot}
                demoLabel={isDemo ? demoLabel : null}
                onStart={(f) => {
                  setFlow(f)
                  setScreen('lookup')
                }}
              />
            ) : null}

            {screen === 'handoff' && boot ? (
              <Centered>
                <span className="flex h-20 w-20 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/10">
                  <ConciergeBell size={34} strokeWidth={1.5} className="text-clay-300" />
                </span>
                <Title className="mt-8 max-w-2xl text-center">{tt('kiosk.handoff.title', 'A recepção vai receber você.')}</Title>
                <Lead className="mt-4 max-w-xl text-center">{handoffText(tt, handoff?.reason, handoff?.extra)}</Lead>
                <p className="mob-kicker mt-6">{tt('kiosk.handoff.notified', 'Equipe avisada')}</p>
                <SecondaryButton className="mt-10" onClick={resetToAttract}>
                  {tt('kiosk.backHome', 'Voltar ao início')}
                </SecondaryButton>
              </Centered>
            ) : null}
          </motion.div>
        </AnimatePresence>
      )}

      {/* Ainda está aí? */}
      <AnimatePresence>
        {idleLeft !== null ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/70 p-6 backdrop-blur-md"
          >
            <Panel className="max-w-lg text-center">
              <Kicker className="mb-3">{tt('kiosk.idle.kicker', 'Inatividade')}</Kicker>
              <Title className="!text-[36px]">{tt('kiosk.idle.title', 'Ainda está aí?')}</Title>
              <Lead className="mt-3">
                {tt('kiosk.idle.lead', 'Por segurança, o atendimento será encerrado em')}{' '}
                <span className="mob-mono text-bone-100">{idleLeft}s</span>.
              </Lead>
              <PrimaryButton className="mt-8 w-full" onClick={() => setIdleLeft(null)}>
                {tt('kiosk.idle.continue', 'Continuar atendimento')}
              </PrimaryButton>
            </Panel>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

function handoffText(tt: (k: string, f: string) => string, reason?: string, extra?: string): string {
  switch (reason) {
    case 'no_room_ready':
      return tt('kiosk.handoff.noRoom', 'Seus dados e o pagamento estão registrados. Ainda não há um quarto pronto; a recepção libera assim que estiver.')
    case 'room_not_ready':
      return tt('kiosk.handoff.roomNotReady', 'Seu quarto está sendo preparado. A recepção entrega a chave assim que estiver pronto.')
    case 'early':
      return `${tt('kiosk.handoff.early', 'O check-in começa às')} ${extra ?? '14:00'}. ${tt('kiosk.handoff.earlyBags', 'A recepção guarda sua bagagem até lá.')}`
    case 'payment_failed':
      return tt('kiosk.handoff.payment', 'A recepção finaliza o pagamento com você.')
    default:
      return tt('kiosk.handoff.default', 'Alguém da equipe vem até você em instantes.')
  }
}

// ─── Estruturas ─────────────────────────────────────────────────────────

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-[100dvh] flex-col items-center justify-center px-6 py-10">{children}</div>
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    setNow(new Date())
    const t = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(t)
  }, [])
  if (!now) return null
  return (
    <div className="flex items-baseline gap-4">
      <span className="font-display text-[40px] font-light leading-none tracking-[-0.02em] text-bone-100">
        {now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="mob-kicker">{now.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</span>
    </div>
  )
}

function AttractScreen({
  boot,
  demoLabel,
  onStart,
}: {
  boot: Boot
  demoLabel: string | null
  onStart: (f: Flow) => void
}) {
  const { tt } = useTheme()
  return (
    <div className="relative flex min-h-[100dvh] flex-col justify-between p-8 sm:p-12 lg:p-16">
      <MobiusHero
        dark
        className="pointer-events-none absolute right-[-18%] top-[4%] h-[46%] w-[90%] opacity-90 landscape:right-[-4%] landscape:top-[8%] landscape:h-[74%] landscape:w-[60%]"
      />
      <div className="relative z-10 flex items-start justify-between gap-4">
        <Logo variant="primary" theme="ink" size={36} animated />
        <div className="flex flex-col items-end gap-2">
          {demoLabel ? <DemoBadge label={demoLabel} /> : null}
          <span className="mob-kicker">{boot.device.location ?? boot.device.name}</span>
        </div>
      </div>

      <div className="relative z-10 max-w-3xl">
        <p className="mob-kicker mb-5">{tt('kiosk.attract.kicker', 'Autoatendimento · check-in e check-out')}</p>
        <h1 className="font-display text-[56px] leading-[0.98] tracking-[-0.035em] text-bone-100 sm:text-[80px] lg:text-[96px]">
          {boot.property.name}
        </h1>
        <p className="mt-5 max-w-xl font-sans text-[20px] leading-relaxed text-mob-marfim-muted">
          {tt('kiosk.attract.lead', 'Seu quarto em poucos minutos, sem fila. Tenha à mão o código da reserva e um documento com foto.')}
        </p>

        <div className="mt-10 flex flex-col gap-4 sm:flex-row">
          <button
            type="button"
            onClick={() => onStart('checkin')}
            className="group flex min-h-[108px] flex-1 items-center gap-5 rounded-[30px] bg-clay-400 px-8 text-left text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_24px_60px_-24px_rgba(217,98,28,0.9)] transition-transform duration-mh-fast ease-mh active:scale-[0.98]"
          >
            <LogIn size={34} strokeWidth={1.5} />
            <span className="flex-1">
              <span className="block font-display text-[34px] leading-tight">{tt('kiosk.attract.checkin', 'Fazer check-in')}</span>
              <span className="mt-1 block font-sans text-[16px] text-white/80">{tt('kiosk.attract.checkinSub', 'Chegando hoje')}</span>
            </span>
            <ArrowRight size={28} strokeWidth={1.5} className="transition-transform duration-mh-fast group-hover:translate-x-1" />
          </button>
          {boot.settings.allow_checkout ? (
            <button
              type="button"
              onClick={() => onStart('checkout')}
              className="flex min-h-[108px] flex-1 items-center gap-5 rounded-[30px] border border-white/15 bg-white/[0.05] px-8 text-left text-bone-100 backdrop-blur-xl transition-transform duration-mh-fast ease-mh active:scale-[0.98]"
            >
              <LogOut size={32} strokeWidth={1.5} />
              <span className="flex-1">
                <span className="block font-display text-[30px] leading-tight">{tt('kiosk.attract.checkout', 'Check-out expresso')}</span>
                <span className="mt-1 block font-sans text-[16px] text-mob-marfim-muted">{tt('kiosk.attract.checkoutSub', 'Revise a conta e saia')}</span>
              </span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="relative z-10 flex flex-wrap items-end justify-between gap-6">
        <Clock />
        <p className="mob-kicker">{tt('kiosk.attract.lgpd', 'Seus dados seguem a LGPD · nada fica salvo neste aparelho')}</p>
      </div>
    </div>
  )
}

function FlowFrame({
  boot,
  steps,
  current,
  guestName,
  flow,
  demoLabel,
  onCancel,
  onHelp,
  children,
}: {
  boot: Boot
  steps: StepDef[]
  current: string
  guestName: string | null
  flow: Flow
  demoLabel: string | null
  onCancel: (() => void) | null
  onHelp: (() => void) | null
  children: React.ReactNode
}) {
  const { tt } = useTheme()
  return (
    <div className="mx-auto grid min-h-[100dvh] max-w-[1440px] gap-8 px-5 py-6 sm:px-10 sm:py-8 landscape:lg:grid-cols-[300px_minmax(0,1fr)] landscape:lg:gap-14">
      <aside className="hidden flex-col landscape:lg:flex">
        <Logo variant="primary" theme="ink" size={30} />
        <div className="mt-10">
          <p className="mob-kicker">{flow === 'checkout' ? tt('kiosk.flow.checkout', 'Check-out expresso') : tt('kiosk.flow.checkin', 'Check-in')}</p>
          <p className="mt-2 font-display text-[26px] leading-tight text-bone-100">{boot.property.name}</p>
          {guestName ? <p className="mt-1 font-sans text-[16px] text-mob-marfim-muted">{guestName}</p> : null}
        </div>
        <div className="mt-10">
          <Stepper steps={steps} current={current} vertical />
        </div>
        <div className="mt-auto space-y-2 pt-10">
          {demoLabel ? <DemoBadge label={demoLabel} /> : null}
          {onHelp ? (
            <GhostButton onClick={onHelp} icon={<ConciergeBell size={18} strokeWidth={1.5} />}>
              {tt('kiosk.help', 'Chamar a recepção')}
            </GhostButton>
          ) : null}
          {onCancel ? (
            <GhostButton onClick={onCancel} icon={<X size={18} strokeWidth={1.5} />}>
              {tt('kiosk.cancel', 'Cancelar atendimento')}
            </GhostButton>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="mb-8 space-y-5 landscape:lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <Logo variant="primary" theme="ink" size={26} />
            <div className="flex items-center gap-1">
              {onHelp ? (
                <GhostButton onClick={onHelp} icon={<ConciergeBell size={18} strokeWidth={1.5} />}>
                  <span className="hidden sm:inline">{tt('kiosk.helpShort', 'Recepção')}</span>
                </GhostButton>
              ) : null}
              {onCancel ? (
                <GhostButton onClick={onCancel} icon={<X size={18} strokeWidth={1.5} />}>
                  {tt('kiosk.cancelShort', 'Cancelar')}
                </GhostButton>
              ) : null}
            </div>
          </div>
          <Stepper steps={steps} current={current} />
          {demoLabel ? <DemoBadge label={demoLabel} /> : null}
        </header>
        <main className="mx-auto w-full max-w-[860px] flex-1 pb-10">{children}</main>
      </div>
    </div>
  )
}

// ─── Pareamento ─────────────────────────────────────────────────────────

function PairScreen({ slug, onPaired }: { slug: string; onPaired: (token: string) => void }) {
  const { tt } = useTheme()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const formatted = (v: string) => {
    const c = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
    return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    const r = await pairDevice(slug, code)
    setBusy(false)
    if (!r.ok) {
      setError(errorText(tt, r.error))
      return
    }
    onPaired(r.token)
  }

  return (
    <Centered>
      <div className="w-full max-w-xl">
        <Logo variant="primary" theme="ink" size={36} animated />
        <div className="mt-12">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/10">
            <Tablet size={28} strokeWidth={1.5} className="text-clay-300" />
          </span>
          <Kicker className="mb-3 mt-8">{tt('kiosk.pair.kicker', 'Configuração do quiosque')}</Kicker>
          <Title>{tt('kiosk.pair.title', 'Parear este tablet.')}</Title>
          <Lead className="mt-3">
            {tt('kiosk.pair.lead', 'Na gerência, abra Quiosque e toque em Parear dispositivo. Digite aqui o código de 8 caracteres.')}
          </Lead>
        </div>
        <form
          className="mt-10 space-y-5"
          onSubmit={(e) => {
            e.preventDefault()
            if (code.replace(/-/g, '').length === 8) void submit()
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(formatted(e.target.value))}
            autoFocus
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            placeholder="ABCD-2345"
            aria-label={tt('kiosk.pair.code', 'Código de pareamento')}
            className={cn(inputCls, '!py-5 text-center font-mono !text-[40px] tracking-[0.2em]')}
          />
          <ErrorNote>{error}</ErrorNote>
          <PrimaryButton type="submit" loading={busy} disabled={code.replace(/-/g, '').length !== 8} className="w-full">
            {tt('kiosk.pair.submit', 'Parear')}
          </PrimaryButton>
        </form>
        <p className="mob-kicker mt-10">
          {tt('kiosk.pair.hotel', 'Hotel')} · {slug}
        </p>
      </div>
    </Centered>
  )
}

// ─── Localizar reserva ──────────────────────────────────────────────────

function LookupScreen({
  api,
  flow,
  onFound,
  onBack,
}: {
  api: KioskApi
  flow: Flow
  onFound: (r: LookupRes) => void
  onBack: () => void
}) {
  const { tt } = useTheme()
  const [mode, setMode] = useState<'code' | 'qr'>('code')
  const [surname, setSurname] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [canScan, setCanScan] = useState(false)

  useEffect(() => setCanScan(qrScanSupported()), [])

  const search = async (payload: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    const r = await api.call<LookupRes & { code?: string; check_in_date?: string; check_out_date?: string }>('lookup', { flow, ...payload })
    setBusy(false)
    if (r.ok) {
      onFound(r)
      return
    }
    if (r.error === 'need_surname') {
      setMode('code')
      setCode(String(r.code ?? ''))
    }
    let msg = errorText(tt, r.error)
    if (r.error === 'too_early' && r.check_in_date) msg = `${tt('kiosk.err.tooEarlyDate', 'Sua reserva começa em')} ${weekdayDate(String(r.check_in_date))}.`
    if (r.error === 'not_departure_day' && r.check_out_date) {
      msg = `${tt('kiosk.err.notDepartureDate', 'O check-out expresso abre no dia da saída,')} ${weekdayDate(String(r.check_out_date))}.`
    }
    setError(msg)
  }

  const onQr = useCallback(
    (value: string) => {
      void search({ qr: value, surname })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surname],
  )

  return (
    <div className="space-y-7">
      <div>
        <Kicker className="mb-3">{flow === 'checkout' ? tt('kiosk.flow.checkout', 'Check-out expresso') : tt('kiosk.flow.checkin', 'Check-in')}</Kicker>
        <Title>{tt('kiosk.lookup.title', 'Vamos encontrar sua reserva.')}</Title>
        <Lead className="mt-3">
          {tt('kiosk.lookup.lead', 'O código está no e-mail ou WhatsApp de confirmação. Vale também o número da reserva no Booking, Expedia ou Airbnb.')}
        </Lead>
      </div>

      {canScan ? (
        <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-1" role="tablist">
          {(['code', 'qr'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                'inline-flex min-h-[52px] items-center gap-2 rounded-full px-6 font-sans text-[16px] transition-colors duration-mh-fast ease-mh',
                mode === m ? 'bg-bone-100 text-ink-700' : 'text-mob-marfim-muted',
              )}
            >
              {m === 'qr' ? <QrIcon size={18} strokeWidth={1.5} /> : <KeyRound size={18} strokeWidth={1.5} />}
              {m === 'qr' ? tt('kiosk.lookup.qr', 'Ler QR code') : tt('kiosk.lookup.typed', 'Digitar código')}
            </button>
          ))}
        </div>
      ) : null}

      {mode === 'qr' ? (
        <div className="space-y-4">
          <QrScanner onResult={onQr} />
          <Lead className="!text-[15px]">{tt('kiosk.lookup.qrHint', 'Mostre o QR do link de pré-check-in ou da confirmação.')}</Lead>
        </div>
      ) : (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault()
            void search({ surname, code })
          }}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={tt('kiosk.lookup.surname', 'Sobrenome')}>
              <input
                value={surname}
                onChange={(e) => setSurname(e.target.value)}
                autoComplete="off"
                autoCapitalize="words"
                spellCheck={false}
                placeholder={tt('kiosk.lookup.surnamePh', 'Ex.: Andrade')}
                className={inputCls}
              />
            </Field>
            <Field label={tt('kiosk.lookup.code', 'Código da reserva')}>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="DOM-S95011"
                className={cn(inputCls, 'font-mono tracking-[0.06em]')}
              />
            </Field>
          </div>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton
              type="submit"
              loading={busy}
              disabled={surname.trim().length < 2 || code.trim().length < 4}
              icon={<ArrowRight size={22} strokeWidth={1.5} />}
              className="flex-1 sm:flex-none"
            >
              {tt('kiosk.lookup.submit', 'Localizar reserva')}
            </PrimaryButton>
            <GhostButton onClick={onBack} className="ml-auto">
              {tt('kiosk.back', 'Voltar')}
            </GhostButton>
          </div>
        </form>
      )}
      {mode === 'qr' ? <ErrorNote>{error}</ErrorNote> : null}
    </div>
  )
}

// ─── Conferir dados (FNRH) ─────────────────────────────────────────────

const DOC_TYPES = [
  { v: 'cpf', label: 'CPF' },
  { v: 'rg', label: 'RG' },
  { v: 'passport', label: 'Passaporte' },
  { v: 'foreign_id', label: 'Doc. estrangeiro' },
]
const PURPOSES = [
  { v: 'leisure', k: 'kiosk.purpose.leisure', label: 'Lazer' },
  { v: 'business', k: 'kiosk.purpose.business', label: 'Trabalho' },
  { v: 'event', k: 'kiosk.purpose.event', label: 'Evento' },
  { v: 'health', k: 'kiosk.purpose.health', label: 'Saúde' },
  { v: 'other', k: 'kiosk.purpose.other', label: 'Outro' },
]
const TRANSPORT = [
  { v: 'car', k: 'kiosk.transport.car', label: 'Carro' },
  { v: 'plane', k: 'kiosk.transport.plane', label: 'Avião' },
  { v: 'bus', k: 'kiosk.transport.bus', label: 'Ônibus' },
  { v: 'rideshare', k: 'kiosk.transport.rideshare', label: 'Aplicativo' },
  { v: 'other', k: 'kiosk.transport.other', label: 'Outro' },
]
const GENDERS = [
  { v: 'female', k: 'kiosk.gender.female', label: 'Feminino' },
  { v: 'male', k: 'kiosk.gender.male', label: 'Masculino' },
  { v: 'other', k: 'kiosk.gender.other', label: 'Outro' },
  { v: 'prefer_not_say', k: 'kiosk.gender.none', label: 'Prefiro não informar' },
]

function Chips({
  options,
  value,
  onChange,
}: {
  options: { v: string; label: string; k?: string }[]
  value: string
  onChange: (v: string) => void
}) {
  const { tt } = useTheme()
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(value === o.v ? '' : o.v)}
          aria-pressed={value === o.v}
          className={cn(
            'min-h-[52px] rounded-full border px-5 font-sans text-[16px] transition-colors duration-mh-fast ease-mh',
            value === o.v ? 'border-bone-100 bg-bone-100 text-ink-700' : 'border-white/15 text-mob-marfim-muted hover:border-white/30',
          )}
        >
          {o.k ? tt(o.k, o.label) : o.label}
        </button>
      ))}
    </div>
  )
}

function ReviewScreen({ api, lookup, onNext }: { api: KioskApi; lookup: LookupRes; onNext: (step: string) => void }) {
  const { tt } = useTheme()
  const g = lookup.guest
  const r = lookup.reservation
  const [f, setF] = useState({
    full_name: '',
    document_type: g?.document_type ?? 'cpf',
    document_number: '',
    date_of_birth: '',
    nationality: g?.nationality ?? 'BR',
    gender: g?.gender ?? '',
    email: '',
    phone: '',
    city: g?.city ?? '',
    state: g?.state ?? '',
    country: g?.country ?? 'BR',
    profession: g?.profession ?? '',
    travel_purpose: '',
    transport_means: '',
    origin_city: '',
  })
  const [missing, setMissing] = useState<string[]>(lookup.fnrh_missing ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }))
  const isMissing = (k: string) => missing.includes(k)

  const submit = async () => {
    setBusy(true)
    setError(null)
    const data: Record<string, unknown> = { ...f }
    // Tipo de documento só vai junto com um número novo.
    if (!f.document_number.trim()) delete data.document_type
    const res = await api.call<{ next_step: string }>('review', { session_id: lookup.session_id, data })
    setBusy(false)
    if (res.ok) {
      onNext(res.next_step)
      return
    }
    if (res.error === 'missing_fields' && Array.isArray(res.fields)) setMissing(res.fields as string[])
    setError(errorText(tt, res.error))
  }

  return (
    <div className="space-y-7">
      <div>
        <Kicker className="mb-3">{tt('kiosk.review.kicker', 'Sua reserva')}</Kicker>
        <Title>
          {g ? `${tt('kiosk.review.hello', 'Olá,')} ${g.first_name}.` : tt('kiosk.review.welcome', 'Bem-vindo.')}
        </Title>
      </div>

      <Panel className="!p-5 sm:!p-6">
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
          <Info icon={<CalendarDays size={18} strokeWidth={1.5} />} label={tt('kiosk.review.in', 'Entrada')} value={weekdayDate(r.check_in_date)} />
          <Info icon={<CalendarDays size={18} strokeWidth={1.5} />} label={tt('kiosk.review.out', 'Saída')} value={weekdayDate(r.check_out_date)} />
          <Info
            icon={<Users size={18} strokeWidth={1.5} />}
            label={tt('kiosk.review.guests', 'Hóspedes')}
            value={`${r.adults + r.children} · ${r.nights} ${r.nights === 1 ? tt('kiosk.night', 'noite') : tt('kiosk.nights', 'noites')}`}
          />
          <Info icon={<BedDouble size={18} strokeWidth={1.5} />} label={tt('kiosk.review.room', 'Acomodação')} value={r.room_type ?? '—'} />
        </div>
        <p className="mob-kicker mt-5">
          {tt('kiosk.review.code', 'Reserva')} · {r.confirmation_code}
          {lookup.pre_checkin ? ` · ${tt('kiosk.review.precheckin', 'pré-check-in recebido')}` : ''}
        </p>
      </Panel>

      <div>
        <h2 className="font-display text-[26px] text-bone-100">{tt('kiosk.review.fnrh', 'Confira seus dados')}</h2>
        <p className="mt-1 font-sans text-[15px] text-mob-marfim-soft">
          {tt('kiosk.review.fnrhNote', 'Exigidos pela Ficha Nacional de Registro de Hóspedes. Campos já cadastrados aparecem mascarados — deixe vazio para manter.')}
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        {!g ? (
          <Field label={tt('kiosk.review.fullName', 'Nome completo')} invalid={isMissing('full_name')} className="sm:col-span-2">
            <input value={f.full_name} onChange={(e) => set('full_name', e.target.value)} autoComplete="off" className={inputCls} />
          </Field>
        ) : null}

        <Field label={tt('kiosk.review.docType', 'Documento')} className="sm:col-span-2">
          <Chips options={DOC_TYPES} value={f.document_type} onChange={(v) => set('document_type', v || 'cpf')} />
        </Field>
        <Field
          label={tt('kiosk.review.docNumber', 'Número do documento')}
          invalid={isMissing('document_number')}
          hint={g?.document_masked ? `${tt('kiosk.review.current', 'Atual')}: ${g.document_masked}` : undefined}
        >
          <input
            value={f.document_number}
            onChange={(e) => set('document_number', e.target.value)}
            inputMode={f.document_type === 'cpf' ? 'numeric' : 'text'}
            autoComplete="off"
            placeholder={f.document_type === 'cpf' ? '000.000.000-00' : ''}
            className={cn(inputCls, 'font-mono')}
          />
        </Field>
        <Field
          label={tt('kiosk.review.dob', 'Data de nascimento')}
          invalid={isMissing('date_of_birth')}
          hint={g?.has_date_of_birth ? tt('kiosk.review.dobKept', 'Já cadastrada · deixe vazio para manter') : undefined}
        >
          <input type="date" value={f.date_of_birth} onChange={(e) => set('date_of_birth', e.target.value)} className={inputCls} />
        </Field>

        <Field label={tt('kiosk.review.email', 'E-mail')} invalid={isMissing('contact')} hint={g?.email_masked ? `${tt('kiosk.review.current', 'Atual')}: ${g.email_masked}` : undefined}>
          <input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" className={inputCls} />
        </Field>
        <Field label={tt('kiosk.review.phone', 'Celular com DDD')} invalid={isMissing('contact')} hint={g?.phone_masked ? `${tt('kiosk.review.current', 'Atual')}: ${g.phone_masked}` : undefined}>
          <input type="tel" inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="off" className={inputCls} />
        </Field>

        <Field label={tt('kiosk.review.nationality', 'Nacionalidade (sigla)')} invalid={isMissing('nationality')}>
          <input
            value={f.nationality}
            onChange={(e) => set('nationality', e.target.value.toUpperCase().slice(0, 2))}
            maxLength={2}
            className={cn(inputCls, 'font-mono uppercase')}
          />
        </Field>
        <Field label={tt('kiosk.review.profession', 'Profissão')}>
          <input value={f.profession} onChange={(e) => set('profession', e.target.value)} autoComplete="off" className={inputCls} />
        </Field>

        <Field label={tt('kiosk.review.city', 'Cidade de residência')}>
          <input value={f.city} onChange={(e) => set('city', e.target.value)} autoComplete="off" className={inputCls} />
        </Field>
        <div className="grid grid-cols-2 gap-5">
          <Field label={tt('kiosk.review.state', 'UF')}>
            <input value={f.state} onChange={(e) => set('state', e.target.value.toUpperCase().slice(0, 2))} className={cn(inputCls, 'font-mono uppercase')} />
          </Field>
          <Field label={tt('kiosk.review.country', 'País')}>
            <input value={f.country} onChange={(e) => set('country', e.target.value.toUpperCase().slice(0, 2))} className={cn(inputCls, 'font-mono uppercase')} />
          </Field>
        </div>

        <Field label={tt('kiosk.review.gender', 'Gênero')} className="sm:col-span-2">
          <Chips options={GENDERS} value={f.gender} onChange={(v) => set('gender', v)} />
        </Field>
        <Field label={tt('kiosk.review.purpose', 'Motivo da viagem')} className="sm:col-span-2">
          <Chips options={PURPOSES} value={f.travel_purpose} onChange={(v) => set('travel_purpose', v)} />
        </Field>
        <Field label={tt('kiosk.review.transport', 'Como chegou')} className="sm:col-span-2">
          <Chips options={TRANSPORT} value={f.transport_means} onChange={(v) => set('transport_means', v)} />
        </Field>
        <Field label={tt('kiosk.review.origin', 'Cidade de origem')} className="sm:col-span-2">
          <input value={f.origin_city} onChange={(e) => set('origin_city', e.target.value)} autoComplete="off" className={inputCls} />
        </Field>
      </div>

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton onClick={submit} loading={busy} icon={<ArrowRight size={22} strokeWidth={1.5} />} className="flex-1 sm:flex-none">
          {tt('kiosk.review.submit', 'Confirmar dados')}
        </PrimaryButton>
      </div>
      <p className="flex items-start gap-2.5 font-sans text-[14px] text-mob-marfim-soft">
        <ShieldCheck size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-300" />
        {tt('kiosk.review.lgpd', 'Usamos estes dados só para a hospedagem e obrigações legais (LGPD).')}
      </p>
    </div>
  )
}

function Info({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div>
      <p className="mob-kicker flex items-center gap-1.5">
        <span className="text-mob-marfim-soft">{icon}</span>
        {label}
      </p>
      <p className="mt-2 font-display text-[22px] leading-tight text-bone-100">{value}</p>
    </div>
  )
}

// ─── Quarto + chave ─────────────────────────────────────────────────────

function RoomScreen({
  api,
  sessionId,
  checkinFrom,
  onReady,
  onBlocked,
  onMissingStep,
}: {
  api: KioskApi
  sessionId: string
  checkinFrom: string
  onReady: (k: KeyRes) => void
  onBlocked: (reason: string, extra?: string) => void
  onMissingStep: (step: string) => void
}) {
  const { tt } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<'room' | 'checkin'>('room')
  const started = useRef(false)

  const run = useCallback(async () => {
    setError(null)
    setPhase('room')
    const r = await api.call<{ room: { number: string } }>('room', { session_id: sessionId })
    if (!r.ok) {
      const gate: Record<string, string> = {
        review_required: 'review',
        document_required: 'document',
        signature_required: 'signature',
        payment_required: 'payment',
        deposit_required: 'payment',
      }
      if (gate[r.error]) return onMissingStep(gate[r.error])
      if (r.error === 'no_room_ready' || r.error === 'room_not_ready') return onBlocked(r.error)
      if (r.error === 'early') return onBlocked('early', String(r.available_at ?? checkinFrom.slice(0, 5)))
      setError(errorText(tt, r.error))
      return
    }
    setPhase('checkin')
    const done = await api.call<KeyRes>('checkin-complete', { session_id: sessionId })
    if (!done.ok) {
      setError(errorText(tt, done.error))
      return
    }
    onReady(done)
  }, [api, sessionId, checkinFrom, onReady, onBlocked, onMissingStep, tt])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void run()
  }, [run])

  return (
    <div className="flex min-h-[50vh] flex-col justify-center space-y-6">
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/10">
        <DoorOpen size={34} strokeWidth={1.5} className="text-clay-300" />
      </span>
      <Title>{phase === 'room' ? tt('kiosk.room.finding', 'Escolhendo seu quarto…') : tt('kiosk.room.preparing', 'Preparando sua chave…')}</Title>
      {error ? (
        <div className="space-y-4">
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap gap-3">
            <SecondaryButton onClick={() => void run()}>{tt('kiosk.retry', 'Tentar de novo')}</SecondaryButton>
            <GhostButton onClick={() => onBlocked('error')}>{tt('kiosk.help', 'Chamar a recepção')}</GhostButton>
          </div>
        </div>
      ) : (
        <Loader2 size={28} strokeWidth={1.5} className="animate-spin text-mob-marfim-soft" />
      )}
    </div>
  )
}

function KeyScreen({
  api,
  sessionId,
  res,
  demoLocks,
  onFinish,
}: {
  api: KioskApi
  sessionId: string
  res: KeyRes
  demoLocks: boolean
  onFinish: () => void
}) {
  const { tt } = useTheme()
  const [sent, setSent] = useState<Record<string, 'sending' | 'sent' | 'demo' | 'error'>>({})
  const key = res.key?.ok ? res.key : null

  const send = async (channel: 'whatsapp' | 'email') => {
    setSent((s) => ({ ...s, [channel]: 'sending' }))
    const r = await api.call<{ simulated: boolean }>('notify', { session_id: sessionId, type: 'key', channel })
    setSent((s) => ({ ...s, [channel]: r.ok ? (r.simulated ? 'demo' : 'sent') : 'error' }))
  }

  return (
    <div className="space-y-7">
      <div>
        <span className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-sage-300/15 ring-1 ring-sage-300/30">
          <CheckCircle2 size={30} strokeWidth={1.5} className="text-sage-200" />
        </span>
        <Kicker className="mb-3">{tt('kiosk.key.kicker', 'Check-in concluído')}</Kicker>
        <Title>
          {tt('kiosk.key.welcome', 'Bem-vindo,')} {res.guest.first_name}.
        </Title>
      </div>

      <Panel>
        <div className="grid gap-8 sm:grid-cols-[auto_1fr] sm:items-center">
          <div>
            <p className="mob-kicker">{tt('kiosk.key.room', 'Quarto')}</p>
            <p className="font-display text-[88px] font-light leading-none tracking-[-0.04em] text-bone-100">{res.room.number}</p>
            <p className="mt-2 font-sans text-[16px] text-mob-marfim-muted">
              {[res.room.room_type, res.room.floor ? `${res.room.floor}º ${tt('kiosk.key.floor', 'andar')}` : null].filter(Boolean).join(' · ')}
            </p>
          </div>

          {key ? (
            <div className="rounded-[24px] border border-white/10 bg-ink-900/40 p-6">
              <p className="mob-kicker flex items-center gap-2">
                <KeyRound size={14} strokeWidth={1.5} />
                {tt('kiosk.key.code', 'Senha da porta')}
              </p>
              <p className="mob-mono mt-3 text-[56px] leading-none tracking-[0.18em] text-bone-100" aria-live="polite">
                {key.code}
              </p>
              <p className="mt-3 font-sans text-[15px] text-mob-marfim-muted">
                {tt('kiosk.key.how', 'Digite a senha no teclado da fechadura e toque no botão de destravar.')}
              </p>
              <p className="mt-1 font-sans text-[15px] text-mob-marfim-soft">
                {tt('kiosk.key.validUntil', 'Válida até')} {dateTimeShort(key.valid_until)}
                {key.note ? ` · ${key.note}` : ''}
              </p>
              {key.simulated || demoLocks ? (
                <p className="mt-3 font-sans text-[14px] text-clay-200">
                  {tt('kiosk.key.demo', 'Código de demonstração — conecte uma fechadura em Integrações.')}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="rounded-[24px] border border-white/10 bg-ink-900/40 p-6">
              <p className="mob-kicker">{tt('kiosk.key.pickup', 'Retirada da chave')}</p>
              <p className="mt-3 font-sans text-[18px] leading-relaxed text-bone-100">
                {res.pickup_instructions ?? tt('kiosk.key.pickupDefault', 'Retire seu cartão-chave na recepção.')}
              </p>
              {res.key && !res.key.ok ? (
                <p className="mt-3 font-sans text-[14px] text-clay-200">
                  {tt('kiosk.key.failed', 'A fechadura não respondeu agora. A recepção já foi avisada.')}
                </p>
              ) : null}
            </div>
          )}
        </div>
      </Panel>

      <Info icon={<CalendarDays size={16} strokeWidth={1.5} />} label={tt('kiosk.key.checkout', 'Check-out')} value={`${dayMonth(res.check_out_date)} · ${res.checkout_until}`} />

      <div className="flex flex-wrap items-center gap-3">
        {key && res.guest.has_phone ? (
          <SecondaryButton
            onClick={() => void send('whatsapp')}
            loading={sent.whatsapp === 'sending'}
            disabled={!!sent.whatsapp && sent.whatsapp !== 'error'}
            icon={<MessageCircle size={20} strokeWidth={1.5} />}
          >
            {sendLabel(tt, sent.whatsapp, tt('kiosk.key.whatsapp', 'Enviar para meu WhatsApp'))}
          </SecondaryButton>
        ) : null}
        {key && res.guest.has_email ? (
          <SecondaryButton
            onClick={() => void send('email')}
            loading={sent.email === 'sending'}
            disabled={!!sent.email && sent.email !== 'error'}
            icon={<Mail size={20} strokeWidth={1.5} />}
          >
            {sendLabel(tt, sent.email, tt('kiosk.key.email', 'Enviar por e-mail'))}
          </SecondaryButton>
        ) : null}
        <PrimaryButton onClick={onFinish} className="ml-auto" icon={<ArrowRight size={22} strokeWidth={1.5} />}>
          {tt('kiosk.key.finish', 'Concluir')}
        </PrimaryButton>
      </div>
    </div>
  )
}

function sendLabel(tt: (k: string, f: string) => string, state: string | undefined, idle: string): string {
  if (state === 'sent') return tt('kiosk.sent', 'Enviado')
  if (state === 'demo') return tt('kiosk.sentDemo', 'Enviado (demonstração)')
  if (state === 'error') return tt('kiosk.sendRetry', 'Não enviado · tentar de novo')
  return idle
}

// ─── Check-out expresso ─────────────────────────────────────────────────

function FolioScreen({
  api,
  sessionId,
  onPay,
  onDone,
}: {
  api: KioskApi
  sessionId: string
  onPay: () => void
  onDone: (r: { first_name: string; deposit_pending: boolean }) => void
}) {
  const { tt } = useTheme()
  const [folio, setFolio] = useState<FolioRes | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await api.call<FolioRes>('folio', { session_id: sessionId })
    if (r.ok) setFolio(r)
    else setError(errorText(tt, r.error))
  }, [api, sessionId, tt])

  useEffect(() => {
    void load()
  }, [load])

  const close = async () => {
    setBusy(true)
    setError(null)
    const r = await api.call<{ guest: { first_name: string }; deposit_pending: boolean }>('checkout-complete', { session_id: sessionId })
    setBusy(false)
    if (!r.ok) {
      setError(errorText(tt, r.error))
      if (r.error === 'balance_due') void load()
      return
    }
    onDone({ first_name: r.guest.first_name, deposit_pending: r.deposit_pending })
  }

  if (!folio) {
    return (
      <div className="space-y-6">
        <Kicker>{tt('kiosk.flow.checkout', 'Check-out expresso')}</Kicker>
        {error ? <ErrorNote>{error}</ErrorNote> : <Loader2 size={26} strokeWidth={1.5} className="animate-spin text-mob-marfim-soft" />}
      </div>
    )
  }

  const due = Number(folio.balance_due)
  return (
    <div className="space-y-7">
      <div>
        <Kicker className="mb-3">
          {tt('kiosk.folio.kicker', 'Sua conta')} · {folio.reservation.confirmation_code}
          {folio.room_number ? ` · ${tt('kiosk.key.room', 'Quarto')} ${folio.room_number}` : ''}
        </Kicker>
        <Title>
          {tt('kiosk.folio.title', 'Confira a conta,')} {folio.guest.first_name}.
        </Title>
        <Lead className="mt-2">
          {weekdayDate(folio.reservation.check_in_date)} → {weekdayDate(folio.reservation.check_out_date)} · {folio.reservation.nights}{' '}
          {folio.reservation.nights === 1 ? tt('kiosk.night', 'noite') : tt('kiosk.nights', 'noites')}
        </Lead>
      </div>

      <Panel className="!p-0">
        {folio.lines.length === 0 ? (
          <p className="p-6 font-sans text-[17px] text-mob-marfim-muted">{tt('kiosk.folio.empty', 'Nenhum lançamento na conta.')}</p>
        ) : (
          <ul className="max-h-[38vh] divide-y divide-white/[0.06] overflow-y-auto">
            {folio.lines.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-4 px-6 py-4">
                <div className="min-w-0">
                  <p className="truncate font-sans text-[17px] text-bone-100">{l.description}</p>
                  <p className="mob-kicker mt-1">{dayMonth(l.posted_at)}</p>
                </div>
                <span className={cn('mob-mono shrink-0 text-[18px]', Number(l.amount) < 0 ? 'text-sage-200' : 'text-bone-100')}>
                  {Number(l.amount) < 0 ? `− ${brl(-Number(l.amount))}` : brl(l.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-2 border-t border-white/10 px-6 py-5 font-sans text-[17px]">
          <div className="flex justify-between text-mob-marfim-muted">
            <span>{tt('kiosk.folio.charges', 'Total de consumo')}</span>
            <span className="mob-mono">{brl(folio.charges)}</span>
          </div>
          <div className="flex justify-between text-mob-marfim-muted">
            <span>{tt('kiosk.folio.payments', 'Pagamentos')}</span>
            <span className="mob-mono">− {brl(folio.payments)}</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-bone-100">{due > 0 ? tt('kiosk.folio.due', 'Saldo a pagar') : tt('kiosk.folio.settled', 'Conta quitada')}</span>
            <span className="mob-mono text-[28px] text-bone-100">{brl(Math.max(due, 0))}</span>
          </div>
        </div>
      </Panel>

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap items-center gap-3">
        {due > 0 ? (
          <PrimaryButton onClick={onPay} icon={<ArrowRight size={22} strokeWidth={1.5} />} className="flex-1 sm:flex-none">
            {tt('kiosk.folio.pay', 'Pagar')} {brl(due)}
          </PrimaryButton>
        ) : (
          <PrimaryButton onClick={close} loading={busy} icon={<LogOut size={22} strokeWidth={1.5} />} className="flex-1 sm:flex-none">
            {tt('kiosk.folio.close', 'Encerrar estadia')}
          </PrimaryButton>
        )}
      </div>
      <p className="font-sans text-[14px] text-mob-marfim-soft">
        {tt('kiosk.folio.disputes', 'Algum lançamento não confere? Toque em Chamar a recepção antes de pagar.')}
      </p>
    </div>
  )
}

function CheckoutDone({
  api,
  sessionId,
  res,
  onFinish,
}: {
  api: KioskApi
  sessionId: string
  res: { first_name: string; deposit_pending: boolean }
  onFinish: () => void
}) {
  const { tt } = useTheme()
  const [receipt, setReceipt] = useState<'idle' | 'sending' | 'sent' | 'demo' | 'error'>('idle')
  const sendReceipt = async () => {
    setReceipt('sending')
    const r = await api.call<{ simulated: boolean }>('notify', { session_id: sessionId, type: 'receipt', channel: 'email' })
    setReceipt(r.ok ? (r.simulated ? 'demo' : 'sent') : 'error')
  }
  return (
    <div className="flex min-h-[50vh] flex-col justify-center space-y-7">
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-sage-300/15 ring-1 ring-sage-300/30">
        <CheckCircle2 size={36} strokeWidth={1.5} className="text-sage-200" />
      </span>
      <div>
        <Kicker className="mb-3">{tt('kiosk.out.kicker', 'Check-out concluído')}</Kicker>
        <Title>
          {tt('kiosk.out.title', 'Até breve,')} {res.first_name}.
        </Title>
        <Lead className="mt-3">{tt('kiosk.out.lead', 'A senha da porta foi desativada. Deixe o cartão-chave, se tiver um, na caixa ao lado.')}</Lead>
        {res.deposit_pending ? (
          <Lead className="mt-2 !text-[16px]">{tt('kiosk.out.deposit', 'A caução é liberada pela recepção ainda hoje.')}</Lead>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SecondaryButton
          onClick={() => void sendReceipt()}
          loading={receipt === 'sending'}
          disabled={receipt !== 'idle' && receipt !== 'error'}
          icon={<Receipt size={20} strokeWidth={1.5} />}
        >
          {receipt === 'sent'
            ? tt('kiosk.sent', 'Enviado')
            : receipt === 'demo'
              ? tt('kiosk.sentDemo', 'Enviado (demonstração)')
              : receipt === 'error'
                ? tt('kiosk.sendRetry', 'Não enviado · tentar de novo')
                : tt('kiosk.out.receipt', 'Recibo por e-mail')}
        </SecondaryButton>
        <PrimaryButton onClick={onFinish} className="ml-auto">
          {tt('kiosk.key.finish', 'Concluir')}
        </PrimaryButton>
      </div>
    </div>
  )
}
