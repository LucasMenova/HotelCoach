'use client'

/**
 * Manutenção — tickets reais via maintenance_tickets.
 *
 * Refatoração: era useData() mock residencial → agora usa supabase.
 * Visual: Design System v3 "Liquid Glass" — prioridade em chips status-*,
 * formulário em vidro forte, lista em cards de vidro com hover.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Plus, Wrench, AlertTriangle, X, ChevronRight, Clock, MapPin, User, CalendarClock,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Ticket = {
  id: string; property_id: string;
  title: string; description: string | null;
  area: string | null; priority: 'low' | 'medium' | 'high' | 'urgent';
  status: string;
  photo_url: string | null;
  reported_by: string; reported_by_name: string | null;
  assigned_to: string | null;
  supplier_id: string | null; supplier_name: string | null;
  created_at: string; resolved_at: string | null;
}

function priorityLabel(p: string, tt: (k: string, f: string) => string): string {
  switch (p) {
    case 'low':    return tt('priority.low', 'Baixa')
    case 'medium': return tt('priority.medium', 'Média')
    case 'high':   return tt('priority.high', 'Alta')
    case 'urgent': return tt('priority.urgent', 'Urgente')
    default: return p
  }
}

const CHIP = 'inline-flex items-center gap-1 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const PRIORITY_CLS: Record<string, string> = {
  low:    'bg-bone-100 text-ink-500 border-bone-200',
  medium: 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  high:   'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  urgent: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
}

const STATUS_CLS: Record<string, string> = {
  open:        'bg-clay-50 text-clay-600 border-clay-200',
  in_progress: 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  completed:   'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  resolved:    'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

function ticketStatusLabel(s: string, tt: (k: string, f: string) => string): string {
  switch (s) {
    case 'open':         return tt('ticket.open', 'Aberto')
    case 'in_progress':  return tt('ticket.in_progress', 'Em andamento')
    case 'completed':    return tt('ticket.completed', 'Concluído')
    case 'resolved':     return tt('ticket.resolved', 'Resolvido')
    case 'cancelled':    return tt('ticket.cancelled', 'Cancelado')
    default: return s
  }
}

export default function MaintenancePage() {
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const { tt } = useTheme()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [showForm, setShowForm] = useState(false)
  const [filter, setFilter] = useState<'open' | 'all' | 'urgent'>('open')
  const [form, setForm] = useState({
    title: '', description: '', area: '',
    priority: 'medium' as 'low' | 'medium' | 'high' | 'urgent',
  })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('maintenance_tickets')
        .select('*')
        .eq('property_id', propertyId)
        .order('created_at', { ascending: false })
      if (!error && data) setTickets(data as Ticket[])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function handleCreate() {
    if (!form.title.trim()) { toast.error(tt('maint.titleRequired', 'Informe o título')); return }
    if (!currentUser?.id) { toast.error(tt('common.notAuthenticated', 'Sem usuário autenticado')); return }
    setBusy(true)
    const id = `mt-${Date.now()}`
    const { error } = await supabase.from('maintenance_tickets').insert({
      id, property_id: propertyId,
      title: form.title.trim(),
      description: form.description.trim() || null,
      area: form.area.trim() || null,
      priority: form.priority,
      status: 'open',
      reported_by: currentUser.id,
      reported_by_name: currentUser.name || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('maint.ticketCreated', 'Ticket criado'))
    setForm({ title: '', description: '', area: '', priority: 'medium' })
    setShowForm(false); load()
  }

  const filtered = tickets.filter(t => {
    if (filter === 'open') return !['completed', 'resolved', 'cancelled'].includes(t.status)
    if (filter === 'urgent') return t.priority === 'urgent' && !['completed', 'resolved', 'cancelled'].includes(t.status)
    return true
  })

  const openCount = tickets.filter(t => !['completed', 'resolved', 'cancelled'].includes(t.status)).length
  const urgentCount = tickets.filter(t => t.priority === 'urgent' && !['completed', 'resolved', 'cancelled'].includes(t.status)).length
  const inProgressCount = tickets.filter(t => t.status === 'in_progress').length
  const resolvedCount = tickets.filter(t => t.status === 'resolved' || t.status === 'completed').length

  const filters = [
    { id: 'open' as const,   label: tt('maint.filterOpen', 'Abertos'),     count: openCount },
    { id: 'urgent' as const, label: tt('maint.filterUrgent', 'Urgentes'),  count: urgentCount, alert: true },
    { id: 'all' as const,    label: tt('maint.filterAll', 'Todos'),        count: tickets.length },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.maintenance', 'Manutenção')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Operação · Manutenção</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              {tt('nav.maintenance', 'Manutenção')}
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {openCount} {openCount === 1 ? tt('maint.openTicketOne', 'ticket aberto') : tt('maint.openTicketMany', 'tickets abertos')}
              {urgentCount > 0 && (
                <> · <span className="text-status-alert-text">{urgentCount} {urgentCount === 1 ? tt('maint.urgentOne', 'urgente') : tt('maint.urgentMany', 'urgentes')}</span></>
              )}
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Link href="/manager/maintenance/preventive" className="cc-btn-secondary">
              <CalendarClock size={15} strokeWidth={1.5} />{tt('maint.preventive', 'Preventiva')}
            </Link>
            {!showForm && (
              <button onClick={() => setShowForm(true)} className="cc-btn-primary">
                <Plus size={15} strokeWidth={1.5} />{tt('maint.newTicket', 'Novo ticket')}
              </button>
            )}
          </div>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Kpi label="Abertos" value={openCount} dot="bg-clay-400" />
          <Kpi label="Urgentes" value={urgentCount} dot="bg-alert-soft" pulse={urgentCount > 0} />
          <Kpi label="Em andamento" value={inProgressCount} dot="bg-sage-400" />
          <Kpi label="Resolvidos" value={resolvedCount} dot="bg-sage-600" />
        </div>

        {/* Filtros */}
        <div role="tablist" aria-label="Filtrar tickets"
          className="glass-subtle rounded-full p-1 inline-flex items-center gap-0.5 max-w-full overflow-x-auto">
          {filters.map(f => {
            const active = filter === f.id
            return (
              <button
                key={f.id}
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                  'transition-colors duration-mh-fast ease-mh tap-press',
                  active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="maintenance-filter-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full mh-nav-pill"
                    transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                  />
                )}
                <span className="relative">{f.label}</span>
                <span className={cn(
                  'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                  f.alert && f.count > 0 ? 'bg-status-alert-soft text-status-alert-text' :
                  active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                )}>{f.count}</span>
              </button>
            )
          })}
        </div>

        {/* Form */}
        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 animate-scale-in">
            <div className="flex items-start justify-between mb-5 gap-3">
              <div>
                <p className="kicker mb-1">Novo chamado</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">{tt('maint.newTicket', 'Novo ticket')}</h3>
              </div>
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <label className="block">
                <span className="cc-label">Título</span>
                <input type="text" value={form.title}
                  onChange={e => setForm({ ...form, title: e.target.value })}
                  placeholder={tt('maint.titlePlaceholder', 'Título · ex: Ar-condicionado quarto 302 com ruído')}
                  className="input" autoFocus />
              </label>
              <label className="block">
                <span className="cc-label">Descrição</span>
                <textarea value={form.description}
                  onChange={e => setForm({ ...form, description: e.target.value })}
                  placeholder={tt('maint.descPlaceholder', 'Descrição do problema')} rows={2}
                  className="input resize-none" />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="cc-label">Área</span>
                  <input type="text" value={form.area}
                    onChange={e => setForm({ ...form, area: e.target.value })}
                    placeholder={tt('maint.areaPlaceholder', 'Área · ex: rm-302, lobby, cozinha')}
                    className="input" />
                </label>
                <label className="block">
                  <span className="cc-label">Prioridade</span>
                  <select value={form.priority}
                    onChange={e => setForm({ ...form, priority: e.target.value as any })}
                    className="input">
                    <option value="low">{tt('maint.priorityLow', 'Prioridade baixa')}</option>
                    <option value="medium">{tt('maint.priorityMedium', 'Prioridade média')}</option>
                    <option value="high">{tt('maint.priorityHigh', 'Prioridade alta')}</option>
                    <option value="urgent">{tt('priority.urgent', 'Urgente')}</option>
                  </select>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowForm(false)} className="cc-btn-ghost">
                  {tt('common.cancel', 'Cancelar')}
                </button>
                <button onClick={handleCreate} disabled={busy} className="cc-btn-primary">
                  {busy ? tt('maint.creating', 'Criando…') : tt('maint.createTicket', 'Criar ticket')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lista */}
        {loading && tickets.length === 0 ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-[92px] rounded-[20px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Wrench size={28} strokeWidth={1.5} />}
              title={
                filter === 'urgent' ? tt('maint.emptyUrgent', 'Nenhum ticket urgente · tudo sob controle') :
                filter === 'open' ? tt('maint.emptyOpen', 'Nenhum ticket aberto') :
                tt('maint.emptyAll', 'Nenhum ticket cadastrado')
              }
              meta={`${tickets.length} no histórico`}
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map(t => {
              const urgent = t.priority === 'urgent'
              return (
                <Link key={t.id} href={`/manager/maintenance/${t.id}`}
                  className="card-luxury hover-lift p-4 md:p-5 flex items-start gap-4 group">
                  <div className={cn(
                    'w-10 h-10 rounded-full flex items-center justify-center shrink-0 border',
                    urgent
                      ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border'
                      : 'bg-bone-100 text-ink-400 border-bone-200',
                  )}>
                    {urgent ? <AlertTriangle size={18} strokeWidth={1.5} /> : <Wrench size={18} strokeWidth={1.5} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-ink-700">{t.title}</span>
                      <span className={cn(CHIP, PRIORITY_CLS[t.priority])}>
                        {urgent && <AlertTriangle size={10} strokeWidth={1.5} />}
                        {priorityLabel(t.priority, tt)}
                      </span>
                      <span className={cn(CHIP, STATUS_CLS[t.status] ?? STATUS_CLS.cancelled)}>
                        {ticketStatusLabel(t.status, tt)}
                      </span>
                    </div>
                    <div className="text-[11px] text-ink-400 mt-1.5 flex items-center gap-3 flex-wrap">
                      {t.area && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={12} strokeWidth={1.5} />{t.area}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Clock size={12} strokeWidth={1.5} />
                        {new Date(t.created_at).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {t.reported_by_name && (
                        <span className="inline-flex items-center gap-1">
                          <User size={12} strokeWidth={1.5} />{t.reported_by_name.split(' ')[0]}
                        </span>
                      )}
                    </div>
                    {t.description && (
                      <p className="text-[13px] text-ink-400 mt-1.5 line-clamp-2 leading-relaxed">{t.description}</p>
                    )}
                  </div>
                  <ChevronRight size={16} strokeWidth={1.5}
                    className="text-ink-300 group-hover:text-mh-ink-secondary group-hover:translate-x-0.5 transition-transform duration-mh-base ease-mh shrink-0 mt-2" />
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function Kpi({ label, value, dot, pulse }: { label: string; value: number; dot: string; pulse?: boolean }) {
  return (
    <div className="card-luxury p-4">
      <span className="kicker inline-flex items-center gap-1.5">
        <span className={cn('h-1.5 w-1.5 rounded-full', dot, pulse && 'animate-pulse-gentle')} />
        {label}
      </span>
      <CountUp value={value} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
    </div>
  )
}
