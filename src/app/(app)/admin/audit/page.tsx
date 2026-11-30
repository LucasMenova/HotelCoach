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

import { useEffect, useMemo, useState } from 'react'
import Header from '@/components/layout/Header'
import { supabase } from '@/lib/supabase'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import {
  Shield, Filter, Download, RefreshCw, Search, Clock, User,
  Loader2, ChevronDown, Activity,
} from 'lucide-react'
import clsx from 'clsx'

import { getBcpLocaleNow } from '@/lib/utils'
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
  'finance-intel': '#1F5C5E',
  operations: '#D9621C',
  wellness: '#5C7150',
  identity: '#7E735F',
  platform: '#4E8580',
}

function toneFor(eventType: string): 'ready' | 'attention' | 'alert' | 'neutral' {
  if (/error|fail|rejected|denied/i.test(eventType)) return 'alert'
  if (/pending|requested|due|depleted|deviation/i.test(eventType)) return 'attention'
  if (/completed|approved|resolved|ready|generated|granted/i.test(eventType)) return 'ready'
  return 'neutral'
}

const TYPE_TONE_CLASS: Record<'ready' | 'attention' | 'alert' | 'neutral', string> = {
  ready: 'bg-sage-50 text-sage-600 border-sage-200',
  attention: 'bg-clay-50 text-clay-500 border-clay-200',
  alert: 'bg-clay-100 text-clay-600 border-clay-300',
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

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) {
        setError(t('audit.sessionExpired'))
        return
      }
      const params = new URLSearchParams({
        property: currentProperty.id,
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
        setError(`${t('audit.loadFailed')} (HTTP ${res.status}) ${text}`.trim())
        return
      }
      const data = (await res.json()) as { events: EventRow[] }
      setRows(data.events || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'network error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProperty.id, serviceFilter, typeFilter])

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
    a.download = `hotel-coach-audit-${currentProperty.id}-${Date.now()}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="page-enter min-h-screen bg-cc-surface">
      <Header />

      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10">
        {/* Hero header — owner voice, not ops-dashboard voice */}
        <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-8">
          <div className="max-w-2xl">
            <p className="cc-kicker mb-3 flex items-center gap-1.5">
              <Shield size={12} strokeWidth={1.5} />
              Auditoria · {currentProperty.name}
            </p>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[26px] md:text-cc-display-sm lg:text-cc-display-md">
              O que aconteceu no
              <em className="text-clay-300 not-italic"> seu hotel</em>.
            </h1>
            <p className="text-[13px] text-cc-text-muted mt-3 leading-relaxed">
              Histórico completo de atividade registrada em{' '}
              <code className="font-mono text-[11.5px]">event_log</code> — aprovações,
              entregas, chamados, automações, logins. Só eventos da propriedade ativa,
              filtrados por RLS.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => load()}
              disabled={loading}
              className="cc-btn-ghost"
              title={t('audit.reload')}
            >
              <RefreshCw
                size={13}
                strokeWidth={1.5}
                className={loading ? 'animate-spin' : ''}
              />
              {t('audit.reload')}
            </button>
            <button onClick={handleExport} className="cc-btn-primary">
              <Download size={13} strokeWidth={1.5} />
              CSV
            </button>
          </div>
        </header>

        {/* Filter bar */}
        <div className="cc-card p-3 mb-6 flex items-center flex-wrap gap-3">
          <div className="flex items-center gap-1.5 text-[11px] text-cc-text-muted font-mono px-1.5">
            <Filter size={11} strokeWidth={1.5} />
            filtros
          </div>

          <div className="relative">
            <select
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="cc-input pr-8 max-w-[180px]"
            >
              <option value="">{t('audit.allServices')}</option>
              {services.map((s) => (
                <option key={s} value={s}>
                  {SERVICE_LABELS[s] ?? s}
                </option>
              ))}
            </select>
            <ChevronDown
              size={12}
              strokeWidth={1.5}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-bone-400 pointer-events-none"
            />
          </div>

          <div className="relative">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="cc-input pr-8 max-w-[220px]"
            >
              <option value="">{t('audit.allTypes')}</option>
              {types.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <ChevronDown
              size={12}
              strokeWidth={1.5}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-bone-400 pointer-events-none"
            />
          </div>

          <div className="relative flex-1 min-w-[200px]">
            <Search
              size={13}
              strokeWidth={1.5}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-bone-400 pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('audit.searchPlaceholder')}
              className="cc-input pl-9"
            />
          </div>
        </div>

        {/* Error banner */}
        {error ? (
          <div className="rounded-cc-md border border-clay-200 bg-clay-50 px-4 py-3 text-[13px] text-clay-600 mb-6">
            {error}
          </div>
        ) : null}

        {/* Events list */}
        <div className="cc-card overflow-hidden">
          {loading && filtered.length === 0 ? (
            <div className="p-16 text-center text-bone-500">
              <Loader2 size={22} strokeWidth={1.5} className="animate-spin inline-block mr-2" />
              {t('audit.loading')}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-16 text-center">
              <Activity
                size={22}
                strokeWidth={1.5}
                className="mx-auto text-bone-400 mb-3"
              />
              <p className="font-display italic text-[20px] text-ink-500 mb-1">
                {t('audit.empty')}
              </p>
              <p className="text-[12.5px] text-cc-text-muted">
                {search || serviceFilter || typeFilter
                  ? t('audit.emptyFiltered')
                  : t('audit.emptyHint')}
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
                      onClick={() => toggle(r.id)}
                      className="w-full text-left px-5 py-3.5 hover:bg-bone-50 transition duration-cc-fast flex items-start gap-4"
                    >
                      <span
                        className="mt-1.5 w-2 h-2 rounded-full shrink-0"
                        style={{ background: SERVICE_COLORS[r.source_service] ?? '#A9A9B0' }}
                        aria-hidden
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span
                            className={clsx(
                              'inline-block px-2 py-0.5 rounded-full border text-[11px] font-mono',
                              TYPE_TONE_CLASS[tone],
                            )}
                          >
                            {r.event_type}
                          </span>
                          <span className="text-[11px] font-mono text-bone-500">
                            {SERVICE_LABELS[r.source_service] ?? r.source_service}
                          </span>
                          {r.entity_type ? (
                            <span className="text-[11px] text-cc-text-muted">
                              · {r.entity_type}
                              {r.entity_id ? (
                                <span className="font-mono text-bone-500">
                                  {' '}
                                  {r.entity_id}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-[11px] text-bone-500 font-mono">
                          <span className="inline-flex items-center gap-1">
                            <Clock size={10} strokeWidth={1.5} />
                            {new Date(r.created_at).toLocaleString(getBcpLocaleNow(), {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                          {r.actor_id ? (
                            <span className="inline-flex items-center gap-1 truncate max-w-[200px]">
                              <User size={10} strokeWidth={1.5} />
                              {r.actor_id.slice(0, 14)}
                              {r.actor_role ? (
                                <span className="text-bone-400">· {r.actor_role}</span>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <ChevronDown
                        size={14}
                        strokeWidth={1.5}
                        className={clsx(
                          'text-bone-400 shrink-0 mt-1 transition duration-cc-fast',
                          isOpen && 'rotate-180',
                        )}
                      />
                    </button>

                    {isOpen ? (
                      <div className="px-5 pb-5 pt-2 bg-bone-50 border-t border-bone-200">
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
                        <pre className="font-mono text-[11.5px] leading-relaxed bg-white border border-bone-200 rounded-cc-sm p-4 overflow-auto max-h-96 text-ink-500">
                          {JSON.stringify(r.payload, null, 2)}
                        </pre>
                        {(r.ip || r.user_agent) && (
                          <p className="text-[10.5px] text-bone-400 mt-2 font-mono">
                            {r.ip ? <>ip: {r.ip} · </> : null}
                            {r.user_agent ? <>ua: {r.user_agent}</> : null}
                          </p>
                        )}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <p className="mt-6 text-center text-[11px] text-cc-text-muted font-mono">
          {t('audit.showing')
            .replace('{shown}', filtered.length.toString())
            .replace('{total}', rows.length.toString())}
        </p>
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="cc-kicker mb-1">{label}</div>
      <div className="text-ink-500 break-all">{value}</div>
    </div>
  )
}
