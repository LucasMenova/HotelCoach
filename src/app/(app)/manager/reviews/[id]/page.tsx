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
  detractor: { label: 'Detrator',  cls: 'bg-clay-50 border-clay-300 text-clay-700',   icon: <AlertTriangle size={12} strokeWidth={1.5} /> },
  pending:   { label: 'Pendente',  cls: 'bg-bone-50 border-bone-200 text-ink-400',    icon: <Inbox size={12} strokeWidth={1.5} /> },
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
      <div className="page-enter min-h-screen glass-canvas">
        <Header title="Review" />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!survey) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title="Review" />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">
          Review não encontrada.
        </div>
      </div>
    )
  }

  const band = BAND_LABEL[survey.band]

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Review" />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/reviews')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className="card-luxury p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h1 className="font-display text-[22px] text-ink-700 mb-1">
                {survey.guest_name ?? 'Hóspede'}
              </h1>
              <div className="flex items-center gap-2 flex-wrap text-xs text-ink-500">
                {survey.confirmation_code && (
                  <Link href={`/manager/reservations/${survey.reservation_id}`}
                    className="inline-flex items-center gap-1 hover:text-sage-600 hover:underline">
                    <Calendar size={11} strokeWidth={1.5} />
                    <span className="font-mono">{survey.confirmation_code}</span>
                  </Link>
                )}
                {survey.sent_via && (
                  <span className="inline-flex items-center gap-1">
                    {CHANNEL_ICON[survey.sent_via]} {survey.sent_via}
                  </span>
                )}
                {survey.responded_at && (
                  <span>respondido em {formatDateTimeBR(survey.responded_at)}</span>
                )}
              </div>
            </div>
            <span className={cn('text-[11px] px-3 py-1 rounded-full border inline-flex items-center gap-1', band.cls)}>
              {band.icon}
              {band.label}
            </span>
          </div>

          {survey.guest_id && (
            <Link href={`/manager/guests/${survey.guest_id}`}
              className="text-xs text-sage-600 hover:underline inline-flex items-center gap-1">
              Ver perfil completo do hóspede <ChevronRight size={11} strokeWidth={1.5} />
            </Link>
          )}
        </div>

        {/* NPS hero */}
        {survey.nps_score !== null && (
          <div className="card-luxury p-6 text-center">
            <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-2">Recomenda o hotel?</div>
            <div className={cn(
              'font-display text-7xl mb-2',
              survey.nps_score >= 9 ? 'text-sage-600' :
              survey.nps_score >= 7 ? 'text-clay-500' :
                                       'text-clay-700'
            )}>
              {survey.nps_score}<span className="text-3xl text-ink-400">/10</span>
            </div>
            <div className="flex items-center justify-center gap-1 mt-3">
              {Array.from({ length: 11 }).map((_, i) => (
                <div key={i} className={cn(
                  'w-2 h-6 rounded',
                  i === survey.nps_score
                    ? 'bg-ink-700'
                    : i <= 6 ? 'bg-clay-200' : i <= 8 ? 'bg-bone-200' : 'bg-sage-200'
                )} />
              ))}
            </div>
            <div className="flex items-center justify-between text-[10px] text-ink-400 mt-1 max-w-md mx-auto">
              <span>0 — não recomendaria</span>
              <span>10 — com certeza</span>
            </div>
          </div>
        )}

        {/* Categorias */}
        {survey.rating_avg !== null && (
          <div>
            <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3">Avaliação por categoria</h3>
            <div className="grid grid-cols-2 gap-3">
              <CategoryDetail icon={<BedDouble size={16} strokeWidth={1.5} />}
                label="Quarto"        score={survey.rating_room} />
              <CategoryDetail icon={<UsersIcon size={16} strokeWidth={1.5} />}
                label="Atendimento"   score={survey.rating_staff} />
              <CategoryDetail icon={<Coffee size={16} strokeWidth={1.5} />}
                label="Café da manhã" score={survey.rating_breakfast} />
              <CategoryDetail icon={<ShieldCheck size={16} strokeWidth={1.5} />}
                label="Limpeza"       score={survey.rating_cleanliness} />
            </div>
          </div>
        )}

        {/* Feedback */}
        {survey.feedback ? (
          <div className="card-luxury p-5">
            <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-2">Comentário</h3>
            <p className="text-sm text-ink-700 italic leading-relaxed">
              "{survey.feedback}"
            </p>
          </div>
        ) : survey.status === 'responded' ? (
          <div className="card-luxury p-5 text-center text-xs text-ink-400">
            O hóspede respondeu sem comentário escrito.
          </div>
        ) : (
          <div className="card-luxury p-5 text-center text-xs text-ink-400">
            Aguardando resposta do hóspede.
          </div>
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
      <div className="card-luxury p-4">
        <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400 mb-1">
          {icon}<span>{label}</span>
        </div>
        <div className="text-ink-400 text-sm">Não avaliado</div>
      </div>
    )
  }
  const tone = score >= 4.5 ? 'text-sage-600' : score >= 4 ? 'text-sage-500' : score >= 3 ? 'text-clay-500' : 'text-clay-700'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400 mb-1">
        {icon}<span>{label}</span>
      </div>
      <div className="flex items-baseline gap-2 mb-2">
        <span className={cn('font-display text-2xl', tone)}>{score}</span>
        <span className="text-xs text-ink-400">/ 5</span>
      </div>
      <div className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map(n => (
          <Star key={n} size={14} strokeWidth={1.5}
            className={n <= score ? 'text-clay-400' : 'text-bone-300'}
            fill={n <= score ? '#CC8B62' : 'none'} />
        ))}
      </div>
    </div>
  )
}
