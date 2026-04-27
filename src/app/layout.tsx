import type { Metadata, Viewport } from 'next'
import '@/styles/globals.css'
import { AuthProvider } from '@/contexts/AuthContext'
import { DataProvider } from '@/contexts/DataContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { PropertyProvider } from '@/contexts/PropertyContext'
import { Toaster } from 'react-hot-toast'
import { PWASplash } from '@/components/pwa/PWASplash'
import { PWAUpdateGate } from '@/components/pwa/PWAUpdateGate'
import { PWAInstallBanner } from '@/components/pwa/PWAInstallBanner'

export const metadata: Metadata = {
  title: 'Domus',
  description: 'Hospitality OS — silent luxury.',
  applicationName: 'Domus Hotels',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Domus',
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FBF9F5' },
    { media: '(prefers-color-scheme: dark)',  color: '#1C1C17' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

// Favicon DOMUS — selo sage-500 + monograma "D" (Fraunces, §2.1b).
// Italic em tamanhos ≥ 40px; em 32×32 o favicon renderiza melhor em
// roman com peso 500 (legibilidade). Mesmo SVG usado pro apple-touch.
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="%233E5435"/><text x="32" y="44" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-size="40" font-weight="500" font-style="italic" letter-spacing="-0.02em" fill="%23FBF9F5">D</text></svg>`

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="icon" href={`data:image/svg+xml;utf8,${FAVICON_SVG}`} type="image/svg+xml" />
        {/* apple-touch-icon: PWA do iOS usa pra ícone na tela inicial. SVG aceito iOS 15+. */}
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.svg" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.svg" />
        {/* Telas iOS legadas usavam meta apple-mobile-web-app-* — Next 14 já gera via metadata.appleWebApp acima. */}

        {/* DOMUS typography stack (Brand Book §4):
            · Fraunces    — display + wordmark (opsz variable 9→144).
            · Inter       — UI, body, labels (pesos 400/500/600).
            · IBM Plex Mono — dados, timestamps, IDs, carimbos.
            Preconnect pro gstatic acelera o handshake inicial. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400&family=Inter:wght@300;400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="min-h-screen bg-cc-surface antialiased">
        {/* Watchdog inline: roda ANTES do React montar. Se em 6s a hidratação
            não tiver marcado o body, é quase sempre porque um SW antigo está
            servindo HTML com chunks JS que não existem mais. Limpa SW + caches
            e recarrega — uma vez por sessão pra evitar loop. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(sessionStorage.getItem('domus_sw_nuked')==='1')return;}catch(e){}setTimeout(function(){if(document.body&&document.body.getAttribute('data-domus-hydrated')==='1')return;try{sessionStorage.setItem('domus_sw_nuked','1');}catch(e){}console.warn('[domus] watchdog: limpando SW + caches');var p=Promise.resolve();if('serviceWorker' in navigator){p=navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))});}p.then(function(){if('caches' in window){return caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))})}}).then(function(){location.reload()}).catch(function(){location.reload()})},4000)})();`,
          }}
        />
        {/* Splash do PWA (1ª render por sessão, ~1.6s standalone / ~700ms web) */}
        <PWASplash />
        {/* Service worker register + reload silencioso em deploy novo */}
        <PWAUpdateGate />
        <AuthProvider>
          <ThemeProvider>
            <PropertyProvider>
              <DataProvider>
                {children}
                {/* Convite calmo de instalar — só fora de standalone, após 8s, dismiss 14d */}
                <PWAInstallBanner />
              </DataProvider>
            </PropertyProvider>
          </ThemeProvider>
          <Toaster
            position="top-right"
            toastOptions={{
              // DOMUS dToast (§7.2) — ink-700 bg, bone-50 text, radius 10px
              style: {
                background: '#1C1C17',     // ink-700
                color: '#FBF9F5',          // bone-50
                borderRadius: '10px',
                border: 'none',
                padding: '14px 18px',
                boxShadow: '0 4px 20px rgba(28,28,23,0.12)',
                fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
                fontSize: '14px',
                fontWeight: 500,
                letterSpacing: '-0.005em',
                maxWidth: '420px',
              },
              success: {
                iconTheme: { primary: '#C9D0BD', secondary: '#1C1C17' }, // sage-200 dot em fundo ink
              },
              error: {
                iconTheme: { primary: '#C17C74', secondary: '#FBF9F5' }, // alert-soft
              },
              duration: 5000,
            }}
          />
        </AuthProvider>
      </body>
    </html>
  )
}
