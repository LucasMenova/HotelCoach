'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { StatusBadge, SemaphoreDot } from '@/components/shared/StatusBadge'
import { EmptyState } from '@/components/shared/EmptyState'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { formatTime, getStaffRoleLabel, cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import {
  Plus, ClipboardList, X, Search, Users, Clock, CheckCircle2,
  AlertCircle, TrendingUp, BarChart2, Calendar, Repeat, Link2, User
} from 'lucide-react'
import toast from 'react-hot-toast'

type FilterStatus = 'all' | 'pending' | 'in_progress' | 'completed' | 'overdue'
type ViewMode = 'active' | 'history' | 'stats'

export default function ChecklistsPage() {
  const { checklists, addChecklist, checklistTemplateList: checklistTemplates, staff: staffMembers, supplierList: suppliers } = useData()
  const { t } = useTheme()
  const { formatRelative } = useLocalizedFormatters()
  const [filter, setFilter] = useState<FilterStatus>('all')
  const [showForm, setShowForm] = useState(false)
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('active')
  const [form, setForm] = useState({
    templateId: '', assignedTo: [] as string[], notes: '', linkedSupplier: '', linkedProtocol: '',
  })

  // ─── Stats ───
  const stats = useMemo(() => {
    const total = checklists.length
    const completed = checklists.filter(c => c.status === 'completed').length
    const overdue = checklists.filter(c => c.status === 'overdue').length
    const inProgress = checklists.filter(c => c.status === 'in_progress').length
    const avgCompletion = total > 0 ? Math.round(checklists.reduce((s, c) => s + c.completionPercentage, 0) / total) : 0
    const byArea = checklists.reduce<Record<string, { total: number; completed: number }>>((acc, c) => {
      if (!acc[c.area]) acc[c.area] = { total: 0, completed: 0 }
      acc[c.area].total++
      if (c.status === 'completed') acc[c.area].completed++
      return acc
    }, {})
    const byStaff = checklists.reduce<Record<string, { name: string; total: number; completed: number }>>((acc, c) => {
      if (!acc[c.assignedTo]) acc[c.assignedTo] = { name: c.assignedToName, total: 0, completed: 0 }
      acc[c.assignedTo].total++
      if (c.status === 'completed') acc[c.assignedTo].completed++
      return acc
    }, {})
    return { total, completed, overdue, inProgress, avgCompletion, byArea, byStaff }
  }, [checklists])

  // ─── Search & Filter ───
  const filtered = checklists
    .filter(c => filter === 'all' || c.status === filter)
    .filter(c => {
      if (!search) return true
      const q = search.toLowerCase()
      return c.templateName.toLowerCase().includes(q) || c.assignedToName.toLowerCase().includes(q) || c.area.toLowerCase().includes(q)
    })

  const counts = {
    all: checklists.length, pending: checklists.filter(c => c.status === 'pending').length,
    in_progress: checklists.filter(c => c.status === 'in_progress').length,
    completed: checklists.filter(c => c.status === 'completed').length,
    overdue: checklists.filter(c => c.status === 'overdue').length,
  }

  const tabs: { id: FilterStatus; label: string }[] = [
    { id: 'all', label: t('all') }, { id: 'pending', label: t('checklists.pending') },
    { id: 'in_progress', label: t('checklists.inProgress') }, { id: 'completed', label: t('checklists.completed') }, { id: 'overdue', label: t('checklists.overdue') },
  ]

  const statusToDot: Record<string, 'green' | 'yellow' | 'red'> = { completed: 'green', in_progress: 'yellow', pending: 'yellow', overdue: 'red' }

  const recurrenceLabel: Record<string, string> = { daily: t('checklists.daily'), weekly: t('checklists.weekly'), monthly: t('checklists.monthly'), event: t('checklists.byEvent'), manual: t('checklists.manual') }

  // ─── Multi-assign toggle ───
  const toggleAssignee = (id: string) => {
    setForm(p => ({
      ...p,
      assignedTo: p.assignedTo.includes(id) ? p.assignedTo.filter(a => a !== id) : [...p.assignedTo, id],
    }))
  }

  const handleCreate = () => {
    const template = checklistTemplates.find(t => t.id === form.templateId)
    if (!template || form.assignedTo.length === 0) { toast.error(t('checklists.selectModelAssignee')); return }
    const due = new Date(); due.setHours(due.getHours() + 2)
    // Create one checklist per assignee
    form.assignedTo.forEach(staffId => {
      const staff = staffMembers.find(s => s.id === staffId)
      if (!staff) return
      addChecklist({
        id: `exec-new-${Date.now()}-${staffId}`, templateId: template.id, templateName: template.name,
        assignedTo: staff.id, assignedToName: staff.name, status: 'pending', dueDate: due,
        area: template.area, completionPercentage: 0,
        items: template.items.map(i => ({ itemId: i.id, completed: false })),
      })
    })
    const names = form.assignedTo.map(id => staffMembers.find(s => s.id === id)?.name.split(' ')[0]).filter(Boolean).join(', ')
    toast.success(`"${template.name}" ${t('checklists.assignedTo')} ${names}`)
    setForm({ templateId: '', assignedTo: [], notes: '', linkedSupplier: '', linkedProtocol: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('checklists.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('checklists.title')}</h1>
            <p className="text-sm text-ink-400">{checklists.length} checklists · {stats.completed} {t('checklists.completedCount').toLowerCase()} · {stats.overdue > 0 ? `${stats.overdue} ${t('checklists.overdue').toLowerCase()}${stats.overdue > 1 ? 's' : ''}` : t('checklists.noneOverdue')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('checklists.new')}</span>
          </button>
        </div>

        {/* ═══ View Mode Tabs ═══ */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-5">
          {([
            { id: 'active' as ViewMode, label: t('checklists.active'), icon: <ClipboardList size={13} strokeWidth={1.5} /> },
            { id: 'history' as ViewMode, label: t('checklists.history'), icon: <Clock size={13} strokeWidth={1.5} /> },
            { id: 'stats' as ViewMode, label: t('checklists.stats'), icon: <BarChart2 size={13} strokeWidth={1.5} /> },
          ]).map(tab => (
            <button key={tab.id} onClick={() => setViewMode(tab.id)}
              className={cn('flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium transition-all',
                viewMode === tab.id ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400 hover:text-ink-500'
              )}>
              {tab.icon} {tab.label}
            </button>
          ))}
        </div>

        {/* ═══ CREATION FORM ═══ */}
        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('checklists.new')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <select value={form.templateId} onChange={e => setForm(p => ({ ...p, templateId: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                <option value="">{t('checklists.selectTemplate')}</option>
                {checklistTemplates.map(t => (
                  <option key={t.id} value={t.id}>{t.name} — {t.area} ({t.items.length} itens, ~{t.estimatedMinutes}min)</option>
                ))}
              </select>

              {/* Multi-assignee selector */}
              <div>
                <p className="text-xs text-ink-400 mb-2 flex items-center gap-1"><Users size={12} strokeWidth={1.5} /> {t('checklists.assignMultiple')}</p>
                <div className="flex flex-wrap gap-1.5">
                  {staffMembers.filter(s => s.onDuty).map(s => (
                    <button key={s.id} onClick={() => toggleAssignee(s.id)}
                      className={cn('text-xs px-2.5 py-1.5 rounded-lg border transition-all flex items-center gap-1',
                        form.assignedTo.includes(s.id)
                          ? 'bg-sage-500 text-white border-sage-500'
                          : 'bg-white text-ink-500 border-bone-200 hover:border-sage-300'
                      )}>
                      <User size={11} strokeWidth={1.5} />
                      {s.name.split(' ')[0]}
                      <span className="text-[10px] opacity-70">{getStaffRoleLabel(s.staffRole || 'general')}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional linking */}
              <div className="grid grid-cols-2 gap-2">
                <select value={form.linkedSupplier} onChange={e => setForm(p => ({ ...p, linkedSupplier: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-xs bg-white focus:outline-none focus:border-sage-400 text-ink-500">
                  <option value="">{t('checklists.linkSupplier')}</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <input type="text" placeholder={t('checklists.notesLink')} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-xs bg-white focus:outline-none focus:border-sage-400" />
              </div>

              <button onClick={handleCreate} disabled={!form.templateId || form.assignedTo.length === 0}
                className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('checklists.createAssign')} {form.assignedTo.length > 1 ? `(${form.assignedTo.length} ${t('checklists.persons')})` : ''}
              </button>
            </div>
          </div>
        )}

        {/* ═══ STATS VIEW ═══ */}
        {viewMode === 'stats' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="card-luxury p-4 text-center">
                <p className="text-[10px] text-ink-400 uppercase">{t('checklists.total')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{stats.total}</p>
              </div>
              <div className="card-luxury p-4 text-center">
                <p className="text-[10px] text-ink-400 uppercase">{t('checklists.completedCount')}</p>
                <p className="font-display text-2xl text-status-ready-text">{stats.completed}</p>
              </div>
              <div className="card-luxury p-4 text-center">
                <p className="text-[10px] text-ink-400 uppercase">{t('checklists.overdueCount')}</p>
                <p className="font-display text-2xl text-status-alert-text">{stats.overdue}</p>
              </div>
              <div className="card-luxury p-4 text-center">
                <p className="text-[10px] text-ink-400 uppercase">{t('checklists.avgCompletion')}</p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{stats.avgCompletion}%</p>
              </div>
            </div>

            {/* By Area */}
            <div className="card-luxury p-5">
              <h3 className="text-sm font-medium text-ink-500 mb-3">{t('checklists.byArea')}</h3>
              <div className="space-y-2">
                {Object.entries(stats.byArea).map(([area, data]) => (
                  <div key={area} className="flex items-center gap-3">
                    <span className="text-xs text-ink-500 w-32 truncate">{area}</span>
                    <div className="flex-1 h-2 bg-bone-100 rounded-full overflow-hidden">
                      <div className="h-full bg-sage-400 rounded-full" style={{ width: `${data.total > 0 ? (data.completed / data.total) * 100 : 0}%` }} />
                    </div>
                    <span className="text-xs text-ink-400 w-12 text-right">{data.completed}/{data.total}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* By Staff */}
            <div className="card-luxury p-5">
              <h3 className="text-sm font-medium text-ink-500 mb-3">{t('checklists.byStaff')}</h3>
              <div className="space-y-2">
                {Object.entries(stats.byStaff).sort((a, b) => b[1].completed - a[1].completed).map(([id, data]) => (
                  <div key={id} className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-full bg-sage-100 flex items-center justify-center text-sage-700 text-xs font-medium flex-shrink-0">{data.name.charAt(0)}</div>
                    <span className="text-xs text-ink-500 w-28 truncate font-medium">{data.name}</span>
                    <div className="flex-1 h-2 bg-bone-100 rounded-full overflow-hidden">
                      <div className="h-full bg-sage-400 rounded-full" style={{ width: `${data.total > 0 ? (data.completed / data.total) * 100 : 0}%` }} />
                    </div>
                    <span className="text-xs text-ink-400 w-12 text-right">{data.completed}/{data.total}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ═══ ACTIVE / HISTORY VIEW ═══ */}
        {(viewMode === 'active' || viewMode === 'history') && (
          <>
            {/* Search */}
            <div className="relative mb-4">
              <Search size={15} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
              <input type="text" placeholder={t('checklists.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-bone-200 text-sm bg-white focus:outline-none focus:border-sage-400" />
              {search && <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2"><X size={14} strokeWidth={1.5} className="text-ink-300" /></button>}
            </div>

            {/* Filter pills */}
            <div className="flex gap-1.5 flex-wrap mb-5">
              {tabs.map(tab => (
                <button key={tab.id} onClick={() => setFilter(tab.id)} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${filter === tab.id ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200'}`}>
                  {tab.label}
                  {counts[tab.id] > 0 && <span className={`px-1.5 py-0.5 rounded-full text-xs ${filter === tab.id ? 'bg-white/20 text-white' : 'bg-ink-100 text-ink-500'}`}>{counts[tab.id]}</span>}
                </button>
              ))}
            </div>

            {/* Checklist Cards */}
            {filtered.length === 0 ? (
              <EmptyState icon={<ClipboardList size={24} strokeWidth={1.5} className="text-ink-300" />} title={t('checklists.noChecklists')} description={t('checklists.noChecklistsDesc')} />
            ) : (
              <div className="space-y-3">
                {filtered.map(exec => {
                  const tpl = checklistTemplates.find(t => t.id === exec.templateId)
                  return (
                    <Link key={exec.id} href={`/manager/checklists/${exec.id}`} className="card-luxury p-4 hover:shadow-luxury-md transition-shadow block">
                      <div className="flex items-start gap-3">
                        <SemaphoreDot status={statusToDot[exec.status]} size="md" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <h3 className="font-medium text-ink-600 text-sm">{exec.templateName}</h3>
                            <StatusBadge status={exec.status} size="sm" />
                            {tpl && (
                              <span className="text-[10px] text-ink-300 bg-bone-50 border border-bone-200 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                                <Repeat size={8} strokeWidth={1.5} /> {recurrenceLabel[tpl.recurrence] || tpl.recurrence}
                              </span>
                            )}
                          </div>
                          {/* Linked info — @mentions style */}
                          <div className="flex items-center gap-2 flex-wrap text-xs text-ink-400">
                            <span className="flex items-center gap-1"><User size={11} strokeWidth={1.5} /> {exec.assignedToName}</span>
                            <span>·</span>
                            <span>{exec.area}</span>
                            {tpl && <span className="text-ink-300">· {tpl.items.length} itens · ~{tpl.estimatedMinutes}min</span>}
                          </div>
                          {/* Progress bar */}
                          <div className="flex items-center gap-3 mt-2">
                            <div className="flex-1 h-1.5 bg-bone-100 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${exec.completionPercentage === 100 ? 'bg-sage-400' : exec.status === 'overdue' ? 'bg-status-red' : 'bg-clay-300'}`} style={{ width: `${exec.completionPercentage}%` }} />
                            </div>
                            <span className="text-xs text-ink-500 flex-shrink-0">{exec.completionPercentage}%</span>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-xs text-ink-400">{formatTime(exec.dueDate)}</p>
                          <p className="text-xs text-ink-300 mt-0.5">{t('checklists.deadline')}</p>
                          {exec.completedAt && <p className="text-[10px] text-sage-700 mt-1">{formatRelative(exec.completedAt)}</p>}
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}
          </>
        )}

        {/* ═══ TEMPLATES ═══ */}
        {viewMode === 'active' && (
          <div className="mt-8">
            <div className="flex items-center gap-3 mb-4"><h2 className="font-display text-lg text-ink-600">{t('checklists.templates')}</h2><div className="flex-1 h-px bg-bone-200" /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {checklistTemplates.map(template => (
                <div key={template.id} className="card-luxury p-4">
                  <div className="flex items-start justify-between mb-2">
                    <div>
                      <h3 className="text-sm font-medium text-ink-600">{template.name}</h3>
                      <p className="text-xs text-ink-400 mt-0.5">{template.area}</p>
                    </div>
                    <span className="text-xs bg-bone-100 text-ink-500 px-2 py-0.5 rounded-full">{template.items.length} itens</span>
                  </div>
                  {template.description && <p className="text-xs text-ink-400 line-clamp-2 mb-2">{template.description}</p>}
                  <div className="flex items-center justify-between mt-2">
                    <div className="flex items-center gap-2 text-[10px] text-ink-300">
                      <span className="flex items-center gap-0.5"><Clock size={9} strokeWidth={1.5} /> ~{template.estimatedMinutes}min</span>
                      <span className="flex items-center gap-0.5"><Repeat size={9} strokeWidth={1.5} /> {recurrenceLabel[template.recurrence]}</span>
                    </div>
                    <button onClick={() => { setForm({ ...form, templateId: template.id, assignedTo: [] }); setShowForm(true) }} className="text-xs text-sage-600 hover:text-sage-700 font-medium">+ {t('create')}</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
