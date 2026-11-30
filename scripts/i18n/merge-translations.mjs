#!/usr/bin/env node
/**
 * Mescla traduções em src/lib/translations.ts.
 *   node scripts/i18n/merge-translations.mjs <fallbacks.json> <traducoes.json> [...]
 *
 * fallbacks.json  → {chave: texto PT} (saída de missing-keys.mjs --json)
 * traducoes.json  → {chave: {en, es}} (um ou mais arquivos)
 *
 * Para cada idioma, acrescenta ao fim do bloco apenas as chaves que ainda
 * não existem nele (PT usa o fallback do tt()). Nunca sobrescreve.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../../', import.meta.url).pathname
const file = join(root, 'src/lib/translations.ts')
const [fallbackPath, ...trPaths] = process.argv.slice(2)
if (!fallbackPath || trPaths.length === 0) {
  console.error('uso: merge-translations.mjs <fallbacks.json> <traducoes.json> [...]')
  process.exit(1)
}
const rawFallbacks = JSON.parse(readFileSync(fallbackPath, 'utf8'))
// Aceita {chave: 'texto'} ou {chave: {fallback, absentIn}} (missing-keys --json).
const fallbacks = Object.fromEntries(
  Object.entries(rawFallbacks).map(([k, v]) => [k, typeof v === 'string' ? v : v?.fallback ?? '']),
)
const tr = Object.assign({}, ...trPaths.map((p) => JSON.parse(readFileSync(p, 'utf8'))))

let src = readFileSync(file, 'utf8')
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')

function appendTo(decl, pick) {
  const start = src.indexOf(decl)
  if (start < 0) throw new Error(`bloco não encontrado: ${decl}`)
  const end = src.indexOf('\n}\n', start)
  const block = src.slice(start, end)
  const existing = new Set([...block.matchAll(/'([a-zA-Z0-9_.-]+)'\s*:/g)].map((m) => m[1]))
  const lines = []
  for (const key of Object.keys(fallbacks).sort()) {
    if (existing.has(key)) continue
    // Fallback com template literal (`${...}`) é dinâmico: não vira string fixa.
    if (String(fallbacks[key]).includes('${')) continue
    if (key === 'some.key') continue // exemplo em comentário do ThemeContext
    const value = pick(key)
    if (value == null || value === '') continue
    lines.push(`  '${key}': '${esc(value)}',`)
  }
  if (lines.length === 0) return 0
  const insert = '\n  // — Mobius Hotel v3 (gerado por scripts/i18n/merge-translations.mjs)\n' + lines.join('\n')
  src = src.slice(0, end) + insert + src.slice(end)
  return lines.length
}

const added = {
  'pt-BR': appendTo('const pt: Record<string, string> = {', (k) => fallbacks[k]),
  en: appendTo('const en: Record<string, string> = {', (k) => tr[k]?.en),
  es: appendTo('const es: Record<string, string> = {', (k) => tr[k]?.es),
}
writeFileSync(file, src)
console.log('chaves acrescentadas:', JSON.stringify(added))
