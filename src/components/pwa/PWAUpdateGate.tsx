'use client'

/**
 * PWAUpdateGate — registra o service worker + força reload silencioso
 * quando uma nova versão é deployed. Latência ≈ tempo de fetch do sw.js.
 *
 * Como funciona:
 *   1. Registra /sw.js no mount.
 *   2. A cada navegação ou foco da janela, dispara update() no registration.
 *      Se houver SW novo, ele entra em "installing" → "waiting".
 *   3. Em "waiting", manda SKIP_WAITING pra ele virar ativo na hora.
 *   4. Quando o controller troca (controllerchange), reload uma vez.
 *
 * Reload é silencioso: o splash da próxima carga + a animação de page transition
 * camuflam totalmente. Usuário só percebe que "tudo está atualizado".
 *
 * O hook só roda no client e em produção (ou se NEXT_PUBLIC_ENABLE_SW=1).
 * Em dev a gente pula por padrão pra evitar o cache atrapalhar HMR.
 */

import * as React from 'react'

const RELOAD_FLAG = 'domus_sw_reloading'
const NUKE_FLAG  = 'domus_sw_nuked'
// Watchdog: se a página ficar suspensa (Suspense pendurado) por mais de 6s,
// é quase sempre porque o SW antigo está servindo HTML cacheado com chunks
// que não existem mais no servidor. Limpamos tudo e recarregamos.
const NUKE_TIMEOUT_MS = 6000

function shouldRegister(): boolean {
  if (typeof window === 'undefined') return false
  if (!('serviceWorker' in navigator)) return false
  // Em dev, só registra se explicitamente pedido — caso contrário cache atrapalha HMR.
  if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_ENABLE_SW !== '1') {
    return false
  }
  return true
}

async function nukeStaleCaches() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map(r => r.unregister()))
    }
    if ('caches' in window) {
      const keys = await caches.keys()
      await Promise.all(keys.map(k => caches.delete(k)))
    }
  } catch {
    // ignore — best effort
  }
}

export function PWAUpdateGate() {
  React.useEffect(() => {
    if (typeof window === 'undefined') return

    // Marca que React hidratou (este componente é fora de qualquer Suspense
    // ou Provider — se rodar, JS carregou ok).
    document.body.setAttribute('data-domus-hydrated', '1')

    // Watchdog: se app não conseguir hidratar por mais de 6s (sintoma de
    // SW antigo cacheado com chunks defasados), limpa tudo e reload UMA vez.
    let nuked = false
    const watchdog = setTimeout(async () => {
      if (nuked) return
      try {
        if (sessionStorage.getItem(NUKE_FLAG) === '1') return // só uma vez por sessão
      } catch {}
      // Se já tem conteúdo real renderizado, está OK
      if (document.body.querySelector('[data-domus-hydrated="1"]')) return
      nuked = true
      try { sessionStorage.setItem(NUKE_FLAG, '1') } catch {}
      console.warn('[domus] watchdog: limpando SW + cache (suspeita de cache stale)')
      await nukeStaleCaches()
      window.location.reload()
    }, NUKE_TIMEOUT_MS)

    if (!shouldRegister()) {
      return () => clearTimeout(watchdog)
    }

    let registration: ServiceWorkerRegistration | null = null

    const promote = (sw: ServiceWorker | null) => {
      if (sw && sw.state === 'installed' && navigator.serviceWorker.controller) {
        // Há um SW ativo + um novo aguardando: faz a troca.
        sw.postMessage({ type: 'SKIP_WAITING' })
      }
    }

    const onUpdateFound = () => {
      const sw = registration?.installing
      if (!sw) return
      sw.addEventListener('statechange', () => promote(sw))
    }

    const onControllerChange = () => {
      // Evita loop: só recarrega se ainda não recarregou nesta janela.
      try {
        if (sessionStorage.getItem(RELOAD_FLAG) === '1') return
        sessionStorage.setItem(RELOAD_FLAG, '1')
      } catch {
        // ignore
      }
      // Reload silencioso. O splash da próxima carga camufla.
      window.location.reload()
    }

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        registration = reg
        // Se já existe um waiting, promove imediatamente.
        if (reg.waiting && navigator.serviceWorker.controller) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' })
        }
        reg.addEventListener('updatefound', onUpdateFound)
      })
      .catch((err) => {
        console.warn('[domus] SW registration failed:', err)
      })

    // Sempre que a janela volta ao foco ou mudamos de rota, checamos por update.
    const checkForUpdate = () => {
      registration?.update().catch(() => {})
    }
    window.addEventListener('focus', checkForUpdate)
    window.addEventListener('online', checkForUpdate)

    // Limpa flag de reload depois que a página carregou normalmente —
    // assim, se houver outra atualização nesta sessão, recarrega de novo.
    const clearReloadFlag = setTimeout(() => {
      try { sessionStorage.removeItem(RELOAD_FLAG) } catch {}
    }, 4000)

    return () => {
      clearTimeout(clearReloadFlag)
      clearTimeout(watchdog)
      window.removeEventListener('focus', checkForUpdate)
      window.removeEventListener('online', checkForUpdate)
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange)
    }
  }, [])

  return null
}

export default PWAUpdateGate
