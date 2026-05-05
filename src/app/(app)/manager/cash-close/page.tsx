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
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Wallet, CheckCircle2, History, AlertCircle,
  CreditCard, Banknote, Smartphone, Landmark,
  Lock, Unlock, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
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
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter">
      <Header title={t('cash.title')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-6 space-y-6">
        <div>
          <h1 className="font-display text-3xl text-ink-700">{t('cash.title')}</h1>
          <p className="text-sm text-ink-500 mt-1">{t('cash.subtitle')}</p>
        </div>

        {/* Minha sessão de caixa (per-user, Sprint 7) */}
        <section className="card-luxury">
          <div className="p-4 border-b border-cc-border flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              {mySession ? (
                <Unlock size={14} strokeWidth={1.5} className="text-clay-400" />
              ) : (
                <Lock size={14} strokeWidth={1.5} className="text-ink-400" />
              )}
              <h2 className="font-display text-lg text-ink-700">
                Minha sessão de caixa
              </h2>
            </div>
            {mySession && (
              <span className="text-[11px] text-clay-600 inline-flex items-center gap-1">
                <Unlock size={11} strokeWidth={1.5} />
                aberto desde {new Date(mySession.opened_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
          <div className="p-4">
            {mySession ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <div className="text-[10px] text-ink-400 uppercase tracking-wider">Fundo inicial</div>
                    <div className="font-display text-lg text-ink-700 tabular-nums">
                      {formatBRL(Number(mySession.opening_amount))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-400 uppercase tracking-wider">Aberta há</div>
                    <div className="font-display text-lg text-ink-700">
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
                  className="cc-btn-primary w-full inline-flex items-center justify-center gap-2"
                >
                  <Lock size={14} strokeWidth={1.5} />
                  Fechar minha sessão
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-ink-500">
                  Abra sua sessão de caixa pra que os pagamentos que você lançar sejam atribuídos a você.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Fundo inicial (R$)"
                    value={openingAmount}
                    onChange={(e) => setOpeningAmount(e.target.value)}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                  <button
                    onClick={openSession}
                    disabled={busySession}
                    className="cc-btn-primary inline-flex items-center justify-center gap-2"
                  >
                    <Unlock size={14} strokeWidth={1.5} />
                    Abrir caixa
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Today's closure */}
        <section className="card-luxury overflow-hidden">
          <div className="p-4 border-b border-cc-border flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg text-ink-700">
                {t('cash.today')} · {new Date().toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long' })}
              </h2>
              {preview?.alreadyClosed ? (
                <div className="text-[11px] text-sage-600 inline-flex items-center gap-1 mt-0.5">
                  <CheckCircle2 size={11} strokeWidth={1.5} />
                  {t('cash.alreadyClosed')}
                </div>
              ) : (
                <div className="text-[11px] text-ink-400 mt-0.5">{t('cash.pending')}</div>
              )}
            </div>
            <div className="text-right">
              <div className="text-[10px] text-ink-400 uppercase tracking-wider">{t('cash.total')}</div>
              <div className="font-display text-2xl text-ink-700 tabular-nums">
                {formatBRL(preview?.totalAmount ?? 0)}
              </div>
              <div className="text-[11px] text-ink-500">
                {preview?.itemCount ?? 0} {t('cash.transactions')}
              </div>
            </div>
          </div>

          {/* Method breakdown */}
          {preview && Object.keys(preview.totals).length > 0 ? (
            <div className="divide-y divide-cc-border">
              {Object.entries(preview.totals).map(([method, info]) => {
                const m = METHOD_LABELS[method] ?? METHOD_LABELS.unknown
                return (
                  <div key={method} className="p-3 flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      <span className="text-ink-400">{m.icon}</span>
                      <span className="text-ink-700">{m.label}</span>
                      <span className="text-[10px] text-ink-400">({info.count}x)</span>
                    </div>
                    <div className="tabular-nums font-medium text-ink-700">
                      {formatBRL(info.amount)}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="p-6 text-center text-sm text-ink-400">{t('cash.empty')}</div>
          )}

          {!preview?.alreadyClosed && preview && preview.itemCount > 0 && (
            <div className="p-4 border-t border-cc-border bg-bone-50/40 space-y-3">
              <div>
                <label className="text-xs text-ink-500 mb-1 block">
                  {t('cash.notes')} <span className="text-ink-400">({t('common.optional')})</span>
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder={t('cash.notesPlaceholder')}
                  className="cc-input !py-2 !text-sm w-full resize-none"
                />
              </div>
              <button
                onClick={doClose}
                disabled={closing}
                className="cc-btn-primary w-full inline-flex items-center justify-center gap-2"
              >
                <Wallet size={14} strokeWidth={1.5} />
                {closing ? t('common.saving') : t('cash.closeAction')}
              </button>
              <p className="text-[10px] text-ink-400 text-center">{t('cash.closeHint')}</p>
            </div>
          )}
        </section>

        {/* Histórico */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <History size={14} strokeWidth={1.5} className="text-ink-400" />
            <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
              {t('cash.history')} · {history.length}
            </h2>
          </div>
          {history.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              {t('cash.historyEmpty')}
            </div>
          ) : (
            <div className="card-luxury divide-y divide-cc-border">
              {history.map(c => {
                const dateStr = new Date(c.close_date + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), {
                  day: '2-digit', month: 'short', year: 'numeric',
                })
                const isToday = c.close_date === today
                return (
                  <details key={c.id} className="group">
                    <summary className="p-3 flex items-center justify-between cursor-pointer hover:bg-bone-50/40 list-none">
                      <div>
                        <div className="text-sm text-ink-700 font-medium">
                          {dateStr}
                          {isToday && (
                            <span className="ml-2 text-[10px] text-sage-600">({t('cash.today').toLowerCase()})</span>
                          )}
                        </div>
                        <div className="text-[11px] text-ink-400">
                          {c.item_count} {t('cash.transactions')} · {t('cash.closedAt')}{' '}
                          {new Date(c.closed_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="tabular-nums font-medium text-ink-700">
                          {formatBRL(Number(c.total_amount))}
                        </div>
                      </div>
                    </summary>
                    <div className="pl-3 pr-3 pb-3 bg-bone-50/30 space-y-1">
                      {Object.entries(c.totals || {}).map(([method, info]: [string, { amount: number; count: number }]) => {
                        const m = METHOD_LABELS[method] ?? METHOD_LABELS.unknown
                        return (
                          <div key={method} className="flex items-center justify-between text-[11px] text-ink-500 pt-1">
                            <span className="inline-flex items-center gap-1">{m.icon} {m.label} ({info.count}x)</span>
                            <span className="tabular-nums">{formatBRL(Number(info.amount))}</span>
                          </div>
                        )
                      })}
                      {c.notes && (
                        <div className="text-[11px] text-ink-500 italic pt-1 border-t border-cc-border mt-1">
                          “{c.notes}”
                        </div>
                      )}
                    </div>
                  </details>
                )
              })}
            </div>
          )}
        </section>
      </div>

      {showCloseSession && mySession && (
        <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
          <div className="bg-bone-50 w-full md:max-w-md md:rounded-2xl rounded-t-2xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-ink-700">Fechar sessão</h2>
              <button onClick={() => setShowCloseSession(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-500 mb-3">
              Conte o dinheiro físico do caixa e informe o total.
              O sistema calcula a diferença em relação ao esperado.
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-ink-500 mb-1 block">Valor contado (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={countedAmount}
                  onChange={(e) => setCountedAmount(e.target.value)}
                  className="cc-input !py-2 !text-sm w-full"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">
                  Notas <span className="text-ink-400">(opcional)</span>
                </label>
                <textarea
                  value={sessionNotes}
                  onChange={(e) => setSessionNotes(e.target.value)}
                  rows={2}
                  className="cc-input !py-2 !text-sm w-full resize-none"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowCloseSession(false)} className="cc-btn-ghost flex-1" disabled={busySession}>
                Cancelar
              </button>
              <button onClick={closeSession} className="cc-btn-primary flex-1" disabled={busySession || !countedAmount}>
                {busySession ? 'Fechando…' : 'Fechar caixa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
