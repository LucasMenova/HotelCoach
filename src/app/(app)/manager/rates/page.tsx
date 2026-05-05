'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Tag, X, Archive, Layers, Save, Coffee, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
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

  return (
    <div className="page-enter">
      <Header title={t('rates.title')} />

      <div className="px-6 md:px-10 py-6 max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-3xl text-ink-700">{t('rates.title')}</h1>
            <p className="text-sm text-ink-500 mt-1">{t('rates.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={openBulk}
              disabled={!activePlan}
              className="cc-btn-ghost inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Layers size={14} strokeWidth={1.5} />
              {t('rates.bulkEdit')}
            </button>
            <button
              onClick={() => { setEditingPlanId(null); setPlanForm(emptyPlan); setShowPlanForm(true) }}
              className="cc-btn-primary inline-flex items-center gap-2"
            >
              <Plus size={16} strokeWidth={1.5} />
              {t('rates.newPlan')}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="card-luxury p-10 text-center text-sm text-ink-500">{t('common.loading')}</div>
        ) : activePlans.length === 0 ? (
          <EmptyState
            icon={<Tag size={24} strokeWidth={1.5} />}
            title={t('rates.emptyPlans')}
            description={t('rates.emptyPlansDesc')}
          />
        ) : (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              {activePlans.map(p => (
                <button
                  key={p.id}
                  onClick={() => setActivePlan(p.id)}
                  className={cn(
                    'px-3 py-1.5 rounded-full text-xs border transition',
                    activePlan === p.id
                      ? 'bg-ink-700 text-bone-50 border-ink-700'
                      : 'bg-bone-50 text-ink-600 border-cc-border hover:bg-sand-50',
                  )}
                >
                  <span className="font-mono">{p.code}</span> · {p.name}
                </button>
              ))}
            </div>

            {activePlan && roomTypes.length > 0 && (
              <div className="card-luxury overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-cc-border">
                      <th className="text-left p-3 font-medium text-ink-500 sticky left-0 bg-bone-50 z-10">
                        {t('rates.roomType')}
                      </th>
                      {days.map(d => (
                        <th key={toYmd(d)} className="p-2 font-medium text-ink-500 whitespace-nowrap">
                          <div className="text-[10px] text-ink-400">{d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' })}</div>
                          <div>{d.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {roomTypes.map(rt => (
                      <tr key={rt.id} className="border-b border-cc-border last:border-0">
                        <td className="p-3 sticky left-0 bg-bone-50 z-10">
                          <div className="font-mono text-ink-500">{rt.code}</div>
                          <div className="text-ink-700">{rt.name}</div>
                        </td>
                        {days.map(d => {
                          const r = rateMap.get(rateKey(activePlan, rt.id, d))
                          return (
                            <td key={toYmd(d)} className="p-1.5">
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
                                className="w-20 px-2 py-1 text-right bg-transparent border border-transparent hover:border-cc-border focus:border-sage-500 rounded outline-none text-ink-700 tabular-nums"
                              />
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-5">
              <h3 className="text-sm text-ink-500 mb-2">{t('rates.managePlans')}</h3>
              <div className="card-luxury divide-y divide-cc-border">
                {activePlans.map(p => {
                  const policy = policies.find(pol => pol.id === p.cancellationPolicyId)
                  return (
                    <div key={p.id} className="p-3 flex items-center justify-between gap-3">
                      <div className="flex-1">
                        <div className="font-mono text-xs text-ink-500">{p.code}</div>
                        <div className="text-sm text-ink-700">{p.name}</div>
                        <div className="text-[10px] text-ink-400 mt-0.5 flex flex-wrap gap-x-2">
                          <span>{t(`rates.meal.${p.mealPlan}`)}</span>
                          <span>·</span>
                          <span>{p.refundable ? t('rates.refundable') : t('rates.nonRefundable')}</span>
                          <span>·</span>
                          <span>LOS {p.minLos}{p.maxLos ? `–${p.maxLos}` : '+'}</span>
                          {p.advancePurchaseDays > 0 && (
                            <>
                              <span>·</span>
                              <span>AP {p.advancePurchaseDays}d</span>
                            </>
                          )}
                          {p.breakfastPrice != null && (
                            <span className="inline-flex items-center gap-1 text-sage-700">
                              · <Coffee size={10} strokeWidth={1.5} />
                              R$ {p.breakfastPrice.toFixed(2)}
                            </span>
                          )}
                          {policy && (
                            <span className="inline-flex items-center gap-1 text-clay-600">
                              · <ShieldCheck size={10} strokeWidth={1.5} />
                              {policy.code}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => startEditPlan(p)}
                          className="text-xs text-ink-500 hover:text-ink-700"
                        >
                          Editar
                        </button>
                        <button
                          onClick={() => handleRetire(p.id)}
                          className="text-xs text-ink-500 hover:text-status-alert inline-flex items-center gap-1"
                        >
                          <Archive size={12} strokeWidth={1.5} />
                          {t('rates.retire')}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {showPlanForm && (
        <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
          <div className="bg-bone-50 w-full md:max-w-md md:rounded-2xl rounded-t-2xl p-6 shadow-xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-xl text-ink-700">
                {editingPlanId ? 'Editar plano' : t('rates.newPlan')}
              </h2>
              <button onClick={closePlanForm} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-[100px_1fr] gap-3">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">{t('rates.code')}</label>
                  <input
                    value={planForm.code}
                    onChange={(e) => setPlanForm(p => ({ ...p, code: e.target.value.toUpperCase() }))}
                    placeholder="BAR"
                    className="cc-input !py-2 !text-sm w-full uppercase"
                    disabled={!!editingPlanId}
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">{t('rates.name')}</label>
                  <input
                    value={planForm.name}
                    onChange={(e) => setPlanForm(p => ({ ...p, name: e.target.value }))}
                    placeholder="Best Available Rate"
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-ink-500 mb-1 block">{t('rates.mealPlan')}</label>
                <select
                  value={planForm.mealPlan}
                  onChange={(e) => setPlanForm(p => ({ ...p, mealPlan: e.target.value as MealPlan }))}
                  className="cc-input !py-2 !text-sm w-full"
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
                  <label className="text-xs text-ink-500 mb-1 block inline-flex items-center gap-1">
                    <Coffee size={11} strokeWidth={1.5} />
                    Preço café da manhã (extra · opcional)
                  </label>
                  <input
                    type="number" min="0" step="0.01"
                    value={planForm.breakfastPrice}
                    onChange={(e) => setPlanForm(p => ({ ...p, breakfastPrice: e.target.value }))}
                    placeholder="35.00"
                    className="cc-input !py-2 !text-sm w-full"
                  />
                  <p className="text-[10px] text-ink-400 mt-1">
                    Se hóspede pedir café, vira folio item separado.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">{t('rates.minLos')}</label>
                  <input
                    type="number" min="1"
                    value={planForm.minLos}
                    onChange={(e) => setPlanForm(p => ({ ...p, minLos: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">Máx LOS (opcional)</label>
                  <input
                    type="number" min="1"
                    value={planForm.maxLos}
                    onChange={(e) => setPlanForm(p => ({ ...p, maxLos: e.target.value }))}
                    placeholder="Ilimitado"
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">{t('rates.apDays')} mín</label>
                  <input
                    type="number" min="0"
                    value={planForm.advancePurchaseDays}
                    onChange={(e) => setPlanForm(p => ({ ...p, advancePurchaseDays: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">AP máx (opcional)</label>
                  <input
                    type="number" min="0"
                    value={planForm.maxAdvancePurchaseDays}
                    onChange={(e) => setPlanForm(p => ({ ...p, maxAdvancePurchaseDays: e.target.value }))}
                    placeholder="Ilimitado"
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
              </div>

              {/* Sprint 12: política cancelamento */}
              <div>
                <label className="text-xs text-ink-500 mb-1 block inline-flex items-center gap-1">
                  <ShieldCheck size={11} strokeWidth={1.5} />
                  Política de cancelamento
                </label>
                <select
                  value={planForm.cancellationPolicyId}
                  onChange={(e) => setPlanForm(p => ({ ...p, cancellationPolicyId: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                >
                  <option value="">— Usar padrão da propriedade —</option>
                  {policies.map(pol => (
                    <option key={pol.id} value={pol.id}>
                      {pol.code} · {pol.name}
                    </option>
                  ))}
                </select>
                {policies.length === 0 && (
                  <p className="text-[10px] text-clay-600 mt-1">
                    Nenhuma política cadastrada. Crie em Configurações → Políticas.
                  </p>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-sm text-ink-600">
                <input
                  type="checkbox"
                  checked={planForm.refundable}
                  onChange={(e) => setPlanForm(p => ({ ...p, refundable: e.target.checked }))}
                  className="rounded border-cc-border"
                />
                {t('rates.isRefundable')}
              </label>
            </div>

            <div className="flex gap-2 mt-6">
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
        <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
          <div className="bg-bone-50 w-full md:max-w-lg md:rounded-2xl rounded-t-2xl p-6 shadow-xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-ink-700 inline-flex items-center gap-2">
                <Layers size={18} strokeWidth={1.5} />
                {t('rates.bulkEditTitle')}
              </h2>
              <button onClick={() => setShowBulk(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-4">{t('rates.bulkEditHint')}</p>

            {/* Plano (read-only — usa o ativo) */}
            <div className="mb-3">
              <div className="kicker mb-1.5">{t('rates.activePlan')}</div>
              <div className="text-sm text-ink-700">
                {plans.find(p => p.id === activePlan)?.name ?? '—'}
              </div>
            </div>

            {/* Room types — multi-select */}
            <div className="mb-3">
              <div className="kicker mb-1.5">{t('rates.roomTypes')}</div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setBulkForm(p => ({ ...p, roomTypeIds: [] }))}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] border transition',
                    bulkForm.roomTypeIds.length === 0
                      ? 'bg-sage-500 text-bone-50 border-sage-500'
                      : 'bg-bone-50 text-ink-500 border-cc-border hover:border-bone-400',
                  )}
                >
                  {t('rates.allTypes')}
                </button>
                {roomTypes.map(rt => {
                  const selected = bulkForm.roomTypeIds.includes(rt.id)
                  return (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => setBulkForm(p => ({
                        ...p,
                        roomTypeIds: selected
                          ? p.roomTypeIds.filter(x => x !== rt.id)
                          : [...p.roomTypeIds, rt.id],
                      }))}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-[11px] border transition',
                        selected
                          ? 'bg-sage-500 text-bone-50 border-sage-500'
                          : 'bg-bone-50 text-ink-500 border-cc-border hover:border-bone-400',
                      )}
                    >
                      {rt.code}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Date range */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="kicker mb-1 block">{t('rates.dateStart')}</label>
                <input
                  type="date"
                  value={bulkForm.dateStart}
                  onChange={(e) => setBulkForm(p => ({ ...p, dateStart: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="kicker mb-1 block">{t('rates.dateEnd')}</label>
                <input
                  type="date"
                  value={bulkForm.dateEnd}
                  onChange={(e) => setBulkForm(p => ({ ...p, dateEnd: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
            </div>

            {/* Mode + value */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="kicker mb-1 block">{t('rates.bulkMode')}</label>
                <select
                  value={bulkForm.mode}
                  onChange={(e) => setBulkForm(p => ({ ...p, mode: e.target.value as 'set' | 'multiply' | 'add' }))}
                  className="cc-input !py-2 !text-sm w-full"
                >
                  <option value="set">{t('rates.modeSet')}</option>
                  <option value="multiply">{t('rates.modeMultiply')}</option>
                  <option value="add">{t('rates.modeAdd')}</option>
                </select>
              </div>
              <div>
                <label className="kicker mb-1 block">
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
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
            </div>

            {/* Flags opcionais */}
            <div className="grid grid-cols-3 gap-2 mb-4">
              {(['stopSell', 'cta', 'ctd'] as const).map((flag) => (
                <div key={flag}>
                  <label className="kicker mb-1 block">
                    {flag === 'stopSell' ? t('rates.stopSell') :
                     flag === 'cta' ? t('rates.cta') : t('rates.ctd')}
                  </label>
                  <select
                    value={bulkForm[flag]}
                    onChange={(e) => setBulkForm(p => ({ ...p, [flag]: e.target.value as 'unchanged' | 'open' | 'closed' }))}
                    className="cc-input !py-1.5 !text-xs w-full"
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
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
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
