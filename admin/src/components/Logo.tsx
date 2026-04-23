import clsx from 'clsx'

// DOMUS brand lockup (admin) — selo "D" em Fraunces sobre sage-500.
// Brand book §2 "Opção B". Três layouts: horizontal | stacked | seal.
// Escalas §2.5: sm (selo 20px) · md (32px, padrão) · lg (56px hero).
// `inverse` troca sage-on-bone por bone-on-ink (dark mode / footers).

type Layout = 'horizontal' | 'stacked' | 'seal'
type Size = 'sm' | 'md' | 'lg'

export function Logo({
  layout = 'horizontal',
  size = 'md',
  inverse = false,
  subtitle,
  className,
}: {
  layout?: Layout
  size?: Size
  inverse?: boolean
  subtitle?: string
  className?: string
}) {
  const sealSize = size === 'sm' ? 20 : size === 'md' ? 32 : 56
  // "D" é 1 char — escala maior pra preencher o selo (~62%).
  const monogramSize = size === 'sm' ? 14 : size === 'md' ? 20 : 36
  const wordmarkSize = size === 'sm' ? 14 : size === 'md' ? 22 : 36

  // DOMUS tokens
  const sealColor = inverse ? '#FBF9F5' : '#3E5435'
  const monogramColor = inverse ? '#3E5435' : '#FBF9F5'
  const wordmarkColor = inverse ? '#FBF9F5' : '#1C1C17'
  const subtitleColor = inverse ? '#6E6A5E' : '#8F8268'

  // Italic só em lg (legibilidade em favicon/header).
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
      {subtitle ? (
        <span className="cc-kicker mt-1.5" style={{ color: subtitleColor }}>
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
