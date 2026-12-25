# GQR

Multi-tenant digital menu + visit-based loyalty stamps for local food
businesses and salons (India-first). Customers scan a shop QR, browse the
menu/services, collect stamps and redeem rewards — no app, no POS, no
ordering/payments/bookings.

**If you are an AI assistant opening this repo, read
[`AGENTS.md`](AGENTS.md) first**, then the docs below. It contains the
rules that must not be broken.

## Status (26 Dec 2026)

All 8 planned stages are **built and code-reviewed, but nothing is
live-tested**: no Supabase project exists yet, migrations 0001–0007 have
never run against a real database, and MSG91/Meta WhatsApp onboarding
has not happened. A four-pass cross-stage audit
([`docs/AUDIT.md`](docs/AUDIT.md)) found and fixed 2 critical, 2 high
and ~45 lesser defects. **This is not production-ready.** Blockers, in
order: (1) create Supabase project, apply migrations, run isolation
tests; (2) MSG91 + Meta verification and six template approvals;
(3) Vercel deploy + domain + cron; (4) legal pages, alerting, load and
backup-restore tests. Detail: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

| # | Stage | Status |
|---|---|---|
| 1 | Foundation (schema, RLS) | Built, untested live |
| 2 | Owner onboarding, admin approval, subscriptions | Built, untested live |
| 3 | Menu/services, storage, public shop page | Built, untested live |
| 4 | Loyalty engine (ledger, RPCs) | Built, untested live |
| 5 | Counter PIN + realtime queue | Built, untested live |
| 6 | Customer pages, QR tools, My Cards | Built, untested live |
| 7 | WhatsApp OTP + messaging queue | Built, blocked on MSG91 |
| 8 | Hardening (audit, tests, deploy docs) | Built, untested live |

"Built" = compiles + reviewed. A feature is done only when implemented
**and** tested ([`docs/TESTING.md`](docs/TESTING.md)).

## What it does

Four interfaces, one Next.js codebase:

- **Platform admin** (`/admin`) — approve/reject/suspend businesses,
  manual subscription assignment, messaging usage, audit log.
- **Business owner** (`/owner/*`) — self-onboarding (pending until
  admin approval), menu/service catalogue with photos, offers, featured
  item, loyalty rules + rewards, customers, counter PIN, QR standee.
- **Counter device** (`/counter?shop=<slug>`) — PIN login, live
  realtime queue, approve/reject stamp and redemption requests. No
  owner data access.
- **Customer** (`/shop/[slug]`, `/my-cards`) — public menu page with no
  login; WhatsApp OTP only for the stamp card. One identity across
  shops, separate balance per shop.

Explicitly out of scope (do not add without the owner's approval):
billing/POS, ordering/cart, customer payments, bookings, staff
tracking, branches, gamification, referral points, new business
categories beyond food/drink and salons.

## Stack

Next.js 16 (App Router, `src/`) · TypeScript · Tailwind CSS 4 · Zod ·
Supabase (Postgres, Auth, RLS, Realtime, Storage) · `qrcode` ·
MSG91 WhatsApp (provider-abstracted) · Vercel (incl. per-minute cron in
`vercel.json`). No Firebase/Mongo. shadcn/ui and React Hook Form from
the original PRD were **not** adopted — UI is lean custom Tailwind
(`src/components/ui.tsx`), forms are server actions + Zod.

## Quickstart

```bash
npm install
cp .env.example .env.local   # fill in; see docs/FILE-MAP.md env table
npm run dev                  # http://localhost:3000, probe /api/health
npm run build && npm run typecheck
```

The app builds and renders honest setup notices without credentials;
Supabase helpers fail clearly only when actually called. Full setup
(Supabase project, migrations in order, first admin seed, Vercel,
MSG91) is in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and
[`docs/WHATSAPP.md`](docs/WHATSAPP.md). Those steps need the project
owner — an AI cannot create the accounts or approve templates.

## Documentation index

| File | Read it for |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Rules for AI assistants: invariants, workflow, open decisions |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System design, auth model, data model, flows |
| [`docs/FILE-MAP.md`](docs/FILE-MAP.md) | Every file's purpose, where to make changes, env vars |
| [`docs/WORKFLOW.md`](docs/WORKFLOW.md) | How development, verification, commits and pushes work here |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Why things are the way they are; open decisions |
| [`docs/PRD-SUMMARY.md`](docs/PRD-SUMMARY.md) | Condensed original requirements |
| [`docs/AUDIT.md`](docs/AUDIT.md) | Cross-stage audit findings and fixes (26 Dec 2026) |
| [`docs/TESTING.md`](docs/TESTING.md) | Acceptance checklist, isolation tests |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Supabase/Vercel setup, backups, readiness checklist |
| [`docs/WHATSAPP.md`](docs/WHATSAPP.md) | MSG91/Meta onboarding, six templates, webhook/cron |

## Rules that don't bend

- Never expose the service-role key or JWT secret to the browser; never
  bypass RLS for convenience; no permissive `using (true)` policies.
- Loyalty eligibility is enforced server-side/in Postgres, never trusted
  from the frontend. Balances are never client-writable.
- No incentives in exchange for Google reviews. No marketing WhatsApp
  without per-shop customer consent.
- No fake data, fake integrations, or hardcoded "success" — unconfigured
  integrations fail honestly and say so in the UI.
