# Casa Coach — Development Guidelines

## Quick Start
```bash
npm install
npm run dev    # http://localhost:3000
npm run build  # verify before committing
```

## Conventions

### File Naming
- Pages: `src/app/(app)/[role]/[feature]/page.tsx`
- Components: PascalCase (`SemaphoreCard.tsx`)
- Data files: kebab-case (`mock-data.ts`, `property-data.ts`)
- Contexts: PascalCase with `Context` suffix (`DataContext.tsx`)

### Component Patterns
- All pages are `'use client'` (client components)
- Use `useData()` hook for all data access (property-scoped)
- Use `useTheme().t('key')` for translated strings
- Use `useProperty()` for current property info
- Use `useAuth()` for current user
- Icons: Lucide React, `strokeWidth={1.5}`, `size={14-20}`
- No emojis in UI — use Lucide icons consistently

### Styling
- Tailwind CSS with custom design tokens (see `globals.css`)
- Color palette: `charcoal-*`, `sand-*`, `sage-*`, `warm-*`
- Card component: `className="card-luxury"`
- Status dots: `status-dot-green`, `status-dot-yellow`, `status-dot-red`
- Dark mode: all overrides in `globals.css` under `.dark` selector

### Data Architecture
- `DataContext` stores data per property in `Record<propertyId, PropertyBucket>`
- Switching property in sidebar changes all data instantly
- The `useData()` API is stable — pages don't need to know about property switching
- To add a new data type: add to `PropertyBucket` interface, add initial data for all 3 properties, expose via context

### Adding a New Page
1. Create `src/app/(app)/manager/[feature]/page.tsx`
2. Add nav item to `Sidebar.tsx` (in `useNavItems()` hook)
3. Add nav item to `Header.tsx` (in `managerNav` array)
4. Add translation key to `translations.ts` if needed

### Adding a New Property
1. Add to `properties` array in `PropertyContext.tsx`
2. Create mock data in `property-data.ts`
3. Add bucket to `buildInitialData()` in `DataContext.tsx`

## Important Files
- `src/contexts/DataContext.tsx` — all data state, property-scoped
- `src/contexts/PropertyContext.tsx` — property switching
- `src/contexts/ThemeContext.tsx` — dark mode + i18n
- `src/lib/translations.ts` — 400+ translation keys (PT-BR, EN, ES)
- `src/lib/types.ts` — all TypeScript interfaces
- `src/styles/globals.css` — design tokens + dark mode

## Backend (live)

- **Database**: Supabase Postgres (São Paulo region in the original project — region is free to change on fork). Schema tracked in `supabase/migrations/` — 28 migrations applied (000-027). Project ref lives in `NEXT_PUBLIC_SUPABASE_URL`.
- **Auth**: real Supabase Auth. `AuthContext` wraps `auth.signInWithPassword`, `onAuthStateChange`, `getSession`, `signOut`. Route protection via `src/middleware.ts` (role-gated).
- **RLS**: real policies scoped by `property_id` via `user_property_ids()` helper (migration 007). No more `USING (true)`.
- **5 Edge functions** (Deno, deployed to Supabase):
  - `identity`   — profile/me, memberships, role changes, login/logout events
  - `finance-intel` — expenses, approvals, capex, monthly digest, deviation detection (daily cron)
  - `operations` — tickets, checklists, preventive maintenance, inventory, guests
  - `wellness`   — sessions, Technogym webhook, equipment usage, automations
  - `platform`   — event_log ingest, audit read/export, OCR, notifications, storage upload, cron fan-out
- **Event log**: append-only `event_log` table + `emitEvent()` helper. Every mutation emits a domain event (37 types declared in `supabase/functions/_shared/events.ts`).
- **Client-side bridge**: `src/lib/client-events.ts` → `POST /platform/events/client` (allowlisted, JWT-stamped actor). Used by `DataContext` for optimistic writes that bypass edge functions.
- **Cron** (pg_cron + pg_net, migration 010):
  - `casa-coach-monthly-digest` — 1st of month 03:00 UTC
  - `casa-coach-deviation-detect` — daily 07:00 UTC
  - `casa-coach-preventive-due` — daily 09:00 UTC

## Deployments

- **Main app** (this package, `src/`): deployed via Vercel — URL lives in `NEXT_PUBLIC_CASA_COACH_URL`
- **Admin app** (`admin/` workspace): separate Vercel project — URL lives in `NEXT_PUBLIC_ADMIN_URL`
  - Gated by `app_metadata.admin_access=true` (set via migration 011)
  - Schema-driven observability: entity browser, audit log, SQL console, OCR testbench, seed tool

## Current Limitations

- OCR uses Anthropic Claude via `platform/ocr` edge function (server-side, API key in Supabase Function secrets, not browser)
- 47 client-side mutations still write directly to the DB (via RLS) instead of going through edge functions — covered by `emitClientEvent` bridge but not the "pure" microservices pattern
- No signup flow in the main app — users are created via admin app (or direct DB/Supabase dashboard)
- 3 declared events never fire from a caller in the main app: CAPEX mutations go through DataContext only, no edge-function endpoints for capex/budget exist yet
- Pokemon TCG API / Scryfall are free and unauthenticated (rate limited, client-side)
