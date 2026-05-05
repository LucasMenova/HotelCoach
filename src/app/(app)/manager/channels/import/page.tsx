'use client'

/**
 * DOMUS Channel Manager — CSV import OTA
 * ──────────────────────────────────────
 * Importa reservas vindas de canais externos (Booking.com, Airbnb,
 * Decolar, Expedia) via CSV. A RPC `import_external_reservation` é
 * idempotente em (channel, external_ref) — pode re-importar o mesmo
 * arquivo sem duplicar reservas.
 *
 * CSV esperado (cabeçalho na 1ª linha — colunas case-insensitive):
 *
 *   channel              ex: "booking_com"
 *   external_ref         ex: "BC-12345678"
 *   guest_name           ex: "João Silva"
 *   guest_email          (opcional)
 *   guest_phone          (opcional)
 *   check_in_date        YYYY-MM-DD
 *   check_out_date       YYYY-MM-DD
 *   adults               int
 *   children             int
 *   total_amount         numeric (use ponto, não vírgula)
 *   room_type_code       (opcional — se vazio, usa primeiro tipo ativo)
 *
 * Parsing simples client-side — handle de quotes básico, separa por ','
 * (suporta vírgula dentro de campo aspeado). Pra CSVs muito complexos,
 * o gerente pode pré-processar no Excel e re-exportar.
 */

import { useState, useCallback, useEffect, useMemo } from 'react'
import {
  Upload, FileText, CheckCircle2, AlertCircle, Copy, X,
  ArrowRight, History,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { reservationMapper } from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type { Reservation } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { MyAllocatorPanel } from '@/components/channels/MyAllocatorPanel'

type CsvRow = {
  channel: string
  external_ref: string
  guest_name: string
  guest_email: string
  guest_phone: string
  check_in_date: string
  check_out_date: string
  adults: string
  children: string
  total_amount: string
  room_type_code: string
}

type ImportResult = {
  row: number
  ref: string
  status: 'created' | 'duplicate' | 'failed'
  message?: string
  reservationId?: string
}

const REQUIRED_COLS = [
  'channel', 'external_ref', 'guest_name',
  'check_in_date', 'check_out_date',
  'adults', 'children', 'total_amount',
] as const

// Parser CSV simples — handle de quotes básico, sem deps externas.
// Aceita: vírgula como delim, quotes em campos com vírgula/quebra,
// "" pra escapar quote interno. Suficiente pros CSVs OTA padrão.
function parseCSV(text: string): { headers: string[]; rows: string[][] } {
  const result: string[][] = []
  let cur: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue }
      if (c === '"') { inQuotes = false; i++; continue }
      field += c; i++; continue
    }
    if (c === '"') { inQuotes = true; i++; continue }
    if (c === ',') { cur.push(field); field = ''; i++; continue }
    if (c === '\r') { i++; continue }
    if (c === '\n') {
      cur.push(field); result.push(cur); cur = []; field = ''; i++; continue
    }
    field += c; i++
  }
  if (field.length || cur.length) { cur.push(field); result.push(cur) }
  // Filtra linhas vazias
  const filtered = result.filter(r => r.some(cell => cell.trim() !== ''))
  if (filtered.length === 0) return { headers: [], rows: [] }
  return { headers: filtered[0].map(h => h.trim().toLowerCase()), rows: filtered.slice(1) }
}

function rowToObject(headers: string[], row: string[]): CsvRow {
  const get = (key: string) => {
    const idx = headers.indexOf(key)
    return idx === -1 ? '' : (row[idx] ?? '').trim()
  }
  return {
    channel: get('channel'),
    external_ref: get('external_ref'),
    guest_name: get('guest_name'),
    guest_email: get('guest_email'),
    guest_phone: get('guest_phone'),
    check_in_date: get('check_in_date'),
    check_out_date: get('check_out_date'),
    adults: get('adults'),
    children: get('children'),
    total_amount: get('total_amount'),
    room_type_code: get('room_type_code'),
  }
}

const SAMPLE_CSV = `channel,external_ref,guest_name,guest_email,guest_phone,check_in_date,check_out_date,adults,children,total_amount,room_type_code
booking_com,BC-A12345,Maria Silva,maria@example.com,+5511999999999,2026-05-10,2026-05-13,2,0,1450.00,STD
airbnb,AB-Z67890,John Smith,john@example.com,,2026-05-15,2026-05-17,1,0,860.00,DLX`

export default function ChannelsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [file, setFile] = useState<File | null>(null)
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<CsvRow[]>([])
  const [parseError, setParseError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [results, setResults] = useState<ImportResult[]>([])
  const [recent, setRecent] = useState<Reservation[]>([])
  const [loadingRecent, setLoadingRecent] = useState(true)

  // Carrega últimas 10 reservas importadas (channel != 'direct') pra contexto
  const loadRecent = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoadingRecent(true)
    const { data } = await supabase.from('reservations').select('*')
      .eq('property_id', propertyId)
      .neq('channel', 'direct')
      .neq('channel', 'walk_in')
      .order('created_at', { ascending: false })
      .limit(10)
    setRecent((data ?? []).map(reservationMapper.fromDb))
    setLoadingRecent(false)
  }, [propertyId])

  useEffect(() => { loadRecent() }, [loadRecent])

  const onPickFile = (f: File) => {
    setFile(f)
    setResults([])
    setParseError(null)
    f.text().then(text => {
      const { headers, rows: rawRows } = parseCSV(text)
      if (headers.length === 0) {
        setParseError(t('channels.errEmptyCsv'))
        return
      }
      const missing = REQUIRED_COLS.filter(c => !headers.includes(c))
      if (missing.length) {
        setParseError(`${t('channels.errMissingCols')}: ${missing.join(', ')}`)
        return
      }
      setHeaders(headers)
      setRows(rawRows.map(r => rowToObject(headers, r)))
    }).catch(err => setParseError(String(err)))
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    if (f) onPickFile(f)
  }

  const downloadSample = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'domus-channel-import-sample.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const summary = useMemo(() => {
    const created = results.filter(r => r.status === 'created').length
    const duplicate = results.filter(r => r.status === 'duplicate').length
    const failed = results.filter(r => r.status === 'failed').length
    return { created, duplicate, failed, total: results.length }
  }, [results])

  const doImport = async () => {
    if (!propertyId || rows.length === 0) return
    setImporting(true)
    setResults([])
    const out: ImportResult[] = []

    // Sequencial — facilita debug e respeita ordem do CSV.
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const adults = parseInt(r.adults, 10) || 1
      const children = parseInt(r.children, 10) || 0
      const total = parseFloat(r.total_amount.replace(',', '.')) || 0

      const { data, error } = await supabase.rpc('import_external_reservation', {
        p_property_id: propertyId,
        p_channel: r.channel,
        p_external_ref: r.external_ref,
        p_guest_name: r.guest_name,
        p_guest_email: r.guest_email || null,
        p_guest_phone: r.guest_phone || null,
        p_check_in_date: r.check_in_date,
        p_check_out_date: r.check_out_date,
        p_adults: adults,
        p_children: children,
        p_total_amount: total,
        p_room_type_code: r.room_type_code || null,
      })

      if (error) {
        out.push({
          row: i + 2,    // +2 = +1 (header) +1 (1-indexed)
          ref: r.external_ref,
          status: 'failed',
          message: error.message,
        })
      } else {
        const result = data as { duplicate?: boolean; reservationId?: string }
        out.push({
          row: i + 2,
          ref: r.external_ref,
          status: result.duplicate ? 'duplicate' : 'created',
          reservationId: result.reservationId,
        })
      }
      setResults([...out])    // update incremental pra UI mostrar progresso
    }

    setImporting(false)
    const created = out.filter(o => o.status === 'created').length
    if (created > 0) {
      emitClientEvent({
        type: 'reservation.created',
        entityType: 'reservation_import', entityId: `csv-${Date.now()}`, propertyId,
        payload: { count: created, source: 'csv', actorId: currentUser?.id },
      })
    }
    toast.success(`${created} ${t('channels.imported')} · ${out.filter(o => o.status === 'duplicate').length} ${t('channels.skipped')}`)
    loadRecent()
  }

  const clearAll = () => {
    setFile(null)
    setHeaders([])
    setRows([])
    setResults([])
    setParseError(null)
  }

  return (
    <div className="page-enter">
      <Header title={t('channels.title')} />
      <div className="mx-auto max-w-5xl px-6 md:px-10 py-6 space-y-6">
        <div>
          <h1 className="font-display text-3xl text-ink-700">{t('channels.title')}</h1>
          <p className="text-sm text-ink-500 mt-1">{t('channels.subtitle')}</p>
        </div>

        {/* MyAllocator real-time integration (Sprint 5) */}
        {propertyId && <MyAllocatorPanel propertyId={propertyId} />}

        <div className="border-t border-bone-300 dark:border-ink-500 pt-6">
          <h2 className="font-display text-xl text-ink-700 dark:text-bone-50 mb-1">
            Importar reservas via CSV
          </h2>
          <p className="text-sm text-ink-400 dark:text-bone-300 mb-4">
            Alternativa offline: cole reservas em massa pelo arquivo exportado da OTA.
          </p>
        </div>

        {/* Drop zone / file input */}
        {!file && (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDrop}
            className="card-luxury border-2 border-dashed border-bone-300 dark:border-ink-400 p-10 text-center cursor-pointer hover:border-sage-400 transition-colors"
            onClick={() => document.getElementById('csv-input')?.click()}
          >
            <Upload size={28} strokeWidth={1.5} className="mx-auto text-ink-400 dark:text-bone-300 mb-3" />
            <p className="text-sm text-ink-700 dark:text-bone-50 font-medium">{t('channels.dropHere')}</p>
            <p className="text-[11px] text-ink-400 dark:text-bone-300 mt-1">{t('channels.supports')}</p>
            <input
              id="csv-input"
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && onPickFile(e.target.files[0])}
            />
            <button
              onClick={(e) => { e.stopPropagation(); downloadSample() }}
              className="cc-btn-ghost mt-4 inline-flex items-center gap-1.5 text-xs"
            >
              <FileText size={12} strokeWidth={1.5} />
              {t('channels.downloadSample')}
            </button>
          </div>
        )}

        {/* Parse error */}
        {parseError && (
          <div className="card-luxury p-4 border-status-alert text-sm text-status-alert dark:text-clay-300 flex items-start gap-2">
            <AlertCircle size={14} strokeWidth={1.5} className="mt-0.5" />
            <div className="flex-1">
              <p>{parseError}</p>
              <button onClick={clearAll} className="text-xs underline mt-1">
                {t('channels.tryAnother')}
              </button>
            </div>
          </div>
        )}

        {/* Preview + import */}
        {file && rows.length > 0 && results.length === 0 && (
          <section className="card-luxury overflow-hidden">
            <div className="px-4 py-3 border-b border-cc-border flex items-center justify-between">
              <div>
                <p className="font-medium text-ink-700 dark:text-bone-50 text-sm flex items-center gap-2">
                  <FileText size={14} strokeWidth={1.5} />
                  {file.name}
                </p>
                <p className="text-[11px] text-ink-400 dark:text-bone-300 mt-0.5">
                  {rows.length} {t('channels.rowsFound')}
                </p>
              </div>
              <button onClick={clearAll} className="cc-btn-ghost !py-1 !text-xs">
                <X size={12} strokeWidth={1.5} />
              </button>
            </div>

            {/* Preview tabela */}
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-[11px]">
                <thead className="bg-bone-100 dark:bg-ink-500 sticky top-0">
                  <tr>
                    <th className="text-left p-2 text-ink-500 dark:text-bone-200 font-medium">#</th>
                    <th className="text-left p-2 text-ink-500 dark:text-bone-200 font-medium">{t('channels.col.channel')}</th>
                    <th className="text-left p-2 text-ink-500 dark:text-bone-200 font-medium">{t('channels.col.ref')}</th>
                    <th className="text-left p-2 text-ink-500 dark:text-bone-200 font-medium">{t('channels.col.guest')}</th>
                    <th className="text-left p-2 text-ink-500 dark:text-bone-200 font-medium">{t('channels.col.dates')}</th>
                    <th className="text-right p-2 text-ink-500 dark:text-bone-200 font-medium">{t('channels.col.total')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 50).map((r, i) => (
                    <tr key={i} className="border-t border-cc-border hover:bg-bone-50 dark:hover:bg-ink-500/30">
                      <td className="p-2 text-ink-400 dark:text-bone-400">{i + 1}</td>
                      <td className="p-2 font-mono text-ink-700 dark:text-bone-50">{r.channel}</td>
                      <td className="p-2 font-mono text-ink-700 dark:text-bone-50">{r.external_ref}</td>
                      <td className="p-2 text-ink-700 dark:text-bone-50 truncate max-w-[160px]">{r.guest_name}</td>
                      <td className="p-2 text-ink-500 dark:text-bone-300">
                        {r.check_in_date} → {r.check_out_date}
                      </td>
                      <td className="p-2 text-right tabular-nums text-ink-700 dark:text-bone-50">
                        R$ {parseFloat(r.total_amount.replace(',', '.') || '0').toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 50 && (
                <p className="px-2 py-2 text-[10px] text-ink-400 dark:text-bone-400 text-center italic">
                  ...e mais {rows.length - 50} {t('channels.morRows')}
                </p>
              )}
            </div>

            <div className="px-4 py-3 border-t border-cc-border bg-bone-50/40 dark:bg-ink-500/20 flex items-center justify-end">
              <button
                onClick={doImport}
                disabled={importing}
                className="cc-btn-primary inline-flex items-center gap-2"
              >
                <ArrowRight size={14} strokeWidth={1.5} />
                {importing ? t('channels.importing') : `${t('channels.import')} ${rows.length}`}
              </button>
            </div>
          </section>
        )}

        {/* Results */}
        {results.length > 0 && (
          <section className="card-luxury overflow-hidden">
            <div className="px-4 py-3 border-b border-cc-border">
              <p className="font-medium text-ink-700 dark:text-bone-50 text-sm">
                {t('channels.results')}
              </p>
              <div className="flex items-center gap-3 text-[11px] text-ink-500 dark:text-bone-300 mt-1.5">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 size={11} strokeWidth={1.5} className="text-sage-500" />
                  {summary.created} {t('channels.imported')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Copy size={11} strokeWidth={1.5} className="text-ink-400" />
                  {summary.duplicate} {t('channels.skipped')}
                </span>
                {summary.failed > 0 && (
                  <span className="inline-flex items-center gap-1 text-status-alert dark:text-clay-300">
                    <AlertCircle size={11} strokeWidth={1.5} />
                    {summary.failed} {t('channels.failed')}
                  </span>
                )}
              </div>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-cc-border">
              {results.map((r, i) => (
                <div key={i} className="p-3 flex items-center gap-3 text-sm">
                  <span className="text-[11px] font-mono text-ink-400 dark:text-bone-400 w-8">
                    #{r.row}
                  </span>
                  <span className="flex-1 font-mono text-ink-700 dark:text-bone-50 truncate">{r.ref}</span>
                  {r.status === 'created' && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-sage-600 dark:text-sage-200">
                      <CheckCircle2 size={11} strokeWidth={1.5} />
                      {t('channels.created')}
                    </span>
                  )}
                  {r.status === 'duplicate' && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-ink-400 dark:text-bone-400">
                      <Copy size={11} strokeWidth={1.5} />
                      {t('channels.duplicate')}
                    </span>
                  )}
                  {r.status === 'failed' && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-status-alert dark:text-clay-300" title={r.message}>
                      <AlertCircle size={11} strokeWidth={1.5} />
                      {t('channels.failed')}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div className="px-4 py-3 border-t border-cc-border bg-bone-50/40 dark:bg-ink-500/20 flex items-center justify-between">
              <p className="text-[11px] text-ink-400 dark:text-bone-400">
                {t('channels.resultHint')}
              </p>
              <button onClick={clearAll} className="cc-btn-ghost !py-1.5 !text-xs">
                {t('channels.importAnother')}
              </button>
            </div>
          </section>
        )}

        {/* Histórico recente */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <History size={14} strokeWidth={1.5} className="text-ink-400" />
            <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
              {t('channels.recent')} · {recent.length}
            </h2>
          </div>
          {loadingRecent ? (
            <div className="text-sm text-ink-400 dark:text-bone-400">{t('common.loading')}</div>
          ) : recent.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400 dark:text-bone-400 italic">
              {t('channels.recentEmpty')}
            </div>
          ) : (
            <div className="card-luxury divide-y divide-cc-border">
              {recent.map(r => (
                <div key={r.id} className="p-3 flex items-center gap-3 text-sm">
                  <span className={cn(
                    'text-[10px] font-mono uppercase px-1.5 py-0.5 rounded',
                    'bg-sage-100 dark:bg-sage-500/30 text-sage-700 dark:text-sage-200',
                  )}>
                    {r.channel}
                  </span>
                  <span className="font-mono text-[11px] text-ink-400 dark:text-bone-400">
                    {r.confirmationCode}
                  </span>
                  <span className="flex-1 truncate text-ink-700 dark:text-bone-50">
                    {r.externalRef}
                  </span>
                  <span className="text-[11px] text-ink-500 dark:text-bone-300 tabular-nums">
                    {r.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                    {' → '}
                    {r.checkOutDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
