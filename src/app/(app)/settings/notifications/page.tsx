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
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('notif.title', 'Notificações')} />
        <div className="px-6 py-12 max-w-2xl mx-auto text-center text-sm text-ink-400">
          {tt('common.loading', 'Carregando…')}
        </div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('notif.title', 'Notificações')} />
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
            {tt('notif.title', 'Notificações')}
          </h1>
          <p className="text-sm text-ink-500 mt-1">
            {tt('notif.subtitle', 'Quais eventos te avisam, e por onde.')}
          </p>
        </div>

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
              <div className="grid grid-cols-2 gap-3 mt-3 pl-7">
                <label>
                  <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1 block">
                    {tt('notif.from', 'De')}
                  </span>
                  <input
                    type="time"
                    value={(prefs.quiet_hours_start ?? '22:00:00').slice(0, 5)}
                    onChange={(e) => setQuietHours('quiet_hours_start', e.target.value + ':00')}
                    className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 outline-none tabular-nums font-mono"
                  />
                </label>
                <label>
                  <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1 block">
                    {tt('notif.to', 'Até')}
                  </span>
                  <input
                    type="time"
                    value={(prefs.quiet_hours_end ?? '07:00:00').slice(0, 5)}
                    onChange={(e) => setQuietHours('quiet_hours_end', e.target.value + ':00')}
                    className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 focus:border-sage-300 outline-none tabular-nums font-mono"
                  />
                </label>
              </div>
            )}
          </div>
        </Section>

        <p className="text-[11px] text-ink-400 text-center pt-2">
          {tt('notif.savedAuto', 'Mudanças são salvas automaticamente.')}
        </p>
      </div>
    </div>
  )
}

function Section({
  title, kicker, children,
}: { title: string; kicker?: string; children: React.ReactNode }) {
  return (
    <div>
      {kicker && (
        <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-2 px-1">
          {title}
        </h2>
      )}
      <div className="card-luxury divide-y divide-bone-100">
        {children}
      </div>
    </div>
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
      onClick={onToggle}
      disabled={busy}
      className={cn(
        'w-full flex items-center gap-3 text-left transition-colors',
        compact ? 'py-1' : 'px-4 py-3.5 hover:bg-bone-50',
        busy && 'opacity-60',
      )}
    >
      {icon && <span className="text-ink-400 flex-shrink-0">{icon}</span>}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-ink-700">{label}</p>
        {desc && <p className="text-[11px] text-ink-500 mt-0.5 leading-relaxed">{desc}</p>}
      </div>
      <Switch on={value} />
    </button>
  )
}

function Switch({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        'relative inline-block w-9 h-5 rounded-full transition-colors flex-shrink-0',
        on ? 'bg-sage-500' : 'bg-bone-200',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200',
          on ? 'translate-x-[18px]' : 'translate-x-0.5',
        )}
      />
    </span>
  )
}
