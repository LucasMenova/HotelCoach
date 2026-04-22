import { Placeholder } from '@/components/Placeholder'

export default function LogsPage() {
  return (
    <Placeholder
      kicker="Ops · logs"
      title="Edge functions, {accent} detalhe."
      accent="em"
      lede="Proxy read-only pra logs das 5 Edge Functions via Supabase Admin API."
      phase="Fase 1b"
      features={[
        'Seletor de função (identity · finance-intel · operations · wellness · platform)',
        'Último 1h / 24h / 7d com auto-refresh a cada 30s',
        'Filtro por status code e método',
        'Request → response drill-down',
        'Export CSV de logs filtrados',
      ]}
    />
  )
}
