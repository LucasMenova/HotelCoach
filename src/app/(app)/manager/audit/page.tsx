'use client'

/**
 * Audit log — quem fez o quê, quando.
 *
 * Consome RPC audit_log_search com filtros: tipo de evento, entidade,
 * usuário, período. UX repensado:
 *   · KPIs topo (total · hoje · críticos · humano vs sistema)
 *   · Search por texto (entity_id, payload)
 *   · Chips de categoria (reservation/folio/room/financial)
 *   · Timeline visual com linha vertical conectando eventos
 *   · Cards com ícone+cor por severidade
 *   · Payload humanizado em vez de JSON crú
 *
 * Sprint 14 polish · DOMUS pattern
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  History, Search, Filter, X, User as UserIcon,
  Calendar, ChevronDown, ChevronUp,
  BedDouble, Receipt, Users, Wrench, Tag, FileText, AlertCircle,
  ArrowRightLeft, Settings, Bot, MessageSquare, Bot as Sparkles2,
  CalendarDays, Activity, ShieldAlert,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type EventRow = {
  id: string
  event_type: string
  source_service: string | null
  actor_id: string | null
  actor_name: string | null
  actor_role: string | null
  entity_type: string
  entity_id: string
  entity_label: string | null  // Sprint 14 polish — humanizado via JOIN
  payload: Record<string, unknown>
  created_at: string
}

type EventTone = 'sage' | 'clay' | 'alert' | 'attention' | 'neutral'
type EventCategory = 'reservation' | 'folio' | 'room' | 'fiscal' | 'cash' | 'guest' | 'other'

type EventConfig = {
  label: string
  tone: EventTone
  category: EventCategory
  icon: typeof BedDouble
}

const EVENT_CONFIG: Record<string, EventConfig> = {
  // Reservation
  'reservation.created':        { label: 'Reserva criada',           tone: 'sage',      category: 'reservation', icon: BedDouble },
  'reservation.confirmed':      { label: 'Reserva confirmada',       tone: 'sage',      category: 'reservation', icon: BedDouble },
  'reservation.checked_in':     { label: 'Check-in',                 tone: 'sage',      category: 'reservation', icon: BedDouble },
  'reservation.checked_out':    { label: 'Check-out',                tone: 'sage',      category: 'reservation', icon: BedDouble },
  'reservation.cancelled':      { label: 'Reserva cancelada',        tone: 'alert',     category: 'reservation', icon: BedDouble },
  'reservation.no_show':        { label: 'No-show',                  tone: 'alert',     category: 'reservation', icon: AlertCircle },
  'reservation.reverted':       { label: 'Reserva reativada',        tone: 'clay',      category: 'reservation', icon: ArrowRightLeft },
  'reservation.updated':        { label: 'Reserva editada',          tone: 'attention', category: 'reservation', icon: BedDouble },
  'reservation.promo_applied':  { label: 'Código promo aplicado',    tone: 'sage',      category: 'reservation', icon: Tag },
  'reservation.promo_removed':  { label: 'Código promo removido',    tone: 'attention', category: 'reservation', icon: Tag },
  'reservation.package_applied':{ label: 'Pacote aplicado',          tone: 'sage',      category: 'reservation', icon: Tag },
  // Room
  'room.assigned':              { label: 'Quarto atribuído',         tone: 'sage',      category: 'room', icon: BedDouble },
  'room.status_changed':        { label: 'Status do quarto',         tone: 'neutral',   category: 'room', icon: Settings },
  'room.blocked':               { label: 'Quarto bloqueado',         tone: 'alert',     category: 'room', icon: ShieldAlert },
  'room.unblocked':             { label: 'Quarto liberado',          tone: 'sage',      category: 'room', icon: BedDouble },
  'room.bulk_moved':            { label: 'Mudança em lote',          tone: 'clay',      category: 'room', icon: ArrowRightLeft },
  'room.housekeeping_updated':  { label: 'Status governança',        tone: 'neutral',   category: 'room', icon: Sparkles2 },
  // Folio
  'folio.opened':               { label: 'Folio aberto',             tone: 'neutral',   category: 'folio', icon: Receipt },
  'folio.charge_posted':        { label: 'Lançamento',               tone: 'neutral',   category: 'folio', icon: Receipt },
  'folio.payment_posted':       { label: 'Pagamento',                tone: 'sage',      category: 'folio', icon: Receipt },
  'folio.split':                { label: 'Folio dividido',           tone: 'clay',      category: 'folio', icon: ArrowRightLeft },
  'folio.item_voided':          { label: 'Lançamento estornado',     tone: 'alert',     category: 'folio', icon: X },
  'folio.voided':               { label: 'Folio estornado',          tone: 'alert',     category: 'folio', icon: X },
  'folio.item_transferred':     { label: 'Lançamento transferido',   tone: 'clay',      category: 'folio', icon: ArrowRightLeft },
  'folio.proforma_sent':        { label: 'Pré-fatura enviada',       tone: 'neutral',   category: 'folio', icon: FileText },
  'folio.closed':               { label: 'Folio fechado',            tone: 'sage',      category: 'folio', icon: Receipt },
  // Fiscal
  'fiscal.invoice_cancelled':   { label: 'NF cancelada',             tone: 'alert',     category: 'fiscal', icon: FileText },
  'fiscal.invoice_issued':      { label: 'NF emitida',               tone: 'sage',      category: 'fiscal', icon: FileText },
  // Cash
  'cash.opened':                { label: 'Caixa aberto',             tone: 'sage',      category: 'cash', icon: Receipt },
  'cash.closed':                { label: 'Caixa fechado',            tone: 'sage',      category: 'cash', icon: Receipt },
  // Night audit
  'night_audit.closed':         { label: 'Night audit fechado',      tone: 'sage',      category: 'other', icon: Activity },
  // Waitlist
  'waitlist.added':             { label: 'Adicionado à fila',        tone: 'attention', category: 'reservation', icon: Users },
  'waitlist.promoted':          { label: 'Promovido da fila',        tone: 'sage',      category: 'reservation', icon: Users },
  'waitlist.removed':           { label: 'Removido da fila',         tone: 'neutral',   category: 'reservation', icon: Users },
  // Group blocks
  'group_block.created':        { label: 'Bloco de grupo criado',    tone: 'sage',      category: 'reservation', icon: Users },
  'group_block.confirmed':      { label: 'Bloco confirmado',         tone: 'sage',      category: 'reservation', icon: Users },
  'group_block.cancelled':      { label: 'Bloco cancelado',          tone: 'alert',     category: 'reservation', icon: Users },
  // Corporate
  'corporate_invoice.generated':{ label: 'Fatura corporate gerada',  tone: 'sage',      category: 'fiscal', icon: FileText },
  'corporate_invoice.paid':     { label: 'Fatura corporate paga',    tone: 'sage',      category: 'fiscal', icon: FileText },
  // Housekeeping
  'housekeeping.assigned':      { label: 'Tarefa atribuída',         tone: 'neutral',   category: 'room', icon: Sparkles2 },
  'housekeeping.started':       { label: 'Tarefa iniciada',          tone: 'attention', category: 'room', icon: Sparkles2 },
  'housekeeping.completed':     { label: 'Tarefa concluída',         tone: 'sage',      category: 'room', icon: Sparkles2 },
  // Lost & found
  'lost_found.claimed':         { label: 'Objeto devolvido',         tone: 'sage',      category: 'guest', icon: Users },
  'lost_found.disposed':        { label: 'Objeto descartado',        tone: 'neutral',   category: 'guest', icon: X },
  // Laundry
  'laundry.status_changed':     { label: 'Lavanderia',               tone: 'neutral',   category: 'room', icon: Sparkles2 },
  // Chat / Guest
  'chat.message_sent':          { label: 'Mensagem',                 tone: 'neutral',   category: 'guest', icon: MessageSquare },
  'guest.registered':           { label: 'Hóspede cadastrado',       tone: 'sage',      category: 'guest', icon: Users },
  'guest.fnrh_submitted':       { label: 'FNRH enviado',             tone: 'sage',      category: 'guest', icon: Users },
}

const CATEGORY_LABELS: Record<EventCategory, { label: string; icon: typeof BedDouble }> = {
  reservation: { label: 'Reservas',  icon: BedDouble },
  folio:       { label: 'Folio',     icon: Receipt },
  room:        { label: 'Quartos',   icon: Settings },
  fiscal:      { label: 'Fiscal',    icon: FileText },
  cash:        { label: 'Caixa',     icon: Receipt },
  guest:       { label: 'Hóspedes',  icon: Users },
  other:       { label: 'Outros',    icon: Activity },
}

const TONE_CLASSES: Record<EventTone, { pill: string; dot: string; ring: string; iconBg: string }> = {
  sage:      { pill: 'bg-sage-100 text-sage-700',                          dot: 'bg-sage-500',           ring: 'ring-sage-300/50',  iconBg: 'bg-sage-100 text-sage-700' },
  clay:      { pill: 'bg-clay-100 text-clay-600',                          dot: 'bg-clay-400',           ring: 'ring-clay-300/50',  iconBg: 'bg-clay-100 text-clay-600' },
  alert:     { pill: 'bg-status-alert/10 text-status-alert',               dot: 'bg-status-alert',       ring: 'ring-status-alert/30', iconBg: 'bg-status-alert/10 text-status-alert' },
  attention: { pill: 'bg-status-attention/10 text-status-attention',       dot: 'bg-status-attention',   ring: 'ring-status-attention/30', iconBg: 'bg-status-attention/10 text-status-attention' },
  neutral:   { pill: 'bg-bone-200 text-ink-600',                           dot: 'bg-ink-300',            ring: 'ring-ink-300/30',    iconBg: 'bg-bone-200 text-ink-500' },
}

function eventConfig(t: string): EventConfig {
  return EVENT_CONFIG[t] ?? { label: t, tone: 'neutral', category: 'other', icon: Activity }
}

// Humaniza o payload — em vez de JSON crú, mostra key→value formatado
function formatPayload(payload: Record<string, unknown>): { key: string; value: string }[] {
  if (!payload || typeof payload !== 'object') return []
  const KEY_LABELS: Record<string, string> = {
    reason: 'Motivo',
    code: 'Código',
    name: 'Nome',
    discount: 'Desconto',
    new_total: 'Novo total',
    promo_code: 'Código promo',
    package_code: 'Pacote',
    reservation_id: 'Reserva',
    room_id: 'Quarto',
    new_status: 'Novo status',
    actor_id: 'Por',
    amount: 'Valor',
    invoice_number: 'NF nº',
    total_amount: 'Total',
    reservations_count: 'Nº reservas',
    rows_affected: 'Linhas afetadas',
    method: 'Método',
    status: 'Status',
    pickup: 'Pickup',
    actual_minutes: 'Minutos reais',
    estimated_minutes: 'Minutos previstos',
    staff_id: 'Atribuído pra',
    rooms_count: 'Quartos',
    nights: 'Noites',
    days: 'Dias',
    new_paid: 'Pago acumulado',
    promo_name: 'Nome do cupom',
    package_name: 'Nome do pacote',
    restored_amount: 'Valor restaurado',
    new_balance: 'Novo saldo',
    fee_amount: 'Multa',
    fee_pct: 'Multa %',
    fee_kind: 'Tipo de multa',
    cancellation_reason: 'Motivo cancelamento',
  }

  // Status human map
  const STATUS_LABELS: Record<string, string> = {
    pending: 'Pendente',
    in_progress: 'Em progresso',
    completed: 'Concluído',
    cancelled: 'Cancelado',
    confirmed: 'Confirmado',
    paid: 'Pago',
    queued: 'Em fila',
    collected: 'Coletado',
    washing: 'Lavando',
    drying: 'Secando',
    folded: 'Dobrado',
    delivered: 'Entregue',
    no_show: 'No-show',
    free: 'Grátis',
    late_cancel: 'Cancelamento tardio',
    found: 'Encontrado',
    claimed: 'Devolvido',
    donated: 'Doado',
    disposed: 'Descartado',
    shipped: 'Enviado',
  }

  const HIDE_KEYS = new Set(['actorId', 'actor_id'])
  // Esconder IDs crús que viram label entity (pra não duplicar info)
  const ID_KEYS_TO_HIDE = new Set(['reservation_id', 'room_id', 'folio_id', 'guest_id'])

  return Object.entries(payload)
    .filter(([k, v]) => {
      if (HIDE_KEYS.has(k)) return false
      // Esconde IDs crús que parecem códigos do banco (>20 chars, com underscores)
      if (ID_KEYS_TO_HIDE.has(k) && typeof v === 'string' && v.length > 20 && v.includes('_')) {
        return false
      }
      return true
    })
    .map(([k, v]) => {
      let displayValue: string
      if (v === null || v === undefined) displayValue = '—'
      else if (typeof v === 'number') {
        if (k.includes('amount') || k.includes('total') || k.includes('discount') || k.includes('value') || k === 'multa' || k === 'fee' || k === 'restored') {
          displayValue = `R$ ${v.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}`
        } else if (k.includes('pct')) {
          displayValue = `${v}%`
        } else if (k.includes('minutes')) {
          displayValue = `${v} min`
        } else {
          displayValue = v.toLocaleString(getBcpLocaleNow())
        }
      }
      else if (typeof v === 'string') {
        displayValue = STATUS_LABELS[v] ?? v
      }
      else if (typeof v === 'boolean') displayValue = v ? 'Sim' : 'Não'
      else displayValue = JSON.stringify(v)
      return { key: KEY_LABELS[k] ?? k.replace(/_/g, ' '), value: displayValue }
    })
}

export default function AuditPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(false)
  const [events, setEvents] = useState<EventRow[]>([])
  const [staff, setStaff] = useState<Array<{ id: string; name: string | null }>>([])
  const [showFilters, setShowFilters] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | EventCategory>('all')

  const [filters, setFilters] = useState({
    event_type: '',
    entity_type: '',
    entity_id: '',
    actor_id: '',
    from_date: '',
    to_date: '',
  })

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const { data, error } = await supabase.rpc('audit_log_search_enriched', {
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
  }, [propertyId, filters])

  usePageBootstrap(load, setLoading)

  // Carrega staff pra filtro de usuário
  useEffect(() => {
    if (!propertyId) return
    void (async () => {
      const { data } = await supabase.from('profiles').select('id, name').eq('property_id', propertyId).order('name')
      setStaff((data as Array<{ id: string; name: string | null }>) ?? [])
    })()
  }, [propertyId])

  // Filtra client-side por search + category
  const filtered = useMemo(() => {
    return events.filter(e => {
      if (categoryFilter !== 'all' && eventConfig(e.event_type).category !== categoryFilter) return false
      if (search) {
        const q = search.toLowerCase()
        const matches =
          e.entity_id.toLowerCase().includes(q) ||
          e.entity_type.toLowerCase().includes(q) ||
          (e.actor_name ?? '').toLowerCase().includes(q) ||
          eventConfig(e.event_type).label.toLowerCase().includes(q) ||
          JSON.stringify(e.payload).toLowerCase().includes(q)
        if (!matches) return false
      }
      return true
    })
  }, [events, search, categoryFilter])

  // KPIs
  const kpis = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    const todayEvents = events.filter(e => e.created_at.slice(0, 10) === today)
    const criticalEvents = events.filter(e => {
      const tone = eventConfig(e.event_type).tone
      return tone === 'alert'
    })
    const humanEvents = events.filter(e => e.actor_id !== null)
    return {
      total: events.length,
      today: todayEvents.length,
      critical: criticalEvents.length,
      human: humanEvents.length,
      system: events.length - humanEvents.length,
    }
  }, [events])

  // Conta por categoria pra chips
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: events.length }
    events.forEach(e => {
      const cat = eventConfig(e.event_type).category
      counts[cat] = (counts[cat] ?? 0) + 1
    })
    return counts
  }, [events])

  // Agrupado por dia
  const grouped = useMemo(() => {
    const map = new Map<string, EventRow[]>()
    filtered.forEach(e => {
      const day = e.created_at.slice(0, 10)
      if (!map.has(day)) map.set(day, [])
      map.get(day)!.push(e)
    })
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]))
  }, [filtered])

  const eventTypes = useMemo(() => Array.from(new Set(events.map(e => e.event_type))).sort(), [events])
  const entityTypes = useMemo(() => Array.from(new Set(events.map(e => e.entity_type))).sort(), [events])

  const clearFilters = () => {
    setFilters({ event_type: '', entity_type: '', entity_id: '', actor_id: '', from_date: '', to_date: '' })
    setSearch('')
    setCategoryFilter('all')
  }

  const hasFilters = Object.values(filters).some(v => v !== '') || search !== '' || categoryFilter !== 'all'

  return (
    <div className="page-enter">
      <Header title={tt('nav.audit', 'Auditoria')} />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-8 space-y-6">

        {/* Header */}
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">Registro imutável · trilha de auditoria</p>
            <h1 className="font-display text-[34px] md:text-[44px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">Auditoria</h1>
            <p className="text-sm text-ink-400 mt-2">
              <span className="font-mono tabular-nums">{events.length}</span> {events.length === 1 ? 'evento' : 'eventos'}
              {hasFilters && filtered.length !== events.length && (
                <span className="text-ink-300 ml-1">· <span className="font-mono tabular-nums">{filtered.length}</span> no filtro</span>
              )}
            </p>
          </div>
          <button
            onClick={() => setShowFilters(s => !s)}
            aria-expanded={showFilters}
            className={cn(showFilters ? 'cc-btn-secondary !border-sage-300 text-sage-700' : 'cc-btn-secondary')}
          >
            <Filter size={14} strokeWidth={1.5} />
            Filtros avançados
            {showFilters ? <ChevronUp size={13} strokeWidth={1.5} /> : <ChevronDown size={13} strokeWidth={1.5} />}
          </button>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiCard
            icon={<History size={14} strokeWidth={1.5} />}
            label="Hoje"
            value={kpis.today}
            tone="ink"
          />
          <KpiCard
            icon={<AlertCircle size={14} strokeWidth={1.5} />}
            label="Críticos"
            value={kpis.critical}
            tone={kpis.critical > 0 ? 'alert' : 'neutral'}
          />
          <KpiCard
            icon={<UserIcon size={14} strokeWidth={1.5} />}
            label="Por pessoas"
            value={kpis.human}
            tone="sage"
          />
          <KpiCard
            icon={<Bot size={14} strokeWidth={1.5} />}
            label="Pelo sistema"
            value={kpis.system}
            tone="neutral"
          />
        </div>

        {/* Search + chips */}
        <div className="glass rounded-[20px] p-3 md:p-4 space-y-3">
          {/* Search */}
          <div className="flex items-center gap-2.5 rounded-full bg-bone-100 px-4 py-2">
            <Search size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
            <input
              placeholder="Buscar por código, tipo, ator ou conteúdo do evento…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-transparent border-0 p-0 text-sm text-ink-700 placeholder:text-ink-300 focus:outline-none focus:ring-0"
            />
            {search && (
              <button onClick={() => setSearch('')} className="text-ink-400 hover:text-ink-700 transition-colors" aria-label="Limpar busca">
                <X size={14} strokeWidth={1.5} />
              </button>
            )}
          </div>
          {/* Category chips */}
          <div className="flex gap-1.5 flex-wrap">
            <CategoryChip
              active={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              label="Todos"
              count={categoryCounts.all ?? 0}
            />
            {(['reservation', 'folio', 'room', 'fiscal', 'cash', 'guest', 'other'] as EventCategory[]).map(cat => {
              const cfg = CATEGORY_LABELS[cat]
              const Icon = cfg.icon
              const count = categoryCounts[cat] ?? 0
              if (count === 0) return null
              return (
                <CategoryChip
                  key={cat}
                  active={categoryFilter === cat}
                  onClick={() => setCategoryFilter(cat)}
                  label={cfg.label}
                  count={count}
                  icon={<Icon size={11} strokeWidth={1.5} />}
                />
              )
            })}
          </div>
          {hasFilters && (
            <button
              onClick={clearFilters}
              className="cc-btn-ghost !px-3 !py-1 !text-xs"
            >
              <X size={11} strokeWidth={1.5} />
              Limpar filtros
            </button>
          )}
        </div>

        {/* Filtros avançados */}
        {showFilters && (
          <div className="glass-strong rounded-[20px] p-5 space-y-3 animate-slide-up">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="cc-label">Tipo de evento específico</label>
                <select
                  value={filters.event_type}
                  onChange={(e) => setFilters(p => ({ ...p, event_type: e.target.value }))}
                  className="input"
                >
                  <option value="">— todos —</option>
                  {Object.keys(EVENT_CONFIG).map(et => (
                    <option key={et} value={et}>{eventConfig(et).label}</option>
                  ))}
                  {eventTypes.filter(et => !EVENT_CONFIG[et]).map(et => (
                    <option key={et} value={et}>{et}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="cc-label">Entidade</label>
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
                <label className="cc-label">Usuário</label>
                <select
                  value={filters.actor_id}
                  onChange={(e) => setFilters(p => ({ ...p, actor_id: e.target.value }))}
                  className="input"
                >
                  <option value="">— todos —</option>
                  {staff.map(s => (
                    <option key={s.id} value={s.id}>{s.name ?? s.id}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="cc-label">ID da entidade</label>
                <input
                  value={filters.entity_id}
                  onChange={(e) => setFilters(p => ({ ...p, entity_id: e.target.value }))}
                  placeholder="ex: res-008, fi-..."
                  className="input"
                />
              </div>
              <div>
                <label className="cc-label">De</label>
                <input
                  type="date"
                  value={filters.from_date}
                  onChange={(e) => setFilters(p => ({ ...p, from_date: e.target.value }))}
                  className="input"
                />
              </div>
              <div>
                <label className="cc-label">Até</label>
                <input
                  type="date"
                  value={filters.to_date}
                  onChange={(e) => setFilters(p => ({ ...p, to_date: e.target.value }))}
                  className="input"
                />
              </div>
            </div>
          </div>
        )}

        {/* Lista timeline */}
        {loading ? (
          <div className="space-y-2" aria-busy="true">
            <div className="h-8 w-48 rounded-full skeleton-shimmer" />
            {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-16 rounded-[20px] skeleton-shimmer ml-6" />)}
            <p className="mono-label text-center pt-2">{t('common.loading')}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<History size={28} strokeWidth={1.5} />}
              title={hasFilters ? 'Nenhum evento nos filtros.' : 'Nada por aqui ainda.'}
              description={hasFilters ? 'Ajuste a busca ou limpe os filtros.' : 'Eventos aparecem conforme o sistema é usado.'}
            />
          </div>
        ) : (
          <div className="space-y-6">
            {grouped.map(([day, dayEvents]) => {
              const dayDate = new Date(day + 'T00:00:00')
              const isToday = day === new Date().toISOString().slice(0, 10)
              return (
                <div key={day}>
                  {/* Cabeçalho do dia */}
                  <div className="glass-subtle !rounded-full flex items-center gap-3 mb-3 sticky top-2 z-10 py-1.5 pl-1.5 pr-4">
                    <div className="inline-flex items-center gap-2 bg-ink-700 text-bone-50 dark:bg-bone-100/10 px-3 py-1 rounded-full text-xs font-medium">
                      <CalendarDays size={11} strokeWidth={1.5} />
                      {dayDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                      {isToday && <span className="text-bone-50/70">· hoje</span>}
                    </div>
                    <span className="mono-label">
                      {dayDate.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long' })}
                    </span>
                    <div className="flex-1 cc-rule" />
                    <span className="font-mono text-[11px] text-ink-400 tabular-nums">
                      {dayEvents.length} {dayEvents.length === 1 ? 'evento' : 'eventos'}
                    </span>
                  </div>

                  {/* Timeline */}
                  <div className="relative pl-6">
                    {/* Linha vertical da timeline */}
                    <div className="absolute left-[11px] top-2 bottom-2 w-px bg-gradient-to-b from-sage-300/70 via-ink-300/25 to-transparent" />

                    <div className="space-y-2">
                      {dayEvents.map((e) => {
                        const cfg = eventConfig(e.event_type)
                        const tone = TONE_CLASSES[cfg.tone]
                        const Icon = cfg.icon
                        const expanded = expandedId === e.id
                        const isHuman = e.actor_id !== null
                        const payloadEntries = formatPayload(e.payload)

                        return (
                          <div key={e.id} className="relative">
                            {/* Dot na timeline */}
                            <div className={cn(
                              'absolute -left-[18px] top-4 w-2.5 h-2.5 rounded-full ring-[3px] ring-[color:var(--color-canvas)]',
                              tone.dot,
                            )} />

                            <div
                              className={cn(
                                'card-glass cursor-pointer',
                                expanded && 'ring-1',
                                expanded && tone.ring,
                              )}
                              onClick={() => setExpandedId(expanded ? null : e.id)}
                              role="button"
                              tabIndex={0}
                              aria-expanded={expanded}
                              onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setExpandedId(expanded ? null : e.id) } }}
                            >
                              <div className="p-3 flex items-center gap-3 flex-wrap">
                                {/* Time */}
                                <span className="text-[11px] font-mono tabular-nums text-ink-400 w-12 shrink-0">
                                  {new Date(e.created_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                                </span>

                                {/* Icon */}
                                <div className={cn(
                                  'w-8 h-8 rounded-full flex items-center justify-center shrink-0',
                                  tone.iconBg,
                                )}>
                                  <Icon size={14} strokeWidth={1.5} />
                                </div>

                                {/* Pill + actor + entity humanizado */}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap mb-0.5">
                                    <span className={cn('text-[11px] px-2 py-0.5 rounded-full font-medium', tone.pill)}>
                                      {cfg.label}
                                    </span>
                                    <span className="text-[11px] text-ink-400 inline-flex items-center gap-1">
                                      {isHuman ? (
                                        <>
                                          <UserIcon size={10} strokeWidth={1.5} />
                                          {e.actor_name ?? 'equipe'}
                                        </>
                                      ) : (
                                        <>
                                          <Bot size={10} strokeWidth={1.5} className="text-ink-400" />
                                          <span className="italic text-ink-400">automático</span>
                                        </>
                                      )}
                                    </span>
                                  </div>
                                  {/* Mostra label humanizado, não ID crú */}
                                  <div className="text-[13px] text-ink-700 truncate">
                                    {e.entity_label ?? `${e.entity_type} · ${e.entity_id.slice(0, 8)}`}
                                  </div>
                                </div>

                                {/* Expand icon */}
                                {payloadEntries.length > 0 && (
                                  <ChevronDown
                                    size={14}
                                    strokeWidth={1.5}
                                    className={cn('shrink-0 text-ink-400 transition-transform duration-mh-base ease-mh', expanded && 'rotate-180')}
                                  />
                                )}
                              </div>

                              {/* Payload formatado */}
                              {expanded && payloadEntries.length > 0 && (
                                <div className="border-t border-cc-border px-4 py-3 bg-bone-100 rounded-b-[20px] animate-fade-in">
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1.5">
                                    {payloadEntries.map(({ key, value }) => (
                                      <div key={key} className="flex items-baseline gap-2 text-xs">
                                        <span className="mono-label min-w-[96px] shrink-0">
                                          {key}
                                        </span>
                                        <span className="text-ink-700 font-mono tabular-nums break-all">{value}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function KpiCard({
  icon, label, value, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number
  tone: 'ink' | 'sage' | 'alert' | 'attention' | 'neutral'
}) {
  const colorClass = tone === 'sage' ? 'text-sage-700'
    : tone === 'alert' ? 'text-status-alert'
    : tone === 'attention' ? 'text-status-attention'
    : tone === 'neutral' ? 'text-ink-500'
    : 'text-ink-700'
  return (
    <div className={cn('card-luxury p-4', tone === 'alert' && '!border-status-alert-border')}>
      <div className="flex items-center gap-1.5 kicker !text-[10px]">
        <span className="text-ink-400">{icon}</span>
        <span>{label}</span>
      </div>
      <CountUp value={value} className={cn('block font-display text-[30px] leading-none tabular-nums mt-2.5', colorClass)} />
    </div>
  )
}

function CategoryChip({
  active, onClick, label, count, icon,
}: {
  active: boolean
  onClick: () => void
  label: string
  count: number
  icon?: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs whitespace-nowrap border tap-press transition-colors duration-mh-fast ease-mh',
        active
          ? 'mh-nav-pill text-ink-700'
          : 'border-transparent text-ink-500 hover:text-ink-700 hover:bg-sage-500/10',
      )}
    >
      {icon}
      <span>{label}</span>
      <span className={cn(
        'text-[10px] font-mono tabular-nums px-1.5 rounded-full',
        active ? 'bg-sage-100 text-sage-700' : 'bg-bone-200 text-ink-500',
      )}>
        {count}
      </span>
    </button>
  )
}
