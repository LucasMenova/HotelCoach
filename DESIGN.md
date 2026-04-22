# Casa Coach — Design System & Brand Identity

> Documento de referência para toda a estética, branding e decisões visuais do Casa Coach.
> Atualizado: 2026-04-17. Baseado em benchmark com Nines Living, Four Seasons App, Aman, J.P. Morgan Private, Luxury Presence.

---

## 1. Posicionamento de Marca

### O que é o Casa Coach
O **gerente particular da sua residência** — uma plataforma que faz a complexidade de operar casas de luxo desaparecer. Não é um app de produtividade. É o parceiro discreto que mantém tudo funcionando silenciosamente.

### Para quem é
**Moradores UHNW**: empresários, investidores, celebridades que têm múltiplas propriedades, equipe de staff (5-20 pessoas), orçamento operacional de R$30-60k/mês, e zero tempo pra microgerenciar a casa.

### Personalidade da marca

| Atributo | Casa Coach é... | Casa Coach NÃO é... |
|---|---|---|
| **Tom** | Discreto, confiante, competente | Hype, urgente, vendedor |
| **Expertise** | Especialista que entende complexidade | Genérico que serve pra qualquer casa |
| **Relação** | Parceiro de confiança (como um mordomo digital) | Software corporativo |
| **Luxo** | "Silent luxury" — elegância que não grita | Ostentação, dourado, excesso |
| **Tecnologia** | Inteligência que simplifica | Complexidade que impressiona |

### Tagline
**"A residência sob controle."**

Alternativas:
- "Gestão residencial de excelência."
- "Sua casa. Sempre pronta."

### Tone of Voice

**Regra de ouro:** Escreva como um estate manager experiente que fala com o morador — direto, respeitoso, sem jargão técnico, sem exclamações.

| Contexto | Tom | Exemplo |
|---|---|---|
| **Títulos** | Conciso, sereno | "Visão Financeira" (não "Seu Dashboard Financeiro Completo!") |
| **Sucesso** | Sóbrio, confirmatório | "Despesa registrada." (não "Parabéns! Despesa salva com sucesso! 🎉") |
| **Erro** | Claro, solícito | "Não foi possível salvar. Verifique a conexão." (não "Ops! Algo deu errado.") |
| **Vazio** | Orientador, calmo | "Nenhum chamado em aberto." (não "Que ótimo! Zero problemas!") |
| **CTAs** | Verbo + objeto | "Registrar despesa", "Aprovar orçamento" (não "Enviar", "OK") |
| **Números** | Sempre formatados | "R$ 38.450,00" com `formatCurrency()` (não "38450") |

**Proibido no UX copy:**
- Exclamações (!) em textos operacionais
- Emojis na UI (usar ícones Lucide)
- "Ops", "Opa", "Algo deu errado"
- Linguagem de startup ("Revolucione", "Incrível", "Amazing")
- Diminutivos ("Salvinha", "Rapidinho")

---

## 2. Paleta de Cores

### Filosofia
Inspirada em interiores de residências de luxo: **tons de terra** (sand, stone), **verde discreto** (sage, eucalipto), **profundidade** (charcoal, quase-preto). Nenhuma cor grita — todas convivem em harmonia silenciosa.

### Tokens Semânticos

```
┌─────────────────────────────────────────────────────────────┐
│  CORES PRIMÁRIAS                                            │
│                                                             │
│  Sage (accent principal)                                    │
│  ██ sage-600  #2D5C52   CTAs, links ativos, seleção        │
│  ██ sage-500  #3D7C6F   Botões primários, badges ativos    │
│  ██ sage-400  #6B8F73   Hover states, barras de progresso   │
│  ██ sage-300  #93B09A   Gráficos secundários               │
│  ██ sage-200  #C1D1C5   Backgrounds ativos                 │
│  ██ sage-100  #E0E8E2   Tinted backgrounds                 │
│  ██ sage-50   #F2F5F3   Surface sutil                      │
│                                                             │
│  Sand (neutral warm)                                        │
│  ██ sand-500  #9C8A72   Texto terciário, captions          │
│  ██ sand-400  #B8A68E   Bordas secundárias                 │
│  ██ sand-300  #D4C8B8   Separadores                        │
│  ██ sand-200  #E8E0D4   Bordas primárias, cards            │
│  ██ sand-100  #F3EFE8   Backgrounds de input, tags         │
│  ██ sand-50   #FAF8F5   Background alternativo             │
│                                                             │
│  Charcoal (texto e profundidade)                            │
│  ██ charcoal-700  #1B2A3D   Sidebar, texto principal       │
│  ██ charcoal-600  #2D2D34   Headings secundários           │
│  ██ charcoal-500  #4A4A54   Corpo de texto                 │
│  ██ charcoal-400  #6B7280   Texto secundário               │
│  ██ charcoal-300  #A9A9B0   Texto terciário, placeholders  │
│  ██ charcoal-200  #D5D5D9   Bordas disabled                │
│  ██ charcoal-100  #EDEDEF   Backgrounds disabled           │
│  ██ charcoal-50   #F7F7F8   Hover sutil                   │
│                                                             │
│  CORES DE STATUS                                            │
│  ██ status-green   #22C55E   OK, concluído, ativo          │
│  ██ status-yellow  #EAB308   Atenção, em andamento         │
│  ██ status-red     #EF4444   Urgente, erro, atrasado       │
│                                                             │
│  Warm (accent secundário)                                   │
│  ██ warm-500  #B07D55   Destaques discretos               │
│  ██ warm-400  #C9956B   Badges de aprovação pendente       │
│                                                             │
│  BACKGROUNDS                                                │
│  ██ bg-primary   #FAFAF8   Fundo principal da app          │
│  ██ bg-card      #FFFFFF   Cards e superfícies             │
│  ██ bg-sidebar   #1B2A3D   Sidebar (charcoal-700)         │
│  ██ bg-dark      #0F1419   Dark mode background           │
└─────────────────────────────────────────────────────────────┘
```

### Regras de Cor

1. **Fundo principal**: sempre `#FAFAF8` (não branco puro — muito frio pra luxo)
2. **Cards**: branco com borda `sand-200` e sombra sutil (`shadow-luxury`)
3. **Sage-500 é pra ações**: botões primários, links, seleções. Nunca como background grande.
4. **Status colors** são usadas com parcimônia: sempre acompanhadas de texto/ícone (nunca cor sozinha).
5. **Dark mode**: backgrounds `#0F1419` / `#1A2332`, cards `#1A2332`, texto `#E5E7EB`. Status colors ficam com opacity reduzida (`rgba`).

### O que NÃO usar

- Azul corporativo (#0066FF etc.) — parece SaaS genérico
- Dourado (#FFD700) — ostentação
- Gradientes fortes — barulho visual
- Preto puro (#000000) — muito duro
- Branco puro (#FFFFFF) como background — muito clínico (usar #FAFAF8)

---

## 3. Tipografia

### Sistema Tipográfico

```
HEADINGS — Playfair Display
─────────────────────────────────
Usada para: títulos de página, números grandes (valores financeiros),
nomes de propriedade, hero metrics

Pesos: 400 (Regular), 500 (Medium), 600 (SemiBold)
Nunca: bold demais (700+) — perde elegância

Exemplos:
  "Visão Financeira"          → Playfair 500, 24px
  "R$ 38.450"                 → Playfair 400, 36px
  "Residência Principal"      → Playfair 500, 20px


CORPO — Inter
─────────────────────────────────
Usada para: texto corrido, labels, buttons, menus, dados

Pesos: 300 (Light, tabelas), 400 (Regular), 500 (Medium, labels),
       600 (SemiBold, emphasis)

Exemplos:
  Parágrafo               → Inter 400, 14px, line-height 1.6
  Label                   → Inter 500, 12px, uppercase, tracking-wide
  Botão                   → Inter 500, 14px
  Caption/meta            → Inter 400, 12px, charcoal-400
  Badge                   → Inter 500, 10px


ESCALA TIPOGRÁFICA
─────────────────────────────────
  10px  — Badge, micro-label
  11px  — Caption, meta info
  12px  — Label, secondary text
  14px  — Corpo, botões, inputs
  16px  — Corpo destacado
  18px  — Sub-heading
  20px  — Card title
  24px  — Page heading
  32px  — Hero number (Playfair)
  36px  — Dashboard metric (Playfair)
```

### Por que Playfair + Inter

| Critério | Playfair Display | Inter |
|---|---|---|
| Personalidade | Clássico, editorial, autoridade | Moderno, neutro, confiável |
| Uso | Momentos de impacto (títulos, valores) | Funcionalidade (leitura, navegação) |
| Sensação | "Isto é importante" | "Isto é claro" |
| Contraste | Serif com variação de espessura | Sans-serif geométrica |

O **contraste serif + sans** cria hierarquia visual natural: o olho sabe que Playfair = destaque e Inter = informação.

---

## 4. Componentes Visuais

### Card (`.card-luxury`)

```css
background: white;
border-radius: 12px;
border: 1px solid var(--sand-200);
box-shadow: 0 1px 3px rgba(0,0,0,0.04);
transition: box-shadow 0.2s ease;
```

Hover: `box-shadow: 0 4px 6px rgba(0,0,0,0.06);`

**Regra:** Todo conteúdo agrupado vive dentro de um card. Não existem "seções flutuantes" sem container.

### Status Dots

```
● verde  (#22C55E) — Pronto, ok, ativo
● amarelo (#EAB308) — Atenção, em andamento
● vermelho (#EF4444) — Urgente, atrasado, erro
```

Sempre acompanhados de texto. O dot vermelho pulsa suavemente (`animation: pulseRed 2s ease-in-out infinite`).

### Botões

| Tipo | Aparência | Uso |
|---|---|---|
| **Primário** | `bg-sage-500 text-white` rounded-xl | Ação principal (1 por tela) |
| **Secundário** | `border border-sand-200 text-charcoal-600` | Ações secundárias |
| **Destructive** | `border border-red-200 text-red-600` | Recusar, deletar |
| **Ghost** | `text-charcoal-400 hover:text-charcoal-600` | Ações terciárias |

**Regra:** Máximo 1 botão primário por tela/seção. Demais são secundários ou ghost.

### Ícones (Lucide React)

- `strokeWidth={1.5}` — padrão em toda a app
- `size={14-20}` — nunca maior que 20 em contexto operacional
- Nunca usar emojis como ícones na UI
- Cor: herda do texto pai ou usa classe específica

### Sombras

```
shadow-luxury:     0 1px 3px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.04)
shadow-luxury-md:  0 4px 6px rgba(0,0,0,0.06), 0 2px 4px rgba(0,0,0,0.06)
shadow-luxury-lg:  0 10px 15px rgba(0,0,0,0.08), 0 4px 6px rgba(0,0,0,0.04)
```

Sombras são sempre sutis. Se a sombra chama atenção, está errada.

---

## 5. Layout & Espaçamento

### Grid System

```
Sidebar:     w-64 (256px) — fixo, charcoal-700
Content:     flex-1, max-w-5xl, mx-auto
Padding:     px-4 md:px-8, py-6
Card gaps:   gap-3 (12px) a gap-6 (24px)
```

### Escala de Espaçamento (4px base)

```
0.5  =  2px   Micro (entre dot e label)
1    =  4px   Tight (entre ícone e texto)
1.5  =  6px   Small (gap em chips/badges)
2    =  8px   Default (gap em inputs)
3    = 12px   Medium (gap entre cards)
4    = 16px   Large (padding de card)
5    = 20px   XL (padding de seção)
6    = 24px   2XL (gap entre seções)
8    = 32px   3XL (margin de página)
```

### Responsivo

| Breakpoint | Uso | Layout |
|---|---|---|
| < 768px | Mobile | Sidebar vira bottom nav, 1 coluna |
| 768-1024px | Tablet | Sidebar colapsável, 2 colunas |
| > 1024px | Desktop | Sidebar fixa, 2-3 colunas |

---

## 6. Animações & Transições

### Princípio
"Fluido, não flashy." Animações existem pra orientar — nunca pra decorar.

| Tipo | Duração | Easing | Exemplo |
|---|---|---|---|
| Hover | 150ms | ease | Card shadow, button color |
| Entrada de página | 300ms | ease-out | `.page-enter` fadeIn + translateY(4px) |
| Sidebar slide | 250ms | ease-out | `.animate-slide-in-left` |
| Toast | 200ms in / 150ms out | ease | React Hot Toast |
| Expand/collapse | 200ms | ease-in-out | Checklist item, session detail |

### O que NÃO animar

- Largura/altura (usar transform)
- Mais de 2 elementos por vez
- Qualquer coisa > 500ms
- Confetti, fireworks, bounce exagerado

---

## 7. Imagens & Fotografia

### Estilo
Fotografia **editorial de arquitetura e lifestyle de alto padrão**:
- Iluminação natural, tons quentes
- Composição limpa, muito espaço negativo
- Perspectiva: angular, não frontal
- Sem pessoas posando — se aparecem, são naturais e discretas

### Fontes
- Unsplash (curadoria manual — buscar "luxury home interior", "modern architecture", "premium lifestyle")
- Propriedades reais dos moradores (quando tiver fotos)

### Formato
- WebP/AVIF com fallback JPEG
- Thumbnails: 400px max width
- Hero images: 1200px max width
- Sempre com `aspect-ratio` definido (previne layout shift)

---

## 8. Dark Mode

### Filosofia
Dark mode não é "inverter cores". É criar uma **versão noturna** que mantém a mesma hierarquia e personalidade.

| Elemento | Light | Dark |
|---|---|---|
| Background | `#FAFAF8` | `#0F1419` |
| Card | `#FFFFFF` / sand-200 border | `#1A2332` / `#2A3544` border |
| Texto primário | charcoal-700 | `#E5E7EB` |
| Texto secundário | charcoal-400 | `#6B7280` |
| Sage accent | sage-500 | sage-500 (mantém) |
| Status tints (bg) | `bg-amber-50` | `rgba(245,158,11,0.1)` |
| Input | white / sand-200 | `#1A2332` / `#2A3544` |

### Regra
Toda cor de status (amber, red, green, blue) em background usa `rgba` com 10-18% de opacity no dark mode. Texto dessas cores fica 1-2 shades mais claro (700→400 equivalent).

---

## 9. UX Patterns Específicos do Casa Coach

### Vocabulário por Perfil

| Conceito | Morador vê | Governanta vê |
|---|---|---|
| OPEX | "Operação" | "OPEX" |
| CAPEX | "Investimentos" | "CAPEX" |
| Staff | (não vê módulo) | "Equipe" |
| Semáforo | "Status da Casa" | "Prontidão" |
| Wellness | "Meu Wellness" | "Academia" |

### Progressive Disclosure

1. **Nível 1 (sempre visível):** card com título + 1 métrica principal
2. **Nível 2 (on tap/click):** detalhes expandidos dentro do card
3. **Nível 3 (nova página):** visão completa com gráficos e histórico

Nunca mostrar tudo de uma vez. Usar tabs, expand, e drill-down pra dosagem.

### Empty States

Todo módulo sem dados deve ter:
1. Ícone (Lucide, 28px, charcoal-200)
2. Título (serif, charcoal-700)
3. Descrição (sans, charcoal-400)
4. CTA quando aplicável

Exemplo:
```
[Receipt icon, 28px]
Nenhuma despesa registrada.
Adicione a primeira despesa do mês.
[+ Nova Despesa]
```

### Modal Pattern

- **Mobile:** bottom sheet (slide up from bottom, max 90vh)
- **Desktop:** centered, max-w-lg, overlay com backdrop-blur-sm
- Sempre: Escape fecha, click fora fecha, X no header
- Focus trap dentro do modal

---

## 10. Anti-patterns — O que NUNCA fazer

| Anti-pattern | Por que é ruim | O que fazer |
|---|---|---|
| Dourado/gold como accent | Parece cassino, não luxo discreto | Sage green + sand |
| Gradientes vivos | Gritam "startup tech" | Cores sólidas, sombras sutis |
| Muitos badges coloridos | Poluição visual | Máximo 2 badges por item |
| Tabelas densas sem padding | Parece planilha | Cards com espaçamento generoso |
| Loading spinners longos | Quebra a sensação de "tudo funciona" | Skeleton screens, optimistic updates |
| Números sem formatação | "38450" parece dado cru | `R$ 38.450,00` sempre |
| Hover effects chamativos | Distrai da informação | Scale sutil (0.98-1.02), shadow change |
| Fotos stock genéricas | Destrói autenticidade | Fotos de arquitetura curadas |

---

## 11. Referências Visuais (Benchmarks)

| Marca | O que aprender | Evitar |
|---|---|---|
| **Nines Living** | Simplicidade, household-first | UI um pouco seca |
| **Four Seasons App** | Human-first, white-glove digital | Over-photography |
| **Aman Hotels** | Espaço, calma, privacidade | Pode parecer vazio demais |
| **J.P. Morgan Private** | Autoridade sem arrogância | Muito corporate |
| **Apple Fitness+** | Hierarquia de dados, celebration | Colorido demais pro nosso brand |
| **Whoop** | Dados contextuais, métricas comparativas | UI muito técnica/esportiva |
| **Strava** | Gamification elegante, achievements | Social features (não é nosso caso) |

---

## Checklist de Qualidade Visual

Antes de lançar qualquer tela, verificar:

- [ ] Contraste ≥ 4.5:1 para texto (WCAG AA)
- [ ] Máximo 1 CTA primário (sage-500) por seção
- [ ] Números grandes em Playfair Display, body em Inter
- [ ] Cards com `card-luxury` (border, radius, shadow)
- [ ] Espaçamento consistente (escala de 4px)
- [ ] Sem emojis — ícones Lucide com strokeWidth 1.5
- [ ] Status colors com texto/ícone (nunca cor sozinha)
- [ ] Empty states com ícone + título + descrição + CTA
- [ ] Mobile-first (testa em 375px)
- [ ] Dark mode funciona (`.dark` overrides)
- [ ] Formatação: R$ com `formatCurrency()`, datas com `formatDate()`
- [ ] Tom de voz: direto, sem exclamações, sem hype
