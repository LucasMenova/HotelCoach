'use client'

// /manager/staff/[id] — per-staff detail page.
//
// D2 Phase 1 deliverable. Hero (name + role + badges) + tabs:
//   · Perfil          — name, phone, email, role, on_duty toggle
//   · Certificações   — list with expiration alerts, add/edit/remove
//   · Emergência      — emergency contacts with primary flag
//   · Turnos          — upcoming + recent shifts for this staff
//
// Phase 2 will add a "Ponto" tab when the clock-in UI ships; for now
// we surface recent time_clock entries under the Turnos tab.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { getStaffRoleLabel } from '@/lib/utils'
import {
  ArrowLeft, User, Mail, Phone, Shield, Clock, FileText,
  Plus, X, Trash2, AlertTriangle, CheckCircle2, CalendarDays,
  Star, Pencil,
} from 'lucide-react'
import toast from 'react-hot-toast'
import type {
  StaffCertification, EmergencyContact, TimeClockEntry,
} from '@/lib/types'

type Tab = 'profile' | 'certifications' | 'emergency' | 'shifts'

export default function StaffDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t } = useTheme()
  const {
    staff,
    shifts,
    timeClock,
    certifications,
    emergencyContacts,
    updateStaffMember,
    addCertification,
    updateCertification,
    removeCertification,
    addEmergencyContact,
    updateEmergencyContact,
    removeEmergencyContact,
  } = useData()

  const staffId = typeof params.id === 'string' ? params.id : ''
  const member = staff.find((s) => s.id === staffId)

  const [tab, setTab] = useState<Tab>('profile')

  // Guards against URL-typed ids that don't resolve. The staff list on
  // /manager/staff is the legitimate entrypoint.
  if (!member) {
    return (
      <div className="page-enter min-h-screen bg-cc-surface">
        <Header />
        <div className="max-w-xl mx-auto px-6 py-16 text-center">
          <p className="cc-kicker mb-3">Perfil não encontrado</p>
          <h1 className="font-display italic text-ink-700 text-[26px] mb-3">
            Esse colaborador não existe.
          </h1>
          <Link href="/manager/staff" className="cc-btn-primary inline-flex">
            <ArrowLeft size={13} strokeWidth={1.5} /> Voltar para staff
          </Link>
        </div>
      </div>
    )
  }

  const memberCerts = certifications.filter((c) => c.staffId === staffId)
  const memberContacts = emergencyContacts
    .filter((c) => c.staffId === staffId)
    .sort((a, b) => (a.isPrimary === b.isPrimary ? 0 : a.isPrimary ? -1 : 1))
  const memberShifts = shifts
    .filter((s) => s.staffId === staffId)
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
  const memberClockEntries = timeClock
    .filter((e) => e.staffId === staffId)
    .slice(0, 10)

  const expiringCerts = memberCerts.filter((c) => {
    if (!c.expiresAt) return false
    const daysUntil = (c.expiresAt.getTime() - Date.now()) / (24 * 3600 * 1000)
    return daysUntil < 60 && daysUntil > -1
  })
  const expiredCerts = memberCerts.filter((c) => {
    if (!c.expiresAt) return false
    return c.expiresAt.getTime() < Date.now()
  })

  return (
    <div className="page-enter min-h-screen bg-cc-surface glass-canvas">
      <Header />

      <div className="mx-auto max-w-[1100px] px-6 md:px-10 py-8 md:py-10">
        <Link
          href="/manager/staff"
          className="inline-flex items-center gap-1.5 text-[12px] text-cc-text-muted hover:text-ink-500 transition-colors mb-6 font-mono"
        >
          <ArrowLeft size={12} strokeWidth={1.5} />
          staff
        </Link>

        {/* Hero — liquid glass card com avatar gradient + status badges */}
        <header className="card-glass p-6 mb-6 flex items-start gap-5 flex-wrap">
          <div className="relative shrink-0">
            <div className="w-16 h-16 rounded-full bg-gradient-to-br from-sage-200 to-sage-500 flex items-center justify-center shadow-sm overflow-hidden">
              {member.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={member.avatar} alt={member.name} className="w-full h-full object-cover" />
              ) : (
                <span className="text-sage-50 font-display text-[26px] drop-shadow-sm">
                  {member.name.charAt(0).toUpperCase()}
                </span>
              )}
            </div>
            {/* Dot de status no canto inferior do avatar */}
            <span
              className={`absolute bottom-0 right-0 w-4 h-4 rounded-full border-2 border-bone-50 ${
                member.onDuty ? 'bg-sage-500' : 'bg-ink-300'
              }`}
              title={member.onDuty ? 'em serviço' : 'fora de serviço'}
            />
          </div>
          <div className="flex-1 min-w-0">
            <p className="cc-kicker mb-1">
              {member.staffRole ? getStaffRoleLabel(member.staffRole) : 'Colaborador'}
            </p>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm">
              {member.name}<em className="text-clay-300 not-italic">.</em>
            </h1>
            <div className="flex items-center gap-2 mt-3 flex-wrap">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] ${
                  member.onDuty
                    ? 'bg-sage-100 text-sage-800 border-sage-300'
                    : 'bg-bone-100 text-ink-600 border-bone-300'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${member.onDuty ? 'bg-sage-600' : 'bg-ink-300'}`} />
                {member.onDuty ? 'em serviço' : 'fora de serviço'}
              </span>
              {member.active === false ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-bone-100 text-ink-600 border border-bone-300 text-[11px]">
                  inativo
                </span>
              ) : null}
              {expiredCerts.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border text-[11px]">
                  <AlertTriangle size={11} strokeWidth={1.5} />
                  {expiredCerts.length} certificação vencida
                </span>
              ) : null}
              {expiringCerts.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-status-attention-soft text-status-attention-text border border-status-attention-border text-[11px]">
                  <AlertTriangle size={11} strokeWidth={1.5} />
                  {expiringCerts.length} vencendo em 60d
                </span>
              ) : null}
            </div>
          </div>

          <button
            onClick={() => updateStaffMember(staffId, { onDuty: !member.onDuty })}
            className={`px-4 py-2 rounded-full text-[13px] transition shrink-0 ${
              member.onDuty
                ? 'bg-bone-100/60 text-ink-700 border border-bone-300/60 hover:bg-bone-100'
                : 'bg-sage-700 text-bone-50 hover:bg-sage-800 shadow-sm'
            }`}
          >
            {member.onDuty ? 'Marcar fora' : 'Marcar em serviço'}
          </button>
        </header>

        {/* Tabs — pill liquid glass com active state em sage */}
        <nav className="card-glass p-1 mb-6 inline-flex items-center gap-1 overflow-x-auto max-w-full">
          {[
            { id: 'profile' as const, label: 'Perfil', icon: User, count: null },
            { id: 'certifications' as const, label: 'Certificações', icon: Shield, count: memberCerts.length },
            { id: 'emergency' as const, label: 'Emergência', icon: Phone, count: memberContacts.length },
            { id: 'shifts' as const, label: 'Turnos', icon: CalendarDays, count: memberShifts.length },
          ].map((tabDef) => (
            <button
              key={tabDef.id}
              onClick={() => setTab(tabDef.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-[13px] rounded-full transition whitespace-nowrap ${
                tab === tabDef.id
                  ? 'bg-sage-700 text-bone-50 shadow-sm'
                  : 'text-ink-600 hover:bg-bone-100/60'
              }`}
            >
              <tabDef.icon size={13} strokeWidth={1.5} />
              {tabDef.label}
              {tabDef.count !== null ? (
                <span className={`text-[10.5px] font-mono ${tab === tabDef.id ? 'text-bone-50/80' : 'text-ink-400'}`}>
                  {tabDef.count}
                </span>
              ) : null}
            </button>
          ))}
        </nav>

        {/* Tab bodies */}
        {tab === 'profile' ? (
          <ProfileTab
            member={member}
            onUpdate={(u) => {
              updateStaffMember(staffId, u)
              toast.success('Perfil atualizado')
            }}
          />
        ) : null}

        {tab === 'certifications' ? (
          <CertificationsTab
            staffId={staffId}
            certs={memberCerts}
            onAdd={(c) => {
              addCertification(c)
              toast.success('Certificação adicionada')
            }}
            onUpdate={(id, u) => {
              updateCertification(id, u)
              toast.success('Certificação atualizada')
            }}
            onRemove={(id) => {
              if (!confirm('Remover esta certificação?')) return
              removeCertification(id)
              toast.success('Removida')
            }}
          />
        ) : null}

        {tab === 'emergency' ? (
          <EmergencyTab
            staffId={staffId}
            contacts={memberContacts}
            onAdd={(c) => {
              addEmergencyContact(c)
              toast.success('Contato adicionado')
            }}
            onUpdate={(id, u) => {
              updateEmergencyContact(id, u)
              toast.success('Contato atualizado')
            }}
            onRemove={(id) => {
              if (!confirm('Remover este contato?')) return
              removeEmergencyContact(id)
              toast.success('Removido')
            }}
          />
        ) : null}

        {tab === 'shifts' ? (
          <ShiftsTab shifts={memberShifts} clockEntries={memberClockEntries} />
        ) : null}
      </div>
    </div>
  )
}

// ─── Profile tab ────────────────────────────────────────────────────

function ProfileTab({
  member,
  onUpdate,
}: {
  member: ReturnType<typeof useData>['staff'][number]
  onUpdate: (u: Partial<ReturnType<typeof useData>['staff'][number]>) => void
}) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({
    name: member.name,
    email: member.email ?? '',
    phone: member.phone ?? '',
  })

  return (
    <section className="card-glass p-6 max-w-2xl">
      <div className="flex items-center justify-between mb-5">
        <p className="cc-kicker">Dados cadastrais</p>
        {editing ? (
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onUpdate(form)
                setEditing(false)
              }}
              className="cc-btn-primary text-[11.5px]"
            >
              Salvar
            </button>
            <button
              onClick={() => {
                setForm({ name: member.name, email: member.email ?? '', phone: member.phone ?? '' })
                setEditing(false)
              }}
              className="cc-btn-ghost text-[11.5px]"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button onClick={() => setEditing(true)} className="cc-btn-ghost text-[11.5px]">
            <Pencil size={12} strokeWidth={1.5} />
            Editar
          </button>
        )}
      </div>

      <dl className="space-y-4 text-[13px]">
        <div className="flex items-start gap-4">
          <dt className="w-24 cc-kicker pt-1.5">Nome</dt>
          <dd className="flex-1">
            {editing ? (
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="cc-input"
              />
            ) : (
              <span className="text-ink-600">{member.name}</span>
            )}
          </dd>
        </div>
        <div className="flex items-start gap-4">
          <dt className="w-24 cc-kicker pt-1.5">Email</dt>
          <dd className="flex-1">
            {editing ? (
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                className="cc-input"
              />
            ) : (
              <span className="text-ink-600 font-mono text-[12.5px]">{member.email || '—'}</span>
            )}
          </dd>
        </div>
        <div className="flex items-start gap-4">
          <dt className="w-24 cc-kicker pt-1.5">Telefone</dt>
          <dd className="flex-1">
            {editing ? (
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                className="cc-input"
              />
            ) : (
              <span className="text-ink-600 font-mono text-[12.5px]">{member.phone || '—'}</span>
            )}
          </dd>
        </div>
        <div className="flex items-start gap-4">
          <dt className="w-24 cc-kicker pt-1.5">Função</dt>
          <dd className="flex-1">
            <span className="text-ink-600">
              {member.staffRole ? getStaffRoleLabel(member.staffRole) : '—'}
            </span>
          </dd>
        </div>
        <div className="flex items-start gap-4">
          <dt className="w-24 cc-kicker pt-1.5">Tarefas hoje</dt>
          <dd className="flex-1">
            <span className="text-ink-600 font-mono">
              {member.tasksCompleted} / {member.tasksToday}
            </span>
          </dd>
        </div>
      </dl>
    </section>
  )
}

// ─── Certifications tab ─────────────────────────────────────────────

function CertificationsTab({
  staffId,
  certs,
  onAdd,
  onUpdate,
  onRemove,
}: {
  staffId: string
  certs: StaffCertification[]
  onAdd: (c: StaffCertification) => void
  onUpdate: (id: string, u: Partial<StaffCertification>) => void
  onRemove: (id: string) => void
}) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    name: '',
    issuer: '',
    category: 'first_aid',
    issuedAt: '',
    expiresAt: '',
    notes: '',
  })

  function save(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name) return
    onAdd({
      id: `cert-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      staffId,
      name: form.name.trim(),
      issuer: form.issuer.trim() || undefined,
      category: form.category,
      issuedAt: form.issuedAt ? new Date(form.issuedAt) : undefined,
      expiresAt: form.expiresAt ? new Date(form.expiresAt) : undefined,
      notes: form.notes.trim() || undefined,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    setForm({ name: '', issuer: '', category: 'first_aid', issuedAt: '', expiresAt: '', notes: '' })
    setShowForm(false)
  }

  function expirationTone(c: StaffCertification): 'ok' | 'soon' | 'expired' {
    if (!c.expiresAt) return 'ok'
    const daysUntil = (c.expiresAt.getTime() - Date.now()) / (24 * 3600 * 1000)
    if (daysUntil < 0) return 'expired'
    if (daysUntil < 60) return 'soon'
    return 'ok'
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="cc-kicker">{certs.length} certificações</p>
        {!showForm ? (
          <button onClick={() => setShowForm(true)} className="cc-btn-primary text-[11.5px]">
            <Plus size={12} strokeWidth={1.5} />
            Adicionar
          </button>
        ) : null}
      </div>

      {showForm ? (
        <form onSubmit={save} className="card-glass p-5 space-y-4">
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <label className="cc-label">Nome da certificação *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="ex: First Aid, Piscina, CNH categoria D"
                className="cc-input"
              />
            </div>
            <div>
              <label className="cc-label">Emissor</label>
              <input
                type="text"
                value={form.issuer}
                onChange={(e) => setForm((p) => ({ ...p, issuer: e.target.value }))}
                placeholder="Cruz Vermelha, SENAC…"
                className="cc-input"
              />
            </div>
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            <div>
              <label className="cc-label">Categoria</label>
              <select
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                className="cc-input"
              >
                <option value="first_aid">Primeiros Socorros</option>
                <option value="pool_safety">Segurança em Piscina</option>
                <option value="driving">Direção</option>
                <option value="food_safety">Manipulação de Alimentos</option>
                <option value="cleaning">Limpeza profissional</option>
                <option value="security">Segurança</option>
                <option value="other">Outros</option>
              </select>
            </div>
            <div>
              <label className="cc-label">Emitida em</label>
              <input
                type="date"
                value={form.issuedAt}
                onChange={(e) => setForm((p) => ({ ...p, issuedAt: e.target.value }))}
                className="cc-input font-mono"
              />
            </div>
            <div>
              <label className="cc-label">Expira em</label>
              <input
                type="date"
                value={form.expiresAt}
                onChange={(e) => setForm((p) => ({ ...p, expiresAt: e.target.value }))}
                className="cc-input font-mono"
              />
            </div>
          </div>
          <div>
            <label className="cc-label">Observações (opcional)</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              rows={2}
              className="cc-input resize-none"
            />
          </div>
          <div className="flex items-center gap-3">
            <button type="submit" className="cc-btn-primary">Salvar</button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="cc-btn-ghost"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {certs.length === 0 ? (
        <div className="card-glass p-8 text-center text-bone-500">
          <FileText size={22} strokeWidth={1.5} className="mx-auto mb-3" />
          <p className="font-display italic text-[18px] text-ink-500 mb-1">
            Sem certificações registradas
          </p>
          <p className="text-[12.5px]">
            Adicione primeiros-socorros, CNH, certificados profissionais. Alertas
            automáticos quando o prazo de 60 dias começar.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {certs.map((c) => {
            const tone = expirationTone(c)
            return (
              <li
                key={c.id}
                className={`card-glass p-4 flex items-start gap-4 ${
                  tone === 'expired'
                    ? 'border-clay-300 bg-clay-50/40'
                    : tone === 'soon'
                    ? 'border-clay-200 bg-clay-50/20'
                    : ''
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-cc-sm flex items-center justify-center shrink-0 ${
                    tone === 'expired'
                      ? 'bg-clay-100 text-clay-600'
                      : tone === 'soon'
                      ? 'bg-clay-50 text-clay-500'
                      : 'bg-sage-50 text-sage-600'
                  }`}
                >
                  {tone === 'expired' ? (
                    <AlertTriangle size={14} strokeWidth={1.5} />
                  ) : (
                    <Shield size={14} strokeWidth={1.5} />
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-[14px] text-ink-600">{c.name}</p>
                  <p className="text-[11.5px] text-cc-text-muted mt-0.5">
                    {c.issuer ? `${c.issuer}` : '—'}
                    {c.category ? ` · ${c.category}` : ''}
                    {c.expiresAt
                      ? ` · expira ${c.expiresAt.toLocaleDateString('pt-BR')}`
                      : ' · sem expiração'}
                  </p>
                  {c.notes ? (
                    <p className="text-[11.5px] text-ink-400 mt-1">{c.notes}</p>
                  ) : null}
                </div>
                <button
                  onClick={() => onRemove(c.id)}
                  className="text-bone-400 hover:text-clay-500 shrink-0"
                  aria-label="Remover certificação"
                >
                  <Trash2 size={14} strokeWidth={1.5} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// ─── Emergency contacts tab ─────────────────────────────────────────

function EmergencyTab({
  staffId,
  contacts,
  onAdd,
  onUpdate,
  onRemove,
}: {
  staffId: string
  contacts: EmergencyContact[]
  onAdd: (c: EmergencyContact) => void
  onUpdate: (id: string, u: Partial<EmergencyContact>) => void
  onRemove: (id: string) => void
}) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    name: '',
    relationship: '',
    phone: '',
    email: '',
    isPrimary: contacts.length === 0,
    notes: '',
  })

  function save(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name) return
    onAdd({
      id: `ec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      staffId,
      name: form.name.trim(),
      relationship: form.relationship.trim() || undefined,
      phone: form.phone.trim() || undefined,
      email: form.email.trim() || undefined,
      isPrimary: form.isPrimary,
      notes: form.notes.trim() || undefined,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    setForm({
      name: '',
      relationship: '',
      phone: '',
      email: '',
      isPrimary: false,
      notes: '',
    })
    setShowForm(false)
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="cc-kicker">{contacts.length} contatos</p>
        {!showForm ? (
          <button onClick={() => setShowForm(true)} className="cc-btn-primary text-[11.5px]">
            <Plus size={12} strokeWidth={1.5} />
            Adicionar
          </button>
        ) : null}
      </div>

      {showForm ? (
        <form onSubmit={save} className="card-glass p-5 space-y-4">
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <label className="cc-label">Nome *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="cc-input"
              />
            </div>
            <div>
              <label className="cc-label">Relação</label>
              <input
                type="text"
                value={form.relationship}
                onChange={(e) => setForm((p) => ({ ...p, relationship: e.target.value }))}
                placeholder="Mãe, cônjuge, irmão…"
                className="cc-input"
              />
            </div>
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <label className="cc-label">Telefone</label>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                className="cc-input font-mono"
              />
            </div>
            <div>
              <label className="cc-label">Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                className="cc-input"
              />
            </div>
          </div>
          <div>
            <label className="flex items-center gap-2 text-[12.5px] text-ink-500">
              <input
                type="checkbox"
                checked={form.isPrimary}
                onChange={(e) => setForm((p) => ({ ...p, isPrimary: e.target.checked }))}
                className="accent-sage-500"
              />
              Contato primário (ligar primeiro)
            </label>
          </div>
          <div>
            <label className="cc-label">Observações</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              rows={2}
              className="cc-input resize-none"
            />
          </div>
          <div className="flex items-center gap-3">
            <button type="submit" className="cc-btn-primary">Salvar</button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="cc-btn-ghost"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {contacts.length === 0 ? (
        <div className="card-glass p-8 text-center text-bone-500">
          <Phone size={22} strokeWidth={1.5} className="mx-auto mb-3" />
          <p className="font-display italic text-[18px] text-ink-500 mb-1">
            Sem contatos de emergência
          </p>
          <p className="text-[12.5px]">
            Importante ter pelo menos um por colaborador. Só o próprio staff + manager/owner
            da propriedade veem esses dados.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {contacts.map((c) => (
            <li key={c.id} className="card-glass p-4 flex items-start gap-4">
              <span
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  c.isPrimary ? 'bg-sage-100 text-sage-600' : 'bg-bone-100 text-ink-500'
                }`}
              >
                {c.isPrimary ? <Star size={14} strokeWidth={1.5} /> : <User size={14} strokeWidth={1.5} />}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <p className="font-medium text-[14px] text-ink-600">{c.name}</p>
                  {c.relationship ? (
                    <span className="text-[11.5px] text-cc-text-muted">· {c.relationship}</span>
                  ) : null}
                  {c.isPrimary ? (
                    <span className="text-[10.5px] font-mono text-sage-600 uppercase tracking-wider">
                      primário
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-3 mt-1 text-[11.5px] text-cc-text-muted font-mono">
                  {c.phone ? (
                    <span className="inline-flex items-center gap-1">
                      <Phone size={10} strokeWidth={1.5} /> {c.phone}
                    </span>
                  ) : null}
                  {c.email ? (
                    <span className="inline-flex items-center gap-1 truncate">
                      <Mail size={10} strokeWidth={1.5} /> {c.email}
                    </span>
                  ) : null}
                </div>
                {c.notes ? (
                  <p className="text-[11.5px] text-ink-400 mt-1.5">{c.notes}</p>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {!c.isPrimary ? (
                  <button
                    onClick={() => onUpdate(c.id, { isPrimary: true })}
                    className="text-bone-400 hover:text-sage-600 shrink-0 text-[11px] font-mono"
                    title="Marcar como primário"
                  >
                    tornar primário
                  </button>
                ) : null}
                <button
                  onClick={() => onRemove(c.id)}
                  className="text-bone-400 hover:text-clay-500 shrink-0 ml-2"
                  aria-label="Remover contato"
                >
                  <Trash2 size={14} strokeWidth={1.5} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ─── Shifts tab ─────────────────────────────────────────────────────

function ShiftsTab({
  shifts,
  clockEntries,
}: {
  shifts: ReturnType<typeof useData>['shifts']
  clockEntries: TimeClockEntry[]
}) {
  const upcoming = shifts.filter((s) => s.startsAt >= new Date()).slice(0, 10)
  const recent = shifts.filter((s) => s.startsAt < new Date()).slice(0, 10)

  return (
    <div className="grid md:grid-cols-2 gap-6">
      <section>
        <p className="cc-kicker mb-3">Próximos turnos</p>
        {upcoming.length === 0 ? (
          <p className="text-[12.5px] text-cc-text-muted italic py-4">
            Nenhum turno agendado.
          </p>
        ) : (
          <ul className="space-y-2">
            {upcoming.map((s) => (
              <li key={s.id} className="card-glass p-3 text-[12.5px]">
                <div className="font-medium text-ink-600">
                  {s.startsAt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })}
                </div>
                <div className="font-mono text-[11px] text-cc-text-muted mt-0.5">
                  {s.startsAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  {' → '}
                  {s.endsAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  {s.role ? ` · ${s.role}` : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <p className="cc-kicker mb-3">Últimos pontos</p>
        {clockEntries.length === 0 ? (
          <p className="text-[12.5px] text-cc-text-muted italic py-4">
            Nenhum registro de ponto ainda. Entra no ar na Fase 2 junto com o app
            de staff pra bater ponto via celular.
          </p>
        ) : (
          <ul className="space-y-2">
            {clockEntries.map((e) => (
              <li key={e.id} className="card-glass p-3 text-[12.5px] flex items-center gap-3">
                <span
                  className={`w-8 h-8 rounded-cc-sm flex items-center justify-center shrink-0 ${
                    e.kind === 'clock_in'
                      ? 'bg-sage-50 text-sage-600'
                      : 'bg-clay-50 text-clay-500'
                  }`}
                >
                  {e.kind === 'clock_in' ? (
                    <CheckCircle2 size={14} strokeWidth={1.5} />
                  ) : (
                    <Clock size={14} strokeWidth={1.5} />
                  )}
                </span>
                <div className="flex-1">
                  <div className="text-ink-600 font-medium text-[12px]">
                    {e.kind === 'clock_in' ? 'entrada' : 'saída'}
                  </div>
                  <div className="font-mono text-[11px] text-cc-text-muted">
                    {e.at.toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {recent.length > 0 ? (
        <section className="md:col-span-2">
          <p className="cc-kicker mb-3">Histórico de turnos</p>
          <ul className="space-y-1.5">
            {recent.map((s) => (
              <li key={s.id} className="flex items-center gap-3 text-[12px] py-1.5 border-b border-bone-100 last:border-0">
                <span className="font-mono text-[11px] text-cc-text-muted w-24 shrink-0">
                  {s.startsAt.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}
                </span>
                <span className="font-mono text-[11px] text-bone-500 shrink-0">
                  {s.startsAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  {'–'}
                  {s.endsAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="flex-1 text-ink-500 truncate">{s.role ?? ''}</span>
                <span className="text-[10.5px] font-mono text-bone-500 uppercase tracking-wider">
                  {s.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
