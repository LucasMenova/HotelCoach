'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { formatTime } from '@/lib/utils'
import Link from 'next/link'
import { Plus, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useTheme } from '@/contexts/ThemeContext'

export default function TasksPage() {
  const { checklists, addChecklist, staff: staffMembers } = useData()
  const { t } = useTheme()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', area: '', assignedTo: '' })

  const handleCreate = () => {
    const staff = staffMembers.find(s => s.id === form.assignedTo)
    if (!form.name.trim() || !staff) { toast.error(t('tasks.fillNameAssignee')); return }
    const due = new Date(); due.setHours(due.getHours() + 3)
    addChecklist({
      id: `task-new-${Date.now()}`, templateId: 'custom', templateName: form.name.trim(),
      assignedTo: staff.id, assignedToName: staff.name, status: 'pending', dueDate: due,
      area: form.area || 'Geral', completionPercentage: 0, items: [],
    })
    toast.success(`${t('tasks.title')} "${form.name}" ${t('tasks.assigned')} ${staff.name.split(' ')[0]}`)
    setForm({ name: '', area: '', assignedTo: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('tasks.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('tasks.title')}</h1>
            <p className="text-sm text-ink-400">{checklists.length} {t('tasks.today')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('tasks.new')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('tasks.new')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder={t('tasks.taskDesc')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
              <div className="grid grid-cols-2 gap-2">
                <input type="text" placeholder={t('tasks.areaPlaceholder')} value={form.area} onChange={e => setForm(p => ({ ...p, area: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <select value={form.assignedTo} onChange={e => setForm(p => ({ ...p, assignedTo: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="">{t('checklists.assignTo')}</option>
                  {staffMembers.filter(s => s.onDuty).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <button onClick={handleCreate} disabled={!form.name.trim() || !form.assignedTo} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('tasks.createTask')}
              </button>
            </div>
          </div>
        )}

        <div className="space-y-3">
          {checklists.map(exec => (
            <Link key={exec.id} href={`/manager/checklists/${exec.id}`} className="card-luxury p-4 flex items-center gap-4 hover:shadow-luxury-md transition-shadow">
              <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${exec.status === 'completed' ? 'status-dot-green' : exec.status === 'overdue' ? 'status-dot-red' : 'status-dot-yellow'}`} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-ink-600">{exec.templateName}</p>
                <p className="text-xs text-ink-400 mt-0.5">{exec.assignedToName} · {exec.area}</p>
              </div>
              <div className="text-right flex-shrink-0">
                <StatusBadge status={exec.status} size="sm" />
                <p className="text-xs text-ink-400 mt-1">{formatTime(exec.dueDate)}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  )
}
