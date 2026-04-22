'use client'

import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { MonthlyDigestCard } from '@/components/financial/MonthlyDigestCard'
import { Sparkles } from 'lucide-react'

export default function OwnerDigestPage() {
  const { t } = useTheme()
  const { digests } = useData()

  return (
    <div className="page-enter">
      <Header title={t('digest.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('digest.title')}</h1>
        <p className="text-xs text-ink-400 mb-5">{t('digest.prototype')}</p>

        {digests.length === 0 ? (
          <div className="card-luxury p-8 text-center">
            <Sparkles size={22} strokeWidth={1.5} className="mx-auto text-ink-300 mb-2" />
            <p className="font-display text-base text-ink-600 mb-1">{t('digest.none')}</p>
            <p className="text-xs text-ink-400">{t('digest.noneDesc')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {digests.map(d => <MonthlyDigestCard key={d.id} digest={d} />)}
          </div>
        )}
      </div>
    </div>
  )
}
