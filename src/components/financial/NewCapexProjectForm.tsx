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
    <div className="glass-strong liquid-edge rounded-[24px] p-6 mb-5 animate-slide-up">
      <div className="flex items-start justify-between gap-3 mb-5">
        <div>
          <p className="kicker mb-1">{t('financial.capex')}</p>
          <h3 className="font-display text-[22px] leading-tight tracking-[-0.015em] text-ink-700">{t('capex.proposeProject')}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-400 transition duration-mh-fast ease-mh hover:text-ink-700 hover:bg-[var(--glass-tint)] active:scale-[0.94]"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>
      <div className="space-y-3">
        <div>
          <label htmlFor="capex-name" className="cc-label">{t('capex.projectName')}</label>
          <input
            id="capex-name"
            type="text"
            placeholder={t('capex.projectName')}
            value={form.name}
            onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
            className="input"
            autoFocus
          />
        </div>
        <div>
          <label htmlFor="capex-description" className="cc-label">{t('capex.description')}</label>
          <input
            id="capex-description"
            type="text"
            placeholder={t('capex.description')}
            value={form.description}
            onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
            className="input"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="capex-budget" className="cc-label">{t('capex.totalBudget')}</label>
            <input
              id="capex-budget"
              type="number"
              placeholder={t('capex.totalBudget')}
              value={form.totalBudget}
              onChange={e => setForm(p => ({ ...p, totalBudget: e.target.value }))}
              className="input tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="capex-payback" className="cc-label">{t('capex.paybackOptional')}</label>
            <input
              id="capex-payback"
              type="number"
              placeholder={t('capex.paybackOptional')}
              value={form.paybackMonths}
              onChange={e => setForm(p => ({ ...p, paybackMonths: e.target.value }))}
              className="input tabular-nums"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="capex-start" className="cc-label">{t('capex.startDate')}</label>
            <input
              id="capex-start"
              type="date"
              value={form.startDate}
              onChange={e => setForm(p => ({ ...p, startDate: e.target.value }))}
              className="input"
            />
          </div>
          <div>
            <label htmlFor="capex-end" className="cc-label">{t('capex.expectedEnd')}</label>
            <input
              id="capex-end"
              type="date"
              value={form.expectedEndDate}
              onChange={e => setForm(p => ({ ...p, expectedEndDate: e.target.value }))}
              className="input"
            />
          </div>
        </div>
        <div>
          <label htmlFor="capex-case" className="cc-label">{t('capex.businessCase')}</label>
          <textarea
            id="capex-case"
            placeholder={t('capex.businessCasePlaceholder')}
            value={form.businessCase}
            onChange={e => setForm(p => ({ ...p, businessCase: e.target.value }))}
            rows={4}
            className="input resize-none"
          />
        </div>
        <button
          type="button"
          onClick={submit}
          disabled={!form.name.trim() || !form.totalBudget || !form.businessCase.trim()}
          className="cc-btn-primary w-full !py-3 mt-1"
        >
          <Plus size={14} strokeWidth={1.5} /> {t('capex.submitProposal')}
        </button>
      </div>
    </div>
  )
}
