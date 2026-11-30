'use client'

/**
 * Foto do documento: câmera (getUserMedia) com moldura de documento; sem
 * câmera ou sem permissão → envio de arquivo. A imagem é reduzida no
 * aparelho (máx. 1600 px, JPEG) e vai direto ao bucket privado; nada fica
 * salvo no navegador.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, ImageUp, RefreshCcw, ShieldCheck, SwitchCamera } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { ErrorNote, GhostButton, Lead, Panel, PrimaryButton, SecondaryButton, Title, Kicker } from './ui'

const MAX_SIDE = 1600

async function toJpeg(source: CanvasImageSource, w: number, h: number): Promise<Blob | null> {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85))
}

export function DocumentCapture({
  retentionHours,
  onSubmit,
  onBack,
}: {
  retentionHours: number
  onSubmit: (photo: Blob) => Promise<string | null>
  onBack: () => void
}) {
  const { tt } = useTheme()
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [cameraState, setCameraState] = useState<'starting' | 'live' | 'unavailable'>('starting')
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  useEffect(() => {
    if (photo) return
    let cancelled = false
    async function start() {
      setCameraState('starting')
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('unavailable')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => undefined)
        }
        setCameraState('live')
      } catch {
        if (!cancelled) setCameraState('unavailable')
      }
    }
    void start()
    return () => {
      cancelled = true
      stop()
    }
  }, [facing, photo, stop])

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  const capture = async () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const blob = await toJpeg(v, v.videoWidth, v.videoHeight)
    if (!blob) {
      setError(tt('kiosk.doc.captureFail', 'Não foi possível capturar. Tente de novo.'))
      return
    }
    stop()
    setPhoto(blob)
    setPreview(URL.createObjectURL(blob))
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      const bitmap = await createImageBitmap(file)
      const blob = await toJpeg(bitmap, bitmap.width, bitmap.height)
      bitmap.close()
      if (!blob) throw new Error('canvas')
      stop()
      setPhoto(blob)
      setPreview(URL.createObjectURL(blob))
    } catch {
      setError(tt('kiosk.doc.fileFail', 'Não foi possível ler a imagem. Tente outra foto.'))
    }
  }

  const retake = () => {
    setPhoto(null)
    setPreview(null)
    setError(null)
  }

  const send = async () => {
    if (!photo) return
    setSending(true)
    setError(null)
    const err = await onSubmit(photo)
    setSending(false)
    if (err) setError(err)
  }

  return (
    <div className="space-y-6">
      <div>
        <Kicker className="mb-3">{tt('kiosk.doc.kicker', 'Documento com foto')}</Kicker>
        <Title>{tt('kiosk.doc.title', 'Mostre seu documento.')}</Title>
        <Lead className="mt-3">
          {tt('kiosk.doc.lead', 'RG, CNH ou passaporte, com a foto virada para a câmera e dentro da moldura.')}
        </Lead>
      </div>

      <Panel className="!p-3 sm:!p-4">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[22px] bg-black/40">
          {preview ? (
            <img src={preview} alt={tt('kiosk.doc.previewAlt', 'Prévia do documento')} className="h-full w-full object-contain" />
          ) : (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className={`h-full w-full object-cover ${facing === 'user' ? '-scale-x-100' : ''} ${cameraState === 'live' ? '' : 'opacity-0'}`}
              />
              {cameraState === 'live' ? (
                <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="aspect-[1.586] w-[72%] rounded-[18px] border-2 border-dashed border-bone-100/70 shadow-[0_0_0_9999px_rgba(4,18,22,0.45)]" />
                </div>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <Camera size={34} strokeWidth={1.5} className="text-mob-marfim-soft" />
                  <p className="font-sans text-[17px] text-mob-marfim-muted">
                    {cameraState === 'starting'
                      ? tt('kiosk.doc.starting', 'Abrindo a câmera…')
                      : tt('kiosk.doc.noCamera', 'Câmera indisponível. Envie uma foto do documento.')}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </Panel>

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap items-center gap-3">
        {preview ? (
          <>
            <PrimaryButton onClick={send} loading={sending} className="flex-1 sm:flex-none">
              {tt('kiosk.doc.use', 'Usar esta foto')}
            </PrimaryButton>
            <SecondaryButton onClick={retake} disabled={sending} icon={<RefreshCcw size={20} strokeWidth={1.5} />}>
              {tt('kiosk.doc.retake', 'Refazer')}
            </SecondaryButton>
          </>
        ) : (
          <>
            {cameraState === 'live' ? (
              <PrimaryButton onClick={capture} icon={<Camera size={22} strokeWidth={1.5} />} className="flex-1 sm:flex-none">
                {tt('kiosk.doc.capture', 'Fotografar')}
              </PrimaryButton>
            ) : null}
            <SecondaryButton onClick={() => fileRef.current?.click()} icon={<ImageUp size={20} strokeWidth={1.5} />}>
              {tt('kiosk.doc.upload', 'Enviar foto')}
            </SecondaryButton>
            {cameraState === 'live' ? (
              <GhostButton
                onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                icon={<SwitchCamera size={18} strokeWidth={1.5} />}
              >
                {tt('kiosk.doc.switch', 'Trocar câmera')}
              </GhostButton>
            ) : null}
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            void onFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <GhostButton onClick={onBack} className="ml-auto" disabled={sending}>
          {tt('kiosk.back', 'Voltar')}
        </GhostButton>
      </div>

      <p className="flex items-start gap-2.5 font-sans text-[14px] leading-relaxed text-mob-marfim-soft">
        <ShieldCheck size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-300" />
        {tt('kiosk.doc.privacy', 'A imagem fica em área restrita à gerência e é apagada em')} {retentionHours}{' '}
        {tt('kiosk.doc.privacyHours', 'horas. Nada fica salvo neste aparelho.')}
      </p>
    </div>
  )
}
