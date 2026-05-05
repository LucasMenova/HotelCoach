#!/usr/bin/env node
/**
 * Codemod: substitui `<Header title="STRING_PT">` por
 * `<Header title={tt('key', 'STRING_PT')}/>` usando o helper tt do
 * useTheme(). Mapeia strings PT conhecidas pra keys existentes em
 * translations.ts.
 *
 * Adiciona `tt` ao destructuring de useTheme() se ainda não tiver.
 *
 * Idempotente: rodar 2x não rebenta nada (já transformados não casam
 * mais o regex).
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] || '.')
const exts = new Set(['.tsx', '.ts'])

// Mapa de título PT → key. Keys do mesmo namespace que o nav (já em PT/EN/ES).
const TITLE_MAP = {
  'Manutenção': 'nav.maintenance',
  'Auditoria': 'nav.audit',
  'Cobrança & Faturamento': 'nav.billing',
  'Cobrança': 'nav.billing',
  'Campanha': 'nav.campaigns',
  'Campanhas': 'nav.campaigns',
  'Encomendas': 'nav.deliveries',
  'F&B': 'nav.fb',
  'Canal': 'nav.channels',
  'Canal OTA': 'nav.channels',
  'Canais OTA': 'nav.channels',
  'Corporate': 'nav.corporate',
  'Comanda': 'fb.order',
  'Tarifas dinâmicas': 'nav.yield',
  'Eventos': 'nav.events',
  'Evento': 'nav.events',
  'Disponibilidade salões': 'events.calendar',
  'Lavanderia': 'nav.laundry',
  'Forecast & Budget': 'nav.forecast',
  'Protocolo': 'nav.protocols',
  'Protocolos': 'nav.protocols',
  'Hóspedes': 'nav.guests',
  'Hóspede': 'nav.guest',
  'Lista de espera': 'nav.waitlist',
  'Inventário': 'nav.inventory',
  'Grupos': 'nav.groups',
  'Lost & Found': 'nav.lostFound',
  'Execução': 'protocols.run',
  'Pré-check-ins': 'nav.preCheckins',
  'Night Audit': 'nav.nightAudit',
  'Cronograma': 'nav.timeline',
  'Möbius': 'nav.mobius',
  'Rede de hotéis': 'nav.network',
  'Passeios': 'mobius.tours',
  'Políticas do hotel': 'nav.preferences',
  'Tarifário': 'mobius.pricing',
  'Spa': 'nav.spa',
  'Configurar nova propriedade': 'setup.newProperty',
}

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) walk(p, out)
    else if (exts.has(path.extname(f.name))) out.push(p)
  }
  return out
}

function ensureTtInUseTheme(src) {
  // Já tem useTheme()? Procura destructuring
  const re = /const\s+\{\s*([^}]*)\s*\}\s*=\s*useTheme\(\)/
  const m = src.match(re)
  if (m) {
    const inside = m[1].trim()
    if (/\btt\b/.test(inside)) return src
    const newInside = inside ? `${inside}, tt` : 'tt'
    return src.replace(re, `const { ${newInside} } = useTheme()`)
  }
  // Sem useTheme — precisa importar e adicionar destructure
  // Procura por linha do componente: `export default function ... {`
  // e injeta antes da primeira linha de useState/useCallback
  if (/from '@\/contexts\/ThemeContext'/.test(src)) {
    // import já existe mas não é usado — improvável, mas tratamos
    return src
  }
  // Sem import — adicionar
  let modified = src
  // Adiciona import depois do último import @/contexts ou @/components
  const lastImportRe = /^(import [^\n]+\n)(?!.*^import)/m
  if (lastImportRe.test(modified)) {
    modified = modified.replace(
      /(import [^\n]+from ['"]@\/contexts\/[^'"]+['"][^\n]*\n)/,
      `$1import { useTheme } from '@/contexts/ThemeContext'\n`,
    )
  }
  // Não encontrou onde inserir — dá fail-safe ao topo após 'use client'
  if (!/from '@\/contexts\/ThemeContext'/.test(modified)) {
    if (/^['"]use client['"];?\s*\n/m.test(modified)) {
      modified = modified.replace(
        /(['"]use client['"];?\s*\n)/,
        `$1import { useTheme } from '@/contexts/ThemeContext'\n`,
      )
    }
  }
  // Insere const { tt } = useTheme() no início do primeiro componente
  // Heurística: procura por `export default function ... ()` e injeta na linha de baixo
  // Risk-prone — pular por enquanto se for esse caso
  const fnRe = /(export default function \w+\([^)]*\)\s*\{[\s\S]*?const \{[^}]*\}\s*=\s*useProperty\(\)[^\n]*\n)/
  if (fnRe.test(modified) && !/useTheme\(\)/.test(modified)) {
    modified = modified.replace(fnRe, `$1  const { tt } = useTheme()\n`)
  }
  return modified
}

function transform(src) {
  let modified = src
  let changed = false

  for (const [pt, key] of Object.entries(TITLE_MAP)) {
    // Escapa caracteres especiais de regex
    const escaped = pt.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')
    const re = new RegExp(`<Header title="${escaped}"\\s*/>`, 'g')
    if (!re.test(modified)) {
      re.lastIndex = 0
      continue
    }
    re.lastIndex = 0
    modified = modified.replace(re, `<Header title={tt('${key}', '${pt.replace(/'/g, "\\'")}')} />`)
    changed = true
  }

  if (!changed) return null

  // Garantir que `tt` está no scope do componente
  modified = ensureTtInUseTheme(modified)

  return modified
}

let modifiedCount = 0
const files = walk(ROOT)

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const result = transform(src)
  if (!result) continue
  if (result === src) continue
  fs.writeFileSync(f, result, 'utf8')
  modifiedCount++
  console.log('✓', path.relative(process.cwd(), f))
}

console.log(`\n✓ ${modifiedCount} files modified`)
