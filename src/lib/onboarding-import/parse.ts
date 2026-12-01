/**
 * Leitura de planilhas no navegador para o importador de onboarding.
 * Sem dependências: CSV (vírgula, ponto e vírgula ou tab; aspas com
 * quebras de linha; UTF-8 ou Windows-1252) e XLSX (zip lido à mão e
 * descompactado com DecompressionStream('deflate-raw'), XML via DOMParser;
 * lê a primeira aba).
 *
 * Datas do Excel chegam como número serial; o servidor (_imp_date) entende.
 */

export type SheetData = { columns: string[]; rows: string[][] }

export const MAX_FILE_BYTES = 15 * 1024 * 1024

// ─── CSV ─────────────────────────────────────────────────────────────

function detectDelimiter(text: string): string {
  // Conta só fora de aspas, na primeira linha lógica.
  const counts: Record<string, number> = { ';': 0, ',': 0, '\t': 0 }
  let quoted = false
  for (let i = 0; i < text.length && i < 20000; i++) {
    const ch = text[i]
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && ch in counts) counts[ch]++
  }
  if (counts['\t'] > counts[';'] && counts['\t'] > counts[',']) return '\t'
  return counts[';'] >= counts[','] && counts[';'] > 0 ? ';' : ','
}

export function parseCsvText(input: string): SheetData {
  const text = input.replace(/^﻿/, '')
  const delim = detectDelimiter(text)
  const out: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
      continue
    }
    if (c === '"' && field.trim() === '') {
      quoted = true
      field = ''
    } else if (c === delim) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      out.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    out.push(row)
  }
  return toSheet(out)
}

function toSheet(matrix: string[][]): SheetData {
  const cleaned = matrix
    .map((r) => r.map((v) => (v ?? '').trim()))
    .filter((r) => r.some((v) => v !== ''))
  if (cleaned.length === 0) return { columns: [], rows: [] }
  const header = cleaned[0]
  const seen = new Map<string, number>()
  const columns = header.map((h, i) => {
    const base = h || `Coluna ${i + 1}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n > 1 ? `${base} (${n})` : base
  })
  const width = Math.max(columns.length, ...cleaned.slice(1).map((r) => r.length))
  while (columns.length < width) columns.push(`Coluna ${columns.length + 1}`)
  const rows = cleaned.slice(1).map((r) => {
    const copy = r.slice(0, width)
    while (copy.length < width) copy.push('')
    return copy
  })
  return { columns, rows }
}

function decodeText(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    // Excel em PT-BR costuma salvar CSV em Windows-1252.
    return new TextDecoder('windows-1252').decode(buf)
  }
}

// ─── XLSX ────────────────────────────────────────────────────────────

type ZipEntry = { name: string; method: number; compSize: number; offset: number }

function readZipEntries(view: DataView): ZipEntry[] {
  let eocd = -1
  for (let i = view.byteLength - 22; i >= Math.max(0, view.byteLength - 66000); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not_zip')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const entries: ZipEntry[] = []
  const dec = new TextDecoder('utf-8')
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const method = view.getUint16(p + 10, true)
    const compSize = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const offset = view.getUint32(p + 42, true)
    const name = dec.decode(new Uint8Array(view.buffer, view.byteOffset + p + 46, nameLen))
    entries.push({ name, method, compSize, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function readZipFile(buf: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const view = new DataView(buf)
  const lh = entry.offset
  if (view.getUint32(lh, true) !== 0x04034b50) throw new Error('bad_zip_entry')
  const start = lh + 30 + view.getUint16(lh + 26, true) + view.getUint16(lh + 28, true)
  const data = new Uint8Array(buf, start, entry.compSize)
  if (entry.method === 0) return new TextDecoder('utf-8').decode(data)
  if (entry.method !== 8) throw new Error('unsupported_compression')
  const DS = (globalThis as { DecompressionStream?: new (f: string) => TransformStream<Uint8Array, Uint8Array> })
    .DecompressionStream
  if (!DS) throw new Error('no_decompression')
  const stream = new Blob([data]).stream().pipeThrough(new DS('deflate-raw'))
  return await new Response(stream).text()
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function textOf(el: Element): string {
  const ts = el.getElementsByTagName('t')
  let s = ''
  for (let i = 0; i < ts.length; i++) s += ts[i].textContent ?? ''
  return s
}

export async function parseXlsx(buf: ArrayBuffer): Promise<SheetData> {
  const entries = readZipEntries(new DataView(buf))
  const byName = new Map(entries.map((e) => [e.name, e]))
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml')

  // Primeira aba pelo workbook + rels; fallback sheet1.xml.
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const wb = byName.get('xl/workbook.xml')
  const rels = byName.get('xl/_rels/workbook.xml.rels')
  if (wb && rels) {
    const wbDoc = xml(await readZipFile(buf, wb))
    const first = wbDoc.getElementsByTagName('sheet')[0]
    const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
    if (rid) {
      const relDoc = xml(await readZipFile(buf, rels))
      const list = relDoc.getElementsByTagName('Relationship')
      for (let i = 0; i < list.length; i++) {
        if (list[i].getAttribute('Id') === rid) {
          const target = (list[i].getAttribute('Target') ?? '').replace(/^\//, '')
          sheetPath = target.startsWith('xl/') ? target : `xl/${target}`
        }
      }
    }
  }
  const sheetEntry = byName.get(sheetPath) ?? entries.find((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
  if (!sheetEntry) throw new Error('no_sheet')

  const shared: string[] = []
  const ss = byName.get('xl/sharedStrings.xml')
  if (ss) {
    const doc = xml(await readZipFile(buf, ss))
    const items = doc.getElementsByTagName('si')
    for (let i = 0; i < items.length; i++) shared.push(textOf(items[i]))
  }

  const doc = xml(await readZipFile(buf, sheetEntry))
  const rowEls = doc.getElementsByTagName('row')
  const matrix: string[][] = []
  for (let i = 0; i < rowEls.length; i++) {
    const cells = rowEls[i].getElementsByTagName('c')
    const row: string[] = []
    for (let j = 0; j < cells.length; j++) {
      const c = cells[j]
      const idx = c.getAttribute('r') ? colIndex(c.getAttribute('r') as string) : row.length
      const t = c.getAttribute('t')
      const v = c.getElementsByTagName('v')[0]?.textContent ?? ''
      let value: string
      if (t === 's') value = shared[Number(v)] ?? ''
      else if (t === 'inlineStr') value = textOf(c)
      else if (t === 'b') value = v === '1' ? 'sim' : 'não'
      else value = v
      while (row.length < idx) row.push('')
      row[idx] = value
    }
    matrix.push(row)
  }
  return toSheet(matrix)
}

export async function readSpreadsheet(file: File): Promise<SheetData> {
  if (file.size > MAX_FILE_BYTES) throw new Error('file_too_large')
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength))
  const isZip = head[0] === 0x50 && head[1] === 0x4b
  if (isZip || /\.xlsx$/i.test(file.name)) {
    if (!isZip) throw new Error('not_zip')
    return parseXlsx(buf)
  }
  if (/\.xls$/i.test(file.name)) throw new Error('xls_legacy')
  return parseCsvText(decodeText(buf))
}

export function parseErrorMessage(e: unknown): string {
  const code = e instanceof Error ? e.message : String(e)
  switch (code) {
    case 'file_too_large':
      return 'Arquivo acima de 15 MB. Divida a planilha.'
    case 'xls_legacy':
      return 'Formato .xls antigo. Salve como .xlsx ou CSV.'
    case 'no_decompression':
      return 'Este navegador não abre .xlsx. Salve como CSV ou use Chrome, Edge ou Firefox atualizados.'
    case 'not_zip':
    case 'bad_zip_entry':
    case 'no_sheet':
    case 'unsupported_compression':
      return 'Não foi possível ler a planilha. Salve como .xlsx ou CSV e tente de novo.'
    default:
      return 'Não foi possível ler o arquivo. Tente de novo em um momento.'
  }
}

export function toCsv(rows: string[][], delim = ';'): string {
  const esc = (v: string) => (/[";\n,\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return '﻿' + rows.map((r) => r.map(esc).join(delim)).join('\r\n')
}
