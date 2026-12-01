'use client'

/**
 * Pergunte ao Mobius — copiloto de IA do gerente e do dono.
 *
 * Resumo do dia no topo + chat com ferramentas somente-leitura sobre as
 * RPCs do hotel. Sem chave de IA (do hotel ou da plataforma), o chat dá
 * lugar a um estado vazio com o caminho para configurar; o resumo continua
 * em formato automático.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Plug, Sparkles } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { CopilotChat } from '@/components/ai/CopilotChat'
import { DailyBriefCard } from '@/components/ai/DailyBriefCard'

type Status = { available: boolean; source: 'hotel' | 'platform' | null; model: string | null }

export default function CopilotPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { isOwner, isManager } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusError, setStatusError] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const res = await fetch(`/api/ai/status?propertyId=${encodeURIComponent(propertyId)}`, { cache: 'no-store' })
      if (!res.ok) {
        setStatusError(true)
        setStatus(null)
        return
      }
      setStatusError(false)
      setStatus((await res.json()) as Status)
    } catch {
      setStatusError(true)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.copilot', 'Pergunte ao Mobius')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="max-w-2xl">
            <p className="kicker mb-3">{tt('ai.kicker', 'IA · copiloto')}</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">{tt('ai.title', 'Pergunte ao Mobius')}</h1>
            <p className="mt-2 text-sm text-ink-400">
              {tt('ai.subtitle', 'Respostas sobre o seu hotel, com os números e a fonte de cada um. O Mobius só lê; qualquer mudança passa pela sua confirmação.')}
            </p>
          </header>
        </Reveal>

        {propertyId && (
          <Reveal delay={0.05}>
            <DailyBriefCard propertyId={propertyId} aiAvailable={!!status?.available} />
          </Reveal>
        )}

        {loading ? (
          <div className="h-[520px] rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" aria-busy="true">
            <span className="sr-only">{tt('common.loading', 'Carregando')}</span>
          </div>
        ) : !propertyId || statusError ? (
          <div className="card-luxury">
            <EmptyState
              title={tt('ai.unavailable', 'Copiloto indisponível para este acesso.')}
              description={tt('ai.unavailableDesc', 'O copiloto é para gerente e dono do hotel.')}
              meta="copiloto · acesso"
            />
          </div>
        ) : !status?.available ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Sparkles size={24} strokeWidth={1.5} />}
              title={tt('ai.noKey', 'O Mobius ainda não tem uma chave de IA.')}
              description={tt('ai.noKeyDesc', 'Conecte a chave do hotel em Integrações (Claude) ou peça ao suporte para ativar a IA da plataforma.')}
              meta="ia · sem chave"
              action={
                <Link href="/manager/integrations" className="cc-btn-secondary">
                  <Plug size={14} strokeWidth={1.5} /> {tt('ai.goIntegrations', 'Abrir Integrações')}
                </Link>
              }
            />
          </div>
        ) : (
          <Reveal delay={0.1}>
            <CopilotChat propertyId={propertyId} canApply={isOwner || isManager} />
            <p className="mt-3 mono-label">
              {status.model} · {status.source === 'hotel' ? tt('ai.keyHotel', 'chave do hotel') : tt('ai.keyPlatform', 'chave da plataforma')}
            </p>
          </Reveal>
        )}
      </div>
    </div>
  )
}
