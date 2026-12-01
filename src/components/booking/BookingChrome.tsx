'use client'

/**
 * Moldura white-label das superfícies do hóspede (motor, gestão da reserva):
 * o hotel é o protagonista — logo/selo e nome na barra, cor de destaque nos
 * CTAs (com texto de contraste garantido), identificação do fornecedor no
 * rodapé (CDC / Decreto 7.962) e o produto só como "Reservas por".
 */
import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { CalendarCheck } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { Logo } from '@/components/layout/Logo'
import { onColor, safeAccent } from '@/lib/booking/format'

/** Variáveis que re-tematizam .cc-btn-primary e o foco com a cor do hotel. */
export function accentVars(hex: string | null | undefined): CSSProperties {
  const accent = safeAccent(hex)
  const n = parseInt(accent.slice(1), 16)
  const dk = (c: number) => Math.max(0, Math.round(c * 0.88))
  const hover = `#${[dk((n >> 16) & 255), dk((n >> 8) & 255), dk(n & 255)].map((c) => c.toString(16).padStart(2, '0')).join('')}`
  const rgb = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
  return {
    ['--color-action' as string]: accent,
    ['--color-action-hover' as string]: hover,
    ['--color-on-action' as string]: onColor(accent),
    ['--color-focus' as string]: `rgba(${rgb}, 0.32)`,
    ['--book-accent' as string]: accent,
    ['--book-accent-rgb' as string]: rgb,
  }
}

export function HotelSeal({ name, logoUrl, size = 32 }: { name: string; logoUrl?: string | null; size?: number }) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full bg-bone-50 object-contain ring-1 ring-ink-700/10"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span className="mh-seal shrink-0" style={{ width: size, height: size, fontSize: Math.round(size / 2) }} aria-hidden>
      {name.trim().charAt(0).toUpperCase() || 'H'}
    </span>
  )
}

export function BookingTopbar({
  slug,
  name,
  logoUrl,
  children,
}: {
  slug: string
  name: string
  logoUrl?: string | null
  children?: ReactNode
}) {
  const { tt } = useTheme()
  return (
    <header className="mh-topbar sticky top-0 z-30">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link href={`/book/${slug}`} className="flex min-w-0 items-center gap-3">
          <HotelSeal name={name} logoUrl={logoUrl} />
          <span className="truncate font-display text-[17px] text-ink-700">{name}</span>
        </Link>
        <nav className="flex shrink-0 items-center gap-1" aria-label={tt('book.nav.label', 'Seções')}>
          {children}
          <Link href={`/book/${slug}/manage`} className="cc-btn-ghost !px-3 !py-1.5 !text-xs">
            <CalendarCheck size={14} strokeWidth={1.5} />
            <span className="hidden sm:inline">{tt('book.nav.myBooking', 'Minha reserva')}</span>
          </Link>
        </nav>
      </div>
    </header>
  )
}

export type LegalInfo = {
  name: string
  legalName?: string | null
  cnpj?: string | null
  cadastur?: string | null
  address?: string | null
  phone?: string | null
  email?: string | null
}

export function BookingFooter({ legal }: { legal: LegalInfo }) {
  const { tt } = useTheme()
  const id = [legal.legalName, legal.cnpj && `CNPJ ${legal.cnpj}`, legal.cadastur && `Cadastur ${legal.cadastur}`]
    .filter(Boolean)
    .join(' · ')
  const contact = [legal.address, legal.phone, legal.email].filter(Boolean).join(' · ')
  return (
    <footer className="mx-auto mt-20 max-w-6xl px-4 pb-28 sm:px-6 lg:pb-10">
      <div className="mh-rule mb-6" />
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className="font-display text-[17px] text-ink-700">{legal.name}</p>
          {id && <p className="mono-label break-words normal-case tracking-[0.02em]">{id}</p>}
          {contact && <p className="text-xs leading-relaxed text-ink-400">{contact}</p>}
          <p className="text-xs text-ink-400">
            {tt('book.footer.secure', 'Pagamento processado com segurança. Seus dados são usados só para a reserva (LGPD).')}{' '}
            <Link href="/privacy" className="underline decoration-bone-300 underline-offset-2 hover:text-ink-700">
              {tt('book.footer.privacy', 'Privacidade')}
            </Link>
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2.5">
          <span className="mono-label">{tt('book.footer.poweredBy', 'Reservas por')}</span>
          <Logo size="sm" />
        </span>
      </div>
    </footer>
  )
}

/** Estado vazio de página inteira (hotel inexistente, não publicado, link inválido). */
export function BookingNotice({
  icon,
  kicker,
  title,
  description,
  meta,
  action,
}: {
  icon: ReactNode
  kicker: string
  title: string
  description?: string
  meta?: string
  action?: ReactNode
}) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-10 p-6">
      <div className="glass-strong liquid-edge w-full max-w-md rounded-[28px] p-8 text-center">
        <span className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-bone-100 text-ink-500 ring-1 ring-inset ring-ink-700/10">
          {icon}
        </span>
        <p className="kicker mb-2">{kicker}</p>
        <h1 className="font-display text-[30px] leading-tight tracking-[-0.02em] text-ink-700">{title}</h1>
        {description && <p className="mt-2 text-sm text-ink-400">{description}</p>}
        {meta && <p className="mono-label mt-5 break-all">{meta}</p>}
        {action && <div className="mt-6 flex justify-center">{action}</div>}
      </div>
      <span className="inline-flex items-center gap-2.5">
        <span className="mono-label">Reservas por</span>
        <Logo size="sm" />
      </span>
    </div>
  )
}
