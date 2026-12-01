'use client'

/**
 * /manager/direct-booking — Motor de reservas direto (migration 116).
 *
 * Painel: receita sem comissão e comissão economizada (<CountUp>), funil de
 * conversão (visita → busca → seleção → hold → checkout → pago), origens
 * (Google Free Booking Links, Instagram, widget, e-mail…), reservas diretas
 * recentes com reenvio da confirmação. Configuração: publicar, slug, marca
 * (cor, logo, capa), pagamento (sinal/total, Pix/cartão), hold, taxa,
 * arrependimento (CDC), contato e termos; extras do checkout; distribuição
 * (link público, widget embutível, feeds do Google Hotel Center).
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import * as Icons from 'lucide-react'
import {
  BadgeCheck, Check, Copy, ExternalLink, Globe, Loader2, Plus, RefreshCw, Save, Search, Send, Tag, TrendingUp,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { formatBRL, formatDayMonth, onColor, sourceLabel } from '@/lib/booking/format'

type Settings = {
  property_id: string
  slug: string
  published: boolean
  headline: string | null
  about: string | null
  accent_color: string
  logo_url: string | null
  cover_url: string | null
  payment_mode: 'deposit' | 'full' | 'choice'
  deposit_pct: number
  payment_methods: ('pix' | 'card')[]
  hold_minutes: number
  payment_window_minutes: number
  max_rooms: number
  max_nights: number
  max_advance_days: number
  min_advance_hours: number
  service_fee_pct: number
  service_fee_label: string
  withdrawal_days: number
  terms_text: string | null
  contact_email: string | null
  contact_phone: string | null
  ota_commission_pct: number
  google_feed_enabled: boolean
  feed_token?: string
}

type Extra = {
  id: string
  code: string
  name: string
  description: string | null
  icon: string
  price: number
  pricing: 'per_stay' | 'per_night' | 'per_guest' | 'per_guest_night'
  max_qty: number
  only_meal_plans: string[] | null
  active: boolean
  display_order: number
}

type Overview = {
  ok: boolean
  role: string
  today: string
  days: number
  property: { id: string; name: string; location: string }
  suggested_slug: string
  settings: Settings | null
  extras: Extra[]
  catalog: { room_types: number; rooms: number; rate_plans: number; packages: number; rates_next_90: number }
  promo_codes: {
    id: string
    code: string
    name: string
    discount_type: 'percent' | 'fixed'
    discount_value: number
    valid_to: string | null
    max_uses: number | null
    current_uses: number
    direct_uses: number
    live: boolean
  }[]
  funnel: Record<'view' | 'search' | 'select' | 'hold' | 'checkout' | 'paid', number>
  kpis: {
    bookings: number
    confirmed: number
    pending: number
    pending_amount: number
    cancelled: number
    expired: number
    revenue: number
    commission_saved: number
    ota_commission_pct: number
    room_nights: number
    avg_value: number
    collected: number
    needs_refund: number
  }
  by_source: { source: string; bookings: number; revenue: number }[]
  daily: { day: string; bookings: number; revenue: number }[]
  recent: {
    id: string
    code: string
    status: 'pending_payment' | 'confirmed' | 'cancelled' | 'expired'
    guest_name: string
    check_in: string
    check_out: string
    nights: number
    rooms_count: number
    total: number
    amount_paid: number
    payment_option: 'deposit' | 'full'
    payment_method: 'pix' | 'card'
    source: string
    utm_campaign: string | null
    promo: string | null
    needs_refund: boolean
    created_at: string
    primary_reservation_id: string | null
  }[]
  integration: { provider: string; status: string; mode: string; partner_key: string | null; hotel_id: string | null } | null
}

type TT = (key: string, fallback: string) => string

/** Substitui {chave} no texto traduzido. */
function fill(text: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), text)
}

function funnelSteps(tt: TT): { key: keyof Overview['funnel']; label: string }[] {
  return [
    { key: 'view', label: tt('directBooking.step.view', 'Visitas') },
    { key: 'search', label: tt('directBooking.step.search', 'Buscas') },
    { key: 'select', label: tt('directBooking.step.select', 'Seleção de tarifa') },
    { key: 'hold', label: tt('directBooking.step.hold', 'Quartos segurados') },
    { key: 'checkout', label: tt('directBooking.step.checkout', 'Checkout concluído') },
    { key: 'paid', label: tt('directBooking.step.paid', 'Pagas') },
  ]
}

function statusMap(tt: TT): Record<Overview['recent'][number]['status'], { label: string; cls: string }> {
  return {
    confirmed: { label: tt('directBooking.status.confirmed', 'Confirmada'), cls: 'bg-status-ready-soft text-status-ready-text' },
    pending_payment: { label: tt('directBooking.status.pending', 'Aguardando pagamento'), cls: 'bg-status-attention-soft text-status-attention-text' },
    cancelled: { label: tt('directBooking.status.cancelled', 'Cancelada'), cls: 'bg-bone-100 text-ink-500 dark:bg-bone-100/10' },
    expired: { label: tt('directBooking.status.expired', 'Expirada'), cls: 'bg-bone-100 text-ink-400 dark:bg-bone-100/10' },
  }
}

function pricingLabels(tt: TT): Record<Extra['pricing'], string> {
  return {
    per_stay: tt('directBooking.pricing.perStay', 'por estadia'),
    per_night: tt('directBooking.pricing.perNight', 'por noite'),
    per_guest: tt('directBooking.pricing.perGuest', 'por hóspede'),
    per_guest_night: tt('directBooking.pricing.perGuestNight', 'por hóspede/noite'),
  }
}

function ExtraIcon({ name }: { name: string }) {
  const Cmp = (Icons as unknown as Record<string, Icons.LucideIcon>)[name] ?? Icons.Sparkles
  return <Cmp size={16} strokeWidth={1.5} />
}

function origin() {
  return typeof window === 'undefined' ? '' : window.location.origin
}

async function copy(text: string, label: string, tt: TT) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(fill(tt('directBooking.copy.done', '{label} copiado.'), { label }))
  } catch {
    toast.error(tt('directBooking.copy.failed', 'Não foi possível copiar.'))
  }
}

export default function DirectBookingPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { tt } = useTheme()
  // tt muda de identidade a cada render do ThemeProvider: ref evita recarregar em loop.
  const ttRef = useRef(tt)
  ttRef.current = tt

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Overview | null>(null)
  const [form, setForm] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)
  const [extraForm, setExtraForm] = useState<Partial<Extra> | null>(null)
  const [savingExtra, setSavingExtra] = useState(false)
  const [resending, setResending] = useState<string | null>(null)
  const [days, setDays] = useState(30)
  const [embedMode, setEmbedMode] = useState<'bar' | 'calendar' | 'button'>('bar')

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('direct_booking_overview', { p_property_id: propertyId, p_days: days })
      if (!error && r) {
        const ov = r as Overview
        const tt = ttRef.current
        setData(ov)
        setForm(
          ov.settings ?? {
            property_id: propertyId,
            slug: ov.suggested_slug,
            published: false,
            headline: null,
            about: null,
            accent_color: '#BF5216',
            logo_url: null,
            cover_url: null,
            payment_mode: 'choice',
            deposit_pct: 30,
            payment_methods: ['pix', 'card'],
            hold_minutes: 15,
            payment_window_minutes: 60,
            max_rooms: 4,
            max_nights: 30,
            max_advance_days: 365,
            min_advance_hours: 2,
            service_fee_pct: 0,
            service_fee_label: tt('directBooking.defaults.feeLabel', 'Taxa de serviço'),
            withdrawal_days: 7,
            terms_text: null,
            contact_email: null,
            contact_phone: null,
            ota_commission_pct: 15,
            google_feed_enabled: false,
          },
        )
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, days])

  usePageBootstrap(load, setLoading)

  const canEdit = data?.role === 'owner' || data?.role === 'manager'
  const settings = data?.settings
  const publicUrl = settings ? `${origin()}/book/${settings.slug}` : ''
  const feedBase = settings ? `${origin()}/api/feeds/google/${settings.slug}` : ''
  const feedKey = settings?.feed_token ?? ''

  const snippet = useMemo(() => {
    if (!settings) return ''
    return `<div data-mobius-book="${settings.slug}" data-mode="${embedMode}"${embedMode === 'button' ? ` data-label="${tt('directBooking.embed.buttonLabel', 'Reservar')}"` : ''}></div>\n<script async src="${origin()}/mobius-book.js"></script>`
  }, [settings, embedMode, tt])

  const fblExample = useMemo(() => {
    if (!settings || !data) return ''
    const d = new Date(`${data.today}T12:00:00`)
    d.setDate(d.getDate() + 14)
    const ci = d.toISOString().slice(0, 10)
    return `${publicUrl}?checkin=${ci}&nights=2&adults=2&utm_source=google&utm_medium=free_booking_link&utm_campaign=hotel_center`
  }, [settings, data, publicUrl])

  const save = async (patch?: Partial<Settings>) => {
    if (!propertyId || !form) return
    setSaving(true)
    const body = patch ?? {
      slug: form.slug,
      published: form.published,
      headline: form.headline ?? '',
      about: form.about ?? '',
      accent_color: form.accent_color,
      logo_url: form.logo_url ?? '',
      cover_url: form.cover_url ?? '',
      payment_mode: form.payment_mode,
      deposit_pct: Number(form.deposit_pct),
      payment_methods: form.payment_methods,
      hold_minutes: Number(form.hold_minutes),
      payment_window_minutes: Number(form.payment_window_minutes),
      max_rooms: Number(form.max_rooms),
      max_nights: Number(form.max_nights),
      max_advance_days: Number(form.max_advance_days),
      min_advance_hours: Number(form.min_advance_hours),
      service_fee_pct: Number(form.service_fee_pct),
      service_fee_label: form.service_fee_label,
      withdrawal_days: Number(form.withdrawal_days),
      terms_text: form.terms_text ?? '',
      contact_email: form.contact_email ?? '',
      contact_phone: form.contact_phone ?? '',
      ota_commission_pct: Number(form.ota_commission_pct),
      google_feed_enabled: form.google_feed_enabled,
    }
    try {
      const { data: r, error } = await supabase.rpc('booking_engine_save', { p_property_id: propertyId, p_patch: body })
      const res = r as { ok: boolean; error?: string } | null
      if (error || !res?.ok) {
        const msg =
          res?.error === 'slug_taken'
            ? tt('directBooking.err.slugTaken', 'Esse endereço já está em uso. Escolha outro.')
            : res?.error === 'slug_invalid'
              ? tt('directBooking.err.slugInvalid', 'Endereço inválido: use letras minúsculas, números e hífen.')
              : res?.error === 'invalid_value'
                ? tt('directBooking.err.invalidValue', 'Algum valor está fora do permitido. Confira percentuais e prazos.')
                : tt('directBooking.err.save', 'Não foi possível salvar. Tente de novo em um momento.')
        toast.error(msg)
        return
      }
      toast.success(
        patch && 'published' in patch
          ? patch.published
            ? tt('directBooking.toast.published', 'Motor publicado.')
            : tt('directBooking.toast.unpublished', 'Motor despublicado.')
          : tt('directBooking.toast.saved', 'Configuração salva.'),
      )
      await load()
    } finally {
      setSaving(false)
    }
  }

  const saveExtra = async () => {
    if (!propertyId || !extraForm) return
    if (!extraForm.name?.trim() || !(Number(extraForm.price) >= 0)) {
      toast.error(tt('directBooking.extra.errRequired', 'Informe nome e preço.'))
      return
    }
    setSavingExtra(true)
    try {
      const { data: r, error } = await supabase.rpc('booking_engine_extra_save', {
        p_property_id: propertyId,
        p_extra: { ...extraForm, price: Number(extraForm.price), max_qty: Number(extraForm.max_qty ?? 1) },
      })
      const res = r as { ok: boolean; error?: string } | null
      if (error || !res?.ok) {
        toast.error(
          res?.error === 'code_taken'
            ? tt('directBooking.extra.errCodeTaken', 'Já existe um extra com esse código.')
            : tt('directBooking.extra.errSave', 'Não foi possível salvar o extra.'),
        )
        return
      }
      toast.success(tt('directBooking.extra.saved', 'Extra salvo.'))
      setExtraForm(null)
      await load()
    } finally {
      setSavingExtra(false)
    }
  }

  const toggleExtra = async (x: Extra) => {
    if (!propertyId) return
    const { data: r } = await supabase.rpc('booking_engine_extra_save', {
      p_property_id: propertyId,
      p_extra: { id: x.id, active: !x.active },
    })
    if ((r as { ok?: boolean } | null)?.ok) {
      toast.success(x.active ? tt('directBooking.extra.hidden', 'Extra ocultado do motor.') : tt('directBooking.extra.shown', 'Extra visível no motor.'))
      await load()
    } else toast.error(tt('directBooking.extra.errToggle', 'Não foi possível alterar o extra.'))
  }

  const rotate = async () => {
    if (!propertyId) return
    const { data: r } = await supabase.rpc('booking_engine_rotate_feed_token', { p_property_id: propertyId })
    if ((r as { ok?: boolean } | null)?.ok) {
      toast.success(tt('directBooking.feed.rotated', 'Chave dos feeds trocada. Atualize as URLs no Hotel Center.'))
      await load()
    } else toast.error(tt('directBooking.feed.errRotate', 'Não foi possível trocar a chave.'))
  }

  const resend = async (id: string) => {
    setResending(id)
    try {
      const res = await fetch('/api/book/admin/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_id: id }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; simulated?: boolean; error?: string }
      if (json.ok)
        toast.success(
          json.simulated
            ? tt('directBooking.resend.simulated', 'Mensagem registrada (modo demonstração).')
            : tt('directBooking.resend.done', 'Mensagem reenviada ao hóspede.'),
        )
      else toast.error(tt('directBooking.resend.failed', 'Não foi possível reenviar. Confira a mensageria em Integrações.'))
    } finally {
      setResending(null)
    }
  }

  const STEPS = funnelSteps(tt)
  const STATUS = statusMap(tt)
  const PRICING_LABEL = pricingLabels(tt)
  const k = data?.kpis
  const funnelMax = Math.max(1, data?.funnel.view ?? 0)
  const conversion = data && data.funnel.view > 0 ? (data.funnel.paid / data.funnel.view) * 100 : 0
  const sourceMax = Math.max(1, ...(data?.by_source.map((s) => s.revenue) ?? [0]))

  return (
    <>
      <Header title={tt('nav.directBooking', 'Motor de reservas')} />
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 md:px-8 md:py-10">
        <Reveal>
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="kicker mb-2">{tt('directBooking.kicker', 'Venda direta')}</p>
              <h1 className="font-display text-[34px] leading-none tracking-[-0.025em] text-ink-700 md:text-[44px]">
                {tt('directBooking.title', 'Motor de reservas')}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('directBooking.lead', 'Reservas no site do hotel, sem comissão de OTA. Pagamento, confirmação e gestão pelo hóspede.')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {settings && (
                <a href={publicUrl} target="_blank" rel="noopener noreferrer" className="cc-btn-secondary">
                  <ExternalLink size={15} strokeWidth={1.5} />
                  {settings.published ? tt('directBooking.open', 'Abrir motor') : tt('directBooking.preview', 'Pré-visualizar')}
                </a>
              )}
              {canEdit && form && (
                <button
                  type="button"
                  onClick={() => save({ published: !(settings?.published ?? false), slug: form.slug })}
                  disabled={saving}
                  className={settings?.published ? 'cc-btn-secondary' : 'cc-btn-primary'}
                >
                  {saving ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <Globe size={15} strokeWidth={1.5} />}
                  {settings?.published ? tt('directBooking.unpublish', 'Despublicar') : tt('directBooking.publish', 'Publicar motor')}
                </button>
              )}
            </div>
          </div>
        </Reveal>

        {loading && !data ? (
          <div className="grid gap-4 md:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />
            ))}
          </div>
        ) : !data || !k ? (
          <div className="card-luxury">
            <EmptyState title={tt('directBooking.unavailable', 'Painel indisponível.')} meta={tt('directBooking.unavailableMeta', 'código · E-116 · motor')} />
          </div>
        ) : (
          <>
            {/* KPIs */}
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi
                label={tt('directBooking.kpi.revenue', 'Receita direta')}
                value={<CountUp value={k.revenue} format={(n) => formatBRL(Math.round(n), 0)} />}
                meta={fill(tt('directBooking.kpi.revenueMeta', '{n} confirmadas · {d} dias'), { n: k.confirmed, d: data.days })}
                accent
              />
              <Kpi
                label={tt('directBooking.kpi.saved', 'Comissão economizada')}
                value={<CountUp value={k.commission_saved} format={(n) => formatBRL(Math.round(n), 0)} />}
                meta={fill(tt('directBooking.kpi.savedMeta', 'vs. OTA a {pct}%'), { pct: Number(k.ota_commission_pct) })}
              />
              <Kpi
                label={tt('directBooking.kpi.conversion', 'Conversão')}
                value={<CountUp value={conversion} format={(n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`} />}
                meta={fill(tt('directBooking.kpi.conversionMeta', '{paid} pagas de {views} visitas'), { paid: data.funnel.paid, views: data.funnel.view })}
              />
              <Kpi
                label={tt('directBooking.kpi.avg', 'Ticket médio')}
                value={<CountUp value={k.avg_value} format={(n) => formatBRL(Math.round(n), 0)} />}
                meta={fill(tt('directBooking.kpi.avgMeta', '{nights} diárias · {pending} aguardando'), { nights: k.room_nights, pending: k.pending })}
              />
            </section>

            <div className="flex flex-wrap items-center gap-2">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={cn('rounded-full px-3 py-1 text-xs transition-colors duration-mh-fast', days === d ? 'bg-ink-700 text-bone-50' : 'text-ink-500 hover:bg-ink-700/5')}
                >
                  {fill(tt('directBooking.days', '{d} dias'), { d })}
                </button>
              ))}
              <button type="button" onClick={() => void load()} className="cc-btn-ghost !px-2 !py-1 !text-xs" aria-label={tt('directBooking.refresh', 'Atualizar')}>
                <RefreshCw size={13} strokeWidth={1.5} />
              </button>
              {k.needs_refund > 0 && (
                <span className="rounded-full bg-status-alert-soft px-3 py-1 text-xs text-status-alert-text">
                  {k.needs_refund} {k.needs_refund === 1 ? tt('directBooking.refund.one', 'estorno pendente') : tt('directBooking.refund.many', 'estornos pendentes')} ·{' '}
                  <Link href="/manager/payments" className="underline">{tt('directBooking.refund.link', 'Pagamentos')}</Link>
                </span>
              )}
            </div>

            <section className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
              {/* Funil */}
              <div className="card-luxury p-5 sm:p-6">
                <p className="kicker mb-1">{tt('directBooking.funnel.kicker', 'Funil')}</p>
                <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.funnel.title', 'Da visita ao pagamento.')}</h2>
                <ol className="mt-5 space-y-3">
                  {STEPS.map((s, i) => {
                    const v = data.funnel[s.key]
                    const prev = i === 0 ? null : data.funnel[STEPS[i - 1].key]
                    const rate = prev ? (v / Math.max(1, prev)) * 100 : null
                    return (
                      <li key={s.key}>
                        <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                          <span className="text-ink-600">{s.label}</span>
                          <span className="tabular-nums text-ink-700">
                            {v.toLocaleString('pt-BR')}
                            {rate != null && <span className="mono-label ml-2">{rate.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</span>}
                          </span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-ink-700/5 dark:bg-bone-100/10" aria-hidden>
                          <div
                            className="h-full rounded-full bg-sage-500 transition-[width] duration-mh-base"
                            style={{ width: `${Math.max(v > 0 ? 2 : 0, (v / funnelMax) * 100)}%`, opacity: 0.35 + 0.65 * ((STEPS.length - i) / STEPS.length) }}
                          />
                        </div>
                      </li>
                    )
                  })}
                </ol>
                <p className="mono-label mt-4">{fill(tt('directBooking.funnel.meta', 'sessões únicas por etapa · últimos {d} dias'), { d: data.days })}</p>
              </div>

              {/* Origens */}
              <div className="card-luxury p-5 sm:p-6">
                <p className="kicker mb-1">{tt('directBooking.source.kicker', 'Origem')}</p>
                <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.source.title', 'De onde vêm as reservas.')}</h2>
                {data.by_source.length === 0 ? (
                  <p className="mt-6 text-sm text-ink-400">{tt('directBooking.source.empty', 'Sem reservas confirmadas no período.')}</p>
                ) : (
                  <ul className="mt-5 space-y-3">
                    {data.by_source.map((s) => (
                      <li key={s.source}>
                        <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                          <span className="text-ink-600">{sourceLabel(s.source)}</span>
                          <span className="tabular-nums text-ink-700">
                            {formatBRL(s.revenue, 0)} <span className="mono-label ml-1">{s.bookings}</span>
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-ink-700/5 dark:bg-bone-100/10" aria-hidden>
                          <div className="h-full rounded-full bg-clay-400/80" style={{ width: `${(s.revenue / sourceMax) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mono-label mt-4">{tt('directBooking.source.meta', 'UTM e referência gravadas em cada reserva')}</p>
              </div>
            </section>

            {/* Reservas recentes */}
            <section className="card-luxury overflow-hidden">
              <div className="flex flex-wrap items-end justify-between gap-3 p-5 sm:p-6">
                <div>
                  <p className="kicker mb-1">{tt('directBooking.recent.kicker', 'Reservas diretas')}</p>
                  <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.recent.title', 'Mais recentes.')}</h2>
                </div>
                <Link href="/manager/reservations" className="cc-btn-ghost !px-3 !py-1.5 !text-xs">
                  {tt('directBooking.recent.all', 'Todas as reservas')}
                </Link>
              </div>
              {data.recent.length === 0 ? (
                <EmptyState
                  title={tt('directBooking.recent.emptyTitle', 'Nenhuma reserva direta ainda.')}
                  description={tt('directBooking.recent.emptyDesc', 'Publique o motor e compartilhe o link no Instagram, no Google e no site.')}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="border-y border-bone-200 text-left">
                        <th className="mono-label px-5 py-2.5 font-normal">{tt('directBooking.col.code', 'Código')}</th>
                        <th className="mono-label px-3 py-2.5 font-normal">{tt('directBooking.col.guest', 'Hóspede')}</th>
                        <th className="mono-label px-3 py-2.5 font-normal">{tt('directBooking.col.stay', 'Estadia')}</th>
                        <th className="mono-label px-3 py-2.5 font-normal">{tt('directBooking.col.source', 'Origem')}</th>
                        <th className="mono-label px-3 py-2.5 text-right font-normal">{tt('directBooking.col.total', 'Total')}</th>
                        <th className="mono-label px-3 py-2.5 font-normal">{tt('directBooking.col.status', 'Situação')}</th>
                        <th className="px-5 py-2.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent.map((r) => (
                        <tr key={r.id} className="border-b border-bone-200/70 last:border-0">
                          <td className="px-5 py-3 font-mono text-[13px] text-ink-700">
                            {r.primary_reservation_id ? (
                              <Link href={`/manager/reservations/${r.primary_reservation_id}`} className="hover:underline">
                                {r.code}
                              </Link>
                            ) : (
                              r.code
                            )}
                          </td>
                          <td className="px-3 py-3 text-ink-700">{r.guest_name}</td>
                          <td className="px-3 py-3 text-ink-500">
                            {formatDayMonth(r.check_in)} → {formatDayMonth(r.check_out)}
                            <span className="mono-label ml-2">
                              {fill(tt('directBooking.recent.nightsShort', '{n}n'), { n: r.nights })}
                              {r.rooms_count > 1 ? ` · ${fill(tt('directBooking.recent.roomsShort', '{n}q'), { n: r.rooms_count })}` : ''}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-ink-500">
                            {sourceLabel(r.source)}
                            {r.promo && <span className="cc-badge-meta ml-2"><Tag size={11} strokeWidth={1.5} />{r.promo}</span>}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-ink-700">
                            {formatBRL(r.total)}
                            {r.payment_option === 'deposit' && r.status === 'confirmed' && (
                              <span className="block text-[11px] text-ink-400">{fill(tt('directBooking.recent.deposit', 'sinal {v}'), { v: formatBRL(r.amount_paid, 0) })}</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium', STATUS[r.status].cls)}>
                              {STATUS[r.status].label}
                            </span>
                            {r.needs_refund && <span className="ml-1 text-[11px] text-status-alert-text">{tt('directBooking.recent.refund', 'estorno')}</span>}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => resend(r.id)}
                              disabled={resending === r.id}
                              className="cc-btn-ghost !px-2 !py-1 !text-xs"
                              title={tt('directBooking.recent.resendTitle', 'Reenviar mensagem ao hóspede')}
                            >
                              {resending === r.id ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Send size={13} strokeWidth={1.5} />}
                              {tt('directBooking.recent.resend', 'Reenviar')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Distribuição */}
            <section className="grid gap-4 lg:grid-cols-2">
              <div className="card-luxury space-y-4 p-5 sm:p-6">
                <div>
                  <p className="kicker mb-1">{tt('directBooking.site.kicker', 'Site do hotel')}</p>
                  <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.site.title', 'Link e widget.')}</h2>
                </div>
                {settings ? (
                  <>
                    <CopyRow label={tt('directBooking.site.publicLink', 'Link público')} value={publicUrl} />
                    <div>
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        {(['bar', 'calendar', 'button'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setEmbedMode(m)}
                            className={cn('rounded-full px-3 py-1 text-xs', embedMode === m ? 'bg-ink-700 text-bone-50' : 'text-ink-500 hover:bg-ink-700/5')}
                          >
                            {m === 'bar'
                              ? tt('directBooking.embed.bar', 'Barra de busca')
                              : m === 'calendar'
                                ? tt('directBooking.embed.calendar', 'Calendário')
                                : tt('directBooking.embed.button', 'Botão')}
                          </button>
                        ))}
                      </div>
                      <pre className="overflow-x-auto rounded-[14px] bg-ink-700 p-3 font-mono text-[11px] leading-relaxed text-bone-100">{snippet}</pre>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => copy(snippet, tt('directBooking.embed.snippet', 'Snippet'), tt)} className="cc-btn-secondary !py-1.5 !text-xs">
                          <Copy size={13} strokeWidth={1.5} /> {tt('directBooking.embed.copy', 'Copiar snippet')}
                        </button>
                        {embedMode !== 'button' && (
                          <a href={`/book/${settings.slug}/embed?mode=${embedMode}&target=_blank`} target="_blank" rel="noopener noreferrer" className="cc-btn-ghost !py-1.5 !text-xs">
                            <ExternalLink size={13} strokeWidth={1.5} /> {tt('directBooking.embed.view', 'Ver widget')}
                          </a>
                        )}
                      </div>
                      <p className="mt-2 text-[12px] text-ink-400">
                        {tt('directBooking.embed.note', 'Reservas vindas do widget entram com origem “Widget no site” (utm_medium=widget e domínio do site).')}
                      </p>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-ink-400">{tt('directBooking.site.saveFirst', 'Salve a configuração para gerar o link.')}</p>
                )}
              </div>

              <div className="card-luxury space-y-4 p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="kicker mb-1">{tt('directBooking.meta.kicker', 'Metabuscadores')}</p>
                    <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.meta.title', 'Google Hotel Center.')}</h2>
                  </div>
                  <span className="mono-label">
                    {data.integration
                      ? data.integration.status === 'connected'
                        ? tt('directBooking.meta.connected', 'conectado')
                        : data.integration.status === 'pending'
                          ? tt('directBooking.meta.pending', 'aguardando verificação')
                          : data.integration.status
                      : tt('directBooking.meta.notConnected', 'não conectado')}
                  </span>
                </div>
                {settings?.google_feed_enabled && feedKey ? (
                  <>
                    <CopyRow label={tt('directBooking.meta.hotelList', 'Lista de hotéis (Hotel List)')} value={`${feedBase}/hotel-list?key=${feedKey}`} />
                    <CopyRow label={tt('directBooking.meta.prices', 'Preços e disponibilidade (Transaction)')} value={`${feedBase}/prices?key=${feedKey}&days=90&nights=3`} />
                    <CopyRow label={tt('directBooking.meta.query', 'Pull / Live query (POST)')} value={`${feedBase}/query?key=${feedKey}`} />
                    <CopyRow label={tt('directBooking.meta.landing', 'Landing pages (Point of Sale)')} value={`${feedBase}/landing-pages?key=${feedKey}`} />
                    <CopyRow label={tt('directBooking.meta.fbl', 'Free Booking Link · exemplo')} value={fblExample} />
                    {canEdit && (
                      <button type="button" onClick={rotate} className="cc-btn-ghost !px-2 !py-1 !text-xs">
                        <RefreshCw size={13} strokeWidth={1.5} /> {tt('directBooking.meta.rotate', 'Trocar chave dos feeds')}
                      </button>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-ink-400">
                    {tt('directBooking.meta.off', 'Ligue o feed do Google na configuração abaixo. Partner key e ID do hotel ficam em')}{' '}
                    <Link href="/manager/integrations" className="underline">{tt('directBooking.meta.integrations', 'Integrações')}</Link>.
                  </p>
                )}
              </div>
            </section>

            {/* Configuração */}
            {form && (
              <section className="card-luxury p-5 sm:p-6">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="kicker mb-1">{tt('directBooking.config.kicker', 'Configuração')}</p>
                    <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.config.title', 'Marca, pagamento e políticas.')}</h2>
                  </div>
                  <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs', settings?.published ? 'bg-status-ready-soft text-status-ready-text' : 'bg-bone-100 text-ink-500 dark:bg-bone-100/10')}>
                    {settings?.published ? <BadgeCheck size={13} strokeWidth={1.5} /> : <Search size={13} strokeWidth={1.5} />}
                    {settings?.published ? tt('directBooking.config.published', 'Publicado') : tt('directBooking.config.unpublished', 'Não publicado')}
                  </span>
                </div>
                <fieldset disabled={!canEdit} className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <Field label={tt('directBooking.field.slug', 'Endereço público (/book/…)')}>
                    <input className="cc-input font-mono" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} />
                  </Field>
                  <Field label={tt('directBooking.field.accent', 'Cor de destaque')}>
                    <div className="flex items-center gap-2">
                      <input type="color" className="h-10 w-12 cursor-pointer rounded-[10px] border border-bone-200 bg-transparent" value={form.accent_color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} />
                      <input className="cc-input font-mono uppercase" value={form.accent_color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} />
                      <span className="inline-flex h-10 shrink-0 items-center rounded-full px-3 text-xs" style={{ background: form.accent_color, color: onColor(form.accent_color) }}>
                        {tt('directBooking.embed.buttonLabel', 'Reservar')}
                      </span>
                    </div>
                  </Field>
                  <Field label={tt('directBooking.field.headline', 'Chamada do hero')}>
                    <input className="cc-input" maxLength={140} value={form.headline ?? ''} onChange={(e) => setForm({ ...form, headline: e.target.value })} />
                  </Field>
                  <Field label={tt('directBooking.field.logo', 'Logo (URL https)')}>
                    <input className="cc-input" value={form.logo_url ?? ''} onChange={(e) => setForm({ ...form, logo_url: e.target.value })} />
                  </Field>
                  <Field label={tt('directBooking.field.cover', 'Foto de capa (URL https)')}>
                    <input className="cc-input" value={form.cover_url ?? ''} onChange={(e) => setForm({ ...form, cover_url: e.target.value })} />
                  </Field>
                  <Field label={tt('directBooking.field.phone', 'Contato · telefone / WhatsApp')}>
                    <input className="cc-input" value={form.contact_phone ?? ''} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
                  </Field>
                  <Field label={tt('directBooking.field.email', 'Contato · e-mail')} className="lg:col-span-1">
                    <input className="cc-input" type="email" value={form.contact_email ?? ''} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} />
                  </Field>
                  <Field label={tt('directBooking.field.about', 'Sobre o hotel')} className="md:col-span-2">
                    <textarea className="cc-input min-h-[72px]" maxLength={1200} value={form.about ?? ''} onChange={(e) => setForm({ ...form, about: e.target.value })} />
                  </Field>

                  <Field label={tt('directBooking.field.paymentMode', 'Pagamento na reserva')}>
                    <select className="cc-input" value={form.payment_mode} onChange={(e) => setForm({ ...form, payment_mode: e.target.value as Settings['payment_mode'] })}>
                      <option value="choice">{tt('directBooking.paymentMode.choice', 'Hóspede escolhe (sinal ou total)')}</option>
                      <option value="deposit">{tt('directBooking.paymentMode.deposit', 'Só sinal')}</option>
                      <option value="full">{tt('directBooking.paymentMode.full', 'Só total')}</option>
                    </select>
                  </Field>
                  <Field label={tt('directBooking.field.depositPct', 'Sinal (%)')}>
                    <input className="cc-input" type="number" min={10} max={100} value={form.deposit_pct} onChange={(e) => setForm({ ...form, deposit_pct: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.methods', 'Formas de pagamento')}>
                    <div className="flex h-10 items-center gap-4">
                      {(['pix', 'card'] as const).map((m) => (
                        <label key={m} className="inline-flex items-center gap-2 text-sm text-ink-700">
                          <input
                            type="checkbox"
                            checked={form.payment_methods.includes(m)}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                payment_methods: e.target.checked ? [...form.payment_methods, m] : form.payment_methods.filter((x) => x !== m),
                              })
                            }
                          />
                          {m === 'pix' ? 'Pix' : tt('directBooking.method.card', 'Cartão')}
                        </label>
                      ))}
                    </div>
                  </Field>
                  <Field label={tt('directBooking.field.hold', 'Hold do carrinho (min)')}>
                    <input className="cc-input" type="number" min={5} max={30} value={form.hold_minutes} onChange={(e) => setForm({ ...form, hold_minutes: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.paymentWindow', 'Prazo para pagar (min)')}>
                    <input className="cc-input" type="number" min={15} max={1440} value={form.payment_window_minutes} onChange={(e) => setForm({ ...form, payment_window_minutes: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.minAdvance', 'Antecedência mínima (h)')}>
                    <input className="cc-input" type="number" min={0} max={72} value={form.min_advance_hours} onChange={(e) => setForm({ ...form, min_advance_hours: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.feePct', 'Taxa sobre a estadia (%)')}>
                    <input className="cc-input" type="number" min={0} max={20} step="0.5" value={form.service_fee_pct} onChange={(e) => setForm({ ...form, service_fee_pct: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.feeLabel', 'Nome da taxa')}>
                    <input className="cc-input" maxLength={40} value={form.service_fee_label} onChange={(e) => setForm({ ...form, service_fee_label: e.target.value })} />
                  </Field>
                  <Field label={tt('directBooking.field.withdrawal', 'Arrependimento sem custo (dias)')}>
                    <input className="cc-input" type="number" min={0} max={30} value={form.withdrawal_days} onChange={(e) => setForm({ ...form, withdrawal_days: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.maxRooms', 'Quartos por reserva')}>
                    <input className="cc-input" type="number" min={1} max={8} value={form.max_rooms} onChange={(e) => setForm({ ...form, max_rooms: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.maxNights', 'Estadia máxima (noites)')}>
                    <input className="cc-input" type="number" min={1} max={60} value={form.max_nights} onChange={(e) => setForm({ ...form, max_nights: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.otaPct', 'Comissão média das OTAs (%)')}>
                    <input className="cc-input" type="number" min={0} max={40} value={form.ota_commission_pct} onChange={(e) => setForm({ ...form, ota_commission_pct: Number(e.target.value) })} />
                  </Field>
                  <Field label={tt('directBooking.field.terms', 'Condições da reserva (exibidas no checkout)')} className="md:col-span-2 lg:col-span-3">
                    <textarea className="cc-input min-h-[72px]" maxLength={4000} value={form.terms_text ?? ''} onChange={(e) => setForm({ ...form, terms_text: e.target.value })} />
                  </Field>
                  <label className="inline-flex items-center gap-2 text-sm text-ink-700 md:col-span-2">
                    <input type="checkbox" checked={form.google_feed_enabled} onChange={(e) => setForm({ ...form, google_feed_enabled: e.target.checked })} />
                    {tt('directBooking.field.googleFeed', 'Publicar feeds do Google Hotel Center (Free Booking Links)')}
                  </label>
                </fieldset>
                {canEdit && (
                  <div className="mt-5 flex justify-end">
                    <button type="button" onClick={() => save()} disabled={saving} className="cc-btn-primary">
                      {saving ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <Save size={15} strokeWidth={1.5} />}
                      {tt('directBooking.config.save', 'Salvar configuração')}
                    </button>
                  </div>
                )}
                <p className="mono-label mt-4">
                  {fill(
                    tt(
                      'directBooking.config.catalog',
                      'catálogo · {types} tipos · {rooms} quartos · {plans} planos · {packages} pacotes · {days} dias com tarifa nos próximos 90',
                    ),
                    {
                      types: data.catalog.room_types,
                      rooms: data.catalog.rooms,
                      plans: data.catalog.rate_plans,
                      packages: data.catalog.packages,
                      days: data.catalog.rates_next_90,
                    },
                  )}{' '}
                  ·{' '}
                  <Link href="/manager/rates" className="underline">{tt('directBooking.config.rates', 'Tarifas')}</Link>
                </p>
              </section>
            )}

            {/* Extras + promoções */}
            <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
              <div className="card-luxury p-5 sm:p-6">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="kicker mb-1">{tt('directBooking.extras.kicker', 'Extras no checkout')}</p>
                    <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.extras.title', 'Upsell na reserva.')}</h2>
                  </div>
                  {canEdit && (
                    <button type="button" onClick={() => setExtraForm({ pricing: 'per_stay', max_qty: 1, icon: 'Sparkles', active: true })} className="cc-btn-secondary !py-1.5 !text-xs">
                      <Plus size={13} strokeWidth={1.5} /> {tt('directBooking.extras.new', 'Novo extra')}
                    </button>
                  )}
                </div>
                {data.extras.length === 0 ? (
                  <p className="mt-5 text-sm text-ink-400">{tt('directBooking.extras.empty', 'Nenhum extra. Café avulso, estacionamento e transfer costumam converter bem.')}</p>
                ) : (
                  <ul className="mt-4 divide-y divide-bone-200/70">
                    {data.extras.map((x) => (
                      <li key={x.id} className={cn('flex items-center justify-between gap-3 py-3', !x.active && 'opacity-55')}>
                        <span className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bone-100 text-sage-600 dark:bg-bone-100/10">
                            <ExtraIcon name={x.icon} />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-sm text-ink-700">{x.name}</span>
                            <span className="block text-[12px] text-ink-400">
                              {formatBRL(x.price)} · {PRICING_LABEL[x.pricing]}
                              {x.only_meal_plans?.includes('ep') ? ` · ${tt('directBooking.extras.onlyEp', 'só tarifas sem café')}` : ''}
                            </span>
                          </span>
                        </span>
                        {canEdit && (
                          <span className="flex shrink-0 gap-1">
                            <button type="button" onClick={() => setExtraForm(x)} className="cc-btn-ghost !px-2 !py-1 !text-xs">{tt('directBooking.extras.edit', 'Editar')}</button>
                            <button type="button" onClick={() => toggleExtra(x)} className="cc-btn-ghost !px-2 !py-1 !text-xs">
                              {x.active ? tt('directBooking.extras.hide', 'Ocultar') : tt('directBooking.extras.show', 'Mostrar')}
                            </button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card-luxury p-5 sm:p-6">
                <p className="kicker mb-1">{tt('directBooking.promo.kicker', 'Promoções')}</p>
                <h2 className="font-display text-[22px] text-ink-700">{tt('directBooking.promo.title', 'Códigos do canal direto.')}</h2>
                {data.promo_codes.length === 0 ? (
                  <p className="mt-5 text-sm text-ink-400">{tt('directBooking.promo.empty', 'Nenhum código ativo para o canal direto.')}</p>
                ) : (
                  <ul className="mt-4 space-y-2.5">
                    {data.promo_codes.slice(0, 6).map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          <span className="font-mono text-[13px] text-ink-700">{p.code}</span>
                          <span className="block truncate text-[12px] text-ink-400">{p.name}</span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block tabular-nums text-ink-700">
                            {p.discount_type === 'percent' ? `${Number(p.discount_value)}%` : formatBRL(p.discount_value, 0)}
                          </span>
                          <span className={cn('mono-label', !p.live && 'text-status-alert-text')}>
                            {p.live ? fill(tt('directBooking.promo.uses', '{n} usos no motor'), { n: p.direct_uses }) : tt('directBooking.promo.expired', 'fora da validade')}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link href="/manager/settings/promo-codes" className="cc-btn-ghost !px-2 !py-1 !text-xs"><Tag size={13} strokeWidth={1.5} /> {tt('directBooking.promo.codes', 'Códigos')}</Link>
                  <Link href="/manager/settings/packages" className="cc-btn-ghost !px-2 !py-1 !text-xs"><TrendingUp size={13} strokeWidth={1.5} /> {tt('directBooking.promo.packages', 'Pacotes')}</Link>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      <Modal
        open={!!extraForm}
        onClose={() => setExtraForm(null)}
        title={extraForm?.id ? tt('directBooking.extra.editTitle', 'Editar extra') : tt('directBooking.extras.new', 'Novo extra')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setExtraForm(null)} className="cc-btn-ghost">{tt('directBooking.cancel', 'Cancelar')}</button>
            <button type="button" onClick={saveExtra} disabled={savingExtra} className="cc-btn-primary">
              {savingExtra ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <Check size={15} strokeWidth={1.5} />}
              {tt('directBooking.extra.save', 'Salvar extra')}
            </button>
          </div>
        }
      >
        {extraForm && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tt('directBooking.extra.name', 'Nome')} className="sm:col-span-2">
              <input className="cc-input" maxLength={80} value={extraForm.name ?? ''} onChange={(e) => setExtraForm({ ...extraForm, name: e.target.value })} />
            </Field>
            <Field label={tt('directBooking.extra.description', 'Descrição')} className="sm:col-span-2">
              <input className="cc-input" maxLength={300} value={extraForm.description ?? ''} onChange={(e) => setExtraForm({ ...extraForm, description: e.target.value })} />
            </Field>
            <Field label={tt('directBooking.extra.price', 'Preço (R$)')}>
              <input className="cc-input" type="number" min={0} step="0.01" value={extraForm.price ?? ''} onChange={(e) => setExtraForm({ ...extraForm, price: Number(e.target.value) })} />
            </Field>
            <Field label={tt('directBooking.extra.pricing', 'Cobrança')}>
              <select className="cc-input" value={extraForm.pricing ?? 'per_stay'} onChange={(e) => setExtraForm({ ...extraForm, pricing: e.target.value as Extra['pricing'] })}>
                {Object.entries(PRICING_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label={tt('directBooking.extra.maxQty', 'Quantidade máxima')}>
              <input className="cc-input" type="number" min={1} max={10} value={extraForm.max_qty ?? 1} onChange={(e) => setExtraForm({ ...extraForm, max_qty: Number(e.target.value) })} />
            </Field>
            <Field label={tt('directBooking.extra.icon', 'Ícone (Lucide)')}>
              <input className="cc-input font-mono" value={extraForm.icon ?? 'Sparkles'} onChange={(e) => setExtraForm({ ...extraForm, icon: e.target.value })} />
            </Field>
            <label className="inline-flex items-center gap-2 text-sm text-ink-700 sm:col-span-2">
              <input
                type="checkbox"
                checked={!!extraForm.only_meal_plans?.includes('ep')}
                onChange={(e) => setExtraForm({ ...extraForm, only_meal_plans: e.target.checked ? ['ep'] : [] })}
              />
              {tt('directBooking.extra.onlyEp', 'Oferecer só para tarifas sem café da manhã')}
            </label>
          </div>
        )}
      </Modal>
    </>
  )
}

function Kpi({ label, value, meta, accent }: { label: string; value: React.ReactNode; meta: string; accent?: boolean }) {
  return (
    <div className={cn('card-luxury p-5', accent && 'ring-1 ring-sage-500/20')}>
      <p className="mono-label">{label}</p>
      <p className="mt-2 font-display text-[30px] leading-none tabular-nums text-ink-700">{value}</p>
      <p className="mt-2 text-[12px] text-ink-400">{meta}</p>
    </div>
  )
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className="cc-label">{label}</span>
      {children}
    </label>
  )
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const { tt } = useTheme()
  return (
    <div>
      <p className="cc-label">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-[12px] bg-bone-100 px-3 py-2 font-mono text-[11px] text-ink-600 dark:bg-bone-100/5">{value}</code>
        <button type="button" onClick={() => copy(value, label, tt)}
          className="cc-btn-ghost shrink-0 !px-2 !py-1.5"
          aria-label={fill(tt('directBooking.copy.aria', 'Copiar {label}'), { label })}
        >
          <Copy size={13} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  )
}
