const { withSentryConfig } = require('@sentry/nextjs')

/** @type {import('next').NextConfig} */
const nextConfig = {
  webpack: (config) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true }
    return config
  },
  images: {
    domains: [
      'images.unsplash.com',
      'upload.wikimedia.org',
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), notifications=(self), push=(self)' },
        ],
      },
      // Service worker: nunca cacheia. Crítico pra latência zero — se o browser
      // ou CDN cachear, novos deploys ficariam invisíveis.
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      // Manifest: revalida toda hora — mudança de nome/logo aparece em ≤ 60s.
      {
        source: '/manifest.webmanifest',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=60, must-revalidate' },
          { key: 'Content-Type', value: 'application/manifest+json' },
        ],
      },
      // Ícones do PWA: stale-while-revalidate — instantâneo + atualiza em background.
      {
        source: '/icons/(.*)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=300, stale-while-revalidate=86400' },
        ],
      },
    ]
  },
}

// Wrap with Sentry ONLY when a DSN is configured. Without a DSN we skip
// the wrapper so local dev doesn't need Sentry env vars + so the build
// doesn't try to upload sourcemaps it shouldn't.
//
// When enabling in Vercel: set these env vars in the project dashboard:
//   NEXT_PUBLIC_SENTRY_DSN   (from the Sentry project — public by design)
//   SENTRY_ORG               (your Sentry org slug)
//   SENTRY_PROJECT           (project slug — e.g. "casa-coach-main")
//   SENTRY_AUTH_TOKEN        (personal auth token with project:releases)
const shouldWrap = !!process.env.NEXT_PUBLIC_SENTRY_DSN

module.exports = shouldWrap
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      widenClientFileUpload: true,
      hideSourceMaps: true,
      disableLogger: true,
      // Tunnel route — sends events via our origin so ad-blockers don't
      // eat them. /monitoring is served by Next.js automatically when
      // @sentry/nextjs is installed.
      tunnelRoute: '/monitoring',
      silent: !process.env.CI,
    })
  : nextConfig
