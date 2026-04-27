import clsx from 'clsx'

// DOMUS brand lockup — selo "D" Fraunces em sage-500 + wordmark "Domus".
// Brand book §2 "Opção B" (recomendada). Três layouts:
//   - `horizontal` (default): selo ao lado do wordmark
//   - `stacked`: selo em cima do wordmark
//   - `seal`: só o selo (favicon, espaço apertado)
//
// Escalas (§2.5):
//   - sm = mínimo digital, selo 20px
//   - md = uso padrão (header, login), selo 32px
//   - lg = hero (landing), selo 56px
//
// `inverse` troca sage-on-bone por bone-on-ink (dark mode, footers ink-700).
//
// Obs: há um `src/components/brand/Logo.tsx` mais recente com API mais
// flexível (variants + themes). Este aqui é mantido por compatibilidade
// com os call-sites existentes do Sidebar/Header.

type Layout = 'horizontal' | 'stacked' | 'seal'
type Size = 'sm' | 'md' | 'lg'

export function Logo({
  layout = 'horizontal',
  size = 'md',
  inverse = false,
  subtitle,
  descriptor,
  className,
}: {
  layout?: Layout
  size?: Size
  inverse?: boolean
  /** Kicker uppercase abaixo do wordmark (uso legado — role, etc.) */
  subtitle?: string
  /** Descritor editorial italic sage (§2.1 brand book — ex: "Hotels", "Estates") */
  descriptor?: string
  className?: string
}) {
  const sealSize = size === 'sm' ? 20 : size === 'md' ? 32 : 56
  // Monograma "D" — maior do que "hc" pq é 1 char só; ocupa ~62% do selo
  const monogramSize = size === 'sm' ? 14 : size === 'md' ? 20 : 36
  const wordmarkSize = size === 'sm' ? 14 : size === 'md' ? 22 : 36

  // DOMUS tokens via CSS vars pra seguir dark/light automaticamente.
  // O selo mantém sage-500 sólido em ambos os modos (identidade). O
  // wordmark e o subtitle puxam dos semantic tokens.
  const sealColor = inverse ? 'var(--bone-50)' : 'var(--sage-500)'
  const monogramColor = inverse ? 'var(--sage-500)' : 'var(--bone-50)'
  const wordmarkColor = 'var(--color-ink-primary)'   // bone-50 no dark, ink-700 no light
  const subtitleColor = 'var(--color-ink-muted)'     // bone-400 no dark, ink-300/bone-500 no light

  // Italic só em tamanhos grandes (≥ lg); roman nos tamanhos pequenos
  // por causa da legibilidade no favicon/header.
  const italic = size === 'lg'

  const Seal = (
    <div
      className="rounded-full flex items-center justify-center flex-shrink-0"
      style={{
        width: sealSize,
        height: sealSize,
        background: sealColor,
      }}
    >
      <span
        className="leading-none"
        style={{
          color: monogramColor,
          fontSize: monogramSize,
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: italic ? 400 : 500,
          fontStyle: italic ? 'italic' : 'normal',
          letterSpacing: '-0.025em',
          fontVariationSettings: '"opsz" 144',
        }}
      >
        D
      </span>
    </div>
  )

  if (layout === 'seal') {
    return <span className={className}>{Seal}</span>
  }

  const Wordmark = (
    <div className="flex flex-col leading-none">
      <span
        style={{
          color: wordmarkColor,
          fontSize: wordmarkSize,
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 500,
          letterSpacing: '-0.025em',
          lineHeight: 1,
        }}
      >
        Domus
      </span>
      {descriptor ? (
        <span
          className="mt-1"
          style={{
            fontFamily: 'Fraunces, ui-serif, Georgia, serif',
            fontStyle: 'italic',
            fontWeight: 400,
            fontSize: Math.round(wordmarkSize * 0.5),
            letterSpacing: '0.02em',
            color: inverse ? '#C9D0BD' : '#3E5435',  // sage-200 / sage-500
            lineHeight: 1,
          }}
        >
          {descriptor}
        </span>
      ) : null}
      {subtitle ? (
        <span className="kicker mt-1.5" style={{ color: subtitleColor }}>
          {subtitle}
        </span>
      ) : null}
    </div>
  )

  return (
    <div
      className={clsx(
        'flex items-center',
        layout === 'stacked' ? 'flex-col gap-2' : 'gap-3',
        className,
      )}
    >
      {Seal}
      {Wordmark}
    </div>
  )
}
