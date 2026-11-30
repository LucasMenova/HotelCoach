'use client'

/**
 * /manager/staff/time-clock · ponto da equipe (Portaria MTP 671/2021).
 *
 *   · time_clock_team — totais do mês por colaborador
 *   · time_clock_mirror — espelho (componente TimeMirror, com PDF)
 *   · time_clock_manual_entry — marcação esquecida, com justificativa
 *   · time_clock_employee_save — CPF/PIS/jornada (exigidos no AFD)
 *   · time_clock_afd_export — arquivo AFD (leiaute 003) para fiscalização
 */
import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Download, Loader2, Plus, UserCog, Users, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { TimeMirror } from '@/components/time-clock/TimeMirror'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Member = {
  profile_id: string
  name: string
  staff_role: string | null
  cpf: string | null
  pis: string | null
  admission_date: string | null
  daily_minutes: number
  registered: boolean
  marks: number
  manual_marks: number
  last_at: string | null
  on_duty: boolean | null
}

const ERRORS: Record<string, string> = {
  justification_required: 'Descreva o motivo (mínimo 5 caracteres).',
  future_date: 'Horário no futuro.',
  invalid_cpf: 'CPF deve ter 11 dígitos.',
  invalid_period: 'Período inválido (máximo 1 ano).',
}

function monthNow(): string {
  return new Date().toISOString().slice(0, 7)
}

export default function TeamTimeClockPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [month, setMonth] = useState(monthNow())
  const [loading, setLoading] = useState(true)
  const [team, setTeam] = useState<Member[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [manualFor, setManualFor] = useState<Member | null>(null)
  const [employeeFor, setEmployeeFor] = useState<Member | null>(null)
  const [exporting, setExporting] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('time_clock_team', { p_property_id: propertyId, p_month: `${month}-01` })
      const r = data as { ok: boolean; team?: Member[] } | null
      if (!error && r?.ok) {
        setTeam(r.team ?? [])
        setSelected(s => s ?? r.team?.find(m => m.marks > 0)?.profile_id ?? r.team?.[0]?.profile_id ?? null)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, month])

  usePageBootstrap(load, setLoading)

  const selectedMember = useMemo(() => team.find(m => m.profile_id === selected) ?? null, [team, selected])
  const missingCpf = team.filter(m => m.marks > 0 && !m.cpf).length

  async function exportAfd() {
    if (!propertyId) return
    setExporting(true)
    try {
      const [y, m] = month.split('-').map(Number)
      const last = new Date(y, m, 0).getDate()
      const { data, error } = await supabase.rpc('time_clock_afd_export', {
        p_property_id: propertyId, p_from: `${month}-01`, p_to: `${month}-${String(last).padStart(2, '0')}`,
      })
      const r = data as { ok: boolean; error?: string; filename?: string; content?: string; records?: number; missing_cpf?: number; cnpj_missing?: boolean } | null
      if (error || !r?.ok || !r.content) { toast.error(ERRORS[r?.error ?? ''] ?? tt('tc.exportError', 'Não foi possível exportar. Tente de novo em um momento.')); return }
      const blob = new Blob([r.content], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = r.filename ?? `AFD-${month}.txt`
      a.click()
      URL.revokeObjectURL(url)
      toast.success(`AFD · ${r.records ?? 0} ${tt('tc.records', 'marcações')}`)
      if (r.cnpj_missing) toast.error(tt('tc.cnpjMissing', 'CNPJ do hotel não cadastrado. Complete em Configurações.'))
      else if ((r.missing_cpf ?? 0) > 0) toast.error(tt('tc.cpfMissing', `${r.missing_cpf} colaborador(es) sem CPF no cadastro de ponto.`))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('tc.teamTitle', 'Ponto da equipe')} />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <Link href="/manager/staff" className="mono-label inline-flex items-center gap-1 hover:text-ink-700">
              <ArrowLeft size={12} strokeWidth={1.5} /> {tt('nav.staff', 'Equipe')}
            </Link>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em] mt-2">
              {tt('tc.teamTitle', 'Ponto da equipe')}
            </h1>
            <p className="mono-label mt-2.5">
              {team.filter(m => m.on_duty).length} {tt('tc.onDutyNow', 'em serviço agora')} · {team.length} {tt('tc.people', 'pessoas')}
              {missingCpf > 0 && <span className="text-status-attention-text"> · {missingCpf} {tt('tc.withoutCpf', 'sem CPF')}</span>}
            </p>
          </div>
          <div className="flex items-end gap-2">
            <label className="block">
              <span className="cc-label">{tt('tc.month', 'Mês')}</span>
              <input type="month" value={month} max={monthNow()} onChange={e => setMonth(e.target.value || monthNow())} className="input font-mono !py-2" />
            </label>
            <button type="button" onClick={exportAfd} disabled={exporting} className="cc-btn-secondary">
              {exporting ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Download size={14} strokeWidth={1.5} />}
              {tt('tc.exportAfd', 'Exportar AFD')}
            </button>
          </div>
        </Reveal>

        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <section className="card-luxury overflow-hidden self-start">
            <div className="px-4 py-3 border-b border-cc-border flex items-center gap-2">
              <Users size={14} strokeWidth={1.5} className="text-ink-400" />
              <h2 className="kicker">{tt('tc.team', 'Equipe')}</h2>
            </div>
            {loading && team.length === 0 ? (
              <div className="p-4 space-y-2" aria-busy="true">{[0, 1, 2].map(i => <div key={i} className="h-11 rounded-[14px] skeleton-shimmer" />)}</div>
            ) : team.length === 0 ? (
              <EmptyState title={tt('tc.noTeam', 'Nenhum colaborador.')} className="py-8" />
            ) : (
              <ul className="divide-y divide-cc-border">
                {team.map(m => (
                  <li key={m.profile_id}>
                    <button type="button" onClick={() => setSelected(m.profile_id)}
                      className={cn('w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left transition-colors duration-mh-fast ease-mh',
                        selected === m.profile_id ? 'bg-sage-500/[0.07]' : 'hover:bg-sage-500/5')}>
                      <span className="min-w-0">
                        <span className="text-sm text-ink-700 flex items-center gap-1.5">
                          <span className={cn('h-2 w-2 rounded-full', m.on_duty ? 'status-dot-green' : 'bg-bone-300')} />
                          {m.name}
                        </span>
                        <span className="mono-label">{m.marks} {tt('tc.records', 'marcações')}{m.manual_marks ? ` · ${m.manual_marks} ${tt('tc.manual', 'manuais')}` : ''}</span>
                      </span>
                      {!m.cpf && m.marks > 0 && <AlertTriangle size={13} strokeWidth={1.5} className="text-status-attention-text shrink-0" aria-label={tt('tc.withoutCpf', 'sem CPF')} />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card-luxury p-5 space-y-4">
            {!selectedMember || !propertyId ? (
              <EmptyState title={tt('tc.pick', 'Escolha um colaborador.')} />
            ) : (
              <>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="font-display text-[24px] leading-tight text-ink-700">{selectedMember.name}</h2>
                    <p className="mono-label">
                      CPF {selectedMember.cpf ?? '—'} · {tt('tc.journey', 'jornada')} {Math.round(selectedMember.daily_minutes / 60 * 10) / 10}h
                      {selectedMember.admission_date ? ` · ${tt('tc.admission', 'admissão')} ${new Date(selectedMember.admission_date + 'T12:00:00').toLocaleDateString(getBcpLocaleNow())}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="cc-btn-ghost !text-xs" onClick={() => setEmployeeFor(selectedMember)}>
                      <UserCog size={13} strokeWidth={1.5} />{tt('tc.registration', 'Cadastro')}
                    </button>
                    <button type="button" className="cc-btn-secondary !text-xs" onClick={() => setManualFor(selectedMember)}>
                      <Plus size={13} strokeWidth={1.5} />{tt('tc.manualEntry', 'Marcação manual')}
                    </button>
                  </div>
                </div>
                <TimeMirror propertyId={propertyId} staffId={selectedMember.profile_id} month={month} refreshKey={refreshKey} />
              </>
            )}
          </section>
        </div>
      </div>

      {manualFor && propertyId && (
        <ManualEntryModal propertyId={propertyId} member={manualFor} onClose={() => setManualFor(null)}
          onSaved={async () => { setManualFor(null); setRefreshKey(k => k + 1); await load() }} />
      )}
      {employeeFor && propertyId && (
        <EmployeeModal propertyId={propertyId} member={employeeFor} onClose={() => setEmployeeFor(null)}
          onSaved={async () => { setEmployeeFor(null); setRefreshKey(k => k + 1); await load() }} />
      )}
    </div>
  )
}

function ManualEntryModal({ propertyId, member, onClose, onSaved }: { propertyId: string; member: Member; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [kind, setKind] = useState<'clock_in' | 'clock_out'>('clock_out')
  const [at, setAt] = useState(() => {
    const d = new Date(Date.now() - 60 * 60000)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('time_clock_manual_entry', {
        p_property_id: propertyId, p_staff_id: member.profile_id, p_kind: kind,
        p_at: new Date(at).toISOString(), p_justification: reason,
      })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('tc.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
      toast.success(tt('tc.manualSaved', 'Marcação incluída'))
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`${tt('tc.manualEntry', 'Marcação manual')} · ${member.name.split(' ')[0]}`} size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy || reason.trim().length < 5} className="cc-btn-primary">{busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}</button>
        </div>
      }>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="cc-label">{tt('tc.kind', 'Tipo')}</span>
            <select value={kind} onChange={e => setKind(e.target.value as 'clock_in' | 'clock_out')} className="input">
              <option value="clock_in">{tt('tc.inCap', 'Entrada')}</option>
              <option value="clock_out">{tt('tc.outCap', 'Saída')}</option>
            </select></label>
          <label className="block"><span className="cc-label">{tt('tc.when', 'Data e hora')}</span>
            <input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} className="input font-mono" /></label>
        </div>
        <label className="block"><span className="cc-label">{tt('tc.justification', 'Justificativa')}</span>
          <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} className="input resize-none"
            placeholder={tt('tc.justificationPlaceholder', 'Esqueceu de marcar a saída; confirmado pela escala')} /></label>
        <p className="mono-label !normal-case !tracking-normal">{tt('tc.manualHint', 'Marcações não são editadas: a inclusão fica registrada com seu nome e aparece marcada no espelho.')}</p>
      </div>
    </Modal>
  )
}

function EmployeeModal({ propertyId, member, onClose, onSaved }: { propertyId: string; member: Member; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [form, setForm] = useState({
    cpf: member.cpf ?? '', pis: member.pis ?? '', admission_date: member.admission_date ?? '',
    daily_minutes: String(member.daily_minutes ?? 480),
  })
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('time_clock_employee_save', { p_property_id: propertyId, p_profile_id: member.profile_id, p_data: form })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('tc.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
      toast.success(tt('tc.employeeSaved', 'Cadastro salvo'))
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`${tt('tc.registration', 'Cadastro')} · ${member.name}`} size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy} className="cc-btn-primary">{busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}</button>
        </div>
      }>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="cc-label">CPF</span>
          <input value={form.cpf} onChange={e => setForm(f => ({ ...f, cpf: e.target.value }))} className="input font-mono" placeholder="000.000.000-00" /></label>
        <label className="block"><span className="cc-label">PIS</span>
          <input value={form.pis} onChange={e => setForm(f => ({ ...f, pis: e.target.value }))} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('tc.admission', 'Admissão')}</span>
          <input type="date" value={form.admission_date} onChange={e => setForm(f => ({ ...f, admission_date: e.target.value }))} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('tc.dailyMinutes', 'Jornada (min/dia)')}</span>
          <input type="number" min={60} max={720} value={form.daily_minutes} onChange={e => setForm(f => ({ ...f, daily_minutes: e.target.value }))} className="input font-mono" /></label>
      </div>
    </Modal>
  )
}
