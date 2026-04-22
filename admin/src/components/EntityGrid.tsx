'use client'

// Generic entity grid. Server component fetches a page of rows + the
// column schema (via admin_entity_schema) and hands them over. This
// component handles:
//   - expand row → full column inventory + raw JSON
//   - column header sort (pushes ?sort=col&dir=asc via URL)
//   - search box (pushes ?q=foo via URL, debounced)
//   - page size + pagination (pushes ?page/?pageSize via URL)
//   - CSV export link (hits /api/entities/:table/export with same URL)
//
// Everything state-heavy lives in the URL so a deep-linked view
// reproduces exactly what the user shared.

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Download,
  Search,
  ShieldAlert,
} from 'lucide-react'
import clsx from 'clsx'
import type { EntityColumn, EntityMetadata } from '@/lib/entities'

type Row = Record<string, unknown>

export function EntityGrid({
  table,
  metadata,
  columns,
  rows,
  totalRows,
  page,
  pageSize,
  sort,
  dir,
  search,
}: {
  table: string
  metadata: EntityMetadata | null
  columns: EntityColumn[]
  rows: Row[]
  totalRows: number
  page: number
  pageSize: number
  sort: string | null
  dir: 'asc' | 'desc'
  search: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [searchDraft, setSearchDraft] = useState(search)

  // Keep draft in sync when URL changes from the outside (back button)
  useEffect(() => {
    setSearchDraft(search)
  }, [search])

  // Debounce search input → URL push
  useEffect(() => {
    if (searchDraft === search) return
    const t = setTimeout(() => {
      pushParams({ q: searchDraft || null, page: '1' })
    }, 280)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchDraft])

  function pushParams(next: Record<string, string | null>) {
    const url = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') url.delete(k)
      else url.set(k, v)
    }
    router.push(`${pathname}?${url.toString()}`, { scroll: false })
  }

  const displayCols = useMemo(() => {
    const declared = metadata?.display_fields ?? []
    if (declared.length > 0) {
      // Intersect with actual schema so deleted columns don't break
      const have = new Set(columns.map((c) => c.column_name))
      const resolved = declared.filter((c) => have.has(c))
      if (resolved.length > 0) return resolved
    }
    // Fallback: primary key + first few columns
    return columns.slice(0, 6).map((c) => c.column_name)
  }, [metadata, columns])

  const pkCol = columns.find((c) => c.is_primary_key)?.column_name ?? 'id'

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize))
  const from = totalRows === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(totalRows, page * pageSize)

  function handleSort(col: string) {
    const nextDir = sort === col && dir === 'desc' ? 'asc' : 'desc'
    pushParams({ sort: col, dir: nextDir, page: '1' })
  }

  const exportUrl = useMemo(() => {
    const qs = new URLSearchParams()
    if (search) qs.set('q', search)
    if (sort) qs.set('sort', sort)
    if (dir) qs.set('dir', dir)
    return `/api/entities/${encodeURIComponent(table)}/export?${qs.toString()}`
  }, [table, search, sort, dir])

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex items-center flex-wrap gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search
            size={13}
            strokeWidth={1.5}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-bone-400"
          />
          <input
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            className="cc-input pl-9"
            placeholder="Buscar em todas as colunas de texto…"
          />
        </div>

        <select
          value={pageSize}
          onChange={(e) => pushParams({ pageSize: e.target.value, page: '1' })}
          className="cc-input max-w-[120px]"
        >
          {[25, 50, 100, 200].map((n) => (
            <option key={n} value={n}>
              {n} / página
            </option>
          ))}
        </select>

        {metadata?.pii ? (
          <span className="cc-badge-attention inline-flex items-center gap-1.5">
            <ShieldAlert size={12} strokeWidth={1.5} />
            contém PII
          </span>
        ) : null}

        <a
          href={exportUrl}
          className="cc-btn-ghost ml-auto"
          title="Exportar CSV com filtros aplicados (até 10 000 linhas)"
        >
          <Download size={13} strokeWidth={1.5} />
          Export CSV
        </a>
      </div>

      {/* Grid */}
      <div className="cc-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-cc-border bg-bone-50">
                <th className="w-8" />
                {displayCols.map((col) => {
                  const isSorted = sort === col
                  return (
                    <th
                      key={col}
                      className="text-left px-3 py-2.5 cc-kicker cursor-pointer hover:text-ink-600 select-none"
                      onClick={() => handleSort(col)}
                    >
                      <span className="inline-flex items-center gap-1">
                        {col}
                        {isSorted ? (
                          dir === 'desc' ? (
                            <ArrowDown size={10} strokeWidth={1.5} />
                          ) : (
                            <ArrowUp size={10} strokeWidth={1.5} />
                          )
                        ) : null}
                      </span>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-cc-border">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={displayCols.length + 1}
                    className="px-5 py-12 text-center"
                  >
                    <p className="font-display text-[20px] italic text-ink-500 mb-1">
                      Nada por aqui ainda.
                    </p>
                    <p className="text-[12px] text-cc-text-muted">
                      {search
                        ? 'Nenhuma linha bate com o filtro atual.'
                        : 'Tabela vazia.'}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const rowId = String(row[pkCol] ?? JSON.stringify(row))
                  const isOpen = expanded === rowId
                  return (
                    <EntityRow
                      key={rowId}
                      row={row}
                      rowId={rowId}
                      displayCols={displayCols}
                      columns={columns}
                      isOpen={isOpen}
                      onToggle={() => setExpanded(isOpen ? null : rowId)}
                    />
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-[11.5px] font-mono text-bone-500">
        <span>
          {from}–{to} de{' '}
          <span className="text-ink-500">{totalRows.toLocaleString('pt-BR')}</span>
        </span>
        <div className="flex items-center gap-2">
          <button
            className="cc-btn-ghost disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={() => pushParams({ page: String(page - 1) })}
            disabled={page <= 1}
          >
            Anterior
          </button>
          <span className="px-2">
            página {page} / {totalPages}
          </span>
          <button
            className="cc-btn-ghost disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={() => pushParams({ page: String(page + 1) })}
            disabled={page >= totalPages}
          >
            Próxima
          </button>
        </div>
      </div>
    </div>
  )
}

function EntityRow({
  row,
  rowId,
  displayCols,
  columns,
  isOpen,
  onToggle,
}: {
  row: Row
  rowId: string
  displayCols: string[]
  columns: EntityColumn[]
  isOpen: boolean
  onToggle: () => void
}) {
  return (
    <>
      <tr className="hover:bg-bone-50/60 transition duration-cc-fast cursor-pointer" onClick={onToggle}>
        <td className="pl-3 py-2.5 align-top">
          <ChevronRight
            size={13}
            strokeWidth={1.5}
            className={clsx(
              'text-bone-400 transition duration-cc-fast',
              isOpen && 'rotate-90',
            )}
          />
        </td>
        {displayCols.map((col) => (
          <td key={col} className="px-3 py-2.5 align-top">
            <CellValue value={row[col]} />
          </td>
        ))}
      </tr>
      {isOpen ? (
        <tr>
          <td colSpan={displayCols.length + 1} className="bg-bone-50 border-t border-cc-border px-5 py-5">
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-4">
              {columns.map((c) => (
                <div key={c.column_name}>
                  <div className="cc-kicker mb-1">{c.column_name}</div>
                  <div className="text-[12px] font-mono text-ink-500 break-all">
                    <CellValue value={row[c.column_name]} full />
                  </div>
                  <div className="text-[10px] font-mono text-bone-400 mt-0.5">
                    {c.data_type}
                    {c.is_primary_key ? ' · pk' : ''}
                    {c.is_nullable ? '' : ' · not null'}
                  </div>
                </div>
              ))}
            </div>
            <details>
              <summary className="cursor-pointer cc-kicker mb-2">raw JSON</summary>
              <pre className="font-mono text-[11.5px] leading-relaxed bg-white border border-cc-border rounded-cc-sm p-4 overflow-auto max-h-96 text-ink-500">
                {JSON.stringify(row, null, 2)}
              </pre>
            </details>
          </td>
        </tr>
      ) : null}
    </>
  )
}

function CellValue({ value, full }: { value: unknown; full?: boolean }) {
  if (value === null || value === undefined) {
    return <span className="text-bone-400 italic">—</span>
  }
  if (typeof value === 'boolean') {
    return (
      <span
        className={clsx(
          'font-mono text-[11px] px-1.5 py-0.5 rounded',
          value ? 'bg-sage-50 text-sage-600' : 'bg-bone-50 text-bone-500',
        )}
      >
        {String(value)}
      </span>
    )
  }
  if (typeof value === 'number') {
    return <span className="font-mono tabular-nums text-ink-500">{value.toLocaleString('pt-BR')}</span>
  }
  if (typeof value === 'string') {
    // ISO timestamp detection
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
      try {
        const d = new Date(value)
        return (
          <span className="font-mono text-ink-500" title={d.toISOString()}>
            {d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
          </span>
        )
      } catch {
        /* fall through */
      }
    }
    const truncated = !full && value.length > 64 ? value.slice(0, 64) + '…' : value
    return <span className="text-ink-500">{truncated}</span>
  }
  // Object / array — JSON stringify
  const json = JSON.stringify(value)
  const truncated = !full && json.length > 80 ? json.slice(0, 80) + '…' : json
  return <span className="font-mono text-[11.5px] text-ink-500">{truncated}</span>
}
