'use client'

import { useTheme } from '@/contexts/ThemeContext'
/**
 * Setup wizard — criar nova propriedade pelo app.
 *
 * Antes precisava SQL direto. Agora qualquer owner pode adicionar
 * um hotel novo em 4 passos:
 *   1. Identidade (nome, descritor, localização)
 *   2. Tipos de quarto (Standard, Deluxe, Suíte com qty/preço)
 *   3. Tarifário inicial (rate plan default)
 *   4. Confirmação + criação
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ChevronLeft, ChevronRight, BedDouble, Building2, Tag,
  Check, CheckCircle2, Plus, X, Sparkles, Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useFx } from '@/components/fx/FxProvider'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type RoomType = { name: string; default_price: number; max_occupancy: number; qty: number }

const STEPS = [
  { id: 1, label: 'Identidade', icon: Building2 },
  { id: 2, label: 'Quartos', icon: BedDouble },
  { id: 3, label: 'Tarifário', icon: Tag },
  { id: 4, label: 'Confirmar', icon: CheckCircle2 },
] as const

const STEP_TITLE: Record<1 | 2 | 3 | 4, string> = {
  1: 'Identidade do hotel',
  2: 'Tipos de quarto',
  3: 'Tarifário inicial',
  4: 'Tudo pronto?',
}

const EASE = [0.2, 0.8, 0.2, 1] as const

export default function SetupWizardPage() {
  const router = useRouter()
  const { tt } = useTheme()
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [direction, setDirection] = useState<1 | -1>(1)
  const [busy, setBusy] = useState(false)
  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce

  // Step 1 — Identidade
  const [name, setName] = useState('')
  const [descriptor, setDescriptor] = useState('Hotels')
  const [city, setCity] = useState('')
  const [state, setState] = useState('')

  // Step 2 — Quartos
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([
    { name: 'Standard', default_price: 350, max_occupancy: 2, qty: 5 },
    { name: 'Deluxe', default_price: 550, max_occupancy: 2, qty: 4 },
    { name: 'Suíte', default_price: 890, max_occupancy: 4, qty: 2 },
  ])

  // Step 3 — Tarifário
  const [ratePlanName, setRatePlanName] = useState('Best Available Rate')

  const totalRooms = roomTypes.reduce((s, r) => s + r.qty, 0)

  function addRoomType() {
    setRoomTypes([...roomTypes, { name: '', default_price: 400, max_occupancy: 2, qty: 1 }])
  }
  function updateRT(i: number, patch: Partial<RoomType>) {
    const next = [...roomTypes]; next[i] = { ...next[i], ...patch }; setRoomTypes(next)
  }
  function removeRT(i: number) {
    setRoomTypes(roomTypes.filter((_, idx) => idx !== i))
  }

  async function submit() {
    if (!name.trim()) { toast.error('Nome obrigatório'); return }
    if (totalRooms < 1) { toast.error('Ao menos 1 quarto'); return }
    if (roomTypes.some(rt => !rt.name.trim() || rt.default_price < 0)) {
      toast.error('Tipos de quarto incompletos'); return
    }

    setBusy(true)
    const { data, error } = await supabase.rpc('setup_create_property', {
      p_name: name.trim(),
      p_descriptor: descriptor || 'Hotels',
      p_city: city.trim() || null,
      p_state: state.trim() || null,
      p_country: 'BR',
      p_total_rooms: totalRooms,
      p_room_types: roomTypes,
      p_rate_plan_name: ratePlanName.trim() || 'Best Available Rate',
    })
    setBusy(false)

    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string; property_id?: string }
    if (!r.ok) {
      toast.error(r.error === 'name_required' ? 'Nome obrigatório' :
                  r.error === 'no_profile' ? 'Sem profile · contate suporte' :
                  r.error || 'Erro ao criar')
      return
    }
    toast.success(`${name} criado · ${totalRooms} quartos · ${roomTypes.length} tipos`)
    setTimeout(() => {
      // Force reload pra PropertyContext refazer fetch das memberships
      window.location.href = '/manager'
    }, 1500)
  }

  function goTo(next: 1 | 2 | 3 | 4) {
    setDirection(next > step ? 1 : -1)
    setStep(next)
  }

  function canAdvance() {
    if (step === 1) return name.trim().length >= 3
    if (step === 2) return totalRooms >= 1 && roomTypes.every(rt => rt.name.trim())
    if (step === 3) return ratePlanName.trim().length > 0
    return true
  }

  return (
    <div>
      <Header title={tt('setup.newProperty', 'Configurar nova propriedade')} />
      <div className="px-4 sm:px-6 md:px-10 py-8 md:py-10 max-w-3xl mx-auto space-y-7">
        <Reveal>
          <p className="kicker">
            {tt('setup.kicker', 'Nova propriedade')} · <span className="font-mono">etapa {step} de 4</span>
          </p>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={rich ? { opacity: 0, y: 8 } : false}
              animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
              exit={rich ? { opacity: 0, y: -6 } : undefined}
              transition={{ duration: 0.22, ease: EASE }}
            >
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[32px] md:text-[44px] mt-2">
                {STEP_TITLE[step]}
              </h1>
              <p className="text-sm text-ink-400 mt-2">
                {step === 1 && 'Nome e localização.'}
                {step === 2 && `${totalRooms} ${totalRooms === 1 ? 'quarto' : 'quartos'} no total.`}
                {step === 3 && 'Mais tarifas depois, em Tarifas.'}
                {step === 4 && 'Revise antes de criar.'}
              </p>
            </motion.div>
          </AnimatePresence>
        </Reveal>

        {/* Stepper com progresso — o trecho entre etapas se preenche ao avançar */}
        <nav aria-label="Etapas" className="glass rounded-full px-3 py-2.5 sm:px-4">
          <ol className="flex items-center gap-2">
            {STEPS.map((s, i) => {
              const isActive = step === s.id
              const isPast = step > s.id
              const reachable = s.id < step
              return (
                <li key={s.id} className={cn('flex items-center gap-2', i < STEPS.length - 1 && 'flex-1')}>
                  <button
                    type="button"
                    onClick={() => reachable && goTo(s.id)}
                    disabled={!reachable}
                    aria-current={isActive ? 'step' : undefined}
                    aria-label={`${s.label} · etapa ${s.id}`}
                    className={cn('flex items-center gap-2 rounded-full shrink-0', reachable ? 'cursor-pointer' : 'cursor-default')}
                  >
                    <span
                      className={cn(
                        'w-9 h-9 rounded-full flex items-center justify-center shrink-0 border transition-[background-color,border-color,box-shadow,color] duration-mh-base ease-mh',
                        isActive && 'bg-clay-500 border-clay-500 text-bone-50 shadow-[0_0_0_4px_rgba(217,98,28,0.18)]',
                        isPast && 'bg-sage-500 border-sage-500 text-bone-50',
                        !isActive && !isPast && 'bg-white/40 dark:bg-white/[0.05] border-[color:var(--glass-border)] text-ink-400',
                      )}
                    >
                      {isPast ? <Check size={16} strokeWidth={1.5} /> : <s.icon size={16} strokeWidth={1.5} />}
                    </span>
                    <span className={cn('hidden sm:inline text-xs', isActive ? 'text-ink-700 font-medium' : 'text-ink-400')}>
                      {s.label}
                    </span>
                  </button>
                  {i < STEPS.length - 1 && (
                    <span aria-hidden className="relative flex-1 h-[2px] rounded-full bg-ink-700/10 dark:bg-white/10 overflow-hidden">
                      <span
                        className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-sage-500 to-sage-400 transition-[width] duration-mh-slow ease-mh"
                        style={{ width: isPast ? '100%' : '0%' }}
                      />
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </nav>

        {/* Conteúdo da etapa */}
        <div className="glass-strong rounded-[28px] p-5 sm:p-7 overflow-hidden">
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={step}
              custom={direction}
              initial={rich ? { opacity: 0, x: direction * 28 } : false}
              animate={{ opacity: 1, x: 0, transitionEnd: { transform: 'none' } }}
              exit={rich ? { opacity: 0, x: direction * -28 } : undefined}
              transition={{ duration: 0.26, ease: EASE }}
              className="space-y-5"
            >
              {step === 1 && (
                <>
                  <Field label="Nome do hotel" htmlFor="setup-name">
                    <input id="setup-name" type="text" value={name} onChange={e => setName(e.target.value)}
                      placeholder="Ex: Boutique Hotel Vila Madalena"
                      className="input !py-3 !text-[15px]" autoFocus />
                  </Field>
                  <Field label="Descritor · aparece abaixo do nome" htmlFor="setup-descriptor">
                    <input id="setup-descriptor" type="text" value={descriptor} onChange={e => setDescriptor(e.target.value)}
                      placeholder="Hotels, Pousadas, Resorts…"
                      className="input" />
                  </Field>
                  <div className="grid grid-cols-[1fr_96px] sm:grid-cols-[1fr_120px] gap-3">
                    <Field label="Cidade" htmlFor="setup-city">
                      <input id="setup-city" type="text" value={city} onChange={e => setCity(e.target.value)}
                        placeholder="São Paulo"
                        className="input" />
                    </Field>
                    <Field label="Estado" htmlFor="setup-state">
                      <input id="setup-state" type="text" value={state} onChange={e => setState(e.target.value)}
                        placeholder="SP"
                        className="input font-mono uppercase" />
                    </Field>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <p className="text-sm text-ink-400">
                    Defina os tipos e quantos de cada. Os quartos são numerados (101, 102, 201, 202…).
                  </p>
                  <div className="space-y-3">
                    <AnimatePresence initial={false}>
                      {roomTypes.map((rt, i) => (
                        <motion.div
                          key={i}
                          initial={rich ? { opacity: 0, height: 0 } : false}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={rich ? { opacity: 0, height: 0 } : undefined}
                          transition={{ duration: 0.24, ease: EASE }}
                          className="overflow-hidden"
                        >
                          <div className="rounded-[18px] border border-[color:var(--glass-border)] bg-white/40 dark:bg-white/[0.04] p-3 sm:p-4">
                            <div className="flex items-center gap-2 mb-3">
                              <span className="mono-label">Tipo {String(i + 1).padStart(2, '0')}</span>
                              <span className="flex-1" />
                              <button
                                type="button"
                                onClick={() => removeRT(i)}
                                aria-label={`Remover ${rt.name || 'tipo'}`}
                                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-400 hover:text-status-alert hover:bg-alert-soft/10 transition-colors duration-mh-fast"
                              >
                                <X size={15} strokeWidth={1.5} />
                              </button>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
                              <label className="col-span-2 sm:col-span-5">
                                <span className="cc-label">Nome</span>
                                <input type="text" value={rt.name} onChange={e => updateRT(i, { name: e.target.value })}
                                  placeholder="Ex: Standard"
                                  className="input" />
                              </label>
                              <label className="col-span-2 sm:col-span-3">
                                <span className="cc-label">Diária base · R$</span>
                                <input type="number" min="0" step="10" value={rt.default_price}
                                  onChange={e => updateRT(i, { default_price: parseFloat(e.target.value) || 0 })}
                                  className="input font-mono tabular-nums" />
                              </label>
                              <label className="sm:col-span-2">
                                <span className="cc-label">Máx. hósp.</span>
                                <input type="number" min="1" value={rt.max_occupancy}
                                  onChange={e => updateRT(i, { max_occupancy: parseInt(e.target.value) || 1 })}
                                  className="input font-mono tabular-nums" />
                              </label>
                              <label className="sm:col-span-2">
                                <span className="cc-label">Qtd</span>
                                <input type="number" min="1" value={rt.qty}
                                  onChange={e => updateRT(i, { qty: parseInt(e.target.value) || 1 })}
                                  className="input font-mono tabular-nums" />
                              </label>
                            </div>
                          </div>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                  <button type="button" onClick={addRoomType} className="cc-btn-secondary w-full sm:w-auto">
                    <Plus size={14} strokeWidth={1.5} />
                    Adicionar tipo de quarto
                  </button>
                  <div className="pt-4 border-t border-bone-200 flex items-baseline justify-between gap-3">
                    <span className="mono-label">Total</span>
                    <span className="text-sm text-ink-400">
                      <CountUp value={totalRooms} className="font-display text-[28px] leading-none text-ink-700 tabular-nums" />
                      {' '}quartos em <span className="font-mono text-ink-700">{roomTypes.length}</span> tipos
                    </span>
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <p className="text-sm text-ink-400">
                    Não reembolsável, corporativo e sazonal você adiciona depois, em Tarifas.
                  </p>
                  <Field label="Nome do plano de tarifa" htmlFor="setup-rate">
                    <input id="setup-rate" type="text" value={ratePlanName} onChange={e => setRatePlanName(e.target.value)}
                      placeholder="Best Available Rate"
                      className="input !py-3 !text-[15px]" />
                  </Field>
                  <div className="rounded-[16px] border border-sage-500/20 bg-sage-500/[0.07] px-4 py-3 text-sm text-ink-500 flex items-start gap-2.5">
                    <Sparkles size={15} strokeWidth={1.5} className="text-sage-600 shrink-0 mt-0.5" />
                    <span>
                      A diária de cada categoria já veio da etapa anterior. Ajustes por dia ou canal ficam em Yield.
                    </span>
                  </div>
                </>
              )}

              {step === 4 && (
                <>
                  <dl className="divide-y divide-bone-100">
                    <SummaryRow label="Hotel"><span className="font-display text-[20px] text-ink-700">{name}</span></SummaryRow>
                    <SummaryRow label="Localização">{city || '—'}{state ? `, ${state}` : ''} · {descriptor}</SummaryRow>
                    <SummaryRow label="Quartos">
                      <span className="font-mono tabular-nums text-ink-700">{totalRooms}</span> no total
                      <span className="block text-xs text-ink-400 mt-1">
                        {roomTypes.map(rt => `${rt.qty}× ${rt.name}`).join(' · ')}
                      </span>
                    </SummaryRow>
                    <SummaryRow label="Tarifário">{ratePlanName}</SummaryRow>
                    <SummaryRow label="Você">vira <span className="cc-badge-role ml-1">owner</span> deste hotel</SummaryRow>
                  </dl>
                  <p className="pt-4 border-t border-bone-200 text-xs text-ink-400">
                    Depois de criar, você vai direto para o painel do novo hotel.
                  </p>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Navegação */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => step > 1 ? goTo((step - 1) as 1 | 2 | 3) : router.back()}
            className="cc-btn-ghost"
          >
            <ChevronLeft size={14} strokeWidth={1.5} />
            {step === 1 ? 'Cancelar' : 'Voltar'}
          </button>
          {step < 4 ? (
            <button
              type="button"
              onClick={() => goTo((step + 1) as 2 | 3 | 4)}
              disabled={!canAdvance()}
              className="cc-btn-primary"
            >
              Próximo
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          ) : (
            <button type="button" onClick={submit} disabled={busy} className="cc-btn-primary">
              {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={14} strokeWidth={1.5} />}
              {busy ? 'Criando…' : 'Criar hotel'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="cc-label">{label}</label>
      {children}
    </div>
  )
}

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-3 grid grid-cols-[96px_1fr] sm:grid-cols-[128px_1fr] gap-3 items-baseline">
      <dt className="mono-label">{label}</dt>
      <dd className="text-sm text-ink-700 min-w-0">{children}</dd>
    </div>
  )
}
