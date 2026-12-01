'use client'

/**
 * Campo de código TOTP (6 dígitos). Um único input — aceita colar e o
 * preenchimento automático do iOS/Android (autocomplete="one-time-code") —
 * desenhado como seis casas. Dispara onComplete ao chegar em 6 dígitos.
 */
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

type Props = {
  value: string
  onChange: (v: string) => void
  onComplete?: (v: string) => void
  disabled?: boolean
  autoFocus?: boolean
  invalid?: boolean
  id?: string
  label?: string
}

export function TotpCodeInput({ value, onChange, onComplete, disabled, autoFocus, invalid, id = 'totp-code', label = 'Código de 6 dígitos' }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  const digits = value.padEnd(6, ' ').slice(0, 6).split('')
  const activeIdx = Math.min(value.length, 5)

  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, '').slice(0, 6)
          onChange(next)
          if (next.length === 6) onComplete?.(next)
        }}
        className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
      />
      <div aria-hidden className="grid grid-cols-6 gap-2">
        {digits.map((d, i) => (
          <span
            key={i}
            className={cn(
              'flex h-14 items-center justify-center rounded-[14px] border font-mono text-[24px] tabular-nums text-ink-700',
              'bg-[var(--glass-tint,transparent)] transition-colors duration-mh-fast ease-mh',
              invalid
                ? 'border-alert-soft/60'
                : i === activeIdx && focused && !disabled
                  ? 'border-clay-400 ring-2 ring-clay-400/25'
                  : d.trim()
                    ? 'border-sage-500/40'
                    : 'border-bone-300',
              disabled && 'opacity-60',
            )}
          >
            {d.trim() || <span className="text-ink-300">·</span>}
          </span>
        ))}
      </div>
    </div>
  )
}
