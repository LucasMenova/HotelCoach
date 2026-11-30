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
import { CookieBanner } from '@/components/shared/CookieBanner'
import { FxProvider } from '@/components/fx/FxProvider'

export const metadata: Metadata = {
  title: {
    default: 'Mobius Hotel',
    template: '%s · Mobius Hotel',
  },
  description: 'Mobius Hotel — o sistema operacional do hotel boutique. Reservas, distribuição, receita e hóspede numa superfície contínua.',
  applicationName: 'Mobius Hotel',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Mobius Hotel',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: {
    telephone: false,
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#EFE8DA' },
    { media: '(prefers-color-scheme: dark)',  color: '#061A20' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

// Favicon Mobius Hotel — monograma Möbius (hastes + fita) em marfim sobre
// petróleo, bloco ember na torção. Mesmo desenho do MobiusMark.
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="%230E2A33"/><g transform="translate(8 8) scale(1)" fill="none" stroke="%23EDE4D3" stroke-width="3" stroke-linecap="round"><line x1="9" y1="6" x2="9" y2="42"/><line x1="39" y1="6" x2="39" y2="42"/><path d="M9 6Q16 18 24 24"/><path d="M24 24Q32 18 39 6"/><path d="M24 24Q32 30 39 42" opacity=".42"/><path d="M9 42Q16 30 24 24" opacity=".42"/></g><rect x="29.5" y="29.5" width="5" height="5" rx=".6" fill="%23D9621C"/></svg>`

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        {/* Aplica tema e modo de efeitos antes da primeira pintura (sem flash). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var d=document.documentElement;if(localStorage.getItem('hotel-coach-theme')==='dark')d.classList.add('dark');var f=localStorage.getItem('mh-fx');if(f==='lite'||f==='full')d.dataset.fx=f}catch(e){}",
          }}
        />
        <link rel="icon" href={`data:image/svg+xml;utf8,${FAVICON_SVG}`} type="image/svg+xml" />
        {/* apple-touch-icon: PWA do iOS usa pra ícone na tela inicial. SVG aceito iOS 15+. */}
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.svg" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.svg" />
        {/* Telas iOS legadas usavam meta apple-mobile-web-app-* — Next 14 já gera via metadata.appleWebApp acima. */}

        {/* Mobius Hotel typography:
            · Fraunces       — display + wordmark Möbius (opsz 9→144).
            · Inter          — UI, body, labels.
            · JetBrains Mono — dados, kickers, carimbos (herança Möbius).
            IBM Plex Mono segue carregada como fallback. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400&family=Inter:wght@300;400;500;600&family=IBM+Plex+Mono:wght@400;500&family=JetBrains+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="min-h-screen antialiased">
        {/* Splash do PWA (1ª render por sessão, ~1.6s standalone / ~700ms web) */}
        <PWASplash />
        {/* Service worker register + reload silencioso em deploy novo */}
        <PWAUpdateGate />
        <FxProvider>
        <AuthProvider>
          <ThemeProvider>
            <PropertyProvider>
              <DataProvider>
                {children}
                {/* Convite calmo de instalar — só fora de standalone, após 8s, dismiss 14d */}
                <PWAInstallBanner />
                {/* LGPD · Art. 7 I — opt-in granular pra cookies não essenciais.
                    Some após decisão (persistida em localStorage + /profile se logado). */}
                <CookieBanner />
              </DataProvider>
            </PropertyProvider>
          </ThemeProvider>
          <Toaster
            position="top-right"
            toastOptions={{
              // Toast Mobius — vidro petróleo, texto marfim, pílula
              style: {
                background: 'rgba(14, 42, 51, 0.82)',
                color: '#F4EEE3',
                borderRadius: '18px',
                border: '1px solid rgba(237, 228, 211, 0.14)',
                padding: '14px 18px',
                boxShadow: 'inset 0 1px 0 rgba(237,228,211,0.12), 0 18px 40px -16px rgba(4,18,22,0.6)',
                backdropFilter: 'blur(18px) saturate(160%)',
                WebkitBackdropFilter: 'blur(18px) saturate(160%)',
                fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
                fontSize: '14px',
                fontWeight: 500,
                letterSpacing: '-0.005em',
                maxWidth: '420px',
              },
              success: {
                iconTheme: { primary: '#6FB5AC', secondary: '#0E2A33' },
              },
              error: {
                iconTheme: { primary: '#E07A86', secondary: '#0E2A33' },
              },
              duration: 5000,
            }}
          />
        </AuthProvider>
        </FxProvider>
      </body>
    </html>
  )
}
