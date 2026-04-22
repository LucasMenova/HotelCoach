import type { AnnualBudget } from './types'

const year = new Date().getFullYear()

const CATEGORIES = [
  'Alimentação', 'Limpeza', 'Manutenção', 'Jardim/Piscina',
  'Lavanderia', 'Veículos', 'Amenities', 'Eventos', 'Outros',
]

// Orçamento mensal base — derivado do mock mensal atual com variação mensal (+-10%)
const MONTHLY_BASE: Record<string, number> = {
  'Alimentação': 15000,
  'Limpeza': 3000,
  'Manutenção': 5000,
  'Jardim/Piscina': 3000,
  'Lavanderia': 3000,
  'Veículos': 4000,
  'Amenities': 3000,
  'Eventos': 8000,
  'Outros': 6000,
}

function vary(base: number, month: number): number {
  // Dez/Jan sobe 15%, Jul aumenta eventos; Fev/Mar é normal.
  if (month === 11 || month === 0) return Math.round(base * 1.15)
  if (month === 6) return Math.round(base * 1.05)
  return base
}

const today = new Date()
const currentMonth = today.getMonth()

export const annualBudgetMain: AnnualBudget = {
  id: `annual-main-${year}`,
  propertyId: 'alphaville',
  year,
  status: 'pending_approval',
  proposedBy: 'fernanda',
  months: Array.from({ length: 12 }, (_, m) => ({
    month: m,
    categories: CATEGORIES.map(cat => {
      const budgeted = vary(MONTHLY_BASE[cat], m)
      // Apenas meses já transcorridos têm gasto realizado;
      // o mês corrente traz parcial baseado no budget atual do mock.
      let spent = 0
      if (m < currentMonth) {
        // Retroativo: ±5-15% do orçamento, aleatório simulado
        const factor = 0.85 + ((m * 31 + cat.length) % 30) / 100
        spent = Math.round(budgeted * factor)
      } else if (m === currentMonth) {
        // Parcial: aproximadamente 60-90% conforme dia do mês
        const dayOfMonth = today.getDate()
        const daysInMonth = new Date(year, m + 1, 0).getDate()
        const partialFactor = (dayOfMonth / daysInMonth) * (0.85 + ((cat.length * 7) % 20) / 100)
        spent = Math.round(budgeted * partialFactor)
      }
      return { category: cat, budgeted, spent }
    }),
  })),
  capexProvisions: [
    { projectId: 'capex-001', month: currentMonth, amount: 16000 },
    { projectId: 'capex-002', month: Math.min(currentMonth + 2, 11), amount: 85000 },
    { projectId: 'capex-003', month: Math.min(currentMonth + 4, 11), amount: 45000 },
  ],
}

export const annualBudgets: AnnualBudget[] = [annualBudgetMain]
