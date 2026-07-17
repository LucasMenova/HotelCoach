import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Domus Short Stay',
  description: 'Núcleo universal de operação de campo para short stay.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  )
}
