'use client'

/**
 * Leitura de recibo/NF por OCR → despesa.
 *
 * 1. Foto ou PDF vai para /api/ocr (Claude, servidor) e para o storage
 *    finance-receipts/<property_id>/<aaaa-mm>/<uuid>.<ext>
 * 2. Campos lidos ficam editáveis (fornecedor, CNPJ, data, valor, categoria)
 * 3. expense_create_from_receipt cria a despesa, liga o recibo, reconhece o
 *    fornecedor pelo CNPJ e sugere a categoria
 */
import { useEffect, useRef, useState } from 'react'
import { Camera, FileImage, Loader2, ScanLine, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { getBcpLocaleNow } from '@/lib/utils'

type OcrResult = {
  cnpj?: string | null
  nomeEstabelecimento?: string | null
  dataEmissao?: string | null
  numeroNF?: string | null
  valorTotal?: number | null
  formaPagamento?: string | null
  itens?: Array<{ descricao: string; quantidade?: number | null; valorUnitario?: number | null; valorTotal?: number | null }>
  erro?: string
}

type RecentReceipt = { id: string; issuer_name: string | null; total: number; issued_on: string; category: string | null; created_by_name: string | null }

const CATEGORIES = ['Alimentação', 'Limpeza', 'Manutenção', 'Lavanderia', 'Amenities', 'Transporte', 'Utilidades',
  'Marketing', 'Tecnologia', 'Energia', 'Água', 'Internet', 'Seguros', 'Pessoal', 'Imposto', 'Outros']

const BUCKET = 'finance-receipts'

function toIsoDate(br?: string | null): string {
  if (!br) return new Date().toISOString().slice(0, 10)
  const m = br.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : new Date().toISOString().slice(0, 10)
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  let binary = ''
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)))
  return btoa(binary)
}

export function ReceiptOcrModal({
  open, onClose, onCreated, propertyId,
}: { open: boolean; onClose: () => void; onCreated: () => void | Promise<void>; propertyId: string | undefined }) {
  const { tt } = useTheme()
  const inputRef = useRef<HTMLInputElement>(null)
  const [stage, setStage] = useState<'pick' | 'reading' | 'review' | 'saving'>('pick')
  const [ocr, setOcr] = useState<OcrResult | null>(null)
  const [path, setPath] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentReceipt[]>([])
  const [form, setForm] = useState({ supplier_name: '', cnpj: '', date: '', amount: '', category: 'Outros', description: '' })

  useEffect(() => {
    if (!open || !propertyId) return
    let alive = true
    void supabase.rpc('expense_receipts_recent', { p_property_id: propertyId }).then(({ data }) => {
      if (alive) setRecent(((data as { receipts?: RecentReceipt[] } | null)?.receipts) ?? [])
    })
    return () => { alive = false }
  }, [open, propertyId])

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  function reset() {
    setStage('pick'); setOcr(null); setPath(null); setPreviewUrl(null)
    setForm({ supplier_name: '', cnpj: '', date: '', amount: '', category: 'Outros', description: '' })
  }

  async function handleFile(file: File) {
    if (!propertyId) return
    if (file.size > 10 * 1024 * 1024) { toast.error(tt('ocr.tooBig', 'Arquivo acima de 10 MB.')); return }
    setStage('reading')
    if (file.type.startsWith('image/')) setPreviewUrl(URL.createObjectURL(file))
    try {
      const ext = (file.name.split('.').pop() || (file.type === 'application/pdf' ? 'pdf' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '')
      const storagePath = `${propertyId}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`
      const isPdf = file.type === 'application/pdf'
      const ocrReq = isPdf
        ? fetch('/api/ocr', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: await fileToBase64(file), mediaType: 'application/pdf', type: 'invoice' }),
          })
        : (() => { const fd = new FormData(); fd.append('file', file); fd.append('type', 'invoice'); return fetch('/api/ocr', { method: 'POST', body: fd }) })()

      const [ocrRes, upRes] = await Promise.all([
        ocrReq,
        supabase.storage.from(BUCKET).upload(storagePath, file, { contentType: file.type || 'application/octet-stream', upsert: false }),
      ])
      if (!upRes.error) setPath(storagePath)
      const body = await ocrRes.json().catch(() => ({})) as { result?: OcrResult; error?: string }
      const result = body.result ?? {}
      if (!ocrRes.ok || result.erro) {
        toast.error(result.erro ?? body.error ?? tt('ocr.readError', 'Não foi possível ler o recibo. Preencha os campos.'))
      }
      setOcr(result)
      const items = (result.itens ?? []).map(i => i.descricao).filter(Boolean).slice(0, 4).join(', ')
      setForm({
        supplier_name: result.nomeEstabelecimento ?? '',
        cnpj: result.cnpj ?? '',
        date: toIsoDate(result.dataEmissao),
        amount: result.valorTotal != null ? String(result.valorTotal) : '',
        category: 'Outros',
        description: [result.nomeEstabelecimento, result.numeroNF ? `NF ${result.numeroNF}` : null, items].filter(Boolean).join(' · '),
      })
      setStage('review')
    } catch {
      toast.error(tt('ocr.readError', 'Não foi possível ler o recibo. Preencha os campos.'))
      setOcr({})
      setStage('review')
    }
  }

  async function save() {
    if (!propertyId) return
    setStage('saving')
    try {
      const overrides = {
        supplier_name: form.supplier_name, cnpj: form.cnpj, date: form.date,
        amount: form.amount.replace(',', '.'), description: form.description,
        category: form.category === 'Outros' ? '' : form.category,
      }
      const { data, error } = await supabase.rpc('expense_create_from_receipt', {
        p_property_id: propertyId, p_ocr: ocr ?? {}, p_overrides: overrides, p_storage_path: path,
      })
      const r = data as { ok: boolean; error?: string; category?: string; supplier_matched?: boolean } | null
      if (error || !r?.ok) {
        toast.error(r?.error === 'amount_required' ? tt('ocr.amountRequired', 'Informe o valor.')
          : r?.error === 'future_date' ? tt('ocr.futureDate', 'Data no futuro.')
          : tt('ocr.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        setStage('review')
        return
      }
      toast.success(`${tt('ocr.created', 'Despesa registrada')} · ${r.category}${r.supplier_matched ? ` · ${tt('ocr.supplierMatched', 'fornecedor reconhecido')}` : ''}`)
      reset()
      await onCreated()
    } catch {
      setStage('review')
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(f => ({ ...f, [k]: e.target.value }))
  const busy = stage === 'reading' || stage === 'saving'

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : () => { reset(); onClose() }}
      title={tt('ocr.title', 'Ler recibo')}
      size="md"
      footer={stage === 'review' || stage === 'saving' ? (
        <div className="flex justify-end gap-2">
          <button type="button" onClick={reset} disabled={busy} className="cc-btn-ghost">{tt('ocr.another', 'Outro arquivo')}</button>
          <button type="button" onClick={save} disabled={busy || !form.amount} className="cc-btn-primary">
            {stage === 'saving' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Check size={14} strokeWidth={1.5} />}
            {tt('ocr.create', 'Registrar despesa')}
          </button>
        </div>
      ) : undefined}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf,.heic,.heif"
        capture="environment"
        className="sr-only"
        onChange={e => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = '' }}
      />
      {stage === 'pick' && (
        <div className="space-y-4">
          <button type="button" onClick={() => inputRef.current?.click()}
            className="w-full rounded-[14px] border border-dashed border-bone-300 px-4 py-8 flex flex-col items-center gap-2 text-ink-500 transition-colors duration-mh-fast ease-mh hover:border-sage-400 hover:text-mh-brand">
            <Camera size={22} strokeWidth={1.5} />
            <span className="text-sm font-medium">{tt('ocr.pick', 'Fotografar ou escolher arquivo')}</span>
            <span className="mono-label">JPG · PNG · HEIC · PDF · 10 MB</span>
          </button>
          {recent.length > 0 && (
            <div>
              <p className="kicker mb-2">{tt('ocr.recent', 'Últimos recibos')}</p>
              <ul className="divide-y divide-cc-border rounded-[14px] border border-cc-border">
                {recent.slice(0, 5).map(r => (
                  <li key={r.id} className="px-3 py-2 flex items-center justify-between text-[13px]">
                    <span className="text-ink-700 truncate">{r.issuer_name ?? tt('ocr.receipt', 'Recibo')} <span className="mono-label">· {r.category}</span></span>
                    <span className="font-mono tabular-nums text-ink-500">
                      {Number(r.total).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {stage === 'reading' && (
        <div className="py-10 flex flex-col items-center gap-3 text-ink-500" aria-busy="true">
          <ScanLine size={24} strokeWidth={1.5} className="animate-pulse" />
          <p className="text-sm">{tt('ocr.reading', 'Lendo o recibo…')}</p>
        </div>
      )}
      {(stage === 'review' || stage === 'saving') && (
        <div className="space-y-3">
          <div className="flex gap-3 items-start">
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt={tt('ocr.preview', 'Recibo')} className="h-24 w-20 object-cover rounded-[10px] border border-cc-border" />
            ) : (
              <span className="h-24 w-20 rounded-[10px] border border-cc-border flex items-center justify-center text-ink-300"><FileImage size={20} strokeWidth={1.5} /></span>
            )}
            <p className="mono-label !normal-case !tracking-normal">
              {path ? tt('ocr.stored', 'Arquivo guardado no cofre financeiro.') : tt('ocr.notStored', 'Arquivo não foi guardado; a despesa fica sem anexo.')}
              {ocr?.formaPagamento ? ` · ${ocr.formaPagamento}` : ''}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block col-span-2"><span className="cc-label">{tt('ocr.supplier', 'Estabelecimento')}</span>
              <input value={form.supplier_name} onChange={set('supplier_name')} className="input" /></label>
            <label className="block"><span className="cc-label">CNPJ</span>
              <input value={form.cnpj} onChange={set('cnpj')} className="input font-mono" /></label>
            <label className="block"><span className="cc-label">{tt('ocr.date', 'Emissão')}</span>
              <input type="date" value={form.date} onChange={set('date')} className="input font-mono" /></label>
            <label className="block"><span className="cc-label">{tt('ocr.amount', 'Valor')}</span>
              <input value={form.amount} onChange={set('amount')} inputMode="decimal" className="input font-mono" /></label>
            <label className="block"><span className="cc-label">{tt('ocr.category', 'Categoria')}</span>
              <select value={form.category} onChange={set('category')} className="input">
                {CATEGORIES.map(c => <option key={c} value={c}>{c === 'Outros' ? tt('ocr.autoCategory', 'Sugerir automaticamente') : c}</option>)}
              </select></label>
            <label className="block col-span-2"><span className="cc-label">{tt('ocr.description', 'Descrição')}</span>
              <input value={form.description} onChange={set('description')} className="input" /></label>
          </div>
        </div>
      )}
    </Modal>
  )
}
