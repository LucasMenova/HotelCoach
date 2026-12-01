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
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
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
    <div className="min-h-screen">
      <Header title={tt('nav.groups', 'Grupos')} />
      <div className="mx-auto max-w-6xl px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-5">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker tabular-nums">
              {blocks.length} {blocks.length === 1 ? 'bloco' : 'blocos'} · casamentos, eventos e tour groups
            </p>
            <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">Grupos & blocos</h1>
          </div>
          <button onClick={startCreate} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            Novo bloco
          </button>
        </Reveal>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 space-y-4 animate-slide-up">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="kicker">Novo</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700 mt-1">Novo bloco de grupo</h3>
              </div>
              <button onClick={cancel} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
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
            <div className="space-y-2 pt-3 border-t border-bone-200">
              <div className="flex items-center justify-between">
                <label className="cc-label !mb-0">
                  Alocação por tipo de quarto
                </label>
                <button
                  onClick={addAlloc}
                  className="tap-press text-xs text-sage-600 hover:text-sage-700 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-sage-500/[0.08] transition-colors duration-mh-fast"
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
                    className="p-2 rounded-full text-status-alert-text hover:bg-status-alert-soft transition-colors duration-mh-fast"
                    type="button"
                    aria-label="Remover"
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

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-200">
              <button onClick={cancel} className="cc-btn-ghost">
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
          <div className="space-y-3" aria-busy="true">
            <span className="sr-only">Carregando…</span>
            {[0, 1, 2].map(i => <div key={i} className="h-40 rounded-[20px] skeleton-shimmer bg-bone-200" />)}
          </div>
        ) : blocks.length === 0 ? (
          <div className="card-glass">
            <EmptyState
              icon={<Users size={22} strokeWidth={1.5} />}
              title="Nenhum bloco ativo."
              description="Blocos reúnem eventos B2B, casamentos e tour groups."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {blocks.map(b => {
              const Icon = KIND_LABELS[b.kind]?.icon ?? Users
              const statusCfg = STATUS_LABELS[b.status]
              return (
                <div key={b.id} className="card-glass p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex-1 min-w-[280px]">
                      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                        <span className="w-8 h-8 rounded-full bg-sage-500/[0.08] text-sage-600 flex items-center justify-center flex-shrink-0">
                          <Icon size={15} strokeWidth={1.5} />
                        </span>
                        <h3 className="font-display text-[20px] text-ink-700">{b.name}</h3>
                        <span className="font-mono text-[10px] uppercase tracking-[0.08em] bg-bone-100 border border-bone-200 text-ink-500 px-2 py-0.5 rounded-full">
                          {b.code}
                        </span>
                        <span className={cn(
                          'text-[10px] font-medium px-2 py-0.5 rounded-full border',
                          statusCfg?.tone === 'attention' && 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
                          statusCfg?.tone === 'sage' && 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
                          statusCfg?.tone === 'ink' && 'bg-status-ready text-bone-50 border-status-ready',
                          statusCfg?.tone === 'alert' && 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
                          statusCfg?.tone === 'neutral' && 'bg-bone-200 text-ink-400 border-bone-300',
                        )}>
                          {statusCfg?.label ?? b.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-ink-500 mb-3 pl-10">
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Calendar size={11} strokeWidth={1.5} />
                          {new Date(b.block_start_date).toLocaleDateString(getBcpLocaleNow())} → {new Date(b.block_end_date).toLocaleDateString(getBcpLocaleNow())}
                          <span className="text-ink-400 font-sans">· {b.total_nights} noites</span>
                        </span>
                      </div>
                      {/* Pickup — régua de progresso */}
                      <div className="mb-3 h-1.5 rounded-full bg-bone-200 overflow-hidden" aria-hidden>
                        <div
                          className={cn(
                            'h-full rounded-full transition-[width] duration-mh-slow ease-mh',
                            b.pickup_pct >= 80 ? 'bg-sage-500' : b.pickup_pct >= 50 ? 'bg-status-attention-dot' : 'bg-clay-400',
                          )}
                          style={{ width: `${Math.min(100, Math.max(0, b.pickup_pct))}%` }}
                        />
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
                          className="cc-btn-secondary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1"
                        >
                          <Check size={12} strokeWidth={1.5} />
                          Confirmar
                        </button>
                      )}
                      {!['cancelled', 'departed'].includes(b.status) && (
                        <button
                          onClick={() => cancelBlock(b.id)}
                          className="cc-btn-ghost !px-3 !py-1.5 !text-xs inline-flex items-center gap-1 !text-status-alert-text hover:!bg-status-alert-soft"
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
      <label className="cc-label">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-ink-400 mt-1">{hint}</p>}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'sage' | 'attention' | 'alert' }) {
  return (
    <div>
      <div className="kicker !text-[9.5px]">{label}</div>
      <div className={cn(
        'font-mono text-[14px] tabular-nums mt-1',
        tone === 'sage' && 'text-sage-600',
        tone === 'attention' && 'text-status-attention-text',
        tone === 'alert' && 'text-status-alert-text',
        !tone && 'text-ink-700',
      )}>
        {value}
      </div>
    </div>
  )
}
