'use client'

/**
 * Webhooks recebidos · Technogym — segredo HMAC por hotel (migration 115).
 *
 * RPCs: webhook_inbound_secret_status(p_property_id) → [{ source, active,
 * created_at, rotated_at, last_used_at }]; webhook_inbound_secret_rotate(
 * p_property_id, p_source) → { secret, signature_header, timestamp_header }
 * (o valor volta UMA vez); webhook_inbound_secret_revoke(p_property_id,
 * p_source). Só owner/manager (as RPCs recusam com 42501).
 *
 * Contrato do webhook (supabase/functions/wellness/index.ts):
 *   POST {SUPABASE_URL}/functions/v1/wellness/webhooks/technogym
 *   x-technogym-timestamp: unix em segundos (tolerância ±300 s)
 *   x-technogym-signature: hex(HMAC-SHA256(segredo, `${timestamp}.${corpoBruto}`))
 *   corpo JSON com propertyId do hotel.
 */
import { useState } from 'react'
import { AlertTriangle, Copy, EyeOff, KeyRound, Loader2, RefreshCw, ShieldOff, Webhook } from 'lucide-react'
import toast from 'react-hot-toast'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

export type InboundSecretRow = {
  source: string
  active: boolean
  created_at: string
  rotated_at: string | null
  last_used_at: string | null
}

export type InboundSecretStatus =
  | { state: 'ok'; rows: InboundSecretRow[] }
  | { state: 'forbidden' }
  | { state: 'error' }

type ConfirmFn = (input: {
  title: string
  description?: React.ReactNode
  confirmLabel?: string
  variant?: 'default' | 'danger'
}) => Promise<boolean>

const SOURCE = 'technogym'
const DEFAULT_SIG_HEADER = 'x-technogym-signature'
const DEFAULT_TS_HEADER = 'x-technogym-timestamp'

export function webhookUrl(): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
  return `${base}/functions/v1/wellness/webhooks/technogym`
}

/** Carrega o status; 42501 (sem papel de owner/manager) → 'forbidden'. */
export async function fetchInboundSecretStatus(propertyId: string): Promise<InboundSecretStatus> {
  const { data, error } = await supabase.rpc('webhook_inbound_secret_status', { p_property_id: propertyId })
  if (error) return error.code === '42501' || /forbidden/i.test(error.message) ? { state: 'forbidden' } : { state: 'error' }
  return { state: 'ok', rows: Array.isArray(data) ? (data as InboundSecretRow[]) : [] }
}

const LOCALE: Record<string, string> = { 'pt-BR': 'pt-BR', en: 'en-US', es: 'es' }

export function InboundWebhookSecretCard({
  propertyId,
  status,
  onRefresh,
  confirm,
}: {
  propertyId: string
  status: InboundSecretStatus
  onRefresh: () => Promise<void>
  confirm: ConfirmFn
}) {
  const { tt, language } = useTheme()
  const [busy, setBusy] = useState<'rotate' | 'revoke' | null>(null)
  const [revealed, setRevealed] = useState<{ secret: string; sigHeader: string; tsHeader: string } | null>(null)

  if (status.state === 'forbidden') return null

  const row = status.state === 'ok' ? status.rows.find((r) => r.source === SOURCE) : undefined
  const active = !!row?.active
  const url = webhookUrl()

  const fmt = (iso: string | null | undefined) =>
    iso
      ? new Date(iso).toLocaleString(LOCALE[language] ?? 'pt-BR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : null

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(done)
    } catch {
      toast.error(tt('whSecret.copyFailed', 'Não foi possível copiar. Selecione e copie manualmente.'))
    }
  }

  const rpcError = (error: { code?: string; message?: string }, fallback: string) =>
    error.code === '42501' || /forbidden/i.test(error.message ?? '')
      ? tt('whSecret.forbidden', 'Só proprietário ou gerente pode alterar este segredo.')
      : fallback

  const rotate = async () => {
    if (active) {
      const ok = await confirm({
        title: tt('whSecret.rotateConfirmTitle', 'Gerar um novo segredo?'),
        description: tt(
          'whSecret.rotateConfirmDesc',
          'O segredo atual para de valer na hora. Atualize o painel da Technogym com o novo valor logo em seguida.',
        ),
        confirmLabel: tt('whSecret.rotateConfirm', 'Gerar novo segredo'),
      })
      if (!ok) return
    }
    setBusy('rotate')
    try {
      const { data, error } = await supabase.rpc('webhook_inbound_secret_rotate', { p_property_id: propertyId, p_source: SOURCE })
      const res = data as { ok?: boolean; secret?: string; signature_header?: string; timestamp_header?: string } | null
      if (error || !res?.secret) {
        toast.error(
          error
            ? rpcError(error, tt('whSecret.rotateFailed', 'Não foi possível gerar o segredo. Tente de novo em um momento.'))
            : tt('whSecret.rotateFailed', 'Não foi possível gerar o segredo. Tente de novo em um momento.'),
        )
        return
      }
      setRevealed({
        secret: res.secret,
        sigHeader: res.signature_header ?? DEFAULT_SIG_HEADER,
        tsHeader: res.timestamp_header ?? DEFAULT_TS_HEADER,
      })
      toast.success(tt('whSecret.rotated', 'Segredo gerado. Copie agora.'))
      await onRefresh()
    } finally {
      setBusy(null)
    }
  }

  const revoke = async () => {
    const ok = await confirm({
      title: tt('whSecret.revokeConfirmTitle', 'Revogar o segredo da Technogym?'),
      description: tt(
        'whSecret.revokeConfirmDesc',
        'O Mobius Hotel passa a recusar as sessões enviadas pelos equipamentos até um novo segredo ser gerado.',
      ),
      confirmLabel: tt('whSecret.revoke', 'Revogar'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy('revoke')
    try {
      const { error } = await supabase.rpc('webhook_inbound_secret_revoke', { p_property_id: propertyId, p_source: SOURCE })
      if (error) {
        toast.error(rpcError(error, tt('whSecret.revokeFailed', 'Não foi possível revogar. Tente de novo em um momento.')))
        return
      }
      setRevealed(null)
      toast.success(tt('whSecret.revoked', 'Segredo revogado.'))
      await onRefresh()
    } finally {
      setBusy(null)
    }
  }

  const statusLabel = active
    ? tt('whSecret.statusActive', 'Ativo')
    : row
      ? tt('whSecret.statusRevoked', 'Revogado')
      : tt('whSecret.statusNone', 'Sem segredo')

  return (
    <article className="card-luxury flex flex-col gap-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
          <Webhook size={18} strokeWidth={1.5} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg leading-tight text-ink-700">{tt('whSecret.title', 'Webhooks recebidos · Technogym')}</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-400">
            {tt(
              'whSecret.lead',
              'Sessões dos equipamentos chegam assinadas com HMAC-SHA256. Sem segredo ativo, o Mobius Hotel recusa as chamadas.',
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className={cn('h-2 w-2 rounded-full', active ? 'status-dot-green' : row ? 'status-dot-red' : 'bg-ink-200')} aria-hidden />
          <span className="text-ink-500">{statusLabel}</span>
        </div>
      </div>

      {status.state === 'error' ? (
        <p className="rounded-[12px] bg-status-alert-soft px-3 py-2 text-xs text-status-alert-text" role="alert">
          {tt('whSecret.loadFailed', 'Não foi possível carregar o status do segredo. Tente de novo em um momento.')}
          <span className="mono-label ml-2">{tt('whSecret.loadFailedCode', 'código · E-115 · webhook')}</span>
        </p>
      ) : (
        row && (
          <p className="mono-label">
            {fmt(row.created_at) && `${tt('whSecret.createdAt', 'criado em')} ${fmt(row.created_at)}`}
            {row.rotated_at && ` · ${tt('whSecret.rotatedAt', 'alterado em')} ${fmt(row.rotated_at)}`}
            {` · ${tt('whSecret.lastUsed', 'último uso')} ${fmt(row.last_used_at) ?? tt('whSecret.never', 'nunca')}`}
          </p>
        )
      )}

      {revealed && (
        <div className="liquid-edge glass-subtle space-y-3 rounded-[16px] p-4" role="status">
          <p className="flex items-start gap-2 text-sm text-ink-700">
            <AlertTriangle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-clay-500" />
            {tt('whSecret.onceWarning', 'Copie agora. Este segredo não será exibido de novo.')}
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-[12px] bg-bone-100 px-3 py-2 font-mono text-[12px] text-ink-700 dark:bg-bone-100/5">
              {revealed.secret}
            </code>
            <button
              type="button"
              onClick={() => copy(revealed.secret, tt('whSecret.secretCopied', 'Segredo copiado.'))}
              className="cc-btn-secondary shrink-0 !px-3 !py-1.5 !text-xs"
            >
              <Copy size={13} strokeWidth={1.5} />
              {tt('whSecret.copy', 'Copiar')}
            </button>
          </div>
          <button type="button" onClick={() => setRevealed(null)} className="cc-btn-ghost !px-2 !py-1 !text-xs">
            <EyeOff size={13} strokeWidth={1.5} />
            {tt('whSecret.hide', 'Já copiei, ocultar')}
          </button>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0">
          <p className="cc-label">{tt('whSecret.url', 'URL do webhook')}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-[12px] bg-bone-100 px-3 py-2 font-mono text-[11px] text-ink-600 dark:bg-bone-100/5">{url}</code>
            <button
              type="button"
              onClick={() => copy(url, tt('whSecret.urlCopied', 'URL copiada.'))}
              className="cc-btn-ghost shrink-0 !px-2 !py-1.5"
              aria-label={tt('whSecret.copyUrl', 'Copiar URL do webhook')}
            >
              <Copy size={13} strokeWidth={1.5} />
            </button>
          </div>
          <p className="mt-2 text-[12px] text-ink-400">
            {tt('whSecret.bodyHint', 'POST com JSON contendo propertyId')}{' '}
            <code className="font-mono text-[11px] text-ink-600">{propertyId}</code>
          </p>
        </div>
        <div className="min-w-0">
          <p className="cc-label">{tt('whSecret.headers', 'Cabeçalhos exigidos')}</p>
          <ul className="space-y-1.5 text-[12px] text-ink-500">
            <li>
              <code className="font-mono text-[11px] text-ink-700">{revealed?.tsHeader ?? DEFAULT_TS_HEADER}</code> ·{' '}
              {tt('whSecret.tsHint', 'unix em segundos, tolerância de 5 min')}
            </li>
            <li>
              <code className="font-mono text-[11px] text-ink-700">{revealed?.sigHeader ?? DEFAULT_SIG_HEADER}</code> ·{' '}
              <code className="font-mono text-[11px]">hex(HMAC-SHA256(secret, &quot;timestamp.body&quot;))</code>
            </li>
          </ul>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={rotate} disabled={busy !== null || status.state === 'error'} className="cc-btn-secondary !py-2 !text-xs">
          {busy === 'rotate' ? (
            <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
          ) : active ? (
            <RefreshCw size={13} strokeWidth={1.5} />
          ) : (
            <KeyRound size={13} strokeWidth={1.5} />
          )}
          {active ? tt('whSecret.rotate', 'Gerar novo segredo') : tt('whSecret.generate', 'Gerar segredo')}
        </button>
        {active && (
          <button type="button" onClick={revoke} disabled={busy !== null} className="cc-btn-ghost !py-2 !text-xs">
            {busy === 'revoke' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <ShieldOff size={13} strokeWidth={1.5} />}
            {tt('whSecret.revoke', 'Revogar')}
          </button>
        )}
      </div>
    </article>
  )
}
