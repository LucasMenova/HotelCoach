import type { Config } from 'tailwindcss'

// ═══════════════════════════════════════════════════════════════════════
// MOBIUS HOTEL — Tailwind config · Design System v3 "Liquid Glass"
//
// Identidade herdada do Brandbook Möbius v2.0 (Mobius Drive): Petróleo
// #0E2A33, Marfim #EDE4D3, Ember #D9621C, Soot #163741. Fita de Möbius
// como monograma — "uma superfície contínua".
//
// As famílias de cor mantêm os NOMES legados (bone/ink/sage/clay) pra
// que os ~6.600 call-sites do app troquem de identidade sem codemod:
//   bone → escala Marfim   (papel, superfícies claras)
//   ink  → escala Petróleo (texto, estrutura, modo escuro)
//   sage → escala Verdigris (marca, status "pronto")
//   clay → escala Ember    (ação, CTA)
// Em código novo prefira os tokens semânticos `mh-*` / CSS vars.
// ═══════════════════════════════════════════════════════════════════════

const marfim = {
  50:  '#F7F2E8',
  100: '#EDE4D3', // Marfim oficial
  200: '#E3D8C3',
  300: '#D2C4A8',
  400: '#AC9E83',
  500: '#7E735F',
  600: '#5E5545',
  700: '#3F392E',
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
  800: '#0A2428',
  900: '#061719',
}

const ember = {
  50:  '#FDF1E8',
  100: '#FADFCB',
  200: '#F4C4A2',
  300: '#EA9864',
  400: '#D9621C', // Ember oficial — assinatura
  500: '#BF5216', // CTA (AA com texto claro)
  600: '#963F10',
  700: '#6E2F0C',
  800: '#4A1F08',
}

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
      // Fraunces (display + wordmark Möbius) · Inter (UI) · JetBrains Mono
      // (dados, kickers técnicos — herança Möbius).
      fontFamily: {
        display: ['Fraunces', 'ui-serif', 'Georgia', 'serif'],
        sans: ['Inter', 'ui-sans-serif', '-apple-system', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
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
        // Aliases legados (mesmos tamanhos)
        'domus-kicker':     ['11px', { lineHeight: '14px', letterSpacing: '0.16em', fontWeight: '500' }],
        'domus-mono-s':     ['12px', { lineHeight: '18px', letterSpacing: '0.04em' }],
        'domus-body':       ['15px', { lineHeight: '1.55' }],
        'domus-body-l':     ['18px', { lineHeight: '1.5' }],
        'domus-display-m':  ['28px', { lineHeight: '1.05', letterSpacing: '-0.02em' }],
        'domus-display-l':  ['40px', { lineHeight: '1.02', letterSpacing: '-0.02em' }],
        'domus-display-xl': ['56px', { lineHeight: '1', letterSpacing: '-0.025em' }],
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
        display: '-0.02em',
        wordmark: '-0.025em',
        kicker: '0.16em',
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

        // Möbius brand tokens (módulo Mobius Drive + superfícies escuras)
        mob: {
          petroleo: '#0E2A33',
          marfim:   '#EDE4D3',
          ember:    '#D9621C',
          soot:     '#163741',
          'petroleo-soft': '#1A3641',
          'marfim-muted':  '#C7BEA8',
          'marfim-soft':   '#9A917D',
        },

        // ─── Semantic tokens (preferidos em código novo) ──────────────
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
        // Alias legado do namespace semântico anterior
        domus: {
          surface:         'var(--color-surface)',
          'surface-raised':'var(--color-surface-raised)',
          rule:            'var(--color-rule)',
          'ink-primary':   'var(--color-ink-primary)',
          'ink-secondary': 'var(--color-ink-secondary)',
          'ink-muted':     'var(--color-ink-muted)',
          brand:           'var(--color-brand)',
          action:          'var(--color-action)',
          'action-hover':  'var(--color-action-hover)',
          'alert-critical':'var(--color-alert-critical)',
        },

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

          progress:          verdigris[400],
          'progress-soft':   verdigris[100],
          'progress-text':   verdigris[500],
          'progress-border': verdigris[200],
          'progress-dot':    verdigris[300],

          green:  '#2BB39A',
          yellow: '#E0A526',
          red:    '#E5484D',
        },

        surface: {
          DEFAULT: 'var(--color-surface)',
        },

        // ─── LEGACY (remapeados pra paleta Möbius) ────────────────────
        sand: {
          50:  marfim[50],
          100: marfim[100],
          200: marfim[200],
          300: marfim[300],
          400: marfim[400],
          500: marfim[500],
        },
        charcoal: {
          50:  petroleo[50],
          100: petroleo[100],
          200: petroleo[200],
          300: petroleo[300],
          400: petroleo[400],
          500: petroleo[500],
          600: petroleo[600],
          700: petroleo[700],
          800: petroleo[800],
        },
        warm: {
          400: ember[400],
          500: ember[500],
        },
      },

      // ─── Shadow — profundidade de vidro ──────────────────────────────
      boxShadow: {
        'cc-xs': '0 1px 2px rgba(14,42,51,0.05)',
        'cc-sm': '0 1px 3px rgba(14,42,51,0.07), 0 1px 2px rgba(14,42,51,0.04)',
        'cc-md': '0 8px 24px -8px rgba(14,42,51,0.14), 0 2px 6px rgba(14,42,51,0.05)',
        'cc-lg': '0 24px 48px -16px rgba(14,42,51,0.22), 0 6px 14px rgba(14,42,51,0.06)',
        luxury: '0 1px 3px rgba(14,42,51,0.07), 0 1px 2px rgba(14,42,51,0.04)',
        'luxury-md': '0 8px 24px -8px rgba(14,42,51,0.14), 0 2px 6px rgba(14,42,51,0.05)',
        'luxury-lg': '0 24px 48px -16px rgba(14,42,51,0.22), 0 6px 14px rgba(14,42,51,0.06)',
        glass: 'inset 0 1px 0 rgba(255,255,255,0.65), 0 10px 30px -12px rgba(14,42,51,0.22)',
        'glass-lg': 'inset 0 1px 0 rgba(255,255,255,0.7), 0 30px 60px -24px rgba(14,42,51,0.35)',
        ember: '0 10px 30px -10px rgba(217,98,28,0.55)',
      },

      // ─── Motion ──────────────────────────────────────────────────────
      transitionTimingFunction: {
        mh: 'cubic-bezier(.2,.8,.2,1)',
        'mh-spring': 'cubic-bezier(.34,1.56,.64,1)',
        domus: 'cubic-bezier(.2,.8,.2,1)',
        'cc-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'cc-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)',
      },
      transitionDuration: {
        'mh-fast': '180ms',
        'mh-base': '280ms',
        'mh-slow': '520ms',
        'domus-fast': '180ms',
        'domus-base': '280ms',
        'domus-slow': '320ms',
        'cc-fast': '140ms',
        'cc-base': '220ms',
        'cc-slow': '360ms',
      },

      borderRadius: {
        'mh-control': '999px',
        'mh-card': '20px',
        'mh-panel': '28px',
        'domus-control': '999px',
        'domus-card': '20px',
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
        'slide-up': 'mhRise 0.42s cubic-bezier(.2,.8,.2,1)',
        'pulse-gentle': 'pulseGentle 2.4s ease-in-out infinite',
        'mh-rise': 'mhRise 0.52s cubic-bezier(.2,.8,.2,1) both',
        'mh-float': 'mhFloat 9s ease-in-out infinite',
        'mh-shine': 'mhShine 2.6s cubic-bezier(.2,.8,.2,1) infinite',
        'mh-spin-slow': 'spin 24s linear infinite',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        mhRise: {
          '0%': { opacity: '0', transform: 'translateY(14px) scale(.985)', filter: 'blur(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)', filter: 'blur(0)' },
        },
        mhFloat: {
          '0%, 100%': { transform: 'translate3d(0,0,0)' },
          '50%': { transform: 'translate3d(0,-10px,0)' },
        },
        mhShine: {
          '0%': { transform: 'translateX(-120%) skewX(-18deg)' },
          '60%, 100%': { transform: 'translateX(220%) skewX(-18deg)' },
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
