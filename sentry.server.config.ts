// Sentry — Node.js server-side bootstrap.
//
// Runs in Next.js API routes, Server Components, and middleware.
// Captures uncaught exceptions + unhandled rejections server-side.

import * as Sentry from '@sentry/nextjs'

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
  })
}
