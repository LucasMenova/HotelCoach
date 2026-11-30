'use client'

/**
 * Mobius Drive — painel do módulo de mobilidade (concierge).
 *
 * Sprint 34 · Design System v3: palco petróleo (variação do módulo) com
 * vidro escuro, dentro do shell claro do Mobius Hotel.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  Users, Car, Wallet, Clock, MapPin, ChevronRight, Sparkles,
  Activity, AlertCircle, CheckCircle2, BedDouble, ArrowUpRight,
  TrendingUp, Star,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { motion } from 'framer-motion'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { DriveShell, DriveEmpty, DriveSkeleton } from './_components/DriveShell'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  drivers_total: number; drivers_approved: number;
  drivers_pending_kyc: number; drivers_online: number;
  pending_requests: number; active_rides: number;
  revenue_today: number; revenue_30d: number;
  rides_today: number; rides_30d: number; avg_rating: number;
  commission_30d: number; mobius_fee_30d: number; driver_pay_30d: number;
}

type Request = {
  id: string; kind: string; status: string;
  guest_name: string; guest_phone: string | null;
  pickup_address: string | null; dropoff_address: string | null;
  scheduled_at: string | null; duration_hours: number | null;
  vehicle_category: string; pax: number;
  special_requests: string | null;
  estimated_price: number;
  created_at: string; minutes_waiting: number;
  reservation_code: string | null; tour_name: string | null;
}

type Ride = {
  id: string; status: string;
  driver_assigned_at: string; ride_started_at: string | null; ride_ended_at: string | null;
  distance_km: number | null; duration_min: number | null;
  total_amount: number; driver_earnings: number; operator_commission: number; mobius_fee: number;
  payment_method: string | null;
  driver_name: string; guest_name: string; kind: string;
  pickup_address: string | null; dropoff_address: string | null;
  rating: number | null;
}

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function fmtBRLshort(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `R$ ${(v / 1_000).toFixed(1)}k`
  return fmtBRL(v)
}
function kindLabel(k: string) {
  return k === 'on_demand' ? 'Sob demanda' : k === 'scheduled' ? 'Agendada' :
         k === 'transfer' ? 'Transfer' : k === 'hourly' ? 'À disposição' :
         k === 'tour' ? 'Passeio' : k
}
function categoryLabel(c: string) {
  return c === 'standard' ? 'Standard' : c === 'executive' ? 'Executivo' :
         c === 'suv' ? 'SUV' : c === 'van' ? 'Van' : c === 'luxury' ? 'Luxo' :
         c === 'armored' ? 'Blindado' : c
}
function rideStatusLabel(s: string) {
  return s === 'driver_en_route' ? 'A caminho' : s === 'arrived_at_pickup' ? 'No local' :
         s === 'in_progress' ? 'Em curso' : s === 'completed' ? 'Concluída' :
         s === 'cancelled' ? 'Cancelada' : s
}

export default function MobiusHubPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()
  const { mode: fxMode } = useFx()
  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [requests, setRequests] = useState<Request[]>([])
  const [activeRides, setActiveRides] = useState<Ride[]>([])
  const [recentRides, setRecentRides] = useState<Ride[]>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const [d, r, ar, rr] = await Promise.all([
      supabase.rpc('mob_manager_dashboard'),
      supabase.rpc('mob_list_pending_requests'),
      supabase.rpc('mob_list_rides', { p_status: 'driver_en_route', p_limit: 10 }),
      supabase.rpc('mob_list_rides', { p_status: 'completed', p_limit: 10 }),
    ])
    if (!d.error) setDashboard(d.data as Dashboard)
    if (!r.error) setRequests(((r.data as { ok: boolean; requests: Request[] })?.requests) ?? [])
    if (!ar.error) {
      const all = ((ar.data as { ok: boolean; rides: Ride[] })?.rides) ?? []
      setActiveRides(all)
      // também busca in_progress + arrived
      const [a2, a3] = await Promise.all([
        supabase.rpc('mob_list_rides', { p_status: 'in_progress', p_limit: 10 }),
        supabase.rpc('mob_list_rides', { p_status: 'arrived_at_pickup', p_limit: 10 }),
      ])
      const more1 = ((a2.data as { ok: boolean; rides: Ride[] })?.rides) ?? []
      const more2 = ((a3.data as { ok: boolean; rides: Ride[] })?.rides) ?? []
      setActiveRides([...all, ...more1, ...more2])
    }
    if (!rr.error) setRecentRides(((rr.data as { ok: boolean; rides: Ride[] })?.rides) ?? [])
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const split = dashboard ? (() => {
    const hotel = Number(dashboard.commission_30d) || 0
    const drivers = Number(dashboard.driver_pay_30d) || 0
    const fee = Number(dashboard.mobius_fee_30d) || 0
    const sum = hotel + drivers + fee
    return sum > 0 ? { hotel: hotel / sum, drivers: drivers / sum, fee: fee / sum } : null
  })() : null

  return (
    <div className="page-enter">
      <Header title={tt('nav.mobius', 'Mobius Drive')} />
      <DriveShell
        kicker="Mobius Hotel · mobilidade"
        subtitle="Transfers, motoristas e passeios numa só fita."
      >
        {loading ? (
          <DriveSkeleton rows={3} />
        ) : !dashboard ? (
          <DriveEmpty title="Sem dados do Drive." meta="Tente de novo em um momento." />
        ) : (
          <>
            {/* KPIs principais */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <KPI kicker="Frota viva" value={Number(dashboard.drivers_online) || 0}
                suffix={<span className="text-mob-marfim-soft text-[20px]">/{dashboard.drivers_approved}</span>}
                hint="online · aprovados" tone="default" />
              <KPI kicker="Em curso" value={Number(dashboard.active_rides) || 0}
                hint={`${dashboard.pending_requests} na fila`}
                tone={dashboard.pending_requests > 0 ? 'ember' : 'default'} />
              <KPI kicker="Receita 30d" value={Number(dashboard.revenue_30d) || 0} format={fmtBRLshort}
                hint={`${dashboard.rides_30d} corridas`} tone="default" />
              <KPI kicker="Avaliação" value={Number(dashboard.avg_rating) || 0} format={(n) => n.toFixed(2)}
                hint="média · histórico" tone="default"
                suffix={<Star size={16} strokeWidth={1.5} fill="currentColor" className="text-mob-ember inline ml-1.5 -mt-1" />} />
            </div>

            {/* Splits financeiros 30d */}
            <div className="mob-card p-6 md:p-7">
              <div className="flex items-baseline justify-between gap-3 flex-wrap mb-5">
                <div className="mob-kicker">Fluxo financeiro · 30 dias</div>
                {Number(dashboard.mobius_fee_30d) > 0 && (
                  <div className="text-xs text-mob-marfim-muted">
                    Fee Mobius <span className="text-mob-ember mob-mono">{fmtBRL(Number(dashboard.mobius_fee_30d))}</span>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div>
                  <div className="text-mob-marfim-muted text-xs mb-1.5">Total bruto</div>
                  <CountUp value={Number(dashboard.revenue_30d) || 0} format={fmtBRL}
                    className="block font-display text-[30px] leading-none text-mob-marfim tabular-nums" />
                </div>
                <div>
                  <div className="text-mob-marfim-muted text-xs mb-1.5 inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-sage-300" />Comissão hotel
                  </div>
                  <CountUp value={Number(dashboard.commission_30d) || 0} format={fmtBRL}
                    className="block font-display text-[30px] leading-none text-mob-marfim tabular-nums" />
                </div>
                <div>
                  <div className="text-mob-marfim-muted text-xs mb-1.5 inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-mob-marfim/40" />Repasse motoristas
                  </div>
                  <CountUp value={Number(dashboard.driver_pay_30d) || 0} format={fmtBRL}
                    className="block font-display text-[30px] leading-none text-mob-marfim tabular-nums" />
                </div>
              </div>
              {split && (
                <div className="mt-6 flex h-2 w-full overflow-hidden rounded-full bg-mob-marfim/[0.06]" aria-hidden>
                  <motion.div className="h-full bg-sage-300" initial={fxMode === 'lite' ? false : { width: 0 }}
                    animate={{ width: `${split.hotel * 100}%` }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1], delay: 0.2 }} />
                  <motion.div className="h-full bg-mob-marfim/40" initial={fxMode === 'lite' ? false : { width: 0 }}
                    animate={{ width: `${split.drivers * 100}%` }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1], delay: 0.3 }} />
                  <motion.div className="h-full bg-mob-ember" initial={fxMode === 'lite' ? false : { width: 0 }}
                    animate={{ width: `${split.fee * 100}%` }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1], delay: 0.4 }} />
                </div>
              )}
            </div>

            {/* Solicitações pendentes */}
            <Reveal delay={0.08}>
              <div className="flex items-center justify-between mb-3">
                <div className="mob-kicker">Fila de solicitações · <span className="mob-mono">{requests.length}</span></div>
                {requests.some(r => r.minutes_waiting > 5) && (
                  <span className="text-xs text-mob-ember inline-flex items-center gap-1.5">
                    <Activity size={12} strokeWidth={1.5} />espera acima de 5 min
                  </span>
                )}
              </div>
              {requests.length === 0 ? (
                <DriveEmpty title="Nenhuma solicitação na fila." meta="a frota está livre" />
              ) : (
                <div className="space-y-2">
                  {requests.map(r => <RequestCard key={r.id} request={r} />)}
                </div>
              )}
            </Reveal>

            {/* Corridas ativas */}
            {activeRides.length > 0 && (
              <Reveal delay={0.12}>
                <div className="mob-kicker mb-3">Corridas em curso · <span className="mob-mono">{activeRides.length}</span></div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeRides.map(r => <ActiveRideCard key={r.id} ride={r} />)}
                </div>
              </Reveal>
            )}

            {/* Recentes */}
            {recentRides.length > 0 && (
              <Reveal delay={0.16}>
                <div className="mob-kicker mb-3">Corridas recentes</div>
                <div className="mob-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-mob-marfim/10">
                          <th className="text-left px-4 py-2.5 mob-kicker text-mob-marfim-soft font-normal">Hóspede</th>
                          <th className="text-left px-3 py-2.5 mob-kicker text-mob-marfim-soft font-normal">Motorista</th>
                          <th className="text-left px-3 py-2.5 mob-kicker text-mob-marfim-soft font-normal hidden md:table-cell">Tipo</th>
                          <th className="text-center px-3 py-2.5 mob-kicker text-mob-marfim-soft font-normal">Nota</th>
                          <th className="text-right px-3 py-2.5 mob-kicker text-mob-marfim-soft font-normal">Total</th>
                          <th className="text-right px-3 py-2.5 mob-kicker text-mob-marfim-soft font-normal hidden sm:table-cell">Motorista</th>
                          <th className="text-right px-4 py-2.5 mob-kicker text-mob-marfim-soft font-normal">Hotel</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recentRides.map(r => (
                          <tr key={r.id} className="border-b border-mob-marfim/[0.06] last:border-0 transition-colors duration-mh-fast ease-mh hover:!bg-mob-marfim/[0.04]">
                            <td className="px-4 py-3 text-mob-marfim">{r.guest_name}</td>
                            <td className="px-3 py-3 text-mob-marfim-muted">{r.driver_name}</td>
                            <td className="px-3 py-3 text-mob-marfim-muted text-xs hidden md:table-cell">{kindLabel(r.kind)}</td>
                            <td className="px-3 py-3 text-center">
                              {r.rating ? (
                                <span className="inline-flex items-center gap-1 text-mob-ember">
                                  <Star size={11} strokeWidth={1.5} fill="currentColor" />
                                  <span className="mob-mono text-xs">{r.rating}</span>
                                </span>
                              ) : <span className="text-mob-marfim-soft text-xs">—</span>}
                            </td>
                            <td className="px-3 py-3 text-right text-mob-marfim mob-mono whitespace-nowrap">{fmtBRL(Number(r.total_amount))}</td>
                            <td className="px-3 py-3 text-right text-mob-marfim-muted mob-mono whitespace-nowrap hidden sm:table-cell">{fmtBRL(Number(r.driver_earnings))}</td>
                            <td className="px-4 py-3 text-right text-sage-300 mob-mono whitespace-nowrap">{fmtBRL(Number(r.operator_commission))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </Reveal>
            )}

            {/* Rodapé */}
            <div className="pt-6 border-t border-mob-marfim/10 text-center">
              <p className="font-display italic text-mob-marfim-soft text-sm">
                Mobilidade não é transporte. <span className="text-mob-marfim">É continuidade.</span>
              </p>
              <p className="mob-kicker mt-2">Mobius Drive · Mobius Hotel</p>
            </div>
          </>
        )}
      </DriveShell>
    </div>
  )
}

function KPI({
  kicker, value, format, hint, tone, suffix,
}: { kicker: string; value: number; format?: (n: number) => string; hint?: string; tone?: 'default' | 'ember'; suffix?: React.ReactNode }) {
  return (
    <div className={cn('mob-card p-5',
      tone === 'ember' && '!border-mob-ember/40')}>
      <div className="mob-kicker mb-3">{kicker}</div>
      <div className="font-display text-[30px] md:text-[34px] leading-none tabular-nums tracking-[-0.015em] text-mob-marfim">
        <CountUp value={value} format={format} className={tone === 'ember' ? 'text-mob-ember' : 'text-mob-marfim'} />{suffix}
      </div>
      {hint && <div className="mob-kicker text-mob-marfim-soft mt-2.5 !text-[10px]">{hint}</div>}
    </div>
  )
}

function RequestCard({ request: r }: { request: Request }) {
  const isUrgent = r.minutes_waiting > 5
  return (
    <div className={cn('mob-card p-4 flex items-center justify-between gap-4 transition-colors duration-mh-base ease-mh',
      isUrgent && '!border-mob-ember/40')}>
      <div className="w-12 h-12 rounded-full border border-mob-marfim/10 bg-mob-marfim/[0.05] flex items-center justify-center shrink-0">
        {r.kind === 'tour' ? <Sparkles size={18} strokeWidth={1.5} className="text-mob-ember" /> :
         r.kind === 'transfer' ? <BedDouble size={18} strokeWidth={1.5} className="text-mob-marfim" /> :
         <Car size={18} strokeWidth={1.5} className="text-mob-marfim" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-mob-marfim font-medium">{r.guest_name}</span>
          {r.reservation_code && (
            <span className="text-[10px] mob-mono text-mob-marfim-soft">qto {r.reservation_code}</span>
          )}
          <span className="mob-kicker text-mob-marfim-soft !text-[10px]">{kindLabel(r.kind)}</span>
        </div>
        <div className="text-xs text-mob-marfim-muted mt-1 flex items-center gap-1.5 flex-wrap">
          {r.pickup_address && (
            <>
              <MapPin size={11} strokeWidth={1.5} />
              <span className="truncate">{r.pickup_address}</span>
              {r.dropoff_address && <span className="text-mob-marfim-soft">→ {r.dropoff_address}</span>}
            </>
          )}
          {r.tour_name && <span className="text-mob-ember">{r.tour_name}</span>}
        </div>
        <div className="text-[10px] text-mob-marfim-soft mt-1 mob-mono uppercase tracking-wider">
          {categoryLabel(r.vehicle_category)} · {r.pax} pax
          {r.duration_hours && <> · {r.duration_hours}h à disposição</>}
          {r.scheduled_at && <> · {new Date(r.scheduled_at).toLocaleString(getBcpLocaleNow(), { dateStyle: 'short', timeStyle: 'short' })}</>}
        </div>
        {r.special_requests && (
          <div className="text-[11px] text-mob-marfim-soft italic mt-1">&ldquo;{r.special_requests}&rdquo;</div>
        )}
      </div>
      <div className="text-right shrink-0">
        <div className="text-[15px] text-mob-marfim mob-mono font-medium">{fmtBRL(Number(r.estimated_price))}</div>
        <div className={cn('text-[10px] mob-mono uppercase tracking-wider mt-0.5 inline-flex items-center gap-1',
          isUrgent ? 'text-mob-ember' : 'text-mob-marfim-soft')}>
          {isUrgent && <Clock size={10} strokeWidth={1.5} />}
          {Math.round(r.minutes_waiting)} min na fila
        </div>
      </div>
    </div>
  )
}

function ActiveRideCard({ ride: r }: { ride: Ride }) {
  return (
    <div className="mob-card p-4">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full rounded-full bg-sage-300 opacity-60 animate-ping" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-sage-300" />
          </span>
          <span className="mob-kicker text-mob-marfim">{rideStatusLabel(r.status)}</span>
        </div>
        <span className="text-[10px] text-mob-marfim-soft mob-mono">
          {Math.round((Date.now() - new Date(r.driver_assigned_at).getTime()) / 60000)} min
        </span>
      </div>
      <div className="text-mob-marfim font-medium">{r.guest_name}</div>
      <div className="text-xs text-mob-marfim-muted mt-1">com {r.driver_name}</div>
      {r.pickup_address && (
        <div className="text-[11px] text-mob-marfim-soft mt-2 flex items-center gap-1">
          <MapPin size={10} strokeWidth={1.5} />
          {r.pickup_address}
          {r.dropoff_address && <> → {r.dropoff_address}</>}
        </div>
      )}
    </div>
  )
}
