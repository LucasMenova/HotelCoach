/**
 * Impressão térmica pelo navegador: monta um HTML 58/80 mm num iframe
 * isolado (sem aurora/vidro do app) e chama `print()`. Funciona com qualquer
 * impressora térmica instalada no sistema (driver Windows/macOS/CUPS) e no
 * Electron. Cada cópia/documento vai numa página própria (corte do driver).
 */
import type { PrintBlock, PrintDoc } from './receipt-model'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function blockHtml(b: PrintBlock): string {
  switch (b.t) {
    case 'text': {
      const cls = ['l', b.bold ? 'b' : '', b.size === 2 ? 'x2' : '', `a-${b.align ?? 'left'}`].filter(Boolean).join(' ')
      return `<div class="${cls}">${esc(b.text) || '&nbsp;'}</div>`
    }
    case 'pair': {
      const cls = ['l', 'pair', b.bold ? 'b' : '', b.size === 2 ? 'x2' : ''].filter(Boolean).join(' ')
      return `<div class="${cls}"><span>${esc(b.left)}</span><span class="r">${esc(b.right)}</span></div>`
    }
    case 'rule':
      return `<div class="rule${b.char === '=' ? ' dbl' : ''}"></div>`
    case 'feed':
      return `<div style="height:${(b.lines ?? 1) * 1.2}em"></div>`
    case 'qr':
      // Sem lib de QR no bundle: o papel traz o link; o QR nativo sai pelo ESC/POS.
      return `<div class="l a-center small">${esc(b.data)}</div>`
  }
}

export function docsToHtml(docs: PrintDoc[]): string {
  const width = docs[0]?.widthMm ?? 80
  const content = width === 58 ? 48 : 72 // área imprimível típica (mm)
  const pages: string[] = []
  for (const d of docs) {
    const copies = Math.max(1, Math.min(d.copies || 1, 5))
    for (let i = 0; i < copies; i++) pages.push(`<section class="ticket">${d.blocks.map(blockHtml).join('')}</section>`)
  }
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(docs[0]?.title ?? 'Impressão')}</title>
<style>
  @page { size: ${width}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #FFFDF9; color: #041216; }
  body { width: ${width}mm; font-family: "JetBrains Mono", "Courier New", ui-monospace, monospace; font-size: 2.5mm; line-height: 1.25; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .ticket { width: ${content}mm; margin: 0 auto; padding: 2mm 0 4mm; break-after: page; page-break-after: always; }
  .ticket:last-child { break-after: auto; page-break-after: auto; }
  .l { white-space: pre-wrap; word-break: break-word; }
  .b { font-weight: 700; }
  .x2 { font-size: 2em; line-height: 1.15; }
  .a-center { text-align: center; } .a-right { text-align: right; } .a-left { text-align: left; }
  .pair { display: flex; justify-content: space-between; gap: 1.5mm; }
  .pair .r { white-space: nowrap; text-align: right; }
  .rule { border-top: 0.3mm dashed #041216; margin: 1.2mm 0; }
  .rule.dbl { border-top-style: double; border-top-width: 0.9mm; }
  .small { font-size: 0.8em; word-break: break-all; }
</style></head><body>${pages.join('')}</body></html>`
}

/** Imprime pelo diálogo do sistema. Resolve quando o diálogo fecha (ou após timeout). */
export function printDocsInBrowser(docs: PrintDoc[]): Promise<void> {
  if (typeof document === 'undefined' || docs.length === 0) return Promise.resolve()
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe')
    iframe.setAttribute('aria-hidden', 'true')
    iframe.title = 'mobius-print'
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;'
    document.body.appendChild(iframe)
    const cleanup = () => {
      window.setTimeout(() => { iframe.remove(); resolve() }, 300)
    }
    const doc = iframe.contentDocument
    const win = iframe.contentWindow
    if (!doc || !win) { iframe.remove(); resolve(); return }
    doc.open()
    doc.write(docsToHtml(docs))
    doc.close()
    let done = false
    const finish = () => { if (!done) { done = true; cleanup() } }
    win.addEventListener('afterprint', finish)
    // Fontes do iframe podem atrasar o layout; espera um quadro antes.
    window.setTimeout(() => {
      try { win.focus(); win.print() } catch { /* bloqueado: segue */ }
      window.setTimeout(finish, 60_000)
    }, 120)
  })
}
