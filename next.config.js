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
      'images.pokemontcg.io',
      'cards.scryfall.io',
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
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=()' },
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
