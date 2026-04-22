import type { Metadata } from 'next'
import './globals.css'
import { Toaster } from 'react-hot-toast'

export const metadata: Metadata = {
  title: 'Casa Coach — Admin',
  description: 'Interno. Não para uso público.',
  robots: { index: false, follow: false },
  icons: {
    // 32×32 inline SVG of the monograma in a sage circle — no external
    // asset, no cache-busting headaches. Matches brand-book.html §2.
    icon: [
      {
        url:
          'data:image/svg+xml;utf8,' +
          encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
              <circle cx="16" cy="16" r="16" fill="#3E5435"/>
              <text x="16" y="21.5" text-anchor="middle"
                    font-family="Fraunces, Georgia, serif"
                    font-size="14" font-weight="500"
                    font-style="italic" fill="white">cc</text>
            </svg>`,
          ),
      },
    ],
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="antialiased">
        {children}
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3200,
            style: {
              background: '#FFFFFF',
              color: '#2A2A25',
              border: '1px solid #ECE5D7',
              borderRadius: '12px',
              fontSize: '13px',
              boxShadow: '0 4px 6px rgba(42,42,37,0.06), 0 2px 4px rgba(42,42,37,0.04)',
            },
            success: {
              iconTheme: { primary: '#3E5435', secondary: '#EEF1EC' },
            },
            error: {
              iconTheme: { primary: '#B06B43', secondary: '#FAF0E9' },
            },
          }}
        />
      </body>
    </html>
  )
}
