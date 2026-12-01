/**
 * Formatos de exportação dos lançamentos (puro, cliente/servidor).
 *
 * 1. CSV padrão Mobius — uma partida por linha, ";" e vírgula decimal
 *    (abre direto no Excel em pt-BR), com BOM UTF-8.
 *
 * 2. Alterdata (Contábil/Bimer) — "Importação personalizada TXT":
 *    campos separados por vírgula, entre aspas, na ordem
 *    A Código do lançamento automático · B Conta débito · C Conta crédito ·
 *    D Data · E Valor · F Código do histórico · G Complemento do histórico ·
 *    H Centro de custo débito · I Centro de custo crédito · J Número do documento.
 *    Exemplo da fonte: "","16","814","01/01/2025","110,00","1","Serviço Prestado","002","002","NF1"
 *    Fonte: https://ajuda.alterdata.com.br/bdcc/como-importar-lancamentos-para-o-sistema-contabil-em-txt-150435497.html
 *    (acesso em 01/12/2026). Contas pelo código reduzido (external_code).
 *
 * 3. Domínio Sistemas (Thomson Reuters) — "Leiaute Domínio Sistemas com
 *    Separador" (pipe), registro 6000 (lançamentos em lote) + 6100.
 *    Confirmado em fonte pública: separador "|", importação em Utilitários >
 *    Importação > Importação Padrão, registro 6000 = lançamentos em lote
 *    (https://ajuda.omie.com.br/pt-BR/articles/9009287 ; a página oficial
 *    https://suporte.dominioatendimento.com/central/faces/solucao.html?codigo=672
 *    exige login). A ORDEM DOS CAMPOS do 6000/6100 abaixo NÃO foi confirmada
 *    em fonte pública: valide com o escritório antes do primeiro uso.
 *      |6000|X||||                         (X = um débito para um crédito)
 *      |6100|DD/MM/AAAA|débito|crédito|valor|cód. histórico|complemento|||
 */
import { brDate, type JournalEntry } from './journal'

export type ExportFormat = 'csv' | 'alterdata' | 'dominio'

export function brMoney(n: number): string {
  return n.toFixed(2).replace('.', ',')
}

function clean(text: string | null | undefined, max = 200): string {
  return (text ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max)
}

function csvField(v: string): string {
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

export function toCsv(entries: JournalEntry[]): string {
  const head = ['data', 'conta_debito', 'nome_debito', 'reduzida_debito', 'conta_credito', 'nome_credito', 'reduzida_credito', 'valor', 'historico', 'documento', 'origem', 'centro_custo']
  const rows = entries.map((e) =>
    [
      brDate(e.date),
      e.debit.code,
      e.debit.name,
      e.debit.external,
      e.credit.code,
      e.credit.name,
      e.credit.external,
      brMoney(e.amount),
      clean(e.history),
      clean(e.document, 40),
      e.source,
      e.costCenter ?? '',
    ]
      .map((v) => csvField(String(v)))
      .join(';'),
  )
  return '﻿' + [head.join(';'), ...rows].join('\r\n') + '\r\n'
}

function q(v: string): string {
  return `"${v.replace(/"/g, "'")}"`
}

export function toAlterdata(entries: JournalEntry[], opts: { historyCode?: string } = {}): string {
  const hist = opts.historyCode ?? '1'
  return (
    entries
      .map((e) =>
        [
          '',
          e.debit.external,
          e.credit.external,
          brDate(e.date),
          brMoney(e.amount),
          hist,
          clean(e.history, 250),
          e.costCenter ?? '',
          e.costCenter ?? '',
          clean(e.document, 20),
        ]
          .map(q)
          .join(','),
      )
      .join('\r\n') + '\r\n'
  )
}

function pipe(v: string): string {
  return v.replace(/\|/g, '/')
}

export function toDominio(entries: JournalEntry[], opts: { cnpj?: string | null; historyCode?: string } = {}): string {
  const hist = opts.historyCode ?? '1'
  const lines: string[] = []
  const cnpj = (opts.cnpj ?? '').replace(/\D/g, '')
  if (cnpj) lines.push(`|0000|${cnpj}|`)
  for (const e of entries) {
    lines.push('|6000|X||||')
    lines.push(
      `|6100|${brDate(e.date)}|${pipe(e.debit.external)}|${pipe(e.credit.external)}|${brMoney(e.amount)}|${pipe(hist)}|${pipe(clean(e.history, 250))}|||`,
    )
  }
  return lines.join('\r\n') + '\r\n'
}

export function formatJournal(format: ExportFormat, entries: JournalEntry[], opts: { cnpj?: string | null; historyCode?: string } = {}): string {
  if (format === 'alterdata') return toAlterdata(entries, opts)
  if (format === 'dominio') return toDominio(entries, opts)
  return toCsv(entries)
}

export const FORMAT_FILE: Record<ExportFormat, { ext: string; mime: string; label: string }> = {
  csv: { ext: 'csv', mime: 'text/csv; charset=utf-8', label: 'CSV padrão' },
  alterdata: { ext: 'txt', mime: 'text/plain; charset=utf-8', label: 'Alterdata (TXT personalizado)' },
  dominio: { ext: 'txt', mime: 'text/plain; charset=utf-8', label: 'Domínio (leiaute com separador)' },
}

/** Índice CSV das notas do período (vai no ZIP junto com os XML). */
export function invoicesIndexCsv(
  rows: {
    id: string
    doc_type: string
    status: string
    nf_number: string | null
    nf_series: string | null
    issued_at: string
    total: number
    iss_amount: number
    cbs_amount: number
    ibs_amount: number
    customer_name: string | null
    customer_doc: string | null
    access_key: string | null
    verification_code: string | null
    simulated: boolean
    file?: string | null
  }[],
): string {
  const head = ['tipo', 'numero', 'serie', 'emissao', 'status', 'valor', 'iss', 'cbs_teste', 'ibs_teste', 'tomador', 'documento_tomador', 'chave_ou_codigo', 'demonstracao', 'arquivo_xml', 'id']
  const body = rows.map((r) =>
    [
      r.doc_type === 'nfse' ? 'NFS-e' : 'NFC-e',
      r.nf_number ?? '',
      r.nf_series ?? '',
      brDate(r.issued_at.slice(0, 10)),
      r.status === 'cancelled' ? 'cancelada' : 'autorizada',
      brMoney(Number(r.total) || 0),
      brMoney(Number(r.iss_amount) || 0),
      brMoney(Number(r.cbs_amount) || 0),
      brMoney(Number(r.ibs_amount) || 0),
      clean(r.customer_name, 120),
      r.customer_doc ?? '',
      r.access_key ?? r.verification_code ?? '',
      r.simulated ? 'sim' : 'não',
      r.file ?? '',
      r.id,
    ]
      .map((v) => csvField(String(v)))
      .join(';'),
  )
  return '﻿' + [head.join(';'), ...body].join('\r\n') + '\r\n'
}
