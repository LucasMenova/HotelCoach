'use client'

/**
 * GuestCrmPanel — fidelidade, segmento RFV, tags e consentimentos LGPD de um
 * hóspede, num cartão. Pensado para o detalhe do hóspede (/manager/guests) e
 * usado no detalhe do membro (/manager/loyalty/[memberId]).
 *
 * Backend: crm_guest_profile e privacy_consent_record (migration 112).
 * Alternar um consentimento grava um novo registro (histórico append-only).
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Award, FileLock, Loader2, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import {
  CONSENT_PURPOSE_LABEL, CONSENT_SOURCE_LABEL, REQUEST_STATUS_LABEL, REQUEST_TYPE_LABEL, TAG_LABEL, TIER_TONE,
  fmtBRL, fmtDate, fmtInt, rpcMessage,
  type ConsentPurpose, type PrivacyRequestStatus, type PrivacyRequestType, type TierCode,
} from '@/lib/crm/labels'

type Profile = {
  guest: { id: string; full_name: string; anonymized_at: string | null; privacy_retained_until: string | null }
  rfv: {
    segment: string; segment_label: string; r: number; f: number; v: number; stays: number; monetary: number
    last_stay: string | null; recency_days: number | null; tags: string[]
  } | null
  loyalty: {
    member_id: string; member_number: string; status: string; tier_code: TierCode | null; tier_name: string | null
    points_balance: number; lifetime_points: number
  } | null
  consents: Array<{ purpose: ConsentPurpose; granted: boolean; legal_basis: string; source: string; created_at: string }>
  privacy_requests: Array<{ id: string; protocol: string; request_type: PrivacyRequestType; status: PrivacyRequestStatus; due_at: string }>
}

const TOGGLEABLE: ConsentPurpose[] = ['marketing_email', 'marketing_whatsapp', 'profiling']

export function GuestCrmPanel({ guestId, className, hideLoyaltyLink = false }: { guestId: string; className?: string; hideLoyaltyLink?: boolean }) {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Profile | null>(null)
  const [saving, setSaving] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId || !guestId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('crm_guest_profile', { p_property_id: propertyId, p_guest_id: guestId })
      if (!error && r) setData(r as Profile)
    } finally {
      setLoading(false)
    }
  }, [propertyId, guestId])

  usePageBootstrap(load, setLoading)

  const toggle = async (purpose: ConsentPurpose, granted: boolean) => {
    if (!propertyId) return
    setSaving(purpose)
    try {
      const { error } = await supabase.rpc('privacy_consent_record', {
        p_property_id: propertyId,
        p_guest_id: guestId,
        p_purpose: purpose,
        p_granted: granted,
        p_source: 'front_desk',
        p_legal_basis: 'consent',
        p_policy_version: null,
        p_notes: granted ? 'Consentimento registrado pela equipe.' : 'Revogação registrada pela equipe.',
      })
      if (error) return void toast.error(rpcMessage(error))
      toast.success(granted ? tt('crm.consentGranted', 'Consentimento registrado.') : tt('crm.consentWithdrawn', 'Revogação registrada.'))
      await load()
    } finally {
      setSaving(null)
    }
  }

  if (loading) return <div className={cn('h-64 rounded-[20px] skeleton-shimmer', className)} />
  if (!data) return null

  const consentOf = (p: ConsentPurpose) => data.consents.find((c) => c.purpose === p)
  const anonymized = !!data.guest.anonymized_at

  return (
    <section className={cn('card-luxury p-5 space-y-5', className)}>
      {anonymized ? (
        <p className="text-xs rounded-[12px] bg-status-alert-soft text-status-alert-text px-3 py-2">
          {tt('crm.anonymized', 'Titular anonimizado em')} {fmtDate(data.guest.anonymized_at)}
          {data.guest.privacy_retained_until ? ` · ${tt('crm.retainedUntil', 'nome e documento bloqueados até')} ${fmtDate(data.guest.privacy_retained_until)}` : ''}
        </p>
      ) : null}

      {data.rfv ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="kicker">{tt('crm.segment', 'Segmento')}</p>
            <Link href={`/manager/segments?segment=${data.rfv.segment}`} className="mono-label hover:text-clay-500">RFV {data.rfv.r}{data.rfv.f}{data.rfv.v}</Link>
          </div>
          <p className="font-display text-2xl text-ink-700 leading-none">{data.rfv.segment_label}</p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Score label={tt('crm.recency', 'Recência')} value={data.rfv.r} meta={data.rfv.recency_days !== null ? `${data.rfv.recency_days} d` : '—'} />
            <Score label={tt('crm.frequency', 'Frequência')} value={data.rfv.f} meta={`${data.rfv.stays} ${tt('crm.staysShort', 'est.')}`} />
            <Score label={tt('crm.value', 'Valor')} value={data.rfv.v} meta={fmtBRL(data.rfv.monetary)} />
          </div>
          {data.rfv.tags.length ? (
            <div className="flex flex-wrap gap-1.5">
              {data.rfv.tags.map((t) => <span key={t} className="cc-badge-meta">{tt(`crm.tag.${t}`, TAG_LABEL[t] ?? t)}</span>)}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2">
        <p className="kicker flex items-center gap-1.5"><Award size={12} strokeWidth={1.5} />{tt('crm.loyalty', 'Fidelidade')}</p>
        {data.loyalty ? (
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                {data.loyalty.tier_code ? <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium', TIER_TONE[data.loyalty.tier_code])}>{data.loyalty.tier_name}</span> : null}
                <span className="mono-label">{data.loyalty.member_number}</span>
                {data.loyalty.status !== 'active' ? <span className="cc-badge-passive">{tt('crm.memberClosed', 'encerrado')}</span> : null}
              </div>
              <p className="font-display text-xl text-ink-700 mt-1 tabular-nums">{fmtInt(data.loyalty.points_balance)} <span className="text-xs text-ink-400 font-sans">pts</span></p>
            </div>
            {!hideLoyaltyLink ? (
              <Link href={`/manager/loyalty/${data.loyalty.member_id}`} className="cc-btn-ghost !py-1.5 !text-xs">{tt('crm.statement', 'Extrato')}</Link>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-ink-400">{tt('crm.notMember', 'Não é membro.')} <Link href="/manager/loyalty" className="underline hover:text-clay-500">{tt('crm.enrollLink', 'Inscrever')}</Link></p>
        )}
      </div>

      <div className="space-y-2">
        <p className="kicker flex items-center gap-1.5"><ShieldCheck size={12} strokeWidth={1.5} />{tt('crm.consents', 'Consentimentos')}</p>
        <ul className="space-y-2">
          {TOGGLEABLE.map((p) => {
            const c = consentOf(p)
            const on = !!c?.granted
            return (
              <li key={p} className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-ink-600">{tt(`crm.purpose.${p}`, CONSENT_PURPOSE_LABEL[p])}</p>
                  <p className="mono-label truncate">
                    {c ? `${on ? tt('crm.granted', 'aceito') : tt('crm.withdrawn', 'revogado')} · ${CONSENT_SOURCE_LABEL[c.source] ?? c.source} · ${fmtDate(c.created_at)}` : tt('crm.noRecord', 'sem registro')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={tt(`crm.purpose.${p}`, CONSENT_PURPOSE_LABEL[p])}
                  disabled={anonymized || saving === p}
                  onClick={() => toggle(p, !on)}
                  className={cn(
                    'relative h-6 w-11 shrink-0 rounded-full transition duration-domus-fast ease-domus disabled:opacity-50',
                    on ? 'bg-sage-500' : 'bg-ink-100 dark:bg-white/10',
                  )}
                >
                  {saving === p ? (
                    <Loader2 size={12} strokeWidth={1.5} className="absolute inset-0 m-auto animate-spin text-white" />
                  ) : (
                    <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-domus-fast ease-domus', on ? 'left-[22px]' : 'left-0.5')} />
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        {data.consents.filter((c) => !TOGGLEABLE.includes(c.purpose)).length ? (
          <p className="mono-label">
            {data.consents.filter((c) => !TOGGLEABLE.includes(c.purpose) && c.granted)
              .map((c) => tt(`crm.purpose.${c.purpose}`, CONSENT_PURPOSE_LABEL[c.purpose])).join(' · ')}
          </p>
        ) : null}
      </div>

      {data.privacy_requests.length ? (
        <div className="space-y-2">
          <p className="kicker flex items-center gap-1.5"><FileLock size={12} strokeWidth={1.5} />{tt('crm.privacyRequests', 'Solicitações LGPD')}</p>
          <ul className="space-y-1.5">
            {data.privacy_requests.map((r) => (
              <li key={r.id}>
                <Link href={`/manager/privacy-requests/${r.id}`} className="flex items-center justify-between gap-2 text-sm text-ink-600 hover:text-clay-500">
                  <span className="truncate">{REQUEST_TYPE_LABEL[r.request_type]}</span>
                  <span className="mono-label shrink-0">{REQUEST_STATUS_LABEL[r.status]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

function Score({ label, value, meta }: { label: string; value: number; meta: string }) {
  return (
    <div className="glass-subtle px-2 py-2.5">
      <p className="mono-label !text-[10px]">{label}</p>
      <p className="font-display text-xl text-ink-700 leading-none mt-1">{value}</p>
      <p className="text-[10px] text-ink-400 mt-1 truncate">{meta}</p>
    </div>
  )
}

export default GuestCrmPanel
