'use client'

/**
 * Portal do hóspede — /stay/[token] (público, mobile-first).
 *
 * O token da reserva é a credencial: tudo passa por /api/public/stay/[token]
 * (service role no servidor, escopo da reserva). Seções:
 *   Estadia (datas, quarto, wi-fi, horários) · Conta (folio e saldo) ·
 *   Pedir (room service → folio) · Serviços (governança, itens, manutenção) ·
 *   Ofertas (upsell) · Saída (check-out expresso + avaliação).
 *
 * O hotel é o protagonista (nome em destaque); "Mobius Hotel" só assina o
 * rodapé. Sem gateway de pagamento conectado, os pagamentos rodam em modo
 * demonstração e a tela diz isso.
 */

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import {
  AlertCircle, ArrowRight, BedDouble, ConciergeBell, DoorOpen, Home, Loader2, Receipt, Sparkles,
  UtensilsCrossed, Wifi, Clock, Info,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { brl, type StayPortal } from '@/lib/stay/types'
import {
  CheckoutSection, DiningSection, FolioSection, OffersSection, ServicesSection, StaySection,
  formatDayMonth, stayApi, type StaySectionKey,
} from './sections'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; data: StayPortal }

export default function StayPortalPage() {
  return (
    <Suspense fallback={<Shell><div className="mx-auto h-56 max-w-2xl rounded-[28px] skeleton-shimmer" /></Shell>}>
      <StayPortalView />
    </Suspense>
  )
}

function StayPortalView() {
  const params = useParams()
  const token = String(params?.token ?? '')
  const search = useSearchParams()
  const router = useRouter()
  const { tt } = useTheme()

  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [section, setSection] = useState<StaySectionKey>('stay')

  const load = useCallback(async (silent = false) => {
    if (!token) return
    if (!silent) setState((s) => (s.kind === 'ready' ? s : { kind: 'loading' }))
    const res = await stayApi<StayPortal>(`/api/public/stay/${encodeURIComponent(token)}`)
    if (res.ok && res.data.ok) setState({ kind: 'ready', data: res.data })
    else setState((s) => (silent && s.kind === 'ready' ? s : { kind: 'error', code: res.data?.error ?? 'unavailable' }))
  }, [token])

  useEffect(() => {
    void load()
  }, [load])

  // Retorno do checkout de cartão (?pago=1): confirma e atualiza (uma vez).
  const paidHandled = useRef(false)
  useEffect(() => {
    if (search.get('pago') !== '1' || paidHandled.current) return
    paidHandled.current = true
    toast.success(tt('stay.toast.paymentBack', 'Pagamento recebido. Atualizando sua conta.'))
    router.replace(`/stay/${encodeURIComponent(token)}`)
    void load(true)
  }, [search, router, token, load, tt])

  const data = state.kind === 'ready' ? state.data : null

  const sections = useMemo(() => {
    if (!data) return [] as { key: StaySectionKey; label: string; icon: typeof Home }[]
    const all: { key: StaySectionKey; label: string; icon: typeof Home; show: boolean }[] = [
      { key: 'stay', label: tt('stay.nav.stay', 'Estadia'), icon: Home, show: true },
      { key: 'folio', label: tt('stay.nav.folio', 'Conta'), icon: Receipt, show: data.phase !== 'pre_arrival' || (data.folio?.items.length ?? 0) > 0 },
      { key: 'dining', label: tt('stay.nav.dining', 'Pedir'), icon: UtensilsCrossed, show: data.phase === 'in_stay' },
      { key: 'services', label: tt('stay.nav.services', 'Serviços'), icon: ConciergeBell, show: data.phase === 'in_stay' || data.phase === 'pre_arrival' },
      { key: 'offers', label: tt('stay.nav.offers', 'Ofertas'), icon: Sparkles, show: (data.phase === 'in_stay' || data.phase === 'pre_arrival') && (data.offers.length > 0 || data.orders.length > 0) },
      { key: 'checkout', label: tt('stay.nav.checkout', 'Saída'), icon: DoorOpen, show: data.phase === 'in_stay' },
    ]
    return all.filter((s) => s.show)
  }, [data, tt])

  useEffect(() => {
    if (sections.length && !sections.some((s) => s.key === section)) setSection('stay')
  }, [sections, section])

  const go = (key: StaySectionKey) => {
    setSection(key)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  if (state.kind === 'loading') {
    return (
      <Shell>
        <div className="mx-auto max-w-2xl space-y-4">
          <div className="h-56 rounded-[28px] skeleton-shimmer" />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-24 rounded-[20px] skeleton-shimmer" />
            <div className="h-24 rounded-[20px] skeleton-shimmer" />
          </div>
          <p className="mono-label inline-flex w-full items-center justify-center gap-2 pt-2">
            <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
            {tt('stay.loading', 'Abrindo sua estadia…')}
          </p>
        </div>
      </Shell>
    )
  }

  if (state.kind === 'error') {
    const msg =
      state.code === 'expired'
        ? tt('stay.err.expired', 'Este link expirou. Peça um novo à recepção.')
        : state.code === 'revoked'
          ? tt('stay.err.revoked', 'Este link foi substituído por um mais recente. Confira a última mensagem do hotel.')
          : state.code === 'invalid_token'
            ? tt('stay.err.invalid', 'Este link não é válido. Confira se abriu o link mais recente.')
            : state.code === 'rate_limited'
              ? tt('stay.err.rateLimited', 'Muitas tentativas seguidas. Aguarde um minuto.')
              : tt('stay.err.generic', 'Não foi possível abrir sua estadia. Tente de novo em um momento.')
    return (
      <Shell>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center">
            <span className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-status-alert-soft ring-1 ring-inset ring-status-alert-border">
              <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
            </span>
            <p className="kicker mb-2">{tt('stay.kicker', 'Sua estadia')}</p>
            <h1 className="font-display text-[28px] leading-tight text-ink-700">{tt('stay.err.title', 'Link indisponível.')}</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-400">{msg}</p>
            <p className="mono-label mt-5">{tt('stay.err.code', 'código')} · {state.code}</p>
          </div>
        </Reveal>
      </Shell>
    )
  }

  const d = state.data
  const firstName = d.guest.first_name
  const nightsLeft = d.reservation.remaining_nights
  const daysToArrival = Math.round(
    (new Date(`${d.reservation.check_in_date}T12:00:00`).getTime() - new Date(`${d.today}T12:00:00`).getTime()) / 86_400_000,
  )
  const phaseKicker =
    d.phase === 'pre_arrival'
      ? daysToArrival <= 0
        ? tt('stay.phase.arrivalToday', 'Chegada hoje')
        : daysToArrival === 1
          ? tt('stay.phase.arrivalTomorrow', 'Chegada amanhã')
          : `${tt('stay.phase.arrivalIn', 'Chegada em')} ${daysToArrival} ${tt('stay.days', 'dias')}`
      : d.phase === 'in_stay'
        ? d.reservation.room_number
          ? `${tt('stay.room', 'Quarto')} ${d.reservation.room_number}${d.reservation.room_type ? ` · ${d.reservation.room_type}` : ''}`
          : tt('stay.phase.inStay', 'Hospedado')
        : d.phase === 'post_stay'
          ? tt('stay.phase.postStay', 'Estadia encerrada')
          : tt('stay.phase.closed', 'Reserva encerrada')

  const badge =
    d.phase === 'in_stay'
      ? { cls: 'cc-badge-passive', label: tt('stay.badge.inStay', 'Hospedado') }
      : d.phase === 'pre_arrival'
        ? { cls: 'cc-badge-meta', label: tt('stay.badge.preArrival', 'Pré-chegada') }
        : { cls: 'cc-badge-meta', label: tt('stay.badge.closed', 'Encerrada') }

  return (
    <Shell hotelName={d.hotel.name} badge={badge}>
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Hero da estadia */}
        <Reveal>
          <section className="glass-strong liquid-edge rounded-[28px] p-6 sm:p-7" aria-labelledby="stay-hello">
            <p className="kicker mb-2">{phaseKicker}</p>
            <h1 id="stay-hello" className="font-display text-[34px] leading-[1.02] tracking-[-0.025em] text-ink-700 sm:text-[42px]">
              {firstName ? `${tt('stay.hello', 'Olá')}, ${firstName}.` : tt('stay.welcome', 'Bem-vindo.')}
            </h1>
            <p className="mt-2 text-sm text-ink-400">
              {d.phase === 'post_stay'
                ? `${tt('stay.thanks', 'Obrigado por ficar no')} ${d.hotel.name}.`
                : `${tt('stay.welcomeTo', 'Sua estadia no')} ${d.hotel.name}${d.hotel.location ? ` · ${d.hotel.location}` : ''}.`}
            </p>

            <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
              <div>
                <p className="mono-label">{tt('stay.checkIn', 'Entrada')}</p>
                <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">{formatDayMonth(d.reservation.check_in_date)}</p>
                <p className="mt-0.5 text-[11px] text-ink-400">{tt('stay.from', 'a partir das')} {d.hotel.check_in_time}</p>
              </div>
              <div className="flex flex-col items-center gap-1 text-ink-300">
                <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.08em] text-ink-400">
                  {d.reservation.nights} {d.reservation.nights === 1 ? tt('stay.night', 'noite') : tt('stay.nights', 'noites')}
                </span>
                <ArrowRight size={16} strokeWidth={1.5} />
              </div>
              <div className="text-right">
                <p className="mono-label">{tt('stay.checkOut', 'Saída')}</p>
                <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">{formatDayMonth(d.reservation.check_out_date)}</p>
                <p className="mt-0.5 text-[11px] text-ink-400">{tt('stay.until', 'até as')} {d.hotel.check_out_time}</p>
              </div>
            </div>

            {/* Atalhos */}
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <QuickTile
                icon={Wifi}
                label={tt('stay.quick.wifi', 'Wi-fi')}
                value={d.hotel.wifi_name ?? tt('stay.quick.atDesk', 'Na recepção')}
                onClick={() => go('stay')}
              />
              {d.phase === 'in_stay' ? (
                <QuickTile
                  icon={Receipt}
                  label={tt('stay.quick.balance', 'Saldo')}
                  value={brl(d.folio?.balance ?? 0)}
                  onClick={() => go('folio')}
                />
              ) : (
                <QuickTile
                  icon={BedDouble}
                  label={tt('stay.quick.room', 'Acomodação')}
                  value={d.reservation.room_type ?? tt('stay.quick.toAssign', 'A definir')}
                  onClick={() => go('stay')}
                />
              )}
              <QuickTile
                icon={Clock}
                label={d.phase === 'in_stay' ? tt('stay.quick.nightsLeft', 'Noites restantes') : tt('stay.quick.guests', 'Hóspedes')}
                value={
                  d.phase === 'in_stay'
                    ? String(nightsLeft)
                    : `${d.reservation.adults + d.reservation.children}`
                }
                onClick={() => go('stay')}
              />
              {d.phase === 'in_stay' ? (
                <QuickTile icon={UtensilsCrossed} label={tt('stay.quick.dining', 'Pedir ao quarto')} value={tt('stay.quick.menu', 'Cardápio')} onClick={() => go('dining')} />
              ) : d.offers.length > 0 ? (
                <QuickTile icon={Sparkles} label={tt('stay.quick.offers', 'Ofertas')} value={`${d.offers.length} ${tt('stay.quick.available', 'disponíveis')}`} onClick={() => go('offers')} />
              ) : (
                <QuickTile icon={Receipt} label={tt('stay.quick.code', 'Reserva')} value={d.reservation.code} onClick={() => go('stay')} />
              )}
            </div>
          </section>
        </Reveal>

        {d.payments.mode === 'demo' && (d.phase === 'in_stay' || d.phase === 'pre_arrival') ? (
          <p className="glass-subtle flex items-start gap-2 rounded-[16px] px-4 py-3 text-[12px] leading-relaxed text-ink-500">
            <Info size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400" />
            <span>
              <span className="font-medium text-ink-700">{tt('stay.demo.title', 'Modo demonstração')}</span>
              {' — '}
              {tt('stay.demo.body', 'pagamentos online são simulados e registrados. Conecte em Integrações.')}
            </span>
          </p>
        ) : null}

        <div key={section}>
          {section === 'stay' && <StaySection data={d} onGo={go} />}
          {section === 'folio' && <FolioSection data={d} onGo={go} />}
          {section === 'dining' && <DiningSection data={d} token={token} onDone={() => load(true)} />}
          {section === 'services' && <ServicesSection data={d} token={token} onDone={() => load(true)} />}
          {section === 'offers' && <OffersSection data={d} token={token} onDone={() => load(true)} />}
          {section === 'checkout' && <CheckoutSection data={d} token={token} onDone={() => load(true)} onGo={go} />}
        </div>
      </div>

      {/* Dock de navegação */}
      {sections.length > 1 ? (
        <nav
          aria-label={tt('stay.nav.label', 'Seções da estadia')}
          className="mh-dock fixed inset-x-3 bottom-3 z-30 mx-auto flex max-w-xl items-stretch justify-between gap-1 p-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))]"
        >
          {sections.map((s) => {
            const active = s.key === section
            const Icon = s.icon
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => go(s.key)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-[20px] px-1 py-2 text-[10.5px] transition-colors duration-200',
                  active ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                )}
              >
                <Icon size={18} strokeWidth={1.5} />
                <span className="truncate">{s.label}</span>
              </button>
            )
          })}
        </nav>
      ) : null}
    </Shell>
  )
}

function QuickTile({ icon: Icon, label, value, onClick }: { icon: typeof Home; label: string; value: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="glass-subtle flex min-w-0 flex-col items-start gap-1 rounded-[16px] px-3.5 py-3 text-left transition-colors duration-200 hover:bg-white/40"
    >
      <span className="flex items-center gap-1.5 text-ink-400">
        <Icon size={14} strokeWidth={1.5} />
        <span className="mono-label !text-[10px]">{label}</span>
      </span>
      <span className="w-full truncate font-display text-[16px] leading-tight text-ink-700">{value}</span>
    </button>
  )
}

function Shell({
  children,
  hotelName,
  badge,
}: {
  children: React.ReactNode
  hotelName?: string
  badge?: { cls: string; label: string }
}) {
  const { tt } = useTheme()
  return (
    <div className="relative min-h-screen pb-32">
      <header className="mh-topbar sticky top-0 z-20">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="mh-seal" style={{ width: 30, height: 30, fontSize: 15 }} aria-hidden>
              {(hotelName ?? 'H').trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="kicker !text-[10px]">{tt('stay.kicker', 'Sua estadia')}</p>
              <p className="truncate font-display text-[18px] leading-tight text-ink-700">{hotelName ?? ' '}</p>
            </div>
          </div>
          {badge ? <span className={badge.cls}>{badge.label}</span> : null}
        </div>
      </header>
      <main className="px-4 pt-6 sm:px-6">{children}</main>
      <p className="mono-label mx-auto mt-12 max-w-2xl px-4 text-center !text-[10px] text-ink-300">
        {tt('stay.footer', 'Portal do hóspede')} · Mobius Hotel
      </p>
    </div>
  )
}
