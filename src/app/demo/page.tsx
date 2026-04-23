'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { users } from '@/lib/mock-data'
import { getStaffRoleLabel, cn } from '@/lib/utils'
import { ChevronRight, ArrowRight, Eye, Mail } from 'lucide-react'
import QuickLoginModal from '@/components/auth/QuickLoginModal'

const owners = [
  { user: users.find(u => u.id === 'maira')!, route: '/owner', photoUrl: '/avatars/maira.jpg' },
  { user: users.find(u => u.id === 'thiago')!, route: '/owner', photoUrl: '/avatars/thiago.jpg' },
]

const manager = { user: users.find(u => u.id === 'fernanda')!, route: '/manager', photoUrl: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=200&h=200&fit=crop&crop=face' }

const staff = [
  { user: users.find(u => u.id === 'maria')!, route: '/staff', photoUrl: 'https://images.unsplash.com/photo-1489424731084-a5d8b219a5bb?w=200&h=200&fit=crop&crop=face' },
  { user: users.find(u => u.id === 'joao')!, route: '/staff', photoUrl: 'https://images.unsplash.com/photo-1566554273541-37a9ca77b91f?w=200&h=200&fit=crop&crop=face' },
  { user: users.find(u => u.id === 'carlos')!, route: '/staff', photoUrl: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=200&h=200&fit=crop&crop=face' },
]

const allProfiles = [
  ...owners.map(o => ({ ...o, description: 'Visão do proprietário' })),
  { ...manager, description: 'Painel operacional' },
  ...staff.map(s => ({ ...s, description: getStaffRoleLabel(s.user.staffRole || 'general') })),
]

const roleColors: Record<string, string> = {
  owner: 'bg-status-attention-soft border-status-attention-border text-status-attention-text',
  manager: 'bg-sage-50 border-sage-200 text-sage-700',
  staff: 'bg-ink-50 border-ink-200 text-ink-500',
}

function dashboardPathFor(role: 'owner' | 'manager' | 'staff' | 'guest' | undefined): string {
  if (role === 'owner') return '/owner'
  if (role === 'manager') return '/manager'
  if (role === 'staff') return '/staff'
  return '/'
}

export default function DemoPickerPage() {
  const { login, currentUser, loading } = useAuth()
  const router = useRouter()
  const { t } = useTheme()
  const [mode, setMode] = useState<'client' | 'demo'>('client')
  const [modalUser, setModalUser] = useState<{ email: string; name: string; route: string } | null>(null)

  // If already authenticated (or finishes authenticating via the modal),
  // jump to the correct dashboard. The picker is purely a pre-auth screen.
  useEffect(() => {
    if (loading || !currentUser) return
    router.replace(dashboardPathFor(currentUser.role))
  }, [currentUser, loading, router])

  const openLoginModal = (userId: string, route: string) => {
    const user = users.find(u => u.id === userId)
    if (!user) return
    setModalUser({ email: user.email, name: user.name, route })
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <div className="h-1.5 bg-gradient-to-r from-sage-400 via-sage-500 to-sage-600" />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-xl">

          {/* Header */}
          <div className="text-center mb-10">
            <h1 className="font-display text-4xl text-ink-600 mb-2">{t('app.name')}</h1>
            <p className="text-ink-400 text-sm">{t('app.subtitle')}</p>
            <div className="w-16 h-px bg-bone-300 mx-auto mt-4" />
          </div>

          {/* ═══ CLIENT MODE ═══ */}
          {mode === 'client' && (
            <div className="space-y-5 animate-fade-in">

              {/* Owner hero cards */}
              {owners.map((owner, idx) => (
                <button
                  key={owner.user.id}
                  onClick={() => openLoginModal(owner.user.id, owner.route)}
                  className={cn(
                    'card-luxury w-full flex items-center gap-5 text-left transition-all duration-200 hover:shadow-luxury-md hover:-translate-y-0.5 group',
                    idx === 0 ? 'p-6' : 'p-5',
                  )}
                >
                  <div className="relative flex-shrink-0">
                    <img
                      src={owner.photoUrl}
                      alt={owner.user.name}
                      className={cn(
                        'rounded-full object-cover ring-2 ring-bone-200 group-hover:ring-sage-300 transition-all',
                        idx === 0 ? 'w-20 h-20' : 'w-16 h-16',
                      )}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={cn(
                      'font-display text-ink-700',
                      idx === 0 ? 'text-xl' : 'text-lg',
                    )}>
                      {owner.user.name}
                    </p>
                    <p className="text-xs text-ink-400 mt-0.5">{t('role.owner')}</p>
                  </div>
                  <ArrowRight size={18} strokeWidth={1.5} className="text-ink-300 group-hover:text-sage-500 transition-colors flex-shrink-0" />
                </button>
              ))}

              {/* Divider */}
              <div className="flex items-center gap-3 pt-2">
                <div className="flex-1 h-px bg-bone-200" />
                <span className="text-[10px] text-ink-300 uppercase tracking-widest">{t('role.staff')}</span>
                <div className="flex-1 h-px bg-bone-200" />
              </div>

              {/* Manager — distinct from staff */}
              <button
                onClick={() => openLoginModal(manager.user.id, manager.route)}
                className="card-luxury w-full flex items-center gap-4 p-4 text-left transition-all duration-200 hover:shadow-luxury-md hover:-translate-y-0.5 group"
              >
                <div className="relative flex-shrink-0">
                  <img
                    src={manager.photoUrl}
                    alt={manager.user.name}
                    className="w-12 h-12 rounded-full object-cover ring-2 ring-bone-200 group-hover:ring-sage-300 transition-all"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-ink-600 text-sm">{manager.user.name}</p>
                  <p className="text-xs text-ink-400 mt-0.5">{t('role.manager')}</p>
                </div>
                <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 group-hover:text-sage-500 transition-colors flex-shrink-0" />
              </button>

              {/* Staff — compact avatar row */}
              <div className="flex justify-center gap-6 pt-1">
                {staff.map(s => (
                  <button
                    key={s.user.id}
                    onClick={() => openLoginModal(s.user.id, s.route)}
                    className="flex flex-col items-center gap-2 group"
                  >
                    <div className="relative">
                      <img
                        src={s.photoUrl}
                        alt={s.user.name}
                        className="w-11 h-11 rounded-full object-cover ring-2 ring-bone-100 group-hover:ring-sage-300 transition-all"
                      />
                    </div>
                    <div className="text-center">
                      <p className="text-xs font-medium text-ink-500 group-hover:text-ink-700 transition-colors">
                        {s.user.name.split(' ')[0]}
                      </p>
                      <p className="text-[10px] text-ink-400">
                        {getStaffRoleLabel(s.user.staffRole || 'general')}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ═══ DEMO MODE ═══ */}
          {mode === 'demo' && (
            <div className="space-y-3 animate-fade-in">
              {['owner', 'manager', 'staff'].map(roleGroup => {
                const roleProfiles = allProfiles.filter(p => p.user.role === roleGroup)
                return (
                  <div key={roleGroup}>
                    <div className="flex items-center gap-3 mb-3">
                      <div className={`text-xs font-medium px-2.5 py-0.5 rounded-full border ${roleColors[roleGroup]}`}>
                        {t(`role.${roleGroup}`)}
                      </div>
                      <div className="flex-1 h-px bg-bone-200" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {roleProfiles.map(profile => (
                        <button
                          key={profile.user.id}
                          onClick={() => openLoginModal(profile.user.id, profile.route)}
                          className="card-luxury flex items-center gap-4 p-4 text-left hover:shadow-luxury-md transition-all duration-200 hover:-translate-y-0.5 group"
                        >
                          <div className="relative flex-shrink-0">
                            <img
                              src={profile.photoUrl}
                              alt={profile.user.name}
                              className="w-14 h-14 rounded-full object-cover ring-2 ring-bone-200 group-hover:ring-sage-300 transition-all"
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-ink-600 text-sm">{profile.user.name}</p>
                            <p className="text-xs text-ink-400 mt-0.5">{profile.description}</p>
                            {profile.user.staffRole && (
                              <p className="text-xs text-sage-600 mt-0.5">{getStaffRoleLabel(profile.user.staffRole)}</p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Footer + toggle */}
          <div className="mt-10 flex flex-col items-center gap-4">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs text-ink-500 hover:text-sage-600 transition-colors"
            >
              <Mail size={12} strokeWidth={1.5} />
              Entrar com email e senha
            </Link>
            <button
              onClick={() => setMode(mode === 'client' ? 'demo' : 'client')}
              className="flex items-center gap-1.5 text-xs text-ink-300 hover:text-ink-500 transition-colors"
            >
              <Eye size={12} strokeWidth={1.5} />
              {mode === 'client' ? 'Modo demonstração' : 'Modo cliente'}
            </button>
            <p className="text-[10px] text-ink-300">
              {t('app.name')} · {t('app.luxury')}
            </p>
          </div>
        </div>
      </div>

      <QuickLoginModal
        open={modalUser !== null}
        onClose={() => setModalUser(null)}
        prefilledEmail={modalUser?.email ?? ''}
        userName={modalUser?.name ?? ''}
        onSubmit={login}
      />
    </div>
  )
}
