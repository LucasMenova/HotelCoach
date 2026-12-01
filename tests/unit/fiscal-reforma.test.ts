import { describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import {
  calcIbsCbs,
  calcServiceTaxes,
  ibsCbsConfigFromSettings,
  ibsCbsDescription,
  ibsCbsPhase,
  splitIbsCbsLines,
  transitionDefaults,
} from '@/lib/integrations/fiscal/reforma'
import { nfsenPayload } from '@/lib/integrations/fiscal/providers/focus_nfe'
import type { InvoiceForProvider, IssuerProfile } from '@/lib/integrations/fiscal/providers/base'

const cfg = ibsCbsConfigFromSettings({})

describe('IBS/CBS · cálculo puro (espelha fiscal_ibscbs_calc)', () => {
  it('reproduz o exemplo da Receita: base sem ISS, CBS 0,9% e IBS 0,1%', () => {
    const r = calcIbsCbs({ amount: 100000, deductions: 5000, cbsRate: 0.9, ibsUfRate: 0.1, ibsMunRate: 0, cst: '000', cClassTrib: '000001', destacar: true, year: 2026 })
    expect(r.base).toBe(95000)
    expect(r.cbs.amount).toBe(855)
    expect(r.ibs_amount).toBe(95)
    expect(r.total).toBe(950)
    expect(r.phase).toBe('teste')
    expect(r.collect).toBe(false)
  })

  it('aplica a redução de 40% da hotelaria na alíquota efetiva (4 casas)', () => {
    const r = calcIbsCbs({ amount: 1000, deductions: 50, cbsRate: 0.9, ibsUfRate: 0.1, ibsMunRate: 0, reductionPct: 40, cst: '200', cClassTrib: '200048', destacar: true, year: 2026 })
    expect(r.cbs.effective_rate).toBe(0.54)
    expect(r.ibs_uf.effective_rate).toBe(0.06)
    expect(r.cbs.amount).toBe(5.13) // 950 × 0,54%
    expect(r.ibs_uf.amount).toBe(0.57)
    expect(r.total).toBe(5.7)
  })

  it('base nunca fica negativa e arredonda por tributo', () => {
    expect(calcIbsCbs({ amount: 10, deductions: 50, cbsRate: 0.9, ibsUfRate: 0.1, ibsMunRate: 0, cst: '200', cClassTrib: '200048', destacar: true, year: 2026 }).base).toBe(0)
    const r = calcIbsCbs({ amount: 333.33, cbsRate: 0.9, ibsUfRate: 0.05, ibsMunRate: 0.05, cst: '200', cClassTrib: '200048', destacar: true, year: 2027 })
    expect(r.cbs.amount).toBe(3) // 2,99997
    expect(r.ibs_uf.amount).toBe(0.17)
    expect(r.ibs_mun.amount).toBe(0.17)
    expect(r.ibs_amount).toBe(0.34)
    expect(r.collect).toBe(true)
  })

  it('fases e alíquotas-padrão da transição', () => {
    expect(ibsCbsPhase(2025)).toBe('pre')
    expect(ibsCbsPhase(2026)).toBe('teste')
    expect(ibsCbsPhase(2028)).toBe('cbs_plena')
    expect(ibsCbsPhase(2030)).toBe('escalonamento')
    expect(ibsCbsPhase(2033)).toBe('pleno')
    expect(transitionDefaults(2026)).toMatchObject({ cbs: 0.9, ibsUf: 0.1, ibsMun: 0 })
    expect(transitionDefaults(2027)).toMatchObject({ cbs: null, ibsUf: 0.05, ibsMun: 0.05 })
  })

  it('texto de destaque igual ao do banco (fiscal_ibscbs_text)', () => {
    const r = calcIbsCbs({ amount: 1000, deductions: 50, cbsRate: 0.9, ibsUfRate: 0.1, ibsMunRate: 0, reductionPct: 40, cst: '200', cClassTrib: '200048', destacar: true, year: 2026 })
    expect(ibsCbsDescription(r).replace(/ /g, ' ')).toBe(
      'IBS/CBS 2026 (fase de teste, sem recolhimento): CBS 0,54% R$ 5,13 · IBS 0,06% R$ 0,57 · cClassTrib 200048',
    )
  })
})

describe('ISS + PIS/COFINS + IBS/CBS por regime', () => {
  it('Simples Nacional: ISS calculado, IBS/CBS só informativo e não enviado', () => {
    const r = calcServiceTaxes({ docType: 'nfse', amount: 1270, regime: 'simples_nacional', issRate: 5, simplesRate: 11.2, year: 2026, config: cfg })
    expect(r.iss.amount).toBe(63.5)
    expect(r.pis).toBe(0)
    expect(r.simples).toBe(142.24)
    expect(r.ibsCbs?.base).toBe(1206.5)
    expect(r.ibsCbs?.cbs.amount).toBe(6.52)
    expect(r.ibsCbs?.ibs_amount).toBe(0.72)
    expect(r.ibsCbs?.informative).toBe(true)
    expect(r.ibsCbs?.send).toBe(false)
    expect(r.dueTotal).toBe(142.24)
  })

  it('Lucro Presumido: PIS/COFINS, destaca e envia; 2026 não soma IBS/CBS ao devido', () => {
    const r = calcServiceTaxes({ docType: 'nfse', amount: 2000, regime: 'lucro_presumido', issRate: 2, pisRate: 0.65, cofinsRate: 3, year: 2026, config: { ...cfg, indOp: '030101' } })
    expect(r.iss.amount).toBe(40)
    expect(r.pis).toBe(13)
    expect(r.cofins).toBe(60)
    expect(r.ibsCbs?.base).toBe(1960)
    expect(r.ibsCbs?.cbs.amount).toBe(10.58) // 1960 × 0,54%
    expect(r.ibsCbs?.destacar).toBe(true)
    expect(r.ibsCbs?.send).toBe(true)
    expect(r.dueTotal).toBe(113)
  })

  it('opção de tirar PIS/COFINS da base no regime normal', () => {
    const r = calcServiceTaxes({ docType: 'nfse', amount: 1000, regime: 'lucro_presumido', issRate: 5, pisRate: 0.65, cofinsRate: 3, year: 2026, config: { ...cfg, deductPisCofins: true } })
    expect(r.ibsCbs?.deductions).toBe(86.5)
    expect(r.ibsCbs?.base).toBe(913.5)
  })

  it('NFC-e (A&B): sem ISS, cClassTrib 200047 e redução de 40%', () => {
    const r = calcServiceTaxes({ docType: 'nfce', amount: 802, regime: 'lucro_real', pisRate: 1.65, cofinsRate: 7.6, year: 2026, config: cfg })
    expect(r.iss.amount).toBe(0)
    expect(r.ibsCbs?.cclasstrib).toBe('200047')
    expect(r.ibsCbs?.cbs.amount).toBe(4.33)
    expect(r.ibsCbs?.ibs_amount).toBe(0.48)
  })

  it('desligado devolve null', () => {
    expect(calcServiceTaxes({ docType: 'nfse', amount: 100, regime: 'lucro_real', year: 2026, config: { ...cfg, enabled: false } }).ibsCbs).toBeNull()
  })

  it('divide IBS/CBS por item da NFC-e', () => {
    const snap = calcIbsCbs({ amount: 100, cbsRate: 0.9, ibsUfRate: 0.1, ibsMunRate: 0, reductionPct: 40, cst: '200', cClassTrib: '200047', destacar: true, year: 2026 })
    const lines = splitIbsCbsLines([60, 40], snap)
    expect(lines.map((l) => l.cbs)).toEqual([0.32, 0.22])
    expect(lines.map((l) => l.ibsUf)).toEqual([0.04, 0.02])
  })
})

describe('Focus NFe · payload da NFS-e Nacional (DPS)', () => {
  const issuer: IssuerProfile = {
    cnpj: '12345678000190', legalName: 'Hotel Boutique Demo Ltda', inscricaoMunicipal: '1.234.567-8', inscricaoEstadual: null,
    municipioIbge: '3550308', uf: 'SP', taxRegime: 'lucro_presumido', simples: false, regimeEspecial: null,
    serviceListItem: '09.01', municipalTaxCode: '06424', cnae: '5510801', issRate: 5, nfseSeries: '1', nfceSeries: '1',
    nfceCfop: '5102', nfceIcmsCst: '00', nfceIcmsRate: 0, nfseStandard: 'nacional', codigoTributacaoNacional: '090101',
    nbsCode: '1.0301.11.00', ibsCbsIndOp: '030101',
  }
  const ibs = { ...calcIbsCbs({ amount: 1000, deductions: 50, cbsRate: 0.9, ibsUfRate: 0.1, ibsMunRate: 0, reductionPct: 40, cst: '200', cClassTrib: '200048', destacar: true, year: 2026 }), send: true }
  const inv: InvoiceForProvider = {
    id: 'inv_1', ref: 'inv_1', docType: 'nfse', externalId: null, providerStatus: 'draft', createdAt: '2026-12-01T10:00:00Z',
    description: 'Serviços de hospedagem | Diárias (2): R$ 1.000,00', totalAmount: 1000, serviceAmount: 1000, issRate: 5, issAmount: 50,
    issRetained: true, customer: { name: 'Itaú Unibanco S.A.', docType: 'cnpj', docNumber: '60.701.190/0001-04', email: 'viagens@itau.com.br', phone: null, address: null },
    items: [], breakdown: {}, nfNumber: null, accessKey: null, pdfUrl: null, xmlUrl: null, nfseStandard: 'nacional', ibsCbs: ibs,
  }

  it('usa os campos do leiaute nacional e o grupo IBSCBS', () => {
    const p = nfsenPayload(inv, issuer)
    expect(p).toMatchObject({
      codigo_municipio_emissora: 3550308,
      cnpj_prestador: '12345678000190',
      inscricao_municipal_prestador: '12345678',
      codigo_opcao_simples_nacional: '1',
      codigo_municipio_prestacao: '3550308',
      codigo_tributacao_nacional_iss: '090101',
      codigo_tributacao_municipal_iss: '06424',
      codigo_nbs: '103011100',
      valor_servico: 1000,
      tributacao_iss: 1,
      tipo_retencao_iss: 2,
      cnpj_tomador: '60701190000104',
      ibs_cbs_situacao_tributaria: '200',
      ibs_cbs_classificacao_tributaria: '200048',
      codigo_indicador_operacao: '030101',
      finalidade_emissao: 0,
      consumidor_final: 0,
    })
    expect(String(p.descricao_servico)).toContain('\n')
    expect(p).not.toHaveProperty('cpf_tomador')
  })

  it('sem envio (Simples informativo) não manda o grupo IBSCBS', () => {
    const p = nfsenPayload({ ...inv, ibsCbs: { ...ibs, send: false } }, { ...issuer, taxRegime: 'simples_nacional', simples: true })
    expect(p.codigo_opcao_simples_nacional).toBe('3')
    expect(p).not.toHaveProperty('ibs_cbs_classificacao_tributaria')
  })
})
