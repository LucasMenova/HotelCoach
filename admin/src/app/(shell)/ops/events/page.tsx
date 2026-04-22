// Live event feed — subscribes to event_log INSERTs via Supabase
// Realtime. Backfills the last 100 rows on mount. Filter bar for
// source_service + event_type.
//
// Rendered as a client component because Realtime requires a
// persistent WebSocket connection.

import { PageHeader } from '@/components/PageHeader'
import { EventFeed } from './EventFeed'
import { createServiceClient } from '@/lib/supabase-server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

async function loadInitialEvents() {
  const svc = createServiceClient()
  const { data } = await svc.rpc('admin_recent_events', { p_limit: 100 })
  return (data ?? []) as Array<{
    id: string
    event_type: string
    source_service: string
    property_id: string | null
    actor_id: string | null
    actor_role: string | null
    entity_type: string | null
    entity_id: string | null
    payload: unknown
    correlation_id: string | null
    created_at: string
  }>
}

async function loadSourceOptions(): Promise<string[]> {
  const svc = createServiceClient()
  const { data } = await svc.from('event_log').select('source_service').limit(500)
  const set = new Set<string>()
  for (const row of data ?? []) {
    if (row.source_service) set.add(row.source_service)
  }
  return Array.from(set).sort()
}

export default async function EventsPage() {
  const [initial, sources] = await Promise.all([
    loadInitialEvents(),
    loadSourceOptions(),
  ])

  return (
    <>
      <PageHeader
        kicker="Ops · live"
        title="Tudo que {accent} agora."
        accent="acontece"
        lede="Stream direto do event_log via Supabase Realtime. Novos eventos aparecem no topo; clique em qualquer linha pra expandir o payload."
      />
      <EventFeed initialEvents={initial} sources={sources} />
    </>
  )
}
