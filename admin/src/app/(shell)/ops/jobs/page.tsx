// /ops/jobs — cron console. Reads the `admin_cron_jobs_view` created in
// migration 012 (pg_cron schedule + last run overlay). "Run now" button
// proxies to /api/cron/run which invokes the platform edge function with
// the internal key; no secrets touch the browser.

import { PageHeader } from '@/components/PageHeader'
import { createServiceClient } from '@/lib/supabase-server'
import { JobsTable, type JobRow } from './JobsTable'

export const dynamic = 'force-dynamic'
export const revalidate = 0

async function loadJobs(): Promise<JobRow[]> {
  const svc = createServiceClient()
  const { data } = await svc
    .from('admin_cron_jobs_view')
    .select('*')
    .order('jobid', { ascending: true })
  return (data ?? []) as JobRow[]
}

export default async function JobsPage() {
  const jobs = await loadJobs()

  return (
    <>
      <PageHeader
        kicker="Ops · agendados"
        title="Os que rodam {accent} você."
        accent="sem"
        lede="pg_cron + pg_net chamando as Edge Functions. Dispara manualmente ou deixa acontecer nos horários abaixo."
      />
      <JobsTable initialJobs={jobs} />
    </>
  )
}
