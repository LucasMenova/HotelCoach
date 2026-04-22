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
        toast.error(json.error ?? 'Erro ao encerrar impersonação')
      } else {
        toast.success('Impersonação encerrada')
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
      className="inline-flex items-center gap-1.5 text-[12px] font-mono px-3 py-1 bg-bone-50/20 hover:bg-bone-50/30 text-bone-50 rounded border border-bone-50/30 transition disabled:opacity-50"
    >
      <LogOut size={12} strokeWidth={1.5} />
      {pending ? 'Encerrando…' : 'Voltar ao admin'}
    </button>
  )
}
