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
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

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
  vip:      { label: 'VIPs',            icon: <Crown size={11} strokeWidth={1.5} />,    cls: 'bg-clay-50 border-clay-300 text-clay-700' },
  frequent: { label: 'Frequentes',      icon: <Sparkles size={11} strokeWidth={1.5} />, cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  dormant:  { label: 'Dormentes',       icon: <Moon size={11} strokeWidth={1.5} />,     cls: 'bg-ink-50 border-ink-200 text-ink-500' },
  birthday: { label: 'Aniversariantes', icon: <Cake size={11} strokeWidth={1.5} />,     cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  new:      { label: 'Novos',           icon: <UserPlus size={11} strokeWidth={1.5} />, cls: 'bg-bone-50 border-bone-200 text-ink-400' },
}

const CHANNEL_ICON: Record<Campaign['channel'], React.ReactNode> = {
  email: <Mail size={14} strokeWidth={1.5} />,
  whatsapp: <MessageCircle size={14} strokeWidth={1.5} />,
  sms: <Smartphone size={14} strokeWidth={1.5} />,
}

const STATUS_CHIP: Record<Campaign['status'], { label: string; cls: string }> = {
  draft:     { label: 'Rascunho',  cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  scheduled: { label: 'Agendada',  cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  sending:   { label: 'Enviando…', cls: 'bg-clay-50 border-clay-200 text-clay-700' },
  sent:      { label: 'Enviada',   cls: 'bg-ink-50 border-ink-200 text-ink-600' },
  cancelled: { label: 'Cancelada', cls: 'bg-bone-50 border-bone-200 text-ink-400' },
}

const REC_STATUS: Record<Recipient['status'], { label: string; cls: string; icon?: React.ReactNode }> = {
  queued:       { label: 'Enfileirado', cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  sent:         { label: 'Enviado',     cls: 'bg-sage-50 border-sage-200 text-sage-700',  icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  opened:       { label: 'Aberto',      cls: 'bg-clay-50 border-clay-200 text-clay-700',  icon: <Eye size={11} strokeWidth={1.5} /> },
  clicked:      { label: 'Clicou',      cls: 'bg-clay-100 border-clay-300 text-clay-800', icon: <MousePointerClick size={11} strokeWidth={1.5} /> },
  bounced:      { label: 'Bounce',      cls: 'bg-bone-100 border-bone-200 text-ink-500',  icon: <AlertTriangle size={11} strokeWidth={1.5} /> },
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
  const [campaign, setCampaign] = useState<Campaign | null>(null)
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const [sending, setSending] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !campaignId) return
    setLoading(true)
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
    setLoading(false)
  }, [propertyId, campaignId])

  usePageBootstrap(load, setLoading)

  const sendNow = async () => {
    if (!campaign) return
    if (!confirm(`Enviar a campanha "${campaign.name}" agora? Esta ação não pode ser desfeita.`)) return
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
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.campaigns', 'Campanha')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!campaign) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.campaigns', 'Campanha')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">
          Não foi possível carregar essa campanha.
        </div>
      </div>
    )
  }

  const seg = SEGMENT_LABEL[campaign.segment] ?? SEGMENT_LABEL.all
  const st = STATUS_CHIP[campaign.status]

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.campaigns', 'Campanha')} />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/campaigns')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className="card-luxury p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <h1 className="font-display text-[22px] text-ink-700 truncate">{campaign.name}</h1>
                <span className={cn('text-[10px] px-2 py-0.5 rounded-full border', st.cls)}>
                  {st.label}
                </span>
              </div>
              {campaign.description && (
                <p className="text-sm text-ink-500">{campaign.description}</p>
              )}
            </div>
            {(campaign.status === 'draft' || campaign.status === 'scheduled') && (
              <button onClick={sendNow} disabled={sending}
                className="cc-btn-primary disabled:opacity-50 flex-shrink-0">
                <Send size={14} strokeWidth={1.5} />
                {sending ? 'Enviando…' : 'Enviar agora'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className={cn('px-2 py-0.5 rounded-full border inline-flex items-center gap-1', seg.cls)}>
              {seg.icon} {seg.label}
            </span>
            <span className="px-2 py-0.5 rounded-full border bg-bone-50 border-bone-200 text-ink-500 inline-flex items-center gap-1">
              {CHANNEL_ICON[campaign.channel]} {campaign.channel}
            </span>
            {campaign.template_kind && (
              <span className="px-2 py-0.5 rounded-full border bg-bone-50 border-bone-200 text-ink-500 inline-flex items-center gap-1">
                <FileText size={11} strokeWidth={1.5} /> {campaign.template_kind}
              </span>
            )}
          </div>

          <div className="mt-3 pt-3 border-t border-bone-100 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs text-ink-500">
            {campaign.scheduled_for && campaign.status === 'scheduled' && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-ink-400">Agendado para</div>
                <div className="text-ink-700 font-medium">{formatDateTimeBR(campaign.scheduled_for)}</div>
              </div>
            )}
            {campaign.sent_at && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-ink-400">Enviado em</div>
                <div className="text-ink-700 font-medium">{formatDateTimeBR(campaign.sent_at)}</div>
              </div>
            )}
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-400">Criada em</div>
              <div className="text-ink-700 font-medium">{formatDateTimeBR(campaign.created_at)}</div>
            </div>
          </div>
        </div>

        {/* Performance KPIs */}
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
              hint={campaign.unsubscribed_count > 0 ? `${campaign.unsubscribed_count} unsub` : undefined} />
          </div>
        )}

        {/* Mensagem preview */}
        <div className="card-luxury p-4">
          <h3 className="text-[11px] uppercase tracking-wider text-ink-400 mb-2">Conteúdo</h3>
          {campaign.subject_preview && (
            <div className="mb-2">
              <div className="text-[10px] uppercase tracking-wider text-ink-400">Assunto</div>
              <div className="text-sm text-ink-700">{campaign.subject_preview}</div>
            </div>
          )}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-ink-400">Corpo</div>
            <pre className="text-sm text-ink-600 whitespace-pre-wrap font-sans mt-1">
              {campaign.body_preview}
            </pre>
          </div>
        </div>

        {/* Recipients */}
        <div>
          <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
            <Users size={11} strokeWidth={1.5} />
            Destinatários · {recipients.length}
          </h3>
          {recipients.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              {campaign.status === 'draft' || campaign.status === 'scheduled'
                ? 'Os destinatários serão calculados no momento do envio.'
                : 'Nenhum destinatário registrado.'}
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-100">
              {recipients.map(r => {
                const rs = REC_STATUS[r.status]
                return (
                  <Link key={r.id} href={`/manager/guests/${r.guest_id}`}
                    className="p-3 flex items-center gap-3 hover:bg-bone-50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-ink-700 truncate">{r.guest_name}</span>
                        <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', rs.cls)}>
                          {rs.icon}
                          {rs.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-400 mt-0.5 truncate">
                        {campaign.channel === 'email'
                          ? r.email_snapshot
                          : r.phone_snapshot}
                      </div>
                    </div>
                    {r.opened_at && (
                      <div className="text-[10px] text-ink-400 flex-shrink-0 hidden sm:block">
                        Abriu {formatDateTimeBR(r.opened_at)}
                      </div>
                    )}
                  </Link>
                )
              })}
            </div>
          )}
        </div>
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
  tone?: 'success' | 'action'
}) {
  const cls = tone === 'success' ? 'text-sage-600' : tone === 'action' ? 'text-clay-500' : 'text-ink-400'
  return (
    <div className="card-luxury p-3">
      <div className={cn('flex items-center gap-1.5 text-[10px] uppercase tracking-wider', cls)}>
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-base md:text-lg font-display text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}
