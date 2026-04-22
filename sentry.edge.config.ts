// Sentry — Next.js Edge Runtime bootstrap.
//
// Runs in middleware.ts and any route handlers flagged with
// `export const runtime = 'edge'`. Main app middleware is edge, so
// auth-gate errors surface through here.

import * as Sentry from '@sentry/nextjs'

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
  })
}
