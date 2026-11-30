// /engineering — platform health for the tech team.
// Errors, cron runs, DB size trend, event throughput, top event types,
// recent impersonations (security audit).

import Link from 'next/link'
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  HardDrive,
  Shield,
  XCircle,
} from 'lucide-react'
import { format, formatDistanceToNow } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { createServiceClient } from '@/lib/supabase-server'
import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { MiniBars } from '@/components/charts/MiniBars'
import { Sparkline } from '@/components/charts/Sparkline'
import { formatNumber } from '@/lib/dashboards'
import { prettyBytes } from '@/lib/entities'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type Dashboard = {
  topline: {
    errors_24h: number
    errors_7d: number
    events_today: number
    events_24h: number
    cron_runs_24h: number
    cron_failures_24h: number
    cron_last_run_at: string | null
    db_size_bytes: number
    db_size_pretty: string
    db_size_pct_free_tier: number
    event_log_rows: number
    impersonations_7d: number
  }
  error_series: Array<{ date: string; errors: number; total: number }>
  event_series: Array<{ date: string; events: number; services: number }>
  cron_history: Array<{
    jobname: string
    start_time: string
    end_time: string | null
    status: string
    return_message: string | null
    duration_seconds: number | null
  }>
  top_event_types: Array<{
    event_type: string
    source_service: string
    count: number
    actors: number
  }>
  tables_largest: Array<{
    table_name: string
    bytes: number
    size_pretty: string
    row_estimate: number
  }>
  impersonations: Array<{
    id: string
    started_at: string
    expires_at: string
    revoked_at: string | null
    ip: string | null
    admin_name: string | null
    target_name: string | null
    target_profile_id: string | null
  }>
}

async function loadDashboard(): Promise<Dashboard> {
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_engineering_dashboard')
  return (data ?? empty()) as Dashboard
}

function empty(): Dashboard {
  return {
    topline: {
      errors_24h: 0,
      errors_7d: 0,
      events_today: 0,
      events_24h: 0,
      cron_runs_24h: 0,
      cron_failures_24h: 0,
      cron_last_run_at: null,
      db_size_bytes: 0,
      db_size_pretty: '—',
      db_size_pct_free_tier: 0,
      event_log_rows: 0,
      impersonations_7d: 0,
    },
    error_series: [],
    event_series: [],
    cron_history: [],
    top_event_types: [],
    tables_largest: [],
    impersonations: [],
  }
}

export default async function EngineeringDashboardPage() {
  const d = await loadDashboard()
  const t = d.topline

  const largestMax = Math.max(...d.tables_largest.map((r) => r.bytes), 1)

  return (
    <>
      <PageHeader
        kicker="Tech"
        title="Engenharia {accent}."
        accent="em tempo real"
        lede="Erros últimas 24h, histórico de cron, throughput do event_log, tabelas maiores, crescimento da DB e trilha de impersonações. Supabase Free permite 500 MB — barra embaixo mostra quanto falta."
      />

      {/* Topline */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard
          icon={AlertCircle}
          label="Erros · 24h"
          value={formatNumber(t.errors_24h)}
          caption={`${formatNumber(t.errors_7d)} nos últimos 7d`}
          tone={t.errors_24h > 5 ? 'alert' : t.errors_24h > 0 ? 'attention' : 'passive'}
          tooltip={
            <>
              Eventos do <code>event_log</code> cujo <code>event_type</code> contém{' '}
              <strong>error</strong>, <strong>fail</strong>, <strong>exception</strong> ou{' '}
              <strong>rejected</strong> (ILIKE). Não é a mesma coisa que erros de HTTP — é
              sinalização explícita que os serviços emitem.
            </>
          }
        />
        <StatCard
          icon={Activity}
          label="Eventos · hoje"
          value={formatNumber(t.events_today)}
          caption={`${formatNumber(t.events_24h)} nas últimas 24h`}
          tooltip={
            <>
              Total de linhas no <code>event_log</code> desde{' '}
              <strong>00:00 UTC</strong> de hoje. O caption embaixo mostra o rolling de 24h
              (útil cedo da manhã quando “hoje” ainda é baixo).
            </>
          }
        />
        <StatCard
          icon={Clock}
          label="Cron · 24h"
          value={`${t.cron_runs_24h - t.cron_failures_24h}/${t.cron_runs_24h}`}
          caption={
            t.cron_failures_24h > 0
              ? `${t.cron_failures_24h} falharam`
              : 'todos sucesso'
          }
          tone={t.cron_failures_24h > 0 ? 'alert' : 'passive'}
          tooltip={
            <>
              Formato <strong>sucesso / total</strong>. Todos os jobs do{' '}
              <code>pg_cron</code> nas últimas 24h. Ex.: <code>4/5</code> = 4 de 5
              terminaram com status <code>succeeded</code>. Se falhar por 3+ execuções
              seguidas, aparece em <em>/insights</em>.
            </>
          }
        />
        <StatCard
          icon={Shield}
          label="Impersonações · 7d"
          value={formatNumber(t.impersonations_7d)}
          caption="auditoria"
          tone={t.impersonations_7d > 0 ? 'attention' : 'default'}
          tooltip={
            <>
              Quantas sessões de impersonação foram <strong>iniciadas</strong> nos últimos 7
              dias. Registro vem da tabela <code>impersonation_sessions</code>. Só admin
              pode impersonar e cada sessão requer motivo escrito (≥ 10 chars, gravado no
              event_log).
            </>
          }
        />
      </div>

      {/* DB size gauge */}
      <section className="cc-card p-6 mb-8">
        <div className="flex items-baseline justify-between mb-4">
          <div>
            <p className="cc-kicker mb-1">
              Supabase Free · 500 MB limit
              <InfoTip
                text={
                  <>
                    Tamanho total da database Postgres (todas as tabelas + índices +
                    toast). Medido com <code>pg_database_size()</code>. Supabase Free
                    permite <strong>500 MB</strong>. Quando passar, upgrade pro plano{' '}
                    <strong>Pro ($25/mês)</strong> = 8 GB. Zero downtime, 1 clique no
                    dashboard. Note: storage de <em>arquivos</em> (fotos de recibos, etc) é
                    um limite separado (1 GB no Free).
                  </>
                }
              />
            </p>
            <h2 className="font-display text-[22px] italic text-sage-600">
              Tamanho da database.
            </h2>
          </div>
          <div className="text-right">
            <p className="font-display text-[28px] text-ink-700 leading-none">
              {t.db_size_pretty}
            </p>
            <p className="text-[11px] font-mono text-bone-500 mt-1">
              {t.db_size_pct_free_tier}% do Free · {formatNumber(t.event_log_rows)} linhas no event_log
            </p>
          </div>
        </div>
        <div className="h-3 rounded-full bg-bone-100 overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${
              t.db_size_pct_free_tier > 90
                ? 'bg-clay-500'
                : t.db_size_pct_free_tier > 75
                ? 'bg-clay-400'
                : 'bg-sage-500'
            }`}
            style={{ width: `${Math.min(t.db_size_pct_free_tier, 100)}%` }}
          />
        </div>
        {t.db_size_pct_free_tier > 75 ? (
          <p className="text-[11.5px] font-mono text-clay-400 mt-3">
            Atenção: próximo do limite. Upgrade Pro ($25/mês) → 8 GB.
          </p>
        ) : null}
      </section>

      {/* Error + event series side-by-side */}
      <section className="cc-card p-6 mb-8">
        <div className="flex items-baseline justify-between mb-4">
          <div>
            <p className="cc-kicker mb-1">
              Últimos dias
              <InfoTip
                text={
                  <>
                    Dois gráficos lado-a-lado. <strong>Erros por dia</strong> = contagem de
                    eventos cujo tipo indica erro (14 dias). <strong>Throughput</strong> =
                    total de eventos emitidos por dia (30 dias). Hover numa barra mostra o
                    número exato + serviços ativos naquele dia.
                  </>
                }
              />
            </p>
            <h2 className="font-display text-[22px] italic text-clay-500">
              Erros vs. throughput.
            </h2>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-clay-400" />
              <span className="text-bone-500">erros · 14d</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sage-500" />
              <span className="text-bone-500">eventos · 30d</span>
            </span>
          </div>
        </div>
        <div className="grid lg:grid-cols-2 gap-5">
          <div>
            <p className="cc-kicker mb-2 text-clay-400">erros por dia</p>
            <MiniBars
              data={d.error_series.map((r) => ({
                label: `${r.date} · ${r.errors} erros / ${r.total} eventos`,
                value: r.errors,
              }))}
              height={80}
              color="#D9621C"
            />
          </div>
          <div>
            <p className="cc-kicker mb-2 text-sage-500">throughput diário</p>
            <MiniBars
              data={d.event_series.map((r) => ({
                label: `${r.date} · ${r.events} eventos · ${r.services} serviços`,
                value: r.events,
              }))}
              height={80}
              color="#1F5C5E"
            />
          </div>
        </div>
      </section>

      {/* Cron history */}
      <section className="mb-8">
        <div className="flex items-baseline gap-3 mb-4">
          <h2 className="font-display text-[22px] italic text-clay-500">Histórico de cron</h2>
          <span className="cc-kicker text-bone-500">últimas {d.cron_history.length}</span>
          <InfoTip
            text={
              <>
                Últimas 50 execuções de jobs agendados via <code>pg_cron</code>. Vem da
                tabela <code>cron.job_run_details</code> (schema do Postgres). Status{' '}
                <code>succeeded</code> = OK, qualquer outra coisa é falha. Duração em
                segundos entre <code>start_time</code> e <code>end_time</code>. “Console de
                cron →” abre a página pra disparar manual.
              </>
            }
          />
          <Link
            href="/ops/jobs"
            className="ml-auto text-[11px] font-mono text-bone-500 hover:text-ink-500"
          >
            console de cron →
          </Link>
        </div>
        {d.cron_history.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Sem execuções de cron registradas.
            </p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-cc-border bg-bone-50">
                  <th className="text-left px-4 py-2 cc-kicker">job</th>
                  <th className="text-left px-3 py-2 cc-kicker">status</th>
                  <th className="text-right px-3 py-2 cc-kicker">duração</th>
                  <th className="text-right px-3 py-2 cc-kicker">quando</th>
                  <th className="text-left px-3 py-2 cc-kicker">mensagem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cc-border">
                {d.cron_history.slice(0, 20).map((r, i) => {
                  const success = r.status === 'succeeded'
                  return (
                    <tr
                      key={`${r.jobname}-${r.start_time}-${i}`}
                      className="hover:bg-bone-50/60"
                    >
                      <td className="px-4 py-2 font-mono text-[11.5px] text-ink-500">
                        {r.jobname}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex items-center gap-1 text-[10.5px] font-mono px-1.5 py-0.5 rounded border ${
                            success
                              ? 'text-sage-600 bg-sage-50 border-sage-100'
                              : 'text-clay-500 bg-clay-50 border-clay-200'
                          }`}
                        >
                          {success ? (
                            <CheckCircle2 size={10} strokeWidth={1.5} />
                          ) : (
                            <XCircle size={10} strokeWidth={1.5} />
                          )}
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-right text-bone-500">
                        {r.duration_seconds !== null ? `${r.duration_seconds}s` : '—'}
                      </td>
                      <td
                        className="px-3 py-2 font-mono text-right text-bone-500"
                        title={format(new Date(r.start_time), 'PPpp', { locale: ptBR })}
                      >
                        {formatDistanceToNow(new Date(r.start_time), {
                          addSuffix: true,
                          locale: ptBR,
                        })}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-ink-500 truncate max-w-[240px]">
                        {r.return_message ?? '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Tables largest + Top event types */}
      <div className="grid lg:grid-cols-2 gap-4 mb-8">
        <section className="cc-card p-6">
          <div className="flex items-baseline gap-3 mb-4">
            <HardDrive size={13} strokeWidth={1.5} className="text-ink-300" />
            <h3 className="font-display text-[18px] italic text-sage-600">Maiores tabelas</h3>
            <InfoTip
              text={
                <>
                  Top 10 tabelas do schema <code>public</code> por{' '}
                  <code>pg_total_relation_size</code> (inclui índices + toast). “Linhas est.”
                  é <code>reltuples</code> — estimativa rápida do Postgres, imprecisa mas
                  zero custo. Clique no nome pra abrir o grid da tabela.
                </>
              }
              align="right"
            />
          </div>
          {d.tables_largest.length === 0 ? (
            <p className="text-[13px] text-cc-text-muted italic text-center py-6">sem dados</p>
          ) : (
            <ol className="space-y-2.5">
              {d.tables_largest.map((t) => {
                const pct = (t.bytes / largestMax) * 100
                return (
                  <li key={t.table_name}>
                    <div className="flex items-baseline gap-3 text-[12px] mb-1">
                      <Link
                        href={`/entities/${encodeURIComponent(t.table_name)}`}
                        className="font-mono text-ink-500 truncate flex-1 hover:text-sage-600"
                      >
                        {t.table_name}
                      </Link>
                      <span className="text-[10.5px] font-mono text-bone-500">
                        {formatNumber(t.row_estimate < 0 ? 0 : t.row_estimate)} linhas est.
                      </span>
                      <span className="font-mono tabular-nums text-ink-700">{t.size_pretty}</span>
                    </div>
                    <div className="h-1 rounded-full bg-bone-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-sage-500 transition-[width] duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </section>

        <section className="cc-card p-6">
          <div className="flex items-baseline gap-3 mb-4">
            <Activity size={13} strokeWidth={1.5} className="text-ink-300" />
            <h3 className="font-display text-[18px] italic text-clay-500">
              Top event types · 30d
            </h3>
            <InfoTip
              text={
                <>
                  Os 20 <code>event_type</code> mais frequentes nos últimos 30 dias.{' '}
                  <strong>Atores</strong> = perfis únicos que emitiram aquele evento. Clique
                  no tipo pra abrir o feed de eventos filtrado. Útil pra saber o que
                  realmente está acontecendo no sistema.
                </>
              }
              align="right"
            />
          </div>
          {d.top_event_types.length === 0 ? (
            <p className="text-[13px] text-cc-text-muted italic text-center py-6">sem dados</p>
          ) : (
            <ul className="divide-y divide-cc-border">
              {d.top_event_types.slice(0, 10).map((e, i) => (
                <li
                  key={`${e.event_type}-${e.source_service}-${i}`}
                  className="py-2 flex items-baseline gap-3"
                >
                  <span className="cc-num text-[12px] text-bone-500 w-6">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <Link
                    href={`/ops/events?q=${encodeURIComponent(e.event_type)}`}
                    className="font-mono text-[12px] text-ink-500 flex-1 min-w-0 truncate hover:text-sage-600"
                  >
                    {e.event_type}
                  </Link>
                  <span className="text-[10.5px] font-mono text-bone-500">
                    {e.source_service}
                  </span>
                  <span className="font-mono tabular-nums text-ink-700 min-w-[60px] text-right">
                    {formatNumber(e.count)}
                  </span>
                  <span className="text-[10.5px] font-mono text-bone-500 min-w-[70px] text-right">
                    {e.actors} atores
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Impersonation audit */}
      <section>
        <div className="flex items-baseline gap-3 mb-4">
          <Shield size={14} strokeWidth={1.5} className="text-ink-300" />
          <h2 className="font-display text-[22px] italic text-ink-500">
            Impersonações recentes
          </h2>
          <span className="cc-kicker text-bone-500">{d.impersonations.length}</span>
          <InfoTip
            text={
              <>
                Trilha de auditoria das últimas 20 sessões de impersonação. Status{' '}
                <strong>ativa</strong> = cookie ainda válido e janela não expirou.{' '}
                <strong>encerrada</strong> = admin clicou “Voltar”.{' '}
                <strong>expirada</strong> = passou do <code>expires_at</code> sem
                encerramento manual. Cada início/fim emite evento no <code>event_log</code>.
              </>
            }
            align="right"
          />
        </div>
        {d.impersonations.length === 0 ? (
          <div className="cc-card p-6 text-center">
            <p className="text-[13px] text-cc-text-muted italic">
              Nenhuma impersonação nos últimos 20 registros.
            </p>
          </div>
        ) : (
          <div className="cc-card overflow-hidden">
            <ul className="divide-y divide-cc-border">
              {d.impersonations.map((s) => {
                const active = !s.revoked_at && new Date(s.expires_at) > new Date()
                return (
                  <li key={s.id} className="px-5 py-2.5 flex items-baseline gap-3 flex-wrap">
                    <span className="font-mono text-[11px] text-bone-500 min-w-[140px]">
                      {format(new Date(s.started_at), 'dd MMM HH:mm', { locale: ptBR })}
                    </span>
                    <span className="text-[12px] text-ink-500">
                      {s.admin_name ?? '—'}
                    </span>
                    <span className="text-[11px] text-bone-500">impersonou</span>
                    {s.target_profile_id ? (
                      <Link
                        href={`/users/${encodeURIComponent(s.target_profile_id)}`}
                        className="text-[12px] text-ink-700 hover:text-sage-600"
                      >
                        {s.target_name ?? '—'}
                      </Link>
                    ) : (
                      <span className="text-[12px] text-ink-700">{s.target_name ?? '—'}</span>
                    )}
                    <span className="ml-auto text-[11px] font-mono text-bone-500">
                      {s.ip ?? '—'}
                    </span>
                    {active ? (
                      <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded border text-clay-500 bg-clay-50 border-clay-100">
                        ativa
                      </span>
                    ) : s.revoked_at ? (
                      <span className="text-[10.5px] font-mono text-bone-500">encerrada</span>
                    ) : (
                      <span className="text-[10.5px] font-mono text-bone-500">expirada</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </section>
    </>
  )
}

function StatCard({
  icon: Icon,
  label,
  value,
  caption,
  tone = 'default',
  tooltip,
}: {
  icon: typeof Activity
  label: string
  value: string
  caption?: string
  tone?: 'default' | 'attention' | 'passive' | 'alert'
  tooltip?: React.ReactNode
}) {
  const toneClass =
    tone === 'alert'
      ? 'text-clay-400'
      : tone === 'attention'
      ? 'text-clay-300'
      : tone === 'passive'
      ? 'text-sage-500'
      : 'text-ink-700'
  return (
    <div className="cc-card p-6">
      <div className="flex items-center gap-2 text-ink-300 mb-3">
        <Icon size={13} strokeWidth={1.5} />
        <span className="cc-kicker">
          {label}
          {tooltip ? <InfoTip text={tooltip} /> : null}
        </span>
      </div>
      <p className={`font-display text-[32px] leading-none ${toneClass}`}>{value}</p>
      {caption ? (
        <p className="text-[11.5px] font-mono text-bone-500 mt-2">{caption}</p>
      ) : null}
    </div>
  )
}
