import type { Config } from 'tailwindcss'

// Domus — Brand v1.0 tokens (DOMUS Brand Book).
//
// Source of truth: deliverables/brand-book.html §9. This is a full palette
// replacement from v1: sand→bone, charcoal→ink, warm→clay, with new sage
// values. Fraunces replaces Playfair Display for display type; JetBrains
// Mono is new for labels and code. Semantic aliases (`cc-*`) are the
// canonical references — prefer them in components over raw hue-50/100 refs.
const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },

      fontSize: {
        // Brand book typography scale
        'cc-kicker':     ['10px', { lineHeight: '14px', letterSpacing: '0.22em', fontWeight: '500' }],
        'cc-caption':    ['12px', { lineHeight: '18px' }],
        'cc-body':       ['14px', { lineHeight: '22px' }],
        'cc-body-lg':    ['16px', { lineHeight: '24px' }],
        'cc-display-sm': ['26px', { lineHeight: '32px', letterSpacing: '-0.015em' }],
        'cc-display-md': ['40px', { lineHeight: '44px', letterSpacing: '-0.015em' }],
        'cc-display-lg': ['64px', { lineHeight: '62px', letterSpacing: '-0.015em' }],
        'cc-display-xl': ['96px', { lineHeight: '92px', letterSpacing: '-0.02em' }],
      },

      colors: {
        // ─── Hue palettes ───
        bone: {
          50: '#FBF9F5',
          100: '#F5F1E9',
          200: '#ECE5D7',
          300: '#D9CEB8',
          400: '#B9AA8C',
          500: '#8F8268',
        },
        ink: {
          50: '#F6F6F4',
          100: '#E6E5E0',
          200: '#BFBEB6',
          300: '#7E7D74',
          400: '#4A4A43',
          500: '#2A2A25',
          600: '#1A1A16',
          700: '#0F0F0C',
        },
        sage: {
          50: '#EEF1EC',
          100: '#D9E0D4',
          200: '#B2BFA9',
          300: '#859677',
          400: '#5C7150',
          500: '#3E5435',
          600: '#2A3A24',
        },
        clay: {
          50: '#FAF0E9',
          100: '#F2DCCB',
          200: '#E2B89A',
          300: '#CC8B62',
          400: '#B06B43',
          500: '#8E5130',
          600: '#6A3B22',
        },

        // ─── Semantic aliases (use these in components) ───
        // Kept flat (not nested under `cc.*`) because nested color names
        // collide with Tailwind's `border-` / `text-` prefix utilities
        // (e.g. `border-cc-border` fails to resolve when `cc` is a group).
        'cc-surface':    '#FBF9F5', // bone-50 — page background
        'cc-surface-2':  '#F5F1E9', // bone-100 — raised cards inside cards
        'cc-border':     '#ECE5D7', // bone-200 — default card / input border
        'cc-text':       '#2A2A25', // ink-500 — primary text
        'cc-text-muted': '#7E7D74', // ink-300 — secondary text
        'cc-action':     '#3E5435', // sage-500 — primary button / brand seal
        'cc-attention':  '#CC8B62', // clay-300 — pending, "agora"
        'cc-alert':      '#B06B43', // clay-400 — error, destructive
        'cc-passive':    '#859677', // sage-300 — status OK dot
      },

      boxShadow: {
        'cc-xs': '0 1px 2px rgba(42,42,37,0.04)',
        'cc-sm': '0 1px 3px rgba(42,42,37,0.06), 0 1px 2px rgba(42,42,37,0.04)',
        'cc-md': '0 4px 6px rgba(42,42,37,0.06), 0 2px 4px rgba(42,42,37,0.04)',
        'cc-lg': '0 10px 15px rgba(42,42,37,0.08), 0 4px 6px rgba(42,42,37,0.04)',
      },

      transitionTimingFunction: {
        'cc-out':    'cubic-bezier(0.22, 1, 0.36, 1)',
        'cc-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)',
      },
      transitionDuration: {
        'cc-fast': '120ms',
        'cc-base': '200ms',
        'cc-slow': '320ms',
      },

      borderRadius: {
        'cc-sm': '8px',
        'cc-md': '12px',
        'cc-lg': '14px',
        'cc-xl': '16px',
      },

      letterSpacing: {
        'cc-kicker': '0.22em',
        'cc-tight':  '-0.015em',
        'cc-logo':   '-0.02em',
      },
    },
  },
  plugins: [],
}

export default config
