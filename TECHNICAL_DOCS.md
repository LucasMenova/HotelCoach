# Casa Coach — Documentação Técnica Completa

> Atualizado em 2026-04-16. Reflete o estado atual do projeto com todos os módulos implementados.

## O que é o Casa Coach

Plataforma de **gestão residencial de luxo** ("Hospitality OS") para casas de alto padrão. Permite que moradores, governantas e equipe de staff gerenciem todos os aspectos da operação de uma residência — desde checklists de limpeza até orçamento anual de R$600k+ e coleção de trading cards.

**URL de produção:** ver `NEXT_PUBLIC_CASA_COACH_URL` no Vercel project
**Repositório:** conforme fork (ver `HANDOFF.md`)

---

## Stack Tecnológico

| Camada | Tecnologia | Versão | Uso |
|---|---|---|---|
| **Framework** | Next.js (App Router) | 14.2.5 | SSR/SSG, routing, API routes |
| **Linguagem** | TypeScript | 5.x (strict mode) | Tipagem estática |
| **Estilização** | Tailwind CSS | 3.4.1 | Utility-first CSS |
| **Fontes** | Playfair Display + Inter | Google Fonts | Títulos serif + corpo sans |
| **Componentes UI** | Radix UI | v1/v2 | Dialog, Dropdown, Tabs, Progress |
| **Ícones** | Lucide React | 0.447.0 | strokeWidth 1.5, size 14-20 |
| **Gráficos** | Recharts | 2.12.7 | BarChart, LineChart, PieChart |
| **Estado** | React Context | — | 5 contexts property-scoped |
| **i18n** | Custom (translations.ts) | — | PT-BR, EN, ES (~979 chaves) |
| **OCR** | Claude Vision API (Haiku 4.5) | @anthropic-ai/sdk 0.89.0 | Leitura de notas fiscais + cards |
| **OCR fallback** | Tesseract.js | 7.0.0 | Fallback client-side (não usado atualmente) |
| **Imagens server** | Sharp + heic-convert | 0.34.5 / 2.1.0 | Conversão HEIC→JPEG, resize |
| **Export PDF** | jsPDF + jspdf-autotable | 4.2.1 | Relatório financeiro anual |
| **Export Excel** | XLSX (SheetJS) | 0.18.5 | Planilha financeira |
| **Cards APIs** | Pokemon TCG, Scryfall, YGOPRODeck, OPTCG, Lorcana-api, DigimonCard.io | — | Lookup + pricing de cards |
| **Notificações** | React Hot Toast | 2.4.1 | Toasts de feedback |
| **Deploy** | Vercel | — | Serverless, Edge, CDN |
| **Banco de dados** | ❌ Ainda não integrado | — | Mock data em memória |

---

## Arquitetura do Projeto

```
casa-coach/
├── .env.local                    # ANTHROPIC_API_KEY (não commitado)
├── .env.local.example            # Template de env vars
├── .vercel/project.json          # Link com projeto Vercel
├── CLAUDE.md                     # Guia de desenvolvimento (convenções)
├── TECHNICAL_DOCS.md             # Este arquivo
├── next.config.js                # Webpack (wasm), image domains, headers
├── tailwind.config.ts            # Paleta custom (sand/sage/charcoal/warm)
├── tsconfig.json                 # Strict mode, path alias @/*
├── package.json                  # 30+ dependências
│
├── supabase/migrations/          # SQL pronto pra rodar (NÃO executado)
│   ├── 001_expense_type_capex.sql
│   ├── 002_occupancy_log.sql
│   ├── 003_annual_budget.sql
│   └── 004_expense_guest_flag.sql
│
├── public/                       # Assets estáticos
│
└── src/
    ├── app/
    │   ├── layout.tsx            # Layout global (providers wrapping)
    │   ├── page.tsx              # Tela de seleção de perfil (mock login)
    │   │
    │   ├── api/ocr/route.ts      # API Route — Claude Vision OCR + HEIC conversion
    │   │
    │   └── (app)/                # Route group autenticado
    │       ├── layout.tsx        # Sidebar + Header + MobileNav
    │       ├── settings/         # Tema + idioma
    │       │
    │       ├── owner/            # 10 páginas (morador)
    │       │   ├── page.tsx              # Dashboard executivo
    │       │   ├── financial/page.tsx    # Visão financeira + investimentos
    │       │   ├── approvals/page.tsx    # Aprovar compras
    │       │   ├── cards/page.tsx        # Coleção de trading cards (10 jogos)
    │       │   ├── readiness/page.tsx    # Semáforo da casa
    │       │   ├── requests/page.tsx     # Pedir ao staff
    │       │   ├── schedule/page.tsx     # Agenda
    │       │   ├── wellness/page.tsx     # Dashboard fitness pessoal (Technogym)
    │       │   └── digest/               # Resumo executivo mensal
    │       │       ├── page.tsx
    │       │       └── [month]/page.tsx
    │       │
    │       ├── manager/          # 20 páginas (governanta)
    │       │   ├── page.tsx              # Dashboard operacional
    │       │   ├── financial/page.tsx    # 7 abas (Overview, Despesas, Investimentos,
    │       │   │                         #   Inteligência, Anual, Aprovações, Scanner)
    │       │   ├── checklists/           # Lista + [id] detalhe com avaliação
    │       │   ├── tasks/page.tsx
    │       │   ├── timeline/page.tsx
    │       │   ├── maintenance/          # Lista + [id] detalhe
    │       │   ├── inventory/page.tsx
    │       │   ├── menu/page.tsx
    │       │   ├── shopping/page.tsx
    │       │   ├── deliveries/page.tsx
    │       │   ├── suppliers/page.tsx
    │       │   ├── staff/page.tsx        # Equipe + performance
    │       │   ├── preferences/page.tsx
    │       │   ├── guests/page.tsx
    │       │   ├── schedule/page.tsx
    │       │   ├── reports/page.tsx
    │       │   ├── protocols/page.tsx
    │       │   ├── documents/page.tsx
    │       │   └── wellness/page.tsx     # Automações academia + equipamentos
    │       │
    │       └── staff/            # 4 páginas (funcionário)
    │           ├── page.tsx              # Dashboard pessoal
    │           ├── tasks/page.tsx
    │           ├── tickets/page.tsx
    │           └── checklists/[id]/page.tsx
    │
    ├── components/
    │   ├── layout/               # Header, Sidebar (com lang + theme toggle), MobileNav
    │   ├── dashboard/            # SemaphoreCard, ApprovalCard, FinancialSummary
    │   ├── financial/            # 10 componentes (IntelligenceTab, AnnualTab,
    │   │                         #   ApprovalModal, CapexProjectCard/Detail/Form,
    │   │                         #   AnnualMatrix, BudgetWaterfall, MonthlyDigestCard,
    │   │                         #   NotaFiscalScanner)
    │   ├── cards/                # CardScanner (multi-game), ManualCardForm
    │   └── shared/               # Modal, StatusBadge, EmptyState
    │
    ├── contexts/                 # 5 providers (Auth, Data, Property, Theme, Notification)
    │
    ├── lib/
    │   ├── types.ts              # Todos os interfaces TypeScript (incl. Wellness)
    │   ├── translations.ts       # ~979 chaves × 3 idiomas
    │   ├── utils.ts              # Formatação, helpers gerais, expenseCategoryKey
    │   ├── mock-data.ts          # Dados mock (Residência Principal)
    │   ├── property-data.ts      # Dados mock (Casa de Praia + Fazenda)
    │   ├── mock-capex.ts         # Projetos CAPEX
    │   ├── mock-occupancy.ts     # Log de ocupação
    │   ├── mock-annual-budget.ts # Orçamento anual 2026
    │   ├── mock-wellness.ts      # Sessões de treino Technogym + equipamentos
    │   ├── card-data.ts          # Cards TCG + helpers (10 jogos)
    │   ├── image-utils.ts        # Compressão + HEIC detection (canvas → fallback FormData)
    │   ├── useLocalizedFormatters.ts  # Datas locale-aware (PT-BR/EN/ES)
    │   ├── useChartColors.ts     # Cores de gráfico por tema (dark/light)
    │   ├── card-apis/            # 8 arquivos — router multi-jogo
    │   │   ├── index.ts          # searchCard(game, query) + searchAllGames(query)
    │   │   ├── types.ts          # CardSearchResult
    │   │   ├── pokemon.ts        # pokemontcg.io (wildcard fuzzy)
    │   │   ├── scryfall.ts       # Scryfall (Magic)
    │   │   ├── ygoprodeck.ts     # YGOPRODeck (Yu-Gi-Oh)
    │   │   ├── optcg.ts          # OPTCG (One Piece)
    │   │   ├── lorcana.ts        # lorcana-api.com
    │   │   └── digimon.ts        # digimoncard.io
    │   ├── intelligence/         # 3 arquivos — análise financeira
    │   │   ├── projections.ts    # costPerDay, projectMonthClose, yoyCompare
    │   │   ├── deviationRules.ts # 3 alertas de desvio
    │   │   └── monthlyDigest.ts  # Gerador de resumo mensal
    │   └── export/               # 2 arquivos — PDF + Excel
    │       ├── financialPdf.ts   # jsPDF + autotable
    │       └── financialExcel.ts # XLSX 3-sheet
    │
    ├── styles/
    │   └── globals.css           # 369 linhas — design tokens + dark mode
    │
    └── types/
        └── heic-convert.d.ts     # Type declaration pro heic-convert

```

---

## Funcionalidades Implementadas

### 1. Multi-propriedade
- 3 propriedades mock: **Residência Principal (São Paulo)**, **Casa de Praia (Rio de Janeiro)**, **Fazenda do Campo (Serra, SP)**
- Trocar propriedade no sidebar muda todos os dados instantaneamente
- Cada propriedade tem seus próprios staff, checklists, despesas, eventos

### 2. 3 Perfis de Usuário
- **Morador (Owner):** Dashboard executivo, aprovar compras, ver status da casa, cards, wellness
- **Governanta (Manager):** Dashboard operacional completo, 20 módulos
- **Staff:** Dashboard pessoal, tarefas do dia, chamados

### 3. Módulo Financeiro (OPEX/CAPEX)
- Separação Operação (OPEX) vs Investimentos (CAPEX)
- 7 abas: Visão Geral, Despesas, Investimentos, Inteligência, Anual, Aprovações, Scanner
- Projetos CAPEX com business case, fotos, despesas vinculadas
- Modal de aprovação rico (fotos, payback, economia projetada, 3 ações: aprovar/recusar/pedir info)
- Alertas de desvio (3 regras automáticas: categoria estourada, fornecedor acima do histórico, utilities spike)
- Projeção de fechamento do mês (extrapolação linear a partir do dia 10)
- Custo por dia ocupado vs vazio (fixo/variável split)
- Anatomia do mês (PieChart drill-down por categoria)
- Matriz 12×9 (meses × categorias) com heatmap de % execução
- Gráfico waterfall de composição anual
- Export PDF executivo (jsPDF + autotable) + Excel detalhado (XLSX, 3 sheets)
- Resumo executivo mensal com 3 destaques automáticos (maior economia, maior estouro, CAPEX concluído)
- Tag "Despesa de hóspede" vinculada a occupancy_log

### 4. OCR com Claude Vision
- **Nota fiscal:** foto, HEIC ou PDF (NF-e) → Claude Haiku 4.5 extrai CNPJ, valor, data, forma de pagamento, itens
- **Trading cards:** foto → Claude identifica jogo (10 TCGs) + nome → busca API do jogo
- Suporta: JPEG, PNG, WebP, GIF, HEIC (via server-side heic-convert + sharp), PDF (via document type)
- API Route: `POST /api/ocr` aceita JSON (base64 comprimido) ou FormData (binary pra HEIC grande)
- Prompt caching no system prompt pra reduzir custo (~R$0.01-0.02 por foto)
- Compressão client-side via canvas (1600px max), fallback server-side via sharp

### 5. Trading Cards (10 jogos)
- **Com API + pricing:** Pokémon (pokemontcg.io), Magic (Scryfall), Yu-Gi-Oh (YGOPRODeck)
- **Com API sem pricing:** One Piece (OPTCG), Lorcana (lorcana-api), Digimon (digimoncard.io)
- **OCR-only (formulário manual):** Gundam, Star Wars Unlimited, LoL Riftbound, Dragon Ball Super
- Dashboard: valor total, lucro, gráficos por jogo/raridade, top 5, filtros por 10 jogos
- Scanner: câmera ou upload → Claude identifica → busca API → review → salvar
- Busca manual inteligente: "Todos os jogos" busca 6 APIs em paralelo, Pokémon com wildcard fuzzy
- Badge colorida do jogo nos resultados (Pokémon amarelo, Magic roxo, etc.)
- ManualCardForm pra jogos sem API (pré-preenchido do OCR)

### 6. Módulo Wellness (Technogym)
- **Morador:** `/owner/wellness` — dashboard fitness pessoal
  - 4 metric cards (treinos/semana, calorias, MOVEs, duração)
  - Meta semanal editável (3-7x) com ring de progresso + badge de streak
  - 7 day dots (Seg-Dom) com ✓ pra dias treinados
  - Tendência de frequência semanal (LineChart 8 semanas)
  - Sessões expandíveis com breakdown completo: barras de duração por exercício (azul=cardio, verde=musculação), peso em destaque, séries×reps, equipamento badge, distância pra cardio
- **Governanta:** `/manager/wellness` — 3 abas
  - Automações: 5 regras com toggle (pós-treino, nutrição pesada, limpeza por equipamento, protocolo hóspede, ociosidade)
  - Log de automações: cronológico com badges de tipo
  - Equipamentos: 10 máquinas Technogym com horas de uso, barra de progresso, status de manutenção
- **Staff:** tarefas da academia aparecem como tarefas normais (silent value)
- Mock data: 20+ sessões (Rafael 6x/sem, Clara 4x/sem), 10 equipamentos, 5 automações, 10 logs
- **Futuro:** integração real via endpoints internos mywellness.com (email/senha) ou Open Platform (OAuth2)

### 7. i18n (3 idiomas)
- ~979 chaves em paridade PT-BR / EN / ES
- Hook `useTheme().t('key')` em todas as páginas
- Datas locale-aware via `useLocalizedFormatters` (date-fns ptBR/enUS/es)
- `toLocaleDate()` pra formatação de datas nativas
- Seletor de idioma no sidebar footer (PT/EN/ES dropdown)

### 8. Dark Mode
- Toggle sol/lua no sidebar footer
- Overrides CSS em `.dark` selector (globals.css)
- Tinted backgrounds (amber/red/green/blue 50-100) com rgba translúcido
- Gráficos Recharts via `useChartColors()` (theme-aware: grid, axes, tooltips)
- Persistido em localStorage

### 9. Checklists + Avaliação
- Templates com itens, fotos de referência, recorrência (diário/semanal/mensal/evento/manual)
- Execução por staff com foto, prazo, progresso
- Avaliação por governanta: estrelas 1-5, aprovar/reprovar foto, observações
- Avaliação geral + resumo (itens avaliados, fotos aprovadas)
- Itens ad-hoc adicionáveis durante execução

### 10. Manutenção
- Chamados com foto, prioridade (low/medium/high/urgent), fornecedor
- Manutenção preventiva com frequência em dias e próximo vencimento
- Staff abre chamados pelo app (com foto obrigatória)
- Detalhe do chamado com timeline e fornecedor atribuído

### 11. Demais Módulos
- **Estoque:** níveis críticos, vincular a lista de compras, categorias (food/beverage/cleaning/amenities/pool/garden)
- **Cardápio:** planejamento de refeições por tipo (café/almoço/lanche/jantar), cozinha, equipe
- **Compras:** lista por loja, status comprado/pendente, estimativa total, pagamento
- **Encomendas:** rastreio, status (ordered/shipped/in_transit/delivered), notificar morador, categorias
- **Fornecedores:** contato, tipo de serviço, rating, histórico de gastos
- **Equipe:** plantão/folga, performance com scoring 0-100, ranking, sugestões automáticas (recompensa/treinamento/advertência)
- **Preferências dos moradores:** alimentação (restrições, favoritos), ambiente (temperatura, fragrância), quarto, rotina, protocolo de chegada
- **Hóspedes:** tipo (visitante/família/profissional/evento), restrições alimentares, checklist automático
- **Protocolos:** manual da casa editável com etapas, fotos, etapas críticas, roles vinculados
- **Documentos:** upload com categorias (contratos/seguros/fiscal/etc.), validade, acesso por nível
- **Agenda:** eventos com tipo (refeição/chegada/saída/manutenção/wellness/visita/evento), impacto operacional
- **Semáforo de prontidão:** green/yellow/red por área da casa, tarefas vinculadas

---

## Integrações Externas

| Serviço | Tipo | Auth | Uso |
|---|---|---|---|
| **Anthropic Claude API** | REST API | `ANTHROPIC_API_KEY` env var | OCR de notas fiscais e cards via Claude Haiku 4.5 |
| **Pokemon TCG API** | REST API | Sem auth (rate limited) | Busca cards Pokémon + preços Cardmarket/TCGPlayer |
| **Scryfall** | REST API | Sem auth (User-Agent required) | Busca cards Magic + preços TCGPlayer/Cardmarket |
| **YGOPRODeck** | REST API | Sem auth (20 req/s) | Busca cards Yu-Gi-Oh + preços |
| **OPTCG API** | REST API | Sem auth | Busca cards One Piece |
| **Lorcana API** | REST API | Sem auth | Busca cards Disney Lorcana |
| **DigimonCard.io** | REST API | Sem auth (15 req/10s) | Busca cards Digimon |
| **Technogym Mywellness** | REST API | Email/senha (futuro: OAuth2) | Dados de treino (atualmente mock) |
| **Vercel** | Hosting | CLI cached auth (SSH) | Deploy via `npx vercel --prod` |

---

## Deploy

**Método:** `npx vercel --prod --yes` (CLI) ou push para `main` (auto-deploy).
**Env vars no Vercel:** ver `.env.local.example` e `admin/.env.example` para
a lista completa. Mínimo obrigatório em prod: `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
`ANTHROPIC_API_KEY` (main), `INTERNAL_EVENT_KEY` (admin).

### Como deployar
```bash
npx vercel --prod --yes   # main app
cd admin && npx vercel --prod --yes   # admin app
```

### Git config
Configure `user.email` e `user.name` no seu clone e aponte o `remote`
para seu próprio repositório GitHub (veja `HANDOFF.md`).

---

## O que FALTA fazer (backlog)

### Prioridade Alta
| Item | Descrição | Esforço |
|---|---|---|
| **Supabase** | Criar projeto, rodar migrations 001-004, migrar DataContext de mock pra queries reais | 2-3 semanas |
| **Auth real** | Magic link ou email+senha via Supabase Auth, middleware Next.js, RLS por role | 1 semana |
| **Technogym real** | Conectar com endpoints internos mywellness.com (email/senha) + pedir acesso Open Platform | 2-3 dias + espera |

### Prioridade Média
| Item | Descrição | Esforço |
|---|---|---|
| **Automation engine** | processWorkoutCompleted() — dispara tarefas reais no DataContext quando treino encerra | 2 dias |
| **Wellness→módulos** | Conexões silenciosas: treinos→agenda, máquinas→manutenção, custo→financeiro, consumo→estoque | 2-3 dias |
| **Vercel Cron** | Resumo executivo mensal automático (dia 1, 9h) | 1 dia |
| **Email/Push** | Notificações via Resend + service worker | 2-3 dias |
| **WhatsApp** | Notificação transacional via Business API | 3-5 dias |
| **Storage** | Supabase Storage pra fotos/docs (substituir URLs Unsplash) | 2 dias |
| **Migration 005** | wellness_sessions, wellness_exercises, gym_equipment, wellness_automations SQL | 0.5 dia |

### Prioridade Baixa
| Item | Descrição | Esforço |
|---|---|---|
| **Testes** | Jest/Vitest + React Testing Library | Contínuo |
| **PWA** | Manifest + service worker pra usar como app no celular | 1 dia |
| **Open Banking** | Fora de escopo atual, mas arquitetura suporta futuro | — |

---

## Números do Projeto

| Métrica | Valor |
|---|---|
| Arquivos fonte (.ts/.tsx) | 96 |
| Linhas de código | 18,734 |
| Páginas | 37 |
| Componentes | 22 |
| Contexts | 5 |
| Chaves i18n (por idioma) | 979 |
| APIs externas integradas | 8 |
| Commits | 28 |
| CSS (globals.css) | 369 linhas |
| SQL migrations preparadas | 4 |
| Dependências npm | 35+ |

---

## Como rodar localmente

```bash
# 1. Clonar seu fork
git clone <your-repo-url>
cd casa-coach

# 2. Instalar dependências
npm install

# 3. Configurar env
cp .env.local.example .env.local
# Editar .env.local com a ANTHROPIC_API_KEY

# 4. Rodar
npm run dev
# Abre http://localhost:3000

# 5. Build de verificação
npm run build
```

---

## Convenções de código (CLAUDE.md)

- Páginas: `src/app/(app)/[role]/[feature]/page.tsx`
- Componentes: PascalCase (`SemaphoreCard.tsx`)
- Dados: kebab-case (`mock-data.ts`)
- Hooks: `useData()`, `useTheme().t('key')`, `useProperty()`, `useAuth()`
- Ícones: Lucide, `strokeWidth={1.5}`, `size={14-20}`
- Cards: `className="card-luxury"`
- Cores: `charcoal-*`, `sand-*`, `sage-*`, `warm-*`
- Dark mode: `.dark` selector em globals.css
- Sem emojis na UI — usar ícones Lucide
- `formatCurrency()` pra todos os valores em R$
- `useLocalizedFormatters()` pra datas locale-aware
- `useChartColors()` pra gráficos Recharts theme-aware
