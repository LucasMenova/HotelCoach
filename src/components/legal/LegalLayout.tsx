'use client'

/**
 * LegalLayout — wrapper editorial pras páginas /privacy e /terms.
 *
 * Mobius Hotel · Design System v3: wrapper transparente (a aurora do fundo
 * aparece), topbar de vidro com o lockup Möbius, sumário em vidro e
 * tipografia do sistema (Fraunces nos títulos, Inter no corpo, JetBrains
 * Mono em metadata). Helpers pra copy estruturada: LegalSection,
 * LegalParagraph, LegalCallout, LegalTable, LegalList.
 *
 * Não usa nada do (app)/layout — é página pública, sem sidebar/header
 * de operação. Tom editorial, sem flashy. O corpo do texto fica direto
 * sobre a aurora (sem blur em superfícies longas — custo de GPU).
 */
import Link from 'next/link'
import { ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import { Logo } from '@/components/layout/Logo'
import { Reveal } from '@/components/fx/Motion'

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
    <div className="relative min-h-screen">
      {/* Topbar de vidro — lockup Möbius + voltar */}
      <header className="mh-topbar sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-5 md:px-10 py-3.5 flex items-center justify-between gap-4">
          <Link href="/" className="opacity-90 hover:opacity-100 transition-opacity duration-mh-fast" aria-label="Mobius Hotel · início">
            <Logo size="sm" animated />
          </Link>
          <Link href="/" className="cc-btn-ghost !px-3 !py-1.5 !text-xs">
            <ArrowLeft size={14} strokeWidth={1.5} />
            Voltar
          </Link>
        </div>
      </header>

      <article className="max-w-3xl mx-auto px-5 md:px-10 py-12 md:py-20">
        {/* Hero */}
        <Reveal>
          <header className="mb-12 md:mb-16">
            <p className="kicker mb-4">Documento legal · v{version}</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[38px] md:text-[56px]">
              {title}
            </h1>
            {subtitle && <p className="mt-4 max-w-xl text-[15px] md:text-mh-body-l text-ink-400">{subtitle}</p>}
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <span className="cc-badge-meta font-mono uppercase tracking-[0.08em]">vigente desde {effectiveDate}</span>
              <span className="cc-badge-meta font-mono uppercase tracking-[0.08em]">versão {version}</span>
            </div>
          </header>
        </Reveal>

        {/* Sumário */}
        {toc && toc.length > 0 && (
          <Reveal delay={0.1}>
            <nav aria-label="Sumário" className="card-luxury p-5 md:p-6 mb-14">
              <p className="kicker mb-4">Sumário</p>
              <ol className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                {toc.map((item, i) => (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      className="group -mx-2 flex items-baseline gap-3 rounded-[10px] px-2 py-1.5 text-sm text-ink-600 transition-colors duration-mh-fast hover:bg-sage-500/[0.07] hover:text-sage-600"
                    >
                      <span className="font-mono text-[11px] text-ink-300 tabular-nums group-hover:text-sage-500">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="flex-1">{item.label}</span>
                      <ArrowUpRight
                        size={12}
                        strokeWidth={1.5}
                        className="shrink-0 self-center opacity-0 transition-opacity duration-mh-fast group-hover:opacity-100"
                      />
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          </Reveal>
        )}

        {/* Corpo */}
        <div className="prose-domus space-y-12">{children}</div>

        {/* Rodapé */}
        <footer className="mt-20">
          <div className="cc-rule mb-8" />
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1.5">
              <p className="mono-label">versão {version} · documento controlado</p>
              <p className="font-mono text-[11px] tracking-[0.04em] text-ink-300">
                responsável: encarregado de dados · dpo@menova.tech
              </p>
            </div>
            <Logo size="sm" />
          </div>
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
    <section id={id} className="scroll-mt-24">
      <h2 className="font-display text-ink-700 leading-[1.08] tracking-[-0.02em] text-[24px] md:text-mh-display-m mb-5">
        {title}
      </h2>
      <div className="space-y-4 text-[15px] text-ink-600 leading-[1.7]">{children}</div>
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
  const cls =
    'space-y-2 pl-6 marker:text-ink-300 ' + (ordered ? 'list-decimal marker:font-mono marker:text-[12px]' : 'list-disc')
  return ordered ? (
    <ol className={cls}>{items.map((it, i) => <li key={i} className="pl-1">{it}</li>)}</ol>
  ) : (
    <ul className={cls}>{items.map((it, i) => <li key={i} className="pl-1">{it}</li>)}</ul>
  )
}

export function LegalCallout({
  kind = 'note',
  children,
}: {
  kind?: 'note' | 'warning'
  children: ReactNode
}) {
  const rule = kind === 'warning' ? 'border-l-clay-400' : 'border-l-sage-500'
  return (
    <div
      className={`glass-subtle my-5 rounded-[14px] border-l-2 ${rule} px-5 py-4 text-[14px] leading-relaxed text-ink-600`}
    >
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
    <div className="card-luxury my-6 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-bone-200">
              {columns.map((c, i) => (
                <th key={i} className="mono-label text-left font-medium px-4 py-3 whitespace-nowrap">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri} className="border-b border-bone-200 last:border-b-0">
                {row.map((cell, ci) => (
                  <td key={ci} className="px-4 py-3 align-top text-ink-600 leading-relaxed">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
