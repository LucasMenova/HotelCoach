import type { AnnualBudget, Expense, CapexProject } from '@/lib/types'

function formatBR(n: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n)
}

export async function exportAnnualPdf(
  budget: AnnualBudget,
  expenses: Expense[],
  capexProjects: CapexProject[],
  propertyName: string,
) {
  const jsPdfModule: typeof import('jspdf') = await import('jspdf')
  const autoTableModule: typeof import('jspdf-autotable') = await import('jspdf-autotable')
  const autoTable = (autoTableModule.default || (autoTableModule as unknown as { default: typeof autoTableModule }).default) as (doc: InstanceType<typeof jsPdfModule.default>, opts: Record<string, unknown>) => void
  const { default: jsPDF } = jsPdfModule

  const doc = new jsPDF({ unit: 'pt', format: 'a4' })

  // Header
  doc.setFont('times', 'bold')
  doc.setFontSize(22)
  doc.text(`Mobius Hotel — Resumo Financeiro ${budget.year}`, 40, 60)
  doc.setFont('times', 'normal')
  doc.setFontSize(11)
  doc.setTextColor(100, 100, 100)
  doc.text(propertyName, 40, 80)

  // KPI summary
  const yearBudget = budget.months.reduce((s, m) => s + m.categories.reduce((a, c) => a + c.budgeted, 0), 0)
  const yearSpent = budget.months.reduce((s, m) => s + m.categories.reduce((a, c) => a + c.spent, 0), 0)
  const capexTotal = budget.capexProvisions.reduce((s, p) => s + p.amount, 0)

  doc.setFontSize(12)
  doc.setTextColor(30, 30, 30)
  const kpiY = 120
  doc.text(`Orçamento anual: ${formatBR(yearBudget)}`, 40, kpiY)
  doc.text(`Gasto até hoje: ${formatBR(yearSpent)} (${Math.round((yearSpent / Math.max(yearBudget, 1)) * 100)}%)`, 40, kpiY + 18)
  doc.text(`Provisões CAPEX: ${formatBR(capexTotal)}`, 40, kpiY + 36)

  // Monthly matrix table
  const monthLabels = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']
  const categories = budget.months[0]?.categories.map(c => c.category) || []
  const body = categories.map(cat => [
    cat,
    ...budget.months.map(m => {
      const cell = m.categories.find(c => c.category === cat)
      if (!cell) return '—'
      return `${Math.round((cell.spent / Math.max(cell.budgeted, 1)) * 100)}%`
    }),
  ])

  autoTable(doc, {
    startY: kpiY + 66,
    head: [['Categoria', ...monthLabels]],
    body,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [232, 224, 212], textColor: [70, 70, 70], fontStyle: 'bold' },
  })

  // CAPEX section
  const capexStart = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || kpiY + 200
  doc.setFont('times', 'bold')
  doc.setFontSize(14)
  doc.setTextColor(30, 30, 30)
  doc.text('Projetos de Investimento', 40, capexStart + 30)
  doc.setFont('times', 'normal')

  const capexBody = capexProjects.map(p => {
    const linked = expenses.filter(e => e.capexProjectId === p.id).reduce((s, e) => s + e.amount, 0)
    return [p.name, p.status, formatBR(p.totalBudget), formatBR(linked)]
  })
  if (capexBody.length) {
    autoTable(doc, {
      startY: capexStart + 42,
      head: [['Projeto', 'Status', 'Orçado', 'Realizado']],
      body: capexBody,
      theme: 'grid',
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [232, 224, 212], textColor: [70, 70, 70], fontStyle: 'bold' },
    })
  }

  doc.save(`hotel-coach-anual-${budget.year}.pdf`)
}
