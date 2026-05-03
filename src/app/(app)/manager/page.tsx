'use client'

/**
 * Dashboard Gerencial — landing page do manager.
 *
 * Sprint 18: reescrita completa, agora 100% real (RPC manager_dashboard_v2)
 * em vez de useData() mock. Agrega KPIs cross-módulo:
 *
 *   - Hoje: chegadas, saídas, in-house, alertas
 *   - Ocupação: hoje, amanhã, média semanal
 *   - Receita: mês corrente vs mesmo período mês anterior
 *   - Finanças: aprovações, faturas vencidas, caixa
 *   - Operações: housekeeping, manutenção urgente, lost & found, estoque
 *   - CRM: VIPs, dormentes, aniversariantes do mês
 *   - Marketing: campanhas ativas, alcance 30d
 *   - Yield: sugestões aplicadas 7d
 *   - Alertas: lista priorizada com link direto pra ação
 *
 * Ações rápidas no topo: pendências do dia (chegadas pra fazer check-in,
 * saídas pra check-out) com link direto pro detalhe.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  LogIn, LogOut, BedDouble, Calendar, Wallet,
  Crown, Sparkles, Moon, Cake, Megaphone, Send, Eye,
  Wrench, Package, Box, ShieldAlert, Users, ChevronRight,
  AlertTriangle, AlertCircle, Info, CheckCircle2, Clock,
  Activity, FileText, Zap, ArrowRight,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  today: {
    arrivals: number
    arrivals_late: number
    departures: number
    departures_unpaid: number
    departures_unpaid_value: number
    in_house: number
    total_rooms: number
  }
  occupancy: { today_pct: number; tomorrow_pct: number; week_avg_pct: number }
  revenue: { mtd: number; last_mtd_same_period: number; vs_last_pct: number }
  finance: {
    pending_approvals_count: number; pending_approvals_value: number
    overdue_invoices_count: number; overdue_invoices_value: number
    cash_balance: number
  }
  operations: {
    housekeeping_pending: number
    maintenance_urgent: number
    lost_found_pending: number
    low_stock: number
  }
  crm: { vips_total: number; dormant_total: number; birthday_month: number }
  marketing: { campaigns_active: number; campaigns_sent_30d: number; reach_30d: number }
  yield: { recent_applied_7d: number }
  alerts: Array<{
    severity: 'high' | 'medium' | 'low' | 'info'
    kind: string
    message: string
    link: string
  }>
}

const ALERT_TONE: Record<Dashboard['alerts'][number]['severity'], { cls: string; icon: React.ReactNode }> = {
  high:   { cls: 'bg-clay-50 border-clay-300 text-clay-800',  icon: <AlertTriangle size={14} strokeWidth={1.5} /> },
  medium: { cls: 'bg-clay-50 border-clay-200 text-clay-700',  icon: <AlertCircle size={14} strokeWidth={1.5} /> },
  low:    { cls: 'bg-bone-100 border-bone-200 text-ink-500',  icon: <Info size={14} strokeWidth={1.5} /> },
  info:   { cls: 'bg-sage-50 border-sage-200 text-sage-700',  icon: <Sparkles size={14} strokeWidth={1.5} /> },
}

function formatBRL(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatBRLshort(v: number): string {
  if (Math.abs(v) >= 1000000) return `R$ ${(v / 1000000).toFixed(1)}M`
  if (Math.abs(v) >= 1000)    return `R$ ${(v / 1000).toFixed(1)}k`
  return formatBRL(v)
}

export default function ManagerDashboard() {
  const { currentUser } = useAuth()
  const { currentProperty, loading: propertyLoading } = useProperty()
  const { t } = useTheme()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Dashboard | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('manager_dashboard_v2', { p_property_id: propertyId })
      if (!error && r) setData(r as Dashboard)
    } finally {
      // garante que loading sai de true mesmo em caso de erro/timeout
      setLoading(false)
    }
  }, [propertyId])

  // Aguarda PropertyContext resolver antes de tentar carregar.
  // Sem essa guarda, soft-nav (voltar pra dashboard) pode disparar load()
  // quando propertyId ainda é undefined → early return sem setLoading(false)
  // → tela trava em "Carregando dados…" pra sempre.
  useEffect(() => {
    if (propertyLoading) return
    if (!propertyId) { setLoading(false); return }
    load()
  }, [propertyLoading, propertyId, load])

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
  const firstName = currentUser?.name?.split(' ')[0] || ''

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header />
      <div className="px-6 md:px-10 lg:px-16 py-8 max-w-[1440px] mx-auto space-y-8">

        {/* Greeting */}
        <div>
          <p className="text-ink-400 text-sm mb-1">
            {new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-cc-display-md">
            {greeting}{firstName ? `, ${firstName}` : ''}.
          </h1>
          {data && (
            <p className="text-sm text-ink-500 mt-2">
              {data.today.arrivals} {data.today.arrivals === 1 ? 'chegada' : 'chegadas'} ·
              {' '}{data.today.departures} {data.today.departures === 1 ? 'saída' : 'saídas'} ·
              {' '}{data.today.in_house} em casa
              {data.alerts.length > 0 && ` · ${data.alerts.length} ${data.alerts.length === 1 ? 'alerta' : 'alertas'} requerem atenção`}
            </p>
          )}
        </div>

        {loading ? (
          <div className="py-16 text-center text-sm text-ink-400">Carregando dados…</div>
        ) : !data ? (
          <div className="py-16 text-center text-sm text-ink-400">Não foi possível carregar o dashboard.</div>
        ) : (
          <>
            {/* Alertas — primeira coisa que aparece se houver */}
            {data.alerts.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-[11px] uppercase tracking-wider text-ink-500 mb-2 flex items-center gap-2">
                  <AlertTriangle size={12} strokeWidth={1.5} />
                  Requer sua atenção · {data.alerts.length}
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {data.alerts.map((a, i) => {
                    const tone = ALERT_TONE[a.severity]
                    return (
                      <Link key={i} href={a.link}
                        className={cn(
                          'card-luxury p-3 flex items-center gap-3 hover:border-ink-400 transition-colors',
                          'border-l-4',
                          a.severity === 'high'   ? 'border-l-clay-500' :
                          a.severity === 'medium' ? 'border-l-clay-400' :
                          a.severity === 'info'   ? 'border-l-sage-500' :
                                                    'border-l-ink-300'
                        )}>
                        <span className={cn('w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0', tone.cls)}>
                          {tone.icon}
                        </span>
                        <span className="flex-1 text-sm text-ink-700">{a.message}</span>
                        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 flex-shrink-0" />
                      </Link>
                    )
                  })}
                </div>
              </section>
            )}

            {/* Hoje — bloco hero com 3 ações primárias */}
            <section>
              <h2 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
                <Activity size={12} strokeWidth={1.5} />
                Hoje
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <ActionTile
                  icon={<LogIn size={18} strokeWidth={1.5} />}
                  label="Chegadas"
                  value={data.today.arrivals}
                  hint={data.today.arrivals_late > 0 ? `${data.today.arrivals_late} atrasada${data.today.arrivals_late === 1 ? '' : 's'}` : 'em dia'}
                  hintTone={data.today.arrivals_late > 0 ? 'alert' : 'ok'}
                  href="/manager/today"
                />
                <ActionTile
                  icon={<BedDouble size={18} strokeWidth={1.5} />}
                  label="Em casa"
                  value={data.today.in_house}
                  hint={`${data.today.total_rooms} quartos · ${data.occupancy.today_pct.toFixed(0)}% ocupado`}
                  href="/manager/today"
                />
                <ActionTile
                  icon={<LogOut size={18} strokeWidth={1.5} />}
                  label="Saídas"
                  value={data.today.departures}
                  hint={data.today.departures_unpaid > 0 ? `${data.today.departures_unpaid} com saldo aberto` : 'tudo pago'}
                  hintTone={data.today.departures_unpaid > 0 ? 'attention' : 'ok'}
                  href="/manager/today"
                />
              </div>
            </section>

            {/* Performance — só operacional (financeiro mora no bloco Saúde) */}
            <section>
              <h2 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
                <Activity size={12} strokeWidth={1.5} />
                Performance
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <KpiTile
                  icon={<Calendar size={14} strokeWidth={1.5} />}
                  label="Ocupação hoje"
                  value={`${data.occupancy.today_pct.toFixed(1)}%`}
                  hint={`amanhã ${data.occupancy.tomorrow_pct.toFixed(0)}% · média 7 dias ${data.occupancy.week_avg_pct.toFixed(0)}%`}
                />
                <KpiTile
                  icon={<Zap size={14} strokeWidth={1.5} />}
                  label="Yield aplicado"
                  value={data.yield.recent_applied_7d}
                  hint="sugestões aceitas nos últimos 7 dias"
                  href="/manager/yield"
                />
              </div>
            </section>

            {/* Saúde financeira — bloco editorial unificado */}
            <FinancialHealth data={data} />

            {/* Operações */}
            <section>
              <h2 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
                <CheckCircle2 size={12} strokeWidth={1.5} />
                Operações
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KpiTile
                  icon={<CheckCircle2 size={14} strokeWidth={1.5} />}
                  label="Tarefas governança"
                  value={data.operations.housekeeping_pending}
                  hint="pendentes"
                  href="/manager/housekeeping"
                />
                <KpiTile
                  icon={<Wrench size={14} strokeWidth={1.5} />}
                  label="Manutenção urgente"
                  value={data.operations.maintenance_urgent}
                  hint={data.operations.maintenance_urgent > 0 ? 'alta prioridade' : 'tudo ok'}
                  hintTone={data.operations.maintenance_urgent > 0 ? 'alert' : 'ok'}
                  href="/manager/maintenance"
                />
                <KpiTile
                  icon={<Box size={14} strokeWidth={1.5} />}
                  label="Lost & Found"
                  value={data.operations.lost_found_pending}
                  hint="aguardando >7 dias"
                  hintTone={data.operations.lost_found_pending > 0 ? 'attention' : 'ok'}
                  href="/manager/lost-found"
                />
                <KpiTile
                  icon={<Package size={14} strokeWidth={1.5} />}
                  label="Estoque baixo"
                  value={data.operations.low_stock}
                  hint={data.operations.low_stock > 0 ? 'precisa repor' : 'tudo cheio'}
                  hintTone={data.operations.low_stock > 0 ? 'attention' : 'ok'}
                  href="/manager/inventory"
                />
              </div>
            </section>

            {/* CRM + Marketing */}
            <section>
              <h2 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
                <Users size={12} strokeWidth={1.5} />
                Hóspedes & Campanhas
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                <KpiTile icon={<Crown size={14} strokeWidth={1.5} />}
                  label="VIPs" value={data.crm.vips_total} href="/manager/guests" />
                <KpiTile icon={<Moon size={14} strokeWidth={1.5} />}
                  label="Dormentes" value={data.crm.dormant_total}
                  hint={data.crm.dormant_total > 0 ? 'oportunidade' : undefined}
                  hintTone={data.crm.dormant_total > 0 ? 'attention' : undefined}
                  href="/manager/guests" />
                <KpiTile icon={<Cake size={14} strokeWidth={1.5} />}
                  label="Aniversário"
                  value={data.crm.birthday_month}
                  hint="neste mês"
                  href="/manager/guests" />
                <KpiTile icon={<Send size={14} strokeWidth={1.5} />}
                  label="Campanhas ativas"
                  value={data.marketing.campaigns_active}
                  href="/manager/campaigns" />
                <KpiTile icon={<Megaphone size={14} strokeWidth={1.5} />}
                  label="Enviadas 30d"
                  value={data.marketing.campaigns_sent_30d}
                  href="/manager/campaigns" />
                <KpiTile icon={<Eye size={14} strokeWidth={1.5} />}
                  label="Alcance 30d"
                  value={data.marketing.reach_30d}
                  hint="hóspedes únicos"
                  href="/manager/campaigns" />
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Sub-componentes
// ─────────────────────────────────────────────────────────────────

function ActionTile({
  icon, label, value, hint, hintTone, href,
}: {
  icon: React.ReactNode
  label: string
  value: number
  hint?: string
  hintTone?: 'alert' | 'attention' | 'ok'
  href: string
}) {
  const hintCls =
    hintTone === 'alert' ? 'text-clay-600' :
    hintTone === 'attention' ? 'text-clay-500' :
    hintTone === 'ok' ? 'text-sage-600' :
    'text-ink-400'
  return (
    <Link href={href} className="card-luxury p-5 hover:border-sage-300 transition-colors group">
      <div className="flex items-start justify-between mb-3">
        <span className="w-10 h-10 rounded-full bg-bone-100 flex items-center justify-center text-ink-600">
          {icon}
        </span>
        <ArrowRight size={16} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 transition-colors" />
      </div>
      <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">{label}</div>
      <div className="font-display text-3xl text-ink-700">{value}</div>
      {hint && <div className={cn('text-[11px] mt-1', hintCls)}>{hint}</div>}
    </Link>
  )
}

function KpiTile({
  icon, label, value, hint, hintTone, href,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  hintTone?: 'alert' | 'attention' | 'ok' | 'positive' | 'negative' | 'neutral'
  href?: string
}) {
  const hintCls =
    hintTone === 'alert' || hintTone === 'negative' ? 'text-clay-600' :
    hintTone === 'attention' ? 'text-clay-500' :
    hintTone === 'ok' || hintTone === 'positive' ? 'text-sage-600' :
    'text-ink-400'

  const inner = (
    <div className="card-luxury p-4 h-full">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400">
        {icon}
        <span>{label}</span>
      </div>
      <div className="font-display text-2xl text-ink-700 mt-1">{value}</div>
      {hint && <div className={cn('text-[10px] mt-0.5', hintCls)}>{hint}</div>}
    </div>
  )
  return href ? (
    <Link href={href} className="block hover:opacity-90 transition-opacity">{inner}</Link>
  ) : inner
}

function KpiCard({
  icon, label, primary, primaryHint, tone, href,
}: {
  icon: React.ReactNode
  label: string
  primary: string
  primaryHint: string
  tone: 'alert' | 'attention' | 'ok' | 'neutral'
  href: string
}) {
  const dotCls =
    tone === 'alert'     ? 'bg-clay-500'  :
    tone === 'attention' ? 'bg-clay-400'  :
    tone === 'ok'        ? 'bg-sage-500'  :
                            'bg-bone-300'
  return (
    <Link href={href} className="card-luxury p-4 flex items-center gap-3 hover:border-sage-300 transition-colors group">
      <span className="w-10 h-10 rounded-full bg-bone-100 flex items-center justify-center text-ink-600 flex-shrink-0">
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[11px] uppercase tracking-wider text-ink-400 flex items-center gap-1.5">
          <span className={cn('w-1.5 h-1.5 rounded-full', dotCls)} />
          {label}
        </div>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="font-display text-2xl text-ink-700">{primary}</span>
          <span className="text-xs text-ink-500">{primaryHint}</span>
        </div>
      </div>
      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 flex-shrink-0" />
    </Link>
  )
}

// ─────────────────────────────────────────────────────────────────
// Saúde financeira — bloco editorial unificado.
//   Hero: Receita MTD (com empty state se zero, sem -100% espúrio)
//   Lista compacta: Caixa · Aprovações · Faturas vencidas
//   Accent só onde realmente importa (count > 0)
// ─────────────────────────────────────────────────────────────────

function FinancialHealth({ data }: { data: Dashboard }) {
  const month = new Date().toLocaleDateString('pt-BR', { month: 'long' })
  const mtd = Number(data.revenue.mtd ?? 0)
  const lastMtd = Number(data.revenue.last_mtd_same_period ?? 0)
  const hasComparison = lastMtd > 0 // só mostra comparativo se mês anterior tinha dado real

  return (
    <section>
      <h2 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
        <Wallet size={12} strokeWidth={1.5} />
        Saúde financeira · {month}
      </h2>

      <div className="card-luxury divide-y divide-bone-200">
        {/* Hero: Receita MTD */}
        <div className="p-6">
          <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">
            Receita do mês até hoje
          </div>
          {mtd > 0 ? (
            <>
              <div className="font-display text-4xl text-ink-700 leading-none">
                {formatBRL(mtd)}
              </div>
              {hasComparison && (
                <div className={cn(
                  'text-xs mt-2',
                  data.revenue.vs_last_pct > 0 ? 'text-sage-700' :
                  data.revenue.vs_last_pct < 0 ? 'text-clay-600' : 'text-ink-400'
                )}>
                  {data.revenue.vs_last_pct > 0 ? '+' : ''}
                  {data.revenue.vs_last_pct.toFixed(0)}% vs mesmo período mês anterior
                  <span className="text-ink-400 ml-2">· {formatBRLshort(lastMtd)}</span>
                </div>
              )}
              {!hasComparison && (
                <div className="text-xs text-ink-400 mt-2">
                  Sem dado comparável no mês anterior.
                </div>
              )}
            </>
          ) : (
            <>
              <div className="font-display text-4xl text-ink-300 leading-none">
                R$ 0
              </div>
              <div className="text-xs text-ink-500 mt-2 italic">
                Aguardando primeiros pagamentos do mês.
              </div>
            </>
          )}
        </div>

        {/* Lista compacta */}
        <div className="divide-y divide-bone-100">
          <FinancialRow
            icon={<Wallet size={14} strokeWidth={1.5} />}
            label="Caixa em sessões abertas"
            primary={data.finance.cash_balance > 0 ? formatBRL(data.finance.cash_balance) : 'Nenhuma sessão aberta'}
            secondary={data.finance.cash_balance > 0 ? 'soma das sessões em curso' : undefined}
            href="/manager/cash-close"
            tone={data.finance.cash_balance > 0 ? 'positive' : 'neutral'}
          />
          <FinancialRow
            icon={<FileText size={14} strokeWidth={1.5} />}
            label="Aprovações pendentes"
            count={data.finance.pending_approvals_count}
            primary={
              data.finance.pending_approvals_count > 0
                ? formatBRL(data.finance.pending_approvals_value)
                : 'Tudo aprovado'
            }
            secondary={
              data.finance.pending_approvals_count > 0
                ? `${data.finance.pending_approvals_count} ${data.finance.pending_approvals_count === 1 ? 'pedido aguarda' : 'pedidos aguardam'} sua revisão`
                : undefined
            }
            href="/manager/financial"
            tone={data.finance.pending_approvals_count > 0 ? 'attention' : 'neutral'}
          />
          <FinancialRow
            icon={<AlertCircle size={14} strokeWidth={1.5} />}
            label="Faturas vencidas"
            count={data.finance.overdue_invoices_count}
            primary={
              data.finance.overdue_invoices_count > 0
                ? formatBRL(data.finance.overdue_invoices_value)
                : 'Tudo em dia'
            }
            secondary={
              data.finance.overdue_invoices_count > 0
                ? `${data.finance.overdue_invoices_count} ${data.finance.overdue_invoices_count === 1 ? 'cliente em atraso' : 'clientes em atraso'} · cobrar`
                : undefined
            }
            href="/manager/corporate"
            tone={data.finance.overdue_invoices_count > 0 ? 'alert' : 'ok'}
          />
        </div>
      </div>
    </section>
  )
}

function FinancialRow({
  icon, label, count, primary, secondary, href, tone,
}: {
  icon: React.ReactNode
  label: string
  count?: number
  primary: string
  secondary?: string
  href: string
  tone: 'alert' | 'attention' | 'positive' | 'ok' | 'neutral'
}) {
  const valueCls =
    tone === 'alert'     ? 'text-clay-700' :
    tone === 'attention' ? 'text-clay-600' :
    tone === 'positive'  ? 'text-sage-700' :
    tone === 'ok'        ? 'text-ink-400'  :
                           'text-ink-400'

  const iconCls =
    tone === 'alert'     ? 'bg-clay-50 text-clay-700 ring-1 ring-clay-200' :
    tone === 'attention' ? 'bg-clay-50 text-clay-600' :
    tone === 'positive'  ? 'bg-sage-50 text-sage-700' :
                           'bg-bone-100 text-ink-500'

  const isHot = tone === 'alert' || tone === 'attention'

  return (
    <Link href={href} className="flex items-center gap-3 p-4 hover:bg-bone-50/50 transition-colors group">
      <span className={cn('w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0', iconCls)}>
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[11px] uppercase tracking-wider text-ink-500">{label}</div>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className={cn('font-display', isHot ? 'text-xl' : 'text-base', valueCls)}>{primary}</span>
          {typeof count === 'number' && count > 0 && (
            <span className="text-[11px] text-ink-400 font-mono">· {count}</span>
          )}
        </div>
        {secondary && (
          <div className="text-[11px] text-ink-400 mt-0.5">{secondary}</div>
        )}
      </div>
      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 flex-shrink-0" />
    </Link>
  )
}
