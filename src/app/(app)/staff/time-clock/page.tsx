'use client'

/**
 * /staff/time-clock · ponto eletrônico do colaborador (REP-P).
 *
 * Marcação via RPC time_clock_punch (alterna entrada/saída, NSR e hash
 * SHA-256 encadeado). Mostra o comprovante exigido pela Portaria MTP
 * 671/2021 e o espelho do mês. Atalho: Ctrl+Enter marca o ponto.
 */
import { useCallback, useEffect, useState } from 'react'
import { Clock, LogIn, LogOut, Loader2, ShieldCheck, ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { TimeMirror, fmtMinutes } from '@/components/time-clock/TimeMirror'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Entry = { id: string; kind: 'clock_in' | 'clock_out'; at: string; nsr: number | null; source: string; hash: string | null }
type Status = {
  ok: boolean
  today: string
  timezone: string
  profile_id: string
  name: string
  last: Entry | null
  entries_today: Entry[]
  shift_today: { starts_at: string; ends_at: string; role: string | null } | null
}
type Receipt = {
  nsr: number
  at: string
  kind: 'clock_in' | 'clock_out'
  hash: string
  employer: string
  cnpj: string | null
  employee: string
  cpf: string | null
  timezone: string
}

const ERRORS: Record<string, string> = {
  too_soon: 'Marcação registrada há menos de um minuto.',
  no_profile: 'Seu usuário não tem perfil neste hotel.',
}

function hhmm(iso: string, tz?: string): string {
  return new Date(iso).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit', timeZone: tz })
}

export default function StaffTimeClockPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const month = (status?.today ?? new Date().toISOString().slice(0, 10)).slice(0, 7)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('time_clock_status', { p_property_id: propertyId })
      if (!error && data) setStatus(data as Status)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const punch = useCallback(async () => {
    if (!propertyId || busy) return
    setBusy(true)
    try {
      const coords = await new Promise<GeolocationCoordinates | null>(resolve => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
        navigator.geolocation.getCurrentPosition(p => resolve(p.coords), () => resolve(null), { timeout: 4000, maximumAge: 60000 })
      })
      const isMobile = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
      const { data, error } = await supabase.rpc('time_clock_punch', {
        p_property_id: propertyId,
        p_note: null,
        p_lat: coords ? Number(coords.latitude.toFixed(6)) : null,
        p_lng: coords ? Number(coords.longitude.toFixed(6)) : null,
        p_source: isMobile ? 'mobile' : 'web',
      })
      const r = data as { ok: boolean; error?: string; receipt?: Receipt } | null
      if (error || !r?.ok) {
        toast.error(ERRORS[r?.error ?? ''] ?? tt('tc.punchError', 'Não foi possível registrar. Tente de novo em um momento.'))
        return
      }
      setReceipt(r.receipt ?? null)
      toast.success(r.receipt?.kind === 'clock_in' ? tt('tc.inOk', 'Entrada registrada') : tt('tc.outOk', 'Saída registrada'))
      setRefreshKey(k => k + 1)
      await load()
    } finally {
      setBusy(false)
    }
  }, [propertyId, busy, load, tt])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void punch() }
      if (e.key === 'Escape') setReceipt(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [punch])

  const onDuty = status?.last?.kind === 'clock_in'
  const workedToday = (() => {
    const list = status?.entries_today ?? []
    let total = 0
    for (let i = 0; i < list.length; i++) {
      if (list[i].kind !== 'clock_in') continue
      const end = list[i + 1]?.kind === 'clock_out' ? new Date(list[i + 1].at).getTime() : Date.now()
      total += (end - new Date(list[i].at).getTime()) / 60000
    }
    return total
  })()

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('tc.title', 'Ponto')} />
      <div className="mx-auto max-w-2xl px-5 md:px-8 py-8 space-y-6">
        <Reveal>
          <Link href="/staff" className="mono-label inline-flex items-center gap-1 hover:text-ink-700">
            <ArrowLeft size={12} strokeWidth={1.5} /> {tt('staffDash.home', 'Início')}
          </Link>
          <h1 className="font-display text-[32px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
            {status?.name ? status.name.split(' ')[0] : tt('tc.title', 'Ponto')}
          </h1>
          <p className="mono-label mt-2">
            {status?.shift_today
              ? `${tt('tc.shift', 'Turno')} ${hhmm(status.shift_today.starts_at, status.timezone)}–${hhmm(status.shift_today.ends_at, status.timezone)}`
              : tt('tc.noShift', 'Sem turno na escala de hoje')}
            {' · '}{tt('tc.today', 'hoje')} {fmtMinutes(workedToday)}
          </p>
        </Reveal>

        <section className="card-luxury p-6 text-center space-y-4">
          <p className="kicker">{onDuty ? tt('tc.onDuty', 'Em serviço desde') : tt('tc.offDuty', 'Fora de serviço')}</p>
          {onDuty && status?.last && (
            <p className="font-display text-[44px] leading-none tabular-nums text-ink-700">{hhmm(status.last.at, status.timezone)}</p>
          )}
          <button
            type="button"
            onClick={punch}
            disabled={busy || loading || !status}
            className={cn(onDuty ? 'cc-btn-secondary' : 'cc-btn-primary', 'w-full !py-4 !text-base')}
          >
            {busy ? <Loader2 size={18} strokeWidth={1.5} className="animate-spin" />
              : onDuty ? <LogOut size={18} strokeWidth={1.5} /> : <LogIn size={18} strokeWidth={1.5} />}
            {onDuty ? tt('tc.clockOut', 'Registrar saída') : tt('tc.clockIn', 'Registrar entrada')}
          </button>
          <p className="mono-label">Ctrl+Enter</p>
        </section>

        {receipt && (
          <section className="card-luxury p-5 space-y-2" aria-live="polite">
            <p className="kicker inline-flex items-center gap-1.5"><ShieldCheck size={13} strokeWidth={1.5} />{tt('tc.receipt', 'Comprovante de registro de ponto')}</p>
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-[13px]">
              <dt className="text-ink-400">{tt('tc.employer', 'Empregador')}</dt><dd className="text-ink-700">{receipt.employer}{receipt.cnpj ? ` · ${receipt.cnpj}` : ''}</dd>
              <dt className="text-ink-400">{tt('tc.employee', 'Empregado')}</dt><dd className="text-ink-700">{receipt.employee}{receipt.cpf ? ` · CPF ${receipt.cpf}` : ''}</dd>
              <dt className="text-ink-400">{tt('tc.mark', 'Marcação')}</dt>
              <dd className="text-ink-700 font-mono">{new Date(receipt.at).toLocaleString(getBcpLocaleNow(), { timeZone: receipt.timezone })} · {receipt.kind === 'clock_in' ? tt('tc.in', 'entrada') : tt('tc.out', 'saída')}</dd>
              <dt className="text-ink-400">NSR</dt><dd className="font-mono text-ink-700">{String(receipt.nsr).padStart(9, '0')}</dd>
              <dt className="text-ink-400">Hash</dt><dd className="font-mono text-[11px] text-ink-500 break-all">{receipt.hash}</dd>
            </dl>
          </section>
        )}

        <section className="card-luxury p-5 space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl text-ink-700 inline-flex items-center gap-2"><Clock size={16} strokeWidth={1.5} />{tt('tc.todayMarks', 'Marcações de hoje')}</h2>
            <span className="mono-label">{status?.entries_today.length ?? 0}</span>
          </div>
          {(status?.entries_today.length ?? 0) === 0 ? (
            <p className="text-sm text-ink-400">{tt('tc.noneToday', 'Nenhuma marcação hoje.')}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {status!.entries_today.map(e => (
                <li key={e.id} className={cn('rounded-full border px-3 py-1 text-[12px] font-mono tabular-nums',
                  e.kind === 'clock_in' ? 'border-sage-300 text-sage-700' : 'border-cc-border text-ink-500')}>
                  {hhmm(e.at, status!.timezone)} · {e.kind === 'clock_in' ? tt('tc.in', 'entrada') : tt('tc.out', 'saída')}
                </li>
              ))}
            </ul>
          )}
        </section>

        {propertyId && status?.profile_id && (
          <section className="card-luxury p-5 space-y-3">
            <h2 className="font-display text-xl text-ink-700">{tt('tc.mirror', 'Espelho do mês')}</h2>
            <TimeMirror propertyId={propertyId} staffId={status.profile_id} month={month} refreshKey={refreshKey} />
          </section>
        )}
      </div>
    </div>
  )
}
