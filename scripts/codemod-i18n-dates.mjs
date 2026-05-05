#!/usr/bin/env node
/**
 * Codemod: substitui hardcoded `'pt-BR'` em chamadas Intl pelos arquivos
 * de página, usando o helper global getBcpLocaleNow() de @/lib/utils
 * (lê localStorage, sem precisar de React context).
 *
 * Patterns transformados:
 *   - `toLocaleDateString('pt-BR'` → `toLocaleDateString(getBcpLocaleNow()`
 *   - `toLocaleString('pt-BR'`     → `toLocaleString(getBcpLocaleNow()`
 *   - `toLocaleTimeString('pt-BR'` → `toLocaleTimeString(getBcpLocaleNow()`
 *
 * Adiciona `import { getBcpLocaleNow } from '@/lib/utils'` se já não
 * estiver presente (mescla com import existente de @/lib/utils se houver).
 *
 * Funciona em qualquer arquivo (componente React ou helper top-level)
 * porque getBcpLocaleNow lê localStorage diretamente.
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] || '.')
const exts = new Set(['.tsx', '.ts'])

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) walk(p, out)
    else if (exts.has(path.extname(f.name))) out.push(p)
  }
  return out
}

function hasPattern(src) {
  return /\.toLocale(?:Date|Time)?String\('pt-BR'/.test(src)
}

function ensureUtilsImport(src) {
  // Se já tem getBcpLocaleNow importado, OK
  if (/getBcpLocaleNow/.test(src)) return src

  // Tenta mesclar com import existente de '@/lib/utils'
  const utilsImportRe = /import\s+\{([^}]*)\}\s+from\s+['"]@\/lib\/utils['"]/
  const m = src.match(utilsImportRe)
  if (m) {
    const inside = m[1].trim()
    // Já tem getBcpLocaleNow? (caso edge)
    if (/\bgetBcpLocaleNow\b/.test(inside)) return src
    const newInside = inside ? `${inside}, getBcpLocaleNow` : 'getBcpLocaleNow'
    return src.replace(utilsImportRe, `import { ${newInside} } from '@/lib/utils'`)
  }

  // Não tem import de @/lib/utils — injeta novo logo após o último 'import' de topo
  const importRe = /^(import\s+[^;]+from\s+['"][^'"]+['"];?\s*)+/m
  const importBlock = src.match(importRe)
  if (importBlock) {
    return src.replace(
      importBlock[0],
      importBlock[0] + `import { getBcpLocaleNow } from '@/lib/utils'\n`,
    )
  }

  // Fallback: adiciona logo após 'use client' ou no topo
  if (/^['"]use client['"];?/m.test(src)) {
    return src.replace(/^(['"]use client['"];?\s*\n)/, `$1\nimport { getBcpLocaleNow } from '@/lib/utils'\n`)
  }
  return `import { getBcpLocaleNow } from '@/lib/utils'\n` + src
}

function transform(src) {
  if (!hasPattern(src)) return null

  let modified = ensureUtilsImport(src)

  modified = modified
    .replace(/\.toLocaleDateString\('pt-BR'/g, ".toLocaleDateString(getBcpLocaleNow()")
    .replace(/\.toLocaleString\('pt-BR'/g,     ".toLocaleString(getBcpLocaleNow()")
    .replace(/\.toLocaleTimeString\('pt-BR'/g, ".toLocaleTimeString(getBcpLocaleNow()")

  return modified
}

let modifiedCount = 0
const files = walk(ROOT)

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const result = transform(src)
  if (!result) continue
  fs.writeFileSync(f, result, 'utf8')
  modifiedCount++
  console.log('✓', path.relative(process.cwd(), f))
}

console.log(`\n✓ ${modifiedCount} files modified`)
