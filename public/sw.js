/**
 * Mobius Hotel Service Worker — minimalista por design.
 *
 * Lições aprendidas: cache aggressive em SW + Next.js + deploys frequentes
 * = bugs de chunks defasados que travam hidratação. Removi todo cache de
 * runtime. SW agora só serve pra:
 *
 *   1. install:   skipWaiting() — sai do estado waiting na hora
 *   2. activate:  clients.claim() — assume os clientes na hora
 *   3. push:      mostra notificação (Web Push)
 *   4. notificationclick: foca/abre janela apropriada
 *
 * NÃO interceptamos fetch — todos os requests vão direto pra rede com
 * o cache HTTP do browser fazendo o serviço (Cache-Control headers do
 * Vercel/Next já são corretos: chunks /_next/static/ imutáveis, HTML
 * revalidado, manifest com max-age 60).
 *
 * Resultado: deploys novos aparecem na hora, sem cache stale, sem
 * watchdog reload, sem flash de jogo.
 */

const SW_VERSION = 'mobius-sw-2026-11-30a'

self.addEventListener('install', (event) => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Limpa todos os caches que o SW antigo possa ter criado.
      try {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      } catch {}
      await self.clients.claim()
    })()
  )
})

// Push notification — Sprint 4B
self.addEventListener('push', (event) => {
  let payload = { title: 'Mobius Hotel', body: 'Nova mensagem.', url: '/' }
  try {
    if (event.data) payload = { ...payload, ...event.data.json() }
  } catch {
    if (event.data) payload.body = event.data.text()
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.svg',
      badge: '/icons/icon-192.svg',
      tag: payload.tag || 'mobius-default',
      data: { url: payload.url || '/' },
      vibrate: [60, 40, 60],
      requireInteraction: false,
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = event.notification.data?.url || '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate?.(targetUrl)
          return client.focus()
        }
      }
      return self.clients.openWindow(targetUrl)
    })
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})
