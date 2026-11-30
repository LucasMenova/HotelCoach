// Platform Service
// ────────────────
// Cross-cutting capabilities shared by every domain service:
//   1. Event log ingest (internal helper endpoint)
//   2. Audit API (query/filter/paginate event_log)
//   3. Audit CSV export
//   4. OCR proxy (re-uses Claude) — centralised so domain services don't
//      need the Anthropic key in their env
//   5. Notification fan-out (push/email/whatsapp stubs)
//   6. Storage upload signer (Supabase Storage signed URLs)
//
// Routes (mounted at /functions/v1/platform):
//   POST /events/ingest           internal: inserts into event_log
//   GET  /audit                   owners/managers: filtered event_log read
//   GET  /audit/export            CSV download (same filters as /audit)
//   POST /notify                  enqueue a Notification row + emit event
//   POST /upload/sign             signed Supabase Storage upload URL
//
// NOTE: /ocr removed — the main app already has a richer Next.js route at
// src/app/api/ocr/route.ts (HEIC + sharp + PDF + invoice/card prompts +
// Anthropic caching) that can't cleanly run on Deno edge. The main-app
// route now emits ocr.processed directly via service role. This edge
// function stayed behind as dead code and has been deleted.
//
// Shape is deliberately small — this is where cross-cutting features land
// and then stay. No business logic from other domains belongs here.

import { handleCors, json, error, corsHeaders, withCors, dbError } from '../_shared/cors.ts'
import { requireAuth, requireRole, AuthError } from '../_shared/auth.ts'
import { serviceClient } from '../_shared/db.ts'
import { emitEvent } from '../_shared/events.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Deno: any

Deno.serve(withCors(async (req: Request): Promise<Response> => {
  const cors = handleCors(req)
  if (cors) return cors

  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*\/platform\/?/, '').replace(/\/$/, '')

  try {
    if (path === '' && req.method === 'GET') return json({ service: 'platform', status: 'ok', version: '0.2.0' })

    if (path === 'events/ingest' && req.method === 'POST') return await handleIngest(req)
    if (path === 'events/client' && req.method === 'POST') return await handleClientEvent(req)
    if (path.startsWith('cron/') && req.method === 'POST') return await handleCronJob(req, path.slice('cron/'.length))
    if (path === 'audit' && req.method === 'GET') return await handleAudit(req)
    if (path === 'audit/export' && req.method === 'GET') return await handleAuditExport(req)
    if (path === 'notify' && req.method === 'POST') return await handleNotify(req)
    if (path === 'upload/sign' && req.method === 'POST') return await handleSignUpload(req)

    return error(`Unknown route: ${req.method} /${path}`, 404)
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.status)
    console.error('[platform] unhandled:', e)
    return error('Internal error', 500)
  }
}))

// ─── Event ingest ──────────────────────────────────────────────────

async function handleIngest(req: Request): Promise<Response> {
  const internalKey = req.headers.get('x-internal-key')
  const expected = Deno.env.get('INTERNAL_EVENT_KEY')
  if (!expected || internalKey !== expected) return error('Unauthorized', 401)

  const body = await req.json().catch(() => null)
  if (!body?.type || !body?.sourceService) {
    return error('Required: { type, sourceService, ... }')
  }
  await emitEvent(body)
  return json({ ok: true })
}

// ─── Client-initiated events ──────────────────────────────────────
// Lightweight endpoint the browser calls after a successful optimistic
// write to Supabase (e.g., DataContext.addExpense). The caller is
// authenticated via JWT; we stamp actor_id + actor_role + propertyId
// from the session so the client can't forge those.

const CLIENT_ALLOWED_EVENTS = new Set([
  // Finance
  'expense.registered', 'approval.requested', 'approval.decided',
  'capex.proposed', 'capex.completed', 'budget.updated',
  // Operations
  'ticket.opened', 'ticket.resolved',
  'inventory.added', 'inventory.depleted',
  'delivery.received',
  'checklist.started', 'checklist.completed',
  'guest.arrived',
  'staff.added', 'staff.removed', 'staff.updated',
  // HR — D2 Phase 1
  'shift.scheduled', 'shift.cancelled',
  'time.clock_in', 'time.clock_out',
  'cert.added',
  // Wellness
  'session.completed',
  'equipment.maintenance_due',
  'automation.triggered', 'automation.toggled',
  // Platform
  'notification.sent',
  'document.uploaded',
  // PMS — reservations
  'reservation.created', 'reservation.confirmed', 'reservation.updated',
  'reservation.cancelled', 'reservation.checked_in', 'reservation.checked_out',
  'reservation.no_show',
  // PMS — rooms
  'room.assigned', 'room.status_changed', 'room.housekeeping_updated',
  'room_type.created', 'room_type.updated',
  // PMS — rates
  'rate_plan.created', 'rate_plan.updated', 'rate_plan.retired',
  'rate.updated',
  // PMS — guests
  'guest.registered', 'guest.updated', 'guest.fnrh_submitted',
  // PMS — folios
  'folio.opened', 'folio.closed', 'folio.settled', 'folio.voided',
  'folio.charge_posted', 'folio.payment_posted', 'folio.adjustment_posted',
  'folio.split',
  // PMS — cashier
  'cash.closed',
])

async function handleClientEvent(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body?.type) return error('Required: { type, entityType?, entityId?, payload?, propertyId? }')
  if (!CLIENT_ALLOWED_EVENTS.has(String(body.type))) {
    return error(`Event type not allowed from client: ${body.type}`, 403)
  }

  const propertyId = typeof body.propertyId === 'string' ? body.propertyId : undefined
  // requireAuth recusa (403) propriedade que não é do usuário; grava só a
  // propriedade validada (audit 07/06 #9).
  const ctx = await requireAuth(req, propertyId)

  await emitEvent({
    type: body.type as Parameters<typeof emitEvent>[0]['type'],
    sourceService: 'platform',
    propertyId: ctx.propertyId ?? undefined,
    actorId: ctx.profileId,
    actorRole: ctx.role,
    entityType: typeof body.entityType === 'string' ? body.entityType : undefined,
    entityId: typeof body.entityId === 'string' ? body.entityId : undefined,
    payload: (body.payload ?? {}) as Record<string, unknown>,
    ip: req.headers.get('x-forwarded-for') || undefined,
    userAgent: req.headers.get('user-agent') || undefined,
  })
  return json({ ok: true })
}

// ─── Scheduled jobs fan-out ────────────────────────────────────────
// pg_cron calls POST /platform/cron/<job-name> with an x-internal-key
// header. We iterate over all active properties and dispatch per-
// property work (digest generation, deviation detection, preventive
// ticket creation). Each dispatch runs as service_role so RLS is
// bypassed but every write still emits an audit event.

const CRON_JOBS = new Map<string, () => Promise<{ processed: number; details: unknown }>>()

async function handleCronJob(req: Request, jobName: string): Promise<Response> {
  const internalKey = req.headers.get('x-internal-key')
  const expected = Deno.env.get('INTERNAL_EVENT_KEY')
  if (!expected || internalKey !== expected) return error('Unauthorized', 401)

  const job = CRON_JOBS.get(jobName)
  if (!job) return error(`Unknown cron job: ${jobName}`, 404)

  const started = Date.now()
  try {
    const result = await job()
    await emitEvent({
      type: 'export.generated' as Parameters<typeof emitEvent>[0]['type'],
      sourceService: 'platform', actorRole: 'system',
      entityType: 'cron', entityId: `cron-${jobName}-${Date.now()}`,
      payload: { job: jobName, processed: result.processed, durationMs: Date.now() - started, details: result.details },
    })
    return json({ ok: true, processed: result.processed })
  } catch (e) {
    console.error(`[cron:${jobName}] failed:`, e)
    return error(e instanceof Error ? e.message : 'cron failed', 500)
  }
}

// Helper: list every active property once.
async function listActiveProperties(): Promise<string[]> {
  const admin = serviceClient()
  const { data } = await admin.from('properties').select('id').eq('status', 'active')
  return (data ?? []).map((r) => String(r.id))
}

// ── monthly-digest: (re)generate digests for the previous month ──
CRON_JOBS.set('monthly-digest', async () => {
  const now = new Date()
  // Previous month in UTC, e.g. "2026-03" when cron fires on 2026-04-01.
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  const month = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`

  const props = await listActiveProperties()
  const admin = serviceClient()
  let processed = 0
  const details: unknown[] = []

  for (const pid of props) {
    const start = `${month}-01T00:00:00Z`
    const end = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 1)).toISOString()

    const { data: expenses } = await admin
      .from('expenses')
      .select('amount, expense_type, category, status')
      .eq('property_id', pid)
      .gte('date', start).lt('date', end)
      .eq('status', 'approved')

    const rows = expenses ?? []
    const totalSpent = rows.reduce((s, e) => s + Number(e.amount || 0), 0)
    const opex = rows.filter(e => e.expense_type === 'opex').reduce((s, e) => s + Number(e.amount || 0), 0)
    const capex = rows.filter(e => e.expense_type === 'capex').reduce((s, e) => s + Number(e.amount || 0), 0)

    const { data: budget } = await admin
      .from('monthly_budgets').select('total').eq('property_id', pid).eq('month', month).maybeSingle()
    const pct = budget?.total && Number(budget.total) > 0 ? Math.round((totalSpent / Number(budget.total)) * 100) : 0

    const byCategory = new Map<string, number>()
    for (const e of rows) {
      const cat = String(e.category ?? 'uncategorized')
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + Number(e.amount || 0))
    }
    const highlights = Array.from(byCategory.entries())
      .sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([category, amount]) => ({ type: 'overrun', title: category, amount, context: `${category}: ${amount.toFixed(2)}` }))

    await admin.from('monthly_digests').upsert({
      id: `digest-${pid}-${month}`,
      property_id: pid, month,
      total_spent: totalSpent, budget_usage_pct: pct,
      opex, capex, highlights,
      generated_at: new Date().toISOString(),
    }, { onConflict: 'property_id,month' })

    await emitEvent({
      type: 'digest.generated', sourceService: 'platform',
      propertyId: pid, actorRole: 'system',
      entityType: 'digest', entityId: `digest-${pid}-${month}`,
      payload: { month, totalSpent, budgetUsagePct: pct, cron: 'monthly-digest' },
    })
    processed += 1
    details.push({ propertyId: pid, month, totalSpent })
  }

  return { processed, details }
})

// ── deviation-detect: run supplier-overcharge rule per property ──
CRON_JOBS.set('deviation-detect', async () => {
  const admin = serviceClient()
  const props = await listActiveProperties()
  const now = new Date()
  const thisMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const start = `${thisMonth}-01T00:00:00Z`

  let processed = 0
  const details: unknown[] = []
  for (const pid of props) {
    const { data: expenses } = await admin
      .from('expenses').select('amount, category, supplier_name')
      .eq('property_id', pid).gte('date', start).eq('status', 'approved')

    const byCategoryThenSupplier = new Map<string, Map<string, number>>()
    for (const e of expenses ?? []) {
      const cat = String(e.category ?? 'uncategorized')
      const sup = String(e.supplier_name ?? 'unknown')
      if (!byCategoryThenSupplier.has(cat)) byCategoryThenSupplier.set(cat, new Map())
      const supMap = byCategoryThenSupplier.get(cat)!
      supMap.set(sup, (supMap.get(sup) ?? 0) + Number(e.amount ?? 0))
    }
    let found = 0
    for (const [cat, supMap] of byCategoryThenSupplier) {
      const total = Array.from(supMap.values()).reduce((s, v) => s + v, 0)
      if (total === 0) continue
      for (const [sup, amt] of supMap) {
        if (amt / total > 0.4) {
          await emitEvent({
            type: 'deviation.detected', sourceService: 'platform',
            propertyId: pid, actorRole: 'system',
            entityType: 'deviation', entityId: `dev-${Date.now()}-${found}`,
            payload: {
              rule: 'supplier_overcharge',
              severity: amt / total > 0.6 ? 'warning' : 'info',
              title: `${sup} concentra ${((amt / total) * 100).toFixed(0)}% de ${cat}`,
              category: cat, supplier: sup, amount: amt, share: amt / total,
            },
          })
          found += 1
        }
      }
    }
    processed += 1
    details.push({ propertyId: pid, deviationsFound: found })
  }
  return { processed, details }
})

// ── preventive-due: open tickets for preventives due ≤ 7 days ──
CRON_JOBS.set('preventive-due', async () => {
  const admin = serviceClient()
  const props = await listActiveProperties()
  const soon = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
  const twoWeeks = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString()

  let processed = 0
  const details: unknown[] = []
  for (const pid of props) {
    const { data: preventives } = await admin
      .from('preventive_maintenance').select('*')
      .eq('property_id', pid).lte('next_due', soon)

    let opened = 0
    for (const pv of preventives ?? []) {
      const { data: dup } = await admin
        .from('maintenance_tickets')
        .select('id').eq('property_id', pid)
        .eq('title', `Preventiva: ${pv.name}`).gte('created_at', twoWeeks).limit(1)
      if (dup && dup.length > 0) continue

      const ticketId = `tk-prev-${pv.id}-${Date.now()}`
      await admin.from('maintenance_tickets').insert({
        id: ticketId, property_id: pid,
        title: `Preventiva: ${pv.name}`,
        description: `Manutenção preventiva vencendo em ${pv.next_due}. Origem: ${pv.id}`,
        priority: 'medium', status: 'open',
        area: pv.area ?? null, reported_by: 'system',
        created_at: new Date().toISOString(),
      })
      opened += 1

      await emitEvent({
        type: 'preventive.due', sourceService: 'platform',
        propertyId: pid, actorRole: 'system',
        entityType: 'preventive', entityId: String(pv.id),
        payload: { ticketId, dueAt: pv.next_due, name: pv.name, cron: 'preventive-due' },
      })
    }
    processed += 1
    details.push({ propertyId: pid, ticketsOpened: opened })
  }
  return { processed, details }
})

// ─── Audit read ────────────────────────────────────────────────────

async function handleAudit(req: Request): Promise<Response> {
  const url = new URL(req.url)
  // ?property= vira hint validado contra as memberships (antes era filtro
  // cru com service role: gerente do hotel A lia o event_log do hotel B).
  const ctx = await requireAuth(req, url.searchParams.get('property') || undefined)
  requireRole(ctx, ['owner', 'manager'])

  const propertyId = ctx.propertyId
  if (!propertyId) return error('Forbidden', 403)
  const eventType = url.searchParams.get('type')
  const sourceService = url.searchParams.get('service')
  const actorId = url.searchParams.get('actor')
  const entityType = url.searchParams.get('entityType')
  const entityId = url.searchParams.get('entityId')
  const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 500)
  const before = url.searchParams.get('before')

  const admin = serviceClient()
  let q = admin.from('event_log').select('*').order('created_at', { ascending: false }).limit(limit)
  if (propertyId) q = q.eq('property_id', propertyId)
  if (eventType) q = q.eq('event_type', eventType)
  if (sourceService) q = q.eq('source_service', sourceService)
  if (actorId) q = q.eq('actor_id', actorId)
  if (entityType) q = q.eq('entity_type', entityType)
  if (entityId) q = q.eq('entity_id', entityId)
  if (before) q = q.lt('created_at', before)

  const { data, error: dbErr } = await q
  if (dbErr) return dbError(dbErr, 'platform')
  return json({ events: data || [] })
}

// ─── Audit export (CSV) ────────────────────────────────────────────

async function handleAuditExport(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const ctx = await requireAuth(req, url.searchParams.get('property') || undefined)
  requireRole(ctx, ['owner', 'manager'])
  const propertyId = ctx.propertyId
  if (!propertyId) return error('Forbidden', 403)

  const admin = serviceClient()
  const { data } = await admin
    .from('event_log').select('*')
    .eq('property_id', propertyId as string)
    .order('created_at', { ascending: false })
    .limit(5000)

  const rows = data || []
  const header = 'created_at,event_type,source_service,actor_id,actor_role,entity_type,entity_id,payload\n'
  const body = rows.map(r => {
    const esc = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`
    return [r.created_at, r.event_type, r.source_service, r.actor_id, r.actor_role,
            r.entity_type, r.entity_id, JSON.stringify(r.payload ?? {})].map(esc).join(',')
  }).join('\n')

  await emitEvent({
    type: 'export.generated', sourceService: 'platform',
    propertyId: propertyId ?? undefined, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'audit_export', entityId: `export-${Date.now()}`,
    payload: { rowCount: rows.length },
  })

  return new Response(header + body, {
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="casa-coach-audit-${propertyId}-${Date.now()}.csv"`,
    },
  })
}

// OCR handler intentionally removed — main app's /api/ocr route is the
// system of record (richer Node.js capabilities: HEIC conversion via
// heic-convert, image normalization via sharp, PDF support, dual
// invoice/card prompts, Anthropic prompt caching). That route emits
// ocr.processed directly to event_log via service role.


// ─── Notifications ─────────────────────────────────────────────────

async function handleNotify(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = typeof body.propertyId === 'string' ? body.propertyId : null
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const notification = {
    id: body.id ?? `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    property_id: pid,
    type: body.type ?? 'general',
    title: body.title,
    message: body.message,
    recipient_role: Array.isArray(body.recipientRole) ? body.recipientRole : [body.recipientRole],
    recipient_id: body.recipientId ?? null,
    action_url: body.actionUrl ?? null,
    priority: body.priority ?? 'normal',
    icon: body.icon ?? null,
    read: false,
    created_at: new Date().toISOString(),
  }

  const admin = serviceClient()
  const { error: dbErr } = await admin.from('notifications').insert(notification)
  if (dbErr) return dbError(dbErr, 'platform')

  await emitEvent({
    type: 'notification.sent', sourceService: 'platform',
    propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'notification', entityId: String(notification.id),
    payload: { type: notification.type, priority: notification.priority, title: notification.title },
  })

  // TODO: when push/email/whatsapp transports are wired, fan-out here.

  return json({ notification })
}

// ─── Upload signer ─────────────────────────────────────────────────

async function handleSignUpload(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const bucket = typeof body.bucket === 'string' ? body.bucket : null
  const path = typeof body.path === 'string' ? body.path : null
  const pid = typeof body.propertyId === 'string' ? body.propertyId : null
  if (!bucket || !path || !pid) return error('Required: { bucket, path, propertyId }')

  const ctx = await requireAuth(req, pid)

  // Only allow uploads to buckets we explicitly whitelist.
  const allowed = ['finance-receipts', 'operations-photos', 'wellness-thumbnails', 'platform-documents']
  if (!allowed.includes(bucket)) return error(`Bucket not allowed: ${bucket}`)

  // Caminho sempre sob a pasta do hotel validado (audit 07/06 #8): sem isso,
  // membro de qualquer hotel assinava upload na pasta de outro.
  if (!path.startsWith(`${pid}/`) || path.includes('..') || path.includes('//') || path.length > 512) {
    return error('Path must start with <propertyId>/', 400)
  }

  const admin = serviceClient()
  const { data, error: sgErr } = await admin.storage.from(bucket).createSignedUploadUrl(path)
  if (sgErr) return dbError(sgErr, 'platform')

  await emitEvent({
    type: 'document.uploaded', sourceService: 'platform',
    propertyId: ctx.propertyId, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'upload', entityId: `upload-${Date.now()}`,
    payload: { bucket, path },
  })

  return json({ signedUrl: data?.signedUrl, token: data?.token, path: data?.path })
}
