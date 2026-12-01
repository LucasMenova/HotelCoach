'use client'

/**
 * Configuração tributária do hotel (property_fiscal_settings) + conexão FNRH.
 * Grava via fiscal_settings_save / fnrh_settings_save (SECURITY DEFINER,
 * owner/manager). Segredos FNRH só vão ao servidor e nunca voltam.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ExternalLink, KeyRound, Loader2, RefreshCw, Save, ShieldCheck, Unplug, Zap } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { BR_STATES, isValidCnpj, isValidCpf, onlyDigits } from '@/lib/integrations/fiscal/fnrh-domains'
import {
  PROVIDER_LABEL,
  TAX_REGIME_LABEL,
  fiscalErrorMessage,
  type FiscalSettings,
  type FiscalSettingsResponse,
} from '@/lib/integrations/fiscal/types'
import { lookupCep } from './cep'

const FEE_KINDS: { id: string; label: string }[] = [
  { id: 'room', label: 'Diárias' },
  { id: 'extra', label: 'Extras' },
  { id: 'service', label: 'Serviços' },
  { id: 'laundry', label: 'Lavanderia' },
  { id: 'minibar', label: 'Frigobar' },
  { id: 'food_beverage', label: 'A&B lançado no folio' },
]

const DEFAULTS: FiscalSettings = {
  property_id: '',
  legal_name: null,
  trade_name: null,
  cnpj: null,
  inscricao_municipal: null,
  inscricao_estadual: null,
  municipio_ibge: null,
  uf: null,
  address: {},
  tax_regime: 'simples_nacional',
  regime_especial_tributacao: null,
  simples_effective_rate: 0,
  pis_rate: 0.65,
  cofins_rate: 3,
  iss_rate: 5,
  iss_mode: 'included',
  iss_retained_pj: false,
  service_list_item: '09.01',
  municipal_tax_code: null,
  cnae: '5510801',
  nbs_code: null,
  nfse_series: '1',
  fb_document: 'nfce',
  service_fee_enabled: false,
  service_fee_rate: 10,
  service_fee_kinds: ['room', 'extra', 'service', 'laundry', 'minibar'],
  service_fee_in_nfse: false,
  tourism_tax_mode: 'none',
  tourism_tax_amount: 0,
  tourism_tax_label: 'Taxa de turismo',
  tourism_tax_children: false,
  apply_mode: 'on_close',
  nfce_enabled: true,
  nfce_series: '1',
  nfce_cfop: '5102',
  nfce_icms_cst: '102',
  nfce_icms_rate: 0,
  nfce_ncm_map: {},
  nfce_include_service_charge: false,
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

function Section({ kicker, title, children, aside }: { kicker: string; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="card-luxury space-y-4 p-5 md:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="kicker mb-1">{kicker}</p>
          <h3 className="font-display text-lg leading-tight text-ink-700">{title}</h3>
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function FiscalSettingsPanel({
  propertyId,
  data,
  canEdit,
  onSaved,
}: {
  propertyId: string
  data: FiscalSettingsResponse | null
  canEdit: boolean
  onSaved: (next: FiscalSettingsResponse) => void
}) {
  const { tt } = useTheme()
  const [s, setS] = useState<FiscalSettings>(DEFAULTS)
  const [saving, setSaving] = useState(false)
  const [recalc, setRecalc] = useState(false)
  const [fnrh, setFnrh] = useState({ mode: 'sandbox' as 'sandbox' | 'live', cpf: '', usuario: '', senha: '', auto: false })
  const [fnrhBusy, setFnrhBusy] = useState<'save' | 'test' | 'disconnect' | null>(null)

  useEffect(() => {
    if (!data) return
    const hotel = data.hotel ?? {}
    setS({
      ...DEFAULTS,
      ...(data.settings ?? {}),
      property_id: propertyId,
      legal_name: data.settings?.legal_name ?? hotel.legal_name ?? null,
      trade_name: data.settings?.trade_name ?? hotel.trade_name ?? data.property_name ?? null,
      cnpj: data.settings?.cnpj ?? hotel.cnpj ?? null,
      municipio_ibge: data.settings?.municipio_ibge ?? hotel.municipio_ibge ?? null,
      address: data.settings?.address ?? {},
      nfce_ncm_map: data.settings?.nfce_ncm_map ?? {},
    })
    setFnrh({
      mode: data.fnrh?.mode ?? 'sandbox',
      cpf: data.fnrh?.cpf_solicitante ?? '',
      usuario: '',
      senha: '',
      auto: data.fnrh?.auto_send_on_checkin ?? false,
    })
  }, [data, propertyId])

  const set = <K extends keyof FiscalSettings>(k: K, v: FiscalSettings[K]) => setS((p) => ({ ...p, [k]: v }))
  const setAddr = (k: keyof FiscalSettings['address'], v: string) => setS((p) => ({ ...p, address: { ...p.address, [k]: v } }))
  const numOr = (v: string, fallback = 0) => (v === '' ? fallback : Number(v.replace(',', '.')))

  const save = async () => {
    if (s.cnpj && !isValidCnpj(s.cnpj)) {
      toast.error(tt('fiscal.settings.invalidCnpj', 'CNPJ inválido.'))
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, unknown> = { ...s }
      delete payload.property_id
      payload.cnpj = s.cnpj ? onlyDigits(s.cnpj) : null
      const { data: res, error } = await supabase.rpc('fiscal_settings_save', { p_property_id: propertyId, p_settings: payload })
      if (error || !res?.ok) {
        toast.error(fiscalErrorMessage(res ?? null, tt('fiscal.settings.saveError', 'Não foi possível salvar. Tente de novo em um momento.')))
        return
      }
      toast.success(tt('fiscal.settings.saved', 'Configuração salva.'))
      onSaved(res as FiscalSettingsResponse)
    } finally {
      setSaving(false)
    }
  }

  const recalcOpen = async () => {
    setRecalc(true)
    try {
      const { data: res, error } = await supabase.rpc('fiscal_recalc_open_folios', { p_property_id: propertyId })
      if (error || !res?.ok) toast.error(tt('fiscal.settings.recalcError', 'Não foi possível recalcular.'))
      else toast.success(`${res.folios} ${tt('fiscal.settings.recalcDone', 'folios abertos recalculados.')}`)
    } finally {
      setRecalc(false)
    }
  }

  const saveFnrh = async () => {
    if (fnrh.cpf && !isValidCpf(fnrh.cpf)) {
      toast.error(tt('fiscal.settings.invalidCpf', 'CPF do solicitante inválido.'))
      return
    }
    setFnrhBusy('save')
    try {
      const { data: res, error } = await supabase.rpc('fnrh_settings_save', {
        p_property_id: propertyId,
        p_mode: fnrh.mode,
        p_cpf_solicitante: fnrh.cpf || null,
        p_auto_send: fnrh.auto,
        p_secrets: { usuario: fnrh.usuario, senha: fnrh.senha },
      })
      if (error || !res?.ok) {
        toast.error(fiscalErrorMessage(res ?? null, tt('fiscal.settings.saveError', 'Não foi possível salvar. Tente de novo em um momento.')))
        return
      }
      toast.success(tt('fiscal.settings.fnrhSaved', 'Conexão FNRH salva.'))
      onSaved(res as FiscalSettingsResponse)
      if (fnrh.usuario || fnrh.senha || res.fnrh?.has_credentials) void testFnrh()
    } finally {
      setFnrhBusy(null)
    }
  }

  const testFnrh = async () => {
    setFnrhBusy('test')
    try {
      const res = await fetch('/api/fiscal/fnrh/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId }),
      })
      const json = await res.json().catch(() => ({}))
      if (json.ok) toast.success(json.message)
      else toast.error(json.message ?? tt('fiscal.settings.fnrhTestError', 'Falha ao testar a FNRH.'))
      const { data: fresh } = await supabase.rpc('fiscal_settings_get', { p_property_id: propertyId })
      if (fresh?.ok) onSaved(fresh as FiscalSettingsResponse)
    } finally {
      setFnrhBusy(null)
    }
  }

  const disconnectFnrh = async () => {
    setFnrhBusy('disconnect')
    try {
      const { error } = await supabase.rpc('fnrh_settings_disconnect', { p_property_id: propertyId })
      if (error) toast.error(tt('fiscal.settings.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
      else toast.success(tt('fiscal.settings.fnrhDisconnected', 'FNRH desconectada.'))
      const { data: fresh } = await supabase.rpc('fiscal_settings_get', { p_property_id: propertyId })
      if (fresh?.ok) onSaved(fresh as FiscalSettingsResponse)
    } finally {
      setFnrhBusy(null)
    }
  }

  const simples = s.tax_regime === 'simples_nacional' || s.tax_regime === 'mei'
  const integ = data?.integration
  const disabled = !canEdit

  return (
    <div className="space-y-5">
      {!canEdit ? (
        <p className="glass-subtle rounded-[14px] px-4 py-3 text-xs text-ink-500">
          {tt('fiscal.settings.readOnly', 'Somente gerente ou proprietário altera a configuração fiscal.')}
        </p>
      ) : null}

      <Section
        kicker={tt('fiscal.settings.issuerKicker', 'Emissor conectado')}
        title={integ ? PROVIDER_LABEL[integ.provider] ?? integ.provider : tt('fiscal.settings.noIssuer', 'Nenhum emissor')}
        aside={
          <Link href="/manager/integrations" className="cc-btn-secondary !py-2 !text-xs">
            {tt('fiscal.settings.manage', 'Gerenciar')} <ExternalLink size={12} strokeWidth={1.5} />
          </Link>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
          <ShieldCheck size={15} strokeWidth={1.5} className={integ?.has_credentials ? 'text-sage-500' : 'text-ink-300'} />
          {integ?.has_credentials
            ? `${tt('fiscal.settings.credentialsOk', 'Credenciais salvas no servidor')} · ${integ.mode === 'live' ? tt('fiscal.settings.live', 'produção') : tt('fiscal.settings.sandbox', 'homologação')} · ${integ.status}`
            : tt('fiscal.settings.credentialsMissing', 'Sem token: notas saem em modo demonstração.')}
          {integ?.last_error ? <span className="text-status-alert-text">· {integ.last_error}</span> : null}
        </div>
        <p className="text-[11px] leading-relaxed text-ink-400">
          {tt(
            'fiscal.settings.webhookHint',
            'Webhook de retorno: cadastre no emissor a URL /api/fiscal/webhook/focus_nfe ou /api/fiscal/webhook/plugnotas deste domínio.',
          )}
        </p>
      </Section>

      <Section kicker={tt('fiscal.settings.companyKicker', 'Prestador')} title={tt('fiscal.settings.companyTitle', 'Dados do emitente')}>
        <div className="grid gap-3 md:grid-cols-6">
          <Field label={tt('fiscal.settings.legalName', 'Razão social')} htmlFor="fs-legal" className="md:col-span-3">
            <input id="fs-legal" className="input" disabled={disabled} value={s.legal_name ?? ''} onChange={(e) => set('legal_name', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.tradeName', 'Nome fantasia')} htmlFor="fs-trade" className="md:col-span-3">
            <input id="fs-trade" className="input" disabled={disabled} value={s.trade_name ?? ''} onChange={(e) => set('trade_name', e.target.value)} />
          </Field>
          <Field label="CNPJ" htmlFor="fs-cnpj" className="md:col-span-2">
            <input id="fs-cnpj" className="input font-mono" disabled={disabled} value={s.cnpj ?? ''} onChange={(e) => set('cnpj', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.im', 'Inscrição municipal')} htmlFor="fs-im" className="md:col-span-2">
            <input id="fs-im" className="input font-mono" disabled={disabled} value={s.inscricao_municipal ?? ''} onChange={(e) => set('inscricao_municipal', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.ie', 'Inscrição estadual (NFC-e)')} htmlFor="fs-ie" className="md:col-span-2">
            <input id="fs-ie" className="input font-mono" disabled={disabled} value={s.inscricao_estadual ?? ''} onChange={(e) => set('inscricao_estadual', e.target.value)} />
          </Field>
          <Field label="CEP" htmlFor="fs-cep" className="md:col-span-2">
            <input
              id="fs-cep"
              className="input font-mono"
              disabled={disabled}
              value={s.address.cep ?? ''}
              onChange={(e) => setAddr('cep', e.target.value)}
              onBlur={async () => {
                const r = await lookupCep(s.address.cep ?? '')
                if (!r) return
                setS((p) => ({
                  ...p,
                  uf: r.uf,
                  municipio_ibge: r.ibge || p.municipio_ibge,
                  address: { ...p.address, logradouro: p.address.logradouro || r.logradouro, bairro: p.address.bairro || r.bairro },
                }))
              }}
            />
          </Field>
          <Field label={tt('fiscal.settings.street', 'Logradouro')} htmlFor="fs-street" className="md:col-span-3">
            <input id="fs-street" className="input" disabled={disabled} value={s.address.logradouro ?? ''} onChange={(e) => setAddr('logradouro', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.number', 'Número')} htmlFor="fs-num" className="md:col-span-1">
            <input id="fs-num" className="input" disabled={disabled} value={s.address.numero ?? ''} onChange={(e) => setAddr('numero', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.district', 'Bairro')} htmlFor="fs-bairro" className="md:col-span-2">
            <input id="fs-bairro" className="input" disabled={disabled} value={s.address.bairro ?? ''} onChange={(e) => setAddr('bairro', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.ibge', 'Município (IBGE)')} htmlFor="fs-ibge" className="md:col-span-2">
            <input id="fs-ibge" className="input font-mono" disabled={disabled} value={s.municipio_ibge ?? ''} onChange={(e) => set('municipio_ibge', onlyDigits(e.target.value).slice(0, 7))} />
          </Field>
          <Field label="UF" htmlFor="fs-uf" className="md:col-span-2">
            <select id="fs-uf" className="input" disabled={disabled} value={s.uf ?? ''} onChange={(e) => set('uf', e.target.value || null)}>
              <option value="">—</option>
              {BR_STATES.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </Field>
        </div>
      </Section>

      <Section kicker={tt('fiscal.settings.taxKicker', 'Tributação')} title={tt('fiscal.settings.taxTitle', 'Regime e ISS')}>
        <div className="grid gap-3 md:grid-cols-6">
          <Field label={tt('fiscal.settings.regime', 'Regime tributário')} htmlFor="fs-regime" className="md:col-span-2">
            <select id="fs-regime" className="input" disabled={disabled} value={s.tax_regime} onChange={(e) => set('tax_regime', e.target.value as FiscalSettings['tax_regime'])}>
              {Object.entries(TAX_REGIME_LABEL).map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </Field>
          {simples ? (
            <Field label={tt('fiscal.settings.simplesRate', 'Alíquota efetiva do DAS (%)')} htmlFor="fs-das" className="md:col-span-2"
              hint={tt('fiscal.settings.simplesHint', 'Usada só na estimativa de tributos do painel.')}>
              <input id="fs-das" type="number" step="0.01" className="input" disabled={disabled} value={s.simples_effective_rate}
                onChange={(e) => set('simples_effective_rate', numOr(e.target.value))} />
            </Field>
          ) : (
            <>
              <Field label="PIS (%)" htmlFor="fs-pis" className="md:col-span-1">
                <input id="fs-pis" type="number" step="0.01" className="input" disabled={disabled} value={s.pis_rate} onChange={(e) => set('pis_rate', numOr(e.target.value))} />
              </Field>
              <Field label="COFINS (%)" htmlFor="fs-cofins" className="md:col-span-1">
                <input id="fs-cofins" type="number" step="0.01" className="input" disabled={disabled} value={s.cofins_rate} onChange={(e) => set('cofins_rate', numOr(e.target.value))} />
              </Field>
            </>
          )}
          <Field label={tt('fiscal.settings.regimeEspecial', 'Regime especial (NFS-e)')} htmlFor="fs-re" className="md:col-span-2">
            <select id="fs-re" className="input" disabled={disabled} value={s.regime_especial_tributacao ?? ''} onChange={(e) => set('regime_especial_tributacao', e.target.value || null)}>
              <option value="">{tt('fiscal.settings.none', 'Nenhum')}</option>
              <option value="1">1 · Microempresa municipal</option>
              <option value="2">2 · Estimativa</option>
              <option value="3">3 · Sociedade de profissionais</option>
              <option value="4">4 · Cooperativa</option>
              <option value="5">5 · MEI</option>
              <option value="6">6 · ME/EPP</option>
            </select>
          </Field>
          <Field label={tt('fiscal.settings.issRate', 'Alíquota ISS (%)')} htmlFor="fs-iss" className="md:col-span-1">
            <input id="fs-iss" type="number" step="0.01" min={0} max={5} className="input" disabled={disabled} value={s.iss_rate} onChange={(e) => set('iss_rate', numOr(e.target.value, 5))} />
          </Field>
          <Field label={tt('fiscal.settings.issMode', 'ISS na conta')} htmlFor="fs-issmode" className="md:col-span-2">
            <select id="fs-issmode" className="input" disabled={disabled} value={s.iss_mode} onChange={(e) => set('iss_mode', e.target.value as FiscalSettings['iss_mode'])}>
              <option value="included">{tt('fiscal.settings.issIncluded', 'Incluso na diária')}</option>
              <option value="added">{tt('fiscal.settings.issAdded', 'Acrescido ao folio')}</option>
            </select>
          </Field>
          <Field label={tt('fiscal.settings.lc116', 'Item LC 116')} htmlFor="fs-lc" className="md:col-span-1" hint="09.01 · hospedagem">
            <input id="fs-lc" className="input font-mono" disabled={disabled} value={s.service_list_item} onChange={(e) => set('service_list_item', e.target.value)} />
          </Field>
          <Field label="CNAE" htmlFor="fs-cnae" className="md:col-span-1" hint="5510-8/01 · hotéis">
            <input id="fs-cnae" className="input font-mono" disabled={disabled} value={s.cnae ?? ''} onChange={(e) => set('cnae', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.municipalCode', 'Código tributário municipal')} htmlFor="fs-ctm" className="md:col-span-2"
            hint={tt('fiscal.settings.municipalCodeHint', 'Exigido por algumas prefeituras.')}>
            <input id="fs-ctm" className="input font-mono" disabled={disabled} value={s.municipal_tax_code ?? ''} onChange={(e) => set('municipal_tax_code', e.target.value || null)} />
          </Field>
          <Field label={tt('fiscal.settings.rpsSeries', 'Série RPS')} htmlFor="fs-rps" className="md:col-span-1">
            <input id="fs-rps" className="input font-mono" disabled={disabled} value={s.nfse_series} onChange={(e) => set('nfse_series', e.target.value)} />
          </Field>
          <Field label={tt('fiscal.settings.fbDocument', 'Consumo de A&B no folio')} htmlFor="fs-fbdoc" className="md:col-span-2">
            <select id="fs-fbdoc" className="input" disabled={disabled} value={s.fb_document} onChange={(e) => set('fb_document', e.target.value as FiscalSettings['fb_document'])}>
              <option value="nfce">{tt('fiscal.settings.fbNfce', 'NFC-e (fora da NFS-e)')}</option>
              <option value="nfse">{tt('fiscal.settings.fbNfse', 'Junto na NFS-e')}</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-3">
            <input type="checkbox" disabled={disabled} checked={s.iss_retained_pj} onChange={(e) => set('iss_retained_pj', e.target.checked)} />
            {tt('fiscal.settings.issRetainedPj', 'Tomador PJ retém ISS por padrão')}
          </label>
        </div>
      </Section>

      <Section kicker={tt('fiscal.settings.folioKicker', 'Folio')} title={tt('fiscal.settings.folioTitle', 'Taxa de serviço e taxa de turismo')}
        aside={
          canEdit ? (
            <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={recalcOpen} disabled={recalc}>
              {recalc ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={13} strokeWidth={1.5} />}
              {tt('fiscal.settings.recalc', 'Recalcular folios abertos')}
            </button>
          ) : null
        }
      >
        <div className="grid gap-3 md:grid-cols-6">
          <Field label={tt('fiscal.settings.applyMode', 'Quando aplicar')} htmlFor="fs-apply" className="md:col-span-3">
            <select id="fs-apply" className="input" disabled={disabled} value={s.apply_mode} onChange={(e) => set('apply_mode', e.target.value as FiscalSettings['apply_mode'])}>
              <option value="on_post">{tt('fiscal.settings.onPost', 'A cada lançamento (recomendado)')}</option>
              <option value="on_close">{tt('fiscal.settings.onClose', 'No fechamento do folio')}</option>
              <option value="manual">{tt('fiscal.settings.manual', 'Manual')}</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-600 md:col-span-3">
            <input type="checkbox" disabled={disabled} checked={s.service_fee_enabled} onChange={(e) => set('service_fee_enabled', e.target.checked)} />
            {tt('fiscal.settings.feeEnabled', 'Cobrar taxa de serviço (opcional ao hóspede)')}
          </label>
          {s.service_fee_enabled ? (
            <>
              <Field label={tt('fiscal.settings.feeRate', 'Taxa de serviço (%)')} htmlFor="fs-fee" className="md:col-span-1">
                <input id="fs-fee" type="number" step="0.5" min={0} max={20} className="input" disabled={disabled} value={s.service_fee_rate} onChange={(e) => set('service_fee_rate', numOr(e.target.value, 10))} />
              </Field>
              <fieldset className="md:col-span-5">
                <legend className="cc-label mb-1.5">{tt('fiscal.settings.feeBase', 'Incide sobre')}</legend>
                <div className="flex flex-wrap gap-2">
                  {FEE_KINDS.map((k) => {
                    const on = s.service_fee_kinds.includes(k.id)
                    return (
                      <button
                        key={k.id}
                        type="button"
                        disabled={disabled}
                        aria-pressed={on}
                        onClick={() => set('service_fee_kinds', on ? s.service_fee_kinds.filter((x) => x !== k.id) : [...s.service_fee_kinds, k.id])}
                        className={cn('rounded-full px-3 py-1.5 text-xs transition duration-domus-fast ease-domus', on ? 'mh-nav-pill text-ink-700' : 'glass-subtle text-ink-400')}
                      >
                        {tt(`fiscal.kind.${k.id}`, k.label)}
                      </button>
                    )
                  })}
                </div>
              </fieldset>
              <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-6">
                <input type="checkbox" disabled={disabled} checked={s.service_fee_in_nfse} onChange={(e) => set('service_fee_in_nfse', e.target.checked)} />
                {tt('fiscal.settings.feeInNfse', 'Incluir taxa de serviço na base da NFS-e')}
              </label>
            </>
          ) : null}
          <Field label={tt('fiscal.settings.tourismMode', 'Taxa de turismo')} htmlFor="fs-tt" className="md:col-span-2">
            <select id="fs-tt" className="input" disabled={disabled} value={s.tourism_tax_mode} onChange={(e) => set('tourism_tax_mode', e.target.value as FiscalSettings['tourism_tax_mode'])}>
              <option value="none">{tt('fiscal.settings.ttNone', 'Não cobrar')}</option>
              <option value="per_guest_night">{tt('fiscal.settings.ttGuest', 'Por hóspede por diária')}</option>
              <option value="per_room_night">{tt('fiscal.settings.ttRoom', 'Por quarto por diária')}</option>
              <option value="percent">{tt('fiscal.settings.ttPercent', 'Percentual das diárias')}</option>
            </select>
          </Field>
          {s.tourism_tax_mode !== 'none' ? (
            <>
              <Field label={s.tourism_tax_mode === 'percent' ? tt('fiscal.settings.ttPct', 'Percentual (%)') : tt('fiscal.settings.ttValue', 'Valor (R$)')} htmlFor="fs-ttv" className="md:col-span-1">
                <input id="fs-ttv" type="number" step="0.01" min={0} className="input" disabled={disabled} value={s.tourism_tax_amount} onChange={(e) => set('tourism_tax_amount', numOr(e.target.value))} />
              </Field>
              <Field label={tt('fiscal.settings.ttLabel', 'Nome no folio')} htmlFor="fs-ttl" className="md:col-span-2">
                <input id="fs-ttl" className="input" disabled={disabled} value={s.tourism_tax_label} onChange={(e) => set('tourism_tax_label', e.target.value)} />
              </Field>
              {s.tourism_tax_mode === 'per_guest_night' ? (
                <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-600 md:col-span-1">
                  <input type="checkbox" disabled={disabled} checked={s.tourism_tax_children} onChange={(e) => set('tourism_tax_children', e.target.checked)} />
                  {tt('fiscal.settings.ttChildren', 'Crianças pagam')}
                </label>
              ) : null}
            </>
          ) : null}
        </div>
      </Section>

      <Section kicker="NFC-e" title={tt('fiscal.settings.nfceTitle', 'Restaurante e bar')}>
        <div className="grid gap-3 md:grid-cols-6">
          <label className="flex items-center gap-2 text-sm text-ink-600 md:col-span-6">
            <input type="checkbox" disabled={disabled} checked={s.nfce_enabled} onChange={(e) => set('nfce_enabled', e.target.checked)} />
            {tt('fiscal.settings.nfceEnabled', 'Emitir NFC-e das comandas')}
          </label>
          <Field label={tt('fiscal.settings.nfceSeries', 'Série')} htmlFor="fs-nfs" className="md:col-span-1">
            <input id="fs-nfs" className="input font-mono" disabled={disabled} value={s.nfce_series} onChange={(e) => set('nfce_series', e.target.value)} />
          </Field>
          <Field label="CFOP" htmlFor="fs-cfop" className="md:col-span-1">
            <input id="fs-cfop" className="input font-mono" disabled={disabled} value={s.nfce_cfop} onChange={(e) => set('nfce_cfop', e.target.value)} />
          </Field>
          <Field label={simples ? 'CSOSN' : 'CST ICMS'} htmlFor="fs-cst" className="md:col-span-1">
            <input id="fs-cst" className="input font-mono" disabled={disabled} value={s.nfce_icms_cst} onChange={(e) => set('nfce_icms_cst', e.target.value)} />
          </Field>
          {!simples ? (
            <Field label={tt('fiscal.settings.icmsRate', 'Alíquota ICMS (%)')} htmlFor="fs-icms" className="md:col-span-1">
              <input id="fs-icms" type="number" step="0.01" className="input" disabled={disabled} value={s.nfce_icms_rate} onChange={(e) => set('nfce_icms_rate', numOr(e.target.value))} />
            </Field>
          ) : null}
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-600 md:col-span-2">
            <input type="checkbox" disabled={disabled} checked={s.nfce_include_service_charge} onChange={(e) => set('nfce_include_service_charge', e.target.checked)} />
            {tt('fiscal.settings.nfceService', 'Incluir 10% como outras despesas')}
          </label>
        </div>
      </Section>

      {canEdit ? (
        <div className="flex justify-end">
          <button type="button" className="cc-btn-primary" onClick={save} disabled={saving}>
            {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Save size={14} strokeWidth={1.5} />}
            {tt('fiscal.settings.save', 'Salvar configuração')}
          </button>
        </div>
      ) : null}

      <Section
        kicker="FNRH Digital"
        title={tt('fiscal.settings.fnrhTitle', 'Ministério do Turismo')}
        aside={
          <span className="flex items-center gap-2 text-xs text-ink-500">
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                data?.fnrh?.status === 'connected' ? 'status-dot-green' : data?.fnrh?.status === 'error' ? 'status-dot-red' : data?.fnrh?.has_credentials ? 'status-dot-yellow' : 'bg-ink-200',
              )}
              aria-hidden
            />
            {data?.fnrh?.status === 'connected'
              ? tt('fiscal.settings.connected', 'Conectada')
              : data?.fnrh?.has_credentials
                ? tt('fiscal.settings.pending', 'Aguardando teste')
                : tt('fiscal.settings.disconnected', 'Sem credenciais')}
          </span>
        }
      >
        <p className="text-[11px] leading-relaxed text-ink-400">
          {tt(
            'fiscal.settings.fnrhHint',
            'Usuário e senha da API são gerados pelo administrador do hotel no portal FNRH Digital (login gov.br → menu API). O CPF do solicitante vai em cada envio para auditoria do MTur.',
          )}
        </p>
        {data?.fnrh?.last_error ? <p className="text-xs text-status-alert-text">{data.fnrh.last_error}</p> : null}
        <div className="grid gap-3 md:grid-cols-6">
          <Field label={tt('fiscal.settings.environment', 'Ambiente')} htmlFor="fn-mode" className="md:col-span-2">
            <select id="fn-mode" className="input" disabled={disabled} value={fnrh.mode} onChange={(e) => setFnrh((p) => ({ ...p, mode: e.target.value as 'sandbox' | 'live' }))}>
              <option value="sandbox">{tt('fiscal.settings.homologation', 'Homologação')}</option>
              <option value="live">{tt('fiscal.settings.production', 'Produção')}</option>
            </select>
          </Field>
          <Field label={tt('fiscal.settings.cpfRequester', 'CPF do solicitante')} htmlFor="fn-cpf" className="md:col-span-2">
            <input id="fn-cpf" className="input font-mono" disabled={disabled} value={fnrh.cpf} onChange={(e) => setFnrh((p) => ({ ...p, cpf: e.target.value }))} />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-600 md:col-span-2">
            <input type="checkbox" disabled={disabled} checked={fnrh.auto} onChange={(e) => setFnrh((p) => ({ ...p, auto: e.target.checked }))} />
            {tt('fiscal.settings.autoSend', 'Enviar ao concluir ficha no check-in')}
          </label>
          <Field label={tt('fiscal.settings.apiUser', 'Usuário da API')} htmlFor="fn-user" className="md:col-span-3">
            <input id="fn-user" className="input font-mono" autoComplete="off" disabled={disabled} value={fnrh.usuario}
              placeholder={data?.fnrh?.has_credentials ? tt('fiscal.settings.keep', '•••••••• salvo — deixe vazio para manter') : ''}
              onChange={(e) => setFnrh((p) => ({ ...p, usuario: e.target.value }))} />
          </Field>
          <Field label={tt('fiscal.settings.apiPassword', 'Senha da API')} htmlFor="fn-pass" className="md:col-span-3">
            <input id="fn-pass" type="password" className="input font-mono" autoComplete="new-password" disabled={disabled} value={fnrh.senha}
              placeholder={data?.fnrh?.has_credentials ? tt('fiscal.settings.keep', '•••••••• salvo — deixe vazio para manter') : ''}
              onChange={(e) => setFnrh((p) => ({ ...p, senha: e.target.value }))} />
          </Field>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap justify-end gap-2">
            {data?.fnrh?.has_credentials ? (
              <>
                <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={disconnectFnrh} disabled={fnrhBusy !== null}>
                  <Unplug size={13} strokeWidth={1.5} /> {tt('fiscal.settings.disconnect', 'Desconectar')}
                </button>
                <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={testFnrh} disabled={fnrhBusy !== null}>
                  {fnrhBusy === 'test' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Zap size={13} strokeWidth={1.5} />}
                  {tt('fiscal.settings.test', 'Testar')}
                </button>
              </>
            ) : null}
            <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={saveFnrh} disabled={fnrhBusy !== null}>
              {fnrhBusy === 'save' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <KeyRound size={13} strokeWidth={1.5} />}
              {tt('fiscal.settings.saveFnrh', 'Salvar conexão FNRH')}
            </button>
          </div>
        ) : null}
      </Section>
    </div>
  )
}
