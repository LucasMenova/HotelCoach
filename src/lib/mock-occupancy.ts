import type { OccupancyLog } from './types'

// Generate current-month occupancy logs for the primary residence.
// ~12 days occupied (2 guest stays), rest empty.
const today = new Date()
const year = today.getFullYear()
const month = today.getMonth()

function makeDate(day: number) {
  return new Date(year, month, day)
}

function day(propertyId: string, d: number, status: OccupancyLog['status'], guestCount?: number, notes?: string): OccupancyLog {
  return {
    id: `${propertyId}-occ-${year}-${month + 1}-${d}`,
    propertyId,
    date: makeDate(d),
    status,
    guestCount,
    notes,
  }
}

export const occupancyLogs: OccupancyLog[] = [
  // Residência Principal — stay 1: dias 3 a 8
  ...Array.from({ length: 6 }, (_, i) => day('alphaville', 3 + i, 'occupied', 4, i === 0 ? 'Família Almeida — chegada' : undefined)),
  // dias 9-13 vazios
  // Residência Principal — stay 2: dias 14 a 19
  ...Array.from({ length: 6 }, (_, i) => day('alphaville', 14 + i, 'occupied', 2, i === 0 ? 'Casal Clara/Rafael volta' : undefined)),
  // Casa de Praia — stay de 3 dias no meio do mês
  ...Array.from({ length: 3 }, (_, i) => day('buzios', 16 + i, 'occupied', 4, i === 0 ? 'Visita amigos convidados' : undefined)),
]
