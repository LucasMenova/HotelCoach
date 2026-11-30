'use client'

/**
 * Reviews / NPS — pesquisa pós-estadia.
 *
 * NPS = %promoters - %detractors (range -100 a +100).
 *   · Promoter: 9-10
 *   · Passive:  7-8
 *   · Detractor: 0-6
 *
 * Backend: survey_dashboard, survey_list (migration 074).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Star, TrendingUp, TrendingDown, Minus, MessageCircle, Mail,
  Smartphone, Sparkles, AlertTriangle, ChevronRight, Inbox,
  Coffee, BedDouble, Users as UsersIcon, ShieldCheck, Heart,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  total_sent: number
  total_responded: number
  response_rate: number
  promoters: number
  passives: number
  detractors: number
  nps_score: number
  avg_room: number
  avg_staff: number
  avg_breakfast: number
  avg_cleanliness: number
}

type Survey = {
  id: string
  reservation_id: string
  confirmation_code: string | null
  guest_id: string | null
  guest_name: string | null
  nps_score: number | null
  rating_room: number | null
  rating_staff: number | null
  rating_breakfast: number | null
  rating_cleanliness: number | null
  rating_avg: number | null
  feedback: string | null
  status: 'pending' | 'sent' | 'responded' | 'expired'
  sent_via: 'email' | 'whatsapp' | 'sms' | null
  sent_at: string | null
  responded_at: string | null
  band: 'promoter' | 'passive' | 'detractor' | 'pending'
}

const BAND_LABEL: Record<Survey['band'], { label: string; cls: string; icon: React.ReactNode }> = {
  promoter:  { label: 'Promotor',  cls: 'bg-sage-50 border-sage-200 text-sage-700',   icon: <Sparkles size={11} strokeWidth={1.5} /> },
  passive:   { label: 'Passivo',   cls: 'bg-bone-100 border-bone-200 text-ink-500',   icon: <Minus size={11} strokeWidth={1.5} /> },
  detractor: { label: 'Detrator',  cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',   icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
  pending:   { label: 'Pendente',  cls: 'bg-bone-100 border-bone-200 text-ink-400',    icon: <Inbox size={11} strokeWidth={1.5} /> },
}

const CHANNEL_ICON: Record<NonNullable<Survey['sent_via']>, React.ReactNode> = {
  email:    <Mail size={11} strokeWidth={1.5} />,
  whatsapp: <MessageCircle size={11} strokeWidth={1.5} />,
  sms:      <Smartphone size={11} strokeWidth={1.5} />,
}

function relativeFromNow(d: string | null): string {
  if (!d) return '—'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / (1000 * 60 * 60 * 24))
  if (days < 0) return `em ${Math.abs(days)}d`
  if (days === 0) return 'hoje'
  if (days < 7) return `há ${days}d`
  if (days < 30) return `há ${Math.floor(days / 7)}sem`
  if (days < 365) return `há ${Math.floor(days / 30)}m`
  return `há ${Math.floor(days / 365)}a`
}

function npsTone(score: number): { cls: string; label: string } {
  if (score >= 50) return { cls: 'text-sage-600', label: 'Excelente' }
  if (score >= 30) return { cls: 'text-sage-500', label: 'Bom' }
  if (score >= 0)  return { cls: 'text-clay-500', label: 'Médio'    }
  return            { cls: 'text-status-alert', label: 'Crítico' }
}

export default function ReviewsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [surveys, setSurveys] = useState<Survey[]>([])
  const [filter, setFilter] = useState<'all' | Survey['band']>('all')

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [dashRes, listRes] = await Promise.all([
      supabase.rpc('survey_dashboard', { p_property_id: propertyId }),
      supabase.rpc('survey_list', { p_property_id: propertyId, p_band: filter }),
    ])
    if (!dashRes.error) setDashboard(dashRes.data as Dashboard)
    if (listRes.error) {
      toast.error(listRes.error.message)
      setSurveys([])
    } else {
      const r = listRes.data as { ok: boolean; surveys: Survey[] } | null
      setSurveys(r?.surveys ?? [])
    }
    setLoading(false)
  }, [propertyId, filter])

  usePageBootstrap(load, setLoading)

  const tone = dashboard ? npsTone(dashboard.nps_score) : null

  return (
    <div className="page-enter min-h-screen">
      <Header title="Reviews / NPS" />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="max-w-2xl">
            <p className="kicker mb-3">Hóspede · reputação</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
              Pesquisa pós-estadia
            </h1>
            <p className="mt-2 text-sm text-ink-400">
              NPS, satisfação por categoria e comentários abertos.
            </p>
            {dashboard && (
              <p className="mono-label mt-3">
                {dashboard.total_responded} respostas · {dashboard.total_sent} envios · {dashboard.response_rate}%
              </p>
            )}
          </header>
        </Reveal>

        {/* Hero NPS + categorias */}
        {loading && !dashboard ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3" aria-busy="true" aria-live="polite">
            <div className="h-80 lg:row-span-2 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-36 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
            <span className="sr-only">Carregando pesquisa</span>
          </div>
        ) : dashboard && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* NPS hero */}
            <div className="card-luxury liquid-edge p-6 md:p-7 lg:row-span-2 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <span className="kicker">NPS</span>
                {tone && (
                  <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border bg-bone-100 border-bone-200', tone.cls)}>
                    {tone.label}
                  </span>
                )}
              </div>
              <div className={cn('mt-4 font-display text-[88px] md:text-[104px] leading-[0.9] tracking-[-0.04em] tabular-nums', tone?.cls ?? 'text-ink-700')}>
                <CountUp value={dashboard.nps_score} format={n => `${Math.round(n) > 0 ? '+' : ''}${Math.round(n)}`} />
              </div>
              <div className="mono-label mt-3">escala −100 a +100</div>

              {/* Distribuição */}
              <div className="mt-6">
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-ink-700/[0.07] dark:bg-bone-100/10 gap-[2px]">
                  {dashboard.total_responded > 0 && (
                    <>
                      <div className="h-full bg-sage-500 transition-[width] duration-mh-slow ease-mh" style={{ width: `${(dashboard.promoters / dashboard.total_responded) * 100}%` }} />
                      <div className="h-full bg-bone-300 dark:bg-bone-100/30 transition-[width] duration-mh-slow ease-mh" style={{ width: `${(dashboard.passives / dashboard.total_responded) * 100}%` }} />
                      <div className="h-full bg-status-alert transition-[width] duration-mh-slow ease-mh" style={{ width: `${(dashboard.detractors / dashboard.total_responded) * 100}%` }} />
                    </>
                  )}
                </div>
                <div className="mt-4 space-y-2.5">
                  <NpsRow label="Promotores" count={dashboard.promoters} total={dashboard.total_responded} dot="bg-sage-500" />
                  <NpsRow label="Passivos"   count={dashboard.passives}   total={dashboard.total_responded} dot="bg-bone-300 dark:bg-bone-100/30" />
                  <NpsRow label="Detratores" count={dashboard.detractors} total={dashboard.total_responded} dot="bg-status-alert" />
                </div>
              </div>

              <div className="mt-auto pt-5 border-t border-bone-200 grid grid-cols-2 gap-3">
                <div>
                  <div className="mono-label">Respondidas</div>
                  <div className="font-display text-2xl leading-tight text-ink-700 tabular-nums mt-0.5">
                    <CountUp value={dashboard.total_responded} />
                  </div>
                </div>
                <div>
                  <div className="mono-label">Taxa de resposta</div>
                  <div className="font-display text-2xl leading-tight text-ink-700 tabular-nums mt-0.5">
                    <CountUp value={dashboard.response_rate} format={n => `${Math.round(n)}%`} />
                  </div>
                </div>
              </div>
            </div>

            {/* Categorias */}
            <CategoryCard icon={<BedDouble size={15} strokeWidth={1.5} />}
              label="Quarto"        score={dashboard.avg_room} />
            <CategoryCard icon={<UsersIcon size={15} strokeWidth={1.5} />}
              label="Atendimento"   score={dashboard.avg_staff} />
            <CategoryCard icon={<Coffee size={15} strokeWidth={1.5} />}
              label="Café da manhã" score={dashboard.avg_breakfast} />
            <CategoryCard icon={<ShieldCheck size={15} strokeWidth={1.5} />}
              label="Limpeza"       score={dashboard.avg_cleanliness} />
          </div>
        )}

        {/* Filtro */}
        <Reveal delay={0.05}>
          <div role="tablist" aria-label="Filtro" className="glass-subtle inline-flex flex-wrap items-center gap-1 rounded-[22px] p-1">
            {([
              { id: 'all',       label: 'Todas',      count: dashboard ? dashboard.total_sent : 0, dot: null },
              { id: 'promoter',  label: 'Promotores', count: dashboard?.promoters ?? 0,  dot: 'bg-sage-500' },
              { id: 'passive',   label: 'Passivos',   count: dashboard?.passives ?? 0,   dot: 'bg-ink-300' },
              { id: 'detractor', label: 'Detratores', count: dashboard?.detractors ?? 0, dot: 'bg-status-alert' },
              { id: 'pending',   label: 'Pendentes',  count: dashboard ? dashboard.total_sent - dashboard.total_responded : 0, dot: null },
            ] as const).map(c => (
              <button
                key={c.id}
                role="tab"
                aria-selected={filter === c.id}
                onClick={() => setFilter(c.id as 'all' | Survey['band'])}
                className={cn(SEG_BTN, filter === c.id ? SEG_ON : SEG_OFF)}
              >
                {c.dot && <span className={cn('h-1.5 w-1.5 rounded-full', c.dot)} aria-hidden />}
                {c.label}
                <span className="font-mono tabular-nums text-ink-400">{c.count}</span>
              </button>
            ))}
          </div>
        </Reveal>

        {/* Lista */}
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" aria-busy="true" aria-live="polite">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-36 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
          </div>
        ) : surveys.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Heart size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nenhuma resposta aqui."
              description="Ainda não há pesquisas neste filtro."
              meta="pesquisas · 0"
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {surveys.map(s => <SurveyCard key={s.id} survey={s} />)}
          </div>
        )}
      </div>
    </div>
  )
}

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'

function NpsRow({
  label, count, total, dot,
}: { label: string; count: number; total: number; dot: string }) {
  const pct = total > 0 ? (count / total) * 100 : 0
  return (
    <div className="flex items-center gap-2.5 text-xs">
      <span className={cn('h-2 w-2 rounded-full shrink-0', dot)} aria-hidden />
      <span className="text-ink-500 flex-1">{label}</span>
      <span className="font-mono tabular-nums text-ink-700">{count}</span>
      <span className="font-mono tabular-nums text-ink-400 w-10 text-right">{pct.toFixed(0)}%</span>
    </div>
  )
}

function Stars({ score, size = 12 }: { score: number; size?: number }) {
  return (
    <div className="flex items-center gap-0.5" aria-label={`${score.toFixed(1)} de 5`}>
      {[1, 2, 3, 4, 5].map(n => (
        <Star key={n} size={size} strokeWidth={1.5}
          className={n <= Math.round(score) ? 'text-clay-400' : 'text-bone-300'}
          fill={n <= Math.round(score) ? 'currentColor' : 'none'} />
      ))}
    </div>
  )
}

function CategoryCard({
  icon, label, score,
}: {
  icon: React.ReactNode
  label: string
  score: number
}) {
  const tone = score >= 4.5 ? 'text-sage-600' : score >= 4 ? 'text-sage-500' : score >= 3 ? 'text-clay-500' : 'text-status-alert'
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className="text-ink-300 shrink-0">{icon}</span>
      </div>
      <div className="flex items-baseline gap-2 mt-3">
        <span className={cn('font-display text-[44px] leading-none tracking-[-0.03em] tabular-nums', tone)}>
          <CountUp value={score} format={n => n.toFixed(2)} />
        </span>
        <span className="font-mono text-xs text-ink-400">/ 5</span>
      </div>
      <div className="mt-3">
        <Stars score={score} />
      </div>
    </div>
  )
}

function SurveyCard({ survey }: { survey: Survey }) {
  const band = BAND_LABEL[survey.band]
  const scoreCls =
    survey.band === 'promoter' ? 'text-sage-600' :
    survey.band === 'detractor' ? 'text-status-alert' :
    survey.band === 'passive' ? 'text-ink-500' : 'text-ink-300'

  return (
    <Link href={`/manager/reviews/${survey.id}`}
      className="card-luxury hover-lift p-4 md:p-5 group block">
      <div className="flex items-start gap-4">
        <div className={cn('font-display text-[40px] leading-none tracking-[-0.03em] tabular-nums w-12 shrink-0 text-center', scoreCls)}>
          {survey.nps_score ?? '—'}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-ink-700 truncate transition-colors duration-mh-fast group-hover:text-sage-600">
              {survey.guest_name ?? 'Hóspede'}
            </span>
            <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', band.cls)}>
              {band.icon}
              {band.label}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-ink-400 flex-wrap">
            {survey.confirmation_code && <span>{survey.confirmation_code}</span>}
            {survey.sent_via && (
              <span className="inline-flex items-center gap-1">
                {CHANNEL_ICON[survey.sent_via]}
                {survey.sent_via}
              </span>
            )}
            <span>{relativeFromNow(survey.responded_at ?? survey.sent_at)}</span>
          </div>
          {survey.feedback && (
            <p className="mt-2.5 text-[13px] leading-relaxed text-ink-600 line-clamp-2">&ldquo;{survey.feedback}&rdquo;</p>
          )}
        </div>
        <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 shrink-0 mt-1 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </div>

      {survey.rating_avg !== null && (
        <div className="mt-4 pt-3 border-t border-bone-200 grid grid-cols-4 gap-2">
          <CategoryRow label="Quarto"  score={survey.rating_room} />
          <CategoryRow label="Atend."  score={survey.rating_staff} />
          <CategoryRow label="Café"    score={survey.rating_breakfast} />
          <CategoryRow label="Limpeza" score={survey.rating_cleanliness} />
        </div>
      )}
    </Link>
  )
}

function CategoryRow({ label, score }: { label: string; score: number | null }) {
  if (score === null) {
    return (
      <div>
        <div className="mono-label !text-[10px]">{label}</div>
        <div className="font-mono text-xs text-ink-300">—</div>
      </div>
    )
  }
  const tone = score >= 4 ? 'text-sage-600' : score >= 3 ? 'text-ink-500' : 'text-status-alert'
  return (
    <div>
      <div className="mono-label !text-[10px]">{label}</div>
      <div className={cn('font-mono text-xs font-medium flex items-center gap-1', tone)}>
        {score} <Star size={9} strokeWidth={1.5} fill="currentColor" />
      </div>
    </div>
  )
}
