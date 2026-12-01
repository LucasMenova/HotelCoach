'use client'

/**
 * /privacy/request/verify?token=… — o titular confirma o pedido LGPD pelo
 * link recebido por e-mail. RPC anônima privacy_public_request_verify
 * (migration 112): token de uso único, válido por 72 horas.
 */

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { Reveal } from '@/components/fx/Motion'
import { SmartLoader } from '@/components/loading/SmartLoader'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { REQUEST_TYPE_LABEL, fmtDate, type PrivacyRequestType } from '@/lib/crm/labels'

type Result = { ok: boolean; error?: 'invalid' | 'expired' | 'already_verified'; protocol?: string; request_type?: PrivacyRequestType; due_at?: string; hotel_name?: string }

function Verify() {
  const { tt } = useTheme()
  const token = useSearchParams().get('token') ?? ''
  const [result, setResult] = useState<Result | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!token) {
      setResult({ ok: false, error: 'invalid' })
      return
    }
    supabase.rpc('privacy_public_request_verify', { p_token: token }).then(({ data, error }) => {
      if (!cancelled) setResult(error || !data ? { ok: false, error: 'invalid' } : (data as Result))
    })
    return () => { cancelled = true }
  }, [token])

  const icon = !result ? <Loader2 size={22} strokeWidth={1.5} className="animate-spin" />
    : result.ok ? <CheckCircle2 size={22} strokeWidth={1.5} />
      : result.error === 'expired' ? <Clock size={22} strokeWidth={1.5} /> : <XCircle size={22} strokeWidth={1.5} />

  const title = !result ? tt('privacyVerify.checking', 'Confirmando…')
    : result.ok ? tt('privacyVerify.ok', 'Pedido confirmado.')
      : result.error === 'expired' ? tt('privacyVerify.expired', 'Link vencido.')
        : tt('privacyVerify.invalid', 'Link inválido ou já usado.')

  const text = !result ? ''
    : result.ok ? `${tt('privacyVerify.okText', 'Respondemos até')} ${fmtDate(result.due_at)}. ${tt('privacyVerify.okText2', 'Guarde o protocolo.')}`
      : result.error === 'expired' ? tt('privacyVerify.expiredText', 'O link vale 72 horas. Faça um novo pedido ou fale com a recepção.')
        : tt('privacyVerify.invalidText', 'Se você já confirmou, o pedido segue na fila do hotel.')

  return (
    <div className="min-h-screen bg-bone-50 dark:bg-ink-700 flex flex-col items-center justify-center px-5 py-12">
      <Logo variant="primary" theme="ink" size={30} />
      <Reveal className="w-full max-w-md mt-10">
        <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center space-y-5">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full glass-subtle text-sage-500">{icon}</span>
          <h1 className="font-display text-[30px] leading-tight text-ink-700">{title}</h1>
          {text ? <p className="text-sm text-ink-500 leading-relaxed">{text}</p> : null}
          {result?.protocol ? (
            <div className="glass-subtle rounded-[14px] px-4 py-3">
              <p className="mono-label">{tt('privacyForm.protocol', 'Protocolo')}</p>
              <p className="font-mono text-lg text-ink-700 mt-1">{result.protocol}</p>
              {result.request_type ? <p className="mono-label mt-2">{REQUEST_TYPE_LABEL[result.request_type]}{result.hotel_name ? ` · ${result.hotel_name}` : ''}</p> : null}
            </div>
          ) : null}
          <Link href="/privacy" className="text-xs text-ink-400 hover:text-clay-500">{tt('privacyForm.policy', 'Política de privacidade')}</Link>
        </div>
      </Reveal>
    </div>
  )
}

export default function PrivacyVerifyPage() {
  return (
    <Suspense fallback={<SmartLoader />}>
      <Verify />
    </Suspense>
  )
}
