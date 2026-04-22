// Sentry — browser-side bootstrap.
//
// Runs in the user's browser after hydration. Captures client errors,
// promise rejections, and Next.js runtime errors. Release info comes
// from VERCEL_GIT_COMMIT_SHA (injected automatically by Vercel).
//
// DSN is public by design — it identifies the Sentry project, not a
// secret. Still gated behind NEXT_PUBLIC_SENTRY_DSN so local dev stays
// quiet unless explicitly enabled.

import * as Sentry from '@sentry/nextjs'

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    // Tracing — 10% sample in prod, 100% in dev. Enough to spot slow
    // pages without blowing through quota.
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    // Only record sessions that had an error. Avoids filling quota with
    // routine sessions where nothing went wrong.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    integrations: [
      Sentry.replayIntegration({
        // Mask all text and inputs by default — brand/financial data
        // should never reach Sentry.
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    ],
    // Filter out known noise
    ignoreErrors: [
      // Browser extensions
      'top.GLOBALS',
      // Network hiccups that aren't actionable
      'NetworkError',
      'Failed to fetch',
      // ResizeObserver loop warnings (not actual bugs)
      'ResizeObserver loop',
    ],
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV || 'development',
  })
}
