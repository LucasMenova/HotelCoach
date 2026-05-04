/**
 * i18n audit:
 *   1. Lê translations.ts → mapa de pt/en/es keys
 *   2. Encontra keys missing em EN ou ES
 *   3. Encontra strings PT em JSX que não passam por t()
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import { resolve, join, relative } from 'path'

const ROOT = resolve(process.cwd())
const TRANS = readFileSync(resolve(ROOT, 'src/lib/translations.ts'), 'utf-8')

// ───────────────────────────────────────────────────────────────────
// 1. Parse translations.ts
// ───────────────────────────────────────────────────────────────────
function parseLangBlock(start: RegExp): Map<string, string> {
  const m = TRANS.match(start)
  if (!m) return new Map()
  const startIdx = (m.index ?? 0) + m[0].length
  // Procura o fechamento do object: linha "}" sozinha
  const rest = TRANS.slice(startIdx)
  const endMatch = rest.match(/\n\}\s*\n/)
  const block = rest.slice(0, endMatch?.index ?? rest.length)
  const map = new Map<string, string>()
  const re = /'([^']+)'\s*:\s*'((?:[^'\\]|\\.)*)'/g
  let mm
  while ((mm = re.exec(block)) !== null) {
    map.set(mm[1], mm[2])
  }
  return map
}

const ptMap = parseLangBlock(/const pt[^=]*=\s*\{/)
const enMap = parseLangBlock(/const en[^=]*=\s*\{/)
const esMap = parseLangBlock(/const es[^=]*=\s*\{/)

console.log(`PT: ${ptMap.size} · EN: ${enMap.size} · ES: ${esMap.size}\n`)

// ───────────────────────────────────────────────────────────────────
// 2. Keys missing em EN ou ES
// ───────────────────────────────────────────────────────────────────
const missingEn: string[] = []
const missingEs: string[] = []
ptMap.forEach((_, k) => {
  if (!enMap.has(k)) missingEn.push(k)
  if (!esMap.has(k)) missingEs.push(k)
})

console.log(`━━━ EN missing (${missingEn.length}) ━━━`)
for (const k of missingEn) console.log(`  ${k}: ${ptMap.get(k)}`)
console.log(`\n━━━ ES missing (${missingEs.length}) ━━━`)
for (const k of missingEs) console.log(`  ${k}: ${ptMap.get(k)}`)

// ───────────────────────────────────────────────────────────────────
// 3. Pages sem usar t()
// ───────────────────────────────────────────────────────────────────
function walk(dir: string): string[] {
  const out: string[] = []
  for (const ent of readdirSync(dir)) {
    const p = join(dir, ent)
    const s = statSync(p)
    if (s.isDirectory()) out.push(...walk(p))
    else if (ent === 'page.tsx') out.push(p)
  }
  return out
}

const pagesNoT: string[] = []
const allPages = walk(resolve(ROOT, 'src/app/(app)'))
for (const f of allPages) {
  const src = readFileSync(f, 'utf-8')
  if (!/\bt\(/.test(src)) pagesNoT.push(relative(ROOT, f))
}
console.log(`\n━━━ ${pagesNoT.length} pages sem t() ━━━`)

// ───────────────────────────────────────────────────────────────────
// 4. Strings PT longas em JSX text content (heuristic)
// ───────────────────────────────────────────────────────────────────
// Procura: >Texto longo<, "title=", "placeholder=", "aria-label="
//          Ignora se já dentro de t() ou se contém ${} (interp)
const PT_WORDS = /\b(do|da|de|com|para|que|não|sem|um|uma|você|o\s|a\s|os\s|as\s|seu|sua|reserva|hóspede|quarto)\b/i

const hardcodedByFile: Record<string, string[]> = {}

for (const f of allPages) {
  const src = readFileSync(f, 'utf-8')
  const found: string[] = []

  // >Texto<
  const between = Array.from(src.matchAll(/>([A-ZÀÁÂÃÉÊÍÓÔÚÇa-záàâãéêíóôú][^<>{}\n]{8,80})</g))
  for (const m of between) {
    const txt = m[1].trim()
    if (txt.includes('${') || txt.includes('{')) continue
    if (PT_WORDS.test(txt)) found.push(txt)
  }

  // attr="Texto"
  const attrs = Array.from(src.matchAll(/(?:title|placeholder|aria-label|alt)="([^"]{8,80})"/g))
  for (const m of attrs) {
    const txt = m[1]
    if (txt.includes('${')) continue
    if (PT_WORDS.test(txt)) found.push(`[attr] ${txt}`)
  }

  if (found.length > 0) {
    hardcodedByFile[relative(ROOT, f)] = Array.from(new Set(found)).slice(0, 5)
  }
}

console.log(`\n━━━ Top 10 pages com strings PT hardcoded ━━━`)
const sortedFiles = Object.entries(hardcodedByFile)
  .sort(([, a], [, b]) => b.length - a.length)
  .slice(0, 10)
for (const [f, lines] of sortedFiles) {
  console.log(`\n  ${f} (${lines.length}+ strings):`)
  for (const l of lines.slice(0, 3)) console.log(`    "${l}"`)
}

console.log(`\n━━━ TOTAL ${Object.keys(hardcodedByFile).length} arquivos com strings hardcoded ━━━`)
