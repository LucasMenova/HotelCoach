/**
 * Mobius Hotel — Logo (lockup oficial).
 *
 *   variant: "primary"   → monograma + wordmark "Möbius" + descritor "Hotel"
 *            "vertical"  → monograma em cima, wordmark e descritor embaixo
 *            "monogram"  → só o monograma (app icon, favicon, carimbo)
 *            "wordmark"  → wordmark + descritor (documentos, rodapés)
 *
 *   theme:   "bone"  → sobre fundo claro (petróleo)
 *            "ink"   → sobre fundo escuro (marfim)
 *            "sage"  → sobre superfície de marca (marfim)
 *            "mono"  → 1 cor, currentColor (carimbos, print)
 *
 * O monograma vem do Mobius Drive (fita de Möbius + bloco ember na torção).
 * Wordmark em Fraunces 400, descritor em JetBrains Mono caixa-alta.
 */
import * as React from 'react'
import { MobiusMark } from './MobiusMark'

type Variant = 'primary' | 'vertical' | 'monogram' | 'wordmark'
type Theme = 'bone' | 'ink' | 'sage' | 'mono'

type Props = {
  variant?: Variant
  theme?: Theme
  /** Altura do monograma em px. Default 32. */
  size?: number
  className?: string
  /** Texto do wordmark. Default 'Möbius'. */
  text?: string
  /** Descritor abaixo/ao lado do wordmark. Default 'Hotel'. Passe '' para ocultar. */
  descriptor?: string
  /** Desenha o monograma na entrada. */
  animated?: boolean
}

const PALETTE: Record<Theme, { fg: string; muted: string; accent: string }> = {
  bone: { fg: '#0E2A33', muted: '#3E575E', accent: '#D9621C' },
  ink:  { fg: '#EDE4D3', muted: '#C7BEA8', accent: '#D9621C' },
  sage: { fg: '#EDE4D3', muted: '#DDEAE7', accent: '#EA9864' },
  mono: { fg: 'currentColor', muted: 'currentColor', accent: 'currentColor' },
}

export function Logo({
  variant = 'primary',
  theme = 'bone',
  size = 32,
  className,
  text = 'Möbius',
  descriptor = 'Hotel',
  animated = false,
}: Props) {
  const c = PALETTE[theme]
  const wordSize = Math.round(size * 0.86)
  const label = descriptor ? `${text} ${descriptor}` : text

  const Mark = <MobiusMark size={size} color={c.fg} accent={c.accent} animated={animated} title={label} />

  const Word = (
    <span style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1 }}>
      <span
        style={{
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 400,
          fontSize: wordSize,
          letterSpacing: '-0.01em',
          color: c.fg,
          lineHeight: 1,
        }}
      >
        {text}
      </span>
      {descriptor ? (
        <span
          style={{
            marginTop: Math.max(3, Math.round(size * 0.12)),
            fontFamily: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
            fontWeight: 500,
            fontSize: Math.max(8, Math.round(size * 0.26)),
            letterSpacing: '0.34em',
            textTransform: 'uppercase',
            color: c.muted,
            lineHeight: 1,
          }}
        >
          {descriptor}
        </span>
      ) : null}
    </span>
  )

  if (variant === 'monogram') {
    return (
      <span className={className} aria-label={label} style={{ display: 'inline-flex' }}>
        {Mark}
      </span>
    )
  }

  if (variant === 'wordmark') {
    return (
      <span className={className} aria-label={label}>
        {Word}
      </span>
    )
  }

  if (variant === 'vertical') {
    return (
      <span
        className={className}
        style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: size * 0.4, textAlign: 'center' }}
        aria-label={label}
      >
        {Mark}
        {Word}
      </span>
    )
  }

  return (
    <span className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.36 }} aria-label={label}>
      {Mark}
      {Word}
    </span>
  )
}

export default Logo
