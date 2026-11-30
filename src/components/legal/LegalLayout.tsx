'use client'

/**
 * LegalLayout — wrapper editorial pras páginas /privacy e /terms.
 *
 * Aplica brand Mobius Hotel (Fraunces + Inter + bone/ink/sage), oferece
 * navegação por seções, e helpers pra renderizar copy estruturada
 * (LegalSection, LegalParagraph, LegalCallout, LegalTable, LegalList).
 *
 * Não usa nada do (app)/layout — é página pública, sem sidebar/header
 * de operação. Tom editorial UHNW, sem flashy.
 */
import Link from 'next/link'
import { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Logo } from '@/components/layout/Logo'

export function LegalLayout({
  title,
  subtitle,
  version,
  effectiveDate,
  toc,
  children,
}: {
  title: string
  subtitle?: string
  version: string
  effectiveDate: string
  toc?: Array<{ id: string; label: string }>
  children: ReactNode
}) {
  return (
    <div className="min-h-screen bg-bone-50">
      {/* Header editorial — Fraunces wordmark + back link */}
      <header className="border-b border-bone-200 bg-bone-50/95 backdrop-blur-[2px] sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-6 md:px-10 py-4 flex items-center justify-between">
          <Link href="/" className="opacity-90 hover:opacity-100 transition-opacity">
            <Logo size="sm" />
          </Link>
          <Link
            href="/"
            className="text-xs text-ink-500 hover:text-ink-700 transition-colors inline-flex items-center gap-1.5"
          >
            <ArrowLeft size={12} strokeWidth={1.5} />
            voltar
          </Link>
        </div>
      </header>

      <article className="max-w-3xl mx-auto px-6 md:px-10 py-10 md:py-16">
        {/* Hero */}
        <header className="mb-12 md:mb-16">
          <p className="text-[11px] uppercase tracking-[0.16em] text-ink-400 font-mono mb-3">
            Documento legal · v{version}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.02em] text-[36px] md:text-[44px] mb-2">
            {title}
          </h1>
          {subtitle && (
            <p className="text-sm md:text-base text-ink-500 italic">{subtitle}</p>
          )}
          <p className="text-[11px] text-ink-400 font-mono mt-4">
            vigente a partir de {effectiveDate}
          </p>
        </header>

        {/* Table of contents */}
        {toc && toc.length > 0 && (
          <nav className="card-luxury p-5 mb-12">
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3">
              Sumário
            </p>
            <ol className="space-y-1.5">
              {toc.map((item, i) => (
                <li key={item.id} className="text-sm">
                  <a
                    href={`#${item.id}`}
                    className="text-ink-600 hover:text-sage-700 transition-colors inline-flex items-baseline gap-3"
                  >
                    <span className="font-mono text-[11px] text-ink-400 tabular-nums">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    {item.label}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}

        {/* Body */}
        <div className="prose-domus space-y-8">{children}</div>

        {/* Footer */}
        <footer className="mt-16 pt-8 border-t border-bone-200 text-[11px] text-ink-400 font-mono space-y-1">
          <p>versão {version} · documento controlado</p>
          <p>responsável: encarregado de dados · dpo@menova.tech</p>
        </footer>
      </article>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Primitivos de composição
// ─────────────────────────────────────────────────────────────────

export function LegalSection({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="font-display text-ink-700 leading-[1.1] tracking-[-0.015em] text-[22px] md:text-[28px] mb-4">
        {title}
      </h2>
      <div className="space-y-3 text-[15px] text-ink-600 leading-[1.65]">
        {children}
      </div>
    </section>
  )
}

export function LegalParagraph({ children }: { children: ReactNode }) {
  return <p>{children}</p>
}

export function LegalList({
  items,
  ordered = false,
}: {
  items: ReactNode[]
  ordered?: boolean
}) {
  const cls = 'space-y-1.5 pl-6 ' + (ordered ? 'list-decimal' : 'list-disc')
  return ordered ? (
    <ol className={cls}>{items.map((it, i) => <li key={i}>{it}</li>)}</ol>
  ) : (
    <ul className={cls}>{items.map((it, i) => <li key={i}>{it}</li>)}</ul>
  )
}

export function LegalCallout({
  kind = 'note',
  children,
}: {
  kind?: 'note' | 'warning'
  children: ReactNode
}) {
  const cls =
    kind === 'warning'
      ? 'border-l-4 border-l-clay-400 bg-clay-50/40'
      : 'border-l-4 border-l-sage-400 bg-sage-50/40'
  return (
    <div className={`${cls} px-4 py-3 my-4 text-[14px] text-ink-600 italic rounded-r-md`}>
      {children}
    </div>
  )
}

export function LegalTable({
  columns,
  rows,
}: {
  columns: string[]
  rows: ReactNode[][]
}) {
  return (
    <div className="overflow-x-auto my-6">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-bone-300">
            {columns.map((c, i) => (
              <th
                key={i}
                className="text-left text-[11px] uppercase tracking-[0.12em] text-ink-500 font-medium px-3 py-2.5"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} className="border-b border-bone-100">
              {row.map((cell, ci) => (
                <td key={ci} className="px-3 py-3 align-top text-ink-600">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
