# GQR file map

Every file's purpose, where to make common changes, and the env vars.
Keep this updated when adding files — it is the map other AIs navigate by.

## Repository layout

```
AGENTS.md                  Rules for AI assistants (read first)
README.md                  Product, status, quickstart, doc index
docs/                      PRD-SUMMARY, ARCHITECTURE, FILE-MAP, WORKFLOW,
                           DECISIONS, AUDIT, TESTING, DEPLOYMENT, WHATSAPP
src/app/                   Routes (App Router) + server actions
src/components/            Client/shared UI components
src/lib/                   Server logic, auth, validation, WhatsApp
src/proxy.ts               Session refresh + login redirects (UX only)
supabase/migrations/       0001–0007, applied in order
supabase/tests/            isolation.sql (Shop A vs Shop B suite)
vercel.json                Per-minute cron -> /api/whatsapp/process
.env.example               Canonical env var list (empty values only)
next.config.ts             Security headers (CSP etc.)
```

## `src/app/` — routes

| Path | Purpose |
|---|---|
| `page.tsx`, `layout.tsx`, `globals.css`, `error.tsx` | Landing, root layout, Tailwind, error boundary (no internal detail leaked) |
| `login/`, `signup/` | Owner/admin Supabase Auth |
| `forgot-password/`, `reset-password/` | Email password reset |
| `admin/page.tsx` | Business list, counts, search/filters, audit log |
| `admin/businesses/[id]/page.tsx` | Detail: status + subscription actions, history |
| `admin/messages/page.tsx` | Messaging usage/cost estimate, queue health |
| `owner/page.tsx` | Onboarding form / dashboard, profile, hours, images, counter PIN, QR |
| `owner/menu/page.tsx` | Categories/items (or services), offers, featured |
| `owner/loyalty/page.tsx` | Stamp rules, rewards CRUD |
| `owner/customers/page.tsx` | Customers, approval queue, win-back, announce offer |
| `owner/qr/page.tsx` | Printable QR standee |
| `counter/page.tsx` | Counter PIN login + queue screen shell |
| `shop/[slug]/page.tsx` | Public shop page + customer loyalty section |
| `my-cards/page.tsx` | Customer's cards across shops |
| `api/health/route.ts` | Config presence + DB ping (no secrets) |
| `api/whatsapp/process/route.ts` | Cron: drain queue, expire stale requests, auto-expire subscriptions, retention purge |
| `api/whatsapp/webhook/route.ts` | MSG91 delivery + inbound STOP (secret header) |

## `src/app/actions/` — server actions (all mutations)

Every action validates with Zod, checks auth/membership server-side,
and relies on RLS/RPCs as the final boundary. Never trust a
client-sent `business_id`.

| File | Actions |
|---|---|
| `auth.ts` | login, signup, logout, password reset |
| `owner.ts` | createBusiness, profile/hours/images/menu-visibility updates |
| `menu.ts` | category/item/offer CRUD + reorder, setFeatured |
| `loyalty.ts` | loyalty settings, rewards CRUD, addCustomer, stamp/redemption approve/reject + manual request |
| `admin.ts` | business status, subscription assign/extend/suspend |
| `counter.ts` | set/disable PIN, counter login/logout |
| `customer.ts` | OTP request/login, dev login (gated), stamp/redemption requests, consent, name, logout(s) |
| `whatsapp.ts` | win-back campaign, announce offer |

## `src/lib/` — logic

| File | Purpose |
|---|---|
| `auth.ts` | `requireUser`/`requireAdmin` server checks |
| `owner.ts` | `requireMember` gate, price formatting (paise → ₹) |
| `counter-auth.ts` | Counter JWT mint/verify. **Server only** |
| `customer-auth.ts` | Customer JWT, OTP session boundary, dev-login gate. **Server only** |
| `customer-data.ts` | Customer card/balance/history queries |
| `validation.ts` | All Zod schemas |
| `env.ts` | Lazy Zod env validation (build works pre-credentials) |
| `image-url.ts` | Uploaded-image URL must be in own shop folder |
| `site-url.ts` | Public origin for QR codes (`NEXT_PUBLIC_SITE_URL` wins) |
| `log.ts` | Structured JSON logging — ids/counts only, never secrets/PII |
| `src/lib/supabase/client.ts` | Browser client (anon key, RLS-bound) |
| `src/lib/supabase/server.ts` | Cookie-bound server client (RLS applies) |
| `src/lib/supabase/service.ts` | Service-role client. **Server only**, audited uses only |
| `src/lib/supabase/cookies.ts` | Shared auth cookie options |
| `whatsapp/types.ts` | Provider interface, template keys/categories/vars |
| `whatsapp/msg91.ts` | MSG91 implementation (honest failure unconfigured) |
| `whatsapp/index.ts` | Active-provider swap point |
| `whatsapp/otp.ts` | OTP send/verify, rate limits |
| `whatsapp/queue.ts` | Enqueue, claim, send, retry, consent re-check |

## `src/components/`

`ui.tsx` (lean custom Tailwind primitives — no shadcn),
`counter-queue.tsx` (realtime queue, sound, wake lock, offline
banner), `customer-loyalty.tsx` (stamp card, Get Stamp, rewards),
`image-upload.tsx` (browser WebP compression + direct storage upload),
`shop-qr.tsx` (QR preview/PNG/SVG), `print-button.tsx`,
`refresh-poller.tsx` (server-side polling for customer status).

## `supabase/migrations/` — applied in order, never skip

| File | Contents |
|---|---|
| `0001_foundation.sql` | 25 core tables, enums, indexes, constraints, RLS + policies, helper functions |
| `0002_stage2.sql` | Guard trigger, `create_business_with_owner`, admin status/subscription RPCs, seeded plans, profile-on-signup |
| `0003_stage3.sql` | `business-assets` bucket + path policies, same-business triggers, featured RPCs |
| `0004_stage4_loyalty.sql` | Stamp/redemption RPCs, eligibility, ledger immutability, balance view, claim helpers |
| `0005_stage5_counter.sql` | PIN set/verify (bcrypt, lockout), pin-version revocation, counter read policies, realtime publication |
| `0006_stage6_customer.sql` | Customer session version, self-read RLS, consent/name/revoke RPCs |
| `0007_stage7_whatsapp.sql` | OTP challenges + atomic OTP RPCs, queue claim/dedupe, ledger→notification trigger, webhooks, usage view |

`supabase/tests/isolation.sql` — Shop A vs Shop B suite, single
transaction, rolls back. Run on staging after applying migrations.

**Migration rule**: currently pre-live, so audit fixes were edited in
place in 0001–0007. Once applied to any real Supabase project, never
edit an applied migration — add `0008_…`, `0009_…`, etc.

## Where to make common changes

- **New page**: `src/app/<route>/page.tsx`; protect via server checks
  (`requireUser`/`requireAdmin`/`requireMember`), add to `src/proxy.ts`
  redirect list only if owner/admin. Update README route table +
  ARCHITECTURE.
- **New mutation**: server action in the matching `src/app/actions/*`
  file + Zod schema in `src/lib/validation.ts`; enforce in RLS/RPC too
  if it touches tenant or loyalty data.
- **Schema change**: new migration (next number), RLS in the same file,
  update `isolation.sql` if it affects tenant boundaries.
- **New RPC**: in a migration; `security definer` + pinned
  `search_path` + internal authorization re-validation +
  `revoke execute from public, anon`; call site must match signature
  exactly. Authorization helpers return `false`, never `NULL`.
- **New WhatsApp template**: canonical key in `src/lib/whatsapp/types.ts`,
  env override in `.env.example`, document in `docs/WHATSAPP.md`, get
  Meta approval before relying on it. Correct category (auth/utility/
  marketing) — marketing requires per-shop consent.
- **Swap WhatsApp provider**: implement `WhatsAppProvider`
  (`types.ts`), change `src/lib/whatsapp/index.ts` only.
- **New env var**: add to `.env.example` (empty), `src/lib/env.ts` if
  validated, table below, and `docs/DEPLOYMENT.md`.

## Conventions

- TypeScript strict; server components by default, client components
  only where interactivity/realtime requires it.
- Money: integer paise in DB/code, ₹ formatting at display
  (`src/lib/owner.ts`). Dates/times: IST (`Asia/Kolkata`) boundaries
  for loyalty days, offer dates, usage days.
- Phones E.164; OTP accepts Indian mobiles only.
- Slugs: lowercase hyphenated, unique, immutable for members.
- Honest empty/setup states instead of fake data everywhere.

## Environment variables

Canonical list with comments: `.env.example`. Summary:

| Variable | Secret? | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | No | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | No | Browser key, RLS-bound |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes, server** | Bypasses RLS; audited server uses only |
| `SUPABASE_JWT_SECRET` | **Yes, server** | Signs counter/customer HS256 JWTs |
| `NEXT_PUBLIC_SITE_URL` | No | Public origin in QR codes; set before printing |
| `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_NUMBER`, `MSG91_TEMPLATE_NAMESPACE` | **Yes, server** | WhatsApp provider |
| `MSG91_WEBHOOK_SECRET` | **Yes, server** | Webhook header secret |
| `WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_TEMPLATE_<KEY>` | No | Template name mapping (optional overrides) |
| `WHATSAPP_RATE_*_PAISE` | No | Cost estimates for admin view only |
| `GQR_CRON_SECRET` / `CRON_SECRET` | **Yes, server** | Queue-processor cron (same value on Vercel) |
| `OTP_HASH_SECRET` | **Yes, server** | OTP hashing; no fallback, OTP refuses without it |
| `GQR_DEV_CUSTOMER_LOGIN` | Local only | Dev bypass; never deployed, refused in prod |
