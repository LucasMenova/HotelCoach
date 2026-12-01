'use client'

/**
 * Mapa de reservas (tape chart) — /manager/reservations, aba "Mapa".
 *
 * Linhas = quartos agrupados por tipo (status de governança, bloqueios e
 * fora de serviço) + faixa "Sem quarto" por tipo. Colunas = noites
 * (7/14/30), com hoje, fins de semana, feriados e dias já auditados.
 *
 * Interações (pointer events, mouse/caneta/toque):
 *   · arrastar a barra para outro quarto ou para a faixa "Sem quarto";
 *   · arrastar na horizontal para mover as datas;
 *   · puxar a borda esquerda/direita para encurtar/estender;
 *   · arrastar em células livres para criar reserva (ou bloquear quarto);
 *   · clique abre o detalhe; toque abre o menu da reserva.
 * Toda alteração abre <ChangeDialog> com a cotação do servidor
 * (tape_chart_quote_change) e só grava ao confirmar
 * (tape_chart_apply_change), migration 124.
 *
 * Teclado: setas navegam; Enter abre; Espaço pega a reserva e as setas a
 * movem (Shift+←/→ muda a saída), Enter solta; M abre "Mover para…";
 * Esc cancela; PageUp/PageDown trocam a janela; T volta para hoje.
 *
 * Desempenho: linhas memoizadas e janela vertical (só as linhas visíveis
 * são renderizadas). Durante o arrasto o estado só muda quando o alvo
 * muda de célula — nada re-renderiza a cada pixel.
 *
 * Vidro: o contêiner com rolagem é `card-luxury`; modais e menus vão em
 * portal no <body> (backdrop-filter vira containing block de `fixed`).
 */

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CalendarDays, ChevronLeft, ChevronRight, Crown, Keyboard, Lock, MessageSquare,
  MoveRight, Plus, Ban, Users as UsersIcon, Wrench, X, Loader2, ExternalLink, CalendarPlus,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { translateRpcError } from '@/lib/rpc-errors'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { ChangeDialog } from './ChangeDialog'
import {
  BLOCK_LABEL, CHANNEL_STYLE, HK_STYLE, STATUS_STYLE,
  addDaysYmd, brl, diffDays, holidayName, packLanes, parseYmd, ymd,
  type ChangePlan, type ChangeRequest, type Grid, type GridBlock, type GridItem, type GridRoom, type GridRoomType,
} from './tape-utils'

// ─── Layout ──────────────────────────────────────────────────────────

const HEADER_H = 64
const H_GROUP = 34
const H_ROOM = 46
const H_LANE = 40
const H_LANE_EMPTY = 30
const OVERSCAN_PX = 320
const MIN_DAY_W: Record<number, number> = { 7: 96, 14: 58, 30: 38 }
const RANGES = [7, 14, 30] as const
type Range = typeof RANGES[number]

type Row =
  | { kind: 'group'; key: string; type: GridRoomType; height: number }
  | { kind: 'room'; key: string; type: GridRoomType; room: GridRoom; height: number }
  | { kind: 'lane'; key: string; type: GridRoomType; laneIndex: number; items: GridItem[]; height: number }

type DragMode = 'move' | 'resize-l' | 'resize-r'
type DragTarget = { itemId: string; mode: DragMode; rowKey: string; start: number; end: number; keyboard?: boolean }
type Selection = { rowKey: string; anchor: number; end: number }
type Popover =
  | { kind: 'create'; x: number; y: number; rowKey: string; start: number; end: number }
  | { kind: 'item'; x: number; y: number; itemId: string }
  | { kind: 'block'; x: number; y: number; block: GridBlock }

export type TapeCreatePrefill = { checkIn: string; checkOut: string; roomTypeId: string; roomId: string }

type Props = {
  onCreate: (prefill: TapeCreatePrefill) => void
  onChanged?: () => void
}

function isNavigable(r: Row): r is Extract<Row, { kind: 'room' | 'lane' }> {
  return r.kind !== 'group'
}

function itemEditable(it: GridItem, grid: Grid): boolean {
  return grid.can_edit && it.status !== 'checked_out' && it.item_status !== 'checked_out'
}

/** O que o arrasto pode mexer, pela regra do servidor (status + auditoria). */
function itemLocks(it: GridItem, grid: Grid) {
  const closed = grid.closed_through
  const inHouse = it.status === 'checked_in'
  const ciLocked = inHouse || (!!closed && it.check_in <= closed)
  const coLocked = !!closed && it.check_out <= closed
  return { ciLocked, coLocked, inHouse }
}

export default function TapeChart({ onCreate, onChanged }: Props) {
  const { t, tt } = useTheme()
  const router = useRouter()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [range, setRange] = useState<Range>(14)
  const [from, setFrom] = useState(() => addDaysYmd(ymd(new Date()), -1))
  const [colorBy, setColorBy] = useState<'status' | 'channel'>('status')
  const [grid, setGrid] = useState<Grid | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [drag, setDrag] = useState<DragTarget | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [popover, setPopover] = useState<Popover | null>(null)
  const [changeReq, setChangeReq] = useState<ChangeRequest | null>(null)
  const [active, setActive] = useState<{ row: number; day: number }>({ row: 0, day: 1 })
  const [focused, setFocused] = useState(false)
  const [announce, setAnnounce] = useState('')
  const [showHelp, setShowHelp] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ top: 0, height: 800, width: 1000 })

  // ─── Dados ─────────────────────────────────────────────────────────

  const gridLoaded = useRef(false)
  const load = useCallback(async () => {
    if (!propertyId) return
    if (!gridLoaded.current) setLoading(true)
    setRefreshing(true)
    try {
      const { data, error } = await supabase.rpc('tape_chart_grid', {
        p_property_id: propertyId, p_from: from, p_days: range,
      })
      if (error) { toast.error(error.message); return }
      setGrid(data as Grid)
      gridLoaded.current = true
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [propertyId, from, range])

  usePageBootstrap(load, setLoading)

  // ─── Medidas ───────────────────────────────────────────────────────

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => setViewport({ top: el.scrollTop, height: el.clientHeight, width: el.clientWidth })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => { raf = 0; measure() })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { ro.disconnect(); el.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [grid !== null])   // eslint-disable-line react-hooks/exhaustive-deps

  const roomCol = viewport.width < 640 ? 92 : 156
  const days = grid?.days ?? range
  const dayW = Math.max(MIN_DAY_W[range] ?? 40, Math.floor((viewport.width - roomCol) / days))
  const bodyW = roomCol + days * dayW

  const dayList = useMemo(() => Array.from({ length: days }, (_, i) => addDaysYmd(grid?.from ?? from, i)), [grid?.from, from, days])
  const gFrom = grid?.from ?? from
  const today = grid?.today ?? ymd(new Date())
  const todayIdx = diffDays(gFrom, today)

  // ─── Linhas ────────────────────────────────────────────────────────

  const rows: Row[] = useMemo(() => {
    if (!grid) return []
    const out: Row[] = []
    grid.room_types.forEach(type => {
      const rooms = grid.rooms.filter(r => r.room_type_id === type.id)
      const unassigned = grid.items.filter(i => !i.room_id && i.room_type_id === type.id)
      if (rooms.length === 0 && unassigned.length === 0) return
      out.push({ kind: 'group', key: `group:${type.id}`, type, height: H_GROUP })
      rooms.forEach(room => out.push({ kind: 'room', key: `room:${room.id}`, type, room, height: H_ROOM }))
      const { lanes } = packLanes(unassigned)
      if (lanes.length === 0) out.push({ kind: 'lane', key: `lane:${type.id}:0`, type, laneIndex: 0, items: [], height: H_LANE_EMPTY })
      lanes.forEach((items, i) => out.push({ kind: 'lane', key: `lane:${type.id}:${i}`, type, laneIndex: i, items, height: H_LANE }))
    })
    return out
  }, [grid])

  const offsets = useMemo(() => {
    const o: number[] = []; let acc = 0
    rows.forEach(r => { o.push(acc); acc += r.height })
    o.push(acc)
    return o
  }, [rows])
  const totalH = offsets[offsets.length - 1] ?? 0
  const rowIndexByKey = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows])
  const navRows = useMemo(() => rows.map((r, i) => (isNavigable(r) ? i : -1)).filter(i => i >= 0), [rows])

  const itemsByRoom = useMemo(() => {
    const m = new Map<string, GridItem[]>()
    grid?.items.forEach(i => {
      if (!i.room_id) return
      const arr = m.get(i.room_id) ?? []; arr.push(i); m.set(i.room_id, arr)
    })
    return m
  }, [grid])
  const blocksByRoom = useMemo(() => {
    const m = new Map<string, GridBlock[]>()
    grid?.blocks.forEach(b => { const arr = m.get(b.room_id) ?? []; arr.push(b); m.set(b.room_id, arr) })
    return m
  }, [grid])
  const itemById = useMemo(() => new Map((grid?.items ?? []).map(i => [i.id, i])), [grid])

  const availByTypeDay = useMemo(() => {
    const m = new Map<string, number>()
    grid?.availability.forEach(a => m.set(`${a.room_type_id}|${a.date}`, a.available))
    return m
  }, [grid])
  const freeByDay = useMemo(() => {
    const m = new Map<string, number>()
    grid?.availability.forEach(a => m.set(a.date, (m.get(a.date) ?? 0) + a.available))
    return m
  }, [grid])

  // Janela vertical
  const visStart = useMemo(() => {
    const y = viewport.top - OVERSCAN_PX
    let lo = 0, hi = rows.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offsets[mid] <= y) lo = mid; else hi = mid - 1 }
    return Math.max(0, lo)
  }, [viewport.top, offsets, rows.length])
  const visEnd = useMemo(() => {
    const y = viewport.top + viewport.height + OVERSCAN_PX
    let i = visStart
    while (i < rows.length && offsets[i] < y) i++
    return i
  }, [viewport.top, viewport.height, offsets, rows.length, visStart])

  // ─── Geometria ─────────────────────────────────────────────────────

  const rowAtY = useCallback((y: number): number => {
    if (rows.length === 0) return -1
    let lo = 0, hi = rows.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offsets[mid] <= y) lo = mid; else hi = mid - 1 }
    return lo
  }, [rows.length, offsets])

  const pointToCell = useCallback((clientX: number, clientY: number) => {
    const el = bodyRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    const x = clientX - rect.left - roomCol
    const y = clientY - rect.top
    return { x, y, day: Math.floor(x / dayW), row: rowAtY(Math.max(0, Math.min(totalH - 1, y))) }
  }, [roomCol, dayW, rowAtY, totalH])

  const rowKeyToTarget = useCallback((rowKey: string): { roomId: string | null; typeId: string } | null => {
    const r = rows[rowIndexByKey.get(rowKey) ?? -1]
    if (!r || r.kind === 'group') return null
    return r.kind === 'room' ? { roomId: r.room.id, typeId: r.type.id } : { roomId: null, typeId: r.type.id }
  }, [rows, rowIndexByKey])

  const itemRowKey = useCallback((it: GridItem): string => {
    if (it.room_id) return `room:${it.room_id}`
    const r = rows.find(x => x.kind === 'lane' && x.items.some(i => i.id === it.id))
    return r?.key ?? `lane:${it.room_type_id}:0`
  }, [rows])

  /** Conflito local (só para colorir o fantasma; a regra é do servidor). */
  const ghostConflict = useCallback((t: DragTarget): boolean => {
    if (!grid) return false
    const target = rowKeyToTarget(t.rowKey)
    if (!target || !target.roomId) return false
    const ci = addDaysYmd(gFrom, t.start), co = addDaysYmd(gFrom, t.end)
    if ((itemsByRoom.get(target.roomId) ?? []).some(i => i.id !== t.itemId && i.status !== 'checked_out' && i.check_in < co && i.check_out > ci)) return true
    if ((blocksByRoom.get(target.roomId) ?? []).some(b => b.start_date < co && b.end_date >= ci)) return true
    const room = grid.rooms.find(r => r.id === target.roomId)
    return room?.status === 'out_of_order' && !(blocksByRoom.get(room.id)?.length)
  }, [grid, rowKeyToTarget, gFrom, itemsByRoom, blocksByRoom])

  // ─── Conclusão de arrasto/teclado ──────────────────────────────────

  const submitTarget = useCallback((t: DragTarget) => {
    const it = itemById.get(t.itemId)
    const target = rowKeyToTarget(t.rowKey)
    if (!it || !target) { setDrag(null); return }
    const ci = addDaysYmd(gFrom, t.start), co = addDaysYmd(gFrom, t.end)
    const sameRoom = (target.roomId ?? null) === (it.room_id ?? null) && target.typeId === it.room_type_id
    if (sameRoom && ci === it.check_in && co === it.check_out) { setDrag(null); return }
    setChangeReq({
      itemId: it.id,
      roomId: target.roomId,
      unassign: target.roomId === null,
      roomTypeId: target.typeId,
      checkIn: ci, checkOut: co,
    })
    setDrag({ ...t, keyboard: false })   // fantasma fica até fechar a confirmação
  }, [itemById, rowKeyToTarget, gFrom])

  const openMoveDialog = useCallback((it: GridItem) => {
    setPopover(null)
    setChangeReq({ itemId: it.id, roomId: it.room_id, unassign: !it.room_id, roomTypeId: it.room_type_id, checkIn: it.check_in, checkOut: it.check_out })
  }, [])

  const closeChange = useCallback(() => { setChangeReq(null); setDrag(null) }, [])

  const onApplied = useCallback((plan: ChangePlan) => {
    toast.success(`${tt('tape.applied', 'Reserva alterada')} · ${plan.reservation.code}`)
    setChangeReq(null); setDrag(null)
    void load()
    onChanged?.()
  }, [tt, load, onChanged])

  // ─── Pointer ───────────────────────────────────────────────────────

  const pending = useRef<{
    kind: 'item' | 'select'
    pointerId: number; pointerType: string
    startX: number; startY: number; lastX: number; lastY: number
    started: boolean; timer: number | null
    itemId?: string; mode?: DragMode
    origStart: number; origEnd: number; origRowKey: string
    selRowKey?: string; selDay?: number
  } | null>(null)
  const dragRef = useRef<DragTarget | null>(null)
  useEffect(() => { dragRef.current = drag }, [drag])
  const autoScroll = useRef<{ raf: number; vx: number; vy: number }>({ raf: 0, vx: 0, vy: 0 })
  const scrollStart = useRef({ left: 0, top: 0 })
  const selectionRef = useRef<Selection | null>(null)
  useEffect(() => { selectionRef.current = selection }, [selection])

  const computeTarget = useCallback((clientX: number, clientY: number) => {
    const p = pending.current
    if (!p || !grid || p.kind !== 'item' || !p.itemId || !p.mode) return
    const it = itemById.get(p.itemId)
    if (!it) return
    const locks = itemLocks(it, grid)
    const dd = Math.round((clientX - p.startX + (scrollRef.current?.scrollLeft ?? 0) - scrollStart.current.left) / dayW)
    let start = p.origStart, end = p.origEnd, rowKey = p.origRowKey
    if (p.mode === 'move') {
      if (!locks.ciLocked && !locks.coLocked) { start += dd; end += dd }
      const cell = pointToCell(clientX, clientY)
      if (cell) {
        const r = rows[cell.row]
        if (r && isNavigable(r)) {
          // Hospedado não vai para "Sem quarto".
          if (!(locks.inHouse && r.kind === 'lane')) rowKey = r.key
        }
      }
    } else if (p.mode === 'resize-r') {
      if (!locks.coLocked) end = Math.max(start + 1, p.origEnd + dd)
    } else if (p.mode === 'resize-l') {
      if (!locks.ciLocked) start = Math.min(end - 1, p.origStart + dd)
    }
    const cur = dragRef.current
    if (!cur || cur.rowKey !== rowKey || cur.start !== start || cur.end !== end) {
      const next = { itemId: p.itemId, mode: p.mode, rowKey, start, end }
      dragRef.current = next
      setDrag(next)
    }
  }, [grid, itemById, dayW, pointToCell, rows])

  const stopAutoScroll = () => {
    if (autoScroll.current.raf) cancelAnimationFrame(autoScroll.current.raf)
    autoScroll.current = { raf: 0, vx: 0, vy: 0 }
  }
  const tickAutoScroll = useCallback(() => {
    const el = scrollRef.current, p = pending.current
    if (!el || !p) { stopAutoScroll(); return }
    const { vx, vy } = autoScroll.current
    if (vx === 0 && vy === 0) { autoScroll.current.raf = 0; return }
    el.scrollLeft += vx; el.scrollTop += vy
    computeTarget(p.lastX, p.lastY)
    autoScroll.current.raf = requestAnimationFrame(tickAutoScroll)
  }, [computeTarget])

  const updateAutoScroll = useCallback((clientX: number, clientY: number) => {
    const el = scrollRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const edge = 40
    const vx = clientX < r.left + roomCol + edge ? -12 : clientX > r.right - edge ? 12 : 0
    const vy = clientY < r.top + HEADER_H + edge ? -10 : clientY > r.bottom - edge ? 10 : 0
    autoScroll.current.vx = vx; autoScroll.current.vy = vy
    if ((vx || vy) && !autoScroll.current.raf) autoScroll.current.raf = requestAnimationFrame(tickAutoScroll)
  }, [roomCol, tickAutoScroll])

  const preventTouchScroll = useCallback((e: TouchEvent) => {
    if (pending.current?.started) e.preventDefault()
  }, [])

  const beginDrag = useCallback(() => {
    const p = pending.current
    if (!p || p.started) return
    p.started = true
    if (p.kind === 'item' && p.itemId && p.mode) {
      const next = { itemId: p.itemId, mode: p.mode, rowKey: p.origRowKey, start: p.origStart, end: p.origEnd }
      dragRef.current = next
      setDrag(next)
      setPopover(null)
      if (p.pointerType === 'touch' && 'vibrate' in navigator) { try { navigator.vibrate(8) } catch { /* sem vibração */ } }
    }
  }, [])

  const endPointer = useCallback(() => {
    const p = pending.current
    if (p?.timer) window.clearTimeout(p.timer)
    pending.current = null
    stopAutoScroll()
    document.removeEventListener('touchmove', preventTouchScroll)
  }, [preventTouchScroll])

  const onPointerMove = useCallback((e: PointerEvent) => {
    const p = pending.current
    if (!p || e.pointerId !== p.pointerId) return
    p.lastX = e.clientX; p.lastY = e.clientY
    const dist = Math.hypot(e.clientX - p.startX, e.clientY - p.startY)
    if (!p.started) {
      if (p.kind === 'item' && !p.mode) {   // não editável: só clique
        if (dist > 4) pending.current = null
        return
      }
      if (p.pointerType === 'touch') {
        if (dist > 8 && p.timer) { window.clearTimeout(p.timer); p.timer = null; pending.current = null }
        return
      }
      if (dist < 4) return
      beginDrag()
    }
    if (p.kind === 'item') {
      computeTarget(e.clientX, e.clientY)
      updateAutoScroll(e.clientX, e.clientY)
    } else if (p.kind === 'select' && p.selRowKey != null && p.selDay != null) {
      const cell = pointToCell(e.clientX, e.clientY)
      if (!cell) return
      const end = Math.max(Math.max(todayIdx, 0), Math.min(days - 1, cell.day))
      const next = { rowKey: p.selRowKey, anchor: p.selDay, end }
      selectionRef.current = next
      setSelection(s => (s && s.end === end ? s : next))
    }
  }, [beginDrag, computeTarget, updateAutoScroll, pointToCell, todayIdx, days])

  const onPointerUp = useCallback((e: PointerEvent) => {
    const p = pending.current
    if (!p || e.pointerId !== p.pointerId) return
    const wasStarted = p.started
    const kind = p.kind
    const itemId = p.itemId
    const pointerType = p.pointerType
    endPointer()
    if (kind === 'item' && itemId) {
      if (wasStarted) {
        const t = dragRef.current
        if (t) submitTarget(t)
        return
      }
      const it = itemById.get(itemId)
      if (!it) return
      if (pointerType === 'touch') setPopover({ kind: 'item', x: e.clientX, y: e.clientY, itemId })
      else router.push(`/manager/reservations/${it.reservation_id}`)
      return
    }
    if (kind === 'select') {
      const s = selectionRef.current
      if (s) {
        const start = Math.min(s.anchor, s.end), end = Math.max(s.anchor, s.end) + 1
        setPopover({ kind: 'create', x: e.clientX, y: e.clientY, rowKey: s.rowKey, start, end })
      }
    }
  }, [endPointer, submitTarget, itemById, router])

  const onPointerCancel = useCallback((e: PointerEvent) => {
    const p = pending.current
    if (!p || e.pointerId !== p.pointerId) return
    const started = p.started
    endPointer()
    if (started) setDrag(null)
  }, [endPointer])

  useEffect(() => {
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
    }
  }, [onPointerMove, onPointerUp, onPointerCancel])

  const onBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!grid || changeReq) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const target = e.target as HTMLElement
    if (target.closest('[data-no-drag]')) return
    const barEl = target.closest<HTMLElement>('[data-item-id]')
    const blockEl = target.closest<HTMLElement>('[data-block-id]')
    scrollStart.current = { left: scrollRef.current?.scrollLeft ?? 0, top: scrollRef.current?.scrollTop ?? 0 }
    setPopover(null)
    if (blockEl) {
      const b = grid.blocks.find(x => x.id === blockEl.dataset.blockId)
      if (b) setPopover({ kind: 'block', x: e.clientX, y: e.clientY, block: b })
      return
    }
    if (barEl) {
      const it = itemById.get(barEl.dataset.itemId!)
      if (!it) return
      const handle = (target.closest<HTMLElement>('[data-handle]')?.dataset.handle ?? 'body') as 'l' | 'r' | 'body'
      const editable = itemEditable(it, grid)
      const mode: DragMode = handle === 'l' ? 'resize-l' : handle === 'r' ? 'resize-r' : 'move'
      pending.current = {
        kind: 'item', pointerId: e.pointerId, pointerType: e.pointerType,
        startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
        started: false, timer: null,
        itemId: it.id, mode: editable ? mode : undefined,
        origStart: diffDays(gFrom, it.check_in), origEnd: diffDays(gFrom, it.check_out), origRowKey: itemRowKey(it),
      }
      if (editable) {
        document.addEventListener('touchmove', preventTouchScroll, { passive: false })
        if (e.pointerType === 'touch') {
          if (handle !== 'body') beginDrag()
          else pending.current.timer = window.setTimeout(beginDrag, 320)
        }
      }
      return
    }
    // Célula livre → seleção para criar.
    const cell = pointToCell(e.clientX, e.clientY)
    if (!cell || cell.x < 0 || cell.day < 0 || cell.day >= days) return
    const r = rows[cell.row]
    if (!r || !isNavigable(r)) return
    const ni = navRows.indexOf(cell.row)
    if (ni >= 0) setActive({ row: ni, day: cell.day })
    if (!grid.can_edit || cell.day < todayIdx) return
    pending.current = {
      kind: 'select', pointerId: e.pointerId, pointerType: e.pointerType,
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
      started: e.pointerType !== 'touch', timer: null,
      origStart: 0, origEnd: 0, origRowKey: r.key, selRowKey: r.key, selDay: cell.day,
    }
    selectionRef.current = { rowKey: r.key, anchor: cell.day, end: cell.day }
    setSelection(selectionRef.current)
  }

  const onContextMenu = (e: React.MouseEvent) => {
    const barEl = (e.target as HTMLElement).closest<HTMLElement>('[data-item-id]')
    if (!barEl) return
    e.preventDefault()
    setPopover({ kind: 'item', x: e.clientX, y: e.clientY, itemId: barEl.dataset.itemId! })
  }

  // ─── Teclado ───────────────────────────────────────────────────────

  const activeRow = rows[navRows[active.row] ?? -1]
  const itemAtActive = useMemo((): GridItem | undefined => {
    if (!activeRow || activeRow.kind === 'group') return undefined
    const d = addDaysYmd(gFrom, active.day)
    const list = activeRow.kind === 'room' ? (itemsByRoom.get(activeRow.room.id) ?? []) : activeRow.items
    return list.find(i => i.check_in <= d && i.check_out > d)
  }, [activeRow, active.day, gFrom, itemsByRoom])

  const describeActive = useCallback((rowIdx: number, day: number): string => {
    const r = rows[navRows[rowIdx] ?? -1]
    if (!r || r.kind === 'group') return ''
    const d = addDaysYmd(gFrom, day)
    const dayLabel = parseYmd(d).toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })
    const label = r.kind === 'room' ? `${tt('tape.room', 'Quarto')} ${r.room.number}` : `${r.type.name}, ${tt('tape.noRoomLane', 'sem quarto')}`
    const list = r.kind === 'room' ? (itemsByRoom.get(r.room.id) ?? []) : r.items
    const it = list.find(i => i.check_in <= d && i.check_out > d)
    const blk = r.kind === 'room' ? (blocksByRoom.get(r.room.id) ?? []).find(b => b.start_date <= d && b.end_date >= d) : undefined
    const what = it ? `${it.guest_name}, ${it.code}, ${it.nights} ${tt('tape.nights', 'noites')}, ${STATUS_STYLE[it.status]?.label ?? it.status}`
      : blk ? `${BLOCK_LABEL[blk.kind] ?? blk.kind}: ${blk.reason}` : tt('tape.free', 'livre')
    return `${label}, ${dayLabel}: ${what}`
  }, [rows, navRows, gFrom, tt, itemsByRoom, blocksByRoom])

  const scrollCellIntoView = useCallback((rowIdx: number, day: number) => {
    const el = scrollRef.current
    const ri = navRows[rowIdx]
    if (!el || ri == null) return
    const top = offsets[ri], bottom = top + rows[ri].height
    if (top < el.scrollTop) el.scrollTop = top
    else if (bottom > el.scrollTop + el.clientHeight - HEADER_H) el.scrollTop = bottom - el.clientHeight + HEADER_H
    const left = day * dayW, right = left + dayW
    if (left < el.scrollLeft) el.scrollLeft = left
    else if (right > el.scrollLeft + el.clientWidth - roomCol) el.scrollLeft = right - el.clientWidth + roomCol
  }, [navRows, offsets, rows, dayW, roomCol])

  const shiftWindow = useCallback((n: number) => { setFrom(f => addDaysYmd(f, n)) }, [])
  const goToday = useCallback(() => { setFrom(addDaysYmd(today, -1)); setActive(a => ({ ...a, day: 1 })) }, [today])
  const step = range === 30 ? 14 : 7

  const onGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!grid || changeReq) return
    const k = e.key
    const kb = drag?.keyboard ? drag : null

    if (k === 'Escape') {
      if (drag || selection || popover) { e.preventDefault(); e.stopPropagation() }
      setDrag(null); setSelection(null); setPopover(null)
      if (drag) setAnnounce(tt('tape.dragCancelled', 'Movimento cancelado'))
      return
    }

    if (kb) {
      const it = itemById.get(kb.itemId)
      if (!it) return
      const locks = itemLocks(it, grid)
      let { start, end, rowKey } = kb
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const d = k === 'ArrowLeft' ? -1 : 1
        if (e.shiftKey) { if (!locks.coLocked) end = Math.max(start + 1, end + d) }
        else if (!locks.ciLocked && !locks.coLocked) { start += d; end += d }
      } else if (k === 'ArrowUp' || k === 'ArrowDown') {
        const cur = navRows.indexOf(rowIndexByKey.get(rowKey) ?? -1)
        let ni = cur + (k === 'ArrowUp' ? -1 : 1)
        while (ni >= 0 && ni < navRows.length) {
          const r = rows[navRows[ni]]
          if (!(locks.inHouse && r.kind === 'lane')) break
          ni += k === 'ArrowUp' ? -1 : 1
        }
        if (ni >= 0 && ni < navRows.length) rowKey = rows[navRows[ni]].key
      } else if (k === 'Enter') {
        e.preventDefault(); submitTarget(kb); return
      } else return
      e.preventDefault()
      const next = { ...kb, start, end, rowKey }
      setDrag(next)
      const tgt = rowKeyToTarget(rowKey)
      const room = tgt?.roomId ? grid.rooms.find(r => r.id === tgt.roomId)?.number : tt('tape.noRoom', 'sem quarto')
      setAnnounce(`${room ?? ''}, ${parseYmd(addDaysYmd(gFrom, start)).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })} → ${parseYmd(addDaysYmd(gFrom, end)).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}`)
      return
    }

    let { row, day } = active
    if (k === 'ArrowUp') row = Math.max(0, row - 1)
    else if (k === 'ArrowDown') row = Math.min(navRows.length - 1, row + 1)
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      day += k === 'ArrowLeft' ? -1 : 1
      if (day < 0) { shiftWindow(-step); day += step }
      else if (day >= days) { shiftWindow(step); day -= step }
      if (e.shiftKey && grid.can_edit) {
        const r = rows[navRows[row]]
        if (r) setSelection(s => (s && s.rowKey === r.key ? { ...s, end: day } : { rowKey: r.key, anchor: active.day, end: day }))
      } else setSelection(null)
    } else if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); shiftWindow(k === 'PageUp' ? -step : step); return }
    else if (k === 'Home' || k.toLowerCase() === 't') { e.preventDefault(); goToday(); return }
    else if (k === 'Enter') {
      e.preventDefault()
      if (itemAtActive) { router.push(`/manager/reservations/${itemAtActive.reservation_id}`); return }
      const r = rows[navRows[row]]
      if (!r || !isNavigable(r) || !grid.can_edit) return
      const s = selection && selection.rowKey === r.key ? selection : { rowKey: r.key, anchor: day, end: day }
      const start = Math.max(Math.min(s.anchor, s.end), todayIdx), end = Math.max(s.anchor, s.end) + 1
      if (end <= start) return
      const tgt = rowKeyToTarget(r.key)
      if (tgt) onCreate({ checkIn: addDaysYmd(gFrom, start), checkOut: addDaysYmd(gFrom, end), roomTypeId: tgt.typeId, roomId: tgt.roomId ?? '' })
      setSelection(null)
      return
    } else if (k === ' ' || k === 'Spacebar') {
      e.preventDefault()
      if (itemAtActive && itemEditable(itemAtActive, grid)) {
        setDrag({
          itemId: itemAtActive.id, mode: 'move', keyboard: true, rowKey: itemRowKey(itemAtActive),
          start: diffDays(gFrom, itemAtActive.check_in), end: diffDays(gFrom, itemAtActive.check_out),
        })
        setAnnounce(tt('tape.pickedUp', 'Reserva selecionada. Setas movem, Shift com setas muda a saída, Enter confirma, Esc cancela.'))
      }
      return
    } else if (k.toLowerCase() === 'm' || k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) {
      e.preventDefault()
      if (itemAtActive && itemEditable(itemAtActive, grid)) openMoveDialog(itemAtActive)
      return
    } else if (k === '?') { setShowHelp(v => !v); return }
    else return

    e.preventDefault()
    setActive({ row, day })
    scrollCellIntoView(row, day)
    setAnnounce(describeActive(row, day))
  }

  // ─── Ações de menu ─────────────────────────────────────────────────

  const createFromPopover = (p: Extract<Popover, { kind: 'create' }>) => {
    const tgt = rowKeyToTarget(p.rowKey)
    setPopover(null); setSelection(null)
    if (!tgt) return
    onCreate({ checkIn: addDaysYmd(gFrom, p.start), checkOut: addDaysYmd(gFrom, p.end), roomTypeId: tgt.typeId, roomId: tgt.roomId ?? '' })
  }

  const [blockForm, setBlockForm] = useState<{ kind: string; reason: string; saving: boolean }>({ kind: 'maintenance', reason: '', saving: false })
  const blockFromPopover = async (p: Extract<Popover, { kind: 'create' }>) => {
    const tgt = rowKeyToTarget(p.rowKey)
    if (!tgt?.roomId) return
    if (blockForm.reason.trim().length < 3) { toast.error(tt('tape.blockReasonRequired', 'Informe o motivo (3 letras ou mais).')); return }
    setBlockForm(f => ({ ...f, saving: true }))
    try {
      const { data, error } = await supabase.rpc('block_room', {
        p_room_id: tgt.roomId, p_start_date: addDaysYmd(gFrom, p.start), p_end_date: addDaysYmd(gFrom, p.end - 1),
        p_kind: blockForm.kind, p_reason: blockForm.reason.trim(), p_notes: null,
      })
      if (error) {
        toast.error(/room_has_active_reservations/.test(error.message)
          ? tt('tape.blockHasRes', 'O quarto tem reserva nessas datas. Mova a reserva antes de bloquear.')
          : translateRpcError(error, t))
        return
      }
      if ((data as { ok?: boolean } | null)?.ok === false) { toast.error(tt('tape.applyError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
      toast.success(tt('tape.blocked', 'Quarto bloqueado'))
      setPopover(null); setSelection(null); setBlockForm({ kind: 'maintenance', reason: '', saving: false })
      void load()
    } finally {
      setBlockForm(f => ({ ...f, saving: false }))
    }
  }

  const releaseBlock = async (b: GridBlock) => {
    const { data, error } = await supabase.rpc('unblock_room', { p_block_id: b.id, p_reason: 'Liberado no mapa de reservas' })
    if (error || (data as { ok?: boolean } | null)?.ok === false) {
      toast.error(error?.message ?? tt('tape.applyError', 'Não foi possível salvar. Tente de novo em um momento.')); return
    }
    toast.success(tt('tape.unblocked', 'Bloqueio liberado'))
    setPopover(null)
    void load()
  }

  // Esc global fecha menu/seleção mesmo sem foco na grade.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (pending.current?.started) { endPointer(); setDrag(null) }
      setPopover(null); setSelection(null)
      if (dragRef.current?.keyboard) setDrag(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [endPointer])

  // ─── Render ────────────────────────────────────────────────────────

  if (loading && !grid) {
    return (
      <div className="card-luxury p-4 space-y-2" aria-busy="true">
        <span className="sr-only">{tt('common.loading', 'Carregando…')}</span>
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex gap-3 items-center">
            <div className="h-8 w-24 rounded-full skeleton-shimmer bg-bone-200" />
            <div className="h-8 flex-1 rounded-full skeleton-shimmer bg-bone-200" style={{ marginLeft: `${(i * 37) % 120}px`, maxWidth: `${50 + ((i * 53) % 40)}%` }} />
          </div>
        ))}
      </div>
    )
  }
  if (!grid) {
    return (
      <div className="card-luxury p-10 text-center">
        <p className="font-display text-[18px] text-ink-500">{tt('tape.loadError', 'Não foi possível carregar o mapa. Tente de novo em um momento.')}</p>
        <button onClick={() => void load()} className="cc-btn-secondary mt-4">{tt('tape.retry', 'Tentar de novo')}</button>
      </div>
    )
  }

  const visibleRows = rows.slice(visStart, visEnd)
  const toYmdLabel = parseYmd(addDaysYmd(gFrom, days - 1))
  const rangeLabel = `${parseYmd(gFrom).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })} – ${toYmdLabel.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short', year: 'numeric' })}`
  const legend = colorBy === 'status'
    ? (['tentative', 'confirmed', 'checked_in', 'checked_out'] as const).map(s => ({ key: s, label: STATUS_STYLE[s].label, dot: STATUS_STYLE[s].dot }))
    : Object.entries(CHANNEL_STYLE).filter(([k]) => grid.items.some(i => i.channel === k)).map(([k, v]) => ({ key: k, label: v.label, dot: v.dot }))
  const activeCellRow = navRows[active.row]

  return (
    <div className="space-y-3">
      {/* Barra de ferramentas */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button type="button" onClick={() => shiftWindow(-step)} className="cc-btn-ghost !p-2 rounded-full" aria-label={tt('tape.prev', 'Período anterior')}>
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>
          <button type="button" onClick={goToday} className="cc-btn-secondary !py-1.5 !px-3 !text-xs">{tt('tape.today', 'Hoje')}</button>
          <button type="button" onClick={() => shiftWindow(step)} className="cc-btn-ghost !p-2 rounded-full" aria-label={tt('tape.next', 'Próximo período')}>
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
          <label className="relative inline-flex items-center gap-1.5 glass-subtle rounded-full px-3 py-1.5 text-xs text-ink-600 cursor-pointer">
            <CalendarDays size={14} strokeWidth={1.5} />
            <span className="tabular-nums">{rangeLabel}</span>
            <input
              type="date" value={gFrom} aria-label={tt('tape.pickDate', 'Escolher data inicial')}
              onChange={e => e.target.value && setFrom(e.target.value)}
              className="absolute inset-0 opacity-0 cursor-pointer"
            />
          </label>
          {refreshing && <Loader2 size={14} strokeWidth={1.5} className="animate-spin text-ink-400" aria-label={tt('common.loading', 'Carregando…')} />}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="inline-flex gap-1 p-1 rounded-full glass-subtle" role="group" aria-label={tt('tape.range', 'Período')}>
            {RANGES.map(r => (
              <button
                key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}
                className={cn('px-3 py-1 text-xs rounded-full transition-colors duration-mh-fast ease-mh tabular-nums',
                  range === r ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700')}
              >
                {r} {tt('tape.daysShort', 'dias')}
              </button>
            ))}
          </div>
          <div className="inline-flex gap-1 p-1 rounded-full glass-subtle" role="group" aria-label={tt('tape.colorBy', 'Cor por')}>
            {(['status', 'channel'] as const).map(c => (
              <button
                key={c} type="button" aria-pressed={colorBy === c} onClick={() => setColorBy(c)}
                className={cn('px-3 py-1 text-xs rounded-full transition-colors duration-mh-fast ease-mh',
                  colorBy === c ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700')}
              >
                {c === 'status' ? tt('tape.byStatus', 'Status') : tt('tape.byChannel', 'Canal')}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setShowHelp(v => !v)} aria-expanded={showHelp} className="cc-btn-ghost !p-2 rounded-full" aria-label={tt('tape.shortcuts', 'Atalhos de teclado')}>
            <Keyboard size={16} strokeWidth={1.5} />
          </button>
          <Link href="/manager/yearly-map" className="mono-label !text-[10.5px] hover:!text-ink-700 inline-flex items-center gap-1 px-2">
            {tt('tape.yearly', 'Mapa anual')} <ExternalLink size={11} strokeWidth={1.5} />
          </Link>
        </div>
      </div>

      {showHelp && (
        <div className="glass-subtle rounded-[16px] p-3.5 text-[12px] text-ink-600 grid sm:grid-cols-2 gap-x-6 gap-y-1">
          <p><Kbd>←↑→↓</Kbd> {tt('tape.helpNav', 'navegar pelas células')}</p>
          <p><Kbd>Enter</Kbd> {tt('tape.helpEnter', 'abrir reserva ou criar na célula livre')}</p>
          <p><Kbd>Espaço</Kbd> {tt('tape.helpSpace', 'pegar a reserva; setas movem, Enter solta')}</p>
          <p><Kbd>Shift</Kbd>+<Kbd>←→</Kbd> {tt('tape.helpShift', 'mudar a saída / estender seleção')}</p>
          <p><Kbd>M</Kbd> {tt('tape.helpMove', 'Mover para… (quarto e datas)')}</p>
          <p><Kbd>Esc</Kbd> {tt('tape.helpEsc', 'cancelar arrasto ou seleção')}</p>
          <p><Kbd>PgUp</Kbd>/<Kbd>PgDn</Kbd> {tt('tape.helpPage', 'período anterior/próximo')} · <Kbd>T</Kbd> {tt('tape.today', 'Hoje')}</p>
          <p>{tt('tape.helpTouch', 'No tablet: segure a reserva para arrastar; toque abre o menu.')}</p>
        </div>
      )}

      {/* Grade */}
      <div
        ref={scrollRef}
        className="card-luxury !p-0 overflow-auto relative select-none outline-none focus-visible:ring-2 focus-visible:ring-clay-400/60"
        style={{ maxHeight: 'calc(100vh - 260px)', minHeight: 320 }}
        role="grid"
        aria-label={tt('tape.title', 'Mapa de reservas')}
        aria-rowcount={navRows.length}
        aria-colcount={days}
        aria-describedby="tape-help-sr"
        tabIndex={0}
        onKeyDown={onGridKeyDown}
        onFocus={() => { setFocused(true); if (!announce) setAnnounce(describeActive(active.row, active.day)) }}
        onBlur={() => setFocused(false)}
        onContextMenu={onContextMenu}
      >
        <div style={{ width: bodyW, minWidth: '100%' }}>
          {/* Cabeçalho de dias */}
          <div className="sticky top-0 z-30 flex bg-mh-surface/95 border-b border-bone-200" style={{ height: HEADER_H }}>
            <div className="sticky left-0 z-10 bg-mh-surface/95 border-r border-bone-200 px-3 flex flex-col justify-center shrink-0" style={{ width: roomCol }}>
              <span className="kicker !text-[10px]">{tt('tape.rooms', 'Quartos')}</span>
              <span className="mono-label !text-[9.5px] mt-0.5">{tt('tape.free', 'livres')} / {tt('tape.night', 'noite')}</span>
            </div>
            {dayList.map((d, i) => {
              const dt = parseYmd(d)
              const isToday = d === today
              const wk = dt.getDay() === 0 || dt.getDay() === 6
              const hol = holidayName(d)
              const free = freeByDay.get(d) ?? 0
              const audited = !!grid.closed_through && d <= grid.closed_through
              return (
                <div
                  key={d}
                  className={cn('shrink-0 flex flex-col items-center justify-center border-r border-bone-200/70 relative',
                    wk && 'bg-sage-500/[0.05]', hol && 'bg-clay-400/[0.07]', isToday && 'bg-clay-400/[0.12]')}
                  style={{ width: dayW }}
                  title={[hol, audited ? tt('tape.audited', 'Dia auditado') : null].filter(Boolean).join(' · ') || undefined}
                >
                  {(i === 0 || dt.getDate() === 1) && (
                    <span className="absolute top-0.5 left-1 mono-label !text-[8.5px] !tracking-[0.12em]">
                      {dt.toLocaleDateString(getBcpLocaleNow(), { month: 'short' }).replace('.', '')}
                    </span>
                  )}
                  <span className={cn('mono-label !text-[9.5px]', isToday && '!text-clay-600')}>
                    {dt.toLocaleDateString(getBcpLocaleNow(), { weekday: dayW > 70 ? 'short' : 'narrow' }).replace('.', '')}
                  </span>
                  <span className={cn('font-mono tabular-nums text-[13px] leading-tight text-ink-700', isToday && 'font-semibold text-clay-600')}>
                    {dt.getDate()}
                    {hol && <span className="inline-block w-1 h-1 rounded-full bg-clay-500 align-top ml-0.5" aria-hidden />}
                  </span>
                  <span className={cn('font-mono text-[10px] tabular-nums mt-0.5', free < 0 ? 'text-status-alert-text font-semibold' : free === 0 ? 'text-clay-600' : 'text-ink-400')}>
                    {audited ? <Lock size={9} strokeWidth={1.5} className="inline -mt-0.5" aria-label={tt('tape.audited', 'Dia auditado')} /> : free}
                  </span>
                </div>
              )
            })}
          </div>

          {/* Corpo */}
          <div
            ref={bodyRef}
            className="relative"
            style={{ height: totalH, touchAction: drag && !drag.keyboard ? 'none' : 'pan-x pan-y' }}
            onPointerDown={onBodyPointerDown}
          >
            {/* Colunas: fim de semana, feriado, hoje, auditado */}
            <div aria-hidden className="absolute top-0 bottom-0 pointer-events-none flex" style={{ left: roomCol }}>
              {dayList.map(d => {
                const dt = parseYmd(d)
                const wk = dt.getDay() === 0 || dt.getDay() === 6
                const audited = !!grid.closed_through && d <= grid.closed_through
                return (
                  <div
                    key={d}
                    className={cn('h-full border-r border-bone-200/60 shrink-0',
                      wk && 'bg-sage-500/[0.04]', holidayName(d) && 'bg-clay-400/[0.05]',
                      d === today && 'bg-clay-400/[0.08] border-l-2 border-l-clay-400/60',
                      )}
                    style={{
                      width: dayW,
                      backgroundImage: audited ? 'repeating-linear-gradient(135deg, transparent 0 7px, rgba(14,42,51,0.045) 7px 9px)' : undefined,
                    }}
                  />
                )
              })}
            </div>

            {visibleRows.map((row, i) => {
              const idx = visStart + i
              const top = offsets[idx]
              if (row.kind === 'group') {
                return (
                  <GroupRow
                    key={row.key} row={row} top={top} roomCol={roomCol} dayW={dayW} dayList={dayList}
                    avail={availByTypeDay} roomsCount={grid.rooms.filter(r => r.room_type_id === row.type.id).length}
                  />
                )
              }
              const items = row.kind === 'room' ? (itemsByRoom.get(row.room.id) ?? []) : row.items
              const blocks = row.kind === 'room' ? (blocksByRoom.get(row.room.id) ?? []) : undefined
              return (
                <ItemRow
                  key={row.key} row={row} top={top} roomCol={roomCol} dayW={dayW} days={days} from={gFrom} today={today}
                  items={items} blocks={blocks} colorBy={colorBy} grid={grid}
                  draggingId={drag?.itemId ?? null}
                />
              )
            })}

            {/* Seleção para criar */}
            {selection && (() => {
              const ri = rowIndexByKey.get(selection.rowKey)
              if (ri == null) return null
              const s = Math.min(selection.anchor, selection.end), e = Math.max(selection.anchor, selection.end) + 1
              return (
                <div
                  aria-hidden
                  className="absolute rounded-[10px] border-2 border-dashed border-clay-400 bg-clay-400/[0.12] pointer-events-none flex items-center justify-center"
                  style={{ top: offsets[ri] + 4, height: rows[ri].height - 8, left: roomCol + s * dayW + 2, width: (e - s) * dayW - 4 }}
                >
                  <span className="mono-label !text-[10px] !text-clay-700 dark:!text-clay-200">
                    {e - s} {e - s === 1 ? tt('tape.night', 'noite') : tt('tape.nights', 'noites')}
                  </span>
                </div>
              )
            })()}

            {/* Fantasma do arrasto */}
            {drag && (() => {
              const ri = rowIndexByKey.get(drag.rowKey)
              const it = itemById.get(drag.itemId)
              if (ri == null || !it) return null
              const bad = ghostConflict(drag)
              const s = Math.max(drag.start, 0), e = Math.min(drag.end, days)
              const n = drag.end - drag.start
              return (
                <div
                  aria-hidden
                  className={cn('absolute rounded-full border-2 border-dashed pointer-events-none flex items-center gap-1.5 px-2.5 text-[11px] font-medium shadow-cc-md z-20',
                    bad ? 'border-status-alert bg-status-alert-soft/80 text-status-alert-text' : 'border-clay-500 bg-mh-surface/85 text-ink-700')}
                  style={{ top: offsets[ri] + 5, height: rows[ri].height - 10, left: roomCol + s * dayW + 2, width: Math.max((e - s) * dayW - 4, 24) }}
                >
                  <MoveRight size={12} strokeWidth={1.5} className="shrink-0" />
                  <span className="truncate">{it.guest_name}</span>
                  <span className="mono-label !text-[9.5px] shrink-0">· {n}{tt('tape.nightAbbr', 'n')}</span>
                </div>
              )
            })()}

            {/* Célula ativa (teclado) */}
            {focused && activeCellRow != null && rows[activeCellRow] && !drag?.keyboard && (
              <div
                aria-hidden
                className="absolute pointer-events-none rounded-[8px] ring-2 ring-clay-500 ring-offset-0 z-20"
                style={{ top: offsets[activeCellRow] + 2, height: rows[activeCellRow].height - 4, left: roomCol + active.day * dayW + 1, width: dayW - 2 }}
              />
            )}
          </div>
        </div>
      </div>

      {/* Legenda */}
      <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11.5px] text-ink-500">
        {legend.map(l => (
          <span key={l.key} className="inline-flex items-center gap-1.5"><span className={cn('w-2.5 h-2.5 rounded-full', l.dot)} />{l.label}</span>
        ))}
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm border border-dashed border-status-alert-border bg-status-alert-soft" />{tt('tape.legendBlock', 'Bloqueio')}</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-clay-500" />{tt('tape.legendHoliday', 'Feriado')}</span>
        <span className="inline-flex items-center gap-1.5"><Lock size={11} strokeWidth={1.5} />{tt('tape.legendAudited', 'Auditado')}</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-clay-500 ring-2 ring-clay-200" />{tt('tape.legendBalance', 'Saldo em aberto')}</span>
        {grid.can_edit && <span className="mono-label !text-[10px] ml-auto">{tt('tape.hint', 'Arraste para mover · puxe as bordas para mudar datas · arraste em células livres para criar')}</span>}
      </div>

      <p id="tape-help-sr" className="sr-only">
        {tt('tape.srHelp', 'Use as setas para navegar. Enter abre a reserva ou cria uma nova na célula livre. Espaço pega a reserva para mover com as setas. M abre Mover para. Esc cancela.')}
      </p>
      <p className="sr-only" aria-live="polite" aria-atomic="true">{announce}</p>

      {/* Menus (portal: fora do vidro) */}
      {popover && (
        <PopoverPortal x={popover.x} y={popover.y} onClose={() => { setPopover(null); setSelection(null) }}>
          {popover.kind === 'create' && (() => {
            const tgt = rowKeyToTarget(popover.rowKey)
            const r = rows[rowIndexByKey.get(popover.rowKey) ?? -1]
            const n = popover.end - popover.start
            const ci = addDaysYmd(gFrom, popover.start), co = addDaysYmd(gFrom, popover.end)
            return (
              <div className="w-[264px]">
                <p className="kicker">{r?.kind === 'room' ? `${tt('tape.room', 'Quarto')} ${r.room.number}` : tt('tape.noRoomLane', 'Sem quarto')} · {r?.type.name}</p>
                <p className="text-[13px] text-ink-700 mt-1">
                  {parseYmd(ci).toLocaleDateString(getBcpLocaleNow(), { weekday: 'short', day: '2-digit', month: 'short' })}
                  {' → '}
                  {parseYmd(co).toLocaleDateString(getBcpLocaleNow(), { weekday: 'short', day: '2-digit', month: 'short' })}
                </p>
                <p className="mono-label !text-[10px] mt-0.5">{n} {n === 1 ? tt('tape.night', 'noite') : tt('tape.nights', 'noites')}</p>
                <button type="button" autoFocus onClick={() => createFromPopover(popover)} className="cc-btn-primary w-full mt-3 inline-flex items-center justify-center gap-2 !py-2 !text-sm">
                  <Plus size={15} strokeWidth={1.5} /> {tt('tape.newReservation', 'Nova reserva')}
                </button>
                {tgt?.roomId && (
                  <details className="mt-2 group">
                    <summary className="cursor-pointer list-none text-[12.5px] text-ink-500 hover:text-ink-700 inline-flex items-center gap-1.5 py-1">
                      <Ban size={13} strokeWidth={1.5} /> {tt('tape.blockRoom', 'Bloquear quarto')}
                    </summary>
                    <div className="mt-2 space-y-2">
                      <select value={blockForm.kind} onChange={e => setBlockForm(f => ({ ...f, kind: e.target.value }))} className="cc-input !py-1.5 !text-sm w-full" aria-label={tt('tape.blockKind', 'Tipo de bloqueio')}>
                        {Object.entries(BLOCK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      <input value={blockForm.reason} onChange={e => setBlockForm(f => ({ ...f, reason: e.target.value }))} placeholder={tt('tape.blockReason', 'Motivo')} className="cc-input !py-1.5 !text-sm w-full" />
                      <button type="button" disabled={blockForm.saving} onClick={() => void blockFromPopover(popover)} className="cc-btn-secondary w-full !py-1.5 !text-sm inline-flex items-center justify-center gap-2">
                        {blockForm.saving && <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />}
                        {tt('tape.blockConfirm', 'Bloquear')}
                      </button>
                    </div>
                  </details>
                )}
              </div>
            )
          })()}
          {popover.kind === 'item' && (() => {
            const it = itemById.get(popover.itemId)
            if (!it) return null
            const editable = itemEditable(it, grid)
            const locks = itemLocks(it, grid)
            return (
              <div className="w-[264px]">
                <p className="kicker">{it.code} · {STATUS_STYLE[it.status]?.label}</p>
                <p className="font-display text-[17px] text-ink-700 mt-1 leading-tight">{it.guest_name}</p>
                <p className="mono-label !text-[10px] mt-1">
                  {parseYmd(it.check_in).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })} → {parseYmd(it.check_out).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                  {' · '}{it.nights} {it.nights === 1 ? tt('tape.night', 'noite') : tt('tape.nights', 'noites')}
                  {' · '}{CHANNEL_STYLE[it.channel]?.label ?? it.channel}
                </p>
                {!it.confidential || it.total != null ? (
                  <p className="text-[12.5px] text-ink-600 mt-1.5">
                    {brl(it.total)}{it.balance != null && it.balance > 0.01 && <span className="text-clay-600"> · {tt('tape.balance', 'saldo')} {brl(it.balance)}</span>}
                  </p>
                ) : null}
                <div className="mt-3 grid gap-1.5">
                  <button type="button" autoFocus onClick={() => router.push(`/manager/reservations/${it.reservation_id}`)} className="cc-btn-secondary !py-1.5 !text-sm inline-flex items-center justify-center gap-2">
                    <ExternalLink size={14} strokeWidth={1.5} /> {tt('tape.open', 'Abrir reserva')}
                  </button>
                  {editable && (
                    <button type="button" onClick={() => openMoveDialog(it)} className="cc-btn-secondary !py-1.5 !text-sm inline-flex items-center justify-center gap-2">
                      <MoveRight size={14} strokeWidth={1.5} /> {tt('tape.moveTo', 'Mover para…')}
                    </button>
                  )}
                  {editable && !locks.coLocked && (
                    <button
                      type="button"
                      onClick={() => { setPopover(null); setChangeReq({ itemId: it.id, roomId: it.room_id, unassign: !it.room_id, roomTypeId: it.room_type_id, checkIn: it.check_in, checkOut: addDaysYmd(it.check_out, 1) }) }}
                      className="cc-btn-ghost !py-1.5 !text-sm inline-flex items-center justify-center gap-2"
                    >
                      <CalendarPlus size={14} strokeWidth={1.5} /> {tt('tape.extendOne', 'Estender 1 noite')}
                    </button>
                  )}
                </div>
              </div>
            )
          })()}
          {popover.kind === 'block' && (
            <div className="w-[248px]">
              <p className="kicker">{BLOCK_LABEL[popover.block.kind] ?? popover.block.kind}</p>
              <p className="text-[14px] text-ink-700 mt-1">{popover.block.reason}</p>
              <p className="mono-label !text-[10px] mt-1">
                {parseYmd(popover.block.start_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })} → {parseYmd(popover.block.end_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
              </p>
              {grid.can_override && (
                <button type="button" autoFocus onClick={() => void releaseBlock(popover.block)} className="cc-btn-secondary w-full mt-3 !py-1.5 !text-sm">
                  {tt('tape.release', 'Liberar bloqueio')}
                </button>
              )}
            </div>
          )}
        </PopoverPortal>
      )}

      <ChangeDialog request={changeReq} grid={grid} onClose={closeChange} onApplied={onApplied} />
    </div>
  )
}

// ─── Linhas memoizadas ───────────────────────────────────────────────

const GroupRow = memo(function GroupRow({ row, top, roomCol, dayW, dayList, avail, roomsCount }: {
  row: Extract<Row, { kind: 'group' }>; top: number; roomCol: number; dayW: number; dayList: string[]
  avail: Map<string, number>; roomsCount: number
}) {
  return (
    <div role="presentation" className="absolute left-0 right-0 flex items-stretch border-b border-bone-200 bg-sage-500/[0.04]" style={{ top, height: row.height }}>
      <div className="sticky left-0 z-10 bg-mh-surface/95 border-r border-bone-200 px-3 flex items-center gap-2 shrink-0" style={{ width: roomCol }}>
        <span className="font-display text-[14px] text-ink-700 truncate">{row.type.name}</span>
        <span className="mono-label !text-[9.5px] shrink-0">{roomsCount}</span>
      </div>
      {dayList.map(d => {
        const a = avail.get(`${row.type.id}|${d}`) ?? 0
        return (
          <div key={d} className="shrink-0 flex items-center justify-center" style={{ width: dayW }}>
            <span className={cn('font-mono text-[10.5px] tabular-nums',
              a < 0 ? 'text-status-alert-text font-semibold' : a === 0 ? 'text-clay-600' : 'text-ink-400')}
              title={a < 0 ? `Overbooking +${-a}` : `${a} livre(s)`}
            >
              {a}
            </span>
          </div>
        )
      })}
    </div>
  )
})

const ItemRow = memo(function ItemRow({
  row, top, roomCol, dayW, days, from, today, items, blocks, colorBy, grid, draggingId,
}: {
  row: Extract<Row, { kind: 'room' | 'lane' }>; top: number; roomCol: number; dayW: number; days: number
  from: string; today: string; items: GridItem[]; blocks?: GridBlock[]; colorBy: 'status' | 'channel'
  grid: Grid; draggingId: string | null
}) {
  const { tt } = useTheme()
  const isRoom = row.kind === 'room'
  const room = isRoom ? row.room : null
  const hk = room ? HK_STYLE[room.housekeeping_status] : null
  const ooo = room && (room.status === 'out_of_order' || room.status === 'maintenance') && !(blocks?.length)
  const todayIdx = diffDays(from, today)

  return (
    <div
      role="row"
      className={cn('absolute left-0 right-0 flex border-b', isRoom ? 'border-bone-200' : 'border-bone-200/60 bg-ink-700/[0.02]')}
      style={{ top, height: row.height }}
    >
      <div
        role="rowheader"
        className="sticky left-0 z-10 bg-mh-surface/95 border-r border-bone-200 px-3 flex items-center gap-2 shrink-0"
        style={{ width: roomCol }}
      >
        {room ? (
          <>
            <span className="font-mono text-[13.5px] font-medium tabular-nums text-ink-700">{room.number}</span>
            {hk && <span className={cn('w-2 h-2 rounded-full shrink-0', hk.dot)} title={hk.label} aria-label={hk.label} />}
            <span className="mono-label !text-[9px] truncate hidden sm:inline">{hk?.label}</span>
            {(room.status === 'maintenance' || room.status === 'out_of_order') && (
              <Wrench size={12} strokeWidth={1.5} className="text-status-alert-text shrink-0 ml-auto" aria-label={tt('tape.ooo', 'fora de serviço')} />
            )}
          </>
        ) : (
          <span className="mono-label !text-[9.5px] truncate" title={tt('tape.laneHint', 'Reservas sem quarto atribuído')}>
            {row.kind === 'lane' && row.laneIndex === 0 ? tt('tape.noRoomLane', 'Sem quarto') : ''}
          </span>
        )}
      </div>

      <div className="relative shrink-0" style={{ width: days * dayW }}>
        {/* Fora de serviço sem data: hachura de hoje em diante */}
        {ooo && todayIdx < days && (
          <div
            className="absolute inset-y-1.5 rounded-[10px] border border-dashed border-status-alert-border text-status-alert-text text-[10.5px] flex items-center px-2"
            style={{
              left: Math.max(todayIdx, 0) * dayW + 2, right: 2,
              backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 6px, rgba(178,58,72,0.10) 6px 12px)',
            }}
          >
            <span className="truncate">{room?.status === 'maintenance' ? tt('tape.maintenanceNow', 'Em manutenção') : tt('tape.oooNoDate', 'Fora de serviço (sem data)')}</span>
          </div>
        )}
        {blocks?.map(b => {
          const s = Math.max(diffDays(from, b.start_date), 0)
          const e = Math.min(diffDays(from, b.end_date) + 1, days)
          if (e <= 0 || s >= days) return null
          return (
            <button
              type="button" tabIndex={-1} key={b.id} data-block-id={b.id}
              className="absolute inset-y-1.5 rounded-[10px] border border-dashed border-status-alert-border text-status-alert-text text-[10.5px] flex items-center gap-1 px-2 overflow-hidden whitespace-nowrap"
              style={{
                left: s * dayW + 2, width: (e - s) * dayW - 4,
                backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 6px, rgba(178,58,72,0.12) 6px 12px)',
              }}
              title={`${BLOCK_LABEL[b.kind] ?? b.kind}: ${b.reason}`}
            >
              <Ban size={11} strokeWidth={1.5} className="shrink-0" />
              <span className="truncate">{b.reason}</span>
            </button>
          )
        })}
        {items.map(it => (
          <Bar key={it.id} it={it} dayW={dayW} days={days} from={from} colorBy={colorBy} grid={grid} dimmed={draggingId === it.id} height={row.height} />
        ))}
        {row.kind === 'lane' && items.length === 0 && (
          <span className="absolute inset-y-0 left-2 flex items-center mono-label !text-[9.5px] opacity-60 pointer-events-none">
            {tt('tape.laneEmpty', 'Arraste aqui para tirar do quarto')}
          </span>
        )}
      </div>
    </div>
  )
})

const Bar = memo(function Bar({ it, dayW, days, from, colorBy, grid, dimmed, height }: {
  it: GridItem; dayW: number; days: number; from: string; colorBy: 'status' | 'channel'
  grid: Grid; dimmed: boolean; height: number
}) {
  const { tt } = useTheme()
  const s0 = diffDays(from, it.check_in), e0 = diffDays(from, it.check_out)
  if (e0 <= 0 || s0 >= days) return null
  const s = Math.max(s0, 0), e = Math.min(e0, days)
  const clipL = s0 < 0, clipR = e0 > days
  const width = (e - s) * dayW - 4
  const style = colorBy === 'status' ? STATUS_STYLE[it.status] : (CHANNEL_STYLE[it.channel] ?? CHANNEL_STYLE.other)
  const editable = itemEditable(it, grid)
  const locks = itemLocks(it, grid)
  const owes = it.balance != null && it.balance > 0.01 && it.status !== 'checked_out'
  const label = `${it.guest_name}, ${it.code}, ${it.nights} ${it.nights === 1 ? 'noite' : 'noites'}, ${STATUS_STYLE[it.status]?.label ?? it.status}${it.total != null ? `, ${brl(it.total)}` : ''}${owes ? `, saldo ${brl(it.balance)}` : ''}`

  return (
    <div
      role="gridcell"
      aria-label={label}
      data-item-id={it.id}
      className={cn(
        'absolute flex items-center gap-1 px-2 text-[11px] font-medium overflow-hidden whitespace-nowrap',
        'transition-[filter,box-shadow,opacity] duration-mh-fast ease-mh hover:brightness-[1.04] hover:shadow-cc-sm',
        style.bar,
        clipL ? 'rounded-l-[4px]' : 'rounded-l-full',
        clipR ? 'rounded-r-[4px]' : 'rounded-r-full',
        editable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
        dimmed && 'opacity-40',
        it.status === 'tentative' && colorBy === 'status' && 'border-dashed',
      )}
      style={{ left: s * dayW + 2, width, top: 5, height: height - 10, touchAction: 'pan-x pan-y' }}
      title={label}
    >
      {clipL && <ChevronLeft size={11} strokeWidth={1.5} className="shrink-0 -ml-1 opacity-70" />}
      {it.vip && <Crown size={11} strokeWidth={1.5} className="shrink-0 opacity-80" aria-hidden />}
      {width > 44 && <span className="truncate">{it.guest_name}</span>}
      {width > 150 && (
        <span className="shrink-0 font-mono text-[9.5px] opacity-75 tabular-nums">
          {it.nights}{tt('tape.nightAbbr', 'n')}{it.total != null ? ` · ${brl(owes ? it.balance : it.total).replace(/,00$/, '')}` : ''}
        </span>
      )}
      {width > 110 && it.group && <UsersIcon size={11} strokeWidth={1.5} className="shrink-0 opacity-75" aria-hidden />}
      {width > 110 && it.has_requests && <MessageSquare size={11} strokeWidth={1.5} className="shrink-0 opacity-75" aria-hidden />}
      {owes && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-clay-500 ring-2 ring-clay-200/80 shrink-0" aria-hidden />}
      {clipR && <ChevronRight size={11} strokeWidth={1.5} className="shrink-0 -mr-1 opacity-70" />}
      {editable && !clipL && !locks.ciLocked && (
        <span data-handle="l" aria-hidden className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize" style={{ touchAction: 'none' }} />
      )}
      {editable && !clipR && !locks.coLocked && (
        <span data-handle="r" aria-hidden className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize" style={{ touchAction: 'none' }} />
      )}
    </div>
  )
})

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex items-center rounded-[6px] border border-bone-300 px-1.5 py-px font-mono text-[10.5px] text-ink-600 bg-bone-50/50">{children}</kbd>
}

function PopoverPortal({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth, h = el.offsetHeight
    const left = Math.min(Math.max(8, x + 8), window.innerWidth - w - 8)
    const top = y + h + 16 > window.innerHeight ? Math.max(8, y - h - 8) : y + 8
    setPos({ left, top })
  }, [x, y])
  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    const t = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0)
    return () => { window.clearTimeout(t); document.removeEventListener('pointerdown', onDown) }
  }, [onClose])
  if (typeof document === 'undefined') return null
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      className="fixed z-50 glass-strong liquid-edge rounded-[18px] p-4 shadow-cc-lg animate-fade-in"
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
    >
      <button type="button" onClick={onClose} className="absolute top-2 right-2 p-1 rounded-full text-ink-400 hover:text-ink-700" aria-label="Fechar" data-no-drag>
        <X size={14} strokeWidth={1.5} />
      </button>
      {children}
    </div>,
    document.body,
  )
}
