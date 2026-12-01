'use client'

/**
 * Yield Management — sugere tarifa diária baseado em ocupação e pickup.
 *
 * RPC backend: yield_horizon (sugestões linha-a-linha) + yield_kpi_summary
 * (totais do horizonte). yield_apply_suggestion aplica a nova tarifa em
 * todos os rate_plans daquele (date, room_type) preservando spread.
 *
 * UX:
 * - KPIs do horizonte: ocupação prevista, ADR, RevPAR, sugestões pendentes
 * - Seletor de horizonte: 7 / 14 / 30 / 60 dias
 * - Filtro por status: subir / baixar / manter
 * - Cards agrupados por data, com botão "Aplicar" inline
 *
 * Lucas é gerente leigo — tudo em PT-BR, sem jargão financeiro pesado.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  TrendingUp, TrendingDown, Minus, Activity, Calendar,
  ArrowUpRight, ArrowDownRight, Sparkles, AlertCircle, Check,
  BedDouble, Wallet, Percent, BarChart3,
} from 'lucide-react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { RmsInlineStrip } from '@/components/revenue/RmsInlineStrip'

type SuggestionRow = {
  date: string
  room_type_id: string
  room_type_name: string
  inventory: number
  sold: number
  occupancy_pct: number
  current_price: number
  avg_sold_rate: number
  pickup_d7: number
  days_out: number
  suggested_price: number
  reason: string
}

type YieldKpi = {
  ok: boolean
  horizon_days: number
  total_inventory_nights: number
  total_sold_nights: number
  occupancy_pct: number
  avg_rate: number
  revpar: number
}

const REASON_LABEL: Record<string, { label: string; tone: 'up' | 'down' | 'keep' | 'none' }> = {
  lotado_subir_forte:  { label: 'Quase lotado',         tone: 'up' },
  alta_janela_longa:   { label: 'Alta + > 14 dias',     tone: 'up' },
  alta_janela_media:   { label: 'Alta + 7 a 14 dias',   tone: 'up' },
  pickup_acelerando:   { label: 'Pickup acelerando',    tone: 'up' },
  last_minute_baixo:   { label: 'Vazio + last-minute',  tone: 'down' },
  pickup_lento:        { label: 'Pickup lento',         tone: 'down' },
  manter:              { label: 'Manter',                tone: 'keep' },
  sem_dados:           { label: 'Sem tarifa cadastrada', tone: 'none' },
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function formatDateBR(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const wk = dt.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' }).replace('.', '')
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} ${wk}`
}

function deltaPct(curr: number, sug: number): number {
  if (!curr) return 0
  return ((sug - curr) / curr) * 100
}

export default function YieldPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [horizon, setHorizon] = useState<7 | 14 | 30 | 60>(30)
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<SuggestionRow[]>([])
  const [kpi, setKpi] = useState<YieldKpi | null>(null)
  const [filter, setFilter] = useState<'all' | 'up' | 'down' | 'keep'>('all')
  const [applyingKey, setApplyingKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)
    const [horizonRes, kpiRes] = await Promise.all([
      supabase.rpc('yield_horizon', {
        p_property_id: propertyId,
        p_horizon_days: horizon,
      }),
      supabase.rpc('yield_kpi_summary', {
        p_property_id: propertyId,
        p_horizon_days: horizon,
      }),
    ])

    if (horizonRes.error) {
      toast.error('Erro ao carregar sugestões')
      setRows([])
    } else {
      const r = (horizonRes.data as { rows?: SuggestionRow[] } | null)?.rows ?? []
      setRows(r)
    }

    if (kpiRes.error) {
      setKpi(null)
    } else {
      setKpi(kpiRes.data as YieldKpi)
    }

    setLoading(false)
  }, [propertyId, horizon])

  usePageBootstrap(load, setLoading)

  const filtered = useMemo(() => {
    if (filter === 'all') return rows
    return rows.filter(r => {
      const tone = REASON_LABEL[r.reason]?.tone
      if (filter === 'up') return tone === 'up'
      if (filter === 'down') return tone === 'down'
      if (filter === 'keep') return tone === 'keep' || tone === 'none'
      return true
    })
  }, [rows, filter])

  // Agrupa por data pra ficar mais escaneável visualmente
  const byDate = useMemo(() => {
    const m = new Map<string, SuggestionRow[]>()
    for (const r of filtered) {
      const list = m.get(r.date) || []
      list.push(r)
      m.set(r.date, list)
    }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [filtered])

  const counts = useMemo(() => {
    const c = { up: 0, down: 0, keep: 0, none: 0 }
    for (const r of rows) {
      const tone = REASON_LABEL[r.reason]?.tone
      if (tone) c[tone]++
    }
    return c
  }, [rows])

  const apply = async (row: SuggestionRow) => {
    const key = `${row.date}_${row.room_type_id}`
    setApplyingKey(key)
    const { data, error } = await supabase.rpc('yield_apply_suggestion', {
      p_property_id: propertyId,
      p_rate_date: row.date,
      p_room_type_id: row.room_type_id,
      p_new_price: row.suggested_price,
    })
    setApplyingKey(null)
    if (error) {
      toast.error(error.message ?? 'Erro ao aplicar')
      return
    }
    const ok = (data as { ok?: boolean } | null)?.ok
    if (!ok) {
      toast.error((data as { error?: string } | null)?.error ?? 'Erro')
      return
    }
    toast.success(`Tarifa atualizada · ${formatDateBR(row.date)}`)
    await load()
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.yield', 'Tarifas dinâmicas')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="max-w-2xl">
            <p className="kicker mb-3">Receita · revenue management</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
              Tarifas dinâmicas
            </h1>
            <p className="mt-2 text-sm text-ink-400">
              Sugestões para os próximos {horizon} dias, com base em ocupação e ritmo de pickup.
            </p>
          </header>
        </Reveal>

        <RmsInlineStrip propertyId={propertyId} context="yield" />

        {/* Janela */}
        <Reveal delay={0.05} className="flex items-center gap-3 flex-wrap">
          <span className="kicker">Janela</span>
          <div role="tablist" aria-label="Janela" className="glass-subtle inline-flex items-center gap-1 rounded-full p-1">
            {[7, 14, 30, 60].map(n => (
              <button
                key={n}
                role="tab"
                aria-selected={horizon === n}
                onClick={() => setHorizon(n as 7 | 14 | 30 | 60)}
                className={cn(SEG_BTN, horizon === n ? SEG_ON : SEG_OFF)}
              >
                <span className="font-mono tabular-nums">{n}</span> dias
              </button>
            ))}
          </div>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile
            icon={<Percent size={16} strokeWidth={1.5} />}
            label="Ocupação prevista"
            value={kpi ? kpi.occupancy_pct : null}
            format={n => `${n.toFixed(1)}%`}
            hint={kpi ? `${kpi.total_sold_nights} de ${kpi.total_inventory_nights} noites` : undefined}
          />
          <KpiTile
            icon={<Wallet size={16} strokeWidth={1.5} />}
            label="ADR previsto"
            value={kpi ? kpi.avg_rate : null}
            format={formatBRL}
            hint="média das tarifas vendidas"
          />
          <KpiTile
            icon={<BarChart3 size={16} strokeWidth={1.5} />}
            label="RevPAR"
            value={kpi ? kpi.revpar : null}
            format={formatBRL}
            hint="receita por quarto disponível"
          />
          <KpiTile
            icon={<Sparkles size={16} strokeWidth={1.5} />}
            label="Sugestões"
            value={counts.up + counts.down}
            hint={`${counts.up} subir · ${counts.down} baixar`}
            tone={counts.up + counts.down > 0 ? 'attention' : 'neutral'}
          />
        </div>

        {/* Filtro */}
        <Reveal delay={0.1}>
          <div role="tablist" aria-label="Filtro" className="glass-subtle inline-flex flex-wrap items-center gap-1 rounded-[22px] p-1">
            <FilterChip active={filter === 'all'}  onClick={() => setFilter('all')}  label="Todas" count={rows.length} />
            <FilterChip active={filter === 'up'}   onClick={() => setFilter('up')}   label="Subir"   count={counts.up}   tone="up" />
            <FilterChip active={filter === 'down'} onClick={() => setFilter('down')} label="Baixar"  count={counts.down} tone="down" />
            <FilterChip active={filter === 'keep'} onClick={() => setFilter('keep')} label="Manter"  count={counts.keep + counts.none} tone="keep" />
          </div>
        </Reveal>

        {/* Lista */}
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" aria-busy="true" aria-live="polite">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-40 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
            <span className="sr-only">Carregando sugestões</span>
          </div>
        ) : byDate.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Activity size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Sem sugestões neste filtro."
              description="Tente outro filtro ou amplie a janela."
              meta={`janela · ${horizon} dias`}
            />
          </div>
        ) : (
          <Reveal delay={0.12} className="space-y-7">
            {byDate.map(([date, items]) => (
              <section key={date}>
                <div className="flex items-center gap-3 mb-3">
                  <Calendar size={14} strokeWidth={1.5} className="text-ink-300" />
                  <h2 className="font-mono text-[12px] uppercase tracking-[0.08em] text-ink-600">
                    {formatDateBR(date)}
                  </h2>
                  <div className="flex-1 cc-rule" />
                  <span className="mono-label">{items.length} {items.length === 1 ? 'tipo' : 'tipos'}</span>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {items.map(row => (
                    <SuggestionCard
                      key={`${row.date}_${row.room_type_id}`}
                      row={row}
                      busy={applyingKey === `${row.date}_${row.room_type_id}`}
                      onApply={() => apply(row)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </Reveal>
        )}
      </div>
    </div>
  )
}

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'

function KpiTile({
  icon, label, value, format, hint, tone = 'neutral',
}: {
  icon: React.ReactNode
  label: string
  value: number | null
  format?: (n: number) => string
  hint?: string
  tone?: 'neutral' | 'attention'
}) {
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className={cn('shrink-0', tone === 'attention' ? 'text-clay-500' : 'text-ink-300')}>{icon}</span>
      </div>
      <div className="mt-3 font-display text-[34px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
        {value === null ? '—' : <CountUp value={value} format={format} />}
      </div>
      {hint && <div className="mono-label mt-2.5 truncate">{hint}</div>}
    </div>
  )
}

function FilterChip({
  active, onClick, label, count, tone,
}: {
  active: boolean
  onClick: () => void
  label: string
  count: number
  tone?: 'up' | 'down' | 'keep'
}) {
  const dot =
    tone === 'up'   ? 'bg-sage-500' :
    tone === 'down' ? 'bg-clay-400' :
    tone === 'keep' ? 'bg-ink-300' : null
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(SEG_BTN, active ? SEG_ON : SEG_OFF)}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', dot)} aria-hidden />}
      {label}
      <span className="font-mono tabular-nums text-ink-400">{count}</span>
    </button>
  )
}

function SuggestionCard({
  row, onApply, busy,
}: {
  row: SuggestionRow
  onApply: () => void
  busy: boolean
}) {
  const cfg = REASON_LABEL[row.reason] || { label: row.reason, tone: 'none' as const }
  const delta = deltaPct(row.current_price, row.suggested_price)
  const same = Math.abs(row.suggested_price - row.current_price) < 0.01

  const toneIcon =
    cfg.tone === 'up'   ? <TrendingUp size={12} strokeWidth={1.5} /> :
    cfg.tone === 'down' ? <TrendingDown size={12} strokeWidth={1.5} /> :
                          <Minus size={12} strokeWidth={1.5} />

  const occ = Math.max(0, Math.min(100, row.occupancy_pct))
  const occBar =
    row.occupancy_pct >= 80 ? 'bg-sage-500' :
    row.occupancy_pct >= 50 ? 'bg-ink-300' :
                              'bg-clay-400'

  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <BedDouble size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
            <p className="text-sm font-medium text-ink-700 truncate">{row.room_type_name}</p>
          </div>
          <div className="mt-1 flex items-center gap-2 font-mono text-[11px] tabular-nums text-ink-400">
            <span>{row.sold}/{row.inventory}</span>
            {row.pickup_d7 > 0 && (
              <>
                <span className="text-ink-200">·</span>
                <span className="inline-flex items-center gap-1">
                  <Activity size={10} strokeWidth={1.5} />
                  {row.pickup_d7} em 7d
                </span>
              </>
            )}
          </div>
        </div>
        <span className={cn(
          'text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1 shrink-0',
          cfg.tone === 'up'   ? 'bg-sage-50 border-sage-200 text-sage-700' :
          cfg.tone === 'down' ? 'bg-clay-50 border-clay-200 text-clay-600' :
                                'bg-bone-100 border-bone-200 text-ink-500'
        )}>
          {toneIcon}
          {cfg.label}
        </span>
      </div>

      {/* Ocupação */}
      <div className="mt-3 flex items-center gap-3">
        <div className="flex-1 h-1 rounded-full bg-ink-700/[0.08] dark:bg-bone-100/10 overflow-hidden">
          <div className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', occBar)} style={{ width: `${occ}%` }} />
        </div>
        <span className="font-mono text-[11px] tabular-nums text-ink-500">{row.occupancy_pct.toFixed(0)}%</span>
      </div>

      {row.current_price > 0 ? (
        <div className="mt-4 pt-4 border-t border-bone-200 flex items-end justify-between gap-3">
          <div className="flex items-end gap-3 min-w-0">
            <div>
              <div className="mono-label">Atual</div>
              <div className={cn(
                'font-display text-lg leading-tight tabular-nums',
                same ? 'text-ink-700' : 'text-ink-400 line-through decoration-ink-200',
              )}>
                {formatBRL(row.current_price)}
              </div>
            </div>
            {!same && (
              <>
                {delta > 0 ? (
                  <ArrowUpRight size={16} strokeWidth={1.5} className="text-sage-600 mb-1" />
                ) : (
                  <ArrowDownRight size={16} strokeWidth={1.5} className="text-clay-500 mb-1" />
                )}
                <div>
                  <div className="mono-label">Sugerido</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-[22px] leading-tight text-ink-700 tabular-nums">
                      {formatBRL(row.suggested_price)}
                    </span>
                    <span className={cn(
                      'font-mono text-[11px] tabular-nums',
                      delta > 0 ? 'text-sage-600' : 'text-clay-500'
                    )}>
                      {delta > 0 ? '+' : ''}{delta.toFixed(0)}%
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
          {!same && cfg.tone !== 'none' && (
            <button
              onClick={onApply}
              disabled={busy}
              className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs shrink-0"
            >
              <Check size={12} strokeWidth={1.5} />
              {busy ? 'Aplicando…' : 'Aplicar'}
            </button>
          )}
        </div>
      ) : (
        <div className="mt-4 pt-4 border-t border-bone-200 flex items-center gap-2 text-[11px] text-ink-400">
          <AlertCircle size={12} strokeWidth={1.5} className="shrink-0" />
          <span>
            Sem tarifa para este dia. Defina em{' '}
            <Link href="/manager/rates" className="text-sage-600 hover:underline">Tarifas</Link>{' '}
            antes de aplicar.
          </span>
        </div>
      )}
    </div>
  )
}
