// Sticky banner mounted above every shell page while an impersonation
// session is active. Shows who the admin is viewing as + time-to-live
// + a button that POSTs /api/impersonate/end and reloads.
//
// Server component (reads the cookie); the "Voltar" button is a small
// client subcomponent.

import { UserCog } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { getImpersonation } from '@/lib/impersonation'
import { StopImpersonationButton } from './StopImpersonationButton'

export function ImpersonationBanner() {
  const current = getImpersonation()
  if (!current) return null

  let expiresIn: string
  try {
    expiresIn = formatDistanceToNow(new Date(current.expiresAt), {
      addSuffix: false,
      locale: ptBR,
    })
  } catch {
    expiresIn = '—'
  }

  return (
    <div className="sticky top-0 z-40 bg-clay-500 text-bone-50 border-b border-clay-600">
      <div className="max-w-[1400px] mx-auto px-6 py-2.5 flex items-center gap-3 flex-wrap">
        <UserCog size={14} strokeWidth={1.5} className="shrink-0" />
        <div className="flex-1 min-w-0 text-[13px] leading-snug">
          <span className="cc-kicker !text-bone-100 mr-2">impersonando</span>
          <span className="font-display italic text-[15px] mr-1.5">
            {current.targetName}
          </span>
          {current.targetRole ? (
            <span className="font-mono text-[11px] text-bone-100/80 mr-1.5">
              · {current.targetRole}
            </span>
          ) : null}
          <span className="font-mono text-[11px] text-bone-100/70">
            · expira em {expiresIn}
          </span>
        </div>
        <StopImpersonationButton />
      </div>
    </div>
  )
}
