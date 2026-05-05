'use client'

/**
 * Fornecedores. Refatorado: useData() mock → supabase.
 */
import { useCallback, useState } from 'react'
import { Plus, X, Star, Phone, Mail, Truck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'

import { getBcpLocaleNow } from '@/lib/utils'
type Supplier = {
  id: string; name: string; service_type: string | null;
  phone: string | null; email: string | null; rating: number;
  notes: string | null; total_spent: number; last_contact: string | null;
}

function fmtBRL(v: number) {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Fornecedores" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Fornecedores
            </h1>
            <p className="text-sm text-ink-400">{suppliers.length} {suppliers.length === 1 ? 'cadastrado' : 'cadastrados'}</p>
          </div>
          <button onClick={() => setShowForm(true)}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Novo fornecedor
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base text-ink-700">Novo fornecedor</h3>
              <button onClick={() => setShowForm(false)} className="text-ink-400 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <input type="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                placeholder="Nome · ex: Lavanderia Premium"
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <input type="text" value={form.service_type} onChange={e => setForm({ ...form, service_type: e.target.value })}
                placeholder="Tipo de serviço · ex: Lavanderia, Manutenção AC, Catering"
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                <input type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}
                  placeholder="Telefone"
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}
                  placeholder="Email"
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-500">Rating:</span>
                {[1, 2, 3, 4, 5].map(n => (
                  <button key={n} onClick={() => setForm({ ...form, rating: n })}>
                    <Star size={16} strokeWidth={1.5} className={n <= form.rating ? 'text-clay-400 fill-clay-400' : 'text-ink-300'} />
                  </button>
                ))}
              </div>
              <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}
                placeholder="Observações" rows={2}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="flex justify-end gap-2">
                <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Cancelar</button>
                <button onClick={handleCreate} disabled={busy}
                  className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50">
                  {busy ? 'Salvando…' : 'Adicionar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : suppliers.length === 0 ? (
          <div className="card-luxury p-10 text-center">
            <Truck size={32} strokeWidth={1.5} className="mx-auto mb-3 text-ink-300" />
            <p className="text-sm text-ink-400">Nenhum fornecedor cadastrado.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {suppliers.map(s => (
              <div key={s.id} className="card-luxury p-4">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <div className="font-medium text-ink-700">{s.name}</div>
                    {s.service_type && <div className="text-[11px] text-ink-500">{s.service_type}</div>}
                  </div>
                  <div className="flex items-center gap-0.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star key={i} size={11} strokeWidth={1.5}
                        className={i < s.rating ? 'text-clay-400 fill-clay-400' : 'text-ink-200'} />
                    ))}
                  </div>
                </div>
                <div className="space-y-1 text-xs text-ink-500">
                  {s.phone && (
                    <div className="flex items-center gap-1.5"><Phone size={11} strokeWidth={1.5} />{s.phone}</div>
                  )}
                  {s.email && (
                    <div className="flex items-center gap-1.5"><Mail size={11} strokeWidth={1.5} />{s.email}</div>
                  )}
                </div>
                {Number(s.total_spent) > 0 && (
                  <div className="mt-2 pt-2 border-t border-bone-200 text-xs">
                    <span className="text-ink-400">Total gasto: </span>
                    <span className="font-medium text-ink-700">{fmtBRL(Number(s.total_spent))}</span>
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
