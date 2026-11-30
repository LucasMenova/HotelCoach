// Errors aggregation — "what's failing, where, how often?"
//
// Reads admin_errors_summary() RPC (migration 024) which aggregates any
// event_log row whose event_type matches *.failed / *.rejected / *.error
// / *.exception / *.denied / *.timeout over the last 24h / 7d / 30d.
//
// Layout:
//   1. Three counter cards (24h / 7d / 30d totals, tone-coded)
//   2. Top 10 types horizontal bars — click → /ops/events?type=<t>
//   3. Per-hour sparkline for 24h
//   4. Per-day MiniBars for 30d (weekends tinted slightly)
//   5. Recent 20 events table with correlation_id drill-down
//
// Empty-state handled at each layer so an app with zero failures today
// still renders something sensible rather than broken.

import Link from 'next/link'
import { AlertTriangle, ArrowRight, Clock, Hash, User } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { Sparkline } from '@/components/charts/Sparkline'
import { MiniBars } from '@/components/charts/MiniBars'
import { HorizontalBars } from '@/components/charts/HorizontalBars'
import { formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'

export const dynamic = 'force-dynamic'
export const revalidate = 0

// ─── Types matching the RPC shape ─────────────────────────────────

type TopType = {
  event_type: string
  source_service: string
  c24: number
  c7: number
  c30: number
}

type HourPoint = { hour: string; count: number }
type DayPoint = { day: string; count: number }

type RecentEvent = {
  id: string
  event_type: string
  source_service: string
  property_id: string | null
  actor_id: string | null
  actor_role: string | null
  entity_type: string | null
  entity_id: string | null
  payload: Record<string, unknown> | null
  correlation_id: string | null
  created_at: string
}

type Summary = {
  window: { start: string; end: string }
  totals: { t24: number; t7: number; t30: number }
  top_types: TopType[]
  per_hour_24h: HourPoint[]
  per_day_30d: DayPoint[]
  recent: RecentEvent[]
}

async function loadSummary(): Promise<Summary | null> {
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('admin_errors_summary')
  if (error) {
    console.error('[errors] admin_errors_summary RPC failed:', error.message)
    return null
  }
  return data as Summary
}

// ─── Sub-components ──────────────────────────────────────────────

function TotalCard({
  label,
  value,
  caption,
  tone,
}: {
  label: string
  value: number
  caption: string
  tone: 'quiet' | 'warn' | 'alert'
}) {
  const valueTone =
    tone === 'alert'
      ? 'text-alert-soft'
      : tone === 'warn'
      ? 'text-clay-500'
      : 'text-ink-700'
  return (
    <div className="cc-card p-6">
      <div className="flex items-center gap-2 text-ink-300 mb-4">
        <AlertTriangle size={14} strokeWidth={1.5} />
        <span className="cc-kicker">{label}</span>
      </div>
      <div className={`num text-[40px] leading-none tracking-[-0.02em] mb-1.5 ${valueTone}`}>
        {value.toLocaleString('pt-BR')}
      </div>
      <div className="text-[11.5px] font-mono text-ink-400 leading-relaxed">{caption}</div>
    </div>
  )
}

function formatHour(iso: string): string {
  try {
    const d = new Date(iso)
    return `${String(d.getUTCHours()).padStart(2, '0')}:00`
  } catch {
    return iso.slice(11, 16)
  }
}

function formatDay(iso: string): string {
  // "2026-04-21" → "21/04"
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
}

function isWeekend(iso: string): boolean {
  try {
    const d = new Date(iso + 'T00:00:00Z')
    const wd = d.getUTCDay()
    return wd === 0 || wd === 6
  } catch {
    return false
  }
}

// ─── Page ────────────────────────────────────────────────────────

export default async function ErrorsPage() {
  const summary = await loadSummary()

  if (!summary) {
    return (
      <>
        <PageHeader
          kicker="Ops · erros"
          title="O que {accent}, onde, quantas vezes."
          accent="falha"
          lede="Agregado de eventos tipo *.failed / *.rejected / *.error / *.exception das últimas 24h / 7d / 30d."
        />
        <div className="cc-card mh-edge-alert p-8 text-center">
          <p className="font-display text-[22px] text-ink-700 mb-2">
            Não foi possível carregar<em className="text-clay-400 not-italic">.</em>
          </p>
          <p className="text-[13.5px] text-ink-400">
            A RPC <code className="text-[12px] text-ink-700">admin_errors_summary</code> falhou.
            Confira os logs do Postgres ou recarregue a página.
          </p>
          <p className="mono-label mt-3">rpc · admin_errors_summary</p>
        </div>
      </>
    )
  }

  const { totals, top_types, per_hour_24h, per_day_30d, recent } = summary

  // Tone for the 24h counter — any errors in the last day bumps tone.
  const tone24 = totals.t24 === 0 ? 'quiet' : totals.t24 < 5 ? 'warn' : 'alert'
  const tone7 = totals.t7 === 0 ? 'quiet' : totals.t7 < 20 ? 'warn' : 'alert'
  const tone30 = totals.t30 === 0 ? 'quiet' : 'warn'

  // Build top-10 data for HorizontalBars with links to filtered /ops/events.
  const topBarsData = top_types.map((t) => ({
    label: t.event_type,
    value: t.c30,
    secondary: `${t.c24}h · ${t.c7}d`,
    href: `/ops/events?type=${encodeURIComponent(t.event_type)}`,
  }))

  // Per-hour sparkline data — just the counts array.
  const sparkData = per_hour_24h.map((p) => p.count)
  const hasHourly = sparkData.some((c) => c > 0)

  // Per-day MiniBars data with weekend shading.
  const dayBars = per_day_30d.map((p) => ({
    label: formatDay(p.day),
    value: p.count,
    color: isWeekend(p.day) ? 'var(--chart-muted)' : undefined,
  }))

  return (
    <>
      <PageHeader
        kicker="Ops · erros"
        title="O que {accent}, onde, quantas vezes."
        accent="falha"
        lede="Eventos tipo *.failed / *.rejected / *.error / *.exception / *.denied / *.timeout agregados no event_log. Atualiza a cada page load."
      />

      {/* Totals row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <TotalCard
          label="Últimas 24h"
          value={totals.t24}
          caption={
            totals.t24 === 0
              ? 'nenhuma falha registrada'
              : totals.t24 === 1
              ? '1 falha registrada'
              : `${totals.t24} falhas registradas`
          }
          tone={tone24}
        />
        <TotalCard
          label="Últimos 7 dias"
          value={totals.t7}
          caption={
            totals.t7 === 0
              ? 'semana limpa'
              : `média ${(totals.t7 / 7).toFixed(1)}/dia`
          }
          tone={tone7}
        />
        <TotalCard
          label="Últimos 30 dias"
          value={totals.t30}
          caption={
            totals.t30 === 0
              ? 'mês limpo'
              : `média ${(totals.t30 / 30).toFixed(1)}/dia`
          }
          tone={tone30}
        />
      </div>

      {/* Top 10 types + per-hour sparkline side by side on desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 mb-8">
        <section className="cc-card p-6">
          <div className="flex items-baseline justify-between mb-5 flex-wrap gap-2">
            <div>
              <p className="cc-kicker mb-1">Top 10 · 30 dias</p>
              <h2 className="font-display text-[22px] text-ink-700 leading-tight">
                Mais frequentes<em className="text-clay-400 not-italic">.</em>
              </h2>
            </div>
            <span className="cc-badge-meta">
              <Hash size={11} strokeWidth={1.5} /> event_type
            </span>
          </div>
          {top_types.length === 0 ? (
            <p className="text-[13px] text-ink-400 py-8 text-center">
              Nenhuma falha em 30 dias. Se persistir por semanas, confira se os serviços
              emitem <code className="text-[11px] text-ink-700">*.failed</code>.
            </p>
          ) : (
            <HorizontalBars data={topBarsData} color="bg-alert-soft" maxRows={10} />
          )}
        </section>

        <section className="cc-card p-6 flex flex-col">
          <div className="mb-4">
            <p className="cc-kicker mb-1">Últimas 24h</p>
            <h2 className="font-display text-[18px] text-ink-700 leading-tight">
              Por hora<em className="text-clay-400 not-italic">.</em>
            </h2>
          </div>
          <div className="flex-1 flex items-end">
            <Sparkline
              data={sparkData}
              width={300}
              height={88}
              color={hasHourly ? 'var(--chart-alert)' : 'var(--chart-empty)'}
              fill="var(--chart-alert-soft)"
              filled
              className="w-full"
            />
          </div>
          <div className="flex items-center justify-between mt-3 text-[10.5px] font-mono text-ink-400">
            <span>{per_hour_24h[0] ? formatHour(per_hour_24h[0].hour) : '—'}</span>
            <span>{hasHourly ? `${Math.max(...sparkData)} pico` : 'zero'}</span>
            <span>agora</span>
          </div>
        </section>
      </div>

      {/* Per-day bar chart 30d */}
      <section className="cc-card p-6 mb-8">
        <div className="flex items-baseline justify-between mb-5 flex-wrap gap-2">
          <div>
            <p className="cc-kicker mb-1">Últimos 30 dias</p>
            <h2 className="font-display text-[22px] text-ink-700 leading-tight">
              Falhas por dia<em className="text-clay-400 not-italic">.</em>
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="cc-badge-meta">
              <span className="inline-block w-2 h-2 rounded-sm" style={{ background: 'var(--chart-alert)' }} /> dia útil
            </span>
            <span className="cc-badge-meta">
              <span className="inline-block w-2 h-2 rounded-sm" style={{ background: 'var(--chart-muted)' }} /> fim de semana
            </span>
          </div>
        </div>
        <MiniBars data={dayBars} color="var(--chart-alert)" width={880} height={96} minimal className="w-full" />
      </section>

      {/* Recent errors list */}
      <section className="cc-card p-6">
        <div className="flex items-baseline justify-between mb-5 flex-wrap gap-2">
          <div>
            <p className="cc-kicker mb-1">Cru</p>
            <h2 className="font-display text-[22px] text-ink-700 leading-tight">
              Últimos 20 eventos<em className="text-clay-400 not-italic">.</em>
            </h2>
          </div>
          <Link href="/ops/events" className="cc-btn-ghost !py-1.5 !text-[12px]">
            Ver no feed de eventos
            <ArrowRight size={13} strokeWidth={1.5} />
          </Link>
        </div>

        {recent.length === 0 ? (
          <p className="text-[13px] text-ink-400 py-8 text-center">
            Nenhum evento de falha nos últimos 30 dias.
          </p>
        ) : (
          <ul className="divide-y divide-cc-border -mx-6">
            {recent.map((e) => {
              const reason =
                (e.payload && typeof e.payload === 'object'
                  ? ((e.payload as Record<string, unknown>).reason ??
                     (e.payload as Record<string, unknown>).decision ??
                     (e.payload as Record<string, unknown>).email ??
                     '')
                  : '') + ''
              return (
                <li key={e.id} className="mh-row px-6 py-3 flex items-center gap-3 group">
                  <span className="w-2 h-2 rounded-full bg-alert-soft shrink-0" aria-hidden />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <code className="text-[12.5px] text-ink-700 truncate">
                        {e.event_type}
                      </code>
                      <span className="text-[10.5px] text-ink-300 font-mono">
                        {e.source_service}
                      </span>
                      {reason ? (
                        <span className="text-[11.5px] text-ink-400 truncate">
                          · {reason}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-[11px] font-mono text-ink-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={10} strokeWidth={1.5} />
                        {formatDistanceToNow(new Date(e.created_at), {
                          addSuffix: true,
                          locale: ptBR,
                        })}
                      </span>
                      {e.actor_id ? (
                        <span className="inline-flex items-center gap-1">
                          <User size={10} strokeWidth={1.5} />
                          {e.actor_id.slice(0, 8)}
                        </span>
                      ) : null}
                      {e.correlation_id ? (
                        <Link
                          href={`/ops/events?correlation=${e.correlation_id}`}
                          className="hover:text-sage-600 transition-colors inline-flex items-center gap-1"
                        >
                          <Hash size={10} strokeWidth={1.5} />
                          {e.correlation_id.slice(0, 8)}
                        </Link>
                      ) : null}
                    </div>
                  </div>
                  <Link
                    href={`/ops/events?type=${encodeURIComponent(e.event_type)}`}
                    className="text-ink-300 hover:text-ink-700 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity duration-mh-fast"
                    aria-label={`Filtrar por ${e.event_type}`}
                  >
                    <ArrowRight size={14} strokeWidth={1.5} />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}
