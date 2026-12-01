'use client'

/**
 * KDS — Kitchen Display System em tela cheia (tablet/TV da cozinha ou bar).
 *
 * Ticket = comanda + rodada de envio. Cores por SLA da estação, filtro por
 * estação (?station=bar para telas dedicadas), toque para avançar
 * (fila → preparo → pronto → entregue) e desfazer. Realtime do Supabase em
 * fb_order_items/fb_orders + polling leve de segurança. Escuro por padrão.
 *
 * Atalhos (bump bar/teclado): ←/→ seleciona ticket · Enter avança ·
 * Backspace desfaz · 0–9 estação · S som · F tela cheia · T tema · E entregues.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  AlertTriangle, BedDouble, Check, ChefHat, Clock, Eye, EyeOff, Flame, Maximize2, Minimize2,
  Moon, Play, Printer, Sun, Undo2, UtensilsCrossed, Volume2, VolumeX, Wifi, WifiOff, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useFx } from '@/components/fx/FxProvider'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useFbPrint } from '@/lib/printing/useFbPrint'
import { allergenLabel } from '@/lib/printing/receipt-model'
import { cn } from '@/lib/utils'
import {
  chime, elapsedSeconds, fmtElapsed, itemNextAction, primaryAction, slaTone, whereLabel,
  type KdsAction, type KdsBoard, type KdsItem, type KdsTicket, type SlaTone,
} from '@/components/kds/kds-model'

type Prefs = { stations: string[]; theme: 'dark' | 'light'; sound: boolean; showDone: boolean }
const DEFAULT_PREFS: Prefs = { stations: [], theme: 'dark', sound: true, showDone: true }
const POLL_MS = 15_000
const POLL_OFFLINE_MS = 5_000

function readPrefs(outletId: string): Prefs {
  try {
    const raw = window.localStorage.getItem(`mh-kds:${outletId}`)
    return raw ? { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) } : DEFAULT_PREFS
  } catch {
    return DEFAULT_PREFS
  }
}
function writePrefs(outletId: string, p: Prefs) {
  try { window.localStorage.setItem(`mh-kds:${outletId}`, JSON.stringify(p)) } catch { /* sem storage */ }
}

const TONE_LABEL: Record<SlaTone, string> = { ok: 'No prazo', warn: 'Atenção', late: 'Atrasado', ready: 'Pronto', done: 'Entregue' }

export default function KdsBoardPage() {
  const params = useParams<{ outletId: string }>()
  const outletId = params?.outletId ?? ''
  const router = useRouter()
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { mode: fxMode } = useFx()
  const { print, busy: printBusy } = useFbPrint(tt)

  const [loading, setLoading] = useState(true)
  const [board, setBoard] = useState<KdsBoard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS)
  const [prefsReady, setPrefsReady] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [skewMs, setSkewMs] = useState(0)
  const [live, setLive] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)
  const [flash, setFlash] = useState<Record<string, number>>({})
  const [fullscreen, setFullscreen] = useState(false)
  const [audioReady, setAudioReady] = useState(false)

  const audioRef = useRef<AudioContext | null>(null)
  const knownKeys = useRef<Set<string> | null>(null)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  // Preferências locais + ?station= (tela dedicada)
  useEffect(() => {
    if (!outletId) return
    const p = readPrefs(outletId)
    const qs = new URLSearchParams(window.location.search).get('station')
    if (qs) p.stations = qs.split(',').filter(Boolean)
    prefsRef.current = p // o primeiro fetch já sai filtrado
    setPrefs(p)
    setPrefsReady(true)
  }, [outletId])
  useEffect(() => { if (prefsReady && outletId) writePrefs(outletId, prefs) }, [prefs, prefsReady, outletId])

  const fetchBoard = useCallback(async (): Promise<void> => {
    if (!outletId) return
    const { data, error: err } = await supabase.rpc('fb_kds_board', {
      p_outlet_id: outletId,
      p_stations: prefsRef.current.stations.length ? prefsRef.current.stations : null,
      p_recent_minutes: 15,
    })
    const r = data as (KdsBoard | { ok: false; error: string }) | null
    if (err || !r || !r.ok) {
      setError(err?.message || (r && !r.ok ? r.error : 'unknown'))
      return
    }
    setError(null)
    setSkewMs(new Date(r.server_time).getTime() - Date.now())
    // Ticket novo: som + flash (não no primeiro carregamento).
    const keys = new Set(r.tickets.filter(t => t.state !== 'served').map(t => t.key))
    if (knownKeys.current) {
      const fresh = Array.from(keys).filter(k => !knownKeys.current!.has(k))
      if (fresh.length) {
        if (prefsRef.current.sound) chime(audioRef.current)
        const until = Date.now() + 8000
        setFlash(f => ({ ...f, ...Object.fromEntries(fresh.map(k => [k, until])) }))
      }
    }
    knownKeys.current = keys
    setBoard(r)
  }, [outletId])

  const load = useCallback(async () => {
    if (!propertyId || !outletId) return
    setLoading(true)
    try {
      await fetchBoard()
    } finally {
      setLoading(false)
    }
  }, [propertyId, outletId, fetchBoard])

  usePageBootstrap(load, setLoading)

  // Refaz ao trocar filtro de estação (sem tocar o "novo ticket")
  useEffect(() => {
    if (!prefsReady || loading) return
    knownKeys.current = null
    void fetchBoard()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.stations.join(','), prefsReady])

  // Realtime + polling de segurança
  useEffect(() => {
    if (!propertyId || !outletId) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { void fetchBoard() }, 350)
    }
    const channel = supabase
      .channel(`kds-${outletId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fb_order_items', filter: `property_id=eq.${propertyId}` }, refresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'fb_orders', filter: `outlet_id=eq.${outletId}` }, refresh)
      .subscribe((status) => setLive(status === 'SUBSCRIBED'))
    return () => {
      if (timer) clearTimeout(timer)
      supabase.removeChannel(channel)
      setLive(false)
    }
  }, [propertyId, outletId, fetchBoard])

  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === 'visible') void fetchBoard() }, live ? POLL_MS : POLL_OFFLINE_MS)
    return () => clearInterval(id)
  }, [live, fetchBoard])

  // Relógio (1 s) e limpeza dos flashes
  useEffect(() => {
    const id = setInterval(() => {
      const n = Date.now()
      setNowMs(n)
      setFlash(f => {
        const keep = Object.entries(f).filter(([, until]) => until > n)
        return keep.length === Object.keys(f).length ? f : Object.fromEntries(keep)
      })
    }, 1000)
    return () => clearInterval(id)
  }, [])

  // Tela sempre acesa (TV/tablet), quando suportado
  useEffect(() => {
    type WakeLock = { release: () => Promise<void> }
    let lock: WakeLock | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } }
    const acquire = async () => {
      try { if (nav.wakeLock && document.visibilityState === 'visible') lock = await nav.wakeLock.request('screen') } catch { /* negado */ }
    }
    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => { document.removeEventListener('visibilitychange', acquire); void lock?.release().catch(() => undefined) }
  }, [])

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const unlockAudio = useCallback(() => {
    try {
      if (!audioRef.current) {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (Ctor) audioRef.current = new Ctor()
      }
      void audioRef.current?.resume().then(() => setAudioReady(audioRef.current?.state === 'running'))
    } catch { /* sem áudio */ }
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [])

  const now = nowMs + skewMs
  const stations = useMemo(() => (board?.stations ?? []).filter(s => s.active), [board])
  const tickets = useMemo(
    () => (board?.tickets ?? []).filter(t => prefs.showDone || t.state !== 'served'),
    [board, prefs.showDone],
  )
  const counts = useMemo(() => {
    const c = { new: 0, cooking: 0, ready: 0, late: 0 }
    for (const t of board?.tickets ?? []) {
      if (t.state === 'new') c.new++
      if (t.state === 'cooking') c.cooking++
      if (t.state === 'ready') c.ready++
      if (slaTone(t, board?.stations ?? [], now) === 'late') c.late++
    }
    return c
  }, [board, now])

  useEffect(() => { if (selected >= tickets.length) setSelected(Math.max(0, tickets.length - 1)) }, [tickets.length, selected])

  const runAction = useCallback(async (t: KdsTicket, action: KdsAction, item?: KdsItem) => {
    const key = item ? item.id : t.key
    setBusyKey(key)
    try {
      const { data, error: err } = item
        ? await supabase.rpc('fb_kds_item_action', { p_order_item_id: item.id, p_action: action })
        : await supabase.rpc('fb_kds_ticket_action', {
            p_order_id: t.order_id, p_fire_seq: t.fire_seq, p_action: action,
            p_stations: prefsRef.current.stations.length ? prefsRef.current.stations : null,
          })
      const r = data as { ok: boolean; error?: string } | null
      if (err || !r?.ok) {
        const code = err?.message || r?.error || 'unknown'
        if (code !== 'invalid_transition' && code !== 'nothing_to_undo') {
          toast.error(`${tt('kds.actionError', 'Não foi possível atualizar. Tente de novo em um momento.')} · ${code}`)
        }
      }
      await fetchBoard()
    } finally {
      setBusyKey(null)
    }
  }, [fetchBoard, tt])

  const setStations = useCallback((codes: string[]) => setPrefs(p => ({ ...p, stations: codes })), [])

  // Atalhos de teclado (bump bar)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return
      const t = tickets[selected]
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { setSelected(s => Math.min(s + 1, tickets.length - 1)); e.preventDefault() }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { setSelected(s => Math.max(s - 1, 0)); e.preventDefault() }
      else if (e.key === 'Enter' && t) { const a = primaryAction(t.state); if (a) void runAction(t, a); e.preventDefault() }
      else if (e.key === 'Backspace' && t) { void runAction(t, 'undo'); e.preventDefault() }
      else if (e.key === '0') setStations([])
      else if (/^[1-9]$/.test(e.key)) { const s = stations[Number(e.key) - 1]; if (s) setStations([s.code]) }
      else if (e.key.toLowerCase() === 's') { unlockAudio(); setPrefs(p => ({ ...p, sound: !p.sound })) }
      else if (e.key.toLowerCase() === 'f') toggleFullscreen()
      else if (e.key.toLowerCase() === 't') setPrefs(p => ({ ...p, theme: p.theme === 'dark' ? 'light' : 'dark' }))
      else if (e.key.toLowerCase() === 'e') setPrefs(p => ({ ...p, showDone: !p.showDone }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tickets, selected, stations, runAction, setStations, unlockAudio, toggleFullscreen])

  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    if (window.history.length > 1) router.back()
    else router.push('/staff/kds')
  }, [router])

  const clock = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now))
  const motionOn = fxMode !== 'lite'

  return (
    <div
      className="kds-root fixed inset-0 z-[70] flex flex-col overflow-hidden"
      data-kds-theme={prefs.theme}
      data-kds-motion={motionOn ? 'on' : 'off'}
      onPointerDown={() => { if (!audioReady && prefs.sound) unlockAudio() }}
    >
      <style>{KDS_CSS}</style>

      {/* Barra superior */}
      <header className="kds-bar flex flex-wrap items-center gap-x-5 gap-y-3 px-4 md:px-6 py-3">
        <div className="flex items-baseline gap-3 min-w-0">
          <ChefHat size={22} strokeWidth={1.5} className="kds-muted self-center shrink-0" aria-hidden />
          <h1 className="font-display text-[26px] md:text-[30px] leading-none truncate">{board?.outlet.name || tt('kds.title', 'Cozinha')}</h1>
          <span className="font-mono text-[22px] tabular-nums kds-muted" aria-label={tt('kds.clock', 'Hora')}>{clock}</span>
        </div>

        <div className="flex items-center gap-2 font-mono text-[13px] uppercase tracking-[0.08em]" aria-live="polite">
          <span className="kds-count kds-count-new">{counts.new} {tt('kds.new', 'novos')}</span>
          <span className="kds-count kds-count-cooking">{counts.cooking} {tt('kds.cooking', 'em preparo')}</span>
          <span className="kds-count kds-count-ready">{counts.ready} {tt('kds.ready', 'prontos')}</span>
          {counts.late > 0 && <span className="kds-count kds-count-late">{counts.late} {tt('kds.late', 'atrasados')}</span>}
        </div>

        <nav className="flex items-center gap-1.5 flex-wrap" aria-label={tt('kds.stations', 'Estações')}>
          <StationChip active={prefs.stations.length === 0} onClick={() => setStations([])} label={tt('kds.allStations', 'Todas')} hotkey="0" />
          {stations.map((s, i) => (
            <StationChip key={s.code}
              active={prefs.stations.includes(s.code)}
              onClick={() => setStations(prefs.stations.length === 1 && prefs.stations[0] === s.code ? [] : [s.code])}
              label={s.name} count={board?.station_counts[s.code] ?? 0} hotkey={i < 9 ? String(i + 1) : undefined} />
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <span className={cn('kds-icon-btn !cursor-default', live ? 'kds-ok-text' : 'kds-warn-text')}
            title={live ? tt('kds.live', 'Ao vivo') : tt('kds.polling', 'Atualizando a cada 5 s')}>
            {live ? <Wifi size={18} strokeWidth={1.5} /> : <WifiOff size={18} strokeWidth={1.5} />}
            <span className="sr-only">{live ? tt('kds.live', 'Ao vivo') : tt('kds.polling', 'Atualizando a cada 5 s')}</span>
          </span>
          <IconBtn label={prefs.showDone ? tt('kds.hideDone', 'Ocultar entregues') : tt('kds.showDone', 'Mostrar entregues')}
            onClick={() => setPrefs(p => ({ ...p, showDone: !p.showDone }))}>
            {prefs.showDone ? <Eye size={18} strokeWidth={1.5} /> : <EyeOff size={18} strokeWidth={1.5} />}
          </IconBtn>
          <IconBtn label={prefs.sound ? tt('kds.soundOff', 'Silenciar') : tt('kds.soundOn', 'Ativar som')}
            onClick={() => { unlockAudio(); setPrefs(p => ({ ...p, sound: !p.sound })) }}>
            {prefs.sound ? <Volume2 size={18} strokeWidth={1.5} /> : <VolumeX size={18} strokeWidth={1.5} />}
          </IconBtn>
          <IconBtn label={prefs.theme === 'dark' ? tt('kds.light', 'Tema claro') : tt('kds.dark', 'Tema escuro')}
            onClick={() => setPrefs(p => ({ ...p, theme: p.theme === 'dark' ? 'light' : 'dark' }))}>
            {prefs.theme === 'dark' ? <Sun size={18} strokeWidth={1.5} /> : <Moon size={18} strokeWidth={1.5} />}
          </IconBtn>
          <IconBtn label={fullscreen ? tt('kds.exitFullscreen', 'Sair da tela cheia') : tt('kds.fullscreen', 'Tela cheia')} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 size={18} strokeWidth={1.5} /> : <Maximize2 size={18} strokeWidth={1.5} />}
          </IconBtn>
          <IconBtn label={tt('kds.exit', 'Sair do KDS')} onClick={exit}>
            <X size={18} strokeWidth={1.5} />
          </IconBtn>
        </div>
      </header>

      {prefs.sound && !audioReady && (
        <button onClick={unlockAudio} className="kds-hint mx-4 md:mx-6 mt-3 self-start inline-flex items-center gap-2 text-[14px]">
          <Volume2 size={16} strokeWidth={1.5} />{tt('kds.tapForSound', 'Toque na tela para liberar o aviso sonoro')}
        </button>
      )}

      {/* Quadro */}
      <main className="flex-1 overflow-y-auto px-4 md:px-6 py-4" aria-busy={loading}>
        {loading && !board ? (
          <div className="grid gap-4 kds-grid">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="kds-card h-72 kds-skeleton" />)}
          </div>
        ) : error && !board ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3">
            <AlertTriangle size={32} strokeWidth={1.5} className="kds-late-text" />
            <p className="font-display text-[28px]">{tt('kds.loadError', 'Não foi possível carregar a fila.')}</p>
            <p className="font-mono text-[13px] kds-muted">{error}</p>
            <button onClick={() => void load()} className="kds-btn kds-btn-primary mt-2">{tt('kds.retry', 'Tentar de novo')}</button>
          </div>
        ) : tickets.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3">
            <UtensilsCrossed size={40} strokeWidth={1.5} className="kds-muted" />
            <p className="font-display text-[34px]">{tt('kds.empty', 'Nenhum pedido na fila.')}</p>
            <p className="font-mono text-[14px] kds-muted uppercase tracking-[0.12em]">
              {prefs.stations.length ? tt('kds.emptyStation', 'nesta estação') : tt('kds.emptyAll', 'tudo em dia')}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 kds-grid">
            {tickets.map((t, idx) => (
              <TicketCard key={t.key}
                ticket={t}
                tone={slaTone(t, board?.stations ?? [], now)}
                elapsed={elapsedSeconds(t.sent_at, now)}
                selected={idx === selected}
                flashing={!!flash[t.key]}
                busyKey={busyKey}
                printing={printBusy === 'kitchen'}
                onSelect={() => setSelected(idx)}
                onAction={(a, item) => void runAction(t, a, item)}
                onPrint={() => void print(t.order_id, 'kitchen', { fireSeq: t.fire_seq, station: prefs.stations.length === 1 ? prefs.stations[0] : null })}
                tt={tt}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

function StationChip({ active, onClick, label, count, hotkey }: {
  active: boolean; onClick: () => void; label: string; count?: number; hotkey?: string
}) {
  return (
    <button onClick={onClick} aria-pressed={active} className={cn('kds-chip', active && 'kds-chip-active')}
      title={hotkey ? `${label} · tecla ${hotkey}` : label}>
      {label}
      {count !== undefined && <span className="font-mono text-[12px] tabular-nums opacity-80">{count}</span>}
    </button>
  )
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="kds-icon-btn" aria-label={label} title={label}>{children}</button>
  )
}

function TicketCard({
  ticket: t, tone, elapsed, selected, flashing, busyKey, printing, onSelect, onAction, onPrint, tt,
}: {
  ticket: KdsTicket
  tone: SlaTone
  elapsed: number
  selected: boolean
  flashing: boolean
  busyKey: string | null
  printing: boolean
  onSelect: () => void
  onAction: (a: KdsAction, item?: KdsItem) => void
  onPrint: () => void
  tt: (k: string, f: string) => string
}) {
  const action = primaryAction(t.state)
  const busy = busyKey === t.key
  const actionLabel = action === 'start' ? tt('kds.start', 'Iniciar')
    : action === 'ready' ? tt('kds.markReady', 'Pronto')
    : action === 'serve' ? tt('kds.markServed', 'Entregue') : ''
  const ActionIcon = action === 'start' ? Play : action === 'ready' ? Flame : Check
  const where = whereLabel(t)

  return (
    <article
      onClick={onSelect}
      className={cn('kds-card flex flex-col', `kds-tone-${tone}`, selected && 'kds-selected', flashing && 'kds-flash')}
      aria-label={`${where} · comanda ${t.number} · ${TONE_LABEL[tone]}`}
    >
      <header className="kds-card-head px-4 pt-3 pb-2.5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {t.kind === 'room_service' && <BedDouble size={20} strokeWidth={1.5} aria-hidden />}
            <span className="font-display text-[30px] leading-none truncate">{where}</span>
          </div>
          <div className="font-mono text-[13px] mt-1.5 opacity-90 truncate">
            #{t.number}
            {t.fire_seq > 1 && <> · {t.fire_seq}ª {tt('kds.round', 'rodada')}</>}
            {' · '}{t.guests_count} pax
            {t.server_name && <> · {t.server_name}</>}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-mono text-[30px] leading-none tabular-nums" aria-label={tt('kds.elapsed', 'Tempo desde o envio')}>
            {fmtElapsed(elapsed)}
          </div>
          <div className="font-mono text-[11px] uppercase tracking-[0.14em] mt-1.5 inline-flex items-center gap-1 opacity-90">
            <Clock size={11} strokeWidth={1.5} aria-hidden />{TONE_LABEL[tone]}
          </div>
        </div>
      </header>

      {t.order_notes && (
        <p className="kds-note mx-4 mt-3 text-[16px] leading-snug">{t.order_notes}</p>
      )}

      <ul className="flex-1 px-2 py-2">
        {t.items.map(it => {
          const next = itemNextAction(it.state)
          const itemBusy = busyKey === it.id
          return (
            <li key={it.id}>
              <button
                type="button"
                disabled={!next || itemBusy || busy}
                onClick={(e) => { e.stopPropagation(); if (next) onAction(next, it) }}
                className={cn('kds-item w-full text-left px-2.5 py-2 rounded-[12px] flex items-start gap-3', `kds-item-${it.state}`)}
                aria-label={`${it.quantity}x ${it.item_name} · ${itemStateLabel(it.state, tt)}`}
              >
                <span className="kds-item-dot mt-2 shrink-0" aria-hidden />
                <span className="flex-1 min-w-0">
                  <span className="block text-[21px] leading-tight font-medium">
                    <span className="font-mono tabular-nums mr-1.5">{it.quantity}×</span>{it.item_name}
                  </span>
                  {it.special_request && (
                    <span className="kds-req block text-[16px] leading-snug mt-0.5">{it.special_request}</span>
                  )}
                  {it.allergens.length > 0 && (
                    <span className="kds-allergen inline-flex items-center gap-1 text-[13px] mt-1 font-mono uppercase tracking-[0.06em]">
                      <AlertTriangle size={13} strokeWidth={1.5} aria-hidden />{it.allergens.map(allergenLabel).join(' · ')}
                    </span>
                  )}
                </span>
                <span className="font-mono text-[11px] uppercase tracking-[0.12em] mt-1.5 shrink-0 opacity-80">
                  {itemStateLabel(it.state, tt)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <footer className="px-3 pb-3 pt-1 flex items-center gap-2">
        {action ? (
          <button type="button" disabled={busy}
            onClick={(e) => { e.stopPropagation(); onAction(action) }}
            className={cn('kds-btn flex-1', action === 'serve' ? 'kds-btn-ready' : 'kds-btn-primary')}>
            <ActionIcon size={20} strokeWidth={1.5} aria-hidden />{actionLabel}
          </button>
        ) : (
          <span className="flex-1 font-mono text-[13px] uppercase tracking-[0.12em] kds-muted px-2">
            {tt('kds.delivered', 'Entregue')}
          </span>
        )}
        <button type="button" disabled={busy || t.state === 'new'}
          onClick={(e) => { e.stopPropagation(); onAction('undo') }}
          className="kds-btn kds-btn-ghost" aria-label={tt('kds.undo', 'Desfazer')} title={tt('kds.undo', 'Desfazer')}>
          <Undo2 size={20} strokeWidth={1.5} aria-hidden />
        </button>
        <button type="button" disabled={printing}
          onClick={(e) => { e.stopPropagation(); onPrint() }}
          className="kds-btn kds-btn-ghost" aria-label={tt('kds.print', 'Imprimir via')} title={tt('kds.print', 'Imprimir via')}>
          <Printer size={20} strokeWidth={1.5} aria-hidden />
        </button>
      </footer>
    </article>
  )
}

function itemStateLabel(s: KdsItem['state'], tt: (k: string, f: string) => string): string {
  if (s === 'queued') return tt('kds.item.queued', 'fila')
  if (s === 'cooking') return tt('kds.item.cooking', 'preparo')
  if (s === 'ready') return tt('kds.item.ready', 'pronto')
  if (s === 'served') return tt('kds.item.served', 'entregue')
  if (s === 'cancelled') return tt('kds.item.cancelled', 'cancelado')
  return ''
}

// Paleta Möbius em variáveis locais: o KDS tem tema próprio (escuro por
// padrão, legível a 2 m), independente do claro/escuro do app.
const KDS_CSS = `
.kds-root[data-kds-theme="dark"] {
  --k-bg: #041216; --k-bar: #071B21; --k-card: #0E2A33; --k-card-2: #163741;
  --k-line: rgba(237,228,211,.12); --k-text: #EDE4D3; --k-muted: #A8BABF;
  --k-ok: #86AFA8; --k-ok-bg: #17474B; --k-warn: #EA9864; --k-warn-bg: #6E2F0C;
  --k-late: #F0A3AD; --k-late-bg: #B23A48; --k-ready: #DDEAE7; --k-ready-bg: #1F5C5E;
  --k-done-bg: #2A444C; --k-action: #BF5216; --k-action-text: #F7F2E8; --k-req: #F4C4A2;
}
.kds-root[data-kds-theme="light"] {
  --k-bg: #EDE4D3; --k-bar: #F7F2E8; --k-card: #FBF8F2; --k-card-2: #F7F2E8;
  --k-line: rgba(14,42,51,.14); --k-text: #0E2A33; --k-muted: #3E575E;
  --k-ok: #17474B; --k-ok-bg: #B7D0CB; --k-warn: #6E2F0C; --k-warn-bg: #F4C4A2;
  --k-late: #F7F2E8; --k-late-bg: #B23A48; --k-ready: #F7F2E8; --k-ready-bg: #1F5C5E;
  --k-done-bg: #DAE3E5; --k-action: #BF5216; --k-action-text: #F7F2E8; --k-req: #963F10;
}
.kds-root { background: var(--k-bg); color: var(--k-text); }
.kds-bar { background: var(--k-bar); border-bottom: 1px solid var(--k-line); }
.kds-muted { color: var(--k-muted); }
.kds-ok-text { color: var(--k-ok); } .kds-warn-text { color: var(--k-warn); } .kds-late-text { color: var(--k-late-bg); }
.kds-grid { grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); align-items: start; }
.kds-count { padding: 4px 10px; border-radius: 999px; border: 1px solid var(--k-line); }
.kds-count-new { color: var(--k-text); }
.kds-count-cooking { color: var(--k-warn); }
.kds-count-ready { background: var(--k-ready-bg); color: var(--k-ready); border-color: transparent; }
.kds-count-late { background: var(--k-late-bg); color: #F7F2E8; border-color: transparent; }
.kds-chip { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: 999px;
  border: 1px solid var(--k-line); background: var(--k-card); color: var(--k-text); font-size: 16px; }
.kds-chip-active { background: var(--k-text); color: var(--k-bg); border-color: transparent; }
.kds-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 999px;
  border: 1px solid var(--k-line); background: var(--k-card); color: var(--k-text); cursor: pointer; }
.kds-hint { padding: 8px 14px; border-radius: 999px; background: var(--k-card-2); color: var(--k-text); border: 1px dashed var(--k-line); }
.kds-card { background: var(--k-card); border: 1px solid var(--k-line); border-radius: 20px; overflow: hidden; }
.kds-card-head { color: var(--k-text); }
.kds-tone-ok .kds-card-head { background: var(--k-ok-bg); color: #F7F2E8; }
.kds-root[data-kds-theme="light"] .kds-tone-ok .kds-card-head { color: #0E2A33; }
.kds-tone-warn .kds-card-head { background: var(--k-warn-bg); color: #F7F2E8; }
.kds-root[data-kds-theme="light"] .kds-tone-warn .kds-card-head { color: #4A1F08; }
.kds-tone-late .kds-card-head { background: var(--k-late-bg); color: #F7F2E8; }
.kds-tone-ready .kds-card-head { background: var(--k-ready-bg); color: #F7F2E8; }
.kds-tone-done { opacity: .62; }
.kds-tone-done .kds-card-head { background: var(--k-done-bg); }
.kds-tone-late { border-color: var(--k-late-bg); border-width: 2px; }
.kds-selected { outline: 3px solid var(--k-text); outline-offset: 2px; }
.kds-note { padding: 8px 12px; border-radius: 12px; background: var(--k-card-2); border-left: 4px solid var(--k-action); }
.kds-item { color: var(--k-text); transition: background-color 180ms cubic-bezier(.2,.8,.2,1); }
.kds-item:not(:disabled):hover { background: var(--k-card-2); }
.kds-item:disabled { cursor: default; }
.kds-item-dot { width: 10px; height: 10px; border-radius: 999px; border: 2px solid var(--k-muted); }
.kds-item-cooking .kds-item-dot { background: var(--k-warn); border-color: var(--k-warn); }
.kds-item-ready .kds-item-dot { background: var(--k-ok); border-color: var(--k-ok); }
.kds-item-ready { background: color-mix(in srgb, var(--k-ready-bg) 22%, transparent); }
.kds-item-served, .kds-item-cancelled { opacity: .5; }
.kds-item-served > span:nth-child(2), .kds-item-cancelled > span:nth-child(2) { text-decoration: line-through; }
.kds-req { color: var(--k-req); font-style: italic; }
.kds-allergen { color: var(--k-late-bg); padding: 2px 8px; border-radius: 999px; border: 1px solid currentColor; }
.kds-root[data-kds-theme="dark"] .kds-allergen { color: var(--k-late); }
.kds-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 56px; padding: 0 18px;
  border-radius: 16px; font-size: 19px; font-weight: 600; border: 1px solid transparent; cursor: pointer;
  transition: transform 180ms cubic-bezier(.2,.8,.2,1), filter 180ms; }
.kds-btn:active:not(:disabled) { transform: scale(.97); }
.kds-btn:disabled { opacity: .45; cursor: default; }
.kds-btn-primary { background: var(--k-action); color: var(--k-action-text); }
.kds-btn-ready { background: var(--k-ready-bg); color: #F7F2E8; }
.kds-btn-ghost { background: transparent; color: var(--k-text); border-color: var(--k-line); min-width: 56px; padding: 0 14px; }
.kds-skeleton { opacity: .5; }
.kds-root[data-kds-motion="on"] .kds-flash { animation: kdsFlash 1.2s cubic-bezier(.2,.8,.2,1) 0s 4 backwards; }
.kds-root[data-kds-motion="on"] .kds-tone-late .kds-card-head { animation: kdsPulse 2.4s ease-in-out infinite; }
.kds-root[data-kds-motion="off"] .kds-flash { outline: 3px solid var(--k-action); outline-offset: 2px; }
@keyframes kdsFlash { 0%, 100% { box-shadow: 0 0 0 0 rgba(217,98,28,0); } 40% { box-shadow: 0 0 0 6px rgba(217,98,28,.75); } }
@keyframes kdsPulse { 0%, 100% { filter: none; } 50% { filter: brightness(1.18); } }
@media (prefers-reduced-motion: reduce) {
  .kds-root .kds-flash, .kds-root .kds-tone-late .kds-card-head { animation: none !important; }
  .kds-root .kds-flash { outline: 3px solid var(--k-action); outline-offset: 2px; }
}
`
