'use client'

/**
 * /manager/loyalty/[memberId] — detalhe do membro.
 *
 * Saldo, progresso de nível, extrato completo (com validade e consumo FIFO),
 * resgates, estadias ainda sem pontos (creditar), lançamento manual com
 * motivo, resgate do catálogo e troca manual de nível.
 * Backend: loyalty_member_detail, loyalty_adjust, loyalty_redeem,
 * loyalty_redemption_set_status, loyalty_accrue_reservation,
 * loyalty_member_set_tier (migration 112).
 */

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Check, Gift, Hourglass, Loader2, Lock, Minus, Plus, Sparkles, X } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { GuestCrmPanel } from '@/components/crm/GuestCrmPanel'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import {
  ENROLLED_VIA_LABEL, LEDGER_LABEL, REWARD_CATEGORY_LABEL, TIER_TONE,
  fmtBRL, fmtDate, fmtDateTime, fmtInt, rpcMessage,
  type LedgerKind, type RewardCategory, type TierCode,
} from '@/lib/crm/labels'

type Tier = { id: string; code: TierCode; name: string; position: number; min_points: number; multiplier: number; benefits: string[] }

type Detail = {
  member: {
    id: string; member_number: string; status: string; tier_id: string | null; tier_locked: boolean
    points_balance: number; lifetime_points: number; qualifying_points: number; enrolled_at: string
    enrolled_via: string; last_activity_at: string | null; liability_brl: number
  }
  program: { name: string; currency_name: string; points_per_brl: number; expiry_months: number; point_value_brl: number }
  guest: { id: string; full_name: string; email: string | null; phone: string | null; anonymized_at: string | null }
  tiers: Tier[]
  ledger: Array<{
    id: string; kind: LedgerKind; points: number; balance_after: number; points_remaining: number
    expires_at: string | null; reason: string | null; reservation_id: string | null; created_at: string; created_by_name: string | null
  }>
  redemptions: Array<{
    id: string; reward_name: string; points: number; status: 'requested' | 'fulfilled' | 'cancelled'
    notes: string | null; cancel_reason: string | null; created_at: string; fulfilled_at: string | null; cancelled_at: string | null
  }>
  expiring: Array<{ expires_at: string; points: number }>
  unaccrued_stays: Array<{ reservation_id: string; confirmation_code: string; check_in_date: string; check_out_date: string; nights: number; total_amount: number; estimated_points: number }>
  rewards: Array<{ id: string; name: string; category: RewardCategory; points_cost: number; min_tier_code: TierCode | null; stock: number | null; affordable: boolean; tier_ok: boolean; in_stock: boolean }>
}

export default function LoyaltyMemberPage() {
  const { tt } = useTheme()
  const params = useParams<{ memberId: string }>()
  const memberId = params?.memberId
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [d, setD] = useState<Detail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [adjust, setAdjust] = useState<{ sign: 1 | -1; points: string; reason: string } | null>(null)
  const [redeem, setRedeem] = useState<{ rewardId: string; notes: string } | null>(null)
  const [tierEdit, setTierEdit] = useState<{ tierId: string; locked: boolean } | null>(null)
  const [kindFilter, setKindFilter] = useState<'all' | LedgerKind>('all')

  const load = useCallback(async () => {
    if (!propertyId || !memberId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('loyalty_member_detail', { p_property_id: propertyId, p_member_id: memberId })
      if (error) toast.error(rpcMessage(error, 'Não foi possível carregar o membro.'))
      else if (data) setD(data as Detail)
    } finally {
      setLoading(false)
    }
  }, [propertyId, memberId])

  usePageBootstrap(load, setLoading)

  const tier = d?.tiers.find((t) => t.id === d.member.tier_id) ?? null
  const nextTier = useMemo(() => {
    if (!d) return null
    return [...d.tiers].sort((a, b) => a.min_points - b.min_points).find((t) => t.min_points > d.member.qualifying_points) ?? null
  }, [d])
  const progress = nextTier ? Math.min(100, Math.round((100 * (d?.member.qualifying_points ?? 0)) / Math.max(nextTier.min_points, 1))) : 100
  const ledger = useMemo(() => (d?.ledger ?? []).filter((l) => kindFilter === 'all' || l.kind === kindFilter), [d, kindFilter])
  const active = d?.member.status === 'active'
  const firstName = d?.guest.full_name.split(' ')[0] ?? ''

  const doAdjust = async () => {
    if (!adjust || !propertyId || !memberId) return
    const pts = Math.round(Number(adjust.points)) * adjust.sign
    if (!pts) return void toast.error(tt('loyalty.pointsRequired', 'Informe os pontos.'))
    setBusy('adjust')
    try {
      const { error } = await supabase.rpc('loyalty_adjust', { p_property_id: propertyId, p_member_id: memberId, p_points: pts, p_reason: adjust.reason })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('loyalty.adjusted', 'Lançamento registrado.'))
      setAdjust(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const doRedeem = async () => {
    if (!redeem || !propertyId || !memberId) return
    setBusy('redeem')
    try {
      const { error } = await supabase.rpc('loyalty_redeem', {
        p_property_id: propertyId, p_member_id: memberId, p_reward_id: redeem.rewardId, p_notes: redeem.notes || null, p_reservation_id: null,
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('loyalty.redeemed', 'Resgate registrado. Entregue na próxima oportunidade.'))
      setRedeem(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const setRedemption = async (id: string, status: 'fulfilled' | 'cancelled', points: number) => {
    if (!propertyId) return
    if (status === 'cancelled') {
      const ok = await confirm({
        title: tt('loyalty.cancelRedemption', 'Cancelar resgate?'),
        description: `${fmtInt(points)} ${tt('loyalty.pointsBack', 'pontos voltam ao saldo de')} ${firstName}.`,
        confirmLabel: tt('loyalty.cancelAndRefund', 'Cancelar e estornar'),
        variant: 'danger',
      })
      if (!ok) return
    }
    setBusy(id)
    try {
      const { error } = await supabase.rpc('loyalty_redemption_set_status', {
        p_property_id: propertyId, p_redemption_id: id, p_status: status, p_reason: status === 'cancelled' ? 'Cancelado pela equipe' : null,
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(status === 'fulfilled' ? tt('loyalty.delivered', 'Resgate entregue.') : tt('loyalty.refunded', 'Resgate cancelado e estornado.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const accrue = async (reservationId: string) => {
    if (!propertyId) return
    setBusy(reservationId)
    try {
      const { data, error } = await supabase.rpc('loyalty_accrue_reservation', { p_property_id: propertyId, p_reservation_id: reservationId })
      if (error) return void toast.error(rpcMessage(error))
      const res = data as { ok: boolean; points?: number; skipped?: string }
      if (res.ok) toast.success(`${fmtInt(res.points)} ${tt('loyalty.pointsCredited', 'pontos creditados.')}`)
      else toast(tt(`loyalty.skip.${res.skipped}`, 'Esta estadia não gera pontos.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const saveTier = async () => {
    if (!tierEdit || !propertyId || !memberId) return
    setBusy('tier')
    try {
      const { error } = await supabase.rpc('loyalty_member_set_tier', {
        p_property_id: propertyId, p_member_id: memberId, p_tier_id: tierEdit.tierId, p_locked: tierEdit.locked,
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tierEdit.locked ? tt('loyalty.tierLocked', 'Nível fixado manualmente.') : tt('loyalty.tierAuto', 'Nível volta a seguir os pontos.'))
      setTierEdit(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const selectedReward = d?.rewards.find((r) => r.id === redeem?.rewardId)

  return (
    <>
      <Header title={tt('nav.loyalty', 'Fidelidade')} />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Link href="/manager/loyalty" className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> {tt('loyalty.backToProgram', 'Programa')}
        </Link>

        {loading ? (
          <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
            <div className="h-72 rounded-[20px] skeleton-shimmer" />
            <div className="h-72 rounded-[20px] skeleton-shimmer" />
          </div>
        ) : !d ? (
          <div className="card-luxury">
            <EmptyState title={tt('loyalty.memberMissing', 'Membro não encontrado.')} action={<Link href="/manager/loyalty" className="cc-btn-secondary">{tt('loyalty.backToProgram', 'Programa')}</Link>} />
          </div>
        ) : (
          <>
            <Reveal>
              <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
                <div>
                  <p className="kicker mb-2">{d.program.name} · {d.member.member_number}</p>
                  <h1 className="font-display text-[32px] md:text-[42px] leading-none tracking-[-0.025em] text-ink-700">{d.guest.full_name}</h1>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {tier ? <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-medium', TIER_TONE[tier.code])}>{tier.name}</span> : null}
                    {d.member.tier_locked ? <span className="cc-badge-meta inline-flex items-center gap-1"><Lock size={10} strokeWidth={1.5} />{tt('loyalty.manualTier', 'nível manual')}</span> : null}
                    {!active ? <span className="cc-badge-passive">{tt('loyalty.closed', 'encerrado')}</span> : null}
                    <span className="mono-label">
                      {ENROLLED_VIA_LABEL[d.member.enrolled_via] ?? d.member.enrolled_via} · {tt('loyalty.since', 'desde')} {fmtDate(d.member.enrolled_at)}
                    </span>
                  </div>
                </div>
                {active ? (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setAdjust({ sign: 1, points: '', reason: '' })} className="cc-btn-secondary">
                      <Plus size={14} strokeWidth={1.5} /> {tt('loyalty.post', 'Lançar pontos')}
                    </button>
                    <button type="button" onClick={() => setTierEdit({ tierId: d.member.tier_id ?? d.tiers[0]?.id ?? '', locked: d.member.tier_locked })} className="cc-btn-ghost">
                      <Lock size={14} strokeWidth={1.5} /> {tt('loyalty.changeTier', 'Nível')}
                    </button>
                    <button type="button" onClick={() => setRedeem({ rewardId: '', notes: '' })} className="cc-btn-primary">
                      <Gift size={14} strokeWidth={1.5} /> {tt('loyalty.redeem', 'Resgatar')}
                    </button>
                  </div>
                ) : null}
              </div>
            </Reveal>

            <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
              <div className="space-y-6 min-w-0">
                {/* Saldo e progresso */}
                <section className="card-luxury p-5 md:p-6">
                  <div className="grid gap-6 sm:grid-cols-3">
                    <div className="sm:col-span-1">
                      <p className="kicker">{tt('loyalty.balance', 'Saldo')}</p>
                      <p className="font-display text-[44px] leading-none text-ink-700 mt-2 tabular-nums"><CountUp value={d.member.points_balance} /></p>
                      <p className="mono-label mt-2">≈ {fmtBRL(d.member.liability_brl)}</p>
                    </div>
                    <div className="sm:col-span-2 space-y-4">
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <p className="mono-label">{tt('loyalty.lifetime', 'Acumulado na vida')}</p>
                          <p className="font-display text-2xl text-ink-700 mt-1 tabular-nums">{fmtInt(d.member.lifetime_points)}</p>
                        </div>
                        <div>
                          <p className="mono-label">{tt('loyalty.qualifying', 'Pontos de estadia · 12 meses')}</p>
                          <p className="font-display text-2xl text-ink-700 mt-1 tabular-nums">{fmtInt(d.member.qualifying_points)}</p>
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-xs text-ink-400 mb-1.5">
                          <span>{tier?.name ?? '—'}</span>
                          <span>{nextTier ? `${fmtInt(nextTier.min_points - d.member.qualifying_points)} ${tt('loyalty.toTier', 'para')} ${nextTier.name}` : tt('loyalty.topTier', 'nível máximo')}</span>
                        </div>
                        <div className="h-2 rounded-full bg-ink-100 dark:bg-white/10 overflow-hidden" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                          <div className="h-full rounded-full bg-sage-500 transition-all duration-domus-base ease-domus" style={{ width: `${progress}%` }} />
                        </div>
                      </div>
                    </div>
                  </div>
                  {d.expiring.length ? (
                    <div className="mt-5 pt-4 border-t border-bone-300/60 dark:border-white/10 flex flex-wrap gap-x-5 gap-y-2 items-center">
                      <span className="flex items-center gap-1.5 kicker !text-[10px]"><Hourglass size={12} strokeWidth={1.5} />{tt('loyalty.validity', 'Validade')}</span>
                      {d.expiring.slice(0, 4).map((e) => (
                        <span key={e.expires_at} className="text-xs text-ink-500"><span className="font-mono tabular-nums">{fmtInt(e.points)}</span> {tt('loyalty.until', 'até')} {fmtDate(e.expires_at)}</span>
                      ))}
                    </div>
                  ) : null}
                </section>

                {/* Estadias sem pontos */}
                {active && d.unaccrued_stays.length ? (
                  <section className="glass-subtle p-4 space-y-3">
                    <p className="kicker">{tt('loyalty.unaccrued', 'Estadias sem pontos')}</p>
                    <ul className="space-y-2">
                      {d.unaccrued_stays.map((s) => (
                        <li key={s.reservation_id} className="flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-ink-700">{s.confirmation_code} · {s.nights} {s.nights > 1 ? tt('loyalty.nights', 'noites') : tt('loyalty.night', 'noite')}</p>
                            <p className="mono-label">{fmtDate(s.check_in_date)} → {fmtDate(s.check_out_date)} · {fmtBRL(s.total_amount)}</p>
                          </div>
                          <button type="button" onClick={() => accrue(s.reservation_id)} disabled={busy === s.reservation_id} className="cc-btn-secondary !py-1.5 !text-xs">
                            {busy === s.reservation_id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <Sparkles size={12} strokeWidth={1.5} />}
                            {tt('loyalty.credit', 'Creditar')} ~{fmtInt(s.estimated_points)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {/* Extrato */}
                <section className="card-luxury p-0 overflow-hidden">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 border-b border-bone-300/60 dark:border-white/10">
                    <p className="kicker">{tt('loyalty.statement', 'Extrato')} · {d.ledger.length}</p>
                    <div className="flex gap-1 flex-wrap sm:ml-auto">
                      {(['all', 'earn', 'bonus', 'adjust', 'redeem', 'expire'] as const).map((k) => (
                        <button key={k} type="button" onClick={() => setKindFilter(k)}
                          className={cn('rounded-full px-2.5 py-1 text-[11px] transition', kindFilter === k ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                          {k === 'all' ? tt('common.all', 'Todos') : LEDGER_LABEL[k]}
                        </button>
                      ))}
                    </div>
                  </div>
                  {ledger.length === 0 ? (
                    <EmptyState title={tt('loyalty.noEntries', 'Sem lançamentos neste filtro.')} />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left">
                            <th className="mono-label font-normal px-4 py-2">{tt('loyalty.date', 'Data')}</th>
                            <th className="mono-label font-normal px-4 py-2">{tt('loyalty.entry', 'Lançamento')}</th>
                            <th className="mono-label font-normal px-4 py-2 text-right">{tt('loyalty.points', 'Pontos')}</th>
                            <th className="mono-label font-normal px-4 py-2 text-right hidden sm:table-cell">{tt('loyalty.balanceAfter', 'Saldo')}</th>
                            <th className="mono-label font-normal px-4 py-2 hidden md:table-cell">{tt('loyalty.validity', 'Validade')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-bone-300/50 dark:divide-white/5">
                          {ledger.map((l) => (
                            <tr key={l.id}>
                              <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-ink-400">{fmtDateTime(l.created_at)}</td>
                              <td className="px-4 py-3 min-w-[220px]">
                                <span className="mono-label mr-2">{LEDGER_LABEL[l.kind]}</span>
                                <span className="text-ink-700">{l.reason}</span>
                                {l.created_by_name ? <span className="block text-[11px] text-ink-400 mt-0.5">{tt('loyalty.by', 'por')} {l.created_by_name.split(' ')[0]}</span> : null}
                              </td>
                              <td className={cn('px-4 py-3 text-right font-mono tabular-nums', l.points > 0 ? 'text-sage-600 dark:text-sage-300' : 'text-ink-500')}>
                                {l.points > 0 ? '+' : ''}{fmtInt(l.points)}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-500 hidden sm:table-cell">{fmtInt(l.balance_after)}</td>
                              <td className="px-4 py-3 text-xs text-ink-400 hidden md:table-cell whitespace-nowrap">
                                {l.expires_at ? (l.points_remaining > 0 ? `${fmtInt(l.points_remaining)} ${tt('loyalty.until', 'até')} ${fmtDate(l.expires_at)}` : tt('loyalty.used', 'consumido')) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Resgates */}
                <section className="card-luxury p-5 space-y-3">
                  <p className="kicker">{tt('loyalty.redemptions', 'Resgates')} · {d.redemptions.length}</p>
                  {d.redemptions.length === 0 ? (
                    <p className="text-sm text-ink-400">{tt('loyalty.noRedemptions', 'Nenhum resgate ainda.')}</p>
                  ) : (
                    <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                      {d.redemptions.map((r) => (
                        <li key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-ink-700">{r.reward_name}</p>
                            <p className="mono-label mt-0.5">
                              {fmtInt(r.points)} pts · {fmtDateTime(r.created_at)} ·{' '}
                              {r.status === 'requested' ? tt('loyalty.toDeliver', 'a entregar') : r.status === 'fulfilled' ? `${tt('loyalty.deliveredOn', 'entregue em')} ${fmtDate(r.fulfilled_at)}` : tt('loyalty.cancelled', 'cancelado')}
                            </p>
                            {r.notes || r.cancel_reason ? <p className="text-xs text-ink-400 mt-1">{r.cancel_reason ?? r.notes}</p> : null}
                          </div>
                          {r.status === 'requested' ? (
                            <div className="flex gap-2">
                              <button type="button" onClick={() => setRedemption(r.id, 'fulfilled', r.points)} disabled={busy === r.id} className="cc-btn-secondary !py-1.5 !text-xs">
                                <Check size={12} strokeWidth={1.5} /> {tt('loyalty.deliver', 'Entregue')}
                              </button>
                              <button type="button" onClick={() => setRedemption(r.id, 'cancelled', r.points)} disabled={busy === r.id} className="cc-btn-ghost !py-1.5 !text-xs">
                                <X size={12} strokeWidth={1.5} /> {tt('common.cancel', 'Cancelar')}
                              </button>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <aside className="space-y-6">
                {tier ? (
                  <section className="card-luxury p-5 space-y-3">
                    <p className="kicker">{tt('loyalty.benefits', 'Benefícios')} · {tier.name}</p>
                    <ul className="space-y-1.5 text-[13px] text-ink-500">
                      {tier.benefits.map((b) => <li key={b} className="flex gap-2"><Check size={13} strokeWidth={1.5} className="mt-0.5 text-sage-500 shrink-0" />{b}</li>)}
                    </ul>
                    <p className="mono-label">×{Number(tier.multiplier).toLocaleString('pt-BR')} {tt('loyalty.onStays', 'nas estadias')}</p>
                  </section>
                ) : null}
                <GuestCrmPanel guestId={d.guest.id} hideLoyaltyLink />
              </aside>
            </div>
          </>
        )}
      </main>

      {/* Lançar */}
      <Modal
        open={!!adjust}
        onClose={() => setAdjust(null)}
        title={tt('loyalty.post', 'Lançar pontos')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjust(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={doAdjust} disabled={busy === 'adjust' || !adjust?.points || (adjust?.reason.trim().length ?? 0) < 5} className="cc-btn-primary">
              {busy === 'adjust' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('loyalty.confirmPost', 'Lançar')}
            </button>
          </div>
        }
      >
        {adjust ? (
          <div className="space-y-4">
            <div className="flex gap-2" role="radiogroup" aria-label={tt('loyalty.direction', 'Tipo')}>
              {([1, -1] as const).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={adjust.sign === s} onClick={() => setAdjust({ ...adjust, sign: s })}
                  className={cn('flex-1 rounded-full px-4 py-2 text-sm transition inline-flex items-center justify-center gap-1.5', adjust.sign === s ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                  {s === 1 ? <Plus size={13} strokeWidth={1.5} /> : <Minus size={13} strokeWidth={1.5} />}
                  {s === 1 ? tt('loyalty.credit', 'Creditar') : tt('loyalty.debit', 'Debitar')}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="adj-pts">{tt('loyalty.points', 'Pontos')}</label>
              <input id="adj-pts" type="number" min={1} className="input" value={adjust.points} onChange={(e) => setAdjust({ ...adjust, points: e.target.value })} autoFocus />
              {adjust.sign === -1 ? <p className="text-[11px] text-ink-400">{tt('loyalty.balanceNow', 'Saldo atual')}: {fmtInt(d?.member.points_balance)}</p> : null}
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="adj-reason">{tt('loyalty.reason', 'Motivo')}</label>
              <textarea id="adj-reason" rows={3} className="input" placeholder={tt('loyalty.reasonHint', 'Ex.: cortesia por falha no ar-condicionado do 204')}
                value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} />
              <p className="text-[11px] text-ink-400">{tt('loyalty.reasonNote', 'Fica no extrato e na auditoria.')}</p>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Resgatar */}
      <Modal
        open={!!redeem}
        onClose={() => setRedeem(null)}
        title={tt('loyalty.redeem', 'Resgatar')}
        size="lg"
        footer={
          <div className="flex items-center justify-between gap-2">
            <span className="mono-label">{tt('loyalty.balance', 'Saldo')} · {fmtInt(d?.member.points_balance)} pts</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setRedeem(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
              <button type="button" onClick={doRedeem}
                disabled={busy === 'redeem' || !selectedReward || !selectedReward.affordable || !selectedReward.tier_ok || !selectedReward.in_stock}
                className="cc-btn-primary">
                {busy === 'redeem' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
                {tt('loyalty.confirmRedeem', 'Confirmar resgate')}
              </button>
            </div>
          </div>
        }
      >
        {redeem && d ? (
          <div className="space-y-4">
            {d.rewards.length === 0 ? (
              <p className="text-sm text-ink-400">{tt('loyalty.noRewards', 'Catálogo vazio.')}</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={tt('loyalty.rewards', 'Recompensas')}>
                {d.rewards.map((r) => {
                  const ok = r.affordable && r.tier_ok && r.in_stock
                  const why = !r.in_stock ? tt('loyalty.noStock', 'sem estoque') : !r.tier_ok ? tt('loyalty.needsTier', 'exige nível maior') : !r.affordable ? `${tt('loyalty.missing', 'faltam')} ${fmtInt(r.points_cost - d.member.points_balance)}` : null
                  return (
                    <li key={r.id}>
                      <button type="button" role="radio" aria-checked={redeem.rewardId === r.id} disabled={!ok}
                        onClick={() => setRedeem({ ...redeem, rewardId: r.id })}
                        className={cn('w-full text-left rounded-[14px] border px-3 py-2.5 transition duration-domus-fast ease-domus',
                          redeem.rewardId === r.id ? 'border-sage-500 bg-sage-50 dark:bg-sage-600/20' : 'border-bone-300 dark:border-white/10 hover:border-ink-200',
                          !ok && 'opacity-50 cursor-not-allowed')}>
                        <p className="mono-label">{REWARD_CATEGORY_LABEL[r.category]}</p>
                        <p className="text-sm text-ink-700 mt-0.5">{r.name}</p>
                        <p className="text-xs text-ink-500 mt-1 font-mono tabular-nums">{fmtInt(r.points_cost)} pts{why ? ` · ${why}` : ''}</p>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="rd-notes">{tt('loyalty.redeemNotes', 'Observação para a equipe')}</label>
              <input id="rd-notes" className="input" value={redeem.notes} onChange={(e) => setRedeem({ ...redeem, notes: e.target.value })} placeholder={tt('loyalty.redeemNotesHint', 'Ex.: para a estadia de dezembro')} />
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Nível manual */}
      <Modal
        open={!!tierEdit}
        onClose={() => setTierEdit(null)}
        title={tt('loyalty.changeTier', 'Nível')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTierEdit(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={saveTier} disabled={busy === 'tier'} className="cc-btn-primary">
              {busy === 'tier' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('common.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {tierEdit && d ? (
          <div className="space-y-4">
            <label className="flex items-start gap-2 text-sm text-ink-600">
              <input type="checkbox" className="mt-1" checked={tierEdit.locked} onChange={(e) => setTierEdit({ ...tierEdit, locked: e.target.checked })} />
              <span>
                {tt('loyalty.lockTier', 'Fixar nível manualmente')}
                <span className="block text-xs text-ink-400">{tt('loyalty.lockTierHint', 'Desmarcado, o nível segue os pontos de estadia dos últimos 12 meses.')}</span>
              </span>
            </label>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="tier-sel">{tt('loyalty.tier', 'Nível')}</label>
              <select id="tier-sel" className="input" disabled={!tierEdit.locked} value={tierEdit.tierId} onChange={(e) => setTierEdit({ ...tierEdit, tierId: e.target.value })}>
                {d.tiers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          </div>
        ) : null}
      </Modal>
      <ConfirmHost />
    </>
  )
}
