// Operations Service
// ──────────────────
// Property-scoped CRUD for day-to-day operational entities: maintenance
// tickets, preventive tasks, inventory, checklists, and guest records.
// Heavy lifting (e.g. creating a ticket from a due preventive) happens
// here; the UI optimistic-updates then fires-and-forgets to this service.
//
// Routes (mounted at /functions/v1/operations):
//   POST   /tickets                       → open a maintenance ticket
//   POST   /tickets/:id/resolve           → mark resolved
//   POST   /tickets/:id/assign            → reassign
//   POST   /checklists/execute            → create an execution row from a template
//   POST   /checklists/:id/complete       → mark execution + all items done
//   POST   /preventive/due                → open tickets for preventives due ≤ 7d
//   POST   /inventory/:id/adjust          → delta the quantity (±)
//
// Note on guests: arrivals are currently emitted client-side via
// emitClientEvent('guest.arrived') in DataContext.addGuest. A server-
// side /guests/arrive route existed briefly but it only emitted an
// event without persisting anything (the guests schema has no
// arrived_at column) — orphan code, removed. When arrival semantics
// grow beyond "row exists in guests" (e.g. check-in timestamp,
// occupancy_log write), reintroduce the route here.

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
  const path = url.pathname.replace(/^.*\/operations\/?/, '').replace(/\/$/, '')

  try {
    if (path === '' && req.method === 'GET') {
      return json({ service: 'operations', status: 'ok', version: '0.1.0' })
    }

    if (path === 'tickets' && req.method === 'POST') return await handleCreateTicket(req)
    if (/^tickets\/[^/]+\/resolve$/.test(path) && req.method === 'POST') {
      return await handleResolveTicket(req, path.split('/')[1])
    }
    if (/^tickets\/[^/]+\/assign$/.test(path) && req.method === 'POST') {
      return await handleAssignTicket(req, path.split('/')[1])
    }

    if (path === 'checklists/execute' && req.method === 'POST') return await handleExecuteChecklist(req)
    if (/^checklists\/[^/]+\/complete$/.test(path) && req.method === 'POST') {
      return await handleCompleteChecklist(req, path.split('/')[1])
    }

    if (path === 'preventive/due' && req.method === 'POST') return await handlePreventiveDue(req)

    if (/^inventory\/[^/]+\/adjust$/.test(path) && req.method === 'POST') {
      return await handleAdjustInventory(req, path.split('/')[1])
    }

    return error(`Unknown route: ${req.method} /${path}`, 404)
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.status)
    console.error('[operations] unhandled:', e)
    return error('Internal error', 500)
  }
}))

function pidFrom(body: Record<string, unknown>): string | null {
  return typeof body.propertyId === 'string' ? body.propertyId
    : typeof body.property_id === 'string' ? body.property_id
    : null
}

// ─── Tickets ────────────────────────────────────────────────────────

async function handleCreateTicket(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = pidFrom(body)
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const row = {
    id: body.id,
    property_id: pid,
    title: body.title,
    description: body.description,
    priority: body.priority ?? 'medium',
    status: body.status ?? 'open',
    area: body.area ?? null,
    reported_by: body.reportedBy ?? ctx.profileId,
    assigned_to: body.assignedTo ?? null,
    photo_urls: body.photoUrls ?? [],
    created_at: new Date().toISOString(),
  }
  const admin = serviceClient()
  const { data, error: dbErr } = await admin.from('maintenance_tickets').insert(row).select().single()
  if (dbErr) return dbError(dbErr, 'operations')

  await emitEvent({
    type: 'ticket.opened', sourceService: 'operations',
    propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'ticket', entityId: String(row.id),
    payload: { title: row.title, priority: row.priority },
  })
  return json({ ticket: data })
}

async function handleResolveTicket(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const admin = serviceClient()
  const { data: existing } = await admin.from('maintenance_tickets').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Ticket not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const { data, error: dbErr } = await admin
    .from('maintenance_tickets')
    .update({
      status: 'resolved',
      resolved_at: new Date().toISOString(),
      resolution_notes: body.notes ?? null,
    })
    .eq('id', id).select().single()
  if (dbErr) return dbError(dbErr, 'operations')

  await emitEvent({
    type: 'ticket.resolved', sourceService: 'operations',
    propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'ticket', entityId: id,
    payload: { notes: body.notes ?? null },
  })
  return json({ ticket: data })
}

async function handleAssignTicket(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body?.assignedTo) return error('Required: { assignedTo: <userId> }')

  const admin = serviceClient()
  const { data: existing } = await admin.from('maintenance_tickets').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Ticket not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner', 'manager'])

  const { data, error: dbErr } = await admin
    .from('maintenance_tickets')
    .update({ assigned_to: body.assignedTo })
    .eq('id', id).select().single()
  if (dbErr) return dbError(dbErr, 'operations')

  await emitEvent({
    type: 'ticket.assigned', sourceService: 'operations',
    propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'ticket', entityId: id,
    payload: { assignedTo: body.assignedTo, previousAssignee: existing.assigned_to },
  })
  return json({ ticket: data })
}

// ─── Checklists ─────────────────────────────────────────────────────

async function handleExecuteChecklist(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = pidFrom(body)
  if (!pid || !body.templateId || !body.assignedTo) {
    return error('Required: propertyId, templateId, assignedTo')
  }

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const admin = serviceClient()
  const { data: template } = await admin
    .from('checklist_templates')
    .select('*, checklist_items(*)')
    .eq('id', body.templateId)
    .maybeSingle()
  if (!template) return error('Template not found', 404)

  const execution = {
    id: body.id ?? `exec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    property_id: pid,
    template_id: body.templateId,
    assigned_to: body.assignedTo,
    assigned_to_name: body.assignedToName ?? '',
    status: 'in_progress',
    due_date: body.dueDate ?? new Date().toISOString(),
    area: template.area,
    completion_percentage: 0,
    created_at: new Date().toISOString(),
  }

  const { error: execErr } = await admin.from('checklist_executions').insert(execution)
  if (execErr) return dbError(execErr, 'operations')

  const items = Array.isArray(template.checklist_items) ? template.checklist_items : []
  if (items.length > 0) {
    const itemRows = items.map((i) => ({
      execution_id: execution.id,
      item_id: (i as Record<string, unknown>).id,
      completed: false,
    }))
    await admin.from('checklist_item_executions').insert(itemRows)
  }

  await emitEvent({
    type: 'checklist.started', sourceService: 'operations',
    propertyId: pid, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'checklist_execution', entityId: execution.id,
    payload: { templateId: body.templateId, assignedTo: body.assignedTo },
  })
  return json({ execution })
}

async function handleCompleteChecklist(req: Request, id: string): Promise<Response> {
  const admin = serviceClient()
  const { data: existing } = await admin.from('checklist_executions').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Execution not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const now = new Date().toISOString()
  await admin.from('checklist_item_executions').update({ completed: true, completed_at: now }).eq('execution_id', id)

  const { data, error: dbErr } = await admin
    .from('checklist_executions')
    .update({ status: 'completed', completed_at: now, completion_percentage: 100 })
    .eq('id', id).select().single()
  if (dbErr) return dbError(dbErr, 'operations')

  await emitEvent({
    type: 'checklist.completed', sourceService: 'operations',
    propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'checklist_execution', entityId: id,
    payload: { templateId: existing.template_id },
  })
  return json({ execution: data })
}

// ─── Preventive maintenance ─────────────────────────────────────────

async function handlePreventiveDue(req: Request): Promise<Response> {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const pid = pidFrom(body) ?? new URL(req.url).searchParams.get('property')
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager'])

  const admin = serviceClient()
  const soon = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()

  const { data: preventives } = await admin
    .from('preventive_maintenance')
    .select('*')
    .eq('property_id', pid)
    .lte('next_due', soon)

  const opened: string[] = []
  for (const pv of preventives ?? []) {
    const twoWeeks = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString()
    const { data: dup } = await admin
      .from('maintenance_tickets')
      .select('id')
      .eq('property_id', pid)
      .eq('title', `Preventiva: ${pv.name}`)
      .gte('created_at', twoWeeks)
      .limit(1)
    if (dup && dup.length > 0) continue

    const ticketId = `tk-prev-${pv.id}-${Date.now()}`
    await admin.from('maintenance_tickets').insert({
      id: ticketId,
      property_id: pid,
      title: `Preventiva: ${pv.name}`,
      description: `Manutenção preventiva vencendo em ${pv.next_due}. Origem: ${pv.id}`,
      priority: 'medium',
      status: 'open',
      area: pv.area ?? null,
      reported_by: ctx.profileId,
      created_at: new Date().toISOString(),
    })
    opened.push(ticketId)

    await emitEvent({
      type: 'preventive.due', sourceService: 'operations',
      propertyId: pid, actorId: ctx.profileId, actorRole: 'system',
      entityType: 'preventive', entityId: String(pv.id),
      payload: { ticketId, dueAt: pv.next_due, name: pv.name },
    })
  }

  return json({ opened: opened.length, ticketIds: opened })
}

// ─── Inventory ──────────────────────────────────────────────────────

async function handleAdjustInventory(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body.delta !== 'number') return error('Required: { delta: number, reason? }')

  const admin = serviceClient()
  const { data: existing } = await admin.from('inventory_items').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Inventory item not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const newQty = Number(existing.current_quantity || 0) + Number(body.delta)
  const status = newQty <= 0 ? 'out' : newQty < Number(existing.min_quantity || 0) ? 'low' : 'ok'

  const { data, error: dbErr } = await admin
    .from('inventory_items').update({ current_quantity: newQty, status }).eq('id', id).select().single()
  if (dbErr) return dbError(dbErr, 'operations')

  if (newQty <= 0) {
    await emitEvent({
      type: 'inventory.depleted', sourceService: 'operations',
      propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
      entityType: 'inventory_item', entityId: id,
      payload: { name: existing.name, delta: body.delta, reason: body.reason ?? null },
    })
  }
  return json({ item: data })
}

// Guests handler intentionally removed — see header comment.
