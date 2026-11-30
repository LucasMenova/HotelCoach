'use client'

/**
 * PreCheckinEvidence — evidências do check-in online de uma reserva, para a
 * equipe: etapas, FNRH estendida, foto do documento (abre por URL de 60 s,
 * acesso auditado), assinatura com hash/IP/horário e pagamentos.
 *
 * Montagem (a integrar pelos donos das telas):
 *   · /manager/reservations/[id] — aba "Pré-check-in":
 *       <PreCheckinEvidence reservationId={reservation.id} />
 *   · /manager/pre-checkins — painel lateral do item selecionado.
 * Dados: RPC checkin_online_evidence (owner/manager veem documento e
 * assinatura; staff vê o resumo mascarado).
 */
import { useCallback, useState } from 'react'
import { Check, Clock, ExternalLink, FileSignature, IdCard, Loader2, Lock, ShieldCheck, Wallet } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { formatBRL } from '@/lib/integrations/payments/types'
import { SignatureView } from './SignaturePad'
import type { CheckinSteps } from './types'

type Evidence = {
  ok: boolean
  error?: string
  can_view_documents: boolean
  reservation: { id: string; code: string; status: string; check_in_date: string; arrival_time_estimate: string | null }
  tokens: Array<{ token_hint: string; expires_at: string; used_at: string | null; active: boolean; created_at: string }>
  pre_checkin: null | {
    id: string
    status: string
    rejection_reason: string | null
    submitted_at: string
    completed_at: string | null
    submission_count: number
    steps: CheckinSteps
    full_name: string
    document_type: string | null
    document_number: string | null
    arrival_time_estimate: string | null
    companions: Array<{ full_name: string; is_minor?: boolean; relationship?: string | null }>
    fnrh: Record<string, string>
    signature: null | {
      signed_at: string
      signer_name: string | null
      svg_path: string | null
      terms_version: string | null
      terms_sha256: string | null
      signature_sha256: string | null
      ip: string | null
      user_agent: string | null
    }
    payment_status: string
    deposit_status: string
    confirmation_sent_at: string | null
    confirmation_channel: string | null
  }
  documents: Array<{ id: string; kind: string; captured_at: string; expires_at: string; purged_at: string | null; purge_reason: string | null; access_count: number; available: boolean }>
  payments: Array<{ id: string; amount: number; method: string; status: string; kind: 'balance' | 'deposit'; created_at: string }>
}

const STATUS_LABEL: Record<string, string> = { submitted: 'Aguardando aprovação', approved: 'Aprovado', rejected: 'Correção pedida', amended: 'Reenviado' }
const PAY_LABEL: Record<string, string> = { none: '—', pending: 'Aguardando', paid: 'Pago', failed: 'Falhou', at_hotel: 'No hotel', authorized: 'Autorizada' }
const PURGE_LABEL: Record<string, string> = { retention: 'descartada pela retenção', replaced: 'substituída', manual: 'descartada', lgpd: 'removida a pedido (LGPD)' }

function dt(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function PreCheckinEvidence({ reservationId }: { reservationId: string }) {
  const [loading, setLoading] = useState(true)
  const [ev, setEv] = useState<Evidence | null>(null)
  const [opening, setOpening] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!reservationId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('checkin_online_evidence', { p_reservation_id: reservationId })
      const r = data as Evidence | null
      setEv(!error && r?.ok ? r : null)
    } finally {
      setLoading(false)
    }
  }, [reservationId])

  usePageBootstrap(load, setLoading)

  const openDoc = async (id: string) => {
    setOpening(id)
    try {
      const res = await fetch(`/api/checkin/documents/${encodeURIComponent(id)}?format=json`, { cache: 'no-store' })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string }
      if (!res.ok || !json.ok || !json.url) {
        toast.error(
          json.error === 'purged'
            ? 'Foto já descartada pela política de retenção.'
            : json.error === 'file_unavailable'
              ? 'Arquivo indisponível no armazenamento.'
              : json.error === 'forbidden'
                ? 'Só gerente ou proprietário abre documentos.'
                : 'Não foi possível abrir. Tente de novo em um momento.',
        )
        return
      }
      window.open(json.url, '_blank', 'noopener,noreferrer')
      void load()
    } finally {
      setOpening(null)
    }
  }

  if (loading) {
    return (
      <div role="status" className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-12 rounded-[14px] bg-ink-700/5 skeleton-shimmer" />
        ))}
      </div>
    )
  }
  if (!ev) return <p className="text-sm text-ink-400">Não foi possível carregar o pré-check-in. Tente de novo em um momento.</p>

  const pre = ev.pre_checkin
  if (!pre) {
    const active = ev.tokens.find((t) => t.active)
    return (
      <div className="space-y-1 text-sm text-ink-400">
        <p>Nenhum pré-check-in preenchido.</p>
        <p className="mono-label">{active ? `link ativo até ${dt(active.expires_at)}` : ev.tokens.length ? 'links anteriores expirados' : 'nenhum link enviado'}</p>
      </div>
    )
  }

  const stepItems: Array<{ key: keyof CheckinSteps; label: string; icon: typeof Check }> = [
    { key: 'data', label: 'Dados FNRH', icon: IdCard },
    { key: 'document', label: 'Documento', icon: IdCard },
    { key: 'signature', label: 'Assinatura', icon: FileSignature },
    { key: 'payment', label: 'Pagamento', icon: Wallet },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-display text-[20px] leading-tight text-ink-700">{pre.full_name}</p>
          <p className="mono-label">
            {STATUS_LABEL[pre.status] ?? pre.status}
            {pre.completed_at ? ` · concluído ${dt(pre.completed_at)}` : ' · em andamento'}
            {pre.submission_count > 1 ? ` · ${pre.submission_count} envios` : ''}
          </p>
        </div>
        {pre.arrival_time_estimate && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-bone-200 px-3 py-1.5 text-xs text-ink-600">
            <Clock size={13} strokeWidth={1.5} />
            chegada · {pre.arrival_time_estimate}
          </span>
        )}
      </div>

      {pre.rejection_reason && pre.status === 'rejected' && (
        <p className="rounded-[14px] border border-status-attention-border bg-status-attention-soft px-3.5 py-2.5 text-[13px] text-status-attention-text">{pre.rejection_reason}</p>
      )}

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stepItems.map((s) => (
          <li
            key={s.key}
            className={cn(
              'flex items-center gap-2 rounded-[14px] border px-3 py-2 text-[12px]',
              pre.steps[s.key] ? 'border-sage-500/25 bg-sage-500/[0.06] text-ink-700' : 'border-bone-200 text-ink-400',
            )}
          >
            {pre.steps[s.key] ? <Check size={13} strokeWidth={1.5} className="text-sage-600" /> : <s.icon size={13} strokeWidth={1.5} />}
            {s.label}
          </li>
        ))}
      </ul>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <p className="cc-label">Documento</p>
          <p className="text-sm text-ink-700">
            {(pre.document_type ?? '').toUpperCase() || 'DOC'} · <span className="font-mono">{pre.document_number ?? '—'}</span>
          </p>
          {!ev.can_view_documents ? (
            <p className="mono-label inline-flex items-center gap-1.5">
              <Lock size={11} strokeWidth={1.5} /> fotos visíveis só para gerente e proprietário
            </p>
          ) : ev.documents.length === 0 ? (
            <p className="mono-label">sem foto enviada</p>
          ) : (
            <ul className="space-y-1.5">
              {ev.documents.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 rounded-[12px] border border-bone-200 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-[13px] text-ink-700">{d.kind === 'document_front' ? 'Frente' : 'Verso'}</p>
                    <p className="mono-label truncate">
                      {d.available ? `apaga em ${dt(d.expires_at)}` : PURGE_LABEL[d.purge_reason ?? 'retention'] ?? 'descartada'}
                      {d.access_count ? ` · ${d.access_count} acesso${d.access_count > 1 ? 's' : ''}` : ''}
                    </p>
                  </div>
                  {d.available && (
                    <button type="button" onClick={() => void openDoc(d.id)} disabled={opening === d.id} className="cc-btn-ghost shrink-0 !px-2 !py-1 !text-xs">
                      {opening === d.id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <ExternalLink size={12} strokeWidth={1.5} />}
                      Abrir
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <p className="cc-label">Assinatura</p>
          {pre.signature ? (
            <>
              {pre.signature.svg_path && (
                <div className="rounded-[14px] border border-bone-200 bg-bone-50 px-3 py-2">
                  <SignatureView path={pre.signature.svg_path} className="max-h-24" />
                </div>
              )}
              <p className="mono-label">
                {pre.signature.signer_name} · {dt(pre.signature.signed_at)}
                {pre.signature.ip ? ` · IP ${pre.signature.ip}` : ''}
              </p>
              <p className="mono-label truncate" title={pre.signature.signature_sha256 ?? undefined}>
                termos {pre.signature.terms_version} · hash {(pre.signature.signature_sha256 ?? '').slice(0, 16)}
              </p>
            </>
          ) : (
            <p className="mono-label">não assinado</p>
          )}
        </div>
      </div>

      {(pre.companions?.length ?? 0) > 0 && (
        <div className="space-y-1.5">
          <p className="cc-label">Acompanhantes</p>
          <ul className="flex flex-wrap gap-1.5">
            {pre.companions.map((c, i) => (
              <li key={i} className="rounded-full border border-bone-200 px-2.5 py-1 text-[12px] text-ink-600">
                {c.full_name}
                {c.is_minor ? ' · menor' : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-1.5">
        <p className="cc-label">Pagamento</p>
        <p className="text-[13px] text-ink-600">
          Saldo · {PAY_LABEL[pre.payment_status] ?? pre.payment_status} · Caução · {PAY_LABEL[pre.deposit_status] ?? pre.deposit_status}
        </p>
        {ev.payments.map((p) => (
          <p key={p.id} className="mono-label">
            {p.kind === 'deposit' ? 'caução' : 'saldo'} · {formatBRL(p.amount)} · {p.method} · {p.status}
          </p>
        ))}
      </div>

      <p className="mono-label inline-flex items-center gap-1.5">
        <ShieldCheck size={12} strokeWidth={1.5} />
        {pre.confirmation_sent_at ? `confirmação enviada por ${pre.confirmation_channel} · ${dt(pre.confirmation_sent_at)}` : 'confirmação ao hóspede não enviada'}
      </p>
    </div>
  )
}
