'use client'

/**
 * KDS — escolha do ponto de venda (e da estação, para telas dedicadas).
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { ChefHat, ChevronRight, MonitorPlay, UtensilsCrossed, Wine } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import type { KdsStation } from '@/components/kds/kds-model'

type Outlet = { id: string; name: string; kind: string; description: string | null; open_orders: number }
type OutletWithStations = Outlet & { stations: KdsStation[] }

export default function KdsPickerPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const [loading, setLoading] = useState(true)
  const [outlets, setOutlets] = useState<OutletWithStations[]>([])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('fb_list_outlets', { p_property_id: propertyId })
      const list = (!error && (data as { ok: boolean; outlets?: Outlet[] })?.outlets) || []
      const configs = await Promise.all(list.map(o => supabase.rpc('fb_kds_config', { p_outlet_id: o.id })))
      setOutlets(list.map((o, i) => {
        const c = configs[i].data as { ok: boolean; stations?: KdsStation[] } | null
        return { ...o, stations: (c?.ok && c.stations ? c.stations : []).filter(s => s.active) }
      }))
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter">
      <Header title={tt('kds.pickerTitle', 'Telas de cozinha')} />
      <div className="mx-auto max-w-[1100px] px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Reveal>
          <p className="kicker">{tt('kds.kicker', 'A&B · KDS')}</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
            {tt('kds.pickerTitle', 'Telas de cozinha')}
          </h1>
          <p className="text-sm text-ink-400 mt-2">
            {tt('kds.pickerHint', 'Abra no tablet ou TV da cozinha. Escolha uma estação para uma tela dedicada.')}
          </p>
        </Reveal>

        {loading ? (
          <div className="grid gap-4 md:grid-cols-2" aria-busy="true">
            {[0, 1].map(i => <div key={i} className="h-44 rounded-[20px] skeleton-shimmer" />)}
          </div>
        ) : outlets.length === 0 ? (
          <div className="card-luxury">
            <EmptyState icon={<ChefHat size={28} strokeWidth={1.5} />} title={tt('kds.noOutlets', 'Nenhum ponto de venda ativo.')}
              description={tt('kds.noOutletsHint', 'Cadastre restaurante ou bar em A&B.')} />
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {outlets.map(o => (
              <div key={o.id} className="card-luxury p-5 md:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-2 text-ink-400">
                      {o.kind === 'bar' || o.kind === 'pool_bar' ? <Wine size={16} strokeWidth={1.5} /> : <UtensilsCrossed size={16} strokeWidth={1.5} />}
                      <span className="mono-label">{o.open_orders} {tt('kds.openOrders', 'comandas abertas')}</span>
                    </div>
                    <h2 className="font-display text-[26px] text-ink-700 mt-1 truncate">{o.name}</h2>
                    {o.description && <p className="text-[13px] text-ink-400 mt-1 line-clamp-2">{o.description}</p>}
                  </div>
                  <Link href={`/staff/kds/${o.id}`} className="cc-btn-secondary shrink-0">
                    <MonitorPlay size={16} strokeWidth={1.5} />{tt('kds.open', 'Abrir KDS')}
                  </Link>
                </div>
                {o.stations.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {o.stations.map(s => (
                      <Link key={s.code} href={`/staff/kds/${o.id}?station=${s.code}`}
                        className="glass-subtle !rounded-full px-3 py-1.5 text-[13px] text-ink-600 inline-flex items-center gap-1.5 hover:text-ink-700">
                        {s.name}<ChevronRight size={13} strokeWidth={1.5} />
                      </Link>
                    ))}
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
