'use client'

/**
 * /manager/privacy-requests — LGPD do hóspede.
 *
 * Fila de solicitações do titular com o prazo legal de 15 dias em destaque
 * (Art. 19, II), registro manual de pedidos, consentimentos por finalidade
 * e política de retenção configurável com varredura.
 * Backend: privacy_requests_list, privacy_request_create,
 * privacy_consents_overview, privacy_retention_list/save/sweep (migration 112).
 * Detalhe e execução (exportar, corrigir, anonimizar): ./[id].
 */

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlarmClock, Archive, CheckCircle2, ChevronRight, Copy, FileLock, Hourglass, Inbox, Loader2,
  Plus, Save, ShieldCheck, ShieldOff, Timer,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { DeadlineChip } from '@/components/crm/DeadlineChip'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import {
  CHANNEL_LABEL, CONSENT_PURPOSE_LABEL, CONSENT_SOURCE_LABEL, LEGAL_BASIS_LABEL, REQUEST_STATUS_LABEL,
  REQUEST_TYPE_ARTICLE, REQUEST_TYPE_LABEL, RETENTION_ACTION_LABEL, RETENTION_CATEGORY_LABEL,
  fmtDate, fmtDateTime, fmtInt, rpcMessage,
  type ConsentPurpose, type PrivacyRequestStatus, type PrivacyRequestType,
} from '@/lib/crm/labels'

type RequestRow = {
  id: string
  protocol: string
  request_type: PrivacyRequestType
  status: PrivacyRequestStatus
  channel: string
  requester_name: string
  requester_email: string | null
  guest_id: string | null
  guest_name: string | null
  received_at: string
  due_at: string
  verified_at: string | null
  completed_at: string | null
  days_left: number
  overdue: boolean
}

type ListData = {
  kpis: {
    open: number; pending_verification: number; due_soon: number; overdue: number
    completed_30d: number; avg_resolution_days: number; next_due_at: string | null
  }
  requests: RequestRow[]
}

type ConsentsData = {
  kpis: { guests: number; with_record: number; marketing_email: number; marketing_whatsapp: number; withdrawals_30d: number; records_30d: number }
  by_purpose: Array<{ purpose: ConsentPurpose; granted: number; withdrawn: number }>
  recent: Array<{
    id: string; guest_id: string; guest_name: string; purpose: ConsentPurpose; granted: boolean
    legal_basis: string; source: string; policy_version: string | null; created_at: string; recorded_by_name: string | null
  }>
}

type Policy = {
  data_category: string; retention_months: number; action_after: string; legal_basis: string
  description: string; customized: boolean; updated_at: string | null; updated_by_name: string | null
}

type RetentionData = {
  policies: Policy[]
  preview: { inactive_guests: number; retained_expired: number; retained_active: number; anonymized_total: number; old_communications: number }
}

type Tab = 'requests' | 'consents' | 'retention'
type Filter = 'active' | 'closed' | 'all'

const ACTIVE: PrivacyRequestStatus[] = ['pending_verification', 'open', 'in_progress']

const EMPTY_FORM = { request_type: 'access' as PrivacyRequestType, name: '', email: '', phone: '', document: '', details: '', channel: 'front_desk' }

export default function PrivacyRequestsPage() {
  const { tt } = useTheme()
  const router = useRouter()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<ListData | null>(null)
  const [consents, setConsents] = useState<ConsentsData | null>(null)
  const [retention, setRetention] = useState<RetentionData | null>(null)
  const [tab, setTab] = useState<Tab>('requests')
  const [filter, setFilter] = useState<Filter>('active')
  const [form, setForm] = useState<typeof EMPTY_FORM | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, { months: string; action: string }>>({})

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [l, c, r] = await Promise.all([
        supabase.rpc('privacy_requests_list', { p_property_id: propertyId, p_status: null }),
        supabase.rpc('privacy_consents_overview', { p_property_id: propertyId }),
        supabase.rpc('privacy_retention_list', { p_property_id: propertyId }),
      ])
      if (!l.error && l.data) setList(l.data as ListData)
      if (!c.error && c.data) setConsents(c.data as ConsentsData)
      if (!r.error && r.data) setRetention(r.data as RetentionData)
      if (l.error) toast.error(rpcMessage(l.error, 'Não foi possível carregar as solicitações.'))
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const rows = useMemo(() => (list?.requests ?? []).filter((r) =>
    filter === 'all' ? true : filter === 'active' ? ACTIVE.includes(r.status) : !ACTIVE.includes(r.status),
  ), [list, filter])

  const publicUrl = typeof window !== 'undefined' && propertyId ? `${window.location.origin}/privacy/request?hotel=${propertyId}` : ''

  const create = async () => {
    if (!form || !propertyId) return
    setBusy('create')
    try {
      const { data, error } = await supabase.rpc('privacy_request_create', {
        p_property_id: propertyId,
        p_request_type: form.request_type,
        p_name: form.name,
        p_email: form.email || null,
        p_phone: form.phone || null,
        p_document: form.document || null,
        p_details: form.details || null,
        p_channel: form.channel,
        p_guest_id: null,
      })
      if (error) return void toast.error(rpcMessage(error))
      const res = data as { id: string; protocol: string }
      toast.success(`${tt('privacy.registered', 'Solicitação registrada')} · ${res.protocol}`)
      setForm(null)
      router.push(`/manager/privacy-requests/${res.id}`)
    } finally {
      setBusy(null)
    }
  }

  const savePolicy = async (p: Policy) => {
    if (!propertyId) return
    const e = edits[p.data_category]
    if (!e) return
    setBusy(`pol-${p.data_category}`)
    try {
      const { error } = await supabase.rpc('privacy_retention_save', {
        p_property_id: propertyId,
        p_category: p.data_category,
        p_retention_months: Number(e.months),
        p_action_after: e.action,
        p_legal_basis: null,
        p_description: null,
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(tt('privacy.policySaved', 'Prazo salvo.'))
      setEdits((prev) => { const n = { ...prev }; delete n[p.data_category]; return n })
      await load()
    } finally {
      setBusy(null)
    }
  }

  const sweep = async () => {
    if (!propertyId || !retention) return
    const total = retention.preview.inactive_guests + retention.preview.retained_expired
    const ok = await confirm({
      title: tt('privacy.sweepTitle', 'Aplicar a política de retenção?'),
      description: `${fmtInt(retention.preview.inactive_guests)} ${tt('privacy.sweepInactive', 'cadastros inativos serão anonimizados e')} ${fmtInt(retention.preview.retained_expired)} ${tt('privacy.sweepRetained', 'bloqueios fiscais vencidos serão concluídos. Não pode ser desfeito.')}`,
      confirmLabel: tt('privacy.sweepConfirm', 'Aplicar'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy('sweep')
    try {
      const { data, error } = await supabase.rpc('privacy_retention_sweep', { p_property_id: propertyId, p_apply: true })
      if (error) return void toast.error(rpcMessage(error))
      const res = data as { finalized: number; inactive: number; skipped: number }
      toast.success(total
        ? `${fmtInt(res.inactive - res.skipped)} ${tt('privacy.anonymizedN', 'anonimizados')} · ${fmtInt(res.finalized)} ${tt('privacy.finalizedN', 'bloqueios concluídos')}`
        : tt('privacy.sweepNothing', 'Nada fora do prazo hoje.'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  const copyPublicUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl)
      toast.success(tt('privacy.linkCopied', 'Link copiado.'))
    } catch {
      toast.error(tt('privacy.copyFailed', 'Não foi possível copiar.'))
    }
  }

  const k = list?.kpis
  const tabs: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'requests', label: tt('privacy.tabRequests', 'Solicitações'), icon: <Inbox size={14} strokeWidth={1.5} /> },
    { key: 'consents', label: tt('privacy.tabConsents', 'Consentimentos'), icon: <ShieldCheck size={14} strokeWidth={1.5} /> },
    { key: 'retention', label: tt('privacy.tabRetention', 'Retenção'), icon: <Archive size={14} strokeWidth={1.5} /> },
  ]

  return (
    <>
      <Header title={tt('nav.privacyRequests', 'Privacidade · LGPD')} />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="kicker mb-2">LGPD · {tt('privacy.kicker', 'titular de dados')}</p>
              <h1 className="font-display text-[34px] md:text-[44px] leading-none tracking-[-0.025em] text-ink-700">{tt('privacy.title', 'Privacidade do hóspede')}</h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('privacy.subtitle', 'Pedidos de acesso, correção e exclusão. Resposta em até 15 dias do pedido.')}
              </p>
            </div>
            <button type="button" onClick={() => setForm({ ...EMPTY_FORM })} className="cc-btn-primary self-start md:self-auto">
              <Plus size={15} strokeWidth={1.5} /> {tt('privacy.newRequest', 'Registrar solicitação')}
            </button>
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-4">
            <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}</div>
            <div className="h-72 rounded-[20px] skeleton-shimmer" />
          </div>
        ) : (
          <>
            <Reveal delay={0.05}>
              <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                <Kpi icon={<Inbox size={16} strokeWidth={1.5} />} label={tt('privacy.kpiOpen', 'Em aberto')} value={(k?.open ?? 0) + (k?.pending_verification ?? 0)}
                  meta={`${fmtInt(k?.pending_verification)} ${tt('privacy.awaitingVerification', 'aguardando verificação')}`} />
                <Kpi icon={<AlarmClock size={16} strokeWidth={1.5} />} label={tt('privacy.kpiDueSoon', 'Vencem em 3 dias')} value={k?.due_soon ?? 0} tone={(k?.due_soon ?? 0) > 0 ? 'attention' : undefined}
                  meta={k?.next_due_at ? `${tt('privacy.nextDue', 'próximo prazo')} · ${fmtDate(k.next_due_at)}` : tt('privacy.noDeadlines', 'sem prazos correndo')} />
                <Kpi icon={<Timer size={16} strokeWidth={1.5} />} label={tt('privacy.kpiOverdue', 'Fora do prazo')} value={k?.overdue ?? 0} tone={(k?.overdue ?? 0) > 0 ? 'alert' : undefined}
                  meta={tt('privacy.art19', 'Art. 19, II · 15 dias')} />
                <Kpi icon={<CheckCircle2 size={16} strokeWidth={1.5} />} label={tt('privacy.kpiDone', 'Concluídas em 30 dias')} value={k?.completed_30d ?? 0}
                  meta={`${tt('privacy.avgTime', 'tempo médio')} ${Number(k?.avg_resolution_days ?? 0).toLocaleString('pt-BR')} d`} />
              </div>
            </Reveal>

            <div className="flex gap-1 overflow-x-auto -mx-1 px-1" role="tablist">
              {tabs.map((tb) => (
                <button key={tb.key} type="button" role="tab" aria-selected={tab === tb.key} onClick={() => setTab(tb.key)}
                  className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm transition duration-domus-fast ease-domus',
                    tab === tb.key ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                  {tb.icon}{tb.label}
                </button>
              ))}
            </div>

            {tab === 'requests' ? (
              <div className="space-y-4">
                <section className="card-luxury p-0 overflow-hidden">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 border-b border-bone-300/60 dark:border-white/10">
                    <div className="flex gap-1">
                      {([['active', tt('privacy.filterActive', 'Em aberto')], ['closed', tt('privacy.filterClosed', 'Encerradas')], ['all', tt('common.all', 'Todas')]] as const).map(([f, label]) => (
                        <button key={f} type="button" onClick={() => setFilter(f)}
                          className={cn('rounded-full px-3 py-1.5 text-xs transition', filter === f ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="mono-label sm:ml-auto">{tt('privacy.deadlineRule', 'prazo conta da data do pedido')}</p>
                  </div>
                  {rows.length === 0 ? (
                    <EmptyState title={filter === 'active' ? tt('privacy.emptyActive', 'Nada requer você.') : tt('privacy.emptyAll', 'Nenhuma solicitação.')}
                      meta={tt('privacy.emptyMeta', 'pedidos do formulário público chegam aqui')} />
                  ) : (
                    <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                      {rows.map((r) => <RequestItem key={r.id} r={r} tt={tt} />)}
                    </ul>
                  )}
                </section>

                <section className="glass-subtle p-4 flex flex-col md:flex-row md:items-center gap-3">
                  <FileLock size={16} strokeWidth={1.5} className="text-sage-500 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-600">{tt('privacy.publicForm', 'Formulário público do hotel')}</p>
                    <p className="mono-label truncate">{publicUrl}</p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={copyPublicUrl} className="cc-btn-ghost !py-2 !text-xs"><Copy size={13} strokeWidth={1.5} /> {tt('privacy.copy', 'Copiar')}</button>
                    <Link href={`/privacy/request?hotel=${propertyId ?? ''}`} target="_blank" className="cc-btn-secondary !py-2 !text-xs">{tt('privacy.open', 'Abrir')}</Link>
                  </div>
                </section>
              </div>
            ) : null}

            {tab === 'consents' && consents ? (
              <div className="space-y-6">
                <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                  <Kpi icon={<ShieldCheck size={16} strokeWidth={1.5} />} label={tt('privacy.withRecord', 'Hóspedes com registro')} value={consents.kpis.with_record} meta={`${tt('segments.of', 'de')} ${fmtInt(consents.kpis.guests)}`} />
                  <Kpi icon={<ShieldCheck size={16} strokeWidth={1.5} />} label={tt('privacy.emailOptIn', 'Aceitam e-mail')} value={consents.kpis.marketing_email} meta={tt('privacy.consentBasis', 'consentimento vigente')} />
                  <Kpi icon={<ShieldCheck size={16} strokeWidth={1.5} />} label={tt('privacy.waOptIn', 'Aceitam WhatsApp')} value={consents.kpis.marketing_whatsapp} meta={tt('privacy.consentBasis', 'consentimento vigente')} />
                  <Kpi icon={<ShieldOff size={16} strokeWidth={1.5} />} label={tt('privacy.withdrawals', 'Revogações em 30 dias')} value={consents.kpis.withdrawals_30d} meta={`${fmtInt(consents.kpis.records_30d)} ${tt('privacy.records30', 'registros no período')}`} />
                </div>
                <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
                  <section className="card-luxury p-5 space-y-4">
                    <p className="kicker">{tt('privacy.byPurpose', 'Por finalidade')}</p>
                    <ul className="space-y-3">
                      {consents.by_purpose.map((p) => {
                        const total = p.granted + p.withdrawn || 1
                        return (
                          <li key={p.purpose}>
                            <div className="flex justify-between text-xs text-ink-500 mb-1">
                              <span>{tt(`crm.purpose.${p.purpose}`, CONSENT_PURPOSE_LABEL[p.purpose] ?? p.purpose)}</span>
                              <span className="font-mono tabular-nums">{p.granted}{p.withdrawn ? ` · ${p.withdrawn} ${tt('privacy.revoked', 'revog.')}` : ''}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-ink-100 dark:bg-white/10 overflow-hidden">
                              <div className="h-full bg-sage-500 rounded-full" style={{ width: `${(100 * p.granted) / total}%` }} />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                  <section className="card-luxury p-0 overflow-hidden">
                    <p className="kicker p-4 border-b border-bone-300/60 dark:border-white/10">{tt('privacy.recentConsents', 'Registros recentes')}</p>
                    {consents.recent.length === 0 ? (
                      <EmptyState title={tt('privacy.noConsents', 'Sem registros ainda.')} />
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-left">
                              <th className="mono-label font-normal px-4 py-2">{tt('privacy.when', 'Quando')}</th>
                              <th className="mono-label font-normal px-4 py-2">{tt('privacy.guest', 'Hóspede')}</th>
                              <th className="mono-label font-normal px-4 py-2">{tt('privacy.purpose', 'Finalidade')}</th>
                              <th className="mono-label font-normal px-4 py-2 hidden md:table-cell">{tt('privacy.basis', 'Base legal')}</th>
                              <th className="mono-label font-normal px-4 py-2 hidden md:table-cell">{tt('privacy.source', 'Origem')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-bone-300/50 dark:divide-white/5">
                            {consents.recent.map((c) => (
                              <tr key={c.id}>
                                <td className="px-4 py-2.5 font-mono text-xs text-ink-400 whitespace-nowrap">{fmtDateTime(c.created_at)}</td>
                                <td className="px-4 py-2.5 text-ink-700">{c.guest_name}</td>
                                <td className="px-4 py-2.5">
                                  <span className={cn('inline-flex items-center gap-1.5', c.granted ? 'text-ink-600' : 'text-ink-400')}>
                                    <span className={cn('h-1.5 w-1.5 rounded-full', c.granted ? 'status-dot-green' : 'bg-ink-200')} aria-hidden />
                                    {tt(`crm.purpose.${c.purpose}`, CONSENT_PURPOSE_LABEL[c.purpose] ?? c.purpose)}
                                    {!c.granted ? <span className="mono-label">· {tt('privacy.revokedFull', 'revogado')}</span> : null}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-xs text-ink-500 hidden md:table-cell">{LEGAL_BASIS_LABEL[c.legal_basis] ?? c.legal_basis}</td>
                                <td className="px-4 py-2.5 text-xs text-ink-500 hidden md:table-cell">{CONSENT_SOURCE_LABEL[c.source] ?? c.source}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            ) : null}

            {tab === 'retention' && retention ? (
              <div className="space-y-6">
                <section className="grid gap-4 md:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="card-luxury p-0 overflow-hidden">
                    <p className="kicker p-4 border-b border-bone-300/60 dark:border-white/10">{tt('privacy.retentionPolicy', 'Prazos de guarda')}</p>
                    <ul className="divide-y divide-bone-300/50 dark:divide-white/5">
                      {retention.policies.map((p) => {
                        const e = edits[p.data_category]
                        const months = e?.months ?? String(p.retention_months)
                        const action = e?.action ?? p.action_after
                        return (
                          <li key={p.data_category} className="p-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="text-sm text-ink-700">{tt(`privacy.cat.${p.data_category}`, RETENTION_CATEGORY_LABEL[p.data_category] ?? p.data_category)}</p>
                                {p.customized ? <span className="cc-badge-meta">{tt('privacy.customized', 'ajustado')}</span> : null}
                              </div>
                              <p className="text-xs text-ink-400 mt-0.5">{p.description}</p>
                              <p className="mono-label mt-1">{p.legal_basis}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <label className="sr-only" htmlFor={`m-${p.data_category}`}>{tt('privacy.months', 'Meses')}</label>
                              <input id={`m-${p.data_category}`} type="number" min={1} max={240} className="input !py-1.5 !w-20 text-sm" value={months}
                                onChange={(ev) => setEdits({ ...edits, [p.data_category]: { months: ev.target.value, action } })} />
                              <span className="text-xs text-ink-400">{tt('privacy.monthsShort', 'meses')}</span>
                              <label className="sr-only" htmlFor={`a-${p.data_category}`}>{tt('privacy.after', 'Depois')}</label>
                              <select id={`a-${p.data_category}`} className="input !py-1.5 !w-32 text-sm" value={action}
                                onChange={(ev) => setEdits({ ...edits, [p.data_category]: { months, action: ev.target.value } })}>
                                {Object.entries(RETENTION_ACTION_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                              </select>
                              <button type="button" onClick={() => savePolicy(p)} disabled={!e || busy === `pol-${p.data_category}`} className="cc-btn-ghost !p-2" aria-label={tt('common.save', 'Salvar')}>
                                {busy === `pol-${p.data_category}` ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Save size={14} strokeWidth={1.5} />}
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                  <aside className="card-luxury p-5 space-y-4 self-start">
                    <p className="kicker">{tt('privacy.outOfTerm', 'Fora do prazo hoje')}</p>
                    <dl className="space-y-3 text-sm">
                      <Stat label={tt('privacy.inactiveGuests', 'Cadastros inativos')} value={retention.preview.inactive_guests} />
                      <Stat label={tt('privacy.retainedExpired', 'Bloqueios fiscais vencidos')} value={retention.preview.retained_expired} />
                      <Stat label={tt('privacy.oldComms', 'Comunicações antigas')} value={retention.preview.old_communications} />
                    </dl>
                    <div className="pt-3 border-t border-bone-300/60 dark:border-white/10 space-y-1 text-xs text-ink-400">
                      <p>{fmtInt(retention.preview.anonymized_total)} {tt('privacy.anonymizedTotal', 'titulares anonimizados')}</p>
                      <p>{fmtInt(retention.preview.retained_active)} {tt('privacy.retainedActive', 'com nome e documento bloqueados por obrigação fiscal')}</p>
                    </div>
                    <button type="button" onClick={sweep} disabled={busy === 'sweep'} className="cc-btn-secondary w-full">
                      {busy === 'sweep' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Hourglass size={14} strokeWidth={1.5} />}
                      {tt('privacy.applyPolicy', 'Aplicar política')}
                    </button>
                  </aside>
                </section>
              </div>
            ) : null}
          </>
        )}
      </main>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={tt('privacy.newRequest', 'Registrar solicitação')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={create} disabled={busy === 'create' || (form?.name.trim().length ?? 0) < 3} className="cc-btn-primary">
              {busy === 'create' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('privacy.register', 'Registrar')}
            </button>
          </div>
        }
      >
        {form ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5 col-span-2 sm:col-span-1">
                <label className="cc-label" htmlFor="pr-type">{tt('privacy.type', 'Pedido')}</label>
                <select id="pr-type" className="input" value={form.request_type} onChange={(e) => setForm({ ...form, request_type: e.target.value as PrivacyRequestType })}>
                  {(Object.keys(REQUEST_TYPE_LABEL) as PrivacyRequestType[]).map((t) => <option key={t} value={t}>{REQUEST_TYPE_LABEL[t]}</option>)}
                </select>
              </div>
              <div className="space-y-1.5 col-span-2 sm:col-span-1">
                <label className="cc-label" htmlFor="pr-channel">{tt('privacy.channel', 'Recebido por')}</label>
                <select id="pr-channel" className="input" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
                  {['front_desk', 'email', 'phone', 'whatsapp'].map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="pr-name">{tt('privacy.requesterName', 'Nome do titular')}</label>
              <input id="pr-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5 col-span-2 sm:col-span-1">
                <label className="cc-label" htmlFor="pr-email">E-mail</label>
                <input id="pr-email" type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="space-y-1.5 col-span-2 sm:col-span-1">
                <label className="cc-label" htmlFor="pr-phone">{tt('privacy.phone', 'Telefone')}</label>
                <input id="pr-phone" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="pr-doc">{tt('privacy.document', 'Documento conferido')}</label>
              <input id="pr-doc" className="input" placeholder="CPF ou passaporte" value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label className="cc-label" htmlFor="pr-details">{tt('privacy.details', 'O que o titular pediu')}</label>
              <textarea id="pr-details" rows={3} className="input" value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} />
            </div>
            <p className="text-[11px] text-ink-400">{tt('privacy.registerNote', 'Registrada pela equipe, a identidade conta como conferida. O prazo de 15 dias começa agora.')}</p>
          </div>
        ) : null}
      </Modal>
      <ConfirmHost />
    </>
  )
}

function RequestItem({ r, tt }: { r: RequestRow; tt: (k: string, f: string) => string }) {
  const active = ACTIVE.includes(r.status)
  const elapsed = Math.min(100, Math.max(0, Math.round(((15 - r.days_left) / 15) * 100)))
  return (
    <li>
      <Link href={`/manager/privacy-requests/${r.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-bone-100/60 dark:hover:bg-white/5 transition duration-domus-fast ease-domus">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm text-ink-700">{REQUEST_TYPE_LABEL[r.request_type]}</p>
            <span className="mono-label">{REQUEST_TYPE_ARTICLE[r.request_type]}</span>
            {r.status === 'pending_verification' ? <span className="cc-badge-attention">{tt('privacy.unverified', 'identidade pendente')}</span> : null}
          </div>
          <p className="text-xs text-ink-500 mt-0.5 truncate">
            {r.guest_name ?? r.requester_name}{r.guest_name && r.guest_name !== r.requester_name ? ` · ${r.requester_name}` : ''} · {CHANNEL_LABEL[r.channel] ?? r.channel}
          </p>
          <p className="mono-label mt-0.5">{r.protocol} · {fmtDate(r.received_at)}</p>
          {active ? (
            <div className="mt-2 h-1 w-full max-w-xs rounded-full bg-ink-100 dark:bg-white/10 overflow-hidden" aria-hidden>
              <div className={cn('h-full rounded-full', r.overdue ? 'bg-status-alert' : r.days_left <= 3 ? 'bg-status-attention' : 'bg-sage-500')} style={{ width: `${elapsed}%` }} />
            </div>
          ) : null}
        </div>
        <div className="text-right shrink-0">
          {active ? (
            <DeadlineChip daysLeft={r.days_left} overdue={r.overdue} tt={tt} />
          ) : (
            <span className="mono-label">{REQUEST_STATUS_LABEL[r.status]}{r.completed_at ? ` · ${fmtDate(r.completed_at)}` : ''}</span>
          )}
          {active ? <p className="mono-label mt-1">{REQUEST_STATUS_LABEL[r.status]}</p> : null}
        </div>
        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 shrink-0" />
      </Link>
    </li>
  )
}

function Kpi({ icon, label, value, meta, tone }: { icon: React.ReactNode; label: string; value: number; meta?: string; tone?: 'attention' | 'alert' }) {
  return (
    <div className={cn('card-luxury p-4 md:p-5', tone === 'alert' && 'ring-1 ring-status-alert-border', tone === 'attention' && 'ring-1 ring-status-attention-border')}>
      <div className={cn('flex items-center gap-2', tone === 'alert' ? 'text-status-alert-text' : tone === 'attention' ? 'text-status-attention-text' : 'text-ink-400')}>
        {icon}<p className="kicker !text-[10px] !text-current">{label}</p>
      </div>
      <p className="font-display text-[26px] md:text-[32px] leading-none text-ink-700 mt-3 tabular-nums"><CountUp value={Number(value) || 0} /></p>
      {meta ? <p className="mono-label mt-2 truncate">{meta}</p> : null}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-ink-500">{label}</dt>
      <dd className="font-display text-xl text-ink-700 tabular-nums">{fmtInt(value)}</dd>
    </div>
  )
}
