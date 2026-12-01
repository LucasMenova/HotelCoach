'use client'

/**
 * /manager/staff/[id] · detalhe de um membro da equipe.
 *
 * Refatorado em 2026-05-04: era 100% mock useData(). Agora real:
 *   - profiles (perfil base)
 *   - staff_members (on_duty + tasks)
 *   - staff_performance (score + level + trend + history)
 *   - staff_shifts (turnos)
 *   - staff_certifications (certificações + alertas vencimento)
 *   - emergency_contacts (contatos de emergência)
 *
 * Tabs: Perfil · Turnos · Certificações · Emergência
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, User, Mail, Phone, Shield, Clock, Award, AlertCircle,
  CheckCircle2, AlertTriangle, CalendarDays, TrendingUp, TrendingDown,
  Minus, Save,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Profile = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string
  staff_role: string | null
  avatar: string | null
  active: boolean
  property_id: string | null
}

type StaffMember = {
  id: string
  on_duty: boolean
  tasks_today: number
  tasks_completed: number
}

type StaffPerformance = {
  current_score: number
  level: 'excellent' | 'good' | 'watch' | 'critical'
  trend: number
  monthly_history: Array<{ month: string; score: number }>
  strengths: string[]
  improvements: string[]
}

type Shift = {
  id: string
  starts_at: string
  ends_at: string
  role: string | null
  status: string
  notes: string | null
}

type Certification = {
  id: string
  name: string
  issuer: string | null
  issued_at: string | null
  expires_at: string | null
  notes: string | null
}

type EmergencyContact = {
  id: string
  name: string
  relationship: string | null
  phone: string
  email: string | null
  is_primary: boolean
}

const STAFF_ROLE_LABEL: Record<string, string> = {
  housekeeper: 'Camareira', chef: 'Chef', receptionist: 'Recepcionista',
  manager: 'Gerente', maintenance: 'Manutenção', pool_tech: 'Piscina',
  gardener: 'Jardim', security: 'Segurança', driver: 'Motorista', general: 'Geral',
}

const SHIFT_STATUS_LABEL: Record<string, string> = {
  scheduled: 'Agendado', confirmed: 'Confirmado', completed: 'Concluído',
  no_show: 'Faltou', cancelled: 'Cancelado',
}

type Tab = 'profile' | 'shifts' | 'certifications' | 'emergency'

export default function StaffDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const staffId = typeof params.id === 'string' ? params.id : ''

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<Tab>('profile')

  const [profile, setProfile] = useState<Profile | null>(null)
  const [member, setMember] = useState<StaffMember | null>(null)
  const [perf, setPerf] = useState<StaffPerformance | null>(null)
  const [shifts, setShifts] = useState<Shift[]>([])
  const [certs, setCerts] = useState<Certification[]>([])
  const [contacts, setContacts] = useState<EmergencyContact[]>([])

  // edit form (profile tab)
  const [editName, setEditName] = useState('')
  const [editPhone, setEditPhone] = useState('')
  const [editEmail, setEditEmail] = useState('')

  const load = useCallback(async () => {
    if (!staffId || !propertyId) return
    setLoading(true)
    try {
      const [pRes, mRes, perfRes, sRes, cRes, eRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', staffId).single(),
        supabase.from('staff_members').select('*').eq('id', staffId).maybeSingle(),
        supabase.from('staff_performance').select('*').eq('staff_id', staffId).maybeSingle(),
        supabase.from('staff_shifts').select('*').eq('staff_id', staffId)
          .order('starts_at', { ascending: false }).limit(20),
        supabase.from('staff_certifications').select('*').eq('staff_id', staffId)
          .order('expires_at', { ascending: true, nullsFirst: false }),
        supabase.from('emergency_contacts').select('*').eq('staff_id', staffId)
          .order('is_primary', { ascending: false }),
      ])
      if (pRes.data) {
        const p = pRes.data as Profile
        setProfile(p)
        setEditName(p.name ?? '')
        setEditPhone(p.phone ?? '')
        setEditEmail(p.email ?? '')
      }
      if (mRes.data) setMember(mRes.data as StaffMember)
      if (perfRes.data) setPerf(perfRes.data as StaffPerformance)
      if (sRes.data) setShifts(sRes.data as Shift[])
      if (cRes.data) setCerts(cRes.data as Certification[])
      if (eRes.data) setContacts(eRes.data as EmergencyContact[])
    } finally {
      setLoading(false)
    }
  }, [staffId, propertyId])

  usePageBootstrap(load, setLoading)

  async function saveProfile() {
    if (!profile) return
    if (!editName.trim()) { toast.error(tt('staff.nameRequired', 'Nome obrigatório')); return }
    setBusy(true)
    const { error } = await supabase.from('profiles').update({
      name: editName.trim(),
      phone: editPhone.trim() || null,
      email: editEmail.trim() || null,
    }).eq('id', profile.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('staff.saved', 'Perfil atualizado'))
    await load()
  }

  async function toggleDuty() {
    if (!member) return
    setBusy(true)
    const { error } = await supabase.from('staff_members')
      .update({ on_duty: !member.on_duty }).eq('id', member.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(!member.on_duty ? tt('staff.markedOnDuty', 'Em serviço') : tt('staff.markedOffDuty', 'Fora de serviço'))
    await load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title={tt('staff.title', 'Equipe')} />
        <div className="mx-auto max-w-4xl px-4 md:px-8 py-8 space-y-5" aria-busy="true">
          <div className="h-44 rounded-[20px] skeleton-shimmer" />
          <div className="h-11 w-96 max-w-full rounded-full skeleton-shimmer" />
          <div className="h-64 rounded-[20px] skeleton-shimmer" />
          <p className="mono-label text-center">{tt('common.loading', 'Carregando…')}</p>
        </div>
      </div>
    )
  }

  if (!profile) {
    return (
      <div className="page-enter">
        <Header title={tt('staff.title', 'Equipe')} />
        <div className="mx-auto max-w-4xl px-4 md:px-8 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<User size={28} strokeWidth={1.5} />}
              title={tt('staff.notFound', 'Membro não encontrado.')}
              action={
                <Link href="/manager/staff" className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} />
                  {tt('staff.backToList', 'Voltar pra equipe')}
                </Link>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const futureShifts = shifts.filter(s => new Date(s.starts_at) >= new Date())
  const pastShifts = shifts.filter(s => new Date(s.starts_at) < new Date())

  return (
    <div className="page-enter">
      <Header title={profile.name} />
      <div className="mx-auto max-w-4xl px-4 md:px-8 py-8 space-y-5">
        <Link
          href="/manager/staff"
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3"
        >
          <ArrowLeft size={13} strokeWidth={1.5} />
          {tt('staff.title', 'Equipe')}
        </Link>

        {/* Hero */}
        <Reveal>
        <div className="glass-strong liquid-edge rounded-[28px] p-5 md:p-7">
          <div className="flex items-start gap-5 flex-wrap">
            <div className="relative flex-shrink-0">
              {profile.avatar ? (
                <img
                  src={profile.avatar}
                  alt={profile.name}
                  className={cn('w-20 h-20 rounded-full object-cover ring-2 ring-offset-[3px] ring-offset-transparent',
                    member?.on_duty ? 'ring-sage-300' : 'ring-bone-300/60')}
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                />
              ) : (
                <div className={cn('w-20 h-20 rounded-full bg-sage-100 flex items-center justify-center text-sage-700 font-display text-[28px] ring-2 ring-offset-[3px] ring-offset-transparent',
                  member?.on_duty ? 'ring-sage-300' : 'ring-bone-300/60')}>
                  {profile.name.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase()}
                </div>
              )}
              {member?.on_duty && (
                <span className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[color:var(--color-canvas)] status-dot-green" aria-hidden />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="kicker">{STAFF_ROLE_LABEL[profile.staff_role ?? 'general']}</p>
              <h1 className="font-display text-ink-700 text-[32px] md:text-[40px] leading-[1.02] tracking-[-0.025em] mt-1.5">
                {profile.name}
              </h1>
              <div className="flex items-center gap-2 mt-3 flex-wrap">
                <span className={cn(
                  'inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border',
                  member?.on_duty ? 'bg-sage-50 text-sage-700 border-sage-200' : 'bg-bone-100 text-ink-400 border-cc-border',
                )}>
                  <span className={cn('w-1.5 h-1.5 rounded-full', member?.on_duty ? 'bg-sage-500 animate-pulse-gentle' : 'bg-ink-300')} />
                  {member?.on_duty ? tt('staff.onDuty', 'Em serviço') : tt('staff.offDuty', 'Fora')}
                </span>
                {(member?.tasks_today ?? 0) > 0 && (
                  <span className="font-mono text-[11px] text-ink-500 tabular-nums">
                    {member?.tasks_completed}/{member?.tasks_today} {tt('staff.tasksToday', 'tarefas hoje')}
                  </span>
                )}
              </div>
            </div>
            <button
              onClick={toggleDuty}
              disabled={busy}
              className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs"
            >
              {member?.on_duty ? tt('staff.markOff', 'Marcar fora') : tt('staff.markOn', 'Marcar em serviço')}
            </button>
          </div>

          {/* Performance summary inline */}
          {perf && (
            <div className="mt-5 pt-5 border-t border-cc-border flex items-center gap-5 flex-wrap">
              <div>
                <p className="kicker !text-[10px]">
                  {tt('staff.score', 'Score')}
                </p>
                <CountUp value={Number(perf.current_score) || 0} className="block font-display text-[34px] leading-none text-ink-700 tabular-nums mt-1.5" />
              </div>
              <div className="h-10 w-px bg-cc-border opacity-60" />
              <div>
                <p className="kicker !text-[10px]">
                  {tt('staff.level', 'Nível')}
                </p>
                <p className={cn('text-sm font-medium mt-1.5 inline-flex items-center gap-1.5',
                  perf.level === 'excellent' || perf.level === 'good' ? 'text-sage-700'
                    : perf.level === 'critical' ? 'text-status-alert-text' : 'text-status-attention-text',
                )}>
                  {perf.level === 'excellent' ? <Award size={13} strokeWidth={1.5} /> :
                   perf.level === 'good' ? <CheckCircle2 size={13} strokeWidth={1.5} /> :
                   perf.level === 'watch' ? <AlertTriangle size={13} strokeWidth={1.5} /> :
                                            <AlertCircle size={13} strokeWidth={1.5} />}
                  {perf.level === 'excellent' ? 'Excelente' :
                   perf.level === 'good' ? 'Boa' :
                   perf.level === 'watch' ? 'Atenção' : 'Crítico'}
                </p>
              </div>
              <div className="h-10 w-px bg-cc-border opacity-60" />
              <div>
                <p className="kicker !text-[10px]">
                  {tt('staff.trend', 'Tendência')}
                </p>
                <p className={cn('text-sm font-medium mt-1.5 inline-flex items-center gap-1 font-mono tabular-nums',
                  perf.trend > 0 ? 'text-sage-700' : perf.trend < 0 ? 'text-status-alert-text' : 'text-ink-400',
                )}>
                  {perf.trend > 0 ? <TrendingUp size={13} strokeWidth={1.5} />
                    : perf.trend < 0 ? <TrendingDown size={13} strokeWidth={1.5} />
                    : <Minus size={13} strokeWidth={1.5} />}
                  {perf.trend > 0 ? '+' : ''}{perf.trend} pts
                </p>
              </div>
            </div>
          )}
        </div>
        </Reveal>

        {/* Tabs */}
        <div className="flex items-center gap-1 p-1 glass-subtle !rounded-full w-max max-w-full overflow-x-auto" role="tablist">
          {([
            { id: 'profile' as Tab, label: tt('staff.tab.profile', 'Perfil'), icon: <User size={12} strokeWidth={1.5} /> },
            { id: 'shifts' as Tab, label: tt('staff.tab.shifts', 'Turnos'), icon: <CalendarDays size={12} strokeWidth={1.5} />, badge: futureShifts.length },
            { id: 'certifications' as Tab, label: tt('staff.tab.certs', 'Certificações'), icon: <Shield size={12} strokeWidth={1.5} />, badge: certs.length },
            { id: 'emergency' as Tab, label: tt('staff.tab.emergency', 'Emergência'), icon: <Phone size={12} strokeWidth={1.5} />, badge: contacts.length },
          ]).map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              role="tab"
              aria-selected={tab === t.id}
              className={cn(
                'relative px-3.5 py-2 text-xs rounded-full whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                tab === t.id ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
              )}
            >
              {tab === t.id && (
                <ActivePill layoutId="staff-detail-tab" className="mh-nav-pill" />
              )}
              <span className="relative inline-flex items-center gap-1.5">
                {t.icon}
                {t.label}
                {t.badge !== undefined && t.badge > 0 && (
                  <span className={cn('px-1.5 py-px rounded-full font-mono text-[10px] tabular-nums',
                    tab === t.id ? 'bg-sage-100 text-sage-700' : 'bg-bone-200 text-ink-500',
                  )}>{t.badge}</span>
                )}
              </span>
            </button>
          ))}
        </div>

        {/* Profile tab */}
        {tab === 'profile' && (
          <div className="card-luxury p-5 md:p-6 space-y-4 animate-fade-in">
            <h2 className="font-display text-xl text-ink-700">
              {tt('staff.profileTitle', 'Dados do perfil')}
            </h2>
            <Field label={tt('staff.fieldName', 'Nome')} icon={<User size={13} strokeWidth={1.5} />}>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="input !py-2.5 !text-sm"
              />
            </Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label={tt('staff.fieldEmail', 'Email')} icon={<Mail size={13} strokeWidth={1.5} />}>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="input !py-2.5 !text-sm"
                />
              </Field>
              <Field label={tt('staff.fieldPhone', 'Telefone')} icon={<Phone size={13} strokeWidth={1.5} />}>
                <input
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="input !py-2.5 !text-sm"
                />
              </Field>
            </div>
            <div className="flex justify-end pt-2">
              <button
                onClick={saveProfile}
                disabled={busy}
                className="cc-btn-primary"
              >
                <Save size={14} strokeWidth={1.5} />
                {busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}
              </button>
            </div>
          </div>
        )}

        {/* Shifts tab */}
        {tab === 'shifts' && (
          <div className="space-y-3 animate-fade-in">
            <SectionTitle>
              {tt('staff.upcomingShifts', 'Próximos turnos')} ({futureShifts.length})
            </SectionTitle>
            {futureShifts.length === 0 ? (
              <EmptyHint>{tt('staff.noShifts', 'Nenhum turno agendado.')}</EmptyHint>
            ) : (
              <div className="card-luxury divide-y divide-cc-border overflow-hidden">
                {futureShifts.map(s => <ShiftRow key={s.id} shift={s} />)}
              </div>
            )}
            {pastShifts.length > 0 && (
              <>
                <SectionTitle className="mt-5">
                  {tt('staff.pastShifts', 'Histórico')} ({pastShifts.length})
                </SectionTitle>
                <div className="card-luxury divide-y divide-cc-border overflow-hidden">
                  {pastShifts.slice(0, 10).map(s => <ShiftRow key={s.id} shift={s} past />)}
                </div>
              </>
            )}
          </div>
        )}

        {/* Certifications tab */}
        {tab === 'certifications' && (
          <div className="space-y-2 animate-fade-in">
            {certs.length === 0 ? (
              <EmptyHint>{tt('staff.noCerts', 'Nenhuma certificação cadastrada.')}</EmptyHint>
            ) : (
              <div className="card-luxury divide-y divide-cc-border overflow-hidden">
                {certs.map(c => <CertRow key={c.id} cert={c} />)}
              </div>
            )}
          </div>
        )}

        {/* Emergency tab */}
        {tab === 'emergency' && (
          <div className="space-y-2 animate-fade-in">
            {contacts.length === 0 ? (
              <EmptyHint>{tt('staff.noEmergency', 'Nenhum contato de emergência cadastrado.')}</EmptyHint>
            ) : (
              <div className="card-luxury divide-y divide-cc-border overflow-hidden">
                {contacts.map(c => <EmergencyRow key={c.id} contact={c} />)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function Field({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label inline-flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      {children}
    </label>
  )
}

function SectionTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <h2 className={cn('kicker', className)}>
      {children}
    </h2>
  )
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <div className="card-luxury px-6 py-10 text-center">
      <p className="font-display text-xl text-ink-700">{children}</p>
    </div>
  )
}

function ShiftRow({ shift, past }: { shift: Shift; past?: boolean }) {
  const start = new Date(shift.starts_at)
  const end = new Date(shift.ends_at)
  const dateStr = start.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short', day: '2-digit', month: 'short' })
  const timeStr = `${start.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })} → ${end.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`

  return (
    <div className={cn('px-4 py-3.5 flex items-center gap-3 transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5', past && 'opacity-70')}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bone-100 text-ink-400">
        <Clock size={14} strokeWidth={1.5} />
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-sm text-ink-700 font-medium first-letter:uppercase">{dateStr}</div>
        <div className="text-[11px] text-ink-500 font-mono tabular-nums">{timeStr}</div>
        {shift.role && <div className="mono-label mt-0.5">{shift.role}</div>}
      </div>
      <span className={cn(
        'text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap',
        shift.status === 'confirmed' || shift.status === 'completed' ? 'bg-sage-50 text-sage-700 border-sage-200' :
        shift.status === 'no_show' ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border' :
        shift.status === 'cancelled' ? 'bg-bone-100 text-ink-400 border-cc-border line-through' :
        'bg-bone-100 text-ink-500 border-cc-border',
      )}>
        {SHIFT_STATUS_LABEL[shift.status] ?? shift.status}
      </span>
    </div>
  )
}

function CertRow({ cert }: { cert: Certification }) {
  const expires = cert.expires_at ? new Date(cert.expires_at) : null
  const expiresIn = expires ? Math.floor((expires.getTime() - Date.now()) / 86400000) : null
  const isExpired = expiresIn !== null && expiresIn < 0
  const isExpiring = expiresIn !== null && expiresIn >= 0 && expiresIn <= 30

  return (
    <div className={cn('px-4 py-3.5 flex items-start gap-3', isExpired && 'bg-status-alert-soft')}>
      <Shield size={14} strokeWidth={1.5} className={cn(
        'flex-shrink-0 mt-0.5',
        isExpired ? 'text-status-alert-text' : isExpiring ? 'text-status-attention-text' : 'text-sage-600',
      )} />
      <div className="flex-1 min-w-0">
        <div className="text-sm text-ink-700 font-medium">{cert.name}</div>
        {cert.issuer && <div className="text-[11px] text-ink-500">{cert.issuer}</div>}
        {expires && (
          <div className={cn(
            'font-mono text-[11px] mt-1 inline-flex items-center gap-1 tabular-nums',
            isExpired ? 'text-status-alert-text font-medium' : isExpiring ? 'text-status-attention-text' : 'text-ink-400',
          )}>
            {isExpired && <AlertCircle size={11} strokeWidth={1.5} />}
            {isExpired
              ? `Vencida há ${Math.abs(expiresIn!)} dias`
              : isExpiring
              ? `Vence em ${expiresIn} dias`
              : `Vence ${expires.toLocaleDateString(getBcpLocaleNow())}`}
          </div>
        )}
      </div>
    </div>
  )
}

function EmergencyRow({ contact }: { contact: EmergencyContact }) {
  return (
    <div className="px-4 py-3.5 flex items-start gap-3">
      <Phone size={14} strokeWidth={1.5} className="text-ink-400 flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm text-ink-700 font-medium">{contact.name}</span>
          {contact.is_primary && (
            <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-sage-200 bg-sage-50 text-sage-700">
              Principal
            </span>
          )}
        </div>
        {contact.relationship && (
          <div className="text-[11px] text-ink-500">{contact.relationship}</div>
        )}
        <div className="flex items-center gap-3 mt-1">
          <a href={`tel:${contact.phone}`} className="text-[12px] text-sage-700 hover:underline font-mono tabular-nums">
            {contact.phone}
          </a>
          {contact.email && (
            <a href={`mailto:${contact.email}`} className="text-[11px] text-ink-500 hover:underline">
              {contact.email}
            </a>
          )}
        </div>
      </div>
    </div>
  )
}

/** Pílula ativa que desliza entre abas (sem animação em FX lite / reduced motion). */
function ActivePill({ layoutId, className }: { layoutId: string; className: string }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.span
      layoutId={layoutId}
      className={`absolute inset-0 rounded-full ${className}`}
      transition={mode === 'lite' || reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}
