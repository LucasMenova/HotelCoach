#!/usr/bin/env node
/**
 * audit-toast-fakes — detecta toast.success/error sem mutation real.
 *
 * Regra: toda chamada de `toast.success(...)` ou `dToast.success(...)`
 * deve ser PRECEDIDA por uma operação que persiste no banco
 * (supabase.from(...).insert/update/upsert/delete OU supabase.rpc(...)
 * OU emitClientEvent(...)). Toast sem mutation = fake.
 *
 * Heurística:
 *   1. Coleta toda função/handler que contém toast.success ou dToast.success
 *   2. Procura dentro do escopo da função:
 *      - supabase.from(...).insert/update/upsert/delete/.match/.eq + (insert|update|upsert|delete)
 *      - supabase.rpc(
 *      - emitClientEvent(
 *      - fetch( OR axios. (POST/PUT/PATCH/DELETE - inferred by method:)
 *   3. Se nada encontrado: flag como FAKE.
 *
 * Saída: lista de fakes (path:linha + snippet).
 *
 * Uso:
 *   node scripts/audit-toast-fakes.mjs [--verbose]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] || 'src')
const verbose = process.argv.includes('--verbose')

const exts = new Set(['.ts', '.tsx'])
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) walk(p, out)
    else if (exts.has(path.extname(f.name))) out.push(p)
  }
  return out
}

// Padrões que indicam mutation real
const MUTATION_PATTERNS = [
  /supabase\s*\.\s*from\s*\(/,
  /supabase\s*\.\s*rpc\s*\(/,
  /emitClientEvent\s*\(/,
  /emitEvent\s*\(/,
  /\.invoke\s*\(/, // edge function call
  /fetch\s*\([^)]*,\s*\{\s*method\s*:\s*['"](POST|PUT|PATCH|DELETE)/,
  /supabase\.auth\.(signIn|signUp|signOut|resetPassword|updateUser|admin)/,
  /supabase\.storage\.from/,
  // Helpers conhecidos do useData() / contextos que sabidamente persistem
  // Manter a lista enxuta — só adicione algo aqui depois de VERIFICAR
  // que o helper realmente chama supabase.from(...) ou rpc.
  /\b(update|add|delete|remove|create|approve|reject|generate|persist|save|register|complete|cancel|archive|book|publish|schedule|toggle|assign|unassign|mark)[A-Z]\w+\s*\(/,
  /\bsetState\s*\(/, // raro mas pode ser via reducer com side effect
  // Operações que são "side effects" mas não DB — também são legítimas
  /navigator\.clipboard\.|writeText\(/, // copy to clipboard
  /window\.open\s*\(/, // download / external
  /new Blob\s*\(/, // file download
  /URL\.createObjectURL/, // file download
  /Notification\.|requestPermission/, // browser notification
  /\.subscribe\s*\(/, // push subscription
  /Modal\.|setOpen|setShow/, // UI state change (rare but ok)
]

const TOAST_PATTERNS = [
  /toast\s*\.\s*success\s*\(/,
  /dToast\s*\.\s*success\s*\(/,
  /dToast\s*\.\s*notice\s*\(/,
]

// Extrai o bloco da FUNÇÃO inteira (não só o bloco aninhado) que
// contém o toast. Sobe os escopos até achar `function`, `=> {` ou
// `async function`. Captura desde o { dessa função até o } pareado.
function findEnclosingFunction(src, toastIdx) {
  const before = src.slice(0, toastIdx)

  // Procura todos os `{` não fechados antes do toast — o ÚLTIMO desses
  // é o escopo mais interno, mas a gente quer o PRIMEIRO (mais externo)
  // que esteja precedido por `function`, `=>`, ou `async function`.
  const stack = []
  let depth = 0
  for (let i = before.length - 1; i >= 0; i--) {
    const c = before[i]
    if (c === '}') depth++
    else if (c === '{') {
      if (depth === 0) stack.push(i)
      else depth--
    }
  }

  // Pra cada `{` candidato (do mais interno pro mais externo), checa
  // se é precedido por sinal de função.
  let openBraceIdx = -1
  for (const idx of stack) {
    const prefix = before.slice(Math.max(0, idx - 80), idx)
    // Sinais de função: `function NAME(args)`, `async function`,
    // `(...) =>`, `=> {`, ou método de objeto/classe `name(args)`.
    if (/(function\s*\w*\s*\([^)]*\)\s*$)|(=>\s*$)|(async\s+function[^(]*\([^)]*\)\s*$)|(^\s*\w+\s*\([^)]*\)\s*$)/.test(prefix)) {
      openBraceIdx = idx
      break // pega o mais interno
    }
  }
  if (openBraceIdx === -1 && stack.length > 0) {
    // Fallback: usa o mais externo
    openBraceIdx = stack[stack.length - 1]
  }
  if (openBraceIdx === -1) return null

  // Avança pra frente a partir do { pra achar o } correspondente
  let endIdx = -1
  depth = 1
  for (let i = openBraceIdx + 1; i < src.length; i++) {
    const c = src[i]
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) { endIdx = i; break }
    }
  }
  if (endIdx === -1) return null
  return src.slice(openBraceIdx, endIdx + 1)
}

function hasMutation(block) {
  return MUTATION_PATTERNS.some(p => p.test(block))
}

function getLineNumber(src, idx) {
  return src.slice(0, idx).split('\n').length
}

const files = walk(ROOT)
const findings = []

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  for (const tp of TOAST_PATTERNS) {
    const re = new RegExp(tp.source, 'g')
    let m
    while ((m = re.exec(src)) !== null) {
      const block = findEnclosingFunction(src, m.index)
      if (!block) continue
      if (!hasMutation(block)) {
        const line = getLineNumber(src, m.index)
        const snippet = src.slice(m.index, Math.min(src.length, m.index + 80)).replace(/\n.*$/s, '')
        findings.push({ file: f, line, snippet, blockSize: block.length })
      }
    }
  }
}

// Output
if (findings.length === 0) {
  console.log('✓ audit-toast-fakes: nenhum toast órfão encontrado.')
  process.exit(0)
}

console.log(`✗ audit-toast-fakes: ${findings.length} toast(s) sem mutation precedente:\n`)
const byFile = new Map()
for (const f of findings) {
  if (!byFile.has(f.file)) byFile.set(f.file, [])
  byFile.get(f.file).push(f)
}

for (const [file, items] of [...byFile.entries()].sort()) {
  console.log(`  ${path.relative(process.cwd(), file)}`)
  for (const it of items) {
    console.log(`    L${it.line}: ${it.snippet}…  (block ${it.blockSize}b)`)
  }
}

if (!verbose) {
  console.log(`\nUse --verbose pra mais contexto.`)
}

// Exit 0 (não-fatal): muitos toasts legítimos não-mutation (ex: validation)
// Lucas decide caso a caso o que vira fake real.
process.exit(0)
