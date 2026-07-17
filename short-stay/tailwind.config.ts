import type { Config } from 'tailwindcss'

/**
 * DOMUS Design System (Brand Book v1.0) — tokens canônicos.
 * Short Stay é produto próprio mas segue a MESMA marca Domus.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bone: {
          50: '#FBF9F5', 100: '#F1ECE3', 200: '#E6DFD2', 300: '#D8CFBD',
        },
        ink: {
          300: '#9A9A8F', 400: '#6B6B60', 500: '#3D3D36', 600: '#2A2A24', 700: '#1C1C17',
        },
        sage: {
          400: '#5A7150', 500: '#3E5435', 700: '#2C3B26',
        },
        clay: {
          300: '#D8A585', 400: '#CC8B62', 500: '#B5744C',
        },
        alert: { soft: '#C17C74' },
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['IBM Plex Mono', 'monospace'],
      },
      borderRadius: {
        control: '999px',
        card: '14px',
      },
      transitionTimingFunction: {
        domus: 'cubic-bezier(.2,.7,.2,1)',
      },
      transitionDuration: {
        'domus-fast': '200ms',
      },
    },
  },
  plugins: [],
}

export default config
