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
import {
  ChevronLeft, ChevronRight, BedDouble, Building2, Tag,
  CheckCircle2, Plus, X, Sparkles,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type RoomType = { name: string; default_price: number; max_occupancy: number; qty: number }

const STEPS = [
  { id: 1, label: 'Identidade', icon: Building2 },
  { id: 2, label: 'Quartos', icon: BedDouble },
  { id: 3, label: 'Tarifário', icon: Tag },
  { id: 4, label: 'Confirmar', icon: CheckCircle2 },
] as const

export default function SetupWizardPage() {
  const router = useRouter()
  const { tt } = useTheme()
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [busy, setBusy] = useState(false)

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

  function canAdvance() {
    if (step === 1) return name.trim().length >= 3
    if (step === 2) return totalRooms >= 1 && roomTypes.every(rt => rt.name.trim())
    if (step === 3) return ratePlanName.trim().length > 0
    return true
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('setup.newProperty', 'Configurar nova propriedade')} />
      <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-3xl mx-auto space-y-8">
        {/* Header editorial */}
        <header>
          <p className="text-[11px] uppercase tracking-wider text-ink-400 font-mono">
            Setup wizard · etapa {step} de 4
          </p>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px] mt-1">
            {step === 1 && 'Identidade do hotel'}
            {step === 2 && 'Tipos de quarto'}
            {step === 3 && 'Tarifário inicial'}
            {step === 4 && 'Tudo pronto?'}
          </h1>
          <p className="text-sm text-ink-500 mt-2 italic">
            {step === 1 && 'Nome e localização'}
            {step === 2 && `${totalRooms} ${totalRooms === 1 ? 'quarto' : 'quartos'} no total`}
            {step === 3 && 'Pode adicionar mais depois em /manager/rates'}
            {step === 4 && 'Revise os dados antes de criar'}
          </p>
        </header>

        {/* Stepper */}
        <div className="flex items-center justify-between gap-2">
          {STEPS.map((s, i) => {
            const isActive = step === s.id
            const isPast = step > s.id
            return (
              <div key={s.id} className="flex-1 flex items-center gap-2">
                <div className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0',
                  isActive ? 'bg-clay-400 text-white' :
                  isPast ? 'bg-sage-500 text-white' :
                  'bg-bone-100 text-ink-400'
                )}>
                  {isPast ? <CheckCircle2 size={16} strokeWidth={1.5} /> : <s.icon size={16} strokeWidth={1.5} />}
                </div>
                <div className={cn('text-xs', isActive ? 'text-ink-700 font-medium' : 'text-ink-400')}>
                  {s.label}
                </div>
                {i < STEPS.length - 1 && (
                  <div className={cn('flex-1 h-px', isPast ? 'bg-sage-300' : 'bg-bone-200')} />
                )}
              </div>
            )
          })}
        </div>

        {/* Step content */}
        <div className="card-luxury p-6 space-y-4">
          {step === 1 && (
            <>
              <Field label="Nome do hotel">
                <input type="text" value={name} onChange={e => setName(e.target.value)}
                  placeholder="Ex: Boutique Hotel Vila Madalena"
                  className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" autoFocus />
              </Field>
              <Field label="Descritor (mostra no sidebar abaixo da wordmark)">
                <input type="text" value={descriptor} onChange={e => setDescriptor(e.target.value)}
                  placeholder="Hotels, Pousadas, Resorts..."
                  className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Cidade">
                  <input type="text" value={city} onChange={e => setCity(e.target.value)}
                    placeholder="São Paulo"
                    className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                </Field>
                <Field label="Estado">
                  <input type="text" value={state} onChange={e => setState(e.target.value)}
                    placeholder="SP"
                    className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                </Field>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-xs text-ink-500 italic">
                Defina os tipos de quarto e quantos de cada. Os quartos serão criados numerados (101, 102, 201, 202…).
              </p>
              {roomTypes.map((rt, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 items-center pb-2 border-b border-bone-100 last:border-0">
                  <input type="text" value={rt.name} onChange={e => updateRT(i, { name: e.target.value })}
                    placeholder="Nome · ex: Standard"
                    className="col-span-4 px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                  <div className="col-span-3">
                    <div className="text-[10px] text-ink-400 mb-0.5">Diária base</div>
                    <input type="number" min="0" step="10" value={rt.default_price}
                      onChange={e => updateRT(i, { default_price: parseFloat(e.target.value) || 0 })}
                      className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm font-mono" />
                  </div>
                  <div className="col-span-2">
                    <div className="text-[10px] text-ink-400 mb-0.5">Max pax</div>
                    <input type="number" min="1" value={rt.max_occupancy}
                      onChange={e => updateRT(i, { max_occupancy: parseInt(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm font-mono" />
                  </div>
                  <div className="col-span-2">
                    <div className="text-[10px] text-ink-400 mb-0.5">Qtd</div>
                    <input type="number" min="1" value={rt.qty}
                      onChange={e => updateRT(i, { qty: parseInt(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm font-mono" />
                  </div>
                  <button onClick={() => removeRT(i)} className="col-span-1 text-ink-400 hover:text-clay-700 self-end pb-2">
                    <X size={16} strokeWidth={1.5} />
                  </button>
                </div>
              ))}
              <button onClick={addRoomType}
                className="text-xs text-ink-500 hover:text-ink-700 inline-flex items-center gap-1 mt-2">
                <Plus size={12} strokeWidth={1.5} />Adicionar tipo de quarto
              </button>
              <div className="pt-3 border-t border-bone-200 text-sm text-ink-700">
                Total: <span className="font-medium">{totalRooms} quartos</span> em {roomTypes.length} tipos
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <p className="text-xs text-ink-500 italic">
                Tarifário inicial. Você poderá adicionar tarifas não-reembolsáveis, corporativas, sazonais etc depois em /manager/rates.
              </p>
              <Field label="Nome do plano de tarifa">
                <input type="text" value={ratePlanName} onChange={e => setRatePlanName(e.target.value)}
                  placeholder="Best Available Rate"
                  className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </Field>
              <div className="bg-bone-50 rounded-lg p-3 text-xs text-ink-500">
                <Sparkles size={12} strokeWidth={1.5} className="inline mr-1" />
                Diária default por categoria já configurada na etapa anterior.
                Você pode sobrescrever por dia/canal em /manager/yield.
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <ul className="space-y-3 text-sm">
                <li className="flex items-baseline gap-3">
                  <span className="text-[11px] uppercase tracking-wider text-ink-400 w-32">Hotel</span>
                  <span className="font-medium text-ink-700">{name}</span>
                </li>
                <li className="flex items-baseline gap-3">
                  <span className="text-[11px] uppercase tracking-wider text-ink-400 w-32">Localização</span>
                  <span className="text-ink-700">{city || '—'}{state ? `, ${state}` : ''} · {descriptor}</span>
                </li>
                <li className="flex items-baseline gap-3">
                  <span className="text-[11px] uppercase tracking-wider text-ink-400 w-32">Quartos</span>
                  <span className="text-ink-700">
                    {totalRooms} no total · {roomTypes.map(rt => `${rt.qty}× ${rt.name}`).join(' · ')}
                  </span>
                </li>
                <li className="flex items-baseline gap-3">
                  <span className="text-[11px] uppercase tracking-wider text-ink-400 w-32">Tarifário</span>
                  <span className="text-ink-700">{ratePlanName}</span>
                </li>
                <li className="flex items-baseline gap-3">
                  <span className="text-[11px] uppercase tracking-wider text-ink-400 w-32">Você</span>
                  <span className="text-ink-700">vira <strong>owner</strong> deste hotel</span>
                </li>
              </ul>
              <div className="pt-4 border-t border-bone-200 text-xs text-ink-500 italic">
                Após criar você será redirecionado pro dashboard do novo hotel. Pode trocar entre hotéis pelo property switcher.
              </div>
            </>
          )}
        </div>

        {/* Nav */}
        <div className="flex items-center justify-between">
          <button onClick={() => step > 1 ? setStep((step - 1) as any) : router.back()}
            className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 inline-flex items-center gap-1.5">
            <ChevronLeft size={14} strokeWidth={1.5} />
            {step === 1 ? 'Cancelar' : 'Voltar'}
          </button>
          {step < 4 ? (
            <button onClick={() => setStep((step + 1) as any)} disabled={!canAdvance()}
              className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5 disabled:opacity-50">
              Próximo<ChevronRight size={14} strokeWidth={1.5} />
            </button>
          ) : (
            <button onClick={submit} disabled={busy}
              className="px-4 py-2 text-sm bg-sage-500 hover:bg-sage-600 text-white rounded-full inline-flex items-center gap-1.5 disabled:opacity-50">
              <CheckCircle2 size={14} strokeWidth={1.5} />
              {busy ? 'Criando…' : 'Criar hotel'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">{label}</label>
      {children}
    </div>
  )
}
