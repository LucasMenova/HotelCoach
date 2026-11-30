'use client'

/**
 * DocumentCapture — foto do documento no check-in online.
 *
 * Câmera traseira no celular (capture="environment") ou arquivo no
 * computador. Comprime no navegador (lado maior 1600 px, JPEG 0,82) antes
 * de enviar para /api/checkin/[token]/document, que grava no bucket
 * privado com retenção curta. A prévia fica só na memória desta aba.
 */
import { useEffect, useRef, useState } from 'react'
import { Camera, Check, IdCard, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { checkinError, type CheckinSteps } from './types'

type Side = 'document_front' | 'document_back'

async function compressImage(file: File): Promise<Blob> {
  const MAX = 1600
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('decode'))
      el.src = url
    })
    const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(img, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file
  } finally {
    URL.revokeObjectURL(url)
  }
}

function SideCard({
  token, side, title, hint, done, onUploaded, optional,
}: {
  token: string
  side: Side
  title: string
  hint: string
  done: boolean
  optional?: boolean
  onUploaded: (steps?: CheckinSteps) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(done)

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  const pick = async (file: File | undefined) => {
    if (!file) return
    if (!/^image\//.test(file.type)) {
      setError(checkinError('invalid_type'))
      return
    }
    setError(null)
    setBusy(true)
    const blob = await compressImage(file)
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old)
      return URL.createObjectURL(blob)
    })
    const fd = new FormData()
    fd.append('kind', side)
    fd.append('file', blob, side === 'document_front' ? 'frente.jpg' : 'verso.jpg')
    try {
      const res = await fetch(`/api/checkin/${encodeURIComponent(token)}/document`, { method: 'POST', body: fd })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; steps?: CheckinSteps }
      if (!res.ok || !json.ok) {
        setError(checkinError(json.error, 'Não foi possível enviar a foto. Tente de novo em um momento.'))
        setBusy(false)
        return
      }
      setSent(true)
      setBusy(false)
      onUploaded(json.steps)
    } catch {
      setError('Sem conexão. Tente de novo em um momento.')
      setBusy(false)
    }
  }

  return (
    <div className={cn('rounded-[18px] border p-4 transition-colors duration-mh-fast', sent ? 'border-sage-500/30 bg-sage-500/[0.05]' : 'border-bone-200')}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-ink-700">
            {title}
            {optional && <span className="font-normal text-ink-400"> · opcional</span>}
          </p>
          <p className="mt-0.5 text-[12px] text-ink-400">{hint}</p>
        </div>
        {sent && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-status-ready-text">
            <Check size={12} strokeWidth={1.5} />
            Enviada
          </span>
        )}
      </div>

      {preview && (
        <div className="mt-3 overflow-hidden rounded-[14px] border border-bone-200 bg-bone-100">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt={`Prévia · ${title}`} className="max-h-56 w-full object-contain" />
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[12px] text-status-alert-text">
          {error}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className={cn('mt-3', sent ? 'cc-btn-ghost !px-0 !text-xs' : 'cc-btn-secondary !text-sm')}>
        {busy ? (
          <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
        ) : sent ? (
          <RefreshCw size={13} strokeWidth={1.5} />
        ) : (
          <Camera size={14} strokeWidth={1.5} />
        )}
        {busy ? 'Enviando…' : sent ? 'Trocar foto' : 'Fotografar ou escolher'}
      </button>
    </div>
  )
}

export function DocumentCapture({
  token, frontDone, retentionHours, required, onUploaded,
}: {
  token: string
  frontDone: boolean
  retentionHours: number
  required: boolean
  onUploaded: (steps?: CheckinSteps) => void
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 rounded-[14px] border border-bone-200 bg-bone-100/70 px-4 py-3 text-[13px] text-ink-500">
        <ShieldCheck size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-600" />
        <p>
          Só a recepção vê a foto, por acesso registrado. Ela é apagada automaticamente {retentionHours} horas depois da data de
          chegada.
        </p>
      </div>
      <SideCard
        token={token}
        side="document_front"
        title="Frente do documento"
        hint="RG, CNH ou passaporte · sem reflexo, com os quatro cantos visíveis"
        done={frontDone}
        optional={!required}
        onUploaded={onUploaded}
      />
      <SideCard token={token} side="document_back" title="Verso" hint="Para RG e CNH" done={false} optional onUploaded={onUploaded} />
      <p className="mono-label inline-flex items-center gap-1.5">
        <IdCard size={12} strokeWidth={1.5} />
        jpg, png ou webp · até 8 MB
      </p>
    </div>
  )
}
