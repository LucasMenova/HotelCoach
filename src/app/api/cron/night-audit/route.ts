// Cron do night audit automático — roda a cada 15 minutos.
//
// Para cada propriedade cujo horário de fechamento já passou no fuso do
// hotel (night_audit_due_properties), executa night_audit_run_scheduled,
// gera o PDF do fechamento e arquiva em storage
// night-audit-reports/<property_id>/<data>-<id>.pdf. No fim, dispara o
// aviso de vencimento do cofre de documentos (documents_expiry_sweep),
// que deduplica por faixa — rodar várias vezes ao dia é seguro.
//
// Auth: Vercel Cron envia Authorization: Bearer <CRON_SECRET>. Fail closed.

import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { noStoreFetch } from '@/lib/supabase'
import {
  NIGHT_AUDIT_BUCKET, nightAuditPdfBytes, nightAuditStoragePath,
  type NightAuditHotel, type NightAuditSnapshot,
} from '@/lib/night-audit-pdf'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || ''
const CRON_SECRET = process.env.CRON_SECRET

type DueRow = { property_id: string; audit_date: string; timezone: string }
type RunResult = { ok: boolean; audit_id?: string; error?: string; run_id?: string }
type PropertyOutcome = {
  propertyId: string
  auditDate: string
  status: 'closed' | 'skipped' | 'error'
  auditId?: string
  pdf?: string
  error?: string
}

export async function GET(req: NextRequest) {
  if (!CRON_SECRET) return NextResponse.json({ error: 'cron_misconfigured' }, { status: 503 })
  if (!SERVICE_ROLE_KEY) return NextResponse.json({ error: 'service_key_missing' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  // no-store: rota GET-only — sem isto o Next 14 guarda as RPCs no Data Cache (QA 2026-12)
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false }, global: { fetch: noStoreFetch } })
  const startedAt = new Date().toISOString()
  const outcomes: PropertyOutcome[] = []

  const { data: due, error: dueErr } = await supabase.rpc('night_audit_due_properties')
  if (dueErr) {
    return NextResponse.json({ error: 'due_lookup_failed', message: dueErr.message }, { status: 500 })
  }

  for (const row of (due ?? []) as DueRow[]) {
    const outcome: PropertyOutcome = { propertyId: row.property_id, auditDate: row.audit_date, status: 'error' }
    try {
      const { data: runData, error: runErr } = await supabase.rpc('night_audit_run_scheduled', {
        p_property_id: row.property_id,
        p_audit_date: row.audit_date,
      })
      const run = runData as RunResult | null
      if (runErr || !run) {
        outcome.error = runErr?.message ?? 'empty_result'
      } else if (!run.ok) {
        outcome.status = run.error === 'already_closed' ? 'skipped' : 'error'
        outcome.error = run.error
      } else if (run.audit_id) {
        outcome.status = 'closed'
        outcome.auditId = run.audit_id
        outcome.pdf = await archivePdf(supabase, row.property_id, row.audit_date, run.audit_id)
      }
    } catch (e) {
      outcome.error = e instanceof Error ? e.message : String(e)
    }
    outcomes.push(outcome)
  }

  const { data: sweep, error: sweepErr } = await supabase.rpc('documents_expiry_sweep')

  return NextResponse.json({
    ok: true,
    startedAt,
    finishedAt: new Date().toISOString(),
    audits: outcomes,
    documentAlerts: sweepErr ? { error: sweepErr.message } : sweep,
  })
}

// Gera o PDF do snapshot salvo e arquiva. Falha no PDF não desfaz o
// fechamento — a página permite gerar de novo pelo histórico.
async function archivePdf(
  supabase: SupabaseClient<any, any, any>,
  propertyId: string,
  auditDate: string,
  auditId: string,
): Promise<string | undefined> {
  const { data, error } = await supabase.rpc('night_audit_get', { p_audit_id: auditId })
  const payload = data as { ok: boolean; audit?: NightAuditSnapshot; hotel?: NightAuditHotel } | null
  if (error || !payload?.ok || !payload.audit || !payload.hotel) return undefined

  const bytes = nightAuditPdfBytes(payload.hotel, payload.audit)
  const path = nightAuditStoragePath(propertyId, auditDate, auditId)
  const { error: upErr } = await supabase.storage
    .from(NIGHT_AUDIT_BUCKET)
    .upload(path, new Uint8Array(bytes), { contentType: 'application/pdf', upsert: true })
  if (upErr) return undefined

  await supabase.rpc('night_audit_attach_pdf', { p_audit_id: auditId, p_path: path })
  return path
}
