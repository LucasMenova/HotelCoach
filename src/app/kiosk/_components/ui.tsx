'use client'

/**
 * Primitivas visuais do quiosque — vidro sobre petróleo, toque grande
 * (alvos ≥ 64 px), Fraunces para títulos e Inter para leitura.
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { AlertCircle, Check, FlaskConical, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'mob-card border border-white/10 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.7)]',
        className,
      )}
    >
      {children}
    </div>
  )
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; icon?: ReactNode }

export function PrimaryButton({ children, className, loading, icon, disabled, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'mob-btn-primary inline-flex min-h-[68px] items-center justify-center gap-3 !px-8 !py-4 text-[21px] tracking-[-0.01em]',
        'disabled:pointer-events-none disabled:opacity-40 active:scale-[0.98]',
        className,
      )}
    >
      {loading ? <Loader2 size={22} strokeWidth={1.5} className="animate-spin" /> : null}
      {children}
      {!loading && icon ? icon : null}
    </button>
  )
}

export function SecondaryButton({ children, className, loading, icon, disabled, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'mob-btn-secondary inline-flex min-h-[64px] items-center justify-center gap-3 !px-7 !py-4 font-sans text-[18px]',
        'disabled:pointer-events-none disabled:opacity-40 active:scale-[0.98] transition-transform duration-mh-fast ease-mh',
        className,
      )}
    >
      {loading ? <Loader2 size={20} strokeWidth={1.5} className="animate-spin" /> : icon}
      {children}
    </button>
  )
}

export function GhostButton({ children, className, icon, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        'inline-flex min-h-[52px] items-center gap-2 rounded-full px-5 font-sans text-[16px] text-mob-marfim-muted',
        'transition-colors duration-mh-fast ease-mh hover:text-bone-100 disabled:opacity-40',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  )
}

export function Kicker({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('mob-kicker', className)}>{children}</p>
}

export function Title({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h1 className={cn('font-display text-[38px] leading-[1.04] tracking-[-0.025em] text-bone-100 sm:text-[48px]', className)}>
      {children}
    </h1>
  )
}

export function Lead({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('font-sans text-[18px] leading-relaxed text-mob-marfim-muted', className)}>{children}</p>
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-[18px] border border-clay-300/30 bg-clay-400/10 px-5 py-4 font-sans text-[17px] text-clay-100 animate-scale-in"
    >
      <AlertCircle size={22} strokeWidth={1.5} className="mt-0.5 shrink-0 text-clay-300" />
      <span>{children}</span>
    </div>
  )
}

export function Field({
  label,
  hint,
  invalid,
  children,
  className,
}: {
  label: string
  hint?: string
  invalid?: boolean
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cn('block', className)}>
      <span className={cn('mob-kicker mb-2 block', invalid && '!text-clay-300')}>{label}</span>
      {children}
      {hint ? <span className="mt-1.5 block font-sans text-[13px] text-mob-marfim-soft">{hint}</span> : null}
    </label>
  )
}

export const inputCls =
  'mob-input !min-h-[64px] !rounded-[18px] !px-5 !py-4 !text-[22px] tracking-[-0.005em] placeholder:!text-bone-100/30'

export function DemoBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-clay-300/30 bg-clay-400/10 px-3.5 py-1.5 font-sans text-[13px] text-clay-100">
      <FlaskConical size={14} strokeWidth={1.5} />
      {label}
    </span>
  )
}

export type StepDef = { key: string; label: string }

export function Stepper({ steps, current, vertical }: { steps: StepDef[]; current: string; vertical?: boolean }) {
  const idx = Math.max(0, steps.findIndex((s) => s.key === current))
  if (vertical) {
    return (
      <ol className="space-y-1">
        {steps.map((s, i) => {
          const done = i < idx
          const now = i === idx
          return (
            <li key={s.key} className="flex items-center gap-3 py-2">
              <span
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-[12px] transition-colors duration-mh-base ease-mh',
                  done && 'bg-sage-300/20 text-sage-200',
                  now && 'bg-clay-400 text-white shadow-[0_8px_22px_-10px_rgba(217,98,28,0.9)]',
                  !done && !now && 'border border-white/15 text-bone-100/40',
                )}
              >
                {done ? <Check size={15} strokeWidth={1.5} /> : String(i + 1).padStart(2, '0')}
              </span>
              <span className={cn('font-sans text-[16px]', now ? 'text-bone-100' : done ? 'text-mob-marfim-muted' : 'text-bone-100/40')}>
                {s.label}
              </span>
            </li>
          )
        })}
      </ol>
    )
  }
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="mob-kicker">
          {String(idx + 1).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}
        </span>
        <span className="font-sans text-[14px] text-bone-100">{steps[idx]?.label}</span>
      </div>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((s, i) => (
          <span
            key={s.key}
            className={cn(
              'h-1.5 rounded-full transition-colors duration-mh-slow ease-mh',
              i < idx ? 'bg-sage-300/70' : i === idx ? 'bg-clay-400' : 'bg-white/10',
            )}
          />
        ))}
      </div>
    </div>
  )
}
