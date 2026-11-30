'use client'

/**
 * F&B Reports — Sprint 30.
 *
 * Sales, CMV, Server performance, payment methods.
 */
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from 'recharts'
import {
  ArrowLeft, Wallet, Activity, Users, ChefHat, TrendingUp,
  AlertTriangle, Award, Clock,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Sales = {
  ok: boolean; from: string; to: string;
  total_revenue: number; total_orders: number; total_items: number; total_pax: number;
  avg_ticket: number; avg_per_person: number;
  daily: Array<{ date: string; revenue: number; orders: number; pax: number }>;
  top_items: Array<{ name: string; qty: number; revenue: number }>;
  hours: Array<{ hour: number; revenue: number; orders: number }>;
}
type CMV = {
  ok: boolean; revenue: number; cost: number; gross_profit: number; margin_pct: number;
  by_category: Array<{ category: string; revenue: number; cost: number; margin_pct: number }>;
  low_margin_items: Array<{ name: string; revenue: number; cost: number; margin_pct: number; qty: number }>;
}
type Servers = {
  ok: boolean;
  servers: Array<{
    id: string; name: string; staff_role: string; commission_pct: number;
    orders: number; revenue: number; avg_ticket: number; pax: number; commission_amount: number;
  }>;
}
type Payments = {
  ok: boolean; total: number;
  methods: Array<{ method: string; amount: number; count: number; pct: number }>;
}

const PIE_COLORS = ['#1F5C5E', '#D9621C', '#AC9E83', '#7A8866', '#B23A48', '#D4B896']

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function fmtBRLshort(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `R$ ${(v / 1_000).toFixed(1)}k`
  return fmtBRL(v)
}
function fmtDate(s: string): string {
  return new Date(s + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
}
function methodLabel(m: string): string {
  return m === 'charge_to_room' ? 'Quarto' :
         m === 'cash' ? 'Dinheiro' :
         m === 'card_credit' ? 'Cartão crédito' :
         m === 'card_debit' ? 'Cartão débito' :
         m === 'pix' ? 'Pix' :
         m === 'voucher' ? 'Voucher' : m
}

export default function FBReportsPage() {
  const params = useParams<{ outletId: string }>()
  const outletId = params?.outletId
  const { currentUser, loading: authLoading } = useAuth()

  const [days, setDays] = useState<7 | 30 | 90>(30)
  const [loading, setLoading] = useState(true)
  const [sales, setSales] = useState<Sales | null>(null)
  const [cmv, setCmv] = useState<CMV | null>(null)
  const [servers, setServers] = useState<Servers | null>(null)
  const [payments, setPayments] = useState<Payments | null>(null)
  const [outletName, setOutletName] = useState('')

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !outletId) return
    setLoading(true)
    const [s, c, sv, p, ol] = await Promise.all([
      supabase.rpc('fb_sales_report', { p_outlet_id: outletId, p_days: days }),
      supabase.rpc('fb_cmv_report', { p_outlet_id: outletId, p_days: days }),
      supabase.rpc('fb_server_performance', { p_outlet_id: outletId, p_days: days }),
      supabase.rpc('fb_payment_methods_report', { p_outlet_id: outletId, p_days: days }),
      supabase.rpc('fb_list_outlets'),
    ])
    if (!s.error) setSales(s.data as Sales)
    if (!c.error) setCmv(c.data as CMV)
    if (!sv.error) setServers(sv.data as Servers)
    if (!p.error) setPayments(p.data as Payments)
    if (!ol.error) {
      const r = ol.data as { ok: boolean; outlets: Array<{ id: string; name: string }> }
      setOutletName(r?.outlets?.find(o => o.id === outletId)?.name ?? '')
    }
    setLoading(false)
  }, [authLoading, currentUser, outletId, days])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={`Relatórios · ${outletName || 'F&B'}`} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href={`/manager/fb/${outletId}`}
          className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-700">
          <ArrowLeft size={12} strokeWidth={1.5} /> {outletName || 'Outlet'}
        </Link>

        <div className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Relatórios F&amp;B
            </h1>
            <p className="text-sm text-ink-400">
              {sales ? `${fmtDate(sales.from)} – ${fmtDate(sales.to)}` : `Últimos ${days} dias`}
            </p>
          </div>
          <div className="flex gap-1 p-1 bg-bone-100 rounded-full text-xs">
            {([7, 30, 90] as const).map(d => (
              <button key={d} onClick={() => setDays(d)}
                className={cn('px-3 py-1.5 rounded-full transition-colors',
                  days === d ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
                {d}d
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : (
          <>
            {/* KPIs vendas */}
            {sales && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                  label="Receita" value={fmtBRLshort(Number(sales.total_revenue))} tone="success" />
                <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                  label="Ticket médio" value={fmtBRLshort(Number(sales.avg_ticket))} />
                <KPI icon={<Users size={14} strokeWidth={1.5} />}
                  label="Por pessoa" value={fmtBRLshort(Number(sales.avg_per_person))}
                  hint={`${sales.total_pax} pax atendidos`} />
                <KPI icon={<ChefHat size={14} strokeWidth={1.5} />}
                  label="Comandas" value={sales.total_orders}
                  hint={`${sales.total_items} itens`} />
              </div>
            )}

            {/* Vendas diárias chart */}
            {sales && sales.daily.length > 0 && (
              <div className="card-luxury p-5">
                <h2 className="font-display text-base text-ink-700 mb-4">Vendas diárias</h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={sales.daily} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#1F5C5E" stopOpacity={0.4} />
                          <stop offset="95%" stopColor="#1F5C5E" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E3D8C3" />
                      <XAxis dataKey="date" tickFormatter={fmtDate}
                        tick={{ fontSize: 10, fill: '#AC9E83' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: '#AC9E83' }}
                        axisLine={false} tickLine={false}
                        tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                      <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E3D8C3',
                        backgroundColor: '#F7F2E8', fontSize: 12 }}
                        formatter={(v: number, n: string) =>
                          n === 'revenue' ? fmtBRL(v) : v}
                        labelFormatter={fmtDate} />
                      <Area type="monotone" dataKey="revenue" stroke="#1F5C5E"
                        strokeWidth={2} fill="url(#rev)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Grid: top items + payment methods */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Top items */}
              {sales && sales.top_items.length > 0 && (
                <div className="card-luxury p-5">
                  <h2 className="font-display text-base text-ink-700 mb-4">Top 10 mais vendidos</h2>
                  <div className="space-y-2">
                    {sales.top_items.map((it, i) => (
                      <div key={it.name} className="flex items-center gap-3">
                        <div className="w-6 text-[11px] text-ink-400 font-mono">{(i + 1).toString().padStart(2, '0')}</div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm text-ink-700 truncate">{it.name}</div>
                          <div className="h-1.5 mt-1 rounded-full bg-bone-100 overflow-hidden">
                            <div className="h-full bg-sage-500 rounded-full"
                              style={{ width: `${(Number(it.revenue) / Number(sales.top_items[0].revenue)) * 100}%` }} />
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-ink-700 font-medium">{fmtBRLshort(Number(it.revenue))}</div>
                          <div className="text-[10px] text-ink-400">{it.qty}× </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Payment methods */}
              {payments && payments.methods.length > 0 && (
                <div className="card-luxury p-5">
                  <h2 className="font-display text-base text-ink-700 mb-4">Métodos de pagamento</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={payments.methods} dataKey="amount" nameKey="method"
                            cx="50%" cy="50%" innerRadius={40} outerRadius={70}>
                            {payments.methods.map((_, i) => (
                              <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(v: number) => fmtBRL(v)} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="space-y-1.5">
                      {payments.methods.map((m, i) => (
                        <div key={m.method} className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <div className="w-3 h-3 rounded-sm"
                              style={{ background: PIE_COLORS[i % PIE_COLORS.length] }} />
                            <span className="text-ink-700">{methodLabel(m.method)}</span>
                          </div>
                          <div className="text-right">
                            <span className="text-ink-700 font-medium">{m.pct}%</span>
                            <span className="text-ink-400 ml-2">{fmtBRLshort(Number(m.amount))}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* CMV / Margem */}
            {cmv && (
              <div className="card-luxury p-5">
                <div className="flex items-end justify-between mb-4">
                  <h2 className="font-display text-base text-ink-700">CMV &amp; margem</h2>
                  <div className="text-xs text-ink-400">cost of goods sold</div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                  <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                    label="Receita" value={fmtBRLshort(Number(cmv.revenue))} />
                  <KPI icon={<TrendingUp size={14} strokeWidth={1.5} />}
                    label="CMV" value={fmtBRLshort(Number(cmv.cost))} hint="custo dos produtos" />
                  <KPI icon={<Award size={14} strokeWidth={1.5} />}
                    label="Lucro bruto" value={fmtBRLshort(Number(cmv.gross_profit))} tone="success" />
                  <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                    label="Margem" value={`${cmv.margin_pct}%`}
                    tone={Number(cmv.margin_pct) >= 60 ? 'success' :
                          Number(cmv.margin_pct) >= 40 ? 'attention' : 'alert'} />
                </div>

                {cmv.by_category.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-bone-200">
                          <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Categoria</th>
                          <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita</th>
                          <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">CMV</th>
                          <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Margem</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cmv.by_category.map(c => (
                          <tr key={c.category} className="border-b border-bone-100 last:border-0">
                            <td className="px-3 py-2 text-ink-700">{c.category || 'Sem categoria'}</td>
                            <td className="px-3 py-2 text-right text-ink-700">{fmtBRLshort(Number(c.revenue))}</td>
                            <td className="px-3 py-2 text-right text-ink-500">{fmtBRLshort(Number(c.cost))}</td>
                            <td className={cn('px-3 py-2 text-right font-medium',
                              Number(c.margin_pct) >= 60 ? 'text-sage-700' :
                              Number(c.margin_pct) >= 40 ? 'text-clay-500' :
                              'text-clay-700')}>{c.margin_pct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {cmv.low_margin_items.length > 0 && (
                  <div className="mt-5 pt-5 border-t border-bone-200">
                    <div className="text-[11px] uppercase tracking-wider text-clay-600 inline-flex items-center gap-1 mb-2">
                      <AlertTriangle size={11} strokeWidth={1.5} />
                      Itens com margem baixa
                    </div>
                    <div className="space-y-1.5 text-xs">
                      {cmv.low_margin_items.map(it => (
                        <div key={it.name} className="flex items-center justify-between py-1">
                          <div>
                            <span className="text-ink-700">{it.name}</span>
                            <span className="text-ink-400 ml-2">{it.qty}× </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-ink-400">{fmtBRLshort(Number(it.revenue))}</span>
                            <span className="text-clay-600 font-medium w-12 text-right">{it.margin_pct}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Server performance */}
            {servers && servers.servers.length > 0 && (
              <div className="card-luxury p-5">
                <h2 className="font-display text-base text-ink-700 mb-4">Performance da equipe</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-bone-200">
                        <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Garçom</th>
                        <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Comandas</th>
                        <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Pax</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Ticket médio</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">% comissão</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">A pagar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {servers.servers.map(s => (
                        <tr key={s.id} className="border-b border-bone-100 last:border-0">
                          <td className="px-3 py-2 text-ink-700 font-medium">
                            {s.name}
                            <div className="text-[10px] text-ink-400 capitalize">{s.staff_role}</div>
                          </td>
                          <td className="px-3 py-2 text-center text-ink-700">{s.orders}</td>
                          <td className="px-3 py-2 text-center text-ink-500">{s.pax}</td>
                          <td className="px-3 py-2 text-right text-ink-500">{fmtBRLshort(Number(s.avg_ticket))}</td>
                          <td className="px-3 py-2 text-right text-ink-700 font-medium">{fmtBRLshort(Number(s.revenue))}</td>
                          <td className="px-3 py-2 text-right text-ink-500">{s.commission_pct}%</td>
                          <td className="px-3 py-2 text-right text-sage-700 font-medium">{fmtBRL(Number(s.commission_amount))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Receita por hora */}
            {sales && sales.hours.length > 0 && (
              <div className="card-luxury p-5">
                <h2 className="font-display text-base text-ink-700 mb-4">Receita por hora do dia</h2>
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sales.hours} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E3D8C3" />
                      <XAxis dataKey="hour" tick={{ fontSize: 10, fill: '#AC9E83' }}
                        axisLine={false} tickLine={false}
                        tickFormatter={h => `${h}h`} />
                      <YAxis tick={{ fontSize: 10, fill: '#AC9E83' }}
                        axisLine={false} tickLine={false}
                        tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                      <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E3D8C3',
                        backgroundColor: '#F7F2E8', fontSize: 12 }}
                        formatter={(v: number) => fmtBRL(v)} />
                      <Bar dataKey="revenue" fill="#D9621C" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function KPI({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode; label: string; value: number | string; hint?: string;
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-clay-700' : 'text-ink-700'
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
