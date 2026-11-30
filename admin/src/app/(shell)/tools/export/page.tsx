// /tools/export — lightweight hub pointing to the per-entity export
// flow (which already works). A "unified builder" that joins multiple
// tables is scope we don't need yet — tech team can compose via
// /tools/sql if they want arbitrary shapes.

import Link from 'next/link'
import { ArrowUpRight, Database, Download, Terminal } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { createServiceClient } from '@/lib/supabase-server'
import { iconFor, prettyCount, prettyBytes, type EntityMetadata, type EntitySummary } from '@/lib/entities'

export const dynamic = 'force-dynamic'
export const revalidate = 0

async function loadEntities(): Promise<EntitySummary[]> {
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_list_entities')
  if (!Array.isArray(data)) return []
  return (data as Array<{
    table_name: string
    metadata: EntityMetadata | null
    row_count_estimate: number
    total_bytes: number
  }>).map((r) => ({
    table_name: r.table_name,
    metadata: r.metadata,
    row_count_estimate: Number(r.row_count_estimate ?? 0),
    total_bytes: Number(r.total_bytes ?? 0),
  }))
}

export default async function ExportPage() {
  const entities = await loadEntities()
  const sorted = [...entities].sort(
    (a, b) =>
      (b.row_count_estimate > 0 ? b.row_count_estimate : 0) -
      (a.row_count_estimate > 0 ? a.row_count_estimate : 0),
  )

  return (
    <>
      <PageHeader
        kicker={
          <>
            Ferramentas · export
            <InfoTip
              text={
                <>
                  Cada tabela anotada vira um endpoint de export CSV direto em{' '}
                  <code>/api/entities/:table/export</code> (já faz download do navegador,
                  suporta filtros da URL). Pra exports customizados ou cruzando tabelas,
                  use <em>/tools/sql</em> → Export CSV.
                </>
              }
            />
          </>
        }
        title="Qualquer tabela, {accent} clique."
        accent="um"
        lede="Export CSV per-entity direto. Hard cap de 10 000 linhas por export pra evitar dump acidental de full-table. Para exports customizados ou joins, use o SQL Console."
      />

      <div className="cc-card-agora p-6 mb-8 flex flex-wrap items-center gap-4">
        <span className="w-10 h-10 rounded-full glass-subtle flex items-center justify-center shrink-0">
          <Terminal size={17} strokeWidth={1.5} className="text-sage-500" />
        </span>
        <div className="flex-1 min-w-[200px]">
          <p className="font-display text-[17px] text-ink-700 mb-0.5">
            Export customizado via SQL
          </p>
          <p className="text-[12px] text-ink-400">
            Escreva um <code>SELECT</code> com qualquer join ou agregação, rode, clique em{' '}
            <em>Export CSV</em>.
          </p>
        </div>
        <Link className="cc-btn-primary" href="/tools/sql">
          Abrir SQL Console
          <ArrowUpRight size={13} strokeWidth={1.5} />
        </Link>
      </div>

      <div className="flex items-baseline gap-3 mb-4">
        <Database size={14} strokeWidth={1.5} className="text-ink-300" />
        <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">Por tabela</h2>
        <span className="cc-kicker">{entities.length}</span>
      </div>

      <div className="cc-card overflow-hidden">
        <ul className="divide-y divide-cc-border">
          {sorted.map((e) => {
            const Icon = iconFor(e.metadata)
            const label = e.metadata?.label ?? e.table_name
            return (
              <li key={e.table_name} className="mh-row px-5 py-2.5 flex items-center gap-4">
                <Icon size={15} strokeWidth={1.5} className="text-ink-300 shrink-0" />
                <div className="flex-1 min-w-0 truncate">
                  <Link
                    href={`/entities/${encodeURIComponent(e.table_name)}`}
                    className="font-display text-[15px] text-ink-700 hover:text-sage-600 transition-colors"
                  >
                    {label}
                  </Link>
                  <span className="font-mono text-[11px] text-ink-300 ml-2">
                    {e.table_name}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-ink-400 hidden md:inline tabular-nums w-24 text-right">
                  {prettyCount(e.row_count_estimate)} linhas
                </span>
                <span className="text-[11px] font-mono text-ink-400 hidden md:inline tabular-nums w-16 text-right">
                  {prettyBytes(e.total_bytes)}
                </span>
                <a
                  href={`/api/entities/${encodeURIComponent(e.table_name)}/export`}
                  className="cc-btn-ghost !py-1.5"
                  title="CSV com filtros default da tabela, até 10 000 linhas"
                >
                  <Download size={12} strokeWidth={1.5} />
                  CSV
                </a>
              </li>
            )
          })}
        </ul>
      </div>
    </>
  )
}
