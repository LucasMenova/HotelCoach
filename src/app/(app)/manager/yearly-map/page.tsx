'use client'

/**
 * Mapa anual de ocupação — matriz dias × quartos.
 *
 * Refatorado em 2026-05-04: heatmap muito mais legível, com:
 * - 3 view modes: ano (default), trimestre, mês com nome do dia da semana
 * - Sticky header e column · zoom horizontal preservado
 * - Marca "hoje" com linha vertical destacada
 * - Quartos agrupados por tipo (Standard, Deluxe, Suite)
 * - Hover tooltip rico (data formatada + status + cor)
 * - KPIs em cards · sparkline de ocupação ano todo
 * - Animation: stagger nas linhas, scroll-into-view do hoje
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, Calendar, Layers, ZoomIn, ZoomOut, Locate,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type CellStatus = 'available' | 'reserved' | 'occupied' | 'blocked'
type Cell = { d: string; s: CellStatus }
type RoomYear = { room_id: string; room_number: string; cells: Cell[] }
type RoomMeta = { id: string; number: string; type_id: string; type_name: string }

type ViewMode = 'year' | 'quarter' | 'month'

const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const MONTHS_FULL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

function fmtBR(date: Date): string {
  return date.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short', year: 'numeric' })
}

function fmtBRWeekday(date: Date): string {
  return date.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })
}

const STATUS_LABEL: Record<CellStatus, string> = {
  available: 'Disponível',
  reserved: 'Reservado',
  occupied: 'Ocupado',
  blocked: 'Bloqueado',
}

// Tinta translúcida da paleta — a aurora atravessa as células livres.
const STATUS_BG: Record<CellStatus, string> = {
  available: 'bg-bone-100',
  reserved:  'bg-sage-400/45 dark:bg-sage-400/40',
  occupied:  'bg-sage-500/90 dark:bg-sage-300/75',
  blocked:   'bg-clay-400/45 dark:bg-clay-400/40',
}

const STATUS_TEXT_TONE: Record<CellStatus, string> = {
  available: 'text-ink-400',
  reserved:  'text-sage-700',
  occupied:  'text-sage-700',
  blocked:   'text-clay-600',
}

export default function YearlyMapPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const today = useMemo(() => new Date(), [])
  const [year, setYear] = useState(today.getFullYear())
  const [viewMode, setViewMode] = useState<ViewMode>('year')
  // ano: window 0 = ano todo · trimestre: 0..3 · mês: 0..11
  const [windowIdx, setWindowIdx] = useState(today.getMonth())  // default: mês atual
  const [cellSize, setCellSize] = useState<'sm' | 'md' | 'lg'>('sm')
  const [hovered, setHovered] = useState<{ roomNum: string; cell: Cell; x: number; y: number } | null>(null)
  const [typeFilter, setTypeFilter] = useState<string | 'all'>('all')

  const [loading, setLoading] = useState(true)
  const [rooms, setRooms] = useState<RoomYear[]>([])
  const [roomMeta, setRoomMeta] = useState<Record<string, RoomMeta>>({})

  const scrollerRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [mapRes, roomsRes] = await Promise.all([
        supabase.rpc('yearly_occupancy_map', { p_property_id: propertyId, p_year: year }),
        supabase.from('rooms')
          .select('id, number, room_type_id, room_types(id, name)')
          .eq('property_id', propertyId)
          .eq('active', true)
          .order('number'),
      ])
      if (mapRes.error) { toast.error(mapRes.error.message); return }
      const r = mapRes.data as { ok: boolean; rooms: RoomYear[] }
      if (r?.ok) setRooms(r.rooms)

      // Map room id → meta (type)
      if (roomsRes.data) {
        const meta: Record<string, RoomMeta> = {}
        for (const row of roomsRes.data as any[]) {
          meta[row.id] = {
            id: row.id,
            number: row.number,
            type_id: row.room_type_id,
            type_name: row.room_types?.name ?? '—',
          }
        }
        setRoomMeta(meta)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, year])

  usePageBootstrap(load, setLoading)

  // Após carregar, scroll automático pra "hoje" (se ano corrente)
  useEffect(() => {
    if (loading) return
    if (year !== today.getFullYear()) return
    const node = scrollerRef.current?.querySelector('[data-today="true"]')
    if (node) {
      ;(node as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
    }
  }, [loading, year, today, viewMode, windowIdx])

  // Estatísticas anuais
  const stats = useMemo(() => {
    const s = { available: 0, reserved: 0, occupied: 0, blocked: 0, total: 0 }
    rooms.forEach(r => r.cells.forEach(c => {
      s[c.s]++
      s.total++
    }))
    return s
  }, [rooms])

  // Sparkline mensal — stacked (occupied + reserved + blocked) por mês
  type MonthBreakdown = {
    occupied: number; reserved: number; blocked: number; available: number
    total: number
    occupiedPct: number; reservedPct: number; blockedPct: number
    totalUsedPct: number  // soma das 3 (pra height da barra)
  }
  const monthlyBreakdown = useMemo<MonthBreakdown[]>(() => {
    const byMonth: MonthBreakdown[] = Array.from({ length: 12 }, () => ({
      occupied: 0, reserved: 0, blocked: 0, available: 0, total: 0,
      occupiedPct: 0, reservedPct: 0, blockedPct: 0, totalUsedPct: 0,
    }))
    rooms.forEach(r => r.cells.forEach(c => {
      const m = parseInt(c.d.slice(5, 7), 10) - 1
      byMonth[m][c.s]++
      byMonth[m].total++
    }))
    byMonth.forEach(b => {
      if (b.total > 0) {
        b.occupiedPct = (b.occupied / b.total) * 100
        b.reservedPct = (b.reserved / b.total) * 100
        b.blockedPct = (b.blocked / b.total) * 100
        b.totalUsedPct = b.occupiedPct + b.reservedPct + b.blockedPct
      }
    })
    return byMonth
  }, [rooms])

  const annualOccupancyAvg = useMemo(() => {
    if (stats.total === 0) return 0
    return (stats.occupied / stats.total) * 100
  }, [stats])

  const annualUsedAvg = useMemo(() => {
    if (stats.total === 0) return 0
    return ((stats.occupied + stats.reserved + stats.blocked) / stats.total) * 100
  }, [stats])

  const peakMonth = useMemo(() => {
    let max = -1, maxIdx = 0
    monthlyBreakdown.forEach((m, i) => {
      if (m.totalUsedPct > max) { max = m.totalUsedPct; maxIdx = i }
    })
    return { idx: maxIdx, pct: max }
  }, [monthlyBreakdown])

  // Lista de tipos pra filtro
  const types = useMemo(() => {
    const seen = new Map<string, string>()
    Object.values(roomMeta).forEach(m => seen.set(m.type_id, m.type_name))
    return Array.from(seen).map(([id, name]) => ({ id, name }))
  }, [roomMeta])

  // Filtra quartos por tipo + agrupa
  const groupedRooms = useMemo(() => {
    const filtered = typeFilter === 'all'
      ? rooms
      : rooms.filter(r => roomMeta[r.room_id]?.type_id === typeFilter)
    const groups = new Map<string, { name: string; rooms: RoomYear[] }>()
    filtered.forEach(r => {
      const meta = roomMeta[r.room_id]
      const key = meta?.type_id ?? '—'
      const name = meta?.type_name ?? 'Sem tipo'
      if (!groups.has(key)) groups.set(key, { name, rooms: [] })
      groups.get(key)!.rooms.push(r)
    })
    return Array.from(groups.values())
  }, [rooms, roomMeta, typeFilter])

  // Window: que dias mostrar baseado em viewMode
  const visibleMonths = useMemo(() => {
    if (viewMode === 'year') return Array.from({ length: 12 }, (_, i) => i)
    if (viewMode === 'quarter') {
      const start = windowIdx * 3
      return [start, start + 1, start + 2]
    }
    return [windowIdx]
  }, [viewMode, windowIdx])

  const cellW = cellSize === 'sm' ? 'w-3' : cellSize === 'md' ? 'w-5' : 'w-7'
  const cellH = cellSize === 'sm' ? 'h-6' : cellSize === 'md' ? 'h-8' : 'h-10'
  const showWeekdayHeader = viewMode !== 'year' || cellSize !== 'sm'

  const todayIso = today.toISOString().slice(0, 10)

  function isInWindow(d: string): boolean {
    const m = parseInt(d.slice(5, 7), 10) - 1
    return visibleMonths.includes(m)
  }

  // Navegação window (← →)
  function navigatePrev() {
    if (viewMode === 'year') {
      setYear(y => y - 1)
    } else if (viewMode === 'quarter') {
      if (windowIdx === 0) { setYear(y => y - 1); setWindowIdx(3) }
      else setWindowIdx(w => w - 1)
    } else {
      if (windowIdx === 0) { setYear(y => y - 1); setWindowIdx(11) }
      else setWindowIdx(w => w - 1)
    }
  }
  function navigateNext() {
    if (viewMode === 'year') {
      setYear(y => y + 1)
    } else if (viewMode === 'quarter') {
      if (windowIdx === 3) { setYear(y => y + 1); setWindowIdx(0) }
      else setWindowIdx(w => w + 1)
    } else {
      if (windowIdx === 11) { setYear(y => y + 1); setWindowIdx(0) }
      else setWindowIdx(w => w + 1)
    }
  }
  function goToday() {
    setYear(today.getFullYear())
    if (viewMode === 'quarter') setWindowIdx(Math.floor(today.getMonth() / 3))
    else if (viewMode === 'month') setWindowIdx(today.getMonth())
  }

  // Header título dinâmico
  const windowTitle = useMemo(() => {
    if (viewMode === 'year') return `${year}`
    if (viewMode === 'quarter') return `T${windowIdx + 1} ${year} · ${MONTHS[windowIdx * 3]}–${MONTHS[windowIdx * 3 + 2]}`
    return `${MONTHS_FULL[windowIdx]} ${year}`
  }, [year, viewMode, windowIdx])

  return (
    <div className="min-h-screen">
      <Header title={tt('yearly.title', 'Mapa anual')} />
      <div className="mx-auto max-w-[1600px] px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-5">
        {/* Header */}
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker tabular-nums">
              {rooms.length} {rooms.length === 1 ? tt('yearly.room', 'quarto') : tt('yearly.rooms', 'quartos')}
              {' · '}
              {tt('yearly.occupancy', 'ocupação')} {stats.total > 0 ? ((stats.occupied / stats.total) * 100).toFixed(1) : '0'}%
            </p>
            <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
              {tt('yearly.title', 'Mapa anual')}
            </h1>
          </div>

          {/* Window navigator */}
          <div className="flex items-center gap-1.5 p-1 rounded-full glass-subtle">
            <button
              onClick={navigatePrev}
              className="p-2 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press"
              aria-label="Anterior"
            >
              <ChevronLeft size={16} strokeWidth={1.5} />
            </button>
            <div className="font-display text-[19px] text-ink-700 tabular-nums min-w-[180px] text-center">
              {windowTitle}
            </div>
            <button
              onClick={navigateNext}
              className="p-2 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press"
              aria-label="Próximo"
            >
              <ChevronRight size={16} strokeWidth={1.5} />
            </button>
            <button
              onClick={goToday}
              className="ml-1 inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full text-clay-500 hover:bg-clay-400/[0.1] transition-colors duration-mh-fast tap-press"
              title="Ir pra hoje"
            >
              <Locate size={12} strokeWidth={1.5} />
              {tt('yearly.today', 'Hoje')}
            </button>
          </div>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 stagger-in">
          <KpiCard
            label={tt('yearly.kpi.available', 'Disponível')}
            value={stats.available}
            tone="mute"
          />
          <KpiCard
            label={tt('yearly.kpi.reserved', 'Reservado')}
            value={stats.reserved}
            tone="reserved"
          />
          <KpiCard
            label={tt('yearly.kpi.occupied', 'Ocupado')}
            value={stats.occupied}
            tone="occupied"
          />
          <KpiCard
            label={tt('yearly.kpi.blocked', 'Bloqueado')}
            value={stats.blocked}
            tone="blocked"
          />
        </div>

        {/* Sparkline ocupação mês a mês — stacked bars (occupied + reserved + blocked) */}
        {stats.total > 0 && (
          <div className="card-luxury p-5">
            <div className="flex items-end justify-between mb-4 flex-wrap gap-3">
              <div>
                <div className="kicker">
                  {tt('yearly.spark.title', 'Atividade mensal')} · {year}
                </div>
                <div className="font-display text-[32px] leading-none text-ink-700 mt-2 tabular-nums tracking-[-0.02em]">
                  <CountUp value={annualOccupancyAvg} format={(n) => `${n.toFixed(1)}%`} />
                  <span className="text-[12px] text-ink-400 font-sans ml-2 normal-case tracking-normal">
                    {tt('yearly.spark.annualAvg', 'ocupação anual média')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-4 text-[11px] text-ink-500 flex-wrap">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-sage-500 dark:bg-sage-300" />
                  {tt('yearly.kpi.occupied', 'Ocupado')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-sage-300 dark:bg-sage-400" />
                  {tt('yearly.kpi.reserved', 'Reservado')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-clay-300" />
                  {tt('yearly.kpi.blocked', 'Bloqueado')}
                </span>
                <span className="mono-label !text-[10.5px]">
                  {tt('yearly.spark.peak', 'pico')} <strong className="text-ink-700 tabular-nums">{peakMonth.pct.toFixed(0)}%</strong> {tt('common.in', 'em')} {MONTHS[peakMonth.idx]}
                </span>
              </div>
            </div>

            <div className="relative h-32">
              {/* Linhas de referência 50% e 100% */}
              <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
                <div className="border-t border-dashed border-bone-200 relative">
                  <span className="absolute -top-2 left-0 text-[9px] font-mono text-ink-300 tabular-nums">100%</span>
                </div>
                <div className="border-t border-dashed border-bone-200 relative">
                  <span className="absolute -top-2 left-0 text-[9px] font-mono text-ink-300 tabular-nums">50%</span>
                </div>
                <div className="border-t border-bone-200" />
              </div>

              {/* Barras (12 meses, stacked) */}
              <div className="absolute inset-0 flex items-end gap-1 pl-8">
                {monthlyBreakdown.map((b, i) => {
                  const isCurrent = year === today.getFullYear() && i === today.getMonth()
                  // height stacked, normalizado à altura da div (100% = 100% ocupação)
                  return (
                    <button
                      key={i}
                      onClick={() => { setViewMode('month'); setWindowIdx(i) }}
                      className="flex-1 h-full flex flex-col justify-end group cursor-pointer relative"
                      title={`${MONTHS[i]} ${year} · ${b.totalUsedPct.toFixed(1)}% usado`}
                    >
                      {/* Track sutil de fundo */}
                      <div className="absolute inset-x-0 inset-y-0 rounded-t-[6px] bg-sage-500/[0.04] group-hover:bg-sage-500/[0.1] transition-colors duration-mh-fast" />

                      {/* Barra real (stacked) */}
                      <div className="relative flex flex-col-reverse rounded-t-[6px] overflow-hidden transition-all duration-mh-base ease-mh">
                        {b.occupiedPct > 0 && (
                          <div
                            className={cn('w-full transition-colors', isCurrent ? 'bg-sage-500 dark:bg-sage-300' : 'bg-sage-500/90 dark:bg-sage-300/80 group-hover:bg-sage-500')}
                            style={{ height: `${Math.max(b.occupiedPct, b.occupiedPct > 0 ? 2 : 0)}%` }}
                            title={`Ocupado · ${b.occupied} dias-quarto`}
                          />
                        )}
                        {b.reservedPct > 0 && (
                          <div
                            className="w-full bg-sage-300 dark:bg-sage-400 transition-colors"
                            style={{ height: `${Math.max(b.reservedPct, 2)}%` }}
                            title={`Reservado · ${b.reserved} dias-quarto`}
                          />
                        )}
                        {b.blockedPct > 0 && (
                          <div
                            className="w-full bg-clay-300 transition-colors"
                            style={{ height: `${Math.max(b.blockedPct, 2)}%` }}
                            title={`Bloqueado · ${b.blocked} dias-quarto`}
                          />
                        )}
                      </div>

                      {/* Indicador "mês atual" — borda inferior em clay */}
                      {isCurrent && (
                        <div className="absolute -bottom-0.5 left-0 right-0 h-0.5 bg-clay-400 rounded-full" />
                      )}

                      {/* Tooltip valor no hover */}
                      <div className="absolute left-1/2 -translate-x-1/2 -top-7 opacity-0 group-hover:opacity-100 transition-opacity duration-mh-fast bg-ink-700 text-bone-50 dark:bg-bone-100 dark:text-ink-700 text-[10px] font-mono px-2 py-0.5 rounded-full tabular-nums pointer-events-none whitespace-nowrap z-10">
                        {b.totalUsedPct.toFixed(0)}%
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Linha de labels dos meses, alinhada */}
            <div className="flex items-center gap-1 mt-2 pl-8">
              {monthlyBreakdown.map((_, i) => {
                const isCurrent = year === today.getFullYear() && i === today.getMonth()
                return (
                  <div
                    key={i}
                    className={cn(
                      'flex-1 text-center text-[10px] font-mono tabular-nums',
                      isCurrent ? 'text-clay-500 font-semibold' : 'text-ink-400',
                    )}
                  >
                    {MONTHS[i]}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Toolbar: view mode + zoom + type filter */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 glass-subtle rounded-full" role="tablist">
            {([
              { id: 'year' as ViewMode, label: tt('yearly.view.year', 'Ano') },
              { id: 'quarter' as ViewMode, label: tt('yearly.view.quarter', 'Trimestre') },
              { id: 'month' as ViewMode, label: tt('yearly.view.month', 'Mês') },
            ]).map(v => (
              <button
                key={v.id}
                onClick={() => {
                  setViewMode(v.id)
                  if (v.id === 'quarter') setWindowIdx(Math.floor(today.getMonth() / 3))
                  else if (v.id === 'month') setWindowIdx(today.getMonth())
                }}
                role="tab"
                aria-selected={viewMode === v.id}
                className={cn(
                  'px-3.5 py-1.5 text-xs rounded-full transition-colors duration-mh-fast ease-mh',
                  viewMode === v.id
                    ? 'mh-nav-pill text-ink-700 font-medium'
                    : 'text-ink-400 hover:text-ink-700',
                )}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            {types.length > 1 && (
              <div className="flex items-center gap-1.5">
                <Layers size={12} strokeWidth={1.5} className="text-ink-400" />
                <select
                  value={typeFilter}
                  onChange={e => setTypeFilter(e.target.value)}
                  className="input !w-auto !text-xs !py-1.5 !rounded-full"
                >
                  <option value="all">{tt('yearly.allTypes', 'Todos os tipos')}</option>
                  {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
            )}

            <div className="flex items-center gap-1 p-1 glass-subtle rounded-full">
              <button
                onClick={() => setCellSize(s => s === 'lg' ? 'md' : 'sm')}
                className="p-1.5 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press"
                aria-label="Diminuir"
              >
                <ZoomOut size={12} strokeWidth={1.5} />
              </button>
              <button
                onClick={() => setCellSize(s => s === 'sm' ? 'md' : 'lg')}
                className="p-1.5 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press"
                aria-label="Aumentar"
              >
                <ZoomIn size={12} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="card-luxury p-4 space-y-2" aria-busy="true">
            <span className="sr-only">{tt('yearly.loading', 'Carregando mapa…')}</span>
            <div className="flex items-center gap-2 mb-3 text-ink-300">
              <Calendar size={16} strokeWidth={1.5} />
              <div className="h-3 w-40 rounded-full skeleton-shimmer bg-bone-200" />
            </div>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-6 rounded-full skeleton-shimmer bg-bone-200" style={{ opacity: 1 - i * 0.08 }} />
            ))}
          </div>
        ) : groupedRooms.length === 0 ? (
          <div className="card-luxury px-6 py-14 text-center">
            <p className="font-display text-[24px] text-ink-700 mb-1">
              {tt('yearly.empty.title', 'Sem quartos pra exibir.')}
            </p>
            <p className="text-sm text-ink-400">
              {typeFilter === 'all'
                ? tt('yearly.empty.descNoRooms', 'Cadastre quartos em Quartos primeiro.')
                : tt('yearly.empty.descFilter', 'Limpe o filtro de tipo pra ver os outros.')}
            </p>
          </div>
        ) : (
          <>
          <div ref={scrollerRef} className="card-luxury p-0 overflow-x-auto overflow-y-visible relative">
            <table className="text-[10px] border-collapse w-max">
              <thead className="sticky top-0 z-20 bg-[color:var(--glass-bg-strong)]">
                {/* Linha de meses */}
                <tr className="border-b border-bone-200">
                  <th className="sticky left-0 z-30 bg-mh-surface px-3 py-2 text-left border-r border-bone-200 min-w-[140px]">
                    <span className="kicker !text-[10px]">{tt('yearly.col.room', 'Quarto')}</span>
                  </th>
                  {visibleMonths.map(monthIdx => {
                    const days = daysInMonth(year, monthIdx)
                    return (
                      <th
                        key={monthIdx}
                        colSpan={days}
                        className="px-1 py-2 text-center font-display text-[13px] text-ink-700 border-r border-bone-200 last:border-r-0"
                      >
                        {MONTHS[monthIdx]}
                      </th>
                    )
                  })}
                </tr>
                {/* Linha de dia (DD) — só em mês/trimestre OU zoom md/lg */}
                {showWeekdayHeader && (
                  <tr>
                    <th className="sticky left-0 z-30 bg-mh-surface px-3 py-1 text-left font-medium text-ink-400 border-r border-bone-200" />
                    {visibleMonths.map(monthIdx => {
                      const days = daysInMonth(year, monthIdx)
                      return Array.from({ length: days }, (_, i) => {
                        const d = i + 1
                        const date = new Date(year, monthIdx, d)
                        const wd = date.getDay()
                        const dateIso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
                        const isToday = dateIso === todayIso
                        const isWeekend = wd === 0 || wd === 6
                        return (
                          <th
                            key={`${monthIdx}-${d}`}
                            className={cn(
                              cellW,
                              'py-1 text-center font-mono tabular-nums',
                              isToday ? 'text-clay-500 font-semibold shadow-[inset_0_-2px_0_rgba(217,98,28,1)]' : isWeekend ? 'text-ink-400 bg-bone-100' : 'text-ink-500',
                              i === days - 1 && 'border-r border-bone-200',
                            )}
                          >
                            <div className="leading-none">{d}</div>
                            <div className={cn('text-[8px] mt-0.5 leading-none', isWeekend ? 'text-ink-300' : 'text-ink-400')}>
                              {isToday ? '•' : WEEKDAYS[wd]}
                            </div>
                          </th>
                        )
                      })
                    })}
                  </tr>
                )}
              </thead>
              <tbody>
                {groupedRooms.map((group, gi) => (
                  <Fragment key={`g-${gi}`}>
                    {/* Group header */}
                    <tr className="bg-bone-100">
                      <td
                        colSpan={1 + visibleMonths.reduce((sum, m) => sum + daysInMonth(year, m), 0)}
                        className="sticky left-0 px-3 py-1.5 border-y border-bone-200"
                      >
                        <span className="kicker !text-[10px] !text-ink-500">{group.name}</span>
                        <span className="mono-label !text-[10px] ml-2 tabular-nums">{group.rooms.length}</span>
                      </td>
                    </tr>
                    {group.rooms.map((r, ri) => (
                      <tr
                        key={r.room_id}
                        className={cn(
                          'border-t border-bone-200',
                          'animate-fade-in',
                        )}
                        style={{ animationDelay: `${Math.min(ri * 20, 200)}ms` }}
                      >
                        <td className="sticky left-0 z-10 bg-mh-surface px-3 py-1 text-ink-700 border-r border-bone-200">
                          <div className="font-mono text-[12px] font-medium tabular-nums">{r.room_number}</div>
                          <div className="text-[9.5px] text-ink-400 truncate max-w-[110px]">
                            {roomMeta[r.room_id]?.type_name ?? '—'}
                          </div>
                        </td>
                        {r.cells.filter(c => isInWindow(c.d)).map(c => {
                          const isToday = c.d === todayIso
                          return (
                            <td
                              key={c.d}
                              data-today={isToday ? 'true' : undefined}
                              className={cn(
                                cellW, cellH,
                                STATUS_BG[c.s],
                                'border-r border-bone-200 transition-[opacity,filter] duration-mh-fast',
                                'cursor-pointer hover:opacity-75 hover:saturate-150',
                                isToday && 'shadow-[inset_2px_0_0_rgba(217,98,28,0.95),inset_-2px_0_0_rgba(217,98,28,0.95)]',
                              )}
                              onMouseEnter={(e) => {
                                const rect = (e.target as HTMLElement).getBoundingClientRect()
                                setHovered({
                                  roomNum: r.room_number,
                                  cell: c,
                                  x: rect.left + rect.width / 2,
                                  y: rect.top - 8,
                                })
                              }}
                              onMouseLeave={() => setHovered(null)}
                            />
                          )
                        })}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

            {/* Tooltip rico no hover — fora do card de vidro (position: fixed
                não pode ficar dentro de superfície com backdrop-filter). */}
            {hovered && (
              <div
                className="fixed z-50 !mt-0 pointer-events-none animate-fade-in"
                style={{
                  left: `${hovered.x}px`,
                  top: `${hovered.y}px`,
                  transform: 'translate(-50%, -100%)',
                }}
              >
                <div className="glass-strong !rounded-[12px] shadow-glass-lg px-3 py-2 text-[11px] text-ink-700 whitespace-nowrap">
                  <div className="font-mono font-medium">{hovered.roomNum}</div>
                  <div className="text-ink-400 mt-0.5">
                    {fmtBRWeekday(new Date(hovered.cell.d + 'T00:00:00'))}
                  </div>
                  <div className={cn('mt-1 font-medium inline-flex items-center gap-1.5', STATUS_TEXT_TONE[hovered.cell.s])}>
                    <span className={cn('w-2 h-2 rounded-full', STATUS_BG[hovered.cell.s])} />
                    {STATUS_LABEL[hovered.cell.s]}
                  </div>
                </div>
                {/* Caret */}
                <div
                  className="absolute left-1/2 -translate-x-1/2 -bottom-1 w-2 h-2 bg-[color:var(--glass-bg-strong)] border-r border-b border-[color:var(--glass-border)] rotate-45"
                  aria-hidden
                />
              </div>
            )}
          </>
        )}

        <p className="mono-label !text-[10px] !normal-case !tracking-[0.03em] text-center pt-2">
          {tt('yearly.hint', 'Hover na célula pra ver detalhes · clique na barra do mês pra zoom · use as setas pra navegar.')}
        </p>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// KpiCard com tom de cor por status
// ─────────────────────────────────────────────────────────────────

function KpiCard({
  label, value, tone,
}: {
  label: string
  value: number
  tone: 'mute' | 'reserved' | 'occupied' | 'blocked'
}) {
  const dotColor = tone === 'reserved' ? 'bg-sage-300 dark:bg-sage-400'
    : tone === 'occupied' ? 'bg-sage-500 dark:bg-sage-300'
    : tone === 'blocked' ? 'bg-clay-300'
    : 'bg-bone-300'

  return (
    <div className="card-luxury p-4 hover-lift">
      <div className="flex items-center gap-2 mb-2">
        <span className={cn('w-2.5 h-2.5 rounded-full', dotColor)} />
        <span className="kicker !text-[10.5px]">
          {label}
        </span>
      </div>
      <div className="font-display text-[30px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
        <CountUp value={value} format={(n) => Math.round(n).toLocaleString(getBcpLocaleNow())} />
      </div>
      <div className="mono-label !text-[10px] mt-1.5">dias-quarto</div>
    </div>
  )
}

