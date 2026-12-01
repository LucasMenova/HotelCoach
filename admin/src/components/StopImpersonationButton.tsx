'use client'

// Small client button that posts to /api/impersonate/end, then refreshes
// the current route so the banner disappears.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'
import toast from 'react-hot-toast'

export function StopImpersonationButton() {
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function onClick() {
    setPending(true)
    try {
      const res = await fetch('/api/impersonate/end', { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        toast.error(json.error ?? 'Não foi possível encerrar. Tente de novo.')
      } else {
        toast.success('Impersonação encerrada.')
      }
    } catch (err: any) {
      toast.error(err.message ?? 'Erro de rede')
    } finally {
      setPending(false)
      router.refresh()
    }
  }

  return (
    <button
      onClick={onClick}
      disabled={pending}
      className="inline-flex items-center gap-1.5 text-[12px] font-medium px-3.5 py-1.5 rounded-full bg-bone-50/15 hover:bg-bone-50/25 text-bone-50 border border-bone-50/30 shadow-[inset_0_1px_0_rgba(247,242,232,0.25)] transition-colors duration-mh-fast ease-mh disabled:opacity-50"
    >
      <LogOut size={12} strokeWidth={1.5} />
      {pending ? 'Encerrando…' : 'Voltar ao admin'}
    </button>
  )
}
