'use client'

import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme, languageLabels, type Language } from '@/contexts/ThemeContext'
import { useRouter } from 'next/navigation'
import { LogOut, User, Bell, Shield, Moon, Sun, Globe, ChevronRight, Check } from 'lucide-react'
import toast from 'react-hot-toast'

export default function SettingsPage() {
  const { currentUser, logout } = useAuth()
  const { theme, toggleTheme, language, setLanguage, t } = useTheme()
  const router = useRouter()

  const handleLogout = () => {
    logout()
    router.push('/')
  }

  const languages: { id: Language; label: string; flag: string }[] = [
    { id: 'pt-BR', label: 'Português (Brasil)', flag: '🇧🇷' },
    { id: 'en', label: 'English', flag: '🇺🇸' },
    { id: 'es', label: 'Español', flag: '🇪🇸' },
  ]

  return (
    <div className="page-enter">
      <Header title={t('settings.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="mb-6">
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('settings.title')}</h1>
          <p className="text-sm text-ink-400">{t('app.name')} — {t('app.subtitle')}</p>
        </div>

        {/* Profile Card */}
        {currentUser && (
          <div className="card-luxury p-5 mb-6 flex items-center gap-4">
            {currentUser.avatar ? (
              <img src={currentUser.avatar} alt={currentUser.name} className="w-14 h-14 rounded-full object-cover ring-2 ring-sage-200" />
            ) : (
              <div className="w-14 h-14 rounded-full bg-sage-100 flex items-center justify-center text-sage-600 font-display text-xl">
                {currentUser.name.charAt(0)}
              </div>
            )}
            <div>
              <p className="font-medium text-ink-600">{currentUser.name}</p>
              <p className="text-sm text-ink-400">{currentUser.email}</p>
              <p className="text-xs text-sage-600 mt-0.5">{currentUser.phone}</p>
            </div>
          </div>
        )}

        <div className="space-y-5">
          {/* Account */}
          <div>
            <h2 className="text-xs font-medium text-ink-400 uppercase tracking-wide mb-2 px-1">{t('settings.account')}</h2>
            <div className="card-luxury divide-y divide-bone-100">
              <button onClick={() => toast.success(t('settings.profile'))} className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-bone-50 transition-colors text-left">
                <span className="text-ink-400"><User size={16} strokeWidth={1.5} /></span>
                <div className="flex-1"><p className="text-sm font-medium text-ink-600">{t('settings.profile')}</p><p className="text-xs text-ink-400">{currentUser?.name}</p></div>
                <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
              </button>
              <button onClick={() => toast.success(t('settings.notifications'))} className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-bone-50 transition-colors text-left">
                <span className="text-ink-400"><Bell size={16} strokeWidth={1.5} /></span>
                <div className="flex-1"><p className="text-sm font-medium text-ink-600">{t('settings.notifications')}</p><p className="text-xs text-ink-400">{t('settings.notificationsDesc')}</p></div>
                <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
              </button>
              <button onClick={() => toast.success(t('settings.security'))} className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-bone-50 transition-colors text-left">
                <span className="text-ink-400"><Shield size={16} strokeWidth={1.5} /></span>
                <div className="flex-1"><p className="text-sm font-medium text-ink-600">{t('settings.security')}</p><p className="text-xs text-ink-400">{t('settings.securityDesc')}</p></div>
                <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
              </button>
            </div>
          </div>

          {/* Preferences */}
          <div>
            <h2 className="text-xs font-medium text-ink-400 uppercase tracking-wide mb-2 px-1">{t('settings.preferences')}</h2>
            <div className="card-luxury divide-y divide-bone-100">
              {/* Dark Mode Toggle */}
              <button onClick={toggleTheme} className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-bone-50 transition-colors text-left">
                <span className="text-ink-400">{theme === 'dark' ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}</span>
                <div className="flex-1">
                  <p className="text-sm font-medium text-ink-600">{t('settings.darkMode')}</p>
                  <p className="text-xs text-ink-400">{t('settings.darkModeDesc')}</p>
                </div>
                <div className={`w-11 h-6 rounded-full transition-colors relative ${theme === 'dark' ? 'bg-sage-500' : 'bg-ink-200'}`}>
                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${theme === 'dark' ? 'translate-x-5' : 'translate-x-0.5'}`} />
                </div>
              </button>

              {/* Language Selector */}
              <div className="px-4 py-3.5">
                <div className="flex items-center gap-3 mb-3">
                  <span className="text-ink-400"><Globe size={16} strokeWidth={1.5} /></span>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-ink-600">{t('settings.language')}</p>
                    <p className="text-xs text-ink-400">{languageLabels[language]}</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  {languages.map(lang => (
                    <button
                      key={lang.id}
                      onClick={() => { setLanguage(lang.id); toast.success(`${lang.label}`) }}
                      className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-medium transition-all border ${
                        language === lang.id
                          ? 'bg-sage-500 text-white border-sage-500'
                          : 'bg-white text-ink-500 border-bone-200 hover:border-sage-300'
                      }`}
                    >
                      <span className="text-base">{lang.flag}</span>
                      {lang.label.split(' ')[0]}
                      {language === lang.id && <Check size={12} strokeWidth={1.5} />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="w-full mt-6 flex items-center justify-center gap-2 py-3.5 border border-status-alert-border text-status-alert rounded-xl text-sm font-medium hover:bg-status-alert-soft transition-colors"
        >
          <LogOut size={16} strokeWidth={1.5} />
          {t('settings.logout')}
        </button>

        <p className="text-center text-xs text-ink-300 mt-6">
          {t('settings.version')}
        </p>
      </div>
    </div>
  )
}
