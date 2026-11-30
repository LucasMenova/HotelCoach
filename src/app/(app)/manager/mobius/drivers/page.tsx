'use client'

/**
 * Möbius Drivers — cadastro + KYC.
 *
 * Sprint 34. Brandbook v2.0.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft, Plus, X, CheckCircle2, XCircle, AlertCircle, Star,
  Phone, Mail, FileText, Clock, Car,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import MobiusLogo from '@/components/brand/MobiusLogo'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Driver = {
  id: string; full_name: string; doc_cpf: string;
  cnh_number: string; cnh_category: string; cnh_expires: string;
  phone: string; email: string | null; bio: string | null;
  kyc_status: string; kyc_approved_at: string | null; kyc_rejection_reason: string | null;
  status: string; rating: number; total_rides: number;
  commission_pct: number | null;
  vehicle: { id: string; plate: string; model: string; brand: string; category: string } | null;
  is_hotel_owned: boolean;
  created_at: string;
}

const KYC_FILTERS = [
  { id: 'all',       label: 'Todos' },
  { id: 'pending',   label: 'Pendentes' },
  { id: 'reviewing', label: 'Em análise' },
  { id: 'approved',  label: 'Aprovados' },
  { id: 'rejected',  label: 'Rejeitados' },
  { id: 'suspended', label: 'Suspensos' },
] as const

function kycLabel(s: string) {
  return s === 'pending' ? 'Pendente KYC' : s === 'reviewing' ? 'Em análise' :
         s === 'approved' ? 'Aprovado' : s === 'rejected' ? 'Rejeitado' :
         s === 'suspended' ? 'Suspenso' : s
}
function statusLabel(s: string) {
  return s === 'available' ? 'Online' : s === 'busy' ? 'Em corrida' :
         s === 'on_break' ? 'Pausa' : 'Offline'
}

export default function MobiusDriversPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [filter, setFilter] = useState<string>('all')
  const [showForm, setShowForm] = useState(false)
  const [showVehicleForm, setShowVehicleForm] = useState<string | null>(null)
  const [selected, setSelected] = useState<Driver | null>(null)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const { data, error } = await supabase.rpc('mob_list_drivers', {
      p_kyc_status: filter === 'all' ? null : filter,
    })
    if (!error) setDrivers(((data as { ok: boolean; drivers: Driver[] })?.drivers) ?? [])
    setLoading(false)
  }, [authLoading, currentUser, filter])

  usePageBootstrap(load, setLoading)

  async function decideKyc(driverId: string, decision: string, reason?: string) {
    const { data, error } = await supabase.rpc('mob_kyc_decision', {
      p_driver_id: driverId, p_decision: decision, p_reason: reason || null,
    })
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success(decision === 'approved' ? 'Motorista aprovado' :
                  decision === 'rejected' ? 'Motorista rejeitado' :
                  decision === 'suspended' ? 'Motorista suspenso' : 'Status atualizado')
    setSelected(null); load()
  }

  return (
    <div className="mob-canvas">
      <Header title="Motoristas" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/mobius"
          className="inline-flex items-center gap-1.5 text-xs text-mob-marfim-muted hover:text-mob-marfim">
          <ArrowLeft size={12} strokeWidth={1.5} />
          <MobiusLogo variant="wordmark" theme="petroleo" size={14} />
        </Link>

        <div className="flex items-end justify-between flex-wrap gap-3 pb-4 border-b border-mob-soot">
          <div>
            <div className="mob-kicker mb-2">FROTA · MOTORISTAS PARCEIROS</div>
            <h1 className="font-display text-mob-marfim text-3xl">
              Os <span className="italic text-mob-ember">conduzem</span>.
            </h1>
            <p className="text-sm text-mob-marfim-muted mt-2">
              {drivers.length} motorista{drivers.length === 1 ? '' : 's'} no filtro selecionado · KYC controlado pelo Möbius
            </p>
          </div>
          <button onClick={() => setShowForm(true)} className="mob-btn-primary text-sm inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Cadastrar motorista
          </button>
        </div>

        {/* Filtros */}
        <div className="flex gap-1 p-1 bg-mob-soot/60 rounded-full text-xs w-max">
          {KYC_FILTERS.map(f => (
            <button key={f.id} onClick={() => setFilter(f.id)}
              className={cn('px-3 py-1.5 rounded-full transition-colors',
                filter === f.id
                  ? 'bg-mob-marfim text-mob-petroleo'
                  : 'text-mob-marfim-muted hover:text-mob-marfim')}>
              {f.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-10 text-center mob-kicker">Carregando…</div>
        ) : drivers.length === 0 ? (
          <div className="mob-card p-10 text-center">
            <p className="mob-kicker text-mob-marfim-soft">Nenhum motorista neste filtro.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {drivers.map(d => (
              <button key={d.id} onClick={() => setSelected(d)}
                className="mob-card p-5 text-left hover:bg-mob-soot/30 transition-colors">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-mob-soot flex items-center justify-center">
                      <span className="font-display text-xl text-mob-marfim">
                        {d.full_name.split(' ').map(n => n[0]).slice(0, 2).join('')}
                      </span>
                    </div>
                    <div>
                      <div className="text-mob-marfim font-medium">{d.full_name}</div>
                      <div className="text-[10px] mob-mono text-mob-marfim-soft uppercase tracking-wider">
                        CNH {d.cnh_category} · {d.cnh_number.slice(-4)}
                      </div>
                    </div>
                  </div>
                  <KycBadge status={d.kyc_status} />
                </div>

                {d.vehicle && (
                  <div className="flex items-center gap-2 text-xs text-mob-marfim-muted py-2 border-t border-mob-soot">
                    <Car size={12} strokeWidth={1.5} />
                    <span>{d.vehicle.brand} {d.vehicle.model}</span>
                    <span className="mob-mono text-[10px]">{d.vehicle.plate}</span>
                    {d.is_hotel_owned && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-mob-ember/20 text-mob-ember mob-mono uppercase tracking-wider">
                        casa
                      </span>
                    )}
                  </div>
                )}

                {d.kyc_status === 'approved' && (
                  <div className="flex items-center justify-between pt-2 border-t border-mob-soot">
                    <div className="text-xs flex items-center gap-3 text-mob-marfim-muted">
                      <span className="inline-flex items-center gap-1">
                        <Star size={11} strokeWidth={1.5} fill="currentColor" className="text-mob-ember" />
                        <span className="mob-mono">{Number(d.rating).toFixed(2)}</span>
                      </span>
                      <span className="mob-mono">{d.total_rides} corridas</span>
                    </div>
                    <span className={cn('text-[10px] mob-mono uppercase tracking-wider',
                      d.status === 'available' ? 'text-mob-ember' :
                      d.status === 'busy' ? 'text-mob-marfim' : 'text-mob-marfim-soft')}>
                      {statusLabel(d.status)}
                    </span>
                  </div>
                )}
                {d.kyc_status === 'rejected' && d.kyc_rejection_reason && (
                  <div className="text-[11px] text-mob-ember italic pt-2 border-t border-mob-soot">
                    {d.kyc_rejection_reason}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {showForm && (
        <NewDriverModal onClose={() => setShowForm(false)}
          onSuccess={(driverId) => { setShowForm(false); setShowVehicleForm(driverId); load() }} />
      )}
      {showVehicleForm && (
        <NewVehicleModal driverId={showVehicleForm}
          onClose={() => { setShowVehicleForm(null); load() }}
          onSuccess={() => { setShowVehicleForm(null); load() }} />
      )}
      {selected && (
        <DriverModal driver={selected} onClose={() => setSelected(null)}
          onDecide={decideKyc} />
      )}
    </div>
  )
}

function KycBadge({ status }: { status: string }) {
  const cls = status === 'approved' ? 'border-mob-ember/50 text-mob-ember' :
              status === 'rejected' ? 'border-red-400/50 text-red-300' :
              status === 'reviewing' ? 'border-mob-marfim/30 text-mob-marfim' :
              status === 'suspended' ? 'border-red-400/30 text-red-200' :
              'border-mob-marfim-soft/40 text-mob-marfim-soft'
  return (
    <span className={cn('text-[9px] mob-mono uppercase tracking-wider px-2 py-0.5 rounded-full border',
      cls)}>
      {kycLabel(status)}
    </span>
  )
}

function NewDriverModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: (id: string) => void }) {
  const [form, setForm] = useState({
    full_name: '', doc_cpf: '', cnh_number: '', cnh_category: 'D',
    cnh_expires: '', phone: '', email: '', bio: '',
  })
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!form.full_name.trim() || !form.doc_cpf.trim() || !form.cnh_number.trim() || !form.phone.trim()) {
      toast.error('Nome, CPF, CNH e telefone obrigatórios'); return
    }
    if (!form.cnh_expires) { toast.error('Validade da CNH obrigatória'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('mob_create_driver', {
      p_full_name: form.full_name.trim(),
      p_doc_cpf: form.doc_cpf.replace(/\D/g, ''),
      p_cnh_number: form.cnh_number.trim(),
      p_cnh_category: form.cnh_category,
      p_cnh_expires: form.cnh_expires,
      p_phone: form.phone.trim(),
      p_email: form.email.trim() || null,
      p_bio: form.bio.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string; driver_id?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Motorista cadastrado · agora cadastre o veículo')
    onSuccess(r.driver_id!)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="mob-card p-6 max-w-xl w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-mob-soot">
          <div>
            <div className="mob-kicker text-mob-marfim-soft">CADASTRO · 01.MOTORISTA</div>
            <h3 className="font-display text-mob-marfim text-xl mt-1">Cadastrar motorista</h3>
          </div>
          <button onClick={onClose} className="text-mob-marfim-muted hover:text-mob-marfim"><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="space-y-3 text-sm">
          <Field label="Nome completo">
            <input type="text" value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })}
              className="mob-input" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="CPF">
              <input type="text" value={form.doc_cpf} onChange={e => setForm({ ...form, doc_cpf: e.target.value })}
                placeholder="000.000.000-00" className="mob-input" />
            </Field>
            <Field label="Telefone">
              <input type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}
                placeholder="+55 11 9..." className="mob-input" />
            </Field>
          </div>
          <Field label="Email">
            <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}
              className="mob-input" />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="CNH número">
              <input type="text" value={form.cnh_number} onChange={e => setForm({ ...form, cnh_number: e.target.value })}
                className="mob-input" />
            </Field>
            <Field label="Categoria">
              <select value={form.cnh_category} onChange={e => setForm({ ...form, cnh_category: e.target.value })}
                className="mob-input">
                <option value="B">B</option><option value="C">C</option>
                <option value="D">D (passageiros)</option><option value="E">E</option>
              </select>
            </Field>
            <Field label="Validade">
              <input type="date" value={form.cnh_expires} onChange={e => setForm({ ...form, cnh_expires: e.target.value })}
                className="mob-input" />
            </Field>
          </div>
          <Field label="Bio (opcional)">
            <textarea value={form.bio} onChange={e => setForm({ ...form, bio: e.target.value })}
              rows={2} placeholder="Anos de experiência, idiomas, especialidades..."
              className="mob-input" />
          </Field>
        </div>
        <div className="flex justify-end gap-2 mt-4 pt-4 border-t border-mob-soot">
          <button onClick={onClose} className="text-sm text-mob-marfim-muted hover:text-mob-marfim px-4 py-2">Cancelar</button>
          <button onClick={submit} disabled={busy} className="mob-btn-primary text-sm disabled:opacity-50">
            {busy ? 'Cadastrando…' : 'Cadastrar e seguir'}
          </button>
        </div>
        <p className="mt-3 text-[11px] text-mob-marfim-soft italic">
          Status inicial: pendente KYC. Aprove após validar antecedentes e documentação.
        </p>
      </div>
    </div>
  )
}

function NewVehicleModal({ driverId, onClose, onSuccess }: { driverId: string; onClose: () => void; onSuccess: () => void }) {
  const [form, setForm] = useState({
    plate: '', brand: '', model: '', year: new Date().getFullYear().toString(),
    color: '', category: 'standard', capacity: '4', is_hotel_owned: false,
  })
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!form.plate || !form.brand || !form.model) { toast.error('Placa, marca e modelo obrigatórios'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('mob_create_vehicle', {
      p_plate: form.plate.toUpperCase(),
      p_brand: form.brand, p_model: form.model,
      p_year: parseInt(form.year), p_category: form.category,
      p_capacity: parseInt(form.capacity),
      p_color: form.color || null, p_photo_url: null,
      p_driver_id: driverId, p_is_hotel_owned: form.is_hotel_owned,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Veículo cadastrado'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="mob-card p-6 max-w-md w-full" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-mob-soot">
          <div>
            <div className="mob-kicker text-mob-marfim-soft">CADASTRO · 02.VEÍCULO</div>
            <h3 className="font-display text-mob-marfim text-xl mt-1">Veículo do motorista</h3>
          </div>
          <button onClick={onClose} className="text-mob-marfim-muted hover:text-mob-marfim"><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="space-y-3 text-sm">
          <Field label="Placa">
            <input type="text" value={form.plate} onChange={e => setForm({ ...form, plate: e.target.value })}
              placeholder="ABC1D23" className="mob-input mob-mono" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Marca">
              <input type="text" value={form.brand} onChange={e => setForm({ ...form, brand: e.target.value })}
                placeholder="Mercedes-Benz" className="mob-input" />
            </Field>
            <Field label="Modelo">
              <input type="text" value={form.model} onChange={e => setForm({ ...form, model: e.target.value })}
                placeholder="E300" className="mob-input" />
            </Field>
            <Field label="Ano">
              <input type="number" value={form.year} onChange={e => setForm({ ...form, year: e.target.value })}
                className="mob-input" />
            </Field>
            <Field label="Cor">
              <input type="text" value={form.color} onChange={e => setForm({ ...form, color: e.target.value })}
                className="mob-input" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Categoria">
              <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}
                className="mob-input">
                <option value="standard">Standard</option>
                <option value="executive">Executivo</option>
                <option value="suv">SUV</option>
                <option value="van">Van</option>
                <option value="luxury">Luxo</option>
                <option value="armored">Blindado</option>
              </select>
            </Field>
            <Field label="Capacidade">
              <input type="number" min="1" value={form.capacity} onChange={e => setForm({ ...form, capacity: e.target.value })}
                className="mob-input" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-mob-marfim cursor-pointer">
            <input type="checkbox" checked={form.is_hotel_owned}
              onChange={e => setForm({ ...form, is_hotel_owned: e.target.checked })} />
            Veículo da casa (hotel é dono)
          </label>
        </div>
        <div className="flex justify-end gap-2 mt-4 pt-4 border-t border-mob-soot">
          <button onClick={onClose} className="text-sm text-mob-marfim-muted hover:text-mob-marfim px-4 py-2">Pular</button>
          <button onClick={submit} disabled={busy} className="mob-btn-primary text-sm disabled:opacity-50">
            {busy ? 'Salvando…' : 'Cadastrar veículo'}
          </button>
        </div>
      </div>
    </div>
  )
}

function DriverModal({
  driver: d, onClose, onDecide,
}: { driver: Driver; onClose: () => void; onDecide: (id: string, decision: string, reason?: string) => Promise<void> }) {
  const [showRejectReason, setShowRejectReason] = useState(false)
  const [reason, setReason] = useState('')
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="mob-card p-6 max-w-lg w-full" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4 pb-3 border-b border-mob-soot">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-full bg-mob-soot flex items-center justify-center">
              <span className="font-display text-2xl text-mob-marfim">
                {d.full_name.split(' ').map(n => n[0]).slice(0, 2).join('')}
              </span>
            </div>
            <div>
              <h3 className="font-display text-xl text-mob-marfim">{d.full_name}</h3>
              <KycBadge status={d.kyc_status} />
            </div>
          </div>
          <button onClick={onClose} className="text-mob-marfim-muted hover:text-mob-marfim"><X size={18} strokeWidth={1.5} /></button>
        </div>

        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <Info label="CPF" value={d.doc_cpf} mono />
            <Info label="CNH" value={`${d.cnh_category} · ${d.cnh_number}`} mono />
          </div>
          <Info label="Vence" value={new Date(d.cnh_expires).toLocaleDateString(getBcpLocaleNow())} mono />
          <div className="grid grid-cols-2 gap-3">
            <Info label="Telefone" value={d.phone} icon={<Phone size={11} strokeWidth={1.5} />} />
            <Info label="Email" value={d.email || '—'} icon={<Mail size={11} strokeWidth={1.5} />} />
          </div>
          {d.vehicle && (
            <div className="pt-3 border-t border-mob-soot">
              <div className="mob-kicker mb-1">VEÍCULO</div>
              <div className="text-mob-marfim">{d.vehicle.brand} {d.vehicle.model}</div>
              <div className="text-mob-marfim-soft text-xs mob-mono">{d.vehicle.plate} · {d.vehicle.category}</div>
            </div>
          )}
          {d.bio && (
            <div className="pt-3 border-t border-mob-soot">
              <div className="mob-kicker mb-1">BIO</div>
              <p className="text-mob-marfim text-sm italic">{d.bio}</p>
            </div>
          )}
          {d.kyc_status === 'approved' && (
            <div className="pt-3 border-t border-mob-soot grid grid-cols-3 gap-3 text-center">
              <div>
                <div className="mob-kicker mb-1">RATING</div>
                <div className="font-display text-xl text-mob-ember mob-mono">{Number(d.rating).toFixed(2)}</div>
              </div>
              <div>
                <div className="mob-kicker mb-1">CORRIDAS</div>
                <div className="font-display text-xl text-mob-marfim mob-mono">{d.total_rides}</div>
              </div>
              <div>
                <div className="mob-kicker mb-1">COMISSÃO</div>
                <div className="font-display text-xl text-mob-marfim mob-mono">{d.commission_pct ? `${d.commission_pct}%` : 'default'}</div>
              </div>
            </div>
          )}
        </div>

        {/* KYC actions */}
        {(d.kyc_status === 'pending' || d.kyc_status === 'reviewing') && (
          <div className="mt-4 pt-4 border-t border-mob-soot space-y-3">
            <div className="mob-kicker text-mob-marfim-soft">DECISÃO KYC</div>
            {!showRejectReason ? (
              <div className="flex gap-2">
                <button onClick={() => onDecide(d.id, 'approved')}
                  className="flex-1 mob-btn-primary text-sm inline-flex items-center justify-center gap-1.5">
                  <CheckCircle2 size={14} strokeWidth={1.5} />Aprovar
                </button>
                <button onClick={() => onDecide(d.id, 'reviewing')}
                  className="mob-btn-secondary text-sm inline-flex items-center gap-1.5">
                  <Clock size={14} strokeWidth={1.5} />Em análise
                </button>
                <button onClick={() => setShowRejectReason(true)}
                  className="mob-btn-secondary text-sm inline-flex items-center gap-1.5">
                  <XCircle size={14} strokeWidth={1.5} />Rejeitar
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2}
                  placeholder="Motivo (antecedentes, documentação, etc)" className="mob-input text-sm" />
                <div className="flex gap-2 justify-end">
                  <button onClick={() => setShowRejectReason(false)} className="text-sm text-mob-marfim-muted px-3 py-2">Voltar</button>
                  <button onClick={() => onDecide(d.id, 'rejected', reason)}
                    disabled={!reason.trim()}
                    className="mob-btn-primary text-sm disabled:opacity-50">
                    Confirmar rejeição
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {d.kyc_status === 'approved' && (
          <div className="mt-4 pt-4 border-t border-mob-soot">
            <button onClick={() => onDecide(d.id, 'suspended', 'suspenso pelo manager')}
              className="text-sm text-red-300 hover:text-red-200 inline-flex items-center gap-1.5">
              <AlertCircle size={14} strokeWidth={1.5} />Suspender motorista
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block mob-kicker text-mob-marfim-soft mb-1">{label}</label>
      {children}
    </div>
  )
}
function Info({ label, value, mono, icon }: { label: string; value: string; mono?: boolean; icon?: React.ReactNode }) {
  return (
    <div>
      <div className="mob-kicker mb-0.5">{label}</div>
      <div className={cn('text-mob-marfim flex items-center gap-1.5', mono && 'mob-mono text-xs')}>
        {icon}{value}
      </div>
    </div>
  )
}
