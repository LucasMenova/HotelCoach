'use client'

/**
 * Comp set: concorrentes, grade de tarifas por data (nossa base × cada
 * concorrente × mediana × posição), coleta manual com histórico e
 * importação CSV. A coleta automática por provedor entra pela mesma tabela
 * (source = provider) quando houver um conectado em Integrações.
 */
import { useCallback, useMemo, useState } from 'react'
import { Building2, FileUp, History, Pencil, Plus, Star, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Modal } from '@/components/shared/Modal'
import { parseCsv } from '@/lib/revenue/csv'
import { CHANNEL_LABEL, COMP_CHANNELS, type CompGrid, type Competitor } from '@/lib/revenue/types'
import {
  Field, Pill, Segmented, SectionHead, SkeletonBlock, formatBRL, formatDateTime, formatDay, formatPct, rpcErrorLabel, todayYmd,
} from './ui'

type CompForm = {
  id?: string
  name: string
  url: string
  stars: string
  distance_km: string
  room_category: string
  weight: string
  notes: string
  external_ref: string
}

const EMPTY_FORM: CompForm = { name: '', url: '', stars: '4', distance_km: '', room_category: '', weight: '1', notes: '', external_ref: '' }

type HistoryRow = { id: string; price: number | null; sold_out: boolean; channel: string; source: string; collected_at: string; collected_by: string | null }

export function CompSetPanel({ propertyId, canManage }: { propertyId: string; canManage: boolean }) {
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [competitors, setCompetitors] = useState<Competitor[]>([])
  const [grid, setGrid] = useState<CompGrid | null>(null)
  const [span, setSpan] = useState<14 | 30>(14)
  const [form, setForm] = useState<CompForm | null>(null)
  const [rateForm, setRateForm] = useState<{ competitor_id: string; stay_date: string; price: string; channel: string; sold_out: boolean } | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [csvText, setCsvText] = useState('')
  const [importResult, setImportResult] = useState<{ inserted: number; total: number; errors: { row: number; error: string }[] } | null>(null)
  const [history, setHistory] = useState<{ name: string; date: string; rows: HistoryRow[] } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [list, g] = await Promise.all([
        supabase.rpc('rev_compset_list', { p_property_id: propertyId }),
        supabase.rpc('rev_comp_grid', { p_property_id: propertyId, p_from: todayYmd(), p_to: todayYmd(span - 1) }),
      ])
      setLoadError(!!(list.error || g.error))
      if (!list.error) setCompetitors(((list.data as { competitors?: Competitor[] })?.competitors) ?? [])
      if (!g.error) setGrid(g.data as CompGrid)
    } finally {
      setLoading(false)
    }
  }, [propertyId, span])

  usePageBootstrap(load, setLoading)

  const active = useMemo(() => competitors.filter((c) => c.active), [competitors])

  const saveCompetitor = async () => {
    if (!form) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('rev_competitor_save', { p_property_id: propertyId, p_competitor: form })
      const r = data as { ok?: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(tt('rev.comp.saved', 'Concorrente salvo.'))
      setForm(null)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const toggleActive = async (c: Competitor) => {
    const { data, error } = await supabase.rpc('rev_competitor_set_active', { p_property_id: propertyId, p_id: c.id, p_active: !c.active })
    if (error || !(data as { ok?: boolean })?.ok) {
      toast.error(rpcErrorLabel(error?.message))
      return
    }
    await load()
  }

  const saveRate = async () => {
    if (!rateForm) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('rev_comp_rate_add', {
        p_property_id: propertyId,
        p_competitor_id: rateForm.competitor_id,
        p_stay_date: rateForm.stay_date,
        p_price: rateForm.sold_out ? null : Number(rateForm.price.replace(',', '.')),
        p_channel: rateForm.channel,
        p_is_sold_out: rateForm.sold_out,
        p_room_category: null,
      })
      const r = data as { ok?: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(tt('rev.comp.rateSaved', 'Tarifa registrada.'))
      setRateForm(null)
      await load()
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
    if (!parsed.columns.includes('competitor') || !parsed.columns.includes('stay_date')) {
      toast.error(tt('rev.comp.csvColumns', 'O CSV precisa das colunas concorrente, data e preço.'))
      return
    }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('rev_comp_rates_import', { p_property_id: propertyId, p_rows: parsed.rows, p_source: 'csv' })
      const r = data as { ok?: boolean; inserted: number; total: number; errors: { row: number; error: string }[] } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message))
        return
      }
      setImportResult({ inserted: r.inserted, total: r.total, errors: r.errors ?? [] })
      toast.success(`${r.inserted} ${tt('rev.comp.imported', 'tarifas importadas')}`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const openHistory = async (competitorId: string, name: string, date: string) => {
    const { data, error } = await supabase.rpc('rev_comp_rate_history', { p_property_id: propertyId, p_competitor_id: competitorId, p_stay_date: date })
    if (error) {
      toast.error(rpcErrorLabel(error.message))
      return
    }
    setHistory({ name, date, rows: ((data as { rows?: HistoryRow[] })?.rows) ?? [] })
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 1_000_000) {
      toast.error(tt('rev.comp.fileTooBig', 'Arquivo acima de 1 MB.'))
      return
    }
    setCsvText(await file.text())
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Segmented<14 | 30>
          label={tt('rev.window', 'Janela')}
          value={span}
          onChange={setSpan}
          options={[14, 30].map((n) => ({ value: n as 14 | 30, label: <><span className="font-mono">{n}</span> {tt('rev.days', 'dias')}</> }))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="cc-btn-ghost !py-2"
            onClick={() => {
              setImportOpen(true)
              setImportResult(null)
            }}
            disabled={!active.length}
          >
            <FileUp size={14} strokeWidth={1.5} /> {tt('rev.comp.import', 'Importar CSV')}
          </button>
          <button
            type="button"
            className="cc-btn-secondary !py-2"
            disabled={!active.length}
            onClick={() => setRateForm({ competitor_id: active[0]?.id ?? '', stay_date: todayYmd(1), price: '', channel: 'booking_com', sold_out: false })}
          >
            <Plus size={14} strokeWidth={1.5} /> {tt('rev.comp.addRate', 'Registrar tarifa')}
          </button>
        </div>
      </div>

      {loadError && !loading && (
        <p className="text-sm text-status-alert-text">{tt('rev.loadError', 'Não foi possível carregar. Tente de novo em um momento.')}</p>
      )}

      {/* Grade */}
      <section>
        <SectionHead
          title={tt('rev.comp.grid', 'Tarifas por data')}
          meta={grid?.base_room_type_name ? `${tt('rev.comp.base', 'nossa base')} · ${grid.base_room_type_name}` : undefined}
        />
        {loading ? (
          <SkeletonBlock className="h-72" />
        ) : !grid || !active.length ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Building2 size={24} strokeWidth={1.5} />}
              title={tt('rev.comp.empty', 'Nenhum concorrente monitorado.')}
              description={tt('rev.comp.emptyDesc', 'Cadastre de 3 a 6 hotéis comparáveis para o RMS considerar o mercado.')}
              meta="comp set · 0"
            />
          </div>
        ) : (
          <div className="card-luxury overflow-x-auto">
            <table className="w-full text-xs border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-[color:var(--glass-bg-strong)] backdrop-blur-md text-left px-4 py-3 border-b border-bone-200 rounded-tl-[20px]">
                    <span className="cc-label !mb-0">{tt('rev.date', 'Data')}</span>
                  </th>
                  <th className="px-3 py-3 text-right border-b border-bone-200 whitespace-nowrap">
                    <span className="cc-label !mb-0 text-sage-700">{tt('rev.comp.us', 'Nós')}</span>
                  </th>
                  {grid.competitors.map((c) => (
                    <th key={c.id} className="px-3 py-3 text-right border-b border-bone-200 whitespace-nowrap font-normal">
                      <span className="text-[11.5px] text-ink-600">{c.name}</span>
                    </th>
                  ))}
                  <th className="px-3 py-3 text-right border-b border-bone-200"><span className="cc-label !mb-0">{tt('rev.comp.median', 'Mediana')}</span></th>
                  <th className="px-3 py-3 text-right border-b border-bone-200"><span className="cc-label !mb-0">{tt('rev.comp.gap', 'Dif.')}</span></th>
                  <th className="px-3 py-3 text-right border-b border-bone-200 rounded-tr-[20px]"><span className="cc-label !mb-0">{tt('rev.comp.rank', 'Posição')}</span></th>
                </tr>
              </thead>
              <tbody>
                {grid.days.map((d) => (
                  <tr key={d.date} className="group">
                    <td className="sticky left-0 z-10 bg-[color:var(--glass-bg-strong)] backdrop-blur-md px-4 py-2.5 border-b border-bone-100 whitespace-nowrap">
                      <div className="font-mono text-[12px] tabular-nums text-ink-700">{formatDay(d.date)}</div>
                      {d.event && <div className="text-[10.5px] text-sage-700 max-w-[180px] truncate">{d.event}</div>}
                    </td>
                    <td className="px-3 py-2.5 border-b border-bone-100 text-right font-mono tabular-nums text-ink-700 font-medium">
                      {formatBRL(d.our_price)}
                    </td>
                    {grid.competitors.map((c) => {
                      const cell = d.comp[c.id]
                      return (
                        <td key={c.id} className="px-1.5 py-1.5 border-b border-bone-100 text-right">
                          <button
                            type="button"
                            onClick={() => openHistory(c.id, c.name, d.date)}
                            className="w-full rounded-full px-2 py-1 font-mono tabular-nums text-ink-600 hover:bg-bone-100/70 transition-colors duration-mh-fast"
                            title={cell ? `${CHANNEL_LABEL[cell.channel] ?? cell.channel} · ${formatDateTime(cell.collected_at)}` : tt('rev.comp.noData', 'sem coleta')}
                          >
                            {!cell ? <span className="text-ink-200">—</span> : cell.sold_out ? <span className="text-clay-600">{tt('rev.comp.soldOut', 'esgot.')}</span> : formatBRL(cell.price)}
                          </button>
                        </td>
                      )
                    })}
                    <td className="px-3 py-2.5 border-b border-bone-100 text-right font-mono tabular-nums text-ink-500">{formatBRL(d.median)}</td>
                    <td className={cn(
                      'px-3 py-2.5 border-b border-bone-100 text-right font-mono tabular-nums',
                      d.gap_pct === null ? 'text-ink-300' : d.gap_pct < -10 ? 'text-clay-600' : d.gap_pct > 10 ? 'text-sage-700' : 'text-ink-500',
                    )}>
                      {formatPct(d.gap_pct, 0, true)}
                    </td>
                    <td className="px-3 py-2.5 border-b border-bone-100 text-right font-mono tabular-nums text-ink-500">
                      {d.rank ? `${d.rank}º/${Object.values(d.comp).filter((x) => !x.sold_out).length + 1}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 mono-label">{tt('rev.comp.gridHint', 'dif. = nossa base vs. mediana · clique numa tarifa para ver o histórico de coletas')}</p>
      </section>

      {/* Concorrentes */}
      <section>
        <SectionHead
          title={tt('rev.comp.competitors', 'Concorrentes')}
          meta={`${active.length} ${tt('rev.comp.active', 'ativos')}`}
          action={canManage ? (
            <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" onClick={() => setForm({ ...EMPTY_FORM })}>
              <Plus size={12} strokeWidth={1.5} /> {tt('rev.comp.new', 'Novo')}
            </button>
          ) : undefined}
        />
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <SkeletonBlock key={i} className="h-32" />)}</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {competitors.map((c) => (
              <div key={c.id} className={cn('card-luxury p-4', !c.active && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-700 truncate">{c.name}</p>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-ink-400">
                      {c.stars && (
                        <span className="inline-flex items-center gap-0.5">
                          <Star size={10} strokeWidth={1.5} /> {c.stars}
                        </span>
                      )}
                      {c.distance_km !== null && <span>{String(c.distance_km).replace('.', ',')} km</span>}
                      <span>{tt('rev.comp.weight', 'peso')} {String(c.weight).replace('.', ',')}</span>
                    </div>
                  </div>
                  {!c.active && <Pill tone="neutral">{tt('rev.comp.paused', 'pausado')}</Pill>}
                </div>
                <div className="mt-3 flex items-end justify-between gap-2">
                  <div>
                    <div className="mono-label">{tt('rev.comp.avg7', 'média 7 dias')}</div>
                    <div className="font-display text-lg text-ink-700 tabular-nums">{formatBRL(c.avg_next_7d)}</div>
                  </div>
                  <div className="text-right">
                    <div className="mono-label">{c.observations} {tt('rev.comp.obs', 'coletas')}</div>
                    <div className="text-[10.5px] text-ink-400">{formatDateTime(c.last_collected_at)}</div>
                  </div>
                </div>
                {canManage && (
                  <div className="mt-3 pt-3 border-t border-bone-200 flex justify-end gap-1.5">
                    <button type="button" className="cc-btn-ghost !px-2.5 !py-1 !text-xs" onClick={() => toggleActive(c)}>
                      {c.active ? tt('rev.comp.pause', 'Pausar') : tt('rev.comp.resume', 'Reativar')}
                    </button>
                    <button
                      type="button"
                      className="cc-btn-ghost !px-2.5 !py-1 !text-xs"
                      onClick={() => setForm({
                        id: c.id, name: c.name, url: c.url ?? '', stars: c.stars ? String(c.stars) : '',
                        distance_km: c.distance_km !== null ? String(c.distance_km) : '', room_category: c.room_category ?? '',
                        weight: String(c.weight), notes: c.notes ?? '', external_ref: c.external_ref ?? '',
                      })}
                    >
                      <Pencil size={11} strokeWidth={1.5} /> {tt('common.edit', 'Editar')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modais */}
      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? tt('rev.comp.edit', 'Editar concorrente') : tt('rev.comp.newTitle', 'Novo concorrente')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setForm(null)}>{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" className="cc-btn-primary" onClick={saveCompetitor} disabled={busy || !form?.name.trim()}>
              {tt('common.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {form && (
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Field label={tt('rev.comp.name', 'Nome')}>
                <input className="cc-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
              </Field>
            </div>
            <div className="col-span-2">
              <Field label={tt('rev.comp.url', 'Página de referência')} hint={tt('rev.comp.urlHint', 'Link da OTA ou site onde a equipe confere a tarifa.')}>
                <input className="cc-input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://" />
              </Field>
            </div>
            <Field label={tt('rev.comp.stars', 'Estrelas')}>
              <select className="cc-input" value={form.stars} onChange={(e) => setForm({ ...form, stars: e.target.value })}>
                <option value="">—</option>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <Field label={tt('rev.comp.distance', 'Distância (km)')}>
              <input className="cc-input font-mono" inputMode="decimal" value={form.distance_km} onChange={(e) => setForm({ ...form, distance_km: e.target.value.replace(',', '.') })} />
            </Field>
            <Field label={tt('rev.comp.category', 'Categoria comparável')}>
              <input className="cc-input" value={form.room_category} onChange={(e) => setForm({ ...form, room_category: e.target.value })} placeholder="Standard casal" />
            </Field>
            <Field label={tt('rev.comp.weightLabel', 'Peso (0,1 a 5)')}>
              <input className="cc-input font-mono" inputMode="decimal" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value.replace(',', '.') })} />
            </Field>
            <div className="col-span-2">
              <Field label={tt('rev.comp.extRef', 'Código no provedor (opcional)')}>
                <input className="cc-input font-mono" value={form.external_ref} onChange={(e) => setForm({ ...form, external_ref: e.target.value })} />
              </Field>
            </div>
            <div className="col-span-2">
              <Field label={tt('rev.comp.notes', 'Observações')}>
                <textarea className="cc-input min-h-[72px]" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!rateForm}
        onClose={() => setRateForm(null)}
        title={tt('rev.comp.addRateTitle', 'Registrar tarifa do concorrente')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setRateForm(null)}>{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" className="cc-btn-primary" onClick={saveRate} disabled={busy || !rateForm || (!rateForm.sold_out && !rateForm.price)}>
              {tt('common.save', 'Salvar')}
            </button>
          </div>
        }
      >
        {rateForm && (
          <div className="space-y-4">
            <Field label={tt('rev.comp.competitor', 'Concorrente')}>
              <select className="cc-input" value={rateForm.competitor_id} onChange={(e) => setRateForm({ ...rateForm, competitor_id: e.target.value })}>
                {active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tt('rev.date', 'Data')}>
                <input type="date" className="cc-input font-mono" value={rateForm.stay_date} onChange={(e) => setRateForm({ ...rateForm, stay_date: e.target.value })} />
              </Field>
              <Field label={tt('rev.comp.channel', 'Canal')}>
                <select className="cc-input" value={rateForm.channel} onChange={(e) => setRateForm({ ...rateForm, channel: e.target.value })}>
                  {COMP_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
                </select>
              </Field>
            </div>
            <Field label={tt('rev.comp.price', 'Tarifa (R$)')}>
              <input
                className="cc-input font-mono"
                inputMode="decimal"
                disabled={rateForm.sold_out}
                value={rateForm.price}
                onChange={(e) => setRateForm({ ...rateForm, price: e.target.value })}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm text-ink-600">
              <input type="checkbox" checked={rateForm.sold_out} onChange={(e) => setRateForm({ ...rateForm, sold_out: e.target.checked })} />
              {tt('rev.comp.soldOutLabel', 'Esgotado nesta data')}
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={tt('rev.comp.importTitle', 'Importar tarifas (CSV)')}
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
            {tt('rev.comp.importHelp', 'Colunas: concorrente (nome ou código), data (DD/MM/AAAA ou AAAA-MM-DD), preço, canal e esgotado (opcionais). Separador vírgula ou ponto e vírgula. Cada linha vira uma coleta no histórico.')}
          </p>
          <pre className="glass-subtle rounded-[14px] p-3 font-mono text-[11px] text-ink-500 overflow-x-auto">
{`concorrente;data;preco;canal
${active[0]?.name ?? 'Hotel Exemplo'};${formatDay(todayYmd(3), false)}/${new Date().getFullYear()};489,00;booking
${active[1]?.name ?? 'Pousada Exemplo'};${formatDay(todayYmd(3), false)}/${new Date().getFullYear()};;expedia;sim`}
          </pre>
          <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm text-ink-500" />
          <textarea
            className="cc-input min-h-[140px] font-mono text-[12px]"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={tt('rev.comp.pastePlaceholder', 'Ou cole o conteúdo do CSV aqui')}
          />
          {importResult && (
            <div className="glass-subtle rounded-[14px] p-3 text-sm">
              <p className="text-ink-700">
                {importResult.inserted} {tt('rev.comp.of', 'de')} {importResult.total} {tt('rev.comp.linesImported', 'linhas importadas')}
              </p>
              {importResult.errors.length > 0 && (
                <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-status-alert-text max-h-32 overflow-y-auto">
                  {importResult.errors.slice(0, 30).map((er) => (
                    <li key={er.row}>{tt('rev.comp.line', 'linha')} {er.row + 1} · {er.error}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal open={!!history} onClose={() => setHistory(null)} title={tt('rev.comp.historyTitle', 'Histórico de coletas')} size="sm">
        {history && (
          <div className="space-y-3">
            <p className="text-sm text-ink-500">{history.name} · {formatDay(history.date)}</p>
            {history.rows.length === 0 ? (
              <EmptyState icon={<History size={22} strokeWidth={1.5} />} title={tt('rev.comp.noHistory', 'Sem coletas para esta data.')} className="py-8" />
            ) : (
              <ul className="divide-y divide-bone-200">
                {history.rows.map((h) => (
                  <li key={h.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-[12px] text-ink-700 tabular-nums">
                        {h.sold_out ? tt('rev.comp.soldOutFull', 'esgotado') : formatBRL(h.price)}
                      </div>
                      <div className="text-[11px] text-ink-400">{CHANNEL_LABEL[h.channel] ?? h.channel} · {h.source}</div>
                    </div>
                    <div className="text-right text-[11px] text-ink-400">
                      <div>{formatDateTime(h.collected_at)}</div>
                      <div>{h.collected_by ?? '—'}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
