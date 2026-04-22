// Next.js instrumentation hook — loads server-side/edge Sentry configs
// for the admin app. Mirrors main app's setup but uses the separate
// admin Sentry project.

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('../sentry.server.config')
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config')
  }
}

// Same pattern as main app — re-export Sentry's own capture handler.
export { captureRequestError as onRequestError } from '@sentry/nextjs'
