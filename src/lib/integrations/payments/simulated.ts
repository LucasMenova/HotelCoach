/**
 * Modo demonstração (hotel sem credenciais de pagamento).
 *
 * Gera um "copia e cola" Pix claramente fictício (contém SIMULADO e não é
 * um BR Code válido — nenhum banco aceita) e uma imagem PNG decorativa em
 * forma de QR, determinística por cobrança. A imagem NÃO codifica um Pix:
 * serve só para a tela de cobrança ter a mesma forma do fluxo real.
 */
import 'server-only'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'

export function simulatedPixPayload(paymentId: string, amount: number): string {
  const brl = amount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `MOBIUS-PIX-SIMULADO|${paymentId}|R$ ${brl}|DEMONSTRACAO-NAO-PAGUE`
}

export function simulatedBoletoLine(): string {
  return '00000.00000 00000.000000 00000.000000 0 SIMULADO'
}

export function simulatedExternalId(paymentId: string): string {
  return `sim_${paymentId.replace(/^pay[_-]/, '').slice(0, 24)}`
}

// ─── PNG decorativo ────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

/** PNG em tons de cinza (base64, sem prefixo data:) com padrão de QR. */
export function simulatedQrPngBase64(seed: string): string {
  const N = 29 // módulos (QR versão 3)
  const QUIET = 4
  const SCALE = 8
  const grid: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false))

  // padrão pseudoaleatório determinístico
  let pool = createHash('sha256').update(seed).digest()
  let bit = 0
  const nextBit = () => {
    if (bit >= pool.length * 8) {
      pool = createHash('sha256').update(pool).digest()
      bit = 0
    }
    const v = (pool[bit >> 3] >> (bit & 7)) & 1
    bit++
    return v === 1
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) grid[y][x] = nextBit()

  // marcadores de posição nos três cantos
  const finder = (ox: number, oy: number) => {
    for (let y = -1; y <= 7; y++)
      for (let x = -1; x <= 7; x++) {
        const gx = ox + x
        const gy = oy + y
        if (gx < 0 || gy < 0 || gx >= N || gy >= N) continue
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3))
        grid[gy][gx] = x >= 0 && x <= 6 && y >= 0 && y <= 6 && ring !== 2
      }
  }
  finder(0, 0)
  finder(N - 7, 0)
  finder(0, N - 7)
  for (let i = 8; i < N - 8; i++) {
    grid[6][i] = i % 2 === 0
    grid[i][6] = i % 2 === 0
  }
  // centro vazio (a UI sobrepõe o selo "SIMULADO")
  for (let y = 11; y <= 17; y++) for (let x = 9; x <= 19; x++) grid[y][x] = false

  const size = (N + QUIET * 2) * SCALE
  const raw = Buffer.alloc((size + 1) * size, 0xff)
  for (let py = 0; py < size; py++) {
    const row = py * (size + 1)
    raw[row] = 0 // filtro "none"
    const my = Math.floor(py / SCALE) - QUIET
    for (let px = 0; px < size; px++) {
      const mx = Math.floor(px / SCALE) - QUIET
      const dark = my >= 0 && mx >= 0 && my < N && mx < N && grid[my][mx]
      raw[row + 1 + px] = dark ? 0x1f : 0xff
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // grayscale
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return png.toString('base64')
}
