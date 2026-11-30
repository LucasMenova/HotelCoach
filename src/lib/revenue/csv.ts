/**
 * Parser de CSV para importação de tarifas (comp set e paridade).
 * Aceita vírgula ou ponto e vírgula (Excel em PT-BR), aspas e cabeçalho
 * com nomes em português ou inglês. Datas DD/MM/AAAA ou AAAA-MM-DD.
 */

export type CsvRow = Record<string, string>

function detectDelimiter(headerLine: string): string {
  const semi = (headerLine.match(/;/g) ?? []).length
  const comma = (headerLine.match(/,/g) ?? []).length
  const tab = (headerLine.match(/\t/g) ?? []).length
  if (tab > semi && tab > comma) return '\t'
  return semi >= comma ? ';' : ','
}

function splitLine(line: string, delim: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === delim) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

const ALIASES: Record<string, string> = {
  concorrente: 'competitor',
  hotel: 'competitor',
  competitor: 'competitor',
  data: 'stay_date',
  date: 'stay_date',
  stay_date: 'stay_date',
  diaria: 'stay_date',
  preco: 'price',
  preço: 'price',
  tarifa: 'price',
  valor: 'price',
  price: 'price',
  canal: 'channel',
  channel: 'channel',
  ota: 'channel',
  esgotado: 'sold_out',
  sold_out: 'sold_out',
  categoria: 'room_category',
  room_category: 'room_category',
  tipo: 'room_type',
  tipo_quarto: 'room_type',
  'tipo de quarto': 'room_type',
  room_type: 'room_type',
  quarto: 'room_type',
}

export function normalizeDate(v: string): string {
  const t = v.trim()
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`
  return t
}

export function normalizePrice(v: string): string {
  const t = v.replace(/R\$\s*/i, '').trim()
  // "1.234,56" → "1234.56" · "1234,5" → "1234.5" · "1234.56" fica
  if (/,\d{1,2}$/.test(t)) return t.replace(/\./g, '').replace(',', '.')
  return t.replace(/,/g, '')
}

export function parseCsv(text: string): { rows: CsvRow[]; columns: string[]; error?: string } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '')
  if (lines.length < 2) return { rows: [], columns: [], error: 'O arquivo precisa de cabeçalho e ao menos uma linha.' }
  if (lines.length > 3001) return { rows: [], columns: [], error: 'Máximo de 3.000 linhas por importação.' }
  const delim = detectDelimiter(lines[0])
  const header = splitLine(lines[0], delim).map((h) => {
    const k = h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
    return ALIASES[k] ?? ALIASES[h.toLowerCase().trim()] ?? k
  })
  const rows = lines.slice(1).map((line) => {
    const cells = splitLine(line, delim)
    const row: CsvRow = {}
    header.forEach((h, i) => {
      row[h] = cells[i] ?? ''
    })
    if (row.stay_date) row.stay_date = normalizeDate(row.stay_date)
    if (row.price) row.price = normalizePrice(row.price)
    return row
  })
  return { rows, columns: header }
}
