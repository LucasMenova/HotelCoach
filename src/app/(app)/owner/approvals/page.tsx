'use client'

import { useState } from 'react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import Header from '@/components/layout/Header'
import { ApprovalCard } from '@/components/dashboard/ApprovalCard'
import { EmptyState } from '@/components/shared/EmptyState'
import { CheckSquare } from 'lucide-react'
import toast from 'react-hot-toast'

export default function ApprovalsPage() {
  const { t } = useTheme()
  const { approvals, updateApproval } = useData()
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all')

  const handleApprove = (id: string) => {
    updateApproval(id, { status: 'approved', approvedBy: 'thiago' })
    toast.success(t('approvals.approvedMsg'))
  }

  const handleReject = (id: string) => {
    updateApproval(id, { status: 'rejected' })
    toast(t('approvals.rejectedMsg'), { icon: '✗' })
  }

  const filtered = filter === 'all' ? approvals : approvals.filter(a => a.status === filter)

  const tabs = [
    { id: 'all', label: t('approvals.all'), count: approvals.length },
    { id: 'pending', label: t('approvals.pending'), count: approvals.filter(a => a.status === 'pending').length },
    { id: 'approved', label: t('approvals.approved'), count: approvals.filter(a => a.status === 'approved').length },
    { id: 'rejected', label: t('approvals.rejected'), count: approvals.filter(a => a.status === 'rejected').length },
  ]

  return (
    <div className="page-enter">
      <Header title={t('approvals.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="mb-6">
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('approvals.title')}</h1>
          <p className="text-sm text-ink-400">{t('approvals.subtitle')}</p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-6 overflow-x-auto">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`flex-shrink-0 flex items-center justify-center gap-1 py-2 px-3 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-white text-ink-600 shadow-luxury'
                  : 'text-ink-400 hover:text-ink-500'
              }`}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${filter === tab.id ? 'bg-bone-100 text-ink-500' : 'bg-bone-200 text-ink-400'}`}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={<CheckSquare size={24} strokeWidth={1.5} className="text-ink-300" />}
            title={t('approvals.noApprovals')}
            description={t('approvals.noApprovalsDesc')}
          />
        ) : (
          <div className="space-y-3">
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
