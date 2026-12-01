/**
 * GET /api/accounting/export?propertyId=…&month=AAAA-MM&format=csv|alterdata|dominio|zip
 *
 * Exportação contábil por competência para o escritório.
 *   csv        lançamentos (partidas dobradas) no CSV padrão Mobius
 *   alterdata  TXT de importação personalizada do Alterdata
 *   dominio    TXT "Leiaute Domínio Sistemas com Separador" (registros 6000/6100)
 *   zip        pacote: os três arquivos acima + notas/indice.csv + notas/*.xml
 *
 * Permissão: accounting_export_facts exige owner/manager (sessão do usuário).
 * Os XML vêm do emissor do hotel (ou do emissor simulado, marcados como
 * demonstração) pelo mesmo caminho de /api/fiscal/invoices/[id]/document.
 * Cada download grava accounting_exports + evento accounting.export_generated.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getUserSupabase, rpcErrorResponse, unauthenticated } from '@/lib/integrations/fiscal/auth.server'
import { getInvoiceDocument } from '@/lib/integrations/fiscal/service.server'
import { buildJournal, type AccountingFacts } from '@/lib/accounting/journal'
import { FORMAT_FILE, formatJournal, invoicesIndexCsv, type ExportFormat } from '@/lib/accounting/formats'
import { buildZip, type ZipEntry } from '@/lib/accounting/zip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_XML = 400

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const propertyId = sp.get('propertyId') ?? ''
  const month = sp.get('month') ?? ''
  const format = (sp.get('format') ?? 'csv') as ExportFormat | 'zip'
  if (!propertyId || !/^\d{4}-\d{2}$/.test(month) || !['csv', 'alterdata', 'dominio', 'zip'].includes(format)) {
    return NextResponse.json({ ok: false, error: 'invalid_request', message: 'Informe hotel, competência (AAAA-MM) e formato.' }, { status: 400 })
  }

  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()
  const { data, error } = await client.rpc('accounting_export_facts', { p_property_id: propertyId, p_month: `${month}-01` })
  if (error) return rpcErrorResponse(error)
  const facts = data as AccountingFacts
  if (!facts?.ok) return NextResponse.json({ ok: false, error: 'facts_failed' }, { status: 400 })

  const journal = buildJournal(facts)
  const historyCode = (facts.settings?.default_history_code as string | undefined) ?? '1'
  const cnpj = facts.property?.cnpj ?? null
  const base = `mobius-contabil-${month}`

  let body: Uint8Array
  let mime: string
  let filename: string
  let invoicesCount = 0
  let xmlMissing = 0

  if (format === 'zip') {
    const entries: ZipEntry[] = [
      { name: `${base}/lancamentos.csv`, data: formatJournal('csv', journal.entries) },
      { name: `${base}/lancamentos-alterdata.txt`, data: formatJournal('alterdata', journal.entries, { historyCode }) },
      { name: `${base}/lancamentos-dominio.txt`, data: formatJournal('dominio', journal.entries, { historyCode, cnpj }) },
    ]
    const index: Parameters<typeof invoicesIndexCsv>[0] = []
    for (const inv of facts.invoices.slice(0, MAX_XML)) {
      let file: string | null = null
      try {
        const doc = await getInvoiceDocument(inv.id, 'xml')
        if (doc.ok && doc.kind === 'body') {
          const kind = inv.doc_type === 'nfse' ? 'nfse' : 'nfce'
          file = `notas/${kind}-${inv.nf_number ?? inv.id}${inv.status === 'cancelled' ? '-cancelada' : ''}${inv.simulated ? '-demonstracao' : ''}.xml`
          entries.push({ name: `${base}/${file}`, data: new Uint8Array(doc.body) })
        } else xmlMissing += 1
      } catch {
        xmlMissing += 1
      }
      index.push({ ...inv, file })
    }
    invoicesCount = facts.invoices.length
    entries.push({ name: `${base}/notas/indice.csv`, data: invoicesIndexCsv(index) })
    const notes = [
      `Mobius Hotel · exportação contábil ${month}`,
      `Hotel: ${facts.property?.legal_name ?? facts.property?.name ?? propertyId}${cnpj ? ` · CNPJ ${cnpj}` : ''}`,
      `Lançamentos: ${journal.totals.count} · total ${journal.totals.debit.toFixed(2).replace('.', ',')}`,
      `Notas no período: ${invoicesCount}${xmlMissing ? ` (${xmlMissing} sem XML disponível no emissor)` : ''}`,
      facts.invoices.length > MAX_XML ? `Atenção: só os primeiros ${MAX_XML} XML entraram no pacote.` : '',
      journal.issues.length ? `\nPendências de classificação:\n- ${journal.issues.join('\n- ')}` : '',
      '\nIBS/CBS de 2026: valores de teste, sem recolhimento (LC 214/2025). Constam só no índice das notas.',
      'O leiaute Domínio (6000/6100) deve ser conferido pelo escritório antes da primeira importação.',
    ]
      .filter(Boolean)
      .join('\n')
    entries.push({ name: `${base}/LEIA-ME.txt`, data: notes + '\n' })
    body = buildZip(entries)
    mime = 'application/zip'
    filename = `${base}.zip`
  } else {
    const text = formatJournal(format, journal.entries, { historyCode, cnpj })
    body = new TextEncoder().encode(text)
    mime = FORMAT_FILE[format].mime
    filename = `${base}-${format}.${FORMAT_FILE[format].ext}`
  }

  await client.rpc('accounting_export_log', {
    p_property_id: propertyId,
    p_month: `${month}-01`,
    p_format: format,
    p_summary: {
      entries: journal.totals.count,
      total: journal.totals.debit,
      invoices: invoicesCount || facts.invoices.length,
      issues: journal.issues.length,
      xml_missing: xmlMissing,
    },
  })

  return new NextResponse(body as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
