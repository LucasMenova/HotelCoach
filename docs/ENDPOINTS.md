# Casa Coach — Endpoint Catalog

Last updated: 2026-04-22 (diagnostic baseline)

All HTTP surfaces exposed by Casa Coach in one place. Use this as the
source of truth when wiring new UI or debugging why a call 401s.

**37 endpoints total** across three surfaces:
- **28** edge function routes (Supabase Deno, 5 services)
- **1** main-app Next.js API route (Node, needs sharp/heic-convert)
- **9** admin-app Next.js API routes (Node)

## Base URLs

| Surface | URL |
|---|---|
| Main app | `https://<your-main-app>.vercel.app` (set in `NEXT_PUBLIC_CASA_COACH_URL`) |
| Admin app | `https://<your-admin-app>.vercel.app` (set in `NEXT_PUBLIC_ADMIN_URL`) |
| Supabase | `https://<your-project-ref>.supabase.co` (set in `NEXT_PUBLIC_SUPABASE_URL`) |
| Edge functions | `${SUPABASE_URL}/functions/v1/${service}/${route}` |

## Auth model

| Surface | How it's gated |
|---|---|
| Main Next.js (user-facing) | Supabase Auth session cookie + `middleware.ts` role gate |
| Admin Next.js | Same cookie + `app_metadata.admin_access === true` |
| Edge function (authenticated) | `Authorization: Bearer <jwt>` + `apikey: <publishable>` headers |
| Edge function (internal) | `x-internal-key: <INTERNAL_EVENT_KEY>` header (cron + service-to-service) |
| Edge function (public webhook) | No auth — signature verification inline |

---

## 1 · Identity service (8 routes)

`POST/GET https://.../functions/v1/identity/<path>`

Post-auth concerns: profile lookup, memberships, role management, login
audit events. Login/signup themselves happen client-side via
`supabase.auth.signInWithPassword` / `.signUp`.

| Method | Path | Auth | Body | Emits |
|---|---|---|---|---|
| `GET` | `/` | public | — | — |
| `GET` | `/me` | authenticated | — | — |
| `GET` | `/users?property=<id>` | manager+ | — | — |
| `POST` | `/memberships` | owner | `{ authUserId, propertyId, role }` | `membership.granted` |
| `DELETE` | `/memberships/:id` | owner | — | `membership.revoked` |
| `POST` | `/role` | owner | `{ authUserId, propertyId, role }` | `role.changed` |
| `POST` | `/events/login` | authenticated | `{ method? }` | `user.login` |
| `POST` | `/events/logout` | authenticated | — | `user.logout` |
| `POST` | `/events/login-failed` | public | `{ email, reason? }` | `user.login_failed` |

**`user.created`** is emitted from a DB trigger (migration 023), not this
service — it fires whenever a new `auth.users` row lands.

---

## 2 · Finance Intelligence (8 routes)

`POST/GET https://.../functions/v1/finance-intel/<path>`

Expenses, approvals, CAPEX, digests, deviation detection.

| Method | Path | Auth | Body |
|---|---|---|---|
| `GET` | `/` | public | — |
| `POST` | `/expenses` | owner/manager/staff | `{ id, amount, category, description, registeredBy, status, date, propertyId, … }` |
| `PATCH` | `/expenses/:id` | owner/manager | `{ status?, amount?, approvedBy?, description?, receiptPhotoUrl? }` |
| `POST` | `/approvals` | owner/manager/staff | `{ id, item, amount, category, justification, requestedBy, propertyId, … }` |
| `POST` | `/approvals/:id/decide` | owner | `{ decision: 'approve'\|'reject'\|'request_info', comment? }` |
| `GET` | `/digest/:month?property=<id>` | owner/manager | — |
| `POST` | `/digest/:month/generate` | owner/manager | `{ propertyId? }` |
| `GET` | `/deviations?property=<id>&since=<iso>` | owner/manager | — |
| `POST` | `/deviations/detect` | owner/manager | `{ propertyId? }` |

**Emits:** `expense.registered`, `expense.approved`, `expense.rejected`,
`approval.requested`, `approval.decided`, `digest.generated`,
`deviation.detected`.

---

## 3 · Operations (7 routes)

`POST/GET https://.../functions/v1/operations/<path>`

Tickets, preventive maintenance, checklists, inventory.

| Method | Path | Auth | Body |
|---|---|---|---|
| `GET` | `/` | public | — |
| `POST` | `/tickets` | owner/manager/staff | `{ id, title, description, priority?, area?, propertyId, … }` |
| `POST` | `/tickets/:id/resolve` | owner/manager/staff | `{ notes? }` |
| `POST` | `/tickets/:id/assign` | owner/manager | `{ assignedTo }` |
| `POST` | `/checklists/execute` | owner/manager/staff | `{ templateId, assignedTo, assignedToName?, dueDate?, propertyId }` |
| `POST` | `/checklists/:id/complete` | owner/manager/staff | — |
| `POST` | `/preventive/due` | owner/manager | `{ propertyId? }` |
| `POST` | `/inventory/:id/adjust` | owner/manager/staff | `{ delta: number, reason? }` |

**Emits:** `ticket.opened`, `ticket.resolved`, `ticket.assigned`,
`checklist.started`, `checklist.completed`, `preventive.due`,
`inventory.depleted`.

**Note:** `POST /guests/arrive` was removed in the OCR sprint. Guest
arrivals are emitted client-side via `DataContext.addGuest` →
`emitClientEvent('guest.arrived')`.

---

## 4 · Wellness (5 routes)

`POST https://.../functions/v1/wellness/<path>`

| Method | Path | Auth | Body |
|---|---|---|---|
| `GET` | `/` | public | — |
| `POST` | `/sessions` | authenticated | `{ propertyId, userId, userName, startTime, endTime, durationMinutes, … }` |
| `POST` | `/webhooks/technogym` | **public** (signature check inline) | Technogym webhook payload |
| `POST` | `/equipment/:id/register-usage` | owner/manager/staff | `{ hours: number }` |
| `POST` | `/automations/:id/toggle` | owner/manager | — |
| `POST` | `/automations/:id/trigger` | owner/manager | `{ sessionId? }` |

**Emits:** `session.completed`, `automation.triggered`,
`automation.toggled`, `equipment.maintenance_due`, `webhook.received`.

---

## 5 · Platform (8 routes + 3 cron jobs)

`POST/GET https://.../functions/v1/platform/<path>`

Cross-cutting capabilities: event log ingest + audit, notifications,
storage upload, cron fan-out.

| Method | Path | Auth | Body | Notes |
|---|---|---|---|---|
| `GET` | `/` | public | — | Returns `{ service, status, version }` |
| `POST` | `/events/ingest` | internal (`x-internal-key`) | EmitEventInput | Used by service-to-service calls |
| `POST` | `/events/client` | authenticated | `{ type, entityType?, entityId?, payload?, propertyId? }` | Browser fire-and-forget. Allowlisted types only. |
| `POST` | `/cron/:job` | internal (`x-internal-key`) | — | Triggered by pg_cron + pg_net |
| `GET` | `/audit?property=<id>&type=&service=&actor=&entity=&entityId=&limit=&before=` | owner/manager | — | Event log query with filters |
| `GET` | `/audit/export?property=<id>` | owner/manager | — | CSV download |
| `POST` | `/notify` | owner/manager/staff | `{ propertyId, type?, title, message, recipientRole, … }` | Persists + emits `notification.sent` |
| `POST` | `/upload/sign` | authenticated | `{ bucket, path }` | Supabase Storage signed URL. Whitelist of buckets. |

**Cron jobs** (triggered by `pg_cron` → `POST /cron/<name>`):

| Job name | Schedule | What it does |
|---|---|---|
| `monthly-digest` | 03:00 UTC on 1st of month | Generates `monthly_digests` row per active property |
| `deviation-detect` | 07:00 UTC daily | Runs supplier-overcharge rule per property |
| `preventive-due` | 09:00 UTC daily | Opens maintenance_tickets for preventives due ≤ 7d |

**Emits:** `notification.sent`, `document.uploaded`, `export.generated`
(also pass-through for any type via `/events/ingest`).

---

## 6 · Main app Next.js API (1 route)

`POST ${NEXT_PUBLIC_CASA_COACH_URL}/api/<path>`

| Method | Path | Auth | Body | Runtime |
|---|---|---|---|---|
| `POST` | `/api/ocr` | cookie-session | FormData `{ file, type }` OR JSON `{ image, mediaType?, type }` | Node (sharp + heic-convert + @anthropic-ai/sdk) |

**Capabilities the edge function can't match:** HEIC → JPEG conversion,
PDF support, dual `invoice`/`card` prompts, Anthropic prompt caching.

**Emits:** `ocr.processed` via `getServiceClient()` after each successful
call (fire-and-forget to `event_log`).

---

## 7 · Admin app Next.js API (9 routes)

`POST/GET ${NEXT_PUBLIC_ADMIN_URL}/api/<path>`

Admin-only — every handler re-checks `app_metadata.admin_access === true`
before doing anything.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/users/invite` | Create auth user + property_memberships + reset-password email |
| `POST` | `/api/impersonate/start` | Begin impersonation session (emits event + sets cookie) |
| `POST` | `/api/impersonate/end` | End impersonation |
| `POST` | `/api/cron/run` | Manual trigger for any cron job |
| `POST` | `/api/ocr/run` | OCR testbench (no DB writes, just echoes raw + parsed) |
| `POST` | `/api/seed/run` | Demo-data seeder (property-scoped) |
| `POST` | `/api/sql/run` | SQL console — SELECT/WITH only, via `admin_run_query` RPC |
| `GET`/`POST` | `/api/sql/queries` | Saved-query library |
| `GET` | `/api/entities/[table]/export` | CSV export of any public table |

---

## Event types (45 declared)

Full enum lives in `supabase/functions/_shared/events.ts`. The 45 types
are grouped by service ownership:

- **identity** (7): `user.created`, `user.login`, `user.logout`,
  `user.login_failed`, `membership.granted`, `membership.revoked`,
  `role.changed`
- **finance-intel** (9): `expense.registered`, `expense.approved`,
  `expense.rejected`, `approval.requested`, `approval.decided`,
  `capex.proposed`, `capex.completed`, `budget.updated`,
  `digest.generated`, `deviation.detected`
- **operations** (13): `ticket.opened`, `ticket.assigned`,
  `ticket.resolved`, `preventive.due`, `checklist.started`,
  `checklist.completed`, `inventory.added`, `inventory.depleted`,
  `delivery.received`, `guest.arrived`, `staff.added`, `staff.removed`,
  `staff.updated`
- **wellness** (5): `session.completed`, `equipment.maintenance_due`,
  `automation.triggered`, `automation.toggled`, `webhook.received`
- **platform** (4): `notification.sent`, `ocr.processed`,
  `document.uploaded`, `export.generated`
- **HR — D2 Phase 1** (6): `shift.scheduled`, `shift.cancelled`,
  `time.clock_in`, `time.clock_out`, `cert.added`, `cert.expiring`

Client-side writes can only emit the 21 types in `CLIENT_ALLOWED_EVENTS`
(`supabase/functions/platform/index.ts`) — server-to-server calls can
use any.

## Event log query examples

```bash
# Owner queries their property's last 50 events
GET /functions/v1/platform/audit?property=sp-alphaville&limit=50

# Manager filters by service
GET /functions/v1/platform/audit?property=sp-alphaville&service=finance-intel

# Manager searches for a specific entity across time
GET /functions/v1/platform/audit?property=sp-alphaville&entityType=approval&entityId=apr-001

# Admin dashboard — real-time subscription (uses Supabase Realtime, not this REST endpoint)
# See admin/src/app/(shell)/ops/events/EventFeed.tsx
```

## Adding a new endpoint

1. **If it belongs to a domain service** (finance/ops/wellness/identity/platform):
   - Add route to `supabase/functions/<service>/index.ts`
   - Update the comment header at the top of the file
   - Add any new event types to `_shared/events.ts` enum
   - If client should emit the new type, add to `CLIENT_ALLOWED_EVENTS`
     in `platform/index.ts` + `src/lib/client-events.ts` type union
   - Deploy: `supabase functions deploy <service>`
   - Update this doc

2. **If it's a main-app UI-specific concern** (needs Node runtime,
   needs cookies, needs sharp/heic):
   - Add to `src/app/api/<name>/route.ts`
   - Stays in main app Next.js build
   - Deploy: merge to main branch (auto-deploys to Vercel)

3. **If it's admin-only tooling** (SQL, seeds, impersonation, etc):
   - Add to `admin/src/app/api/<name>/route.ts`
   - Re-check admin gate at the top of the handler
   - Deploy: redeploy admin via `vercel deploy --prod` in `admin/`
