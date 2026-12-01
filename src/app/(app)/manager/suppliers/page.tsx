'use client'

/**
 * Fornecedores. Refatorado: useData() mock → supabase.
 *
 * Visual (Design System v3): KPIs com CountUp, formulário em vidro forte,
 * cards de vidro com avaliação em estrelas ember.
 */
import { useCallback, useState } from 'react'
import { Plus, X, Star, Phone, Mail, Truck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Supplier = {
  id: string; name: string; service_type: string | null;
  phone: string | null; email: string | null; rating: number;
  notes: string | null; total_spent: number; last_contact: string | null;
}

function fmtBRL(v: number) {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function fmtRating(n: number) {
  return n.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

export default function SuppliersPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', service_type: '', phone: '', email: '', rating: 5, notes: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase.from('suppliers')
        .select('*').eq('property_id', propertyId).order('name')
      setSuppliers((data ?? []) as Supplier[])
    } finally { setLoading(false) }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function handleCreate() {
    if (!form.name.trim()) { toast.error('Nome obrigatório'); return }
    setBusy(true)
    const id = `sup-${Date.now()}`
    const { error } = await supabase.from('suppliers').insert({
      id, property_id: propertyId, name: form.name.trim(),
      service_type: form.service_type.trim() || null,
      phone: form.phone.trim() || null, email: form.email.trim() || null,
      rating: form.rating, notes: form.notes.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Fornecedor adicionado')
    setForm({ name: '', service_type: '', phone: '', email: '', rating: 5, notes: '' })
    setShowForm(false); load()
  }

  const totalSpent = suppliers.reduce((s, x) => s + Number(x.total_spent || 0), 0)
  const rated = suppliers.filter(s => Number(s.rating) > 0)
  const avgRating = rated.length > 0 ? rated.reduce((s, x) => s + Number(x.rating), 0) / rated.length : 0

  return (
    <div className="page-enter min-h-screen">
      <Header title="Fornecedores" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Suprimentos · Parceiros</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              Fornecedores
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">{suppliers.length} {suppliers.length === 1 ? 'cadastrado' : 'cadastrados'}</p>
          </div>
          {!showForm && (
            <button onClick={() => setShowForm(true)} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />Novo fornecedor
            </button>
          )}
        </Reveal>

        {/* KPIs */}
        {suppliers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="card-luxury p-4">
              <span className="kicker">Parceiros</span>
              <CountUp value={suppliers.length} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
            </div>
            <div className="card-luxury p-4">
              <span className="kicker">Total contratado</span>
              <CountUp value={totalSpent} format={fmtBRL} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
            </div>
            <div className="card-luxury p-4">
              <span className="kicker">Avaliação média</span>
              <div className="mt-3 flex items-baseline gap-2">
                <CountUp
                  value={avgRating}
                  format={fmtRating}
                  className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums"
                />
                <Star size={16} strokeWidth={1.5} className="text-clay-400 fill-clay-400" />
              </div>
            </div>
          </div>
        )}

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 animate-scale-in">
            <div className="flex items-start justify-between mb-5 gap-3">
              <div>
                <p className="kicker mb-1">Parceiros</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">Novo fornecedor</h3>
              </div>
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <label className="block">
                <span className="cc-label">Nome</span>
                <input type="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                  placeholder="Lavanderia Premium" autoFocus
                  className="input" />
              </label>
              <label className="block">
                <span className="cc-label">Tipo de serviço</span>
                <input type="text" value={form.service_type} onChange={e => setForm({ ...form, service_type: e.target.value })}
                  placeholder="Lavanderia, manutenção de AC, catering"
                  className="input" />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="cc-label">Telefone</span>
                  <input type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}
                    placeholder="(11) 99999-0000"
                    className="input font-mono" />
                </label>
                <label className="block">
                  <span className="cc-label">Email</span>
                  <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}
                    placeholder="contato@fornecedor.com.br"
                    className="input" />
                </label>
              </div>
              <div>
                <span className="cc-label">Avaliação</span>
                <div className="flex items-center gap-1" role="radiogroup" aria-label="Avaliação">
                  {[1, 2, 3, 4, 5].map(n => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={form.rating === n}
                      aria-label={`${n} de 5`}
                      onClick={() => setForm({ ...form, rating: n })}
                      className="p-1 rounded-full transition-transform duration-mh-fast ease-mh-spring hover:scale-110 active:scale-95"
                    >
                      <Star size={18} strokeWidth={1.5}
                        className={cn('transition-colors duration-mh-fast ease-mh', n <= form.rating ? 'text-clay-400 fill-clay-400' : 'text-ink-200')} />
                    </button>
                  ))}
                  <span className="mono-label ml-2 tabular-nums">{form.rating} de 5</span>
                </div>
              </div>
              <label className="block">
                <span className="cc-label">Observações</span>
                <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}
                  placeholder="Prazo médio, condições de pagamento" rows={2}
                  className="input resize-none" />
              </label>
              <div className="flex justify-end gap-2">
                <button onClick={() => setShowForm(false)} className="cc-btn-ghost">Cancelar</button>
                <button onClick={handleCreate} disabled={busy} className="cc-btn-primary">
                  {busy ? 'Salvando…' : 'Adicionar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading && suppliers.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map(i => (
              <div key={i} className="h-[148px] rounded-[20px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : suppliers.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Truck size={28} strokeWidth={1.5} />}
              title="Nenhum fornecedor cadastrado."
              description="Cadastre lavanderia, manutenção e insumos para atribuir chamados."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {suppliers.map(s => (
              <div key={s.id} className="card-luxury hover-lift p-5 flex flex-col">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full flex items-center justify-center font-display text-[17px] text-sage-700 bg-sage-50 border border-sage-200 flex-shrink-0">
                    {s.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-ink-700 truncate">{s.name}</div>
                    {s.service_type && <div className="text-[12px] text-ink-400 truncate">{s.service_type}</div>}
                  </div>
                  <div className="flex items-center gap-0.5 flex-shrink-0 mt-1" aria-label={`${s.rating} de 5`}>
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star key={i} size={11} strokeWidth={1.5}
                        className={i < s.rating ? 'text-clay-400 fill-clay-400' : 'text-ink-200'} />
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5 text-[12px] text-ink-500 mt-4">
                  {s.phone && (
                    <a href={`tel:${s.phone.replace(/\s/g, '')}`} className="flex items-center gap-2 font-mono tabular-nums hover:text-mh-brand transition-colors duration-mh-fast ease-mh">
                      <Phone size={12} strokeWidth={1.5} className="text-ink-300" />{s.phone}
                    </a>
                  )}
                  {s.email && (
                    <a href={`mailto:${s.email}`} className="flex items-center gap-2 truncate hover:text-mh-brand transition-colors duration-mh-fast ease-mh">
                      <Mail size={12} strokeWidth={1.5} className="text-ink-300 flex-shrink-0" /><span className="truncate">{s.email}</span>
                    </a>
                  )}
                </div>
                {Number(s.total_spent) > 0 && (
                  <div className="mt-auto pt-4">
                    <div className="pt-3 border-t border-bone-200 flex items-center justify-between text-xs">
                      <span className="mono-label !text-[10px]">Total gasto</span>
                      <span className="font-mono tabular-nums text-ink-700">{fmtBRL(Number(s.total_spent))}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
