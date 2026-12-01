'use client'

/**
 * Detalhe de campanha — preview, KPIs, lista de destinatários, ação
 * (enviar agora / cancelar).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Send, X, Eye, MousePointerClick, Mail, MessageCircle, Smartphone,
  Calendar, Clock, Users, CheckCircle2, AlertTriangle, Crown, Sparkles, Moon,
  Cake, UserPlus, FileText,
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
import { useConfirm } from '@/components/shared/ConfirmDialog'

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
  bounced_count: number
  unsubscribed_count: number
  open_rate: number
  click_rate: number
  scheduled_for: string | null
  sent_at: string | null
  subject_preview: string | null
  body_preview: string | null
  created_at: string
}

type Recipient = {
  id: string
  guest_id: string
  guest_name: string
  email_snapshot: string | null
  phone_snapshot: string | null
  status: 'queued' | 'sent' | 'opened' | 'clicked' | 'bounced' | 'unsubscribed'
  sent_at: string | null
  opened_at: string | null
  clicked_at: string | null
}

const SEGMENT_LABEL: Record<Campaign['segment'], { label: string; icon: React.ReactNode; cls: string }> = {
  all:      { label: 'Todos',           icon: <Users size={11} strokeWidth={1.5} />,    cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  vip:      { label: 'VIPs',            icon: <Crown size={11} strokeWidth={1.5} />,    cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  frequent: { label: 'Frequentes',      icon: <Sparkles size={11} strokeWidth={1.5} />, cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  dormant:  { label: 'Dormentes',       icon: <Moon size={11} strokeWidth={1.5} />,     cls: 'bg-bone-100 border-bone-300 text-ink-500' },
  birthday: { label: 'Aniversariantes', icon: <Cake size={11} strokeWidth={1.5} />,     cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  new:      { label: 'Novos',           icon: <UserPlus size={11} strokeWidth={1.5} />, cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

const CHANNEL_ICON: Record<Campaign['channel'], React.ReactNode> = {
  email: <Mail size={14} strokeWidth={1.5} />,
  whatsapp: <MessageCircle size={14} strokeWidth={1.5} />,
  sms: <Smartphone size={14} strokeWidth={1.5} />,
}

const STATUS_CHIP: Record<Campaign['status'], { label: string; cls: string }> = {
  draft:     { label: 'Rascunho',  cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  scheduled: { label: 'Agendada',  cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  sending:   { label: 'Enviando…', cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  sent:      { label: 'Enviada',   cls: 'bg-bone-100 border-bone-300 text-ink-600' },
  cancelled: { label: 'Cancelada', cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

const REC_STATUS: Record<Recipient['status'], { label: string; cls: string; icon?: React.ReactNode }> = {
  queued:       { label: 'Enfileirado', cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  sent:         { label: 'Enviado',     cls: 'bg-bone-100 border-bone-300 text-ink-600',  icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  opened:       { label: 'Aberto',      cls: 'bg-sage-50 border-sage-200 text-sage-700',  icon: <Eye size={11} strokeWidth={1.5} /> },
  clicked:      { label: 'Clicou',      cls: 'bg-clay-50 border-clay-200 text-clay-600', icon: <MousePointerClick size={11} strokeWidth={1.5} /> },
  bounced:      { label: 'Bounce',      cls: 'bg-status-attention-soft border-status-attention-border text-status-attention-text',  icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
  unsubscribed: { label: 'Descadastrou',cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

function formatDateTimeBR(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d)
  return `${dt.toLocaleDateString(getBcpLocaleNow())} ${dt.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`
}

export default function CampaignDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const campaignId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const { confirm, ConfirmHost } = useConfirm()
  const [campaign, setCampaign] = useState<Campaign | null>(null)
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const [sending, setSending] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !campaignId) return
    setLoading(true)
    try {
      const [listRes, recRes] = await Promise.all([
        supabase.rpc('campaign_list', { p_property_id: propertyId, p_status_filter: 'all' }),
        supabase.rpc('campaign_recipients_list', { p_campaign_id: campaignId }),
      ])
      if (!listRes.error) {
        const r = listRes.data as { ok: boolean; campaigns: Campaign[] } | null
        const found = (r?.campaigns ?? []).find(c => c.id === campaignId)
        setCampaign(found ?? null)
      }
      if (!recRes.error) {
        const r = recRes.data as { ok: boolean; recipients: Recipient[] } | null
        setRecipients(r?.recipients ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, campaignId, authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const sendNow = async () => {
    if (!campaign) return
    if (!(await confirm({ title: `Enviar "${campaign.name}" agora?`, description: 'O envio não pode ser desfeito.', confirmLabel: 'Enviar campanha' }))) return
    setSending(true)
    const { data, error } = await supabase.rpc('campaign_send', { p_campaign_id: campaignId })
    setSending(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; recipients?: number; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro ao enviar'); return }
    toast.success(`Enviada para ${r.recipients} hóspede${r.recipients === 1 ? '' : 's'}`)
    load()
  }

  if (loading) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('nav.campaigns', 'Campanha')} />
        <div className="mx-auto max-w-4xl px-5 md:px-10 py-8 space-y-5" aria-busy="true" aria-live="polite">
          <div className="h-4 w-20 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-44 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-24 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
          </div>
          <div className="h-48 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <span className="sr-only">Carregando campanha</span>
        </div>
      </div>
    )
  }

  if (!campaign) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('nav.campaigns', 'Campanha')} />
        <div className="mx-auto max-w-3xl px-5 md:px-10 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<Send size={24} strokeWidth={1.5} />}
              title="Não foi possível carregar a campanha."
              description="Ela pode ter sido removida. Tente de novo em um momento."
              meta={`campanha · ${campaignId.slice(0, 12) || '—'}`}
              action={
                <button onClick={() => router.push('/manager/campaigns')} className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} /> Voltar às campanhas
                </button>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const seg = SEGMENT_LABEL[campaign.segment] ?? SEGMENT_LABEL.all
  const st = STATUS_CHIP[campaign.status]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.campaigns', 'Campanha')} />
      <div className="mx-auto max-w-4xl px-5 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/campaigns')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast">
          <ArrowLeft size={14} strokeWidth={1.5} /> Campanhas
        </button>

        {/* Cabeçalho */}
        <Reveal>
          <div className="card-luxury p-5 md:p-6">
            <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
              <div className="flex-1 min-w-0">
                <p className="kicker mb-2">Campanha</p>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="font-display text-[28px] leading-tight text-ink-700">{campaign.name}</h1>
                  <span className={cn(CHIP, st.cls)}>
                    {st.label}
                  </span>
                </div>
                {campaign.description && (
                  <p className="text-sm text-ink-400 mt-1.5">{campaign.description}</p>
                )}
              </div>
              {(campaign.status === 'draft' || campaign.status === 'scheduled') && (
                <button onClick={sendNow} disabled={sending}
                  className="cc-btn-primary shrink-0">
                  <Send size={14} strokeWidth={1.5} />
                  {sending ? 'Enviando…' : 'Enviar agora'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={cn(CHIP, seg.cls)}>
                {seg.icon} {seg.label}
              </span>
              <span className={cn(CHIP, 'bg-bone-100 border-bone-200 text-ink-500 capitalize')}>
                {CHANNEL_ICON[campaign.channel]} {campaign.channel}
              </span>
              {campaign.template_kind && (
                <span className={cn(CHIP, 'bg-bone-100 border-bone-200 text-ink-500')}>
                  <FileText size={11} strokeWidth={1.5} /> {campaign.template_kind}
                </span>
              )}
            </div>

            <div className="mt-5 pt-4 border-t border-bone-200 grid grid-cols-2 sm:grid-cols-3 gap-4">
              {campaign.scheduled_for && campaign.status === 'scheduled' && (
                <div>
                  <div className="mono-label">Agendada para</div>
                  <div className="font-mono text-[13px] text-ink-700 mt-0.5">{formatDateTimeBR(campaign.scheduled_for)}</div>
                </div>
              )}
              {campaign.sent_at && (
                <div>
                  <div className="mono-label">Enviada em</div>
                  <div className="font-mono text-[13px] text-ink-700 mt-0.5">{formatDateTimeBR(campaign.sent_at)}</div>
                </div>
              )}
              <div>
                <div className="mono-label">Criada em</div>
                <div className="font-mono text-[13px] text-ink-700 mt-0.5">{formatDateTimeBR(campaign.created_at)}</div>
              </div>
            </div>
          </div>
        </Reveal>

        {/* Performance */}
        {campaign.status === 'sent' && campaign.sent_count > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <KpiTile icon={<Send size={14} strokeWidth={1.5} />}
              label="Enviadas" value={campaign.sent_count} />
            <KpiTile icon={<Eye size={14} strokeWidth={1.5} />}
              label="Aberturas" value={campaign.opened_count}
              hint={`${campaign.open_rate}% do total`} tone="success" />
            <KpiTile icon={<MousePointerClick size={14} strokeWidth={1.5} />}
              label="Cliques" value={campaign.clicked_count}
              hint={`${campaign.click_rate}% do total`} tone="action" />
            <KpiTile icon={<AlertTriangle size={14} strokeWidth={1.5} />}
              label="Bounces" value={campaign.bounced_count}
              hint={campaign.unsubscribed_count > 0 ? `${campaign.unsubscribed_count} descadastros` : undefined} />
          </div>
        )}

        {/* Conteúdo */}
        <Reveal delay={0.1}>
          <div className="card-luxury p-5 md:p-6">
            <p className="kicker mb-4">Conteúdo</p>
            {campaign.subject_preview && (
              <div className="mb-4">
                <div className="mono-label">Assunto</div>
                <div className="font-display text-lg text-ink-700 mt-1">{campaign.subject_preview}</div>
              </div>
            )}
            <div>
              <div className="mono-label">Mensagem</div>
              <pre className="mt-2 rounded-[14px] border border-bone-200 bg-bone-100 px-4 py-3 text-sm leading-relaxed text-ink-600 whitespace-pre-wrap font-sans">
                {campaign.body_preview}
              </pre>
            </div>
          </div>
        </Reveal>

        {/* Destinatários */}
        <Reveal delay={0.15}>
          <section>
            <div className="flex items-center gap-3 mb-3">
              <Users size={14} strokeWidth={1.5} className="text-ink-300" />
              <h2 className="kicker">Destinatários</h2>
              <div className="flex-1 cc-rule" />
              <span className="mono-label">{recipients.length}</span>
            </div>
            {recipients.length === 0 ? (
              <div className="card-luxury">
                <EmptyState
                  title={campaign.status === 'draft' || campaign.status === 'scheduled'
                    ? 'Destinatários calculados no envio.'
                    : 'Nenhum destinatário registrado.'}
                  meta={`segmento · ${seg.label.toLowerCase()}`}
                  className="py-10"
                />
              </div>
            ) : (
              <div className="card-luxury overflow-hidden divide-y divide-bone-200">
                {recipients.map(r => {
                  const rs = REC_STATUS[r.status]
                  return (
                    <Link key={r.id} href={`/manager/guests/${r.guest_id}`}
                      className="px-4 md:px-5 py-3 flex items-center gap-3 transition-colors duration-mh-fast hover:bg-sage-500/[0.04] group">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-ink-700 truncate group-hover:text-sage-600 transition-colors duration-mh-fast">{r.guest_name}</span>
                          <span className={cn(CHIP, rs.cls)}>
                            {rs.icon}
                            {rs.label}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-ink-400 mt-0.5 truncate">
                          {campaign.channel === 'email'
                            ? r.email_snapshot
                            : r.phone_snapshot}
                        </div>
                      </div>
                      {r.opened_at && (
                        <div className="mono-label shrink-0 hidden sm:block">
                          abriu · {formatDateTimeBR(r.opened_at)}
                        </div>
                      )}
                    </Link>
                  )
                })}
              </div>
            )}
          </section>
        </Reveal>
      </div>
      <ConfirmHost />
    </div>
  )
}

const CHIP = 'text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1'

function KpiTile({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number
  hint?: string
  tone?: 'success' | 'action'
}) {
  const iconCls = tone === 'success' ? 'text-sage-500' : tone === 'action' ? 'text-clay-500' : 'text-ink-300'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className={cn('shrink-0', iconCls)}>{icon}</span>
      </div>
      <div className="mt-2.5 font-display text-[28px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
        <CountUp value={value} />
      </div>
      {hint && <div className="mono-label mt-2 truncate">{hint}</div>}
    </div>
  )
}
