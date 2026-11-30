'use client'

import { useState } from 'react'
import { motion } from 'framer-motion'
import { X } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import Header from '@/components/layout/Header'
import { ApprovalCard } from '@/components/dashboard/ApprovalCard'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, formatCurrency } from '@/lib/utils'
import toast from 'react-hot-toast'

export default function ApprovalsPage() {
  const { t, tt } = useTheme()
  const { mode } = useFx()
  const { approvals, updateApproval } = useData()
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all')

  const handleApprove = (id: string) => {
    updateApproval(id, { status: 'approved', approvedBy: 'thiago' })
    toast.success(t('approvals.approvedMsg'))
  }

  const handleReject = (id: string) => {
    updateApproval(id, { status: 'rejected' })
    toast(t('approvals.rejectedMsg'), { icon: <X size={16} strokeWidth={1.5} style={{ color: '#E07A86' }} /> })
  }

  const filtered = filter === 'all' ? approvals : approvals.filter(a => a.status === filter)

  const pending = approvals.filter(a => a.status === 'pending')
  const pendingTotal = pending.reduce((s, a) => s + Number(a.amount || 0), 0)

  const tabs = [
    { id: 'all', label: t('approvals.all'), count: approvals.length },
    { id: 'pending', label: t('approvals.pending'), count: pending.length },
    { id: 'approved', label: t('approvals.approved'), count: approvals.filter(a => a.status === 'approved').length },
    { id: 'rejected', label: t('approvals.rejected'), count: approvals.filter(a => a.status === 'rejected').length },
  ]

  return (
    <div>
      <Header title={t('approvals.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <Reveal>
          <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-5">
            <div className="min-w-0">
              <p className="kicker mb-3">{tt('approvals.kicker', 'Compras · decisões')}</p>
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-mh-display-l">
                {t('approvals.title')}
              </h1>
              <p className="text-sm text-ink-400 mt-2">{t('approvals.subtitle')}</p>
            </div>
            {pending.length > 0 ? (
              <div className="cc-card-agora px-5 py-4 shrink-0">
                <p className="mono-label">{t('approvals.pending')} · <span className="tabular-nums">{pending.length}</span></p>
                <p className="font-display text-[28px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                  <CountUp value={pendingTotal} format={formatCurrency} />
                </p>
              </div>
            ) : null}
          </header>
        </Reveal>

        {/* Filtros — pílula de vidro com indicador que desliza */}
        <Reveal delay={0.05}>
          <div role="tablist" aria-label={t('approvals.title')} className="glass-subtle !rounded-full inline-flex max-w-full gap-1 p-1 overflow-x-auto">
            {tabs.map(tab => {
              const active = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.id as typeof filter)}
                  className={cn(
                    'relative flex-shrink-0 inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-full text-xs font-medium whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                    active ? 'text-ink-700' : 'text-ink-400 hover:text-ink-600',
                  )}
                >
                  {active ? (
                    mode === 'lite' ? (
                      <span aria-hidden className="mh-nav-pill absolute inset-0 rounded-full" />
                    ) : (
                      <motion.span
                        aria-hidden
                        layoutId="owner-approvals-tab"
                        className="mh-nav-pill absolute inset-0 rounded-full"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      />
                    )
                  ) : null}
                  <span className="relative">{tab.label}</span>
                  {tab.count > 0 && (
                    <span
                      className={cn(
                        'relative font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded-full',
                        active ? 'bg-sage-500 text-bone-50' : 'bg-bone-100 text-ink-400',
                      )}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </Reveal>

        {filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              title={t('approvals.noApprovals')}
              description={t('approvals.noApprovalsDesc')}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {filtered.map(approval => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                onApprove={approval.status === 'pending' ? handleApprove : undefined}
                onReject={approval.status === 'pending' ? handleReject : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
