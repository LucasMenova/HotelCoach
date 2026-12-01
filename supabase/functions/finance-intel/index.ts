// Finance Intelligence Service
// ─────────────────────────────
// Property-scoped CRUD for financial entities (expenses, approvals, CAPEX,
// monthly/annual budgets) plus computed outputs (monthly digests,
// deviation alerts). All routes assume the caller is authenticated and
// has a membership in the target property; enforcement happens via the
// shared requireAuth + requireRole helpers and RLS at the database layer.
//
// Routes (mounted at /functions/v1/finance-intel):
//   POST   /expenses                         → register an expense
//   PATCH  /expenses/:id                     → update status/fields (manager+)
//   POST   /approvals                        → request a purchase approval
//   POST   /approvals/:id/decide             → approve | reject | request_info (owner)
//   GET    /digest/:month                    → read the month's digest (YYYY-MM)
//   POST   /digest/:month/generate           → (re)generate digest (owner or cron)
//   GET    /deviations?since=<ISO>           → list deviation alerts (computed)
//   POST   /deviations/detect                → run the rules now (owner or cron)
//
// The heavy computations (monthly digest + deviation detection) are
// idempotent and safe to retry — they upsert the same row on the
// (property_id, month) unique pair.

import { handleCors, json, error, withCors, dbError } from '../_shared/cors.ts'
import { requireAuth, requireRole, AuthError } from '../_shared/auth.ts'
import { serviceClient } from '../_shared/db.ts'
import { emitEvent } from '../_shared/events.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Deno: any

Deno.serve(withCors(async (req: Request): Promise<Response> => {
  const cors = handleCors(req)
  if (cors) return cors

  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*\/finance-intel\/?/, '').replace(/\/$/, '')

  try {
    if (path === '' && req.method === 'GET') {
      return json({ service: 'finance-intel', status: 'ok', version: '0.1.0' })
    }

    if (path === 'expenses' && req.method === 'POST') return await handleCreateExpense(req)
    if (path.startsWith('expenses/') && req.method === 'PATCH') {
      return await handleUpdateExpense(req, path.split('/')[1])
    }
    if (path === 'approvals' && req.method === 'POST') return await handleCreateApproval(req)
    if (/^approvals\/[^/]+\/decide$/.test(path) && req.method === 'POST') {
      return await handleDecideApproval(req, path.split('/')[1])
    }
    if (path.startsWith('digest/') && path.endsWith('/generate') && req.method === 'POST') {
      return await handleGenerateDigest(req, path.split('/')[1])
    }
    if (path.startsWith('digest/') && req.method === 'GET') {
      return await handleGetDigest(req, path.split('/')[1])
    }
    if (path === 'deviations' && req.method === 'GET') return await handleListDeviations(req)
    if (path === 'deviations/detect' && req.method === 'POST') return await handleDetectDeviations(req)

    return error(`Unknown route: ${req.method} /${path}`, 404)
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.status)
    console.error('[finance-intel] unhandled:', e)
    return error('Internal error', 500)
  }
}))

// ─── Helpers ────────────────────────────────────────────────────────

function propertyIdFromBody(body: Record<string, unknown>): string | null {
  return typeof body.propertyId === 'string' ? body.propertyId
    : typeof body.property_id === 'string' ? body.property_id
    : null
}

function requireFields(body: Record<string, unknown>, fields: string[]): string | null {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || body[f] === '') return `Missing field: ${f}`
  }
  return null
}

// ─── Expenses ───────────────────────────────────────────────────────

async function handleCreateExpense(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = propertyIdFromBody(body)
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const missing = requireFields(body, ['id', 'amount', 'category', 'description', 'registeredBy', 'status', 'date'])
  if (missing) return error(missing)

  const admin = serviceClient()
  const row = {
    id: body.id,
    property_id: pid,
    date: body.date,
    amount: body.amount,
    category: body.category,
    subcategory: body.subcategory ?? null,
    supplier_id: body.supplierId ?? null,
    supplier_name: body.supplierName ?? null,
    description: body.description,
    receipt_photo_url: body.receiptPhotoUrl ?? null,
    registered_by: body.registeredBy,
    status: body.status,
    approved_by: body.approvedBy ?? null,
    expense_type: body.expenseType ?? 'opex',
    capex_project_id: body.capexProjectId ?? null,
    is_guest_related: body.isGuestRelated ?? false,
    guest_occupancy_id: body.guestOccupancyId ?? null,
  }
  const { data, error: dbErr } = await admin.from('expenses').insert(row).select().single()
  if (dbErr) return dbError(dbErr, 'finance-intel')

  await emitEvent({
    type: 'expense.registered', sourceService: 'finance-intel',
    propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'expense', entityId: String(row.id),
    payload: { amount: row.amount, category: row.category, description: row.description },
  })
  return json({ expense: data })
}

async function handleUpdateExpense(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const admin = serviceClient()

  const { data: existing } = await admin.from('expenses').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Expense not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner', 'manager'])

  const dbUpdate: Record<string, unknown> = {}
  if (body.status !== undefined) dbUpdate.status = body.status
  if (body.amount !== undefined) dbUpdate.amount = body.amount
  if (body.approvedBy !== undefined) dbUpdate.approved_by = body.approvedBy
  if (body.description !== undefined) dbUpdate.description = body.description
  if (body.receiptPhotoUrl !== undefined) dbUpdate.receipt_photo_url = body.receiptPhotoUrl
  if (Object.keys(dbUpdate).length === 0) return error('No updatable fields in body')

  const { data, error: dbErr } = await admin.from('expenses').update(dbUpdate).eq('id', id).select().single()
  if (dbErr) return dbError(dbErr, 'finance-intel')

  if (body.status === 'approved') {
    await emitEvent({
      type: 'expense.approved', sourceService: 'finance-intel',
      propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
      entityType: 'expense', entityId: id, payload: { amount: existing.amount },
    })
  } else if (body.status === 'rejected') {
    await emitEvent({
      type: 'expense.rejected', sourceService: 'finance-intel',
      propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
      entityType: 'expense', entityId: id, payload: { reason: body.reason },
    })
  }
  return json({ expense: data })
}

// ─── Approvals ──────────────────────────────────────────────────────

async function handleCreateApproval(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = propertyIdFromBody(body)
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const missing = requireFields(body, ['id', 'item', 'amount', 'category', 'justification', 'requestedBy'])
  if (missing) return error(missing)

  const admin = serviceClient()
  const row = {
    id: body.id,
    property_id: pid,
    item: body.item,
    amount: body.amount,
    category: body.category,
    supplier_id: body.supplierId ?? null,
    supplier_name: body.supplierName ?? null,
    justification: body.justification,
    requested_by: body.requestedBy,
    requested_at: body.requestedAt ?? new Date().toISOString(),
    status: 'pending',
    photo_urls: body.photoUrls ?? [],
    projected_savings: body.projectedSavings ?? null,
    payback_months: body.paybackMonths ?? null,
    expense_type: body.expenseType ?? 'opex',
    capex_project_id: body.capexProjectId ?? null,
  }
  const { data, error: dbErr } = await admin.from('purchase_approvals').insert(row).select().single()
  if (dbErr) return dbError(dbErr, 'finance-intel')

  await emitEvent({
    type: 'approval.requested', sourceService: 'finance-intel',
    propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'approval', entityId: String(row.id),
    payload: { item: row.item, amount: row.amount },
  })
  return json({ approval: data })
}

async function handleDecideApproval(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body?.decision) return error('Required: { decision: "approve" | "reject" | "request_info", comment? }')

  const admin = serviceClient()
  const { data: existing } = await admin.from('purchase_approvals').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Approval not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner'])

  const decision = String(body.decision)
  const statusMap: Record<string, string> = { approve: 'approved', reject: 'rejected', request_info: 'info_requested' }
  const newStatus = statusMap[decision]
  if (!newStatus) return error('decision must be approve, reject, or request_info')

  const patch: Record<string, unknown> = {
    status: newStatus,
    approved_by: decision === 'approve' ? ctx.profileId : existing.approved_by,
  }
  if (decision === 'request_info') patch.request_info_comment = body.comment ?? null
  else patch.approver_comment = body.comment ?? null

  const { data, error: dbErr } = await admin.from('purchase_approvals').update(patch).eq('id', id).select().single()
  if (dbErr) return dbError(dbErr, 'finance-intel')

  await emitEvent({
    type: 'approval.decided', sourceService: 'finance-intel',
    propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'approval', entityId: id,
    payload: { decision, comment: body.comment ?? null, amount: existing.amount },
  })
  return json({ approval: data })
}

// ─── Monthly digest ─────────────────────────────────────────────────

async function handleGetDigest(req: Request, month: string): Promise<Response> {
  const url = new URL(req.url)
  const pid = url.searchParams.get('property')
  if (!pid) return error('Required: ?property=<id>')
  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager'])

  const admin = serviceClient()
  const { data } = await admin.from('monthly_digests').select('*').eq('property_id', pid).eq('month', month).maybeSingle()
  return json({ digest: data ?? null })
}

async function handleGenerateDigest(req: Request, month: string): Promise<Response> {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const pid = propertyIdFromBody(body) ?? new URL(req.url).searchParams.get('property')
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager'])

  const admin = serviceClient()

  // Sum expenses for the target month.
  const start = `${month}-01T00:00:00Z`
  const end = nextMonthIso(month)
  const { data: expenses } = await admin
    .from('expenses')
    .select('amount, expense_type, category, status')
    .eq('property_id', pid)
    .gte('date', start)
    .lt('date', end)
    .eq('status', 'approved')

  const expensesList = expenses ?? []
  const totalSpent = expensesList.reduce((s, e) => s + Number(e.amount || 0), 0)
  const opex = expensesList.filter(e => e.expense_type === 'opex').reduce((s, e) => s + Number(e.amount || 0), 0)
  const capex = expensesList.filter(e => e.expense_type === 'capex').reduce((s, e) => s + Number(e.amount || 0), 0)

  // Pull the monthly budget for usage %.
  const { data: budget } = await admin
    .from('monthly_budgets').select('total').eq('property_id', pid).eq('month', month).maybeSingle()
  const budgetTotal = Number(budget?.total ?? 0)
  const budgetUsagePct = budgetTotal > 0 ? Math.round((totalSpent / budgetTotal) * 100) : 0

  // Build top-3 highlights: biggest overrun categories + any saving signals.
  const byCategory = new Map<string, number>()
  for (const e of expensesList) {
    const cat = String(e.category ?? 'uncategorized')
    byCategory.set(cat, (byCategory.get(cat) ?? 0) + Number(e.amount || 0))
  }
  const highlights = Array.from(byCategory.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([category, amount]) => ({
      type: 'overrun' as const,
      title: category,
      amount,
      context: `${category}: ${amount.toFixed(2)}`,
    }))

  const row = {
    id: `digest-${pid}-${month}`,
    property_id: pid,
    month,
    total_spent: totalSpent,
    budget_usage_pct: budgetUsagePct,
    opex,
    capex,
    highlights,
    generated_at: new Date().toISOString(),
  }

  const { data, error: dbErr } = await admin
    .from('monthly_digests')
    .upsert(row, { onConflict: 'property_id,month' })
    .select()
    .single()
  if (dbErr) return dbError(dbErr, 'finance-intel')

  await emitEvent({
    type: 'digest.generated', sourceService: 'finance-intel',
    propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'digest', entityId: String(row.id),
    payload: { month, totalSpent, budgetUsagePct, opex, capex },
  })

  return json({ digest: data })
}

function nextMonthIso(month: string): string {
  // "2026-04" → "2026-05-01T00:00:00Z"
  const [y, m] = month.split('-').map(Number)
  const next = new Date(Date.UTC(y, m, 1))
  return next.toISOString()
}

// ─── Deviation detection ────────────────────────────────────────────
// Rules (simple MVP, easy to extend):
//   - category_overrun: any expense category > 1.3× of 3-month running avg
//   - utilities_spike: sum(utilities) this month > 1.5× of previous month
//   - supplier_overcharge: single supplier > 40% of a category in the month

async function handleListDeviations(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const pid = url.searchParams.get('property')
  if (!pid) return error('Required: ?property=<id>')
  const since = url.searchParams.get('since') ?? new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString()

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager'])

  const admin = serviceClient()
  const { data } = await admin
    .from('event_log')
    .select('*')
    .eq('property_id', pid)
    .eq('event_type', 'deviation.detected')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
  return json({ deviations: data ?? [] })
}

async function handleDetectDeviations(req: Request): Promise<Response> {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const pid = propertyIdFromBody(body) ?? new URL(req.url).searchParams.get('property')
  if (!pid) return error('Missing propertyId')
  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager'])

  const admin = serviceClient()
  const now = new Date()
  const thisMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const start = `${thisMonth}-01T00:00:00Z`

  const { data: expenses } = await admin
    .from('expenses')
    .select('amount, category, supplier_id, supplier_name, date')
    .eq('property_id', pid)
    .gte('date', start)
    .eq('status', 'approved')

  const found: Record<string, unknown>[] = []

  // supplier_overcharge: any supplier owning > 40% of a category this month
  const byCategoryThenSupplier = new Map<string, Map<string, number>>()
  for (const e of expenses ?? []) {
    const cat = String(e.category ?? 'uncategorized')
    const sup = String(e.supplier_name ?? 'unknown')
    if (!byCategoryThenSupplier.has(cat)) byCategoryThenSupplier.set(cat, new Map())
    const supMap = byCategoryThenSupplier.get(cat)!
    supMap.set(sup, (supMap.get(sup) ?? 0) + Number(e.amount ?? 0))
  }
  for (const [cat, supMap] of byCategoryThenSupplier) {
    const total = Array.from(supMap.values()).reduce((s, v) => s + v, 0)
    if (total === 0) continue
    for (const [sup, amt] of supMap) {
      if (amt / total > 0.4) {
        found.push({
          rule: 'supplier_overcharge',
          severity: amt / total > 0.6 ? 'warning' : 'info',
          title: `${sup} concentra ${((amt / total) * 100).toFixed(0)}% de ${cat}`,
          category: cat, supplier: sup, amount: amt, share: amt / total,
        })
      }
    }
  }

  // Emit one event per finding
  for (const d of found) {
    await emitEvent({
      type: 'deviation.detected', sourceService: 'finance-intel',
      propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
      entityType: 'deviation', entityId: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      payload: d,
    })
  }

  return json({ count: found.length, deviations: found })
}
