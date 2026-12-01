'use client'

/**
 * Dashboard do dono do hotel — visão estratégica.
 *
 * Diferente do /manager (operacional · "o que fazer agora"), este é
 * estratégico: "como meu hotel está indo".
 *
 * Visual (Mobius Hotel v3): hero em card petróleo (cc-card-quiet) com a
 * fita de Möbius 3D, KPIs com <CountUp>, seções entrando com <Reveal>.
 *
 * 4 blocos:
 *   1. Greeting + resumo do dia (hero)
 *   2. Performance financeira (receita MTD, vs mês anterior, margem, projeção)
 *   3. Ocupação (atual, próximos 7d, ADR, RevPAR)
 *   4. Reputação (rating médio, reviews recentes, NPS)
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  TrendingUp, TrendingDown, Star, AlertTriangle, ChevronRight, ArrowUpRight,
} from 'lucide-react'
import { motion } from 'framer-motion'
import Header from '@/components/layout/Header'
import { MobiusHero } from '@/components/fx/MobiusHero'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { EmptyState } from '@/components/shared/EmptyState'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  today: { in_house: number; total_rooms: number; arrivals: number; departures: number }
  occupancy: { today_pct: number; tomorrow_pct: number; week_avg_pct: number }
  revenue: { mtd: number; last_mtd_same_period: number; vs_last_pct: number }
  finance: { cash_balance: number; pending_approvals_count: number; pending_approvals_value: number }
  alerts: Array<{ severity: string; message: string; link: string }>
}

type DRE = {
  ok: boolean
  revenue: { rooms: number; fb: number; spa: number; events: number; other: number; total: number }
  costs: { commissions: number; staff: number; supplies: number; other: number; total: number }
  gross_profit: number
  margin_pct: number
}

type ReviewsAgg = {
  ok: boolean
  count_30d: number
  avg_stars: number
  nps: number
  recent: Array<{ id: string; stars: number; comment: string | null; created_at: string; guest_name: string }>
}

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function fmtBRLshort(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `R$ ${(v / 1_000).toFixed(1)}k`
  return fmtBRL(v)
}

export default function OwnerDashboard() {
  const { currentUser } = useAuth()
  const { currentProperty } = useProperty()
  const { tt } = useTheme()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Dashboard | null>(null)
  const [dre, setDre] = useState<DRE | null>(null)
  const [reviews, setReviews] = useState<ReviewsAgg | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [d, dr, rv] = await Promise.all([
        supabase.rpc('manager_dashboard_v2', { p_property_id: propertyId }),
        supabase.rpc('report_dre', { p_property_id: propertyId, p_start_date: firstDayOfMonth(), p_end_date: today() }),
        loadReviews(propertyId),
      ])
      if (!d.error) setData(d.data as Dashboard)
      if (!dr.error) setDre(dr.data as DRE)
      setReviews(rv)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const month = new Date().toLocaleDateString(getBcpLocaleNow(), { month: 'long' })
  const h = new Date().getHours()
  const greeting = h < 12
    ? tt('greeting.morning', 'Bom dia')
    : h < 18
    ? tt('greeting.afternoon', 'Boa tarde')
    : tt('greeting.evening', 'Boa noite')
  const firstName = currentUser?.name?.split(' ')[0] || ''

  const dateKicker = new Date().toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: 'numeric', month: 'long' })
  const pct1 = (n: number) => `${n.toFixed(1)}%`
  const pct0 = (n: number) => `${Math.round(n)}%`

  return (
    <div className="min-h-screen">
      <Header />
      <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-[1280px] mx-auto space-y-10">
        {/* HERO — saudação + fita de Möbius em vidro sobre petróleo */}
        <Reveal>
          <header className="cc-card-quiet relative overflow-hidden !p-0 min-h-[300px] md:min-h-[340px]">
            <MobiusHero
              dark
              className="pointer-events-none absolute -right-16 -top-6 h-[260px] w-[260px] opacity-60 sm:opacity-80 md:right-0 md:top-0 md:h-full md:w-[48%] md:opacity-100"
            />
            <div className="relative z-10 flex h-full min-h-[300px] md:min-h-[340px] flex-col justify-between gap-8 p-6 md:p-10">
              <div className="max-w-xl">
                <p className="mob-kicker">{dateKicker}</p>
                <h1 className="mt-4 font-display text-[40px] md:text-mh-display-l lg:text-mh-display-xl leading-[0.98] tracking-[-0.03em] text-bone-50">
                  {greeting}{firstName ? `, ${firstName}` : ''}
                  <em className="not-italic text-clay-300">.</em>
                </h1>
                <p className="mt-4 max-w-md text-[15px] leading-relaxed text-mob-marfim-muted">
                  {tt('ownerDash.todayOverview', 'Seu hotel hoje')}
                  {data
                    ? data.alerts.length > 0
                      ? ` · ${data.alerts.length} ${data.alerts.length === 1 ? tt('ownerDash.alertOne', 'alerta pra revisar') : tt('ownerDash.alertMany', 'alertas pra revisar')}`
                      : ` · ${tt('ownerDash.nothingNeedsYou', 'nada requer você')}.`
                    : ''}
                </p>
              </div>

              <dl className="grid max-w-xl grid-cols-3 gap-2 sm:gap-3">
                <HeroStat
                  label={tt('ownerDash.rooms', 'quartos')}
                  loading={loading || !data}
                  value={data ? (
                    <>
                      <CountUp value={data.today.in_house} />
                      <span className="text-bone-300/70">/{data.today.total_rooms}</span>
                    </>
                  ) : null}
                />
                <HeroStat
                  label={tt('ownerDash.arrivals', 'chegadas')}
                  loading={loading || !data}
                  value={data ? <CountUp value={data.today.arrivals} /> : null}
                />
                <HeroStat
                  label={tt('ownerDash.occupancy', 'Ocupação')}
                  loading={loading || !data}
                  value={data ? <CountUp value={data.occupancy.today_pct} format={pct0} /> : null}
                />
              </dl>
            </div>
          </header>
        </Reveal>

        {loading ? (
          <DashboardSkeleton />
        ) : !data ? (
          <div className="card-luxury">
            <EmptyState
              title={tt('ownerDash.noData', 'Sem dados disponíveis.')}
              meta={currentProperty?.name}
            />
          </div>
        ) : (
          <>
            {/* PERFORMANCE FINANCEIRA */}
            <Reveal delay={0.05}>
              <section>
                <h2 className="kicker mb-3">
                  {tt('ownerDash.performance', 'Performance')} · {month}
                </h2>
                <div className="card-luxury p-6 md:p-7 grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
                  <div className="md:col-span-2">
                    <p className="mono-label mb-2">{tt('ownerDash.monthRevenue', 'Receita do mês')}</p>
                    {Number(data.revenue.mtd) > 0 ? (
                      <>
                        <p className="font-display text-[42px] md:text-[54px] text-ink-700 leading-none tracking-[-0.03em] tabular-nums">
                          <CountUp value={Number(data.revenue.mtd)} format={fmtBRL} />
                        </p>
                        {Number(data.revenue.last_mtd_same_period) > 0 && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium',
                                data.revenue.vs_last_pct > 0
                                  ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border'
                                  : data.revenue.vs_last_pct < 0
                                  ? 'bg-clay-50 text-clay-600 border-clay-200'
                                  : 'bg-bone-100 text-ink-400 border-bone-200',
                              )}
                            >
                              {data.revenue.vs_last_pct > 0 ? <TrendingUp size={12} strokeWidth={1.5} /> :
                               data.revenue.vs_last_pct < 0 ? <TrendingDown size={12} strokeWidth={1.5} /> : null}
                              {data.revenue.vs_last_pct > 0 ? '+' : ''}
                              {data.revenue.vs_last_pct.toFixed(0)}%
                            </span>
                            <span className="text-ink-400">
                              {tt('dashboard.vsLastMonth', 'vs mesmo período mês anterior')}
                              <span className="font-mono text-[11px] text-ink-300"> · {fmtBRLshort(Number(data.revenue.last_mtd_same_period))}</span>
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="font-display text-[42px] md:text-[54px] text-ink-300 leading-none tracking-[-0.03em]">R$ 0</p>
                        <p className="text-xs text-ink-400 mt-3">
                          {tt('dashboard.awaitingPayments', 'Aguardando primeiros pagamentos do mês.')}
                        </p>
                      </>
                    )}
                  </div>
                  {dre && (
                    <Link
                      href="/manager/reports/dre"
                      className="group block rounded-[16px] md:rounded-none md:border-l md:border-bone-200 md:pl-6 transition-colors"
                    >
                      <p className="mono-label mb-2 inline-flex items-center gap-1">
                        {tt('ownerDash.grossMargin', 'Margem bruta')}
                        <ArrowUpRight size={11} strokeWidth={1.5} className="opacity-0 transition-opacity duration-mh-fast group-hover:opacity-100" />
                      </p>
                      <p className="font-display text-[34px] text-ink-700 leading-none tracking-[-0.025em] tabular-nums">
                        <CountUp value={Number(dre.margin_pct ?? 0)} format={pct1} />
                      </p>
                      <p className="text-[11.5px] text-ink-400 mt-2">
                        {tt('ownerDash.grossProfit', 'lucro bruto')} <span className="font-mono text-[11px]">{fmtBRLshort(Number(dre.gross_profit ?? 0))}</span>
                      </p>
                    </Link>
                  )}
                </div>
              </section>
            </Reveal>

            {/* OCUPAÇÃO */}
            <Reveal delay={0.1}>
              <section>
                <h2 className="kicker mb-3">
                  {tt('ownerDash.occupancy', 'Ocupação')}
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Stat label={tt('common.today', 'Hoje')} value={data.occupancy.today_pct} format={pct1}
                    hint={`${data.today.in_house}/${data.today.total_rooms} ${tt('ownerDash.rooms', 'quartos')}`}
                    tone={data.occupancy.today_pct >= 70 ? 'good' : 'neutral'} meter={data.occupancy.today_pct} />
                  <Stat label={tt('common.tomorrow', 'Amanhã')} value={data.occupancy.tomorrow_pct} format={pct0}
                    hint={data.today.arrivals > 0 ? `${data.today.arrivals} ${tt('ownerDash.arrivalsToday', 'chegadas hoje')}` : tt('ownerDash.noNewArrivals', 'sem novas chegadas')}
                    meter={data.occupancy.tomorrow_pct} />
                  <Stat label={tt('ownerDash.weekAvg', 'Média 7 dias')} value={data.occupancy.week_avg_pct} format={pct0}
                    hint={tt('ownerDash.rollingWindow', 'janela móvel')} meter={data.occupancy.week_avg_pct} />
                </div>
              </section>
            </Reveal>

            {/* REVENUE BREAKDOWN (DRE) */}
            {dre && Number(dre.revenue?.total ?? 0) > 0 && (
              <Reveal delay={0.15}>
                <section>
                  <h2 className="kicker mb-3">
                    {tt('ownerDash.revenueBreakdown', 'Onde a receita vem')} · {month}
                  </h2>
                  <div className="card-luxury p-6 space-y-3">
                    {[
                      { label: tt('ownerDash.revRooms', 'Quartos'), value: dre.revenue.rooms },
                      { label: tt('ownerDash.revFb', 'F&B (restaurante + bar)'), value: dre.revenue.fb },
                      { label: tt('ownerDash.revSpa', 'Spa'), value: dre.revenue.spa },
                      { label: tt('ownerDash.revEvents', 'Eventos'), value: dre.revenue.events },
                      { label: tt('ownerDash.revOther', 'Outros'), value: dre.revenue.other },
                    ].filter(r => Number(r.value) > 0).map((r, i) => {
                      const pct = (Number(r.value) / Number(dre.revenue.total)) * 100
                      return (
                        <div key={r.label} className="flex items-center gap-3">
                          <div className="text-xs text-ink-600 w-32 sm:w-40 truncate">{r.label}</div>
                          <div className="flex-1 h-2 rounded-full bg-bone-100 overflow-hidden">
                            <GrowBar pct={pct} delay={0.1 + i * 0.06} />
                          </div>
                          <div className="text-xs font-mono text-ink-700 w-20 sm:w-24 text-right tabular-nums">{fmtBRLshort(Number(r.value))}</div>
                          <div className="text-[10.5px] text-ink-400 font-mono w-10 text-right tabular-nums">{pct.toFixed(0)}%</div>
                        </div>
                      )
                    })}
                    <div className="pt-4 mt-1 border-t border-bone-200 flex items-center justify-between">
                      <span className="mono-label">{tt('common.total', 'Total')}</span>
                      <span className="font-display text-[28px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
                        <CountUp value={Number(dre.revenue.total)} format={fmtBRL} />
                      </span>
                    </div>
                  </div>
                </section>
              </Reveal>
            )}

            {/* REPUTAÇÃO */}
            {reviews && reviews.count_30d > 0 && (
              <Reveal delay={0.2}>
                <section>
                  <h2 className="kicker mb-3">
                    {tt('ownerDash.reputation', 'Reputação')} · {tt('ownerDash.thirtyDays', '30 dias')}
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <Stat
                      label={tt('ownerDash.avgRating', 'Avaliação média')}
                      value={reviews.avg_stars}
                      format={(n) => n.toFixed(2)}
                      suffix={<Star size={18} strokeWidth={1.5} className="text-clay-400 ml-1 -translate-y-0.5" />}
                      hint={`${reviews.count_30d} ${reviews.count_30d === 1 ? tt('ownerDash.reviewOne', 'review') : tt('ownerDash.reviewMany', 'reviews')}`}
                    />
                    <Stat label="NPS" value={reviews.nps} format={(n) => String(Math.round(n))} hint={tt('ownerDash.npsHint', 'net promoter score')} tone={reviews.nps >= 50 ? 'good' : reviews.nps >= 0 ? 'neutral' : 'bad'} />
                    <Link href="/manager/reviews" className="card-luxury p-5 hover:border-sage-300/60 block group">
                      <p className="mono-label">{tt('ownerDash.viewDetails', 'Ver detalhes')}</p>
                      <p className="font-display text-[18px] text-ink-700 mt-2 inline-flex items-center gap-1">
                        {tt('ownerDash.reviewsPage', 'Página de reviews')}
                        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-400 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
                      </p>
                      <p className="text-[11.5px] text-ink-400 mt-1.5">{tt('ownerDash.commentsAndSentiment', 'comentários + sentiment')}</p>
                    </Link>
                  </div>
                </section>
              </Reveal>
            )}

            {/* ALERTAS QUE PRECISAM ATENÇÃO DO DONO */}
            {data.alerts.length > 0 && (
              <Reveal delay={0.25}>
                <section>
                  <h2 className="kicker mb-3 inline-flex items-center gap-2">
                    <AlertTriangle size={12} strokeWidth={1.5} />
                    {tt('dashboard.alertsTitle', 'Requer sua atenção')}
                  </h2>
                  <div className="space-y-2">
                    {data.alerts.slice(0, 5).map((a, i) => (
                      <Link
                        key={i}
                        href={a.link}
                        className="card-luxury p-4 flex items-center gap-3 hover:border-sage-300/60 group"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'h-8 w-1 shrink-0 rounded-full',
                            a.severity === 'high' ? 'bg-mh-alert-critical' :
                            a.severity === 'medium' ? 'bg-clay-400' :
                            a.severity === 'info' ? 'bg-sage-500' : 'bg-bone-300',
                          )}
                        />
                        <span className="flex-1 text-sm text-ink-700">{a.message}</span>
                        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 transition duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500" />
                      </Link>
                    ))}
                  </div>
                </section>
              </Reveal>
            )}

            {/* LINKS PRA APROFUNDAR */}
            <Reveal delay={0.3}>
              <section>
                <h2 className="kicker mb-3">{tt('ownerDash.detail', 'Detalhar')}</h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <DrillLink href="/manager/forecast" label={tt('nav.forecast', 'Forecast & Budget')} sub={tt('ownerDash.forecastSub', 'próximos 90/180d')} tt={tt} />
                  <DrillLink href="/manager/reports/analytics" label={tt('nav.analytics', 'Analíticos')} sub={tt('ownerDash.analyticsSub', 'por canal/segmento/RM')} tt={tt} />
                  <DrillLink href="/manager/network" label={tt('nav.network', 'Rede de hotéis')} sub={tt('ownerDash.networkSub', 'comparativo multi-property')} tt={tt} />
                  <DrillLink href="/manager/reports/dre" label={tt('ownerDash.dreLabel', 'DRE / P&L')} sub={tt('ownerDash.dreSub', 'completo · mês corrente')} tt={tt} />
                </div>
              </section>
            </Reveal>
          </>
        )}
      </div>
    </div>
  )
}

function HeroStat({ label, value, loading }: { label: string; value: React.ReactNode; loading: boolean }) {
  return (
    <div className="rounded-[16px] border border-bone-100/10 bg-bone-100/[0.05] px-3 py-3 sm:px-4 backdrop-blur-md">
      <dt className="mob-kicker !text-[10px] truncate">{label}</dt>
      <dd className="mt-1.5 font-display text-[26px] sm:text-[30px] leading-none tracking-[-0.02em] text-bone-50 tabular-nums">
        {loading ? <span aria-hidden className="inline-block h-6 w-12 rounded-full bg-bone-100/10 animate-pulse-gentle" /> : value}
      </dd>
    </div>
  )
}

function GrowBar({ pct, delay }: { pct: number; delay: number }) {
  const { mode } = useFx()
  if (mode === 'lite') {
    return <div className="h-full bg-sage-500 rounded-full" style={{ width: `${pct}%` }} />
  }
  return (
    <motion.div
      className="h-full bg-sage-500 rounded-full"
      initial={{ width: 0 }}
      animate={{ width: `${pct}%` }}
      transition={{ duration: 0.9, delay, ease: [0.2, 0.8, 0.2, 1] }}
    />
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-10" aria-busy="true" aria-live="polite">
      <span className="sr-only">Carregando…</span>
      <div>
        <div className="skeleton-shimmer mb-3 h-3 w-32 rounded-full bg-bone-100" />
        <div className="skeleton-shimmer h-40 rounded-[20px] bg-bone-100" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className="skeleton-shimmer h-28 rounded-[20px] bg-bone-100" />
        ))}
      </div>
    </div>
  )
}

function Stat({ label, value, format, hint, tone, suffix, meter }: {
  label: string
  value: number
  format: (n: number) => string
  hint?: string
  tone?: 'good' | 'neutral' | 'bad'
  suffix?: React.ReactNode
  /** 0–100: desenha um medidor fino sob o número */
  meter?: number
}) {
  const cls = tone === 'good' ? 'text-sage-600' : tone === 'bad' ? 'text-status-alert' : 'text-ink-700'
  return (
    <div className="card-luxury p-5">
      <p className="mono-label">{label}</p>
      <p className={cn('font-display text-[34px] mt-2 leading-none tracking-[-0.025em] tabular-nums inline-flex items-baseline', cls)}>
        <CountUp value={value} format={format} />
        {suffix}
      </p>
      {meter !== undefined ? (
        <div className="mt-3 h-1 rounded-full bg-bone-100 overflow-hidden">
          <div
            className={cn('h-full rounded-full', tone === 'good' ? 'bg-sage-500' : 'bg-ink-300')}
            style={{ width: `${Math.max(0, Math.min(meter, 100))}%` }}
          />
        </div>
      ) : null}
      {hint && <p className="text-[11.5px] text-ink-400 mt-2">{hint}</p>}
    </div>
  )
}

function DrillLink({ href, label, sub, tt }: { href: string; label: string; sub: string; tt: (k: string, fallback: string) => string }) {
  return (
    <Link href={href} className="card-luxury p-5 hover:border-sage-300/60 group">
      <p className="mono-label">{tt('ownerDash.detail', 'Detalhar')}</p>
      <p className="font-display text-[17px] leading-snug text-ink-700 mt-2 inline-flex items-center gap-1">
        {label}
        <ChevronRight size={13} strokeWidth={1.5} className="text-ink-400 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </p>
      <p className="text-[11px] text-ink-400 mt-1">{sub}</p>
    </Link>
  )
}
function firstDayOfMonth(): string {
  const d = new Date(); d.setDate(1)
  return d.toISOString().slice(0, 10)
}
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

async function loadReviews(propertyId: string): Promise<ReviewsAgg> {
  const { data, error } = await supabase
    .from('reservation_post_stay_surveys')
    .select('id, overall_rating, comments, created_at, guest_name')
    .eq('property_id', propertyId)
    .gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString())
    .order('created_at', { ascending: false })
  if (error || !data) {
    return { ok: false, count_30d: 0, avg_stars: 0, nps: 0, recent: [] }
  }
  const ratings = data.map((r: any) => Number(r.overall_rating || 0)).filter((n) => n > 0)
  const avg = ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0
  const promoters = ratings.filter(r => r >= 9).length
  const detractors = ratings.filter(r => r <= 6).length
  const nps = ratings.length > 0 ? Math.round(((promoters - detractors) / ratings.length) * 100) : 0
  return {
    ok: true,
    count_30d: ratings.length,
    avg_stars: avg,
    nps,
    recent: data.slice(0, 5).map((r: any) => ({
      id: r.id, stars: r.overall_rating, comment: r.comments,
      created_at: r.created_at, guest_name: r.guest_name,
    })),
  }
}
