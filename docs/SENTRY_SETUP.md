# Sentry — Setup Guide

Error tracking for both apps. Code is already wired — just needs you to
create Sentry projects + paste the DSNs into Vercel env vars.

## What's already done (committed)

- `@sentry/nextjs` installed in both workspaces
- Config files created:
  - `sentry.client.config.ts` (browser)
  - `sentry.server.config.ts` (Node)
  - `sentry.edge.config.ts` (middleware/edge routes)
  - `src/instrumentation.ts` (Next.js hook that loads them)
- `next.config.js` wrapped with `withSentryConfig` — ONLY active when
  `NEXT_PUBLIC_SENTRY_DSN` is set. Without DSN, wrapper is skipped and
  the build looks identical to before. So setup is zero-risk:
  paste env vars → next deploy → Sentry starts receiving events.
- PII defense built-in: session replays mask all text + inputs, block
  media.
- Tunnel route at `/monitoring` so ad-blockers don't eat events.

## What you need to do (10 min)

### 1. Create a free Sentry account

1. Go to https://sentry.io/signup/
2. Pick the **Developer (free)** plan — 5k errors/mo, 10k perf transactions,
   50 replays/mo. Enough to spot real prod bugs.
3. Name the org something like `casa-coach` (slug: `casa-coach`).

### 2. Create 2 projects

Separate projects keep alert quotas + rules scoped. Admin traffic is tiny,
so you don't want an alert storm on the admin to drown out main-app
signals.

1. Dashboard → **Projects → Create Project**
2. Choose platform: **Next.js**
3. Project name: `casa-coach-main` → **Create**
4. Skip the "install SDK" wizard — we already did the install.
5. Copy the **DSN** that appears (looks like
   `https://abc123@o4506xxx.ingest.sentry.io/4506yyy`).
6. Repeat for `casa-coach-admin`.

### 3. Create a personal auth token

Used to upload sourcemaps at build time (so Sentry shows original TS
line numbers, not minified JS).

1. Dashboard → **Settings → Account → Auth Tokens** →
   **Create New Token**
2. Name: `casa-coach-releases`
3. Scopes: check **project:releases** and **project:read**
4. Copy the token (starts with `sntrys_`).

### 4. Plug env vars into Vercel

**Main app project (`casa-coach`):**

```bash
cd casa-coach  # repo root
vercel env add NEXT_PUBLIC_SENTRY_DSN production
# paste the main DSN

vercel env add SENTRY_ORG production
# paste: casa-coach

vercel env add SENTRY_PROJECT production
# paste: casa-coach-main

vercel env add SENTRY_AUTH_TOKEN production
# paste the auth token
```

**Admin app project (`admin`):**

```bash
cd admin
vercel env add NEXT_PUBLIC_SENTRY_DSN production
# paste the admin DSN (different from main)

vercel env add SENTRY_ORG production
# paste: casa-coach

vercel env add SENTRY_PROJECT production
# paste: casa-coach-admin

vercel env add SENTRY_AUTH_TOKEN production
# paste the auth token (same one is fine)
```

### 5. Redeploy both apps

```bash
# Main app (from repo root)
npx vercel deploy --prod --yes

# Admin app
cd admin
npx vercel deploy --prod --yes
```

### 6. Verify it works

1. Open your main app in a browser (URL from `NEXT_PUBLIC_CASA_COACH_URL`).
2. In the DevTools console, force an error:
   ```js
   throw new Error('Sentry test — casa-coach main')
   ```
3. Within 30s, the error shows up in the Sentry dashboard under
   `casa-coach-main`. Source mapped to the original TS location.
4. Repeat on the admin app — error lands in `casa-coach-admin` project.

## Alerts worth setting up

Once events are flowing, configure these in
**Settings → Alerts → Create Alert Rule** for each project:

1. **First-seen issue** — any new error gets emailed/Slack'd immediately.
   Critical for the first week after launch.
2. **Spike protection** — if any single error fires > 20 times in 5 min,
   alert. Catches infinite loops / regressions.
3. **Unhandled promise rejections** — separate rule because these are
   usually async bugs (OCR, Supabase calls) and easy to miss.

## Cost guardrails

Free tier is fine for the first ~6 months with current usage. If you
see quota alerts:

- Drop `tracesSampleRate` in `sentry.client.config.ts` from 0.1 → 0.01
  (main app). Admin stays at 1.0 because volume is tiny.
- Drop `replaysOnErrorSampleRate` from 1.0 → 0.5.
- Add more entries to `ignoreErrors` for known noise.

## Troubleshooting

**"Sentry wasn't initialized" in server logs**
The DSN env var isn't set or isn't prefixed with `NEXT_PUBLIC_` for the
client config. Confirm with `vercel env ls` then redeploy.

**Sourcemaps show minified code**
`SENTRY_AUTH_TOKEN` or `SENTRY_PROJECT` is missing at build time. The
build doesn't fail, but sourcemaps don't upload. Check the build log
for `"Sentry auth token not found"` — fix by re-running `vercel env add`
and redeploying.

**Ad-blocker blocks events**
Tunnel route is already configured (`/monitoring`). If it's still
blocked, check the network tab — the request should go to your
app's origin at `/monitoring` NOT to `sentry.io`. If it's going
to sentry.io, confirm `tunnelRoute: '/monitoring'` is in
`next.config.js`.
