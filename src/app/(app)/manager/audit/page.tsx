'use client'

/**
 * Audit log — quem fez o quê, quando.
 *
 * Consome RPC audit_log_search com filtros: tipo de evento, entidade,
 * usuário, período. Mostra timeline cronológica.
 *
 * Padrão DOMUS: glass-canvas + card-glass, SEM Totvs.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  History, Search, Filter, X, User as UserIcon,
  Calendar, ChevronDown, ChevronUp,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type EventRow = {
  id: string
  event_type: string
  source_service: string
  actor_id: string | null
  actor_name: string | null
  actor_role: string | null
  entity_type: string
  entity_id: string
  payload: Record<string, unknown>
  created_at: string
}

const EVENT_LABELS: Record<string, { label: string; tone: 'sage' | 'clay' | 'alert' | 'attention' | 'neutral' }> = {
  'reservation.created':        { label: 'Reserva criada',           tone: 'sage' },
  'reservation.confirmed':      { label: 'Reserva confirmada',       tone: 'sage' },
  'reservation.checked_in':     { label: 'Check-in',                 tone: 'sage' },
  'reservation.checked_out':    { label: 'Check-out',                tone: 'sage' },
  'reservation.cancelled':      { label: 'Reserva cancelada',        tone: 'alert' },
  'reservation.no_show':        { label: 'No-show',                  tone: 'alert' },
  'reservation.reverted':       { label: 'Reserva reativada',        tone: 'clay' },
  'reservation.updated':        { label: 'Reserva editada',          tone: 'attention' },
  'room.assigned':              { label: 'Quarto atribuído',         tone: 'sage' },
  'room.status_changed':        { label: 'Status do quarto',         tone: 'neutral' },
  'room.blocked':               { label: 'Quarto bloqueado',         tone: 'alert' },
  'room.unblocked':             { label: 'Quarto liberado',          tone: 'sage' },
  'room.bulk_moved':            { label: 'Mudança em lote',          tone: 'clay' },
  'folio.opened':               { label: 'Folio aberto',             tone: 'neutral' },
  'folio.charge_posted':        { label: 'Lançamento',               tone: 'neutral' },
  'folio.payment_posted':       { label: 'Pagamento',                tone: 'sage' },
  'folio.split':                { label: 'Folio dividido',           tone: 'clay' },
  'folio.item_voided':          { label: 'Lançamento estornado',     tone: 'alert' },
  'folio.item_transferred':     { label: 'Lançamento transferido',   tone: 'clay' },
  'folio.proforma_sent':        { label: 'Pré-fatura enviada',       tone: 'neutral' },
  'fiscal.invoice_cancelled':   { label: 'NF cancelada',             tone: 'alert' },
  'cash.closed':                { label: 'Caixa fechado',            tone: 'sage' },
  'night_audit.closed':         { label: 'Night audit',              tone: 'sage' },
  'waitlist.added':             { label: 'Adicionado à fila',        tone: 'attention' },
  'waitlist.promoted':          { label: 'Promovido da fila',        tone: 'sage' },
  'waitlist.removed':           { label: 'Removido da fila',         tone: 'neutral' },
  'chat.message_sent':          { label: 'Mensagem',                 tone: 'neutral' },
  'guest.registered':           { label: 'Hóspede cadastrado',       tone: 'sage' },
  'guest.fnrh_submitted':       { label: 'FNRH enviado',             tone: 'sage' },
}

function eventLabel(t: string): string {
  return EVENT_LABELS[t]?.label ?? t
}
function eventTone(t: string): string {
  const tone = EVENT_LABELS[t]?.tone ?? 'neutral'
  return {
    sage: 'bg-sage-100 text-sage-800 border-sage-300',
    clay: 'bg-clay-50 text-clay-700 border-clay-200',
    alert: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
    attention: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
    neutral: 'bg-bone-100 text-ink-600 border-bone-300',
  }[tone]
}

export default function AuditPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(false)
  const [events, setEvents] = useState<EventRow[]>([])
  const [staff, setStaff] = useState<Array<{ id: string; full_name: string | null }>>([])
  const [showFilters, setShowFilters] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const [filters, setFilters] = useState({
    event_type: '',
    entity_type: '',
    entity_id: '',
    actor_id: '',
    from_date: '',
    to_date: '',
  })

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const { data, error } = await supabase.rpc('audit_log_search', {
      p_property_id: propertyId,
      p_event_type: filters.event_type || null,
      p_entity_type: filters.entity_type || null,
      p_entity_id: filters.entity_id.trim() || null,
      p_actor_id: filters.actor_id || null,
      p_from_date: filters.from_date ? new Date(filters.from_date).toISOString() : null,
      p_to_date: filters.to_date ? new Date(filters.to_date + 'T23:59:59').toISOString() : null,
      p_limit: 200,
    })
    if (error) { toast.error(error.message); setLoading(false); return }
    const result = data as { ok: boolean; events: EventRow[] }
    setEvents(result.ok ? result.events : [])
    setLoading(false)
  }, [propertyId, authLoading, currentUser, filters])

  useEffect(() => { load() }, [load])

  // Carrega staff pra filtro de actor
  useEffect(() => {
    if (!propertyId) return
    supabase.from('profiles').select('id, full_name')
      .eq('property_id', propertyId).eq('active', true)
      .order('full_name')
      .then(({ data }) => setStaff(data ?? []))
  }, [propertyId])

  const eventTypes = useMemo(() => {
    return Array.from(new Set(events.map(e => e.event_type))).sort()
  }, [events])

  const entityTypes = useMemo(() => {
    return Array.from(new Set(events.map(e => e.entity_type))).sort()
  }, [events])

  const grouped = useMemo(() => {
    const m = new Map<string, EventRow[]>()
    events.forEach(e => {
      const day = new Date(e.created_at).toISOString().slice(0, 10)
      const arr = m.get(day) ?? []
      arr.push(e)
      m.set(day, arr)
    })
    return Array.from(m.entries()).sort((a, b) => b[0].localeCompare(a[0]))
  }, [events])

  const clearFilters = () => {
    setFilters({
      event_type: '', entity_type: '', entity_id: '',
      actor_id: '', from_date: '', to_date: '',
    })
  }

  const hasFilters = Object.values(filters).some(v => v !== '')

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Auditoria" />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Auditoria</h1>
            <p className="text-sm text-ink-500 mt-1">
              Histórico imutável · {events.length} {events.length === 1 ? 'evento' : 'eventos'}
            </p>
          </div>
          <button
            onClick={() => setShowFilters(s => !s)}
            className={cn(
              'inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm transition',
              showFilters || hasFilters
                ? 'bg-sage-700 text-bone-50'
                : 'bg-bone-100/60 text-ink-700 border border-bone-300/60 hover:bg-bone-100',
            )}
          >
            <Filter size={14} strokeWidth={1.5} />
            Filtros{hasFilters && ' ativos'}
          </button>
        </div>

        {showFilters && (
          <div className="card-glass p-5 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Tipo de evento</label>
                <select
                  value={filters.event_type}
                  onChange={(e) => setFilters(p => ({ ...p, event_type: e.target.value }))}
                  className="input"
                >
                  <option value="">— todos —</option>
                  {Object.keys(EVENT_LABELS).map(et => (
                    <option key={et} value={et}>{eventLabel(et)}</option>
                  ))}
                  {eventTypes.filter(et => !EVENT_LABELS[et]).map(et => (
                    <option key={et} value={et}>{et}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Entidade</label>
                <select
                  value={filters.entity_type}
                  onChange={(e) => setFilters(p => ({ ...p, entity_type: e.target.value }))}
                  className="input"
                >
                  <option value="">— todas —</option>
                  {entityTypes.map(et => <option key={et} value={et}>{et}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Usuário</label>
                <select
                  value={filters.actor_id}
                  onChange={(e) => setFilters(p => ({ ...p, actor_id: e.target.value }))}
                  className="input"
                >
                  <option value="">— todos —</option>
                  {staff.map(s => (
                    <option key={s.id} value={s.id}>{s.full_name ?? s.id}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">ID da entidade</label>
                <input
                  value={filters.entity_id}
                  onChange={(e) => setFilters(p => ({ ...p, entity_id: e.target.value }))}
                  placeholder="ex: res-008, fi-..."
                  className="input"
                />
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">De</label>
                <input
                  type="date"
                  value={filters.from_date}
                  onChange={(e) => setFilters(p => ({ ...p, from_date: e.target.value }))}
                  className="input"
                />
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Até</label>
                <input
                  type="date"
                  value={filters.to_date}
                  onChange={(e) => setFilters(p => ({ ...p, to_date: e.target.value }))}
                  className="input"
                />
              </div>
            </div>
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="text-xs text-ink-500 hover:text-ink-700 inline-flex items-center gap-1"
              >
                <X size={11} strokeWidth={1.5} />
                Limpar filtros
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">
            Carregando…
          </div>
        ) : events.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <History size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
            <p className="font-display text-lg text-ink-600 mb-1">Nada por aqui ainda.</p>
            <p className="text-sm text-ink-500">Eventos aparecem conforme o sistema é usado.</p>
          </div>
        ) : (
          <div className="space-y-6">
            {grouped.map(([day, dayEvents]) => (
              <div key={day}>
                <div className="flex items-center gap-3 mb-2">
                  <Calendar size={13} strokeWidth={1.5} className="text-ink-400" />
                  <span className="text-xs uppercase tracking-wider text-cc-text-muted font-mono">
                    {new Date(day + 'T00:00:00').toLocaleDateString('pt-BR', {
                      weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
                    })}
                  </span>
                  <div className="flex-1 h-px bg-bone-200" />
                  <span className="text-[10px] text-ink-400">{dayEvents.length}</span>
                </div>
                <div className="card-glass divide-y divide-cc-border">
                  {dayEvents.map(e => {
                    const expanded = expandedId === e.id
                    return (
                      <div
                        key={e.id}
                        className="p-3 hover:bg-bone-100/40 transition cursor-pointer"
                        onClick={() => setExpandedId(expanded ? null : e.id)}
                      >
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="text-[10px] font-mono text-ink-400 w-12 flex-shrink-0">
                            {new Date(e.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span className={cn('text-[10px] px-2 py-0.5 rounded-full border font-medium', eventTone(e.event_type))}>
                            {eventLabel(e.event_type)}
                          </span>
                          <span className="text-xs text-ink-600 inline-flex items-center gap-1">
                            <UserIcon size={11} strokeWidth={1.5} className="text-ink-400" />
                            {e.actor_name ?? <em className="text-ink-400">sistema</em>}
                          </span>
                          <span className="text-[11px] font-mono text-ink-400">
                            {e.entity_type}/{e.entity_id}
                          </span>
                          <span className="ml-auto">
                            {expanded
                              ? <ChevronUp size={13} strokeWidth={1.5} className="text-ink-400" />
                              : <ChevronDown size={13} strokeWidth={1.5} className="text-ink-400" />}
                          </span>
                        </div>
                        {expanded && (
                          <div className="mt-2.5 pl-15 ml-15 pl-[3.5rem]">
                            <pre className="text-[11px] text-ink-600 bg-bone-50/50 border border-bone-300/40 rounded-[8px] p-3 overflow-x-auto max-w-full">
{JSON.stringify(e.payload, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
