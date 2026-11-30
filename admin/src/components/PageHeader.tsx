// Cabeçalho padrão de página — kicker mono + título display Fraunces em
// petróleo (com trecho ember opcional via token {accent}) + lede.
// Ações alinhadas à direita no desktop. Mesmo tratamento do PageTitle do
// app principal, um degrau menor (ferramenta interna, mais densa).

export function PageHeader({
  kicker,
  title,
  accent,
  lede,
  actions,
}: {
  kicker?: React.ReactNode
  title: string
  /** Trecho em ember dentro do título, substitui o token `{accent}` */
  accent?: string
  lede?: string
  actions?: React.ReactNode
}) {
  const parts = accent && title.includes('{accent}') ? title.split('{accent}') : null

  return (
    <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-9">
      <div className="min-w-0 max-w-3xl">
        {kicker ? <p className="kicker mb-3">{kicker}</p> : null}
        <h1 className="font-display text-ink-700 leading-[1.04] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-[40px]">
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
        {lede ? (
          <p className="text-[13.5px] text-ink-400 mt-3 leading-relaxed max-w-2xl">{lede}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-3 shrink-0 flex-wrap">{actions}</div> : null}
    </header>
  )
}
