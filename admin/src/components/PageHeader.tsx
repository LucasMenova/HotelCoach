// Standardized page header. Every shell page starts with one of these —
// kicker + hero title (optionally with editorial italic accent) + lede.
// Actions slot is right-aligned on desktop.

export function PageHeader({
  kicker,
  title,
  accent,
  lede,
  actions,
}: {
  kicker?: React.ReactNode
  title: string
  /** Italic clay phrase inside the title, replaces `{accent}` token */
  accent?: string
  lede?: string
  actions?: React.ReactNode
}) {
  // Render the title with optional {accent} substitution
  const parts = accent && title.includes('{accent}') ? title.split('{accent}') : null

  return (
    <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-10">
      <div className="max-w-3xl">
        {kicker ? <p className="cc-kicker mb-3">{kicker}</p> : null}
        <h1 className="font-display text-cc-display-md text-ink-700 leading-[1.02]">
          {parts ? (
            <>
              {parts[0]}
              <em className="text-clay-300">{accent}</em>
              {parts[1]}
            </>
          ) : (
            title
          )}
        </h1>
        {lede ? (
          <p className="text-[14px] text-cc-text-muted mt-3 leading-relaxed">{lede}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-3 shrink-0">{actions}</div> : null}
    </div>
  )
}
