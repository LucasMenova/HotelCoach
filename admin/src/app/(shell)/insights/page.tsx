// /insights — auto-detected signals. Calls admin_detect_insights().
// Each card is a detected signal: severity + title + evidence + link.
// Rerenders on every request (forceDynamic) so "refresh" is just reload.

import Link from 'next/link'
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Info,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'
import { format, formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Severity = 'critical' | 'attention' | 'observation'

type Insight = {
  id: string
  type: string
  severity: Severity
  title: string
  detail: string
  evidence: Record<string, unknown>
  link: string
  detected_at: string
}

async function loadInsights(): Promise<Insight[]> {
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_detect_insights')
  if (!Array.isArray(data)) return []
  return data as Insight[]
}

// Severidade → tons Möbius: brick (crítico), ember (atenção), verdigris
// (observação). Sempre com ícone + rótulo — cor nunca sozinha.
const SEVERITY_META: Record<
  Severity,
  { icon: LucideIcon; badge: string; bar: string; edge: string; iconTone: string; label: string }
> = {
  critical: {
    icon: AlertOctagon,
    badge: 'mh-chip mh-chip-alert',
    bar: 'bg-alert-soft',
    edge: 'mh-edge-alert',
    iconTone: 'text-alert-soft',
    label: 'crítico',
  },
  attention: {
    icon: AlertTriangle,
    badge: 'mh-chip mh-chip-warn',
    bar: 'bg-clay-400',
    edge: 'mh-edge-warn',
    iconTone: 'text-clay-500',
    label: 'atenção',
  },
  observation: {
    icon: Info,
    badge: 'mh-chip mh-chip-ok',
    bar: 'bg-sage-500',
    edge: 'mh-edge-ok',
    iconTone: 'text-sage-500',
    label: 'observação',
  },
}

const TYPE_LABEL: Record<string, string> = {
  engagement: 'engajamento',
  churn_risk: 'churn risk',
  engineering: 'engenharia',
  product: 'produto',
  activation: 'ativação',
  infrastructure: 'infra',
}

export default async function InsightsPage() {
  const insights = await loadInsights()

  const byServerity = {
    critical: insights.filter((i) => i.severity === 'critical'),
    attention: insights.filter((i) => i.severity === 'attention'),
    observation: insights.filter((i) => i.severity === 'observation'),
  }

  return (
    <>
      <PageHeader
        kicker={
          <>
            Tech + product
            <InfoTip
              text={
                <>
                  <strong>Como funciona o detector.</strong> A cada request da página, a RPC{' '}
                  <code>admin_detect_insights()</code> roda 7 checagens (DAU drop, silent
                  property, cron failure streak, error spike, feature regression, signup
                  stall, DB size warning) e retorna os sinais que dispararam. Não armazena
                  histórico — dá &apos;refresh&apos; e rerodar. Cada card tem link pra página
                  relevante pra investigar.
                </>
              }
            />
          </>
        }
        title="O que {accent} atenção."
        accent="pede"
        lede="Detector automático roda uma bateria de checagens (DAU drop, churn risk, cron falhando, error spike, feature regression, signup stall, DB perto do limite) e mostra o que vale olhar agora. Reflete o estado atual — não armazena histórico."
      />

      {/* Summary */}
      <div className="grid grid-cols-3 gap-4 mb-10">
        <SummaryCard
          icon={AlertOctagon}
          label="Crítico"
          value={byServerity.critical.length}
          tone="alert"
          tooltip={
            <>
              Requer <strong>ação imediata</strong>. Problemas que afetam o produto em
              produção agora: cron falhando seguidas vezes, error spike, DB perto de
              estourar o Free (500 MB), DAU caindo {'>'} 25% vs. baseline.
            </>
          }
        />
        <SummaryCard
          icon={AlertTriangle}
          label="Atenção"
          value={byServerity.attention.length}
          tone="attention"
          tooltip={
            <>
              <strong>Observar + agir em 1-2 dias.</strong> Sinais de churn risk (propriedade
              sem uso há 10+ dias), signup stall (perfil novo sem ativar em 48h), feature
              regression moderada (evento caiu 50%+ vs semana anterior).
            </>
          }
        />
        <SummaryCard
          icon={Info}
          label="Observação"
          value={byServerity.observation.length}
          tone="passive"
          tooltip={
            <>
              <strong>FYI — tendência pra acompanhar.</strong> Nada urgente mas vale ter no
              radar. Tipicamente itens que podem escalar pra atenção se não mudarem o
              rumo.
            </>
          }
        />
      </div>

      {insights.length === 0 ? (
        <div className="cc-card p-12 text-center">
          <Sparkles size={24} strokeWidth={1.5} className="text-sage-500 mx-auto mb-3" />
          <p className="font-display text-[24px] text-ink-700 tracking-[-0.015em] mb-2">
            Nada pede atenção<em className="text-clay-400 not-italic">.</em>
          </p>
          <p className="text-[13px] text-ink-400 max-w-md mx-auto">
            Nenhum sinal nos checks automáticos. Se algo quebrar, aparece aqui primeiro.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {(['critical', 'attention', 'observation'] as Severity[]).map((sev) => {
            const list = byServerity[sev]
            if (list.length === 0) return null
            const meta = SEVERITY_META[sev]
            return (
              <section key={sev}>
                <div className="flex items-baseline gap-3 mb-4">
                  <span className={`w-2 h-2 rounded-full self-center ${meta.bar}`} />
                  <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">
                    {meta.label[0].toUpperCase() + meta.label.slice(1)}
                  </h2>
                  <span className="cc-kicker">{list.length}</span>
                </div>
                <div className="space-y-3">
                  {list.map((i) => (
                    <InsightCard key={i.id} insight={i} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <p className="mt-12 text-[11px] font-mono text-ink-400 max-w-xl">
        <BellRing size={11} strokeWidth={1.5} className="inline -mt-0.5 mr-1" />
        Envio automático por email/WhatsApp fica pra fase 5.5. Por enquanto é pull — abre a página pra ver.
      </p>
    </>
  )
}

function InsightCard({ insight }: { insight: Insight }) {
  const meta = SEVERITY_META[insight.severity] ?? SEVERITY_META.observation
  const Icon = meta.icon
  return (
    <div className={`cc-card p-5 pl-6 ${meta.edge}`}>
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-1.5">
          <Icon size={15} strokeWidth={1.5} className={`shrink-0 ${meta.iconTone}`} />
          <h3 className="font-display text-[17px] text-ink-700 leading-tight">
            {insight.title}
          </h3>
          <span className={meta.badge}>{meta.label}</span>
          <span className="mh-chip mh-chip-muted">
            {TYPE_LABEL[insight.type] ?? insight.type}
          </span>
          <span
            className="text-[10.5px] font-mono text-ink-300 ml-auto"
            title={format(new Date(insight.detected_at), 'PPpp', { locale: ptBR })}
          >
            detectado{' '}
            {formatDistanceToNow(new Date(insight.detected_at), {
              addSuffix: true,
              locale: ptBR,
            })}
          </span>
        </div>
        <p className="text-[13px] text-ink-400 leading-relaxed mb-3">
          {insight.detail}
        </p>
        {Object.keys(insight.evidence ?? {}).length > 0 ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono mb-3">
            {Object.entries(insight.evidence).map(([k, v]) => (
              <span key={k} className="text-ink-300">
                <span className="text-ink-400">{k}:</span>{' '}
                <span className="text-ink-700">{formatEvidence(v)}</span>
              </span>
            ))}
          </div>
        ) : null}
        <Link
          href={insight.link}
          className="cc-btn-ghost !px-3 !py-1 !text-[12px] -ml-3 !text-sage-600"
        >
          Investigar
          <ArrowUpRight size={13} strokeWidth={1.5} />
        </Link>
      </div>
    </div>
  )
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  tone,
  tooltip,
}: {
  icon: LucideIcon
  label: string
  value: number
  tone: 'alert' | 'attention' | 'passive'
  tooltip?: React.ReactNode
}) {
  const toneClass =
    tone === 'alert'
      ? 'text-alert-soft'
      : tone === 'attention'
      ? 'text-clay-500'
      : 'text-sage-500'
  return (
    <div className="cc-card p-5">
      <div className="flex items-center gap-2 text-ink-300 mb-3">
        <Icon size={13} strokeWidth={1.5} />
        <span className="cc-kicker">
          {label}
          {tooltip ? <InfoTip text={tooltip} /> : null}
        </span>
      </div>
      <p className={`num text-[38px] leading-none tracking-[-0.02em] ${value === 0 ? 'text-ink-300' : toneClass}`}>{value}</p>
    </div>
  )
}

function formatEvidence(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
      try {
        return format(new Date(v), 'dd MMM HH:mm', { locale: ptBR })
      } catch {
        return v
      }
    }
    return v.length > 60 ? v.slice(0, 60) + '…' : v
  }
  if (typeof v === 'number') return v.toLocaleString('pt-BR')
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  return JSON.stringify(v)
}
