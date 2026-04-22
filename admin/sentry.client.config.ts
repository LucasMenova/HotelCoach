// Sentry — browser-side bootstrap for the ADMIN app.
//
// Separate project from the main app (casa-coach-admin vs casa-coach-main)
// so alerts + quotas are scoped independently. Admin traffic is tiny
// compared to the main app, so a higher trace sample rate makes sense.

import * as Sentry from '@sentry/nextjs'

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    // Admin has 3 users total; 100% tracing costs basically nothing
    // and makes debugging a single admin's action trivial.
    tracesSampleRate: 1.0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    integrations: [
      Sentry.replayIntegration({
        // Admin sees cross-tenant data — mask everything to keep PII
        // out of session replays.
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    ],
    ignoreErrors: [
      'NetworkError',
      'Failed to fetch',
      'ResizeObserver loop',
    ],
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV || 'development',
  })
}
