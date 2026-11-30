'use client'

/**
 * /manager/loyalty — programa de fidelidade do hotel.
 *
 * Visão do programa (KPIs, níveis editáveis), membros com filtro por nível,
 * catálogo de recompensas, resgates pendentes, atividade recente e regras
 * do programa. Backend: migration 112 (loyalty_overview, loyalty_members_list,
 * loyalty_rewards_list, loyalty_*_save, loyalty_enroll, loyalty_expire_points).
 * Detalhe do membro (extrato, lançar, resgatar): /manager/loyalty/[memberId].
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Award, CalendarClock, ChevronRight, Gift, Hourglass, Loader2, Pencil, Plus, Search,
  Settings2, Sparkles, TrendingUp, UserPlus, Users, Wallet, X, Check,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import {
  ENROLLED_VIA_LABEL, LEDGER_LABEL, REWARD_CATEGORY_LABEL, TIER_LABEL, TIER_TONE,
  fmtBRL, fmtDate, fmtDateTime, fmtInt, rpcMessage,
  type LedgerKind, type RewardCategory, type TierCode,
} from '@/lib/crm/labels'

type Program = {
  id: string
  name: string
  currency_name: string
  points_per_brl: number
  point_value_brl: number
  expiry_months: number
  welcome_bonus: number
  auto_enroll: boolean
  active: boolean
  terms_url: string | null
  launched_at: string
}

type Tier = {
  id: string
  code: TierCode
  name: string
  position: number
  min_points: number
  multiplier: number
  benefits: string[]
  members: number
}

type Kpis = {
  members: number
  new_30d: number
  active_12m: number
  points_outstanding: number
  liability_brl: number
  issued_30d: number
  redeemed_30d: number
  expiring_90d: number
  expired_pending: number
  redemptions_open: number
  redemption_rate: number
}

type Activity = {
  id: string
  kind: LedgerKind
  points: number
  reason: string | null
  created_at: string
  member_id: string
  member_number: string
  full_name: string
}

type OpenRedemption = {
  id: string
  reward_name: string
  points: number
  created_at: string
  notes: string | null
  member_id: string
  member_number: string
  full_name: string
}

type Overview = {
  program: Program | null
  tiers: Tier[]
  kpis: Kpis
  recent: Activity[]
  open_redemptions: OpenRedemption[]
}

type Member = {
  id: string
  member_number: string
  guest_id: string
  full_name: string
  email: string | null
  status: string
  tier_code: TierCode | null
  tier_name: string | null
  tier_locked: boolean
  points_balance: number
  lifetime_points: number
  qualifying_points: number
  enrolled_at: string
  enrolled_via: string
  last_activity_at: string | null
  next_tier_name: string | null
  points_to_next: number | null
}

type Reward = {
  id: string
  name: string
  description: string | null
  category: RewardCategory
  points_cost: number
  min_tier_code: TierCode | null
  stock: number | null
  active: boolean
  redemptions: number
}

type Candidate = { id: string; full_name: string; email: string | null; phone: string | null; stays: number }

type Tab = 'members' | 'catalog' | 'activity' | 'program'

const EMPTY_REWARD = { id: '', name: '', description: '', category: 'experience' as RewardCategory, points_cost: '', min_tier_code: '', stock: '', active: true }

export default function LoyaltyPage() {
  const { tt } = useTheme()
  const router = useRouter()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [rewards, setRewards] = useState<Reward[]>([])
  const [tab, setTab] = useState<Tab>('members')
  const [tierFilter, setTierFilter] = useState<'all' | TierCode>('all')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  // Modais
  const [tierForm, setTierForm] = useState<{ id: string; name: string; min_points: string; multiplier: string; benefits: string; position: number } | null>(null)
  const [rewardForm, setRewardForm] = useState<typeof EMPTY_REWARD | null>(null)
  const [enrollOpen, setEnrollOpen] = useState(false)
  const [candQuery, setCandQuery] = useState('')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [candLoading, setCandLoading] = useState(false)
  const [programForm, setProgramForm] = useState<Record<string, string | boolean> | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [o, m, r] = await Promise.all([
        supabase.rpc('loyalty_overview', { p_property_id: propertyId }),
        supabase.rpc('loyalty_members_list', { p_property_id: propertyId, p_tier_code: null, p_query: null }),
        supabase.rpc('loyalty_rewards_list', { p_property_id: propertyId }),
      ])
      if (!o.error && o.data) setOverview(o.data as Overview)
      if (!m.error && Array.isArray(m.data)) setMembers(m.data as Member[])
      if (!r.error && Array.isArray(r.data)) setRewards(r.data as Reward[])
      if (o.error) toast.error(rpcMessage(o.error, 'Não foi possível carregar o programa.'))
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  // Ctrl/Cmd+N inscreve hóspede (preparação desktop).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && overview?.program) {
        e.preventDefault()
        setEnrollOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overview?.program])

  // Busca de candidatos com debounce.
  useEffect(() => {
    if (!enrollOpen || !propertyId) return
    const h = setTimeout(async () => {
      setCandLoading(true)
      try {
        const { data, error } = await supabase.rpc('loyalty_enroll_candidates', { p_property_id: propertyId, p_query: candQuery || null })
        if (!error && Array.isArray(data)) setCandidates(data as Candidate[])
      } finally {
        setCandLoading(false)
      }
    }, 250)
    return () => clearTimeout(h)
  }, [enrollOpen, candQuery, propertyId])

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return members.filter((m) =>
      (tierFilter === 'all' || m.tier_code === tierFilter) &&
      (!q || m.full_name.toLowerCase().includes(q) || (m.email ?? '').toLowerCase().includes(q) || m.member_number.toLowerCase().includes(q)),
    )
  }, [members, tierFilter, query])

  const program = overview?.program ?? null
  const kpis = overview?.kpis
  const tiers = overview?.tiers ?? []
  const tierName = (code: TierCode | null) => (code ? tiers.find((t) => t.code === code)?.name ?? TIER_LABEL[code] : '—')

  // ── Ações ─────────────────────────────────────────────────────────
  const createProgram = async () => {
    if (!propertyId) return
    setBusy('create')
    try {
      const { error } = await supabase.rpc('loyalty_program_save', {
        p_property_id: propertyId,
        p_settings: { name: `Clube ${currentProperty?.name ?? ''}`.trim(), welcome_bonus: 250 },
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('loyalty.created', 'Programa criado.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const saveTier = async () => {
    if (!tierForm || !propertyId) return
    setBusy('tier')
    try {
      const { error } = await supabase.rpc('loyalty_tier_save', {
        p_property_id: propertyId,
        p_tier_id: tierForm.id,
        p_name: tierForm.name,
        p_min_points: Number(tierForm.min_points || 0),
        p_multiplier: Number(tierForm.multiplier || 1),
        p_benefits: tierForm.benefits.split('\n').map((b) => b.trim()).filter(Boolean),
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('loyalty.tierSaved', 'Nível salvo. Membros recalculados.'))
      setTierForm(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const saveReward = async () => {
    if (!rewardForm || !propertyId) return
    setBusy('reward')
    try {
      const { error } = await supabase.rpc('loyalty_reward_save', {
        p_property_id: propertyId,
        p_reward: {
          id: rewardForm.id || null,
          name: rewardForm.name,
          description: rewardForm.description,
          category: rewardForm.category,
          points_cost: Number(rewardForm.points_cost || 0),
          min_tier_code: rewardForm.min_tier_code || null,
          stock: rewardForm.stock === '' ? null : String(Number(rewardForm.stock)),
          active: rewardForm.active,
        },
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('loyalty.rewardSaved', 'Recompensa salva.'))
      setRewardForm(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const enroll = async (c: Candidate) => {
    if (!propertyId) return
    setBusy(`enroll-${c.id}`)
    try {
      const { data, error } = await supabase.rpc('loyalty_enroll', { p_property_id: propertyId, p_guest_id: c.id })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(`${c.full_name.split(' ')[0]} ${tt('loyalty.enrolled', 'agora é membro.')}`)
      setEnrollOpen(false)
      const memberId = (data as { member_id?: string } | null)?.member_id
      if (memberId) router.push(`/manager/loyalty/${memberId}`)
      else await load()
    } finally {
      setBusy(null)
    }
  }

  const setRedemption = async (r: OpenRedemption, status: 'fulfilled' | 'cancelled') => {
    if (!propertyId) return
    if (status === 'cancelled') {
      const ok = await confirm({
        title: tt('loyalty.cancelRedemption', 'Cancelar resgate?'),
        description: `${fmtInt(r.points)} ${tt('loyalty.pointsBack', 'pontos voltam ao saldo de')} ${r.full_name.split(' ')[0]}.`,
        confirmLabel: tt('loyalty.cancelAndRefund', 'Cancelar e estornar'),
        variant: 'danger',
      })
      if (!ok) return
    }
    setBusy(`red-${r.id}`)
    try {
      const { error } = await supabase.rpc('loyalty_redemption_set_status', {
        p_property_id: propertyId, p_redemption_id: r.id, p_status: status, p_reason: status === 'cancelled' ? 'Cancelado pela equipe' : null,
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(status === 'fulfilled' ? tt('loyalty.delivered', 'Resgate entregue.') : tt('loyalty.refunded', 'Resgate cancelado e estornado.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const saveProgram = async () => {
    if (!programForm || !propertyId) return
    setBusy('program')
    try {
      const { error } = await supabase.rpc('loyalty_program_save', {
        p_property_id: propertyId,
        p_settings: {
          name: programForm.name,
          currency_name: programForm.currency_name,
          points_per_brl: Number(programForm.points_per_brl),
          point_value_brl: Number(programForm.point_value_brl),
          expiry_months: Number(programForm.expiry_months),
          welcome_bonus: Number(programForm.welcome_bonus),
          auto_enroll: programForm.auto_enroll,
          active: programForm.active,
          terms_url: programForm.terms_url,
        },
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('loyalty.programSaved', 'Regras salvas.'))
      setProgramForm(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const expireNow = async () => {
    if (!propertyId) return
    setBusy('expire')
    try {
      const { data, error } = await supabase.rpc('loyalty_expire_points', { p_property_id: propertyId })
      if (error) return void toast.error(rpcMessage(error))
      const res = data as { entries: number; points: number }
      toast.success(res.entries
        ? `${fmtInt(res.points)} ${tt('loyalty.pointsExpired', 'pontos expirados em')} ${res.entries} ${tt('loyalty.entries', 'lançamentos.')}`
        : tt('loyalty.nothingToExpire', 'Nada a expirar hoje. Níveis recalculados.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const openProgramForm = () => {
    if (!program) return
    setProgramForm({
      name: program.name,
      currency_name: program.currency_name,
      points_per_brl: String(program.points_per_brl),
      point_value_brl: String(program.point_value_brl),
      expiry_months: String(program.expiry_months),
      welcome_bonus: String(program.welcome_bonus),
      auto_enroll: program.auto_enroll,
      active: program.active,
      terms_url: program.terms_url ?? '',
    })
  }

  // ── Render ────────────────────────────────────────────────────────
  const tabs: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'members', label: tt('loyalty.tabMembers', 'Membros'), icon: <Users size={14} strokeWidth={1.5} /> },
    { key: 'catalog', label: tt('loyalty.tabCatalog', 'Catálogo'), icon: <Gift size={14} strokeWidth={1.5} /> },
    { key: 'activity', label: tt('loyalty.tabActivity', 'Atividade'), icon: <TrendingUp size={14} strokeWidth={1.5} /> },
    { key: 'program', label: tt('loyalty.tabProgram', 'Regras'), icon: <Settings2 size={14} strokeWidth={1.5} /> },
  ]

  return (
    <>
      <Header title={tt('nav.loyalty', 'Fidelidade')} />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="kicker mb-2">{tt('loyalty.kicker', 'Fidelidade')}</p>
              <h1 className="font-display text-[34px] md:text-[44px] leading-none tracking-[-0.025em] text-ink-700">
                {program?.name ?? tt('loyalty.title', 'Programa de fidelidade')}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {program
                  ? `${fmtInt(program.points_per_brl)} ${program.currency_name} ${tt('loyalty.perReal', 'por real gasto, creditados no check-out. Validade de')} ${program.expiry_months} ${tt('loyalty.months', 'meses')}.`
                  : tt('loyalty.subtitleEmpty', 'Pontos por estadia, níveis com benefícios e recompensas resgatáveis.')}
              </p>
            </div>
            {program ? (
              <div className="flex items-center gap-2">
                <span className={cn('glass-subtle px-4 py-3 flex items-center gap-3')}>
                  <span className={cn('h-2 w-2 rounded-full', program.active ? 'status-dot-green' : 'bg-ink-200')} aria-hidden />
                  <span className="mono-label">{program.active ? tt('loyalty.active', 'Ativo') : tt('loyalty.paused', 'Pausado')}</span>
                </span>
                <button type="button" onClick={() => setEnrollOpen(true)} className="cc-btn-primary">
                  <UserPlus size={15} strokeWidth={1.5} />
                  {tt('loyalty.enroll', 'Inscrever hóspede')}
                </button>
              </div>
            ) : null}
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-4">
            <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <div className="h-64 rounded-[20px] skeleton-shimmer" />
          </div>
        ) : !program ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Award size={24} strokeWidth={1.5} />}
              title={tt('loyalty.emptyTitle', 'O hotel ainda não tem programa.')}
              description={tt('loyalty.emptyDesc', 'Crie com Prata, Ouro e Platina. Nomes, limiares e benefícios são editáveis depois.')}
              action={
                <button type="button" onClick={createProgram} disabled={busy === 'create'} className="cc-btn-primary">
                  {busy === 'create' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Sparkles size={14} strokeWidth={1.5} />}
                  {tt('loyalty.createProgram', 'Criar programa')}
                </button>
              }
            />
          </div>
        ) : (
          <>
            {/* KPIs */}
            <Reveal delay={0.05}>
              <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                <KpiTile icon={<Users size={16} strokeWidth={1.5} />} label={tt('loyalty.kpiMembers', 'Membros ativos')} value={kpis?.members ?? 0}
                  meta={`+${fmtInt(kpis?.new_30d)} ${tt('loyalty.in30d', 'em 30 dias')}`} />
                <KpiTile icon={<Award size={16} strokeWidth={1.5} />} label={tt('loyalty.kpiOutstanding', 'Pontos em circulação')} value={kpis?.points_outstanding ?? 0}
                  meta={`${fmtInt(kpis?.issued_30d)} ${tt('loyalty.issued30', 'emitidos em 30 dias')}`} />
                <KpiTile icon={<Wallet size={16} strokeWidth={1.5} />} label={tt('loyalty.kpiLiability', 'Passivo estimado')} value={kpis?.liability_brl ?? 0}
                  format={(n) => fmtBRL(n)} meta={`${tt('loyalty.pointWorth', 'ponto a')} ${Number(program.point_value_brl).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })}`} />
                <KpiTile icon={<Gift size={16} strokeWidth={1.5} />} label={tt('loyalty.kpiRedeemed', 'Resgatados em 30 dias')} value={kpis?.redeemed_30d ?? 0}
                  meta={`${tt('loyalty.redemptionRate', 'taxa de resgate')} ${Number(kpis?.redemption_rate ?? 0).toLocaleString('pt-BR')}%`} />
              </div>
            </Reveal>

            {(kpis?.expiring_90d ?? 0) > 0 || (kpis?.expired_pending ?? 0) > 0 ? (
              <div className="glass-subtle px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                <Hourglass size={16} strokeWidth={1.5} className="text-clay-500 shrink-0" />
                <p className="text-sm text-ink-600 flex-1">
                  {fmtInt(kpis?.expiring_90d)} {tt('loyalty.expiringSoon', 'pontos vencem nos próximos 90 dias.')}
                  {(kpis?.expired_pending ?? 0) > 0 ? ` ${fmtInt(kpis?.expired_pending)} ${tt('loyalty.expiredPending', 'já venceram e aguardam processamento.')}` : ''}
                </p>
                <Link href="/manager/segments" className="cc-btn-ghost !py-2 !text-xs">
                  {tt('loyalty.seeSegments', 'Ver segmentos')} <ChevronRight size={12} strokeWidth={1.5} />
                </Link>
              </div>
            ) : null}

            {/* Níveis */}
            <section className="space-y-3">
              <div className="flex items-end justify-between">
                <div>
                  <p className="kicker">{tt('loyalty.tiersKicker', 'Níveis')}</p>
                  <p className="text-xs text-ink-400 mt-1">{tt('loyalty.tiersHint', 'Pelos pontos de estadia dos últimos 12 meses.')}</p>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                {tiers.map((t) => (
                  <article key={t.id} className="card-luxury p-5 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium', TIER_TONE[t.code])}>{t.name}</span>
                        <p className="font-display text-[28px] leading-none text-ink-700 mt-3">
                          <CountUp value={t.members} />
                          <span className="text-sm text-ink-400 font-sans ml-1.5">{tt('loyalty.membersShort', 'membros')}</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTierForm({ id: t.id, name: t.name, min_points: String(t.min_points), multiplier: String(t.multiplier), benefits: t.benefits.join('\n'), position: t.position })}
                        className="cc-btn-ghost !p-2"
                        aria-label={`${tt('common.edit', 'Editar')} ${t.name}`}
                      >
                        <Pencil size={14} strokeWidth={1.5} />
                      </button>
                    </div>
                    <p className="mono-label">
                      {t.min_points === 0 ? tt('loyalty.fromEnrollment', 'desde a adesão') : `${tt('loyalty.from', 'a partir de')} ${fmtInt(t.min_points)} pts`} · ×{Number(t.multiplier).toLocaleString('pt-BR')}
                    </p>
                    <ul className="space-y-1.5 text-[13px] text-ink-500">
                      {t.benefits.map((b) => (
                        <li key={b} className="flex gap-2"><Check size={13} strokeWidth={1.5} className="mt-0.5 text-sage-500 shrink-0" />{b}</li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </section>

            {/* Abas */}
            <div className="flex gap-1 overflow-x-auto -mx-1 px-1" role="tablist">
              {tabs.map((tb) => (
                <button
                  key={tb.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === tb.key}
                  onClick={() => setTab(tb.key)}
                  className={cn(
                    'flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm transition duration-domus-fast ease-domus',
                    tab === tb.key ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  {tb.icon}{tb.label}
                  {tb.key === 'catalog' && (overview?.open_redemptions.length ?? 0) > 0 ? (
                    <span className="ml-1 rounded-full bg-clay-400 px-1.5 text-[10px] text-white">{overview?.open_redemptions.length}</span>
                  ) : null}
                </button>
              ))}
            </div>

            {tab === 'members' ? (
              <section className="card-luxury p-0 overflow-hidden">
                <div className="flex flex-col md:flex-row md:items-center gap-3 p-4 border-b border-bone-300/60 dark:border-white/10">
                  <div className="flex gap-1 flex-wrap">
                    {(['all', 'silver', 'gold', 'platinum'] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setTierFilter(code)}
                        className={cn('rounded-full px-3 py-1.5 text-xs transition', tierFilter === code ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}
                      >
                        {code === 'all' ? tt('common.all', 'Todos') : tierName(code)}
                        <span className="ml-1.5 text-ink-300">
                          {code === 'all' ? members.length : members.filter((m) => m.tier_code === code).length}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="relative md:ml-auto md:w-72">
                    <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={tt('loyalty.searchMembers', 'Nome, e-mail ou número')}
                      className="input !pl-9 !py-2 text-sm w-full"
                      aria-label={tt('loyalty.searchMembers', 'Nome, e-mail ou número')}
                    />
                  </div>
                </div>
                {filteredMembers.length === 0 ? (
                  <EmptyState title={tt('loyalty.noMembers', 'Ninguém neste filtro.')} meta={`${members.length} ${tt('loyalty.membersTotal', 'membros no total')}`} />
                ) : (
                  <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                    {filteredMembers.map((m) => (
                      <li key={m.id}>
                        <Link href={`/manager/loyalty/${m.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-bone-100/60 dark:hover:bg-white/5 transition duration-domus-fast ease-domus">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="text-sm text-ink-700 truncate">{m.full_name}</p>
                              {m.tier_code ? (
                                <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium', TIER_TONE[m.tier_code])}>{m.tier_name}</span>
                              ) : null}
                              {m.tier_locked ? <span className="cc-badge-meta">{tt('loyalty.manualTier', 'nível manual')}</span> : null}
                              {m.status !== 'active' ? <span className="cc-badge-passive">{m.status === 'closed' ? tt('loyalty.closed', 'encerrado') : m.status}</span> : null}
                            </div>
                            <p className="mono-label mt-0.5 truncate">
                              {m.member_number} · {ENROLLED_VIA_LABEL[m.enrolled_via] ?? m.enrolled_via} · {tt('loyalty.since', 'desde')} {fmtDate(m.enrolled_at)}
                            </p>
                          </div>
                          <div className="hidden sm:block text-right">
                            <p className="text-[11px] text-ink-400">
                              {m.next_tier_name && m.points_to_next !== null
                                ? `${fmtInt(m.points_to_next)} ${tt('loyalty.toTier', 'para')} ${m.next_tier_name}`
                                : tt('loyalty.topTier', 'nível máximo')}
                            </p>
                          </div>
                          <div className="text-right w-24">
                            <p className="font-display text-lg text-ink-700 leading-none tabular-nums">{fmtInt(m.points_balance)}</p>
                            <p className="mono-label mt-1">pts</p>
                          </div>
                          <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : null}

            {tab === 'catalog' ? (
              <section className="space-y-6">
                {(overview?.open_redemptions.length ?? 0) > 0 ? (
                  <div className="card-luxury p-5 space-y-3">
                    <p className="kicker">{tt('loyalty.pendingRedemptions', 'Resgates a entregar')}</p>
                    <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                      {overview?.open_redemptions.map((r) => (
                        <li key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-3 py-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-ink-700">{r.reward_name}</p>
                            <p className="mono-label mt-0.5">
                              <Link href={`/manager/loyalty/${r.member_id}`} className="hover:text-clay-500">{r.full_name}</Link> · {fmtInt(r.points)} pts · {fmtDateTime(r.created_at)}
                            </p>
                            {r.notes ? <p className="text-xs text-ink-400 mt-1">{r.notes}</p> : null}
                          </div>
                          <div className="flex gap-2">
                            <button type="button" onClick={() => setRedemption(r, 'fulfilled')} disabled={busy === `red-${r.id}`} className="cc-btn-secondary !py-2 !text-xs">
                              <Check size={13} strokeWidth={1.5} /> {tt('loyalty.deliver', 'Entregue')}
                            </button>
                            <button type="button" onClick={() => setRedemption(r, 'cancelled')} disabled={busy === `red-${r.id}`} className="cc-btn-ghost !py-2 !text-xs">
                              <X size={13} strokeWidth={1.5} /> {tt('common.cancel', 'Cancelar')}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="flex items-center justify-between">
                  <p className="kicker">{tt('loyalty.rewards', 'Recompensas')} · {rewards.filter((r) => r.active).length}</p>
                  <button type="button" onClick={() => setRewardForm({ ...EMPTY_REWARD })} className="cc-btn-secondary !py-2 !text-xs">
                    <Plus size={13} strokeWidth={1.5} /> {tt('loyalty.newReward', 'Nova recompensa')}
                  </button>
                </div>
                {rewards.length === 0 ? (
                  <div className="card-luxury"><EmptyState title={tt('loyalty.noRewards', 'Catálogo vazio.')} meta={tt('loyalty.noRewardsMeta', 'crie a primeira recompensa')} /></div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {rewards.map((r) => (
                      <article key={r.id} className={cn('card-luxury p-5 flex flex-col gap-3', !r.active && 'opacity-60')}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="mono-label">{REWARD_CATEGORY_LABEL[r.category] ?? r.category}</p>
                            <h3 className="font-display text-lg text-ink-700 leading-tight mt-1">{r.name}</h3>
                          </div>
                          <button
                            type="button"
                            onClick={() => setRewardForm({
                              id: r.id, name: r.name, description: r.description ?? '', category: r.category,
                              points_cost: String(r.points_cost), min_tier_code: r.min_tier_code ?? '',
                              stock: r.stock === null ? '' : String(r.stock), active: r.active,
                            })}
                            className="cc-btn-ghost !p-2"
                            aria-label={`${tt('common.edit', 'Editar')} ${r.name}`}
                          >
                            <Pencil size={14} strokeWidth={1.5} />
                          </button>
                        </div>
                        {r.description ? <p className="text-xs text-ink-400 leading-relaxed">{r.description}</p> : null}
                        <div className="mt-auto flex items-end justify-between">
                          <p className="font-display text-2xl text-ink-700 leading-none tabular-nums">{fmtInt(r.points_cost)}<span className="text-xs text-ink-400 font-sans ml-1">pts</span></p>
                          <div className="text-right space-y-1">
                            {r.min_tier_code ? <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px]', TIER_TONE[r.min_tier_code])}>{tierName(r.min_tier_code)}+</span> : null}
                            <p className="mono-label">
                              {r.stock === null ? tt('loyalty.unlimited', 'sem limite') : `${r.stock} ${tt('loyalty.inStock', 'em estoque')}`} · {r.redemptions} {tt('loyalty.redeemedCount', 'resgates')}
                            </p>
                          </div>
                        </div>
                        {!r.active ? <span className="cc-badge-passive self-start">{tt('loyalty.inactive', 'inativa')}</span> : null}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ) : null}

            {tab === 'activity' ? (
              <section className="card-luxury p-5">
                <p className="kicker mb-3">{tt('loyalty.recent', 'Últimos lançamentos')}</p>
                {(overview?.recent.length ?? 0) === 0 ? (
                  <EmptyState title={tt('loyalty.noActivity', 'Sem lançamentos ainda.')} />
                ) : (
                  <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                    {overview?.recent.map((a) => (
                      <li key={a.id} className="flex items-center gap-3 py-3">
                        <span className="mono-label w-20 shrink-0">{LEDGER_LABEL[a.kind]}</span>
                        <div className="flex-1 min-w-0">
                          <Link href={`/manager/loyalty/${a.member_id}`} className="text-sm text-ink-700 hover:text-clay-500 truncate block">{a.full_name}</Link>
                          <p className="text-xs text-ink-400 truncate">{a.reason}</p>
                        </div>
                        <span className="mono-label hidden sm:inline">{fmtDateTime(a.created_at)}</span>
                        <span className={cn('font-mono text-sm tabular-nums w-20 text-right', a.points > 0 ? 'text-sage-600 dark:text-sage-300' : 'text-ink-500')}>
                          {a.points > 0 ? '+' : ''}{fmtInt(a.points)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : null}

            {tab === 'program' ? (
              <section className="grid gap-4 md:grid-cols-2">
                <div className="card-luxury p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="kicker">{tt('loyalty.rules', 'Regras do programa')}</p>
                    <button type="button" onClick={openProgramForm} className="cc-btn-secondary !py-2 !text-xs">
                      <Pencil size={13} strokeWidth={1.5} /> {tt('common.edit', 'Editar')}
                    </button>
                  </div>
                  <dl className="grid grid-cols-2 gap-4 text-sm">
                    <Rule label={tt('loyalty.ruleEarn', 'Acúmulo')} value={`${Number(program.points_per_brl).toLocaleString('pt-BR')} pt / R$ 1`} />
                    <Rule label={tt('loyalty.ruleValue', 'Valor do ponto')} value={Number(program.point_value_brl).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })} />
                    <Rule label={tt('loyalty.ruleExpiry', 'Validade')} value={`${program.expiry_months} ${tt('loyalty.months', 'meses')}`} />
                    <Rule label={tt('loyalty.ruleWelcome', 'Boas-vindas')} value={`${fmtInt(program.welcome_bonus)} pts`} />
                    <Rule label={tt('loyalty.ruleAuto', 'Adesão no check-out')} value={program.auto_enroll ? tt('common.yes', 'Sim') : tt('common.no', 'Não')} />
                    <Rule label={tt('loyalty.ruleSince', 'No ar desde')} value={fmtDate(program.launched_at)} />
                  </dl>
                  <p className="text-xs text-ink-400 leading-relaxed">
                    {tt('loyalty.rulesNote', 'Pontos sobre o total da estadia sem impostos, multiplicados pelo nível. Crédito automático quando a reserva passa para check-out.')}
                  </p>
                </div>
                <div className="card-luxury p-5 space-y-4">
                  <p className="kicker">{tt('loyalty.expiryKicker', 'Expiração')}</p>
                  <div className="flex items-baseline gap-2">
                    <CalendarClock size={16} strokeWidth={1.5} className="text-ink-400" />
                    <p className="font-display text-3xl text-ink-700 leading-none"><CountUp value={kpis?.expiring_90d ?? 0} /></p>
                    <p className="text-sm text-ink-400">{tt('loyalty.expiring90', 'pontos vencem em 90 dias')}</p>
                  </div>
                  <p className="text-xs text-ink-400 leading-relaxed">
                    {tt('loyalty.expiryNote', 'Resgates consomem primeiro os pontos que vencem antes. O processamento expira créditos vencidos e recalcula níveis.')}
                  </p>
                  <button type="button" onClick={expireNow} disabled={busy === 'expire'} className="cc-btn-secondary">
                    {busy === 'expire' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Hourglass size={14} strokeWidth={1.5} />}
                    {tt('loyalty.processExpiry', 'Processar expirações')}
                  </button>
                </div>
              </section>
            ) : null}
          </>
        )}
      </main>

      {/* Nível */}
      <Modal
        open={!!tierForm}
        onClose={() => setTierForm(null)}
        title={tt('loyalty.editTier', 'Editar nível')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTierForm(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={saveTier} disabled={busy === 'tier'} className="cc-btn-primary">
              {busy === 'tier' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('common.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {tierForm ? (
          <div className="space-y-4">
            <Field label={tt('loyalty.tierName', 'Nome do nível')} id="tier-name">
              <input id="tier-name" className="input" value={tierForm.name} onChange={(e) => setTierForm({ ...tierForm, name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tt('loyalty.tierMin', 'Pontos em 12 meses')} id="tier-min">
                <input id="tier-min" type="number" min={0} className="input" disabled={tierForm.position === 1}
                  value={tierForm.min_points} onChange={(e) => setTierForm({ ...tierForm, min_points: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.tierMult', 'Multiplicador')} id="tier-mult">
                <input id="tier-mult" type="number" min={1} max={5} step={0.05} className="input"
                  value={tierForm.multiplier} onChange={(e) => setTierForm({ ...tierForm, multiplier: e.target.value })} />
              </Field>
            </div>
            <Field label={tt('loyalty.tierBenefits', 'Benefícios, um por linha')} id="tier-benefits">
              <textarea id="tier-benefits" rows={5} className="input" value={tierForm.benefits} onChange={(e) => setTierForm({ ...tierForm, benefits: e.target.value })} />
            </Field>
          </div>
        ) : null}
      </Modal>

      {/* Recompensa */}
      <Modal
        open={!!rewardForm}
        onClose={() => setRewardForm(null)}
        title={rewardForm?.id ? tt('loyalty.editReward', 'Editar recompensa') : tt('loyalty.newReward', 'Nova recompensa')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRewardForm(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={saveReward} disabled={busy === 'reward' || !rewardForm?.name || !rewardForm?.points_cost} className="cc-btn-primary">
              {busy === 'reward' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('common.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {rewardForm ? (
          <div className="space-y-4">
            <Field label={tt('loyalty.rewardName', 'Nome')} id="rw-name">
              <input id="rw-name" className="input" value={rewardForm.name} onChange={(e) => setRewardForm({ ...rewardForm, name: e.target.value })} />
            </Field>
            <Field label={tt('loyalty.rewardDesc', 'Descrição')} id="rw-desc">
              <textarea id="rw-desc" rows={2} className="input" value={rewardForm.description} onChange={(e) => setRewardForm({ ...rewardForm, description: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tt('loyalty.rewardCategory', 'Categoria')} id="rw-cat">
                <select id="rw-cat" className="input" value={rewardForm.category} onChange={(e) => setRewardForm({ ...rewardForm, category: e.target.value as RewardCategory })}>
                  {(Object.keys(REWARD_CATEGORY_LABEL) as RewardCategory[]).map((c) => <option key={c} value={c}>{REWARD_CATEGORY_LABEL[c]}</option>)}
                </select>
              </Field>
              <Field label={tt('loyalty.rewardCost', 'Custo em pontos')} id="rw-cost">
                <input id="rw-cost" type="number" min={1} className="input" value={rewardForm.points_cost} onChange={(e) => setRewardForm({ ...rewardForm, points_cost: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.rewardTier', 'Nível mínimo')} id="rw-tier">
                <select id="rw-tier" className="input" value={rewardForm.min_tier_code} onChange={(e) => setRewardForm({ ...rewardForm, min_tier_code: e.target.value })}>
                  <option value="">{tt('loyalty.anyTier', 'Qualquer nível')}</option>
                  {tiers.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                </select>
              </Field>
              <Field label={tt('loyalty.rewardStock', 'Estoque (vazio = sem limite)')} id="rw-stock">
                <input id="rw-stock" type="number" min={0} className="input" value={rewardForm.stock} onChange={(e) => setRewardForm({ ...rewardForm, stock: e.target.value })} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-600">
              <input type="checkbox" checked={rewardForm.active} onChange={(e) => setRewardForm({ ...rewardForm, active: e.target.checked })} />
              {tt('loyalty.rewardActive', 'Disponível para resgate')}
            </label>
          </div>
        ) : null}
      </Modal>

      {/* Inscrever */}
      <Modal open={enrollOpen} onClose={() => setEnrollOpen(false)} title={tt('loyalty.enroll', 'Inscrever hóspede')}>
        <div className="space-y-4">
          <div className="relative">
            <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
            <input
              autoFocus
              value={candQuery}
              onChange={(e) => setCandQuery(e.target.value)}
              placeholder={tt('loyalty.searchGuest', 'Nome, e-mail ou documento')}
              className="input !pl-9 w-full"
              aria-label={tt('loyalty.searchGuest', 'Nome, e-mail ou documento')}
            />
          </div>
          {candLoading ? (
            <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-12 rounded-[14px] skeleton-shimmer" />)}</div>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-ink-400 text-center py-6">{tt('loyalty.noCandidates', 'Todos os hóspedes encontrados já são membros.')}</p>
          ) : (
            <ul className="divide-y divide-bone-300/50 dark:divide-white/5 max-h-80 overflow-y-auto">
              {candidates.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-700 truncate">{c.full_name}</p>
                    <p className="mono-label truncate">{c.email ?? c.phone ?? '—'} · {c.stays} {tt('loyalty.stays', 'estadias')}</p>
                  </div>
                  <button type="button" onClick={() => enroll(c)} disabled={busy === `enroll-${c.id}`} className="cc-btn-secondary !py-1.5 !text-xs">
                    {busy === `enroll-${c.id}` ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <UserPlus size={12} strokeWidth={1.5} />}
                    {tt('loyalty.enrollShort', 'Inscrever')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {program && program.welcome_bonus > 0 ? (
            <p className="mono-label">{tt('loyalty.welcomeNote', 'bônus de boas-vindas')} · {fmtInt(program.welcome_bonus)} pts</p>
          ) : null}
        </div>
      </Modal>

      {/* Regras */}
      <Modal
        open={!!programForm}
        onClose={() => setProgramForm(null)}
        title={tt('loyalty.rules', 'Regras do programa')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setProgramForm(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={saveProgram} disabled={busy === 'program'} className="cc-btn-primary">
              {busy === 'program' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('common.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {programForm ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={tt('loyalty.programName', 'Nome do programa')} id="pg-name">
                <input id="pg-name" className="input" value={String(programForm.name)} onChange={(e) => setProgramForm({ ...programForm, name: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.currencyName', 'Nome da moeda')} id="pg-cur">
                <input id="pg-cur" className="input" value={String(programForm.currency_name)} onChange={(e) => setProgramForm({ ...programForm, currency_name: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.ptsPerBrl', 'Pontos por R$ 1')} id="pg-ppb">
                <input id="pg-ppb" type="number" min={0} step={0.1} className="input" value={String(programForm.points_per_brl)} onChange={(e) => setProgramForm({ ...programForm, points_per_brl: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.pointValue', 'Valor do ponto (R$)')} id="pg-val">
                <input id="pg-val" type="number" min={0} step={0.01} className="input" value={String(programForm.point_value_brl)} onChange={(e) => setProgramForm({ ...programForm, point_value_brl: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.expiryMonths', 'Validade (meses)')} id="pg-exp">
                <input id="pg-exp" type="number" min={1} max={120} className="input" value={String(programForm.expiry_months)} onChange={(e) => setProgramForm({ ...programForm, expiry_months: e.target.value })} />
              </Field>
              <Field label={tt('loyalty.welcomeBonus', 'Bônus de boas-vindas')} id="pg-wb">
                <input id="pg-wb" type="number" min={0} className="input" value={String(programForm.welcome_bonus)} onChange={(e) => setProgramForm({ ...programForm, welcome_bonus: e.target.value })} />
              </Field>
            </div>
            <Field label={tt('loyalty.termsUrl', 'Link dos termos do programa')} id="pg-terms">
              <input id="pg-terms" className="input" placeholder="https://" value={String(programForm.terms_url)} onChange={(e) => setProgramForm({ ...programForm, terms_url: e.target.value })} />
            </Field>
            <label className="flex items-start gap-2 text-sm text-ink-600">
              <input type="checkbox" className="mt-1" checked={Boolean(programForm.auto_enroll)} onChange={(e) => setProgramForm({ ...programForm, auto_enroll: e.target.checked })} />
              <span>
                {tt('loyalty.autoEnroll', 'Inscrever no check-out quem ainda não é membro')}
                <span className="block text-xs text-ink-400">{tt('loyalty.autoEnrollHint', 'Informe os termos do programa no aviso de privacidade. Quem recusou não é inscrito.')}</span>
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-600">
              <input type="checkbox" checked={Boolean(programForm.active)} onChange={(e) => setProgramForm({ ...programForm, active: e.target.checked })} />
              {tt('loyalty.programActive', 'Programa ativo (credita pontos)')}
            </label>
          </div>
        ) : null}
      </Modal>
      <ConfirmHost />
    </>
  )
}

function KpiTile({ icon, label, value, meta, format }: { icon: React.ReactNode; label: string; value: number; meta?: string; format?: (n: number) => string }) {
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center gap-2 text-ink-400">
        {icon}
        <p className="kicker !text-[10px]">{label}</p>
      </div>
      <p className="font-display text-[26px] md:text-[32px] leading-none text-ink-700 mt-3 tabular-nums">
        <CountUp value={Number(value) || 0} format={format} />
      </p>
      {meta ? <p className="mono-label mt-2 truncate">{meta}</p> : null}
    </div>
  )
}

function Rule({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="mono-label">{label}</dt>
      <dd className="text-ink-700 mt-1">{value}</dd>
    </div>
  )
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="cc-label" htmlFor={id}>{label}</label>
      {children}
    </div>
  )
}
