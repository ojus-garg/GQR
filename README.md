# GQR

Multi-tenant digital menu + visit-based loyalty stamps for local food
businesses and salons. Customers scan a shop QR, browse the menu/services,
collect stamps and redeem rewards — no app, no POS, no ordering/payments.

Full requirements: [`docs/PRD-SUMMARY.md`](docs/PRD-SUMMARY.md).
Current state: **Stage 4 loyalty engine** — owner auth + onboarding, admin
approval/subscriptions, menu/service catalogue, offers, featured item,
logo/cover upload, public shop page at `/shop/[slug]`, plus loyalty:
stamp/reward rules, rewards CRUD, transactional stamp + redemption RPCs
(eligibility, 5-minute expiry, idempotency, immutable ledger), owner
customers view with approval queue. Counter realtime (Stage 5) and
customer WhatsApp-OTP (Stages 6–7) are later; until then the owner
dashboard is the approval queue and customers are added by phone manually.
Reward `validity_days` is stored/displayed but not yet enforced — its
meaning needs a product decision (see migration 0004).

## Stack

Next.js (App Router, `src/`) · TypeScript · Tailwind CSS · Supabase
(Postgres, Auth, RLS, Realtime, Storage) · Zod · Vercel hosting ·
MSG91 WhatsApp (Stage 7).

## Architecture

Four interfaces, one codebase, separated by route and by authorization:

| Route | Who | Stage |
|---|---|---|
| `/` | Public landing | 1 |
| `/login`, `/signup` | Owner/admin auth | 2 |
| `/admin`, `/admin/businesses/[id]` | Platform admin | 2 |
| `/owner`, `/owner/menu`, `/owner/loyalty`, `/owner/customers` | Business owner/manager | 2–4 |
| `/counter` | Counter PIN device | 5 |
| `/shop/[slug]` | Customers (public page; loyalty Stage 6) | 3, 6 |

Security model, in one paragraph: every tenant-owned table carries
`business_id`, RLS is enabled on every table and deny-by-default, and the
browser only ever holds the anon key — so tenant isolation is enforced by
Postgres, not by hiding UI. Owner/admin/public-read policies exist in
`supabase/migrations/0001_foundation.sql`. Counter (PIN) and customer
(WhatsApp OTP) users are not Supabase Auth users, so their access design is
deliberately pending: those tables have **no** permissive client policies
until the scoped-session design lands (claims design in migration 0004).
Loyalty balances are derived from an immutable ledger and are never
client-writable; stamp approval/redemption are transactional server
functions with idempotency keys (Stage 4).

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
  Authorization: admin/member decide today; Stage-5 counter and Stage-6
  customer sessions plug in via JWT claims `gqr_counter_business_id` /
  `gqr_customer_id` already honoured by the RPCs. Ledger is append-only
  (trigger-enforced); balances are a transactional cache beside it.
- `src/proxy.ts` — session refresh + login redirect for `/owner`, `/admin`
  (UX only; authorization is server checks + RLS + RPC validation)

## Setup

```bash
npm install
cp .env.example .env.local   # fill Supabase URL + anon key
npm run dev
```

The app builds and the landing page runs without credentials; Supabase
helpers throw a clear error only when actually called.

## Manual external setup (only the owner can do these)

1. **Supabase project** — create one (Mumbai region `ap-south-1` if
   available), then apply `supabase/migrations/0001_foundation.sql`,
   `0002_stage2.sql`, `0003_stage3.sql` and `0004_stage4_loyalty.sql` (in order) via the SQL editor or Supabase CLI.
   Copy URL + anon key into `.env.local`;
   keep the service-role key server-only, never in the repo.
2. **First platform admin** — after signing up once via Supabase Auth,
   insert your user id into `public.user_roles` with role `platform_admin`
   (SQL editor). There is intentionally no UI for this.
3. **GitHub repo** — private repo; push only reviewed, working modules.
4. **Vercel project** — connect the repo, set the same env vars (Stage 8).
5. **MSG91 + Meta WhatsApp** — business verification, central WhatsApp
   number, template approvals for OTP/utility/marketing (Stage 7; start
   early, approval can take days). Messages cost money per message.

## Stages

1. Foundation → 2. Onboarding/admin → 3. Menu/services + storage →
4. Loyalty engine (this) → 5. Counter realtime → 6. Customer pages/QR →
7. WhatsApp → 8. Hardening (RLS isolation tests Shop A vs Shop B, load,
backups, deploy).

## Rules that don't bend

- Never expose the service-role key to the browser; never bypass RLS for
  convenience.
- No incentives in exchange for Google reviews.
- No marketing WhatsApp without per-shop customer consent.
- A feature is done only when implemented and tested — no fake data or
  hardcoded "success" integrations.
