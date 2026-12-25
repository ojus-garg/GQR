# GQR architecture

Design as actually built (Stages 1–8, audited 26 Dec 2026). Nothing
here is live-proven yet — see `DEPLOYMENT.md` for blockers and
`TESTING.md` for what must pass before launch.

## System diagram

```
Customer phone ──QR──> /shop/[slug] ──WhatsApp OTP──> scoped customer JWT ─┐
Counter phone ──PIN──> /counter ──Supabase Realtime──> pending queue       │
Owner browser ───────> /owner/*          Platform admin ──> /admin         │
                                  │                                        ▼
                    Next.js server (server actions + API routes;
                    service role ONLY where RLS cannot express the rule,
                    after its own authorization checks)
                                  │
              Supabase Postgres (RLS deny-by-default, transactional RPCs,
              append-only loyalty ledger) · Storage · Realtime · Auth
                                  │
              message_queue ──per-minute cron──> MSG91 WhatsApp
                                                  (one central number)
```

One Next.js app, four interfaces separated by route **and** by
authorization identity. The browser only ever holds the Supabase anon
key, so Postgres RLS — not hidden UI — is the tenant boundary.

## Interfaces and routes

| Route | Who | Notes |
|---|---|---|
| `/` | Public | Landing |
| `/login`, `/signup`, `/forgot-password`, `/reset-password` | Owner/admin | Supabase Auth email/password |
| `/admin`, `/admin/businesses/[id]` | Platform admin | Approval, subscriptions, audit log, owner contact |
| `/admin/messages` | Platform admin | Queue/usage/cost estimate |
| `/owner` | Owner/manager | Onboarding, profile, hours, logo/cover, counter PIN, QR |
| `/owner/menu` | Owner/manager | Categories/items or services, offers, featured |
| `/owner/loyalty` | Owner/manager | Stamp rules, rewards CRUD |
| `/owner/customers` | Owner/manager | Customers, approval queue, win-back, announce offer |
| `/owner/qr` | Owner | Printable QR standee |
| `/counter` | Counter device | PIN login, realtime approve/reject queue |
| `/shop/[slug]` | Customer/public | Menu page + stamp card, rewards, consent |
| `/my-cards` | Customer | All shops' cards, separate balances |
| `/api/health` | Probe | Config-presence booleans + DB ping, no secrets |
| `/api/whatsapp/process` | Cron | Queue drain + housekeeping, secret-protected |
| `/api/whatsapp/webhook` | MSG91 | Delivery events + inbound STOP, secret header |

## Auth model (four identities)

1. **Owner/manager** — Supabase Auth user; `business_memberships` rows
   say which businesses they belong to. Manager currently has owner
   powers (open decision, `DECISIONS.md`). Business creation only via
   transactional `create_business_with_owner` RPC, so a shop can never
   be ownerless or claimed; guard trigger stops members changing
   `status`/`slug`/`category`.
2. **Platform admin** — Supabase Auth user with a `user_roles` row
   (`platform_admin`), seeded manually via SQL; no UI to grant it.
   Admin RPCs re-validate admin inside Postgres. Admin is select-only
   on audit/history/consent/balance tables.
3. **Counter** — not a Supabase Auth user. Owner sets a 4–8 digit PIN
   (bcrypt hash in `counter_credentials`, verified in Postgres,
   5 failures → 15-min lockout, generic errors). Server mints a 12 h
   HS256 JWT: claims `gqr_counter_business_id` +
   `gqr_counter_pin_version`, `sub` = business uuid (matches no
   membership). RLS: read only that shop's **pending** stamp/redemption
   requests (plus referenced customer/reward rows); decide via Stage-4
   RPCs. Cannot create requests, read balances, or see customer lists.
   PIN change/disable bumps version → live sessions revoked. The JWT
   reaches browser JS because Realtime needs it (accepted tradeoff);
   the cookie itself is httpOnly.
4. **Customer** — one platform identity per phone number. WhatsApp OTP
   (6-digit, HMAC-hashed challenge, 5-min expiry, attempt/resend/IP
   rate limits, atomic claim/create RPCs) → server mints 90-day HS256
   JWT: claim `gqr_customer_id` + session version, httpOnly cookie,
   never exposed to browser JS (pages poll server-side). RLS self-read
   policies + RPC claim checks scope everything to that customer;
   bumping `customers.session_version` revokes all sessions.

Both custom JWTs are signed with `SUPABASE_JWT_SECRET` (legacy HS256).
If the Supabase project migrates to asymmetric signing keys, counter
and customer logins break until the app supports them — documented in
`DEPLOYMENT.md`, do not migrate keys casually.

Authorization is triple-layered everywhere: `src/proxy.ts` redirect
(UX only) → server action/page checks (`src/lib/auth.ts`,
`src/lib/owner.ts` `requireMember`) → RLS + RPC re-validation.
Client-sent `business_id` is never trusted; membership is verified
server-side and again in Postgres.

## Loyalty engine

Core flow: customer taps **Get Stamp** on `/shop/[slug]` →
`request_stamp` RPC checks eligibility server-side (food: max 2/day,
min 1-hour gap; salon: 1/day; Asia/Kolkata day boundary; rules
configurable in `business_settings` within current bounds) → pending
request (5-minute expiry, idempotency key, one pending per
customer+business) → counter/owner approves or rejects →
`approve_stamp` re-checks eligibility, writes immutable
`loyalty_transactions` ledger entry and updates the derived balance
cache in the same transaction → ledger trigger enqueues a WhatsApp
utility notification exactly once. Redemption mirrors this:
balance checked at request and again under row lock at approval, cost
snapshotted, no double redeem. Approve RPCs return
`'approved' | 'expired'` — callers must surface expiry honestly.
`adjust_stamps` exists (owner/admin, note required, never negative)
but has no UI yet. Reward `validity_days` is stored/shown to owners,
**not enforced** (open decision).

## WhatsApp

One central platform number; shops never connect their own accounts.
Provider abstraction in `src/lib/whatsapp/` (`types.ts` interface +
canonical template keys, `msg91.ts` implementation, `index.ts` swap
point for Meta Cloud API). Six templates: `otp_login` (auth),
`stamp_confirmation`, `reward_unlocked`, `reward_redeemed` (utility),
`offer_announcement`, `win_back` (marketing). OTP sends bypass the
queue (customer is waiting); everything else goes through
`message_queue` drained per minute by cron
(`/api/whatsapp/process`, `vercel.json`): priority auth > utility >
marketing, atomic claim (`claim_due_messages`, SKIP LOCKED), retry
with backoff, consent re-checked at send time, utility cap, poison-row
isolation, `message_logs` audit, delivery webhook
(`/api/whatsapp/webhook`, secret header, never downgrades delivered,
inbound STOP withdraws consent). Win-back: inactive 30 d (food) /
60 d (salon), consent-only, deduped once/customer/shop/week, capped.
Unconfigured provider = messages stay queued with the reason visible
in `/admin/messages`; nothing is marked sent that wasn't. Setup:
`WHATSAPP.md`.

## Data model (27 tables + 2 views)

All tenant-owned rows carry `business_id`; UUID PKs; FKs, unique/
partial-unique indexes, check constraints, `updated_at` triggers,
soft deletion where apt. Money in paise (integer). Phones E.164
(Indian mobiles for OTP).

- **Identity/access**: `profiles`, `user_roles`, `businesses`
  (status: pending/active/suspended/rejected/expired),
  `business_memberships`, `counter_credentials` (deny-all client access)
- **Business config**: `business_settings` (loyalty rules, menu
  visibility), `business_hours`
- **Catalogue**: `menu_categories`, `menu_items` (veg/bestseller tags
  food-only, DB-nulled for salons), `featured_items`,
  `business_offers` (date-windowed, IST)
- **Customers/loyalty**: `customers`,
  `customer_business_memberships` (per-shop balance cache),
  `loyalty_programs`, `loyalty_rewards`, `stamp_requests`,
  `reward_redemptions`, `loyalty_transactions` (append-only ledger),
  `customer_consents` (per-shop opt-in/out with timestamps)
- **Messaging**: `message_queue`, `message_logs`, `otp_challenges`
  (deny-all), `whatsapp_webhooks`; view `messaging_usage`
- **Platform**: `subscription_plans` (seeded trial ₹0/14 d, founding
  ₹1,000/yr, standard ₹2,499/yr — editable defaults),
  `business_subscriptions`, `business_status_history`,
  `platform_audit_logs`; view `customer_loyalty_balances`
  (security-invoker, like `messaging_usage`)

## RLS model

Enabled on all 27 tables, deny-by-default, zero permissive policies.
Policy families: platform admin (broad read/manage, select-only on
audit/consent/balance surfaces), business member (own business only),
public read (active businesses' menu/offers/featured/rewards/hours
only), customer self (own rows via claim), counter (own shop's pending
queue only). Helper functions (`is_platform_admin`,
`is_business_member`, `is_active_business`, `can_decide_loyalty`,
`can_request_for_customer`, `is_counter_for_business`,
`is_customer_self`) are `security definer` with pinned `search_path`;
authorization helpers must return `false`, never `NULL`, when
unauthorized. RPC execute is revoked from `public`/`anon` and granted
narrowly. Storage bucket `business-assets` is public-read (menu photos
are customer-facing), writes path-scoped to `{business_id}/…` members
only, 2 MB cap, WebP/JPEG/PNG.

## Realtime, images, headers

Realtime: counter subscribes to `stamp_requests`/`reward_redemptions`
filtered by `business_id`, authenticated with the counter JWT; dedupe
by id, sound alert (WebAudio, gesture-primed), wake lock, offline
banner, reload pending on reconnect/`online`/60 s safety interval.
Customer pages poll server-side instead (token stays httpOnly).
Images: browser-side compression to WebP (~100 KB target, JPEG
fallback), direct upload to the shop's storage folder, lazy-loaded on
the public page. `next.config.ts` sets CSP (self + Supabase origins),
frame denial, nosniff, referrer/permissions policy, HSTS.
