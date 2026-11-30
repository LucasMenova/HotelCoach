'use client'

/**
 * Ajustes do RMS: modo (manual / autopilot), estratégia, curva alvo e os
 * guarda-corpos (variação máxima, piso e teto por tipo, antecedência
 * mínima, confiança mínima e teto de mudanças por execução do autopilot).
 */
import { useCallback, useState } from 'react'
import { Bot, Hand, Save, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import type { RevLimit, RevSettings } from '@/lib/revenue/types'
import { Field, SectionHead, Segmented, SkeletonBlock, formatBRL, formatDateTime, rpcErrorLabel } from './ui'

export function RmsSettingsPanel({ propertyId, canManage, onChanged }: { propertyId: string; canManage: boolean; onChanged?: () => void }) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [loading, setLoading] = useState(true)
  const [s, setS] = useState<RevSettings | null>(null)
  const [limits, setLimits] = useState<RevLimit[]>([])
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('rev_settings_get', { p_property_id: propertyId })
      if (!error) {
        const r = data as { settings: RevSettings; limits: RevLimit[] }
        setS(r.settings)
        setLimits(r.limits ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const set = <K extends keyof RevSettings>(k: K, v: RevSettings[K]) => setS((prev) => (prev ? { ...prev, [k]: v } : prev))

  const save = async () => {
    if (!s) return
    if (s.mode === 'autopilot') {
      const ok = await confirm({
        title: tt('rev.set.autoTitle', 'Ligar o autopilot?'),
        description: tt(
          'rev.set.autoDesc',
          `O RMS vai aplicar sozinho, a cada geração, variações de até ${s.autopilot_max_change_pct}% com confiança mínima de ${Math.round(s.autopilot_min_confidence * 100)}%, a partir de ${s.autopilot_min_days_out} dias de antecedência e dentro do piso e teto. Tudo fica na trilha e pode ser desfeito.`,
        ),
        confirmLabel: tt('rev.set.autoConfirm', 'Ligar autopilot'),
      })
      if (!ok) return
    }
    setSaving(true)
    try {
      const { error } = await supabase.rpc('rev_settings_save', {
        p_property_id: propertyId,
        p_settings: s,
        p_limits: limits.map((l) => ({ room_type_id: l.room_type_id, floor_price: Number(l.floor_price), ceiling_price: Number(l.ceiling_price) })),
      })
      if (error) {
        toast.error(error.message.includes('check') || error.message.includes('invalid') ? tt('rev.set.invalid', 'Revise os valores: algum está fora da faixa.') : rpcErrorLabel(error.message))
        return
      }
      toast.success(tt('rev.set.saved', 'Ajustes salvos.'))
      await load()
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  if (loading || !s) return <SkeletonBlock className="h-96" />

  const disabled = !canManage

  return (
    <div className="space-y-8">
      <ConfirmHost />
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {(['manual', 'autopilot'] as const).map((m) => (
          <button
            key={m}
            type="button"
            disabled={disabled}
            onClick={() => set('mode', m)}
            className={cn(
              'card-luxury p-5 text-left transition-shadow duration-mh-fast ease-mh',
              s.mode === m ? 'ring-1 ring-sage-400/70' : 'opacity-80 hover:opacity-100',
            )}
            aria-pressed={s.mode === m}
          >
            <div className="flex items-center gap-2">
              {m === 'manual' ? <Hand size={16} strokeWidth={1.5} className="text-ink-500" /> : <Bot size={16} strokeWidth={1.5} className="text-sage-600" />}
              <span className="text-sm font-medium text-ink-700">{m === 'manual' ? tt('rev.set.manual', 'Manual') : tt('rev.set.autopilot', 'Autopilot')}</span>
            </div>
            <p className="mt-2 text-[12.5px] text-ink-500 leading-snug">
              {m === 'manual'
                ? tt('rev.set.manualDesc', 'O RMS recomenda e explica; você aplica ou rejeita cada preço.')
                : tt('rev.set.autopilotDesc', 'O RMS aplica sozinho o que estiver dentro dos guarda-corpos abaixo; o resto espera por você.')}
            </p>
          </button>
        ))}
      </section>

      <section>
        <SectionHead title={tt('rev.set.strategy', 'Estratégia')} />
        <Segmented
          label={tt('rev.set.strategy', 'Estratégia')}
          value={s.strategy}
          onChange={(v) => !disabled && set('strategy', v)}
          options={[
            { value: 'conservadora', label: tt('rev.set.cons', 'Conservadora · 0,6×') },
            { value: 'moderada', label: tt('rev.set.mod', 'Moderada · 1×') },
            { value: 'arrojada', label: tt('rev.set.agg', 'Arrojada · 1,4×') },
          ]}
        />
        <div className="mt-5 grid grid-cols-2 md:grid-cols-4 gap-4">
          <Field label={tt('rev.set.target', 'Ocupação alvo (%)')}>
            <input type="number" min={30} max={100} className="cc-input font-mono" disabled={disabled} value={s.target_occupancy} onChange={(e) => set('target_occupancy', Number(e.target.value))} />
          </Field>
          <Field label={tt('rev.set.maxChange', 'Variação máx. (%)')}>
            <input type="number" min={1} max={60} className="cc-input font-mono" disabled={disabled} value={s.max_change_pct} onChange={(e) => set('max_change_pct', Number(e.target.value))} />
          </Field>
          <Field label={tt('rev.set.horizon', 'Horizonte (dias)')}>
            <input type="number" min={7} max={90} className="cc-input font-mono" disabled={disabled} value={s.horizon_days} onChange={(e) => set('horizon_days', Number(e.target.value))} />
          </Field>
          <Field label={tt('rev.set.rounding', 'Arredondar a R$')}>
            <select className="cc-input font-mono" disabled={disabled} value={s.rounding} onChange={(e) => set('rounding', Number(e.target.value) as 1 | 5 | 10)}>
              {[1, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
        </div>
      </section>

      <section>
        <SectionHead title={tt('rev.set.guards', 'Guarda-corpos do autopilot')} action={<ShieldCheck size={14} strokeWidth={1.5} className="text-sage-600" />} />
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <Field label={tt('rev.set.autoMax', 'Variação máx. (%)')}>
            <input type="number" min={1} max={30} className="cc-input font-mono" disabled={disabled} value={s.autopilot_max_change_pct} onChange={(e) => set('autopilot_max_change_pct', Number(e.target.value))} />
          </Field>
          <Field label={tt('rev.set.autoDays', 'Antecedência mín. (dias)')}>
            <input type="number" min={0} max={60} className="cc-input font-mono" disabled={disabled} value={s.autopilot_min_days_out} onChange={(e) => set('autopilot_min_days_out', Number(e.target.value))} />
          </Field>
          <Field label={tt('rev.set.autoConf', 'Confiança mín. (%)')}>
            <input type="number" min={0} max={100} className="cc-input font-mono" disabled={disabled} value={Math.round(s.autopilot_min_confidence * 100)} onChange={(e) => set('autopilot_min_confidence', Number(e.target.value) / 100)} />
          </Field>
          <Field label={tt('rev.set.autoPerRun', 'Mudanças por execução')}>
            <input type="number" min={1} max={500} className="cc-input font-mono" disabled={disabled} value={s.autopilot_max_per_run} onChange={(e) => set('autopilot_max_per_run', Number(e.target.value))} />
          </Field>
          <Field label={tt('rev.set.parityTol', 'Tolerância de paridade (%)')}>
            <input type="number" min={0} max={20} step={0.5} className="cc-input font-mono" disabled={disabled} value={s.parity_tolerance_pct} onChange={(e) => set('parity_tolerance_pct', Number(e.target.value))} />
          </Field>
        </div>
        <p className="mt-2 text-[11.5px] text-ink-400">
          {tt('rev.set.guardsHelp', 'Sempre valem: piso e teto por tipo, no máximo uma mudança automática por data e tipo a cada 20 horas e nenhuma variação acima de 50% sobre a tarifa vigente.')}
        </p>
      </section>

      <section>
        <SectionHead title={tt('rev.set.limits', 'Piso e teto por tipo de quarto')} />
        <div className="card-luxury overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-bone-200 text-left">
                <th className="px-4 py-3 cc-kicker">{tt('rev.roomType', 'Tipo')}</th>
                <th className="px-3 py-3 cc-kicker text-right">{tt('rev.set.default', 'Padrão')}</th>
                <th className="px-3 py-3 cc-kicker text-right">{tt('rev.set.floor', 'Piso')}</th>
                <th className="px-4 py-3 cc-kicker text-right">{tt('rev.set.ceiling', 'Teto')}</th>
              </tr>
            </thead>
            <tbody>
              {limits.map((l, i) => (
                <tr key={l.room_type_id} className="border-b border-bone-100 last:border-0">
                  <td className="px-4 py-2.5 text-ink-700">{l.room_type_name}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-400">{formatBRL(l.default_price)}</td>
                  <td className="px-3 py-1.5 text-right">
                    <input
                      type="number" min={1} className="cc-input !w-28 !py-1.5 text-right font-mono" disabled={disabled}
                      value={l.floor_price}
                      onChange={(e) => setLimits((prev) => prev.map((x, j) => (j === i ? { ...x, floor_price: Number(e.target.value) } : x)))}
                    />
                  </td>
                  <td className="px-4 py-1.5 text-right">
                    <input
                      type="number" min={1} className="cc-input !w-28 !py-1.5 text-right font-mono" disabled={disabled}
                      value={l.ceiling_price}
                      onChange={(e) => setLimits((prev) => prev.map((x, j) => (j === i ? { ...x, ceiling_price: Number(e.target.value) } : x)))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="mono-label">{s.updated_at ? `${tt('rev.set.updated', 'atualizado')} · ${formatDateTime(s.updated_at)}` : tt('rev.set.defaults', 'valores padrão')}</span>
        {canManage && (
          <button type="button" className="cc-btn-primary" onClick={save} disabled={saving}>
            <Save size={14} strokeWidth={1.5} /> {saving ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}
          </button>
        )}
      </div>
    </div>
  )
}
