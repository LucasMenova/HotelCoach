'use client'

import { useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Header from '@/components/layout/Header'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { useData } from '@/contexts/DataContext'
import { formatTime, getStaffRoleLabel, cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useTheme } from '@/contexts/ThemeContext'
import { ArrowLeft, Check, Camera, ChevronDown, ChevronUp, ZoomIn, Star, RotateCcw, User, Repeat, Clock, Plus, Truck } from 'lucide-react'
import toast from 'react-hot-toast'

export default function ChecklistDetailPage() {
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { formatRelative } = useLocalizedFormatters()
  const { supplierList: suppliers, checklists: checklistExecutions, checklistTemplateList: checklistTemplates } = useData()
  const { t } = useTheme()
  const recurrenceLabel: Record<string, string> = { daily: t('checklists.daily'), weekly: t('checklists.weekly'), monthly: t('checklists.monthly'), event: t('checklists.byEvent'), manual: t('checklists.manual') }
  const [expandedItem, setExpandedItem] = useState<string | null>(null)
  const [ratings, setRatings] = useState<Record<string, number>>({})
  const [photoApprovals, setPhotoApprovals] = useState<Record<string, boolean | null>>({})
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [overallRating, setOverallRating] = useState<number>(0)
  const [overallSubmitted, setOverallSubmitted] = useState(false)
  const [adHocItems, setAdHocItems] = useState<{ id: string; description: string; completed: boolean }[]>([])
  const [newAdHocItem, setNewAdHocItem] = useState('')

  const setItemRating = (itemId: string, rating: number) => {
    setRatings(prev => ({ ...prev, [itemId]: rating }))
  }
  const setItemPhotoApproval = (itemId: string, approved: boolean) => {
    setPhotoApprovals(prev => ({ ...prev, [itemId]: approved }))
  }

  const handleSubmitOverallReview = () => {
    if (overallRating === 0) { toast.error(t('review.selectOverallRating')); return }
    setOverallSubmitted(true)
    toast.success(`${t('review.sentToast')}: ${overallRating}/5 ${t('common.stars')}`)
  }

  const execution = checklistExecutions.find(c => c.id === id)
  const template = execution ? checklistTemplates.find(t => t.id === execution.templateId) : null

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

  const getItemExecution = (itemId: string) => execution.items.find(i => i.itemId === itemId)

  return (
    <div className="page-enter">
      <Header />
      <div className="px-4 md:px-8 py-6 max-w-4xl mx-auto">

        {/* Back + Header */}
        <button
          onClick={() => router.back()}
          className="flex items-center gap-2 text-sm text-ink-400 hover:text-ink-500 mb-4 transition-colors"
        >
          <ArrowLeft size={16} strokeWidth={1.5} />
          {t('review.backToChecklists')}
        </button>

        <div className="card-luxury p-5 mb-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm mb-1">{execution.templateName}</h1>
              {/* @mention-style linked info */}
              <div className="flex items-center gap-2 flex-wrap mt-1">
                <span className="text-xs text-sage-600 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                  <User size={10} strokeWidth={1.5} /> {execution.assignedToName}
                </span>
                <span className="text-xs text-ink-400 bg-bone-50 border border-bone-200 px-2 py-0.5 rounded-full">{execution.area}</span>
                <span className="text-[10px] text-ink-300 bg-bone-50 border border-bone-200 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                  <Repeat size={8} strokeWidth={1.5} /> {recurrenceLabel[template.recurrence] || template.recurrence}
                </span>
                <span className="text-[10px] text-ink-300 bg-bone-50 border border-bone-200 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                  <Clock size={8} strokeWidth={1.5} /> ~{template.estimatedMinutes}min
                </span>
              </div>
              {template.description && <p className="text-xs text-ink-400 mt-2">{template.description}</p>}
            </div>
            <StatusBadge status={execution.status} />
          </div>

          <div className="flex items-center gap-4 mt-4">
            <div className="flex-1">
              <div className="flex justify-between text-xs text-ink-400 mb-1">
                <span>{t('checklists.progress')}</span>
                <span>{execution.completionPercentage}%</span>
              </div>
              <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${
                    execution.completionPercentage === 100 ? 'bg-sage-400' :
                    execution.status === 'overdue' ? 'bg-status-red' : 'bg-clay-300'
                  }`}
                  style={{ width: `${execution.completionPercentage}%` }}
                />
              </div>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="text-xs text-ink-400">{t('checklists.deadline')}: {formatTime(execution.dueDate)}</p>
              {execution.completedAt && (
                <p className="text-xs text-sage-600">{t('common.completed')}: {formatTime(execution.completedAt)}</p>
              )}
            </div>
          </div>

          {/* Linked supplier if applicable */}
          {template.assignedToRole && (
            <div className="mt-3 pt-3 border-t border-bone-100 flex items-center gap-2 text-[11px] text-ink-400">
              <Truck size={11} strokeWidth={1.5} />
              <span>{t('common.role')}: {getStaffRoleLabel(template.assignedToRole)}</span>
              {suppliers.length > 0 && template.area === 'Piscina' && (
                <span className="text-sage-500">· {t('review.supplierLinked')}</span>
              )}
            </div>
          )}
        </div>

        {/* Items */}
        <div className="space-y-3">
          {template.items.map((item, index) => {
            const itemExec = getItemExecution(item.id)
            const isCompleted = itemExec?.completed || false
            const isExpanded = expandedItem === item.id

            return (
              <div
                key={item.id}
                className={`card-luxury overflow-hidden transition-all ${
                  isCompleted ? 'opacity-80' : ''
                }`}
              >
                <div
                  className="p-4 cursor-pointer flex items-start gap-3"
                  onClick={() => setExpandedItem(isExpanded ? null : item.id)}
                >
                  {/* Check/number */}
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-medium ${
                    isCompleted
                      ? 'bg-sage-500 text-white'
                      : 'bg-bone-100 text-ink-400 border border-bone-300'
                  }`}>
                    {isCompleted ? <Check size={14} strokeWidth={1.5} /> : index + 1}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className={`text-sm font-medium ${isCompleted ? 'text-ink-400 line-through' : 'text-ink-600'}`}>
                        {item.description}
                      </p>
                      {item.required && !isCompleted && (
                        <span className="text-xs bg-status-attention-soft text-status-attention border border-status-attention-border px-1.5 py-0.5 rounded-full">{t('common.required')}</span>
                      )}
                    </div>
                    {item.notes && (
                      <p className="text-xs text-ink-400 mt-0.5">{item.notes}</p>
                    )}
                    {isCompleted && itemExec?.completedAt && (
                      <p className="text-xs text-sage-600 mt-0.5">{t('common.completed')} {formatRelative(itemExec.completedAt)}</p>
                    )}
                  </div>

                  <button className="text-ink-300 flex-shrink-0">
                    {isExpanded ? <ChevronUp size={16} strokeWidth={1.5} /> : <ChevronDown size={16} strokeWidth={1.5} />}
                  </button>
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 border-t border-bone-100 pt-4 animate-fade-in">
                    {/* Photo Comparison */}
                    {(item.referencePhotoUrl || itemExec?.executionPhotoUrl) && (
                      <div className="grid grid-cols-2 gap-3 mb-4">
                        {item.referencePhotoUrl && (
                          <div>
                            <p className="text-xs font-medium text-ink-500 mb-2 uppercase tracking-wide">{t('review.reference')}</p>
                            <div className="relative group">
                              <img
                                src={item.referencePhotoUrl}
                                alt="Referência"
                                className="w-full h-32 object-cover rounded-lg border border-bone-200"
                              />
                              <div className="absolute inset-0 bg-ink-700/20 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center">
                                <ZoomIn size={20} strokeWidth={1.5} className="text-white" />
                              </div>
                            </div>
                          </div>
                        )}
                        {itemExec?.executionPhotoUrl ? (
                          <div>
                            <p className="text-xs font-medium text-sage-600 mb-2 uppercase tracking-wide">{t('review.execution')}</p>
                            <div className="relative group">
                              <img
                                src={itemExec.executionPhotoUrl}
                                alt="Execução"
                                className="w-full h-32 object-cover rounded-lg border border-sage-200"
                              />
                              <div className="absolute inset-0 bg-ink-700/20 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center">
                                <ZoomIn size={20} strokeWidth={1.5} className="text-white" />
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <p className="text-xs font-medium text-ink-400 mb-2 uppercase tracking-wide">{t('review.photoNotSent')}</p>
                            <div className="w-full h-32 bg-bone-50 rounded-lg border border-dashed border-bone-300 flex items-center justify-center">
                              <Camera size={24} strokeWidth={1.5} className="text-ink-200" />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {itemExec?.notes && (
                      <div className="bg-bone-50 rounded-lg p-3 mb-3">
                        <p className="text-xs font-medium text-ink-500 mb-1">{t('review.executionNote')}:</p>
                        <p className="text-sm text-ink-500">{itemExec.notes}</p>
                      </div>
                    )}

                    {/* Review actions for manager */}
                    {isCompleted && (
                      <div className="space-y-3 mt-2">
                        {/* Star rating */}
                        <div>
                          <p className="text-[10px] text-ink-400 uppercase tracking-wide mb-1.5">{t('review.itemRating')}</p>
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map(s => (
                              <button
                                key={s}
                                onClick={(e) => { e.stopPropagation(); setItemRating(item.id, s) }}
                                className="p-0.5 transition-transform hover:scale-110"
                              >
                                <Star
                                  size={18} strokeWidth={1.5}
                                  className={cn(s <= (ratings[item.id] || 0) ? 'text-amber-400' : 'text-ink-200')}
                                  fill={s <= (ratings[item.id] || 0) ? '#FBBF24' : 'none'}
                                />
                              </button>
                            ))}
                            {ratings[item.id] && (
                              <span className="text-xs text-ink-400 ml-2">
                                {ratings[item.id] === 5 ? t('review.excellent') : ratings[item.id] === 4 ? t('review.good') : ratings[item.id] === 3 ? t('review.regular') : ratings[item.id] === 2 ? t('review.below') : t('review.insufficient')}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Photo approval */}
                        {itemExec?.executionPhotoUrl && (
                          <div>
                            <p className="text-[10px] text-ink-400 uppercase tracking-wide mb-1.5">{t('review.executionPhoto')}</p>
                            <div className="flex gap-2">
                              <button
                                onClick={(e) => { e.stopPropagation(); setItemPhotoApproval(item.id, true); toast.success(t('review.photoApproved')) }}
                                className={cn('flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors border',
                                  photoApprovals[item.id] === true ? 'bg-sage-500 text-white border-sage-500' : 'bg-sage-50 border-sage-200 text-sage-700 hover:bg-sage-100'
                                )}
                              >
                                <Check size={12} strokeWidth={1.5} /> {t('review.approvePhoto')}
                              </button>
                              <button
                                onClick={(e) => { e.stopPropagation(); setItemPhotoApproval(item.id, false); toast(t('review.photoRejectedRedo')) }}
                                className={cn('flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors border',
                                  photoApprovals[item.id] === false ? 'bg-status-alert-soft0 text-white border-red-500' : 'bg-status-alert-soft border-status-alert-border text-status-alert-text hover:bg-status-alert-soft'
                                )}
                              >
                                <RotateCcw size={12} strokeWidth={1.5} /> {t('review.rejectPhoto')}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Review note */}
                        <input
                          type="text"
                          placeholder={t('review.ratingNote')}
                          value={reviewNotes[item.id] || ''}
                          onChange={e => { e.stopPropagation(); setReviewNotes(prev => ({ ...prev, [item.id]: e.target.value })) }}
                          onClick={e => e.stopPropagation()}
                          className="w-full px-3 py-2 border border-bone-200 rounded-lg text-xs bg-white focus:outline-none focus:border-sage-400"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Ad-hoc Items — Nines-style free-form additions */}
        <div className="card-luxury p-4 mb-6">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-medium text-ink-500 flex items-center gap-1.5"><Plus size={12} strokeWidth={1.5} /> {t('checklists.adHocItems')}</p>
            <span className="text-[10px] text-ink-300">{adHocItems.filter(i => i.completed).length}/{adHocItems.length} {t('common.completed').toLowerCase()}</span>
          </div>

          {adHocItems.map(item => (
            <div key={item.id} className="flex items-center gap-3 py-2 border-b border-bone-50 last:border-0">
              <button onClick={() => setAdHocItems(prev => prev.map(i => i.id === item.id ? { ...i, completed: !i.completed } : i))}
                className={cn('w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors',
                  item.completed ? 'bg-sage-500 border-sage-500' : 'border-ink-200 hover:border-sage-400')}>
                {item.completed && <Check size={10} strokeWidth={1.5} className="text-white" />}
              </button>
              <p className={cn('text-sm flex-1', item.completed ? 'text-ink-400 line-through' : 'text-ink-600')}>{item.description}</p>
            </div>
          ))}

          <form onSubmit={e => { e.preventDefault(); if (!newAdHocItem.trim()) return; setAdHocItems(prev => [...prev, { id: `adhoc-${Date.now()}`, description: newAdHocItem.trim(), completed: false }]); setNewAdHocItem(''); toast.success(t('checklists.itemAdded')) }}
            className="flex gap-2 mt-2">
            <input type="text" placeholder={t('checklists.adHocPlaceholder')} value={newAdHocItem} onChange={e => setNewAdHocItem(e.target.value)}
              className="flex-1 px-3 py-2 border border-bone-200 rounded-lg text-sm bg-white focus:outline-none focus:border-sage-400" />
            <button type="submit" disabled={!newAdHocItem.trim()} className="px-3 py-2 bg-sage-500 hover:bg-sage-600 text-white rounded-lg text-sm font-medium disabled:opacity-40 transition-colors">
              <Plus size={14} strokeWidth={1.5} />
            </button>
          </form>
        </div>

        {/* Overall Review Section */}
        {execution.status === 'completed' || execution.status === 'in_progress' ? (
          <div className="card-luxury p-5 mt-6">
            <h3 className="font-display text-base text-ink-600 mb-4">
              {t('review.overallRating')} — {execution.assignedToName}
            </h3>

            {overallSubmitted ? (
              <div className="text-center py-4">
                <div className="flex items-center justify-center gap-1 mb-2">
                  {[1, 2, 3, 4, 5].map(s => (
                    <Star key={s} size={22} strokeWidth={1.5} className={s <= overallRating ? 'text-amber-400' : 'text-ink-200'} fill={s <= overallRating ? '#FBBF24' : 'none'} />
                  ))}
                </div>
                <p className="text-sm text-sage-600 font-medium">{t('review.submitted')}</p>
                <p className="text-xs text-ink-400 mt-1">
                  {overallRating}/5 · {Object.keys(ratings).length} {t('review.itemsReviewed')} ·{' '}
                  {Object.values(photoApprovals).filter(v => v === true).length} {t('review.photosApproved')}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('review.overallExecution')}</p>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map(s => (
                      <button
                        key={s}
                        onClick={() => setOverallRating(s)}
                        className="p-1 transition-transform hover:scale-110"
                      >
                        <Star
                          size={28} strokeWidth={1.5}
                          className={cn(s <= overallRating ? 'text-amber-400' : 'text-ink-200')}
                          fill={s <= overallRating ? '#FBBF24' : 'none'}
                        />
                      </button>
                    ))}
                    {overallRating > 0 && (
                      <span className="text-sm text-ink-500 ml-2">
                        {overallRating === 5 ? t('review.excellent') : overallRating === 4 ? t('review.good') : overallRating === 3 ? t('review.regular') : overallRating === 2 ? t('review.belowExpected') : t('review.insufficient')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Summary of item reviews */}
                {Object.keys(ratings).length > 0 && (
                  <div className="bg-bone-50 rounded-xl p-3">
                    <p className="text-xs text-ink-400 mb-1">{t('review.summaryByItem')}</p>
                    <p className="text-sm text-ink-500">
                      {Object.keys(ratings).length} {t('review.itemsReviewed')} · {t('common.average')}: {(Object.values(ratings).reduce((a, b) => a + b, 0) / Object.values(ratings).length).toFixed(1)}/5
                      {Object.values(photoApprovals).length > 0 && (
                        <> · {Object.values(photoApprovals).filter(v => v === true).length}/{Object.values(photoApprovals).length} {t('review.photosApproved')}</>
                      )}
                    </p>
                  </div>
                )}

                <button
                  onClick={handleSubmitOverallReview}
                  disabled={overallRating === 0}
                  className="w-full py-3 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  <Star size={16} strokeWidth={1.5} />
                  {t('review.submit')}
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}
