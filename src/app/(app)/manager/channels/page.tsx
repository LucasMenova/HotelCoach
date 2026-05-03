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

const STATUS_LABEL: Record<Channel['status'], { label: string; cls: string; icon: React.ReactNode }> = {
  pending:      { label: 'Pendente',    cls: 'bg-bone-100 border-bone-200 text-ink-500', icon: <Clock size={11} strokeWidth={1.5} /> },
  connected:    { label: 'Conectado',   cls: 'bg-sage-50 border-sage-200 text-sage-700', icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  paused:       { label: 'Pausado',     cls: 'bg-bone-100 border-bone-200 text-ink-500', icon: <Pause size={11} strokeWidth={1.5} /> },
  error:        { label: 'Com erro',    cls: 'bg-clay-50 border-clay-300 text-clay-700', icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
  disconnected: { label: 'Desconectado',cls: 'bg-bone-50 border-bone-200 text-ink-400',  icon: <X size={11} strokeWidth={1.5} /> },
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
  const { t } = useTheme()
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
    if (authLoading || !currentUser || !propertyId) return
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
  }, [propertyId, authLoading, currentUser])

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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Canais OTA" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Canais OTA
            </h1>
            <p className="text-sm text-ink-400">
              Sincroniza tarifas, disponibilidade e reservas com Booking.com, Airbnb, Expedia e outros.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/manager/channels/import"
              className="cc-btn-ghost inline-flex items-center gap-1.5 text-xs">
              <FileSpreadsheet size={13} strokeWidth={1.5} />
              Importar CSV
            </Link>
            <button onClick={() => setShowAddForm(true)} className="cc-btn-primary">
              <Plus size={16} strokeWidth={1.5} />
              <span className="hidden sm:inline">Novo canal</span>
            </button>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <KpiTile icon={<Globe size={16} strokeWidth={1.5} />}
            label="Canais conectados" value={dashboard?.active_connections ?? '—'}
            hint={`${dashboard?.total_connections ?? 0} total`}
            tone="success" />
          <KpiTile icon={<Activity size={16} strokeWidth={1.5} />}
            label="Syncs 24h" value={dashboard?.syncs_24h ?? '—'}
            hint={`${dashboard?.total_mappings ?? 0} mapeamentos`} />
          <KpiTile icon={<AlertTriangle size={16} strokeWidth={1.5} />}
            label="Erros 24h" value={dashboard?.errors_24h ?? '—'}
            tone={dashboard && dashboard.errors_24h > 0 ? 'alert' : 'neutral'}
            hint={dashboard && dashboard.error_connections > 0 ? `${dashboard.error_connections} canal com erro` : 'tudo ok'} />
          <KpiTile icon={<Clock size={16} strokeWidth={1.5} />}
            label="Último sync"
            value={dashboard?.last_sync_at ? relative(dashboard.last_sync_at) : '—'}
            hint="qualquer canal" />
        </div>

        {/* Channels list */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : channels.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Globe size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Sem canais conectados."
              description="Conecte Booking.com, Airbnb ou Expedia pra sincronizar tarifas e reservas."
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

        {/* Add modal */}
        {showAddForm && (
          <div className="fixed inset-0 z-50 bg-ink-700/40 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowAddForm(false)}>
            <div className="card-luxury max-w-md w-full p-5" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-display text-base text-ink-700">Conectar canal OTA</h3>
                <button onClick={() => setShowAddForm(false)} className="p-1 hover:bg-bone-50 rounded-lg">
                  <X size={16} strokeWidth={1.5} className="text-ink-400" />
                </button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-[11px] uppercase tracking-wider text-ink-400">Vendor</label>
                  <select className="input mt-1" value={newVendor} onChange={e => setNewVendor(e.target.value)}>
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
                  <label className="text-[11px] uppercase tracking-wider text-ink-400">Nome de exibição</label>
                  <input className="input mt-1" placeholder="Ex: Booking — propriedade principal"
                    value={newName} onChange={e => setNewName(e.target.value)} autoFocus />
                </div>
                <div className="p-3 rounded-xl bg-bone-50 border border-bone-200 text-[11px] text-ink-500">
                  <Sparkles size={11} strokeWidth={1.5} className="inline mr-1" />
                  Conexão criada em status <strong>Conectado</strong>. Você adiciona credenciais e
                  configura mapeamento de quartos no detalhe do canal.
                </div>
                <button onClick={create} disabled={busy === 'new' || !newName.trim()}
                  className="cc-btn-primary w-full justify-center disabled:opacity-50">
                  {busy === 'new' ? 'Criando…' : 'Criar canal'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function KpiTile({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  tone?: 'success' | 'alert' | 'neutral'
}) {
  const cls = tone === 'success' ? 'text-sage-600' :
              tone === 'alert' ? 'text-clay-700' :
              'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className={cn('flex items-center gap-1.5 text-[11px] uppercase tracking-wider', cls)}>
        {icon}<span>{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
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
      'card-luxury p-4',
      channel.status === 'error' && 'border-clay-300 border-l-4'
    )}>
      <div className="flex items-start justify-between gap-2 mb-3">
        <Link href={`/manager/channels/${channel.id}`}
          className="flex-1 min-w-0 flex items-center gap-3 group">
          <div className="w-10 h-10 rounded-full bg-ink-700 text-bone-50 flex items-center justify-center font-medium text-sm flex-shrink-0">
            {vendor.emoji}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-0.5">
              <h3 className="text-sm font-medium text-ink-700 truncate group-hover:text-sage-600">
                {channel.display_name}
              </h3>
              <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', status.cls)}>
                {status.icon}{status.label}
              </span>
            </div>
            <div className="text-[11px] text-ink-400 inline-flex items-center gap-1">
              {vendor.label}
              <ChevronRight size={11} strokeWidth={1.5} className="text-ink-300" />
            </div>
          </div>
        </Link>
      </div>

      {channel.last_error && channel.status === 'error' && (
        <div className="mb-3 p-2 rounded-lg bg-clay-50 border border-clay-200 text-[11px] text-clay-700">
          <strong>Último erro:</strong> {channel.last_error}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 pt-3 border-t border-bone-100 text-[11px]">
        <div>
          <div className="text-ink-400 uppercase tracking-wider">Mapeamentos</div>
          <div className="text-ink-700 font-medium">{channel.mappings_count}</div>
        </div>
        <div>
          <div className="text-ink-400 uppercase tracking-wider">Syncs 24h</div>
          <div className="text-ink-700 font-medium">{channel.syncs_24h}</div>
        </div>
        <div>
          <div className="text-ink-400 uppercase tracking-wider">Erros 24h</div>
          <div className={cn('font-medium', channel.errors_24h > 0 ? 'text-clay-700' : 'text-ink-700')}>
            {channel.errors_24h}
          </div>
        </div>
      </div>

      <div className="mt-3 pt-3 border-t border-bone-100 flex items-center justify-between">
        <div className="text-[11px] text-ink-500">
          {channel.last_sync_at ? `Último sync ${relative(channel.last_sync_at)}` : 'Nunca sincronizou'}
        </div>
        <div className="flex items-center gap-1">
          {channel.status === 'connected' && (
            <>
              <button onClick={onSync} disabled={busy}
                className="text-xs px-3 py-1 border border-bone-200 rounded-full text-ink-500 hover:border-ink-300 inline-flex items-center gap-1 disabled:opacity-50">
                <RefreshCw size={11} strokeWidth={1.5} className={busy ? 'animate-spin' : ''} />
                Sync agora
              </button>
              <button onClick={onPause} disabled={busy}
                className="text-xs px-2.5 py-1 border border-bone-200 rounded-full text-ink-500 hover:border-ink-300 inline-flex items-center gap-1 disabled:opacity-50"
                title="Pausar">
                <Pause size={11} strokeWidth={1.5} />
              </button>
            </>
          )}
          {channel.status === 'paused' && (
            <button onClick={onResume} disabled={busy}
              className="text-xs px-3 py-1 bg-ink-700 text-bone-50 rounded-full inline-flex items-center gap-1 disabled:opacity-50">
              <Play size={11} strokeWidth={1.5} />
              Retomar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
