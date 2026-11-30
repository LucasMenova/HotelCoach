// Entities index — auto-discovered from COMMENT ON TABLE JSON metadata
// (migration 013). Adding a new table + COMMENT ON TABLE 'x' IS '{...}'
// makes it appear here on the next request. Zero hardcoded lists.

import Link from 'next/link'
import { ArrowUpRight, ShieldAlert } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import {
  DOMAIN_ACCENT,
  DOMAIN_DOT,
  DOMAIN_LABELS,
  DOMAIN_ORDER,
  iconFor,
  prettyBytes,
  prettyCount,
  type EntityDomain,
  type EntityMetadata,
  type EntitySummary,
} from '@/lib/entities'

export const dynamic = 'force-dynamic'
export const revalidate = 0

async function loadEntities(): Promise<EntitySummary[]> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_list_entities')
  if (error || !data) return []
  return (data as Array<{
    table_name: string
    metadata: EntityMetadata | null
    row_count_estimate: number
    total_bytes: number
  }>).map((row) => ({
    table_name: row.table_name,
    metadata: row.metadata,
    row_count_estimate: Number(row.row_count_estimate ?? 0),
    total_bytes: Number(row.total_bytes ?? 0),
  }))
}

export default async function EntitiesPage() {
  const entities = await loadEntities()

  // Group by domain — tables without a domain land in "Outros"
  const grouped = new Map<EntityDomain | 'outros', EntitySummary[]>()
  for (const e of entities) {
    const d = (e.metadata?.domain ?? 'outros') as EntityDomain | 'outros'
    const arr = grouped.get(d) ?? []
    arr.push(e)
    grouped.set(d, arr)
  }
  Array.from(grouped.values()).forEach((arr) => {
    arr.sort((a, b) =>
      (a.metadata?.label ?? a.table_name).localeCompare(b.metadata?.label ?? b.table_name),
    )
  })

  // reltuples = -1 means "never ANALYZEd" — skip those so the total
  // doesn't get pulled negative by cold tables.
  const totalRows = entities.reduce(
    (acc, e) => acc + (e.row_count_estimate > 0 ? e.row_count_estimate : 0),
    0,
  )
  const totalBytes = entities.reduce((acc, e) => acc + e.total_bytes, 0)
  const piiCount = entities.filter((e) => e.metadata?.pii).length

  return (
    <>
      <PageHeader
        kicker="Dados · entidades"
        title="Toda tabela, um {accent}."
        accent="clique"
        lede="Descoberta automática de todas as tabelas do schema com metadata declarada via COMMENT ON TABLE. Entra no grid auto-gerado em /entities/:table."
      />

      {/* Summary row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-10">
        <SummaryCell
          label="Tabelas"
          value={entities.length.toString()}
          tooltip={
            <>
              Total de tabelas do schema <code>public</code> que têm{' '}
              <code>COMMENT ON TABLE</code> com metadata JSON. Tabelas sem COMMENT não
              aparecem aqui (proteção: não listamos tabelas internas do Supabase Auth, cron,
              etc).
            </>
          }
        />
        <SummaryCell
          label="Linhas (estimativa)"
          value={prettyCount(totalRows)}
          tooltip={
            <>
              Soma de <code>reltuples</code> (estimativa rápida do Postgres, vem de
              estatísticas, não de COUNT). Tabelas com <code>-1</code> (nunca rodaram ANALYZE)
              são ignoradas do total.
            </>
          }
        />
        <SummaryCell
          label="Tamanho total"
          value={prettyBytes(totalBytes)}
          tooltip={
            <>
              Soma de <code>pg_total_relation_size</code> — inclui tabelas, índices, toast e
              overhead. Compare com os 500 MB do Supabase Free. Os maiores consumidores estão em{' '}
              <em>/engineering</em>.
            </>
          }
        />
        <SummaryCell
          label="Com PII"
          value={piiCount.toString()}
          tone={piiCount > 0 ? 'attention' : 'passive'}
          tooltip={
            <>
              Tabelas flagadas com <code>&quot;pii&quot;: true</code> na metadata do COMMENT.
              PII = Personally Identifiable Information (nome, email, documentos). UI mostra
              um badge de alerta pra lembrar de cuidado no export/uso.
            </>
          }
        />
      </div>

      {/* Domain sections */}
      <div className="space-y-12">
        {DOMAIN_ORDER.map((domain) => {
          const items = grouped.get(domain) ?? []
          if (items.length === 0) return null
          return (
            <section key={domain}>
              <div className="flex items-baseline gap-3 mb-5">
                <span className={`w-2 h-2 rounded-full self-center ${DOMAIN_DOT[domain]}`} aria-hidden />
                <h2 className={`font-display text-[22px] tracking-[-0.015em] ${DOMAIN_ACCENT[domain]}`}>
                  {DOMAIN_LABELS[domain]}
                </h2>
                <span className="cc-kicker">{items.length} {items.length === 1 ? 'tabela' : 'tabelas'}</span>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {items.map((e) => (
                  <EntityCard key={e.table_name} entity={e} />
                ))}
              </div>
            </section>
          )
        })}

        {grouped.has('outros') ? (
          <section>
            <div className="flex items-baseline gap-3 mb-5">
              <span className="w-2 h-2 rounded-full self-center bg-bone-300" aria-hidden />
              <h2 className="font-display text-[22px] tracking-[-0.015em] text-ink-700">Sem domínio</h2>
              <span className="cc-kicker">
                {(grouped.get('outros') ?? []).length} tabelas
              </span>
            </div>
            <p className="text-[12px] text-ink-400 mb-4 max-w-xl">
              Tabelas com COMMENT mas sem campo <span className="font-mono">domain</span>. Adicione{' '}
              <span className="font-mono">{'"domain":"finance"'}</span> (ou outro) no JSON pra organizar.
            </p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(grouped.get('outros') ?? []).map((e) => (
                <EntityCard key={e.table_name} entity={e} />
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {entities.length === 0 ? (
        <div className="cc-card p-12 text-center">
          <p className="font-display text-[22px] text-ink-700 mb-2">Nenhuma tabela anotada.</p>
          <p className="text-[13px] text-ink-400">
            Aplique a migration 013 no Supabase SQL Editor pra anotar as tabelas com metadata.
          </p>
        </div>
      ) : null}
    </>
  )
}

function SummaryCell({
  label,
  value,
  tone = 'default',
  tooltip,
}: {
  label: string
  value: string
  tone?: 'default' | 'attention' | 'passive'
  tooltip?: React.ReactNode
}) {
  const toneClass =
    tone === 'attention' ? 'text-clay-500' : tone === 'passive' ? 'text-sage-500' : 'text-ink-700'
  return (
    <div className="cc-card p-5">
      <p className="cc-kicker mb-2">
        {label}
        {tooltip ? <InfoTip text={tooltip} /> : null}
      </p>
      <p className={`num text-[34px] leading-none tracking-[-0.02em] ${toneClass}`}>{value}</p>
    </div>
  )
}

function EntityCard({ entity }: { entity: EntitySummary }) {
  const Icon = iconFor(entity.metadata)
  const label = entity.metadata?.label ?? entity.table_name
  return (
    <Link
      href={`/entities/${encodeURIComponent(entity.table_name)}`}
      className="cc-card p-5 group flex flex-col"
    >
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Icon size={16} strokeWidth={1.5} className="text-sage-500 shrink-0" />
          <span className="font-display text-[16px] text-ink-700 truncate">{label}</span>
        </div>
        <ArrowUpRight
          size={14}
          strokeWidth={1.5}
          className="text-ink-300 group-hover:text-ink-700 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 transition duration-mh-fast ease-mh shrink-0"
        />
      </div>

      <div className="font-mono text-[11px] text-ink-300 mb-3">{entity.table_name}</div>

      {entity.metadata?.description ? (
        <p className="text-[12.5px] text-ink-400 leading-relaxed mb-4 line-clamp-2">
          {entity.metadata.description}
        </p>
      ) : null}

      <div className="mt-auto pt-3 border-t border-cc-border flex items-center gap-3 text-[11px] font-mono text-ink-400">
        <span>
          <span className="text-ink-700 tabular-nums">{prettyCount(entity.row_count_estimate)}</span> linhas
        </span>
        <span className="text-ink-200">·</span>
        <span className="tabular-nums">{prettyBytes(entity.total_bytes)}</span>
        {entity.metadata?.pii ? (
          <span className="ml-auto mh-chip mh-chip-warn">
            <ShieldAlert size={11} strokeWidth={1.5} />
            PII
          </span>
        ) : null}
      </div>
    </Link>
  )
}
