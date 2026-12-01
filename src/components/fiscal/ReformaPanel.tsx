'use client'

/**
 * Reforma tributária (IBS/CBS) e padrão da NFS-e (municipal × Nacional).
 * Grava via fiscal_reforma_save (owner/manager); prévia e checklist via
 * fiscal_reforma_preview; totais do mês via fiscal_reforma_summary
 * (migration 125). Cálculo espelhado em src/lib/integrations/fiscal/reforma.ts.
 */
import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, CircleDashed, Landmark, Loader2, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { PHASE_LABEL, type IbsCbsResult } from '@/lib/integrations/fiscal/reforma'
import { fiscalErrorMessage, type FiscalSettings, type ReformaPreview, type ReformaSummary } from '@/lib/integrations/fiscal/types'
import { brl, ymd } from './format'

type Form = {
  nfse_standard: 'municipal' | 'nacional'
  nfse_nacional_since: string
  codigo_tributacao_nacional: string
  nbs_code: string
  ibscbs_enabled: boolean
  ibscbs_send: boolean
  ibscbs_simples_destacar: boolean
  ibscbs_cst: string
  ibscbs_cclasstrib: string
  ibscbs_reduction_pct: number
  ibscbs_ind_op: string
  ibscbs_cbs_rate: number
  ibscbs_ibs_uf_rate: number
  ibscbs_ibs_mun_rate: number
  ibscbs_deduct_iss: boolean
  ibscbs_deduct_pis_cofins: boolean
  nfce_ibscbs_cst: string
  nfce_ibscbs_cclasstrib: string
  nfce_ibscbs_reduction_pct: number
}

function fromSettings(s: FiscalSettings | null | undefined): Form {
  return {
    nfse_standard: s?.nfse_standard ?? 'municipal',
    nfse_nacional_since: s?.nfse_nacional_since ?? '',
    codigo_tributacao_nacional: s?.codigo_tributacao_nacional ?? '090101',
    nbs_code: s?.nbs_code ?? '',
    ibscbs_enabled: s?.ibscbs_enabled ?? true,
    ibscbs_send: s?.ibscbs_send ?? true,
    ibscbs_simples_destacar: s?.ibscbs_simples_destacar ?? false,
    ibscbs_cst: s?.ibscbs_cst ?? '200',
    ibscbs_cclasstrib: s?.ibscbs_cclasstrib ?? '200048',
    ibscbs_reduction_pct: Number(s?.ibscbs_reduction_pct ?? 40),
    ibscbs_ind_op: s?.ibscbs_ind_op ?? '',
    ibscbs_cbs_rate: Number(s?.ibscbs_cbs_rate ?? 0.9),
    ibscbs_ibs_uf_rate: Number(s?.ibscbs_ibs_uf_rate ?? 0.1),
    ibscbs_ibs_mun_rate: Number(s?.ibscbs_ibs_mun_rate ?? 0),
    ibscbs_deduct_iss: s?.ibscbs_deduct_iss ?? true,
    ibscbs_deduct_pis_cofins: s?.ibscbs_deduct_pis_cofins ?? false,
    nfce_ibscbs_cst: s?.nfce_ibscbs_cst ?? '200',
    nfce_ibscbs_cclasstrib: s?.nfce_ibscbs_cclasstrib ?? '200047',
    nfce_ibscbs_reduction_pct: Number(s?.nfce_ibscbs_reduction_pct ?? 40),
  }
}

function pct(n: number | undefined) {
  return `${String(Number((n ?? 0).toFixed(4))).replace('.', ',')}%`
}

function Field({ label, htmlFor, hint, className, children }: { label: string; htmlFor: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label className="cc-label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint ? <p className="text-[11px] leading-relaxed text-ink-400">{hint}</p> : null}
    </div>
  )
}

function CalcCard({ title, calc, extra }: { title: string; calc: IbsCbsResult | null | undefined; extra?: React.ReactNode }) {
  const { tt } = useTheme()
  if (!calc) return <div className="glass-subtle rounded-[14px] p-4 text-sm text-ink-400">{tt('fiscal.reforma.off', 'IBS/CBS desligado.')}</div>
  return (
    <div className="glass-subtle space-y-2 rounded-[14px] p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="mono-label">{title}</p>
        <span className="cc-badge-meta">{calc.informative ? tt('fiscal.reforma.informative', 'informativo') : tt('fiscal.reforma.highlighted', 'destacado')}</span>
      </div>
      {extra}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-ink-500">
        <dt>{tt('fiscal.reforma.base', 'Base')}</dt>
        <dd className="text-right font-mono text-ink-700">{brl(calc.base)}</dd>
        <dt>CBS {pct(calc.cbs.effective_rate)}</dt>
        <dd className="text-right font-mono text-ink-700">{brl(calc.cbs.amount)}</dd>
        <dt>IBS {pct(calc.ibs_uf.effective_rate + calc.ibs_mun.effective_rate)}</dt>
        <dd className="text-right font-mono text-ink-700">{brl(calc.ibs_amount)}</dd>
        <dt>CST · cClassTrib</dt>
        <dd className="text-right font-mono text-ink-700">{calc.cst} · {calc.cclasstrib}</dd>
      </dl>
      <p className="text-[11px] text-ink-400">
        {PHASE_LABEL[calc.phase]}
        {calc.collect ? '' : ` · ${tt('fiscal.reforma.noCollect', 'sem recolhimento')}`}
        {calc.reduction_pct ? ` · ${tt('fiscal.reforma.reduction', 'redução')} ${calc.reduction_pct}%` : ''}
      </p>
    </div>
  )
}

export function ReformaPanel({ propertyId, settings, canEdit, month, onSaved }: {
  propertyId: string
  settings: FiscalSettings | null
  canEdit: boolean
  month: Date
  onSaved?: () => void
}) {
  const { tt } = useTheme()
  const [form, setForm] = useState<Form>(() => fromSettings(settings))
  const [preview, setPreview] = useState<ReformaPreview | null>(null)
  const [summary, setSummary] = useState<ReformaSummary | null>(null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => setForm(fromSettings(settings)), [settings])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [p, s] = await Promise.all([
        supabase.rpc('fiscal_reforma_preview', { p_property_id: propertyId, p_amount: 1000 }),
        supabase.rpc('fiscal_reforma_summary', { p_property_id: propertyId, p_month: ymd(month) }),
      ])
      if (!p.error && p.data?.ok) setPreview(p.data as ReformaPreview)
      if (!s.error && s.data?.ok) setSummary(s.data as ReformaSummary)
    } finally {
      setLoading(false)
    }
  }, [propertyId, month])

  useEffect(() => {
    void load()
  }, [load])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const disabled = !canEdit || saving

  const save = async () => {
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('fiscal_reforma_save', { p_property_id: propertyId, p_settings: form })
      if (error || !data?.ok) {
        toast.error(fiscalErrorMessage(data ?? { error: error?.message }, tt('fiscal.reforma.saveError', 'Não foi possível salvar. Tente de novo em um momento.')))
        return
      }
      setPreview(data as ReformaPreview)
      toast.success(tt('fiscal.reforma.saved', 'Reforma tributária salva.'))
      onSaved?.()
    } finally {
      setSaving(false)
    }
  }

  const rows = summary?.rows ?? []

  return (
    <section className="card-luxury space-y-5 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="kicker mb-1">{tt('fiscal.reforma.kicker', 'Reforma tributária')}</p>
          <h3 className="font-display text-lg leading-tight text-ink-700">{tt('fiscal.reforma.title', 'NFS-e Nacional e IBS/CBS')}</h3>
          <p className="mt-1 max-w-2xl text-xs text-ink-400">
            {tt('fiscal.reforma.subtitle', '2026 é fase de teste: CBS 0,9% e IBS 0,1%, sem recolhimento para quem cumpre as obrigações. Hotelaria e restaurantes têm redução de 40%. Confirme códigos com o contador antes de produção.')}
          </p>
        </div>
        <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs', preview?.ready_nacional ? 'bg-status-ready-soft text-status-ready-text' : 'glass-subtle text-ink-500')}>
          <Landmark size={13} strokeWidth={1.5} />
          {preview?.ready_nacional ? tt('fiscal.reforma.ready', 'Pronto para o padrão nacional') : tt('fiscal.reforma.notReady', 'Faltam dados do padrão nacional')}
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-6">
        <Field label={tt('fiscal.reforma.standard', 'Padrão da NFS-e no município')} htmlFor="rf-std" className="md:col-span-2"
          hint={tt('fiscal.reforma.standardHint', 'Nacional = emissão pela Sefin Nacional (DPS). Municipal = sistema da prefeitura.')}>
          <select id="rf-std" className="input" disabled={disabled} value={form.nfse_standard} onChange={(e) => set('nfse_standard', e.target.value as Form['nfse_standard'])}>
            <option value="municipal">{tt('fiscal.reforma.municipal', 'Municipal (prefeitura)')}</option>
            <option value="nacional">{tt('fiscal.reforma.nacional', 'Nacional (Sefin/ADN)')}</option>
          </select>
        </Field>
        <Field label={tt('fiscal.reforma.since', 'Aderiu em')} htmlFor="rf-since" className="md:col-span-1">
          <input id="rf-since" type="date" className="input" disabled={disabled} value={form.nfse_nacional_since} onChange={(e) => set('nfse_nacional_since', e.target.value)} />
        </Field>
        <Field label={tt('fiscal.reforma.ctribnac', 'Código de tributação nacional')} htmlFor="rf-ctn" className="md:col-span-1"
          hint={tt('fiscal.reforma.ctribnacHint', 'Hospedagem: 090101.')}>
          <input id="rf-ctn" className="input font-mono" inputMode="numeric" disabled={disabled} value={form.codigo_tributacao_nacional} onChange={(e) => set('codigo_tributacao_nacional', e.target.value)} />
        </Field>
        <Field label="NBS" htmlFor="rf-nbs" className="md:col-span-2" hint={tt('fiscal.reforma.nbsHint', '9 dígitos. Confirme o código de hospedagem com o contador.')}>
          <input id="rf-nbs" className="input font-mono" disabled={disabled} value={form.nbs_code} placeholder="1.0301.11.00" onChange={(e) => set('nbs_code', e.target.value)} />
        </Field>

        <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-2">
          <input type="checkbox" disabled={disabled} checked={form.ibscbs_enabled} onChange={(e) => set('ibscbs_enabled', e.target.checked)} />
          {tt('fiscal.reforma.enabled', 'Calcular IBS/CBS nas notas')}
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-2">
          <input type="checkbox" disabled={disabled} checked={form.ibscbs_send} onChange={(e) => set('ibscbs_send', e.target.checked)} />
          {tt('fiscal.reforma.send', 'Enviar CST e cClassTrib ao emissor')}
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-2">
          <input type="checkbox" disabled={disabled} checked={form.ibscbs_simples_destacar} onChange={(e) => set('ibscbs_simples_destacar', e.target.checked)} />
          {tt('fiscal.reforma.simples', 'Simples Nacional: destacar mesmo assim (opcional em 2026)')}
        </label>

        <Field label={tt('fiscal.reforma.cstNfse', 'Hospedagem · CST')} htmlFor="rf-cst" className="md:col-span-1">
          <input id="rf-cst" className="input font-mono" disabled={disabled} value={form.ibscbs_cst} onChange={(e) => set('ibscbs_cst', e.target.value)} />
        </Field>
        <Field label="cClassTrib" htmlFor="rf-cct" className="md:col-span-1">
          <input id="rf-cct" className="input font-mono" disabled={disabled} value={form.ibscbs_cclasstrib} onChange={(e) => set('ibscbs_cclasstrib', e.target.value)} />
        </Field>
        <Field label={tt('fiscal.reforma.reductionPct', 'Redução (%)')} htmlFor="rf-red" className="md:col-span-1">
          <input id="rf-red" type="number" min={0} max={100} step="1" className="input" disabled={disabled} value={form.ibscbs_reduction_pct} onChange={(e) => set('ibscbs_reduction_pct', Number(e.target.value) || 0)} />
        </Field>
        <Field label={tt('fiscal.reforma.indOp', 'Indicador de operação (cIndOp)')} htmlFor="rf-ind" className="md:col-span-3"
          hint={tt('fiscal.reforma.indOpHint', 'Tabela oficial da NFS-e Nacional. Obrigatório para enviar o grupo IBS/CBS.')}>
          <input id="rf-ind" className="input font-mono" disabled={disabled} value={form.ibscbs_ind_op} onChange={(e) => set('ibscbs_ind_op', e.target.value)} />
        </Field>

        <Field label={tt('fiscal.reforma.cstNfce', 'A&B (NFC-e) · CST')} htmlFor="rf-ncst" className="md:col-span-1">
          <input id="rf-ncst" className="input font-mono" disabled={disabled} value={form.nfce_ibscbs_cst} onChange={(e) => set('nfce_ibscbs_cst', e.target.value)} />
        </Field>
        <Field label="cClassTrib" htmlFor="rf-ncct" className="md:col-span-1">
          <input id="rf-ncct" className="input font-mono" disabled={disabled} value={form.nfce_ibscbs_cclasstrib} onChange={(e) => set('nfce_ibscbs_cclasstrib', e.target.value)} />
        </Field>
        <Field label={tt('fiscal.reforma.reductionPct', 'Redução (%)')} htmlFor="rf-nred" className="md:col-span-1">
          <input id="rf-nred" type="number" min={0} max={100} step="1" className="input" disabled={disabled} value={form.nfce_ibscbs_reduction_pct} onChange={(e) => set('nfce_ibscbs_reduction_pct', Number(e.target.value) || 0)} />
        </Field>
        <Field label={tt('fiscal.reforma.cbsRate', 'CBS (%)')} htmlFor="rf-cbs" className="md:col-span-1">
          <input id="rf-cbs" type="number" min={0} max={30} step="0.01" className="input" disabled={disabled} value={form.ibscbs_cbs_rate} onChange={(e) => set('ibscbs_cbs_rate', Number(e.target.value) || 0)} />
        </Field>
        <Field label={tt('fiscal.reforma.ibsUf', 'IBS estadual (%)')} htmlFor="rf-ibsuf" className="md:col-span-1">
          <input id="rf-ibsuf" type="number" min={0} max={30} step="0.01" className="input" disabled={disabled} value={form.ibscbs_ibs_uf_rate} onChange={(e) => set('ibscbs_ibs_uf_rate', Number(e.target.value) || 0)} />
        </Field>
        <Field label={tt('fiscal.reforma.ibsMun', 'IBS municipal (%)')} htmlFor="rf-ibsmun" className="md:col-span-1">
          <input id="rf-ibsmun" type="number" min={0} max={30} step="0.01" className="input" disabled={disabled} value={form.ibscbs_ibs_mun_rate} onChange={(e) => set('ibscbs_ibs_mun_rate', Number(e.target.value) || 0)} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-3">
          <input type="checkbox" disabled={disabled} checked={form.ibscbs_deduct_iss} onChange={(e) => set('ibscbs_deduct_iss', e.target.checked)} />
          {tt('fiscal.reforma.deductIss', 'Tirar o ISS da base do IBS/CBS')}
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-3">
          <input type="checkbox" disabled={disabled} checked={form.ibscbs_deduct_pis_cofins} onChange={(e) => set('ibscbs_deduct_pis_cofins', e.target.checked)} />
          {tt('fiscal.reforma.deductPisCofins', 'Tirar PIS/COFINS da base (regime normal)')}
        </label>
      </div>

      {canEdit ? (
        <div className="flex justify-end">
          <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={save} disabled={saving}>
            {saving ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Save size={13} strokeWidth={1.5} />}
            {tt('fiscal.reforma.save', 'Salvar reforma')}
          </button>
        </div>
      ) : null}

      {loading && !preview ? (
        <div className="h-28 rounded-[14px] skeleton-shimmer" />
      ) : preview?.configured ? (
        <div className="grid gap-3 lg:grid-cols-3">
          <CalcCard
            title={tt('fiscal.reforma.previewNfse', 'Prévia · NFS-e de R$ 1.000')}
            calc={preview.nfse?.ibs_cbs}
            extra={<p className="text-xs text-ink-500">ISS {pct(preview.nfse?.iss.rate)} · {brl(preview.nfse?.iss.amount)}</p>}
          />
          <CalcCard title={tt('fiscal.reforma.previewNfce', 'Prévia · NFC-e de R$ 1.000')} calc={preview.nfce?.ibs_cbs} />
          <div className="glass-subtle space-y-2 rounded-[14px] p-4">
            <p className="mono-label">{tt('fiscal.reforma.checklist', 'Padrão nacional')}</p>
            <ul className="space-y-1.5">
              {(preview.checklist ?? []).map((c) => (
                <li key={c.key} className="flex items-center gap-2 text-xs text-ink-600">
                  {c.ok ? <CheckCircle2 size={14} strokeWidth={1.5} className="text-sage-500" /> : <CircleDashed size={14} strokeWidth={1.5} className="text-clay-500" />}
                  {c.label}
                  {c.optional ? <span className="text-ink-300">· {tt('fiscal.reforma.optional', 'opcional')}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink-400">{tt('fiscal.reforma.needSettings', 'Salve a configuração tributária acima para ver a prévia.')}</p>
      )}

      <div>
        <p className="mono-label mb-2">{tt('fiscal.reforma.monthTotals', 'IBS/CBS nas notas do mês')}</p>
        {rows.length ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {rows.map((r) => (
              <div key={r.doc_type} className="glass-subtle flex items-center justify-between rounded-[14px] px-4 py-3 text-sm">
                <span className="text-ink-600">{r.doc_type === 'nfse' ? 'NFS-e' : 'NFC-e'} · {r.count}</span>
                <span className="font-mono text-xs text-ink-700">CBS {brl(r.cbs)} · IBS {brl(r.ibs)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-ink-400">{tt('fiscal.reforma.noRows', 'Nenhuma nota com IBS/CBS calculado neste mês.')}</p>
        )}
      </div>
    </section>
  )
}
