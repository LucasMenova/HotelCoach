'use client'

/**
 * Verificação em duas etapas (TOTP) — Settings › Segurança.
 *
 * Fluxos:
 *   · Ativar: nome do aparelho → QR + chave manual → código de 6 dígitos
 *     (challengeAndVerify eleva a sessão a AAL2) → 10 códigos de recuperação.
 *   · Adicionar outro autenticador (backup recomendado pelo Supabase).
 *   · Remover: reconfirmação com código do app; bloqueado no último fator
 *     quando a política do hotel exige MFA para o papel.
 *   · Gerar novos códigos de recuperação (pede o código se a sessão for AAL1).
 * Fatores "unverified" largados por um cadastro interrompido são limpos.
 */
import { useCallback, useState } from 'react'
import {
  AlertCircle, Check, Copy, KeyRound, Loader2, Plus, QrCode, RefreshCw, ShieldCheck, ShieldOff, Smartphone, Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { cn } from '@/lib/utils'
import { MfaChallenge } from './MfaChallenge'
import { RecoveryCodesPanel } from './RecoveryCodesPanel'
import { TotpCodeInput } from './TotpCodeInput'
import {
  currentAal, fetchMfaStatus, formatDateBR, formatDateTimeBR, formatSecret, listTotpFactors, logMfaEvent,
  mfaErrorMessage, verifyTotp, type MfaStatus, type TotpFactor,
} from './mfa'

type Enrollment =
  | { step: 'name' }
  | { step: 'scan'; factorId: string; qr: string; secret: string; uri: string }
  | { step: 'codes'; codes: string[] }

type StepUp = { reason: 'remove'; factor: TotpFactor } | { reason: 'codes' }

export function MfaSettingsCard({ onChange, highlight }: { onChange?: (s: MfaStatus | null) => void; highlight?: boolean }) {
  const { currentUser } = useAuth()
  const [loading, setLoading] = useState(true)
  const [factors, setFactors] = useState<TotpFactor[]>([])
  const [status, setStatus] = useState<MfaStatus | null>(null)
  const [enroll, setEnroll] = useState<Enrollment | null>(null)
  const [deviceName, setDeviceName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; code: string } | null>(null)
  const [stepUp, setStepUp] = useState<StepUp | null>(null)
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null)
  const [secretCopied, setSecretCopied] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { verified, all } = await listTotpFactors()
      // Cadastro interrompido deixa fator "unverified": remove em silêncio.
      const stale = all.filter((f) => f.status === 'unverified')
      for (const f of stale) {
        await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => null)
      }
      setFactors(verified)
      const st = await fetchMfaStatus()
      setStatus(st)
      onChange?.(st)
    } finally {
      setLoading(false)
    }
  }, [onChange])

  usePageBootstrap(load, setLoading)

  const firstName = currentUser?.name?.split(' ')[0] ?? ''
  const enrolled = factors.length > 0
  const policyBlocksLast = !!status?.required && factors.length <= 1

  const startEnroll = () => {
    setError(null)
    setCode('')
    setDeviceName(factors.length === 0 ? `Celular${firstName ? ` de ${firstName}` : ''}` : 'Aparelho reserva')
    setEnroll({ step: 'name' })
  }

  const cancelEnroll = async () => {
    if (enroll?.step === 'scan') {
      await supabase.auth.mfa.unenroll({ factorId: enroll.factorId }).catch(() => null)
    }
    setEnroll(null)
    setError(null)
    setCode('')
  }

  const createFactor = async () => {
    const base = deviceName.trim().slice(0, 40) || 'Autenticador'
    setBusy(true)
    setError(null)
    // friendly_name precisa ser único por usuário.
    const taken = factors.some((f) => (f.friendly_name || '').toLowerCase() === base.toLowerCase())
    const friendlyName = taken ? `${base} · ${new Date().toLocaleDateString('pt-BR')}` : base
    const { data, error: err } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName, issuer: 'Mobius Hotel' })
    setBusy(false)
    if (err || !data || data.type !== 'totp') {
      setError(mfaErrorMessage(err ?? 'enroll_failed'))
      return
    }
    setEnroll({ step: 'scan', factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri })
  }

  const generateCodes = useCallback(async (): Promise<string[] | null> => {
    const { data, error: err } = await supabase.rpc('auth_mfa_recovery_generate')
    const res = data as { ok: boolean; error?: string; codes?: string[] } | null
    if (err || !res?.ok || !res.codes) {
      toast.error(mfaErrorMessage(res?.error ?? err?.message ?? 'codes_failed').message)
      return null
    }
    return res.codes
  }, [])

  const confirmFactor = async (value?: string) => {
    if (enroll?.step !== 'scan') return
    const c = (value ?? code).replace(/\D/g, '')
    if (c.length !== 6 || busy) return
    setBusy(true)
    setError(null)
    const { error: err } = await verifyTotp(enroll.factorId, c)
    if (err) {
      setBusy(false)
      setCode('')
      setError(mfaErrorMessage(err))
      return
    }
    void logMfaEvent('enrolled', enroll.factorId)
    const codes = await generateCodes()
    setBusy(false)
    if (codes) {
      setEnroll({ step: 'codes', codes })
    } else {
      setEnroll(null)
      toast.success('Verificação em duas etapas ativa.')
      void load()
    }
  }

  const finishEnroll = () => {
    setEnroll(null)
    setCode('')
    toast.success('Verificação em duas etapas ativa.')
    void load()
  }

  const removeFactor = async (factor: TotpFactor) => {
    setBusy(true)
    const { error: err } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
    if (err) {
      setBusy(false)
      toast.error(mfaErrorMessage(err).message)
      return
    }
    void logMfaEvent('unenrolled', factor.id)
    // Sessão volta a refletir os fatores restantes (AAL1 se não sobrar nenhum).
    await supabase.auth.refreshSession().catch(() => null)
    setBusy(false)
    toast.success(`${factor.friendly_name || 'Autenticador'} removido.`)
    void load()
  }

  const requestNewCodes = async () => {
    const { current } = await currentAal()
    if (current !== 'aal2') {
      setStepUp({ reason: 'codes' })
      return
    }
    const codes = await generateCodes()
    if (codes) setFreshCodes(codes)
  }

  const onStepUpVerified = async () => {
    const s = stepUp
    setStepUp(null)
    if (!s) return
    if (s.reason === 'remove') {
      await removeFactor(s.factor)
    } else {
      const codes = await generateCodes()
      if (codes) setFreshCodes(codes)
    }
  }

  const copySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret)
      setSecretCopied(true)
      setTimeout(() => setSecretCopied(false), 1800)
    } catch {
      toast.error('Não foi possível copiar.')
    }
  }

  return (
    <section
      className={cn('glass-strong rounded-[24px] p-5 md:p-6 space-y-5', highlight && 'liquid-edge')}
      aria-labelledby="mfa-title"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border',
              enrolled ? 'border-sage-500/20 bg-sage-500/10 text-sage-600' : 'border-bone-300 bg-ink-700/[0.03] text-ink-400',
            )}
          >
            {enrolled ? <ShieldCheck size={18} strokeWidth={1.5} /> : <ShieldOff size={18} strokeWidth={1.5} />}
          </span>
          <div>
            <p id="mfa-title" className="font-display text-[20px] leading-tight text-ink-700">
              Verificação em duas etapas
            </p>
            <p className="mono-label mt-0.5">
              {loading ? 'carregando…' : enrolled ? `ativa · ${factors.length} ${factors.length === 1 ? 'autenticador' : 'autenticadores'}` : 'inativa'}
            </p>
          </div>
        </div>
        {!loading && !enroll && (
          <span className={enrolled ? 'cc-badge-passive' : status?.required ? 'cc-badge-attention' : 'cc-badge-meta'}>
            {enrolled ? 'Ativa' : status?.required ? 'Obrigatória' : 'Opcional'}
          </span>
        )}
      </div>

      {loading ? (
        <div className="space-y-2" role="status">
          <div className="h-3 w-2/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
          <div className="h-10 w-full rounded-[14px] bg-ink-700/5 skeleton-shimmer" />
        </div>
      ) : enroll ? (
        <div className="space-y-5">
          {enroll.step === 'name' && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                void createFactor()
              }}
            >
              <p className="text-sm text-ink-500">
                Use Google Authenticator, Microsoft Authenticator, 1Password ou outro app de códigos. Dê um nome ao aparelho
                para reconhecê-lo depois.
              </p>
              <div>
                <label htmlFor="mfa-device" className="cc-label">
                  Nome do aparelho
                </label>
                <input
                  id="mfa-device"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  maxLength={40}
                  autoFocus
                  className="input text-base sm:text-sm"
                />
              </div>
              {error && <ErrorBox error={error} />}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => void cancelEnroll()} disabled={busy} className="cc-btn-ghost">
                  Cancelar
                </button>
                <button type="submit" disabled={busy || !deviceName.trim()} className="cc-btn-primary">
                  {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <QrCode size={14} strokeWidth={1.5} />}
                  Gerar QR Code
                </button>
              </div>
            </form>
          )}

          {enroll.step === 'scan' && (
            <div className="space-y-5">
              <ol className="space-y-1 text-sm text-ink-500">
                <li>
                  <span className="mono-label mr-2">01</span>Abra o app e escaneie o QR Code.
                </li>
                <li>
                  <span className="mono-label mr-2">02</span>Digite o código de 6 dígitos que aparecer.
                </li>
              </ol>
              <div className="grid items-start gap-5 sm:grid-cols-[176px_1fr]">
                <div className="mx-auto h-44 w-44 rounded-[18px] bg-bone-50 p-2 shadow-[inset_0_0_0_1px_rgba(14,42,51,0.08)] sm:mx-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={enroll.qr} alt="QR Code para o app autenticador" className="h-full w-full object-contain" />
                </div>
                <div className="min-w-0 space-y-3">
                  <div className="space-y-1.5">
                    <p className="mono-label">Sem câmera? Digite a chave</p>
                    <div className="flex items-stretch gap-2">
                      <code className="min-w-0 flex-1 select-all break-all rounded-[14px] border border-bone-200 bg-bone-100 px-3 py-2.5 font-mono text-[13px] tracking-[0.06em] text-ink-700">
                        {formatSecret(enroll.secret)}
                      </code>
                      <button type="button" onClick={() => void copySecret(enroll.secret)} className="cc-btn-secondary shrink-0 !px-3 !py-2 !text-xs">
                        {secretCopied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
                        {secretCopied ? 'Copiada' : 'Copiar'}
                      </button>
                    </div>
                    <p className="mono-label">tipo · baseado em tempo · 6 dígitos · 30 s</p>
                  </div>
                  <a href={enroll.uri} className="cc-btn-ghost !px-0 !py-1 !text-xs sm:hidden">
                    <Smartphone size={13} strokeWidth={1.5} />
                    Abrir no app deste celular
                  </a>
                </div>
              </div>
              <div className="space-y-2">
                <p className="cc-label">Código do app</p>
                <TotpCodeInput
                  id="mfa-enroll-code"
                  value={code}
                  onChange={(v) => {
                    setCode(v)
                    if (error) setError(null)
                  }}
                  onComplete={(v) => void confirmFactor(v)}
                  disabled={busy}
                  invalid={!!error}
                  autoFocus
                />
              </div>
              {error && <ErrorBox error={error} />}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => void cancelEnroll()} disabled={busy} className="cc-btn-ghost">
                  Cancelar
                </button>
                <button type="button" onClick={() => void confirmFactor()} disabled={busy || code.length !== 6} className="cc-btn-primary">
                  {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <ShieldCheck size={14} strokeWidth={1.5} />}
                  {busy ? 'Verificando…' : 'Ativar'}
                </button>
              </div>
            </div>
          )}

          {enroll.step === 'codes' && <RecoveryCodesPanel codes={enroll.codes} onDone={finishEnroll} email={currentUser?.email} />}
        </div>
      ) : (
        <div className="space-y-5">
          {!enrolled ? (
            <>
              <p className="text-sm leading-relaxed text-ink-500">
                Além da senha, o acesso pede um código do seu celular. Protege o caixa, as aprovações e os dados dos hóspedes
                mesmo se a senha vazar.
              </p>
              {status?.required && (
                <div className="flex items-start gap-3 rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 text-sm text-status-attention-text">
                  <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                  <p>
                    Obrigatória para o seu papel em {status.requiring_properties.map((p) => p.property_name).filter(Boolean).join(', ') || 'seu hotel'}
                    {status.grace_until && !status.enforced ? ` a partir de ${formatDateBR(status.grace_until)}` : ''}.
                  </p>
                </div>
              )}
              <div className="flex justify-end">
                <button type="button" onClick={startEnroll} className="cc-btn-primary">
                  <ShieldCheck size={14} strokeWidth={1.5} />
                  Ativar verificação
                </button>
              </div>
            </>
          ) : (
            <>
              <ul className="divide-y divide-bone-200 rounded-[18px] border border-bone-200">
                {factors.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 px-4 py-3">
                    <Smartphone size={16} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-700">{f.friendly_name || 'Autenticador'}</p>
                      <p className="mono-label">
                        desde {formatDateBR(f.created_at)}
                        {f.last_challenged_at ? ` · último uso ${formatDateTimeBR(f.last_challenged_at)}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStepUp({ reason: 'remove', factor: f })}
                      disabled={busy || policyBlocksLast}
                      title={policyBlocksLast ? 'Seu papel exige verificação: adicione outro autenticador antes.' : undefined}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-ink-400 transition-colors duration-mh-fast hover:bg-status-alert-soft hover:text-status-alert-text disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ink-400"
                    >
                      <Trash2 size={13} strokeWidth={1.5} />
                      Remover
                    </button>
                  </li>
                ))}
              </ul>
              {policyBlocksLast && (
                <p className="mono-label">obrigatória para o seu papel · adicione outro autenticador antes de remover este</p>
              )}

              <div className="flex flex-col gap-3 rounded-[18px] border border-bone-200 bg-bone-100/60 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <KeyRound size={16} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                  <div>
                    <p className="text-sm font-medium text-ink-700">Códigos de recuperação</p>
                    <p className="mono-label">
                      {status?.recovery_codes_remaining ?? 0} de 10 disponíveis
                      {status?.recovery_codes_generated_at ? ` · gerados em ${formatDateBR(status.recovery_codes_generated_at)}` : ''}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={() => void requestNewCodes()} className="cc-btn-secondary !py-2 !text-xs">
                  <RefreshCw size={13} strokeWidth={1.5} />
                  Gerar novos
                </button>
              </div>
              {(status?.recovery_codes_remaining ?? 0) <= 2 && (
                <p className="text-[12px] text-status-attention-text">
                  {status?.recovery_codes_remaining ? 'Poucos códigos restantes.' : 'Sem códigos de recuperação.'} Gere novos e guarde em
                  lugar seguro.
                </p>
              )}

              <div className="flex justify-end">
                <button type="button" onClick={startEnroll} className="cc-btn-ghost !text-xs">
                  <Plus size={14} strokeWidth={1.5} />
                  Adicionar outro autenticador
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <Modal
        open={!!stepUp}
        onClose={() => setStepUp(null)}
        title={stepUp?.reason === 'remove' ? `Remover ${stepUp.factor.friendly_name || 'autenticador'}?` : 'Gerar novos códigos'}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-500">
            {stepUp?.reason === 'remove'
              ? factors.length <= 1
                ? 'Sem autenticador, o acesso volta a pedir só a senha. Confirme com o código atual do app.'
                : 'O aparelho deixa de gerar códigos válidos. Confirme com o código atual do app.'
              : 'Os códigos antigos deixam de valer. Confirme com o código atual do app.'}
          </p>
          {stepUp && (
            <MfaChallenge
              compact
              onVerified={() => void onStepUpVerified()}
              onCancel={() => setStepUp(null)}
              submitLabel={stepUp.reason === 'remove' ? 'Remover' : 'Gerar códigos'}
            />
          )}
        </div>
      </Modal>

      <Modal open={!!freshCodes} onClose={() => undefined} title="Códigos de recuperação" size="md">
        {freshCodes && (
          <RecoveryCodesPanel
            codes={freshCodes}
            email={currentUser?.email}
            onDone={() => {
              setFreshCodes(null)
              void load()
            }}
          />
        )}
      </Modal>
    </section>
  )
}

function ErrorBox({ error }: { error: { message: string; code: string } }) {
  return (
    <div role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in">
      {error.message}
      <span className="mono-label mt-1 block !text-status-alert-text/80">código · {error.code}</span>
    </div>
  )
}
