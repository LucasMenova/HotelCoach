// Aplica fix global: substitui useEffect(() => { load() }, [load]) por
// usePageBootstrap(load, setLoading) e adiciona o import necessário.
//
// Uso: node scripts/fix-page-bootstrap.js

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', 'src', 'app', '(app)')

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else if (entry.name === 'page.tsx') files.push(full)
  }
  return files
}

const HOOK_LINE = "import { usePageBootstrap } from '@/lib/usePageBootstrap'"

function fixFile(file) {
  let src = fs.readFileSync(file, 'utf-8')
  const original = src

  // Só processa se tem o pattern problemático
  if (!src.includes('useEffect(() => { load() }, [load])')) return null

  // 1. Substitui o useEffect
  src = src.replaceAll(
    'useEffect(() => { load() }, [load])',
    'usePageBootstrap(load, setLoading)'
  )

  // 2. Adiciona o import (se ainda não tiver)
  if (!src.includes(HOOK_LINE)) {
    // Procura a última linha de import pra inserir depois.
    // Vamos inserir após o import de '@/lib/supabase' se existir, senão
    // após o último import.
    const lines = src.split('\n')
    let insertAt = -1
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes("from '@/lib/supabase'")) {
        insertAt = i + 1
        break
      }
    }
    if (insertAt === -1) {
      // Último import
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].startsWith('import ')) { insertAt = i + 1; break }
      }
    }
    if (insertAt > 0) {
      lines.splice(insertAt, 0, HOOK_LINE)
      src = lines.join('\n')
    }
  }

  if (src === original) return null
  fs.writeFileSync(file, src, 'utf-8')
  return file
}

const files = walk(ROOT)
let count = 0
for (const f of files) {
  const r = fixFile(f)
  if (r) {
    count++
    console.log(`✓ ${path.relative(path.join(__dirname, '..'), r)}`)
  }
}
console.log(`\n→ ${count} arquivos atualizados`)
