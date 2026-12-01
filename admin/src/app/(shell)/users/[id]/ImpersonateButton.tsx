'use client'

// Opens a modal asking for a reason, then POSTs /api/impersonate/start.
// On success the banner appears via server re-render (router.refresh).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserCog, X } from 'lucide-react'
import toast from 'react-hot-toast'

export function ImpersonateButton({
  profileId,
  disabled,
  reasonDisabled,
}: {
  profileId: string
  disabled?: boolean
  reasonDisabled?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [minutes, setMinutes] = useState(30)
  const [pending, setPending] = useState(false)

  async function submit() {
    if (reason.trim().length < 10) {
      toast.error('Motivo precisa ter pelo menos 10 caracteres')
      return
    }
    setPending(true)
    try {
      const res = await fetch('/api/impersonate/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profileId, reason: reason.trim(), expiresMinutes: minutes }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Erro ao iniciar impersonação')
        return
      }
      toast.success(`Impersonando ${json.impersonation.targetName}`)
      setOpen(false)
      setReason('')
      router.refresh()
    } catch (err: any) {
      toast.error(err.message ?? 'Erro de rede')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={reasonDisabled}
        className="cc-btn-attention"
      >
        <UserCog size={14} strokeWidth={1.5} />
        Impersonar
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/55 animate-fade-in p-4"
          onClick={() => !pending && setOpen(false)}
        >
          <div
            className="glass-strong liquid-edge !rounded-[24px] p-6 max-w-lg w-full animate-scale-in"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <p className="cc-kicker mb-2">admin · impersonação</p>
                <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">
                  Por que entrar como este usuário?
                </h2>
              </div>
              <button
                onClick={() => setOpen(false)}
                disabled={pending}
                className="p-1.5 -m-1.5 rounded-full text-ink-300 hover:text-ink-700 mh-hover"
                aria-label="Fechar"
              >
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <p className="text-[12.5px] text-ink-400 mb-5 leading-relaxed">
              O motivo fica registrado no <span className="font-mono">event_log</span> +{' '}
              <span className="font-mono">impersonation_sessions</span>. Tudo é auditável pelo
              próprio usuário.
            </p>

            <label className="cc-label">Motivo (mín. 10 caracteres)</label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex: investigando erro ao aprovar despesa #exp_..."
              rows={3}
              className="cc-input font-mono text-[12px] mb-4"
              autoFocus
            />

            <label className="cc-label">Duração (minutos)</label>
            <select
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              className="cc-input mb-6"
            >
              <option value={15}>15 minutos</option>
              <option value={30}>30 minutos</option>
              <option value={60}>1 hora</option>
              <option value={240}>4 horas (máximo)</option>
            </select>

            <div className="flex items-center gap-3 justify-end">
              <button
                onClick={() => setOpen(false)}
                disabled={pending}
                className="cc-btn-ghost"
              >
                Cancelar
              </button>
              <button
                onClick={submit}
                disabled={pending || reason.trim().length < 10}
                className="cc-btn-attention"
              >
                {pending ? 'Iniciando…' : 'Iniciar impersonação'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
