const { withSentryConfig } = require('@sentry/nextjs')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Admin app is sensitive — deny framing everywhere, no indexing, strict
  // referrer. These headers are applied on every response from the admin
  // Next.js server (both dev and prod builds).
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, nosnippet, noarchive' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
}

// Separate Sentry project from the main app. When enabling in Vercel:
//   NEXT_PUBLIC_SENTRY_DSN   (admin-specific DSN)
//   SENTRY_ORG               (same org as main)
//   SENTRY_PROJECT           ("casa-coach-admin")
//   SENTRY_AUTH_TOKEN        (scoped to the admin project)
const shouldWrap = !!process.env.NEXT_PUBLIC_SENTRY_DSN

module.exports = shouldWrap
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      widenClientFileUpload: true,
      hideSourceMaps: true,
      disableLogger: true,
      tunnelRoute: '/monitoring',
      silent: !process.env.CI,
    })
  : nextConfig
