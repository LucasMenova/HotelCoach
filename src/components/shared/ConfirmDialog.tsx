'use client'

/**
 * ConfirmDialog — substitui window.confirm() com UX Mobius Hotel
 * (painel de vidro do <Modal>, botões pílula: ghost + ember ou brick).
 *
 * Uso:
 *   const [confirm, setConfirm] = useState<{ open, onConfirm } | null>(null)
 *
 *   // Na ação:
 *   setConfirm({
 *     title: 'Marcar 5 chegadas como no-show?',
 *     description: 'Esta ação libera os quartos pra venda. Não pode ser desfeita.',
 *     confirmLabel: 'Marcar como no-show',
 *     variant: 'danger',
 *     onConfirm: async () => { await doBulkNoShow() }
 *   })
 *
 *   // No JSX:
 *   {confirm && <ConfirmDialog {...confirm} onClose={() => setConfirm(null)} />}
 *
 * Suporta async onConfirm — botão fica em "Confirmando…" enquanto promise resolve.
 *
 * Para hook ergonômico:
 *   const { confirm, ConfirmHost } = useConfirm()
 *
 *   // Em handler:
 *   if (await confirm({ title, description, variant: 'danger' })) {
 *     await doSomething()
 *   }
 *
 *   // No JSX (uma vez por page):
 *   <ConfirmHost />
 */

import { useState, type ReactNode } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Modal } from './Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'

interface ConfirmDialogProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  title: string
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'default' | 'danger'
}

export function ConfirmDialog({
  open, onClose, onConfirm, title, description,
  confirmLabel, cancelLabel,
  variant = 'default',
}: ConfirmDialogProps) {
  const { tt } = useTheme()
  const [busy, setBusy] = useState(false)

  const handleConfirm = async () => {
    setBusy(true)
    try {
      await onConfirm()
      onClose()
    } catch {
      // erro tratado upstream via toast — só não fechamos o dialog
    } finally {
      setBusy(false)
    }
  }

  const danger = variant === 'danger'

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      size="sm"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="cc-btn-ghost"
          >
            {cancelLabel ?? tt('common.cancel', 'Cancelar')}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            aria-busy={busy}
            className={cn(danger ? 'cc-btn-attention' : 'cc-btn-primary', 'min-w-[8.5rem]')}
          >
            {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
            {busy
              ? tt('common.confirming', 'Confirmando…')
              : (confirmLabel ?? tt('common.confirm', 'Confirmar'))}
          </button>
        </div>
      }
    >
      {description && (
        <div className="flex items-start gap-3">
          {danger ? (
            <span
              aria-hidden
              className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-status-alert-soft text-status-alert-text"
            >
              <AlertTriangle size={16} strokeWidth={1.5} />
            </span>
          ) : null}
          <div className={cn('text-[14px] text-ink-400 leading-relaxed', danger && 'pt-1.5')}>{description}</div>
        </div>
      )}
    </Modal>
  )
}

// ─────────────────────────────────────────────────────────────────
// Hook ergonômico — `if (await confirm(...))`
// ─────────────────────────────────────────────────────────────────

type ConfirmInput = Omit<ConfirmDialogProps, 'open' | 'onClose' | 'onConfirm'>

interface PendingConfirm extends ConfirmInput {
  resolve: (ok: boolean) => void
}

/**
 * Hook que expõe uma função `confirm()` async e um componente Host pra
 * renderizar o dialog. Padrão clássico tipo react-modal:
 *
 *   const { confirm, ConfirmHost } = useConfirm()
 *
 *   const handleDelete = async () => {
 *     if (!(await confirm({ title: 'Excluir?', variant: 'danger' }))) return
 *     await doDelete()
 *   }
 *
 *   return <>...<ConfirmHost />...</>
 */
export function useConfirm() {
  const [pending, setPending] = useState<PendingConfirm | null>(null)

  const confirm = (input: ConfirmInput): Promise<boolean> =>
    new Promise(resolve => {
      setPending({ ...input, resolve })
    })

  const ConfirmHost = () => (
    pending ? (
      <ConfirmDialog
        open
        title={pending.title}
        description={pending.description}
        confirmLabel={pending.confirmLabel}
        cancelLabel={pending.cancelLabel}
        variant={pending.variant}
        onConfirm={async () => { pending.resolve(true) }}
        onClose={() => {
          pending.resolve(false)
          setPending(null)
        }}
      />
    ) : null
  )

  return { confirm, ConfirmHost }
}
