import type { Config } from 'tailwindcss'

// ═══════════════════════════════════════════════════════════════════════
// DOMUS — Tailwind config
//
// Brand Book v1.0 · Abril 2026. Paleta bone/ink/sage/clay, Fraunces +
// Inter + IBM Plex Mono. Valores HEX seguem o brand book ao pé da letra
// (§9.1). Semantic aliases `cc-*` preservados por compatibilidade com
// ~200 call-sites antigos; os novos usos preferem os tokens `domus-*`
// (surface / brand / action / alert-critical).
//
// Regra 95/5: bone domina 95% do plano; clay reservado pra ação real.
//
// Source of truth: DOMUS Brand Book v1.0 §3 / §4 / §9.
// ═══════════════════════════════════════════════════════════════════════

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      // ─── Typography ──────────────────────────────────────────────────
      // Fraunces (display, variable opsz 9→144) · Inter (UI, body) ·
      // IBM Plex Mono (dados, carimbos). Mais famílias = desperdício.
      fontFamily: {
        display: ['Fraunces', 'ui-serif', 'Georgia', 'serif'],
        sans: ['Inter', 'ui-sans-serif', '-apple-system', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],

        // Legacy alias: font-serif → Fraunces.
        serif: ['Fraunces', 'ui-serif', 'Georgia', 'serif'],
      },

      fontSize: {
        // DOMUS scale (§4.1) — seis tamanhos, nenhum extra.
        'domus-kicker':     ['11px', { lineHeight: '14px', letterSpacing: '0.14em', fontWeight: '500' }],
        'domus-mono-s':     ['12px', { lineHeight: '18px', letterSpacing: '0.04em' }],
        'domus-body':       ['15px', { lineHeight: '1.55' }],
        'domus-body-l':     ['18px', { lineHeight: '1.5' }],
        'domus-display-m':  ['28px', { lineHeight: '1.05', letterSpacing: '-0.015em' }],
        'domus-display-l':  ['40px', { lineHeight: '1.02', letterSpacing: '-0.015em' }],
        'domus-display-xl': ['56px', { lineHeight: '1', letterSpacing: '-0.02em' }],
        // Legacy cc-* (mantidos para callers existentes; mapeiam 1:1)
        'cc-kicker': ['10px', { lineHeight: '14px', letterSpacing: '0.22em', fontWeight: '500' }],
        'cc-caption': ['12px', { lineHeight: '18px' }],
        'cc-body': ['14px', { lineHeight: '22px' }],
        'cc-body-lg': ['16px', { lineHeight: '24px' }],
        'cc-display-sm': ['26px', { lineHeight: '32px', letterSpacing: '-0.015em' }],
        'cc-display-md': ['40px', { lineHeight: '44px', letterSpacing: '-0.015em' }],
        'cc-display-lg': ['64px', { lineHeight: '62px', letterSpacing: '-0.015em' }],
        'cc-display-xl': ['96px', { lineHeight: '92px', letterSpacing: '-0.02em' }],
      },

      letterSpacing: {
        'display': '-0.015em',
        'wordmark': '-0.025em',
        'kicker': '0.14em',
      },

      lineHeight: {
        'display': '1.02',
      },

      // ─── Color ───────────────────────────────────────────────────────
      // DOMUS §3 — valores EXATOS do brand book. Bone 50-500, Ink 300-800,
      // Sage 100-700, Clay 200-600. Alert-critical usado com parcimônia.
      colors: {
        // Bone — papel, repouso, fundo (neutro quente)
        bone: {
          50:  '#FBF9F5',
          100: '#F5F1E9',
          200: '#ECE5D7',
          300: '#D9CEB8',
          400: '#B9AA8C',
          500: '#8F8268',
        },
        // Ink — texto, estrutura, modo escuro (preto quente, nunca #000)
        ink: {
          // 50/100/200 retidos só para callers antigos (map para sage-100/bone-300/bone-400)
          50:  '#F6F6F4',
          100: '#E6E5E0',
          200: '#BFBEB6',
          300: '#6E6A5E',   // DOMUS exato
          400: '#4E4A3F',   // DOMUS exato
          500: '#33302A',   // DOMUS exato (era #2A2A25)
          600: '#25231F',   // DOMUS exato (era #1A1A16)
          700: '#1C1C17',   // DOMUS exato (era #0F0F0C) — ink-primary
          800: '#121210',   // DOMUS exato (dark mode)
        },
        // Sage — marca institucional, accent primário (§3.3)
        sage: {
          50:  '#EEF1EC',   // soft (não-oficial, mantido p/ status-ready-soft)
          100: '#E8EBE2',   // DOMUS exato
          200: '#C9D0BD',   // DOMUS exato
          300: '#A3AE90',   // DOMUS exato
          400: '#6D7B5A',   // DOMUS exato
          500: '#3E5435',   // DOMUS oficial — selo
          600: '#2F4128',   // DOMUS exato
          700: '#24321E',   // DOMUS exato
        },
        // Clay — ação (aprovar, confirmar, alerta elegante). ≤ 5% da tela.
        clay: {
          50:  '#FAF0E9',   // soft (usado em status-soft; não-oficial DOMUS)
          100: '#F7E4D3',   // soft extra
          200: '#F0D8C6',   // DOMUS exato
          300: '#E0B494',   // DOMUS exato
          400: '#CC8B62',   // DOMUS oficial — CTA primário
          500: '#A96E49',   // DOMUS exato (hover)
          600: '#855637',   // DOMUS exato
        },
        // Alert — crítico soft (§3.6)
        alert: {
          soft: '#C17C74',
        },

        // ─── Möbius brand (módulo Mobius dentro do Domus) ───────────────
        // Fita de Möbius · superfície contínua · "uma só fita". Brandbook
        // v2.0 · 01.2026. Petróleo profundo (70% das superfícies), Marfim
        // antigo (texto/inverso), Ember (acento, parcimônia · NUNCA bg ou
        // gradiente), Soot (variação técnica, bordas).
        mob: {
          petroleo: '#0E2A33',
          marfim:   '#EDE4D3',
          ember:    '#D9621C',
          soot:     '#163741',
          // Variações operacionais derivadas (sempre coerentes com a paleta)
          'petroleo-soft': '#1A3641', // levemente mais clara, hover de superfície
          'marfim-muted':  '#C7BEA8', // marfim 70% — texto secundário em petróleo
          'marfim-soft':   '#9A917D', // marfim 50% — text muted em petróleo
        },

        // ─── Semantic tokens (DOMUS) ──────────────────────────────────
        // Preferidos em código novo. Sem cc-* prefix.
        domus: {
          surface:         '#FBF9F5', // bone-50
          'surface-raised':'#F5F1E9', // bone-100
          rule:            '#D9CEB8', // bone-300
          'ink-primary':   '#1C1C17', // ink-700
          'ink-secondary': '#4E4A3F', // ink-400
          'ink-muted':     '#6E6A5E', // ink-300
          brand:           '#3E5435', // sage-500
          action:          '#CC8B62', // clay-400
          'action-hover':  '#A96E49', // clay-500
          'alert-critical':'#C17C74', // alert-soft
        },

        // Semantic aliases `cc-*` (legacy — 200+ files). Apontam pros
        // valores DOMUS pra não haver drift visual; remover em sprint
        // futuro quando todos os call-sites migrarem.
        'cc-surface':    '#FBF9F5',
        'cc-surface-2':  '#F5F1E9',
        'cc-border':     '#D9CEB8',
        'cc-text':       '#1C1C17',
        'cc-text-muted': '#6E6A5E',
        'cc-action':     '#3E5435',
        'cc-attention':  '#CC8B62',
        'cc-alert':      '#C17C74',
        'cc-passive':    '#A3AE90',

        // Status tokens — texto/border/soft puxam da paleta DOMUS.
        // Dots mantêm cores universais (traffic-light) pra afordância
        // imediata, mas são usados SÓ como dots pequenos, não como fundo.
        status: {
          // Ready / success — sage
          'ready':        '#3E5435', // sage-500
          'ready-soft':   '#E8EBE2', // sage-100 (DOMUS exato)
          'ready-text':   '#24321E', // sage-700
          'ready-border': '#C9D0BD', // sage-200
          'ready-dot':    '#22C55E',

          // Attention — clay (pending approval, "in progress")
          'attention':        '#CC8B62', // clay-400
          'attention-soft':   '#F0D8C6', // clay-200 (DOMUS exato)
          'attention-text':   '#855637', // clay-600
          'attention-border': '#E0B494', // clay-300
          'attention-dot':    '#EAB308',

          // Alert — alert-soft do brand book (§3.6)
          'alert':        '#C17C74', // alert-soft
          'alert-soft':   '#F0D8C6', // clay-200 (soft neutro)
          'alert-text':   '#855637', // clay-600
          'alert-border': '#C17C74',
          'alert-dot':    '#EF4444',

          // Progress — sage-lighter
          'progress':        '#6D7B5A', // sage-400
          'progress-soft':   '#E8EBE2', // sage-100
          'progress-text':   '#3E5435', // sage-500
          'progress-border': '#C9D0BD', // sage-200
          'progress-dot':    '#A3AE90',

          // Legacy flat (usados em dots isolados)
          green: '#22C55E',
          yellow: '#EAB308',
          red: '#EF4444',
        },

        surface: {
          // Legacy — points at bone-50 now so cross-references line up.
          DEFAULT: '#FBF9F5',
        },

        // ─── LEGACY (being phased out in sprint 2 codemod) ────────────
        // Keep these to avoid breaking ~69 files until the codemod runs.
        // Remove in sprint 3 end.
        sand: {
          50: '#FAF8F5',
          100: '#F3EFE8',
          200: '#E8E0D4',
          300: '#D4C8B8',
          400: '#B8A68E',
          500: '#9C8A72',
        },
        charcoal: {
          50: '#F7F7F8',
          100: '#EDEDEF',
          200: '#D5D5D9',
          300: '#A9A9B0',
          400: '#6B7280',
          500: '#4A4A54',
          600: '#2D2D34',
          700: '#1B2A3D',
          800: '#111A28',
        },
        warm: {
          400: '#C9956B',
          500: '#B07D55',
        },
      },

      // ─── Shadow ──────────────────────────────────────────────────────
      boxShadow: {
        'cc-xs': '0 1px 2px rgba(42,42,37,0.04)',
        'cc-sm': '0 1px 3px rgba(42,42,37,0.06), 0 1px 2px rgba(42,42,37,0.04)',
        'cc-md': '0 4px 6px rgba(42,42,37,0.06), 0 2px 4px rgba(42,42,37,0.04)',
        'cc-lg': '0 10px 15px rgba(42,42,37,0.08), 0 4px 6px rgba(42,42,37,0.04)',

        // Legacy aliases — map luxury-* to cc-* so existing callers look right
        'luxury': '0 1px 3px rgba(42,42,37,0.06), 0 1px 2px rgba(42,42,37,0.04)',
        'luxury-md': '0 4px 6px rgba(42,42,37,0.06), 0 2px 4px rgba(42,42,37,0.04)',
        'luxury-lg': '0 10px 15px rgba(42,42,37,0.08), 0 4px 6px rgba(42,42,37,0.04)',
      },

      // ─── Motion (DOMUS §6) ───────────────────────────────────────────
      // 200-300ms, sem bounce. cubic-bezier(.2,.7,.2,1) é a easing oficial.
      transitionTimingFunction: {
        'domus': 'cubic-bezier(.2,.7,.2,1)',
        'cc-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'cc-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)',
      },
      transitionDuration: {
        'domus-fast': '200ms',   // entrada, cross-fade
        'domus-base': '260ms',   // navegação, estado
        'domus-slow': '280ms',   // toast
        'cc-fast': '120ms',
        'cc-base': '200ms',
        'cc-slow': '320ms',
      },

      // ─── Radius ──────────────────────────────────────────────────────
      // §9.2: controles (botões, pills) = 999px; cards = 14px.
      borderRadius: {
        'domus-control': '999px',
        'domus-card': '14px',
        'cc-sm': '8px',
        'cc-md': '12px',
        'cc-lg': '14px',
        'cc-xl': '16px',
      },

      animation: {
        'fade-in': 'fadeIn 0.3s ease-out',
        'slide-up': 'slideUp 0.3s ease-out',
        'pulse-gentle': 'pulseGentle 2s ease-in-out infinite',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        pulseGentle: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.6' },
        },
      },
    },
  },
  plugins: [],
}
export default config
