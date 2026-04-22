'use client'

import { useState } from 'react'
import { X, Plus } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import toast from 'react-hot-toast'
import type { CapexProject } from '@/lib/types'

interface Props {
  propertyId: string
  onClose: () => void
}

export function NewCapexProjectForm({ propertyId, onClose }: Props) {
  const { t } = useTheme()
  const { addCapexProject } = useData()
  const [form, setForm] = useState({
    name: '', description: '', totalBudget: '', businessCase: '',
    paybackMonths: '',
    startDate: new Date().toISOString().slice(0, 10),
    expectedEndDate: new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10),
  })

  const submit = () => {
    if (!form.name.trim() || !form.totalBudget || !form.businessCase.trim()) {
      toast.error(t('capex.fillRequired'))
      return
    }
    const project: CapexProject = {
      id: `capex-${Date.now()}`,
      propertyId,
      name: form.name.trim(),
      description: form.description.trim(),
      totalBudget: parseFloat(form.totalBudget) || 0,
      startDate: new Date(form.startDate),
      expectedEndDate: new Date(form.expectedEndDate),
      status: 'proposed',
      businessCase: form.businessCase.trim(),
      paybackMonths: form.paybackMonths ? parseInt(form.paybackMonths) : undefined,
      proposedBy: 'fernanda',
      photoUrls: [],
      documentIds: [],
    }
    addCapexProject(project)
    toast.success(t('capex.proposalRegistered'))
    onClose()
  }

  return (
    <div className="card-luxury p-5 mb-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display text-base text-ink-600">{t('capex.proposeProject')}</h3>
        <button onClick={onClose} className="p-1 hover:bg-bone-50 rounded-lg">
          <X size={16} strokeWidth={1.5} className="text-ink-400" />
        </button>
      </div>
      <div className="space-y-3">
        <input
          type="text"
          placeholder={t('capex.projectName')}
          value={form.name}
          onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
          className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
          autoFocus
        />
        <input
          type="text"
          placeholder={t('capex.description')}
          value={form.description}
          onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
          className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            placeholder={t('capex.totalBudget')}
            value={form.totalBudget}
            onChange={e => setForm(p => ({ ...p, totalBudget: e.target.value }))}
            className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
          />
          <input
            type="number"
            placeholder={t('capex.paybackOptional')}
            value={form.paybackMonths}
            onChange={e => setForm(p => ({ ...p, paybackMonths: e.target.value }))}
            className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] uppercase tracking-wide text-ink-400 block mb-1">{t('capex.startDate')}</label>
            <input
              type="date"
              value={form.startDate}
              onChange={e => setForm(p => ({ ...p, startDate: e.target.value }))}
              className="w-full px-3 py-2 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
            />
          </div>
          <div>
            <label className="text-[10px] uppercase tracking-wide text-ink-400 block mb-1">{t('capex.expectedEnd')}</label>
            <input
              type="date"
              value={form.expectedEndDate}
              onChange={e => setForm(p => ({ ...p, expectedEndDate: e.target.value }))}
              className="w-full px-3 py-2 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
            />
          </div>
        </div>
        <textarea
          placeholder={t('capex.businessCasePlaceholder')}
          value={form.businessCase}
          onChange={e => setForm(p => ({ ...p, businessCase: e.target.value }))}
          rows={4}
          className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 resize-none"
        />
        <button
          onClick={submit}
          disabled={!form.name.trim() || !form.totalBudget || !form.businessCase.trim()}
          className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
        >
          <Plus size={14} strokeWidth={1.5} /> {t('capex.submitProposal')}
        </button>
      </div>
    </div>
  )
}
