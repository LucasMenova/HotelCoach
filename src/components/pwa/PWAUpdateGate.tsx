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
 *
 * Watchdog removido (rev 4): disparava em loop em condições normais de
 * carregamento lento (rede 3G, hydrate demorado), criando experiência pior
 * que o problema original. Cache stale é tratado pelo SW novo com
 * skipWaiting + clientsClaim + cache versionado em sw.js.
 */

import * as React from 'react'

const RELOAD_FLAG = 'domus_sw_reloading'

function shouldRegister(): boolean {
  if (typeof window === 'undefined') return false
  if (!('serviceWorker' in navigator)) return false
  if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_ENABLE_SW !== '1') {
    return false
  }
  return true
}

export function PWAUpdateGate() {
  React.useEffect(() => {
    if (!shouldRegister()) return

    let registration: ServiceWorkerRegistration | null = null

    const promote = (sw: ServiceWorker | null) => {
      if (sw && sw.state === 'installed' && navigator.serviceWorker.controller) {
        sw.postMessage({ type: 'SKIP_WAITING' })
      }
    }

    const onUpdateFound = () => {
      const sw = registration?.installing
      if (!sw) return
      sw.addEventListener('statechange', () => promote(sw))
    }

    const onControllerChange = () => {
      try {
        if (sessionStorage.getItem(RELOAD_FLAG) === '1') return
        sessionStorage.setItem(RELOAD_FLAG, '1')
      } catch {}
      window.location.reload()
    }

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        registration = reg
        if (reg.waiting && navigator.serviceWorker.controller) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' })
        }
        reg.addEventListener('updatefound', onUpdateFound)
      })
      .catch((err) => {
        console.warn('[domus] SW registration failed:', err)
      })

    const checkForUpdate = () => {
      registration?.update().catch(() => {})
    }
    window.addEventListener('focus', checkForUpdate)
    window.addEventListener('online', checkForUpdate)

    const clearReloadFlag = setTimeout(() => {
      try { sessionStorage.removeItem(RELOAD_FLAG) } catch {}
    }, 4000)

    return () => {
      clearTimeout(clearReloadFlag)
      window.removeEventListener('focus', checkForUpdate)
      window.removeEventListener('online', checkForUpdate)
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange)
    }
  }, [])

  return null
}

export default PWAUpdateGate
