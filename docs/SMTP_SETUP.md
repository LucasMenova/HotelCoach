# SMTP Setup — Supabase + Resend

Before you can invite real users (residents / staff / future admins),
you need a real SMTP provider. Supabase ships with a built-in SMTP
that's rate-limited to ~3 emails/hour — fine for testing a flow once,
useless for production.

**Recommended provider: [Resend](https://resend.com)** — free tier
3,000 emails/month, 10-minute setup, no credit card.

**Total time: 30 minutes** (half of it waiting for DNS to propagate).

---

## 1 · Create a Resend account (2 min)

1. Go to https://resend.com/signup
2. Sign up with your work email.
3. Skip the "Invite team" step for now.

## 2 · Add + verify a sender domain (10 min + DNS wait)

Resend won't let you send from `@gmail.com` — you need a domain you
own. Options:

- **Use an existing domain** you control (e.g. `menova.tech` or a
  `casa-coach.com` if you own it). Can't be shared with anything you
  already use for transactional email.
- **Buy `casa-coach.com`** (~R$50/year on Registro.br, or $12 on
  Cloudflare/Namecheap). Clean branding, owner-friendly emails.

**Recommendation**: register `casa-coach.com` now — the custom-domain
setup for admin at `admin.casa-coach.com` also needs a registered
domain eventually. Two birds, one stone.

Once you have a domain:

1. Resend dashboard → **Domains → Add Domain**
2. Enter `casa-coach.com` → **Add**
3. Resend shows 3 DNS records to add (DKIM, Return-Path, SPF):
   ```
   resend._domainkey  TXT   "p=MIGfMA0GCSqGSIb3DQEBAQ..."
   send               MX    feedback-smtp.us-east-1.amazonses.com
   send               TXT   "v=spf1 include:amazonses.com ~all"
   ```
4. Go to your DNS provider (Cloudflare, Registro.br, whoever you bought
   the domain from) and add those 3 records exactly as shown.
5. Wait 5-10 min, click **Verify DNS Records** in Resend.
   Green checkmarks = you're good.

## 3 · Create an SMTP credential (1 min)

In Resend dashboard:

1. **API Keys → Create API Key** (right panel) OR use **SMTP** tab.
2. Scope: **Sending access** (not full access).
3. Name: `casa-coach-supabase`.
4. Copy the generated key (`re_xxx...`).

SMTP endpoint info from Resend:
```
Host:      smtp.resend.com
Port:      465    (TLS) or 587 (STARTTLS)
Username:  resend
Password:  <the API key you just created>
```

## 4 · Configure Supabase to use Resend SMTP (3 min)

1. Open your Supabase dashboard → **Settings → Authentication**
   (URL format: `https://supabase.com/dashboard/project/<YOUR_PROJECT_REF>/settings/auth`)
2. Scroll to **SMTP Settings** → toggle **Enable Custom SMTP**.
3. Fill in the form:

   | Field | Value |
   |---|---|
   | Sender email | `noreply@casa-coach.com` (or whatever domain you verified) |
   | Sender name | `Casa Coach` |
   | Host | `smtp.resend.com` |
   | Port | `465` |
   | Username | `resend` |
   | Password | `<paste the Resend API key>` |
   | Minimum interval between emails | `0` (leave default) |

4. Click **Save**.
5. Supabase will do a test send to its own test endpoint. Green banner = success.

## 5 · Customize the "Reset password" template (5 min)

The invite flow at `/users/new` in the admin calls
`supabase.auth.resetPasswordForEmail()`, which uses Supabase's
**Reset password** template. Default copy is English + terse; let's
polish it.

1. Same page, scroll to **Email Templates**.
2. Click **Reset Password**.
3. **Subject line:**
   ```
   Bem-vindo ao Casa Coach · defina sua senha
   ```
4. **Message body (HTML)** — paste this:

```html
<!DOCTYPE html>
<html lang="pt-BR">
<body style="font-family: 'Inter', -apple-system, sans-serif; background:#FBF9F5; padding:40px 20px; margin:0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center">
        <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="background:#ffffff; border:1px solid #ECE5D7; border-radius:14px; padding:40px;">
          <tr>
            <td>
              <p style="font-size:11px; letter-spacing:0.22em; text-transform:uppercase; color:#7E7D74; margin:0 0 24px 0;">Casa Coach</p>

              <h1 style="font-family: Georgia, 'Fraunces', serif; font-size:28px; color:#0F0F0C; margin:0 0 16px 0; line-height:1.2;">
                Olá<span style="color:#CC8B62;">.</span>
              </h1>

              <p style="font-size:14px; color:#2A2A25; line-height:1.6; margin:0 0 20px 0;">
                Sua conta no Casa Coach foi criada. Clica no botão abaixo
                para definir a sua senha e entrar no app pela primeira vez.
              </p>

              <p style="margin:28px 0;">
                <a href="{{ .ConfirmationURL }}" style="display:inline-block; background:#3E5435; color:#FBF9F5; padding:14px 28px; border-radius:12px; text-decoration:none; font-size:14px; font-weight:500;">
                  Definir minha senha
                </a>
              </p>

              <p style="font-size:12px; color:#7E7D74; line-height:1.6; margin:0 0 8px 0;">
                O link expira em 1 hora. Se você não estava esperando
                este email, pode ignorar — nada vai acontecer.
              </p>

              <p style="font-size:11px; color:#B9AA8C; font-family:'JetBrains Mono', monospace; line-height:1.6; margin:24px 0 0 0; border-top:1px solid #ECE5D7; padding-top:16px;">
                Casa Coach · Residências privadas<br/>
                https://casa-coach.com
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
```

5. **Redirect URL** (scroll up in the template editor — this is the `{{ .ConfirmationURL }}` target):
   Make sure it's pointed at:
   ```
   https://<your-main-app>.vercel.app/auth/callback?next=/reset-password
   ```
   (or the custom domain once you set that up — must match `NEXT_PUBLIC_CASA_COACH_URL`)

6. Click **Save**.

## 6 · Customize the "Invite user" template (optional, 3 min)

The admin invite flow uses the **password reset** template, not
"Invite user" — so strictly this step is optional. But if you ever
want to switch to a different invite flow, this template is ready.

Same editor, select **Invite user**. Subject:
```
Você foi convidado para o Casa Coach
```

Same HTML as above but change the headline paragraph to:
```html
<p style="...">
  Bernardo te convidou para o Casa Coach. Clica abaixo
  para criar sua senha e começar.
</p>
```

## 7 · Test end-to-end (5 min)

1. Go to your admin app's `/users/new` route (URL from `NEXT_PUBLIC_ADMIN_URL`)
2. Create a throwaway user:
   - Email: `test+smtp$(date +%s)@<your-verified-domain>`
   - Name: `Teste SMTP`
   - Role: Staff
   - Staff type: Geral
   - Properties: pick any
3. Click **Criar usuário**
4. Expected result:
   - Success screen appears
   - Email arrives in the inbox of that address within 30s
   - Clicking the link lands on `<NEXT_PUBLIC_CASA_COACH_URL>/reset-password`
   - Setting a password + logging in works
5. In Resend dashboard → **Logs**, the sent email should appear with
   `Delivered` status within 1-2 min.

## 8 · Cleanup + monitoring

After the test works:

- **Delete the test user** via SQL:
  ```sql
  DELETE FROM auth.users WHERE email LIKE 'test+smtp%@%';
  ```
- **Set up a Resend webhook** (optional) to receive delivery/bounce
  events in an email channel:
  Resend dashboard → **Webhooks → Add endpoint**. Could wire to
  `<NEXT_PUBLIC_ADMIN_URL>/api/smtp-webhook` later (Phase 5+).

## Troubleshooting

**"Invalid API key" when Supabase saves SMTP settings**
The password field should contain the Resend API key, not your Resend
account password. Starts with `re_`.

**Emails land in spam**
Check: SPF + DKIM records verified (green in Resend).
If still spam: add a DMARC record too:
```
_dmarc  TXT  "v=DMARC1; p=none; rua=mailto:postmaster@casa-coach.com"
```

**Emails don't arrive at all**
Look at Resend → **Logs**. If no entries, the problem is between
Supabase and Resend — re-verify host/port/credentials. If entries
show `Dropped` or `Failed`, the problem is between Resend and the
recipient — see the error detail.

**"Cannot send emails to this domain" from Resend**
During free-tier trial, Resend restricts you to sending to emails
that match verified domains. Add your @gmail.com to the "Additional
emails" list in Resend account settings, or verify more domains.
Production accounts have no such limit once billing is enabled
(free tier is enough quota-wise).
