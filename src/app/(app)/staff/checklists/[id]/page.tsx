'use client'

import { useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { formatTime } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { ArrowLeft, Check, Camera, ChevronRight } from 'lucide-react'
import toast from 'react-hot-toast'

export default function StaffChecklistPage() {
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { t } = useTheme()
  const { checklists: checklistExecutions, checklistTemplateList: checklistTemplates } = useData()

  const execution = checklistExecutions.find(c => c.id === id)
  const template = execution ? checklistTemplates.find(t => t.id === execution.templateId) : null

  const [completedItems, setCompletedItems] = useState<Set<string>>(
    new Set(execution?.items.filter(i => i.completed).map(i => i.itemId) || [])
  )
  const [currentIndex, setCurrentIndex] = useState(0)
  const [showPhoto, setShowPhoto] = useState(false)

  if (!execution || !template) {
    return (
      <div className="page-enter">
        <Header />
        <div className="flex items-center justify-center h-64">
          <p className="text-ink-400">{t('checklists.notFound')}</p>
        </div>
      </div>
    )
  }

  const totalItems = template.items.length
  const completedCount = completedItems.size
  const completionPct = Math.round((completedCount / totalItems) * 100)
  const currentItem = template.items[currentIndex]
  const isCurrentCompleted = completedItems.has(currentItem?.id || '')

  const handleComplete = (itemId: string) => {
    const newSet = new Set(completedItems)
    if (newSet.has(itemId)) {
      newSet.delete(itemId)
    } else {
      newSet.add(itemId)
      toast.success(t('staffChecklist.itemCompleted'), { duration: 1500 })
      if (currentIndex < totalItems - 1) {
        setTimeout(() => setCurrentIndex(i => i + 1), 500)
      }
    }
    setCompletedItems(newSet)
  }

  const handleTakePhoto = () => {
    toast.success(t('staffChecklist.cameraExecutionPhoto'))
  }

  const handleFinish = () => {
    if (completedCount < template.items.filter(i => i.required).length) {
      toast.error(t('staffChecklist.requiredIncomplete'))
      return
    }
    toast.success(t('staffChecklist.submittedSuccess'))
    router.push('/staff')
  }

  return (
    <div className="page-enter min-h-screen bg-cc-surface">
      <Header />
      <div className="px-4 py-6 max-w-2xl mx-auto">

        {/* Back link */}
        <button
          onClick={() => router.back()}
          className="flex items-center gap-1.5 text-[12px] font-mono text-bone-500 hover:text-ink-500 transition duration-cc-fast mb-5"
        >
          <ArrowLeft size={12} strokeWidth={1.5} />
          {t('back')}
        </button>

        {/* Progress Header — editorial */}
        <div className="cc-card p-6 mb-5">
          <p className="cc-kicker mb-2">em andamento</p>
          <h1 className="font-display text-[26px] text-ink-700 leading-tight mb-4">
            {execution.templateName}
          </h1>
          <div className="flex items-baseline gap-3 mb-3">
            <p className="font-display text-[40px] leading-none text-ink-700 tabular-nums">
              {completedCount}
              <span className="text-[22px] text-bone-400">/{totalItems}</span>
            </p>
            <span className="font-mono text-[11.5px] text-bone-500 tabular-nums">
              {completionPct}% completo
            </span>
          </div>
          <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${
                completionPct === 100 ? 'bg-sage-500' : 'bg-clay-300'
              }`}
              style={{ width: `${completionPct}%` }}
            />
          </div>
          <p className="text-[11.5px] font-mono text-bone-500 mt-3">
            Prazo: {formatTime(execution.dueDate)}
          </p>
        </div>

        {/* Item Navigation — 44px tap targets per brand book mobile rule */}
        <div className="flex gap-2 mb-5 overflow-x-auto pb-1">
          {template.items.map((item, idx) => (
            <button
              key={item.id}
              onClick={() => setCurrentIndex(idx)}
              className={`w-11 h-11 rounded-full flex-shrink-0 flex items-center justify-center text-[13px] font-medium transition duration-cc-fast ${
                completedItems.has(item.id)
                  ? 'bg-sage-500 text-white'
                  : idx === currentIndex
                  ? 'bg-ink-600 text-white'
                  : 'bg-bone-100 text-ink-400 hover:bg-bone-200'
              }`}
              aria-label={`Item ${idx + 1}`}
            >
              {completedItems.has(item.id) ? <Check size={14} strokeWidth={1.5} /> : idx + 1}
            </button>
          ))}
        </div>

        {/* Current Item Card */}
        {currentItem && (
          <div className="card-luxury overflow-hidden mb-4">
            {/* Reference Photo */}
            {currentItem.referencePhotoUrl && (
              <div className="relative">
                <img
                  src={currentItem.referencePhotoUrl}
                  alt={t('staffChecklist.referencePhoto')}
                  className="w-full h-48 object-cover"
                />
                <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-ink-700/60 to-transparent p-3">
                  <p className="text-white text-xs font-medium inline-flex items-center gap-1.5">
                    <Camera size={12} strokeWidth={1.5} />
                    {t('staffChecklist.referencePhoto')}
                  </p>
                </div>
              </div>
            )}

            <div className="p-4">
              <div className="flex items-start gap-3 mb-4">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold ${
                  isCurrentCompleted ? 'bg-sage-500 text-white' : 'bg-bone-100 text-ink-500'
                }`}>
                  {isCurrentCompleted ? <Check size={14} strokeWidth={1.5} /> : currentIndex + 1}
                </div>
                <div>
                  <h2 className="font-medium text-ink-700">{currentItem.description}</h2>
                  {currentItem.required && (
                    <span className="text-xs text-status-attention bg-status-attention-soft border border-status-attention-border px-2 py-0.5 rounded-full mt-1 inline-block">
                      {t('common.required')}
                    </span>
                  )}
                  {currentItem.notes && (
                    <p className="text-sm text-ink-500 mt-2 leading-relaxed">{currentItem.notes}</p>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-3">
                <button
                  onClick={handleTakePhoto}
                  className="flex-1 flex items-center justify-center gap-2 py-3.5 border-2 border-dashed border-ink-200 text-ink-500 rounded-xl text-sm font-medium hover:border-sage-400 hover:text-sage-600 transition-colors"
                >
                  <Camera size={16} strokeWidth={1.5} />
                  {t('staffChecklist.takePhoto')}
                </button>
                <button
                  onClick={() => handleComplete(currentItem.id)}
                  className={`flex-1 flex items-center justify-center gap-2 py-3.5 rounded-xl text-sm font-medium transition-all ${
                    isCurrentCompleted
                      ? 'bg-sage-500 text-white'
                      : 'bg-ink-600 text-white hover:bg-ink-700'
                  }`}
                >
                  <Check size={16} strokeWidth={1.5} />
                  {isCurrentCompleted ? t('staffChecklist.completedMark') : t('staffChecklist.markDone')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Navigation */}
        <div className="flex gap-3 mb-4">
          <button
            onClick={() => setCurrentIndex(i => Math.max(0, i - 1))}
            disabled={currentIndex === 0}
            className="flex-1 py-3 border border-bone-200 text-ink-500 rounded-xl text-sm font-medium disabled:opacity-30 hover:bg-bone-50 transition-colors"
          >
            {t('staffChecklist.previous')}
          </button>
          <button
            onClick={() => setCurrentIndex(i => Math.min(totalItems - 1, i + 1))}
            disabled={currentIndex === totalItems - 1}
            className="flex-1 py-3 border border-bone-200 text-ink-500 rounded-xl text-sm font-medium disabled:opacity-30 hover:bg-bone-50 transition-colors"
          >
            {t('staffChecklist.next')}
          </button>
        </div>

        {/* All Items List */}
        <div className="space-y-2 mb-6">
          {template.items.map((item, idx) => (
            <div
              key={item.id}
              className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all active:scale-[0.98] ${
                completedItems.has(item.id)
                  ? 'bg-sage-50 border-sage-200'
                  : idx === currentIndex
                  ? 'bg-bone-50 border-bone-300'
                  : 'bg-white border-bone-200'
              }`}
              onClick={() => { setCurrentIndex(idx); handleComplete(item.id) }}
            >
              <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 ${
                completedItems.has(item.id) ? 'bg-sage-500' : 'border-2 border-ink-200'
              }`}>
                {completedItems.has(item.id) && <Check size={12} strokeWidth={1.5} className="text-white" />}
              </div>
              <span className={`text-sm flex-1 ${completedItems.has(item.id) ? 'line-through text-ink-400' : 'text-ink-600'}`}>
                {item.description}
              </span>
              {item.required && !completedItems.has(item.id) && (
                <span className="text-xs text-clay-300 flex-shrink-0">*</span>
              )}
            </div>
          ))}
        </div>

        {/* Submit Button */}
        {completionPct === 100 && (
          <button
            onClick={handleFinish}
            className="w-full py-4 bg-sage-500 hover:bg-sage-600 text-white rounded-cc-lg text-base font-semibold transition duration-cc-fast hover:scale-[1.02] active:scale-[0.98] shadow-cc-md"
          >
            {t('staffChecklist.submit')}
          </button>
        )}
      </div>
    </div>
  )
}
