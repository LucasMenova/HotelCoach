/**
 * Export helpers (CSV / PDF)
 * ===========================
 *
 * - exportCsv(rows, filename)         — array de objetos planos → .csv (nativo, sem deps)
 * - exportPdf({ title, rows, filename }) — tabela simples → .pdf via jspdf-autotable
 *
 * O `xlsx` foi removido (CVE high · prototype pollution + ReDoS sem fix). Caso
 * volte a precisar de .xlsx real, considerar `exceljs` ou render server-side.
 */
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'

/**
 * Escapa um valor pra CSV: quoting em strings com vírgula/aspas/quebra de linha
 * e duplica aspas internas (RFC 4180).
 */
function escapeCsv(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = typeof value === 'string' ? value : String(value)
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/**
 * Disparar download de Blob via anchor temporário.
 * Funciona em Chrome/Firefox/Safari/Edge — em Electron precisa do mesmo
 * pattern (window.URL é polyfilled).
 */
function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // libera a URL na próxima tick (Safari precisa do delay)
  setTimeout(() => URL.revokeObjectURL(url), 100)
}

export function exportCsv(rows: Array<Record<string, unknown>>, filename: string) {
  if (!rows.length) return
  const cols = Object.keys(rows[0])
  const header = cols.map(escapeCsv).join(',')
  const body = rows
    .map(row => cols.map(c => escapeCsv(row[c])).join(','))
    .join('\r\n')
  // BOM UTF-8 garante que Excel abre acentuação correta sem mexer no encoding
  const csv = '﻿' + header + '\r\n' + body
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const name = filename.endsWith('.csv') ? filename : `${filename}.csv`
  triggerDownload(blob, name)
}

export function exportPdf({
  title,
  subtitle,
  rows,
  columns,
  filename,
}: {
  title: string
  subtitle?: string
  rows: Array<Record<string, unknown>>
  /** Se omitido, usa Object.keys(rows[0]) */
  columns?: string[]
  filename: string
}) {
  if (!rows.length) return
  const cols = columns ?? Object.keys(rows[0])
  const head = [cols]
  const body = rows.map((r) => cols.map((c) => r[c]))

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt' })
  doc.setFontSize(16)
  doc.text(title, 40, 40)
  if (subtitle) {
    doc.setFontSize(10)
    doc.setTextColor(100)
    doc.text(subtitle, 40, 58)
  }
  autoTable(doc, {
    head,
    body: body as Array<Array<string | number>>,
    startY: subtitle ? 76 : 56,
    styles: { fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: [60, 60, 60] },
  })
  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`)
}
