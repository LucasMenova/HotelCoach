import type { Metadata, Viewport } from 'next'
import './globals.css'
import { Toaster } from 'react-hot-toast'
import { GlassPointer } from '@/components/Appearance'

// Favicon — monograma Möbius (hastes + fita) em marfim sobre petróleo,
// bloco ember na torção. Mesmo desenho do favicon do app principal.
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0E2A33"/><g transform="translate(8 8)" fill="none" stroke="#EDE4D3" stroke-width="3" stroke-linecap="round"><line x1="9" y1="6" x2="9" y2="42"/><line x1="39" y1="6" x2="39" y2="42"/><path d="M9 6Q16 18 24 24"/><path d="M24 24Q32 18 39 6"/><path d="M24 24Q32 30 39 42" opacity=".42"/><path d="M9 42Q16 30 24 24" opacity=".42"/></g><rect x="29.5" y="29.5" width="5" height="5" rx=".6" fill="#D9621C"/></svg>`

export const metadata: Metadata = {
  title: {
    default: 'Mobius Hotel — Admin',
    template: '%s · Mobius Hotel Admin',
  },
  applicationName: 'Mobius Hotel Admin',
  description: 'Interno. Não para uso público.',
  robots: { index: false, follow: false },
  icons: {
    icon: [{ url: 'data:image/svg+xml;utf8,' + encodeURIComponent(FAVICON_SVG), type: 'image/svg+xml' }],
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#EFE8DA' },
    { media: '(prefers-color-scheme: dark)', color: '#061A20' },
  ],
}

// Aplica tema + modo de efeitos antes do primeiro paint (sem flash).
// Chaves e regra 'auto' espelham components/Appearance.tsx.
const BOOT_SCRIPT = `(function(){try{var d=document.documentElement;if(localStorage.getItem('mh-admin-theme')==='dark')d.classList.add('dark');var f=localStorage.getItem('mh-admin-fx')||'auto';if(f!=='full'&&f!=='lite'){var n=navigator,c=n.hardwareConcurrency||8,m=n.deviceMemory||8,s=n.connection&&n.connection.saveData,r=window.matchMedia&&matchMedia('(prefers-reduced-transparency: reduce)').matches;f=(c<=4||m<=4||s||r)?'lite':'full'}d.setAttribute('data-fx',f)}catch(e){}})();`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        {/* Tipografia Mobius Hotel: Fraunces (display + wordmark),
            Inter (UI), JetBrains Mono (dados, kickers). */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400&family=Inter:wght@300;400;500;600&family=JetBrains+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="antialiased">
        <GlassPointer />
        {children}
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3200,
            // Toast Mobius — vidro petróleo, texto marfim, pílula
            style: {
              background: 'rgba(14, 42, 51, 0.84)',
              color: '#F4EEE3',
              borderRadius: '18px',
              border: '1px solid rgba(237, 228, 211, 0.14)',
              padding: '12px 16px',
              boxShadow: 'inset 0 1px 0 rgba(237,228,211,0.12), 0 18px 40px -16px rgba(4,18,22,0.6)',
              backdropFilter: 'blur(18px) saturate(160%)',
              WebkitBackdropFilter: 'blur(18px) saturate(160%)',
              fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
              fontSize: '13px',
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
          }}
        />
      </body>
    </html>
  )
}
