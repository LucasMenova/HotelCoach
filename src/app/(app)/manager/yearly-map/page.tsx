'use client'

/**
 * Mapa anual de ocupação — matriz 365d × rooms.
 *
 * Prioridade de status por célula:
 *   blocked > occupied > reserved > available
 *
 * Insights da reunião com Felipe: gerente quer enxergar 12 meses
 * por quarto pra planejar manutenção, eventos, períodos cheios.
 *
 * Padrão DOMUS — glass-canvas + cores tonais (sage/clay/alert/neutral).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Cell = { d: string; s: 'available' | 'reserved' | 'occupied' | 'blocked' }
type RoomYear = { room_id: string; room_number: string; cells: Cell[] }

const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

export default function YearlyMapPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [year, setYear] = useState(new Date().getFullYear())
  const [loading, setLoading] = useState(true)
  const [rooms, setRooms] = useState<RoomYear[]>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const { data, error } = await supabase.rpc('yearly_occupancy_map', {
      p_property_id: propertyId,
      p_year: year,
    })
    if (error) { toast.error(error.message); setLoading(false); return }
    const result = data as { ok: boolean; rooms: RoomYear[] }
    if (result.ok) setRooms(result.rooms)
    setLoading(false)
  }, [propertyId, authLoading, currentUser, year])

  usePageBootstrap(load, setLoading)

  // Agrega contadores totais por status pra resumo
  const summary = useMemo(() => {
    const s = { available: 0, reserved: 0, occupied: 0, blocked: 0, total: 0 }
    rooms.forEach(r => {
      r.cells.forEach(c => {
        s[c.s] = (s[c.s] ?? 0) + 1
        s.total += 1
      })
    })
    return s
  }, [rooms])

  // Constrói layout: linha por quarto, dias agrupados por mês
  const monthsData = useMemo(() => {
    return MONTHS.map((label, idx) => ({
      idx,
      label,
      days: daysInMonth(year, idx),
    }))
  }, [year])

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Mapa anual" />
      <div className="mx-auto max-w-[1600px] px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Mapa anual</h1>
            <p className="text-sm text-ink-500 mt-1">
              {rooms.length} {rooms.length === 1 ? 'quarto' : 'quartos'} · {summary.total} células
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setYear(y => y - 1)}
              className="p-2 rounded-full hover:bg-bone-100 text-ink-500"
              title="Ano anterior"
            >
              <ChevronLeft size={16} strokeWidth={1.5} />
            </button>
            <div className="font-display text-2xl text-ink-700 tabular-nums w-20 text-center">{year}</div>
            <button
              onClick={() => setYear(y => y + 1)}
              className="p-2 rounded-full hover:bg-bone-100 text-ink-500"
              title="Próximo ano"
            >
              <ChevronRight size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Legenda + sumário */}
        <div className="card-glass p-4 flex items-center gap-6 flex-wrap text-xs text-ink-600">
          <LegendDot color="bg-bone-200" label="Disponível" count={summary.available} />
          <LegendDot color="bg-sage-300" label="Reservado" count={summary.reserved} />
          <LegendDot color="bg-sage-700" label="Ocupado" count={summary.occupied} />
          <LegendDot color="bg-status-alert" label="Bloqueado" count={summary.blocked} />
          {summary.total > 0 && (
            <span className="ml-auto text-ink-500 tabular-nums">
              Ocupação {((summary.occupied / summary.total) * 100).toFixed(1)}%
            </span>
          )}
        </div>

        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando mapa…</div>
        ) : rooms.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <p className="font-display text-lg text-ink-600 mb-1">Sem quartos cadastrados.</p>
            <p className="text-sm text-ink-500">Cadastre quartos em /manager/rooms primeiro.</p>
          </div>
        ) : (
          <div className="card-glass p-3 overflow-x-auto">
            <table className="text-[9px] border-collapse">
              <thead>
                <tr>
                  <th className="sticky left-0 bg-bone-50/95 backdrop-blur-sm z-10 px-2 py-1 text-left font-medium text-ink-500 border-r border-bone-300/40">
                    Quarto
                  </th>
                  {monthsData.map(m => (
                    <th
                      key={m.idx}
                      colSpan={m.days}
                      className="px-1 py-1 text-center font-medium text-ink-500 border-r border-bone-300/40 last:border-r-0"
                    >
                      {m.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rooms.map(r => (
                  <tr key={r.room_id} className="border-t border-bone-200/50">
                    <td className="sticky left-0 bg-bone-50/95 backdrop-blur-sm z-10 px-2 py-1 font-mono text-[10px] text-ink-700 font-medium border-r border-bone-300/40">
                      #{r.room_number}
                    </td>
                    {r.cells.map(c => (
                      <td
                        key={c.d}
                        title={`${c.d} · ${cellLabel(c.s)}`}
                        className={cn(
                          'h-5 w-3 border-r border-bone-50/40',
                          c.s === 'occupied' ? 'bg-sage-700' :
                          c.s === 'reserved' ? 'bg-sage-300' :
                          c.s === 'blocked' ? 'bg-status-alert' :
                          'bg-bone-200/40',
                        )}
                      />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-[10px] text-ink-400 text-center">
          Hover no quadrado pra ver data e status · zoom horizontal pra ler melhor
        </p>
      </div>
    </div>
  )
}

function LegendDot({ color, label, count }: { color: string; label: string; count: number }) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <span className={cn('w-3 h-3 rounded-sm', color)} />
      <span>{label}</span>
      <span className="text-ink-400 tabular-nums">·{count}</span>
    </div>
  )
}

function cellLabel(s: Cell['s']): string {
  return {
    available: 'disponível',
    reserved: 'reservado',
    occupied: 'ocupado',
    blocked: 'bloqueado',
  }[s]
}
