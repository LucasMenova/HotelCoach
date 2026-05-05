'use client'

/**
 * Dashboard do dono do hotel — visão estratégica.
 *
 * Diferente do /manager (operacional · "o que fazer agora"), este é
 * estratégico: "como meu hotel está indo".
 *
 * 4 blocos:
 *   1. Greeting + resumo do mês (1 frase editorial)
 *   2. Performance financeira (receita MTD, vs mês anterior, margem, projeção)
 *   3. Ocupação (atual, próximos 7d, ADR, RevPAR)
 *   4. Reputação (rating médio, reviews recentes, NPS)
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  TrendingUp, TrendingDown, BedDouble, Wallet, Star,
  Activity, AlertTriangle, ChevronRight, Sparkles,
} from 'lucide-react'
import Header from '@/components/layout/Header'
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header />
      <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-[1280px] mx-auto space-y-10">
        {/* Greeting */}
        <header>
          <p className="text-[11px] uppercase tracking-wider text-ink-400 font-mono">
            {new Date().toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[36px] md:text-[44px] mt-1">
            {greeting}{firstName ? `, ${firstName}` : ''}.
          </h1>
          {data && (
            <p className="text-sm text-ink-500 mt-3">
              {tt('ownerDash.todayOverview', 'Seu hotel hoje')}: {data.today.in_house}/{data.today.total_rooms} {tt('ownerDash.rooms', 'quartos')} · {data.today.arrivals} {tt('ownerDash.arrivals', 'chegadas')}
              {data.alerts.length > 0 && ` · ${data.alerts.length} ${data.alerts.length === 1 ? tt('ownerDash.alertOne', 'alerta pra revisar') : tt('ownerDash.alertMany', 'alertas pra revisar')}`}
            </p>
          )}
        </header>

        {loading || !data ? (
          <div className="py-16 text-center text-sm text-ink-400">
            {loading ? tt('common.loading', 'Carregando…') : tt('ownerDash.noData', 'Sem dados disponíveis.')}
          </div>
        ) : (
          <>
            {/* PERFORMANCE FINANCEIRA */}
            <section>
              <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3">
                {tt('ownerDash.performance', 'Performance')} · {month}
              </h2>
              <div className="card-luxury p-6 grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
                <div className="md:col-span-2">
                  <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">{tt('ownerDash.monthRevenue', 'Receita do mês')}</div>
                  {Number(data.revenue.mtd) > 0 ? (
                    <>
                      <div className="font-display text-[40px] md:text-[48px] text-ink-700 leading-none">
                        {fmtBRL(Number(data.revenue.mtd))}
                      </div>
                      {Number(data.revenue.last_mtd_same_period) > 0 && (
                        <div className={cn('text-xs mt-2 inline-flex items-center gap-1.5',
                          data.revenue.vs_last_pct > 0 ? 'text-sage-700' :
                          data.revenue.vs_last_pct < 0 ? 'text-clay-600' : 'text-ink-400'
                        )}>
                          {data.revenue.vs_last_pct > 0 ? <TrendingUp size={12} strokeWidth={1.5} /> :
                           data.revenue.vs_last_pct < 0 ? <TrendingDown size={12} strokeWidth={1.5} /> : null}
                          <span>
                            {data.revenue.vs_last_pct > 0 ? '+' : ''}
                            {data.revenue.vs_last_pct.toFixed(0)}% {tt('dashboard.vsLastMonth', 'vs mesmo período mês anterior')}
                          </span>
                          <span className="text-ink-400 ml-1">· {fmtBRLshort(Number(data.revenue.last_mtd_same_period))}</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="font-display text-[40px] md:text-[48px] text-ink-300 leading-none">R$ 0</div>
                      <div className="text-xs text-ink-500 mt-2 italic">
                        {tt('dashboard.awaitingPayments', 'Aguardando primeiros pagamentos do mês.')}
                      </div>
                    </>
                  )}
                </div>
                {dre && (
                  <Link href="/manager/reports/dre"
                    className="block md:border-l md:border-bone-200 md:pl-6 hover:opacity-80 transition-opacity">
                    <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">{tt('ownerDash.grossMargin', 'Margem bruta')}</div>
                    <div className="font-display text-3xl text-ink-700 leading-none">
                      {dre.margin_pct?.toFixed(1) ?? 0}%
                    </div>
                    <div className="text-[11px] text-ink-400 mt-1.5 italic">
                      {tt('ownerDash.grossProfit', 'lucro bruto')} {fmtBRLshort(Number(dre.gross_profit ?? 0))}
                    </div>
                  </Link>
                )}
              </div>
            </section>

            {/* OCUPAÇÃO */}
            <section>
              <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3">
                {tt('ownerDash.occupancy', 'Ocupação')}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Stat label={tt('common.today', 'Hoje')} value={`${data.occupancy.today_pct.toFixed(1)}%`}
                  hint={`${data.today.in_house}/${data.today.total_rooms} ${tt('ownerDash.rooms', 'quartos')}`}
                  tone={data.occupancy.today_pct >= 70 ? 'good' : 'neutral'} />
                <Stat label={tt('common.tomorrow', 'Amanhã')} value={`${data.occupancy.tomorrow_pct.toFixed(0)}%`}
                  hint={data.today.arrivals > 0 ? `${data.today.arrivals} ${tt('ownerDash.arrivalsToday', 'chegadas hoje')}` : tt('ownerDash.noNewArrivals', 'sem novas chegadas')} />
                <Stat label={tt('ownerDash.weekAvg', 'Média 7 dias')} value={`${data.occupancy.week_avg_pct.toFixed(0)}%`}
                  hint={tt('ownerDash.rollingWindow', 'janela móvel')} />
              </div>
            </section>

            {/* REVENUE BREAKDOWN (DRE) */}
            {dre && Number(dre.revenue?.total ?? 0) > 0 && (
              <section>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3">
                  {tt('ownerDash.revenueBreakdown', 'Onde a receita vem')} · {month}
                </h2>
                <div className="card-luxury p-5 space-y-2">
                  {[
                    { label: tt('ownerDash.revRooms', 'Quartos'), value: dre.revenue.rooms },
                    { label: tt('ownerDash.revFb', 'F&B (restaurante + bar)'), value: dre.revenue.fb },
                    { label: tt('ownerDash.revSpa', 'Spa'), value: dre.revenue.spa },
                    { label: tt('ownerDash.revEvents', 'Eventos'), value: dre.revenue.events },
                    { label: tt('ownerDash.revOther', 'Outros'), value: dre.revenue.other },
                  ].filter(r => Number(r.value) > 0).map(r => {
                    const pct = (Number(r.value) / Number(dre.revenue.total)) * 100
                    return (
                      <div key={r.label} className="flex items-center gap-3">
                        <div className="text-xs text-ink-700 w-40">{r.label}</div>
                        <div className="flex-1 h-2 rounded-full bg-bone-100 overflow-hidden">
                          <div className="h-full bg-sage-500 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="text-xs font-mono text-ink-700 w-24 text-right">{fmtBRLshort(Number(r.value))}</div>
                        <div className="text-[10px] text-ink-400 font-mono w-12 text-right">{pct.toFixed(0)}%</div>
                      </div>
                    )
                  })}
                  <div className="pt-3 border-t border-bone-200 flex items-center justify-between">
                    <span className="text-sm text-ink-500">{tt('common.total', 'Total')}</span>
                    <span className="font-display text-2xl text-ink-700">{fmtBRL(Number(dre.revenue.total))}</span>
                  </div>
                </div>
              </section>
            )}

            {/* REPUTAÇÃO */}
            {reviews && reviews.count_30d > 0 && (
              <section>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3">
                  {tt('ownerDash.reputation', 'Reputação')} · {tt('ownerDash.thirtyDays', '30 dias')}
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Stat label={tt('ownerDash.avgRating', 'Avaliação média')} value={
                    <span className="inline-flex items-baseline gap-1">
                      {reviews.avg_stars.toFixed(2)}
                      <Star size={16} strokeWidth={1.5} fill="#CC8B62" className="text-clay-400" />
                    </span>
                  } hint={`${reviews.count_30d} ${reviews.count_30d === 1 ? tt('ownerDash.reviewOne', 'review') : tt('ownerDash.reviewMany', 'reviews')}`} />
                  <Stat label="NPS" value={reviews.nps.toString()} hint={tt('ownerDash.npsHint', 'net promoter score')} tone={reviews.nps >= 50 ? 'good' : reviews.nps >= 0 ? 'neutral' : 'bad'} />
                  <Link href="/manager/reviews" className="card-luxury p-4 hover:border-sage-300 transition-colors block group">
                    <div className="text-[11px] uppercase tracking-wider text-ink-400">{tt('ownerDash.viewDetails', 'Ver detalhes')}</div>
                    <div className="font-display text-base text-ink-700 mt-1 inline-flex items-center gap-1">
                      {tt('ownerDash.reviewsPage', 'Página de reviews')}
                      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-400 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                    <div className="text-[11px] text-ink-400 mt-1.5">{tt('ownerDash.commentsAndSentiment', 'comentários + sentiment')}</div>
                  </Link>
                </div>
              </section>
            )}

            {/* ALERTAS QUE PRECISAM ATENÇÃO DO DONO */}
            {data.alerts.length > 0 && (
              <section>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3 inline-flex items-center gap-2">
                  <AlertTriangle size={12} strokeWidth={1.5} />
                  {tt('dashboard.alertsTitle', 'Requer sua atenção')}
                </h2>
                <div className="space-y-2">
                  {data.alerts.slice(0, 5).map((a, i) => (
                    <Link key={i} href={a.link}
                      className={cn(
                        'card-luxury p-3 flex items-center gap-3 hover:border-ink-400 transition-colors border-l-4',
                        a.severity === 'high' ? 'border-l-clay-500' :
                        a.severity === 'medium' ? 'border-l-clay-400' :
                        a.severity === 'info' ? 'border-l-sage-500' : 'border-l-ink-300'
                      )}>
                      <span className="flex-1 text-sm text-ink-700">{a.message}</span>
                      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {/* LINKS PRA APROFUNDAR */}
            <section>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <DrillLink href="/manager/forecast" label={tt('nav.forecast', 'Forecast & Budget')} sub={tt('ownerDash.forecastSub', 'próximos 90/180d')} tt={tt} />
                <DrillLink href="/manager/reports/analytics" label={tt('nav.analytics', 'Analíticos')} sub={tt('ownerDash.analyticsSub', 'por canal/segmento/RM')} tt={tt} />
                <DrillLink href="/manager/network" label={tt('nav.network', 'Rede de hotéis')} sub={tt('ownerDash.networkSub', 'comparativo multi-property')} tt={tt} />
                <DrillLink href="/manager/reports/dre" label={tt('ownerDash.dreLabel', 'DRE / P&L')} sub={tt('ownerDash.dreSub', 'completo · mês corrente')} tt={tt} />
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value, hint, tone }: {
  label: string; value: React.ReactNode; hint?: string;
  tone?: 'good' | 'neutral' | 'bad'
}) {
  const cls = tone === 'good' ? 'text-sage-700' : tone === 'bad' ? 'text-clay-700' : 'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="text-[11px] uppercase tracking-wider text-ink-400">{label}</div>
      <div className={cn('font-display text-3xl mt-1 leading-none', cls)}>{value}</div>
      {hint && <div className="text-[11px] text-ink-400 mt-1.5">{hint}</div>}
    </div>
  )
}

function DrillLink({ href, label, sub, tt }: { href: string; label: string; sub: string; tt: (k: string, fallback: string) => string }) {
  return (
    <Link href={href} className="card-luxury p-4 hover:border-sage-300 transition-colors group">
      <div className="text-[11px] uppercase tracking-wider text-ink-400">{tt('ownerDash.detail', 'Detalhar')}</div>
      <div className="font-display text-base text-ink-700 mt-0.5 inline-flex items-center gap-1">
        {label}
        <ChevronRight size={12} strokeWidth={1.5} className="text-ink-400 group-hover:translate-x-0.5 transition-transform" />
      </div>
      <div className="text-[10px] text-ink-400 italic mt-1">{sub}</div>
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
