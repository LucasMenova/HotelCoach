'use client'

/**
 * /manager/privacy-requests/[id] — execução de uma solicitação do titular.
 *
 * Prazo legal em destaque, verificação de identidade, vínculo ao cadastro,
 * exportação JSON (Art. 18, II e V), correção (III), anonimização com
 * retenção fiscal (IV e VI), revogação de consentimento (IX), resposta ao
 * titular por e-mail/WhatsApp (sendGuestMessage via /api/privacy/notify),
 * notas e histórico completo.
 * Backend: privacy_request_detail e privacy_* (migration 112).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import {
  ArrowLeft, BadgeCheck, CheckCircle2, Download, Eraser, FileJson, History, Link2, Loader2,
  MessageSquare, PencilLine, Search, Send, ShieldOff, StickyNote, XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { DeadlineChip } from '@/components/crm/DeadlineChip'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import {
  CHANNEL_LABEL, CONSENT_PURPOSE_LABEL, CONSENT_SOURCE_LABEL, REQUEST_STATUS_LABEL, REQUEST_TYPE_ARTICLE,
  REQUEST_TYPE_LABEL, downloadJson, fmtDate, fmtDateTime, rpcMessage,
  type ConsentPurpose, type PrivacyRequestStatus, type PrivacyRequestType,
} from '@/lib/crm/labels'

type Guest = {
  id: string; full_name: string; email: string | null; phone: string | null; document_type: string | null
  document_number: string | null; date_of_birth: string | null; nationality: string | null; city: string | null
  state: string | null; country: string | null; address_line1: string | null; address_line2: string | null
  zip_code: string | null; profession: string | null; gender: string | null; document_country: string | null
  anonymized_at: string | null; privacy_retained_until: string | null; stays: number; is_member: boolean
}

type Detail = {
  request: {
    id: string; protocol: string; request_type: PrivacyRequestType; status: PrivacyRequestStatus; channel: string
    requester_name: string; requester_email: string | null; requester_phone: string | null; requester_document: string | null
    details: string | null; received_at: string; due_at: string; days_left: number; verification_sent_at: string | null
    verified_at: string | null; completed_at: string | null; resolution_notes: string | null
    result: Record<string, unknown>; guest_id: string | null
  }
  guest: Guest | null
  matches: Array<{ id: string; full_name: string; email: string | null; phone: string | null; document_number: string | null; match: string }>
  consents: Array<{ purpose: ConsentPurpose; granted: boolean; legal_basis: string; source: string; created_at: string }>
  retention: { fiscal_months: number; last_stay: string | null; retain_until: string | null; active_reservations: number }
  events: Array<{ id: string; action: string; actor_label: string | null; notes: string | null; payload: Record<string, unknown>; created_at: string }>
}

type AnonResult = {
  retained_until: string | null
  retained: Array<{ category: string; items: string; until: string | null }>
  redacted: Record<string, number | boolean>
}

const ACTIVE: PrivacyRequestStatus[] = ['pending_verification', 'open', 'in_progress']

const EVENT_LABEL: Record<string, string> = {
  created: 'Recebida',
  verification_sent: 'Verificação enviada',
  verification_failed: 'Verificação não enviada',
  verified: 'Identidade confirmada',
  linked: 'Vinculada ao cadastro',
  status_changed: 'Status alterado',
  exported: 'Dados exportados',
  corrected: 'Dados corrigidos',
  anonymized: 'Dados anonimizados',
  notified: 'Titular respondido',
  note: 'Nota',
}

const CORRECTABLE: Array<{ key: keyof Guest; label: string; type?: string }> = [
  { key: 'full_name', label: 'Nome completo' },
  { key: 'email', label: 'E-mail', type: 'email' },
  { key: 'phone', label: 'Telefone' },
  { key: 'document_number', label: 'Documento' },
  { key: 'date_of_birth', label: 'Nascimento', type: 'date' },
  { key: 'nationality', label: 'Nacionalidade (ISO)' },
  { key: 'address_line1', label: 'Endereço' },
  { key: 'address_line2', label: 'Complemento' },
  { key: 'city', label: 'Cidade' },
  { key: 'state', label: 'Estado' },
  { key: 'zip_code', label: 'CEP' },
  { key: 'profession', label: 'Profissão' },
]

const MARKETING: ConsentPurpose[] = ['marketing_email', 'marketing_whatsapp', 'marketing_sms', 'profiling']

const REDACTED_LABEL: Record<string, string> = {
  reservations: 'reservas',
  communications: 'comunicações',
  pre_checkins: 'pré-check-ins',
  document_photos: 'fotos de documento',
  spa_appointments: 'agendamentos de spa',
  inbox_conversations: 'conversas',
  inbox_messages: 'mensagens',
  webhook_deliveries: 'webhooks',
  idempotency_responses: 'respostas da API',
}

export default function PrivacyRequestDetailPage() {
  const { tt } = useTheme()
  const params = useParams<{ id: string }>()
  const requestId = params?.id
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [d, setD] = useState<Detail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [verifyOpen, setVerifyOpen] = useState<string | null>(null)
  const [correct, setCorrect] = useState<Record<string, string> | null>(null)
  const [anonOpen, setAnonOpen] = useState(false)
  const [anonText, setAnonText] = useState('')
  const [anonResult, setAnonResult] = useState<AnonResult | null>(null)
  const [statusForm, setStatusForm] = useState<{ status: 'completed' | 'rejected'; notes: string } | null>(null)
  const [noteText, setNoteText] = useState('')
  const [reply, setReply] = useState<{ channel: 'email' | 'whatsapp'; subject: string; message: string } | null>(null)
  const [search, setSearch] = useState('')
  const [searchRows, setSearchRows] = useState<Array<{ guest_id: string; full_name: string; email: string | null }>>([])

  const load = useCallback(async () => {
    if (!propertyId || !requestId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('privacy_request_detail', { p_property_id: propertyId, p_request_id: requestId })
      if (error) toast.error(rpcMessage(error, 'Não foi possível carregar a solicitação.'))
      else if (data) setD(data as Detail)
    } finally {
      setLoading(false)
    }
  }, [propertyId, requestId])

  usePageBootstrap(load, setLoading)

  // Busca manual de cadastro para vincular.
  useEffect(() => {
    if (!propertyId || search.trim().length < 2) {
      setSearchRows([])
      return
    }
    const h = setTimeout(async () => {
      const { data, error } = await supabase.rpc('crm_guest_list', { p_property_id: propertyId, p_segment: null, p_tag: null, p_query: search.trim(), p_limit: 8 })
      if (!error && Array.isArray(data)) setSearchRows(data as Array<{ guest_id: string; full_name: string; email: string | null }>)
    }, 250)
    return () => clearTimeout(h)
  }, [search, propertyId])

  const req = d?.request
  const guest = d?.guest ?? null
  const active = !!req && ACTIVE.includes(req.status)
  const verified = !!req?.verified_at
  const canExecute = active && verified && !!guest && !guest.anonymized_at
  const firstName = (guest?.full_name ?? req?.requester_name ?? '').split(' ')[0]

  const run = async (key: string, fn: () => PromiseLike<{ error: { message?: string } | null }>, ok: string) => {
    setBusy(key)
    try {
      const { error } = await fn()
      if (error) {
        toast.error(rpcMessage(error))
        return false
      }
      toast.success(ok)
      await load()
      return true
    } finally {
      setBusy(null)
    }
  }

  const verifyManual = async () => {
    if (!propertyId || !req || verifyOpen === null) return
    const done = await run('verify', () => supabase.rpc('privacy_request_verify_manual', { p_property_id: propertyId, p_request_id: req.id, p_notes: verifyOpen || null }),
      tt('privacy.verified', 'Identidade confirmada. Prazo segue correndo.'))
    if (done) setVerifyOpen(null)
  }

  const link = (guestId: string) => {
    if (!propertyId || !req) return
    void run(`link-${guestId}`, () => supabase.rpc('privacy_request_link_guest', { p_property_id: propertyId, p_request_id: req.id, p_guest_id: guestId }),
      tt('privacy.linked', 'Vinculada ao cadastro.'))
    setSearch('')
  }

  const exportData = async () => {
    if (!propertyId || !req || !guest) return
    setBusy('export')
    try {
      const { data, error } = await supabase.rpc('privacy_guest_export', { p_property_id: propertyId, p_guest_id: guest.id, p_request_id: req.id })
      if (error) return void toast.error(rpcMessage(error))
      downloadJson(`lgpd-${req.protocol}.json`, data)
      toast.success(tt('privacy.exported', 'Arquivo gerado. Envie ao titular por canal seguro.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const openCorrect = () => {
    if (!guest) return
    const f: Record<string, string> = {}
    CORRECTABLE.forEach((c) => { f[c.key] = (guest[c.key] as string | null) ?? '' })
    setCorrect(f)
  }

  const saveCorrect = async () => {
    if (!propertyId || !req || !guest || !correct) return
    const changes: Record<string, string> = {}
    CORRECTABLE.forEach((c) => {
      const before = ((guest[c.key] as string | null) ?? '').trim()
      const after = (correct[c.key] ?? '').trim()
      if (before !== after) changes[c.key] = after
    })
    if (!Object.keys(changes).length) return void toast(tt('privacy.noChanges', 'Nenhum campo alterado.'))
    const done = await run('correct', () => supabase.rpc('privacy_guest_correct', { p_property_id: propertyId, p_guest_id: guest.id, p_changes: changes, p_request_id: req.id }),
      tt('privacy.corrected', 'Cadastro corrigido.'))
    if (done) setCorrect(null)
  }

  const anonymize = async () => {
    if (!propertyId || !req || !guest) return
    setBusy('anon')
    try {
      const { data, error } = await supabase.rpc('privacy_guest_anonymize', { p_property_id: propertyId, p_guest_id: guest.id, p_request_id: req.id, p_confirm: anonText.trim() })
      if (error) return void toast.error(rpcMessage(error))
      setAnonResult(data as AnonResult)
      setAnonText('')
      toast.success(tt('privacy.anonymized', 'Dados anonimizados.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const withdraw = async (purpose: ConsentPurpose) => {
    if (!propertyId || !req || !guest) return
    await run(`wd-${purpose}`, () => supabase.rpc('privacy_consent_record', {
      p_property_id: propertyId, p_guest_id: guest.id, p_purpose: purpose, p_granted: false,
      p_source: req.channel === 'public_form' ? 'public_form' : 'manager', p_legal_basis: 'consent',
      p_policy_version: null, p_notes: `Solicitação ${req.protocol}`,
    }), tt('privacy.withdrawn', 'Consentimento revogado.'))
  }

  const setStatus = async (status: 'in_progress' | 'completed' | 'rejected', notes?: string) => {
    if (!propertyId || !req) return
    const done = await run(`st-${status}`, () => supabase.rpc('privacy_request_set_status', { p_property_id: propertyId, p_request_id: req.id, p_status: status, p_notes: notes ?? null }),
      status === 'completed' ? tt('privacy.completed', 'Solicitação concluída.') : status === 'rejected' ? tt('privacy.rejected', 'Solicitação recusada.') : tt('privacy.inProgress', 'Em andamento.'))
    if (done) setStatusForm(null)
  }

  const addNote = async () => {
    if (!propertyId || !req || noteText.trim().length < 2) return
    const done = await run('note', () => supabase.rpc('privacy_request_add_event', { p_property_id: propertyId, p_request_id: req.id, p_action: 'note', p_notes: noteText.trim(), p_payload: {} }),
      tt('privacy.noteAdded', 'Nota registrada.'))
    if (done) setNoteText('')
  }

  const openReply = () => {
    if (!req) return
    const base = req.status === 'pending_verification'
      ? `Olá, ${firstName}. Recebemos a sua solicitação ${req.protocol}. Para seguir, confirme sua identidade respondendo esta mensagem com o documento usado na reserva.`
      : `Olá, ${firstName}. Sobre a sua solicitação ${req.protocol} (${REQUEST_TYPE_LABEL[req.request_type].toLowerCase()}): `
    setReply({
      channel: req.requester_email ? 'email' : 'whatsapp',
      subject: `Solicitação de privacidade ${req.protocol}`,
      message: base,
    })
  }

  const sendReply = async () => {
    if (!reply || !propertyId || !req) return
    setBusy('reply')
    try {
      const res = await fetch('/api/privacy/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId, request_id: req.id, channel: reply.channel, subject: reply.subject, message: reply.message }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) return void toast.error(json.error ?? tt('privacy.replyFailed', 'Não foi possível enviar. Tente de novo em um momento.'))
      toast.success(json.simulated ? tt('privacy.replySimulated', 'Resposta registrada (envio de demonstração).') : tt('privacy.replySent', 'Resposta enviada ao titular.'))
      setReply(null)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const typeAllows = (t: PrivacyRequestType[]) => !!req && t.includes(req.request_type)

  return (
    <>
      <Header title={tt('nav.privacyRequests', 'Privacidade · LGPD')} />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Link href="/manager/privacy-requests" className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> {tt('privacy.queue', 'Solicitações')}
        </Link>

        {loading ? (
          <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
            <div className="h-80 rounded-[20px] skeleton-shimmer" />
            <div className="h-80 rounded-[20px] skeleton-shimmer" />
          </div>
        ) : !d || !req ? (
          <div className="card-luxury"><EmptyState title={tt('privacy.notFound', 'Solicitação não encontrada.')} /></div>
        ) : (
          <>
            <Reveal>
              <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
                <div>
                  <p className="kicker mb-2">{req.protocol} · {REQUEST_TYPE_ARTICLE[req.request_type]}</p>
                  <h1 className="font-display text-[32px] md:text-[42px] leading-none tracking-[-0.025em] text-ink-700">{REQUEST_TYPE_LABEL[req.request_type]}</h1>
                  <p className="mt-3 text-sm text-ink-500">
                    {req.requester_name} · {CHANNEL_LABEL[req.channel] ?? req.channel} · {tt('privacy.receivedOn', 'recebida em')} {fmtDateTime(req.received_at)}
                  </p>
                </div>
                <div className={cn('glass-subtle px-5 py-4 min-w-[220px]', active && d.request.days_left < 0 && 'ring-1 ring-status-alert-border')}>
                  <p className="mono-label">{active ? tt('privacy.legalDeadline', 'Prazo legal') : REQUEST_STATUS_LABEL[req.status]}</p>
                  {active ? (
                    <>
                      <div className="mt-2"><DeadlineChip daysLeft={req.days_left} overdue={req.days_left < 0} tt={tt} /></div>
                      <p className="text-xs text-ink-400 mt-2">{tt('privacy.until', 'até')} {fmtDateTime(req.due_at)}</p>
                    </>
                  ) : (
                    <p className="font-display text-xl text-ink-700 mt-1">{fmtDate(req.completed_at)}</p>
                  )}
                </div>
              </div>
            </Reveal>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="space-y-6 min-w-0">
                {/* Pedido */}
                <section className="card-luxury p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="kicker">{tt('privacy.request', 'Pedido')}</p>
                    <span className={cn(req.status === 'pending_verification' ? 'cc-badge-attention' : req.status === 'completed' ? 'cc-badge-passive' : 'cc-badge-meta')}>
                      {REQUEST_STATUS_LABEL[req.status]}
                    </span>
                  </div>
                  {req.details ? <blockquote className="text-[15px] text-ink-600 leading-relaxed border-l-2 border-sage-300 pl-4">{req.details}</blockquote> : null}
                  <dl className="grid gap-3 sm:grid-cols-2 text-sm">
                    <Info label={tt('privacy.requester', 'Titular')} value={req.requester_name} />
                    <Info label="E-mail" value={req.requester_email} />
                    <Info label={tt('privacy.phone', 'Telefone')} value={req.requester_phone} />
                    <Info label={tt('privacy.document', 'Documento')} value={req.requester_document} />
                  </dl>
                  {req.status === 'pending_verification' ? (
                    <div className="rounded-[14px] bg-status-attention-soft text-status-attention-text px-4 py-3 text-sm flex flex-col sm:flex-row sm:items-center gap-3">
                      <span className="flex-1">
                        {req.verification_sent_at
                          ? `${tt('privacy.linkSentOn', 'Link de verificação enviado em')} ${fmtDateTime(req.verification_sent_at)}.`
                          : tt('privacy.notVerified', 'Identidade ainda não confirmada.')}
                      </span>
                      <button type="button" onClick={() => setVerifyOpen('')} className="cc-btn-secondary !py-1.5 !text-xs">
                        <BadgeCheck size={13} strokeWidth={1.5} /> {tt('privacy.verifyManual', 'Confirmar identidade')}
                      </button>
                    </div>
                  ) : null}
                  {req.resolution_notes ? (
                    <div className="glass-subtle px-4 py-3">
                      <p className="mono-label">{tt('privacy.resolution', 'Resolução')}</p>
                      <p className="text-sm text-ink-600 mt-1">{req.resolution_notes}</p>
                    </div>
                  ) : null}
                </section>

                {/* Cadastro */}
                <section className="card-luxury p-5 space-y-4">
                  <p className="kicker">{tt('privacy.guestRecord', 'Cadastro do hóspede')}</p>
                  {guest ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-display text-xl text-ink-700">{guest.full_name}</p>
                        {guest.is_member ? <span className="cc-badge-meta">{tt('privacy.member', 'membro fidelidade')}</span> : null}
                        {guest.anonymized_at ? <span className="cc-badge-alert">{tt('privacy.anonymizedBadge', 'anonimizado')} · {fmtDate(guest.anonymized_at)}</span> : null}
                      </div>
                      <dl className="grid gap-3 sm:grid-cols-3 text-sm">
                        <Info label="E-mail" value={guest.email} />
                        <Info label={tt('privacy.phone', 'Telefone')} value={guest.phone} />
                        <Info label={tt('privacy.document', 'Documento')} value={guest.document_number} />
                        <Info label={tt('privacy.city', 'Cidade')} value={[guest.city, guest.state].filter(Boolean).join(' · ') || null} />
                        <Info label={tt('privacy.stays', 'Estadias')} value={String(guest.stays)} />
                        <Info label={tt('privacy.birth', 'Nascimento')} value={guest.date_of_birth ? fmtDate(guest.date_of_birth) : null} />
                      </dl>
                      {guest.privacy_retained_until ? (
                        <p className="text-xs text-ink-500">{tt('privacy.retainedNote', 'Nome e documento bloqueados por obrigação fiscal até')} {fmtDate(guest.privacy_retained_until)}.</p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-sm text-ink-500">{tt('privacy.noGuest', 'Ainda sem vínculo. Confira os candidatos ou busque pelo nome.')}</p>
                      {d.matches.length ? (
                        <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                          {d.matches.map((m) => (
                            <li key={m.id} className="flex items-center gap-3 py-2.5">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm text-ink-700">{m.full_name}</p>
                                <p className="mono-label truncate">{m.email ?? m.phone ?? m.document_number} · {tt('privacy.matchBy', 'coincide por')} {m.match === 'email' ? 'e-mail' : m.match === 'document' ? tt('privacy.document', 'documento').toLowerCase() : tt('privacy.phone', 'telefone').toLowerCase()}</p>
                              </div>
                              <button type="button" onClick={() => link(m.id)} disabled={busy === `link-${m.id}`} className="cc-btn-secondary !py-1.5 !text-xs">
                                <Link2 size={12} strokeWidth={1.5} /> {tt('privacy.link', 'Vincular')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <div className="relative">
                        <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
                        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tt('privacy.searchGuest', 'Buscar cadastro por nome ou e-mail')}
                          className="input !pl-9 w-full" aria-label={tt('privacy.searchGuest', 'Buscar cadastro por nome ou e-mail')} />
                      </div>
                      {searchRows.length ? (
                        <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                          {searchRows.map((g) => (
                            <li key={g.guest_id} className="flex items-center gap-3 py-2">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm text-ink-700 truncate">{g.full_name}</p>
                                <p className="mono-label truncate">{g.email ?? '—'}</p>
                              </div>
                              <button type="button" onClick={() => link(g.guest_id)} className="cc-btn-ghost !py-1.5 !text-xs">
                                <Link2 size={12} strokeWidth={1.5} /> {tt('privacy.link', 'Vincular')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  )}
                </section>

                {/* Execução */}
                {guest && !guest.anonymized_at ? (
                  <section className="card-luxury p-5 space-y-4">
                    <div>
                      <p className="kicker">{tt('privacy.execute', 'Executar')}</p>
                      {!verified ? <p className="text-xs text-ink-400 mt-1">{tt('privacy.verifyFirst', 'Confirme a identidade antes de executar.')}</p> : null}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <ActionCard
                        icon={<FileJson size={16} strokeWidth={1.5} />}
                        title={tt('privacy.actExport', 'Exportar dados (JSON)')}
                        text={tt('privacy.actExportText', 'Cadastro, reservas, fólios, consentimentos, fidelidade e mensagens.')}
                        highlight={typeAllows(['access', 'export', 'sharing_info'])}
                        disabled={!canExecute}
                        busy={busy === 'export'}
                        onClick={exportData}
                        cta={<><Download size={13} strokeWidth={1.5} /> {tt('privacy.generate', 'Gerar arquivo')}</>}
                      />
                      <ActionCard
                        icon={<PencilLine size={16} strokeWidth={1.5} />}
                        title={tt('privacy.actCorrect', 'Corrigir cadastro')}
                        text={tt('privacy.actCorrectText', 'A trilha guarda só quais campos mudaram, sem os valores.')}
                        highlight={typeAllows(['correction'])}
                        disabled={!canExecute}
                        onClick={openCorrect}
                        cta={<><PencilLine size={13} strokeWidth={1.5} /> {tt('privacy.correct', 'Corrigir')}</>}
                      />
                      <ActionCard
                        icon={<ShieldOff size={16} strokeWidth={1.5} />}
                        title={tt('privacy.actWithdraw', 'Revogar marketing')}
                        text={d.consents.filter((c) => MARKETING.includes(c.purpose) && c.granted).map((c) => CONSENT_PURPOSE_LABEL[c.purpose]).join(' · ') || tt('privacy.noActiveMarketing', 'Nenhum consentimento de marketing ativo.')}
                        highlight={typeAllows(['consent_withdrawal'])}
                        disabled={!canExecute || !d.consents.some((c) => MARKETING.includes(c.purpose) && c.granted)}
                        busy={busy?.startsWith('wd-')}
                        onClick={async () => {
                          for (const c of d.consents.filter((x) => MARKETING.includes(x.purpose) && x.granted)) await withdraw(c.purpose)
                        }}
                        cta={<><ShieldOff size={13} strokeWidth={1.5} /> {tt('privacy.withdrawAll', 'Revogar todos')}</>}
                      />
                      <ActionCard
                        icon={<Eraser size={16} strokeWidth={1.5} />}
                        title={tt('privacy.actAnon', 'Anonimizar')}
                        text={d.retention.active_reservations
                          ? tt('privacy.activeStayBlock', 'Há estadia em curso ou futura. Conclua antes.')
                          : d.retention.retain_until
                            ? `${tt('privacy.keepFiscal', 'Fólios e notas ficam. Nome e documento bloqueados até')} ${fmtDate(d.retention.retain_until)}.`
                            : tt('privacy.fullAnon', 'Sem retenção fiscal pendente: anonimização completa.')}
                        highlight={typeAllows(['deletion'])}
                        tone="danger"
                        disabled={!canExecute || d.retention.active_reservations > 0}
                        onClick={() => { setAnonResult(null); setAnonOpen(true) }}
                        cta={<><Eraser size={13} strokeWidth={1.5} /> {tt('privacy.anonymize', 'Anonimizar')}</>}
                      />
                    </div>
                  </section>
                ) : null}

                {anonResult || (req.result && Object.keys(req.result).length > 0) ? (
                  <AnonSummary result={(anonResult ?? req.result) as AnonResult} tt={tt} />
                ) : null}

                {/* Histórico */}
                <section className="card-luxury p-5 space-y-4">
                  <p className="kicker flex items-center gap-1.5"><History size={12} strokeWidth={1.5} />{tt('privacy.history', 'Histórico')}</p>
                  <ol className="relative border-l border-bone-300 dark:border-white/10 ml-1.5 space-y-4">
                    {d.events.map((e) => (
                      <li key={e.id} className="pl-4 relative">
                        <span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full bg-sage-500 ring-4 ring-bone-50 dark:ring-ink-700" aria-hidden />
                        <p className="text-sm text-ink-700">{EVENT_LABEL[e.action] ?? e.action}</p>
                        {e.notes ? <p className="text-xs text-ink-500 mt-0.5">{e.notes}</p> : null}
                        <p className="mono-label mt-0.5">{fmtDateTime(e.created_at)}{e.actor_label ? ` · ${e.actor_label}` : ''}</p>
                      </li>
                    ))}
                  </ol>
                  <div className="flex gap-2">
                    <label className="sr-only" htmlFor="note">{tt('privacy.addNote', 'Nota interna')}</label>
                    <input id="note" value={noteText} onChange={(e) => setNoteText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void addNote() }}
                      placeholder={tt('privacy.addNote', 'Nota interna')} className="input flex-1" />
                    <button type="button" onClick={addNote} disabled={busy === 'note' || noteText.trim().length < 2} className="cc-btn-secondary">
                      <StickyNote size={14} strokeWidth={1.5} /> {tt('privacy.save', 'Registrar')}
                    </button>
                  </div>
                </section>
              </div>

              <aside className="space-y-6">
                <section className="card-luxury p-5 space-y-3">
                  <p className="kicker">{tt('privacy.decision', 'Encerrar')}</p>
                  {active ? (
                    <>
                      <button type="button" onClick={openReply} className="cc-btn-secondary w-full" disabled={!req.requester_email && !req.requester_phone}>
                        <MessageSquare size={14} strokeWidth={1.5} /> {tt('privacy.reply', 'Responder ao titular')}
                      </button>
                      {req.status === 'open' ? (
                        <button type="button" onClick={() => setStatus('in_progress')} disabled={busy === 'st-in_progress'} className="cc-btn-ghost w-full">
                          {tt('privacy.takeIt', 'Assumir (em andamento)')}
                        </button>
                      ) : null}
                      <button type="button" onClick={() => setStatusForm({ status: 'completed', notes: '' })} disabled={!verified} className="cc-btn-primary w-full">
                        <CheckCircle2 size={14} strokeWidth={1.5} /> {tt('privacy.complete', 'Concluir')}
                      </button>
                      <button type="button" onClick={() => setStatusForm({ status: 'rejected', notes: '' })} className="cc-btn-ghost w-full">
                        <XCircle size={14} strokeWidth={1.5} /> {tt('privacy.reject', 'Recusar com justificativa')}
                      </button>
                    </>
                  ) : (
                    <p className="text-sm text-ink-500">{tt('privacy.closedOn', 'Encerrada em')} {fmtDateTime(req.completed_at)}.</p>
                  )}
                </section>

                <section className="card-luxury p-5 space-y-3">
                  <p className="kicker">{tt('privacy.consentsNow', 'Consentimentos vigentes')}</p>
                  {d.consents.length === 0 ? (
                    <p className="text-sm text-ink-400">{tt('privacy.noRecord', 'Sem registro.')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {d.consents.map((c) => (
                        <li key={c.purpose} className="flex items-start gap-2">
                          <span className={cn('mt-1.5 h-1.5 w-1.5 rounded-full shrink-0', c.granted ? 'status-dot-green' : 'bg-ink-200')} aria-hidden />
                          <div>
                            <p className="text-sm text-ink-600">{CONSENT_PURPOSE_LABEL[c.purpose] ?? c.purpose}</p>
                            <p className="mono-label">{c.granted ? tt('crm.granted', 'aceito') : tt('crm.withdrawn', 'revogado')} · {CONSENT_SOURCE_LABEL[c.source] ?? c.source} · {fmtDate(c.created_at)}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="glass-subtle p-4 space-y-1 text-xs text-ink-500">
                  <p className="mono-label">{tt('privacy.fiscalRetention', 'Retenção fiscal')}</p>
                  <p>{d.retention.fiscal_months} {tt('privacy.monthsAfterStay', 'meses após a última estadia')}{d.retention.last_stay ? ` (${fmtDate(d.retention.last_stay)})` : ''}.</p>
                  <p>{tt('privacy.fiscalNote', 'Fólios, notas fiscais, pagamentos e FNRH não são apagados.')}</p>
                </section>
              </aside>
            </div>
          </>
        )}
      </main>

      {/* Verificar */}
      <Modal open={verifyOpen !== null} onClose={() => setVerifyOpen(null)} title={tt('privacy.verifyManual', 'Confirmar identidade')} size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVerifyOpen(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={verifyManual} disabled={busy === 'verify'} className="cc-btn-primary">
              {busy === 'verify' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}{tt('privacy.confirm', 'Confirmar')}
            </button>
          </div>
        }>
        <div className="space-y-1.5">
          <label className="cc-label" htmlFor="vf-notes">{tt('privacy.howVerified', 'Como foi conferida')}</label>
          <input id="vf-notes" className="input" placeholder={tt('privacy.howVerifiedHint', 'Ex.: documento apresentado na recepção')} value={verifyOpen ?? ''} onChange={(e) => setVerifyOpen(e.target.value)} autoFocus />
        </div>
      </Modal>

      {/* Corrigir */}
      <Modal open={!!correct} onClose={() => setCorrect(null)} title={tt('privacy.actCorrect', 'Corrigir cadastro')} size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCorrect(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={saveCorrect} disabled={busy === 'correct'} className="cc-btn-primary">
              {busy === 'correct' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}{tt('common.save', 'Salvar')}
            </button>
          </div>
        }>
        {correct ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {CORRECTABLE.map((c) => (
              <div key={c.key} className={cn('space-y-1.5', c.key === 'full_name' || c.key === 'address_line1' ? 'sm:col-span-2' : '')}>
                <label className="cc-label" htmlFor={`cr-${c.key}`}>{c.label}</label>
                <input id={`cr-${c.key}`} type={c.type ?? 'text'} className="input" value={correct[c.key] ?? ''} onChange={(e) => setCorrect({ ...correct, [c.key]: e.target.value })} />
              </div>
            ))}
          </div>
        ) : null}
      </Modal>

      {/* Anonimizar */}
      <Modal open={anonOpen} onClose={() => setAnonOpen(false)} title={tt('privacy.anonTitle', 'Anonimizar titular')}
        footer={anonResult ? (
          <div className="flex justify-end"><button type="button" onClick={() => setAnonOpen(false)} className="cc-btn-secondary">{tt('common.close', 'Fechar')}</button></div>
        ) : (
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAnonOpen(false)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={anonymize} disabled={busy === 'anon' || anonText.trim() !== 'ANONIMIZAR'} className="cc-btn-attention">
              {busy === 'anon' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Eraser size={14} strokeWidth={1.5} />}{tt('privacy.anonymize', 'Anonimizar')}
            </button>
          </div>
        )}>
        {anonResult ? (
          <AnonSummary result={anonResult} tt={tt} bare />
        ) : (
          <div className="space-y-4 text-sm text-ink-600">
            <p>{tt('privacy.anonIntro', 'Contato, endereço, nascimento, notas, mensagens e preferências saem do cadastro. A fidelidade é encerrada e o marketing revogado. Não pode ser desfeito.')}</p>
            <ul className="space-y-1.5 text-xs text-ink-500">
              <li>· {tt('privacy.anonKeep1', 'Ficam: fólios, notas fiscais, pagamentos e envios da FNRH (obrigação legal).')}</li>
              <li>· {d?.retention.retain_until
                ? `${tt('privacy.anonKeep2', 'Nome e documento ficam bloqueados até')} ${fmtDate(d.retention.retain_until)}; ${tt('privacy.anonKeep3', 'depois, a varredura de retenção conclui.')}`
                : tt('privacy.anonKeep4', 'Nome e documento também saem: não há retenção fiscal pendente.')}</li>
            </ul>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="anon-confirm">{tt('privacy.typeToConfirm', 'Digite ANONIMIZAR para confirmar')}</label>
              <input id="anon-confirm" className="input font-mono" value={anonText} onChange={(e) => setAnonText(e.target.value)} autoComplete="off" autoFocus />
            </div>
          </div>
        )}
      </Modal>

      {/* Concluir / recusar */}
      <Modal open={!!statusForm} onClose={() => setStatusForm(null)} title={statusForm?.status === 'completed' ? tt('privacy.complete', 'Concluir') : tt('privacy.reject', 'Recusar com justificativa')} size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setStatusForm(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={() => statusForm && setStatus(statusForm.status, statusForm.notes)} disabled={(statusForm?.notes.trim().length ?? 0) < 5 || busy?.startsWith('st-')}
              className={statusForm?.status === 'rejected' ? 'cc-btn-attention' : 'cc-btn-primary'}>
              {busy?.startsWith('st-') ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}{tt('privacy.confirm', 'Confirmar')}
            </button>
          </div>
        }>
        {statusForm ? (
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="st-notes">{statusForm.status === 'completed' ? tt('privacy.resolutionNote', 'O que foi feito') : tt('privacy.rejectReason', 'Motivo da recusa')}</label>
            <textarea id="st-notes" rows={4} className="input" value={statusForm.notes} onChange={(e) => setStatusForm({ ...statusForm, notes: e.target.value })} autoFocus
              placeholder={statusForm.status === 'completed' ? tt('privacy.resolutionHint', 'Ex.: arquivo enviado por e-mail com senha') : tt('privacy.rejectHint', 'Ex.: identidade não confirmada após dois contatos')} />
            <p className="text-[11px] text-ink-400">{tt('privacy.statusNote', 'Fica no histórico. Responda ao titular com a decisão.')}</p>
          </div>
        ) : null}
      </Modal>

      {/* Responder */}
      <Modal open={!!reply} onClose={() => setReply(null)} title={tt('privacy.reply', 'Responder ao titular')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReply(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={sendReply} disabled={busy === 'reply' || (reply?.message.trim().length ?? 0) < 10} className="cc-btn-primary">
              {busy === 'reply' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Send size={14} strokeWidth={1.5} />}{tt('privacy.send', 'Enviar')}
            </button>
          </div>
        }>
        {reply && req ? (
          <div className="space-y-4">
            <div className="flex gap-2" role="radiogroup" aria-label={tt('privacy.channel', 'Canal')}>
              {(['email', 'whatsapp'] as const).map((c) => (
                <button key={c} type="button" role="radio" aria-checked={reply.channel === c} disabled={c === 'email' ? !req.requester_email : !req.requester_phone}
                  onClick={() => setReply({ ...reply, channel: c })}
                  className={cn('flex-1 rounded-full px-4 py-2 text-sm transition disabled:opacity-40', reply.channel === c ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                  {c === 'email' ? `E-mail · ${req.requester_email ?? '—'}` : `WhatsApp · ${req.requester_phone ?? '—'}`}
                </button>
              ))}
            </div>
            {reply.channel === 'email' ? (
              <div className="space-y-1.5">
                <label className="cc-label" htmlFor="rp-subject">{tt('privacy.subject', 'Assunto')}</label>
                <input id="rp-subject" className="input" value={reply.subject} onChange={(e) => setReply({ ...reply, subject: e.target.value })} />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="rp-msg">{tt('privacy.message', 'Mensagem')}</label>
              <textarea id="rp-msg" rows={6} className="input" value={reply.message} onChange={(e) => setReply({ ...reply, message: e.target.value })} autoFocus />
              <p className="text-[11px] text-ink-400">{tt('privacy.replyNote', 'Não anexe o arquivo de dados aqui. Envie por canal seguro e informe a senha separadamente.')}</p>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  )
}

function Info({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="min-w-0">
      <dt className="mono-label">{label}</dt>
      <dd className="text-ink-700 mt-0.5 truncate">{value || '—'}</dd>
    </div>
  )
}

function ActionCard({ icon, title, text, cta, onClick, disabled, busy, highlight, tone }: {
  icon: React.ReactNode; title: string; text: string; cta: React.ReactNode; onClick: () => void
  disabled?: boolean; busy?: boolean; highlight?: boolean; tone?: 'danger'
}) {
  return (
    <div className={cn('rounded-[14px] border p-4 flex flex-col gap-2',
      highlight ? 'border-sage-300 bg-sage-50/60 dark:border-sage-600/40 dark:bg-sage-600/10' : 'border-bone-300/70 dark:border-white/10')}>
      <div className={cn('flex items-center gap-2', tone === 'danger' ? 'text-status-alert-text' : 'text-ink-600')}>
        {icon}<p className="text-sm font-medium">{title}</p>
      </div>
      <p className="text-xs text-ink-400 leading-relaxed flex-1">{text}</p>
      <button type="button" onClick={onClick} disabled={disabled || busy}
        className={cn('self-start !py-1.5 !text-xs', tone === 'danger' ? 'cc-btn-ghost text-status-alert-text' : highlight ? 'cc-btn-secondary' : 'cc-btn-ghost')}>
        {busy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}{cta}
      </button>
    </div>
  )
}

function AnonSummary({ result, tt, bare }: { result: AnonResult; tt: (k: string, f: string) => string; bare?: boolean }) {
  if (!result?.retained) return null
  const body = (
    <div className="space-y-3 text-sm">
      <p className="kicker">{tt('privacy.anonDone', 'Resultado da anonimização')}</p>
      <ul className="space-y-1.5">
        {result.retained.map((r) => (
          <li key={r.category} className="flex justify-between gap-3 text-xs">
            <span className="text-ink-600">{r.items}</span>
            <span className="mono-label shrink-0">{r.until ? `${tt('privacy.until', 'até')} ${fmtDate(r.until)}` : tt('privacy.legalTerm', 'prazo legal')}</span>
          </li>
        ))}
      </ul>
      {result.redacted ? (
        <p className="mono-label">
          {Object.entries(result.redacted).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => `${REDACTED_LABEL[k] ?? k.replace(/_/g, ' ')} ${v}`).join(' · ') || tt('privacy.profileOnly', 'só o cadastro')}
        </p>
      ) : null}
    </div>
  )
  return bare ? body : <section className="glass-subtle p-4">{body}</section>
}
