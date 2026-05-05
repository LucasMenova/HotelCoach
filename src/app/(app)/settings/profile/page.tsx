'use client'

/**
 * /settings/profile · edit do perfil do user logado.
 *
 * Persiste em UPDATE profiles WHERE auth_user_id = auth.uid().
 * Antes: era toast.success() fake em /settings.
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, User, Save, Mail, Phone, Camera } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'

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
  auth_user_id: string | null
}

export default function ProfileSettingsPage() {
  const { tt } = useTheme()
  const { currentUser } = useAuth()
  const router = useRouter()

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [avatar, setAvatar] = useState('')

  const load = useCallback(async () => {
    if (!currentUser?.id) return
    setLoading(true)
    try {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', currentUser.id)
        .single()
      if (data) {
        setProfile(data as Profile)
        setName(data.name ?? '')
        setPhone(data.phone ?? '')
        setAvatar(data.avatar ?? '')
      }
    } finally {
      setLoading(false)
    }
  }, [currentUser?.id])

  usePageBootstrap(load, setLoading)

  async function save() {
    if (!profile) return
    if (!name.trim()) {
      toast.error(tt('profile.nameRequired', 'Nome é obrigatório'))
      return
    }
    setBusy(true)
    const { error } = await supabase
      .from('profiles')
      .update({
        name: name.trim(),
        phone: phone.trim() || null,
        avatar: avatar.trim() || null,
      })
      .eq('id', profile.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('profile.saved', 'Perfil atualizado'))
    await load()
  }

  if (loading) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('profile.title', 'Perfil')} />
        <div className="px-6 py-12 max-w-2xl mx-auto text-center text-sm text-ink-400">
          {tt('common.loading', 'Carregando…')}
        </div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('profile.title', 'Perfil')} />
      <div className="mx-auto max-w-2xl px-6 md:px-10 py-8 md:py-10 space-y-5 animate-fade-in">
        <Link
          href="/settings"
          className="inline-flex items-center gap-2 text-sm text-ink-500 hover:text-ink-700 transition-colors"
        >
          <ArrowLeft size={14} strokeWidth={1.5} />
          {tt('common.back', 'Voltar')}
        </Link>

        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
            {tt('profile.title', 'Perfil')}
          </h1>
          <p className="text-sm text-ink-500 mt-1">
            {tt('profile.subtitle', 'Como você aparece pra equipe e nos registros do hotel.')}
          </p>
        </div>

        {/* Avatar preview */}
        <div className="card-luxury p-5 flex items-center gap-4">
          {avatar ? (
            <img
              src={avatar}
              alt={name || 'Avatar'}
              className="w-16 h-16 rounded-full object-cover ring-2 ring-bone-200"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
            />
          ) : (
            <div className="w-16 h-16 rounded-full bg-bone-100 flex items-center justify-center text-sage-700 font-display text-2xl flex-shrink-0">
              {(name || profile?.name || '?').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="font-medium text-ink-700">{name || profile?.name || '—'}</p>
            <p className="text-xs text-ink-500 mt-0.5">{profile?.email}</p>
            <p className="text-[10px] uppercase tracking-wider text-ink-400 mt-1">
              {profile?.role}
              {profile?.staff_role && ` · ${profile.staff_role}`}
            </p>
          </div>
        </div>

        {/* Form */}
        <div className="card-luxury p-5 space-y-4">
          <Field label={tt('profile.name', 'Nome')} icon={<User size={14} strokeWidth={1.5} />}>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tt('profile.namePlaceholder', 'Seu nome completo')}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 focus:bg-white outline-none transition-colors"
            />
          </Field>

          <Field
            label={tt('profile.email', 'Email')}
            icon={<Mail size={14} strokeWidth={1.5} />}
            hint={tt('profile.emailHint', 'Email do login. Pra trocar, fale com o gerente.')}
          >
            <input
              type="email"
              value={profile?.email ?? ''}
              disabled
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-100 border border-bone-200 text-ink-400 cursor-not-allowed"
            />
          </Field>

          <Field label={tt('profile.phone', 'Telefone')} icon={<Phone size={14} strokeWidth={1.5} />}>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+55 21 99999-9999"
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 focus:bg-white outline-none transition-colors"
            />
          </Field>

          <Field
            label={tt('profile.avatar', 'Foto (URL)')}
            icon={<Camera size={14} strokeWidth={1.5} />}
            hint={tt('profile.avatarHint', 'URL pública da imagem. Upload direto chega na próxima versão.')}
          >
            <input
              type="url"
              value={avatar}
              onChange={(e) => setAvatar(e.target.value)}
              placeholder="https://…/foto.jpg"
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 focus:bg-white outline-none transition-colors font-mono text-[12px]"
            />
          </Field>
        </div>

        <div className="flex justify-end gap-2">
          <button
            onClick={() => router.push('/settings')}
            disabled={busy}
            className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 disabled:opacity-50 transition-colors"
          >
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={save}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50 transition-all tap-press"
          >
            <Save size={14} strokeWidth={1.5} />
            {busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({
  label, icon, hint, children,
}: { label: string; icon?: React.ReactNode; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 inline-flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      {children}
      {hint && <span className="block text-[11px] text-ink-400 mt-1">{hint}</span>}
    </label>
  )
}
