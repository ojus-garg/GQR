# GQR decisions log

Key decisions, why they were made, and what is still open. Add an entry
when a decision is made; don't relitigate settled ones without new
evidence. Dates: all initial build decisions 25–26 Dec 2026.

## Settled decisions

### Product scope
- **Food/drink + salons only**, one shared data model with
  category-specific UI (menu vs services; veg tags food-only, nulled
  in DB for salons). No POS/ordering/payments/bookings/branches/
  gamification — view-only menu, stamps are the product. Original
  product; do not copy QRBhai branding/content/design.
- **Manual subscriptions, no payment gateway**: admin assigns/
  extends/suspends plans. Seeded defaults trial ₹0/14 d, founding
  ₹1,000/yr, standard ₹2,499/yr (editable in DB, plan CRUD UI not
  built — SQL only for now).

### Stack
- **Next.js + TypeScript + Tailwind + Supabase + Vercel**, Zod
  validation. No Firebase/Mongo. PRD mentioned shadcn/ui + React Hook
  Form; **not adopted** — lean custom Tailwind (`src/components/ui.tsx`)
  and server actions + Zod keep the codebase small and maintainable.
- **Supabase Mumbai (`ap-south-1`)** preferred; same project for DB,
  Auth, Realtime, Storage.

### Security architecture
- **RLS deny-by-default is the tenant boundary**; browser holds only
  the anon key. Authorization triple-layered (proxy UX → server checks
  → RLS/RPC re-validation in Postgres).
- **Custom scoped JWTs for counter and customer** instead of Supabase
  Auth users: counter PIN and WhatsApp OTP don't fit Supabase Auth
  (phone auth is SMS-based). Server mints HS256 JWTs signed with
  `SUPABASE_JWT_SECRET`, claims `gqr_counter_business_id` /
  `gqr_customer_id` + version for revocation. Consequence: project
  must keep legacy HS256 signing; asymmetric keys break these logins
  until supported.
- **Counter is decide-only**: pending queue read + approve/reject; no
  customer creation, balances, or lists. Customer token never reaches
  browser JS (server polling); counter token does (Realtime needs it)
  — accepted tradeoff, narrow scope + PIN-version revocation.
- **Loyalty in Postgres RPCs**: eligibility, expiry, idempotency,
  double-approve/redeem protection server-side; append-only ledger is
  source of truth, balance is a transactional cache. Money in integer
  paise; loyalty/offer/usage day boundaries in Asia/Kolkata.
- **Authorization helpers return `false`, never `NULL`** — audit
  critical C2 was a NULL bypass (`IF NOT NULL` never raises). Use
  `coalesce`/`is not true` in all future auth SQL.
- **Dev customer-login bypass** exists for pre-WhatsApp testing:
  env-gated (`GQR_DEV_CUSTOMER_LOGIN=1`), hard-refuses in production.
  Remove or keep gated forever; never deploy enabled.
- **No review incentives; consent-gated marketing** with checks at
  enqueue and send, STOP handling. Non-negotiable (Google/Meta policy
  + trust).

### WhatsApp
- **One central platform number**, shops never connect their own.
  **MSG91 first behind a provider abstraction**
  (`src/lib/whatsapp/`), Meta Cloud API swappable later. Correct
  template categories (auth/utility/marketing); OTP bypasses queue,
  rest queued with priority/retry/consent re-check. Unconfigured =
  honest failure, messages held visibly. Per-message cost is real
  unit economics (rates in env are estimates for admin view only).

### Process
- **Stage-by-stage build with cross-checks and audit before launch
  claims**; migrations edited in place only while pre-live.
- **Docs are part of done** (this file set exists so any AI/human can
  continue without the original chat).

## Audit fixes summary (26 Dec 2026, detail in `AUDIT.md`)

Four independent passes, each stage vs the other seven + all together.
Fixed: **C1** migration 0001 failing on fresh apply (helpers before
tables); **C2** NULL authorization bypass in
`can_request_for_customer`; OTP race bypassing rate limits (atomic
RPCs); unimplemented STOP opt-out; ~20 medium (open redirect,
win-back targeting, queue poison row, IST offer dates, counter
customer-creation, admin editing audit/balances, lapsed subscriptions
no-op, missing password reset, dead offer template, storage listing
leak, …); ~25 low. Isolation test suite strengthened (it had masked
C2). Lesson recorded: verify findings in code before fixing, and
tests must seed sufficient balances/specific error assertions or they
pass for the wrong reason.

## Open decisions (Ojus's call)

1. **Reward `validity_days` meaning** — stored, shown to owner, not
   enforced, not promised to customers. Decide (e.g. days to redeem
   after unlocking) before enforcing.
2. **Manager role** — currently equals owner powers everywhere; no
   invite UI. Decide if manager is a real restricted tier.
3. **Stamp/win-back rule bounds** — owners can currently set 1–10
   stamps/day, 0 gap, 1-day win-back (defaults match PRD: food 2/day
   + 1 h, salon 1/day, win-back 30/60 d). Decide platform limits.
4. **Name disclosure via add-by-phone** — owner adding a number can
   see that customer's existing GQR name. Feature vs privacy call.
5. **Counter JWT in browser JS** + logout not revoking a copied token
   (PIN change does). Accept or redesign.
6. **Auto-expire** — active businesses with no subscription row also
   expire on cron; assign trial/plan at approval (process fix or code
   change).

## Known gaps (not decisions — just not done)

Legal pages (privacy/terms/DPDP), health/error alerting, plan CRUD UI,
manual stamp-adjust UI (`adjust_stamps` RPC exists), per-shop
marketing volume cap, owner-login throttling beyond Supabase defaults,
load test (150 counters), backup-restore drill, realtime multi-device
check. Blockers: live Supabase + isolation run, MSG91/Meta templates,
Vercel/domain/cron. See `DEPLOYMENT.md` readiness checklist.
