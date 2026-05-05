'use client'

/**
 * Spa Hub — agenda + KPIs.
 *
 * Sprint 33.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Sparkles, Plus, X, Users, Wallet, ChevronLeft, ChevronRight, Clock,
  CheckCircle2, AlertCircle, BedDouble, Search, ChevronDown, Heart, Flower2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Treatment = {
  id: string; name: string; description: string | null; category: string;
  duration_minutes: number; price: number; therapist_commission_pct: number;
  is_signature: boolean; benefits: string[]; contraindications: string | null;
}
type Therapist = {
  id: string; name: string; bio: string | null;
  specialties: string[]; treatment_ids: string[];
  commission_pct: number; hourly_rate: number | null;
  schedule: Array<{ dow: number; start_time: string; end_time: string }>;
}
type Appointment = {
  id: string; scheduled_at: string; ends_at: string;
  duration_minutes: number; status: string;
  guest_name: string; guest_phone: string | null;
  price: number; commission_pct: number; commission_amount: number;
  payment_method: string | null; notes: string | null;
  reservation_id: string | null; reservation_code: string | null;
  treatment: { id: string; name: string; category: string };
  therapist: { id: string; name: string } | null;
}
type Dashboard = {
  ok: boolean;
  today_appointments: number; upcoming_appointments: number; completed_30d: number;
  revenue_30d: number; commission_30d: number;
  top_treatments: Array<{ name: string; qty: number; revenue: number }>;
  therapist_performance: Array<{ therapist_id: string; name: string; sessions: number; revenue: number; commission: number }>;
}
type ResLite = { id: string; confirmation_code: string; guest_name: string | null; folio_id: string | null; check_in: string; check_out: string; room_numbers: string[] | null }

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function fmtBRLshort(v: number): string {
  if (Math.abs(v) >= 1000) return `R$ ${(v / 1000).toFixed(1)}k`
  return fmtBRL(v)
}
function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
}
function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function categoryLabel(c: string): string {
  return c === 'massage' ? 'Massagem' : c === 'facial' ? 'Facial' :
         c === 'body' ? 'Corporal' : c === 'wellness' ? 'Wellness' :
         c === 'aesthetic' ? 'Estética' : c === 'therapy' ? 'Terapia' :
         c === 'signature' ? 'Signature' : c === 'duo' ? 'Casal' : c
}
function statusLabel(s: string): string {
  return s === 'scheduled' ? 'Agendado' : s === 'confirmed' ? 'Confirmado' :
         s === 'in_progress' ? 'Em curso' : s === 'completed' ? 'Realizado' :
         s === 'no_show' ? 'No-show' : s === 'cancelled' ? 'Cancelado' : s
}
function statusCls(s: string): string {
  return s === 'scheduled' ? 'bg-bone-100 text-ink-500' :
         s === 'confirmed' ? 'bg-clay-50 text-clay-700' :
         s === 'in_progress' ? 'bg-clay-100 text-clay-700' :
         s === 'completed' ? 'bg-sage-100 text-sage-700' :
         s === 'no_show' ? 'bg-bone-200 text-ink-400' :
         'bg-bone-100 text-ink-400 line-through'
}

export default function SpaHubPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()

  const [date, setDate] = useState<Date>(new Date())
  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [treatments, setTreatments] = useState<Treatment[]>([])
  const [therapists, setTherapists] = useState<Therapist[]>([])

  const [showNew, setShowNew] = useState(false)
  const [showCatalog, setShowCatalog] = useState(false)
  const [selected, setSelected] = useState<Appointment | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const [d, a, t, th] = await Promise.all([
      supabase.rpc('spa_dashboard', { p_days: 30 }),
      supabase.rpc('spa_list_appointments', { p_from: ymd(date), p_to: ymd(date), p_status: null, p_therapist_id: null }),
      supabase.rpc('spa_list_treatments'),
      supabase.rpc('spa_list_therapists'),
    ])
    if (!d.error) setDashboard(d.data as Dashboard)
    if (!a.error) setAppointments(((a.data as { ok: boolean; appointments: Appointment[] })?.appointments) ?? [])
    if (!t.error) setTreatments(((t.data as { ok: boolean; treatments: Treatment[] })?.treatments) ?? [])
    if (!th.error) setTherapists(((th.data as { ok: boolean; therapists: Therapist[] })?.therapists) ?? [])
    setLoading(false)
  }, [authLoading, currentUser, date])

  usePageBootstrap(load, setLoading)

  function shiftDate(days: number) {
    const d = new Date(date); d.setDate(d.getDate() + days); setDate(d)
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.spa', 'Spa')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Spa &amp; Wellness
            </h1>
            <p className="text-sm text-ink-400">
              {dashboard ? (
                <>
                  {dashboard.today_appointments} hoje · {dashboard.upcoming_appointments} próximos ·{' '}
                  receita 30d {fmtBRLshort(Number(dashboard.revenue_30d))}
                </>
              ) : 'Tratamentos, terapeutas, agendamentos.'}
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setShowCatalog(true)}
              className="px-3 py-2 text-sm border border-bone-300 text-ink-500 hover:text-ink-700 hover:border-ink-300 rounded-full inline-flex items-center gap-1.5">
              <Sparkles size={14} strokeWidth={1.5} />Catálogo
            </button>
            <button onClick={() => setShowNew(true)}
              className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5">
              <Plus size={14} strokeWidth={1.5} />Novo agendamento
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : (
          <>
            {dashboard && (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <KPI label="Hoje" value={dashboard.today_appointments} />
                <KPI label="Próximos" value={dashboard.upcoming_appointments} />
                <KPI label="Realizados 30d" value={dashboard.completed_30d}
                  tone={dashboard.completed_30d > 0 ? 'success' : undefined} />
                <KPI label="Receita 30d" value={fmtBRLshort(Number(dashboard.revenue_30d))}
                  tone="success" />
                <KPI label="Comissão 30d" value={fmtBRLshort(Number(dashboard.commission_30d))} />
              </div>
            )}

            {/* Date nav */}
            <div className="flex items-center justify-between bg-bone-100 rounded-full p-1">
              <button onClick={() => shiftDate(-1)}
                className="p-2 rounded-full hover:bg-white text-ink-500"><ChevronLeft size={16} strokeWidth={1.5} /></button>
              <div className="flex items-center gap-3">
                <button onClick={() => setDate(new Date())}
                  className="text-xs px-3 py-1 rounded-full hover:bg-white text-ink-500">
                  Hoje
                </button>
                <span className="font-display text-base text-ink-700">
                  {date.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
                </span>
              </div>
              <button onClick={() => shiftDate(1)}
                className="p-2 rounded-full hover:bg-white text-ink-500"><ChevronRight size={16} strokeWidth={1.5} /></button>
            </div>

            {/* Lista de agendamentos do dia */}
            {appointments.length === 0 ? (
              <div className="card-luxury p-10 text-center text-sm text-ink-400">
                Nenhum agendamento {ymd(date) === ymd(new Date()) ? 'hoje' : 'neste dia'}.
              </div>
            ) : (
              <div className="card-luxury overflow-hidden">
                <div className="divide-y divide-bone-100">
                  {appointments.map(a => (
                    <button key={a.id} onClick={() => setSelected(a)}
                      className="w-full text-left p-4 flex items-center gap-4 hover:bg-bone-50 transition-colors">
                      <div className="w-16 text-center">
                        <div className="font-display text-xl text-ink-700">{fmtTime(a.scheduled_at)}</div>
                        <div className="text-[10px] text-ink-400">{a.duration_minutes}min</div>
                      </div>
                      <div className="w-10 h-10 rounded-full bg-clay-50 text-clay-700 flex items-center justify-center shrink-0">
                        {a.treatment.category === 'massage' || a.treatment.category === 'duo' ? <Flower2 size={18} strokeWidth={1.5} /> :
                         a.treatment.category === 'facial' ? <Sparkles size={18} strokeWidth={1.5} /> :
                         <Heart size={18} strokeWidth={1.5} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-ink-700">{a.treatment.name}</span>
                          <span className={cn('text-[10px] px-2 py-0.5 rounded-full', statusCls(a.status))}>
                            {statusLabel(a.status)}
                          </span>
                          {a.reservation_code && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-sage-50 text-sage-700 inline-flex items-center gap-1">
                              <BedDouble size={10} strokeWidth={1.5} />{a.reservation_code}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ink-500 mt-0.5">
                          {a.guest_name}
                          {a.therapist && <> · com <strong>{a.therapist.name}</strong></>}
                        </div>
                        {a.notes && (
                          <div className="text-[11px] text-ink-400 mt-0.5 italic truncate">"{a.notes}"</div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="font-display text-base text-ink-700">{fmtBRL(Number(a.price))}</div>
                        <div className="text-[10px] text-ink-400">comissão {fmtBRL(Number(a.commission_amount))}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Performance terapeutas (30d) */}
            {dashboard && dashboard.therapist_performance.length > 0 && (
              <div className="card-luxury p-5">
                <h2 className="font-display text-base text-ink-700 mb-4">Performance dos terapeutas · 30 dias</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-bone-200">
                        <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Terapeuta</th>
                        <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Sessões</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Comissão</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.therapist_performance.map(t => (
                        <tr key={t.therapist_id} className="border-b border-bone-100 last:border-0">
                          <td className="px-3 py-2 text-ink-700 font-medium">{t.name}</td>
                          <td className="px-3 py-2 text-center text-ink-700">{t.sessions}</td>
                          <td className="px-3 py-2 text-right text-ink-700 font-medium">{fmtBRLshort(Number(t.revenue))}</td>
                          <td className="px-3 py-2 text-right text-sage-700 font-medium">{fmtBRL(Number(t.commission))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Top tratamentos */}
            {dashboard && dashboard.top_treatments.length > 0 && (
              <div className="card-luxury p-5">
                <h2 className="font-display text-base text-ink-700 mb-4">Top tratamentos · 30 dias</h2>
                <div className="space-y-2">
                  {dashboard.top_treatments.map((t, i) => (
                    <div key={t.name} className="flex items-center gap-3">
                      <div className="w-6 text-[11px] text-ink-400 font-mono">{(i + 1).toString().padStart(2, '0')}</div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-ink-700 truncate">{t.name}</div>
                        <div className="h-1.5 mt-1 rounded-full bg-bone-100 overflow-hidden">
                          <div className="h-full bg-sage-500 rounded-full"
                            style={{ width: `${(Number(t.revenue) / Number(dashboard.top_treatments[0].revenue)) * 100}%` }} />
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-sm text-ink-700 font-medium">{fmtBRLshort(Number(t.revenue))}</div>
                        <div className="text-[10px] text-ink-400">{t.qty}× </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {showNew && (
        <NewAppointmentModal treatments={treatments} therapists={therapists}
          onClose={() => setShowNew(false)}
          onSuccess={() => { setShowNew(false); load() }} />
      )}
      {showCatalog && (
        <CatalogModal treatments={treatments} therapists={therapists}
          onClose={() => setShowCatalog(false)} />
      )}
      {selected && (
        <AppointmentModal appointment={selected}
          onClose={() => setSelected(null)}
          onUpdate={() => { setSelected(null); load() }} />
      )}
    </div>
  )
}

function KPI({ label, value, tone }: { label: string; value: number | string; tone?: 'success' }) {
  const cls = tone === 'success' ? 'text-sage-700' : 'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="text-[11px] uppercase tracking-wider text-ink-400">{label}</div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// Catalog
// ────────────────────────────────────────────────────────────────────

function CatalogModal({
  treatments, therapists, onClose,
}: { treatments: Treatment[]; therapists: Therapist[]; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card-luxury p-6 max-w-3xl w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-lg text-ink-700">Catálogo de tratamentos</h3>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-700"><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="space-y-3">
          {treatments.map(t => (
            <div key={t.id} className="card-luxury p-4 border-l-4"
              style={{ borderLeftColor: t.is_signature ? '#CC8B62' : '#E8E0D4' }}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <h4 className="font-display text-base text-ink-700">{t.name}</h4>
                    {t.is_signature && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-clay-50 text-clay-700">
                        Signature
                      </span>
                    )}
                    <span className="text-[10px] uppercase tracking-wider text-ink-400">
                      {categoryLabel(t.category)}
                    </span>
                  </div>
                  {t.description && <p className="text-xs text-ink-500 mt-1">{t.description}</p>}
                  <div className="flex items-center gap-3 mt-2 text-[11px] text-ink-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={11} strokeWidth={1.5} />{t.duration_minutes}min
                    </span>
                    <span>· comissão {t.therapist_commission_pct}%</span>
                    {t.benefits.length > 0 && (
                      <span className="text-ink-500">· {t.benefits.join(' · ')}</span>
                    )}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-display text-2xl text-ink-700">{fmtBRL(Number(t.price))}</div>
                </div>
              </div>
            </div>
          ))}
          <div className="pt-4 border-t border-bone-200">
            <h4 className="font-display text-base text-ink-700 mb-3">Terapeutas</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {therapists.map(t => (
                <div key={t.id} className="card-luxury p-3">
                  <div className="font-medium text-ink-700">{t.name}</div>
                  {t.bio && <p className="text-[11px] text-ink-500 mt-1">{t.bio}</p>}
                  <div className="text-[10px] text-ink-400 mt-2 uppercase tracking-wider">
                    {t.specialties.map(categoryLabel).join(' · ')}
                  </div>
                  <div className="text-[10px] text-ink-400 mt-0.5">
                    Comissão {t.commission_pct}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// New appointment
// ────────────────────────────────────────────────────────────────────

function todayPlus(days: number, hour = 14): Date {
  const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d
}
function dtLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function NewAppointmentModal({
  treatments, therapists, onClose, onSuccess,
}: { treatments: Treatment[]; therapists: Therapist[]; onClose: () => void; onSuccess: () => void }) {
  const [form, setForm] = useState({
    treatment_id: treatments[0]?.id || '',
    therapist_id: '',
    scheduled_at: dtLocal(todayPlus(0, 14)),
    guest_name: '',
    guest_phone: '',
    guest_email: '',
    notes: '',
  })
  const [linkRes, setLinkRes] = useState<string | null>(null)
  const [resQuery, setResQuery] = useState('')
  const [reservations, setReservations] = useState<ResLite[]>([])
  const [showResSearch, setShowResSearch] = useState(false)
  const [busy, setBusy] = useState(false)

  const treatment = treatments.find(t => t.id === form.treatment_id)
  const eligibleTherapists = therapists.filter(t =>
    t.treatment_ids.length === 0 || t.treatment_ids.includes(form.treatment_id))

  useEffect(() => {
    if (!showResSearch) return
    const tm = setTimeout(async () => {
      const { data } = await supabase.rpc('fb_active_reservations', { p_query: resQuery || null })
      setReservations(((data as { ok: boolean; reservations: ResLite[] })?.reservations) ?? [])
    }, 200)
    return () => clearTimeout(tm)
  }, [resQuery, showResSearch])

  async function submit() {
    if (!form.treatment_id || !form.guest_name.trim()) {
      toast.error('Tratamento e nome do hóspede obrigatórios'); return
    }
    setBusy(true)
    const { data, error } = await supabase.rpc('spa_create_appointment', {
      p_treatment_id: form.treatment_id,
      p_scheduled_at: new Date(form.scheduled_at).toISOString(),
      p_guest_name: form.guest_name.trim(),
      p_therapist_id: form.therapist_id || null,
      p_reservation_id: linkRes || null,
      p_guest_phone: form.guest_phone.trim() || null,
      p_guest_email: form.guest_email.trim() || null,
      p_notes: form.notes.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) {
      toast.error(r.error === 'therapist_conflict' ? 'Terapeuta ocupado neste horário' :
                  r.error || 'Erro')
      return
    }
    toast.success('Agendamento criado'); onSuccess()
  }

  const linked = reservations.find(r => r.id === linkRes)

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card-luxury p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-lg text-ink-700">Novo agendamento spa</h3>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-700"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Tratamento</label>
            <select value={form.treatment_id}
              onChange={e => setForm({ ...form, treatment_id: e.target.value, therapist_id: '' })}
              className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm">
              {treatments.map(t => (
                <option key={t.id} value={t.id}>
                  {t.name}{t.is_signature ? ' (signature)' : ''} · {t.duration_minutes}min · {fmtBRL(Number(t.price))}
                </option>
              ))}
            </select>
            {treatment?.contraindications && (
              <p className="text-[10px] text-clay-600 mt-1 inline-flex items-center gap-1">
                <AlertCircle size={10} strokeWidth={1.5} />{treatment.contraindications}
              </p>
            )}
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Terapeuta</label>
            <select value={form.therapist_id}
              onChange={e => setForm({ ...form, therapist_id: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm">
              <option value="">— a definir —</option>
              {eligibleTherapists.map(t => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Data &amp; hora</label>
            <input type="datetime-local" value={form.scheduled_at}
              onChange={e => setForm({ ...form, scheduled_at: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Hóspede</label>
              <input type="text" value={form.guest_name}
                onChange={e => setForm({ ...form, guest_name: e.target.value })}
                placeholder="Nome completo"
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
            </div>
            <input type="tel" value={form.guest_phone}
              onChange={e => setForm({ ...form, guest_phone: e.target.value })}
              placeholder="Telefone"
              className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
            <input type="email" value={form.guest_email}
              onChange={e => setForm({ ...form, guest_email: e.target.value })}
              placeholder="Email"
              className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Vincular a reserva</label>
            {linked ? (
              <div className="card-luxury p-3 flex items-center justify-between">
                <div>
                  <div className="font-mono text-sm text-ink-700">{linked.confirmation_code}</div>
                  <div className="text-xs text-ink-500">{linked.guest_name}</div>
                </div>
                <button onClick={() => setLinkRes(null)} className="text-ink-400 hover:text-clay-700">
                  <X size={14} strokeWidth={1.5} />
                </button>
              </div>
            ) : (
              <button onClick={() => setShowResSearch(!showResSearch)}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm text-ink-500 hover:text-ink-700 inline-flex items-center justify-between">
                <span>Buscar reserva in-house</span>
                <ChevronDown size={14} strokeWidth={1.5} />
              </button>
            )}
            {showResSearch && !linked && (
              <div className="mt-2 space-y-1">
                <div className="relative">
                  <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
                  <input type="text" value={resQuery}
                    onChange={e => setResQuery(e.target.value)}
                    placeholder="Código ou hóspede…"
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {reservations.map(r => (
                    <button key={r.id}
                      onClick={() => { setLinkRes(r.id); setShowResSearch(false); setForm({ ...form, guest_name: r.guest_name || form.guest_name }) }}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs border border-bone-200 hover:border-clay-300 hover:bg-bone-50">
                      <div className="flex justify-between">
                        <span className="font-mono">{r.confirmation_code}</span>
                        {r.room_numbers && r.room_numbers.length > 0 && (
                          <span className="text-[10px] text-ink-400">qto {r.room_numbers.join(',')}</span>
                        )}
                      </div>
                      <div className="text-ink-500 truncate">{r.guest_name || '—'}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Observações</label>
            <textarea value={form.notes}
              onChange={e => setForm({ ...form, notes: e.target.value })} rows={2}
              placeholder="Pressão preferida, restrições, ocasião especial…"
              className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-bone-200">
            <button onClick={onClose} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Cancelar</button>
            <button onClick={submit} disabled={busy}
              className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50">
              {busy ? 'Agendando…' : 'Agendar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// Appointment detail modal
// ────────────────────────────────────────────────────────────────────

function AppointmentModal({
  appointment, onClose, onUpdate,
}: { appointment: Appointment; onClose: () => void; onUpdate: () => void }) {
  const [busy, setBusy] = useState(false)
  const [showComplete, setShowComplete] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState<string>('charge_to_room')

  async function complete() {
    setBusy(true)
    const { data, error } = await supabase.rpc('spa_complete_appointment', {
      p_appointment_id: appointment.id,
      p_payment_method: paymentMethod,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) {
      toast.error(r.error === 'no_reservation_for_charge_to_room' ? 'Sem reserva pra lançar no quarto' :
                  r.error === 'no_open_folio' ? 'Reserva não tem folio aberto' :
                  r.error || 'Erro')
      return
    }
    toast.success(paymentMethod === 'charge_to_room' ? 'Realizado e lançado no quarto' : 'Realizado')
    onUpdate()
  }

  async function cancel() {
    if (!confirm('Cancelar este agendamento?')) return
    const { data, error } = await supabase.rpc('spa_cancel_appointment', {
      p_appointment_id: appointment.id, p_reason: 'cancelado pelo manager',
    })
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean }
    if (!r.ok) { toast.error('Não foi possível cancelar'); return }
    toast.success('Agendamento cancelado'); onUpdate()
  }

  const isCompleted = appointment.status === 'completed'
  const isCancelled = appointment.status === 'cancelled'

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card-luxury p-6 max-w-md w-full" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="font-display text-lg text-ink-700">{appointment.treatment.name}</h3>
            <div className="flex items-center gap-2 mt-1">
              <span className={cn('text-[10px] px-2 py-0.5 rounded-full', statusCls(appointment.status))}>
                {statusLabel(appointment.status)}
              </span>
              <span className="text-[10px] text-ink-400 uppercase tracking-wider">
                {categoryLabel(appointment.treatment.category)}
              </span>
            </div>
          </div>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-700"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <Clock size={14} strokeWidth={1.5} className="text-ink-400" />
            <span className="text-ink-700">
              {new Date(appointment.scheduled_at).toLocaleString(getBcpLocaleNow(), { dateStyle: 'long', timeStyle: 'short' })}
              {' · '}{appointment.duration_minutes}min
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Users size={14} strokeWidth={1.5} className="text-ink-400" />
            <span className="text-ink-700">{appointment.guest_name}</span>
          </div>
          {appointment.therapist && (
            <div className="flex items-center gap-2">
              <Sparkles size={14} strokeWidth={1.5} className="text-ink-400" />
              <span className="text-ink-700">com {appointment.therapist.name}</span>
            </div>
          )}
          {appointment.reservation_code && (
            <div className="flex items-center gap-2 text-sage-700">
              <BedDouble size={14} strokeWidth={1.5} />
              <span>Reserva {appointment.reservation_code}</span>
            </div>
          )}
          {appointment.notes && (
            <div className="text-xs text-ink-500 italic mt-2 p-2 bg-bone-50 rounded">"{appointment.notes}"</div>
          )}
        </div>

        <div className="mt-4 pt-4 border-t border-bone-200 space-y-1.5 text-sm">
          <div className="flex justify-between"><span className="text-ink-500">Preço</span><span className="text-ink-700 font-medium">{fmtBRL(Number(appointment.price))}</span></div>
          <div className="flex justify-between"><span className="text-ink-500">Comissão {appointment.commission_pct}%</span><span className="text-sage-700">{fmtBRL(Number(appointment.commission_amount))}</span></div>
          {appointment.payment_method && (
            <div className="flex justify-between"><span className="text-ink-500">Pagamento</span>
              <span className="text-ink-700">
                {appointment.payment_method === 'charge_to_room' ? 'Lançado no quarto' :
                 appointment.payment_method === 'cash' ? 'Dinheiro' :
                 appointment.payment_method === 'pix' ? 'Pix' :
                 appointment.payment_method.startsWith('card_') ? 'Cartão' : appointment.payment_method}
              </span>
            </div>
          )}
        </div>

        {!isCompleted && !isCancelled && (
          <div className="mt-4 pt-4 border-t border-bone-200">
            {!showComplete ? (
              <div className="flex gap-2">
                <button onClick={cancel}
                  className="px-4 py-2 text-sm border border-bone-300 text-ink-500 hover:text-clay-700 rounded-full">
                  Cancelar
                </button>
                <button onClick={() => setShowComplete(true)}
                  className="flex-1 px-4 py-2 text-sm bg-sage-500 hover:bg-sage-600 text-white rounded-full inline-flex items-center justify-center gap-1.5">
                  <CheckCircle2 size={14} strokeWidth={1.5} />Marcar realizado
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block text-[11px] uppercase tracking-wider text-ink-400">Forma de pagamento</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'charge_to_room', label: 'Lançar no quarto', enabled: !!appointment.reservation_id },
                    { id: 'cash', label: 'Dinheiro', enabled: true },
                    { id: 'card_credit', label: 'Cartão crédito', enabled: true },
                    { id: 'pix', label: 'Pix', enabled: true },
                  ].map(m => (
                    <button key={m.id} onClick={() => m.enabled && setPaymentMethod(m.id)}
                      disabled={!m.enabled}
                      className={cn('px-3 py-2 rounded-lg text-xs border',
                        paymentMethod === m.id ? 'border-clay-400 bg-clay-50 text-ink-700' :
                        m.enabled ? 'border-bone-200 text-ink-500 hover:border-bone-300' :
                        'border-bone-200 text-ink-300 opacity-50 cursor-not-allowed')}>
                      {m.label}
                    </button>
                  ))}
                </div>
                {paymentMethod === 'charge_to_room' && !appointment.reservation_id && (
                  <p className="text-[10px] text-clay-600">Não há reserva vinculada · escolha outro método.</p>
                )}
                <div className="flex gap-2">
                  <button onClick={() => setShowComplete(false)}
                    className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Voltar</button>
                  <button onClick={complete} disabled={busy || (paymentMethod === 'charge_to_room' && !appointment.reservation_id)}
                    className="flex-1 px-4 py-2 text-sm bg-sage-500 hover:bg-sage-600 text-white rounded-full disabled:opacity-50">
                    {busy ? 'Salvando…' : 'Confirmar'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
