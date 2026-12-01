'use client'

/**
 * "Pergunte ao Mobius" — painel de chat do gerente/dono.
 *
 * Conversas ficam salvas (ai_threads/ai_messages). O modelo só lê dados;
 * propostas de preço aparecem como cartão e só viram escrita quando o
 * gerente confirma aqui (rev_rms_apply com a sessão dele).
 * Atalhos: Enter envia · Shift+Enter quebra linha · Ctrl+N nova conversa.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, Database, MessageSquarePlus, Sparkles, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { formatBRL, formatDateTime, formatDay, formatPct, rpcErrorLabel } from '@/components/revenue/ui'
import { useConfirm } from '@/components/shared/ConfirmDialog'

type ToolCall = { name: string; label?: string; ok: boolean }
type Proposal = {
  type: 'rms_apply'
  recommendation_id: string
  stay_date: string
  room_type_name: string
  current_price: number
  recommended_price: number
  delta_pct: number
  explanation: string
  reason: string
}
type Msg = {
  id: string | null
  role: 'user' | 'assistant'
  content: string
  tool_calls?: ToolCall[]
  proposals?: Proposal[]
  created_at?: string
  pending?: boolean
}
type Thread = { id: string; title: string; updated_at: string; messages: number }

const SUGGESTIONS = [
  'Como está a semana?',
  'Quais chegadas de hoje ainda têm saldo em aberto?',
  'Por que o RMS quer subir o preço no próximo fim de semana?',
  'Como estamos contra o comp set nos próximos 14 dias?',
  'Qual canal trouxe mais receita no último mês?',
  'O que os hóspedes estão reclamando nas avaliações?',
]

export function CopilotChat({ propertyId, canApply }: { propertyId: string; canApply: boolean }) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [threads, setThreads] = useState<Thread[]>([])
  const [threadId, setThreadId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [decided, setDecided] = useState<Record<string, 'applied' | 'dismissed'>>({})
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const loadThreads = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('ai_chat_threads', { p_property_id: propertyId })
      if (!error) setThreads(((data as { threads?: Thread[] })?.threads) ?? [])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(loadThreads, setLoading)

  const openThread = async (id: string) => {
    setThreadId(id)
    setMessages([])
    const { data, error } = await supabase.rpc('ai_chat_messages', { p_property_id: propertyId, p_thread_id: id })
    if (error || !(data as { ok?: boolean })?.ok) {
      toast.error(tt('ai.chat.openError', 'Não foi possível abrir a conversa.'))
      return
    }
    setMessages(((data as { messages?: Msg[] }).messages) ?? [])
  }

  const newThread = useCallback(() => {
    setThreadId(null)
    setMessages([])
    setInput('')
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        newThread()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [newThread])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  const send = async (text?: string) => {
    const q = (text ?? input).trim()
    if (!q || sending) return
    setSending(true)
    setInput('')
    setMessages((prev) => [
      ...prev,
      { id: null, role: 'user', content: q },
      { id: null, role: 'assistant', content: '', pending: true },
    ])
    try {
      const res = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId, threadId, message: q }),
      })
      const json = (await res.json()) as { threadId?: string | null; message?: Msg; error?: string }
      if (!res.ok || !json.message) {
        setMessages((prev) => prev.slice(0, -2))
        setInput(q)
        toast.error(
          json.error === 'no_key'
            ? tt('ai.chat.noKey', 'IA não configurada para este hotel.')
            : json.error ?? tt('ai.chat.error', 'Não foi possível responder. Tente de novo em um momento.'),
        )
        return
      }
      setMessages((prev) => [...prev.slice(0, -1), { ...json.message!, created_at: new Date().toISOString() }])
      if (json.threadId && json.threadId !== threadId) {
        setThreadId(json.threadId)
      }
      loadThreads()
    } catch {
      setMessages((prev) => prev.slice(0, -2))
      setInput(q)
      toast.error(tt('ai.chat.network', 'Sem conexão com o servidor.'))
    } finally {
      setSending(false)
    }
  }

  const archive = async (t: Thread) => {
    const ok = await confirm({ title: tt('ai.chat.archiveTitle', 'Arquivar conversa?'), description: t.title, confirmLabel: tt('ai.chat.archive', 'Arquivar') })
    if (!ok) return
    const { data, error } = await supabase.rpc('ai_chat_archive', { p_property_id: propertyId, p_thread_id: t.id })
    if (error || !(data as { ok?: boolean })?.ok) {
      toast.error(rpcErrorLabel(error?.message))
      return
    }
    if (threadId === t.id) newThread()
    loadThreads()
  }

  const applyProposal = async (p: Proposal) => {
    const ok = await confirm({
      title: tt('ai.chat.applyTitle', 'Aplicar este preço?'),
      description: `${p.room_type_name} · ${formatDay(p.stay_date)} · ${formatBRL(p.current_price)} → ${formatBRL(p.recommended_price)}. ${tt('ai.chat.applyDesc', 'A mudança fica na trilha e pode ser desfeita.')}`,
      confirmLabel: tt('rev.rms.apply', 'Aplicar'),
    })
    if (!ok) return
    const { data, error } = await supabase.rpc('rev_rms_apply', { p_property_id: propertyId, p_recommendation_id: p.recommendation_id, p_price: null })
    const r = data as { ok?: boolean; error?: string } | null
    if (error || !r?.ok) {
      toast.error(rpcErrorLabel(error?.message ?? r?.error))
      return
    }
    setDecided((prev) => ({ ...prev, [p.recommendation_id]: 'applied' }))
    toast.success(tt('ai.chat.applied', 'Preço aplicado.'))
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-4 min-h-[560px]">
      <ConfirmHost />
      {/* Conversas */}
      <aside className="card-luxury p-3 flex flex-col gap-2 lg:max-h-[72vh]">
        <button type="button" onClick={newThread} className="cc-btn-secondary !py-2 justify-center">
          <MessageSquarePlus size={14} strokeWidth={1.5} /> {tt('ai.chat.new', 'Nova conversa')}
          <span className="font-mono text-[10px] text-ink-400 hidden md:inline">Ctrl+N</span>
        </button>
        <div className="flex-1 overflow-y-auto -mx-1 px-1">
          {loading ? (
            <div className="space-y-2 mt-2">
              {[0, 1, 2].map((i) => <div key={i} className="h-10 rounded-[14px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />)}
            </div>
          ) : threads.length === 0 ? (
            <p className="mono-label px-2 py-3">{tt('ai.chat.noThreads', 'nenhuma conversa ainda')}</p>
          ) : (
            <ul className="space-y-1">
              {threads.map((t) => (
                <li key={t.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => openThread(t.id)}
                    className={cn(
                      'w-full text-left rounded-[14px] px-3 py-2 transition-colors duration-mh-fast',
                      threadId === t.id ? 'mh-nav-pill' : 'hover:bg-bone-100/60',
                    )}
                  >
                    <p className="text-[12.5px] text-ink-700 truncate pr-6">{t.title}</p>
                    <p className="font-mono text-[10px] text-ink-400">{formatDateTime(t.updated_at)} · {t.messages}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => archive(t)}
                    aria-label={tt('ai.chat.archive', 'Arquivar')}
                    className="absolute right-2 top-2 p-1 rounded-full text-ink-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-ink-600 transition-opacity duration-mh-fast"
                  >
                    <Trash2 size={12} strokeWidth={1.5} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Conversa */}
      <section className="card-luxury flex flex-col min-h-[560px] lg:max-h-[72vh]">
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5" aria-live="polite">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-10">
              <span className="glass-subtle h-14 w-14 !rounded-full flex items-center justify-center text-sage-600">
                <Sparkles size={22} strokeWidth={1.5} />
              </span>
              <p className="mt-5 font-display text-[24px] text-ink-700">{tt('ai.chat.hello', 'Pergunte sobre o hotel.')}</p>
              <p className="mt-1 text-sm text-ink-400 max-w-md">
                {tt('ai.chat.helloDesc', 'O Mobius consulta ocupação, receita, reservas, chegadas, pendências, avaliações e o RMS, e cita de onde vem cada número.')}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2 max-w-2xl">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)} className="glass-subtle rounded-full px-3.5 py-1.5 text-xs text-ink-600 hover:text-ink-800 transition-colors duration-mh-fast">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <div key={m.id ?? `tmp-${i}`} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                {m.role === 'user' ? (
                  <div className="max-w-[80%] rounded-[18px] rounded-br-[6px] bg-sage-500/10 border border-sage-200/70 px-4 py-2.5 text-[14px] text-ink-700 whitespace-pre-wrap">
                    {m.content}
                  </div>
                ) : m.pending ? (
                  <div className="glass-subtle rounded-[18px] px-4 py-3 text-[13px] text-ink-400 inline-flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-sage-500 animate-pulse" />
                    {tt('ai.chat.thinking', 'Consultando os dados do hotel…')}
                  </div>
                ) : (
                  <div className="max-w-[92%] space-y-3">
                    <div className="text-[14px] leading-relaxed text-ink-700 whitespace-pre-wrap">{m.content}</div>
                    {!!m.tool_calls?.length && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Database size={11} strokeWidth={1.5} className="text-ink-300" />
                        {dedupe(m.tool_calls).map((t) => (
                          <span key={t.name} className={cn('text-[10.5px] px-2 py-0.5 rounded-full border', t.ok ? 'border-bone-200 text-ink-500 bg-bone-100/60' : 'border-status-alert-border text-status-alert-text')}>
                            {t.label ?? t.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.proposals?.map((p) => (
                      <div key={p.recommendation_id} className="card-luxury p-4 border border-sage-200/70">
                        <p className="kicker mb-1">{tt('ai.chat.proposal', 'Proposta · requer sua confirmação')}</p>
                        <p className="text-sm text-ink-700">
                          {p.room_type_name} · {formatDay(p.stay_date)} · {formatBRL(p.current_price)} → <span className="font-medium">{formatBRL(p.recommended_price)}</span>{' '}
                          <span className="font-mono text-[11px] text-ink-400">{formatPct(p.delta_pct, 0, true)}</span>
                        </p>
                        {p.reason && <p className="mt-1 text-[12px] text-ink-500">{p.reason}</p>}
                        <p className="mt-1 text-[11.5px] text-ink-400">{p.explanation}</p>
                        <div className="mt-3 flex justify-end gap-2">
                          {decided[p.recommendation_id] === 'applied' ? (
                            <span className="text-xs text-sage-700 inline-flex items-center gap-1"><Check size={12} strokeWidth={1.5} /> {tt('ai.chat.appliedLabel', 'aplicado')}</span>
                          ) : decided[p.recommendation_id] === 'dismissed' ? (
                            <span className="text-xs text-ink-400">{tt('ai.chat.dismissed', 'dispensado')}</span>
                          ) : canApply ? (
                            <>
                              <button type="button" className="cc-btn-ghost !px-3 !py-1.5 !text-xs" onClick={() => setDecided((prev) => ({ ...prev, [p.recommendation_id]: 'dismissed' }))}>
                                <X size={12} strokeWidth={1.5} /> {tt('ai.chat.dismiss', 'Dispensar')}
                              </button>
                              <button type="button" className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs" onClick={() => applyProposal(p)}>
                                <Check size={12} strokeWidth={1.5} /> {tt('ai.chat.confirmApply', 'Confirmar e aplicar')}
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-ink-400">{tt('ai.chat.noPermission', 'Só gerente ou dono aplica preços.')}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <form
          className="border-t border-bone-200 p-3 md:p-4 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            send()
          }}
        >
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
              if (e.key === 'Escape') setInput('')
            }}
            rows={1}
            maxLength={2000}
            placeholder={tt('ai.chat.placeholder', 'Pergunte ao Mobius')}
            aria-label={tt('ai.chat.placeholder', 'Pergunte ao Mobius')}
            className="cc-input !rounded-[18px] resize-none min-h-[44px] max-h-40"
          />
          <button type="submit" disabled={sending || !input.trim()} className="cc-btn-primary !p-3 shrink-0" aria-label={tt('ai.chat.send', 'Enviar')}>
            <ArrowUp size={16} strokeWidth={1.5} />
          </button>
        </form>
        <p className="px-4 pb-3 mono-label">{tt('ai.chat.footer', 'somente leitura · nenhuma alteração sem a sua confirmação')}</p>
      </section>
    </div>
  )
}

function dedupe(calls: ToolCall[]): ToolCall[] {
  const m = new Map<string, ToolCall>()
  for (const c of calls) {
    const prev = m.get(c.name)
    m.set(c.name, { ...c, ok: (prev?.ok ?? true) && c.ok })
  }
  return Array.from(m.values())
}
