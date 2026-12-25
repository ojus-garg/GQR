# GQR

Multi-tenant digital menu + visit-based loyalty stamps for local food
businesses and salons. Customers scan a shop QR, browse the menu/services,
collect stamps and redeem rewards — no app, no POS, no ordering/payments.

Full requirements: [`docs/PRD-SUMMARY.md`](docs/PRD-SUMMARY.md).
Current state: **Stage 8 hardening** (audit, isolation tests, health endpoint, deployment runbook — see `docs/DEPLOYMENT.md`; **not production-ready until live Supabase + MSG91 + tests pass**). Built so far: — owner auth + onboarding,
admin approval/subscriptions, menu/service catalogue, offers, featured
item, logo/cover upload, public shop page at `/shop/[slug]`, loyalty
engine (transactional stamp + redemption RPCs, eligibility, 5-minute
expiry, idempotency, immutable ledger), the counter device screen
(owner PIN in `/owner`, staff at `/counter?shop=<slug>` approve/reject
from a live realtime queue), shop QR tools (preview, PNG/SVG download,
printable standee at `/owner/qr`), and the customer side: stamp card,
Get Stamp, rewards, history, per-shop WhatsApp consent and `/my-cards`
with a separate balance per shop. Customer sign-in is WhatsApp OTP
(hashed challenges, rate limits, 90-day scoped JWT session) via a
provider-abstracted WhatsApp layer (MSG91 first): utility notifications
enqueued from the loyalty ledger, consent-gated marketing/win-back,
queue with retry + delivery webhook, admin usage at `/admin/messages`.
Until MSG91 credentials/templates exist, sends fail honestly and queued
messages are held — see `docs/WHATSAPP.md`. A dev-only
login bypass exists for local testing (`GQR_DEV_CUSTOMER_LOGIN=1`,
refuses in production).
Reward `validity_days` is stored and shown to the owner in the reward
form, but not enforced and not promised to customers — its meaning
(e.g. days to redeem after unlocking) still needs a product decision
(see migration 0004). Owners can also edit opening hours, hide/show
their menu or services, register additional businesses, announce a live
offer on WhatsApp to opted-in customers, and reset a forgotten password
by email (`/forgot-password` → `/reset-password`).

## Stack

Next.js (App Router, `src/`) · TypeScript · Tailwind CSS · Supabase
(Postgres, Auth, RLS, Realtime, Storage) · Zod · `qrcode` (shop QR
PNG/SVG generation) · Vercel hosting (incl. `vercel.json` cron) ·
MSG91 WhatsApp (provider-abstracted, `src/lib/whatsapp/`).

## Architecture

Four interfaces, one codebase, separated by route and by authorization:

| Route | Who | Stage |
|---|---|---|
| `/` | Public landing | 1 |
| `/login`, `/signup` | Owner/admin auth | 2 |
| `/forgot-password`, `/reset-password` | Owner/admin password reset by email | 8 |
| `/admin`, `/admin/businesses/[id]` | Platform admin (incl. audit log, owner contact) | 2 |
| `/admin/messages` | Platform admin messaging usage/cost estimate | 7 |
| `/owner`, `/owner/menu`, `/owner/loyalty`, `/owner/customers` | Business owner/manager | 2–4 |
| `/owner/qr` | Owner printable QR standee | 6 |
| `/counter` | Counter PIN device | 5 |
| `/shop/[slug]` | Customers (public page, stamp card, rewards preview) | 3, 6 |
| `/my-cards` | Customers (all their stamp cards) | 6 |
| `/api/health` | Uptime probe (config presence + DB ping, no secrets) | 8 |
| `/api/whatsapp/process` | Queue processor cron (secret-protected) | 7 |
| `/api/whatsapp/webhook` | MSG91 delivery + inbound (incl. STOP) webhook | 7 |

Security model, in one paragraph: every tenant-owned table carries
`business_id`, RLS is enabled on every table and deny-by-default, and the
browser only ever holds the anon key — so tenant isolation is enforced by
Postgres, not by hiding UI. Owner/admin/public-read policies exist in
`supabase/migrations/0001_foundation.sql`. Counter (PIN) users are not Supabase Auth users: after PIN verification
in Postgres (bcrypt hash, 5-failure/15-minute lockout), the app server
mints a 12-hour scoped JWT (claim `gqr_counter_business_id` +
`gqr_counter_pin_version`) signed with `SUPABASE_JWT_SECRET`. RLS lets it
read only that shop's pending requests; approve/reject go through the
Stage-4 RPCs. Changing/disabling the PIN bumps the version and revokes
live counter sessions. Customer sessions follow the same pattern:
after WhatsApp-OTP verification (Stage 7) the server mints a 90-day JWT
(claim `gqr_customer_id` + session version); RLS self-read policies and
the Stage-4 RPCs scope it to that customer, and bumping
`customers.session_version` revokes every live session. The token stays
in an httpOnly cookie — customer pages poll server-side, so it never
reaches browser JS.
Loyalty balances are a transactional cache updated in the same
transaction as each immutable-ledger entry (the ledger is the audit
source of truth; balances are never client-writable). Stamp
approval/redemption are transactional server functions with idempotency
keys (Stage 4).

```
Customer phone ──QR──> /shop/[slug] ──OTP──> scoped customer JWT ─┐
Counter phone ──PIN──> /counter ──Realtime──> pending queue        │
Owner browser ───────> /owner/*        Admin ──> /admin            │
                              │                                    ▼
                        Next.js server (actions/API, service role
                        only where RLS cannot express the rule)
                              │
              Supabase Postgres (RLS deny-by-default, RPCs,
              immutable loyalty ledger) · Storage · Realtime
                              │
              message_queue ──cron──> MSG91 WhatsApp (central number)
```

Key files:

- `src/lib/supabase/client.ts` / `server.ts` — browser/server clients (RLS applies)
- `src/lib/env.ts` — Zod env validation, lazy so builds work pre-credentials
- `supabase/migrations/0001_foundation.sql` — schema, indexes, constraints, RLS
- `supabase/migrations/0002_stage2.sql` — guard trigger (members cannot
  change status/slug/category), transactional `create_business_with_owner`
  and admin status/subscription RPCs (all re-validate admin in DB),
  seeded plans (trial/founding/standard, editable defaults)
- `supabase/migrations/0003_stage3.sql` — `business-assets` storage bucket
  with path-scoped policies (`{business_id}/…` writes = members only),
  same-business integrity triggers (item↔category, featured↔item, veg tags
  nulled for salons), transactional featured-item RPCs
- `supabase/migrations/0004_stage4_loyalty.sql` — loyalty RPCs
  (`request_stamp`/`approve_stamp`/`reject_stamp`,
  `request_redemption`/`approve_redemption`/`reject_redemption`,
  `get_or_create_customer`, `adjust_stamps`, derived-balance view).
  Authorization: admin/member/counter decide; Stage-6 customer sessions
  plug in via JWT claim `gqr_customer_id` already honoured by the RPCs.
  Ledger is append-only (trigger-enforced); balances are a transactional
  cache beside it.
- `supabase/migrations/0005_stage5_counter.sql` — counter PIN set/verify
  RPCs (bcrypt, lockout, generic errors), `pin_version` session revocation,
  counter-scoped pending-queue read policies, realtime publication +
  replica identity for `stamp_requests`/`reward_redemptions`. Counter
  sessions can decide but cannot create requests or read balances.
- `supabase/migrations/0006_stage6_customer.sql` — customer
  `session_version` revocation, version-checked `current_customer_id()`,
  self-read RLS (own memberships/requests/ledger/consents), consent +
  name + revoke-sessions RPCs
- `supabase/migrations/0007_stage7_whatsapp.sql` — OTP challenges
  (service-role only), queue dedupe/claim RPC, ledger-trigger utility
  notifications, webhook store, messaging usage view
- `src/lib/whatsapp/` — provider abstraction + MSG91 sender, OTP,
  queue processor (priority, consent re-check, retry/backoff)
- `src/proxy.ts` — session refresh + login redirect for `/owner`, `/admin`
  (UX only; authorization is server checks + RLS + RPC validation)

## Setup

```bash
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3000, /api/health to probe
```

The app builds and the landing page runs without credentials; Supabase
helpers throw a clear error only when actually called. Env vars
(`.env.example` is the canonical list — keep it complete):

- Required for anything beyond the landing page:
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- Required for counter/customer login and server-side writes:
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` (server-only).
- Required before printing QR codes: `NEXT_PUBLIC_SITE_URL`.
- WhatsApp (until set, sends fail honestly and the queue is held):
  `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_NUMBER`, `MSG91_TEMPLATE_NAMESPACE`,
  `MSG91_WEBHOOK_SECRET`, `WHATSAPP_TEMPLATE_LANGUAGE`,
  `WHATSAPP_TEMPLATE_<KEY>` overrides (optional),
  `WHATSAPP_RATE_AUTH_PAISE`, `WHATSAPP_RATE_UTILITY_PAISE`,
  `WHATSAPP_RATE_MARKETING_PAISE` (cost estimates only).
- Cron/OTP secrets: `GQR_CRON_SECRET` (on Vercel also set `CRON_SECRET`
  to the same value for the `vercel.json` cron), `OTP_HASH_SECRET`
  (falls back to `SUPABASE_JWT_SECRET`).
- Local dev only, never deployed: `GQR_DEV_CUSTOMER_LOGIN`.

## Manual external setup (only the owner can do these)

1. **Supabase project** — create one (Mumbai region `ap-south-1` if
   available), then apply `supabase/migrations/0001_foundation.sql`,
   `0002_stage2.sql`, `0003_stage3.sql`, `0004_stage4_loyalty.sql`,
   `0005_stage5_counter.sql`, `0006_stage6_customer.sql` and
   `0007_stage7_whatsapp.sql` (in order)
   via the SQL editor or Supabase CLI.
   Copy URL + anon key into `.env.local`; also set
   `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_JWT_SECRET` (Settings → API →
   JWT Secret) server-side — counter/customer login needs both and shows
   a setup notice without them. Note: projects migrated to asymmetric JWT
   signing keys cannot verify the HS256 counter/customer tokens. Keep
   both secrets server-only, never in the repo. Also set
   `NEXT_PUBLIC_SITE_URL` to the real domain before printing QR codes.
2. **First platform admin** — after signing up once via Supabase Auth,
   insert your user id into `public.user_roles` with role `platform_admin`
   (SQL editor). There is intentionally no UI for this.
3. **GitHub repo** — private repo; push only reviewed, working modules.
4. **Vercel project** — connect the repo, set the same env vars.
   `vercel.json` schedules `/api/whatsapp/process` every minute; that
   needs a Vercel Pro plan (Hobby cron is daily-only) — see
   `docs/DEPLOYMENT.md` for the external-scheduler alternative. Also add
   the production domain to Supabase Auth redirect URLs so password-reset
   emails land on `/reset-password`.
5. **MSG91 + Meta WhatsApp** — follow `docs/WHATSAPP.md`: business
   verification, central number, six template approvals, webhook +
   queue-cron secrets. Messages cost money per message.

## Stages

| # | Stage | Status |
|---|---|---|
| 1 | Foundation (schema, RLS) | Built, untested live |
| 2 | Onboarding/admin/subscriptions | Built, untested live |
| 3 | Menu/services + storage + public page | Built, untested live |
| 4 | Loyalty engine (ledger, RPCs) | Built, untested live |
| 5 | Counter PIN + realtime queue | Built, untested live |
| 6 | Customer pages/QR/My Cards | Built, untested live |
| 7 | WhatsApp OTP + messaging | Built, blocked on MSG91 |
| 8 | Hardening (audit, tests, deploy docs) | This stage |

"Built" = compiles + code-reviewed. Nothing is production-proven until
migrations run on live Supabase and `docs/TESTING.md` passes.

## Rules that don't bend

- Never expose the service-role key to the browser; never bypass RLS for
  convenience.
- No incentives in exchange for Google reviews.
- No marketing WhatsApp without per-shop customer consent.
- A feature is done only when implemented and tested — no fake data or
  hardcoded "success" integrations.
