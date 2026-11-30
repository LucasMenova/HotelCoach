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

    setLoading(false)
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
        ? 'Conexão salva (modo mock — credenciais Mobius Hotel pendentes)'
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
    if (!external) {
      // Desativar mapping
      const existing = mappings.find(m => m.domus_room_type_id === domusRoomTypeId)
      if (existing) {
        await supabase.from('channel_mappings').update({ active: false }).eq('id', existing.id)
      }
    } else {
      const existing = mappings.find(m => m.domus_room_type_id === domusRoomTypeId)
      if (existing) {
        await supabase.from('channel_mappings').update({
          external_room_type_id: external.ota_room_id,
          external_room_type_name: external.ota_room_name,
          active: true,
        }).eq('id', existing.id)
      } else {
        await supabase.from('channel_mappings').insert({
          connection_id: connection.id,
          domus_room_type_id: domusRoomTypeId,
          external_room_type_id: external.ota_room_id,
          external_room_type_name: external.ota_room_name,
          active: true,
        })
      }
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
        body: JSON.stringify({ connection_id: connection.id, days: 90 }),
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
    if (!confirm('Desconectar do MyAllocator? Reservas já recebidas não serão apagadas.')) return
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
      <div className="card-luxury p-6">
        <div className="text-sm text-ink-400">Carregando MyAllocator…</div>
      </div>
    )
  }

  // Sem connection: mostrar card "Conectar"
  if (!connection || connection.status === 'disconnected') {
    return (
      <div className="card-luxury p-6">
        <div className="flex items-start gap-4">
          <span className="w-12 h-12 rounded-full bg-sage-100 dark:bg-sage-800 flex items-center justify-center flex-shrink-0">
            <Plug size={20} strokeWidth={1.5} className="text-sage-700 dark:text-sage-200" />
          </span>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-xl text-ink-700 dark:text-bone-50">
              Channel Manager · MyAllocator
            </h2>
            <p className="text-sm text-ink-400 dark:text-bone-300 mt-1">
              Sincronização real-time com Booking, Airbnb, Expedia, Decolar e mais 200 canais.
              Disponibilidade, preço e reservas — tudo automático.
            </p>
            {!showConnect ? (
              <button
                type="button"
                onClick={() => setShowConnect(true)}
                className="mt-4 cc-btn-primary inline-flex items-center gap-2 px-4 py-2 text-sm"
              >
                Conectar
                <ArrowRight size={14} strokeWidth={1.5} />
              </button>
            ) : (
              <div className="mt-4 space-y-3 max-w-md">
                <div>
                  <label className="kicker text-ink-400">PIN</label>
                  <input
                    type="text"
                    value={form.pin}
                    onChange={e => setForm({ ...form, pin: e.target.value })}
                    placeholder="ex: 1234"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-cc-md border border-bone-300 bg-white text-ink-700 outline-none focus:border-sage-500"
                  />
                </div>
                <div>
                  <label className="kicker text-ink-400">OTA Property ID</label>
                  <input
                    type="text"
                    value={form.ota_property_id}
                    onChange={e => setForm({ ...form, ota_property_id: e.target.value })}
                    placeholder="ex: 12345"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-cc-md border border-bone-300 bg-white text-ink-700 outline-none focus:border-sage-500"
                  />
                </div>
                <div>
                  <label className="kicker text-ink-400">Nome (opcional)</label>
                  <input
                    type="text"
                    value={form.display_name}
                    onChange={e => setForm({ ...form, display_name: e.target.value })}
                    placeholder="ex: MyAllocator Principal"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-cc-md border border-bone-300 bg-white text-ink-700 outline-none focus:border-sage-500"
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={submitConnect}
                    disabled={submitting}
                    className="cc-btn-primary inline-flex items-center gap-2 px-4 py-2 text-sm disabled:opacity-60"
                  >
                    {submitting ? 'Validando…' : 'Conectar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowConnect(false)}
                    className="text-sm text-ink-400 hover:text-ink-600"
                  >
                    Cancelar
                  </button>
                </div>
                <p className="kicker text-ink-400">
                  Você obtém PIN + Property ID no painel MyAllocator do hotel
                  (Settings → API).
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  // Connection ativa
  return (
    <div className="space-y-4">
      <div className="card-luxury p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-4 flex-1 min-w-0">
            <span className={cn(
              'w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0',
              connection.status === 'connected' ? 'bg-sage-100 dark:bg-sage-800' :
              connection.status === 'error' ? 'bg-status-alert-soft' :
              'bg-bone-200 dark:bg-ink-600',
            )}>
              <Plug size={20} strokeWidth={1.5} className={cn(
                connection.status === 'connected' ? 'text-sage-700 dark:text-sage-200' :
                connection.status === 'error' ? 'text-status-alert' :
                'text-ink-400',
              )} />
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-xl text-ink-700 dark:text-bone-50">
                  {connection.display_name || 'MyAllocator'}
                </h2>
                {connection.status === 'connected' && (
                  <span className="cc-badge-status text-sage-700 bg-sage-100 dark:bg-sage-800 dark:text-sage-200">
                    Conectado
                  </span>
                )}
                {connection.status === 'pending' && (
                  <span className="cc-badge-status text-clay-600 bg-clay-100">
                    Pendente
                  </span>
                )}
                {connection.status === 'error' && (
                  <span className="cc-badge-status text-status-alert bg-status-alert-soft">
                    Erro
                  </span>
                )}
              </div>
              <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1 text-xs">
                <div>
                  <div className="kicker text-ink-400">Última sync</div>
                  <div className="text-ink-700 dark:text-bone-50">{fmtTime(connection.last_sync_at)}</div>
                </div>
                <div>
                  <div className="kicker text-ink-400">Mapeamentos</div>
                  <div className="text-ink-700 dark:text-bone-50">{connection.mappings_count}</div>
                </div>
                <div>
                  <div className="kicker text-ink-400">Logs hoje</div>
                  <div className="text-ink-700 dark:text-bone-50">{connection.logs_today_count}</div>
                </div>
                <div>
                  <div className="kicker text-ink-400">Erros 24h</div>
                  <div className={connection.errors_today_count > 0 ? 'text-status-alert' : 'text-ink-700 dark:text-bone-50'}>
                    {connection.errors_today_count}
                  </div>
                </div>
              </div>
              {connection.last_error && (
                <div className="mt-3 flex items-start gap-2 p-3 rounded-cc-md bg-status-alert-soft border border-status-alert-border">
                  <AlertCircle size={14} strokeWidth={1.5} className="text-status-alert flex-shrink-0 mt-0.5" />
                  <div className="text-xs text-status-alert-text">{connection.last_error}</div>
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { setShowMapping(s => !s); if (!showMapping) loadExternalRoomTypes() }}
              className="cc-btn-secondary inline-flex items-center gap-2 px-3 py-2 text-xs"
            >
              <Settings size={14} strokeWidth={1.5} />
              Mapear quartos
            </button>
            <button
              type="button"
              onClick={() => { setShowLogs(s => !s); if (!showLogs) loadLogs() }}
              className="cc-btn-secondary inline-flex items-center gap-2 px-3 py-2 text-xs"
            >
              <Activity size={14} strokeWidth={1.5} />
              Logs
            </button>
            <button
              type="button"
              onClick={syncNow}
              disabled={syncing || connection.mappings_count === 0}
              className="cc-btn-primary inline-flex items-center gap-2 px-3 py-2 text-xs disabled:opacity-60"
            >
              <RefreshCw size={14} strokeWidth={1.5} className={syncing ? 'animate-spin' : ''} />
              {syncing ? 'Sincronizando…' : 'Sincronizar agora'}
            </button>
            <button
              type="button"
              onClick={disconnect}
              className="cc-btn-secondary inline-flex items-center gap-2 px-3 py-2 text-xs text-status-alert"
            >
              <Trash2 size={14} strokeWidth={1.5} />
              Desconectar
            </button>
          </div>
        </div>
      </div>

      {/* Mapping de quartos */}
      {showMapping && (
        <div className="card-luxury p-6">
          <h3 className="font-display text-lg text-ink-700 dark:text-bone-50 mb-3">
            Mapeamento de quartos
          </h3>
          <p className="text-sm text-ink-400 dark:text-bone-300 mb-4">
            Para cada tipo Mobius Hotel, escolha o tipo correspondente no MyAllocator.
          </p>
          {externalRoomTypes.length === 0 ? (
            <div className="text-sm text-ink-400">Sem tipos de quarto retornados pelo MyAllocator.</div>
          ) : (
            <div className="space-y-3">
              {domusRoomTypes.map(rt => {
                const current = mappingsByDomus.get(rt.id)
                return (
                  <div key={rt.id} className="flex items-center gap-3 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm text-ink-700 dark:text-bone-50">{rt.name}</div>
                      <div className="kicker text-ink-400">{rt.code}</div>
                    </div>
                    <ArrowRight size={14} strokeWidth={1.5} className="text-ink-300 flex-shrink-0" />
                    <select
                      value={current?.external_room_type_id ?? ''}
                      onChange={e => {
                        const found = externalRoomTypes.find(x => x.ota_room_id === e.target.value) ?? null
                        saveMapping(rt.id, found)
                      }}
                      className="px-3 py-2 text-sm rounded-cc-md border border-bone-300 bg-white text-ink-700 min-w-[220px]"
                    >
                      <option value="">— sem mapeamento —</option>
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
        <div className="card-luxury p-6">
          <h3 className="font-display text-lg text-ink-700 dark:text-bone-50 mb-3">
            Logs de sincronização
          </h3>
          {logs.length === 0 ? (
            <div className="text-sm text-ink-400">Sem logs ainda.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-ink-400">
                  <tr>
                    <th className="text-left py-2 pr-3">Quando</th>
                    <th className="text-left py-2 pr-3">Direção</th>
                    <th className="text-left py-2 pr-3">Tipo</th>
                    <th className="text-left py-2 pr-3">Status</th>
                    <th className="text-left py-2 pr-3">Detalhe</th>
                    <th className="text-right py-2">Tempo</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map(log => (
                    <tr key={log.id} className="border-t border-bone-200 dark:border-ink-500">
                      <td className="py-2 pr-3 text-ink-700 dark:text-bone-50">{fmtTime(log.created_at)}</td>
                      <td className="py-2 pr-3">{log.direction}</td>
                      <td className="py-2 pr-3 font-mono">{log.kind}</td>
                      <td className="py-2 pr-3">
                        {log.status === 'ok' && <CheckCircle2 size={12} strokeWidth={1.5} className="text-sage-600 inline" />}
                        {log.status === 'error' && <AlertCircle size={12} strokeWidth={1.5} className="text-status-alert inline" />}
                        {log.status === 'partial' && <AlertCircle size={12} strokeWidth={1.5} className="text-clay-500 inline" />}
                        <span className="ml-1">{log.status}</span>
                      </td>
                      <td className="py-2 pr-3 text-ink-400 max-w-[280px] truncate">
                        {log.error_message ?? JSON.stringify(log.response_summary ?? log.request_summary ?? {})}
                      </td>
                      <td className="py-2 text-right text-ink-400">{log.duration_ms ?? '—'}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default MyAllocatorPanel
