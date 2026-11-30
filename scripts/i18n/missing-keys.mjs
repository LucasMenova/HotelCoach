#!/usr/bin/env node
/**
 * Lista chaves usadas via tt('chave', 'fallback PT') / t('chave') em src/
 * que não existem em cada idioma de src/lib/translations.ts.
 *   node scripts/i18n/missing-keys.mjs            → resumo
 *   node scripts/i18n/missing-keys.mjs --json     → {key: fallbackPT} faltando em qualquer idioma
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../../', import.meta.url).pathname
const tr = readFileSync(join(root, 'src/lib/translations.ts'), 'utf8')

// Blocos por idioma: o arquivo declara os objetos em sequência (pt-BR, en, es).
const blocks = tr.split(/\n(?=(?:const|export const)\s+\w+\s*[:=])/)
const langKeys = []
for (const b of blocks) {
  const keys = new Set([...b.matchAll(/'([a-zA-Z0-9_.-]+)'\s*:/g)].map((m) => m[1]))
  if (keys.size > 200) langKeys.push(keys)
}

const used = new Map()
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); continue }
    if (!/\.(tsx?|jsx?)$/.test(name)) continue
    const s = readFileSync(p, 'utf8')
    for (const m of s.matchAll(/\btt\(\s*'([a-zA-Z0-9_.-]+)'\s*,\s*(['"`])((?:\\.|(?!\2).)*)\2/g)) {
      if (!used.has(m[1])) used.set(m[1], m[3])
    }
    for (const m of s.matchAll(/\bt\(\s*'([a-zA-Z0-9_.-]+)'\s*\)/g)) {
      if (!used.has(m[1])) used.set(m[1], null)
    }
  }
}
walk(join(root, 'src'))

const missing = {}
for (const [k, fb] of used) {
  const absentIn = langKeys.map((set, i) => (set.has(k) ? null : i)).filter((x) => x !== null)
  if (absentIn.length) missing[k] = { fallback: fb, absentIn }
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(missing, null, 2))
} else {
  const n = Object.keys(missing).length
  console.log(`idiomas detectados: ${langKeys.length} · chaves usadas: ${used.size} · faltando em algum idioma: ${n}`)
  console.log(`sem fallback (t() sem tt): ${Object.values(missing).filter((m) => m.fallback === null).length}`)
}
