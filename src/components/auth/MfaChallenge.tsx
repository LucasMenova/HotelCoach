'use client'

/**
 * MfaChallenge — passo do código TOTP (e do código de recuperação).
 *
 * Usado no /login depois da senha (sessão AAL1 com fator verificado) e em
 * Settings › Segurança como reconfirmação antes de remover fator ou gerar
 * códigos. Ao verificar, a sessão sobe para AAL2 e onVerified é chamado.
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, KeyRound, Loader2, ShieldCheck, Smartphone } from 'lucide-react'
import { cn } from '@/lib/utils'
import { TotpCodeInput } from './TotpCodeInput'
import { listTotpFactors, logMfaEvent, mfaErrorMessage, verifyTotp, type TotpFactor } from './mfa'

type Props = {
  onVerified: () => void
  /** Sem código no app: entra com código de recuperação (só no /login). */
  allowRecovery?: boolean
  onRecovered?: (remaining: number) => void
  onCancel?: () => void
  cancelLabel?: string
  compact?: boolean
  submitLabel?: string
}

export function MfaChallenge({ onVerified, allowRecovery, onRecovered, onCancel, cancelLabel = 'Cancelar', compact, submitLabel = 'Confirmar' }: Props) {
  const [factors, setFactors] = useState<TotpFactor[] | null>(null)
  const [factorId, setFactorId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp')
  const [recovery, setRecovery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; code: string } | null>(null)

  useEffect(() => {
    let alive = true
    listTotpFactors().then(({ verified }) => {
      if (!alive) return
      setFactors(verified)
      setFactorId(verified[0]?.id ?? null)
    })
    return () => {
      alive = false
    }
  }, [])

  const submitTotp = useCallback(
    async (value?: string) => {
      const c = (value ?? code).replace(/\D/g, '')
      if (!factorId || c.length !== 6 || busy) return
      setBusy(true)
      setError(null)
      const { error: err } = await verifyTotp(factorId, c)
      if (err) {
        setBusy(false)
        setCode('')
        setError(mfaErrorMessage(err))
        void logMfaEvent('challenge_failed', factorId)
        return
      }
      void logMfaEvent('verified', factorId)
      setBusy(false)
      onVerified()
    },
    [code, factorId, busy, onVerified],
  )

  const submitRecovery = async () => {
    const clean = recovery.trim()
    if (clean.replace(/[^A-Za-z0-9]/g, '').length < 10 || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/mfa/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: clean }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; remaining?: number; attempts_left?: number }
      if (!res.ok || !json.ok) {
        const base = mfaErrorMessage(json.error ?? 'invalid_code')
        const left = typeof json.attempts_left === 'number' && json.error === 'invalid_code' ? ` Restam ${json.attempts_left} tentativas.` : ''
        setError({ message: json.error === 'invalid_code' ? `Código de recuperação inválido ou já usado.${left}` : base.message, code: base.code })
        setBusy(false)
        return
      }
      setBusy(false)
      onRecovered?.(json.remaining ?? 0)
    } catch {
      setError({ message: 'Sem conexão. Tente de novo em um momento.', code: 'NET-0' })
      setBusy(false)
    }
  }

  if (factors === null) {
    return (
      <div role="status" className="flex items-center gap-2 py-6 text-sm text-ink-400">
        <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
        Carregando autenticador…
      </div>
    )
  }

  if (factors.length === 0) {
    return (
      <div className="space-y-3 text-sm text-ink-400">
        <p>Nenhum autenticador ativo nesta conta.</p>
        {onCancel && (
          <button type="button" onClick={onCancel} className="cc-btn-ghost">
            {cancelLabel}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className={cn('space-y-5', compact && 'space-y-4')}>
      {mode === 'totp' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submitTotp()
          }}
          className="space-y-4"
          noValidate
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">
              <Smartphone size={18} strokeWidth={1.5} />
            </span>
            <p className="text-sm leading-relaxed text-ink-500">
              Abra o app autenticador e digite o código de 6 dígitos{factors.length > 1 ? ' do aparelho escolhido' : ''}.
            </p>
          </div>

          {factors.length > 1 && (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Autenticador">
              {factors.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="radio"
                  aria-checked={f.id === factorId}
                  onClick={() => setFactorId(f.id)}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-xs transition-colors duration-mh-fast',
                    f.id === factorId ? 'border-sage-500/40 bg-sage-500/10 text-ink-700' : 'border-bone-300 text-ink-400 hover:text-ink-700',
                  )}
                >
                  {f.friendly_name || 'Autenticador'}
                </button>
              ))}
            </div>
          )}

          <TotpCodeInput value={code} onChange={(v) => { setCode(v); if (error) setError(null) }} onComplete={(v) => void submitTotp(v)} disabled={busy} autoFocus invalid={!!error} />

          {error && (
            <div role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in">
              {error.message}
              <span className="mono-label mt-1 block !text-status-alert-text/80">código · {error.code}</span>
            </div>
          )}

          <div className={cn('flex gap-2', onCancel ? 'flex-col-reverse sm:flex-row sm:justify-end' : 'flex-col')}>
            {onCancel && (
              <button type="button" onClick={onCancel} disabled={busy} className="cc-btn-ghost">
                {cancelLabel}
              </button>
            )}
            <button type="submit" disabled={busy || code.length !== 6} className={cn('cc-btn-primary', !onCancel && 'w-full !py-3.5 !text-[15px]')}>
              {busy ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <ShieldCheck size={16} strokeWidth={1.5} />}
              {busy ? 'Verificando…' : submitLabel}
            </button>
          </div>

          {allowRecovery && (
            <button
              type="button"
              onClick={() => {
                setMode('recovery')
                setError(null)
              }}
              className="w-full text-center text-xs text-ink-400 transition-colors hover:text-clay-500"
            >
              Sem acesso ao app? Use um código de recuperação
            </button>
          )}
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submitRecovery()
          }}
          className="space-y-4"
          noValidate
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-clay-400/10 text-clay-500">
              <KeyRound size={18} strokeWidth={1.5} />
            </span>
            <p className="text-sm leading-relaxed text-ink-500">
              Digite um dos códigos que você guardou ao ativar a verificação. Cada código vale uma vez. Depois de entrar,
              cadastre o autenticador de novo.
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="mfa-recovery" className="cc-label">
              Código de recuperação
            </label>
            <input
              id="mfa-recovery"
              value={recovery}
              onChange={(e) => setRecovery(e.target.value.toUpperCase().slice(0, 14))}
              placeholder="ABCDE-FGH23"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              autoFocus
              disabled={busy}
              className="input font-mono text-base tracking-[0.12em] sm:text-sm"
            />
          </div>
          {error && (
            <div role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in">
              {error.message}
              <span className="mono-label mt-1 block !text-status-alert-text/80">código · {error.code}</span>
            </div>
          )}
          <button type="submit" disabled={busy || recovery.replace(/[^A-Za-z0-9]/g, '').length < 10} className="cc-btn-primary w-full !py-3.5 !text-[15px]">
            {busy ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <ArrowRight size={16} strokeWidth={1.5} />}
            {busy ? 'Conferindo…' : 'Entrar com código'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('totp')
              setError(null)
            }}
            className="w-full text-center text-xs text-ink-400 transition-colors hover:text-clay-500"
          >
            Voltar ao código do app
          </button>
        </form>
      )}
    </div>
  )
}
