'use client'

/**
 * /manager/developers — API pública e webhooks do hotel.
 *
 * Três abas: chaves de API (segredo exibido uma vez, revogação, último uso,
 * requisições), webhooks (endpoints, evento de teste, log de entregas com
 * reenvio) e documentação gerada do OpenAPI. Dados via RPCs SECURITY
 * DEFINER da migration 111 (owner/manager). Segredos nunca voltam ao
 * navegador depois da criação.
 *
 * Atalhos: Alt+1/2/3 trocam de aba · Alt+N cria chave ou endpoint.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, KeyRound, ShieldCheck, Webhook } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { cn } from '@/lib/utils'
import { KeysPanel } from './_components/KeysPanel'
import { WebhooksPanel } from './_components/WebhooksPanel'
import { DocsPanel } from './_components/DocsPanel'
import type { ApiKeyRow, DeliveryRow, EndpointRow, Overview, RequestRow } from './_components/types'

type Tab = 'keys' | 'webhooks' | 'docs'

export default function DevelopersPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { tt } = useTheme()
  const { formatRelative } = useLocalizedFormatters()

  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [tab, setTab] = useState<Tab>('keys')
  const [overview, setOverview] = useState<Overview | null>(null)
  const [keys, setKeys] = useState<ApiKeyRow[]>([])
  const [requests, setRequests] = useState<RequestRow[]>([])
  const [endpoints, setEndpoints] = useState<EndpointRow[]>([])
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([])
  const [createSignal, setCreateSignal] = useState({ keys: 0, webhooks: 0 })
  const tabRef = useRef<Tab>('keys')
  useEffect(() => {
    tabRef.current = tab
  }, [tab])

  const fetchAll = useCallback(async () => {
    if (!propertyId) return
    const [ov, ks, rq, eps, dl] = await Promise.all([
      supabase.rpc('developer_overview', { p_property_id: propertyId }),
      supabase.rpc('api_key_list', { p_property_id: propertyId }),
      supabase.rpc('api_request_list', { p_property_id: propertyId, p_key_id: null, p_limit: 30 }),
      supabase.rpc('webhook_endpoint_list', { p_property_id: propertyId }),
      supabase.rpc('webhook_delivery_list', { p_property_id: propertyId, p_endpoint_id: null, p_status: null, p_limit: 50 }),
    ])
    setForbidden(ov.error?.code === '42501' || ov.error?.message === 'forbidden')
    if (!ov.error && ov.data) setOverview(ov.data as Overview)
    if (!ks.error && Array.isArray(ks.data)) setKeys(ks.data as ApiKeyRow[])
    if (!rq.error && Array.isArray(rq.data)) setRequests(rq.data as RequestRow[])
    if (!eps.error && Array.isArray(eps.data)) setEndpoints(eps.data as EndpointRow[])
    if (!dl.error && Array.isArray(dl.data)) setDeliveries(dl.data as DeliveryRow[])
  }, [propertyId])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      await fetchAll()
    } finally {
      setLoading(false)
    }
  }, [propertyId, fetchAll])

  usePageBootstrap(load, setLoading)

  // Recarrega sem skeleton (após ações).
  const reload = useCallback(async () => {
    await fetchAll()
  }, [fetchAll])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (e.code === 'Digit1') setTab('keys')
      else if (e.code === 'Digit2') setTab('webhooks')
      else if (e.code === 'Digit3') setTab('docs')
      else if (e.code === 'KeyN') {
        const next: 'keys' | 'webhooks' = tabRef.current === 'webhooks' ? 'webhooks' : 'keys'
        setTab(next)
        setCreateSignal((s) => ({ ...s, [next]: s[next] + 1 }))
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const tabs: Array<{ id: Tab; label: string; icon: typeof KeyRound; count?: number }> = [
    { id: 'keys', label: tt('dev.tab.keys', 'Chaves de API'), icon: KeyRound, count: overview?.keys_active },
    { id: 'webhooks', label: tt('dev.tab.webhooks', 'Webhooks'), icon: Webhook, count: overview?.endpoints_active },
    { id: 'docs', label: tt('dev.tab.docs', 'Documentação'), icon: BookOpen },
  ]

  const successRate =
    overview && overview.succeeded_24h + overview.failed_24h > 0
      ? Math.round((overview.succeeded_24h / (overview.succeeded_24h + overview.failed_24h)) * 100)
      : null

  const kpis = overview
    ? [
        {
          label: tt('dev.kpi.keys', 'Chaves ativas'),
          value: String(overview.keys_active),
          meta: `${overview.keys_live} ${tt('dev.kpi.live', 'produção')} · ${overview.keys_test} ${tt('dev.kpi.test', 'teste')}`,
        },
        {
          label: tt('dev.kpi.requests', 'Requisições 24 h'),
          value: overview.requests_24h.toLocaleString('pt-BR'),
          meta: overview.last_request_at
            ? `${overview.errors_24h} ${tt('dev.kpi.errors', 'erros')} · ${tt('dev.kpi.last', 'última')} ${formatRelative(overview.last_request_at)}`
            : tt('dev.kpi.noRequests', 'nenhuma ainda'),
        },
        {
          label: tt('dev.kpi.deliveries', 'Entregas 24 h'),
          value: String(overview.deliveries_24h),
          meta: successRate != null ? `${successRate}% ${tt('dev.kpi.success', 'entregues')}` : tt('dev.kpi.noDeliveries', 'sem entregas concluídas'),
        },
        {
          label: tt('dev.kpi.queue', 'Fila de webhooks'),
          value: String(overview.queue),
          meta: `${overview.endpoints_active} ${tt('dev.kpi.of', 'de')} ${overview.endpoints_total} ${tt('dev.kpi.endpoints', 'endpoints ativos')}`,
        },
      ]
    : []

  return (
    <>
      <Header title={tt('dev.title', 'Desenvolvedores')} />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="kicker mb-2">{tt('dev.kicker', 'Plataforma aberta')}</p>
              <h1 className="font-display text-[34px] md:text-[44px] leading-none tracking-[-0.025em] text-ink-700">
                {tt('dev.title', 'Desenvolvedores')}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('dev.lede', 'API REST e webhooks para conectar motor de reservas, CRM, BI e parceiros. Cada chave enxerga só este hotel.')}
              </p>
            </div>
            <div className="glass-subtle px-4 py-3 flex items-center gap-3">
              <ShieldCheck size={18} strokeWidth={1.5} className="text-sage-500" />
              <div>
                <p className="mono-label">{tt('dev.security', 'Segredos')}</p>
                <p className="text-sm text-ink-700 mt-0.5">{tt('dev.securityBody', 'Só o hash fica guardado')}</p>
              </div>
            </div>
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-6">
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-24 rounded-[20px] skeleton-shimmer" />
              ))}
            </div>
            <div className="h-10 w-80 max-w-full rounded-full skeleton-shimmer" />
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-36 rounded-[20px] skeleton-shimmer" />
              ))}
            </div>
          </div>
        ) : forbidden || !propertyId ? (
          <div className="card-luxury">
            <EmptyState
              title={tt('dev.forbidden', 'Área do gerente.')}
              description={tt('dev.forbiddenBody', 'Chaves de API e webhooks são geridos pelo gerente ou proprietário do hotel.')}
            />
          </div>
        ) : (
          <>
            <Reveal delay={0.05}>
              <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
                {kpis.map((k) => (
                  <div key={k.label} className="glass-subtle rounded-[20px] px-4 py-4">
                    <p className="mono-label">{k.label}</p>
                    <p className="font-display text-[28px] leading-none text-ink-700 mt-2 tabular-nums">{k.value}</p>
                    <p className="mt-2 text-[12px] text-ink-400 truncate">{k.meta}</p>
                  </div>
                ))}
              </div>
            </Reveal>

            <div className="flex flex-wrap gap-1 rounded-full glass-subtle p-1 w-fit max-w-full" role="tablist" aria-label={tt('dev.tabs', 'Seções')}>
              {tabs.map((t, i) => {
                const Icon = t.icon
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    title={`Alt+${i + 1}`}
                    onClick={() => setTab(t.id)}
                    className={cn(
                      'flex items-center gap-2 rounded-full px-4 py-2 text-sm transition duration-domus-fast ease-domus',
                      tab === t.id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                    )}
                  >
                    <Icon size={15} strokeWidth={1.5} />
                    {t.label}
                    {t.count != null ? <span className="font-mono text-[11px] text-ink-300">{t.count}</span> : null}
                  </button>
                )
              })}
            </div>

            {/* Abas ficam montadas: preserva filtros e não reabre formulários. */}
            <div role="tabpanel" hidden={tab !== 'keys'}>
              <KeysPanel propertyId={propertyId} keys={keys} requests={requests} onReload={reload} createSignal={createSignal.keys} />
            </div>
            <div role="tabpanel" hidden={tab !== 'webhooks'}>
              <WebhooksPanel
                propertyId={propertyId}
                endpoints={endpoints}
                deliveries={deliveries}
                onReload={reload}
                createSignal={createSignal.webhooks}
              />
            </div>
            <div role="tabpanel" hidden={tab !== 'docs'}>
              <DocsPanel />
            </div>
          </>
        )}
      </main>
    </>
  )
}
