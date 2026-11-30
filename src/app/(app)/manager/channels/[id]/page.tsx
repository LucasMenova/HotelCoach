'use client'

/**
 * Detalhe de canal OTA — connection + mappings de quartos + sync history.
 *
 * Backend: channel_detail (migration 078).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, RefreshCw, Pause, Play, AlertTriangle, CheckCircle2,
  Clock, Globe, BedDouble, ArrowDownToLine, ArrowUpFromLine, X, Activity,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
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
}

type Mapping = {
  id: string
  domus_room_type_id: string
  domus_room_type_name: string | null
  external_room_type_id: string
  external_room_type_name: string
  external_rate_plan_id: string | null
  external_rate_plan_name: string | null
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
  error?: string
}

const VENDOR_LABEL: Record<string, string> = {
  booking_com: 'Booking.com',
  airbnb: 'Airbnb',
  expedia: 'Expedia / Hotels.com',
  decolar: 'Decolar.com',
  hotelbeds: 'Hotelbeds',
  myallocator: 'MyAllocator',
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
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const connectionId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Detail | null>(null)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !connectionId) return
    setLoading(true)
    const { data: r, error } = await supabase.rpc('channel_detail', { p_connection_id: connectionId })
    setLoading(false)
    if (error) { toast.error(error.message); return }
    const result = r as Detail | null
    if (!result?.ok) { toast.error(result?.error ?? 'Erro'); return }
    setData(result)
  }, [propertyId, connectionId])

  usePageBootstrap(load, setLoading)

  const syncNow = async (kind: string) => {
    setSyncing(true)
    const { data, error } = await supabase.rpc('channel_sync_now', { p_connection_id: connectionId, p_kind: kind })
    setSyncing(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; duration_ms?: number; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success(`Sync ${kind} em ${r.duration_ms}ms`)
    load()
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
                <button onClick={() => syncNow('rates_avail')} disabled={syncing}
                  className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                  <ArrowUpFromLine size={12} strokeWidth={1.5} />
                  Enviar tarifas e disponibilidade
                </button>
                <button onClick={() => syncNow('reservations_in')} disabled={syncing}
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
