'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { formatCurrency } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { format, isToday, isTomorrow, isPast } from 'date-fns'
import type { Delivery, DeliveryStatus, DeliveryCategory } from '@/lib/types'
import {
  Package, Truck, CircleCheck, Clock, MapPin, ChevronDown, ChevronUp,
  Search, X, Bell, BellRing, Plus, ArrowRight, Copy, User, BoxIcon,
  AlertCircle, ShieldCheck, UtensilsCrossed, Wrench, Sparkles, Heart, Pill
} from 'lucide-react'
import toast from 'react-hot-toast'
import { cn } from '@/lib/utils'

type FilterStatus = DeliveryStatus | 'all'

const categoryIcon: Record<DeliveryCategory, React.ReactNode> = {
  personal: <User size={16} strokeWidth={1.5} />,
  household: <BoxIcon size={16} strokeWidth={1.5} />,
  food: <UtensilsCrossed size={16} strokeWidth={1.5} />,
  maintenance: <Wrench size={16} strokeWidth={1.5} />,
  luxury: <Sparkles size={16} strokeWidth={1.5} />,
  medical: <Pill size={16} strokeWidth={1.5} />,
  other: <Package size={16} strokeWidth={1.5} />,
}

export default function DeliveriesPage() {
  const { t } = useTheme()
  const { deliveryList: initialDeliveries } = useData()
  const { formatRelative, formatDate, dateFnsLocale } = useLocalizedFormatters()

  function formatDeliveryDate(date: Date): string {
    if (isToday(date)) return `${formatDate(date)}, ${format(date, 'HH:mm')}`
    if (isTomorrow(date)) return formatDate(date)
    return format(date, "d MMM", { locale: dateFnsLocale })
  }

  const statusConfig: Record<DeliveryStatus, { label: string; color: string; icon: React.ReactNode }> = {
    ordered: { label: t('deliveries.ordered'), color: 'bg-ink-50 text-ink-500 border-ink-200', icon: <BoxIcon size={14} strokeWidth={1.5} /> },
    shipped: { label: t('deliveries.shipped'), color: 'bg-status-progress-soft text-status-progress border-status-progress-border', icon: <Package size={14} strokeWidth={1.5} /> },
    in_transit: { label: t('deliveries.inTransit'), color: 'bg-status-attention-soft text-status-attention-text border-status-attention-border', icon: <Truck size={14} strokeWidth={1.5} /> },
    delivered: { label: t('deliveries.delivered'), color: 'bg-status-ready-soft text-status-ready border-status-ready-border', icon: <CircleCheck size={14} strokeWidth={1.5} /> },
    received: { label: t('deliveries.received'), color: 'bg-sage-50 text-sage-700 border-sage-200', icon: <ShieldCheck size={14} strokeWidth={1.5} /> },
    returned: { label: t('deliveries.returned'), color: 'bg-status-alert-soft text-status-alert border-status-alert-border', icon: <AlertCircle size={14} strokeWidth={1.5} /> },
  }

  const categoryLabel: Record<DeliveryCategory, string> = {
    personal: t('deliveries.personal'),
    household: t('deliveries.household'),
    food: t('deliveries.foodCat'),
    maintenance: t('deliveries.maintenanceCat'),
    luxury: t('deliveries.luxury'),
    medical: t('deliveries.medical'),
    other: t('deliveries.other'),
  }
  const [deliveryList, setDeliveryList] = useState<Delivery[]>(initialDeliveries)
  const [filter, setFilter] = useState<FilterStatus>('all')
  const [search, setSearch] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [newDelivery, setNewDelivery] = useState({
    description: '', carrier: '', trackingCode: '', recipientName: '', category: 'household' as DeliveryCategory, notes: '',
  })

  const filtered = deliveryList
    .filter(d => filter === 'all' || d.status === filter)
    .filter(d => {
      if (!search) return true
      const q = search.toLowerCase()
      return d.description.toLowerCase().includes(q) ||
        d.carrier.toLowerCase().includes(q) ||
        d.recipientName.toLowerCase().includes(q) ||
        d.trackingCode?.toLowerCase().includes(q) ||
        d.items.some(i => i.name.toLowerCase().includes(q))
    })
    .sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime())

  const pendingCount = deliveryList.filter(d => ['ordered', 'shipped', 'in_transit'].includes(d.status)).length
  const deliveredNotNotified = deliveryList.filter(d => d.status === 'delivered' && !d.notifiedOwner).length

  const handleNotifyOwner = (id: string) => {
    setDeliveryList(prev => prev.map(d => d.id === id ? { ...d, notifiedOwner: true } : d))
    const del = deliveryList.find(d => d.id === id)
    toast.success(`${t('deliveries.notificationSent')} ${del?.recipientName}: "${del?.description}"`)
  }

  const handleMarkReceived = (id: string) => {
    setDeliveryList(prev => prev.map(d => d.id === id ? { ...d, status: 'received' as const, notifiedOwner: true } : d))
    toast.success(t('deliveries.markedReceived'))
  }

  const handleAdd = () => {
    if (!newDelivery.description.trim()) return
    const del: Delivery = {
      id: `del-new-${Date.now()}`,
      trackingCode: newDelivery.trackingCode || undefined,
      description: newDelivery.description,
      category: newDelivery.category,
      carrier: newDelivery.carrier || 'A definir',
      status: 'ordered',
      orderedAt: new Date(),
      recipientId: 'fernanda',
      recipientName: newDelivery.recipientName || 'Gestão da Casa',
      notes: newDelivery.notes || undefined,
      items: [{ name: newDelivery.description, quantity: 1 }],
      notifiedOwner: false,
    }
    setDeliveryList(prev => [del, ...prev])
    setNewDelivery({ description: '', carrier: '', trackingCode: '', recipientName: '', category: 'household', notes: '' })
    setShowAddForm(false)
    toast.success(t('deliveries.deliveryRegistered'))
  }

  const copyTracking = (code: string) => {
    navigator.clipboard?.writeText(code)
    toast.success(t('deliveries.copied'))
  }

  const tabs: { id: FilterStatus; label: string; count: number }[] = [
    { id: 'all', label: t('deliveries.all'), count: deliveryList.length },
    { id: 'in_transit', label: t('deliveries.inTransit'), count: deliveryList.filter(d => d.status === 'in_transit').length },
    { id: 'delivered', label: t('deliveries.delivered'), count: deliveryList.filter(d => d.status === 'delivered').length },
    { id: 'shipped', label: t('deliveries.shippedTab'), count: deliveryList.filter(d => d.status === 'shipped').length },
    { id: 'ordered', label: t('deliveries.orderedTab'), count: deliveryList.filter(d => d.status === 'ordered').length },
  ]

  return (
    <div className="page-enter">
      <Header title={t('deliveries.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('deliveries.title')}</h1>
            <p className="text-sm text-ink-400">
              {pendingCount} {t('deliveries.onTheWay')}
              {deliveredNotNotified > 0 && (
                <span className="text-status-attention font-medium"> · {deliveredNotNotified} {t('deliveries.awaitingNotify')}</span>
              )}
            </p>
          </div>
          <button
            onClick={() => setShowAddForm(true)}
            className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
          >
            <Plus size={16} strokeWidth={1.5} />
            <span className="hidden sm:inline">{t('deliveries.register')}</span>
          </button>
        </div>

        {/* Alert: unnotified deliveries */}
        {deliveredNotNotified > 0 && (
          <div className="card-luxury p-4 mb-5 border-status-attention-border bg-status-attention-soft/50 flex items-start gap-3">
            <BellRing size={18} strokeWidth={1.5} className="text-status-attention mt-0.5 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-800">{deliveredNotNotified} {deliveredNotNotified > 1 ? t('deliveries.packagePlural') : t('deliveries.package')} {deliveredNotNotified > 1 ? t('deliveries.unnotifiedPlural') : t('deliveries.unnotified')}</p>
              <p className="text-xs text-status-attention mt-0.5">{t('deliveries.clickNotify')}</p>
            </div>
          </div>
        )}

        {/* Add Form */}
        {showAddForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('deliveries.registerDelivery')}</h3>
              <button onClick={() => setShowAddForm(false)} className="p-1 hover:bg-bone-50 rounded-lg">
                <X size={16} strokeWidth={1.5} className="text-ink-400" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder={t('deliveries.descExample')}
                value={newDelivery.description}
                onChange={e => setNewDelivery(p => ({ ...p, description: e.target.value }))}
                className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
                autoFocus
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder={t('deliveries.carrier')}
                  value={newDelivery.carrier}
                  onChange={e => setNewDelivery(p => ({ ...p, carrier: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
                />
                <input
                  type="text"
                  placeholder={t('deliveries.tracking')}
                  value={newDelivery.trackingCode}
                  onChange={e => setNewDelivery(p => ({ ...p, trackingCode: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder={t('deliveries.recipient')}
                  value={newDelivery.recipientName}
                  onChange={e => setNewDelivery(p => ({ ...p, recipientName: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
                />
                <select
                  value={newDelivery.category}
                  onChange={e => setNewDelivery(p => ({ ...p, category: e.target.value as DeliveryCategory }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600"
                >
                  {Object.entries(categoryLabel).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder={t('deliveries.notesOptional')}
                value={newDelivery.notes}
                onChange={e => setNewDelivery(p => ({ ...p, notes: e.target.value }))}
                className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400"
              />
              <button
                onClick={handleAdd}
                disabled={!newDelivery.description.trim()}
                className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
              >
                <Package size={14} strokeWidth={1.5} />
                {t('deliveries.registerDelivery')}
              </button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-4 overflow-x-auto">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={cn(
                'flex-shrink-0 flex items-center justify-center gap-1 py-2 px-3 rounded-lg text-xs font-medium transition-all whitespace-nowrap',
                filter === tab.id ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400 hover:text-ink-500'
              )}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full', filter === tab.id ? 'bg-bone-100 text-ink-500' : 'bg-bone-200 text-ink-400')}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search size={15} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
          <input
            type="text"
            placeholder={t('deliveries.searchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-bone-200 text-sm bg-white focus:outline-none focus:border-sage-400"
          />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2">
              <X size={14} strokeWidth={1.5} className="text-ink-300" />
            </button>
          )}
        </div>

        {/* Delivery List */}
        <div className="space-y-3">
          {filtered.length === 0 && (
            <div className="card-luxury p-8 text-center">
              <Package size={28} strokeWidth={1.5} className="mx-auto text-ink-200 mb-3" />
              <p className="text-sm text-ink-400">{t('deliveries.noDeliveries')}</p>
            </div>
          )}

          {filtered.map(del => {
            const config = statusConfig[del.status]
            const expanded = expandedId === del.id
            const isOwnerDelivery = del.recipientId === 'maira' || del.recipientId === 'thiago'
            const needsNotify = del.status === 'delivered' && !del.notifiedOwner && isOwnerDelivery

            return (
              <div key={del.id} className={cn('card-luxury overflow-hidden', needsNotify && 'ring-1 ring-amber-300')}>
                <div
                  className="p-4 cursor-pointer"
                  onClick={() => setExpandedId(expanded ? null : del.id)}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 text-ink-400 flex-shrink-0">
                      {categoryIcon[del.category]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-ink-600 truncate">{del.description}</p>
                          <p className="text-xs text-ink-400 mt-0.5">
                            {del.carrier} · {t('deliveries.to')}: {del.recipientName}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border flex items-center gap-1', config.color)}>
                            {config.icon} {config.label}
                          </span>
                          {expanded ? <ChevronUp size={14} strokeWidth={1.5} className="text-ink-300" /> : <ChevronDown size={14} strokeWidth={1.5} className="text-ink-300" />}
                        </div>
                      </div>

                      {/* Timeline preview */}
                      <div className="flex items-center gap-2 mt-2 text-[11px] text-ink-400">
                        <Clock size={11} strokeWidth={1.5} />
                        {del.arrivedAt ? (
                          <span>{t('deliveries.delivered')} {formatDeliveryDate(del.arrivedAt)}</span>
                        ) : del.estimatedArrival ? (
                          <span>
                            {t('deliveries.estimate')}: {formatDeliveryDate(del.estimatedArrival)}
                            {isPast(del.estimatedArrival) && del.status !== 'delivered' && (
                              <span className="text-status-alert-dot font-medium ml-1">({t('deliveries.late')})</span>
                            )}
                          </span>
                        ) : (
                          <span>{t('deliveries.ordered')} {formatRelative(del.orderedAt)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Expanded Details */}
                {expanded && (
                  <div className="px-4 pb-4 border-t border-bone-100 pt-3 space-y-3">
                    {/* Items */}
                    <div>
                      <p className="text-[11px] text-ink-400 uppercase tracking-wide mb-1.5">{t('deliveries.items')}</p>
                      <div className="space-y-1">
                        {del.items.map((item, i) => (
                          <div key={i} className="flex items-center justify-between text-sm py-1">
                            <span className="text-ink-500">{item.name}</span>
                            <span className="text-ink-400 text-xs">{item.quantity}{item.unit ? ` ${item.unit}` : 'x'}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Tracking */}
                    {del.trackingCode && (
                      <div className="flex items-center justify-between bg-bone-50 rounded-lg p-2.5">
                        <div>
                          <p className="text-[11px] text-ink-400">{t('deliveries.tracking')}</p>
                          <p className="text-sm text-ink-600 font-mono">{del.trackingCode}</p>
                        </div>
                        <button onClick={(e) => { e.stopPropagation(); copyTracking(del.trackingCode!) }} className="p-1.5 hover:bg-bone-200 rounded-lg transition-colors">
                          <Copy size={14} strokeWidth={1.5} className="text-ink-400" />
                        </button>
                      </div>
                    )}

                    {/* Details grid */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {del.supplier && (
                        <div className="bg-bone-50 rounded-lg p-2.5">
                          <p className="text-ink-400">{t('deliveries.supplier')}</p>
                          <p className="text-ink-600 font-medium mt-0.5">{del.supplier}</p>
                        </div>
                      )}
                      <div className="bg-bone-50 rounded-lg p-2.5">
                        <p className="text-ink-400">{t('deliveries.category')}</p>
                        <p className="text-ink-600 font-medium mt-0.5">{categoryLabel[del.category]}</p>
                      </div>
                      {del.receivedBy && (
                        <div className="bg-bone-50 rounded-lg p-2.5">
                          <p className="text-ink-400">{t('deliveries.receivedBy')}</p>
                          <p className="text-ink-600 font-medium mt-0.5">{del.receivedBy}</p>
                        </div>
                      )}
                      {del.storageLocation && (
                        <div className="bg-bone-50 rounded-lg p-2.5 col-span-2">
                          <p className="text-ink-400 flex items-center gap-1"><MapPin size={10} strokeWidth={1.5} /> {t('deliveries.storage')}</p>
                          <p className="text-ink-600 font-medium mt-0.5">{del.storageLocation}</p>
                        </div>
                      )}
                    </div>

                    {del.notes && (
                      <p className="text-xs text-ink-500 bg-bone-50 rounded-lg p-2.5">{del.notes}</p>
                    )}

                    {/* Actions */}
                    <div className="flex gap-2 pt-1">
                      {needsNotify && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleNotifyOwner(del.id) }}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-status-attention-soft0 hover:bg-amber-600 text-white text-sm font-medium transition-colors"
                        >
                          <BellRing size={14} strokeWidth={1.5} />
                          {t('deliveries.notifyResident')} {del.recipientName.split(' ')[0]}
                        </button>
                      )}
                      {del.status === 'delivered' && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleMarkReceived(del.id) }}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-sage-500 hover:bg-sage-600 text-white text-sm font-medium transition-colors"
                        >
                          <CircleCheck size={14} strokeWidth={1.5} />
                          {t('deliveries.residentReceived')}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
