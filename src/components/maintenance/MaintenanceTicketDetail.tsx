'use client'

/**
 * Detalhe do chamado de manutenção — compartilhado entre
 * /manager/maintenance/[id] e /staff/tickets/[id] (o middleware bloqueia
 * /manager/* para a equipe; a equipe não atribui fornecedor).
 *
 * Refatorado em 2026-05-04: era 100% mock (botões só faziam toast).
 * Agora:
 *   - Busca real do banco via supabase
 *   - Ações que persistem: in_progress, resolved (com nota opcional)
 *   - Atribuição de fornecedor real via modal
 *   - Phone/WhatsApp links reais (tel:, wa.me)
 *
 * Visual (Design System v3): hero em vidro, linha do tempo derivada dos
 * campos do próprio ticket (abertura → fornecedor → andamento →
 * resolução), chips status-*. O skeleton só aparece na primeira carga.
 */

import { useCallback, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Phone, MessageSquare, User, MapPin, Clock, AlertTriangle,
  Wrench, CheckCircle2, X, Star, Plus, Search, Activity, Truck, XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { EmptyState } from '@/components/shared/EmptyState'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Ticket = {
  id: string
  property_id: string
  title: string
  description: string | null
  area: string | null
  priority: string
  status: string
  photo_url: string | null
  reported_by: string | null
  reported_by_name: string | null
  assigned_to: string | null
  supplier_id: string | null
  supplier_name: string | null
  created_at: string
  resolved_at: string | null
  resolution_photo_url: string | null
  resolution_notes: string | null
}

type Supplier = {
  id: string
  name: string
  service_type: string | null
  phone: string | null
  email: string | null
  rating: number | null
}

const STATUS_LABEL: Record<string, string> = {
  open: 'Aberto', pending: 'Pendente', in_progress: 'Em andamento',
  resolved: 'Resolvido', cancelled: 'Cancelado', completed: 'Concluído',
}

const CHIP = 'inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border whitespace-nowrap'

const STATUS_TONE: Record<string, string> = {
  open:        'bg-clay-50 text-clay-600 border-clay-200',
  pending:     'bg-bone-100 text-ink-500 border-bone-200',
  in_progress: 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  resolved:    'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  completed:   'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

const PRIORITY_LABEL: Record<string, string> = {
  low: 'Baixa', medium: 'Média', high: 'Alta', urgent: 'Urgente',
}

const PRIORITY_TONE: Record<string, string> = {
  low:    'bg-bone-100 text-ink-500 border-bone-200',
  medium: 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  high:   'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  urgent: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
}

type TimelineState = 'done' | 'current' | 'todo' | 'cancelled'
type TimelineStep = {
  key: string
  label: string
  meta?: string
  detail?: string
  state: TimelineState
  icon: React.ReactNode
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(getBcpLocaleNow(), {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function waLink(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return `https://wa.me/${digits}`
}

function telLink(phone: string): string {
  return `tel:${phone.replace(/\s/g, '')}`
}

export function MaintenanceTicketDetail({ canAssignSupplier = true }: { canAssignSupplier?: boolean }) {
  const params = useParams()
  const router = useRouter()
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const id = params.id as string
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [supplier, setSupplier] = useState<Supplier | null>(null)
  const [busy, setBusy] = useState(false)
  const [showAssign, setShowAssign] = useState(false)
  const [showResolve, setShowResolve] = useState(false)
  const [resolveNotes, setResolveNotes] = useState('')

  const load = useCallback(async () => {
    if (!propertyId || !id) return
    setLoading(true)
    try {
      const { data: t, error } = await supabase
        .from('maintenance_tickets')
        .select('*')
        .eq('id', id)
        .eq('property_id', propertyId)
        .single()
      if (error || !t) { setTicket(null); return }
      setTicket(t as Ticket)

      if (t.supplier_id) {
        const { data: s } = await supabase
          .from('suppliers')
          .select('id, name, service_type, phone, email, rating')
          .eq('id', t.supplier_id)
          .maybeSingle()
        setSupplier(s as Supplier | null)
      } else {
        setSupplier(null)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, id])

  usePageBootstrap(load, setLoading)

  async function setStatus(newStatus: 'in_progress' | 'resolved' | 'cancelled', notes?: string) {
    if (!ticket) return
    setBusy(true)
    const updates: Record<string, unknown> = {
      status: newStatus,
    }
    if (newStatus === 'resolved') {
      updates.resolved_at = new Date().toISOString()
      if (notes) updates.resolution_notes = notes
    }
    const { error } = await supabase
      .from('maintenance_tickets')
      .update(updates)
      .eq('id', ticket.id)
    setBusy(false)
    if (error) {
      toast.error(error.message)
      return
    }
    const labels: Record<string, string> = {
      in_progress: 'Marcado em andamento',
      resolved:    'Chamado resolvido',
      cancelled:   'Chamado cancelado',
    }
    toast.success(labels[newStatus])
    await load()
  }

  async function handleAssign(s: Supplier) {
    if (!ticket) return
    setBusy(true)
    const { error } = await supabase
      .from('maintenance_tickets')
      .update({ supplier_id: s.id, supplier_name: s.name })
      .eq('id', ticket.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(`Atribuído pra ${s.name}`)
    setShowAssign(false)
    await load()
  }

  async function handleUnassign() {
    if (!ticket) return
    const ok = await confirm({
      title: tt('maint.unassignTitle', 'Remover fornecedor?'),
      description: tt('maint.unassignDesc', 'O chamado fica disponível pra reatribuir a outro fornecedor.'),
      confirmLabel: tt('maint.unassignAction', 'Remover'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy(true)
    const { error } = await supabase
      .from('maintenance_tickets')
      .update({ supplier_id: null, supplier_name: null })
      .eq('id', ticket.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('maint.unassigned', 'Fornecedor removido'))
    await load()
  }


  if (loading && !ticket) {
    return (
      <div className="page-enter min-h-screen">
        <Header />
        <div className="px-4 md:px-8 py-8 max-w-3xl mx-auto space-y-4" aria-busy="true">
          <div className="h-5 w-20 rounded-full bg-bone-100 skeleton-shimmer" />
          <div className="card-luxury p-6 space-y-4">
            <div className="h-8 w-3/4 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-5 w-40 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-16 w-full rounded-[14px] bg-bone-100 skeleton-shimmer" />
          </div>
          <div className="card-luxury p-6 space-y-3">
            {[0, 1, 2].map(i => <div key={i} className="h-10 rounded-[14px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        </div>
      </div>
    )
  }

  if (!ticket) {
    return (
      <div className="page-enter min-h-screen">
        <Header />
        <div className="px-4 md:px-8 py-10 max-w-3xl mx-auto">
          <div className="card-luxury">
            <EmptyState
              icon={<Wrench size={28} strokeWidth={1.5} />}
              title={tt('maint.notFound', 'Chamado não encontrado.')}
              meta={`id · ${id}`}
              action={
                <button onClick={() => router.back()} className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} />
                  {tt('common.back', 'Voltar')}
                </button>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const isResolved = ticket.status === 'resolved' || ticket.status === 'completed'
  const isCancelled = ticket.status === 'cancelled'

  // Linha do tempo derivada dos campos do ticket (sem consulta extra)
  const timeline: TimelineStep[] = [
    {
      key: 'open',
      label: 'Chamado aberto',
      meta: fmtDateTime(ticket.created_at),
      detail: ticket.reported_by_name ? `por ${ticket.reported_by_name.split(' ')[0]}` : undefined,
      state: 'done',
      icon: <Wrench size={12} strokeWidth={1.5} />,
    },
  ]
  if (ticket.supplier_id || (!isResolved && !isCancelled)) {
    timeline.push({
      key: 'supplier',
      label: ticket.supplier_name ? 'Fornecedor atribuído' : 'Fornecedor',
      detail: ticket.supplier_name ?? 'Aguardando atribuição',
      state: ticket.supplier_id ? 'done' : 'todo',
      icon: <Truck size={12} strokeWidth={1.5} />,
    })
  }
  if (!isCancelled) {
    timeline.push({
      key: 'progress',
      label: 'Em andamento',
      state: ticket.status === 'in_progress' ? 'current' : isResolved ? 'done' : 'todo',
      icon: <Activity size={12} strokeWidth={1.5} />,
    })
    timeline.push({
      key: 'resolved',
      label: 'Resolvido',
      meta: ticket.resolved_at ? fmtDateTime(ticket.resolved_at) : undefined,
      state: isResolved ? 'done' : 'todo',
      icon: <CheckCircle2 size={12} strokeWidth={1.5} />,
    })
  } else {
    timeline.push({
      key: 'cancelled',
      label: 'Cancelado',
      state: 'cancelled',
      icon: <XCircle size={12} strokeWidth={1.5} />,
    })
  }
  const nextTodo = timeline.findIndex(s => s.state === 'todo')

  return (
    <div className="page-enter min-h-screen">
      <Header />
      <div className="px-4 md:px-8 py-8 max-w-3xl mx-auto space-y-5">
        <button
          onClick={() => router.back()}
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-2"
        >
          <ArrowLeft size={14} strokeWidth={1.5} />
          {tt('common.back', 'Voltar')}
        </button>

        {/* Hero */}
        <div className="card-luxury liquid-edge p-6">
          <p className="kicker mb-2">Chamado{ticket.area ? ` · ${ticket.area}` : ''}</p>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.02em] text-[26px] md:text-[34px] mb-3">
            {ticket.title}
          </h1>
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn(CHIP, STATUS_TONE[ticket.status] ?? STATUS_TONE.pending)}>
              {STATUS_LABEL[ticket.status] ?? ticket.status}
            </span>
            <span className={cn(CHIP, PRIORITY_TONE[ticket.priority] ?? PRIORITY_TONE.medium)}>
              {ticket.priority === 'urgent' && <AlertTriangle size={11} strokeWidth={1.5} />}
              {PRIORITY_LABEL[ticket.priority] ?? ticket.priority}
            </span>
          </div>

          {ticket.photo_url && (
            <img
              src={ticket.photo_url}
              alt={ticket.title}
              className="w-full h-56 object-cover rounded-[14px] mt-5 border border-bone-200"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
            />
          )}

          {ticket.description && (
            <p className="text-[15px] text-ink-500 leading-relaxed mt-4">{ticket.description}</p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-5 pt-5 border-t border-bone-200">
            {ticket.area && (
              <InfoRow icon={<MapPin size={14} strokeWidth={1.5} />} label="Área" text={ticket.area} />
            )}
            {ticket.reported_by_name && (
              <InfoRow icon={<User size={14} strokeWidth={1.5} />} label="Aberto por" text={ticket.reported_by_name} />
            )}
            <InfoRow icon={<Clock size={14} strokeWidth={1.5} />} label="Abertura" text={fmtDateTime(ticket.created_at)} mono />
            {ticket.resolved_at && (
              <InfoRow
                icon={<CheckCircle2 size={14} strokeWidth={1.5} />}
                label="Resolvido"
                text={fmtDateTime(ticket.resolved_at)}
                tone="success"
                mono
              />
            )}
          </div>
        </div>

        {/* Linha do tempo */}
        <section className="card-luxury p-6">
          <p className="kicker mb-1">Histórico</p>
          <h2 className="font-display text-[20px] leading-tight text-ink-700 mb-5">Linha do tempo</h2>
          <ol className="relative">
            {timeline.map((step, i) => {
              const isLast = i === timeline.length - 1
              const isNext = i === nextTodo
              return (
                <li key={step.key} className="relative flex gap-4 pb-6 last:pb-0">
                  {!isLast && (
                    <span
                      aria-hidden
                      className={cn(
                        'absolute left-[13px] top-7 bottom-0 w-px',
                        step.state === 'done' ? 'bg-sage-300' : 'bg-bone-300',
                      )}
                    />
                  )}
                  <span className={cn(
                    'relative z-[1] flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border',
                    'transition-colors duration-mh-base ease-mh',
                    step.state === 'done' && 'bg-sage-500 border-sage-500 text-bone-50',
                    step.state === 'current' && 'bg-clay-50 border-clay-400 text-clay-600 shadow-[0_0_0_4px_rgba(217,98,28,0.14)]',
                    step.state === 'cancelled' && 'bg-bone-100 border-bone-300 text-ink-400',
                    step.state === 'todo' && (isNext
                      ? 'border-dashed border-clay-300 text-clay-500'
                      : 'border-bone-300 text-ink-300'),
                  )}>
                    {step.icon}
                    {step.state === 'current' && (
                      <span aria-hidden className="absolute inset-0 rounded-full border border-clay-400 animate-ping opacity-30 [html[data-fx=lite]_&]:hidden" />
                    )}
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className={cn(
                      'text-sm',
                      step.state === 'todo' ? 'text-ink-400' : 'text-ink-700 font-medium',
                    )}>
                      {step.label}
                      {step.state === 'current' && <span className="ml-2 mono-label !text-mh-accent">agora</span>}
                      {isNext && <span className="ml-2 mono-label">próximo</span>}
                    </p>
                    {step.detail && <p className="text-[13px] text-ink-400 mt-0.5">{step.detail}</p>}
                    {step.meta && <p className="mono-label !text-[10px] mt-1 tabular-nums">{step.meta}</p>}
                  </div>
                </li>
              )
            })}
          </ol>
        </section>

        {/* Resolution notes */}
        {ticket.resolution_notes && (
          <div className="cc-card-agora p-5">
            <p className="kicker mb-1 !text-mh-brand">{tt('maint.resolutionTitle', 'Resolução')}</p>
            <p className="text-sm text-ink-700 leading-relaxed whitespace-pre-wrap">
              {ticket.resolution_notes}
            </p>
          </div>
        )}

        {/* Supplier */}
        {supplier ? (
          <div className="card-luxury p-6">
            <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
              <div>
                <p className="kicker mb-1">Fornecedor</p>
                <h2 className="font-display text-[20px] leading-tight text-ink-700">
                  {tt('maint.supplierTitle', 'Fornecedor atribuído')}
                </h2>
              </div>
              {canAssignSupplier && (
                <button
                  onClick={handleUnassign}
                  disabled={busy || isResolved}
                  className="cc-btn-ghost !px-3 !py-1.5 !text-xs hover:!text-mh-alert-critical"
                >
                  <X size={12} strokeWidth={1.5} />
                  {tt('maint.unassign', 'Remover')}
                </button>
              )}
            </div>
            <div className="flex items-start gap-4 flex-wrap">
              <div className="w-11 h-11 rounded-full flex items-center justify-center font-display text-[18px] text-sage-700 bg-sage-50 border border-sage-200 flex-shrink-0">
                {supplier.name.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-[200px]">
                <p className="font-medium text-ink-700">{supplier.name}</p>
                {supplier.service_type && (
                  <p className="text-[13px] text-ink-400 mt-0.5">{supplier.service_type}</p>
                )}
                {(supplier.rating ?? 0) > 0 && (
                  <div className="flex items-center gap-0.5 mt-1.5" aria-label={`${supplier.rating} de 5`}>
                    {[...Array(5)].map((_, i) => (
                      <Star
                        key={i}
                        size={12}
                        strokeWidth={1.5}
                        className={cn(
                          i < (supplier.rating ?? 0) ? 'text-clay-400' : 'text-ink-200',
                        )}
                        fill={i < (supplier.rating ?? 0) ? 'currentColor' : 'none'}
                      />
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {supplier.phone && (
                  <>
                    <a href={telLink(supplier.phone)} className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                      <Phone size={12} strokeWidth={1.5} />
                      {tt('maint.call', 'Ligar')}
                    </a>
                    <a
                      href={waLink(supplier.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs !text-mh-brand"
                    >
                      <MessageSquare size={12} strokeWidth={1.5} />
                      WhatsApp
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : !isResolved && !isCancelled && (
          <div className="card-luxury p-6">
            <p className="kicker mb-1">Fornecedor</p>
            <h2 className="font-display text-[20px] leading-tight text-ink-700 mb-1">
              {tt('maint.assignTitle', 'Atribuir fornecedor')}
            </h2>
            <p className="text-sm text-ink-400 mb-4">
              {tt('maint.assignSubtitle', 'Selecione um fornecedor pra esse chamado.')}
            </p>
            <button
              onClick={() => setShowAssign(true)}
              disabled={!canAssignSupplier}
              title={canAssignSupplier ? undefined : tt('maint.assignManagerOnly', 'Só o gerente atribui fornecedor.')}
              className={cn(
                'w-full py-3 rounded-[14px] border border-dashed border-bone-300 text-sm font-medium text-ink-500',
                'inline-flex items-center justify-center gap-2 tap-press',
                'transition-colors duration-mh-fast ease-mh hover:border-sage-400 hover:text-mh-brand hover:bg-sage-500/[0.05]',
              )}
            >
              <Plus size={14} strokeWidth={1.5} />
              {tt('maint.assignBtn', 'Atribuir fornecedor')}
            </button>
          </div>
        )}

        {/* Actions */}
        {!isResolved && !isCancelled && (
          <div className="flex flex-col sm:flex-row gap-3">
            {ticket.status !== 'in_progress' && (
              <button
                onClick={() => setStatus('in_progress')}
                disabled={busy}
                className="cc-btn-secondary flex-1 !py-3"
              >
                <Activity size={14} strokeWidth={1.5} />
                {tt('maint.markInProgress', 'Marcar em andamento')}
              </button>
            )}
            <button
              onClick={() => { setResolveNotes(''); setShowResolve(true) }}
              disabled={busy}
              className="cc-btn-primary flex-1 !py-3"
            >
              <CheckCircle2 size={14} strokeWidth={1.5} />
              {tt('maint.markResolved', 'Marcar como resolvido')}
            </button>
          </div>
        )}

        {/* Assign modal */}
        <AssignSupplierModal
          open={showAssign}
          onClose={() => setShowAssign(false)}
          onPick={handleAssign}
          propertyId={propertyId}
          busy={busy}
        />

        {/* Resolve modal */}
        <Modal
          open={showResolve}
          onClose={() => !busy && setShowResolve(false)}
          title={tt('maint.resolveModalTitle', 'Marcar como resolvido')}
          size="sm"
          footer={
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowResolve(false)}
                disabled={busy}
                className="cc-btn-ghost"
              >
                {tt('common.cancel', 'Cancelar')}
              </button>
              <button
                onClick={async () => {
                  await setStatus('resolved', resolveNotes.trim() || undefined)
                  setShowResolve(false)
                }}
                disabled={busy}
                className="cc-btn-primary"
              >
                <CheckCircle2 size={14} strokeWidth={1.5} />
                {busy
                  ? tt('common.confirming', 'Confirmando…')
                  : tt('maint.confirmResolve', 'Confirmar resolução')}
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-ink-500 leading-relaxed">
              {tt('maint.resolveDesc', 'Adicione uma nota pra registrar como o problema foi resolvido. Opcional, mas ajuda quem voltar pra revisar depois.')}
            </p>
            <label className="block">
              <span className="cc-label">Nota de resolução</span>
              <textarea
                value={resolveNotes}
                onChange={(e) => setResolveNotes(e.target.value)}
                placeholder={tt('maint.resolvePlaceholder', 'Ex: Trocada a hélice do AC, ruído cessou. Sem cobrança extra ao hóspede.')}
                rows={4}
                className="input resize-none"
              />
            </label>
          </div>
        </Modal>

        <ConfirmHost />
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Components auxiliares
// ─────────────────────────────────────────────────────────────────

function InfoRow({
  icon, label, text, tone = 'default', mono = false,
}: { icon: React.ReactNode; label: string; text: string; tone?: 'default' | 'success'; mono?: boolean }) {
  return (
    <div className="flex items-start gap-2.5 min-w-0">
      <span className={cn('flex-shrink-0 mt-0.5', tone === 'success' ? 'text-sage-600' : 'text-ink-300')}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="mono-label !text-[10px]">{label}</p>
        <p className={cn(
          'text-[13px] truncate',
          tone === 'success' ? 'text-sage-700' : 'text-ink-700',
          mono && 'font-mono tabular-nums',
        )}>
          {text}
        </p>
      </div>
    </div>
  )
}

function AssignSupplierModal({
  open, onClose, onPick, propertyId, busy,
}: {
  open: boolean
  onClose: () => void
  onPick: (s: Supplier) => void
  propertyId: string | undefined
  busy: boolean
}) {
  const { tt } = useTheme()
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')

  const fetchSuppliers = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const { data } = await supabase
      .from('suppliers')
      .select('id, name, service_type, phone, email, rating')
      .eq('property_id', propertyId)
      .order('rating', { ascending: false })
      .order('name')
    setSuppliers((data ?? []) as Supplier[])
    setLoading(false)
  }, [propertyId])

  // Carrega quando o modal abre
  useState(() => { if (open) fetchSuppliers() })
  // E sempre que muda o estado open
  if (open && suppliers.length === 0 && !loading) {
    fetchSuppliers()
  }

  const filtered = suppliers.filter(s => {
    if (!query) return true
    const q = query.toLowerCase()
    return s.name.toLowerCase().includes(q) ||
           (s.service_type ?? '').toLowerCase().includes(q)
  })


  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tt('maint.assignTitle', 'Atribuir fornecedor')}
      size="md"
    >
      <div className="space-y-3">
        <div className="relative">
          <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tt('maint.searchPlaceholder', 'Buscar fornecedor por nome ou serviço…')}
            className="input !pl-10"
          />
        </div>
        {loading ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2].map(i => <div key={i} className="h-16 rounded-[14px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center">
            <p className="font-display text-[18px] text-ink-700">
              {suppliers.length === 0 ? 'Nenhum fornecedor cadastrado.' : 'Nada encontrado.'}
            </p>
            <p className="mono-label mt-2">
              {suppliers.length === 0
                ? tt('maint.noSuppliers', 'Nenhum fornecedor cadastrado. Cadastre em "Fornecedores".')
                : tt('maint.noMatch', 'Nenhum fornecedor bate com a busca.')}
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-[50vh] overflow-y-auto -mx-1 px-1">
            {filtered.map(s => (
              <button
                key={s.id}
                onClick={() => onPick(s)}
                disabled={busy}
                className={cn(
                  'w-full text-left p-3 rounded-[14px] border border-bone-200 disabled:opacity-50 tap-press',
                  'transition-colors duration-mh-fast ease-mh hover:border-sage-300 hover:bg-sage-500/[0.05]',
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-full bg-sage-50 border border-sage-200 flex items-center justify-center font-display text-sage-700 flex-shrink-0">
                    {s.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="font-medium text-ink-700 truncate">{s.name}</div>
                      {(s.rating ?? 0) > 0 && (
                        <div className="flex items-center gap-0.5">
                          {[...Array(5)].map((_, i) => (
                            <Star
                              key={i}
                              size={11}
                              strokeWidth={1.5}
                              className={i < (s.rating ?? 0) ? 'text-clay-400' : 'text-ink-200'}
                              fill={i < (s.rating ?? 0) ? 'currentColor' : 'none'}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    {s.service_type && (
                      <div className="text-[12px] text-ink-400 mt-0.5">{s.service_type}</div>
                    )}
                    {s.phone && (
                      <div className="mono-label !text-[10px] mt-1">{s.phone}</div>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
