'use client'

/**
 * Leitura do QR da confirmação/pré-check-in pela câmera, com a API nativa
 * BarcodeDetector (Chrome/Android, Edge, Samsung). Sem suporte, avisa e o
 * hóspede digita o código.
 */
import { useEffect, useRef, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'

type Detected = { rawValue: string }
type Detector = { detect: (source: CanvasImageSource) => Promise<Detected[]> }
type DetectorCtor = new (opts: { formats: string[] }) => Detector

export function qrScanSupported(): boolean {
  return typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia
}

export function QrScanner({ onResult }: { onResult: (value: string) => void }) {
  const { tt } = useTheme()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<'starting' | 'live' | 'unavailable'>('starting')

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setInterval> | null = null
    let cancelled = false
    async function start() {
      if (!qrScanSupported()) {
        setState('unavailable')
        return
      }
      try {
        const Ctor = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector
        const detector = new Ctor({ formats: ['qr_code'] })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
        if (cancelled) return
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => undefined)
        }
        setState('live')
        timer = setInterval(async () => {
          const v = videoRef.current
          if (!v || v.readyState < 2) return
          try {
            const found = await detector.detect(v)
            const value = found[0]?.rawValue
            if (value) {
              if (timer) clearInterval(timer)
              timer = null
              onResult(value)
            }
          } catch {
            /* quadro ilegível — tenta no próximo */
          }
        }, 350)
      } catch {
        if (!cancelled) setState('unavailable')
      }
    }
    void start()
    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onResult])

  return (
    <div className="relative aspect-square w-full max-w-[420px] overflow-hidden rounded-[26px] bg-black/40 ring-1 ring-white/10">
      <video ref={videoRef} playsInline muted className={`h-full w-full -scale-x-100 object-cover ${state === 'live' ? '' : 'opacity-0'}`} />
      {state === 'live' ? (
        <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-[22px] border-2 border-bone-100/70">
          <ScanLine size={28} strokeWidth={1.5} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-pulse-gentle text-clay-300" />
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center px-8 text-center font-sans text-[17px] text-mob-marfim-muted">
          {state === 'starting'
            ? tt('kiosk.qr.starting', 'Abrindo a câmera…')
            : tt('kiosk.qr.unavailable', 'Leitura de QR indisponível neste aparelho. Use o sobrenome e o código.')}
        </div>
      )}
    </div>
  )
}
