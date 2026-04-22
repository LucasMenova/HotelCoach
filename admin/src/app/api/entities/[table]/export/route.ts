// GET /api/entities/:table/export — streams CSV of the current filter
// set. Same guard as the page: only tables that carry a COMMENT ON
// TABLE are exportable, and only authenticated admins can hit it.
//
// Hard cap at 10 000 rows per export to avoid accidental full-table
// dumps. UI shows a hint about the cap.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'
import { loadEntityRows } from '@/lib/entity-query'

const MAX_EXPORT_ROWS = 10_000

export async function GET(
  request: NextRequest,
  { params }: { params: { table: string } },
) {
  // Admin gate
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const table = decodeURIComponent(params.table)
  const url = request.nextUrl
  const search = url.searchParams.get('q')
  const sort = url.searchParams.get('sort')
  const dir = url.searchParams.get('dir') === 'asc' ? 'asc' : 'desc'

  const loaded = await loadEntityRows(
    {
      table,
      page: 1,
      pageSize: MAX_EXPORT_ROWS,
      sort,
      dir,
      search,
    },
    { maxRows: MAX_EXPORT_ROWS },
  )

  if (!loaded) {
    return NextResponse.json({ error: 'Table not found or not exportable' }, { status: 404 })
  }

  const { columns, rows } = loaded
  const cols = columns.map((c) => c.column_name)
  const csv = renderCsv(cols, rows)

  const filename = `${table}-${new Date().toISOString().slice(0, 10)}.csv`

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  })
}

function renderCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines: string[] = []
  lines.push(columns.map(csvCell).join(','))
  for (const row of rows) {
    lines.push(columns.map((c) => csvCell(row[c])).join(','))
  }
  // BOM so Excel opens UTF-8 correctly
  return '\uFEFF' + lines.join('\n')
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (typeof v === 'string') return escapeCsv(v)
  // Objects / arrays → JSON
  return escapeCsv(JSON.stringify(v))
}

function escapeCsv(s: string): string {
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}
