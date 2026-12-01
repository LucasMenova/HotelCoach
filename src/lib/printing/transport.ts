/**
 * Envio de bytes ESC/POS para a impressora, por feature-detect:
 *   1. ponte nativa do app desktop (Electron, Fase B) — `window.mobiusDesktop.printRaw`
 *   2. Web Serial (Chrome/Edge desktop; impressoras USB-serial/Bluetooth SPP)
 *   3. WebUSB (Chrome/Edge; impressoras USB classe vendor/printer)
 * Sem nada disso, quem chama cai no `window.print()` (browser-print.ts).
 * Nunca lança por falta de suporte: devolve 'unsupported'.
 */

export type RawTransport = 'escpos_serial' | 'escpos_usb'

type DesktopBridge = { printRaw?: (printerName: string | null, data: Uint8Array) => Promise<void> }

// Tipos mínimos (Web Serial/WebUSB não estão no lib.dom do TS 5 sem @types extras).
type SerialPortLike = {
  open(o: { baudRate: number }): Promise<void>
  close(): Promise<void>
  writable: WritableStream<Uint8Array> | null
}
type SerialLike = { getPorts(): Promise<SerialPortLike[]>; requestPort(o?: unknown): Promise<SerialPortLike> }
type UsbEndpointLike = { direction: 'in' | 'out'; type: string; endpointNumber: number }
type UsbAltLike = { endpoints: UsbEndpointLike[] }
type UsbInterfaceLike = { interfaceNumber: number; alternate: UsbAltLike }
type UsbDeviceLike = {
  opened: boolean
  configuration: { interfaces: UsbInterfaceLike[] } | null
  open(): Promise<void>
  close(): Promise<void>
  selectConfiguration(n: number): Promise<void>
  claimInterface(n: number): Promise<void>
  releaseInterface(n: number): Promise<void>
  transferOut(ep: number, data: BufferSource): Promise<unknown>
}
type UsbLike = { getDevices(): Promise<UsbDeviceLike[]>; requestDevice(o: { filters: unknown[] }): Promise<UsbDeviceLike> }

function nav(): (Navigator & { serial?: SerialLike; usb?: UsbLike }) | null {
  return typeof navigator === 'undefined' ? null : (navigator as Navigator & { serial?: SerialLike; usb?: UsbLike })
}
function desktop(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { mobiusDesktop?: DesktopBridge }).mobiusDesktop ?? null
}

export type PrintCapabilities = { desktop: boolean; serial: boolean; usb: boolean }

export function detectCapabilities(): PrintCapabilities {
  const n = nav()
  return {
    desktop: typeof desktop()?.printRaw === 'function',
    serial: !!n?.serial && typeof window !== 'undefined' && window.isSecureContext,
    usb: !!n?.usb && typeof window !== 'undefined' && window.isSecureContext,
  }
}

export type SendResult = 'sent' | 'unsupported' | 'no_device'

const SERIAL_BAUD = 9600

async function sendSerial(data: Uint8Array, allowPrompt: boolean): Promise<SendResult> {
  const serial = nav()?.serial
  if (!serial) return 'unsupported'
  let port = (await serial.getPorts())[0]
  if (!port) {
    if (!allowPrompt) return 'no_device'
    try { port = await serial.requestPort() } catch { return 'no_device' }
  }
  await port.open({ baudRate: SERIAL_BAUD })
  try {
    const writer = port.writable?.getWriter()
    if (!writer) return 'no_device'
    try { await writer.write(data) } finally { writer.releaseLock() }
  } finally {
    await port.close().catch(() => undefined)
  }
  return 'sent'
}

async function sendUsb(data: Uint8Array, allowPrompt: boolean): Promise<SendResult> {
  const usb = nav()?.usb
  if (!usb) return 'unsupported'
  let dev = (await usb.getDevices())[0]
  if (!dev) {
    if (!allowPrompt) return 'no_device'
    // Classe 7 = impressora; muitas térmicas são classe vendor (0xff).
    try { dev = await usb.requestDevice({ filters: [{ classCode: 7 }, { classCode: 0xff }] }) } catch { return 'no_device' }
  }
  if (!dev.opened) await dev.open()
  if (!dev.configuration) await dev.selectConfiguration(1)
  const iface = dev.configuration?.interfaces.find(i => i.alternate.endpoints.some(e => e.direction === 'out' && e.type === 'bulk'))
  const ep = iface?.alternate.endpoints.find(e => e.direction === 'out' && e.type === 'bulk')
  if (!iface || !ep) return 'no_device'
  await dev.claimInterface(iface.interfaceNumber)
  try {
    // Pedaços de 4 KB: alguns firmwares descartam transferências grandes.
    for (let off = 0; off < data.length; off += 4096) {
      await dev.transferOut(ep.endpointNumber, data.slice(off, off + 4096))
    }
  } finally {
    await dev.releaseInterface(iface.interfaceNumber).catch(() => undefined)
    await dev.close().catch(() => undefined)
  }
  return 'sent'
}

/**
 * Envia bytes ESC/POS. `allowPrompt` deve ser true só dentro de um gesto do
 * usuário (clique): o navegador exige isso para abrir o seletor de porta.
 */
export async function sendRaw(
  data: Uint8Array,
  transport: RawTransport,
  opts: { printerName?: string | null; allowPrompt?: boolean } = {},
): Promise<SendResult> {
  const bridge = desktop()
  if (bridge?.printRaw) {
    await bridge.printRaw(opts.printerName ?? null, data)
    return 'sent'
  }
  if (transport === 'escpos_serial') return sendSerial(data, !!opts.allowPrompt)
  return sendUsb(data, !!opts.allowPrompt)
}
