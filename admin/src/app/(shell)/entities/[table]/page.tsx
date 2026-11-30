// /entities/:table — generic row grid for any table declared via
// migration 013. All list state (page, pageSize, sort, search) lives
// in searchParams so sharing a URL reproduces the exact view.

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { EntityGrid } from '@/components/EntityGrid'
import { loadEntityRows } from '@/lib/entity-query'
import {
  DOMAIN_ACCENT,
  DOMAIN_DOT,
  DOMAIN_LABELS,
  iconFor,
  prettyBytes,
  prettyCount,
  type EntityDomain,
} from '@/lib/entities'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type SP = Record<string, string | string[] | undefined>

function readParam(sp: SP, key: string): string | null {
  const v = sp[key]
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

export default async function EntityDetailPage({
  params,
  searchParams,
}: {
  params: { table: string }
  searchParams: SP
}) {
  const table = decodeURIComponent(params.table)
  const page = Math.max(Number(readParam(searchParams, 'page') ?? '1') || 1, 1)
  const pageSize = Math.min(
    Math.max(Number(readParam(searchParams, 'pageSize') ?? '50') || 50, 10),
    200,
  )
  const sort = readParam(searchParams, 'sort')
  const dir = (readParam(searchParams, 'dir') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc'
  const search = readParam(searchParams, 'q') ?? ''

  const loaded = await loadEntityRows({
    table,
    page,
    pageSize,
    sort,
    dir,
    search,
  })

  if (!loaded) {
    notFound()
  }

  const { summary, columns, rows, totalRows } = loaded
  const Icon = iconFor(summary.metadata)
  const label = summary.metadata?.label ?? table
  const domain = (summary.metadata?.domain ?? null) as EntityDomain | null
  const description = summary.metadata?.description

  return (
    <>
      <div className="mb-4">
        <Link
          href="/entities"
          className="cc-btn-ghost !px-3 !py-1.5 !text-[12px] -ml-3"
        >
          <ArrowLeft size={13} strokeWidth={1.5} />
          Todas as entidades
        </Link>
      </div>

      <PageHeader
        kicker={
          domain ? (
            <>
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${DOMAIN_DOT[domain]} mr-2 align-middle`}
              />
              <span className={DOMAIN_ACCENT[domain]}>{DOMAIN_LABELS[domain]}</span>{' '}
              <span className="text-ink-300 normal-case tracking-normal">· {table}</span>
            </>
          ) : (
            table
          )
        }
        title={`${label}{accent}`}
        accent="."
        lede={description ?? 'Sem descrição na metadata.'}
        actions={
          <div className="flex items-center gap-3 text-[11px] font-mono text-ink-400 glass-subtle !rounded-full px-3.5 py-1.5">
            <span className="inline-flex items-center gap-1.5">
              <Icon size={13} strokeWidth={1.5} className="text-sage-500" />
              <span className="text-ink-700 tabular-nums">{prettyCount(summary.row_count_estimate)}</span> linhas est.
            </span>
            <span className="text-ink-200">·</span>
            <span className="tabular-nums">{prettyBytes(summary.total_bytes)}</span>
            {summary.metadata?.pii ? (
              <span className="mh-chip mh-chip-warn">
                <ShieldAlert size={11} strokeWidth={1.5} />
                PII
              </span>
            ) : null}
          </div>
        }
      />

      <EntityGrid
        table={table}
        metadata={summary.metadata}
        columns={columns}
        rows={rows}
        totalRows={totalRows}
        page={page}
        pageSize={pageSize}
        sort={sort}
        dir={dir}
        search={search}
      />
    </>
  )
}
