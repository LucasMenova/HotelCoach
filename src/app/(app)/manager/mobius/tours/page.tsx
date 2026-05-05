'use client'

/**
 * Möbius Tour Packages — passeios signature.
 *
 * Sprint 34. Brandbook v2.0.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Plus, X, Sparkles, Clock, Users, MapPin, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import MobiusLogo from '@/components/brand/MobiusLogo'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type ItineraryStop = { stop: string; duration_min: number; description: string }

type TourPackage = {
  id: string; name: string; description: string | null;
  duration_hours: number; price: number;
  required_category: string; max_pax: number;
  itinerary: ItineraryStop[]; highlights: string[]; photo_url: string | null;
}

const CATEGORIES = [
  { id: 'standard', label: 'Standard' },
  { id: 'executive', label: 'Executivo' },
  { id: 'suv', label: 'SUV' },
  { id: 'van', label: 'Van' },
  { id: 'luxury', label: 'Luxo' },
  { id: 'armored', label: 'Blindado' },
]

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function categoryLabel(c: string) {
  return CATEGORIES.find(x => x.id === c)?.label || c
}

export default function MobiusToursPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [packages, setPackages] = useState<TourPackage[]>([])
  const [showForm, setShowForm] = useState(false)
  const [selected, setSelected] = useState<TourPackage | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const { data, error } = await supabase.rpc('mob_list_tour_packages')
    if (!error) setPackages(((data as { ok: boolean; packages: TourPackage[] })?.packages) ?? [])
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  return (
    <div className="mob-canvas">
      <Header title={tt('mobius.tours', 'Passeios')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/mobius"
          className="inline-flex items-center gap-1.5 text-xs text-mob-marfim-muted hover:text-mob-marfim">
          <ArrowLeft size={12} strokeWidth={1.5} />
          <MobiusLogo variant="wordmark" theme="petroleo" size={14} />
        </Link>

        <div className="flex items-end justify-between flex-wrap gap-3 pb-4 border-b border-mob-soot">
          <div>
            <div className="mob-kicker mb-2">CATÁLOGO · PASSEIOS SIGNATURE</div>
            <h1 className="font-display text-mob-marfim text-3xl">
              Onde houver <span className="italic text-mob-ember">deslocamento</span>.
            </h1>
            <p className="text-sm text-mob-marfim-muted mt-2">
              Roteiros pré-definidos · concierge oferece no check-in · preço fechado.
            </p>
          </div>
          <button onClick={() => setShowForm(true)} className="mob-btn-primary text-sm inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Novo passeio
          </button>
        </div>

        {loading ? (
          <div className="py-10 text-center mob-kicker">Carregando…</div>
        ) : packages.length === 0 ? (
          <div className="mob-card p-10 text-center mob-kicker">Nenhum passeio cadastrado.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {packages.map(p => (
              <button key={p.id} onClick={() => setSelected(p)}
                className="mob-card p-5 text-left hover:bg-mob-soot/30 transition-colors">
                <div className="flex items-start gap-3 mb-3">
                  <div className="w-12 h-12 rounded-full bg-mob-ember/20 flex items-center justify-center shrink-0">
                    <Sparkles size={18} strokeWidth={1.5} className="text-mob-ember" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-display text-mob-marfim text-lg leading-tight">{p.name}</h3>
                    {p.description && (
                      <p className="text-xs text-mob-marfim-muted mt-1 line-clamp-2">{p.description}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-display text-2xl text-mob-marfim mob-mono">{fmtBRL(Number(p.price))}</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-mob-marfim-muted mob-mono uppercase tracking-wider pt-3 border-t border-mob-soot">
                  <span className="inline-flex items-center gap-1">
                    <Clock size={11} strokeWidth={1.5} />{p.duration_hours}h
                  </span>
                  <span>{categoryLabel(p.required_category)}</span>
                  <span className="inline-flex items-center gap-1">
                    <Users size={11} strokeWidth={1.5} />até {p.max_pax} pax
                  </span>
                  <span>{p.itinerary?.length ?? 0} paradas</span>
                </div>
                {p.highlights && p.highlights.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {p.highlights.slice(0, 4).map((h, i) => (
                      <span key={i} className="text-[10px] text-mob-marfim-soft mob-mono uppercase tracking-wider">
                        · {h}
                      </span>
                    ))}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {showForm && (
        <NewTourModal onClose={() => setShowForm(false)}
          onSuccess={() => { setShowForm(false); load() }} />
      )}
      {selected && (
        <TourDetailModal pkg={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  )
}

function TourDetailModal({ pkg, onClose }: { pkg: TourPackage; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="mob-card p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4 pb-3 border-b border-mob-soot">
          <div className="flex-1">
            <div className="mob-kicker text-mob-marfim-soft">PASSEIO SIGNATURE</div>
            <h3 className="font-display text-mob-marfim text-2xl mt-1">{pkg.name}</h3>
            {pkg.description && (
              <p className="text-sm text-mob-marfim-muted mt-2">{pkg.description}</p>
            )}
          </div>
          <button onClick={onClose} className="text-mob-marfim-muted hover:text-mob-marfim ml-3"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="grid grid-cols-3 gap-4 pb-4 border-b border-mob-soot text-center">
          <div>
            <div className="mob-kicker mb-1">DURAÇÃO</div>
            <div className="font-display text-xl text-mob-marfim mob-mono">{pkg.duration_hours}h</div>
          </div>
          <div>
            <div className="mob-kicker mb-1">CATEGORIA</div>
            <div className="font-display text-xl text-mob-marfim">{categoryLabel(pkg.required_category)}</div>
          </div>
          <div>
            <div className="mob-kicker mb-1">PREÇO</div>
            <div className="font-display text-xl text-mob-ember mob-mono">{fmtBRL(Number(pkg.price))}</div>
          </div>
        </div>

        {pkg.itinerary && pkg.itinerary.length > 0 && (
          <div className="py-4 border-b border-mob-soot">
            <div className="mob-kicker mb-3">ROTEIRO · {pkg.itinerary.length} PARADAS</div>
            <div className="space-y-3">
              {pkg.itinerary.map((stop, i) => (
                <div key={i} className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-mob-ember/20 text-mob-ember flex items-center justify-center shrink-0 font-display text-sm mob-mono">
                    {(i + 1).toString().padStart(2, '0')}
                  </div>
                  <div className="flex-1 pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-mob-marfim font-medium">{stop.stop}</span>
                      {stop.duration_min > 0 && (
                        <span className="text-[10px] text-mob-marfim-soft mob-mono">{stop.duration_min}min</span>
                      )}
                    </div>
                    {stop.description && (
                      <p className="text-xs text-mob-marfim-muted italic mt-0.5">{stop.description}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {pkg.highlights && pkg.highlights.length > 0 && (
          <div className="py-4">
            <div className="mob-kicker mb-2">DESTAQUES</div>
            <div className="flex flex-wrap gap-2">
              {pkg.highlights.map((h, i) => (
                <span key={i} className="text-xs px-3 py-1 rounded-full border border-mob-marfim-soft/30 text-mob-marfim mob-mono uppercase tracking-wider">
                  {h}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function NewTourModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [form, setForm] = useState({
    name: '', description: '',
    duration_hours: '4', price: '500',
    required_category: 'executive', max_pax: '4',
  })
  const [itinerary, setItinerary] = useState<ItineraryStop[]>([
    { stop: '', duration_min: 0, description: '' },
  ])
  const [highlights, setHighlights] = useState('')
  const [busy, setBusy] = useState(false)

  function addStop() {
    setItinerary([...itinerary, { stop: '', duration_min: 60, description: '' }])
  }
  function updateStop(i: number, patch: Partial<ItineraryStop>) {
    const next = [...itinerary]
    next[i] = { ...next[i], ...patch }
    setItinerary(next)
  }
  function removeStop(i: number) {
    setItinerary(itinerary.filter((_, idx) => idx !== i))
  }

  async function submit() {
    if (!form.name.trim()) { toast.error('Nome obrigatório'); return }
    if (itinerary.some(s => !s.stop.trim())) { toast.error('Todas as paradas precisam de nome'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('mob_create_tour_package', {
      p_name: form.name.trim(),
      p_description: form.description.trim() || null,
      p_duration_hours: parseFloat(form.duration_hours) || 1,
      p_price: parseFloat(form.price) || 0,
      p_required_category: form.required_category,
      p_max_pax: parseInt(form.max_pax) || 4,
      p_itinerary: itinerary,
      p_highlights: highlights.split(',').map(h => h.trim()).filter(Boolean),
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Passeio cadastrado'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="mob-card p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-mob-soot">
          <div>
            <div className="mob-kicker text-mob-marfim-soft">CRIAR · PASSEIO SIGNATURE</div>
            <h3 className="font-display text-mob-marfim text-xl mt-1">Novo passeio</h3>
          </div>
          <button onClick={onClose} className="text-mob-marfim-muted hover:text-mob-marfim"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block mob-kicker text-mob-marfim-soft mb-1">Nome</label>
            <input type="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              placeholder="Ex: Vale dos Vinhedos · Day tour"
              className="mob-input" />
          </div>
          <div>
            <label className="block mob-kicker text-mob-marfim-soft mb-1">Descrição</label>
            <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
              rows={2}
              placeholder="3 vinícolas · almoço harmonizado · sunset"
              className="mob-input" />
          </div>
          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1">Duração (h)</label>
              <input type="number" step="0.5" min="0.5" value={form.duration_hours}
                onChange={e => setForm({ ...form, duration_hours: e.target.value })}
                className="mob-input mob-mono" />
            </div>
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1">Preço</label>
              <input type="number" step="10" min="0" value={form.price}
                onChange={e => setForm({ ...form, price: e.target.value })}
                className="mob-input mob-mono" />
            </div>
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1">Categoria</label>
              <select value={form.required_category} onChange={e => setForm({ ...form, required_category: e.target.value })}
                className="mob-input">
                {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1">Max pax</label>
              <input type="number" min="1" value={form.max_pax}
                onChange={e => setForm({ ...form, max_pax: e.target.value })}
                className="mob-input mob-mono" />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="mob-kicker text-mob-marfim-soft">Roteiro</label>
              <button onClick={addStop} className="text-xs text-mob-ember inline-flex items-center gap-1">
                <Plus size={11} strokeWidth={1.5} />parada
              </button>
            </div>
            <div className="space-y-2">
              {itinerary.map((s, i) => (
                <div key={i} className="grid grid-cols-12 gap-2">
                  <input type="text" value={s.stop} onChange={e => updateStop(i, { stop: e.target.value })}
                    placeholder={i === 0 ? 'Saída do hotel' : `Parada ${i + 1}`}
                    className="mob-input col-span-4" />
                  <input type="number" min="0" value={s.duration_min}
                    onChange={e => updateStop(i, { duration_min: parseInt(e.target.value) || 0 })}
                    placeholder="min" className="mob-input mob-mono col-span-2" />
                  <input type="text" value={s.description} onChange={e => updateStop(i, { description: e.target.value })}
                    placeholder="Descrição" className="mob-input col-span-5" />
                  <button onClick={() => removeStop(i)}
                    className="text-mob-marfim-soft hover:text-mob-ember col-span-1 flex items-center justify-center">
                    <Trash2 size={14} strokeWidth={1.5} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block mob-kicker text-mob-marfim-soft mb-1">Destaques (separados por vírgula)</label>
            <input type="text" value={highlights} onChange={e => setHighlights(e.target.value)}
              placeholder="3 vinícolas, sunset, motorista bilíngue"
              className="mob-input" />
          </div>
        </div>

        <div className="flex justify-end gap-2 mt-4 pt-4 border-t border-mob-soot">
          <button onClick={onClose} className="text-sm text-mob-marfim-muted hover:text-mob-marfim px-4 py-2">Cancelar</button>
          <button onClick={submit} disabled={busy} className="mob-btn-primary text-sm disabled:opacity-50">
            {busy ? 'Salvando…' : 'Cadastrar passeio'}
          </button>
        </div>
      </div>
    </div>
  )
}
