# AGENTS.md — rules for AI assistants working on GQR

Read this before touching code. Then [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
and [`docs/FILE-MAP.md`](docs/FILE-MAP.md). Requirements:
[`docs/PRD-SUMMARY.md`](docs/PRD-SUMMARY.md). Decisions and open
questions: [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Project in one paragraph

GQR is a multi-tenant SaaS: digital menu/service catalogue + QR-code
visit-based loyalty stamps for food/drink businesses and salons in
India. Four interfaces (platform admin, business owner, counter PIN
device, customer). Next.js + TypeScript + Tailwind, Supabase Postgres
with row-level security as the tenant-isolation boundary, MSG91
WhatsApp behind a provider abstraction, Vercel hosting. Target:
100–150 independent businesses with zero cross-tenant data leakage.
Owner: Ojus Garg. Private repo `ojus-garg/GQR`.

## Current state — do not overclaim

All 8 stages are built and audited ([`docs/AUDIT.md`](docs/AUDIT.md))
but **nothing has run against a live Supabase project or real MSG91
account**. Migrations `supabase/migrations/0001_foundation.sql`–`0007_stage7_whatsapp.sql` are unapplied.
Never describe a feature as working/production-ready based on a clean
build; say "built, untested live" until `docs/TESTING.md` passes on a
real project. Blockers are listed in `docs/DEPLOYMENT.md`.

## Security invariants (never break these)

1. **RLS deny-by-default on every table.** No permissive
   `using (true)` / `with check (true)` policies, ever. New tables get
   RLS enabled in the same migration. Only `counter_credentials` and
   `otp_challenges` intentionally have zero client policies
   (service-role only).
2. **Secrets are server-only**: `SUPABASE_SERVICE_ROLE_KEY`,
   `SUPABASE_JWT_SECRET`, `MSG91_*`, `OTP_HASH_SECRET`,
   `GQR_CRON_SECRET`. Never import `src/lib/supabase/service.ts`,
   `src/lib/counter-auth.ts`, `src/lib/customer-auth.ts` or
   `src/lib/whatsapp/*` from a client component. Browser holds only the
   anon key; RLS is the boundary.
3. **Authorization is triple-layered** and the database is the final
   word: proxy redirect (UX only) → server action/page checks → RLS +
   RPCs re-validating `auth.uid()`/claims in Postgres. Never rely on
   frontend route protection or hidden UI.
4. **Loyalty rules are server-side only.** Eligibility (food: max
   2 stamps/day, 1-hour gap; salon: 1/day; IST day boundary), 5-minute
   request expiry, idempotency, no double approve/redeem — all in
   Stage-4 RPCs. Balances are a transactional cache beside an
   append-only ledger; never client-writable, never directly
   overwritten. Beware SQL three-valued logic: authorization helpers
   must return `false`, not `NULL`, for unauthorized callers (this was
   critical bug C2 in the audit — use `coalesce(...)` / `is not true`).
5. **Counter and customer sessions are custom scoped JWTs** (HS256,
   signed server-side with `SUPABASE_JWT_SECRET`): counter claim
   `gqr_counter_business_id` + pin version (12 h, decide-only, pending
   queue only); customer claim `gqr_customer_id` + session version
   (90 d, self-only). Version bumps revoke live sessions. Do not widen
   these scopes. Note: asymmetric Supabase signing keys break them —
   see `docs/DEPLOYMENT.md`.
6. **Consent**: marketing WhatsApp only with per-shop opt-in, checked
   at enqueue **and** at send time; STOP webhook withdraws consent.
   Consent never gates stamps/rewards.
7. **No incentives for Google reviews.** The review button is shown to
   everyone, unconditionally.
8. **Storage** is path-scoped: `business-assets/{business_id}/…`,
   writes by members of that business only; image URLs in the DB must
   point into the business's own folder (`src/lib/image-url.ts`).
9. **Logging**: ids and counts only — never secrets, PINs, OTPs,
   tokens, or phone numbers (`src/lib/log.ts`).

## Honesty rules

- No fake data, mock integrations, placeholder "success", or
  non-functional buttons presented as working. Unconfigured
  integrations (Supabase, MSG91) must fail honestly with a setup notice
  in the UI and stay visibly unconfigured in admin views.
- The dev customer-login bypass (`GQR_DEV_CUSTOMER_LOGIN=1`) is
  local-only and hard-refuses in production builds. Never weaken that
  gate, never enable it on a deployed environment.
- Report incomplete work as incomplete. Distinguish built / tested /
  live-proven.

## How work happens here

- **Module by module**: build one coherent stage/module, verify, push,
  then the next. Cross-check new work against earlier stages (schema
  references, RPC signatures, RLS vs queries, env vars, routes) —
  every stage so far caught real defects this way.
- **Verify before claiming done**: `npm run build`,
  `npm run typecheck`, grep for permissive policies, no-env smoke test
  (pages return setup notices, not crashes). See
  [`docs/WORKFLOW.md`](docs/WORKFLOW.md) for the checklist.
- **Ojus approves external writes**: GitHub pushes, deploys, and any
  account-level action need his explicit go-ahead (in his Muse setup
  each push is an approval tap). Don't push unreviewed or broken code.
  Commit messages so far: `Stage N: <summary>`, audit fixes described
  plainly. Repo is private; never commit `.env*` (except
  `.env.example` with empty values), secrets, or customer data.
- **Token/cost context**: Ojus builds on free-tier AI allowance and
  does not want paid/bonus tokens spent — be economical: read only
  what you need, prefer targeted greps over dumping files, don't
  re-derive what's documented here.
- Explain architecture in simple language when reporting to Ojus; he is
  a builder learning as he goes, not a senior engineer. No black boxes
  he can't maintain. Money in INR (₹); amounts stored in paise.

## Migrations

- Numbered `supabase/migrations/NNNN_<name>.sql`, applied in order.
- **Pre-live exception (current)**: since no project exists yet, audit
  fixes were edited in place in 0001–0007. **The moment migrations are
  applied to any real Supabase project, this ends**: never edit an
  applied migration; add the next number.
- New RPCs: `security definer` only with pinned `search_path`,
  re-validate authorization inside, `revoke execute ... from public,
  anon` and grant narrowly. Match app call sites exactly.

## What not to touch / not to add

- Out of scope without Ojus's explicit approval: POS/billing/invoices,
  ordering/cart/checkout, customer payments, bookings/appointments,
  staff management/tracking, multi-branch, gamification/scratch cards,
  referral points, birthday rewards, VIP tiers, AI menu reading,
  new business categories. (Full list: `docs/PRD-SUMMARY.md`.)
- Do not copy QRBhai's branding, content, or design — GQR is an
  original product in a similar space.
- Do not invent credentials, template names, prices, or legal text.
  Legal pages (privacy/terms/DPDP) don't exist yet; drafting them is a
  deliberate task, not filler.

## Open decisions (Ojus's call — don't decide unilaterally)

From `docs/AUDIT.md` / `docs/DECISIONS.md`: reward `validity_days`
meaning (stored, unenforced); manager role currently equals owner
powers, no invite UI; owner-configurable stamp/win-back bounds vs
fixed PRD rules; customer-name disclosure when an owner adds by phone;
counter JWT reaching browser JS (needed for Realtime) tradeoff;
auto-expire also expires active shops with no subscription row (assign
a trial at approval). Flag these when relevant; don't silently resolve
them.
