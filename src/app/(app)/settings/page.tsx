'use client'

import Header from '@/components/layout/Header'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  LogOut, User, Bell, Shield, Moon, Sun, Globe, ChevronRight, Check,
  Sparkles, Feather, Gauge, FileLock2, Palette,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme, languageLabels, type Language, type Theme } from '@/contexts/ThemeContext'
import { useFx, type FxPreference } from '@/components/fx/FxProvider'
import { Reveal } from '@/components/fx/Motion'
import { cn } from '@/lib/utils'

const PILL_SPRING = { type: 'spring', stiffness: 420, damping: 36 } as const

/** Liga animações de layout só em FX completo e sem reduced motion. */
function useRichMotion() {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return mode === 'full' && !reduce
}

export default function SettingsPage() {
  const { currentUser, logout } = useAuth()
  const { language, setLanguage, t, tt } = useTheme()
  const router = useRouter()
  const rich = useRichMotion()

  const handleLogout = () => {
    logout()
    router.push('/')
  }

  const languages: { id: Language; label: string; short: string }[] = [
    { id: 'pt-BR', label: 'Português (Brasil)', short: 'PT' },
    { id: 'en', label: 'English',               short: 'EN' },
    { id: 'es', label: 'Español',               short: 'ES' },
  ]

  const accountLinks = [
    {
      href: '/settings/profile',
      icon: <User size={16} strokeWidth={1.5} />,
      title: t('settings.profile'),
      desc: currentUser?.name ?? '',
    },
    {
      href: '/settings/notifications',
      icon: <Bell size={16} strokeWidth={1.5} />,
      title: t('settings.notifications'),
      desc: t('settings.notificationsDesc'),
    },
    {
      href: '/settings/security',
      icon: <Shield size={16} strokeWidth={1.5} />,
      title: t('settings.security'),
      desc: t('settings.securityDesc'),
    },
    {
      href: '/settings/account',
      icon: <FileLock2 size={16} strokeWidth={1.5} />,
      title: tt('account.title', 'Conta & dados'),
      desc: tt('settings.accountDataDesc', 'Exportar, consentimentos, exclusão · LGPD'),
    },
  ]

  return (
    <div>
      <Header title={t('settings.title')} />
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 md:px-10 py-8 md:py-12">
        <Reveal>
          <p className="kicker">{tt('settings.kicker', 'Conta · preferências · aparência')}</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-mh-display-l mt-2">
            {t('settings.title')}
          </h1>
          <p className="text-sm text-ink-400 mt-2 max-w-lg">
            {tt('settings.subtitle', 'Seu perfil, como o sistema te avisa e como ele aparece neste dispositivo.')}
          </p>
        </Reveal>

        <div className="mt-8 md:mt-10 grid gap-6 lg:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] items-start">
          {/* Coluna esquerda — perfil, conta, idioma */}
          <div className="space-y-6">
            {currentUser && (
              <div className="card-luxury liquid-edge p-5 flex items-center gap-4">
                {currentUser.avatar ? (
                  <img
                    src={currentUser.avatar}
                    alt={currentUser.name}
                    className="w-14 h-14 rounded-full object-cover ring-2 ring-white/70 dark:ring-white/10 shadow-glass shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-gradient-to-br from-sage-400 to-ink-700 flex items-center justify-center text-bone-50 font-display text-xl ring-2 ring-white/60 dark:ring-white/10 shrink-0">
                    {currentUser.name.charAt(0)}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-display text-[20px] leading-tight text-ink-700 truncate">{currentUser.name}</p>
                  <p className="text-sm text-ink-400 truncate">{currentUser.email}</p>
                  {currentUser.phone && <p className="mono-label mt-1 truncate">{currentUser.phone}</p>}
                </div>
                <span className="cc-badge-role shrink-0 hidden sm:inline-flex">{t(`role.${currentUser.role}`)}</span>
              </div>
            )}

            <section aria-labelledby="settings-account">
              <h2 id="settings-account" className="kicker mb-3 px-1">{t('settings.account')}</h2>
              <div className="card-luxury overflow-hidden divide-y divide-bone-100">
                {accountLinks.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    className="group flex items-center gap-3 px-4 py-3.5 min-h-[60px] hover:bg-white/40 dark:hover:bg-white/[0.04] transition-colors duration-mh-fast ease-mh"
                  >
                    <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-ink-500 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] dark:shadow-none">
                      {l.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium text-ink-700">{l.title}</span>
                      <span className="block text-xs text-ink-400 truncate">{l.desc}</span>
                    </span>
                    <ChevronRight
                      size={16}
                      strokeWidth={1.5}
                      className="text-ink-300 shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500"
                    />
                  </Link>
                ))}
              </div>
            </section>

            <section aria-labelledby="settings-language">
              <h2 id="settings-language" className="kicker mb-3 px-1">{t('settings.preferences')}</h2>
              <div className="card-luxury p-4 md:p-5">
                <div className="flex items-center gap-3 mb-4">
                  <span className="text-ink-400"><Globe size={16} strokeWidth={1.5} /></span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-ink-700">{t('settings.language')}</p>
                    <p className="text-xs text-ink-400">{languageLabels[language]}</p>
                  </div>
                </div>
                <div
                  role="radiogroup"
                  aria-label={t('settings.language')}
                  className="grid grid-cols-3 gap-1 p-1 rounded-full bg-ink-700/[0.05] dark:bg-white/[0.05] border border-[color:var(--glass-border-soft)]"
                >
                  {languages.map((lang) => {
                    const selected = language === lang.id
                    return (
                      <button
                        key={lang.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setLanguage(lang.id)}
                        className={cn(
                          'relative flex items-center justify-center gap-2 py-2.5 rounded-full text-xs font-medium tap-press transition-colors duration-mh-fast',
                          selected ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700',
                        )}
                      >
                        {selected && <SegmentPill layoutId="settings-lang-pill" rich={rich} />}
                        <span className="relative font-mono text-[11px] tracking-wider">{lang.short}</span>
                        <span className="relative hidden sm:inline">{lang.label.split(' ')[0]}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </section>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-alert-soft/35 px-5 py-3 min-h-[48px] text-sm font-medium text-status-alert hover:bg-alert-soft/10 transition-colors duration-mh-fast ease-mh tap-press"
            >
              <LogOut size={16} strokeWidth={1.5} />
              {t('settings.logout')}
            </button>
          </div>

          {/* Coluna direita — aparência */}
          <AppearancePanel />
        </div>

        <p className="mono-label text-center mt-12">
          {t('app.name')} · {new Date().getFullYear()}
        </p>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════
// Aparência — tema (ThemeContext) + efeitos visuais (FxProvider).
// Ambos já persistem em localStorage; aqui é só a interface.
// ═══════════════════════════════════════════════════════════════════════

function AppearancePanel() {
  const { theme, setTheme, tt } = useTheme()
  const { preference, mode, setPreference } = useFx()
  const rich = useRichMotion()

  const themes: { id: Theme; label: string; hint: string; icon: React.ReactNode }[] = [
    { id: 'light', label: tt('settings.themeLight', 'Claro'), hint: tt('settings.themeLightHint', 'Marfim e petróleo'), icon: <Sun size={16} strokeWidth={1.5} /> },
    { id: 'dark', label: tt('settings.themeDark', 'Escuro'), hint: tt('settings.themeDarkHint', 'Petróleo profundo'), icon: <Moon size={16} strokeWidth={1.5} /> },
  ]

  const effects: { id: FxPreference; label: string; hint: string; icon: React.ReactNode }[] = [
    {
      id: 'auto',
      label: tt('settings.fxAuto', 'Automático'),
      hint: tt('settings.fxAutoHint', 'Escolhe pelo desempenho deste dispositivo.'),
      icon: <Gauge size={15} strokeWidth={1.5} />,
    },
    {
      id: 'full',
      label: tt('settings.fxFull', 'Completo'),
      hint: tt('settings.fxFullHint', 'Vidro, reflexo que segue o cursor e movimento.'),
      icon: <Sparkles size={15} strokeWidth={1.5} />,
    },
    {
      id: 'lite',
      label: tt('settings.fxLite', 'Leve'),
      hint: tt('settings.fxLiteHint', 'Mesmo visual, sem desfoque nem fundo animado. Para máquinas modestas.'),
      icon: <Feather size={15} strokeWidth={1.5} />,
    },
  ]
  const activeEffect = effects.find((e) => e.id === preference) ?? effects[0]
  const modeLabel = mode === 'full' ? tt('settings.fxFull', 'Completo') : tt('settings.fxLite', 'Leve')

  return (
    <section aria-labelledby="settings-appearance" className="lg:sticky lg:top-24">
      <h2 id="settings-appearance" className="kicker mb-3 px-1">{tt('settings.appearance', 'Aparência')}</h2>
      <div className="card-luxury p-5 md:p-6 space-y-6">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20">
            <Palette size={18} strokeWidth={1.5} />
          </span>
          <div className="min-w-0">
            <p className="font-display text-[22px] leading-tight text-ink-700">{tt('settings.appearanceTitle', 'Tema e efeitos')}</p>
            <p className="text-sm text-ink-400 mt-1">{tt('settings.appearanceDesc', 'Salvo neste dispositivo. Muda na hora.')}</p>
          </div>
        </div>

        <GlassPreview rich={rich} />

        {/* Tema */}
        <fieldset>
          <legend className="cc-label">{tt('settings.theme', 'Tema')}</legend>
          <div role="radiogroup" aria-label={tt('settings.theme', 'Tema')} className="grid grid-cols-2 gap-3">
            {themes.map((th) => {
              const selected = theme === th.id
              return (
                <button
                  key={th.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTheme(th.id)}
                  className={cn(
                    'group relative text-left rounded-[18px] p-2.5 border transition-[border-color,box-shadow,background-color] duration-mh-base ease-mh tap-press',
                    selected
                      ? 'border-clay-400/60 bg-white/50 dark:bg-white/[0.06] shadow-[0_0_0_3px_rgba(217,98,28,0.16)]'
                      : 'border-[color:var(--glass-border-soft)] hover:border-sage-500/30 hover:bg-white/30 dark:hover:bg-white/[0.03]',
                  )}
                >
                  <ThemeSwatch dark={th.id === 'dark'} />
                  <span className="mt-2.5 flex items-center gap-2 px-1">
                    <span className={cn('shrink-0', selected ? 'text-clay-500' : 'text-ink-400')}>{th.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink-700">{th.label}</span>
                      <span className="block text-[11px] text-ink-400 truncate">{th.hint}</span>
                    </span>
                    <AnimatePresence initial={false}>
                      {selected && (
                        <motion.span
                          key="check"
                          initial={rich ? { scale: 0, opacity: 0 } : false}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={rich ? { scale: 0, opacity: 0 } : undefined}
                          transition={PILL_SPRING}
                          className="w-5 h-5 rounded-full bg-clay-500 text-bone-50 flex items-center justify-center shrink-0"
                        >
                          <Check size={12} strokeWidth={1.5} />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>

        {/* Efeitos visuais */}
        <fieldset>
          <legend className="cc-label">{tt('settings.fx', 'Efeitos visuais')}</legend>
          <div
            role="radiogroup"
            aria-label={tt('settings.fx', 'Efeitos visuais')}
            className="grid grid-cols-3 gap-1 p-1 rounded-full bg-ink-700/[0.05] dark:bg-white/[0.05] border border-[color:var(--glass-border-soft)]"
          >
            {effects.map((fx) => {
              const selected = preference === fx.id
              return (
                <button
                  key={fx.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPreference(fx.id)}
                  className={cn(
                    'relative flex items-center justify-center gap-1.5 px-2 py-2.5 rounded-full text-[13px] font-medium tap-press transition-colors duration-mh-fast',
                    selected ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  {selected && <SegmentPill layoutId="settings-fx-pill" rich={rich} />}
                  <span className={cn('relative shrink-0', selected && fx.id !== 'lite' && 'text-clay-500')}>{fx.icon}</span>
                  <span className="relative truncate">{fx.label}</span>
                </button>
              )
            })}
          </div>
          <div className="mt-3 flex items-start justify-between gap-3 px-1">
            <p className="text-xs text-ink-400 leading-relaxed" aria-live="polite">{activeEffect.hint}</p>
            {preference === 'auto' && (
              <span className="mono-label shrink-0 whitespace-nowrap">
                {tt('settings.fxNow', 'agora')} · {modeLabel}
              </span>
            )}
          </div>
        </fieldset>
      </div>
    </section>
  )
}

/** Pílula de seleção que desliza entre opções (layoutId) — estática em lite. */
function SegmentPill({ layoutId, rich }: { layoutId: string; rich: boolean }) {
  if (!rich) return <span aria-hidden className="absolute inset-0 rounded-full mh-nav-pill" />
  return (
    <motion.span
      aria-hidden
      layoutId={layoutId}
      transition={PILL_SPRING}
      className="absolute inset-0 rounded-full mh-nav-pill"
    />
  )
}

/** Miniatura do tema — cores fixas da paleta (não seguem o tema atual). */
function ThemeSwatch({ dark }: { dark: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative block h-[68px] rounded-[12px] overflow-hidden border',
        dark ? 'bg-petroleo-800 border-petroleo-500/60' : 'bg-marfim-50 border-marfim-300',
      )}
    >
      <span className={cn('absolute -left-4 -top-6 h-16 w-16 rounded-full blur-xl', dark ? 'bg-verdigris-500/70' : 'bg-verdigris-300/60')} />
      <span className={cn('absolute -right-3 -bottom-6 h-14 w-14 rounded-full blur-xl', dark ? 'bg-ember-400/35' : 'bg-ember-300/45')} />
      <span
        className={cn(
          'absolute left-2.5 top-2.5 bottom-2.5 w-3 rounded-[6px] border',
          dark ? 'bg-petroleo-600/80 border-marfim-100/10' : 'bg-white/70 border-white',
        )}
      />
      <span
        className={cn(
          'absolute left-7 right-2.5 top-2.5 h-[30px] rounded-[8px] border p-1.5',
          dark ? 'bg-petroleo-600/70 border-marfim-100/10' : 'bg-white/70 border-white',
        )}
      >
        <span className={cn('block h-1.5 w-2/3 rounded-full', dark ? 'bg-marfim-100/70' : 'bg-petroleo-700/70')} />
        <span className={cn('mt-1 block h-1 w-1/3 rounded-full', dark ? 'bg-marfim-100/30' : 'bg-petroleo-700/25')} />
      </span>
      <span className="absolute right-2.5 bottom-2.5 h-3 w-8 rounded-full bg-ember-500" />
    </span>
  )
}

/**
 * Prévia ao vivo — um card de vidro sobre uma aurora em miniatura.
 * Usa as mesmas CSS vars do sistema (--glass-*), então reflete na hora
 * o tema e o modo leve. O vidro é aplicado inline porque o CSS global
 * neutraliza vidro aninhado em .card-luxury.
 */
function GlassPreview({ rich }: { rich: boolean }) {
  const { tt } = useTheme()
  const { mode } = useFx()
  return (
    <div
      aria-hidden
      className="relative h-[176px] rounded-[18px] overflow-hidden border border-[color:var(--glass-border-soft)] bg-marfim-100/60 dark:bg-petroleo-800/70"
    >
      {/* Trama fina — o desfoque do vidro fica visível sobre ela */}
      <span className="absolute inset-0 opacity-60 bg-[radial-gradient(circle_at_center,rgba(14,42,51,0.28)_1px,transparent_1.6px)] dark:bg-[radial-gradient(circle_at_center,rgba(237,228,211,0.22)_1px,transparent_1.6px)] [background-size:14px_14px]" />
      <span className={cn('absolute -left-8 -top-10 h-36 w-36 rounded-full bg-sage-400/60 blur-2xl', rich && 'animate-mh-float')} />
      <span
        className={cn('absolute -right-10 -bottom-14 h-40 w-40 rounded-full bg-clay-400/50 blur-2xl', rich && 'animate-mh-float')}
        style={rich ? { animationDelay: '-4s' } : undefined}
      />
      <span className="absolute left-[38%] top-[18%] h-16 w-16 rounded-full bg-ink-700/20 dark:bg-sage-300/20 blur-xl" />

      <div
        className="glass-interactive absolute inset-x-5 sm:inset-x-8 top-1/2 -translate-y-1/2 isolate overflow-hidden rounded-[18px] p-4"
        style={{
          backgroundColor: 'var(--glass-bg)',
          backgroundImage: 'linear-gradient(160deg, var(--glass-tint), transparent 46%)',
          border: '1px solid var(--glass-border)',
          boxShadow: 'var(--glass-shadow)',
          WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(var(--glass-saturate))',
          backdropFilter: 'blur(var(--glass-blur)) saturate(var(--glass-saturate))',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="kicker">{tt('settings.preview', 'Prévia')}</span>
          <span className="mono-label">
            {mode === 'full' ? tt('settings.previewFull', 'vidro · movimento') : tt('settings.previewLite', 'leve · sem desfoque')}
          </span>
        </div>
        <p className="font-display text-[22px] leading-tight text-ink-700 mt-2">{tt('settings.previewRoom', 'Quarto 204')}</p>
        <div className="mt-1.5 flex items-center gap-2 text-xs text-ink-400">
          <span className="w-2 h-2 rounded-full status-dot-green shrink-0" />
          {tt('settings.previewStatus', 'Pronto para check-in · 14:30')}
        </div>
        <div className="mt-3 h-1.5 rounded-full bg-ink-700/10 dark:bg-white/10 overflow-hidden">
          <span className="block h-full w-[72%] rounded-full bg-gradient-to-r from-sage-500 to-sage-400" />
        </div>
      </div>
    </div>
  )
}
