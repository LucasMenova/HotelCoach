'use client'

/**
 * Network Dashboard — multi-property roll-up.
 *
 * Agrega TODAS as propriedades onde o user logado tem membership.
 * Usado quando o gerente é manager em N hotéis (rede pequena/média).
 *
 * Backend: network_dashboard + network_compare (migration 086).
 */

import { useCallback, useEffect, useState } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import {
  Building2, BedDouble, TrendingUp, Wallet, Users, MapPin,
  Star, ChevronRight, Activity, Calendar,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  total_properties: number
  active_properties: number
  total_rooms: number
  in_house_now: number
  reservations_30d: number
  revenue_30d: number
  revenue_ytd: number
  avg_adr: number
  avg_occupancy_pct: number
}

type PropertyRow = {
  id: string
  name: string
  location: string
  stars: number
  total_rooms: number
  in_house: number
  revenue_30d: number
  revenue_ytd: number
  reservations_30d: number
  adr_30d: number
  occupancy_pct: number
  revpar: number
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function formatBRLshort(v: number): string {
  if (Math.abs(v) >= 1000000) return `R$ ${(v / 1000000).toFixed(1)}M`
  if (Math.abs(v) >= 1000)    return `R$ ${(v / 1000).toFixed(1)}k`
  return formatBRL(v)
}

export default function NetworkPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [properties, setProperties] = useState<PropertyRow[]>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const [dRes, cRes] = await Promise.all([
      supabase.rpc('network_dashboard'),
      supabase.rpc('network_compare'),
    ])
    if (!dRes.error) setDashboard(dRes.data as Dashboard)
    if (!cRes.error) {
      const r = cRes.data as { ok: boolean; properties: PropertyRow[] } | null
      setProperties(r?.properties ?? [])
    }
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const isSinglProperty = dashboard && dashboard.total_properties <= 1

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.network', 'Rede de hotéis')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Rede de hotéis
          </h1>
          <p className="text-sm text-ink-400">
            {dashboard ? (
              <>
                {dashboard.total_properties} {dashboard.total_properties === 1 ? 'propriedade' : 'propriedades'} ·
                {' '}{dashboard.total_rooms} quartos no total ·
                {' '}{dashboard.in_house_now} hóspede{dashboard.in_house_now === 1 ? '' : 's'} em casa agora
              </>
            ) : 'Visão consolidada das propriedades onde você é gerente'}
          </p>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando rede…</div>
        ) : !dashboard ? (
          <div className="py-10 text-center text-sm text-ink-400">Sem dados disponíveis</div>
        ) : (
          <>
            {isSinglProperty && (
              <div className="card-luxury p-3 border-l-4 border-l-clay-300 text-xs text-ink-500">
                Você gerencia 1 propriedade. Esta tela ganha utilidade quando você
                gerencia 2+ — KPIs cruzados, comparação direta de performance.
              </div>
            )}

            {/* KPIs agregados */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KPI icon={<Building2 size={14} strokeWidth={1.5} />}
                label="Propriedades"
                value={dashboard.total_properties}
                hint={`${dashboard.active_properties} ativas`} />
              <KPI icon={<BedDouble size={14} strokeWidth={1.5} />}
                label="Quartos na rede"
                value={dashboard.total_rooms}
                hint={`${dashboard.in_house_now} ocupados agora`} />
              <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                label="Ocupação média 30d"
                value={`${dashboard.avg_occupancy_pct}%`}
                tone={dashboard.avg_occupancy_pct >= 60 ? 'success' :
                      dashboard.avg_occupancy_pct >= 40 ? 'attention' : 'alert'} />
              <KPI icon={<TrendingUp size={14} strokeWidth={1.5} />}
                label="ADR médio"
                value={formatBRLshort(dashboard.avg_adr)}
                hint="média 30 dias" />
            </div>

            {/* Receita agregada */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                label="Receita 30 dias"
                value={formatBRLshort(dashboard.revenue_30d)}
                tone="success" />
              <KPI icon={<Calendar size={14} strokeWidth={1.5} />}
                label="Receita YTD"
                value={formatBRLshort(dashboard.revenue_ytd)}
                hint="acumulado no ano" />
              <KPI icon={<Users size={14} strokeWidth={1.5} />}
                label="Reservas 30 dias"
                value={dashboard.reservations_30d}
                hint="todas as propriedades" />
            </div>

            {/* Chart comparativo de receita */}
            {properties.length > 1 && (
              <div className="card-luxury p-5">
                <h2 className="font-display text-base text-ink-700 mb-4">Receita por hotel · 30 dias</h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={properties} layout="vertical" margin={{ left: 30 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E3D8C3" horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 11, fill: '#AC9E83' }}
                        axisLine={false} tickLine={false}
                        tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                      <YAxis type="category" dataKey="name"
                        tick={{ fontSize: 11, fill: '#AC9E83' }} axisLine={false} tickLine={false}
                        width={140} />
                      <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E3D8C3', backgroundColor: '#F7F2E8', fontSize: 12 }}
                        formatter={(v: number) => formatBRL(v)} />
                      <Bar dataKey="revenue_30d" fill="#1F5C5E" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Tabela comparativa */}
            <div>
              <h2 className="font-display text-base text-ink-700 mb-3">Comparativo por hotel</h2>
              <div className="card-luxury overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-bone-50 border-b border-bone-200">
                    <tr>
                      <th className="text-left px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Hotel</th>
                      <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Quartos</th>
                      <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Em casa</th>
                      <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Ocupação</th>
                      <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">ADR</th>
                      <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">RevPAR</th>
                      <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita 30d</th>
                      <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita YTD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {properties.map(p => {
                      const isCurrent = currentProperty?.id === p.id
                      return (
                        <tr key={p.id} className={cn(
                          'border-b border-bone-100 last:border-0 hover:bg-bone-50',
                          isCurrent && 'bg-sage-50/40'
                        )}>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <div>
                                <div className="font-medium text-ink-700 inline-flex items-center gap-1.5">
                                  {p.name}
                                  {isCurrent && (
                                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-sage-100 text-sage-700 border border-sage-200">
                                      atual
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-ink-500 inline-flex items-center gap-1">
                                  <MapPin size={10} strokeWidth={1.5} />
                                  {p.location}
                                  {p.stars > 0 && (
                                    <span className="ml-2 inline-flex items-center text-clay-400">
                                      {Array.from({ length: p.stars }).map((_, i) => (
                                        <Star key={i} size={10} strokeWidth={1.5} fill="#D9621C" />
                                      ))}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-center text-ink-700">{p.total_rooms}</td>
                          <td className="px-3 py-3 text-center">
                            <span className={cn(
                              'inline-block px-2 py-0.5 rounded-full text-xs',
                              p.in_house > 0 ? 'bg-sage-50 text-sage-700' : 'text-ink-400'
                            )}>
                              {p.in_house}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <span className={cn('font-medium',
                              p.occupancy_pct >= 60 ? 'text-sage-700' :
                              p.occupancy_pct >= 40 ? 'text-clay-500' :
                              'text-clay-700'
                            )}>
                              {p.occupancy_pct}%
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right text-ink-700">{formatBRLshort(p.adr_30d)}</td>
                          <td className="px-3 py-3 text-right text-ink-700 font-medium">{formatBRLshort(p.revpar)}</td>
                          <td className="px-3 py-3 text-right text-ink-700 font-medium">{formatBRLshort(p.revenue_30d)}</td>
                          <td className="px-3 py-3 text-right text-ink-500">{formatBRLshort(p.revenue_ytd)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function KPI({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-clay-700' :
              'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400">
        {icon}<span>{label}</span>
      </div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}
