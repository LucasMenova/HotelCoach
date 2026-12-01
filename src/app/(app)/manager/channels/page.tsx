'use client'

/**
 * Channel Manager — gerencia integrações OTA (Booking.com, Airbnb,
 * Expedia, Decolar) com sync de tarifas, disponibilidade e reservas.
 *
 * Backend: channel_dashboard, channel_list (sync_mode real), channel_set_status,
 * sales_stop_* (kill switch, migration 114). "Sincronizar" chama
 * /api/channels/sync, que executa no channel manager (Channex / MyAllocator)
 * e devolve o resultado real — sem sync simulado.
 *
 * Sub-rotas:
 *   /manager/channels         — esta página (channel manager)
 *   /manager/channels/[id]    — detalhe + mappings + sync history
 *   /manager/channels/import  — importação CSV de reservas (legacy útil)
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Globe, Plus, RefreshCw, Pause, Play, AlertTriangle, CheckCircle2,
  ChevronRight, Activity, FileSpreadsheet, Clock, Sparkles, X, OctagonPause, Unlock,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { translateRpcError } from '@/lib/rpc-errors'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  total_connections: number
  active_connections: number
  paused_connections: number
  error_connections: number
  syncs_24h: number
  errors_24h: number
  total_mappings: number
  last_sync_at: string | null
}

type Channel = {
  id: string
  vendor: string
  display_name: string
  status: 'pending' | 'connected' | 'paused' | 'error' | 'disconnected'
  last_sync_at: string | null
  last_error: string | null
  last_error_at: string | null
  created_at: string
  mappings_count: number
  syncs_24h: number
  errors_24h: number
  is_manager?: boolean
  sync_mode?: 'adapter' | 'via_manager' | 'not_configured'
  manager_vendor?: string | null
  manager_status?: string | null
  queued?: number
}

type SalesStop = {
  id: string
  date_from: string
  date_to: string
  reason: string
  room_type_names: string[] | null
  push_status: 'pending' | 'pushed' | 'error' | 'not_configured'
  push_error?: string | null
  in_effect?: boolean
  status?: string
  release_reason?: string | null
  created_at: string
}
type StopList = { ok: boolean; today: string; active: SalesStop[]; history: SalesStop[] }
type RoomTypeLite = { id: string; name: string }

const PUSH_LABEL: Record<SalesStop['push_status'], { label: string; cls: string }> = {
  pending:        { label: 'Enviando aos canais', cls: 'text-status-attention-text' },
  pushed:         { label: 'Enviado aos canais',  cls: 'text-sage-700' },
  error:          { label: 'Falha no envio',      cls: 'text-status-alert-text' },
  not_configured: { label: 'Só motor direto: sem channel manager conectado', cls: 'text-ink-500' },
}

function fmtDay(ymd: string): string {
  return new Date(`${ymd}T12:00:00`).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
}

const VENDOR_LABEL: Record<string, { label: string; emoji: string }> = {
  booking_com:  { label: 'Booking.com', emoji: 'B' },
  airbnb:       { label: 'Airbnb',      emoji: 'A' },
  expedia:      { label: 'Expedia',     emoji: 'E' },
  decolar:      { label: 'Decolar',     emoji: 'D' },
  hotelbeds:    { label: 'Hotelbeds',   emoji: 'H' },
  myallocator:  { label: 'MyAllocator', emoji: 'M' },
  channex:      { label: 'Channex',     emoji: 'C' },
  siteminder:   { label: 'SiteMinder',  emoji: 'S' },
  wubook:       { label: 'WuBook',      emoji: 'W' },
  direct:       { label: 'Site direto', emoji: '·' },
}

const STATUS_LABEL: Record<Channel['status'], { label: string; cls: string; dot: string; icon: React.ReactNode }> = {
  pending:      { label: 'Pendente',     cls: 'bg-status-attention-soft border-status-attention-border text-status-attention-text', dot: 'status-dot-yellow', icon: <Clock size={11} strokeWidth={1.5} /> },
  connected:    { label: 'Conectado',    cls: 'bg-sage-50 border-sage-200 text-sage-700',                                         dot: 'status-dot-green',  icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  paused:       { label: 'Pausado',      cls: 'bg-bone-100 border-bone-200 text-ink-500',                                         dot: 'bg-ink-300',        icon: <Pause size={11} strokeWidth={1.5} /> },
  error:        { label: 'Com erro',     cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',          dot: 'status-dot-red',    icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
  disconnected: { label: 'Desconectado', cls: 'bg-bone-100 border-bone-200 text-ink-400',                                         dot: 'bg-ink-200',        icon: <X size={11} strokeWidth={1.5} /> },
}

function relative(d: string | null): string {
  if (!d) return '—'
  const min = Math.floor((Date.now() - new Date(d).getTime()) / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `${min} min atrás`
  if (min < 1440) return `${Math.floor(min / 60)}h atrás`
  return `${Math.floor(min / 1440)}d atrás`
}

export default function ChannelsPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { isOwner, isManager } = useAuth()
  const canManage = isOwner || isManager
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [newVendor, setNewVendor] = useState('channex')
  const [newName, setNewName] = useState('')
  const [stops, setStops] = useState<StopList | null>(null)
  const [roomTypes, setRoomTypes] = useState<RoomTypeLite[]>([])
  const [showStop, setShowStop] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [dashRes, listRes, stopRes, rtRes] = await Promise.all([
        supabase.rpc('channel_dashboard', { p_property_id: propertyId }),
        supabase.rpc('channel_list', { p_property_id: propertyId }),
        supabase.rpc('sales_stop_list', { p_property_id: propertyId }),
        supabase.from('room_types').select('id, name').eq('property_id', propertyId).eq('active', true).order('display_order'),
      ])
      if (!dashRes.error) setDashboard(dashRes.data as Dashboard)
      if (!listRes.error) {
        const r = listRes.data as { ok: boolean; channels: Channel[] } | null
        setChannels(r?.channels ?? [])
      }
      if (!stopRes.error) setStops(stopRes.data as StopList)
      setRoomTypes((rtRes.data ?? []) as RoomTypeLite[])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  // Sync real no channel manager (rota de servidor). Sem channel manager
  // conectado a resposta é 409 com a explicação — nada é simulado.
  const syncNow = async (id: string) => {
    setBusy(id)
    try {
      const res = await fetch('/api/channels/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: id, kind: 'ari' }),
      })
      const r = await res.json().catch(() => ({})) as {
        ok?: boolean; message?: string; error?: string; outcomes?: { kind: string; accepted?: number; rows?: number; durationMs: number }[]
      }
      if (!res.ok || !r.ok) { toast.error(r.message ?? r.error ?? t('common.error')); return }
      const ari = r.outcomes?.find(o => o.kind === 'ari')
      toast.success(ari ? `${tt('channels.synced', 'Enviado ao channel manager')} · ${ari.accepted ?? 0}/${ari.rows ?? 0}` : tt('channels.synced', 'Enviado ao channel manager'))
    } finally {
      setBusy(null)
      load()
    }
  }

  // Push imediato dos pedidos na fila (ex.: kill switch).
  const pushQueue = async () => {
    if (!propertyId) return
    const res = await fetch('/api/channels/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ property_id: propertyId, kind: 'ari' }),
    }).catch(() => null)
    if (res && res.status === 502) toast.error(tt('channels.pushFailed', 'O channel manager recusou o envio. Veja o histórico do canal.'))
  }

  const releaseStop = async (stop: SalesStop) => {
    if (!window.confirm(tt('channels.reopenConfirm', `Reabrir a venda de ${fmtDay(stop.date_from)} a ${fmtDay(stop.date_to)} em todos os canais?`))) return
    setBusy(stop.id)
    try {
      const { data, error } = await supabase.rpc('sales_stop_release', { p_stop_id: stop.id, p_reason: null })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as { ok: boolean; queued?: number; error?: string }
      if (!r.ok) { toast.error(r.error ?? t('common.error')); return }
      toast.success(tt('channels.salesReopened', 'Venda reaberta'))
      if ((r.queued ?? 0) > 0) await pushQueue()
    } finally {
      setBusy(null)
      load()
    }
  }

  const setStatus = async (id: string, status: Channel['status']) => {
    setBusy(id)
    const { data, error } = await supabase.rpc('channel_set_status', { p_connection_id: id, p_status: status })
    setBusy(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success(status === 'paused' ? 'Canal pausado' : status === 'connected' ? 'Canal retomado' : 'Status atualizado')
    load()
  }

  const create = async () => {
    if (!newName.trim()) { toast.error('Informe o nome'); return }
    setBusy('new')
    const { data, error } = await supabase.rpc('channel_create', {
      p_property_id: propertyId,
      p_vendor: newVendor,
      p_display_name: newName.trim(),
      p_credentials: {},
    })
    setBusy(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; id?: string; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success(r.id && (data as { status?: string }).status === 'pending' ? tt('channels.createdPending', 'Canal criado. Configure as credenciais para sincronizar.') : tt('channels.created', 'Canal criado'))
    setShowAddForm(false); setNewName(''); setNewVendor('channex')
    load()
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.channels', 'Canais OTA')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0 max-w-2xl">
              <p className="kicker mb-3">Distribuição · channel manager</p>
              <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
                Canais OTA
              </h1>
              <p className="mt-2 text-sm text-ink-400">
                Tarifas, disponibilidade e reservas em sincronia com Booking.com, Airbnb, Expedia e outros.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/manager/channels/import" className="cc-btn-secondary !py-2 !text-xs">
                <FileSpreadsheet size={14} strokeWidth={1.5} />
                Importar CSV
              </Link>
              <button onClick={() => setShowAddForm(true)} className="cc-btn-primary !py-2">
                <Plus size={16} strokeWidth={1.5} />
                <span className="hidden sm:inline">Novo canal</span>
              </button>
            </div>
          </header>
        </Reveal>

        {/* Kill switch — fecha a venda em todos os canais */}
        <section className="card-luxury p-4 md:p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <p className="kicker inline-flex items-center gap-1.5">
                <OctagonPause size={12} strokeWidth={1.5} />
                {tt('channels.killSwitch', 'Fechamento de vendas')}
              </p>
              <p className="text-[13px] text-ink-500 mt-1.5 max-w-xl">
                {tt('channels.killSwitchDesc', 'Fecha motor direto e OTAs numa janela de datas. Reservas já feitas não mudam.')}
              </p>
            </div>
            {canManage && (
              <button onClick={() => setShowStop(true)} className="cc-btn-attention !py-2 !text-xs inline-flex items-center gap-1.5">
                <OctagonPause size={14} strokeWidth={1.5} />
                {tt('channels.closeSales', 'Fechar vendas')}
              </button>
            )}
          </div>
          {(stops?.active ?? []).length > 0 ? (
            <div className="mt-4 divide-y divide-bone-200 border-t border-bone-200">
              {(stops?.active ?? []).map(st => {
                const push = PUSH_LABEL[st.push_status]
                return (
                  <div key={st.id} className="py-3 flex items-center gap-3 flex-wrap">
                    <span className={cn('h-2 w-2 rounded-full shrink-0', st.in_effect ? 'status-dot-red' : 'status-dot-yellow')} aria-hidden />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-ink-700">
                        <span className="font-mono tabular-nums">{fmtDay(st.date_from)} → {fmtDay(st.date_to)}</span>
                        <span className="text-ink-300"> · </span>
                        {st.room_type_names?.length ? st.room_type_names.join(', ') : tt('channels.allRoomTypes', 'todos os quartos')}
                      </div>
                      <div className="text-[12px] text-ink-500 mt-0.5 break-words">{st.reason}</div>
                      <div className={cn('mono-label !text-[10px] mt-1', push.cls)}>
                        {push.label}{st.push_error ? ` · ${st.push_error}` : ''}
                      </div>
                    </div>
                    {canManage && (
                      <button onClick={() => releaseStop(st)} disabled={busy === st.id}
                        className="cc-btn-secondary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1.5">
                        <Unlock size={12} strokeWidth={1.5} />
                        {tt('channels.reopen', 'Reabrir')}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="mono-label mt-3">{tt('channels.salesOpen', 'venda aberta em todos os canais')}</p>
          )}
          {(stops?.history ?? []).length > 0 && (
            <details className="mt-3">
              <summary className="mono-label cursor-pointer select-none">{tt('channels.history', 'histórico')} · {stops?.history.length}</summary>
              <ul className="mt-2 space-y-1.5">
                {(stops?.history ?? []).map(h => (
                  <li key={h.id} className="text-[12px] text-ink-500">
                    <span className="font-mono tabular-nums">{fmtDay(h.date_from)} → {fmtDay(h.date_to)}</span> · {h.reason}
                    {h.release_reason ? ` · ${tt('channels.reopened', 'reaberta')}: ${h.release_reason}` : h.status === 'expired' ? ` · ${tt('channels.expired', 'encerrada')}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile icon={<Globe size={16} strokeWidth={1.5} />}
            label="Conectados" value={dashboard ? dashboard.active_connections : null}
            hint={`${dashboard?.total_connections ?? 0} no total`}
            tone="success" />
          <KpiTile icon={<Activity size={16} strokeWidth={1.5} />}
            label="Syncs 24h" value={dashboard ? dashboard.syncs_24h : null}
            hint={`${dashboard?.total_mappings ?? 0} mapeamentos`} />
          <KpiTile icon={<AlertTriangle size={16} strokeWidth={1.5} />}
            label="Erros 24h" value={dashboard ? dashboard.errors_24h : null}
            tone={dashboard && dashboard.errors_24h > 0 ? 'alert' : 'neutral'}
            hint={dashboard && dashboard.error_connections > 0
              ? `${dashboard.error_connections} ${dashboard.error_connections === 1 ? 'canal' : 'canais'} com erro`
              : 'sem falhas'} />
          <KpiTile icon={<Clock size={16} strokeWidth={1.5} />}
            label="Último sync"
            value={dashboard?.last_sync_at ? relative(dashboard.last_sync_at) : null}
            hint="qualquer canal" />
        </div>

        {/* Canais */}
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" aria-busy="true" aria-live="polite">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-52 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
            <span className="sr-only">Carregando canais</span>
          </div>
        ) : channels.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Globe size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nenhum canal conectado."
              description="Conecte Booking.com, Airbnb ou Expedia para sincronizar tarifas e reservas."
              meta="distribuição · 0 canais"
              action={
                <button onClick={() => setShowAddForm(true)} className="cc-btn-primary">
                  <Plus size={14} strokeWidth={1.5} /> Novo canal
                </button>
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {channels.map(ch => (
              <ChannelCard key={ch.id} channel={ch}
                busy={busy === ch.id}
                onSync={() => syncNow(ch.id)}
                onPause={() => setStatus(ch.id, 'paused')}
                onResume={() => setStatus(ch.id, 'connected')} />
            ))}
          </div>
        )}
      </div>

      {showStop && propertyId && (
        <SalesStopDialog
          propertyId={propertyId}
          roomTypes={roomTypes}
          onClose={() => setShowStop(false)}
          onDone={async (queued) => {
            setShowStop(false)
            if (queued > 0) await pushQueue()
            await load()
          }}
        />
      )}

      {/* Modal — conectar canal */}
      {showAddForm && (
        <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-center justify-center p-4"
          onClick={() => setShowAddForm(false)}>
          <div
            role="dialog"
            aria-modal="true"
            className="glass-strong liquid-edge rounded-[28px] max-w-md w-full p-6 md:p-7 animate-scale-in"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-6">
              <div>
                <p className="kicker mb-2">Distribuição</p>
                <h3 className="font-display text-[26px] leading-tight text-ink-700">Conectar canal</h3>
              </div>
              <button onClick={() => setShowAddForm(false)} aria-label="Fechar" className={ICON_BTN}>
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="cc-label" htmlFor="ch-vendor">Canal</label>
                <select id="ch-vendor" className="input" value={newVendor} onChange={e => setNewVendor(e.target.value)}>
                  <optgroup label={tt('channels.managers', 'Channel manager (sincroniza)')}>
                    <option value="channex">Channex</option>
                    <option value="myallocator">MyAllocator</option>
                  </optgroup>
                  <optgroup label={tt('channels.otas', 'OTA distribuída pelo channel manager')}>
                    <option value="booking_com">Booking.com</option>
                    <option value="airbnb">Airbnb</option>
                    <option value="expedia">Expedia / Hotels.com</option>
                    <option value="decolar">Decolar.com</option>
                    <option value="hotelbeds">Hotelbeds</option>
                  </optgroup>
                </select>
              </div>
              <div>
                <label className="cc-label" htmlFor="ch-name">Nome de exibição</label>
                <input id="ch-name" className="input" placeholder="Booking · propriedade principal"
                  value={newName} onChange={e => setNewName(e.target.value)} autoFocus />
              </div>
              <div className="flex gap-2.5 p-3.5 rounded-[14px] bg-sage-50 border border-sage-200 text-[12px] leading-relaxed text-ink-500">
                <Sparkles size={14} strokeWidth={1.5} className="text-sage-600 shrink-0 mt-0.5" />
                <span>
                  {tt('channels.createHint', 'O channel manager nasce Pendente: informe a credencial em Integrações e mapeie os quartos no detalhe do canal. OTAs sincronizam pelo channel manager conectado.')}
                </span>
              </div>
              <button onClick={create} disabled={busy === 'new' || !newName.trim()}
                className="cc-btn-primary w-full !py-3">
                {busy === 'new' ? 'Criando…' : 'Criar canal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const ICON_BTN = 'inline-flex items-center justify-center w-9 h-9 -mr-1.5 -mt-1 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast'

function KpiTile({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | string | null
  hint?: string
  tone?: 'success' | 'alert' | 'neutral'
}) {
  const iconCls = tone === 'success' ? 'text-sage-500' :
                  tone === 'alert' ? 'text-status-alert' :
                  'text-ink-300'
  const valueCls = tone === 'alert' ? 'text-status-alert' : 'text-ink-700'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className={cn('shrink-0', iconCls)}>{icon}</span>
      </div>
      <div className={cn('mt-3 font-display text-[34px] leading-none tracking-[-0.02em] tabular-nums', valueCls)}>
        {value === null ? '—' : typeof value === 'number' ? <CountUp value={value} /> : value}
      </div>
      {hint && <div className="mono-label mt-2.5 truncate">{hint}</div>}
    </div>
  )
}

function ChannelCard({
  channel, busy, onSync, onPause, onResume,
}: {
  channel: Channel
  busy: boolean
  onSync: () => void
  onPause: () => void
  onResume: () => void
}) {
  const vendor = VENDOR_LABEL[channel.vendor] ?? { label: channel.vendor, emoji: '?' }
  const status = STATUS_LABEL[channel.status]

  return (
    <div className={cn(
      'card-luxury hover-lift p-4 md:p-5',
      channel.status === 'error' && 'border-status-alert-border',
    )}>
      <Link href={`/manager/channels/${channel.id}`}
        className="flex items-center gap-3 group">
        <div className="w-11 h-11 rounded-full bg-ink-700 text-bone-50 dark:bg-marfim-100 dark:text-petroleo-700 flex items-center justify-center font-display text-lg shrink-0 shadow-cc-sm">
          {vendor.emoji}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-medium text-ink-700 truncate transition-colors duration-mh-fast group-hover:text-sage-600">
              {channel.display_name}
            </h3>
            <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1.5', status.cls)}>
              <span className={cn('h-1.5 w-1.5 rounded-full', status.dot)} aria-hidden />
              {status.label}
            </span>
          </div>
          <div className="mono-label mt-1">
            {vendor.label}
            {channel.sync_mode === 'via_manager' && channel.manager_vendor ? ` · via ${VENDOR_LABEL[channel.manager_vendor]?.label ?? channel.manager_vendor}` : ''}
            {channel.sync_mode === 'adapter' ? ' · channel manager' : ''}
          </div>
        </div>
        <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </Link>

      {channel.sync_mode === 'not_configured' && (
        <div className="mt-3 flex gap-2 p-3 rounded-[14px] bg-bone-100 border border-bone-200 text-[12px] text-ink-500">
          <AlertTriangle size={13} strokeWidth={1.5} className="shrink-0 mt-0.5" />
          <span className="min-w-0">Não sincroniza: conecte um channel manager (Channex ou MyAllocator) para enviar tarifas e receber reservas.</span>
        </div>
      )}

      {channel.last_error && (channel.status === 'error' || (channel.is_manager && channel.status === 'pending')) && (
        <div className="mt-3 flex gap-2 p-3 rounded-[14px] bg-status-alert-soft border border-status-alert-border text-[12px] text-status-alert-text">
          <AlertTriangle size={13} strokeWidth={1.5} className="shrink-0 mt-0.5" />
          <span className="min-w-0 break-words">{channel.last_error}</span>
        </div>
      )}

      <div className="mt-4 grid grid-cols-3 gap-2 pt-4 border-t border-bone-200">
        <div>
          <div className="mono-label">Mapeamentos</div>
          <div className="font-display text-xl leading-tight text-ink-700 tabular-nums">{channel.mappings_count}</div>
        </div>
        <div>
          <div className="mono-label">Syncs 24h</div>
          <div className="font-display text-xl leading-tight text-ink-700 tabular-nums">{channel.syncs_24h}</div>
        </div>
        <div>
          <div className="mono-label">Erros 24h</div>
          <div className={cn('font-display text-xl leading-tight tabular-nums', channel.errors_24h > 0 ? 'text-status-alert' : 'text-ink-700')}>
            {channel.errors_24h}
          </div>
        </div>
      </div>

      <div className="mt-4 pt-3 border-t border-bone-200 flex items-center justify-between gap-2">
        <div className="mono-label truncate">
          {channel.last_sync_at ? `sync · ${relative(channel.last_sync_at)}` : 'nunca sincronizou'}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {channel.status === 'connected' && channel.sync_mode !== 'not_configured' && (
            <>
              <button onClick={onSync} disabled={busy}
                className="cc-btn-secondary !px-3 !py-1.5 !text-xs">
                <RefreshCw size={12} strokeWidth={1.5} className={busy ? 'animate-spin' : ''} />
                Sincronizar
              </button>
              <button onClick={onPause} disabled={busy}
                className="cc-btn-ghost !px-2.5 !py-1.5 !text-xs"
                title="Pausar" aria-label="Pausar">
                <Pause size={12} strokeWidth={1.5} />
              </button>
            </>
          )}
          {channel.status === 'paused' && (
            <button onClick={onResume} disabled={busy}
              className="cc-btn-secondary !px-3 !py-1.5 !text-xs">
              <Play size={12} strokeWidth={1.5} />
              Retomar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// Fechar vendas: confirmação dupla (variante attention), motivo e janela.
function SalesStopDialog({
  propertyId, roomTypes, onClose, onDone,
}: {
  propertyId: string
  roomTypes: RoomTypeLite[]
  onClose: () => void
  onDone: (queued: number) => void | Promise<void>
}) {
  const { t, tt } = useTheme()
  const today = new Date().toLocaleDateString('en-CA')
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [reason, setReason] = useState('')
  const [types, setTypes] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const valid = reason.trim().length >= 3 && to >= from

  const submit = async () => {
    if (!valid) return
    if (!confirming) { setConfirming(true); return }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('sales_stop_create', {
        p_property_id: propertyId,
        p_date_from: from,
        p_date_to: to,
        p_reason: reason.trim(),
        p_room_type_ids: types.length > 0 ? types : null,
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as { ok: boolean; message?: string; queued?: number; push_status?: string }
      if (!r.ok) { toast.error(r.message ?? t('common.error')); return }
      toast.success(r.push_status === 'not_configured'
        ? tt('channels.closedDirectOnly', 'Venda fechada no motor direto. Sem channel manager conectado, as OTAs não foram avisadas.')
        : tt('channels.closedAll', 'Venda fechada. Enviando aos canais.'))
      await onDone(r.queued ?? 0)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="glass-strong liquid-edge rounded-[28px] max-w-md w-full p-6 md:p-7 animate-scale-in" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-5">
          <div>
            <p className="kicker mb-2">{tt('channels.killSwitch', 'Fechamento de vendas')}</p>
            <h3 className="font-display text-[24px] leading-tight text-ink-700">{tt('channels.closeSales', 'Fechar vendas')}</h3>
          </div>
          <button onClick={onClose} aria-label={t('common.cancel')} className={ICON_BTN}>
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="cc-label" htmlFor="ks-from">{tt('channels.firstNight', 'Primeira noite')}</label>
              <input id="ks-from" type="date" min={today} className="input" value={from}
                onChange={e => { setFrom(e.target.value); setConfirming(false) }} />
            </div>
            <div>
              <label className="cc-label" htmlFor="ks-to">{tt('channels.lastNight', 'Última noite')}</label>
              <input id="ks-to" type="date" min={from} className="input" value={to}
                onChange={e => { setTo(e.target.value); setConfirming(false) }} />
            </div>
          </div>
          <div>
            <span className="cc-label">{tt('channels.roomTypes', 'Quartos')}</span>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => { setTypes([]); setConfirming(false) }} aria-pressed={types.length === 0}
                className={cn('px-3 py-1 rounded-full text-xs border', types.length === 0 ? 'bg-ink-700 text-bone-50 border-ink-700' : 'border-bone-300 text-ink-500')}>
                {tt('channels.allRoomTypes', 'todos os quartos')}
              </button>
              {roomTypes.map(rt => {
                const on = types.includes(rt.id)
                return (
                  <button key={rt.id} type="button" aria-pressed={on}
                    onClick={() => { setTypes(p => on ? p.filter(x => x !== rt.id) : [...p, rt.id]); setConfirming(false) }}
                    className={cn('px-3 py-1 rounded-full text-xs border', on ? 'bg-ink-700 text-bone-50 border-ink-700' : 'border-bone-300 text-ink-500')}>
                    {rt.name}
                  </button>
                )
              })}
            </div>
          </div>
          <div>
            <label className="cc-label" htmlFor="ks-reason">{tt('channels.reason', 'Motivo')}</label>
            <input id="ks-reason" className="input" value={reason} placeholder={tt('channels.reasonPh', 'Evento exclusivo, reforma, manutenção…')}
              onChange={e => { setReason(e.target.value); setConfirming(false) }} />
          </div>
          {confirming && (
            <div role="alert" className="flex gap-2 p-3 rounded-[14px] bg-status-alert-soft border border-status-alert-border text-[12px] text-status-alert-text">
              <AlertTriangle size={13} strokeWidth={1.5} className="shrink-0 mt-0.5" />
              <span>
                {tt('channels.confirmClose', 'Confirme: nenhuma reserva nova entra de')} {fmtDay(from)} {tt('channels.to', 'a')} {fmtDay(to)}.
              </span>
            </div>
          )}
          <button onClick={submit} disabled={!valid || busy} className="cc-btn-attention w-full !py-3">
            {busy ? t('common.saving') : confirming ? tt('channels.confirmCloseBtn', 'Confirmar fechamento') : tt('channels.closeSales', 'Fechar vendas')}
          </button>
        </div>
      </div>
    </div>
  )
}
