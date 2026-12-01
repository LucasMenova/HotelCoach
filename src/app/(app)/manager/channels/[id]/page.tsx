'use client'

/**
 * Detalhe de canal — conexão, mapeamento de quartos/planos, reservas
 * recebidas, fila e histórico real de sincronização.
 *
 * Backend: channel_detail, channel_mapping_upsert/delete (migration 114).
 * Sync real: /api/channels/sync; catálogo do channel manager:
 * /api/channels/rooms; conexão Channex: /api/channels/channex/connect.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, RefreshCw, Pause, Play, AlertTriangle, CheckCircle2,
  Globe, BedDouble, ArrowDownToLine, ArrowUpFromLine, Activity, Plug, Trash2, Inbox,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { translateRpcError } from '@/lib/rpc-errors'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Connection = {
  id: string
  property_id: string
  vendor: string
  display_name: string
  status: 'pending' | 'connected' | 'paused' | 'error' | 'disconnected'
  last_sync_at: string | null
  last_error: string | null
  last_error_at: string | null
  created_at: string
  ota_property_id?: string | null
  is_manager?: boolean
}

type Inbound = {
  id: number
  status_in: string
  outcome: 'created' | 'modified' | 'cancelled' | 'duplicate' | 'needs_review' | 'ignored' | 'error'
  channel: string | null
  external_ref: string | null
  reservation_id: string | null
  confirmation_code: string | null
  overbooked: boolean
  error: string | null
  created_at: string
}

type ExternalRoom = { id: string; name: string; ratePlans: { id: string; name: string }[] }
type RoomTypeLite = { id: string; name: string; code: string }
type PlanLite = { id: string; name: string; code: string }

const OUTCOME_LABEL: Record<Inbound['outcome'], { label: string; cls: string }> = {
  created:      { label: 'Criada',        cls: 'text-sage-700' },
  modified:     { label: 'Alterada',      cls: 'text-sage-700' },
  cancelled:    { label: 'Cancelada',     cls: 'text-ink-500' },
  duplicate:    { label: 'Duplicada',     cls: 'text-ink-400' },
  needs_review: { label: 'Revisar',       cls: 'text-status-attention-text' },
  ignored:      { label: 'Ignorada',      cls: 'text-ink-400' },
  error:        { label: 'Erro',          cls: 'text-status-alert-text' },
}

type Mapping = {
  id: string
  domus_room_type_id: string
  domus_room_type_name: string | null
  external_room_type_id: string
  external_room_type_name: string
  external_rate_plan_id: string | null
  external_rate_plan_name: string | null
  domus_rate_plan_id?: string | null
  domus_rate_plan_name?: string | null
  active: boolean
}

type SyncLog = {
  id: number
  direction: 'push' | 'pull' | 'auth'
  kind: string
  status: 'ok' | 'error' | 'partial'
  duration_ms: number | null
  error_message: string | null
  created_at: string
}

type Detail = {
  ok: boolean
  connection?: Connection
  mappings?: Mapping[]
  sync_history?: SyncLog[]
  inbound?: Inbound[]
  error?: string
}

const VENDOR_LABEL: Record<string, string> = {
  booking_com: 'Booking.com',
  airbnb: 'Airbnb',
  expedia: 'Expedia / Hotels.com',
  decolar: 'Decolar.com',
  hotelbeds: 'Hotelbeds',
  myallocator: 'MyAllocator',
  channex: 'Channex',
  siteminder: 'SiteMinder',
  wubook: 'WuBook',
  direct: 'Site direto',
}

const STATUS_LABEL: Record<Connection['status'], { label: string; cls: string; dot: string }> = {
  pending:      { label: 'Pendente',     cls: 'bg-status-attention-soft border-status-attention-border text-status-attention-text', dot: 'status-dot-yellow' },
  connected:    { label: 'Conectado',    cls: 'bg-sage-50 border-sage-200 text-sage-700',                                         dot: 'status-dot-green' },
  paused:       { label: 'Pausado',      cls: 'bg-bone-100 border-bone-200 text-ink-500',                                         dot: 'bg-ink-300' },
  error:        { label: 'Com erro',     cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',          dot: 'status-dot-red' },
  disconnected: { label: 'Desconectado', cls: 'bg-bone-100 border-bone-200 text-ink-400',                                         dot: 'bg-ink-200' },
}

function formatDateTimeBR(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d)
  return `${dt.toLocaleDateString(getBcpLocaleNow())} ${dt.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
}

function relativeFromNow(d: string | null): string {
  if (!d) return '—'
  const min = Math.floor((Date.now() - new Date(d).getTime()) / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `${min} min`
  if (min < 1440) return `${Math.floor(min / 60)}h`
  return `${Math.floor(min / 1440)}d`
}

export default function ChannelDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { isOwner, isManager } = useAuth()
  const canManage = isOwner || isManager
  const propertyId = currentProperty?.id
  const connectionId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Detail | null>(null)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [roomTypes, setRoomTypes] = useState<RoomTypeLite[]>([])
  const [plans, setPlans] = useState<PlanLite[]>([])

  const load = useCallback(async () => {
    if (!propertyId || !connectionId) return
    setLoading(true)
    try {
      const [detRes, rtRes, rpRes] = await Promise.all([
        supabase.rpc('channel_detail', { p_connection_id: connectionId }),
        supabase.from('room_types').select('id, name, code').eq('property_id', propertyId).eq('active', true).order('display_order'),
        supabase.from('rate_plans').select('id, name, code').eq('property_id', propertyId).eq('active', true).order('display_order'),
      ])
      setRoomTypes((rtRes.data ?? []) as RoomTypeLite[])
      setPlans((rpRes.data ?? []) as PlanLite[])
      if (detRes.error) { toast.error(translateRpcError(detRes.error, t)); return }
      const result = detRes.data as Detail | null
      if (!result?.ok) { toast.error(result?.error ?? t('common.error')); return }
      setData(result)
    } finally {
      setLoading(false)
    }
  }, [propertyId, connectionId, t])

  usePageBootstrap(load, setLoading)

  // Sync real: a rota executa no channel manager e devolve o resultado.
  const syncNow = async (kind: 'ari' | 'reconcile' | 'full') => {
    setSyncing(true)
    try {
      const res = await fetch('/api/channels/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: connectionId, kind }),
      })
      const r = await res.json().catch(() => ({})) as { ok?: boolean; message?: string; error?: string }
      if (!res.ok || !r.ok) { toast.error(r.message ?? r.error ?? t('common.error')); return }
      toast.success(tt('channels.synced', 'Enviado ao channel manager'))
    } finally {
      setSyncing(false)
      load()
    }
  }

  const setStatus = async (status: Connection['status']) => {
    setBusy(true)
    const { data, error } = await supabase.rpc('channel_set_status', { p_connection_id: connectionId, p_status: status })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success('Status atualizado')
    load()
  }

  if (loading) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('nav.channels', 'Canal')} />
        <div className="mx-auto max-w-4xl px-5 md:px-10 py-8 space-y-5" aria-busy="true" aria-live="polite">
          <div className="h-4 w-20 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-36 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-20 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-56 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <span className="sr-only">Carregando canal</span>
        </div>
      </div>
    )
  }

  if (!data?.connection) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('nav.channels', 'Canal')} />
        <div className="mx-auto max-w-3xl px-5 md:px-10 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<Globe size={24} strokeWidth={1.5} />}
              title="Canal não encontrado."
              description="Ele pode ter sido removido ou pertencer a outra propriedade."
              meta={`canal · ${connectionId.slice(0, 12) || '—'}`}
              action={
                <button onClick={() => router.push('/manager/channels')} className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} /> Voltar aos canais
                </button>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const conn = data.connection
  const mappings = data.mappings ?? []
  const history = data.sync_history ?? []
  const status = STATUS_LABEL[conn.status]
  const vendorLabel = VENDOR_LABEL[conn.vendor] ?? conn.vendor

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.channels', 'Canal OTA')} />
      <div className="mx-auto max-w-4xl px-5 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/channels')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast">
          <ArrowLeft size={14} strokeWidth={1.5} /> Canais
        </button>

        {/* Cabeçalho */}
        <Reveal>
          <div className="card-luxury p-5 md:p-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-14 h-14 rounded-full bg-ink-700 text-bone-50 dark:bg-marfim-100 dark:text-petroleo-700 flex items-center justify-center font-display text-2xl shrink-0 shadow-cc-sm">
                  {(VENDOR_LABEL[conn.vendor] ?? conn.vendor).charAt(0)}
                </div>
                <div className="min-w-0">
                  <p className="kicker mb-1.5">{vendorLabel}</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="font-display text-[28px] leading-tight text-ink-700">{conn.display_name}</h1>
                    <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1.5', status.cls)}>
                      <span className={cn('h-1.5 w-1.5 rounded-full', status.dot)} aria-hidden />
                      {status.label}
                    </span>
                  </div>
                  <div className="mono-label mt-1.5">conectado em {formatDateTimeBR(conn.created_at)}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {conn.status === 'connected' && (
                  <button onClick={() => setStatus('paused')} disabled={busy}
                    className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                    <Pause size={12} strokeWidth={1.5} />
                    Pausar
                  </button>
                )}
                {conn.status === 'paused' && (
                  <button onClick={() => setStatus('connected')} disabled={busy}
                    className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                    <Play size={12} strokeWidth={1.5} />
                    Retomar
                  </button>
                )}
                {conn.status === 'error' && (
                  <button onClick={() => setStatus('connected')} disabled={busy}
                    className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                    <RefreshCw size={12} strokeWidth={1.5} />
                    Reconectar
                  </button>
                )}
              </div>
            </div>

            {conn.last_error && (
              <div className="mt-4 flex items-start gap-2.5 p-3.5 rounded-[14px] bg-status-alert-soft border border-status-alert-border text-[12px] text-status-alert-text">
                <AlertTriangle size={14} strokeWidth={1.5} className="shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="break-words">{conn.last_error}</p>
                  {conn.last_error_at && (
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.08em] mt-1.5 opacity-80">
                      erro · {formatDateTimeBR(conn.last_error_at)}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </Reveal>

        {/* Sync manual (só pra connected) */}
        {conn.status === 'connected' && (
          <Reveal delay={0.05}>
            <div className="card-luxury p-4 md:p-5">
              <div className="flex items-center justify-between gap-3 mb-3">
                <span className="kicker">Sync manual</span>
                <span className="mono-label">último · {relativeFromNow(conn.last_sync_at)}</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={() => syncNow('ari')} disabled={syncing}
                  className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                  <ArrowUpFromLine size={12} strokeWidth={1.5} />
                  Enviar tarifas e disponibilidade
                </button>
                <button onClick={() => syncNow('reconcile')} disabled={syncing}
                  className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                  <ArrowDownToLine size={12} strokeWidth={1.5} />
                  Buscar reservas
                </button>
                <button onClick={() => syncNow('full')} disabled={syncing}
                  className="cc-btn-primary !px-3.5 !py-1.5 !text-xs">
                  <RefreshCw size={12} strokeWidth={1.5} className={syncing ? 'animate-spin' : ''} />
                  Sync completo
                </button>
              </div>
            </div>
          </Reveal>
        )}

        {conn.is_manager && canManage && (
          <Reveal delay={0.08}>
            <ManagerSetup conn={conn} roomTypes={roomTypes} plans={plans} mappings={mappings} onChanged={load} />
          </Reveal>
        )}

        {(data.inbound ?? []).length > 0 && (
          <Reveal delay={0.09}>
            <section>
              <div className="flex items-center gap-3 mb-3">
                <Inbox size={14} strokeWidth={1.5} className="text-ink-300" />
                <h2 className="kicker">{tt('channels.inbound', 'Reservas recebidas')}</h2>
                <div className="flex-1 cc-rule" />
                <span className="mono-label">{data.inbound?.length}</span>
              </div>
              <div className="card-luxury overflow-hidden divide-y divide-bone-200">
                {(data.inbound ?? []).map(ib => {
                  const o = OUTCOME_LABEL[ib.outcome]
                  return (
                    <div key={ib.id} className="px-4 md:px-5 py-3 flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-ink-700 flex items-center gap-2 flex-wrap">
                          <span className={cn('font-medium', o.cls)}>{o.label}</span>
                          <span className="text-ink-300">·</span>
                          <span className="font-mono text-[12px]">{ib.external_ref ?? '—'}</span>
                          {ib.overbooked && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border">overbooking</span>
                          )}
                        </div>
                        <div className="mono-label mt-0.5">
                          {ib.status_in} · {ib.channel ?? '—'}{ib.error ? ` · ${ib.error}` : ''}
                        </div>
                      </div>
                      {ib.reservation_id && ib.confirmation_code && (
                        <Link href={`/manager/reservations/${ib.reservation_id}`} className="font-mono text-[12px] text-sage-600 hover:text-sage-700 shrink-0">
                          {ib.confirmation_code}
                        </Link>
                      )}
                      <span className="font-mono text-[10.5px] text-ink-400 shrink-0">{relativeFromNow(ib.created_at)}</span>
                    </div>
                  )
                })}
              </div>
            </section>
          </Reveal>
        )}

        {/* Mapeamentos */}
        <Reveal delay={0.1}>
          <section>
            <div className="flex items-center gap-3 mb-3">
              <BedDouble size={14} strokeWidth={1.5} className="text-ink-300" />
              <h2 className="kicker">Mapeamento de quartos</h2>
              <div className="flex-1 cc-rule" />
              <span className="mono-label">{mappings.length}</span>
            </div>
            {mappings.length === 0 ? (
              <div className="card-luxury">
                <EmptyState
                  title="Nenhum quarto mapeado."
                  description="Ligue cada tipo de quarto do hotel ao anúncio correspondente na OTA."
                  className="!py-10"
                />
              </div>
            ) : (
              <div className="card-luxury overflow-hidden divide-y divide-bone-200">
                {mappings.map(m => (
                  <div key={m.id} className="px-4 md:px-5 py-3 flex items-center gap-3 transition-colors duration-mh-fast hover:bg-sage-500/[0.04]">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-ink-700 truncate">
                        {m.domus_room_type_name ?? m.domus_room_type_id}
                      </div>
                      <div className="text-[11px] text-ink-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <Globe size={10} strokeWidth={1.5} className="shrink-0" />
                        <span>{m.external_room_type_name}</span>
                        <span className="text-ink-200">·</span>
                        <span className="font-mono">{m.external_room_type_id}</span>
                        {m.external_rate_plan_name && (
                          <>
                            <span className="text-ink-200">·</span>
                            <span>{m.external_rate_plan_name}</span>
                          </>
                        )}
                        {m.domus_rate_plan_name && (
                          <>
                            <span className="text-ink-200">·</span>
                            <span>tarifa {m.domus_rate_plan_name}</span>
                          </>
                        )}
                      </div>
                    </div>
                    {m.active ? (
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] text-sage-700 shrink-0">
                        <span className="h-1.5 w-1.5 rounded-full status-dot-green" aria-hidden />
                        ativo
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] text-ink-400 shrink-0">
                        <span className="h-1.5 w-1.5 rounded-full bg-ink-200" aria-hidden />
                        inativo
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </Reveal>

        {/* Histórico de sync */}
        <Reveal delay={0.15}>
          <section>
            <div className="flex items-center gap-3 mb-3">
              <Activity size={14} strokeWidth={1.5} className="text-ink-300" />
              <h2 className="kicker">Histórico de sync</h2>
              <div className="flex-1 cc-rule" />
              <span className="mono-label">últimas {history.length}</span>
            </div>
            {history.length === 0 ? (
              <div className="card-luxury">
                <EmptyState
                  title="Nenhum sync registrado."
                  meta="histórico · vazio"
                  className="!py-10"
                />
              </div>
            ) : (
              <div className="card-luxury overflow-hidden divide-y divide-bone-200">
                {history.map(log => (
                  <div key={log.id} className="px-4 md:px-5 py-3 flex items-center gap-3">
                    <div className={cn(
                      'w-8 h-8 rounded-full flex items-center justify-center shrink-0 border',
                      log.status === 'ok' ? 'bg-sage-50 border-sage-200 text-sage-700' :
                      log.status === 'partial' ? 'bg-status-attention-soft border-status-attention-border text-status-attention-text' :
                      'bg-status-alert-soft border-status-alert-border text-status-alert-text'
                    )}>
                      {log.status === 'ok' ? <CheckCircle2 size={13} strokeWidth={1.5} /> : <AlertTriangle size={13} strokeWidth={1.5} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-ink-700 font-mono">{log.kind}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-bone-200 bg-bone-100 text-ink-500 inline-flex items-center gap-1 font-mono uppercase tracking-[0.06em]">
                          {log.direction === 'push' ? <ArrowUpFromLine size={9} strokeWidth={1.5} /> : <ArrowDownToLine size={9} strokeWidth={1.5} />}
                          {log.direction}
                        </span>
                      </div>
                      {log.error_message && (
                        <div className="text-[11px] text-status-alert-text mt-0.5 break-words">{log.error_message}</div>
                      )}
                    </div>
                    <div className="text-right shrink-0 font-mono text-[10.5px] tabular-nums text-ink-400">
                      {log.duration_ms && <div>{log.duration_ms}ms</div>}
                      <div>{relativeFromNow(log.created_at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </Reveal>
      </div>
    </div>
  )
}

// Configuração do channel manager: ID da propriedade (Channex), teste de
// conexão e mapeamento tipo de quarto ↔ quarto/plano no provedor.
function ManagerSetup({
  conn, roomTypes, plans, mappings, onChanged,
}: {
  conn: Connection
  roomTypes: RoomTypeLite[]
  plans: PlanLite[]
  mappings: Mapping[]
  onChanged: () => void | Promise<void>
}) {
  const { t, tt } = useTheme()
  const [pid, setPid] = useState(conn.ota_property_id ?? '')
  const [busy, setBusy] = useState(false)
  const [external, setExternal] = useState<ExternalRoom[] | null>(null)
  const [draft, setDraft] = useState<Record<string, { ext: string; extPlan: string; plan: string }>>({})

  const connect = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/channels/channex/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: conn.id, channex_property_id: pid.trim() }),
      })
      const r = await res.json().catch(() => ({})) as { ok?: boolean; message?: string; detail?: string }
      if (!res.ok || !r.ok) toast.error(r.message ?? t('common.error'))
      else toast.success(`${tt('channels.connected', 'Conectado')} · ${r.detail ?? ''}`)
    } finally {
      setBusy(false)
      await onChanged()
    }
  }

  const fetchRooms = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/channels/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: conn.id }),
      })
      const r = await res.json().catch(() => ({})) as { ok?: boolean; message?: string; error?: string; room_types?: ExternalRoom[] }
      if (!res.ok || !r.ok) { toast.error(r.message ?? r.error ?? t('common.error')); return }
      setExternal(r.room_types ?? [])
      const next: Record<string, { ext: string; extPlan: string; plan: string }> = {}
      for (const rt of roomTypes) {
        const m = mappings.find(x => x.domus_room_type_id === rt.id)
        next[rt.id] = { ext: m?.external_room_type_id ?? '', extPlan: m?.external_rate_plan_id ?? '', plan: m?.domus_rate_plan_id ?? '' }
      }
      setDraft(next)
    } finally {
      setBusy(false)
    }
  }

  const save = async (roomTypeId: string) => {
    const d = draft[roomTypeId]
    const ext = external?.find(e => e.id === d?.ext)
    if (!d?.ext || !ext) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('channel_mapping_upsert', {
        p_connection_id: conn.id,
        p_domus_room_type_id: roomTypeId,
        p_external_room_type_id: ext.id,
        p_external_room_type_name: ext.name,
        p_external_rate_plan_id: d.extPlan || null,
        p_external_rate_plan_name: ext.ratePlans.find(p => p.id === d.extPlan)?.name ?? null,
        p_domus_rate_plan_id: d.plan || null,
        p_active: true,
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as { ok: boolean; error?: string }
      if (!r.ok) { toast.error(r.error ?? t('common.error')); return }
      toast.success(tt('channels.mappingSaved', 'Mapeamento salvo'))
      await onChanged()
    } finally {
      setBusy(false)
    }
  }

  const remove = async (mappingId: string) => {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('channel_mapping_delete', { p_mapping_id: mappingId })
      if (error) { toast.error(translateRpcError(error, t)); return }
      if (!(data as { ok: boolean }).ok) { toast.error(t('common.error')); return }
      await onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card-luxury p-4 md:p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Plug size={14} strokeWidth={1.5} className="text-ink-300" />
        <h2 className="kicker">{tt('channels.setup', 'Conexão e mapeamento')}</h2>
      </div>

      {conn.vendor === 'channex' ? (
        <div className="flex items-end gap-2 flex-wrap">
          <div className="flex-1 min-w-[220px]">
            <label className="cc-label" htmlFor="cx-pid">{tt('channels.channexPropertyId', 'ID da propriedade no Channex')}</label>
            <input id="cx-pid" className="input font-mono text-[12px]" value={pid} onChange={e => setPid(e.target.value)}
              placeholder="00000000-0000-0000-0000-000000000000" />
          </div>
          <button onClick={connect} disabled={busy || !pid.trim()} className="cc-btn-secondary !py-2 !text-xs">
            {tt('channels.testConnection', 'Testar conexão')}
          </button>
          <p className="w-full text-[11.5px] text-ink-400">
            {tt('channels.channexKeyHint', 'A API key fica em Integrações › Channel manager › Channex. No webhook do Channex, use a URL /api/channels/channex/webhook com o header x-mobius-webhook-token.')}
          </p>
        </div>
      ) : (
        <p className="text-[12px] text-ink-500">
          {tt('channels.myallocatorHint', 'PIN e Property ID do MyAllocator são configurados em Canais › Importar.')}{' '}
          <Link href="/manager/channels/import" className="text-sage-600 hover:text-sage-700">{tt('channels.open', 'Abrir')}</Link>
        </p>
      )}

      <div>
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="mono-label">{tt('channels.mapping', 'mapeamento')} · {mappings.length}/{roomTypes.length}</span>
          <button onClick={fetchRooms} disabled={busy} className="cc-btn-ghost !px-2.5 !py-1 !text-xs">
            <RefreshCw size={12} strokeWidth={1.5} className={busy ? 'animate-spin' : ''} />
            {tt('channels.loadCatalog', 'Carregar quartos do channel manager')}
          </button>
        </div>
        {external && (
          <div className="divide-y divide-bone-200 border-t border-bone-200">
            {roomTypes.map(rt => {
              const d = draft[rt.id] ?? { ext: '', extPlan: '', plan: '' }
              const ext = external.find(e => e.id === d.ext)
              const current = mappings.find(m => m.domus_room_type_id === rt.id)
              return (
                <div key={rt.id} className="py-2.5 grid grid-cols-1 md:grid-cols-[1fr_1.4fr_1.2fr_1fr_auto] gap-2 items-center">
                  <span className="text-sm text-ink-700">{rt.name}</span>
                  <select className="input !py-1.5 !text-xs" value={d.ext} aria-label={tt('channels.externalRoom', 'Quarto no channel manager')}
                    onChange={e => setDraft(p => ({ ...p, [rt.id]: { ...d, ext: e.target.value, extPlan: '' } }))}>
                    <option value="">{tt('channels.externalRoom', 'Quarto no channel manager')}</option>
                    {external.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                  <select className="input !py-1.5 !text-xs" value={d.extPlan} disabled={!ext || ext.ratePlans.length === 0}
                    aria-label={tt('channels.externalPlan', 'Plano no channel manager')}
                    onChange={e => setDraft(p => ({ ...p, [rt.id]: { ...d, extPlan: e.target.value } }))}>
                    <option value="">{tt('channels.externalPlan', 'Plano no channel manager')}</option>
                    {(ext?.ratePlans ?? []).map(rp => <option key={rp.id} value={rp.id}>{rp.name}</option>)}
                  </select>
                  <select className="input !py-1.5 !text-xs" value={d.plan} aria-label={tt('channels.domusPlan', 'Tarifa do hotel')}
                    onChange={e => setDraft(p => ({ ...p, [rt.id]: { ...d, plan: e.target.value } }))}>
                    <option value="">{tt('channels.defaultPlan', 'Tarifa padrão')}</option>
                    {plans.map(pl => <option key={pl.id} value={pl.id}>{pl.code}</option>)}
                  </select>
                  <div className="flex items-center gap-1 justify-end">
                    <button onClick={() => save(rt.id)} disabled={busy || !d.ext} className="cc-btn-secondary !px-2.5 !py-1 !text-xs">
                      {tt('common.save', 'Salvar')}
                    </button>
                    {current && (
                      <button onClick={() => remove(current.id)} disabled={busy} aria-label={tt('channels.removeMapping', 'Remover mapeamento')}
                        className="p-1.5 rounded-full text-ink-400 hover:text-status-alert-text hover:bg-status-alert-soft">
                        <Trash2 size={12} strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
