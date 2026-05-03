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
import { Plus, Save, Trash2, X, FileText, Code, ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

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
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const { data } = await supabase.from('communication_templates')
      .select('*')
      .eq('property_id', propertyId)
      .order('kind').order('channel').order('language')
    setTemplates((data ?? []) as Template[])
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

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
    else toast('Nenhum template novo criado (já existem)', { icon: 'ℹ️' })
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
      <div className="page-enter">
        <Header title="Templates de mensagem" />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Templates de mensagem" />
      <div className="mx-auto max-w-[1100px] px-6 md:px-10 py-6 space-y-5">

        {/* Header limpo: título + contagem + ações */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Templates</h1>
            <p className="text-sm text-ink-500 mt-1">
              {templates.length} {templates.length === 1 ? 'modelo configurado' : 'modelos configurados'}
              {' · '}
              {templates.filter(t => t.active).length} ativo{templates.filter(t => t.active).length !== 1 ? 's' : ''}
            </p>
          </div>
          {templates.length > 0 && (
            <button
              onClick={() => setShowCreate(true)}
              className="cc-btn-primary inline-flex items-center gap-2"
            >
              <Plus size={14} strokeWidth={1.5} />
              Novo template
            </button>
          )}
        </div>

        {/* Placeholders — collapsable info card (não polui o header) */}
        <div className="card-glass overflow-hidden">
          <button
            onClick={() => setShowPlaceholders(s => !s)}
            className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-bone-100/40 transition-colors"
          >
            <div className="inline-flex items-center gap-2">
              <Code size={14} strokeWidth={1.5} className="text-ink-500" />
              <span className="text-sm font-medium text-ink-700">Placeholders disponíveis</span>
              <span className="text-xs text-ink-400">·</span>
              <span className="text-xs text-ink-500">{PLACEHOLDERS.length} variáveis</span>
            </div>
            {showPlaceholders ? (
              <ChevronUp size={14} strokeWidth={1.5} className="text-ink-400" />
            ) : (
              <ChevronDown size={14} strokeWidth={1.5} className="text-ink-400" />
            )}
          </button>
          {showPlaceholders && (
            <div className="border-t border-bone-300/40 p-4 grid grid-cols-1 md:grid-cols-2 gap-2">
              {PLACEHOLDERS.map(p => (
                <div key={p.key} className="flex items-baseline gap-3 text-sm">
                  <code
                    className="font-mono text-[11px] text-sage-800 bg-sage-50 px-1.5 py-0.5 rounded shrink-0 select-all"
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
          <div className="card-glass p-12 text-center">
            <FileText size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
            <p className="font-display text-lg text-ink-700 mb-1.5">Sem templates ainda.</p>
            <p className="text-sm text-ink-500 mb-6 max-w-md mx-auto">
              Carregue o conjunto padrão com 5 mensagens prontas em PT-BR:
              pre-arrival D-3 · D-1 · link de check-in · pesquisa pós-stay.
            </p>
            <div className="inline-flex items-center gap-3 flex-wrap justify-center">
              <button
                onClick={seedDefaults}
                disabled={busy}
                className="cc-btn-primary inline-flex items-center gap-2"
              >
                <Sparkles size={14} strokeWidth={1.5} />
                Carregar conjunto padrão
              </button>
              <button
                onClick={() => setShowCreate(true)}
                className="text-sm text-ink-500 hover:text-ink-700 inline-flex items-center gap-1.5"
              >
                <Plus size={14} strokeWidth={1.5} />
                ou criar do zero
              </button>
            </div>
          </div>
        ) : (
          <div className="card-glass divide-y divide-cc-border">
            {templates.map(tpl => {
              const editing = editingId === tpl.id
              return (
                <div key={tpl.id} className="p-4">
                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-sage-50 text-sage-800 border border-sage-200 font-medium">
                      {KIND_LABELS[tpl.kind] ?? tpl.kind}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-600 border border-bone-300">
                      {tpl.channel}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-600 border border-bone-300">
                      {tpl.language}
                    </span>
                    {!tpl.active && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border">
                        inativo
                      </span>
                    )}
                    <span className="ml-auto text-[10px] text-ink-400">
                      {new Date(tpl.updated_at).toLocaleDateString('pt-BR')}
                    </span>
                  </div>

                  {editing ? (
                    <div className="space-y-2">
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
                      <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tpl.active}
                          onChange={(e) => setTemplates(prev => prev.map(p => p.id === tpl.id ? { ...p, active: e.target.checked } : p))}
                          className="rounded border-bone-300 text-sage-700"
                        />
                        Template ativo
                      </label>
                      <div className="flex gap-2">
                        <button
                          onClick={() => save(tpl)}
                          disabled={busy}
                          className="cc-btn-primary inline-flex items-center gap-1.5 text-sm"
                        >
                          <Save size={13} strokeWidth={1.5} />
                          Salvar
                        </button>
                        <button
                          onClick={() => { setEditingId(null); load() }}
                          className="cc-btn-ghost text-sm"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div onClick={() => setEditingId(tpl.id)} className="cursor-pointer hover:bg-bone-50/50 -m-1 p-1 rounded transition">
                      {tpl.subject && <p className="text-sm font-medium text-ink-700 mb-1">{tpl.subject}</p>}
                      <p className="text-sm text-ink-600 whitespace-pre-wrap">{tpl.body}</p>
                      <div className="flex items-center gap-2 mt-2">
                        <button onClick={(e) => { e.stopPropagation(); setEditingId(tpl.id) }} className="text-[11px] text-sage-700 hover:underline">
                          Editar
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); remove(tpl.id) }} className="text-[11px] text-status-alert-text hover:underline">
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
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/30 backdrop-blur-md"
          onClick={() => setShowCreate(false)}
        >
          <div
            className="w-full md:max-w-lg md:rounded-[14px] rounded-t-2xl p-6 shadow-xl
                       bg-bone-50/85 backdrop-blur-2xl border border-bone-300/60 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-ink-700">Novo template</h2>
              <button onClick={() => setShowCreate(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={createForm.kind}
                  onChange={(e) => setCreateForm(p => ({ ...p, kind: e.target.value }))}
                  className="input"
                >
                  {Object.entries(KIND_LABELS).map(([k, l]) => (
                    <option key={k} value={k}>{l}</option>
                  ))}
                </select>
                <select
                  value={createForm.channel}
                  onChange={(e) => setCreateForm(p => ({ ...p, channel: e.target.value }))}
                  className="input"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">E-mail</option>
                  <option value="sms">SMS</option>
                </select>
                <select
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
                className="input"
              />
              <p className="text-[10px] text-ink-500">
                Placeholders: <code>{'{{guest_first_name}}'}</code> <code>{'{{hotel_name}}'}</code> <code>{'{{check_in_date}}'}</code> <code>{'{{checkin_link}}'}</code> <code>{'{{survey_link}}'}</code> <code>{'{{reservation_code}}'}</code>
              </p>
            </div>
            <div className="flex gap-2 mt-5">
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
