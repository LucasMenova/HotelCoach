'use client'

/**
 * Post-stay survey público — NPS + feedback após o checkout.
 *
 * URL: /book/survey/[token]
 *
 * Sem auth — middleware libera /book/*. Acesso é via token na URL.
 * RPCs validate_survey_token + submit_post_stay_survey aceitam role anon.
 *
 * Visual (Mobius Hotel · Design System v3): passos em vidro numerados,
 * progresso animado no topo, botões de nota grandes para o polegar.
 */
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { Logo } from '@/components/layout/Logo'
import { Reveal } from '@/components/fx/Motion'
import { CheckCircle2, AlertCircle, Star, Check, Send, Loader2 } from 'lucide-react'
import { createBrowserClient } from '@supabase/ssr'
import { cn } from '@/lib/utils'

type ValidateResult =
  | { ok: true; property_name: string; guest_first_name: string;
      already_responded: boolean; nps_score: number | null }
  | { ok: false; error: string }

const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
)

export default function SurveyPage() {
  const params = useParams<{ token: string }>()
  const token = params.token

  const [validation, setValidation] = useState<ValidateResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [npsScore, setNpsScore] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const [ratingRoom, setRatingRoom] = useState<number>(0)
  const [ratingStaff, setRatingStaff] = useState<number>(0)
  const [ratingBreakfast, setRatingBreakfast] = useState<number>(0)
  const [ratingCleanliness, setRatingCleanliness] = useState<number>(0)

  useEffect(() => {
    if (!token) return
    supabase.rpc('validate_survey_token', { p_token: token })
      .then(({ data, error: rpcErr }) => {
        if (rpcErr) setValidation({ ok: false, error: rpcErr.message })
        else setValidation(data as ValidateResult)
        setLoading(false)
      })
  }, [token])

  const handleSubmit = async () => {
    if (npsScore === null) { setError('Responda a pergunta principal.'); return }
    setSubmitting(true)
    setError(null)
    const { data, error: rpcErr } = await supabase.rpc('submit_post_stay_survey', {
      p_token: token,
      p_nps_score: npsScore,
      p_feedback: feedback.trim() || null,
      p_rating_room: ratingRoom || null,
      p_rating_staff: ratingStaff || null,
      p_rating_breakfast: ratingBreakfast || null,
      p_rating_cleanliness: ratingCleanliness || null,
    })
    setSubmitting(false)
    if (rpcErr) { setError(rpcErr.message); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { setError(result.error ?? 'Não foi possível enviar. Tente de novo em um momento.'); return }
    setSubmitted(true)
  }

  if (loading) {
    return (
      <PageShell>
        <div role="status" className="mx-auto max-w-2xl space-y-4">
          <div className="card-luxury p-6 space-y-3">
            <div className="h-3 w-24 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-7 w-3/4 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-3 w-1/2 rounded-full bg-ink-700/5 skeleton-shimmer" />
          </div>
          <div className="card-luxury h-40 bg-ink-700/[0.02]" />
          <p className="mono-label text-center">Validando link…</p>
        </div>
      </PageShell>
    )
  }

  if (!validation || validation.ok === false) {
    const code = validation?.error === 'invalid_token' || validation?.error === 'expired' ? validation.error : 'indisponivel'
    const errMsg =
      validation?.error === 'invalid_token' ? 'Este link não é válido.'
      : validation?.error === 'expired' ? 'Esta pesquisa expirou.'
      : 'Não foi possível abrir a pesquisa. Tente de novo em um momento.'
    return (
      <PageShell>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center">
            <span className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-status-alert-soft ring-1 ring-inset ring-status-alert-border">
              <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
            </span>
            <p className="kicker mb-2">Pesquisa</p>
            <h1 className="font-display text-[28px] leading-tight text-ink-700">Não foi possível abrir.</h1>
            <p className="mt-2 text-sm text-ink-400">{errMsg}</p>
            <p className="mono-label mt-5">código · {code}</p>
          </div>
        </Reveal>
      </PageShell>
    )
  }

  if (submitted || validation.already_responded) {
    const finalScore = submitted ? npsScore : validation.nps_score
    return (
      <PageShell propertyName={validation.property_name}>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center sm:p-10">
            <span className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20 animate-scale-in">
              <CheckCircle2 size={28} strokeWidth={1.5} className="text-sage-600" />
            </span>
            <p className="kicker mb-2">Pesquisa recebida</p>
            <h1 className="font-display text-[34px] leading-tight text-ink-700">Obrigado.</h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-400">
              Seu retorno chegou, {validation.guest_first_name || 'visitante'}. Cada palavra ajuda a melhorar a próxima estadia.
            </p>
            {finalScore !== null && finalScore !== undefined && (
              <p className="mono-label mt-6">sua nota · {finalScore} de 10</p>
            )}
          </div>
        </Reveal>
      </PageShell>
    )
  }

  const npsLabel = (n: number): string => {
    if (n <= 6) return 'Detrator'
    if (n <= 8) return 'Neutro'
    return 'Promotor'
  }

  const ratedCount = [ratingRoom, ratingStaff, ratingBreakfast, ratingCleanliness].filter((r) => r > 0).length
  const steps = [
    { label: 'Nota', done: npsScore !== null },
    { label: 'Aspectos', done: ratedCount > 0 },
    { label: 'Comentário', done: feedback.trim().length > 0 },
  ]
  const doneCount = steps.filter((s) => s.done).length
  const pct = Math.round((doneCount / steps.length) * 100)

  return (
    <PageShell propertyName={validation.property_name}>
      <div className="mx-auto max-w-2xl space-y-4">
        {/* Abertura + progresso */}
        <Reveal>
          <div className="glass-strong liquid-edge rounded-[28px] p-6 sm:p-7">
            <p className="kicker mb-2">Pós-estadia</p>
            <h1 className="font-display text-[28px] leading-[1.08] tracking-[-0.02em] text-ink-700 sm:text-[36px]">
              Como foi sua estadia, {validation.guest_first_name || 'visitante'}?
            </h1>
            <p className="mt-2 text-sm text-ink-400">Leva 30 segundos. As respostas vão direto para a gerência.</p>

            <div className="mt-6">
              <div className="flex items-center justify-between gap-3">
                <span className="mono-label">{doneCount} de {steps.length} etapas</span>
                <span className="font-mono text-[11px] tabular-nums text-ink-700">{pct}%</span>
              </div>
              <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-ink-700/10 dark:bg-bone-100/10">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-sage-500 to-sage-400 transition-[width] duration-mh-slow ease-mh"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <ol className="mt-3 flex flex-wrap gap-1.5">
                {steps.map((s, i) => (
                  <li
                    key={s.label}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors duration-mh-base',
                      s.done
                        ? 'border-sage-500/30 bg-sage-500/10 text-sage-600'
                        : 'border-bone-200 text-ink-400',
                    )}
                  >
                    {s.done ? (
                      <Check size={12} strokeWidth={1.5} />
                    ) : (
                      <span className="font-mono text-[10px]">{String(i + 1).padStart(2, '0')}</span>
                    )}
                    {s.label}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </Reveal>

        {/* 01 · NPS */}
        <StepCard index={1} title="Sua nota" meta="obrigatória" done={npsScore !== null}>
          <p className="text-[15px] leading-snug text-ink-700">
            De 0 a 10, o quanto você indicaria o {validation.property_name} a um amigo?
          </p>
          <div className="mt-4 grid grid-cols-11 gap-1 sm:gap-1.5" role="radiogroup" aria-label="Nota de 0 a 10">
            {Array.from({ length: 11 }, (_, i) => i).map(n => {
              const selected = npsScore === n
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setNpsScore(n)}
                  className={cn(
                    'tap-press h-11 rounded-[12px] border font-mono text-[13px] transition-colors duration-mh-fast sm:h-12 sm:text-sm',
                    selected
                      ? n <= 6
                        ? 'border-status-alert-border bg-status-alert-soft font-semibold text-status-alert-text ring-2 ring-status-alert/25'
                        : n <= 8
                          ? 'border-status-attention-border bg-status-attention-soft font-semibold text-status-attention-text ring-2 ring-status-attention/25'
                          : 'border-status-ready-border bg-status-ready-soft font-semibold text-status-ready-text ring-2 ring-sage-500/25'
                      : 'border-bone-200 bg-bone-100 text-ink-700 hover:border-sage-500/30 hover:bg-sage-500/10',
                  )}
                >
                  {n}
                </button>
              )
            })}
          </div>
          <div className="mt-2 flex justify-between gap-3">
            <span className="mono-label">0 · nunca</span>
            <span className="mono-label">10 · com certeza</span>
          </div>
          {npsScore !== null && (
            <p key={npsScore} className="mt-4 text-center animate-scale-in">
              <span className="cc-badge-meta font-mono uppercase tracking-[0.08em]">
                {npsLabel(npsScore)} · {npsScore}
              </span>
            </p>
          )}
        </StepCard>

        {/* 02 · Aspectos */}
        <StepCard index={2} title="Alguns aspectos" meta="opcional · toque na estrela" done={ratedCount > 0}>
          <div className="divide-y divide-bone-200">
            <RatingRow label="Quarto" value={ratingRoom} onChange={setRatingRoom} />
            <RatingRow label="Atendimento" value={ratingStaff} onChange={setRatingStaff} />
            <RatingRow label="Café da manhã" value={ratingBreakfast} onChange={setRatingBreakfast} />
            <RatingRow label="Limpeza" value={ratingCleanliness} onChange={setRatingCleanliness} />
          </div>
        </StepCard>

        {/* 03 · Comentário */}
        <StepCard index={3} title="Algo a dizer?" meta="opcional" done={feedback.trim().length > 0}>
          <label htmlFor="survey-feedback" className="sr-only">Comentário</label>
          <textarea
            id="survey-feedback"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            rows={4}
            placeholder="O que mais marcou, bom ou ruim. A gente lê tudo."
            className="input min-h-[120px] resize-none text-base sm:text-sm"
          />
        </StepCard>

        {error && (
          <div
            role="alert"
            className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || npsScore === null}
          className="cc-btn-primary w-full !py-3.5 !text-[15px]"
        >
          {submitting ? (
            <>
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              Enviando…
            </>
          ) : (
            <>
              <Send size={16} strokeWidth={1.5} />
              Enviar avaliação
            </>
          )}
        </button>
      </div>
    </PageShell>
  )
}

function StepCard({
  index, title, meta, done, children,
}: { index: number; title: string; meta?: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="card-luxury p-5 sm:p-6">
      <header className="mb-4 flex items-center gap-3">
        <span
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] transition-colors duration-mh-base',
            done ? 'border-sage-500/30 bg-sage-500/10 text-sage-600' : 'border-bone-300 text-ink-400',
          )}
        >
          {done ? <Check size={14} strokeWidth={1.5} /> : String(index).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[20px] leading-tight text-ink-700">{title}</h2>
          {meta && <p className="mono-label mt-0.5">{meta}</p>}
        </div>
      </header>
      {children}
    </section>
  )
}

function RatingRow({
  label, value, onChange,
}: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <span className="text-sm text-ink-700">{label}</span>
      <div className="flex gap-0.5" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map(n => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(value === n ? 0 : n)}
            aria-label={`${label}: ${n} de 5`}
            aria-pressed={n <= value}
            className="tap-press rounded-full p-1.5 transition-colors duration-mh-fast hover:bg-clay-400/10"
          >
            <Star
              size={22}
              strokeWidth={1.5}
              className={cn('transition-colors duration-mh-fast', n <= value ? 'text-clay-400' : 'text-ink-200')}
              fill={n <= value ? 'currentColor' : 'none'}
            />
          </button>
        ))}
      </div>
    </div>
  )
}

function PageShell({
  children, propertyName,
}: { children: React.ReactNode; propertyName?: string }) {
  return (
    <div className="relative min-h-screen px-4 pb-12 pt-8 sm:pt-12">
      <header className="mx-auto mb-8 flex max-w-2xl flex-col items-center text-center">
        <Logo size="md" animated />
        {propertyName && <p className="kicker mt-4">{propertyName}</p>}
      </header>
      {children}
      <p className="mono-label mx-auto mt-12 max-w-2xl text-center">
        Mobius Hotel · sua opinião é privada e não é compartilhada com terceiros
      </p>
    </div>
  )
}
