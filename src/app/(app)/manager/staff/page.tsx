'use client'

/**
 * /manager/staff · lista da equipe.
 *
 * Refatorado em 2026-05-04: era 100% mock useData(). Agora real:
 *   - profiles (nome, email, role, staff_role, avatar)
 *   - staff_members (on_duty, tasks_today, tasks_completed)
 *   - staff_performance (current_score, level, trend)
 *   - LEFT JOIN pra perf opcional
 *
 * Ações persistem em UPDATE: toggle on_duty, deactivate (soft delete).
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  Award, AlertCircle, AlertTriangle, CheckCircle2, ChevronRight,
  Plus, Search, Users, X, TrendingUp, TrendingDown, Minus, CalendarDays, Clock,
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
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { cn } from '@/lib/utils'

type StaffRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string
  staff_role: string | null
  avatar: string | null
  active: boolean
  // staff_members fields (joined)
  on_duty: boolean
  tasks_today: number
  tasks_completed: number
  // staff_performance fields (joined, optional)
  current_score: number | null
  level: 'excellent' | 'good' | 'watch' | 'critical' | null
  trend: number | null
}

const STAFF_ROLE_LABEL: Record<string, string> = {
  housekeeper: 'Camareira',
  chef: 'Chef',
  receptionist: 'Recepcionista',
  manager: 'Gerente',
  maintenance: 'Manutenção',
  pool_tech: 'Piscina',
  gardener: 'Jardim',
  security: 'Segurança',
  driver: 'Motorista',
  general: 'Geral',
}

const LEVEL_TONE: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
  excellent: { label: 'Excelente', cls: 'bg-sage-50 text-sage-700 border-sage-200', icon: <Award size={11} strokeWidth={1.5} /> },
  good:      { label: 'Boa',       cls: 'bg-sage-50 text-sage-700 border-sage-200', icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  watch:     { label: 'Atenção',   cls: 'bg-clay-50 text-clay-600 border-clay-200', icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
  critical:  { label: 'Crítico',   cls: 'bg-status-alert-soft text-status-alert-text border-status-alert-border', icon: <AlertCircle size={11} strokeWidth={1.5} /> },
}

function ScoreDot({ score }: { score: number | null }) {
  if (score === null) return null
  const cls =
    score >= 85 ? 'bg-sage-700' :
    score >= 70 ? 'bg-sage-500' :
    score >= 55 ? 'bg-clay-400' : 'bg-clay-600'
  return (
    <div className="inline-flex items-center gap-1 text-xs">
      <span className={cn('w-2 h-2 rounded-full', cls)} />
      <span className="tabular-nums font-medium text-ink-700">{score}</span>
    </div>
  )
}

export default function StaffListPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [staff, setStaff] = useState<StaffRow[]>([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'on_duty' | 'off_duty'>('all')
  const [showAdd, setShowAdd] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      // Buscamos profiles + LEFT JOIN com staff_members + staff_performance
      const { data, error } = await supabase
        .from('profiles')
        .select(`
          id, name, email, phone, role, staff_role, avatar, active,
          staff_members!inner(on_duty, tasks_today, tasks_completed),
          staff_performance(current_score, level, trend)
        `)
        .eq('property_id', propertyId)
        .eq('active', true)
        .neq('role', 'guest')
        .order('name')
      if (error) { toast.error(error.message); return }
      const rows: StaffRow[] = (data ?? []).map((r: any) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone,
        role: r.role,
        staff_role: r.staff_role,
        avatar: r.avatar,
        active: r.active,
        on_duty: r.staff_members?.[0]?.on_duty ?? r.staff_members?.on_duty ?? false,
        tasks_today: r.staff_members?.[0]?.tasks_today ?? r.staff_members?.tasks_today ?? 0,
        tasks_completed: r.staff_members?.[0]?.tasks_completed ?? r.staff_members?.tasks_completed ?? 0,
        current_score: r.staff_performance?.[0]?.current_score ?? r.staff_performance?.current_score ?? null,
        level: r.staff_performance?.[0]?.level ?? r.staff_performance?.level ?? null,
        trend: r.staff_performance?.[0]?.trend ?? r.staff_performance?.trend ?? null,
      }))
      setStaff(rows)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function toggleDuty(s: StaffRow) {
    setBusyId(s.id)
    const { error } = await supabase
      .from('staff_members')
      .update({ on_duty: !s.on_duty })
      .eq('id', s.id)
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    toast.success(!s.on_duty ? `${s.name.split(' ')[0]} entrou em serviço` : `${s.name.split(' ')[0]} fora de serviço`)
    await load()
  }

  async function deactivate(s: StaffRow) {
    const ok = await confirm({
      title: tt('staff.deactivateTitle', `Desativar ${s.name}?`),
      description: tt('staff.deactivateDesc', 'O perfil fica oculto da lista e não recebe novas atribuições. Pode reativar depois pelo admin.'),
      confirmLabel: tt('staff.deactivateAction', 'Desativar'),
      variant: 'danger',
    })
    if (!ok) return
    setBusyId(s.id)
    const { error } = await supabase
      .from('profiles')
      .update({ active: false })
      .eq('id', s.id)
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    toast.success(tt('staff.deactivated', 'Membro desativado'))
    await load()
  }

  const filtered = staff.filter(s => {
    if (filter === 'on_duty' && !s.on_duty) return false
    if (filter === 'off_duty' && s.on_duty) return false
    if (search) {
      const q = search.toLowerCase()
      return s.name.toLowerCase().includes(q) ||
             (s.email ?? '').toLowerCase().includes(q) ||
             STAFF_ROLE_LABEL[s.staff_role ?? '']?.toLowerCase().includes(q)
    }
    return true
  })

  const counts = {
    total: staff.length,
    onDuty: staff.filter(s => s.on_duty).length,
    excellent: staff.filter(s => s.level === 'excellent').length,
    needsAttention: staff.filter(s => s.level === 'watch' || s.level === 'critical').length,
  }

  return (
    <div className="page-enter">
      <Header title={tt('staff.title', 'Equipe')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">Pessoas · equipe</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
              {tt('staff.title', 'Equipe')}
            </h1>
            <p className="text-sm text-ink-400 mt-2">
              <span className="font-mono tabular-nums">{counts.total}</span> {counts.total === 1 ? tt('staff.member', 'membro') : tt('staff.members', 'membros')}
              {' · '}
              <span className="font-mono tabular-nums">{counts.onDuty}</span> {tt('staff.onDutyNow', 'em serviço agora')}
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Link href="/manager/staff/schedule" className="cc-btn-secondary">
              <CalendarDays size={14} strokeWidth={1.5} />
              {tt('staff.schedule', 'Escala')}
            </Link>
            <Link href="/manager/staff/time-clock" className="cc-btn-secondary">
              <Clock size={14} strokeWidth={1.5} />
              {tt('staff.timeClock', 'Ponto')}
            </Link>
            <button onClick={() => setShowAdd(true)} className="cc-btn-primary">
              <Plus size={14} strokeWidth={1.5} />
              {tt('staff.addMember', 'Novo membro')}
            </button>
          </div>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Kpi label={tt('staff.kpi.total', 'Total ativos')} value={counts.total} />
          <Kpi label={tt('staff.kpi.onDuty', 'Em serviço')} value={counts.onDuty} tone="ok" />
          <Kpi label={tt('staff.kpi.excellent', 'Excelentes')} value={counts.excellent} tone="ok" />
          <Kpi label={tt('staff.kpi.attention', 'Precisam atenção')} value={counts.needsAttention} tone={counts.needsAttention > 0 ? 'alert' : 'mute'} />
        </div>

        {/* Toolbar */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 glass-subtle !rounded-full max-w-full overflow-x-auto" role="tablist">
            {([
              { id: 'all' as const, label: `${tt('common.all', 'Todos')} (${counts.total})` },
              { id: 'on_duty' as const, label: `${tt('staff.onDuty', 'Em serviço')} (${counts.onDuty})` },
              { id: 'off_duty' as const, label: `${tt('staff.offDuty', 'Fora')} (${counts.total - counts.onDuty})` },
            ]).map(f => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                role="tab"
                aria-selected={filter === f.id}
                className={cn(
                  'relative px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                  filter === f.id ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
                )}
              >
                {filter === f.id && (
                  <ActivePill layoutId="staff-filter" className="mh-nav-pill" />
                )}
                <span className="relative">{f.label}</span>
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400 z-10 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={tt('staff.searchPlaceholder', 'Buscar por nome, email, função…')}
              className="input !rounded-full !pl-9 !py-2 !text-sm"
            />
          </div>
        </div>

        {/* Lista */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3" aria-busy="true">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-40 rounded-[20px] skeleton-shimmer" />)}
            <p className="mono-label text-center md:col-span-2 lg:col-span-3">{tt('common.loading', 'Carregando…')}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Users size={28} strokeWidth={1.5} />}
              title={staff.length === 0
                ? tt('staff.empty.noTeam', 'Nenhum membro cadastrado.')
                : tt('staff.empty.noMatch', 'Nenhum membro com esses filtros.')}
              action={staff.length === 0 ? (
                <button onClick={() => setShowAdd(true)} className="cc-btn-secondary">
                  <Plus size={14} strokeWidth={1.5} />
                  {tt('staff.addFirst', 'Adicionar primeiro membro')}
                </button>
              ) : undefined}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map(s => (
              <Link
                key={s.id}
                href={`/manager/staff/${s.id}`}
                className={cn(
                  'card-luxury p-4 md:p-5 hover-lift cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-400/60',
                  busyId === s.id && 'opacity-50',
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="relative flex-shrink-0">
                    {s.avatar ? (
                      <img
                        src={s.avatar}
                        alt={s.name}
                        className={cn('w-12 h-12 rounded-full object-cover ring-2 ring-offset-2 ring-offset-transparent',
                          s.on_duty ? 'ring-sage-300' : 'ring-bone-300/60')}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                    ) : (
                      <div className={cn('w-12 h-12 rounded-full glass-subtle !rounded-full flex items-center justify-center text-sage-700 font-display text-lg ring-2 ring-offset-2 ring-offset-transparent',
                        s.on_duty ? 'ring-sage-300' : 'ring-bone-300/60')}>
                        {s.name.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase()}
                      </div>
                    )}
                    {s.on_duty && (
                      <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[color:var(--color-canvas)] status-dot-green" aria-hidden />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-display text-lg leading-tight text-ink-700 truncate">{s.name}</p>
                        <p className="mono-label truncate mt-0.5">
                          {STAFF_ROLE_LABEL[s.staff_role ?? 'general']}
                        </p>
                      </div>
                      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-600 group-hover:translate-x-0.5 transition-transform duration-mh-base ease-mh flex-shrink-0 mt-1" />
                    </div>

                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full border',
                          s.on_duty ? 'bg-sage-50 text-sage-700 border-sage-200' : 'bg-bone-100 text-ink-400 border-cc-border',
                        )}
                      >
                        <span className={cn('w-1.5 h-1.5 rounded-full', s.on_duty ? 'bg-sage-500 animate-pulse-gentle' : 'bg-ink-300')} />
                        {s.on_duty ? tt('staff.onDuty', 'Em serviço') : tt('staff.offDuty', 'Fora')}
                      </span>

                      {s.level && (
                        <span className={cn(
                          'inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full border',
                          LEVEL_TONE[s.level].cls,
                        )}>
                          {LEVEL_TONE[s.level].icon}
                          {LEVEL_TONE[s.level].label}
                        </span>
                      )}

                      {s.trend !== null && s.trend !== 0 && (
                        <span className={cn(
                          'inline-flex items-center gap-0.5 font-mono text-[10px] tabular-nums',
                          s.trend > 0 ? 'text-sage-700' : 'text-status-alert-text',
                        )}>
                          {s.trend > 0 ? <TrendingUp size={10} strokeWidth={1.5} />
                            : s.trend < 0 ? <TrendingDown size={10} strokeWidth={1.5} />
                            : <Minus size={10} strokeWidth={1.5} />}
                          {s.trend > 0 ? '+' : ''}{s.trend}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 mt-2.5 font-mono text-[11px] text-ink-500">
                      {s.current_score !== null && <ScoreDot score={s.current_score} />}
                      {(s.tasks_today ?? 0) > 0 && (
                        <span className="tabular-nums">
                          {s.tasks_completed}/{s.tasks_today} {tt('staff.tasksToday', 'tarefas hoje')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Action row (não navega) */}
                <div className="flex items-center gap-1 mt-4 pt-3 border-t border-cc-border -mx-1">
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleDuty(s) }}
                    disabled={busyId === s.id}
                    className="text-[11px] px-2 py-1 rounded-full text-ink-500 hover:text-sage-700 hover:bg-sage-500/10 disabled:opacity-50 transition-colors duration-mh-fast ease-mh"
                  >
                    {s.on_duty ? tt('staff.markOff', 'Marcar fora de serviço') : tt('staff.markOn', 'Marcar em serviço')}
                  </button>
                  <span className="text-ink-300">·</span>
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); deactivate(s) }}
                    disabled={busyId === s.id}
                    className="text-[11px] px-2 py-1 rounded-full text-ink-400 hover:text-alert-soft hover:bg-alert-soft/10 disabled:opacity-50 transition-colors duration-mh-fast ease-mh"
                  >
                    {tt('staff.deactivate', 'Desativar')}
                  </button>
                </div>
              </Link>
            ))}
          </div>
        )}

        {/* Add member modal */}
        <AddStaffModal
          open={showAdd}
          onClose={() => setShowAdd(false)}
          onAdded={async () => { setShowAdd(false); await load() }}
          propertyId={propertyId}
        />

        <ConfirmHost />
      </div>
    </div>
  )
}

function Kpi({ label, value, tone = 'default' }: { label: string; value: number; tone?: 'default' | 'ok' | 'alert' | 'mute' }) {
  const cls = tone === 'ok' ? 'text-sage-700'
    : tone === 'alert' ? 'text-status-alert-text'
    : tone === 'mute' ? 'text-ink-400'
    : 'text-ink-700'
  return (
    <div className={cn('card-luxury p-4 md:p-5', tone === 'alert' && '!border-status-alert-border')}>
      <p className="kicker !text-[10px]">{label}</p>
      <CountUp value={value} className={cn('block font-display text-[30px] leading-none mt-2.5 tabular-nums', cls)} />
    </div>
  )
}

function AddStaffModal({
  open, onClose, onAdded, propertyId,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  propertyId: string | undefined
}) {
  const { tt } = useTheme()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [staffRole, setStaffRole] = useState('general')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!name.trim()) { toast.error(tt('staff.nameRequired', 'Nome é obrigatório')); return }
    if (!propertyId) { toast.error('Sem property'); return }
    setBusy(true)
    const id = `staff-${Date.now()}`
    // 1) profile
    const { error: e1 } = await supabase.from('profiles').insert({
      id,
      name: name.trim(),
      email: email.trim() || null,
      phone: phone.trim() || null,
      role: 'staff',
      staff_role: staffRole,
      property_id: propertyId,
      active: true,
    })
    if (e1) { setBusy(false); toast.error(e1.message); return }
    // 2) staff_members
    const { error: e2 } = await supabase.from('staff_members').insert({
      id,
      property_id: propertyId,
      on_duty: true,
      tasks_today: 0,
      tasks_completed: 0,
    })
    setBusy(false)
    if (e2) { toast.error(e2.message); return }
    toast.success(tt('staff.added', `${name.split(' ')[0]} adicionado`))
    setName(''); setEmail(''); setPhone(''); setStaffRole('general')
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('staff.addMember', 'Novo membro')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={busy}
            className="cc-btn-ghost"
          >
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !name.trim()}
            className="cc-btn-primary"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('staff.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label={tt('staff.fieldName', 'Nome')}>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Maria Silva"
            autoFocus
            className="input !py-2.5 !text-sm"
          />
        </Field>
        <Field label={tt('staff.fieldRole', 'Função')}>
          <select
            value={staffRole}
            onChange={(e) => setStaffRole(e.target.value)}
            className="input !py-2.5 !text-sm"
          >
            {Object.entries(STAFF_ROLE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('staff.fieldEmail', 'Email')}>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="maria@hotel.com"
              className="input !py-2.5 !text-sm"
            />
          </Field>
          <Field label={tt('staff.fieldPhone', 'Telefone')}>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+55 21 9..."
              className="input !py-2.5 !text-sm"
            />
          </Field>
        </div>
        <p className="text-[11px] text-ink-400 pt-1">
          {tt('staff.addHint', 'O acesso ao sistema é criado depois pelo gerente via admin (login + senha).')}
        </p>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
    </label>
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
