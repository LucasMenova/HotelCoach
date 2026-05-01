'use client'

/**
 * Pre-checkins inbox — recepção valida dados que hóspede preencheu via
 * link público (/book/checkin/[token]).
 *
 * Sprint 10 gap completion: a RPC approve_pre_checkin já existia, mas
 * faltava UI pra recepção ver/aprovar/rejeitar.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  FileCheck, Clock, AlertCircle, CheckCircle2, XCircle,
  ChevronDown, ChevronUp, User as UserIcon, Calendar,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { translateRpcError } from '@/lib/rpc-errors'
import Link from 'next/link'
import { cn } from '@/lib/utils'

type PreCheckin = {
  id: string
  reservation_id: string
  property_id: string
  full_name: string
  document_type: string | null
  document_number: string | null
  date_of_birth: string | null
  email: string | null
  phone: string | null
  address: string | null
  city: string | null
  state: string | null
  country: string | null
  zip_code: string | null
  travel_purpose: string | null
  travel_origin_city: string | null
  arrival_time_estimate: string | null
  transport_means: string | null
  companions: unknown[]
  terms_accepted_at: string | null
  privacy_accepted_at: string | null
  marketing_opt_in: boolean
  submitted_at: string
  approved_at: string | null
  rejection_reason: string | null
  status: 'submitted' | 'approved' | 'rejected' | 'amended'
  // Joined dados pra mostrar contexto da reserva
  reservation_code?: string
  check_in_date?: string
  check_out_date?: string
}

type Tab = 'submitted' | 'approved' | 'all'

export default function PreCheckinsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<PreCheckin[]>([])
  const [tab, setTab] = useState<Tab>('submitted')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const { data, error } = await supabase
      .from('reservation_pre_checkin_data')
      .select(`*, reservations!inner(confirmation_code, check_in_date, check_out_date)`)
      .eq('property_id', propertyId)
      .order('submitted_at', { ascending: false })
      .limit(200)
    if (error) { toast.error(error.message); setLoading(false); return }
    const enriched = (data ?? []).map((row) => {
      const r = row as PreCheckin & { reservations?: { confirmation_code?: string; check_in_date?: string; check_out_date?: string } }
      return {
        ...r,
        reservation_code: r.reservations?.confirmation_code,
        check_in_date: r.reservations?.check_in_date,
        check_out_date: r.reservations?.check_out_date,
      }
    })
    setItems(enriched)
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

  useEffect(() => { load() }, [load])

  const filtered = items.filter(i => {
    if (tab === 'submitted') return i.status === 'submitted' || i.status === 'amended'
    if (tab === 'approved') return i.status === 'approved'
    return true
  })

  const counts = {
    submitted: items.filter(i => i.status === 'submitted' || i.status === 'amended').length,
    approved: items.filter(i => i.status === 'approved').length,
    all: items.length,
  }

  const approve = async (id: string) => {
    setBusy(true)
    const { data, error } = await supabase.rpc('approve_pre_checkin', {
      p_pre_checkin_id: id,
    })
    setBusy(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Pré-check-in aprovado · dados sincronizados com hóspede')
    await load()
  }

  const reject = async (id: string) => {
    const reason = prompt('Motivo da rejeição (será mostrado ao hóspede pra correção):')
    if (!reason || reason.trim().length < 5) return
    setBusy(true)
    const { error } = await supabase
      .from('reservation_pre_checkin_data')
      .update({ status: 'rejected', rejection_reason: reason.trim() })
      .eq('id', id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Marcado como rejeitado')
    await load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title="Pré-check-ins" />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Pré-check-ins" />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Pré-check-ins</h1>
            <p className="text-sm text-ink-500 mt-1">
              {counts.submitted === 0
                ? 'Nada pra revisar.'
                : `${counts.submitted} ${counts.submitted === 1 ? 'aguardando' : 'aguardando'} revisão`}
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="card-glass p-1 inline-flex gap-1">
          {([
            { id: 'submitted' as Tab, label: 'A revisar', count: counts.submitted },
            { id: 'approved' as Tab, label: 'Aprovados', count: counts.approved },
            { id: 'all' as Tab, label: 'Todos', count: counts.all },
          ]).map(it => (
            <button
              key={it.id}
              onClick={() => setTab(it.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm transition',
                tab === it.id ? 'bg-sage-700 text-bone-50 shadow-sm' : 'text-ink-600 hover:bg-bone-100/60',
              )}
            >
              <span>{it.label}</span>
              <span className={cn('text-[10px] font-mono', tab === it.id ? 'text-bone-50/70' : 'text-ink-400')}>
                {it.count}
              </span>
            </button>
          ))}
        </div>

        {/* List */}
        {filtered.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <FileCheck size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
            <p className="font-display text-lg text-ink-600 mb-1">Nada requer você.</p>
            <p className="text-sm text-ink-500">
              {tab === 'submitted'
                ? 'Quando hóspedes preencherem o pré-check-in, aparecem aqui.'
                : 'Nenhum registro nesta visão.'}
            </p>
          </div>
        ) : (
          <div className="card-glass divide-y divide-cc-border">
            {filtered.map(p => {
              const expanded = expandedId === p.id
              return (
                <div key={p.id} className="p-4">
                  <div className="flex items-start gap-3 flex-wrap">
                    <StatusBadge status={p.status} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-ink-700">{p.full_name}</p>
                        {p.reservation_code && (
                          <Link
                            href={`/manager/reservations/${p.reservation_id}`}
                            className="text-xs text-ink-400 font-mono hover:underline"
                          >
                            {p.reservation_code}
                          </Link>
                        )}
                      </div>
                      <div className="text-xs text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
                        {p.document_type && p.document_number && (
                          <span>{p.document_type.toUpperCase()} {p.document_number}</span>
                        )}
                        {p.email && <span>{p.email}</span>}
                        {p.phone && <span>{p.phone}</span>}
                      </div>
                      <div className="text-[11px] text-ink-400 mt-1">
                        Submetido em {new Date(p.submitted_at).toLocaleString('pt-BR')}
                        {p.check_in_date && ` · check-in ${new Date(p.check_in_date).toLocaleDateString('pt-BR')}`}
                      </div>
                      {p.rejection_reason && (
                        <p className="text-[11px] text-status-alert-text mt-1 italic">
                          Rejeição: {p.rejection_reason}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={() => setExpandedId(expanded ? null : p.id)}
                        className="p-1.5 rounded-full hover:bg-bone-100 text-ink-500"
                        title="Ver dados completos"
                      >
                        {expanded
                          ? <ChevronUp size={14} strokeWidth={1.5} />
                          : <ChevronDown size={14} strokeWidth={1.5} />}
                      </button>
                      {(p.status === 'submitted' || p.status === 'amended') && (
                        <>
                          <button
                            onClick={() => approve(p.id)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs bg-sage-700 text-bone-50 hover:bg-sage-800 transition"
                          >
                            <CheckCircle2 size={12} strokeWidth={1.5} />
                            Aprovar
                          </button>
                          <button
                            onClick={() => reject(p.id)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs text-status-alert-text hover:bg-status-alert-soft transition"
                          >
                            <XCircle size={12} strokeWidth={1.5} />
                            Rejeitar
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-3 pl-2 border-l-2 border-bone-300/60 space-y-1 text-[11px] text-ink-600">
                      {p.date_of_birth && <div><span className="text-ink-400">Nascimento:</span> {new Date(p.date_of_birth).toLocaleDateString('pt-BR')}</div>}
                      {p.travel_purpose && <div><span className="text-ink-400">Motivo:</span> {p.travel_purpose}</div>}
                      {p.travel_origin_city && <div><span className="text-ink-400">Origem:</span> {p.travel_origin_city}</div>}
                      {p.transport_means && <div><span className="text-ink-400">Transporte:</span> {p.transport_means}</div>}
                      {p.arrival_time_estimate && <div><span className="text-ink-400">Chegada estimada:</span> {p.arrival_time_estimate}</div>}
                      {p.address && <div><span className="text-ink-400">Endereço:</span> {p.address}, {p.city ?? ''} {p.state ?? ''} {p.zip_code ?? ''} {p.country ?? ''}</div>}
                      <div>
                        <span className="text-ink-400">Aceites:</span>{' '}
                        {p.terms_accepted_at && <span className="text-sage-700">termos ✓ </span>}
                        {p.privacy_accepted_at && <span className="text-sage-700">privacidade ✓ </span>}
                        {p.marketing_opt_in && <span className="text-clay-600">marketing ✓</span>}
                      </div>
                      {Array.isArray(p.companions) && p.companions.length > 0 && (
                        <div><span className="text-ink-400">Acompanhantes:</span> {p.companions.length}</div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: PreCheckin['status'] }) {
  const cfg = {
    submitted: { label: 'Aguardando', cls: 'bg-status-attention-soft text-status-attention-text border-status-attention-border', icon: <Clock size={11} strokeWidth={1.5} /> },
    amended: { label: 'Corrigido', cls: 'bg-clay-50 text-clay-700 border-clay-200', icon: <Clock size={11} strokeWidth={1.5} /> },
    approved: { label: 'Aprovado', cls: 'bg-sage-100 text-sage-800 border-sage-300', icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
    rejected: { label: 'Rejeitado', cls: 'bg-status-alert-soft text-status-alert-text border-status-alert-border', icon: <AlertCircle size={11} strokeWidth={1.5} /> },
  }[status]
  return (
    <span className={cn('inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border font-medium flex-shrink-0', cfg.cls)}>
      {cfg.icon}
      {cfg.label}
    </span>
  )
}
