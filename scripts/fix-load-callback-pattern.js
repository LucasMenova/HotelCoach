#!/usr/bin/env node
/**
 * Fix batch: pages que tinham `if (authLoading || !currentUser || !propertyId) return`
 * dentro do `load = useCallback(...)` — pattern problemático que deixava o
 * spinner eterno quando currentUser/authLoading mudavam fora de fase.
 *
 * O fix:
 *   - guards: substitui qualquer combinação de (authLoading || !currentUser || !propertyId)
 *     por simplesmente (!propertyId)
 *   - deps de useCallback que contêm propertyId E (authLoading|currentUser):
 *     remove authLoading/currentUser, mantém propertyId e o resto
 *
 * Por que: o hook `usePageBootstrap` já aguarda auth + property contexts
 * antes de chamar load(). Manter authLoading/currentUser dentro do load
 * duplica trabalho e introduz race condition que trava o spinner.
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', 'src', 'app', '(app)')

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(p)
    else if (entry.isFile() && entry.name === 'page.tsx') yield p
  }
}

const GUARD_PATTERNS = [
  /if\s*\(\s*authLoading\s*\|\|\s*!currentUser\s*\|\|\s*!propertyId\s*\)\s*return\b/g,
  /if\s*\(\s*!currentUser\s*\|\|\s*authLoading\s*\|\|\s*!propertyId\s*\)\s*return\b/g,
  /if\s*\(\s*!currentUser\s*\|\|\s*!propertyId\s*\)\s*return\b/g,
  /if\s*\(\s*authLoading\s*\|\|\s*!propertyId\s*\)\s*return\b/g,
  /if\s*\(\s*!propertyId\s*\|\|\s*authLoading\s*\)\s*return\b/g,
  /if\s*\(\s*!propertyId\s*\|\|\s*!currentUser\s*\)\s*return\b/g,
]

let touched = 0
const changedFiles = []

for (const file of walk(ROOT)) {
  let src = fs.readFileSync(file, 'utf-8')
  const before = src
  for (const re of GUARD_PATTERNS) src = src.replace(re, 'if (!propertyId) return')

  // Clean only deps arrays that contain BOTH propertyId AND (authLoading|currentUser).
  // Heuristic prevents touching deps of unrelated hooks (e.g. useEffect on currentUser).
  src = src.replace(
    /(\}\s*,\s*\[)([^\]]*)(\]\s*\))/g,
    (full, open, depsStr, close) => {
      const tokens = depsStr.split(',').map(s => s.trim()).filter(Boolean)
      const hasProperty = tokens.includes('propertyId')
      const hasAuthLoading = tokens.includes('authLoading')
      const hasCurrentUser = tokens.includes('currentUser')
      if (!hasProperty || (!hasAuthLoading && !hasCurrentUser)) return full
      const filtered = tokens.filter(t => t !== 'authLoading' && t !== 'currentUser')
      return open + filtered.join(', ') + close
    }
  )

  if (src !== before) {
    fs.writeFileSync(file, src, 'utf-8')
    touched++
    changedFiles.push(path.relative(path.resolve(__dirname, '..'), file))
  }
}

console.log(`✓ ${touched} files touched`)
for (const f of changedFiles) console.log(`  ${f}`)
