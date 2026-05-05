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

const STATUS_LABEL: Record<Connection['status'], { label: string; cls: string }> = {
  pending:      { label: 'Pendente',     cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  connected:    { label: 'Conectado',    cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  paused:       { label: 'Pausado',      cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  error:        { label: 'Com erro',     cls: 'bg-clay-50 border-clay-300 text-clay-700' },
  disconnected: { label: 'Desconectado', cls: 'bg-bone-50 border-bone-200 text-ink-400' },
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
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.channels', 'Canal')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!data?.connection) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.channels', 'Canal')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">
          Canal não encontrado.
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.channels', 'Canal OTA')} />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/channels')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className="card-luxury p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-ink-700 text-bone-50 flex items-center justify-center text-lg font-medium">
                {(VENDOR_LABEL[conn.vendor] ?? conn.vendor).charAt(0)}
              </div>
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <h1 className="font-display text-[22px] text-ink-700">{conn.display_name}</h1>
                  <span className={cn('text-[10px] px-2 py-0.5 rounded-full border', status.cls)}>
                    {status.label}
                  </span>
                </div>
                <div className="text-xs text-ink-500">
                  {vendorLabel} · conectado em {formatDateTimeBR(conn.created_at)}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {conn.status === 'connected' && (
                <button onClick={() => setStatus('paused')} disabled={busy}
                  className="text-xs px-3 py-1.5 border border-bone-200 rounded-full text-ink-500 hover:border-ink-300 inline-flex items-center gap-1 disabled:opacity-50">
                  <Pause size={11} strokeWidth={1.5} />
                  Pausar
                </button>
              )}
              {conn.status === 'paused' && (
                <button onClick={() => setStatus('connected')} disabled={busy}
                  className="text-xs px-3 py-1.5 bg-ink-700 text-bone-50 rounded-full inline-flex items-center gap-1 disabled:opacity-50">
                  <Play size={11} strokeWidth={1.5} />
                  Retomar
                </button>
              )}
              {conn.status === 'error' && (
                <button onClick={() => setStatus('connected')} disabled={busy}
                  className="text-xs px-3 py-1.5 border border-clay-300 rounded-full text-clay-700 hover:bg-clay-50 inline-flex items-center gap-1 disabled:opacity-50">
                  <RefreshCw size={11} strokeWidth={1.5} />
                  Tentar reconectar
                </button>
              )}
            </div>
          </div>

          {conn.last_error && (
            <div className="mt-3 pt-3 border-t border-bone-100 p-2 rounded-lg bg-clay-50 border border-clay-200 text-xs text-clay-700">
              <div className="flex items-start gap-2">
                <AlertTriangle size={14} strokeWidth={1.5} className="flex-shrink-0 mt-0.5" />
                <div>
                  <strong>Último erro:</strong> {conn.last_error}
                  {conn.last_error_at && (
                    <span className="text-[11px] text-clay-600 block mt-1">
                      em {formatDateTimeBR(conn.last_error_at)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sync actions (só pra connected) */}
        {conn.status === 'connected' && (
          <div className="card-luxury p-4">
            <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-3">Sync manual</div>
            <div className="flex items-center gap-2 flex-wrap">
              <button onClick={() => syncNow('rates_avail')} disabled={syncing}
                className="text-xs px-3 py-1.5 border border-bone-200 rounded-full text-ink-700 hover:border-ink-300 inline-flex items-center gap-1.5 disabled:opacity-50">
                <ArrowUpFromLine size={11} strokeWidth={1.5} />
                Enviar tarifas e disponibilidade
              </button>
              <button onClick={() => syncNow('reservations_in')} disabled={syncing}
                className="text-xs px-3 py-1.5 border border-bone-200 rounded-full text-ink-700 hover:border-ink-300 inline-flex items-center gap-1.5 disabled:opacity-50">
                <ArrowDownToLine size={11} strokeWidth={1.5} />
                Buscar reservas
              </button>
              <button onClick={() => syncNow('full')} disabled={syncing}
                className="text-xs px-3 py-1.5 bg-ink-700 text-bone-50 rounded-full inline-flex items-center gap-1.5 disabled:opacity-50">
                <RefreshCw size={11} strokeWidth={1.5} className={syncing ? 'animate-spin' : ''} />
                Sync completo
              </button>
            </div>
          </div>
        )}

        {/* Mappings */}
        <div>
          <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
            <BedDouble size={11} strokeWidth={1.5} />
            Mapeamentos de quartos · {mappings.length}
          </h3>
          {mappings.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              Sem mapeamentos. Configure quais tipos de quarto do seu hotel correspondem a quais listings na OTA.
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-100">
              {mappings.map(m => (
                <div key={m.id} className="p-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-ink-700">
                      {m.domus_room_type_name ?? m.domus_room_type_id}
                    </div>
                    <div className="text-[11px] text-ink-500 mt-0.5 inline-flex items-center gap-1">
                      <Globe size={10} strokeWidth={1.5} />
                      {m.external_room_type_name}
                      <span className="text-ink-300">·</span>
                      <span className="font-mono">{m.external_room_type_id}</span>
                      {m.external_rate_plan_name && (
                        <>
                          <span className="text-ink-300">·</span>
                          <span>{m.external_rate_plan_name}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {m.active ? (
                    <CheckCircle2 size={14} strokeWidth={1.5} className="text-sage-600 flex-shrink-0" />
                  ) : (
                    <X size={14} strokeWidth={1.5} className="text-ink-300 flex-shrink-0" />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sync history */}
        <div>
          <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
            <Activity size={11} strokeWidth={1.5} />
            Histórico de sync · últimas {history.length}
          </h3>
          {history.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              Sem syncs registrados.
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-100">
              {history.map(log => (
                <div key={log.id} className="p-3 flex items-center gap-3">
                  <div className={cn(
                    'w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0',
                    log.status === 'ok' ? 'bg-sage-100 text-sage-700' :
                    log.status === 'partial' ? 'bg-clay-100 text-clay-700' :
                    'bg-clay-100 text-clay-700'
                  )}>
                    {log.status === 'ok' ? <CheckCircle2 size={12} strokeWidth={1.5} /> : <AlertTriangle size={12} strokeWidth={1.5} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-ink-700">{log.kind}</span>
                      <span className={cn(
                        'text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1',
                        log.direction === 'push' ? 'bg-bone-100 text-ink-500' :
                        log.direction === 'pull' ? 'bg-bone-100 text-ink-500' :
                        'bg-bone-100 text-ink-400'
                      )}>
                        {log.direction === 'push' ? <ArrowUpFromLine size={9} strokeWidth={1.5} /> : <ArrowDownToLine size={9} strokeWidth={1.5} />}
                        {log.direction}
                      </span>
                    </div>
                    {log.error_message && (
                      <div className="text-[11px] text-clay-700 mt-0.5">{log.error_message}</div>
                    )}
                  </div>
                  <div className="text-right flex-shrink-0 text-[10px] text-ink-400">
                    {log.duration_ms && <div>{log.duration_ms}ms</div>}
                    <div>{relativeFromNow(log.created_at)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
