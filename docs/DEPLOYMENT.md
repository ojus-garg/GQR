# GQR deployment runbook

Honest status up front: **not production-ready yet.** Code for Stages
1–8 exists and builds, but no migration has run on live Supabase, MSG91
is not onboarded, and no isolation/load/restore test has passed. The
checklist at the bottom tracks exactly what remains.

## 1. Supabase project (Ojus)

1. Create project, region **Mumbai `ap-south-1`** if available (else
   Singapore). Strong DB password, store it in a password manager.
2. **Keep legacy HS256 JWT secret**: counter/customer sessions are
   HS256 JWTs signed with `SUPABASE_JWT_SECRET`. If the project uses
   asymmetric signing keys, those logins fail. Do not migrate signing
   keys until the app supports it.
3. Apply migrations **in order** via SQL editor or Supabase CLI
   (`supabase db push`): `0001` → `0002` → `0003` → `0004` → `0005` →
   `0006` → `0007`. Stop and fix on first error; do not skip.
4. Run `supabase/tests/isolation.sql` (staging first — see §6).
5. Auth settings: enable email confirmations; set Site URL to the
   production domain; add redirect URLs `https://<domain>/**` and
   `http://localhost:3000/**` (dev only) — password-reset emails
   (`/forgot-password` → `/reset-password`) depend on these. Disable
   public signups only
   if onboarding goes invite-only later — owners self-register by design.
6. First admin: sign up in the app, then in SQL editor insert your auth
   user id into `public.user_roles` as `platform_admin`. No UI exists,
   on purpose.
7. Storage: migration 0003 creates `business-assets`; verify bucket +
   policies exist after applying.

## 2. Environment variables

Set in Vercel (Production + Preview separately) and `.env.local` for
dev. Server-only secrets must never get a `NEXT_PUBLIC_` prefix.

| Variable | Where it lives | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel + local | Public |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel + local | Public, RLS-bound |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel server env only | Bypasses RLS — highest-value secret |
| `SUPABASE_JWT_SECRET` | Vercel server env only | Signs counter/customer JWTs |
| `NEXT_PUBLIC_SITE_URL` | Vercel | **Set to final domain before printing any QR** |
| `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_NUMBER`, `MSG91_TEMPLATE_NAMESPACE` | Vercel server only | After MSG91 onboarding |
| `MSG91_WEBHOOK_SECRET`, `GQR_CRON_SECRET`, `OTP_HASH_SECRET` | Vercel server only | Long random values, generate fresh per environment |
| `WHATSAPP_TEMPLATE_*`, `WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_RATE_*_PAISE` | Vercel | Template name mapping + cost estimates |
| `GQR_DEV_CUSTOMER_LOGIN` | Local dev only | **Never set in Vercel** (code also refuses in prod) |
| `CRON_SECRET` | Vercel only | Same value as `GQR_CRON_SECRET` so Vercel Cron's Bearer auth works |

## 3. Vercel

1. Import private repo `ojus-garg/GQR`, framework Next.js, default build.
2. Add env vars above; deploy; check `/api/health` (200 + all
   `*_configured: true` except WhatsApp until MSG91 lands).
3. Custom domain → set `NEXT_PUBLIC_SITE_URL=https://<domain>` →
   redeploy → only then print QR standees.
4. Cron: queue processor + stale-request expiry every minute.
   - `vercel.json` is committed in the repo root with a per-minute cron
     for `/api/whatsapp/process` (GET + `Authorization: Bearer
     $CRON_SECRET`; endpoint accepts it). **Per-minute cron needs a
     Vercel Pro plan** — on Hobby the schedule will not run every minute
     (daily-only), so queued messages would sit unsent. Set `CRON_SECRET`
     to the same value as `GQR_CRON_SECRET`.
   - Or external scheduler / Supabase pg_cron + pg_net POSTing with
     header `x-gqr-cron-secret`, and remove/ignore the `vercel.json`
     cron. Either way, verify the queue actually drains after deploy.
5. MSG91 webhook → `https://<domain>/api/whatsapp/webhook` with
   `x-gqr-webhook-secret` header (see `docs/WHATSAPP.md`).

## 4. Backups & disaster recovery

- Supabase daily backups: enable/check retention on the project plan;
  **free tier has no PITR and limited backups — upgrade before real
  shops depend on it.** Record plan + retention here once chosen: _TBD_.
- Weekly manual export until paid backups verified:
  `supabase db dump` (schema + data) stored outside Supabase.
- Storage: `business-assets` is public-read images; export bucket
  listing monthly; images are re-uploadable by owners (low criticality).
- Restore drill (staging, quarterly): restore latest backup into a
  fresh project, apply any newer migrations, run isolation tests,
  point a preview deploy at it, log time taken. **Never first-test a
  restore during an incident.**
- Incident basics: rotate leaked secret first (service-role/JWT/MSG91),
  bump `customers.session_version` / counter PINs to revoke sessions,
  suspend a compromised shop from `/admin` (status change is instant).

## 5. Staging vs production

- Two Supabase projects + two Vercel environments (Preview = staging).
  Separate secrets everywhere; staging MSG91 number/templates if possible.
- Flow: migration → staging → isolation tests → manual smoke
  (docs/TESTING.md) → production migration → deploy → `/api/health`.
- Never test migrations, PIN/OTP flows, or restores first in production.

## 6. Production-readiness checklist

| Item | Status |
|---|---|
| Stages 1–8 code builds, typechecks | Done |
| Security headers, health endpoint, structured logs, error boundary | Done (Stage 8) |
| Isolation test suite written | Done — **not yet run live** |
| Supabase project created, migrations 0001–0007 applied | **Blocked on Ojus** |
| Isolation + acceptance tests passed on staging | Blocked on Supabase |
| First platform admin seeded, test shop approved end-to-end | Blocked on Ojus |
| Vercel deploy + domain + `NEXT_PUBLIC_SITE_URL` | Blocked on Ojus |
| Cron every minute + webhook wired | Blocked on deploy |
| Meta verification + MSG91 + 6 templates approved | **Blocked on MSG91/Meta** (start now, days) |
| OTP/utility/marketing verified with real sends | Blocked on MSG91 |
| Backup plan + restore drill | Blocked on Supabase plan |
| Load test (150 counters) | Not done |
| Reward `validity_days` product decision | Blocked on Ojus |
| Legal: privacy/terms/refund pages, DPDP consent copy review | Not done |
| Monitoring/alerts on `/api/health` + error logs | Not done |

Launch gate: every row Done, or explicitly waived by Ojus in writing.
