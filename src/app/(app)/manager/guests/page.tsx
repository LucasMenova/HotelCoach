'use client'

/**
 * Hóspedes — CRM completo do hotel.
 *
 * KPIs em cima, busca, chips de segmento, lista de hóspedes com stats
 * agregados (LTV, ADR médio, número de estadias, última visita).
 *
 * Backend: guest_crm_segments + guest_crm_search (migration 067).
 * Detalhe individual: /manager/guests/[id]
 *
 * "Cadastrar hóspede" continua funcionando direto via tabela hotel_guests
 * (RLS protege) e dispara emitClientEvent. Não passamos por RPC porque
 * é INSERT puro sem agregação.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Plus, Users, X, Search, Mail, Phone, Crown, Sparkles, Moon,
  Cake, UserPlus, ChevronRight, Pencil, MapPin, FileText, Wallet, Calendar,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { emitClientEvent } from '@/lib/client-events'
import { cn } from '@/lib/utils'

type Segments = {
  ok: boolean
  total: number
  vips: number
  frequent: number
  dormant: number
  birthday_this_month: number
  new: number
}

type GuestRow = {
  id: string
  full_name: string
  email: string | null
  phone: string | null
  document_number: string | null
  document_type: string | null
  nationality: string | null
  city: string | null
  loyalty_tier: 'bronze' | 'silver' | 'gold' | 'vip' | null
  date_of_birth: string | null
  stays_count: number
  ltv: number
  last_stay: string | null
  avg_adr: number
  segment: 'vip' | 'frequent' | 'regular' | 'dormant' | 'new'
  birthday_month: boolean
}

type FormState = {
  fullName: string
  email: string
  phone: string
  documentType: 'cpf' | 'cnpj' | 'passport' | 'rg' | 'foreign_id' | ''
  documentNumber: string
  nationality: string
  city: string
  state: string
  notes: string
}

const emptyForm: FormState = {
  fullName: '', email: '', phone: '',
  documentType: 'cpf', documentNumber: '',
  nationality: 'BR', city: '', state: '',
  notes: '',
}

type Filter = 'all' | 'vip' | 'frequent' | 'dormant' | 'birthday' | 'new'

const SEGMENT_LABEL: Record<GuestRow['segment'], { label: string; cls: string }> = {
  vip:      { label: 'VIP',      cls: 'bg-clay-50 border-clay-300 text-clay-700' },
  frequent: { label: 'Frequente', cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  regular:  { label: 'Regular',   cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  dormant:  { label: 'Dormente',  cls: 'bg-ink-50 border-ink-200 text-ink-500' },
  new:      { label: 'Novo',      cls: 'bg-bone-50 border-bone-200 text-ink-400' },
}

function formatBRL(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDateBR(d: string | null): string {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}

function relativeFromNow(d: string | null): string {
  if (!d) return '—'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / (1000 * 60 * 60 * 24))
  if (days < 0) return formatDateBR(d)
  if (days < 7) return `há ${days}d`
  if (days < 30) return `há ${Math.floor(days / 7)}sem`
  if (days < 365) return `há ${Math.floor(days / 30)}m`
  return `há ${Math.floor(days / 365)}a`
}

export default function HotelGuestsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [segments, setSegments] = useState<Segments | null>(null)
  const [guests, setGuests] = useState<GuestRow[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const [segRes, listRes] = await Promise.all([
      supabase.rpc('guest_crm_segments', { p_property_id: propertyId }),
      supabase.rpc('guest_crm_search',   {
        p_property_id: propertyId,
        p_query: search.trim() || null,
        p_segment: filter,
      }),
    ])
    if (!segRes.error) setSegments(segRes.data as Segments)
    if (listRes.error) {
      toast.error(listRes.error.message)
      setGuests([])
    } else {
      const r = listRes.data as { ok: boolean; guests: GuestRow[] } | null
      setGuests(r?.guests ?? [])
    }
    setLoading(false)
  }, [propertyId, authLoading, currentUser, search, filter])

  usePageBootstrap(load, setLoading)

  // Debounce search
  useEffect(() => {
    if (!search) return
    const id = setTimeout(() => load(), 250)
    return () => clearTimeout(id)
  }, [search, load])

  const handleSave = async () => {
    if (!propertyId) return
    if (!form.fullName.trim()) { toast.error('Informe o nome'); return }
    setSaving(true)
    const id = `hg-${Date.now()}`
    const payload = {
      id,
      property_id: propertyId,
      full_name: form.fullName.trim(),
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      document_type: form.documentType || null,
      document_number: form.documentNumber.trim() || null,
      document_country: 'BR',
      nationality: form.nationality.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      country: 'BR',
      marketing_opt_in: false,
      fnrh_sent: false,
      notes: form.notes.trim() || null,
    }
    const { error } = await supabase.from('hotel_guests').insert(payload)
    if (error) { toast.error(error.message); setSaving(false); return }
    emitClientEvent({
      type: 'guest.registered',
      entityType: 'hotel_guest', entityId: id, propertyId,
      payload: { fullName: form.fullName.trim(), email: form.email.trim() || undefined, actorId: currentUser?.id },
    })
    toast.success('Hóspede cadastrado')
    setShowForm(false); setForm(emptyForm); setSaving(false)
    load()
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Hóspedes" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Hóspedes
            </h1>
            <p className="text-sm text-ink-400">
              {segments ? `${segments.total} cadastrados` : 'Carregando…'} ·
              {' '}histórico, gasto e segmentação automática
            </p>
          </div>
          <button onClick={() => setShowForm(true)} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            <span className="hidden sm:inline">Novo hóspede</span>
          </button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <KpiTile icon={<Crown size={16} strokeWidth={1.5} />}
            label="VIPs" value={segments?.vips ?? '—'}
            tone="vip" hint="≥5 estadias ou ≥R$10k" />
          <KpiTile icon={<Sparkles size={16} strokeWidth={1.5} />}
            label="Frequentes" value={segments?.frequent ?? '—'}
            tone="frequent" hint="3 a 4 estadias" />
          <KpiTile icon={<Moon size={16} strokeWidth={1.5} />}
            label="Dormentes" value={segments?.dormant ?? '—'}
            tone="dormant" hint="sem voltar há +180 dias" />
          <KpiTile icon={<Cake size={16} strokeWidth={1.5} />}
            label="Aniversário" value={segments?.birthday_this_month ?? '—'}
            tone="birthday" hint="aniversário neste mês" />
          <KpiTile icon={<UserPlus size={16} strokeWidth={1.5} />}
            label="Novos" value={segments?.new ?? '—'}
            hint="ainda sem estadia" />
        </div>

        {/* Search */}
        <div className="relative">
          <Search size={16} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
          <input
            type="text" placeholder="Buscar nome, email, documento ou telefone…"
            value={search} onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 bg-bone-50 border border-bone-200 rounded-xl text-sm text-ink-700 placeholder:text-ink-300 focus:outline-none focus:border-sage-400"
          />
        </div>

        {/* Filter chips */}
        <div className="flex items-center gap-2 flex-wrap">
          {([
            { id: 'all',      label: 'Todos',         count: segments?.total ?? 0 },
            { id: 'vip',      label: 'VIPs',          count: segments?.vips ?? 0 },
            { id: 'frequent', label: 'Frequentes',    count: segments?.frequent ?? 0 },
            { id: 'dormant',  label: 'Dormentes',     count: segments?.dormant ?? 0 },
            { id: 'birthday', label: 'Aniversário',   count: segments?.birthday_this_month ?? 0 },
            { id: 'new',      label: 'Novos',         count: segments?.new ?? 0 },
          ] as { id: Filter; label: string; count: number }[]).map(c => (
            <button
              key={c.id} onClick={() => setFilter(c.id)}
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

        {/* List */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : guests.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Users size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nenhum hóspede com esse filtro."
              description="Tente outra busca ou outro segmento."
              action={
                <button onClick={() => { setSearch(''); setFilter('all') }} className="cc-btn-ghost">
                  Limpar filtros
                </button>
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {guests.map(g => <GuestCard key={g.id} guest={g} />)}
          </div>
        )}

        {/* Modal novo hóspede */}
        {showForm && (
          <div className="fixed inset-0 z-50 bg-ink-700/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowForm(false)}>
            <div className="card-luxury max-w-lg w-full p-5 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-display text-base text-ink-700">Novo hóspede</h3>
                <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg">
                  <X size={16} strokeWidth={1.5} className="text-ink-400" />
                </button>
              </div>
              <div className="space-y-3">
                <input className="input" placeholder="Nome completo *" autoFocus
                  value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <input className="input" type="email" placeholder="Email"
                    value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
                  <input className="input" type="tel" placeholder="Telefone"
                    value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select className="input" value={form.documentType} onChange={e => setForm({ ...form, documentType: e.target.value as FormState['documentType'] })}>
                    <option value="cpf">CPF</option>
                    <option value="cnpj">CNPJ</option>
                    <option value="passport">Passaporte</option>
                    <option value="rg">RG</option>
                    <option value="foreign_id">Documento estrangeiro</option>
                  </select>
                  <input className="input" placeholder="Número"
                    value={form.documentNumber} onChange={e => setForm({ ...form, documentNumber: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input className="input" placeholder="Cidade"
                    value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} />
                  <input className="input" placeholder="Estado"
                    value={form.state} onChange={e => setForm({ ...form, state: e.target.value })} />
                </div>
                <textarea className="input min-h-[60px]" placeholder="Notas internas"
                  value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
                <button onClick={handleSave} disabled={!form.fullName.trim() || saving}
                  className="cc-btn-primary w-full justify-center disabled:opacity-40">
                  <Plus size={14} strokeWidth={1.5} /> {saving ? 'Salvando…' : 'Cadastrar'}
                </button>
              </div>
            </div>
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
  tone?: 'vip' | 'frequent' | 'dormant' | 'birthday'
}) {
  const toneCls =
    tone === 'vip'      ? 'text-clay-500' :
    tone === 'frequent' ? 'text-sage-600' :
    tone === 'dormant'  ? 'text-ink-400' :
    tone === 'birthday' ? 'text-clay-400' :
                          'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className={cn('flex items-center gap-1.5 text-[11px] uppercase tracking-wider', toneCls)}>
        {icon}
        <span>{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}

function GuestCard({ guest }: { guest: GuestRow }) {
  const seg = SEGMENT_LABEL[guest.segment]
  const initials = guest.full_name.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase()

  return (
    <Link
      href={`/manager/guests/${guest.id}`}
      className="card-luxury p-4 hover:border-sage-300 transition-colors group"
    >
      <div className="flex items-start gap-3">
        <div className={cn(
          'w-10 h-10 rounded-full flex items-center justify-center font-medium text-sm flex-shrink-0',
          guest.segment === 'vip' ? 'bg-clay-100 text-clay-700' :
          guest.segment === 'frequent' ? 'bg-sage-100 text-sage-700' :
                                          'bg-bone-100 text-ink-500'
        )}>
          {initials}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <p className="font-medium text-sm text-ink-700 truncate">{guest.full_name}</p>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', seg.cls)}>
              {guest.segment === 'vip' && <Crown size={9} strokeWidth={1.5} />}
              {seg.label}
            </span>
            {guest.birthday_month && (
              <span className="text-[10px] px-2 py-0.5 rounded-full border bg-clay-50 border-clay-200 text-clay-600 inline-flex items-center gap-1">
                <Cake size={9} strokeWidth={1.5} />
                aniversário
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-ink-400 flex-wrap">
            {guest.email && (
              <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                <Mail size={10} strokeWidth={1.5} />
                {guest.email}
              </span>
            )}
            {guest.phone && (
              <span className="inline-flex items-center gap-1">
                <Phone size={10} strokeWidth={1.5} />
                {guest.phone}
              </span>
            )}
            {guest.city && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={10} strokeWidth={1.5} />
                {guest.city}
              </span>
            )}
          </div>
        </div>
        <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-500 flex-shrink-0 mt-1" />
      </div>

      {guest.stays_count > 0 && (
        <div className="mt-3 pt-3 border-t border-bone-100 grid grid-cols-3 gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-ink-400">Estadias</div>
            <div className="text-sm font-medium text-ink-700">{guest.stays_count}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-ink-400">LTV</div>
            <div className="text-sm font-medium text-ink-700">{formatBRL(guest.ltv)}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-ink-400">Última visita</div>
            <div className="text-sm font-medium text-ink-700">{relativeFromNow(guest.last_stay)}</div>
          </div>
        </div>
      )}
    </Link>
  )
}
