'use client'

/**
 * Termos + FNRH com assinatura em canvas (dedo ou caneta). Traço suavizado
 * por curvas quadráticas, densidade de pixel do aparelho e exportação PNG.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { ErrorNote, GhostButton, Kicker, Lead, Panel, PrimaryButton, SecondaryButton, Title } from './ui'

type Point = { x: number; y: number }

export function SignaturePad({
  guestName,
  termsText,
  onSubmit,
  onBack,
}: {
  guestName: string
  termsText: string
  onSubmit: (dataUrl: string, marketing: boolean) => Promise<string | null>
  onBack: () => void
}) {
  const { tt } = useTheme()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const points = useRef<Point[]>([])
  const [hasInk, setHasInk] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [marketing, setMarketing] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setup = useCallback(() => {
    const c = canvasRef.current
    if (!c) return
    const ratio = Math.max(1, window.devicePixelRatio || 1)
    const rect = c.getBoundingClientRect()
    c.width = Math.round(rect.width * ratio)
    c.height = Math.round(rect.height * ratio)
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#0E2A33'
    ctx.lineWidth = 2.6
    setHasInk(false)
  }, [])

  useEffect(() => {
    setup()
    const onResize = () => setup()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [setup])

  const pos = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = true
    points.current = [pos(e)]
    const ctx = e.currentTarget.getContext('2d')
    if (!ctx) return
    const p = points.current[0]
    ctx.beginPath()
    ctx.arc(p.x, p.y, 1.2, 0, Math.PI * 2)
    ctx.fillStyle = '#0E2A33'
    ctx.fill()
  }

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return
    const ctx = e.currentTarget.getContext('2d')
    if (!ctx) return
    const p = pos(e)
    const pts = points.current
    pts.push(p)
    if (pts.length < 3) return
    const [a, b, c] = pts.slice(-3)
    const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const m2 = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }
    ctx.beginPath()
    ctx.moveTo(m1.x, m1.y)
    ctx.quadraticCurveTo(b.x, b.y, m2.x, m2.y)
    ctx.stroke()
    if (!hasInk && pts.length > 6) setHasInk(true)
  }

  const up = () => {
    drawing.current = false
    points.current = []
  }

  const clear = () => {
    const c = canvasRef.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.restore()
    setHasInk(false)
  }

  const submit = async () => {
    const c = canvasRef.current
    if (!c || !hasInk || !accepted) return
    // Exporta com fundo claro (legível em qualquer visualizador).
    const out = document.createElement('canvas')
    out.width = c.width
    out.height = c.height
    const ctx = out.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#F7F2E8'
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.drawImage(c, 0, 0)
    setSending(true)
    setError(null)
    const err = await onSubmit(out.toDataURL('image/png'), marketing)
    setSending(false)
    if (err) setError(err)
  }

  return (
    <div className="space-y-6">
      <div>
        <Kicker className="mb-3">{tt('kiosk.sign.kicker', 'Termos e FNRH')}</Kicker>
        <Title>{tt('kiosk.sign.title', 'Leia e assine.')}</Title>
      </div>

      <Panel className="!p-5">
        <div className="max-h-[26vh] overflow-y-auto pr-2 font-sans text-[16px] leading-relaxed text-mob-marfim-muted">
          {termsText.split(/\n+/).map((p, i) => (
            <p key={i} className="mb-2 last:mb-0">
              {p}
            </p>
          ))}
        </div>
      </Panel>

      <div>
        <div className="relative h-[220px] w-full overflow-hidden rounded-[24px] bg-bone-50 ring-1 ring-white/20 sm:h-[260px]">
          <canvas
            ref={canvasRef}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onPointerLeave={up}
            className="absolute inset-0 h-full w-full touch-none"
            aria-label={tt('kiosk.sign.canvas', 'Área de assinatura')}
          />
          {!hasInk ? (
            <span className="pointer-events-none absolute inset-x-0 bottom-10 text-center font-display text-[22px] italic text-ink-300/60">
              {tt('kiosk.sign.placeholder', 'Assine aqui com o dedo')}
            </span>
          ) : null}
          <span className="pointer-events-none absolute inset-x-10 bottom-8 border-b border-ink-300/30" />
          <span className="pointer-events-none absolute bottom-2 left-10 font-mono text-[11px] uppercase tracking-[0.08em] text-ink-400/70">
            {guestName}
          </span>
        </div>
      </div>

      <div className="space-y-3">
        <CheckRow checked={accepted} onChange={setAccepted}>
          {tt('kiosk.sign.accept', 'Li e aceito os termos, as regras da casa e o registro na FNRH.')}
        </CheckRow>
        <CheckRow checked={marketing} onChange={setMarketing}>
          {tt('kiosk.sign.marketing', 'Quero receber novidades do hotel por e-mail ou WhatsApp (opcional).')}
        </CheckRow>
      </div>

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton onClick={submit} loading={sending} disabled={!hasInk || !accepted} className="flex-1 sm:flex-none">
          {tt('kiosk.sign.submit', 'Assinar e continuar')}
        </PrimaryButton>
        <SecondaryButton onClick={clear} disabled={sending || !hasInk} icon={<Eraser size={20} strokeWidth={1.5} />}>
          {tt('kiosk.sign.clear', 'Limpar')}
        </SecondaryButton>
        <GhostButton onClick={onBack} className="ml-auto" disabled={sending}>
          {tt('kiosk.back', 'Voltar')}
        </GhostButton>
      </div>
      <Lead className="!text-[14px] !text-mob-marfim-soft">
        {tt('kiosk.sign.note', 'A assinatura fica guardada com acesso restrito, como comprovante do aceite.')}
      </Lead>
    </div>
  )
}

function CheckRow({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label
      className={cn(
        'flex min-h-[60px] cursor-pointer items-center gap-4 rounded-[18px] border px-5 py-3 font-sans text-[17px] transition-colors duration-mh-fast ease-mh',
        checked ? 'border-sage-300/40 bg-sage-300/10 text-bone-100' : 'border-white/10 text-mob-marfim-muted',
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-6 w-6 shrink-0 cursor-pointer accent-clay-500"
      />
      <span>{children}</span>
    </label>
  )
}
