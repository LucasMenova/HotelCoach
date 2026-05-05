'use client'

/**
 * Möbius Pricing Config — tarifário Uber-style configurável.
 *
 * Sprint 34. Brandbook v2.0.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Save, RotateCcw, Calculator, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import MobiusLogo from '@/components/brand/MobiusLogo'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Config = {
  base_standard: number; base_executive: number; base_suv: number;
  base_van: number; base_luxury: number; base_armored: number;
  per_km_standard: number; per_km_executive: number; per_km_suv: number;
  per_km_van: number; per_km_luxury: number; per_km_armored: number;
  per_min_standard: number; per_min_executive: number; per_min_suv: number;
  per_min_van: number; per_min_luxury: number; per_min_armored: number;
  min_fare_standard: number; min_fare_executive: number; min_fare_suv: number;
  min_fare_van: number; min_fare_luxury: number; min_fare_armored: number;
  surge_enabled: boolean; surge_min: number; surge_max: number; surge_demand_threshold: number;
  peak_enabled: boolean; peak_pct: number; peak_windows: any;
  night_enabled: boolean; night_pct: number; night_start: string; night_end: string;
  mobius_fee_pct: number; default_commission_pct: number;
}

const CATEGORIES = [
  { id: 'standard',  label: 'Standard',  hint: 'Sedan/hatch comum' },
  { id: 'executive', label: 'Executivo', hint: 'BMW/Audi/Mercedes Classe E' },
  { id: 'suv',       label: 'SUV',       hint: 'Q5/XC60/Q7' },
  { id: 'van',       label: 'Van',       hint: 'Sprinter, grupo família' },
  { id: 'luxury',    label: 'Luxo',      hint: 'Mercedes Classe S, Maybach' },
  { id: 'armored',   label: 'Blindado',  hint: 'Carro blindado · alto risco' },
] as const

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

export default function MobiusPricingPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [cfg, setCfg] = useState<Config | null>(null)
  const [edited, setEdited] = useState<Partial<Config>>({})
  const [busy, setBusy] = useState(false)
  // Simulator
  const [simCategory, setSimCategory] = useState('executive')
  const [simKm, setSimKm] = useState('15')
  const [simMin, setSimMin] = useState('30')
  const [simResult, setSimResult] = useState<any>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const { data, error } = await supabase.rpc('mob_get_pricing_config')
    if (!error) {
      const r = data as { ok: boolean; config: Config }
      setCfg(r.config)
      setEdited({})
    }
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  function set<K extends keyof Config>(key: K, val: Config[K]) {
    setEdited(prev => ({ ...prev, [key]: val }))
  }
  function get<K extends keyof Config>(key: K): Config[K] {
    return (edited[key] !== undefined ? edited[key] : cfg?.[key]) as Config[K]
  }

  const dirty = Object.keys(edited).length > 0

  async function save() {
    if (!dirty) return
    setBusy(true)
    const { data, error } = await supabase.rpc('mob_update_pricing_config', { p_patch: edited })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Tarifário atualizado'); load()
  }

  async function simulate() {
    const { data, error } = await supabase.rpc('mob_calc_fare', {
      p_category: simCategory,
      p_distance_km: parseFloat(simKm) || 0,
      p_duration_min: parseInt(simMin) || 0,
    })
    if (error) { toast.error(error.message); return }
    setSimResult(data)
  }

  if (loading || !cfg) {
    return (
      <div className="mob-canvas">
        <Header title={tt('mobius.pricing', 'Tarifário')} />
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10">
          <div className="py-10 text-center mob-kicker">Carregando…</div>
        </div>
      </div>
    )
  }

  return (
    <div className="mob-canvas">
      <Header title={tt('mobius.pricing', 'Tarifário')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/mobius"
          className="inline-flex items-center gap-1.5 text-xs text-mob-marfim-muted hover:text-mob-marfim">
          <ArrowLeft size={12} strokeWidth={1.5} />
          <MobiusLogo variant="wordmark" theme="petroleo" size={14} />
        </Link>

        <div className="flex items-end justify-between flex-wrap gap-3 pb-4 border-b border-mob-soot">
          <div>
            <div className="mob-kicker mb-2">CONFIG · TARIFÁRIO DINÂMICO</div>
            <h1 className="font-display text-mob-marfim text-3xl">
              <span className="italic text-mob-ember">Geometria</span> antes de gosto.
            </h1>
            <p className="text-sm text-mob-marfim-muted mt-2">
              Cálculo Uber-style: base + km + tempo · multiplicador dinâmico (surge) · pico/noturno · fee Möbius · comissão hotel.
            </p>
          </div>
          {dirty && (
            <div className="flex gap-2">
              <button onClick={() => setEdited({})}
                className="mob-btn-secondary text-sm inline-flex items-center gap-1.5">
                <RotateCcw size={14} strokeWidth={1.5} />Descartar
              </button>
              <button onClick={save} disabled={busy}
                className="mob-btn-primary text-sm inline-flex items-center gap-1.5 disabled:opacity-50">
                <Save size={14} strokeWidth={1.5} />{busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          )}
        </div>

        {/* Tabela por categoria */}
        <div className="mob-card p-5">
          <div className="mob-kicker mb-4">VALORES POR CATEGORIA</div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-mob-soot">
                  <th className="text-left py-2 mob-kicker text-mob-marfim-soft">Categoria</th>
                  <th className="text-right px-3 py-2 mob-kicker text-mob-marfim-soft">Base (R$)</th>
                  <th className="text-right px-3 py-2 mob-kicker text-mob-marfim-soft">Por km (R$)</th>
                  <th className="text-right px-3 py-2 mob-kicker text-mob-marfim-soft">Por min (R$)</th>
                  <th className="text-right px-3 py-2 mob-kicker text-mob-marfim-soft">Mín (R$)</th>
                </tr>
              </thead>
              <tbody>
                {CATEGORIES.map(c => (
                  <tr key={c.id} className="border-b border-mob-soot/40 last:border-0">
                    <td className="py-2 px-2">
                      <div className="text-mob-marfim font-medium">{c.label}</div>
                      <div className="text-[10px] text-mob-marfim-soft mob-mono uppercase tracking-wider">{c.hint}</div>
                    </td>
                    <td className="px-2 py-2">
                      <input type="number" step="0.50" min="0"
                        value={get(`base_${c.id}` as any) ?? ''}
                        onChange={e => set(`base_${c.id}` as any, parseFloat(e.target.value) || 0)}
                        className="mob-input text-right mob-mono" />
                    </td>
                    <td className="px-2 py-2">
                      <input type="number" step="0.10" min="0"
                        value={get(`per_km_${c.id}` as any) ?? ''}
                        onChange={e => set(`per_km_${c.id}` as any, parseFloat(e.target.value) || 0)}
                        className="mob-input text-right mob-mono" />
                    </td>
                    <td className="px-2 py-2">
                      <input type="number" step="0.10" min="0"
                        value={get(`per_min_${c.id}` as any) ?? ''}
                        onChange={e => set(`per_min_${c.id}` as any, parseFloat(e.target.value) || 0)}
                        className="mob-input text-right mob-mono" />
                    </td>
                    <td className="px-2 py-2">
                      <input type="number" step="1" min="0"
                        value={get(`min_fare_${c.id}` as any) ?? ''}
                        onChange={e => set(`min_fare_${c.id}` as any, parseFloat(e.target.value) || 0)}
                        className="mob-input text-right mob-mono" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Multiplicadores dinâmicos */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Surge */}
          <div className="mob-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="mob-kicker">SURGE DINÂMICO</div>
              <ToggleSwitch checked={!!get('surge_enabled')}
                onChange={v => set('surge_enabled', v)} />
            </div>
            <p className="text-xs text-mob-marfim-muted mb-3">
              Multiplica preço quando demanda &gt; oferta de motoristas online.
            </p>
            <div className="space-y-2">
              <NumberField label="Mínimo" value={get('surge_min')} step="0.1" min="1"
                onChange={v => set('surge_min', v)} suffix="×" />
              <NumberField label="Máximo" value={get('surge_max')} step="0.1" min="1"
                onChange={v => set('surge_max', v)} suffix="×" />
              <NumberField label="Threshold (req/driver)" value={get('surge_demand_threshold')} step="0.1" min="0.5"
                onChange={v => set('surge_demand_threshold', v)} />
            </div>
          </div>

          {/* Pico */}
          <div className="mob-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="mob-kicker">HORA PICO</div>
              <ToggleSwitch checked={!!get('peak_enabled')}
                onChange={v => set('peak_enabled', v)} />
            </div>
            <p className="text-xs text-mob-marfim-muted mb-3">
              Acréscimo em janelas configuradas (default seg-sex 18h-22h).
            </p>
            <NumberField label="Acréscimo" value={get('peak_pct')} step="1" min="0"
              onChange={v => set('peak_pct', v)} suffix="%" />
            <p className="text-[10px] text-mob-marfim-soft mt-3 italic">
              Janelas atuais: {Array.isArray(get('peak_windows')) ?
                (get('peak_windows') as any[]).map(w => `${w.start}-${w.end}`).join(', ') : '—'}
            </p>
          </div>

          {/* Noturno */}
          <div className="mob-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="mob-kicker">HORA NOTURNA</div>
              <ToggleSwitch checked={!!get('night_enabled')}
                onChange={v => set('night_enabled', v)} />
            </div>
            <p className="text-xs text-mob-marfim-muted mb-3">
              Acréscimo na janela noturna (default 23h-05h).
            </p>
            <div className="space-y-2">
              <NumberField label="Acréscimo" value={get('night_pct')} step="1" min="0"
                onChange={v => set('night_pct', v)} suffix="%" />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block mob-kicker text-mob-marfim-soft mb-1">Início</label>
                  <input type="time" value={get('night_start')?.slice(0, 5) ?? ''}
                    onChange={e => set('night_start', (e.target.value + ':00') as any)}
                    className="mob-input mob-mono" />
                </div>
                <div>
                  <label className="block mob-kicker text-mob-marfim-soft mb-1">Fim</label>
                  <input type="time" value={get('night_end')?.slice(0, 5) ?? ''}
                    onChange={e => set('night_end', (e.target.value + ':00') as any)}
                    className="mob-input mob-mono" />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Splits financeiros */}
        <div className="mob-card p-5">
          <div className="mob-kicker mb-4">SPLITS · FEE MÖBIUS · COMISSÃO HOTEL</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <NumberField label="Fee Möbius" value={get('mobius_fee_pct')} step="0.5" min="0" max="50"
                onChange={v => set('mobius_fee_pct', v)} suffix="% sobre total" />
              <p className="text-[10px] text-mob-marfim-soft mt-1.5 italic">
                Plataforma Möbius retém antes do split com motorista. MVP zerado.
              </p>
            </div>
            <div>
              <NumberField label="Comissão padrão hotel" value={get('default_commission_pct')} step="1" min="0" max="100"
                onChange={v => set('default_commission_pct', v)} suffix="% após fee Möbius" />
              <p className="text-[10px] text-mob-marfim-soft mt-1.5 italic">
                Fica do que sobra após fee Möbius. Override por motorista no cadastro.
              </p>
            </div>
          </div>
        </div>

        {/* Simulador */}
        <div className="mob-card p-5">
          <div className="mob-kicker mb-3 flex items-center gap-2">
            <Calculator size={12} strokeWidth={1.5} />SIMULADOR
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-3">
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1">Categoria</label>
              <select value={simCategory} onChange={e => setSimCategory(e.target.value)}
                className="mob-input">
                {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <NumberField label="Distância (km)" value={parseFloat(simKm) || 0}
              step="0.5" min="0" onChange={v => setSimKm(v.toString())} />
            <NumberField label="Duração (min)" value={parseInt(simMin) || 0}
              step="1" min="0" onChange={v => setSimMin(v.toString())} />
            <button onClick={simulate}
              className="mob-btn-primary text-sm self-end">Calcular</button>
          </div>
          {simResult?.ok && (
            <div className="mt-4 pt-4 border-t border-mob-soot grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <Stat label="Bandeirada" value={fmtBRL(Number(simResult.base))} />
              <Stat label="Distância" value={fmtBRL(Number(simResult.per_km_total))} />
              <Stat label="Tempo" value={fmtBRL(Number(simResult.per_min_total))} />
              <Stat label="Surge" value={`${Number(simResult.surge_multiplier).toFixed(2)}×`}
                accent={Number(simResult.surge_multiplier) > 1} />
              {Number(simResult.peak_pct) > 0 && (
                <Stat label="Pico" value={`+${simResult.peak_pct}%`} accent />
              )}
              {Number(simResult.night_pct) > 0 && (
                <Stat label="Noturno" value={`+${simResult.night_pct}%`} accent />
              )}
              <Stat label="Subtotal" value={fmtBRL(Number(simResult.subtotal))} />
              <Stat label="Total" value={fmtBRL(Number(simResult.total))} accent strong />
              <Stat label="Fee Möbius" value={fmtBRL(Number(simResult.mobius_fee))} dim />
              <Stat label="Comissão hotel" value={fmtBRL(Number(simResult.operator_commission))} />
              <Stat label="Motorista" value={fmtBRL(Number(simResult.driver_earnings))} accent />
              <Stat label="Demanda" value={`${simResult.demand_requests_pending}/${simResult.demand_drivers_available}`} dim />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function NumberField({
  label, value, onChange, step, min, max, suffix,
}: {
  label: string; value: number | string; onChange: (v: number) => void;
  step?: string; min?: string; max?: string; suffix?: string
}) {
  return (
    <div>
      <label className="block mob-kicker text-mob-marfim-soft mb-1">{label}</label>
      <div className="relative">
        <input type="number" step={step} min={min} max={max} value={value ?? ''}
          onChange={e => onChange(parseFloat(e.target.value) || 0)}
          className="mob-input mob-mono" />
        {suffix && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] mob-mono text-mob-marfim-soft uppercase tracking-wider">
            {suffix}
          </span>
        )}
      </div>
    </div>
  )
}

function ToggleSwitch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!checked)}
      className={cn('w-10 h-5 rounded-full transition-colors relative',
        checked ? 'bg-mob-ember' : 'bg-mob-soot border border-mob-marfim-soft/30')}>
      <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-mob-marfim transition-transform',
        checked ? 'translate-x-5' : 'translate-x-0.5')} />
    </button>
  )
}

function Stat({
  label, value, accent, strong, dim,
}: { label: string; value: string; accent?: boolean; strong?: boolean; dim?: boolean }) {
  return (
    <div>
      <div className="mob-kicker mb-1">{label}</div>
      <div className={cn(
        'mob-mono',
        strong ? 'font-display text-3xl' : 'text-base',
        accent ? 'text-mob-ember' : dim ? 'text-mob-marfim-soft' : 'text-mob-marfim',
      )}>
        {value}
      </div>
    </div>
  )
}
