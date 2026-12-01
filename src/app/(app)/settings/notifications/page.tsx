'use client'

/**
 * /settings/notifications · preferências reais persistidas em
 * notification_preferences (migration 102).
 *
 * Substitui o toast.success() fake em /settings.
 * Cada toggle dispara UPDATE no banco direto, sem botão "Salvar"
 * (UX mais fluida pra preferências booleanas).
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Bell, Mail, MessageSquare, Smartphone, Moon } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Prefs = {
  id: string
  email_enabled: boolean
  push_enabled: boolean
  whatsapp_enabled: boolean
  sms_enabled: boolean
  on_arrival_today: boolean
  on_late_arrival: boolean
  on_departure_unpaid: boolean
  on_urgent_maintenance: boolean
  on_low_stock: boolean
  on_new_review: boolean
  on_low_nps: boolean
  on_pending_approval: boolean
  on_overdue_invoice: boolean
  on_yield_suggestion: boolean
  quiet_hours_start: string | null
  quiet_hours_end: string | null
  quiet_hours_enabled: boolean
}

type ToggleKey = keyof Omit<Prefs, 'id' | 'quiet_hours_start' | 'quiet_hours_end'>

export default function NotificationsSettingsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('get_my_notification_prefs', {
        p_property_id: propertyId,
      })
      if (error) { toast.error(error.message); return }
      if (data) setPrefs(data as Prefs)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function toggle(key: ToggleKey) {
    if (!prefs) return
    const newValue = !prefs[key]
    setBusy(key)
    // Optimistic update
    setPrefs({ ...prefs, [key]: newValue })
    const { error } = await supabase
      .from('notification_preferences')
      .update({ [key]: newValue, updated_at: new Date().toISOString() })
      .eq('id', prefs.id)
    setBusy(null)
    if (error) {
      // Revert
      setPrefs({ ...prefs, [key]: !newValue })
      toast.error(error.message)
    }
  }

  async function setQuietHours(field: 'quiet_hours_start' | 'quiet_hours_end', value: string) {
    if (!prefs) return
    setPrefs({ ...prefs, [field]: value })
    await supabase
      .from('notification_preferences')
      .update({ [field]: value, updated_at: new Date().toISOString() })
      .eq('id', prefs.id)
  }

  if (loading || !prefs) {
    return (
      <div>
        <Header title={tt('notif.title', 'Notificações')} />
        <div className="mx-auto max-w-2xl px-4 sm:px-6 md:px-10 py-8 md:py-10 space-y-6">
          <BackLink label={tt('settings.title', 'Configurações')} />
          <PageHero tt={tt} />
          {loading ? (
            <div className="space-y-6" aria-busy="true" aria-live="polite">
              {[4, 6].map((rows, s) => (
                <div key={s}>
                  <div className="h-2.5 w-20 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06] mb-3 ml-1" />
                  <div className="card-luxury divide-y divide-bone-100">
                    {Array.from({ length: rows }).map((_, i) => (
                      <div key={i} className="px-4 py-4 flex items-center gap-3">
                        <div className="flex-1 space-y-2">
                          <div className="h-3 w-1/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                          <div className="h-2.5 w-2/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                        </div>
                        <div className="w-11 h-6 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="card-luxury p-8 text-center">
              <p className="font-display text-[22px] text-ink-700">
                {tt('notif.loadError', 'Não foi possível carregar suas preferências.')}
              </p>
              <p className="text-sm text-ink-400 mt-2">{tt('notif.loadErrorHint', 'Tente de novo em um momento.')}</p>
              <button type="button" onClick={() => void load()} className="cc-btn-secondary mt-5">
                {tt('common.retry', 'Tentar de novo')}
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div>
      <Header title={tt('notif.title', 'Notificações')} />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 md:px-10 py-8 md:py-10 space-y-6">
        <BackLink label={tt('settings.title', 'Configurações')} />
        <PageHero tt={tt} />

        {/* Canais */}
        <Section title={tt('notif.channels', 'Canais')} kicker="Canais">
          <ToggleRow
            icon={<Mail size={14} strokeWidth={1.5} />}
            label={tt('notif.email', 'Email')}
            desc={tt('notif.emailDesc', 'Recebe resumos e alertas no seu inbox.')}
            value={prefs.email_enabled}
            busy={busy === 'email_enabled'}
            onToggle={() => toggle('email_enabled')}
          />
          <ToggleRow
            icon={<Bell size={14} strokeWidth={1.5} />}
            label={tt('notif.push', 'Push')}
            desc={tt('notif.pushDesc', 'No browser e no app desktop quando estiver aberto.')}
            value={prefs.push_enabled}
            busy={busy === 'push_enabled'}
            onToggle={() => toggle('push_enabled')}
          />
          <ToggleRow
            icon={<MessageSquare size={14} strokeWidth={1.5} />}
            label={tt('notif.whatsapp', 'WhatsApp')}
            desc={tt('notif.whatsappDesc', 'Avisos pelo WhatsApp Business (em breve).')}
            value={prefs.whatsapp_enabled}
            busy={busy === 'whatsapp_enabled'}
            onToggle={() => toggle('whatsapp_enabled')}
          />
          <ToggleRow
            icon={<Smartphone size={14} strokeWidth={1.5} />}
            label={tt('notif.sms', 'SMS')}
            desc={tt('notif.smsDesc', 'Apenas alertas urgentes.')}
            value={prefs.sms_enabled}
            busy={busy === 'sms_enabled'}
            onToggle={() => toggle('sms_enabled')}
          />
        </Section>

        {/* Eventos operacionais */}
        <Section title={tt('notif.events', 'Eventos')} kicker="Eventos">
          <ToggleRow
            label={tt('notif.arrivalToday', 'Chegada hoje')}
            desc={tt('notif.arrivalTodayDesc', 'Resumo das chegadas previstas pra hoje, manhã.')}
            value={prefs.on_arrival_today}
            busy={busy === 'on_arrival_today'}
            onToggle={() => toggle('on_arrival_today')}
          />
          <ToggleRow
            label={tt('notif.lateArrival', 'Chegada atrasada')}
            desc={tt('notif.lateArrivalDesc', 'Hóspede passou da hora prevista de check-in.')}
            value={prefs.on_late_arrival}
            busy={busy === 'on_late_arrival'}
            onToggle={() => toggle('on_late_arrival')}
          />
          <ToggleRow
            label={tt('notif.departureUnpaid', 'Saída com saldo aberto')}
            desc={tt('notif.departureUnpaidDesc', 'Hóspede de check-out hoje com folio devendo.')}
            value={prefs.on_departure_unpaid}
            busy={busy === 'on_departure_unpaid'}
            onToggle={() => toggle('on_departure_unpaid')}
          />
          <ToggleRow
            label={tt('notif.urgentMaintenance', 'Manutenção urgente')}
            desc={tt('notif.urgentMaintenanceDesc', 'Chamado novo com prioridade urgente.')}
            value={prefs.on_urgent_maintenance}
            busy={busy === 'on_urgent_maintenance'}
            onToggle={() => toggle('on_urgent_maintenance')}
          />
          <ToggleRow
            label={tt('notif.lowStock', 'Estoque baixo')}
            desc={tt('notif.lowStockDesc', 'Item bate o limite mínimo configurado.')}
            value={prefs.on_low_stock}
            busy={busy === 'on_low_stock'}
            onToggle={() => toggle('on_low_stock')}
          />
          <ToggleRow
            label={tt('notif.newReview', 'Nova review')}
            desc={tt('notif.newReviewDesc', 'Nova avaliação publicada por hóspede.')}
            value={prefs.on_new_review}
            busy={busy === 'on_new_review'}
            onToggle={() => toggle('on_new_review')}
          />
          <ToggleRow
            label={tt('notif.lowNps', 'NPS baixo')}
            desc={tt('notif.lowNpsDesc', 'Survey com nota ≤ 6 — atenção imediata.')}
            value={prefs.on_low_nps}
            busy={busy === 'on_low_nps'}
            onToggle={() => toggle('on_low_nps')}
          />
          <ToggleRow
            label={tt('notif.pendingApproval', 'Aprovação financeira')}
            desc={tt('notif.pendingApprovalDesc', 'Pedido de compra aguardando você.')}
            value={prefs.on_pending_approval}
            busy={busy === 'on_pending_approval'}
            onToggle={() => toggle('on_pending_approval')}
          />
          <ToggleRow
            label={tt('notif.overdueInvoice', 'Fatura vencida')}
            desc={tt('notif.overdueInvoiceDesc', 'NF emitida e ainda não recebida.')}
            value={prefs.on_overdue_invoice}
            busy={busy === 'on_overdue_invoice'}
            onToggle={() => toggle('on_overdue_invoice')}
          />
          <ToggleRow
            label={tt('notif.yieldSuggestion', 'Sugestão de tarifa')}
            desc={tt('notif.yieldSuggestionDesc', 'Yield manager sugere ajuste pra próximas datas.')}
            value={prefs.on_yield_suggestion}
            busy={busy === 'on_yield_suggestion'}
            onToggle={() => toggle('on_yield_suggestion')}
          />
        </Section>

        {/* Quiet hours */}
        <Section title={tt('notif.quietHours', 'Não perturbe')} kicker="Quiet hours">
          <div className="px-4 py-3.5">
            <ToggleRow
              icon={<Moon size={14} strokeWidth={1.5} />}
              label={tt('notif.quietHoursEnabled', 'Silenciar push em horários definidos')}
              desc={tt('notif.quietHoursDesc', 'Push desativado entre os horários abaixo. Email e SMS continuam.')}
              value={prefs.quiet_hours_enabled}
              busy={busy === 'quiet_hours_enabled'}
              onToggle={() => toggle('quiet_hours_enabled')}
              compact
            />
            {prefs.quiet_hours_enabled && (
              <div className="grid grid-cols-2 gap-3 mt-4 pl-11 animate-fade-in">
                <label>
                  <span className="cc-label">{tt('notif.from', 'De')}</span>
                  <input
                    type="time"
                    value={(prefs.quiet_hours_start ?? '22:00:00').slice(0, 5)}
                    onChange={(e) => setQuietHours('quiet_hours_start', e.target.value + ':00')}
                    className="input font-mono tabular-nums"
                  />
                </label>
                <label>
                  <span className="cc-label">{tt('notif.to', 'Até')}</span>
                  <input
                    type="time"
                    value={(prefs.quiet_hours_end ?? '07:00:00').slice(0, 5)}
                    onChange={(e) => setQuietHours('quiet_hours_end', e.target.value + ':00')}
                    className="input font-mono tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>
        </Section>

        <p className="mono-label text-center pt-2">
          {tt('notif.savedAuto', 'Mudanças são salvas automaticamente.')}
        </p>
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

function PageHero({ tt }: { tt: (k: string, f: string) => string }) {
  return (
    <Reveal>
      <p className="kicker">{tt('settings.account', 'Conta')}</p>
      <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[30px] md:text-[40px] mt-2">
        {tt('notif.title', 'Notificações')}
      </h1>
      <p className="text-sm text-ink-400 mt-2">
        {tt('notif.subtitle', 'Quais eventos te avisam, e por onde.')}
      </p>
    </Reveal>
  )
}

function Section({
  title, kicker, children,
}: { title: string; kicker?: string; children: React.ReactNode }) {
  return (
    <section>
      {kicker && (
        <h2 className="kicker mb-3 px-1">
          {title}
        </h2>
      )}
      <div className="card-luxury overflow-hidden divide-y divide-bone-100">
        {children}
      </div>
    </section>
  )
}

function ToggleRow({
  icon, label, desc, value, busy, onToggle, compact,
}: {
  icon?: React.ReactNode
  label: string
  desc?: string
  value: boolean
  busy: boolean
  onToggle: () => void
  compact?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={onToggle}
      disabled={busy}
      className={cn(
        'w-full flex items-center gap-3 text-left transition-colors duration-mh-fast ease-mh',
        compact ? 'py-1' : 'px-4 py-3.5 min-h-[60px] hover:bg-white/40 dark:hover:bg-white/[0.04]',
        busy && 'opacity-60',
      )}
    >
      {icon && (
        <span
          className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center shrink-0 border transition-colors duration-mh-base',
            value
              ? 'text-sage-600 bg-sage-500/10 border-sage-500/20'
              : 'text-ink-400 bg-white/40 dark:bg-white/[0.05] border-white/60 dark:border-white/10',
          )}
        >
          {icon}
        </span>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-ink-700">{label}</p>
        {desc && <p className="text-xs text-ink-400 mt-0.5 leading-relaxed">{desc}</p>}
      </div>
      <Switch on={value} />
    </button>
  )
}

/** Toggle líquido — thumb em marfim (não usa bg-white: o dark mode o apaga). */
function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex items-center w-11 h-6 rounded-full flex-shrink-0 border transition-colors duration-mh-base ease-mh',
        'shadow-[inset_0_1px_2px_rgba(14,42,51,0.18)]',
        on ? 'bg-sage-500 border-sage-600/40' : 'bg-ink-700/15 dark:bg-white/15 border-transparent',
      )}
    >
      <span
        className={cn(
          'absolute top-[3px] left-[3px] w-[18px] h-[18px] rounded-full bg-marfim-50',
          'shadow-[0_1px_3px_rgba(4,18,22,0.3),inset_0_1px_0_rgba(255,255,255,0.9)]',
          'transition-transform duration-mh-base ease-mh-spring',
          on ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </span>
  )
}
