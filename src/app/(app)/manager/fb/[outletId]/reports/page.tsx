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
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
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

// Paleta Möbius (verdigris, ember, marfim) — legível em claro e escuro
const PIE_COLORS = ['#1F5C5E', '#D9621C', '#86AFA8', '#AC9E83', '#EA9864', '#4E8580']
const CHART_GRID = 'var(--color-rule)'
const CHART_TICK = { fontSize: 10, fill: 'var(--color-ink-muted)', fontFamily: 'JetBrains Mono, ui-monospace, monospace' }
const CHART_TOOLTIP = {
  borderRadius: 14,
  border: '1px solid var(--glass-border)',
  backgroundColor: 'var(--glass-bg-strong)',
  backdropFilter: 'blur(16px)',
  boxShadow: 'var(--glass-shadow)',
  color: 'var(--color-ink-primary)',
  fontSize: 12,
}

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
    <div className="page-enter">
      <Header title={`Relatórios · ${outletName || 'F&B'}`} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href={`/manager/fb/${outletId}`}
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3">
          <ArrowLeft size={13} strokeWidth={1.5} /> {outletName || 'Ponto de venda'}
        </Link>

        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">{outletName || 'F&B'} · relatórios</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
              Relatórios F&amp;B
            </h1>
            <p className="font-mono text-[12px] text-ink-400 mt-2 tabular-nums">
              {sales ? `${fmtDate(sales.from)} – ${fmtDate(sales.to)}` : `Últimos ${days} dias`}
            </p>
          </div>
          <div className="flex gap-1 p-1 glass-subtle !rounded-full text-xs" role="tablist" aria-label="Período">
            {([7, 30, 90] as const).map(d => (
              <button key={d} onClick={() => setDays(d)} role="tab" aria-selected={days === d}
                className={cn('relative px-3.5 py-1.5 rounded-full font-mono tabular-nums transition-colors duration-mh-fast ease-mh',
                  days === d ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                {days === d && (
                  <ActivePill layoutId="fb-report-days" className="mh-nav-pill" />
                )}
                <span className="relative">{d}d</span>
              </button>
            ))}
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <div className="h-72 rounded-[20px] skeleton-shimmer" />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="h-64 rounded-[20px] skeleton-shimmer" />
              <div className="h-64 rounded-[20px] skeleton-shimmer" />
            </div>
            <p className="mono-label text-center">Carregando…</p>
          </div>
        ) : !sales && !cmv && !servers && !payments ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Activity size={28} strokeWidth={1.5} />}
              title="Não foi possível carregar os relatórios."
              description="Tente de novo em um momento."
              meta={`período · ${days}d`}
            />
          </div>
        ) : (
          <>
            {/* KPIs vendas */}
            {sales && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                  label="Receita" value={Number(sales.total_revenue)} format={fmtBRLshort} tone="success" />
                <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                  label="Ticket médio" value={Number(sales.avg_ticket)} format={fmtBRLshort} />
                <KPI icon={<Users size={14} strokeWidth={1.5} />}
                  label="Por pessoa" value={Number(sales.avg_per_person)} format={fmtBRLshort}
                  hint={`${sales.total_pax} pax atendidos`} />
                <KPI icon={<ChefHat size={14} strokeWidth={1.5} />}
                  label="Comandas" value={Number(sales.total_orders)}
                  hint={`${sales.total_items} itens`} />
              </div>
            )}

            {/* Vendas diárias chart */}
            {sales && sales.daily.length > 0 && (
              <div className="card-luxury p-5 md:p-6">
                <h2 className="font-display text-xl text-ink-700 mb-4">Vendas diárias</h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={sales.daily} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#4E8580" stopOpacity={0.45} />
                          <stop offset="95%" stopColor="#4E8580" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
                      <XAxis dataKey="date" tickFormatter={fmtDate}
                        tick={CHART_TICK} axisLine={false} tickLine={false} />
                      <YAxis tick={CHART_TICK}
                        axisLine={false} tickLine={false}
                        tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                      <Tooltip contentStyle={CHART_TOOLTIP} cursor={{ fill: 'rgba(31,92,94,0.06)' }}
                        formatter={(v: number, n: string) =>
                          n === 'revenue' ? fmtBRL(v) : v}
                        labelFormatter={fmtDate} />
                      <Area type="monotone" dataKey="revenue" stroke="#4E8580"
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
                <div className="card-luxury p-5 md:p-6">
                  <h2 className="font-display text-xl text-ink-700 mb-4">Top 10 mais vendidos</h2>
                  <div className="space-y-2">
                    {sales.top_items.map((it, i) => (
                      <div key={it.name} className="flex items-center gap-3">
                        <div className="w-7 num text-[18px] text-ink-300">{(i + 1).toString().padStart(2, '0')}</div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm text-ink-700 truncate">{it.name}</div>
                          <div className="h-1.5 mt-1.5 rounded-full bg-bone-200 overflow-hidden">
                            <div className="h-full bg-sage-400 rounded-full transition-[width] duration-mh-slow ease-mh"
                              style={{ width: `${(Number(it.revenue) / Number(sales.top_items[0].revenue)) * 100}%` }} />
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-[13px] text-ink-700 font-medium tabular-nums">{fmtBRLshort(Number(it.revenue))}</div>
                          <div className="font-mono text-[10px] text-ink-400 tabular-nums">{it.qty}×</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Payment methods */}
              {payments && payments.methods.length > 0 && (
                <div className="card-luxury p-5 md:p-6">
                  <h2 className="font-display text-xl text-ink-700 mb-4">Métodos de pagamento</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={payments.methods} dataKey="amount" nameKey="method"
                            cx="50%" cy="50%" innerRadius={44} outerRadius={72} paddingAngle={2}
                            stroke="var(--color-surface)" strokeWidth={2}>
                            {payments.methods.map((_, i) => (
                              <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={CHART_TOOLTIP} formatter={(v: number) => fmtBRL(v)} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="space-y-2">
                      {payments.methods.map((m, i) => (
                        <div key={m.method} className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <div className="w-2.5 h-2.5 rounded-full"
                              style={{ background: PIE_COLORS[i % PIE_COLORS.length] }} />
                            <span className="text-ink-700">{methodLabel(m.method)}</span>
                          </div>
                          <div className="text-right">
                            <span className="font-mono text-ink-700 font-medium tabular-nums">{m.pct}%</span>
                            <span className="font-mono text-ink-400 ml-2 tabular-nums">{fmtBRLshort(Number(m.amount))}</span>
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
              <div className="card-luxury p-5 md:p-6">
                <div className="flex items-end justify-between mb-4">
                  <h2 className="font-display text-xl text-ink-700">CMV &amp; margem</h2>
                  <div className="mono-label">custo da mercadoria vendida</div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                  <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                    label="Receita" value={Number(cmv.revenue)} format={fmtBRLshort} />
                  <KPI icon={<TrendingUp size={14} strokeWidth={1.5} />}
                    label="CMV" value={Number(cmv.cost)} format={fmtBRLshort} hint="custo dos produtos" />
                  <KPI icon={<Award size={14} strokeWidth={1.5} />}
                    label="Lucro bruto" value={Number(cmv.gross_profit)} format={fmtBRLshort} tone="success" />
                  <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                    label="Margem" value={Number(cmv.margin_pct)} format={(n) => `${n.toFixed(1).replace(/\.0$/, '')}%`}
                    tone={Number(cmv.margin_pct) >= 60 ? 'success' :
                          Number(cmv.margin_pct) >= 40 ? 'attention' : 'alert'} />
                </div>

                {cmv.by_category.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-cc-border">
                          <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Categoria</th>
                          <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Receita</th>
                          <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">CMV</th>
                          <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Margem</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cmv.by_category.map(c => (
                          <tr key={c.category} className="border-b border-cc-border last:border-0">
                            <td className="px-3 py-2.5 text-ink-700">{c.category || 'Sem categoria'}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700">{fmtBRLshort(Number(c.revenue))}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-500">{fmtBRLshort(Number(c.cost))}</td>
                            <td className={cn('px-3 py-2.5 text-right font-mono tabular-nums font-medium',
                              Number(c.margin_pct) >= 60 ? 'text-sage-700' :
                              Number(c.margin_pct) >= 40 ? 'text-status-attention-text' :
                              'text-status-alert-text')}>{c.margin_pct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {cmv.low_margin_items.length > 0 && (
                  <div className="mt-5 rounded-[14px] border border-status-alert-border bg-status-alert-soft p-4">
                    <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-status-alert-text inline-flex items-center gap-1.5 mb-2">
                      <AlertTriangle size={12} strokeWidth={1.5} />
                      Itens com margem baixa
                    </div>
                    <div className="divide-y divide-status-alert-border/40 text-xs">
                      {cmv.low_margin_items.map(it => (
                        <div key={it.name} className="flex items-center justify-between py-1.5">
                          <div>
                            <span className="text-ink-700">{it.name}</span>
                            <span className="font-mono text-ink-400 ml-2 tabular-nums">{it.qty}×</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-ink-500 tabular-nums">{fmtBRLshort(Number(it.revenue))}</span>
                            <span className="font-mono text-status-alert-text font-medium w-12 text-right tabular-nums">{it.margin_pct}%</span>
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
              <div className="card-luxury p-5 md:p-6">
                <h2 className="font-display text-xl text-ink-700 mb-4">Performance da equipe</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-cc-border">
                        <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Garçom</th>
                        <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Comandas</th>
                        <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Pax</th>
                        <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Ticket médio</th>
                        <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Receita</th>
                        <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">% comissão</th>
                        <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">A pagar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {servers.servers.map(s => (
                        <tr key={s.id} className="border-b border-cc-border last:border-0">
                          <td className="px-3 py-2.5 text-ink-700 font-medium">
                            {s.name}
                            <div className="mono-label mt-0.5">{s.staff_role}</div>
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums text-ink-700">{s.orders}</td>
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums text-ink-500">{s.pax}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-500">{fmtBRLshort(Number(s.avg_ticket))}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700 font-medium">{fmtBRLshort(Number(s.revenue))}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-500">{s.commission_pct}%</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-sage-700 font-medium whitespace-nowrap">{fmtBRL(Number(s.commission_amount))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Receita por hora */}
            {sales && sales.hours.length > 0 && (
              <div className="card-luxury p-5 md:p-6">
                <h2 className="font-display text-xl text-ink-700 mb-4">Receita por hora do dia</h2>
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sales.hours} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
                      <XAxis dataKey="hour" tick={CHART_TICK}
                        axisLine={false} tickLine={false}
                        tickFormatter={h => `${h}h`} />
                      <YAxis tick={CHART_TICK}
                        axisLine={false} tickLine={false}
                        tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                      <Tooltip contentStyle={CHART_TOOLTIP} cursor={{ fill: 'rgba(31,92,94,0.06)' }}
                        formatter={(v: number) => fmtBRL(v)} />
                      <Bar dataKey="revenue" fill="#86AFA8" radius={[6, 6, 0, 0]} />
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
  icon, label, value, format, hint, tone,
}: {
  icon: React.ReactNode; label: string; value: number; format?: (n: number) => string; hint?: string;
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-status-attention-text' :
              tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700'
  return (
    <div className={cn('card-luxury p-4 md:p-5', tone === 'alert' && '!border-status-alert-border')}>
      <div className="flex items-center gap-1.5 kicker !text-[10px]">
        <span className="text-ink-400">{icon}</span><span>{label}</span>
      </div>
      <CountUp value={Number(value) || 0} format={format} className={cn('block font-display text-[28px] md:text-[32px] leading-none mt-2.5 tabular-nums tracking-[-0.015em]', cls)} />
      {hint && <div className="font-mono text-[11px] text-ink-400 mt-2">{hint}</div>}
    </div>
  )
}

/** Pílula ativa que desliza entre abas (sem animação em FX lite / reduced motion). */
function ActivePill({ layoutId, className }: { layoutId: string; className: string }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.span
      layoutId={layoutId}
      className={`absolute inset-0 rounded-full ${className}`}
      transition={mode === 'lite' || reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}
