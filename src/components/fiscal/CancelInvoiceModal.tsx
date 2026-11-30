'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import type { FiscalInvoiceRow } from '@/lib/integrations/fiscal/types'

const REASONS = [
  'Dados do tomador incorretos; nota será reemitida',
  'Valor lançado em duplicidade no folio',
  'Serviço não prestado: reserva cancelada após emissão',
]

/** Cancelamento no emissor. Motivo 15–255 caracteres (exigência das prefeituras/SEFAZ). */
export function CancelInvoiceModal({
  invoice,
  onClose,
  onCancelled,
}: {
  invoice: Pick<FiscalInvoiceRow, 'id' | 'doc_type' | 'nf_number' | 'simulated'> | null
  onClose: () => void
  onCancelled: () => void
}) {
  const { tt } = useTheme()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (invoice) setReason('')
  }, [invoice])

  const len = reason.trim().length
  const valid = len >= 15 && len <= 255

  const submit = async () => {
    if (!invoice || !valid) return
    setBusy(true)
    try {
      const res = await fetch(`/api/fiscal/invoices/${invoice.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (json.status === 'cancelled') {
        toast.success(tt('fiscal.cancel.done', 'Nota cancelada.'))
        onCancelled()
        onClose()
      } else if (json.provider_status === 'cancel_processing') {
        toast(tt('fiscal.cancel.processing', 'Cancelamento enviado. Aguardando homologação.'))
        onCancelled()
        onClose()
      } else {
        toast.error(json.message ?? tt('fiscal.cancel.failed', 'Cancelamento recusado.'))
        onCancelled()
      }
    } catch {
      toast.error(tt('fiscal.error.generic', 'Não foi possível concluir. Tente de novo em um momento.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={!!invoice}
      onClose={onClose}
      size="sm"
      title={tt('fiscal.cancel.title', 'Cancelar nota')}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="cc-btn-ghost" onClick={onClose}>
            {tt('common.back', 'Voltar')}
          </button>
          <button type="button" className="cc-btn-attention" onClick={submit} disabled={!valid || busy}>
            {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
            {tt('fiscal.cancel.confirm', 'Cancelar nota')}
          </button>
        </div>
      }
    >
      {invoice ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-500">
            {invoice.doc_type === 'nfse' ? 'NFS-e' : 'NFC-e'} {invoice.nf_number ? `nº ${invoice.nf_number}` : ''}.{' '}
            {invoice.doc_type === 'nfce'
              ? tt('fiscal.cancel.nfceWindow', 'NFC-e só pode ser cancelada até 30 minutos após a emissão.')
              : tt('fiscal.cancel.nfseWindow', 'O prazo é definido pela prefeitura.')}
          </p>
          <div className="space-y-1.5">
            <label className="cc-label" htmlFor="cancel-reason">{tt('fiscal.cancel.reason', 'Motivo')}</label>
            <textarea
              id="cancel-reason"
              className="input min-h-[96px]"
              value={reason}
              maxLength={255}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="mono-label">{len} / 255 · {tt('fiscal.cancel.min', 'mínimo 15')}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map((r) => (
              <button key={r} type="button" className="cc-badge-meta hover:text-ink-700" onClick={() => setReason(r)}>
                {r}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
