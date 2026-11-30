'use client'

/**
 * Night Audit — fechamento operacional do dia.
 *
 * Diferente do cash-close (que só fecha caixa), o night audit consolida
 * a operação inteira: occupancy, ADR, RevPAR, AR balance, pendências
 * de housekeeping e folios em aberto. É o snapshot oficial do dia.
 *
 * Fluxo:
 *   · preview_night_audit calcula ao vivo (não persiste)
 *   · Lucas revisa pendências (folios sem checkout, quartos dirty)
 *   · run_night_audit cria o snapshot e marca o dia como auditado
 *   · Histórico: lista os audits anteriores
 */
import { useCallback, useMemo, useState } from 'react'
import {
  ClipboardCheck, AlertCircle, CheckCircle2, History,
  Bed, TrendingUp, DollarSign, Sparkles, Wrench, Check, Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'

import { getBcpLocaleNow } from '@/lib/utils'
function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatBRL(n: number): string {
  return n.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}

type Preview = {
  ok: boolean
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
  total_revenue: number
  total_payments: number
  ar_balance: number
  pending_folios: number
  pending_charges_total: number
  rooms_dirty: number
  rooms_out_of_service: number
}

type AuditHistory = {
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
}

export default function NightAuditPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const { mode: fxMode } = useFx()
  const reduceMotion = useReducedMotion()
  const fxLite = fxMode === 'lite' || !!reduceMotion
  const propertyId = currentProperty?.id

  const today = useMemo(() => toYmd(new Date()), [])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [history, setHistory] = useState<AuditHistory[]>([])
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)

    const [{ data: pData, error: pErr }, { data: hData }] = await Promise.all([
      supabase.rpc('preview_night_audit', {
        p_property_id: propertyId,
        p_audit_date: today,
      }),
      supabase.from('night_audits').select('*')
        .eq('property_id', propertyId)
        .order('audit_date', { ascending: false })
        .limit(30),
    ])
    if (pErr) toast.error(pErr.message)
    else if (pData) setPreview(pData as Preview)
    setHistory((hData ?? []) as AuditHistory[])
    setLoading(false)
  }, [propertyId, today])

  usePageBootstrap(load, setLoading)

  const doRunAudit = async () => {
    if (!propertyId || !preview) return
    if (preview.already_closed) { toast.error('Auditoria do dia já concluída'); return }
    setRunning(true)
    const { data, error } = await supabase.rpc('run_night_audit', {
      p_property_id: propertyId,
      p_audit_date: today,
      p_notes: notes.trim() || null,
    })
    setRunning(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; audit_id?: string; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Auditoria concluída')
    setNotes('')
    await load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title={tt('nav.nightAudit', 'Auditoria noturna')} />
        <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6" aria-busy="true">
          <div className="space-y-3">
            <div className="h-3 w-40 rounded-full skeleton-shimmer" />
            <div className="h-9 w-72 rounded-full skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
          </div>
          <div className="h-44 rounded-[20px] skeleton-shimmer" />
          <p className="mono-label text-center">{t('common.loading')}</p>
        </div>
      </div>
    )
  }

  const steps = preview ? buildSteps(preview) : []
  const stepsDone = steps.filter(s => s.done).length
  const progress = steps.length > 0 ? stepsDone / steps.length : 0
  const divergences = preview
    ? [
        preview.ar_balance > 0 && `${formatBRL(preview.ar_balance)} a receber`,
        preview.rooms_no_show > 0 && `${preview.rooms_no_show} no-show`,
        preview.pending_folios > 0 && `${preview.pending_folios} ${preview.pending_folios === 1 ? 'folio em aberto' : 'folios em aberto'}`,
      ].filter(Boolean) as string[]
    : []

  return (
    <div className="page-enter">
      <Header title={tt('nav.nightAudit', 'Auditoria noturna')} />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6">
        <Reveal>
          <p className="kicker">Fechamento · {new Date().toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long', year: 'numeric' })}</p>
          <h1 className="font-display text-[34px] md:text-[44px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
            Auditoria noturna
          </h1>
          <p className="text-sm text-ink-400 mt-2 max-w-xl">
            Ocupação, receita, saldo a receber e pendências consolidados no snapshot oficial do dia.
          </p>
        </Reveal>

        {!preview && (
          <div className="card-luxury">
            <EmptyState
              icon={<ClipboardCheck size={28} strokeWidth={1.5} />}
              title="Sem prévia para hoje."
              description="Não foi possível calcular a auditoria. Tente de novo em um momento."
              meta={`data · ${today}`}
            />
          </div>
        )}

        {preview && (
          <>
            {/* Progresso do fechamento */}
            <Reveal delay={0.05}>
              <section className={`card-luxury p-5 md:p-6 ${preview.already_closed ? 'liquid-edge' : ''}`}>
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <p className="kicker">Passos do fechamento</p>
                    <p className="font-display text-[28px] leading-none text-ink-700 mt-2 tabular-nums">
                      {stepsDone}<span className="text-ink-300"> de {steps.length}</span>
                    </p>
                  </div>
                  {preview.already_closed ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-status-ready-border bg-status-ready-soft px-3 py-1.5 text-xs text-status-ready-text">
                      <CheckCircle2 size={14} strokeWidth={1.5} />
                      Dia auditado
                    </span>
                  ) : (
                    <span className="mono-label pt-1">{Math.round(progress * 100)}% pronto</span>
                  )}
                </div>

                <div className="mt-4 h-1.5 w-full rounded-full bg-bone-200 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={stepsDone}>
                  <motion.div
                    className="h-full rounded-full bg-gradient-to-r from-sage-500 via-sage-400 to-clay-400"
                    initial={fxLite ? false : { width: 0 }}
                    animate={{ width: `${progress * 100}%` }}
                    transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1], delay: 0.2 }}
                  />
                </div>

                <ol className="mt-5 grid gap-2 sm:grid-cols-2">
                  {steps.map((s, i) => (
                    <motion.li
                      key={s.id}
                      initial={fxLite ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
                      transition={{ duration: 0.4, delay: 0.25 + i * 0.06, ease: [0.2, 0.8, 0.2, 1] }}
                      className={`flex items-center gap-3 rounded-[14px] border px-3 py-2.5 ${
                        s.done
                          ? 'border-status-ready-border bg-status-ready-soft'
                          : 'border-status-attention-border bg-status-attention-soft'
                      }`}
                    >
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                        s.done ? 'bg-sage-500 text-bone-50' : 'border border-status-attention-border text-status-attention-text'
                      }`}>
                        {s.done ? <Check size={13} strokeWidth={1.5} /> : <span className="font-mono text-[10px]">{String(i + 1).padStart(2, '0')}</span>}
                      </span>
                      <div className="min-w-0">
                        <p className={`text-sm ${s.done ? 'text-ink-700' : 'text-status-attention-text'}`}>{s.label}</p>
                        <p className="mono-label truncate">{s.meta}</p>
                      </div>
                    </motion.li>
                  ))}
                </ol>
              </section>
            </Reveal>

            {/* Divergências */}
            {divergences.length > 0 && !preview.already_closed && (
              <div role="alert" className="rounded-[20px] border border-status-alert-border bg-status-alert-soft px-4 py-3 flex items-start gap-3 animate-scale-in">
                <AlertCircle size={16} strokeWidth={1.5} className="text-status-alert-text mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-status-alert-text">Divergências antes de fechar</p>
                  <p className="text-[13px] text-status-alert-text mt-0.5">{divergences.join(' · ')}</p>
                </div>
              </div>
            )}

            {/* KPIs principais */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KpiCard
                icon={<Bed size={14} strokeWidth={1.5} />}
                label="Ocupação"
                value={preview.occupancy_pct}
                format={(n) => `${n.toFixed(1)}%`}
                hint={`${preview.rooms_occupied} de ${preview.total_rooms} quartos`}
              />
              <KpiCard
                icon={<DollarSign size={14} strokeWidth={1.5} />}
                label="Receita"
                value={preview.total_revenue}
                format={formatBRL}
                hint={`Pago ${formatBRL(preview.total_payments)}`}
              />
              <KpiCard
                icon={<TrendingUp size={14} strokeWidth={1.5} />}
                label="ADR"
                value={preview.adr}
                format={formatBRL}
                hint={`RevPAR ${formatBRL(preview.revpar)}`}
              />
              <KpiCard
                icon={<AlertCircle size={14} strokeWidth={1.5} />}
                label="A receber"
                value={preview.ar_balance}
                format={formatBRL}
                hint={`${preview.pending_folios} folios em aberto`}
                tone={preview.ar_balance > 0 ? 'alert' : 'ready'}
              />
            </div>

            {/* Movimento do dia */}
            <Reveal delay={0.1}>
              <section className="card-luxury overflow-hidden">
                <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between">
                  <h2 className="font-display text-xl text-ink-700">Movimento</h2>
                  <span className="mono-label">hoje</span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-cc-border">
                  <MovStat label="Chegadas" value={preview.rooms_arrival} />
                  <MovStat label="Saídas" value={preview.rooms_departure} />
                  <MovStat label="In-house" value={preview.rooms_in_house} />
                  <MovStat label="No-show" value={preview.rooms_no_show} tone={preview.rooms_no_show > 0 ? 'alert' : undefined} />
                </div>
              </section>
            </Reveal>

            {/* Pendências */}
            <Reveal delay={0.15}>
              <section className="card-luxury overflow-hidden">
                <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between">
                  <h2 className="font-display text-xl text-ink-700">Pendências</h2>
                  <span className="mono-label">
                    {preview.pending_folios + preview.rooms_dirty + preview.rooms_out_of_service} itens
                  </span>
                </div>
                <div className="divide-y divide-cc-border">
                  <PendingRow
                    icon={<DollarSign size={14} strokeWidth={1.5} />}
                    label="Folios em aberto"
                    count={preview.pending_folios}
                    detail={preview.pending_charges_total > 0 ? formatBRL(preview.pending_charges_total) : undefined}
                    tone="alert"
                  />
                  <PendingRow
                    icon={<Sparkles size={14} strokeWidth={1.5} />}
                    label="Quartos sujos"
                    count={preview.rooms_dirty}
                  />
                  <PendingRow
                    icon={<Wrench size={14} strokeWidth={1.5} />}
                    label="Quartos fora de serviço"
                    count={preview.rooms_out_of_service}
                  />
                </div>
              </section>
            </Reveal>

            {/* Confirmação */}
            {!preview.already_closed && (
              <Reveal delay={0.2}>
                <section className="glass-strong liquid-edge rounded-[28px] p-5 md:p-6 space-y-4">
                  <div>
                    <label htmlFor="night-audit-notes" className="cc-label">
                      Observações · opcional
                    </label>
                    <textarea
                      id="night-audit-notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={2}
                      placeholder="Algo que mereça registro do dia…"
                      className="input !py-2.5 !text-sm w-full resize-none"
                    />
                  </div>
                  <button
                    onClick={doRunAudit}
                    disabled={running}
                    className="cc-btn-primary w-full !py-3"
                  >
                    {running
                      ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" />
                      : <ClipboardCheck size={15} strokeWidth={1.5} />}
                    {running ? 'Auditando…' : 'Concluir auditoria'}
                  </button>
                  <p className="font-mono text-[11px] text-ink-400 text-center">
                    Cria o snapshot do dia. Quartos com checkout hoje passam a sujo.
                  </p>
                </section>
              </Reveal>
            )}
          </>
        )}

        {/* Histórico */}
        <Reveal delay={0.25}>
          <section>
            <div className="flex items-center gap-2 mb-3">
              <History size={14} strokeWidth={1.5} className="text-ink-400" />
              <h2 className="kicker">Histórico · {history.length}</h2>
            </div>
            {history.length === 0 ? (
              <div className="card-luxury">
                <EmptyState
                  title="Nenhuma auditoria anterior."
                  meta="o primeiro snapshot aparece aqui"
                  className="py-10"
                />
              </div>
            ) : (
              <div className="card-luxury divide-y divide-cc-border overflow-hidden">
                {history.map(h => {
                  const dateStr = new Date(h.audit_date + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), {
                    day: '2-digit', month: 'short', year: 'numeric',
                  })
                  const isToday = h.audit_date === today
                  return (
                    <div key={h.id} className="px-4 py-3 flex items-center justify-between text-sm flex-wrap gap-2 transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5">
                      <div className="min-w-0">
                        <div className="text-ink-700 font-medium flex items-center gap-2">
                          {dateStr}
                          {isToday && (
                            <span className="rounded-full bg-status-ready-soft px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-status-ready-text">
                              hoje
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-ink-400 tabular-nums mt-0.5">
                          Ocup {h.occupancy_pct.toFixed(1)}% · ADR {formatBRL(h.adr)} · RevPAR {formatBRL(h.revpar)}
                        </div>
                        {h.notes && <div className="text-[12px] text-ink-500 italic mt-1">&ldquo;{h.notes}&rdquo;</div>}
                      </div>
                      <div className="text-right">
                        <div className="font-mono tabular-nums font-medium text-ink-700">
                          {formatBRL(Number(h.total_revenue))}
                        </div>
                        <div className="mono-label mt-0.5">
                          {h.rooms_occupied}/{h.total_rooms} quartos
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </Reveal>
      </div>
    </div>
  )
}

type Step = { id: string; label: string; meta: string; done: boolean }

function buildSteps(p: Preview): Step[] {
  return [
    {
      id: 'movement',
      label: 'Movimento conferido',
      meta: `${p.rooms_arrival} chegadas · ${p.rooms_departure} saídas`,
      done: true,
    },
    {
      id: 'folios',
      label: 'Folios fechados',
      meta: p.pending_folios > 0 ? `${p.pending_folios} em aberto` : 'nenhum em aberto',
      done: p.pending_folios === 0,
    },
    {
      id: 'housekeeping',
      label: 'Governança',
      meta: p.rooms_dirty > 0 ? `${p.rooms_dirty} quartos sujos` : 'quartos prontos',
      done: p.rooms_dirty === 0,
    },
    {
      id: 'maintenance',
      label: 'Manutenção',
      meta: p.rooms_out_of_service > 0 ? `${p.rooms_out_of_service} fora de serviço` : 'nenhum bloqueio',
      done: p.rooms_out_of_service === 0,
    },
    {
      id: 'snapshot',
      label: 'Snapshot do dia',
      meta: p.already_closed ? 'registrado' : 'aguardando conclusão',
      done: p.already_closed,
    },
  ]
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
    <div className={`card-luxury p-4 ${tone === 'alert' ? '!border-status-alert-border' : ''}`}>
      <div className="flex items-center gap-1.5 kicker !text-[10px]">
        <span className="text-ink-400">{icon}</span>
        <span>{label}</span>
      </div>
      <CountUp
        value={Number(value) || 0}
        format={format}
        className={`block font-display text-[22px] md:text-[26px] leading-tight mt-2 tabular-nums tracking-[-0.01em] ${toneClass}`}
      />
      {hint && <div className="font-mono text-[11px] text-ink-400 mt-1">{hint}</div>}
    </div>
  )
}

function MovStat({ label, value, tone }: { label: string; value: number; tone?: 'alert' }) {
  return (
    <div className={`px-3 py-4 text-center ${tone === 'alert' ? 'bg-status-alert-soft' : ''}`}>
      <div className="mono-label">{label}</div>
      <CountUp
        value={value}
        className={`block font-display text-[28px] leading-none tabular-nums mt-2 ${tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700'}`}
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
    <div className={`px-5 py-3 flex items-center justify-between text-sm transition-opacity duration-mh-base ease-mh ${hasItems ? '' : 'opacity-60'}`}>
      <div className="flex items-center gap-2.5">
        <span className={hasItems ? (tone === 'alert' ? 'text-status-alert-text' : 'text-status-attention-text') : 'text-ink-400'}>{icon}</span>
        <span className="text-ink-700">{label}</span>
      </div>
      <div className="flex items-center gap-2">
        {detail && <span className="font-mono text-[12px] text-ink-500 tabular-nums">{detail}</span>}
        <span className={`min-w-[28px] text-center text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full ${pill}`}>
          {hasItems ? count : <Check size={11} strokeWidth={1.5} className="inline -mt-0.5" />}
        </span>
      </div>
    </div>
  )
}
