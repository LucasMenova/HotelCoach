// /properties — all properties with cross-domain counters. Loaded via
// admin_property_list() RPC so each property's counters come back in a
// single round-trip (no N+1).

import Link from 'next/link'
import {
  ArrowUpRight,
  Activity,
  BadgeCheck,
  Building2,
  Receipt,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type PropertyRow = {
  id: string
  name: string
  location: string
  type: string
  status: string
  members: number
  tickets_open: number
  approvals_pending: number
  expenses_30d: number
  events_30d: number
  last_event_at: string | null
}

async function loadProperties(): Promise<PropertyRow[]> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_property_list')
  if (error || !data) return []
  return (data as Array<Record<string, unknown>>).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    location: row.location as string,
    type: row.type as string,
    status: row.status as string,
    members: Number(row.members ?? 0),
    tickets_open: Number(row.tickets_open ?? 0),
    approvals_pending: Number(row.approvals_pending ?? 0),
    expenses_30d: Number(row.expenses_30d ?? 0),
    events_30d: Number(row.events_30d ?? 0),
    last_event_at: (row.last_event_at as string | null) ?? null,
  }))
}

export default async function PropertiesPage() {
  const properties = await loadProperties()

  const total = properties.length
  const activeCount = properties.filter((p) => p.status === 'active').length
  const ticketsOpen = properties.reduce((s, p) => s + p.tickets_open, 0)
  const approvalsPending = properties.reduce((s, p) => s + p.approvals_pending, 0)

  return (
    <>
      <PageHeader
        kicker="Dados · propriedades"
        title="Cada casa, um {accent}."
        accent="painel"
        lede="Drill-down por propriedade com todas as métricas cross-domínio. Dados via admin_property_list — single round-trip."
      />

      {/* Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <Stat
          label="Propriedades"
          value={total}
          icon={Building2}
          tooltip={
            <>
              Total de linhas em <code>properties</code>. Cada propriedade é um{' '}
              <strong>tenant</strong> do produto — unidade de escopo pra todos os dados
              (despesas, chamados, etc).
            </>
          }
        />
        <Stat
          label="Ativas"
          value={activeCount}
          icon={Building2}
          tone="passive"
          tooltip={
            <>
              Propriedades com <code>status = &apos;active&apos;</code>. Outras opções
              incluem <code>archived</code>, <code>paused</code> — propriedades que saíram
              do produto mas ficam no banco pra auditoria.
            </>
          }
        />
        <Stat
          label="Chamados abertos"
          value={ticketsOpen}
          icon={Wrench}
          tone={ticketsOpen > 5 ? 'attention' : 'default'}
          tooltip={
            <>
              Soma de <code>maintenance_tickets</code> com status <code>open</code> ou{' '}
              <code>in_progress</code> em todas as propriedades. Se &gt; 5, flagado em clay.
            </>
          }
        />
        <Stat
          label="Aprovações pendentes"
          value={approvalsPending}
          icon={BadgeCheck}
          tone={approvalsPending > 0 ? 'attention' : 'passive'}
          tooltip={
            <>
              Soma de <code>purchase_approvals</code> com <code>status = &apos;pending&apos;</code>
              {' '}em todas as propriedades. São pedidos de compra aguardando owner aprovar.
            </>
          }
        />
      </div>

      {/* Grid */}
      {properties.length === 0 ? (
        <div className="cc-card p-12 text-center">
          <p className="font-display text-[22px] italic text-ink-500 mb-2">Nenhuma propriedade.</p>
          <p className="text-[13px] text-cc-text-muted">
            Cadastra pelo menos uma em <span className="font-mono">public.properties</span>.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {properties.map((p) => (
            <PropertyCard key={p.id} property={p} />
          ))}
        </div>
      )}
    </>
  )
}

function Stat({
  icon: Icon,
  label,
  value,
  tone = 'default',
  tooltip,
}: {
  icon: LucideIcon
  label: string
  value: number
  tone?: 'default' | 'attention' | 'passive' | 'alert'
  tooltip?: React.ReactNode
}) {
  const toneClass =
    tone === 'alert'
      ? 'text-clay-400'
      : tone === 'attention'
      ? 'text-clay-300'
      : tone === 'passive'
      ? 'text-sage-500'
      : 'text-ink-700'
  return (
    <div className="cc-card p-5">
      <div className="flex items-center gap-2 text-ink-300 mb-3">
        <Icon size={13} strokeWidth={1.5} />
        <span className="cc-kicker">
          {label}
          {tooltip ? <InfoTip text={tooltip} /> : null}
        </span>
      </div>
      <p className={`font-display text-[34px] leading-none ${toneClass}`}>{value}</p>
    </div>
  )
}

function PropertyCard({ property: p }: { property: PropertyRow }) {
  return (
    <Link
      href={`/properties/${encodeURIComponent(p.id)}`}
      className="cc-card p-5 group hover:shadow-cc-sm hover:border-bone-300 transition duration-cc-base ease-cc-out flex flex-col"
    >
      <div className="flex items-start justify-between mb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <Building2 size={14} strokeWidth={1.5} className="text-ink-400" />
            <span className="cc-kicker">{p.type}</span>
            <span
              className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                p.status === 'active'
                  ? 'bg-sage-50 text-sage-600'
                  : 'bg-bone-50 text-bone-500'
              }`}
            >
              {p.status}
            </span>
          </div>
          <h3 className="font-display text-[18px] text-ink-700 leading-tight">{p.name}</h3>
          <p className="text-[12px] text-cc-text-muted mt-0.5">{p.location}</p>
        </div>
        <ArrowUpRight
          size={14}
          strokeWidth={1.5}
          className="text-bone-400 group-hover:text-ink-400 transition duration-cc-fast shrink-0"
        />
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mt-4 text-[12px]">
        <Row icon={Users} label="membros" value={p.members} />
        <Row icon={Wrench} label="chamados" value={p.tickets_open} tone={p.tickets_open > 0 ? 'attention' : 'default'} />
        <Row icon={Receipt} label="despesas 30d" value={p.expenses_30d} />
        <Row icon={BadgeCheck} label="pendentes" value={p.approvals_pending} tone={p.approvals_pending > 0 ? 'attention' : 'default'} />
      </div>

      <div className="mt-4 pt-3 border-t border-cc-border flex items-baseline justify-between text-[11px] font-mono text-bone-500">
        <span className="inline-flex items-center gap-1">
          <Activity size={11} strokeWidth={1.5} />
          {p.events_30d} eventos 30d
        </span>
        <span>
          {p.last_event_at
            ? `ativo ${formatDistanceToNow(new Date(p.last_event_at), {
                addSuffix: true,
                locale: ptBR,
              })}`
            : 'sem eventos'}
        </span>
      </div>
    </Link>
  )
}

function Row({
  icon: Icon,
  label,
  value,
  tone = 'default',
}: {
  icon: LucideIcon
  label: string
  value: number
  tone?: 'default' | 'attention'
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Icon size={11} strokeWidth={1.5} className="text-bone-400" />
      <span className="text-bone-500">{label}</span>
      <span
        className={`font-mono ml-auto ${
          tone === 'attention' ? 'text-clay-400' : 'text-ink-500'
        }`}
      >
        {value}
      </span>
    </div>
  )
}
