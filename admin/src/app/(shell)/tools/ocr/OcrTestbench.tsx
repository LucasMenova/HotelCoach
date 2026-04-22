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
          className={`cc-card p-6 cursor-pointer transition border-2 border-dashed ${
            dragOver ? 'border-sage-500 bg-sage-50/40' : 'border-bone-200'
          } flex flex-col items-center justify-center text-center min-h-[240px]`}
        >
          {preview ? (
            <div className="relative w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview}
                alt="preview"
                className="max-h-56 w-full object-contain rounded"
              />
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  reset()
                }}
                className="absolute top-1 right-1 bg-ink-700/70 text-bone-50 rounded-full p-1 hover:bg-ink-700"
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </div>
          ) : (
            <>
              <Upload size={28} strokeWidth={1.5} className="text-bone-400 mb-3" />
              <p className="font-display text-[16px] italic text-ink-700 mb-1">
                Arrasta ou clique.
              </p>
              <p className="text-[11.5px] text-cc-text-muted leading-relaxed max-w-[220px]">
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
          <p className="mt-3 text-[11.5px] font-mono text-bone-500 inline-flex items-center gap-2">
            <Loader2 size={11} strokeWidth={1.5} className="animate-spin" />
            Chamando Claude Vision…
          </p>
        ) : null}
      </div>

      {/* Output */}
      <div className="space-y-4 min-w-0">
        {error ? (
          <div className="cc-card p-5 border-l-4 border-l-clay-500">
            <p className="cc-kicker text-clay-500 mb-1">erro</p>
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
                <FileImage size={13} strokeWidth={1.5} className="text-ink-300" />
                <span className="cc-kicker">parsed</span>
                {parsed?.confidence ? (
                  <span
                    className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded border ${
                      parsed.confidence === 'high'
                        ? 'text-sage-600 bg-sage-50 border-sage-100'
                        : parsed.confidence === 'medium'
                        ? 'text-clay-400 bg-clay-50 border-clay-100'
                        : 'text-clay-500 bg-clay-50 border-clay-200'
                    }`}
                  >
                    confidence: {parsed.confidence}
                  </span>
                ) : null}
                <span className="ml-auto text-[10.5px] font-mono text-bone-500">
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
                <p className="text-[12px] text-clay-500 font-mono">
                  JSON parse falhou: {result.parseError}
                </p>
              )}

              {parsed?.items && parsed.items.length > 0 ? (
                <div className="mt-5 pt-4 border-t border-cc-border">
                  <p className="cc-kicker mb-2">itens</p>
                  <ul className="space-y-1 text-[12px]">
                    {parsed.items.map((it, i) => (
                      <li key={i} className="flex justify-between">
                        <span className="text-ink-500">
                          {it.quantity}× {it.name}
                        </span>
                        <span className="font-mono text-bone-500">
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
              <summary className="cursor-pointer cc-kicker">
                resposta bruta do modelo ({result.model ?? 'unknown'})
              </summary>
              <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap mt-3 text-ink-500 max-h-96 overflow-auto">
                {result.rawResponse}
              </pre>
            </details>
          </>
        ) : !error ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Envia uma imagem pra começar.
            </p>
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
      <p className="text-[14px] text-ink-700 font-display italic">{children}</p>
    </div>
  )
}
