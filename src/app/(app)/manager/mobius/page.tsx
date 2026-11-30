'use client'

/**
 * Möbius Hub — dashboard concierge.
 *
 * Sprint 34. Brandbook v2.0: petróleo + marfim + ember (parcimônia).
 * Tudo respira. Densidade cansa. Möbius respira.
 */
import { useCallback, useEffect, useState } from 'react'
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
import MobiusLogo from '@/components/brand/MobiusLogo'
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

  return (
    <div className="mob-canvas">
      <Header title={tt('nav.mobius', 'Möbius')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        {/* Header editorial Möbius */}
        <div className="flex items-end justify-between flex-wrap gap-4 pb-6 border-b border-mob-soot">
          <div className="flex items-center gap-4">
            <MobiusLogo variant="lockup" theme="petroleo" size={42} />
            <div className="border-l border-mob-soot pl-4">
              <div className="mob-kicker mb-1">MODULE · 01.MOBILITY</div>
              <h1 className="font-display text-mob-marfim text-2xl md:text-3xl leading-none tracking-tight">
                Uma fita. <span className="italic text-mob-ember">Uma volta.</span> Um sistema.
              </h1>
            </div>
          </div>
          <div className="flex gap-2">
            <Link href="/manager/mobius/drivers"
              className="mob-btn-secondary text-sm inline-flex items-center gap-1.5">
              <Users size={14} strokeWidth={1.5} />Motoristas
            </Link>
            <Link href="/manager/mobius/tours"
              className="mob-btn-secondary text-sm inline-flex items-center gap-1.5">
              <Sparkles size={14} strokeWidth={1.5} />Passeios
            </Link>
            <Link href="/manager/mobius/pricing"
              className="mob-btn-secondary text-sm inline-flex items-center gap-1.5">
              <Wallet size={14} strokeWidth={1.5} />Tarifário
            </Link>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center mob-kicker">Carregando…</div>
        ) : !dashboard ? (
          <div className="py-10 text-center mob-kicker">Sem dados</div>
        ) : (
          <>
            {/* KPIs principais */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <KPI kicker="Frota viva" value={`${dashboard.drivers_online}/${dashboard.drivers_approved}`}
                hint="motoristas online · aprovados" tone="default" />
              <KPI kicker="Em curso" value={dashboard.active_rides}
                hint={`${dashboard.pending_requests} solicitações na fila`}
                tone={dashboard.pending_requests > 0 ? 'ember' : 'default'} />
              <KPI kicker="Receita 30d" value={fmtBRLshort(Number(dashboard.revenue_30d))}
                hint={`${dashboard.rides_30d} corridas`} tone="default" />
              <KPI kicker="NPS" value={`${Number(dashboard.avg_rating).toFixed(2)}`}
                hint="estrelas · histórico" tone="default" suffix={<Star size={14} strokeWidth={1.5} fill="currentColor" className="text-mob-ember inline ml-1" />} />
            </div>

            {/* Splits financeiros 30d */}
            <div className="mob-card p-6">
              <div className="mob-kicker mb-3">FLUXO FINANCEIRO · 30 DIAS</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div>
                  <div className="text-mob-marfim-muted text-xs mb-1">Total bruto</div>
                  <div className="font-display text-3xl text-mob-marfim mob-mono">{fmtBRL(Number(dashboard.revenue_30d))}</div>
                </div>
                <div>
                  <div className="text-mob-marfim-muted text-xs mb-1">Comissão hotel</div>
                  <div className="font-display text-3xl text-mob-marfim mob-mono">{fmtBRL(Number(dashboard.commission_30d))}</div>
                </div>
                <div>
                  <div className="text-mob-marfim-muted text-xs mb-1">Repasse motoristas</div>
                  <div className="font-display text-3xl text-mob-marfim mob-mono">{fmtBRL(Number(dashboard.driver_pay_30d))}</div>
                </div>
              </div>
              {Number(dashboard.mobius_fee_30d) > 0 && (
                <div className="mt-4 pt-4 border-t border-mob-soot text-xs text-mob-marfim-muted">
                  Fee Möbius: <span className="text-mob-ember mob-mono">{fmtBRL(Number(dashboard.mobius_fee_30d))}</span>
                </div>
              )}
            </div>

            {/* Solicitações pendentes */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="mob-kicker">FILA DE SOLICITAÇÕES — {requests.length}</div>
                {requests.length > 0 && (
                  <span className="text-xs text-mob-ember inline-flex items-center gap-1">
                    <Activity size={12} strokeWidth={1.5} />tempo escala
                  </span>
                )}
              </div>
              {requests.length === 0 ? (
                <div className="mob-card p-10 text-center mob-kicker">
                  Nenhuma solicitação aguardando.
                </div>
              ) : (
                <div className="space-y-2">
                  {requests.map(r => <RequestCard key={r.id} request={r} />)}
                </div>
              )}
            </div>

            {/* Corridas ativas */}
            {activeRides.length > 0 && (
              <div>
                <div className="mob-kicker mb-3">CORRIDAS EM CURSO — {activeRides.length}</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeRides.map(r => <ActiveRideCard key={r.id} ride={r} />)}
                </div>
              </div>
            )}

            {/* Recentes */}
            {recentRides.length > 0 && (
              <div>
                <div className="mob-kicker mb-3">CORRIDAS RECENTES</div>
                <div className="mob-card overflow-hidden">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-mob-soot">
                        <th className="text-left px-4 py-2 mob-kicker text-mob-marfim-soft">Hóspede</th>
                        <th className="text-left px-3 py-2 mob-kicker text-mob-marfim-soft">Motorista</th>
                        <th className="text-left px-3 py-2 mob-kicker text-mob-marfim-soft">Tipo</th>
                        <th className="text-center px-3 py-2 mob-kicker text-mob-marfim-soft">Rating</th>
                        <th className="text-right px-3 py-2 mob-kicker text-mob-marfim-soft">Total</th>
                        <th className="text-right px-3 py-2 mob-kicker text-mob-marfim-soft">Motorista</th>
                        <th className="text-right px-4 py-2 mob-kicker text-mob-marfim-soft">Hotel</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentRides.map(r => (
                        <tr key={r.id} className="border-b border-mob-soot/50 last:border-0 hover:bg-mob-soot/40">
                          <td className="px-4 py-3 text-mob-marfim">{r.guest_name}</td>
                          <td className="px-3 py-3 text-mob-marfim-muted">{r.driver_name}</td>
                          <td className="px-3 py-3 text-mob-marfim-muted text-xs">{kindLabel(r.kind)}</td>
                          <td className="px-3 py-3 text-center">
                            {r.rating ? (
                              <span className="inline-flex items-center gap-0.5 text-mob-ember">
                                <Star size={11} strokeWidth={1.5} fill="currentColor" />
                                <span className="mob-mono text-xs">{r.rating}</span>
                              </span>
                            ) : <span className="text-mob-marfim-soft text-xs">—</span>}
                          </td>
                          <td className="px-3 py-3 text-right text-mob-marfim mob-mono">{fmtBRL(Number(r.total_amount))}</td>
                          <td className="px-3 py-3 text-right text-mob-marfim-muted mob-mono">{fmtBRL(Number(r.driver_earnings))}</td>
                          <td className="px-4 py-3 text-right text-mob-ember mob-mono">{fmtBRL(Number(r.operator_commission))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Footer manifesto */}
            <div className="pt-6 border-t border-mob-soot text-center">
              <p className="font-display italic text-mob-marfim-soft text-sm">
                Mobilidade não é transporte. <span className="text-mob-ember">É continuidade.</span>
              </p>
              <p className="mob-kicker text-mob-marfim-soft mt-2">MÖBIUS · 01.2026 · v2.0</p>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function KPI({
  kicker, value, hint, tone, suffix,
}: { kicker: string; value: number | string; hint?: string; tone?: 'default' | 'ember'; suffix?: React.ReactNode }) {
  return (
    <div className={cn('mob-card p-5',
      tone === 'ember' && 'ring-1 ring-mob-ember/30')}>
      <div className="mob-kicker mb-2">{kicker}</div>
      <div className={cn('font-display text-3xl mob-mono',
        tone === 'ember' ? 'text-mob-ember' : 'text-mob-marfim')}>
        {value}{suffix}
      </div>
      {hint && <div className="text-[10px] text-mob-marfim-soft mt-1.5 uppercase tracking-wider">{hint}</div>}
    </div>
  )
}

function RequestCard({ request: r }: { request: Request }) {
  const isUrgent = r.minutes_waiting > 5
  return (
    <div className={cn('mob-card p-4 flex items-center justify-between gap-4',
      isUrgent && 'ring-1 ring-mob-ember/40')}>
      <div className="w-12 h-12 rounded-full bg-mob-soot flex items-center justify-center shrink-0">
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
          <span className="mob-kicker text-mob-marfim-soft">{kindLabel(r.kind)}</span>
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
          <div className="text-[11px] text-mob-marfim-soft italic mt-1">"{r.special_requests}"</div>
        )}
      </div>
      <div className="text-right shrink-0">
        <div className="font-display text-lg text-mob-marfim mob-mono">{fmtBRL(Number(r.estimated_price))}</div>
        <div className={cn('text-[10px] mob-mono uppercase tracking-wider',
          isUrgent ? 'text-mob-ember' : 'text-mob-marfim-soft')}>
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
          <span className="w-2 h-2 rounded-full bg-mob-ember animate-pulse" />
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
