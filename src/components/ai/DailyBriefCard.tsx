'use client'

/**
 * Resumo diário do gerente. Lê o salvo (ai_daily_brief_get); "Gerar" pede
 * à rota /api/ai/daily-brief (Claude ou texto determinístico sem chave).
 */
import { useCallback, useState } from 'react'
import { RefreshCw, Sunrise } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { formatDateTime, todayYmd } from '@/components/revenue/ui'

type Brief = { brief_date: string; content: string; model: string | null; created_at?: string }

export function DailyBriefCard({ propertyId, aiAvailable }: { propertyId: string; aiAvailable: boolean }) {
  const { tt } = useTheme()
  const [brief, setBrief] = useState<Brief | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('ai_daily_brief_get', { p_property_id: propertyId, p_date: todayYmd() })
      if (!error) setBrief(((data as { brief?: Brief | null })?.brief) ?? null)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const generate = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/ai/daily-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId, date: todayYmd() }),
      })
      const json = (await res.json()) as { brief?: Brief; error?: string; warning?: string | null }
      if (!res.ok || !json.brief) {
        toast.error(json.error ?? tt('ai.brief.error', 'Não foi possível gerar o resumo.'))
        return
      }
      if (json.warning) toast(json.warning)
      setBrief({ ...json.brief, created_at: new Date().toISOString() })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card-luxury liquid-edge p-5 md:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sunrise size={16} strokeWidth={1.5} className="text-clay-500" />
          <p className="kicker">{tt('ai.brief.title', 'Resumo de hoje')}</p>
        </div>
        <button type="button" onClick={generate} disabled={busy} className="cc-btn-ghost !px-3 !py-1.5 !text-xs">
          <RefreshCw size={12} strokeWidth={1.5} className={cn(busy && 'animate-spin')} />
          {brief ? tt('ai.brief.regenerate', 'Atualizar') : tt('ai.brief.generate', 'Gerar')}
        </button>
      </div>
      {loading ? (
        <div className="mt-4 space-y-2" aria-busy="true">
          <div className="h-3 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-3 w-4/5 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
        </div>
      ) : brief ? (
        <>
          <div className="mt-4 space-y-3 font-display text-[17px] leading-relaxed text-ink-700">
            {brief.content.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}
          </div>
          <p className="mt-4 mono-label">
            {brief.model === 'template' ? tt('ai.brief.template', 'resumo automático sem IA') : `IA · ${brief.model ?? '—'}`}
            {brief.created_at ? ` · ${formatDateTime(brief.created_at)}` : ''}
          </p>
        </>
      ) : (
        <p className="mt-4 text-sm text-ink-400">
          {aiAvailable
            ? tt('ai.brief.empty', 'O resumo do dia ainda não foi gerado. Ele também sai automaticamente de manhã.')
            : tt('ai.brief.emptyNoKey', 'Sem chave de IA, o resumo sai em formato automático, só com os números.')}
        </p>
      )}
    </section>
  )
}
