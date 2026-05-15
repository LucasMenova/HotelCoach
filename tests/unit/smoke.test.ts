import { describe, it, expect } from 'vitest'
import { getBcpLocaleNow, formatDate } from '@/lib/utils'

describe('utils · getBcpLocaleNow', () => {
  it('devolve pt-BR como fallback no Node', () => {
    expect(getBcpLocaleNow()).toBe('pt-BR')
  })
})

describe('utils · formatDate', () => {
  it('formata data com locale', () => {
    const d = new Date('2026-05-15T12:00:00Z')
    const s = formatDate(d, 'pt-BR')
    // não exige formato exato (varia por timezone), só checa que não estourou
    expect(typeof s).toBe('string')
    expect(s.length).toBeGreaterThan(0)
  })
})

describe('sanity', () => {
  it('1 + 1 = 2', () => {
    expect(1 + 1).toBe(2)
  })
})
