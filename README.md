# Casa Coach

Luxury residence management system — multi-property hospitality OS for
high-net-worth households (5-20 staff, R$30-60k/mo operational budget).
Built with Next.js 14, TypeScript, Tailwind CSS, and Supabase.

> **Starting a new project from this?** Start with [`HANDOFF.md`](./HANDOFF.md)
> — it walks you through creating your own Supabase + Vercel deploy from scratch.

## Tech Stack

- **Framework:** Next.js 14 (App Router)
- **Language:** TypeScript (strict mode)
- **Styling:** Tailwind CSS 3.4 + custom CSS variables
- **UI Components:** Radix UI primitives
- **Charts:** Recharts
- **OCR:** Tesseract.js (receipt + card scanning)
- **Deployment:** Vercel

## Getting Started

```bash
# Install dependencies
npm install

# Run development server
npm run dev

# Build for production
npm run build

# Start production server
npm start
```

The app runs at `http://localhost:3000`.

## Project Structure

```
src/
  app/                    # Next.js App Router pages
    (app)/                # Authenticated layout group
      manager/            # Governanta (house manager) pages
      owner/              # Owner/resident pages
      staff/              # Staff member pages
      settings/           # User settings
    page.tsx              # Login / profile selection
    layout.tsx            # Root layout with providers

  components/
    layout/               # Sidebar, Header, MobileNav
    dashboard/            # QuickStats, SemaphoreCard, ApprovalCard
    financial/            # NotaFiscalScanner (OCR)
    cards/                # CardScanner (Pokemon TCG API + OCR)
    shared/               # StatusBadge, EmptyState

  contexts/
    AuthContext.tsx        # User authentication (profile switching)
    DataContext.tsx        # Property-scoped data (checklists, inventory, etc.)
    PropertyContext.tsx    # Multi-property management
    ThemeContext.tsx       # Dark mode + i18n (PT-BR, EN, ES)
    NotificationContext.tsx

  lib/
    mock-data.ts          # Primary residence mock data
    property-data.ts      # Beach house + ranch mock data
    protocols-data.ts     # House manual protocols
    documents-data.ts     # Household documents
    card-data.ts          # Trading card collection (Pokemon TCG API prices)
    translations.ts       # i18n translations (400+ keys, 3 languages)
    types.ts              # TypeScript type definitions
    utils.ts              # Formatting, date helpers

  styles/
    globals.css           # Tailwind + custom variables + dark mode
```

## Architecture

### Multi-Property System
Each property (`sp-alphaville`, `rj-buzios`, `sp-fazenda` — slug names inherited from the original demo) has independent data buckets. Switching properties in the sidebar instantly changes all displayed data. Managed by `PropertyContext` + `DataContext`.

### Role-Based Access
Three user roles with different dashboards:
- **Owner** — residence status, approvals, deliveries, cards, financial overview
- **Manager (Governanta)** — full operational control (30+ pages)
- **Staff** — assigned tasks, checklists, tickets

### Data Flow
All data flows through React Context (`useData()` hook). Currently uses in-memory mock data. For production, replace `DataContext` with API calls to a real backend.

### i18n
Translations in `src/lib/translations.ts`. Use `useTheme().t('key')` in any component. Supports PT-BR, English, Spanish.

### Dark Mode
Toggle in Settings. Uses CSS class strategy (`html.dark`) with full variable overrides in `globals.css`.

## Key Pages (Manager)

| Page | Route | Description |
|---|---|---|
| Dashboard | `/manager` | Quick stats, alerts, today's events |
| Checklists | `/manager/checklists` | Task management with templates, multi-assign, stats |
| Timeline | `/manager/timeline` | Calendar view of all tasks (day/week) |
| Maintenance | `/manager/maintenance` | Tickets + preventive maintenance |
| Inventory | `/manager/inventory` | Stock tracking with alerts |
| Menu & F&B | `/manager/menu` | Meal planning with kitchen/team assignment |
| Shopping | `/manager/shopping` | Shopping lists with payment methods |
| Deliveries | `/manager/deliveries` | Package tracking + owner notification |
| Staff | `/manager/staff` | Performance scores, reviews, recommendations |
| Protocols | `/manager/protocols` | House manual with editable steps + photos |
| Documents | `/manager/documents` | Document vault with access control |
| Suppliers | `/manager/suppliers` | Vendor contacts with WhatsApp |
| Financial | `/manager/financial` | Expenses, approvals, receipt scanner |

## Deployment

Deployed automatically via Vercel. Push to main branch triggers a new deployment.

```bash
# Manual deploy
npx vercel --prod
```

## Next Steps for Production

- [ ] Add real database (Supabase / Firebase)
- [ ] Implement real authentication (NextAuth.js)
- [ ] Add API routes for data persistence
- [ ] Set up testing (Vitest + React Testing Library)
- [ ] Add CI/CD with GitHub Actions
- [ ] Migrate mock data to database seeds
