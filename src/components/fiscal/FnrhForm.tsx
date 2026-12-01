'use client'

/**
 * FnrhForm — Ficha Nacional de Registro de Hóspedes no check-in.
 *
 * Montagem: <FnrhForm reservationId={res.id} onChange={load} />
 *   • detalhe da reserva (/manager/reservations/[id]), ao lado do check-in
 *   • aba FNRH da tela /manager/fiscal (modal por reserva)
 *
 * Captura todos os campos obrigatórios da FNRH Digital v2 (domínios oficiais),
 * pré-preenche com o perfil do hóspede e o pré-check-in, valida CPF e menor
 * de idade (responsável), busca endereço por CEP (código IBGE) e grava via
 * RPC fnrh_record_save. Envio: /api/fiscal/fnrh/sync (API oficial ou modo
 * demonstração quando o hotel não conectou credenciais).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, ArrowRightToLine, Check, IdCard, Loader2, LogIn, LogOut, Pencil, Plus, Send, Trash2, UserPlus } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import {
  BR_STATES,
  COMMON_COUNTRIES,
  FNRH_DISABILITY,
  FNRH_DISABILITY_TYPES,
  FNRH_DOCUMENT_TYPES,
  FNRH_FIELD_LABEL,
  FNRH_GENDERS,
  FNRH_PURPOSES,
  FNRH_RACES,
  FNRH_TRANSPORTS,
  isMinor,
  isValidCpf,
  labelOf,
  onlyDigits,
  type DomainOption,
} from '@/lib/integrations/fiscal/fnrh-domains'
import { DemoModeNotice } from './DemoModeNotice'
import { FnrhStatusBadge } from './FiscalStatusBadge'
import { lookupCep } from './cep'
import { shortDate } from './format'

type FnrhRecord = {
  id?: string
  hotel_guest_id?: string | null
  is_primary?: boolean
  full_name: string
  social_name?: string | null
  document_type?: string | null
  document_number?: string | null
  nationality?: string | null
  residence_country?: string | null
  birth_date?: string | null
  gender?: string | null
  gender_description?: string | null
  race?: string | null
  disability?: string | null
  disability_type?: string | null
  email?: string | null
  phone?: string | null
  cep?: string | null
  street?: string | null
  street_number?: string | null
  complement?: string | null
  neighborhood?: string | null
  city_ibge?: number | string | null
  city_name?: string | null
  state?: string | null
  guardian_name?: string | null
  guardian_document_type?: string | null
  guardian_document_number?: string | null
  travel_purpose?: string | null
  transport?: string | null
  status?: string
  missing_fields?: string[]
  sync_mode?: string | null
  last_error?: string | null
  sent_at?: string | null
  consent_at?: string | null
  precheckin_link?: string | null
}

type ReservationInfo = {
  id: string
  confirmation_code: string
  status: string
  check_in_date: string
  check_out_date: string
  adults: number
  children: number
  room_number: string | null
}

type Payload = {
  ok: boolean
  reservation: ReservationInfo
  records: FnrhRecord[]
  suggestions: FnrhRecord[]
  settings: { mode: string; status: string; has_credentials: boolean; auto_send_on_checkin: boolean }
}

const SENT = ['sent', 'checked_in', 'checked_out']

function emptyRecord(primary: boolean): FnrhRecord {
  return {
    full_name: '',
    is_primary: primary,
    document_type: 'CPF',
    nationality: 'BR',
    residence_country: 'BR',
    disability: 'NAO',
  }
}

function Select({ id, value, onChange, options, placeholder, disabled }: { id: string; value: string | null | undefined; onChange: (v: string) => void; options: DomainOption[]; placeholder?: string; disabled?: boolean }) {
  return (
    <select id={id} className="input" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder ?? '—'}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.label}</option>
      ))}
    </select>
  )
}

export function FnrhForm({ reservationId, onChange, compact }: { reservationId: string; onChange?: () => void; compact?: boolean }) {
  const { tt } = useTheme()
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<FnrhRecord | null>(null)
  const [consent, setConsent] = useState(false)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState<'register' | 'checkin' | 'checkout' | null>(null)
  const [cepBusy, setCepBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data: res, error } = await supabase.rpc('fnrh_reservation_get', { p_reservation_id: reservationId })
      if (!error && res?.ok) setData(res as Payload)
    } finally {
      setLoading(false)
    }
  }, [reservationId])

  useEffect(() => {
    void load()
  }, [load])

  const set = <K extends keyof FnrhRecord>(k: K, v: FnrhRecord[K]) => setEditing((p) => (p ? { ...p, [k]: v } : p))

  const records = useMemo(() => data?.records ?? [], [data])
  const expected = (data?.reservation.adults ?? 1) + (data?.reservation.children ?? 0)
  const ready = records.filter((r) => r.status === 'ready' || r.status === 'error').length
  const sent = records.filter((r) => SENT.includes(r.status ?? '')).length
  const awaitingCheckin = records.filter((r) => r.status === 'sent').length
  const awaitingCheckout = records.filter((r) => r.status === 'sent' || r.status === 'checked_in').length
  const resStatus = data?.reservation.status
  const minor = editing ? isMinor(editing.birth_date, data?.reservation.check_in_date) : false

  const startEdit = (r: FnrhRecord) => {
    setEditing({ ...r })
    setConsent(!!r.consent_at)
  }

  const fillCep = async () => {
    if (!editing?.cep) return
    setCepBusy(true)
    const r = await lookupCep(editing.cep)
    setCepBusy(false)
    if (!r) {
      toast.error(tt('fiscal.fnrh.cepNotFound', 'CEP não encontrado.'))
      return
    }
    setEditing((p) =>
      p
        ? {
            ...p,
            street: p.street || r.logradouro,
            neighborhood: p.neighborhood || r.bairro,
            city_name: r.cidade,
            state: r.uf,
            city_ibge: r.ibge ? Number(r.ibge) : p.city_ibge,
          }
        : p,
    )
  }

  const sync = async (action: 'register' | 'checkin' | 'checkout', silent = false) => {
    setSyncing(action)
    try {
      const res = await fetch('/api/fiscal/fnrh/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservation_id: reservationId, action }),
      })
      const json = await res.json().catch(() => ({}))
      if (json.ok) toast.success(json.message ?? tt('fiscal.fnrh.sent', 'Fichas enviadas.'))
      else if (!silent) toast.error(json.message ?? tt('fiscal.fnrh.sendError', 'Não foi possível enviar à FNRH.'))
      await load()
      onChange?.()
    } finally {
      setSyncing(null)
    }
  }

  const save = async () => {
    if (!editing) return
    if (!editing.full_name.trim()) {
      toast.error(tt('fiscal.fnrh.nameRequired', 'Informe o nome completo.'))
      return
    }
    if (editing.document_type === 'CPF' && editing.document_number && !isValidCpf(editing.document_number)) {
      toast.error(tt('fiscal.fnrh.invalidCpf', 'CPF inválido.'))
      return
    }
    if (minor && editing.guardian_document_type === 'CPF' && editing.guardian_document_number && !isValidCpf(editing.guardian_document_number)) {
      toast.error(tt('fiscal.fnrh.invalidGuardianCpf', 'CPF do responsável inválido.'))
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, unknown> = { ...editing, consent }
      delete payload.status
      delete payload.missing_fields
      delete payload.sync_mode
      delete payload.last_error
      delete payload.sent_at
      delete payload.consent_at
      delete payload.precheckin_link
      if (!minor) {
        payload.guardian_name = null
        payload.guardian_document_type = null
        payload.guardian_document_number = null
      }
      payload.city_ibge = editing.city_ibge ? Number(onlyDigits(String(editing.city_ibge))) || null : null
      const { data: res, error } = await supabase.rpc('fnrh_record_save', { p_reservation_id: reservationId, p_record: payload })
      if (error || !res?.ok) {
        toast.error(res?.message ?? tt('fiscal.fnrh.saveError', 'Não foi possível salvar a ficha.'))
        return
      }
      const status = res.record?.status as string
      toast.success(status === 'ready' ? tt('fiscal.fnrh.savedReady', 'Ficha completa.') : tt('fiscal.fnrh.savedIncomplete', 'Ficha salva com pendências.'))
      setEditing(null)
      await load()
      onChange?.()
      if (status === 'ready' && data?.settings.auto_send_on_checkin && resStatus === 'checked_in') {
        void sync('register', true)
      }
    } finally {
      setSaving(false)
    }
  }

  const remove = async (r: FnrhRecord) => {
    if (!r.id) return
    const { data: res, error } = await supabase.rpc('fnrh_record_delete', { p_record_id: r.id })
    if (error || !res?.ok) toast.error(res?.message ?? tt('fiscal.fnrh.deleteError', 'Não foi possível remover.'))
    else {
      toast.success(tt('fiscal.fnrh.deleted', 'Ficha removida.'))
      await load()
      onChange?.()
    }
  }

  if (loading && !data) {
    return <div className="h-40 rounded-[20px] skeleton-shimmer" aria-busy="true" />
  }
  if (!data) return null

  const demo = !data.settings.has_credentials
  const missingList = (r: FnrhRecord) => (r.missing_fields ?? []).map((f) => tt(`fiscal.fnrh.field.${f}`, FNRH_FIELD_LABEL[f] ?? f)).join(', ')

  return (
    <section className={cn('card-luxury space-y-4', compact ? 'p-4' : 'p-5 md:p-6')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
            <IdCard size={18} strokeWidth={1.5} />
          </span>
          <div>
            <p className="kicker mb-1">FNRH Digital</p>
            <h3 className="font-display text-lg leading-tight text-ink-700">{tt('fiscal.fnrh.title', 'Ficha de registro')}</h3>
            <p className="mono-label mt-1">
              {records.length} {tt('fiscal.fnrh.of', 'de')} {expected} {tt('fiscal.fnrh.guests', 'hóspedes')} · {sent} {tt('fiscal.fnrh.sentCount', 'enviadas')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {ready > 0 ? (
            <button type="button" className="cc-btn-primary !py-2 !text-xs" onClick={() => sync('register')} disabled={syncing !== null}>
              {syncing === 'register' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Send size={13} strokeWidth={1.5} />}
              {tt('fiscal.fnrh.send', 'Enviar à FNRH')} ({ready})
            </button>
          ) : null}
          {awaitingCheckin > 0 && resStatus === 'checked_in' ? (
            <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => sync('checkin')} disabled={syncing !== null}>
              {syncing === 'checkin' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <LogIn size={13} strokeWidth={1.5} />}
              {tt('fiscal.fnrh.informCheckin', 'Informar check-in')}
            </button>
          ) : null}
          {awaitingCheckout > 0 && resStatus === 'checked_out' ? (
            <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => sync('checkout')} disabled={syncing !== null}>
              {syncing === 'checkout' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <LogOut size={13} strokeWidth={1.5} />}
              {tt('fiscal.fnrh.informCheckout', 'Informar check-out')}
            </button>
          ) : null}
        </div>
      </div>

      {demo ? <DemoModeNotice scope="fnrh" compact={compact} /> : null}

      {records.length ? (
        <ul className="space-y-2">
          {records.map((r) => (
            <li key={r.id} className="glass-subtle flex flex-wrap items-center gap-3 rounded-[14px] px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm text-ink-700">
                  {r.full_name}
                  {r.is_primary ? <span className="cc-badge-meta">{tt('fiscal.fnrh.primary', 'principal')}</span> : null}
                  {isMinor(r.birth_date, data.reservation.check_in_date) ? <span className="cc-badge-meta">{tt('fiscal.fnrh.minor', 'menor')}</span> : null}
                  <FnrhStatusBadge status={r.status ?? 'incomplete'} />
                  {r.sync_mode === 'simulated' ? <span className="cc-badge-meta">{tt('fiscal.demo.short', 'demonstração')}</span> : null}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-ink-400">
                  {r.document_type ?? '—'} {r.document_number ?? ''} · {labelOf(COMMON_COUNTRIES, r.nationality)} · {labelOf(FNRH_PURPOSES, r.travel_purpose)}
                </p>
                {r.status === 'incomplete' && r.missing_fields?.length ? (
                  <p className="mt-1 flex items-start gap-1 text-[11px] text-status-attention-text">
                    <AlertCircle size={12} strokeWidth={1.5} className="mt-0.5 shrink-0" /> {tt('fiscal.fnrh.missing', 'Falta')}: {missingList(r)}
                  </p>
                ) : null}
                {r.last_error ? <p className="mt-1 text-[11px] text-status-alert-text">{r.last_error}</p> : null}
              </div>
              {!SENT.includes(r.status ?? '') ? (
                <div className="flex gap-1">
                  <button type="button" className="cc-btn-ghost !px-3 !py-1.5 !text-xs" onClick={() => startEdit(r)}>
                    <Pencil size={13} strokeWidth={1.5} /> {tt('fiscal.fnrh.edit', 'Editar')}
                  </button>
                  <button type="button" className="cc-btn-ghost !px-3 !py-1.5 !text-xs" onClick={() => remove(r)} aria-label={tt('fiscal.fnrh.remove', 'Remover')}>
                    <Trash2 size={13} strokeWidth={1.5} />
                  </button>
                </div>
              ) : (
                <span className="flex items-center gap-1 font-mono text-[10px] text-ink-400">
                  <Check size={12} strokeWidth={1.5} className="text-sage-500" /> {r.sent_at ? shortDate(r.sent_at) : ''}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-400">{tt('fiscal.fnrh.empty', 'Nenhuma ficha nesta reserva.')}</p>
      )}

      {!editing ? (
        <div className="flex flex-wrap gap-2">
          {data.suggestions.map((s) => (
            <button key={s.hotel_guest_id ?? s.full_name} type="button" className="cc-btn-secondary !py-2 !text-xs"
              onClick={() => startEdit({ ...emptyRecord(!records.some((r) => r.is_primary) && !!s.is_primary), ...s })}>
              <UserPlus size={13} strokeWidth={1.5} /> {s.full_name}
            </button>
          ))}
          {records.length < Math.max(expected, 1) + 2 ? (
            <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => startEdit(emptyRecord(!records.some((r) => r.is_primary)))}>
              <Plus size={13} strokeWidth={1.5} /> {tt('fiscal.fnrh.addGuest', 'Adicionar hóspede')}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4 rounded-[14px] border border-cc-border/70 p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="kicker">{editing.id ? tt('fiscal.fnrh.editTitle', 'Editar ficha') : tt('fiscal.fnrh.newTitle', 'Nova ficha')}</p>
            <label className="flex items-center gap-2 text-xs text-ink-500">
              <input type="checkbox" checked={!!editing.is_primary} onChange={(e) => set('is_primary', e.target.checked)} />
              {tt('fiscal.fnrh.isPrimary', 'Responsável pela reserva')}
            </label>
          </div>

          <div className="grid gap-3 md:grid-cols-6">
            <div className="space-y-1.5 md:col-span-4">
              <label className="cc-label" htmlFor="fn-name">{tt('fiscal.fnrh.field.full_name', 'Nome completo')} *</label>
              <input id="fn-name" className="input" value={editing.full_name} onChange={(e) => set('full_name', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-social">{tt('fiscal.fnrh.socialName', 'Nome social')}</label>
              <input id="fn-social" className="input" value={editing.social_name ?? ''} onChange={(e) => set('social_name', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-doctype">{tt('fiscal.fnrh.field.document_type', 'Tipo de documento')} *</label>
              <Select id="fn-doctype" value={editing.document_type} onChange={(v) => set('document_type', v)} options={FNRH_DOCUMENT_TYPES} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-doc">{tt('fiscal.fnrh.field.document_number', 'Número do documento')} *</label>
              <input id="fn-doc" className="input font-mono" value={editing.document_number ?? ''} onChange={(e) => set('document_number', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-birth">{tt('fiscal.fnrh.field.birth_date', 'Data de nascimento')} *</label>
              <input id="fn-birth" type="date" className="input" value={editing.birth_date ?? ''} onChange={(e) => set('birth_date', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-nat">{tt('fiscal.fnrh.field.nationality', 'Nacionalidade')} *</label>
              <Select id="fn-nat" value={editing.nationality} onChange={(v) => set('nationality', v)} options={COMMON_COUNTRIES} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-gender">{tt('fiscal.fnrh.field.gender', 'Gênero')} *</label>
              <Select id="fn-gender" value={editing.gender} onChange={(v) => set('gender', v)} options={FNRH_GENDERS} />
            </div>
            {editing.gender === 'OUTRO' ? (
              <div className="space-y-1.5 md:col-span-2">
                <label className="cc-label" htmlFor="fn-gdesc">{tt('fiscal.fnrh.field.gender_description', 'Descrição do gênero')} *</label>
                <input id="fn-gdesc" className="input" value={editing.gender_description ?? ''} onChange={(e) => set('gender_description', e.target.value)} />
              </div>
            ) : null}
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-race">{tt('fiscal.fnrh.field.race', 'Raça/cor')} *</label>
              <Select id="fn-race" value={editing.race} onChange={(v) => set('race', v)} options={FNRH_RACES} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-dis">{tt('fiscal.fnrh.field.disability', 'Deficiência')} *</label>
              <Select id="fn-dis" value={editing.disability} onChange={(v) => set('disability', v)} options={FNRH_DISABILITY} />
            </div>
            {editing.disability === 'SIM' ? (
              <div className="space-y-1.5 md:col-span-2">
                <label className="cc-label" htmlFor="fn-distype">{tt('fiscal.fnrh.field.disability_type', 'Tipo de deficiência')} *</label>
                <Select id="fn-distype" value={editing.disability_type} onChange={(v) => set('disability_type', v)} options={FNRH_DISABILITY_TYPES} />
              </div>
            ) : null}
            <div className="space-y-1.5 md:col-span-3">
              <label className="cc-label" htmlFor="fn-email">E-mail</label>
              <input id="fn-email" type="email" className="input" value={editing.email ?? ''} onChange={(e) => set('email', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-3">
              <label className="cc-label" htmlFor="fn-phone">{tt('fiscal.fnrh.phone', 'Telefone')}</label>
              <input id="fn-phone" className="input font-mono" value={editing.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-6">
            <p className="kicker md:col-span-6">{tt('fiscal.fnrh.residence', 'Residência')}</p>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-rescountry">{tt('fiscal.fnrh.field.residence_country', 'País de residência')} *</label>
              <Select id="fn-rescountry" value={editing.residence_country} onChange={(v) => set('residence_country', v)} options={COMMON_COUNTRIES} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-cep">CEP</label>
              <div className="flex gap-2">
                <input id="fn-cep" className="input font-mono" value={editing.cep ?? ''} onChange={(e) => set('cep', e.target.value)}
                  onBlur={() => onlyDigits(editing.cep).length === 8 && !editing.city_ibge && void fillCep()} />
                <button type="button" className="cc-btn-secondary !px-3 !py-2 !text-xs" onClick={fillCep} disabled={cepBusy}>
                  {cepBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <ArrowRightToLine size={13} strokeWidth={1.5} />}
                </button>
              </div>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-city">{tt('fiscal.fnrh.city', 'Cidade')}</label>
              <input id="fn-city" className="input" value={editing.city_name ?? ''} onChange={(e) => set('city_name', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-3">
              <label className="cc-label" htmlFor="fn-street">{tt('fiscal.fnrh.field.street', 'Logradouro')}</label>
              <input id="fn-street" className="input" value={editing.street ?? ''} onChange={(e) => set('street', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-1">
              <label className="cc-label" htmlFor="fn-num">{tt('fiscal.fnrh.field.street_number', 'Número')}</label>
              <input id="fn-num" className="input" value={editing.street_number ?? ''} onChange={(e) => set('street_number', e.target.value)} />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="cc-label" htmlFor="fn-bairro">{tt('fiscal.fnrh.field.neighborhood', 'Bairro')}</label>
              <input id="fn-bairro" className="input" value={editing.neighborhood ?? ''} onChange={(e) => set('neighborhood', e.target.value)} />
            </div>
            {editing.residence_country === 'BR' ? (
              <>
                <div className="space-y-1.5 md:col-span-1">
                  <label className="cc-label" htmlFor="fn-uf">UF *</label>
                  <select id="fn-uf" className="input" value={editing.state ?? ''} onChange={(e) => set('state', e.target.value)}>
                    <option value="">—</option>
                    {BR_STATES.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <label className="cc-label" htmlFor="fn-ibge">{tt('fiscal.fnrh.field.city_ibge', 'Município (IBGE)')} *</label>
                  <input id="fn-ibge" className="input font-mono" inputMode="numeric" value={editing.city_ibge ?? ''}
                    onChange={(e) => set('city_ibge', onlyDigits(e.target.value).slice(0, 7))} />
                </div>
              </>
            ) : null}
          </div>

          <div className="grid gap-3 md:grid-cols-6">
            <p className="kicker md:col-span-6">{tt('fiscal.fnrh.trip', 'Viagem')}</p>
            <div className="space-y-1.5 md:col-span-3">
              <label className="cc-label" htmlFor="fn-purpose">{tt('fiscal.fnrh.field.travel_purpose', 'Motivo da viagem')} *</label>
              <Select id="fn-purpose" value={editing.travel_purpose} onChange={(v) => set('travel_purpose', v)} options={FNRH_PURPOSES} />
            </div>
            <div className="space-y-1.5 md:col-span-3">
              <label className="cc-label" htmlFor="fn-transport">{tt('fiscal.fnrh.field.transport', 'Meio de transporte')} *</label>
              <Select id="fn-transport" value={editing.transport} onChange={(v) => set('transport', v)} options={FNRH_TRANSPORTS} />
            </div>
          </div>

          {minor ? (
            <div className="grid gap-3 md:grid-cols-6">
              <p className="kicker md:col-span-6">{tt('fiscal.fnrh.guardian', 'Responsável (menor de 18 anos)')}</p>
              <div className="space-y-1.5 md:col-span-2">
                <label className="cc-label" htmlFor="fn-gname">{tt('fiscal.fnrh.guardianName', 'Nome do responsável')}</label>
                <input id="fn-gname" className="input" value={editing.guardian_name ?? ''} onChange={(e) => set('guardian_name', e.target.value)} />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <label className="cc-label" htmlFor="fn-gtype">{tt('fiscal.fnrh.field.document_type', 'Tipo de documento')} *</label>
                <Select id="fn-gtype" value={editing.guardian_document_type} onChange={(v) => set('guardian_document_type', v)} options={FNRH_DOCUMENT_TYPES} />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <label className="cc-label" htmlFor="fn-gdoc">{tt('fiscal.fnrh.field.document_number', 'Número do documento')} *</label>
                <input id="fn-gdoc" className="input font-mono" value={editing.guardian_document_number ?? ''} onChange={(e) => set('guardian_document_number', e.target.value)} />
              </div>
            </div>
          ) : null}

          <label className="flex items-start gap-2 text-xs leading-relaxed text-ink-500">
            <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            {tt(
              'fiscal.fnrh.consent',
              'Hóspede informado de que estes dados são enviados ao Ministério do Turismo (FNRH, obrigação legal) e tratados conforme a LGPD.',
            )}
          </label>

          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setEditing(null)}>
              {tt('common.cancel', 'Cancelar')}
            </button>
            <button type="button" className="cc-btn-primary" onClick={save} disabled={saving}>
              {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Check size={14} strokeWidth={1.5} />}
              {tt('fiscal.fnrh.save', 'Salvar ficha')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export default FnrhForm
