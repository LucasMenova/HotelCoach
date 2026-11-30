'use client'

/**
 * /manager/kiosk — quiosque de auto check-in/out + chave digital.
 *
 * KPIs (auto check-ins hoje, check-outs expressos, taxa de conclusão, tempo
 * médio, dispositivos online), atendimentos recentes com detalhe (linha do
 * tempo, pagamentos, documentos com acesso auditado, chave), dispositivos
 * (parear / novo código / remover), fechaduras (quarto ↔ TTLock, chaves
 * ativas, revogar/reemitir) e configuração do fluxo.
 *
 * Backend: migration 113 (kiosk_dashboard, kiosk_session_detail,
 * kiosk_device_*, kiosk_settings_save, room_lock_*) + /api/kiosk/manager/*.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import {
  Activity,
  BatteryLow,
  BatteryMedium,
  Copy,
  ExternalLink,
  Eye,
  FileX2,
  KeyRound,
  Link2,
  Loader2,
  LockKeyhole,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Tablet,
  Timer,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { appUrl } from '@/lib/appUrl'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { QrCode } from '@/app/kiosk/_components/QrCode'

// ─── Tipos ───────────────────────────────────────────────────────────────

type Settings = {
  enabled: boolean
  require_document: boolean
  require_signature: boolean
  require_payment: boolean
  require_deposit: boolean
  deposit_amount: number
  allow_checkout: boolean
  allow_early_checkin: boolean
  checkin_from: string
  checkout_until: string
  timezone: string
  key_delivery: 'digital' | 'desk' | 'keybox'
  pickup_instructions: string | null
  idle_timeout_seconds: number
  document_retention_hours: number
  terms_version: string
  terms_text: string
  updated_at: string
}

type Kpis = {
  checkins_today: number
  checkouts_today: number
  sessions_today: number
  checkins_7d: number
  checkouts_7d: number
  completed_7d: number
  finished_7d: number
  handed_off_7d: number
  abandoned_7d: number
  avg_seconds_7d: number | null
  completion_rate_7d: number | null
  arrivals_today: number
  departures_today: number
  devices_online: number
}

type Device = {
  id: string
  name: string
  location: string | null
  status: 'pending' | 'active'
  online: boolean
  last_heartbeat_at: string | null
  paired_at: string | null
  pairing_expires_at: string | null
  current_step: string | null
  app_version: string | null
  sessions_today: number
  completed_7d: number
}

type SessionRow = {
  id: string
  flow: 'checkin' | 'checkout'
  step: string
  result: 'in_progress' | 'completed' | 'abandoned' | 'handed_off' | 'failed'
  result_reason: string | null
  started_at: string
  completed_at: string | null
  duration_seconds: number | null
  device_name: string | null
  lookup_method: string
  reservation_id: string | null
  confirmation_code: string | null
  guest_name: string | null
  room_number: string | null
  amount_paid: number
  deposit_status: string
  signed: boolean
  document: boolean
  key_status: string | null
}

type LockRow = {
  id: string
  room_id: string
  room_number: string | null
  room_type: string | null
  provider: string
  external_lock_id: string
  lock_alias: string | null
  has_gateway: boolean
  battery_level: number | null
  active: boolean
  last_sync_at: string | null
  notes: string | null
  active_codes: number
}

type RoomRow = {
  id: string
  number: string
  floor: string | null
  room_type: string | null
  status: string
  housekeeping_status: string
  lock_id: string | null
}

type CodeRow = {
  id: string
  room_number: string | null
  guest_name: string | null
  confirmation_code: string | null
  reservation_id: string
  code_hint: string | null
  provider: string
  method: string | null
  valid_from: string
  valid_until: string
  status: string
  simulated: boolean
  issued_via: string
  last_error: string | null
}

type IntegrationInfo = { provider: string; status: string; mode: string; usable: boolean; last_error: string | null }

type Dashboard = {
  ok: boolean
  today: string
  settings: Settings
  steps: string[]
  kpis: Kpis
  devices: Device[]
  sessions: SessionRow[]
  locks: LockRow[]
  rooms: RoomRow[]
  codes: CodeRow[]
  documents: {
    active: number
    signatures: number
    purged_30d: number
    expired_pending: number
    next_expiry: string | null
    accesses_30d: number
  }
  integrations: Record<string, IntegrationInfo | undefined>
}

type Detail = {
  ok: boolean
  session: {
    id: string
    flow: string
    step: string
    result: string
    result_reason: string | null
    lookup_method: string
    started_at: string
    completed_at: string | null
    amount_due: number
    amount_paid: number
    deposit_amount: number
    deposit_status: string
    terms_version: string | null
    signed_at: string | null
    document_captured_at: string | null
    guest_data: { changed?: string[]; travel_purpose?: string; transport_means?: string; origin_city?: string }
    reviewed_at: string | null
    payments: { kind: string; amount: number; method: string; simulated: boolean; status: string; created_at: string; reference: string }[]
    timeline: { at: string; step: string; note?: string }[]
  }
  device: { name: string; location: string | null } | null
  reservation: {
    id: string
    confirmation_code: string
    status: string
    check_in_date: string
    check_out_date: string
    nights: number
    adults: number
    children: number
    guest_name: string | null
    channel: string
  } | null
  room: { number: string; floor: string | null; room_type: string | null } | null
  key: {
    id: string
    code_hint: string | null
    status: string
    valid_from: string
    valid_until: string
    simulated: boolean
    provider: string
    method: string | null
    last_error: string | null
    revoked_at: string | null
  } | null
  documents: {
    id: string
    kind: string
    captured_at: string
    expires_at: string | null
    purged_at: string | null
    size_bytes: number
    access_count: number
    last_accessed_at: string | null
  }[]
  can_view_documents: boolean
}

type Tab = 'sessions' | 'devices' | 'locks' | 'settings'

// ─── Helpers ────────────────────────────────────────────────────────────

const brl = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n || 0))
const hhmm = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—'
const ddmmhhmm = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const duration = (s: number | null) => (s === null || s === undefined ? '—' : `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, '0')}s`)

function relative(iso: string | null, tt: (k: string, f: string) => string): string {
  if (!iso) return tt('kiosk.mgr.never', 'nunca')
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${tt('kiosk.mgr.ago', 'há')} ${Math.round(s)} s`
  if (s < 3600) return `${tt('kiosk.mgr.ago', 'há')} ${Math.round(s / 60)} min`
  if (s < 86400) return `${tt('kiosk.mgr.ago', 'há')} ${Math.round(s / 3600)} h`
  return `${tt('kiosk.mgr.ago', 'há')} ${Math.round(s / 86400)} d`
}

const RESULT_BADGE: Record<SessionRow['result'], string> = {
  completed: 'cc-badge-passive',
  in_progress: 'cc-badge-meta',
  abandoned: 'cc-badge-meta',
  handed_off: 'cc-badge-attention',
  failed: 'cc-badge-alert',
}

// ─── Página ─────────────────────────────────────────────────────────────

export default function KioskManagerPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Dashboard | null>(null)
  const [tab, setTab] = useState<Tab>('sessions')
  const [detailId, setDetailId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('kiosk_dashboard', { p_property_id: propertyId })
      if (!error && r) setData(r as Dashboard)
      else if (error) toast.error(tt('kiosk.mgr.loadError', 'Não foi possível carregar o quiosque.'))
    } finally {
      setLoading(false)
    }
  }, [propertyId, tt])

  usePageBootstrap(load, setLoading)

  // Recarrega silenciosamente a cada 30 s (status online, novos atendimentos).
  const refresh = useCallback(async () => {
    if (!propertyId) return
    const { data: r, error } = await supabase.rpc('kiosk_dashboard', { p_property_id: propertyId })
    if (!error && r) setData(r as Dashboard)
  }, [propertyId])
  useEffect(() => {
    const t = setInterval(() => void refresh(), 30_000)
    return () => clearInterval(t)
  }, [refresh])

  // Deep link vindo de notificação: /manager/kiosk?s=<sessão>
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('s')
    if (s) setDetailId(s)
  }, [])

  const kioskUrl = propertyId ? `${appUrl()}/kiosk/${propertyId}` : ''
  const k = data?.kpis
  const totalDevices = data?.devices.length ?? 0
  const locksInt = data?.integrations.locks
  const payInt = data?.integrations.payments

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'sessions', label: tt('kiosk.mgr.tab.sessions', 'Atendimentos'), count: data?.sessions.length },
    { key: 'devices', label: tt('kiosk.mgr.tab.devices', 'Dispositivos'), count: totalDevices },
    { key: 'locks', label: tt('kiosk.mgr.tab.locks', 'Fechaduras'), count: data?.locks.length },
    { key: 'settings', label: tt('kiosk.mgr.tab.settings', 'Configuração') },
  ]

  return (
    <>
      <Header title={tt('kiosk.mgr.title', 'Quiosque')} />
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 md:px-8 md:py-10">
        <Reveal>
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="kicker mb-2">{tt('kiosk.mgr.kicker', 'Autoatendimento')}</p>
              <h1 className="font-display text-[34px] leading-none tracking-[-0.025em] text-ink-700 md:text-[44px]">
                {tt('kiosk.mgr.title', 'Quiosque')}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('kiosk.mgr.lead', 'Check-in e check-out sem fila no tablet do lobby, com documento, assinatura, pagamento e chave digital.')}
              </p>
            </div>
            {propertyId ? (
              <div className="glass-subtle flex items-center gap-3 px-4 py-3">
                <Link2 size={16} strokeWidth={1.5} className="shrink-0 text-sage-500" />
                <div className="min-w-0">
                  <p className="mono-label">{tt('kiosk.mgr.link', 'Endereço do quiosque')}</p>
                  <p className="truncate font-mono text-xs text-ink-700">{kioskUrl.replace(/^https?:\/\//, '')}</p>
                </div>
                <button
                  type="button"
                  className="cc-btn-ghost !px-2.5 !py-2"
                  aria-label={tt('kiosk.mgr.copy', 'Copiar endereço')}
                  onClick={() => {
                    void navigator.clipboard?.writeText(kioskUrl)
                    toast.success(tt('kiosk.mgr.copied', 'Endereço copiado.'))
                  }}
                >
                  <Copy size={14} strokeWidth={1.5} />
                </button>
                <Link href={`/kiosk/${propertyId}`} target="_blank" className="cc-btn-ghost !px-2.5 !py-2" aria-label={tt('kiosk.mgr.open', 'Abrir quiosque')}>
                  <ExternalLink size={14} strokeWidth={1.5} />
                </Link>
              </div>
            ) : null}
          </div>
        </Reveal>

        {/* Modo demonstração */}
        {data && (!locksInt?.usable || !payInt?.usable) ? (
          <Reveal delay={0.05}>
            <div className="card-luxury flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <ShieldCheck size={18} strokeWidth={1.5} className="shrink-0 text-clay-500" />
              <p className="flex-1 text-sm text-ink-500">
                <span className="font-medium text-ink-700">{tt('kiosk.mgr.demoTitle', 'Modo demonstração.')}</span>{' '}
                {!payInt?.usable ? tt('kiosk.mgr.demoPay', 'Pagamentos simulados (Pix não cobra).') : null}{' '}
                {!locksInt?.usable ? tt('kiosk.mgr.demoLocks', 'Chaves de 6 dígitos simuladas, sem abrir porta.') : null}
              </p>
              <Link href="/manager/integrations" className="cc-btn-secondary !py-2 !text-xs">
                {tt('kiosk.mgr.connect', 'Conectar em Integrações')}
              </Link>
            </div>
          </Reveal>
        ) : null}

        {/* KPIs */}
        {loading && !data ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />
            ))}
          </div>
        ) : k ? (
          <Reveal delay={0.08}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Kpi
                icon={<Tablet size={15} strokeWidth={1.5} />}
                label={tt('kiosk.mgr.kpi.checkins', 'Auto check-ins hoje')}
                value={k.checkins_today}
                meta={`${k.checkins_7d} ${tt('kiosk.mgr.kpi.in7d', 'em 7 dias')} · ${k.arrivals_today} ${tt('kiosk.mgr.kpi.arrivals', 'chegadas pendentes')}`}
              />
              <Kpi
                icon={<KeyRound size={15} strokeWidth={1.5} />}
                label={tt('kiosk.mgr.kpi.checkouts', 'Check-outs expressos hoje')}
                value={k.checkouts_today}
                meta={`${k.checkouts_7d} ${tt('kiosk.mgr.kpi.in7d', 'em 7 dias')} · ${k.departures_today} ${tt('kiosk.mgr.kpi.departures', 'saídas pendentes')}`}
              />
              <Kpi
                icon={<Activity size={15} strokeWidth={1.5} />}
                label={tt('kiosk.mgr.kpi.rate', 'Taxa de conclusão · 7 dias')}
                value={k.completion_rate_7d ?? 0}
                suffix="%"
                meta={`${k.completed_7d} ${tt('kiosk.mgr.kpi.of', 'de')} ${k.finished_7d} · ${k.handed_off_7d} ${tt('kiosk.mgr.kpi.handed', 'à recepção')}`}
              />
              <Kpi
                icon={<Timer size={15} strokeWidth={1.5} />}
                label={tt('kiosk.mgr.kpi.avg', 'Tempo médio')}
                text={duration(k.avg_seconds_7d)}
                meta={tt('kiosk.mgr.kpi.avgMeta', 'atendimentos concluídos · 7 dias')}
              />
              <Kpi
                icon={k.devices_online ? <Wifi size={15} strokeWidth={1.5} /> : <WifiOff size={15} strokeWidth={1.5} />}
                label={tt('kiosk.mgr.kpi.online', 'Dispositivos online')}
                value={k.devices_online}
                suffix={` / ${totalDevices}`}
                meta={`${k.sessions_today} ${tt('kiosk.mgr.kpi.sessionsToday', 'atendimentos hoje')}`}
              />
            </div>
          </Reveal>
        ) : null}

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="glass-subtle inline-flex flex-wrap gap-1 rounded-full p-1" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={cn(
                  'rounded-full px-4 py-2 text-sm transition duration-domus-fast ease-domus',
                  tab === t.key ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                )}
              >
                {t.label}
                {t.count !== undefined ? <span className="ml-1.5 font-mono text-[11px] text-ink-300">{t.count}</span> : null}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void refresh()} className="cc-btn-ghost !py-2 !text-xs">
            <RefreshCw size={13} strokeWidth={1.5} />
            {tt('kiosk.mgr.refresh', 'Atualizar')}
          </button>
        </div>

        {data && propertyId ? (
          <>
            {tab === 'sessions' ? <SessionsTab sessions={data.sessions} onOpen={setDetailId} /> : null}
            {tab === 'devices' ? (
              <DevicesTab propertyId={propertyId} devices={data.devices} kioskUrl={kioskUrl} confirm={confirm} onChanged={refresh} />
            ) : null}
            {tab === 'locks' ? (
              <LocksTab
                propertyId={propertyId}
                locks={data.locks}
                rooms={data.rooms}
                codes={data.codes}
                locksIntegration={locksInt}
                confirm={confirm}
                onChanged={refresh}
              />
            ) : null}
            {tab === 'settings' ? (
              <SettingsTab propertyId={propertyId} settings={data.settings} documents={data.documents} onChanged={refresh} />
            ) : null}
          </>
        ) : null}
      </main>

      <SessionDetailModal
        sessionId={detailId}
        propertyId={propertyId ?? null}
        onClose={() => setDetailId(null)}
        onChanged={refresh}
      />
      <ConfirmHost />
    </>
  )
}

function Kpi({
  icon,
  label,
  value,
  suffix,
  text,
  meta,
}: {
  icon: React.ReactNode
  label: string
  value?: number
  suffix?: string
  text?: string
  meta: string
}) {
  return (
    <div className="card-luxury p-4">
      <p className="flex items-center gap-1.5 text-ink-400">
        {icon}
        <span className="kicker !text-[10px] !text-current">{label}</span>
      </p>
      <p className="mt-3 font-display text-[32px] leading-none text-ink-700">
        {text ?? <CountUp value={value ?? 0} />}
        {suffix ? <span className="text-base text-ink-300">{suffix}</span> : null}
      </p>
      <p className="mono-label mt-2 !normal-case !tracking-[0.02em]">{meta}</p>
    </div>
  )
}

// ─── Atendimentos ───────────────────────────────────────────────────────

function SessionsTab({ sessions, onOpen }: { sessions: SessionRow[]; onOpen: (id: string) => void }) {
  const { tt } = useTheme()
  const [filter, setFilter] = useState<'all' | 'checkin' | 'checkout' | 'attention'>('all')
  const list = useMemo(
    () =>
      sessions.filter((s) =>
        filter === 'all'
          ? true
          : filter === 'attention'
            ? s.result === 'handed_off' || s.result === 'failed' || s.result === 'abandoned'
            : s.flow === filter,
      ),
    [sessions, filter],
  )
  const resultLabel: Record<SessionRow['result'], string> = {
    completed: tt('kiosk.mgr.res.completed', 'Concluído'),
    in_progress: tt('kiosk.mgr.res.progress', 'Em andamento'),
    abandoned: tt('kiosk.mgr.res.abandoned', 'Abandonado'),
    handed_off: tt('kiosk.mgr.res.handed', 'Recepção'),
    failed: tt('kiosk.mgr.res.failed', 'Falhou'),
  }
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['all', tt('kiosk.mgr.filter.all', 'Todos')],
            ['checkin', tt('kiosk.mgr.filter.checkin', 'Check-in')],
            ['checkout', tt('kiosk.mgr.filter.checkout', 'Check-out')],
            ['attention', tt('kiosk.mgr.filter.attention', 'Precisam de atenção')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={cn('rounded-full px-3.5 py-1.5 text-xs transition', filter === key ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}
          >
            {label}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <EmptyState title={tt('kiosk.mgr.sessionsEmpty', 'Nenhum atendimento ainda.')} meta={tt('kiosk.mgr.sessionsEmptyMeta', 'o primeiro aparece aqui em tempo real')} />
      ) : (
        <div className="card-luxury overflow-hidden">
          <ul className="divide-y divide-bone-200">
            {list.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  className="grid w-full grid-cols-[56px_1fr_auto] items-center gap-4 px-4 py-3.5 text-left transition-colors duration-domus-fast hover:bg-ink-700/[0.03] md:grid-cols-[64px_1.4fr_1fr_0.8fr_auto]"
                >
                  <span className="font-mono text-xs text-ink-400">
                    {hhmm(s.started_at)}
                    <span className="block text-[10px] text-ink-300">{new Date(s.started_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink-700">{s.guest_name ?? tt('kiosk.mgr.guestUnknown', 'Hóspede')}</span>
                    <span className="mono-label block truncate">
                      {s.confirmation_code ?? '—'} · {s.flow === 'checkin' ? tt('kiosk.mgr.flow.in', 'check-in') : tt('kiosk.mgr.flow.out', 'check-out')}
                      {s.room_number ? ` · ${tt('kiosk.mgr.room', 'quarto')} ${s.room_number}` : ''}
                    </span>
                  </span>
                  <span className="hidden text-xs text-ink-400 md:block">
                    {s.device_name ?? '—'}
                    <span className="block font-mono text-[10px] text-ink-300">
                      {s.lookup_method === 'qr' ? 'QR' : tt('kiosk.mgr.byCode', 'sobrenome + código')} · {duration(s.duration_seconds)}
                    </span>
                  </span>
                  <span className="hidden font-mono text-xs text-ink-500 md:block">{s.amount_paid > 0 ? brl(s.amount_paid) : '—'}</span>
                  <span className="flex flex-col items-end gap-1">
                    <span className={RESULT_BADGE[s.result]}>{resultLabel[s.result]}</span>
                    <span className="mono-label !text-[10px]">
                      {s.result === 'completed' ? (s.key_status ? `${tt('kiosk.mgr.key', 'chave')} ${s.key_status}` : '') : s.result_reason ?? s.step}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function SessionDetailModal({
  sessionId,
  propertyId,
  onClose,
  onChanged,
}: {
  sessionId: string | null
  propertyId: string | null
  onClose: () => void
  onChanged: () => void
}) {
  const { tt } = useTheme()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(false)
  const [docUrl, setDocUrl] = useState<{ url: string; kind: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!sessionId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('kiosk_session_detail', { p_session_id: sessionId })
      if (!error && data && (data as Detail).ok) setDetail(data as Detail)
      else setDetail(null)
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    setDetail(null)
    setDocUrl(null)
    void load()
  }, [load])

  const viewDoc = async (id: string) => {
    setBusy(id)
    try {
      const res = await fetch('/api/kiosk/manager/document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: id }),
      })
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; kind?: string; error?: string }
      if (j.ok && j.url) setDocUrl({ url: j.url, kind: j.kind ?? '' })
      else toast.error(j.error === 'file_unavailable' ? tt('kiosk.mgr.docMissing', 'Arquivo indisponível no armazenamento.') : tt('kiosk.mgr.docError', 'Não foi possível abrir o documento.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const discardDoc = async (id: string) => {
    if (!propertyId) return
    setBusy(id)
    try {
      const res = await fetch('/api/kiosk/manager/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId, document_id: id }),
      })
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean }
      if (j.ok) {
        toast.success(tt('kiosk.mgr.docDiscarded', 'Documento descartado.'))
        setDocUrl(null)
        await load()
        onChanged()
      } else toast.error(tt('kiosk.mgr.docDiscardError', 'Não foi possível descartar.'))
    } finally {
      setBusy(null)
    }
  }

  const s = detail?.session
  const kindLabel = (k: string) =>
    k === 'signature' ? tt('kiosk.mgr.doc.signature', 'Assinatura') : k === 'document_back' ? tt('kiosk.mgr.doc.back', 'Documento (verso)') : tt('kiosk.mgr.doc.front', 'Documento')

  return (
    <Modal open={!!sessionId} onClose={onClose} title={tt('kiosk.mgr.detail', 'Atendimento no quiosque')} size="lg">
      {loading && !detail ? (
        <div className="flex items-center gap-2 text-sm text-ink-400">
          <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
          {tt('kiosk.mgr.loading', 'Carregando…')}
        </div>
      ) : !detail || !s ? (
        <EmptyState title={tt('kiosk.mgr.detailMissing', 'Atendimento não encontrado.')} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="mono-label">{tt('kiosk.mgr.guest', 'Hóspede')}</p>
              <p className="mt-1 font-display text-lg text-ink-700">{detail.reservation?.guest_name ?? '—'}</p>
              {detail.reservation ? (
                <Link href={`/manager/reservations/${detail.reservation.id}`} className="text-xs text-ink-400 underline hover:text-clay-500">
                  {detail.reservation.confirmation_code}
                </Link>
              ) : null}
            </div>
            <div>
              <p className="mono-label">{tt('kiosk.mgr.result', 'Resultado')}</p>
              <p className="mt-1 text-sm text-ink-700">
                <span className={RESULT_BADGE[s.result as SessionRow['result']] ?? 'cc-badge-meta'}>{s.result}</span>
                {s.result_reason ? <span className="ml-2 font-mono text-xs text-ink-400">{s.result_reason}</span> : null}
              </p>
              <p className="mt-1 font-mono text-xs text-ink-400">
                {ddmmhhmm(s.started_at)} → {s.completed_at ? hhmm(s.completed_at) : '—'}
              </p>
            </div>
            <div>
              <p className="mono-label">{tt('kiosk.mgr.deviceRoom', 'Dispositivo · quarto')}</p>
              <p className="mt-1 text-sm text-ink-700">{detail.device?.name ?? '—'}</p>
              <p className="font-mono text-xs text-ink-400">
                {detail.room ? `${detail.room.number} · ${detail.room.room_type ?? ''}` : tt('kiosk.mgr.noRoom', 'sem quarto')}
              </p>
            </div>
          </div>

          {/* Linha do tempo */}
          <div>
            <p className="kicker mb-3">{tt('kiosk.mgr.timeline', 'Linha do tempo')}</p>
            <ol className="relative space-y-2 border-l border-bone-300 pl-4">
              {s.timeline.map((ev, i) => (
                <li key={i} className="text-sm">
                  <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-sage-500/70" />
                  <span className="font-mono text-xs text-ink-400">{hhmm(ev.at)}</span>{' '}
                  <span className="text-ink-700">{ev.step}</span>
                  {ev.note ? <span className="ml-1 font-mono text-xs text-ink-400">· {ev.note}</span> : null}
                </li>
              ))}
            </ol>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Pagamentos */}
            <div className="card-luxury p-4">
              <p className="kicker mb-2">{tt('kiosk.mgr.payments', 'Pagamentos')}</p>
              {s.payments.length === 0 ? (
                <p className="text-sm text-ink-400">{tt('kiosk.mgr.noPayments', 'Nenhuma cobrança neste atendimento.')}</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {s.payments.map((p) => (
                    <li key={p.reference} className="flex items-center justify-between gap-2">
                      <span className="text-ink-600">
                        {p.kind === 'deposit' ? tt('kiosk.mgr.deposit', 'Caução') : tt('kiosk.mgr.balance', 'Saldo')} · {p.method}
                        {p.simulated ? <span className="cc-badge-meta ml-1.5">demo</span> : null}
                      </span>
                      <span className="font-mono text-xs text-ink-700">
                        {brl(p.amount)} · {p.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mono-label mt-3">
                {tt('kiosk.mgr.depositStatus', 'Caução')}: {s.deposit_status}
              </p>
            </div>

            {/* Chave */}
            <div className="card-luxury p-4">
              <p className="kicker mb-2">{tt('kiosk.mgr.digitalKey', 'Chave digital')}</p>
              {detail.key ? (
                <div className="space-y-1 text-sm">
                  <p className="font-mono text-ink-700">
                    {detail.key.code_hint} · {detail.key.status}
                    {detail.key.simulated ? <span className="cc-badge-meta ml-1.5">demo</span> : null}
                  </p>
                  <p className="font-mono text-xs text-ink-400">
                    {ddmmhhmm(detail.key.valid_from)} → {ddmmhhmm(detail.key.valid_until)}
                  </p>
                  {detail.key.last_error ? <p className="text-xs text-status-alert-text">{detail.key.last_error}</p> : null}
                </div>
              ) : (
                <p className="text-sm text-ink-400">{tt('kiosk.mgr.noKey', 'Sem chave emitida.')}</p>
              )}
            </div>
          </div>

          {/* Dados e documentos */}
          <div className="card-luxury p-4">
            <p className="kicker mb-2">{tt('kiosk.mgr.compliance', 'Dados, termos e documento')}</p>
            <div className="grid gap-2 text-sm sm:grid-cols-3">
              <p className="text-ink-600">
                {tt('kiosk.mgr.reviewed', 'Dados FNRH')}: <span className="font-mono text-xs">{s.reviewed_at ? hhmm(s.reviewed_at) : '—'}</span>
                {s.guest_data?.changed?.length ? <span className="block font-mono text-[11px] text-ink-400">{s.guest_data.changed.join(', ')}</span> : null}
              </p>
              <p className="text-ink-600">
                {tt('kiosk.mgr.signed', 'Termos')}: <span className="font-mono text-xs">{s.signed_at ? `${hhmm(s.signed_at)} · v${s.terms_version}` : '—'}</span>
              </p>
              <p className="text-ink-600">
                {tt('kiosk.mgr.trip', 'Viagem')}:{' '}
                <span className="font-mono text-xs">{[s.guest_data?.travel_purpose, s.guest_data?.transport_means, s.guest_data?.origin_city].filter(Boolean).join(' · ') || '—'}</span>
              </p>
            </div>

            {detail.can_view_documents ? (
              <ul className="mt-4 space-y-2">
                {detail.documents.length === 0 ? <li className="text-sm text-ink-400">{tt('kiosk.mgr.noDocs', 'Nenhuma imagem capturada.')}</li> : null}
                {detail.documents.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-[14px] border border-bone-200 px-3 py-2 text-sm">
                    <span className="font-medium text-ink-700">{kindLabel(d.kind)}</span>
                    <span className="font-mono text-xs text-ink-400">
                      {d.purged_at
                        ? `${tt('kiosk.mgr.purgedAt', 'descartado')} ${ddmmhhmm(d.purged_at)}`
                        : `${tt('kiosk.mgr.expiresAt', 'apaga em')} ${ddmmhhmm(d.expires_at)}`}
                      {` · ${d.access_count} ${tt('kiosk.mgr.accesses', 'acessos')}`}
                    </span>
                    {!d.purged_at ? (
                      <span className="ml-auto flex gap-1">
                        <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" disabled={busy === d.id} onClick={() => void viewDoc(d.id)}>
                          <Eye size={13} strokeWidth={1.5} />
                          {tt('kiosk.mgr.view', 'Ver')}
                        </button>
                        {d.kind !== 'signature' ? (
                          <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" disabled={busy === d.id} onClick={() => void discardDoc(d.id)}>
                            <FileX2 size={13} strokeWidth={1.5} />
                            {tt('kiosk.mgr.discard', 'Descartar agora')}
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-400">{tt('kiosk.mgr.docsRestricted', 'Imagens visíveis só para gerência.')}</p>
            )}
            {docUrl ? (
              <div className="mt-4 space-y-2">
                <img src={docUrl.url} alt={kindLabel(docUrl.kind)} className="max-h-[360px] w-full rounded-[14px] bg-bone-100 object-contain" />
                <p className="mono-label">{tt('kiosk.mgr.signedUrl', 'link temporário · expira em 60 s · acesso registrado na auditoria')}</p>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  )
}

// ─── Dispositivos ───────────────────────────────────────────────────────

type ConfirmFn = ReturnType<typeof useConfirm>['confirm']

function DevicesTab({
  propertyId,
  devices,
  kioskUrl,
  confirm,
  onChanged,
}: {
  propertyId: string
  devices: Device[]
  kioskUrl: string
  confirm: ConfirmFn
  onChanged: () => void
}) {
  const { tt } = useTheme()
  const [form, setForm] = useState<{ name: string; location: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [pairing, setPairing] = useState<{ device: string; code: string; expires_at: string } | null>(null)

  const create = async () => {
    if (!form?.name.trim()) {
      toast.error(tt('kiosk.mgr.nameRequired', 'Dê um nome ao dispositivo.'))
      return
    }
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('kiosk_device_create', {
        p_property_id: propertyId,
        p_name: form.name,
        p_location: form.location || null,
      })
      const r = data as { ok: boolean; error?: string; pairing_code?: string; expires_at?: string; device_id?: string } | null
      if (error || !r?.ok) {
        toast.error(r?.error === 'device_limit' ? tt('kiosk.mgr.deviceLimit', 'Limite de 20 dispositivos.') : tt('kiosk.mgr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      setPairing({ device: form.name, code: r.pairing_code ?? '', expires_at: r.expires_at ?? '' })
      setForm(null)
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const newCode = async (d: Device) => {
    if (d.status === 'active') {
      const ok = await confirm({
        title: tt('kiosk.mgr.newCodeTitle', 'Gerar novo código?'),
        description: tt('kiosk.mgr.newCodeDesc', 'O tablet atual é desconectado e volta à tela de pareamento.'),
        confirmLabel: tt('kiosk.mgr.newCodeConfirm', 'Gerar código'),
      })
      if (!ok) return
    }
    const { data, error } = await supabase.rpc('kiosk_device_new_code', { p_device_id: d.id })
    const r = data as { ok: boolean; pairing_code?: string; expires_at?: string } | null
    if (error || !r?.ok) {
      toast.error(tt('kiosk.mgr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
      return
    }
    setPairing({ device: d.name, code: r.pairing_code ?? '', expires_at: r.expires_at ?? '' })
    onChanged()
  }

  const remove = async (d: Device) => {
    const ok = await confirm({
      title: `${tt('kiosk.mgr.removeTitle', 'Remover')} ${d.name}?`,
      description: tt('kiosk.mgr.removeDesc', 'O tablet perde o acesso na hora. O histórico de atendimentos fica.'),
      confirmLabel: tt('kiosk.mgr.remove', 'Remover'),
      variant: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.rpc('kiosk_device_revoke', { p_device_id: d.id })
    if (error) toast.error(tt('kiosk.mgr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
    else {
      toast.success(tt('kiosk.mgr.removed', 'Dispositivo removido.'))
      onChanged()
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex justify-end">
        <button type="button" className="cc-btn-primary" onClick={() => setForm({ name: '', location: '' })}>
          <Plus size={14} strokeWidth={1.5} />
          {tt('kiosk.mgr.pair', 'Parear dispositivo')}
        </button>
      </div>

      {devices.length === 0 ? (
        <EmptyState
          title={tt('kiosk.mgr.devicesEmpty', 'Nenhum tablet pareado.')}
          description={tt('kiosk.mgr.devicesEmptyDesc', 'Abra o endereço do quiosque no tablet e digite o código de pareamento.')}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {devices.map((d) => (
            <article key={d.id} className="card-luxury flex flex-col gap-4 p-5">
              <div className="flex items-start gap-3">
                <span className="glass-subtle flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sage-500">
                  <Tablet size={18} strokeWidth={1.5} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-lg leading-tight text-ink-700">{d.name}</h3>
                  <p className="text-xs text-ink-400">{d.location ?? '—'}</p>
                </div>
                <span className="flex items-center gap-1.5 text-xs text-ink-500">
                  <span
                    className={cn('h-2 w-2 rounded-full', d.status === 'pending' ? 'status-dot-yellow' : d.online ? 'status-dot-green' : 'bg-ink-200')}
                    aria-hidden
                  />
                  {d.status === 'pending'
                    ? tt('kiosk.mgr.pending', 'Aguardando pareamento')
                    : d.online
                      ? tt('kiosk.mgr.online', 'Online')
                      : tt('kiosk.mgr.offline', 'Offline')}
                </span>
              </div>
              <dl className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <dt className="mono-label">{tt('kiosk.mgr.lastSeen', 'Último sinal')}</dt>
                  <dd className="mt-1 text-ink-700">{relative(d.last_heartbeat_at, tt)}</dd>
                </div>
                <div>
                  <dt className="mono-label">{tt('kiosk.mgr.today', 'Hoje')}</dt>
                  <dd className="mt-1 text-ink-700">
                    {d.sessions_today} {tt('kiosk.mgr.sessionsShort', 'atend.')}
                  </dd>
                </div>
                <div>
                  <dt className="mono-label">{tt('kiosk.mgr.step', 'Tela')}</dt>
                  <dd className="mt-1 font-mono text-ink-700">{d.current_step ?? '—'}</dd>
                </div>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2">
                <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => void newCode(d)}>
                  <RotateCcw size={13} strokeWidth={1.5} />
                  {d.status === 'pending' ? tt('kiosk.mgr.showCode', 'Novo código') : tt('kiosk.mgr.repair', 'Parear de novo')}
                </button>
                <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => void remove(d)}>
                  <Trash2 size={13} strokeWidth={1.5} />
                  {tt('kiosk.mgr.remove', 'Remover')}
                </button>
                {d.app_version ? <span className="mono-label ml-auto self-center">v{d.app_version}</span> : null}
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={tt('kiosk.mgr.pair', 'Parear dispositivo')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setForm(null)}>
              {tt('kiosk.mgr.cancel', 'Cancelar')}
            </button>
            <button type="button" className="cc-btn-primary" disabled={saving} onClick={() => void create()}>
              {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('kiosk.mgr.generate', 'Gerar código')}
            </button>
          </div>
        }
      >
        {form ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="kd-name">{tt('kiosk.mgr.deviceName', 'Nome')}</label>
              <input id="kd-name" className="input" value={form.name} placeholder="Totem do lobby" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="kd-loc">{tt('kiosk.mgr.deviceLocation', 'Local')}</label>
              <input id="kd-loc" className="input" value={form.location} placeholder="Lobby · ao lado da recepção" onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </div>
          </div>
        ) : null}
      </Modal>

      <PairingCodeModal pairing={pairing} kioskUrl={kioskUrl} onClose={() => setPairing(null)} />
    </section>
  )
}

function PairingCodeModal({
  pairing,
  kioskUrl,
  onClose,
}: {
  pairing: { device: string; code: string; expires_at: string } | null
  kioskUrl: string
  onClose: () => void
}) {
  const { tt } = useTheme()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!pairing) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [pairing])
  const left = pairing ? Math.max(0, new Date(pairing.expires_at).getTime() - now) : 0
  return (
    <Modal open={!!pairing} onClose={onClose} title={pairing ? `${tt('kiosk.mgr.pairing', 'Parear')} ${pairing.device}` : undefined}>
      {pairing ? (
        <div className="grid items-center gap-6 sm:grid-cols-[auto_1fr]">
          <div className="mx-auto rounded-[18px] bg-bone-50 p-2">
            <QrCode value={kioskUrl} size={168} label={tt('kiosk.mgr.qrLink', 'QR do endereço do quiosque')} />
          </div>
          <div className="space-y-3">
            <p className="text-sm text-ink-500">
              {tt('kiosk.mgr.pairStep1', '1. No tablet, escaneie o QR ou abra')} <span className="font-mono text-xs text-ink-700">{kioskUrl.replace(/^https?:\/\//, '')}</span>
            </p>
            <p className="text-sm text-ink-500">{tt('kiosk.mgr.pairStep2', '2. Digite o código:')}</p>
            <p className="font-mono text-[34px] tracking-[0.18em] text-ink-700">{pairing.code}</p>
            <p className="mono-label">
              {left > 0
                ? `${tt('kiosk.mgr.expiresIn', 'expira em')} ${String(Math.floor(left / 60000)).padStart(2, '0')}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`
                : tt('kiosk.mgr.expired', 'código expirado · gere outro')}
            </p>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

// ─── Fechaduras ─────────────────────────────────────────────────────────

type ProviderLock = { id: string; alias: string | null; name: string | null; battery: number | null; hasGateway: boolean }

function LocksTab({
  propertyId,
  locks,
  rooms,
  codes,
  locksIntegration,
  confirm,
  onChanged,
}: {
  propertyId: string
  locks: LockRow[]
  rooms: RoomRow[]
  codes: CodeRow[]
  locksIntegration: IntegrationInfo | undefined
  confirm: ConfirmFn
  onChanged: () => void
}) {
  const { tt } = useTheme()
  const [form, setForm] = useState<{ room_id: string; external_lock_id: string; lock_alias: string; has_gateway: boolean; notes: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [providerLocks, setProviderLocks] = useState<ProviderLock[] | null>(null)
  const [reissued, setReissued] = useState<{ code: string; valid_until: string; simulated: boolean; note: string | null; who: string } | null>(null)
  const live = !!locksIntegration?.usable
  const lockByRoom = useMemo(() => new Map(locks.map((l) => [l.room_id, l])), [locks])

  const openForm = (room: RoomRow) => {
    const l = lockByRoom.get(room.id)
    setForm({
      room_id: room.id,
      external_lock_id: l?.external_lock_id ?? '',
      lock_alias: l?.lock_alias ?? `Quarto ${room.number}`,
      has_gateway: l?.has_gateway ?? true,
      notes: l?.notes ?? '',
    })
  }

  const save = async () => {
    if (!form) return
    if (!form.external_lock_id.trim()) {
      toast.error(tt('kiosk.mgr.lockIdRequired', 'Informe o ID da fechadura.'))
      return
    }
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('room_lock_save', {
        p_property_id: propertyId,
        p_room_id: form.room_id,
        p_external_lock_id: form.external_lock_id,
        p_lock_alias: form.lock_alias || null,
        p_has_gateway: form.has_gateway,
        p_notes: form.notes || null,
        p_provider: 'ttlock',
      })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(r?.error === 'lock_in_use' ? tt('kiosk.mgr.lockInUse', 'Esta fechadura já está em outro quarto.') : tt('kiosk.mgr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      toast.success(tt('kiosk.mgr.lockSaved', 'Fechadura mapeada.'))
      setForm(null)
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const unmap = async (l: LockRow) => {
    const ok = await confirm({
      title: `${tt('kiosk.mgr.unmapTitle', 'Desvincular fechadura do quarto')} ${l.room_number}?`,
      description: tt('kiosk.mgr.unmapDesc', 'Novas chaves deste quarto passam a ser retiradas na recepção.'),
      confirmLabel: tt('kiosk.mgr.unmap', 'Desvincular'),
      variant: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.rpc('room_lock_delete', { p_property_id: propertyId, p_room_id: l.room_id })
    if (error) toast.error(tt('kiosk.mgr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
    else onChanged()
  }

  const post = async (action: string, body: Record<string, unknown>) => {
    const res = await fetch(`/api/kiosk/manager/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ property_id: propertyId, ...body }),
    })
    return (await res.json().catch(() => ({}))) as Record<string, unknown>
  }

  const sync = async () => {
    setSyncing(true)
    try {
      const r = await post('locks', {})
      if (!r.ok) {
        toast.error(String(r.error ?? tt('kiosk.mgr.syncError', 'Não foi possível consultar a TTLock.')))
        return
      }
      if (r.simulated) {
        toast(tt('kiosk.mgr.syncDemo', 'Sem credenciais TTLock — conecte em Integrações para listar as fechaduras.'))
        return
      }
      setProviderLocks((r.locks as ProviderLock[]) ?? [])
      toast.success(`${(r.locks as unknown[])?.length ?? 0} ${tt('kiosk.mgr.locksFound', 'fechaduras na conta TTLock.')}`)
      onChanged()
    } finally {
      setSyncing(false)
    }
  }

  const testConn = async () => {
    const r = await post('test-locks', {})
    if (r.ok) toast.success(String(r.detail ?? tt('kiosk.mgr.connected', 'Conectado.')))
    else toast.error(r.error === 'not_configured' ? tt('kiosk.mgr.notConfigured', 'TTLock não configurada.') : String(r.error))
    onChanged()
  }

  const revoke = async (c: CodeRow) => {
    const ok = await confirm({
      title: `${tt('kiosk.mgr.revokeTitle', 'Revogar a chave do quarto')} ${c.room_number}?`,
      description: tt('kiosk.mgr.revokeDesc', 'A senha deixa de abrir a porta. Use Reemitir para dar uma nova ao hóspede.'),
      confirmLabel: tt('kiosk.mgr.revoke', 'Revogar'),
      variant: 'danger',
    })
    if (!ok) return
    const r = await post('revoke-key', { code_id: c.id })
    if (r.ok) toast.success(Number(r.expiring) > 0 ? tt('kiosk.mgr.revokeExpiring', 'Sem gateway: a senha expira no fim da estadia.') : tt('kiosk.mgr.revoked', 'Chave revogada.'))
    else toast.error(tt('kiosk.mgr.revokeError', 'Não foi possível revogar.'))
    onChanged()
  }

  const reissue = async (c: CodeRow) => {
    const ok = await confirm({
      title: `${tt('kiosk.mgr.reissueTitle', 'Reemitir a chave de')} ${c.guest_name ?? c.confirmation_code}?`,
      description: tt('kiosk.mgr.reissueDesc', 'A senha atual é revogada e uma nova é gerada até o check-out.'),
      confirmLabel: tt('kiosk.mgr.reissue', 'Reemitir'),
    })
    if (!ok) return
    const r = await post('reissue-key', { reservation_id: c.reservation_id })
    if (r.ok) {
      setReissued({
        code: String(r.code),
        valid_until: String(r.valid_until),
        simulated: !!r.simulated,
        note: (r.note as string | null) ?? null,
        who: c.guest_name ?? c.confirmation_code ?? '',
      })
    } else toast.error(String(r.message ?? tt('kiosk.mgr.reissueError', 'Não foi possível reemitir.')))
    onChanged()
  }

  return (
    <section className="space-y-6">
      <div className="card-luxury flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <LockKeyhole size={18} strokeWidth={1.5} className="shrink-0 text-sage-500" />
        <div className="flex-1 text-sm">
          <p className="text-ink-700">
            TTLock ·{' '}
            {live ? tt('kiosk.mgr.ttlockLive', 'conectada') : tt('kiosk.mgr.ttlockDemo', 'não conectada — chaves em modo demonstração')}
          </p>
          {locksIntegration?.last_error ? <p className="text-xs text-status-alert-text">{locksIntegration.last_error}</p> : null}
          <p className="mono-label">
            {locks.length} {tt('kiosk.mgr.of', 'de')} {rooms.length} {tt('kiosk.mgr.roomsMapped', 'quartos com fechadura')}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => void testConn()}>
            <ShieldCheck size={13} strokeWidth={1.5} />
            {tt('kiosk.mgr.test', 'Testar')}
          </button>
          <button type="button" className="cc-btn-secondary !py-2 !text-xs" disabled={syncing} onClick={() => void sync()}>
            {syncing ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={13} strokeWidth={1.5} />}
            {tt('kiosk.mgr.sync', 'Sincronizar fechaduras')}
          </button>
        </div>
      </div>

      {/* Quartos ↔ fechaduras */}
      {rooms.length === 0 ? (
        <EmptyState title={tt('kiosk.mgr.noRooms', 'Nenhum quarto cadastrado.')} />
      ) : (
        <div className="card-luxury overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-bone-200 text-left">
                <th className="mono-label px-4 py-3 font-normal">{tt('kiosk.mgr.room', 'quarto')}</th>
                <th className="mono-label px-4 py-3 font-normal">{tt('kiosk.mgr.lock', 'fechadura')}</th>
                <th className="mono-label hidden px-4 py-3 font-normal md:table-cell">{tt('kiosk.mgr.gateway', 'gateway')}</th>
                <th className="mono-label hidden px-4 py-3 font-normal md:table-cell">{tt('kiosk.mgr.battery', 'bateria')}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-bone-200">
              {rooms.map((room) => {
                const l = lockByRoom.get(room.id)
                return (
                  <tr key={room.id}>
                    <td className="px-4 py-3">
                      <span className="font-display text-base text-ink-700">{room.number}</span>
                      <span className="ml-2 text-xs text-ink-400">{room.room_type}</span>
                    </td>
                    <td className="px-4 py-3">
                      {l ? (
                        <>
                          <span className="font-mono text-xs text-ink-700">{l.external_lock_id}</span>
                          <span className="block text-xs text-ink-400">
                            {l.lock_alias}
                            {l.active_codes ? ` · ${l.active_codes} ${tt('kiosk.mgr.activeCodes', 'chave(s) ativa(s)')}` : ''}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-ink-300">{tt('kiosk.mgr.noLock', 'sem fechadura · retirada na recepção')}</span>
                      )}
                    </td>
                    <td className="hidden px-4 py-3 text-xs text-ink-500 md:table-cell">
                      {l ? (l.has_gateway ? tt('kiosk.mgr.yes', 'sim') : tt('kiosk.mgr.offlineCode', 'não · senha offline')) : '—'}
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      {l?.battery_level !== null && l?.battery_level !== undefined ? (
                        <span className={cn('inline-flex items-center gap-1 font-mono text-xs', l.battery_level < 30 ? 'text-status-alert-text' : 'text-ink-500')}>
                          {l.battery_level < 30 ? <BatteryLow size={14} strokeWidth={1.5} /> : <BatteryMedium size={14} strokeWidth={1.5} />}
                          {l.battery_level}%
                        </span>
                      ) : (
                        <span className="text-xs text-ink-300">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => openForm(room)}>
                        {l ? tt('kiosk.mgr.edit', 'Editar') : tt('kiosk.mgr.map', 'Mapear')}
                      </button>
                      {l ? (
                        <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => void unmap(l)} aria-label={tt('kiosk.mgr.unmap', 'Desvincular')}>
                          <Trash2 size={13} strokeWidth={1.5} />
                        </button>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Chaves ativas */}
      <div>
        <p className="kicker mb-3">{tt('kiosk.mgr.activeKeys', 'Chaves ativas')}</p>
        {codes.length === 0 ? (
          <EmptyState title={tt('kiosk.mgr.keysEmpty', 'Nenhuma chave ativa.')} meta={tt('kiosk.mgr.keysEmptyMeta', 'chaves expiram no check-out')} />
        ) : (
          <div className="card-luxury divide-y divide-bone-200">
            {codes.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <KeyRound size={15} strokeWidth={1.5} className="text-sage-500" />
                <span className="font-display text-base text-ink-700">{c.room_number ?? '—'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink-700">{c.guest_name ?? c.confirmation_code}</span>
                  <span className="mono-label block">
                    {c.code_hint} · {tt('kiosk.mgr.until', 'até')} {ddmmhhmm(c.valid_until)} · {c.method === 'period_offline' ? tt('kiosk.mgr.offlineCodeShort', 'offline') : c.provider}
                    {c.status === 'expiring' ? ` · ${tt('kiosk.mgr.expiring', 'expira sozinha')}` : ''}
                  </span>
                </span>
                {c.simulated ? <span className="cc-badge-meta">demo</span> : null}
                <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => void reissue(c)}>
                  <RotateCcw size={13} strokeWidth={1.5} />
                  {tt('kiosk.mgr.reissue', 'Reemitir')}
                </button>
                {c.status === 'active' ? (
                  <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => void revoke(c)}>
                    {tt('kiosk.mgr.revoke', 'Revogar')}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form ? `${tt('kiosk.mgr.lockFor', 'Fechadura do quarto')} ${rooms.find((r) => r.id === form.room_id)?.number ?? ''}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setForm(null)}>
              {tt('kiosk.mgr.cancel', 'Cancelar')}
            </button>
            <button type="button" className="cc-btn-primary" disabled={saving} onClick={() => void save()}>
              {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('kiosk.mgr.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {form ? (
          <div className="space-y-4">
            {providerLocks && providerLocks.length > 0 ? (
              <div className="space-y-1.5">
                <label className="cc-label" htmlFor="rl-pick">{tt('kiosk.mgr.pickLock', 'Fechaduras da conta TTLock')}</label>
                <select
                  id="rl-pick"
                  className="input"
                  value={form.external_lock_id}
                  onChange={(e) => {
                    const p = providerLocks.find((x) => x.id === e.target.value)
                    setForm({ ...form, external_lock_id: e.target.value, lock_alias: p?.alias ?? form.lock_alias, has_gateway: p?.hasGateway ?? form.has_gateway })
                  }}
                >
                  <option value="">—</option>
                  {providerLocks.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.alias ?? p.name ?? p.id} · {p.id}
                      {p.battery !== null ? ` · ${p.battery}%` : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="rl-id">{tt('kiosk.mgr.lockId', 'ID da fechadura (lockId)')}</label>
              <input id="rl-id" className="input font-mono" value={form.external_lock_id} inputMode="numeric" onChange={(e) => setForm({ ...form, external_lock_id: e.target.value })} />
              <p className="text-[11px] text-ink-400">{tt('kiosk.mgr.lockIdHint', 'No app TTLock: fechadura › Configurações › Informações básicas.')}</p>
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="rl-alias">{tt('kiosk.mgr.alias', 'Apelido')}</label>
              <input id="rl-alias" className="input" value={form.lock_alias} onChange={(e) => setForm({ ...form, lock_alias: e.target.value })} />
            </div>
            <label className="flex items-center gap-3 text-sm text-ink-600">
              <input type="checkbox" className="h-4 w-4 accent-clay-500" checked={form.has_gateway} onChange={(e) => setForm({ ...form, has_gateway: e.target.checked })} />
              {tt('kiosk.mgr.hasGateway', 'Conectada a gateway Wi-Fi (senha escolhida e revogação remota)')}
            </label>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="rl-notes">{tt('kiosk.mgr.notes', 'Observações')}</label>
              <input id="rl-notes" className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={!!reissued} onClose={() => setReissued(null)} title={tt('kiosk.mgr.newKey', 'Nova chave')}>
        {reissued ? (
          <div className="space-y-2">
            <p className="text-sm text-ink-500">{reissued.who}</p>
            <p className="font-mono text-[40px] tracking-[0.18em] text-ink-700">{reissued.code}</p>
            <p className="mono-label">
              {tt('kiosk.mgr.until', 'até')} {ddmmhhmm(reissued.valid_until)}
              {reissued.simulated ? ` · ${tt('kiosk.mgr.demoCode', 'demonstração')}` : ''}
              {reissued.note ? ` · ${reissued.note}` : ''}
            </p>
            <p className="text-xs text-ink-400">{tt('kiosk.mgr.showOnce', 'Exibida só agora. Informe ao hóspede pessoalmente.')}</p>
          </div>
        ) : null}
      </Modal>
    </section>
  )
}

// ─── Configuração ───────────────────────────────────────────────────────

function SettingsTab({
  propertyId,
  settings,
  documents,
  onChanged,
}: {
  propertyId: string
  settings: Settings
  documents: Dashboard['documents']
  onChanged: () => void
}) {
  const { tt } = useTheme()
  const [f, setF] = useState(() => ({
    ...settings,
    checkin_from: settings.checkin_from.slice(0, 5),
    checkout_until: settings.checkout_until.slice(0, 5),
    pickup_instructions: settings.pickup_instructions ?? '',
  }))
  const [saving, setSaving] = useState(false)
  const [purging, setPurging] = useState(false)

  useEffect(() => {
    setF({
      ...settings,
      checkin_from: settings.checkin_from.slice(0, 5),
      checkout_until: settings.checkout_until.slice(0, 5),
      pickup_instructions: settings.pickup_instructions ?? '',
    })
  }, [settings])

  const save = async () => {
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('kiosk_settings_save', {
        p_property_id: propertyId,
        p_settings: {
          enabled: f.enabled,
          require_document: f.require_document,
          require_signature: f.require_signature,
          require_payment: f.require_payment,
          require_deposit: f.require_deposit,
          deposit_amount: Number(f.deposit_amount) || 0,
          allow_checkout: f.allow_checkout,
          allow_early_checkin: f.allow_early_checkin,
          checkin_from: f.checkin_from,
          checkout_until: f.checkout_until,
          key_delivery: f.key_delivery,
          pickup_instructions: f.pickup_instructions,
          idle_timeout_seconds: Number(f.idle_timeout_seconds),
          document_retention_hours: Number(f.document_retention_hours),
          terms_text: f.terms_text,
        },
      })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(
          r?.error === 'out_of_range'
            ? tt('kiosk.mgr.outOfRange', 'Valor fora do permitido (inatividade 30–600 s, retenção 1–720 h, caução até R$ 50.000).')
            : tt('kiosk.mgr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'),
        )
        return
      }
      toast.success(tt('kiosk.mgr.settingsSaved', 'Configuração salva. Os quiosques atualizam em até 1 minuto.'))
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const purge = async () => {
    setPurging(true)
    try {
      const res = await fetch('/api/kiosk/manager/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId }),
      })
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; purged?: number }
      if (j.ok) toast.success(`${j.purged ?? 0} ${tt('kiosk.mgr.purged', 'documento(s) vencido(s) descartado(s).')}`)
      else toast.error(tt('kiosk.mgr.purgeError', 'Não foi possível descartar agora.'))
      onChanged()
    } finally {
      setPurging(false)
    }
  }

  const Toggle = ({ k, label, hint }: { k: 'enabled' | 'require_document' | 'require_signature' | 'require_payment' | 'require_deposit' | 'allow_checkout' | 'allow_early_checkin'; label: string; hint?: string }) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-bone-200 px-4 py-3">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-clay-500" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />
      <span>
        <span className="block text-sm text-ink-700">{label}</span>
        {hint ? <span className="block text-xs text-ink-400">{hint}</span> : null}
      </span>
    </label>
  )

  return (
    <section className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <div className="card-luxury space-y-6 p-5">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={16} strokeWidth={1.5} className="text-sage-500" />
          <h2 className="font-display text-lg text-ink-700">{tt('kiosk.mgr.flowSettings', 'Fluxo do quiosque')}</h2>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle k="enabled" label={tt('kiosk.mgr.set.enabled', 'Autoatendimento ativo')} />
          <Toggle k="allow_checkout" label={tt('kiosk.mgr.set.checkout', 'Check-out expresso')} />
        </div>

        <div>
          <p className="kicker mb-2">{tt('kiosk.mgr.set.required', 'Etapas obrigatórias')}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Toggle k="require_document" label={tt('kiosk.mgr.set.document', 'Foto do documento')} />
            <Toggle k="require_signature" label={tt('kiosk.mgr.set.signature', 'Assinatura de termos e FNRH')} />
            <Toggle k="require_payment" label={tt('kiosk.mgr.set.payment', 'Saldo pago antes do quarto')} />
            <Toggle k="require_deposit" label={tt('kiosk.mgr.set.deposit', 'Caução')} hint={tt('kiosk.mgr.set.depositHint', 'Pré-autorização no cartão ou Pix devolvido')} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="ks-dep">{tt('kiosk.mgr.set.depositAmount', 'Valor da caução (R$)')}</label>
            <input id="ks-dep" type="number" min={0} step={50} className="input" value={f.deposit_amount} disabled={!f.require_deposit} onChange={(e) => setF({ ...f, deposit_amount: Number(e.target.value) })} />
          </div>
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="ks-in">{tt('kiosk.mgr.set.checkinFrom', 'Check-in a partir de')}</label>
            <input id="ks-in" type="time" className="input" value={f.checkin_from} onChange={(e) => setF({ ...f, checkin_from: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="ks-out">{tt('kiosk.mgr.set.checkoutUntil', 'Check-out até')}</label>
            <input id="ks-out" type="time" className="input" value={f.checkout_until} onChange={(e) => setF({ ...f, checkout_until: e.target.value })} />
          </div>
        </div>
        <Toggle k="allow_early_checkin" label={tt('kiosk.mgr.set.early', 'Liberar quarto pronto antes do horário')} />

        <div className="space-y-2">
          <p className="kicker">{tt('kiosk.mgr.set.keyDelivery', 'Entrega da chave')}</p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['digital', tt('kiosk.mgr.set.keyDigital', 'Chave digital (senha)')],
                ['desk', tt('kiosk.mgr.set.keyDesk', 'Retirada na recepção')],
                ['keybox', tt('kiosk.mgr.set.keyBox', 'Cofre / envelope')],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setF({ ...f, key_delivery: v })}
                className={cn('rounded-full px-4 py-2 text-sm transition', f.key_delivery === v ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}
              >
                {label}
              </button>
            ))}
          </div>
          <textarea
            className="input min-h-[70px]"
            placeholder={tt('kiosk.mgr.set.pickupPh', 'Instruções de retirada mostradas ao hóspede')}
            value={f.pickup_instructions}
            onChange={(e) => setF({ ...f, pickup_instructions: e.target.value })}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="ks-idle">{tt('kiosk.mgr.set.idle', 'Inatividade até voltar ao início (s)')}</label>
            <input id="ks-idle" type="number" min={30} max={600} className="input" value={f.idle_timeout_seconds} onChange={(e) => setF({ ...f, idle_timeout_seconds: Number(e.target.value) })} />
          </div>
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="ks-ret">{tt('kiosk.mgr.set.retention', 'Retenção da foto do documento (h)')}</label>
            <input id="ks-ret" type="number" min={1} max={720} className="input" value={f.document_retention_hours} onChange={(e) => setF({ ...f, document_retention_hours: Number(e.target.value) })} />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="cc-label" htmlFor="ks-terms">
            {tt('kiosk.mgr.set.terms', 'Termos assinados no quiosque')} · v{settings.terms_version}
          </label>
          <textarea id="ks-terms" className="input min-h-[140px] text-sm" value={f.terms_text} onChange={(e) => setF({ ...f, terms_text: e.target.value })} />
          <p className="text-[11px] text-ink-400">{tt('kiosk.mgr.set.termsHint', 'Alterar o texto cria uma nova versão; assinaturas guardam a versão aceita.')}</p>
        </div>

        <div className="flex justify-end">
          <button type="button" className="cc-btn-secondary" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
            {tt('kiosk.mgr.save', 'Salvar')}
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <div className="card-luxury space-y-4 p-5">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} strokeWidth={1.5} className="text-sage-500" />
            <h2 className="font-display text-lg text-ink-700">{tt('kiosk.mgr.privacy', 'Privacidade dos documentos')}</h2>
          </div>
          <p className="text-sm text-ink-500">
            {tt('kiosk.mgr.privacyText', 'Fotos ficam em armazenamento privado, abertas só pela gerência por link de 60 s, com cada acesso auditado. São apagadas automaticamente após')}{' '}
            {settings.document_retention_hours} h.
          </p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="mono-label">{tt('kiosk.mgr.docsActive', 'Fotos guardadas')}</dt>
              <dd className="font-display text-2xl text-ink-700">{documents.active}</dd>
            </div>
            <div>
              <dt className="mono-label">{tt('kiosk.mgr.docsPurged', 'Descartadas · 30 dias')}</dt>
              <dd className="font-display text-2xl text-ink-700">{documents.purged_30d}</dd>
            </div>
            <div>
              <dt className="mono-label">{tt('kiosk.mgr.docsNext', 'Próximo descarte')}</dt>
              <dd className="text-ink-700">{ddmmhhmm(documents.next_expiry)}</dd>
            </div>
            <div>
              <dt className="mono-label">{tt('kiosk.mgr.docsAccess', 'Acessos · 30 dias')}</dt>
              <dd className="text-ink-700">{documents.accesses_30d}</dd>
            </div>
          </dl>
          <button type="button" className="cc-btn-ghost !text-xs" disabled={purging} onClick={() => void purge()}>
            {purging ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <FileX2 size={13} strokeWidth={1.5} />}
            {tt('kiosk.mgr.purgeNow', 'Descartar vencidos agora')}
            {documents.expired_pending ? ` (${documents.expired_pending})` : ''}
          </button>
        </div>
        <div className="card-luxury space-y-2 p-5 text-sm text-ink-500">
          <p className="kicker">{tt('kiosk.mgr.howTitle', 'Como o hóspede usa')}</p>
          <p>{tt('kiosk.mgr.how1', 'Check-in: sobrenome + código (ou QR do pré-check-in) → dados FNRH → documento → assinatura → saldo e caução → quarto pronto → senha da porta.')}</p>
          <p>{tt('kiosk.mgr.how2', 'Check-out: conta revisada no tablet → pagamento do saldo → estadia encerrada e senha revogada.')}</p>
        </div>
      </div>
    </section>
  )
}
