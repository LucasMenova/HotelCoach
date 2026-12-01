'use client'

/**
 * /manager/maintenance/preventive · manutenção preventiva.
 *
 * Planos com periodicidade (CRUD), equipamentos e histórico por
 * equipamento. Persistência só via RPC:
 *   preventive_overview · preventive_plan_save/delete/complete
 *   maintenance_equipment_save/archive/history
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { CalendarClock, Check, History, Loader2, Pencil, Plus, Trash2, Wrench, ArrowLeft, Cpu } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Plan = {
  id: string
  name: string
  area: string | null
  type: string | null
  frequency_days: number
  last_done: string | null
  next_due: string
  supplier_id: string | null
  supplier_name: string | null
  notes: string | null
  equipment_id: string | null
  equipment_name: string | null
  checklist: string[]
  estimated_cost: number | null
  days_left: number
}

type Equipment = {
  id: string
  name: string
  category: string
  location: string | null
  room_id: string | null
  room_number: string | null
  brand: string | null
  model: string | null
  serial_number: string | null
  installed_at: string | null
  warranty_until: string | null
  supplier_id: string | null
  supplier_name: string | null
  notes: string | null
  plans_count: number
  last_service: string | null
  total_cost: number
}

type LogRow = {
  id: string
  kind: 'preventive' | 'corrective' | 'inspection'
  done_at: string
  cost: number
  notes: string | null
  plan_name: string | null
  equipment_name?: string | null
  done_by_name: string | null
  supplier_name: string | null
}

type Overview = {
  today: string
  can_manage: boolean
  plans: Plan[]
  equipment: Equipment[]
  recent_logs: LogRow[]
  suppliers: Array<{ id: string; name: string }>
  rooms: Array<{ id: string; number: string }>
}

const CATEGORY_LABEL: Record<string, string> = {
  hvac: 'Climatização', electrical: 'Elétrica', plumbing: 'Hidráulica', pool: 'Piscina', kitchen: 'Cozinha',
  elevator: 'Elevador', safety: 'Segurança', laundry: 'Lavanderia', it: 'TI', vehicle: 'Veículo', other: 'Outro',
}

function brl(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}
function day(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export default function PreventivePage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Overview | null>(null)
  const [tab, setTab] = useState<'plans' | 'equipment' | 'history'>('plans')
  const [editPlan, setEditPlan] = useState<Partial<Plan> | null>(null)
  const [completePlan, setCompletePlan] = useState<Plan | null>(null)
  const [editEquipment, setEditEquipment] = useState<Partial<Equipment> | null>(null)
  const [historyFor, setHistoryFor] = useState<Equipment | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('preventive_overview', { p_property_id: propertyId })
      if (!error && r) setData(r as Overview)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const counts = useMemo(() => {
    const plans = data?.plans ?? []
    return {
      overdue: plans.filter(p => p.days_left < 0).length,
      week: plans.filter(p => p.days_left >= 0 && p.days_left <= 7).length,
      total: plans.length,
    }
  }, [data])

  async function archivePlan(p: Plan) {
    const ok = await confirm({
      title: tt('pm.archiveTitle', `Arquivar "${p.name}"?`),
      description: tt('pm.archiveDesc', 'O plano sai da agenda. O histórico de execuções continua no equipamento.'),
      confirmLabel: tt('pm.archive', 'Arquivar'),
      variant: 'danger',
    })
    if (!ok) return
    const { data: r, error } = await supabase.rpc('preventive_plan_delete', { p_plan_id: p.id })
    if (error || !(r as { ok: boolean })?.ok) { toast.error(tt('pm.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
    toast.success(tt('pm.archived', 'Plano arquivado'))
    await load()
  }

  async function archiveEquipment(e: Equipment) {
    const ok = await confirm({
      title: tt('pm.archiveEqTitle', `Arquivar "${e.name}"?`),
      description: tt('pm.archiveEqDesc', 'Os planos ligados a ele também saem da agenda.'),
      confirmLabel: tt('pm.archive', 'Arquivar'),
      variant: 'danger',
    })
    if (!ok) return
    const { data: r, error } = await supabase.rpc('maintenance_equipment_archive', { p_equipment_id: e.id })
    if (error || !(r as { ok: boolean })?.ok) { toast.error(tt('pm.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
    toast.success(tt('pm.eqArchived', 'Equipamento arquivado'))
    await load()
  }

  const canManage = !!data?.can_manage

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.preventive', 'Manutenção preventiva')} />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <Link href="/manager/maintenance" className="mono-label inline-flex items-center gap-1 hover:text-ink-700">
              <ArrowLeft size={12} strokeWidth={1.5} /> {tt('nav.maintenance', 'Manutenção')}
            </Link>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em] mt-2">
              {tt('pm.title', 'Preventiva')}
            </h1>
            <p className="mono-label mt-2.5">
              {counts.total} {tt('pm.plans', 'planos')} · <span className={counts.overdue > 0 ? 'text-status-alert-text' : ''}>{counts.overdue} {tt('pm.overdue', 'atrasados')}</span> · {counts.week} {tt('pm.thisWeek', 'nesta semana')}
            </p>
          </div>
          {canManage && (
            <button type="button" className="cc-btn-primary"
              onClick={() => tab === 'equipment' ? setEditEquipment({ category: 'other' }) : setEditPlan({ frequency_days: 30, checklist: [] })}>
              <Plus size={15} strokeWidth={1.5} />
              {tab === 'equipment' ? tt('pm.newEquipment', 'Novo equipamento') : tt('pm.newPlan', 'Novo plano')}
            </button>
          )}
        </Reveal>

        <div role="tablist" className="flex gap-1.5">
          {([
            ['plans', tt('pm.tabPlans', 'Planos'), counts.total],
            ['equipment', tt('pm.tabEquipment', 'Equipamentos'), data?.equipment.length ?? 0],
            ['history', tt('pm.tabHistory', 'Execuções'), data?.recent_logs.length ?? 0],
          ] as const).map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cn('inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs transition-colors duration-mh-fast ease-mh',
                tab === k ? 'border-sage-300 bg-sage-50 text-sage-700 font-medium' : 'border-cc-border text-ink-500 hover:text-ink-700')}>
              {label}<span className="font-mono text-[10px] tabular-nums">{n}</span>
            </button>
          ))}
        </div>

        {loading && !data ? (
          <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3].map(i => <div key={i} className="h-16 rounded-[14px] skeleton-shimmer" />)}</div>
        ) : tab === 'plans' ? (
          (data?.plans.length ?? 0) === 0 ? (
            <div className="card-luxury"><EmptyState icon={<CalendarClock size={26} strokeWidth={1.5} />} title={tt('pm.noPlans', 'Nenhum plano preventivo.')} meta={tt('pm.noPlansMeta', 'filtros, gerador, extintores, piscina')} /></div>
          ) : (
            <ul className="card-luxury divide-y divide-cc-border overflow-hidden">
              {data!.plans.map(p => (
                <li key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="text-sm text-ink-700 font-medium">{p.name}</p>
                    <p className="mono-label">
                      {p.equipment_name ?? p.area ?? tt('pm.general', 'Geral')} · {tt('pm.every', 'a cada')} {p.frequency_days} {tt('pm.days', 'dias')}
                      {p.supplier_name ? ` · ${p.supplier_name}` : ''}{p.last_done ? ` · ${tt('pm.lastDone', 'última')} ${day(p.last_done)}` : ''}
                    </p>
                    {p.checklist.length > 0 && <p className="text-[12px] text-ink-400 mt-1 line-clamp-1">{p.checklist.join(' · ')}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <DueBadge days={p.days_left} date={p.next_due} />
                    <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => setCompletePlan(p)}>
                      <Check size={13} strokeWidth={1.5} />{tt('pm.register', 'Registrar')}
                    </button>
                    {canManage && (
                      <>
                        <button type="button" className="cc-btn-ghost !px-2 !py-1.5" aria-label={tt('common.edit', 'Editar')} onClick={() => setEditPlan(p)}>
                          <Pencil size={13} strokeWidth={1.5} />
                        </button>
                        <button type="button" className="cc-btn-ghost !px-2 !py-1.5" aria-label={tt('pm.archive', 'Arquivar')} onClick={() => archivePlan(p)}>
                          <Trash2 size={13} strokeWidth={1.5} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : tab === 'equipment' ? (
          (data?.equipment.length ?? 0) === 0 ? (
            <div className="card-luxury"><EmptyState icon={<Cpu size={26} strokeWidth={1.5} />} title={tt('pm.noEquipment', 'Nenhum equipamento cadastrado.')} meta={tt('pm.noEquipmentMeta', 'splits, boiler, gerador, bombas')} /></div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {data!.equipment.map(e => (
                <div key={e.id} className="card-luxury p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm text-ink-700 font-medium">{e.name}</p>
                      <p className="mono-label">{CATEGORY_LABEL[e.category] ?? e.category}{e.location ? ` · ${e.location}` : ''}{e.room_number ? ` · ${tt('pm.room', 'quarto')} ${e.room_number}` : ''}</p>
                    </div>
                    {canManage && (
                      <div className="flex gap-0.5">
                        <button type="button" className="cc-btn-ghost !px-2 !py-1" aria-label={tt('common.edit', 'Editar')} onClick={() => setEditEquipment(e)}><Pencil size={13} strokeWidth={1.5} /></button>
                        <button type="button" className="cc-btn-ghost !px-2 !py-1" aria-label={tt('pm.archive', 'Arquivar')} onClick={() => archiveEquipment(e)}><Trash2 size={13} strokeWidth={1.5} /></button>
                      </div>
                    )}
                  </div>
                  <p className="text-[12px] text-ink-500">
                    {[e.brand, e.model].filter(Boolean).join(' ') || tt('pm.noModel', 'Sem modelo')}{e.serial_number ? ` · ${e.serial_number}` : ''}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-cc-border">
                    <span className="mono-label">
                      {e.plans_count} {tt('pm.plans', 'planos')} · {tt('pm.lastService', 'último serviço')} {day(e.last_service)} · {brl(e.total_cost)}
                      {e.warranty_until ? ` · ${tt('pm.warranty', 'garantia')} ${day(e.warranty_until)}` : ''}
                    </span>
                    <button type="button" className="cc-btn-ghost !py-1 !text-xs" onClick={() => setHistoryFor(e)}>
                      <History size={13} strokeWidth={1.5} />{tt('pm.history', 'Histórico')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          <LogList logs={data?.recent_logs ?? []} />
        )}
      </div>

      {editPlan && propertyId && data && (
        <PlanForm propertyId={propertyId} initial={editPlan} data={data} onClose={() => setEditPlan(null)}
          onSaved={async () => { setEditPlan(null); await load() }} />
      )}
      {completePlan && data && (
        <CompleteForm plan={completePlan} suppliers={data.suppliers} onClose={() => setCompletePlan(null)}
          onSaved={async () => { setCompletePlan(null); await load() }} />
      )}
      {editEquipment && propertyId && data && (
        <EquipmentForm propertyId={propertyId} initial={editEquipment} data={data} onClose={() => setEditEquipment(null)}
          onSaved={async () => { setEditEquipment(null); await load() }} />
      )}
      {historyFor && <HistoryModal equipment={historyFor} onClose={() => setHistoryFor(null)} />}
      <ConfirmHost />
    </div>
  )
}

function DueBadge({ days, date }: { days: number; date: string }) {
  const { tt } = useTheme()
  const tone = days < 0 ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border'
    : days <= 7 ? 'bg-status-attention-soft text-status-attention-text border-status-attention-border'
    : 'bg-bone-100 text-ink-500 border-cc-border'
  const label = days < 0 ? `${tt('pm.lateBy', 'atrasado')} ${-days}d` : days === 0 ? tt('pm.today', 'hoje') : `${tt('pm.inDays', 'em')} ${days}d`
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-mono tabular-nums', tone)} title={day(date)}>
      <CalendarClock size={11} strokeWidth={1.5} />{label}
    </span>
  )
}

function LogList({ logs }: { logs: LogRow[] }) {
  const { tt } = useTheme()
  if (logs.length === 0) return <div className="card-luxury"><EmptyState title={tt('pm.noLogs', 'Nenhuma execução registrada.')} /></div>
  return (
    <ul className="card-luxury divide-y divide-cc-border overflow-hidden">
      {logs.map(l => (
        <li key={l.id} className="px-5 py-3 flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0">
            <span className="block text-ink-700">{l.plan_name ?? (l.kind === 'corrective' ? tt('pm.corrective', 'Corretiva') : tt('pm.inspection', 'Inspeção'))}</span>
            <span className="block mono-label">
              {day(l.done_at)}{l.equipment_name ? ` · ${l.equipment_name}` : ''}{l.supplier_name ? ` · ${l.supplier_name}` : ''}{l.done_by_name ? ` · ${l.done_by_name}` : ''}
            </span>
            {l.notes && <span className="block text-[12px] text-ink-500 mt-0.5">{l.notes}</span>}
          </span>
          <span className="font-mono tabular-nums text-ink-700 shrink-0">{brl(l.cost)}</span>
        </li>
      ))}
    </ul>
  )
}

function HistoryModal({ equipment, onClose }: { equipment: Equipment; onClose: () => void }) {
  const { tt } = useTheme()
  const [logs, setLogs] = useState<LogRow[] | null>(null)
  const [tickets, setTickets] = useState<Array<{ id: string; title: string; status: string; created_at: string }>>([])

  useEffect(() => {
    let alive = true
    void (async () => {
      const { data } = await supabase.rpc('maintenance_equipment_history', { p_equipment_id: equipment.id })
      const r = data as { ok: boolean; logs?: LogRow[]; tickets?: typeof tickets } | null
      if (alive) { setLogs(r?.logs ?? []); setTickets(r?.tickets ?? []) }
    })()
    return () => { alive = false }
  }, [equipment.id])

  return (
    <Modal open onClose={onClose} title={equipment.name} size="lg">
      <div className="space-y-4">
        <p className="mono-label">{tt('pm.totalCost', 'Custo acumulado')} {brl(equipment.total_cost)}</p>
        {logs === null ? (
          <div className="space-y-2" aria-busy="true">{[0, 1, 2].map(i => <div key={i} className="h-10 rounded-[14px] skeleton-shimmer" />)}</div>
        ) : <LogList logs={logs} />}
        {tickets.length > 0 && (
          <div>
            <p className="kicker mb-2">{tt('pm.tickets', 'Chamados')}</p>
            <ul className="divide-y divide-cc-border rounded-[14px] border border-cc-border">
              {tickets.map(t => (
                <li key={t.id} className="px-4 py-2 flex items-center justify-between text-sm">
                  <Link href={`/manager/maintenance/${t.id}`} className="text-ink-700 hover:underline">{t.title}</Link>
                  <span className="mono-label">{day(t.created_at)} · {t.status}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}

function PlanForm({
  propertyId, initial, data, onClose, onSaved,
}: { propertyId: string; initial: Partial<Plan>; data: Overview; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [form, setForm] = useState({
    id: initial.id ?? '',
    name: initial.name ?? '',
    area: initial.area ?? '',
    type: initial.type ?? '',
    equipment_id: initial.equipment_id ?? '',
    frequency_days: String(initial.frequency_days ?? 30),
    next_due: initial.next_due ? initial.next_due.slice(0, 10) : '',
    supplier_id: initial.supplier_id ?? '',
    estimated_cost: initial.estimated_cost != null ? String(initial.estimated_cost) : '',
    checklist: (initial.checklist ?? []).join('\n'),
    notes: initial.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  async function save() {
    setBusy(true)
    try {
      const payload = {
        ...form,
        next_due: form.next_due ? `${form.next_due}T12:00:00` : '',
        checklist: form.checklist.split('\n').map(s => s.trim()).filter(Boolean),
      }
      const { data: r, error } = await supabase.rpc('preventive_plan_save', { p_property_id: propertyId, p_plan: payload })
      const res = r as { ok: boolean; error?: string } | null
      if (error || !res?.ok) {
        toast.error(res?.error === 'invalid_frequency' ? tt('pm.badFrequency', 'Periodicidade entre 1 e 3650 dias.')
          : res?.error === 'name_required' ? tt('pm.nameRequired', 'Informe o nome do plano.')
          : tt('pm.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      toast.success(tt('pm.saved', 'Plano salvo'))
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={form.id ? tt('pm.editPlan', 'Editar plano') : tt('pm.newPlan', 'Novo plano')} size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy || !form.name.trim()} className="cc-btn-primary">{busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}</button>
        </div>
      }>
      <div className="grid grid-cols-2 gap-3">
        <label className="block col-span-2"><span className="cc-label">{tt('pm.name', 'Nome')}</span>
          <input value={form.name} onChange={set('name')} className="input" autoFocus placeholder={tt('pm.namePlaceholder', 'Limpeza de filtros dos splits')} /></label>
        <label className="block"><span className="cc-label">{tt('pm.equipment', 'Equipamento')}</span>
          <select value={form.equipment_id} onChange={set('equipment_id')} className="input">
            <option value="">{tt('pm.none', 'Nenhum')}</option>
            {data.equipment.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select></label>
        <label className="block"><span className="cc-label">{tt('pm.area', 'Área')}</span>
          <input value={form.area} onChange={set('area')} className="input" /></label>
        <label className="block"><span className="cc-label">{tt('pm.frequency', 'A cada (dias)')}</span>
          <input type="number" min={1} max={3650} value={form.frequency_days} onChange={set('frequency_days')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('pm.nextDue', 'Próxima data')}</span>
          <input type="date" value={form.next_due} onChange={set('next_due')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('pm.supplier', 'Fornecedor')}</span>
          <select value={form.supplier_id} onChange={set('supplier_id')} className="input">
            <option value="">{tt('pm.internalTeam', 'Equipe interna')}</option>
            {data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
        <label className="block"><span className="cc-label">{tt('pm.estimatedCost', 'Custo estimado')}</span>
          <input type="number" min={0} step="10" value={form.estimated_cost} onChange={set('estimated_cost')} className="input font-mono" /></label>
        <label className="block col-span-2"><span className="cc-label">{tt('pm.checklist', 'Checklist · um item por linha')}</span>
          <textarea value={form.checklist} onChange={set('checklist')} rows={3} className="input resize-none" /></label>
      </div>
    </Modal>
  )
}

function CompleteForm({
  plan, suppliers, onClose, onSaved,
}: { plan: Plan; suppliers: Array<{ id: string; name: string }>; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [doneAt, setDoneAt] = useState(() => new Date().toISOString().slice(0, 10))
  const [cost, setCost] = useState(plan.estimated_cost != null ? String(plan.estimated_cost) : '')
  const [supplierId, setSupplierId] = useState(plan.supplier_id ?? '')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      const doneIso = doneAt === new Date().toISOString().slice(0, 10) ? new Date().toISOString() : `${doneAt}T12:00:00`
      const { data: r, error } = await supabase.rpc('preventive_plan_complete', {
        p_plan_id: plan.id, p_done_at: doneIso, p_cost: parseFloat(cost.replace(',', '.')) || 0,
        p_notes: notes.trim() || null, p_supplier_id: supplierId || null,
      })
      const res = r as { ok: boolean; error?: string; next_due?: string } | null
      if (error || !res?.ok) {
        toast.error(res?.error === 'future_date' ? tt('pm.futureDate', 'Data no futuro.') : tt('pm.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      toast.success(`${tt('pm.registered', 'Execução registrada')} · ${tt('pm.next', 'próxima')} ${day(res.next_due ?? null)}`)
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={plan.name} size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy} className="cc-btn-primary">
            {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Wrench size={14} strokeWidth={1.5} />}
            {tt('pm.register', 'Registrar')}
          </button>
        </div>
      }>
      <div className="space-y-3">
        {plan.checklist.length > 0 && (
          <ul className="text-[13px] text-ink-500 list-disc pl-5 space-y-0.5">{plan.checklist.map(c => <li key={c}>{c}</li>)}</ul>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="cc-label">{tt('pm.doneAt', 'Data')}</span>
            <input type="date" value={doneAt} max={new Date().toISOString().slice(0, 10)} onChange={e => setDoneAt(e.target.value)} className="input font-mono" /></label>
          <label className="block"><span className="cc-label">{tt('pm.cost', 'Custo')}</span>
            <input value={cost} onChange={e => setCost(e.target.value)} inputMode="decimal" className="input font-mono" placeholder="0,00" /></label>
          <label className="block col-span-2"><span className="cc-label">{tt('pm.supplier', 'Fornecedor')}</span>
            <select value={supplierId} onChange={e => setSupplierId(e.target.value)} className="input">
              <option value="">{tt('pm.internalTeam', 'Equipe interna')}</option>
              {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="block col-span-2"><span className="cc-label">{tt('pm.notes', 'Observações')}</span>
            <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} className="input resize-none" /></label>
        </div>
      </div>
    </Modal>
  )
}

function EquipmentForm({
  propertyId, initial, data, onClose, onSaved,
}: { propertyId: string; initial: Partial<Equipment>; data: Overview; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [form, setForm] = useState({
    id: initial.id ?? '',
    name: initial.name ?? '',
    category: initial.category ?? 'other',
    location: initial.location ?? '',
    room_id: initial.room_id ?? '',
    brand: initial.brand ?? '',
    model: initial.model ?? '',
    serial_number: initial.serial_number ?? '',
    installed_at: initial.installed_at ?? '',
    warranty_until: initial.warranty_until ?? '',
    supplier_id: initial.supplier_id ?? '',
    notes: initial.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  async function save() {
    setBusy(true)
    try {
      const { data: r, error } = await supabase.rpc('maintenance_equipment_save', { p_property_id: propertyId, p_equipment: form })
      const res = r as { ok: boolean; error?: string } | null
      if (error || !res?.ok) { toast.error(tt('pm.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
      toast.success(tt('pm.eqSaved', 'Equipamento salvo'))
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={form.id ? tt('pm.editEquipment', 'Editar equipamento') : tt('pm.newEquipment', 'Novo equipamento')} size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy || !form.name.trim()} className="cc-btn-primary">{busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}</button>
        </div>
      }>
      <div className="grid grid-cols-2 gap-3">
        <label className="block col-span-2"><span className="cc-label">{tt('pm.name', 'Nome')}</span>
          <input value={form.name} onChange={set('name')} className="input" autoFocus /></label>
        <label className="block"><span className="cc-label">{tt('pm.category', 'Categoria')}</span>
          <select value={form.category} onChange={set('category')} className="input">
            {Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>
        <label className="block"><span className="cc-label">{tt('pm.location', 'Local')}</span>
          <input value={form.location} onChange={set('location')} className="input" /></label>
        <label className="block"><span className="cc-label">{tt('pm.room', 'Quarto')}</span>
          <select value={form.room_id} onChange={set('room_id')} className="input">
            <option value="">{tt('pm.none', 'Nenhum')}</option>
            {data.rooms.map(r => <option key={r.id} value={r.id}>{r.number}</option>)}
          </select></label>
        <label className="block"><span className="cc-label">{tt('pm.supplier', 'Fornecedor')}</span>
          <select value={form.supplier_id} onChange={set('supplier_id')} className="input">
            <option value="">{tt('pm.none', 'Nenhum')}</option>
            {data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
        <label className="block"><span className="cc-label">{tt('pm.brand', 'Marca')}</span>
          <input value={form.brand} onChange={set('brand')} className="input" /></label>
        <label className="block"><span className="cc-label">{tt('pm.model', 'Modelo')}</span>
          <input value={form.model} onChange={set('model')} className="input" /></label>
        <label className="block col-span-2"><span className="cc-label">{tt('pm.serial', 'Número de série')}</span>
          <input value={form.serial_number} onChange={set('serial_number')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('pm.installedAt', 'Instalado em')}</span>
          <input type="date" value={form.installed_at} onChange={set('installed_at')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('pm.warrantyUntil', 'Garantia até')}</span>
          <input type="date" value={form.warranty_until} onChange={set('warranty_until')} className="input font-mono" /></label>
      </div>
    </Modal>
  )
}
