'use client'

/**
 * Möbius logo — SVG inline.
 *
 * Brandbook v2.0 · 01.2026 §03 (Identidade · Marca Primária):
 *   "Duas hastes verticais formam o M. A diagonal central é uma fita
 *    Möbius torcida que cruza entre elas. O ponto exato da torção é
 *    marcado por um pequeno bloco — a única assinatura."
 *
 * Princípios respeitados:
 *   - Lockup é lei: monograma + wordmark sempre juntos (variant default)
 *   - 4u clear-space entre monograma e wordmark
 *   - Sem ®, sem TM, sem ∞
 *   - Geometria, não decoração
 */

type MobiusLogoProps = {
  variant?: 'lockup' | 'monogram' | 'wordmark'
  theme?: 'petroleo' | 'marfim' | 'ember'
  size?: number
  className?: string
}

const COLOR_BG = {
  petroleo: '#0E2A33',
  marfim:   '#EDE4D3',
  ember:    '#D9621C',
}
const COLOR_FG = {
  petroleo: '#EDE4D3', // marfim sobre petróleo
  marfim:   '#0E2A33', // petróleo sobre marfim
  ember:    '#0E2A33', // petróleo sobre ember (bem mínimo)
}

export function MobiusLogo({
  variant = 'lockup',
  theme = 'petroleo',
  size = 32,
  className = '',
}: MobiusLogoProps) {
  const fg = COLOR_FG[theme]
  const accent = '#D9621C' // ember sempre acento

  const monogram = (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-label="Möbius monogram"
    >
      {/* Haste esquerda */}
      <line
        x1="9" y1="6" x2="9" y2="42"
        stroke={fg}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Haste direita */}
      <line
        x1="39" y1="6" x2="39" y2="42"
        stroke={fg}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Fita Möbius — diagonal esquerda descendo */}
      <path
        d="M 9 6 Q 16 18 24 24"
        stroke={fg}
        strokeWidth="2.4"
        strokeLinecap="round"
        fill="none"
      />
      {/* Fita Möbius — torção (mais leve, atrás) */}
      <path
        d="M 24 24 Q 32 30 39 42"
        stroke={fg}
        strokeWidth="2.4"
        strokeLinecap="round"
        fill="none"
        opacity="0.42"
      />
      {/* Diagonal frontal — depois da torção */}
      <path
        d="M 9 42 Q 16 30 24 24"
        stroke={fg}
        strokeWidth="2.4"
        strokeLinecap="round"
        fill="none"
        opacity="0.42"
      />
      <path
        d="M 24 24 Q 32 18 39 6"
        stroke={fg}
        strokeWidth="2.4"
        strokeLinecap="round"
        fill="none"
      />
      {/* Bloco da torção — única assinatura, em ember */}
      <rect
        x="22" y="22" width="4" height="4"
        fill={accent}
        rx="0.5"
      />
    </svg>
  )

  const wordmark = (
    <span
      style={{
        fontFamily: "'Fraunces', ui-serif, Georgia, serif",
        fontWeight: 400,
        fontSize: size * 0.78,
        letterSpacing: '-0.01em',
        color: fg,
        lineHeight: 1,
      }}
    >
      Möbius
    </span>
  )

  if (variant === 'monogram') {
    return <span className={className}>{monogram}</span>
  }
  if (variant === 'wordmark') {
    return <span className={className}>{wordmark}</span>
  }
  // lockup default — 4u clear-space (= ~size * 0.33)
  return (
    <span
      className={`inline-flex items-center ${className}`}
      style={{ gap: size * 0.33 }}
    >
      {monogram}
      {wordmark}
    </span>
  )
}

export default MobiusLogo
