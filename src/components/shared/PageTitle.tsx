// PageTitle — H1 único de cada página · Mobius Hotel Design System v3.
// Kicker mono (.kicker) + título display Fraunces em petróleo, escala
// responsiva:
//
//   mobile        → 28px
//   tablet (md:)  → 34px
//   desktop (lg:) → 44px (mh-display-l)
//
// HeroGreeting fica reservado pras saudações (owner/staff), que vão maior.
//
// Composição:
//   <PageTitle
//     kicker="Operações · estoque"
//     title="Tudo em {accent}."
//     accent="ordem"
//     subtitle="18 itens · 3 críticos"
//     actions={<Button>Novo item</Button>}
//   />
//
// O token {accent} em `title` vira um trecho em ember inline.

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
        {kicker ? <p className="kicker mb-3">{kicker}</p> : null}
        <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-mh-display-l">
          {parts ? (
            <>
              {parts[0]}
              <em className="text-clay-400 not-italic">{accent}</em>
              {parts[1]}
            </>
          ) : (
            title
          )}
        </h1>
        {subtitle ? (
          <p className="text-[13px] md:text-mh-body text-ink-400 mt-2 md:mt-3 leading-relaxed">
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
