import type { Config } from 'tailwindcss'

// ═══════════════════════════════════════════════════════════════════════
// Casa Coach — Tailwind config
//
// Brand v2 tokens (bone / ink / sage / clay + semantic `cc-*` aliases)
// live at the top of the `colors` object. Fraunces replaces Playfair for
// display typography; JetBrains Mono is new for labels and numeric data.
//
// LEGACY palette (sand / charcoal / warm + old sage values) is kept
// deliberately during sprints 1-2 so the ~69 files still referencing it
// keep compiling. Sprint 2 runs the codemod that swaps them out; sprint 3
// removes these legacy entries entirely.
//
// Source of truth: deliverables/brand-book.html §9.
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
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Inter', '-apple-system', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],

        // Legacy alias: `font-serif` → Fraunces (so migrating pages that
        // still use `font-serif` end up on the right face). Playfair is
        // no longer loaded in <head>; fallback to Fraunces/Georgia.
        serif: ['Fraunces', 'Georgia', 'serif'],
      },

      fontSize: {
        'cc-kicker': ['10px', { lineHeight: '14px', letterSpacing: '0.22em', fontWeight: '500' }],
        'cc-caption': ['12px', { lineHeight: '18px' }],
        'cc-body': ['14px', { lineHeight: '22px' }],
        'cc-body-lg': ['16px', { lineHeight: '24px' }],
        'cc-display-sm': ['26px', { lineHeight: '32px', letterSpacing: '-0.015em' }],
        'cc-display-md': ['40px', { lineHeight: '44px', letterSpacing: '-0.015em' }],
        'cc-display-lg': ['64px', { lineHeight: '62px', letterSpacing: '-0.015em' }],
        'cc-display-xl': ['96px', { lineHeight: '92px', letterSpacing: '-0.02em' }],
      },

      // ─── Color ───────────────────────────────────────────────────────
      colors: {
        // Brand v2 palette (authoritative)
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
          // v2 values — replace old sage entirely. The legacy value
          // `sage-500` (#3D7C6F) was teal-ish; v2 uses #3E5435 which is
          // the correct brand olive-green.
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

        // Semantic aliases — prefer these in components
        'cc-surface': '#FBF9F5',
        'cc-surface-2': '#F5F1E9',
        'cc-border': '#ECE5D7',
        'cc-text': '#2A2A25',
        'cc-text-muted': '#7E7D74',
        'cc-action': '#3E5435',
        'cc-attention': '#CC8B62',
        'cc-alert': '#B06B43',
        'cc-passive': '#859677',

        // Status tokens (semantic). Traffic-light dots still use raw
        // reds/greens/yellows from `status.*-dot`, but soft/text/border
        // pull from the brand palette so the UI stays coherent.
        status: {
          // Ready / success — sage-tinted
          'ready': '#3E5435',
          'ready-soft': '#EEF1EC',
          'ready-text': '#2A3A24',
          'ready-border': '#D9E0D4',
          'ready-dot': '#22C55E',

          // Attention — clay-tinted (pending approval, "in progress")
          'attention': '#CC8B62',
          'attention-soft': '#FAF0E9',
          'attention-text': '#8E5130',
          'attention-border': '#F2DCCB',
          'attention-dot': '#EAB308',

          // Alert — clay-deep (errors, destructive)
          'alert': '#B06B43',
          'alert-soft': '#FAF0E9',
          'alert-text': '#6A3B22',
          'alert-border': '#F2DCCB',
          'alert-dot': '#EF4444',

          // Progress — sage-lighter (active, in-motion)
          'progress': '#5C7150',
          'progress-soft': '#EEF1EC',
          'progress-text': '#3E5435',
          'progress-border': '#D9E0D4',
          'progress-dot': '#859677',

          // Legacy flat aliases — used inline in legacy components.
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

      // ─── Motion ──────────────────────────────────────────────────────
      transitionTimingFunction: {
        'cc-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'cc-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)',
      },
      transitionDuration: {
        'cc-fast': '120ms',
        'cc-base': '200ms',
        'cc-slow': '320ms',
      },

      // ─── Radius ──────────────────────────────────────────────────────
      borderRadius: {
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
