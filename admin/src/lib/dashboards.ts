// Shared helpers for the domain dashboards.

import { createServiceClient } from '@/lib/supabase-server'

export async function loadPropertyOptions(): Promise<
  Array<{ id: string; name: string }>
> {
  const svc = createServiceClient()
  const { data } = await svc.from('properties').select('id, name').order('name')
  return (data ?? []) as Array<{ id: string; name: string }>
}

export function formatBRL(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function formatNumber(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—'
  return v.toLocaleString('pt-BR')
}

export function formatDeltaPct(v: number | null): {
  label: string
  tone: 'passive' | 'alert' | 'default'
} {
  if (v === null) return { label: 'sem comparação', tone: 'default' }
  const sign = v > 0 ? '+' : ''
  // For spend, growth is "alert" (we spent more); decline is "passive" (saved)
  return {
    label: `${sign}${v}% vs. 30d anteriores`,
    tone: v > 0 ? 'alert' : v < 0 ? 'passive' : 'default',
  }
}
