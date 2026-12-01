// /product — product analytics for the tech + product team.
// Single RPC: admin_product_dashboard(). Shows DAU/WAU/MAU,
// stickiness, activation funnel, weekly retention cohort, feature
// adoption (event_types trending), new signups over time.

import Link from 'next/link'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Minus,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { MiniBars } from '@/components/charts/MiniBars'
import { Sparkline } from '@/components/charts/Sparkline'
import { CohortGrid, type CohortRow } from '@/components/charts/CohortGrid'
import { formatNumber } from '@/lib/dashboards'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Dashboard = {
  topline: {
    dau: number
    wau: number
    mau: number
    dau_delta: number
    wau_delta: number
    mau_delta: number
    stickiness: number
    new_signups_30d: number
    new_signups_7d: number
    total_profiles: number
    total_properties: number
    activation_rate_7d: number
  }
  dau_series: Array<{ date: string; dau: number; events: number }>
  feature_adoption: Array<{
    event_type: string
    source_service: string
    last_7d: number
    prev_7d: number
    actors_7d: number
  }>
  activation_funnel: Array<{ step: string; label: string; count: number }>
  retention_cohort: CohortRow[]
  new_signup_series: Array<{ date: string; count: number }>
}

async function loadDashboard(): Promise<Dashboard> {
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_product_dashboard')
  return (data ?? empty()) as Dashboard
}

function empty(): Dashboard {
  return {
    topline: {
      dau: 0,
      wau: 0,
      mau: 0,
      dau_delta: 0,
      wau_delta: 0,
      mau_delta: 0,
      stickiness: 0,
      new_signups_30d: 0,
      new_signups_7d: 0,
      total_profiles: 0,
      total_properties: 0,
      activation_rate_7d: 0,
    },
    dau_series: [],
    feature_adoption: [],
    activation_funnel: [],
    retention_cohort: [],
    new_signup_series: [],
  }
}

export default async function ProductDashboardPage() {
  const d = await loadDashboard()
  const t = d.topline

  const funnelMax = Math.max(...d.activation_funnel.map((s) => s.count), 1)

  return (
    <>
      <PageHeader
        kicker="Tech + product"
        title="Como o app {accent}."
        accent="é usado"
        lede="Métricas de produto pra tech team: engajamento diário, ativação de novos perfis, retenção por cohort, features subindo e caindo. Dados do event_log."
      />

      {/* Engagement topline */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <EngagementCard
          label="DAU"
          value={t.dau}
          delta={t.dau_delta}
          caption="vs. dia anterior"
          tooltip={
            <>
              <strong>Daily Active Users.</strong> Perfis únicos que emitiram pelo menos 1
              evento no <em>event_log</em> nas últimas 24h. O número no card grande é{' '}
              <code>COUNT DISTINCT actor_id</code>. Bom pra medir engajamento do dia.
            </>
          }
        />
        <EngagementCard
          label="WAU"
          value={t.wau}
          delta={t.wau_delta}
          caption="vs. 7d anteriores"
          tooltip={
            <>
              <strong>Weekly Active Users.</strong> Perfis únicos ativos nos últimos 7 dias.
              Tipicamente &gt; DAU porque acumula usuários que não vêm todo dia mas vêm toda
              semana.
            </>
          }
        />
        <EngagementCard
          label="MAU"
          value={t.mau}
          delta={t.mau_delta}
          caption="vs. 30d anteriores"
          tooltip={
            <>
              <strong>Monthly Active Users.</strong> Perfis únicos ativos nos últimos 30 dias.
              É o indicador mais inflado — inclui todo mundo que apareceu pelo menos 1 vez no
              mês.
            </>
          }
        />
        <EngagementCard
          label="Stickiness"
          value={t.stickiness}
          suffix="%"
          caption="DAU / MAU"
          tone={t.stickiness > 20 ? 'passive' : t.stickiness > 10 ? 'default' : 'attention'}
          deltaHidden
          tooltip={
            <>
              <strong>DAU ÷ MAU × 100.</strong> Mede o quão “viciante” é o produto.{' '}
              <strong>20%+</strong> indica uso recorrente diário. <strong>10%</strong> = usam
              mensalmente mas raramente no dia-a-dia. Métrica-ouro do Facebook (anos 2010) pra
              pensar retenção.
            </>
          }
        />
      </div>

      {/* DAU time series */}
      <section className="cc-card p-6 mb-10">
        <div className="flex items-baseline justify-between mb-4">
          <div>
            <p className="cc-kicker mb-1">
              Engajamento diário · 30d
              <InfoTip
                text={
                  <>
                    Cada barra = nº de <strong>atores únicos</strong> que emitiram evento
                    naquele dia. Hover na barra pra ver a contagem exata + total de eventos
                    daquele dia. Altura da barra normalizada pelo pico do período.
                  </>
                }
              />
            </p>
            <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">
              Atores únicos por dia<em className="text-clay-400 not-italic">.</em>
            </h2>
          </div>
          <span className="text-[11px] font-mono text-ink-400 tabular-nums">
            {d.dau_series.reduce((s, r) => s + r.events, 0)} eventos totais
          </span>
        </div>
        <MiniBars
          data={d.dau_series.map((r) => ({
            label: `${r.date} · ${r.dau} atores · ${r.events} eventos`,
            value: r.dau,
          }))}
          height={100}
          color="var(--chart-brand)"
          className="w-full"
        />
      </section>

      {/* Activation funnel */}
      <div className="grid lg:grid-cols-2 gap-4 mb-10">
        <section className="cc-card p-6">
          <div className="flex items-baseline gap-3 mb-4">
            <UserPlus size={13} strokeWidth={1.5} className="text-ink-300" />
            <p className="cc-kicker">
              Funil de ativação · novos perfis 30d
              <InfoTip
                text={
                  <>
                    Acompanha os perfis criados nos últimos 30 dias e mostra em qual passo do
                    onboarding cada um está.{' '}
                    <strong>Perfil criado</strong> = total signups.{' '}
                    <strong>Membership</strong> = foi adicionado a pelo menos 1 propriedade.{' '}
                    <strong>Primeiro evento</strong> = emitiu qualquer evento desde o signup.{' '}
                    <strong>Ativo na 1ª semana</strong> = emitiu evento nos primeiros 7 dias
                    após criar conta. O número ao lado (“X% do passo anterior”) é a taxa de
                    conversão.
                  </>
                }
              />
            </p>
          </div>
          <ol className="space-y-3">
            {d.activation_funnel.map((s, i) => {
              const pct = funnelMax > 0 ? (s.count / funnelMax) * 100 : 0
              const prevCount = i > 0 ? d.activation_funnel[i - 1].count : funnelMax
              const stepPct = prevCount > 0 ? (s.count / prevCount) * 100 : 0
              return (
                <li key={s.step}>
                  <div className="flex items-baseline gap-3 mb-1.5 text-[13px]">
                    <span className="font-mono text-[11px] text-ink-300 w-6 tabular-nums">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="flex-1 text-ink-700">{s.label}</span>
                    {i > 0 ? (
                      <span className="text-[10.5px] font-mono text-ink-400 tabular-nums">
                        {Math.round(stepPct)}% do passo anterior
                      </span>
                    ) : null}
                    <span className="num text-[20px] text-ink-700 min-w-[2ch] text-right">
                      {s.count}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full mh-track overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sage-500 transition-[width] duration-mh-slow ease-mh"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </li>
              )
            })}
          </ol>
          <p className="text-[11px] font-mono text-ink-400 mt-4 pt-3 border-t border-cc-border">
            Taxa de ativação 7d:{' '}
            <span className="text-ink-700">{t.activation_rate_7d}%</span>
          </p>
        </section>

        <section className="cc-card p-6">
          <div className="flex items-baseline gap-3 mb-4">
            <Users size={13} strokeWidth={1.5} className="text-ink-300" />
            <p className="cc-kicker">
              Novos perfis · 30d
              <InfoTip
                text={
                  <>
                    Conta <code>profiles.created_at</code> dos últimos 30 dias. A sparkline
                    mostra a distribuição diária — picos revelam campanhas/lançamentos,
                    vales são dias mortos.
                  </>
                }
              />
            </p>
          </div>
          <div className="flex items-baseline gap-4 mb-4">
            <p className="num text-[44px] leading-none tracking-[-0.02em] text-ink-700">
              {t.new_signups_30d}
            </p>
            <Sparkline
              data={d.new_signup_series.map((s) => s.count)}
              width={140}
              height={38}
              color="var(--chart-brand)"
              title="Novos perfis por dia · 30d"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 text-[12px]">
            <div>
              <p className="cc-kicker mb-1">últimos 7d</p>
              <p className="font-mono text-ink-700">{t.new_signups_7d}</p>
            </div>
            <div>
              <p className="cc-kicker mb-1">total no app</p>
              <p className="font-mono text-ink-700">
                {formatNumber(t.total_profiles)} perfis
              </p>
            </div>
          </div>
          <div className="mt-5 pt-4 border-t border-cc-border text-[11.5px] font-mono text-ink-400">
            {t.total_properties} propriedades ativas
          </div>
        </section>
      </div>

      {/* Retention cohort */}
      <section className="cc-card p-6 mb-10">
        <div className="flex items-baseline justify-between mb-5">
          <div>
            <p className="cc-kicker mb-1">
              Retenção · cohort semanal
              <InfoTip
                text={
                  <>
                    <strong>Grade de retenção por cohort.</strong> Cada linha agrupa perfis
                    criados na mesma semana (cohort). Cada coluna (W0, W1, W2…) mostra
                    quantos <strong>desse cohort</strong> voltaram a emitir evento naquela
                    semana após o signup.
                    <br />
                    <br />
                    Exemplo: linha <code>2026-03-30 / size 5</code> + coluna W2 = 2 (40%)
                    significa: dos 5 perfis criados na semana de 30/mar, 2 estavam ativos
                    duas semanas depois. Verdigris escuro = retenção alta, claro =
                    retenção baixa, ponto = zero.
                  </>
                }
                align="right"
              />
            </p>
            <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">
              Quem fica depois da 1ª semana<em className="text-clay-400 not-italic">.</em>
            </h2>
          </div>
          <span className="text-[11px] font-mono text-ink-400">
            {d.retention_cohort.length} cohorts
          </span>
        </div>
        <CohortGrid data={d.retention_cohort} />
        <p className="text-[11px] font-mono text-ink-400 mt-4">
          W0 = semana de signup. Células mostram % do cohort ativo naquela semana.
        </p>
      </section>

      {/* Feature adoption */}
      <section>
        <div className="flex items-baseline gap-3 mb-4">
          <Activity size={14} strokeWidth={1.5} className="text-ink-300" />
          <h2 className="font-display text-[22px] text-ink-700 tracking-[-0.015em]">
            Adoção de features · 7d vs. 7d anteriores
          </h2>
          <span className="cc-kicker">
            {d.feature_adoption.length} tipos de evento
          </span>
          <InfoTip
            text={
              <>
                Cada linha é um <code>event_type</code> (ex: <code>expense.registered</code>
                , <code>ticket.opened</code>). Mostra quantas vezes foi emitido nos últimos 7
                dias vs. na semana anterior, e quantos perfis únicos emitiram. Seta{' '}
                <strong>↑ verdigris</strong> = feature crescendo. <strong>↓ brick</strong> =
                caindo — pode ser regressão ou desuso. Ordenado por contagem dos últimos 7d.
              </>
            }
            align="right"
          />
        </div>
        {d.feature_adoption.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-ink-400">Sem atividade ainda.</p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="mh-thead">
                  <th className="text-left px-4 py-2.5 cc-kicker">event_type</th>
                  <th className="text-left px-3 py-2.5 cc-kicker">serviço</th>
                  <th className="text-right px-3 py-2.5 cc-kicker">7d</th>
                  <th className="text-right px-3 py-2.5 cc-kicker">prev 7d</th>
                  <th className="text-right px-3 py-2.5 cc-kicker">δ</th>
                  <th className="text-right px-3 py-2.5 cc-kicker">atores 7d</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cc-border">
                {d.feature_adoption.map((f) => {
                  const delta = f.last_7d - f.prev_7d
                  const pct =
                    f.prev_7d > 0
                      ? Math.round(((f.last_7d - f.prev_7d) / f.prev_7d) * 100)
                      : f.last_7d > 0
                      ? 100
                      : 0
                  const Arrow = delta > 0 ? ArrowUp : delta < 0 ? ArrowDown : Minus
                  const toneClass =
                    delta > 0
                      ? 'text-sage-600'
                      : delta < 0
                      ? 'text-alert-soft'
                      : 'text-ink-300'
                  return (
                    <tr key={`${f.event_type}-${f.source_service}`} className="mh-row">
                      <td className="px-4 py-2 font-mono text-[11.5px] text-ink-700">
                        {f.event_type}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-ink-400">
                        {f.source_service}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-right text-ink-700">
                        {f.last_7d}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-right text-ink-400">
                        {f.prev_7d}
                      </td>
                      <td className={`px-3 py-2 font-mono tabular-nums text-right ${toneClass}`}>
                        <span className="inline-flex items-center gap-1 justify-end">
                          <Arrow size={11} strokeWidth={1.5} />
                          {pct > 0 ? '+' : ''}
                          {pct}%
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-right text-ink-500">
                        {f.actors_7d}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}

function EngagementCard({
  label,
  value,
  delta,
  suffix,
  caption,
  tone = 'default',
  deltaHidden = false,
  tooltip,
}: {
  label: string
  value: number
  delta?: number
  suffix?: string
  caption: string
  tone?: 'default' | 'attention' | 'passive'
  deltaHidden?: boolean
  tooltip?: React.ReactNode
}) {
  const toneClass =
    tone === 'attention'
      ? 'text-clay-500'
      : tone === 'passive'
      ? 'text-sage-500'
      : 'text-ink-700'

  const DeltaArrow =
    delta === undefined || delta === 0 ? null : delta > 0 ? TrendingUp : TrendingDown
  const deltaTone =
    delta === undefined
      ? 'text-ink-400'
      : delta > 0
      ? 'text-sage-600'
      : delta < 0
      ? 'text-alert-soft'
      : 'text-ink-400'

  return (
    <div className="cc-card p-6">
      <p className="cc-kicker mb-3">
        {label}
        {tooltip ? <InfoTip text={tooltip} /> : null}
      </p>
      <p className={`num text-[44px] leading-none tracking-[-0.02em] ${toneClass}`}>
        {value}
        {suffix ? <span className="text-[20px] ml-0.5 text-ink-300">{suffix}</span> : null}
      </p>
      {!deltaHidden && delta !== undefined ? (
        <p className={`text-[11.5px] font-mono mt-2 inline-flex items-center gap-1 ${deltaTone}`}>
          {DeltaArrow ? <DeltaArrow size={11} strokeWidth={1.5} /> : null}
          {delta > 0 ? '+' : ''}
          {delta} {caption}
        </p>
      ) : (
        <p className="text-[11.5px] font-mono text-ink-400 mt-2">{caption}</p>
      )}
    </div>
  )
}
