'use client'

/**
 * MyAllocatorPanel
 * ─────────────────
 * UI de gestão da integração com MyAllocator:
 *   1. Card "Conectar" (3 inputs: PIN, OTA Property ID, Display Name)
 *      → POST /api/channels/myallocator/connect
 *   2. Pós-conexão: lista mapeamento de quartos (Mobius Hotel ↔ external)
 *      → POST /api/channels/myallocator/rooms-list pra catálogo externo
 *   3. Botão "Sincronizar agora" (push imediato dos 90 dias)
 *      → POST /api/channels/myallocator/sync
 *   4. Logs de sync recentes (últimos 30 itens)
 *   5. Botão "Desconectar"
 *
 * Estados:
 *   - sem connection → mostra card "Conectar"
 *   - connection.status='pending' → vendor não configurado (mock); mensagem
 *   - connection.status='connected' → pleno funcionamento
 *   - connection.status='error' → mostra last_error + retry
 *   - connection.status='disconnected' → opção de reconectar
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Plug, RefreshCw, AlertCircle, CheckCircle2, X, Trash2,
  ArrowRight, Activity, Settings,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useConfirm } from '@/components/shared/ConfirmDialog'

type Connection = {
  id: string
  vendor: string
  display_name: string | null
  status: 'pending' | 'connected' | 'error' | 'disconnected'
  last_sync_at: string | null
  last_error: string | null
  last_error_at: string | null
  created_at: string
  mappings_count: number
  logs_today_count: number
  errors_today_count: number
}

type DomusRoomType = { id: string; code: string; name: string }
type ExternalRoomType = {
  ota_room_id: string
  ota_room_name: string
  capacity: number
  rate_plans?: Array<{ rate_plan_id: string; rate_plan_name: string }>
}
type Mapping = {
  id: string
  domus_room_type_id: string
  external_room_type_id: string
  external_room_type_name: string | null
  external_rate_plan_id: string | null
  active: boolean
}

type SyncLog = {
  id: number
  direction: 'push' | 'pull' | 'auth'
  kind: string
  status: 'ok' | 'error' | 'partial'
  request_summary: Record<string, unknown> | null
  response_summary: Record<string, unknown> | null
  duration_ms: number | null
  error_message: string | null
  created_at: string
}

const fmtTime = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso); const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  if (diffMs < 60000) return 'agora'
  if (diffMs < 3600000) return `${Math.floor(diffMs / 60000)}min atrás`
  if (diffMs < 86400000) return `${Math.floor(diffMs / 3600000)}h atrás`
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function MyAllocatorPanel({ propertyId }: { propertyId: string }) {
  const [loading, setLoading] = useState(true)
  const { confirm, ConfirmHost } = useConfirm()
  const [connection, setConnection] = useState<Connection | null>(null)
  const [showConnect, setShowConnect] = useState(false)
  const [showMapping, setShowMapping] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [syncing, setSyncing] = useState(false)

  // Connect form
  const [form, setForm] = useState({ pin: '', ota_property_id: '', display_name: '' })

  // Mapping
  const [domusRoomTypes, setDomusRoomTypes] = useState<DomusRoomType[]>([])
  const [externalRoomTypes, setExternalRoomTypes] = useState<ExternalRoomType[]>([])
  const [mappings, setMappings] = useState<Mapping[]>([])

  // Logs
  const [logs, setLogs] = useState<SyncLog[]>([])

  // ─── Load ──────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [statusRes, rtRes] = await Promise.all([
        supabase.rpc('channel_get_status', { p_property_id: propertyId }),
        supabase.from('room_types')
          .select('id, code, name')
          .eq('property_id', propertyId)
          .eq('active', true)
          .order('display_order'),
      ])

      const list = (statusRes.data?.connections ?? []) as Connection[]
      const myalloc = list.find(c => c.vendor === 'myallocator') ?? null
      setConnection(myalloc)
      setDomusRoomTypes(rtRes.data ?? [])

      if (myalloc) {
        const { data: m } = await supabase
          .from('channel_mappings')
          .select('*')
          .eq('connection_id', myalloc.id)
        setMappings(m ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  useEffect(() => { load() }, [load])

  // ─── Connect ───────────────────────────────────────────────────────
  const submitConnect = async () => {
    if (!form.pin || !form.ota_property_id) {
      toast.error('Preencha PIN e Property ID')
      return
    }
    setSubmitting(true)
    try {
      const r = await fetch('/api/channels/myallocator/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          pin: form.pin,
          ota_property_id: form.ota_property_id,
          display_name: form.display_name || undefined,
        }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) {
        toast.error(j.error || 'Erro ao conectar')
        return
      }
      toast.success(j.mock_mode
        ? 'Conexão salva como pendente: credenciais de vendor do MyAllocator ainda não configuradas na plataforma.'
        : `Conectado: ${j.property_name || 'MyAllocator'}`,
      )
      setShowConnect(false)
      setForm({ pin: '', ota_property_id: '', display_name: '' })
      await load()
    } finally { setSubmitting(false) }
  }

  // ─── Load external room types pra mapping ──────────────────────────
  const loadExternalRoomTypes = async () => {
    if (!connection) return
    const r = await fetch('/api/channels/myallocator/rooms-list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connection_id: connection.id }),
    })
    const j = await r.json()
    if (!r.ok || !j.ok) {
      toast.error(j.error || 'Erro ao listar quartos do MyAllocator')
      return
    }
    setExternalRoomTypes(j.room_types ?? [])
  }

  // ─── Save mapping ──────────────────────────────────────────────────
  const saveMapping = async (domusRoomTypeId: string, external: ExternalRoomType | null) => {
    if (!connection) return
    const existing = mappings.find(m => m.domus_room_type_id === domusRoomTypeId)
    // Escrita só por RPC com checagem de papel (channel_mapping_upsert/delete).
    const { data: res, error } = !external
      ? existing
        ? await supabase.rpc('channel_mapping_delete', { p_mapping_id: existing.id })
        : { data: { ok: true }, error: null }
      : await supabase.rpc('channel_mapping_upsert', {
          p_connection_id: connection.id,
          p_domus_room_type_id: domusRoomTypeId,
          p_external_room_type_id: external.ota_room_id,
          p_external_room_type_name: external.ota_room_name,
          p_external_rate_plan_id: existing?.external_rate_plan_id ?? null,
          p_external_rate_plan_name: null,
          p_domus_rate_plan_id: null,
          p_active: true,
        })
    if (error || !(res as { ok?: boolean } | null)?.ok) {
      toast.error(error?.message ?? (res as { error?: string } | null)?.error ?? 'Não foi possível salvar.')
      return
    }
    const { data } = await supabase.from('channel_mappings').select('*').eq('connection_id', connection.id)
    setMappings(data ?? [])
    toast.success('Mapeamento salvo')
  }

  // ─── Sync manual ───────────────────────────────────────────────────
  const syncNow = async () => {
    if (!connection) return
    setSyncing(true)
    try {
      const r = await fetch('/api/channels/myallocator/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: connection.id, days: 365 }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) {
        toast.error(j.error || 'Erro no sync')
        return
      }
      toast.success(`${j.accepted} linhas aceitas em ${j.duration_ms}ms`)
      await load()
    } finally { setSyncing(false) }
  }

  // ─── Disconnect ────────────────────────────────────────────────────
  const disconnect = async () => {
    if (!connection) return
    if (!(await confirm({ title: 'Desconectar do MyAllocator?', description: 'Reservas já recebidas não são apagadas.', confirmLabel: 'Desconectar', variant: 'danger' }))) return
    await fetch('/api/channels/myallocator/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connection_id: connection.id }),
    })
    toast.success('Desconectado')
    await load()
  }

  // ─── Load logs (lazy) ──────────────────────────────────────────────
  const loadLogs = async () => {
    if (!connection) return
    const { data } = await supabase
      .from('channel_sync_log')
      .select('*')
      .eq('connection_id', connection.id)
      .order('created_at', { ascending: false })
      .limit(30)
    setLogs((data ?? []) as SyncLog[])
  }

  const mappingsByDomus = useMemo(() => {
    const m = new Map<string, Mapping>()
    for (const x of mappings) if (x.active) m.set(x.domus_room_type_id, x)
    return m
  }, [mappings])

  // ──────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="card-luxury p-6" aria-busy="true" aria-live="polite">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10 shrink-0" />
          <div className="flex-1 space-y-2.5 pt-1">
            <div className="h-5 w-56 max-w-full rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <div className="h-3.5 w-80 max-w-full rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          </div>
        </div>
        <span className="sr-only">Carregando MyAllocator</span>
      </div>
    )
  }

  // Sem connection: mostrar card "Conectar"
  if (!connection || connection.status === 'disconnected') {
    return (
      <div className="card-luxury p-6 md:p-7">
        <div className="flex items-start gap-4">
          <span className="w-12 h-12 rounded-full border border-sage-200 bg-sage-50 flex items-center justify-center shrink-0">
            <Plug size={20} strokeWidth={1.5} className="text-sage-600" />
          </span>
          <div className="flex-1 min-w-0">
            <p className="kicker mb-1.5">Channel manager · tempo real</p>
            <h2 className="font-display text-[26px] leading-tight text-ink-700">
              MyAllocator
            </h2>
            <p className="text-sm text-ink-400 mt-1.5 max-w-xl">
              Disponibilidade, preço e reservas sincronizados com Booking, Airbnb, Expedia, Decolar e mais de 200 canais.
            </p>
            {!showConnect ? (
              <button
                type="button"
                onClick={() => setShowConnect(true)}
                className="mt-5 cc-btn-primary"
              >
                Conectar
                <ArrowRight size={14} strokeWidth={1.5} />
              </button>
            ) : (
              <div className="mt-5 space-y-4 max-w-md animate-fade-in">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="cc-label" htmlFor="ma-pin">PIN</label>
                    <input
                      id="ma-pin"
                      type="text"
                      value={form.pin}
                      onChange={e => setForm({ ...form, pin: e.target.value })}
                      placeholder="1234"
                      className="input font-mono"
                    />
                  </div>
                  <div>
                    <label className="cc-label" htmlFor="ma-prop">OTA Property ID</label>
                    <input
                      id="ma-prop"
                      type="text"
                      value={form.ota_property_id}
                      onChange={e => setForm({ ...form, ota_property_id: e.target.value })}
                      placeholder="12345"
                      className="input font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="cc-label" htmlFor="ma-name">Nome · opcional</label>
                  <input
                    id="ma-name"
                    type="text"
                    value={form.display_name}
                    onChange={e => setForm({ ...form, display_name: e.target.value })}
                    placeholder="MyAllocator principal"
                    className="input"
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={submitConnect}
                    disabled={submitting}
                    className="cc-btn-primary"
                  >
                    {submitting ? 'Validando…' : 'Conectar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowConnect(false)}
                    className="cc-btn-ghost"
                  >
                    Cancelar
                  </button>
                </div>
                <p className="font-mono text-[11px] leading-relaxed text-ink-400">
                  PIN e Property ID ficam no painel MyAllocator do hotel · Settings → API
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  const statusTone =
    connection.status === 'connected' ? { label: 'Conectado', dot: 'status-dot-green', cls: 'bg-sage-50 border-sage-200 text-sage-700' } :
    connection.status === 'error' ? { label: 'Erro', dot: 'status-dot-red', cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text' } :
    { label: 'Pendente', dot: 'status-dot-yellow', cls: 'bg-status-attention-soft border-status-attention-border text-status-attention-text' }

  // Connection ativa
  return (
    <div className="space-y-4">
      <div className="card-luxury p-6 md:p-7">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-4 flex-1 min-w-0">
            <span className={cn(
              'w-12 h-12 rounded-full flex items-center justify-center shrink-0 border',
              connection.status === 'connected' ? 'bg-sage-50 border-sage-200 text-sage-600' :
              connection.status === 'error' ? 'bg-status-alert-soft border-status-alert-border text-status-alert' :
              'bg-bone-100 border-bone-200 text-ink-400',
            )}>
              <Plug size={20} strokeWidth={1.5} />
            </span>
            <div className="flex-1 min-w-0">
              <p className="kicker mb-1.5">Channel manager · MyAllocator</p>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-[26px] leading-tight text-ink-700">
                  {connection.display_name || 'MyAllocator'}
                </h2>
                <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1.5', statusTone.cls)}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', statusTone.dot)} aria-hidden />
                  {statusTone.label}
                </span>
              </div>
              <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-x-5 gap-y-3">
                <div>
                  <div className="mono-label">Última sync</div>
                  <div className="text-sm text-ink-700 mt-0.5">{fmtTime(connection.last_sync_at)}</div>
                </div>
                <div>
                  <div className="mono-label">Mapeamentos</div>
                  <div className="font-display text-xl leading-tight text-ink-700 tabular-nums">{connection.mappings_count}</div>
                </div>
                <div>
                  <div className="mono-label">Logs hoje</div>
                  <div className="font-display text-xl leading-tight text-ink-700 tabular-nums">{connection.logs_today_count}</div>
                </div>
                <div>
                  <div className="mono-label">Erros 24h</div>
                  <div className={cn(
                    'font-display text-xl leading-tight tabular-nums',
                    connection.errors_today_count > 0 ? 'text-status-alert' : 'text-ink-700',
                  )}>
                    {connection.errors_today_count}
                  </div>
                </div>
              </div>
              {connection.last_error && (
                <div className="mt-4 flex items-start gap-2.5 p-3.5 rounded-[14px] bg-status-alert-soft border border-status-alert-border">
                  <AlertCircle size={14} strokeWidth={1.5} className="text-status-alert-text shrink-0 mt-0.5" />
                  <div className="text-xs text-status-alert-text break-words">{connection.last_error}</div>
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-expanded={showMapping}
              onClick={() => { setShowMapping(s => !s); if (!showMapping) loadExternalRoomTypes() }}
              className={cn('cc-btn-secondary !px-3.5 !py-2 !text-xs', showMapping && '!border-sage-300')}
            >
              <Settings size={14} strokeWidth={1.5} />
              Mapear quartos
            </button>
            <button
              type="button"
              aria-expanded={showLogs}
              onClick={() => { setShowLogs(s => !s); if (!showLogs) loadLogs() }}
              className={cn('cc-btn-secondary !px-3.5 !py-2 !text-xs', showLogs && '!border-sage-300')}
            >
              <Activity size={14} strokeWidth={1.5} />
              Logs
            </button>
            <button
              type="button"
              onClick={syncNow}
              disabled={syncing || connection.mappings_count === 0}
              className="cc-btn-primary !px-3.5 !py-2 !text-xs"
            >
              <RefreshCw size={14} strokeWidth={1.5} className={syncing ? 'animate-spin' : ''} />
              {syncing ? 'Sincronizando…' : 'Sincronizar agora'}
            </button>
            <button
              type="button"
              onClick={disconnect}
              className="cc-btn-ghost !px-3.5 !py-2 !text-xs hover:!text-status-alert"
            >
              <Trash2 size={14} strokeWidth={1.5} />
              Desconectar
            </button>
          </div>
        </div>
      </div>

      {/* Mapping de quartos */}
      {showMapping && (
        <div className="card-luxury p-6 md:p-7">
          <p className="kicker mb-1.5">Mapeamento</p>
          <h3 className="font-display text-xl text-ink-700">
            Quartos Mobius Hotel → MyAllocator
          </h3>
          <p className="text-sm text-ink-400 mt-1 mb-5">
            Para cada tipo de quarto, escolha o correspondente no MyAllocator.
          </p>
          {externalRoomTypes.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-ink-400">
              <AlertCircle size={14} strokeWidth={1.5} className="shrink-0" />
              O MyAllocator não retornou tipos de quarto.
            </div>
          ) : (
            <div className="divide-y divide-bone-200">
              {domusRoomTypes.map(rt => {
                const current = mappingsByDomus.get(rt.id)
                return (
                  <div key={rt.id} className="py-3 first:pt-0 last:pb-0 flex items-center gap-3 flex-wrap">
                    <div className="flex-1 min-w-[140px]">
                      <div className="font-medium text-sm text-ink-700">{rt.name}</div>
                      <div className="font-mono text-[11px] text-ink-400 mt-0.5">{rt.code}</div>
                    </div>
                    <ArrowRight size={14} strokeWidth={1.5} className={cn('shrink-0', current ? 'text-sage-500' : 'text-ink-200')} />
                    <select
                      value={current?.external_room_type_id ?? ''}
                      onChange={e => {
                        const found = externalRoomTypes.find(x => x.ota_room_id === e.target.value) ?? null
                        saveMapping(rt.id, found)
                      }}
                      aria-label={`Mapeamento · ${rt.name}`}
                      className="input !w-auto min-w-[220px] !py-2"
                    >
                      <option value="">Sem mapeamento</option>
                      {externalRoomTypes.map(x => (
                        <option key={x.ota_room_id} value={x.ota_room_id}>
                          {x.ota_room_name} ({x.capacity}p)
                        </option>
                      ))}
                    </select>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Logs */}
      {showLogs && (
        <div className="card-luxury p-6 md:p-7">
          <p className="kicker mb-1.5">Auditoria</p>
          <h3 className="font-display text-xl text-ink-700 mb-4">
            Logs de sincronização
          </h3>
          {logs.length === 0 ? (
            <p className="mono-label">Nenhum log registrado</p>
          ) : (
            <div className="overflow-x-auto -mx-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left">
                    <th className="px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Quando</th>
                    <th className="px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Direção</th>
                    <th className="px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Tipo</th>
                    <th className="px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Status</th>
                    <th className="px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Detalhe</th>
                    <th className="px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400 text-right">Tempo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bone-200">
                  {logs.map(log => (
                    <tr key={log.id}>
                      <td className="px-2 py-2 text-ink-700 whitespace-nowrap">{fmtTime(log.created_at)}</td>
                      <td className="px-2 py-2 font-mono text-ink-500">{log.direction}</td>
                      <td className="px-2 py-2 font-mono text-ink-700">{log.kind}</td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <span className={cn(
                          'inline-flex items-center gap-1.5',
                          log.status === 'ok' ? 'text-sage-700' :
                          log.status === 'error' ? 'text-status-alert-text' :
                          'text-status-attention-text',
                        )}>
                          {log.status === 'ok'
                            ? <CheckCircle2 size={12} strokeWidth={1.5} />
                            : <AlertCircle size={12} strokeWidth={1.5} />}
                          {log.status}
                        </span>
                      </td>
                      <td className="px-2 py-2 font-mono text-[11px] text-ink-400 max-w-[280px] truncate">
                        {log.error_message ?? JSON.stringify(log.response_summary ?? log.request_summary ?? {})}
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-400">{log.duration_ms ?? '—'}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <ConfirmHost />
    </div>
  )
}

export default MyAllocatorPanel
