'use client'

/**
 * /manager/settings/import — importador de onboarding.
 *
 * Traz hóspedes, tarifas e reservas futuras de outro PMS ou planilha.
 * Assistente: tipo e arquivo → mapear colunas → pré-visualizar →
 * simular (dry-run no servidor) → importar → (desfazer).
 *
 * O arquivo é lido no navegador (CSV ou XLSX, src/lib/onboarding-import).
 * RPCs (migration 123): import_batch_create (grava o lote e simula),
 * import_batch_validate, import_batch_commit (em blocos), import_batch_list,
 * import_batch_get, import_batch_rollback. Só owner/manager.
 * Reservas respeitam a disponibilidade (sem overbooking) e abrem folio.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle, AlertTriangle, ArrowLeft, ArrowRight, BedDouble, CalendarRange, CheckCircle2,
  Download, FileSpreadsheet, History, Loader2, PlayCircle, RefreshCw, RotateCcw, Upload, Users, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { PageTitle } from '@/components/shared/PageTitle'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { parseErrorMessage, readSpreadsheet, toCsv, type SheetData } from '@/lib/onboarding-import/parse'
import {
  FIELDS, KIND_META, autoMap, mapRow, missingRequired, quickCheck, templateRows, type ImportKind,
} from '@/lib/onboarding-import/fields'

type Step = 'pick' | 'map' | 'preview' | 'result'

type Issue = { field: string | null; code: string; message: string }

type BatchRow = {
  row_number: number
  status: string
  action: 'create' | 'update' | 'skip' | null
  data: Record<string, string>
  normalized: Record<string, unknown>
  errors: Issue[]
  warnings: Issue[]
  entity_id: string | null
}

type Batch = {
  id: string
  kind: ImportKind
  status: 'draft' | 'validated' | 'committing' | 'committed' | 'rolled_back' | 'failed'
  file_name: string | null
  source_system: string | null
  total_rows: number
  valid_rows: number
  warning_rows: number
  error_rows: number
  created_count: number
  updated_count: number
  skipped_count: number
  failed_count: number
  rolled_back_count: number
  kept_count: number
  created_at: string
  committed_at: string | null
  rolled_back_at: string | null
  can_rollback: boolean
  can_commit: boolean
  summary?: { plan?: { create: number; update: number; skip: number } }
  created_by_name?: string | null
}

type BatchDetail = { batch: Batch; counts: Record<string, number>; rows: BatchRow[] }

const KIND_ICON: Record<ImportKind, typeof Users> = { guests: Users, rates: CalendarRange, reservations: BedDouble }

const STATUS_LABEL: Record<string, string> = {
  pending: 'pendente', valid: 'pronta', warning: 'com aviso', error: 'com erro', created: 'criada',
  updated: 'atualizada', skipped: 'ignorada', failed: 'falhou', rolled_back: 'desfeita', kept: 'mantida',
}

const BATCH_STATUS_LABEL: Record<Batch['status'], string> = {
  draft: 'rascunho', validated: 'simulado', committing: 'importando', committed: 'importado',
  rolled_back: 'desfeito', failed: 'falhou',
}

const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'pick', label: 'Arquivo' },
  { id: 'map', label: 'Colunas' },
  { id: 'preview', label: 'Conferir' },
  { id: 'result', label: 'Simular e importar' },
]

const TH = 'px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400 border-b border-bone-200 text-left whitespace-nowrap'

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function downloadCsv(name: string, rows: string[][]) {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function rpcError(e: { message?: string; code?: string } | null, fallback = 'IMP-500'): string {
  if (e?.code === '42501' || /forbidden/.test(e?.message ?? '')) return 'Só dono ou gerente pode importar.'
  return `Não foi possível concluir. Tente de novo em um momento. código · ${e?.code ?? fallback}`
}

function StatusChip({ status }: { status: string }) {
  const tone =
    status === 'error' || status === 'failed'
      ? 'bg-status-alert-soft border-status-alert-border text-status-alert-text'
      : status === 'warning' || status === 'kept'
        ? 'bg-status-attention-soft border-status-attention-border text-status-attention-text'
        : status === 'valid' || status === 'created' || status === 'updated' || status === 'committed'
          ? 'bg-status-ready-soft border-status-ready-border text-status-ready-text'
          : 'bg-bone-100 border-bone-200 text-ink-500'
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em]', tone)}>
      {STATUS_LABEL[status] ?? BATCH_STATUS_LABEL[status as Batch['status']] ?? status}
    </span>
  )
}

export default function OnboardingImportPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [history, setHistory] = useState<Batch[]>([])
  const [historyError, setHistoryError] = useState<string | null>(null)

  const [step, setStep] = useState<Step>('pick')
  const [kind, setKind] = useState<ImportKind>('guests')
  const [fileName, setFileName] = useState<string | null>(null)
  const [sourceSystem, setSourceSystem] = useState('')
  const [sheet, setSheet] = useState<SheetData | null>(null)
  const [parsing, setParsing] = useState(false)
  const [parseError, setParseError] = useState<string | null>(null)
  const [map, setMap] = useState<Record<string, string>>({})

  const [detail, setDetail] = useState<BatchDetail | null>(null)
  const [busy, setBusy] = useState<null | 'simulate' | 'commit' | 'rollback' | 'revalidate' | 'open'>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [filter, setFilter] = useState<'all' | 'problems' | 'warning' | 'ready'>('all')
  const fileInput = useRef<HTMLInputElement>(null)

  // ── dados ─────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('import_batch_list', { p_property_id: propertyId, p_limit: 30 })
      if (error) setHistoryError(rpcError(error, 'IMP-LIST'))
      else {
        setHistory((data as Batch[]) ?? [])
        setHistoryError(null)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const fetchDetail = useCallback(async (batchId: string) => {
    const { data, error } = await supabase.rpc('import_batch_get', {
      p_batch_id: batchId, p_status: 'all', p_limit: 1000, p_offset: 0,
    })
    const r = data as ({ ok: boolean } & BatchDetail) | null
    if (error || !r?.ok) {
      toast.error(rpcError(error, 'IMP-GET'))
      return null
    }
    setDetail({ batch: r.batch, counts: r.counts, rows: r.rows })
    return r
  }, [])

  // ── arquivo ───────────────────────────────────────────────────────
  const reset = useCallback(() => {
    setStep('pick')
    setFileName(null)
    setSheet(null)
    setMap({})
    setDetail(null)
    setParseError(null)
    setProgress(null)
    setFilter('all')
    if (fileInput.current) fileInput.current.value = ''
  }, [])

  const onFile = async (file: File) => {
    setParsing(true)
    setParseError(null)
    try {
      const s = await readSpreadsheet(file)
      if (s.columns.length === 0 || s.rows.length === 0) {
        setParseError('O arquivo não tem linhas além do cabeçalho.')
        return
      }
      setFileName(file.name)
      setSheet(s)
      setMap(autoMap(kind, s.columns))
      setStep('map')
    } catch (e) {
      setParseError(parseErrorMessage(e))
    } finally {
      setParsing(false)
    }
  }

  // ── mapeamento e pré-visualização ─────────────────────────────────
  const missing = useMemo(() => missingRequired(kind, map), [kind, map])

  const mappedRows = useMemo(() => {
    if (!sheet) return []
    return sheet.rows.map((r) => mapRow(sheet.columns, r, map))
  }, [sheet, map])

  const preview = useMemo(
    () => mappedRows.map((data, i) => ({ n: i + 1, data, issues: quickCheck(kind, data) })),
    [mappedRows, kind],
  )
  const previewIssues = preview.filter((p) => p.issues.length > 0).length
  const mappedFields = FIELDS[kind].filter((f) => Object.values(map).includes(f.key))

  const setColumn = (col: string, field: string) => {
    setMap((m) => {
      const next = { ...m }
      if (field) {
        for (const k of Object.keys(next)) if (next[k] === field) delete next[k]
        next[col] = field
      } else delete next[col]
      return next
    })
  }

  // ── servidor ──────────────────────────────────────────────────────
  const simulate = async () => {
    if (!propertyId || !sheet) return
    setBusy('simulate')
    try {
      const { data, error } = await supabase.rpc('import_batch_create', {
        p_property_id: propertyId,
        p_kind: kind,
        p_rows: mappedRows.map((d) => ({ data: d })),
        p_meta: { file_name: fileName, source_system: sourceSystem.trim() || null, column_map: map },
      })
      const r = data as { ok: boolean; batch_id?: string; message?: string; error?: string } | null
      if (error || !r?.ok || !r.batch_id) {
        toast.error(r?.message ?? rpcError(error, 'IMP-CREATE'))
        return
      }
      await fetchDetail(r.batch_id)
      setStep('result')
      setFilter('all')
      void load()
    } finally {
      setBusy(null)
    }
  }

  const revalidate = async () => {
    if (!detail) return
    setBusy('revalidate')
    try {
      const { data, error } = await supabase.rpc('import_batch_validate', { p_batch_id: detail.batch.id })
      const r = data as { ok: boolean; message?: string } | null
      if (error || !r?.ok) {
        toast.error(r?.message ?? rpcError(error, 'IMP-VAL'))
        return
      }
      await fetchDetail(detail.batch.id)
      toast.success('Simulação atualizada.')
    } finally {
      setBusy(null)
    }
  }

  const commit = async () => {
    if (!detail) return
    const b = detail.batch
    const ready = b.valid_rows + b.warning_rows
    const ok = await confirm({
      title: `Importar ${ready} ${ready === 1 ? 'linha' : 'linhas'}?`,
      description:
        b.error_rows > 0
          ? `${b.error_rows} com erro ficam de fora. Dá para desfazer depois, enquanto nada for alterado.`
          : 'Dá para desfazer depois, enquanto nada for alterado.',
      confirmLabel: 'Importar',
    })
    if (!ok) return
    setBusy('commit')
    setProgress({ done: 0, total: ready })
    try {
      let guard = 0
      let processed = 0
      while (guard++ < 200) {
        const { data, error } = await supabase.rpc('import_batch_commit', { p_batch_id: b.id, p_limit: 250 })
        const r = data as { ok: boolean; done?: boolean; processed?: number; message?: string } | null
        if (error || !r?.ok) {
          toast.error(r?.message ?? rpcError(error, 'IMP-COMMIT'))
          break
        }
        processed += r.processed ?? 0
        setProgress({ done: processed, total: ready })
        if (r.done || (r.processed ?? 0) === 0) break
      }
      const fresh = await fetchDetail(b.id)
      void load()
      if (fresh) {
        const fb = fresh.batch
        const failed = fb.failed_count
        if (failed > 0) toast(`${fb.created_count + fb.updated_count} importadas · ${failed} não entraram.`)
        else toast.success(`${fb.created_count + fb.updated_count} importadas · ${fb.skipped_count} ignoradas.`)
      }
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  const rollback = async (batchId: string) => {
    const ok = await confirm({
      title: 'Desfazer esta importação?',
      description:
        'Reservas sem lançamento são removidas, hóspedes sem vínculo são apagados e tarifas voltam ao preço anterior. O que já foi usado fica, com o motivo.',
      confirmLabel: 'Desfazer',
      variant: 'danger',
    })
    if (!ok) return
    setBusy('rollback')
    try {
      const { data, error } = await supabase.rpc('import_batch_rollback', { p_batch_id: batchId, p_reason: null })
      const r = data as { ok: boolean; reverted?: number; kept?: number; message?: string } | null
      if (error || !r?.ok) {
        toast.error(r?.message ?? rpcError(error, 'IMP-UNDO'))
        return
      }
      toast.success(`${r.reverted ?? 0} desfeitas${r.kept ? ` · ${r.kept} mantidas` : ''}.`)
      if (detail?.batch.id === batchId) await fetchDetail(batchId)
      void load()
    } finally {
      setBusy(null)
    }
  }

  const openBatch = async (b: Batch) => {
    setBusy('open')
    try {
      const r = await fetchDetail(b.id)
      if (r) {
        setKind(r.batch.kind)
        setFileName(r.batch.file_name)
        setStep('result')
        setFilter(r.batch.error_rows > 0 && r.batch.status === 'validated' ? 'problems' : 'all')
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    } finally {
      setBusy(null)
    }
  }

  const exportProblems = () => {
    if (!detail) return
    const fields = FIELDS[detail.batch.kind]
    const probs = detail.rows.filter((r) => r.errors.length > 0 || r.status === 'kept')
    const rows = [
      ['Linha', 'Situação', 'Problemas', ...fields.map((f) => f.label)],
      ...probs.map((r) => [
        String(r.row_number),
        STATUS_LABEL[r.status] ?? r.status,
        [...r.errors, ...r.warnings].map((e) => e.message).join(' | '),
        ...fields.map((f) => String(r.data[f.key] ?? '')),
      ]),
    ]
    downloadCsv(`problemas-${detail.batch.kind}-${detail.batch.id.slice(-6)}.csv`, rows)
  }

  // ── atalhos de teclado (Esc volta, Ctrl+Enter avança) ─────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy) return
      const target = e.target as HTMLElement | null
      if (target?.closest('[role="dialog"]')) return
      if (e.key === 'Escape') {
        if (step === 'map') reset()
        else if (step === 'preview') setStep('map')
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        if (step === 'map' && missing.length === 0) setStep('preview')
        else if (step === 'preview') void simulate()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // simulate depende de estado já listado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, step, missing.length, reset])

  // ── derivados do resultado ────────────────────────────────────────
  const visibleRows = useMemo(() => {
    if (!detail) return []
    return detail.rows.filter((r) => {
      if (filter === 'problems') return r.status === 'error' || r.status === 'failed' || r.status === 'kept'
      if (filter === 'warning') return r.status === 'warning'
      if (filter === 'ready') return ['valid', 'warning', 'created', 'updated'].includes(r.status)
      return true
    })
  }, [detail, filter])

  const stepIndex = STEPS.findIndex((s) => s.id === step)

  return (
    <div>
      <Header title={tt('nav.import', 'Importar dados')} />
      <div className="mx-auto max-w-[1180px] space-y-8 px-4 py-8 sm:px-6 md:px-10 md:py-10">
        <Link href="/manager/integrations" className="group inline-flex items-center gap-2 text-sm text-ink-400 transition-colors duration-mh-fast hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {tt('nav.integrations', 'Integrações')}
        </Link>

        <Reveal>
          <PageTitle
            kicker={tt('import.kicker', 'Implantação · importação')}
            title={tt('import.title', 'Traga a casa {accent}.')}
            accent={tt('import.accent', 'inteira')}
            subtitle={tt('import.subtitle', 'Hóspedes, tarifas e reservas futuras de outro sistema ou planilha. Simule antes, desfaça se precisar.')}
          />
        </Reveal>

        {/* Etapas */}
        <ol className="flex flex-wrap items-center gap-2" aria-label={tt('import.steps', 'Etapas')}>
          {STEPS.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2">
              <span
                aria-current={s.id === step ? 'step' : undefined}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] transition-colors duration-mh-base ease-mh',
                  i < stepIndex && 'border-sage-200 bg-sage-50 text-sage-700',
                  i === stepIndex && 'glass-subtle border-clay-300 text-ink-700',
                  i > stepIndex && 'border-bone-200 text-ink-300',
                )}
              >
                <span className="font-mono text-[10px] tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                {s.label}
              </span>
              {i < STEPS.length - 1 && <span aria-hidden className="h-px w-4 bg-bone-300" />}
            </li>
          ))}
        </ol>

        {/* 1 · tipo e arquivo */}
        {step === 'pick' && (
          <section className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={tt('import.kind', 'O que importar')}>
              {(Object.keys(KIND_META) as ImportKind[]).map((k) => {
                const Icon = KIND_ICON[k]
                const active = kind === k
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setKind(k)}
                    className={cn(
                      'card-luxury p-4 text-left transition-colors duration-mh-base ease-mh',
                      active ? 'liquid-edge !border-clay-300' : 'hover:!border-sage-300',
                    )}
                  >
                    <span className={cn('mb-3 inline-flex h-9 w-9 items-center justify-center rounded-full border', active ? 'border-clay-300 text-clay-500' : 'border-bone-300 text-ink-400')}>
                      <Icon size={16} strokeWidth={1.5} />
                    </span>
                    <p className="font-display text-lg text-ink-700">{KIND_META[k].label}</p>
                    <p className="mt-1 text-[13px] leading-snug text-ink-400">{KIND_META[k].description}</p>
                  </button>
                )
              })}
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className="block">
                <span className="mono-label">{tt('import.source', 'Sistema de origem')}</span>
                <input
                  className="cc-input mt-1.5 w-full"
                  placeholder="TOTVS CMNet, HITS, Desbravador, planilha…"
                  value={sourceSystem}
                  maxLength={80}
                  onChange={(e) => setSourceSystem(e.target.value)}
                />
              </label>
              <button type="button" onClick={() => downloadCsv(KIND_META[kind].template, templateRows(kind))} className="cc-btn-secondary">
                <Download size={14} strokeWidth={1.5} />
                {tt('import.template', 'Baixar modelo CSV')}
              </button>
            </div>

            <div
              role="button"
              tabIndex={0}
              aria-busy={parsing}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const f = e.dataTransfer.files?.[0]
                if (f) void onFile(f)
              }}
              onClick={() => fileInput.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  fileInput.current?.click()
                }
              }}
              className="group card-luxury cursor-pointer !border-2 !border-dashed !border-bone-300 p-10 text-center transition-colors duration-mh-base ease-mh hover:!border-sage-400 dark:!border-bone-100/20"
            >
              <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-sage-200 bg-sage-50 text-sage-600 transition-transform duration-mh-base ease-mh-spring group-hover:-translate-y-0.5">
                {parsing ? <Loader2 size={22} strokeWidth={1.5} className="animate-spin" /> : <Upload size={22} strokeWidth={1.5} />}
              </span>
              <p className="font-display text-xl text-ink-700">
                {parsing ? tt('import.reading', 'Lendo a planilha…') : tt('import.drop', 'Solte o arquivo de {kind}').replace('{kind}', KIND_META[kind].label.toLowerCase())}
              </p>
              <p className="mono-label mt-2">CSV · XLSX · até 15 MB · {kind === 'reservations' ? '2.000' : '5.000'} linhas</p>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])}
              />
            </div>

            {parseError && (
              <div role="alert" className="flex items-start gap-3 rounded-[20px] border border-status-alert-border bg-status-alert-soft p-4 text-sm text-status-alert-text">
                <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <p className="break-words">{parseError}</p>
              </div>
            )}
          </section>
        )}

        {/* 2 · mapear colunas */}
        {step === 'map' && sheet && (
          <section className="card-luxury overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bone-200 px-5 py-4">
              <div className="min-w-0">
                <p className="flex items-center gap-2 truncate text-sm font-medium text-ink-700">
                  <FileSpreadsheet size={14} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                  {fileName}
                </p>
                <p className="mono-label mt-1">
                  {KIND_META[kind].label} · {sheet.rows.length} linhas · {sheet.columns.length} colunas · {Object.keys(map).length} mapeadas
                </p>
              </div>
              <button type="button" onClick={reset} aria-label={tt('import.cancel', 'Trocar arquivo')} className="cc-btn-ghost !px-2.5 !py-1.5">
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>

            <div className="divide-y divide-bone-200">
              {sheet.columns.map((col, i) => {
                const sample = sheet.rows.slice(0, 3).map((r) => r[i]).filter(Boolean).join(' · ')
                return (
                  <div key={col} className="grid items-center gap-2 px-5 py-3 sm:grid-cols-[1fr_1fr]">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink-700">{col}</p>
                      <p className="truncate font-mono text-[11px] text-ink-300">{sample || '—'}</p>
                    </div>
                    <select
                      aria-label={`Campo para a coluna ${col}`}
                      className="cc-input w-full"
                      value={map[col] ?? ''}
                      onChange={(e) => setColumn(col, e.target.value)}
                    >
                      <option value="">Ignorar coluna</option>
                      {FIELDS[kind].map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                          {f.required ? ' *' : ''}
                          {f.hint ? ` (${f.hint})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-bone-200 px-5 py-4">
              {missing.length > 0 ? (
                <p className="flex items-center gap-2 text-[13px] text-status-attention-text">
                  <AlertTriangle size={14} strokeWidth={1.5} />
                  Falta mapear: {missing.map((f) => f.label).join(', ')}
                </p>
              ) : (
                <p className="mono-label">obrigatórios ok · Ctrl+Enter avança</p>
              )}
              <button type="button" disabled={missing.length > 0} onClick={() => setStep('preview')} className="cc-btn-primary">
                <ArrowRight size={14} strokeWidth={1.5} />
                {tt('import.next', 'Conferir linhas')}
              </button>
            </div>
          </section>
        )}

        {/* 3 · pré-visualizar */}
        {step === 'preview' && sheet && (
          <section className="card-luxury overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bone-200 px-5 py-4">
              <div>
                <p className="kicker">{tt('import.preview', 'Conferência rápida')}</p>
                <p className="mono-label mt-1">
                  {preview.length} linhas · {previewIssues} com problema aparente · a simulação no servidor confere CPF, duplicados e disponibilidade
                </p>
              </div>
              <button type="button" onClick={() => setStep('map')} className="cc-btn-ghost !text-xs">
                <ArrowLeft size={13} strokeWidth={1.5} />
                {tt('import.back', 'Colunas')}
              </button>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 z-10 bg-[color:var(--glass-bg-strong)]">
                  <tr>
                    <th className={TH}>#</th>
                    {mappedFields.map((f) => (
                      <th key={f.key} className={TH}>{f.label}</th>
                    ))}
                    <th className={TH}>Conferência</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bone-200">
                  {preview.slice(0, 200).map((p) => (
                    <tr key={p.n} className={cn(p.issues.length > 0 && 'bg-status-alert-soft/40')}>
                      <td className="px-3 py-2 font-mono tabular-nums text-ink-300">{p.n}</td>
                      {mappedFields.map((f) => (
                        <td
                          key={f.key}
                          className={cn(
                            'max-w-[180px] truncate px-3 py-2 text-ink-700',
                            p.issues.some((x) => x.field === f.key) && 'text-status-alert-text',
                          )}
                        >
                          {p.data[f.key] ?? ''}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-[11px]">
                        {p.issues.length === 0 ? (
                          <span className="inline-flex items-center gap-1 text-sage-700">
                            <CheckCircle2 size={12} strokeWidth={1.5} /> ok
                          </span>
                        ) : (
                          <span className="text-status-alert-text">{p.issues.map((x) => x.message).join(' · ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.length > 200 && <p className="mono-label px-3 py-3 text-center">+{preview.length - 200} linhas</p>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-bone-200 px-5 py-4">
              <p className="text-[12px] text-ink-400">Simular não grava nada no hotel. Ctrl+Enter simula.</p>
              <button type="button" onClick={() => void simulate()} disabled={busy === 'simulate'} className="cc-btn-primary">
                {busy === 'simulate' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <PlayCircle size={14} strokeWidth={1.5} />}
                {busy === 'simulate' ? 'Simulando…' : `Simular ${preview.length} linhas`}
              </button>
            </div>
          </section>
        )}

        {/* 4 · resultado da simulação / importação */}
        {step === 'result' && detail && (
          <ResultPanel
            detail={detail}
            rows={visibleRows}
            filter={filter}
            setFilter={setFilter}
            busy={busy}
            progress={progress}
            onCommit={() => void commit()}
            onRevalidate={() => void revalidate()}
            onRollback={() => void rollback(detail.batch.id)}
            onExport={exportProblems}
            onNew={reset}
          />
        )}

        {/* Histórico */}
        <section>
          <div className="mb-3 flex items-center gap-3">
            <History size={14} strokeWidth={1.5} className="text-ink-300" />
            <h2 className="kicker">{tt('import.history', 'Importações')}</h2>
            <div className="cc-rule flex-1" />
            <span className="mono-label">{history.length}</span>
          </div>
          {loading ? (
            <div className="space-y-2" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton-shimmer h-14 rounded-[14px] bg-bone-200/50 dark:bg-bone-100/10" />
              ))}
            </div>
          ) : historyError ? (
            <div className="card-luxury">
              <EmptyState title="Não foi possível carregar." description={historyError} meta="código · IMP-LIST" className="py-10" />
            </div>
          ) : history.length === 0 ? (
            <div className="card-luxury">
              <EmptyState title="Nenhuma importação ainda." description="Comece pelos hóspedes, depois tarifas e reservas futuras." meta="importações · 0" className="py-10" />
            </div>
          ) : (
            <div className="card-luxury divide-y divide-bone-200 overflow-hidden">
              {history.map((b) => {
                const Icon = KIND_ICON[b.kind]
                return (
                  <div key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm md:px-5">
                    <Icon size={15} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-ink-700">{b.file_name ?? KIND_META[b.kind].label}</p>
                      <p className="mono-label truncate">
                        {KIND_META[b.kind].label} · {b.source_system ?? 'origem não informada'} · {fmtDate(b.created_at)}
                        {b.created_by_name ? ` · ${b.created_by_name}` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-ink-500">
                      {b.status === 'validated'
                        ? `${b.valid_rows + b.warning_rows} prontas · ${b.error_rows} erro`
                        : `${b.created_count + b.updated_count} de ${b.total_rows}`}
                    </span>
                    <StatusChip status={b.status} />
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => void openBatch(b)} disabled={!!busy} className="cc-btn-ghost !px-2.5 !py-1.5 !text-xs">
                        Abrir
                      </button>
                      {b.can_rollback && (
                        <button
                          type="button"
                          onClick={() => void rollback(b.id)}
                          disabled={!!busy}
                          aria-label={`Desfazer ${b.file_name ?? b.id}`}
                          className="cc-btn-ghost !px-2.5 !py-1.5 !text-xs"
                        >
                          <RotateCcw size={13} strokeWidth={1.5} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
      <ConfirmHost />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────

function ResultPanel({
  detail, rows, filter, setFilter, busy, progress, onCommit, onRevalidate, onRollback, onExport, onNew,
}: {
  detail: BatchDetail
  rows: BatchRow[]
  filter: 'all' | 'problems' | 'warning' | 'ready'
  setFilter: (f: 'all' | 'problems' | 'warning' | 'ready') => void
  busy: string | null
  progress: { done: number; total: number } | null
  onCommit: () => void
  onRevalidate: () => void
  onRollback: () => void
  onExport: () => void
  onNew: () => void
}) {
  const b = detail.batch
  const fields = FIELDS[b.kind]
  const shown = fields.filter((f) => rows.some((r) => r.data[f.key])).slice(0, 6)
  const committed = ['committed', 'committing', 'rolled_back', 'failed'].includes(b.status)
  const ready = b.valid_rows + b.warning_rows
  const plan = b.summary?.plan
  const problems = (detail.counts.error ?? 0) + (detail.counts.failed ?? 0) + (detail.counts.kept ?? 0)

  const kpis = committed
    ? [
        { label: 'criadas', value: b.created_count, tone: 'text-sage-700' },
        { label: 'atualizadas', value: b.updated_count, tone: 'text-ink-700' },
        { label: 'ignoradas', value: b.skipped_count, tone: 'text-ink-500' },
        { label: b.status === 'rolled_back' ? 'desfeitas' : 'com erro', value: b.status === 'rolled_back' ? b.rolled_back_count : b.error_rows + b.failed_count, tone: 'text-status-alert-text' },
      ]
    : [
        { label: 'prontas', value: b.valid_rows, tone: 'text-sage-700' },
        { label: 'com aviso', value: b.warning_rows, tone: 'text-status-attention-text' },
        { label: 'com erro', value: b.error_rows, tone: 'text-status-alert-text' },
        { label: 'total', value: b.total_rows, tone: 'text-ink-700' },
      ]

  return (
    <section className="space-y-4">
      <div className="card-luxury p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker">{committed ? 'Resultado' : 'Simulação'} · {KIND_META[b.kind].label}</p>
            <p className="mt-1 truncate font-display text-xl text-ink-700">{b.file_name ?? b.id}</p>
            <p className="mono-label mt-1">
              {b.source_system ?? 'origem não informada'} · {BATCH_STATUS_LABEL[b.status]} · {fmtDate(b.committed_at ?? b.created_at)}
            </p>
          </div>
          <StatusChip status={b.status} />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {kpis.map((k) => (
            <div key={k.label} className="glass-subtle rounded-[16px] px-4 py-3">
              <CountUp value={k.value} className={cn('num font-display text-[28px] leading-none', k.tone)} />
              <p className="mono-label mt-1.5">{k.label}</p>
            </div>
          ))}
        </div>
        {!committed && plan && (
          <p className="mt-4 text-[13px] text-ink-400">
            Ao importar: {plan.create} {plan.create === 1 ? 'nova' : 'novas'}, {plan.update} {plan.update === 1 ? 'atualização' : 'atualizações'}, {plan.skip} já {plan.skip === 1 ? 'existente' : 'existentes'} (ignoradas).
            {b.kind === 'reservations' && ' Disponibilidade conferida linha a linha, na ordem do arquivo.'}
          </p>
        )}
        {progress && (
          <div className="mt-4" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <div className="h-1.5 overflow-hidden rounded-full bg-bone-200">
              <div
                className="h-full rounded-full bg-clay-500 transition-[width] duration-mh-base ease-mh"
                style={{ width: `${Math.min(100, (progress.done / Math.max(progress.total, 1)) * 100)}%` }}
              />
            </div>
            <p className="mono-label mt-1.5">{progress.done} de {progress.total}</p>
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {problems > 0 && (
            <button type="button" onClick={onExport} className="cc-btn-ghost !text-xs">
              <Download size={13} strokeWidth={1.5} />
              Baixar linhas com problema
            </button>
          )}
          {b.status === 'validated' && (
            <button type="button" onClick={onRevalidate} disabled={!!busy} className="cc-btn-secondary !text-xs">
              {busy === 'revalidate' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={13} strokeWidth={1.5} />}
              Simular de novo
            </button>
          )}
          {b.can_rollback && (
            <button type="button" onClick={onRollback} disabled={!!busy} className="cc-btn-secondary !text-xs">
              {busy === 'rollback' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RotateCcw size={13} strokeWidth={1.5} />}
              Desfazer importação
            </button>
          )}
          {b.can_commit ? (
            <button type="button" onClick={onCommit} disabled={!!busy || ready === 0} className="cc-btn-primary">
              {busy === 'commit' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <ArrowRight size={14} strokeWidth={1.5} />}
              {busy === 'commit' ? 'Importando…' : `Importar ${ready} ${ready === 1 ? 'linha' : 'linhas'}`}
            </button>
          ) : (
            <button type="button" onClick={onNew} disabled={!!busy} className="cc-btn-primary">
              <Upload size={14} strokeWidth={1.5} />
              Nova importação
            </button>
          )}
        </div>
      </div>

      <div className="card-luxury overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-bone-200 px-5 py-3" role="tablist" aria-label="Filtrar linhas">
          {([
            ['all', 'Todas', b.total_rows],
            ['problems', 'Problemas', problems],
            ['warning', 'Avisos', detail.counts.warning ?? 0],
            ['ready', 'Prontas', (detail.counts.valid ?? 0) + (detail.counts.warning ?? 0) + (detail.counts.created ?? 0) + (detail.counts.updated ?? 0)],
          ] as const).map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
              className={cn(
                'rounded-full border px-3 py-1 text-[12px] transition-colors duration-mh-fast',
                filter === id ? 'glass-subtle border-clay-300 text-ink-700' : 'border-transparent text-ink-400 hover:text-ink-700',
              )}
            >
              {label} <span className="font-mono tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        {rows.length === 0 ? (
          <EmptyState title="Nada neste filtro." meta={`linhas · ${b.total_rows}`} className="py-10" />
        ) : (
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 z-10 bg-[color:var(--glass-bg-strong)]">
                <tr>
                  <th className={TH}>#</th>
                  <th className={TH}>Situação</th>
                  {shown.map((f) => (
                    <th key={f.key} className={TH}>{f.label}</th>
                  ))}
                  <th className={TH}>Detalhe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bone-200">
                {rows.slice(0, 500).map((r) => {
                  const errFields = new Set(r.errors.map((e) => e.field))
                  return (
                    <tr key={r.row_number}>
                      <td className="px-3 py-2 align-top font-mono tabular-nums text-ink-300">{r.row_number}</td>
                      <td className="px-3 py-2 align-top">
                        <StatusChip status={r.status} />
                        {r.action && ['valid', 'warning'].includes(r.status) && (
                          <p className="mono-label mt-1">{r.action === 'create' ? 'criar' : r.action === 'update' ? 'atualizar' : 'ignorar'}</p>
                        )}
                      </td>
                      {shown.map((f) => (
                        <td key={f.key} className={cn('max-w-[170px] truncate px-3 py-2 align-top text-ink-700', errFields.has(f.key) && 'text-status-alert-text')}>
                          {r.data[f.key] ?? ''}
                        </td>
                      ))}
                      <td className="min-w-[220px] px-3 py-2 align-top text-[11px] leading-snug">
                        {r.errors.map((e, i) => (
                          <p key={`e${i}`} className="text-status-alert-text">{e.message}</p>
                        ))}
                        {r.warnings.map((w, i) => (
                          <p key={`w${i}`} className="text-status-attention-text">{w.message}</p>
                        ))}
                        {r.errors.length === 0 && r.warnings.length === 0 && <span className="text-ink-300">—</span>}
                        {r.entity_id && r.status === 'created' && b.kind === 'reservations' && (
                          <p className="mt-0.5 font-mono text-ink-400">
                            <Link href={`/manager/reservations/${r.entity_id}`} className="underline underline-offset-2 hover:text-ink-700">
                              abrir reserva
                            </Link>
                          </p>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {rows.length > 500 && <p className="mono-label px-3 py-3 text-center">+{rows.length - 500} linhas · baixe o CSV de problemas para ver todas</p>}
          </div>
        )}
      </div>
    </section>
  )
}
