// /tools/sql — SQL console for the tech team.
//
// SELECT-only (enforced server-side in admin_run_query RPC), 5s
// statement timeout, max 1000 rows. All executions are logged as
// sql.executed events for audit. Saved queries are shared across
// admins (stored in admin_saved_queries).

import { PageHeader } from '@/components/PageHeader'
import { InfoTip } from '@/components/InfoTip'
import { SqlConsole } from './SqlConsole'
import { createServerClient } from '@/lib/supabase-server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

async function loadQueries() {
  const supabase = createServerClient()
  const { data } = await supabase
    .from('admin_saved_queries')
    .select('id, name, description, sql, created_at')
    .order('created_at', { ascending: false })
  return (data ?? []) as Array<{
    id: string
    name: string
    description: string | null
    sql: string
    created_at: string
  }>
}

export default async function SqlPage() {
  const queries = await loadQueries()

  return (
    <>
      <PageHeader
        kicker={
          <>
            Ferramentas · SQL
            <InfoTip
              text={
                <>
                  <strong>SELECT-only.</strong> Palavras-chave como{' '}
                  <code>DROP/DELETE/UPDATE/INSERT/ALTER/TRUNCATE/GRANT/CREATE</code> são
                  bloqueadas server-side. Queries têm <strong>timeout de 5 segundos</strong>
                  , limite de <strong>1000 linhas</strong>, e todas as execuções ficam
                  gravadas no <code>event_log</code> como <code>sql.executed</code> (com
                  texto da query) pra auditoria.
                </>
              }
            />
          </>
        }
        title="SELECT direto, {accent}."
        accent="com rede"
        lede="Ad-hoc query runner pra tech team. Pra escritas (INSERT/UPDATE/DELETE), use o SQL Editor do Supabase dashboard — aqui é só leitura segura."
      />
      <SqlConsole initialQueries={queries} />
    </>
  )
}
