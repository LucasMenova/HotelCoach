'use client'

/**
 * /settings/security · senha + verificação em duas etapas (TOTP).
 *
 * · Senha: auth.updateUser({password}) (API oficial do Supabase).
 * · MFA: cadastro com QR/chave manual, códigos de recuperação, remoção com
 *   reconfirmação (MfaSettingsCard) e política por papel do hotel
 *   (MfaPolicyCard).
 * · ?mfa=required&next=… — o middleware traz aqui quem precisa cadastrar
 *   pela política; depois de ativar, "Continuar" leva ao destino.
 * · ?recovered=1 — entrou com código de recuperação: cadastrar de novo.
 */

import { Suspense, useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowRight, KeyRound, Save, Eye, EyeOff, AlertCircle, Check, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { MfaSettingsCard } from '@/components/auth/MfaSettingsCard'
import { MfaPolicyCard } from '@/components/auth/MfaPolicyCard'
import { formatDateBR, type MfaStatus } from '@/components/auth/mfa'

const MIN_LEN = 8

function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login')) return null
  return raw
}

export default function SecuritySettingsPage() {
  return (
    <Suspense fallback={null}>
      <SecuritySettings />
    </Suspense>
  )
}

function SecuritySettings() {
  const { tt } = useTheme()
  const router = useRouter()
  const searchParams = useSearchParams()
  const mfaRequired = searchParams.get('mfa') === 'required'
  const recovered = searchParams.get('recovered') === '1'
  const nextPath = safeNext(searchParams.get('next'))
  const [mfaStatus, setMfaStatus] = useState<MfaStatus | null>(null)
  const [policyKey, setPolicyKey] = useState(0)

  const lastFactorFlag = useRef<boolean | null>(null)

  // Recarrega a política (adoção da equipe) só quando o próprio fator muda.
  const onMfaChange = useCallback((st: MfaStatus | null) => {
    setMfaStatus(st)
    const flag = !!st?.has_verified_factor
    if (lastFactorFlag.current !== null && lastFactorFlag.current !== flag) setPolicyKey((k) => k + 1)
    lastFactorFlag.current = flag
  }, [])

  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)

  const tooShort = pw.length > 0 && pw.length < MIN_LEN
  const noMatch = pw2.length > 0 && pw !== pw2
  const matches = pw2.length > 0 && pw === pw2 && pw.length >= MIN_LEN
  const canSubmit = pw.length >= MIN_LEN && pw === pw2 && !busy

  // Avaliação de força minimalista (length + variety)
  const strength = (() => {
    if (pw.length === 0) return null
    let score = 0
    if (pw.length >= 8) score++
    if (pw.length >= 12) score++
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++
    if (/\d/.test(pw)) score++
    if (/[^A-Za-z0-9]/.test(pw)) score++
    if (score <= 1) return { label: tt('security.weak', 'Fraca'), bars: 1, bar: 'bg-alert-soft', text: 'text-status-alert' }
    if (score <= 3) return { label: tt('security.medium', 'Média'), bars: 2, bar: 'bg-status-attention', text: 'text-status-attention-text' }
    return { label: tt('security.strong', 'Forte'), bars: 3, bar: 'bg-sage-500', text: 'text-status-ready-text' }
  })()

  async function changePassword() {
    if (!canSubmit) return
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) {
      toast.error(error.message)
      return
    }
    toast.success(tt('security.changed', 'Senha atualizada. Use a nova no próximo login.'))
    setPw('')
    setPw2('')
  }

  return (
    <div>
      <Header title={tt('security.title', 'Segurança')} />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Link
          href="/settings"
          className="group inline-flex items-center gap-2 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast"
        >
          <ArrowLeft size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {tt('settings.title', 'Configurações')}
        </Link>

        <Reveal>
          <p className="kicker">{tt('settings.account', 'Conta')}</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[30px] md:text-[40px] mt-2">
            {tt('security.title', 'Segurança')}
          </h1>
          <p className="text-sm text-ink-400 mt-2">
            {tt('security.subtitleMfa', 'Senha e verificação em duas etapas.')}
          </p>
        </Reveal>

        {(mfaRequired || recovered) && !mfaStatus?.has_verified_factor && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-[18px] border border-status-attention-border bg-status-attention-soft px-4 py-3.5 text-sm text-status-attention-text"
          >
            <ShieldAlert size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">
                {recovered
                  ? tt('security.recoveredTitle', 'Você entrou com um código de recuperação.')
                  : tt('security.requiredTitle', 'Ative a verificação em duas etapas para continuar.')}
              </p>
              <p className="mt-0.5 opacity-90">
                {recovered
                  ? tt('security.recoveredBody', 'O autenticador antigo foi desligado. Cadastre o celular de novo.')
                  : `${tt('security.requiredBody', 'Exigência do hotel para o seu papel')}${
                      mfaStatus?.requiring_properties?.length
                        ? ` · ${mfaStatus.requiring_properties.map((p) => p.property_name).filter(Boolean).join(', ')}`
                        : ''
                    }.`}
              </p>
            </div>
          </div>
        )}

        {(mfaRequired || recovered) && mfaStatus?.has_verified_factor && (
          <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-sage-500/25 bg-sage-500/[0.08] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="inline-flex items-center gap-2 text-sm text-ink-700">
              <ShieldCheck size={18} strokeWidth={1.5} className="text-sage-600" />
              {tt('security.readyTitle', 'Verificação ativa. Tudo pronto.')}
            </p>
            <button type="button" onClick={() => router.replace(nextPath ?? '/')} className="cc-btn-primary !py-2">
              {tt('common.continue', 'Continuar')}
              <ArrowRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        )}

        {!mfaRequired && !recovered && mfaStatus?.required && !mfaStatus.has_verified_factor && mfaStatus.grace_until && !mfaStatus.enforced && (
          <p className="mono-label">
            {tt('security.graceNote', 'verificação obrigatória a partir de')} {formatDateBR(mfaStatus.grace_until)}
          </p>
        )}

        <MfaSettingsCard onChange={onMfaChange} highlight={mfaRequired || recovered} />

        <MfaPolicyCard refreshKey={policyKey} />

        <form
          className="glass-strong rounded-[24px] p-5 md:p-6 space-y-5"
          onSubmit={(e) => { e.preventDefault(); void changePassword() }}
        >
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20">
              <KeyRound size={18} strokeWidth={1.5} />
            </span>
            <p className="font-display text-[20px] text-ink-700">{tt('security.changePassword', 'Trocar senha')}</p>
          </div>

          <div>
            <label htmlFor="sec-new" className="cc-label">{tt('security.newPassword', 'Nova senha')}</label>
            <div className="relative">
              <input
                id="sec-new"
                type={show ? 'text' : 'password'}
                autoComplete="new-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder="••••••••"
                aria-invalid={tooShort || undefined}
                className={cn('input !pr-11', tooShort && '!border-alert-soft/60')}
              />
              <button
                type="button"
                onClick={() => setShow(s => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-ink-400 hover:text-ink-700 transition-colors z-10"
                aria-label={show ? tt('security.hide', 'Ocultar senha') : tt('security.show', 'Mostrar senha')}
              >
                {show ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
              </button>
            </div>

            {strength && (
              <div className="flex items-center gap-3 mt-2.5" aria-live="polite">
                <div className="flex gap-1.5 flex-1">
                  {[1, 2, 3].map(i => (
                    <div key={i} className="flex-1 h-1.5 rounded-full bg-ink-700/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full origin-left transition-transform duration-mh-base ease-mh',
                          strength.bar,
                          i <= strength.bars ? 'scale-x-100' : 'scale-x-0',
                        )}
                      />
                    </div>
                  ))}
                </div>
                <span className={cn('mono-label !text-[10px] font-medium', strength.text)}>
                  {strength.label}
                </span>
              </div>
            )}
            {tooShort && (
              <p className="text-[11px] text-status-alert mt-1.5 inline-flex items-center gap-1">
                <AlertCircle size={12} strokeWidth={1.5} />
                {tt('security.tooShort', `Mínimo ${MIN_LEN} caracteres.`)}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="sec-confirm" className="cc-label">{tt('security.confirmPassword', 'Confirmar nova senha')}</label>
            <div className="relative">
              <input
                id="sec-confirm"
                type={show ? 'text' : 'password'}
                autoComplete="new-password"
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
                placeholder="••••••••"
                aria-invalid={noMatch || undefined}
                className={cn('input !pr-11', noMatch && '!border-alert-soft/60')}
              />
              {matches && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-sage-500 text-bone-50 flex items-center justify-center animate-scale-in">
                  <Check size={12} strokeWidth={1.5} />
                </span>
              )}
            </div>
            {noMatch && (
              <p className="text-[11px] text-status-alert mt-1.5 inline-flex items-center gap-1">
                <AlertCircle size={12} strokeWidth={1.5} />
                {tt('security.noMatch', 'As senhas não batem.')}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => router.push('/settings')}
              disabled={busy}
              className="cc-btn-ghost"
            >
              {tt('common.cancel', 'Cancelar')}
            </button>
            <button type="submit" disabled={!canSubmit} className="cc-btn-primary">
              {busy
                ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                : <Save size={14} strokeWidth={1.5} />}
              {busy ? tt('common.saving', 'Salvando…') : tt('security.savePassword', 'Salvar senha')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
