'use client'

/**
 * useChatPush — gerencia Web Push subscription do device atual.
 *
 * Estados:
 *   - status: 'unsupported' | 'denied' | 'default' | 'granted' | 'subscribed'
 *   - canPrompt: pode mostrar UI pra pedir permissão?
 *   - subscribe(): pede permissão + cria PushSubscription + persiste no server
 *   - unsubscribe(): cancela localmente + remove do server
 *
 * Plataforma:
 *   - Android/Chrome/Edge: funciona em qualquer aba HTTPS.
 *   - iOS Safari: APENAS em PWA standalone (display-mode: standalone). Web
 *     normal o iOS bloqueia o registerServiceWorker push silently.
 *   - Desktop: igual Android.
 *
 * Latência zero: a subscribe é fire-and-forget — UI não fica esperando.
 */
import { useCallback, useEffect, useState } from 'react'

export type PushStatus = 'unsupported' | 'denied' | 'default' | 'granted' | 'subscribed'

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  if ((window.navigator as unknown as { standalone?: boolean }).standalone) return true
  return false
}

function isIOS(): boolean {
  if (typeof window === 'undefined') return false
  return /iPhone|iPad|iPod/.test(window.navigator.userAgent)
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function useChatPush() {
  const [status, setStatus] = useState<PushStatus>('default')
  const [supported, setSupported] = useState(true)

  const refresh = useCallback(async () => {
    if (typeof window === 'undefined') return

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setSupported(false)
      setStatus('unsupported')
      return
    }
    // iOS web (sem PWA standalone) — Apple bloqueia push
    if (isIOS() && !isStandalone()) {
      setSupported(false)
      setStatus('unsupported')
      return
    }

    setSupported(true)

    const perm = Notification.permission
    if (perm === 'denied') { setStatus('denied'); return }
    if (perm !== 'granted') { setStatus('default'); return }

    // Já permitido — checa se tem subscription ativa
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      setStatus(sub ? 'subscribed' : 'granted')
    } catch {
      setStatus('granted')
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const subscribe = useCallback(async (): Promise<boolean> => {
    if (!supported) return false

    try {
      // 1. Permissão
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') {
        setStatus(perm as PushStatus)
        return false
      }

      // 2. Garante service worker registrado
      let reg = await navigator.serviceWorker.getRegistration()
      if (!reg) {
        reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      }
      await navigator.serviceWorker.ready

      // 3. Pega chave VAPID pública
      const keyRes = await fetch('/api/push/vapid-public-key')
      const keyJson = await keyRes.json()
      if (!keyJson?.publicKey) {
        console.warn('[push] VAPID public key indisponível')
        return false
      }

      // 4. Subscribe no PushManager
      // NOTE: cast de Uint8Array → BufferSource pq lib.dom no TS estrito
      // tipa applicationServerKey como BufferSource e o Uint8Array<ArrayBufferLike>
      // do TS 5.x não satisfaz diretamente (mesmo sendo ArrayBufferView).
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        const appServerKey = urlBase64ToUint8Array(keyJson.publicKey)
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey.buffer as ArrayBuffer,
        })
      }

      // 5. Persiste no server
      const json = sub.toJSON()
      const r = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth },
          user_agent: navigator.userAgent,
        }),
      })
      if (!r.ok) {
        console.warn('[push] persist failed:', r.status)
        return false
      }

      setStatus('subscribed')
      return true
    } catch (err) {
      console.warn('[push] subscribe error:', err)
      return false
    }
  }, [supported])

  return {
    status,
    supported,
    canPrompt: supported && (status === 'default' || status === 'granted'),
    isStandalone: isStandalone(),
    isIOS: isIOS(),
    subscribe,
    refresh,
  }
}
