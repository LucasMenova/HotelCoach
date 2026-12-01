'use client'

/**
 * Peças compartilhadas da Central de receita (Design System v3 Liquid Glass):
 * formatação BRL/datas, segmentado em vidro, KPI tile, pílulas e drivers.
 */
import type { ReactNode } from 'react'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { CountUp } from '@/components/fx/Motion'
import type { RmsDriver } from '@/lib/revenue/types'

export function formatBRL(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—'
  return Number(v).toLocaleString(getBcpLocaleNow(), {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  })
}

export function formatPct(v: number | null | undefined, digits = 0, signed = false): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  const s = n.toLocaleString(getBcpLocaleNow(), { maximumFractionDigits: digits, minimumFractionDigits: digits })
  return `${signed && n > 0 ? '+' : ''}${s}%`
}

/** "12/12 sex" a partir de AAAA-MM-DD (sem fuso). */
export function formatDay(ymd: string, withWeekday = true): string {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const base = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
  if (!withWeekday) return base
  const wk = dt.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' }).replace('.', '')
  return `${base} ${wk}`
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const dt = new Date(iso)
  return `${dt.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })} ${dt.toLocaleTimeString(
    getBcpLocaleNow(),
    { hour: '2-digit', minute: '2-digit' },
  )}`
}

export function todayYmd(offsetDays = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const SEG_BTN =
  'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
export const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
export const SEG_OFF = 'text-ink-400 hover:text-ink-700'

export function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode; count?: number; dot?: string }[]
  label: string
  className?: string
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn('glass-subtle inline-flex flex-wrap items-center gap-1 rounded-[22px] p-1', className)}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(SEG_BTN, value === o.value ? SEG_ON : SEG_OFF)}
        >
          {o.dot && <span className={cn('h-1.5 w-1.5 rounded-full', o.dot)} aria-hidden />}
          {o.label}
          {o.count !== undefined && <span className="font-mono tabular-nums text-ink-400">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function KpiTile({
  icon,
  label,
  value,
  format,
  hint,
  tone = 'neutral',
  text,
}: {
  icon: ReactNode
  label: string
  value?: number | null
  format?: (n: number) => string
  hint?: string
  tone?: 'neutral' | 'attention' | 'good'
  text?: string
}) {
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span
          className={cn(
            'shrink-0',
            tone === 'attention' ? 'text-clay-500' : tone === 'good' ? 'text-sage-600' : 'text-ink-300',
          )}
        >
          {icon}
        </span>
      </div>
      <div className="mt-3 font-display text-[30px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
        {text !== undefined ? text : value === null || value === undefined ? '—' : <CountUp value={value} format={format} />}
      </div>
      {hint && <div className="mono-label mt-2.5 truncate">{hint}</div>}
    </div>
  )
}

export function Pill({ tone, children }: { tone: 'up' | 'down' | 'neutral' | 'alert' | 'brand'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'text-[10.5px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1 shrink-0 whitespace-nowrap',
        tone === 'up' && 'bg-sage-50 border-sage-200 text-sage-700',
        tone === 'down' && 'bg-clay-50 border-clay-200 text-clay-600',
        tone === 'neutral' && 'bg-bone-100 border-bone-200 text-ink-500',
        tone === 'alert' && 'bg-status-alert-soft border-status-alert-border text-status-alert-text',
        tone === 'brand' && 'bg-sage-500/10 border-sage-300 text-sage-700',
      )}
    >
      {children}
    </span>
  )
}

/** Barras divergentes dos drivers (impacto em pontos percentuais). */
export function DriverBars({ drivers }: { drivers: RmsDriver[] }) {
  const max = Math.max(5, ...drivers.map((d) => Math.abs(Number(d.impact_pct) || 0)))
  return (
    <ul className="space-y-2">
      {drivers.map((d) => {
        const v = Number(d.impact_pct) || 0
        const w = `${Math.round((Math.abs(v) / max) * 50)}%`
        return (
          <li key={d.key} className="grid grid-cols-[minmax(0,1fr)_96px_44px] items-center gap-3">
            <div className="min-w-0">
              <div className="text-[12px] text-ink-700 truncate">{d.label}</div>
              <div className="text-[11px] text-ink-400 leading-snug">{d.detail}</div>
            </div>
            <div className="relative h-1.5 rounded-full bg-ink-700/[0.06] dark:bg-bone-100/10" aria-hidden>
              <span className="absolute left-1/2 top-[-2px] h-[10px] w-px bg-ink-300/60" />
              {v !== 0 && (
                <span
                  className={cn('absolute top-0 h-full rounded-full', v > 0 ? 'left-1/2 bg-sage-500' : 'right-1/2 bg-clay-400')}
                  style={{ width: w }}
                />
              )}
            </div>
            <span
              className={cn(
                'font-mono text-[11px] tabular-nums text-right',
                v > 0 ? 'text-sage-600' : v < 0 ? 'text-clay-500' : 'text-ink-300',
              )}
            >
              {v === 0 ? '0' : formatPct(v, 1, true)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-ink-400">{hint}</span>}
    </label>
  )
}

export function SectionHead({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <h2 className="kicker">{title}</h2>
      <div className="flex-1 cc-rule" />
      {meta && <span className="mono-label">{meta}</span>}
      {action}
    </div>
  )
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn('rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10', className)} />
}

/** Mensagens das RPCs (códigos) em PT-BR. */
export function rpcErrorLabel(code: string | undefined | null): string {
  switch (code) {
    case 'forbidden':
      return 'Sem permissão para esta ação.'
    case 'outside_limits':
      return 'Preço fora do piso ou do teto do tipo de quarto.'
    case 'change_too_large':
      return 'Variação acima de 50% sobre a tarifa vigente.'
    case 'not_pending':
      return 'Esta recomendação já foi decidida.'
    case 'expired':
      return 'A data já passou.'
    case 'no_rate_plan':
      return 'Cadastre um plano tarifário ativo antes de aplicar.'
    case 'already_reverted':
      return 'Esta mudança já foi desfeita.'
    case 'past_date':
      return 'Não é possível desfazer em data passada.'
    case 'duplicate_name':
      return 'Já existe um concorrente com esse nome.'
    case 'too_many_competitors':
      return 'Máximo de 12 concorrentes ativos.'
    case 'invalid_price':
      return 'Preço inválido.'
    case 'invalid_date':
      return 'Data fora da janela permitida.'
    case 'no_direct_price':
      return 'Sem tarifa direta para esta data.'
    case 'invalid_event':
      return 'Revise nome, datas e impacto do evento.'
    default:
      return 'Não foi possível concluir. Tente de novo em um momento.'
  }
}
