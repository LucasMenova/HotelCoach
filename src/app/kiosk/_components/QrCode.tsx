'use client'

import { useMemo } from 'react'
import { encodeQr, qrSvgPath } from '../_lib/qr'

/** QR em SVG (nítido em qualquer tamanho). Fundo claro para leitura confiável. */
export function QrCode({
  value,
  size = 280,
  className,
  label,
}: {
  value: string
  size?: number
  className?: string
  label?: string
}) {
  const svg = useMemo(() => {
    try {
      return qrSvgPath(encodeQr(value, 'M'))
    } catch {
      return null
    }
  }, [value])
  if (!svg) return null
  return (
    <svg
      role="img"
      aria-label={label ?? 'QR code'}
      viewBox={`0 0 ${svg.size} ${svg.size}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={svg.size} height={svg.size} fill="#F7F2E8" />
      <path d={svg.path} fill="#0E2A33" />
    </svg>
  )
}
