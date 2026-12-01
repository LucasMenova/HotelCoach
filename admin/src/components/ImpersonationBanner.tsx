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
    <div className="sticky top-0 z-40 mh-impersonation" role="status">
      <div className="max-w-[1400px] mx-auto px-6 py-2 flex items-center gap-3 flex-wrap">
        <UserCog size={15} strokeWidth={1.5} className="shrink-0" />
        <div className="flex-1 min-w-0 text-[13px] leading-snug flex items-baseline gap-x-2 flex-wrap">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-100/85">
            vendo como
          </span>
          <span className="font-display text-[15px]">{current.targetName}</span>
          {current.targetRole ? (
            <span className="font-mono text-[11px] text-bone-100/80">· {current.targetRole}</span>
          ) : null}
          <span className="font-mono text-[11px] text-bone-100/75">· expira em {expiresIn}</span>
        </div>
        <StopImpersonationButton />
      </div>
    </div>
  )
}
