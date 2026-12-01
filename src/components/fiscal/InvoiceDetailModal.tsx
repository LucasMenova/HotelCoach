'use client'

/**
 * Detalhe da nota fiscal: dados, itens, tributos, linha do tempo e ações
 * (PDF/XML, consultar status, reenviar, cancelar). Ao abrir, a rota GET
 * consulta o emissor se a nota estiver em processamento.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Ban, Download, ExternalLink, FileText, Loader2, RefreshCw, Send } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { formatDocument } from '@/lib/integrations/fiscal/fnrh-domains'
import {
  DOC_TYPE_LABEL,
  PROVIDER_LABEL,
  type FiscalDisplayStatus,
  type FiscalInvoiceEvent,
  type FiscalInvoiceItem,
} from '@/lib/integrations/fiscal/types'
import { FiscalStatusBadge } from './FiscalStatusBadge'
import { CancelInvoiceModal } from './CancelInvoiceModal'
import { brl, dateTime } from './format'

type Detail = {
  ok: boolean
  message?: string | null
  invoice: {
    id: string
    doc_type: 'nfse' | 'nfce'
    status: string
    provider_status: string
    display_status: FiscalDisplayStatus
    provider: string | null
    environment: string
    simulated: boolean
    nf_number: string | null
    nf_series: string | null
    rps_number: string | null
    verification_code: string | null
    access_key: string | null
    public_url: string | null
    qrcode_url: string | null
    total_amount: number
    service_amount: number | null
    iss_rate: number | null
    iss_amount: number | null
    iss_retained: boolean
    customer_name: string | null
    customer_doc_type: string | null
    customer_doc_number: string | null
    customer_email: string | null
    description: string | null
    items: FiscalInvoiceItem[] | null
    error_message: string | null
    cancellation_reason: string | null
    issued_at: string | null
    cancelled_at: string | null
    created_at: string
    folio_id: string | null
    reservation_id: string | null
    attempts: number
  }
  events: FiscalInvoiceEvent[]
  folio: { id: string; status: string; total_charges: number; balance: number } | null
  order: { id: string; number: string; outlet: string | null; total: number; service_charge: number } | null
  reservation: { id: string; confirmation_code: string; guest_name: string | null } | null
}

const EVENT_LABEL: Record<string, string> = {
  queued: 'Preparada',
  send_requested: 'Envio solicitado',
  sent: 'Enviada',
  issued: 'Autorizada',
  error: 'Rejeitada',
  cancel_requested: 'Cancelamento solicitado',
  cancel_sent: 'Cancelamento enviado',
  cancel_failed: 'Cancelamento recusado',
  cancelled: 'Cancelada',
  webhook: 'Webhook',
}

export function InvoiceDetailModal({
  invoiceId,
  onClose,
  onChanged,
}: {
  invoiceId: string | null
  onClose: () => void
  onChanged: () => void
}) {
  const { tt } = useTheme()
  const [data, setData] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<'sync' | 'send' | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const ttRef = useRef(tt)
  ttRef.current = tt

  const load = useCallback(
    async (sync = true) => {
      if (!invoiceId) return
      setLoading(true)
      try {
        const res = await fetch(`/api/fiscal/invoices/${invoiceId}${sync ? '' : '?sync=0'}`, { cache: 'no-store' })
        const json = (await res.json().catch(() => null)) as Detail | null
        if (json?.ok) {
          setData(json)
          if (json.message) toast(json.message)
        } else {
          toast.error(ttRef.current('fiscal.detail.loadError', 'Não foi possível abrir a nota.'))
        }
      } finally {
        setLoading(false)
      }
    },
    [invoiceId],
  )

  useEffect(() => {
    setData(null)
    if (invoiceId) void load(true)
  }, [invoiceId, load])

  const refresh = async () => {
    setBusy('sync')
    await load(true)
    setBusy(null)
    onChanged()
  }

  const resend = async () => {
    if (!data) return
    setBusy('send')
    try {
      const res = await fetch(`/api/fiscal/invoices/${data.invoice.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send', doc_type: data.invoice.doc_type }),
      })
      const json = await res.json().catch(() => ({}))
      if (json.status === 'issued') toast.success(tt('fiscal.detail.issued', 'Nota autorizada.'))
      else if (json.provider_status === 'processing') toast(tt('fiscal.detail.processing', 'Enviada. Aguardando autorização.'))
      else toast.error(json.message ?? tt('fiscal.detail.rejected', 'Nota rejeitada.'))
      await load(false)
      onChanged()
    } finally {
      setBusy(null)
    }
  }

  const inv = data?.invoice
  const docUrl = (kind: 'pdf' | 'xml', download = false) =>
    inv ? `/api/fiscal/invoices/${inv.id}/document?kind=${kind}${download ? '&download=1' : ''}` : '#'
  const canDocs = inv && (inv.status === 'issued' || inv.status === 'cancelled')
  const canResend = inv && (inv.display_status === 'error' || inv.display_status === 'draft')
  const canCancel = inv && inv.display_status === 'issued'
  const canSync = inv && (inv.display_status === 'processing' || inv.display_status === 'cancel_processing')

  return (
    <>
      <Modal
        open={!!invoiceId}
        onClose={onClose}
        size="lg"
        title={inv ? `${DOC_TYPE_LABEL[inv.doc_type]} ${inv.nf_number ? `nº ${inv.nf_number}` : ''}`.trim() : tt('fiscal.detail.title', 'Nota fiscal')}
        footer={
          inv ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {canDocs ? (
                <>
                  <a href={docUrl('pdf')} target="_blank" rel="noreferrer" className="cc-btn-secondary !py-2 !text-xs">
                    <FileText size={13} strokeWidth={1.5} /> {inv.simulated ? tt('fiscal.detail.demoDoc', 'Documento') : 'PDF'}
                  </a>
                  <a href={docUrl('xml', true)} className="cc-btn-ghost !py-2 !text-xs">
                    <Download size={13} strokeWidth={1.5} /> XML
                  </a>
                </>
              ) : null}
              {canSync ? (
                <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={refresh} disabled={busy !== null}>
                  {busy === 'sync' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={13} strokeWidth={1.5} />}
                  {tt('fiscal.detail.sync', 'Consultar status')}
                </button>
              ) : null}
              {canCancel ? (
                <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => setCancelOpen(true)}>
                  <Ban size={13} strokeWidth={1.5} /> {tt('fiscal.detail.cancel', 'Cancelar')}
                </button>
              ) : null}
              {canResend ? (
                <button type="button" className="cc-btn-primary !py-2 !text-xs" onClick={resend} disabled={busy !== null}>
                  {busy === 'send' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Send size={13} strokeWidth={1.5} />}
                  {inv.display_status === 'error' ? tt('fiscal.detail.resend', 'Reenviar') : tt('fiscal.detail.send', 'Enviar')}
                </button>
              ) : null}
            </div>
          ) : null
        }
      >
        {loading && !inv ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-6 w-40 rounded-full skeleton-shimmer" />
            <div className="h-24 rounded-[14px] skeleton-shimmer" />
            <div className="h-40 rounded-[14px] skeleton-shimmer" />
          </div>
        ) : inv ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <FiscalStatusBadge status={inv.display_status} />
              <span className="mono-label">{PROVIDER_LABEL[inv.provider ?? ''] ?? tt('fiscal.detail.noProvider', 'sem emissor')}</span>
              {inv.simulated ? <span className="cc-badge-meta">{tt('fiscal.demo.label', 'Modo demonstração')}</span> : null}
              {!inv.simulated && inv.environment === 'sandbox' ? <span className="cc-badge-meta">{tt('fiscal.detail.homolog', 'homologação')}</span> : null}
              {inv.iss_retained ? <span className="cc-badge-meta">{tt('fiscal.detail.issRetained', 'ISS retido')}</span> : null}
            </div>

            {inv.error_message ? (
              <p className="rounded-[12px] bg-status-alert-soft px-3 py-2 text-xs text-status-alert-text">{inv.error_message}</p>
            ) : null}
            {inv.cancellation_reason ? (
              <p className="rounded-[12px] bg-bone-100 px-3 py-2 text-xs text-ink-500">
                <span className="kicker !text-[10px]">{tt('fiscal.detail.cancelReason', 'Motivo do cancelamento')}</span>{' '}
                {inv.cancellation_reason}
              </p>
            ) : null}

            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3">
              <div>
                <dt className="mono-label">{inv.doc_type === 'nfse' ? tt('fiscal.detail.tomador', 'Tomador') : tt('fiscal.detail.consumer', 'Consumidor')}</dt>
                <dd className="text-sm text-ink-700">{inv.customer_name ?? '—'}</dd>
                <dd className="font-mono text-[11px] text-ink-400">{formatDocument(inv.customer_doc_type, inv.customer_doc_number)}</dd>
              </div>
              <div>
                <dt className="mono-label">{tt('fiscal.detail.total', 'Valor')}</dt>
                <dd className="font-display text-xl text-ink-700">{brl(inv.doc_type === 'nfse' ? inv.service_amount ?? inv.total_amount : inv.total_amount)}</dd>
              </div>
              {inv.doc_type === 'nfse' ? (
                <div>
                  <dt className="mono-label">ISS {inv.iss_rate != null ? `${Number(inv.iss_rate).toLocaleString('pt-BR')}%` : ''}</dt>
                  <dd className="text-sm text-ink-700">{brl(inv.iss_amount)}</dd>
                </div>
              ) : null}
              <div>
                <dt className="mono-label">{tt('fiscal.detail.issuedAt', 'Emissão')}</dt>
                <dd className="text-sm text-ink-700">{dateTime(inv.issued_at ?? inv.created_at)}</dd>
              </div>
              {inv.verification_code ? (
                <div>
                  <dt className="mono-label">{tt('fiscal.detail.verification', 'Código de verificação')}</dt>
                  <dd className="font-mono text-sm text-ink-700">{inv.verification_code}</dd>
                </div>
              ) : null}
              {inv.nf_series || inv.rps_number ? (
                <div>
                  <dt className="mono-label">{tt('fiscal.detail.series', 'Série · RPS')}</dt>
                  <dd className="font-mono text-sm text-ink-700">{inv.nf_series ?? '—'} · {inv.rps_number ?? '—'}</dd>
                </div>
              ) : null}
              {data?.reservation ? (
                <div>
                  <dt className="mono-label">{tt('fiscal.detail.reservation', 'Reserva')}</dt>
                  <dd className="text-sm">
                    <Link href={`/manager/reservations/${data.reservation.id}`} className="text-ink-700 underline-offset-2 hover:underline">
                      {data.reservation.confirmation_code}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {data?.order ? (
                <div>
                  <dt className="mono-label">{tt('fiscal.detail.order', 'Comanda')}</dt>
                  <dd className="text-sm text-ink-700">{data.order.number} · {data.order.outlet}</dd>
                </div>
              ) : null}
            </dl>

            {inv.access_key ? (
              <div>
                <p className="mono-label">{tt('fiscal.detail.accessKey', 'Chave de acesso')}</p>
                <p className="break-all font-mono text-xs text-ink-600">{inv.access_key.replace(/(\d{4})/g, '$1 ').trim()}</p>
              </div>
            ) : null}
            {inv.public_url ? (
              <a href={inv.public_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-ink-500 underline-offset-2 hover:underline">
                <ExternalLink size={12} strokeWidth={1.5} /> {tt('fiscal.detail.publicUrl', 'Consulta pública')}
              </a>
            ) : null}

            {inv.description && inv.doc_type === 'nfse' ? (
              <div>
                <p className="kicker mb-1">{tt('fiscal.detail.description', 'Discriminação')}</p>
                <p className="whitespace-pre-line text-xs leading-relaxed text-ink-500">{inv.description.replace(/ \| /g, '\n')}</p>
              </div>
            ) : null}

            {inv.items?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-ink-400">
                      <th className="py-2 font-normal">{tt('fiscal.detail.item', 'Item')}</th>
                      <th className="py-2 text-right font-normal">{tt('fiscal.detail.qty', 'Qtd')}</th>
                      <th className="py-2 text-right font-normal">{tt('fiscal.detail.amount', 'Valor')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inv.items.map((it, i) => (
                      <tr key={`${it.folio_item_id ?? it.code ?? i}`} className="border-t border-cc-border/60">
                        <td className="py-2 text-ink-600">
                          {it.description}
                          {it.ncm ? <span className="ml-2 font-mono text-[10px] text-ink-300">NCM {it.ncm}</span> : null}
                        </td>
                        <td className="py-2 text-right font-mono text-ink-500">{Number(it.quantity).toLocaleString('pt-BR')}</td>
                        <td className="py-2 text-right font-mono text-ink-700">{brl(it.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {data?.events?.length ? (
              <div>
                <p className="kicker mb-2">{tt('fiscal.detail.timeline', 'Histórico')}</p>
                <ol className="space-y-2 border-l border-cc-border pl-4">
                  {data.events.map((e) => (
                    <li key={e.id} className="relative">
                      <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-sage-400" aria-hidden />
                      <p className="text-xs text-ink-700">
                        {tt(`fiscal.event.${e.kind}`, EVENT_LABEL[e.kind] ?? e.kind)}
                        <span className="ml-2 font-mono text-[10px] text-ink-300">{dateTime(e.created_at)}</span>
                      </p>
                      {e.message ? <p className="text-[11px] text-ink-400">{e.message}</p> : null}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
      <CancelInvoiceModal
        invoice={cancelOpen && inv ? inv : null}
        onClose={() => setCancelOpen(false)}
        onCancelled={() => {
          void load(false)
          onChanged()
        }}
      />
    </>
  )
}
