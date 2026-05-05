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
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ClipboardCheck, AlertCircle, CheckCircle2, History,
  Bed, TrendingUp, DollarSign, Sparkles, Wrench,
} from 'lucide-react'
import toast from 'react-hot-toast'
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
        <Header title={tt('nav.nightAudit', 'Night Audit')} />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter">
      <Header title={tt('nav.nightAudit', 'Night Audit')} />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-6 space-y-6">
        <div>
          <h1 className="font-display text-3xl text-ink-700">Night Audit</h1>
          <p className="text-sm text-ink-500 mt-1">
            Fechamento operacional do dia · {new Date().toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long', year: 'numeric' })}
          </p>
        </div>

        {preview && (
          <>
            {preview.already_closed && (
              <div className="card-luxury p-4 bg-sage-50 border-sage-200 inline-flex items-center gap-2 w-full">
                <CheckCircle2 size={16} strokeWidth={1.5} className="text-sage-600" />
                <span className="text-sm text-sage-700">Auditoria do dia já foi concluída.</span>
              </div>
            )}

            {/* KPIs principais */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KpiCard
                icon={<Bed size={14} strokeWidth={1.5} />}
                label="Ocupação"
                value={`${preview.occupancy_pct.toFixed(1)}%`}
                hint={`${preview.rooms_occupied}/${preview.total_rooms}`}
              />
              <KpiCard
                icon={<DollarSign size={14} strokeWidth={1.5} />}
                label="Receita"
                value={formatBRL(preview.total_revenue)}
                hint={`Pago ${formatBRL(preview.total_payments)}`}
              />
              <KpiCard
                icon={<TrendingUp size={14} strokeWidth={1.5} />}
                label="ADR"
                value={formatBRL(preview.adr)}
                hint={`RevPAR ${formatBRL(preview.revpar)}`}
              />
              <KpiCard
                icon={<AlertCircle size={14} strokeWidth={1.5} />}
                label="AR (a receber)"
                value={formatBRL(preview.ar_balance)}
                hint={`${preview.pending_folios} folios em aberto`}
                tone={preview.ar_balance > 0 ? 'attention' : 'ready'}
              />
            </div>

            {/* Movimento do dia */}
            <section className="card-luxury">
              <div className="p-4 border-b border-cc-border">
                <h2 className="font-display text-lg text-ink-700">Movimento</h2>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-cc-border">
                <MovStat label="Chegadas" value={preview.rooms_arrival} />
                <MovStat label="Saídas" value={preview.rooms_departure} />
                <MovStat label="In-house" value={preview.rooms_in_house} />
                <MovStat label="No-show" value={preview.rooms_no_show} tone={preview.rooms_no_show > 0 ? 'alert' : undefined} />
              </div>
            </section>

            {/* Pendências */}
            <section className="card-luxury">
              <div className="p-4 border-b border-cc-border">
                <h2 className="font-display text-lg text-ink-700">Pendências</h2>
              </div>
              <div className="divide-y divide-cc-border">
                <PendingRow
                  icon={<DollarSign size={14} strokeWidth={1.5} />}
                  label="Folios em aberto"
                  count={preview.pending_folios}
                  detail={preview.pending_charges_total > 0 ? formatBRL(preview.pending_charges_total) : undefined}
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

            {/* Confirmação */}
            {!preview.already_closed && (
              <section className="card-luxury p-4 space-y-3">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">
                    Observações <span className="text-ink-400">(opcional)</span>
                  </label>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    placeholder="Algo que mereça registro do dia…"
                    className="cc-input !py-2 !text-sm w-full resize-none"
                  />
                </div>
                <button
                  onClick={doRunAudit}
                  disabled={running}
                  className="cc-btn-primary w-full inline-flex items-center justify-center gap-2"
                >
                  <ClipboardCheck size={14} strokeWidth={1.5} />
                  {running ? 'Auditando…' : 'Concluir auditoria'}
                </button>
                <p className="text-[10px] text-ink-400 text-center">
                  Cria snapshot do dia. Quartos com checkout hoje viram automaticamente "sujo".
                </p>
              </section>
            )}
          </>
        )}

        {/* Histórico */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <History size={14} strokeWidth={1.5} className="text-ink-400" />
            <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
              Histórico · {history.length}
            </h2>
          </div>
          {history.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              Nenhuma auditoria anterior.
            </div>
          ) : (
            <div className="card-luxury divide-y divide-cc-border">
              {history.map(h => {
                const dateStr = new Date(h.audit_date + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), {
                  day: '2-digit', month: 'short', year: 'numeric',
                })
                const isToday = h.audit_date === today
                return (
                  <div key={h.id} className="p-3 flex items-center justify-between text-sm flex-wrap gap-2">
                    <div>
                      <div className="text-ink-700 font-medium">
                        {dateStr}
                        {isToday && <span className="ml-2 text-[10px] text-sage-600">(hoje)</span>}
                      </div>
                      <div className="text-[11px] text-ink-400">
                        Ocup {h.occupancy_pct.toFixed(1)}% · ADR {formatBRL(h.adr)} · RevPAR {formatBRL(h.revpar)}
                      </div>
                      {h.notes && <div className="text-[11px] text-ink-500 italic mt-0.5">"{h.notes}"</div>}
                    </div>
                    <div className="text-right">
                      <div className="tabular-nums font-medium text-ink-700">
                        {formatBRL(Number(h.total_revenue))}
                      </div>
                      <div className="text-[10px] text-ink-400">
                        {h.rooms_occupied}/{h.total_rooms} quartos
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function KpiCard({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint?: string
  tone?: 'attention' | 'alert' | 'ready'
}) {
  const toneClass = tone === 'attention' ? 'text-status-attention-text'
    : tone === 'alert' ? 'text-status-alert-text'
    : tone === 'ready' ? 'text-status-ready-text'
    : 'text-ink-700'
  return (
    <div className="card-luxury p-3">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-cc-text-muted">
        {icon}
        <span>{label}</span>
      </div>
      <div className={`font-display text-xl mt-1 tabular-nums ${toneClass}`}>{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}

function MovStat({ label, value, tone }: { label: string; value: number; tone?: 'alert' }) {
  return (
    <div className="p-3 text-center">
      <div className="text-[10px] uppercase tracking-wider text-cc-text-muted">{label}</div>
      <div className={`font-display text-xl tabular-nums mt-0.5 ${tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700'}`}>
        {value}
      </div>
    </div>
  )
}

function PendingRow({
  icon, label, count, detail,
}: { icon: React.ReactNode; label: string; count: number; detail?: string }) {
  const hasItems = count > 0
  return (
    <div className={`p-3 flex items-center justify-between text-sm ${!hasItems && 'opacity-50'}`}>
      <div className="flex items-center gap-2">
        <span className="text-ink-400">{icon}</span>
        <span className="text-ink-700">{label}</span>
      </div>
      <div className="flex items-center gap-2">
        {detail && <span className="text-[11px] text-ink-500 tabular-nums">{detail}</span>}
        <span className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
          hasItems ? 'bg-status-attention-soft text-status-attention-text' : 'bg-bone-100 text-ink-400'
        }`}>
          {count}
        </span>
      </div>
    </div>
  )
}
