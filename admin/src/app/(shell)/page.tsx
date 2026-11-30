// Home — tech + product team view.
// Combines the health snapshot (infra counters) with a shortcut to the
// three main dashboards (product, engineering, insights).

import Link from 'next/link'
import { Suspense } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Database,
  Gauge,
  Hourglass,
  Lightbulb,
  LineChart,
  Shield,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { HealthBadge } from '@/components/HealthBadge'
import { formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Snapshot = {
  property_count: number | null
  user_count: number | null
  admin_count: number | null
  events_24h: number | null
  pending_approvals: number | null
  cron_last_run_at: string | null
  db_size_pretty: string | null
  open_tickets: number | null
  errors_24h: number | null
}

async function loadSnapshot(): Promise<Snapshot> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_health_snapshot')
  if (error || !data || data.length === 0) {
    return {
      property_count: null,
      user_count: null,
      admin_count: null,
      events_24h: null,
      pending_approvals: null,
      cron_last_run_at: null,
      db_size_pretty: null,
      open_tickets: null,
      errors_24h: null,
    }
  }
  return data[0] as Snapshot
}

type InsightSummary = { critical: number; attention: number; observation: number }

async function loadInsightSummary(): Promise<InsightSummary> {
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_detect_insights')
  const list = Array.isArray(data) ? (data as Array<{ severity: string }>) : []
  return {
    critical: list.filter((i) => i.severity === 'critical').length,
    attention: list.filter((i) => i.severity === 'attention').length,
    observation: list.filter((i) => i.severity === 'observation').length,
  }
}

function StatCard({
  icon: Icon,
  kicker,
  value,
  caption,
  href,
  tone = 'default',
  tooltip,
}: {
  icon: LucideIcon
  kicker: string
  value: string | number | null
  caption?: string
  href?: string
  tone?: 'default' | 'attention' | 'alert' | 'passive'
  tooltip?: React.ReactNode
}) {
  const display = value === null || value === undefined ? '—' : value
  const toneClass =
    tone === 'alert'
      ? 'text-alert-soft'
      : tone === 'attention'
      ? 'text-clay-500'
      : tone === 'passive'
      ? 'text-sage-500'
      : 'text-ink-700'

  const body = (
    <>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 text-ink-300">
          <Icon size={14} strokeWidth={1.5} />
          <span className="cc-kicker">
            {kicker}
            {tooltip ? <InfoTip text={tooltip} /> : null}
          </span>
        </div>
        {href ? (
          <ArrowRight
            size={14}
            strokeWidth={1.5}
            className="text-ink-300 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition duration-mh-fast ease-mh"
          />
        ) : null}
      </div>
      <div
        className={`num tracking-[-0.02em] ${toneClass} mb-1.5 ${
          typeof display === 'string' && display.length > 8
            ? 'text-[26px] leading-[1.1]'
            : 'text-[40px] leading-none'
        }`}
      >
        {display}
      </div>
      {caption ? (
        <div className="mono-label !normal-case !tracking-[0.02em]">{caption}</div>
      ) : null}
    </>
  )

  if (href) {
    return (
      <Link
        href={href}
        className="cc-card p-6 flex flex-col group"
      >
        {body}
      </Link>
    )
  }
  return <div className="cc-card p-6 flex flex-col">{body}</div>
}

function formatRelative(ts: string | null): string {
  if (!ts) return 'nunca'
  try {
    return formatDistanceToNow(new Date(ts), { addSuffix: true, locale: ptBR })
  } catch {
    return '—'
  }
}

export default async function Home() {
  const [s, insights] = await Promise.all([loadSnapshot(), loadInsightSummary()])
  const totalInsights = insights.critical + insights.attention + insights.observation

  return (
    <>
      {/* Live-ness strip — green/red/amber dots for App · DB · Services.
          Suspense fallback renders a neutral placeholder so the rest of
          the page doesn't wait on the 3 parallel probes. */}
      <div className="mb-4">
        <Suspense
          fallback={
            <div className="flex items-center gap-4 flex-wrap opacity-60">
              <span className="inline-flex items-center gap-2 glass-subtle !rounded-full pl-3 pr-4 py-1.5">
                <span className="w-2 h-2 rounded-full bg-bone-300 animate-pulse-gentle" />
                <span className="cc-kicker">Verificando…</span>
              </span>
            </div>
          }
        >
          <HealthBadge />
        </Suspense>
      </div>

      <PageHeader
        kicker="Tech + product"
        title="Mobius Hotel está {accent}."
        accent={insights.critical > 0 ? 'pedindo atenção' : 'operando'}
        lede="Painel pra equipe de tech e produto. Insights críticos primeiro, saúde da plataforma e métricas-chave de produto. Não é dashboard de governanta — esses insights moram no app do cliente."
      />

      {/* Insights banner (only shows if there are any) */}
      {totalInsights > 0 ? (
        <Link
          href="/insights"
          className={`cc-card p-5 mb-8 block group ${
            insights.critical > 0
              ? 'mh-edge-alert'
              : insights.attention > 0
              ? 'mh-edge-warn'
              : 'mh-edge-ok'
          }`}
        >
          <div className="flex items-center gap-4 flex-wrap">
            <Lightbulb size={18} strokeWidth={1.5} className="text-ink-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="cc-kicker mb-1">Detector automático</p>
              <h2 className="font-display text-[18px] text-ink-700 leading-tight">
                {totalInsights} {totalInsights === 1 ? 'sinal' : 'sinais'} agora
                <em className="text-clay-400 not-italic">.</em>
              </h2>
            </div>
            <div className="flex items-center gap-3 text-[12px] font-mono">
              {insights.critical > 0 ? (
                <span className="mh-chip mh-chip-alert">{insights.critical} crítico</span>
              ) : null}
              {insights.attention > 0 ? (
                <span className="mh-chip mh-chip-warn">{insights.attention} atenção</span>
              ) : null}
              {insights.observation > 0 ? (
                <span className="mh-chip mh-chip-ok">{insights.observation} obs</span>
              ) : null}
              <ArrowRight
                size={14}
                strokeWidth={1.5}
                className="text-ink-300 group-hover:text-ink-700 group-hover:translate-x-0.5 transition duration-mh-fast ease-mh"
              />
            </div>
          </div>
        </Link>
      ) : null}

      {/* Product metrics row */}
      <p className="cc-kicker mb-3">Produto</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard
          icon={Activity}
          kicker="Eventos · 24h"
          value={s.events_24h}
          href="/ops/events"
          tooltip={
            <>
              Total de linhas inseridas no <code>event_log</code> nas últimas 24h. Cada ação
              significativa no app emite um evento (ex: <code>expense.registered</code>,{' '}
              <code>ticket.opened</code>). Clique pra ver o feed ao vivo.
            </>
          }
        />
        <StatCard
          icon={LineChart}
          kicker="Product analytics"
          value="→"
          caption="DAU · funil · cohort"
          href="/product"
          tooltip={<>Atalho pra página de product analytics com DAU/WAU/MAU, funil de ativação, retenção por cohort e adoção de features.</>}
        />
        <StatCard
          icon={Users}
          kicker="Perfis"
          value={s.user_count}
          tooltip={
            <>
              Total de linhas em <code>profiles</code>. Inclui ativos, inativos e admins.
              Cada perfil é vinculado a 1 <code>auth.users</code>.
            </>
          }
        />
        <StatCard
          icon={Database}
          kicker="Propriedades"
          value={s.property_count}
          tooltip={<>Total em <code>properties</code>. No produto cada propriedade (um hotel) é um <strong>tenant</strong> — unidade de escopo pra tudo.</>}
        />
      </div>

      {/* Engineering row */}
      <p className="cc-kicker mb-3">Engenharia</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard
          icon={AlertTriangle}
          kicker="Erros · 24h"
          value={s.errors_24h}
          tone={s.errors_24h && s.errors_24h > 0 ? 'alert' : 'passive'}
          href="/engineering"
          tooltip={
            <>
              Eventos cujo <code>event_type</code> contém error, fail, exception ou rejected
              (ILIKE). São sinais explícitos emitidos pelos serviços — não é HTTP 500 de
              forma passiva.
            </>
          }
        />
        <StatCard
          icon={Hourglass}
          kicker="Último cron"
          value={formatRelative(s.cron_last_run_at)}
          caption="pg_cron"
          href="/ops/jobs"
          tooltip={
            <>
              Quando foi a última execução de qualquer job agendado (<code>pg_cron</code>).
              Se estiver “&gt; 1 dia”, provavelmente algum job quebrou. Clique pra ver
              status + disparar manual.
            </>
          }
        />
        <StatCard
          icon={Gauge}
          kicker="DB size"
          value={s.db_size_pretty ?? '—'}
          caption="Supabase Free · 500 MB"
          href="/engineering"
          tooltip={
            <>
              Tamanho total da database. Supabase Free permite <strong>500 MB</strong>. Pro
              ($25/mês) = 8 GB, zero downtime upgrade. O gauge completo está em{' '}
              <em>/engineering</em>.
            </>
          }
        />
        <StatCard
          icon={Shield}
          kicker="Admins"
          value={s.admin_count}
          tooltip={
            <>
              Perfis com <code>is_admin = true</code>. Só admins acessam este dashboard.
              Lista configurada em <code>app_config.admin_emails</code>.
            </>
          }
        />
      </div>

      {/* Shortcuts */}
      <section className="cc-card p-8">
        <div className="flex items-baseline gap-3 mb-4">
          <span className="num text-[24px] text-sage-500">05</span>
          <p className="cc-kicker">Fase 5 · produto + engenharia + insights</p>
        </div>
        <h2 className="font-display text-cc-display-sm text-ink-700 mb-3 leading-tight tracking-[-0.02em]">
          Três painéis, três <em className="text-clay-400 not-italic">leituras</em>.
        </h2>
        <p className="text-[13.5px] text-ink-400 leading-relaxed max-w-2xl mb-6">
          Cada lente carrega com uma chamada RPC (single round-trip). Product cobre engajamento,
          ativação e retenção. Engineering traz saúde de cron, erros, DB size e trilha de
          impersonação. Insights é um detector automático que roda uma bateria de checagens
          (DAU drop, churn risk, cron falhando, feature regression, signup stall, DB perto do
          limite). Próximo: <em>Fase 6</em> — SQL console, OCR testbench, seed demo.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Link className="cc-btn-primary" href="/product">
            Product analytics
          </Link>
          <Link className="cc-btn-secondary" href="/engineering">
            Engineering
          </Link>
          <Link className="cc-btn-secondary" href="/insights">
            Insights
          </Link>
          <Link className="cc-btn-ghost" href="/entities">
            Entidades
          </Link>
          <span className="cc-badge-meta ml-auto">
            <UserCog size={12} strokeWidth={1.5} /> só tech e produto
          </span>
        </div>
      </section>
    </>
  )
}
