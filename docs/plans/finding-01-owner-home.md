# Finding #01 — Owner home redesign (plan)

**Status**: planned, awaiting execution after backend/auth/DB completion.
**Source**: `~/Downloads/audit.html` §01 + `~/Downloads/deliverables/owner-home.html`.
**Scope**: `src/app/(app)/owner/page.tsx` + new shared components under
`src/components/dashboard/`.

---

## Audit summary

"The owner's home screen creates anxiety, not calm."

Five concrete fixes the redesign must ship:

1. Replace 7 full-width sections (each with H2 + "Ver tudo") with a
   semaphore sentence + 2 key cards.
2. Move Semáforo from 6 equal tiles → one visual hero (e.g. "5/6 areas
   ready, 1 in progress").
3. Remove the financial chart from home (it lives on `/owner/financial`).
4. Delete the "Ask staff" FAB — implies missing functionality.
5. Target session time: <30 seconds for owner (act, don't scan).

---

## Current state (252 lines in `src/app/(app)/owner/page.tsx`)

Seven sections stacked top-to-bottom:

1. Greeting
2. Semáforo grid (6 tiles)
3. Pending Approvals (2-col card grid)
4. Delivery Alerts (arrived + en route cards)
5. Today's Events (timed list)
6. Monthly Digest card
7. Financial Summary (with `<FinancialSummary />` chart)

Plus an "Ask Staff" FAB floating bottom-right.

## Target state (from the mock)

```
┌─────────────────────────────────────────────┐
│ Bom dia, Clara                             │
│ quinta-feira, 17 de abril                   │
├─────────────────────────────────────────────┤
│ HERO  "A casa está pronta"   ● ● ● ● ● ●    │  sand-50
│ 5/6 áreas · 1 em progresso   ver por área → │
├─────────────────────────────────────────────┤
│ APROVAÇÕES  3 · R$ 8.420                    │  sage-50 · border-2
│ • Aquamar pool                  R$ 1.200    │
│ • Acqua Di Parma amenities      R$ 3.840    │
│ • Autotrac Range Rover          R$ 3.380    │
│ [Revisar todas]            há 2h · Fernanda │
├─────────────────────────────────────────────┤
│ → Hoje         almoço 13h · yoga 16h        │  summary rows
│ → Encomendas   2 chegaram · 1 a caminho     │
│ → Financeiro   R$12.430 / R$48.000 · 26%    │
│ → Wellness     3 sessões esta semana        │
├─────────────────────────────────────────────┤
│ Atualizado há 3 min · Fernanda cuidando     │  mono footer
└─────────────────────────────────────────────┘
```

Empty variant (no approvals + all areas green):

```
Bom dia, Clara.
Nada requer você.                              ← serif italic
● A casa está pronta. Fernanda está de plantão.
Agenda · Financeiro · Cartas                   ← text links
```

---

## Files touched

### Modified
- `src/app/(app)/owner/page.tsx` — full rewrite (~252 → ~120 lines)
- `src/lib/translations.ts` — ~12 new keys (pt-BR / en / es)

### New (shared components)
- `src/components/dashboard/StatusDot.tsx` (~20 lines)
- `src/components/dashboard/HouseStatusHero.tsx` (~50 lines)
- `src/components/dashboard/PendingApprovalsCard.tsx` (~80 lines)
- `src/components/dashboard/SummaryRow.tsx` (~40 lines)
- `src/components/dashboard/EmptyDayHero.tsx` (~40 lines)

### Intentionally NOT touched
- `src/components/dashboard/SemaphoreCard.tsx`
  `src/components/dashboard/ApprovalCard.tsx`
  `src/components/dashboard/FinancialSummary.tsx`
  `src/components/financial/MonthlyDigestCard.tsx`
  (still used by `/owner/readiness`, `/owner/approvals`, `/owner/financial`,
  `/owner/digest`).
- Sidebar, toasts, tokens migration, staff page → separate PRs (Findings
  #02, #08, #05, #07).

---

## Component specs

### `StatusDot.tsx`

```tsx
type StatusTone = 'ready' | 'attention' | 'alert' | 'neutral'
interface Props { tone: StatusTone; size?: 'sm' | 'md'; 'aria-label'?: string }
```

8px dot with a 3px shadow ring. Maps:
`ready → sage-500`, `attention → warm-500`, `alert → red-500`,
`neutral → charcoal-300`.

### `HouseStatusHero.tsx`

```tsx
interface Props { areas: SemaphoreArea[] }
```

Sand-50 card. One sentence ("A casa está pronta" / "N com atenção") and a
row of six `StatusDot` (one per area). Link "ver por área →" to
`/owner/readiness`. aria-label per dot ("Cozinha: OK").

### `PendingApprovalsCard.tsx`

```tsx
interface Props {
  approvals: Approval[]        // already filtered + sliced to top 3
  total: number                // sum of values
  onApprove: (id: string) => void
  onReject: (id: string) => void
  lastUpdatedLabel: string     // "há 2h · Fernanda"
}
```

Sage-50, border-2 sage-200, radius 14px. Header "{N} aprovações · R$ {total}".
Three compact rows (icon + short label + R$). Primary button
"Revisar todas" → `/owner/approvals`. Mono footer = `lastUpdatedLabel`.

### `SummaryRow.tsx`

```tsx
interface Props {
  icon: LucideIcon
  title: string
  description: string
  href: string
  badge?: { tone: StatusTone; label: string }
}
```

Icon + (title stacked over description) + chevron. Next `<Link>` with
subtle hover:bg-sand-50. No border — rows stack via `space-y-1` in parent.

### `EmptyDayHero.tsx`

```tsx
interface Props { firstName: string; managerName: string }
```

Centered. Serif italic big "Nada requer você." Green dot + sentence "A
casa está pronta. {managerName} está de plantão." Three underlined text
links (Agenda / Financeiro / Cartas).

---

## Page logic

Pseudo:

```tsx
const { currentUser } = useAuth()
const { semaphore, events, deliveryList, approvals, digests,
        updateApproval } = useData()

const firstName = currentUser?.name.split(' ')[0]
const pending    = approvals.filter(a => a.status === 'pending').slice(0, 3)
const allGreen   = semaphore.every(a => a.status === 'green')
const isCalm     = allGreen && pending.length === 0
const managerName = /* from memberships w/ role=manager, fallback 'Fernanda Oliveira' */

if (isCalm) return <EmptyDayHero firstName={firstName} managerName={managerName} />

return (
  <>
    <Header />
    <main className="max-w-xl mx-auto px-4 md:px-8 py-6 space-y-6">
      <Greeting … />
      <HouseStatusHero areas={semaphore} />
      {pending.length > 0 && (
        <PendingApprovalsCard
          approvals={pending}
          total={sum(pending)}
          onApprove={…}
          onReject={…}
          lastUpdatedLabel={`há 2h · ${managerName.split(' ')[0]}`}
        />
      )}
      <div className="space-y-1">
        <SummaryRow icon={Calendar}    title={t('owner.section.today')}     description={todayStr}      href="/owner/schedule"  />
        <SummaryRow icon={Package}     title={t('owner.section.deliveries')} description={deliveriesStr} href="/owner/requests"  />
        <SummaryRow icon={DollarSign}  title={t('owner.section.financial')} description={financeStr}   href="/owner/financial" />
        <SummaryRow icon={Dumbbell}    title={t('owner.section.wellness')}   description={wellnessStr}  href="/owner/wellness"  />
      </div>
      <footer className="text-center text-xs text-charcoal-300 font-mono pt-4">
        {t('owner.attribution')…}
      </footer>
    </main>
  </>
)
```

Removed from the page:
- Delivery Alerts section → collapses into the "Encomendas" SummaryRow
- Today's Events section → collapses into the "Hoje" SummaryRow
- Monthly Digest section → removed (Digest still lives at `/owner/digest`)
- `<FinancialSummary />` → removed (lives on `/owner/financial`)
- FAB → removed entirely

---

## New translation keys

```ts
'owner.houseReady':              'A casa está pronta',
'owner.houseAttention':          '{count} com atenção',
'owner.viewByArea':              'ver por área',
'owner.pendingApprovals.title':  '{count} aprovações · {total}',
'owner.pendingApprovals.cta':    'Revisar todas',
'owner.empty.title':             'Nada requer você.',
'owner.empty.subtitle':          'A casa está pronta. {manager} está de plantão.',
'owner.section.today':           'Hoje',
'owner.section.deliveries':      'Encomendas',
'owner.section.financial':       'Financeiro',
'owner.section.wellness':        'Wellness',
'owner.attribution':             'Atualizado há {time} · {manager} cuidando',
```

Mirror en + es.

---

## Tokens decision

The "After" mock uses existing Tailwind classes (sand-50, sage-50/500,
charcoal-*, warm-500). The semantic tokens from
`deliverables/tokens/tailwind.config.extension.ts` are deliberately
**not** adopted in this PR — that migration is a separate PR (ref: audit
§05 / tokens/MIGRATION.md).

Rationale: keeps scope tight and allows A/B comparison later.

---

## Test checklist (PR self-review)

```
Data / states
[ ] 3 pending approvals → sage card with 3 rows + correct total
[ ] 0 pending + all green → EmptyDayHero
[ ] 1 amber area → hero "1 com atenção" + amber dot visible
[ ] All green → hero "A casa está pronta"

Navigation
[ ] "Revisar todas"     → /owner/approvals
[ ] SummaryRow "Hoje"    → /owner/schedule
[ ] SummaryRow "Financeiro" → /owner/financial
[ ] SummaryRow "Encomendas" → /owner/requests
[ ] SummaryRow "Wellness"   → /owner/wellness
[ ] Hero "ver por área"  → /owner/readiness

Visual
[ ] Desktop 1440: single column max-w-xl, no deep scroll
[ ] Mobile 375: vertical stack, no overflow
[ ] Dark mode: backgrounds invert correctly
[ ] No FAB anywhere
[ ] No inline charts
[ ] Footer "Atualizado há X · Y cuidando" present (mono)

Technical
[ ] npm run build clean
[ ] npx tsc --noEmit clean
[ ] No new console errors when logged in as an owner
```

---

## Open questions (flag before starting)

1. **managerName source** — derive from `memberships` (active-property
   manager) or keep fallback "Fernanda Oliveira"? Likely: derive, with
   fallback.
2. **lastUpdate source** — `digests[0].generatedAt` or a "data freshness"
   field elsewhere? Acceptable MVP: hardcoded "há 3 minutos".
3. **Wellness row data** — needs `wellness_sessions` table (not in
   schema yet). Placeholder copy "Acompanhe rotinas" until that lands.
4. **Git hygiene** — ensure working tree is clean (auth/RLS/deploy work
   already committed to main) before branching.

---

## Git workflow (when executing)

```bash
git checkout main
git pull
git checkout -b feat/owner-home-finding-01

# … create 5 components, rewrite page, add translations …

npm run build            # must pass
npx tsc --noEmit         # must pass
# manual tests per checklist above

git add src/components/dashboard/*.tsx \
        src/app/\(app\)/owner/page.tsx \
        src/lib/translations.ts

git commit -m "feat(owner): redesign home per audit Finding #01

Replaces 7 full-width sections with a calm 3-block layout: semaphore
sentence + hero, pending approvals card, and 4 summary rows linking
to detail pages.

Removes the financial chart, monthly digest, delivery section, events
section, and the 'Ask staff' FAB per audit §01.

Extracts 5 shared components under src/components/dashboard/.

Spec: ~/Downloads/deliverables/owner-home.html
Audit: Finding #01

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"

git push -u origin feat/owner-home-finding-01
gh pr create --title "feat(owner): redesign home per audit Finding #01" --body "…"
```

PR description includes: checklist of 5 fixes, before/after screenshots,
scope + non-scope explicit, full test plan.

---

## Estimate

~100 min of focused work when prerequisites are done.
