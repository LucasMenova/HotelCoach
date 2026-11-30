'use client'

/**
 * Channel Manager — gerencia integrações OTA (Booking.com, Airbnb,
 * Expedia, Decolar) com sync de tarifas, disponibilidade e reservas.
 *
 * Backend: channel_dashboard, channel_list, channel_set_status,
 * channel_sync_now (migration 078).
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
  ChevronRight, Activity, FileSpreadsheet, Clock, Sparkles, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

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
}

const VENDOR_LABEL: Record<string, { label: string; emoji: string }> = {
  booking_com:  { label: 'Booking.com', emoji: 'B' },
  airbnb:       { label: 'Airbnb',      emoji: 'A' },
  expedia:      { label: 'Expedia',     emoji: 'E' },
  decolar:      { label: 'Decolar',     emoji: 'D' },
  hotelbeds:    { label: 'Hotelbeds',   emoji: 'H' },
  myallocator:  { label: 'MyAllocator', emoji: 'M' },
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
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [newVendor, setNewVendor] = useState('booking_com')
  const [newName, setNewName] = useState('')

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [dashRes, listRes] = await Promise.all([
      supabase.rpc('channel_dashboard', { p_property_id: propertyId }),
      supabase.rpc('channel_list', { p_property_id: propertyId }),
    ])
    if (!dashRes.error) setDashboard(dashRes.data as Dashboard)
    if (!listRes.error) {
      const r = listRes.data as { ok: boolean; channels: Channel[] } | null
      setChannels(r?.channels ?? [])
    }
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const syncNow = async (id: string) => {
    setBusy(id)
    const { data, error } = await supabase.rpc('channel_sync_now', { p_connection_id: id, p_kind: 'rates_avail' })
    setBusy(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; duration_ms?: number; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success(`Sync concluído em ${r.duration_ms}ms`)
    load()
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
    toast.success('Canal criado')
    setShowAddForm(false); setNewName(''); setNewVendor('booking_com')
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
                  <option value="booking_com">Booking.com</option>
                  <option value="airbnb">Airbnb</option>
                  <option value="expedia">Expedia / Hotels.com</option>
                  <option value="decolar">Decolar.com</option>
                  <option value="hotelbeds">Hotelbeds</option>
                  <option value="myallocator">MyAllocator</option>
                  <option value="siteminder">SiteMinder</option>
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
                  O canal nasce <strong className="font-medium text-ink-700">Conectado</strong>. Credenciais e
                  mapeamento de quartos ficam no detalhe do canal.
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
          <div className="mono-label mt-1">{vendor.label}</div>
        </div>
        <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </Link>

      {channel.last_error && channel.status === 'error' && (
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
          {channel.status === 'connected' && (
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
