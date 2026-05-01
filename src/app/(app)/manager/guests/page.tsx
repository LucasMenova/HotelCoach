'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Plus, Users, X, Search, Mail, Phone, FileText, CheckCircle2, ChevronRight, Pencil } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { hotelGuestMapper } from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type { HotelGuest, GuestDocumentType } from '@/lib/types'

type GuestForm = {
  fullName: string
  email: string
  phone: string
  documentType: GuestDocumentType | ''
  documentNumber: string
  nationality: string
  city: string
  state: string
  notes: string
}

const emptyForm: GuestForm = {
  fullName: '', email: '', phone: '',
  documentType: 'cpf', documentNumber: '',
  nationality: 'BR', city: '', state: '',
  notes: '',
}

export default function HotelGuestsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [guests, setGuests] = useState<HotelGuest[]>([])
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<GuestForm>(emptyForm)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)
    const { data, error } = await supabase
      .from('hotel_guests')
      .select('*')
      .eq('property_id', propertyId)
      .order('created_at', { ascending: false })
    if (error) toast.error(error.message)
    setGuests((data ?? []).map(hotelGuestMapper.fromDb))
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return guests
    return guests.filter(g =>
      g.fullName.toLowerCase().includes(q) ||
      (g.email ?? '').toLowerCase().includes(q) ||
      (g.phone ?? '').includes(q) ||
      (g.documentNumber ?? '').includes(q),
    )
  }, [guests, search])

  const openCreate = () => { setEditId(null); setForm(emptyForm); setShowForm(true) }
  const openEdit = (g: HotelGuest) => {
    setEditId(g.id)
    setForm({
      fullName: g.fullName,
      email: g.email ?? '',
      phone: g.phone ?? '',
      documentType: g.documentType ?? '',
      documentNumber: g.documentNumber ?? '',
      nationality: g.nationality ?? 'BR',
      city: g.city ?? '',
      state: g.state ?? '',
      notes: g.notes ?? '',
    })
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!propertyId) return
    if (!form.fullName.trim()) { toast.error(t('guests.fillName')); return }
    setSaving(true)

    const id = editId ?? `hg-${Date.now()}`
    const payload = {
      id,
      property_id: propertyId,
      full_name: form.fullName.trim(),
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      document_type: form.documentType || null,
      document_number: form.documentNumber.trim() || null,
      document_country: 'BR',
      nationality: form.nationality.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      country: 'BR',
      marketing_opt_in: false,
      fnrh_sent: false,
      notes: form.notes.trim() || null,
    }

    const { error } = editId
      ? await supabase.from('hotel_guests').update(payload).eq('id', editId)
      : await supabase.from('hotel_guests').insert(payload)

    if (error) {
      toast.error(error.message)
      setSaving(false)
      return
    }

    emitClientEvent({
      type: editId ? 'guest.updated' : 'guest.registered',
      entityType: 'hotel_guest',
      entityId: id,
      propertyId,
      payload: {
        fullName: form.fullName.trim(),
        email: form.email.trim() || undefined,
        documentType: form.documentType || undefined,
        actorId: currentUser?.id,
      },
    })

    toast.success(editId ? t('guests.updated') : t('guests.registered'))
    setShowForm(false)
    setForm(emptyForm)
    setEditId(null)
    setSaving(false)
    await load()
  }

  return (
    <div className="page-enter">
      <Header title={t('guests.title')} />

      <div className="px-6 md:px-10 py-6 max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-3xl text-ink-700">{t('guests.title')}</h1>
            <p className="text-sm text-ink-500 mt-1">{t('guests.subtitle')}</p>
          </div>
          <button
            onClick={openCreate}
            className="cc-btn-primary inline-flex items-center gap-2"
          >
            <Plus size={16} strokeWidth={1.5} />
            {t('guests.new')}
          </button>
        </div>

        <div className="card-luxury p-3 mb-5 flex items-center gap-2">
          <Search size={16} strokeWidth={1.5} className="text-ink-400 ml-1" />
          <input
            type="text"
            placeholder={t('guests.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 bg-transparent text-sm outline-none text-ink-700 placeholder:text-ink-400"
          />
          {search && (
            <button onClick={() => setSearch('')} className="text-ink-400 hover:text-ink-600">
              <X size={14} strokeWidth={1.5} />
            </button>
          )}
        </div>

        {loading ? (
          <div className="card-luxury p-10 text-center text-sm text-ink-500">{t('common.loading')}</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Users size={24} strokeWidth={1.5} />}
            title={search ? t('guests.noMatches') : t('guests.empty')}
            description={search ? t('guests.tryDifferent') : t('guests.emptyDesc')}
          />
        ) : (
          <div className="card-luxury divide-y divide-cc-border">
            {filtered.map((g) => (
              <div
                key={g.id}
                className="group p-4 hover:bg-sand-50 transition flex items-center gap-4"
              >
                <Link
                  href={`/manager/guests/${g.id}`}
                  className="flex items-center gap-4 flex-1 min-w-0"
                >
                  <div className="w-10 h-10 rounded-full bg-sage-100 text-sage-700 flex items-center justify-center font-medium shrink-0">
                    {g.fullName.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-ink-700 truncate">{g.fullName}</p>
                      {g.fnrhSent && (
                        <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sage-50 text-sage-700">
                          <CheckCircle2 size={10} strokeWidth={2} /> FNRH
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-xs text-ink-500 mt-0.5 flex-wrap">
                      {g.email && <span className="inline-flex items-center gap-1"><Mail size={11} strokeWidth={1.5} />{g.email}</span>}
                      {g.phone && <span className="inline-flex items-center gap-1"><Phone size={11} strokeWidth={1.5} />{g.phone}</span>}
                      {g.documentNumber && <span className="inline-flex items-center gap-1"><FileText size={11} strokeWidth={1.5} />{g.documentType?.toUpperCase()} {g.documentNumber}</span>}
                    </div>
                  </div>
                </Link>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => openEdit(g)}
                    className="p-1.5 text-ink-400 hover:text-ink-700 rounded-lg hover:bg-bone-100"
                    aria-label={t('guests.edit')}
                  >
                    <Pencil size={14} strokeWidth={1.5} />
                  </button>
                  <Link
                    href={`/manager/guests/${g.id}`}
                    className="p-1.5 text-ink-400 hover:text-ink-700 rounded-lg hover:bg-bone-100"
                    aria-label={t('guests.openDetail')}
                  >
                    <ChevronRight size={14} strokeWidth={1.5} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
          <div className="bg-bone-50 w-full md:max-w-lg md:rounded-2xl rounded-t-2xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-xl text-ink-700">
                {editId ? t('guests.edit') : t('guests.new')}
              </h2>
              <button onClick={() => setShowForm(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3">
              <LabeledInput
                label={t('guests.fullName')}
                value={form.fullName}
                onChange={(v) => setForm(p => ({ ...p, fullName: v }))}
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <LabeledInput
                  label={t('guests.email')}
                  type="email"
                  value={form.email}
                  onChange={(v) => setForm(p => ({ ...p, email: v }))}
                />
                <LabeledInput
                  label={t('guests.phone')}
                  value={form.phone}
                  onChange={(v) => setForm(p => ({ ...p, phone: v }))}
                />
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-3">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">{t('guests.docType')}</label>
                  <select
                    value={form.documentType}
                    onChange={(e) => setForm(p => ({ ...p, documentType: e.target.value as GuestDocumentType | '' }))}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="">—</option>
                    <option value="cpf">CPF</option>
                    <option value="rg">RG</option>
                    <option value="passport">{t('guests.passport')}</option>
                    <option value="foreign_id">ID</option>
                  </select>
                </div>
                <LabeledInput
                  label={t('guests.docNumber')}
                  value={form.documentNumber}
                  onChange={(v) => setForm(p => ({ ...p, documentNumber: v }))}
                />
              </div>
              <div className="grid grid-cols-[1fr_80px] gap-3">
                <LabeledInput
                  label={t('guests.city')}
                  value={form.city}
                  onChange={(v) => setForm(p => ({ ...p, city: v }))}
                />
                <LabeledInput
                  label="UF"
                  value={form.state}
                  onChange={(v) => setForm(p => ({ ...p, state: v.toUpperCase().slice(0, 2) }))}
                />
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">{t('guests.notes')}</label>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm(p => ({ ...p, notes: e.target.value }))}
                  rows={3}
                  className="cc-input !py-2 !text-sm w-full resize-none"
                  placeholder={t('guests.notesPlaceholder')}
                />
              </div>
            </div>

            <div className="flex gap-2 mt-6">
              <button
                onClick={() => setShowForm(false)}
                className="cc-btn-ghost flex-1"
                disabled={saving}
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleSave}
                className="cc-btn-primary flex-1"
                disabled={saving || !form.fullName.trim()}
              >
                {saving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function LabeledInput({
  label, value, onChange, type = 'text', required = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  type?: string
  required?: boolean
}) {
  return (
    <div>
      <label className="text-xs text-ink-500 mb-1 block">
        {label}{required && <span className="text-status-alert ml-0.5">*</span>}
      </label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="cc-input !py-2 !text-sm w-full"
      />
    </div>
  )
}
