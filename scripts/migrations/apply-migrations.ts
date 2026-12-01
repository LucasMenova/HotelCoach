/**
 * Aplica uma ou mais migrations no banco apontado por DATABASE_URL, em ordem,
 * parando na primeira falha. Cada arquivo é enviado inteiro; a transação é
 * controlada pelo próprio arquivo (BEGIN/COMMIT). Substitui os scripts
 * apply-migration-NNN por migration.
 *
 *   npx tsx scripts/migrations/apply-migrations.ts 105 106 107
 *   npx tsx scripts/migrations/apply-migrations.ts 105-112
 *
 * Antes de aplicar em produção, valide localmente:
 *   scripts/db-local/check-migrations.sh
 */
import { readFileSync, readdirSync } from 'fs'
import { resolve } from 'path'

function loadEnv() {
  try {
    const raw = readFileSync('.env.local', 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  } catch {
    /* sem .env.local: usa o ambiente */
  }
}

function parseNumbers(args: string[]): number[] {
  const out = new Set<number>()
  for (const a of args) {
    const range = a.match(/^(\d+)-(\d+)$/)
    if (range) {
      for (let n = Number(range[1]); n <= Number(range[2]); n++) out.add(n)
    } else if (/^\d+$/.test(a)) {
      out.add(Number(a))
    } else {
      throw new Error(`Argumento inválido: ${a}`)
    }
  }
  return Array.from(out).sort((x, y) => x - y)
}

async function main() {
  loadEnv()
  const numbers = parseNumbers(process.argv.slice(2))
  if (!numbers.length) {
    console.error('Uso: npx tsx scripts/migrations/apply-migrations.ts <n> [n…] | <a-b>')
    process.exit(1)
  }
  const conn = process.env.DATABASE_URL
  if (!conn) {
    console.error('DATABASE_URL ausente')
    process.exit(1)
  }

  const dir = resolve(process.cwd(), 'supabase/migrations')
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql'))
  const plan = numbers.map((n) => {
    const file = files.find((f) => Number(f.split('_')[0]) === n)
    if (!file) throw new Error(`Migration ${n} não encontrada em supabase/migrations`)
    return file
  })

  const { Client } = await import('pg')
  const client = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } })
  await client.connect()
  try {
    for (const file of plan) {
      const sql = readFileSync(resolve(dir, file), 'utf8')
      process.stdout.write(`→ ${file} … `)
      try {
        await client.query(sql)
        console.log('ok')
      } catch (err) {
        console.log('falhou')
        console.error(err)
        process.exitCode = 1
        break
      }
    }
  } finally {
    await client.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
