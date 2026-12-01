import { describe, expect, it } from 'vitest'
import {
  ESC, GS, LF, EscPosBuilder, encodeText, padPair, renderEscPos, renderEscPosMany, wrapText,
} from '@/lib/printing/escpos'
import {
  buildKitchenDocs, buildPrebillDoc, buildReceiptDoc, columnsFor, fmtCnpj, fmtMoney,
  type BillPayload, type KitchenPayload, type PrintDoc,
} from '@/lib/printing/receipt-model'

const bytes = (u: Uint8Array) => Array.from(u)
function indexOfSeq(hay: number[], needle: number[], from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}
function countSeq(hay: number[], needle: number[]): number {
  let n = 0; let i = indexOfSeq(hay, needle)
  while (i >= 0) { n++; i = indexOfSeq(hay, needle, i + 1) }
  return n
}

describe('encodeText', () => {
  it('codifica português em CP860', () => {
    expect(encodeText('ção')).toEqual([0x87, 0x84, 0x6f])
    expect(encodeText('Á É Í Ó Ú')).toEqual([0x86, 0x20, 0x90, 0x20, 0x8b, 0x20, 0x9f, 0x20, 0x96])
    expect(encodeText('pão · café')).toEqual([0x70, 0x84, 0x6f, 0x20, 0xfa, 0x20, 0x63, 0x61, 0x66, 0x82])
  })
  it('modo ascii remove acentos', () => {
    expect(String.fromCharCode(...encodeText('Ação Coração', 'ascii'))).toBe('Acao Coracao')
  })
  it('troca tipografia e marca desconhecidos com ?', () => {
    expect(String.fromCharCode(...encodeText('a—b “c” 2×3…'))).toBe('a-b "c" 2x3...')
    expect(encodeText('日')).toEqual([0x3f])
  })
  it('nunca deixa passar bytes de controle (injeção de comando)', () => {
    const out = encodeText(`a${String.fromCharCode(0x1b)}@b${String.fromCharCode(0x1d)}V`)
    expect(out).not.toContain(ESC)
    expect(out).not.toContain(GS)
    expect(String.fromCharCode(...out)).toBe('a@bV')
  })
})

describe('layout de colunas', () => {
  it('quebra por palavra e corta palavras longas', () => {
    expect(wrapText('Risoto de funghi com parmesão', 12)).toEqual(['Risoto de', 'funghi com', 'parmesão'])
    expect(wrapText('ABCDEFGHIJKLMNOP', 6)).toEqual(['ABCDEF', 'GHIJKL', 'MNOP'])
    expect(wrapText('', 10)).toEqual([''])
  })
  it('alinha par esquerda/direita na largura exata', () => {
    const [line] = padPair('Subtotal', 'R$ 10,00', 32)
    expect(line).toHaveLength(32)
    expect(line.startsWith('Subtotal')).toBe(true)
    expect(line.endsWith('R$ 10,00')).toBe(true)
  })
  it('esquerda longa quebra e mantém o valor na última linha', () => {
    const lines = padPair('Bacalhau confitado com batatas ao murro e brócolis', 'R$ 142,00', 32)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[lines.length - 1].endsWith('R$ 142,00')).toBe(true)
    lines.forEach(l => expect(l.length).toBeLessThanOrEqual(32))
  })
  it('colunas por papel', () => {
    expect(columnsFor(80)).toBe(48)
    expect(columnsFor(58)).toBe(32)
  })
})

describe('EscPosBuilder', () => {
  it('init seleciona CP860', () => {
    expect(bytes(new EscPosBuilder().init().bytes())).toEqual([ESC, 0x40, ESC, 0x74, 3])
    expect(bytes(new EscPosBuilder('ascii').init().bytes())).toEqual([ESC, 0x40])
  })
  it('comandos de formatação', () => {
    const b = new EscPosBuilder().align('center').bold(true).size(2).line('Oi').cut().drawer().bytes()
    expect(bytes(b)).toEqual([
      ESC, 0x61, 1, ESC, 0x45, 1, GS, 0x21, 0x11, 0x4f, 0x69, LF,
      GS, 0x56, 66, 3, ESC, 0x70, 0, 25, 250,
    ])
  })
  it('QR code com tamanho de dados correto', () => {
    const data = 'https://www.fazenda.sp.gov.br/nfce/qrcode?p=1'
    const b = bytes(new EscPosBuilder().qr(data).bytes())
    const store = indexOfSeq(b, [GS, 0x28, 0x6b])
    expect(store).toBe(0)
    const storeCmd = indexOfSeq(b, [0x31, 0x50, 0x30])
    const len = data.length + 3
    expect(b[storeCmd - 2]).toBe(len & 0xff)
    expect(b[storeCmd - 1]).toBe(len >> 8)
    expect(String.fromCharCode(...b.slice(storeCmd + 3, storeCmd + 3 + data.length))).toBe(data)
    expect(indexOfSeq(b, [GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30])).toBeGreaterThan(storeCmd)
  })
})

describe('renderEscPos', () => {
  const doc: PrintDoc = {
    id: 't', title: 't', widthMm: 58, copies: 2, printerName: null, cut: true, openDrawer: true,
    blocks: [
      { t: 'text', text: 'Lume', align: 'center', bold: true, size: 2 },
      { t: 'rule' },
      { t: 'pair', left: 'Total', right: 'R$ 1,00' },
      { t: 'feed', lines: 2 },
    ],
  }
  it('repete cópias com corte e abre a gaveta uma vez', () => {
    const b = bytes(renderEscPos(doc))
    expect(b.slice(0, 5)).toEqual([ESC, 0x40, ESC, 0x74, 3])
    expect(countSeq(b, [GS, 0x56, 66, 3])).toBe(2)
    expect(countSeq(b, [ESC, 0x70, 0, 25, 250])).toBe(1)
    expect(countSeq(b, Array(32).fill(0x2d))).toBe(2) // régua de 32 colunas
  })
  it('renderiza vários documentos em sequência', () => {
    const one = renderEscPos({ ...doc, copies: 1, openDrawer: false })
    const many = renderEscPosMany([{ ...doc, copies: 1, openDrawer: false }, { ...doc, copies: 1, openDrawer: false }])
    expect(many.length).toBe(one.length * 2)
  })
})

describe('modelo de impressão', () => {
  const base = {
    ok: true as const,
    copy_number: 1,
    printed_at: '2026-12-01T22:15:00Z',
    printed_by: 'Rafael',
    hotel: { name: 'Hotel Boutique Demo', legal_name: 'Hotel Boutique Demo Hospedagem Ltda', trade_name: 'Hotel Boutique Demo', cnpj: '12345678000195', address: 'Rua Haddock Lobo 1200, São Paulo' },
    outlet: { id: 'fb-out-lume', name: 'Lume', kind: 'restaurant' },
    print: {
      paper_width_mm: 80, header_text: null, footer_text: 'Volte sempre', show_legal_info: true, show_service_note: true,
      kitchen_auto_print: false, bill_copies: 1, receipt_copies: 2, transport: 'browser' as const, open_cash_drawer: true,
    },
    stations: [
      { code: 'kitchen', name: 'Cozinha quente', printer_name: 'Epson', print_copies: 1, auto_print: true, active: true },
      { code: 'wine_cellar', name: 'Adega', printer_name: null, print_copies: 0, auto_print: false, active: true },
    ],
    order: {
      id: 'o1', number: 'K104', status: 'served', guests_count: 2, guest_name: 'Beatriz', notes: null,
      opened_at: '2026-12-01T21:00:00Z', sent_at: '2026-12-01T21:10:00Z', closed_at: null,
      table_number: '10', room_numbers: null, reservation_code: null, server_name: 'Clara',
      subtotal: 200, service_charge: 20, discount: 0, total: 220, paid_amount: 220, remaining: 0,
    },
  }

  it('via de cozinha separa por estação e pula estação com 0 cópias', () => {
    const p: KitchenPayload = {
      ...base, kind: 'kitchen', fire_seq: 2, sent_at: base.order.sent_at,
      items: [
        { id: 'a', item_name: 'Risoto', quantity: 2, station: 'kitchen', special_request: 'sem queijo', cancelled: false, allergens: ['lactose'] },
        { id: 'b', item_name: 'Malbec', quantity: 1, station: 'wine_cellar', special_request: null, cancelled: false, allergens: [] },
        { id: 'c', item_name: 'Tiramisù', quantity: 1, station: 'pastry', special_request: null, cancelled: false, allergens: [] },
      ],
    }
    const docs = buildKitchenDocs(p)
    expect(docs.map(d => d.id)).toEqual(['kitchen:kitchen', 'kitchen:pastry'])
    expect(docs[0].printerName).toBe('Epson')
    const text = JSON.stringify(docs[0].blocks)
    expect(text).toContain('COZINHA QUENTE')
    expect(text).toContain('RODADA 2')
    expect(text).toContain('sem queijo')
    expect(text).toContain('lactose')
  })

  it('pré-conta e recibo trazem CNPJ, serviço opcional e NFC-e', () => {
    const p: BillPayload = {
      ...base, kind: 'receipt', service_charge_pct: 10, per_person: 110,
      items: [{ item_name: 'Bacalhau confitado', unit_price: 100, quantity: 2, line_total: 200 }],
      payments: [{ id: 'pay1', amount: 220, method: 'cash', payer_name: null, reference: null, paid_at: '2026-12-01T22:00:00Z', reservation_code: null }],
      payment: { id: 'pay1', amount: 220, method: 'cash', payer_name: null, reference: null, paid_at: '2026-12-01T22:00:00Z', reservation_code: null, paid_by: 'Clara' },
      nfce: { doc_type: 'nfce', status: 'issued', provider_status: 'authorized', number: '123', series: '1', access_key: '35261212345678000195650010000001231000001234', qrcode_url: 'https://nfce.fazenda.sp.gov.br/qrcode?p=x', public_url: null, environment: 'sandbox', simulated: true, issued_at: null },
    }
    const pre = buildPrebillDoc({ ...p, kind: 'prebill' })
    const preText = JSON.stringify(pre.blocks)
    expect(preText).toContain('CNPJ 12.345.678/0001-95')
    expect(preText).toContain('Lei 13.419/2017')
    expect(pre.openDrawer).toBe(false)

    const rec = buildReceiptDoc(p)
    expect(rec.copies).toBe(2)
    expect(rec.openDrawer).toBe(true)
    expect(rec.blocks.some(b => b.t === 'qr')).toBe(true)
    expect(JSON.stringify(rec.blocks)).toContain('HOMOLOGAÇÃO')
    const raw = bytes(renderEscPos(rec))
    expect(indexOfSeq(raw, [GS, 0x28, 0x6b])).toBeGreaterThan(0)
  })

  it('formatação BR', () => {
    expect(fmtMoney(1234.5)).toBe('R$ 1.234,50')
    expect(fmtMoney(-3)).toBe('-R$ 3,00')
    expect(fmtCnpj('12345678000195')).toBe('12.345.678/0001-95')
  })
})
