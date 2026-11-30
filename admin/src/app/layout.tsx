import type { Metadata } from 'next'
import './globals.css'
import { Toaster } from 'react-hot-toast'

export const metadata: Metadata = {
  title: 'Mobius Hotel — Admin',
  description: 'Interno. Não para uso público.',
  robots: { index: false, follow: false },
  icons: {
    // 32×32 inline SVG do monograma DOMUS: "D" italic Fraunces num
    // círculo sage-500 (§2.1b). Sem asset externo, sem cache-bust.
    icon: [
      {
        url:
          'data:image/svg+xml;utf8,' +
          encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
              <circle cx="16" cy="16" r="16" fill="#1F5C5E"/>
              <text x="16" y="22" text-anchor="middle"
                    font-family="Fraunces, Georgia, serif"
                    font-size="20" font-weight="500"
                    font-style="italic"
                    letter-spacing="-0.025em" fill="#F7F2E8">D</text>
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
              color: '#2A444C',
              border: '1px solid #E3D8C3',
              borderRadius: '12px',
              fontSize: '13px',
              boxShadow: '0 4px 6px rgba(14, 42, 51,0.06), 0 2px 4px rgba(14, 42, 51,0.04)',
            },
            success: {
              iconTheme: { primary: '#1F5C5E', secondary: '#E9F1EF' },
            },
            error: {
              iconTheme: { primary: '#BF5216', secondary: '#FDF1E8' },
            },
          }}
        />
      </body>
    </html>
  )
}
