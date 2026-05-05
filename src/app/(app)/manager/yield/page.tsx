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
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'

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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.yield', 'Tarifas dinâmicas')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Tarifas dinâmicas
          </h1>
          <p className="text-sm text-ink-400">
            Sugestões automáticas para os próximos {horizon} dias, com base em ocupação e velocidade de pickup.
          </p>
        </div>

        {/* Horizon selector */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] uppercase tracking-wider text-ink-400 mr-2">Janela</span>
          {[7, 14, 30, 60].map(n => (
            <button
              key={n}
              onClick={() => setHorizon(n as 7 | 14 | 30 | 60)}
              className={cn(
                'text-xs px-3 py-1.5 rounded-full border transition-colors',
                horizon === n
                  ? 'bg-ink-700 text-bone-50 border-ink-700'
                  : 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300'
              )}
            >
              {n} dias
            </button>
          ))}
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile
            icon={<Percent size={16} strokeWidth={1.5} />}
            label="Ocupação prevista"
            value={kpi ? `${kpi.occupancy_pct.toFixed(1)}%` : '—'}
            hint={kpi ? `${kpi.total_sold_nights} de ${kpi.total_inventory_nights} noites` : undefined}
          />
          <KpiTile
            icon={<Wallet size={16} strokeWidth={1.5} />}
            label="ADR previsto"
            value={kpi ? formatBRL(kpi.avg_rate) : '—'}
            hint="média das tarifas vendidas"
          />
          <KpiTile
            icon={<BarChart3 size={16} strokeWidth={1.5} />}
            label="RevPAR"
            value={kpi ? formatBRL(kpi.revpar) : '—'}
            hint="receita por quarto disponível"
          />
          <KpiTile
            icon={<Sparkles size={16} strokeWidth={1.5} />}
            label="Sugestões"
            value={`${counts.up + counts.down}`}
            hint={`${counts.up} subir · ${counts.down} baixar`}
            tone={counts.up + counts.down > 0 ? 'attention' : 'neutral'}
          />
        </div>

        {/* Filter chips */}
        <div className="flex items-center gap-2 flex-wrap">
          <FilterChip active={filter === 'all'}  onClick={() => setFilter('all')}  label="Todas" count={rows.length} />
          <FilterChip active={filter === 'up'}   onClick={() => setFilter('up')}   label="Subir"   count={counts.up}   tone="up" />
          <FilterChip active={filter === 'down'} onClick={() => setFilter('down')} label="Baixar"  count={counts.down} tone="down" />
          <FilterChip active={filter === 'keep'} onClick={() => setFilter('keep')} label="Manter"  count={counts.keep + counts.none} tone="keep" />
        </div>

        {/* Lista */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : byDate.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Activity size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Sem sugestões para o filtro atual."
              description="Tente outro filtro ou amplie a janela."
            />
          </div>
        ) : (
          <div className="space-y-4">
            {byDate.map(([date, items]) => (
              <section key={date}>
                <div className="flex items-center gap-3 mb-2">
                  <Calendar size={14} strokeWidth={1.5} className="text-ink-400" />
                  <h2 className="text-[11px] uppercase tracking-wider text-ink-500 font-medium">
                    {formatDateBR(date)}
                  </h2>
                  <div className="flex-1 h-px bg-bone-200" />
                  <span className="text-[11px] text-ink-400">{items.length} {items.length === 1 ? 'tipo' : 'tipos'} de quarto</span>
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
          </div>
        )}
      </div>
    </div>
  )
}

function KpiTile({
  icon, label, value, hint, tone = 'neutral',
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint?: string
  tone?: 'neutral' | 'attention'
}) {
  return (
    <div className="card-luxury p-4">
      <div className={cn(
        'flex items-center gap-1.5 text-[11px] uppercase tracking-wider',
        tone === 'attention' ? 'text-clay-500' : 'text-ink-400'
      )}>
        {icon}
        <span>{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[11px] text-ink-400 mt-0.5">{hint}</div>}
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
  const toneClass =
    !active ? 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300' :
    tone === 'up'    ? 'bg-sage-500 text-bone-50 border-sage-500' :
    tone === 'down'  ? 'bg-clay-500 text-bone-50 border-clay-500' :
    tone === 'keep'  ? 'bg-ink-700 text-bone-50 border-ink-700' :
                       'bg-ink-700 text-bone-50 border-ink-700'
  return (
    <button
      onClick={onClick}
      className={cn('text-xs px-3 py-1.5 rounded-full border transition-colors', toneClass)}
    >
      {label} · {count}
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
    cfg.tone === 'up'   ? <TrendingUp size={14} strokeWidth={1.5} className="text-sage-600" /> :
    cfg.tone === 'down' ? <TrendingDown size={14} strokeWidth={1.5} className="text-clay-500" /> :
                          <Minus size={14} strokeWidth={1.5} className="text-ink-400" />

  const occColor =
    row.occupancy_pct >= 80 ? 'text-sage-600' :
    row.occupancy_pct >= 50 ? 'text-ink-500' :
                              'text-clay-500'

  return (
    <div className="card-luxury p-4">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <BedDouble size={14} strokeWidth={1.5} className="text-ink-500" />
            <p className="text-sm font-medium text-ink-700 truncate">{row.room_type_name}</p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-ink-400">
            <span className={occColor}>{row.occupancy_pct.toFixed(0)}% ocupado</span>
            <span>·</span>
            <span>{row.sold} / {row.inventory}</span>
            {row.pickup_d7 > 0 && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-0.5">
                  <Activity size={10} strokeWidth={1.5} />
                  {row.pickup_d7} reserva{row.pickup_d7 === 1 ? '' : 's'} em 7d
                </span>
              </>
            )}
          </div>
        </div>
        <span className={cn(
          'text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1 flex-shrink-0',
          cfg.tone === 'up'   ? 'bg-sage-50 border-sage-200 text-sage-700' :
          cfg.tone === 'down' ? 'bg-clay-50 border-clay-300 text-clay-700' :
                                'bg-bone-50 border-bone-200 text-ink-500'
        )}>
          {toneIcon}
          {cfg.label}
        </span>
      </div>

      {row.current_price > 0 ? (
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-bone-100">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-400">Atual</div>
              <div className="text-sm font-medium text-ink-600">{formatBRL(row.current_price)}</div>
            </div>
            {!same && (
              <>
                {delta > 0 ? (
                  <ArrowUpRight size={16} strokeWidth={1.5} className="text-sage-600" />
                ) : (
                  <ArrowDownRight size={16} strokeWidth={1.5} className="text-clay-500" />
                )}
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-clay-500">Sugerido</div>
                  <div className="text-sm font-medium text-ink-700">
                    {formatBRL(row.suggested_price)}
                    <span className={cn(
                      'ml-1 text-[10px]',
                      delta > 0 ? 'text-sage-600' : 'text-clay-500'
                    )}>
                      ({delta > 0 ? '+' : ''}{delta.toFixed(0)}%)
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
              className={cn(
                'text-xs px-3 py-1.5 rounded-full border transition-colors flex items-center gap-1 flex-shrink-0',
                'bg-ink-700 text-bone-50 border-ink-700 hover:bg-ink-800 disabled:opacity-50'
              )}
            >
              <Check size={12} strokeWidth={1.5} />
              {busy ? 'Aplicando…' : 'Aplicar'}
            </button>
          )}
        </div>
      ) : (
        <div className="pt-3 border-t border-bone-100 flex items-center gap-2 text-[11px] text-ink-400">
          <AlertCircle size={12} strokeWidth={1.5} />
          Sem tarifa cadastrada para este dia. Defina em /manager/rates antes de aplicar sugestões.
        </div>
      )}
    </div>
  )
}
