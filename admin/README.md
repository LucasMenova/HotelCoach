# Casa Coach — Admin Dashboard

Standalone Next.js 14 app for internal operators. Not part of the main
resident / manager / staff app. Production URL: `admin.casa-coach.com`
(Phase 1 deploy). Dev: `http://localhost:3001`.

> **Status**: Phase 0 done (auth gate + skeleton).
> **Next**: Phase 1 (deploy to Vercel + health home cards).

## Run locally

```bash
# From the admin directory
cd admin
cp .env.example .env.local  # fill in Supabase keys
npm run dev                  # → http://localhost:3001

# Or from the repo root (uses workspaces)
npm run dev:admin

# Or both apps at once via turbo
npm run dev:all              # main on :3000, admin on :3001
```

## Architecture

- **Separate Next.js app**, same Supabase project as the main app
- **Middleware** gates everything except `/login`, `/forbidden`,
  `/auth/callback` behind `app_metadata.admin_access === true`
- **Magic-link login only** — no passwords ever typed into admin
- **Service role** (`SUPABASE_SECRET_KEY`) used server-side for reads/writes
  that need to bypass RLS (cross-property queries, bulk edits)
- **Security headers**: `X-Frame-Options: DENY`, `noindex`, strict referrer

## Who gets admin access

Emails listed in `app_config.admin_emails` (jsonb array) in the database.
Migration 011 seeds the array as empty — you add your bootstrap admin
email manually after running the migration (see `HANDOFF.md` for the
exact SQL). To add another admin later:

```sql
UPDATE app_config
  SET value = value || '["new.admin@example.com"]'::jsonb,
      updated_at = now()
  WHERE key = 'admin_emails';

-- Then grant to existing auth user if they're already signed up:
UPDATE profiles SET is_admin = true WHERE email = 'new.admin@example.com';
UPDATE auth.users SET raw_app_meta_data = jsonb_set(
  COALESCE(raw_app_meta_data, '{}'::jsonb),
  '{admin_access}',
  'true'::jsonb,
  true
) WHERE email = 'new.admin@example.com';
```

New signups whose email is in the allow-list get `is_admin = true` and
`admin_access = true` automatically (handled by the `handle_new_auth_user`
trigger).

## File structure

```
admin/
├── .env.example          ← template for required env vars
├── next.config.js        ← security headers
├── package.json          ← separate Next.js 14 project
├── src/
│   ├── middleware.ts     ← admin-access gate
│   ├── lib/
│   │   ├── supabase-browser.ts    ← client-side (respects auth)
│   │   └── supabase-server.ts     ← server-side (service + cookie variants)
│   └── app/
│       ├── globals.css            ← Tailwind + shared primitives
│       ├── layout.tsx             ← root layout, Toaster
│       ├── page.tsx               ← / (health home — Phase 0 placeholder)
│       ├── login/page.tsx         ← magic-link login
│       ├── forbidden/page.tsx     ← shown to non-admin auth users
│       └── auth/
│           ├── callback/route.ts  ← exchanges code for session
│           └── sign-out/route.ts  ← POST → clears cookies
```

## Inviting users

The admin includes `/users/new` which creates an `auth.users` row,
grants the new user a property membership with the chosen role, and
triggers Supabase's "set your password" email via
`supabase.auth.resetPasswordForEmail`. Pre-req: SMTP configured on
the Supabase project (see next section).

Without SMTP, the invite flow still works — the admin UI shows the
temporary password so you can pass it to the user out-of-band
(Signal, WhatsApp, whatever). The user logs in with it, hits
`/reset-password` in the main app, and picks a real password.

## SMTP setup (required before inviting real users)

Supabase ships with a rate-limited default SMTP (~3 emails/hour)
that's fine for testing but will silently drop production invites.
For a real deploy, wire up a proper provider:

- **Resend** — recommended, free tier covers ~3k/month
- **SendGrid** — free tier 100/day
- **AWS SES** — cheapest at scale, more setup
- **Postmark / Mailgun** — also fine

Steps:

1. Pick a provider and verify the sender domain (DKIM + SPF records).
2. Grab the SMTP credentials they hand you.
3. Go to Supabase → Settings → Authentication (URL format: `https://supabase.com/dashboard/project/<YOUR_PROJECT_REF>/settings/auth`)
   → **SMTP Settings** → toggle **Enable Custom SMTP**.
4. Fill in: host, port (usually 587), username, password, sender
   email, sender name (`Casa Coach` is fine).
5. Customize the templates under **Email Templates** — at minimum the
   **Reset password** template (that's what the invite flow triggers).
   Action link goes to
   `{{ NEXT_PUBLIC_CASA_COACH_URL }}/auth/callback?next=/reset-password`.
6. Test: go to `/users/new` in the admin, create a throwaway account
   (e.g. `test+$(date +%s)@your-domain.com`), and verify the email
   arrives. If it doesn't, check the provider's delivery logs.

No code change is needed after SMTP is configured — the admin invite
flow already calls `resetPasswordForEmail`, which honors whatever
SMTP is wired up on the Supabase side.

## Next phases

| Phase | Scope | File area |
|-------|-------|-----------|
| 1 | Deploy + health home cards (DB size, row counts) | `src/app/page.tsx`, `src/app/api/health/` |
| 2 | Generic `/db/:table` CRUD grid for ~20 tables | `src/app/db/` |
| 3 | `/users`, `/users/:id`, impersonation, invite, disable | `src/app/users/` |
| 4 | `/jobs` (cron console), `/audit`, `/tools/seed` | `src/app/jobs/`, `src/app/audit/`, `src/app/tools/` |
