'use client'

/**
 * PromptDialog — substitui window.prompt() com o mesmo painel do
 * ConfirmDialog (Modal com portal, Esc fecha, foco no campo).
 *
 *   const { prompt, PromptHost } = usePrompt()
 *   const reason = await prompt({ title: 'Motivo do descarte', required: true })
 *   if (reason === null) return   // cancelado
 *   ...
 *   <PromptHost />
 */
import { useState } from 'react'
import { Modal } from './Modal'
import { useTheme } from '@/contexts/ThemeContext'

type PromptInput = {
  title: string
  description?: string
  label?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  required?: boolean
  multiline?: boolean
}

type Pending = PromptInput & { resolve: (value: string | null) => void }

function PromptDialog({ pending, onDone }: { pending: Pending; onDone: () => void }) {
  const { tt } = useTheme()
  const [value, setValue] = useState(pending.defaultValue ?? '')
  const canSubmit = !pending.required || value.trim().length > 0

  const close = (result: string | null) => {
    pending.resolve(result)
    onDone()
  }

  return (
    <Modal
      open
      onClose={() => close(null)}
      title={pending.title}
      size="sm"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" onClick={() => close(null)} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={() => close(value.trim())} disabled={!canSubmit} className="cc-btn-primary min-w-[8.5rem]">
            {pending.confirmLabel ?? tt('common.confirm', 'Confirmar')}
          </button>
        </div>
      }
    >
      <form onSubmit={e => { e.preventDefault(); if (canSubmit) close(value.trim()) }} className="space-y-2">
        {pending.description && <p className="text-[14px] text-ink-400 leading-relaxed">{pending.description}</p>}
        <label className="block">
          {pending.label && <span className="cc-label">{pending.label}</span>}
          {pending.multiline ? (
            <textarea autoFocus value={value} onChange={e => setValue(e.target.value)} rows={3}
              placeholder={pending.placeholder} className="input resize-none" />
          ) : (
            <input autoFocus value={value} onChange={e => setValue(e.target.value)}
              placeholder={pending.placeholder} className="input" />
          )}
        </label>
      </form>
    </Modal>
  )
}

export function usePrompt() {
  const [pending, setPending] = useState<Pending | null>(null)

  const prompt = (input: PromptInput): Promise<string | null> =>
    new Promise(resolve => setPending({ ...input, resolve }))

  const PromptHost = () => (pending ? <PromptDialog pending={pending} onDone={() => setPending(null)} /> : null)

  return { prompt, PromptHost }
}
