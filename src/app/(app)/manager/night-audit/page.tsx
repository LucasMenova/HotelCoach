'use client'

/**
 * Night Audit — fechamento operacional do dia.
 *
 * Fluxo:
 *   · night_audit_overview calcula a prévia ao vivo + relatório (receita
 *     por tipo, pagamentos por método, divergências), agendamento,
 *     histórico e execuções numa chamada
 *   · run_night_audit fecha o dia; o PDF é gerado aqui e arquivado no
 *     storage (night-audit-reports/<hotel>/...)
 *   · o fechamento também roda sozinho no horário configurado
 *     (/api/cron/night-audit) — o histórico mostra "agendado"
 *   · depois de fechado, o dia fica travado: estadia encerrada não reabre
 *     e lançamento do dia não é estornado (regras configuráveis abaixo)
 */
import { useCallback, useMemo, useState } from 'react'
import {
  ClipboardCheck, AlertCircle, CheckCircle2, History, Bed, TrendingUp, DollarSign,
  Sparkles, Wrench, Check, Loader2, FileDown, Settings2, Clock, Lock, ChevronDown, ChevronUp,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import {
  NIGHT_AUDIT_BUCKET, PAYMENT_METHOD_LABEL, REVENUE_KIND_LABEL, buildNightAuditPdf,
  nightAuditPdfFilename, nightAuditStoragePath,
  type NightAuditHotel, type NightAuditReport, type NightAuditSnapshot,
} from '@/lib/night-audit-pdf'

function formatBRL(n: number): string {
  return Number(n || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}

function dateLabel(ymd: string, opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }): string {
  return new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), opts)
}

type Preview = {
  audit_date: string
  already_closed: boolean
  total_rooms: number
  rooms_occupied: number
  rooms_arrival: number
  rooms_departure: number
  rooms_in_house: number
  rooms_no_show: number
  occupancy_pct: number
  adr: number
  revpar: number
  room_revenue: number
  total_revenue: number
  total_payments: number
  ar_balance: number
  pending_folios: number
  pending_charges_total: number
  rooms_dirty: number
  rooms_out_of_service: number
}

type Settings = {
  enabled: boolean
  run_at: string
  timezone: string
  timezone_override: string | null
  lock_reopen_stays: boolean
  lock_closed_postings: boolean
  notify: boolean
  saved: boolean
}

type HistoryRow = {
  id: string
  audit_date: string
  closed_at: string
  occupancy_pct: number
  adr: number
  revpar: number
  total_revenue: number
  rooms_occupied: number
  total_rooms: number
  notes: string | null
  trigger_kind: 'manual' | 'scheduled'
  pdf_path: string | null
  closed_by_name: string | null
  divergences_count: number
}

type RunRow = {
  id: string
  audit_date: string
  trigger_kind: 'manual' | 'scheduled'
  status: 'ok' | 'skipped' | 'error'
  message: string | null
  started_at: string
  actor_name: string | null
}

type Overview = {
  ok: boolean
  audit_date: string
  today: string
  preview: Preview
  report: NightAuditReport
  closed: (NightAuditSnapshot & { pdf_path: string | null }) | null
  settings: Settings
  closed_through: string | null
  next_business_date: string
  can_manage: boolean
  history: HistoryRow[]
  runs: RunRow[]
}

const BR_TIMEZONES = [
  'America/Sao_Paulo', 'America/Bahia', 'America/Fortaleza', 'America/Recife', 'America/Belem',
  'America/Manaus', 'America/Cuiaba', 'America/Porto_Velho', 'America/Rio_Branco', 'America/Noronha',
]

export default function NightAuditPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { mode: fxMode } = useFx()
  const reduceMotion = useReducedMotion()
  const fxLite = fxMode === 'lite' || !!reduceMotion
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [data, setData] = useState<Overview | null>(null)
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [pdfBusy, setPdfBusy] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('night_audit_overview', {
        p_property_id: propertyId,
        p_audit_date: selectedDate,
      })
      setLoadFailed(!!error)
      if (!error && r) setData(r as Overview)
    } finally {
      setLoading(false)
    }
  }, [propertyId, selectedDate])

  usePageBootstrap(load, setLoading)

  const hotel: NightAuditHotel = useMemo(() => ({
    name: currentProperty?.name ?? 'Hotel',
    timezone: data?.settings.timezone ?? 'America/Sao_Paulo',
  }), [currentProperty?.name, data?.settings.timezone])

  /** Gera o PDF de um dia fechado, arquiva no storage e baixa. */
  const archiveAndDownload = useCallback(async (auditId: string, existingPath: string | null) => {
    if (!propertyId) return
    setPdfBusy(auditId)
    try {
      if (existingPath) {
        const { data: signed, error } = await supabase.storage.from(NIGHT_AUDIT_BUCKET).createSignedUrl(existingPath, 120)
        if (!error && signed?.signedUrl) { window.open(signed.signedUrl, '_blank', 'noopener'); return }
      }
      const { data: r, error } = await supabase.rpc('night_audit_get', { p_audit_id: auditId })
      const payload = r as { ok: boolean; audit?: NightAuditSnapshot; hotel?: NightAuditHotel } | null
      if (error || !payload?.ok || !payload.audit) {
        toast.error(tt('na.pdfError', 'Não foi possível gerar o PDF. Tente de novo em um momento.'))
        return
      }
      const pdfHotel = payload.hotel ?? hotel
      const doc = buildNightAuditPdf(pdfHotel, payload.audit)
      const path = nightAuditStoragePath(propertyId, payload.audit.audit_date, auditId)
      const blob = doc.output('blob')
      const { error: upErr } = await supabase.storage.from(NIGHT_AUDIT_BUCKET)
        .upload(path, blob, { contentType: 'application/pdf', upsert: true })
      if (!upErr) await supabase.rpc('night_audit_attach_pdf', { p_audit_id: auditId, p_path: path })
      doc.save(nightAuditPdfFilename(pdfHotel.name, payload.audit.audit_date))
    } finally {
      setPdfBusy(null)
    }
  }, [propertyId, hotel, tt])

  const doRunAudit = async () => {
    if (!propertyId || !data) return
    const ok = await confirm({
      title: tt('na.confirmTitle', `Fechar ${dateLabel(data.audit_date, { day: '2-digit', month: 'long' })}?`),
      description: tt('na.confirmDesc', 'O dia vira snapshot oficial. Depois disso, estadias encerradas não reabrem e lançamentos do dia não são estornados.'),
      confirmLabel: tt('na.confirmAction', 'Fechar o dia'),
    })
    if (!ok) return
    setRunning(true)
    try {
      const { data: r, error } = await supabase.rpc('run_night_audit', {
        p_property_id: propertyId,
        p_audit_date: data.audit_date,
        p_notes: notes.trim() || null,
      })
      if (error) { toast.error(error.message); return }
      const result = r as { ok: boolean; audit_id?: string; error?: string }
      if (!result.ok || !result.audit_id) {
        toast.error(result.error === 'already_closed'
          ? tt('na.alreadyClosed', 'Este dia já foi auditado.')
          : result.error === 'future_date'
            ? tt('na.futureDate', 'Não é possível auditar um dia futuro.')
            : tt('na.runError', 'Não foi possível fechar o dia. Tente de novo em um momento.'))
        return
      }
      toast.success(tt('na.closed', 'Dia auditado'))
      setNotes('')
      await archiveAndDownload(result.audit_id, null)
      await load()
    } finally {
      setRunning(false)
    }
  }

  if (loading && !data) {
    return (
      <div className="page-enter">
        <Header title={tt('nav.nightAudit', 'Auditoria noturna')} />
        <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6" aria-busy="true">
          <div className="space-y-3">
            <div className="h-3 w-40 rounded-full skeleton-shimmer" />
            <div className="h-9 w-72 rounded-full skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-[14px] skeleton-shimmer" />)}
          </div>
          <div className="h-44 rounded-[14px] skeleton-shimmer" />
          <p className="mono-label text-center">{t('common.loading')}</p>
        </div>
      </div>
    )
  }

  const preview = data?.preview ?? null
  const report = data?.report ?? null
  const divergences = report?.divergences ?? []
  const steps = preview ? buildSteps(preview, divergences.length, tt) : []
  const stepsDone = steps.filter(s => s.done).length
  const progress = steps.length > 0 ? stepsDone / steps.length : 0
  const isToday = data ? data.audit_date === data.today : true
  const pendingBusinessDay = data && data.next_business_date !== data.audit_date
    && (!data.closed_through || data.closed_through < data.next_business_date)
    ? data.next_business_date : null

  return (
    <div className="page-enter">
      <Header title={tt('nav.nightAudit', 'Auditoria noturna')} />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6">
        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="kicker">{tt('na.kicker', 'Fechamento')} · {data ? dateLabel(data.audit_date, { day: '2-digit', month: 'long', year: 'numeric' }) : ''}</p>
            <h1 className="font-display text-[34px] md:text-[44px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
              {tt('nav.nightAudit', 'Auditoria noturna')}
            </h1>
            <p className="text-sm text-ink-400 mt-2 max-w-xl">
              {data?.settings.enabled
                ? tt('na.subtitleAuto', `Fecha sozinho às ${data.settings.run_at} (${data.settings.timezone.replace('America/', '').replace('_', ' ')}).`)
                : tt('na.subtitleManual', 'Fechamento manual. Ative o agendamento abaixo.')}
              {data?.closed_through && ` ${tt('na.closedThrough', 'Auditado até')} ${dateLabel(data.closed_through, { day: '2-digit', month: '2-digit' })}.`}
            </p>
          </div>
          <label className="block">
            <span className="cc-label">{tt('na.day', 'Dia')}</span>
            <input
              type="date"
              value={data?.audit_date ?? ''}
              max={data?.today}
              onChange={e => setSelectedDate(e.target.value || null)}
              className="input font-mono !py-2 !text-sm"
            />
          </label>
        </Reveal>

        {pendingBusinessDay && isToday && (
          <div className="rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
            <p className="text-sm text-status-attention-text flex items-center gap-2">
              <Clock size={15} strokeWidth={1.5} />
              {tt('na.pendingDay', `${dateLabel(pendingBusinessDay, { day: '2-digit', month: 'long' })} ainda não foi auditado.`)}
            </p>
            <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => setSelectedDate(pendingBusinessDay)}>
              {tt('na.openDay', 'Abrir o dia')}
            </button>
          </div>
        )}

        {(!preview || loadFailed) && (
          <div className="card-luxury">
            <EmptyState
              icon={<ClipboardCheck size={28} strokeWidth={1.5} />}
              title={tt('na.noPreview', 'Sem prévia para este dia.')}
              description={tt('na.loadError', 'Não foi possível carregar a auditoria. Tente de novo em um momento.')}
            />
          </div>
        )}

        {preview && data && (
          <>
            <Reveal delay={0.05}>
              <section className="card-luxury p-5 md:p-6">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <p className="kicker">{tt('na.steps', 'Passos do fechamento')}</p>
                    <p className="font-display text-[28px] leading-none text-ink-700 mt-2 tabular-nums">
                      {stepsDone}<span className="text-ink-300"> {tt('common.of', 'de')} {steps.length}</span>
                    </p>
                  </div>
                  {preview.already_closed ? (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-status-ready-border bg-status-ready-soft px-3 py-1.5 text-xs text-status-ready-text">
                        <CheckCircle2 size={14} strokeWidth={1.5} />
                        {data.closed?.trigger_kind === 'scheduled' ? tt('na.closedAuto', 'Auditado · agendado') : tt('na.closedManual', 'Dia auditado')}
                      </span>
                      {data.closed && (
                        <button
                          type="button"
                          onClick={() => archiveAndDownload(data.closed!.id, data.closed!.pdf_path)}
                          disabled={pdfBusy === data.closed.id}
                          className="cc-btn-secondary !py-1.5 !text-xs"
                        >
                          {pdfBusy === data.closed.id ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <FileDown size={13} strokeWidth={1.5} />}
                          PDF
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="mono-label pt-1">{Math.round(progress * 100)}% {tt('na.ready', 'pronto')}</span>
                  )}
                </div>
                <div className="mt-4 h-1.5 w-full rounded-full bg-bone-200 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={stepsDone}>
                  <motion.div
                    className="h-full rounded-full bg-sage-500"
                    initial={fxLite ? false : { width: 0 }}
                    animate={{ width: `${progress * 100}%` }}
                    transition={{ duration: 0.26, ease: [0.2, 0.7, 0.2, 1] }}
                  />
                </div>
                <ol className="mt-5 grid gap-2 sm:grid-cols-2">
                  {steps.map((s, i) => (
                    <li
                      key={s.id}
                      className={cn('flex items-center gap-3 rounded-[14px] border px-3 py-2.5',
                        s.done ? 'border-status-ready-border bg-status-ready-soft' : 'border-status-attention-border bg-status-attention-soft')}
                    >
                      <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
                        s.done ? 'bg-sage-500 text-bone-50' : 'border border-status-attention-border text-status-attention-text')}>
                        {s.done ? <Check size={13} strokeWidth={1.5} /> : <span className="font-mono text-[10px]">{String(i + 1).padStart(2, '0')}</span>}
                      </span>
                      <div className="min-w-0">
                        <p className={cn('text-sm', s.done ? 'text-ink-700' : 'text-status-attention-text')}>{s.label}</p>
                        <p className="mono-label truncate">{s.meta}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            </Reveal>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KpiCard icon={<Bed size={14} strokeWidth={1.5} />} label={tt('na.occupancy', 'Ocupação')} value={preview.occupancy_pct}
                format={(n) => `${n.toFixed(1)}%`} hint={`${preview.rooms_occupied} ${tt('common.of', 'de')} ${preview.total_rooms} ${tt('na.rooms', 'quartos')}`} />
              <KpiCard icon={<DollarSign size={14} strokeWidth={1.5} />} label={tt('na.revenue', 'Receita')} value={preview.total_revenue}
                format={formatBRL} hint={`${tt('na.received', 'Recebido')} ${formatBRL(preview.total_payments)}`} />
              <KpiCard icon={<TrendingUp size={14} strokeWidth={1.5} />} label="ADR" value={preview.adr}
                format={formatBRL} hint={`RevPAR ${formatBRL(preview.revpar)}`} />
              <KpiCard icon={<AlertCircle size={14} strokeWidth={1.5} />} label={tt('na.receivable', 'A receber')} value={preview.ar_balance}
                format={formatBRL} hint={`${preview.pending_folios} ${tt('na.openFolios', 'folios em aberto')}`}
                tone={preview.ar_balance > 0 ? 'alert' : 'ready'} />
            </div>

            {/* Divergências */}
            <Reveal delay={0.08}>
              <section className="card-luxury overflow-hidden">
                <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between">
                  <h2 className="font-display text-xl text-ink-700">{tt('na.divergences', 'Divergências')}</h2>
                  <span className="mono-label">{divergences.length}</span>
                </div>
                {divergences.length === 0 ? (
                  <EmptyState title={tt('na.noDivergences', 'Nada diverge.')} meta={tt('na.noDivergencesMeta', 'folios, chegadas e caixa conferidos')} className="py-8" />
                ) : (
                  <ul className="divide-y divide-cc-border">
                    {divergences.map(d => (
                      <li key={d.code} className="px-5 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className={cn('text-sm flex items-center gap-2', d.severity === 'alert' ? 'text-status-alert-text' : 'text-status-attention-text')}>
                            <AlertCircle size={14} strokeWidth={1.5} />
                            {d.label}
                          </p>
                          <span className="font-mono text-[12px] tabular-nums text-ink-500">
                            {d.count}{d.amount ? ` · ${formatBRL(d.amount)}` : ''}
                          </span>
                        </div>
                        {(d.items ?? []).length > 0 && (
                          <p className="mono-label !normal-case !tracking-normal mt-1 line-clamp-2">
                            {(d.items ?? []).slice(0, 4).map(it => `${it.ref} · ${it.detail}`).join('  ·  ')}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </Reveal>

            {/* Receita x pagamentos */}
            <div className="grid gap-3 md:grid-cols-2">
              <BreakdownCard
                title={tt('na.revenueByKind', 'Receita por tipo')}
                rows={(report?.revenue_by_kind ?? []).map(r => ({ label: REVENUE_KIND_LABEL[r.kind] ?? r.kind, value: r.amount }))}
                total={preview.total_revenue}
                empty={tt('na.noRevenue', 'Sem lançamentos no dia.')}
              />
              <BreakdownCard
                title={tt('na.paymentsByMethod', 'Pagamentos por método')}
                rows={(report?.payments_by_method ?? []).map(p => ({ label: `${PAYMENT_METHOD_LABEL[p.method] ?? p.method} · ${p.count}`, value: p.amount }))}
                total={preview.total_payments}
                empty={tt('na.noPayments', 'Sem pagamentos no dia.')}
              />
            </div>

            <Reveal delay={0.1}>
              <section className="card-luxury overflow-hidden">
                <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between">
                  <h2 className="font-display text-xl text-ink-700">{tt('na.movement', 'Movimento')}</h2>
                  <span className="mono-label">{dateLabel(data.audit_date, { day: '2-digit', month: '2-digit' })}</span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-cc-border">
                  <MovStat label={tt('na.arrivals', 'Chegadas')} value={preview.rooms_arrival} />
                  <MovStat label={tt('na.departures', 'Saídas')} value={preview.rooms_departure} />
                  <MovStat label={tt('na.inHouse', 'Em casa')} value={preview.rooms_in_house} />
                  <MovStat label="No-show" value={preview.rooms_no_show} tone={preview.rooms_no_show > 0 ? 'alert' : undefined} />
                </div>
                <div className="divide-y divide-cc-border border-t border-cc-border">
                  <PendingRow icon={<DollarSign size={14} strokeWidth={1.5} />} label={tt('na.openFoliosLabel', 'Folios em aberto')}
                    count={preview.pending_folios} detail={preview.pending_charges_total > 0 ? formatBRL(preview.pending_charges_total) : undefined} tone="alert" />
                  <PendingRow icon={<Sparkles size={14} strokeWidth={1.5} />} label={tt('na.dirtyRooms', 'Quartos sujos')} count={preview.rooms_dirty} />
                  <PendingRow icon={<Wrench size={14} strokeWidth={1.5} />} label={tt('na.oosRooms', 'Quartos fora de serviço')} count={preview.rooms_out_of_service} />
                </div>
              </section>
            </Reveal>

            {!preview.already_closed && (
              <section className="card-luxury p-5 md:p-6 space-y-4">
                <div>
                  <label htmlFor="night-audit-notes" className="cc-label">{tt('na.notes', 'Observações · opcional')}</label>
                  <textarea
                    id="night-audit-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    placeholder={tt('na.notesPlaceholder', 'Algo que mereça registro do dia')}
                    className="input !py-2.5 !text-sm w-full resize-none"
                  />
                </div>
                <button onClick={doRunAudit} disabled={running} className="cc-btn-primary w-full !py-3">
                  {running ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <ClipboardCheck size={15} strokeWidth={1.5} />}
                  {running ? tt('na.running', 'Auditando…') : tt('na.run', 'Concluir auditoria')}
                </button>
                <p className="font-mono text-[11px] text-ink-400 text-center">
                  {tt('na.runHint', 'Lança diárias pendentes, marca quartos de saída como sujos, gera o PDF e trava o dia.')}
                </p>
              </section>
            )}

            {/* Agendamento e regras */}
            <section className="card-luxury overflow-hidden">
              <button
                type="button"
                onClick={() => setShowSettings(v => !v)}
                className="w-full px-5 py-4 flex items-center justify-between text-left"
                aria-expanded={showSettings}
              >
                <span className="flex items-center gap-2">
                  <Settings2 size={15} strokeWidth={1.5} className="text-ink-400" />
                  <span className="font-display text-xl text-ink-700">{tt('na.schedule', 'Agendamento e regras')}</span>
                </span>
                <span className="flex items-center gap-2 mono-label">
                  {data.settings.enabled ? `${tt('na.daily', 'diário')} ${data.settings.run_at}` : tt('na.off', 'desligado')}
                  {showSettings ? <ChevronUp size={14} strokeWidth={1.5} /> : <ChevronDown size={14} strokeWidth={1.5} />}
                </span>
              </button>
              {showSettings && (
                <SettingsForm
                  propertyId={propertyId!}
                  settings={data.settings}
                  canManage={data.can_manage}
                  onSaved={load}
                />
              )}
            </section>
          </>
        )}

        {/* Histórico */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <History size={14} strokeWidth={1.5} className="text-ink-400" />
            <h2 className="kicker">{tt('na.history', 'Histórico')} · {data?.history.length ?? 0}</h2>
          </div>
          {!data || data.history.length === 0 ? (
            <div className="card-luxury">
              <EmptyState title={tt('na.noHistory', 'Nenhuma auditoria anterior.')} meta={tt('na.noHistoryMeta', 'o primeiro fechamento aparece aqui')} className="py-10" />
            </div>
          ) : (
            <div className="card-luxury divide-y divide-cc-border overflow-hidden">
              {data.history.map(h => (
                <div key={h.id} className="px-4 py-3 flex items-center justify-between text-sm flex-wrap gap-2 transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5">
                  <div className="min-w-0">
                    <div className="text-ink-700 font-medium flex items-center gap-2 flex-wrap">
                      <button type="button" className="hover:underline" onClick={() => setSelectedDate(h.audit_date)}>
                        {dateLabel(h.audit_date)}
                      </button>
                      <span className="rounded-full bg-bone-100 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-ink-500">
                        {h.trigger_kind === 'scheduled' ? tt('na.scheduled', 'agendado') : (h.closed_by_name ?? tt('na.manual', 'manual'))}
                      </span>
                      {h.divergences_count > 0 && (
                        <span className="rounded-full bg-status-attention-soft px-2 py-0.5 font-mono text-[10px] text-status-attention-text">
                          {h.divergences_count} {tt('na.divShort', 'diverg.')}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-ink-400 tabular-nums mt-0.5">
                      {tt('na.occShort', 'Ocup')} {Number(h.occupancy_pct).toFixed(1)}% · ADR {formatBRL(h.adr)} · RevPAR {formatBRL(h.revpar)}
                    </div>
                    {h.notes && <div className="text-[12px] text-ink-500 mt-1">“{h.notes}”</div>}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="font-mono tabular-nums font-medium text-ink-700">{formatBRL(Number(h.total_revenue))}</div>
                      <div className="mono-label mt-0.5">{h.rooms_occupied}/{h.total_rooms} {tt('na.rooms', 'quartos')}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => archiveAndDownload(h.id, h.pdf_path)}
                      disabled={pdfBusy === h.id}
                      className="cc-btn-ghost !px-2.5 !py-1.5 !text-xs"
                      aria-label={tt('na.downloadPdf', 'Baixar PDF')}
                    >
                      {pdfBusy === h.id ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <FileDown size={13} strokeWidth={1.5} />}
                      PDF
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {data && data.runs.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Clock size={14} strokeWidth={1.5} className="text-ink-400" />
              <h2 className="kicker">{tt('na.runs', 'Execuções')}</h2>
            </div>
            <div className="card-luxury divide-y divide-cc-border overflow-hidden">
              {data.runs.map(r => (
                <div key={r.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={cn('h-2 w-2 rounded-full shrink-0',
                      r.status === 'ok' ? 'status-dot-green' : r.status === 'skipped' ? 'status-dot-yellow' : 'status-dot-red')} />
                    <span className="text-ink-700">{dateLabel(r.audit_date, { day: '2-digit', month: '2-digit' })}</span>
                    <span className="text-ink-400 truncate">
                      {r.status === 'error' ? (r.message ?? tt('na.runFailed', 'falhou')) : r.status === 'skipped' ? tt('na.runSkipped', 'já estava fechado') : tt('na.runOk', 'fechado')}
                    </span>
                  </span>
                  <span className="mono-label shrink-0">
                    {r.trigger_kind === 'scheduled' ? tt('na.scheduled', 'agendado') : (r.actor_name ?? tt('na.manual', 'manual'))} · {new Date(r.started_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
      <ConfirmHost />
    </div>
  )
}

function SettingsForm({
  propertyId, settings, canManage, onSaved,
}: { propertyId: string; settings: Settings; canManage: boolean; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [form, setForm] = useState({
    enabled: settings.enabled,
    run_at: settings.run_at,
    timezone: settings.timezone,
    lock_reopen_stays: settings.lock_reopen_stays,
    lock_closed_postings: settings.lock_closed_postings,
    notify: settings.notify,
  })
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('night_audit_settings_save', { p_property_id: propertyId, p_patch: form })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(r?.error === 'invalid_timezone' ? tt('na.badTz', 'Fuso horário inválido.') : tt('na.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      toast.success(tt('na.saved', 'Agendamento salvo'))
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  const toggle = (key: 'enabled' | 'lock_reopen_stays' | 'lock_closed_postings' | 'notify', label: string, hint: string) => (
    <label className="flex items-start gap-3 py-2 cursor-pointer">
      <input
        type="checkbox"
        checked={form[key]}
        disabled={!canManage}
        onChange={e => setForm(f => ({ ...f, [key]: e.target.checked }))}
        className="mt-1 h-4 w-4 accent-[var(--color-brand)]"
      />
      <span>
        <span className="block text-sm text-ink-700">{label}</span>
        <span className="block mono-label !normal-case !tracking-normal">{hint}</span>
      </span>
    </label>
  )

  return (
    <div className="px-5 pb-5 space-y-3 border-t border-cc-border pt-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="cc-label">{tt('na.runAt', 'Horário do fechamento')}</span>
          <input type="time" value={form.run_at} disabled={!canManage}
            onChange={e => setForm(f => ({ ...f, run_at: e.target.value }))} className="input font-mono" />
        </label>
        <label className="block">
          <span className="cc-label">{tt('na.timezone', 'Fuso do hotel')}</span>
          <select value={form.timezone} disabled={!canManage}
            onChange={e => setForm(f => ({ ...f, timezone: e.target.value }))} className="input">
            {Array.from(new Set([form.timezone, ...BR_TIMEZONES])).map(tz => (
              <option key={tz} value={tz}>{tz.replace('America/', '').replace('_', ' ')}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="mono-label !normal-case !tracking-normal">
        {tt('na.runAtHint', 'Antes do meio-dia fecha o dia anterior; à tarde ou à noite fecha o próprio dia.')}
      </p>
      <div className="divide-y divide-cc-border">
        {toggle('enabled', tt('na.autoRun', 'Fechar automaticamente'), tt('na.autoRunHint', 'O PDF é arquivado e aparece no histórico.'))}
        {toggle('lock_reopen_stays', tt('na.lockStays', 'Travar estadias de dias auditados'),
          tt('na.lockStaysHint', 'Impede reabrir check-out, desfazer check-in e mudar datas já fechadas.'))}
        {toggle('lock_closed_postings', tt('na.lockPostings', 'Travar lançamentos de dias auditados'),
          tt('na.lockPostingsHint', 'Estorno e edição viram ajuste no dia corrente.'))}
        {toggle('notify', tt('na.notify', 'Avisar dono e gerente'), tt('na.notifyHint', 'Notificação com ocupação, receita e divergências.'))}
      </div>
      {canManage ? (
        <div className="flex justify-end">
          <button type="button" onClick={save} disabled={busy} className="cc-btn-secondary">
            {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Lock size={14} strokeWidth={1.5} />}
            {tt('common.save', 'Salvar')}
          </button>
        </div>
      ) : (
        <p className="mono-label">{tt('na.managerOnly', 'Só gerente ou dono altera.')}</p>
      )}
    </div>
  )
}

type Step = { id: string; label: string; meta: string; done: boolean }

function buildSteps(p: Preview, divergences: number, tt: (k: string, f: string) => string): Step[] {
  return [
    { id: 'movement', label: tt('na.stepMovement', 'Movimento conferido'), meta: `${p.rooms_arrival} ${tt('na.arrivalsLower', 'chegadas')} · ${p.rooms_departure} ${tt('na.departuresLower', 'saídas')}`, done: true },
    { id: 'divergences', label: tt('na.stepDivergences', 'Divergências'), meta: divergences > 0 ? `${divergences} ${tt('na.toReview', 'para revisar')}` : tt('na.none', 'nenhuma'), done: divergences === 0 },
    { id: 'folios', label: tt('na.stepFolios', 'Folios fechados'), meta: p.pending_folios > 0 ? `${p.pending_folios} ${tt('na.open', 'em aberto')}` : tt('na.noneOpen', 'nenhum em aberto'), done: p.pending_folios === 0 },
    { id: 'housekeeping', label: tt('na.stepHousekeeping', 'Governança'), meta: p.rooms_dirty > 0 ? `${p.rooms_dirty} ${tt('na.dirtyLower', 'quartos sujos')}` : tt('na.roomsReady', 'quartos prontos'), done: p.rooms_dirty === 0 },
    { id: 'maintenance', label: tt('na.stepMaintenance', 'Manutenção'), meta: p.rooms_out_of_service > 0 ? `${p.rooms_out_of_service} ${tt('na.oosLower', 'fora de serviço')}` : tt('na.noBlock', 'nenhum bloqueio'), done: p.rooms_out_of_service === 0 },
    { id: 'snapshot', label: tt('na.stepSnapshot', 'Snapshot do dia'), meta: p.already_closed ? tt('na.recorded', 'registrado') : tt('na.awaiting', 'aguardando conclusão'), done: p.already_closed },
  ]
}

function BreakdownCard({ title, rows, total, empty }: { title: string; rows: Array<{ label: string; value: number }>; total: number; empty: string }) {
  return (
    <section className="card-luxury overflow-hidden">
      <div className="px-5 py-3.5 border-b border-cc-border flex items-baseline justify-between">
        <h3 className="kicker">{title}</h3>
        <span className="font-mono text-[12px] tabular-nums text-ink-700">{formatBRL(total)}</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-ink-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-cc-border">
          {rows.map(r => (
            <li key={r.label} className="px-5 py-2 flex items-center justify-between text-sm">
              <span className="text-ink-600">{r.label}</span>
              <span className="font-mono text-[12px] tabular-nums text-ink-700">{formatBRL(r.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function KpiCard({
  icon, label, value, format, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number
  format: (n: number) => string
  hint?: string
  tone?: 'attention' | 'alert' | 'ready'
}) {
  const toneClass = tone === 'attention' ? 'text-status-attention-text'
    : tone === 'alert' ? 'text-status-alert-text'
    : tone === 'ready' ? 'text-status-ready-text'
    : 'text-ink-700'
  return (
    <div className={cn('card-luxury p-4', tone === 'alert' && '!border-status-alert-border')}>
      <div className="flex items-center gap-1.5 kicker !text-[10px]">
        <span className="text-ink-400">{icon}</span>
        <span>{label}</span>
      </div>
      <CountUp
        value={Number(value) || 0}
        format={format}
        className={cn('block font-display text-[22px] md:text-[26px] leading-tight mt-2 tabular-nums tracking-[-0.01em]', toneClass)}
      />
      {hint && <div className="font-mono text-[11px] text-ink-400 mt-1">{hint}</div>}
    </div>
  )
}

function MovStat({ label, value, tone }: { label: string; value: number; tone?: 'alert' }) {
  return (
    <div className={cn('px-3 py-4 text-center', tone === 'alert' && 'bg-status-alert-soft')}>
      <div className="mono-label">{label}</div>
      <CountUp
        value={value}
        className={cn('block font-display text-[28px] leading-none tabular-nums mt-2', tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700')}
      />
    </div>
  )
}

function PendingRow({
  icon, label, count, detail, tone = 'attention',
}: { icon: React.ReactNode; label: string; count: number; detail?: string; tone?: 'attention' | 'alert' }) {
  const hasItems = count > 0
  const pill = !hasItems
    ? 'bg-bone-100 text-ink-400'
    : tone === 'alert'
      ? 'bg-status-alert-soft text-status-alert-text border border-status-alert-border'
      : 'bg-status-attention-soft text-status-attention-text border border-status-attention-border'
  return (
    <div className={cn('px-5 py-3 flex items-center justify-between text-sm transition-opacity duration-mh-base ease-mh', !hasItems && 'opacity-60')}>
      <div className="flex items-center gap-2.5">
        <span className={hasItems ? (tone === 'alert' ? 'text-status-alert-text' : 'text-status-attention-text') : 'text-ink-400'}>{icon}</span>
        <span className="text-ink-700">{label}</span>
      </div>
      <div className="flex items-center gap-2">
        {detail && <span className="font-mono text-[12px] text-ink-500 tabular-nums">{detail}</span>}
        <span className={cn('min-w-[28px] text-center text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full', pill)}>
          {hasItems ? count : <Check size={11} strokeWidth={1.5} className="inline -mt-0.5" />}
        </span>
      </div>
    </div>
  )
}
