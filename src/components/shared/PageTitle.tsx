// PageTitle — unified H1 treatment for every page.
// Brand book §4 typography. Responsive sizes scale through breakpoints
// using the brand book's discrete display scale:
//
//   mobile           → 22px heading (cc-display-sm-ish)
//   tablet (md:)     → cc-display-sm (26px)
//   desktop (lg:)    → cc-display-md (40px)
//
// HeroGreeting stays reserved for owner/staff home greetings where the
// hero goes bigger (cc-display-md → cc-display-lg at md+).
//
// Composition:
//   <PageTitle
//     kicker="Operações · estoque"
//     title="Tudo em {accent}."
//     accent="ordem"
//     subtitle="18 itens · 3 críticos"
//     actions={<Button>Novo item</Button>}
//   />
//
// Accent substitution mirrors the admin's PageHeader — the {accent}
// token in `title` becomes an italic clay-400 phrase inline.

import clsx from 'clsx'

interface PageTitleProps {
  kicker?: React.ReactNode
  title: string
  /** Italic clay phrase inside the title, replaces `{accent}` token */
  accent?: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}

export function PageTitle({
  kicker,
  title,
  accent,
  subtitle,
  actions,
  className,
}: PageTitleProps) {
  const parts = accent && title.includes('{accent}') ? title.split('{accent}') : null

  return (
    <header
      className={clsx(
        'flex flex-col md:flex-row md:items-end md:justify-between gap-4',
        className,
      )}
    >
      <div className="min-w-0 max-w-3xl">
        {kicker ? <p className="cc-kicker mb-3">{kicker}</p> : null}
        <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">
          {parts ? (
            <>
              {parts[0]}
              <em className="text-clay-400 not-italic font-medium">{accent}</em>
              {parts[1]}
            </>
          ) : (
            title
          )}
        </h1>
        {subtitle ? (
          <p className="text-[13px] md:text-[14px] text-cc-text-muted mt-2 md:mt-3 leading-relaxed">
            {subtitle}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex items-center gap-3 shrink-0 flex-wrap">{actions}</div>
      ) : null}
    </header>
  )
}
