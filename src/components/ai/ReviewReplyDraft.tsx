'use client'

/**
 * Rascunho de resposta a uma avaliação pós-estadia. A IA redige (rota
 * /api/ai/review-reply); o gerente edita, salva e aprova. Tudo persiste em
 * ai_review_replies. Sem chave de IA, dá para escrever e salvar à mão.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, PenLine, Save, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { formatDateTime } from '@/components/revenue/ui'

type Reply = { id: string; draft: string; status: 'draft' | 'approved' | 'discarded'; model: string | null; versions: number; updated_at: string; approved_at: string | null }

export function ReviewReplyDraft({ propertyId, surveyId, responded }: { propertyId: string; surveyId: string; responded: boolean }) {
  const { tt } = useTheme()
  const [reply, setReply] = useState<Reply | null>(null)
  const [text, setText] = useState('')
  const [aiAvailable, setAiAvailable] = useState(false)
  const [busy, setBusy] = useState<'ai' | 'save' | null>(null)
  const [ready, setReady] = useState(false)

  const load = useCallback(async () => {
    const [r, st] = await Promise.all([
      supabase.rpc('ai_review_reply_get', { p_property_id: propertyId, p_survey_id: surveyId }),
      fetch(`/api/ai/status?propertyId=${encodeURIComponent(propertyId)}`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
    const rep = ((r.data as { reply?: Reply | null } | null)?.reply) ?? null
    setReply(rep)
    setText(rep?.draft ?? '')
    setAiAvailable(!!(st as { available?: boolean } | null)?.available)
    setReady(true)
  }, [propertyId, surveyId])

  useEffect(() => {
    if (propertyId && surveyId) load()
  }, [propertyId, surveyId, load])

  const draftWithAi = async () => {
    setBusy('ai')
    try {
      const res = await fetch('/api/ai/review-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId, surveyId }),
      })
      const json = (await res.json()) as { reply?: Reply; error?: string }
      if (!res.ok || !json.reply) {
        toast.error(json.error === 'no_key' ? tt('ai.chat.noKey', 'IA não configurada para este hotel.') : json.error ?? tt('ai.review.error', 'Não foi possível redigir agora.'))
        return
      }
      setReply(json.reply)
      setText(json.reply.draft)
    } finally {
      setBusy(null)
    }
  }

  const save = async (status: 'draft' | 'approved') => {
    setBusy('save')
    try {
      const { data, error } = await supabase.rpc('ai_review_reply_save', {
        p_property_id: propertyId, p_survey_id: surveyId, p_draft: text, p_status: status,
      })
      const r = data as { ok?: boolean; error?: string; reply?: Reply } | null
      if (error || !r?.ok || !r.reply) {
        toast.error(r?.error === 'empty_draft' ? tt('ai.review.empty', 'Escreva a resposta antes de salvar.') : tt('ai.review.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      setReply(r.reply)
      toast.success(status === 'approved' ? tt('ai.review.approved', 'Resposta aprovada.') : tt('ai.review.saved', 'Rascunho salvo.'))
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(tt('common.copied', 'Copiado.'))
    } catch {
      toast.error(tt('common.copyFail', 'Não foi possível copiar.'))
    }
  }

  if (!responded || !ready) return null
  const dirty = (reply?.draft ?? '') !== text

  return (
    <div className="card-luxury p-5 md:p-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="kicker inline-flex items-center gap-1.5">
          <PenLine size={12} strokeWidth={1.5} /> {tt('ai.review.title', 'Resposta da gerência')}
        </p>
        {reply && (
          <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border', reply.status === 'approved' ? 'bg-sage-50 border-sage-200 text-sage-700' : 'bg-bone-100 border-bone-200 text-ink-500')}>
            {reply.status === 'approved' ? tt('ai.review.statusApproved', 'aprovada') : tt('ai.review.statusDraft', 'rascunho')}
          </span>
        )}
      </div>
      <textarea
        className="cc-input mt-3 min-h-[140px] text-[14px] leading-relaxed"
        value={text}
        maxLength={3000}
        onChange={(e) => setText(e.target.value)}
        placeholder={aiAvailable ? tt('ai.review.placeholderAi', 'Peça um rascunho à IA ou escreva aqui.') : tt('ai.review.placeholder', 'Escreva a resposta ao hóspede.')}
      />
      <div className="mt-3 flex items-center justify-between gap-2 flex-wrap">
        <span className="mono-label">
          {reply
            ? `${reply.model && reply.model !== 'template' ? `IA · v${reply.versions}` : tt('ai.review.manual', 'manual')} · ${formatDateTime(reply.updated_at)}`
            : tt('ai.review.none', 'sem resposta salva')}
        </span>
        <div className="flex items-center gap-1.5 flex-wrap">
          {aiAvailable && (
            <button type="button" className="cc-btn-ghost !px-3 !py-1.5 !text-xs" onClick={draftWithAi} disabled={busy !== null}>
              <Sparkles size={12} strokeWidth={1.5} className={cn(busy === 'ai' && 'animate-pulse')} />
              {busy === 'ai' ? tt('ai.review.drafting', 'Redigindo…') : reply ? tt('ai.review.redo', 'Refazer com IA') : tt('ai.review.draft', 'Rascunhar com IA')}
            </button>
          )}
          {text && (
            <button type="button" className="cc-btn-ghost !px-3 !py-1.5 !text-xs" onClick={copy} aria-label={tt('common.copy', 'Copiar')}>
              <Copy size={12} strokeWidth={1.5} />
            </button>
          )}
          <button type="button" className="cc-btn-ghost !px-3 !py-1.5 !text-xs" onClick={() => save('draft')} disabled={busy !== null || !text.trim() || (!dirty && reply?.status === 'draft')}>
            <Save size={12} strokeWidth={1.5} /> {tt('common.save', 'Salvar')}
          </button>
          <button type="button" className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs" onClick={() => save('approved')} disabled={busy !== null || !text.trim() || (!dirty && reply?.status === 'approved')}>
            <Check size={12} strokeWidth={1.5} /> {tt('ai.review.approve', 'Aprovar')}
          </button>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-ink-400">
        {tt('ai.review.note', 'A IA não publica nada: copie a resposta aprovada para o Google, TripAdvisor ou e-mail do hóspede.')}
      </p>
    </div>
  )
}
