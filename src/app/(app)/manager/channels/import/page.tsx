'use client'

/**
 * Mobius Hotel Channel Manager — CSV import OTA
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
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { reservationMapper } from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type { Reservation } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { MyAllocatorPanel } from '@/components/channels/MyAllocatorPanel'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'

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
    try {
      const { data } = await supabase.from('reservations').select('*')
        .eq('property_id', propertyId)
        .neq('channel', 'direct')
        .neq('channel', 'walk_in')
        .order('created_at', { ascending: false })
        .limit(10)
      setRecent((data ?? []).map(reservationMapper.fromDb))
    } finally {
      setLoadingRecent(false)
    }
  }, [propertyId, authLoading, currentUser])

  usePageBootstrap(loadRecent, setLoadingRecent)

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
    a.download = 'mobius-hotel-importacao-canais.csv'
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
      <div className="mx-auto max-w-5xl px-5 md:px-10 py-8 space-y-7">
        <Reveal>
          <header className="max-w-2xl">
            <p className="kicker mb-3">Distribuição · importação</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">{t('channels.title')}</h1>
            <p className="mt-2 text-sm text-ink-400">{t('channels.subtitle')}</p>
          </header>
        </Reveal>

        {/* MyAllocator real-time integration (Sprint 5) */}
        {propertyId && (
          <Reveal delay={0.05}>
            <MyAllocatorPanel propertyId={propertyId} />
          </Reveal>
        )}

        <Reveal delay={0.1}>
          <div className="flex items-center gap-3 pt-2">
            <span className="kicker">Alternativa offline</span>
            <div className="flex-1 cc-rule" />
          </div>
          <h2 className="font-display text-[26px] leading-tight text-ink-700 mt-4">
            Importar reservas via CSV
          </h2>
          <p className="text-sm text-ink-400 mt-1.5">
            Traga reservas em massa a partir do arquivo exportado pela OTA. Reimportar não duplica.
          </p>
        </Reveal>

        {/* Drop zone / file input */}
        {!file && (
          <div
            role="button"
            tabIndex={0}
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDrop}
            onClick={() => document.getElementById('csv-input')?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                document.getElementById('csv-input')?.click()
              }
            }}
            className="group card-luxury !border-2 !border-dashed !border-bone-300 dark:!border-bone-100/20 p-10 text-center cursor-pointer transition-colors duration-mh-base ease-mh hover:!border-sage-400"
          >
            <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-sage-200 bg-sage-50 text-sage-600 transition-transform duration-mh-base ease-mh-spring group-hover:-translate-y-0.5">
              <Upload size={22} strokeWidth={1.5} />
            </span>
            <p className="font-display text-xl text-ink-700">{t('channels.dropHere')}</p>
            <p className="mono-label mt-2">{t('channels.supports')}</p>
            <input
              id="csv-input"
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && onPickFile(e.target.files[0])}
            />
            <button
              onClick={(e) => { e.stopPropagation(); downloadSample() }}
              className="cc-btn-ghost mt-5 !text-xs"
            >
              <FileText size={13} strokeWidth={1.5} />
              {t('channels.downloadSample')}
            </button>
          </div>
        )}

        {/* Parse error */}
        {parseError && (
          <div role="alert" className="flex items-start gap-3 p-4 rounded-[20px] bg-status-alert-soft border border-status-alert-border text-sm text-status-alert-text animate-scale-in">
            <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="break-words">{parseError}</p>
              <button onClick={clearAll} className="mt-2 text-xs font-medium underline underline-offset-2">
                {t('channels.tryAnother')}
              </button>
            </div>
          </div>
        )}

        {/* Preview + import */}
        {file && rows.length > 0 && results.length === 0 && (
          <section className="card-luxury overflow-hidden">
            <div className="px-5 py-4 border-b border-bone-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-ink-700 text-sm flex items-center gap-2 truncate">
                  <FileText size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
                  {file.name}
                </p>
                <p className="mono-label mt-1">
                  {rows.length} {t('channels.rowsFound')}
                </p>
              </div>
              <button onClick={clearAll} aria-label={t('channels.tryAnother')} className="cc-btn-ghost !px-2.5 !py-1.5">
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 z-10 bg-[color:var(--glass-bg-strong)]">
                  <tr className="text-left">
                    <th className={TH}>#</th>
                    <th className={TH}>{t('channels.col.channel')}</th>
                    <th className={TH}>{t('channels.col.ref')}</th>
                    <th className={TH}>{t('channels.col.guest')}</th>
                    <th className={TH}>{t('channels.col.dates')}</th>
                    <th className={cn(TH, 'text-right')}>{t('channels.col.total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bone-200">
                  {rows.slice(0, 50).map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 font-mono text-ink-300 tabular-nums">{i + 1}</td>
                      <td className="px-3 py-2 font-mono text-ink-600">{r.channel}</td>
                      <td className="px-3 py-2 font-mono text-ink-700">{r.external_ref}</td>
                      <td className="px-3 py-2 text-ink-700 truncate max-w-[160px]">{r.guest_name}</td>
                      <td className="px-3 py-2 font-mono text-ink-500 whitespace-nowrap">
                        {r.check_in_date} → {r.check_out_date}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-ink-700 whitespace-nowrap">
                        R$ {parseFloat(r.total_amount.replace(',', '.') || '0').toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 50 && (
                <p className="mono-label px-3 py-3 text-center">
                  +{rows.length - 50} {t('channels.morRows')}
                </p>
              )}
            </div>

            <div className="px-5 py-4 border-t border-bone-200 flex items-center justify-end">
              <button
                onClick={doImport}
                disabled={importing}
                className="cc-btn-primary"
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
            <div className="px-5 py-4 border-b border-bone-200">
              <p className="kicker">{t('channels.results')}</p>
              <div className="flex items-center gap-2 flex-wrap mt-3">
                <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border bg-sage-50 border-sage-200 text-sage-700">
                  <CheckCircle2 size={12} strokeWidth={1.5} />
                  <span className="font-mono tabular-nums">{summary.created}</span> {t('channels.imported')}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border bg-bone-100 border-bone-200 text-ink-500">
                  <Copy size={12} strokeWidth={1.5} />
                  <span className="font-mono tabular-nums">{summary.duplicate}</span> {t('channels.skipped')}
                </span>
                {summary.failed > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border bg-status-alert-soft border-status-alert-border text-status-alert-text">
                    <AlertCircle size={12} strokeWidth={1.5} />
                    <span className="font-mono tabular-nums">{summary.failed}</span> {t('channels.failed')}
                  </span>
                )}
                {importing && (
                  <span className="mono-label ml-auto">{summary.total} / {rows.length}</span>
                )}
              </div>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-bone-200">
              {results.map((r, i) => (
                <div key={i} className="px-5 py-2.5 flex items-center gap-3 text-sm">
                  <span className="text-[11px] font-mono text-ink-300 w-10 tabular-nums">
                    #{r.row}
                  </span>
                  <span className="flex-1 font-mono text-[12px] text-ink-700 truncate">{r.ref}</span>
                  {r.status === 'created' && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-sage-700">
                      <CheckCircle2 size={12} strokeWidth={1.5} />
                      {t('channels.created')}
                    </span>
                  )}
                  {r.status === 'duplicate' && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-ink-400">
                      <Copy size={12} strokeWidth={1.5} />
                      {t('channels.duplicate')}
                    </span>
                  )}
                  {r.status === 'failed' && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-status-alert-text" title={r.message}>
                      <AlertCircle size={12} strokeWidth={1.5} />
                      {t('channels.failed')}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div className="px-5 py-4 border-t border-bone-200 flex items-center justify-between gap-3">
              <p className="text-[11px] text-ink-400">
                {t('channels.resultHint')}
              </p>
              <button onClick={clearAll} className="cc-btn-secondary !py-1.5 !text-xs shrink-0">
                {t('channels.importAnother')}
              </button>
            </div>
          </section>
        )}

        {/* Histórico recente */}
        <section>
          <div className="flex items-center gap-3 mb-3">
            <History size={14} strokeWidth={1.5} className="text-ink-300" />
            <h2 className="kicker">{t('channels.recent')}</h2>
            <div className="flex-1 cc-rule" />
            <span className="mono-label">{recent.length}</span>
          </div>
          {loadingRecent ? (
            <div className="space-y-2" aria-busy="true" aria-live="polite">
              {[0, 1, 2].map(i => (
                <div key={i} className="h-12 rounded-[14px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
              ))}
              <span className="sr-only">{t('common.loading')}</span>
            </div>
          ) : recent.length === 0 ? (
            <div className="card-luxury">
              <EmptyState title={t('channels.recentEmpty')} meta="importações · 0" className="py-10" />
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-200">
              {recent.map(r => (
                <div key={r.id} className="px-4 md:px-5 py-3 flex items-center gap-3 text-sm">
                  <span className="text-[10px] font-mono uppercase tracking-[0.06em] px-2 py-0.5 rounded-full border bg-sage-50 border-sage-200 text-sage-700">
                    {r.channel}
                  </span>
                  <span className="font-mono text-[11px] text-ink-400">
                    {r.confirmationCode}
                  </span>
                  <span className="flex-1 truncate font-mono text-[12px] text-ink-700">
                    {r.externalRef}
                  </span>
                  <span className="font-mono text-[11px] text-ink-500 tabular-nums whitespace-nowrap">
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

const TH = 'px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400 border-b border-bone-200'
