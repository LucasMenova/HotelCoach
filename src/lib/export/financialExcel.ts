import type { AnnualBudget, Expense, CapexProject } from '@/lib/types'

const MONTHS = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']

export async function exportAnnualExcel(
  budget: AnnualBudget,
  expenses: Expense[],
  capexProjects: CapexProject[],
  propertyName: string,
) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()

  // Sheet 1 — Annual matrix (categorias × meses, realizado + orçado)
  const categories = budget.months[0]?.categories.map(c => c.category) || []
  const matrixRows: (string | number)[][] = []
  matrixRows.push(['Categoria', ...MONTHS.flatMap(m => [`${m} realizado`, `${m} orçado`]), 'Total realizado', 'Total orçado'])
  for (const cat of categories) {
    const row: (string | number)[] = [cat]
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
  const ws1 = XLSX.utils.aoa_to_sheet(matrixRows)
  XLSX.utils.book_append_sheet(wb, ws1, 'Matriz')

  // Sheet 2 — Despesas detalhadas
  const detail = [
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
  const ws2 = XLSX.utils.aoa_to_sheet(detail)
  XLSX.utils.book_append_sheet(wb, ws2, 'Despesas')

  // Sheet 3 — CAPEX
  const capex = [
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
  const ws3 = XLSX.utils.aoa_to_sheet(capex)
  XLSX.utils.book_append_sheet(wb, ws3, 'CAPEX')

  XLSX.writeFile(wb, `hotel-coach-anual-${budget.year}.xlsx`)
}
