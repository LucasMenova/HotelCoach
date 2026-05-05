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
  vip:      { label: 'VIPs',          icon: <Crown size={11} strokeWidth={1.5} />,    cls: 'bg-clay-50 border-clay-300 text-clay-700' },
  frequent: { label: 'Frequentes',    icon: <Sparkles size={11} strokeWidth={1.5} />, cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  dormant:  { label: 'Dormentes',     icon: <Moon size={11} strokeWidth={1.5} />,     cls: 'bg-ink-50 border-ink-200 text-ink-500' },
  birthday: { label: 'Aniversariantes', icon: <Cake size={11} strokeWidth={1.5} />,   cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  new:      { label: 'Novos',         icon: <UserPlus size={11} strokeWidth={1.5} />, cls: 'bg-bone-50 border-bone-200 text-ink-400' },
}

const CHANNEL_LABEL: Record<Campaign['channel'], { label: string; icon: React.ReactNode }> = {
  email:    { label: 'Email',    icon: <Mail size={12} strokeWidth={1.5} /> },
  whatsapp: { label: 'WhatsApp', icon: <MessageCircle size={12} strokeWidth={1.5} /> },
  sms:      { label: 'SMS',      icon: <Smartphone size={12} strokeWidth={1.5} /> },
}

const STATUS_LABEL: Record<Campaign['status'], { label: string; cls: string; icon?: React.ReactNode }> = {
  draft:     { label: 'Rascunho',   cls: 'bg-bone-100 border-bone-200 text-ink-500',   icon: <FileText size={11} strokeWidth={1.5} /> },
  scheduled: { label: 'Agendada',   cls: 'bg-sage-50 border-sage-200 text-sage-700',   icon: <Clock size={11} strokeWidth={1.5} /> },
  sending:   { label: 'Enviando…',  cls: 'bg-clay-50 border-clay-200 text-clay-700',   icon: <Send size={11} strokeWidth={1.5} /> },
  sent:      { label: 'Enviada',    cls: 'bg-ink-50 border-ink-200 text-ink-600',      icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  cancelled: { label: 'Cancelada',  cls: 'bg-bone-50 border-bone-200 text-ink-400' },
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.campaigns', 'Campanhas')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Campanhas de marketing
            </h1>
            <p className="text-sm text-ink-400">
              Recupera dormentes, parabeniza aniversariantes, nutre VIPs — usando segmentos do CRM e templates já prontos.
            </p>
          </div>
          <button onClick={() => setShowWizard(true)} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            <span className="hidden sm:inline">Nova campanha</span>
          </button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <KpiTile icon={<Megaphone size={16} strokeWidth={1.5} />}
            label="Campanhas" value={stats?.total ?? '—'} hint={`${stats?.drafts ?? 0} em rascunho`} />
          <KpiTile icon={<Calendar size={16} strokeWidth={1.5} />}
            label="Ativas" value={stats?.active ?? '—'} hint="agendadas + em envio" tone="active" />
          <KpiTile icon={<Users size={16} strokeWidth={1.5} />}
            label="Alcance total" value={stats?.total_reach ?? '—'} hint="hóspedes únicos contactados" />
          <KpiTile icon={<Eye size={16} strokeWidth={1.5} />}
            label="Taxa de abertura" value={stats ? `${stats.avg_open_rate.toFixed(1)}%` : '—'} hint="média das campanhas enviadas" tone="success" />
        </div>

        {/* Status filter */}
        <div className="flex items-center gap-2 flex-wrap">
          {(['all', 'draft', 'scheduled', 'sent', 'cancelled'] as const).map(st => (
            <button
              key={st} onClick={() => setStatusFilter(st)}
              className={cn(
                'text-xs px-3 py-1.5 rounded-full border transition-colors',
                statusFilter === st
                  ? 'bg-ink-700 text-bone-50 border-ink-700'
                  : 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300'
              )}
            >
              {st === 'all' ? 'Todas' : STATUS_LABEL[st as Campaign['status']]?.label ?? st}
            </button>
          ))}
        </div>

        {/* List */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : campaigns.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Megaphone size={24} strokeWidth={1.5} className="text-sage-500" />}
              title="Nenhuma campanha por aqui ainda."
              description="Comece com uma campanha pra hóspedes dormentes — eles voltam mais fácil do que imagina."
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

        {/* Wizard */}
        {showWizard && (
          <CampaignWizard
            propertyId={propertyId}
            onClose={() => setShowWizard(false)}
            onCreated={() => { setShowWizard(false); load() }}
          />
        )}
      </div>
    </div>
  )
}

function KpiTile({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  tone?: 'active' | 'success'
}) {
  const cls = tone === 'active' ? 'text-clay-500' : tone === 'success' ? 'text-sage-600' : 'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className={cn('flex items-center gap-1.5 text-[11px] uppercase tracking-wider', cls)}>
        {icon}
        <span>{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}

function CampaignCard({ campaign }: { campaign: Campaign }) {
  const seg = SEGMENT_LABEL[campaign.segment] ?? SEGMENT_LABEL.all
  const ch = CHANNEL_LABEL[campaign.channel]
  const st = STATUS_LABEL[campaign.status]

  return (
    <Link href={`/manager/campaigns/${campaign.id}`}
      className="card-luxury p-4 hover:border-sage-300 transition-colors group">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <p className="font-medium text-sm text-ink-700 truncate">{campaign.name}</p>
          {campaign.description && (
            <p className="text-[11px] text-ink-400 mt-0.5 line-clamp-2">{campaign.description}</p>
          )}
        </div>
        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-500 flex-shrink-0 mt-0.5" />
      </div>

      <div className="flex items-center gap-1.5 flex-wrap mb-3">
        <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', seg.cls)}>
          {seg.icon} {seg.label}
        </span>
        <span className="text-[10px] px-2 py-0.5 rounded-full border bg-bone-50 border-bone-200 text-ink-500 inline-flex items-center gap-1">
          {ch.icon} {ch.label}
        </span>
        <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', st.cls)}>
          {st.icon} {st.label}
        </span>
      </div>

      {campaign.status === 'sent' ? (
        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-bone-100">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-ink-400">Alcance</div>
            <div className="text-sm font-medium text-ink-700">{campaign.sent_count}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-sage-600">Abertura</div>
            <div className="text-sm font-medium text-ink-700">{campaign.open_rate}%</div>
            <div className="text-[10px] text-ink-400">{campaign.opened_count} aberturas</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-clay-500">Cliques</div>
            <div className="text-sm font-medium text-ink-700">{campaign.click_rate}%</div>
            <div className="text-[10px] text-ink-400">{campaign.clicked_count} cliques</div>
          </div>
        </div>
      ) : campaign.status === 'scheduled' ? (
        <div className="pt-3 border-t border-bone-100 text-[11px] text-ink-500">
          <Clock size={11} strokeWidth={1.5} className="inline mr-1" />
          Envio agendado: {formatDateBR(campaign.scheduled_for)} {campaign.scheduled_for ? `· ${new Date(campaign.scheduled_for).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}` : ''}
        </div>
      ) : campaign.status === 'draft' ? (
        <div className="pt-3 border-t border-bone-100 text-[11px] text-ink-400">
          Rascunho · criado por {campaign.created_by_name ?? '—'} {relativeFromNow(campaign.created_at)}
        </div>
      ) : (
        <div className="pt-3 border-t border-bone-100 text-[11px] text-ink-400">
          {campaign.status} · {relativeFromNow(campaign.sent_at ?? campaign.created_at)}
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

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card-luxury max-w-2xl w-full p-5 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-display text-base text-ink-700">Nova campanha · etapa {step}/4</h3>
            <div className="flex items-center gap-1 mt-1">
              {[1, 2, 3, 4].map(s => (
                <div key={s} className={cn(
                  'h-1 w-12 rounded-full transition-colors',
                  s <= step ? 'bg-ink-700' : 'bg-bone-200'
                )} />
              ))}
            </div>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-bone-50 rounded-lg">
            <X size={16} strokeWidth={1.5} className="text-ink-400" />
          </button>
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <div className="text-sm text-ink-500 mb-2">Pra quem é essa campanha?</div>
            <div className="grid grid-cols-2 gap-2">
              {(['vip', 'frequent', 'dormant', 'birthday', 'new', 'all'] as const).map(s => {
                const cfg = SEGMENT_LABEL[s]
                return (
                  <button key={s} onClick={() => setSegment(s)}
                    className={cn(
                      'p-3 rounded-xl border text-left transition-all',
                      segment === s ? 'border-ink-700 bg-ink-50' : 'border-bone-200 hover:border-bone-300'
                    )}>
                    <div className="flex items-center gap-2 mb-1">
                      <span className={cn('w-7 h-7 rounded-full flex items-center justify-center', cfg.cls)}>
                        {cfg.icon}
                      </span>
                      <span className="text-sm font-medium text-ink-700">{cfg.label}</span>
                    </div>
                    <p className="text-[11px] text-ink-400">
                      {s === 'vip' && 'Hóspedes top — ≥5 estadias ou ≥R$10k'}
                      {s === 'frequent' && '3 a 4 estadias'}
                      {s === 'dormant' && 'Sem voltar há +180 dias'}
                      {s === 'birthday' && 'Aniversário neste mês'}
                      {s === 'new' && 'Cadastrados sem estadia'}
                      {s === 'all' && 'Todos os cadastrados'}
                    </p>
                  </button>
                )
              })}
            </div>
            <div className="flex justify-end pt-2">
              <button onClick={() => setStep(2)} className="cc-btn-primary">
                Próximo <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="text-sm text-ink-500 mb-2">Como vai chegar?</div>
            <div className="grid grid-cols-3 gap-2">
              {(['email', 'whatsapp', 'sms'] as const).map(c => {
                const cfg = CHANNEL_LABEL[c]
                return (
                  <button key={c} onClick={() => setChannel(c)}
                    className={cn(
                      'p-4 rounded-xl border text-center transition-all',
                      channel === c ? 'border-ink-700 bg-ink-50' : 'border-bone-200 hover:border-bone-300'
                    )}>
                    <div className="flex justify-center mb-1">{cfg.icon}</div>
                    <div className="text-sm font-medium text-ink-700">{cfg.label}</div>
                  </button>
                )
              })}
            </div>
            {preview && (
              <div className="p-3 rounded-xl bg-bone-50 border border-bone-200 text-xs text-ink-500">
                <div className="flex items-center gap-1.5 mb-1">
                  <Inbox size={12} strokeWidth={1.5} />
                  <span className="font-medium">Estimativa</span>
                </div>
                {preview.total_matched === 0 ? (
                  <p className="text-ink-400">Nenhum hóspede no segmento "{SEGMENT_LABEL[segment].label}" tem {channel === 'email' ? 'email' : 'telefone'} cadastrado.</p>
                ) : (
                  <p>
                    <strong className="text-ink-700">{preview.total_matched}</strong> hóspede{preview.total_matched === 1 ? '' : 's'} {' '}
                    no segmento "{SEGMENT_LABEL[segment].label}" {' '}
                    com {channel === 'email' ? 'email' : 'telefone'} cadastrado.
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={() => setStep(1)} className="cc-btn-ghost">Voltar</button>
              <button onClick={() => setStep(3)} disabled={preview?.total_matched === 0} className="cc-btn-primary disabled:opacity-50">
                Próximo <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="text-sm text-ink-500 mb-2">Qual mensagem?</div>
            {templates.length === 0 ? (
              <div className="p-4 rounded-xl bg-clay-50 border border-clay-200 text-xs text-clay-700">
                Não há templates {channel} cadastrados. Crie um em /manager/settings/templates.
              </div>
            ) : (
              <div className="space-y-2">
                {templates.map(tpl => (
                  <button key={tpl.id} onClick={() => setTemplateId(tpl.id)}
                    className={cn(
                      'w-full p-3 rounded-xl border text-left transition-all',
                      templateId === tpl.id ? 'border-ink-700 bg-ink-50' : 'border-bone-200 hover:border-bone-300'
                    )}>
                    <div className="text-sm font-medium text-ink-700">{tpl.kind}</div>
                    {tpl.subject && <div className="text-[11px] text-ink-500 mt-0.5">{tpl.subject}</div>}
                    <div className="text-[11px] text-ink-400 mt-1 line-clamp-2 whitespace-pre-wrap">{tpl.body.slice(0, 120)}…</div>
                  </button>
                ))}
              </div>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={() => setStep(2)} className="cc-btn-ghost">Voltar</button>
              <button onClick={() => setStep(4)} disabled={!templateId} className="cc-btn-primary disabled:opacity-50">
                Próximo <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div>
              <label className="text-[11px] uppercase tracking-wider text-ink-400">Nome interno</label>
              <input className="input mt-1" placeholder="Ex: Aniversariantes maio/26"
                value={name} onChange={e => setName(e.target.value)} autoFocus />
            </div>
            <div>
              <label className="text-[11px] uppercase tracking-wider text-ink-400">Descrição (opcional)</label>
              <textarea className="input min-h-[60px] mt-1"
                placeholder="Notas internas sobre o objetivo da campanha"
                value={description} onChange={e => setDescription(e.target.value)} />
            </div>
            <div>
              <label className="text-[11px] uppercase tracking-wider text-ink-400">Quando enviar?</label>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <button onClick={() => setScheduleNow(true)}
                  className={cn(
                    'p-3 rounded-xl border text-left transition-all',
                    scheduleNow ? 'border-ink-700 bg-ink-50' : 'border-bone-200 hover:border-bone-300'
                  )}>
                  <div className="text-sm font-medium text-ink-700 inline-flex items-center gap-1.5">
                    <Send size={13} strokeWidth={1.5} /> Agora
                  </div>
                  <div className="text-[11px] text-ink-400 mt-1">Envio imediato a todos os destinatários</div>
                </button>
                <button onClick={() => setScheduleNow(false)}
                  className={cn(
                    'p-3 rounded-xl border text-left transition-all',
                    !scheduleNow ? 'border-ink-700 bg-ink-50' : 'border-bone-200 hover:border-bone-300'
                  )}>
                  <div className="text-sm font-medium text-ink-700 inline-flex items-center gap-1.5">
                    <Clock size={13} strokeWidth={1.5} /> Agendar
                  </div>
                  <div className="text-[11px] text-ink-400 mt-1">Salvar como rascunho ou agendar</div>
                </button>
              </div>
              {!scheduleNow && (
                <input type="datetime-local" className="input mt-2"
                  value={scheduledFor} onChange={e => setScheduledFor(e.target.value)}
                  min={new Date().toISOString().slice(0, 16)} />
              )}
            </div>

            {/* Resumo */}
            <div className="p-3 rounded-xl bg-bone-50 border border-bone-200 text-xs text-ink-500 space-y-1">
              <div><strong>Segmento:</strong> {SEGMENT_LABEL[segment].label}</div>
              <div><strong>Canal:</strong> {CHANNEL_LABEL[channel].label}</div>
              <div><strong>Template:</strong> {selectedTemplate?.kind}</div>
              <div><strong>Estimativa:</strong> {preview?.total_matched ?? 0} destinatários</div>
            </div>

            <div className="flex justify-between pt-2">
              <button onClick={() => setStep(3)} className="cc-btn-ghost">Voltar</button>
              <button onClick={() => create(scheduleNow)} disabled={creating || !name.trim()}
                className="cc-btn-primary disabled:opacity-50">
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
