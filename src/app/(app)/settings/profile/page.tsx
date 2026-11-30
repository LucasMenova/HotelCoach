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
import { ArrowLeft, User, Save, Mail, Phone, Camera, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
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
  const [avatarBroken, setAvatarBroken] = useState(false)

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

  const initial = (name || profile?.name || '?').charAt(0).toUpperCase()
  const showImage = !!avatar && !avatarBroken

  return (
    <div>
      <Header title={tt('profile.title', 'Perfil')} />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 md:px-10 py-8 md:py-10 space-y-6">
        <BackLink label={tt('settings.title', 'Configurações')} />

        <Reveal>
          <p className="kicker">{tt('settings.account', 'Conta')}</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[30px] md:text-[40px] mt-2">
            {tt('profile.title', 'Perfil')}
          </h1>
          <p className="text-sm text-ink-400 mt-2">
            {tt('profile.subtitle', 'Como você aparece pra equipe e nos registros do hotel.')}
          </p>
        </Reveal>

        {loading ? (
          <ProfileSkeleton />
        ) : (
          <>
            {/* Cartão de identidade — atualiza enquanto você edita */}
            <div className="card-luxury liquid-edge p-5 flex items-center gap-4">
              {showImage ? (
                <img
                  src={avatar}
                  alt={name || 'Avatar'}
                  className="w-16 h-16 rounded-full object-cover ring-2 ring-white/70 dark:ring-white/10 shadow-glass shrink-0"
                  onError={() => setAvatarBroken(true)}
                  onLoad={() => setAvatarBroken(false)}
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-gradient-to-br from-sage-400 to-ink-700 flex items-center justify-center text-bone-50 font-display text-2xl ring-2 ring-white/60 dark:ring-white/10 shrink-0">
                  {initial}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="font-display text-[22px] leading-tight text-ink-700 truncate">{name || profile?.name || '—'}</p>
                <p className="text-sm text-ink-400 mt-0.5 truncate">{profile?.email}</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {profile?.role && <span className="cc-badge-meta font-mono uppercase tracking-[0.08em]">{profile.role}</span>}
                  {profile?.staff_role && <span className="cc-badge-passive font-mono uppercase tracking-[0.08em]">{profile.staff_role}</span>}
                </div>
              </div>
            </div>

            {/* Formulário */}
            <form
              className="glass-strong rounded-[24px] p-5 md:p-6 space-y-5"
              onSubmit={(e) => { e.preventDefault(); void save() }}
            >
              <Field label={tt('profile.name', 'Nome')} icon={<User size={13} strokeWidth={1.5} />} htmlFor="profile-name">
                <input
                  id="profile-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tt('profile.namePlaceholder', 'Seu nome completo')}
                  className="input"
                />
              </Field>

              <Field
                label={tt('profile.email', 'Email')}
                icon={<Mail size={13} strokeWidth={1.5} />}
                hint={tt('profile.emailHint', 'Email do login. Pra trocar, fale com o gerente.')}
                htmlFor="profile-email"
              >
                <input
                  id="profile-email"
                  type="email"
                  value={profile?.email ?? ''}
                  disabled
                  className="input opacity-70 cursor-not-allowed"
                />
              </Field>

              <Field label={tt('profile.phone', 'Telefone')} icon={<Phone size={13} strokeWidth={1.5} />} htmlFor="profile-phone">
                <input
                  id="profile-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+55 21 99999-9999"
                  className="input font-mono tabular-nums"
                />
              </Field>

              <Field
                label={tt('profile.avatar', 'Foto (URL)')}
                icon={<Camera size={13} strokeWidth={1.5} />}
                hint={tt('profile.avatarHint', 'URL pública da imagem. Upload direto chega na próxima versão.')}
                htmlFor="profile-avatar"
              >
                <input
                  id="profile-avatar"
                  type="url"
                  value={avatar}
                  onChange={(e) => { setAvatar(e.target.value); setAvatarBroken(false) }}
                  placeholder="https://…/foto.jpg"
                  className="input font-mono !text-[12px]"
                />
              </Field>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => router.push('/settings')}
                  disabled={busy}
                  className="cc-btn-ghost"
                >
                  {tt('common.cancel', 'Cancelar')}
                </button>
                <button type="submit" disabled={busy} className="cc-btn-primary">
                  {busy
                    ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                    : <Save size={14} strokeWidth={1.5} />}
                  {busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  )
}

function BackLink({ label }: { label: string }) {
  return (
    <Link
      href="/settings"
      className="group inline-flex items-center gap-2 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast"
    >
      <ArrowLeft size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
      {label}
    </Link>
  )
}

function ProfileSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-live="polite">
      <div className="card-luxury p-5 flex items-center gap-4">
        <div className="w-16 h-16 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06] shrink-0" />
        <div className="flex-1 space-y-2">
          <div className="h-5 w-1/2 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
          <div className="h-3 w-1/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
        </div>
      </div>
      <div className="glass-strong rounded-[24px] p-6 space-y-5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-2">
            <div className="h-2.5 w-20 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
            <div className="h-10 rounded-[14px] skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
          </div>
        ))}
      </div>
    </div>
  )
}

function Field({
  label, icon, hint, htmlFor, children,
}: { label: string; icon?: React.ReactNode; hint?: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="cc-label flex items-center gap-1.5">
        {icon}
        {label}
      </label>
      {children}
      {hint && <p className="text-[11px] text-ink-400 mt-1.5">{hint}</p>}
    </div>
  )
}
