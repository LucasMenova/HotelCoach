'use client'

// Owner Home — brand v2 + Finding #01 redesign.
//
// "The owner's home screen creates anxiety, not calm" — audit §01.
//
// Before: 7 full-width sections (greeting, semaphore 6-tile grid, pending
// approvals grid, delivery alerts, today's events, monthly digest,
// financial chart) + a FAB. 317 lines, lots of scroll, lots of repeated
// headings, the chart competing with the decision UI.
//
// After (this file): one calm layout —
//   1. Hero greeting (centered on mobile, left-aligned on desktop)
//   2. HouseStatusHero — sentence + single dot row (replaces the 6-tile grid)
//   3. PendingApprovalsCard — compact 3-row list with ONE CTA to /owner/approvals
//   4. Four SummaryRow entries — Hoje, Encomendas, Financeiro, Wellness
//   5. Attribution footer ("Atualizado há pouco · Fernanda cuidando")
//
// Empty variant (zero pending + all green) → <EmptyDayHero /> alone.
//
// What moved:
//   · Delivery Alerts section → collapsed into "Encomendas" SummaryRow
//   · Today's Events section → collapsed into "Hoje" SummaryRow
//   · Monthly Digest section → removed (lives at /owner/digest)
//   · <FinancialSummary /> chart → removed (lives at /owner/financial)
//   · "Falar com a equipe" FAB → removed (implied missing functionality)

import Header from '@/components/layout/Header'
import { HeroGreeting } from '@/components/shared/HeroGreeting'
import { HouseStatusHero } from '@/components/dashboard/HouseStatusHero'
import { PendingApprovalsCard } from '@/components/dashboard/PendingApprovalsCard'
import { SummaryRow } from '@/components/dashboard/SummaryRow'
import { EmptyDayHero } from '@/components/dashboard/EmptyDayHero'
import { Calendar, Package, DollarSign, Sparkles } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { formatCurrency, getGreeting } from '@/lib/utils'

export default function OwnerDashboard() {
  const { currentUser } = useAuth()
  const {
    semaphore: semaphoreAreas,
    events: scheduleEvents,
    deliveryList: deliveries,
    approvals,
    manager: activeManager,
    wellnessSessions,
    monthlyBudgetData,
  } = useData()
  const { t } = useTheme()

  const firstName = currentUser?.name.split(' ')[0] || 'Clara'
  const greeting = getGreeting()

  // ─── Derived state ───────────────────────────────────────────────

  const pending = approvals.filter((a) => a.status === 'pending').slice(0, 3)
  const pendingTotal = approvals
    .filter((a) => a.status === 'pending')
    .reduce((sum, a) => sum + (a.amount || 0), 0)

  const allGreen = semaphoreAreas.length > 0 && semaphoreAreas.every((a) => a.status === 'green')
  const isCalm = allGreen && pending.length === 0

  // Manager comes from DataContext.manager (derived from profiles with
  // role='manager' for the active property) — not from staff, which is
  // filtered to role='staff' only.
  const managerFirstName = activeManager?.name.split(' ')[0] || null

  // Hero greeting accent — editorial voice signals calm vs attention.
  const heroAccent = isCalm ? ' em ordem.' : '.'

  // ─── Empty day path ──────────────────────────────────────────────

  if (isCalm) {
    return (
      <div className="page-enter min-h-screen bg-cc-surface">
        <Header />
        <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-[1440px] mx-auto">
          <EmptyDayHero
            firstName={firstName}
            managerName={activeManager?.name}
          />
        </div>
      </div>
    )
  }

  // ─── Summary row copy derivations ────────────────────────────────

  const today = new Date()
  const todayEvents = scheduleEvents.filter((e) => {
    const d = new Date(e.startTime)
    return d.getDate() === today.getDate() && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear()
  })
  const todayDescription =
    todayEvents.length === 0
      ? t('owner.section.todayEmpty')
      : todayEvents.length === 1
      ? t('owner.section.todayOne')
      : t('owner.section.todayMany').replace('{count}', todayEvents.length.toString())

  const arrivedToday = deliveries.filter(
    (d) => d.status === 'delivered' || d.status === 'received',
  )
  const enRoute = deliveries.filter(
    (d) => d.status === 'in_transit' || d.status === 'shipped' || d.status === 'ordered',
  )
  const deliveriesDescription =
    arrivedToday.length === 0 && enRoute.length === 0
      ? t('owner.section.deliveriesEmpty')
      : arrivedToday.length > 0 && enRoute.length > 0
      ? t('owner.section.deliveriesMixed')
          .replace('{arrived}', arrivedToday.length.toString())
          .replace('{enRoute}', enRoute.length.toString())
      : arrivedToday.length > 0
      ? t('owner.section.deliveriesArrived').replace('{arrived}', arrivedToday.length.toString())
      : t('owner.section.deliveriesEnRoute').replace('{enRoute}', enRoute.length.toString())
  const deliveriesBadge =
    arrivedToday.length > 0
      ? { tone: 'ready' as const, label: t('owner.arrived') }
      : undefined

  const financialDescription = (() => {
    if (!monthlyBudgetData || monthlyBudgetData.total === 0) {
      return t('owner.section.financialNoBudget')
    }
    const pct = Math.round((monthlyBudgetData.totalSpent / monthlyBudgetData.total) * 100)
    return t('owner.section.financialUsage')
      .replace('{spent}', formatCurrency(monthlyBudgetData.totalSpent))
      .replace('{total}', formatCurrency(monthlyBudgetData.total))
      .replace('{pct}', pct.toString())
  })()

  // Wellness: sessions this week
  const weekAgo = new Date()
  weekAgo.setDate(weekAgo.getDate() - 7)
  const weekSessions = wellnessSessions.filter((s) => new Date(s.startTime) >= weekAgo).length
  const wellnessDescription =
    weekSessions === 0
      ? t('owner.section.wellnessEmpty')
      : t('owner.section.wellnessSessions').replace('{count}', weekSessions.toString())

  // Attribution footer
  const attributionText = managerFirstName
    ? t('owner.attribution').replace('{manager}', managerFirstName)
    : t('owner.attributionNoManager')

  // ─── Render ──────────────────────────────────────────────────────

  return (
    <div className="page-enter min-h-screen bg-cc-surface">
      <Header />

      <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-[1440px] mx-auto">
        {/* Single column, centered, comfortable reading width. Max-w-2xl
            keeps the page from stretching into a manager-like grid — this
            is the owner's calm view, not an operational dashboard. */}
        <div className="max-w-2xl mx-auto space-y-6">
          <HeroGreeting
            greeting={greeting}
            firstName={firstName}
            accent={heroAccent}
            size="sm"
          />

          <HouseStatusHero areas={semaphoreAreas} />

          {pending.length > 0 ? (
            <PendingApprovalsCard approvals={pending} total={pendingTotal} />
          ) : null}

          <div className="space-y-1 -mx-4">
            <SummaryRow
              icon={Calendar}
              title={t('owner.section.today')}
              description={todayDescription}
              href="/owner/schedule"
            />
            <SummaryRow
              icon={Package}
              title={t('owner.section.deliveries')}
              description={deliveriesDescription}
              href="/owner/requests"
              badge={deliveriesBadge}
            />
            <SummaryRow
              icon={DollarSign}
              title={t('owner.section.financial')}
              description={financialDescription}
              href="/owner/financial"
            />
            <SummaryRow
              icon={Sparkles}
              title={t('owner.section.wellness')}
              description={wellnessDescription}
              href="/owner/wellness"
            />
          </div>

          <footer className="text-center text-[11px] text-cc-text-muted font-mono pt-6">
            {attributionText}
          </footer>
        </div>
      </div>
    </div>
  )
}
