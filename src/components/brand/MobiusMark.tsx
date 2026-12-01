/**
 * Mobius Hotel — monograma (herdado do Mobius Drive · Brandbook Möbius v2.0 §03).
 *
 * "Duas hastes verticais formam o M. A diagonal central é uma fita Möbius
 *  torcida que cruza entre elas. O ponto exato da torção é marcado por um
 *  pequeno bloco — a única assinatura."
 *
 * `color` aceita qualquer cor CSS (default currentColor, então herda do
 * texto e funciona em claro/escuro). O bloco da torção é sempre ember.
 * `animated` desenha as hastes e a fita na entrada (respeita reduced motion
 * via CSS global).
 */
type MobiusMarkProps = {
  size?: number
  color?: string
  accent?: string
  animated?: boolean
  className?: string
  title?: string
}

export function MobiusMark({
  size = 32,
  color = 'currentColor',
  accent = '#D9621C',
  animated = false,
  className,
  title = 'Mobius Hotel',
}: MobiusMarkProps) {
  const stroke = {
    stroke: color,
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
      className={[animated ? 'mh-mark-draw' : '', 'shrink-0', className].filter(Boolean).join(' ')}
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

export default MobiusMark
