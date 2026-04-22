import type { Metadata } from 'next'
import '@/styles/globals.css'
import { AuthProvider } from '@/contexts/AuthContext'
import { DataProvider } from '@/contexts/DataContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { PropertyProvider } from '@/contexts/PropertyContext'
import { Toaster } from 'react-hot-toast'

export const metadata: Metadata = {
  title: 'Casa Coach',
  description: 'Sistema operacional da residência privada.',
}

// Inline SVG favicon: sage-500 circle with an italic Fraunces "cc"
// monogram. Keeps us free of public/favicon.ico drift and renders
// crisply at any resolution. Uses encodeURIComponent to stay valid
// in a data-URL. Matches the admin favicon 1:1.
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="%233E5435"/><text x="32" y="44" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-size="30" font-weight="500" font-style="italic" fill="%23FBF9F5">cc</text></svg>`

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR">
      <head>
        {/* Favicon — SVG first (modern browsers prefer it), ICO is
            fallback in public/ for legacy browsers. */}
        <link rel="icon" href={`data:image/svg+xml;utf8,${FAVICON_SVG}`} type="image/svg+xml" />
        <link rel="apple-touch-icon" href={`data:image/svg+xml;utf8,${FAVICON_SVG}`} />

        {/* Fonts — Casa Coach brand v2 (§4 of the brand book).
            Fraunces replaces Playfair; Inter covers UI; JetBrains Mono
            for numerical / technical labels. Variable-weight fonts
            with opsz axis for Fraunces so large display sizes look
            right without a second request. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,400&family=Inter:wght@300;400;500;600&family=JetBrains+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="min-h-screen bg-cc-surface">
        <AuthProvider>
          <ThemeProvider>
            <PropertyProvider>
              <DataProvider>
                {children}
              </DataProvider>
            </PropertyProvider>
          </ThemeProvider>
          <Toaster
            position="top-right"
            toastOptions={{
              // v2 tokens — matches .cc-card + .cc-border
              style: {
                background: '#FBF9F5',      // cc-surface (bone-50)
                color: '#2A2A25',           // cc-text (ink-500)
                borderRadius: '14px',       // cc-lg
                border: '1px solid #ECE5D7', // cc-border (bone-200)
                boxShadow: '0 4px 6px rgba(42,42,37,0.06), 0 2px 4px rgba(42,42,37,0.04)',
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: '14px',
              },
              success: {
                iconTheme: { primary: '#3E5435', secondary: '#FBF9F5' }, // cc-action
              },
              error: {
                iconTheme: { primary: '#B06B43', secondary: '#FBF9F5' }, // cc-alert
              },
            }}
          />
        </AuthProvider>
      </body>
    </html>
  )
}
