'use client'

/**
 * Encomendas/recebimentos. Refatorado pra supabase.
 *
 * Visual (Design System v3): filtros em pílula de vidro, cards com
 * trilha de rastreio (pedido → transporte → recebido) e chips status-*.
 */
import { useCallback, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Plus, X, Package, Truck, CheckCircle2, CalendarClock, Building2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Delivery = {
  id: string; tracking_code: string | null; description: string;
  category: string | null; carrier: string | null; status: string;
  ordered_at: string; estimated_arrival: string | null; arrived_at: string | null;
  recipient_name: string | null; supplier: string | null; storage_location: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  ordered: 'Pedido feito', shipped: 'Em transporte', in_transit: 'A caminho',
  delivered: 'Entregue', received: 'Recebido', returned: 'Devolvido',
}

const CHIP = 'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const STATUS_TONE: Record<string, string> = {
  ordered:    'bg-bone-100 text-ink-500 border-bone-200',
  shipped:    'bg-clay-50 text-clay-600 border-clay-200',
  in_transit: 'bg-clay-50 text-clay-600 border-clay-200',
  delivered:  'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  received:   'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  returned:   'bg-status-alert-soft text-status-alert-text border-status-alert-border',
}

const TRACK_STEPS = ['Pedido', 'Transporte', 'Recebido'] as const

function trackStage(status: string): number {
  if (status === 'delivered' || status === 'received') return 2
  if (status === 'shipped' || status === 'in_transit') return 1
  return 0
}

export default function DeliveriesPage() {
  const { currentProperty } = useProperty()
  const { tt } = useTheme()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [deliveries, setDeliveries] = useState<Delivery[]>([])
  const [filter, setFilter] = useState<'pending' | 'all' | 'received'>('pending')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    description: '', tracking_code: '', carrier: '', supplier: '',
    estimated_arrival: '', recipient_name: '',
  })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase.from('deliveries')
        .select('*').eq('property_id', propertyId).order('ordered_at', { ascending: false })
      setDeliveries((data ?? []) as Delivery[])
    } finally { setLoading(false) }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function handleCreate() {
    if (!form.description.trim()) { toast.error('Descrição obrigatória'); return }
    setBusy(true)
    const id = `del-${Date.now()}`
    const { error } = await supabase.from('deliveries').insert({
      id, property_id: propertyId, description: form.description.trim(),
      tracking_code: form.tracking_code.trim() || null,
      carrier: form.carrier.trim() || null, supplier: form.supplier.trim() || null,
      estimated_arrival: form.estimated_arrival || null,
      recipient_name: form.recipient_name.trim() || null,
      status: 'ordered',
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Encomenda registrada')
    setForm({ description: '', tracking_code: '', carrier: '', supplier: '', estimated_arrival: '', recipient_name: '' })
    setShowForm(false); load()
  }

  async function markReceived(id: string) {
    const { error } = await supabase.from('deliveries')
      .update({ status: 'received', arrived_at: new Date().toISOString() }).eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Marcado como recebido'); load()
  }

  const filtered = deliveries.filter(d => {
    if (filter === 'pending') return !['delivered', 'received', 'returned'].includes(d.status)
    if (filter === 'received') return ['delivered', 'received'].includes(d.status)
    return true
  })

  const pendingCount = deliveries.filter(d => !['delivered', 'received', 'returned'].includes(d.status)).length
  const receivedCount = deliveries.filter(d => ['delivered', 'received'].includes(d.status)).length
  const todayYmd = new Date().toISOString().slice(0, 10)

  const filters = [
    { id: 'pending' as const,  label: 'Pendentes', count: pendingCount },
    { id: 'received' as const, label: 'Recebidas', count: receivedCount },
    { id: 'all' as const,      label: 'Todas',     count: deliveries.length },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.deliveries', 'Encomendas')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Suprimentos · Recebimento</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              Encomendas
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {deliveries.length} {deliveries.length === 1 ? 'encomenda' : 'encomendas'} · {pendingCount} a caminho
            </p>
          </div>
          {!showForm && (
            <button onClick={() => setShowForm(true)} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />Nova encomenda
            </button>
          )}
        </Reveal>

        {/* Filtros */}
        <div role="tablist" aria-label="Filtrar encomendas"
          className="glass-subtle rounded-full p-1 inline-flex items-center gap-0.5 max-w-full overflow-x-auto">
          {filters.map(f => {
            const active = filter === f.id
            return (
              <button
                key={f.id}
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                  'transition-colors duration-mh-fast ease-mh tap-press',
                  active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="deliveries-filter-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full mh-nav-pill"
                    transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                  />
                )}
                <span className="relative">{f.label}</span>
                <span className={cn(
                  'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                  active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                )}>{f.count}</span>
              </button>
            )
          })}
        </div>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 animate-scale-in">
            <div className="flex items-start justify-between mb-5 gap-3">
              <div>
                <p className="kicker mb-1">Recebimento</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">Nova encomenda</h3>
              </div>
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <label className="block">
                <span className="cc-label">Descrição</span>
                <input type="text" placeholder="Toalhas brancas · 50 un" autoFocus
                  value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
                  className="input" />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="cc-label">Rastreio</span>
                  <input type="text" placeholder="BR123456789BR" value={form.tracking_code}
                    onChange={e => setForm({ ...form, tracking_code: e.target.value })}
                    className="input font-mono" />
                </label>
                <label className="block">
                  <span className="cc-label">Transportadora</span>
                  <input type="text" placeholder="Correios" value={form.carrier}
                    onChange={e => setForm({ ...form, carrier: e.target.value })}
                    className="input" />
                </label>
                <label className="block">
                  <span className="cc-label">Fornecedor</span>
                  <input type="text" placeholder="Buddemeyer" value={form.supplier}
                    onChange={e => setForm({ ...form, supplier: e.target.value })}
                    className="input" />
                </label>
                <label className="block">
                  <span className="cc-label">Previsão</span>
                  <input type="date" value={form.estimated_arrival}
                    onChange={e => setForm({ ...form, estimated_arrival: e.target.value })}
                    className="input font-mono" />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowForm(false)} className="cc-btn-ghost">Cancelar</button>
                <button onClick={handleCreate} disabled={busy} className="cc-btn-primary">
                  {busy ? 'Salvando…' : 'Registrar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading && deliveries.length === 0 ? (
          <div className="space-y-2.5" aria-busy="true">
            {[0, 1, 2].map(i => (
              <div key={i} className="h-[104px] rounded-[20px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Package size={28} strokeWidth={1.5} />}
              title={filter === 'pending' ? 'Nada a caminho.' : 'Nenhuma encomenda aqui.'}
              meta={`${deliveries.length} no histórico`}
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map(d => {
              const stage = trackStage(d.status)
              const done = ['delivered', 'received', 'returned'].includes(d.status)
              const late = !done && !!d.estimated_arrival && d.estimated_arrival.slice(0, 10) < todayYmd
              return (
                <div key={d.id} className="card-luxury p-4 md:p-5">
                  <div className="flex items-start gap-4 flex-wrap sm:flex-nowrap">
                    <div className={cn(
                      'w-10 h-10 rounded-full flex items-center justify-center shrink-0 border',
                      stage === 2 ? 'bg-sage-50 border-sage-200 text-sage-600' : 'bg-bone-100 border-bone-200 text-ink-400',
                    )}>
                      {stage === 2 ? <CheckCircle2 size={18} strokeWidth={1.5} /> : <Truck size={18} strokeWidth={1.5} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-ink-700">{d.description}</span>
                        <span className={cn(CHIP, STATUS_TONE[d.status] ?? STATUS_TONE.ordered)}>
                          {STATUS_LABELS[d.status] || d.status}
                        </span>
                        {late && (
                          <span className={cn(CHIP, 'bg-status-alert-soft text-status-alert-text border-status-alert-border')}>
                            Atrasada
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-ink-400 flex items-center gap-3 mt-1.5 flex-wrap">
                        {d.tracking_code && <span className="font-mono tracking-wide text-ink-500">{d.tracking_code}</span>}
                        {d.carrier && (
                          <span className="inline-flex items-center gap-1"><Truck size={12} strokeWidth={1.5} />{d.carrier}</span>
                        )}
                        {d.supplier && (
                          <span className="inline-flex items-center gap-1"><Building2 size={12} strokeWidth={1.5} />{d.supplier}</span>
                        )}
                        {d.estimated_arrival && (
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <CalendarClock size={12} strokeWidth={1.5} />
                            {new Date(d.estimated_arrival).toLocaleDateString(getBcpLocaleNow())}
                          </span>
                        )}
                      </div>

                      {/* Trilha de rastreio */}
                      {d.status !== 'returned' && (
                        <div className="mt-3.5 flex items-center gap-2 max-w-md" aria-label={`Etapa ${stage + 1} de 3`}>
                          {TRACK_STEPS.map((label, i) => (
                            <div key={label} className="flex-1 min-w-0">
                              <div className="h-1 w-full overflow-hidden rounded-full bg-bone-200">
                                <motion.div
                                  className={cn('h-full rounded-full', stage === 2 ? 'bg-sage-500' : 'bg-clay-400')}
                                  initial={lite ? false : { width: 0 }}
                                  animate={{ width: i <= stage ? '100%' : '0%' }}
                                  transition={{ duration: lite ? 0 : 0.5, delay: lite ? 0 : i * 0.12, ease: [0.2, 0.8, 0.2, 1] }}
                                />
                              </div>
                              <p className={cn('mono-label !text-[9.5px] mt-1 truncate', i <= stage ? '!text-mh-ink-secondary' : '')}>{label}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    {!done && (
                      <button onClick={() => markReceived(d.id)} className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs shrink-0 self-center">
                        <CheckCircle2 size={13} strokeWidth={1.5} />Recebi
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
