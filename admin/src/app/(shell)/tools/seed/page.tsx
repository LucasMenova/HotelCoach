// /tools/seed — seed demo data into a property for testing dashboards.

import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { SeedForm } from './SeedForm'
import { loadPropertyOptions } from '@/lib/dashboards'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function SeedPage() {
  const properties = await loadPropertyOptions()
  return (
    <>
      <PageHeader
        kicker={
          <>
            Ferramentas · seed
            <InfoTip
              text={
                <>
                  Popula uma propriedade com eventos + despesas + tickets fake, útil pra ver
                  os dashboards <em>/product</em>, <em>/insights</em> e{' '}
                  <em>/engineering</em> com dados. <strong>Dry-run padrão</strong>: mostra
                  quanto ia inserir sem tocar no banco. Bloqueia execução em propriedades
                  com <code>status=prod</code>.
                </>
              }
            />
          </>
        }
        title="Demo data, {accent} estragar real."
        accent="sem"
        lede="Gera N dias de histórico sintético de expenses, maintenance_tickets e event_log pra uma propriedade. IDs começam com 'exp_seed_' / 'tkt_seed_' pra serem removíveis depois."
      />
      <SeedForm properties={properties} />
    </>
  )
}
