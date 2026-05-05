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
  Clock, Plus, X, Phone, Mail, AlertCircle, Star,
  Send, Trash2, ArrowRight,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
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
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('waiting')
  const [entries, setEntries] = useState<WaitlistEntry[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(false)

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
    setEntries((wlRes.data ?? []) as WaitlistEntry[])
    setRoomTypes((rtRes.data ?? []).map(roomTypeMapper.fromDb))
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const waiting = useMemo(() => entries.filter(e => e.status === 'waiting'), [entries])
  const history = useMemo(() => entries.filter(e => e.status !== 'waiting'), [entries])

  const handleAdd = async () => {
    if (!propertyId) return
    if (!form.contact_name.trim()) { toast.error('Nome do contato obrigatório'); return }
    if (form.check_out <= form.check_in) { toast.error('Check-out deve ser depois do check-in'); return }
    setBusy(true)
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
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Adicionado à lista de espera')
    setShowForm(false)
    setForm({
      contact_name: '', contact_phone: '', contact_email: '',
      room_type_id: '', check_in: todayYmd(), check_out: tomorrowYmd(),
      adults: '2', children: '0', priority: 'normal', source_channel: 'phone', notes: '',
    })
    await load()
  }

  const removeEntry = async (id: string, status: 'cancelled' | 'expired' | 'declined') => {
    setBusy(true)
    const { data, error } = await supabase.rpc('waitlist_remove', {
      p_waitlist_id: id, p_status: status, p_reason: null,
    })
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean }
    if (!result.ok) { toast.error('Erro'); return }
    toast.success('Removido da lista')
    await load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title={tt('nav.waitlist', 'Lista de espera')} />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.waitlist', 'Lista de espera')} />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-6 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Lista de espera</h1>
            <p className="text-sm text-ink-500 mt-1">
              {waiting.length === 0
                ? 'Ninguém na fila — hotel disponível'
                : `${waiting.length} ${waiting.length === 1 ? 'aguardando' : 'aguardando'}`}
            </p>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="cc-btn-primary inline-flex items-center gap-2"
          >
            <Plus size={16} strokeWidth={1.5} />
            Adicionar à fila
          </button>
        </div>

        {/* Tabs */}
        <div className="card-glass p-1 inline-flex gap-1">
          <button
            onClick={() => setTab('waiting')}
            className={cn(
              'px-4 py-1.5 rounded-full text-sm transition',
              tab === 'waiting' ? 'bg-ink-700 text-bone-50 shadow-sm' : 'text-ink-600 hover:bg-bone-100/60',
            )}
          >
            Aguardando · {waiting.length}
          </button>
          <button
            onClick={() => setTab('history')}
            className={cn(
              'px-4 py-1.5 rounded-full text-sm transition',
              tab === 'history' ? 'bg-ink-700 text-bone-50 shadow-sm' : 'text-ink-600 hover:bg-bone-100/60',
            )}
          >
            Histórico · {history.length}
          </button>
        </div>

        {/* Tab body */}
        {tab === 'waiting' && (
          waiting.length === 0 ? (
            <div className="card-glass p-12 text-center">
              <Clock size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
              <p className="font-display text-lg text-ink-600 mb-1">Nada requer você.</p>
              <p className="text-sm text-ink-500">Quando o hotel encher, adicione hóspedes à fila aqui.</p>
            </div>
          ) : (
            <div className="card-glass divide-y divide-cc-border">
              {waiting.map(e => {
                const rt = roomTypes.find(r => r.id === e.room_type_id)
                return (
                  <div key={e.id} className="p-4 flex items-start gap-4 group">
                    <PriorityDot priority={e.priority} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-ink-700">{e.contact_name}</p>
                        {e.priority === 'vip' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                            <Star size={10} strokeWidth={1.5} fill="#f59e0b" />
                            VIP
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
                        <span>
                          {new Date(e.check_in_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                          {' → '}
                          {new Date(e.check_out_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                        </span>
                        <span>{e.adults} adulto{e.adults !== 1 && 's'}{e.children > 0 && ` · ${e.children} criança${e.children !== 1 ? 's' : ''}`}</span>
                        {rt && <span>{rt.name}</span>}
                        <span className="text-ink-400">via {e.source_channel ?? 'direto'}</span>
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
                        <p className="text-[11px] text-ink-500 italic mt-1.5">"{e.notes}"</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition flex-shrink-0">
                      {e.contact_phone && (
                        <a
                          href={whatsappUrl(e.contact_phone, `Olá ${e.contact_name.split(' ')[0]}, abriu vaga aqui no ${currentProperty?.name ?? 'hotel'} pras suas datas. Posso confirmar?`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(ev) => ev.stopPropagation()}
                          className="p-1.5 rounded-full hover:bg-sage-100 text-ink-500 hover:text-sage-700 transition"
                          title="WhatsApp"
                        >
                          <Send size={13} strokeWidth={1.5} />
                        </a>
                      )}
                      <a
                        href={`/manager/reservations?prefill_waitlist=${e.id}`}
                        className="p-1.5 rounded-full hover:bg-clay-100 text-ink-500 hover:text-clay-700 transition"
                        title="Promover (criar reserva)"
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
            <div className="card-glass p-8 text-center text-sm text-ink-500">
              Sem histórico ainda.
            </div>
          ) : (
            <div className="card-glass divide-y divide-cc-border">
              {history.map(e => (
                <div key={e.id} className="p-4 flex items-center gap-4 opacity-70">
                  <StatusBadge status={e.status} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-700">{e.contact_name}</p>
                    <p className="text-[11px] text-ink-500">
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

      {/* Form modal — liquid glass */}
      {showForm && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/30 backdrop-blur-md"
          onClick={() => setShowForm(false)}
        >
          <div
            className="w-full md:max-w-lg md:rounded-[14px] rounded-t-2xl p-6 shadow-xl
                       bg-bone-50/85 backdrop-blur-2xl border border-bone-300/60
                       max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-ink-700">Adicionar à fila</h2>
              <button onClick={() => setShowForm(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-4">
              Hotel cheio? Em vez de perder o lead, registre o interesse aqui. Quando alguém cancelar, você promove o próximo da fila.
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
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost flex-1" disabled={busy}>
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
      <label className="text-[11px] text-ink-600 mb-1 block">{label}</label>
      {children}
    </div>
  )
}

function PriorityDot({ priority }: { priority: WaitlistEntry['priority'] }) {
  const cfg = {
    vip: { color: 'bg-amber-400', label: 'VIP' },
    high: { color: 'bg-clay-400', label: 'Alta' },
    normal: { color: 'bg-sage-400', label: 'Normal' },
    low: { color: 'bg-ink-300', label: 'Baixa' },
  }[priority]
  return (
    <div className="flex flex-col items-center gap-1 mt-1.5 flex-shrink-0" title={cfg.label}>
      <span className={cn('w-2 h-2 rounded-full', cfg.color)} />
    </div>
  )
}

function StatusBadge({ status }: { status: WaitlistEntry['status'] }) {
  const cfg = {
    waiting: { label: 'Aguardando', cls: 'bg-status-attention-soft text-status-attention-text' },
    promoted: { label: 'Promovido', cls: 'bg-sage-100 text-sage-800' },
    expired: { label: 'Expirado', cls: 'bg-bone-100 text-ink-500' },
    declined: { label: 'Recusou', cls: 'bg-bone-100 text-ink-500' },
    cancelled: { label: 'Cancelado', cls: 'bg-status-alert-soft text-status-alert-text' },
  }[status]
  return (
    <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium flex-shrink-0', cfg.cls)}>
      {cfg.label}
    </span>
  )
}
