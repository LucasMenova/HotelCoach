# Mobius Hotel — Development Guidelines

> **Contexto:** Mobius Hotel é o sistema operacional (PMS + Hospitality OS)
> para hotéis boutique (5-30 quartos). Rebrand Domus → Mobius Hotel em
> 30/11/2026: identidade herdada do **Mobius Drive** (Brandbook Möbius
> v2.0 — fita de Möbius, Petróleo/Marfim/Ember/Soot) e Design System v3
> "Liquid Glass" (vidro + motion em todas as telas, 3D na vitrine).
>
> **Herança técnica** — convivem identificadores `domus_*`, `casa-coach-*`,
> `cc-*`, `hc-*` no código e no banco (ex.: coluna `domus_room_type_id`,
> property `hc-demo-01`, env `NEXT_PUBLIC_DOMUS_URL`). São tech debt; NÃO
> renomeie colunas/IDs/env sem migration + plano de deploy. O usuário final
> nunca vê esses prefixos: UI, metadata, ícones, e-mails e PDFs são Mobius Hotel.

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
- Use `useTheme().t('key')` / `tt('key', 'fallback PT')` for translated strings
- Use `useProperty()` for current property info
- Use `useAuth()` for current user
- Icons: Lucide React, `strokeWidth={1.5}`, `size={14-20}`
- No emojis in UI — use Lucide icons consistently

## Mobius Hotel Design System v3 — "Liquid Glass"

Fonte de verdade: `tailwind.config.ts`, `src/styles/globals.css`,
`src/components/brand/{Logo,MobiusMark}.tsx`, `src/components/fx/*`.
Se houver divergência, o código vence.

### Paleta

As famílias Tailwind mantêm os nomes legados — os valores agora são Möbius:

| Família legada | Agora é | Uso | Âncora |
|---|---|---|---|
| `bone-*` | Marfim | papel, superfícies claras | `bone-100` = `#EDE4D3` |
| `ink-*` | Petróleo | texto, estrutura, modo escuro | `ink-700` = `#0E2A33` (texto primário) · `ink-600` = Soot `#163741` |
| `sage-*` | Verdigris | marca, status "pronto", links ativos | `sage-500` = `#1F5C5E` |
| `clay-*` | Ember | CTA, ação, assinatura | `clay-400` = `#D9621C` (assinatura) · `clay-500` = `#BF5216` (fundo de botão, AA) |
| `alert-soft` | Brick | crítico/destrutivo | `#B23A48` |

Aliases novos: `marfim-*`, `petroleo-*`, `verdigris-*`, `ember-*` e tokens
semânticos `mh-*` (`bg-mh-surface`, `text-mh-ink-primary`, `bg-mh-action`…)
ligados a CSS vars que trocam no dark mode. Prefira-os em código novo.
Nunca `#000`/`#fff` puros, nunca cinzas/azuis genéricos do Tailwind.

### Vidro (liquid glass)

- O fundo do app é uma **aurora** fixa (petróleo/verdigris/ember + grão) no `body::before`. Wrappers de página NÃO pintam fundo opaco.
- Superfícies: `glass` · `glass-strong` (modais, popovers, formulários) · `glass-subtle` (chips, pílulas). `card-luxury`, `cc-card`, `card-glass` e `<Card>` já são vidro. `bg-white`/`bg-bone-50` com `rounded-*` viram vidro automaticamente.
- Reflexo especular segue o cursor (`FxProvider` seta `--mx/--my`). Para aplicar em um elemento qualquer, use `glass-interactive`.
- `liquid-edge` = borda em gradiente (marfim → ember → verdigris) para destaques.
- Shell: `mh-rail` (sidebar flutuante), `mh-topbar` (header), `mh-dock` (nav mobile/drawers), `mh-nav-pill` (item ativo, desliza via `layoutId`).
- **Modo leve**: `html[data-fx="lite"]` remove blur/animação de fundo (auto em máquinas ≤ 4 núcleos/≤ 4 GB, `prefers-reduced-transparency`, ou toggle ✦ na sidebar). Tudo precisa continuar legível em lite.

**Armadilhas técnicas (não negociáveis):**
1. `backdrop-filter`, `transform` e `filter` tornam o elemento containing block de `position: fixed`. O app tem ~55 modais inline. O CSS desliga o blur quando a superfície contém `.fixed` (`:has(.fixed)`); animações usam `fill-mode: backwards` e Framer usa `transitionEnd: { transform: 'none', filter: 'none' }`. Não aplique `transform` permanente (hover-lift, TiltCard) em containers que renderizam modais.
2. Vidro cria stacking context: a superfície sobe `z-index` em `:focus-within` / `[aria-expanded=true]`. Dropdowns precisam de `aria-expanded` no gatilho.
3. Não aninhe blur: vidro dentro de vidro vira só tinta (já tratado no CSS).
4. Contraste: texto sobre vidro usa `ink-700`/`ink-400`; texto claro sobre `clay-500`. Valide AA.

### Tipografia

- **Fraunces** (`font-display`) — títulos, números grandes, wordmark "Möbius".
- **Inter** (`font-sans`) — UI, body.
- **JetBrains Mono** (`font-mono`) — dados, IDs, `kicker`, `mono-label`, `cc-label`.
- Utilitários: `.display` `.wordmark` `.kicker` `.num` `.mono-label` `.text-gradient-ember`.
- Escala: `text-mh-display-xl` 64 · `text-mh-display-l` 44 · `text-mh-display-m` 28 · `text-mh-body-l` 18 · `text-mh-body` 15 · `text-mh-mono-s` 12 (aliases `domus-*` mantidos).

### Motion — "motion em tudo", com propósito

- Entrada automática de cards (`mhRise`: sobe + desfoca → nítido, stagger por `nth-child`). Transição de página em `src/app/(app)/template.tsx`.
- Primitivas em `src/components/fx/Motion.tsx`: `<Reveal>`, `<CountUp>` (KPIs), `<TiltCard>` (só vitrine).
- Botão primário: ember líquido + brilho que varre no hover + press `scale(.97)` com spring.
- Durações: 180 (fast) / 280 (base) / 520 (slow) ms · easing `ease-mh` = `cubic-bezier(.2,.8,.2,1)` · spring `ease-mh-spring`.
- Sempre respeitar `prefers-reduced-motion` e `data-fx="lite"` (o CSS global já faz; em Framer, cheque `useFx().mode`).

### 3D (Three.js)

- `<MobiusHero dark? />` (`src/components/fx/MobiusHero.tsx`): fita de Möbius em vidro (R3F + drei, sem assets externos). Lazy, pausa fora da viewport, fallback SVG em lite/reduced motion/sem WebGL.
- Uso: vitrine (login, demo, motor de reservas, check-in, painel do dono, estados vazios hero). Nunca dentro de tabelas/listas operacionais.

### Marca

- `<Logo variant="primary|vertical|monogram|wordmark" theme="bone|ink|sage|mono" size animated descriptor="Hotel" />` — `src/components/brand/Logo.tsx`
- `<MobiusMark size color animated />` — monograma do Mobius Drive (duas hastes + fita, bloco ember na torção). O bloco ember é a única assinatura: não duplique ember decorativo perto da marca.
- Shell usa `src/components/layout/Logo.tsx` (mesmo desenho, cores por token).
- Nome do produto em texto: **Mobius Hotel**. Wordmark gráfico: **Möbius** + descritor `HOTEL` em mono.

### Componentes canônicos

- `<Button variant="primary|secondary|ghost|attention">` — ember líquido / pílula de vidro / transparente / brick
- `<Card variant="default|agora|quiet">` — vidro / vidro verdigris com régua / petróleo profundo
- `<Badge>`, `<EmptyState>`, `dToast`, `toast.*` (react-hot-toast já estilizado em vidro petróleo)
- Inputs: `input` / `cc-input` (vidro, foco com anel ember)

### Ícones

- Lucide React, `strokeWidth={1.5}`, 14 denso / 16-18 UI / 20-24 isolado, sempre com rótulo, cor `currentColor`.

### Voz e copy

Confiante, precisa, calorosa. Menos palavras.
1. **Calma** — sem "!", sem "Oops", sem emojis
2. **Precisa** — "3 de 10", horário exato
3. **Pessoal** — primeiro nome, nunca "usuário"
4. **Enxuta** — corte duas palavras, repita
- Erro: "Não foi possível salvar. Tente de novo em um momento." + `mono-label` com código.

### Checklist pra nova tela

1. Sem fundo opaco no wrapper — a aurora aparece
2. Título `font-display` `text-ink-700`, kicker `.kicker`, metadata `.mono-label`
3. Superfícies em `glass`/`card-luxury`/`<Card>`; modais com scrim `fixed inset-0 bg-ink-900/55` + painel `glass-strong`
4. Uma ação primária (`cc-btn-primary`) por tela
5. KPIs com `<CountUp>`; seções com `<Reveal>` quando fizer sentido
6. Estados vazio/erro/loading (`skeleton-shimmer`) desenhados
7. Funciona em claro, escuro e `data-fx="lite"`
8. Ícones Lucide 1.5, copy podada, sem emoji
9. `usePageBootstrap(load, setLoading)` para dados (ver abaixo)

### Data Architecture
- `DataContext` stores data per property in `Record<propertyId, PropertyBucket>`
- Switching property in sidebar changes all data instantly
- The `useData()` API is stable — pages don't need to know about property switching
- To add a new data type: add to `PropertyBucket` interface, add initial data for all 3 properties, expose via context

### Adding a New Page
1. Create `src/app/(app)/manager/[feature]/page.tsx`
2. Add nav item to `src/components/layout/useNavItems.tsx` — fonte única da
   navegação (grupo certo; Sidebar, drawer do Header, dock mobile e
   CommandPalette leem dali). Nenhum outro arquivo declara listas de rotas.
3. Add translation key `nav.*` to `translations.ts` (PT, EN e ES)
4. **Use `usePageBootstrap(load, setLoading)`** para bootstrap de dados —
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

- **Database**: Supabase Postgres (sa-east-1). Schema tracked in `supabase/migrations/` (000-120+). Migrations já aplicadas são histórico: nunca edite, crie uma nova. Project ref lives in `NEXT_PUBLIC_SUPABASE_URL`.
- **Auth**: real Supabase Auth. `AuthContext` wraps `auth.signInWithPassword`, `onAuthStateChange`, `getSession`, `signOut`. Route protection via `src/middleware.ts` (role-gated).
- **RLS**: real policies scoped by `property_id` via `user_property_ids()` helper (migration 007). No more `USING (true)`.
- **5 Edge functions** (Deno, deployed to Supabase):
  - `identity`   — profile/me, memberships, role changes, login/logout events
  - `finance-intel` — expenses, approvals, capex, monthly digest, deviation detection (daily cron)
  - `operations` — tickets, checklists, preventive maintenance, inventory, guests
  - `wellness`   — sessions, Technogym webhook, equipment usage, automations
  - `platform`   — event_log ingest, audit read/export, OCR, notifications, storage upload, cron fan-out
- **Event log**: append-only `event_log` table + `emitEvent()` helper. Every mutation emits a domain event (types declared in `supabase/functions/_shared/events.ts`; RPCs SQL gravam direto em `event_log`).
- **Client-side bridge**: `src/lib/client-events.ts` → `POST /platform/events/client` (allowlisted, JWT-stamped actor). Used by `DataContext` for optimistic writes that bypass edge functions.
- **Cron** (pg_cron + pg_net, migration 010):
  - `mobius-monthly-digest` — 1st of month 03:00 UTC (renomeado em migration 105; antes domus-*)
  - `mobius-deviation-detect` — daily 07:00 UTC
  - `mobius-preventive-due` — daily 09:00 UTC
  - `mobius-loyalty-expire`, `mobius-privacy-retention`, `mobius-checkin-documents-purge` (migration 120)
  - Rotas Next agendadas na Vercel: ver `docs/operations/crons.md`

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
