// Wellness Service
// ────────────────
// Captures workout sessions (direct writes or vendor webhooks), tracks
// gym equipment wear, and fires automations (e.g. "after a heavy session,
// create a housekeeping task to refresh the gym"). Emits domain events
// consumed by the event log.
//
// Routes (mounted at /functions/v1/wellness):
//   POST  /sessions                       → record a workout (authenticated)
//   POST  /webhooks/technogym             → vendor webhook (no auth; header
//                                           signature check would live here)
//   POST  /equipment/:id/register-usage   → add hours to equipment
//   POST  /automations/:id/toggle         → enable/disable an automation
//   POST  /automations/:id/trigger        → manual trigger (for testing)

import { handleCors, json, error } from '../_shared/cors.ts'
import { requireAuth, requireRole, AuthError } from '../_shared/auth.ts'
import { serviceClient } from '../_shared/db.ts'
import { emitEvent } from '../_shared/events.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Deno: any

Deno.serve(async (req: Request): Promise<Response> => {
  const cors = handleCors(req)
  if (cors) return cors

  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*\/wellness\/?/, '').replace(/\/$/, '')

  try {
    if (path === '' && req.method === 'GET') {
      return json({ service: 'wellness', status: 'ok', version: '0.1.0' })
    }

    if (path === 'sessions' && req.method === 'POST') return await handleRecordSession(req)
    if (path === 'webhooks/technogym' && req.method === 'POST') return await handleTechnogymWebhook(req)
    if (/^equipment\/[^/]+\/register-usage$/.test(path) && req.method === 'POST') {
      return await handleRegisterUsage(req, path.split('/')[1])
    }
    if (/^automations\/[^/]+\/toggle$/.test(path) && req.method === 'POST') {
      return await handleToggleAutomation(req, path.split('/')[1])
    }
    if (/^automations\/[^/]+\/trigger$/.test(path) && req.method === 'POST') {
      return await handleTriggerAutomation(req, path.split('/')[1])
    }

    return error(`Unknown route: ${req.method} /${path}`, 404)
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.status)
    console.error('[wellness] unhandled:', e)
    return error('Internal error', 500)
  }
})

function pidFrom(body: Record<string, unknown>): string | null {
  return typeof body.propertyId === 'string' ? body.propertyId
    : typeof body.property_id === 'string' ? body.property_id
    : null
}

// ─── Sessions ──────────────────────────────────────────────────────

async function handleRecordSession(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = pidFrom(body)
  if (!pid) return error('Missing propertyId')

  const ctx = await requireAuth(req, pid)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  return await insertSessionAndTriggerAutomations(pid, body, ctx.profileId, ctx.role)
}

async function handleTechnogymWebhook(req: Request): Promise<Response> {
  // TODO: validate X-Technogym-Signature when Technogym is wired up.
  // Minimal shape: { propertyId, userId, userName, startTime, endTime, ... }.
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return error('Invalid JSON body')
  const pid = pidFrom(body)
  if (!pid) return error('Missing propertyId')

  await emitEvent({
    type: 'webhook.received', sourceService: 'wellness',
    propertyId: pid, actorRole: 'system',
    entityType: 'webhook', entityId: `tgm-${Date.now()}`,
    payload: { vendor: 'technogym', raw: body },
  })

  return await insertSessionAndTriggerAutomations(pid, body, 'system', 'system')
}

async function insertSessionAndTriggerAutomations(
  pid: string,
  body: Record<string, unknown>,
  actorId: string,
  actorRole: string,
): Promise<Response> {
  const admin = serviceClient()
  const sessionRow = {
    id: body.id ?? `ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    property_id: pid,
    user_id: body.userId,
    user_name: body.userName,
    start_time: body.startTime,
    end_time: body.endTime,
    duration_minutes: body.durationMinutes ?? 0,
    calories_burned: body.caloriesBurned ?? 0,
    moves: body.moves ?? 0,
    heart_rate_avg: body.heartRateAvg ?? null,
    heart_rate_max: body.heartRateMax ?? null,
    equipment_used: body.equipmentUsed ?? [],
    exercises: body.exercises ?? [],
    source: body.source ?? 'manual',
    created_at: new Date().toISOString(),
  }

  const { data, error: dbErr } = await admin.from('wellness_sessions').insert(sessionRow).select().single()
  if (dbErr) return error(dbErr.message, 500)

  await emitEvent({
    type: 'session.completed', sourceService: 'wellness',
    propertyId: pid, actorId, actorRole,
    entityType: 'wellness_session', entityId: String(sessionRow.id),
    payload: { duration: sessionRow.duration_minutes, calories: sessionRow.calories_burned, source: sessionRow.source },
  })

  // Trigger enabled automations whose type matches this session's profile.
  await runAutomationsForSession(admin, pid, sessionRow)

  return json({ session: data })
}

async function runAutomationsForSession(
  admin: ReturnType<typeof serviceClient>,
  pid: string,
  session: Record<string, unknown>,
): Promise<void> {
  const { data: automations } = await admin
    .from('wellness_automations')
    .select('*')
    .eq('property_id', pid)
    .eq('enabled', true)

  const duration = Number(session.duration_minutes ?? 0)
  const calories = Number(session.calories_burned ?? 0)
  const heavy = duration >= 60 || calories >= 500

  for (const a of automations ?? []) {
    // Basic trigger matching — refined when more automation types land.
    const shouldRun =
      a.type === 'post_workout_cleanup' ||
      (a.type === 'heavy_workout_nutrition' && heavy) ||
      a.type === 'equipment_cleaning'
    if (!shouldRun) continue

    await admin.from('wellness_automation_logs').insert({
      automation_id: a.id,
      automation_type: a.type,
      session_id: session.id,
      property_id: pid,
      assigned_to_name: a.assign_to_role,
      description: a.description,
      triggered_at: new Date().toISOString(),
    })

    await emitEvent({
      type: 'automation.triggered', sourceService: 'wellness',
      propertyId: pid, actorRole: 'system',
      entityType: 'wellness_automation', entityId: String(a.id),
      payload: { sessionId: session.id, automationType: a.type, assignToRole: a.assign_to_role },
    })
  }
}

// ─── Equipment ─────────────────────────────────────────────────────

async function handleRegisterUsage(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body.hours !== 'number') return error('Required: { hours: number }')

  const admin = serviceClient()
  const { data: eq } = await admin.from('gym_equipment').select('*').eq('id', id).maybeSingle()
  if (!eq) return error('Equipment not found', 404)

  const ctx = await requireAuth(req, eq.property_id)
  requireRole(ctx, ['owner', 'manager', 'staff'])

  const newHours = Number(eq.total_hours_used ?? 0) + Number(body.hours)
  const interval = Number(eq.maintenance_interval_hours ?? 200)
  const hoursSinceLast = newHours % interval
  const newStatus = hoursSinceLast > interval * 0.95 ? 'maintenance_due' : eq.status

  const { data, error: dbErr } = await admin
    .from('gym_equipment')
    .update({ total_hours_used: newHours, last_used: new Date().toISOString(), status: newStatus })
    .eq('id', id).select().single()
  if (dbErr) return error(dbErr.message, 500)

  if (newStatus === 'maintenance_due' && eq.status !== 'maintenance_due') {
    await emitEvent({
      type: 'equipment.maintenance_due', sourceService: 'wellness',
      propertyId: eq.property_id, actorId: ctx.profileId, actorRole: ctx.role,
      entityType: 'gym_equipment', entityId: id,
      payload: { name: eq.name, totalHours: newHours, intervalHours: interval },
    })
  }
  return json({ equipment: data })
}

// ─── Automations ───────────────────────────────────────────────────

async function handleToggleAutomation(req: Request, id: string): Promise<Response> {
  const admin = serviceClient()
  const { data: existing } = await admin.from('wellness_automations').select('*').eq('id', id).maybeSingle()
  if (!existing) return error('Automation not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner', 'manager'])

  const { data, error: dbErr } = await admin
    .from('wellness_automations').update({ enabled: !existing.enabled }).eq('id', id).select().single()
  if (dbErr) return error(dbErr.message, 500)

  await emitEvent({
    type: 'automation.toggled', sourceService: 'wellness',
    propertyId: existing.property_id, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'wellness_automation', entityId: id,
    payload: { enabled: !existing.enabled, type: existing.type },
  })
  return json({ automation: data })
}

async function handleTriggerAutomation(req: Request, id: string): Promise<Response> {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const admin = serviceClient()
  const { data: a } = await admin.from('wellness_automations').select('*').eq('id', id).maybeSingle()
  if (!a) return error('Automation not found', 404)

  const ctx = await requireAuth(req, a.property_id)
  requireRole(ctx, ['owner', 'manager'])

  await admin.from('wellness_automation_logs').insert({
    automation_id: id,
    automation_type: a.type,
    session_id: body.sessionId ?? null,
    property_id: a.property_id,
    assigned_to_name: a.assign_to_role,
    description: `Manual trigger — ${a.description}`,
    triggered_at: new Date().toISOString(),
  })

  await emitEvent({
    type: 'automation.triggered', sourceService: 'wellness',
    propertyId: a.property_id, actorId: ctx.profileId, actorRole: ctx.role,
    entityType: 'wellness_automation', entityId: id,
    payload: { source: 'manual', automationType: a.type },
  })

  return json({ ok: true })
}
