'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Tag, X, Archive, Layers, Save, Coffee, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { RmsInlineStrip } from '@/components/revenue/RmsInlineStrip'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { ratePlanMapper, rateMapper, roomTypeMapper, cancellationPolicyMapper } from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type { RatePlan, Rate, RoomType, MealPlan, CancellationPolicy } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type PlanForm = {
  code: string
  name: string
  mealPlan: MealPlan
  refundable: boolean
  minLos: string
  maxLos: string
  advancePurchaseDays: string
  maxAdvancePurchaseDays: string
  breakfastPrice: string
  cancellationPolicyId: string
}

const emptyPlan: PlanForm = {
  code: '', name: '', mealPlan: 'ep', refundable: true,
  minLos: '1', maxLos: '', advancePurchaseDays: '0', maxAdvancePurchaseDays: '',
  breakfastPrice: '', cancellationPolicyId: '',
}

function toYmd(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d); x.setDate(x.getDate() + n); return x
}

export default function RatesPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [plans, setPlans] = useState<RatePlan[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [rates, setRates] = useState<Rate[]>([])
  const [policies, setPolicies] = useState<CancellationPolicy[]>([])
  const [showPlanForm, setShowPlanForm] = useState(false)
  const [planForm, setPlanForm] = useState<PlanForm>(emptyPlan)
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null)
  const [activePlan, setActivePlan] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [showBulk, setShowBulk] = useState(false)
  const [bulkForm, setBulkForm] = useState({
    roomTypeIds: [] as string[],
    dateStart: '',
    dateEnd: '',
    mode: 'set' as 'set' | 'multiply' | 'add',
    value: '',
    stopSell: 'unchanged' as 'unchanged' | 'open' | 'closed',
    cta: 'unchanged' as 'unchanged' | 'open' | 'closed',
    ctd: 'unchanged' as 'unchanged' | 'open' | 'closed',
  })

  const startDate = useMemo(() => {
    const d = new Date(); d.setHours(0, 0, 0, 0); return d
  }, [])
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(startDate, i)), [startDate])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const endDate = addDays(startDate, 14)
    const [plansRes, typesRes, ratesRes, polRes] = await Promise.all([
      supabase.from('rate_plans').select('*').eq('property_id', propertyId).order('display_order'),
      supabase.from('room_types').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.from('rates').select('*')
        .eq('property_id', propertyId)
        .gte('date', toYmd(startDate))
        .lt('date', toYmd(endDate)),
      supabase.from('cancellation_policies').select('*').eq('property_id', propertyId).eq('active', true).order('name'),
    ])
    if (plansRes.error) toast.error(plansRes.error.message)
    if (typesRes.error) toast.error(typesRes.error.message)
    if (ratesRes.error) toast.error(ratesRes.error.message)
    const mappedPlans = (plansRes.data ?? []).map(ratePlanMapper.fromDb)
    setPlans(mappedPlans)
    setRoomTypes((typesRes.data ?? []).map(roomTypeMapper.fromDb))
    setRates((ratesRes.data ?? []).map(rateMapper.fromDb))
    setPolicies((polRes.data ?? []).map(cancellationPolicyMapper.fromDb))
    if (!activePlan && mappedPlans.length) setActivePlan(mappedPlans[0].id)
    setLoading(false)
  }, [propertyId, startDate, activePlan])

  usePageBootstrap(load, setLoading)

  const startEditPlan = (p: RatePlan) => {
    setEditingPlanId(p.id)
    setPlanForm({
      code: p.code,
      name: p.name,
      mealPlan: p.mealPlan,
      refundable: p.refundable,
      minLos: String(p.minLos),
      maxLos: p.maxLos ? String(p.maxLos) : '',
      advancePurchaseDays: String(p.advancePurchaseDays),
      maxAdvancePurchaseDays: p.maxAdvancePurchaseDays ? String(p.maxAdvancePurchaseDays) : '',
      breakfastPrice: p.breakfastPrice ? String(p.breakfastPrice) : '',
      cancellationPolicyId: p.cancellationPolicyId ?? '',
    })
    setShowPlanForm(true)
  }

  const closePlanForm = () => {
    setShowPlanForm(false)
    setEditingPlanId(null)
    setPlanForm(emptyPlan)
  }

  const handleSavePlan = async () => {
    if (!propertyId) return
    if (!planForm.code.trim() || !planForm.name.trim()) {
      toast.error(t('rates.fillCodeName'))
      return
    }
    setSaving(true)
    const minLos = Math.max(1, parseInt(planForm.minLos, 10) || 1)
    const maxLos = planForm.maxLos ? parseInt(planForm.maxLos, 10) : null
    if (maxLos !== null && maxLos < minLos) {
      toast.error('Máximo LOS precisa ser ≥ Mínimo LOS')
      setSaving(false); return
    }
    const corePayload = {
      property_id: propertyId,
      code: planForm.code.trim().toUpperCase(),
      name: planForm.name.trim(),
      meal_plan: planForm.mealPlan,
      refundable: planForm.refundable,
      min_los: minLos,
      max_los: maxLos,
      advance_purchase_days: Math.max(0, parseInt(planForm.advancePurchaseDays, 10) || 0),
      max_advance_purchase_days: planForm.maxAdvancePurchaseDays ? parseInt(planForm.maxAdvancePurchaseDays, 10) : null,
      breakfast_price: planForm.breakfastPrice ? parseFloat(planForm.breakfastPrice) : null,
      cancellation_policy_id: planForm.cancellationPolicyId || null,
    }

    if (editingPlanId) {
      const { error } = await supabase.from('rate_plans').update(corePayload).eq('id', editingPlanId)
      if (error) { toast.error(error.message); setSaving(false); return }
      toast.success('Plano atualizado')
    } else {
      const id = `rp-${Date.now()}`
      const { error } = await supabase.from('rate_plans').insert({
        ...corePayload, id, currency: 'BRL', active: true, display_order: plans.length,
      })
      if (error) { toast.error(error.message); setSaving(false); return }
      emitClientEvent({
        type: 'rate_plan.created',
        entityType: 'rate_plan', entityId: id, propertyId,
        payload: { code: corePayload.code, name: corePayload.name, actorId: currentUser?.id },
      })
      toast.success(t('rates.planCreated'))
    }

    closePlanForm()
    setSaving(false)
    await load()
  }

  const rateKey = (planId: string, typeId: string, date: Date) =>
    `${planId}__${typeId}__${toYmd(date)}`

  const rateMap = useMemo(() => {
    const m = new Map<string, Rate>()
    rates.forEach(r => m.set(rateKey(r.ratePlanId, r.roomTypeId, r.date), r))
    return m
  }, [rates])

  const handleCellChange = async (planId: string, typeId: string, date: Date, raw: string) => {
    if (!propertyId) return
    const price = parseFloat(raw.replace(',', '.'))
    if (isNaN(price) || price < 0) { toast.error(t('rates.invalidPrice')); return }
    const ymd = toYmd(date)
    const existing = rateMap.get(rateKey(planId, typeId, date))
    const id = existing?.id ?? `rt-${planId}-${typeId}-${ymd}`
    const payload = {
      id,
      property_id: propertyId,
      rate_plan_id: planId,
      room_type_id: typeId,
      date: ymd,
      price,
      stop_sell: false,
      closed_to_arrival: false,
      closed_to_departure: false,
    }
    const { error } = await supabase
      .from('rates')
      .upsert(payload, { onConflict: 'rate_plan_id,room_type_id,date' })
    if (error) { toast.error(error.message); return }
    emitClientEvent({
      type: 'rate.updated',
      entityType: 'rate', entityId: id, propertyId,
      payload: { planId, typeId, date: ymd, price, actorId: currentUser?.id },
    })
    await load()
  }

  const handleRetire = async (planId: string) => {
    if (!propertyId) return
    const { error } = await supabase.from('rate_plans').update({ active: false }).eq('id', planId)
    if (error) { toast.error(error.message); return }
    emitClientEvent({
      type: 'rate_plan.retired',
      entityType: 'rate_plan', entityId: planId, propertyId,
      payload: { actorId: currentUser?.id },
    })
    toast.success(t('rates.planRetired'))
    if (activePlan === planId) setActivePlan(null)
    await load()
  }

  // ─── Bulk rate editor ──────────────────────────────────────────────
  const openBulk = () => {
    if (!activePlan) {
      toast.error(t('rates.bulkPickPlanFirst')); return
    }
    const today = toYmd(startDate)
    const in30 = toYmd(addDays(startDate, 30))
    setBulkForm({
      roomTypeIds: [],          // vazio = todos
      dateStart: today,
      dateEnd: in30,
      mode: 'set',
      value: '',
      stopSell: 'unchanged',
      cta: 'unchanged',
      ctd: 'unchanged',
    })
    setShowBulk(true)
  }

  // 'unchanged' → null (RPC ignora). 'open' → false. 'closed' → true.
  const flagToBool = (v: 'unchanged' | 'open' | 'closed'): boolean | null =>
    v === 'unchanged' ? null : v === 'closed'

  const confirmBulk = async () => {
    if (!propertyId || !activePlan) return
    const value = parseFloat(bulkForm.value.replace(',', '.'))
    if (isNaN(value)) { toast.error(t('rates.invalidPrice')); return }
    if (bulkForm.dateEnd < bulkForm.dateStart) {
      toast.error(t('rates.invalidDateRange')); return
    }
    setSaving(true)
    const { data, error } = await supabase.rpc('bulk_update_rates', {
      p_property_id: propertyId,
      p_rate_plan_id: activePlan,
      p_room_type_ids: bulkForm.roomTypeIds.length ? bulkForm.roomTypeIds : null,
      p_date_start: bulkForm.dateStart,
      p_date_end: bulkForm.dateEnd,
      p_mode: bulkForm.mode,
      p_value: value,
      p_stop_sell: flagToBool(bulkForm.stopSell),
      p_cta: flagToBool(bulkForm.cta),
      p_ctd: flagToBool(bulkForm.ctd),
    })
    if (error) {
      if ((error as { code?: string }).code === '42883') {
        toast.error(t('res.rpcMissing'))
      } else {
        toast.error(error.message)
      }
      setSaving(false); return
    }
    const rows = (data as { rowsAffected?: number } | null)?.rowsAffected ?? 0
    emitClientEvent({
      type: 'rate.updated',
      entityType: 'rate_bulk', entityId: activePlan, propertyId,
      payload: { mode: bulkForm.mode, rowsAffected: rows, actorId: currentUser?.id },
    })
    toast.success(`${rows} ${t('rates.bulkRowsUpdated')}`)
    setShowBulk(false); setSaving(false)
    await load()
  }

  const activePlans = plans.filter(p => p.active)

  const fmtDayMonth = (d: Date) => d.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })
  const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6

  return (
    <div className="page-enter">
      <Header title={t('rates.title')} />

      <div className="px-5 md:px-10 py-8 max-w-7xl mx-auto space-y-6">
        <Reveal>
          <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0 max-w-2xl">
              <p className="kicker mb-3">Receita · tarifário</p>
              <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">{t('rates.title')}</h1>
              <p className="mt-2 text-sm text-ink-400">{t('rates.subtitle')}</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={openBulk}
                disabled={!activePlan}
                className="cc-btn-secondary !py-2"
              >
                <Layers size={14} strokeWidth={1.5} />
                {t('rates.bulkEdit')}
              </button>
              <button
                onClick={() => { setEditingPlanId(null); setPlanForm(emptyPlan); setShowPlanForm(true) }}
                className="cc-btn-primary !py-2"
              >
                <Plus size={16} strokeWidth={1.5} />
                {t('rates.newPlan')}
              </button>
            </div>
          </header>
        </Reveal>

        <RmsInlineStrip propertyId={propertyId} context="rates" />

        {loading ? (
          <div className="space-y-4" aria-busy="true" aria-live="polite">
            <div className="flex gap-2">
              {[0, 1, 2].map(i => (
                <div key={i} className="h-9 w-36 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
              ))}
            </div>
            <div className="h-72 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <span className="sr-only">{t('common.loading')}</span>
          </div>
        ) : activePlans.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Tag size={24} strokeWidth={1.5} />}
              title={t('rates.emptyPlans')}
              description={t('rates.emptyPlansDesc')}
              meta="tarifário · 0 planos ativos"
            />
          </div>
        ) : (
          <>
            {/* Seletor de plano */}
            <Reveal delay={0.05}>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div role="tablist" aria-label={t('rates.activePlan')} className="glass-subtle inline-flex flex-wrap gap-1 rounded-[22px] p-1">
                  {activePlans.map(p => (
                    <button
                      key={p.id}
                      role="tab"
                      aria-selected={activePlan === p.id}
                      onClick={() => setActivePlan(p.id)}
                      className={cn(
                        'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                        activePlan === p.id
                          ? 'mh-nav-pill text-ink-700 font-medium'
                          : 'text-ink-400 hover:text-ink-700',
                      )}
                    >
                      <span className="font-mono text-[11px] tracking-wide">{p.code}</span>
                      <span className="mx-1.5 text-ink-300">·</span>
                      {p.name}
                    </button>
                  ))}
                </div>
                <span className="mono-label">
                  14 dias · {fmtDayMonth(days[0])} → {fmtDayMonth(days[days.length - 1])}
                </span>
              </div>
            </Reveal>

            {/* Grade de tarifas — célula editável, foco ember */}
            {activePlan && roomTypes.length > 0 && (
              <Reveal delay={0.1}>
                <div className="card-luxury overflow-x-auto">
                  <table className="w-full text-xs border-separate border-spacing-0">
                    <thead>
                      <tr>
                        <th className="sticky left-0 z-10 bg-[color:var(--glass-bg-strong)] backdrop-blur-md text-left px-4 py-3 align-bottom border-b border-bone-200 rounded-tl-[20px]">
                          <span className="cc-label !mb-0">{t('rates.roomType')}</span>
                        </th>
                        {days.map((d, i) => (
                          <th
                            key={toYmd(d)}
                            className={cn(
                              'px-1.5 py-3 text-center font-normal whitespace-nowrap border-b border-bone-200',
                              isWeekend(d) && 'bg-sage-500/[0.06]',
                            )}
                          >
                            <div className="mono-label !text-[10px]">
                              {d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' }).replace('.', '')}
                            </div>
                            <div className={cn(
                              'mt-0.5 font-mono text-[12px] tabular-nums',
                              i === 0 ? 'text-clay-500 font-medium' : 'text-ink-600',
                            )}>
                              {fmtDayMonth(d)}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {roomTypes.map(rt => (
                        <tr key={rt.id} className="group">
                          <td className="sticky left-0 z-10 bg-[color:var(--glass-bg-strong)] backdrop-blur-md px-4 py-2.5 border-b border-bone-100 group-last:border-b-0">
                            <div className="font-mono text-[10.5px] tracking-wide text-ink-400">{rt.code}</div>
                            <div className="text-[13px] text-ink-700 whitespace-nowrap">{rt.name}</div>
                          </td>
                          {days.map(d => {
                            const r = rateMap.get(rateKey(activePlan, rt.id, d))
                            return (
                              <td
                                key={toYmd(d)}
                                className={cn(
                                  'px-1 py-1.5 border-b border-bone-100 group-last:border-b-0',
                                  isWeekend(d) && 'bg-sage-500/[0.06]',
                                )}
                              >
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  defaultValue={r?.price ?? ''}
                                  onBlur={(e) => {
                                    const val = e.target.value.trim()
                                    const currentVal = r?.price?.toString() ?? ''
                                    if (val === currentVal || val === '') return
                                    handleCellChange(activePlan, rt.id, d, val)
                                  }}
                                  placeholder="—"
                                  aria-label={`${rt.name} · ${fmtDayMonth(d)}`}
                                  className={RATE_CELL}
                                />
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Reveal>
            )}

            {/* Planos */}
            <Reveal delay={0.15}>
              <section className="space-y-3">
                <div className="flex items-center gap-3">
                  <h2 className="kicker">{t('rates.managePlans')}</h2>
                  <div className="flex-1 cc-rule" />
                  <span className="mono-label">{activePlans.length}</span>
                </div>
                <div className="card-luxury divide-y divide-bone-200 overflow-hidden">
                  {activePlans.map(p => {
                    const policy = policies.find(pol => pol.id === p.cancellationPolicyId)
                    return (
                      <div
                        key={p.id}
                        className="px-4 md:px-5 py-3.5 flex items-center justify-between gap-3 transition-colors duration-mh-fast hover:bg-sage-500/[0.04]"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <span className="font-mono text-[11px] tracking-wide text-ink-400">{p.code}</span>
                            <span className="text-sm text-ink-700 truncate">{p.name}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className={CHIP}>{t(`rates.meal.${p.mealPlan}`)}</span>
                            <span className={cn(CHIP, !p.refundable && 'border-status-attention-border bg-status-attention-soft text-status-attention-text')}>
                              {p.refundable ? t('rates.refundable') : t('rates.nonRefundable')}
                            </span>
                            <span className={cn(CHIP, 'font-mono')}>LOS {p.minLos}{p.maxLos ? `–${p.maxLos}` : '+'}</span>
                            {p.advancePurchaseDays > 0 && (
                              <span className={cn(CHIP, 'font-mono')}>AP {p.advancePurchaseDays}d</span>
                            )}
                            {p.breakfastPrice != null && (
                              <span className={cn(CHIP, 'border-sage-200 bg-sage-50 text-sage-700')}>
                                <Coffee size={10} strokeWidth={1.5} />
                                R$ {p.breakfastPrice.toFixed(2)}
                              </span>
                            )}
                            {policy && (
                              <span className={cn(CHIP, 'border-clay-200 bg-clay-50 text-clay-600')}>
                                <ShieldCheck size={10} strokeWidth={1.5} />
                                {policy.code}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => startEditPlan(p)}
                            className="cc-btn-ghost !px-3 !py-1.5 !text-xs"
                          >
                            Editar
                          </button>
                          <button
                            onClick={() => handleRetire(p.id)}
                            className="cc-btn-ghost !px-3 !py-1.5 !text-xs hover:!text-status-alert"
                          >
                            <Archive size={12} strokeWidth={1.5} />
                            {t('rates.retire')}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            </Reveal>
          </>
        )}
      </div>

      {showPlanForm && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 md:p-7 max-h-[92vh] overflow-y-auto animate-scale-in"
          >
            <div className="flex items-start justify-between gap-3 mb-6">
              <div>
                <p className="kicker mb-2">Plano tarifário</p>
                <h2 className="font-display text-[26px] leading-tight text-ink-700">
                  {editingPlanId ? 'Editar plano' : t('rates.newPlan')}
                </h2>
              </div>
              <button onClick={closePlanForm} aria-label={t('common.cancel')} className={ICON_BTN}>
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-[110px_1fr] gap-3">
                <div>
                  <label className="cc-label">{t('rates.code')}</label>
                  <input
                    value={planForm.code}
                    onChange={(e) => setPlanForm(p => ({ ...p, code: e.target.value.toUpperCase() }))}
                    placeholder="BAR"
                    className="input font-mono uppercase disabled:opacity-60"
                    disabled={!!editingPlanId}
                  />
                </div>
                <div>
                  <label className="cc-label">{t('rates.name')}</label>
                  <input
                    value={planForm.name}
                    onChange={(e) => setPlanForm(p => ({ ...p, name: e.target.value }))}
                    placeholder="Best Available Rate"
                    className="input"
                  />
                </div>
              </div>

              <div>
                <label className="cc-label">{t('rates.mealPlan')}</label>
                <select
                  value={planForm.mealPlan}
                  onChange={(e) => setPlanForm(p => ({ ...p, mealPlan: e.target.value as MealPlan }))}
                  className="input"
                >
                  <option value="ep">{t('rates.meal.ep')}</option>
                  <option value="cp">{t('rates.meal.cp')}</option>
                  <option value="ap">{t('rates.meal.ap')}</option>
                  <option value="map">{t('rates.meal.map')}</option>
                  <option value="ai">{t('rates.meal.ai')}</option>
                </select>
              </div>

              {/* Sprint 12: preço café da manhã quando ep */}
              {planForm.mealPlan === 'ep' && (
                <div>
                  <label className="cc-label inline-flex items-center gap-1.5">
                    <Coffee size={11} strokeWidth={1.5} />
                    Café da manhã · extra opcional
                  </label>
                  <input
                    type="number" min="0" step="0.01"
                    value={planForm.breakfastPrice}
                    onChange={(e) => setPlanForm(p => ({ ...p, breakfastPrice: e.target.value }))}
                    placeholder="35.00"
                    className="input font-mono"
                  />
                  <p className="text-[11px] text-ink-400 mt-1.5">
                    Se o hóspede pedir café, vira item separado no fólio.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="cc-label">{t('rates.minLos')}</label>
                  <input
                    type="number" min="1"
                    value={planForm.minLos}
                    onChange={(e) => setPlanForm(p => ({ ...p, minLos: e.target.value }))}
                    className="input font-mono"
                  />
                </div>
                <div>
                  <label className="cc-label">Máx LOS · opcional</label>
                  <input
                    type="number" min="1"
                    value={planForm.maxLos}
                    onChange={(e) => setPlanForm(p => ({ ...p, maxLos: e.target.value }))}
                    placeholder="Ilimitado"
                    className="input font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="cc-label">{t('rates.apDays')} mín</label>
                  <input
                    type="number" min="0"
                    value={planForm.advancePurchaseDays}
                    onChange={(e) => setPlanForm(p => ({ ...p, advancePurchaseDays: e.target.value }))}
                    className="input font-mono"
                  />
                </div>
                <div>
                  <label className="cc-label">AP máx · opcional</label>
                  <input
                    type="number" min="0"
                    value={planForm.maxAdvancePurchaseDays}
                    onChange={(e) => setPlanForm(p => ({ ...p, maxAdvancePurchaseDays: e.target.value }))}
                    placeholder="Ilimitado"
                    className="input font-mono"
                  />
                </div>
              </div>

              {/* Sprint 12: política cancelamento */}
              <div>
                <label className="cc-label inline-flex items-center gap-1.5">
                  <ShieldCheck size={11} strokeWidth={1.5} />
                  Política de cancelamento
                </label>
                <select
                  value={planForm.cancellationPolicyId}
                  onChange={(e) => setPlanForm(p => ({ ...p, cancellationPolicyId: e.target.value }))}
                  className="input"
                >
                  <option value="">Padrão da propriedade</option>
                  {policies.map(pol => (
                    <option key={pol.id} value={pol.id}>
                      {pol.code} · {pol.name}
                    </option>
                  ))}
                </select>
                {policies.length === 0 && (
                  <p className="text-[11px] text-clay-600 mt-1.5">
                    Nenhuma política cadastrada. Crie em Configurações → Políticas.
                  </p>
                )}
              </div>

              <label className="flex items-center gap-2.5 cursor-pointer text-sm text-ink-600 pt-1">
                <input
                  type="checkbox"
                  checked={planForm.refundable}
                  onChange={(e) => setPlanForm(p => ({ ...p, refundable: e.target.checked }))}
                  className="h-4 w-4 rounded accent-sage-500"
                />
                {t('rates.isRefundable')}
              </label>
            </div>

            <div className="flex gap-2 mt-7">
              <button
                onClick={closePlanForm}
                className="cc-btn-ghost flex-1"
                disabled={saving}
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleSavePlan}
                className="cc-btn-primary flex-1"
                disabled={saving || !planForm.code.trim() || !planForm.name.trim()}
              >
                {saving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Bulk edit modal ────────────────────────────────────── */}
      {showBulk && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 md:p-7 max-h-[92vh] overflow-y-auto animate-scale-in"
          >
            <div className="flex items-start justify-between gap-3 mb-2">
              <div>
                <p className="kicker mb-2 inline-flex items-center gap-1.5">
                  <Layers size={12} strokeWidth={1.5} />
                  Edição em massa
                </p>
                <h2 className="font-display text-[26px] leading-tight text-ink-700">
                  {t('rates.bulkEditTitle')}
                </h2>
              </div>
              <button onClick={() => setShowBulk(false)} aria-label={t('common.cancel')} className={ICON_BTN}>
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-400 mb-5">{t('rates.bulkEditHint')}</p>

            {/* Plano (read-only — usa o ativo) */}
            <div className="mb-4 rounded-[14px] border border-bone-200 bg-bone-100 px-4 py-3">
              <div className="cc-label">{t('rates.activePlan')}</div>
              <div className="text-sm text-ink-700">
                {plans.find(p => p.id === activePlan)?.name ?? '—'}
              </div>
            </div>

            {/* Room types — multi-select */}
            <div className="mb-4">
              <div className="cc-label">{t('rates.roomTypes')}</div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setBulkForm(p => ({ ...p, roomTypeIds: [] }))}
                  aria-pressed={bulkForm.roomTypeIds.length === 0}
                  className={cn(TOGGLE_CHIP, bulkForm.roomTypeIds.length === 0 ? TOGGLE_ON : TOGGLE_OFF)}
                >
                  {t('rates.allTypes')}
                </button>
                {roomTypes.map(rt => {
                  const selected = bulkForm.roomTypeIds.includes(rt.id)
                  return (
                    <button
                      key={rt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setBulkForm(p => ({
                        ...p,
                        roomTypeIds: selected
                          ? p.roomTypeIds.filter(x => x !== rt.id)
                          : [...p.roomTypeIds, rt.id],
                      }))}
                      className={cn(TOGGLE_CHIP, 'font-mono', selected ? TOGGLE_ON : TOGGLE_OFF)}
                    >
                      {rt.code}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Date range */}
            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="cc-label">{t('rates.dateStart')}</label>
                <input
                  type="date"
                  value={bulkForm.dateStart}
                  onChange={(e) => setBulkForm(p => ({ ...p, dateStart: e.target.value }))}
                  className="input font-mono"
                />
              </div>
              <div>
                <label className="cc-label">{t('rates.dateEnd')}</label>
                <input
                  type="date"
                  value={bulkForm.dateEnd}
                  onChange={(e) => setBulkForm(p => ({ ...p, dateEnd: e.target.value }))}
                  className="input font-mono"
                />
              </div>
            </div>

            {/* Mode + value */}
            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="cc-label">{t('rates.bulkMode')}</label>
                <select
                  value={bulkForm.mode}
                  onChange={(e) => setBulkForm(p => ({ ...p, mode: e.target.value as 'set' | 'multiply' | 'add' }))}
                  className="input"
                >
                  <option value="set">{t('rates.modeSet')}</option>
                  <option value="multiply">{t('rates.modeMultiply')}</option>
                  <option value="add">{t('rates.modeAdd')}</option>
                </select>
              </div>
              <div>
                <label className="cc-label">
                  {bulkForm.mode === 'set' ? t('rates.priceBRL') :
                   bulkForm.mode === 'multiply' ? t('rates.factor') :
                   t('rates.deltaBRL')}
                </label>
                <input
                  type="number"
                  step={bulkForm.mode === 'multiply' ? '0.01' : '0.01'}
                  value={bulkForm.value}
                  onChange={(e) => setBulkForm(p => ({ ...p, value: e.target.value }))}
                  placeholder={
                    bulkForm.mode === 'set' ? '450,00' :
                    bulkForm.mode === 'multiply' ? '1.15' :
                    '+50,00 / -20,00'
                  }
                  className="input font-mono"
                />
              </div>
            </div>

            {/* Flags opcionais */}
            <div className="grid grid-cols-3 gap-2 mb-6">
              {(['stopSell', 'cta', 'ctd'] as const).map((flag) => (
                <div key={flag}>
                  <label className="cc-label">
                    {flag === 'stopSell' ? t('rates.stopSell') :
                     flag === 'cta' ? t('rates.cta') : t('rates.ctd')}
                  </label>
                  <select
                    value={bulkForm[flag]}
                    onChange={(e) => setBulkForm(p => ({ ...p, [flag]: e.target.value as 'unchanged' | 'open' | 'closed' }))}
                    className="input !py-2 !text-xs"
                  >
                    <option value="unchanged">{t('rates.flagUnchanged')}</option>
                    <option value="open">{t('rates.flagOpen')}</option>
                    <option value="closed">{t('rates.flagClosed')}</option>
                  </select>
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setShowBulk(false)}
                className="cc-btn-ghost flex-1"
                disabled={saving}
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmBulk}
                className="cc-btn-primary flex-1"
                disabled={saving || !bulkForm.value}
              >
                <Save size={14} strokeWidth={1.5} />
                {saving ? t('common.saving') : t('rates.bulkApply')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Estilos locais ────────────────────────────────────────────────────

/** Célula de tarifa: discreta em repouso, foco com anel ember. */
const RATE_CELL = cn(
  'w-[76px] rounded-[10px] border border-transparent bg-transparent px-2 py-1.5',
  'text-right font-mono text-[12px] tabular-nums text-ink-700 placeholder:text-ink-200',
  'outline-none focus-visible:outline-none',
  'transition-[border-color,background-color,box-shadow] duration-mh-fast ease-mh',
  'hover:border-bone-300 hover:bg-bone-50/60',
  'focus:border-clay-400 focus:bg-[color:var(--glass-bg-strong)] focus:ring-4 focus:ring-clay-400/20',
  'dark:!bg-transparent dark:!border-transparent dark:hover:!border-bone-100/20 dark:focus:!border-clay-300 dark:focus:!bg-ink-800/60',
  '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
)

const CHIP = 'inline-flex items-center gap-1 rounded-full border border-bone-200 bg-bone-100 px-2 py-0.5 text-[10.5px] text-ink-500'

const TOGGLE_CHIP = 'px-3 py-1 rounded-full text-[11px] border transition-colors duration-mh-fast ease-mh'
const TOGGLE_ON = 'bg-sage-500 text-bone-50 border-sage-500'
const TOGGLE_OFF = 'border-bone-300 text-ink-500 hover:border-sage-300 hover:text-ink-700'

const ICON_BTN = 'inline-flex items-center justify-center w-9 h-9 -mr-1.5 -mt-1 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast'
