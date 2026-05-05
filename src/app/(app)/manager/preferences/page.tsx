'use client'

/**
 * Políticas do Hotel — substitui a antiga página de "preferences"
 * residenciais (que vinha do template Casa Coach e mostrava preferências
 * de residentes — almofada favorita, fragrância, etc).
 *
 * Aqui o gerente edita as políticas operacionais do hotel:
 * - Horários (check-in, check-out, café)
 * - Wifi (nome + senha)
 * - Pet, fumante, crianças
 * - Estacionamento
 * - Regras da casa
 * - Contato (telefone, email, endereço)
 *
 * Storage: jsonb opaco em properties.policies. RPCs em migration 065.
 */

import { useCallback, useEffect, useState } from 'react'
import {
  Clock, Wifi, Coffee, Dog, Cigarette, Baby, Car, BookOpen, Phone,
  Save, X, Edit3, Languages, Zap, AlertTriangle, Check,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Policies = {
  checkInTime?: string
  checkOutTime?: string
  earlyCheckInFee?: number
  lateCheckOutFee?: number
  breakfastIncluded?: boolean
  breakfastTimeStart?: string
  breakfastTimeEnd?: string
  wifiName?: string
  wifiPassword?: string
  petPolicy?: 'allowed' | 'not_allowed' | 'on_request'
  petFee?: number
  smokingPolicy?: 'allowed' | 'not_allowed' | 'outdoor_only'
  kidsAllowed?: boolean
  kidsAgeFreeBreakfast?: number
  parkingAvailable?: boolean
  parkingFree?: boolean
  parkingFee?: number
  cancellationDefault?: string
  houseRules?: string
  currency?: string
  languages?: string[]
  voltage?: string
  phone?: string
  email?: string
  address?: string
}

const PET_LABELS: Record<NonNullable<Policies['petPolicy']>, string> = {
  allowed: 'Aceita pets',
  not_allowed: 'Não aceita pets',
  on_request: 'Sob consulta',
}

const SMOKING_LABELS: Record<NonNullable<Policies['smokingPolicy']>, string> = {
  allowed: 'Permitido',
  not_allowed: 'Proibido',
  outdoor_only: 'Apenas áreas externas',
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

export default function PoliciesPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [hotelName, setHotelName] = useState<string>('')
  const [policies, setPolicies] = useState<Policies>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<unknown>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)
    const { data, error } = await supabase.rpc('get_property_policies', {
      p_property_id: propertyId,
    })
    setLoading(false)
    if (error) { toast.error('Erro ao carregar políticas'); return }
    const r = data as { ok?: boolean; name?: string; policies?: Policies; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    setHotelName(r.name ?? '')
    setPolicies(r.policies ?? {})
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const startEdit = (key: string) => {
    setEditing(key)
    setDraft((policies as Record<string, unknown>)[key] ?? '')
  }

  const cancelEdit = () => { setEditing(null); setDraft(null) }

  const save = async (key: string, value: unknown) => {
    setSaving(key)
    const { data, error } = await supabase.rpc('update_property_policies', {
      p_property_id: propertyId,
      p_patch: { [key]: value },
    })
    setSaving(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok?: boolean; policies?: Policies; error?: string } | null
    if (!r?.ok) {
      toast.error(r?.error === 'manager_only' ? 'Só gerentes podem editar' : (r?.error ?? 'Erro'))
      return
    }
    setPolicies(r.policies ?? {})
    setEditing(null)
    setDraft(null)
    toast.success('Política atualizada')
  }

  if (loading) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.preferences', 'Políticas do hotel')} />
        <div className="mx-auto max-w-3xl px-6 md:px-10 py-10 text-center text-sm text-ink-400">
          Carregando…
        </div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.preferences', 'Políticas do hotel')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 md:py-10 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Políticas do hotel
          </h1>
          <p className="text-sm text-ink-400">
            {hotelName ? `${hotelName} · ` : ''}
            Configurações que aparecem para hóspedes e equipe. Editar requer função de gerente ou proprietário.
          </p>
        </div>

        {/* Horários */}
        <Section icon={<Clock size={16} strokeWidth={1.5} />} title="Horários">
          <FieldRow label="Check-in"           value={policies.checkInTime  || '15:00'} type="time"
            saving={saving === 'checkInTime'}  editing={editing === 'checkInTime'}
            onEdit={() => startEdit('checkInTime')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('checkInTime', draft)} />
          <FieldRow label="Check-out"          value={policies.checkOutTime || '11:00'} type="time"
            saving={saving === 'checkOutTime'} editing={editing === 'checkOutTime'}
            onEdit={() => startEdit('checkOutTime')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('checkOutTime', draft)} />
          <FieldRow label="Taxa de early check-in"
            value={formatBRL(policies.earlyCheckInFee ?? 0)} display="number" type="number"
            rawValue={policies.earlyCheckInFee ?? 0}
            saving={saving === 'earlyCheckInFee'} editing={editing === 'earlyCheckInFee'}
            onEdit={() => startEdit('earlyCheckInFee')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('earlyCheckInFee', Number(draft) || 0)} />
          <FieldRow label="Taxa de late check-out"
            value={formatBRL(policies.lateCheckOutFee ?? 0)} display="number" type="number"
            rawValue={policies.lateCheckOutFee ?? 0}
            saving={saving === 'lateCheckOutFee'} editing={editing === 'lateCheckOutFee'}
            onEdit={() => startEdit('lateCheckOutFee')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('lateCheckOutFee', Number(draft) || 0)} />
        </Section>

        {/* Café */}
        <Section icon={<Coffee size={16} strokeWidth={1.5} />} title="Café da manhã">
          <ToggleRow label="Café da manhã incluso"
            value={policies.breakfastIncluded ?? true}
            saving={saving === 'breakfastIncluded'}
            onChange={v => save('breakfastIncluded', v)} />
          <FieldRow label="Início do café"   value={policies.breakfastTimeStart || '07:00'} type="time"
            saving={saving === 'breakfastTimeStart'} editing={editing === 'breakfastTimeStart'}
            onEdit={() => startEdit('breakfastTimeStart')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('breakfastTimeStart', draft)} />
          <FieldRow label="Fim do café"      value={policies.breakfastTimeEnd   || '10:30'} type="time"
            saving={saving === 'breakfastTimeEnd'} editing={editing === 'breakfastTimeEnd'}
            onEdit={() => startEdit('breakfastTimeEnd')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('breakfastTimeEnd', draft)} />
          <FieldRow label="Idade gratuita (anos)"
            value={`${policies.kidsAgeFreeBreakfast ?? 6} anos`} type="number"
            rawValue={policies.kidsAgeFreeBreakfast ?? 6}
            saving={saving === 'kidsAgeFreeBreakfast'} editing={editing === 'kidsAgeFreeBreakfast'}
            onEdit={() => startEdit('kidsAgeFreeBreakfast')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('kidsAgeFreeBreakfast', Number(draft) || 0)} />
        </Section>

        {/* Wifi */}
        <Section icon={<Wifi size={16} strokeWidth={1.5} />} title="Wifi">
          <FieldRow label="Nome da rede"     value={policies.wifiName     || '—'} type="text"
            rawValue={policies.wifiName ?? ''}
            saving={saving === 'wifiName'} editing={editing === 'wifiName'}
            onEdit={() => startEdit('wifiName')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('wifiName', String(draft || ''))} />
          <FieldRow label="Senha"            value={policies.wifiPassword ? '••••••' : '—'} type="text"
            rawValue={policies.wifiPassword ?? ''}
            saving={saving === 'wifiPassword'} editing={editing === 'wifiPassword'}
            onEdit={() => startEdit('wifiPassword')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('wifiPassword', String(draft || ''))} />
        </Section>

        {/* Pet / Fumante / Crianças */}
        <Section icon={<Dog size={16} strokeWidth={1.5} />} title="Hóspedes">
          <SelectRow label="Política para pets"
            value={policies.petPolicy ?? 'not_allowed'}
            options={Object.entries(PET_LABELS).map(([v, l]) => ({ value: v, label: l }))}
            saving={saving === 'petPolicy'}
            onChange={v => save('petPolicy', v)} />
          {policies.petPolicy && policies.petPolicy !== 'not_allowed' && (
            <FieldRow label="Taxa de pet (por estadia)"
              value={formatBRL(policies.petFee ?? 0)} type="number"
              rawValue={policies.petFee ?? 0}
              saving={saving === 'petFee'} editing={editing === 'petFee'}
              onEdit={() => startEdit('petFee')} onCancel={cancelEdit}
              draft={draft} setDraft={setDraft}
              onSave={() => save('petFee', Number(draft) || 0)} />
          )}
          <SelectRow label="Política para fumantes"
            value={policies.smokingPolicy ?? 'outdoor_only'}
            options={Object.entries(SMOKING_LABELS).map(([v, l]) => ({ value: v, label: l }))}
            saving={saving === 'smokingPolicy'}
            onChange={v => save('smokingPolicy', v)} />
          <ToggleRow label="Aceita crianças"
            value={policies.kidsAllowed ?? true}
            saving={saving === 'kidsAllowed'}
            onChange={v => save('kidsAllowed', v)} />
        </Section>

        {/* Estacionamento */}
        <Section icon={<Car size={16} strokeWidth={1.5} />} title="Estacionamento">
          <ToggleRow label="Estacionamento disponível"
            value={policies.parkingAvailable ?? true}
            saving={saving === 'parkingAvailable'}
            onChange={v => save('parkingAvailable', v)} />
          {policies.parkingAvailable !== false && (
            <>
              <ToggleRow label="Gratuito"
                value={policies.parkingFree ?? true}
                saving={saving === 'parkingFree'}
                onChange={v => save('parkingFree', v)} />
              {policies.parkingFree === false && (
                <FieldRow label="Diária do estacionamento"
                  value={formatBRL(policies.parkingFee ?? 0)} type="number"
                  rawValue={policies.parkingFee ?? 0}
                  saving={saving === 'parkingFee'} editing={editing === 'parkingFee'}
                  onEdit={() => startEdit('parkingFee')} onCancel={cancelEdit}
                  draft={draft} setDraft={setDraft}
                  onSave={() => save('parkingFee', Number(draft) || 0)} />
              )}
            </>
          )}
        </Section>

        {/* Regras */}
        <Section icon={<BookOpen size={16} strokeWidth={1.5} />} title="Regras da casa">
          <TextAreaRow label="Política de cancelamento padrão"
            value={policies.cancellationDefault || ''}
            saving={saving === 'cancellationDefault'} editing={editing === 'cancellationDefault'}
            onEdit={() => startEdit('cancellationDefault')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('cancellationDefault', String(draft || ''))} />
          <TextAreaRow label="Regras gerais (visíveis ao hóspede)"
            value={policies.houseRules || ''}
            saving={saving === 'houseRules'} editing={editing === 'houseRules'}
            onEdit={() => startEdit('houseRules')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('houseRules', String(draft || ''))} />
        </Section>

        {/* Contato */}
        <Section icon={<Phone size={16} strokeWidth={1.5} />} title="Contato e endereço">
          <FieldRow label="Telefone" value={policies.phone || '—'} type="text"
            rawValue={policies.phone ?? ''}
            saving={saving === 'phone'} editing={editing === 'phone'}
            onEdit={() => startEdit('phone')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('phone', String(draft || ''))} />
          <FieldRow label="Email" value={policies.email || '—'} type="text"
            rawValue={policies.email ?? ''}
            saving={saving === 'email'} editing={editing === 'email'}
            onEdit={() => startEdit('email')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('email', String(draft || ''))} />
          <FieldRow label="Endereço" value={policies.address || '—'} type="text"
            rawValue={policies.address ?? ''}
            saving={saving === 'address'} editing={editing === 'address'}
            onEdit={() => startEdit('address')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('address', String(draft || ''))} />
        </Section>

        {/* Sistema */}
        <Section icon={<Languages size={16} strokeWidth={1.5} />} title="Sistema">
          <FieldRow label="Voltagem"
            value={policies.voltage || '127V'} type="text"
            rawValue={policies.voltage ?? '127V'}
            saving={saving === 'voltage'} editing={editing === 'voltage'}
            onEdit={() => startEdit('voltage')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('voltage', String(draft || ''))} />
          <FieldRow label="Moeda"
            value={policies.currency || 'BRL'} type="text"
            rawValue={policies.currency ?? 'BRL'}
            saving={saving === 'currency'} editing={editing === 'currency'}
            onEdit={() => startEdit('currency')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('currency', String(draft || ''))} />
          <FieldRow label="Idiomas falados"
            value={(policies.languages || []).join(', ').toUpperCase() || '—'}
            type="text"
            rawValue={(policies.languages || []).join(', ')}
            saving={saving === 'languages'} editing={editing === 'languages'}
            onEdit={() => startEdit('languages')} onCancel={cancelEdit}
            draft={draft} setDraft={setDraft}
            onSave={() => save('languages',
              String(draft || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
            )} />
        </Section>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Componentes
// ─────────────────────────────────────────────────────────────────

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="card-luxury overflow-hidden">
      <div className="px-5 py-4 border-b border-bone-100 flex items-center gap-2">
        <span className="text-ink-500">{icon}</span>
        <h2 className="font-display text-base text-ink-700">{title}</h2>
      </div>
      <div className="divide-y divide-bone-100">
        {children}
      </div>
    </section>
  )
}

type FieldRowProps = {
  label: string
  value: string
  type: 'text' | 'time' | 'number'
  display?: 'text' | 'number'
  rawValue?: string | number
  saving: boolean
  editing: boolean
  draft: unknown
  setDraft: (v: unknown) => void
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
}

function FieldRow(props: FieldRowProps) {
  const { label, value, type, rawValue, saving, editing, draft, setDraft, onEdit, onCancel, onSave } = props
  return (
    <div className="px-5 py-3 flex items-center justify-between gap-3">
      <div className="text-sm text-ink-500 flex-1">{label}</div>
      {editing ? (
        <div className="flex items-center gap-1.5">
          <input
            type={type}
            value={(draft as string | number | undefined) ?? rawValue ?? ''}
            onChange={e => setDraft(type === 'number' ? Number(e.target.value) : e.target.value)}
            className="px-2 py-1.5 border border-sage-300 rounded-lg text-sm w-40 focus:outline-none"
            autoFocus
            onKeyDown={e => {
              if (e.key === 'Enter') onSave()
              if (e.key === 'Escape') onCancel()
            }}
          />
          <button
            onClick={onSave}
            disabled={saving}
            className="p-1.5 text-sage-600 hover:bg-sage-50 rounded disabled:opacity-50"
            title="Salvar"
          >
            <Save size={14} strokeWidth={1.5} />
          </button>
          <button onClick={onCancel} className="p-1.5 text-ink-400 hover:bg-bone-50 rounded">
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-medium text-ink-700">{value}</span>
          <button onClick={onEdit} className="p-1 text-ink-300 hover:text-sage-600 rounded">
            <Edit3 size={12} strokeWidth={1.5} />
          </button>
        </div>
      )}
    </div>
  )
}

function TextAreaRow({
  label, value, saving, editing, draft, setDraft, onEdit, onCancel, onSave,
}: {
  label: string
  value: string
  saving: boolean
  editing: boolean
  draft: unknown
  setDraft: (v: unknown) => void
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
}) {
  return (
    <div className="px-5 py-3">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div className="text-sm text-ink-500">{label}</div>
        {!editing && (
          <button onClick={onEdit} className="p-1 text-ink-300 hover:text-sage-600 rounded">
            <Edit3 size={12} strokeWidth={1.5} />
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea
            value={(draft as string | undefined) ?? value}
            onChange={e => setDraft(e.target.value)}
            className="w-full px-2 py-1.5 border border-sage-300 rounded-lg text-sm focus:outline-none min-h-[80px]"
            autoFocus
          />
          <div className="flex items-center justify-end gap-1.5">
            <button onClick={onCancel} className="text-xs px-3 py-1.5 text-ink-500 hover:bg-bone-50 rounded">
              Cancelar
            </button>
            <button
              onClick={onSave}
              disabled={saving}
              className="text-xs px-3 py-1.5 bg-ink-700 text-bone-50 rounded inline-flex items-center gap-1 disabled:opacity-50"
            >
              <Save size={12} strokeWidth={1.5} />
              Salvar
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink-700 whitespace-pre-wrap">{value || '—'}</p>
      )}
    </div>
  )
}

function ToggleRow({
  label, value, saving, onChange,
}: {
  label: string
  value: boolean
  saving: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="px-5 py-3 flex items-center justify-between gap-3">
      <div className="text-sm text-ink-500">{label}</div>
      <button
        onClick={() => onChange(!value)}
        disabled={saving}
        className={cn(
          'relative inline-flex h-6 w-10 items-center rounded-full transition-colors disabled:opacity-50',
          value ? 'bg-sage-500' : 'bg-bone-300'
        )}
      >
        <span className={cn(
          'inline-block h-4 w-4 transform rounded-full bg-bone-50 transition-transform',
          value ? 'translate-x-5' : 'translate-x-1'
        )} />
      </button>
    </div>
  )
}

function SelectRow({
  label, value, options, saving, onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  saving: boolean
  onChange: (v: string) => void
}) {
  return (
    <div className="px-5 py-3 flex items-center justify-between gap-3">
      <div className="text-sm text-ink-500 flex-1">{label}</div>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        disabled={saving}
        className="px-2 py-1.5 border border-bone-200 rounded-lg text-sm bg-bone-50 text-ink-700 focus:outline-none focus:border-sage-400 disabled:opacity-50"
      >
        {options.map(o => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  )
}
