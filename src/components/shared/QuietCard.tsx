'use client'

// QuietCard — o cartão "quiet" do Mobius Hotel: petróleo profundo com
// luz verdigris/ember (classe `cc-card-quiet`). Aparece quando a seção não
// tem nada a mostrar — uma frase calma em vez de "sem dados".
// Ex.: "A casa está em silêncio."
//
// Composição: kicker mono em marfim translúcido, manchete Fraunces em
// marfim, acento opcional em ember claro, linha de apoio discreta.

import clsx from 'clsx'

interface QuietCardProps {
  kicker?: string              // e.g. "Nada requer você"
  headline: string             // e.g. "A casa está"
  /** Italic clay accent after headline, e.g. "em silêncio." */
  accent?: string
  subline?: string             // e.g. "Fernanda está de plantão."
  className?: string
}

export function QuietCard({ kicker, headline, accent, subline, className }: QuietCardProps) {
  return (
    <div
      className={clsx(
        'cc-card-quiet p-7 text-bone-100',
        className,
      )}
    >
      {kicker ? (
        <p className="mob-kicker mb-3">{kicker}</p>
      ) : null}
      <p className="font-display text-[26px] leading-[1.15] tracking-[-0.02em] text-bone-50">
        {headline}
        {accent ? <em className="text-clay-300 ml-1.5">{accent}</em> : null}
      </p>
      {subline ? (
        <p className="text-[13px] text-mob-marfim-muted mt-4 leading-relaxed">{subline}</p>
      ) : null}
    </div>
  )
}
