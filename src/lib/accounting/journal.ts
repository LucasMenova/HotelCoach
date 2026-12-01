/**
 * Lançamentos contábeis (partidas dobradas) por competência — puro, seguro
 * no cliente e no servidor.
 *
 * Entrada: retorno de accounting_export_facts (migration 125).
 * Saída: um débito e um crédito por linha (padrão "X" — 1 débito : 1 crédito),
 * aceito por Alterdata e Domínio. Regras:
 *
 *   Receita no folio (diária, A&B, extras…)  D Clientes-hóspedes   C Receita[tipo]
 *   Taxa no folio (serviço, turismo, ISS)    D Clientes-hóspedes   C Passivo[taxa]
 *   Valores negativos (desconto, estorno)    partidas invertidas
 *   Pagamento no folio                       D Meio de pagamento   C Clientes-hóspedes
 *   Pagamento "faturado" (city ledger)       D Clientes-empresas   C Clientes-hóspedes
 *   Devolução ao hóspede                     D Clientes-hóspedes   C Meio de pagamento
 *   Venda de A&B no balcão                   D Meio de pagamento   C Receita fb_pos
 *   City ledger: cobrança manual             D Clientes-empresas   C Receita city_ledger_manual
 *   City ledger: recebimento                 D Bancos (bank_transfer) C Clientes-empresas
 *   City ledger: ajuste (−)                  D Descontos           C Clientes-empresas
 *   Tarifa de PSP/adquirente                 D Tarifas             C Meio de pagamento
 *   Despesa                                  D Despesa[categoria]  C Fornecedores
 *   Provisão de tributos (notas emitidas):
 *     Simples:  D (−) Simples  C Simples a recolher        (alíquota efetiva × faturamento)
 *     Demais:   D (−) ISS      C ISS a recolher            (ISS "incluso"; retido → C Clientes)
 *               D (−) PIS/COFINS C PIS/COFINS a recolher
 *   IBS/CBS de 2026 não é provisionado (fase de teste, sem recolhimento —
 *   LC 214/2025, art. 346); fica no índice das notas.
 *
 * Conta sem de-para cai no curinga "*" do grupo e, sem curinga, na conta de
 * suspensão 1.1.9.99 (aviso em `issues`).
 */

export type AccountKind = 'asset' | 'liability' | 'equity' | 'revenue' | 'deduction' | 'expense'

export type Account = { code: string; name: string; kind: AccountKind | string; external_code: string | null; active?: boolean }
export type Mapping = { source_type: string; source_key: string; account_code: string; cost_center?: string | null }

export type AccountingFacts = {
  ok: boolean
  competence: string
  period: { from: string; to: string }
  property?: { id: string; name: string; cnpj: string | null; legal_name: string | null } | null
  tax: { configured: boolean; regime: string; iss_mode: 'included' | 'added'; simples_rate: number; pis_rate: number; cofins_rate: number }
  settings?: { default_history_code?: string; include_tax_provisions?: boolean } | null
  accounts: Account[]
  mappings: Mapping[]
  folio_revenue: { date: string; kind: string; tax_kind: string | null; amount: number; count: number }[]
  folio_receipts: { date: string; method: string; city_ledger: boolean; amount: number; count: number }[]
  folio_refunds: { date: string; method: string; amount: number; count: number }[]
  pos_sales: { date: string; method: string; amount: number; count: number }[]
  city_ledger: { id: string; date: string; source_kind: string; amount: number; account_name: string; document: string | null; description: string }[]
  fees: { date: string; method: string; amount: number; count: number }[]
  expenses: { id: string; date: string; category: string; amount: number; supplier: string | null; description: string }[]
  invoices: InvoiceFact[]
}

export type InvoiceFact = {
  id: string
  doc_type: 'nfse' | 'nfce'
  status: 'issued' | 'cancelled'
  nf_number: string | null
  nf_series: string | null
  issued_at: string
  total: number
  service_amount: number
  iss_amount: number
  iss_retained: boolean
  cbs_amount: number
  ibs_amount: number
  customer_name: string | null
  customer_doc: string | null
  access_key: string | null
  verification_code: string | null
  simulated: boolean
  nfse_standard: string | null
  cancelled_at: string | null
}

export type JournalAccount = { code: string; name: string; external: string }

export type JournalSource =
  | 'folio_revenue'
  | 'folio_tax'
  | 'folio_receipt'
  | 'folio_city_ledger'
  | 'folio_refund'
  | 'pos_sale'
  | 'city_ledger'
  | 'fee'
  | 'expense'
  | 'tax_provision'

export type JournalEntry = {
  date: string // AAAA-MM-DD
  debit: JournalAccount
  credit: JournalAccount
  amount: number
  history: string
  document: string
  source: JournalSource
  costCenter?: string | null
}

export type Journal = {
  competence: string
  entries: JournalEntry[]
  totals: { debit: number; credit: number; count: number; bySource: Record<string, number> }
  issues: string[]
}

export const SUSPENSE_CODE = '1.1.9.99'

function r2(n: number): number {
  const s = n < 0 ? -1 : 1
  return (s * Math.round((Math.abs(n) + Number.EPSILON) * 100)) / 100
}

export function brDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

const KIND_LABEL: Record<string, string> = {
  room: 'Diárias',
  food_beverage: 'Alimentos e bebidas',
  minibar: 'Frigobar',
  laundry: 'Lavanderia',
  service: 'Serviços',
  extra: 'Extras',
  adjustment: 'Ajustes',
  discount: 'Descontos',
}

const TAX_LABEL: Record<string, string> = {
  service_fee: 'Taxa de serviço',
  tourism_tax: 'Taxa de turismo',
  iss: 'ISS destacado',
}

export const METHOD_LABEL: Record<string, string> = {
  cash: 'dinheiro',
  pix: 'Pix',
  bank_transfer: 'transferência',
  boleto: 'boleto',
  card: 'cartão',
  card_credit: 'cartão de crédito',
  card_debit: 'cartão de débito',
  voucher: 'voucher',
  ota_prepaid: 'pré-pago OTA',
  other: 'outros',
}

class Resolver {
  private accounts = new Map<string, Account>()
  private maps = new Map<string, Mapping>()
  issues = new Set<string>()

  constructor(accounts: Account[], mappings: Mapping[]) {
    for (const a of accounts) this.accounts.set(a.code, a)
    for (const m of mappings) this.maps.set(`${m.source_type}:${m.source_key.toLowerCase()}`, m)
  }

  private toJournal(code: string): JournalAccount {
    const a = this.accounts.get(code)
    if (!a) {
      this.issues.add(`Conta ${code} não existe no plano de contas.`)
      return { code, name: code, external: code }
    }
    return { code: a.code, name: a.name, external: a.external_code || a.code }
  }

  get(type: string, key: string | null | undefined): { account: JournalAccount; costCenter: string | null } {
    const k = (key ?? '').toLowerCase()
    const m = this.maps.get(`${type}:${k}`) ?? this.maps.get(`${type}:*`)
    if (!m) {
      this.issues.add(`Sem conta para ${type} "${key ?? ''}": usando ${SUSPENSE_CODE} (valores a classificar).`)
      return { account: this.toJournal(SUSPENSE_CODE), costCenter: null }
    }
    if (!this.maps.has(`${type}:${k}`) && m.account_code === SUSPENSE_CODE) {
      this.issues.add(`Sem conta para ${type} "${key ?? ''}": lançado em ${SUSPENSE_CODE} (valores a classificar).`)
    }
    return { account: this.toJournal(m.account_code), costCenter: m.cost_center ?? null }
  }
}

export type BuildOptions = { includeTaxProvisions?: boolean }

export function buildJournal(facts: AccountingFacts, opts: BuildOptions = {}): Journal {
  const res = new Resolver(facts.accounts ?? [], facts.mappings ?? [])
  const entries: JournalEntry[] = []
  const lastDay = facts.period?.to ?? `${facts.competence}-28`

  const push = (
    date: string,
    debit: { account: JournalAccount; costCenter: string | null },
    credit: { account: JournalAccount; costCenter: string | null },
    amount: number,
    history: string,
    document: string,
    source: JournalSource,
  ) => {
    const v = r2(amount)
    if (!v) return
    // Valor negativo inverte as partidas (estorno/desconto).
    const [d, c] = v > 0 ? [debit, credit] : [credit, debit]
    entries.push({
      date: date.slice(0, 10),
      debit: d.account,
      credit: c.account,
      amount: Math.abs(v),
      history: history.slice(0, 200),
      document: document.slice(0, 40),
      source,
      costCenter: d.costCenter ?? c.costCenter ?? null,
    })
  }

  const guests = () => res.get('control', 'receivable_guests')
  const companies = () => res.get('control', 'receivable_companies')

  for (const r of facts.folio_revenue ?? []) {
    const day = brDate(r.date)
    if (r.kind === 'tax') {
      const label = TAX_LABEL[r.tax_kind ?? ''] ?? 'Taxas'
      push(r.date, guests(), res.get('tax', r.tax_kind), r.amount, `${label} lançada nos folios em ${day}`, `FOLIOS ${day}`, 'folio_tax')
    } else {
      const label = KIND_LABEL[r.kind] ?? r.kind
      push(r.date, guests(), res.get('revenue', r.kind), r.amount, `${label} lançadas nos folios em ${day}`, `FOLIOS ${day}`, 'folio_revenue')
    }
  }

  for (const p of facts.folio_receipts ?? []) {
    const day = brDate(p.date)
    if (p.city_ledger) {
      push(p.date, companies(), guests(), p.amount, `Folios faturados para empresas em ${day}`, `FAT ${day}`, 'folio_city_ledger')
    } else {
      push(p.date, res.get('payment_method', p.method), guests(), p.amount,
        `Recebimento de hóspedes (${METHOD_LABEL[p.method] ?? p.method}) em ${day}`, `REC ${day}`, 'folio_receipt')
    }
  }

  for (const p of facts.folio_refunds ?? []) {
    const day = brDate(p.date)
    push(p.date, guests(), res.get('payment_method', p.method), p.amount,
      `Devolução a hóspedes (${METHOD_LABEL[p.method] ?? p.method}) em ${day}`, `DEV ${day}`, 'folio_refund')
  }

  for (const p of facts.pos_sales ?? []) {
    const day = brDate(p.date)
    push(p.date, res.get('payment_method', p.method), res.get('revenue', 'fb_pos'), p.amount,
      `Vendas de A&B no balcão (${METHOD_LABEL[p.method] ?? p.method}) em ${day}`, `PDV ${day}`, 'pos_sale')
  }

  for (const c of facts.city_ledger ?? []) {
    const doc = `CL ${c.id.slice(-10)}`
    if (c.source_kind === 'payment') {
      push(c.date, res.get('payment_method', 'bank_transfer'), companies(), -c.amount, `Recebimento de ${c.account_name}`, doc, 'city_ledger')
    } else if (c.source_kind === 'adjustment' && c.amount < 0) {
      push(c.date, res.get('revenue', 'discount'), companies(), -c.amount, `Ajuste a ${c.account_name}: ${c.description}`, doc, 'city_ledger')
    } else {
      push(c.date, companies(), res.get('revenue', 'city_ledger_manual'), c.amount, `Cobrança a ${c.account_name}: ${c.description}`, doc, 'city_ledger')
    }
  }

  for (const f of facts.fees ?? []) {
    const day = brDate(f.date)
    push(f.date, res.get('fee', 'acquirer_fees'), res.get('payment_method', f.method), f.amount,
      `Tarifas de ${METHOD_LABEL[f.method] ?? f.method} em ${day}`, `TAR ${day}`, 'fee')
  }

  for (const e of facts.expenses ?? []) {
    push(e.date, res.get('expense_category', e.category), res.get('control', 'payable_suppliers'), e.amount,
      `${e.description}${e.supplier ? ` · ${e.supplier}` : ''}`, `DESP ${e.id.slice(-12)}`, 'expense')
  }

  const include = opts.includeTaxProvisions ?? facts.settings?.include_tax_provisions ?? true
  if (include) {
    const issued = (facts.invoices ?? []).filter((i) => i.status === 'issued')
    const comp = facts.competence
    if (facts.tax.regime === 'simples_nacional' || facts.tax.regime === 'mei') {
      const base = issued.reduce((a, i) => a + (i.doc_type === 'nfse' ? i.service_amount : i.total), 0)
      const rate = facts.tax.simples_rate || 0
      push(lastDay, res.get('fiscal', 'simples_expense'), res.get('fiscal', 'simples_payable'), (base * rate) / 100,
        `Provisão do Simples Nacional ${comp} (${String(rate).replace('.', ',')}% sobre notas emitidas)`, `DAS ${comp}`, 'tax_provision')
    } else {
      if (facts.tax.iss_mode !== 'added') {
        const own = issued.filter((i) => i.doc_type === 'nfse' && !i.iss_retained).reduce((a, i) => a + i.iss_amount, 0)
        const retained = issued.filter((i) => i.doc_type === 'nfse' && i.iss_retained).reduce((a, i) => a + i.iss_amount, 0)
        push(lastDay, res.get('fiscal', 'iss_expense'), res.get('fiscal', 'iss_payable'), own, `ISS sobre NFS-e emitidas ${comp}`, `ISS ${comp}`, 'tax_provision')
        push(lastDay, res.get('fiscal', 'iss_expense'), guests(), retained, `ISS retido pelos tomadores ${comp}`, `ISSRET ${comp}`, 'tax_provision')
      }
      const base = issued.reduce((a, i) => a + (i.doc_type === 'nfse' ? i.service_amount : i.total), 0)
      push(lastDay, res.get('fiscal', 'pis_expense'), res.get('fiscal', 'pis_payable'), (base * (facts.tax.pis_rate || 0)) / 100,
        `PIS sobre faturamento ${comp}`, `PIS ${comp}`, 'tax_provision')
      push(lastDay, res.get('fiscal', 'cofins_expense'), res.get('fiscal', 'cofins_payable'), (base * (facts.tax.cofins_rate || 0)) / 100,
        `COFINS sobre faturamento ${comp}`, `COFINS ${comp}`, 'tax_provision')
    }
  }

  entries.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1))
  const total = r2(entries.reduce((a, e) => a + e.amount, 0))
  const bySource: Record<string, number> = {}
  for (const e of entries) bySource[e.source] = r2((bySource[e.source] ?? 0) + e.amount)
  return {
    competence: facts.competence,
    entries,
    totals: { debit: total, credit: total, count: entries.length, bySource },
    issues: Array.from(res.issues),
  }
}

/** Saldo por conta (débitos − créditos) — útil para conferência na tela. */
export function trialBalance(entries: JournalEntry[]): { code: string; name: string; debit: number; credit: number; balance: number }[] {
  const map = new Map<string, { code: string; name: string; debit: number; credit: number }>()
  for (const e of entries) {
    const d = map.get(e.debit.code) ?? { code: e.debit.code, name: e.debit.name, debit: 0, credit: 0 }
    d.debit = r2(d.debit + e.amount)
    map.set(e.debit.code, d)
    const c = map.get(e.credit.code) ?? { code: e.credit.code, name: e.credit.name, debit: 0, credit: 0 }
    c.credit = r2(c.credit + e.amount)
    map.set(e.credit.code, c)
  }
  return Array.from(map.values())
    .map((x) => ({ ...x, balance: r2(x.debit - x.credit) }))
    .sort((a, b) => a.code.localeCompare(b.code))
}
