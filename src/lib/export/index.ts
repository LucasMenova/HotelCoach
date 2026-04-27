/**
 * Export helpers (CSV / PDF)
 * ===========================
 *
 * `xlsx` e `jspdf` já estão instalados. Este módulo encapsula uso comum.
 *
 * - exportCsv(rows, filename)         — array de objetos planos → .csv
 * - exportPdf({ title, rows, filename }) — tabela simples → .pdf via jspdf-autotable
 */
import * as XLSX from 'xlsx'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'

export function exportCsv(rows: Array<Record<string, unknown>>, filename: string) {
  if (!rows.length) return
  const ws = XLSX.utils.json_to_sheet(rows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  XLSX.writeFile(wb, filename.endsWith('.csv') ? filename : `${filename}.csv`, { bookType: 'csv' })
}

export function exportXlsx(rows: Array<Record<string, unknown>>, filename: string) {
  if (!rows.length) return
  const ws = XLSX.utils.json_to_sheet(rows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`)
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
    doc.setTextColor(120)
    doc.text(subtitle, 40, 58)
  }
  autoTable(doc, {
    head,
    body: body as unknown as string[][],
    startY: subtitle ? 75 : 60,
    styles: { font: 'helvetica', fontSize: 9 },
    headStyles: { fillColor: [62, 84, 53], textColor: [251, 249, 245] }, // sage-500 / bone-50
    alternateRowStyles: { fillColor: [248, 246, 240] },
  })

  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`)
}
