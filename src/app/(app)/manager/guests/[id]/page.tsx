'use client'

/**
 * Detalhe do hóspede — perfil + timeline de estadias + próxima reserva +
 * controle de loyalty tier (override manual do gerente).
 *
 * Versão Sprint 16: tudo via guest_crm_detail (uma chamada agrega tudo)
 * + guest_set_loyalty_tier (override manual do tier).
 *
 * A versão anterior fazia 3 queries separadas no client e replicava
 * lógica de agregação — agora vive 100% no DB pra performance e
 * consistência com a página de lista.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Crown, Mail, Phone, MapPin, FileText, Calendar, Cake,
  BedDouble, Wallet, TrendingUp, Clock, AlertTriangle, Save,
  CheckCircle2, XCircle, UserX, ChevronRight,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { GuestCrmPanel } from '@/components/crm/GuestCrmPanel'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Guest = {
  id: string
  full_name: string
  email: string | null
  phone: string | null
  document_number: string | null
  document_type: string | null
  date_of_birth: string | null
  nationality: string | null
  city: string | null
  state: string | null
  country: string | null
  loyalty_tier: 'bronze' | 'silver' | 'gold' | 'vip' | null
  marketing_opt_in: boolean
  notes: string | null
  created_at: string
}

type Stats = {
  stays_count: number
  total_nights: number
  ltv: number
  avg_adr: number
  first_stay: string | null
  last_stay: string | null
  no_show_count: number
  cancel_count: number
}

type HistoryItem = {
  reservation_id: string
  confirmation_code: string
  status: string
  check_in_date: string
  check_out_date: string
  nights: number
  room_type_name: string | null
  room_number: string | null
  rate_amount: number
  total_amount: number
  created_at: string
}

type NextReservation = {
  reservation_id: string
  confirmation_code: string
  status: string
  check_in_date: string
  check_out_date: string
  room_type_name: string | null
  room_number: string | null
} | null

type DetailResult = {
  ok: boolean
  guest: Guest
  stats: Stats
  history: HistoryItem[]
  next_reservation: NextReservation
  error?: string
}

const TIER_LABEL: Record<NonNullable<Guest['loyalty_tier']> | 'auto', string> = {
  auto:   'Automático',
  bronze: 'Bronze',
  silver: 'Prata',
  gold:   'Ouro',
  vip:    'VIP',
}

const STATUS_LABEL: Record<string, { label: string; cls: string; icon?: React.ReactNode }> = {
  tentative:    { label: 'Tentativa',     cls: 'bg-status-attention-soft border-status-attention-border text-status-attention-text' },
  confirmed:    { label: 'Confirmada',    cls: 'bg-status-progress-soft border-status-progress-border text-status-progress-text' },
  checked_in:   { label: 'Check-in',      cls: 'bg-status-ready border-status-ready text-bone-50',                              icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  checked_out:  { label: 'Concluída',     cls: 'bg-bone-200 border-bone-300 text-ink-500',                                      icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  no_show:      { label: 'No-show',       cls: 'bg-clay-50 border-clay-200 text-clay-600',                                      icon: <UserX size={11} strokeWidth={1.5} /> },
  cancelled:    { label: 'Cancelada',     cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',        icon: <XCircle size={11} strokeWidth={1.5} /> },
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function formatDateBR(d: string | null): string {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}

type HistorySummary = {
  ok: boolean
  total_visits: number
  total_nights: number
  total_spent: number
  avg_lead_time_days: number
  channels: Record<string, number>
  top_room_types: Array<{ room_type_id: string; name: string; visits: number }>
}

export default function GuestDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const guestId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<DetailResult | null>(null)
  const [tierSaving, setTierSaving] = useState(false)
  const [editingNotes, setEditingNotes] = useState(false)
  const [notesDraft, setNotesDraft] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)
  const [historySummary, setHistorySummary] = useState<HistorySummary | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !guestId) return
    setLoading(true)
    try {
      const [{ data: r, error }, hist] = await Promise.all([
        supabase.rpc('guest_crm_detail', { p_property_id: propertyId, p_guest_id: guestId }),
        supabase.rpc('guest_history_summary', { p_guest_id: guestId }),
      ])
      if (error) { toast.error(error.message); return }
      const result = r as DetailResult | null
      if (!result?.ok) { toast.error(result?.error ?? 'Erro'); return }
      setData(result)
      setNotesDraft(result.guest.notes ?? '')
      const h = hist.data as HistorySummary | null
      setHistorySummary(h?.ok ? h : null)
    } finally {
      setLoading(false)
    }
  }, [authLoading, currentUser, propertyId, guestId])

  usePageBootstrap(load, setLoading)

  const setTier = async (tier: 'bronze' | 'silver' | 'gold' | 'vip' | null) => {
    if (!propertyId) return
    setTierSaving(true)
    const { data: r, error } = await supabase.rpc('guest_set_loyalty_tier', {
      p_property_id: propertyId, p_guest_id: guestId, p_tier: tier,
    })
    setTierSaving(false)
    if (error) { toast.error(error.message); return }
    const result = r as { ok: boolean; error?: string } | null
    if (!result?.ok) { toast.error(result?.error ?? 'Erro'); return }
    toast.success(tier ? `Definido como ${TIER_LABEL[tier]}` : 'Voltou pro automático')
    load()
  }

  const saveNotes = async () => {
    if (!propertyId) return
    setSavingNotes(true)
    const { error } = await supabase.from('hotel_guests')
      .update({ notes: notesDraft.trim() || null, updated_at: new Date().toISOString() })
      .eq('id', guestId).eq('property_id', propertyId)
    setSavingNotes(false)
    if (error) { toast.error(error.message); return }
    toast.success('Notas salvas')
    setEditingNotes(false)
    load()
  }

  if (loading) {
    return (
      <div className="min-h-screen">
        <Header title={tt('nav.guest', 'Hóspede')} />
        <div className="mx-auto max-w-4xl px-4 sm:px-6 md:px-10 py-8 space-y-6" aria-busy="true">
          <span className="sr-only">Carregando…</span>
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full skeleton-shimmer bg-bone-200" />
            <div className="flex-1 space-y-3">
              <div className="h-3 w-24 rounded-full skeleton-shimmer bg-bone-200" />
              <div className="h-9 w-64 max-w-full rounded-full skeleton-shimmer bg-bone-200" />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-24 rounded-[20px] skeleton-shimmer bg-bone-200" />)}
          </div>
          <div className="h-56 rounded-[20px] skeleton-shimmer bg-bone-200" />
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="min-h-screen">
        <Header title={tt('nav.guest', 'Hóspede')} />
        <div className="mx-auto max-w-xl px-4 sm:px-6 py-16 text-center">
          <div className="card-luxury px-6 py-12">
            <p className="kicker">Hóspede</p>
            <p className="font-display text-[26px] text-ink-700 mt-2">Não foi possível carregar este hóspede.</p>
            <p className="text-sm text-ink-400 mt-2">Tente de novo em um momento.</p>
            <Link href="/manager/guests" className="cc-btn-secondary mt-6 inline-flex items-center gap-1.5">
              <ArrowLeft size={14} strokeWidth={1.5} />
              Voltar
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const { guest, stats, history, next_reservation } = data
  const initials = guest.full_name.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase()
  const isVip = guest.loyalty_tier === 'vip' || stats.stays_count >= 5 || stats.ltv >= 10000
  const currentTier = guest.loyalty_tier ?? 'auto'
  const dobThisMonth = guest.date_of_birth
    ? new Date(guest.date_of_birth).getMonth() === new Date().getMonth()
    : false

  return (
    <div className="min-h-screen">
      <Header title={tt('nav.guest', 'Hóspede')} />
      <div className="mx-auto max-w-4xl px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-6">
        <button onClick={() => router.push('/manager/guests')}
          className="group inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast">
          <ArrowLeft size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          Voltar
        </button>

        {/* Cabeçalho — display + kicker */}
        <Reveal>
          <div className="flex items-start gap-4">
            <div className={cn(
              'w-16 h-16 rounded-full flex items-center justify-center font-display text-[22px] flex-shrink-0 text-bone-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]',
              isVip ? 'bg-gradient-to-br from-clay-300 to-clay-500' : 'bg-gradient-to-br from-sage-400 to-sage-600'
            )}>
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="kicker">Hóspede · {TIER_LABEL[currentTier]}</span>
                {isVip && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-clay-50 border border-clay-200 text-clay-600 text-[10.5px]">
                    <Crown size={11} strokeWidth={1.5} /> VIP
                  </span>
                )}
                {dobThisMonth && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-clay-50 border border-clay-200 text-clay-600 text-[10.5px]">
                    <Cake size={11} strokeWidth={1.5} /> Aniversário
                  </span>
                )}
              </div>
              <h1 className="font-display text-[32px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-1.5">{guest.full_name}</h1>
              <div className="flex items-center gap-x-4 gap-y-1.5 text-xs text-ink-500 flex-wrap mt-3">
                {guest.email && <span className="inline-flex items-center gap-1"><Mail size={11} strokeWidth={1.5} />{guest.email}</span>}
                {guest.phone && <span className="inline-flex items-center gap-1"><Phone size={11} strokeWidth={1.5} />{guest.phone}</span>}
                {guest.document_number && (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <FileText size={11} strokeWidth={1.5} />
                    {guest.document_type?.toUpperCase()} {guest.document_number}
                  </span>
                )}
                {guest.city && <span className="inline-flex items-center gap-1"><MapPin size={11} strokeWidth={1.5} />{guest.city}{guest.state ? `/${guest.state}` : ''}</span>}
                {guest.date_of_birth && <span className="inline-flex items-center gap-1"><Cake size={11} strokeWidth={1.5} />{formatDateBR(guest.date_of_birth)}</span>}
              </div>
            </div>
          </div>

          {/* Loyalty tier picker — pílula segmentada */}
          <div className="mt-5 flex items-center gap-3 flex-wrap">
            <span className="kicker !text-[10px]">Tier de fidelidade</span>
            <div className="inline-flex items-center gap-1 p-1 rounded-full glass-subtle flex-wrap" role="radiogroup" aria-label="Tier de fidelidade">
              {(['auto', 'bronze', 'silver', 'gold', 'vip'] as const).map(tier => (
                <button
                  key={tier}
                  role="radio"
                  aria-checked={currentTier === tier}
                  onClick={() => setTier(tier === 'auto' ? null : tier)}
                  disabled={tierSaving}
                  className={cn(
                    'text-xs px-3 py-1.5 rounded-full inline-flex items-center gap-1 transition-colors duration-mh-fast ease-mh disabled:opacity-50',
                    currentTier === tier
                      ? 'mh-nav-pill text-ink-700 font-medium'
                      : 'text-ink-400 hover:text-ink-700'
                  )}
                >
                  {tier === 'vip' && <Crown size={10} strokeWidth={1.5} />}
                  {TIER_LABEL[tier]}
                </button>
              ))}
            </div>
          </div>
        </Reveal>

        {/* Próxima reserva */}
        {next_reservation && (
          <div className="cc-card-agora p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <div className="kicker !text-[10px] !text-sage-600 mb-1.5 inline-flex items-center gap-1.5">
                  <Calendar size={11} strokeWidth={1.5} /> Próxima estadia
                </div>
                <div className="font-display text-[20px] text-ink-700 tabular-nums">
                  {formatDateBR(next_reservation.check_in_date)} <span className="text-clay-400">→</span> {formatDateBR(next_reservation.check_out_date)}
                </div>
                <div className="text-xs text-ink-500 mt-0.5">
                  {next_reservation.room_type_name ?? 'Quarto'}
                  {next_reservation.room_number ? ` · #${next_reservation.room_number}` : ''}
                  {' · '}
                  <span className="font-mono">{next_reservation.confirmation_code}</span>
                </div>
              </div>
              <Link href={`/manager/reservations/${next_reservation.reservation_id}`}
                className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs inline-flex items-center gap-1">
                Ver reserva <ChevronRight size={11} strokeWidth={1.5} />
              </Link>
            </div>
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatTile icon={<BedDouble size={14} strokeWidth={1.5} />}
            label="Estadias" value={stats.stays_count}
            hint={`${stats.total_nights} noites`} />
          <StatTile icon={<Wallet size={14} strokeWidth={1.5} />}
            label="LTV" value={Number(stats.ltv ?? 0)} format={formatBRL}
            hint="lifetime value" />
          <StatTile icon={<TrendingUp size={14} strokeWidth={1.5} />}
            label="ADR médio" value={Number(stats.avg_adr ?? 0)} format={formatBRL}
            hint="por noite" />
          <StatTile icon={<Clock size={14} strokeWidth={1.5} />}
            label="Última visita"
            value={stats.last_stay ? formatDateBR(stats.last_stay) : '—'}
            hint={stats.first_stay ? `1ª: ${formatDateBR(stats.first_stay)}` : 'sem estadia'} />
        </div>

        {historySummary && (historySummary.top_room_types.length > 0 || Object.keys(historySummary.channels).length > 0) && (
          <div className="card-luxury p-4 sm:p-5 grid gap-4 sm:grid-cols-3">
            <div>
              <div className="kicker !text-[10px] mb-1">Antecedência média</div>
              <div className="font-display text-[20px] text-ink-700 tabular-nums">{historySummary.avg_lead_time_days} dias</div>
            </div>
            <div>
              <div className="kicker !text-[10px] mb-1">Quartos preferidos</div>
              <div className="text-sm text-ink-700">
                {historySummary.top_room_types.slice(0, 3).map(r => `${r.name} · ${r.visits}`).join('  ·  ') || '—'}
              </div>
            </div>
            <div>
              <div className="kicker !text-[10px] mb-1">Canais</div>
              <div className="text-sm text-ink-700">
                {Object.entries(historySummary.channels).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c.replace('_', '.')} · ${n}`).join('  ·  ') || '—'}
              </div>
            </div>
          </div>
        )}

        {(stats.no_show_count > 0 || stats.cancel_count > 0) && (
          <div className="rounded-[14px] px-4 py-3 border border-status-attention-border bg-status-attention-soft flex items-center gap-2">
            <AlertTriangle size={14} strokeWidth={1.5} className="text-status-attention-text flex-shrink-0" />
            <div className="text-xs text-status-attention-text">
              {stats.no_show_count > 0 && <span>{stats.no_show_count} no-show{stats.no_show_count > 1 ? 's' : ''}</span>}
              {stats.no_show_count > 0 && stats.cancel_count > 0 && ' · '}
              {stats.cancel_count > 0 && <span>{stats.cancel_count} cancelamento{stats.cancel_count > 1 ? 's' : ''}</span>}
            </div>
          </div>
        )}

        {/* Fidelidade, segmento RFV, tags e consentimentos LGPD (112) */}
        <GuestCrmPanel guestId={guestId} className="mb-6" />

        {/* Notes */}
        <div className="card-luxury p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="kicker">Notas internas</h3>
            {!editingNotes ? (
              <button onClick={() => setEditingNotes(true)} className="cc-btn-ghost !px-3 !py-1 !text-xs">
                Editar
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button onClick={() => { setEditingNotes(false); setNotesDraft(guest.notes ?? '') }}
                  className="cc-btn-ghost !px-3 !py-1 !text-xs">Cancelar</button>
                <button onClick={saveNotes} disabled={savingNotes}
                  className="cc-btn-primary !px-3.5 !py-1 !text-xs inline-flex items-center gap-1">
                  <Save size={12} strokeWidth={1.5} />
                  {savingNotes ? 'Salvando…' : 'Salvar'}
                </button>
              </div>
            )}
          </div>
          {editingNotes ? (
            <textarea value={notesDraft} onChange={e => setNotesDraft(e.target.value)}
              className="input min-h-[96px] resize-y"
              autoFocus placeholder="Preferências, restrições, observações da equipe…" />
          ) : (
            <p className="text-sm text-ink-600 whitespace-pre-wrap leading-relaxed">
              {guest.notes || <span className="text-ink-400">Sem notas. Registre preferências, restrições e observações da equipe.</span>}
            </p>
          )}
        </div>

        {/* Histórico */}
        <div>
          <h3 className="kicker !text-ink-500 mb-3 flex items-center gap-2">
            <Calendar size={12} strokeWidth={1.5} className="text-sage-600" />
            Histórico de estadias
            <span className="mono-label !text-[10.5px] px-2 py-0.5 rounded-full glass-subtle tabular-nums">{history.length}</span>
          </h3>
          {history.length === 0 ? (
            <div className="card-luxury px-6 py-10 text-center">
              <p className="font-display text-[18px] text-ink-500">Nenhuma reserva registrada.</p>
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-200">
              {history.map(h => {
                const status = STATUS_LABEL[h.status] ?? { label: h.status, cls: 'bg-bone-100 border-bone-200 text-ink-500' }
                return (
                  <Link key={h.reservation_id} href={`/manager/reservations/${h.reservation_id}`}
                    className="group px-4 py-3 flex items-center gap-3 hover:bg-sage-500/[0.05] transition-colors duration-mh-fast ease-mh">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-ink-700 font-mono tabular-nums group-hover:text-sage-600 transition-colors duration-mh-fast">
                          {formatDateBR(h.check_in_date)} → {formatDateBR(h.check_out_date)}
                        </span>
                        <span className="mono-label !text-[10px]">{h.confirmation_code}</span>
                        <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', status.cls)}>
                          {status.icon}
                          {status.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-500 mt-0.5">
                        {h.room_type_name ?? '—'}
                        {h.room_number ? ` · #${h.room_number}` : ''}
                        {' · '}
                        {h.nights} {h.nights === 1 ? 'noite' : 'noites'}
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="font-display text-[16px] text-ink-700 tabular-nums">{formatBRL(h.total_amount)}</div>
                      <div className="mono-label !text-[9.5px]">total</div>
                    </div>
                    <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 group-hover:translate-x-0.5 transition-transform duration-mh-fast ease-mh" />
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function StatTile({
  icon, label, value, hint, format,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  format?: (n: number) => string
}) {
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-sage-600">
        {icon}
        <span className="kicker !text-[10px] truncate">{label}</span>
      </div>
      <div className="text-[22px] md:text-[26px] leading-none font-display text-ink-700 tabular-nums tracking-[-0.02em] mt-2.5 truncate">
        {typeof value === 'number' ? <CountUp value={value} format={format} /> : value}
      </div>
      {hint && <div className="text-[11px] text-ink-400 mt-1.5 truncate">{hint}</div>}
    </div>
  )
}
