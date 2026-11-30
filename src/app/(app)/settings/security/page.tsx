'use client'

/**
 * /settings/security · troca de senha real via Supabase Auth.
 *
 * Substitui o toast.success() fake em /settings.
 * auth.updateUser({password}) é a API oficial do Supabase.
 */

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, KeyRound, Save, Eye, EyeOff, AlertCircle, Check, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

const MIN_LEN = 8

export default function SecuritySettingsPage() {
  const { tt } = useTheme()
  const router = useRouter()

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
            {tt('security.subtitle', 'Atualize sua senha. Mínimo de 8 caracteres.')}
          </p>
        </Reveal>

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
