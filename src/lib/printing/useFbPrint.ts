'use client'

/**
 * useFbPrint — imprime via de cozinha, pré-conta e recibo de uma comanda.
 *
 * Busca `fb_print_payload` (registra a via no event_log), monta os
 * documentos e envia por ESC/POS quando o outlet está configurado para isso
 * e o navegador/desktop suporta; senão (ou se falhar) usa `window.print()`.
 */
import { useCallback, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { buildDocs, type PrintDoc, type PrintKind, type PrintPayload } from './receipt-model'
import { printDocsInBrowser } from './browser-print'
import { renderEscPosMany } from './escpos'
import { sendRaw } from './transport'

export type FbPrintOptions = {
  fireSeq?: number | null
  station?: string | null
  paymentId?: string | null
  /** disparo automático (envio à cozinha): respeita auto_print das estações e não abre seletor de porta */
  auto?: boolean
}

/** Envia documentos já montados (usado também pelo teste de impressão). */
export async function dispatchDocs(
  docs: PrintDoc[],
  transport: 'browser' | 'escpos_serial' | 'escpos_usb',
  opts: { allowPrompt?: boolean } = {},
): Promise<'escpos' | 'browser'> {
  if (docs.length === 0) return 'browser'
  if (transport !== 'browser') {
    try {
      // Uma remessa por impressora (a ponte desktop sabe rotear pelo nome).
      const groups = new Map<string, PrintDoc[]>()
      for (const d of docs) {
        const key = d.printerName ?? ''
        groups.set(key, [...(groups.get(key) ?? []), d])
      }
      let allSent = true
      for (const [printer, list] of Array.from(groups.entries())) {
        const r = await sendRaw(renderEscPosMany(list), transport, { printerName: printer || null, allowPrompt: opts.allowPrompt })
        if (r !== 'sent') { allSent = false; break }
      }
      if (allSent) return 'escpos'
    } catch {
      // cai para o navegador
    }
  }
  await printDocsInBrowser(docs)
  return 'browser'
}

export function useFbPrint(tt: (key: string, fallback: string) => string) {
  const [busy, setBusy] = useState<PrintKind | null>(null)

  const print = useCallback(async (orderId: string, kind: PrintKind, opts: FbPrintOptions = {}): Promise<boolean> => {
    setBusy(kind)
    try {
      const { data, error } = await supabase.rpc('fb_print_payload', {
        p_order_id: orderId,
        p_kind: kind,
        p_fire_seq: opts.fireSeq ?? null,
        p_station: opts.station ?? null,
        p_payment_id: opts.paymentId ?? null,
      })
      const r = data as (PrintPayload | { ok: false; error: string }) | null
      if (error || !r || !r.ok) {
        const code = error?.message || (r && !r.ok ? r.error : 'unknown')
        if (!opts.auto) {
          toast.error(
            code === 'nothing_sent' ? tt('fb.print.nothingSent', 'Nada foi enviado à cozinha ainda.')
              : code === 'payment_not_found' ? tt('fb.print.noPayment', 'Nenhum pagamento para imprimir.')
              : `${tt('fb.print.error', 'Não foi possível imprimir. Tente de novo em um momento.')} · ${code}`,
          )
        }
        return false
      }
      const docs = buildDocs(r, { onlyAutoPrint: opts.auto })
      if (docs.length === 0) return false
      const via = await dispatchDocs(docs, r.print.transport, { allowPrompt: !opts.auto })
      if (via === 'escpos') toast.success(tt('fb.print.sent', 'Enviado à impressora'))
      return true
    } finally {
      setBusy(null)
    }
  }, [tt])

  return { print, busy }
}
