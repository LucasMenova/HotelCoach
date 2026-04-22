import clsx from 'clsx'

// Casa Coach brand lockup — monograma in sage seal + Fraunces wordmark.
// Brand book §2 "Opção B" is the recommended combination. Three layouts:
//   - `horizontal` (default): seal beside wordmark
//   - `stacked`: seal above wordmark
//   - `seal`: seal only (for favicons, tight spaces)
//
// Sizes follow the minimum-scale guidance from brand book §2:
//   - sm = min digital (120px wide horizontal), 20px seal
//   - md = typical inline (header, login), 32px seal
//   - lg = hero (landing pages), 56px seal
//
// Color defaults to sage-on-bone. `inverse` swaps to bone-on-ink for use
// in the ink-700 footer or quiet cards (brand book §7).
//
// Source of this file is mirrored from the admin app (already on v2) so
// the lockup is identical across surfaces.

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
  const monogramSize = size === 'sm' ? 8 : size === 'md' ? 13 : 22
  const wordmarkSize = size === 'sm' ? 13 : size === 'md' ? 20 : 34

  const sealColor = inverse ? '#F5F1E9' : '#3E5435'
  const monogramColor = inverse ? '#0F0F0C' : '#FFFFFF'
  const wordmarkColor = inverse ? '#FBF9F5' : '#1A1A16'
  const subtitleColor = inverse ? '#7E7D74' : '#8F8268'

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
        className="cc-logo-monogram leading-none"
        style={{
          color: monogramColor,
          fontSize: monogramSize,
          paddingTop: size === 'sm' ? 1 : 2,
        }}
      >
        cc
      </span>
    </div>
  )

  if (layout === 'seal') {
    return <span className={className}>{Seal}</span>
  }

  const Wordmark = (
    <div className="flex flex-col leading-none">
      <span
        className="cc-logo-wordmark"
        style={{
          color: wordmarkColor,
          fontSize: wordmarkSize,
          letterSpacing: '-0.02em',
        }}
      >
        Casa Coach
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
