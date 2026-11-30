'use client'

/**
 * Cash close — fechamento de caixa diário.
 *
 * Fluxo:
 *   · RPC preview_cash_day(today) busca os pagamentos do dia agrupados
 *     por método (cash/pix/cartão/etc.) e retorna totais
 *   · Se já fechou hoje: mostra o fechamento + dia(s) anteriores
 *   · Botão "Fechar caixa" chama close_cash_day(today, notes) e cria
 *     o snapshot. Pagamentos posteriores caem no próximo fechamento.
 *
 * Histórico: lista os fechamentos anteriores com totais consolidados.
 */
import { useCallback, useMemo, useState } from 'react'
import {
  Wallet, CheckCircle2, History, AlertCircle,
  CreditCard, Banknote, Smartphone, Landmark,
  Lock, Unlock, X, Check, Loader2, ChevronRight,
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
import { emitClientEvent } from '@/lib/client-events'

import { getBcpLocaleNow } from '@/lib/utils'
function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatBRL(n: number): string {
  return n.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}

type MethodBreakdown = Record<string, { amount: number; count: number }>

type Preview = {
  alreadyClosed: boolean
  totalAmount: number
  itemCount: number
  totals: MethodBreakdown
}

type Closure = {
  id: string
  close_date: string
  closed_at: string
  total_amount: number
  item_count: number
  totals: MethodBreakdown
  notes: string | null
}

type CashierSession = {
  id: string
  property_id: string
  opened_by: string
  opened_at: string
  opening_amount: number
  status: 'open' | 'closed'
  expected_amount: number | null
  counted_amount: number | null
  difference: number | null
  totals: MethodBreakdown | Record<string, never>
  item_count: number
  closed_at: string | null
  closing_notes: string | null
}

const METHOD_LABELS: Record<string, { label: string; icon: React.ReactNode }> = {
  cash:          { label: 'Dinheiro',    icon: <Banknote size={14} strokeWidth={1.5} /> },
  pix:           { label: 'PIX',         icon: <Smartphone size={14} strokeWidth={1.5} /> },
  card_credit:   { label: 'Crédito',     icon: <CreditCard size={14} strokeWidth={1.5} /> },
  card_debit:    { label: 'Débito',      icon: <CreditCard size={14} strokeWidth={1.5} /> },
  bank_transfer: { label: 'Transferência', icon: <Landmark size={14} strokeWidth={1.5} /> },
  voucher:       { label: 'Voucher',     icon: <Wallet size={14} strokeWidth={1.5} /> },
  ota_prepaid:   { label: 'OTA',         icon: <Wallet size={14} strokeWidth={1.5} /> },
  other:         { label: 'Outro',       icon: <Wallet size={14} strokeWidth={1.5} /> },
  unknown:       { label: 'Sem método',  icon: <AlertCircle size={14} strokeWidth={1.5} /> },
}

export default function CashClosePage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const { mode: fxMode } = useFx()
  const reduceMotion = useReducedMotion()
  const fxLite = fxMode === 'lite' || !!reduceMotion
  const propertyId = currentProperty?.id

  const today = useMemo(() => toYmd(new Date()), [])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [history, setHistory] = useState<Closure[]>([])
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(true)
  const [closing, setClosing] = useState(false)

  // Sessões de caixa por usuário (cashier sessions — Sprint 7)
  const [mySession, setMySession] = useState<CashierSession | null>(null)
  const [openingAmount, setOpeningAmount] = useState('0')
  const [busySession, setBusySession] = useState(false)
  const [showCloseSession, setShowCloseSession] = useState(false)
  const [countedAmount, setCountedAmount] = useState('')
  const [sessionNotes, setSessionNotes] = useState('')

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)

    const [{ data: pData, error: pErr }, { data: hData, error: hErr }, { data: sessionData }] = await Promise.all([
      supabase.rpc('preview_cash_day', {
        p_property_id: propertyId,
        p_close_date: today,
      }),
      supabase.from('cash_closures').select('*')
        .eq('property_id', propertyId)
        .order('close_date', { ascending: false })
        .limit(30),
      supabase.from('cashier_sessions')
        .select('*')
        .eq('property_id', propertyId)
        .eq('opened_by', currentUser?.id ?? '')
        .eq('status', 'open')
        .maybeSingle(),
    ])
    setMySession((sessionData ?? null) as CashierSession | null)
    if (pErr) {
      if (pErr.code === '42883' || pErr.code === 'PGRST202') {
        toast.error(t('res.rpcMissing'))
      } else {
        toast.error(pErr.message)
      }
    } else if (pData) {
      setPreview(pData as Preview)
    }
    if (hErr) toast.error(hErr.message)
    setHistory((hData ?? []) as Closure[])
    setLoading(false)
  }, [propertyId, today, t])

  usePageBootstrap(load, setLoading)

  const openSession = async () => {
    if (!propertyId) return
    setBusySession(true)
    const { data, error } = await supabase.rpc('open_cashier_session', {
      p_property_id: propertyId,
      p_opening_amount: parseFloat(openingAmount.replace(',', '.')) || 0,
    })
    setBusySession(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Caixa aberto')
    setOpeningAmount('0')
    load()
  }

  const closeSession = async () => {
    if (!mySession) return
    const counted = parseFloat(countedAmount.replace(',', '.'))
    if (isNaN(counted)) { toast.error('Informe o valor contado'); return }
    setBusySession(true)
    const { data, error } = await supabase.rpc('close_cashier_session', {
      p_session_id: mySession.id,
      p_counted_amount: counted,
      p_notes: sessionNotes.trim() || null,
    })
    setBusySession(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; difference?: number; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    const diff = Number(result.difference ?? 0)
    toast.success(
      Math.abs(diff) < 0.01
        ? 'Caixa fechado · sem diferença'
        : `Caixa fechado · ${diff > 0 ? 'sobra' : 'falta'} ${formatBRL(Math.abs(diff))}`
    )
    setCountedAmount('')
    setSessionNotes('')
    setShowCloseSession(false)
    load()
  }

  const doClose = async () => {
    if (!propertyId || !preview) return
    if (preview.alreadyClosed) { toast.error(t('cash.alreadyClosed')); return }
    setClosing(true)
    const { data, error } = await supabase.rpc('close_cash_day', {
      p_property_id: propertyId,
      p_close_date: today,
      p_notes: notes.trim() || null,
    })
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202') {
        toast.error(t('res.rpcMissing'))
      } else if (/already closed/i.test(error.message)) {
        toast.error(t('cash.alreadyClosed'))
      } else {
        toast.error(error.message)
      }
      setClosing(false); return
    }
    const result = data as { closureId: string; totalAmount: number }
    emitClientEvent({
      type: 'cash.closed',
      entityType: 'cash_closure', entityId: result.closureId, propertyId,
      payload: {
        closeDate: today,
        totalAmount: result.totalAmount,
        actorId: currentUser?.id,
      },
    })
    toast.success(`${t('cash.closed')} · ${formatBRL(result.totalAmount)}`)
    setNotes('')
    setClosing(false)
    await load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title={t('cash.title')} />
        <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-6" aria-busy="true">
          <div className="space-y-3">
            <div className="h-3 w-36 rounded-full skeleton-shimmer" />
            <div className="h-9 w-64 rounded-full skeleton-shimmer" />
          </div>
          <div className="h-24 rounded-[20px] skeleton-shimmer" />
          <div className="h-40 rounded-[20px] skeleton-shimmer" />
          <div className="h-56 rounded-[20px] skeleton-shimmer" />
          <p className="mono-label text-center">{t('common.loading')}</p>
        </div>
      </div>
    )
  }

  const methodEntries = preview ? Object.entries(preview.totals) : []
  const methodMax = methodEntries.reduce((m, [, info]) => Math.max(m, Number(info.amount) || 0), 0)
  const unassigned = preview?.totals?.unknown
  const steps = [
    { id: 'session', label: 'Sessão aberta', meta: mySession ? 'em andamento' : 'abra para lançar', done: !!mySession || !!preview?.alreadyClosed },
    { id: 'payments', label: 'Pagamentos lançados', meta: `${preview?.itemCount ?? 0} ${t('cash.transactions')}`, done: (preview?.itemCount ?? 0) > 0 },
    { id: 'methods', label: 'Métodos conferidos', meta: unassigned ? `${unassigned.count} sem método` : 'todos identificados', done: (preview?.itemCount ?? 0) > 0 && !unassigned },
    { id: 'closed', label: 'Dia fechado', meta: preview?.alreadyClosed ? 'snapshot registrado' : 'aguardando', done: !!preview?.alreadyClosed },
  ]
  const stepsDone = steps.filter(s => s.done).length
  const progress = stepsDone / steps.length
  const expected = mySession?.expected_amount != null ? Number(mySession.expected_amount) : null
  const countedNum = parseFloat(countedAmount.replace(',', '.'))
  const liveDiff = expected != null && !isNaN(countedNum) ? countedNum - expected : null

  return (
    <div className="page-enter">
      <Header title={t('cash.title')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-6">
        <Reveal>
          <p className="kicker">Caixa · {new Date().toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long', year: 'numeric' })}</p>
          <h1 className="font-display text-[34px] md:text-[44px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">{t('cash.title')}</h1>
          <p className="text-sm text-ink-400 mt-2 max-w-xl">{t('cash.subtitle')}</p>
        </Reveal>

        {/* Progresso */}
        <Reveal delay={0.05}>
          <section className="card-luxury p-5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="kicker">Passos do fechamento</p>
              <span className="font-mono text-[12px] tabular-nums text-ink-500">{stepsDone} de {steps.length}</span>
            </div>
            <div className="mt-3 h-1.5 w-full rounded-full bg-bone-200 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={stepsDone}>
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-sage-500 to-sage-400"
                initial={fxLite ? false : { width: 0 }}
                animate={{ width: `${progress * 100}%` }}
                transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1], delay: 0.2 }}
              />
            </div>
            <ol className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-2">
              {steps.map((s, i) => (
                <li
                  key={s.id}
                  className={`rounded-[14px] border px-3 py-2.5 transition-colors duration-mh-base ease-mh ${
                    s.done ? 'border-status-ready-border bg-status-ready-soft' : 'border-cc-border bg-bone-100'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      s.done ? 'bg-sage-500 text-bone-50' : 'border border-cc-border text-ink-400'
                    }`}>
                      {s.done ? <Check size={11} strokeWidth={1.5} /> : <span className="font-mono text-[9px]">{i + 1}</span>}
                    </span>
                    <span className={`text-[13px] leading-tight ${s.done ? 'text-status-ready-text' : 'text-ink-700'}`}>{s.label}</span>
                  </div>
                  <p className="font-mono text-[11px] text-ink-400 mt-1.5 truncate">{s.meta}</p>
                </li>
              ))}
            </ol>
          </section>
        </Reveal>

        {/* Minha sessão de caixa (per-user, Sprint 7) */}
        <Reveal delay={0.1}>
          <section className={`card-luxury overflow-hidden ${mySession ? 'liquid-edge' : ''}`}>
            <div className="px-5 py-4 border-b border-cc-border flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                {mySession ? (
                  <Unlock size={16} strokeWidth={1.5} className="text-clay-500" />
                ) : (
                  <Lock size={16} strokeWidth={1.5} className="text-ink-400" />
                )}
                <h2 className="font-display text-xl text-ink-700">Minha sessão de caixa</h2>
              </div>
              {mySession && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-cc-border bg-bone-100 px-2.5 py-1 font-mono text-[11px] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full status-dot-green" />
                  aberto desde {new Date(mySession.opened_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="p-5">
              {mySession ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-[14px] bg-bone-100 px-4 py-3">
                      <div className="mono-label">Fundo inicial</div>
                      <div className="font-display text-[22px] text-ink-700 tabular-nums mt-1">
                        {formatBRL(Number(mySession.opening_amount))}
                      </div>
                    </div>
                    <div className="rounded-[14px] bg-bone-100 px-4 py-3">
                      <div className="mono-label">Aberta há</div>
                      <div className="font-display text-[22px] text-ink-700 tabular-nums mt-1">
                        {(() => {
                          const ms = Date.now() - new Date(mySession.opened_at).getTime()
                          const h = Math.floor(ms / 3600000)
                          const m = Math.floor((ms % 3600000) / 60000)
                          return h > 0 ? `${h}h ${m}min` : `${m}min`
                        })()}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowCloseSession(true)}
                    disabled={busySession}
                    className="cc-btn-secondary w-full"
                  >
                    <Lock size={14} strokeWidth={1.5} />
                    Fechar minha sessão
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-ink-500">
                    Abra sua sessão para que os pagamentos lançados sejam atribuídos a você.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end">
                    <div>
                      <label htmlFor="cash-opening" className="cc-label">Fundo inicial (R$)</label>
                      <input
                        id="cash-opening"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0,00"
                        value={openingAmount}
                        onChange={(e) => setOpeningAmount(e.target.value)}
                        className="input !py-2.5 !text-sm w-full font-mono tabular-nums"
                      />
                    </div>
                    <button
                      onClick={openSession}
                      disabled={busySession}
                      className="cc-btn-secondary !py-2.5"
                    >
                      {busySession ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Unlock size={14} strokeWidth={1.5} />}
                      Abrir caixa
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </Reveal>

        {/* Today's closure */}
        <Reveal delay={0.15}>
          <section className="card-luxury overflow-hidden">
            <div className="px-5 py-5 border-b border-cc-border flex items-end justify-between gap-4 flex-wrap">
              <div>
                <p className="kicker">{t('cash.today')} · {new Date().toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long' })}</p>
                {preview?.alreadyClosed ? (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-status-ready-border bg-status-ready-soft px-2.5 py-1 text-[12px] text-status-ready-text">
                    <CheckCircle2 size={13} strokeWidth={1.5} />
                    {t('cash.alreadyClosed')}
                  </div>
                ) : (
                  <div className="mono-label mt-2">{t('cash.pending')}</div>
                )}
              </div>
              <div className="text-right">
                <div className="mono-label">{t('cash.total')}</div>
                <CountUp
                  value={Number(preview?.totalAmount ?? 0)}
                  format={formatBRL}
                  className="block font-display text-[36px] md:text-[44px] leading-none tracking-[-0.025em] text-ink-700 tabular-nums mt-1.5"
                />
                <div className="font-mono text-[11px] text-ink-400 mt-1.5 tabular-nums">
                  {preview?.itemCount ?? 0} {t('cash.transactions')}
                </div>
              </div>
            </div>

            {unassigned && (
              <div role="alert" className="mx-5 mt-4 rounded-[14px] border border-status-alert-border bg-status-alert-soft px-3.5 py-2.5 flex items-center gap-2.5 text-[13px] text-status-alert-text">
                <AlertCircle size={15} strokeWidth={1.5} className="shrink-0" />
                <span>
                  {unassigned.count} {unassigned.count === 1 ? 'pagamento' : 'pagamentos'} sem método · <span className="font-mono tabular-nums">{formatBRL(Number(unassigned.amount))}</span>
                </span>
              </div>
            )}

            {/* Method breakdown */}
            {preview && methodEntries.length > 0 ? (
              <div className="divide-y divide-cc-border">
                {methodEntries.map(([method, info], i) => {
                  const m = METHOD_LABELS[method] ?? METHOD_LABELS.unknown
                  const share = methodMax > 0 ? (Number(info.amount) || 0) / methodMax : 0
                  const isUnknown = method === 'unknown'
                  return (
                    <div key={method} className="px-5 py-3 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={isUnknown ? 'text-status-alert-text' : 'text-ink-400'}>{m.icon}</span>
                          <span className={isUnknown ? 'text-status-alert-text' : 'text-ink-700'}>{m.label}</span>
                          <span className="font-mono text-[10px] text-ink-400 tabular-nums">{info.count}x</span>
                        </div>
                        <div className="font-mono tabular-nums font-medium text-ink-700">
                          {formatBRL(info.amount)}
                        </div>
                      </div>
                      <div className="mt-2 h-1 rounded-full bg-bone-200 overflow-hidden">
                        <motion.div
                          className={`h-full rounded-full ${isUnknown ? 'bg-alert-soft' : 'bg-sage-400'}`}
                          initial={fxLite ? false : { width: 0 }}
                          animate={{ width: `${share * 100}%` }}
                          transition={{ duration: 0.8, delay: 0.25 + i * 0.05, ease: [0.2, 0.8, 0.2, 1] }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <EmptyState
                icon={<Wallet size={26} strokeWidth={1.5} />}
                title={t('cash.empty')}
                meta={`caixa · ${today}`}
                className="py-10"
              />
            )}

            {!preview?.alreadyClosed && preview && preview.itemCount > 0 && (
              <div className="px-5 py-5 border-t border-cc-border space-y-3">
                <div>
                  <label htmlFor="cash-notes" className="cc-label">
                    {t('cash.notes')} · {t('common.optional')}
                  </label>
                  <textarea
                    id="cash-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    placeholder={t('cash.notesPlaceholder')}
                    className="input !py-2.5 !text-sm w-full resize-none"
                  />
                </div>
                <button
                  onClick={doClose}
                  disabled={closing}
                  className="cc-btn-primary w-full !py-3"
                >
                  {closing ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <Wallet size={15} strokeWidth={1.5} />}
                  {closing ? t('common.saving') : t('cash.closeAction')}
                </button>
                <p className="font-mono text-[11px] text-ink-400 text-center">{t('cash.closeHint')}</p>
              </div>
            )}
          </section>
        </Reveal>

        {/* Histórico */}
        <Reveal delay={0.2}>
          <section>
            <div className="flex items-center gap-2 mb-3">
              <History size={14} strokeWidth={1.5} className="text-ink-400" />
              <h2 className="kicker">{t('cash.history')} · {history.length}</h2>
            </div>
            {history.length === 0 ? (
              <div className="card-luxury">
                <EmptyState title={t('cash.historyEmpty')} meta="o primeiro fechamento aparece aqui" className="py-10" />
              </div>
            ) : (
              <div className="card-luxury divide-y divide-cc-border overflow-hidden">
                {history.map(c => {
                  const dateStr = new Date(c.close_date + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), {
                    day: '2-digit', month: 'short', year: 'numeric',
                  })
                  const isToday = c.close_date === today
                  return (
                    <details key={c.id} className="group">
                      <summary className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer list-none transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5">
                        <div className="flex items-center gap-3 min-w-0">
                          <ChevronRight size={14} strokeWidth={1.5} className="text-ink-400 shrink-0 transition-transform duration-mh-base ease-mh group-open:rotate-90" />
                          <div className="min-w-0">
                            <div className="text-sm text-ink-700 font-medium flex items-center gap-2">
                              {dateStr}
                              {isToday && (
                                <span className="rounded-full bg-status-ready-soft px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-status-ready-text">
                                  {t('cash.today').toLowerCase()}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-ink-400 tabular-nums mt-0.5">
                              {c.item_count} {t('cash.transactions')} · {t('cash.closedAt')}{' '}
                              {new Date(c.closed_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          </div>
                        </div>
                        <div className="font-mono tabular-nums font-medium text-ink-700 shrink-0">
                          {formatBRL(Number(c.total_amount))}
                        </div>
                      </summary>
                      <div className="px-4 pb-3 pl-11 space-y-1 animate-fade-in">
                        {Object.entries(c.totals || {}).map(([method, info]: [string, { amount: number; count: number }]) => {
                          const m = METHOD_LABELS[method] ?? METHOD_LABELS.unknown
                          return (
                            <div key={method} className="flex items-center justify-between text-[12px] text-ink-500 pt-1">
                              <span className="inline-flex items-center gap-1.5">{m.icon} {m.label} <span className="font-mono text-[10px] text-ink-400">{info.count}x</span></span>
                              <span className="font-mono tabular-nums">{formatBRL(Number(info.amount))}</span>
                            </div>
                          )
                        })}
                        {c.notes && (
                          <div className="text-[12px] text-ink-500 italic pt-2 border-t border-cc-border mt-2">
                            &ldquo;{c.notes}&rdquo;
                          </div>
                        )}
                      </div>
                    </details>
                  )
                })}
              </div>
            )}
          </section>
        </Reveal>
      </div>

      {showCloseSession && mySession && (
        <div
          className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={() => !busySession && setShowCloseSession(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-session-title"
        >
          <div
            className="glass-strong liquid-edge w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <p className="kicker">Sessão de caixa</p>
                <h2 id="close-session-title" className="font-display text-[26px] leading-tight text-ink-700 mt-1">Fechar sessão</h2>
              </div>
              <button onClick={() => setShowCloseSession(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-4">
              Conte o dinheiro físico e informe o total. A diferença é calculada contra o esperado.
            </p>
            <div className="space-y-3">
              <div>
                <label htmlFor="cash-counted" className="cc-label">Valor contado (R$)</label>
                <input
                  id="cash-counted"
                  type="number"
                  step="0.01"
                  min="0"
                  value={countedAmount}
                  onChange={(e) => setCountedAmount(e.target.value)}
                  className="input !py-3 !text-lg w-full font-mono tabular-nums"
                  autoFocus
                />
              </div>
              {liveDiff != null && (
                <div className={`rounded-[14px] border px-3.5 py-2.5 flex items-center justify-between text-[13px] ${
                  Math.abs(liveDiff) < 0.01
                    ? 'border-status-ready-border bg-status-ready-soft text-status-ready-text'
                    : 'border-status-alert-border bg-status-alert-soft text-status-alert-text'
                }`}>
                  <span>{Math.abs(liveDiff) < 0.01 ? 'Sem diferença' : liveDiff > 0 ? 'Sobra' : 'Falta'}</span>
                  <span className="font-mono tabular-nums">esperado {formatBRL(expected ?? 0)} · {formatBRL(Math.abs(liveDiff))}</span>
                </div>
              )}
              <div>
                <label htmlFor="cash-session-notes" className="cc-label">Notas · opcional</label>
                <textarea
                  id="cash-session-notes"
                  value={sessionNotes}
                  onChange={(e) => setSessionNotes(e.target.value)}
                  rows={2}
                  className="input !py-2.5 !text-sm w-full resize-none"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-6">
              <button onClick={() => setShowCloseSession(false)} className="cc-btn-ghost flex-1" disabled={busySession}>
                Cancelar
              </button>
              <button onClick={closeSession} className="cc-btn-primary flex-1" disabled={busySession || !countedAmount}>
                {busySession && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
                {busySession ? 'Fechando…' : 'Fechar caixa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
