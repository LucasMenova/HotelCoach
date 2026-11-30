import clsx from 'clsx'

// Mobius Hotel — lockup do admin.
//
// Monograma do Mobius Drive (Brandbook Möbius v2.0 §03): duas hastes
// verticais formam o M; a diagonal é uma fita de Möbius torcida que cruza
// entre elas; o ponto da torção leva um bloco ember — a única assinatura.
// Mesmo desenho de src/components/brand/MobiusMark.tsx (duplicado aqui
// porque o admin não importa arquivos de fora do workspace).
//
// Wordmark "Möbius" em Fraunces 400 + descritor "ADMIN" em JetBrains Mono.
// Cores seguem os tokens semânticos → claro/escuro automáticos.
//
//   layout:  horizontal | stacked | seal (só o monograma)
//   size:    sm (22) | md (32) | lg (56)
//   inverse: força marfim (sobre superfícies escuras)

type Layout = 'horizontal' | 'stacked' | 'seal'
type Size = 'sm' | 'md' | 'lg'

const EMBER = '#D9621C'

export function MobiusMark({
  size = 32,
  color = 'var(--color-ink-primary)',
  accent = EMBER,
  animated = false,
  className,
  title = 'Mobius Hotel',
}: {
  size?: number
  color?: string
  accent?: string
  animated?: boolean
  className?: string
  title?: string
}) {
  const stroke = {
    stroke: 'currentColor',
    strokeWidth: 2.4,
    strokeLinecap: 'round' as const,
    fill: 'none',
  }
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      style={{ color }}
      className={clsx(animated && 'mh-mark-draw', 'shrink-0', className)}
    >
      <line x1="9" y1="6" x2="9" y2="42" {...stroke} pathLength={1} />
      <line x1="39" y1="6" x2="39" y2="42" {...stroke} pathLength={1} />
      <path d="M 9 6 Q 16 18 24 24" {...stroke} pathLength={1} />
      <path d="M 24 24 Q 32 30 39 42" {...stroke} opacity={0.42} pathLength={1} />
      <path d="M 9 42 Q 16 30 24 24" {...stroke} opacity={0.42} pathLength={1} />
      <path d="M 24 24 Q 32 18 39 6" {...stroke} pathLength={1} />
      <rect x="22" y="22" width="4" height="4" rx="0.5" fill={accent} className="mh-mark-twist" />
    </svg>
  )
}

export function Logo({
  layout = 'horizontal',
  size = 'md',
  inverse = false,
  descriptor = 'Admin',
  subtitle,
  animated = false,
  className,
}: {
  layout?: Layout
  size?: Size
  inverse?: boolean
  /** Descritor mono ao lado do wordmark. Default "Admin". '' oculta. */
  descriptor?: string
  /** Kicker adicional abaixo do descritor (contexto, versão). */
  subtitle?: string
  animated?: boolean
  className?: string
}) {
  const markSize = size === 'sm' ? 24 : size === 'md' ? 32 : 56
  const wordmarkSize = size === 'sm' ? 19 : size === 'md' ? 25 : 44
  const descriptorSize = size === 'lg' ? 13 : size === 'md' ? 9.5 : 8.5
  const fg = inverse ? '#EDE4D3' : 'var(--color-ink-primary)'
  const muted = inverse ? '#C7BEA8' : 'var(--color-ink-muted)'
  const label = descriptor ? `Möbius ${descriptor}` : 'Möbius'

  const Mark = <MobiusMark size={markSize} color={fg} animated={animated} title={label} />

  if (layout === 'seal') {
    return <span className={clsx('inline-flex', className)}>{Mark}</span>
  }

  const Wordmark = (
    <span className={clsx('flex flex-col leading-none', layout === 'stacked' && 'items-center')}>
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
            fontFamily: '"JetBrains Mono", ui-monospace, monospace',
            fontWeight: 500,
            fontSize: descriptorSize,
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
        <span className="mono-label mt-1.5" style={{ color: muted, fontSize: 9.5 }}>
          {subtitle}
        </span>
      ) : null}
    </span>
  )

  return (
    <span
      aria-label={label}
      className={clsx(
        'inline-flex items-center',
        layout === 'stacked' ? 'flex-col gap-3' : 'gap-3',
        className,
      )}
    >
      {Mark}
      {Wordmark}
    </span>
  )
}
