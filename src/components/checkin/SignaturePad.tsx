'use client'

/**
 * SignaturePad — assinatura em canvas (dedo, caneta ou mouse).
 *
 * Captura os traços com Pointer Events e devolve um path SVG (comandos
 * M/Q/L em coordenadas de um viewBox fixo 600×200). O path é a evidência
 * guardada no banco (com hash, IP e horário) e é renderizado depois como
 * <path d> — sem HTML, sem imagem.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser, PenLine } from 'lucide-react'
import { cn } from '@/lib/utils'

export const SIGNATURE_VIEWBOX = { w: 600, h: 200 }

type Point = { x: number; y: number }

function strokesToPath(strokes: Point[][]): string {
  const r = (n: number) => Math.round(n * 10) / 10
  return strokes
    .filter((s) => s.length > 0)
    .map((s) => {
      if (s.length === 1) return `M ${r(s[0].x)} ${r(s[0].y)} L ${r(s[0].x + 0.5)} ${r(s[0].y + 0.5)}`
      let d = `M ${r(s[0].x)} ${r(s[0].y)}`
      for (let i = 1; i < s.length - 1; i++) {
        const mx = (s[i].x + s[i + 1].x) / 2
        const my = (s[i].y + s[i + 1].y) / 2
        d += ` Q ${r(s[i].x)} ${r(s[i].y)} ${r(mx)} ${r(my)}`
      }
      const last = s[s.length - 1]
      d += ` L ${r(last.x)} ${r(last.y)}`
      return d
    })
    .join(' ')
}

export function SignaturePad({ onChange, disabled, label = 'Assine com o dedo ou o mouse' }: { onChange: (path: string) => void; disabled?: boolean; label?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokes = useRef<Point[][]>([])
  const drawing = useRef(false)
  const [hasInk, setHasInk] = useState(false)

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const rect = canvas.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr)
      canvas.height = Math.round(rect.height * dpr)
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const sx = canvas.width / SIGNATURE_VIEWBOX.w
    const sy = canvas.height / SIGNATURE_VIEWBOX.h
    ctx.setTransform(sx, 0, 0, sy, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 2.6
    ctx.strokeStyle = getComputedStyle(canvas).color || '#0E2A33'
    const path = new Path2D(strokesToPath(strokes.current) || 'M 0 0')
    ctx.stroke(path)
  }, [])

  useEffect(() => {
    redraw()
    const onResize = () => redraw()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [redraw])

  const toPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * SIGNATURE_VIEWBOX.w,
      y: ((e.clientY - rect.top) / rect.height) * SIGNATURE_VIEWBOX.h,
    }
  }

  const emit = () => {
    const path = strokesToPath(strokes.current)
    setHasInk(path.length > 0)
    onChange(path)
  }

  const clear = () => {
    strokes.current = []
    redraw()
    emit()
  }

  return (
    <div className="space-y-2">
      <div
        className={cn(
          'relative overflow-hidden rounded-[18px] border border-dashed bg-bone-50 transition-colors duration-mh-fast',
          hasInk ? 'border-sage-500/40' : 'border-bone-300',
          disabled && 'opacity-60',
        )}
      >
        <canvas
          ref={canvasRef}
          aria-label={label}
          role="img"
          className="block h-[160px] w-full touch-none text-ink-700 sm:h-[180px]"
          style={{ cursor: disabled ? 'not-allowed' : 'crosshair' }}
          onPointerDown={(e) => {
            if (disabled) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drawing.current = true
            strokes.current.push([toPoint(e)])
            redraw()
          }}
          onPointerMove={(e) => {
            if (!drawing.current || disabled) return
            const stroke = strokes.current[strokes.current.length - 1]
            const p = toPoint(e)
            const prev = stroke[stroke.length - 1]
            if (Math.hypot(p.x - prev.x, p.y - prev.y) < 1.2) return
            stroke.push(p)
            redraw()
          }}
          onPointerUp={() => {
            if (!drawing.current) return
            drawing.current = false
            emit()
          }}
          onPointerCancel={() => {
            drawing.current = false
            emit()
          }}
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-6 bottom-9 border-b border-ink-700/15" />
        {!hasInk && (
          <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-ink-300">
            <PenLine size={16} strokeWidth={1.5} />
            {label}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between">
        <span className="mono-label">assinatura eletrônica · registrada com data, hora e IP</span>
        <button type="button" onClick={clear} disabled={!hasInk || disabled} className="cc-btn-ghost !px-2 !py-1 !text-xs">
          <Eraser size={13} strokeWidth={1.5} />
          Limpar
        </button>
      </div>
    </div>
  )
}

/** Render somente-leitura de uma assinatura salva. */
export function SignatureView({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox={`0 0 ${SIGNATURE_VIEWBOX.w} ${SIGNATURE_VIEWBOX.h}`} className={cn('h-auto w-full text-ink-700', className)} role="img" aria-label="Assinatura">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
