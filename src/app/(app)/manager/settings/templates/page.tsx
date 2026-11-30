'use client'

/**
 * Communication templates editor — gerencia mensagens automáticas
 * (pre-arrival, post-stay, etc.) por hotel/idioma/canal.
 *
 * Placeholders suportados:
 *   {{guest_name}}, {{guest_first_name}}, {{check_in_date}},
 *   {{check_out_date}}, {{hotel_name}}, {{checkin_link}},
 *   {{survey_link}}, {{reservation_code}}
 *
 * Sprint 10 gap completion. RLS já protege.
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Save, Trash2, X, FileText, Code, ChevronDown, ChevronUp, Sparkles, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

const PLACEHOLDERS: { key: string; desc: string }[] = [
  { key: 'guest_first_name', desc: 'Primeiro nome do hóspede' },
  { key: 'guest_name', desc: 'Nome completo' },
  { key: 'hotel_name', desc: 'Nome do hotel' },
  { key: 'check_in_date', desc: 'Data de chegada (dd/mm)' },
  { key: 'check_out_date', desc: 'Data de saída' },
  { key: 'reservation_code', desc: 'Código da reserva' },
  { key: 'checkin_link', desc: 'Link do pré-check-in' },
  { key: 'survey_link', desc: 'Link da pesquisa pós-stay' },
]

type Template = {
  id: string
  property_id: string
  kind: string
  channel: string
  language: string
  subject: string | null
  body: string
  active: boolean
  updated_at: string
}

const KIND_LABELS: Record<string, string> = {
  pre_arrival_d3: 'Pre-arrival D-3',
  pre_arrival_d1: 'Pre-arrival D-1',
  pre_checkin_link: 'Link pré-checkin',
  in_house_welcome: 'Boas-vindas',
  in_house_request: 'Mensagem operacional',
  post_stay_survey: 'Pesquisa pós-stay',
  post_stay_thanks: 'Agradecimento pós-stay',
  manual: 'Manual',
}

const DEFAULT_TEMPLATES: Array<{ kind: string; channel: string; language: string; subject?: string; body: string }> = [
  {
    kind: 'pre_arrival_d3', channel: 'whatsapp', language: 'pt-BR',
    body: 'Olá {{guest_first_name}}, faltam 3 dias pra sua chegada no {{hotel_name}} ({{check_in_date}}). Pra agilizar, preencha seus dados antecipadamente: {{checkin_link}}',
  },
  {
    kind: 'pre_arrival_d1', channel: 'whatsapp', language: 'pt-BR',
    body: 'Olá {{guest_first_name}}, te esperamos amanhã no {{hotel_name}}. Check-in a partir das 14h. Boa viagem!',
  },
  {
    kind: 'pre_checkin_link', channel: 'whatsapp', language: 'pt-BR',
    body: 'Olá {{guest_first_name}}, aqui é da recepção do {{hotel_name}}. Pra agilizar sua chegada, preencha o pré-check-in: {{checkin_link}}',
  },
  {
    kind: 'post_stay_survey', channel: 'whatsapp', language: 'pt-BR',
    body: 'Olá {{guest_first_name}}, esperamos que sua estadia no {{hotel_name}} tenha sido ótima. Sua opinião nos ajuda — leva 30 segundos: {{survey_link}}',
  },
  {
    kind: 'pre_arrival_d3', channel: 'email', language: 'pt-BR',
    subject: 'Sua chegada no {{hotel_name}} em 3 dias',
    body: 'Olá {{guest_name}},\n\nFaltam 3 dias pra sua chegada (reserva {{reservation_code}}).\n\nPra agilizar o check-in: {{checkin_link}}\n\nQualquer dúvida, é só responder este e-mail.\n\nAtenciosamente,\nEquipe {{hotel_name}}',
  },
]

export default function TemplatesPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [templates, setTemplates] = useState<Template[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showPlaceholders, setShowPlaceholders] = useState(false)
  const [busy, setBusy] = useState(false)

  const [createForm, setCreateForm] = useState({
    kind: 'pre_arrival_d3',
    channel: 'whatsapp',
    language: 'pt-BR',
    subject: '',
    body: '',
  })

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const { data } = await supabase.from('communication_templates')
      .select('*')
      .eq('property_id', propertyId)
      .order('kind').order('channel').order('language')
    setTemplates((data ?? []) as Template[])
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const seedDefaults = async () => {
    if (!propertyId) return
    setBusy(true)
    let inserted = 0
    for (const tpl of DEFAULT_TEMPLATES) {
      const id = `tpl-${tpl.kind}-${tpl.channel}-${tpl.language}`
      const { error } = await supabase.from('communication_templates').insert({
        id, property_id: propertyId,
        kind: tpl.kind, channel: tpl.channel, language: tpl.language,
        subject: tpl.subject ?? null, body: tpl.body, active: true,
      })
      if (!error) inserted += 1
    }
    setBusy(false)
    if (inserted > 0) toast.success(`${inserted} templates padrão criados`)
    else toast('Nenhum template novo. O conjunto padrão já existe.', { icon: <Info size={16} strokeWidth={1.5} /> })
    load()
  }

  const save = async (tpl: Template) => {
    setBusy(true)
    const { error } = await supabase.from('communication_templates').update({
      subject: tpl.subject, body: tpl.body, active: tpl.active,
      updated_at: new Date().toISOString(),
    }).eq('id', tpl.id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Salvo')
    setEditingId(null)
    load()
  }

  const remove = async (id: string) => {
    if (!confirm('Remover este template?')) return
    setBusy(true)
    const { error } = await supabase.from('communication_templates').delete().eq('id', id)
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Removido')
    load()
  }

  const create = async () => {
    if (!propertyId) return
    if (!createForm.body.trim()) { toast.error('Body obrigatório'); return }
    setBusy(true)
    const id = `tpl-${createForm.kind}-${createForm.channel}-${createForm.language}-${Date.now()}`
    const { error } = await supabase.from('communication_templates').insert({
      id, property_id: propertyId,
      kind: createForm.kind, channel: createForm.channel, language: createForm.language,
      subject: createForm.subject.trim() || null,
      body: createForm.body.trim(),
      active: true,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Template criado')
    setShowCreate(false)
    setCreateForm({ kind: 'pre_arrival_d3', channel: 'whatsapp', language: 'pt-BR', subject: '', body: '' })
    load()
  }

  if (loading) {
    return (
      <div className="page-enter min-h-screen">
        <Header title="Templates de mensagem" />
        <div className="mx-auto max-w-[1100px] px-5 md:px-10 py-8 space-y-4" aria-busy="true" aria-live="polite">
          <div className="h-20 w-72 max-w-full rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-12 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <div className="h-64 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title="Templates de mensagem" />
      <div className="mx-auto max-w-[1100px] px-5 md:px-10 py-8 space-y-7">

        {/* Header limpo: título + contagem + ações */}
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <p className="kicker mb-3">Configurações · comunicação</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">Templates</h1>
            <p className="mt-2 text-sm text-ink-400">Mensagens automáticas por momento da estadia, canal e idioma.</p>
            <p className="mono-label mt-3">
              {templates.length} {templates.length === 1 ? 'modelo' : 'modelos'}
              {' · '}
              {templates.filter(t => t.active).length} {templates.filter(t => t.active).length === 1 ? 'ativo' : 'ativos'}
            </p>
          </Reveal>
          {templates.length > 0 && (
            <button
              onClick={() => setShowCreate(true)}
              className="cc-btn-primary !py-2"
            >
              <Plus size={14} strokeWidth={1.5} />
              Novo template
            </button>
          )}
        </div>

        {/* Placeholders — collapsable info card (não polui o header) */}
        <div className="card-luxury overflow-hidden">
          <button
            onClick={() => setShowPlaceholders(s => !s)}
            aria-expanded={showPlaceholders}
            className="w-full flex items-center justify-between px-5 py-3.5 text-left transition-colors duration-mh-fast hover:bg-sage-500/[0.04]"
          >
            <div className="inline-flex items-center gap-2">
              <Code size={14} strokeWidth={1.5} className="text-ink-500" />
              <span className="text-sm font-medium text-ink-700">Placeholders disponíveis</span>
              <span className="mono-label">{PLACEHOLDERS.length} variáveis</span>
            </div>
            {showPlaceholders ? (
              <ChevronUp size={14} strokeWidth={1.5} className="text-ink-400" />
            ) : (
              <ChevronDown size={14} strokeWidth={1.5} className="text-ink-400" />
            )}
          </button>
          {showPlaceholders && (
            <div className="border-t border-bone-200 px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-2.5 animate-fade-in">
              {PLACEHOLDERS.map(p => (
                <div key={p.key} className="flex items-baseline gap-3 text-sm">
                  <code
                    className="font-mono text-[11px] text-sage-700 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full shrink-0 select-all"
                    title="Clique pra copiar"
                  >
                    {`{{${p.key}}}`}
                  </code>
                  <span className="text-ink-500 text-xs">{p.desc}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {templates.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<FileText size={24} strokeWidth={1.5} />}
              title="Nenhum template ainda."
              description="Carregue o conjunto padrão com 5 mensagens em PT-BR: pré-chegada D-3 e D-1, link de check-in e pesquisa pós-estadia."
              meta="templates · 0"
              action={
                <div className="inline-flex items-center gap-2 flex-wrap justify-center">
                  <button
                    onClick={seedDefaults}
                    disabled={busy}
                    className="cc-btn-primary"
                  >
                    <Sparkles size={14} strokeWidth={1.5} />
                    Carregar conjunto padrão
                  </button>
                  <button
                    onClick={() => setShowCreate(true)}
                    className="cc-btn-ghost"
                  >
                    <Plus size={14} strokeWidth={1.5} />
                    Criar do zero
                  </button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="card-luxury overflow-hidden divide-y divide-bone-200">
            {templates.map(tpl => {
              const editing = editingId === tpl.id
              return (
                <div key={tpl.id} className="px-5 py-4">
                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-sage-50 text-sage-700 border border-sage-200">
                      {KIND_LABELS[tpl.kind] ?? tpl.kind}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-600 border border-bone-300 font-mono uppercase tracking-[0.06em]">
                      {tpl.channel}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-600 border border-bone-300 font-mono uppercase tracking-[0.06em]">
                      {tpl.language}
                    </span>
                    {!tpl.active && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border">
                        inativo
                      </span>
                    )}
                    <span className="ml-auto mono-label">
                      {new Date(tpl.updated_at).toLocaleDateString(getBcpLocaleNow())}
                    </span>
                  </div>

                  {editing ? (
                    <div className="space-y-3 animate-fade-in">
                      {tpl.channel === 'email' && (
                        <input
                          value={tpl.subject ?? ''}
                          onChange={(e) => setTemplates(prev => prev.map(p => p.id === tpl.id ? { ...p, subject: e.target.value } : p))}
                          placeholder="Assunto"
                          className="input"
                        />
                      )}
                      <textarea
                        value={tpl.body}
                        onChange={(e) => setTemplates(prev => prev.map(p => p.id === tpl.id ? { ...p, body: e.target.value } : p))}
                        rows={5}
                        className="input"
                      />
                      <label className="inline-flex items-center gap-2.5 text-sm text-ink-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tpl.active}
                          onChange={(e) => setTemplates(prev => prev.map(p => p.id === tpl.id ? { ...p, active: e.target.checked } : p))}
                          className="h-4 w-4 rounded accent-sage-500"
                        />
                        Template ativo
                      </label>
                      <div className="flex gap-2">
                        <button
                          onClick={() => save(tpl)}
                          disabled={busy}
                          className="cc-btn-primary !py-2"
                        >
                          <Save size={13} strokeWidth={1.5} />
                          Salvar
                        </button>
                        <button
                          onClick={() => { setEditingId(null); load() }}
                          className="cc-btn-ghost !py-2"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div onClick={() => setEditingId(tpl.id)} className="cursor-pointer -mx-2 px-2 py-1.5 rounded-[12px] transition-colors duration-mh-fast hover:bg-sage-500/[0.04]">
                      {tpl.subject && <p className="font-display text-lg leading-snug text-ink-700 mb-1">{tpl.subject}</p>}
                      <p className="text-sm leading-relaxed text-ink-600 whitespace-pre-wrap">{tpl.body}</p>
                      <div className="flex items-center gap-3 mt-2.5">
                        <button onClick={(e) => { e.stopPropagation(); setEditingId(tpl.id) }} className="text-[11px] font-medium text-sage-600 hover:text-sage-700 transition-colors duration-mh-fast">
                          Editar
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); remove(tpl.id) }} className="text-[11px] font-medium text-ink-400 hover:text-status-alert transition-colors duration-mh-fast">
                          Remover
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {showCreate && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55"
          onClick={() => setShowCreate(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 md:p-7 max-h-[90vh] overflow-y-auto animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-6">
              <div>
                <p className="kicker mb-2">Comunicação</p>
                <h2 className="font-display text-[26px] leading-tight text-ink-700">Novo template</h2>
              </div>
              <button onClick={() => setShowCreate(false)} aria-label="Fechar" className="inline-flex items-center justify-center w-9 h-9 -mr-1.5 -mt-1 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <select
                  aria-label="Momento"
                  value={createForm.kind}
                  onChange={(e) => setCreateForm(p => ({ ...p, kind: e.target.value }))}
                  className="input"
                >
                  {Object.entries(KIND_LABELS).map(([k, l]) => (
                    <option key={k} value={k}>{l}</option>
                  ))}
                </select>
                <select
                  aria-label="Canal"
                  value={createForm.channel}
                  onChange={(e) => setCreateForm(p => ({ ...p, channel: e.target.value }))}
                  className="input"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">E-mail</option>
                  <option value="sms">SMS</option>
                </select>
                <select
                  aria-label="Idioma"
                  value={createForm.language}
                  onChange={(e) => setCreateForm(p => ({ ...p, language: e.target.value }))}
                  className="input"
                >
                  <option value="pt-BR">PT-BR</option>
                  <option value="en">EN</option>
                  <option value="es">ES</option>
                </select>
              </div>
              {createForm.channel === 'email' && (
                <input
                  value={createForm.subject}
                  onChange={(e) => setCreateForm(p => ({ ...p, subject: e.target.value }))}
                  placeholder="Assunto do e-mail"
                  className="input"
                />
              )}
              <textarea
                value={createForm.body}
                onChange={(e) => setCreateForm(p => ({ ...p, body: e.target.value }))}
                rows={6}
                placeholder="Olá {{guest_first_name}}, ..."
                className="input font-mono !text-[13px] leading-relaxed"
              />
              <p className="font-mono text-[10.5px] leading-relaxed text-ink-400">
                Placeholders: <code>{'{{guest_first_name}}'}</code> <code>{'{{hotel_name}}'}</code> <code>{'{{check_in_date}}'}</code> <code>{'{{checkin_link}}'}</code> <code>{'{{survey_link}}'}</code> <code>{'{{reservation_code}}'}</code>
              </p>
            </div>
            <div className="flex gap-2 mt-7">
              <button onClick={() => setShowCreate(false)} className="cc-btn-ghost flex-1" disabled={busy}>
                Cancelar
              </button>
              <button onClick={create} disabled={busy || !createForm.body.trim()} className="cc-btn-primary flex-1">
                {busy ? 'Criando…' : 'Criar template'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
