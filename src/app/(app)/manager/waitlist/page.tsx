'use client'

/**
 * Waitlist — fila de espera quando hotel está lotado.
 *
 * Hóspede liga / chega sem reserva e o quarto que ele quer não está
 * disponível. Em vez de perder o lead, recepção entra na waitlist.
 * Quando alguém cancela, recepção promove a próxima da fila.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Clock, Plus, X, Phone, Mail, Star,
  Send, Trash2, ArrowRight, CheckCircle2, AlertTriangle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { translateRpcError } from '@/lib/rpc-errors'
import { whatsappUrl, displayPhone } from '@/lib/whatsapp'
import type { RoomType } from '@/lib/types'
import { roomTypeMapper } from '@/lib/db-mappers'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type WaitlistEntry = {
  id: string
  property_id: string
  guest_id: string | null
  contact_name: string
  contact_phone: string | null
  contact_email: string | null
  room_type_id: string | null
  check_in_date: string
  check_out_date: string
  adults: number
  children: number
  notes: string | null
  source_channel: string | null
  priority: 'low' | 'normal' | 'high' | 'vip'
  status: 'waiting' | 'promoted' | 'expired' | 'declined' | 'cancelled'
  promoted_to_reservation_id: string | null
  expires_at: string | null
  created_at: string
}

type Tab = 'waiting' | 'history'

function todayYmd(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function tomorrowYmd(): string {
  const d = new Date(); d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function WaitlistPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('waiting')
  const [entries, setEntries] = useState<WaitlistEntry[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [promoting, setPromoting] = useState<WaitlistEntry | null>(null)

  const [form, setForm] = useState({
    contact_name: '',
    contact_phone: '',
    contact_email: '',
    room_type_id: '',
    check_in: todayYmd(),
    check_out: tomorrowYmd(),
    adults: '2',
    children: '0',
    priority: 'normal' as WaitlistEntry['priority'],
    source_channel: 'phone',
    notes: '',
  })

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [wlRes, rtRes] = await Promise.all([
        supabase.from('reservation_waitlist').select('*')
          .eq('property_id', propertyId)
          .order('priority', { ascending: false })
          .order('created_at', { ascending: true })
          .limit(200),
        supabase.from('room_types').select('*')
          .eq('property_id', propertyId).eq('active', true)
          .order('display_order'),
      ])
      if (wlRes.error) toast.error(translateRpcError(wlRes.error, t))
      setEntries((wlRes.data ?? []) as WaitlistEntry[])
      setRoomTypes((rtRes.data ?? []).map(roomTypeMapper.fromDb))
    } finally {
      setLoading(false)
    }
  }, [propertyId, t])

  usePageBootstrap(load, setLoading)

  const waiting = useMemo(() => entries.filter(e => e.status === 'waiting'), [entries])
  const history = useMemo(() => entries.filter(e => e.status !== 'waiting'), [entries])

  const handleAdd = async () => {
    if (!propertyId) return
    if (!form.contact_name.trim()) { toast.error('Nome do contato obrigatório'); return }
    if (form.check_out <= form.check_in) { toast.error('Check-out deve ser depois do check-in'); return }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('waitlist_add', {
        p_property_id: propertyId,
        p_contact_name: form.contact_name.trim(),
        p_check_in_date: form.check_in,
        p_check_out_date: form.check_out,
        p_adults: parseInt(form.adults, 10) || 1,
        p_children: parseInt(form.children, 10) || 0,
        p_room_type_id: form.room_type_id || null,
        p_contact_phone: form.contact_phone.trim() || null,
        p_contact_email: form.contact_email.trim() || null,
        p_priority: form.priority,
        p_source_channel: form.source_channel,
        p_notes: form.notes.trim() || null,
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const result = data as { ok: boolean; error?: string }
      if (!result.ok) { toast.error(result.error ?? t('common.error')); return }
      toast.success('Adicionado à lista de espera')
      setShowForm(false)
      setForm({
        contact_name: '', contact_phone: '', contact_email: '',
        room_type_id: '', check_in: todayYmd(), check_out: tomorrowYmd(),
        adults: '2', children: '0', priority: 'normal', source_channel: 'phone', notes: '',
      })
      await load()
    } finally {
      setBusy(false)
    }
  }

  const removeEntry = async (id: string, status: 'cancelled' | 'expired' | 'declined') => {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('waitlist_remove', {
        p_waitlist_id: id, p_status: status, p_reason: null,
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const result = data as { ok: boolean }
      if (!result.ok) { toast.error(t('common.error')); return }
      toast.success('Removido da lista')
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen">
        <Header title={tt('nav.waitlist', 'Lista de espera')} />
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-6" aria-busy="true">
          <span className="sr-only">{t('common.loading')}</span>
          <div className="space-y-3">
            <div className="h-3 w-24 rounded-full skeleton-shimmer bg-bone-200" />
            <div className="h-10 w-64 rounded-full skeleton-shimmer bg-bone-200" />
          </div>
          <div className="card-glass divide-y divide-bone-200 overflow-hidden">
            {[0, 1, 2].map(i => (
              <div key={i} className="p-4 flex items-center gap-4">
                <div className="w-2 h-2 rounded-full skeleton-shimmer bg-bone-200" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-44 rounded-full skeleton-shimmer bg-bone-200" />
                  <div className="h-2.5 w-64 max-w-full rounded-full skeleton-shimmer bg-bone-200" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen">
      <Header title={tt('nav.waitlist', 'Lista de espera')} />
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">
              {waiting.length === 0
                ? 'Fila vazia'
                : `${waiting.length} aguardando`}
            </p>
            <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">Lista de espera</h1>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="cc-btn-primary inline-flex items-center gap-2"
          >
            <Plus size={16} strokeWidth={1.5} />
            Adicionar à fila
          </button>
        </Reveal>

        {/* Tabs */}
        <div className="inline-flex gap-1 p-1 rounded-full glass-subtle" role="tablist">
          {([
            { id: 'waiting' as const, label: 'Aguardando', count: waiting.length },
            { id: 'history' as const, label: 'Histórico', count: history.length },
          ]).map(tb => (
            <button
              key={tb.id}
              role="tab"
              aria-selected={tab === tb.id}
              onClick={() => setTab(tb.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm transition-colors duration-mh-fast ease-mh',
                tab === tb.id ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
              )}
            >
              {tb.label}
              <span className={cn('font-mono text-[10.5px] tabular-nums', tab === tb.id ? 'text-sage-600' : 'text-ink-300')}>{tb.count}</span>
            </button>
          ))}
        </div>

        {/* Tab body */}
        {tab === 'waiting' && (
          waiting.length === 0 ? (
            <div className="card-glass">
              <EmptyState
                icon={<Clock size={22} strokeWidth={1.5} />}
                title="Nada requer você."
                description="Quando o hotel encher, a fila começa aqui."
              />
            </div>
          ) : (
            <div className="card-glass divide-y divide-bone-200 overflow-hidden">
              {waiting.map(e => {
                const rt = roomTypes.find(r => r.id === e.room_type_id)
                return (
                  <div key={e.id} className="px-4 py-3.5 sm:px-5 flex items-start gap-4 group hover:bg-sage-500/[0.04] transition-colors duration-mh-fast ease-mh">
                    <PriorityDot priority={e.priority} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-ink-700">{e.contact_name}</p>
                        {e.priority === 'vip' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full bg-clay-50 text-clay-600 border border-clay-200">
                            <Star size={10} strokeWidth={1.5} />
                            VIP
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
                        <span className="font-mono tabular-nums">
                          {new Date(e.check_in_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                          {' → '}
                          {new Date(e.check_out_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                        </span>
                        <span>{e.adults} adulto{e.adults !== 1 && 's'}{e.children > 0 && ` · ${e.children} criança${e.children !== 1 ? 's' : ''}`}</span>
                        {rt && <span>{rt.name}</span>}
                        <span className="mono-label !text-[10px]">via {e.source_channel ?? 'direto'}</span>
                      </div>
                      <div className="text-[11px] text-ink-500 mt-1.5 flex items-center gap-3 flex-wrap">
                        {e.contact_phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone size={11} strokeWidth={1.5} className="text-ink-400" />
                            {displayPhone(e.contact_phone)}
                          </span>
                        )}
                        {e.contact_email && (
                          <span className="inline-flex items-center gap-1">
                            <Mail size={11} strokeWidth={1.5} className="text-ink-400" />
                            {e.contact_email}
                          </span>
                        )}
                      </div>
                      {e.notes && (
                        <p className="text-[12px] text-ink-500 mt-1.5 pl-2.5 border-l-2 border-sage-200">{e.notes}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-mh-fast flex-shrink-0">
                      {e.contact_phone && (
                        <a
                          href={whatsappUrl(e.contact_phone, `Olá ${e.contact_name.split(' ')[0]}, abriu vaga aqui no ${currentProperty?.name ?? 'hotel'} pras suas datas. Posso confirmar?`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(ev) => ev.stopPropagation()}
                          className="p-1.5 rounded-full hover:bg-sage-500/[0.1] text-ink-500 hover:text-sage-600 transition-colors duration-mh-fast"
                          title="WhatsApp"
                        >
                          <Send size={13} strokeWidth={1.5} />
                        </a>
                      )}
                      <button
                        onClick={() => setPromoting(e)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-sage-500/[0.1] text-sage-700 hover:bg-sage-500/[0.18] transition-colors duration-mh-fast"
                        title={tt('waitlist.promote', 'Promover')}
                      >
                        <CheckCircle2 size={12} strokeWidth={1.5} />
                        {tt('waitlist.promote', 'Promover')}
                      </button>
                      <a
                        href={`/manager/reservations?prefill_waitlist=${e.id}`}
                        className="p-1.5 rounded-full hover:bg-sage-500/[0.1] text-ink-500 hover:text-sage-600 transition-colors duration-mh-fast"
                        title={tt('waitlist.openForm', 'Abrir no formulário de reserva')}
                        aria-label={tt('waitlist.openForm', 'Abrir no formulário de reserva')}
                      >
                        <ArrowRight size={13} strokeWidth={1.5} />
                      </a>
                      <button
                        onClick={() => removeEntry(e.id, 'cancelled')}
                        disabled={busy}
                        className="p-1.5 rounded-full hover:bg-status-alert-soft text-ink-500 hover:text-status-alert-text transition"
                        title="Remover da fila"
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        )}

        {tab === 'history' && (
          history.length === 0 ? (
            <div className="card-glass px-6 py-10 text-center">
              <p className="font-display text-[18px] text-ink-500">Sem histórico.</p>
            </div>
          ) : (
            <div className="card-glass divide-y divide-bone-200 overflow-hidden">
              {history.map(e => (
                <div key={e.id} className="px-4 py-3 sm:px-5 flex items-center gap-4 hover:bg-sage-500/[0.04] transition-colors duration-mh-fast">
                  <StatusBadge status={e.status} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-600">{e.contact_name}</p>
                    <p className="mono-label !text-[10.5px] !normal-case !tracking-[0.03em] tabular-nums mt-0.5">
                      {new Date(e.check_in_date).toLocaleDateString(getBcpLocaleNow())} → {new Date(e.check_out_date).toLocaleDateString(getBcpLocaleNow())}
                      {' · '}{new Date(e.created_at).toLocaleDateString(getBcpLocaleNow())}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {promoting && propertyId && (
        <PromoteDialog
          entry={promoting}
          propertyId={propertyId}
          roomTypes={roomTypes}
          onClose={() => setPromoting(null)}
          onDone={async () => { setPromoting(null); await load() }}
        />
      )}

      {/* Form modal — liquid glass */}
      {showForm && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowForm(false)}
        >
          <div
            className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 max-h-[90vh] overflow-y-auto animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Adicionar à fila</h2>
              <button onClick={() => setShowForm(false)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-[13px] text-ink-400 mb-5">
              Hotel cheio? Registre o interesse. Quando alguém cancelar, promova o próximo da fila.
            </p>
            <div className="space-y-3">
              <Field label="Nome do contato *">
                <input
                  value={form.contact_name}
                  onChange={(e) => setForm(p => ({ ...p, contact_name: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                  autoFocus
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Telefone">
                  <input
                    value={form.contact_phone}
                    onChange={(e) => setForm(p => ({ ...p, contact_phone: e.target.value }))}
                    placeholder="+55 11 9..."
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </Field>
                <Field label="E-mail">
                  <input
                    type="email"
                    value={form.contact_email}
                    onChange={(e) => setForm(p => ({ ...p, contact_email: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Check-in *">
                  <input
                    type="date"
                    value={form.check_in}
                    onChange={(e) => setForm(p => ({ ...p, check_in: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </Field>
                <Field label="Check-out *">
                  <input
                    type="date"
                    value={form.check_out}
                    onChange={(e) => setForm(p => ({ ...p, check_out: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Adultos">
                  <input
                    type="number" min="1"
                    value={form.adults}
                    onChange={(e) => setForm(p => ({ ...p, adults: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </Field>
                <Field label="Crianças">
                  <input
                    type="number" min="0"
                    value={form.children}
                    onChange={(e) => setForm(p => ({ ...p, children: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </Field>
                <Field label="Prioridade">
                  <select
                    value={form.priority}
                    onChange={(e) => setForm(p => ({ ...p, priority: e.target.value as WaitlistEntry['priority'] }))}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="low">Baixa</option>
                    <option value="normal">Normal</option>
                    <option value="high">Alta</option>
                    <option value="vip">VIP</option>
                  </select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Tipo de quarto">
                  <select
                    value={form.room_type_id}
                    onChange={(e) => setForm(p => ({ ...p, room_type_id: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="">— qualquer —</option>
                    {roomTypes.map(rt => (
                      <option key={rt.id} value={rt.id}>{rt.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Veio por">
                  <select
                    value={form.source_channel}
                    onChange={(e) => setForm(p => ({ ...p, source_channel: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="phone">Telefone</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="email">E-mail</option>
                    <option value="walk_in">Recepção</option>
                    <option value="site">Site</option>
                    <option value="other">Outro</option>
                  </select>
                </Field>
              </div>
              <Field label="Observações">
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm(p => ({ ...p, notes: e.target.value }))}
                  rows={2}
                  placeholder="Ex: aniversário, lua de mel, prefere andar alto…"
                  className="cc-input !py-2 !text-sm w-full resize-none"
                />
              </Field>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowForm(false)} className="cc-btn-secondary flex-1" disabled={busy}>
                Cancelar
              </button>
              <button
                onClick={handleAdd}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
                disabled={busy || !form.contact_name.trim()}
              >
                <Plus size={13} strokeWidth={1.5} />
                {busy ? 'Adicionando…' : 'Adicionar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="cc-label">{label}</label>
      {children}
    </div>
  )
}

function PriorityDot({ priority }: { priority: WaitlistEntry['priority'] }) {
  const cfg = {
    vip: { color: 'bg-clay-400 shadow-[0_0_0_3px_rgba(217,98,28,0.18)]', label: 'VIP' },
    high: { color: 'bg-status-attention-dot shadow-[0_0_0_3px_rgba(224,165,38,0.18)]', label: 'Alta' },
    normal: { color: 'bg-sage-400', label: 'Normal' },
    low: { color: 'bg-ink-200', label: 'Baixa' },
  }[priority]
  return (
    <div className="flex flex-col items-center gap-1 mt-1.5 flex-shrink-0" title={cfg.label}>
      <span className={cn('w-2 h-2 rounded-full', cfg.color)} />
    </div>
  )
}

function StatusBadge({ status }: { status: WaitlistEntry['status'] }) {
  const cfg = {
    waiting: { label: 'Aguardando', cls: 'bg-status-attention-soft text-status-attention-text border-status-attention-border' },
    promoted: { label: 'Promovido', cls: 'bg-status-ready-soft text-status-ready-text border-status-ready-border' },
    expired: { label: 'Expirado', cls: 'bg-bone-100 text-ink-400 border-bone-300' },
    declined: { label: 'Recusou', cls: 'bg-bone-100 text-ink-400 border-bone-300' },
    cancelled: { label: 'Cancelado', cls: 'bg-status-alert-soft text-status-alert-text border-status-alert-border' },
  }[status]
  return (
    <span className={cn('text-[10px] px-2 py-0.5 rounded-full border font-medium flex-shrink-0 min-w-[78px] text-center', cfg.cls)}>
      {cfg.label}
    </span>
  )
}

type PromoteQuote = {
  ok: boolean
  errors: { code: string; message: string }[]
  warnings: { code: string; message: string }[]
  totals?: { total: number; tax_amount: number }
  nights?: number
}

// Promover da lista de espera: cria a reserva já cotada no servidor
// (create_reservation com waitlist_id marca a entrada como promovida na
// mesma transação) ou vincula uma reserva já existente (waitlist_promote).
function PromoteDialog({
  entry, propertyId, roomTypes, onClose, onDone,
}: {
  entry: WaitlistEntry
  propertyId: string
  roomTypes: RoomType[]
  onClose: () => void
  onDone: () => void | Promise<void>
}) {
  const { t, tt } = useTheme()
  const [mode, setMode] = useState<'create' | 'link'>('create')
  const [roomTypeId, setRoomTypeId] = useState(entry.room_type_id ?? '')
  const [quote, setQuote] = useState<PromoteQuote | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  const payload = useMemo(() => ({
    waitlist_id: entry.id,
    channel: entry.source_channel === 'whatsapp' || entry.source_channel === 'email' || entry.source_channel === 'phone'
      ? entry.source_channel : 'direct',
    check_in: entry.check_in_date,
    check_out: entry.check_out_date,
    special_requests: entry.notes,
    guest: entry.guest_id
      ? { id: entry.guest_id }
      : { full_name: entry.contact_name, phone: entry.contact_phone, email: entry.contact_email },
    rooms: [{ room_type_id: roomTypeId, adults: entry.adults, children: entry.children }],
  }), [entry, roomTypeId])

  useEffect(() => {
    if (!roomTypeId || mode !== 'create') { setQuote(null); return }
    let cancelled = false
    void (async () => {
      const { data, error } = await supabase.rpc('reservation_quote', { p_property_id: propertyId, p_payload: payload })
      if (!cancelled) setQuote(error ? null : (data as PromoteQuote))
    })()
    return () => { cancelled = true }
  }, [propertyId, payload, roomTypeId, mode])

  const create = async () => {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('create_reservation', { p_property_id: propertyId, p_payload: payload })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as { ok: boolean; message?: string; confirmationCode?: string }
      if (!r.ok) { toast.error(r.message ?? t('common.error')); return }
      toast.success(`${tt('waitlist.promoted', 'Reserva criada')} · ${r.confirmationCode}`)
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  const link = async () => {
    const c = code.trim().toUpperCase()
    if (!c) return
    setBusy(true)
    try {
      const { data: res } = await supabase.from('reservations').select('id')
        .eq('property_id', propertyId).eq('confirmation_code', c).maybeSingle()
      if (!res) { toast.error(tt('waitlist.codeNotFound', 'Código de reserva não encontrado.')); return }
      const { data, error } = await supabase.rpc('waitlist_promote', { p_waitlist_id: entry.id, p_reservation_id: res.id })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as { ok: boolean; error?: string }
      if (!r.ok) { toast.error(tt(`waitlist.err.${r.error}`, t('common.error'))); return }
      toast.success(tt('waitlist.linked', 'Entrada vinculada à reserva'))
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 max-h-[90vh] overflow-y-auto animate-slide-up"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-1">
          <div>
            <p className="kicker">{tt('waitlist.promote', 'Promover')}</p>
            <h2 className="font-display text-[22px] leading-tight text-ink-700 mt-1">{entry.contact_name}</h2>
          </div>
          <button onClick={onClose} aria-label={t('common.cancel')} className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <p className="mono-label !normal-case !tracking-[0.03em] tabular-nums mb-4">
          {new Date(`${entry.check_in_date}T12:00:00`).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
          {' → '}
          {new Date(`${entry.check_out_date}T12:00:00`).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
          {' · '}{entry.adults} {entry.adults === 1 ? 'adulto' : 'adultos'}{entry.children > 0 ? ` · ${entry.children} ${entry.children === 1 ? 'criança' : 'crianças'}` : ''}
        </p>

        <div className="inline-flex gap-1 p-1 rounded-full glass-subtle mb-4" role="tablist">
          {(['create', 'link'] as const).map(m => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={cn('px-3.5 py-1.5 text-xs rounded-full transition-colors duration-mh-fast ease-mh',
                mode === m ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700')}>
              {m === 'create' ? tt('waitlist.createRes', 'Criar reserva') : tt('waitlist.linkRes', 'Já tenho a reserva')}
            </button>
          ))}
        </div>

        {mode === 'create' ? (
          <div className="space-y-3">
            <Field label="Tipo de quarto *">
              <select value={roomTypeId} onChange={(e) => setRoomTypeId(e.target.value)} className="cc-input !py-2 !text-sm w-full">
                <option value="">—</option>
                {roomTypes.map(rt => <option key={rt.id} value={rt.id}>{rt.name}</option>)}
              </select>
            </Field>
            {quote && (
              <div className="rounded-[14px] border border-bone-300 p-3.5" aria-live="polite">
                {quote.ok && quote.totals ? (
                  <div className="flex items-center justify-between">
                    <span className="kicker !text-[10px]">{quote.nights} {quote.nights === 1 ? 'noite' : 'noites'} · total</span>
                    <span className="font-display text-[20px] text-ink-700 tabular-nums">
                      {quote.totals.total.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })}
                    </span>
                  </div>
                ) : null}
                {[...quote.errors, ...quote.warnings].slice(0, 3).map((e, i) => (
                  <p key={i} className={cn('text-[12px] mt-1 flex items-start gap-1.5', quote.errors.includes(e) ? 'text-status-alert-text' : 'text-status-attention-text')}>
                    <AlertTriangle size={12} strokeWidth={1.5} className="shrink-0 mt-0.5" />
                    {e.message}
                  </p>
                ))}
              </div>
            )}
            <button onClick={create} disabled={busy || !roomTypeId || !quote?.ok}
              className="cc-btn-primary w-full inline-flex items-center justify-center gap-1.5">
              <CheckCircle2 size={14} strokeWidth={1.5} />
              {busy ? t('common.saving') : tt('waitlist.confirmPromote', 'Criar reserva e promover')}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="Código da reserva">
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="MH0042"
                className="cc-input !py-2 !text-sm w-full font-mono uppercase" autoFocus />
            </Field>
            <button onClick={link} disabled={busy || !code.trim()} className="cc-btn-primary w-full">
              {busy ? t('common.saving') : tt('waitlist.link', 'Vincular e promover')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
