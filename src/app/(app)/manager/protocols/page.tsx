'use client'

import { useState, useRef } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { protocols as initialProtocols, categoryConfig } from '@/lib/protocols-data'
import { useData } from '@/contexts/DataContext'
import { cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import type { Protocol, ProtocolCategory, ProtocolStep } from '@/lib/types'
import {
  Search, X, BookOpen, Shield, AlertTriangle,
  Clock, Home, ChefHat, Wrench, Users, Package, Shirt, PartyPopper,
  Wifi, Car, ArrowLeft, AlertCircle, Tag, History, User,
  Edit3, Save, Plus, Trash2, GripVertical, Camera, ImagePlus
} from 'lucide-react'
import toast from 'react-hot-toast'

const categoryIcons: Record<ProtocolCategory, React.ReactNode> = {
  daily_operations: <Clock size={18} strokeWidth={1.5} />, housekeeping: <Home size={18} strokeWidth={1.5} />,
  culinary: <ChefHat size={18} strokeWidth={1.5} />, security: <Shield size={18} strokeWidth={1.5} />,
  property: <Wrench size={18} strokeWidth={1.5} />, staff: <Users size={18} strokeWidth={1.5} />,
  emergency: <AlertTriangle size={18} strokeWidth={1.5} />, inventory: <Package size={18} strokeWidth={1.5} />,
  clothing_valet: <Shirt size={18} strokeWidth={1.5} />, entertaining: <PartyPopper size={18} strokeWidth={1.5} />,
  technology: <Wifi size={18} strokeWidth={1.5} />, vehicles: <Car size={18} strokeWidth={1.5} />,
}

const priorityColor = {
  critical: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
  important: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  standard: 'bg-bone-50 text-ink-500 border-bone-200',
}

const roleKeys: Record<string, string> = {
  housekeeper: 'role.housekeeper', chef: 'role.chef', security: 'role.security', pool_tech: 'role.pool_tech',
  driver: 'role.driver', manager: 'role.manager', maintenance: 'role.maintenance', gardener: 'role.gardener',
}

export default function ProtocolsPage() {
  const { t } = useTheme()
  const { staff: staffMembers } = useData()
  const { formatDate } = useLocalizedFormatters()
  const [allProtocols, setAllProtocols] = useState<Protocol[]>(initialProtocols)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<ProtocolCategory | 'all'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [editData, setEditData] = useState<Protocol | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadingStepOrder, setUploadingStepOrder] = useState<number | null>(null)

  const selectedProtocol = selectedId ? allProtocols.find(p => p.id === selectedId) || null : null

  const filtered = allProtocols
    .filter(p => categoryFilter === 'all' || p.category === categoryFilter)
    .filter(p => {
      if (!search) return true
      const q = search.toLowerCase()
      return p.title.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) ||
        p.tags.some(tag => tag.toLowerCase().includes(q)) || p.steps.some(s => s.instruction.toLowerCase().includes(q))
    })

  const groupedByCategory = filtered.reduce<Record<string, Protocol[]>>((acc, p) => {
    if (!acc[p.category]) acc[p.category] = []
    acc[p.category].push(p)
    return acc
  }, {})

  const totalProtocols = allProtocols.length
  const criticalCount = allProtocols.filter(p => p.priority === 'critical').length
  const categories = Object.keys(categoryConfig) as ProtocolCategory[]

  // ─── Edit functions ───
  const startEditing = () => {
    if (!selectedProtocol) return
    setEditData(JSON.parse(JSON.stringify(selectedProtocol)))
    setEditing(true)
  }

  const cancelEditing = () => { setEditing(false); setEditData(null) }

  const saveEditing = () => {
    if (!editData) return
    const updated = { ...editData, lastUpdated: new Date(), version: editData.version + 1, updatedBy: 'Fernanda Oliveira' }
    setAllProtocols(prev => prev.map(p => p.id === updated.id ? updated : p))
    setEditing(false); setEditData(null)
    toast.success(t('protocols.updated'))
  }

  const updateStep = (order: number, field: keyof ProtocolStep, value: any) => {
    if (!editData) return
    setEditData({ ...editData, steps: editData.steps.map(s => s.order === order ? { ...s, [field]: value } : s) })
  }

  const addStep = () => {
    if (!editData) return
    const newOrder = editData.steps.length + 1
    setEditData({ ...editData, steps: [...editData.steps, { order: newOrder, instruction: '', critical: false }] })
  }

  const removeStep = (order: number) => {
    if (!editData) return
    const remaining = editData.steps.filter(s => s.order !== order).map((s, i) => ({ ...s, order: i + 1 }))
    setEditData({ ...editData, steps: remaining })
  }

  const handleStepPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || uploadingStepOrder === null || !editData) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      updateStep(uploadingStepOrder, 'photoUrl', ev.target?.result as string)
      setUploadingStepOrder(null)
    }
    reader.readAsDataURL(file)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const data = editing && editData ? editData : selectedProtocol

  return (
    <div className="page-enter">
      <Header title={t('nav.protocols')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <input ref={fileInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleStepPhoto} />

        {/* ═══ DETAIL VIEW ═══ */}
        {data && selectedId ? (
          <div>
            <div className="flex items-center justify-between mb-4">
              <button onClick={() => { setSelectedId(null); cancelEditing() }} className="flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-500">
                <ArrowLeft size={16} strokeWidth={1.5} /> {t('protocols.backToManual')}
              </button>
              <div className="flex items-center gap-2">
                {editing ? (
                  <>
                    <button onClick={cancelEditing} className="text-xs px-3 py-1.5 border border-bone-200 rounded-lg text-ink-500 hover:bg-bone-50">{t('cancel')}</button>
                    <button onClick={saveEditing} className="text-xs px-3 py-1.5 bg-sage-500 text-white rounded-lg hover:bg-sage-600 flex items-center gap-1"><Save size={12} strokeWidth={1.5} /> {t('protocols.saveProtocol')}</button>
                  </>
                ) : (
                  <button onClick={startEditing} className="text-xs px-3 py-1.5 border border-sage-200 text-sage-700 rounded-lg hover:bg-sage-50 flex items-center gap-1"><Edit3 size={12} strokeWidth={1.5} /> {t('protocols.editProtocol')}</button>
                )}
              </div>
            </div>

            {/* Protocol Header */}
            <div className="card-luxury p-5 mb-5">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-xl bg-sage-50 flex items-center justify-center text-sage-600 flex-shrink-0">
                  {categoryIcons[data.category]}
                </div>
                <div className="flex-1 min-w-0">
                  {editing ? (
                    <div className="space-y-2">
                      <input type="text" value={editData!.title} onChange={e => setEditData({ ...editData!, title: e.target.value })}
                        className="w-full font-display text-xl text-ink-700 bg-transparent border-b border-sage-300 focus:outline-none focus:border-sage-500 pb-1" />
                      <textarea value={editData!.description} onChange={e => setEditData({ ...editData!, description: e.target.value })} rows={2}
                        className="w-full text-sm text-ink-500 bg-transparent border-b border-bone-200 focus:outline-none focus:border-sage-400 pb-1 resize-none" />
                      <select value={editData!.priority} onChange={e => setEditData({ ...editData!, priority: e.target.value as Protocol['priority'] })}
                        className="text-xs px-2 py-1 border border-bone-200 rounded-lg bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                        <option value="standard">{t('protocols.standard')}</option><option value="important">{t('protocols.important')}</option><option value="critical">{t('protocols.critical')}</option>
                      </select>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <h1 className="font-display text-xl text-ink-700">{data.title}</h1>
                        <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border flex-shrink-0', priorityColor[data.priority])}>
                          {t(`protocols.${data.priority}`)}
                        </span>
                      </div>
                      <p className="text-sm text-ink-500 mt-1">{data.description}</p>
                    </>
                  )}
                  <div className="flex items-center gap-4 mt-3 text-[11px] text-ink-400">
                    <span className="flex items-center gap-1"><History size={11} strokeWidth={1.5} /> v{data.version} · {formatDate(data.lastUpdated)}</span>
                    <span className="flex items-center gap-1"><User size={11} strokeWidth={1.5} /> {data.updatedBy}</span>
                    <span className="flex items-center gap-1"><BookOpen size={11} strokeWidth={1.5} /> {data.steps.length} {t('protocols.steps')}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Steps */}
            <div className="space-y-2 mb-5">
              {data.steps.map((step) => (
                <div key={step.order} className={cn('card-luxury p-4', step.critical && 'border-status-alert-border bg-status-alert-soft/20')}>
                  <div className="flex items-start gap-3">
                    {editing && <GripVertical size={14} strokeWidth={1.5} className="text-ink-300 mt-1.5 flex-shrink-0 cursor-grab" />}
                    <div className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5',
                      step.critical ? 'bg-status-alert-soft text-status-alert-text' : 'bg-sage-100 text-sage-700'
                    )}>
                      {step.order}
                    </div>
                    <div className="flex-1 min-w-0">
                      {editing ? (
                        <div className="space-y-2">
                          <input type="text" value={step.instruction} onChange={e => updateStep(step.order, 'instruction', e.target.value)}
                            className="w-full text-sm text-ink-600 font-medium bg-transparent border-b border-bone-200 focus:outline-none focus:border-sage-400 pb-1" />
                          <input type="text" value={step.notes || ''} onChange={e => updateStep(step.order, 'notes', e.target.value)} placeholder={t('protocols.notesOptional')}
                            className="w-full text-xs text-ink-400 bg-transparent border-b border-bone-100 focus:outline-none focus:border-sage-300 pb-1" />
                          <div className="flex items-center gap-2 flex-wrap">
                            <select value={step.assignedRole || ''} onChange={e => updateStep(step.order, 'assignedRole', e.target.value || undefined)}
                              className="text-[10px] px-2 py-1 border border-bone-200 rounded-lg bg-white focus:outline-none text-ink-500">
                              <option value="">{t('protocols.noAssignee')}</option>
                              {Object.entries(roleKeys).map(([k, key]) => <option key={k} value={k}>{t(key)}</option>)}
                            </select>
                            <label className="flex items-center gap-1 text-[10px] text-ink-500 cursor-pointer">
                              <input type="checkbox" checked={step.critical || false} onChange={e => updateStep(step.order, 'critical', e.target.checked)}
                                className="rounded border-bone-300 text-status-alert-dot focus:ring-red-400 w-3 h-3" />
                              {t('protocols.criticalStep')}
                            </label>
                            <button onClick={() => { setUploadingStepOrder(step.order); fileInputRef.current?.click() }}
                              className="text-[10px] text-sage-600 hover:text-sage-700 flex items-center gap-0.5">
                              <ImagePlus size={11} strokeWidth={1.5} /> {step.photoUrl ? t('protocols.changePhoto') : t('protocols.addPhoto')}
                            </button>
                            <button onClick={() => removeStep(step.order)} className="text-[10px] text-status-alert-dot hover:text-status-alert flex items-center gap-0.5 ml-auto">
                              <Trash2 size={11} strokeWidth={1.5} /> {t('protocols.removeStep')}
                            </button>
                          </div>
                          {/* Photo preview */}
                          {step.photoUrl && (
                            <div className="relative mt-1">
                              <img src={step.photoUrl} alt="Referência" className="w-full max-h-36 object-cover rounded-lg border border-bone-200" />
                              <button onClick={() => updateStep(step.order, 'photoUrl', undefined)}
                                className="absolute top-1.5 right-1.5 w-5 h-5 bg-white/80 rounded-full flex items-center justify-center hover:bg-white">
                                <X size={10} strokeWidth={1.5} />
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <p className="text-sm text-ink-600 font-medium">{step.instruction}</p>
                          {step.photoUrl && (
                            <img src={step.photoUrl} alt="Referência" className="mt-2 w-full max-h-40 object-cover rounded-lg border border-bone-200" />
                          )}
                          {step.notes && (
                            <p className="text-xs text-ink-400 mt-1 bg-bone-50 rounded-lg px-2.5 py-1.5">{step.notes}</p>
                          )}
                          <div className="flex items-center gap-2 mt-1.5">
                            {step.assignedRole && (
                              <span className="text-[10px] text-sage-600 bg-sage-50 border border-sage-200 px-1.5 py-0.5 rounded-full">
                                {roleKeys[step.assignedRole] ? t(roleKeys[step.assignedRole]) : step.assignedRole}
                              </span>
                            )}
                            {step.critical && (
                              <span className="text-[10px] text-status-alert bg-status-alert-soft border border-status-alert-border px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                                <AlertCircle size={9} strokeWidth={1.5} /> {t('protocols.critical')}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {/* Add step button */}
              {editing && (
                <button onClick={addStep} className="w-full py-3 border border-dashed border-sage-300 rounded-xl text-xs text-sage-600 hover:bg-sage-50 hover:border-sage-400 transition-colors flex items-center justify-center gap-1.5">
                  <Plus size={14} strokeWidth={1.5} /> {t('protocols.addStep')}
                </button>
              )}
            </div>

            {/* Tags & Linked */}
            {!editing && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {data.tags.length > 0 && (
                  <div className="card-luxury p-4">
                    <p className="text-xs font-medium text-ink-400 mb-2 flex items-center gap-1"><Tag size={12} strokeWidth={1.5} /> {t('protocols.tags')}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {data.tags.map(tag => (
                        <button key={tag} onClick={() => { setSelectedId(null); setSearch(tag) }} className="text-xs bg-bone-100 text-ink-500 px-2 py-0.5 rounded-full hover:bg-bone-200 transition-colors">{tag}</button>
                      ))}
                    </div>
                  </div>
                )}
                {data.linkedStaff && data.linkedStaff.length > 0 && (
                  <div className="card-luxury p-4">
                    <p className="text-xs font-medium text-ink-400 mb-2 flex items-center gap-1"><Users size={12} strokeWidth={1.5} /> {t('protocols.linkedStaff')}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {data.linkedStaff.map(id => {
                        const member = staffMembers.find(s => s.id === id)
                        return member ? <span key={id} className="text-xs bg-sage-50 text-sage-700 border border-sage-200 px-2 py-0.5 rounded-full">{member.name}</span> : null
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* ═══ LIST VIEW ═══ */
          <>
            <div className="mb-5">
              <div className="flex items-center gap-3 mb-1">
                <BookOpen size={22} strokeWidth={1.5} className="text-sage-500" />
                <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{t('protocols.title')}</h1>
              </div>
              <p className="text-sm text-ink-400">{totalProtocols} {t('protocols.protocols')} · {criticalCount} {t('protocols.critical')} · {categories.length} {t('protocols.categories')}</p>
            </div>

            <div className="relative mb-4">
              <Search size={15} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
              <input type="text" placeholder={t('protocols.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-bone-200 text-sm bg-white focus:outline-none focus:border-sage-400" />
              {search && <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2"><X size={14} strokeWidth={1.5} className="text-ink-300" /></button>}
            </div>

            <div className="flex gap-1.5 flex-wrap mb-5 overflow-x-auto pb-1">
              <button onClick={() => setCategoryFilter('all')} className={cn('flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition-all', categoryFilter === 'all' ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200')}>
                {t('all')} ({totalProtocols})
              </button>
              {categories.filter(c => allProtocols.some(p => p.category === c)).map(cat => (
                <button key={cat} onClick={() => setCategoryFilter(cat)} className={cn('flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap', categoryFilter === cat ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200')}>
                  {categoryIcons[cat]} {categoryConfig[cat].label}
                </button>
              ))}
            </div>

            {Object.keys(groupedByCategory).length === 0 ? (
              <div className="card-luxury p-8 text-center">
                <BookOpen size={28} strokeWidth={1.5} className="mx-auto text-ink-200 mb-3" />
                <p className="text-sm text-ink-400">{t('protocols.noProtocols')}</p>
              </div>
            ) : (
              <div className="space-y-6">
                {Object.entries(groupedByCategory).map(([cat, prots]) => {
                  const config = categoryConfig[cat as ProtocolCategory]
                  return (
                    <section key={cat}>
                      <div className="flex items-center gap-2 mb-3">
                        <span className="text-ink-400">{categoryIcons[cat as ProtocolCategory]}</span>
                        <h2 className="font-medium text-ink-600 text-sm">{config.label}</h2>
                        <div className="flex-1 h-px bg-bone-200" />
                        <span className="text-xs text-ink-400">{prots.length}</span>
                      </div>
                      <div className="space-y-2">
                        {prots.map(protocol => (
                          <button key={protocol.id} onClick={() => setSelectedId(protocol.id)} className="card-luxury p-4 w-full text-left hover:shadow-luxury-md transition-all">
                            <div className="flex items-center gap-2 mb-1">
                              <h3 className="text-sm font-medium text-ink-600">{protocol.title}</h3>
                              <span className={cn('text-[10px] font-medium px-1.5 py-0.5 rounded-full border', priorityColor[protocol.priority])}>
                                {t(`protocols.${protocol.priority}`)}
                              </span>
                            </div>
                            <p className="text-xs text-ink-400 line-clamp-1">{protocol.description}</p>
                            <div className="flex items-center gap-3 mt-2 text-[10px] text-ink-300">
                              <span>{protocol.steps.length} {t('protocols.steps')}</span>
                              <span>v{protocol.version}</span>
                              {protocol.steps.some(s => s.critical) && <span className="text-status-alert-dot flex items-center gap-0.5"><AlertCircle size={9} strokeWidth={1.5} /> {t('protocols.containsCritical')}</span>}
                              {protocol.steps.some(s => s.photoUrl) && <span className="text-sage-500 flex items-center gap-0.5"><Camera size={9} strokeWidth={1.5} /> {t('protocols.withPhotos')}</span>}
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
