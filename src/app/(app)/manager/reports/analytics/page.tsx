'use client'

/**
 * /manager/reports/analytics — Dashboard analítico (Sprint 4C)
 *
 * KPIs:
 *   - RevPAR (Revenue per Available Room)
 *   - ADR    (Average Daily Rate)
 *   - Ocupação % no período
 *
 * Gráficos:
 *   - Ocupação histórica mês-a-mês (line + bar)
 *   - Receita por canal (bar horizontal)
 *   - Cancelamentos / no-shows (donut)
 *
 * Tabelas:
 *   - Top hóspedes (com export CSV/PDF)
 *
 * Período padrão: últimos 30 dias. Botões de range rápido.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  TrendingUp, BedDouble, Percent, Download, FileText,
  Calendar, Users, AlertCircle,
} from 'lucide-react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  LineChart, Line, PieChart, Pie, Cell, Legend,
} from 'recharts'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { exportCsv, exportPdf } from '@/lib/export'

const CHART_COLORS = ['#3E5435', '#CC8B62', '#A66B47', '#6B6B5F', '#C9D0BD', '#1C1C17']

const fmtBRL = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const fmtPct = (n: number) => `${n.toFixed(1)}%`
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

type RevparData = {
  revpar: number; adr: number; occupancy_pct: number
  total_revenue: number; room_nights_sold: number
  room_nights_available: number; period_days: number
}

type MonthRow = {
  month: string; month_label: string
  revenue: number; room_nights_sold: number
  occupancy_pct: number; adr: number; revpar: number
}

type GuestRow = {
  guest_id: string; full_name: string; email: string | null
  stays: number; nights: number; total_spent: number
}

type ChannelRow = {
  channel: string; reservations: number; revenue: number; pct: number
}

type CancelStats = {
  total: number; confirmed: number; checked_in: number; checked_out: number
  cancelled: number; no_show: number
  cancellation_rate_pct: number; no_show_rate_pct: number
}

const RANGES = [
  { id: '7d',   label: '7 dias' },
  { id: '30d',  label: '30 dias' },
  { id: '90d',  label: '90 dias' },
  { id: 'mtd',  label: 'Mês' },
  { id: 'ytd',  label: 'Ano' },
]

function getDateRange(rangeId: string): { start: string; end: string } {
  const today = new Date(); today.setHours(0,0,0,0)
  const end = new Date(today)
  const start = new Date(today)
  switch (rangeId) {
    case '7d':  start.setDate(today.getDate() - 6); break
    case '30d': start.setDate(today.getDate() - 29); break
    case '90d': start.setDate(today.getDate() - 89); break
    case 'mtd': start.setDate(1); break
    case 'ytd': start.setMonth(0, 1); break
  }
  return { start: ymd(start), end: ymd(end) }
}

export default function AnalyticsPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [range, setRange] = useState('30d')
  const [loading, setLoading] = useState(true)
  const [revpar, setRevpar] = useState<RevparData | null>(null)
  const [history, setHistory] = useState<MonthRow[]>([])
  const [guests, setGuests] = useState<GuestRow[]>([])
  const [channels, setChannels] = useState<ChannelRow[]>([])
  const [cancels, setCancels] = useState<CancelStats | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const { start, end } = getDateRange(range)
    const year = new Date().getFullYear()

    const [a, b, c, d, e] = await Promise.all([
      supabase.rpc('analytics_revpar_adr', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
      supabase.rpc('analytics_occupancy_history', { p_property_id: propertyId, p_year: year }),
      supabase.rpc('analytics_top_guests', { p_property_id: propertyId, p_limit: 10, p_order_by: 'spend' }),
      supabase.rpc('analytics_revenue_by_channel', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
      supabase.rpc('analytics_cancellations', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
    ])

    if (a.data?.ok) setRevpar(a.data)
    if (b.data?.ok) setHistory(b.data.months ?? [])
    if (c.data?.ok) setGuests(c.data.guests ?? [])
    if (d.data?.ok) setChannels(d.data.channels ?? [])
    if (e.data?.ok) setCancels(e.data)

    setLoading(false)
  }, [propertyId, authLoading, currentUser, range])

  usePageBootstrap(load, setLoading)

  const cancelData = useMemo(() => {
    if (!cancels) return []
    return [
      { name: 'Confirmadas',  value: cancels.confirmed },
      { name: 'Check-in',     value: cancels.checked_in },
      { name: 'Check-out',    value: cancels.checked_out },
      { name: 'Canceladas',   value: cancels.cancelled },
      { name: 'No-show',      value: cancels.no_show },
    ].filter(x => x.value > 0)
  }, [cancels])

  const downloadGuestsCsv = () => {
    exportCsv(
      guests.map(g => ({
        Nome: g.full_name,
        Email: g.email ?? '',
        Estadias: g.stays,
        Noites: g.nights,
        'Gasto total (R$)': Number(g.total_spent).toFixed(2),
      })),
      `top-hospedes-${ymd(new Date())}`,
    )
  }
  const downloadGuestsPdf = () => {
    exportPdf({
      title: 'Top Hóspedes',
      subtitle: `${currentProperty?.name ?? ''} · ${range}`,
      rows: guests.map(g => ({
        Nome: g.full_name,
        Email: g.email ?? '',
        Estadias: g.stays,
        Noites: g.nights,
        'Gasto total': fmtBRL(Number(g.total_spent)),
      })),
      filename: `top-hospedes-${ymd(new Date())}`,
    })
  }

  return (
    <div className="page-enter">
      <Header title="Relatórios analíticos" />
      <div className="mx-auto max-w-7xl px-6 md:px-10 py-6 space-y-6">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-3xl text-ink-700 dark:text-bone-50">Relatórios</h1>
            <p className="kicker text-ink-400 dark:text-bone-300 mt-1">
              RevPAR · ADR · Ocupação · Receita por canal
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {RANGES.map(r => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                className={`px-3 py-1.5 text-xs rounded-full border ${
                  range === r.id
                    ? 'bg-sage-500 text-bone-50 border-sage-500'
                    : 'bg-white dark:bg-ink-600 border-bone-300 dark:border-ink-500 text-ink-700 dark:text-bone-50'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <KpiCard
            icon={<TrendingUp size={18} strokeWidth={1.5} />}
            label="RevPAR"
            value={revpar ? fmtBRL(revpar.revpar) : '—'}
            sub={revpar ? `${revpar.period_days} dias · ${fmtBRL(revpar.total_revenue)} total` : ''}
            loading={loading}
          />
          <KpiCard
            icon={<BedDouble size={18} strokeWidth={1.5} />}
            label="ADR"
            value={revpar ? fmtBRL(revpar.adr) : '—'}
            sub={revpar ? `${revpar.room_nights_sold} room nights vendidos` : ''}
            loading={loading}
          />
          <KpiCard
            icon={<Percent size={18} strokeWidth={1.5} />}
            label="Ocupação"
            value={revpar ? fmtPct(revpar.occupancy_pct) : '—'}
            sub={revpar ? `${revpar.room_nights_sold}/${revpar.room_nights_available} noites` : ''}
            loading={loading}
          />
        </div>

        {/* Histórico mensal */}
        <div className="card-luxury p-6">
          <h2 className="font-display text-lg text-ink-700 dark:text-bone-50 mb-4">
            Ocupação mensal (ano corrente)
          </h2>
          <div style={{ height: 320 }}>
            <ResponsiveContainer>
              <LineChart data={history} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E3DA" />
                <XAxis dataKey="month_label" stroke="#9C9C8E" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="left" stroke="#9C9C8E" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="right" orientation="right" stroke="#9C9C8E" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{ background: '#FBF9F5', border: '1px solid #E6E3DA', borderRadius: 10 }}
                  formatter={(v: number, name: string) =>
                    name === 'occupancy_pct' ? [`${v}%`, 'Ocupação'] :
                    name === 'revenue' ? [fmtBRL(v), 'Receita'] :
                    [v, name]
                  }
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line yAxisId="left" type="monotone" dataKey="occupancy_pct" stroke={CHART_COLORS[0]} name="Ocupação %" />
                <Line yAxisId="right" type="monotone" dataKey="revenue" stroke={CHART_COLORS[1]} name="Receita" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Receita por canal + Status reservas */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="card-luxury p-6">
            <h2 className="font-display text-lg text-ink-700 dark:text-bone-50 mb-4">Receita por canal</h2>
            {channels.length === 0 ? (
              <div className="text-sm text-ink-400">Sem reservas no período.</div>
            ) : (
              <div style={{ height: 280 }}>
                <ResponsiveContainer>
                  <BarChart data={channels} layout="vertical" margin={{ top: 8, right: 16, left: 16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E6E3DA" />
                    <XAxis type="number" stroke="#9C9C8E" tick={{ fontSize: 11 }} tickFormatter={(v) => `R$${(v/1000).toFixed(0)}k`} />
                    <YAxis type="category" dataKey="channel" stroke="#9C9C8E" tick={{ fontSize: 11 }} width={100} />
                    <Tooltip
                      contentStyle={{ background: '#FBF9F5', border: '1px solid #E6E3DA', borderRadius: 10 }}
                      formatter={(v: number) => [fmtBRL(v), 'Receita']}
                    />
                    <Bar dataKey="revenue" fill={CHART_COLORS[0]} radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="card-luxury p-6">
            <h2 className="font-display text-lg text-ink-700 dark:text-bone-50 mb-4">Status das reservas</h2>
            {cancelData.length === 0 ? (
              <div className="text-sm text-ink-400">Sem reservas no período.</div>
            ) : (
              <div style={{ height: 280 }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={cancelData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={50}
                      outerRadius={90}
                      paddingAngle={2}
                    >
                      {cancelData.map((_, i) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
            {cancels && (
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="kicker text-ink-400">Cancelamento</div>
                  <div className="text-ink-700 dark:text-bone-50">{fmtPct(cancels.cancellation_rate_pct)}</div>
                </div>
                <div>
                  <div className="kicker text-ink-400">No-show</div>
                  <div className="text-ink-700 dark:text-bone-50">{fmtPct(cancels.no_show_rate_pct)}</div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Top hóspedes */}
        <div className="card-luxury p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-lg text-ink-700 dark:text-bone-50">Top hóspedes</h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={downloadGuestsCsv}
                className="cc-btn-secondary inline-flex items-center gap-2 px-3 py-1.5 text-xs"
              >
                <Download size={12} strokeWidth={1.5} />
                CSV
              </button>
              <button
                type="button"
                onClick={downloadGuestsPdf}
                className="cc-btn-secondary inline-flex items-center gap-2 px-3 py-1.5 text-xs"
              >
                <FileText size={12} strokeWidth={1.5} />
                PDF
              </button>
            </div>
          </div>
          {guests.length === 0 ? (
            <div className="text-sm text-ink-400">Sem hóspedes no período.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-ink-400">
                  <tr className="border-b border-bone-200 dark:border-ink-500">
                    <th className="text-left py-2 pr-3">Hóspede</th>
                    <th className="text-left py-2 pr-3">Email</th>
                    <th className="text-right py-2 pr-3">Estadias</th>
                    <th className="text-right py-2 pr-3">Noites</th>
                    <th className="text-right py-2">Gasto total</th>
                  </tr>
                </thead>
                <tbody>
                  {guests.map(g => (
                    <tr key={g.guest_id} className="border-b border-bone-100 dark:border-ink-600">
                      <td className="py-2 pr-3 text-ink-700 dark:text-bone-50">{g.full_name}</td>
                      <td className="py-2 pr-3 text-ink-400">{g.email ?? '—'}</td>
                      <td className="py-2 pr-3 text-right">{g.stays}</td>
                      <td className="py-2 pr-3 text-right">{g.nights}</td>
                      <td className="py-2 text-right font-medium">{fmtBRL(Number(g.total_spent))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function KpiCard({
  icon, label, value, sub, loading,
}: { icon: React.ReactNode; label: string; value: string; sub: string; loading: boolean }) {
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center gap-2 text-ink-400 mb-2">
        {icon}
        <span className="kicker">{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 dark:text-bone-50">
        {loading ? '…' : value}
      </div>
      {sub && <div className="kicker text-ink-400 mt-2">{sub}</div>}
    </div>
  )
}
