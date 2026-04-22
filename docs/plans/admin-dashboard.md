# Casa Coach — Admin Dashboard (plan v2)

**Status**: Phases 0-6 shipped and deployed (2026-04-21).
- Monorepo live (npm workspaces + Turbo), migrations 011-022 applied, all 5 edge functions deployed
- Admin app live on Vercel (URL in `NEXT_PUBLIC_ADMIN_URL`)
- Middleware gates everything behind `app_metadata.admin_access=true`
- Admin bootstrap seeded via `app_config.admin_emails` (see migration 011 — set your email in the seed list before running)
- Pages shipped: dashboard, entities browser, ops/events/jobs/logs/errors, properties, users (+ impersonation), tools (SQL/OCR/seed/export), insights, product, engineering

**Remaining**:
- Phase 7 (module registry — plug-and-play dashboards by feature)
- Phase 8 (polish + dark mode)
- Custom domain (e.g. admin.<your-domain>) instead of the auto-generated vercel.app URL

**Vision (v2, this doc)**: a platform observability layer that shows
*everything* in the system, in real time, and grows automatically as new
features are shipped to Casa Coach. Not a collection of hand-written pages
per entity — a **schema-driven** admin that introspects the database,
surfaces every table, and lets rich dashboards register themselves.

---

## Why this matters

As Casa Coach grows, every new feature (new table, new edge function, new
cron job) either:
- Gets reflected in the admin **automatically** (zero extra work), or
- Gets forgotten and becomes a blind spot

The v1 plan would have required ~1 day of admin work per new feature just
to add the grid, the stats, the event filters. That doesn't scale. v2
inverts the model: **the schema is the registry**. Developers annotate
new tables with a single `COMMENT ON TABLE`, and the admin picks them up.

---

## Design principles

1. **Density over decoration** — this is a tool for operators. Whitespace
   is not the product. Pack info.
2. **Schema is the source of truth** — introspect `pg_catalog` on demand.
   No hand-maintained entity list.
3. **Real-time where it matters** — event log, counters, cron status
   should tick live. Everything else is fine to fetch on demand.
4. **Every mutation is audited** — the admin itself emits `admin.*`
   events to `event_log`. You can always answer "who changed what, when".
5. **Keyboard-first navigation** — Cmd+K global palette, Linear-style
   `g h` / `g e` / `g o` jumps, `/` for search, Esc everywhere.
6. **Composable panels, not bespoke pages** — the same `<EntityGrid>`,
   `<StatCard>`, `<EventFeed>`, `<RelationDrawer>` power every page.
7. **Safe defaults, explicit danger** — reads are free; writes require
   confirmation; destructive ops (DROP, bulk delete) require typing the
   entity name.
8. **Two environments, one codebase** — `admin.casa-coach.com` for prod,
   Vercel preview URLs for staging. Same code, different Supabase
   instances only if/when we add a staging project.

---

## Information architecture

```
/
├── /                     Home — system health macro
├── /domains
│   ├── /finance          Revenue, budgets, expenses, approvals, CAPEX
│   ├── /operations       Tickets, preventive, checklists, inventory, deliveries
│   ├── /wellness         Sessions, equipment, automations, gym usage
│   └── /people           Users, roles, memberships, activity, growth
├── /entities
│   ├── /                 Table browser (all 35+ tables, searchable)
│   └── /[table]          Generic grid + detail drawer
├── /users
│   ├── /                 Profiles + memberships, one screen
│   ├── /[id]             Profile detail, memberships, timeline, impersonate
│   └── /invite           Invite new user with role + property
├── /properties
│   ├── /                 Property list + create/archive
│   └── /[id]             Per-property drill-in (every domain scoped to it)
├── /ops
│   ├── /events           Live event stream (real-time, filterable)
│   ├── /jobs             Cron jobs + recent runs + manual triggers
│   ├── /logs             Edge function logs (Supabase API proxy)
│   └── /errors           Error aggregate (last 24h/7d)
├── /tools
│   ├── /sql              Read-only SQL console (write requires confirm)
│   ├── /ocr              OCR testbench (upload receipt, see response)
│   ├── /seed             Re-seed demo data (scoped to property)
│   └── /export           Build CSV export for any entity + filter
├── /modules              Registered feature modules (auto-discovered)
├── /settings             Admin allow-list, API keys, preferences
└── /forbidden            Fallback for auth-but-not-admin
```

**Layout**: fixed left sidebar (14rem, collapsible to icons), top bar
with search / env indicator / user menu, content area with tab support
(Cmd+T opens a new tab — Cmd+1…9 switches).

---

## Schema-driven core

### The mechanism

When the admin renders `/entities`, it runs a single query:

```sql
SELECT
  t.table_name,
  obj_description(c.oid) AS description,
  (SELECT count(*) FROM pg_stats WHERE tablename = t.table_name) AS stat_count,
  pg_size_pretty(pg_total_relation_size(c.oid)) AS size
FROM information_schema.tables t
JOIN pg_class c ON c.relname = t.table_name
WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE';
```

For each row, `description` is a JSON string parsed into metadata. That
metadata drives grouping, icons, display names, order in the sidebar,
and whether a rich dashboard exists.

### The contract

Every migration that creates a new table **must** include a COMMENT:

```sql
CREATE TABLE new_feature_sessions (
  id uuid PRIMARY KEY,
  property_id text REFERENCES properties(id),
  -- ...
);

COMMENT ON TABLE new_feature_sessions IS '{
  "domain": "wellness",
  "display": "New Feature Sessions",
  "icon": "Activity",
  "description": "Sessions recorded by the new gym integration",
  "order": 55,
  "pii": false
}';
```

The admin reads this and:
- Lists the table under `/entities` grouped by `domain`
- Adds a link in `/domains/wellness`
- Uses `icon` (any Lucide name) in the sidebar
- Shows `description` as tooltip
- Orders it in position 55 within the domain
- If `pii: true`, masks sensitive columns by default

### Column metadata

Richer control via `COMMENT ON COLUMN`:

```sql
COMMENT ON COLUMN new_feature_sessions.user_id IS '{
  "display": "User",
  "references": "profiles",
  "format": "link",
  "pii": true
}';
```

Drives how the grid renders: `format: link` makes it clickable, opens a
`<RelationDrawer>` showing the referenced profile inline.

### Fallback: no COMMENT

Table with zero metadata still appears — just in an "Unsorted" group,
using the table name as display. Graceful degradation.

### Rich registration (optional)

For features that want a custom dashboard (charts, specific queries),
register in `admin_modules`:

```sql
INSERT INTO admin_modules (key, display_name, domain, route, dashboard_config)
VALUES (
  'wellness.new_feature',
  'New Feature',
  'wellness',
  '/domains/wellness/new-feature',
  '{
    "cards": [
      { "type": "count", "query": "SELECT count(*) FROM new_feature_sessions WHERE created_at > now() - interval ''7 days''", "label": "This week" },
      { "type": "line", "query": "...", "label": "Trend 30d" }
    ]
  }'
);
```

Admin reads `admin_modules` on load and renders the config as a page.

---

## UX / UI system

### Layout primitives

- **Sidebar** (`<Sidebar>`) — 14rem, sections grouped by domain. Collapsed
  mode shows only icons.
- **TopBar** (`<TopBar>`) — global search, env pill (`PROD` red / `STAGING`
  yellow / `LOCAL` blue), command palette trigger, user menu.
- **CommandPalette** (`<CommandPalette>`) — Cmd+K. Fuzzy over all tables,
  users, properties, saved queries, recent items.
- **TabBar** (`<TabBar>`) — open multiple entities side by side.
  Cmd+T / Cmd+W / Cmd+1…9.
- **BreadcrumbPath** — shows current hierarchy, clickable.

### Content primitives

| Component | Purpose |
|---|---|
| `<EntityGrid>` | Virtualized table (TanStack Table). Sort/filter/paginate/edit |
| `<DetailDrawer>` | Slides from right. Shows full row JSON + related entities |
| `<RelationDrawer>` | Clicking an FK cell opens related row in-place |
| `<StatCard>` | Big number + sparkline + 7d delta |
| `<LineChart>` / `<BarChart>` | Time series. Recharts |
| `<EventFeed>` | Live-streaming event_log. Color-coded by source_service |
| `<EventRow>` | Compact event, expandable JSON, correlation_id link |
| `<StatusPill>` | Semantic colored badge (green/yellow/red/gray) |
| `<KeyboardHint>` | Shows `⌘K` etc. |
| `<ConfirmDialog>` | For destructive ops — requires typing confirm string |
| `<SqlEditor>` | Read-only by default, Monaco-based, results grid |
| `<FilterBar>` | Chip-based filters, composable |
| `<SearchInput>` | Global `/` focus. Suggests tables, users, properties |

### Tokens (added to admin's Tailwind)

```typescript
colors: {
  // ... existing sand/sage/charcoal/warm
  data: {
    green: '#3D7C6F',   // good
    yellow: '#C9956B',  // warn
    red:    '#B45B5B',  // error
    gray:   '#A9A9B0',  // neutral
  },
  chart: {
    primary: '#3D7C6F',
    secondary: '#C9956B',
    tertiary: '#6B8F73',
    quartery: '#B07D55',
    muted: '#D5D5D9',
  },
  env: {
    prod: '#B45B5B',
    staging: '#C9956B',
    local: '#6B7280',
  },
},
spacing: {
  row: '32px',  // dense row height
}
```

### Density defaults

- Row height: 32px (compact), 40px (comfortable toggle)
- Font: 13px base in grids, 14px in prose
- Paddings: 8px/12px in cards, 4px/8px in table cells

### Dark mode

Same tokens, swapped lightness. Ship it in Phase 8, but design tokens
from Phase 1.

---

## Real-time architecture

### Streams (3)

1. **Event stream** (`<EventFeed>` on `/ops/events`)
   - Supabase Realtime subscribing to `event_log` INSERT
   - Renders live, newest on top
   - Filterable by service / actor / entity / type
   - Paused when tab is backgrounded (save bandwidth)

2. **Counter stream** (stat cards on `/` and every `/domains/*`)
   - Server route `/api/stream/counters` (SSE)
   - Emits every 10s: DB size, users count, events 1h, errors 1h, pending approvals, tickets open
   - Client displays with sparklines (30min rolling window)

3. **Cron stream** (`/ops/jobs`)
   - Polling every 30s (low frequency — cron runs change minutely)
   - Reads `cron.job_run_details` + aggregates `event_log` for each run

### Endpoints (new server routes under `admin/src/app/api/`)

```
GET  /api/stream/events            SSE — streams event_log inserts
GET  /api/stream/counters          SSE — streams aggregate counters
POST /api/entities                 List tables + metadata
GET  /api/entities/:table          Paginated rows (with filter/sort)
POST /api/entities/:table          Insert
PATCH /api/entities/:table/:id     Update
DELETE /api/entities/:table/:id    Delete
POST /api/impersonate              Create impersonation session
POST /api/export                   Server-side CSV/JSON export
POST /api/sql/run                  Admin-only SQL console (read default)
GET  /api/modules                  List registered admin_modules
POST /api/cron/:job                Trigger cron job manually
GET  /api/health                   Snapshot counters (for dashboard SSR)
```

Every endpoint:
1. Verifies session is admin (via `supabase.auth.getUser()` + app_metadata check)
2. Uses `createServiceClient()` for reads/writes
3. Emits `admin.*` event to `event_log` for write ops
4. Honors a 10-second timeout

### Log ingestion

Admin listens to its own actions + all main-app events + all cron events
via a unified `event_log` subscription. No polling. Zero blind spots.

---

## Auto-discovery workflow (the whole point)

**Scenario**: dev adds a new feature `gym_integrations` to Casa Coach.

### Old flow (v1)

1. Write migration — 15 min
2. Write mapper in db-mappers.ts — 10 min
3. Add DataContext state + writers — 20 min
4. Write UI page in main app — 1-2 hours
5. **Write admin CRUD page** — 1 hour ← admin always lagged
6. Add to admin sidebar nav — 5 min

### New flow (v2)

1. Write migration **with COMMENT annotations** — 20 min
2. Write mapper — 10 min
3. Add DataContext + writers — 20 min
4. Write UI page — 1-2 hours
5. **Admin appears automatically** ← from the COMMENT
6. (Optional) 15 min to add rich dashboard via `admin_modules`

Net: 1 hour less per feature, and admin is never stale.

### Enforced via convention

Add a CI check: migrations that `CREATE TABLE` must include
`COMMENT ON TABLE`. If missing, PR fails. `pre-commit` hook locally.

```bash
# scripts/check-migration-comments.sh
grep -l 'CREATE TABLE' supabase/migrations/*.sql | while read f; do
  if ! grep -q 'COMMENT ON TABLE' "$f"; then
    echo "$f: CREATE TABLE without COMMENT ON TABLE"; exit 1
  fi
done
```

---

## Revised roadmap

Each phase ships visible value. Total ~12-15 dev days.

### Phase 1 — Observability foundation (2-3 days)

**Goal**: Sidebar layout, command palette, home page with live counters,
real-time event feed on `/ops/events`.

- Layout shell (`<Sidebar>`, `<TopBar>`, env indicator)
- `<CommandPalette>` with table / user / property search
- Home page: 6 stat cards (Properties, Users, Events 24h, Errors 24h,
  Pending Approvals, Cron Last Run) + sparklines
- `/ops/events` — Supabase Realtime subscription to `event_log`
- `/ops/jobs` — reads `cron.job_run_details`
- `/api/stream/events` SSE endpoint
- `/api/stream/counters` SSE endpoint
- Design tokens + base components (`<StatCard>`, `<EventRow>`,
  `<StatusPill>`, `<ConfirmDialog>`)

### Phase 2 — Schema-driven entities (2-3 days)

**Goal**: Every table in the DB is browsable, editable, exportable.

- `/entities` — table directory, grouped by `domain` from COMMENTs
- `/entities/:table` — generic `<EntityGrid>` with TanStack Table
  - Sort, filter, paginate (server-side)
  - Inline cell edit for scalar columns
  - Bulk select + delete (with confirm)
- `<DetailDrawer>` — full row detail, nested JSON pretty-printed
- `<RelationDrawer>` — click FK to see related row in drawer
- CSV export per entity + filter
- `/api/entities/*` endpoints
- COMMENT metadata parser + fallback to sensible defaults

**Migration 012**: add `COMMENT ON TABLE` to all 30+ existing tables.

### Phase 3 — People + impersonation (1-2 days)

**Goal**: full user visibility + "view as" debugging capability.

- `/users` — unified profiles + memberships grid
- `/users/:id` — profile, memberships, full event timeline (filtered by
  `actor_id`), impersonation button
- `/users/invite` — create profile + send password recovery OR magic-link
- Impersonation flow (tables already created in migration 011):
  - Generate short-lived signed URL (15min, IP-bound, single-use)
  - Opens in new tab, scoped session cookie
  - Emits `admin.impersonated` event with correlation_id
  - All actions in that session carry the correlation to audit
- `/api/impersonate` endpoint

### Phase 4 — Domain dashboards (2-3 days)

**Goal**: rich aggregate views per domain, not just CRUD.

- `/domains/finance` — revenue per property, budget vs actual,
  approvals backlog, CAPEX pipeline, monthly trend
- `/domains/operations` — tickets open by status/priority, preventive
  due, checklist completion %, inventory low stock, deliveries today
- `/domains/wellness` — sessions per day (line chart), equipment
  usage, automation trigger counts, top users
- `/domains/people` — user growth (new/week), DAU/MAU per property,
  role distribution, active vs inactive
- Each reads via existing mappers + admin-side aggregation

### Phase 5 — Insights + custom queries (1-2 days)

**Goal**: power users can save views + run ad-hoc queries.

- Sparklines on every stat card (last 7d)
- 7/30/90d trend toggles
- Anomaly highlighting (event rate spikes, deviation detection flagged)
- Saved queries (`admin_saved_queries` table, migration 014)
- "My dashboards" — compose multiple stat cards into a page

### Phase 6 — Tools (1 day)

- `/tools/sql` — Monaco editor, read-only by default, results grid.
  Write ops require toggling "Danger mode" and confirming.
- `/tools/ocr` — upload receipt, see Anthropic response + parse
- `/tools/seed` — re-seed demo data per property
- `/tools/export` — entity × filter → scheduled CSV email (Phase 7 wire)

### Phase 7 — Module registry (1 day)

- `admin_modules` table (migration 012b)
- `/modules` — list registered modules, registration date, health
- Dashboard config parser → renders `cards: [...]` as page
- Dev docs in `docs/admin-registering-modules.md`

### Phase 8 — Polish + dark mode (1-2 days)

- Linear-style keyboard shortcuts (`g h`, `g e`, `/`, `?` for help)
- Dark mode (tokens already exist)
- Loading skeletons
- Empty states
- Error boundaries per route
- Accessibility pass (focus rings, aria labels, keyboard navigation)

---

## Migrations needed

- **012a** — `admin_modules` table (rich registration for dashboards)
- **012b** — `COMMENT ON TABLE` for all 35 existing tables
- **013** — `admin_saved_queries` (user-saved SQL views, Phase 5)
- **014** — `admin_dashboards` (user-composed dashboard pages, Phase 5)
- **015** — impersonation columns (Phase 3; some may already be in 011)

---

## Deployment

### Environments

| Env | URL | Supabase | Vercel project | Auto-deploy |
|---|---|---|---|---|
| **Local** | `http://localhost:3001` | prod (shared) | — | — |
| **Staging** | `casa-coach-admin-xxx.vercel.app` | prod (shared) | `casa-coach-admin` | on every push to non-main branches |
| **Prod** | `admin.casa-coach.com` | prod | `casa-coach-admin` | on merge to main |

Staging and prod share the same Supabase project for now. When we need
isolated staging data, spin up a second Supabase project.

### Env vars (admin Vercel project)

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY` (server-only, admin writes)
- `NEXT_PUBLIC_ADMIN_URL` (the admin's public URL — drives redirects)
- `ANTHROPIC_API_KEY` (for OCR testbench in Phase 6)

### Vercel config

- Root directory: `admin`
- Framework preset: Next.js
- Build command: `next build` (default)
- Install command: `npm install` (from repo root via workspaces)
- Password protection: ON (belt-and-suspenders before Phase 3 auth hardening)

---

## Open questions

1. **TanStack Table vs Glide Data Grid** for `<EntityGrid>`?
   - TanStack: headless, flexible, 15kb → pick this for v1
   - Glide: Excel-like, heavier, faster for >10k rows → reconsider Phase 5
2. **SSE vs Supabase Realtime** for counter stream?
   - SSE: simpler, server-controlled → pick this
   - Realtime: already in project, zero infra → fallback
3. **Recharts vs nivo** for visualizations?
   - Recharts: already in main app deps → reuse
4. **Keyboard shortcuts style**: Linear (vim-ish `g e`) or Retool (just Cmd+K)?
   - Linear → faster for frequent ops. Pick this.
5. **Module registration**: CI enforcement for COMMENT annotations?
   - Yes — pre-commit hook + CI check. Phase 7.

---

## Success criteria

After Phase 8, you should be able to:

- Answer "who's using what feature right now?" in <10 seconds via `/domains/*`
- Find any row in any table via Cmd+K
- Debug a bug reported by a manager by clicking "Impersonate" on their user
- See a new table you just migrated appear in `/entities` on next page load,
  with no admin code changes
- Get a CSV of any slice of data in 2 clicks
- Watch events stream in real time as they happen
- Run a read-only SQL query for investigation without leaving the browser

---

## Non-goals (deliberately out of scope)

- Billing / payments
- External API integrations (beyond what Casa Coach already does)
- Multi-language (admin is English-only for now — PT/EN/ES is main app concern)
- Resident-facing screens
- Mobile-specific layouts (admin is desktop-first; responsive is nice-to-have)
- Full-text search over content (use Supabase search extensions later)
