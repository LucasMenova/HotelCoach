'use client'

/**
 * Pré-check-ins — manager review (Sprint 21 reescrita).
 *
 * KPIs (pendentes / aprovados / rejeitados / chegando hoje sem checkin)
 * + lista filtrada + ações inline (aprovar / rejeitar com motivo /
 * reenviar token).
 *
 * Backend: pre_checkin_dashboard, pre_checkin_list, approve_pre_checkin,
 * reject_pre_checkin, pre_checkin_resend_token (migrations 028+076).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Inbox, CheckCircle2, XCircle, RefreshCw, Send,
  ClipboardCheck, Calendar, Clock, AlertTriangle,
  Mail, Phone, FileText, MapPin, Users as UsersIcon, Plane,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { PreCheckinEvidence } from '@/components/checkin/PreCheckinEvidence'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  total: number
  pending_review: number
  approved: number
  rejected: number
  amended: number
  arriving_today_no_checkin: number
}

type PreCheckin = {
  id: string
  reservation_id: string
  confirmation_code: string | null
  check_in_date: string | null
  check_out_date: string | null
  days_to_arrival: number | null
  full_name: string
  document_type: string | null
  document_number: string | null
  date_of_birth: string | null
  email: string | null
  phone: string | null
  city: string | null
  state: string | null
  arrival_time_estimate: string | null
  travel_purpose: string | null
  travel_origin_city: string | null
  companions: { full_name?: string; document_number?: string }[]
  has_photo: boolean
  status: 'submitted' | 'approved' | 'rejected' | 'amended'
  submitted_at: string
  approved_at: string | null
  rejection_reason: string | null
  approved_by_name: string | null
}

const STATUS_LABEL: Record<PreCheckin['status'], { label: string; cls: string; icon: React.ReactNode }> = {
  submitted: { label: 'Aguardando review', cls: 'bg-status-attention-soft border-status-attention-border text-status-attention-text', icon: <Inbox size={11} strokeWidth={1.5} /> },
  approved:  { label: 'Aprovado',          cls: 'bg-status-ready-soft border-status-ready-border text-status-ready-text',             icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  rejected:  { label: 'Rejeitado',         cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',             icon: <XCircle size={11} strokeWidth={1.5} /> },
  amended:   { label: 'Corrigido',         cls: 'bg-status-progress-soft border-status-progress-border text-status-progress-text',    icon: <RefreshCw size={11} strokeWidth={1.5} /> },
}

function formatDateBR(d: string | null): string {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}

function formatRelative(d: string | null): string {
  if (!d) return '—'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / (1000 * 60 * 60 * 24))
  if (days < 0) return `em ${Math.abs(days)}d`
  if (days === 0) return 'hoje'
  if (days < 7) return `há ${days}d`
  return `há ${Math.floor(days / 7)}sem`
}

export default function PreCheckinsPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [items, setItems] = useState<PreCheckin[]>([])
  const [filter, setFilter] = useState<'all' | PreCheckin['status']>('submitted')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [dashRes, listRes] = await Promise.all([
        supabase.rpc('pre_checkin_dashboard', { p_property_id: propertyId }),
        supabase.rpc('pre_checkin_list', { p_property_id: propertyId, p_status: filter }),
      ])
      if (!dashRes.error) setDashboard(dashRes.data as Dashboard)
      if (listRes.error) {
        toast.error(listRes.error.message)
        setItems([])
      } else {
        const r = listRes.data as { ok: boolean; pre_checkins: PreCheckin[] } | null
        setItems(r?.pre_checkins ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, filter])

  usePageBootstrap(load, setLoading)

  const approve = async (id: string) => {
    setBusyId(id)
    const { data, error } = await supabase.rpc('approve_pre_checkin', { p_pre_checkin_id: id })
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success('Pré-check-in aprovado')
    load()
  }

  const reject = async (id: string) => {
    if (!rejectionReason.trim() || rejectionReason.trim().length < 3) {
      toast.error('Informe o motivo (3+ caracteres)')
      return
    }
    setBusyId(id)
    const { data, error } = await supabase.rpc('reject_pre_checkin', {
      p_pre_checkin_id: id, p_reason: rejectionReason.trim(),
    })
    setBusyId(null)
    setRejectingId(null)
    setRejectionReason('')
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success('Pré-check-in rejeitado')
    load()
  }

  const resend = async (reservationId: string) => {
    setBusyId(reservationId)
    const { data, error } = await supabase.rpc('pre_checkin_resend_token', { p_reservation_id: reservationId })
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; token: string; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success(`Novo link gerado · /checkin/${r.token.slice(0, 12)}…`)
  }

  return (
    <div className="min-h-screen">
      <Header title={tt('nav.preCheckins', 'Pré-check-ins')} />
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 md:px-10 lg:px-16 py-6 md:py-10 space-y-6">
        <Reveal>
          <p className="kicker">Antes da chegada</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-mh-display-l mt-2">
            Pré-check-ins
          </h1>
          <p className="text-sm text-ink-400 mt-2 max-w-xl">
            Dados enviados pelos hóspedes. Aprove ou peça correção antes do dia.
          </p>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <KpiTile icon={<Inbox size={16} strokeWidth={1.5} />}
            label="Aguardando review"
            value={dashboard?.pending_review ?? '—'}
            tone={dashboard && dashboard.pending_review > 0 ? 'attention' : 'neutral'}
            hint="precisa da sua aprovação" />
          <KpiTile icon={<CheckCircle2 size={16} strokeWidth={1.5} />}
            label="Aprovados"
            value={dashboard?.approved ?? '—'}
            tone="success" />
          <KpiTile icon={<XCircle size={16} strokeWidth={1.5} />}
            label="Rejeitados"
            value={dashboard?.rejected ?? '—'} />
          <KpiTile icon={<AlertTriangle size={16} strokeWidth={1.5} />}
            label="Chegam hoje sem check-in"
            value={dashboard?.arriving_today_no_checkin ?? '—'}
            tone={dashboard && dashboard.arriving_today_no_checkin > 0 ? 'alert' : 'neutral'}
            hint="reenviar link?" />
        </div>

        {/* Filtros */}
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filtro">
          {([
            { id: 'submitted', label: 'Aguardando', count: dashboard?.pending_review ?? 0 },
            { id: 'approved',  label: 'Aprovados',  count: dashboard?.approved ?? 0 },
            { id: 'rejected',  label: 'Rejeitados', count: dashboard?.rejected ?? 0 },
            { id: 'amended',   label: 'Corrigidos', count: dashboard?.amended ?? 0 },
            { id: 'all',       label: 'Todos',      count: dashboard?.total ?? 0 },
          ] as const).map(c => (
            <button
              key={c.id} onClick={() => setFilter(c.id)}
              aria-pressed={filter === c.id}
              className={cn(
                'tap-press text-xs px-3 py-1.5 rounded-full border inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh',
                filter === c.id
                  ? 'bg-ink-700 text-bone-50 border-ink-700 dark:bg-bone-100 dark:text-ink-700 dark:border-bone-100'
                  : 'glass-subtle border-transparent text-ink-500 hover:text-ink-700'
              )}
            >
              {c.label}
              <span className={cn('font-mono text-[10px] tabular-nums', filter === c.id ? 'opacity-70' : 'text-ink-300')}>{c.count}</span>
            </button>
          ))}
        </div>

        {/* Lista */}
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <span className="sr-only">Carregando…</span>
            {[0, 1, 2].map(i => <div key={i} className="h-36 rounded-[20px] skeleton-shimmer bg-bone-200" />)}
          </div>
        ) : items.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<ClipboardCheck size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nada aqui."
              description={filter === 'submitted'
                ? 'Nenhum pré-check-in aguardando aprovação.'
                : 'Sem registros pra esse filtro.'}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {items.map(item => (
              <PreCheckinCard
                key={item.id} item={item}
                busy={busyId === item.id || busyId === item.reservation_id}
                isRejecting={rejectingId === item.id}
                rejectionReason={rejectionReason}
                setRejectionReason={setRejectionReason}
                onStartReject={() => { setRejectingId(item.id); setRejectionReason('') }}
                onCancelReject={() => { setRejectingId(null); setRejectionReason('') }}
                onApprove={() => approve(item.id)}
                onReject={() => reject(item.id)}
                onResend={() => resend(item.reservation_id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function KpiTile({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  tone?: 'attention' | 'alert' | 'success' | 'neutral'
}) {
  const cls = tone === 'attention' ? 'text-clay-600' :
              tone === 'alert' ? 'text-status-alert-text' :
              tone === 'success' ? 'text-sage-600' :
              'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className={cn('flex items-center gap-1.5', cls)}>
        {icon}<span className="kicker !text-[10px] !text-current truncate">{label}</span>
      </div>
      <div className="font-display text-[32px] leading-none tracking-[-0.02em] tabular-nums text-ink-700 mt-2.5">
        {typeof value === 'number' ? <CountUp value={value} /> : value}
      </div>
      {hint && <div className="text-[11px] text-ink-400 mt-1.5">{hint}</div>}
    </div>
  )
}

function PreCheckinCard({
  item, busy, isRejecting, rejectionReason, setRejectionReason,
  onStartReject, onCancelReject, onApprove, onReject, onResend,
}: {
  item: PreCheckin
  busy: boolean
  isRejecting: boolean
  rejectionReason: string
  setRejectionReason: (s: string) => void
  onStartReject: () => void
  onCancelReject: () => void
  onApprove: () => void
  onReject: () => void
  onResend: () => void
}) {
  const status = STATUS_LABEL[item.status]
  const [showEvidence, setShowEvidence] = useState(false)
  const arrivalSoon = item.days_to_arrival !== null && item.days_to_arrival <= 1

  return (
    <div className={cn('card-luxury p-4 sm:p-5 overflow-hidden', arrivalSoon && item.status === 'submitted' && 'border-clay-300/70')}>
      {arrivalSoon && item.status === 'submitted' && (
        <span className="absolute left-0 top-4 bottom-4 w-[3px] rounded-full bg-clay-400" aria-hidden />
      )}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <h3 className="font-display text-[19px] text-ink-700 truncate">{item.full_name}</h3>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', status.cls)}>
              {status.icon}
              {status.label}
            </span>
            {arrivalSoon && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-clay-50 border border-clay-200 text-clay-600 inline-flex items-center gap-1">
                <Clock size={10} strokeWidth={1.5} />
                {item.days_to_arrival === 0 ? 'chega hoje' : 'chega amanhã'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-[11px] text-ink-500 flex-wrap">
            {item.confirmation_code && (
              <Link href={`/manager/reservations/${item.reservation_id}`}
                className="font-mono tracking-[0.04em] text-ink-600 hover:text-sage-600 transition-colors duration-mh-fast">
                {item.confirmation_code}
              </Link>
            )}
            {item.check_in_date && (
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Calendar size={10} strokeWidth={1.5} />
                {formatDateBR(item.check_in_date)} → {formatDateBR(item.check_out_date)}
              </span>
            )}
            <span className="mono-label !text-[10px]">enviado {formatRelative(item.submitted_at)}</span>
          </div>
        </div>
      </div>

      {/* Detalhes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2.5 pt-3 border-t border-bone-200 text-[12px] text-ink-500">
        {item.document_number && (
          <div className="inline-flex items-center gap-1.5">
            <FileText size={11} strokeWidth={1.5} className="text-ink-400" />
            {item.document_type?.toUpperCase()} {item.document_number}
            {item.has_photo && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-status-ready-soft text-status-ready-text border border-status-ready-border">
                com foto
              </span>
            )}
          </div>
        )}
        {item.email && (
          <div className="inline-flex items-center gap-1.5 truncate">
            <Mail size={11} strokeWidth={1.5} className="text-ink-400" />
            <span className="truncate">{item.email}</span>
          </div>
        )}
        {item.phone && (
          <div className="inline-flex items-center gap-1.5">
            <Phone size={11} strokeWidth={1.5} className="text-ink-400" />
            {item.phone}
          </div>
        )}
        {(item.city || item.state) && (
          <div className="inline-flex items-center gap-1.5">
            <MapPin size={11} strokeWidth={1.5} className="text-ink-400" />
            {[item.city, item.state].filter(Boolean).join('/')}
          </div>
        )}
        {item.travel_origin_city && (
          <div className="inline-flex items-center gap-1.5">
            <Plane size={11} strokeWidth={1.5} className="text-ink-400" />
            vindo de {item.travel_origin_city}
            {item.travel_purpose && ` · ${item.travel_purpose}`}
          </div>
        )}
        {item.arrival_time_estimate && (
          <div className="inline-flex items-center gap-1.5">
            <Clock size={11} strokeWidth={1.5} className="text-ink-400" />
            chegada às {item.arrival_time_estimate}
          </div>
        )}
        {item.companions.length > 0 && (
          <div className="inline-flex items-center gap-1.5 col-span-full">
            <UsersIcon size={11} strokeWidth={1.5} className="text-ink-400" />
            {item.companions.length} {item.companions.length === 1 ? 'acompanhante' : 'acompanhantes'}:
            <span className="text-ink-700">
              {item.companions.map(c => c.full_name).filter(Boolean).join(', ')}
            </span>
          </div>
        )}
      </div>

      {/* Rejection reason / approval audit */}
      {item.status === 'rejected' && item.rejection_reason && (
        <div className="mt-3 px-3 py-2.5 rounded-[14px] bg-status-alert-soft border border-status-alert-border text-[12px] text-status-alert-text">
          <span className="font-medium">Motivo da rejeição:</span> {item.rejection_reason}
        </div>
      )}
      {item.status === 'approved' && item.approved_by_name && (
        <div className="mt-3 mono-label !text-[10.5px] !normal-case !tracking-[0.03em]">
          Aprovado por {item.approved_by_name} · {formatRelative(item.approved_at)}
        </div>
      )}

      {/* Actions */}
      {(item.status === 'submitted' || item.status === 'amended') && !isRejecting && (
        <div className="mt-4 pt-3 border-t border-bone-200 flex items-center gap-2 justify-end flex-wrap">
          <button onClick={onResend} disabled={busy}
            className="cc-btn-ghost !px-3 !py-1.5 !text-xs inline-flex items-center gap-1">
            <Send size={12} strokeWidth={1.5} /> Reenviar link
          </button>
          <button onClick={onStartReject} disabled={busy}
            className="cc-btn-ghost !px-3 !py-1.5 !text-xs inline-flex items-center gap-1 !text-status-alert-text hover:!bg-status-alert-soft">
            <XCircle size={12} strokeWidth={1.5} /> Rejeitar
          </button>
          <button onClick={onApprove} disabled={busy}
            className="cc-btn-primary !px-4 !py-1.5 !text-xs inline-flex items-center gap-1">
            <CheckCircle2 size={12} strokeWidth={1.5} /> Aprovar
          </button>
        </div>
      )}

      {/* Reject inline form */}
      {isRejecting && (
        <div className="mt-4 pt-3 border-t border-bone-200 space-y-2 animate-fade-in">
          <label className="cc-label">Motivo da rejeição</label>
          <textarea
            className="input min-h-[60px]"
            placeholder="Ex: Foto do documento ilegível. Por favor reenvie."
            value={rejectionReason}
            onChange={e => setRejectionReason(e.target.value)}
            autoFocus />
          <div className="flex items-center justify-end gap-2">
            <button onClick={onCancelReject}
              className="cc-btn-ghost !px-3 !py-1.5 !text-xs">Cancelar</button>
            <button onClick={onReject}
              disabled={busy || rejectionReason.trim().length < 3}
              className="cc-btn-attention !px-3.5 !py-1.5 !text-xs inline-flex items-center gap-1">
              <XCircle size={12} strokeWidth={1.5} />
              Confirmar rejeição
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 pt-3 border-t border-bone-200">
        <button type="button" onClick={() => setShowEvidence(v => !v)} aria-expanded={showEvidence}
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs inline-flex items-center gap-1">
          <FileText size={12} strokeWidth={1.5} /> {showEvidence ? 'Ocultar evidências' : 'Ver evidências'}
        </button>
        {showEvidence && (
          <div className="mt-3">
            <PreCheckinEvidence reservationId={item.reservation_id} />
          </div>
        )}
      </div>
    </div>
  )
}
