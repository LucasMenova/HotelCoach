'use client'

/**
 * Mobius Drive · passeios signature (pacotes de tour).
 *
 * Sprint 34 · Design System v3 (palco petróleo do módulo).
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, X, Sparkles, Clock, Users, MapPin, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { DriveShell, DriveEmpty, DriveSkeleton, MOB_MODAL_SCRIM, MOB_MODAL_PANEL } from '../_components/DriveShell'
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
    <div className="page-enter">
      <Header title={tt('mobius.tours', 'Passeios')} />
      <DriveShell
        kicker="Mobius Drive · passeios signature"
        title={tt('mobius.tours', 'Passeios')}
        subtitle="Roteiros prontos, preço fechado, oferecidos no check-in."
        actions={
          <button onClick={() => setShowForm(true)} className="mob-btn-primary !font-sans text-sm inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Novo passeio
          </button>
        }
      >
        {loading ? (
          <DriveSkeleton kpis={0} rows={3} />
        ) : packages.length === 0 ? (
          <DriveEmpty title="Nenhum passeio cadastrado." meta="crie o primeiro roteiro signature" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {packages.map(p => (
              <button key={p.id} onClick={() => setSelected(p)}
                className="mob-card p-5 text-left tap-press transition-[background-color,border-color] duration-mh-base ease-mh hover:!bg-mob-soot/80 hover:!border-mob-marfim/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mob-ember/50">
                <div className="flex items-start gap-3 mb-3">
                  <div className="w-12 h-12 rounded-full border border-mob-marfim/10 bg-mob-marfim/[0.05] flex items-center justify-center shrink-0">
                    <Sparkles size={18} strokeWidth={1.5} className="text-mob-ember" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-display text-mob-marfim text-lg leading-tight">{p.name}</h3>
                    {p.description && (
                      <p className="text-xs text-mob-marfim-muted mt-1 line-clamp-2">{p.description}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[17px] font-medium text-mob-marfim mob-mono whitespace-nowrap">{fmtBRL(Number(p.price))}</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-wrap text-[11px] text-mob-marfim-muted mob-mono uppercase tracking-wider pt-3 border-t border-mob-marfim/10">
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
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {p.highlights.slice(0, 4).map((h, i) => (
                      <span key={i} className="text-[10px] px-2 py-0.5 rounded-full border border-mob-marfim/10 text-mob-marfim-soft mob-mono uppercase tracking-wider">
                        {h}
                      </span>
                    ))}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </DriveShell>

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
    <div className={MOB_MODAL_SCRIM} onClick={onClose}>
      <div className={cn(MOB_MODAL_PANEL, 'max-w-2xl')} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-start justify-between mb-4 pb-3 border-b border-mob-marfim/10">
          <div className="flex-1">
            <div className="mob-kicker text-mob-marfim-soft">Passeio signature</div>
            <h3 className="font-display text-mob-marfim text-[28px] leading-tight mt-1">{pkg.name}</h3>
            {pkg.description && (
              <p className="text-sm text-mob-marfim-muted mt-2">{pkg.description}</p>
            )}
          </div>
          <button onClick={onClose} aria-label="Fechar" className="ml-3 p-2 rounded-full text-mob-marfim-muted hover:text-mob-marfim hover:bg-mob-marfim/[0.06] transition-colors duration-mh-fast ease-mh"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="grid grid-cols-3 gap-4 pb-4 border-b border-mob-marfim/10 text-center">
          <div>
            <div className="mob-kicker mb-1">Duração</div>
            <div className="text-xl text-mob-marfim mob-mono">{pkg.duration_hours}h</div>
          </div>
          <div>
            <div className="mob-kicker mb-1">Categoria</div>
            <div className="font-display text-xl text-mob-marfim">{categoryLabel(pkg.required_category)}</div>
          </div>
          <div>
            <div className="mob-kicker mb-1">Preço</div>
            <div className="text-xl mob-mono"><span className="text-mob-ember">{fmtBRL(Number(pkg.price))}</span></div>
          </div>
        </div>

        {pkg.itinerary && pkg.itinerary.length > 0 && (
          <div className="py-4 border-b border-mob-marfim/10">
            <div className="mob-kicker mb-3">Roteiro · {pkg.itinerary.length} paradas</div>
            <div className="relative space-y-3">
              <div aria-hidden className="absolute left-[13px] top-3 bottom-3 w-px bg-gradient-to-b from-mob-ember/50 via-mob-marfim/15 to-transparent" />
              {pkg.itinerary.map((stop, i) => (
                <div key={i} className="flex gap-3">
                  <div className="relative w-7 h-7 rounded-full border border-mob-marfim/15 bg-mob-petroleo text-mob-marfim flex items-center justify-center shrink-0 text-[11px] mob-mono">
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
            <div className="mob-kicker mb-2">Destaques</div>
            <div className="flex flex-wrap gap-2">
              {pkg.highlights.map((h, i) => (
                <span key={i} className="text-[11px] px-3 py-1 rounded-full border border-mob-marfim/15 bg-mob-marfim/[0.04] text-mob-marfim mob-mono uppercase tracking-wider">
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
    <div className={MOB_MODAL_SCRIM} onClick={onClose}>
      <div className={cn(MOB_MODAL_PANEL, 'max-w-2xl')} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-mob-marfim/10">
          <div>
            <div className="mob-kicker text-mob-marfim-soft">Criar · passeio signature</div>
            <h3 className="font-display text-mob-marfim text-[24px] leading-tight mt-1">Novo passeio</h3>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="p-2 rounded-full text-mob-marfim-muted hover:text-mob-marfim hover:bg-mob-marfim/[0.06] transition-colors duration-mh-fast ease-mh"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Nome</label>
            <input type="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              placeholder="Ex: Vale dos Vinhedos · Day tour"
              className="mob-input" />
          </div>
          <div>
            <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Descrição</label>
            <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
              rows={2}
              placeholder="3 vinícolas · almoço harmonizado · sunset"
              className="mob-input" />
          </div>
          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Duração (h)</label>
              <input type="number" step="0.5" min="0.5" value={form.duration_hours}
                onChange={e => setForm({ ...form, duration_hours: e.target.value })}
                className="mob-input mob-mono" />
            </div>
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Preço</label>
              <input type="number" step="10" min="0" value={form.price}
                onChange={e => setForm({ ...form, price: e.target.value })}
                className="mob-input mob-mono" />
            </div>
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Categoria</label>
              <select value={form.required_category} onChange={e => setForm({ ...form, required_category: e.target.value })}
                className="mob-input">
                {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Max pax</label>
              <input type="number" min="1" value={form.max_pax}
                onChange={e => setForm({ ...form, max_pax: e.target.value })}
                className="mob-input mob-mono" />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="mob-kicker text-mob-marfim-soft">Roteiro</label>
              <button onClick={addStop} className="text-xs text-mob-marfim inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-mob-marfim/15 hover:bg-mob-marfim/[0.06] transition-colors duration-mh-fast ease-mh">
                <Plus size={11} strokeWidth={1.5} />Parada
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
                  <button onClick={() => removeStop(i)} aria-label="Remover parada"
                    className="text-mob-marfim-soft hover:text-status-alert-border col-span-1 flex items-center justify-center rounded-full hover:bg-alert-soft/10 transition-colors duration-mh-fast ease-mh">
                    <Trash2 size={14} strokeWidth={1.5} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block mob-kicker text-mob-marfim-soft mb-1.5">Destaques (separados por vírgula)</label>
            <input type="text" value={highlights} onChange={e => setHighlights(e.target.value)}
              placeholder="3 vinícolas, sunset, motorista bilíngue"
              className="mob-input" />
          </div>
        </div>

        <div className="flex justify-end gap-2 mt-4 pt-4 border-t border-mob-marfim/10">
          <button onClick={onClose} className="text-sm text-mob-marfim-muted hover:text-mob-marfim px-4 py-2 rounded-full hover:bg-mob-marfim/[0.05] transition-colors duration-mh-fast ease-mh">Cancelar</button>
          <button onClick={submit} disabled={busy} className="mob-btn-primary !font-sans text-sm disabled:opacity-50">
            {busy ? 'Salvando…' : 'Cadastrar passeio'}
          </button>
        </div>
      </div>
    </div>
  )
}
