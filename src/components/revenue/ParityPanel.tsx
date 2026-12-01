'use client'

/**
 * Paridade: tarifa direta × OTAs por data e tipo de quarto. OTA abaixo do
 * direto (além da tolerância) abre alerta; paridade restabelecida resolve.
 */
import { useCallback, useMemo, useState } from 'react'
import { AlertTriangle, Check, CheckCheck, FileUp, Plus, Scale, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Modal } from '@/components/shared/Modal'
import { parseCsv } from '@/lib/revenue/csv'
import { CHANNEL_LABEL, OTA_CHANNELS, type ParityOverview, type RevAlert } from '@/lib/revenue/types'
import {
  Field, KpiTile, Pill, Segmented, SectionHead, SkeletonBlock, formatBRL, formatDateTime, formatDay, formatPct, rpcErrorLabel, todayYmd,
} from './ui'

type StatusFilter = 'undercut' | 'all' | 'above'

export function ParityPanel({ propertyId, onChanged }: { propertyId: string; onChanged?: () => void }) {
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [data, setData] = useState<ParityOverview | null>(null)
  const [alerts, setAlerts] = useState<RevAlert[]>([])
  const [roomTypes, setRoomTypes] = useState<{ id: string; name: string; code: string }[]>([])
  const [filter, setFilter] = useState<StatusFilter>('undercut')
  const [form, setForm] = useState<{ stay_date: string; room_type_id: string; channel: string; price: string } | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [csvText, setCsvText] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [ov, al, rt] = await Promise.all([
        supabase.rpc('rev_parity_overview', { p_property_id: propertyId, p_from: todayYmd(), p_to: todayYmd(29) }),
        supabase.rpc('rev_alerts_list', { p_property_id: propertyId, p_status: 'open' }),
        supabase.from('room_types').select('id, name, code').eq('property_id', propertyId).eq('active', true).order('display_order'),
      ])
      setLoadError(!!(ov.error || al.error))
      if (!ov.error) setData(ov.data as ParityOverview)
      if (!al.error) setAlerts(((al.data as { alerts?: RevAlert[] })?.alerts) ?? [])
      if (!rt.error) setRoomTypes((rt.data ?? []) as { id: string; name: string; code: string }[])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const rows = useMemo(
    () => (data?.rows ?? []).filter((r) => (filter === 'all' ? true : r.status === filter)),
    [data, filter],
  )

  const save = async () => {
    if (!form) return
    setBusy(true)
    try {
      const { data: res, error } = await supabase.rpc('rev_parity_add', {
        p_property_id: propertyId,
        p_stay_date: form.stay_date,
        p_room_type_id: form.room_type_id,
        p_channel: form.channel,
        p_ota_price: Number(form.price.replace(',', '.')),
      })
      const r = res as { ok?: boolean; error?: string; status?: string; diff_pct?: number } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(
        r.status === 'undercut'
          ? `${tt('rev.parity.undercutToast', 'OTA abaixo do direto')} · ${formatPct(r.diff_pct, 1, true)}`
          : tt('rev.parity.okToast', 'Paridade registrada.'),
      )
      setForm(null)
      await load()
      onChanged?.()
    } finally {
      setBusy(false)
    }
  }

  const runImport = async () => {
    const parsed = parseCsv(csvText)
    if (parsed.error) {
      toast.error(parsed.error)
      return
    }
    if (!parsed.columns.includes('room_type') || !parsed.columns.includes('channel')) {
      toast.error(tt('rev.parity.csvColumns', 'O CSV precisa das colunas data, tipo, canal e preço.'))
      return
    }
    setBusy(true)
    try {
      const { data: res, error } = await supabase.rpc('rev_parity_import', { p_property_id: propertyId, p_rows: parsed.rows })
      const r = res as { ok?: boolean; inserted?: number; total?: number; errors?: unknown[] } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message))
        return
      }
      toast.success(`${r.inserted ?? 0} ${tt('rev.comp.of', 'de')} ${r.total ?? 0} ${tt('rev.comp.linesImported', 'linhas importadas')}`)
      setImportOpen(false)
      setCsvText('')
      await load()
      onChanged?.()
    } finally {
      setBusy(false)
    }
  }

  const updateAlert = async (a: RevAlert, status: 'acknowledged' | 'resolved') => {
    const { data: res, error } = await supabase.rpc('rev_alert_update', { p_property_id: propertyId, p_id: a.id, p_status: status })
    if (error || !(res as { ok?: boolean })?.ok) {
      toast.error(rpcErrorLabel(error?.message))
      return
    }
    setAlerts((prev) => prev.filter((x) => x.id !== a.id))
    onChanged?.()
  }

  const c = data?.counts

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Segmented<StatusFilter>
          label={tt('rev.parity.filter', 'Situação')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'undercut', label: tt('rev.parity.undercut', 'OTA abaixo'), count: c?.undercut ?? 0, dot: 'bg-status-alert' },
            { value: 'above', label: tt('rev.parity.above', 'OTA acima'), count: c?.above ?? 0, dot: 'bg-ink-300' },
            { value: 'all', label: tt('rev.parity.all', 'Todas'), count: c?.total ?? 0 },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="cc-btn-ghost !py-2" onClick={() => setImportOpen(true)}>
            <FileUp size={14} strokeWidth={1.5} /> {tt('rev.comp.import', 'Importar CSV')}
          </button>
          <button
            type="button"
            className="cc-btn-secondary !py-2"
            disabled={!roomTypes.length}
            onClick={() => setForm({ stay_date: todayYmd(1), room_type_id: roomTypes[0]?.id ?? '', channel: 'booking_com', price: '' })}
          >
            <Plus size={14} strokeWidth={1.5} /> {tt('rev.parity.add', 'Registrar preço de OTA')}
          </button>
        </div>
      </div>

      {loadError && !loading && (
        <p className="text-sm text-status-alert-text">{tt('rev.loadError', 'Não foi possível carregar. Tente de novo em um momento.')}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiTile
          icon={<Scale size={16} strokeWidth={1.5} />}
          label={tt('rev.parity.index', 'Índice de paridade')}
          value={c?.parity_index ?? null}
          format={(n) => `${n.toFixed(1)}%`}
          hint={`${c?.total ?? 0} ${tt('rev.parity.checks', 'verificações · 30 dias')}`}
          tone={(c?.parity_index ?? 100) >= 95 ? 'good' : 'attention'}
        />
        <KpiTile
          icon={<AlertTriangle size={16} strokeWidth={1.5} />}
          label={tt('rev.parity.undercut', 'OTA abaixo')}
          value={c?.undercut ?? null}
          hint={tt('rev.parity.undercutHint', 'perde venda direta')}
          tone={(c?.undercut ?? 0) > 0 ? 'attention' : 'neutral'}
        />
        <div className="card-luxury p-4 md:p-5">
          <span className="kicker">{tt('rev.parity.byChannel', 'Por canal')}</span>
          <ul className="mt-3 space-y-1.5">
            {(data?.channels ?? []).map((ch) => (
              <li key={ch.channel} className="flex items-center justify-between gap-2 text-[12px]">
                <span className="text-ink-600">{CHANNEL_LABEL[ch.channel] ?? ch.channel}</span>
                <span className="font-mono tabular-nums text-ink-400">
                  {formatPct(ch.avg_diff_pct, 1, true)} · <span className={cn(ch.undercut > 0 && 'text-status-alert-text')}>{ch.undercut}</span>/{ch.total}
                </span>
              </li>
            ))}
            {!data?.channels?.length && <li className="mono-label">{tt('rev.parity.noChecks', 'sem verificações')}</li>}
          </ul>
        </div>
      </div>

      {/* Alertas abertos */}
      {alerts.length > 0 && (
        <section>
          <SectionHead title={tt('rev.alerts', 'Alertas abertos')} meta={`${alerts.length}`} />
          <ul className="space-y-2">
            {alerts.slice(0, 12).map((a) => (
              <li key={a.id} className="card-luxury px-4 py-3 flex items-center gap-3">
                <span className={cn('h-2 w-2 rounded-full shrink-0', a.severity === 'high' ? 'bg-status-alert' : a.severity === 'medium' ? 'bg-clay-400' : 'bg-ink-300')} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-ink-700 truncate">{a.title}</p>
                  {a.detail && <p className="text-[11.5px] text-ink-400 truncate">{a.detail}</p>}
                </div>
                <span className="mono-label hidden md:inline">{formatDateTime(a.created_at)}</span>
                <button type="button" className="cc-btn-ghost !px-2.5 !py-1 !text-xs" onClick={() => updateAlert(a, 'acknowledged')}>
                  <Check size={11} strokeWidth={1.5} /> {tt('rev.alert.ack', 'Ciente')}
                </button>
                <button type="button" className="cc-btn-ghost !px-2.5 !py-1 !text-xs" onClick={() => updateAlert(a, 'resolved')}>
                  <CheckCheck size={11} strokeWidth={1.5} /> {tt('rev.alert.resolve', 'Resolvido')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <SectionHead title={tt('rev.parity.table', 'Direto × OTA')} meta={tt('rev.parity.next30', 'próximos 30 dias')} />
        {loading ? (
          <SkeletonBlock className="h-64" />
        ) : rows.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Scale size={24} strokeWidth={1.5} className="text-sage-500" />}
              title={filter === 'undercut' ? tt('rev.parity.emptyUndercut', 'Paridade em dia.') : tt('rev.parity.empty', 'Sem verificações nesta janela.')}
              meta={`${tt('rev.parity.tolerance', 'tolerância')} · ${tt('rev.parity.inSettings', 'ver Ajustes')}`}
            />
          </div>
        ) : (
          <div className="card-luxury overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-bone-200 text-left">
                  <th className="px-4 py-3 cc-kicker">{tt('rev.date', 'Data')}</th>
                  <th className="px-3 py-3 cc-kicker">{tt('rev.roomType', 'Tipo')}</th>
                  <th className="px-3 py-3 cc-kicker">{tt('rev.comp.channel', 'Canal')}</th>
                  <th className="px-3 py-3 cc-kicker text-right">{tt('rev.parity.direct', 'Direto')}</th>
                  <th className="px-3 py-3 cc-kicker text-right">OTA</th>
                  <th className="px-3 py-3 cc-kicker text-right">{tt('rev.comp.gap', 'Dif.')}</th>
                  <th className="px-4 py-3 cc-kicker text-right">{tt('rev.parity.collected', 'Coleta')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 200).map((r) => (
                  <tr key={r.id} className="border-b border-bone-100 last:border-0">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-ink-700 whitespace-nowrap">{formatDay(r.stay_date)}</td>
                    <td className="px-3 py-2.5 text-ink-600 whitespace-nowrap">{r.room_type_name}</td>
                    <td className="px-3 py-2.5 text-ink-600 whitespace-nowrap">{CHANNEL_LABEL[r.channel] ?? r.channel}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700">
                      {formatBRL(r.direct_price)}
                      {r.current_direct_price !== null && Math.abs(r.current_direct_price - r.direct_price) >= 1 && (
                        <span className="block text-[10px] text-ink-400">{tt('rev.parity.now', 'hoje')} {formatBRL(r.current_direct_price)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700">{formatBRL(r.ota_price)}</td>
                    <td className="px-3 py-2.5 text-right">
                      <Pill tone={r.status === 'undercut' ? 'alert' : r.status === 'above' ? 'neutral' : 'up'}>{formatPct(r.diff_pct, 1, true)}</Pill>
                    </td>
                    <td className="px-4 py-2.5 text-right text-[11px] text-ink-400 whitespace-nowrap">{formatDateTime(r.collected_at)} · {r.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={tt('rev.parity.addTitle', 'Preço visto na OTA')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setForm(null)}>{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" className="cc-btn-primary" onClick={save} disabled={busy || !form?.price}>{tt('common.save', 'Salvar')}</button>
          </div>
        }
      >
        {form && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label={tt('rev.date', 'Data')}>
                <input type="date" className="cc-input font-mono" value={form.stay_date} onChange={(e) => setForm({ ...form, stay_date: e.target.value })} />
              </Field>
              <Field label={tt('rev.comp.channel', 'Canal')}>
                <select className="cc-input" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
                  {OTA_CHANNELS.map((ch) => <option key={ch} value={ch}>{CHANNEL_LABEL[ch]}</option>)}
                </select>
              </Field>
            </div>
            <Field label={tt('rev.roomType', 'Tipo de quarto')}>
              <select className="cc-input" value={form.room_type_id} onChange={(e) => setForm({ ...form, room_type_id: e.target.value })}>
                {roomTypes.map((rt) => <option key={rt.id} value={rt.id}>{rt.name}</option>)}
              </select>
            </Field>
            <Field label={tt('rev.parity.otaPrice', 'Preço na OTA (R$)')} hint={tt('rev.parity.otaHint', 'Mesma ocupação e mesmo plano (com café, reembolsável) da tarifa direta.')}>
              <input className="cc-input font-mono" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} autoFocus />
            </Field>
          </div>
        )}
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={tt('rev.parity.importTitle', 'Importar preços de OTA (CSV)')}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setImportOpen(false)}>{tt('common.close', 'Fechar')}</button>
            <button type="button" className="cc-btn-primary" onClick={runImport} disabled={busy || !csvText.trim()}>
              <Upload size={14} strokeWidth={1.5} /> {tt('rev.comp.importRun', 'Importar')}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-500">
            {tt('rev.parity.importHelp', 'Colunas: data, tipo (código ou nome do tipo de quarto), canal (booking, expedia, decolar…) e preço.')}
          </p>
          <pre className="glass-subtle rounded-[14px] p-3 font-mono text-[11px] text-ink-500 overflow-x-auto">
{`data;tipo;canal;preco
${formatDay(todayYmd(5), false)}/${new Date().getFullYear()};${roomTypes[0]?.code ?? 'STD'};booking;459,00`}
          </pre>
          <textarea className="cc-input min-h-[140px] font-mono text-[12px]" value={csvText} onChange={(e) => setCsvText(e.target.value)} />
        </div>
      </Modal>
    </div>
  )
}
