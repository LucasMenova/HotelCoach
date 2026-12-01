'use client'

/**
 * MICE Hub — eventos do hotel.
 *
 * Sprint 31+32: dashboard, lista, criação.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Calendar, Plus, X, Users, Wallet, TrendingUp, ChevronRight,
  Building2, Heart, Briefcase, Cake, Mic2, Search, MapPin, Clock, FileCheck2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  active_events: number
  inquiry: number
  in_proposal: number
  confirmed: number
  signed: number
  revenue_30d: number
  pipeline_value: number
  upcoming: Array<{
    id: string; name: string; kind: string; status: string;
    start_date: string; expected_pax: number;
    organizer_name: string; contracted_total: number; venue_name: string | null;
  }>
}

type EventRow = {
  id: string; name: string; kind: string; status: string;
  start_date: string; end_date: string; expected_pax: number;
  organizer_name: string; organizer_company: string | null;
  venue_name: string | null;
  estimated_total: number; contracted_total: number;
  has_contract: boolean; sales_rep_name: string | null;
}

type Venue = {
  id: string; name: string; capacity_max: number;
  layouts: Array<{ name: string; capacity: number }>; daily_rate: number;
}

const KINDS = [
  { id: 'wedding', label: 'Casamento', icon: <Heart size={14} strokeWidth={1.5} /> },
  { id: 'corporate', label: 'Corporativo', icon: <Briefcase size={14} strokeWidth={1.5} /> },
  { id: 'birthday', label: 'Aniversário', icon: <Cake size={14} strokeWidth={1.5} /> },
  { id: 'meeting', label: 'Reunião', icon: <Users size={14} strokeWidth={1.5} /> },
  { id: 'workshop', label: 'Workshop', icon: <Mic2 size={14} strokeWidth={1.5} /> },
  { id: 'social', label: 'Social', icon: <Users size={14} strokeWidth={1.5} /> },
  { id: 'gala', label: 'Gala', icon: <Building2 size={14} strokeWidth={1.5} /> },
  { id: 'retreat', label: 'Retreat', icon: <Building2 size={14} strokeWidth={1.5} /> },
  { id: 'press', label: 'Imprensa', icon: <Mic2 size={14} strokeWidth={1.5} /> },
  { id: 'other', label: 'Outro', icon: <Building2 size={14} strokeWidth={1.5} /> },
] as const

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function fmtBRLshort(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `R$ ${(v / 1_000).toFixed(1)}k`
  return fmtBRL(v)
}
function fmtDate(s: string): string {
  return new Date(s + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
}
function kindLabel(k: string): string { return KINDS.find(x => x.id === k)?.label || k }
function kindIcon(k: string) { return KINDS.find(x => x.id === k)?.icon || <Building2 size={14} strokeWidth={1.5} /> }

function statusPill(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    inquiry: { label: 'Avaliação', cls: 'bg-bone-100 text-ink-500 border-cc-border' },
    proposal_sent: { label: 'Proposta', cls: 'bg-clay-50 text-clay-600 border-clay-200' },
    negotiating: { label: 'Negociando', cls: 'bg-clay-100 text-clay-600 border-clay-200' },
    confirmed: { label: 'Confirmado', cls: 'bg-sage-50 text-sage-700 border-sage-200' },
    contract_signed: { label: 'Contrato', cls: 'bg-sage-100 text-sage-700 border-sage-200' },
    executed: { label: 'Realizado', cls: 'bg-sage-100 text-sage-700 border-sage-200' },
    cancelled: { label: 'Cancelado', cls: 'bg-bone-200 text-ink-400 border-cc-border' },
  }
  const m = map[status] || { label: status, cls: 'bg-bone-100 text-ink-500 border-cc-border' }
  return <span className={cn('inline-block text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap', m.cls)}>{m.label}</span>
}

export default function EventsHubPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [events, setEvents] = useState<EventRow[]>([])
  const [filter, setFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const [d, e] = await Promise.all([
      supabase.rpc('mice_dashboard'),
      supabase.rpc('mice_list_events', { p_status: null, p_from: null, p_to: null }),
    ])
    if (!d.error) setDashboard(d.data as Dashboard)
    if (!e.error) setEvents(((e.data as { ok: boolean; events: EventRow[] })?.events) ?? [])
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const filteredEvents = events.filter(e => {
    if (filter !== 'all' && e.status !== filter) return false
    if (search && !e.name.toLowerCase().includes(search.toLowerCase()) &&
        !e.organizer_name.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  return (
    <div className="page-enter">
      <Header title={tt('nav.events', 'Eventos')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">Serviços · eventos & MICE</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2 mb-2">
              Eventos &amp; MICE
            </h1>
            <p className="text-sm text-ink-400">
              {dashboard ? (
                <>
                  <span className="font-mono tabular-nums">{dashboard.active_events}</span> ativos
                  {' · '}pipeline <span className="font-mono tabular-nums">{fmtBRLshort(Number(dashboard.pipeline_value))}</span>
                  {' · '}receita 30d <span className="font-mono tabular-nums">{fmtBRLshort(Number(dashboard.revenue_30d))}</span>
                </>
              ) : 'Casamentos, corporativos e sociais.'}
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Link href="/manager/events/calendar"
              className="cc-btn-secondary">
              <Calendar size={14} strokeWidth={1.5} />Disponibilidade salões
            </Link>
            <button onClick={() => setShowForm(true)}
              className="cc-btn-primary">
              <Plus size={14} strokeWidth={1.5} />Novo evento
            </button>
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-3" aria-busy="true"><div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[0, 1, 2, 3].map(i => <div key={i} className="h-24 rounded-[20px] skeleton-shimmer" />)}</div><div className="h-64 rounded-[20px] skeleton-shimmer" /><p className="mono-label text-center">Carregando…</p></div>
        ) : (
          <>
            {dashboard && (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <KPI label="Ativos" value={Number(dashboard.active_events)} />
                <KPI label="Em avaliação" value={Number(dashboard.inquiry)} />
                <KPI label="Em proposta" value={Number(dashboard.in_proposal)} />
                <KPI label="Confirmados" value={Number(dashboard.confirmed)}
                  tone={dashboard.confirmed > 0 ? 'success' : undefined} />
                <KPI label="Pipeline" value={Number(dashboard.pipeline_value)} format={fmtBRLshort}
                  tone={Number(dashboard.pipeline_value) > 0 ? 'success' : undefined} />
              </div>
            )}

            {/* Filtros */}
            <div className="flex flex-wrap gap-2 items-center">
              <div className="flex gap-1 p-1 glass-subtle !rounded-full text-xs max-w-full overflow-x-auto" role="tablist">
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'inquiry', label: 'Avaliação' },
                  { id: 'proposal_sent', label: 'Proposta' },
                  { id: 'confirmed', label: 'Confirmados' },
                  { id: 'contract_signed', label: 'Com contrato' },
                ].map(b => (
                  <button key={b.id} onClick={() => setFilter(b.id)} role="tab" aria-selected={filter === b.id}
                    className={cn('relative px-3.5 py-1.5 rounded-full whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                      filter === b.id ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                    {filter === b.id && (
                      <ActivePill layoutId="events-filter" className="mh-nav-pill" />
                    )}
                    <span className="relative">{b.label}</span>
                  </button>
                ))}
              </div>
              <div className="relative flex-1 max-w-sm">
                <Search size={14} strokeWidth={1.5}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400 z-10 pointer-events-none" />
                <input value={search} onChange={e => setSearch(e.target.value)}
                  placeholder="Buscar por nome ou organizador…"
                  className="input !rounded-full !pl-9 !py-2 !text-xs" />
              </div>
            </div>

            {/* Lista */}
            {filteredEvents.length === 0 ? (
              <div className="card-luxury">
                <EmptyState
                  icon={<Calendar size={28} strokeWidth={1.5} />}
                  title={filter !== 'all' || search ? 'Nenhum evento neste filtro.' : 'Nenhum evento ainda.'}
                  description={filter !== 'all' || search ? 'Ajuste o filtro ou a busca.' : 'Registre o primeiro casamento, corporativo ou social.'}
                />
              </div>
            ) : (
              <div className="space-y-2">
                {filteredEvents.map(e => (
                  <Link key={e.id} href={`/manager/events/${e.id}`}
                    className="card-luxury p-4 md:px-5 flex items-center justify-between gap-4 group tap-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-400/60">
                    <div className="w-10 h-10 rounded-full glass-subtle !rounded-full text-sage-700 flex items-center justify-center shrink-0">
                      {kindIcon(e.kind)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-ink-700 truncate">{e.name}</span>
                        {statusPill(e.status)}
                        {e.has_contract && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-sage-200 bg-sage-100 text-sage-700 inline-flex items-center gap-1">
                            <FileCheck2 size={11} strokeWidth={1.5} />contrato
                          </span>
                        )}
                      </div>
                      <div className="text-[13px] text-ink-500 mt-0.5">
                        {e.organizer_name}
                        {e.organizer_company && <> · {e.organizer_company}</>}
                      </div>
                      <div className="font-mono text-[11px] text-ink-400 mt-1.5 flex items-center gap-3 flex-wrap tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Calendar size={11} strokeWidth={1.5} />
                          {fmtDate(e.start_date)}
                          {e.end_date !== e.start_date && <>– {fmtDate(e.end_date)}</>}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users size={11} strokeWidth={1.5} />{e.expected_pax} pax
                        </span>
                        {e.venue_name && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={11} strokeWidth={1.5} />{e.venue_name}
                          </span>
                        )}
                        <span>· {kindLabel(e.kind)}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-[15px] font-medium tabular-nums text-ink-700">
                        {fmtBRLshort(Number(e.contracted_total || e.estimated_total))}
                      </div>
                      <div className="mono-label mt-0.5">
                        {Number(e.contracted_total) > 0 ? 'contratado' : 'estimado'}
                      </div>
                    </div>
                    <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 group-hover:translate-x-0.5 transition-transform duration-mh-base ease-mh" />
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {showForm && (
        <NewEventModal onClose={() => setShowForm(false)}
          onSuccess={() => { setShowForm(false); load() }} />
      )}
    </div>
  )
}

function KPI({
  label, value, format, tone,
}: { label: string; value: number; format?: (n: number) => string; tone?: 'success' }) {
  const cls = tone === 'success' ? 'text-sage-700' : 'text-ink-700'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="kicker !text-[10px]">{label}</div>
      <CountUp value={Number(value) || 0} format={format} className={cn('block font-display text-[28px] md:text-[32px] leading-none mt-2.5 tabular-nums tracking-[-0.015em]', cls)} />
    </div>
  )
}

function todayPlus(days: number): string {
  const d = new Date(); d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function NewEventModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [venues, setVenues] = useState<Venue[]>([])
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    name: '', kind: 'corporate' as string,
    start_date: todayPlus(30), end_date: todayPlus(30),
    expected_pax: '20',
    organizer_name: '', organizer_company: '', organizer_email: '', organizer_phone: '',
    organizer_doc: '',
    venue_id: '', layout: '',
    notes: '',
  })

  useEffect(() => {
    (async () => {
      const { data } = await supabase.rpc('mice_list_venues')
      setVenues(((data as { ok: boolean; venues: Venue[] })?.venues) ?? [])
    })()
  }, [])

  async function submit() {
    if (!form.name.trim() || !form.organizer_name.trim()) {
      toast.error('Preencha nome do evento e organizador'); return
    }
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_create_event', {
      p_name: form.name.trim(),
      p_kind: form.kind,
      p_start_date: form.start_date,
      p_end_date: form.end_date,
      p_expected_pax: parseInt(form.expected_pax) || 1,
      p_organizer_name: form.organizer_name.trim(),
      p_organizer_company: form.organizer_company.trim() || null,
      p_organizer_email: form.organizer_email.trim() || null,
      p_organizer_phone: form.organizer_phone.trim() || null,
      p_organizer_doc: form.organizer_doc.trim() || null,
      p_venue_id: form.venue_id || null,
      p_layout: form.layout || null,
      p_notes: form.notes.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) {
      toast.error(r.error === 'venue_conflict' ? 'Salão já reservado nas datas escolhidas' :
                  r.error || 'Erro')
      return
    }
    toast.success('Evento criado'); onSuccess()
  }

  const selectedVenue = venues.find(v => v.id === form.venue_id)

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-2xl w-full max-h-[92vh] overflow-y-auto animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-start justify-between mb-5">
          <div>
            <p className="kicker">Eventos & MICE</p>
            <h3 className="font-display text-[26px] leading-tight text-ink-700 mt-1">Novo evento</h3>
          </div>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="cc-label">Nome do evento</label>
              <input type="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                placeholder="Ex: Casamento Beatriz e Rafael"
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Tipo</label>
              <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}
                className="input !py-2.5 !text-sm">
                {KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="cc-label">Início</label>
              <input type="date" value={form.start_date}
                onChange={e => setForm({ ...form, start_date: e.target.value, end_date: e.target.value > form.end_date ? e.target.value : form.end_date })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Fim</label>
              <input type="date" value={form.end_date}
                onChange={e => setForm({ ...form, end_date: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Pax esperados</label>
              <input type="number" min="1" value={form.expected_pax}
                onChange={e => setForm({ ...form, expected_pax: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
          </div>

          <div>
            <label className="cc-label">Salão</label>
            <select value={form.venue_id} onChange={e => setForm({ ...form, venue_id: e.target.value, layout: '' })}
              className="input !py-2.5 !text-sm">
              <option value="">— sem salão definido —</option>
              {venues.map(v => (
                <option key={v.id} value={v.id}>{v.name} (até {v.capacity_max} pax · {fmtBRL(Number(v.daily_rate))}/dia)</option>
              ))}
            </select>
          </div>

          {selectedVenue && selectedVenue.layouts.length > 0 && (
            <div>
              <label className="cc-label">Layout</label>
              <div className="flex flex-wrap gap-2">
                {selectedVenue.layouts.map(l => (
                  <button key={l.name} onClick={() => setForm({ ...form, layout: l.name })}
                    className={cn('px-3 py-1.5 rounded-full text-xs border tap-press transition-colors duration-mh-fast ease-mh',
                      form.layout === l.name
                        ? 'border-clay-400 bg-clay-400/10 text-ink-700'
                        : 'border-cc-border text-ink-500 hover:border-sage-300 hover:bg-sage-500/5')}>
                    {l.name} · {l.capacity}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-cc-border">
            <div className="md:col-span-2 kicker">Organizador</div>
            <div>
              <label className="cc-label">Nome</label>
              <input type="text" value={form.organizer_name}
                onChange={e => setForm({ ...form, organizer_name: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Empresa</label>
              <input type="text" value={form.organizer_company}
                onChange={e => setForm({ ...form, organizer_company: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Email</label>
              <input type="email" value={form.organizer_email}
                onChange={e => setForm({ ...form, organizer_email: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Telefone</label>
              <input type="tel" value={form.organizer_phone}
                onChange={e => setForm({ ...form, organizer_phone: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div className="md:col-span-2">
              <label className="cc-label">CPF / CNPJ</label>
              <input type="text" value={form.organizer_doc}
                onChange={e => setForm({ ...form, organizer_doc: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
          </div>

          <div>
            <label className="cc-label">Observações</label>
            <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}
              rows={2} placeholder="Necessidades específicas, decoração, horário, etc"
              className="input !py-2.5 !text-sm resize-none" />
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-cc-border">
            <button onClick={onClose} className="cc-btn-ghost">Cancelar</button>
            <button onClick={submit} disabled={busy}
              className="cc-btn-primary">
              {busy ? 'Criando…' : 'Criar evento'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Pílula ativa que desliza entre abas (sem animação em FX lite / reduced motion). */
function ActivePill({ layoutId, className }: { layoutId: string; className: string }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.span
      layoutId={layoutId}
      className={`absolute inset-0 rounded-full ${className}`}
      transition={mode === 'lite' || reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}
