'use client'

// Owner-scoped audit page — "o que aconteceu no meu hotel?"
//
// This is distinct from the standalone admin dashboard (which operators
// use to see every property across tenants). Here the owner can see
// their own property's event trail without depending on the admin.
//
// Middleware gates /admin/* to role=owner, so only owners reach this
// page. The platform/audit edge function also role-gates to owner or
// manager and scopes by property_id, so RLS + role check stack cleanly.
//
// UX philosophy (aligned with Finding #01 — owner home): calm, scannable,
// filter-light. One search box + 2 dropdowns, not a kitchen sink.

import { useCallback, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import Header from '@/components/layout/Header'
import { useFx } from '@/components/fx/FxProvider'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { supabase } from '@/lib/supabase'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import {
  Shield, Filter, Download, RefreshCw, Search, Clock, User,
  ChevronDown, Activity, AlertCircle,
} from 'lucide-react'
import clsx from 'clsx'

import { getBcpLocaleNow } from '@/lib/utils'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
interface EventRow {
  id: string
  event_type: string
  source_service: string
  property_id: string | null
  actor_id: string | null
  actor_role: string | null
  entity_type: string | null
  entity_id: string | null
  payload: Record<string, unknown>
  created_at: string
  ip: string | null
  user_agent: string | null
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!

const SERVICE_LABELS: Record<string, string> = {
  identity: 'Identity',
  'finance-intel': 'Financeiro',
  operations: 'Operações',
  wellness: 'Wellness',
  platform: 'Plataforma',
}

// Per-service accent dot — same palette the admin uses so event_log
// feels consistent across surfaces.
const SERVICE_COLORS: Record<string, string> = {
  'finance-intel': '#1F5C5E', // verdigris-500
  operations: '#D9621C',      // ember-400
  wellness: '#86AFA8',        // verdigris-300
  identity: '#7E735F',        // marfim-500
  platform: '#5D7479',        // petróleo-300
}
const SERVICE_FALLBACK = '#AC9E83' // marfim-400

function toneFor(eventType: string): 'ready' | 'attention' | 'alert' | 'neutral' {
  if (/error|fail|rejected|denied/i.test(eventType)) return 'alert'
  if (/pending|requested|due|depleted|deviation/i.test(eventType)) return 'attention'
  if (/completed|approved|resolved|ready|generated|granted/i.test(eventType)) return 'ready'
  return 'neutral'
}

const TYPE_TONE_CLASS: Record<'ready' | 'attention' | 'alert' | 'neutral', string> = {
  ready: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  attention: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  alert: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
  neutral: 'bg-bone-100 text-ink-500 border-bone-200',
}

export default function OwnerAuditPage() {
  const { currentProperty } = useProperty()
  const { t } = useTheme()
  const [rows, setRows] = useState<EventRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [serviceFilter, setServiceFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const tRef = useRef(t)
  tRef.current = t
  const propertyId = currentProperty?.id

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    setError(null)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) {
        setError(tRef.current('audit.sessionExpired'))
        return
      }
      const params = new URLSearchParams({
        property: propertyId,
        limit: '200',
      })
      if (serviceFilter) params.set('service', serviceFilter)
      if (typeFilter) params.set('type', typeFilter)

      const res = await fetch(
        `${SUPABASE_URL}/functions/v1/platform/audit?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}`, apikey: PUBLISHABLE_KEY },
        },
      )
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        setError(`${tRef.current('audit.loadFailed')} (HTTP ${res.status}) ${text}`.trim())
        return
      }
      const data = (await res.json()) as { events: EventRow[] }
      setRows(data.events || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'network error')
    } finally {
      setLoading(false)
    }
  }, [propertyId, serviceFilter, typeFilter])

  usePageBootstrap(load, setLoading)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => {
      const blob = [
        r.event_type,
        r.source_service,
        r.entity_type,
        r.entity_id,
        r.actor_id,
        r.actor_role,
        JSON.stringify(r.payload ?? {}),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return blob.includes(q)
    })
  }, [rows, search])

  const services = useMemo(
    () => Array.from(new Set(rows.map((r) => r.source_service))).sort(),
    [rows],
  )
  const types = useMemo(
    () => Array.from(new Set(rows.map((r) => r.event_type))).sort(),
    [rows],
  )

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleExport() {
    const { data: sess } = await supabase.auth.getSession()
    const token = sess.session?.access_token
    if (!token) return
    // GET with Authorization header opens via fetch + blob rather than
    // window.open (which doesn't pass headers). Same effect, proper auth.
    const res = await fetch(
      `${SUPABASE_URL}/functions/v1/platform/audit/export?property=${currentProperty.id}`,
      {
        headers: { Authorization: `Bearer ${token}`, apikey: PUBLISHABLE_KEY },
      },
    )
    if (!res.ok) {
      setError(t('audit.exportFailed'))
      return
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `mobius-hotel-auditoria-${currentProperty.id}-${Date.now()}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce
  const lastEventAt = rows[0]?.created_at
  const hasFilters = !!(search || serviceFilter || typeFilter)

  return (
    <div>
      <Header />

      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        {/* Hero — voz do dono, não de painel operacional */}
        <Reveal className="flex flex-col md:flex-row md:items-end md:justify-between gap-5">
          <div className="max-w-2xl">
            <p className="kicker flex items-center gap-1.5">
              <Shield size={12} strokeWidth={1.5} />
              Auditoria · {currentProperty.name}
            </p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[32px] md:text-mh-display-l mt-3">
              O que aconteceu no
              <em className="not-italic text-gradient-ember"> seu hotel</em>.
            </h1>
            <p className="text-sm text-ink-400 mt-3 leading-relaxed">
              Aprovações, entregas, chamados, automações e logins — só da propriedade ativa, filtrados por RLS.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => load()}
              disabled={loading}
              className="cc-btn-secondary"
              title={t('audit.reload')}
            >
              <RefreshCw size={14} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} />
              {t('audit.reload')}
            </button>
            <button type="button" onClick={handleExport} className="cc-btn-primary">
              <Download size={14} strokeWidth={1.5} />
              CSV
            </button>
          </div>
        </Reveal>

        {/* Resumo */}
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Eventos" loading={loading && rows.length === 0}>
            <CountUp value={rows.length} />
          </Stat>
          <Stat label="Serviços" loading={loading && rows.length === 0}>
            <CountUp value={services.length} />
          </Stat>
          <Stat label="Último" loading={loading && rows.length === 0} mono>
            {lastEventAt
              ? new Date(lastEventAt).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
              : '—'}
          </Stat>
        </div>

        {/* Filtros */}
        <div className="glass p-3 flex items-center flex-wrap gap-2.5">
          <div className="mono-label flex items-center gap-1.5 px-1.5">
            <Filter size={12} strokeWidth={1.5} />
            filtros
          </div>

          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            aria-label={t('audit.allServices')}
            className="cc-input !w-auto min-w-[150px] max-w-[200px]"
          >
            <option value="">{t('audit.allServices')}</option>
            {services.map((s) => (
              <option key={s} value={s}>
                {SERVICE_LABELS[s] ?? s}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label={t('audit.allTypes')}
            className="cc-input !w-auto min-w-[160px] max-w-[240px]"
          >
            <option value="">{t('audit.allTypes')}</option>
            {types.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[200px]">
            <Search
              size={14}
              strokeWidth={1.5}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('audit.searchPlaceholder')}
              className="cc-input !pl-10"
            />
          </div>
        </div>

        {/* Erro */}
        {error ? (
          <div role="alert" className="rounded-[16px] border border-status-alert-border bg-status-alert-soft px-4 py-3 flex items-start gap-3 animate-scale-in">
            <AlertCircle size={16} strokeWidth={1.5} className="text-status-alert-text shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm text-status-alert-text">Não foi possível carregar. Tente de novo em um momento.</p>
              <p className="mono-label mt-1 break-all">{error}</p>
            </div>
          </div>
        ) : null}

        {/* Lista de eventos */}
        <div className="card-luxury overflow-hidden">
          {loading && filtered.length === 0 ? (
            <ul className="divide-y divide-bone-100" aria-busy="true" aria-live="polite">
              <li className="sr-only">{t('audit.loading')}</li>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <li key={i} className="px-5 py-4 flex items-start gap-4">
                  <span className="mt-1.5 w-2 h-2 rounded-full skeleton-shimmer bg-ink-700/[0.08] dark:bg-white/[0.08]" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-48 max-w-full rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                    <div className="h-3 w-32 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                  </div>
                </li>
              ))}
            </ul>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <span className="mx-auto w-14 h-14 rounded-full flex items-center justify-center text-ink-400 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10">
                <Activity size={22} strokeWidth={1.5} />
              </span>
              <p className="font-display text-[24px] text-ink-700 mt-5">
                {t('audit.empty')}
              </p>
              <p className="text-sm text-ink-400 mt-2">
                {hasFilters ? t('audit.emptyFiltered') : t('audit.emptyHint')}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-bone-100">
              {filtered.map((r) => {
                const tone = toneFor(r.event_type)
                const isOpen = expanded.has(r.id)
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => toggle(r.id)}
                      aria-expanded={isOpen}
                      className={clsx(
                        'w-full text-left px-4 sm:px-5 py-3.5 flex items-start gap-4 transition-colors duration-mh-fast ease-mh',
                        isOpen ? 'bg-white/40 dark:bg-white/[0.04]' : 'hover:bg-white/30 dark:hover:bg-white/[0.03]',
                      )}
                    >
                      <span
                        className="mt-1.5 w-2 h-2 rounded-full shrink-0 ring-4 ring-white/40 dark:ring-white/5"
                        style={{ background: SERVICE_COLORS[r.source_service] ?? SERVICE_FALLBACK }}
                        aria-hidden
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span
                            className={clsx(
                              'inline-block px-2.5 py-0.5 rounded-full border text-[11px] font-mono',
                              TYPE_TONE_CLASS[tone],
                            )}
                          >
                            {r.event_type}
                          </span>
                          <span className="mono-label">
                            {SERVICE_LABELS[r.source_service] ?? r.source_service}
                          </span>
                          {r.entity_type ? (
                            <span className="text-xs text-ink-400">
                              · {r.entity_type}
                              {r.entity_id ? (
                                <span className="font-mono text-ink-300"> {r.entity_id}</span>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-3 mt-1.5 text-[11px] text-ink-400 font-mono tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Clock size={11} strokeWidth={1.5} />
                            {new Date(r.created_at).toLocaleString(getBcpLocaleNow(), {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                          {r.actor_id ? (
                            <span className="inline-flex items-center gap-1 truncate max-w-[220px]">
                              <User size={11} strokeWidth={1.5} />
                              {r.actor_id.slice(0, 14)}
                              {r.actor_role ? (
                                <span className="text-ink-300">· {r.actor_role}</span>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <ChevronDown
                        size={16}
                        strokeWidth={1.5}
                        className={clsx(
                          'text-ink-300 shrink-0 mt-1 transition-transform duration-mh-base ease-mh',
                          isOpen && 'rotate-180',
                        )}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {isOpen ? (
                        <motion.div
                          key="detail"
                          initial={rich ? { height: 0, opacity: 0 } : false}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={rich ? { height: 0, opacity: 0 } : undefined}
                          transition={{ duration: 0.26, ease: [0.2, 0.8, 0.2, 1] }}
                          className="overflow-hidden"
                        >
                          <div className="px-4 sm:px-5 pb-5 pt-1 bg-white/40 dark:bg-white/[0.04] border-t border-bone-100">
                            <div className="grid sm:grid-cols-2 gap-4 py-3 text-[11.5px] font-mono text-ink-400">
                              <Field label="id" value={r.id} />
                              <Field
                                label="created_at"
                                value={new Date(r.created_at).toLocaleString(getBcpLocaleNow(), {
                                  dateStyle: 'full',
                                  timeStyle: 'medium',
                                })}
                              />
                              <Field label="actor_id" value={r.actor_id ?? '—'} />
                              <Field label="actor_role" value={r.actor_role ?? '—'} />
                            </div>
                            <pre className="font-mono text-[11.5px] leading-relaxed rounded-[14px] p-4 overflow-auto max-h-96 text-ink-600 bg-marfim-50/70 dark:bg-petroleo-900/60 border border-[color:var(--glass-border-soft)]">
                              {JSON.stringify(r.payload, null, 2)}
                            </pre>
                            {(r.ip || r.user_agent) && (
                              <p className="mono-label !normal-case !tracking-normal mt-2 break-all">
                                {r.ip ? <>ip: {r.ip} · </> : null}
                                {r.user_agent ? <>ua: {r.user_agent}</> : null}
                              </p>
                            )}
                          </div>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <p className="mono-label text-center">
          {t('audit.showing')
            .replace('{shown}', filtered.length.toString())
            .replace('{total}', rows.length.toString())}
        </p>
      </div>
    </div>
  )
}

function Stat({
  label, loading, mono = false, children,
}: { label: string; loading: boolean; mono?: boolean; children: React.ReactNode }) {
  return (
    <div className="card-luxury px-4 py-3.5">
      <p className="mono-label">{label}</p>
      {loading ? (
        <div className="h-7 w-14 mt-1.5 rounded-[8px] skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
      ) : (
        <p className={clsx('mt-1 text-ink-700 tabular-nums leading-none', mono ? 'font-mono text-[20px] md:text-[22px]' : 'font-display text-[26px] md:text-[30px] tracking-[-0.02em]')}>
          {children}
        </p>
      )}
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="mono-label mb-1">{label}</div>
      <div className="text-ink-600 break-all">{value}</div>
    </div>
  )
}
