/**
 * Reforma tributária do consumo (IBS/CBS) — cálculo puro, seguro no cliente.
 *
 * MESMA regra de fiscal_ibscbs_calc (supabase/migrations/125_fiscal_reforma_accounting.sql).
 * Mudou aqui, mude lá e em tests/unit/fiscal-reforma.test.ts.
 *
 *   base             = max(valor − deduções, 0)               (2 casas)
 *   alíquota efetiva = alíquota × (1 − redução/100)           (4 casas)
 *   valor            = base × efetiva / 100                   (2 casas, por tributo)
 *
 * Fontes (acesso em 01/12/2026):
 *   • LC 214/2025 — alíquotas de teste de 2026 (CBS 0,9% · IBS 0,1%), IBS
 *     0,05% + 0,05% em 2027–2028, regimes específicos de hotelaria (art. 281)
 *     e bares/restaurantes (art. 275) com redução de 40%:
 *     https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp214compilado.htm
 *   • Exemplo de cálculo da Receita (base sem o ISS; CBS R$ 855 e IBS R$ 95
 *     sobre R$ 95.000): material do curso CFC/RFB da reforma —
 *     https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/programas-e-atividades/reforma-tributaria-do-consumo/curso/material-de-apoio/
 *   • Grupo IBSCBS da NFS-e Nacional (CST, cClassTrib, cIndOp, finNFSe):
 *     https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc
 *   • cClassTrib 200048 (hotelaria, NFS-e) e 200047 (bares e restaurantes,
 *     NF-e/NFC-e), CST 200: https://buscadorncm.com.br/cclasstrib/200048 —
 *     fonte secundária, conferir na tabela oficial antes de produção.
 *
 * Não confirmado em fonte pública: se a redução de 40% vale sobre as
 * alíquotas-teste de 2026 (aplicamos; configurável) e a dispensa de destaque
 * para o Simples em 2026 (padrão: calcula como informação, não destaca).
 */

export type IbsCbsPhase = 'pre' | 'teste' | 'cbs_plena' | 'escalonamento' | 'pleno'

export type IbsCbsConfig = {
  enabled: boolean
  /** Envia CST/cClassTrib/cIndOp ao emissor (quando o regime destaca). */
  send: boolean
  /** Simples Nacional destaca IBS/CBS (opcional em 2026). */
  simplesDestacar: boolean
  cbsRate: number
  ibsUfRate: number
  ibsMunRate: number
  deductIss: boolean
  deductPisCofins: boolean
  nfse: { cst: string; cClassTrib: string; reductionPct: number }
  nfce: { cst: string; cClassTrib: string; reductionPct: number }
  indOp: string | null
}

export type IbsCbsTributo = { rate: number; effective_rate: number; amount: number }

/** Mesmo formato do jsonb gravado em fiscal_invoices.ibs_cbs. */
export type IbsCbsResult = {
  base: number
  deductions: number
  cst: string
  cclasstrib: string
  reduction_pct: number
  cbs: IbsCbsTributo
  ibs_uf: IbsCbsTributo
  ibs_mun: IbsCbsTributo
  ibs_amount: number
  total: number
  destacar: boolean
  year: number
  phase: IbsCbsPhase
  collect: boolean
  doc_type?: 'nfse' | 'nfce'
  regime?: string
  informative?: boolean
  send?: boolean
  ind_op?: string | null
  nfse_standard?: 'municipal' | 'nacional'
}

const EPS = Number.EPSILON

export function round2(n: number): number {
  const s = n < 0 ? -1 : 1
  return (s * Math.round((Math.abs(n) + EPS) * 100)) / 100
}

export function round4(n: number): number {
  const s = n < 0 ? -1 : 1
  return (s * Math.round((Math.abs(n) + EPS) * 10000)) / 10000
}

export function ibsCbsPhase(year: number | null | undefined): IbsCbsPhase {
  if (!year || year <= 2025) return 'pre'
  if (year === 2026) return 'teste'
  if (year <= 2028) return 'cbs_plena'
  if (year <= 2032) return 'escalonamento'
  return 'pleno'
}

/**
 * Alíquotas-padrão da transição. CBS de 2027 em diante depende da alíquota
 * de referência fixada pelo Senado (ainda não publicada nas fontes
 * consultadas) — devolve null e a configuração do hotel precisa informar.
 */
export function transitionDefaults(year: number): { cbs: number | null; ibsUf: number | null; ibsMun: number | null; phase: IbsCbsPhase } {
  const phase = ibsCbsPhase(year)
  if (phase === 'teste') return { cbs: 0.9, ibsUf: 0.1, ibsMun: 0, phase }
  if (phase === 'cbs_plena') return { cbs: null, ibsUf: 0.05, ibsMun: 0.05, phase }
  return { cbs: null, ibsUf: null, ibsMun: null, phase }
}

export function calcIbsCbs(input: {
  amount: number
  deductions?: number
  cbsRate: number
  ibsUfRate: number
  ibsMunRate: number
  reductionPct?: number
  cst: string
  cClassTrib: string
  destacar: boolean
  year: number
}): IbsCbsResult {
  const base = Math.max(round2((input.amount || 0) - (input.deductions || 0)), 0)
  const f = 1 - (input.reductionPct || 0) / 100
  const eCbs = round4((input.cbsRate || 0) * f)
  const eUf = round4((input.ibsUfRate || 0) * f)
  const eMun = round4((input.ibsMunRate || 0) * f)
  const vCbs = round2((base * eCbs) / 100)
  const vUf = round2((base * eUf) / 100)
  const vMun = round2((base * eMun) / 100)
  const phase = ibsCbsPhase(input.year)
  return {
    base,
    deductions: round2(input.deductions || 0),
    cst: input.cst,
    cclasstrib: input.cClassTrib,
    reduction_pct: input.reductionPct || 0,
    cbs: { rate: input.cbsRate || 0, effective_rate: eCbs, amount: vCbs },
    ibs_uf: { rate: input.ibsUfRate || 0, effective_rate: eUf, amount: vUf },
    ibs_mun: { rate: input.ibsMunRate || 0, effective_rate: eMun, amount: vMun },
    ibs_amount: round2(vUf + vMun),
    total: round2(vCbs + vUf + vMun),
    destacar: input.destacar,
    year: input.year,
    phase,
    collect: phase !== 'pre' && phase !== 'teste',
  }
}

export type TaxRegime = 'mei' | 'simples_nacional' | 'lucro_presumido' | 'lucro_real'

export function isSimples(regime: string | null | undefined): boolean {
  return regime === 'simples_nacional' || regime === 'mei'
}

export type ServiceTaxInput = {
  docType: 'nfse' | 'nfce'
  amount: number
  regime: TaxRegime | string
  issRate?: number
  issRetained?: boolean
  pisRate?: number
  cofinsRate?: number
  simplesRate?: number
  year: number
  config: IbsCbsConfig
}

export type ServiceTaxResult = {
  iss: { base: number; rate: number; amount: number; retained: boolean }
  pis: number
  cofins: number
  simples: number
  ibsCbs: IbsCbsResult | null
  /** Tributos efetivamente devidos no ano (IBS/CBS só a partir de 2027). */
  dueTotal: number
}

/** ISS + PIS/COFINS (ou Simples) + IBS/CBS de uma nota. Mesma regra de fiscal_ibscbs_for. */
export function calcServiceTaxes(input: ServiceTaxInput): ServiceTaxResult {
  const amount = round2(input.amount || 0)
  const simples = isSimples(input.regime)
  const issRate = input.docType === 'nfse' ? input.issRate ?? 0 : 0
  const iss = round2((amount * issRate) / 100)
  const pis = simples ? 0 : round2((amount * (input.pisRate ?? 0)) / 100)
  const cofins = simples ? 0 : round2((amount * (input.cofinsRate ?? 0)) / 100)
  const simplesValue = simples ? round2((amount * (input.simplesRate ?? 0)) / 100) : 0

  let ibsCbs: IbsCbsResult | null = null
  const cfg = input.config
  if (cfg.enabled) {
    let deductions = 0
    if (input.docType === 'nfse' && cfg.deductIss) deductions += iss
    if (cfg.deductPisCofins && !simples) deductions += round2((amount * ((input.pisRate ?? 0) + (input.cofinsRate ?? 0))) / 100)
    const destacar = !simples || cfg.simplesDestacar
    const cls = input.docType === 'nfce' ? cfg.nfce : cfg.nfse
    ibsCbs = {
      ...calcIbsCbs({
        amount,
        deductions,
        cbsRate: cfg.cbsRate,
        ibsUfRate: cfg.ibsUfRate,
        ibsMunRate: cfg.ibsMunRate,
        reductionPct: cls.reductionPct,
        cst: cls.cst,
        cClassTrib: cls.cClassTrib,
        destacar,
        year: input.year,
      }),
      doc_type: input.docType,
      regime: input.regime,
      informative: !destacar,
      send: cfg.send && destacar,
      ind_op: cfg.indOp,
    }
  }

  const due = simples ? simplesValue : round2(iss + pis + cofins)
  return {
    iss: { base: amount, rate: issRate, amount: iss, retained: !!input.issRetained },
    pis,
    cofins,
    simples: simplesValue,
    ibsCbs,
    dueTotal: round2(due + (ibsCbs && ibsCbs.collect && ibsCbs.destacar ? ibsCbs.total : 0)),
  }
}

/** Divide o IBS/CBS por item (NFC-e). Cada item arredonda; o total da nota é a soma. */
export function splitIbsCbsLines(bases: number[], snapshot: Pick<IbsCbsResult, 'cbs' | 'ibs_uf' | 'ibs_mun'>) {
  return bases.map((b) => {
    const base = Math.max(round2(b), 0)
    const cbs = round2((base * snapshot.cbs.effective_rate) / 100)
    const ibsUf = round2((base * snapshot.ibs_uf.effective_rate) / 100)
    const ibsMun = round2((base * snapshot.ibs_mun.effective_rate) / 100)
    return { base, cbs, ibsUf, ibsMun, ibs: round2(ibsUf + ibsMun) }
  })
}

function pct(n: number): string {
  return String(Number(n.toFixed(4))).replace('.', ',')
}

function brl(n: number): string {
  return 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Texto de destaque na discriminação — mesmo formato de fiscal_ibscbs_text. */
export function ibsCbsDescription(v: IbsCbsResult): string {
  const phase = v.phase === 'teste' ? ' (fase de teste, sem recolhimento)' : ''
  return (
    `IBS/CBS ${v.year}${phase}: CBS ${pct(v.cbs.effective_rate)}% ${brl(v.cbs.amount)}` +
    ` · IBS ${pct(round4(v.ibs_uf.effective_rate + v.ibs_mun.effective_rate))}% ${brl(v.ibs_amount)}` +
    ` · cClassTrib ${v.cclasstrib}`
  )
}

export const PHASE_LABEL: Record<IbsCbsPhase, string> = {
  pre: 'Antes da reforma',
  teste: 'Fase de teste (2026)',
  cbs_plena: 'CBS plena (2027–2028)',
  escalonamento: 'Escalonamento (2029–2032)',
  pleno: 'Modelo pleno (2033)',
}

/** Lê a configuração gravada em property_fiscal_settings. */
export function ibsCbsConfigFromSettings(s: Record<string, unknown> | null | undefined): IbsCbsConfig {
  const v = s ?? {}
  const n = (k: string, d: number) => {
    const x = Number(v[k])
    return Number.isFinite(x) ? x : d
  }
  const b = (k: string, d: boolean) => (typeof v[k] === 'boolean' ? (v[k] as boolean) : d)
  const t = (k: string, d: string) => (typeof v[k] === 'string' && (v[k] as string).trim() ? (v[k] as string).trim() : d)
  return {
    enabled: b('ibscbs_enabled', true),
    send: b('ibscbs_send', true),
    simplesDestacar: b('ibscbs_simples_destacar', false),
    cbsRate: n('ibscbs_cbs_rate', 0.9),
    ibsUfRate: n('ibscbs_ibs_uf_rate', 0.1),
    ibsMunRate: n('ibscbs_ibs_mun_rate', 0),
    deductIss: b('ibscbs_deduct_iss', true),
    deductPisCofins: b('ibscbs_deduct_pis_cofins', false),
    nfse: { cst: t('ibscbs_cst', '200'), cClassTrib: t('ibscbs_cclasstrib', '200048'), reductionPct: n('ibscbs_reduction_pct', 40) },
    nfce: { cst: t('nfce_ibscbs_cst', '200'), cClassTrib: t('nfce_ibscbs_cclasstrib', '200047'), reductionPct: n('nfce_ibscbs_reduction_pct', 40) },
    indOp: typeof v.ibscbs_ind_op === 'string' && v.ibscbs_ind_op ? (v.ibscbs_ind_op as string) : null,
  }
}
