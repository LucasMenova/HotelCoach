import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildJournal, trialBalance, type AccountingFacts } from '@/lib/accounting/journal'
import { toAlterdata, toCsv, toDominio, invoicesIndexCsv } from '@/lib/accounting/formats'
import { buildZip, crc32 } from '@/lib/accounting/zip'
import {
  buildClientePayload,
  buildContaReceberPayload,
  buildRecebimentoPayload,
  integrationCode,
  isAlreadyExistsOmieError,
  isRetryableOmieError,
  omieDate,
  omieErrorMessage,
} from '@/lib/integrations/accounting/omie-payloads'

const accounts = [
  ['1.1.1.01', 'Caixa geral', 'asset', '5'],
  ['1.1.1.02', 'Bancos conta movimento', 'asset', '10'],
  ['1.1.2.01', 'Clientes - hóspedes a receber', 'asset', '20'],
  ['1.1.2.02', 'Clientes - empresas', 'asset', '21'],
  ['1.1.2.03', 'Cartões de crédito a receber', 'asset', '22'],
  ['1.1.9.99', 'Valores a classificar', 'asset', '99'],
  ['2.1.1.01', 'Fornecedores a pagar', 'liability', '40'],
  ['2.1.2.01', 'ISS a recolher', 'liability', '50'],
  ['2.1.2.02', 'Simples Nacional a recolher', 'liability', '51'],
  ['2.1.2.03', 'PIS a recolher', 'liability', '52'],
  ['2.1.2.04', 'COFINS a recolher', 'liability', '53'],
  ['2.1.3.01', 'Gorjetas a repassar', 'liability', '60'],
  ['3.1.1.01', 'Receita de hospedagem', 'revenue', '100'],
  ['3.1.1.02', 'Receita de A&B', 'revenue', '101'],
  ['3.1.1.05', 'Receita de serviços', 'revenue', '104'],
  ['3.1.2.01', '(-) Descontos', 'deduction', '110'],
  ['3.1.2.02', '(-) ISS', 'deduction', '111'],
  ['3.1.2.03', '(-) Simples', 'deduction', '112'],
  ['3.1.2.04', '(-) PIS', 'deduction', '113'],
  ['3.1.2.05', '(-) COFINS', 'deduction', '114'],
  ['4.1.1.01', 'Insumos A&B', 'expense', '200'],
  ['4.1.1.99', 'Outras despesas', 'expense', '209'],
  ['4.1.2.01', 'Tarifas', 'expense', '210'],
].map(([code, name, kind, external_code]) => ({ code, name, kind, external_code, active: true }))

const m = (source_type: string, source_key: string, account_code: string) => ({ source_type, source_key, account_code })
const mappings = [
  m('revenue', 'room', '3.1.1.01'), m('revenue', 'food_beverage', '3.1.1.02'), m('revenue', 'fb_pos', '3.1.1.02'),
  m('revenue', 'discount', '3.1.2.01'), m('revenue', 'city_ledger_manual', '3.1.1.05'), m('revenue', '*', '1.1.9.99'),
  m('tax', 'service_fee', '2.1.3.01'), m('tax', '*', '1.1.9.99'),
  m('payment_method', 'pix', '1.1.1.02'), m('payment_method', 'bank_transfer', '1.1.1.02'), m('payment_method', 'cash', '1.1.1.01'),
  m('payment_method', 'card_credit', '1.1.2.03'), m('payment_method', 'card', '1.1.2.03'), m('payment_method', '*', '1.1.9.99'),
  m('control', 'receivable_guests', '1.1.2.01'), m('control', 'receivable_companies', '1.1.2.02'), m('control', 'payable_suppliers', '2.1.1.01'),
  m('fiscal', 'iss_expense', '3.1.2.02'), m('fiscal', 'iss_payable', '2.1.2.01'), m('fiscal', 'simples_expense', '3.1.2.03'),
  m('fiscal', 'simples_payable', '2.1.2.02'), m('fiscal', 'pis_expense', '3.1.2.04'), m('fiscal', 'pis_payable', '2.1.2.03'),
  m('fiscal', 'cofins_expense', '3.1.2.05'), m('fiscal', 'cofins_payable', '2.1.2.04'), m('fee', 'acquirer_fees', '4.1.2.01'),
  m('expense_category', 'alimentação', '4.1.1.01'), m('expense_category', '*', '4.1.1.99'),
]

const inv = (o: Partial<AccountingFacts['invoices'][number]>): AccountingFacts['invoices'][number] => ({
  id: 'inv', doc_type: 'nfse', status: 'issued', nf_number: '1', nf_series: '1', issued_at: '2026-11-12T10:00:00Z', total: 0,
  service_amount: 0, iss_amount: 0, iss_retained: false, cbs_amount: 0, ibs_amount: 0, customer_name: 'X', customer_doc: null,
  access_key: null, verification_code: null, simulated: true, nfse_standard: 'municipal', cancelled_at: null, ...o,
})

function facts(over: Partial<AccountingFacts> = {}): AccountingFacts {
  return {
    ok: true,
    competence: '2026-11',
    period: { from: '2026-11-01', to: '2026-11-30' },
    property: { id: 'hc-demo-01', name: 'Hotel Boutique Demo', cnpj: '12345678000190', legal_name: 'Hotel Boutique Demo Ltda' },
    tax: { configured: true, regime: 'simples_nacional', iss_mode: 'included', simples_rate: 11.2, pis_rate: 0.65, cofins_rate: 3 },
    settings: { default_history_code: '1', include_tax_provisions: true },
    accounts,
    mappings,
    folio_revenue: [
      { date: '2026-11-05', kind: 'room', tax_kind: null, amount: 1500, count: 3 },
      { date: '2026-11-05', kind: 'discount', tax_kind: null, amount: -100, count: 1 },
      { date: '2026-11-05', kind: 'tax', tax_kind: 'service_fee', amount: 140, count: 1 },
      { date: '2026-11-06', kind: 'spa', tax_kind: null, amount: 80, count: 1 },
    ],
    folio_receipts: [
      { date: '2026-11-06', method: 'pix', city_ledger: false, amount: 1000, count: 1 },
      { date: '2026-11-06', method: 'other', city_ledger: true, amount: 520, count: 1 },
    ],
    folio_refunds: [{ date: '2026-11-07', method: 'pix', amount: 50, count: 1 }],
    pos_sales: [{ date: '2026-11-08', method: 'cash', amount: 253, count: 1 }],
    city_ledger: [
      { id: 'cli-000000000001', date: '2026-11-10', source_kind: 'manual_charge', amount: 3000, account_name: 'Magazine Luiza S.A.', document: '47960950000121', description: 'Evento corporativo' },
      { id: 'cli-000000000002', date: '2026-11-20', source_kind: 'payment', amount: -1200, account_name: 'Magazine Luiza S.A.', document: '47960950000121', description: 'TED' },
    ],
    fees: [{ date: '2026-11-27', method: 'card', amount: 49.9, count: 1 }],
    expenses: [
      { id: 'exp-1', date: '2026-11-28', category: 'alimentação', amount: 1286.4, supplier: 'Atacadão', description: 'Café da manhã' },
      { id: 'exp-2', date: '2026-11-29', category: 'jardinagem', amount: 300, supplier: null, description: 'Poda' },
    ],
    invoices: [inv({ id: 'a', service_amount: 3000, total: 3000, iss_amount: 150 }), inv({ id: 'b', doc_type: 'nfce', total: 500, service_amount: 500 }), inv({ id: 'c', status: 'cancelled', total: 999, service_amount: 999 })],
    ...over,
  }
}

const find = (j: ReturnType<typeof buildJournal>, src: string, d?: string, c?: string) =>
  j.entries.filter((e) => e.source === src && (!d || e.debit.code === d) && (!c || e.credit.code === c))

describe('buildJournal · partidas dobradas', () => {
  const j = buildJournal(facts())

  it('débito = crédito e saldo do razão fecha em zero', () => {
    expect(j.totals.debit).toBe(j.totals.credit)
    const tb = trialBalance(j.entries)
    const sum = tb.reduce((a, b) => a + b.balance, 0)
    expect(Math.abs(sum)).toBeLessThan(0.005)
    expect(j.entries.every((e) => e.amount > 0)).toBe(true)
  })

  it('receita do folio: D clientes-hóspedes / C receita; desconto inverte', () => {
    expect(find(j, 'folio_revenue', '1.1.2.01', '3.1.1.01')[0].amount).toBe(1500)
    const disc = find(j, 'folio_revenue', '3.1.2.01', '1.1.2.01')
    expect(disc).toHaveLength(1)
    expect(disc[0].amount).toBe(100)
    expect(find(j, 'folio_tax', '1.1.2.01', '2.1.3.01')[0].amount).toBe(140)
  })

  it('recebimentos, faturado para empresa e devolução', () => {
    expect(find(j, 'folio_receipt', '1.1.1.02', '1.1.2.01')[0].amount).toBe(1000)
    expect(find(j, 'folio_city_ledger', '1.1.2.02', '1.1.2.01')[0].amount).toBe(520)
    expect(find(j, 'folio_refund', '1.1.2.01', '1.1.1.02')[0].amount).toBe(50)
  })

  it('balcão, city ledger, tarifas e despesas', () => {
    expect(find(j, 'pos_sale', '1.1.1.01', '3.1.1.02')[0].amount).toBe(253)
    expect(find(j, 'city_ledger', '1.1.2.02', '3.1.1.05')[0].amount).toBe(3000)
    expect(find(j, 'city_ledger', '1.1.1.02', '1.1.2.02')[0].amount).toBe(1200)
    expect(find(j, 'fee', '4.1.2.01', '1.1.2.03')[0].amount).toBe(49.9)
    expect(find(j, 'expense', '4.1.1.01', '2.1.1.01')[0].amount).toBe(1286.4)
    expect(find(j, 'expense', '4.1.1.99', '2.1.1.01')[0].amount).toBe(300) // curinga
  })

  it('Simples: provisão sobre notas emitidas (canceladas fora), no último dia', () => {
    const p = find(j, 'tax_provision', '3.1.2.03', '2.1.2.02')
    expect(p).toHaveLength(1)
    expect(p[0].amount).toBe(392) // 3500 × 11,2%
    expect(p[0].date).toBe('2026-11-30')
  })

  it('regime normal: ISS (próprio e retido) + PIS/COFINS', () => {
    const jn = buildJournal(
      facts({
        tax: { configured: true, regime: 'lucro_presumido', iss_mode: 'included', simples_rate: 0, pis_rate: 0.65, cofins_rate: 3 },
        invoices: [inv({ id: 'a', service_amount: 3000, total: 3000, iss_amount: 150 }), inv({ id: 'r', service_amount: 1000, total: 1000, iss_amount: 50, iss_retained: true })],
      }),
    )
    expect(find(jn, 'tax_provision', '3.1.2.02', '2.1.2.01')[0].amount).toBe(150)
    expect(find(jn, 'tax_provision', '3.1.2.02', '1.1.2.01')[0].amount).toBe(50)
    expect(find(jn, 'tax_provision', '3.1.2.04', '2.1.2.03')[0].amount).toBe(26)
    expect(find(jn, 'tax_provision', '3.1.2.05', '2.1.2.04')[0].amount).toBe(120)
  })

  it('ISS "adicionado" já vem do folio: sem provisão de ISS; provisões desligáveis', () => {
    const added = buildJournal(facts({ tax: { configured: true, regime: 'lucro_real', iss_mode: 'added', simples_rate: 0, pis_rate: 1.65, cofins_rate: 7.6 } }))
    expect(find(added, 'tax_provision', '3.1.2.02')).toHaveLength(0)
    expect(buildJournal(facts(), { includeTaxProvisions: false }).entries.some((e) => e.source === 'tax_provision')).toBe(false)
  })

  it('sem de-para cai na conta de suspensão com aviso', () => {
    expect(find(j, 'folio_revenue', '1.1.2.01', '1.1.9.99')[0].amount).toBe(80)
    expect(j.issues.some((i) => i.includes('"spa"'))).toBe(true)
    const noWildcard = buildJournal(facts({ mappings: mappings.filter((x) => !(x.source_type === 'revenue' && x.source_key === '*')) }))
    expect(noWildcard.issues.some((i) => i.includes('revenue "spa"'))).toBe(true)
  })
})

describe('formatos de exportação', () => {
  const j = buildJournal(facts())

  it('CSV padrão: BOM, ";" e vírgula decimal', () => {
    const csv = toCsv(j.entries)
    expect(csv.startsWith('﻿data;conta_debito;')).toBe(true)
    expect(csv).toContain('05/11/2026;1.1.2.01;Clientes - hóspedes a receber;20;3.1.1.01;Receita de hospedagem;100;1500,00;')
    expect(csv.trim().split('\r\n')).toHaveLength(j.entries.length + 1)
  })

  it('Alterdata: 10 colunas entre aspas, contas reduzidas', () => {
    const line = toAlterdata(j.entries, { historyCode: '7' }).split('\r\n')[0]
    expect(line).toBe('"","20","100","05/11/2026","1500,00","7","Diárias lançadas nos folios em 05/11/2026","","","FOLIOS 05/11/2026"')
  })

  it('Domínio: pipe, 0000 + pares 6000/6100', () => {
    const lines = toDominio(j.entries, { cnpj: '12.345.678/0001-90' }).trim().split('\r\n')
    expect(lines[0]).toBe('|0000|12345678000190|')
    expect(lines[1]).toBe('|6000|X||||')
    expect(lines[2]).toMatch(/^\|6100\|05\/11\/2026\|20\|100\|1500,00\|1\|Diárias/)
    expect(lines).toHaveLength(1 + j.entries.length * 2)
  })

  it('índice das notas', () => {
    const csv = invoicesIndexCsv([{ ...inv({ id: 'a', total: 3000, iss_amount: 150, cbs_amount: 15.39 }), file: 'notas/nfse-1.xml' }])
    expect(csv).toContain('NFS-e;1;1;12/11/2026;autorizada;3000,00;150,00;15,39;0,00;X;;;sim;notas/nfse-1.xml;a')
  })
})

describe('ZIP (STORE)', () => {
  it('CRC32 conhecido', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686)
  })

  it('gera um zip válido com nomes UTF-8 e sem path traversal', () => {
    const zip = buildZip([
      { name: 'pacote/lançamentos.csv', data: 'a;b\r\n' },
      { name: '../../etc/passwd', data: 'x' },
      { name: 'pacote/lançamentos.csv', data: 'dup' },
      { name: 'notas/nfse-1.xml', data: new TextEncoder().encode('<x/>') },
    ])
    const dv = new DataView(zip.buffer)
    expect(dv.getUint32(0, true)).toBe(0x04034b50)
    expect(dv.getUint32(zip.length - 22, true)).toBe(0x06054b50)
    expect(dv.getUint16(zip.length - 22 + 10, true)).toBe(4)
    let listing = ''
    try {
      const dir = mkdtempSync(join(tmpdir(), 'mhzip-'))
      const f = join(dir, 't.zip')
      writeFileSync(f, zip)
      execFileSync('unzip', ['-tq', f])
      listing = execFileSync('unzip', ['-Z1', f]).toString()
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return // sem unzip no ambiente
      throw err
    }
    expect(listing).toContain('pacote/lançamentos.csv')
    expect(listing).toContain('pacote/lançamentos-2.csv')
    expect(listing).toContain('etc/passwd')
    expect(listing).not.toContain('..')
  })
})

describe('Omie · payloads', () => {
  it('datas e códigos de integração estáveis (≤ 60)', () => {
    expect(omieDate('2026-11-05')).toBe('05/11/2026')
    expect(integrationCode('hc-demo-01', 'customer', 'guest:hg-1')).toBe('MHC-hc-demo-01-guest:hg-1')
    const long = integrationCode('hc-demo-01', 'receipt', 'clp:cli-' + 'x'.repeat(40) + ':cli-' + 'y'.repeat(40))
    expect(long.length).toBeLessThanOrEqual(60)
    expect(long).toBe(integrationCode('hc-demo-01', 'receipt', 'clp:cli-' + 'x'.repeat(40) + ':cli-' + 'y'.repeat(40)))
  })

  it('cliente: documento, telefone, exterior', () => {
    const c = buildClientePayload({ kind: 'guest', name: 'Renata Albuquerque Siqueira', doc: '529.982.247-25', phone: '+55 (11) 98765-4321', email: 'renata@exemplo.com.br', city: 'São Paulo', state: 'sp', zip: '01310-100', country: 'BR' }, 'MHC-1')
    expect(c).toMatchObject({ codigo_cliente_integracao: 'MHC-1', cnpj_cpf: '52998224725', telefone1_ddd: '11', telefone1_numero: '987654321', estado: 'SP', cep: '01310100' })
    expect(buildClientePayload({ kind: 'guest', name: 'John Smith', country: 'US', state: 'NY' }, 'MHC-2').estado).toBe('EX')
  })

  it('conta a receber e recebimento', () => {
    const r = buildContaReceberPayload(
      { source: 'folio', customer_local_id: 'consumer', amount: 1270, issue_date: '2026-11-20', due_date: '2026-11-20', document: 'HBD-1042', description: 'Hospedagem' },
      { code: 'MHR-1', customerCode: 'MHC-consumer', categoryCode: '1.01.01', bankAccountId: '4283901' },
    )
    expect(r).toEqual({
      codigo_lancamento_integracao: 'MHR-1', data_emissao: '20/11/2026', data_vencimento: '20/11/2026', data_previsao: '20/11/2026',
      valor_documento: 1270, codigo_categoria: '1.01.01', numero_documento: 'HBD-1042', observacao: 'Hospedagem',
      codigo_cliente_fornecedor_integracao: 'MHC-consumer', id_conta_corrente: 4283901,
    })
    const withId = buildContaReceberPayload({ source: 'folio', customer_local_id: 'c', amount: 1, issue_date: '2026-11-20', due_date: '2026-11-20' }, { code: 'R', customerOmieId: '5841201', customerCode: 'C', categoryCode: '1' })
    expect(withId.codigo_cliente_fornecedor).toBe(5841201)
    expect(withId).not.toHaveProperty('codigo_cliente_fornecedor_integracao')
    const b = buildRecebimentoPayload({ source: 'folio_payment', receivable_local_id: 'folio:x', amount: 500.5, date: '2026-11-21', method: 'pix' }, { code: 'MHB-1', receivableCode: 'MHR-1', methodLabel: 'Pix' })
    expect(b).toMatchObject({ codigo_baixa_integracao: 'MHB-1', valor: 500.5, data: '21/11/2026', codigo_lancamento_integracao: 'MHR-1' })
  })

  it('classificação de erros', () => {
    expect(omieErrorMessage({ faultstring: 'ERROR: Consumo redundante detectado', faultcode: 'SOAP-ENV:Client-6' }, 'x')).toBe('Consumo redundante detectado')
    expect(isRetryableOmieError(500, 'Consumo redundante detectado')).toBe(true)
    expect(isRetryableOmieError(500, 'Tag [CODIGO_CATEGORIA] não informada')).toBe(false)
    expect(isRetryableOmieError(0, '')).toBe(true)
    expect(isAlreadyExistsOmieError('Lançamento já foi baixado')).toBe(true)
    expect(isAlreadyExistsOmieError('Cliente não cadastrado')).toBe(false)
  })
})
