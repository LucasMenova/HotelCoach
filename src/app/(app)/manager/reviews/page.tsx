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
  detractor: { label: 'Detrator',  cls: 'bg-clay-50 border-clay-300 text-clay-700',   icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
  pending:   { label: 'Pendente',  cls: 'bg-bone-50 border-bone-200 text-ink-400',    icon: <Inbox size={11} strokeWidth={1.5} /> },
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
  return            { cls: 'text-clay-700', label: 'Crítico' }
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
    if (authLoading || !currentUser || !propertyId) return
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
  }, [propertyId, authLoading, currentUser, filter])

  usePageBootstrap(load, setLoading)

  const tone = dashboard ? npsTone(dashboard.nps_score) : null

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Reviews / NPS" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Pesquisa pós-estadia
          </h1>
          <p className="text-sm text-ink-400">
            NPS, satisfação por categoria e feedback aberto. {dashboard ? `${dashboard.total_responded} respostas de ${dashboard.total_sent} envios (${dashboard.response_rate}%).` : ''}
          </p>
        </div>

        {/* Hero NPS + categorias */}
        {dashboard && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* NPS hero */}
            <div className="card-luxury p-5 lg:row-span-2">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[11px] uppercase tracking-wider text-ink-400">NPS Score</span>
                {tone && <span className={cn('text-[10px] px-2 py-0.5 rounded-full border bg-bone-50 border-bone-200', tone.cls)}>{tone.label}</span>}
              </div>
              <div className={cn('font-display text-6xl mb-2', tone?.cls ?? 'text-ink-700')}>
                {dashboard.nps_score > 0 ? '+' : ''}{dashboard.nps_score}
              </div>
              <div className="text-xs text-ink-400 mb-4">range -100 a +100</div>

              {/* Distribution bar */}
              <div className="space-y-2 mb-4">
                <NpsBar label="Promotores" count={dashboard.promoters} total={dashboard.total_responded} cls="bg-sage-500" />
                <NpsBar label="Passivos"   count={dashboard.passives}   total={dashboard.total_responded} cls="bg-bone-300" />
                <NpsBar label="Detratores" count={dashboard.detractors} total={dashboard.total_responded} cls="bg-clay-500" />
              </div>

              <div className="pt-4 border-t border-bone-100 grid grid-cols-2 gap-3 text-xs text-ink-500">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-ink-400">Respondidas</div>
                  <div className="text-ink-700 font-medium">{dashboard.total_responded}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-ink-400">Taxa de resposta</div>
                  <div className="text-ink-700 font-medium">{dashboard.response_rate}%</div>
                </div>
              </div>
            </div>

            {/* Categorias */}
            <CategoryCard icon={<BedDouble size={14} strokeWidth={1.5} />}
              label="Quarto"        score={dashboard.avg_room} />
            <CategoryCard icon={<UsersIcon size={14} strokeWidth={1.5} />}
              label="Atendimento"   score={dashboard.avg_staff} />
            <CategoryCard icon={<Coffee size={14} strokeWidth={1.5} />}
              label="Café da manhã" score={dashboard.avg_breakfast} />
            <CategoryCard icon={<ShieldCheck size={14} strokeWidth={1.5} />}
              label="Limpeza"       score={dashboard.avg_cleanliness} />
          </div>
        )}

        {/* Filter chips */}
        <div className="flex items-center gap-2 flex-wrap">
          {([
            { id: 'all',       label: 'Todas',     count: dashboard ? dashboard.total_sent : 0 },
            { id: 'promoter',  label: 'Promotores', count: dashboard?.promoters ?? 0,  tone: 'sage' as const },
            { id: 'passive',   label: 'Passivos',   count: dashboard?.passives ?? 0,   tone: 'neutral' as const },
            { id: 'detractor', label: 'Detratores', count: dashboard?.detractors ?? 0, tone: 'clay' as const },
            { id: 'pending',   label: 'Pendentes',  count: dashboard ? dashboard.total_sent - dashboard.total_responded : 0 },
          ] as const).map(c => (
            <button
              key={c.id} onClick={() => setFilter(c.id as 'all' | Survey['band'])}
              className={cn(
                'text-xs px-3 py-1.5 rounded-full border transition-colors',
                filter === c.id
                  ? 'bg-ink-700 text-bone-50 border-ink-700'
                  : 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300'
              )}
            >
              {c.label} · {c.count}
            </button>
          ))}
        </div>

        {/* Lista */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : surveys.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Heart size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nenhuma pesquisa por aqui."
              description="Ainda não há respostas pra esse filtro."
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

function NpsBar({
  label, count, total, cls,
}: { label: string; count: number; total: number; cls: string }) {
  const pct = total > 0 ? (count / total) * 100 : 0
  return (
    <div>
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-ink-500">{label}</span>
        <span className="text-ink-700 font-medium">{count} ({pct.toFixed(0)}%)</span>
      </div>
      <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
        <div className={cn('h-full rounded-full', cls)} style={{ width: `${pct}%` }} />
      </div>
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
  const tone = score >= 4.5 ? 'text-sage-600' : score >= 4 ? 'text-sage-500' : score >= 3 ? 'text-clay-500' : 'text-clay-700'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400 mb-2">
        {icon}
        <span>{label}</span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className={cn('font-display text-3xl', tone)}>{score.toFixed(2)}</span>
        <span className="text-xs text-ink-400">/ 5</span>
      </div>
      <div className="flex items-center gap-0.5 mt-2">
        {[1, 2, 3, 4, 5].map(n => (
          <Star key={n} size={12} strokeWidth={1.5}
            className={n <= Math.round(score) ? 'text-clay-400' : 'text-bone-300'}
            fill={n <= Math.round(score) ? '#CC8B62' : 'none'} />
        ))}
      </div>
    </div>
  )
}

function SurveyCard({ survey }: { survey: Survey }) {
  const band = BAND_LABEL[survey.band]

  return (
    <Link href={`/manager/reviews/${survey.id}`}
      className="card-luxury p-4 hover:border-sage-300 transition-colors group">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="text-sm font-medium text-ink-700 truncate">
              {survey.guest_name ?? 'Hóspede'}
            </span>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', band.cls)}>
              {band.icon}
              {band.label}
            </span>
            {survey.nps_score !== null && (
              <span className="text-[11px] font-mono text-ink-500">NPS {survey.nps_score}</span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-ink-400 flex-wrap">
            {survey.confirmation_code && (
              <span className="font-mono">{survey.confirmation_code}</span>
            )}
            {survey.sent_via && (
              <span className="inline-flex items-center gap-1">
                {CHANNEL_ICON[survey.sent_via]}
                {survey.sent_via}
              </span>
            )}
            <span>{relativeFromNow(survey.responded_at ?? survey.sent_at)}</span>
          </div>
        </div>
        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-500 flex-shrink-0 mt-0.5" />
      </div>

      {survey.feedback && (
        <p className="text-xs text-ink-600 italic line-clamp-2 mb-2">"{survey.feedback}"</p>
      )}

      {survey.rating_avg !== null && (
        <div className="pt-2 border-t border-bone-100 grid grid-cols-4 gap-2 text-[10px]">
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
        <div className="text-ink-400 uppercase tracking-wider">{label}</div>
        <div className="text-ink-300">—</div>
      </div>
    )
  }
  const tone = score >= 4 ? 'text-sage-600' : score >= 3 ? 'text-ink-500' : 'text-clay-600'
  return (
    <div>
      <div className="text-ink-400 uppercase tracking-wider">{label}</div>
      <div className={cn('font-medium flex items-center gap-0.5', tone)}>
        {score} <Star size={9} strokeWidth={1.5} fill="currentColor" />
      </div>
    </div>
  )
}
