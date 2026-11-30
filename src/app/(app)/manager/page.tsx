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
  Sparkles, AlertTriangle, AlertCircle, Info, ChevronRight,
  Zap,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { InboxSummaryCard } from '@/components/inbox/InboxSummaryCard'
import { UpsellPulseCard } from '@/components/stay/UpsellPulseCard'
import { CrmPulseCard } from '@/components/crm/CrmPulseCard'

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
  high:   { cls: 'bg-status-alert-soft border border-status-alert-border text-status-alert-text',             icon: <AlertTriangle size={14} strokeWidth={1.5} /> },
  medium: { cls: 'bg-status-attention-soft border border-status-attention-border text-status-attention-text', icon: <AlertCircle size={14} strokeWidth={1.5} /> },
  low:    { cls: 'bg-bone-100 border border-bone-200 text-ink-500',                                                                  icon: <Info size={14} strokeWidth={1.5} /> },
  info:   { cls: 'bg-status-ready-soft border border-status-ready-border text-status-ready-text',             icon: <Sparkles size={14} strokeWidth={1.5} /> },
}

const ALERT_RULE: Record<Dashboard['alerts'][number]['severity'], string> = {
  high:   'bg-status-alert',
  medium: 'bg-status-attention',
  low:    'bg-ink-200',
  info:   'bg-sage-500',
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function formatBRLshort(v: number): string {
  if (Math.abs(v) >= 1000000) return `R$ ${(v / 1000000).toFixed(1)}M`
  if (Math.abs(v) >= 1000)    return `R$ ${(v / 1000).toFixed(1)}k`
  return formatBRL(v)
}

/**
 * Builds alert messages on the FRONTEND using the structured counts in
 * `data` — bypasses the PT-only `message` field returned by the RPC so
 * the dashboard fully respects the active language.
 *
 * The RPC still produces `kind` + `severity` + `link`; we just rewrite
 * the human-readable text using i18n keys.
 */
function buildAlerts(
  data: Dashboard,
  tt: (k: string, fallback: string) => string,
): Array<{ severity: Dashboard['alerts'][number]['severity']; kind: string; message: string; link: string }> {
  const out: ReturnType<typeof buildAlerts> = []

  if (data.today.arrivals_late > 0) {
    const n = data.today.arrivals_late
    out.push({
      severity: 'high', kind: 'late_arrivals', link: '/manager/today',
      message: n === 1
        ? `${n} ${tt('alert.lateArrivalOne', 'chegada atrasada')}`
        : `${n} ${tt('alert.lateArrivalMany', 'chegadas atrasadas')}`,
    })
  }
  if (data.today.departures_unpaid > 0) {
    const n = data.today.departures_unpaid
    const v = formatBRL(data.today.departures_unpaid_value)
    out.push({
      severity: 'medium', kind: 'unpaid_departures', link: '/manager/today',
      message: n === 1
        ? `${n} ${tt('alert.unpaidDepartureOne', 'saída com saldo aberto')} · ${v}`
        : `${n} ${tt('alert.unpaidDepartureMany', 'saídas com saldo aberto')} · ${v}`,
    })
  }
  if (data.finance.overdue_invoices_count > 0) {
    const n = data.finance.overdue_invoices_count
    const v = formatBRL(data.finance.overdue_invoices_value)
    out.push({
      severity: 'high', kind: 'overdue_invoices', link: '/manager/corporate',
      message: n === 1
        ? `${n} ${tt('alert.overdueInvoiceOne', 'fatura vencida')} · ${v}`
        : `${n} ${tt('alert.overdueInvoiceMany', 'faturas vencidas')} · ${v}`,
    })
  }
  if (data.finance.pending_approvals_count > 0) {
    const n = data.finance.pending_approvals_count
    out.push({
      severity: 'medium', kind: 'pending_approvals', link: '/manager/financial',
      message: n === 1
        ? `${n} ${tt('alert.pendingApprovalOne', 'aprovação pendente')}`
        : `${n} ${tt('alert.pendingApprovalMany', 'aprovações pendentes')}`,
    })
  }
  if (data.operations.maintenance_urgent > 0) {
    const n = data.operations.maintenance_urgent
    out.push({
      severity: 'high', kind: 'urgent_maintenance', link: '/manager/maintenance',
      message: n === 1
        ? `${n} ${tt('alert.urgentMaintenanceOne', 'chamado urgente de manutenção')}`
        : `${n} ${tt('alert.urgentMaintenanceMany', 'chamados urgentes de manutenção')}`,
    })
  }
  if (data.operations.lost_found_pending > 0) {
    const n = data.operations.lost_found_pending
    out.push({
      severity: 'low', kind: 'lost_found_pending', link: '/manager/lost-found',
      message: n === 1
        ? `${n} ${tt('alert.lostFoundOne', 'item achado há mais de 7 dias')}`
        : `${n} ${tt('alert.lostFoundMany', 'itens achados há mais de 7 dias')}`,
    })
  }
  if (data.operations.low_stock > 0) {
    const n = data.operations.low_stock
    out.push({
      severity: 'medium', kind: 'low_stock', link: '/manager/inventory',
      message: n === 1
        ? `${n} ${tt('alert.lowStockOne', 'item com estoque baixo')}`
        : `${n} ${tt('alert.lowStockMany', 'itens com estoque baixo')}`,
    })
  }
  if (data.crm.birthday_month > 0) {
    const n = data.crm.birthday_month
    out.push({
      severity: 'info', kind: 'birthday_opportunity', link: '/manager/guests',
      message: n === 1
        ? `${n} ${tt('alert.birthdayOne', 'hóspede faz aniversário neste mês — boa oportunidade de campanha')}`
        : `${n} ${tt('alert.birthdayMany', 'hóspedes fazem aniversário neste mês — boa oportunidade de campanha')}`,
    })
  }
  return out
}

export default function ManagerDashboard() {
  const { currentUser } = useAuth()
  const { currentProperty } = useProperty()
  const { t, tt, language } = useTheme()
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
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const hour = new Date().getHours()
  const greeting = hour < 12
    ? tt('greeting.morning', 'Bom dia')
    : hour < 18
    ? tt('greeting.afternoon', 'Boa tarde')
    : tt('greeting.evening', 'Boa noite')
  const firstName = currentUser?.name?.split(' ')[0] || ''
  const localeForDate = language === 'pt-BR' ? 'pt-BR' : language === 'es' ? 'es-ES' : 'en-US'

  return (
    <div className="min-h-screen">
      <Header />
      <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-[1280px] mx-auto space-y-10">

        {/* Greeting compacto — kicker de data + display + resumo */}
        <Reveal>
          <header>
          <p className="kicker">
            {new Date().toLocaleDateString(localeForDate, { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[36px] md:text-mh-display-l mt-2">
            {greeting}{firstName ? `, ${firstName}` : ''}.
          </h1>
          {data && (
            <p className="mono-label mt-3 !normal-case !tracking-[0.04em] text-[12px]">
              {summarize(data, tt)}
            </p>
          )}
          </header>
        </Reveal>

        {loading ? (
          <DashboardSkeleton label={tt('dashboard.loading', 'Carregando dados…')} />
        ) : !data ? (
          <div className="card-luxury py-14 px-6 text-center">
            <p className="font-display text-[24px] text-ink-700">
              {tt('dashboard.loadError', 'Não foi possível carregar o dashboard.')}
            </p>
            <p className="text-sm text-ink-400 mt-2">{tt('common.tryAgainSoon', 'Tente de novo em um momento.')}</p>
            <p className="mono-label mt-4">manager_dashboard_v2 · sem resposta</p>
          </div>
        ) : (
          <>
            {/* Alertas — gerados no frontend a partir das contagens, pra
                respeitar o idioma ativo (a RPC só retorna texto em PT-BR). */}
            {(() => {
              const builtAlerts = buildAlerts(data, tt)
              return builtAlerts.length > 0 ? <Alerts alerts={builtAlerts} tt={tt} /> : null
            })()}

            {/* OPERAÇÃO DO DIA — 4 stats numa linha (chegadas/em-casa/saídas/ocupação) */}
            <Block title={tt('dashboard.opsToday', 'Operação do dia')}>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 stagger-in">
                <Stat
                  label={tt('dashboard.arrivals', 'Chegadas')}
                  value={data.today.arrivals}
                  hint={data.today.arrivals_late > 0
                    ? `${data.today.arrivals_late} ${data.today.arrivals_late === 1 ? tt('dashboard.lateOne', 'atrasada') : tt('dashboard.lateMany', 'atrasadas')}`
                    : tt('dashboard.onTime', 'em dia')}
                  hintTone={data.today.arrivals_late > 0 ? 'alert' : data.today.arrivals > 0 ? 'ok' : 'mute'}
                  href="/manager/today"
                />
                <Stat
                  label={tt('dashboard.inHouse', 'Em casa')}
                  value={data.today.in_house}
                  hint={`${data.today.total_rooms} ${tt('dashboard.rooms', 'quartos')}`}
                  href="/manager/today"
                />
                <Stat
                  label={tt('dashboard.departures', 'Saídas')}
                  value={data.today.departures}
                  hint={data.today.departures_unpaid > 0
                    ? `${data.today.departures_unpaid} ${tt('dashboard.openBalance', 'com saldo aberto')}`
                    : tt('dashboard.allPaid', 'tudo pago')}
                  hintTone={data.today.departures_unpaid > 0 ? 'attention' : data.today.departures > 0 ? 'ok' : 'mute'}
                  href="/manager/today"
                />
                <Stat
                  label={tt('dashboard.occupancy', 'Ocupação')}
                  value={data.occupancy.today_pct}
                  format={(n) => `${n.toFixed(1)}%`}
                  hint={`${tt('common.tomorrow', 'amanhã')} ${data.occupancy.tomorrow_pct.toFixed(0)}% · 7d ${data.occupancy.week_avg_pct.toFixed(0)}%`}
                />
              </div>
            </Block>

            {/* SAÚDE FINANCEIRA — bloco editorial unificado */}
            <FinancialHealth data={data} tt={tt} localeForDate={localeForDate} />

            {/* HÓSPEDE — inbox, upsell/portal e CRM */}
            <Block title={tt('dashboard.guestRelations', 'Relacionamento')} subtitle={tt('dashboard.guestRelationsSubtitle', 'conversas, ofertas e fidelidade')}>
              <div className="grid gap-3 md:grid-cols-3">
                <InboxSummaryCard />
                <UpsellPulseCard propertyId={currentProperty?.id} />
                <CrmPulseCard />
              </div>
            </Block>

            {/* OPERAÇÕES — 4 stats compactos */}
            <Block title={tt('dashboard.operations', 'Operações')} subtitle={tt('dashboard.opsSubtitle', 'o que precisa de atenção agora')}>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 stagger-in">
                <Stat
                  label={tt('dashboard.housekeeping', 'Governança')}
                  value={data.operations.housekeeping_pending}
                  hint={tt('dashboard.tasksPending', 'tarefas pendentes')}
                  hintTone="mute"
                  href="/manager/housekeeping"
                />
                <Stat
                  label={tt('dashboard.maintenanceUrgent', 'Manutenção urgente')}
                  value={data.operations.maintenance_urgent}
                  hint={data.operations.maintenance_urgent > 0 ? tt('dashboard.highPriority', 'alta prioridade') : tt('dashboard.allOk', 'tudo ok')}
                  hintTone={data.operations.maintenance_urgent > 0 ? 'alert' : 'ok'}
                  href="/manager/maintenance"
                />
                <Stat
                  label={tt('dashboard.lostFound', 'Lost & Found')}
                  value={data.operations.lost_found_pending}
                  hint={tt('dashboard.forgotten7d', 'esquecidos >7d')}
                  hintTone={data.operations.lost_found_pending > 0 ? 'attention' : 'mute'}
                  href="/manager/lost-found"
                />
                <Stat
                  label={tt('dashboard.lowStock', 'Estoque baixo')}
                  value={data.operations.low_stock}
                  hint={data.operations.low_stock > 0 ? tt('dashboard.needsRefill', 'precisa repor') : tt('dashboard.full', 'cheio')}
                  hintTone={data.operations.low_stock > 0 ? 'attention' : 'ok'}
                  href="/manager/inventory"
                />
              </div>
            </Block>

            {/* HÓSPEDES + CAMPANHAS — 2 sub-blocos lado a lado */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Block title={tt('dashboard.guests', 'Hóspedes')} subtitle={tt('dashboard.guestsSubtitle', 'seu CRM em números')}>
                <div className="grid grid-cols-3 gap-3 stagger-in">
                  <Stat label={tt('dashboard.vips', 'VIPs')} value={data.crm.vips_total} href="/manager/guests" />
                  <Stat
                    label={tt('dashboard.dormant', 'Dormentes')}
                    value={data.crm.dormant_total}
                    hint={data.crm.dormant_total > 0 ? tt('dashboard.opportunity', 'oportunidade') : undefined}
                    hintTone={data.crm.dormant_total > 0 ? 'attention' : undefined}
                    href="/manager/guests"
                  />
                  <Stat label={tt('dashboard.birthdays', 'Aniversários')} hint={tt('dashboard.thisMonth', 'neste mês')}
                    value={data.crm.birthday_month} href="/manager/guests" />
                </div>
              </Block>
              <Block title={tt('dashboard.campaigns', 'Campanhas')} subtitle={tt('dashboard.campaignsSubtitle', 'alcance e atividade')}>
                <div className="grid grid-cols-3 gap-3 stagger-in">
                  <Stat label={tt('dashboard.active', 'Ativas')} value={data.marketing.campaigns_active}
                    href="/manager/campaigns" />
                  <Stat label={tt('dashboard.sent', 'Enviadas')} hint={tt('dashboard.thirtyDays', '30 dias')}
                    value={data.marketing.campaigns_sent_30d} href="/manager/campaigns" />
                  <Stat label={tt('dashboard.reach', 'Alcance')} hint={tt('dashboard.uniqueGuests', 'hóspedes únicos')}
                    value={data.marketing.reach_30d} href="/manager/campaigns" />
                </div>
              </Block>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Resumo editorial do dia em uma frase
// ─────────────────────────────────────────────────────────────────

function summarize(d: Dashboard, tt: (k: string, f: string) => string): string {
  const parts: string[] = []
  if (d.today.arrivals > 0) parts.push(`${d.today.arrivals} ${d.today.arrivals === 1 ? tt('summary.arrivalOne', 'chegada') : tt('summary.arrivalMany', 'chegadas')}`)
  if (d.today.departures > 0) parts.push(`${d.today.departures} ${d.today.departures === 1 ? tt('summary.departureOne', 'saída') : tt('summary.departureMany', 'saídas')}`)
  parts.push(`${d.today.in_house} ${tt('summary.inHouse', 'em casa')}`)
  if (d.alerts.length > 0) parts.push(`${d.alerts.length} ${d.alerts.length === 1 ? tt('summary.alertOne', 'alerta') : tt('summary.alertMany', 'alertas')}`)
  return parts.join(' · ')
}

// ─────────────────────────────────────────────────────────────────
// Sub-componentes — design system unificado
// ─────────────────────────────────────────────────────────────────

/** Container de seção com kicker + subtitle opcional. Entra com Reveal. */
function Block({
  title, subtitle, children,
}: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <Reveal>
      <section>
      <div className="mb-3 flex items-baseline gap-3 flex-wrap">
        <h2 className="kicker !text-ink-500">
          {title}
        </h2>
        {subtitle && (
          <p className="text-[12px] text-ink-400">{subtitle}</p>
        )}
      </div>
      {children}
      </section>
    </Reveal>
  )
}

/** Esqueleto de carregamento — mesma grade dos blocos reais. */
function DashboardSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-10" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {[4, 1, 4].map((cols, b) => (
        <div key={b} className="space-y-3">
          <div className="h-3 w-32 rounded-full skeleton-shimmer bg-bone-200" />
          <div className={cn('grid gap-3', cols === 4 ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-1')}>
            {Array.from({ length: cols }).map((_, i) => (
              <div key={i} className={cn('rounded-[20px] skeleton-shimmer bg-bone-200', cols === 4 ? 'h-[104px]' : 'h-[180px]')} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Stat tile compacto e padronizado — número com CountUp. */
function Stat({
  label, value, hint, hintTone, href, format,
}: {
  label: string
  value: number | string
  hint?: string
  hintTone?: 'alert' | 'attention' | 'ok' | 'mute'
  href?: string
  format?: (n: number) => string
}) {
  const hintCls =
    hintTone === 'alert'     ? 'text-status-alert-text' :
    hintTone === 'attention' ? 'text-clay-600' :
    hintTone === 'ok'        ? 'text-sage-600' :
    hintTone === 'mute'      ? 'text-ink-300'  :
                                'text-ink-400'
  const dotCls =
    hintTone === 'alert'     ? 'bg-status-alert' :
    hintTone === 'attention' ? 'bg-clay-400' :
    hintTone === 'ok'        ? 'bg-status-ready-dot' :
                                null
  const inner = (
    <div className={cn(
      'card-luxury p-4 h-full flex flex-col',
      href && 'group hover-lift tap-press cursor-pointer hover:border-sage-300/70',
    )}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="kicker !text-[10.5px] truncate">{label}</span>
        {href && (
          <ChevronRight
            size={14}
            strokeWidth={1.5}
            className="text-ink-200 flex-shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500"
          />
        )}
      </div>
      <div className="font-display text-[32px] text-ink-700 leading-none tabular-nums tracking-[-0.02em]">
        {typeof value === 'number' ? <CountUp value={value} format={format} /> : value}
      </div>
      {hint && (
        <div className={cn('text-[11.5px] mt-2 flex items-center gap-1.5', hintCls)}>
          {dotCls && <span className={cn('w-1.5 h-1.5 rounded-full flex-shrink-0', dotCls)} aria-hidden />}
          <span className="truncate">{hint}</span>
        </div>
      )}
    </div>
  )
  return href ? <Link href={href} className="block h-full">{inner}</Link> : inner
}

/** Alertas — banner compacto de pendências. */
function Alerts({
  alerts,
  tt,
}: {
  alerts: Array<{ severity: Dashboard['alerts'][number]['severity']; kind: string; message: string; link: string }>
  tt: (k: string, fallback: string) => string
}) {
  return (
    <Block title={`${tt('dashboard.alertsTitle', 'Requer sua atenção')} · ${alerts.length}`}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {alerts.map((a, i) => {
          const tone = ALERT_TONE[a.severity]
          return (
            <Link key={i} href={a.link}
              className="card-luxury group tap-press overflow-hidden pl-5 pr-4 py-3 flex items-center gap-3">
              <span className={cn('absolute left-0 top-3 bottom-3 w-[3px] rounded-full', ALERT_RULE[a.severity])} aria-hidden />
              <span className={cn('w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0', tone.cls)}>
                {tone.icon}
              </span>
              <span className="flex-1 text-sm text-ink-700 leading-snug">{a.message}</span>
              <ChevronRight
                size={14}
                strokeWidth={1.5}
                className="text-ink-300 flex-shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-600"
              />
            </Link>
          )
        })}
      </div>
    </Block>
  )
}

// ─────────────────────────────────────────────────────────────────
// Saúde financeira — bloco editorial unificado.
//   Hero: Receita MTD (com empty state se zero, sem -100% espúrio)
//   Lista compacta: Caixa · Aprovações · Faturas vencidas
//   Accent só onde realmente importa (count > 0)
// ─────────────────────────────────────────────────────────────────

function FinancialHealth({
  data, tt, localeForDate,
}: {
  data: Dashboard
  tt: (k: string, fallback: string) => string
  localeForDate: string
}) {
  const month = new Date().toLocaleDateString(localeForDate, { month: 'long' })
  const mtd = Number(data.revenue.mtd ?? 0)
  const lastMtd = Number(data.revenue.last_mtd_same_period ?? 0)
  const hasComparison = lastMtd > 0 // só mostra comparativo se mês anterior tinha dado real

  return (
    <Reveal>
      <section>
      <div className="mb-3 flex items-baseline gap-3 flex-wrap">
        <h2 className="kicker !text-ink-500">
          {tt('dashboard.financialHealth', 'Saúde financeira')} · {month}
        </h2>
        <p className="text-[12px] text-ink-400">
          {tt('dashboard.financialSubtitle', 'receita, fluxo e pendências')}
        </p>
      </div>

      <div className="card-luxury liquid-edge overflow-hidden divide-y divide-bone-200">
        {/* Hero: Receita MTD em destaque + Yield à direita (lado a lado) */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
          <div className="md:col-span-2">
            <div className="kicker mb-2">
              {tt('dashboard.revenueMtd', 'Receita do mês até hoje')}
            </div>
            {mtd > 0 ? (
              <>
                <div className="font-display text-[40px] md:text-[52px] text-ink-700 leading-none tabular-nums tracking-[-0.03em]">
                  <CountUp value={mtd} format={formatBRL} />
                </div>
                {hasComparison && (
                  <div className={cn(
                    'text-xs mt-2',
                    data.revenue.vs_last_pct > 0 ? 'text-sage-700' :
                    data.revenue.vs_last_pct < 0 ? 'text-clay-600' : 'text-ink-400'
                  )}>
                    {data.revenue.vs_last_pct > 0 ? '+' : ''}
                    {data.revenue.vs_last_pct.toFixed(0)}% {tt('dashboard.vsLastMonth', 'vs mesmo período mês anterior')}
                    <span className="text-ink-400 ml-2">· {formatBRLshort(lastMtd)}</span>
                  </div>
                )}
                {!hasComparison && (
                  <div className="mono-label mt-3">
                    {tt('dashboard.noComparison', 'Sem dado comparável no mês anterior.')}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="font-display text-[40px] md:text-[52px] text-ink-300 leading-none tracking-[-0.03em]">
                  R$ 0
                </div>
                <div className="text-xs text-ink-500 mt-2">
                  {tt('dashboard.awaitingPayments', 'Aguardando primeiros pagamentos do mês.')}
                </div>
              </>
            )}
          </div>
          {/* Yield aplicado — secundário, ao lado da receita */}
          <Link href="/manager/yield"
            className="group block md:border-l md:border-bone-200 md:pl-6 rounded-[14px] transition-colors duration-mh-fast ease-mh">
            <div className="kicker mb-2 flex items-center gap-1.5">
              <Zap size={12} strokeWidth={1.5} className="text-clay-400" />{tt('dashboard.yieldApplied', 'Yield aplicado · 7 dias')}
            </div>
            <div className="font-display text-[32px] text-ink-700 leading-none tabular-nums group-hover:text-sage-600 transition-colors duration-mh-fast">
              <CountUp value={data.yield.recent_applied_7d} />
            </div>
            <div className="text-[11.5px] text-ink-400 mt-2">
              {data.yield.recent_applied_7d > 0
                ? tt('dashboard.yieldAccepted', 'sugestões aceitas pela gerência')
                : tt('dashboard.yieldNone', 'nenhuma sugestão aceita ainda')}
            </div>
          </Link>
        </div>

        {/* Lista compacta */}
        <div className="divide-y divide-bone-100">
          <FinancialRow
            label={tt('dashboard.cashOpen', 'Caixa em sessões abertas')}
            primary={data.finance.cash_balance > 0
              ? formatBRL(data.finance.cash_balance)
              : tt('dashboard.noOpenSession', 'Nenhuma sessão aberta')}
            secondary={data.finance.cash_balance > 0
              ? tt('dashboard.cashOpenSecondary', 'soma das sessões em curso')
              : undefined}
            href="/manager/cash-close"
            tone={data.finance.cash_balance > 0 ? 'positive' : 'neutral'}
            tt={tt}
          />
          <FinancialRow
            label={tt('dashboard.pendingApprovals', 'Aprovações pendentes')}
            count={data.finance.pending_approvals_count}
            primary={
              data.finance.pending_approvals_count > 0
                ? formatBRL(data.finance.pending_approvals_value)
                : tt('dashboard.allApproved', 'Tudo aprovado')
            }
            secondary={
              data.finance.pending_approvals_count > 0
                ? tt('dashboard.awaitsReview', 'aguardam sua revisão')
                : undefined
            }
            href="/manager/financial"
            tone={data.finance.pending_approvals_count > 0 ? 'attention' : 'neutral'}
            tt={tt}
          />
          <FinancialRow
            label={tt('dashboard.overdueInvoices', 'Faturas vencidas')}
            count={data.finance.overdue_invoices_count}
            primary={
              data.finance.overdue_invoices_count > 0
                ? formatBRL(data.finance.overdue_invoices_value)
                : tt('dashboard.allOnTime', 'Tudo em dia')
            }
            secondary={
              data.finance.overdue_invoices_count > 0
                ? tt('dashboard.clientsOverdue', 'clientes em atraso · cobrar')
                : undefined
            }
            href="/manager/corporate"
            tone={data.finance.overdue_invoices_count > 0 ? 'alert' : 'ok'}
            tt={tt}
          />
        </div>
      </div>
      </section>
    </Reveal>
  )
}

function FinancialRow({
  label, count, primary, secondary, href, tone, tt,
}: {
  label: string
  count?: number
  primary: string
  secondary?: string
  href: string
  tone: 'alert' | 'attention' | 'positive' | 'ok' | 'neutral'
  tt: (k: string, fallback: string) => string
}) {
  const valueCls =
    tone === 'alert'     ? 'text-status-alert-text' :
    tone === 'attention' ? 'text-clay-600' :
    tone === 'positive'  ? 'text-sage-700' :
                           'text-ink-400'

  // Bullet color sinalizando criticidade — substituiu o ícone em circle
  const bulletCls =
    tone === 'alert'     ? 'status-dot-red'  :
    tone === 'attention' ? 'status-dot-yellow' :
    tone === 'positive'  ? 'status-dot-green'  :
                           'bg-bone-300'

  const isHot = tone === 'alert' || tone === 'attention'

  return (
    <Link href={href} className="flex items-center gap-4 px-6 py-4 hover:bg-sage-500/[0.05] transition-colors duration-mh-fast ease-mh group">
      <span className={cn('w-1.5 h-1.5 rounded-full flex-shrink-0', bulletCls)} />
      <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-[1fr_auto] md:items-baseline md:gap-4">
        <div>
          <div className="kicker !text-ink-500 !text-[10.5px]">{label}</div>
          {secondary && (
            <div className="text-[12px] text-ink-400 mt-1">{secondary}</div>
          )}
        </div>
        <div className="flex items-baseline gap-2 mt-1 md:mt-0">
          <span className={cn('font-display whitespace-nowrap tabular-nums', isHot ? 'text-2xl' : 'text-base', valueCls)}>
            {primary}
          </span>
          {typeof count === 'number' && count > 0 && (
            <span className="mono-label !text-[10px]">
              {count} {count === 1 ? tt('common.caseOne', 'caso') : tt('common.caseMany', 'casos')}
            </span>
          )}
        </div>
      </div>
      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 group-hover:translate-x-0.5 transition-transform duration-mh-fast ease-mh flex-shrink-0" />
    </Link>
  )
}
