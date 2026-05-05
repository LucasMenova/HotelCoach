'use client'

/**
 * Manutenção — tickets reais via maintenance_tickets.
 *
 * Refatoração: era useData() mock residencial → agora usa supabase.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Plus, Wrench, AlertTriangle, X, ChevronRight, Clock, MapPin,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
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

const PRIORITY_CLS: Record<string, string> = {
  low: 'bg-bone-100 text-ink-500',
  medium: 'bg-bone-200 text-ink-600',
  high: 'bg-clay-50 text-clay-700',
  urgent: 'bg-clay-100 text-clay-800 ring-1 ring-clay-300',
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.maintenance', 'Manutenção')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              {tt('nav.maintenance', 'Manutenção')}
            </h1>
            <p className="text-sm text-ink-400">
              {openCount} {openCount === 1 ? tt('maint.openTicketOne', 'ticket aberto') : tt('maint.openTicketMany', 'tickets abertos')}
              {urgentCount > 0 && (
                <> · <span className="text-clay-700">{urgentCount} {urgentCount === 1 ? tt('maint.urgentOne', 'urgente') : tt('maint.urgentMany', 'urgentes')}</span></>
              )}
            </p>
          </div>
          <button onClick={() => setShowForm(true)}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />{tt('maint.newTicket', 'Novo ticket')}
          </button>
        </div>

        {/* Filtros */}
        <div className="flex gap-1 p-1 bg-bone-100 rounded-full text-xs w-max">
          {[
            { id: 'open' as const, label: `${tt('maint.filterOpen', 'Abertos')} (${openCount})` },
            { id: 'urgent' as const, label: `${tt('maint.filterUrgent', 'Urgentes')} (${urgentCount})` },
            { id: 'all' as const, label: `${tt('maint.filterAll', 'Todos')} (${tickets.length})` },
          ].map(f => (
            <button key={f.id} onClick={() => setFilter(f.id)}
              className={cn('px-3 py-1.5 rounded-full transition-colors',
                filter === f.id ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
              {f.label}
            </button>
          ))}
        </div>

        {/* Form */}
        {showForm && (
          <div className="card-luxury p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base text-ink-700">{tt('maint.newTicket', 'Novo ticket')}</h3>
              <button onClick={() => setShowForm(false)} className="text-ink-400 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <input type="text" value={form.title}
                onChange={e => setForm({ ...form, title: e.target.value })}
                placeholder={tt('maint.titlePlaceholder', 'Título · ex: Ar-condicionado quarto 302 com ruído')}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <textarea value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                placeholder={tt('maint.descPlaceholder', 'Descrição do problema')} rows={2}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                <input type="text" value={form.area}
                  onChange={e => setForm({ ...form, area: e.target.value })}
                  placeholder={tt('maint.areaPlaceholder', 'Área · ex: rm-302, lobby, cozinha')}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <select value={form.priority}
                  onChange={e => setForm({ ...form, priority: e.target.value as any })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm">
                  <option value="low">{tt('maint.priorityLow', 'Prioridade baixa')}</option>
                  <option value="medium">{tt('maint.priorityMedium', 'Prioridade média')}</option>
                  <option value="high">{tt('maint.priorityHigh', 'Prioridade alta')}</option>
                  <option value="urgent">{tt('priority.urgent', 'Urgente')}</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                  {tt('common.cancel', 'Cancelar')}
                </button>
                <button onClick={handleCreate} disabled={busy}
                  className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50">
                  {busy ? tt('maint.creating', 'Criando…') : tt('maint.createTicket', 'Criar ticket')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lista */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">{tt('common.loading', 'Carregando…')}</div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury p-10 text-center">
            <Wrench size={32} strokeWidth={1.5} className="mx-auto mb-3 text-ink-300" />
            <p className="text-sm text-ink-400">
              {filter === 'urgent' ? tt('maint.emptyUrgent', 'Nenhum ticket urgente · tudo sob controle') :
               filter === 'open' ? tt('maint.emptyOpen', 'Nenhum ticket aberto') : tt('maint.emptyAll', 'Nenhum ticket cadastrado')}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map(t => (
              <Link key={t.id} href={`/manager/maintenance/${t.id}`}
                className="card-luxury p-4 flex items-start gap-4 hover:border-sage-300 transition-colors group">
                <div className={cn('w-10 h-10 rounded-full flex items-center justify-center shrink-0',
                  t.priority === 'urgent' ? 'bg-clay-100 text-clay-700' : 'bg-bone-100 text-ink-500')}>
                  {t.priority === 'urgent' ? <AlertTriangle size={18} strokeWidth={1.5} /> : <Wrench size={18} strokeWidth={1.5} />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-ink-700">{t.title}</span>
                    <span className={cn('text-[10px] px-2 py-0.5 rounded-full', PRIORITY_CLS[t.priority])}>
                      {priorityLabel(t.priority, tt)}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-500">
                      {ticketStatusLabel(t.status, tt)}
                    </span>
                  </div>
                  <div className="text-xs text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
                    {t.area && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={11} strokeWidth={1.5} />{t.area}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Clock size={11} strokeWidth={1.5} />
                      {new Date(t.created_at).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {t.reported_by_name && <span>· {t.reported_by_name}</span>}
                  </div>
                  {t.description && (
                    <p className="text-xs text-ink-500 mt-1 line-clamp-2">{t.description}</p>
                  )}
                </div>
                <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 shrink-0" />
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
