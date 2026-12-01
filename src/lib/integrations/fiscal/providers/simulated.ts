/**
 * Emissor de demonstração — usado quando o hotel ainda não conectou um
 * emissor real em Integrações. Autoriza na hora, gera numeração e chave
 * plausíveis e serve PDF/XML de demonstração (sem valor fiscal).
 */
import 'server-only'
import { randomBytes } from 'crypto'
import { digits, type DocumentResult, type FiscalProviderAdapter } from './base'
import { renderInvoiceHtml, renderInvoiceXml } from '../document.server'

function code(len: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(len)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

/** Dígito verificador módulo 11 da chave de acesso (NF-e/NFC-e). */
function mod11(base: string): string {
  let weight = 2
  let sum = 0
  for (let i = base.length - 1; i >= 0; i--) {
    sum += Number(base[i]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const rest = sum % 11
  return String(rest < 2 ? 0 : 11 - rest)
}

function accessKey(cnpj: string, uf: string | null, series: string, number: number): string {
  const ufCode: Record<string, string> = {
    RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24',
    PB: '25', PE: '26', AL: '27', SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42',
    RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
  }
  const now = new Date()
  const aamm = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}`
  const cNF = String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
  const base =
    (ufCode[(uf ?? 'SP').toUpperCase()] ?? '35') +
    aamm +
    digits(cnpj).padStart(14, '0').slice(-14) +
    '65' +
    String(Number(series) || 1).padStart(3, '0') +
    String(number).padStart(9, '0') +
    '1' +
    cNF
  return base + mod11(base)
}

function sequence(): number {
  // Numeração crescente e estável o bastante para demonstração.
  return Math.floor(Date.now() / 1000) % 1_000_000
}

export const simulatedAdapter: FiscalProviderAdapter = {
  id: 'simulated',

  async issue(inv, issuer) {
    const seq = sequence()
    const docUrl = (kind: 'pdf' | 'xml') => `/api/fiscal/invoices/${inv.id}/document?kind=${kind}`
    if (inv.docType === 'nfse') {
      return {
        status: 'issued',
        externalId: `demo-${inv.id}`,
        nfNumber: `${new Date().getFullYear()}${String(seq).padStart(6, '0')}`,
        nfSeries: issuer.nfseSeries,
        rpsNumber: String(seq),
        verificationCode: code(8),
        pdfUrl: docUrl('pdf'),
        xmlUrl: docUrl('xml'),
        issuedAt: new Date().toISOString(),
        raw: { simulated: true },
      }
    }
    const number = seq % 100000
    return {
      status: 'issued',
      externalId: `demo-${inv.id}`,
      nfNumber: String(number),
      nfSeries: issuer.nfceSeries,
      accessKey: accessKey(issuer.cnpj || '00000000000000', issuer.uf, issuer.nfceSeries, number),
      pdfUrl: docUrl('pdf'),
      xmlUrl: docUrl('xml'),
      issuedAt: new Date().toISOString(),
      raw: { simulated: true },
    }
  },

  /** Simula o retorno assíncrono da prefeitura/SEFAZ na primeira consulta. */
  async consult(inv, issuer, cred) {
    if (inv.providerStatus === 'cancel_processing') return { status: 'cancelled', raw: { simulated: true } }
    if (inv.providerStatus === 'processing' || inv.providerStatus === 'sending') return simulatedAdapter.issue(inv, issuer, cred)
    return { status: 'unchanged' }
  },

  async cancel() {
    return { status: 'cancelled', raw: { simulated: true } }
  },

  async fetchDocument(inv, issuer, _cred, kind): Promise<DocumentResult> {
    const enc = new TextEncoder()
    if (kind === 'xml') {
      const xml = renderInvoiceXml(inv, issuer, true)
      return { ok: true, kind: 'body', body: enc.encode(xml).buffer as ArrayBuffer, contentType: 'application/xml; charset=utf-8', filename: `${inv.docType}-${inv.nfNumber ?? inv.id}.xml` }
    }
    const html = renderInvoiceHtml(inv, issuer, true)
    return { ok: true, kind: 'body', body: enc.encode(html).buffer as ArrayBuffer, contentType: 'text/html; charset=utf-8', filename: `${inv.docType}-${inv.nfNumber ?? inv.id}.html` }
  },
}
