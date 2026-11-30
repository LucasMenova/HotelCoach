'use client'

/**
 * Acompanha uma cobrança aberta: lê o banco a cada `intervalMs` e, nas
 * reais, relê o provedor a cada `providerEvery` ciclos. Para quando a
 * cobrança sai de pending/authorized ou quando `enabled` vira false.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PaymentSnapshot } from '@/lib/integrations/payments/types'
import { isOpenStatus } from '@/lib/integrations/payments/types'
import { fetchPayment } from './api'

export function usePaymentPolling(
  initial: PaymentSnapshot | null,
  { enabled = true, intervalMs = 4000, providerEvery = 3 }: { enabled?: boolean; intervalMs?: number; providerEvery?: number } = {},
) {
  const [payment, setPayment] = useState<PaymentSnapshot | null>(initial)
  const tick = useRef(0)
  const id = payment?.id ?? null
  const open = isOpenStatus(payment?.status)
  const simulated = payment?.simulated ?? true

  useEffect(() => {
    setPayment(initial)
  }, [initial])

  useEffect(() => {
    if (!enabled || !id || !open) return
    let alive = true
    const timer = setInterval(async () => {
      tick.current += 1
      const refresh = !simulated && tick.current % providerEvery === 0 ? '1' : false
      const res = await fetchPayment(id, refresh)
      if (alive && res.ok) setPayment(res.payment)
    }, intervalMs)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [enabled, id, open, simulated, intervalMs, providerEvery])

  const refreshNow = useCallback(async () => {
    if (!id) return
    const res = await fetchPayment(id, simulated ? false : '1')
    if (res.ok) setPayment(res.payment)
  }, [id, simulated])

  return { payment, setPayment, refreshNow }
}
