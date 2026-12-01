/**
 * Gerador de comandos ESC/POS (Epson e compatíveis: Elgin, Bematech, Daruma,
 * Tanca, Control iD em modo ESC/POS).
 *
 * Puro: devolve bytes (`Uint8Array`), não fala com hardware. Quem envia é
 * `transport.ts` (Web Serial / WebUSB hoje; ponte nativa do Electron na Fase B).
 *
 * Texto em CP860 (português) por padrão — `ESC t 3`. Impressoras que não têm
 * a página podem usar `codepage: 'ascii'` (acentos removidos).
 */
import { columnsFor, type PrintBlock, type PrintDoc } from './receipt-model'

export const ESC = 0x1b
export const GS = 0x1d
export const LF = 0x0a

export type Codepage = 'cp860' | 'ascii'

// CP860 (Portuguese), faixa 0x80–0xAF + símbolos usados do bloco comum ao CP437.
const CP860: Record<string, number> = {
  'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ã': 0x84, 'à': 0x85, 'Á': 0x86, 'ç': 0x87,
  'ê': 0x88, 'Ê': 0x89, 'è': 0x8a, 'Í': 0x8b, 'Ô': 0x8c, 'ì': 0x8d, 'Ã': 0x8e, 'Â': 0x8f,
  'É': 0x90, 'À': 0x91, 'È': 0x92, 'ô': 0x93, 'õ': 0x94, 'ò': 0x95, 'Ú': 0x96, 'ù': 0x97,
  'Ì': 0x98, 'Õ': 0x99, 'Ü': 0x9a, '¢': 0x9b, '£': 0x9c, 'Ù': 0x9d, 'Ó': 0x9f,
  'á': 0xa0, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7,
  '¿': 0xa8, 'Ò': 0xa9, '¬': 0xaa, '½': 0xab, '¼': 0xac, '¡': 0xad, '«': 0xae, '»': 0xaf,
  '°': 0xf8, '·': 0xfa,
}

// Substituições tipográficas comuns antes de codificar.
const SUBST: Record<string, string> = {
  '—': '-', '–': '-', '‒': '-', '−': '-', '‘': "'", '’': "'", '“': '"', '”': '"',
  '…': '...', '×': 'x', '•': '*', '€': 'EUR', ' ': ' ', ' ': ' ',
}

/** Remove acentos (NFD) mantendo ASCII. */
export function toAscii(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Codifica texto para a página escolhida. Caracteres sem mapeamento viram '?'. */
export function encodeText(input: string, codepage: Codepage = 'cp860'): number[] {
  const out: number[] = []
  for (const raw of Array.from(input)) {
    const ch = SUBST[raw] ?? raw
    for (const c of Array.from(ch)) {
      const code = c.charCodeAt(0)
      if (code === 0x0a || (code >= 0x20 && code < 0x7f)) { out.push(code); continue }
      if (code < 0x20) continue // controles fora: nunca injeta comando pelo texto
      if (codepage === 'cp860' && CP860[c] !== undefined) { out.push(CP860[c]); continue }
      const plain = toAscii(c)
      if (plain.length === 1 && plain.charCodeAt(0) >= 0x20 && plain.charCodeAt(0) < 0x7f) out.push(plain.charCodeAt(0))
      else out.push(0x3f)
    }
  }
  return out
}

/** Quebra por palavra em linhas de até `cols` caracteres (palavras longas são cortadas). */
export function wrapText(text: string, cols: number): string[] {
  const lines: string[] = []
  for (const para of text.split(/\r?\n/)) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = word
      while (w.length > cols) {
        if (line) { lines.push(line); line = '' }
        lines.push(w.slice(0, cols))
        w = w.slice(cols)
      }
      if (!w) continue
      if (!line) line = w
      else if (line.length + 1 + w.length <= cols) line += ` ${w}`
      else { lines.push(line); line = w }
    }
    lines.push(line)
  }
  return lines
}

/** Linha com texto à esquerda e valor alinhado à direita. Esquerda longa quebra acima. */
export function padPair(left: string, right: string, cols: number): string[] {
  const r = right.length >= cols ? right.slice(0, cols) : right
  const room = cols - r.length - 1
  if (room <= 0) return [left.slice(0, cols), r.padStart(cols)]
  const leftLines = wrapText(left, room)
  const last = leftLines.pop() ?? ''
  return [...leftLines, `${last}${' '.repeat(cols - last.length - r.length)}${r}`]
}

export class EscPosBuilder {
  private buf: number[] = []
  constructor(private readonly codepage: Codepage = 'cp860') {}

  raw(...bytes: number[]): this { this.buf.push(...bytes); return this }
  /** ESC @ (reset) + página de código. */
  init(): this {
    this.raw(ESC, 0x40)
    if (this.codepage === 'cp860') this.raw(ESC, 0x74, 3)
    return this
  }
  align(a: 'left' | 'center' | 'right'): this { return this.raw(ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0) }
  bold(on: boolean): this { return this.raw(ESC, 0x45, on ? 1 : 0) }
  /** GS ! — largura/altura 1..8. */
  size(w: number, h: number = w): this {
    const cw = Math.min(Math.max(Math.round(w), 1), 8) - 1
    const ch = Math.min(Math.max(Math.round(h), 1), 8) - 1
    return this.raw(GS, 0x21, (cw << 4) | ch)
  }
  text(s: string): this { this.buf.push(...encodeText(s, this.codepage)); return this }
  line(s = ''): this { return this.text(s).raw(LF) }
  /** ESC d n — avança n linhas. */
  feed(n = 1): this { return this.raw(ESC, 0x64, Math.min(Math.max(n, 0), 255)) }
  /** GS V 66 n — avança e corta (parcial). */
  cut(): this { return this.raw(GS, 0x56, 66, 3) }
  /** ESC p m t1 t2 — pulso de gaveta no pino 2. */
  drawer(): this { return this.raw(ESC, 0x70, 0, 25, 250) }
  /** QR code modelo 2 (GS ( k). `size` 1..16, correção M. */
  qr(data: string, size = 6): this {
    const bytes = encodeText(data, 'ascii')
    const len = bytes.length + 3
    const pL = len & 0xff
    const pH = (len >> 8) & 0xff
    this.raw(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00)                     // modelo 2
    this.raw(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, Math.min(Math.max(size, 1), 16)) // tamanho do módulo
    this.raw(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31)                            // correção M
    this.raw(GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, ...bytes)                 // armazena
    this.raw(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30)                            // imprime
    return this
  }
  bytes(): Uint8Array { return Uint8Array.from(this.buf) }
}

function renderBlock(b: EscPosBuilder, block: PrintBlock, cols: number): void {
  switch (block.t) {
    case 'text': {
      const size = block.size ?? 1
      const width = Math.max(1, Math.floor(cols / size))
      b.align(block.align ?? 'left').bold(!!block.bold).size(size)
      for (const l of wrapText(block.text, width)) b.line(l)
      b.size(1).bold(false).align('left')
      return
    }
    case 'pair': {
      const size = block.size ?? 1
      const width = Math.max(1, Math.floor(cols / size))
      b.align('left').bold(!!block.bold).size(size)
      for (const l of padPair(block.left, block.right, width)) b.line(l)
      b.size(1).bold(false)
      return
    }
    case 'rule':
      b.align('left').line((block.char ?? '-').repeat(cols))
      return
    case 'feed':
      b.feed(block.lines ?? 1)
      return
    case 'qr':
      b.align('center').qr(block.data).raw(LF).align('left')
      return
  }
}

export type EscPosOptions = { codepage?: Codepage; columns?: number }

/** Renderiza um documento (todas as cópias, com corte entre elas). */
export function renderEscPos(doc: PrintDoc, opts: EscPosOptions = {}): Uint8Array {
  const cols = opts.columns ?? columnsFor(doc.widthMm)
  const b = new EscPosBuilder(opts.codepage ?? 'cp860')
  const copies = Math.max(1, Math.min(doc.copies || 1, 5))
  b.init()
  if (doc.openDrawer) b.drawer()
  for (let i = 0; i < copies; i++) {
    for (const block of doc.blocks) renderBlock(b, block, cols)
    if (doc.cut) b.feed(3).cut()
    else b.feed(2)
  }
  return b.bytes()
}

/** Concatena vários documentos num único envio. */
export function renderEscPosMany(docs: PrintDoc[], opts: EscPosOptions = {}): Uint8Array {
  const parts = docs.map(d => renderEscPos(d, opts))
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) { out.set(p, off); off += p.length }
  return out
}
