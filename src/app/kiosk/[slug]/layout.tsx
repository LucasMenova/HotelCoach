import type { Metadata, Viewport } from 'next'

export const metadata: Metadata = {
  title: 'Quiosque',
  robots: { index: false, follow: false },
}

export const viewport: Viewport = {
  themeColor: '#0E2A33',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
}

/**
 * Tela de quiosque: sem banners globais (cookies/instalar PWA) por cima do
 * atendimento — o quiosque não usa cookies opcionais e não é instalável.
 */
export default function KioskLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <style>{`
        body:has(.mh-kiosk-root) [aria-labelledby="cookie-banner-title"],
        body:has(.mh-kiosk-root) [role="dialog"][aria-label^="Instalar Mobius"] { display: none !important; }
        body:has(.mh-kiosk-root) { overscroll-behavior: none; -webkit-user-select: none; user-select: none; }
        body:has(.mh-kiosk-root) input, body:has(.mh-kiosk-root) textarea { -webkit-user-select: text; user-select: text; }
      `}</style>
      {children}
    </>
  )
}
