'use client'

/**
 * /manager/segments — CRM: segmentação RFV e tags calculadas.
 *
 * Recência, frequência e valor (1-5) de cada hóspede, oito segmentos,
 * mapa R×F, tags e a audiência pronta para campanha (só quem tem
 * consentimento vigente e contato válido no canal).
 * Backend: guest_segments, crm_guest_list, crm_segment_audience (migration 112).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Download, Loader2, Mail, MessageCircle, Search, Smartphone, Target, Users, Wallet, X } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { TAG_LABEL, TIER_TONE, downloadCsv, fmtBRL, fmtDate, fmtInt, rpcMessage, type SegmentKey, type TierCode } from '@/lib/crm/labels'

type Segment = {
  key: SegmentKey
  label: string
  description: string
  action: string
  count: number
  share: number
  marketing_eligible: number
  total_monetary: number
  avg_monetary: number
  avg_recency_days: number | null
}

type Summary = {
  total: number
  with_stays: number
  marketing_eligible: number
  avg_monetary: number
  segments: Segment[]
  tags: Array<{ key: string; label: string; count: number }>
  matrix: Array<{ r: number; f: number; count: number }>
}

type GuestRow = {
  guest_id: string
  full_name: string
  email: string | null
  phone: string | null
  nationality: string | null
  stays: number
  monetary: number
  last_stay: string | null
  recency_days: number | null
  r_score: number
  f_score: number
  v_score: number
  rfv: string
  segment: SegmentKey
  tags: string[]
  consent_email: boolean
  consent_whatsapp: boolean
  consent_sms: boolean
  consent_source: string
  member_id: string | null
  tier_code: TierCode | null
  points_balance: number | null
}

type Audience = {
  total: number
  eligible: number
  excluded_no_consent: number
  excluded_no_contact: number
  recipients: Array<{ guest_id: string; full_name: string; email: string | null; phone: string | null; segment: string; consent_source: string }>
}

type Channel = 'email' | 'whatsapp' | 'sms'

const SEGMENT_ACCENT: Record<SegmentKey, string> = {
  champions: 'bg-sage-500',
  loyal: 'bg-sage-400',
  high_value: 'bg-clay-400',
  new: 'bg-sage-300',
  potential: 'bg-ink-300',
  at_risk: 'bg-clay-300',
  hibernating: 'bg-ink-200',
  prospects: 'bg-bone-400',
}

export default function SegmentsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [rows, setRows] = useState<GuestRow[]>([])
  const [listLoading, setListLoading] = useState(false)
  const [segment, setSegment] = useState<SegmentKey | 'all'>('all')
  const [tag, setTag] = useState<string | null>(null)
  const [cell, setCell] = useState<{ r: number; f: number } | null>(null)
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState<Channel>('email')
  const [audience, setAudience] = useState<Audience | null>(null)
  const [audLoading, setAudLoading] = useState(false)

  // Deep link: /manager/segments?segment=at_risk
  useEffect(() => {
    if (typeof window === 'undefined') return
    const s = new URLSearchParams(window.location.search).get('segment')
    if (s) setSegment(s as SegmentKey)
  }, [])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('guest_segments', { p_property_id: propertyId })
      if (error) toast.error(rpcMessage(error, 'Não foi possível calcular os segmentos.'))
      else if (data) setSummary(data as Summary)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  // Lista e audiência acompanham segmento/tag/canal.
  useEffect(() => {
    if (!propertyId) return
    let cancelled = false
    setListLoading(true)
    setAudLoading(true)
    const seg = segment === 'all' ? null : segment
    Promise.all([
      supabase.rpc('crm_guest_list', { p_property_id: propertyId, p_segment: seg, p_tag: tag, p_query: null, p_limit: 500 }),
      supabase.rpc('crm_segment_audience', { p_property_id: propertyId, p_segment: seg ?? 'all', p_channel: channel, p_tag: tag }),
    ]).then(([l, a]) => {
      if (cancelled) return
      if (!l.error && Array.isArray(l.data)) setRows(l.data as GuestRow[])
      if (!a.error && a.data) setAudience(a.data as Audience)
    }).finally(() => {
      if (!cancelled) {
        setListLoading(false)
        setAudLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [propertyId, segment, tag, channel])

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) =>
      (!cell || (r.r_score === cell.r && r.f_score === cell.f)) &&
      (!q || r.full_name.toLowerCase().includes(q) || (r.email ?? '').toLowerCase().includes(q)),
    )
  }, [rows, cell, query])

  const matrixMax = useMemo(() => Math.max(1, ...(summary?.matrix ?? []).map((m) => m.count)), [summary])
  const cellCount = (r: number, f: number) => summary?.matrix.find((m) => m.r === r && m.f === f)?.count ?? 0
  const segLabel = (k: string) => summary?.segments.find((s) => s.key === k)?.label ?? k
  const activeSegment = summary?.segments.find((s) => s.key === segment)

  const exportAudience = () => {
    if (!audience?.recipients.length) return
    downloadCsv(`audiencia-${segment}-${tag ?? 'todas'}-${channel}.csv`, audience.recipients.map((r) => ({
      guest_id: r.guest_id,
      nome: r.full_name,
      email: r.email,
      telefone: r.phone,
      segmento: segLabel(r.segment),
      origem_consentimento: r.consent_source === 'registry' ? 'registro' : 'cadastro legado',
    })))
    toast.success(`${audience.recipients.length} ${tt('segments.exported', 'contatos exportados.')}`)
  }

  return (
    <>
      <Header title={tt('nav.segments', 'Segmentos')} />
      <main className="px-4 md:px-8 py-6 md:py-10 max-w-6xl mx-auto space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="kicker mb-2">CRM</p>
              <h1 className="font-display text-[34px] md:text-[44px] leading-none tracking-[-0.025em] text-ink-700">{tt('segments.title', 'Segmentos')}</h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('segments.subtitle', 'Recência, frequência e valor de cada hóspede. Campanha só alcança quem consentiu.')}
              </p>
            </div>
            <Link href="/manager/campaigns" className="cc-btn-secondary self-start md:self-auto">
              <Target size={14} strokeWidth={1.5} /> {tt('segments.toCampaigns', 'Campanhas')}
            </Link>
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-4">
            <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}</div>
            <div className="grid gap-4 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-36 rounded-[20px] skeleton-shimmer" />)}</div>
          </div>
        ) : !summary || summary.total === 0 ? (
          <div className="card-luxury"><EmptyState title={tt('segments.empty', 'Ainda não há hóspedes para segmentar.')} meta={tt('segments.emptyMeta', 'os segmentos aparecem após as primeiras estadias')} /></div>
        ) : (
          <>
            <Reveal delay={0.05}>
              <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                <Kpi icon={<Users size={16} strokeWidth={1.5} />} label={tt('segments.kpiGuests', 'Hóspedes')} value={summary.total} meta={`${fmtInt(summary.with_stays)} ${tt('segments.withStays', 'com estadia concluída')}`} />
                <Kpi icon={<Target size={16} strokeWidth={1.5} />} label={tt('segments.kpiChampions', 'Campeões e fiéis')}
                  value={(summary.segments.find((s) => s.key === 'champions')?.count ?? 0) + (summary.segments.find((s) => s.key === 'loyal')?.count ?? 0)}
                  meta={`${fmtInt(summary.segments.find((s) => s.key === 'at_risk')?.count)} ${tt('segments.atRiskMeta', 'em risco')}`} />
                <Kpi icon={<Mail size={16} strokeWidth={1.5} />} label={tt('segments.kpiEligible', 'Aptos a marketing')} value={summary.marketing_eligible}
                  meta={`${Math.round((100 * summary.marketing_eligible) / Math.max(summary.total, 1))}% ${tt('segments.ofBase', 'da base')}`} />
                <Kpi icon={<Wallet size={16} strokeWidth={1.5} />} label={tt('segments.kpiAvg', 'Gasto médio por hóspede')} value={summary.avg_monetary} format={(n) => fmtBRL(n)} meta={tt('segments.lifetime', 'soma das estadias')} />
              </div>
            </Reveal>

            {/* Segmentos */}
            <section className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
              {summary.segments.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => { setSegment(segment === s.key ? 'all' : s.key); setCell(null) }}
                  aria-pressed={segment === s.key}
                  className={cn(
                    'card-luxury p-4 text-left flex flex-col gap-2 transition duration-domus-fast ease-domus',
                    segment === s.key && 'ring-2 ring-sage-500/60',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className={cn('h-2 w-2 rounded-full', SEGMENT_ACCENT[s.key])} aria-hidden />
                    <p className="text-sm text-ink-700">{tt(`segments.${s.key}`, s.label)}</p>
                    <span className="mono-label ml-auto">{Number(s.share).toLocaleString('pt-BR')}%</span>
                  </div>
                  <p className="font-display text-[30px] leading-none text-ink-700"><CountUp value={s.count} /></p>
                  <p className="text-xs text-ink-400 leading-snug">{tt(`segments.${s.key}.desc`, s.description)}</p>
                  <p className="mono-label mt-auto">
                    {fmtInt(s.marketing_eligible)} {tt('segments.eligibleShort', 'aptos')} · {s.count ? fmtBRL(s.avg_monetary) : '—'}
                  </p>
                </button>
              ))}
            </section>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
              {/* Mapa R×F */}
              <section className="card-luxury p-5 space-y-4">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <p className="kicker">{tt('segments.matrix', 'Recência × frequência')}</p>
                    <p className="text-xs text-ink-400 mt-1">{tt('segments.matrixHint', 'Hóspedes com estadia. Clique numa célula para filtrar.')}</p>
                  </div>
                  {cell ? (
                    <button type="button" onClick={() => setCell(null)} className="cc-btn-ghost !py-1 !text-xs"><X size={12} strokeWidth={1.5} /> R{cell.r} F{cell.f}</button>
                  ) : null}
                </div>
                <div className="overflow-x-auto">
                  <div className="grid grid-cols-[auto_repeat(5,minmax(44px,1fr))] gap-1.5 min-w-[300px]">
                    <span />
                    {[1, 2, 3, 4, 5].map((f) => <span key={f} className="mono-label text-center">F{f}</span>)}
                    {[5, 4, 3, 2, 1].map((r) => (
                      <RowCells key={r} r={r} max={matrixMax} count={cellCount} active={cell} onPick={(c) => { setCell(c); setSegment('all') }} />
                    ))}
                  </div>
                </div>
                <p className="mono-label">
                  R5 ≤ 90 d · R4 ≤ 180 d · R3 ≤ 1 ano · R2 ≤ 2 anos · F = {tt('segments.staysDone', 'estadias concluídas')} · V ≥ R$ 2 mil / 5 mil / 10 mil / 20 mil
                </p>
              </section>

              {/* Tags + audiência */}
              <aside className="space-y-6">
                <section className="card-luxury p-5 space-y-3">
                  <p className="kicker">{tt('segments.tags', 'Tags')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {summary.tags.filter((t) => t.count > 0).map((t) => (
                      <button key={t.key} type="button" onClick={() => setTag(tag === t.key ? null : t.key)} aria-pressed={tag === t.key}
                        className={cn('rounded-full px-2.5 py-1 text-xs transition', tag === t.key ? 'mh-nav-pill text-ink-700' : 'glass-subtle text-ink-500 hover:text-ink-700')}>
                        {tt(`crm.tag.${t.key}`, t.label)} <span className="text-ink-300 ml-0.5">{t.count}</span>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="card-luxury p-5 space-y-4">
                  <div>
                    <p className="kicker">{tt('segments.audience', 'Audiência para campanha')}</p>
                    <p className="text-xs text-ink-400 mt-1">
                      {activeSegment ? tt(`segments.${activeSegment.key}`, activeSegment.label) : tt('segments.allGuests', 'Todos os hóspedes')}
                      {tag ? ` · ${tt(`crm.tag.${tag}`, TAG_LABEL[tag] ?? tag)}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-1" role="radiogroup" aria-label={tt('segments.channel', 'Canal')}>
                    {([['email', Mail, 'E-mail'], ['whatsapp', MessageCircle, 'WhatsApp'], ['sms', Smartphone, 'SMS']] as const).map(([c, Icon, label]) => (
                      <button key={c} type="button" role="radio" aria-checked={channel === c} onClick={() => setChannel(c)}
                        className={cn('flex-1 inline-flex items-center justify-center gap-1 rounded-full px-2 py-1.5 text-xs transition', channel === c ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                        <Icon size={12} strokeWidth={1.5} />{label}
                      </button>
                    ))}
                  </div>
                  {audLoading || !audience ? (
                    <div className="h-24 rounded-[14px] skeleton-shimmer" />
                  ) : (
                    <>
                      <div>
                        <p className="font-display text-[34px] leading-none text-ink-700"><CountUp value={audience.eligible} /></p>
                        <p className="mono-label mt-1">{tt('segments.of', 'de')} {fmtInt(audience.total)} {tt('segments.reachable', 'podem receber')}</p>
                      </div>
                      <ul className="text-xs text-ink-500 space-y-1">
                        <li>{fmtInt(audience.excluded_no_consent)} {tt('segments.noConsent', 'sem consentimento neste canal')}</li>
                        <li>{fmtInt(audience.excluded_no_contact)} {tt('segments.noContact', 'sem contato válido')}</li>
                      </ul>
                      <button type="button" onClick={exportAudience} disabled={!audience.eligible} className="cc-btn-secondary w-full">
                        <Download size={14} strokeWidth={1.5} /> {tt('segments.exportCsv', 'Baixar audiência (CSV)')}
                      </button>
                    </>
                  )}
                </section>
              </aside>
            </div>

            {/* Lista */}
            <section className="card-luxury p-0 overflow-hidden">
              <div className="flex flex-col md:flex-row md:items-center gap-3 p-4 border-b border-bone-300/60 dark:border-white/10">
                <p className="kicker">
                  {activeSegment ? tt(`segments.${activeSegment.key}`, activeSegment.label) : tt('segments.allGuests', 'Todos os hóspedes')}
                  {tag ? ` · ${tt(`crm.tag.${tag}`, TAG_LABEL[tag] ?? tag)}` : ''}
                  {cell ? ` · R${cell.r} F${cell.f}` : ''} · {visibleRows.length}
                </p>
                <div className="relative md:ml-auto md:w-72">
                  <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tt('segments.search', 'Nome ou e-mail')}
                    className="input !pl-9 !py-2 text-sm w-full" aria-label={tt('segments.search', 'Nome ou e-mail')} />
                </div>
              </div>
              {listLoading ? (
                <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-12 rounded-[14px] skeleton-shimmer" />)}</div>
              ) : visibleRows.length === 0 ? (
                <EmptyState title={tt('segments.noneHere', 'Ninguém neste recorte.')} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left">
                        <th className="mono-label font-normal px-4 py-2">{tt('segments.guest', 'Hóspede')}</th>
                        <th className="mono-label font-normal px-4 py-2">RFV</th>
                        <th className="mono-label font-normal px-4 py-2 hidden md:table-cell">{tt('segments.lastStay', 'Última estadia')}</th>
                        <th className="mono-label font-normal px-4 py-2 text-right">{tt('segments.value', 'Valor')}</th>
                        <th className="mono-label font-normal px-4 py-2 hidden lg:table-cell">{tt('segments.tagsCol', 'Tags')}</th>
                        <th className="mono-label font-normal px-4 py-2 text-right">{tt('segments.consent', 'Consentimento')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-bone-300/50 dark:divide-white/5">
                      {visibleRows.map((r) => (
                        <tr key={r.guest_id}>
                          <td className="px-4 py-3 min-w-[200px]">
                            <div className="flex items-center gap-2">
                              {r.member_id ? (
                                <Link href={`/manager/loyalty/${r.member_id}`} className="text-ink-700 hover:text-clay-500">{r.full_name}</Link>
                              ) : <span className="text-ink-700">{r.full_name}</span>}
                              {r.tier_code ? <span className={cn('rounded-full px-1.5 py-0.5 text-[10px]', TIER_TONE[r.tier_code])}>{r.tier_code === 'platinum' ? 'P' : r.tier_code === 'gold' ? 'O' : 'Pr'}</span> : null}
                            </div>
                            <p className="mono-label mt-0.5">{tt(`segments.${r.segment}`, segLabel(r.segment))} · {r.stays} {tt('segments.staysShort', 'estadias')}</p>
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-ink-600">{r.rfv}</td>
                          <td className="px-4 py-3 text-ink-500 hidden md:table-cell whitespace-nowrap">
                            {r.last_stay ? `${fmtDate(r.last_stay)} · ${r.recency_days} d` : '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap">{fmtBRL(r.monetary)}</td>
                          <td className="px-4 py-3 hidden lg:table-cell">
                            <div className="flex flex-wrap gap-1">
                              {r.tags.filter((t) => t !== 'fidelidade' && t !== 'opt_in').slice(0, 3).map((t) => (
                                <span key={t} className="cc-badge-meta">{tt(`crm.tag.${t}`, TAG_LABEL[t] ?? t)}</span>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-1.5" aria-label={tt('segments.consent', 'Consentimento')}>
                              <ConsentDot on={r.consent_email} icon={<Mail size={12} strokeWidth={1.5} />} label="E-mail" />
                              <ConsentDot on={r.consent_whatsapp} icon={<MessageCircle size={12} strokeWidth={1.5} />} label="WhatsApp" />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </>
  )
}

function RowCells({ r, max, count, active, onPick }: {
  r: number
  max: number
  count: (r: number, f: number) => number
  active: { r: number; f: number } | null
  onPick: (c: { r: number; f: number }) => void
}) {
  return (
    <>
      <span className="mono-label self-center pr-1">R{r}</span>
      {[1, 2, 3, 4, 5].map((f) => {
        const n = count(r, f)
        const alpha = n ? 0.15 + (0.75 * n) / max : 0
        const isActive = active?.r === r && active?.f === f
        return (
          <button
            key={f}
            type="button"
            disabled={!n}
            onClick={() => onPick({ r, f })}
            aria-label={`R${r} F${f}: ${n}`}
            className={cn(
              'h-11 rounded-[10px] text-sm font-mono tabular-nums transition duration-domus-fast ease-domus border border-bone-300/50 dark:border-white/5',
              n ? 'text-ink-700 hover:ring-2 hover:ring-sage-500/40' : 'text-ink-200 cursor-default',
              isActive && 'ring-2 ring-sage-500',
            )}
            style={n ? { backgroundColor: `rgba(31, 92, 94, ${alpha.toFixed(2)})`, color: alpha > 0.55 ? '#F7F2E8' : undefined } : undefined}
          >
            {n || '·'}
          </button>
        )
      })}
    </>
  )
}

function ConsentDot({ on, icon, label }: { on: boolean; icon: React.ReactNode; label: string }) {
  return (
    <span
      title={`${label}: ${on ? 'aceito' : 'sem consentimento'}`}
      className={cn('inline-flex h-6 w-6 items-center justify-center rounded-full', on ? 'bg-sage-100 text-sage-700 dark:bg-sage-600/30 dark:text-sage-200' : 'text-ink-200')}
    >
      {icon}
      <span className="sr-only">{label}: {on ? 'aceito' : 'sem consentimento'}</span>
    </span>
  )
}

function Kpi({ icon, label, value, meta, format }: { icon: React.ReactNode; label: string; value: number; meta?: string; format?: (n: number) => string }) {
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center gap-2 text-ink-400">{icon}<p className="kicker !text-[10px]">{label}</p></div>
      <p className="font-display text-[26px] md:text-[32px] leading-none text-ink-700 mt-3 tabular-nums"><CountUp value={Number(value) || 0} format={format} /></p>
      {meta ? <p className="mono-label mt-2 truncate">{meta}</p> : null}
    </div>
  )
}
