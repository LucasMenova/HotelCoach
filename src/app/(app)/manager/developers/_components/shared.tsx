'use client'

/**
 * Peças compartilhadas do painel de desenvolvedores: copiar, bloco de
 * código, revelação única de segredo e erro de RPC traduzido.
 */
import { useState } from 'react'
import { Check, Copy, KeyRound, Loader2, ShieldAlert } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import type { RevealedSecret } from './types'

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = value
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return ok
    } catch {
      return false
    }
  }
}

export function CopyButton({ value, label, className }: { value: string; label?: string; className?: string }) {
  const { tt } = useTheme()
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(value)
        if (!ok) {
          toast.error(tt('dev.copyFailed', 'Não foi possível copiar.'))
          return
        }
        setDone(true)
        window.setTimeout(() => setDone(false), 1600)
      }}
      className={cn('cc-btn-ghost !py-1.5 !px-3 !text-xs', className)}
      aria-label={label ?? tt('dev.copy', 'Copiar')}
    >
      {done ? <Check size={13} strokeWidth={1.5} /> : <Copy size={13} strokeWidth={1.5} />}
      {done ? tt('dev.copied', 'Copiado') : (label ?? tt('dev.copy', 'Copiar'))}
    </button>
  )
}

export function CodeBlock({ code, className, copy = true, maxHeight = 'max-h-80' }: {
  code: string
  className?: string
  copy?: boolean
  maxHeight?: string
}) {
  return (
    <div className={cn('relative rounded-[14px] bg-ink-700 text-bone-100 dark:bg-ink-900', className)}>
      {copy ? (
        <div className="absolute right-2 top-2 z-10">
          <CopyButton value={code} className="!text-bone-200 hover:!text-bone-50 !bg-white/5" />
        </div>
      ) : null}
      <pre className={cn('overflow-auto p-4 pr-24 font-mono text-[12px] leading-relaxed whitespace-pre', maxHeight)}>
        {code}
      </pre>
    </div>
  )
}

export function JsonBlock({ value, maxHeight }: { value: unknown; maxHeight?: string }) {
  let text: string
  if (typeof value === 'string') {
    try {
      text = JSON.stringify(JSON.parse(value), null, 2)
    } catch {
      text = value
    }
  } else {
    text = JSON.stringify(value, null, 2)
  }
  return <CodeBlock code={text} maxHeight={maxHeight} />
}

export function SecretRevealModal({ secret, onClose }: { secret: RevealedSecret | null; onClose: () => void }) {
  const { tt } = useTheme()
  const [copied, setCopied] = useState(false)
  const close = () => {
    setCopied(false)
    onClose()
  }
  return (
    <Modal
      open={!!secret}
      onClose={close}
      title={secret?.title}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="mono-label">{copied ? tt('dev.secret.copiedMeta', 'copiada · guarde em local seguro') : tt('dev.secret.onceMeta', 'exibida uma única vez')}</span>
          <button type="button" onClick={close} className={copied ? 'cc-btn-primary' : 'cc-btn-secondary'}>
            {tt('dev.secret.done', 'Já guardei')}
          </button>
        </div>
      }
    >
      {secret ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 text-sm text-status-attention-text">
            <ShieldAlert size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <p>{secret.hint}</p>
          </div>
          <div className="glass-subtle rounded-[14px] p-4">
            <p className="kicker mb-2 flex items-center gap-2">
              <KeyRound size={13} strokeWidth={1.5} />
              {secret.kind === 'api_key' ? tt('dev.secret.keyLabel', 'Chave secreta') : tt('dev.secret.whLabel', 'Segredo de assinatura')}
            </p>
            <code className="block break-all font-mono text-[13px] text-ink-700 select-all">{secret.value}</code>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                className="cc-btn-secondary !py-2 !text-xs"
                onClick={async () => {
                  const ok = await copyText(secret.value)
                  if (ok) {
                    setCopied(true)
                    toast.success(tt('dev.copied', 'Copiado'))
                  } else {
                    toast.error(tt('dev.copyFailed', 'Não foi possível copiar.'))
                  }
                }}
              >
                {copied ? <Check size={13} strokeWidth={1.5} /> : <Copy size={13} strokeWidth={1.5} />}
                {copied ? tt('dev.copied', 'Copiado') : tt('dev.secret.copy', 'Copiar segredo')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

/** Mensagem de erro das RPCs de gestão (RAISE EXCEPTION '<código>'). */
export function useRpcErrorMessage() {
  const { tt } = useTheme()
  return (err: { code?: string; message?: string } | null | undefined): string => {
    const m = err?.message ?? ''
    if (err?.code === '42501' || m === 'forbidden') return tt('dev.err.forbidden', 'Só gerente ou proprietário gerencia a API.')
    if (m === 'https_required') return tt('dev.err.https', 'A URL precisa começar com https://.')
    if (m === 'private_host') return tt('dev.err.privateHost', 'Endereços internos não são aceitos.')
    if (m === 'credentials_in_url') return tt('dev.err.credentials', 'Tire usuário e senha da URL.')
    if (m === 'invalid_url') return tt('dev.err.url', 'URL inválida.')
    if (m === 'invalid_events') return tt('dev.err.events', 'Escolha ao menos um evento.')
    if (m === 'invalid_scopes') return tt('dev.err.scopes', 'Escolha ao menos um escopo.')
    if (m === 'invalid_name') return tt('dev.err.name', 'Dê um nome à chave.')
    if (m === 'too_many_keys') return tt('dev.err.tooManyKeys', 'Limite de 25 chaves ativas. Revogue uma antes.')
    if (m === 'too_many_endpoints') return tt('dev.err.tooManyEndpoints', 'Limite de 10 endpoints por hotel.')
    if (m === 'delivery_not_retryable') return tt('dev.err.notRetryable', 'Esta entrega está em envio agora.')
    return tt('dev.err.generic', 'Não foi possível salvar. Tente de novo em um momento.')
  }
}

export function Spinner() {
  return <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
}
