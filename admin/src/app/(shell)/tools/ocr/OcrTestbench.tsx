'use client'

import { useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { FileImage, Loader2, Upload, X } from 'lucide-react'

type OcrResponse = {
  parsed: unknown
  parseError: string | null
  rawResponse: string
  model?: string
  inputTokens?: number | null
  outputTokens?: number | null
  elapsedMs?: number
}

type ParsedReceipt = {
  amount?: number | null
  date?: string | null
  supplier?: string | null
  category?: string | null
  items?: Array<{ name: string; quantity: number; unit_price: number }> | null
  confidence?: 'high' | 'medium' | 'low'
  raw_text?: string
}

export function OcrTestbench() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<OcrResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  async function submit(file: File) {
    setPending(true)
    setError(null)
    setResult(null)
    // Preview
    const reader = new FileReader()
    reader.onload = () => setPreview(reader.result as string)
    reader.readAsDataURL(file)

    const form = new FormData()
    form.append('file', file)
    try {
      const res = await fetch('/api/ocr/run', { method: 'POST', body: form })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error ?? 'erro desconhecido')
        return
      }
      setResult(json as OcrResponse)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) submit(file)
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Arquivo precisa ser imagem')
      return
    }
    submit(file)
  }

  function reset() {
    setPreview(null)
    setResult(null)
    setError(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const parsed = (result?.parsed ?? null) as ParsedReceipt | null

  return (
    <div className="grid lg:grid-cols-[340px_1fr] gap-4">
      {/* Upload / preview */}
      <div>
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
          className={`cc-card p-6 cursor-pointer !border-2 !border-dashed ${
            dragOver ? '!border-sage-400 !bg-sage-500/10' : '!border-bone-300 hover:!border-sage-300'
          } flex flex-col items-center justify-center text-center min-h-[240px]`}
        >
          {preview ? (
            <div className="relative w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview}
                alt="preview"
                className="max-h-56 w-full object-contain rounded-[12px]"
              />
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  reset()
                }}
                className="absolute top-1.5 right-1.5 bg-ink-700/75 text-bone-50 rounded-full p-1.5 hover:bg-ink-700 transition-colors"
                aria-label="Remover imagem"
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <>
              <span className="w-12 h-12 rounded-full glass-subtle flex items-center justify-center mb-3">
                <Upload size={20} strokeWidth={1.5} className="text-sage-500" />
              </span>
              <p className="font-display text-[18px] text-ink-700 mb-1">
                Arraste ou clique<em className="text-clay-400 not-italic">.</em>
              </p>
              <p className="text-[11.5px] text-ink-400 leading-relaxed max-w-[220px]">
                JPG, PNG ou WebP · até 5 MB. Envia pro Claude Vision e mostra o JSON
                estruturado abaixo.
              </p>
            </>
          )}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={onPick}
          className="hidden"
        />
        {pending ? (
          <p className="mt-3 text-[11.5px] font-mono text-ink-400 inline-flex items-center gap-2">
            <Loader2 size={11} strokeWidth={1.5} className="animate-spin" />
            Chamando Claude Vision…
          </p>
        ) : null}
      </div>

      {/* Output */}
      <div className="space-y-4 min-w-0">
        {error ? (
          <div className="cc-card mh-edge-alert p-5 pl-6" role="alert">
            <p className="cc-kicker !text-alert-soft mb-1.5">erro</p>
            <pre className="text-[12px] font-mono text-ink-700 whitespace-pre-wrap leading-relaxed">
              {error}
            </pre>
          </div>
        ) : null}

        {result ? (
          <>
            {/* Parsed fields — structured view */}
            <div className="cc-card p-5">
              <div className="flex items-baseline gap-3 mb-4">
                <FileImage size={14} strokeWidth={1.5} className="text-sage-500 self-center" />
                <span className="cc-kicker">parsed</span>
                {parsed?.confidence ? (
                  <span
                    className={`mh-chip ${
                      parsed.confidence === 'high'
                        ? 'mh-chip-ok'
                        : parsed.confidence === 'medium'
                        ? 'mh-chip-warn'
                        : 'mh-chip-alert'
                    }`}
                  >
                    confidence: {parsed.confidence}
                  </span>
                ) : null}
                <span className="ml-auto text-[10.5px] font-mono text-ink-400 tabular-nums">
                  {result.inputTokens} in · {result.outputTokens} out ·{' '}
                  {result.elapsedMs}ms
                </span>
              </div>

              {parsed ? (
                <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                  <ParsedField label="valor">
                    {parsed.amount !== null && parsed.amount !== undefined
                      ? parsed.amount.toLocaleString('pt-BR', {
                          style: 'currency',
                          currency: 'BRL',
                        })
                      : '—'}
                  </ParsedField>
                  <ParsedField label="data">{parsed.date ?? '—'}</ParsedField>
                  <ParsedField label="fornecedor">{parsed.supplier ?? '—'}</ParsedField>
                  <ParsedField label="categoria">{parsed.category ?? '—'}</ParsedField>
                </div>
              ) : (
                <p className="text-[12px] text-alert-soft font-mono">
                  JSON parse falhou: {result.parseError}
                </p>
              )}

              {parsed?.items && parsed.items.length > 0 ? (
                <div className="mt-5 pt-4 border-t border-cc-border">
                  <p className="cc-kicker mb-2">itens</p>
                  <ul className="space-y-1 text-[12px]">
                    {parsed.items.map((it, i) => (
                      <li key={i} className="flex justify-between">
                        <span className="text-ink-700">
                          {it.quantity}× {it.name}
                        </span>
                        <span className="font-mono text-ink-400 tabular-nums">
                          R$ {it.unit_price.toFixed(2)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            {/* Raw model response */}
            <details className="cc-card p-5">
              <summary className="cursor-pointer cc-kicker hover:!text-ink-700">
                resposta bruta do modelo ({result.model ?? 'unknown'})
              </summary>
              <pre className="mh-code p-4 whitespace-pre-wrap mt-3 max-h-96 overflow-auto">
                {result.rawResponse}
              </pre>
            </details>
          </>
        ) : !error ? (
          <div className="cc-card p-6 text-center">
            <p className="font-display text-[18px] text-ink-700">Nenhuma imagem ainda.</p>
            <p className="mono-label mt-1">envie um recibo pra começar</p>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function ParsedField({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div>
      <p className="cc-kicker mb-1">{label}</p>
      <p className="text-[15px] text-ink-700 font-display">{children}</p>
    </div>
  )
}
