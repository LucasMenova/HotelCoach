# Domus — Development Guidelines

> **Context:** Domus é um Hospitality OS para boutique hotels (5-30 quartos).
> Rebrand completo efetivado em 23/04/2026 — a origem do código é um fork
> da plataforma residencial Casa Coach (https://github.com/bernardobbm98-ui/casa-coach-template),
> mas pro mercado Domus nasceu pronto na v1.0.
>
> **Herança técnica** — ainda convivem identificadores `casa-coach-*`,
> `cc-*`, `hc-*` no código e no banco. Todos são tech debt a serem
> renomeados em migrations futuras. O usuário final **nunca** vê esses
> prefixos: superfície (UI, metadata, favicon, wordmark, emails) já é
> 100% Domus. Veja seção "DOMUS Design System" abaixo pro brand book.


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

### Styling — DOMUS Design System
- Tailwind CSS com tokens DOMUS oficiais (Brand Book v1.0 · 04·2026)
- Paleta canônica: `bone-*` (fundo) `ink-*` (texto) `sage-*` (marca) `clay-*` (ação)
- Regra 95/5: bone ocupa 95% do plano, clay ≤ 5% (só CTA real)
- Tokens semânticos em `globals.css` → use `--color-surface`, `--color-brand`, `--color-action`, `--color-alert-critical` em código novo
- Legacy `cc-*` aliases (200+ call-sites) apontam pros mesmos hex — seguem funcionando
- Card: `className="card-luxury"` ou `<Card>` (variants default/agora/quiet)
- Status dots: `status-dot-green`, `status-dot-yellow`, `status-dot-red` (só em dots pequenos — não como fundo)
- Dark mode: `.dark` selector em `globals.css` (ink-700 base)
- Veja seção **DOMUS Design System** abaixo pro guia completo

## DOMUS Design System

Fonte de verdade: `tailwind.config.ts`, `src/styles/globals.css`,
`src/components/brand/Logo.tsx`. Se houver divergência, o código vence.

### Paleta (§3 do brand book)

| Família | Uso | Tailwind | Token DOMUS |
|---------|-----|----------|-------------|
| **bone** | Fundo, repouso, papel | `bg-bone-50` (95% do plano) | `--color-surface` |
| **ink** | Texto, estrutura | `text-ink-700` primário, `text-ink-400` secundário | `--color-ink-primary` |
| **sage** | Marca, status "ready" | `bg-sage-500` (selo), `text-sage-700` | `--color-brand` |
| **clay** | CTA, ação, aprovar | `bg-clay-400` (≤ 5%) | `--color-action` |
| **alert-soft** | Crítico, com parcimônia | `#C17C74` | `--color-alert-critical` |

**Valores oficiais** (do brand book — nunca redefinir):
- sage-500 = `#3E5435` — selo institucional
- clay-400 = `#CC8B62` — CTA primário
- ink-700 = `#1C1C17` — texto primário (nunca `#000`)
- bone-50 = `#FBF9F5` — fundo padrão

### Tipografia (§4)

Três famílias. Mais que isso é desperdício.

- **Fraunces** (`font-display`) — display, títulos, wordmark. Variable opsz 9→144.
- **Inter** (`font-sans`) — UI, body, labels. Pesos 400/500/600.
- **IBM Plex Mono** (`font-mono`) — dados, timestamps, IDs, carimbos.

**Classes utilitárias globais** (em `globals.css`):
```
.display   → Fraunces 400, tracking -0.015em, lh 1.02
.wordmark  → Fraunces 500, tracking -0.025em, lh 1 (logo, marca)
.monogram  → Fraunces italic 400 (selo D)
.kicker    → Inter uppercase, tracking .14em, 11px (overlines)
.num       → Fraunces 300, tabular-nums (01, 02, 03…)
.mono-label → IBM Plex Mono 11px uppercase .06em (metadata fria)
```

**Escala** (§4.1) — seis tamanhos, nenhum extra:
```
text-domus-display-xl  56px
text-domus-display-l   40px
text-domus-display-m   28px
text-domus-body-l      18px
text-domus-body        15px
text-domus-mono-s      12px
```

### Motion (§6)

200-300ms. Sem bounce. Sem confete.

- `duration: var(--duration-fast)` = 200ms — entrada, cross-fade
- `duration: var(--duration-base)` = 260ms — navegação, estado
- `duration: var(--duration-slow)` = 280ms — toast in
- `timing-function: var(--easing-domus)` = `cubic-bezier(.2,.7,.2,1)`

Tailwind: `duration-domus-fast` · `ease-domus`.

### Forma / Radius

- Controles (botão, pill): `rounded-full` (999px) — `--radius-control`
- Cards, modais, panels: `rounded-[14px]` — `--radius-card`
- Nada entre esses dois.

### Componentes canônicos

- `<Logo variant="primary|vertical|monogram|wordmark" theme="bone|ink|sage|mono" size={32} />` — `src/components/brand/Logo.tsx`
- `<Button variant="primary|secondary|ghost|attention">` — clay / bone+rule / transparent / alert-critical
- `<Card variant="default|agora|quiet">` — surface / sage-wash / ink-700
- `<EmptyState title meta action />` — vazio editorial ("Nada requer você")
- `dToast.notice({ kicker, body })` — toast DOMUS com selo + kicker + Fraunces body
- `toast.success/error` (via react-hot-toast) — aceitos pra strings curtas, styling DOMUS já aplicado via `<Toaster>` em `layout.tsx`

### Ícones (§5)

- **Família única**: Lucide React
- **Stroke**: `strokeWidth={1.5}` sempre (nunca 2, nunca preenchido)
- **Tamanho**: 14px denso / 16-18px UI / 20-24px isolado
- **Pareamento**: sempre com rótulo. Ícone isolado só em botões muito compactos.
- **Cor**: `currentColor` (herda do texto) — nunca hard-code

### Voz e copy (§1, §8)

Quatro adjetivos — toda string passa por eles:

1. **Calmo** — sem exclamação, sem "Oops!", sem emojis
2. **Preciso** — horário exato, "3 de 10", nunca "aproximadamente"
3. **Pessoal** — primeiro nome, nunca "usuário"
4. **Disciplinado** — menos palavras, menos cor, menos opções

**Regra da poda**: antes de gravar qualquer string, corte as duas palavras menos necessárias. Repita.
- ❌ "Você tem 3 novas notificações importantes aguardando aprovação imediata."
- ✅ "3 aprovações aguardam você."
- ✅✅ "3 aprovações."

**Don'ts**:
- ❌ "Status: OK", "Parabéns!", "Dashboard", "Tudo em ordem meu senhor"
- ❌ Emojis em UI (Lucide substitui em 100% dos casos)
- ❌ Green bandeirinha, red de web genérico — só paleta DOMUS
- ❌ Nomes completos ou "usuário/cliente" — primeiro nome

### Empty states & erros (§8.2, §8.3)

- **Vazio**: `<EmptyState title="Nada requer você." meta="próxima janela · 14:30" />`
- **Erro**: `"Não foi possível salvar. Tente de novo em um momento."` + mono `código · E-402 · 08:12`. Sem rosto triste.

### Checklist pra nova tela

Ao criar uma página nova, confira:

1. ✅ `bg-bone-50` como fundo (não branco puro, não cinza)
2. ✅ Títulos em `font-display` (Fraunces) com `text-ink-700`
3. ✅ Metadata em `.mono-label` (IBM Plex Mono, uppercase, 11px)
4. ✅ Kickers em `.kicker` (Inter uppercase 11px)
5. ✅ CTA primário usa `cc-btn-primary` (clay-400) — **uma ação por tela**
6. ✅ Ícones Lucide com `strokeWidth={1.5}`, sempre com rótulo
7. ✅ Cards: `card-luxury` ou `<Card>` — radius 14px, rule bone-300, visual plano
8. ✅ Motion: `duration-domus-fast` + `ease-domus` — sem bounce
9. ✅ Copy passou pela poda. Não tem emoji. Não tem "!".
10. ✅ Empty state usa `<EmptyState>` com frase editorial
11. ✅ Toast importa de `@/lib/dToast` ou react-hot-toast (styling auto)
12. ✅ Clay não ultrapassa 5% do viewport (conta as barras de botão)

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
5. **Use `usePageBootstrap(load, setLoading)`** para bootstrap de dados —
   ver "Pattern de carregamento de dados" abaixo. NUNCA usar `useEffect(() => { load() }, [load])`
   simples — causa tela travada em "Carregando…" em soft-nav.

### Pattern de carregamento de dados — OBRIGATÓRIO

Toda page que carrega dados de RPC DEVE seguir esse pattern. Sem exceção.

```tsx
import { usePageBootstrap } from '@/lib/usePageBootstrap'

export default function MyPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<MyData | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('my_rpc', { p_property_id: propertyId })
      if (!error && r) setData(r as MyData)
    } finally {
      setLoading(false)  // ← OBRIGATÓRIO no finally
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  // ... render
}
```

**Por que esse pattern existe:** o pattern antigo `useEffect(() => { load() }, [load])`
combinado com `if (!propertyId) return` no início do load() causava bug recorrente
de tela travada em "Carregando dados…" quando soft-nav remontava o componente
antes do `PropertyContext` popular `currentProperty`. O hook `usePageBootstrap`
encapsula a guarda correta + try/finally é obrigatório pra setLoading(false)
rodar mesmo em erro de RPC.

**Para múltiplas RPCs em paralelo**, basta chamar Promise.all dentro do try/finally:
```tsx
const load = useCallback(async () => {
  if (!propertyId) return
  setLoading(true)
  try {
    const [a, b, c] = await Promise.all([
      supabase.rpc('a'), supabase.rpc('b'), supabase.rpc('c')
    ])
    if (!a.error) setX(a.data)
    if (!b.error) setY(b.data)
    if (!c.error) setZ(c.data)
  } finally {
    setLoading(false)
  }
}, [propertyId])
```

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
  - `domus-monthly-digest` — 1st of month 03:00 UTC (renomeado em migration 037)
  - `domus-deviation-detect` — daily 07:00 UTC
  - `domus-preventive-due` — daily 09:00 UTC

## Deployments

- **Main app** (this package, `src/`): deployed via Vercel — URL lives in `NEXT_PUBLIC_DOMUS_URL` (com fallback aceito pro nome legado `NEXT_PUBLIC_CASA_COACH_URL` enquanto Vercel/.env não migra)
- **Admin app** (`admin/` workspace): separate Vercel project — URL lives in `NEXT_PUBLIC_ADMIN_URL`
  - Gated by `app_metadata.admin_access=true` (set via migration 011)
  - Schema-driven observability: entity browser, audit log, SQL console, OCR testbench, seed tool

## Current Limitations

- OCR uses Anthropic Claude via `platform/ocr` edge function (server-side, API key in Supabase Function secrets, not browser)
- 47 client-side mutations still write directly to the DB (via RLS) instead of going through edge functions — covered by `emitClientEvent` bridge but not the "pure" microservices pattern
- No signup flow in the main app — users are created via admin app (or direct DB/Supabase dashboard)
- 3 declared events never fire from a caller in the main app: CAPEX mutations go through DataContext only, no edge-function endpoints for capex/budget exist yet

## Architecture decisions

- **Single-tenant per session (2026-04-27)** — Domus passou a ser single-property: cada gerente entra e só enxerga o hotel dele, sem switcher na UI. RLS via `user_property_ids()` continua sendo a fonte de verdade. `useProperty().currentProperty` ainda é o único acessor — o array `allProperties` continua existindo no contexto, mas a UI de switching foi removida do Sidebar e do Header mobile drawer. `switchProperty()` e `addProperty()` ficam como no-ops mantidos por backward-compat de tipos.

- **Sprint diagnostic gate (2026-04-29)** — antes de fechar cada sprint, rodar `scripts/diagnostics/sprint-N-check.ts` que valida em transaction-rollback: migrations aplicadas + RPCs funcionais + colunas novas + build limpo + rotas respondem. Sprint não fecha sem diagnóstico verde. Padrão de saída: lista de checks com ✓/✗ + veredito final.

- **Nunca pela metade (2026-04-29)** — regra firme: toda feature precisa cobrir 100% das superfícies onde faz sentido antes de fechar a sprint. Ex: "auditoria de reserva" requer (a) RPC backend, (b) página global `/manager/audit`, (c) tab "Histórico" no detalhe da reserva. Faltou (c) → sprint NÃO fechou. Página global NÃO substitui detalhe contextual. Aplica também a badges (devem aparecer em lista + detalhe + dashboard onde fizer sentido), formulários (toda variação coberta), etc.

- **Sempre seedar dados realistas (2026-05-02)** — regra firme: toda nova tabela / módulo / feature DEVE vir com dados mock realistas (5-10 registros mínimo) em uma migration de seed. Hotel boutique brasileiro: nomes BR, CNPJs reais (Magalu, Itaú, Globo, etc), valores em BRL, datas relativas a `CURRENT_DATE` (não hardcoded). Lucas precisa ABRIR a página recém-criada e VER conteúdo — página vazia não testa nada. Se a sprint cria 3 RPCs novos sem inserir uma linha sequer pra demonstrar o fluxo, ela NÃO fechou. Padrão: bloco SEED no final da migration de feature OU migration `0NN_seed_modulo.sql` separada. Idempotência via `ON CONFLICT (id) DO NOTHING`.

- **Desktop-ready (2026-04-28)** — Domus precisa virar `.exe` instalável pra hotéis (Fase B, depois do primeiro hotel pagante). Estratégia escolhida: **Electron wrapper que carrega da Vercel** (não bundla código local). Vantagens: update automático, instalador minúsculo, zero refactor. Implicações pra TODA feature nova:
  - Páginas continuam `'use client'` (Server Components com `cookies()`/`headers()` quebram offline)
  - Lógica crítica vai pra Supabase Edge Functions, não Next.js API routes
  - Nada de `fs`/`process` em runtime browser; nada de libs Node-only no client
  - URLs sempre via `NEXT_PUBLIC_DOMUS_URL` env (nunca hardcoded)
  - Atalhos de teclado em features novas (Ctrl+N, F2, Esc) — preparação pra UX desktop
  - Push notifications no banco (`push_subscriptions`) continuam válidas; em Electron usaremos Notification nativa por cima
  - Quando chegar Fase B: `desktop/` workspace separado com electron-builder + electron-updater + code signing EV (~$300/ano)
  - Fase C (depois): impressora térmica, leitor de documento, modo offline-first SQLite local, multi-window

## Backlog (futuras sprints)

- **Dashboard de Gerente-Geral de Rede de Hotéis** (multi-property roll-up) — tela separada que agrega ocupação, ADR, RevPAR, contas em aberto e alertas operacionais de várias propriedades simultâneas. Será uma rota nova (`/network` ou `/group`) acessada por uma role nova (`group_manager`) que tem `property_memberships` em N hotéis. Não usa o property switcher (que foi removido) — é uma view consolidada de tudo. Requer também: agregação SQL via RPC (não soma client-side), filtro por hotel/região, drill-down pra detalhe de cada propriedade.
