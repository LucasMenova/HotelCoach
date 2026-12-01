'use client'

/**
 * Möbius logo — lockup do Mobius Drive (módulo de mobilidade do Mobius Hotel).
 *
 * Brandbook v2.0 · 01.2026 §03 (Identidade · Marca Primária):
 *   "Duas hastes verticais formam o M. A diagonal central é uma fita
 *    Möbius torcida que cruza entre elas. O ponto exato da torção é
 *    marcado por um pequeno bloco — a única assinatura."
 *
 * O monograma é o mesmo `<MobiusMark>` do Mobius Hotel (fonte única do
 * desenho); este componente só resolve as cores por tema de fundo e
 * monta o lockup com o wordmark.
 *
 * Princípios respeitados:
 *   - Lockup é lei: monograma + wordmark sempre juntos (variant default)
 *   - 4u clear-space entre monograma e wordmark
 *   - Sem ®, sem TM, sem ∞
 *   - Geometria, não decoração
 */
import { MobiusMark } from './MobiusMark'

type MobiusLogoProps = {
  variant?: 'lockup' | 'monogram' | 'wordmark'
  /** Cor do fundo onde o logo está aplicado. */
  theme?: 'petroleo' | 'marfim' | 'ember'
  size?: number
  className?: string
  /** Descritor opcional em mono ao lado do wordmark (ex.: "Drive"). */
  descriptor?: string
  /** Desenha o monograma na entrada (respeita reduced motion). */
  animated?: boolean
}

const COLOR_FG = {
  petroleo: '#EDE4D3', // marfim sobre petróleo
  marfim:   '#0E2A33', // petróleo sobre marfim
  ember:    '#0E2A33', // petróleo sobre ember (bem mínimo)
}
const COLOR_MUTED = {
  petroleo: 'rgba(237, 228, 211, 0.6)',
  marfim:   'rgba(14, 42, 51, 0.62)',
  ember:    'rgba(14, 42, 51, 0.7)',
}
// Ember é sempre o acento da torção; sobre fundo ember o bloco vira petróleo.
const ACCENT = {
  petroleo: '#D9621C',
  marfim:   '#D9621C',
  ember:    '#0E2A33',
}

export function MobiusLogo({
  variant = 'lockup',
  theme = 'petroleo',
  size = 32,
  className = '',
  descriptor,
  animated = false,
}: MobiusLogoProps) {
  const fg = COLOR_FG[theme]
  const label = descriptor ? `Möbius ${descriptor}` : 'Möbius'

  const monogram = (
    <MobiusMark size={size} color={fg} accent={ACCENT[theme]} animated={animated} title={label} />
  )

  const wordmark = (
    <span className="inline-flex items-baseline" style={{ gap: size * 0.22, lineHeight: 1 }}>
      <span
        className="wordmark"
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
      {descriptor ? (
        <span
          style={{
            fontFamily: "'JetBrains Mono', 'IBM Plex Mono', ui-monospace, monospace",
            fontSize: Math.max(9, size * 0.26),
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: COLOR_MUTED[theme],
          }}
        >
          {descriptor}
        </span>
      ) : null}
    </span>
  )

  if (variant === 'monogram') {
    return <span className={className}>{monogram}</span>
  }
  if (variant === 'wordmark') {
    return <span className={className} aria-label={label}>{wordmark}</span>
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
