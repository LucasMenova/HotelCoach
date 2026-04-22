'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { MessageSquarePlus, GlassWater, Bath, Car, UtensilsCrossed, Flower2, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'

export default function RequestsPage() {
  const [custom, setCustom] = useState('')
  const { t } = useTheme()

  const quickRequests = [
    { icon: <GlassWater size={22} strokeWidth={1.5} />, label: t('requests.poolDrinks'), action: t('requests.actionPoolDrinks') },
    { icon: <Bath size={22} strokeWidth={1.5} />, label: t('requests.bath'), action: t('requests.actionBath') },
    { icon: <Car size={22} strokeWidth={1.5} />, label: t('requests.carFront'), action: t('requests.actionCar') },
    { icon: <UtensilsCrossed size={22} strokeWidth={1.5} />, label: t('requests.snack'), action: t('requests.actionSnack') },
    { icon: <Flower2 size={22} strokeWidth={1.5} />, label: t('requests.flowers'), action: t('requests.actionFlowers') },
    { icon: <Sparkles size={22} strokeWidth={1.5} />, label: t('requests.cleanRoom'), action: t('requests.actionCleanRoom') },
  ]

  const handleRequest = (action: string) => {
    toast.success(`${t('requests.sent')}: ${action}`)
  }

  return (
    <div className="page-enter">
      <Header title={t('nav.requests')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="mb-6">
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('requests.title')}</h1>
          <p className="text-sm text-ink-400">{t('requests.subtitle')}</p>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-6">
          {quickRequests.map((req, i) => (
            <button
              key={i}
              onClick={() => handleRequest(req.action)}
              className="card-luxury p-4 text-left hover:shadow-luxury-md transition-all active:scale-[0.97]"
            >
              <span className="text-ink-500 mb-2 block">{req.icon}</span>
              <p className="text-sm font-medium text-ink-600">{req.label}</p>
            </button>
          ))}
        </div>

        <div className="card-luxury p-5">
          <h2 className="font-display text-base text-ink-600 mb-3">{t('requests.custom')}</h2>
          <textarea
            value={custom}
            onChange={e => setCustom(e.target.value)}
            placeholder={t('requests.customPlaceholder')}
            rows={3}
            className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-bone-50 focus:outline-none focus:border-sage-400 transition-colors resize-none mb-3"
          />
          <button
            onClick={() => { handleRequest(custom); setCustom('') }}
            disabled={!custom.trim()}
            className="w-full flex items-center justify-center gap-2 py-3 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40"
          >
            <MessageSquarePlus size={16} strokeWidth={1.5} />
            {t('requests.send')}
          </button>
        </div>
      </div>
    </div>
  )
}
