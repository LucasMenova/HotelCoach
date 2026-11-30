'use client'

/**
 * Operação de corridas do Mobius Drive: criar pedido, despachar para um
 * motorista, avançar (chegou / em curso), concluir (tarifa real, pedágio,
 * gorjeta — "conta do quarto" lança no folio aberto da reserva), cancelar
 * e lançar no folio uma corrida concluída que ficou de fora.
 *
 * RPCs: mob_ops_board · mob_ride_create · mob_ride_quote · mob_inhouse_guests
 *       mob_available_drivers · mob_ride_dispatch · mob_ride_advance
 *       mob_ride_complete · mob_ride_cancel · mob_ride_post_to_folio
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Car, Plus, Loader2, MapPin, Navigation, CheckCircle2, X, Receipt, UserCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { DriveEmpty } from './DriveShell'

type BoardRequest = {
  id: string; kind: string; status: string; guest_name: string; pickup_address: string | null
  dropoff_address: string | null; scheduled_at: string | null; vehicle_category: string; pax: number
  estimated_price: number; created_at: string; confirmation_code: string | null
}
type BoardActive = {
  id: string; request_id: string; status: 'driver_en_route' | 'arrived_at_pickup' | 'in_progress'
  driver_name: string; driver_phone: string; guest_name: string; pickup_address: string | null
  dropoff_address: string | null; estimated_price: number; reservation_id: string | null
  confirmation_code: string | null; estimated_distance_km: number | null; estimated_duration_min: number | null
}
type BoardCompleted = {
  id: string; total_amount: number; payment_method: string | null; ride_ended_at: string
  driver_name: string; guest_name: string; reservation_id: string | null; confirmation_code: string | null
  posted_to_folio: boolean
}
type Board = { requests: BoardRequest[]; active: BoardActive[]; completed: BoardCompleted[] }
type Driver = { id: string; full_name: string; status: string; rating: number; vehicle: string | null; vehicle_category: string | null }

const ERRORS: Record<string, string> = {
  driver_busy: 'Motorista já está em corrida.',
  driver_not_eligible: 'Motorista sem KYC aprovado ou CNH vencida.',
  request_not_open: 'Pedido não está mais na fila.',
  no_open_folio: 'Reserva sem folio aberto.',
  no_reservation_for_charge_to_room: 'Corrida sem reserva vinculada; escolha outra forma de pagamento.',
  address_required: 'Informe origem e destino.',
  guest_required: 'Informe o hóspede.',
  invalid_schedule: 'Horário agendado inválido.',
  ride_in_progress: 'Corrida em curso não pode ser cancelada.',
  already_posted: 'Corrida já lançada no folio.',
  already_paid: 'Corrida já paga por outro meio.',
}

const CATEGORY: Record<string, string> = {
  standard: 'Standard', executive: 'Executivo', suv: 'SUV', van: 'Van', luxury: 'Luxo', armored: 'Blindado',
}
const STATUS: Record<BoardActive['status'], string> = {
  driver_en_route: 'a caminho', arrived_at_pickup: 'no local', in_progress: 'em curso',
}
const PAY: Record<string, string> = {
  charge_to_room: 'Conta do quarto', pix: 'Pix', card_credit: 'Crédito', card_debit: 'Débito', cash: 'Dinheiro', voucher: 'Voucher',
}

function brl(n: number): string {
  return Number(n || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

export function RideOps({ propertyId, onChanged }: { propertyId: string; onChanged: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [board, setBoard] = useState<Board | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [dispatchFor, setDispatchFor] = useState<BoardRequest | null>(null)
  const [completeFor, setCompleteFor] = useState<BoardActive | null>(null)

  const loadBoard = useCallback(async () => {
    const { data, error } = await supabase.rpc('mob_ops_board', { p_property_id: propertyId })
    if (!error && data) setBoard(data as Board)
  }, [propertyId])

  useEffect(() => { void loadBoard() }, [loadBoard])

  const refresh = useCallback(async () => {
    await Promise.all([loadBoard(), onChanged()])
  }, [loadBoard, onChanged])

  async function call(key: string, fn: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, okMsg: string) {
    setBusy(key)
    try {
      const { data, error } = await fn()
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('mob.error', 'Não foi possível concluir. Tente de novo em um momento.')); return false }
      toast.success(okMsg)
      await refresh()
      return true
    } finally {
      setBusy(null)
    }
  }

  async function cancel(requestId: string, guest: string) {
    const ok = await confirm({
      title: tt('mob.cancelTitle', `Cancelar a corrida de ${guest.split(' ')[0]}?`),
      description: tt('mob.cancelDesc', 'O motorista volta para a fila de disponíveis.'),
      confirmLabel: tt('mob.cancel', 'Cancelar corrida'),
      cancelLabel: tt('common.back', 'Voltar'),
      variant: 'danger',
    })
    if (!ok) return
    await call(`cancel-${requestId}`, () => supabase.rpc('mob_ride_cancel', { p_request_id: requestId, p_reason: 'Cancelado pela recepção' }), tt('mob.cancelled', 'Corrida cancelada'))
  }

  const pendingPost = (board?.completed ?? []).filter(c => !c.posted_to_folio && c.reservation_id && (!c.payment_method || c.payment_method === 'charge_to_room'))

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="mob-kicker">{tt('mob.queue', 'Fila de solicitações')} · <span className="mob-mono">{board?.requests.length ?? 0}</span></div>
        <button type="button" className="mob-btn-primary" onClick={() => setShowNew(true)}>
          <Plus size={14} strokeWidth={1.5} />{tt('mob.newRide', 'Nova corrida')}
        </button>
      </div>

      {(board?.requests.length ?? 0) === 0 ? (
        <DriveEmpty title={tt('mob.noRequests', 'Nenhuma solicitação na fila.')} meta={tt('mob.fleetFree', 'a frota está livre')} />
      ) : (
        <div className="space-y-2">
          {board!.requests.map(r => (
            <div key={r.id} className="mob-card p-4 flex items-center justify-between gap-4 flex-wrap">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-mob-marfim font-medium">{r.guest_name}</span>
                  {r.confirmation_code && <span className="text-[10px] mob-mono text-mob-marfim-soft">{r.confirmation_code}</span>}
                  <span className="mob-kicker text-mob-marfim-soft !text-[10px]">{CATEGORY[r.vehicle_category] ?? r.vehicle_category} · {r.pax} pax</span>
                </div>
                <div className="text-xs text-mob-marfim-muted mt-1 flex items-center gap-1.5 flex-wrap">
                  <MapPin size={11} strokeWidth={1.5} />{r.pickup_address}{r.dropoff_address && <span className="text-mob-marfim-soft">→ {r.dropoff_address}</span>}
                </div>
                <div className="text-[10px] text-mob-marfim-soft mt-1 mob-mono uppercase tracking-wider">
                  {r.scheduled_at ? `${tt('mob.scheduledFor', 'agendado')} ${new Date(r.scheduled_at).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : tt('mob.now', 'agora')} · {tt('mob.estimate', 'estimativa')} {brl(r.estimated_price)}
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="mob-btn-secondary" onClick={() => cancel(r.id, r.guest_name)} disabled={busy === `cancel-${r.id}`}>
                  <X size={13} strokeWidth={1.5} />{tt('mob.cancelShort', 'Cancelar')}
                </button>
                <button type="button" className="mob-btn-primary" onClick={() => setDispatchFor(r)}>
                  <UserCheck size={13} strokeWidth={1.5} />{tt('mob.dispatch', 'Despachar')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {(board?.active.length ?? 0) > 0 && (
        <div>
          <div className="mob-kicker mb-3">{tt('mob.active', 'Corridas em curso')} · <span className="mob-mono">{board!.active.length}</span></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {board!.active.map(a => (
              <div key={a.id} className="mob-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-mob-marfim font-medium">{a.guest_name}</p>
                    <p className="text-xs text-mob-marfim-muted">{a.driver_name} · {STATUS[a.status]}</p>
                    <p className="text-xs text-mob-marfim-soft mt-1 truncate">{a.pickup_address} → {a.dropoff_address ?? tt('mob.atDisposal', 'à disposição')}</p>
                  </div>
                  <span className="mob-mono text-xs text-mob-marfim">{brl(a.estimated_price)}</span>
                </div>
                <div className="flex gap-2 flex-wrap">
                  {a.status === 'driver_en_route' && (
                    <button type="button" className="mob-btn-secondary" disabled={busy === a.id}
                      onClick={() => call(a.id, () => supabase.rpc('mob_ride_advance', { p_ride_id: a.id, p_status: 'arrived_at_pickup' }), tt('mob.arrived', 'Motorista no local'))}>
                      <MapPin size={13} strokeWidth={1.5} />{tt('mob.markArrived', 'Chegou')}
                    </button>
                  )}
                  {a.status !== 'in_progress' && (
                    <button type="button" className="mob-btn-secondary" disabled={busy === a.id}
                      onClick={() => call(a.id, () => supabase.rpc('mob_ride_advance', { p_ride_id: a.id, p_status: 'in_progress' }), tt('mob.started', 'Corrida iniciada'))}>
                      <Navigation size={13} strokeWidth={1.5} />{tt('mob.start', 'Iniciar')}
                    </button>
                  )}
                  <button type="button" className="mob-btn-primary" onClick={() => setCompleteFor(a)}>
                    <CheckCircle2 size={13} strokeWidth={1.5} />{tt('mob.complete', 'Concluir')}
                  </button>
                  {a.status !== 'in_progress' && (
                    <button type="button" className="mob-btn-secondary" onClick={() => cancel(a.request_id, a.guest_name)}>
                      <X size={13} strokeWidth={1.5} />{tt('mob.cancelShort', 'Cancelar')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {pendingPost.length > 0 && (
        <div>
          <div className="mob-kicker mb-3">{tt('mob.notPosted', 'Concluídas fora do folio')} · <span className="mob-mono">{pendingPost.length}</span></div>
          <div className="mob-card divide-y divide-mob-marfim/10">
            {pendingPost.map(c => (
              <div key={c.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                <span className="text-mob-marfim min-w-0 truncate">
                  {c.guest_name} · {c.confirmation_code ? <Link href={`/manager/reservations/${c.reservation_id}`} className="underline">{c.confirmation_code}</Link> : null}
                  <span className="text-mob-marfim-soft"> · {PAY[c.payment_method ?? ''] ?? c.payment_method}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="mob-mono text-mob-marfim">{brl(c.total_amount)}</span>
                  <button type="button" className="mob-btn-secondary" disabled={busy === c.id}
                    onClick={() => call(c.id, () => supabase.rpc('mob_ride_post_to_folio', { p_ride_id: c.id }), tt('mob.posted', 'Lançado no folio'))}>
                    <Receipt size={13} strokeWidth={1.5} />{tt('mob.postFolio', 'Lançar no folio')}
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {showNew && <NewRideModal propertyId={propertyId} onClose={() => setShowNew(false)} onCreated={async () => { setShowNew(false); await refresh() }} />}
      {dispatchFor && <DispatchModal propertyId={propertyId} request={dispatchFor} onClose={() => setDispatchFor(null)} onDone={async () => { setDispatchFor(null); await refresh() }} />}
      {completeFor && <CompleteModal ride={completeFor} onClose={() => setCompleteFor(null)} onDone={async () => { setCompleteFor(null); await refresh() }} />}
      <ConfirmHost />
    </div>
  )
}

function NewRideModal({ propertyId, onClose, onCreated }: { propertyId: string; onClose: () => void; onCreated: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [q, setQ] = useState('')
  const [guests, setGuests] = useState<Array<{ reservation_id: string; confirmation_code: string; guest_name: string; room_number: string | null; status: string }>>([])
  const [form, setForm] = useState({
    reservation_id: '', guest_name: '', guest_phone: '', kind: 'on_demand', vehicle_category: 'standard',
    pickup_address: 'Hotel · recepção', dropoff_address: '', scheduled_at: '', pax: '1', distance_km: '10', duration_min: '20', special_requests: '',
  })
  const [quote, setQuote] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('mob_inhouse_guests', { p_property_id: propertyId, p_query: q || null })
      if (alive) setGuests(((data as { reservations?: typeof guests } | null)?.reservations) ?? [])
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [propertyId, q])

  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('mob_ride_quote', {
        p_property_id: propertyId, p_category: form.vehicle_category,
        p_distance_km: parseFloat(form.distance_km) || 0, p_duration_min: parseInt(form.duration_min) || 0,
      })
      if (alive) setQuote(Number((data as { total?: number } | null)?.total ?? 0))
    }, 300)
    return () => { alive = false; clearTimeout(t) }
  }, [propertyId, form.vehicle_category, form.distance_km, form.duration_min])

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [k]: e.target.value }))

  async function save() {
    setBusy(true)
    try {
      const payload = { ...form, scheduled_at: form.kind === 'scheduled' && form.scheduled_at ? new Date(form.scheduled_at).toISOString() : '' }
      const { data, error } = await supabase.rpc('mob_ride_create', { p_property_id: propertyId, p_ride: payload })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('mob.error', 'Não foi possível concluir. Tente de novo em um momento.')); return }
      toast.success(tt('mob.created', 'Corrida na fila'))
      await onCreated()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={tt('mob.newRide', 'Nova corrida')} size="md"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[12px] text-ink-500">{quote != null ? `${tt('mob.estimate', 'estimativa')} ${brl(quote)}` : ''}</span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" onClick={save} disabled={busy || (!form.reservation_id && !form.guest_name.trim())} className="cc-btn-primary">
              {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Car size={14} strokeWidth={1.5} />}{tt('mob.queueIt', 'Colocar na fila')}
            </button>
          </div>
        </div>
      }>
      <div className="grid grid-cols-2 gap-3">
        <label className="block col-span-2"><span className="cc-label">{tt('mob.guestSearch', 'Hóspede em casa (opcional)')}</span>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tt('mob.searchPlaceholder', 'Nome ou código da reserva')} className="input" />
          {guests.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {guests.slice(0, 6).map(g => (
                <button key={g.reservation_id} type="button"
                  onClick={() => setForm(f => ({ ...f, reservation_id: f.reservation_id === g.reservation_id ? '' : g.reservation_id, guest_name: g.guest_name }))}
                  className={cn('rounded-full border px-2.5 py-1 text-[12px]', form.reservation_id === g.reservation_id ? 'border-sage-400 bg-sage-50 text-sage-700' : 'border-cc-border text-ink-500')}>
                  {g.guest_name}{g.room_number ? ` · ${g.room_number}` : ''}
                </button>
              ))}
            </div>
          )}
        </label>
        <label className="block"><span className="cc-label">{tt('mob.guestName', 'Nome')}</span>
          <input value={form.guest_name} onChange={set('guest_name')} className="input" /></label>
        <label className="block"><span className="cc-label">{tt('mob.phone', 'Telefone')}</span>
          <input value={form.guest_phone} onChange={set('guest_phone')} className="input" /></label>
        <label className="block"><span className="cc-label">{tt('mob.kind', 'Tipo')}</span>
          <select value={form.kind} onChange={set('kind')} className="input">
            <option value="on_demand">{tt('mob.kindNow', 'Agora')}</option>
            <option value="scheduled">{tt('mob.kindScheduled', 'Agendada')}</option>
            <option value="transfer">{tt('mob.kindTransfer', 'Transfer')}</option>
            <option value="hourly">{tt('mob.kindHourly', 'À disposição')}</option>
          </select></label>
        <label className="block"><span className="cc-label">{tt('mob.category', 'Categoria')}</span>
          <select value={form.vehicle_category} onChange={set('vehicle_category')} className="input">
            {Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>
        {form.kind === 'scheduled' && (
          <label className="block col-span-2"><span className="cc-label">{tt('mob.when', 'Quando')}</span>
            <input type="datetime-local" value={form.scheduled_at} onChange={set('scheduled_at')} className="input font-mono" /></label>
        )}
        <label className="block col-span-2"><span className="cc-label">{tt('mob.pickup', 'Origem')}</span>
          <input value={form.pickup_address} onChange={set('pickup_address')} className="input" /></label>
        {form.kind !== 'hourly' && (
          <label className="block col-span-2"><span className="cc-label">{tt('mob.dropoff', 'Destino')}</span>
            <input value={form.dropoff_address} onChange={set('dropoff_address')} className="input" /></label>
        )}
        <label className="block"><span className="cc-label">{tt('mob.km', 'Distância (km)')}</span>
          <input type="number" min={0} step="0.5" value={form.distance_km} onChange={set('distance_km')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('mob.minutes', 'Duração (min)')}</span>
          <input type="number" min={0} value={form.duration_min} onChange={set('duration_min')} className="input font-mono" /></label>
      </div>
    </Modal>
  )
}

function DispatchModal({ propertyId, request, onClose, onDone }: { propertyId: string; request: BoardRequest; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [drivers, setDrivers] = useState<Driver[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void supabase.rpc('mob_available_drivers', { p_property_id: propertyId, p_category: request.vehicle_category }).then(({ data }) => {
      if (alive) setDrivers(((data as { drivers?: Driver[] } | null)?.drivers) ?? [])
    })
    return () => { alive = false }
  }, [propertyId, request.vehicle_category])

  async function dispatch(d: Driver) {
    setBusy(d.id)
    try {
      const { data, error } = await supabase.rpc('mob_ride_dispatch', { p_request_id: request.id, p_driver_id: d.id })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('mob.error', 'Não foi possível concluir. Tente de novo em um momento.')); return }
      toast.success(`${tt('mob.dispatched', 'Despachado para')} ${d.full_name.split(' ')[0]}`)
      await onDone()
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`${tt('mob.dispatch', 'Despachar')} · ${request.guest_name}`} size="sm">
      {drivers === null ? (
        <div className="space-y-2" aria-busy="true">{[0, 1].map(i => <div key={i} className="h-12 rounded-[14px] skeleton-shimmer" />)}</div>
      ) : drivers.length === 0 ? (
        <p className="text-sm text-ink-500">{tt('mob.noDrivers', 'Nenhum motorista livre com KYC aprovado.')} <Link href="/manager/mobius/drivers" className="underline">{tt('mob.drivers', 'Motoristas')}</Link></p>
      ) : (
        <ul className="divide-y divide-cc-border rounded-[14px] border border-cc-border">
          {drivers.map(d => (
            <li key={d.id} className="px-3 py-2.5 flex items-center justify-between gap-2">
              <span className="min-w-0">
                <span className="block text-sm text-ink-700">{d.full_name} <span className="mono-label">· {Number(d.rating).toFixed(2)}</span></span>
                <span className="block mono-label truncate">{d.vehicle ?? tt('mob.noVehicle', 'sem veículo')} · {d.status === 'available' ? tt('mob.available', 'disponível') : d.status}</span>
              </span>
              <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" disabled={!!busy} onClick={() => dispatch(d)}>
                {busy === d.id ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <UserCheck size={13} strokeWidth={1.5} />}{tt('mob.assign', 'Atribuir')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

function CompleteModal({ ride, onClose, onDone }: { ride: BoardActive; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [form, setForm] = useState({
    distance_km: String(ride.estimated_distance_km ?? ''), duration_min: '', tolls_amount: '', tip_amount: '',
    payment_method: ride.reservation_id ? 'charge_to_room' : 'pix', reference: '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(f => ({ ...f, [k]: e.target.value }))

  async function save() {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('mob_ride_complete', { p_ride_id: ride.id, p_data: form })
      const r = data as { ok: boolean; error?: string; total?: number; folio_item_id?: string | null } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? ERRORS[error?.message ?? ''] ?? tt('mob.error', 'Não foi possível concluir. Tente de novo em um momento.')); return }
      toast.success(`${tt('mob.completed', 'Corrida concluída')} · ${brl(r.total ?? 0)}${r.folio_item_id ? ` · ${tt('mob.onFolio', 'no folio')}` : ''}`)
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`${tt('mob.complete', 'Concluir')} · ${ride.guest_name}`} size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy} className="cc-btn-primary">
            {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={14} strokeWidth={1.5} />}{tt('mob.complete', 'Concluir')}
          </button>
        </div>
      }>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="cc-label">{tt('mob.km', 'Distância (km)')}</span>
          <input type="number" min={0} step="0.1" value={form.distance_km} onChange={set('distance_km')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('mob.minutes', 'Duração (min)')}</span>
          <input type="number" min={0} value={form.duration_min} onChange={set('duration_min')} placeholder={tt('mob.auto', 'automático')} className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('mob.tolls', 'Pedágio')}</span>
          <input value={form.tolls_amount} onChange={set('tolls_amount')} inputMode="decimal" className="input font-mono" /></label>
        <label className="block"><span className="cc-label">{tt('mob.tip', 'Gorjeta')}</span>
          <input value={form.tip_amount} onChange={set('tip_amount')} inputMode="decimal" className="input font-mono" /></label>
        <label className="block col-span-2"><span className="cc-label">{tt('mob.payment', 'Pagamento')}</span>
          <select value={form.payment_method} onChange={set('payment_method')} className="input">
            {Object.entries(PAY).filter(([k]) => k !== 'charge_to_room' || ride.reservation_id).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>
        {form.payment_method !== 'charge_to_room' && (
          <label className="block col-span-2"><span className="cc-label">{tt('mob.reference', 'Referência (NSU, txid)')}</span>
            <input value={form.reference} onChange={set('reference')} className="input font-mono" /></label>
        )}
      </div>
    </Modal>
  )
}
