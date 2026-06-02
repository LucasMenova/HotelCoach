// Smoke-complete · runner / section logger / markdown report writer.
//
// API:
//   const run = createRunner('Camada Engine')
//   run.check('migrations aplicadas', migCount === 101, `${migCount}/101`)
//   run.check('edge finance-intel responde', resp.status === 200)
//   await run.finish()       // imprime summary
//   const report = run.report // { name, total, passed, failed, items[] }
//
// Orchestrator coleta `report` de cada camada, monta markdown final.

import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPORT_DIR = join(__dirname, '..', '..', '..', 'smoke-reports')

const COLOR = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
}

export function createRunner(name) {
  const items = []
  const t0 = Date.now()

  console.log(`\n${COLOR.bold}${COLOR.cyan}━━ ${name} ━━${COLOR.reset}`)

  function check(label, ok, extra = '') {
    items.push({ label, ok, extra })
    const sym = ok ? `${COLOR.green}✓${COLOR.reset}` : `${COLOR.red}✗${COLOR.reset}`
    const xtr = extra ? `${COLOR.dim} · ${extra}${COLOR.reset}` : ''
    console.log(`  ${sym} ${label}${xtr}`)
  }

  function warn(label, extra = '') {
    items.push({ label, ok: 'warn', extra })
    console.log(`  ${COLOR.yellow}⚠${COLOR.reset} ${label}${extra ? COLOR.dim + ' · ' + extra + COLOR.reset : ''}`)
  }

  function info(msg) {
    console.log(`  ${COLOR.dim}${msg}${COLOR.reset}`)
  }

  function finish() {
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1)
    const passed = items.filter(i => i.ok === true).length
    const warned = items.filter(i => i.ok === 'warn').length
    const failed = items.filter(i => i.ok === false).length
    const total = items.length
    const ok = failed === 0
    const summary = `${ok ? COLOR.green + 'PASS' : COLOR.red + 'FAIL'}${COLOR.reset} · ${passed}/${total} · ${elapsed}s${warned ? ` · ${warned} warn` : ''}`
    console.log(`  ${COLOR.dim}└─ ${summary}${COLOR.reset}`)
    return { name, total, passed, failed, warned, items, elapsedSec: parseFloat(elapsed), ok }
  }

  return { check, warn, info, finish }
}

export function writeMarkdownReport(reports, extras = {}) {
  mkdirSync(REPORT_DIR, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = join(REPORT_DIR, `${stamp}.md`)

  const total = reports.reduce((s, r) => s + r.total, 0)
  const passed = reports.reduce((s, r) => s + r.passed, 0)
  const failed = reports.reduce((s, r) => s + r.failed, 0)
  const warned = reports.reduce((s, r) => s + r.warned, 0)
  const time = reports.reduce((s, r) => s + r.elapsedSec, 0).toFixed(1)
  const allOk = reports.every(r => r.ok)

  const lines = []
  lines.push(`# Smoke completo · ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`)
  lines.push('')
  lines.push(`**Verdict: ${allOk ? '✅ TUDO PASSOU' : '❌ FALHAS DETECTADAS'}**`)
  lines.push('')
  lines.push(`- Total: **${passed}/${total}** checks (${failed} fail · ${warned} warn)`)
  lines.push(`- Tempo: **${time}s**`)
  if (extras.commit) lines.push(`- Commit testado: \`${extras.commit}\``)
  if (extras.buildId) lines.push(`- Build prod: \`${extras.buildId}\``)
  lines.push('')

  lines.push('## Resumo por camada')
  lines.push('')
  lines.push('| # | Camada | Resultado | Checks | Tempo |')
  lines.push('|---|---|---|---|---|')
  reports.forEach((r, i) => {
    const status = r.ok ? '✅' : '❌'
    lines.push(`| ${i + 1} | ${r.name} | ${status} | ${r.passed}/${r.total}${r.warned ? ` (+${r.warned} warn)` : ''} | ${r.elapsedSec}s |`)
  })
  lines.push('')

  if (failed > 0) {
    lines.push('## Falhas (ação requerida)')
    lines.push('')
    reports.forEach(r => {
      const fails = r.items.filter(i => i.ok === false)
      if (fails.length === 0) return
      lines.push(`### ${r.name}`)
      fails.forEach(f => lines.push(`- ❌ **${f.label}** · ${f.extra || '—'}`))
      lines.push('')
    })
  }

  if (warned > 0) {
    lines.push('## Warnings (não bloqueia, mas atenção)')
    lines.push('')
    reports.forEach(r => {
      const wrns = r.items.filter(i => i.ok === 'warn')
      if (wrns.length === 0) return
      lines.push(`### ${r.name}`)
      wrns.forEach(w => lines.push(`- ⚠️ **${w.label}** · ${w.extra || '—'}`))
      lines.push('')
    })
  }

  lines.push('## Detalhe completo')
  lines.push('')
  reports.forEach(r => {
    lines.push(`### ${r.name}`)
    r.items.forEach(it => {
      const sym = it.ok === true ? '✅' : it.ok === 'warn' ? '⚠️' : '❌'
      lines.push(`- ${sym} ${it.label}${it.extra ? ` — ${it.extra}` : ''}`)
    })
    lines.push('')
  })

  writeFileSync(file, lines.join('\n'), 'utf8')
  return { file, allOk, passed, failed, warned, total }
}

export const C = COLOR
