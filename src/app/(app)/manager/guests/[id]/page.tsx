'use client'

/**
 * Guest detail — consolida o histórico do hóspede para o front desk:
 *
 *   · dados pessoais (nome, contatos, documento)
 *   · resumo: #estadias, total gasto, última visita, primeira visita
 *   · histórico cronológico de reservas (todas) + notes internas editáveis
 *   · ação rápida: nova reserva pré-preenchida com este guest
 *
 * Gasto total = soma de reservations.total_amount onde este hóspede é
 * primary_guest (feito do lado do cliente para simplificar). Inclui
 * todas as estadias independentemente do status — cancelled/no_show
 * contam zero porque total_amount lá fica com o valor original, então
 * filtramos só (checked_out | settled).
 */
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, Mail, Phone, IdCard, MapPin, Save,
  Calendar, History, DollarSign, BedDouble, Star,
  FileCheck, Send, EyeOff, Heart, Tag, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import {
  hotelGuestMapper, reservationMapper, reservationItemMapper,
} from '@/lib/db-mappers'
import type { HotelGuest, Reservation, ReservationItem } from '@/lib/types'
import { cn } from '@/lib/utils'

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function GuestDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const guestId = params.id

  const [loading, setLoading] = useState(true)
  const [guest, setGuest] = useState<HotelGuest | null>(null)
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [items, setItems] = useState<ReservationItem[]>([])
  const [notes, setNotes] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)
  const [fnrhSending, setFnrhSending] = useState(false)
  // Sprint 9 — classificação
  const [savingClass, setSavingClass] = useState(false)
  const [tagInput, setTagInput] = useState('')
  // Round A3 — agregados ricos via RPC guest_history_summary
  const [historyRpc, setHistoryRpc] = useState<{
    total_visits: number; total_nights: number; total_spent: number;
    first_stay: string | null; last_stay: string | null;
    avg_lead_time_days: number;
    channels: Record<string, number>;
    top_room_types: Array<{ room_type_id: string; name: string | null; visits: number }>;
  } | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId || !guestId) return
    setLoading(true)

    const { data: gData, error: gErr } = await supabase
      .from('hotel_guests').select('*')
      .eq('id', guestId).eq('property_id', propertyId).maybeSingle()
    if (gErr) { toast.error(gErr.message); setLoading(false); return }
    if (!gData) {
      toast.error(t('guests.notFound'))
      router.push('/manager/guests'); return
    }
    const g = hotelGuestMapper.fromDb(gData)
    setGuest(g)
    setNotes(g.notes ?? '')

    // Reservations — tudo onde esse guest é primary
    const { data: rData } = await supabase
      .from('reservations').select('*')
      .eq('property_id', propertyId)
      .eq('primary_guest_id', guestId)
      .order('check_in_date', { ascending: false })
    const resArr = (rData ?? []).map(reservationMapper.fromDb)
    setReservations(resArr)

    if (resArr.length > 0) {
      const resIds = resArr.map(r => r.id)
      const { data: iData } = await supabase
        .from('reservation_items').select('*').in('reservation_id', resIds)
      setItems((iData ?? []).map(reservationItemMapper.fromDb))
    } else {
      setItems([])
    }

    // Round A3 — agregados ricos via RPC
    const { data: histData, error: histErr } = await supabase.rpc('guest_history_summary', {
      p_guest_id: guestId,
    })
    if (!histErr && histData) {
      const r = histData as { ok: boolean; total_visits?: number; total_nights?: number;
        total_spent?: number; first_stay?: string | null; last_stay?: string | null;
        avg_lead_time_days?: number; channels?: Record<string, number>;
        top_room_types?: Array<{ room_type_id: string; name: string | null; visits: number }> }
      if (r.ok) {
        setHistoryRpc({
          total_visits: r.total_visits ?? 0,
          total_nights: r.total_nights ?? 0,
          total_spent: Number(r.total_spent ?? 0),
          first_stay: r.first_stay ?? null,
          last_stay: r.last_stay ?? null,
          avg_lead_time_days: Number(r.avg_lead_time_days ?? 0),
          channels: r.channels ?? {},
          top_room_types: r.top_room_types ?? [],
        })
      }
    }

    setLoading(false)
  }, [propertyId, guestId, authLoading, currentUser, router, t])

  useEffect(() => { load() }, [load])

  const summary = useMemo(() => {
    const completed = reservations.filter(r =>
      r.status === 'checked_out' || r.status === 'checked_in'
    )
    const totalSpent = completed.reduce((s, r) => s + (r.totalAmount ?? 0), 0)
    const nightsStayed = reservations
      .filter(r => r.status === 'checked_in' || r.status === 'checked_out')
      .reduce((s, r) => s + (r.nights ?? 0), 0)
    const firstVisit = reservations.length > 0
      ? reservations[reservations.length - 1].checkInDate
      : null
    const lastVisit = completed.length > 0 ? completed[0].checkOutDate : null
    const isVip = completed.length >= 3 || totalSpent >= 10000
    return { totalSpent, completed: completed.length, firstVisit, lastVisit, nightsStayed, isVip }
  }, [reservations])

  const itemsByRes = useMemo(() => {
    const m = new Map<string, ReservationItem[]>()
    items.forEach(it => {
      const arr = m.get(it.reservationId) ?? []
      arr.push(it)
      m.set(it.reservationId, arr)
    })
    return m
  }, [items])

  const saveNotes = async () => {
    if (!guestId) return
    setSavingNotes(true)
    const { error } = await supabase
      .from('hotel_guests')
      .update({ notes: notes.trim() || null, updated_at: new Date().toISOString() })
      .eq('id', guestId)
    if (error) { toast.error(error.message); setSavingNotes(false); return }
    toast.success(t('guests.notesSaved'))
    setSavingNotes(false)
  }

  // Sprint 9 — atualizar classificação (categoria/habitué/incógnito/notas/tags)
  const updateClassification = async (
    patch: Partial<Pick<HotelGuest, 'guestCategory' | 'isHabitue' | 'habitueNotes' | 'isIncognito' | 'tags'>>,
  ) => {
    if (!guestId || !guest) return
    setSavingClass(true)
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if ('guestCategory' in patch) updates.guest_category = patch.guestCategory
    if ('isHabitue' in patch) {
      updates.is_habitue = patch.isHabitue
      if (patch.isHabitue && !guest.habitueSince) {
        updates.habitue_since = new Date().toISOString()
      }
    }
    if ('habitueNotes' in patch) updates.habitue_notes = patch.habitueNotes ?? null
    if ('isIncognito' in patch) updates.is_incognito = patch.isIncognito
    if ('tags' in patch) updates.tags = patch.tags ?? []
    const { error } = await supabase
      .from('hotel_guests').update(updates).eq('id', guestId)
    setSavingClass(false)
    if (error) { toast.error(error.message); return }
    setGuest({ ...guest, ...patch })
  }

  const addTag = () => {
    const tag = tagInput.trim()
    if (!tag || !guest) return
    if (guest.tags.includes(tag)) { setTagInput(''); return }
    updateClassification({ tags: [...guest.tags, tag] })
    setTagInput('')
  }

  const removeTag = (tag: string) => {
    if (!guest) return
    updateClassification({ tags: guest.tags.filter(t => t !== tag) })
  }

  const markFnrhSent = async () => {
    if (!guestId) return
    setFnrhSending(true)
    const { data, error } = await supabase.rpc('fnrh_mark_guest_sent', {
      p_guest_id: guestId,
    })
    setFnrhSending(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('FNRH marcado como enviado')
    load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title={t('guests.title')} />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }
  if (!guest) return null

  return (
    <div className="page-enter">
      <Header title={t('guests.title')} />
      <div className="px-6 md:px-10 py-6 max-w-4xl mx-auto">
        <Link href="/manager/guests" className="text-xs text-ink-500 hover:text-ink-700 inline-flex items-center gap-1 mb-4">
          <ArrowLeft size={12} strokeWidth={1.5} />
          {t('guests.backToList')}
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-3xl text-ink-700">{guest.fullName}</h1>
              {summary.isVip && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-amber-50 text-amber-700 border border-amber-200">
                  <Star size={10} strokeWidth={1.5} />
                  {t('guests.vip')}
                </span>
              )}
              {guest.isHabitue && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-clay-50 text-clay-700 border border-clay-200"
                  title={guest.habitueNotes ?? 'Hóspede frequente'}
                >
                  <Heart size={10} strokeWidth={1.5} />
                  Habitué
                </span>
              )}
              {guest.isIncognito && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-status-alert-soft text-status-alert-text border border-status-alert-border"
                  title="Privacidade total — não confirmar estadia por telefone"
                >
                  <EyeOff size={10} strokeWidth={1.5} />
                  Incógnito
                </span>
              )}
              {guest.guestCategory && guest.guestCategory !== 'particular' && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] bg-bone-100 text-ink-600 border border-bone-300">
                  {guest.guestCategory}
                </span>
              )}
            </div>
            <div className="text-sm text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
              {guest.email && (
                <span className="inline-flex items-center gap-1">
                  <Mail size={12} strokeWidth={1.5} />{guest.email}
                </span>
              )}
              {guest.phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone size={12} strokeWidth={1.5} />{guest.phone}
                </span>
              )}
              {guest.documentNumber && (
                <span className="inline-flex items-center gap-1">
                  <IdCard size={12} strokeWidth={1.5} />
                  {guest.documentType?.toUpperCase()} {guest.documentNumber}
                </span>
              )}
              {(guest.city || guest.state) && (
                <span className="inline-flex items-center gap-1">
                  <MapPin size={12} strokeWidth={1.5} />
                  {[guest.city, guest.state].filter(Boolean).join(' / ')}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <SummaryCard
            icon={<History size={16} strokeWidth={1.5} />}
            label={t('guests.stays')}
            value={String(summary.completed)}
          />
          <SummaryCard
            icon={<BedDouble size={16} strokeWidth={1.5} />}
            label={t('guests.nights')}
            value={String(summary.nightsStayed)}
          />
          <SummaryCard
            icon={<DollarSign size={16} strokeWidth={1.5} />}
            label={t('guests.totalSpent')}
            value={`R$ ${summary.totalSpent.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`}
          />
          <SummaryCard
            icon={<Calendar size={16} strokeWidth={1.5} />}
            label={t('guests.lastVisit')}
            value={summary.lastVisit
              ? summary.lastVisit.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
              : '—'}
          />
        </div>

        {/* Round A3 — Insights ricos via RPC guest_history_summary */}
        {historyRpc && historyRpc.total_visits > 0 && (
          <div className="card-glass p-5 mb-4">
            <div className="flex items-center gap-2 mb-3">
              <History size={14} strokeWidth={1.5} className="text-ink-400" />
              <h3 className="text-xs uppercase tracking-wider text-cc-text-muted">Insights</h3>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-3">
              <div>
                <div className="text-[10px] text-ink-400 uppercase tracking-wider">Visitas</div>
                <div className="font-display text-2xl text-ink-700 tabular-nums">{historyRpc.total_visits}</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-400 uppercase tracking-wider">Noites</div>
                <div className="font-display text-2xl text-ink-700 tabular-nums">{historyRpc.total_nights}</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-400 uppercase tracking-wider">Antecedência média</div>
                <div className="font-display text-2xl text-ink-700 tabular-nums">
                  {historyRpc.avg_lead_time_days.toFixed(0)}<span className="text-sm text-ink-500"> dias</span>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {Object.keys(historyRpc.channels).length > 0 && (
                <div>
                  <div className="text-[10px] text-ink-400 uppercase tracking-wider mb-1.5">Canais usados</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(historyRpc.channels)
                      .sort((a, b) => b[1] - a[1])
                      .map(([ch, n]) => (
                        <span key={ch} className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-700 border border-bone-300">
                          {ch.replace('_', ' ')} <span className="text-ink-400">·{n}</span>
                        </span>
                      ))}
                  </div>
                </div>
              )}
              {historyRpc.top_room_types.length > 0 && (
                <div>
                  <div className="text-[10px] text-ink-400 uppercase tracking-wider mb-1.5">Quartos preferidos</div>
                  <div className="flex flex-wrap gap-1.5">
                    {historyRpc.top_room_types.map(rt => (
                      <span key={rt.room_type_id ?? rt.name ?? 'unknown'} className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sage-50 text-sage-800 border border-sage-200">
                        {rt.name ?? rt.room_type_id ?? '—'} <span className="text-sage-600">·{rt.visits}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Sprint 9 — Classificação do hóspede */}
        <div className="card-glass p-5 mb-4 space-y-4">
          <div className="flex items-center gap-2">
            <Heart size={14} strokeWidth={1.5} className="text-clay-400" />
            <h3 className="text-xs uppercase tracking-wider text-cc-text-muted">Classificação</h3>
            {savingClass && <span className="text-[10px] text-ink-400">salvando…</span>}
          </div>

          {/* Categoria */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] text-ink-600 mb-1.5 block">Tipo de hóspede</label>
              <select
                value={guest.guestCategory ?? 'particular'}
                onChange={(e) => updateClassification({ guestCategory: e.target.value as HotelGuest['guestCategory'] })}
                className="w-full px-3 py-2 text-sm rounded-[10px]
                           bg-bone-50/70 border border-bone-300/60 backdrop-blur-sm
                           text-ink-700 focus:outline-none focus:border-sage-400 focus:bg-bone-50"
              >
                <option value="particular">Particular</option>
                <option value="corporate">Empresa</option>
                <option value="agency">Agência (CVC, Decolar…)</option>
                <option value="ota">OTA (Booking, Airbnb…)</option>
                <option value="group">Grupo / evento</option>
                <option value="courtesy">Cortesia</option>
                <option value="crew">Tripulação</option>
                <option value="long_stay">Estadia prolongada</option>
                <option value="other">Outro</option>
              </select>
            </div>

            {/* Toggles */}
            <div className="flex flex-col gap-2">
              <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={guest.isHabitue}
                  onChange={(e) => updateClassification({ isHabitue: e.target.checked })}
                  className="rounded border-bone-300 text-sage-700 focus:ring-sage-400"
                />
                <Heart size={13} strokeWidth={1.5} className="text-clay-400" />
                <span className="text-ink-700">Habitué (frequente)</span>
              </label>
              <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={guest.isIncognito}
                  onChange={(e) => updateClassification({ isIncognito: e.target.checked })}
                  className="rounded border-bone-300 text-status-alert focus:ring-status-alert"
                />
                <EyeOff size={13} strokeWidth={1.5} className="text-status-alert" />
                <span className="text-ink-700">Incógnito (privacidade total)</span>
              </label>
            </div>
          </div>

          {/* Habitué notes */}
          {guest.isHabitue && (
            <div>
              <label className="text-[11px] text-ink-600 mb-1.5 block">
                Condições especiais <span className="text-ink-400">(visível pra recepção)</span>
              </label>
              <textarea
                value={guest.habitueNotes ?? ''}
                onChange={(e) => updateClassification({ habitueNotes: e.target.value })}
                rows={2}
                placeholder='Ex: "Só fica no H205", "alérgico a frutos do mar", "sempre pede travesseiro extra"…'
                className="w-full px-3 py-2 text-sm rounded-[10px] resize-none
                           bg-bone-50/70 border border-bone-300/60 backdrop-blur-sm
                           text-ink-700 placeholder:text-ink-400
                           focus:outline-none focus:border-sage-400 focus:bg-bone-50"
              />
              {guest.habitueSince && (
                <p className="text-[10px] text-ink-500 mt-1">
                  Habitué desde {guest.habitueSince.toLocaleDateString('pt-BR')}
                </p>
              )}
            </div>
          )}

          {guest.isIncognito && (
            <div className="flex items-start gap-2 p-2.5 rounded-[10px] bg-status-alert-soft border border-status-alert-border">
              <EyeOff size={13} strokeWidth={1.5} className="text-status-alert-text mt-0.5 flex-shrink-0" />
              <p className="text-[11px] text-status-alert-text">
                <strong>Incógnito ativo.</strong> Recepção NÃO confirma estadia por telefone, NÃO passa info pra terceiros, NÃO publica nome em listas visíveis. Privacidade total.
              </p>
            </div>
          )}

          {/* Tags */}
          <div>
            <label className="text-[11px] text-ink-600 mb-1.5 block inline-flex items-center gap-1">
              <Tag size={11} strokeWidth={1.5} />
              Tags
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {guest.tags.map(tag => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full
                             bg-sage-50 text-sage-800 border border-sage-200"
                >
                  {tag}
                  <button
                    onClick={() => removeTag(tag)}
                    className="hover:text-status-alert"
                    title="Remover tag"
                  >
                    <X size={10} strokeWidth={1.5} />
                  </button>
                </span>
              ))}
              {guest.tags.length === 0 && (
                <span className="text-[11px] text-ink-400">sem tags</span>
              )}
            </div>
            <div className="flex gap-1">
              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag() } }}
                placeholder='Ex: "vegano", "alergia gluten", "lua de mel"…'
                className="flex-1 px-3 py-1.5 text-sm rounded-[10px]
                           bg-bone-50/70 border border-bone-300/60 backdrop-blur-sm
                           text-ink-700 placeholder:text-ink-400
                           focus:outline-none focus:border-sage-400 focus:bg-bone-50"
              />
              <button
                onClick={addTag}
                disabled={!tagInput.trim()}
                className="cc-btn-ghost text-xs"
              >
                Adicionar
              </button>
            </div>
          </div>
        </div>

        {/* FNRH (Cadastur) */}
        <div className="card-luxury p-4 mb-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <FileCheck size={14} strokeWidth={1.5} className="text-ink-400" />
              <h3 className="text-xs uppercase tracking-wider text-cc-text-muted">FNRH (Cadastur)</h3>
            </div>
            {guest.fnrhSent ? (
              <div className="text-[11px] text-sage-600 inline-flex items-center gap-1">
                <FileCheck size={11} strokeWidth={1.5} />
                Enviado em {guest.fnrhSentAt ? new Date(guest.fnrhSentAt).toLocaleDateString('pt-BR') : '—'}
                {guest.fnrhReference && <span className="font-mono ml-1">· {guest.fnrhReference}</span>}
              </div>
            ) : (
              <button
                onClick={markFnrhSent}
                disabled={fnrhSending}
                className="cc-btn-ghost inline-flex items-center gap-1.5 text-xs"
              >
                <Send size={12} strokeWidth={1.5} />
                {fnrhSending ? 'Enviando…' : 'Marcar enviado'}
              </button>
            )}
          </div>
          <p className="text-[10px] text-ink-400 mt-2">
            Sistema Nacional de Registro de Hóspedes — Ministério do Turismo. Para envio em lote use Reports → FNRH.
          </p>
        </div>

        {/* Notes */}
        <div className="card-luxury p-4 mb-6">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs uppercase tracking-wider text-cc-text-muted">
              {t('guests.internalNotes')}
            </h3>
            <button
              onClick={saveNotes}
              disabled={savingNotes || notes.trim() === (guest.notes ?? '')}
              className="text-xs text-sage-600 hover:text-sage-700 disabled:text-ink-400 inline-flex items-center gap-1"
            >
              <Save size={12} strokeWidth={1.5} />
              {savingNotes ? t('common.saving') : t('common.save')}
            </button>
          </div>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder={t('guests.notesPlaceholder')}
            className="cc-input !py-2 !text-sm w-full resize-none"
          />
          <p className="text-[10px] text-ink-400 mt-1">{t('guests.notesHint')}</p>
        </div>

        {/* Histórico */}
        <div className="card-luxury">
          <div className="p-4 border-b border-cc-border flex items-center justify-between">
            <h3 className="font-display text-lg text-ink-700 inline-flex items-center gap-2">
              <History size={16} strokeWidth={1.5} className="text-ink-400" />
              {t('guests.history')} · {reservations.length}
            </h3>
          </div>
          {reservations.length === 0 ? (
            <div className="p-8 text-center text-sm text-ink-400">{t('guests.emptyHistory')}</div>
          ) : (
            <div className="divide-y divide-cc-border">
              {reservations.map(r => {
                const resItems = itemsByRes.get(r.id) ?? []
                return (
                  <Link
                    key={r.id}
                    href={`/manager/reservations/${r.id}`}
                    className="p-4 flex items-center gap-3 hover:bg-bone-50/40 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs text-ink-400">{r.confirmationCode}</span>
                        <StatusBadge status={r.status} />
                        {resItems.length > 1 && (
                          <span className="text-[10px] text-ink-500 bg-sand-100 px-1.5 py-0.5 rounded">
                            {resItems.length} {t('guests.rooms')}
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-ink-700 mt-1">
                        {r.checkInDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}
                        {' → '}
                        {r.checkOutDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}
                        {' · '}{r.nights} {r.nights === 1 ? 'noite' : 'noites'}
                      </div>
                    </div>
                    <div className="tabular-nums text-sm text-ink-700 font-medium">
                      R$ {r.totalAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </div>

        {summary.firstVisit && (
          <p className="text-[11px] text-ink-400 text-center mt-4">
            {t('guests.firstVisit')}:{' '}
            {summary.firstVisit.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}
          </p>
        )}
      </div>
    </div>
  )
}

function SummaryCard({
  icon, label, value,
}: {
  icon: React.ReactNode
  label: string
  value: string
}) {
  return (
    <div className="card-luxury p-3">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-cc-text-muted">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-lg font-display text-ink-700 mt-1 tabular-nums">{value}</div>
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    tentative: 'bg-sand-100 text-ink-600',
    confirmed: 'bg-sage-100 text-sage-700',
    checked_in: 'bg-sage-600 text-bone-50',
    checked_out: 'bg-ink-100 text-ink-500',
    cancelled: 'bg-status-alert-soft text-status-alert',
    no_show: 'bg-status-attention-soft text-status-attention',
  }
  return (
    <span className={cn('text-[10px] px-1.5 py-0.5 rounded', map[status] ?? 'bg-ink-100')}>
      {status}
    </span>
  )
}
