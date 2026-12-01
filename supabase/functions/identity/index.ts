// Identity Service
// ─────────────────
// Post-auth concerns: profile, memberships, role queries.
// Login/signup themselves are handled client-side via @supabase/supabase-js
// calling Supabase Auth directly (auth.signInWithPassword, auth.signUp, etc.).
//
// Routes (mounted at /functions/v1/identity):
//   GET    /me                         → current user profile + memberships
//   GET    /users?property=<id>        → list users for a property (manager+ only)
//   POST   /memberships                → grant membership (owner only)
//   DELETE /memberships/:id            → revoke membership (owner only)
//   POST   /role                       → change user role on a property (owner only)
//   POST   /events/login               → client signals successful login (emits user.login)
//   POST   /events/logout              → client signals logout (emits user.logout)
//   POST   /events/login-failed        → client signals failed login attempt (public, emits user.login_failed)

import { corsHeaders, handleCors, json, error, withCors, dbError } from '../_shared/cors.ts'
import { requireAuth, requireRole, AuthError } from '../_shared/auth.ts'
import { serviceClient } from '../_shared/db.ts'
import { emitEvent } from '../_shared/events.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Deno: any

Deno.serve(withCors(async (req: Request): Promise<Response> => {
  const cors = handleCors(req)
  if (cors) return cors

  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*\/identity\/?/, '').replace(/\/$/, '')

  try {
    // Public liveness probe — matches the other services so the admin
    // HealthBadge can ping every function uniformly (no auth required).
    if (path === '' && req.method === 'GET') {
      return json({ service: 'identity', status: 'ok', version: '0.1.0' })
    }

    if (path === 'me' && req.method === 'GET') return await handleMe(req)
    if (path === 'users' && req.method === 'GET') return await handleListUsers(req)
    if (path === 'memberships' && req.method === 'POST') return await handleGrantMembership(req)
    if (path.startsWith('memberships/') && req.method === 'DELETE') {
      return await handleRevokeMembership(req, path.split('/')[1])
    }
    if (path === 'role' && req.method === 'POST') return await handleChangeRole(req)
    if (path === 'events/login' && req.method === 'POST') return await handleLoginEvent(req)
    if (path === 'events/logout' && req.method === 'POST') return await handleLogoutEvent(req)
    if (path === 'events/login-failed' && req.method === 'POST') return await handleLoginFailedEvent(req)

    return error(`Unknown route: ${req.method} /${path}`, 404)
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.status)
    console.error('[identity] unhandled:', e)
    return error('Internal error', 500)
  }
}))

async function handleMe(req: Request): Promise<Response> {
  const ctx = await requireAuth(req)
  const admin = serviceClient()

  const { data: profile } = await admin
    .from('profiles')
    .select('*')
    .eq('id', ctx.profileId)
    .maybeSingle()

  return json({
    profile,
    memberships: ctx.memberships,
    activeProperty: ctx.propertyId,
    activeRole: ctx.role,
  })
}

async function handleListUsers(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const propertyId = url.searchParams.get('property')
  if (!propertyId) return error('Missing ?property= query param')

  const ctx = await requireAuth(req, propertyId)
  requireRole(ctx, ['owner', 'manager'])

  const admin = serviceClient()
  const { data: members } = await admin
    .from('property_memberships')
    .select('auth_user_id, role, created_at, profiles:profiles!profiles_auth_user_id_fkey(id, name, email, phone, role)')
    .eq('property_id', propertyId)

  return json({ members: members || [] })
}

async function handleGrantMembership(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null)
  if (!body?.authUserId || !body?.propertyId || !body?.role) {
    return error('Required: { authUserId, propertyId, role }')
  }

  const ctx = await requireAuth(req, body.propertyId)
  requireRole(ctx, ['owner'])

  const admin = serviceClient()
  const { data: membership, error: dbErr } = await admin
    .from('property_memberships')
    .upsert({
      auth_user_id: body.authUserId,
      property_id: body.propertyId,
      role: body.role,
      granted_by: ctx.authUserId,
    }, { onConflict: 'auth_user_id,property_id' })
    .select()
    .single()

  if (dbErr) return dbError(dbErr, 'identity')

  await emitEvent({
    type: 'membership.granted',
    sourceService: 'identity',
    propertyId: body.propertyId,
    actorId: ctx.profileId,
    actorRole: ctx.role,
    entityType: 'membership',
    entityId: membership.id,
    payload: { targetAuthUserId: body.authUserId, role: body.role },
    ip: req.headers.get('x-forwarded-for') || undefined,
    userAgent: req.headers.get('user-agent') || undefined,
  })

  return json({ membership })
}

async function handleRevokeMembership(req: Request, membershipId: string): Promise<Response> {
  const admin = serviceClient()
  const { data: existing } = await admin
    .from('property_memberships')
    .select('*')
    .eq('id', membershipId)
    .maybeSingle()

  if (!existing) return error('Membership not found', 404)

  const ctx = await requireAuth(req, existing.property_id)
  requireRole(ctx, ['owner'])

  const { error: dbErr } = await admin
    .from('property_memberships')
    .delete()
    .eq('id', membershipId)

  if (dbErr) return dbError(dbErr, 'identity')

  await emitEvent({
    type: 'membership.revoked',
    sourceService: 'identity',
    propertyId: existing.property_id,
    actorId: ctx.profileId,
    actorRole: ctx.role,
    entityType: 'membership',
    entityId: membershipId,
    payload: { targetAuthUserId: existing.auth_user_id, previousRole: existing.role },
  })

  return json({ ok: true })
}

async function handleChangeRole(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null)
  if (!body?.authUserId || !body?.propertyId || !body?.role) {
    return error('Required: { authUserId, propertyId, role }')
  }

  const ctx = await requireAuth(req, body.propertyId)
  requireRole(ctx, ['owner'])

  const admin = serviceClient()
  const { data: existing } = await admin
    .from('property_memberships')
    .select('*')
    .eq('auth_user_id', body.authUserId)
    .eq('property_id', body.propertyId)
    .maybeSingle()

  if (!existing) return error('Membership not found', 404)

  const previousRole = existing.role

  const { data: updated, error: dbErr } = await admin
    .from('property_memberships')
    .update({ role: body.role })
    .eq('id', existing.id)
    .select()
    .single()

  if (dbErr) return dbError(dbErr, 'identity')

  await emitEvent({
    type: 'role.changed',
    sourceService: 'identity',
    propertyId: body.propertyId,
    actorId: ctx.profileId,
    actorRole: ctx.role,
    entityType: 'membership',
    entityId: updated.id,
    payload: { targetAuthUserId: body.authUserId, from: previousRole, to: body.role },
  })

  return json({ membership: updated })
}

// ─────────────────────────────────────────────────────────────────────────────
// Audit events
// ─────────────────────────────────────────────────────────────────────────────
// Kept lightweight: the client fires these after the corresponding Supabase
// Auth operation succeeds/fails. They never block the user — emission errors
// are swallowed inside emitEvent().

async function handleLoginEvent(req: Request): Promise<Response> {
  const ctx = await requireAuth(req)
  const body = await req.json().catch(() => ({})) as { method?: string }
  await emitEvent({
    type: 'user.login',
    sourceService: 'identity',
    propertyId: ctx.propertyId,
    actorId: ctx.profileId,
    actorRole: ctx.role,
    entityType: 'profile',
    entityId: ctx.profileId,
    payload: { email: ctx.email, method: body.method || 'password' },
    ip: req.headers.get('x-forwarded-for') || undefined,
    userAgent: req.headers.get('user-agent') || undefined,
  })
  return json({ ok: true })
}

async function handleLogoutEvent(req: Request): Promise<Response> {
  const ctx = await requireAuth(req)
  await emitEvent({
    type: 'user.logout',
    sourceService: 'identity',
    propertyId: ctx.propertyId,
    actorId: ctx.profileId,
    actorRole: ctx.role,
    entityType: 'profile',
    entityId: ctx.profileId,
    payload: { email: ctx.email },
    ip: req.headers.get('x-forwarded-for') || undefined,
    userAgent: req.headers.get('user-agent') || undefined,
  })
  return json({ ok: true })
}

async function handleLoginFailedEvent(req: Request): Promise<Response> {
  // Public endpoint — the user isn't authenticated yet. We only record the
  // email they attempted (never the password) plus request metadata. Simple
  // shape-validation guards against noise; real rate-limiting happens via
  // Supabase Auth itself.
  const body = await req.json().catch(() => ({})) as { email?: string; reason?: string }
  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    return json({ ok: true }) // silently drop malformed payloads
  }
  await emitEvent({
    type: 'user.login_failed',
    sourceService: 'identity',
    payload: { email: rawEmail, reason: body.reason || 'unknown' },
    ip: req.headers.get('x-forwarded-for') || undefined,
    userAgent: req.headers.get('user-agent') || undefined,
  })
  return json({ ok: true })
}
