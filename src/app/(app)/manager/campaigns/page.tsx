'use client'

/**
 * Marketing Campaigns — fecha o loop CRM (Sprint 16) + Templates (seed 069).
 *
 * Lista de campanhas com KPIs em cima, chip de status, cards com taxa
 * de abertura. Botão "Nova campanha" abre wizard inline (segmento →
 * canal → template → quando enviar).
 *
 * Backend: campaign_list, campaign_stats, campaign_preview, campaign_create,
 * campaign_send (migration 070).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Megaphone, Plus, Send, Calendar, Mail, MessageCircle, Smartphone,
  Eye, MousePointerClick, X, Crown, Sparkles, Moon, Cake, UserPlus,
  Users, TrendingUp, Clock, ChevronRight, FileText, Inbox, CheckCircle2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Stats = {
  ok: boolean
  total: number
  active: number
  drafts: number
  total_reach: number
  avg_open_rate: number
}

type Campaign = {
  id: string
  name: string
  description: string | null
  segment: 'all' | 'vip' | 'frequent' | 'dormant' | 'birthday' | 'new'
  channel: 'email' | 'whatsapp' | 'sms'
  template_kind: string | null
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled'
  recipients_count: number
  sent_count: number
  opened_count: number
  clicked_count: number
  open_rate: number
  click_rate: number
  scheduled_for: string | null
  sent_at: string | null
  created_at: string
  created_by_name: string | null
}

type Template = {
  id: string
  kind: string
  channel: string
  subject: string | null
  body: string
}

type PreviewResult = {
  ok: boolean
  total_matched: number
  eligible_with_optin: number
  sample: Array<{ id: string; full_name: string; segment: string; email: string | null; phone: string | null }>
}

const SEGMENT_LABEL: Record<Campaign['segment'], { label: string; icon: React.ReactNode; cls: string }> = {
  all:      { label: 'Todos',         icon: <Users size={11} strokeWidth={1.5} />,    cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  vip:      { label: 'VIPs',          icon: <Crown size={11} strokeWidth={1.5} />,    cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  frequent: { label: 'Frequentes',    icon: <Sparkles size={11} strokeWidth={1.5} />, cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  dormant:  { label: 'Dormentes',     icon: <Moon size={11} strokeWidth={1.5} />,     cls: 'bg-bone-100 border-bone-300 text-ink-500' },
  birthday: { label: 'Aniversariantes', icon: <Cake size={11} strokeWidth={1.5} />,   cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  new:      { label: 'Novos',         icon: <UserPlus size={11} strokeWidth={1.5} />, cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

const CHANNEL_LABEL: Record<Campaign['channel'], { label: string; icon: React.ReactNode }> = {
  email:    { label: 'Email',    icon: <Mail size={12} strokeWidth={1.5} /> },
  whatsapp: { label: 'WhatsApp', icon: <MessageCircle size={12} strokeWidth={1.5} /> },
  sms:      { label: 'SMS',      icon: <Smartphone size={12} strokeWidth={1.5} /> },
}

const STATUS_LABEL: Record<Campaign['status'], { label: string; cls: string; icon?: React.ReactNode }> = {
  draft:     { label: 'Rascunho',   cls: 'bg-bone-100 border-bone-200 text-ink-500',   icon: <FileText size={11} strokeWidth={1.5} /> },
  scheduled: { label: 'Agendada',   cls: 'bg-sage-50 border-sage-200 text-sage-700',   icon: <Clock size={11} strokeWidth={1.5} /> },
  sending:   { label: 'Enviando…',  cls: 'bg-clay-50 border-clay-200 text-clay-600',   icon: <Send size={11} strokeWidth={1.5} /> },
  sent:      { label: 'Enviada',    cls: 'bg-bone-100 border-bone-300 text-ink-600',      icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  cancelled: { label: 'Cancelada',  cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

function formatDateBR(d: string | null): string {
  if (!d) return '—'
  return new Date(d).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function relativeFromNow(d: string | null): string {
  if (!d) return '—'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / (1000 * 60 * 60 * 24))
  if (days < 0) return `em ${Math.abs(days)}d`
  if (days === 0) return 'hoje'
  if (days < 7) return `há ${days}d`
  if (days < 30) return `há ${Math.floor(days / 7)}sem`
  if (days < 365) return `há ${Math.floor(days / 30)}m`
  return `há ${Math.floor(days / 365)}a`
}

export default function CampaignsPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<Stats | null>(null)
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [statusFilter, setStatusFilter] = useState<'all' | Campaign['status']>('all')
  const [showWizard, setShowWizard] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [statsRes, listRes] = await Promise.all([
      supabase.rpc('campaign_stats', { p_property_id: propertyId }),
      supabase.rpc('campaign_list',  { p_property_id: propertyId, p_status_filter: statusFilter }),
    ])
    if (!statsRes.error) setStats(statsRes.data as Stats)
    if (!listRes.error) {
      const r = listRes.data as { ok: boolean; campaigns: Campaign[] } | null
      setCampaigns(r?.campaigns ?? [])
    }
    setLoading(false)
  }, [propertyId, statusFilter])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.campaigns', 'Campanhas')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0 max-w-2xl">
              <p className="kicker mb-3">Relacionamento · campanhas</p>
              <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
                Campanhas
              </h1>
              <p className="mt-2 text-sm text-ink-400">
                Recupere dormentes, celebre aniversariantes e nutra VIPs com segmentos do CRM e templates prontos.
              </p>
            </div>
            <button onClick={() => setShowWizard(true)} className="cc-btn-primary !py-2 self-start md:self-auto">
              <Plus size={16} strokeWidth={1.5} />
              <span className="hidden sm:inline">Nova campanha</span>
            </button>
          </header>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile icon={<Megaphone size={16} strokeWidth={1.5} />}
            label="Campanhas" value={stats ? stats.total : null} hint={`${stats?.drafts ?? 0} em rascunho`} />
          <KpiTile icon={<Calendar size={16} strokeWidth={1.5} />}
            label="Ativas" value={stats ? stats.active : null} hint="agendadas e em envio" tone="active" />
          <KpiTile icon={<Users size={16} strokeWidth={1.5} />}
            label="Alcance" value={stats ? stats.total_reach : null} hint="hóspedes únicos" />
          <KpiTile icon={<Eye size={16} strokeWidth={1.5} />}
            label="Abertura" value={stats ? stats.avg_open_rate : null}
            format={n => `${n.toFixed(1)}%`} hint="média das enviadas" tone="success" />
        </div>

        {/* Filtro de status */}
        <Reveal delay={0.05}>
          <div role="tablist" aria-label="Status" className="glass-subtle inline-flex flex-wrap items-center gap-1 rounded-[22px] p-1">
            {(['all', 'draft', 'scheduled', 'sent', 'cancelled'] as const).map(st => (
              <button
                key={st}
                role="tab"
                aria-selected={statusFilter === st}
                onClick={() => setStatusFilter(st)}
                className={cn(SEG_BTN, statusFilter === st ? SEG_ON : SEG_OFF)}
              >
                {st === 'all' ? 'Todas' : STATUS_LABEL[st as Campaign['status']]?.label ?? st}
              </button>
            ))}
          </div>
        </Reveal>

        {/* Lista */}
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" aria-busy="true" aria-live="polite">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-44 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
            <span className="sr-only">Carregando campanhas</span>
          </div>
        ) : campaigns.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Megaphone size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nenhuma campanha ainda."
              description="Comece pelos hóspedes dormentes. Eles voltam mais fácil do que parece."
              meta="campanhas · 0"
              action={
                <button onClick={() => setShowWizard(true)} className="cc-btn-primary">
                  <Plus size={14} strokeWidth={1.5} /> Nova campanha
                </button>
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {campaigns.map(c => <CampaignCard key={c.id} campaign={c} />)}
          </div>
        )}
      </div>

      {/* Wizard */}
      {showWizard && (
        <CampaignWizard
          propertyId={propertyId}
          onClose={() => setShowWizard(false)}
          onCreated={() => { setShowWizard(false); load() }}
        />
      )}
    </div>
  )
}

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'
const CHIP = 'text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1'
const OPTION = 'rounded-[16px] border text-left transition-[border-color,background-color,box-shadow] duration-mh-fast ease-mh'
const OPTION_ON = 'border-sage-400 bg-sage-50 ring-2 ring-sage-400/25'
const OPTION_OFF = 'border-bone-200 hover:border-sage-300 hover:bg-sage-500/[0.04]'

function KpiTile({
  icon, label, value, format, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | null
  format?: (n: number) => string
  hint?: string
  tone?: 'active' | 'success'
}) {
  const iconCls = tone === 'active' ? 'text-clay-500' : tone === 'success' ? 'text-sage-500' : 'text-ink-300'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className={cn('shrink-0', iconCls)}>{icon}</span>
      </div>
      <div className="mt-3 font-display text-[34px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
        {value === null ? '—' : <CountUp value={value} format={format} />}
      </div>
      {hint && <div className="mono-label mt-2.5 truncate">{hint}</div>}
    </div>
  )
}

function CampaignCard({ campaign }: { campaign: Campaign }) {
  const seg = SEGMENT_LABEL[campaign.segment] ?? SEGMENT_LABEL.all
  const ch = CHANNEL_LABEL[campaign.channel]
  const st = STATUS_LABEL[campaign.status]

  return (
    <Link href={`/manager/campaigns/${campaign.id}`}
      className="card-luxury hover-lift p-4 md:p-5 group block">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex-1 min-w-0">
          <p className="font-display text-lg leading-tight text-ink-700 truncate transition-colors duration-mh-fast group-hover:text-sage-600">{campaign.name}</p>
          {campaign.description && (
            <p className="text-xs text-ink-400 mt-1 line-clamp-2">{campaign.description}</p>
          )}
        </div>
        <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 shrink-0 mt-1 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500" />
      </div>

      <div className="flex items-center gap-1.5 flex-wrap mb-4">
        <span className={cn(CHIP, seg.cls)}>
          {seg.icon} {seg.label}
        </span>
        <span className={cn(CHIP, 'bg-bone-100 border-bone-200 text-ink-500')}>
          {ch.icon} {ch.label}
        </span>
        <span className={cn(CHIP, st.cls)}>
          {st.icon} {st.label}
        </span>
      </div>

      {campaign.status === 'sent' ? (
        <div className="grid grid-cols-3 gap-3 pt-4 border-t border-bone-200">
          <div>
            <div className="mono-label">Alcance</div>
            <div className="font-display text-xl leading-tight text-ink-700 tabular-nums">{campaign.sent_count}</div>
          </div>
          <div>
            <div className="mono-label">Abertura</div>
            <div className="font-display text-xl leading-tight text-sage-600 tabular-nums">{campaign.open_rate}%</div>
            <div className="font-mono text-[10.5px] text-ink-400">{campaign.opened_count} aberturas</div>
          </div>
          <div>
            <div className="mono-label">Cliques</div>
            <div className="font-display text-xl leading-tight text-clay-500 tabular-nums">{campaign.click_rate}%</div>
            <div className="font-mono text-[10.5px] text-ink-400">{campaign.clicked_count} cliques</div>
          </div>
        </div>
      ) : campaign.status === 'scheduled' ? (
        <div className="pt-3 border-t border-bone-200 mono-label inline-flex items-center gap-1.5 w-full">
          <Clock size={11} strokeWidth={1.5} />
          envio · {formatDateBR(campaign.scheduled_for)} {campaign.scheduled_for ? `· ${new Date(campaign.scheduled_for).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}` : ''}
        </div>
      ) : campaign.status === 'draft' ? (
        <div className="pt-3 border-t border-bone-200 mono-label">
          rascunho · {campaign.created_by_name ?? '—'} · {relativeFromNow(campaign.created_at)}
        </div>
      ) : (
        <div className="pt-3 border-t border-bone-200 mono-label">
          {st.label} · {relativeFromNow(campaign.sent_at ?? campaign.created_at)}
        </div>
      )}
    </Link>
  )
}

// ─────────────────────────────────────────────────────────────────
// Wizard de criação
// ─────────────────────────────────────────────────────────────────

function CampaignWizard({
  propertyId, onClose, onCreated,
}: {
  propertyId: string | undefined
  onClose: () => void
  onCreated: () => void
}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [segment, setSegment] = useState<Campaign['segment']>('dormant')
  const [channel, setChannel] = useState<Campaign['channel']>('email')
  const [templateId, setTemplateId] = useState<string>('')
  const [scheduleNow, setScheduleNow] = useState(true)
  const [scheduledFor, setScheduledFor] = useState('')
  const [templates, setTemplates] = useState<Template[]>([])
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [creating, setCreating] = useState(false)

  // Carrega templates filtrados pelo canal
  useEffect(() => {
    if (!propertyId) return
    supabase.from('communication_templates')
      .select('id, kind, channel, subject, body')
      .eq('property_id', propertyId)
      .eq('active', true)
      .eq('channel', channel)
      .then(({ data }) => {
        const list = (data ?? []) as Template[]
        setTemplates(list)
        if (list.length > 0 && !list.find(t => t.id === templateId)) {
          setTemplateId(list[0].id)
        } else if (list.length === 0) {
          setTemplateId('')
        }
      })
  }, [propertyId, channel, templateId])

  // Atualiza preview quando segment ou channel muda
  useEffect(() => {
    if (!propertyId) return
    supabase.rpc('campaign_preview', {
      p_property_id: propertyId, p_segment: segment, p_channel: channel,
    }).then(({ data, error }) => {
      if (error) return
      setPreview(data as PreviewResult)
    })
  }, [propertyId, segment, channel])

  const create = async (sendNow: boolean) => {
    if (!propertyId) return
    if (!name.trim()) { toast.error('Dê um nome à campanha'); return }
    if (!templateId) { toast.error('Selecione um template'); return }
    setCreating(true)
    const { data, error } = await supabase.rpc('campaign_create', {
      p_property_id: propertyId,
      p_name: name.trim(),
      p_segment: segment,
      p_template_id: templateId,
      p_channel: channel,
      p_description: description.trim() || null,
      p_scheduled_for: !sendNow && scheduledFor ? new Date(scheduledFor).toISOString() : null,
    })
    if (error || !(data as { ok?: boolean })?.ok) {
      const r = data as { error?: string } | null
      toast.error(error?.message ?? r?.error ?? 'Erro ao criar')
      setCreating(false); return
    }
    const id = (data as { id: string }).id
    if (sendNow) {
      const { data: sendData, error: sendErr } = await supabase.rpc('campaign_send', { p_campaign_id: id })
      if (sendErr || !(sendData as { ok?: boolean })?.ok) {
        toast.error(sendErr?.message ?? 'Criada mas falha ao enviar')
        setCreating(false); return
      }
      const sent = (sendData as { recipients: number }).recipients
      toast.success(`Campanha enviada para ${sent} hóspede${sent === 1 ? '' : 's'}`)
    } else {
      toast.success(scheduledFor ? 'Campanha agendada' : 'Rascunho salvo')
    }
    setCreating(false)
    onCreated()
  }

  const selectedTemplate = templates.find(t => t.id === templateId)
  const STEP_TITLES = ['Para quem?', 'Por qual canal?', 'Qual mensagem?', 'Quando enviar?'] as const

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="glass-strong w-full md:max-w-2xl rounded-t-[28px] md:rounded-[28px] p-6 md:p-7 max-h-[92vh] overflow-y-auto animate-scale-in"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-6">
          <div>
            <p className="kicker mb-2">Nova campanha · etapa {step} de 4</p>
            <h3 className="font-display text-[26px] leading-tight text-ink-700">{STEP_TITLES[step - 1]}</h3>
            <div className="flex items-center gap-1.5 mt-3">
              {[1, 2, 3, 4].map(s => (
                <div key={s} className={cn(
                  'h-1 w-10 rounded-full transition-colors duration-mh-base ease-mh',
                  s < step ? 'bg-sage-500' : s === step ? 'bg-clay-400' : 'bg-ink-700/10 dark:bg-bone-100/15'
                )} />
              ))}
            </div>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="inline-flex items-center justify-center w-9 h-9 -mr-1.5 -mt-1 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {step === 1 && (
          <div className="space-y-5 animate-fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(['vip', 'frequent', 'dormant', 'birthday', 'new', 'all'] as const).map(s => {
                const cfg = SEGMENT_LABEL[s]
                return (
                  <button key={s} onClick={() => setSegment(s)} aria-pressed={segment === s}
                    className={cn(OPTION, 'p-3.5', segment === s ? OPTION_ON : OPTION_OFF)}>
                    <div className="flex items-center gap-2.5 mb-1.5">
                      <span className={cn('w-7 h-7 rounded-full border flex items-center justify-center', cfg.cls)}>
                        {cfg.icon}
                      </span>
                      <span className="text-sm font-medium text-ink-700">{cfg.label}</span>
                      {segment === s && <CheckCircle2 size={14} strokeWidth={1.5} className="ml-auto text-sage-600" />}
                    </div>
                    <p className="text-[11px] text-ink-400">
                      {s === 'vip' && 'Top hóspedes · 5+ estadias ou R$ 10 mil+'}
                      {s === 'frequent' && '3 a 4 estadias'}
                      {s === 'dormant' && 'Sem voltar há mais de 180 dias'}
                      {s === 'birthday' && 'Aniversário neste mês'}
                      {s === 'new' && 'Cadastrados sem estadia'}
                      {s === 'all' && 'Todos os cadastrados'}
                    </p>
                  </button>
                )
              })}
            </div>
            <div className="flex justify-end">
              <button onClick={() => setStep(2)} className="cc-btn-primary">
                Próximo <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5 animate-fade-in">
            <div className="grid grid-cols-3 gap-2">
              {(['email', 'whatsapp', 'sms'] as const).map(c => {
                const cfg = CHANNEL_LABEL[c]
                return (
                  <button key={c} onClick={() => setChannel(c)} aria-pressed={channel === c}
                    className={cn(OPTION, 'p-4 text-center', channel === c ? OPTION_ON : OPTION_OFF)}>
                    <div className={cn('flex justify-center mb-1.5', channel === c ? 'text-sage-600' : 'text-ink-400')}>{cfg.icon}</div>
                    <div className="text-sm font-medium text-ink-700">{cfg.label}</div>
                  </button>
                )
              })}
            </div>
            {preview && (
              <div className={cn(
                'flex items-start gap-2.5 p-3.5 rounded-[14px] border text-xs',
                preview.total_matched === 0
                  ? 'bg-status-attention-soft border-status-attention-border text-status-attention-text'
                  : 'bg-sage-50 border-sage-200 text-ink-500',
              )}>
                <Inbox size={14} strokeWidth={1.5} className="shrink-0 mt-0.5" />
                {preview.total_matched === 0 ? (
                  <p>Nenhum hóspede em &quot;{SEGMENT_LABEL[segment].label}&quot; tem {channel === 'email' ? 'email' : 'telefone'} cadastrado.</p>
                ) : (
                  <p>
                    <strong className="font-mono font-medium text-ink-700">{preview.total_matched}</strong> hóspede{preview.total_matched === 1 ? '' : 's'}{' '}
                    em &quot;{SEGMENT_LABEL[segment].label}&quot;{' '}
                    com {channel === 'email' ? 'email' : 'telefone'} cadastrado.
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-between">
              <button onClick={() => setStep(1)} className="cc-btn-ghost">Voltar</button>
              <button onClick={() => setStep(3)} disabled={preview?.total_matched === 0} className="cc-btn-primary">
                Próximo <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5 animate-fade-in">
            {templates.length === 0 ? (
              <div className="flex items-start gap-2.5 p-4 rounded-[14px] bg-status-attention-soft border border-status-attention-border text-xs text-status-attention-text">
                <FileText size={14} strokeWidth={1.5} className="shrink-0 mt-0.5" />
                <span>
                  Nenhum template de {channel} cadastrado. Crie em{' '}
                  <Link href="/manager/settings/templates" className="underline underline-offset-2">Templates</Link>.
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {templates.map(tpl => (
                  <button key={tpl.id} onClick={() => setTemplateId(tpl.id)} aria-pressed={templateId === tpl.id}
                    className={cn(OPTION, 'w-full p-3.5', templateId === tpl.id ? OPTION_ON : OPTION_OFF)}>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-ink-700">{tpl.kind}</span>
                      {templateId === tpl.id && <CheckCircle2 size={14} strokeWidth={1.5} className="ml-auto text-sage-600" />}
                    </div>
                    {tpl.subject && <div className="text-[11px] text-ink-500 mt-0.5">{tpl.subject}</div>}
                    <div className="text-[11px] text-ink-400 mt-1.5 line-clamp-2 whitespace-pre-wrap">{tpl.body.slice(0, 120)}…</div>
                  </button>
                ))}
              </div>
            )}
            <div className="flex justify-between">
              <button onClick={() => setStep(2)} className="cc-btn-ghost">Voltar</button>
              <button onClick={() => setStep(4)} disabled={!templateId} className="cc-btn-primary">
                Próximo <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5 animate-fade-in">
            <div>
              <label className="cc-label" htmlFor="cmp-name">Nome interno</label>
              <input id="cmp-name" className="input" placeholder="Aniversariantes · maio/26"
                value={name} onChange={e => setName(e.target.value)} autoFocus />
            </div>
            <div>
              <label className="cc-label" htmlFor="cmp-desc">Descrição · opcional</label>
              <textarea id="cmp-desc" className="input min-h-[72px]"
                placeholder="Objetivo da campanha"
                value={description} onChange={e => setDescription(e.target.value)} />
            </div>
            <div>
              <span className="cc-label">Quando enviar</span>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setScheduleNow(true)} aria-pressed={scheduleNow}
                  className={cn(OPTION, 'p-3.5', scheduleNow ? OPTION_ON : OPTION_OFF)}>
                  <div className="text-sm font-medium text-ink-700 inline-flex items-center gap-1.5">
                    <Send size={13} strokeWidth={1.5} /> Agora
                  </div>
                  <div className="text-[11px] text-ink-400 mt-1">Envio imediato a todos</div>
                </button>
                <button onClick={() => setScheduleNow(false)} aria-pressed={!scheduleNow}
                  className={cn(OPTION, 'p-3.5', !scheduleNow ? OPTION_ON : OPTION_OFF)}>
                  <div className="text-sm font-medium text-ink-700 inline-flex items-center gap-1.5">
                    <Clock size={13} strokeWidth={1.5} /> Agendar
                  </div>
                  <div className="text-[11px] text-ink-400 mt-1">Rascunho ou data marcada</div>
                </button>
              </div>
              {!scheduleNow && (
                <input type="datetime-local" className="input mt-2 font-mono animate-fade-in"
                  aria-label="Data e hora do envio"
                  value={scheduledFor} onChange={e => setScheduledFor(e.target.value)}
                  min={new Date().toISOString().slice(0, 16)} />
              )}
            </div>

            {/* Resumo */}
            <div className="rounded-[14px] border border-bone-200 bg-bone-100 p-4 grid grid-cols-2 gap-x-4 gap-y-3">
              <div>
                <div className="mono-label">Segmento</div>
                <div className="text-sm text-ink-700 mt-0.5">{SEGMENT_LABEL[segment].label}</div>
              </div>
              <div>
                <div className="mono-label">Canal</div>
                <div className="text-sm text-ink-700 mt-0.5">{CHANNEL_LABEL[channel].label}</div>
              </div>
              <div>
                <div className="mono-label">Template</div>
                <div className="text-sm text-ink-700 mt-0.5 truncate">{selectedTemplate?.kind ?? '—'}</div>
              </div>
              <div>
                <div className="mono-label">Estimativa</div>
                <div className="text-sm text-ink-700 mt-0.5"><span className="font-mono">{preview?.total_matched ?? 0}</span> destinatários</div>
              </div>
            </div>

            <div className="flex justify-between">
              <button onClick={() => setStep(3)} className="cc-btn-ghost">Voltar</button>
              <button onClick={() => create(scheduleNow)} disabled={creating || !name.trim()}
                className="cc-btn-primary">
                {creating ? 'Criando…' : (scheduleNow ? <><Send size={14} strokeWidth={1.5} /> Criar e enviar</> : <><Save16 /> Salvar</>)}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Save16() {
  // alias pra ícone do botão "Salvar"
  return <FileText size={14} strokeWidth={1.5} />
}
