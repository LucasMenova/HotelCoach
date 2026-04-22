// Next.js instrumentation hook — loads server-side/edge Sentry configs.
// https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('../sentry.server.config')
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config')
  }
}

// Next.js hands us (err, request, context). Sentry's wrapper expects
// a RequestInfo (Sentry-flavored) but behavior-wise it's the same —
// we delegate straight through using Sentry's own re-export to
// avoid the Request vs RequestInfo mismatch at the type layer.
export { captureRequestError as onRequestError } from '@sentry/nextjs'
