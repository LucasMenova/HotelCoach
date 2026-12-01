/** Formatação usada pelos componentes fiscais (pt-BR, America/Sao_Paulo). */

const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export function brl(v: number | string | null | undefined): string {
  return brlFmt.format(Number(v) || 0)
}

export function shortDate(v: string | null | undefined): string {
  if (!v) return '—'
  const d = v.length === 10 ? new Date(`${v}T12:00:00`) : new Date(v)
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', timeZone: 'America/Sao_Paulo' }).format(d)
}

export function dateTime(v: string | null | undefined): string {
  if (!v) return '—'
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(v))
}

export function monthLabel(v: string | Date): string {
  const d = typeof v === 'string' ? new Date(`${v.slice(0, 10)}T12:00:00`) : v
  const label = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(d)
  // Só a primeira letra: "Dezembro de 2026" (CSS capitalize viraria "De").
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Baixa um arquivo gerado no navegador (export FNRH). */
export function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(';'), ...rows.map((r) => cols.map((c) => esc(r[c])).join(';'))].join('\n')
}
