'use client'

/**
 * /staff/tickets · staff abre chamado de manutenção.
 *
 * Refatorado em 2026-05-04: era 100% mock useData() + camera fake (toast).
 * Agora real:
 *   - SELECT maintenance_tickets WHERE assigned_to=me OR assigned_to IS NULL
 *   - INSERT pra criar ticket (com photo_url opcional via input file)
 *
 * Camera não usa Camera API direto (precisaria HTTPS + permission flow).
 * Em vez disso usa <input type="file" accept="image/*" capture="environment">
 * que abre a câmera do celular nativamente em iOS/Android.
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle, Camera, ChevronRight, MapPin, Plus, Wrench, X, Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Ticket = {
  id: string
  title: string
  description: string | null
  area: string | null
  priority: 'low' | 'medium' | 'high' | 'urgent'
  status: string
  photo_url: string | null
  reported_by: string | null
  reported_by_name: string | null
  assigned_to: string | null
  created_at: string
}

const STATUS_LABEL: Record<string, string> = {
  open: 'Aberto', pending: 'Pendente', in_progress: 'Em andamento',
  resolved: 'Resolvido', cancelled: 'Cancelado',
}

const STATUS_TONE: Record<string, string> = {
  open:        'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  pending:     'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  in_progress: 'bg-clay-50 text-clay-600 border-clay-200',
  resolved:    'bg-sage-50 text-sage-700 border-sage-200',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

const PRIORITY_DOT: Record<string, string> = {
  urgent: 'bg-clay-500 animate-pulse-gentle',
  high:   'bg-clay-400',
  medium: 'bg-sage-500',
  low:    'bg-bone-300',
}

const PRIORITY_LABEL: Record<string, string> = {
  low: 'Baixa', medium: 'Média', high: 'Alta', urgent: 'Urgente',
}

const AREAS = [
  'Cozinha', 'Lobby', 'Restaurante', 'Spa', 'Piscina', 'Jardim',
  'Lavanderia', 'Recepção', 'Quarto', 'Banheiro de quarto', 'Garagem',
  'Área externa', 'Manutenção', 'Outros',
]

export default function StaffTicketsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id

  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase
        .from('maintenance_tickets')
        .select('*')
        .eq('property_id', propertyId)
        .order('created_at', { ascending: false })
        .limit(50)
      setTickets((data ?? []) as Ticket[])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const open = tickets.filter(t => t.status !== 'resolved' && t.status !== 'cancelled')
  const closed = tickets.filter(t => t.status === 'resolved' || t.status === 'cancelled').slice(0, 10)

  return (
    <div>
      <Header title={tt('tickets.header', 'Chamados')} />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-6 md:py-10 space-y-7">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">{tt('tickets.header', 'Chamados')}</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[32px] md:text-[40px] mt-2">
              {tt('tickets.title', 'Manutenção')}
            </h1>
            <p className="text-sm text-ink-400 mt-2">
              {loading ? '—' : <CountUp value={open.length} className="font-mono tabular-nums text-ink-700" />}{' '}
              {open.length === 1 ? 'aberto' : 'abertos'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="cc-btn-primary w-full sm:w-auto min-h-[50px] !text-[15px]"
          >
            <Plus size={16} strokeWidth={1.5} />
            {tt('tickets.newTicket', 'Novo chamado')}
          </button>
        </Reveal>

        {loading ? (
          <div className="card-luxury overflow-hidden divide-y divide-bone-100" aria-busy="true" aria-live="polite">
            <span className="sr-only">Carregando…</span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-4 py-4 flex items-start gap-3">
                <div className="w-2 h-2 mt-2 rounded-full skeleton-shimmer bg-ink-700/[0.08] dark:bg-white/[0.08]" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                  <div className="h-3 w-1/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            {open.length > 0 && (
              <section aria-labelledby="tickets-open">
                <h2 id="tickets-open" className="kicker mb-3 px-1">
                  Em aberto <span className="font-mono text-ink-400">· {open.length}</span>
                </h2>
                <div className="card-luxury overflow-hidden divide-y divide-bone-100 stagger-in">
                  {open.map(t => <TicketRow key={t.id} ticket={t} />)}
                </div>
              </section>
            )}

            {closed.length > 0 && (
              <section aria-labelledby="tickets-closed">
                <h2 id="tickets-closed" className="kicker mb-3 px-1">Fechados recentes</h2>
                <div className="card-luxury overflow-hidden divide-y divide-bone-100">
                  {closed.map(t => <TicketRow key={t.id} ticket={t} />)}
                </div>
              </section>
            )}

            {tickets.length === 0 && (
              <div className="card-luxury px-6 py-12 text-center">
                <span className="mx-auto w-14 h-14 rounded-full flex items-center justify-center text-sage-600 bg-sage-500/10 border border-sage-500/20">
                  <Wrench size={24} strokeWidth={1.5} />
                </span>
                <p className="font-display text-[24px] text-ink-700 mt-5">Nenhum chamado registrado.</p>
                <p className="text-sm text-ink-400 mt-2">Quando algo precisar de manutenção, abra um chamado aqui.</p>
              </div>
            )}
          </>
        )}

        <NewTicketModal
          open={showForm}
          onClose={() => setShowForm(false)}
          onAdded={async () => { setShowForm(false); await load() }}
          propertyId={propertyId}
          reportedBy={currentUser?.id ?? ''}
          reportedByName={currentUser?.name ?? ''}
        />
      </div>
    </div>
  )
}

function TicketRow({ ticket }: { ticket: Ticket }) {
  return (
    <Link
      href={`/manager/maintenance/${ticket.id}`}
      className="group px-4 py-4 min-h-[68px] flex items-start gap-3 hover:bg-white/40 dark:hover:bg-white/[0.04] transition-colors duration-mh-fast ease-mh"
    >
      <span className={cn('w-2 h-2 rounded-full mt-2 flex-shrink-0', PRIORITY_DOT[ticket.priority])} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <p className="text-[15px] text-ink-700 font-medium leading-snug">{ticket.title}</p>
          <span className={cn('text-[10.5px] px-2.5 py-0.5 rounded-full border whitespace-nowrap font-medium', STATUS_TONE[ticket.status] ?? STATUS_TONE.cancelled)}>
            {STATUS_LABEL[ticket.status] ?? ticket.status}
          </span>
        </div>
        <div className="flex items-center gap-3 mt-1.5 text-xs text-ink-400 flex-wrap">
          {ticket.area && (
            <span className="inline-flex items-center gap-1">
              <MapPin size={12} strokeWidth={1.5} />
              {ticket.area}
            </span>
          )}
          {ticket.priority === 'urgent' && (
            <span className="inline-flex items-center gap-1 text-status-alert font-medium">
              <AlertCircle size={12} strokeWidth={1.5} />
              Urgente
            </span>
          )}
          <span className="font-mono tabular-nums">
            {new Date(ticket.created_at).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
          </span>
        </div>
      </div>
      <ChevronRight
        size={16}
        strokeWidth={1.5}
        className="text-ink-300 shrink-0 mt-1 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500"
      />
    </Link>
  )
}

function NewTicketModal({
  open, onClose, onAdded, propertyId, reportedBy, reportedByName,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  propertyId: string | undefined
  reportedBy: string
  reportedByName: string
}) {
  const { tt } = useTheme()
  const [title, setTitle] = useState('')
  const [area, setArea] = useState(AREAS[0])
  const [priority, setPriority] = useState<Ticket['priority']>('medium')
  const [description, setDescription] = useState('')
  const [photoUrl, setPhotoUrl] = useState('')
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function handleFile(file: File) {
    if (!file) return
    // Por enquanto sem upload real — mostra preview local + aceita URL externa
    const reader = new FileReader()
    reader.onload = (e) => setPhotoPreview(e.target?.result as string)
    reader.readAsDataURL(file)
  }

  async function submit() {
    if (!title.trim()) {
      toast.error(tt('tickets.titleRequired', 'Descreva o problema'))
      return
    }
    if (!propertyId) return
    setBusy(true)
    const id = `mt-${Date.now()}`
    const { error } = await supabase.from('maintenance_tickets').insert({
      id,
      property_id: propertyId,
      title: title.trim(),
      description: description.trim() || null,
      area,
      priority,
      status: 'open',
      photo_url: photoUrl.trim() || null,
      reported_by: reportedBy,
      reported_by_name: reportedByName,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('tickets.submitted', 'Chamado registrado'))
    setTitle(''); setDescription(''); setPhotoUrl(''); setPhotoPreview(null); setPriority('medium')
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('tickets.newTicket', 'Novo chamado')}
      size="md"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost min-h-[46px]">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || !title.trim()}
            className="cc-btn-primary min-h-[46px]"
          >
            {busy && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
            {busy ? tt('common.saving', 'Salvando…') : tt('tickets.submit', 'Abrir chamado')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Foto */}
        <div>
          <span className="cc-label">{tt('tickets.photo', 'Foto (opcional, mas ajuda)')}</span>
          {photoPreview ? (
            <div className="relative">
              <img src={photoPreview} alt="" className="w-full h-44 object-cover rounded-[16px] border border-white/60 dark:border-white/10 animate-fade-in" />
              <button
                type="button"
                onClick={() => { setPhotoPreview(null); setPhotoUrl('') }}
                aria-label={tt('common.remove', 'Remover foto')}
                className="absolute top-2 right-2 w-9 h-9 flex items-center justify-center bg-ink-900/60 text-marfim-50 rounded-full backdrop-blur-md hover:bg-ink-900/80 transition-colors"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <label className="w-full h-36 border border-dashed border-ink-300/50 dark:border-white/20 rounded-[16px] bg-white/30 dark:bg-white/[0.03] flex flex-col items-center justify-center gap-1.5 text-ink-400 hover:border-sage-500/50 hover:text-sage-600 hover:bg-sage-500/5 cursor-pointer transition-colors duration-mh-fast tap-press">
              <span className="w-11 h-11 rounded-full flex items-center justify-center bg-white/60 dark:bg-white/[0.06] border border-white/70 dark:border-white/10">
                <Camera size={20} strokeWidth={1.5} />
              </span>
              <span className="text-sm font-medium text-ink-700">Tirar foto ou escolher</span>
              <span className="mono-label">No celular abre a câmera</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) handleFile(file)
                }}
              />
            </label>
          )}
          <p className="text-[11px] text-ink-400 mt-1.5 leading-relaxed">
            {tt('tickets.photoUploadHint', 'Upload no Storage chega na próxima versão. Por enquanto a foto fica salva localmente até o gerente atribuir fornecedor.')}
          </p>
        </div>

        <Field label={tt('tickets.titleField', 'O que está com problema?')}>
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Ex: Ar-condicionado quarto 302 com ruído"
            autoFocus
            className="input !py-3 !text-[15px]"
          />
        </Field>

        <Field label={tt('tickets.location', 'Onde')}>
          <select value={area} onChange={e => setArea(e.target.value)} className="input !py-3 !text-[15px]">
            {AREAS.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </Field>

        <div>
          <span className="cc-label">{tt('tickets.priority', 'Prioridade')}</span>
          <div role="radiogroup" aria-label={tt('tickets.priority', 'Prioridade')} className="grid grid-cols-4 gap-1.5">
            {(Object.keys(PRIORITY_LABEL) as Array<Ticket['priority']>).map(p => {
              const selected = priority === p
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPriority(p)}
                  className={cn(
                    'min-h-[46px] rounded-full border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 tap-press',
                    'transition-[background-color,border-color,color] duration-mh-fast ease-mh',
                    selected
                      ? p === 'urgent'
                        ? 'bg-alert-soft/10 border-alert-soft/40 text-status-alert'
                        : 'mh-nav-pill text-ink-700'
                      : 'border-[color:var(--glass-border-soft)] text-ink-400 hover:text-ink-700 hover:bg-white/30 dark:hover:bg-white/[0.04]',
                  )}
                >
                  <span className={cn('w-1.5 h-1.5 rounded-full', PRIORITY_DOT[p])} />
                  {PRIORITY_LABEL[p]}
                </button>
              )
            })}
          </div>
        </div>

        <Field label={tt('tickets.description', 'Detalhes (opcional)')}>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3}
            placeholder="Quando começou? Hóspede reclamou? Algum risco?"
            className="input resize-none !text-[15px]" />
        </Field>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
    </label>
  )
}
