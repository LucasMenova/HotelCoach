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
 * Sprint 14 · DOMUS pattern
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Edit2, Trash2, X, Save, Search, Box, MapPin, Camera, ArrowRight } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { lostItemMapper, roomMapper } from '@/lib/db-mappers'
import type { LostItem, LostItemCategory, LostItemStatus, Room } from '@/lib/types'
import { cn } from '@/lib/utils'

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

const STATUS_LABELS: Record<LostItemStatus, { label: string; tone: 'attention' | 'sage' | 'neutral' | 'alert' }> = {
  found: { label: 'Encontrado', tone: 'attention' },
  claimed: { label: 'Devolvido', tone: 'sage' },
  shipped: { label: 'Enviado', tone: 'sage' },
  donated: { label: 'Doado', tone: 'neutral' },
  disposed: { label: 'Descartado', tone: 'alert' },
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
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<LostItem[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [statusFilter, setStatusFilter] = useState<'all' | LostItemStatus>('found')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [claimForm, setClaimForm] = useState<ClaimForm | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const [itemsRes, roomsRes] = await Promise.all([
      supabase.from('lost_and_found').select('*').eq('property_id', propertyId).order('found_at', { ascending: false }),
      supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
    ])
    setItems((itemsRes.data ?? []).map(lostItemMapper.fromDb))
    setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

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
    const reason = prompt(disposition === 'donated' ? 'Pra quem foi doado?' : 'Motivo do descarte:')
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
    if (!confirm('Remover este registro?')) return
    const { error } = await supabase.from('lost_and_found').delete().eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Removido')
    load()
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Lost & Found" />
      <div className="mx-auto max-w-5xl px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Lost & Found</h1>
            <p className="text-sm text-ink-500 mt-1">
              {counts.all} {counts.all === 1 ? 'item registrado' : 'itens registrados'}
              {counts.found > 0 && (
                <span className="text-status-attention ml-2">· {counts.found} aguardando reclamação</span>
              )}
            </p>
          </div>
          <button onClick={() => setShowForm(true)} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            Registrar item
          </button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiTile label="Aguardando" value={counts.found} tone="attention" />
          <KpiTile label="Devolvidos" value={counts.claimed} tone="sage" />
          <KpiTile label="Outros (doado/descart./envio)" value={counts.other} tone="neutral" />
          <KpiTile label="Total" value={counts.all} tone="ink" />
        </div>

        {/* Filtros */}
        <div className="card-glass p-3 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <Search size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
            <input
              placeholder="Buscar por descrição ou local…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input !border-0 !bg-transparent !p-0 focus:!ring-0 focus:!shadow-none"
            />
          </div>
          <div className="flex gap-1 overflow-x-auto">
            {([
              { v: 'all' as const, label: 'Todos', count: counts.all },
              { v: 'found' as const, label: 'Aguardando', count: counts.found },
              { v: 'claimed' as const, label: 'Devolvidos', count: counts.claimed },
            ]).map(opt => (
              <button
                key={opt.v}
                onClick={() => setStatusFilter(opt.v)}
                className={cn(
                  'px-3 py-1 rounded-full text-xs whitespace-nowrap',
                  statusFilter === opt.v
                    ? 'bg-ink-700 text-bone-50'
                    : 'text-ink-500 hover:bg-bone-100/60',
                )}
              >
                {opt.label} <span className="text-[10px] tabular-nums ml-1 opacity-70">{opt.count}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Form de criação */}
        {showForm && (
          <div className="card-glass p-6 space-y-4 ring-1 ring-clay-300/50">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl text-ink-700">Registrar objeto</h3>
              <button onClick={() => { setShowForm(false); setForm(emptyForm) }} className="text-ink-500">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
                  <option value="">— sem quarto —</option>
                  {rooms.map(r => (
                    <option key={r.id} value={r.id}>#{r.number} {r.floor != null ? `(${r.floor}º andar)` : ''}</option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Local específico (se não foi quarto)" hint="Ex: lobby, restaurante, recepção, área externa">
              <input
                value={form.foundLocation}
                onChange={e => setForm({ ...form, foundLocation: e.target.value })}
                className="input"
                placeholder="lobby"
              />
            </Field>

            <Field label="Descrição do item *" hint="Detalhe que ajude reconhecer (cor, marca, característica)">
              <textarea
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                className="input min-h-[80px]"
                placeholder="iPhone 14 azul com capa verde · 1 cabo USB-C"
              />
            </Field>

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-300/40">
              <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                Cancelar
              </button>
              <button onClick={create} disabled={busy} className="cc-btn-primary disabled:opacity-50">
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Registrar'}
              </button>
            </div>
          </div>
        )}

        {/* Modal claim */}
        {claimForm && (
          <div
            className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/30 backdrop-blur-md"
            onClick={() => setClaimForm(null)}
          >
            <div
              className="w-full md:max-w-md md:rounded-[14px] rounded-t-2xl p-6 shadow-xl
                         bg-bone-50/85 backdrop-blur-2xl border border-bone-300/60"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-display text-xl text-ink-700">Devolver objeto</h3>
                <button onClick={() => setClaimForm(null)} className="text-ink-500">
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>
              <p className="text-xs text-ink-500 mb-4">
                Registre quem retirou. Documento é exigido pra rastreabilidade.
              </p>
              <div className="space-y-3">
                <Field label="Nome de quem retirou *">
                  <input
                    value={claimForm.name}
                    onChange={e => setClaimForm({ ...claimForm, name: e.target.value })}
                    className="input"
                  />
                </Field>
                <Field label="Documento apresentado *">
                  <input
                    value={claimForm.document}
                    onChange={e => setClaimForm({ ...claimForm, document: e.target.value })}
                    className="input"
                    placeholder="RG / CPF / Passaporte"
                  />
                </Field>
                <Field label="Notas (opcional)">
                  <textarea
                    value={claimForm.notes}
                    onChange={e => setClaimForm({ ...claimForm, notes: e.target.value })}
                    className="input min-h-[60px]"
                  />
                </Field>
              </div>
              <div className="flex gap-2 mt-5">
                <button onClick={() => setClaimForm(null)} className="px-4 py-2 text-sm text-ink-500 flex-1">
                  Cancelar
                </button>
                <button onClick={claim} disabled={busy} className="cc-btn-primary flex-1 justify-center disabled:opacity-50">
                  <Save size={14} strokeWidth={1.5} />
                  {busy ? 'Salvando…' : 'Confirmar devolução'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lista */}
        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando…</div>
        ) : filtered.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <Box size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
            <p className="font-display text-lg text-ink-700 mb-1.5">
              {search || statusFilter !== 'all' ? 'Nenhum item bate com o filtro.' : 'Nenhum objeto registrado.'}
            </p>
            <p className="text-sm text-ink-500">
              Registre tudo que governanta acha pra rastrear devolução com documento.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map(item => {
              const room = rooms.find(r => r.id === item.foundAtRoomId)
              const statusCfg = STATUS_LABELS[item.status]
              return (
                <div key={item.id} className="card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all">
                  <div className="flex items-start gap-4 flex-wrap md:flex-nowrap">
                    <div className="shrink-0">
                      <div className="w-12 h-12 rounded-lg bg-bone-200/60 flex items-center justify-center text-ink-500">
                        <Box size={20} strokeWidth={1.5} />
                      </div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="text-[10px] uppercase tracking-wide bg-bone-200/60 text-ink-700 px-1.5 py-0.5 rounded">
                          {CATEGORY_LABELS[item.category]}
                        </span>
                        <span className={cn(
                          'text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded',
                          statusCfg.tone === 'attention' && 'text-status-attention bg-status-attention/10',
                          statusCfg.tone === 'sage' && 'text-sage-700 bg-sage-100/60',
                          statusCfg.tone === 'alert' && 'text-status-alert bg-status-alert/10',
                          statusCfg.tone === 'neutral' && 'text-ink-500 bg-bone-200/60',
                        )}>
                          {statusCfg.label}
                        </span>
                      </div>
                      <p className="text-sm text-ink-700 mb-1">{item.description}</p>
                      <div className="text-[11px] text-ink-500 inline-flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={11} strokeWidth={1.5} />
                          {room ? `Quarto #${room.number}` : item.foundLocation || 'local não informado'}
                        </span>
                        <span>·</span>
                        <span>achado em {item.foundAt.toLocaleDateString('pt-BR')}</span>
                        {item.claimedAt && (
                          <>
                            <span>·</span>
                            <span className="text-sage-700">
                              devolvido pra {item.claimedByName} ({item.claimedByDocument})
                            </span>
                          </>
                        )}
                        {item.disposedAt && item.disposedReason && (
                          <>
                            <span>·</span>
                            <span className="italic">{item.disposedReason}</span>
                          </>
                        )}
                      </div>
                    </div>
                    {item.status === 'found' && (
                      <div className="flex flex-col gap-1 shrink-0">
                        <button
                          onClick={() => setClaimForm({ itemId: item.id, name: '', document: '', notes: '' })}
                          className="cc-btn-primary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1.5"
                        >
                          <ArrowRight size={12} strokeWidth={1.5} />
                          Devolver
                        </button>
                        <button
                          onClick={() => dispose(item.id, 'donated')}
                          className="text-xs text-ink-500 hover:text-ink-700 px-2 py-1"
                        >
                          Doar
                        </button>
                        <button
                          onClick={() => dispose(item.id, 'disposed')}
                          className="text-xs text-status-alert hover:text-status-alert-text px-2 py-1"
                        >
                          Descartar
                        </button>
                      </div>
                    )}
                    {item.status !== 'found' && (
                      <button
                        onClick={() => remove(item.id)}
                        className="p-1.5 rounded text-status-alert hover:bg-status-alert/10 shrink-0"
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
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-ink-700 mb-1">{label}</label>
      {children}
      {hint && <p className="text-[10px] text-ink-500 mt-1">{hint}</p>}
    </div>
  )
}

function KpiTile({ label, value, tone }: { label: string; value: number; tone: 'attention' | 'sage' | 'alert' | 'neutral' | 'ink' }) {
  const colorClass = tone === 'attention' ? 'text-status-attention'
    : tone === 'sage' ? 'text-sage-700'
    : tone === 'alert' ? 'text-status-alert'
    : tone === 'neutral' ? 'text-ink-500'
    : 'text-ink-700'
  return (
    <div className="card-glass p-3">
      <div className="text-[10px] uppercase tracking-wide text-ink-500 mb-1">{label}</div>
      <div className={cn('font-display text-2xl tabular-nums', colorClass)}>{value}</div>
    </div>
  )
}
