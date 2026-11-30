'use client'

// Jobs table with "Run now" actions. Status is pulled from the
// `admin_cron_jobs_view` overlay (pg_cron + last run).

import { useState, useTransition } from 'react'
import { formatDistanceToNow, format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { Play, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import clsx from 'clsx'

export type JobRow = {
  jobid: number
  jobname: string
  schedule: string
  command: string
  active: boolean
  last_run_at: string | null
  last_status: string | null
  last_message: string | null
}

// Maps cron job names → endpoint slug que a edge function platform
// espera. Sincronizado com migration 010 (criação) + 037 (rebrand).
// Mantemos os nomes legados como fallback caso o ambiente não tenha
// recebido a 037 ainda.
const JOB_ENDPOINT_MAP: Record<string, string> = {
  // Mobius Hotel (atual)
  'domus-monthly-digest': 'monthly-digest',
  'domus-deviation-detect': 'deviation-detect',
  'domus-preventive-due': 'preventive-due',
  // Casa Coach (legado, removido pela migration 037 mas mapeado como
  // fallback pra UI não quebrar enquanto sincroniza)
  'casa-coach-monthly-digest': 'monthly-digest',
  'casa-coach-deviation-detect': 'deviation-detect',
  'casa-coach-preventive-due': 'preventive-due',
}

export function JobsTable({ initialJobs }: { initialJobs: JobRow[] }) {
  const [jobs, setJobs] = useState(initialJobs)
  const [runningId, setRunningId] = useState<number | null>(null)
  const [, startTransition] = useTransition()

  function onRunNow(job: JobRow) {
    const endpoint = JOB_ENDPOINT_MAP[job.jobname]
    if (!endpoint) {
      toast.error(`Sem mapeamento de endpoint pra ${job.jobname}`)
      return
    }

    setRunningId(job.jobid)
    startTransition(async () => {
      try {
        const res = await fetch(`/api/cron/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        })
        const body = await res.json()
        if (!res.ok) throw new Error(body?.error ?? 'Falha ao disparar')
        toast.success(`${endpoint} executado · ${body.processed ?? '—'} props`)

        // Optimistic: bump last_run_at on the local row
        setJobs((prev) =>
          prev.map((j) =>
            j.jobid === job.jobid
              ? { ...j, last_run_at: new Date().toISOString(), last_status: 'succeeded' }
              : j,
          ),
        )
      } catch (err: any) {
        toast.error(err.message ?? 'Erro desconhecido')
      } finally {
        setRunningId(null)
      }
    })
  }

  if (jobs.length === 0) {
    return (
      <div className="cc-card p-12 text-center">
        <p className="font-display text-[22px] text-ink-500 italic mb-2">Nada agendado.</p>
        <p className="text-[13px] text-cc-text-muted">
          Rode as migrations 010 + 012 pra popular os schedules.
        </p>
      </div>
    )
  }

  return (
    <div className="cc-card overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="bg-bone-50 border-b border-cc-border">
            <th className="cc-kicker text-left px-5 py-3">Nome</th>
            <th className="cc-kicker text-left px-5 py-3">Schedule</th>
            <th className="cc-kicker text-left px-5 py-3">Último run</th>
            <th className="cc-kicker text-left px-5 py-3">Status</th>
            <th className="cc-kicker text-right px-5 py-3">Ação</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-cc-border">
          {jobs.map((job) => {
            const running = runningId === job.jobid
            const status = job.last_status
            return (
              <tr key={job.jobid} className="hover:bg-bone-50 transition duration-cc-fast">
                <td className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <span
                      className={clsx(
                        'w-1.5 h-1.5 rounded-full',
                        job.active ? 'bg-sage-500' : 'bg-bone-300',
                      )}
                      title={job.active ? 'ativo' : 'inativo'}
                    />
                    <div>
                      <div className="text-[13px] text-ink-500 font-medium">{job.jobname}</div>
                      <div className="font-mono text-[10.5px] text-bone-500 mt-0.5 truncate max-w-md">
                        {job.command}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-5 py-4 font-mono text-[12px] text-ink-400">
                  {job.schedule}
                </td>
                <td className="px-5 py-4 text-[12.5px]">
                  {job.last_run_at ? (
                    <div>
                      <div className="text-ink-500">
                        {formatDistanceToNow(new Date(job.last_run_at), {
                          addSuffix: true,
                          locale: ptBR,
                        })}
                      </div>
                      <div className="font-mono text-[10.5px] text-bone-500">
                        {format(new Date(job.last_run_at), "dd/MM 'às' HH:mm", { locale: ptBR })}
                      </div>
                    </div>
                  ) : (
                    <span className="text-bone-500 italic">nunca</span>
                  )}
                </td>
                <td className="px-5 py-4">
                  {status === 'succeeded' ? (
                    <span className="cc-badge-passive">ok</span>
                  ) : status === 'failed' ? (
                    <span className="cc-badge-alert">falhou</span>
                  ) : status ? (
                    <span className="cc-badge-meta">{status}</span>
                  ) : (
                    <span className="text-[11px] text-bone-400 italic">sem runs</span>
                  )}
                </td>
                <td className="px-5 py-4 text-right">
                  <button
                    onClick={() => onRunNow(job)}
                    disabled={running || !JOB_ENDPOINT_MAP[job.jobname]}
                    className="cc-btn-ghost disabled:opacity-40"
                    title={
                      JOB_ENDPOINT_MAP[job.jobname]
                        ? 'Executar agora'
                        : 'Sem endpoint mapeado'
                    }
                  >
                    {running ? (
                      <>
                        <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                        Rodando
                      </>
                    ) : (
                      <>
                        <Play size={12} strokeWidth={1.5} />
                        Run now
                      </>
                    )}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
