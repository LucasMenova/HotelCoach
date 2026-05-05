'use client'

/**
 * Group blocks — bloqueio multi-noite multi-quarto pra eventos B2B.
 *
 * Casos de uso (do meeting com Felipe):
 *   · Casamento: 15 quartos · 3 noites · master folio
 *   · Evento corporativo: 30 quartos · 2 noites · empresa paga
 *   · Tour group: 20 quartos · 5 noites · agência paga (postpaid)
 *
 * Pickup tracking: quantos dos quartos alocados foram efetivamente
 * reservados pelos hóspedes do grupo. Pickup baixo = renegociar com
 * organizador antes do cutoff.
 *
 * Sprint 13 · DOMUS pattern liquid glass · charcoal pills
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Users, Calendar, X, Save, Briefcase, Heart, Plane, Sparkles, Trash2, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { roomTypeMapper, corporateAccountMapper } from '@/lib/db-mappers'
import type { RoomType, CorporateAccount, GroupBlockKind, GroupBlockBillingMode, GroupBlockStatus } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type GroupBlockStat = {
  id: string
  code: string
  name: string
  kind: GroupBlockKind
  status: GroupBlockStatus
  block_start_date: string
  block_end_date: string
  total_rooms: number
  total_nights: number
  expected_guests: number
  reservations_count: number
  rooms_picked_up: number
  pickup_pct: number
  total_revenue: number
}

const KIND_LABELS: Record<GroupBlockKind, { label: string; icon: typeof Heart }> = {
  wedding: { label: 'Casamento', icon: Heart },
  corporate_event: { label: 'Evento corporativo', icon: Briefcase },
  tour_group: { label: 'Grupo turístico', icon: Plane },
  incentive: { label: 'Viagem incentivo', icon: Sparkles },
  leisure: { label: 'Lazer', icon: Users },
  other: { label: 'Outro', icon: Users },
}

const STATUS_LABELS: Record<GroupBlockStatus, { label: string; tone: 'attention' | 'sage' | 'ink' | 'alert' | 'neutral' }> = {
  tentative: { label: 'Tentativo', tone: 'attention' },
  confirmed: { label: 'Confirmado', tone: 'sage' },
  in_house: { label: 'Em casa', tone: 'ink' },
  departed: { label: 'Encerrado', tone: 'neutral' },
  cancelled: { label: 'Cancelado', tone: 'alert' },
}

const BILLING_LABELS: Record<GroupBlockBillingMode, string> = {
  master: 'Master folio (1 pagador)',
  individual: 'Individual (cada hóspede paga)',
  split: 'Split (master diária, hóspede extras)',
}

type FormState = {
  code: string
  name: string
  kind: GroupBlockKind
  billingMode: GroupBlockBillingMode
  blockStartDate: string
  blockEndDate: string
  masterCorporateAccountId: string
  contractRate: string
  expectedGuests: string
  internalNotes: string
  allocations: { roomTypeId: string; roomsCount: number; rateAmount?: string }[]
}

const emptyForm: FormState = {
  code: '', name: '', kind: 'wedding', billingMode: 'master',
  blockStartDate: '', blockEndDate: '',
  masterCorporateAccountId: '', contractRate: '', expectedGuests: '',
  internalNotes: '',
  allocations: [],
}

export default function GroupsPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [blocks, setBlocks] = useState<GroupBlockStat[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [accounts, setAccounts] = useState<CorporateAccount[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [blocksRes, rtRes, acctRes] = await Promise.all([
      supabase.rpc('list_group_blocks_with_stats', { p_property_id: propertyId }),
      supabase.from('room_types').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.from('corporate_accounts').select('*').eq('property_id', propertyId).eq('active', true).order('legal_name'),
    ])
    if (blocksRes.error) toast.error(blocksRes.error.message)
    setBlocks((blocksRes.data as GroupBlockStat[]) ?? [])
    setRoomTypes((rtRes.data ?? []).map(roomTypeMapper.fromDb))
    setAccounts((acctRes.data ?? []).map(corporateAccountMapper.fromDb))
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const startCreate = () => {
    setForm(emptyForm)
    setShowForm(true)
  }

  const cancel = () => {
    setShowForm(false)
    setForm(emptyForm)
  }

  const addAlloc = () => {
    if (roomTypes.length === 0) return
    setForm(f => ({
      ...f,
      allocations: [...f.allocations, { roomTypeId: roomTypes[0].id, roomsCount: 5 }],
    }))
  }

  const updateAlloc = (idx: number, patch: Partial<FormState['allocations'][0]>) => {
    setForm(f => ({
      ...f,
      allocations: f.allocations.map((a, i) => i === idx ? { ...a, ...patch } : a),
    }))
  }

  const removeAlloc = (idx: number) => {
    setForm(f => ({ ...f, allocations: f.allocations.filter((_, i) => i !== idx) }))
  }

  const save = async () => {
    if (!propertyId) return
    if (!form.code.trim() || !form.name.trim() || !form.blockStartDate || !form.blockEndDate) {
      toast.error('Preencha código, nome e datas')
      return
    }
    if (form.allocations.length === 0) {
      toast.error('Adicione pelo menos um tipo de quarto')
      return
    }
    setBusy(true)
    const { data, error } = await supabase.rpc('create_group_block', {
      p_property_id: propertyId,
      p_code: form.code.trim().toUpperCase(),
      p_name: form.name.trim(),
      p_kind: form.kind,
      p_billing_mode: form.billingMode,
      p_block_start_date: form.blockStartDate,
      p_block_end_date: form.blockEndDate,
      p_master_corporate_account_id: form.masterCorporateAccountId || null,
      p_master_guest_id: null,
      p_room_allocations: form.allocations.map(a => ({
        room_type_id: a.roomTypeId,
        rooms_count: a.roomsCount,
        rate_amount: a.rateAmount ? parseFloat(a.rateAmount) : undefined,
      })),
      p_contract_rate: form.contractRate ? parseFloat(form.contractRate) : null,
      p_internal_notes: form.internalNotes.trim() || null,
    })
    if (error) { toast.error(error.message); setBusy(false); return }
    const r = data as { ok: boolean; total_rooms: number }
    if (r.ok) {
      toast.success(`Bloco criado · ${r.total_rooms} quartos`)
      cancel()
      await load()
    }
    setBusy(false)
  }

  const confirmBlock = async (id: string) => {
    if (!confirm('Confirmar bloco? Status muda pra "Confirmado".')) return
    const { error } = await supabase.rpc('confirm_group_block', { p_group_block_id: id })
    if (error) { toast.error(error.message); return }
    toast.success('Bloco confirmado')
    load()
  }

  const cancelBlock = async (id: string) => {
    const reason = prompt('Motivo do cancelamento:')
    if (!reason) return
    const { error } = await supabase.rpc('cancel_group_block', {
      p_group_block_id: id,
      p_reason: reason,
    })
    if (error) { toast.error(error.message); return }
    toast.success('Bloco cancelado')
    load()
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.groups', 'Grupos')} />
      <div className="mx-auto max-w-6xl px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Grupos & blocos</h1>
            <p className="text-sm text-ink-500 mt-1">
              {blocks.length} {blocks.length === 1 ? 'bloco' : 'blocos'} · casamentos, eventos e tour groups
            </p>
          </div>
          <button onClick={startCreate} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            Novo bloco
          </button>
        </div>

        {showForm && (
          <div className="card-glass p-6 space-y-4 ring-1 ring-clay-300/50">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl text-ink-700">Novo bloco de grupo</h3>
              <button onClick={cancel} className="text-ink-500 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="Código" hint="Ex: GRP-CASAM-SILVA-2026">
                <input
                  value={form.code}
                  onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  className="input"
                  placeholder="GRP-XXX"
                />
              </Field>
              <Field label="Nome">
                <input
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="input"
                  placeholder="Casamento Silva — 15 quartos"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Tipo">
                <select
                  value={form.kind}
                  onChange={e => setForm({ ...form, kind: e.target.value as GroupBlockKind })}
                  className="input"
                >
                  {Object.entries(KIND_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Início do bloco">
                <input
                  type="date"
                  value={form.blockStartDate}
                  onChange={e => setForm({ ...form, blockStartDate: e.target.value })}
                  className="input"
                />
              </Field>
              <Field label="Fim do bloco">
                <input
                  type="date"
                  value={form.blockEndDate}
                  onChange={e => setForm({ ...form, blockEndDate: e.target.value })}
                  className="input"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="Modo de pagamento">
                <select
                  value={form.billingMode}
                  onChange={e => setForm({ ...form, billingMode: e.target.value as GroupBlockBillingMode })}
                  className="input"
                >
                  {Object.entries(BILLING_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </Field>
              <Field label="Empresa pagadora (opcional)">
                <select
                  value={form.masterCorporateAccountId}
                  onChange={e => setForm({ ...form, masterCorporateAccountId: e.target.value })}
                  className="input"
                >
                  <option value="">— sem empresa —</option>
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>{a.legalName}</option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="Tarifa contrato (R$/noite)" hint="Override do BAR — opcional">
                <input
                  type="number" min="0" step="0.01"
                  value={form.contractRate}
                  onChange={e => setForm({ ...form, contractRate: e.target.value })}
                  className="input"
                  placeholder="450.00"
                />
              </Field>
              <Field label="Hóspedes esperados">
                <input
                  type="number" min="0"
                  value={form.expectedGuests}
                  onChange={e => setForm({ ...form, expectedGuests: e.target.value })}
                  className="input"
                />
              </Field>
            </div>

            {/* Allocations */}
            <div className="space-y-2 pt-3 border-t border-bone-300/40">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-ink-700">
                  Alocação por tipo de quarto
                </label>
                <button
                  onClick={addAlloc}
                  className="text-xs text-clay-600 hover:text-clay-700 inline-flex items-center gap-1"
                  type="button"
                >
                  <Plus size={12} strokeWidth={1.5} />
                  Adicionar tipo
                </button>
              </div>
              {form.allocations.length === 0 && (
                <p className="text-xs text-ink-400">Nenhum tipo alocado ainda. Use o botão acima.</p>
              )}
              {form.allocations.map((a, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={a.roomTypeId}
                    onChange={e => updateAlloc(idx, { roomTypeId: e.target.value })}
                    className="input flex-1"
                  >
                    {roomTypes.map(rt => (
                      <option key={rt.id} value={rt.id}>{rt.code} · {rt.name}</option>
                    ))}
                  </select>
                  <input
                    type="number" min="1"
                    value={a.roomsCount}
                    onChange={e => updateAlloc(idx, { roomsCount: parseInt(e.target.value) || 1 })}
                    className="input w-24"
                    placeholder="qtd"
                  />
                  <input
                    type="number" min="0" step="0.01"
                    value={a.rateAmount ?? ''}
                    onChange={e => updateAlloc(idx, { rateAmount: e.target.value })}
                    className="input w-32"
                    placeholder="tarifa"
                  />
                  <button
                    onClick={() => removeAlloc(idx)}
                    className="p-1.5 text-status-alert hover:bg-status-alert/10 rounded"
                    type="button"
                  >
                    <Trash2 size={14} strokeWidth={1.5} />
                  </button>
                </div>
              ))}
            </div>

            <Field label="Notas internas (opcional)">
              <textarea
                value={form.internalNotes}
                onChange={e => setForm({ ...form, internalNotes: e.target.value })}
                className="input min-h-[60px]"
                placeholder="Detalhes do contrato, contatos, peculiaridades…"
              />
            </Field>

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-300/40">
              <button onClick={cancel} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                Cancelar
              </button>
              <button
                onClick={save}
                disabled={busy}
                className="cc-btn-primary disabled:opacity-50"
              >
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Criar bloco'}
              </button>
            </div>
          </div>
        )}

        {/* Lista */}
        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando…</div>
        ) : blocks.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <Users size={32} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
            <p className="font-display text-lg text-ink-600 mb-1">Nenhum bloco ativo.</p>
            <p className="text-sm text-ink-500">
              Crie blocos pra eventos B2B, casamentos e tour groups.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {blocks.map(b => {
              const Icon = KIND_LABELS[b.kind]?.icon ?? Users
              const statusCfg = STATUS_LABELS[b.status]
              return (
                <div key={b.id} className="card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex-1 min-w-[280px]">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <Icon size={16} strokeWidth={1.5} className="text-ink-500" />
                        <span className="font-mono text-[10px] uppercase tracking-wide bg-bone-200/60 text-ink-700 px-1.5 py-0.5 rounded">
                          {b.code}
                        </span>
                        <h3 className="font-display text-lg text-ink-700">{b.name}</h3>
                        <span className={cn(
                          'text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded',
                          statusCfg?.tone === 'attention' && 'text-status-attention bg-status-attention/10',
                          statusCfg?.tone === 'sage' && 'text-sage-700 bg-sage-100/60',
                          statusCfg?.tone === 'ink' && 'text-bone-50 bg-ink-700',
                          statusCfg?.tone === 'alert' && 'text-status-alert bg-status-alert/10',
                          statusCfg?.tone === 'neutral' && 'text-ink-500 bg-bone-200/60',
                        )}>
                          {statusCfg?.label ?? b.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-ink-500 mb-3">
                        <span className="inline-flex items-center gap-1">
                          <Calendar size={11} strokeWidth={1.5} />
                          {new Date(b.block_start_date).toLocaleDateString(getBcpLocaleNow())} → {new Date(b.block_end_date).toLocaleDateString(getBcpLocaleNow())}
                          <span className="text-ink-400">· {b.total_nights} noites</span>
                        </span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                        <Stat label="Quartos alocados" value={`${b.total_rooms}`} />
                        <Stat label="Pickup" value={`${b.rooms_picked_up}/${b.total_rooms}`}
                          tone={b.pickup_pct >= 80 ? 'sage' : b.pickup_pct >= 50 ? 'attention' : 'alert'} />
                        <Stat label="Reservas" value={`${b.reservations_count}`} />
                        <Stat label="Receita" value={`R$ ${b.total_revenue.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 0 })}`} />
                      </div>
                    </div>
                    <div className="flex flex-col gap-1">
                      {b.status === 'tentative' && (
                        <button
                          onClick={() => confirmBlock(b.id)}
                          className="text-xs text-sage-700 hover:text-sage-800 inline-flex items-center gap-1 px-2 py-1"
                        >
                          <Check size={12} strokeWidth={1.5} />
                          Confirmar
                        </button>
                      )}
                      {!['cancelled', 'departed'].includes(b.status) && (
                        <button
                          onClick={() => cancelBlock(b.id)}
                          className="text-xs text-status-alert hover:text-status-alert-text inline-flex items-center gap-1 px-2 py-1"
                        >
                          <X size={12} strokeWidth={1.5} />
                          Cancelar
                        </button>
                      )}
                    </div>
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

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'sage' | 'attention' | 'alert' }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-ink-500">{label}</div>
      <div className={cn(
        'font-mono text-sm tabular-nums mt-0.5',
        tone === 'sage' && 'text-sage-700',
        tone === 'attention' && 'text-status-attention',
        tone === 'alert' && 'text-status-alert',
        !tone && 'text-ink-700',
      )}>
        {value}
      </div>
    </div>
  )
}
