'use client'

import { useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useChartColors } from '@/lib/useChartColors'
import { useData } from '@/contexts/DataContext'
import { getStaffRoleLabel, cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { EmptyState } from '@/components/shared/EmptyState'
import {
  CheckCircle2, TrendingUp, TrendingDown, Minus,
  Star, AlertTriangle, ArrowLeft, Users,
  Award, UserX, GraduationCap, AlertCircle, Gift, ChevronRight, Camera,
  Plus, X, Trash2, CalendarDays,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { PerformanceLevel } from '@/lib/types'

const levelConfig: Record<PerformanceLevel, { tKey: string; color: string; bg: string; icon: React.ReactNode }> = {
  excellent: { tKey: 'staff.excellent', color: 'text-status-ready-text', bg: 'bg-status-ready-soft border-status-ready-border', icon: <Award size={14} strokeWidth={1.5} className="text-status-ready" /> },
  good: { tKey: 'staff.good', color: 'text-sage-700', bg: 'bg-sage-50 border-sage-200', icon: <CheckCircle2 size={14} strokeWidth={1.5} className="text-sage-600" /> },
  watch: { tKey: 'staff.watch', color: 'text-status-attention-text', bg: 'bg-status-attention-soft border-status-attention-border', icon: <AlertTriangle size={14} strokeWidth={1.5} className="text-status-attention" /> },
  critical: { tKey: 'staff.critical', color: 'text-status-alert-text', bg: 'bg-status-alert-soft border-status-alert-border', icon: <AlertCircle size={14} strokeWidth={1.5} className="text-status-alert" /> },
}

const suggestionIcon: Record<string, React.ReactNode> = {
  reward: <Gift size={16} strokeWidth={1.5} className="text-status-ready" />,
  training: <GraduationCap size={16} strokeWidth={1.5} className="text-status-progress" />,
  warning: <AlertTriangle size={16} strokeWidth={1.5} className="text-status-attention" />,
  replacement: <UserX size={16} strokeWidth={1.5} className="text-status-alert" />,
}

const suggestionBg: Record<string, string> = {
  reward: 'bg-status-ready-soft border-status-ready-border',
  training: 'bg-status-progress-soft border-status-progress-border',
  warning: 'bg-status-attention-soft border-status-attention-border',
  replacement: 'bg-status-alert-soft border-status-alert-border',
}

function ScoreRing({ score, size = 48 }: { score: number; size?: number }) {
  const radius = (size - 6) / 2
  const circumference = 2 * Math.PI * radius
  const offset = circumference - (score / 100) * circumference
  const color = score >= 85 ? '#22C55E' : score >= 70 ? '#3D7C6F' : score >= 55 ? '#EAB308' : '#EF4444'

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#E8E0D4" strokeWidth={3} />
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={offset} className="transition-all duration-700" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xs font-bold text-ink-600">{score}</span>
    </div>
  )
}

export default function StaffPage() {
  const { t } = useTheme()
  const chartColors = useChartColors()
  const { formatRelative } = useLocalizedFormatters()
  const { staff: staffMembers, addStaffMember, removeStaffMember, updateStaffMember, staffPerformance } = useData()
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'team' | 'performance'>('team')
  const [showAddForm, setShowAddForm] = useState(false)
  const [newStaff, setNewStaff] = useState({ name: '', role: 'general' as string, email: '', phone: '' })

  const handleAddStaff = () => {
    if (!newStaff.name.trim()) { toast.error(t('staff.fillName')); return }
    addStaffMember({
      id: `staff-new-${Date.now()}`, name: newStaff.name.trim(), role: 'staff',
      staffRole: newStaff.role as any, email: newStaff.email || `${newStaff.name.toLowerCase().replace(/\s/g, '')}@example.com`,
      phone: newStaff.phone || '', active: true, onDuty: true, tasksToday: 0, tasksCompleted: 0,
    })
    toast.success(`${newStaff.name} ${t('staff.addedToTeam')}`)
    setNewStaff({ name: '', role: 'general', email: '', phone: '' }); setShowAddForm(false)
  }

  const handleRemoveStaff = (id: string, name: string) => {
    removeStaffMember(id)
    toast.success(`${name} ${t('staff.removedFromTeam')}`)
    setSelectedStaff(null)
  }

  const handleToggleDuty = (id: string, current: boolean) => {
    updateStaffMember(id, { onDuty: !current })
    toast.success(!current ? t('staff.markedOnDuty') : t('staff.markedOffDuty'))
  }

  const onDuty = staffMembers.filter(s => s.onDuty)
  const offDuty = staffMembers.filter(s => !s.onDuty)
  const sorted = [...staffPerformance].sort((a, b) => b.currentScore - a.currentScore)
  const selectedPerf = selectedStaff ? staffPerformance.find(p => p.staffId === selectedStaff) : null
  const selectedMember = selectedStaff ? staffMembers.find(s => s.id === selectedStaff) : null

  // Guard against empty staffPerformance (from DataContext, may not be
  // hydrated yet or the property just has no performance records).
  const avgScore = staffPerformance.length > 0
    ? Math.round(staffPerformance.reduce((s, p) => s + p.currentScore, 0) / staffPerformance.length)
    : 0
  const criticalCount = staffPerformance.filter(p => p.level === 'critical').length
  const excellentCount = staffPerformance.filter(p => p.level === 'excellent').length

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={t('staff.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* ═══ DETAIL VIEW ═══
            Shown when a staff member is clicked. Performance data is
            optional — the inline view only renders the rich perf UI
            when selectedPerf exists; otherwise a simple redirect-to-
            detail-page panel takes over so the click always does
            something. */}
        {selectedMember && !selectedPerf ? (
          <div>
            <div className="flex items-center justify-between mb-4">
              <button
                onClick={() => setSelectedStaff(null)}
                className="flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-500"
              >
                <ArrowLeft size={16} strokeWidth={1.5} /> {t('back')}
              </button>
              <div className="flex items-center gap-2">
                <Link
                  href={`/manager/staff/${selectedMember.id}`}
                  className="text-xs px-3 py-1.5 border border-sage-300 rounded-lg text-sage-600 hover:bg-sage-50 transition-colors"
                >
                  Perfil completo →
                </Link>
                <button
                  onClick={() => handleToggleDuty(selectedMember.id, selectedMember.onDuty)}
                  className="text-xs px-3 py-1.5 border border-bone-200 rounded-lg text-ink-500 hover:bg-bone-50"
                >
                  {selectedMember.onDuty ? t('staff.markOff') : t('staff.markOn')}
                </button>
              </div>
            </div>

            <div className="card-luxury p-8 text-center">
              <div className="w-14 h-14 mx-auto rounded-full bg-bone-100 flex items-center justify-center mb-4">
                <Users size={22} strokeWidth={1.5} className="text-ink-400" />
              </div>
              <h2 className="font-display text-[22px] text-ink-700 mb-2">{selectedMember.name}</h2>
              <p className="text-[13px] text-cc-text-muted mb-1">
                {getStaffRoleLabel(selectedMember.staffRole || 'general')}
              </p>
              <p className="text-[12px] text-bone-500 font-mono mb-5">
                {selectedMember.onDuty ? 'em serviço' : 'fora de serviço'} · {selectedMember.tasksCompleted}/{selectedMember.tasksToday} tarefas hoje
              </p>
              <p className="text-[13px] text-cc-text-muted max-w-md mx-auto mb-6 leading-relaxed">
                Sem dados de performance ainda. Conforme as tarefas vão sendo concluídas e
                revisadas, scores, tendências e insights aparecem aqui automaticamente.
              </p>
              <Link href={`/manager/staff/${selectedMember.id}`} className="cc-btn-primary inline-flex">
                Ver perfil completo
              </Link>
            </div>
          </div>
        ) : selectedPerf && selectedMember ? (
          <div>
            <div className="flex items-center justify-between mb-4">
              <button onClick={() => setSelectedStaff(null)} className="flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-500">
                <ArrowLeft size={16} strokeWidth={1.5} /> {t('back')}
              </button>
              <div className="flex items-center gap-2">
                <Link
                  href={`/manager/staff/${selectedMember.id}`}
                  className="text-xs px-3 py-1.5 border border-sage-300 rounded-lg text-sage-600 hover:bg-sage-50 transition-colors"
                >
                  Perfil completo →
                </Link>
                <button onClick={() => handleToggleDuty(selectedMember.id, selectedMember.onDuty)} className="text-xs px-3 py-1.5 border border-bone-200 rounded-lg text-ink-500 hover:bg-bone-50">
                  {selectedMember.onDuty ? t('staff.markOff') : t('staff.markOn')}
                </button>
                <button onClick={() => handleRemoveStaff(selectedMember.id, selectedMember.name)} className="text-xs px-3 py-1.5 border border-status-alert-border rounded-lg text-status-alert hover:bg-status-alert-soft flex items-center gap-1">
                  <Trash2 size={12} strokeWidth={1.5} /> {t('staff.remove')}
                </button>
              </div>
            </div>

            {/* Staff header */}
            <div className="card-luxury p-5 mb-5">
              <div className="flex items-center gap-4">
                <ScoreRing score={selectedPerf.currentScore} size={56} />
                <div className="flex-1">
                  <h2 className="font-display text-xl text-ink-700">{selectedMember.name}</h2>
                  <p className="text-xs text-ink-400">{getStaffRoleLabel(selectedMember.staffRole || 'general')}</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border flex items-center gap-1', levelConfig[selectedPerf.level].bg, levelConfig[selectedPerf.level].color)}>
                      {levelConfig[selectedPerf.level].icon} {t(levelConfig[selectedPerf.level].tKey)}
                    </span>
                    <span className={cn('text-xs font-medium flex items-center gap-0.5', selectedPerf.trend > 0 ? 'text-status-ready' : selectedPerf.trend < 0 ? 'text-status-alert' : 'text-ink-400')}>
                      {selectedPerf.trend > 0 ? <TrendingUp size={12} strokeWidth={1.5} /> : selectedPerf.trend < 0 ? <TrendingDown size={12} strokeWidth={1.5} /> : <Minus size={12} strokeWidth={1.5} />}
                      {selectedPerf.trend > 0 ? '+' : ''}{selectedPerf.trend} pts
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Score trend chart */}
            <div className="card-luxury p-5 mb-4">
              <h3 className="text-sm font-medium text-ink-500 mb-3">{t('staff.evolution')}</h3>
              <div className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={selectedPerf.monthlyHistory.map(m => ({ name: m.month.slice(5), score: m.score }))}>
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                    <Line type="monotone" dataKey="score" stroke={chartColors.sage} strokeWidth={1.5} dot={{ fill: chartColors.sage, r: 3 }} name="Score" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Current month stats — guard contra monthlyHistory vazio.
                Se não há dados históricos ainda (staff novo, sem métricas
                agregadas), pulamos o bloco em vez de crashar com toFixed
                de undefined. Os campos opcionais também recebem fallback. */}
            {(() => {
              const latest = selectedPerf.monthlyHistory[selectedPerf.monthlyHistory.length - 1]
              if (!latest) return null
              const avgRating = latest.avgRating ?? 0
              const onTime = latest.onTimePercentage ?? 0
              const photoOk = latest.photoApprovalRate ?? 0
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                  <div className="card-luxury p-3 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.tasks')}</p>
                    <p className="font-display text-lg text-ink-700">{latest.tasksCompleted ?? 0}/{latest.tasksAssigned ?? 0}</p>
                  </div>
                  <div className="card-luxury p-3 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.avgRating')}</p>
                    <p className="font-display text-lg text-ink-700 flex items-center justify-center gap-1">
                      <Star size={14} strokeWidth={1.5} className="text-amber-400" fill="#FBBF24" /> {avgRating.toFixed(1)}
                    </p>
                  </div>
                  <div className="card-luxury p-3 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.onTime')}</p>
                    <p className={cn('font-display text-lg', onTime >= 90 ? 'text-status-ready-text' : onTime >= 75 ? 'text-status-attention-text' : 'text-status-alert-text')}>
                      {onTime}%
                    </p>
                  </div>
                  <div className="card-luxury p-3 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.photosOk')}</p>
                    <p className={cn('font-display text-lg', photoOk >= 90 ? 'text-status-ready-text' : photoOk >= 75 ? 'text-status-attention-text' : 'text-status-alert-text')}>
                      {photoOk}%
                    </p>
                  </div>
                </div>
              )
            })()}

            {/* Suggestion */}
            {selectedPerf.suggestion && (
              <div className={cn('card-luxury p-4 mb-4 border flex items-start gap-3', suggestionBg[selectedPerf.suggestion.type])}>
                <span className="mt-0.5 flex-shrink-0">{suggestionIcon[selectedPerf.suggestion.type]}</span>
                <div>
                  <p className="text-xs font-medium text-ink-600">
                    {selectedPerf.suggestion.type === 'reward' ? t('staff.rewardSuggestion') :
                     selectedPerf.suggestion.type === 'training' ? t('staff.trainingSuggestion') :
                     selectedPerf.suggestion.type === 'warning' ? t('staff.warningSuggestion') :
                     t('staff.replacementSuggestion')}
                  </p>
                  <p className="text-xs text-ink-500 mt-0.5">{selectedPerf.suggestion.message}</p>
                </div>
              </div>
            )}

            {/* Strengths & Improvements */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
              {selectedPerf.strengths.length > 0 && (
                <div className="card-luxury p-4">
                  <p className="text-xs font-medium text-status-ready-text mb-2 flex items-center gap-1"><CheckCircle2 size={12} strokeWidth={1.5} /> {t('staff.strengths')}</p>
                  <div className="space-y-1">
                    {selectedPerf.strengths.map((s, i) => (
                      <p key={i} className="text-xs text-ink-500 flex items-center gap-1.5">
                        <span className="w-1 h-1 rounded-full bg-green-400 flex-shrink-0" /> {s}
                      </p>
                    ))}
                  </div>
                </div>
              )}
              {selectedPerf.improvements.length > 0 && (
                <div className="card-luxury p-4">
                  <p className="text-xs font-medium text-status-attention-text mb-2 flex items-center gap-1"><AlertTriangle size={12} strokeWidth={1.5} /> {t('staff.toImprove')}</p>
                  <div className="space-y-1">
                    {selectedPerf.improvements.map((s, i) => (
                      <p key={i} className="text-xs text-ink-500 flex items-center gap-1.5">
                        <span className="w-1 h-1 rounded-full bg-clay-300 flex-shrink-0" /> {s}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Recent reviews */}
            <div className="card-luxury p-4">
              <p className="text-xs font-medium text-ink-500 mb-3">{t('staff.recentReviews')}</p>
              <div className="space-y-2">
                {selectedPerf.recentReviews.map(review => (
                  <div key={review.taskId} className="flex items-start gap-3 py-2 border-b border-bone-50 last:border-0">
                    <div className="flex items-center gap-0.5 mt-0.5 flex-shrink-0">
                      {[1, 2, 3, 4, 5].map(s => (
                        <Star key={s} size={11} strokeWidth={1.5} className={s <= review.rating ? 'text-amber-400' : 'text-ink-200'} fill={s <= review.rating ? '#FBBF24' : 'none'} />
                      ))}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm text-ink-600 truncate">{review.taskName}</p>
                        {!review.photoApproved && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-status-alert-soft text-status-alert border border-status-alert-border flex items-center gap-0.5 flex-shrink-0">
                            <Camera size={9} strokeWidth={1.5} /> {t('staff.photoRejected')}
                          </span>
                        )}
                      </div>
                      {review.reviewerNotes && <p className="text-xs text-ink-400 mt-0.5">{review.reviewerNotes}</p>}
                      <p className="text-[10px] text-ink-300 mt-0.5">{formatRelative(review.reviewedAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* ═══ LIST VIEW ═══ */
          <>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('staff.title')}</h1>
                <p className="text-sm text-ink-400">{onDuty.length} {t('staff.onDuty')} · {offDuty.length} {t('staff.offDuty')}</p>
              </div>
              <button onClick={() => setShowAddForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('staff.newStaff')}</span>
              </button>
            </div>

            {showAddForm && (
              <div className="card-luxury p-5 mb-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-display text-base text-ink-600">{t('staff.newMember')}</h3>
                  <button onClick={() => setShowAddForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
                </div>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" placeholder={t('staff.fullName')} value={newStaff.name} onChange={e => setNewStaff(p => ({ ...p, name: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
                    <select value={newStaff.role} onChange={e => setNewStaff(p => ({ ...p, role: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                      <option value="housekeeper">{t('role.housekeeper')}</option><option value="chef">{t('role.chef')}</option><option value="gardener">{t('role.gardener')}</option>
                      <option value="pool_tech">{t('role.pool_tech')}</option><option value="security">{t('role.security')}</option><option value="driver">{t('role.driver')}</option>
                      <option value="maintenance">{t('role.maintenance')}</option><option value="general">{t('role.general')}</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="tel" placeholder={t('common.phone')} value={newStaff.phone} onChange={e => setNewStaff(p => ({ ...p, phone: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                    <input type="email" placeholder={t('common.email')} value={newStaff.email} onChange={e => setNewStaff(p => ({ ...p, email: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                  </div>
                  <button onClick={handleAddStaff} disabled={!newStaff.name.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                    <Plus size={14} strokeWidth={1.5} /> {t('staff.addToTeam')}
                  </button>
                </div>
              </div>
            )}

            {/* Quick actions — schedule shortcut (D2 Phase 1) */}
            <div className="flex items-center justify-end gap-2 mb-5">
              <Link
                href="/manager/staff/schedule"
                className="text-xs px-3 py-1.5 border border-sage-300 rounded-lg text-sage-600 hover:bg-sage-50 transition-colors inline-flex items-center gap-1.5"
              >
                <CalendarDays size={12} strokeWidth={1.5} />
                Escala da semana
              </Link>
            </div>

            {/* Tabs */}
            <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-5">
              {[
                { id: 'team' as const, label: t('staff.team') },
                { id: 'performance' as const, label: t('staff.performance') },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn('flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all',
                    activeTab === tab.id ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400 hover:text-ink-500'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === 'team' && staffMembers.length === 0 && (
              <div className="card-luxury">
                <EmptyState
                  icon={<Users size={24} strokeWidth={1.5} className="text-sage-500" />}
                  title={t('empty.staff.title')}
                  description={t('empty.staff.description')}
                  action={
                    <button onClick={() => setShowAddForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                      <Plus size={14} strokeWidth={1.5} /> {t('staff.new') || t('add')}
                    </button>
                  }
                />
              </div>
            )}

            {activeTab === 'team' && staffMembers.length > 0 && (
              <div className="space-y-6">
                {onDuty.length > 0 && (
                <section>
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-2.5 h-2.5 rounded-full status-dot-green" />
                    <h2 className="font-medium text-ink-500">{t('staff.onDutyToday')}</h2>
                    <div className="flex-1 h-px bg-bone-200" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {onDuty.map(staff => {
                      const perf = staffPerformance.find(p => p.staffId === staff.id)
                      return (
                        <button key={staff.id} onClick={() => setSelectedStaff(staff.id)} className="card-glass p-4 text-left transition-all">
                          <div className="flex items-start gap-3 mb-3">
                            <div className="relative flex-shrink-0">
                              <div className="w-10 h-10 rounded-full bg-gradient-to-br from-sage-100 to-sage-200 flex items-center justify-center text-sage-700 font-medium">
                                {staff.name.charAt(0)}
                              </div>
                              <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-status-green border-2 border-white" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-sm text-ink-600">{staff.name}</p>
                              <p className="text-xs text-ink-400 mt-0.5">{getStaffRoleLabel(staff.staffRole || 'general')}</p>
                            </div>
                            {perf && <ScoreRing score={perf.currentScore} size={40} />}
                          </div>
                          <div className="bg-bone-50 rounded-lg p-3">
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-xs font-medium text-ink-500">{t('staff.tasksToday')}</p>
                              <p className="text-xs text-ink-500">{staff.tasksCompleted}/{staff.tasksToday}</p>
                            </div>
                            <div className="h-1.5 bg-bone-200 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${staff.tasksCompleted === staff.tasksToday ? 'bg-sage-400' : 'bg-clay-300'}`}
                                style={{ width: staff.tasksToday > 0 ? `${(staff.tasksCompleted / staff.tasksToday) * 100}%` : '0%' }}
                              />
                            </div>
                            {perf && (
                              <div className="flex items-center justify-between mt-2">
                                <span className={cn('text-[10px] font-medium px-1.5 py-0.5 rounded-full border flex items-center gap-0.5', levelConfig[perf.level].bg, levelConfig[perf.level].color)}>
                                  {levelConfig[perf.level].icon} {t(levelConfig[perf.level].tKey)}
                                </span>
                                <span className={cn('text-[10px] font-medium flex items-center gap-0.5', perf.trend > 0 ? 'text-status-ready' : perf.trend < 0 ? 'text-status-alert-dot' : 'text-ink-400')}>
                                  {perf.trend > 0 ? <TrendingUp size={10} strokeWidth={1.5} /> : perf.trend < 0 ? <TrendingDown size={10} strokeWidth={1.5} /> : null}
                                  {perf.trend > 0 ? '+' : ''}{perf.trend}
                                </span>
                              </div>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </section>
                )}

                {offDuty.length > 0 && (
                  <section>
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-2.5 h-2.5 rounded-full bg-ink-200" />
                      <h2 className="font-medium text-ink-400">{t('staff.offDutyLabel')}</h2>
                      <div className="flex-1 h-px bg-bone-200" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {offDuty.map(staff => {
                        const perf = staffPerformance.find(p => p.staffId === staff.id)
                        return (
                          <button key={staff.id} onClick={() => setSelectedStaff(staff.id)} className="card-glass p-4 opacity-70 flex items-center gap-3 text-left hover:opacity-100 transition-opacity">
                            <div className="w-10 h-10 rounded-full bg-ink-100 flex items-center justify-center text-ink-400 font-medium">
                              {staff.name.charAt(0)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-sm text-ink-500">{staff.name}</p>
                              <p className="text-xs text-ink-400">{getStaffRoleLabel(staff.staffRole || 'general')} · {t('staff.offDutyLabel')}</p>
                            </div>
                            {perf && <ScoreRing score={perf.currentScore} size={36} />}
                          </button>
                        )
                      })}
                    </div>
                  </section>
                )}
              </div>
            )}

            {activeTab === 'performance' && (
              <div className="space-y-5">
                {/* Summary */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="card-luxury p-4 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.avgScore')}</p>
                    <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mt-1">{avgScore}</p>
                  </div>
                  <div className="card-luxury p-4 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.excellentCount')}</p>
                    <p className="font-display text-2xl text-status-ready-text mt-1">{excellentCount}</p>
                  </div>
                  <div className="card-luxury p-4 text-center">
                    <p className="text-[10px] text-ink-400 uppercase">{t('staff.criticalCount')}</p>
                    <p className="font-display text-2xl text-status-alert-text mt-1">{criticalCount}</p>
                  </div>
                </div>

                {/* Ranking */}
                <div className="card-luxury p-4">
                  <p className="text-xs font-medium text-ink-500 mb-3">{t('staff.ranking')}</p>
                  <div className="space-y-2">
                    {sorted.map((perf, idx) => {
                      const member = staffMembers.find(s => s.id === perf.staffId)
                      if (!member) return null
                      return (
                        <button
                          key={perf.staffId}
                          onClick={() => setSelectedStaff(perf.staffId)}
                          className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-bone-50 transition-colors text-left"
                        >
                          <span className="text-sm font-bold text-ink-300 w-5 text-center">{idx + 1}</span>
                          <ScoreRing score={perf.currentScore} size={38} />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-ink-600">{member.name}</p>
                            <p className="text-xs text-ink-400">{getStaffRoleLabel(member.staffRole || 'general')}</p>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border flex items-center gap-0.5', levelConfig[perf.level].bg, levelConfig[perf.level].color)}>
                              {levelConfig[perf.level].icon} {t(levelConfig[perf.level].tKey)}
                            </span>
                            <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Suggestions */}
                <div className="card-luxury p-4">
                  <p className="text-xs font-medium text-ink-500 mb-3">{t('staff.recommendations')}</p>
                  <div className="space-y-2">
                    {sorted.filter(p => p.suggestion).map(perf => {
                      const member = staffMembers.find(s => s.id === perf.staffId)
                      return (
                        <div key={perf.staffId} className={cn('p-3 rounded-xl border flex items-start gap-3', suggestionBg[perf.suggestion!.type])}>
                          <span className="mt-0.5 flex-shrink-0">{suggestionIcon[perf.suggestion!.type]}</span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-ink-600">{member?.name}</p>
                            <p className="text-xs text-ink-500 mt-0.5">{perf.suggestion!.message}</p>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
