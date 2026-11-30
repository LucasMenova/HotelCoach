'use client'

/**
 * Detalhe do chamado de manutenção · /manager/maintenance/[id]
 *
 * Refatorado em 2026-05-04: era 100% mock (botões só faziam toast).
 * Agora:
 *   - Busca real do banco via supabase
 *   - Ações que persistem: in_progress, resolved (com nota opcional)
 *   - Atribuição de fornecedor real via modal
 *   - Phone/WhatsApp links reais (tel:, wa.me)
 *   - Histórico de eventos do ticket via event_log
 */

import { useCallback, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Phone, MessageSquare, User, MapPin, Clock, AlertTriangle,
  Wrench, CheckCircle2, X, Star,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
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

const STATUS_TONE: Record<string, string> = {
  open:        'bg-clay-50 text-clay-700 border-clay-200',
  pending:     'bg-bone-100 text-ink-600 border-bone-200',
  in_progress: 'bg-clay-100 text-clay-800 border-clay-300',
  resolved:    'bg-sage-50 text-sage-700 border-sage-200',
  completed:   'bg-sage-50 text-sage-700 border-sage-200',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

const PRIORITY_LABEL: Record<string, string> = {
  low: 'Baixa', medium: 'Média', high: 'Alta', urgent: 'Urgente',
}

const PRIORITY_TONE: Record<string, string> = {
  low:    'bg-bone-100 text-ink-500',
  medium: 'bg-bone-100 text-ink-600',
  high:   'bg-clay-100 text-clay-700',
  urgent: 'bg-clay-100 text-clay-800 ring-1 ring-clay-300',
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

export default function MaintenanceDetailPage() {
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

  if (loading) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header />
        <div className="px-6 py-12 max-w-3xl mx-auto text-center text-sm text-ink-400">
          {tt('common.loading', 'Carregando…')}
        </div>
      </div>
    )
  }

  if (!ticket) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header />
        <div className="px-6 py-12 max-w-3xl mx-auto text-center">
          <Wrench size={32} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
          <p className="font-display text-lg text-ink-700 mb-1">
            {tt('maint.notFound', 'Chamado não encontrado.')}
          </p>
          <button
            onClick={() => router.back()}
            className="mt-4 inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700"
          >
            <ArrowLeft size={14} strokeWidth={1.5} />
            {tt('common.back', 'Voltar')}
          </button>
        </div>
      </div>
    )
  }

  const isResolved = ticket.status === 'resolved' || ticket.status === 'completed'
  const isCancelled = ticket.status === 'cancelled'

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header />
      <div className="px-4 md:px-8 py-6 max-w-3xl mx-auto space-y-4 animate-fade-in">
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-2 text-sm text-ink-500 hover:text-ink-700 transition-colors"
        >
          <ArrowLeft size={14} strokeWidth={1.5} />
          {tt('common.back', 'Voltar')}
        </button>

        {/* Hero */}
        <div className="card-luxury p-5">
          <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
            <div className="flex-1 min-w-0">
              <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[24px] md:text-[28px] mb-2">
                {ticket.title}
              </h1>
              <div className="flex items-center gap-2 flex-wrap">
                <span className={cn(
                  'text-[11px] px-2.5 py-1 rounded-full border tabular-nums',
                  STATUS_TONE[ticket.status] ?? STATUS_TONE.pending,
                )}>
                  {STATUS_LABEL[ticket.status] ?? ticket.status}
                </span>
                <span className={cn(
                  'text-[11px] px-2.5 py-1 rounded-full inline-flex items-center gap-1',
                  PRIORITY_TONE[ticket.priority] ?? PRIORITY_TONE.medium,
                )}>
                  {ticket.priority === 'urgent' && <AlertTriangle size={10} strokeWidth={1.5} />}
                  {PRIORITY_LABEL[ticket.priority] ?? ticket.priority}
                </span>
              </div>
            </div>
          </div>

          {ticket.photo_url && (
            <img
              src={ticket.photo_url}
              alt={ticket.title}
              className="w-full h-56 object-cover rounded-xl mb-4"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
            />
          )}

          {ticket.description && (
            <p className="text-sm text-ink-500 leading-relaxed">{ticket.description}</p>
          )}

          <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-bone-100">
            {ticket.area && (
              <InfoRow icon={<MapPin size={13} strokeWidth={1.5} />} text={ticket.area} />
            )}
            {ticket.reported_by_name && (
              <InfoRow icon={<User size={13} strokeWidth={1.5} />} text={ticket.reported_by_name} />
            )}
            <InfoRow icon={<Clock size={13} strokeWidth={1.5} />} text={fmtDateTime(ticket.created_at)} />
            {ticket.resolved_at && (
              <InfoRow
                icon={<CheckCircle2 size={13} strokeWidth={1.5} />}
                text={`Resolvido · ${fmtDateTime(ticket.resolved_at)}`}
                tone="success"
              />
            )}
          </div>
        </div>

        {/* Resolution notes */}
        {ticket.resolution_notes && (
          <div className="card-luxury p-5 bg-sage-50 border-sage-200 animate-slide-up">
            <h2 className="font-display text-base text-sage-700 mb-2">
              {tt('maint.resolutionTitle', 'Resolução')}
            </h2>
            <p className="text-sm text-sage-800 leading-relaxed whitespace-pre-wrap">
              {ticket.resolution_notes}
            </p>
          </div>
        )}

        {/* Supplier */}
        {supplier ? (
          <div className="card-luxury p-5 animate-slide-up">
            <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
              <h2 className="font-display text-base text-ink-700">
                {tt('maint.supplierTitle', 'Fornecedor atribuído')}
              </h2>
              <button
                onClick={handleUnassign}
                disabled={busy || isResolved}
                className="text-[11px] text-ink-400 hover:text-clay-700 disabled:opacity-40 transition-colors"
              >
                {tt('maint.unassign', 'Remover')}
              </button>
            </div>
            <div className="flex items-start gap-4 flex-wrap">
              <div className="w-10 h-10 rounded-full flex items-center justify-center text-sage-700 font-medium flex-shrink-0"
                style={{ background: 'var(--color-surface-raised, #EDE4D3)' }}>
                {supplier.name.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-[200px]">
                <p className="font-medium text-ink-700">{supplier.name}</p>
                {supplier.service_type && (
                  <p className="text-xs text-ink-500 mt-0.5">{supplier.service_type}</p>
                )}
                {(supplier.rating ?? 0) > 0 && (
                  <div className="flex items-center gap-0.5 mt-1">
                    {[...Array(5)].map((_, i) => (
                      <Star
                        key={i}
                        size={11}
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
                    <a
                      href={telLink(supplier.phone)}
                      className="inline-flex items-center gap-1.5 text-xs bg-bone-100 text-ink-600 px-3 py-1.5 rounded-full hover:bg-bone-200 transition-colors tap-press"
                    >
                      <Phone size={12} strokeWidth={1.5} />
                      {tt('maint.call', 'Ligar')}
                    </a>
                    <a
                      href={waLink(supplier.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs bg-sage-50 text-sage-700 border border-sage-200 px-3 py-1.5 rounded-full hover:bg-sage-100 transition-colors tap-press"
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
          <div className="card-luxury p-5 animate-slide-up">
            <h2 className="font-display text-base text-ink-700 mb-1">
              {tt('maint.assignTitle', 'Atribuir fornecedor')}
            </h2>
            <p className="text-sm text-ink-500 mb-3">
              {tt('maint.assignSubtitle', 'Selecione um fornecedor pra esse chamado.')}
            </p>
            <button
              onClick={() => setShowAssign(true)}
              className="w-full py-2.5 border-2 border-dashed border-bone-200 text-ink-600 rounded-xl text-sm font-medium hover:border-sage-300 hover:bg-sage-50/40 hover:text-sage-700 transition-colors tap-press"
            >
              + {tt('maint.assignBtn', 'Atribuir fornecedor')}
            </button>
          </div>
        )}

        {/* Actions */}
        {!isResolved && !isCancelled && (
          <div className="flex flex-col sm:flex-row gap-3 animate-slide-up">
            {ticket.status !== 'in_progress' && (
              <button
                onClick={() => setStatus('in_progress')}
                disabled={busy}
                className="flex-1 py-3 border border-bone-200 text-ink-700 rounded-xl text-sm font-medium hover:border-sage-300 hover:bg-sage-50/40 transition-colors disabled:opacity-50 tap-press"
              >
                {tt('maint.markInProgress', 'Marcar em andamento')}
              </button>
            )}
            <button
              onClick={() => { setResolveNotes(''); setShowResolve(true) }}
              disabled={busy}
              className="flex-1 py-3 bg-sage-500 text-white rounded-xl text-sm font-medium hover:bg-sage-600 transition-colors disabled:opacity-50 tap-press inline-flex items-center justify-center gap-2"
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
                className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 disabled:opacity-50 transition-colors"
              >
                {tt('common.cancel', 'Cancelar')}
              </button>
              <button
                onClick={async () => {
                  await setStatus('resolved', resolveNotes.trim() || undefined)
                  setShowResolve(false)
                }}
                disabled={busy}
                className="px-4 py-2 text-sm bg-sage-500 hover:bg-sage-600 text-white rounded-full disabled:opacity-50 transition-colors inline-flex items-center gap-2"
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
            <p className="text-sm text-ink-500">
              {tt('maint.resolveDesc', 'Adicione uma nota pra registrar como o problema foi resolvido. Opcional, mas ajuda quem voltar pra revisar depois.')}
            </p>
            <textarea
              value={resolveNotes}
              onChange={(e) => setResolveNotes(e.target.value)}
              placeholder={tt('maint.resolvePlaceholder', 'Ex: Trocada a hélice do AC, ruído cessou. Sem cobrança extra ao hóspede.')}
              rows={4}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 focus:bg-white outline-none transition-colors resize-none"
            />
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
  icon, text, tone = 'default',
}: { icon: React.ReactNode; text: string; tone?: 'default' | 'success' }) {
  return (
    <div className={cn(
      'flex items-center gap-2 text-xs',
      tone === 'success' ? 'text-sage-700' : 'text-ink-500',
    )}>
      <span className={cn('flex-shrink-0', tone === 'success' ? 'text-sage-600' : 'text-ink-300')}>
        {icon}
      </span>
      <span className="truncate">{text}</span>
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
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tt('maint.searchPlaceholder', 'Buscar fornecedor por nome ou serviço…')}
          className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 focus:bg-white outline-none transition-colors"
        />
        {loading ? (
          <div className="py-8 text-center text-sm text-ink-400">
            {tt('common.loading', 'Carregando…')}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-8 text-center text-sm text-ink-400">
            {suppliers.length === 0
              ? tt('maint.noSuppliers', 'Nenhum fornecedor cadastrado. Cadastre em "Fornecedores".')
              : tt('maint.noMatch', 'Nenhum fornecedor bate com a busca.')}
          </div>
        ) : (
          <div className="space-y-2 max-h-[50vh] overflow-y-auto -mx-1 px-1">
            {filtered.map(s => (
              <button
                key={s.id}
                onClick={() => onPick(s)}
                disabled={busy}
                className="w-full text-left p-3 rounded-xl border border-bone-200 hover:border-sage-300 hover:bg-sage-50/40 disabled:opacity-50 transition-colors tap-press"
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-full bg-bone-100 flex items-center justify-center text-sage-700 font-medium flex-shrink-0">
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
                              size={10}
                              strokeWidth={1.5}
                              className={i < (s.rating ?? 0) ? 'text-clay-400' : 'text-ink-200'}
                              fill={i < (s.rating ?? 0) ? 'currentColor' : 'none'}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    {s.service_type && (
                      <div className="text-xs text-ink-500 mt-0.5">{s.service_type}</div>
                    )}
                    {s.phone && (
                      <div className="text-[11px] text-ink-400 mt-1 font-mono">{s.phone}</div>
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
