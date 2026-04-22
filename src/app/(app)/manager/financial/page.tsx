'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useChartColors } from '@/lib/useChartColors'
import { useData } from '@/contexts/DataContext'
import { useProperty } from '@/contexts/PropertyContext'
import { formatCurrency, expenseCategoryKey, expenseCategoryOptions } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { Plus, Receipt, TrendingDown, Check, X } from 'lucide-react'
import toast from 'react-hot-toast'
import NotaFiscalScanner from '@/components/financial/NotaFiscalScanner'
import { CapexProjectCard } from '@/components/financial/CapexProjectCard'
import { CapexProjectDetail } from '@/components/financial/CapexProjectDetail'
import { NewCapexProjectForm } from '@/components/financial/NewCapexProjectForm'
import { IntelligenceTab } from '@/components/financial/IntelligenceTab'
import { AnnualTab } from '@/components/financial/AnnualTab'

export default function ManagerFinancialPage() {
  const { t } = useTheme()
  const chartColors = useChartColors()
  const { formatDate, formatRelative } = useLocalizedFormatters()
  const { expenseList, addExpense, approvals: purchaseApprovals, updateApproval, capexProjects, occupancy, monthlyBudgetData, monthlyTrendData } = useData()
  const monthlyBudget = monthlyBudgetData
  const monthlyTrend = monthlyTrendData
  const { currentProperty } = useProperty()
  const [activeTab, setActiveTab] = useState<'overview' | 'expenses' | 'investments' | 'intelligence' | 'annual' | 'approvals' | 'scanner'>('overview')
  const [showExpenseForm, setShowExpenseForm] = useState(false)
  const [expForm, setExpForm] = useState({ description: '', amount: '', category: 'Alimentação', supplier: '', isGuestRelated: false })
  const today = new Date()
  const hasOccupancyToday = occupancy.some(o => {
    const od = new Date(o.date)
    return od.getFullYear() === today.getFullYear() &&
      od.getMonth() === today.getMonth() &&
      od.getDate() === today.getDate() &&
      o.status === 'occupied'
  })
  const [selectedCapexId, setSelectedCapexId] = useState<string | null>(null)
  const [showNewCapex, setShowNewCapex] = useState(false)
  const selectedProject = capexProjects.find(p => p.id === selectedCapexId) || null

  const handleAddExpense = () => {
    if (!expForm.description.trim() || !expForm.amount) { toast.error(t('financial.fillDescValue')); return }
    addExpense({
      id: `exp-new-${Date.now()}`, date: new Date(), amount: parseFloat(expForm.amount) || 0,
      category: expForm.category, description: expForm.description.trim(),
      supplierName: expForm.supplier || undefined, registeredBy: 'fernanda', status: 'registered',
      expenseType: 'opex',
      isGuestRelated: expForm.isGuestRelated || undefined,
    })
    toast.success(`"${expForm.description}" ${t('financial.registered')}`)
    setExpForm({ description: '', amount: '', category: 'Alimentação', supplier: '', isGuestRelated: false })
    setShowExpenseForm(false)
  }

  const handleApprove = (id: string) => {
    updateApproval(id, { status: 'approved', approvedBy: 'thiago' })
    toast.success(t('approvals.approvedMsg'))
  }

  const handleReject = (id: string) => {
    updateApproval(id, { status: 'rejected' })
    toast(t('approvals.rejectedMsg'), { icon: '✕' })
  }

  const opexSpent = expenseList.filter(e => e.expenseType === 'opex').reduce((s, e) => s + e.amount, 0)
  const capexSpent = expenseList.filter(e => e.expenseType === 'capex').reduce((s, e) => s + e.amount, 0)
  const totalSpent = opexSpent + capexSpent
  const budget = monthlyBudget?.total || 0
  const lastMonth = monthlyTrend.length >= 2 ? monthlyTrend[monthlyTrend.length - 2].value : totalSpent
  const diff = lastMonth > 0 ? ((totalSpent - lastMonth) / lastMonth * 100) : 0

  return (
    <div className="page-enter">
      <Header title={t('financial.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('financial.title')}</h1>
            <p className="text-sm text-ink-400">{t('financial.subtitle')}</p>
          </div>
          <button
            onClick={() => setShowExpenseForm(true)}
            className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
          >
            <Plus size={16} strokeWidth={1.5} />
            <span className="hidden sm:inline">{t('financial.newExpense')}</span>
          </button>
        </div>

        {showExpenseForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('financial.newExpense')}</h3>
              <button onClick={() => setShowExpenseForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder={t('description')} value={expForm.description} onChange={e => setExpForm(p => ({ ...p, description: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="number" inputMode="decimal" placeholder={t('financial.valuePlaceholder')} value={expForm.amount} onChange={e => setExpForm(p => ({ ...p, amount: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <select value={expForm.category} onChange={e => setExpForm(p => ({ ...p, category: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  {expenseCategoryOptions.map(opt => <option key={opt.pt} value={opt.pt}>{t(opt.key)}</option>)}
                </select>
              </div>
              <input type="text" placeholder={t('financial.supplierOptional')} value={expForm.supplier} onChange={e => setExpForm(p => ({ ...p, supplier: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              {hasOccupancyToday && (
                <label className="flex items-center gap-2 text-xs text-ink-500 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={expForm.isGuestRelated}
                    onChange={e => setExpForm(p => ({ ...p, isGuestRelated: e.target.checked }))}
                    className="rounded border-bone-300 text-sage-500 focus:ring-sage-400"
                  />
                  {t('expense.guestRelated')}
                </label>
              )}
              <button onClick={handleAddExpense} disabled={!expForm.description.trim() || !expForm.amount} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {`${t('add')} ${t('financial.expenses')}`}
              </button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-6 overflow-x-auto">
          {[
            { id: 'overview', label: t('financial.overview') },
            { id: 'expenses', label: t('financial.expenses') },
            { id: 'investments', label: `${t('financial.investments.tabShort')}${capexProjects.length > 0 ? ` (${capexProjects.length})` : ''}` },
            { id: 'intelligence', label: t('intel.tabShort') },
            { id: 'annual', label: t('annual.tabShort') },
            { id: 'approvals', label: `${t('financial.approvals')} (${purchaseApprovals.filter(a => a.status === 'pending').length})` },
            { id: 'scanner', label: t('financial.scanner') },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`flex-shrink-0 flex-1 min-w-fit py-2 px-3 rounded-lg text-sm font-medium transition-all whitespace-nowrap ${
                activeTab === tab.id ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400 hover:text-ink-500'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'overview' && (
          <div className="space-y-5">
            {/* Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="card-luxury p-5">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('financial.totalSpent')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{formatCurrency(totalSpent)}</p>
                <div className="mt-2 pt-2 border-t border-bone-100 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-500">{t('financial.opex')}</span>
                    <span className="text-ink-600 font-medium">{formatCurrency(opexSpent)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-500">{t('financial.capex')}</span>
                    <span className="text-ink-600 font-medium">{formatCurrency(capexSpent)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 mt-3">
                  <TrendingDown size={13} strokeWidth={1.5} className="text-status-ready" />
                  <span className="text-xs text-status-ready">{Math.abs(diff).toFixed(0)}% {t('financial.belowLastMonth')}</span>
                </div>
              </div>
              <div className="card-luxury p-5">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('financial.budget')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{formatCurrency(budget)}</p>
                <p className="text-xs text-ink-400 mt-2">{budget > 0 ? ((totalSpent / budget) * 100).toFixed(0) : 0}% {t('financial.used')}</p>
              </div>
              <div className="card-luxury p-5">
                <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('financial.balance')}</p>
                <p className="font-display text-3xl text-sage-600">{formatCurrency(budget - totalSpent)}</p>
                <p className="text-xs text-ink-400 mt-2">{t('financial.available')}</p>
              </div>
            </div>

            {/* Budget by Category */}
            <div className="card-luxury p-6">
              <h2 className="font-display text-lg text-ink-600 mb-5">{t('financial.budgetByCategory')}</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyBudget?.categories || []} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                    <XAxis dataKey="category" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => t(expenseCategoryKey(v))} />
                    <YAxis tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `${(v/1000).toFixed(0)}k`} />
                    <Tooltip formatter={(v: number) => formatCurrency(v)} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                    <Bar dataKey="budgeted" fill={chartColors.sageLight} radius={[4, 4, 0, 0]} name={t('financial.budgeted')} />
                    <Bar dataKey="spent" fill={chartColors.sage} radius={[4, 4, 0, 0]} name={t('financial.spent')} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'expenses' && (
          <div className="space-y-2">
            {expenseList.map(exp => (
              <div key={exp.id} className="card-luxury p-4 flex items-start gap-4">
                <div className="flex-shrink-0 w-10 h-10 bg-bone-100 rounded-xl flex items-center justify-center">
                  <Receipt size={16} strokeWidth={1.5} className="text-ink-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-ink-600">{exp.description}</p>
                      <p className="text-xs text-ink-400 mt-0.5">
                        {t(expenseCategoryKey(exp.category))}{exp.supplierName ? ` · ${exp.supplierName}` : ''}
                      </p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="font-medium text-ink-700">{formatCurrency(exp.amount)}</p>
                      <p className="text-xs text-ink-400 mt-0.5">{formatDate(exp.date)}</p>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'investments' && (
          <div>
            {selectedProject ? (
              <CapexProjectDetail
                project={selectedProject}
                expenses={expenseList}
                onBack={() => setSelectedCapexId(null)}
              />
            ) : (
              <>
                <div className="flex items-center justify-between mb-4">
                  <p className="text-sm text-ink-500">
                    {capexProjects.length} {capexProjects.length === 1 ? t('capex.title').toLowerCase().slice(0, -1) : t('capex.title').toLowerCase()}
                  </p>
                  {!showNewCapex && (
                    <button
                      onClick={() => setShowNewCapex(true)}
                      className="flex items-center gap-1.5 bg-sage-500 hover:bg-sage-600 text-white px-3 py-2 rounded-xl text-xs font-medium transition-colors"
                    >
                      <Plus size={14} strokeWidth={1.5} /> {t('capex.newProject')}
                    </button>
                  )}
                </div>
                {showNewCapex && (
                  <NewCapexProjectForm
                    propertyId={currentProperty.id.replace('sp-', '').replace('rj-', '')}
                    onClose={() => setShowNewCapex(false)}
                  />
                )}
                {capexProjects.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {capexProjects.map(project => (
                      <CapexProjectCard
                        key={project.id}
                        project={project}
                        expenses={expenseList}
                        onClick={() => setSelectedCapexId(project.id)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="card-luxury p-8 text-center">
                    <p className="font-display text-base text-ink-600 mb-1">{t('capex.noneYet')}</p>
                    <p className="text-xs text-ink-400">{t('capex.noneYetDesc')}</p>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === 'intelligence' && monthlyBudget && (
          <IntelligenceTab expenses={expenseList} occupancy={occupancy} budget={monthlyBudget} />
        )}

        {activeTab === 'annual' && (
          <AnnualTab />
        )}

        {activeTab === 'scanner' && (
          <NotaFiscalScanner />
        )}

        {activeTab === 'approvals' && (
          <div className="space-y-3">
            {purchaseApprovals.map(approval => (
              <div key={approval.id} className="card-luxury overflow-hidden">
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-medium text-clay-400 bg-status-attention-soft border border-status-attention-border px-2 py-0.5 rounded-full">
                          {t(expenseCategoryKey(approval.category))}
                        </span>
                      </div>
                      <p className="font-medium text-ink-600">{approval.item}</p>
                      <p className="text-xs text-ink-400 mt-0.5">
                        {approval.supplierName && `${approval.supplierName} · `}
                        {t('financial.requestedAgo')} {formatRelative(approval.requestedAt)}
                      </p>
                      <p className="text-sm text-ink-500 mt-2">{approval.justification}</p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="font-display text-xl text-ink-700">{formatCurrency(approval.amount)}</p>
                      <span className={`text-xs px-2 py-0.5 rounded-full border mt-1 inline-block ${
                        approval.status === 'pending' ? 'bg-status-attention-soft border-status-attention-border text-status-attention-text' :
                        approval.status === 'approved' ? 'bg-status-ready-soft border-status-ready-border text-status-ready-text' :
                        'bg-status-alert-soft border-status-alert-border text-status-alert-text'
                      }`}>
                        {approval.status === 'pending' ? t('financial.awaiting') : approval.status === 'approved' ? t('financial.approvedLabel') : t('financial.rejectedLabel')}
                      </span>
                    </div>
                  </div>
                </div>
                {approval.status === 'pending' && (
                  <div className="px-5 pb-4 flex gap-2">
                    <button
                      onClick={() => handleReject(approval.id)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg border border-status-alert-border text-status-alert text-sm font-medium hover:bg-status-alert-soft transition-colors"
                    >
                      <X size={14} strokeWidth={1.5} />
                      {t('approvals.reject')}
                    </button>
                    <button
                      onClick={() => handleApprove(approval.id)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-sage-500 text-white text-sm font-medium hover:bg-sage-600 transition-colors"
                    >
                      <Check size={14} strokeWidth={1.5} />
                      {t('approvals.approve')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
