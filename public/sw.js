/**
 * Domus Service Worker — latência ~0 em atualizações.
 *
 * Estratégia (intencionalmente simples):
 *   - install:   skipWaiting() — não fica esperando fechar abas pra ativar
 *   - activate:  clients.claim() — assume controle imediato dos clientes abertos
 *   - fetch:     network-first com fallback de cache pra navegação offline
 *
 * Versionar:
 *   - SW_VERSION é regravado a cada build pelo /api/sw-version (cache-busted)
 *   - quando muda, o browser reinstala o SW → controllerchange → reload silencioso
 *
 * O que NÃO fazemos:
 *   - cache agressivo do app shell (quebra latência zero)
 *   - precache de rotas (Next.js já versiona via /_next/static)
 *   - intercept de /api/* (queremos rede sempre fresca pra dados)
 *
 * O que fazemos:
 *   - cache transparente de assets imutáveis (/_next/static/* — já têm hash)
 *   - cache do app shell mínimo só pra fallback offline
 */

const SW_VERSION = 'domus-sw-2026-04-27a'
const STATIC_CACHE = `${SW_VERSION}-static`
const RUNTIME_CACHE = `${SW_VERSION}-runtime`

// Assets que cacheamos no install — só o essencial pro shell offline.
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/icons/icon-maskable-512.svg',
  '/icons/apple-touch-icon.svg',
]

self.addEventListener('install', (event) => {
  // skipWaiting força o SW novo a virar ativo imediatamente,
  // sem esperar o usuário fechar todas as abas.
  self.skipWaiting()
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Limpa caches de versões antigas pra evitar mix.
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((k) => !k.startsWith(SW_VERSION))
          .map((k) => caches.delete(k))
      )
      // Assume controle dos clientes abertos sem reload manual.
      await self.clients.claim()
    })()
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  // Só GET. POST/PUT/DELETE sempre vão direto pra rede.
  if (request.method !== 'GET') return

  // Cross-origin (fontes Google, Supabase, etc) — passa direto.
  if (url.origin !== self.location.origin) return

  // /api/* — sempre rede, sem cache. Latência zero pra dados.
  if (url.pathname.startsWith('/api/')) return

  // /_next/static/* — assets imutáveis com hash, cache forever-and-ever.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) return cached
        const fresh = await fetch(request)
        if (fresh.ok) cache.put(request, fresh.clone())
        return fresh
      })
    )
    return
  }

  // Tudo o mais (HTML, manifest, ícones) — network-first com fallback de cache.
  // Garante que mudanças no servidor cheguem na hora; offline cai no cache.
  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(request)
        if (fresh.ok) {
          const cache = await caches.open(RUNTIME_CACHE)
          cache.put(request, fresh.clone()).catch(() => {})
        }
        return fresh
      } catch {
        const cached = await caches.match(request)
        if (cached) return cached
        // Último recurso: shell offline mínimo.
        return new Response(
          '<!doctype html><meta charset="utf-8"><title>Domus — sem conexão</title>' +
          '<body style="font-family:Inter,sans-serif;background:#FBF9F5;color:#1C1C17;padding:48px;text-align:center">' +
          '<h1 style="font-family:Fraunces,serif;font-weight:500;letter-spacing:-0.025em">Sem conexão</h1>' +
          '<p style="color:#6B6B5F">Reconecte e atualize a página.</p></body>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
      }
    })()
  )
})

// Push notification handler — Sprint 4B vai expandir, deixamos a base.
self.addEventListener('push', (event) => {
  let payload = { title: 'Domus', body: 'Nova mensagem.', url: '/' }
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
      tag: payload.tag || 'domus-default',
      data: { url: payload.url || '/' },
      // Motion sutil (Brand Book §6) — vibração não é animação visual,
      // mas ainda assim mantemos discreta.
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
      // Se já tem uma janela aberta, foca ela e navega.
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate?.(targetUrl)
          return client.focus()
        }
      }
      // Se não, abre nova.
      return self.clients.openWindow(targetUrl)
    })
  )
})

// Mensagem do cliente pedindo skip — útil pra reload imediato em update.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})
