'use client'

/**
 * Event detail — tabs: Overview / Proposta / Contrato / Quartos / Faturamento.
 *
 * Sprint 31+32.
 */
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Calendar, Users, MapPin, Wallet, Plus, X, Trash2,
  FileText, Send, CheckCircle2, BedDouble, Receipt, Edit3, Heart,
  Briefcase, Cake, Mic2, Building2, Clock,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type ProposalItem = { kind: string; description: string; qty: number; unit_price: number; total: number }
type Proposal = {
  id: string; version: number; status: string;
  subtotal: number; discount: number; total: number;
  valid_until: string | null; sent_at: string | null; accepted_at: string | null;
  items: ProposalItem[]; notes: string | null; created_at: string;
}
type Contract = {
  id: string; status: string; total: number; terms: string;
  payment_terms: string | null; cancellation_terms: string | null;
  signed_by_name: string | null; signed_by_doc: string | null; signed_at: string | null;
} | null
type RoomBlock = {
  id: string; qty: number; qty_picked_up: number;
  check_in: string; check_out: string;
  rate_amount: number; total_amount: number; status: string;
  room_type_name: string;
}
type InvoiceItem = {
  id: string; kind: string; description: string;
  qty: number; unit_price: number; total: number; status: string;
  folio_id: string | null;
}
type EventDetail = {
  id: string; name: string; kind: string; status: string;
  start_date: string; end_date: string;
  start_time: string | null; end_time: string | null;
  expected_pax: number; actual_pax: number | null;
  organizer_name: string; organizer_company: string | null;
  organizer_email: string | null; organizer_phone: string | null; organizer_doc: string | null;
  layout: string | null; notes: string | null; special_requests: string | null;
  estimated_total: number; contracted_total: number;
  invoiced_total: number; paid_total: number;
  venue: { id: string; name: string; capacity_max: number; daily_rate: number; features: string[] } | null;
  sales_rep: { id: string; name: string } | null;
  venue_dates: string[];
  proposals: Proposal[]; contract: Contract;
  room_blocks: RoomBlock[]; invoice_items: InvoiceItem[];
}

type RoomType = { id: string; name: string; default_price: number | null }

type Tab = 'overview' | 'proposal' | 'contract' | 'rooms' | 'billing'

const KIND_ICONS: Record<string, React.ReactNode> = {
  wedding: <Heart size={20} strokeWidth={1.5} />,
  corporate: <Briefcase size={20} strokeWidth={1.5} />,
  birthday: <Cake size={20} strokeWidth={1.5} />,
  meeting: <Users size={20} strokeWidth={1.5} />,
  workshop: <Mic2 size={20} strokeWidth={1.5} />,
}

const KIND_LABELS: Record<string, string> = {
  wedding: 'Casamento', corporate: 'Corporativo', birthday: 'Aniversário',
  meeting: 'Reunião', workshop: 'Workshop', social: 'Social',
  gala: 'Gala', retreat: 'Retreat', press: 'Imprensa', other: 'Outro',
}

const ITEM_KINDS = [
  { id: 'venue_rental', label: 'Aluguel salão' },
  { id: 'catering', label: 'Catering' },
  { id: 'av', label: 'AV / Som / Luz' },
  { id: 'accommodation', label: 'Hospedagem' },
  { id: 'open_bar', label: 'Open bar' },
  { id: 'staff', label: 'Equipe' },
  { id: 'decoration', label: 'Decoração' },
  { id: 'extra', label: 'Extra' },
  { id: 'other', label: 'Outro' },
]

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function fmtDate(s: string): string {
  return new Date(s + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short', year: 'numeric' })
}
function statusLabel(s: string): string {
  return s === 'inquiry' ? 'Avaliação' : s === 'proposal_sent' ? 'Proposta enviada' :
    s === 'negotiating' ? 'Negociando' : s === 'confirmed' ? 'Confirmado' :
    s === 'contract_signed' ? 'Contrato assinado' : s === 'executed' ? 'Realizado' :
    s === 'cancelled' ? 'Cancelado' : s
}
function itemKindLabel(k: string) { return ITEM_KINDS.find(x => x.id === k)?.label || k }

export default function EventDetailPage() {
  const params = useParams<{ id: string }>()
  const eventId = params?.id
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()

  const [tab, setTab] = useState<Tab>('overview')
  const [loading, setLoading] = useState(true)
  const [evt, setEvt] = useState<EventDetail | null>(null)
  const [showNewProposal, setShowNewProposal] = useState(false)
  const [showNewContract, setShowNewContract] = useState(false)
  const [showNewRoomBlock, setShowNewRoomBlock] = useState(false)
  const [showNewInvoiceItem, setShowNewInvoiceItem] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !eventId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('mice_get_event', { p_event_id: eventId })
      if (!error && data) {
        const r = data as { ok: boolean; event?: EventDetail; error?: string }
        if (!r.ok) { toast.error(r.error || 'Evento não encontrado'); return }
        setEvt(r.event ?? null)
      }
    } finally {
      setLoading(false)
    }
  }, [authLoading, currentUser, eventId])

  usePageBootstrap(load, setLoading)

  if (loading || !evt) {
    return (
      <div className="page-enter">
        <Header title={tt('nav.events', 'Evento')} />
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10">
          <div className="space-y-3" aria-busy="true"><div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[0, 1, 2, 3].map(i => <div key={i} className="h-24 rounded-[20px] skeleton-shimmer" />)}</div><div className="h-64 rounded-[20px] skeleton-shimmer" /><p className="mono-label text-center">Carregando…</p></div>
        </div>
      </div>
    )
  }

  const currentProposal = evt.proposals.find(p => p.status === 'sent' || p.status === 'draft' || p.status === 'accepted')

  return (
    <div className="page-enter">
      <Header title={evt.name} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/events"
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3">
          <ArrowLeft size={13} strokeWidth={1.5} /> Eventos
        </Link>

        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 glass-subtle !rounded-full text-sage-700 flex items-center justify-center shrink-0 mt-1">
              {KIND_ICONS[evt.kind] || <Building2 size={20} strokeWidth={1.5} />}
            </div>
            <div>
              <p className="kicker">{KIND_LABELS[evt.kind] || evt.kind} · {statusLabel(evt.status)}</p>
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
                {evt.name}
              </h1>
              <p className="font-mono text-[12px] text-ink-400 mt-2 tabular-nums">
                {fmtDate(evt.start_date)}
                {evt.end_date !== evt.start_date && <> – {fmtDate(evt.end_date)}</>}
                {' · '}{evt.expected_pax} pax
                {evt.venue && <> · {evt.venue.name}</>}
              </p>
            </div>
          </div>
          <div className="text-right">
            <div className="mono-label">
              {Number(evt.contracted_total) > 0 ? 'contratado' : 'estimado'}
            </div>
            <CountUp
              value={Number(evt.contracted_total || evt.estimated_total) || 0}
              format={fmtBRL}
              className="block font-display text-[30px] md:text-[36px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums mt-1.5"
            />
          </div>
        </Reveal>

        {/* Tabs */}
        <div className="glass-subtle !rounded-full p-1 inline-flex gap-1 max-w-full overflow-x-auto" role="tablist">
          {[
            { id: 'overview' as Tab, label: 'Visão geral', count: undefined as number | undefined },
            { id: 'proposal' as Tab, label: 'Propostas', count: evt.proposals.length },
            { id: 'contract' as Tab, label: 'Contrato', count: undefined },
            { id: 'rooms' as Tab, label: 'Quartos', count: evt.room_blocks.length },
            { id: 'billing' as Tab, label: 'Faturamento', count: evt.invoice_items.length },
          ].map(b => {
            const active = tab === b.id
            return (
              <button key={b.id} onClick={() => setTab(b.id)} role="tab" aria-selected={active}
                className={cn(
                  'relative px-4 py-2 text-sm rounded-full whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                  active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700'
                )}>
                {active && (
                  <ActivePill layoutId="event-detail-tab" className="mh-nav-pill" />
                )}
                <span className="relative inline-flex items-center gap-1.5">
                  {b.label}
                  {b.count !== undefined && <span className="font-mono text-[10px] tabular-nums text-ink-400">{b.count}</span>}
                </span>
              </button>
            )
          })}
        </div>

        {/* Overview */}
        {tab === 'overview' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 animate-fade-in">
            <div className="md:col-span-2 space-y-4">
              <div className="card-luxury p-5 md:p-6 space-y-4">
                <h3 className="font-display text-xl text-ink-700">Detalhes</h3>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <Field label="Datas" value={
                    <>
                      <Calendar size={14} strokeWidth={1.5} className="inline mr-1" />
                      {fmtDate(evt.start_date)}
                      {evt.end_date !== evt.start_date && <> – {fmtDate(evt.end_date)}</>}
                    </>
                  } />
                  <Field label="Pax" value={`${evt.expected_pax}${evt.actual_pax ? ` (real: ${evt.actual_pax})` : ''}`} />
                  <Field label="Status" value={statusLabel(evt.status)} />
                  <Field label="Tipo" value={KIND_LABELS[evt.kind] || evt.kind} />
                  {evt.venue && (
                    <>
                      <Field label="Salão" value={
                        <>
                          <MapPin size={14} strokeWidth={1.5} className="inline mr-1" />
                          {evt.venue.name}
                        </>
                      } />
                      <Field label="Layout" value={evt.layout || '—'} />
                    </>
                  )}
                </div>
              </div>

              {(evt.notes || evt.special_requests) && (
                <div className="card-luxury p-5">
                  <h3 className="font-display text-xl text-ink-700 mb-3">Observações</h3>
                  {evt.notes && <p className="text-sm text-ink-700 whitespace-pre-wrap">{evt.notes}</p>}
                  {evt.special_requests && (
                    <p className="text-sm text-ink-700 whitespace-pre-wrap mt-3 rounded-[12px] border border-clay-200 bg-clay-50 px-3 py-2">
                      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-clay-600 block mb-1">Pedidos especiais</span>
                      {evt.special_requests}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="card-luxury p-5">
                <h3 className="font-display text-xl text-ink-700 mb-3">Organizador</h3>
                <div className="space-y-1.5 text-sm">
                  <div className="font-medium text-ink-700">{evt.organizer_name}</div>
                  {evt.organizer_company && <div className="text-ink-500">{evt.organizer_company}</div>}
                  {evt.organizer_email && <div className="text-ink-500 text-[13px]">{evt.organizer_email}</div>}
                  {evt.organizer_phone && <div className="text-ink-500 text-[13px] font-mono tabular-nums">{evt.organizer_phone}</div>}
                  {evt.organizer_doc && <div className="text-ink-400 text-[10px] font-mono">{evt.organizer_doc}</div>}
                </div>
              </div>

              <div className="card-luxury p-5">
                <h3 className="font-display text-xl text-ink-700 mb-3">Financeiro</h3>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span className="text-ink-500">Estimado</span><span className="font-mono tabular-nums text-ink-700">{fmtBRL(Number(evt.estimated_total))}</span></div>
                  <div className="flex justify-between"><span className="text-ink-500">Contratado</span><span className="font-mono tabular-nums text-ink-700 font-medium">{fmtBRL(Number(evt.contracted_total))}</span></div>
                  <div className="flex justify-between"><span className="text-ink-500">Faturado</span><span className="font-mono tabular-nums text-ink-700">{fmtBRL(Number(evt.invoiced_total))}</span></div>
                  <div className="flex justify-between pt-2 border-t border-cc-border"><span className="text-sage-700 font-medium">Pago</span><span className="font-mono tabular-nums text-sage-700 font-medium">{fmtBRL(Number(evt.paid_total))}</span></div>
                  {Number(evt.contracted_total) > 0 && (
                    <div className="pt-1">
                      <div className="h-1.5 rounded-full bg-bone-200 overflow-hidden">
                        <div className="h-full rounded-full bg-sage-400 transition-[width] duration-mh-slow ease-mh"
                          style={{ width: `${Math.min(100, (Number(evt.paid_total) / Number(evt.contracted_total)) * 100)}%` }} />
                      </div>
                      <div className="mono-label mt-1.5">{Math.round(Math.min(100, (Number(evt.paid_total) / Number(evt.contracted_total)) * 100))}% recebido</div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Proposta */}
        {tab === 'proposal' && (
          <div className="space-y-4 animate-fade-in">
            <div className="flex justify-between items-center gap-3 flex-wrap">
              <h2 className="font-display text-xl text-ink-700">Histórico de propostas</h2>
              {evt.status !== 'cancelled' && evt.status !== 'executed' && (
                <button onClick={() => setShowNewProposal(true)}
                  className="cc-btn-primary">
                  <Plus size={14} strokeWidth={1.5} />Nova proposta v{(evt.proposals[0]?.version ?? 0) + 1}
                </button>
              )}
            </div>
            {evt.proposals.length === 0 ? (
              <div className="card-luxury">
                <EmptyState icon={<FileText size={28} strokeWidth={1.5} />} title="Nenhuma proposta ainda." description="Monte a primeira com salão, A&B e serviços." />
              </div>
            ) : evt.proposals.map(p => (
              <ProposalCard key={p.id} proposal={p} eventId={evt.id} eventStatus={evt.status} onChange={load} />
            ))}
          </div>
        )}

        {/* Contrato */}
        {tab === 'contract' && (
          <ContractTab event={evt} onChange={load} onNew={() => setShowNewContract(true)} />
        )}

        {/* Rooms */}
        {tab === 'rooms' && (
          <RoomsTab event={evt} onChange={load} onNew={() => setShowNewRoomBlock(true)} />
        )}

        {/* Billing */}
        {tab === 'billing' && (
          <BillingTab event={evt} onChange={load} onNew={() => setShowNewInvoiceItem(true)} />
        )}
      </div>

      {showNewProposal && (
        <NewProposalModal eventId={evt.id} expectedPax={evt.expected_pax}
          venueName={evt.venue?.name} venueRate={Number(evt.venue?.daily_rate || 0)}
          startDate={evt.start_date} endDate={evt.end_date}
          onClose={() => setShowNewProposal(false)}
          onSuccess={() => { setShowNewProposal(false); load() }} />
      )}
      {showNewContract && (
        <NewContractModal event={evt}
          onClose={() => setShowNewContract(false)}
          onSuccess={() => { setShowNewContract(false); load() }} />
      )}
      {showNewRoomBlock && (
        <NewRoomBlockModal eventId={evt.id} startDate={evt.start_date} endDate={evt.end_date}
          onClose={() => setShowNewRoomBlock(false)}
          onSuccess={() => { setShowNewRoomBlock(false); load() }} />
      )}
      {showNewInvoiceItem && (
        <NewInvoiceItemModal eventId={evt.id}
          onClose={() => setShowNewInvoiceItem(false)}
          onSuccess={() => { setShowNewInvoiceItem(false); load() }} />
      )}
    </div>
  )
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">{label}</div>
      <div className="text-ink-700 mt-0.5">{value}</div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// Proposta
// ────────────────────────────────────────────────────────────────────

function ProposalCard({
  proposal, eventId, eventStatus, onChange,
}: { proposal: Proposal; eventId: string; eventStatus: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false)

  async function send() {
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_send_proposal', { p_proposal_id: proposal.id })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Proposta enviada'); onChange()
  }

  async function accept() {
    if (!confirm('Marcar proposta como aceita? Evento muda para Confirmado.')) return
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_accept_proposal', { p_proposal_id: proposal.id })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Proposta aceita · evento confirmado'); onChange()
  }

  const statusCls =
    proposal.status === 'draft' ? 'bg-bone-100 text-ink-500 border-cc-border' :
    proposal.status === 'sent' ? 'bg-clay-50 text-clay-600 border-clay-200' :
    proposal.status === 'accepted' ? 'bg-sage-100 text-sage-700 border-sage-200' :
    proposal.status === 'rejected' ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border' :
    proposal.status === 'superseded' ? 'bg-bone-200 text-ink-400 border-cc-border line-through' :
    'bg-bone-100 text-ink-400 border-cc-border'

  return (
    <div className={cn('card-luxury p-5 md:p-6', proposal.status === 'superseded' && 'opacity-50', proposal.status === 'accepted' && 'liquid-edge')}>
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <h4 className="font-display text-xl text-ink-700">Proposta <span className="font-mono text-[0.8em]">v{proposal.version}</span></h4>
            <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border', statusCls)}>
              {proposal.status === 'draft' ? 'Rascunho' :
               proposal.status === 'sent' ? 'Enviada' :
               proposal.status === 'accepted' ? 'Aceita' :
               proposal.status === 'rejected' ? 'Rejeitada' :
               proposal.status === 'superseded' ? 'Substituída' :
               proposal.status === 'expired' ? 'Expirada' : proposal.status}
            </span>
          </div>
          <div className="font-mono text-[11px] text-ink-400 mt-1 tabular-nums">
            criada {new Date(proposal.created_at).toLocaleDateString(getBcpLocaleNow())}
            {proposal.sent_at && <> · enviada {new Date(proposal.sent_at).toLocaleDateString(getBcpLocaleNow())}</>}
            {proposal.accepted_at && <> · aceita {new Date(proposal.accepted_at).toLocaleDateString(getBcpLocaleNow())}</>}
            {proposal.valid_until && <> · válida até {fmtDate(proposal.valid_until)}</>}
          </div>
        </div>
        <div className="flex gap-2">
          {proposal.status === 'draft' && (
            <button onClick={send} disabled={busy}
              className="cc-btn-secondary !px-3 !py-1.5 !text-xs">
              <Send size={12} strokeWidth={1.5} />Enviar
            </button>
          )}
          {(proposal.status === 'sent' || proposal.status === 'draft') && eventStatus !== 'cancelled' && (
            <button onClick={accept} disabled={busy}
              className="cc-btn-primary !px-3 !py-1.5 !text-xs">
              <CheckCircle2 size={12} strokeWidth={1.5} />Aceitar
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-cc-border">
              <th className="text-left px-2 py-2 mono-label">Item</th>
              <th className="text-left px-2 py-2 mono-label">Tipo</th>
              <th className="text-center px-2 py-2 mono-label">Qtd</th>
              <th className="text-right px-2 py-2 mono-label">Unit</th>
              <th className="text-right px-2 py-2 mono-label">Total</th>
            </tr>
          </thead>
          <tbody>
            {proposal.items.map((it, i) => (
              <tr key={i} className="border-b border-cc-border last:border-0">
                <td className="px-2 py-2 text-ink-700">{it.description}</td>
                <td className="px-2 py-2 text-ink-500 text-xs">{itemKindLabel(it.kind)}</td>
                <td className="px-2 py-2 text-center text-ink-500 font-mono tabular-nums">{it.qty}</td>
                <td className="px-2 py-2 text-right text-ink-500 font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(it.unit_price))}</td>
                <td className="px-2 py-2 text-right text-ink-700 font-medium font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(it.total))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-cc-border">
              <td colSpan={4} className="px-2 py-2 text-right text-ink-500">Subtotal</td>
              <td className="px-2 py-2 text-right text-ink-700 font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(proposal.subtotal))}</td>
            </tr>
            {Number(proposal.discount) > 0 && (
              <tr>
                <td colSpan={4} className="px-2 py-1 text-right text-clay-600">Desconto</td>
                <td className="px-2 py-1 text-right text-clay-600 font-mono tabular-nums whitespace-nowrap">−{fmtBRL(Number(proposal.discount))}</td>
              </tr>
            )}
            <tr>
              <td colSpan={4} className="px-2 pt-3 pb-1 text-right font-display text-lg text-ink-700">Total</td>
              <td className="px-2 pt-3 pb-1 text-right font-display text-[24px] leading-none text-ink-700 tabular-nums whitespace-nowrap">{fmtBRL(Number(proposal.total))}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {proposal.notes && (
        <div className="mt-3 pt-3 border-t border-cc-border text-xs text-ink-500 italic">
          {proposal.notes}
        </div>
      )}
    </div>
  )
}

function NewProposalModal({
  eventId, expectedPax, venueName, venueRate, startDate, endDate, onClose, onSuccess,
}: {
  eventId: string; expectedPax: number; venueName?: string; venueRate: number;
  startDate: string; endDate: string;
  onClose: () => void; onSuccess: () => void
}) {
  const [items, setItems] = useState<ProposalItem[]>(() => {
    const days = Math.max(1, Math.round(
      (new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400000) + 1)
    const seed: ProposalItem[] = []
    if (venueName && venueRate > 0) {
      seed.push({ kind: 'venue_rental', description: `${venueName} · ${days} dia(s)`, qty: days, unit_price: venueRate, total: venueRate * days })
    }
    return seed
  })
  const [discount, setDiscount] = useState('0')
  const [notes, setNotes] = useState('')
  const [validUntil, setValidUntil] = useState('')
  const [busy, setBusy] = useState(false)

  function addItem() {
    setItems([...items, { kind: 'catering', description: '', qty: 1, unit_price: 0, total: 0 }])
  }
  function updateItem(i: number, patch: Partial<ProposalItem>) {
    const next = [...items]
    next[i] = { ...next[i], ...patch }
    next[i].total = Number(next[i].qty) * Number(next[i].unit_price)
    setItems(next)
  }
  function removeItem(i: number) { setItems(items.filter((_, idx) => idx !== i)) }

  const subtotal = items.reduce((s, it) => s + Number(it.total || 0), 0)
  const total = subtotal - parseFloat(discount || '0')

  async function submit() {
    if (items.length === 0) { toast.error('Adicione ao menos 1 item'); return }
    if (items.some(i => !i.description.trim() || Number(i.unit_price) <= 0)) {
      toast.error('Preencha descrição e preço de todos os itens'); return
    }
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_create_proposal', {
      p_event_id: eventId,
      p_items: items,
      p_discount: parseFloat(discount || '0'),
      p_valid_until: validUntil || null,
      p_notes: notes.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Proposta criada'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-3xl w-full max-h-[92vh] overflow-y-auto animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Nova proposta</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-2">
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center">
              <select value={it.kind} onChange={e => updateItem(i, { kind: e.target.value })}
                className="col-span-2 input !px-2.5 !py-1.5 !text-xs">
                {ITEM_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
              </select>
              <input type="text" value={it.description} onChange={e => updateItem(i, { description: e.target.value })}
                placeholder="Descrição"
                className="col-span-5 input !px-2.5 !py-1.5 !text-xs" />
              <input type="number" min="0.01" step="0.01" value={it.qty}
                onChange={e => updateItem(i, { qty: parseFloat(e.target.value) || 0 })}
                placeholder="Qtd"
                className="col-span-1 input !px-2.5 !py-1.5 !text-xs text-right font-mono tabular-nums" />
              <input type="number" min="0" step="0.01" value={it.unit_price}
                onChange={e => updateItem(i, { unit_price: parseFloat(e.target.value) || 0 })}
                placeholder="Unit"
                className="col-span-2 input !px-2.5 !py-1.5 !text-xs text-right font-mono tabular-nums" />
              <div className="col-span-1 text-right font-mono text-[11px] font-medium tabular-nums text-ink-700">
                {fmtBRL(Number(it.total))}
              </div>
              <button onClick={() => removeItem(i)} aria-label="Remover item" className="col-span-1 justify-self-center p-1.5 rounded-full text-ink-400 hover:text-alert-soft hover:bg-alert-soft/10 transition-colors duration-mh-fast ease-mh">
                <Trash2 size={14} strokeWidth={1.5} />
              </button>
            </div>
          ))}
          <button onClick={addItem}
            className="cc-btn-ghost !px-3 !py-1.5 !text-xs mt-2">
            <Plus size={12} strokeWidth={1.5} />Adicionar item
          </button>
        </div>

        <div className="mt-4 pt-4 border-t border-cc-border grid grid-cols-2 gap-3">
          <div>
            <label className="cc-label">Desconto</label>
            <input type="number" min="0" step="0.01" value={discount}
              onChange={e => setDiscount(e.target.value)}
              className="input !py-2.5 !text-sm" />
          </div>
          <div>
            <label className="cc-label">Válida até</label>
            <input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)}
              className="input !py-2.5 !text-sm" />
          </div>
          <div className="col-span-2">
            <label className="cc-label">Observações</label>
            <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
              className="input !py-2.5 !text-sm" />
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-cc-border flex items-center justify-between">
          <div>
            <div className="font-mono text-[11px] text-ink-400 tabular-nums">Subtotal {fmtBRL(subtotal)}{Number(discount) > 0 && <> · desconto {fmtBRL(Number(discount))}</>}</div>
            <div className="font-display text-[28px] leading-tight text-ink-700 tabular-nums">{fmtBRL(total)}</div>
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="cc-btn-ghost">Cancelar</button>
            <button onClick={submit} disabled={busy}
              className="cc-btn-primary">
              {busy ? 'Criando…' : 'Criar rascunho'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// Contract
// ────────────────────────────────────────────────────────────────────

function ContractTab({
  event, onChange, onNew,
}: { event: EventDetail; onChange: () => void; onNew: () => void }) {
  if (!event.contract) {
    return (
      <div className="card-luxury animate-fade-in">
        <EmptyState
          icon={<FileText size={28} strokeWidth={1.5} />}
          title="Nenhum contrato gerado."
          meta={event.proposals.some(p => p.status === 'accepted') ? undefined : 'requer uma proposta aceita'}
          action={event.proposals.some(p => p.status === 'accepted') ? (
            <button onClick={onNew} className="cc-btn-primary">
              <Plus size={14} strokeWidth={1.5} />Gerar contrato
            </button>
          ) : undefined}
        />
      </div>
    )
  }

  const c = event.contract
  return (
    <div className={cn('card-luxury p-5 md:p-6 animate-fade-in', c.status === 'signed' && 'liquid-edge')}>
      <div className="flex items-start justify-between gap-3 mb-5 flex-wrap">
        <div>
          <h3 className="font-display text-xl text-ink-700 inline-flex items-center gap-2 flex-wrap">
            <FileText size={18} strokeWidth={1.5} />
            Contrato
            <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border font-sans',
              c.status === 'signed' ? 'bg-sage-100 text-sage-700 border-sage-200' :
              c.status === 'pending_signature' ? 'bg-clay-50 text-clay-600 border-clay-200' :
              'bg-bone-100 text-ink-400 border-cc-border')}>
              {c.status === 'signed' ? 'Assinado' :
               c.status === 'pending_signature' ? 'Pendente assinatura' :
               c.status === 'cancelled' ? 'Cancelado' : c.status}
            </span>
          </h3>
        </div>
        <div className="text-right">
          <div className="font-display text-[28px] leading-none text-ink-700 tabular-nums">{fmtBRL(Number(c.total))}</div>
        </div>
      </div>
      <div className="max-w-none text-ink-700">
        <div className="text-sm leading-relaxed whitespace-pre-wrap mb-4 rounded-[14px] bg-bone-100 px-4 py-3">{c.terms}</div>
        {c.payment_terms && (
          <div className="mt-4">
            <div className="kicker !text-[10px] mb-1">Condições de pagamento</div>
            <p className="text-sm">{c.payment_terms}</p>
          </div>
        )}
        {c.cancellation_terms && (
          <div className="mt-4">
            <div className="kicker !text-[10px] mb-1">Política de cancelamento</div>
            <p className="text-sm">{c.cancellation_terms}</p>
          </div>
        )}
      </div>
      {c.status !== 'signed' && c.status !== 'cancelled' && (
        <SignContractForm contractId={c.id} defaultName={event.organizer_name} defaultDoc={event.organizer_doc || ''} onSigned={onChange} />
      )}
      {c.status === 'signed' && c.signed_by_name && (
        <div className="mt-5 pt-5 border-t border-cc-border">
          <div className="kicker !text-[10px] mb-1">Assinado por</div>
          <div className="text-sm text-ink-700">{c.signed_by_name}</div>
          {c.signed_by_doc && <div className="text-[11px] text-ink-400 font-mono">{c.signed_by_doc}</div>}
          {c.signed_at && (
            <div className="font-mono text-[11px] text-ink-400 mt-1 tabular-nums">
              {new Date(c.signed_at).toLocaleString(getBcpLocaleNow())}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Registra a assinatura de um contrato pendente (mice_sign_contract):
// contrato → assinado, evento → contrato assinado.
function SignContractForm({ contractId, defaultName, defaultDoc, onSigned }: {
  contractId: string; defaultName: string; defaultDoc: string; onSigned: () => void
}) {
  const [name, setName] = useState(defaultName)
  const [doc, setDoc] = useState(defaultDoc)
  const [busy, setBusy] = useState(false)

  async function sign() {
    if (!name.trim() || !doc.trim()) { toast.error('Informe nome e documento de quem assina'); return }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('mice_sign_contract', {
        p_contract_id: contractId, p_signed_by_name: name.trim(), p_signed_by_doc: doc.trim(),
      })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error('Não foi possível registrar a assinatura. Tente de novo em um momento.'); return }
      toast.success('Contrato assinado')
      onSigned()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-5 pt-5 border-t border-cc-border space-y-3">
      <div className="kicker !text-[10px]">Registrar assinatura</div>
      <div className="grid gap-2 sm:grid-cols-[1fr_200px_auto]">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Nome de quem assina" aria-label="Nome de quem assina" className="input !py-2 !text-sm" />
        <input value={doc} onChange={e => setDoc(e.target.value)} placeholder="CPF ou CNPJ" aria-label="Documento" className="input !py-2 !text-sm font-mono" />
        <button type="button" onClick={sign} disabled={busy} className="cc-btn-secondary">
          <FileText size={14} strokeWidth={1.5} />{busy ? 'Registrando…' : 'Assinado'}
        </button>
      </div>
    </div>
  )
}

function NewContractModal({ event, onClose, onSuccess }: {
  event: EventDetail; onClose: () => void; onSuccess: () => void
}) {
  const accepted = event.proposals.find(p => p.status === 'accepted')
  const [terms, setTerms] = useState(
    `Contrato de prestação de serviços para realização de "${event.name}" ` +
    `em ${fmtDate(event.start_date)}${event.end_date !== event.start_date ? ` – ${fmtDate(event.end_date)}` : ''} ` +
    `conforme proposta v${accepted?.version} aceita. ` +
    `Inclui ${event.venue?.name ? `espaço ${event.venue.name}, ` : ''}serviços e itens listados.`
  )
  const [paymentTerms, setPaymentTerms] = useState('40% sinal na assinatura · 60% até 7 dias antes do evento')
  const [cancellationTerms, setCancellationTerms] = useState('Cancelamento até 60 dias: 70% retenção. 60-30 dias: 85%. Menos de 30: 100%.')
  const [signedByName, setSignedByName] = useState(event.organizer_name)
  const [signedByDoc, setSignedByDoc] = useState(event.organizer_doc || '')
  const [signNow, setSignNow] = useState(true)
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!accepted) { toast.error('Sem proposta aceita'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_create_contract', {
      p_event_id: event.id,
      p_proposal_id: accepted.id,
      p_terms: terms,
      p_payment_terms: paymentTerms || null,
      p_cancellation_terms: cancellationTerms || null,
      p_signed_by_name: signNow ? signedByName : null,
      p_signed_by_doc: signNow ? signedByDoc : null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Contrato criado'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-2xl w-full max-h-[92vh] overflow-y-auto animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Gerar contrato · {fmtBRL(Number(accepted?.total || 0))}</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar"><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="cc-label">Termos</label>
            <textarea value={terms} onChange={e => setTerms(e.target.value)} rows={4}
              className="input !py-2.5 !text-sm" />
          </div>
          <div>
            <label className="cc-label">Pagamento</label>
            <input type="text" value={paymentTerms} onChange={e => setPaymentTerms(e.target.value)}
              className="input !py-2.5 !text-sm" />
          </div>
          <div>
            <label className="cc-label">Cancelamento</label>
            <input type="text" value={cancellationTerms} onChange={e => setCancellationTerms(e.target.value)}
              className="input !py-2.5 !text-sm" />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-700 cursor-pointer">
            <input type="checkbox" checked={signNow} onChange={e => setSignNow(e.target.checked)} />
            Marcar como assinado agora
          </label>
          {signNow && (
            <div className="grid grid-cols-2 gap-3 pl-6">
              <div>
                <label className="cc-label">Nome</label>
                <input type="text" value={signedByName} onChange={e => setSignedByName(e.target.value)}
                  className="input !py-2.5 !text-sm" />
              </div>
              <div>
                <label className="cc-label">CPF/CNPJ</label>
                <input type="text" value={signedByDoc} onChange={e => setSignedByDoc(e.target.value)}
                  className="input !py-2.5 !text-sm" />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-4 border-t border-cc-border">
            <button onClick={onClose} className="cc-btn-ghost">Cancelar</button>
            <button onClick={submit} disabled={busy}
              className="cc-btn-primary">
              {busy ? 'Salvando…' : signNow ? 'Gerar e marcar assinado' : 'Gerar (não assinado)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// Rooms
// ────────────────────────────────────────────────────────────────────

function RoomsTab({ event, onChange, onNew }: { event: EventDetail; onChange: () => void; onNew: () => void }) {
  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex justify-between items-center gap-3 flex-wrap">
        <h2 className="font-display text-xl text-ink-700">Bloco de quartos</h2>
        <button onClick={onNew}
          className="cc-btn-primary">
          <Plus size={14} strokeWidth={1.5} />Bloquear quartos
        </button>
      </div>
      {event.room_blocks.length === 0 ? (
        <div className="card-luxury">
          <EmptyState icon={<BedDouble size={28} strokeWidth={1.5} />} title="Nenhum bloco de quartos." meta="bloqueie inventário para os convidados" />
        </div>
      ) : (
        <div className="card-luxury overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-cc-border">
              <tr>
                <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Tipo</th>
                <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Qtd</th>
                <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Pickup</th>
                <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Check-in</th>
                <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Check-out</th>
                <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Diária</th>
                <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Total</th>
                <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody>
              {event.room_blocks.map(b => (
                <tr key={b.id} className="border-b border-cc-border last:border-0">
                  <td className="px-3 py-2 text-ink-700">{b.room_type_name}</td>
                  <td className="px-3 py-2 text-center text-ink-700 font-mono tabular-nums">{b.qty}</td>
                  <td className="px-3 py-2 text-center font-mono tabular-nums text-sage-700 font-medium">{b.qty_picked_up}/{b.qty}</td>
                  <td className="px-3 py-2 text-ink-500 font-mono text-[12px] tabular-nums whitespace-nowrap">{fmtDate(b.check_in)}</td>
                  <td className="px-3 py-2 text-ink-500 font-mono text-[12px] tabular-nums whitespace-nowrap">{fmtDate(b.check_out)}</td>
                  <td className="px-3 py-2 text-right text-ink-500 font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(b.rate_amount))}</td>
                  <td className="px-3 py-2 text-right font-medium text-ink-700 font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(b.total_amount))}</td>
                  <td className="px-3 py-2 text-center">
                    <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap',
                      b.status === 'blocked' ? 'bg-clay-50 text-clay-600 border-clay-200' :
                      b.status === 'converted' ? 'bg-sage-50 text-sage-700 border-sage-200' :
                      'bg-bone-100 text-ink-400 border-cc-border')}>
                      {b.status === 'blocked' ? 'Bloqueado' :
                       b.status === 'converted' ? 'Convertido' :
                       b.status === 'released' ? 'Liberado' : 'Expirado'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function NewRoomBlockModal({
  eventId, startDate, endDate, onClose, onSuccess,
}: { eventId: string; startDate: string; endDate: string; onClose: () => void; onSuccess: () => void }) {
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [form, setForm] = useState({
    room_type_id: '', qty: '5',
    check_in: startDate, check_out: endDate,
    rate_amount: '650',
  })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('room_types').select('id, name, default_price').eq('active', true)
      setRoomTypes((data ?? []) as RoomType[])
      if (data?.[0] && !form.room_type_id) {
        setForm(f => ({ ...f, room_type_id: data[0].id, rate_amount: String(data[0].default_price ?? 650) }))
      }
    })()
  }, [])

  async function submit() {
    if (!form.room_type_id) { toast.error('Selecione tipo de quarto'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_add_room_block', {
      p_event_id: eventId,
      p_room_type_id: form.room_type_id,
      p_qty: parseInt(form.qty) || 1,
      p_check_in: form.check_in,
      p_check_out: form.check_out,
      p_rate_amount: parseFloat(form.rate_amount) || 0,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Bloco criado'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-md w-full max-h-[92vh] overflow-y-auto animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Bloquear quartos</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar"><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="cc-label">Tipo de quarto</label>
            <select value={form.room_type_id} onChange={e => {
              const rt = roomTypes.find(r => r.id === e.target.value)
              setForm({ ...form, room_type_id: e.target.value, rate_amount: String(rt?.default_price ?? form.rate_amount) })
            }}
              className="input !py-2.5 !text-sm">
              {roomTypes.map(rt => (
                <option key={rt.id} value={rt.id}>{rt.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="cc-label">Qtd</label>
              <input type="number" min="1" value={form.qty}
                onChange={e => setForm({ ...form, qty: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Diária</label>
              <input type="number" min="0" step="0.01" value={form.rate_amount}
                onChange={e => setForm({ ...form, rate_amount: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Check-in</label>
              <input type="date" value={form.check_in}
                onChange={e => setForm({ ...form, check_in: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Check-out</label>
              <input type="date" value={form.check_out}
                onChange={e => setForm({ ...form, check_out: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-4 border-t border-cc-border">
            <button onClick={onClose} className="cc-btn-ghost">Cancelar</button>
            <button onClick={submit} disabled={busy}
              className="cc-btn-primary">
              {busy ? 'Salvando…' : 'Bloquear'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────
// Billing
// ────────────────────────────────────────────────────────────────────

function BillingTab({ event, onChange, onNew }: { event: EventDetail; onChange: () => void; onNew: () => void }) {
  const total = event.invoice_items.reduce((s, i) => s + Number(i.total || 0), 0)
  const paid = event.invoice_items.filter(i => i.status === 'paid').reduce((s, i) => s + Number(i.total || 0), 0)
  const pending = event.invoice_items.filter(i => i.status === 'pending').reduce((s, i) => s + Number(i.total || 0), 0)

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex justify-between items-center gap-3 flex-wrap">
        <h2 className="font-display text-xl text-ink-700">Faturamento</h2>
        <button onClick={onNew}
          className="cc-btn-primary">
          <Plus size={14} strokeWidth={1.5} />Adicionar item
        </button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="card-luxury p-4 md:p-5">
          <div className="kicker !text-[10px]">Total</div>
          <CountUp value={total} format={fmtBRL} className="block font-display text-[22px] md:text-[28px] leading-none mt-2.5 tabular-nums text-ink-700" />
        </div>
        <div className="card-luxury p-4 md:p-5">
          <div className="kicker !text-[10px]">Pago</div>
          <CountUp value={paid} format={fmtBRL} className="block font-display text-[22px] md:text-[28px] leading-none mt-2.5 tabular-nums text-sage-700" />
        </div>
        <div className={cn('card-luxury p-4 md:p-5', pending > 0 && '!border-status-attention-border')}>
          <div className="kicker !text-[10px]">A receber</div>
          <CountUp value={pending} format={fmtBRL} className={cn('block font-display text-[22px] md:text-[28px] leading-none mt-2.5 tabular-nums', pending > 0 ? 'text-status-attention-text' : 'text-ink-700')} />
        </div>
      </div>

      {event.invoice_items.length === 0 ? (
        <div className="card-luxury">
          <EmptyState icon={<Receipt size={28} strokeWidth={1.5} />} title="Nenhum item de faturamento." />
        </div>
      ) : (
        <div className="card-luxury overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-cc-border">
              <tr>
                <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Descrição</th>
                <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Tipo</th>
                <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Qtd</th>
                <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Unit</th>
                <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Total</th>
                <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody>
              {event.invoice_items.map(it => (
                <tr key={it.id} className="border-b border-cc-border last:border-0">
                  <td className="px-3 py-2 text-ink-700">{it.description}</td>
                  <td className="px-3 py-2 text-ink-500 text-xs">{itemKindLabel(it.kind)}</td>
                  <td className="px-3 py-2 text-center text-ink-500 font-mono tabular-nums">{it.qty}</td>
                  <td className="px-3 py-2 text-right text-ink-500 font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(it.unit_price))}</td>
                  <td className="px-3 py-2 text-right font-medium text-ink-700 font-mono tabular-nums whitespace-nowrap">{fmtBRL(Number(it.total))}</td>
                  <td className="px-3 py-2 text-center">
                    <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap',
                      it.status === 'paid' ? 'bg-sage-100 text-sage-700 border-sage-200' :
                      it.status === 'invoiced' ? 'bg-clay-50 text-clay-600 border-clay-200' :
                      it.status === 'pending' ? 'bg-bone-100 text-ink-500 border-cc-border' :
                      'bg-bone-200 text-ink-400 border-cc-border')}>
                      {it.status === 'pending' ? 'Pendente' :
                       it.status === 'invoiced' ? 'Faturado' :
                       it.status === 'paid' ? 'Pago' : 'Cancelado'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function NewInvoiceItemModal({
  eventId, onClose, onSuccess,
}: { eventId: string; onClose: () => void; onSuccess: () => void }) {
  const [form, setForm] = useState({
    kind: 'extra', description: '', qty: '1', unit_price: '0',
  })
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!form.description.trim()) { toast.error('Descrição obrigatória'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('mice_add_invoice_item', {
      p_event_id: eventId,
      p_kind: form.kind,
      p_description: form.description.trim(),
      p_qty: parseFloat(form.qty) || 1,
      p_unit_price: parseFloat(form.unit_price) || 0,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Item adicionado'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-md w-full max-h-[92vh] overflow-y-auto animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Adicionar item de faturamento</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar"><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="cc-label">Tipo</label>
            <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}
              className="input !py-2.5 !text-sm">
              {ITEM_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </div>
          <div>
            <label className="cc-label">Descrição</label>
            <input type="text" value={form.description}
              onChange={e => setForm({ ...form, description: e.target.value })}
              className="input !py-2.5 !text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="cc-label">Qtd</label>
              <input type="number" min="0.01" step="0.01" value={form.qty}
                onChange={e => setForm({ ...form, qty: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
            <div>
              <label className="cc-label">Preço unit</label>
              <input type="number" min="0" step="0.01" value={form.unit_price}
                onChange={e => setForm({ ...form, unit_price: e.target.value })}
                className="input !py-2.5 !text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-4 border-t border-cc-border">
            <button onClick={onClose} className="cc-btn-ghost">Cancelar</button>
            <button onClick={submit} disabled={busy}
              className="cc-btn-primary">
              {busy ? 'Salvando…' : 'Adicionar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Pílula ativa que desliza entre abas (sem animação em FX lite / reduced motion). */
function ActivePill({ layoutId, className }: { layoutId: string; className: string }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.span
      layoutId={layoutId}
      className={`absolute inset-0 rounded-full ${className}`}
      transition={mode === 'lite' || reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}
