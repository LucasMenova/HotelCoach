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
import { ArrowLeft, Shield, Save, Eye, EyeOff, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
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
    if (score <= 1) return { label: tt('security.weak', 'Fraca'), tone: 'clay-700', bars: 1 }
    if (score <= 3) return { label: tt('security.medium', 'Média'), tone: 'clay-500', bars: 2 }
    return { label: tt('security.strong', 'Forte'), tone: 'sage-700', bars: 3 }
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('security.title', 'Segurança')} />
      <div className="mx-auto max-w-2xl px-6 md:px-10 py-8 md:py-10 space-y-5 animate-fade-in">
        <Link
          href="/settings"
          className="inline-flex items-center gap-2 text-sm text-ink-500 hover:text-ink-700 transition-colors"
        >
          <ArrowLeft size={14} strokeWidth={1.5} />
          {tt('common.back', 'Voltar')}
        </Link>

        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
            {tt('security.title', 'Segurança')}
          </h1>
          <p className="text-sm text-ink-500 mt-1">
            {tt('security.subtitle', 'Atualize sua senha. Mínimo de 8 caracteres.')}
          </p>
        </div>

        <div className="card-luxury p-5 space-y-4">
          <div className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium">
            <Shield size={14} strokeWidth={1.5} />
            {tt('security.changePassword', 'Trocar senha')}
          </div>

          <label className="block">
            <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">
              {tt('security.newPassword', 'Nova senha')}
            </span>
            <div className="relative">
              <input
                type={show ? 'text' : 'password'}
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder="••••••••"
                className={cn(
                  'w-full px-3 py-2 pr-10 text-sm rounded-lg bg-bone-50 border outline-none transition-colors',
                  tooShort ? 'border-clay-300' : 'border-bone-200 focus:border-sage-300 focus:bg-white',
                )}
              />
              <button
                type="button"
                onClick={() => setShow(s => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-ink-400 hover:text-ink-700"
                aria-label={show ? 'Esconder' : 'Mostrar'}
              >
                {show ? <EyeOff size={14} strokeWidth={1.5} /> : <Eye size={14} strokeWidth={1.5} />}
              </button>
            </div>

            {strength && (
              <div className="flex items-center gap-2 mt-2">
                <div className="flex gap-1 flex-1">
                  {[1, 2, 3].map(i => (
                    <div
                      key={i}
                      className={cn(
                        'flex-1 h-1 rounded-full transition-all duration-300',
                        i <= strength.bars
                          ? `bg-${strength.tone}`
                          : 'bg-bone-200',
                      )}
                      style={{
                        backgroundColor:
                          i > strength.bars ? undefined :
                          strength.tone === 'sage-700' ? '#1F5C5E' :
                          strength.tone === 'clay-500' ? '#B47550' :
                          '#A14B33',
                      }}
                    />
                  ))}
                </div>
                <span className={cn(
                  'text-[10px] tabular-nums font-medium',
                  strength.tone === 'sage-700' ? 'text-sage-700' :
                  strength.tone === 'clay-500' ? 'text-clay-700' : 'text-clay-700',
                )}>
                  {strength.label}
                </span>
              </div>
            )}
            {tooShort && (
              <span className="block text-[11px] text-clay-700 mt-1.5 inline-flex items-center gap-1">
                <AlertCircle size={11} strokeWidth={1.5} />
                {tt('security.tooShort', `Mínimo ${MIN_LEN} caracteres.`)}
              </span>
            )}
          </label>

          <label className="block">
            <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">
              {tt('security.confirmPassword', 'Confirmar nova senha')}
            </span>
            <input
              type={show ? 'text' : 'password'}
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              placeholder="••••••••"
              className={cn(
                'w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border outline-none transition-colors',
                noMatch ? 'border-clay-300' : 'border-bone-200 focus:border-sage-300 focus:bg-white',
              )}
            />
            {noMatch && (
              <span className="block text-[11px] text-clay-700 mt-1.5 inline-flex items-center gap-1">
                <AlertCircle size={11} strokeWidth={1.5} />
                {tt('security.noMatch', 'As senhas não batem.')}
              </span>
            )}
          </label>
        </div>

        <div className="flex justify-end gap-2">
          <button
            onClick={() => router.push('/settings')}
            disabled={busy}
            className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 disabled:opacity-50 transition-colors"
          >
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={changePassword}
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50 transition-all tap-press"
          >
            <Save size={14} strokeWidth={1.5} />
            {busy ? tt('common.saving', 'Salvando…') : tt('security.savePassword', 'Salvar senha')}
          </button>
        </div>
      </div>
    </div>
  )
}
