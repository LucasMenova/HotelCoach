import * as Sentry from '@sentry/nextjs'

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: 1.0, // low volume, full trace is cheap
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
  })
}
