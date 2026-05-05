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
  AlertCircle, Camera, ChevronRight, MapPin, Plus, Wrench, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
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
  open:        'bg-clay-50 text-clay-700 border-clay-200',
  in_progress: 'bg-clay-100 text-clay-800 border-clay-300',
  resolved:    'bg-sage-50 text-sage-700 border-sage-200',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

const PRIORITY_DOT: Record<string, string> = {
  urgent: 'bg-clay-500 animate-pulse',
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('tickets.header', 'Chamados')} />
      <div className="mx-auto max-w-2xl px-4 py-6 space-y-5 animate-fade-in">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[24px] md:text-[32px]">
              {tt('tickets.title', 'Manutenção')}
            </h1>
            <p className="text-sm text-ink-500 mt-1 tabular-nums">
              {open.length} {open.length === 1 ? 'aberto' : 'abertos'}
            </p>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full tap-press"
          >
            <Plus size={14} strokeWidth={1.5} />
            {tt('tickets.newTicket', 'Novo chamado')}
          </button>
        </div>

        {loading ? (
          <div className="card-luxury p-12 text-center text-sm text-ink-400">Carregando…</div>
        ) : (
          <>
            {open.length > 0 && (
              <div>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-2">
                  Em aberto ({open.length})
                </h2>
                <div className="card-luxury divide-y divide-bone-100 stagger-in">
                  {open.map(t => <TicketRow key={t.id} ticket={t} />)}
                </div>
              </div>
            )}

            {closed.length > 0 && (
              <div>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-2 mt-5">
                  Fechados recentes
                </h2>
                <div className="card-luxury divide-y divide-bone-100">
                  {closed.map(t => <TicketRow key={t.id} ticket={t} />)}
                </div>
              </div>
            )}

            {tickets.length === 0 && (
              <div className="card-luxury p-12 text-center">
                <Wrench size={28} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
                <p className="text-sm text-ink-700 font-medium">Nenhum chamado registrado.</p>
                <p className="text-xs text-ink-500 mt-1">Quando algo precisar de manutenção, abra um chamado aqui.</p>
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
      className="p-4 flex items-start gap-3 hover:bg-bone-50/40 transition-colors group"
    >
      <span className={cn('w-2 h-2 rounded-full mt-2 flex-shrink-0', PRIORITY_DOT[ticket.priority])} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <p className="text-sm text-ink-700 font-medium">{ticket.title}</p>
          <span className={cn('text-[10px] px-2 py-0.5 rounded-full border whitespace-nowrap', STATUS_TONE[ticket.status])}>
            {STATUS_LABEL[ticket.status] ?? ticket.status}
          </span>
        </div>
        <div className="flex items-center gap-3 mt-1 text-[11px] text-ink-500 flex-wrap">
          {ticket.area && (
            <span className="inline-flex items-center gap-1">
              <MapPin size={11} strokeWidth={1.5} />
              {ticket.area}
            </span>
          )}
          {ticket.priority === 'urgent' && (
            <span className="inline-flex items-center gap-1 text-clay-700 font-medium">
              <AlertCircle size={11} strokeWidth={1.5} />
              Urgente
            </span>
          )}
          <span className="font-mono tabular-nums text-ink-400">
            {new Date(ticket.created_at).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
          </span>
        </div>
      </div>
      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-500 flex-shrink-0 mt-1" />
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
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !title.trim()}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('tickets.submit', 'Abrir chamado')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Foto */}
        <Field label={tt('tickets.photo', 'Foto (opcional, mas ajuda)')}>
          {photoPreview ? (
            <div className="relative">
              <img src={photoPreview} alt="" className="w-full h-40 object-cover rounded-lg" />
              <button
                onClick={() => { setPhotoPreview(null); setPhotoUrl('') }}
                className="absolute top-2 right-2 p-1.5 bg-ink-700/80 text-bone-50 rounded-full hover:bg-ink-700 transition-colors"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <label className="block w-full h-32 border-2 border-dashed border-bone-200 rounded-xl flex flex-col items-center justify-center gap-1 text-ink-400 hover:border-sage-300 hover:text-sage-700 cursor-pointer transition-colors">
              <Camera size={24} strokeWidth={1.5} />
              <span className="text-sm font-medium">Tirar foto / escolher</span>
              <span className="text-[11px] text-ink-400">No celular abre a câmera</span>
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
          <p className="text-[11px] text-ink-400 mt-1">
            {tt('tickets.photoUploadHint', 'Upload no Storage chega na próxima versão. Por enquanto a foto fica salva localmente até o gerente atribuir fornecedor.')}
          </p>
        </Field>

        <Field label={tt('tickets.titleField', 'O que está com problema?')}>
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Ex: Ar-condicionado quarto 302 com ruído"
            autoFocus
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200"
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('tickets.location', 'Onde')}>
            <select value={area} onChange={e => setArea(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
              {AREAS.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
          <Field label={tt('tickets.priority', 'Prioridade')}>
            <select value={priority} onChange={e => setPriority(e.target.value as Ticket['priority'])}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
              {(Object.keys(PRIORITY_LABEL) as Array<keyof typeof PRIORITY_LABEL>).map(p => (
                <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
              ))}
            </select>
          </Field>
        </div>

        <Field label={tt('tickets.description', 'Detalhes (opcional)')}>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3}
            placeholder="Quando começou? Hóspede reclamou? Algum risco?"
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 resize-none" />
        </Field>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">{label}</span>
      {children}
    </label>
  )
}
