'use client'

/**
 * Post-stay survey público — NPS + feedback após o checkout.
 *
 * URL: /book/survey/[token]
 *
 * Sem auth — middleware libera /book/*. Acesso é via token na URL.
 * RPCs validate_survey_token + submit_post_stay_survey aceitam role anon.
 */
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { Logo } from '@/components/brand/Logo'
import { CheckCircle2, AlertCircle, Star } from 'lucide-react'
import { createBrowserClient } from '@supabase/ssr'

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
    if (npsScore === null) { setError('Por favor, responda a pergunta principal'); return }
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
    if (!result.ok) { setError(result.error ?? 'Erro'); return }
    setSubmitted(true)
  }

  if (loading) {
    return <PageShell><div className="text-center text-ink-500">Validando…</div></PageShell>
  }

  if (!validation || validation.ok === false) {
    const errMsg =
      validation?.error === 'invalid_token' ? 'Link inválido.'
      : validation?.error === 'expired' ? 'Esta pesquisa expirou.'
      : 'Não foi possível abrir a pesquisa.'
    return (
      <PageShell>
        <div className="card-glass p-8 text-center max-w-md mx-auto">
          <div className="mx-auto w-12 h-12 rounded-full bg-status-alert-soft flex items-center justify-center mb-4">
            <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
          </div>
          <h1 className="font-display text-xl text-ink-700 mb-2">Não foi possível abrir</h1>
          <p className="text-sm text-ink-500">{errMsg}</p>
        </div>
      </PageShell>
    )
  }

  if (submitted || validation.already_responded) {
    return (
      <PageShell propertyName={validation.property_name}>
        <div className="card-glass p-10 text-center max-w-md mx-auto">
          <div className="mx-auto w-14 h-14 rounded-full bg-sage-100 flex items-center justify-center mb-5">
            <CheckCircle2 size={28} strokeWidth={1.5} className="text-sage-700" />
          </div>
          <h1 className="font-display text-2xl text-ink-700 mb-2">Obrigado.</h1>
          <p className="text-sm text-ink-500">
            Seu retorno chegou pra gente, {validation.guest_first_name || 'visitante'}.
            Cada palavra ajuda a melhorar.
          </p>
        </div>
      </PageShell>
    )
  }

  const npsLabel = (n: number): string => {
    if (n <= 6) return 'Detrator'
    if (n <= 8) return 'Neutro'
    return 'Promotor'
  }

  return (
    <PageShell propertyName={validation.property_name}>
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="card-glass p-6 text-center">
          <h1 className="font-display text-2xl text-ink-700 mb-2">
            Como foi sua estadia, {validation.guest_first_name || 'visitante'}?
          </h1>
          <p className="text-sm text-ink-600">Leva 30 segundos. Suas respostas chegam direto pro gerente.</p>
        </div>

        {/* NPS */}
        <div className="card-glass p-6">
          <p className="text-base text-ink-700 mb-1">
            De 0 a 10, o quanto você indicaria o {validation.property_name} pra um amigo?
          </p>
          <p className="text-xs text-ink-500 mb-4">0 = nunca · 10 = com certeza</p>
          <div className="grid grid-cols-11 gap-1">
            {Array.from({ length: 11 }, (_, i) => i).map(n => (
              <button
                key={n}
                onClick={() => setNpsScore(n)}
                className={`
                  py-3 text-sm font-medium rounded-[10px] transition border
                  ${npsScore === n
                    ? n <= 6 ? 'bg-status-alert text-bone-50 border-status-alert' :
                      n <= 8 ? 'bg-status-attention text-bone-50 border-status-attention' :
                              'bg-ink-700 text-bone-50 border-ink-700'
                    : 'bg-bone-50/60 text-ink-700 border-bone-300/60 hover:bg-bone-100'
                  }
                `}
              >
                {n}
              </button>
            ))}
          </div>
          {npsScore !== null && (
            <p className="text-[11px] text-ink-500 mt-2 text-center">{npsLabel(npsScore)}</p>
          )}
        </div>

        {/* Sub-ratings */}
        <div className="card-glass p-6 space-y-4">
          <p className="text-base text-ink-700 mb-1">Avalie alguns aspectos específicos</p>
          <p className="text-xs text-ink-500 mb-3">Opcional — toque na estrela</p>
          <RatingRow label="Quarto" value={ratingRoom} onChange={setRatingRoom} />
          <RatingRow label="Atendimento" value={ratingStaff} onChange={setRatingStaff} />
          <RatingRow label="Café da manhã" value={ratingBreakfast} onChange={setRatingBreakfast} />
          <RatingRow label="Limpeza" value={ratingCleanliness} onChange={setRatingCleanliness} />
        </div>

        {/* Feedback */}
        <div className="card-glass p-6">
          <label className="text-sm text-ink-700 mb-2 block">
            Algo que você queira dizer?
            <span className="text-xs text-ink-500 font-normal ml-1">(opcional)</span>
          </label>
          <textarea
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            rows={4}
            placeholder="O que mais te marcou — bom ou ruim. A gente lê tudo."
            className="input resize-none"
          />
        </div>

        {error && (
          <div className="text-sm text-status-alert-text bg-status-alert-soft border border-status-alert-border px-3 py-2 rounded-[10px]">
            {error}
          </div>
        )}

        <button
          onClick={handleSubmit}
          disabled={submitting || npsScore === null}
          className="w-full px-5 py-3 rounded-full text-sm font-medium text-bone-50
                     bg-sage-700 hover:bg-sage-800 disabled:opacity-50
                     inline-flex items-center justify-center gap-2 shadow-sm"
        >
          {submitting ? 'Enviando…' : 'Enviar avaliação'}
        </button>
      </div>
    </PageShell>
  )
}

function RatingRow({
  label, value, onChange,
}: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-ink-700">{label}</span>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map(n => (
          <button
            key={n}
            onClick={() => onChange(value === n ? 0 : n)}
            className="p-1"
          >
            <Star
              size={20}
              strokeWidth={1.5}
              className={n <= value ? 'text-amber-400' : 'text-ink-300'}
              fill={n <= value ? '#FBBF24' : 'none'}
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
    <div className="min-h-screen bg-cc-surface glass-canvas py-10 px-4">
      <div className="max-w-2xl mx-auto mb-8 text-center">
        <Logo variant="primary" theme="bone" size={40} />
        {propertyName && (
          <p className="mt-3 text-xs uppercase tracking-wider text-cc-text-muted">{propertyName}</p>
        )}
      </div>
      {children}
      <p className="text-[10px] text-ink-400 text-center mt-10">
        Mobius Hotel · sua opinião é privada e não será compartilhada com terceiros
      </p>
    </div>
  )
}
