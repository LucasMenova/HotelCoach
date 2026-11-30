'use client'

/**
 * Lost & Found — objetos perdidos/achados pelos hóspedes.
 *
 * Felipe (Totvs): "celular esquecido no quarto, joia no banheiro,
 * passaporte no lobby — preciso registrar onde foi achado, foto,
 * categorizar, e devolver pro dono com documento de retirada."
 *
 * Lifecycle:
 *   found → claimed (hóspede reclamou) | shipped (correio) |
 *           donated (após X dias) | disposed (medicamento vencido)
 *
 * Visual (Design System v3): KPIs com CountUp, busca + pílulas em vidro,
 * modal de devolução com scrim petróleo e painel glass-strong.
 */
import { useCallback, useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Plus, Trash2, X, Save, Search, Box, MapPin, ArrowRight, FileText, Smartphone,
  Gem, Shirt, Briefcase, Droplet, Pill, Banknote, CalendarDays,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { lostItemMapper, roomMapper } from '@/lib/db-mappers'
import type { LostItem, LostItemCategory, LostItemStatus, Room } from '@/lib/types'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { usePrompt } from '@/components/shared/PromptDialog'

const CATEGORY_LABELS: Record<LostItemCategory, string> = {
  document: 'Documento',
  electronics: 'Eletrônico',
  jewelry: 'Joia',
  clothing: 'Roupa',
  bag: 'Bolsa/Mala',
  cosmetics: 'Cosmético',
  medication: 'Medicamento',
  cash: 'Dinheiro',
  other: 'Outro',
}

const CATEGORY_ICON: Record<LostItemCategory, typeof Box> = {
  document: FileText,
  electronics: Smartphone,
  jewelry: Gem,
  clothing: Shirt,
  bag: Briefcase,
  cosmetics: Droplet,
  medication: Pill,
  cash: Banknote,
  other: Box,
}

const STATUS_LABELS: Record<LostItemStatus, { label: string; tone: 'attention' | 'sage' | 'neutral' | 'alert' }> = {
  found: { label: 'Encontrado', tone: 'attention' },
  claimed: { label: 'Devolvido', tone: 'sage' },
  shipped: { label: 'Enviado', tone: 'sage' },
  donated: { label: 'Doado', tone: 'neutral' },
  disposed: { label: 'Descartado', tone: 'alert' },
}

const CHIP = 'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const TONE_CHIP: Record<'attention' | 'sage' | 'neutral' | 'alert', string> = {
  attention: 'bg-clay-50 text-clay-600 border-clay-200',
  sage:      'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  neutral:   'bg-bone-100 text-ink-500 border-bone-200',
  alert:     'bg-status-alert-soft text-status-alert-text border-status-alert-border',
}

type FormState = {
  category: LostItemCategory
  description: string
  foundLocation: string
  foundAtRoomId: string
}

const emptyForm: FormState = {
  category: 'other',
  description: '',
  foundLocation: '',
  foundAtRoomId: '',
}

type ClaimForm = {
  itemId: string
  name: string
  document: string
  notes: string
}

export default function LostFoundPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const { confirm, ConfirmHost } = useConfirm()
  const { prompt, PromptHost } = usePrompt()
  const [items, setItems] = useState<LostItem[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [statusFilter, setStatusFilter] = useState<'all' | LostItemStatus>('found')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [claimForm, setClaimForm] = useState<ClaimForm | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [itemsRes, roomsRes] = await Promise.all([
        supabase.from('lost_and_found').select('*').eq('property_id', propertyId).order('found_at', { ascending: false }),
        supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
      ])
      setItems((itemsRes.data ?? []).map(lostItemMapper.fromDb))
      setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const counts = {
    all: items.length,
    found: items.filter(i => i.status === 'found').length,
    claimed: items.filter(i => i.status === 'claimed').length,
    other: items.filter(i => i.status !== 'found' && i.status !== 'claimed').length,
  }

  const filtered = items.filter(i => {
    if (statusFilter !== 'all' && i.status !== statusFilter) return false
    if (search && !i.description.toLowerCase().includes(search.toLowerCase())
        && !(i.foundLocation ?? '').toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  const create = async () => {
    if (!propertyId) return
    if (!form.description.trim()) {
      toast.error('Descrição obrigatória')
      return
    }
    setBusy(true)
    const id = `lf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    const { error } = await supabase.from('lost_and_found').insert({
      id,
      property_id: propertyId,
      category: form.category,
      description: form.description.trim(),
      found_location: form.foundLocation.trim() || null,
      found_at_room_id: form.foundAtRoomId || null,
      found_at: new Date().toISOString(),
      found_by: currentUser?.id ?? null,
      status: 'found',
      photos: [],
    })
    if (error) { toast.error(error.message); setBusy(false); return }
    toast.success('Item registrado')
    setShowForm(false)
    setForm(emptyForm)
    setBusy(false)
    load()
  }

  const claim = async () => {
    if (!claimForm) return
    if (!claimForm.name.trim() || !claimForm.document.trim()) {
      toast.error('Nome e documento obrigatórios')
      return
    }
    setBusy(true)
    const { error } = await supabase.rpc('claim_lost_item', {
      p_item_id: claimForm.itemId,
      p_claimed_by_name: claimForm.name.trim(),
      p_claimed_by_document: claimForm.document.trim(),
      p_notes: claimForm.notes.trim() || null,
    })
    if (error) { toast.error(error.message); setBusy(false); return }
    toast.success('Item devolvido')
    setClaimForm(null)
    setBusy(false)
    load()
  }

  const dispose = async (itemId: string, disposition: 'donated' | 'disposed') => {
    const reason = await prompt({
      title: disposition === 'donated' ? 'Doar item' : 'Descartar item',
      label: disposition === 'donated' ? 'Pra quem foi doado?' : 'Motivo do descarte',
      placeholder: disposition === 'donated' ? 'Instituição ou pessoa' : 'Ex.: prazo de guarda vencido (90 dias)',
      confirmLabel: disposition === 'donated' ? 'Registrar doação' : 'Registrar descarte',
      required: true,
    })
    if (!reason) return
    const { error } = await supabase.rpc('dispose_lost_item', {
      p_item_id: itemId,
      p_disposition: disposition,
      p_reason: reason,
    })
    if (error) { toast.error(error.message); return }
    toast.success(disposition === 'donated' ? 'Marcado como doado' : 'Marcado como descartado')
    load()
  }

  const remove = async (id: string) => {
    if (!(await confirm({ title: 'Remover este registro?', description: 'O item sai do histórico de achados e perdidos.', confirmLabel: 'Remover', variant: 'danger' }))) return
    const { error } = await supabase.from('lost_and_found').delete().eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Removido')
    load()
  }


  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.lostFound', 'Lost & Found')} />
      <div className="mx-auto max-w-5xl px-6 md:px-10 py-8 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Hóspedes · Governança</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">Achados e perdidos</h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {counts.all} {counts.all === 1 ? 'item registrado' : 'itens registrados'}
              {counts.found > 0 && (
                <span className="text-clay-600"> · {counts.found} aguardando dono</span>
              )}
            </p>
          </div>
          {!showForm && (
            <button onClick={() => setShowForm(true)} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />
              Registrar item
            </button>
          )}
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiTile label="Aguardando" value={counts.found} dot="bg-clay-400" />
          <KpiTile label="Devolvidos" value={counts.claimed} dot="bg-sage-500" />
          <KpiTile label="Doados ou enviados" value={counts.other} dot="bg-ink-200" />
          <KpiTile label="Total" value={counts.all} dot="bg-ink-400" />
        </div>

        {/* Filtros */}
        <div className="glass-subtle rounded-[20px] md:rounded-full p-1.5 flex items-center gap-2 flex-wrap">
          <label className="relative flex-1 min-w-[220px]">
            <span className="sr-only">Buscar</span>
            <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
            <input
              type="search"
              placeholder="Buscar por descrição ou local"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input !rounded-full !py-2 !pl-10 !text-[13px]"
            />
          </label>
          <div role="tablist" aria-label="Filtrar por status" className="flex gap-0.5 overflow-x-auto">
            {([
              { v: 'all' as const, label: 'Todos', count: counts.all },
              { v: 'found' as const, label: 'Aguardando', count: counts.found },
              { v: 'claimed' as const, label: 'Devolvidos', count: counts.claimed },
            ]).map(opt => {
              const active = statusFilter === opt.v
              return (
                <button
                  key={opt.v}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(opt.v)}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                    'transition-colors duration-mh-fast ease-mh tap-press',
                    active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="lostfound-filter-pill"
                      aria-hidden
                      className="absolute inset-0 rounded-full mh-nav-pill"
                      transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                    />
                  )}
                  <span className="relative">{opt.label}</span>
                  <span className={cn(
                    'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                    active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                  )}>{opt.count}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Form de criação */}
        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 space-y-5 animate-scale-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="kicker mb-1">Novo registro</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">Registrar objeto</h3>
              </div>
              <button onClick={() => { setShowForm(false); setForm(emptyForm) }} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Categoria">
                <select
                  value={form.category}
                  onChange={e => setForm({ ...form, category: e.target.value as LostItemCategory })}
                  className="input"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </Field>
              <Field label="Quarto onde foi achado (opcional)">
                <select
                  value={form.foundAtRoomId}
                  onChange={e => setForm({ ...form, foundAtRoomId: e.target.value })}
                  className="input"
                >
                  <option value="">Sem quarto</option>
                  {rooms.map(r => (
                    <option key={r.id} value={r.id}>#{r.number} {r.floor != null ? `(${r.floor}º andar)` : ''}</option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Local específico (se não foi quarto)" hint="Lobby, restaurante, recepção, área externa">
              <input
                value={form.foundLocation}
                onChange={e => setForm({ ...form, foundLocation: e.target.value })}
                className="input"
                placeholder="lobby"
              />
            </Field>

            <Field label="Descrição do item *" hint="Cor, marca, característica que ajude a reconhecer">
              <textarea
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                className="input min-h-[80px] resize-none"
                placeholder="iPhone 14 azul com capa verde · 1 cabo USB-C"
              />
            </Field>

            <div className="flex justify-end gap-2 pt-4 border-t border-bone-200">
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost">
                Cancelar
              </button>
              <button onClick={create} disabled={busy} className="cc-btn-primary">
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Registrar'}
              </button>
            </div>
          </div>
        )}

        {/* Modal de devolução */}
        {claimForm && (
          <div
            className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/55 p-0 md:p-4 animate-fade-in"
            onClick={() => setClaimForm(null)}
            role="presentation"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="lf-claim-title"
              className="glass-strong liquid-edge w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-scale-in"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-start justify-between mb-2 gap-3">
                <div>
                  <p className="kicker mb-1">Devolução</p>
                  <h3 id="lf-claim-title" className="font-display text-[22px] leading-tight text-ink-700">Devolver objeto</h3>
                </div>
                <button onClick={() => setClaimForm(null)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
              <p className="text-sm text-ink-400 mb-5">
                Registre quem retirou. O documento garante a rastreabilidade.
              </p>
              <div className="space-y-4">
                <Field label="Nome de quem retirou *">
                  <input
                    value={claimForm.name}
                    onChange={e => setClaimForm({ ...claimForm, name: e.target.value })}
                    className="input"
                    autoFocus
                  />
                </Field>
                <Field label="Documento apresentado *">
                  <input
                    value={claimForm.document}
                    onChange={e => setClaimForm({ ...claimForm, document: e.target.value })}
                    className="input font-mono"
                    placeholder="RG / CPF / Passaporte"
                  />
                </Field>
                <Field label="Notas (opcional)">
                  <textarea
                    value={claimForm.notes}
                    onChange={e => setClaimForm({ ...claimForm, notes: e.target.value })}
                    className="input min-h-[60px] resize-none"
                  />
                </Field>
              </div>
              <div className="flex gap-2 mt-6">
                <button onClick={() => setClaimForm(null)} className="cc-btn-ghost flex-1">
                  Cancelar
                </button>
                <button onClick={claim} disabled={busy} className="cc-btn-primary flex-1">
                  <Save size={14} strokeWidth={1.5} />
                  {busy ? 'Salvando…' : 'Confirmar devolução'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lista */}
        {loading && items.length === 0 ? (
          <div className="space-y-2.5" aria-busy="true">
            {[0, 1, 2].map(i => <div key={i} className="h-[96px] rounded-[20px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Box size={28} strokeWidth={1.5} />}
              title={search || statusFilter !== 'all' ? 'Nada com esse filtro.' : 'Nenhum objeto registrado.'}
              description="Registre o que a governança encontra para devolver com documento."
              meta={`${counts.all} no histórico`}
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map(item => {
              const room = rooms.find(r => r.id === item.foundAtRoomId)
              const statusCfg = STATUS_LABELS[item.status]
              const CatIcon = CATEGORY_ICON[item.category] ?? Box
              return (
                <div key={item.id} className="card-luxury p-4 md:p-5">
                  <div className="flex items-start gap-4 flex-wrap md:flex-nowrap">
                    <div className={cn(
                      'shrink-0 w-11 h-11 rounded-[14px] flex items-center justify-center border',
                      item.status === 'found'
                        ? 'bg-clay-50 border-clay-200 text-clay-600'
                        : 'bg-bone-100 border-bone-200 text-ink-400',
                    )}>
                      <CatIcon size={18} strokeWidth={1.5} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1.5">
                        <span className="mono-label !text-[10px]">{CATEGORY_LABELS[item.category]}</span>
                        <span className={cn(CHIP, TONE_CHIP[statusCfg.tone])}>
                          {statusCfg.label}
                        </span>
                      </div>
                      <p className="text-sm text-ink-700 leading-relaxed">{item.description}</p>
                      <div className="text-[11px] text-ink-400 flex items-center gap-x-3 gap-y-1 flex-wrap mt-1.5">
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={12} strokeWidth={1.5} />
                          {room ? `Quarto ${room.number}` : item.foundLocation || 'local não informado'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <CalendarDays size={12} strokeWidth={1.5} />
                          {item.foundAt.toLocaleDateString(getBcpLocaleNow())}
                        </span>
                        {item.claimedAt && (
                          <span className="text-sage-700">
                            devolvido a {item.claimedByName} <span className="font-mono">({item.claimedByDocument})</span>
                          </span>
                        )}
                        {item.disposedAt && item.disposedReason && (
                          <span>{item.disposedReason}</span>
                        )}
                      </div>
                    </div>
                    {item.status === 'found' && (
                      <div className="flex md:flex-col items-center md:items-stretch gap-1 shrink-0">
                        <button
                          onClick={() => setClaimForm({ itemId: item.id, name: '', document: '', notes: '' })}
                          className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs"
                        >
                          <ArrowRight size={12} strokeWidth={1.5} />
                          Devolver
                        </button>
                        <button
                          onClick={() => dispose(item.id, 'donated')}
                          className="cc-btn-ghost !px-3 !py-1 !text-xs"
                        >
                          Doar
                        </button>
                        <button
                          onClick={() => dispose(item.id, 'disposed')}
                          className="cc-btn-ghost !px-3 !py-1 !text-xs hover:!text-mh-alert-critical"
                        >
                          Descartar
                        </button>
                      </div>
                    )}
                    {item.status !== 'found' && (
                      <button
                        onClick={() => remove(item.id)}
                        aria-label="Remover registro"
                        title="Remover registro"
                        className="p-2 rounded-full text-ink-300 shrink-0 tap-press transition-colors duration-mh-fast ease-mh hover:text-mh-alert-critical hover:bg-alert-soft/10"
                      >
                        <Trash2 size={14} strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <PromptHost />
      <ConfirmHost />
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="cc-label">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-ink-400 mt-1.5">{hint}</p>}
    </div>
  )
}

function KpiTile({ label, value, dot }: { label: string; value: number; dot: string }) {
  return (
    <div className="card-luxury p-4">
      <span className="kicker inline-flex items-center gap-1.5">
        <span className={cn('h-1.5 w-1.5 rounded-full', dot)} />
        {label}
      </span>
      <CountUp value={value} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
    </div>
  )
}
