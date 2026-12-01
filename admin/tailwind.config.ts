import type { Config } from 'tailwindcss'

// ═══════════════════════════════════════════════════════════════════════
// MOBIUS HOTEL ADMIN — Tailwind config · Design System v3 "Liquid Glass"
//
// Espelha o tailwind.config.ts da raiz (mesmos hex, mesmos nomes). O admin
// é um workspace separado e não importa arquivos de fora, então a paleta
// é duplicada aqui. Se mudar lá, mude aqui.
//
// As famílias mantêm os NOMES legados pra não exigir codemod:
//   bone → Marfim    (papel, superfícies claras)
//   ink  → Petróleo  (texto, estrutura, modo escuro)
//   sage → Verdigris (marca, status "pronto")
//   clay → Ember     (ação, CTA — ≤ 5% da tela)
//   alert-soft → Brick (crítico / destrutivo)
// ═══════════════════════════════════════════════════════════════════════

const marfim = {
  50:  '#F7F2E8',
  100: '#EDE4D3', // Marfim oficial
  200: '#E3D8C3',
  300: '#D2C4A8',
  400: '#AC9E83',
  500: '#7E735F',
}

const petroleo = {
  50:  '#EEF3F4',
  100: '#DAE3E5',
  200: '#A8BABF',
  300: '#5D7479',
  400: '#3E575E',
  500: '#2A444C',
  600: '#163741', // Soot oficial
  700: '#0E2A33', // Petróleo oficial — texto primário
  800: '#071B21',
  900: '#041216',
}

const verdigris = {
  50:  '#E9F1EF',
  100: '#DDEAE7',
  200: '#B7D0CB',
  300: '#86AFA8',
  400: '#4E8580',
  500: '#1F5C5E', // marca / selo
  600: '#17474B',
  700: '#0F3338',
}

const ember = {
  50:  '#FDF1E8',
  100: '#FADFCB',
  200: '#F4C4A2',
  300: '#EA9864',
  400: '#D9621C', // Ember oficial — assinatura
  500: '#BF5216', // CTA (AA com texto claro)
  600: '#963F10',
}

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      // ─── Typography ──────────────────────────────────────────────────
      fontFamily: {
        display: ['Fraunces', 'ui-serif', 'Georgia', 'serif'],
        sans: ['Inter', 'ui-sans-serif', '-apple-system', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        serif: ['Fraunces', 'ui-serif', 'Georgia', 'serif'],
      },

      fontSize: {
        'mh-kicker':     ['11px', { lineHeight: '14px', letterSpacing: '0.16em', fontWeight: '500' }],
        'mh-mono-s':     ['12px', { lineHeight: '18px', letterSpacing: '0.04em' }],
        'mh-body':       ['15px', { lineHeight: '1.55' }],
        'mh-body-l':     ['18px', { lineHeight: '1.5' }],
        'mh-display-m':  ['28px', { lineHeight: '1.05', letterSpacing: '-0.02em' }],
        'mh-display-l':  ['44px', { lineHeight: '1.0', letterSpacing: '-0.025em' }],
        'mh-display-xl': ['64px', { lineHeight: '0.98', letterSpacing: '-0.03em' }],
        // Escala legada (call-sites do admin)
        'cc-kicker':     ['10px', { lineHeight: '14px', letterSpacing: '0.16em', fontWeight: '500' }],
        'cc-caption':    ['12px', { lineHeight: '18px' }],
        'cc-body':       ['14px', { lineHeight: '22px' }],
        'cc-body-lg':    ['16px', { lineHeight: '24px' }],
        'cc-display-sm': ['26px', { lineHeight: '32px', letterSpacing: '-0.015em' }],
        'cc-display-md': ['40px', { lineHeight: '44px', letterSpacing: '-0.02em' }],
        'cc-display-lg': ['64px', { lineHeight: '62px', letterSpacing: '-0.025em' }],
        'cc-display-xl': ['96px', { lineHeight: '92px', letterSpacing: '-0.03em' }],
      },

      letterSpacing: {
        display: '-0.02em',
        wordmark: '-0.01em',
        kicker: '0.16em',
        'cc-kicker': '0.16em',
        'cc-tight': '-0.015em',
        'cc-logo': '-0.01em',
      },

      lineHeight: {
        display: '1.02',
      },

      // ─── Color ───────────────────────────────────────────────────────
      colors: {
        bone: marfim,
        ink: petroleo,
        sage: verdigris,
        clay: ember,
        marfim,
        petroleo,
        verdigris,
        ember,
        alert: {
          soft: '#B23A48',
        },

        mob: {
          petroleo: '#0E2A33',
          marfim:   '#EDE4D3',
          ember:    '#D9621C',
          soot:     '#163741',
          'petroleo-soft': '#1A3641',
          'marfim-muted':  '#C7BEA8',
          'marfim-soft':   '#9A917D',
        },

        // Tokens semânticos (CSS vars que trocam no dark mode)
        mh: {
          canvas:          'var(--color-canvas)',
          surface:         'var(--color-surface)',
          'surface-raised':'var(--color-surface-raised)',
          rule:            'var(--color-rule)',
          'ink-primary':   'var(--color-ink-primary)',
          'ink-secondary': 'var(--color-ink-secondary)',
          'ink-muted':     'var(--color-ink-muted)',
          brand:           'var(--color-brand)',
          action:          'var(--color-action)',
          'action-hover':  'var(--color-action-hover)',
          accent:          'var(--color-accent)',
          'alert-critical':'var(--color-alert-critical)',
        },

        // Aliases planos (nested `cc.*` colide com prefixos border-/text-)
        'cc-surface':    marfim[50],
        'cc-surface-2':  marfim[100],
        'cc-border':     marfim[300],
        'cc-text':       petroleo[700],
        'cc-text-muted': petroleo[300],
        'cc-action':     verdigris[500],
        'cc-attention':  ember[500],
        'cc-alert':      '#B23A48',
        'cc-passive':    verdigris[300],

        status: {
          ready:          verdigris[500],
          'ready-soft':   verdigris[100],
          'ready-text':   verdigris[700],
          'ready-border': verdigris[200],
          'ready-dot':    '#2BB39A',

          attention:          '#B7791F',
          'attention-soft':   '#F6E7C8',
          'attention-text':   '#7A4F12',
          'attention-border': '#E3C27F',
          'attention-dot':    '#E0A526',

          alert:          '#B23A48',
          'alert-soft':   '#F5DADC',
          'alert-text':   '#7F2531',
          'alert-border': '#D98B95',
          'alert-dot':    '#E5484D',

          green:  '#2BB39A',
          yellow: '#E0A526',
          red:    '#E5484D',
        },

        surface: {
          DEFAULT: 'var(--color-surface)',
        },
      },

      // ─── Shadow — profundidade de vidro ──────────────────────────────
      boxShadow: {
        'cc-xs': '0 1px 2px rgba(14,42,51,0.05)',
        'cc-sm': '0 1px 3px rgba(14,42,51,0.07), 0 1px 2px rgba(14,42,51,0.04)',
        'cc-md': '0 8px 24px -8px rgba(14,42,51,0.14), 0 2px 6px rgba(14,42,51,0.05)',
        'cc-lg': '0 24px 48px -16px rgba(14,42,51,0.22), 0 6px 14px rgba(14,42,51,0.06)',
        glass: 'inset 0 1px 0 rgba(255,255,255,0.65), 0 10px 30px -12px rgba(14,42,51,0.22)',
        'glass-lg': 'inset 0 1px 0 rgba(255,255,255,0.7), 0 30px 60px -24px rgba(14,42,51,0.35)',
        ember: '0 10px 30px -10px rgba(217,98,28,0.55)',
      },

      // ─── Motion ──────────────────────────────────────────────────────
      transitionTimingFunction: {
        mh: 'cubic-bezier(.2,.8,.2,1)',
        'mh-spring': 'cubic-bezier(.34,1.56,.64,1)',
        'cc-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'cc-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)',
      },
      transitionDuration: {
        'mh-fast': '180ms',
        'mh-base': '280ms',
        'mh-slow': '520ms',
        'cc-fast': '140ms',
        'cc-base': '220ms',
        'cc-slow': '360ms',
      },

      borderRadius: {
        'mh-control': '999px',
        'mh-card': '20px',
        'mh-panel': '28px',
        'cc-sm': '10px',
        'cc-md': '14px',
        'cc-lg': '20px',
        'cc-xl': '24px',
      },

      backdropBlur: {
        glass: '22px',
        'glass-lg': '36px',
      },

      animation: {
        'fade-in': 'fadeIn 0.36s cubic-bezier(.2,.8,.2,1)',
        'mh-rise': 'mhRise 0.52s cubic-bezier(.2,.8,.2,1) both',
        'pulse-gentle': 'pulseGentle 2.4s ease-in-out infinite',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        mhRise: {
          '0%': { opacity: '0', transform: 'translateY(14px) scale(.985)', filter: 'blur(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)', filter: 'blur(0)' },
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
