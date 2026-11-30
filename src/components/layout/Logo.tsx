import clsx from 'clsx'
import { MobiusMark } from '@/components/brand/MobiusMark'

// Mobius Hotel — lockup do shell (Sidebar, Header, páginas legais).
// Mesmas props da versão anterior pra não quebrar call-sites:
//   layout:  horizontal | stacked | seal
//   size:    sm (20) | md (32) | lg (56)
//   inverse: força marfim (sobre superfícies escuras)
//   descriptor: kicker mono ao lado do wordmark (ex.: "Hotel")
//   subtitle: kicker adicional (role, contexto)
// Cores seguem os tokens semânticos → claro/escuro automáticos.

type Layout = 'horizontal' | 'stacked' | 'seal'
type Size = 'sm' | 'md' | 'lg'

export function Logo({
  layout = 'horizontal',
  size = 'md',
  inverse = false,
  subtitle,
  descriptor = 'Hotel',
  animated = false,
  className,
}: {
  layout?: Layout
  size?: Size
  inverse?: boolean
  subtitle?: string
  descriptor?: string
  animated?: boolean
  className?: string
}) {
  const markSize = size === 'sm' ? 22 : size === 'md' ? 32 : 56
  const wordmarkSize = size === 'sm' ? 17 : size === 'md' ? 25 : 44
  const fg = inverse ? '#EDE4D3' : 'var(--color-ink-primary)'
  const muted = inverse ? '#C7BEA8' : 'var(--color-ink-muted)'

  const Mark = <MobiusMark size={markSize} color={fg} animated={animated} />

  if (layout === 'seal') {
    return <span className={clsx('inline-flex', className)}>{Mark}</span>
  }

  const Wordmark = (
    <div className={clsx('flex flex-col leading-none', layout === 'stacked' && 'items-center')}>
      <span
        style={{
          color: fg,
          fontSize: wordmarkSize,
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 400,
          letterSpacing: '-0.01em',
          lineHeight: 1,
        }}
      >
        Möbius
      </span>
      {descriptor ? (
        <span
          style={{
            marginTop: size === 'lg' ? 8 : 5,
            fontFamily: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
            fontWeight: 500,
            fontSize: size === 'lg' ? 13 : size === 'md' ? 9.5 : 8,
            letterSpacing: '0.34em',
            textTransform: 'uppercase',
            color: muted,
            lineHeight: 1,
          }}
        >
          {descriptor}
        </span>
      ) : null}
      {subtitle ? (
        <span className="kicker mt-1.5" style={{ color: muted }}>
          {subtitle}
        </span>
      ) : null}
    </div>
  )

  return (
    <div className={clsx('flex items-center', layout === 'stacked' ? 'flex-col gap-3' : 'gap-3', className)}>
      {Mark}
      {Wordmark}
    </div>
  )
}
