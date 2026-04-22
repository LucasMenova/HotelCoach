// Server-side helpers for reading rows from any public table through
// the service-role client. Centralizes the security guard (table must
// carry a COMMENT ON TABLE — we never let the admin query arbitrary
// tables like auth.users) and the search-string builder.
//
// Used by both /entities/[table] (page render) and
// /api/entities/[table]/export (CSV download) so the filter semantics
// stay identical across the UI.

import { createServiceClient } from '@/lib/supabase-server'
import {
  parseOrderBy,
  type EntityColumn,
  type EntityMetadata,
  type EntitySummary,
} from '@/lib/entities'

export type EntityQueryParams = {
  table: string
  page?: number
  pageSize?: number
  sort?: string | null
  dir?: 'asc' | 'desc'
  search?: string | null
}

export type LoadedEntity = {
  summary: EntitySummary
  columns: EntityColumn[]
  rows: Record<string, unknown>[]
  totalRows: number
}

// Load the full entity list (from migration 013 RPC) — used to validate
// that the requested table is one we're allowed to expose.
export async function loadEntitiesCatalog(): Promise<EntitySummary[]> {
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

export async function loadEntitySchema(table: string): Promise<EntityColumn[]> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_entity_schema', { p_table: table })
  if (error || !data) return []
  return data as EntityColumn[]
}

// Column types we treat as text for free-text search. Everything else
// (numerics, booleans, jsonb, timestamps…) is skipped — ilike would
// either throw or silently no-op.
const TEXT_TYPES = new Set([
  'text',
  'character varying',
  'character',
  'citext',
  'uuid',
  'name',
])

function buildSearchOrClause(columns: EntityColumn[], query: string): string | null {
  const escaped = query.replace(/([,()*'])/g, '\\$1')
  const clauses: string[] = []
  for (const c of columns) {
    if (!TEXT_TYPES.has(c.data_type)) continue
    clauses.push(`${c.column_name}.ilike.%${escaped}%`)
  }
  if (clauses.length === 0) return null
  return clauses.join(',')
}

export async function loadEntityRows(
  params: EntityQueryParams,
  opts: { maxRows?: number } = {},
): Promise<LoadedEntity | null> {
  const catalog = await loadEntitiesCatalog()
  const summary = catalog.find((e) => e.table_name === params.table)
  if (!summary) return null

  const columns = await loadEntitySchema(params.table)
  if (columns.length === 0) return null

  const svc = createServiceClient()
  const pageSize = opts.maxRows ?? Math.min(Math.max(params.pageSize ?? 50, 1), 500)
  const page = Math.max(params.page ?? 1, 1)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let q = svc.from(params.table).select('*', { count: 'exact' }).range(from, to)

  // Sort: explicit URL param wins; else metadata.order_by; else primary key desc
  if (params.sort) {
    q = q.order(params.sort, { ascending: params.dir !== 'desc' })
  } else if (summary.metadata?.order_by) {
    const chain = parseOrderBy(summary.metadata.order_by)
    for (const c of chain) q = q.order(c.column, { ascending: c.ascending })
  } else {
    const pk = columns.find((c) => c.is_primary_key)?.column_name
    if (pk) q = q.order(pk, { ascending: false })
  }

  // Free-text search across text columns (ILIKE OR chain)
  if (params.search && params.search.trim()) {
    const clause = buildSearchOrClause(columns, params.search.trim())
    if (clause) q = q.or(clause)
  }

  const { data, error, count } = await q
  if (error) {
    return {
      summary,
      columns,
      rows: [],
      totalRows: 0,
    }
  }
  return {
    summary,
    columns,
    rows: (data ?? []) as Record<string, unknown>[],
    totalRows: count ?? 0,
  }
}
