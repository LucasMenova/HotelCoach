'use client'

/**
 * ConfirmDialog — substitui window.confirm() com UX DOMUS.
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

  const cls = variant === 'danger'
    ? 'bg-clay-500 hover:bg-clay-600 text-white'
    : 'bg-clay-400 hover:bg-clay-500 text-white'

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 disabled:opacity-50 transition-colors"
          >
            {cancelLabel ?? tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={handleConfirm}
            disabled={busy}
            className={cn(
              'px-4 py-2 text-sm rounded-full disabled:opacity-50 transition-all duration-200',
              cls,
            )}
          >
            {busy
              ? tt('common.confirming', 'Confirmando…')
              : (confirmLabel ?? tt('common.confirm', 'Confirmar'))}
          </button>
        </div>
      }
    >
      {description && (
        <p className="text-sm text-ink-500 leading-relaxed">{description}</p>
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
