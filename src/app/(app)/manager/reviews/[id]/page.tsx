'use client'

/**
 * Detalhe de review — feedback completo + ratings + link pra reserva e hóspede.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Star, Mail, MessageCircle, Smartphone,
  Sparkles, AlertTriangle, Minus, Inbox, ChevronRight,
  BedDouble, Users as UsersIcon, Coffee, ShieldCheck, Calendar,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { ReviewReplyDraft } from '@/components/ai/ReviewReplyDraft'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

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
  promoter:  { label: 'Promotor',  cls: 'bg-sage-50 border-sage-200 text-sage-700',   icon: <Sparkles size={12} strokeWidth={1.5} /> },
  passive:   { label: 'Passivo',   cls: 'bg-bone-100 border-bone-200 text-ink-500',   icon: <Minus size={12} strokeWidth={1.5} /> },
  detractor: { label: 'Detrator',  cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',   icon: <AlertTriangle size={12} strokeWidth={1.5} /> },
  pending:   { label: 'Pendente',  cls: 'bg-bone-100 border-bone-200 text-ink-400',    icon: <Inbox size={12} strokeWidth={1.5} /> },
}

const CHANNEL_ICON: Record<NonNullable<Survey['sent_via']>, React.ReactNode> = {
  email:    <Mail size={12} strokeWidth={1.5} />,
  whatsapp: <MessageCircle size={12} strokeWidth={1.5} />,
  sms:      <Smartphone size={12} strokeWidth={1.5} />,
}

function formatDateTimeBR(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d)
  return `${dt.toLocaleDateString(getBcpLocaleNow())} ${dt.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`
}

export default function ReviewDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const surveyId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const [survey, setSurvey] = useState<Survey | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !surveyId) return
    setLoading(true)
    // Reusa survey_list e filtra (RPC retorna todas, escolhemos a desejada)
    const { data, error } = await supabase.rpc('survey_list', {
      p_property_id: propertyId, p_band: 'all',
    })
    setLoading(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; surveys: Survey[] } | null
    const found = (r?.surveys ?? []).find(s => s.id === surveyId)
    setSurvey(found ?? null)
  }, [propertyId, surveyId])

  usePageBootstrap(load, setLoading)

  if (loading) {
    return (
      <div className="page-enter min-h-screen">
        <Header title="Review" />
        <div className="mx-auto max-w-3xl px-5 md:px-10 py-8 space-y-5" aria-busy="true" aria-live="polite">
          <div className="h-4 w-20 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-32 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-64 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <span className="sr-only">Carregando avaliação</span>
        </div>
      </div>
    )
  }

  if (!survey) {
    return (
      <div className="page-enter min-h-screen">
        <Header title="Review" />
        <div className="mx-auto max-w-3xl px-5 md:px-10 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<Inbox size={24} strokeWidth={1.5} />}
              title="Avaliação não encontrada."
              description="Ela pode ter expirado ou pertencer a outra propriedade."
              meta={`pesquisa · ${surveyId.slice(0, 12) || '—'}`}
              action={
                <button onClick={() => router.push('/manager/reviews')} className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} /> Voltar às avaliações
                </button>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const band = BAND_LABEL[survey.band]
  const npsCls =
    survey.nps_score === null ? 'text-ink-700' :
    survey.nps_score >= 9 ? 'text-sage-600' :
    survey.nps_score >= 7 ? 'text-clay-500' :
                             'text-status-alert'

  return (
    <div className="page-enter min-h-screen">
      <Header title="Review" />
      <div className="mx-auto max-w-3xl px-5 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/reviews')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast">
          <ArrowLeft size={14} strokeWidth={1.5} /> Avaliações
        </button>

        {/* Cabeçalho */}
        <Reveal>
          <div className="card-luxury p-5 md:p-6">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="kicker mb-2">Pesquisa pós-estadia</p>
                <h1 className="font-display text-[30px] leading-tight text-ink-700">
                  {survey.guest_name ?? 'Hóspede'}
                </h1>
                <div className="mt-2 flex items-center gap-3 flex-wrap font-mono text-[11px] text-ink-400">
                  {survey.confirmation_code && (
                    <Link href={`/manager/reservations/${survey.reservation_id}`}
                      className="inline-flex items-center gap-1 hover:text-sage-600 transition-colors duration-mh-fast">
                      <Calendar size={11} strokeWidth={1.5} />
                      <span>{survey.confirmation_code}</span>
                    </Link>
                  )}
                  {survey.sent_via && (
                    <span className="inline-flex items-center gap-1">
                      {CHANNEL_ICON[survey.sent_via]} {survey.sent_via}
                    </span>
                  )}
                  {survey.responded_at && (
                    <span>respondido · {formatDateTimeBR(survey.responded_at)}</span>
                  )}
                </div>
              </div>
              <span className={cn('text-[11px] px-3 py-1 rounded-full border inline-flex items-center gap-1.5', band.cls)}>
                {band.icon}
                {band.label}
              </span>
            </div>

            {survey.guest_id && (
              <Link href={`/manager/guests/${survey.guest_id}`}
                className="mt-4 inline-flex items-center gap-1 text-xs text-sage-600 hover:text-sage-700 transition-colors duration-mh-fast group">
                Perfil do hóspede
                <ChevronRight size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
              </Link>
            )}
          </div>
        </Reveal>

        {/* NPS hero */}
        {survey.nps_score !== null && (
          <Reveal delay={0.05}>
            <div className="card-luxury liquid-edge p-6 md:p-8 text-center">
              <div className="kicker">Recomendaria o hotel?</div>
              <div className={cn('mt-4 font-display text-[112px] md:text-[136px] leading-[0.85] tracking-[-0.05em] tabular-nums', npsCls)}>
                <CountUp value={survey.nps_score} />
                <span className="text-[36px] md:text-[44px] tracking-[-0.02em] text-ink-300">/10</span>
              </div>
              <div className="flex items-end justify-center gap-1.5 mt-6" aria-hidden>
                {Array.from({ length: 11 }).map((_, i) => (
                  <div key={i} className={cn(
                    'w-2.5 rounded-full transition-all duration-mh-base ease-mh',
                    i === survey.nps_score ? 'h-9' : 'h-6',
                    i === survey.nps_score
                      ? (i <= 6 ? 'bg-status-alert' : i <= 8 ? 'bg-clay-400' : 'bg-sage-500')
                      : i <= 6 ? 'bg-status-alert/20' : i <= 8 ? 'bg-clay-400/20' : 'bg-sage-500/20'
                  )} />
                ))}
              </div>
              <div className="flex items-center justify-between max-w-xs mx-auto mt-2 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-400">
                <span>0 · não</span>
                <span>10 · com certeza</span>
              </div>
            </div>
          </Reveal>
        )}

        {/* Categorias */}
        {survey.rating_avg !== null && (
          <Reveal delay={0.1}>
            <section>
              <div className="flex items-center gap-3 mb-3">
                <h2 className="kicker">Por categoria</h2>
                <div className="flex-1 cc-rule" />
                <span className="mono-label">média {survey.rating_avg.toFixed(1)}</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <CategoryDetail icon={<BedDouble size={15} strokeWidth={1.5} />}
                  label="Quarto"        score={survey.rating_room} />
                <CategoryDetail icon={<UsersIcon size={15} strokeWidth={1.5} />}
                  label="Atendimento"   score={survey.rating_staff} />
                <CategoryDetail icon={<Coffee size={15} strokeWidth={1.5} />}
                  label="Café da manhã" score={survey.rating_breakfast} />
                <CategoryDetail icon={<ShieldCheck size={15} strokeWidth={1.5} />}
                  label="Limpeza"       score={survey.rating_cleanliness} />
              </div>
            </section>
          </Reveal>
        )}

        {/* Comentário */}
        <Reveal delay={0.15}>
          {survey.feedback ? (
            <div className="card-luxury p-6 md:p-7">
              <p className="kicker mb-3">Comentário</p>
              <blockquote className="font-display text-xl md:text-[22px] leading-snug text-ink-700">
                &ldquo;{survey.feedback}&rdquo;
              </blockquote>
            </div>
          ) : (
            <div className="card-luxury">
              <EmptyState
                title={survey.status === 'responded' ? 'Respondeu sem comentário.' : 'Aguardando resposta.'}
                meta={survey.status === 'responded' ? 'comentário · vazio' : `enviada · ${formatDateTimeBR(survey.sent_at)}`}
                className="py-10"
              />
            </div>
          )}
        </Reveal>

        {propertyId && (
          <Reveal delay={0.2}>
            <ReviewReplyDraft propertyId={propertyId} surveyId={survey.id} responded={survey.status === 'responded'} />
          </Reveal>
        )}
      </div>
    </div>
  )
}

function CategoryDetail({
  icon, label, score,
}: { icon: React.ReactNode; label: string; score: number | null }) {
  if (score === null) {
    return (
      <div className="card-luxury p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="kicker">{label}</span>
          <span className="text-ink-300 shrink-0">{icon}</span>
        </div>
        <div className="mono-label mt-4">não avaliado</div>
      </div>
    )
  }
  const tone = score >= 4.5 ? 'text-sage-600' : score >= 4 ? 'text-sage-500' : score >= 3 ? 'text-clay-500' : 'text-status-alert'
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className="text-ink-300 shrink-0">{icon}</span>
      </div>
      <div className="flex items-baseline gap-2 mt-3">
        <span className={cn('font-display text-[44px] leading-none tracking-[-0.03em] tabular-nums', tone)}>{score}</span>
        <span className="font-mono text-xs text-ink-400">/ 5</span>
      </div>
      <div className="flex items-center gap-0.5 mt-3" aria-label={`${score} de 5`}>
        {[1, 2, 3, 4, 5].map(n => (
          <Star key={n} size={14} strokeWidth={1.5}
            className={n <= score ? 'text-clay-400' : 'text-bone-300'}
            fill={n <= score ? 'currentColor' : 'none'} />
        ))}
      </div>
    </div>
  )
}
