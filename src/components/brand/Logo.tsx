/**
 * DOMUS Logo — variantes e temas segundo o brand book §2.
 *
 *   variant: "primary"   → selo + wordmark (horizontal)
 *            "vertical"  → selo em cima, wordmark embaixo
 *            "monogram"  → só o selo (app icon, favicon, carimbo)
 *            "wordmark"  → só o texto (editorial, documentos)
 *
 *   theme:   "bone"  → fundo bone-50 — padrão (selo sage, wordmark ink)
 *            "ink"   → fundo escuro — selo sage, wordmark bone
 *            "sage"  → fundo sage-500 — selo bone, wordmark bone
 *            "mono"  → 1-cor currentColor (carimbos, bordados, print)
 *
 * Regras (§2.4 / §2.5):
 *   · Wordmark: Fraunces 500, tracking -0.025em.
 *   · Monograma: Fraunces italic 400 dentro de círculo sage-500.
 *     OBS: o brandbook oficial pede italic, mas o favicon do projeto
 *     e a class .domus-seal usam roman por legibilidade em escala
 *     pequena (16-20px). Mantemos italic apenas no monogram isolado
 *     em tamanhos ≥ 40px.
 *   · Clearspace mínimo = altura do monograma em cada lado (o consumer
 *     do componente decide via padding/margin no container).
 *   · Escala mínima: wordmark ≥ 16px · monogram solo ≥ 20px.
 *
 * Uso:
 *   <Logo />                          // primary, bone, 32px
 *   <Logo variant="monogram" size={20} />
 *   <Logo theme="ink" size={40} />    // dark mode
 *   <Logo theme="mono" />             // currentColor (carimbo)
 */
import * as React from 'react'

type Variant = 'primary' | 'vertical' | 'monogram' | 'wordmark'
type Theme = 'bone' | 'ink' | 'sage' | 'mono'

type Props = {
  variant?: Variant
  theme?: Theme
  /** Altura do monograma em px. Default 32. Wordmark escala 1.15x. */
  size?: number
  className?: string
  /** Forçar texto do wordmark. Default 'Domus'. Só use se for branding co-brand. */
  text?: string
}

const PALETTE: Record<Theme, { fg: string; mark: string; markFg: string; markBorder?: string }> = {
  bone: { fg: '#1C1C17', mark: '#3E5435', markFg: '#FBF9F5' },
  ink:  { fg: '#FBF9F5', mark: '#3E5435', markFg: '#FBF9F5' },
  sage: { fg: '#FBF9F5', mark: '#FBF9F5', markFg: '#3E5435' },
  mono: { fg: 'currentColor', mark: 'currentColor', markFg: 'transparent', markBorder: 'currentColor' },
}

export function Logo({
  variant = 'primary',
  theme = 'bone',
  size = 32,
  className,
  text = 'Domus',
}: Props) {
  const c = PALETTE[theme]
  const wordSize = Math.round(size * 1.15)
  // Italic só em tamanhos grandes; roman (não-italic) em <= 32 pra legibilidade
  const useItalic = size >= 40

  const Mono = (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        background: c.mark,
        color: c.markFg,
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'Fraunces, ui-serif, Georgia, serif',
        fontStyle: useItalic ? 'italic' : 'normal',
        fontWeight: useItalic ? 400 : 500,
        fontSize: size * 0.62,
        lineHeight: 1,
        letterSpacing: '-0.025em',
        fontVariationSettings: '"opsz" 144',
        border: c.markBorder ? `1px solid ${c.markBorder}` : 'none',
        flexShrink: 0,
      }}
    >
      D
    </span>
  )

  const Word = (
    <span
      style={{
        fontFamily: 'Fraunces, ui-serif, Georgia, serif',
        fontWeight: 500,
        fontSize: wordSize,
        letterSpacing: '-0.025em',
        color: c.fg,
        lineHeight: 1,
      }}
    >
      {text}
    </span>
  )

  if (variant === 'monogram') {
    return (
      <span className={className} aria-label={text}>
        {Mono}
      </span>
    )
  }

  if (variant === 'wordmark') {
    return (
      <span className={className} aria-label={text}>
        {Word}
      </span>
    )
  }

  if (variant === 'vertical') {
    return (
      <span
        className={className}
        style={{
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: size * 0.5,
        }}
        aria-label={text}
      >
        {Mono}
        {Word}
      </span>
    )
  }

  // primary (default)
  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: size * 0.45,
      }}
      aria-label={text}
    >
      {Mono}
      {Word}
    </span>
  )
}

export default Logo
