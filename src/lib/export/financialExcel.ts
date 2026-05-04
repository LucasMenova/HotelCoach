/**
 * Export financeiro anual.
 *
 * Antes usava `xlsx` (CVE high · prototype pollution + ReDoS sem fix). Migrado
 * pra gerar 3 CSVs separados (matriz, despesas, capex) — abrem direto no Excel
 * com encoding UTF-8 BOM e funcionam em LibreOffice/Numbers/Sheets.
 *
 * Mantida API: `exportAnnualExcel(budget, expenses, capex, propertyName)`.
 */
import type { AnnualBudget, Expense, CapexProject } from '@/lib/types'

const MONTHS = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']

function escapeCsv(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = typeof value === 'string' ? value : String(value)
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

function rowsToCsv(rows: Array<Array<string | number>>): string {
  const body = rows.map(r => r.map(escapeCsv).join(',')).join('\r\n')
  return '﻿' + body  // BOM UTF-8 pro Excel respeitar acentos
}

function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 100)
}

export async function exportAnnualExcel(
  budget: AnnualBudget,
  expenses: Expense[],
  capexProjects: CapexProject[],
  _propertyName: string,
) {
  const year = budget.year

  // ─── 1. Matriz anual (categorias × meses) ─────────────────────────
  const categories = budget.months[0]?.categories.map(c => c.category) || []
  const matrixRows: Array<Array<string | number>> = []
  matrixRows.push([
    'Categoria',
    ...MONTHS.flatMap(m => [`${m} realizado`, `${m} orçado`]),
    'Total realizado',
    'Total orçado',
  ])
  for (const cat of categories) {
    const row: Array<string | number> = [cat]
    let totalSpent = 0
    let totalBudgeted = 0
    for (const m of budget.months) {
      const cell = m.categories.find(c => c.category === cat)
      row.push(cell?.spent || 0, cell?.budgeted || 0)
      totalSpent += cell?.spent || 0
      totalBudgeted += cell?.budgeted || 0
    }
    row.push(totalSpent, totalBudgeted)
    matrixRows.push(row)
  }
  downloadCsv(rowsToCsv(matrixRows), `domus-anual-${year}-matriz.csv`)

  // ─── 2. Despesas detalhadas ───────────────────────────────────────
  const detailRows: Array<Array<string | number>> = [
    ['ID', 'Data', 'Categoria', 'Descrição', 'Fornecedor', 'Valor', 'Tipo', 'Projeto CAPEX', 'Hóspede'],
    ...expenses.map(e => [
      e.id,
      new Date(e.date).toISOString().slice(0, 10),
      e.category,
      e.description,
      e.supplierName || '',
      e.amount,
      e.expenseType,
      e.capexProjectId || '',
      e.isGuestRelated ? 'sim' : '',
    ]),
  ]
  downloadCsv(rowsToCsv(detailRows), `domus-anual-${year}-despesas.csv`)

  // ─── 3. CAPEX ──────────────────────────────────────────────────────
  const capexRows: Array<Array<string | number>> = [
    ['ID', 'Nome', 'Status', 'Orçado', 'Realizado', 'Início', 'Previsão', 'Payback (meses)', 'Business case'],
    ...capexProjects.map(p => {
      const realized = expenses.filter(e => e.capexProjectId === p.id).reduce((s, e) => s + e.amount, 0)
      return [
        p.id,
        p.name,
        p.status,
        p.totalBudget,
        realized,
        new Date(p.startDate).toISOString().slice(0, 10),
        new Date(p.expectedEndDate).toISOString().slice(0, 10),
        p.paybackMonths ?? '',
        p.businessCase,
      ]
    }),
  ]
  downloadCsv(rowsToCsv(capexRows), `domus-anual-${year}-capex.csv`)
}
