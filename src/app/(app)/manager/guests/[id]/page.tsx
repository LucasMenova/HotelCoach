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
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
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
  tentative:    { label: 'Tentativa',     cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  confirmed:    { label: 'Confirmada',    cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  checked_in:   { label: 'Check-in',      cls: 'bg-sage-100 border-sage-300 text-sage-800', icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  checked_out:  { label: 'Concluída',     cls: 'bg-ink-50 border-ink-200 text-ink-600',     icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  no_show:      { label: 'No-show',       cls: 'bg-clay-50 border-clay-200 text-clay-700',  icon: <UserX size={11} strokeWidth={1.5} /> },
  cancelled:    { label: 'Cancelada',     cls: 'bg-bone-50 border-bone-200 text-ink-400',   icon: <XCircle size={11} strokeWidth={1.5} /> },
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function formatDateBR(d: string | null): string {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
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

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !guestId) return
    setLoading(true)
    const { data: r, error } = await supabase.rpc('guest_crm_detail', {
      p_property_id: propertyId, p_guest_id: guestId,
    })
    setLoading(false)
    if (error) { toast.error(error.message); return }
    const result = r as DetailResult | null
    if (!result?.ok) { toast.error(result?.error ?? 'Erro'); return }
    setData(result)
    setNotesDraft(result.guest.notes ?? '')
  }, [propertyId, guestId])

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
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.guest', 'Hóspede')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.guest', 'Hóspede')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">
          Não foi possível carregar este hóspede.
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.guest', 'Hóspede')} />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/guests')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} />
          Voltar
        </button>

        {/* Header card */}
        <div className="card-luxury p-5">
          <div className="flex items-start gap-4">
            <div className={cn(
              'w-14 h-14 rounded-full flex items-center justify-center font-medium text-lg flex-shrink-0',
              isVip ? 'bg-clay-100 text-clay-700' : 'bg-sage-100 text-sage-700'
            )}>
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <h1 className="font-display text-[22px] text-ink-700">{guest.full_name}</h1>
                {isVip && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-clay-50 border border-clay-300 text-clay-700 text-[11px]">
                    <Crown size={11} strokeWidth={1.5} /> VIP
                  </span>
                )}
                {dobThisMonth && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-clay-50 border border-clay-200 text-clay-600 text-[11px]">
                    <Cake size={11} strokeWidth={1.5} /> Aniversário
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs text-ink-500 flex-wrap">
                {guest.email && <span className="inline-flex items-center gap-1"><Mail size={11} strokeWidth={1.5} />{guest.email}</span>}
                {guest.phone && <span className="inline-flex items-center gap-1"><Phone size={11} strokeWidth={1.5} />{guest.phone}</span>}
                {guest.document_number && (
                  <span className="inline-flex items-center gap-1">
                    <FileText size={11} strokeWidth={1.5} />
                    {guest.document_type?.toUpperCase()} {guest.document_number}
                  </span>
                )}
                {guest.city && <span className="inline-flex items-center gap-1"><MapPin size={11} strokeWidth={1.5} />{guest.city}{guest.state ? `/${guest.state}` : ''}</span>}
                {guest.date_of_birth && <span className="inline-flex items-center gap-1"><Cake size={11} strokeWidth={1.5} />{formatDateBR(guest.date_of_birth)}</span>}
              </div>
            </div>
          </div>

          {/* Loyalty tier picker */}
          <div className="mt-4 pt-4 border-t border-bone-100">
            <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-2">Tier de fidelidade (override manual)</div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(['auto', 'bronze', 'silver', 'gold', 'vip'] as const).map(tier => (
                <button
                  key={tier}
                  onClick={() => setTier(tier === 'auto' ? null : tier)}
                  disabled={tierSaving}
                  className={cn(
                    'text-xs px-3 py-1.5 rounded-full border transition-colors disabled:opacity-50',
                    currentTier === tier
                      ? 'bg-ink-700 text-bone-50 border-ink-700'
                      : 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300'
                  )}
                >
                  {tier === 'vip' && <Crown size={10} strokeWidth={1.5} className="inline mr-1" />}
                  {TIER_LABEL[tier]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Próxima reserva */}
        {next_reservation && (
          <div className="card-luxury p-4 border-l-4 border-sage-500">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-sage-700 mb-1 inline-flex items-center gap-1">
                  <Calendar size={11} strokeWidth={1.5} /> Próxima estadia
                </div>
                <div className="text-sm font-medium text-ink-700">
                  {formatDateBR(next_reservation.check_in_date)} → {formatDateBR(next_reservation.check_out_date)}
                </div>
                <div className="text-xs text-ink-500 mt-0.5">
                  {next_reservation.room_type_name ?? 'Quarto'}
                  {next_reservation.room_number ? ` · #${next_reservation.room_number}` : ''}
                  {' · '}
                  <span className="font-mono">{next_reservation.confirmation_code}</span>
                </div>
              </div>
              <Link href={`/manager/reservations/${next_reservation.reservation_id}`}
                className="cc-btn-ghost !py-1.5 !text-xs inline-flex items-center gap-1">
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
            label="LTV" value={formatBRL(stats.ltv)}
            hint="lifetime value" />
          <StatTile icon={<TrendingUp size={14} strokeWidth={1.5} />}
            label="ADR médio" value={formatBRL(stats.avg_adr)}
            hint="por noite" />
          <StatTile icon={<Clock size={14} strokeWidth={1.5} />}
            label="Última visita"
            value={stats.last_stay ? formatDateBR(stats.last_stay) : '—'}
            hint={stats.first_stay ? `1ª: ${formatDateBR(stats.first_stay)}` : 'sem estadia'} />
        </div>

        {(stats.no_show_count > 0 || stats.cancel_count > 0) && (
          <div className="card-luxury p-3 border border-clay-200 bg-clay-50/50 flex items-center gap-2">
            <AlertTriangle size={14} strokeWidth={1.5} className="text-clay-500 flex-shrink-0" />
            <div className="text-xs text-clay-700">
              {stats.no_show_count > 0 && <span>{stats.no_show_count} no-show{stats.no_show_count > 1 ? 's' : ''}</span>}
              {stats.no_show_count > 0 && stats.cancel_count > 0 && ' · '}
              {stats.cancel_count > 0 && <span>{stats.cancel_count} cancelamento{stats.cancel_count > 1 ? 's' : ''}</span>}
            </div>
          </div>
        )}

        {/* Notes */}
        <div className="card-luxury p-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[11px] uppercase tracking-wider text-ink-400">Notas internas</h3>
            {!editingNotes ? (
              <button onClick={() => setEditingNotes(true)} className="text-xs text-sage-600 hover:underline">
                Editar
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <button onClick={() => { setEditingNotes(false); setNotesDraft(guest.notes ?? '') }}
                  className="text-xs text-ink-500 hover:underline">Cancelar</button>
                <button onClick={saveNotes} disabled={savingNotes}
                  className="text-xs px-2 py-1 bg-ink-700 text-bone-50 rounded inline-flex items-center gap-1 disabled:opacity-50">
                  <Save size={11} strokeWidth={1.5} />
                  {savingNotes ? 'Salvando…' : 'Salvar'}
                </button>
              </div>
            )}
          </div>
          {editingNotes ? (
            <textarea value={notesDraft} onChange={e => setNotesDraft(e.target.value)}
              className="w-full px-2 py-1.5 border border-sage-300 rounded-lg text-sm focus:outline-none min-h-[80px]"
              autoFocus placeholder="Anotações sobre esse hóspede (preferências, observações)…" />
          ) : (
            <p className="text-sm text-ink-600 whitespace-pre-wrap">
              {guest.notes || <span className="text-ink-400">Sem notas. Use isso pra registrar preferências, restrições, anotações dos atendentes.</span>}
            </p>
          )}
        </div>

        {/* Histórico */}
        <div>
          <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
            <Calendar size={11} strokeWidth={1.5} />
            Histórico de estadias · {history.length}
          </h3>
          {history.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              Nenhuma reserva registrada.
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-100">
              {history.map(h => {
                const status = STATUS_LABEL[h.status] ?? { label: h.status, cls: 'bg-bone-100 border-bone-200 text-ink-500' }
                return (
                  <Link key={h.reservation_id} href={`/manager/reservations/${h.reservation_id}`}
                    className="p-3 flex items-center gap-3 hover:bg-bone-50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-ink-700">
                          {formatDateBR(h.check_in_date)} → {formatDateBR(h.check_out_date)}
                        </span>
                        <span className="text-[10px] font-mono text-ink-400">{h.confirmation_code}</span>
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
                      <div className="text-sm font-medium text-ink-700">{formatBRL(h.total_amount)}</div>
                      <div className="text-[10px] text-ink-400">total</div>
                    </div>
                    <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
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
  icon, label, value, hint,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
}) {
  return (
    <div className="card-luxury p-3">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-ink-400">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-base md:text-lg font-display text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}
