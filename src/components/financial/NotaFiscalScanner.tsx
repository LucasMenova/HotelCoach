'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { Camera, X, RotateCcw, Check, Loader2, Receipt, Upload, Zap } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { tryCompressImage, uploadRawFile, parseDataUrl } from '@/lib/image-utils'
import { useTheme } from '@/contexts/ThemeContext'
import toast from 'react-hot-toast'

interface ParsedNotaFiscal {
  cnpj: string
  fornecedor: string
  dataEmissao: string
  valorTotal: number
  formaPagamento?: string
  itens: { descricao: string; quantidade: number | null; valorUnitario: number | null; valorTotal: number | null }[]
  numeroNota: string
  raw?: string
}

type ScanStep = 'idle' | 'camera' | 'processing' | 'review' | 'saved'

export default function NotaFiscalScanner() {
  const { t } = useTheme()
  const [step, setStep] = useState<ScanStep>('idle')
  const [capturedImage, setCapturedImage] = useState<string | null>(null)
  const [parsedData, setParsedData] = useState<ParsedNotaFiscal | null>(null)
  const [savedNotas, setSavedNotas] = useState<ParsedNotaFiscal[]>([])

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }
  }, [])

  const startCamera = useCallback(async () => {
    stopCamera()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      streamRef.current = stream
      if (videoRef.current) videoRef.current.srcObject = stream
      setStep('camera')
    } catch {
      toast.error(t('ocr.cameraError') || 'Não foi possível acessar a câmera.')
    }
  }, [stopCamera, t])

  useEffect(() => () => stopCamera(), [stopCamera])

  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return
    const video = videoRef.current
    const canvas = canvasRef.current
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0)
    const imageData = canvas.toDataURL('image/jpeg', 0.92)
    setCapturedImage(imageData)
    stopCamera()
    processImage(imageData)
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
      if (isPdf) {
        setCapturedImage(null)
        processPdf(dataUrl)
      } else {
        setCapturedImage(dataUrl)
        processImage(dataUrl, file)
      }
    }
    reader.readAsDataURL(file)
  }

  const processPdf = async (dataUrl: string) => {
    setStep('processing')
    try {
      const base64 = dataUrl.split(',')[1]
      const res = await fetch('/api/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: base64, mediaType: 'application/pdf', type: 'invoice' }),
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.status === 413 ? 'PDF muito grande. Máximo ~4MB.' : `Erro ${res.status}` }))
        throw new Error(err.error || `HTTP ${res.status}`)
      }

      const { result } = await res.json()

      if (result?.erro) { toast.error(result.erro); setStep('idle'); return }

      const parsed: ParsedNotaFiscal = {
        cnpj: result.cnpj || '',
        fornecedor: result.nomeEstabelecimento || 'Não identificado',
        dataEmissao: result.dataEmissao || new Date().toLocaleDateString('pt-BR'),
        valorTotal: typeof result.valorTotal === 'number' ? result.valorTotal : 0,
        formaPagamento: result.formaPagamento || undefined,
        numeroNota: result.numeroNF || '',
        itens: Array.isArray(result.itens) ? result.itens : [],
      }
      setParsedData(parsed)
      setStep('review')
    } catch (err) {
      console.error('PDF OCR Error:', err)
      toast.error(err instanceof Error ? err.message : 'Erro ao processar PDF.')
      setStep('idle')
    }
  }

  const handleOcrResult = (result: Record<string, unknown>) => {
    if (result?.erro) { toast.error(String(result.erro)); setStep('idle'); return }
    const parsed: ParsedNotaFiscal = {
      cnpj: String(result.cnpj || ''),
      fornecedor: String(result.nomeEstabelecimento || 'Não identificado'),
      dataEmissao: String(result.dataEmissao || new Date().toLocaleDateString('pt-BR')),
      valorTotal: typeof result.valorTotal === 'number' ? result.valorTotal : 0,
      formaPagamento: result.formaPagamento ? String(result.formaPagamento) : undefined,
      numeroNota: String(result.numeroNF || ''),
      itens: Array.isArray(result.itens) ? result.itens : [],
    }
    setParsedData(parsed)
    setStep('review')
  }

  const processImage = async (dataUrl: string, file?: File) => {
    setStep('processing')
    try {
      const compressed = await tryCompressImage(dataUrl, { maxWidth: 1600, file })

      if (compressed) {
        const { base64, mediaType } = parseDataUrl(compressed)
        const res = await fetch('/api/ocr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: base64, mediaType, type: 'invoice' }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `Erro ${res.status}` }))
          throw new Error(err.error || `HTTP ${res.status}`)
        }
        const { result } = await res.json()
        handleOcrResult(result)
        return
      }

      if (file) {
        const { result } = await uploadRawFile(file, 'invoice')
        handleOcrResult(result as Record<string, unknown>)
        return
      }

      throw new Error('Formato não suportado.')
    } catch (err) {
      console.error('OCR Error:', err)
      toast.error(err instanceof Error ? err.message : 'Erro ao processar a imagem.')
      setStep('idle')
    }
  }

  const saveNotaFiscal = () => {
    if (!parsedData) return
    setSavedNotas(prev => [parsedData, ...prev])
    toast.success(t('ocr.registered'))
    setStep('saved')
    setTimeout(() => { setStep('idle'); setCapturedImage(null); setParsedData(null) }, 1500)
  }

  const reset = () => {
    stopCamera()
    setStep('idle')
    setCapturedImage(null)
    setParsedData(null)
  }

  return (
    <div className="space-y-5">
      {step === 'idle' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={() => { setStep('camera'); startCamera() }}
              className="card-luxury p-6 flex flex-col items-center gap-3 hover:border-sage-300 transition-colors cursor-pointer group"
            >
              <div className="w-14 h-14 rounded-2xl bg-sage-50 flex items-center justify-center group-hover:bg-sage-100 transition-colors">
                <Camera size={24} strokeWidth={1.5} className="text-sage-500" />
              </div>
              <div className="text-center">
                <p className="font-medium text-ink-600 text-sm">{t('ocr.scanCamera')}</p>
                <p className="text-xs text-ink-400 mt-0.5">{t('ocr.pointReceipt')}</p>
              </div>
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              className="card-luxury p-6 flex flex-col items-center gap-3 hover:border-sage-300 transition-colors cursor-pointer group"
            >
              <div className="w-14 h-14 rounded-2xl bg-bone-100 flex items-center justify-center group-hover:bg-bone-200 transition-colors">
                <Upload size={24} strokeWidth={1.5} className="text-bone-500" />
              </div>
              <div className="text-center">
                <p className="font-medium text-ink-600 text-sm">{t('ocr.uploadPhoto')}</p>
                <p className="text-xs text-ink-400 mt-0.5">Foto ou PDF (NF-e)</p>
              </div>
            </button>
          </div>

          <input ref={fileInputRef} type="file" accept="image/*,.heic,.heif,.pdf,application/pdf" className="hidden" onChange={handleFileUpload} />

          {savedNotas.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium text-ink-500">{t('ocr.recentScans')}</h3>
              {savedNotas.map((nota, idx) => (
                <div key={idx} className="card-luxury p-4 flex items-center gap-4">
                  <div className="w-10 h-10 bg-sage-50 rounded-xl flex items-center justify-center flex-shrink-0">
                    <Receipt size={16} strokeWidth={1.5} className="text-sage-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-ink-600 truncate">{nota.fornecedor}</p>
                    <p className="text-xs text-ink-400">{nota.numeroNota ? `NF ${nota.numeroNota} · ` : ''}{nota.dataEmissao}</p>
                  </div>
                  <p className="font-medium text-ink-700 flex-shrink-0">{formatCurrency(nota.valorTotal)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {step === 'camera' && (
        <div className="relative">
          <div className="relative rounded-2xl overflow-hidden bg-black aspect-[3/4] max-h-[70vh]">
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute inset-8 border-2 border-white/40 rounded-xl" />
              <div className="absolute top-8 left-8 w-6 h-6 border-t-2 border-l-2 border-white rounded-tl-lg" />
              <div className="absolute top-8 right-8 w-6 h-6 border-t-2 border-r-2 border-white rounded-tr-lg" />
              <div className="absolute bottom-8 left-8 w-6 h-6 border-b-2 border-l-2 border-white rounded-bl-lg" />
              <div className="absolute bottom-8 right-8 w-6 h-6 border-b-2 border-r-2 border-white rounded-br-lg" />
              <div className="absolute bottom-12 left-0 right-0 text-center">
                <p className="text-white/80 text-xs font-medium bg-ink-700/30 inline-block px-3 py-1 rounded-full">
                  Centralize a nota fiscal no quadro
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-center gap-6 mt-4">
            <button onClick={reset} className="w-12 h-12 rounded-full bg-ink-100 flex items-center justify-center hover:bg-ink-200 transition-colors">
              <X size={20} strokeWidth={1.5} className="text-ink-500" />
            </button>
            <button onClick={capturePhoto} className="w-16 h-16 rounded-full bg-sage-500 flex items-center justify-center hover:bg-sage-600 transition-colors ring-4 ring-sage-200">
              <div className="w-12 h-12 rounded-full border-2 border-white" />
            </button>
            <button onClick={() => {}} className="w-12 h-12 rounded-full bg-ink-100 flex items-center justify-center hover:bg-ink-200 transition-colors">
              <RotateCcw size={20} strokeWidth={1.5} className="text-ink-500" />
            </button>
          </div>
          <canvas ref={canvasRef} className="hidden" />
        </div>
      )}

      {step === 'processing' && (
        <div className="card-luxury p-8 text-center">
          {capturedImage && (
            <div className="mb-6 rounded-xl overflow-hidden max-h-48 mx-auto w-fit">
              <img src={capturedImage} alt="Nota capturada" className="h-48 object-contain" />
            </div>
          )}
          {!capturedImage && (
            <div className="mb-6 w-16 h-16 bg-sage-50 rounded-2xl flex items-center justify-center mx-auto">
              <Receipt size={28} strokeWidth={1.5} className="text-sage-500" />
            </div>
          )}
          <Loader2 size={40} strokeWidth={1.5} className="text-sage-500 animate-spin mx-auto mb-4" />
          <h3 className="font-display text-lg text-ink-600 mb-2">
            {capturedImage ? 'Analisando com Claude Vision' : 'Lendo PDF com Claude Vision'}
          </h3>
          <p className="text-sm text-ink-400">{t('ocr.readingOCR')}</p>
        </div>
      )}

      {step === 'review' && parsedData && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-sage-50 flex items-center justify-center">
              <Zap size={18} strokeWidth={1.5} className="text-sage-500" />
            </div>
            <div>
              <h3 className="font-medium text-ink-600">{t('ocr.extractedData')}</h3>
              <p className="text-xs text-ink-400">{t('ocr.checkInfo')}</p>
            </div>
          </div>

          {capturedImage && (
            <div className="rounded-xl overflow-hidden max-h-40 mx-auto w-fit border border-bone-200">
              <img src={capturedImage} alt="Nota capturada" className="h-40 object-contain" />
            </div>
          )}

          <div className="card-luxury divide-y divide-bone-100">
            <div className="p-4 flex justify-between items-center">
              <span className="text-xs text-ink-400 uppercase tracking-wide">Fornecedor</span>
              <span className="text-sm font-medium text-ink-600">{parsedData.fornecedor}</span>
            </div>
            {parsedData.cnpj && (
              <div className="p-4 flex justify-between items-center">
                <span className="text-xs text-ink-400 uppercase tracking-wide">CNPJ</span>
                <span className="text-sm text-ink-500 font-mono">{parsedData.cnpj}</span>
              </div>
            )}
            {parsedData.numeroNota && (
              <div className="p-4 flex justify-between items-center">
                <span className="text-xs text-ink-400 uppercase tracking-wide">N° da Nota</span>
                <span className="text-sm text-ink-500 font-mono">{parsedData.numeroNota}</span>
              </div>
            )}
            <div className="p-4 flex justify-between items-center">
              <span className="text-xs text-ink-400 uppercase tracking-wide">Data</span>
              <span className="text-sm text-ink-500">{parsedData.dataEmissao}</span>
            </div>
            {parsedData.formaPagamento && (
              <div className="p-4 flex justify-between items-center">
                <span className="text-xs text-ink-400 uppercase tracking-wide">Pagamento</span>
                <span className="text-sm text-ink-500">{parsedData.formaPagamento}</span>
              </div>
            )}
            <div className="p-4 flex justify-between items-center">
              <span className="text-xs text-ink-400 uppercase tracking-wide">Valor Total</span>
              <span className="font-display text-xl text-ink-700">{formatCurrency(parsedData.valorTotal)}</span>
            </div>
          </div>

          {parsedData.itens.length > 0 && (
            <div className="card-luxury p-4">
              <h4 className="text-xs text-ink-400 uppercase tracking-wide mb-3">Itens Identificados</h4>
              <div className="space-y-2">
                {parsedData.itens.map((item, idx) => (
                  <div key={idx} className="flex justify-between items-center text-sm py-1.5 border-b border-bone-50 last:border-0">
                    <div className="flex-1 min-w-0">
                      <p className="text-ink-500 truncate">{item.descricao}</p>
                      {item.quantidade !== null && item.valorUnitario !== null && (
                        <p className="text-xs text-ink-400">{item.quantidade}x {formatCurrency(item.valorUnitario)}</p>
                      )}
                    </div>
                    {item.valorTotal !== null && (
                      <p className="font-medium text-ink-600 flex-shrink-0 ml-3">{formatCurrency(item.valorTotal)}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-3">
            <button onClick={reset} className="flex-1 py-3 rounded-xl border border-bone-200 text-ink-500 text-sm font-medium hover:bg-bone-50 transition-colors">
              {t('ocr.scanAgain')}
            </button>
            <button onClick={saveNotaFiscal} className="flex-1 py-3 rounded-xl bg-sage-500 text-white text-sm font-medium hover:bg-sage-600 transition-colors flex items-center justify-center gap-2">
              <Check size={16} strokeWidth={1.5} />
              {t('ocr.registerExpense')}
            </button>
          </div>
        </div>
      )}

      {step === 'saved' && (
        <div className="card-luxury p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-status-ready-soft flex items-center justify-center mx-auto mb-4">
            <Check size={28} strokeWidth={1.5} className="text-status-ready" />
          </div>
          <h3 className="font-display text-lg text-ink-600 mb-1">{t('ocr.registered')}</h3>
          <p className="text-sm text-ink-400">{t('ocr.addedToFinancial')}</p>
        </div>
      )}
    </div>
  )
}
