'use client'

/**
 * A&B · KDS e impressão do outlet — estações (SLA, impressora, cópias) e
 * impressão térmica (papel 58/80 mm, cabeçalho/rodapé, transporte).
 * Prévia ao vivo da pré-conta e teste de impressão.
 */
import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Building2, Loader2, MonitorPlay, Printer, RotateCcw, Save, Usb, Cable,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import type { KdsStation } from '@/components/kds/kds-model'
import {
  buildPrebillDoc, buildTestDoc, fmtCnpj, paperWidth,
  type BillPayload, type PrintHotel, type PrintSettings,
} from '@/lib/printing/receipt-model'
import { docsToHtml } from '@/lib/printing/browser-print'
import { detectCapabilities } from '@/lib/printing/transport'
import { dispatchDocs } from '@/lib/printing/useFbPrint'

type Config = {
  ok: true
  outlet: { id: string; name: string; kind: string; service_charge_pct: number }
  stations: KdsStation[]
  print: PrintSettings & { configured: boolean }
  hotel: PrintHotel
  can_edit: boolean
}

export default function OutletPrintingPage() {
  const params = useParams<{ outletId: string }>()
  const outletId = params?.outletId ?? ''
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [cfg, setCfg] = useState<Config | null>(null)
  const [stations, setStations] = useState<KdsStation[]>([])
  const [print, setPrint] = useState<PrintSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const caps = useMemo(() => (typeof window === 'undefined' ? { desktop: false, serial: false, usb: false } : detectCapabilities()), [])

  const load = useCallback(async () => {
    if (!propertyId || !outletId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('fb_kds_config', { p_outlet_id: outletId })
      const r = data as Config | { ok: false; error: string } | null
      if (!error && r && r.ok) {
        setCfg(r)
        setStations(r.stations)
        setPrint(r.print)
        setDirty(false)
      } else {
        toast.error(`${tt('fb.print.loadError', 'Não foi possível carregar. Tente de novo em um momento.')} · ${error?.message || (r && !r.ok ? r.error : 'unknown')}`)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, outletId, tt])

  usePageBootstrap(load, setLoading)

  const editable = !!cfg?.can_edit
  const updStation = (code: string, patch: Partial<KdsStation>) => {
    setStations(list => list.map(s => (s.code === code ? { ...s, ...patch } : s)))
    setDirty(true)
  }
  const updPrint = (patch: Partial<PrintSettings>) => {
    setPrint(p => (p ? { ...p, ...patch } : p))
    setDirty(true)
  }

  async function save() {
    if (!print) return
    const bad = stations.find(s => !(s.sla_warn_minutes >= 1 && s.sla_late_minutes > s.sla_warn_minutes))
    if (bad) { toast.error(`${bad.name}: ${tt('fb.print.slaInvalid', 'o atraso precisa ser maior que a atenção')}`); return }
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('fb_kds_config_save', {
        p_outlet_id: outletId,
        p_stations: stations.map((s, i) => ({
          code: s.code, name: s.name, sla_warn_minutes: s.sla_warn_minutes, sla_late_minutes: s.sla_late_minutes,
          printer_name: s.printer_name, print_copies: s.print_copies, auto_print: s.auto_print, active: s.active, sort_order: i + 1,
        })),
        p_print: print,
      })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(`${tt('fb.print.saveError', 'Não foi possível salvar. Tente de novo em um momento.')} · ${error?.message || r?.error || 'unknown'}`)
        return
      }
      toast.success(tt('fb.print.saved', 'Configuração salva'))
      await load()
    } finally {
      setSaving(false)
    }
  }

  async function testPrint() {
    if (!print) return
    await dispatchDocs([buildTestDoc(paperWidth(print.paper_width_mm), cfg?.outlet.name || 'Mobius Hotel')], print.transport, { allowPrompt: true })
  }

  async function resetDemo() {
    const ok = await confirm({
      title: tt('fb.print.resetTitle', 'Recarregar pedidos de demonstração?'),
      description: tt('fb.print.resetDesc', 'Os tickets de exemplo voltam aos estados iniciais, com tempos de agora.'),
      confirmLabel: tt('fb.print.resetConfirm', 'Recarregar'), cancelLabel: tt('common.back', 'Voltar'),
    })
    if (!ok) return
    const { data, error } = await supabase.rpc('fb_kds_demo_reset', { p_outlet_id: outletId })
    const r = data as { ok: boolean; error?: string; orders?: number } | null
    if (error || !r?.ok) {
      toast.error(r?.error === 'not_demo_property'
        ? tt('fb.print.notDemo', 'Este hotel não tem pedidos de demonstração.')
        : `${tt('fb.print.saveError', 'Não foi possível salvar. Tente de novo em um momento.')} · ${error?.message || r?.error}`)
      return
    }
    toast.success(`${r.orders ?? 0} ${tt('fb.print.resetDone', 'comandas de demonstração recarregadas')}`)
  }

  const previewHtml = useMemo(() => {
    if (!print || !cfg) return ''
    const sample: BillPayload = {
      ok: true, kind: 'prebill', copy_number: 1, printed_at: new Date().toISOString(), printed_by: null,
      hotel: cfg.hotel, outlet: { id: cfg.outlet.id, name: cfg.outlet.name, kind: cfg.outlet.kind }, print, stations: [],
      order: {
        id: 'preview', number: 'C0042', status: 'served', guests_count: 2, guest_name: 'Marina Lopes', notes: null,
        opened_at: new Date(Date.now() - 50 * 60_000).toISOString(), sent_at: null, closed_at: null,
        table_number: '08', room_numbers: null, reservation_code: null, server_name: 'Rafael',
        subtotal: 296, service_charge: Math.round(296 * Number(cfg.outlet.service_charge_pct)) / 100, discount: 0,
        total: 296 + Math.round(296 * Number(cfg.outlet.service_charge_pct)) / 100, paid_amount: 0,
        remaining: 296 + Math.round(296 * Number(cfg.outlet.service_charge_pct)) / 100,
      },
      items: [
        { item_name: 'Risoto de funghi', unit_price: 98, quantity: 2, line_total: 196 },
        { item_name: 'Caipirinha de lima', unit_price: 32, quantity: 2, line_total: 64 },
        { item_name: 'Tiramisù', unit_price: 36, quantity: 1, line_total: 36 },
      ],
      payments: [], service_charge_pct: Number(cfg.outlet.service_charge_pct), per_person: null,
    }
    return docsToHtml([{ ...buildPrebillDoc(sample), copies: 1 }])
  }, [print, cfg])

  return (
    <div className="page-enter">
      <Header title={tt('fb.print.title', 'KDS e impressão')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href={`/manager/fb/${outletId}`} className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3">
          <ArrowLeft size={13} strokeWidth={1.5} /> {cfg?.outlet.name || tt('fb.outlet', 'Ponto de venda')}
        </Link>

        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="kicker">{tt('fb.print.kicker', 'A&B · cozinha e caixa')}</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
              {tt('fb.print.title', 'KDS e impressão')}
            </h1>
            <p className="text-sm text-ink-400 mt-2">
              {tt('fb.print.subtitle', 'Tempo de cada estação, impressora por estação e papel da conta.')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/staff/kds/${outletId}`} className="cc-btn-secondary">
              <MonitorPlay size={14} strokeWidth={1.5} />{tt('fb.print.openKds', 'Abrir KDS')}
            </Link>
            <button onClick={() => void testPrint()} disabled={!print} className="cc-btn-secondary">
              <Printer size={14} strokeWidth={1.5} />{tt('fb.print.test', 'Teste de impressão')}
            </button>
            {editable && (
              <button onClick={() => void save()} disabled={saving || !dirty} className="cc-btn-primary">
                {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Save size={14} strokeWidth={1.5} />}
                {tt('common.save', 'Salvar')}
              </button>
            )}
          </div>
        </Reveal>

        {loading || !cfg || !print ? (
          <div className="grid lg:grid-cols-3 gap-6" aria-busy="true">
            <div className="lg:col-span-2 h-96 rounded-[20px] skeleton-shimmer" />
            <div className="h-96 rounded-[20px] skeleton-shimmer" />
          </div>
        ) : (
          <div className="grid lg:grid-cols-3 gap-6 items-start">
            <div className="lg:col-span-2 space-y-6">
              {/* Estações */}
              <section className="card-luxury p-5 md:p-6">
                <div className="flex items-baseline justify-between mb-4">
                  <h2 className="font-display text-xl text-ink-700">{tt('fb.print.stations', 'Estações')}</h2>
                  <span className="mono-label">{tt('fb.print.slaHint', 'atenção / atraso em minutos')}</span>
                </div>
                <div className="space-y-3">
                  {stations.map(s => (
                    <div key={s.code} className={cn('rounded-[16px] border border-cc-border p-3 md:p-4 grid gap-3 md:grid-cols-12 items-end', !s.active && 'opacity-60')}>
                      <label className="md:col-span-3">
                        <span className="cc-label">{tt('fb.print.stationName', 'Nome')} · <span className="font-mono">{s.code}</span></span>
                        <input className="input !py-2 !text-sm" value={s.name} disabled={!editable} maxLength={40}
                          onChange={e => updStation(s.code, { name: e.target.value })} />
                      </label>
                      <label className="md:col-span-2">
                        <span className="cc-label">{tt('fb.print.warn', 'Atenção')}</span>
                        <input type="number" min={1} max={240} className="input !py-2 !text-sm font-mono tabular-nums" value={s.sla_warn_minutes} disabled={!editable}
                          onChange={e => updStation(s.code, { sla_warn_minutes: Number(e.target.value) })} />
                      </label>
                      <label className="md:col-span-2">
                        <span className="cc-label">{tt('fb.print.late', 'Atraso')}</span>
                        <input type="number" min={2} max={480} className="input !py-2 !text-sm font-mono tabular-nums" value={s.sla_late_minutes} disabled={!editable}
                          onChange={e => updStation(s.code, { sla_late_minutes: Number(e.target.value) })} />
                      </label>
                      <label className="md:col-span-3">
                        <span className="cc-label">{tt('fb.print.printer', 'Impressora')}</span>
                        <input className="input !py-2 !text-sm" value={s.printer_name ?? ''} placeholder="Epson TM-T20X" disabled={!editable} maxLength={80}
                          onChange={e => updStation(s.code, { printer_name: e.target.value || null })} />
                      </label>
                      <label className="md:col-span-2">
                        <span className="cc-label">{tt('fb.print.copies', 'Cópias')}</span>
                        <input type="number" min={0} max={5} className="input !py-2 !text-sm font-mono tabular-nums" value={s.print_copies} disabled={!editable}
                          onChange={e => updStation(s.code, { print_copies: Number(e.target.value) })} />
                      </label>
                      <div className="md:col-span-12 flex flex-wrap gap-4 text-[13px] text-ink-500">
                        <Toggle checked={s.auto_print} disabled={!editable} onChange={v => updStation(s.code, { auto_print: v })}
                          label={tt('fb.print.autoStation', 'Imprimir ao enviar pedido')} />
                        <Toggle checked={s.active} disabled={!editable} onChange={v => updStation(s.code, { active: v })}
                          label={tt('fb.print.stationActive', 'Aparece no KDS')} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Impressão */}
              <section className="card-luxury p-5 md:p-6 space-y-5">
                <h2 className="font-display text-xl text-ink-700">{tt('fb.print.paper', 'Papel e conta')}</h2>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <span className="cc-label">{tt('fb.print.width', 'Largura do papel')}</span>
                    <div className="flex gap-1 p-1 glass-subtle !rounded-full text-sm w-fit">
                      {[80, 58].map(w => (
                        <button key={w} disabled={!editable} onClick={() => updPrint({ paper_width_mm: w })}
                          aria-pressed={print.paper_width_mm === w}
                          className={cn('px-4 py-1.5 rounded-full font-mono', print.paper_width_mm === w ? 'mh-nav-pill text-ink-700' : 'text-ink-500')}>
                          {w} mm
                        </button>
                      ))}
                    </div>
                  </div>
                  <label>
                    <span className="cc-label">{tt('fb.print.transport', 'Envio')}</span>
                    <select className="input !py-2 !text-sm" value={print.transport} disabled={!editable}
                      onChange={e => updPrint({ transport: e.target.value as PrintSettings['transport'] })}>
                      <option value="browser">{tt('fb.print.tBrowser', 'Diálogo do sistema (qualquer impressora)')}</option>
                      <option value="escpos_serial">{tt('fb.print.tSerial', 'ESC/POS direto · serial/Bluetooth')}</option>
                      <option value="escpos_usb">{tt('fb.print.tUsb', 'ESC/POS direto · USB')}</option>
                    </select>
                    <span className="mono-label mt-1 inline-flex items-center gap-2">
                      <Cable size={12} strokeWidth={1.5} />serial {caps.serial ? 'ok' : '—'}
                      <Usb size={12} strokeWidth={1.5} />usb {caps.usb ? 'ok' : '—'}
                      {caps.desktop && <>· desktop ok</>}
                    </span>
                  </label>
                  <label>
                    <span className="cc-label">{tt('fb.print.header', 'Cabeçalho')}</span>
                    <textarea className="input !py-2 !text-sm" rows={2} maxLength={300} value={print.header_text ?? ''} disabled={!editable}
                      onChange={e => updPrint({ header_text: e.target.value })} />
                  </label>
                  <label>
                    <span className="cc-label">{tt('fb.print.footer', 'Rodapé')}</span>
                    <textarea className="input !py-2 !text-sm" rows={2} maxLength={300} value={print.footer_text ?? ''} disabled={!editable}
                      onChange={e => updPrint({ footer_text: e.target.value })} />
                  </label>
                  <label>
                    <span className="cc-label">{tt('fb.print.billCopies', 'Cópias da pré-conta')}</span>
                    <input type="number" min={1} max={5} className="input !py-2 !text-sm font-mono tabular-nums" value={print.bill_copies} disabled={!editable}
                      onChange={e => updPrint({ bill_copies: Number(e.target.value) })} />
                  </label>
                  <label>
                    <span className="cc-label">{tt('fb.print.receiptCopies', 'Cópias do recibo')}</span>
                    <input type="number" min={1} max={5} className="input !py-2 !text-sm font-mono tabular-nums" value={print.receipt_copies} disabled={!editable}
                      onChange={e => updPrint({ receipt_copies: Number(e.target.value) })} />
                  </label>
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-3 text-[13px] text-ink-500">
                  <Toggle checked={print.kitchen_auto_print} disabled={!editable} onChange={v => updPrint({ kitchen_auto_print: v })}
                    label={tt('fb.print.autoKitchen', 'Imprimir via de cozinha ao enviar')} />
                  <Toggle checked={print.show_legal_info} disabled={!editable} onChange={v => updPrint({ show_legal_info: v })}
                    label={tt('fb.print.legal', 'Razão social, CNPJ e endereço na conta')} />
                  <Toggle checked={print.show_service_note} disabled={!editable} onChange={v => updPrint({ show_service_note: v })}
                    label={tt('fb.print.serviceNote', 'Aviso de serviço opcional')} />
                  <Toggle checked={print.open_cash_drawer} disabled={!editable} onChange={v => updPrint({ open_cash_drawer: v })}
                    label={tt('fb.print.drawer', 'Abrir gaveta no recibo em dinheiro (ESC/POS)')} />
                </div>
              </section>

              {editable && (
                <button onClick={() => void resetDemo()} className="cc-btn-ghost !text-xs">
                  <RotateCcw size={13} strokeWidth={1.5} />{tt('fb.print.resetDemo', 'Recarregar pedidos de demonstração do KDS')}
                </button>
              )}
            </div>

            {/* Prévia + dados do hotel */}
            <aside className="space-y-4 lg:sticky lg:top-24">
              <div className="card-luxury p-5">
                <p className="kicker mb-3">{tt('fb.print.preview', 'Prévia da pré-conta')}</p>
                <div className="rounded-[12px] overflow-hidden border border-cc-border mx-auto" style={{ width: print.paper_width_mm === 58 ? 240 : 320 }}>
                  <iframe title={tt('fb.print.preview', 'Prévia da pré-conta')} srcDoc={previewHtml} className="w-full h-[520px] border-0" sandbox="" />
                </div>
                <p className="mono-label mt-2 text-center">{print.paper_width_mm} mm · {print.paper_width_mm === 58 ? 32 : 48} {tt('fb.print.cols', 'colunas')}</p>
              </div>
              <div className="card-luxury p-5 text-[13px] text-ink-500 space-y-1">
                <p className="kicker mb-2 inline-flex items-center gap-1.5"><Building2 size={12} strokeWidth={1.5} />{tt('fb.print.hotel', 'Dados do hotel')}</p>
                <p className="text-ink-700">{cfg.hotel.legal_name || cfg.hotel.name}</p>
                <p className="font-mono">{cfg.hotel.cnpj ? `CNPJ ${fmtCnpj(cfg.hotel.cnpj)}` : tt('fb.print.noCnpj', 'CNPJ não informado')}</p>
                {cfg.hotel.address && <p>{cfg.hotel.address}</p>}
                <p className="mono-label pt-2">{tt('fb.print.hotelSource', 'vem da configuração fiscal')}</p>
              </div>
            </aside>
          </div>
        )}
      </div>
      <ConfirmHost />
    </div>
  )
}

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={cn('inline-flex items-center gap-2', disabled ? 'cursor-default' : 'cursor-pointer')}>
      <input type="checkbox" className="accent-clay-500 h-4 w-4" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  )
}
